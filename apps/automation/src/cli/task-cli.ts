import { resolve } from "node:path";
import { JsonTaskStore, type TaskRecord } from "../storage/json-store.js";

function parseArgs(argv: string[]) {
  const [command, ...rest] = argv;
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (!token || !token.startsWith("--")) continue;
    const next = rest[i + 1];
    if (next && !next.startsWith("--")) {
      flags[token.slice(2)] = next;
      i += 1;
    }
  }
  return { command, flags };
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const filePath = resolve(process.cwd(), flags.file ?? "data/tasks.json");
  const store = new JsonTaskStore(filePath);

  if (!command || command === "list") {
    const data = await store.load();
    console.log(JSON.stringify({ filePath, count: data.tasks.length, tasks: data.tasks }, null, 2));
    return;
  }

  if (command === "upsert") {
    const id = flags.id ?? `task-${Date.now()}`;
    const task: TaskRecord = {
      id,
      title: flags.title ?? "未命名任務",
      status: (flags.status ?? "pending") as TaskRecord["status"],
      updatedAt: new Date().toISOString(),
    };
    await store.upsertTask(task);
    console.log(JSON.stringify({ upserted: true, task }, null, 2));
    return;
  }

  throw new Error(`Unknown command: ${command}. Use list | upsert`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});



