export interface HealthStatus {
  ok: boolean;
  pg_boss_backlog: number;
  outbox_dlq_count: number;
  checked_at: string;
}

export function evaluateHealth(pgBossBacklog: number, outboxDlqCount: number): HealthStatus {
  return {
    ok: outboxDlqCount === 0,
    pg_boss_backlog: pgBossBacklog,
    outbox_dlq_count: outboxDlqCount,
    checked_at: new Date().toISOString(),
  };
}
