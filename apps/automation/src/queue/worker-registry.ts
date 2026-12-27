import type { JobQueueAdapter } from './boss.js';

export interface WorkerRegistryDeps {
  queue: JobQueueAdapter;
}

/**
 * Registers all automation queue workers. Implementation wired in Phase 2 development.
 */
export async function registerAllWorkers(_deps: WorkerRegistryDeps): Promise<void> {
  // Stub: bind doc.ingest, doc.attachment.sync, and doc.callback handlers once core-api is live.
}
