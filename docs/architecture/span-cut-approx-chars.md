# 估計字框的片段切割（F2）：安全條件與證明

- 作者：核心（2026-12-16）。狀態：**草稿，PM 已核准方向**（2026-12-16：§4 的 5 項條件全收，含 E ≥ 0.5 h 的下限）。目標 v8.1，排在幾何放行之後。F1（CTC 時間步 → 估計字框）由前端負責；F2（contracts 和 resolveSpanCut）由核心負責。
- 相關：ADR-010 補充 A（背景縫隙切點）、`packages/privacy-core/src/geometry/planMasks.ts` 的 `resolveInkSourceRegion`、`ink.ts` 的 `resolveSpanCut`。

## 1. 要解決的問題

mislabel 第 3 頁的網址，span 幾乎都退回整框遮，原因有兩層：

1. 前端的 rec 沒有逐字幾何，所以是 `NO_CHAR_GEOMETRY`。
2. 就算有逐字幾何，`resolveSpanCut` 的最小縫隙是 `ceil(行高 / 4)`，大約 5–6 px，但網址的字距只有 1–2 px，所以是 `NO_BACKGROUND_GAP`。

F1：前端從 CTC 的時間步產生估計的逐字 `CharBox`，每個字框附上 `approxPx: E`，E 是估計誤差的上界。
F2：遇到帶 `approxPx` 的 chars，切點只往 span 的外側找，而且只有這條路徑允許最小縫隙降到 1 px。

## 2. 規格

contracts 的 `CharBox` 加一個可選欄位 `approxPx?: number`。

**驗證**（不符合就回 `INVALID_CHAR_GEOMETRY`，整框遮）：

- `approxPx` 必須是有限、≥ 0、≤ 框高的數字。
- 同一個框的 chars，只要有任何一個帶 `approxPx`，就全部視為估計字框，E 取其中的最大值。
- 估計字框必須一字一框：依 start 排序後，各個 `[start, end)` 不重疊，x 單調遞增、不重疊；`box.text` 的每一個非空白字元剛好被一個字框涵蓋。空白字元（例如分段之間插入的 `' '`）沒有字形，可以沒有字框；span 如果包含沒有字框的空白，`resolveSourceRegion` 的連續覆蓋檢查會回 `SPAN_NOT_COVERED`，整框遮。

**切點**（只用在估計字框的路徑）：

- E_eff = max(所有 chars 的 approxPx, 0.5 × h)，h 是校正後的框高。0.5 h 的下限見 §4 第 3 項（PM 已核准）。
- 開頭那一側：只考慮 `gap.end ≤ spanL − E_eff` 的縫隙，切點 `x0 = gap.end`。
- 結尾那一側：只考慮 `gap.start ≥ spanR + E_eff` 的縫隙，切點 `x1 = gap.start`。
- 在符合條件的縫隙裡選最寬的；同寬時開頭那側取最左、結尾那側取最右，和現行一致（多遮）。依 §3，兩種選法都安全。
- 最小縫隙 1 px。
- 搜尋範圍：開頭那側是 `[spanL − E_eff − R, spanL − E_eff]`，結尾那側是 `[spanR + E_eff, spanR + E_eff + R]`，R = 框高。
- 沒有符合的縫隙，就回 `NO_BACKGROUND_GAP`，整框遮。
- 真實字框（沒有 `approxPx`）的路徑完全不變。

## 3. 證明：值的墨水一定落在遮罩裡

**前提 P1**（由 F1 的校準保證）：被 span 涵蓋的那些字，真實墨水的水平範圍落在 `[spanL − E, spanR + E]` 裡，E ≤ E_eff。

**前提 P2**（現行已成立）：值的墨水在垂直方向落在校正後的框 `r` 裡（`refineToInk` 的 status = OK）。

**步驟**：

1. 開頭那側：`x0 = gap.end ≤ spanL − E_eff ≤ spanL − E ≤` 值的墨水的最左欄。
2. 結尾那側：`x1 = gap.start ≥ spanR + E_eff ≥` 值的墨水的最右欄 + 1。
3. 所以值的墨水 ⊂ `[x0, x1) × [r.y, r.y + r.h)`，之後 `expandRect` 再外擴 1pt。∎

**縫隙不參與證明**。縫隙只決定切在標籤的哪個位置。就算縫隙是假的（例如反鋸齒讓細筆畫低於門檻，看起來像背景），由於 gap.end ≤ spanL − E_eff，它也只會落在標籤或 span 外的區域，不會切到值。所以把最小縫隙降到 1 px **不會降低安全性**，影響的只是標籤被切在哪裡（外觀）。保留縫隙的條件，只是為了不要把標籤的字切成一半。

**推論**：F2 的安全性完全取決於 P1，也就是 E 是不是真正的上界，以及 chars 的索引是不是正確。§4 列出會破壞 P1 的情況。

## 4. 會破壞 P1 的情況，以及對策

1. **E 被低估**：CTC 的時間步在影格上約 `8 × h / 48` px（rec 輸入高 48、步長 8），而 CTC 的峰值常常偏一到兩步。
   - 對策：E 以框高的比例表示（`E = e × h`），不用固定的 px。校準取 max × 1.5，而且至少 1 個時間步換算成的影格 px。
2. **索引偏移**：只要 chars 的索引和 box.text 偏一個字，誤差就是一整個字寬，遠大於 E。
   - 原因可能是：box.text 在產生 chars 之後又經過 NFKC、trim、letterFix 而改字；重複字元（ll、00）在 CTC 解碼時合併錯誤；分段辨識或原解析度重新辨識的座標沒有換回原框。
   - 對策：§2 的一字一框驗證；前端只在「box.text 就是產生 chars 的那次解碼」時附上 chars；單元測試涵蓋重複字元。
3. **CTC 漏字**：rec 漏掉了 span 邊界上的某個值的字元（例如 token 的第一個字），它的真實位置可能在 `spanL − E` 的外面，會漏出這一個字。
   - 現行的真實字框路徑也有同樣的性質：漏掉的字不在 text 裡，任何依 span 切割的方法都看不到它。
   - 對策（PM 2026-12-16 核准）：E_eff 的下限是 `0.5 × h`，大約一個字寬。代價只是多遮一個標籤的字，網址仍然可以只遮片段。
4. **斜體、字距調整（kerning）、連字（ligature）**：字的墨水可能伸到前後字的範圍裡，例如斜體的 f、j。
   - 對策：校準要量「墨水」的左右緣，不是 advance 寬度，而且要包含斜體字型。
5. **span 本身錯了**：例如 policy 只遮了網址的一部分，但真正敏感的部分更長。這是規則的問題，不是 F2 的問題，由規則和 mislabel 測試負責。

## 5. 驗收

1. **E 的校準報告**（前端）：用 canvas 量真正的逐字墨水左右緣，比對 CTC 估出來的字框。
   - 4 種字型（含斜體）、11–32 px、dpr1 和 retina；字元包括網址字元（`. / ? = & % - _`）、英數字、重複字元、中文。
   - 報告 max，以及依字級、字型分開的 max，以框高的比例表示。
   - 分段辨識和原解析度重新辨識兩條路徑都要量。
2. **單元測試**（核心）：
   - 假縫隙落在值的範圍裡 → 不會被選為切點；
   - 索引偏一位、重疊、有缺口 → `INVALID_CHAR_GEOMETRY`；
   - `approxPx` 不是有限數、負數、大於框高 → `INVALID_CHAR_GEOMETRY`；
   - 混用有和沒有 `approxPx` → 全部當成估計字框，E 取最大值；
   - approxPx 很小時，E_eff 仍至少是 0.5 h；
   - span 包含沒有字框的空白 → `SPAN_NOT_COVERED`；
   - 符合條件的縫隙都在 `spanL − E_eff` 的內側 → `NO_BACKGROUND_GAP`；
   - 真實字框的路徑，行為和現行完全相同（golden）。
3. **E2E**：mislabel 第 3 頁網址改成只遮片段之後，仍然是 0 px；split E2E（含小字版本 × 0.85）也是 0 px。
4. **收益**：mislabel 第 3 頁、usability 頁上，網址類 span 退回整框遮的比例下降多少。
