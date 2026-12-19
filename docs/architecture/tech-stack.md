# 技術棧與系統串接（現況）

這份文件記錄**目前已經實作並在跑的東西**。設計藍圖（含尚未實作的桌面版）見 [architecture-v0.2.md](architecture-v0.2.md)；個別決策的理由見 [ADR 索引](../decisions/README.md)。

最後完整更新：2026-12-15（第六輪進行中）。之後的變更（v1 遮蔽範圍、v1.7 系列、形狀原則、處理跟不上時暫停）還沒逐節併入本檔：目前狀態以 [PROJECT_STATUS.md](../../PROJECT_STATUS.md) 為準，遮蔽原則見 [ADR-016](../decisions/ADR-016-web-v1-masking-principle.md)。

## 整體資料流

受測者的瀏覽器在本機完成 OCR 與遮罩，只把遮好的畫面透過 WebRTC 傳給研究者。原始畫面不離開受測者的電腦（[ADR-001](../decisions/ADR-001-web-edition-on-cloudflare.md)）。

```
受測者瀏覽器（分享端 index.html）          Cloudflare Worker            研究者瀏覽器（觀看端 view.html）
getDisplayMedia → OCR → 敏感判斷 → 遮罩  ⇄  信令（Durable Objects）  ⇄  只收遮好的畫面
        └──────────── WebRTC 影像（只含遮罩後畫面；必要時經 TURN 中繼）────────────→
```

## 前端：`apps/web`

| 項目 | 技術 |
|---|---|
| 語言與建置 | TypeScript（strict）、Vite；不使用 UI 框架，原生 DOM |
| 螢幕擷取 | `getDisplayMedia`，以 `OffscreenCanvas` 處理影格 |
| 背景運算 | Web Worker（`sender/analysis.worker.ts`），OCR 不阻塞畫面 |
| OCR | PP-OCRv5（偵測＋辨識），onnxruntime-web 執行；優先 WebGPU，退回 WASM（[ADR-013](../decisions/ADR-013-web-ocr-engine-and-semantic-model.md)） |
| 敏感判斷 | `packages/privacy-core`：規則引擎（標籤、格式、欄位推導等），失敗時一律偏向遮蔽（fail-closed） |
| 放行機制 | 影格只有在同一個 frameId 的遮罩完成後才放行；逾時或停滯由 StallGuard 處理 |
| 傳送 | WebRTC（`RTCPeerConnection` ＋ `captureStream`） |
| 安全 | 嚴格 CSP（connect-src 只允許同源），建置產物不得含 CDN 或模型託管網址（[ADR-002](../decisions/ADR-002-web-security-decisions.md)） |

## 後端：`services/signaling`

- **Cloudflare Workers**（TypeScript）。只負責 WebRTC 信令，完全不經手影像。
- **Durable Objects**：每個房間一個實例，透過 WebSocket 交換 SDP／ICE。
- **TURN**：Cloudflare Realtime TURN，Worker 以 `/turn-credentials` 發短期憑證，並以 rate limiting 限流。
- 同一個 Worker 也以 Workers Static Assets 提供前端靜態檔。

## 資料儲存

刻意**不使用傳統資料庫**：不儲存畫面、不儲存受測者資料。

- 唯一的狀態是 Durable Object 的房間連線資訊（SQLite-backed Durable Object storage），房間結束即無用途。
- Worker 的 observability／日誌關閉，因為網址路徑含房間 ID（[ADR-012](../decisions/ADR-012-staging-site-behind-access.md)）。

## 語意模型（訓練與評估中，尚未整合進網頁）

| 項目 | 技術 |
|---|---|
| 目的 | 補規則抓不到的情況（無標籤的帳號、上下文才看得出的個資） |
| 訓練 | Python、PyTorch（Apple MPS）、Hugging Face Transformers |
| 架構 | `hfl/rbt3` 中文 RoBERTa 底座，加上整頁的框層級 transformer，約 8.17M 參數 |
| 匯出 | ONNX（fp16 約 15.7 MiB），預計以 onnxruntime-web 在瀏覽器執行 |
| 資料 | 全部合成：`datasets/synthetic` 下各「撰寫者」的生成器（TypeScript）產生假畫面與標註；標註規範見 `datasets/synthetic/ANNOTATION-GUIDE.md` |
| 評估 | leave-one-generator-out（LOGO）與盲測撰寫者；結果見 [semantic-model-evaluation.md](../acceptance/semantic-model-evaluation.md) |

整合前提（逾時行為、超過 768 框的分段處理、時間預算等）見 ADR-013 補充 C、D 與 ADR-014。

## Rust：`crates/`

6 個 crate（`frame-contracts`、`mask-planner`、`release-gate`、`recording-lifecycle`、`risk-router`、`egress-contracts`），是隱私邏輯的契約與參考實作，並以 `packages/privacy-core/test-vectors` 與 TypeScript 版交叉驗證。預定給桌面版（Tauri）使用；桌面版本身（`apps/desktop`）尚未實作，`native/macos` 目前只有擷取探測程式。

## Monorepo 與測試

- **pnpm workspace**：`apps/*`、`packages/*`、`services/*`、`tests/*`；Rust 為 Cargo workspace。
- **單元與整合測試**：vitest（privacy-core、web、signaling、privacy-egress），Rust 為 `cargo test`。
- **隱私外送規則**：`tests/privacy-egress` 以靜態規則檢查信令協定、CSP 與建置產物。
- **嚴格 E2E**：`tests/privacy-egress/e2e/strict-e2e.mjs`，以真的 Chrome＋WebGPU 執行，在觀看端逐幀檢查像素，**外露 ≥ 1 px 即失敗**。CI 沒有 GPU，所以改動遮蔽相關程式時，必須由 QA 在實機上執行（流程見 [roles.md](../team/roles.md)）。
- **語意召回評估**：`tests/routing-recall`。

## CI/CD

**CI**：GitHub Actions（`.github/workflows/ci.yml`），每個 PR 執行：

1. **禁止檔案掃描**：影片、截圖、模型權重、金鑰；另檢查設計色票的 WCAG AA 對比，以及 UI 文案與規格一致。
2. **Node**：`pnpm install --frozen-lockfile` → 隱私外送規則 → 型別檢查 → 測試 → 建置 → 確認建置產物不含 CDN／模型託管網址。web 的 `build` 本身會在最後跑 dist 檢查（資產大小、量測標記 `check-dist-probe`、第三方授權 `collect-licenses --check`），任何一項失敗建置就失敗。
3. **Rust**：`cargo fmt --check`、`cargo clippy -D warnings`、`cargo test`、`cargo-deny`（授權與漏洞，[ADR-008](../decisions/ADR-008-dependency-and-license-policy.md)）。

所有第三方 Actions 都釘在 commit SHA。

**CD**：目前為手動部署。PR 合併後在本機執行：

```bash
pnpm --filter web build
node tests/privacy-egress/scripts/check-dist-cdn.mjs apps/web/dist
pnpm --filter web check:dist
pnpm --filter signaling exec wrangler deploy --config ../../deploy/staging/wrangler.jsonc
```

`check:dist` 在部署前再確認一次 dist 沒有量測用的程式（`VITE_PERF_*`、故障注入），授權文字齊全。**不可以部署任何帶 `VITE_PERF_*` 的量測建置。**

Staging 部署在 Cloudflare Workers，前面有 **Cloudflare Access**（Zero Trust）限制登入，只用於假資料（[ADR-012](../decisions/ADR-012-staging-site-behind-access.md)）。公開上線仍被 ADR-014 擋住。

## 開發流程

- 合併前必須 CI 全綠；改動遮蔽相關程式時，另需 QA 的嚴格 E2E 通過（[ADR-006](../decisions/ADR-006-user-decisions-2026-12-14.md)）。
- 重大決策記錄於 `docs/decisions/` 的 ADR；驗收報告在 `docs/acceptance/`。
