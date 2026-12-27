import type { AuditActorRef, OutboxDlqRecord, OutboxManualReplayRequest } from '@office-task/contracts';

export interface DlqListFilter {
  ownerDept?: string;
  correlationId?: string;
  fromIso?: string;
  toIso?: string;
  limit?: number;
}

export interface DlqReplayAuditSnapshot {
  eventId: string;
  dedupeKey: string | null;
  correlationId: string | null;
  ownerDept: string | null;
  status: 'DEAD' | 'PENDING';
  failedAt?: string | null;
  errorCode?: string | null;
}

export interface DlqReplayRepository {
  findDeadEvent(eventId: string): Promise<OutboxDlqRecord | null>;
  listDeadEvents?(filter?: DlqListFilter): Promise<OutboxDlqRecord[]>;
  resetToPending(eventId: string): Promise<void>;
  writeReplayAuditLog(entry: {
    actor: AuditActorRef;
    operator: string;
    eventId: string;
    ownerDept: string | null;
    correlationId: string | null;
    reason: string;
    beforeStatus: 'DEAD';
    afterStatus: 'PENDING';
    dryRun?: boolean;
    batchId?: string | null;
    maxBatchSize?: number;
    beforeSnapshot?: DlqReplayAuditSnapshot;
    afterSnapshot?: DlqReplayAuditSnapshot;
  }): Promise<void>;
}

export interface DlqReplayResult {
  event_id: string;
  dry_run: boolean;
  replayed: boolean;
  correlation_id: string | null;
  audit_action: 'OUTBOX_MANUAL_REPLAY' | null;
  snapshot?: {
    before: DlqReplayAuditSnapshot;
    after: DlqReplayAuditSnapshot;
  };
}

export interface DlqBatchReplayRequest {
  event_ids: string[];
  operator: string;
  reason: string;
  dry_run?: boolean;
  max_batch_size?: number;
  batch_id?: string;
}

export interface DlqBatchReplayResult {
  batch_id: string;
  dry_run: boolean;
  max_batch_size: number;
  requested_count: number;
  processed_count: number;
  truncated_count: number;
  results: DlqReplayResult[];
}

export const DEFAULT_DLQ_MAX_BATCH_SIZE = 50;

function toSnapshot(
  record: OutboxDlqRecord,
  status: 'DEAD' | 'PENDING',
): DlqReplayAuditSnapshot {
  const rec = record as unknown as Record<string, unknown>;
  return {
    eventId: record.event_id,
    dedupeKey: typeof rec.dedupe_key === 'string' ? rec.dedupe_key : null,
    correlationId: record.correlation_id ?? null,
    ownerDept: record.owner_dept ?? null,
    status,
    failedAt: typeof rec.failed_at === 'string' ? rec.failed_at : null,
    errorCode: typeof rec.error_code === 'string' ? rec.error_code : null,
  };
}

/**
 * Audited manual DLQ replay handler preserving original event_id, dedupe_key, and correlation_id.
 */
export async function replayDeadOutboxEvent(
  repo: DlqReplayRepository,
  req: OutboxManualReplayRequest & { batch_id?: string; max_batch_size?: number },
): Promise<DlqReplayResult> {
  if (!req.operator.trim() || !req.reason.trim()) {
    throw new Error('DLQ replay requires non-empty operator and reason');
  }

  const record = await repo.findDeadEvent(req.event_id);
  if (!record) {
    throw new Error(`DEAD outbox event not found: ${req.event_id}`);
  }

  const beforeSnapshot = toSnapshot(record, 'DEAD');
  const afterSnapshot = toSnapshot(record, 'PENDING');

  if (req.dry_run) {
    return {
      event_id: record.event_id,
      dry_run: true,
      replayed: false,
      correlation_id: record.correlation_id,
      audit_action: null,
      snapshot: { before: beforeSnapshot, after: afterSnapshot },
    };
  }

  await repo.resetToPending(record.event_id);
  await repo.writeReplayAuditLog({
    actor: {
      actor_type: 'SYSTEM',
      actor_id: null,
      service_account_id: null,
    },
    operator: req.operator,
    eventId: record.event_id,
    ownerDept: record.owner_dept,
    correlationId: record.correlation_id,
    reason: req.reason,
    beforeStatus: 'DEAD',
    afterStatus: 'PENDING',
    dryRun: false,
    batchId: req.batch_id ?? null,
    maxBatchSize: req.max_batch_size ?? DEFAULT_DLQ_MAX_BATCH_SIZE,
    beforeSnapshot,
    afterSnapshot,
  });

  return {
    event_id: record.event_id,
    dry_run: false,
    replayed: true,
    correlation_id: record.correlation_id,
    audit_action: 'OUTBOX_MANUAL_REPLAY',
    snapshot: { before: beforeSnapshot, after: afterSnapshot },
  };
}

export async function replayDeadOutboxBatch(
  repo: DlqReplayRepository,
  req: DlqBatchReplayRequest,
): Promise<DlqBatchReplayResult> {
  const maxBatchSize = req.max_batch_size ?? DEFAULT_DLQ_MAX_BATCH_SIZE;
  if (!Number.isInteger(maxBatchSize) || maxBatchSize <= 0) {
    throw new Error('max_batch_size must be a positive integer');
  }

  const batchId = req.batch_id ?? `dlq-batch-${Date.now()}`;
  const dryRun = Boolean(req.dry_run);
  const targets = req.event_ids.slice(0, maxBatchSize);
  const truncatedCount = Math.max(0, req.event_ids.length - targets.length);

  const results: DlqReplayResult[] = [];
  for (const eventId of targets) {
    const res = await replayDeadOutboxEvent(repo, {
      event_id: eventId,
      operator: req.operator,
      reason: req.reason,
      dry_run: dryRun,
      batch_id: batchId,
      max_batch_size: maxBatchSize,
    });
    results.push(res);
  }

  return {
    batch_id: batchId,
    dry_run: dryRun,
    max_batch_size: maxBatchSize,
    requested_count: req.event_ids.length,
    processed_count: results.length,
    truncated_count: truncatedCount,
    results,
  };
}
