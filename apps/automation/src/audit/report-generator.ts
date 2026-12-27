import {
  redactSensitiveFields,
  type AuditLogRecord,
  type UserRole,
} from '@office-task/contracts';

export interface AuditReportScope {
  recipient_role: UserRole;
  recipient_dept: string | null;
}

/**
 * Enforces RBAC scope and sensitive-field redaction before emitting any audit report.
 */
export function filterAuditLogsForReport(
  logs: readonly AuditLogRecord[],
  scope: AuditReportScope,
): Record<string, unknown>[] {
  if (scope.recipient_role === 'MEMBER') {
    throw new Error('AUTHZ_DENIED: MEMBER cannot access audit reports');
  }

  const visible = logs.filter((log) => {
    if (scope.recipient_role === 'ADMIN' || scope.recipient_role === 'AUDITOR') {
      return true;
    }
    return scope.recipient_dept !== null && log.owner_dept === scope.recipient_dept;
  });

  return visible.map((log) => redactSensitiveFields(log) as Record<string, unknown>);
}
