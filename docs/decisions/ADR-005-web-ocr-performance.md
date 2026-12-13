# ADR-005：網頁版 OCR 效能

狀態：已採用（PM，2026-12-14）

## 問題（前端實測，Apple M5，Chrome，tesseract.js 單執行緒）

每個字約 7 ms。1080p 密集畫面（約 1467 字）需要 10.8 秒，在 1500 ms deadline 內只能處理約 200 字的畫面。fail-closed 行為正確，但目前網頁版在大多數真實 App 畫面上會被終止。

## 決定

1. **不放寬 deadline（否決 c）**。1–2 秒是 brief 已確認的端到端上限，網頁版不例外。
2. **立即做：並行帶狀 OCR（a）**。用 tesseract Scheduler 開 N 個 worker（N = min(navigator.hardwareConcurrency − 1, 6)），帶狀之間重疊至少一行最大字高，避免切斷文字；重疊區的結果依幾何去重。
3. **立即做：變動區域 OCR，加上全頁語意（b′）**。這是架構 §4.1 L3 的「ROI 處理，但須納入頁面上下文」，**不是 L1 快取放行**：
   - 只對 risk-router 判為 CHANGED 或 UNVERIFIED 的 tile 重跑 OCR，範圍向外擴一個 tile，避免文字跨 tile 被切斷。
   - IDENTICAL tile 沿用上次的 OCR 文字框（逐位元組比對的 tile 才算）。
   - **每一幀都以「沿用的文字框 ＋ 新文字框」做完整的 classify 與 planMasks**，讓遠處標籤的變化也能改變判斷（例如數字變成餘額）。
   - 版本向量（幾何、DPI、視窗、政策、模型）有任何變動，或場景切換，就整頁重跑。
   - OCR 文字快取只放在記憶體，分享結束或終止時清除。
4. **評估：WebGPU OCR（d）**，由 AI 科學家評估候選模型的速度、繁中召回與授權，作為下一步。
5. **自檢改用具代表性的密度**：1080p 約 400 字的合成畫面（以 a 加 b′ 之後的整頁路徑計時），p95 必須小於 1000 ms 才能開始分享。能力不足就在 S2 擋下，接受目前多數機器會被擋的事實，不用稀疏圖讓自檢誤判通過。
6. **整頁重跑（場景切換）仍超過 deadline 時**：該幀不放行，依 release gate 規則處理。持續超時就終止分享，不送凍結或黑畫面。量測後如果場景切換普遍會終止，就再回到 ADR 層級決策（縮小網頁版支援的場景）。

## 驗收

前端在 a＋b′ 完成後，回報以下情境的 capture→release p50/p95/max：稀疏、400 字、1467 字、場景切換、捲動。結果寫在 docs/acceptance/web-ocr-performance.md。
