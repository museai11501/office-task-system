/**
 * Audit Log & AUTHZ_DENIED contracts with strict sensitive-field redaction.
 * Aligned to docs/office-task-system-spec.md (v0.4/v0.5, Sections 3, 9.1(2)-(3), 9.5).
 */
import type { ActorType, AuthzReasonCode, HttpMethod, ServiceAccountScope, UserRole } from './rbac.types.js';
export type AuditAction = 'TASK_CREATE' | 'TASK_UPDATE' | 'TASK_STATUS_CHANGE' | 'TASK_REVIEW' | 'TASK_CLOSE' | 'TASK_CANCEL' | 'FILE_UPLOAD' | 'AUTHZ_DENIED' | 'OUTBOX_MANUAL_REPLAY';
/**
 * Matches chk_audit_logs_actor_consistency in PostgreSQL.
 */
export type AuditActorRef = {
    actor_type: 'USER';
    actor_id: string;
    service_account_id: null;
} | {
    actor_type: 'SERVICE_ACCOUNT';
    actor_id: null;
    service_account_id: string;
} | {
    actor_type: 'SYSTEM' | 'ANONYMOUS';
    actor_id: null;
    service_account_id: null;
};
export type AuditLogRecord = AuditActorRef & {
    id: string;
    action: AuditAction;
    target_table: string;
    target_id: string | null;
    owner_dept: string | null;
    correlation_id: string | null;
    reason_code: AuthzReasonCode | string | null;
    before_state: Record<string, unknown> | null;
    after_state: Record<string, unknown> | null;
    ip_address: string | null;
    created_at: string;
};
/**
 * Strict allowlist payload stored in audit_logs.after_state for AUTHZ_DENIED.
 * Never store Authorization headers, JWTs, API keys, passwords, cookies, or raw request bodies.
 */
export interface AuthzDeniedAfterState {
    method: HttpMethod;
    route: string;
    required_role_or_scope: readonly (UserRole | ServiceAccountScope)[];
    actor_role: UserRole | 'SERVICE_ACCOUNT' | 'ANONYMOUS';
    actor_dept: string | null;
    reason_code: AuthzReasonCode;
    reason_detail: string;
}
export type AuthzDeniedAuditInput = AuditActorRef & {
    action: 'AUTHZ_DENIED';
    target_table: string;
    target_id: string | null;
    /** Target resource department if resolvable; NEVER substitute actor's own department. */
    owner_dept: string | null;
    correlation_id: string;
    reason_code: AuthzReasonCode;
    before_state: null;
    after_state: AuthzDeniedAfterState;
    ip_address: string | null;
};
export declare const SENSITIVE_AUDIT_KEYS: readonly string[];
/**
 * Produces a strictly allowlisted, redacted AuthzDeniedAfterState object.
 */
export declare function buildSafeAuthzDeniedAfterState(input: AuthzDeniedAfterState): AuthzDeniedAfterState;
/**
 * Generic deep key redactor for arbitrary audit snapshots / logs.
 */
export declare function redactSensitiveFields(value: unknown): unknown;
export type AuditActorTypeCheck = ActorType;
//# sourceMappingURL=audit.types.d.ts.map