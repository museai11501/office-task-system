import type { OutboxEventRecord, QueueName } from '@office-task/contracts';

/**
 * Abstraction layer over pg-boss (allows future swap to Redis + BullMQ).
 * In production, uses PostgreSQL role `pgboss_worker` / `pgboss_relay` in `pgboss` schema.
 */
export interface EnqueueOptions {
  singletonKey: string;
  retryLimit?: number;
  expireInSeconds?: number;
  deadLetter?: QueueName;
}

export interface JobQueueAdapter {
  start(): Promise<void>;
  stop(): Promise<void>;
  enqueue<TPayload>(queue: QueueName, payload: TPayload, options: EnqueueOptions): Promise<string | null>;
  registerWorker<TPayload>(
    queue: QueueName,
    handler: (payload: TPayload) => Promise<void>,
  ): Promise<void>;
  schedule(name: string, cron: string, timezone: 'Asia/Taipei', data?: Record<string, unknown>): Promise<void>;
}

/**
 * Outbox Relay contract: polls outbox_events via FOR UPDATE SKIP LOCKED
 * using DB role `pgboss_relay` (SELECT/UPDATE only, no DELETE).
 */
export interface OutboxRelayPort {
  claimBatch(batchSize: number, workerId: string): Promise<OutboxEventRecord[]>;
  markPublished(id: string, bossJobId: string): Promise<void>;
  markRetryWait(id: string, nextAttemptCount: number, delaySeconds: number, errorMessage: string): Promise<void>;
  markDead(id: string, errorMessage: string): Promise<void>;
  reclaimStuckLocks(olderThanMinutes: number): Promise<number>;
}
