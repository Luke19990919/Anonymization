# 介面契約 v0.1（網頁版與共用核心）

## 1. 技術約定

- Monorepo：pnpm workspace，TypeScript strict，ESM。
- `packages/privacy-core`：不依賴 DOM，可在 Web Worker 與 Node 測試中執行。測試框架用 vitest。
- `apps/web`：Vite + TypeScript，不使用大型 UI 框架。部署到 Cloudflare Pages。
- `services/signaling`：Cloudflare Worker + Durable Object，部署工具是 wrangler。
- 座標一律使用擷取影格的實體像素（physical pixels）。

## 2. privacy-core 核心型別

```ts
type Rect = { x: number; y: number; w: number; h: number };          // physical px
type TextBox = { id: string; text: string; rect: Rect; confidence: number; fontPx: number };
type Category = 'id_number' | 'phone' | 'email' | 'account' | 'card' | 'password_field'
              | 'input_field' | 'balance' | 'notification_text' | 'unknown_sensitive';
type Candidate = { boxId: string; category: Category; reason: string; confidence: number };
type MaskRect = { rect: Rect; category: Category; sourceBoxId: string };

// 政策：AI 科學家負責
classify(boxes: TextBox[], ctx: PageContext): Candidate[]
// 幾何：核心工程師負責。每側外擴約 1pt，寬高總外擴 2pt，保守取整，不得擴得更大
planMasks(boxes: TextBox[], cands: Candidate[], dpiScale: number): MaskRect[]
// Release gate：只有 COMPLETE 且未逾期的影格可放行
type FrameState = 'CAPTURED'|'TRIAGED'|'FULL_ANALYSIS'|'MASK_READY'|'SANITIZED'|'RELEASED'|'REJECTED';
```

- `unknown`／語意不明：對已定位候選**預設遮蔽**，不預設放行。
- 金額：只有 `balance` 遮蔽，其他金額保持可讀。
- 無法在期限內完成分析時，影格標記 REJECTED。持續失敗就觸發終止分享，**不送黑畫面或凍結畫面**。

## 3. 信令協定（WebSocket，經 Durable Object 轉送）

路徑：`wss://<worker>/room/:roomId?role=sender|viewer`

```json
{ "type": "join",   "role": "sender|viewer" }
{ "type": "offer",  "sdp": "..." }
{ "type": "answer", "sdp": "..." }
{ "type": "ice",    "candidate": {...} }
{ "type": "terminate", "reason": "privacy_failure|user_stop" }
{ "type": "peer-left" }
```

- 信令伺服器**只轉送上述訊息**，不接受影像，也不記錄 SDP 內容。
- 房間 ID 用 128-bit 隨機值，由受測者端產生，管理者透過連結加入。
- `terminate` 的原因是 `privacy_failure` 時，觀看端必須立即移除 video 與最後一幀，並顯示「分享因隱私處理異常而結束」。
- TURN 憑證由 Worker 的 `/turn-credentials` 發出短效憑證（Cloudflare Realtime TURN）。沒有設定時，只用 STUN。

## 4. 變更紀錄

### v0.2（2026-12-14，PM 核准，提案者：核心工程師）

1. `planMasks(boxes, cands, dpiScale, frame: FrameSize)`：新增必要參數 `frame`，用來把遮罩夾在影格邊界內。
2. `MaskRect` 新增 `sourceBoxIds[]` 與 `categories[]`，供合併後的遮罩使用。
3. `FrameState` 新增 `CACHE_VALID`、`SAFE`（對應 v0.2 §4）。
4. 合併規則：有正面積重疊即合併為外接矩形。
5. `dpiScale < 0.75` 直接拒絕（避免取整後超過每側 2pt），由呼叫端依 §5 處理。
6. 連續拒絕門檻預設為 30 幀（暫定，待原型校準）；fatal 拒絕會立即終止。
7. `RELEASED` 只能經由 `releaseGate()` 產生（`markReleased` 不對外匯出）。

### v0.3（2026-12-14，PM 核准，提案者：核心工程師）

1. Rust 型別鏈：`RawFrame`（只能用 `from_capture()` 建立，不可 Clone 或序列化，Drop 時清零）→ `sanitize(raw, &MaskPlan) -> SanitizedFrame`（會消耗 raw）→ `release_gate::release() -> ReleasedFrame`。**媒體出口只接受 `ReleasedFrame`**。這些限制用 compile_fail doctest 鎖住。
2. `RejectReason::SOURCE_ERROR`：遮蔽輸出和影格紀錄（frame_id 或幾何版本）不一致時使用。
3. 跨語言一致性：`packages/privacy-core/test-vectors/` 是 TS 和 Rust 共用的真值來源；隨機向量用 `pnpm --filter @anon/privacy-core vectors:update` 產生，兩邊的測試都必須通過。
4. 型別只能擋住程式誤用；真正的隔離仍靠程序隔離和 IPC 權限（架構 §3），見 crates/README.md。

### v0.4（2026-12-14，PM 核准，提案者：前端工程師）

1. 信令白名單新增 sender 專用訊息 `{ "type": "heartbeat", "seq": number, "lastReleaseAgeMs": number }`，由信令重新序列化並驗證欄位，不轉送多餘欄位。依 ADR-002 §7，心跳與 terminate 不使用 DataChannel。
2. 同一房間第二位觀看者由信令以 WebSocket close code `4409` 拒絕。
3. `/turn-credentials` 改為 **`POST`，roomId 放在 JSON body `{ "room": "<32 hex>" }`**，不放 query string（ADR-002 §1：roomId 不進 URL 日誌）。格式錯誤回 400、超過限速回 429、TTL 600 秒。

### v0.5（2026-12-14，PM 核准，提案者：AI 科學家）

1. `Category` 新增 `'personal_info'`（姓名、地址、生日等非格式型個資），和 `unknown_sensitive`（語意未定、預設遮蔽）分開。TS 與 Rust 兩邊同步，測試向量一併更新。
2. `Candidate` 新增可選的 `span?: { start: number; end: number }`（文字框內字元範圍，UTF-16 index）。`planMasks` 依 OCR 字元框只遮 span 範圍，例如「姓名：王小明」只遮值、不遮標籤。拿不到字元級幾何時，退回遮整個文字框（保守）。
