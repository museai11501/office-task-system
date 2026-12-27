import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { runOnce } from "../../dist/src/workers/task-worker.js";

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