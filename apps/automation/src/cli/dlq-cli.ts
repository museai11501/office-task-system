import { resolve } from "node:path";
import { JsonDlqReplayRepository } from "../storage/json-dlq-repository.js";
import { replayDeadOutboxEvent } from "../queue/dlq-replay.js";

function parseArgs(argv: string[]) {
  const [command, ...rest] = argv;
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (!token || !token.startsWith("--")) {
      continue;
    }
    const key = token.slice(2);
    const next = rest[i + 1];
    if (next && !next.startsWith("--")) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }
  return { command, flags };
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const filePath = typeof flags.file === "string"
    ? resolve(process.cwd(), flags.file)
    : resolve(process.cwd(), "data", "dlq-state.json");
  const repo = new JsonDlqReplayRepository(filePath);

  if (!command || command === "list") {
    const { readFile } = await import("node:fs/promises");
    try {
      const raw = await readFile(filePath, "utf8");
      const parsed = JSON.parse(raw) as {
        deadEvents?: Record<string, unknown>;
        auditLogs?: unknown[];
      };
      console.log(JSON.stringify({
        filePath,
        deadCount: Object.keys(parsed.deadEvents ?? {}).length,
        deadEvents: parsed.deadEvents ?? {},
        auditCount: Array.isArray(parsed.auditLogs) ? parsed.auditLogs.length : 0,
        recentAuditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs.slice(-5) : [],
      }, null, 2));
    } catch {
      console.log(JSON.stringify({ filePath, deadCount: 0, deadEvents: {}, auditCount: 0, recentAuditLogs: [] }, null, 2));
    }
    return;
  }

  if (command === "seed") {
    const eventId = String(flags.event ?? `evt-${Date.now()}`);
    const dept = String(flags.dept ?? "ops");
    const title = String(flags.title ?? "測試任務");
    await repo.seedDeadEvent({ id: eventId, event_id: eventId, aggregate_type: "task", aggregate_id: eventId, event_type: "task.dead", dedupe_key: `${eventId}:v1`, correlation_id: `corr-${eventId}`, owner_dept: dept, payload_json: JSON.stringify({ title }), attempts: 1, last_error: "seeded" } as any);
    console.log(JSON.stringify({ seeded: true, event_id: eventId, owner_dept: dept, title }, null, 2));
    return;
  }
  if (command === "dry-run" || command === "replay") { const eventId = String(flags.event ?? ""); const res = await replayDeadOutboxEvent(repo, { event_id: eventId, operator: "lichienhong", reason: String(flags.reason ?? "cli"), dry_run: command === "dry-run" }); console.log(JSON.stringify(res, null, 2)); return; }

  throw new Error(`Unknown command: ${command}. Use list | dry-run | replay`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});




