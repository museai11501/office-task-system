# 辦公室任務管理系統架構設計與派工規格書 (Office Task Management System)

> **文件定位**：本文件為「Single Source of Truth（單一事實來源）」，供協作 AI 代理人（Muse 與 Google Antigravity）在規劃、開發、稽核與部署時遵循。

---

## 1. 系統目標與雙 UI 介面架構
系統採用雙視圖（Dual UI）設計，滿足主管總覽與承辦人執行的不同情境：

* **白板視圖（Whiteboard View）**
  * 用途：跨單位協調、主管晨會檢視、任務依賴與進度拖曳（Kanban / 狀態泳道）。
  * 支援依「承辦單位」、「優先級」、「截止日」分組與篩選。
* **任務清單視圖（Task List View）**
  * 用途：日常批次處理、高密度欄位檢視、快速篩選與匯出報表。
  * 支援子任務展開（透過 `parent_task_id` 呈現層級關係）與狀態即時更新。

---

## 2. 5W1H 核心資料欄位規範
每筆任務必須包含完整的 5W1H 結構化資訊，確保權責清晰：

| 維度 | 欄位名稱 | 說明 |
| :--- | :--- | :--- |
| **Who** | `assignee_id` / `owner_dept` / `reviewer_id` | 承辦人、主責單位、覆核主管 |
| **What** | `title` / `description` / `parent_task_id` | 任務標題、具體內容、母子任務關聯 |
| **When** | `start_at` / `due_at` / `completed_at` | 起始時間、截止期限、實際完成時間 |
| **Where** | `location` / `external_ref_url` | 執行地點或關聯公文／系統連結 |
| **Why** | `purpose` / `source_doc_no` | 立案目的、來源公文號或會議決議依據 |
| **How** | `execution_plan` / `acceptance_criteria` / `evidence_urls` | 執行步驟、驗收標準、佐證附件 |

---

## 3. PostgreSQL 資料庫 Schema 設計

```sql
-- 1. 使用者與角色權限 (RBAC)
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) UNIQUE NOT NULL,
    display_name VARCHAR(100) NOT NULL,
    department VARCHAR(100) NOT NULL,
    role VARCHAR(32) NOT NULL CHECK (role IN ('ADMIN', 'MANAGER', 'MEMBER', 'AUDITOR')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. 任務主表 (支援母子任務階層與 5W1H)
CREATE TABLE tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    parent_task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
    title VARCHAR(255) NOT NULL,
    description TEXT,
    status VARCHAR(32) NOT NULL DEFAULT 'TODO' CHECK (status IN ('TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE', 'CANCELLED')),
    priority VARCHAR(16) NOT NULL DEFAULT 'MEDIUM' CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT')),
    
    -- Who
    assignee_id UUID REFERENCES users(id),
    reviewer_id UUID REFERENCES users(id),
    owner_dept VARCHAR(100) NOT NULL,
    
    -- When
    start_at TIMESTAMPTZ,
    due_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    
    -- Where & Why & How
    location VARCHAR(255),
    external_ref_url TEXT,
    purpose TEXT,
    source_doc_no VARCHAR(100),
    execution_plan TEXT,
    acceptance_criteria TEXT,
    
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_tasks_parent_id ON tasks(parent_task_id);
CREATE INDEX idx_tasks_assignee_id ON tasks(assignee_id);
CREATE INDEX idx_tasks_status_due ON tasks(status, due_at);

-- 3. 佐證檔案附件 (S3 整合)
CREATE TABLE task_attachments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    file_name VARCHAR(255) NOT NULL,
    content_type VARCHAR(100) NOT NULL,
    file_size_bytes BIGINT NOT NULL,
    s3_bucket VARCHAR(128) NOT NULL,
    s3_object_key TEXT NOT NULL,
    uploaded_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. 稽核日誌 (Audit Logging)
CREATE TABLE audit_logs (
    id BIGSERIAL PRIMARY KEY,
    actor_id UUID REFERENCES users(id),
    action VARCHAR(64) NOT NULL,          -- 例如: TASK_CREATE, TASK_STATUS_CHANGE, FILE_UPLOAD
    target_table VARCHAR(64) NOT NULL,
    target_id UUID NOT NULL,
    before_state JSONB,
    after_state JSONB,
    ip_address INET,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_logs_target ON audit_logs(target_table, target_id);
CREATE INDEX idx_audit_logs_created_at ON audit_logs(created_at DESC);
```

## 4. RBAC 權限控管矩陣
| 操作項目 | ADMIN | MANAGER | MEMBER | AUDITOR |
| :--- | :---: | :---: | :---: | :---: |
| 建立 / 指派任務 | ✅ | ✅（限本單位） | ❌（僅可建立個人待辦） | ❌ |
| 修改任務狀態與佐證 | ✅ | ✅ | ✅（限本人承辦） | ❌ |
| 覆核 / 結案 | ✅ | ✅ | ❌ | ❌ |
| 檢視 audit_logs 稽核紀錄 | ✅ | 僅本單位 | ❌ | ✅（全系統唯讀） |
| 系統與角色管理 | ✅ | ❌ | ❌ | ❌ |

## 5. S3 佐證檔案上傳流程
1. 前端向後端申請上傳許可（task_id, file_name, content_type, file_size_bytes）。
2. 後端驗證 RBAC 與大小／副檔名後產生 S3 Presigned PUT URL（TTL 5～15 分鐘）。
3. 前端直傳 S3。
4. 回呼後端寫入 task_attachments 並記錄 audit_logs（FILE_UPLOAD）。

## 6. AI 代理人分工邊界
- Muse：PostgreSQL Migration、RBAC 中介層、S3 Presigned URL、雙 UI 骨架。
- Google Antigravity：跨系統自動化、排程彙整、公文轉立非同步串接、audit_logs 稽核報表；第一階段先以唯讀規劃模式輸出計畫與風險。

---

## 7. 技術棧與佇列／排程決策
* **後端與排程**：Node.js / TypeScript
* **非同步佇列與排程**：優先採用 **PostgreSQL `pg-boss`**（降低初期維運成本，並與既有 PostgreSQL 維持良好的交易一致性；若後續吞吐量放大再評估遷移至 Redis + BullMQ）。
* **前端**：維持雙視圖架構（Whiteboard View / Task List View）與第 4 節 RBAC 介面規格；第一階段先產出可對接 API 的 TypeScript 型別定義與介面骨架。

---

## 8. 待 Muse 評估之 Migration 增修備註（Phase 1 建議）
> **狀態更新（v0.4）**：本節 3 項提案已於**第 9 節「交接補遺定案與 Migration SQL 草稿」**完成定案（含 Service Account 與 Transactional Outbox 策略）；本節保留原提案內容供對照。
>
> **說明**：以下 3 項為 Antigravity 提出、並經專案拍板同步給 Muse 評估納入 PostgreSQL Migration 的增修項目。第 3 節既有 Schema 暫維持原貌，待 Muse 完成 Migration 設計與確認後再正式定版。

### 8.1 冪等鍵／唯一索引（防重複建單與公文轉立重送）
* **目的**：防止外部公文系統重送 Webhook 或 Worker 重試造成重複建立母／子任務。
* **建議方向**（供 Muse 評估擇一或併用）：
  * 於 `tasks` 新增 `source_system VARCHAR(64)`、`external_event_id VARCHAR(128)`、`idempotency_key VARCHAR(255)`，並建立部分唯一索引（Partial Unique Index）：
    * `idempotency_key`：`CREATE UNIQUE INDEX idx_tasks_idempotency_key ON tasks(idempotency_key) WHERE idempotency_key IS NOT NULL;`
    * 或公文來源組合：`CREATE UNIQUE INDEX idx_tasks_source_doc ON tasks(source_system, source_doc_no) WHERE source_system IS NOT NULL AND source_doc_no IS NOT NULL AND parent_task_id IS NULL;`
  * 若採通用 API 冪等機制，亦可額外建立 `idempotency_keys` 資料表（保存 `key`、`request_hash`、`response_status`、`response_body`、`expires_at`）。

### 8.2 `audit_logs` 補充 `owner_dept`、`correlation_id` 與對應索引
* **目的**：
  * 支援 `MANAGER`「僅本單位」檢視 `audit_logs`（避免僅靠 `target_id` JOIN `tasks`，在跨表查詢效能不佳或任務遭刪除時遺失單位歸屬）。
  * 串聯「公文 Webhook → `pg-boss` Job → 建立任務 → 附件上傳 → 外部回寫」完整追蹤鏈（Distributed Tracing / Request Correlation）。
* **建議新增欄位與索引**：
  * `owner_dept VARCHAR(100)`（建議於寫入稽核當下快照所屬單位；系統層級事件可為 `NULL`）
  * `correlation_id UUID` 或 `VARCHAR(128)`
  * 建議複合索引：
    * `CREATE INDEX idx_audit_logs_actor_created ON audit_logs(actor_id, created_at DESC);`
    * `CREATE INDEX idx_audit_logs_action_created ON audit_logs(action, created_at DESC);`
    * `CREATE INDEX idx_audit_logs_dept_created ON audit_logs(owner_dept, created_at DESC);`
    * `CREATE INDEX idx_audit_logs_correlation ON audit_logs(correlation_id) WHERE correlation_id IS NOT NULL;`

### 8.3 新增 `AUTHZ_DENIED` 稽核事件
* **目的**：讓 RBAC 中介層攔截的越權嘗試（HTTP 403）可被完整留存，供 Antigravity 異常偵測模組識別權限探測與跨單位異常存取。
* **建議規範**：
  * `action` 統一值：`AUTHZ_DENIED`
  * 必填上下文：`actor_id`（若未登入可為 `NULL`）、`owner_dept`（目標資源所屬單位，若可判定）、`target_table` / `target_id`（目標資源，若路由層無法取得特定 UUID 可評估是否放寬 `target_id` 為可空或採固定哨兵 UUID）、`after_state`（建議記錄 `method`、`route`、`required_role_or_scope`、`reason_code`，**禁止記錄密碼、Token 或敏感 payload**）、`ip_address`、`correlation_id`。
  * **重要設計提醒**：`AUTHZ_DENIED` 寫入不得隨業務交易 Rollback（須獨立提交或由 middleware 非同步可靠寫入）。

> **附加待 Muse 確認事項**：自動化寫入帳號（對應 `tasks.created_by` 與 `audit_logs.actor_id` 的 Service Account UUID）之權限邊界、以及是否採獨立 PostgreSQL Schema 管理 `pg-boss` 資料表（預設 `pgboss` schema）與 Read-only 稽核帳號。

---

## 9. 交接補遺定案與 Migration SQL 草稿（v0.4 定案）
> **章節對照說明**：本節對應外部交接補遺之 3 項議題（非原檔第 8 節提案原文，因原檔第 7 節為技術棧決策，依文件順序編為第 9 節）。以下定案經確認後，即可正式進入第二階段建立 `packages/contracts` 與 `apps/automation` 骨架。

### 9.1 3 項 Migration 增修定案

#### (1) 冪等鍵與唯一索引（防重複建單／公文轉立重送）
採「**通用 `idempotency_keys` 資料表 + `tasks`／`task_attachments` 部分唯一索引（Partial Unique Index）**」雙層防線：
* **`tasks` 新增欄位**：`source_system VARCHAR(64)`、`external_event_id VARCHAR(128)`、`idempotency_key VARCHAR(255)`、`version INT NOT NULL DEFAULT 1`（供樂觀鎖與 `doc.callback` 的 `event_version`）。
* **部分唯一索引定案**：
  * `uq_tasks_idempotency_key`（`(idempotency_key) WHERE idempotency_key IS NOT NULL`）：**刻意不排除 `CANCELLED`**，避免原單遭取消後因網路重試被「復活」重複建單；業務上若需重新立案，須使用新的 `idempotency_key`。
  * `uq_tasks_source_doc_root_active`（`(source_system, source_doc_no) WHERE source_system IS NOT NULL AND source_doc_no IS NOT NULL AND parent_task_id IS NULL AND status <> 'CANCELLED'`）：**排除 `CANCELLED`**，確保同一公文同一時間僅有一筆有效**母任務**；若原誤建母任務已取消，允許更正後重新轉立；人工建單（`source_system IS NULL`）與子任務（`parent_task_id IS NOT NULL`）不受限制。
  * `uq_tasks_source_event_root`（`(source_system, external_event_id) WHERE source_system IS NOT NULL AND external_event_id IS NOT NULL AND parent_task_id IS NULL`）：防止同一外部事件重送重複建立母任務（即使原單已取消）；子任務另以決定性 `idempotency_key`（如 `source_system:source_doc_no:event_id:item_key`）防護。
  * `uq_task_attachments_sha256`（`(task_id, content_sha256) WHERE content_sha256 IS NOT NULL`）：於 `task_attachments` 補齊 `content_sha256 CHAR(64)` 防止重複附件寫入。
* **`idempotency_keys` 通用表與衝突處理**：
  * 主鍵 `(scope, idempotency_key)`（`scope` 例如 `svc:<id>:POST:/api/v1/tasks` 或 `user:<id>:POST:/api/v1/tasks`），避免跨呼叫者撞鍵；預設保留 7 天（`expires_at`）。
  * 同 key 且 `status = 'COMPLETED'` 且 `request_hash`（SHA-256）相符 → 回放原 `response_status` / `response_body`（附 `Idempotent-Replay: true`）。
  * 同 key 但 `request_hash` 不符 → 回 `409 Conflict`（`IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`）。
  * 同 key 且 `status = 'IN_PROGRESS'` → 回 `409 Conflict`（`IDEMPOTENCY_REQUEST_IN_PROGRESS`）供 caller 退避重試。
  * 若併發競態觸發 PostgreSQL 唯一約束錯誤 `23505` → 轉換為回傳既有有效任務（屬性相符時）或 `409 Conflict`（`DUPLICATE_SOURCE_DOCUMENT`）。

#### (2) `audit_logs` 擴充與索引定案
* **新增欄位**：
  * `owner_dept VARCHAR(100)`：於寫入當下快照**目標資源**所屬單位，支援 `MANAGER` 僅查本單位，避免關聯任務刪除後遺失歸屬；全系統層級或無法判定之請求可為 `NULL`。
  * `correlation_id VARCHAR(128)`：採用 `VARCHAR(128)`（相容 UUID、W3C Trace ID 與外部公文追蹤碼），貫穿 `Webhook → Outbox → pg-boss → Core API → Callback` 全鏈路。
  * `actor_type VARCHAR(32) NOT NULL DEFAULT 'USER'`：區分 `'USER' | 'SERVICE_ACCOUNT' | 'SYSTEM' | 'ANONYMOUS'`。
  * `service_account_id UUID REFERENCES service_accounts(id)`：搭配 `CHECK` 約束確保 `actor_id` 與 `service_account_id` 依 `actor_type` 嚴格互斥。
  * `reason_code VARCHAR(64)`：結構化原因碼，加速統計與 `AUTHZ_DENIED` 異常偵測查詢。
* **既有資料回填**：Migration 須先以 `tasks.owner_dept` 回填歷史紀錄並將原 `actor_id IS NULL` 標記為 `actor_type = 'SYSTEM'`，再套用 `CHECK` 約束。
* **權限模型**：`audit_logs` 採 Append-only（`core_app_rw` 僅 `INSERT, SELECT`；`audit_reader_ro` 僅 `SELECT` 必要欄位／View）。

#### (3) `AUTHZ_DENIED` 稽核事件定案
* **放寬 `target_id` 為可空**：`ALTER TABLE audit_logs ALTER COLUMN target_id DROP NOT NULL`，並加上 `CHECK (action = 'AUTHZ_DENIED' OR target_id IS NOT NULL)`。原因：集合／管理層越權（例如 `MEMBER` 呼叫 `GET /api/v1/audit-logs` 或無效 UUID 參數）無單一資源 UUID，避免以假造哨兵 UUID 污染統計。
* **標準欄位映射**：

| 欄位 | 填入規範 |
| :--- | :--- |
| `action` | 固定 `'AUTHZ_DENIED'` |
| `actor_type` / `actor_id` / `service_account_id` | 已驗簽者填入對應身分；Token 缺失／無效則設 `actor_type = 'ANONYMOUS'`、雙 ID 皆 `NULL` |
| `target_table` / `target_id` | 可定位具體資源時填入（如 `'tasks'` + UUID）；否則填入 `'audit_logs'` / `'route'` 等，且 `target_id` 為 `NULL` |
| `owner_dept` | 目標資源所屬單位（若可判定）；**禁止**誤填為操作者單位冒充目標單位 |
| `reason_code` | 例：`INSUFFICIENT_ROLE`、`MISSING_SCOPE`、`CROSS_DEPT_ACCESS`、`NOT_TASK_ASSIGNEE`、`ENDPOINT_NOT_ALLOWLISTED`、`INVALID_TOKEN`、`TOKEN_EXPIRED`、`ACCOUNT_DISABLED` |
| `correlation_id` | 讀取 `X-Correlation-Id`；若缺失則由 API 中介層自動生成 |
| `ip_address` | 來自受信任反向代理之來源 IP |
| `before_state` | `NULL` |
| `after_state` | 最小白名單 JSONB：`method`、`route`（模板路徑）、`required_role_or_scope`、`actor_role`、`actor_dept`、`reason_code`、`reason_detail`；**嚴禁記錄 JWT、API Key、`Authorization` Header、密碼、Cookie 或原始請求 Body** |

* **交易隔離與防灌爆**：`AUTHZ_DENIED` 須透過獨立連線／autocommit（或於業務交易 `ROLLBACK` 後獨立寫入）持久化，絕不可隨業務交易回滾；對單一 IP／身分的高頻探測須加上限流或聚合防灌爆，並保留結構化錯誤日誌作為 fallback。

---

### 9.2 Service Account 策略定案
* **基本原則**：`apps/automation` 等自動化／背景工作者**嚴禁沿用一般使用者 JWT**、**嚴禁賦予 `ADMIN` 角色**、**採獨立 `service_accounts` 資料表管理身分**（不寫入 `users` 表，避免誤登入雙 UI 或取得使用者 Session）。
* **核心 Schema 配合調整**：`tasks.created_by` 與 `task_attachments.uploaded_by` 放寬為可空，分別新增 `created_by_service_account_id`、`uploaded_by_service_account_id`（外鍵指向 `service_accounts(id)`），並以互斥 `CHECK` 約束確保每筆資料明確歸屬單一真實人類或 Service Account。
* **認證與輪換機制**：
  * 採用 **短效 Service JWT（`typ: "svc+jwt"`、RS256/EdDSA 非對稱簽章、TTL ≤ 15 分鐘）**，簽發端驗證 `iss` / `aud` / `sub` / `scopes` / `jti`；中介層嚴格區分 `typ` 防止與一般使用者 JWT 混用。
  * 資料庫僅儲存公鑰／金鑰雜湊（`key_id`、`public_key_pem` 或 `secret_hash`），禁止存明文密鑰；支援雙金鑰寬限期輪換與 `status = 'REVOKED'` 即時撤銷。
  * 所有寫入端點強制帶 `X-Correlation-Id` 與 `Idempotency-Key`；採 **Deny-by-default**（未列於 allowlist 之端點一律回 403 並記 `AUTHZ_DENIED`）。
* **職責拆分與最小權限矩陣**：

| Service Account 名稱 | Scopes | 允許呼叫的端點 / 存取介面 | 資料範圍與硬性限制 |
| :--- | :--- | :--- | :--- |
| `svc-automation-ingest`（公文轉立／附件同步） | `tasks:create_from_doc`<br>`tasks:read_by_source`<br>`attachments:presign_upload`<br>`attachments:confirm` | `POST /api/v1/tasks`<br>`GET /api/v1/tasks?source_system=&source_doc_no=`<br>`POST /api/v1/tasks/:id/attachments/presign`<br>`POST /api/v1/tasks/:id/attachments/confirm` | 僅限 `source_system` 白名單與 `allowed_depts`（若設限）；`POST /api/v1/tasks` 強制帶 `source_system`、`source_doc_no`、`external_event_id`、`Idempotency-Key`；附件限 MIME／大小白名單與 `content_sha256`。**禁止**覆核／結案、修改人工任務、刪除資料、存取 `audit_logs` 與 `users`。 |
| `svc-automation-scheduler`（晨會摘要／逾期提醒／進度彙整） | `tasks:read_summary` | `GET /api/v1/tasks`（游標分頁 + `updated_since` / `owner_dept` / `status` / `due_*`）<br>`GET /api/v1/tasks/rollup-stats` | 僅唯讀聚合摘要欄位（不含附件 Presigned URL）；通知發送前須依收件人 `role` + `owner_dept` 裁剪。**完全禁止所有寫入端點**。 |
| `svc-automation-audit`（異常偵測與稽核報表） | `audit:read`<br>`reports:upload_audit` | 透過獨立唯讀 DB Role `audit_reader_ro` 查詢 `audit_logs` 及對帳必要中繼資料欄位（或唯讀 API `GET /api/v1/audit-logs`）；S3 僅限寫入 `audit-reports/` 前綴 | 全系統唯讀稽核中繼資料，脫敏後產出報表；**禁止**存取業務表寫入權、禁止存取密鑰欄位、禁止覆蓋／刪除已歸檔報表。 |

* **明確禁止清單（全 Service Account 適用）**：覆核／核准／結案（`/tasks/:id/review`、`/approve`、`/close`）、任務或附件刪除、角色與使用者管理（`/api/v1/admin/*`）、`service_accounts` 管理。
* **PostgreSQL Role 隔離（4 組）**：
  1. `core_app_rw`（Muse `core-api`）：業務表讀寫、`outbox_events` `INSERT/SELECT`、`audit_logs` 僅 `INSERT/SELECT`。
  2. `pgboss_relay`（Outbox Relay）：`outbox_events` 僅 `SELECT/UPDATE`（禁 `DELETE`）、`pgboss` schema 投遞權。
  3. `pgboss_worker`（`apps/automation` Worker）：僅存取 `pgboss` schema。
  4. `audit_reader_ro`（稽核分析）：僅 `SELECT` 必要欄位／唯讀 View。

---

### 9.3 Transactional Outbox 策略定案
* **寫入與投遞流程**：
  1. **業務同交易寫入**：業務異動（如建單、狀態變更、附件確認）須在**單一 PostgreSQL Transaction** 內同步完成：`tasks`／`task_attachments` 異動 + `audit_logs` 寫入 + `outbox_events`（`status = 'PENDING'`）寫入 + （若適用）`idempotency_keys` 更新為 `COMPLETED`。
  2. **Relay 原子交接至 `pg-boss`**：由獨立 Relay 服務以 `LISTEN/NOTIFY` 加速 + 定期輪詢（預設 1～2 秒）保底，透過 `SELECT ... FOR UPDATE SKIP LOCKED` 批次領取待處理事件（支援多實例水平擴展）：
     * **初期同庫推薦模式**：在單一交易內將 `outbox_events` 寫入 `pg-boss`（帶 `singletonKey = dedupe_key`）並更新 `status = 'PUBLISHED'`, `published_at = NOW()`, `boss_job_id`，達成同庫無遺失交接。
     * **演進相容介面**：Relay 與 Consumer 仍依「At-least-once + 冪等消費」契約實作，未來若拆庫或遷移 Redis + BullMQ 無需改動業務端寫入邏輯。
* **三道去重防線**：
  1. **Producer 層**：`outbox_events.dedupe_key` 唯一約束（`ON CONFLICT (dedupe_key) DO NOTHING`），例：`task.status_changed.v1:<task_id>:<target_status>:<version>`。
  2. **Relay → `pg-boss` 層**：入列強制指定 `singletonKey = outbox_events.dedupe_key`。
  3. **Consumer 層**：Worker 對外部系統／S3／通知呼叫均攜帶 `event_id` 或決定性冪等鍵，確保重試不產生重複副作用。
* **重試、退避與卡死鎖回收**：
  * **第 1 層（Relay → `pg-boss`）**：`max_attempts = 8`，指數退避 + jitter：`delay = min(1800s, 5s * 2^(attempt_count - 1)) * random(0.8, 1.2)`；若屬不可重試錯誤（payload schema 錯誤、未知 `queue_name`），立即轉為 `DEAD`。
  * **Stuck Lock Recovery**：週期檢查 `status = 'PROCESSING' AND locked_at < NOW() - INTERVAL '5 minutes'`，自動回收為 `RETRY_WAIT` 避免 Relay 當機造成永久卡單。
  * **第 2 層（Worker → 外部系統）**：沿用既有 `pg-boss` 佇列拓撲（`doc.ingest` 5 次、`doc.attachment.sync` 4 次、`doc.callback` 6 次，退避 + jitter）。
* **死信（DLQ）、告警與人工重放**：
  * Outbox DLQ：`status = 'DEAD'` 保留於 `outbox_events`（搭配 `v_outbox_dlq` 檢視表），**禁止自動刪除**；`COUNT(*) > 0` 即觸發告警（含 `event_id`、`event_type`、`correlation_id`、`last_error`）。
  * `pg-boss` DLQ：維持各佇列專屬 `deadLetter`（`doc.ingest.dlq`、`doc.attachment.dlq`、`doc.callback.dlq`），保留至人工處置完成。
  * **人工安全重放**：僅透過受控維運 CLI（支援 `--dry-run`、強制 `--operator` 與原因），維持原 `event_id` / `dedupe_key` / `correlation_id` 重設為 `PENDING`（`attempt_count = 0`、`available_at = NOW()`），並同步寫入 `audit_logs`（`action = 'OUTBOX_MANUAL_REPLAY'`、`target_table = 'outbox_events'`、`target_id = event_id`）。
  * **資料保留清理**：`PUBLISHED` 事件保留 14～30 天後由離峰排程分批刪除（每批 `LIMIT 5000`），避免長交易鎖表與膨脹。

---

### 9.4 Migration SQL 草稿（`0002_phase1_addendum.sql`）
> **套用注意事項**：本草稿對應第 3 節初版 Schema，預設於綠色環境（初期上線前）以單一交易執行；若未來於已有高流量資料之正式環境套用索引，請將 `CREATE [UNIQUE] INDEX` 改為獨立非交易步驟並加上 `CONCURRENTLY`。

```sql
BEGIN;

-- ============================================================
-- 1. Service Accounts (獨立自動化身分，與人類 users 表分離)
-- ============================================================
CREATE TABLE IF NOT EXISTS service_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) UNIQUE NOT NULL,          -- 例: svc-automation-ingest
    description TEXT,
    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'
        CHECK (status IN ('ACTIVE', 'DISABLED', 'REVOKED')),
    allowed_scopes TEXT[] NOT NULL DEFAULT '{}',
    allowed_depts TEXT[],                       -- NULL 表示受 scope 規範之全單位
    key_id VARCHAR(64),
    public_key_pem TEXT,                        -- 僅存公鑰或驗證雜湊，禁止存明文 Secret
    secret_hash TEXT,
    token_ttl_seconds INT NOT NULL DEFAULT 900
        CHECK (token_ttl_seconds > 0 AND token_ttl_seconds <= 3600),
    rotated_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ,
    last_used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_service_accounts_credential
        CHECK (public_key_pem IS NOT NULL OR secret_hash IS NOT NULL OR status <> 'ACTIVE')
);

CREATE INDEX IF NOT EXISTS idx_service_accounts_status
    ON service_accounts (status);

-- ============================================================
-- 2. tasks 與 task_attachments 增修（冪等來源、版本號、Service Account 歸屬）
-- ============================================================
ALTER TABLE tasks
    ADD COLUMN IF NOT EXISTS source_system VARCHAR(64),
    ADD COLUMN IF NOT EXISTS external_event_id VARCHAR(128),
    ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(255),
    ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS created_by_service_account_id UUID REFERENCES service_accounts(id);

ALTER TABLE tasks
    ALTER COLUMN created_by DROP NOT NULL;

ALTER TABLE tasks
    ADD CONSTRAINT chk_tasks_creator_xor
    CHECK ((created_by IS NOT NULL) <> (created_by_service_account_id IS NOT NULL));

-- (2a) 冪等鍵唯一索引：不排除 CANCELLED，防止網路重試復活已取消單
CREATE UNIQUE INDEX IF NOT EXISTS uq_tasks_idempotency_key
    ON tasks (idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- (2b) 外部公文母任務唯一索引：排除 CANCELLED，允許誤建取消後更正重立
CREATE UNIQUE INDEX IF NOT EXISTS uq_tasks_source_doc_root_active
    ON tasks (source_system, source_doc_no)
    WHERE source_system IS NOT NULL
      AND source_doc_no IS NOT NULL
      AND parent_task_id IS NULL
      AND status <> 'CANCELLED';

-- (2c) 外部事件母任務唯一索引：避免同一事件重送重建母任務
CREATE UNIQUE INDEX IF NOT EXISTS uq_tasks_source_event_root
    ON tasks (source_system, external_event_id)
    WHERE source_system IS NOT NULL
      AND external_event_id IS NOT NULL
      AND parent_task_id IS NULL;

-- (2d) 任務附件：補齊 sha256 去重與 Service Account 上傳歸屬
ALTER TABLE task_attachments
    ADD COLUMN IF NOT EXISTS content_sha256 CHAR(64),
    ADD COLUMN IF NOT EXISTS uploaded_by_service_account_id UUID REFERENCES service_accounts(id);

ALTER TABLE task_attachments
    ALTER COLUMN uploaded_by DROP NOT NULL;

ALTER TABLE task_attachments
    ADD CONSTRAINT chk_task_attachments_uploader_xor
    CHECK ((uploaded_by IS NOT NULL) <> (uploaded_by_service_account_id IS NOT NULL));

CREATE UNIQUE INDEX IF NOT EXISTS uq_task_attachments_sha256
    ON task_attachments (task_id, content_sha256)
    WHERE content_sha256 IS NOT NULL;

-- ============================================================
-- 3. 通用 API 冪等紀錄表
-- ============================================================
CREATE TABLE IF NOT EXISTS idempotency_keys (
    scope VARCHAR(128) NOT NULL,                -- 例: svc:<id>:POST:/api/v1/tasks
    idempotency_key VARCHAR(255) NOT NULL,
    request_hash CHAR(64) NOT NULL,             -- SHA-256 of canonical request body
    status VARCHAR(16) NOT NULL DEFAULT 'IN_PROGRESS'
        CHECK (status IN ('IN_PROGRESS', 'COMPLETED', 'FAILED')),
    response_status INT,
    response_body JSONB,
    resource_table VARCHAR(64),
    resource_id UUID,
    correlation_id VARCHAR(128),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days'),
    PRIMARY KEY (scope, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_keys_expires_at
    ON idempotency_keys (expires_at);

-- ============================================================
-- 4. audit_logs 擴充與 AUTHZ_DENIED 支援
-- ============================================================
ALTER TABLE audit_logs
    ADD COLUMN IF NOT EXISTS owner_dept VARCHAR(100),
    ADD COLUMN IF NOT EXISTS correlation_id VARCHAR(128),
    ADD COLUMN IF NOT EXISTS actor_type VARCHAR(32) NOT NULL DEFAULT 'USER',
    ADD COLUMN IF NOT EXISTS service_account_id UUID REFERENCES service_accounts(id),
    ADD COLUMN IF NOT EXISTS reason_code VARCHAR(64);

-- 歷史資料回填（確保套用 CHECK 約束前資料一致）
UPDATE audit_logs
SET actor_type = 'SYSTEM'
WHERE actor_id IS NULL AND actor_type = 'USER';

UPDATE audit_logs a
SET owner_dept = t.owner_dept
FROM tasks t
WHERE a.target_table = 'tasks'
  AND a.target_id = t.id
  AND a.owner_dept IS NULL;

UPDATE audit_logs a
SET owner_dept = t.owner_dept
FROM task_attachments ta
JOIN tasks t ON t.id = ta.task_id
WHERE a.target_table = 'task_attachments'
  AND a.target_id = ta.id
  AND a.owner_dept IS NULL;

-- 放寬 target_id 支援路由／集合層 AUTHZ_DENIED 事件
ALTER TABLE audit_logs
    ALTER COLUMN target_id DROP NOT NULL;

ALTER TABLE audit_logs
    ADD CONSTRAINT chk_audit_logs_actor_type
    CHECK (actor_type IN ('USER', 'SERVICE_ACCOUNT', 'SYSTEM', 'ANONYMOUS'));

ALTER TABLE audit_logs
    ADD CONSTRAINT chk_audit_logs_actor_consistency
    CHECK (
        (actor_type = 'USER' AND actor_id IS NOT NULL AND service_account_id IS NULL)
        OR (actor_type = 'SERVICE_ACCOUNT' AND actor_id IS NULL AND service_account_id IS NOT NULL)
        OR (actor_type IN ('SYSTEM', 'ANONYMOUS') AND actor_id IS NULL AND service_account_id IS NULL)
    );

ALTER TABLE audit_logs
    ADD CONSTRAINT chk_audit_logs_target_id
    CHECK (action = 'AUTHZ_DENIED' OR target_id IS NOT NULL);

-- 稽核查詢與異常偵測複合索引
CREATE INDEX IF NOT EXISTS idx_audit_logs_dept_created
    ON audit_logs (owner_dept, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_correlation
    ON audit_logs (correlation_id)
    WHERE correlation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created
    ON audit_logs (actor_id, created_at DESC)
    WHERE actor_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_audit_logs_svc_created
    ON audit_logs (service_account_id, created_at DESC)
    WHERE service_account_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created
    ON audit_logs (action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_authz_denied_recent
    ON audit_logs (created_at DESC, owner_dept)
    WHERE action = 'AUTHZ_DENIED';

-- ============================================================
-- 5. Transactional Outbox 資料表與 DLQ 檢視表
-- ============================================================
CREATE TABLE IF NOT EXISTS outbox_events (
    id BIGSERIAL PRIMARY KEY,
    event_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    aggregate_type VARCHAR(64) NOT NULL,        -- 例: 'task', 'task_attachment'
    aggregate_id UUID NOT NULL,
    event_type VARCHAR(100) NOT NULL,           -- 例: 'task.status_changed.v1'
    event_version INT NOT NULL DEFAULT 1,
    queue_name VARCHAR(100) NOT NULL,           -- 目標 pg-boss queue 名稱
    dedupe_key VARCHAR(255) NOT NULL UNIQUE,    -- Producer / Relay / pg-boss 統一去重鍵
    correlation_id VARCHAR(128),
    owner_dept VARCHAR(100),
    payload JSONB NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'PROCESSING', 'PUBLISHED', 'RETRY_WAIT', 'DEAD')),
    attempt_count INT NOT NULL DEFAULT 0,
    max_attempts INT NOT NULL DEFAULT 8
        CHECK (max_attempts > 0),
    available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    locked_at TIMESTAMPTZ,
    locked_by VARCHAR(128),
    last_error TEXT,
    boss_job_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    published_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_outbox_events_poll
    ON outbox_events (available_at, id)
    WHERE status IN ('PENDING', 'RETRY_WAIT');

CREATE INDEX IF NOT EXISTS idx_outbox_events_stuck_lock
    ON outbox_events (locked_at)
    WHERE status = 'PROCESSING';

CREATE INDEX IF NOT EXISTS idx_outbox_events_dlq
    ON outbox_events (created_at DESC)
    WHERE status = 'DEAD';

CREATE INDEX IF NOT EXISTS idx_outbox_events_published_at
    ON outbox_events (published_at)
    WHERE status = 'PUBLISHED';

CREATE INDEX IF NOT EXISTS idx_outbox_events_correlation
    ON outbox_events (correlation_id)
    WHERE correlation_id IS NOT NULL;

CREATE OR REPLACE VIEW v_outbox_dlq AS
SELECT
    id,
    event_id,
    aggregate_type,
    aggregate_id,
    event_type,
    event_version,
    queue_name,
    dedupe_key,
    correlation_id,
    owner_dept,
    attempt_count,
    max_attempts,
    last_error,
    created_at
FROM outbox_events
WHERE status = 'DEAD'
ORDER BY created_at DESC;

-- 備註：DB Role（core_app_rw / pgboss_relay / pgboss_worker / audit_reader_ro）
-- 建議於獨立佈建腳本依環境建立並配置 GRANT，避免密碼／角色建立與業務 DDL 耦合。

COMMIT;
```

### 9.5 確認放行與上線前檢查點（Phase 2 核對基準）
* **核准狀態**：已拍板接受 `service_accounts` 與 `users` 分離設計（`tasks.created_by`、`task_attachments.uploaded_by` 放寬可空並新增 `*_service_account_id` 與互斥 XOR 約束）；放行進入 Phase 2 建立 `packages/contracts` 與 `apps/automation` 骨架（以 `v0.4` 定案為準，介面維持 `"private": true` 未發布）。
* **工作區基準**：`C:\dev\office-task-system`。
* **Migration 上線順序（高流量環境）**：
  1. 先於測試庫驗證歷史資料回填腳本（`audit_logs.actor_type` 與 `owner_dept` 回填結果無異常筆數）。
  2. 以非交易獨立步驟執行 `CREATE [UNIQUE] INDEX CONCURRENTLY`，避免長時間鎖表。
  3. 新增 `CHECK`／外鍵約束時先採 `ADD CONSTRAINT ... NOT VALID`（瞬間完成、不阻塞既有讀寫），確認無異常後再執行 `VALIDATE CONSTRAINT ...`。
* **Service Account 與 DB Role 對應確認**：

| 元件／Service Account | API Scopes | 對應 PostgreSQL Role | 邊界說明 |
| :--- | :--- | :--- | :--- |
| `apps/core-api`（Muse） | — | `core_app_rw` | 業務表讀寫、`outbox_events` `INSERT/SELECT`、`audit_logs` 僅 `INSERT/SELECT` |
| `svc-automation-ingest` | `tasks:create_from_doc`, `tasks:read_by_source`, `attachments:presign_upload`, `attachments:confirm` | 經 `core-api`（間接 `core_app_rw`）＋ 佇列消費 `pgboss_worker` | 不直連核心業務表；嚴禁覆核／結案／刪除 |
| `svc-automation-scheduler` | `tasks:read_summary` | 經 `core-api`（唯讀 scope）＋ 排程 `pgboss_worker` | 完全禁止任何寫入端點；通知前依 `role` + `owner_dept` 裁剪 |
| `svc-automation-audit` | `audit:read`, `reports:upload_audit` | `audit_reader_ro` | 僅 `SELECT` 稽核與對帳必要欄位／View；S3 僅限寫入 `audit-reports/` |
| Outbox Relay（內部投遞器） | — | `pgboss_relay` | `outbox_events` 僅 `SELECT/UPDATE`（禁 `DELETE`）＋ `pgboss` schema 投遞權 |

* **敏感欄位過濾**：`AUTHZ_DENIED.after_state` 須經過白名單結構與鍵名／特徵過濾（`authorization`, `token`, `jwt`, `secret`, `password`, `cookie`, `api_key`, `body` 等一律移除或遮罩）。
* **解鎖發布前 3 項冒煙測試（Gate Criteria）**：
  1. **公文轉立冪等與不復活取消單**：重複送出同一公文事件僅保留 1 筆任務；若以相同 `idempotency_key`／`external_event_id` 重送已 `CANCELLED` 單，不得重複建立或復活原單。
  2. **`AUTHZ_DENIED` 獨立留存**：越權或缺 scope 請求回 HTTP 403，並寫入含 `owner_dept`、`correlation_id` 且已脫敏 `after_state` 之 `AUTHZ_DENIED` 紀錄，且業務交易 `ROLLBACK` 後紀錄仍存在。
  3. **Outbox DLQ 與稽核重放**：模擬下游連續失敗達 `max_attempts` 後事件進入 `v_outbox_dlq`，再透過受控 CLI（`--dry-run` → 正式重放）驗證重設回 `PENDING`（保留原 `event_id`／`dedupe_key`／`correlation_id`）並寫入 `OUTBOX_MANUAL_REPLAY` 稽核紀錄。

---

## 10. 修訂紀錄 (Revision History)
| 日期 | 修訂者 | 版本 | 摘要 |
| :--- | :--- | :---: | :--- |
| 2026-12-27 | Project | v0.1 | 建立初版規格（雙 UI、5W1H、PostgreSQL Schema、RBAC、S3 上傳流程、AI 分工邊界）。 |
| 2026-12-27 | Google Antigravity | v0.2 | 修正 SQL 程式碼區塊結尾與移除重複的第 4～6 節排版問題。 |
| 2026-12-27 | Google Antigravity | v0.3 | 新增第 7 節技術棧決策（Node.js / TypeScript + PostgreSQL `pg-boss`）、第 8 節待 Muse 評估之 3 項 Migration 增修備註（冪等鍵／唯一索引、`audit_logs` 補欄位與索引、`AUTHZ_DENIED` 事件）與第 9 節修訂紀錄；同步清理空白雜檔 `docs/新增 文字文件.txt`。 |
| 2026-12-27 | Google Antigravity | v0.4 | 新增第 9 節交接補遺定案（3 項 Migration 增修定案、Service Account 最小權限策略、Transactional Outbox 策略）與 `0002_phase1_addendum.sql` Migration 草稿；原修訂紀錄順延為第 10 節。 |
| 2026-12-27 | Google Antigravity | v0.5 | 新增 9.5 節放行確認、高流量 Migration 上線順序（`CONCURRENTLY` + `NOT VALID`/`VALIDATE CONSTRAINT`）、Service Account ↔ DB Role 對應表與發布前 3 項冒煙測試；同步建立未發布之 `packages/contracts` 與 `apps/automation` 骨架。 |


