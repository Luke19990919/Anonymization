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
| `ocr-self-hosted` | apps/web | 原始碼寫死公開 CDN 網址；tesseract.js `createWorker` 沒有指定 `workerPath`／`corePath`／`langPath`（ADR-002 §2） |
| `no-verbatim-relay` | signaling | 收到的訊息（或 `JSON.parse` 後的整個物件、`{...msg}`）原樣 `send()` |
| `no-signaling-logs` | signaling | `console.*` 記錄原始訊息、SDP 或 candidate |
| `no-signaling-persist` | signaling | `storage.put()` 寫入原始訊息、SDP 或 candidate |
| `no-math-random` | 兩者 | `Math.random()`（房間 ID 必須用 CSPRNG） |

另外有：

- `signaling-protocol.test.ts`：對 `services/signaling/src/protocol.ts` 的 `validateClientMessage` 做黑箱白名單測試（未知型別、夾帶欄位、二進位、過大、角色方向、prototype pollution）。
- `csp-headers.test.ts`：檢查 `apps/web/public/_headers`（`script-src` 只允許 `'self'` `'wasm-unsafe-eval'`、`connect-src` 不可有萬用字元等；建議值見 `docs/security/threat-model.md` §6），以及 `apps/web` 的 HTML 不載入外部 script／stylesheet。
- `turn-credentials.test.ts`：TURN 憑證 TTL ≤ 600 秒（ADR-002 §4）。
- `forbidden-files.test.ts`：`.github/scripts/check-forbidden-files.mjs` 的單元測試。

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
