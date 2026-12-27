export const AUDIT_REPORT_S3_PREFIX = 'audit-reports/';

export function assertAuditReportObjectKey(objectKey: string): void {
  if (!objectKey.startsWith(AUDIT_REPORT_S3_PREFIX) || objectKey.includes('..')) {
    throw new Error(`INVALID_AUDIT_REPORT_PREFIX: ${objectKey}`);
  }
}
