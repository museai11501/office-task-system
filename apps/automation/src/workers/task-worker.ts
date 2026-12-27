import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { logStructuredEvent } from "../observability/logger.js";

export type TaskStatus = "pending" | "processing" | "completed" | "failed";

export interface DlqEntry {
  taskId: string;
  eventId?: string;
  correlationId?: string | null;
  error: string;
  failedAt: string;
  attempts: number;
}

export interface TaskRecord {
  id: string;
  title: string;
  status: TaskStatus;
  updatedAt: string;
  attempts?: number;
  eventId?: string;
  correlationId?: string;
  processingStartedAt?: string;
  nextRetryAt?: string;
  lastError?: string;
}

export interface TasksFile {
  tasks: TaskRecord[];
  dlq: DlqEntry[];
  processedKeys?: string[];
}

export interface WorkerOptions {
  tasksPath?: string;
  maxAttempts?: number;
  baseBackoffMs?: number;
  staleProcessingMs?: number;
  lockTimeoutMs?: number;
  staleLockMs?: number;
  metrics?: WorkerObservabilityMetrics;
  now?: () => Date;
  executor?: (task: TaskRecord) => Promise<void>;
}

const DEFAULT_TASKS_PATH = path.resolve(process.cwd(), "data/tasks.json");

function getIdempotencyKey(task: TaskRecord): string | null {
  return task.correlationId ?? task.eventId ?? null;
}

function readTasks(tasksPath: string): TasksFile {
  const raw = fs.readFileSync(tasksPath, "utf8");
  const parsed = JSON.parse(raw) as TasksFile;
  return {
    tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
    dlq: Array.isArray(parsed.dlq) ? parsed.dlq : [],
    processedKeys: Array.isArray(parsed.processedKeys) ? parsed.processedKeys : [],
  };
}

function writeTasksAtomic(tasksPath: string, data: TasksFile): void {
  fs.mkdirSync(path.dirname(tasksPath), { recursive: true });
  const tmpPath = `${tasksPath}.tmp.${process.pid}.${Date.now()}.${randomUUID()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, tasksPath);
}

function sleepSync(ms: number): void {
  const sab = new SharedArrayBuffer(4);
  const view = new Int32Array(sab);
  Atomics.wait(view, 0, 0, Math.max(1, ms));
}

function withFileLock<T>(
  tasksPath: string,
  lockTimeoutMs: number,
  staleLockMs: number,
  fn: () => T,
  metrics?: WorkerObservabilityMetrics
): T {
  fs.mkdirSync(path.dirname(tasksPath), { recursive: true });
  const lockPath = `${tasksPath}.lock`;
  const waitStartMs = Date.now();
  const deadline = waitStartMs + lockTimeoutMs;
  let fd: number | null = null;

  while (fd === null) {
    try {
      fd = fs.openSync(lockPath, "wx");
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "EEXIST") throw err;

      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs >= staleLockMs) {
          fs.unlinkSync(lockPath);
          if (metrics) metrics.staleLockReclaims += 1;
          continue;
        }
      } catch {
        // Lock was released concurrently; retry immediately.
      }

      if (Date.now() >= deadline) {
        throw new Error(`Timed out acquiring task store lock: ${lockPath}`);
      }
      sleepSync(15);
    }
  }

  if (metrics) metrics.lockWaitMsTotal += Math.max(0, Date.now() - waitStartMs);
  try {
    return fn();
  } finally {
    try {
      fs.closeSync(fd);
    } finally {
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // Ignore cleanup errors if already removed.
      }
    }
  }
}

async function defaultExecutor(task: TaskRecord): Promise<void> {
  if (!task.title) {
    throw new Error(`Task ${task.id} missing title`);
  }
}

export function recoverStaleTasks(
  store: TasksFile,
  nowMs: number,
  staleProcessingMs: number
): number {
  let recovered = 0;
  for (const task of store.tasks) {
    if (task.status !== "processing" || !task.processingStartedAt) continue;
    const startedMs = Date.parse(task.processingStartedAt);
    if (!Number.isNaN(startedMs) && nowMs - startedMs >= staleProcessingMs) {
      task.status = "pending";
      delete task.processingStartedAt;
      task.updatedAt = new Date(nowMs).toISOString();
      recovered += 1;
    }
  }
  return recovered;
}

export async function runOnce(options: WorkerOptions = {}): Promise<{
  processedTaskId: string | null;
  outcome: "idle" | "skipped_idempotent" | "completed" | "retrying" | "dlq";
  recoveredStale: number;
}> {
  const tasksPath = options.tasksPath ?? DEFAULT_TASKS_PATH;
  const maxAttempts = options.maxAttempts ?? 3;
  const baseBackoffMs = options.baseBackoffMs ?? 5000;
  const staleProcessingMs = options.staleProcessingMs ?? 5 * 60 * 1000;
  const lockTimeoutMs = options.lockTimeoutMs ?? 5000;
  const staleLockMs = options.staleLockMs ?? 30 * 1000;
  const metrics = options.metrics;
  const now = options.now ?? (() => new Date());
  const executor = options.executor ?? defaultExecutor;

  const claimed = withFileLock(tasksPath, lockTimeoutMs, staleLockMs, () => {
    const nowDate = now();
    const nowMs = nowDate.getTime();
    const nowIso = nowDate.toISOString();

    const store = readTasks(tasksPath);
    const processedSet = new Set(store.processedKeys ?? []);
    const recoveredStale = recoverStaleTasks(store, nowMs, staleProcessingMs);

    const candidate = store.tasks.find((task) => {
      if (task.status !== "pending") return false;
      if (!task.nextRetryAt) return true;
      const retryMs = Date.parse(task.nextRetryAt);
      return Number.isNaN(retryMs) || retryMs <= nowMs;
    });

    if (!candidate) {
      if (recoveredStale > 0) {
        store.processedKeys = Array.from(processedSet);
        writeTasksAtomic(tasksPath, store);
      }
      return {
        kind: "idle" as const,
        recoveredStale,
      };
    }

    const idemKey = getIdempotencyKey(candidate);
    if (idemKey && processedSet.has(idemKey)) {
      candidate.status = "completed";
      delete candidate.processingStartedAt;
      delete candidate.nextRetryAt;
      candidate.updatedAt = nowIso;
      store.processedKeys = Array.from(processedSet);
      writeTasksAtomic(tasksPath, store);
      return {
        kind: "skipped" as const,
        taskId: candidate.id,
        recoveredStale,
      };
    }

    candidate.status = "processing";
    candidate.processingStartedAt = nowIso;
    candidate.attempts = (candidate.attempts ?? 0) + 1;
    candidate.updatedAt = nowIso;
    store.processedKeys = Array.from(processedSet);
    writeTasksAtomic(tasksPath, store);

    return {
      kind: "claimed" as const,
      task: { ...candidate },
      idemKey,
      recoveredStale,
    };
  }, metrics);

  if (claimed.kind === "idle") {
    return { processedTaskId: null, outcome: "idle", recoveredStale: claimed.recoveredStale };
  }
  if (claimed.kind === "skipped") {
    return {
      processedTaskId: claimed.taskId,
      outcome: "skipped_idempotent",
      recoveredStale: claimed.recoveredStale,
    };
  }

  const { task: candidate, idemKey, recoveredStale } = claimed;

  try {
    await executor(candidate);
    withFileLock(tasksPath, lockTimeoutMs, staleLockMs, () => {
      const latest = readTasks(tasksPath);
      const latestSet = new Set(latest.processedKeys ?? []);
      const item = latest.tasks.find((t) => t.id === candidate.id);
      if (item) {
        item.status = "completed";
        delete item.processingStartedAt;
        delete item.nextRetryAt;
        delete item.lastError;
        item.updatedAt = now().toISOString();
      }
      if (idemKey) latestSet.add(idemKey);
      latest.processedKeys = Array.from(latestSet);
      writeTasksAtomic(tasksPath, latest);
    }, metrics);
    if (metrics && recoveredStale > 0) metrics.staleProcessingRecovered += recoveredStale;
    return { processedTaskId: candidate.id, outcome: "completed", recoveredStale };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const outcome = withFileLock(tasksPath, lockTimeoutMs, staleLockMs, () => {
      const latest = readTasks(tasksPath);
      const latestSet = new Set(latest.processedKeys ?? []);
      const item = latest.tasks.find((t) => t.id === candidate.id);
      let nextOutcome: "retrying" | "dlq" = "retrying";

      if (item) {
        const attempts = item.attempts ?? candidate.attempts ?? 1;
        delete item.processingStartedAt;
        item.lastError = message;
        item.updatedAt = now().toISOString();

        if (attempts >= maxAttempts) {
          item.status = "failed";
          delete item.nextRetryAt;
          const dlqEntry: DlqEntry = {
            taskId: item.id,
            correlationId: item.correlationId ?? null,
            error: message,
            failedAt: item.updatedAt,
            attempts,
          };
          if (item.eventId !== undefined) {
            dlqEntry.eventId = item.eventId;
          }
          latest.dlq.push(dlqEntry);
          nextOutcome = "dlq";
        } else {
          item.status = "pending";
          const delayMs = baseBackoffMs * Math.pow(2, attempts - 1);
          item.nextRetryAt = new Date(now().getTime() + delayMs).toISOString();
          nextOutcome = "retrying";
        }
      }

      latest.processedKeys = Array.from(latestSet);
      writeTasksAtomic(tasksPath, latest);
      return nextOutcome;
    }, metrics);
    if (metrics) {
      if (outcome === "retrying") metrics.retriesScheduled += 1;
      if (outcome === "dlq") metrics.dlqPushed += 1;
    }
    return { processedTaskId: candidate.id, outcome, recoveredStale };
  }
}

export interface WorkerObservabilityMetrics {
  lockWaitMsTotal: number;
  staleLockReclaims: number;
  retriesScheduled: number;
  dlqPushed: number;
  staleProcessingRecovered: number;
}

export function createGracefulShutdown(options: {
  timeoutMs?: number;
  onDrain?: () => Promise<void> | void;
  signals?: NodeJS.Signals[];
}) {
  const timeoutMs = options.timeoutMs ?? 5000;
  const signals = options.signals ?? ["SIGTERM", "SIGINT"];
  let draining = false;
  let activeCount = 0;
  let settled: Promise<void> | null = null;

  const trigger = async (signal: string) => {
    if (settled) return settled;
    draining = true;
    logStructuredEvent({
      level: "info",
      message: "worker.shutdown.initiated",
      correlation_id: "worker-shutdown",
      context: { signal, activeCount, timeoutMs },
    });
    settled = (async () => {
      const deadline = Date.now() + timeoutMs;
      while (activeCount > 0 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 25));
      }
      await options.onDrain?.();
    })();
    return settled;
  };

  const handlers = signals.map((sig) => {
    const fn = () => void trigger(sig);
    process.once(sig, fn);
    return { sig, fn };
  });

  return {
    isDraining: () => draining,
    trackTask: async <T>(fn: () => Promise<T>): Promise<T | null> => {
      if (draining) return null;
      activeCount += 1;
      try {
        return await fn();
      } finally {
        activeCount -= 1;
      }
    },
    shutdown: () => trigger("MANUAL"),
    dispose: () => {
      for (const { sig, fn } of handlers) process.off(sig, fn);
    },
  };
}
