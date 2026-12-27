import { buildDocIngestSingletonKey, type DocIngestEvent } from '@office-task/contracts';
import type { JobQueueAdapter } from '../queue/boss.js';
import { QUEUE_POLICIES } from '../queue/queues.js';

export interface WebhookHandlerDeps {
  queue: JobQueueAdapter;
  allowedSourceSystems: readonly string[];
}

export async function handleDocWebhook(
  deps: WebhookHandlerDeps,
  event: DocIngestEvent,
): Promise<{ accepted: boolean; singletonKey: string }> {
  if (!deps.allowedSourceSystems.includes(event.source_system)) {
    throw new Error(`SOURCE_SYSTEM_NOT_ALLOWED: ${event.source_system}`);
  }

  const singletonKey = buildDocIngestSingletonKey(
    event.source_system,
    event.source_doc_no,
    event.external_event_id,
  );
  const policy = QUEUE_POLICIES['doc.ingest'];

  await deps.queue.enqueue('doc.ingest', event, {
    singletonKey,
    ...(policy
      ? {
          retryLimit: policy.retryLimit,
          expireInSeconds: policy.expireInSeconds,
          ...(policy.deadLetterQueue ? { deadLetter: policy.deadLetterQueue } : {}),
        }
      : {}),
  });

  return { accepted: true, singletonKey };
}
