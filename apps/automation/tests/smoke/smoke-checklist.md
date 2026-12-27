# 發布前 3 項冒煙測試與 Migration 上線檢核

依據：[office-task-system-spec.md](../../../docs/office-task-system-spec.md)（v0.5，9.5 節）

## 1. Migration 高流量上線順序（Muse 執行）
1. 先於測試庫執行 `audit_logs.actor_type` 與 `owner_dept` 歷史回填腳本，核對受影響筆數與 `NULL` 分佈。
2. 於正式庫以非交易獨立步驟執行所有 `CREATE [UNIQUE] INDEX CONCURRENTLY`。
3. 新增 `CHECK` 與 FK 約束時先執行 `ALTER TABLE ... ADD CONSTRAINT ... NOT VALID`，確認寫入無誤後再執行 `VALIDATE CONSTRAINT`。

## 2. 發布前 3 項冒煙測試（Gate Criteria）
- [ ] **測試 1 — 公文轉立冪等去重（不復活 `CANCELLED` 單）**
  - 重複送出同 `source_system` + `source_doc_no` + `external_event_id` 3 次，僅保留 1 筆任務。
  - 將任務更新為 `CANCELLED` 後再重送相同 `idempotency_key`／`external_event_id`，確認回放既有結果／409 而不重複建立或復活原單。
- [ ] **測試 2 — `AUTHZ_DENIED` 獨立留存與敏感欄位脫敏**
  - 以越權角色或缺 scope 之 Service JWT 呼叫禁止端點（如 `POST /api/v1/tasks/:id/review`）。
  - 確認回應 HTTP 403，且在交易 `ROLLBACK` 後 `audit_logs` 仍存有 `action = 'AUTHZ_DENIED'`、`owner_dept`、`correlation_id` 與脫敏後的 `after_state`（無 Token／Cookie／Password／原始 Body）。
- [ ] **測試 3 — 下游失敗進入 `v_outbox_dlq` 與帶稽核之 CLI 重放**
  - Mock 下游回傳連續 503 至 `attempt_count = max_attempts`（8 次），確認事件出現於 `v_outbox_dlq` 且 `status = 'DEAD'`。
  - 先跑 `--dry-run` 確認無副作用，再正式重放，確認 `status` 回到 `'PENDING'`（保留原 `event_id`、`dedupe_key`、`correlation_id`）且 `audit_logs` 新增 `OUTBOX_MANUAL_REPLAY`。
