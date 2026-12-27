import type { QueueName } from '@office-task/contracts';

export interface QueuePolicy {
  name: QueueName | string;
  retryLimit: number;
  retryBackoffSeconds: number;
  expireInSeconds: number;
  deadLetterQueue: QueueName | null;
}

export interface SchedulePolicy {
  name: string;
  cron: string;
  timezone: 'Asia/Taipei';
  retryLimit: number;
  singletonWindowDescription: string;
}

export const QUEUE_POLICIES: Record<string, QueuePolicy> = {
  'doc.ingest': {
    name: 'doc.ingest',
    retryLimit: 5,
    retryBackoffSeconds: 15,
    expireInSeconds: 120,
    deadLetterQueue: 'doc.ingest.dlq',
  },
  'doc.attachment.sync': {
    name: 'doc.attachment.sync',
    retryLimit: 4,
    retryBackoffSeconds: 15,
    expireInSeconds: 300,
    deadLetterQueue: 'doc.attachment.dlq',
  },
  'doc.callback': {
    name: 'doc.callback',
    retryLimit: 6,
    retryBackoffSeconds: 15,
    expireInSeconds: 60,
    deadLetterQueue: 'doc.callback.dlq',
  },
};

export const SCHEDULE_POLICIES: readonly SchedulePolicy[] = [
  {
    name: 'digest.daily',
    cron: '0 8 * * 1-5',
    timezone: 'Asia/Taipei',
    retryLimit: 2,
    singletonWindowDescription: 'digest.daily:YYYY-MM-DD',
  },
  {
    name: 'reminder.overdue',
    cron: '0 9,14 * * 1-5',
    timezone: 'Asia/Taipei',
    retryLimit: 2,
    singletonWindowDescription: 'reminder.overdue:YYYY-MM-DDTHH',
  },
  {
    name: 'audit.anomaly.scan',
    cron: '*/15 * * * *',
    timezone: 'Asia/Taipei',
    retryLimit: 2,
    singletonWindowDescription: 'audit.anomaly:YYYY-MM-DDTHH:mm',
  },
  {
    name: 'audit.report.daily',
    cron: '30 1 * * *',
    timezone: 'Asia/Taipei',
    retryLimit: 3,
    singletonWindowDescription: 'audit.report:YYYY-MM-DD',
  },
  {
    name: 'reconcile.attachments',
    cron: '0 2 * * *',
    timezone: 'Asia/Taipei',
    retryLimit: 2,
    singletonWindowDescription: 'reconcile.attachments:YYYY-MM-DD',
  },
];

export const OUTBOX_RELAY_MAX_ATTEMPTS = 8;

/**
 * Exponential backoff with jitter matching spec Section 9.3.
 * delay = min(1800s, 5s * 2^(attempt - 1)) * random(0.8, 1.2)
 */
export function computeRelayBackoffSeconds(attemptCount: number, jitterFactor = 1): number {
  const safeAttempt = Math.max(1, attemptCount);
  const clampedJitter = Math.min(1.2, Math.max(0.8, jitterFactor));
  const base = Math.min(1800, 5 * 2 ** (safeAttempt - 1));
  return Math.round(base * clampedJitter);
}
