import type { AuditActorRef, OutboxDlqRecord, OutboxManualReplayRequest } from '@office-task/contracts';

export interface DlqReplayRepository {
  findDeadEvent(eventId: string): Promise<OutboxDlqRecord | null>;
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
  }): Promise<void>;
}

export interface DlqReplayResult {
  event_id: string;
  dry_run: boolean;
  replayed: boolean;
  correlation_id: string | null;
  audit_action: 'OUTBOX_MANUAL_REPLAY' | null;
}

/**
 * Audited manual DLQ replay handler preserving original event_id, dedupe_key, and correlation_id.
 */
export async function replayDeadOutboxEvent(
  repo: DlqReplayRepository,
  req: OutboxManualReplayRequest,
): Promise<DlqReplayResult> {
  if (!req.operator.trim() || !req.reason.trim()) {
    throw new Error('DLQ replay requires non-empty operator and reason');
  }

  const record = await repo.findDeadEvent(req.event_id);
  if (!record) {
    throw new Error(`DEAD outbox event not found: ${req.event_id}`);
  }

  if (req.dry_run) {
    return {
      event_id: record.event_id,
      dry_run: true,
      replayed: false,
      correlation_id: record.correlation_id,
      audit_action: null,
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
  });

  return {
    event_id: record.event_id,
    dry_run: false,
    replayed: true,
    correlation_id: record.correlation_id,
    audit_action: 'OUTBOX_MANUAL_REPLAY',
  };
}
