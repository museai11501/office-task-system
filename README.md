# office-task-system

Monorepo for `office-task-system` (pnpm + TypeScript), featuring the resilient task worker (`@office-task/automation`).

## Structure

- `packages/contracts`: Shared TypeScript contracts and types.
- `apps/automation`: Task ingestion, DLQ CLI/replay tooling, audit rules, and `src/workers/task-worker.ts`.
- `docs`: System specifications and phase plans.

## Worker Guarantees (`task-worker.ts`)

- **Atomic I/O**: Writes via `.tmp` files followed by `renameSync` to prevent partial reads/writes.
- **Idempotency**: Deduplicates using `correlationId` / `eventId`.
- **Retries & DLQ**: Exponential backoff retries up to `maxAttempts`, then routes exhausted tasks to DLQ.
- **Stale Recovery**: Recovers tasks stuck in `processing` past the 5-minute threshold back to `pending`.

## Commands

```powershell
pnpm install --offline
pnpm --filter @office-task/automation build
node --test apps/automation/tests/workers/task-worker.test.mjs
```
