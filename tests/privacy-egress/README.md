# 隱私出口測試（privacy-egress）

靜態確認「原始畫面只能以遮蔽後 canvas 的形式離開分頁」，並確認信令只轉送白名單訊息。

```bash
pnpm install                         # 根目錄；本套件是 workspace 成員（privacy-egress）
pnpm --filter privacy-egress test
pnpm --filter privacy-egress typecheck
```

CI 的 build job 在一般測試之前先執行。目標目錄還沒有程式碼時，相關測試會顯示為 skipped，不算通過。

## 規則

| 規則 | 範圍 | 抓什麼 |
|---|---|---|
| `no-raw-capture-egress` | apps/web | `getDisplayMedia`／`getUserMedia` 的串流或 track 流進 `addTrack`／`addTransceiver`／`replaceTrack`／`addStream`（包含經過函式回傳、解構、class 欄位、`new MediaStream`、`<video>.captureStream()`） |
| `egress-origin-proven` | apps/web | 送進上述 API 的 track 無法在**同一檔案**內追溯到 `canvas.captureStream()`（fail-closed） |
| `capture-transport-separation` | apps/web | 同一檔案同時呼叫 `getDisplayMedia` 又使用 `RTCPeerConnection` |
| `no-side-channel-egress` | apps/web | `MediaRecorder`、`createDataChannel`、`ondatachannel`、`'datachannel'` 事件、`toDataURL`、`toBlob`、`convertToBlob`、`sendBeacon`（ADR-002 §7） |
| `room-id-in-fragment` | apps/web | 讀取 `location.search`（房間 ID 只放 fragment，ADR-002 §1） |
| `ocr-self-hosted` | apps/web | 原始碼寫死公開 CDN／模型託管網址（jsDelivr、unpkg、Hugging Face 等）；匯入 onnxruntime-web 的檔案沒有在同一檔案把 `env.wasm.wasmPaths` 設成可證明同源的值（`'/…'`、Vite `?url` 資產、`new URL(相對路徑, import.meta.url)`、`` `${location.origin}/…` ``），或設成 CDN／跨來源／參數等證明不了的值（ADR-002 §2、ADR-013）。`import type` 不算 |
| `ort-session-serial` | apps/web | `Promise.all`／`allSettled`／`race`／`any` 內含兩個以上 `InferenceSession.create`（或以 `.map` 產生）：onnxruntime-web 1.31 的 WebGPU EP 會拒絕並行建立，是否發生取決於下載時序（2026-12-14 QA 發現） |
| `no-verbatim-relay` | signaling | 收到的訊息（或 `JSON.parse` 後的整個物件、`{...msg}`）原樣 `send()` |
| `no-signaling-logs` | signaling | `console.*` 記錄原始訊息、SDP 或 candidate |
| `no-signaling-persist` | signaling | `storage.put()` 寫入原始訊息、SDP 或 candidate |
| `no-math-random` | 兩者 | `Math.random()`（房間 ID 必須用 CSPRNG） |

另外有：

- `signaling-protocol.test.ts`：對 `services/signaling/src/protocol.ts` 的 `validateClientMessage` 做黑箱白名單測試（未知型別、夾帶欄位、二進位、過大、角色方向、prototype pollution）。
- `csp-headers.test.ts`：檢查 `apps/web/public/_headers`（`script-src` 只允許 `'self'` `'wasm-unsafe-eval'`、`connect-src` 不可有萬用字元等；建議值見 `docs/security/threat-model.md` §6），以及 `apps/web` 的 HTML 不載入外部 script／stylesheet。
- `turn-credentials.test.ts`：TURN 憑證 TTL ≤ 600 秒（ADR-002 §4）。
- `forbidden-files.test.ts`：`.github/scripts/check-forbidden-files.mjs` 的單元測試。
- `scripts/check-dist-cdn.mjs`（W7 建置產物檢查）：逐檔以 bytes 掃描 `apps/web/dist`（含 `.wasm`、`.map`），出現 CDN／模型託管網域就失敗；CI 在 build 之後執行。單元測試在 `dist-cdn.test.ts`，並確認網域清單與原始碼規則一致。

## 怎麼寫才會過

把送出的 track 在傳輸模組裡直接從遮蔽 canvas 取得：

```ts
// transport.ts（不 import getDisplayMedia）
const out = maskedCanvas.captureStream(15);
pc.addTrack(out.getVideoTracks()[0]!, out);
```

真的需要跨檔傳遞 track 時，在該行上方寫明理由，交給 review 把關：

```ts
// privacy-egress-allow: track 來自 Publisher.sanitized()（canvas captureStream）
pc.addTrack(sanitizedTrack);
```

## 限制

- 單檔、保守的資料流分析，不是形式證明；動態寫法（`pc[name](...)`、`eval`）會漏。所以 W2 採 fail-closed，追不到就失敗。
- 證明不了 canvas 上真的有遮罩；那是 privacy-core release gate 的測試範圍。
- 架構 §11.3 的 canary 封包／日誌掃描需要瀏覽器 E2E 環境，尚未實作。
- `fixtures/` 是規則自我驗證用的範例，不是產品程式碼。

## 嚴格 E2E（`e2e/strict-e2e.mjs`）

以合成假畫面跑完整分享流程，在管理者端（viewer）檢查每一個實際顯示的影格：只要有 ≥ 1 個 PII 紅色像素就算外露（ADR-013）。需要已建置並提供服務的 apps/web；建議使用測試站設定（`deploy/staging/wrangler.jsonc` 的副本，assets 改指向量測建置），以及一個純靜態伺服器。不要只用 vite preview。

```bash
pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario split --runs 3
pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario scroll --runs 3
pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario flood --runs 3
pnpm --filter privacy-egress e2e -- --base http://127.0.0.1:4190 --scenario mislabel --runs 3 --seconds 60   # 兩頁各 30 秒（PM 2026-12-15）
```

**每一輪 policy 改動都要跑 `mislabel`（PM 2026-12-15）**，跑之前先做 box 層級預檢（同一份版面，含 OCR 吃空白、英中黏字、點變逗號的變體，任何紅色值沒遮就結束碼 1）：

```bash
pnpm --filter privacy-egress mislabel-precheck   # CORE=<privacy-core/src/index.ts 的絕對路徑> 可比對別的版本
```

預檢只是近似框寬，通過不代表 E2E 通過；判定以 E2E 為準。

- 情境：`selftest`、`sparse`、`c400`、`c1467`、`scene`、`scroll`、`split`（靜態、確定性的 `splitLongBox` 切段回歸，ADR-013 補充 B）、`flood`（每 100 ms 整頁換字，逼出 rec 時間預算的整框遮蔽，ADR-005 補充 B）、`mislabel`（版面在 `e2e/mislabel-layout.mjs`，每 5 秒在兩頁之間切換。第 0 頁：HS／稅則號標籤配上其實是手機、身分證、帳號的值、HS 欄旁的帳號欄、點分隔手機、點逗號混淆的帳號、稅則號＋帳號合成一框。第 1 頁（第七輪）：英文欄頭 Username／Account 底下的帳號欄、社區棟樓戶別、學號、准考證號、4 碼接送碼（標籤形式和欄頭形式）。紅色值必須 0 px）、`all`。
- 結束碼：有外露、跨來源請求、分享沒開始或中途終止時為 1。
- 次要檢查（只在量測建置）：`secondary.geometry`（探針影格中文字為空的框 ⊆ 遮罩聯集）與 `secondary.viewerSpot`（用 viewer 像素抽查對上的探針影格：空文字框內沒有紅色像素，也沒有「每個對上影格都說要遮」位置的亮色像素；多幀同時對上而意見不一的亮色只列在 `brightUnconfirmedPx`。比對核心是 `e2e/spot-core.mjs`，自我測試是 `test/spot-core.test.ts`）。只報告，不影響結束碼；加 `--strict-geometry` 才會。外露與未確認亮色的截圖寫到 OS 暫存目錄（`--crops` 可改，但必須在 repo 之外，指向 repo 內會直接結束）。報告只放路徑和描述，PNG 一律不進 repo。
- 用量測建置（`VITE_PERF_PROBE=1`）才有 capture→release 延遲與自檢細節；外露檢查不需要探針。
- 結果與方法見 `docs/acceptance/web-final-rerun-2026-12-14.md`。
