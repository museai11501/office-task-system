import type { TaskRollupStats } from '@office-task/contracts';

export interface DailyDigestPayload {
  date_tst: string;
  owner_dept: string;
  stats: TaskRollupStats;
}

export async function runDailyDigestJob(_dateTst: string): Promise<DailyDigestPayload[]> {
  // Stub: fetches rollup stats via svc-automation-scheduler (read-only scope tasks:read_summary).
  return [];
}
