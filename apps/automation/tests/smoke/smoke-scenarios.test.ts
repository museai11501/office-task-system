/**
 * Phase 2 pre-release smoke tests (contract-level checks + DB integration TODO stubs).
 * Aligned to docs/office-task-system-spec.md v0.5 Section 9.5.
 *
 * Requires Node.js >= 20 and `@types/node` + `typescript` when compiling.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSafeAuthzDeniedAfterState,
  redactSensitiveFields,
  type DocIngestEvent,
  type OutboxDlqRecord,
} from '@office-task/contracts';
import { assertServiceCallAllowed } from '../../src/clients/core-api.client.js';
import { mapDocEventToTaskBatch } from '../../src/ingestion/doc-to-task.mapper.js';
import { replayDeadOutboxEvent } from '../../src/queue/dlq-replay.js';
import { filterAuditLogsForReport } from '../../src/audit/report-generator.js';

test('Smoke 1: doc-to-task mapping produces deterministic idempotency keys on resend', () => {
  const event: DocIngestEvent = {
    source_system: 'EDOC_GOV',
    source_doc_no: '115-GOV-0001',
    external_event_id: 'evt-001',
    correlation_id: 'corr-001',
    occurred_at: '2026-12-27T06:00:00Z',
    title: '年度資訊安全稽核公文',
    owner_dept: '資訊室',
    priority: 'HIGH',
    children: [
      { item_key: 'sub-1', title: '盤點帳號清冊', owner_dept: '資訊室' },
    ],
  };

  const first = mapDocEventToTaskBatch(event);
  const second = mapDocEventToTaskBatch(event);

  assert.equal(first.singletonKey, second.singletonKey);
  assert.equal(first.rootIdempotencyKey, 'EDOC_GOV:115-GOV-0001:evt-001');
  assert.equal(first.children[0]?.idempotencyKey, 'EDOC_GOV:115-GOV-0001:evt-001:sub-1');
  // DB integration gate (once test DB is provisioned):
  // Resend against PostgreSQL and verify cancelled root task is NOT revived by uq_tasks_idempotency_key.
});

test('Smoke 2: forbidden endpoint is blocked and AUTHZ_DENIED after_state strips sensitive data', () => {
  assert.throws(
    () => assertServiceCallAllowed('svc-automation-ingest', 'POST', '/api/v1/tasks/:id/review', 'k1'),
    /ENDPOINT_NOT_ALLOWLISTED/,
  );
  assert.throws(
    () => assertServiceCallAllowed('svc-automation-scheduler', 'POST', '/api/v1/tasks', 'k2'),
    /ENDPOINT_NOT_ALLOWLISTED/,
  );

  const safeAfterState = buildSafeAuthzDeniedAfterState({
    method: 'POST',
    route: '/api/v1/tasks/:id/review',
    required_role_or_scope: ['MANAGER', 'ADMIN'],
    actor_role: 'MEMBER',
    actor_dept: '總務室',
    reason_code: 'INSUFFICIENT_ROLE',
    reason_detail: 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abcdefghij.klmnopqrst',
  });
  assert.equal(safeAfterState.reason_detail.includes('eyJ'), false);

  const redacted = redactSensitiveFields({
    authorization: 'Bearer secret-token',
    nested: { api_key: 'xyz', ok: true },
  }) as { authorization: string; nested: { api_key: string; ok: boolean } };
  assert.equal(redacted.authorization, '[REDACTED]');
  assert.equal(redacted.nested.api_key, '[REDACTED]');
  assert.equal(redacted.nested.ok, true);

  assert.throws(
    () => filterAuditLogsForReport([], { recipient_role: 'MEMBER', recipient_dept: '資訊室' }),
    /AUTHZ_DENIED/,
  );
});

test('Smoke 3: DLQ replay supports dry-run and writes OUTBOX_MANUAL_REPLAY audit entry', async () => {
  const deadEvent: OutboxDlqRecord = {
    id: '42',
    event_id: '11111111-1111-4111-8111-111111111111',
    aggregate_type: 'task',
    aggregate_id: '22222222-2222-4222-8222-222222222222',
    event_type: 'task.status_changed.v1',
    event_version: 2,
    queue_name: 'doc.callback',
    dedupe_key: 'task.status_changed.v1:22222222-2222-4222-8222-222222222222:DONE:2',
    correlation_id: 'corr-dlq-001',
    owner_dept: '資訊室',
    attempt_count: 8,
    max_attempts: 8,
    last_error: 'HTTP 503 Service Unavailable',
    created_at: '2026-12-27T06:00:00Z',
  };

  let resetCalls = 0;
  let auditCalls = 0;
  const repo = {
    async findDeadEvent(id: string) {
      return id === deadEvent.event_id ? deadEvent : null;
    },
    async resetToPending() {
      resetCalls += 1;
    },
    async writeReplayAuditLog() {
      auditCalls += 1;
    },
  };

  const dryRun = await replayDeadOutboxEvent(repo, {
    event_id: deadEvent.event_id,
    operator: 'ops-user',
    reason: 'External system recovered',
    dry_run: true,
  });
  assert.equal(dryRun.replayed, false);
  assert.equal(resetCalls, 0);
  assert.equal(auditCalls, 0);

  const replayed = await replayDeadOutboxEvent(repo, {
    event_id: deadEvent.event_id,
    operator: 'ops-user',
    reason: 'External system recovered',
    dry_run: false,
  });
  assert.equal(replayed.replayed, true);
  assert.equal(replayed.audit_action, 'OUTBOX_MANUAL_REPLAY');
  assert.equal(replayed.correlation_id, 'corr-dlq-001');
  assert.equal(resetCalls, 1);
  assert.equal(auditCalls, 1);
});
