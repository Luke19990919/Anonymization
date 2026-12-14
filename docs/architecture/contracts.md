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

### v0.6（2026-12-14，PM 核准；提案者：核心工程師）：ReleaseCertificate v1（只有桌面版）

依據 ADR-007 與 `docs/architecture/desktop-process-isolation.md` §5。實作在 `crates/egress-contracts`，網頁版不使用。

1. **用途**：程序內的 `ReleasedFrame` 不能跨越程序邊界。跨程序時，core 在 session 建立時把 egress slot handle 交給 egress 一次，之後每一幀只送一張 `ReleaseCertificate`（204 bytes），egress 用 `verify()` 換得 `EgressFrame`。**編碼器只接受 `EgressFrame`**，它不能在 `verify()` 以外建立，也不能 Clone（compile_fail 鎖住）。
2. **編碼**：固定版面、little-endian。本體 140 bytes，後面接 64 bytes 的 Ed25519 簽章。不用 JSON 或 serde。保留欄位必須為 0；未知的 flags、route 和 checks 位元一律拒絕，所以同一份內容只有一種合法編碼。

   | offset | 長度 | 欄位 | 說明 |
   |---|---|---|---|
   | 0 | 4 | magic | `"RCRT"` |
   | 4 | 2 | version | `1` |
   | 6 | 2 | flags | v1 必須為 0 |
   | 8 | 16 | session_id | 每次分享隨機產生 |
   | 24 | 4 | termination_epoch | controller 每次終止後加 1 |
   | 28 | 8 | frame_id | 嚴格遞增 |
   | 36 | 2 | slot_index | |
   | 38 | 2 | 保留 | 0 |
   | 40 | 4 | slot_generation | 每個 slot 從 1 開始，每次重用加 1 |
   | 44 | 4／4／4 | width／height／pixel_format | pixel_format 是 FourCC，例如 `BGRA`；必須和 slot 一致 |
   | 56 | 8 | captured_at_ns | 系統單調時鐘（macOS `mach_continuous_time`，Windows QPC） |
   | 64 | 8 | released_at_ns | 同上 |
   | 72 | 4 | deadline_ms | 預設 1500 |
   | 76 | 8 | geometry_version | 對應 `Frame.geometryVersion` |
   | 84 | 4／4／4 | policy／model／router 版本 | 各自版本 hash 的前 4 bytes |
   | 96 | 1 | route | 0 = CACHE_VALID，1 = SAFE，2 = FULL_ANALYSIS |
   | 97 | 3 | 保留 | 0 |
   | 100 | 4 | checks | bit0 complete、bit1 coverage_verified、bit2 notification_ok、bit3 model_healthy；v1 四個都必須為 1 |
   | 104 | 2 | mask_count | |
   | 106 | 2 | 保留 | 0 |
   | 108 | 32 | mask_plan_digest | `SHA-256("anon.mask-plan.v1\0" ‖ count:u32 ‖ (x,y,w,h:u32)*)`；**只含整數矩形，不含類別、文字或像素** |
   | 140 | 64 | signature | Ed25519，簽章對象是 `"anon.release-certificate.v1\0" ‖ 本體` |

3. **金鑰**：core 在每次 session 開始時產生 Ed25519 金鑰，私鑰只存在 core 的記憶體中，session 結束（Drop）時清零。公鑰經 controller 交給 egress；controller 已經驗證雙方的程式碼簽章。
4. **egress 驗證順序**（任一失敗就拒絕，代碼供 telemetry 使用）：
   1. 結構：`MALFORMED`。
   2. `verify_strict` 簽章：`BAD_SIGNATURE`；弱公鑰在建立 verifier 時就以 `BAD_PUBLIC_KEY` 拒絕。
   3. 終止、session、epoch：`TERMINATED`／`SESSION_MISMATCH`／`STALE_EPOCH`。epoch 必須**等於**目前值，比目前值舊或新都拒絕。
   4. frame_id 嚴格大於上一張：`REPLAY`。簽章有效、屬於本 session 和 epoch 的 frame_id，一經出現就被消耗，後續檢查失敗也不能重放。
   5. slot：`SLOT_OUT_OF_RANGE`／`SLOT_HELD`／`GENERATION_MISMATCH`。
   6. 尺寸與格式：`FORMAT_MISMATCH`。
   7. 必要檢查位元：`MISSING_REQUIRED_CHECKS`。
   8. 時間：`CLOCK_ANOMALY`（captured > released 或 released > now）／`HANDOFF_EXPIRED`（now − released > 100 ms）／`DEADLINE_EXCEEDED`（now − captured > deadline）。
   9. 租約：`NO_LEASE`。

   第 6–9 步失敗時，slot 已合法交給 egress，但影格不能送出。這時 egress 必須回送 `SLOT_RETURN{slot_index, slot_generation}`，避免 slot 卡死。
5. **egress 拒絕不是終止條件**：egress 拒絕會讓 core 拿不到可用的 slot。之後的影格由 core 以 `PIPELINE_FAULT` 拒絕，計入連續拒絕門檻（v0.2 第 6 點）。收到 `TERMINATE` 之後，egress 拒絕所有憑證；重新分享時，要建立新的 session、金鑰和 verifier。
6. **簽章的意義**：簽章是縱深防禦，防止其他本機程序注入假憑證，也讓稽核可以事後確認每一幀都經過 gate。**它不能防止已被攻破的 egress 捏造影像**；egress 拿不到 raw，要靠程序隔離來保證（desktop-process-isolation §3、§4.3）。
7. **測試向量**：`crates/egress-contracts/test-vectors/release-certificate.json`，只有 Rust 端。向量裡的金鑰是公開測試種子。

### v0.7（2026-12-14，PM 核准；提案者：AI 科學家）

1. `PageContext` 新增必填欄位 `dpiScale`，值與 `planMasks` 的 dpiScale 相同（網頁版為 ADR-004 的 dpr×s）。policy 的距離與字高門檻以邏輯 px 調校，入口會依 dpiScale 正規化。沒有傳入時，高 DPI 畫面的標籤會漏判。
2. **OCR adapter 的輸出單位是「行內片段」，不是 tesseract 的 word**：同一行中，間距小於 1.0 倍行高的相鄰 word 要合併成一個 TextBox（保留 `chars` 字元框，讓 span 只遮值）。理由：tesseract 會把中文切成單字，word 層級在 12–16px 的端到端召回只有 54–68%，合併後 16px 達 100%（AI 科學家實測，報告見 tests/routing-recall/ocr-boundary/）。 〔tesseract 路徑已移除（ADR-013 §5）〕

### v0.8（2026-12-14，PM 決定，依 ADR-010）

1. 新增 `refineToInk(rect, luma, frame, opts) -> { rect, status: 'OK' | 'INK_UNRESOLVED' }`（TS 與 Rust 都要有）。管線順序：OCR → 合併成行內片段 → **refineToInk** → classify → planMasks。
2. `TextBox` 新增可選欄位 `inkStatus`；`INK_UNRESOLVED` 時，planMasks 以「OCR 框加上擴張上限」為來源區域。
3. span 切點必須落在已驗證的背景縫隙上，找不到縫隙就遮整個框。

#### v0.8 實作補充（2026-12-14，PM 核准；提案者：核心工程師；見 ADR-010 補充 A）

1. **停止縫隙 G**：ADR-010 寫的是「連續 ≥1px 背景」。實作改成**連續 ≥ G 條背景**，`minGapPx` 預設 `ceil(行高/4)`（暫定，可調；設成 1 即回到原文）。理由：字間縫隙常只有 1–2px，中文字筆畫間也有橫向空白。G = 1 時，OCR 框邊緣只要落在字間縫隙，擴張就會停下，整個字外露（向量 `gap_1px_rule_would_stop_inside_word`）。span 切點的縫隙寬度也要 ≥ G。
2. **`planMasks(boxes, cands, dpiScale, frame, ink?)`**：新增可選參數 `ink: { luma, threshold? }`；Rust 為 `plan_masks_with_ink(..., Option<InkContext>)`，原 `plan_masks` 等於不帶 ink。帶 ink 時，沒有 `inkStatus` 的框會自動校正。
3. **`TextBox.rect` 與 `inkStatus` 的關係**：`inkStatus` 有值時，`rect` 必須是 `refineToInk` 回傳的 rect。`INK_UNRESOLVED` 時，這個 rect 已經是「OCR 框加上擴張上限」，planMasks 不需要知道上限。
4. **行為變更**：沒有 `ink` 時，span 一律遮整個框（`NO_INK_EVIDENCE`）。新增的 span 退回原因：`NO_INK_EVIDENCE`、`INK_UNRESOLVED`、`NO_BACKGROUND_GAP`。錯誤碼新增 `INVALID_INK`。
5. **背景值**：取視窗（OCR 框外擴 L）中框外像素的灰階眾數，同票取較小值。墨水定義是 |luma − 背景| > 門檻；門檻預設 24（暫定）。
6. **切點位置（PM 已決定，ADR-010 補充 A）**：切在縫隙**靠值的那一緣**（`start` = 縫隙終點、`end` = 縫隙起點），不切在中央。縫隙已驗證為背景，再加上 1pt 外擴，仍保證覆蓋，切點側相對值墨水也 < 2pt。原本切在中央時，會多遮「半個縫隙 + 1pt」（隨機量測中位數 4.5pt）。縫隙寬度以**框內的完整範圍**計算，只要和搜尋窗有交集就列入，不被搜尋窗截斷；否則延伸到窗外的縫隙會被誤判邊緣。

### v0.9（2026-12-14，PM 核准；提案者：設計師）

1. `terminate.reason` 新增 `"performance_insufficient"`：只用在**還沒送出任何畫面**時就結束的情況，例如 S4 首幀超過 15 s、暖機失敗。管理者端要顯示「受測者電腦處理速度不足，未送出任何畫面」，不顯示「隱私處理異常」。
2. **一旦送出過任何一幀，所有異常一律使用 `privacy_failure`**，不得改用 `performance_insufficient` 淡化。
3. signaling 白名單同步接受新的 reason 值；其他值仍然拒絕。
