import { buildAttachmentSyncSingletonKey, type DocAttachmentRef } from '@office-task/contracts';

export const ALLOWED_ATTACHMENT_MIME_TYPES: readonly string[] = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

export interface AttachmentSyncTask {
  taskId: string;
  singletonKey: string;
  attachment: DocAttachmentRef;
  correlationId: string;
}

export function createAttachmentSyncPayload(
  taskId: string,
  attachment: DocAttachmentRef,
  correlationId: string,
): AttachmentSyncTask {
  if (!ALLOWED_ATTACHMENT_MIME_TYPES.includes(attachment.content_type)) {
    throw new Error(`UNSUPPORTED_CONTENT_TYPE: ${attachment.content_type}`);
  }
  return {
    taskId,
    singletonKey: buildAttachmentSyncSingletonKey(taskId, attachment.sha256 || attachment.external_attachment_id),
    attachment,
    correlationId,
  };
}
