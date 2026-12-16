# 網頁版 OCR 效能驗收（ADR-005）

量測者：前端／雲端工程師　日期：2026-12-14　狀態：**未達門檻**（tesseract.js 在測試機上達不到 ADR-005 §5 的自檢門檻）

## 結論

1. **自檢門檻達不到**：1080p、約 400 字合成畫面的整頁處理 p95，在機器未降頻時約 2.0 s（N=6），降頻時 4–6.6 s；門檻是 p95 < 1000 ms。依 ADR-005 §5，這台機器會在 S2 被擋下。只用 eng 也要約 1.0 s，所以單靠調整參數無法過門檻，需要換 OCR 引擎（ADR-005 (d)，已交給 AI 科學家）。
2. **(b′) 增量 OCR 對靜態畫面有效**：只有小區域變動時（例如時鐘），capture→release p50 約 0.1–0.25 s，p95 約 0.25–0.4 s。
3. **捲動與場景切換無法在期限內處理**：每幀都要整頁重跑，幾乎每幀都超過 1500 ms 被拒絕。捲動 30 秒內放行 0–1 幀。依 ADR-005 §6，這需要回到 ADR 層級決定：縮小網頁版支援的場景，或換引擎。
4. **沒有漏遮**：五個情境的管理者端紅色像素檢查，在 v0.7（word 合併）之後全部為 0。見下方「漏遮檢查」，以及修正前發現的框偏移問題（ADR-010）。

## 測試環境

- Apple M5：4 顆效能核心、6 顆節能核心，`navigator.hardwareConcurrency` = 10。Chrome 159.0.8154.58 headless，macOS。
- 正式建置加上量測探針：`VITE_PERF_PROBE=1`，只記錄延遲數字與拒絕原因，不含畫面內容。量測時用 `VITE_PERF_SKIP_GATE=1` 略過自檢門檻，才能進入分享量測；正式建置沒有這兩個開關。deadline 1500 ms、連續拒絕門檻 30 都是正式值。
- 本機信令（wrangler dev）與正式 CSP。受測端與管理者端在同一台機器上，WebRTC 走 loopback。
- OCR：tesseract.js 7、chi_tra+eng best_int、LSTM、自架。分析影格 1920×1080（dpr 1，s = 1）。
- 並行帶狀 OCR（a）：N = min(hardwareConcurrency − 1, 6) = 6。帶狀切點依每列墨水量平衡並吸附到空白列；重疊量為量到的最大行高 + 8 px（24–72 px）。先以 word 為單位做核心區去重，再依行合併（contracts v0.7）。
- 增量 OCR（b′）：64 px tile 逐位元組比對（privacy-core `compareTiles`）。非 IDENTICAL 的 tile 向外擴一個 tile，合併後再擴大到涵蓋所有相交的舊框，左右吸附到寬度 ≥ 最大行高 + 2 的空白欄。超過 50% 的 tile 變動就視為場景切換，整頁重跑。每一幀都對「沿用框 ＋ 新框」做完整的 classify 與 planMasks。
- 量測工具：合成假畫面（白底、16 px 字、訂單、設定、Search 之類的字詞），畫在 canvas 上，以 `captureStream(10)` 取代 getDisplayMedia。右下角有每 200 ms 變動一次的 12 px 數字，模擬時鐘。工具放在前端工程師的 scratchpad，未進 repo；需要的話可以整理後放進 tests/。

## 情境結果（capture→release，單位 ms，量測 30 秒）

延遲是從擷取影格到該幀放行，包含縮放、tile 比對、OCR、classify、planMasks、遮蔽與驗證。被拒絕的影格不列入 p50、p95、max，另外計數。

### 第一輪（機器已因前面的量測降頻，自檢 p95 約 4.9–7.6 s）

| 情境 | 說明 | 放行數 | p50 | p95 | max | 拒絕 | 結束畫面 |
|---|---|---|---|---|---|---|---|
| 稀疏 | 約 20 字＋時鐘 | 279 | 102 | 233 | 943 | 0 | sharing |
| 400 字 | 靜態＋時鐘 | 125 | 252 | 338 | 624 | 1 | sharing |
| 1467 字 | 靜態密集＋時鐘 | 5 | 491 | 1396 | 1396 | 20 | sharing |
| 場景切換 | 400 字，每 3 秒換整頁 | 35 | 207 | 304 | 315 | 7 | sharing |
| 捲動 | 1400 字，每 200 ms 捲 13 px | 1 | 299 | 299 | 299 | 18 | sharing |

### 第二輪（加上 v0.7 word 合併；自檢 p95 約 5.9–6.7 s，仍在降頻）

| 情境 | 放行數 | p50 | p95 | max | 拒絕 | 結束畫面 |
|---|---|---|---|---|---|---|
| 稀疏 | 284 | 97 | 253 | 1056 | 0 | sharing |
| 400 字 | 122 | 253 | 387 | 522 | 1 | sharing |
| 1467 字 | 6 | 1295 | 1395 | 1395 | 35 | sharing |
| 場景切換 | 39 | 170 | 244 | 248 | 7 | sharing |
| 捲動 | 0 | — | — | — | 16 | preparing（一幀都沒放行） |

### 機器未降頻時（同一套實作，b′ 之前的 word 層級）

- 400 字靜態＋時鐘：p50 68 ms、p95 90 ms、max 103 ms。第一幀整頁處理逾期被拒絕，之後全部走增量。
- 自檢整頁 400 字，依 N（OCR worker 數）的每次時間：
  N=1 約 3.4 s、N=2 約 2.9 s、N=3 約 2.3 s、N=4 約 2.2 s、N=6 約 2.0 s、N=8 約 2.3 s。
  N > 4 幾乎沒有加速，因為只有 4 顆效能核心。
- 只用 eng 約 1.0–1.4 s；只用 chi_tra 約 1.5–1.8 s；chi_tra+eng 約 2.0 s。
- 1080p 密集 1467 字整頁約 4–11 s，依降頻程度而定；單 worker 約 10.8 s。

### 解讀

- 稀疏和靜態畫面靠 b′ 可以符合 1500 ms deadline。
- 每幀的第一張，以及每次場景切換，都要整頁 OCR，400 字約 2–6 s，一定逾期被拒絕。影格不放行，管理者端停在上一張已遮蔽的畫面，畫面上方的狀態顯示延遲。場景切換情境裡，每次換頁約有 1–2 幀被拒絕，之後恢復。
- 1467 字靜態畫面：時鐘所在的區域經過「吸附到空白欄」之後，常常擴大到整行寬，涵蓋密集文字，增量 OCR 也要 1.3–4.6 s。這種畫面形同只能偶爾放行。
- 捲動時每幀超過一半的 tile 都變動，所以每幀都整頁重跑，沒有一幀能在期限內完成。
- 分析卡住時的快速終止（ADR-010 §6）：E2E 實測讓 worker 不回應後 2.6 s 終止分享（deadline 1.5 s ＋ 30 個 30 Hz 時槽）。受測者端進入 S7「遮蔽處理逾時」，管理者端 video 已移除。單元測試：apps/web/test/stall-guard.test.ts。

## 漏遮檢查（紅色像素）

量測工具把假手機號碼畫成純紅色，包括畫面頂端的固定號碼，以及內容中每 4 行一個、會隨捲動或換頁移動的號碼。管理者端每 150 ms 取一張收到的畫面，計算紅色像素（r > 150、g < 90、b < 90）。

- v0.7 之前：1467 字、16 px 的畫面上，部分號碼第一個「0」左側有 2–3 px 寬、約 10 px 高的殘留，每幀最多 48 px。原因是 tesseract 的 word 框比實際字形晚了約 8 px 開始，而 pad 只有 1 pt。單 worker 整頁的舊路徑也有同樣問題。ADR-010 決定由 privacy-core 實作 refineToInk 處理，前端之後接上。
- v0.7 之後（word 合併，span 尚未接 refineToInk，所以遮整個合併框）：五個情境全部是 0 個紅色像素。

## 第三輪：ADR-011 捲動位移沿用 + v0.8 luma（refineToInk）+ StallGuard

同一台 M5，仍有降頻（整頁 400 字約 4–7 s）。

### ⚠ 正式設定下：除了稀疏畫面，分享一開始就終止

StallGuard（ADR-010 §6，已核准）的語意是：分析中的影格逾期後，每個 30 Hz 時槽都記為拒絕，30 個時槽後終止。第一幀一定要整頁 OCR，換頁時也要。只要整頁 OCR 超過約 2.5 s（deadline 1.5 s + 30 個時槽），分享就會在**開始時**終止。tesseract 在 400 字以上的畫面一定會超過。

| 情境 | 放行數 | p50 | p95 | max | 拒絕 | 結束畫面 | 紅色外露 |
|---|---|---|---|---|---|---|---|
| 稀疏 | 346 | 84 | 135 | 760 | 0 | sharing | 0／201 幀 |
| 400 字 | 0 | — | — | — | 30 | **terminated** | —（沒有影格） |
| 1467 字 | 0 | — | — | — | 30 | **terminated** | — |
| 場景切換 | 0 | — | — | — | 30 | **terminated** | — |
| 捲動 | 0 | — | — | — | 30 | **terminated**（同日較早一輪；本輪量測工具在終止前就中斷，沒有數字） | — |

第一輪、第二輪的 400 字、1467 字和場景切換都還能放行，是因為當時還沒有 StallGuard：逾期的那一幀只被拒絕一次，之後的增量幀照常放行。這是已核准語意的直接結果，不是回歸錯誤；是否調整（例如啟動與場景切換的寬限）需要 PM 決定。

### 放寬 deadline（量測專用 VITE_PERF_DEADLINE_MS=60000）：檢查外露與位移沿用的效果

| 情境 | 放行數（40 s） | p50 | p95 | max | 紅色外露 |
|---|---|---|---|---|---|
| 1467 字 | 27 | 1724 | 2052 | 4548 | **0**／266 幀 |
| 場景切換 | 199 | 55 | 2222 | 2535 | **0**／266 幀 |
| 捲動 | 14 | 3507 | 3876 | 3876 | **0**／266 幀 |

- **span 只遮值已恢復**：worker 傳 `{ luma }`（BT.601）給 planMasks，由 refineToInk 校正到真實字形。單元測試確認遮罩從值的字形開始，不含標籤。在這個條件下，紅色像素外露在所有情境都是 0，包括 v0.7 之前會漏出「0」左側殘留的 1467 字畫面。
- **捲動位移沿用**：前一次放寬量測中，29 幀有 22 幀走位移路徑，重跑 OCR 的面積降到 31–90%（原本是 100%），但沒有一幀低於 1500 ms（位移路徑 p50 約 5.0 s）。原因是 OCR 太慢：兩次分析之間累積了約 5 秒的捲動（約 325 px），新露出的帶狀很大，導致下一次分析更慢，形成惡性循環。位移沿用要等引擎變快才有實際效益。
- 目前只處理垂直位移；水平捲動退回 tile 增量或整頁（保守）。

## 待辦

- 換 OCR 引擎（ADR-005 (d)），之後重新量測本文件全部情境。
- 依量測結果，在 ADR 層級決定捲動與場景切換的處理方式（ADR-005 §6）。
- ~~接上 refineToInk~~：已完成，外露為 0（見第三輪）。
- PM 決定：StallGuard 是否給啟動和場景切換的整頁分析寬限（目前除了稀疏畫面都會在開始時終止）。
- 在其他機器上量測（Windows 筆電、Intel 或 AMD、整合顯示卡）。本文件只有一台 Apple M5 的資料。

## 第四輪：PP-OCRv5 mobile（WebGPU，ADR-013）——進行中（2026-12-14）

環境：Apple M5，Chrome headless（啟用 WebGPU），1920×1080 合成畫面。量測建置（VITE_PERF_PROBE=1、略過 S2 門檻）。

| 項目 | 結果 |
|---|---|
| 權重 | 建置時從官方 HF 固定 commit 下載，逐檔驗證位元組數與 SHA-256；字典 18383 項（FAILSAFE 讀取）。不提交 |
| onnxruntime-web | 1.31.1，JSPI 版本（wasm 17.1 MiB）。asyncify 和 jsep 版本是 27.4 和 28.2 MiB，超過 Cloudflare 單檔 25 MiB 上限，不能用。建置後會檢查 dist 內每個檔案都 ≤ 25 MiB |
| S2 暖機（det 1920×1080，加上 rec 6 個寬度分桶 × 批次 {4, 16}） | 約 0.8–0.9 s |
| S2 自檢 p95（400 字，不沿用快取） | **1.41 s，沒有達到 < 1.0 s 的門檻**（見下方瓶頸） |
| 400 字分享（沿用 rec 快取） | p50 147 ms、p95 194 ms、max 1245 ms（第一幀）；放行 9.1 幀/s；**紅色像素外露 0／66** |
| 讀不出字而整框遮蔽（REC_UNREADABLE） | 自檢畫面每幀 2 框 |

### 修過的問題
1. **外露**：det 會把整行連成一個框，最寬約 1758 px。rec 原本把寬度夾到 1280，等於水平壓縮，壓縮後的字讀不出來，行內的假手機號碼因此沒被判成個資，每幀都外露。改成：超過最大分桶（640）的框，在字間空白切段；沒有空白時就重疊切段，絕不壓縮。修正後外露 0。
2. **讀不出字一律遮蔽**（PM，架構 §1）：rec 得到空字串或信心 < 0.6 的 det 框，以 unknown_sensitive 遮整框，理由碼 `UNKNOWN_REC_UNREADABLE`，並累計在 PipelineStats.unreadableBoxes。

### 尚未解決的瓶頸（下一步）
- 自檢分段平均：det 前處理 8 ms、det 執行 86 ms、det 後處理 9 ms、rec 前處理 23 ms、**rec 模型 59 ms、argmax 加讀回 1170 ms**（10 批）。
- 已嘗試把 ArgMax／ReduceMax 改成另一個 GPU session 來算，但時間沒有下降。推測 GPU 張量在兩個 session 之間仍經過 CPU，或 ArgMax 退回 CPU 執行。
- 下一步：在建置時把 ArgMax／ReduceMax 直接接到 rec 圖的輸出（從驗證過的原檔衍生），只讀回 [N, T]；再確認 WebGPU EP 是否支援 ArgMax。
- tesseract 的程式碼（ocr.ts、bands.ts、shift.ts、words.ts 與相依套件）worker 已經不再使用。依 ADR-013 §5，會在新引擎通過驗收後刪除。資產已經不再複製到 dist。

### 第四輪後續（2026-12-14 晚）
- PM 以 (a) 原樣部署測試站（不放寬 S2 門檻），已提交為 PR #3。
- S2 無 GPU 的 alert 改成 data-tone="warning"（設計師：環境限制不用 danger），並保留 role="alert"。這是部署後的改動，尚未進 PR。
- 明天：把 ArgMax／ReduceMax 接進 rec 圖（建置時從驗證過的原檔衍生），讓自檢 p95 < 1.0 s。核心工程師負責把 UNKNOWN_REC_UNREADABLE 加進 REASON_CODES。

### 中斷前存檔（2026-12-14，使用者重開 Cursor）
- 目前沒有執行中的指令或瀏覽器測試；檔案都已寫入。
- 已驗證：apps/web/src/sender/main.ts 我最後的修改只有 S2 無 GPU alert 改成 data-tone="warning"。改完已跑 typecheck、web 108 個測試，以及正式建置（含 25 MiB 檢查），全部通過。如果 main.ts 之後還有其他人的修改，那些我沒有驗證。
- 下一步：ArgMax／ReduceMax 接進 rec 圖，讓自檢 p95 < 1.0 s（見第四輪「尚未解決的瓶頸」）。完成後重跑五個情境加捲動的 E2E，並記錄外露與暖機時間；驗收通過後刪除 tesseract 程式碼與相依套件（ADR-013 §5）。
- E2E 腳本在前端工程師的 scratchpad（不在 repo），重開機可能被清掉。量測方法以本文件為準。

## 第五輪：ArgMax 接進 rec 圖＋跨分桶打包（2026-12-14 上午）

量測條件：M5，Chrome headless（WebGPU）。**11:06–11:09 量測期間沒有其他 GPU 負載**：AI 科學家已停止 MPS 訓練，並以 pgrep 確認。10:58–11:05 之間的數字因為和前導訓練重疊，已經作廢。

### 改動
- 建置時把 ArgMax／ReduceMax 接到 rec 圖的輸出（scripts/fuse-argmax.mjs，從通過 SHA-256 驗證的原檔衍生）。在 Node 上與原模型比對：argmax 0 個不一致，max 機率誤差為 0。
- 結論：讀回不是瓶頸。之前的「rec 模型 59 ms」只是 run() 提早返回，真正的成本在 GPU 計算。單獨量測的模型：每次呼叫約 12 ms，加上每個（批次 × 寬）格約 0.0159 ms（[16,640] 175 ms，[16,96] 36 ms，[4,96] 19 ms）。只有形狀運算（Slice、Gather）退回 CPU。
- rec 改成由寬到窄、跨分桶打包，每批 16 個。呼叫從 10 次降到 7 次。
- `UNKNOWN_REC_UNREADABLE` 改用 privacy-core 的 REASON_CODES。

### 結果（同一台機器，依序執行；自檢以每輪第一次為準，連續啟動多個瀏覽器時會逐漸變慢）
| 情境 | 分享 p50 / p95 / max (ms) | 外露 | 結束狀態 |
|---|---|---|---|
| 400 字 | 151 / 191 / 1200（第一幀） | 0/133 | 分享中 |
| 稀疏 | 18 / 132 / 318 | 0/133 | 分享中 |
| 1467 字 | 249 / 283 / 293 | 0/133 | 分享中 |
| 場景切換 | 226 / 1371 / 1446 | 0/133 | 分享中（15 次逾時拒絕） |
| 捲動 | 1175 / 1498 / 1498 | 0/39 | **終止（連續逾時）** |

- 自檢 p95：預設自檢畫面 **1215 ms**（從 1.44 s 降下來），暖機約 0.9 s。
- **密度發現**：預設自檢畫面是「400 個詞」，實際辨識出 **1483 個字**，相當於 1467 字的情境。ADR-005 §5 寫的是「約 400 字」，ADR-013 參考實測也是 416 字。在約 400 字（實際辨識 426 字、30 框）的畫面上，**自檢 p95 是 503 ms**。這個定義要由 PM 裁定，我沒有改門檻，也沒有改自檢畫面。
- 捲動失敗的原因：每次捲動後，det 框相對字形會有 ±1 px 的差異，裁切圖因此不會逐位元組相同，rec 快取全部失效，等於每幀都整頁辨識。下一步：用框內的墨水緊框當作快取鍵。

### 第五輪後續（11:11）：PM 裁定與捲動修正（待量測）
- PM 裁定（ADR-005 補充 A）：自檢「約 400 字」是指 OCR 實際辨識的非空白字元，容許 380–440；門檻 p95 < 1000 ms。密集畫面（約 1500 字元）為必報指標，p95 < 1500 ms，而且分享不能中斷。
- 已改：selftest-screen.ts 改為依字元數填字（目標 410，不超過），並加了測試（test/selftest-screen.test.ts）確認落在 380–440。量測建置可以用 VITE_PERF_SELFTEST_CHARS=1500 量密集畫面。
- 已改：rec 快取鍵改用框內的墨水緊框（與背景差 ≥ 12 就算墨水，淡灰字也算），不受 det 框 ±1 px 抖動影響，並加了測試。
- web 115/115 通過，typecheck 通過。**以上兩項還沒有 E2E 量測**：正在等 AI 科學家暫停訓練（11:11 時 train_page.py 還在跑）。

### 第五輪後續（11:12，量到一半時 Cursor 重開，中斷）
GPU 無其他負載（train_page.py 已結束，pgrep 確認）。已量到的部分：
| 項目 | 結果 |
|---|---|
| 自檢（新畫面：畫上 407 字元，實際辨識 392 字元） | p95 **817 ms**（各次 607/709/817/634/572），**小於 1000 ms，通過**；讀不出字的框 0 個 |
| 第二次自檢（同一畫面，緊接著跑） | p95 534 ms |
| 400 字分享 | p50 172、p95 263、max 1384 (ms)，外露 0/133，持續分享 |
| 捲動（套用墨水緊框快取鍵之後） | **持續分享**（之前會終止）；外露 0/133；放行 17 幀，p50 1295、p95 1493 (ms)，5 次逾時拒絕 |
- 還沒量：場景切換、稀疏、1467 字分享、密集自檢（約 1500 字元）。量之前要先等核心工程師的螢幕擷取基準跑完（他 11:24 詢問 GPU 使用狀況）。
- 捲動的延遲很接近 1500 ms 的 deadline，餘裕很小，報告時要特別標出。

### 第五輪結果（11:28–11:31，完整、乾淨）
量測條件：M5，Chrome headless（WebGPU）。量測期間沒有其他 GPU 負載：核心工程師的擷取基準 11:27 跑完，AI 科學家的 MPS 訓練已暫停，pgrep 確認。

**自檢（ADR-005 補充 A）**
| 畫面 | 畫上／實際辨識字元 | p95 | 門檻 | 結果 |
|---|---|---|---|---|
| 正式自檢（約 400 字元） | 407／392 | **542 ms**（同一輪其他次：508、532、505） | < 1000 ms | 通過 |
| 密集（約 1500 字元，必報指標） | 1498／1442 | **1233 ms** | < 1500 ms | 通過（讀不出字的框 2 個，已整框遮蔽） |
暖機（S2，det＋6 個分桶 × 批次 {4, 16}）：0.92–0.97 s。

**分享（capture→release，ms）**
| 情境 | p50 | p95 | max | 外露（紅色像素幀/取樣幀） | 結束狀態 |
|---|---|---|---|---|---|
| 稀疏 | 17 | 131 | 307 | 0/133 | 分享中 |
| 400 字 | 152 | 190 | 1264（第一幀） | 0/133 | 分享中 |
| 1467 字 | 193 | 199 | 204 | 0/133 | 分享中（1 次逾時拒絕） |
| 場景切換 | 39 | 1165 | 1285 | 0/133 | 分享中 |
| 捲動 | 1055 | 1240 | 1317 | 0/133 | **分享中**（第四輪會終止；改用墨水緊框快取鍵後通過） |

- 注意：捲動的 p95 是 1240 ms，距離 1500 ms 的 deadline 餘裕不大；放行約 1 幀/秒。如果之後要提升，方向是 det 的局部 tile（ADR-005 b′，tile 尺寸要固定）。
- 正式建置：沒有探針程式；dist 內每個檔案都 ≤ 25 MiB。pnpm -r test：signaling 24、egress 116、privacy-core 228、web 115。
- tesseract 路徑還沒刪，等 PM 指示（ADR-013 §5）。

## 已知風險：捲動情境的 deadline 餘裕（PM 裁定，這次不擋發布）

- 現況（第五輪，M5、WebGPU）：捲動時 capture→release p95 是 **1240 ms**、max 1317 ms，release gate 的 deadline 是 1500 ms，**餘裕約 260 ms**；放行約 1 幀/秒。比 M5 慢的機器，很可能在捲動時因連續逾時而終止。後果是多遮（不放行），不是外露。
- 原因：每次捲動都要對整頁跑 det（約 90 ms）。rec 快取以墨水緊框為鍵，未變的行可以沿用，但新捲進畫面的行，以及背景有變化的框都要重跑；另外每幀固定還有 classify、planMasks 與遮罩驗證。
- 下一步的改善方向（依預期效益排序）：
  1. **det 局部 tile**（ADR-005 b′）：只對變動區域跑 det。tile 要用固定尺寸，例如 640×320 加上重疊，避免新形狀觸發 shader 重編。捲動時大部分 tile 只是位移，可以配合位移估計沿用 det 結果。
  2. **rec 快取保留兩幀以上**（小型 LRU）：場景來回切換或捲回原位時可以命中。
  3. **det 與 rec 管線化**：下一幀的 det 和這一幀的 rec 在 GPU 上重疊執行。要注意 StallGuard 的語意，以及每幀都必須完整判斷。
  4. 在其他機器上量測（Windows、Intel 或 AMD 內顯），確認餘裕夠不夠。目前只有 M5 的資料（ADR-013 §4）。

- **rec 時間預算的限制（ADR-005 補充 B，2026-12-14 晚）**：
  - 預算只在每一批 rec **開始前**檢查；已送出的 GPU 呼叫無法中斷。比 M5 慢很多的機器上，單一批（最大 16 × 640）就可能超過 1500 − 1100 = 400 ms 的餘裕，那一幀仍會被 deadline 拒絕；連續發生 30 個時槽仍會終止分享（fail-closed，不會外露）。
  - 每批耗時的估計用的是 M5 實測的成本常數（1.5 ×（12 ms + 0.0159 ms／(批次 × 寬度)））。慢機器上這個估計會偏樂觀，該停的批次可能還是送出去。要在其他機器（Windows、Intel／AMD 內顯）量測後，改成依暖機時的實測值校準。
- **密集自檢的量測條件（ADR-005 補充 C）**：阻擋條件改成冷機量測（閒置 ≥ 5 分鐘、沒有其他 GPU 負載，連跑 3 次）。持續負載下的數字照常回報，但只作參考（本輪：1458–1926 ms；新舊版本交替量測沒有差別）。det 局部 tile 排進下一輪。

## tesseract 路徑移除（ADR-013 §5，2026-12-14）
- 已刪除：apps/web 的 ocr.ts、bands.ts、shift.ts、words.ts 及其測試（bands、shift、words）、scripts/copy-ocr-assets.mjs、CONFIG.ocrLangs，以及 tesseract.js、tesseract.js-core、@tesseract.js-data/* 相依；pnpm-workspace.yaml 的 allowBuilds 裡 tesseract.js 那一行；lockfile 已更新。
- 刪除前以 import 圖確認：PP-OCR 執行路徑（analysis.worker、ppocr、rec-cache、pipeline、main）沒有匯入上述任何模組。捲動沿用改由 rec-cache 的墨水緊框鍵負責，不再用 shift.ts。words.test.ts 中仍適用的 toLuma、classify dpiScale 與 worker 上下文測試，已搬到 test/worker-context.test.ts。
- CSP／COEP：沒有只為 tesseract 開的項目（'wasm-unsafe-eval'、worker-src 'self' 也是 onnxruntime-web 需要的），所以不變。
- 文件：threat-model、contracts、ADR-005、ADR-010、ADR-011 裡提到 tesseract 的句子都標上〔tesseract 路徑已移除（ADR-013 §5）〕，原文保留。本文件前幾輪的 tesseract 量測是歷史紀錄，維持原樣。
- privacy-egress 的 W7 規則與 fixture 仍會檢查 tesseract.js 的 createWorker：它只做靜態解析、不載入套件，所以照常通過。要不要改成檢查 onnxruntime-web 的 wasmPaths，由 egress 擁有者決定。

## S2 引擎啟動競態修正（QA 發現，2026-12-14）
- 問題：createPpOcr 用 Promise.all 同時建立 det 和 rec 兩個 WebGPU session，onnxruntime-web 1.31.1 會丟出「another WebGPU EP inference session is being created」，而錯誤又被轉成 gpu_init_failed 吞掉。vite preview 剛好因為時序錯開而通過，靜態伺服器和 Pages 都會失敗。部署中的 staging（HEAD）也受影響，要重新部署才會修好。
- 修正：改成依序建立 session（先 det、再 rec，dict.json 平行下載）；加上單元測試 test/ppocr-sessions.test.ts 鎖住；啟動失敗時把診斷代碼記在 S2 檢查項目的 data-diag（init-diag.ts，不含畫面內容；原始訊息只在量測建置印出）。
- 驗證（正式建置）：python http.server 和 wrangler dev -c deploy/staging/wrangler.jsonc 各跑 S2 3 次，compute／model／perf 全部通過，沒有跨來源請求；藏起 rec.onnx 時顯示 MODEL_FETCH_FAILED。

## 捲動外露修正（QA 發現的隱私阻擋，2026-12-14 下午）
QA 用嚴格捲動重現外露（門檻 ≥ 1 px；10 fps、每 100 ms 移 6.5 px、5 種手機寫法、行首／行中／行尾）：24/95 幀、32/100 幀。第五輪「0/133」不成立，因為當時 harness 只用連字號格式、只放行中、門檻是 > 20 px。

**根因（依序找到三個）**
1. **rec 切段後各自分類**：splitLongBox 為了讓 rec 不壓縮，會把整行 det 框切在字間空白；帶空白的號碼（「+886 943｜421 949」）被切開後各段單獨 classify，都認不出來。不是舊幀座標：量測建置以 frameId 配對放行影格與遮罩，確認外露幀的框和遮罩都來自同一幀；HEAD 的 worker 也不使用 shift.ts。
2. **號碼被 det 拆成兩框**（PM 補充 5，單元測試發現）：核心 classify 只看單一框，「手機 0912」｜「345 678」的後段沒有候選。
3. **policy（屬 AI 科學家範圍，已由他修正）**：PP-OCR 漏讀標籤後的空白 → 「Tel0947569261」被判成 ACCOUNT_PATTERN，又因上一行有非敏感編號標籤（Invoice、代號）被 keep。

**修正（apps/web）**
- ppocr.ts：splitLongBox 回傳 `{ segs, joins }`，段落相接、不重疊；沒有字間空白時切在 1 px 背景欄（INK_DELTA）；連背景欄都沒有就回傳 null → 整框以 unknown_sensitive 遮蔽。移除重疊硬切。
- segments.ts（新）：同一 det 框的段落辨識後合併回一個 TextBox；CharBox 以「段」為單位（不做逐字粗框，避免 span 切點落進號碼）；任一段讀不出字 → 整框遮蔽。
- lines.ts（新）：同一行相鄰的 det 框串成行片段，以「空白」和「無空白」兩種串法分類、取聯集，span 投影回每個 det 框；讀不出字的框左右緊貼的數字串一併遮蔽。
- 量測建置：放行後立刻檢查輸出畫布的紅色像素，與同一幀的框／遮罩一起記錄（`__anonRed`）；fatal 原因記在 `__anonFatal`。正式建置不含。
- 測試：test/segments.test.ts（5 種格式 × 行首／行中／行尾，掃過框高與前綴；det 從每個字距拆開號碼；斷言號碼每個字形都被遮罩覆蓋）。突變檢查：拿掉合併、行片段或鄰接規則，對應測試都會失敗。web 共 110 項。
- 效能（228 框的密集頁）：classify 28 ms、行片段 8 ms、鄰接 0.1 ms、planMasks 35 ms；rec 批次數不變。

**驗收（正式建置＋staging 設定，同源信令，127.0.0.1:4197；QA 的 tests/privacy-egress/e2e/strict-e2e.mjs，viewer 端逐幀 ≥ 1 px）**
| 情境 | run 1 | run 2 | run 3 | 結束 |
|---|---|---|---|---|
| split（30 秒） | 0/427 | 0/444 | 0/387 | 都在分享中 |
| scroll（60 秒） | 0/71 | 0/212 | 0/167 | **run 1、3 terminated（timeout）** |
同一份程式碼的量測建置：自檢 400 字 p95 546 ms；密集 1498 字 p95 1206／1346 ms；分享 p95：稀疏 258、400 字 146、1467 字 191、場景 1205、捲動 1362／1187；外露 0/200 幀（門檻 ≥ 1 px）。量測時沒有其他 GPU 負載（AI 科學家確認沒有訓練，ps 也確認）。

**嚴格捲動中途終止 → 以 rec 時間預算解決（ADR-005 補充 B）**
- 原因：終止前是一連串 incremental 幀，下一張有變化的幀做整頁分析，2.5 s 內沒回來 → StallGuard 在 1.5 s 開始拒絕，再過 30 個時槽終止（fatal = timeout）。有完成的整頁分析 p95 530–840 ms、最大 1.55–1.67 s，所以是少數 rec 離群值。classify、行片段、policy 與 planMasks 合計約 70 ms，不是原因。

## rec 時間預算與兩代 RecCache（ADR-005 補充 B，2026-12-14 晚）
**實作（apps/web）**
- `CONFIG.recBudgetMs = 1100`（從擷取時間起算；留給 classify／planMasks／驗證／放行的餘裕 = 1500 − 1100 = 400 ms）。主執行緒送出影格時附上剩餘毫秒數 `budgetMs`，worker 以收到的時間起算（兩個執行緒的時鐘不必對齊）。量測建置可用 `VITE_PERF_REC_BUDGET_MS` 覆寫。
- `runRec(..., deadline)`：每一批開始前，若「現在 + 估計耗時」超過 deadline 就不送（估計 = 1.5 ×（12 ms + 0.0159 ms／(批次 × 寬度)），M5 實測的成本模型），該批的段落回傳 null；較窄的批次若放得下仍會送。v8.1（PM 2026-12-16）：大批（16 段）放不下時，改切成 4 段的小批，每一小批用自己最寬段落的分桶、各自檢查預算，放得下的就送；形狀仍在 S2 暖機過的範圍內。已開始的 GPU 呼叫無法中斷。
- 任一段為 null → 所屬 det 框以 `unknown_sensitive` 整框遮蔽（與讀不出字同一路徑），這一幀照常放行。
- 整幀未變時沿用上一幀結果的捷徑，只在上一次分析**完整**（沒有預算遮蔽）時才走；否則接著辨識剩下的框，才會收斂。
- RecCache 保留兩代（本幀與前一幀），只存 `{ text, confidence }`；null 不進快取。框座標一律用當前幀的 det。
- 協定：sanitized 訊息新增 `budgetMaskedBoxes`、`boxes`。自檢不設預算。
- 測試：test/rec-budget.test.ts（以假時鐘模擬每次 rec 400 ms：預算 500 ms 只送第一批，其餘 24 框為 null，全部整框遮蔽且 planMasks 不丟錯；deadline 已過 → 全部遮蔽、不呼叫 rec；兩代快取 A,B,A 命中、A,B,C,A 不命中；null 不快取；命中結果只有文字、rect 來自當前 det）。突變檢查：拿掉預算判斷或第二代，對應測試都會失敗。web 共 114 項。

**驗收（正式建置＋staging 設定，同源信令，127.0.0.1:4197；QA 正式 harness，viewer 端逐幀 ≥ 1 px）**
| 情境 | run 1 | run 2 | run 3 | 結束 |
|---|---|---|---|---|
| split（30 秒） | 0/368 | 0/434 | 0/411 | 都在分享中 |
| scroll（60 秒） | 0/219 | 0/199 | 0/212 | **都在分享中** |
harness 結論：「OK (0 leaked PII pixels, no cross-origin requests, sharing lasted every run)」。

**量測建置（同一份程式碼；本機沒有其他 GPU 負載，AI 科學家確認沒有訓練）**
| 情境 | 分享 p50／p95／max（ms） | 拒絕 | 外露（≥ 1 px） | 預算遮蔽：有遮蔽的幀數／比例 p50／p95／max |
|---|---|---|---|---|
| 稀疏 | 18／134／306 | 0 | 0/200 | 0／0／0／0 |
| 400 字 | 30／210／1018 | 0 | 0/200 | 1／0／0／0.72 |
| 1467 字 | 243／437／1166 | 0 | 0/200 | 2／0／0／0.88 |
| 場景切換 | 181／993／1059 | 0 | 0/200 | 11／0／0.667／0.72 |
| 捲動（前端版） | 867／1109／1118 | 0 | 0/200 | 4／0／0.759／0.83 |
| 嚴格捲動 ×3（QA 畫面，60 秒） | 18–20／563–664／1095–1131 | **0**（之前每分鐘 87–103 次 DEADLINE） | 0/457、0/413、0/415 | 9–11 幀（約 2%）／0／0／0.85–0.93 |
| 捲 4 秒停 4 秒 ×2 | 21–30／320–480／1115–1153 | 0 | 0/1026、0/712 | 8／0／0／0.83–0.95 |
- **收斂**：畫面停下後，第 0–2 個放行幀起就不再有預算遮蔽（16 次停頓：0 幀 10 次、1 幀 2 次、2 幀 4 次）。
- 預算遮蔽只出現在畫面大幅變動的那一兩幀（捲動開始、換頁），比例最高約 0.9（幾乎整頁多遮一幀）；之後由 RecCache 接手。
- 自檢約 400 字：p95 595、598、780、722、666 ms（連續 5 輪，都 < 1000）。
- **密集自檢（約 1500 字）p95 會隨連續 GPU 負載漂移**：剛開始 1206／1346 ms；連續量測一小時後 1926／1738／1458 ms。為了確認不是這次的改動造成，我把第五輪（11:10，改動前）的密集建置與目前版本交替跑（新、舊、新、舊、新、舊）：rec 批次數都是 7，recModel 1100／1106、1170／1212、1371／1292 ms，p95 1398／1384、1521／1641、2226／1560 ms。新舊沒有差別，兩者都隨時間變慢；classify 加 policy 加 planMasks 合計約 50 ms。結論：不是回歸，但機器持續負載時，密集指標貼著 1500 ms 的門檻。pmset 沒有記錄到 thermal 事件。

**已知限制**
- 預算只在每一批開始前檢查，單一 GPU 呼叫無法中斷；比 M5 慢很多的機器，一批（最大 16 × 640）可能就超過 400 ms 的餘裕。成本估計使用 M5 的常數，在慢機器上會偏樂觀。
- 預算遮蔽讓「讀不出字」的計數（unreadableBoxes）也包含預算遮蔽的框；UI 沒有使用這個值。

## 後續事項
- **S2 顯示診斷代碼給使用者**（PM：這一輪不做，避免 QA 驗的不是最終程式碼）：下一輪由設計師提供 `sender.selfcheck.diag` 文案 key（例如「診斷代碼：{code}」），再接到 S2 失敗畫面。目前代碼只記在 `[data-check] data-diag` 屬性上。
- 捲動的 deadline 餘裕：見「已知風險」；嚴格捲動中途終止已由 rec 時間預算解決（見上）。密集自檢在持續負載下貼著門檻，見上。
- privacy-egress 的 W7 規則已由 QA 擴充，會檢查 onnxruntime-web 的 wasmPaths；apps/web 已明確設定，通過。

## 第八輪：語意模型整合（進行中，2026-12-16 起，分支 feat/round-8，不 commit）

依據：ADR-013 補充 C、D、E；semantic-model-evaluation.md §M.10；docs/architecture/semantic-over-768-boxes.md（PM 裁定採方案 B）。

**PM 裁定（12-16）**
- 門檻 0.9，寫在 manifest 裡。
- 特徵只能用瀏覽器算得出來的：fr = fontPx／中位 fontPx（'fr=glyph-v1'；網頁上等於框高比）。
- 前端額外的候選不算進 rule，但參與聯集。
- 超過 768 框時，依閱讀順序取前 768 框送進模型，其餘的框照 fail-closed 處理。截斷的幀記 MODEL_TRUNCATED_768，只在本機計數，不新增任何對外連線。
- 工作階段層級的失敗（載入失敗、版本不符、裝置遺失）擋下分享；單幀的失敗走 fail-closed。這兩種行為由 CONFIG.semanticSessionFailure 切換。
- fail-closed 在 boxRole 定案（ADR-015）之前一律全遮（KEEP_NONE）。
- segments.ts 的 fontPx 改成 det 框高 ÷ k，k 用合成頁在瀏覽器跑真的 PP-OCR 校準，在 v8 嚴格 E2E 一起驗證。

**進度**
- [x] 斷詞器 `src/sender/semantic/tokenizer.ts` 和測試（Python 向量比對要設定 SEMANTIC_TOKENIZER_DIR）。
- [x] 特徵編碼 `features.ts`、閱讀順序、視窗與合併 `plan.ts`，以及測試 `test/semantic-plan.test.ts`。
- [x] 載入、驗證和推論 `model.ts`：用核心的 verifyModelBinding 和 encodeReasonIds；故障注入只在量測建置有效。
- [x] 接進 worker（模型開啟時只跑一次 explain，規則候選用 candidatesFromDecisions 導出，和 classify 逐筆相同，有測試把關）、S2 的 semantic 列、pipeline 的 fatal 和探針欄位。
- [x] ADR-015 的恢復與升級：`semantic/health.ts`。N_recover = 3；T_escalate 是真正失敗的累計時間，到 30 s 就升級為 SEMANTIC_PERSISTENT_FAILURE；預算跳過時暫停計時。
- [x] 量測建置的故障注入：
  - VITE_PERF_MODEL_FAULT 用於工作階段層級的故障：mismatch、mismatch-failclosed、loadfail、devicelost；
  - VITE_PERF_MODEL_FAULT_PLAN 是時間窗，種類有 timeout、overrun、error、nan、skip、success；
    - timeout：推論在 T_model 之後 50 ms 才開始，所以在 T_model 之後、下一幀 deadline 之前結束（ADR-015 案例 1–5）；
    - overrun（12-16 新增）：推論先佔住 VITE_PERF_MODEL_OVERRUN_MS（預設 2 × deadline = 3000 ms）才開始。下一幀等它結束後超過 deadline，stall guard 終止，本機遙測記 SEMANTIC_INFERENCE_OVERRUN（探針是 `__anonTelemetry` 和 `__anonFatalDiag`）；
    - 這兩種都讓 m.inflight 真的一直被佔住；
  - 另外還有 VITE_PERF_MODEL_DELAY_MS 和 VITE_PERF_SEMANTIC_DEADLINE_MS。
  - 正式建置會移除這些程式碼（已檢查 dist）。
- [x] 建置腳本 `scripts/fetch-semantic-model.mjs`：用鎖檔、規則指紋和結構驗證，旗標關閉時清空 public/semantic，check-asset-sizes 也會檢查 dist。CI 用測試時產生的假 ONNX（`test/helpers/fake-semantic-model.ts`）。
- [ ] 鎖檔 `semantic-model.lock.json`：等 v8 的 digest 出來再寫；鎖檔測試在有鎖檔時才會執行。
- [x] segments.ts：fontPx = det 框高 ÷ WEB_FONT_K，k 初值是 1.5（DET_UNCLIP），待校準。
- [x] 斷詞器對 Python 向量（3,778 條）：0 條不同（12-16 11:32）。
- [x] 整頁張量 CPU 對照 `test/semantic-pages.test.ts`（設定 SEMANTIC_PAGES_DIR）：p1–p8 整數張量逐值相同，浮點相對誤差 ≤ 1e-6（12-16 11:32）。
- [x] 逐框 `<unk>` fail-closed（PM 12-16）：視窗內 reason 對到 `<unk>` 且規則沒遮的框一律遮，origin 是 `unk`，不算失敗幀；探針有 unkBoxes／unkMasked，量測建置可用 VITE_PERF_FORCE_UNK_REASONS 強制。
- [x] UNBOUND 量測建置（PM 核准）：VITE_PERF_SEMANTIC_UNBOUND=1 必須搭配 VITE_PERF_PROBE=1；check-dist-probe 擋正式建置；結果只當時間數字。
- [x] 第三方授權（PM 12-16）：`scripts/collect-licenses.mjs` 每次建置都附上 ORT（MIT）、Vite polyfill（MIT）、PP-OCR（Apache-2.0，修改過）的授權全文；語意模型在旗標開啟時附 Apache-2.0 和 NOTICE；`build` 和 `check:dist` 缺檔就失敗。清單在 docs/THIRD-PARTY-NOTICES.md。
- [x] 瀏覽器 WebGPU fp16 對照 p1–p8（12-16 11:35）：決策 2,102/2,103 一致，唯一翻轉在 p5，就在門檻上，方向是多遮；rule=0 的框最大差 0.011。p6 打亂：決策差 0，prob 最大差 0.0018（請 AI 科學家判斷是否接受）。
- [x] app 內 S2（UNBOUND 量測建置）修好 3 個 bug：UNBOUND 的 requiredReasons、自檢 deadline = Infinity 立刻逾時、逾時後推論和下一幀 OCR 在同一個 ORT wasm 重疊（memory access out of bounds）。現在 OCR 之前先 settleSemantic，`test/semantic-run.test.ts` 把關。
- [x] fail-closed 的可留清單：只有 boxRole = header（KEEP_HEADER，PM 12-16 更正，label 也要遮）。整幀失敗和視窗外（> 768）的框都適用（核心確認）；逐框 `<unk>` 不套用。
  - **整合相依**：KEEP_HEADER 和 test/semantic-plan.test.ts 用到 Decision.boxRole（privacy-core classify.ts，AI 科學家的 v8）。v8 要先整合，前端的這些改動才編譯得過。
- [x] 768 框格子自檢改成 24 × 32（QA 發現 32 欄時 det 把整列連成一條，只出 52 框）。實際框數待瀏覽器確認。
- [ ] **S2 速度門檻**：模型開啟後自檢 p95 是 1.2–1.6 s（旗標關閉是 0.72–0.74 s，同樣負載，load avg 約 20），OCR 本身也變慢約 50%。等 QA 在 CPU 安靜時正式量測。
- [ ] 校準 k（需要 GPU）。
- [x] 介面：S2 semantic 列、版本不一致擋下、UNBOUND_PROBE 明細。
- [ ] signaling 主持人工作階段契約：docs/architecture/host-session-contract.md v2，PM 12-16 核准（含 4411 分享到期、設計師文案）；實作排在模型之後。

### 第八輪 v8 阻擋項：rec 沒跑完的幀（2026-12-16 下午，前端）

數字出處：QA 報告 `docs/acceptance/web-round8-fail-closed-2026-12-16.md`（下面只列結論）。

- **起因（VIN）**：換頁後第一幀 rec 預算用完，由寬到窄的批次順序讓最短的框（欄頭「VIN」）最先被跳過；11 個值都讀對了，但沒有遮（0/11）。第二幀走快取才完整。
- **短框優先**（`ppocr.ts` planRecBatches）：rec 寬 ≤ `REC_SHORT_W`（4 × REC_H = 192）的段落先送，兩組各自由寬到窄、不混批；形狀仍全在暖機範圍內。mislabel 量到被預算跳過的框 ar 全部 ≥ 4.05，標籤和欄頭都有辨識到。
- **整幀 fail-closed**（`incomplete-failclosed.ts`，核心簽核、PM 15:2x 接受）：
  - (a) 扣住：只有 `incomplete = budget`，而且距離上一次放行（從未放行則從第一幀擷取時間）< T_hold = 1200 ms（`CONFIG.recHoldMs`）才扣住；扣住不算 reject、不計入終止。nosplit 不扣住。
  - (b) 放行時**遮掉這一幀所有的 det 框**（每框一個整框候選，蓋過同框的 span 候選）。原本的 (b1) 數字／前綴 ＋ (b2) 鄰框幾何，在標籤沒跑 rec 時只涵蓋 419／501，所以改成全遮。
  - 結果：故障注入（T_hold = 0；short、random30、halfbudget）和正式 T_hold 下，scroll、scroll-dense、split、flood、mislabel 都是 viewer 0 px、探針層 0 漏（mislabel 第 3 頁 tsai.jh 除外，屬 v8.1）。正常模式的 (b) 比例：scroll 0.009、scroll-dense 0.073、flood 0.18、split／mislabel／usability 0；(b) 幀面積只比「所有框外擴 3 px」的上限多約 3 個百分點。
  - 量測開關（`VITE_PERF_HOLD_MS`、`VITE_PERF_REC_FAULT`）只在 `VITE_PERF_PROBE` 建置有效，自檢期間不注入故障；check-dist-probe 擋正式建置（REC_FAULT、rec_fault、halfbudget、random30）。
  - perf 欄位 `conservativeAdded` 現在是「(b) 真正多遮的框數」，和 14:19 版的意義不同，不能直接比較。
- **自檢 A/B**（CPU 乾淨，短框優先 vs 最寬優先，各 10 個 session × 5 次）：20 個 session 都沒有 perf:fail，最大 781／844 ms，尖峰沒有固定在某一次；短框優先每次自檢多 1 次小 rec 呼叫，約 +15 ms。先前的 1077 ms 是在另一個 CPU 批次的負載下量到的。
- **不採用的降誤遮方案**（都只在量測建置計算，不改遮罩）：
  - 幾何放行（讀不出字的小框放行）：usability 基準 85 秒放行 0 框；CTC 軟證據 P_ub 分不開圖示（0.27–0.95）和窄字母（0.20–0.85）。程式不合併。
  - UN（讀不出字的框當標籤、遮它的鄰框）：最窄的 T1（同列右）就讓遮罩面積 +41.8%（基準）／+12.5%（0.85），含整欄的 T4 是 +143.8%／+56.0%。
  - 段落層級（只遮讀不出的段）：基準 0/3257 幀有可拆的讀不出框，收益 0；0.85 單做 S1 是 −23.2%，加上必要的 S2 鄰框後變成 +19.8%／+35.1%。
  - header-failclosed 的接線：依核心總表沒有收益，不合併。
- **v8.1 降誤遮主軸**：usability 的誤遮面積有 85% 來自讀不出字的框，其中最大宗是**單段的 REC_LOW_CONF／REC_EMPTY 寬框**（h > 36、ar > 3，約 42%），問題在 rec 讀不好，不在遮罩幾何。下一步：先描述這些框（幾何、對比、顏色、深淺主題、圖示＋文字，不記錄文字），再評估原解析度與放大後重新辨識；安全條件依 `docs/architecture/unreadable-geometric-release.md` §6（信心門檻 0.6 不放寬、算進 rec 預算、讀出的文字完整走規則）。另外，scroll 約每 60 秒有 4 幀因 (b) 從 5% 跳到 60%，也列入 v8.1。

### v8.1 rec 切批 A/B 與 mask-seams 量測（2026-12-17 00:49–00:57，前端；PM 裁定：維持切批開）

- **目的**：v8.1 的 rec 切批（`ppocr.ts` runRec：大批 16 放不下 deadline 時，改切成 4 段的小批逐一檢查）在 flood 上值不值得。
- **條件**：
  - 建置 803a115，含 span 止血 81fd78d。量測建置是 `VITE_PERF_PROBE=1`；B 臂另加 `VITE_PERF_REC_SPLIT=off`（只在量測建置有效，正式建置一律切批）。
  - repo 的 harness `strict-e2e.mjs --scenario flood`，跑在 ec35c52；它和 803a115 之間只改了文件。
  - 每輪 60 秒，順序 A1 B1 A2 B2 A3 B3，`QA_NO_CROPS=1`，每輪跑 QA 的停止檢查。
  - 開始時 load 2.4，訓練暫停，GPU 只給這次量測。
- **隱私**：6 輪都是 `strict-e2e: OK (0 leaked PII pixels, no cross-origin requests)`，停止檢查 6/6 通過（viewer 紅色像素、probeMisses、releasedRedCheck、契約 STOP）。

| 指標（每臂 3 輪：中位數，括號是最小–最大） | A：切批開（正式行為） | B：切批關 |
|---|---|---|
| 放行延遲 netP95（扣 probeMs，ms） | 1082（1058–1094） | 1071（1049–1086） |
| 分析時間 netAnalysisMs P95（ms） | 1104（1092–1106） | 1070（1037–1086） |
| 分析時間 netAnalysisMs P50（ms） | 953（935–975） | 929（922–1027） |
| 因 rec 預算整框遮的框數 | **74（58–142）** | **141（139–302）** |
| 有預算整框遮的幀數 | 8（6–13） | 13（11–25） |
| HELD_REC_INCOMPLETE（各輪） | 5／12／7 | 20／12／10 |
| 放行 fps | 1.00（0.88–1.02） | 0.93（0.70–0.97） |
| (b) 幀比例（harness fallbackFrac，各輪） | 0.016／0.019／0.017 | 0.119／0.018／0.017 |
| 遮罩面積：normal 幀平均 | 30.3–30.8% | 30.2–30.7% |
| 遮罩面積：fallback 幀平均（各輪） | 32.7／34.5／32.8% | 33.1／32.8／32.8% |

- **解讀**：
  - 切批讓「因預算整框遮」的框數大約減半（141 → 74），扣住的幀也比較少。
  - 放行延遲 P95 差 +11 ms，在雜訊內；代價是分析時間 P95 多約 34 ms（多幾次小批 rec 呼叫）。
  - probeMs 的 P95 只有 0–2 ms，所以扣除前後幾乎一樣。
  - B1 是離群值（fps 0.70、302 框、(b) 0.119）。去掉 B1，兩臂的 fps 接近；整框遮的框數 B 是 141、139，A 是 58、142、74（A2 和 B 相當），所以「減半」是中位數的說法，每輪的變異不小。
- **PM 裁定（12-17）**：**維持切批開**。分析時間多 34 ms 可以接受，換到的是更少的誤遮。
- **mask-seams**（`apps/web/e2e/mask-seams.mjs`，同一次量測的最後）：
  - 接縫檢查 7 個情境，fails = 0。
  - `--bench`：逐像素驗證的 p95，1920×1080 最多 7.0 ms（stress-768），2880×1800 最多 8.5 ms（全幀遮罩）。
- **沒有做的**：自檢暖機修正（slot ④）。QA 在 GPU 空閒時量到第一次自檢 5/5 pass、暖機只有約 30 ms，之前的 slow 是訓練搶 GPU，所以 PM 裁定不做，也不補 ADR-005。
- 原始輸出（逐幀 perf、META_DUMP）只放在前端的 scratch，不進 repo。
