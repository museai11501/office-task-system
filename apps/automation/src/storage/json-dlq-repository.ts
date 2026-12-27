import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { AuditActorRef, OutboxDlqRecord } from "@office-task/contracts";
import type {
  DlqListFilter,
  DlqReplayAuditSnapshot,
  DlqReplayRepository,
} from "../queue/dlq-replay.js";

export interface ReplayAuditEntry {
  actor: AuditActorRef;
  operator: string;
  eventId: string;
  ownerDept: string | null;
  correlationId: string | null;
  reason: string;
  beforeStatus: "DEAD";
  afterStatus: "PENDING";
  recordedAt: string;
  dryRun?: boolean;
  batchId?: string | null;
  maxBatchSize?: number;
  beforeSnapshot?: DlqReplayAuditSnapshot;
  afterSnapshot?: DlqReplayAuditSnapshot;
}

interface DlqStoreFile {
  deadEvents: Record<string, OutboxDlqRecord>;
  auditLogs: ReplayAuditEntry[];
}

export class JsonDlqReplayRepository implements DlqReplayRepository {
  private readonly filePath: string;

  constructor(filePath = resolve(process.cwd(), "data", "dlq-state.json")) {
    this.filePath = filePath;
  }

  private async readStore(): Promise<DlqStoreFile> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<DlqStoreFile>;
      return {
        deadEvents: parsed.deadEvents ?? {},
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      };
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
        return { deadEvents: {}, auditLogs: [] };
      }
      throw err;
    }
  }

  private async writeStore(data: DlqStoreFile): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.tmp`;
    await writeFile(tempPath, JSON.stringify(data, null, 2), "utf8");
    await rename(tempPath, this.filePath);
  }

  async seedDeadEvent(record: OutboxDlqRecord): Promise<void> {
    const store = await this.readStore();
    store.deadEvents[record.event_id] = record;
    await this.writeStore(store);
  }

  async findDeadEvent(eventId: string): Promise<OutboxDlqRecord | null> {
    const store = await this.readStore();
    return store.deadEvents[eventId] ?? null;
  }

  async listDeadEvents(filter?: DlqListFilter): Promise<OutboxDlqRecord[]> {
    const store = await this.readStore();
    const fromMs = filter?.fromIso ? Date.parse(filter.fromIso) : Number.NEGATIVE_INFINITY;
    const toMs = filter?.toIso ? Date.parse(filter.toIso) : Number.POSITIVE_INFINITY;

    let items = Object.values(store.deadEvents).filter((rec) => {
      if (filter?.ownerDept && rec.owner_dept !== filter.ownerDept) return false;
      if (filter?.correlationId && rec.correlation_id !== filter.correlationId) return false;
      const recObj = rec as unknown as Record<string, unknown>;
      const tsRaw = typeof recObj.failed_at === "string" ? Date.parse(recObj.failed_at) : Number.NaN;
      if (Number.isFinite(tsRaw) && (tsRaw < fromMs || tsRaw > toMs)) return false;
      return true;
    });

    if (typeof filter?.limit === "number" && filter.limit >= 0) {
      items = items.slice(0, filter.limit);
    }
    return items;
  }

  async resetToPending(eventId: string): Promise<void> {
    const store = await this.readStore();
    if (store.deadEvents[eventId]) {
      delete store.deadEvents[eventId];
      await this.writeStore(store);
    }
  }

  async writeReplayAuditLog(
    entry: Parameters<DlqReplayRepository["writeReplayAuditLog"]>[0],
  ): Promise<void> {
    const store = await this.readStore();
    store.auditLogs.push({
      ...entry,
      recordedAt: new Date().toISOString(),
    });
    await this.writeStore(store);
  }
}
