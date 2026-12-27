/**
 * Document Ingestion, Callback, Transactional Outbox, and DLQ contracts.
 * Aligned to docs/office-task-system-spec.md (v0.4/v0.5, Sections 7, 9.3, 9.4, 9.5).
 */
export function buildDocIngestSingletonKey(sourceSystem, sourceDocNo, eventId) {
    return `${sourceSystem}:${sourceDocNo}:${eventId}`;
}
export function buildChildTaskIdempotencyKey(sourceSystem, sourceDocNo, eventId, itemKey) {
    return `${sourceSystem}:${sourceDocNo}:${eventId}:${itemKey}`;
}
export function buildAttachmentSyncSingletonKey(taskId, externalAttachmentIdOrSha256) {
    return `${taskId}:${externalAttachmentIdOrSha256}`;
}
export function buildDocCallbackDedupeKey(taskId, targetStatus, eventVersion) {
    return `task.status_changed.v1:${taskId}:${targetStatus}:${eventVersion}`;
}
//# sourceMappingURL=doc-event.types.js.map