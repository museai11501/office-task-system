import fs from "node:fs";
import path from "node:path";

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
  const tmpPath = `${tasksPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, tasksPath);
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
  const now = options.now ?? (() => new Date());
  const executor = options.executor ?? defaultExecutor;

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

  if (recoveredStale > 0 && !candidate) {
    store.processedKeys = Array.from(processedSet);
    writeTasksAtomic(tasksPath, store);
  }

  if (!candidate) {
    return { processedTaskId: null, outcome: "idle", recoveredStale };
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
      processedTaskId: candidate.id,
      outcome: "skipped_idempotent",
      recoveredStale,
    };
  }

  candidate.status = "processing";
  candidate.processingStartedAt = nowIso;
  candidate.attempts = (candidate.attempts ?? 0) + 1;
  candidate.updatedAt = nowIso;
  store.processedKeys = Array.from(processedSet);
  writeTasksAtomic(tasksPath, store);

  try {
    await executor(candidate);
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
    return { processedTaskId: candidate.id, outcome: "completed", recoveredStale };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const latest = readTasks(tasksPath);
    const latestSet = new Set(latest.processedKeys ?? []);
    const item = latest.tasks.find((t) => t.id === candidate.id);
    let outcome: "retrying" | "dlq" = "retrying";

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
        outcome = "dlq";
      } else {
        item.status = "pending";
        const delayMs = baseBackoffMs * Math.pow(2, attempts - 1);
        item.nextRetryAt = new Date(now().getTime() + delayMs).toISOString();
        outcome = "retrying";
      }
    }

    latest.processedKeys = Array.from(latestSet);
    writeTasksAtomic(tasksPath, latest);
    return { processedTaskId: candidate.id, outcome, recoveredStale };
  }
}