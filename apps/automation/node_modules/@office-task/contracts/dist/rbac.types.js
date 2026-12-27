/**
 * RBAC, Service Account, Scope, Endpoint Allowlist, and DB Role contracts.
 * Aligned to docs/office-task-system-spec.md (v0.4/v0.5, Sections 4, 9.1, 9.2, 9.5).
 */
export const SERVICE_ACCOUNT_POLICIES = {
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
export const SERVICE_ACCOUNT_FORBIDDEN_ROUTES = [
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
export function isServiceEndpointAllowed(accountName, method, routeTemplate) {
    const policy = SERVICE_ACCOUNT_POLICIES[accountName];
    return policy.allowed_endpoints.some((entry) => entry.method === method && entry.route === routeTemplate);
}
//# sourceMappingURL=rbac.types.js.map