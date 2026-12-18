# 網頁版威脅模型（v0.1）

負責：QA／DevSecOps　狀態：v0.2，§5 待決事項已由 ADR-002 決定（2026-12-14）　範圍：`apps/web`（Cloudflare Pages）、`services/signaling`（Worker + Durable Object）、Cloudflare Realtime TURN。桌面版另案。

依據：架構 v0.2 §2、§10、§11.3、§12；ADR-001；ADR-002；contracts v0.1 §3。

## 1. 要保護什麼

| 資產 | 在哪裡 | 洩漏的後果 |
|---|---|---|
| **A1 原始畫面**（含個資、餘額、通知） | 受測者分頁記憶體：`getDisplayMedia` 串流、`<video>`、OCR 輸入 | 最嚴重。整個產品的承諾就是它不離開本機 |
| A2 OCR 文字與候選結果 | 受測者分頁（Web Worker） | 等同原始個資的文字版 |
| A3 遮蔽後影像 | WebRTC → TURN → 管理者瀏覽器 | 預期外的人看到（仍可能有間接識別資料） |
| A4 房間連結（128-bit room ID） | 網址、剪貼簿、聊天工具 | 第三者加入當觀看者 |
| A5 SDP／ICE | 信令 Worker 轉送中 | 洩漏內網 IP、裝置指紋 |
| A6 TURN 憑證、Cloudflare API token | Worker secret | 被拿去免費中繼流量；token 外洩可改部署 |

## 2. 信任邊界

```
[受測者分頁]  ← 唯一可以碰 A1/A2 的地方
   │  只有遮蔽後的 canvas.captureStream()
   ▼
[WebRTC DTLS-SRTP] ── [Cloudflare TURN：看得到封包，解不開] ── [管理者分頁]
   ▲ SDP/ICE
[信令 Worker / Durable Object]：只轉送白名單訊息，不碰媒體
[Cloudflare Pages]：發送程式碼。程式碼被竄改 = 邊界失效
```

重點：網頁版的信任根是「**Pages 送出的 JavaScript**」。誰能改這份程式碼或在頁面裡執行程式碼，誰就能直接讀 A1。所以 XSS、供應鏈與 CDN 是第一優先。

## 3. 威脅與對策

嚴重度：高＝可能讓 A1／A2 外洩；中＝A3／A4／A5 外洩或服務被濫用；低＝其他。

### T1 XSS、第三方腳本與供應鏈（高）

- 情境：任一注入點（URL 參數、房間名稱、錯誤訊息、信令內容被 `innerHTML`）或被汙染的 npm 套件，在受測者分頁執行程式碼 → 讀取 `getDisplayMedia` 串流或 canvas，再用 `fetch`／WebSocket 送出。
- 對策：
  1. 嚴格 CSP（§6）：`script-src 'self' 'wasm-unsafe-eval'`，**不允許公開多租戶 CDN**。
  2. `connect-src` 只列本專案自己的信令網域與 TURN；CSP 是 XSS 後「送不出去」的最後一道防線。
  3. 不用 `innerHTML`／`insertAdjacentHTML` 處理任何外來字串；信令內容一律當資料。
  4. 依賴鎖版（`pnpm-lock.yaml` 必須提交）、CI 用 `--frozen-lockfile`、不執行相依套件安裝腳本（除非明確允許）。
  5. OCR 的 WASM、worker 與語言模型同源自架於 `apps/web/public/ocr/`（ADR-002 §2），並固定 hash（見 T8）。靜態規則 W7 禁止原始碼寫死 CDN 網址，並要求 tesseract.js 的 `createWorker` 指定 `workerPath`／`corePath`／`langPath`。 〔tesseract 路徑已移除（ADR-013 §5）〕
- **目前發現（2026-12-14）**：`apps/web/public/_headers` 的 `script-src` 含 `https://cdn.jsdelivr.net`，`connect-src` 含 `https://*.workers.dev wss://*.workers.dev`。前者等於允許執行 jsDelivr 上任何 npm 套件（CSP 形同失效）；後者讓攻擊者自己部署的 `*.workers.dev` 能收資料。ADR-002 §2、§5 已決定移除；`tests/privacy-egress` 的 CSP 測試在修正前維持失敗。

### T2 惡意或過度授權的瀏覽器擴充（高，只能降低）

- 情境：擴充程式有 `<all_urls>` 權限時，可在頁面注入腳本、讀 canvas、攔截 WebRTC。CSP 擋不住擴充的 content script。
- 對策：網頁端無法完全防禦，必須**誠實揭露**。首頁提示「建議使用無擴充功能的視窗（無痕或另開設定檔）」（ADR-002 §3）。正式驗收場景使用桌面版。
- 殘餘風險：接受，列入 ADR-001 的網頁版限制。

### T3 原始畫面從程式內部外送（高）

- 情境：開發失誤把 `getDisplayMedia` 的 track 直接 `addTrack`；用 `<video>.captureStream()` 轉出原始畫面；`toDataURL`／`MediaRecorder` 匯出；debug 上傳截圖。
- 對策（已實作於 `tests/privacy-egress`，CI 必跑）：
  - W1／W2：送進 `addTrack`／`addTransceiver`／`replaceTrack` 的 track 必須在同檔追溯到 `canvas.captureStream()`，否則失敗（fail-closed）；例外須寫 `privacy-egress-allow:` 理由並經 review。
  - W3：擷取模組與傳輸模組分檔。
  - W4：禁用 `MediaRecorder`、`createDataChannel`、`ondatachannel`／`datachannel` 事件、`toDataURL`、`toBlob`、`convertToBlob`、`sendBeacon`。網頁版不使用 RTCDataChannel，控制訊息（停止、終止、心跳）一律走信令（ADR-002 §7）。
  - 架構 §11.3 的 canary 測試（合成假資料 → 檢查封包／日誌沒有 canary 字串）待網頁版 E2E 環境建好後補上。
- 限制：靜態規則證明不了 canvas 上真的有遮罩；那是 privacy-core release gate 的責任（只放行 `SANITIZED` 影格）。

### T4 信令被濫用（中）

| 濫用 | 對策 | 現況 |
|---|---|---|
| 透過信令夾帶影像或任意資料 | 型別白名單＋只轉送重建後的物件；拒絕二進位；單則上限 | ✅ `validateClientMessage`，27 項一致性測試通過 |
| 角色冒充（viewer 送 offer、viewer 宣告 privacy_failure） | 依連線角色限制可送型別 | ✅ 已實作並有測試 |
| 第三個連線擠進房間 | 每房每角色最多 1 條連線；第二個 viewer 拒絕並通知 sender | 待確認（請前端補測試） |
| 洪水攻擊／費用攻擊 | 每連線速率限制、每 IP 建房限制、閒置逾時關閉 | `RateLimiter` 已有；每 IP 建房限制待補 |
| 跨站 WebSocket 劫持 | 檢查 `Origin` 是否在允許清單 | `isOriginAllowed` 已有，須確認正式環境必填 |
| SDP 寫進 log／storage | S2／S3 靜態規則；錯誤訊息只寫原因碼 | ✅ 規則通過 |

### T5 TURN 中繼（中）

- 事實：WebRTC 媒體一律 DTLS-SRTP 加密，TURN 只轉送密文，**看不到畫面**。但 TURN 不等於端對端：如果未來改用 SFU 或錄影服務，加密就在那裡終止（架構 §2）。
- 威脅：TURN 憑證被拿去當免費中繼（費用）；長效憑證外洩。
- 對策（ADR-002 §4）：`/turn-credentials` 只對格式正確的 roomId 發放，依 IP 限速；Cloudflare TURN key 只放 Worker secret；費用的後備是帳號層級的預算告警（2026-12-17 設定：任何用量費用 ≥ 1 美元就寄信給帳號擁有者，每天計算一次；Cloudflare 沒有專門針對 TURN 的告警，所以最慢可能晚大約一天才發現，ADR-002 補充 A）。TTL 原為 600 秒，2026-12-17 改為 **11400 秒**（3 小時分享上限加 10 分鐘，ADR-002 補充 A），因為通話中沒辦法換憑證。`services/signaling/test/turn.test.ts` 檢查 TTL = 11400 且大於 3 小時。B1（網頁版 v1）只發憑證給存在的工作階段（viewer 要帶 hostKey），每個工作階段 sender 最多 10 張、viewer 最多 20 張；工作階段結束時撤銷它發出的憑證，撤銷失敗會一直補撤銷到 TTL 到期（ADR-002 補充 A）。
- **目前發現（2026-12-14）**：`services/signaling/src/turn.ts` 的 `TURN_TTL_SECONDS` 是 900，超過 ADR-002 的 600 秒。
- 建議驗證：觀看端用 `RTCPeerConnection.getStats()` 確認 `dtlsState: connected`、SRTP cipher 不是 null。

### T6 房間連結外洩（中）

- 情境：連結貼到聊天、留在瀏覽器歷史、透過 `Referer` 帶到第三方、被搜尋引擎或連結預覽機器人抓到。
- 對策：
  1. Room ID 用 `crypto.getRandomValues` 產生 128 bit（CI 禁用 `Math.random`）。
  2. **Room ID 放在 URL fragment**（`view.html#room=...`，ADR-002 §1），不放頁面的 path／query：fragment 不會送到伺服器、不進 access log、不進 `Referer`。只有信令 WebSocket 連線才帶 roomId。靜態規則 W6 禁止網頁程式讀 `location.search`。
  3. `Referrer-Policy: no-referrer`（已設定 ✅）。
  4. 一房一觀看者；第二人加入時拒絕，並在受測者端顯示「有人嘗試加入」。
  5. 房間一次性：結束或 sender 離開即作廢；閒置逾時自動銷毀。
  6. 受測者端顯示目前觀看者狀態，讓受測者隨時能結束分享。
  7. 連結預覽機器人：觀看頁不在 HTML 裡放房間資訊；未執行 JS 不會連線。

### T7 管理者端（中）

- 觀看端收到 `terminate: privacy_failure` 時，必須移除 `<video>`、清空 `srcObject`，不留最後一幀（contracts §3）。
- 觀看端不提供下載或錄影（ADR-001 決定 5）；但螢幕錄影軟體擋不了，須在使用條款中告知。

### T8 模型與 WASM 完整性（中）

- OCR／偵測模型在瀏覽器執行，必然從 Pages 或 CDN 下載。被換掉的模型可能故意漏遮。
- 對策：模型與 WASM 自架於同源，用版本化路徑；載入時驗 SHA-256（`models/manifests/`，架構 §12）；權重不進 git（CI 已禁止 `*.onnx`、`*.traineddata` 等），改走受控發行流程上傳到 Pages／R2。

### T9 秘密與 CI（中）

- CI 只有 `contents: read` 權限，checkout 不保存憑證；`hygiene` job 掃描媒體、權重、截圖、`.env`、`.dev.vars` 與常見 token。
- 建議：GitHub Actions 改用 commit SHA 釘選（目前用版本 tag）；部署用的 Cloudflare token 只給 deploy job，以 environment protection 限制分支。

## 4. 不在本版範圍

錄影服務與故障銷毀（網頁版不錄影）、多人 SFU、桌面版原生擷取、作業系統層級惡意程式（受測者電腦被入侵時無法保證任何事）。

## 5. 已決事項（ADR-002）與自動檢查

| # | 決定 | 自動檢查 | 現況（2026-12-14 最終重跑） |
|---|---|---|---|
| 1 | Room ID 放 URL fragment | W6 `room-id-in-fragment`：禁讀 `location.search` | 通過 |
| 2 | OCR 資產同源自架於 `/ocr/`，CSP 不允許 CDN | W7 `ocr-self-hosted`（onnxruntime-web 的 `env.wasm.wasmPaths` 必須在同一檔案明確設成同源；原始碼不可有 CDN／模型託管網址）；`check-dist-cdn.mjs` 掃描建置產物（含 .wasm、.map）；CSP `script-src` 只允許 `'self'` `'wasm-unsafe-eval'`；`worker-src` 只允許 `'self'` `blob:`；HTML 不載入外部 script | 通過（2026-12-14 最終重跑） |
| 3 | 首頁提示使用無擴充視窗 | 無（文案，PM 驗收） | 待前端 |
| 4 | `/turn-credentials`：roomId 格式檢查、TTL 11400 秒（補充 A）、依 IP 限速 | `turn.test.ts`：TTL = 11400（> 3 小時）、POST JSON body、格式錯誤 400、限速 429（contracts v0.4） | 通過 |
| 5 | `connect-src` 只允許固定信令網域 | CSP 測試：`connect-src` 不可有任何 `*` | 通過 |
| 6 | 只有 `pipeline.output` 能進 RTCPeerConnection；擷取與傳輸分模組 | W1／W2／W3 | 通過 |
| 7 | 不使用 RTCDataChannel | W4：`createDataChannel`、`ondatachannel`、`datachannel` 事件 | 通過 |

另外（不是 ADR-002 的決定，但屬於同一層防護）：
- W8 `ort-session-serial`：`InferenceSession.create` 不可並行（2026-12-14 發現的 S2 競態；失敗會擋下分享，不是外露）。
- **遮蔽正確性不在靜態規則的範圍內。** 2026-12-14 最終重跑發現捲動時有 PII 外露（`splitLongBox` 切段，ADR-013 補充 B），只有在 viewer 端做 ≥ 1 px 的 E2E 才抓得到：`tests/privacy-egress/e2e/strict-e2e.mjs`（`split`、`scroll` 情境）。結果見 `docs/acceptance/web-final-rerun-2026-12-14.md`。

## 6. 建議的回應標頭（`apps/web/public/_headers`）

```
/*
  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' https://<signaling-domain> wss://<signaling-domain>; img-src 'self' data: blob:; media-src 'self' blob: mediastream:; style-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; upgrade-insecure-requests
  Permissions-Policy: display-capture=(self), camera=(), microphone=(), geolocation=(), clipboard-read=(), usb=(), serial=(), hid=()
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-origin
  Strict-Transport-Security: max-age=31536000; includeSubDomains
```

- `<signaling-domain>` 填正式的固定網域（自訂網域或完整的 `xxx.<account>.workers.dev`），**不要用 `*.workers.dev`**。
- 若 OCR 需要 `SharedArrayBuffer`，再加 `Cross-Origin-Embedder-Policy: require-corp`，並確認所有資源同源。
- 以上檢查由 `tests/privacy-egress/test/csp-headers.test.ts` 自動執行。
