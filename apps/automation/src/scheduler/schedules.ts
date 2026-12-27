import type { JobQueueAdapter } from '../queue/boss.js';
import { SCHEDULE_POLICIES } from '../queue/queues.js';

export async function registerAllSchedules(queue: JobQueueAdapter): Promise<void> {
  for (const sched of SCHEDULE_POLICIES) {
    await queue.schedule(sched.name, sched.cron, sched.timezone);
  }
}
