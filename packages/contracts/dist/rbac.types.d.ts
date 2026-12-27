/**
 * RBAC, Service Account, Scope, Endpoint Allowlist, and DB Role contracts.
 * Aligned to docs/office-task-system-spec.md (v0.4/v0.5, Sections 4, 9.1, 9.2, 9.5).
 */
export type UserRole = 'ADMIN' | 'MANAGER' | 'MEMBER' | 'AUDITOR';
export type ActorType = 'USER' | 'SERVICE_ACCOUNT' | 'SYSTEM' | 'ANONYMOUS';
export type ServiceAccountStatus = 'ACTIVE' | 'DISABLED' | 'REVOKED';
export type ServiceAccountName = 'svc-automation-ingest' | 'svc-automation-scheduler' | 'svc-automation-audit';
export type ServiceAccountScope = 'tasks:create_from_doc' | 'tasks:read_by_source' | 'attachments:presign_upload' | 'attachments:confirm' | 'tasks:read_summary' | 'audit:read' | 'reports:upload_audit';
export type DbRoleName = 'core_app_rw' | 'pgboss_relay' | 'pgboss_worker' | 'audit_reader_ro';
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export interface EndpointAllowlistEntry {
    method: HttpMethod;
    route: string;
    required_scope: ServiceAccountScope;
}
export interface ServiceAccountPolicy {
    name: ServiceAccountName;
    scopes: readonly ServiceAccountScope[];
    allowed_endpoints: readonly EndpointAllowlistEntry[];
    /**
     * Effective PostgreSQL role access path (direct or indirect via core-api).
     */
    db_roles: readonly DbRoleName[];
    s3_write_prefix: string | null;
}
/**
 * Mirrors service_accounts table (no plaintext secrets permitted).
 */
export interface ServiceAccountRecord {
    id: string;
    name: ServiceAccountName | string;
    description: string | null;
    status: ServiceAccountStatus;
    allowed_scopes: ServiceAccountScope[];
    allowed_depts: string[] | null;
    key_id: string | null;
    token_ttl_seconds: number;
    rotated_at: string | null;
    expires_at: string | null;
    last_used_at: string | null;
    created_at: string;
    updated_at: string;
}
/**
 * Short-lived Service JWT claims.
 * Core API middleware must reject tokens where typ !== 'svc+jwt' on service routes.
 */
export interface ServiceJwtClaims {
    typ: 'svc+jwt';
    iss: string;
    aud: string;
    sub: string;
    jti: string;
    svc_name: ServiceAccountName;
    scopes: ServiceAccountScope[];
    allowed_depts: string[] | null;
    iat: number;
    exp: number;
}
export declare const SERVICE_ACCOUNT_POLICIES: Record<ServiceAccountName, ServiceAccountPolicy>;
/**
 * Explicitly forbidden endpoints across all service accounts (deny-by-default).
 */
export declare const SERVICE_ACCOUNT_FORBIDDEN_ROUTES: readonly {
    method: HttpMethod;
    route: string;
}[];
export type AuthzReasonCode = 'INSUFFICIENT_ROLE' | 'MISSING_SCOPE' | 'CROSS_DEPT_ACCESS' | 'NOT_TASK_ASSIGNEE' | 'ENDPOINT_NOT_ALLOWLISTED' | 'INVALID_TOKEN' | 'TOKEN_EXPIRED' | 'ACCOUNT_DISABLED';
export declare function isServiceEndpointAllowed(accountName: ServiceAccountName, method: HttpMethod, routeTemplate: string): boolean;
//# sourceMappingURL=rbac.types.d.ts.map