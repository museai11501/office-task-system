/**
 * RBAC, Service Account, Scope, Endpoint Allowlist, and DB Role contracts.
 * Aligned to docs/office-task-system-spec.md (v0.4/v0.5, Sections 4, 9.1, 9.2, 9.5).
 */

export type UserRole = 'ADMIN' | 'MANAGER' | 'MEMBER' | 'AUDITOR';

export type ActorType = 'USER' | 'SERVICE_ACCOUNT' | 'SYSTEM' | 'ANONYMOUS';

export type ServiceAccountStatus = 'ACTIVE' | 'DISABLED' | 'REVOKED';

export type ServiceAccountName =
  | 'svc-automation-ingest'
  | 'svc-automation-scheduler'
  | 'svc-automation-audit';

export type ServiceAccountScope =
  | 'tasks:create_from_doc'
  | 'tasks:read_by_source'
  | 'attachments:presign_upload'
  | 'attachments:confirm'
  | 'tasks:read_summary'
  | 'audit:read'
  | 'reports:upload_audit';

export type DbRoleName =
  | 'core_app_rw'
  | 'pgboss_relay'
  | 'pgboss_worker'
  | 'audit_reader_ro';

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

export const SERVICE_ACCOUNT_POLICIES: Record<ServiceAccountName, ServiceAccountPolicy> = {
  'svc-automation-ingest': {
    name: 'svc-automation-ingest',
    scopes: [
      'tasks:create_from_doc',
      'tasks:read_by_source',
      'attachments:presign_upload',
      'attachments:confirm',
    ],
    allowed_endpoints: [
      { method: 'POST', route: '/api/v1/tasks', required_scope: 'tasks:create_from_doc' },
      { method: 'GET', route: '/api/v1/tasks', required_scope: 'tasks:read_by_source' },
      {
        method: 'POST',
        route: '/api/v1/tasks/:id/attachments/presign',
        required_scope: 'attachments:presign_upload',
      },
      {
        method: 'POST',
        route: '/api/v1/tasks/:id/attachments/confirm',
        required_scope: 'attachments:confirm',
      },
    ],
    db_roles: ['core_app_rw', 'pgboss_worker'],
    s3_write_prefix: null,
  },
  'svc-automation-scheduler': {
    name: 'svc-automation-scheduler',
    scopes: ['tasks:read_summary'],
    allowed_endpoints: [
      { method: 'GET', route: '/api/v1/tasks', required_scope: 'tasks:read_summary' },
      { method: 'GET', route: '/api/v1/tasks/rollup-stats', required_scope: 'tasks:read_summary' },
    ],
    db_roles: ['pgboss_worker'],
    s3_write_prefix: null,
  },
  'svc-automation-audit': {
    name: 'svc-automation-audit',
    scopes: ['audit:read', 'reports:upload_audit'],
    allowed_endpoints: [
      { method: 'GET', route: '/api/v1/audit-logs', required_scope: 'audit:read' },
      {
        method: 'POST',
        route: '/api/v1/audit-reports/presign-upload',
        required_scope: 'reports:upload_audit',
      },
    ],
    db_roles: ['audit_reader_ro'],
    s3_write_prefix: 'audit-reports/',
  },
};

/**
 * Explicitly forbidden endpoints across all service accounts (deny-by-default).
 */
export const SERVICE_ACCOUNT_FORBIDDEN_ROUTES: readonly { method: HttpMethod; route: string }[] = [
  { method: 'POST', route: '/api/v1/tasks/:id/review' },
  { method: 'POST', route: '/api/v1/tasks/:id/approve' },
  { method: 'POST', route: '/api/v1/tasks/:id/close' },
  { method: 'DELETE', route: '/api/v1/tasks/:id' },
  { method: 'DELETE', route: '/api/v1/tasks/:id/attachments/:attachmentId' },
  { method: 'GET', route: '/api/v1/admin/*' },
  { method: 'POST', route: '/api/v1/admin/*' },
  { method: 'PUT', route: '/api/v1/admin/*' },
  { method: 'PATCH', route: '/api/v1/admin/*' },
  { method: 'DELETE', route: '/api/v1/admin/*' },
];

export type AuthzReasonCode =
  | 'INSUFFICIENT_ROLE'
  | 'MISSING_SCOPE'
  | 'CROSS_DEPT_ACCESS'
  | 'NOT_TASK_ASSIGNEE'
  | 'ENDPOINT_NOT_ALLOWLISTED'
  | 'INVALID_TOKEN'
  | 'TOKEN_EXPIRED'
  | 'ACCOUNT_DISABLED';

export function isServiceEndpointAllowed(
  accountName: ServiceAccountName,
  method: HttpMethod,
  routeTemplate: string,
): boolean {
  const policy = SERVICE_ACCOUNT_POLICIES[accountName];
  return policy.allowed_endpoints.some(
    (entry) => entry.method === method && entry.route === routeTemplate,
  );
}
