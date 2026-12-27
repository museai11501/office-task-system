import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runOnce , createGracefulShutdown } from "../../dist/src/workers/task-worker.js";

function createTempTasksFile(initial) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "office-task-worker-"));
  const filePath = path.join(dir, "tasks.json");
  fs.writeFileSync(filePath, JSON.stringify(initial, null, 2), "utf8");
  return {
    filePath,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test("completes pending task and records idempotency key", async () => {
  const { filePath, cleanup } = createTempTasksFile({
    tasks: [
      {
        id: "task-1",
        title: "正常任務",
        status: "pending",
        correlationId: "corr-1",
        updatedAt: "2026-12-27T00:00:00.000Z",
      },
    ],
    dlq: [],
  });

  try {
    const res = await runOnce({
      tasksPath: filePath,
      now: () => new Date("2026-12-27T08:00:00.000Z"),
      executor: async () => {},
    });
    assert.equal(res.outcome, "completed");

    const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
    assert.equal(data.tasks[0].status, "completed");
    assert.equal(data.tasks[0].attempts, 1);
    assert.ok(data.processedKeys.includes("corr-1"));
  } finally {
    cleanup();
  }
});

test("retries with backoff and pushes to dlq after maxAttempts", async () => {
  const { filePath, cleanup } = createTempTasksFile({
    tasks: [
      {
        id: "task-2",
        title: "會失敗的任務",
        status: "pending",
        correlationId: "corr-2",
        updatedAt: "2026-12-27T00:00:00.000Z",
      },
    ],
    dlq: [],
  });

  try {
    let t = Date.parse("2026-12-27T08:00:00.000Z");
    const failExec = async () => {
      throw new Error("downstream timeout");
    };

    const r1 = await runOnce({ tasksPath: filePath, maxAttempts: 3, baseBackoffMs: 5000, now: () => new Date(t), executor: failExec });
    assert.equal(r1.outcome, "retrying");

    const rIdle = await runOnce({ tasksPath: filePath, maxAttempts: 3, baseBackoffMs: 5000, now: () => new Date(t + 1000), executor: failExec });
    assert.equal(rIdle.outcome, "idle");

    t += 6000;
    const r2 = await runOnce({ tasksPath: filePath, maxAttempts: 3, baseBackoffMs: 5000, now: () => new Date(t), executor: failExec });
    assert.equal(r2.outcome, "retrying");

    t += 15000;
    const r3 = await runOnce({ tasksPath: filePath, maxAttempts: 3, baseBackoffMs: 5000, now: () => new Date(t), executor: failExec });
    assert.equal(r3.outcome, "dlq");

    const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
    assert.equal(data.tasks[0].status, "failed");
    assert.equal(data.dlq.length, 1);
    assert.equal(data.dlq[0].taskId, "task-2");
  } finally {
    cleanup();
  }
});

test("recovers stale processing task back to pending", async () => {
  const { filePath, cleanup } = createTempTasksFile({
    tasks: [
      {
        id: "task-stale",
        title: "卡死任務",
        status: "processing",
        processingStartedAt: "2026-12-27T07:00:00.000Z",
        updatedAt: "2026-12-27T07:00:00.000Z",
      },
    ],
    dlq: [],
  });

  try {
    const res = await runOnce({
      tasksPath: filePath,
      staleProcessingMs: 5 * 60 * 1000,
      now: () => new Date("2026-12-27T08:00:00.000Z"),
      executor: async () => {},
    });
    assert.equal(res.recoveredStale, 1);
    assert.equal(res.processedTaskId, "task-stale");
    assert.equal(res.outcome, "completed");
  } finally {
    cleanup();
  }
});

test("skips duplicate idempotency key", async () => {
  const { filePath, cleanup } = createTempTasksFile({
    processedKeys: ["corr-dup"],
    tasks: [
      {
        id: "task-dup",
        title: "重複重放任務",
        status: "pending",
        correlationId: "corr-dup",
        updatedAt: "2026-12-27T07:50:00.000Z",
      },
    ],
    dlq: [],
  });

  try {
    const res = await runOnce({
      tasksPath: filePath,
      now: () => new Date("2026-12-27T08:00:00.000Z"),
      executor: async () => {
        throw new Error("should not execute duplicate task");
      },
    });
    assert.equal(res.processedTaskId, "task-dup");
    assert.equal(res.outcome, "skipped_idempotent");

    const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
    assert.equal(data.tasks[0].status, "completed");
  } finally {
    cleanup();
  }
});
test("prevents concurrent workers from executing the same pending task twice", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "office-task-worker-race-"));
  const filePath = path.join(dir, "tasks.json");
  fs.writeFileSync(
    filePath,
    JSON.stringify(
      {
        tasks: [
          {
            id: "task-race",
            title: "race-task",
            status: "pending",
            correlationId: "corr-race",
            updatedAt: "2026-12-27T00:00:00.000Z",
          },
        ],
        dlq: [],
      },
      null,
      2
    ),
    "utf8"
  );

  try {
    let executions = 0;
    const slowExecutor = async () => {
      executions += 1;
      await new Promise((r) => setTimeout(r, 40));
    };

    const [r1, r2] = await Promise.all([
      runOnce({ tasksPath: filePath, executor: slowExecutor }),
      runOnce({ tasksPath: filePath, executor: slowExecutor }),
    ]);

    assert.equal(executions, 1);
    const outcomes = [r1.outcome, r2.outcome].sort();
    assert.deepEqual(outcomes, ["completed", "idle"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test("reclaims stale lock file and records observability metrics", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "office-task-worker-lock-"));
  const filePath = path.join(dir, "tasks.json");
  const lockPath = path.join(dir, "tasks.json.lock");

  fs.writeFileSync(
    filePath,
    JSON.stringify(
      {
        tasks: [
          {
            id: "task-stale-lock",
            title: "stale-lock-task",
            status: "pending",
            correlationId: "corr-stale-lock",
            updatedAt: "2026-12-27T00:00:00.000Z",
          },
        ],
        dlq: [],
      },
      null,
      2
    ),
    "utf8"
  );

  fs.writeFileSync(lockPath, "stale", "utf8");
  const oldTime = new Date(Date.now() - 60_000);
  fs.utimesSync(lockPath, oldTime, oldTime);

  const metrics = {
    lockWaitMsTotal: 0,
    staleLockReclaims: 0,
    retriesScheduled: 0,
    dlqPushed: 0,
    staleProcessingRecovered: 0,
  };

  try {
    const res = await runOnce({
      tasksPath: filePath,
      staleLockMs: 1_000,
      metrics,
      executor: async () => {},
    });

    assert.equal(res.outcome, "completed");
    assert.ok(metrics.staleLockReclaims >= 1);
    assert.ok(metrics.lockWaitMsTotal >= 0);
    assert.equal(fs.existsSync(lockPath), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("graceful shutdown tracks in-flight tasks and drains before callback", async () => {
  const events = [];
  const shutdown = createGracefulShutdown({
    timeoutMs: 500,
    signals: [],
    onDrain: async () => {
      events.push("drained");
    },
  });

  assert.equal(shutdown.isDraining(), false);

  let releaseTask;
  const inFlight = new Promise((resolve) => {
    releaseTask = resolve;
  });

  const tracked = shutdown.trackTask(
    (async () => {
      events.push("started");
      await inFlight;
      events.push("finished");
    })()
  );

  const shutdownPromise = shutdown.shutdown();
  assert.equal(shutdown.isDraining(), true);

  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(events, ["started"]);

  releaseTask();
  await tracked;
  await shutdownPromise;

  assert.deepEqual(events, ["started", "finished", "drained"]);
});
