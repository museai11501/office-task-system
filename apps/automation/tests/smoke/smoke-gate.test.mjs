import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { replayDeadOutboxEvent } from "../../dist/src/queue/dlq-replay.js";
import { JsonDlqReplayRepository } from "../../dist/src/storage/json-dlq-repository.js";
import { formatStructuredLog } from "../../dist/src/observability/logger.js";

test("smoke 1: idempotent ingestion does not resurrect CANCELLED task", () => {
  const records = new Map();
  const makeKey = (e) => `${e.source_system}:${e.source_doc_no}:${e.external_event_id}`;

  function ingest(event) {
    const key = makeKey(event);
    const existing = records.get(key);
    if (!existing) {
      records.set(key, { status: "PENDING", doc: event });
      return { httpStatus: 201, status: "PENDING" };
    }
    if (existing.status === "CANCELLED") {
      return { httpStatus: 409, status: "CANCELLED" };
    }
    return { httpStatus: 200, status: existing.status };
  }

  const base = {
    source_system: "DOC_SYS",
    source_doc_no: "DOC-2026-001",
    external_event_id: "EVT-100",
  };

  assert.equal(ingest(base).httpStatus, 201);
  assert.equal(ingest(base).httpStatus, 200);
  assert.equal(records.size, 1);

  records.get(makeKey(base)).status = "CANCELLED";
  const afterCancel = ingest(base);
  assert.equal(afterCancel.httpStatus, 409);
  assert.equal(afterCancel.status, "CANCELLED");
  assert.equal(records.size, 1);
});

test("smoke 2: AUTHZ_DENIED audit log redacts sensitive fields", () => {
  const raw = formatStructuredLog({
    level: "warn",
    message: "AUTHZ_DENIED",
    correlation_id: "corr-authz-1",
    context: {
      action: "AUTHZ_DENIED",
      owner_dept: "OPS",
      after_state: {
        token: "secret-jwt",
        cookie: "sid=abc",
        password: "pw",
        body: { raw: "sensitive" },
        reason: "missing_scope",
      },
    },
  });

  const parsed = JSON.parse(raw);
  assert.equal(parsed.correlation_id, "corr-authz-1");
  assert.equal(parsed.context.action, "AUTHZ_DENIED");
  assert.equal(parsed.context.owner_dept, "OPS");
  const serialized = JSON.stringify(parsed.context.after_state);
  assert.ok(!serialized.includes("secret-jwt"));
  assert.ok(!serialized.includes("sid=abc"));
  assert.ok(!serialized.includes("sensitive"));
});

test("smoke 3: DLQ dry-run has no side effect, replay resets to PENDING with audit", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "office-task-dlq-"));
  const storePath = path.join(dir, "dlq-state.json");
  const repo = new JsonDlqReplayRepository(storePath);

  try {
    await repo.seedDeadEvent({
      event_id: "evt-dead-1",
      dedupe_key: "dedupe-1",
      correlation_id: "corr-dead-1",
      owner_dept: "FIN",
      status: "DEAD",
      attempt_count: 8,
    });

    const dry = await replayDeadOutboxEvent(repo, {
      event_id: "evt-dead-1",
      operator: "muse",
      reason: "downstream recovered",
      dry_run: true,
    });
    assert.equal(dry.dry_run, true);
    assert.equal(dry.replayed, false);
    assert.ok(await repo.findDeadEvent("evt-dead-1"));

    const live = await replayDeadOutboxEvent(repo, {
      event_id: "evt-dead-1",
      operator: "muse",
      reason: "downstream recovered",
      dry_run: false,
    });
    assert.equal(live.replayed, true);
    assert.equal(live.audit_action, "OUTBOX_MANUAL_REPLAY");
    assert.equal(await repo.findDeadEvent("evt-dead-1"), null);

    const saved = JSON.parse(fs.readFileSync(storePath, "utf8"));
    assert.equal(saved.auditLogs.length, 1);
    assert.equal(saved.auditLogs[0].beforeStatus, "DEAD");
    assert.equal(saved.auditLogs[0].afterStatus, "PENDING");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});