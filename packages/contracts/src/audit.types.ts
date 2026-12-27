/**
 * Audit Log & AUTHZ_DENIED contracts with strict sensitive-field redaction.
 * Aligned to docs/office-task-system-spec.md (v0.4/v0.5, Sections 3, 9.1(2)-(3), 9.5).
 */

import type { ActorType, AuthzReasonCode, HttpMethod, ServiceAccountScope, UserRole } from './rbac.types.js';

export type AuditAction =
  | 'TASK_CREATE'
  | 'TASK_UPDATE'
  | 'TASK_STATUS_CHANGE'
  | 'TASK_REVIEW'
  | 'TASK_CLOSE'
  | 'TASK_CANCEL'
  | 'FILE_UPLOAD'
  | 'AUTHZ_DENIED'
  | 'OUTBOX_MANUAL_REPLAY';

/**
 * Matches chk_audit_logs_actor_consistency in PostgreSQL.
 */
export type AuditActorRef =
  | { actor_type: 'USER'; actor_id: string; service_account_id: null }
  | { actor_type: 'SERVICE_ACCOUNT'; actor_id: null; service_account_id: string }
  | { actor_type: 'SYSTEM' | 'ANONYMOUS'; actor_id: null; service_account_id: null };

export type AuditLogRecord = AuditActorRef & {
  id: string; // BIGSERIAL returned as string to avoid JS precision loss
  action: AuditAction;
  target_table: string;
  target_id: string | null; // Nullable only when action === 'AUTHZ_DENIED'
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

export const SENSITIVE_AUDIT_KEYS: readonly string[] = [
  'authorization',
  'token',
  'access_token',
  'refresh_token',
  'jwt',
  'secret',
  'secret_hash',
  'client_secret',
  'password',
  'passwd',
  'cookie',
  'set-cookie',
  'api_key',
  'apikey',
  'x-api-key',
  'body',
  'raw_body',
  'payload',
  'private_key',
];

const SENSITIVE_VALUE_PATTERNS: readonly RegExp[] = [
  /bearer\s+[a-z0-9\-._~+/]+=*/gi,
  /eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}/g,
];

function sanitizeString(value: string, maxLength = 256): string {
  let sanitized = value;
  for (const pattern of SENSITIVE_VALUE_PATTERNS) {
    sanitized = sanitized.replace(pattern, '[REDACTED]');
  }
  return sanitized.length > maxLength ? `${sanitized.slice(0, maxLength)}...` : sanitized;
}

/**
 * Produces a strictly allowlisted, redacted AuthzDeniedAfterState object.
 */
export function buildSafeAuthzDeniedAfterState(input: AuthzDeniedAfterState): AuthzDeniedAfterState {
  return {
    method: input.method,
    route: sanitizeString(input.route, 128),
    required_role_or_scope: [...input.required_role_or_scope],
    actor_role: input.actor_role,
    actor_dept: input.actor_dept ? sanitizeString(input.actor_dept, 100) : null,
    reason_code: input.reason_code,
    reason_detail: sanitizeString(input.reason_detail, 256),
  };
}

/**
 * Generic deep key redactor for arbitrary audit snapshots / logs.
 */
export function redactSensitiveFields(value: unknown): unknown {
  if (typeof value === 'string') {
    return sanitizeString(value, 1024);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveFields(item));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const normalized = k.toLowerCase();
      if (SENSITIVE_AUDIT_KEYS.some((sensitive) => normalized.includes(sensitive))) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveFields(v);
      }
    }
    return out;
  }
  return value;
}

export type AuditActorTypeCheck = ActorType;
