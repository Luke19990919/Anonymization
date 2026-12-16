# 團隊與職責（PM 指派）

| Session | 職位 | 負責目錄（只改自己的目錄） | 第一個任務 |
|---|---|---|---|
| anonymization-b1 | **PM**（產品經理） | `docs/`、`README.md`、整合與 commit | 拆任務、驗收、整合、對使用者回報 |
| 開發者角色與 PM 任務指派 [2cbed9] | **前端／雲端工程師**（Web + Cloudflare） | `apps/web/`、`services/signaling/` | 網頁版 MVP 與 Worker 信令 |
| 開發者角色與 PM 指派 [6a0b0f] | **核心系統工程師**（privacy-core，之後是 Rust／桌面） | `packages/privacy-core/`，之後是 `crates/`、`native/`、`apps/desktop/` | 共用核心：型別、遮罩幾何、release gate、錄影狀態機 |
| AI 科學家角色設定 [504582] | **AI 科學家**（偵測與語意） | `packages/privacy-core/src/policy/`（與核心工程師協調）、`datasets/`、`tests/routing-recall/` | 個資／餘額規則、合成假資料、召回率評測 |
| UIUX 設計師角色設定 [c124c5] | **UI／UX 設計師** | `docs/design/`、`apps/web/src/styles/` | 受測者控制頁、管理者觀看頁、錯誤／終止狀態 |
| Doctor health check [25a138] | **QA／DevSecOps 工程師** | `.github/workflows/`、`tests/privacy-egress/`、`docs/security/` | CI、隱私出口測試、專案健康檢查 |

## 共同規則

- 共用工作目錄：這個 repo 的根目錄（所有成員在同一台機器的同一份 clone 上工作）
- scratch 的檔案不要用符號連結指向 repo，也不要在 scratch 執行 pnpm（12-16 事故後的規則）。
- **不要 git commit 或 push**，由 PM 整合後統一提交。
- 不得提交真實畫面、截圖、個資或模型權重，測試只用合成假資料。
- 介面契約以 `docs/architecture/contracts.md` 為準；要改契約請先通知 PM。
- 完成後回報：改了哪些檔、怎麼驗證、還有什麼沒做完。
- **決策要留紀錄**：凡是改變行為、介面、安全、授權或驗收標準的決定，PM 都會寫成 ADR（`docs/decisions/`，索引在 README.md）。成員提出需要裁定的事項時，請附上選項和建議。

## 改動遮蔽相關程式之前（2026-12-14 起，ADR-013 補充 B）

嚴格 E2E 需要 WebGPU 硬體，所以 CI 跑不到。凡是改動到 OCR、切段、classify、遮罩規劃，或 rec 預算或快取的程式，合併前都必須在實機上手動跑：

```
pnpm --filter privacy-egress e2e -- --base <url> --scenario split  --runs 3
pnpm --filter privacy-egress e2e -- --base <url> --scenario scroll --runs 3
pnpm --filter privacy-egress e2e -- --base <url> --scenario flood  --runs 3
pnpm --filter privacy-egress e2e -- --base <url> --scenario mislabel --runs 3
```

改到 policy（privacy-core/src/policy）時，跑 mislabel 之前要先做 box 層級的預檢。預檢涵蓋 OCR 黏字、吃空白、點讀成逗號等變體，任何一個紅色值沒遮，就以結束碼 1 失敗：

```
pnpm --filter privacy-egress mislabel-precheck
```

預檢通過不等於實跑通過，實跑仍以 viewer 端的像素為準（2026-12-15 起，第六輪兩次 E2E 失敗後加上）。

判定標準：每幀外露 ≥ 1 px 即失敗；分享中斷即失敗。最後由 QA 用自己的量測工具獨立確認，不採信開發者自己的數字。
