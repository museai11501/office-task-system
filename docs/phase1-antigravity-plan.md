# 第一階段實作計畫：Google Antigravity 負責模組（Node.js / TypeScript + `pg-boss`）

> **文件狀態**：Phase 1 規劃定稿（尚未開始撰寫正式業務程式碼）  
> **依據文件**：[office-task-system-spec.md](./office-task-system-spec.md)（v0.3）  
> **負責範圍**：跨系統自動化、排程彙整、公文轉立非同步串接、`audit_logs` 異常偵測與稽核報表  
> **技術棧**：Node.js / TypeScript + PostgreSQL `pg-boss`（後續高吞吐量時再評估遷移 Redis + BullMQ）

---

## 1. 第一階段目標與範圍界線

### 本階段交付（規劃與契約對齊）
* 鎖定與 **Muse** 的 PostgreSQL Migration 增修備註（冪等鍵、`audit_logs` 擴充、`AUTHZ_DENIED`）、API / 事件契約與 Service Account 權限邊界。
* 定義 Antigravity 自動化服務與排程／稽核模組的目錄結構、佇列拓撲、重試與 DLQ 策略。
* 盤點技術風險與驗證方式，作為第二階段（Phase 2）進入正式開發的放行條件（Exit Criteria）。
* 配合前端雙視圖（Whiteboard / Task List）與 RBAC 規範，列出可對接 API 的 TypeScript 共用型別定義邊界（由 Muse 主導骨架、雙方對齊型別）。

### 本階段不做（Non-Goals）
* 不撰寫正式業務程式碼、不修改既有核心資料表 Migration（由 Muse 主責）。
* 不引入 Redis / Kafka / RabbitMQ 等額外訊息中介設施。
* 不讓自動化帳號直接繞過 Muse RBAC 寫入核心業務表（寫入走受控 API；唯獨稽核報表分析可採唯讀 DB Role）。

---

## 2. 分階段實作計畫（Roadmap & Exit Criteria）

| 階段 | 工作項目 | 依賴 Muse 的前提 | 完成驗收條件（Exit Criteria） |
| :---: | :--- | :--- | :--- |
| **P0** | **契約與基礎定案**：共用 TS 型別（`5W1H Task`、`AuditLog`、`DocEvent`、`RBAC Scope`）、`pg-boss` Schema 命名空間（`pgboss`）與獨立連線池配置 | Migration 3 項評估定案、Service Account UUID 與短效 Token 方案確定 | `contracts/` Schema 經 Muse 雙方確認；本地／測試環境 `pg-boss` 與業務庫可共存且權限隔離 |
| **P1** | **公文轉立非同步管線**：Webhook HMAC 驗簽入口 → 寫入 `pg-boss`（`doc.ingest`）→ 5W1H / 母子任務轉換 Worker → 附件同步 Worker（`doc.attachment.sync`）→ 失敗進 DLQ | `POST /api/v1/tasks` 支援 `Idempotency-Key`、S3 `presign` / `confirm` API 就緒 | 重送相同公文事件 3 次僅建立 1 筆母任務與對應子任務；模擬 S3 / API 5xx 時可退避重試並於超次進 DLQ |
| **P2** | **排程彙整引擎**：`pg-boss` Cron 排程（統一 `Asia/Taipei`）— 晨會摘要、即將到期／逾期提醒、母子任務進度彙整檢查 | `GET /api/v1/tasks` 支援游標分頁與 `updated_since` / `owner_dept` / `due_*` 篩選 | 跨日與夏令無誤（`Asia/Taipei`）；多實例啟動下同一時間窗僅觸發 1 次彙整派送 |
| **P3** | **`audit_logs` 異常偵測與稽核報表**：增量游標掃描（Read-only Role）→ 規則引擎（高頻異動、非工作時段、`AUTHZ_DENIED` 探測、S3/DB 孤兒對帳）→ 依 RBAC 裁剪產出報表並上傳私有 S3 前綴 | `audit_logs` 含 `owner_dept`、`correlation_id`、複合索引與 `AUTHZ_DENIED` 事件 | `AUDITOR` 可得全系統脫敏報表、`MANAGER` 僅得本單位資料、`MEMBER` 被拒絕並產生 `AUTHZ_DENIED`；規則先跑 Dry-run 校準閾值 |
| **P4** | **雙向回寫與可觀測性**：任務狀態回寫外部公文系統（Outbox → `doc.callback`）、結構化日誌（含 `correlation_id`）、佇列延遲與 DLQ 告警、人工重放 CLI | Muse 於狀態異動同交易寫入 Outbox 或提供可靠事件通知 | 外部系統離線復原後可自動補齊狀態；每日對帳排程能偵測雙邊差異並產出異常清單 |

---

## 3. `pg-boss` 佇列與排程拓撲規劃

| Queue / Schedule 名稱 | 類型 | 觸發方式 / Cron（`Asia/Taipei`） | 冪等鍵（`singletonKey`） | 重試 / 退避與逾時策略 | 失敗處理（DLQ） |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `doc.ingest` | Job Queue | 公文 Webhook 驗簽後入列 | `source_system:source_doc_no:event_id` | 5 次、Exponential Backoff（建議 15s 起 + jitter）、`expireInSeconds: 120` | `deadLetter: 'doc.ingest.dlq'` |
| `doc.attachment.sync` | Job Queue | 任務建立後逐檔扇出 | `task_id:external_attachment_id_or_sha256` | 4 次、Exponential Backoff、`expireInSeconds: 300` | `deadLetter: 'doc.attachment.dlq'` |
| `doc.callback` | Job Queue | 任務狀態／結案回寫外部公文 | `task_id:target_status:event_version` | 6 次、Exponential Backoff、`expireInSeconds: 60` | `deadLetter: 'doc.callback.dlq'` |
| `digest.daily` | Schedule | 每日晨會前（例：`0 8 * * 1-5`） | `digest.daily:YYYY-MM-DD` | 2 次、失敗發維運告警 | 記錄失敗視窗供補跑 |
| `reminder.overdue` | Schedule | 每小時或工作日上下午（例：`0 9,14 * * 1-5`） | `reminder.overdue:YYYY-MM-DDTHH` | 2 次 | 記錄失敗視窗 |
| `audit.anomaly.scan` | Schedule | 每 15 分鐘（`*/15 * * * *`） | `audit.anomaly:YYYY-MM-DDTHH:mm` | 2 次、依最後游標續掃 | 不遺失游標，下輪續追 |
| `audit.report.daily` | Schedule | 每日下班或隔日凌晨（例：`30 1 * * *`） | `audit.report:YYYY-MM-DD` | 3 次 | 失敗告警，不寄送殘缺報表 |
| `reconcile.attachments` | Schedule | 每日凌晨（例：`0 2 * * *`） | `reconcile.attachments:YYYY-MM-DD` | 2 次 | 產出孤兒／不一致清單 |

> **設計原則**：`pg-boss` 內建 `archiveCompletedAfterSeconds` 與 `deleteAfterSeconds` 需搭配保留政策（建議完成紀錄保留 14～30 天，DLQ 保留至人工處理完成），避免 `pgboss.job` 表無限膨脹影響主庫效能。

---

## 4. 建議專案與模組目錄結構（Node.js / TypeScript）

```text
office-task-system/
├── docs/
│   ├── office-task-system-spec.md   # Single Source of Truth（v0.3）
│   └── phase1-antigravity-plan.md   # 本文件
├── packages/
│   └── contracts/                   # [跨端共用] API DTO、5W1H Task、RBAC、AuditLog、DocEvent TS 型別與 Schema
│       └── src/
│           ├── task.types.ts        # 含 Whiteboard / Task List 雙視圖共用型別與狀態機列舉
│           ├── rbac.types.ts        # 角色、Scope、授權結果列舉
│           ├── audit.types.ts       # audit_logs（含 owner_dept / correlation_id / AUTHZ_DENIED）
│           └── doc-event.types.ts   # 公文轉立／附件／回寫事件契約
├── apps/
│   ├── core-api/                    # [Muse 負責] 核心 REST API、Migration、RBAC 中介層、S3 Presigned URL
│   ├── web/                         # [Muse 負責] 雙視圖前端（Whiteboard / Task List）對接 packages/contracts
│   └── automation/                  # [Antigravity 負責] Node.js / TypeScript 自動化、排程與稽核服務
│       ├── src/
│       │   ├── config/              # env schema 驗證、Asia/Taipei 時區、DB 連線池上限
│       │   ├── clients/
│       │   │   ├── core-api.client.ts    # 封裝 Service Token、Idempotency-Key、correlation_id
│       │   │   └── doc-system.client.ts  # 外部公文 API 介接（Timeout、Rate Limit、Circuit Breaker）
│       │   ├── queue/
│       │   │   ├── boss.ts               # pg-boss 初始化（pgboss schema、獨立 Pool、graceful shutdown）
│       │   │   ├── queues.ts             # Queue 名稱、重試、singletonKey、DLQ 常數集中定義
│       │   │   ├── worker-registry.ts    # 註冊各 Queue Handler 與 Concurrency 上限
│       │   │   └── dlq-replay.ts         # DLQ 檢查與人工安全重放工具入口
│       │   ├── ingestion/
│       │   │   ├── webhook.handler.ts    # HMAC 驗簽、防重放時間窗、快速 ACK 並 enqueue
│       │   │   ├── doc-to-task.mapper.ts # 公文欄位 → 5W1H 任務 / parent_task_id 映射與驗證
│       │   │   └── attachment-sync.ts    # 外部附件 SSRF 防護抓取 → Presign → PUT → Confirm
│       │   ├── scheduler/
│       │   │   ├── schedules.ts          # 註冊 Cron（統一 tz: 'Asia/Taipei'）
│       │   │   ├── daily-digest.job.ts   # 依單位／優先級／截止日彙整晨會摘要
│       │   │   ├── overdue-reminder.job.ts
│       │   │   └── rollup-check.job.ts   # 母子任務進度一致性彙整
│       │   ├── audit/
│       │   │   ├── cursor-store.ts       # 記錄最後掃描之 audit_logs.id（防重複掃描與漏單）
│       │   │   ├── rules/
│       │   │   │   ├── burst-mutation.rule.ts
│       │   │   │   ├── after-hours.rule.ts
│       │   │   │   ├── authz-denied.rule.ts   # 偵測連續 AUTHZ_DENIED / 跨單位探測
│       │   │   │   └── orphan-attachment.rule.ts
│       │   │   ├── report-generator.ts   # 依 RBAC 範圍裁剪與敏感欄位脫敏後產出報表
│       │   │   └── report-delivery.ts    # 寫入私有稽核 S3 前綴並記錄派送結果
│       │   └── observability/
│       │       ├── logger.ts             # 結構化 JSON log（強制帶 correlation_id）
│       │       └── health.ts             # Readiness / Liveness 與 pg-boss 堆積量檢查
│       └── tests/
│           ├── contract/                 # 與 Muse packages/contracts 一致性測試
│           ├── integration/              # 冪等重送、DLQ、AUTHZ_DENIED 偵測、時區測試
│           └── fixtures/                 # 模擬公文 payload 與異常 audit_logs 測試樣本
```

> **前端型別對接說明**：`packages/contracts` 僅作為雙方對接的型別單一來源，確保 Muse 開發雙視圖（Whiteboard 泳道分組／拖曳與 Task List 子任務展開／批次更新）時與 Antigravity 報表、彙整通知、狀態列舉完全一致。

---

## 5. 與 Muse 介面的待對齊清單（Action Items）

- [ ] **Migration 3 項增修**：確認 `tasks` 冪等鍵／唯一索引方案、`audit_logs` 補 `owner_dept` / `correlation_id` 及索引、`AUTHZ_DENIED` 之 `target_id` 可空性或哨兵策略。
- [ ] **Service Account**：定義自動化帳號 UUID 與最小 Scope（可 `task:create_from_doc`、`attachment:upload`、`audit:read`；禁止覆核／結案與角色管理）。
- [ ] **資料庫角色隔離**：建議規劃 3 組 DB Role：
  1. `core_app_rw`（Muse API 使用；對 `audit_logs` 僅 `INSERT` / 受控 `SELECT`，不可 `UPDATE`/`DELETE`）
  2. `pgboss_worker`（Antigravity `pg-boss` 使用；僅能存取 `pgboss` schema，必要時獨立連線池）
  3. `audit_reader_ro`（Antigravity 稽核分析專用；僅能 `SELECT` 必要欄位與檢視表）
- [ ] **S3 儲存隔離**：一般任務佐證與稽核報表建議分設不同前綴／Bucket 與存取政策（稽核報表限 `ADMIN` / `AUDITOR` 與同單位 `MANAGER` 短效下載）。
- [ ] **Outbox 策略**：確認由 Muse 於任務狀態變更交易內寫入 `outbox_events` 或直接提供同交易 `pg-boss` 入列入口。

---

## 6. 風險清單與對應緩解措施

| ID | 嚴重度 | 風險類別 | 風險描述 | 緩解措施 | 驗證方式 | 負責確認 |
| :---: | :---: | :--- | :--- | :--- | :--- | :---: |
| **R1** | **高** | **冪等性／重複建單** | 外部公文重送或 Worker 逾時重試，導致重複建立母／子任務或重複上傳附件。 | 1. Webhook 入列設 `singletonKey`<br>2. 呼叫核心 API 帶 `Idempotency-Key`<br>3. DB 層補唯一索引防競態<br>4. 附件以 `(task_id, sha256)` 去重 | 整合測試併發重送相同公文 3 次，驗證僅存 1 筆任務與 1 份附件 | 雙方 |
| **R2** | **高** | **權限越界／資料外洩** | 自動化帳號權限過大（萬用 `ADMIN`）外洩；或 `MANAGER` 報表／晨會通知夾帶他單位任務與敏感欄位。 | 1. Service Account 最小 Scope + Token 輪換<br>2. 報表／通知輸出前依收件人 `role` + `owner_dept` 雙重過濾<br>3. `before_state` / `after_state` 輸出前執行欄位脫敏<br>4. `MEMBER` 嚴禁取得稽核報表 | RBAC 負向測試（跨單位讀取、冒用角色、`MEMBER` 存取報表均回 403 並記 `AUTHZ_DENIED`） | 雙方 |
| **R3** | **高** | **PostgreSQL 資源競爭（`pg-boss` 特有）** | 初期共用同一座 PostgreSQL，若 Worker 並發過高或稽核全表掃描，可能耗盡連線池並拖垮雙 UI 前台查詢。 | 1. 為 `core-api`、`pg-boss`、`audit-reader` 分離獨立連線池與 `max` 上限<br>2. 設定 Worker `batchSize` / Concurrency 上限與 `statement_timeout`<br>3. 稽核掃描僅走增量游標 + 複合索引（預留日後切換 Read Replica）<br>4. 配置 `pg-boss` 歸檔與清理週期 | 壓測模擬佇列堆積 500 筆與稽核掃描並行，確認前台 API P95 延遲在可接受門檻內 | Antigravity |
| **R4** | **中** | **重試風暴與部分失敗** | 公文轉立多步驟（建母→建子→傳附件→回寫）中途失敗，無節制重試導致外部 API 限流或留下半成品。 | 1. 區分可重試（5xx / 429 / 網路逾時）與不可重試錯誤（400 / 403 / schema 錯誤）<br>2. 指數退避 + jitter、設定上限後入 DLQ 告警<br>3. 標記任務同步狀態，支援單步驟安全重放 | 故障注入測試（mock 外部 API 連續 503 與附件 400）驗證進入 DLQ 且無無限重試 | Antigravity |
| **R5** | **中** | **雙寫不一致（DB vs. 外部系統）** | 任務狀態已更新但回寫外部公文失敗，長期造成雙系統狀態飄移。 | 1. Transactional Outbox / 同交易入列 `doc.callback`<br>2. 每日執行雙系統狀態差異對帳排程 | 模擬回寫斷線再恢復，確認自動補送且對帳差異歸零 | 雙方 |
| **R6** | **中** | **附件惡意檔案與 SSRF** | 公文附檔 URL 指向內網位址，或上傳非預期副檔名／超大／惡意檔案，及直傳成功但 confirm 失敗造成孤兒檔。 | 1. 抓檔禁用私有／Loopback／雲端 Metadata IP（防 SSRF）<br>2. 強制 `Content-Type`、魔術位元組與檔案大小白名單<br>3. 每日 `reconcile.attachments` 清理／標記 S3 孤兒物件 | 安全測試嘗試傳入 `127.0.0.1` / `169.254.169.254` URL 與偽造副檔名檔案 | 雙方 |
| **R7** | **中** | **`AUTHZ_DENIED` 與刪除稽核遺失** | 403 回應因請求 Transaction Rollback 導致稽核紀錄跟著消失；或刪除母任務觸發 `ON DELETE CASCADE` 使稽核失聯。 | 1. `AUTHZ_DENIED` 必須於交易外獨立提交<br>2. `audit_logs` 採 Append-only DB 授權<br>3. 與 Muse 評估 `tasks` 軟刪除或刪除前寫入完整快照 | 觸發 403 與刪除流程後驗證 `audit_logs` 仍完整保留且可查部門歸屬 | Muse 為主／雙方驗 |
| **R8** | **低** | **時區與排程重複觸發／誤報** | UTC 與 `Asia/Taipei` 切日不一致造成晨會漏單；多實例重複執行；異常偵測初期誤報過多。 | 1. DB 維持 `TIMESTAMPTZ`（UTC），排程與報表統一指定 `Asia/Taipei`<br>2. `pg-boss` 排程加 `singletonKey`（時間窗唯一）<br>3. 異常偵測規則上線前先跑 Dry-run / Shadow 模式校準閾值 | 模擬跨日 00:00～08:00 UTC/TST 邊界與雙實例同時啟動驗證不漏不重 | Antigravity |
| **R9** | **低** | **`pg-boss` 吞吐上限演進** | 未來若事件量大幅成長，單庫 PostgreSQL 輪詢與 WAL 壓力升高。 | 抽象化 `queue/` 介面（`enqueue` / `registerWorker` / `schedule`），業務層不直接耦合 `pg-boss` API，保留平滑遷移 Redis + BullMQ 的能力 | 監控佇列延遲與 `pgboss.job` 表膨脹指標，達預設閾值時觸發架構評估 | Antigravity |

---

## 7. 進入 Phase 2（開始實作）前之放行檢核
1. [ ] Muse 回覆第 8 節 3 項 Migration 增修評估結果與 DDL 定版。
2. [ ] 確定 `core-api` 認證方案（Service Account UUID + Token 輪換）與 `AUTHZ_DENIED` 欄位格式。
3. [ ] 確認 `packages/contracts` 初始型別命名與倉庫目錄規範（Monorepo 或獨立 repo）。
4. [ ] 使用者確認授權從「唯讀規劃模式」切換為第二階段開發。
