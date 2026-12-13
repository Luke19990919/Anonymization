# macOS 擷取基準（ScreenCaptureKit）

狀態：**還沒量測，正在等使用者授予螢幕錄製權限**（2026-12-14）
負責人：核心系統工程師
對應：架構 v0.2 §9（擷取／座標／變動分析 p95 目標 15ms；隔離複製／出口檢查 ≤15ms）、§13 第 1 階段

> 本頁之後只會填入實際量測值。在權限取得之前，下面的結果表格一律是空的，不放推估值。

## 1. 測試機

| 項目 | 值 |
|---|---|
| 機器 | Apple M5，24 GiB RAM |
| OS | macOS 27.2.1（26B131） |
| 主顯示器 | 內建 Liquid Retina，原生 2560×1664 px |
| 工具鏈 | Swift 6.4.2（Command Line Tools），未安裝 Xcode |

## 2. 原型：`native/macos/capture-probe`

這是一個 Swift 執行檔（SwiftPM），不依賴第三方套件。

```bash
cd native/macos/capture-probe
swift build -c release
./.build/release/CaptureProbe --mode both --seconds 30 --fps 30 --tile 64
```

### 量測內容

每個模式各錄 N 秒。

| 指標 | 定義 |
|---|---|
| `captureLatencyMs` | 回呼抵達時間（`mach_absolute_time`）減去 `SCStreamFrameInfo.displayTime` |
| `frameIntervalMs` | 相鄰兩個 complete 影格的抵達間隔 |
| `copyMs` | 把 `CVPixelBuffer` 逐列複製到自有的獨立緩衝（去掉 row padding），模擬 sanitizer 的隔離輸出 surface |
| `tileCompareMs` | 與前一幀做逐 tile 完整像素比對（`memcmp`，沒有容忍值），也就是 risk-router L1 證據的 CPU 成本 |
| `callbackTotalMs` | 單次回呼的總耗時 |
| `changedTileRatio` | 每幀變動 tile 的比例 |
| `framesComplete`／`framesIdle`／`framesOther` | SCK 回報的影格狀態計數（idle 是畫面沒有變動） |
| `footprint*MiB` | `task_vm_info.phys_footprint`：開始、峰值（每 15 幀取樣一次）、結束 |

兩個模式：

- `1080p`：`SCStreamConfiguration` 設為 1920×1080。內建螢幕是 16:10，所以 SCK 會縮放成 1080 高，並補上黑邊。
- `retina`：原生實體像素 2560×1664。

格式為 BGRA8，`minimumFrameInterval = 1/30s`，`queueDepth = 6`，含游標。

`--animate`（預設開啟）會在左下角開一個 240×240 的無邊框視窗，以 60Hz 切換純色。這是為了讓畫面持續變動，取得穩定的影格率；視窗內容是合成色塊，不含任何資料。

### 隱私約束（已實作）

- **不把任何影格寫入磁碟。** 程式沒有任何寫檔 API，不建立 `CGImage`、影片或 dump，只在 stdout 印出統計數字 JSON，報告裡的 `framesWrittenToDisk` 固定為 0。原始碼稽核：唯一的寫出呼叫是把參數錯誤訊息寫到 stderr。
- 影格只存在記憶體。每個模式結束後，自有緩衝會先 `memset` 清零再釋放。SCK 自己的 IOSurface 由系統管理，不在程式的控制範圍內（見架構 §4.2 的保證邊界）。
- **不繞過權限。** 啟動時用 `CGPreflightScreenCaptureAccess()` 檢查；沒有權限就以 exit 2 結束，並輸出 `SCREEN_RECORDING_NOT_PERMITTED`。只有使用者明確加上 `--request-permission` 時，才會呼叫系統的授權對話框。

## 3. 目前狀態：需要使用者授權

2026-12-14 在本機執行 `CGPreflightScreenCaptureAccess()` 的結果是 `false`。執行 `CaptureProbe` 時，程式依設計以 `SCREEN_RECORDING_NOT_PERMITTED` 結束，沒有擷取任何影格。

需要由**使用者**完成以下步驟（工程端不會代為操作）：

1. 打開「系統設定 › 隱私權與安全性 › 螢幕與系統錄音」，允許執行 Claude Code 的終端機 App。也可以在終端機自己執行 `./.build/release/CaptureProbe --request-permission`，讓系統跳出詢問。
2. 完全結束並重新啟動該終端機 App，權限才會生效。
3. 通知工程端重新執行量測。

## 4. 結果

（取得權限後填入。每個模式至少 30 秒、重複 3 次，回報 p50／p95／p99／最大值。）

| 模式 | 實際尺寸 | 有效 fps | 擷取延遲 p50／p95／p99／max (ms) | 複製 p95 (ms) | tile 比對 p95 (ms) | 回呼總計 p95 (ms) | 記憶體 峰值 (MiB) |
|---|---|---|---|---|---|---|---|
| 1080p | — | — | — | — | — | — | — |
| Retina 2560×1664 | — | — | — | — | — | — | — |

## 5. 判讀方式與限制（量測前就先寫定）

- 對照 §9：「擷取／座標／變動分析 p95 15ms」比的是 `callbackTotalMs` p95；「隔離複製 ≤15ms」比的是 `copyMs` p95。
- `captureLatencyMs` 只涵蓋顯示合成到回呼抵達這一段，不含後續 OCR、遮蔽、編碼，不能拿來當端到端延遲。
- 動畫視窗只占畫面一小塊，所以 `changedTileRatio` 會很低，`tileCompareMs` 接近最佳情況。全螢幕劇烈變動時，`memcmp` 會比較早遇到差異而提前結束，反而比較快；但 L0 後續的文字偵測會變重。壓力情境（§9：60 分鐘、熱降頻、其他 GPU 工作）留到後續測試。
- 這是 CPU 路徑的基準。正式版應該走 GPU 零複製（IOSurface 加 Metal，見 §4.2），本表只用來判斷「CPU 複製與比對是否在預算內」，以及作為之後的對照基準。
- 單機、單顯示器、SDR，不代表其他硬體。外接 1080p 螢幕的情況另外量測。
