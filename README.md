# Anonymization：受測者螢幕即時去識別化

可用性測試時，受測者螢幕上的個資、帳戶餘額與通知內容會**在受測者電腦端**即時遮蔽。遮蔽完成後才串流給管理者，原始畫面不離開本機。

> ⚠️ 開發中，尚未通過隱私驗收，請勿用於真實受測者。目前的狀態、已知限制和下一步見 [`PROJECT_STATUS.md`](PROJECT_STATUS.md)。

## 兩個版本

| 版本 | 位置 | 狀態 |
|---|---|---|
| 網頁版 | `apps/web` + `services/signaling`，部署在 Cloudflare | **開發重點**。免安裝；遮蔽在受測者的瀏覽器分頁內完成。測試站只開放授權者登入，只用假資料 |
| 桌面版 | `crates/`、`native/`（原型） | **暫停**（2026-12-19 決定網頁版優先）。`apps/desktop` 尚未建立；設計藍圖見 [architecture-v0.2.md](docs/architecture/architecture-v0.2.md) |

為什麼網站行得通、又有哪些限制：見 [ADR-001](docs/decisions/ADR-001-web-edition-on-cloudflare.md)。v1 要遮什麼、不遮什麼：見 [ADR-016](docs/decisions/ADR-016-web-v1-masking-principle.md)。

## 隱私保證（fail-closed）

這些是不變條件，任何改動都不能破壞：

- 原始畫面、OCR 文字和模型輸入都只留在受測者的瀏覽器；送出去的只有遮蔽後的影格。
- 每一幀都要分析完、通過 release gate 才會送出。沒分析完或沒通過檢查的影格**不會送出**，管理者端停在上一張已遮好的畫面，並顯示延遲提示。
- 分析不完整時（時間不夠、文字框切不開），讀不出來或沒跑完的框一律保守遮蔽，不放行。
- 驗證失敗、繪製錯誤等真正的隱私錯誤會**結束分享**。只是處理跟不上（例如分享頁在背景）時改成暫停傳送，跟上後自動恢復（v1.7c，驗收中）。
- 送出路徑由 `tests/privacy-egress` 的靜態規則、信令一致性和 CSP 測試把關，CI 每個 PR 都跑，不得放寬。

## 驗收

- 驗收標準、量法和目前結果：[docs/acceptance/README.md](docs/acceptance/README.md)
- 每一輪的量測紀錄：`docs/acceptance/` 下各檔

## 文件

- 目前狀態與已知限制：[PROJECT_STATUS.md](PROJECT_STATUS.md)
- 需求 brief：[docs/brief.md](docs/brief.md)
- 技術棧與系統串接（現況）：[docs/architecture/tech-stack.md](docs/architecture/tech-stack.md)
- 系統架構 v0.2（設計藍圖，使用者提供的原文，不隨實作更新）：[docs/architecture/architecture-v0.2.md](docs/architecture/architecture-v0.2.md)
- 介面契約：[docs/architecture/contracts.md](docs/architecture/contracts.md)
- 團隊分工：[docs/team/roles.md](docs/team/roles.md)
- 決策紀錄（ADR）索引：[docs/decisions/README.md](docs/decisions/README.md)
- AI 協作規則（Claude Code 等工具）：[CLAUDE.md](CLAUDE.md)

## 開發

需要 Node.js 22（和 CI 相同）與 pnpm（版本鎖在 `package.json` 的 `packageManager`）。只做網頁版不需要 Rust；`crates/` 的檢查由 CI 的 Rust job 另外跑（工具鏈版本鎖在 `rust-toolchain.toml`）。

```bash
pnpm install
pnpm test                      # 各 package 的測試（不含 Rust）
pnpm --filter web dev          # 網頁版
pnpm --filter signaling dev    # 信令 Worker（wrangler）
```

- 第一次建置網頁版時，`apps/web/scripts/fetch-ocr-models.mjs` 會從 PaddlePaddle 官方 Hugging Face repo 的固定 commit 下載 OCR 權重，逐檔驗證大小與 SHA-256，不符就中止。權重不提交進 repo。
- 測試只用合成假資料（`datasets/synthetic`、`tests/`）。不要分享含真實個資的畫面來測試。

## 授權

保留所有權利，公開僅供瀏覽，見 [LICENSE](LICENSE)。第三方元件與模型各自適用原本的授權，見 [docs/THIRD-PARTY-NOTICES.md](docs/THIRD-PARTY-NOTICES.md)。
