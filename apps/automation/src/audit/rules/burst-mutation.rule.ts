import type { AuditLogRecord } from '@office-task/contracts';

export interface AnomalyFinding {
  rule_name: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  owner_dept: string | null;
  correlation_id: string | null;
  summary: string;
  evidence_audit_ids: string[];
}

export function detectBurstMutations(_logs: readonly AuditLogRecord[]): AnomalyFinding[] {
  // Stub: configured after dry-run threshold calibration.
  return [];
}
