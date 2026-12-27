import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

export interface TaskRecord {
  id: string;
  title: string;
  status: "pending" | "running" | "completed" | "failed";
  idempotencyKey?: string;
  updatedAt: string;
}

export interface JsonStoreData {
  tasks: TaskRecord[];
  dlq: Array<{
    taskId: string;
    reason: string;
    failedAt: string;
  }>;
}

const DEFAULT_DATA: JsonStoreData = {
  tasks: [],
  dlq: [],
};

export class JsonTaskStore {
  private readonly filePath: string;

  constructor(filePath = resolve(process.cwd(), "data", "tasks.json")) {
    this.filePath = filePath;
  }

  async load(): Promise<JsonStoreData> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<JsonStoreData>;
      return {
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
        dlq: Array.isArray(parsed.dlq) ? parsed.dlq : [],
      };
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
        return { tasks: [], dlq: [] };
      }
      throw err;
    }
  }

  async save(data: JsonStoreData): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.tmp`;
    const content = JSON.stringify({ ...DEFAULT_DATA, ...data }, null, 2);
    await writeFile(tempPath, content, "utf8");
    await rename(tempPath, this.filePath);
  }

  async upsertTask(task: TaskRecord): Promise<void> {
    const current = await this.load();
    const index = current.tasks.findIndex((t) => t.id === task.id);
    if (index >= 0) {
      current.tasks[index] = task;
    } else {
      current.tasks.push(task);
    }
    await this.save(current);
  }
}
