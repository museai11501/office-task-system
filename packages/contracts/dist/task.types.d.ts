/**
 * 5W1H Task, Attachment, Dual UI, and Idempotency contracts.
 * Aligned to docs/office-task-system-spec.md (v0.4/v0.5, Sections 2, 3, 5, 9.1, 9.2).
 */
export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'IN_REVIEW' | 'DONE' | 'CANCELLED';
export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
/**
 * Enforces XOR ownership matching chk_tasks_creator_xor in PostgreSQL.
 */
export type TaskCreatorAttribution = {
    created_by: string;
    created_by_service_account_id: null;
} | {
    created_by: null;
    created_by_service_account_id: string;
};
/**
 * Enforces XOR ownership matching chk_task_attachments_uploader_xor in PostgreSQL.
 */
export type AttachmentUploaderAttribution = {
    uploaded_by: string;
    uploaded_by_service_account_id: null;
} | {
    uploaded_by: null;
    uploaded_by_service_account_id: string;
};
export interface Task5W1HFields {
    assignee_id: string | null;
    reviewer_id: string | null;
    owner_dept: string;
    title: string;
    description: string | null;
    parent_task_id: string | null;
    start_at: string | null;
    due_at: string | null;
    completed_at: string | null;
    location: string | null;
    external_ref_url: string | null;
    purpose: string | null;
    source_doc_no: string | null;
    execution_plan: string | null;
    acceptance_criteria: string | null;
}
export type TaskRecord = Task5W1HFields & TaskCreatorAttribution & {
    id: string;
    status: TaskStatus;
    priority: TaskPriority;
    source_system: string | null;
    external_event_id: string | null;
    idempotency_key: string | null;
    version: number;
    created_at: string;
    updated_at: string;
};
/**
 * Request body for POST /api/v1/tasks when invoked by svc-automation-ingest.
 * Requires source_system, source_doc_no, external_event_id, and Idempotency-Key header.
 */
export interface CreateTaskFromDocRequest {
    title: string;
    description?: string | null;
    parent_task_id?: string | null;
    priority: TaskPriority;
    owner_dept: string;
    assignee_id?: string | null;
    reviewer_id?: string | null;
    start_at?: string | null;
    due_at?: string | null;
    location?: string | null;
    external_ref_url?: string | null;
    purpose?: string | null;
    source_system: string;
    source_doc_no: string;
    external_event_id: string;
    execution_plan?: string | null;
    acceptance_criteria?: string | null;
}
export interface TaskListQuery {
    cursor?: string;
    limit?: number;
    updated_since?: string;
    owner_dept?: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    due_before?: string;
    due_after?: string;
    parent_task_id?: string | null;
    source_system?: string;
    source_doc_no?: string;
}
export interface TaskListViewItem {
    id: string;
    parent_task_id: string | null;
    title: string;
    status: TaskStatus;
    priority: TaskPriority;
    owner_dept: string;
    assignee_id: string | null;
    reviewer_id: string | null;
    due_at: string | null;
    source_doc_no: string | null;
    version: number;
    updated_at: string;
}
export interface WhiteboardGroupColumn {
    group_key: string;
    group_label: string;
    tasks: TaskListViewItem[];
}
export interface TaskRollupStats {
    owner_dept: string;
    total: number;
    by_status: Record<TaskStatus, number>;
    overdue_count: number;
    generated_at: string;
}
export type TaskAttachmentRecord = AttachmentUploaderAttribution & {
    id: string;
    task_id: string;
    file_name: string;
    content_type: string;
    file_size_bytes: number;
    s3_bucket: string;
    s3_object_key: string;
    content_sha256: string | null;
    created_at: string;
};
export interface PresignAttachmentRequest {
    task_id: string;
    file_name: string;
    content_type: string;
    file_size_bytes: number;
    content_sha256: string;
}
export interface PresignAttachmentResponse {
    upload_url: string;
    s3_bucket: string;
    s3_object_key: string;
    expires_in_seconds: number;
}
export interface ConfirmAttachmentRequest {
    task_id: string;
    file_name: string;
    content_type: string;
    file_size_bytes: number;
    s3_bucket: string;
    s3_object_key: string;
    content_sha256: string;
}
export type IdempotencyStatus = 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';
export type IdempotencyConflictCode = 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' | 'IDEMPOTENCY_REQUEST_IN_PROGRESS' | 'DUPLICATE_SOURCE_DOCUMENT';
export interface IdempotencyKeyRecord {
    scope: string;
    idempotency_key: string;
    request_hash: string;
    status: IdempotencyStatus;
    response_status: number | null;
    response_body: Record<string, unknown> | null;
    resource_table: string | null;
    resource_id: string | null;
    correlation_id: string | null;
    created_at: string;
    expires_at: string;
}
//# sourceMappingURL=task.types.d.ts.map