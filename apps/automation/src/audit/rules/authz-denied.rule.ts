import type { AuditLogRecord } from '@office-task/contracts';
import type { AnomalyFinding } from './burst-mutation.rule.js';

/**
 * Flags repeated AUTHZ_DENIED attempts grouped by actor or IP.
 */
export function detectAuthzDeniedProbes(
  logs: readonly AuditLogRecord[],
  threshold = 5,
): AnomalyFinding[] {
  const buckets = new Map<string, AuditLogRecord[]>();

  for (const log of logs) {
    if (log.action !== 'AUTHZ_DENIED') {
      continue;
    }
    const actorKey =
      log.actor_id ?? log.service_account_id ?? (log.ip_address ? `ip:${log.ip_address}` : 'anonymous');
    const existing = buckets.get(actorKey) ?? [];
    existing.push(log);
    buckets.set(actorKey, existing);
  }

  const findings: AnomalyFinding[] = [];
  for (const [actorKey, entries] of buckets.entries()) {
    if (entries.length >= threshold) {
      const sample = entries[entries.length - 1];
      findings.push({
        rule_name: 'authz-denied-probe',
        severity: 'HIGH',
        owner_dept: sample?.owner_dept ?? null,
        correlation_id: sample?.correlation_id ?? null,
        summary: `Detected ${entries.length} AUTHZ_DENIED events for ${actorKey}`,
        evidence_audit_ids: entries.map((e) => e.id),
      });
    }
  }
  return findings;
}
