/**
 * @office-task/automation entrypoint skeleton (unpublished Phase 2 scaffold).
 * Aligned to docs/office-task-system-spec.md v0.5 and docs/phase1-antigravity-plan.md.
 */

export * from './config/env.js';
export * from './clients/core-api.client.js';
export * from './clients/doc-system.client.js';
export * from './queue/boss.js';
export * from './queue/queues.js';
export * from './queue/worker-registry.js';
export * from './queue/dlq-replay.js';
export * from './ingestion/doc-to-task.mapper.js';
export * from './ingestion/webhook.handler.js';
export * from './ingestion/attachment-sync.js';
export * from './scheduler/schedules.js';
export * from './audit/cursor-store.js';
export * from './audit/rules/authz-denied.rule.js';
export * from './audit/report-generator.js';
export * from './audit/report-delivery.js';
export * from './observability/logger.js';
export * from './observability/health.js';
