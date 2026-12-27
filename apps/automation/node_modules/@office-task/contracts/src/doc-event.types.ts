/**
 * Document Ingestion, Callback, Transactional Outbox, and DLQ contracts.
 * Aligned to docs/office-task-system-spec.md (v0.4/v0.5, Sections 7, 9.3, 9.4, 9.5).
 */

import type { TaskPriority, TaskStatus } from './task.types.js';

export interface DocAttachmentRef {
  external_attachment_id: string;
  file_name: string;
  content_type: string;
  file_size_bytes: number;
  sha256: string;
  download_url: string;
}

export interface DocIngestChildItem {
  item_key: string;
  title: string;
  description?: string | null;
  owner_dept: string;
  assignee_id?: string | null;
  due_at?: string | null;
  priority?: TaskPriority;
}

export interface DocIngestEvent {
  source_system: string;
  source_doc_no: string;
  external_event_id: string;
  correlation_id: string;
  occurred_at: string;
  title: string;
  description?: string | null;
  owner_dept: string;
  priority: TaskPriority;
  due_at?: string | null;
  purpose?: string | null;
  external_ref_url?: string | null;
  children?: DocIngestChildItem[];
  attachments?: DocAttachmentRef[];
}

export interface DocCallbackEvent {
  event_id: string;
  task_id: string;
  source_system: string;
  source_doc_no: string;
  target_status: TaskStatus;
  event_version: number;
  owner_dept: string;
  correlation_id: string;
  occurred_at: string;
}

export type OutboxStatus = 'PENDING' | 'PROCESSING' | 'PUBLISHED' | 'RETRY_WAIT' | 'DEAD';

export type OutboxEventType =
  | 'task.created.v1'
  | 'task.status_changed.v1'
  | 'task.attachment_confirmed.v1';

export type QueueName =
  | 'doc.ingest'
  | 'doc.attachment.sync'
  | 'doc.callback'
  | 'doc.ingest.dlq'
  | 'doc.attachment.dlq'
  | 'doc.callback.dlq';

export interface OutboxEventRecord<TPayload = Record<string, unknown>> {
  id: string; // BIGSERIAL
  event_id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: OutboxEventType;
  event_version: number;
  queue_name: QueueName;
  dedupe_key: string;
  correlation_id: string | null;
  owner_dept: string | null;
  payload: TPayload;
  status: OutboxStatus;
  attempt_count: number;
  max_attempts: number;
  available_at: string;
  locked_at: string | null;
  locked_by: string | null;
  last_error: string | null;
  boss_job_id: string | null;
  created_at: string;
  published_at: string | null;
}

/**
 * Mirrors PostgreSQL view v_outbox_dlq.
 */
export interface OutboxDlqRecord {
  id: string;
  event_id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: OutboxEventType;
  event_version: number;
  queue_name: QueueName;
  dedupe_key: string;
  correlation_id: string | null;
  owner_dept: string | null;
  attempt_count: number;
  max_attempts: number;
  last_error: string | null;
  created_at: string;
}

export interface OutboxManualReplayRequest {
  event_id: string;
  operator: string;
  reason: string;
  dry_run: boolean;
}

export function buildDocIngestSingletonKey(
  sourceSystem: string,
  sourceDocNo: string,
  eventId: string,
): string {
  return `${sourceSystem}:${sourceDocNo}:${eventId}`;
}

export function buildChildTaskIdempotencyKey(
  sourceSystem: string,
  sourceDocNo: string,
  eventId: string,
  itemKey: string,
): string {
  return `${sourceSystem}:${sourceDocNo}:${eventId}:${itemKey}`;
}

export function buildAttachmentSyncSingletonKey(
  taskId: string,
  externalAttachmentIdOrSha256: string,
): string {
  return `${taskId}:${externalAttachmentIdOrSha256}`;
}

export function buildDocCallbackDedupeKey(
  taskId: string,
  targetStatus: TaskStatus,
  eventVersion: number,
): string {
  return `task.status_changed.v1:${taskId}:${targetStatus}:${eventVersion}`;
}
