/**
 * Audit Log & AUTHZ_DENIED contracts with strict sensitive-field redaction.
 * Aligned to docs/office-task-system-spec.md (v0.4/v0.5, Sections 3, 9.1(2)-(3), 9.5).
 */
export const SENSITIVE_AUDIT_KEYS = [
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
const SENSITIVE_VALUE_PATTERNS = [
    /bearer\s+[a-z0-9\-._~+/]+=*/gi,
    /eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}/g,
];
function sanitizeString(value, maxLength = 256) {
    let sanitized = value;
    for (const pattern of SENSITIVE_VALUE_PATTERNS) {
        sanitized = sanitized.replace(pattern, '[REDACTED]');
    }
    return sanitized.length > maxLength ? `${sanitized.slice(0, maxLength)}...` : sanitized;
}
/**
 * Produces a strictly allowlisted, redacted AuthzDeniedAfterState object.
 */
export function buildSafeAuthzDeniedAfterState(input) {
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
export function redactSensitiveFields(value) {
    if (typeof value === 'string') {
        return sanitizeString(value, 1024);
    }
    if (Array.isArray(value)) {
        return value.map((item) => redactSensitiveFields(item));
    }
    if (value !== null && typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            const normalized = k.toLowerCase();
            if (SENSITIVE_AUDIT_KEYS.some((sensitive) => normalized.includes(sensitive))) {
                out[k] = '[REDACTED]';
            }
            else {
                out[k] = redactSensitiveFields(v);
            }
        }
        return out;
    }
    return value;
}
//# sourceMappingURL=audit.types.js.map