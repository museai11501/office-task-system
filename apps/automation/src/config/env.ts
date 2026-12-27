/**
 * Runtime environment configuration skeleton for apps/automation.
 * Note: Secrets must be injected via secret manager / env vars, never committed.
 */

export interface AutomationConfig {
  timezone: 'Asia/Taipei';
  coreApiBaseUrl: string;
  pgBossSchema: string;
  pgBossPoolMax: number;
  auditReaderPoolMax: number;
  relayPollIntervalMs: number;
  relayBatchSize: number;
  relayStuckLockMinutes: number;
  outboxPublishedRetentionDays: number;
  serviceTokenMaxTtlSeconds: number;
  allowedSourceSystems: readonly string[];
}

export const DEFAULT_AUTOMATION_CONFIG: AutomationConfig = {
  timezone: 'Asia/Taipei',
  coreApiBaseUrl: 'http://localhost:3000',
  pgBossSchema: 'pgboss',
  pgBossPoolMax: 5,
  auditReaderPoolMax: 2,
  relayPollIntervalMs: 1500,
  relayBatchSize: 50,
  relayStuckLockMinutes: 5,
  outboxPublishedRetentionDays: 30,
  serviceTokenMaxTtlSeconds: 900,
  allowedSourceSystems: ['EDOC_GOV'],
};

export function loadAutomationConfig(env: Record<string, string | undefined>): AutomationConfig {
  const ttl = Number(env['SERVICE_TOKEN_MAX_TTL_SECONDS'] ?? DEFAULT_AUTOMATION_CONFIG.serviceTokenMaxTtlSeconds);
  if (!Number.isFinite(ttl) || ttl <= 0 || ttl > 3600) {
    throw new Error('SERVICE_TOKEN_MAX_TTL_SECONDS must be between 1 and 3600');
  }

  return {
    ...DEFAULT_AUTOMATION_CONFIG,
    coreApiBaseUrl: env['CORE_API_BASE_URL'] ?? DEFAULT_AUTOMATION_CONFIG.coreApiBaseUrl,
    pgBossSchema: env['PGBOSS_SCHEMA'] ?? DEFAULT_AUTOMATION_CONFIG.pgBossSchema,
    pgBossPoolMax: Number(env['PGBOSS_POOL_MAX'] ?? DEFAULT_AUTOMATION_CONFIG.pgBossPoolMax),
    auditReaderPoolMax: Number(env['AUDIT_READER_POOL_MAX'] ?? DEFAULT_AUTOMATION_CONFIG.auditReaderPoolMax),
    relayPollIntervalMs: Number(env['RELAY_POLL_INTERVAL_MS'] ?? DEFAULT_AUTOMATION_CONFIG.relayPollIntervalMs),
    relayBatchSize: Number(env['RELAY_BATCH_SIZE'] ?? DEFAULT_AUTOMATION_CONFIG.relayBatchSize),
    serviceTokenMaxTtlSeconds: ttl,
  };
}
