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
{ "type": "heartbeat", "seq": 1, "lastReleaseAgeMs": 1234, "withheld": "smallText" }
```

- 信令伺服器**只轉送上述訊息**，不接受影像，也不記錄 SDP 內容。
- `heartbeat` 只有 sender 能送（viewer 送的一律拒絕），每秒一次。`lastReleaseAgeMs` 是距離上一次放行的毫秒數，`-1` 表示還沒放行過。`withheld` 可以省略，只能是列舉 `"smallText"`（字太小、暫停送出）或 `"busy"`（處理不及、暫停送出）；不認得的值由伺服器丟掉、不轉送，也不拒絕，不影響任何狀態轉移。語意見 host-session-contract §2.4 和 ADR-002 第 7 點（v0.16）。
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
3. `/turn-credentials` 改為 **`POST`，roomId 放在 JSON body `{ "room": "<32 hex>" }`**，不放 query string（ADR-002 §1：roomId 不進 URL 日誌）。格式錯誤回 400、超過限速回 429、TTL 600 秒（2026-12-17 改為 11400 秒，見 ADR-002 補充 A；回應格式不變）。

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

### v0.10（2026-12-16，PM 核准；提案者：核心工程師）：遮罩合併改成聯集、INK_UNRESOLVED 逐邊外擴

1. **合併規則**（取代 v0.2 第 4 點「有正面積重疊即合併為外接矩形」）：
   - draft 依「正面積重疊」的連通關係分群。只用原始 draft 之間的重疊，不用合併後的外接矩形再比。
   - 每一群輸出「群內矩形的聯集」，拆成互不重疊的帶狀矩形：依所有 y 邊界切帶，帶內取 x 區間的聯集，碰邊的區間接成一段；上下相鄰、x 區間完全相同的帶合成一塊。
   - 每一塊的 `sourceBoxIds`、`categories` 都是**整群**的值，`category` 和 `sourceBoxId` 照舊取第一個。
   - **塊數上限**：某一群拆出的塊數 > 4 × 群內項目數時，這一群換成一個外接矩形（v0.2 的舊行為）。上限 4 是暫定值，依 paintMasks 和 verifyMasks 的成本量測校準。
   - **退回之後重新分群**：換上的外接矩形當成一個新的項目，和其他項目重新依正面積重疊分群，再檢查上限，重複到沒有任何一群退回為止。每換掉一群，項目數至少少 1，所以一定會停。停下時各群兩兩不重疊，所以輸出互不重疊。這一步不能省：外接矩形可能蓋到別群的 draft，省略的話輸出會重疊（核心 12-16 寫向量時發現，回歸向量見第 3 點的 `union_fallback_regroup`）。
   - 輸出仍然互不重疊，依 (y, x, sourceBoxId) 排序。
   - **覆蓋**：輸出覆蓋的像素 ⊇ 所有 draft 的聯集；不退回時等於，退回時是外接矩形，仍然 ⊇。
   - **塊與塊之間沒有縫**（PM 12-16 加的條件；採 (c)，兩者都做）：
     - (a) **整數邊界**：planMasks 輸出的每個 rect，x、y、w、h 都是整數（裝置像素，等於分析影格的像素）。這一點原本就成立：expandRect 往外取整（v0.1 第 2 點），clampRect 夾在整數的影格尺寸內，refineToInk 的結果和 W 都是整數。帶的切線只取自 draft 的邊，所以也都是整數。v0.10 把它從「實作剛好如此」升級成**契約**：planMasks 在輸出前檢查，任何一個值不是整數就丟出 `MaskPlanningError('NON_INTEGER_MASK')`，不能把它取整之後放行。paintMasks 的前提也寫進來：outCanvas 和分析影格同尺寸、變換矩陣是單位矩陣，所以整數矩形的每個像素覆蓋率只會是 0 或 1，不會有反鋸齒。
     - (b) **一次填滿**（apps/web/src/sender/sanitize.ts，前端負責）：paintMasks 把所有遮罩放進同一條 path（`beginPath`，每塊 `rect`，最後 `fill('nonzero')`），一次填滿。顏色全部相同而且不透明，所以不需要分群。同時固定 `globalAlpha = 1`、`globalCompositeOperation = 'source-over'`、`shadowColor` 透明、`filter = 'none'`。這是第二道保險，**只能降低風險，不是保證**：前端在 Chromium 量過，畫布縮放 1.25 時，各自 fillRect 在 4 個有接縫的向量上留下 24、24、56、213 個非遮蔽色像素，同一條 path 只剩 1、1、3、0（大概是共用邊兩端外緣的反鋸齒）。真正的保證是 (a) 加上 (c) 的前提：整數矩形、單位變換。
     - (c) **繪製前提**（apps/web/src/sender/sanitize.ts、analysis.worker.ts，前端負責）：
       - 送進 analyze() 的來源（ImageBitmap 或 OffscreenCanvas）、rawCanvas、outCanvas 三者的像素尺寸都等於分析影格 w × h。`drawImage(source, 0, 0)` 不縮放，尺寸不同的話會裁切或留白，遮罩座標就對不上畫面。analyze() 開頭檢查來源尺寸，不符合時以 `SOURCE_ERROR` 終止（fatal）。一般影格的 w、h 取自 bitmap 本身（worker:440），所以檢查必然成立；sourceMatches 是給自我測試，以及以後新增的呼叫端用的。
       - outCanvas 的 2D context 變換一律是單位矩陣，程式不設定任何變換。
       - paintMasks 和 verifyMasks 進入時都檢查四件事：每個遮罩的 x、y、w、h 都是整數而且 w、h ≥ 0；遮罩落在影格內；canvas 和影格同尺寸；變換是單位矩陣。任何一項不成立，paintMasks 丟出 `MaskPaintError`（`NON_INTEGER_MASK`、`MASK_OUT_OF_FRAME`、`CANVAS_SIZE_MISMATCH`、`NON_IDENTITY_TRANSFORM`），verifyMasks 回傳 false。worker 對兩者都和驗證失敗同樣處理：整個畫布填滿，以 `INCOMPLETE` 拒絕這一幀。**不會先取整再放行。**
       - planMasks 丟出的 `MaskPlanningError('NON_INTEGER_MASK')`（照 (a) 不會發生）在 worker 裡走一般的規劃失敗：`ANALYSIS_FAILED`，這一幀不放行。
       - 整幀填滿之前，明確設定單位變換、`globalAlpha = 1`、`source-over`、`filter = 'none'`、陰影透明，再用不透明的遮蔽色填。不依賴 context 剛好還在預設狀態（outCanvas 的 context 會跨幀沿用）。
       - 本機遙測分層（ADR-013 補充 E，只在本機、只記代碼和次數）：worker 的 rejected 訊息帶選填的 `detail`，值是 `plan:NON_INTEGER_MASK`、`paint:<MaskPaintError 的 code>` 或 `verify:PIXEL`。主執行緒用 countLocal 分開計數，分得出是哪一層失敗。
     - (d) **verifyMasks 改成逐像素**（前端負責）：取代 v0.9 以前「四角加中心」的抽樣，因為抽樣抓不到接縫上漏畫的一列（反例見第 3 點的 `negativeHole`）。只呼叫一次 getImageData，範圍是所有有面積遮罩的外接矩形，然後逐一檢查每個遮罩的**每一個像素**：RGB 等於遮蔽色，而且 alpha = 255。接縫一定落在某一塊之內，所以自然包括在內。預期值先組成位元組，再以本機位元組序讀成 32 位元比對，所以不受位元組序影響。讀回的尺寸不符合預期就回傳 false。
     - **成本**：`apps/web/e2e/mask-seams.mjs --bench` 量逐像素版和抽樣版的耗時，1920×1080 與 2880×1800 各量，遮罩數取 usability 20、mislabel 90、stress 768，另外加上整幀遮滿的情況（(b) 幀會遮掉所有 det 框，外接矩形接近整幀，2880×1800 一次讀回約 20.7 MB）。對照 ADR-013 補充 D 的剩餘預算。**只有在**量到逐像素超出預算時，才退一步只逐像素檢查每塊的四條邊（接縫一定落在某塊的邊上），而且要在 ADR 裡寫明理由。
2. **INK_UNRESOLVED 的 rect**（修正 v0.8 第 2、3 點的「OCR 框加上擴張上限」）：
   - 依 ADR-010 補充 B，逐邊處理。找不到背景的邊外擴到上限 L，其他邊照 OK 的規則收斂。
   - `inkStatus` 仍然是 `INK_UNRESOLVED`，計入誤遮統計。
   - rect 一定 ⊆「OCR 框每側外擴 L」（舊規格的範圍）。
3. TS（packages/privacy-core）和 Rust（crates/mask-planner、frame-contracts）同步修改。`test-vectors/geometry/` 重新產生，新增向量：
   - `union_l_shape_no_bbox`：L 形的兩框只遮聯集，不遮角落；
   - `union_cap_fallback_grid`：10 直 10 橫的格子，塊數約 120，超過 4 × 20，退回外接矩形。（梳子形做不到：梳齒在帶與帶之間會接成連續的一塊，塊數不會超過上限。）
   - `union_fallback_regroup`：格子退回後，外接矩形蓋到一個原本不和任何 draft 重疊的框，這個框要併進同一群，輸出互不重疊；
   - ink-refine.json（手寫）：`table_cell_borders_pin_all_sides`：表格格線四面圍住字，四邊都被釘住，結果等於舊版的 W；`tall_image_right_pins_three_sides`：字右邊有一張比 W 還高的圖片，右邊被釘住之後，上下的掃描範圍包含圖片那一段，也被釘住（連鎖釘住，刻意如此），只有左邊收斂。「只有一側是圖片」由既有的 `icon_touching_text_is_unresolved` 涵蓋（新的期望值只有右邊釘住）。
   - ink-refine.json 既有的 6 個 INK_UNRESOLVED 案例改成逐邊的期望值，`why` 一起改寫（舊值寫在 why 裡）。其中 `background_tie_takes_smaller_value` 仍然鎖住「同票取較小值」：若取 255 為背景，結果會是 OK，和新的 INK_UNRESOLVED {100,20,20,30} 不同。plan 段（遮罩）的 4 個案例 0 改變；ink-refine-random.json 300 組 refine 有 98 組改變、plan 0 改變。
   - `union_l_shape_fractional`（dpiScale 1.25）、`union_comb_fractional`（1.125）、`union_stacked_seam_fractional`（2.025，3 塊、2 條水平接縫）：框的座標是小數。輸出全是整數矩形，聯集正確，也沒有塊重疊。
   - `union_identical_x_single_piece`：x 範圍相同的兩框，上下相鄰、區間相同的帶合成一塊。
   - 每個案例另外附 `seams`（相鄰兩塊共用的邊）和 `negativeHole`（接縫上、draft 聯集內、避開所有遮罩四角和中心的 1 px），給前端的接縫和反例測試用。
   - 既有的 plan-masks.json：32 個案例（27 個有遮罩期望值）在 P1 下期望值都不變（現有的合併案例都是同高的橫排，聯集等於外接矩形）；上面 7 個 union 案例以正式格式附加在後面（不含 seams、negativeHole 欄位，那兩個欄位只放在給前端的 plan-masks-v0.10-union.json），共 39 例。spec 字串的合併規則一起改寫。plan-masks-random.json 重新產生：300 組有 111 組改變，新的全部 ⊆ 舊的，0 漏遮、0 重疊，面積 −8.0%。
4. **縫線驗收**（PM 12-16）：
   - 核心（privacy-core vitest 和 Rust）：小數座標的 L 形、梳子形、上下接縫，以及 2000 組隨機的小數座標和 dpiScale。輸出全是整數；塊互不重疊；塊的聯集等於 draft 的聯集。上下相鄰的兩塊，共用的那條 y 邊界兩側像素都被覆蓋。
   - 前端 vitest（`apps/web/test/sanitize.test.ts`，軟體畫布）：呼叫形狀（一條 path、一次 fill、一次 getImageData）、(c) 的四項前提，以及 7 個向量的 draft 像素和縫線像素都是 0 個錯。
   - 前端瀏覽器（`apps/web/e2e/mask-seams.mjs`，Chromium，真的 OffscreenCanvas，context 選項和 worker 相同）：同一組向量經 paintMasks 畫到 outCanvas 上，逐像素檢查 draft 聯集內的每個像素，必須是不透明的遮蔽色，**縫線像素 0**。verifyMasks 對同一組向量要回傳 true。反例：畫完之後把 `negativeHole` 那 1 px 改回原圖，verifyMasks 必須回傳 false。這個洞避開了所有抽樣點，抽樣版會回傳 true，這個反例就是用來證明抽樣不夠。非整數和非單位變換都要被拒絕。(b) 的縮放示範只記錄，不判定。
   - 給前端的向量檔 `test-vectors/geometry/plan-masks-v0.10-union.json`（含 `seams`、`negativeHole`）由 privacy-core 的測試看守：每個案例的 `expect` 必須等於 planMasks 目前的輸出，`negativeHole` 必須在 draft 聯集內、在某條接縫上、避開所有遮罩的四角和中心。檔案過期的話 TS 測試失敗。
   - 前端 12-16 的結果（修改還沒進 repo 時，在工作複本上跑）：vitest 7 個向量全部通過；Chromium 7 個向量 draftBad 0、seamBad 0、verify 全部 true；4 個 negativeHole 案例逐像素版回傳 false、抽樣版回傳 true；非整數和非單位變換都被拒絕。
5. **覆蓋判定**（PM 12-16；核心在審查前端時發現）：v0.10 起，一個區域可能由同一群的好幾塊合起來蓋住，沒有任何一塊單獨包住它。所以「某一塊遮罩完整包住區域」**不能**再當成「區域被遮住」的判定。
   - 凡是要判斷「這個區域有沒有被遮住」的程式（S2 自檢、測試、harness），一律用 privacy-core 的 `rectCoveredByMasks(region, masks, inset = 0)`。
   - 實作**不依賴遮罩互不重疊**：先把每塊遮罩夾到區域內，再用 `unionPieces` 算這些交集的聯集面積，和區域面積比。重疊的部分不會被算兩次，所以就算以後有人破壞了第 1 點的「互不重疊」，也只會判成「沒蓋住」（fail-closed），不會誤判成「蓋住了」。
   - fail-closed 的細節：
     - 區域或 inset 不是有限數、區域面積 ≤ 0、inset < 0 → false；
     - 不是有限數或面積 ≤ 0 的遮罩不算數；
     - inset 把某一軸縮到沒有寬度時，改成那一軸中央、寬 1 px 的一條，不會因為縮成空的而自動通過。
   - 測試（`packages/privacy-core/tests/coverage.test.ts`）：L 形（舊寫法 false、新寫法 true）、梳子形、上下接縫、差 1 px 和多 3 px 的反例、重疊遮罩加空隙（交集面積加總會誤判）、inset、不合法輸入；另外和像素 oracle 比對 2000 組隨機矩形；planMasks 的 7 個 union 向量和 500 組隨機頁上，每個 draft 都被完整覆蓋。
   - 只有 TS 版。Rust 沒有使用端（release-gate 不判覆蓋）。
### v0.11（2026-12-17，PM 核准；提案者：前端工程師；審查：核心工程師）：refineToInk 的鄰框與上下邊內收

1. **`InkOptions.neighbors?: readonly Rect[]`**（TS）／`neighbors: Option<&[Rect]>`（Rust，名稱和型別由核心決定）。
   - 內容：同一幀的其他 OCR 框，分析影格座標。
   - 可以直接傳整幀的框：只有「中心嚴格在上方或下方、x 重疊 > 0 且 ≥ 50%」的框才算鄰框。框自己、中心同高的框都會被排除。
   - 不合法的鄰框（不是有限數、寬或高 < 0）→ `InkError('INVALID_OPTIONS')`，不能默默略過。
   - 沒有傳，或傳空陣列 → 和 v0.10 完全相同。
2. **`valleyClipMarginPx(h)`**（TS 匯出）= max(6, ⌈2h/5⌉)，先吸附 SNAP_EPSILON 再取整。
   - 這是第 8 點的裁切容忍 C，h 是框高。h 和 C 都在分析影格的像素空間，不乘 dpiScale：字和框會跟著解析度一起放大。
   - Rust 照同一個式子。
3. **planMasks**：有 ink 時，每框只把和它 x 重疊 > 0 的框傳給 refineToInk（64 px 分桶，只為效能）。
   - 結果和傳整幀相同：第 8 點只看 x 重疊 > 0 的鄰框；planMasks 開頭的 assertRect 已經擋掉不合法的框。
   - Rust 可以照做，也可以直接傳整幀。
4. **演算法**：見 ink.ts 檔頭第 8 點和 ADR-010 補充 C（V3）。
   - 被釘住的上下邊收到「第一段背景的中點、鄰框邊緣、整數框 ± C」三者中最保守的一個。
   - 不重新收斂。左右邊和 status 都等於 v0.10。
5. **TextBox.inkStatus 的前提**：「rect 必須是 refineToInk 回傳的 rect」。v0.11 起，這句話的意思是「用同一幀全部的框當 neighbors 呼叫 refineToInk 的結果」。
   目前沒有任何產生端預先填 inkStatus（analysis.worker 不填，planMasks 自己算），所以這只是把前提寫清楚。
6. **mask-probe.ts 的 spanOutcomes**（只在量測建置）：傳整幀的框，和 planMasks 的結果相同。
7. **向量**：新檔 `test-vectors/geometry/ink-valley.json`，影格 200×200。
   - `refine` 有 21 題，每題帶這些欄位：
     - `expectV010`：沒有 neighbors 時的結果；
     - `expect`：V3 的結果，和 `expectV010` 都必須成立；
     - `C`：參考用；
     - `check`（選用）：`ownInk` 是自己的字的筆畫；`exposedPx` 是落在 expectV010 內、但落在 expect 外的自己的墨水像素數。`mustCover` 為 true 時（裁切 ≤ C）exposedPx 必須是 0；false 的那一題是已知限制，只記錄。
   - `plan` 有 4 題：planMasks（候選類別 personal_info）的輸出必須等於 `expectMasks`。每個 `mustCover` 區域、每個候選框外擴 1pt，都必須被遮罩覆蓋。
   - 新檔 `test-vectors/geometry/ink-valley-random.json`（核心產生，影格 240×240，種子 20261217）：400 題隨機對齊向量，欄位是 `scene`、`rect`、`opts.neighbors`、`expectV010`、`expect`。
     TS 和 Rust 都要逐題相同，任一邊改了 refineToInk 就會分岔失敗。TS 另外每題對獨立 oracle。
   - 原有的向量檔期望值全部不變。
   - 新的向量和 Rust 的 neighbors 支援要同時進來：Rust 的 serde 會略過不認得的欄位，向量先進來的話 Rust 會用 v0.10 算，測試就會失敗。

### v0.12（2026-12-17，PM 核准；提案者：AI 科學家；正式版與審查：核心工程師）：v8.1.1 規則的新理由代碼

背景：v8.1 的 Ns（只有標點的框不能當通知種子）讓 v8e 靠 NOTIF_TEXT 碰巧遮到的 72 個敏感框沒有規則了（email 簽名的人名、麵包屑裡的人名、表格裡一字一框的電話、交接頁的人名和個人編號、商務頁的金額）。v8.1.1 把它們補回來。

1. **只加遮**：新規則只把原本 keep 的框改成 mask，整框、不給 `span`。已遮的框、它的理由和 span 都不變。`Category` 沒有新增值。
2. `Candidate.reason` 新增 6 個代碼（`policy/reasons.ts` 的 `REASON_CODES`）：

   | 代碼 | category | 意思 |
   |---|---|---|
   | `NAME_SIGNATURE` | personal_info | email 簽名區塊的人名：獨立的分隔線（「--」）或結尾敬語（「Best regards,」「敬祝 商祺」）下一行，再往下有聯絡線索 |
   | `SIGNATURE_PHONE` | phone | 簽名區塊裡電話規則沒認出的電話行（OCR 雜訊） |
   | `NAME_BREADCRUMB` | personal_info | 麵包屑「集合名 > 人名」的人名；人名和麵包屑在同一框時整框遮 |
   | `PHONE_CHAR_CHAIN` | phone | 「(」「+」開頭、一字一框的電話鏈（表格電話欄被 OCR 讀成單一字元） |
   | `NAME_LINE_START` | personal_info | 行首 3 字人名，後面的敘述是只有人會發生的事（受傷、請假、值班…） |
   | `ROLE_ID_CODE` | account（倉管、分機是 phone） | 角色或證件詞後面的個人短編號（停車證 P-0342、倉管 #257） |

3. 既有代碼多兩處會遮（代碼不變）：`BALANCE_LABEL_ADJ`（「Store credit」「購物金」左鄰的金額）；`UNKNOWN_AMOUNT_DEFAULT_MASK`（「Linked card」左鄰的金額，以及 Dl 補償接受 OCR 把 $ 讀成 D／S 的「D 510」）。另外 Cs 的「商店」不再算「超商店號」「便利商店」「商店代號」，所以這些頁的金額不會因為被當成購物頁而保留。
4. **語意模型**：`requiredReasonCodes()` 會自動包含新代碼，規則指紋也跟著改變。所以 v8.1.1 規則只能搭配用 v8.1.1 匯出重新訓練的模型（PM 12-17 裁定，維持 12-16「規則改了必須重訓」）。v8.1 的模型（規則指紋 ba8cd032）在這版規則上會被 `verifyModelBinding` 擋下（RULES_FINGERPRINT_MISMATCH），走 fail-closed（ADR-015）。
5. Rust 端沒有 policy，不受影響。網頁端只轉送 `reason` 字串，不需要改。

### v0.13（2026-12-17，PM 核准；缺口回報：AI 科學家；正式版：核心工程師）：v8.2 規則的新理由代碼 `NAME_ROLE_LABEL`

背景：一個框裡是「角色或欄位詞＋直線或冒號＋人名」時（「櫃台｜許宗品」「師傅：蔡志明」「面試：楊豪佳」），v8.1.2 規則只認得有空白或英文名的寫法。資料裡的框是全形分隔、沒有空白、中文 3 字名，所以全部不遮（訓練 5,744、eval 511、val 538 個敏感框）。

1. **只加遮**：新規則只把原本 keep 的框改成 mask，整框、不給 `span`。已遮的框、它的理由和 span 都不變。`Category` 沒有新增值（personal_info）。
2. `Candidate.reason` 新增 1 個代碼：`NAME_ROLE_LABEL`（personal_info）。條件是框開頭是角色或欄位詞（櫃台、師傅、報修、面試、承租人、Desk、Tech、Interview…），接著是直線或冒號（全形半形都算，前後可以有空白），**整個值**是人名形狀：
   - 中文 3 字：第 2、3 字是常見名字用字（和 v8.1.2 黏字版同一張表）；或是複姓 4 字。
   - 英文「名 姓」。
   - 2 字中文名不算（「王國」「丁香」這類常用詞剛好是「姓＋名字用字」）。
   - 「By」只收中文名。
   - v2（QA 12-17 第 11 頁真實 OCR，合併前一起改）：rec 會把全形直線讀成 ASCII「|」或整個吃掉，「櫃」會讀成簡體「柜」，冒號則都保留。
     比對前先用規則詞比對共用的簡轉繁換字表（Zt）換字。
     中文角色詞後面**沒有分隔**、直接接名字（「櫃台鄭美玲」）也算，但名字只收中文 3 字和複姓 4 字的嚴格形狀，英文名和 2 字名不收。
     OCR 吃掉的是分隔符號，跟角色詞無關，所以所有中文角色詞都收（PM 12-17 裁定）；開關是 `Rln`。
   - v2b（QA 12-17 第 12 頁、PM 裁定）：角色詞加「主任」和常見職稱（課長、處長、副理、襄理、院長、校長、導師、站長、廠長、秘書）。
     名字用字加「遠」，這張表和 v8.1.1 Ln、v8.1.2 Lnj 共用。
3. **語意模型**：規則指紋改變，而且 `requiredReasonCodes()` 會包含新代碼，所以必須用新匯出重新訓練（12-16 裁定）。舊模型會被 `verifyModelBinding` 擋下，走 fail-closed。
4. Rust 端沒有 policy，不受影響。網頁端只轉送 `reason` 字串，不需要改。

### v0.15（2026-12-17，PM 核准；提案者：核心工程師；依據：AI 科學家 12-17 的遊戲圖片誤遮診斷）：被釘住的邊一律收到裁切容忍（G）

（v0.13、v0.14 是 v8.2、v8.3 規則保留的版本號；這一版只改幾何，和規則無關。）

1. **問題**：圖片的紋理全部被當成墨水，所以擴張的四邊都推到 1 倍行高 L 才被釘住，遮罩變成（w＋2h）×（3h）。
   - 圖片頁的遮罩÷原框是 2.0–5.1×，純介面頁是 1.0–1.5×。
   - 第 13 頁最大的一塊 [534,796,802,231] 正好是兩個框各自四邊推到 L、碰在一起的聯集。**合併規則（v0.10）不是原因，不改。**
2. **refineToInk**，只在呼叫端有傳 `neighbors` 時。這和 v0.11 第 1 點不同：v0.15 起**空陣列也算有傳**，代表沒有鄰框，所以會套用下面的規則。沒有傳（`undefined`／`None`）→ 和 v0.10 完全相同。
   - **上下**：被釘住的上邊，有同欄鄰框**而且**掃得到背景段 → 照 v0.11；否則（沒有鄰框，或掃不到背景段）→ T* = max(W.y0, Y0 − C)。v0.11 在這裡照 v0.10 外擴 L。下邊對稱：B* = min(W.y1, Y1 + C)。
   - **左右**（新）：被釘住的左邊 → X0* = max(W.x0, X0 − C_lr)，右邊 → X1* = min(W.x1, X1 + C_lr)。沒被釘住的邊照 R1。
   - **`sideClipMarginPx(h)`**（TS 匯出；Rust `side_clip_margin_px`）= C_lr = max(6, ⌈3h/5⌉) = max(C, ⌈0.6h⌉)，先吸附 SNAP_EPSILON 再取整。**暫定**：有真實 OCR crops 的左右裁切數據後，依和 C 相同的 2.2 倍重新定。
   - 不重新收斂，status 和 v0.10 相同（INK_UNRESOLVED 時 span 照樣不切）。
   - 細節見 ink.ts 檔頭第 8–9 點、ADR-010 補充 D。
3. **性質**：
   - 結果 ⊆ R1 ⊆ W；
   - 結果 ⊇ 整數框 ±（上下 C、左右 C_lr）∩ W；
   - 結果唯一，和檢查順序、鄰框順序無關；
   - h 小到 C 或 C_lr ≥ L 時夾回 W，等於 v0.10。
4. **已知限制**（新）：
   - det 框左右漏掉的墨水超過 C_lr 時，超過的部分會露出，例如漏掉一整個中文字（寬約 h）時最多露出約 0.4h。上下被裁超過 C 是 v0.11 已經接受的限制。
   - v0.11 第 4 點「相鄰候選之間沒有縫」只在掃得到背景段時成立。兩框之間全是墨水（紋理）而且相距 > 2C 時，中間那條帶不再被蓋住。依前提，那裡沒有兩框自己的墨水；會露的是「det 沒偵測到、又剛好夾在兩行之間」的內容。UI 頁面一定有行間背景，不受影響。
5. **不變的事**：合併規則和塊數上限（v0.10）、輸出互不重疊、整數邊界、逐像素 verifyMasks、帶狀拼接的接縫、span 的條件（v0.8）、planMasks 的介面。
   - 呼叫端（analysis.worker、mask-probe）都已經傳整幀的框當 neighbors，所以不用改程式。
6. **向量**：
   - `ink-valley.json`：
     - refine 21 → 24 題：新加 3 題紋理背景，包括空陣列 neighbors、保底 6、C ≥ L 夾回 W；
     - plan 4 → 5 題：紋理上兩個框不再連成一塊；
     - 原有題目中 6 題的 `expect` 改變。4 題改名：`*_keeps_v010` 改成 `*_clips_C`，另外 `v3_never_moves_left_right` 改成 `v3_unpinned_left_right_follow_R1`；
     - plan `seam_A_picks_B_B_picks_E` 的第三塊左緣 40 → 47。
   - `ink-valley-random.json`：場景不變，400 題中 81 題的 `expect` 改變，其中 38 題是左右。
   - 其他向量檔不變。TS 和 Rust 同時進來（理由同 v0.11 第 7 點）。
7. **驗收**：
   - QA：seams 和 pxUncovered（契約硬性 FAIL）；repo harness 全部情境外露 0；第 0–14 頁誤遮面積和 v8.2 交錯比較；第 13 頁必須照樣遮的控制組；第 15 頁的 12 個值不能少遮。
   - 前端審查 web 端：只有行為改變，介面不變。

### v0.16（2026-12-18 提案、12-19 擴充 `busy`；PM 核准；提案者：前端工程師；審查：核心工程師）：§3 補上 heartbeat，加上 `withheld`

（版本號以合併時的下一個空號為準。12-19：PM 裁定處理不及也改成暫停（ADR-010 補充 E），`withheld` 的列舉多一個 `"busy"`，和這一版一起上。）

1. **原有缺口**：v0.4 已經把 `heartbeat` 加進信令白名單，但 §3 的訊息清單一直沒有跟著更新，而 §3 又寫「信令伺服器只轉送上述訊息」。這一版把它補進 §3 的清單（ADR-002 第 7 點：控制訊息走信令）。
2. **格式**：`{ "type": "heartbeat", "seq": <整數>, "lastReleaseAgeMs": <整數，-1 = 還沒放行>, "withheld"?: "smallText" | "busy" }`。
   - 只有 sender 能送，viewer 送的一律拒絕（和以前相同）。
   - 伺服器會重建訊息：只保留這四個欄位，`lastReleaseAgeMs` 取整數。
3. **`withheld`（新增）**：送出端因為這個原因暫停送出畫面。兩個值：
   - `"smallText"`：字太小（ADR-013 §7：暫停、不終止）；
   - `"busy"`：處理不及，放行過以後連續期限拒絕達門檻（ADR-010 補充 E，PM 12-19：暫停、不終止）。
   - 兩個原因同時成立時只帶一個，`"smallText"` 優先。
   - 省略 = 沒有暫停。
   - 不認得的值由伺服器丟掉、不轉送、**不拒絕**。拒絕會以 1008 關掉 sender 的連線，等於結束分享。
   - 不影響 DO 的任何狀態轉移（joined → sharing 仍然只看 `lastReleaseAgeMs ≥ 0` 或 offer，host-session-contract §2.4）。
   - 名稱刻意不叫 `paused`，避免和連結重用（B）的 DO 狀態 `paused` 混淆。
4. **隱私**：`withheld` 只是列舉值，不含任何畫面內容。privacy-egress 的 signaling-protocol 測試同步更新：withheld 只能是列舉，其他值不出現在轉送的訊息裡。
5. **部署順序**：signaling 先上，web 後上。web 先上的話，舊的 signaling 會丟掉 `withheld`（重建訊息時只取已知欄位），管理者端看不到暫停說明，但不會出錯，也不會露出。
