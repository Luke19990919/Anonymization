# 網頁版頁面縮放實測（ADR-004 補充 A）

量測者：前端／雲端工程師　日期：2026-12-14

## 結論

- **Chrome（已實測）**：頁面縮放 z 會讓 `devicePixelRatio` 變成 ×z、`innerWidth` 變成 ÷z，但 `screen.width` 和 `outerWidth` 不變。
  - 所以 ADR-004 原本的 2% 一致性檢查（round(screen.width×dpr) 與擷取寬度比較）**抓得到** Chrome 的縮放：dpr 變了，但擷取寬度不變。設計師問的就是這一點。
  - 但這個檢查只在有擷取串流之後才做，而且不能在分享中持續監看。所以另外加了「outerWidth ÷ innerWidth ≈ 1（±3%）」檢查，在選擇畫面前、選完之後、以及分享中持續判定。
- **Edge**：Chromium 引擎，預期與 Chrome 相同。**未實測**，這台機器沒有安裝 Edge。
- **Firefox、Safari**：**未實測**。依 ADR「偵測不可靠就擋下」，目前非 Chromium 瀏覽器一律在選擇螢幕時以 pageZoom 擋下。實測確認後，再決定是否放行。

## Chrome 實測資料

環境：Chrome 159.0.8154.58、macOS、Apple M5 內建螢幕（screen.width 1470、dpr 2），視窗寬 1400。以設定檔的預設縮放比例啟動 headed Chrome，讀取頁面上的值。

| 縮放 | devicePixelRatio | screen.width | outerWidth | innerWidth | visualViewport.scale | outerWidth/innerWidth |
|---|---|---|---|---|---|---|
| 90% | 1.80 | 1470 | 1400 | 1555 | 1 | 0.900 |
| 100% | 2.00 | 1470 | 1400 | 1400 | 1 | 1.000 |
| 110% | 2.20 | 1470 | 1400 | 1272 | 1 | 1.101 |
| 125% | 2.50 | 1470 | 1400 | 1120 | 1 | 1.250 |
| 150% | 3.00 | 1470 | 1400 | 933 | 1 | 1.501 |
| 200% | 4.00 | 1470 | 1400 | 700 | 1 | 2.000 |

其他觀察：

- `visualViewport.scale` 在頁面縮放時一律是 1。它只反映觸控板或手勢的「pinch zoom」，不能用來偵測頁面縮放。
- `screen.width` 不受縮放影響，所以單看 screen.width 抓不到縮放。2% 檢查之所以有效，是因為 dpr 改變了。
- DevTools 停靠在側邊時（100% 縮放）：outerWidth 1400、innerWidth 845，比例 1.657，**和縮放無法區分**。依 ADR 一律擋下；文案 pageZoom.fix.2 已請受測者關閉側邊欄和開發者工具。
- Chrome 的縮放級距是 25、33、50、67、75、80、90、100、110、125…%，與 100% 最接近的是 90% 和 110%，都超出 ±3%，所以每個非 100% 的級距都會被抓到。

## 實作

- `apps/web/src/shared/zoom.ts`（純函式，測試見 `apps/web/test/zoom.test.ts`）：
  - `checkPageZoom({outerWidth, innerWidth})`：|outer/inner − 1| ≤ 3% 才通過；值缺漏或不合法時回報 unreliable，擋下。
  - `isChromium(userAgentData)`：brands 含 "Chromium" 才算。Firefox、Safari 沒有 userAgentData，所以擋下。
  - `stillSupported(start, now)`：縮放仍為 100%，dpr 與開始時相同（容許 0.5%，浮點誤差），螢幕尺寸也相同。dpr 或螢幕尺寸改變通常代表視窗被移到另一個螢幕。
  - `watchDisplay(start, onViolation)`：監看 `resize` 事件與 `matchMedia('(resolution: Xdppx)')` 的 change（dpr 變動），另外每秒輪詢一次作為保險。不符合時只呼叫一次 onViolation，並解除所有監聽。
- 檢查順序（設計師規格）：**pageZoom → multiDisplay（2% 檢查）→ display（字太小）**。
  - 縮放不對時，不開啟 getDisplayMedia 選擇視窗，直接顯示 S3 的 `sender.select.error.pageZoom.*`。
  - 選完螢幕後再檢查一次，因為選擇視窗開著時可能改了縮放；不符合就停止串流。
- 分享中（S4、S5）：`watchDisplay` 偵測到不符合時，依 release gate 終止。管線先停止，送出 `terminate(privacy_failure)`，關閉傳輸並清除畫布，然後顯示 S7，使用 `sender.terminated.{lead,reason,tip}.displayChanged`。
- S5 在 keepOpen 下方顯示 `sender.sharing.keepZoom`。

E2E 驗證（Chrome 159 headed，正式 CSP）：

- 以 125% 縮放啟動：按「選擇螢幕」後顯示 pageZoom 警示（標題、內文、粗體步驟、兩點、附註），getDisplayMedia 呼叫次數為 0。
- 100% 開始分享後模擬縮放到 110%：約 50 ms 內，受測者端進入 S7 displayChanged，管理者端進入 terminated，video 已移除。

## 未實測、待確認（PM 安排實測）

| 瀏覽器 | 要確認的項目 |
|---|---|
| Edge（Windows） | 與 Chrome 是否相同；Windows 視窗邊框是否讓 outerWidth − innerWidth ≈ 16 px（小視窗時比例可能超過 3%，被誤擋） |
| Chrome（Windows） | 同上：視窗邊框的影響，以及系統縮放 125%、150% 時 screen.width 與 dpr 的關係 |
| Firefox | 縮放是否改變 dpr 與 innerWidth、outerWidth 是否不變、側邊欄的影響；Firefox 的 getDisplayMedia 不支援 displaySurface 偏好，可能另外需要處理 |
| Safari | 縮放是否改變 dpr（預期不會）、innerWidth 是否改變；如果 dpr 不變，2% 檢查會失效，必須依賴比例檢查 |

已知風險：

- Windows 上未最大化的視窗，outerWidth 包含左右邊框（約 8 px＋8 px）。視窗寬 533 px 以下時，16/533 ≈ 3%，可能被誤判。實測確認後，可以改用「outerWidth − innerWidth ≤ 固定像素」，或讓容許值依視窗寬度調整。
- 側邊欄和側邊 DevTools 一律擋下，這是刻意的（無法確認時就擋下），文案已提示如何處理。
