import {
  buildChildTaskIdempotencyKey,
  buildDocIngestSingletonKey,
  type CreateTaskFromDocRequest,
  type DocIngestEvent,
} from '@office-task/contracts';

export interface MappedDocTaskBatch {
  singletonKey: string;
  rootIdempotencyKey: string;
  rootTask: CreateTaskFromDocRequest;
  children: Array<{
    idempotencyKey: string;
    request: Omit<CreateTaskFromDocRequest, 'parent_task_id'>;
  }>;
}

/**
 * Pure mapper converting an incoming DocIngestEvent into deterministic idempotent 5W1H requests.
 */
export function mapDocEventToTaskBatch(event: DocIngestEvent): MappedDocTaskBatch {
  const singletonKey = buildDocIngestSingletonKey(
    event.source_system,
    event.source_doc_no,
    event.external_event_id,
  );

  const rootTask: CreateTaskFromDocRequest = {
    title: event.title,
    description: event.description ?? null,
    parent_task_id: null,
    priority: event.priority,
    owner_dept: event.owner_dept,
    due_at: event.due_at ?? null,
    purpose: event.purpose ?? null,
    external_ref_url: event.external_ref_url ?? null,
    source_system: event.source_system,
    source_doc_no: event.source_doc_no,
    external_event_id: event.external_event_id,
  };

  const children = (event.children ?? []).map((child) => ({
    idempotencyKey: buildChildTaskIdempotencyKey(
      event.source_system,
      event.source_doc_no,
      event.external_event_id,
      child.item_key,
    ),
    request: {
      title: child.title,
      description: child.description ?? null,
      priority: child.priority ?? event.priority,
      owner_dept: child.owner_dept,
      assignee_id: child.assignee_id ?? null,
      due_at: child.due_at ?? event.due_at ?? null,
      purpose: event.purpose ?? null,
      external_ref_url: event.external_ref_url ?? null,
      source_system: event.source_system,
      source_doc_no: event.source_doc_no,
      external_event_id: event.external_event_id,
    },
  }));

  return {
    singletonKey,
    rootIdempotencyKey: singletonKey,
    rootTask,
    children,
  };
}
