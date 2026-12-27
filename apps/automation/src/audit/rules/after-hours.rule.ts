import type { AuditLogRecord } from '@office-task/contracts';
import type { AnomalyFinding } from './burst-mutation.rule.js';

export function detectAfterHoursMutations(_logs: readonly AuditLogRecord[]): AnomalyFinding[] {
  // Stub: evaluates timestamps in Asia/Taipei working window.
  return [];
}
