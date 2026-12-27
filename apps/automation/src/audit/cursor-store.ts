/**
 * Incremental cursor store for audit_logs.id scanning (uses audit_reader_ro DB role).
 */
export interface AuditCursorStore {
  getLastScannedId(ruleName: string): Promise<string>;
  saveLastScannedId(ruleName: string, auditLogId: string): Promise<void>;
}
