# macOS 擷取基準（ScreenCaptureKit）

狀態：**第 2 輪已量測**（2026-12-14 15:19–15:23，1080p／Retina 各 30 秒 × 3 次，使用修正後的 probe）。第 1 輪（11:24–11:27）的擷取延遲欄**無效**，只保留作追溯；第 1 輪其他欄位仍然有效。
負責人：核心系統工程師
對應：架構 v0.2 §9（擷取／座標／變動分析 p95 目標 15ms；隔離複製／出口檢查 ≤15ms）、§13 第 1 階段

> 本頁只放實際量測值，不放推估值。原始 JSON 只是統計數字，不含任何影格。

## 1. 測試機

| 項目 | 值 |
|---|---|
| 機器 | Apple M5，24 GiB RAM |
| OS | macOS 27.2.1（26B131） |
| 主顯示器 | 內建 Liquid Retina，面板 2560×1664 px；量測當下的縮放設定是 1470×956 pt（「更多空間」），所以 framebuffer 是 **2940×1912 px** |
| 工具鏈 | Swift 6.4.2（Command Line Tools），未安裝 Xcode |

## 2. 原型：`native/macos/capture-probe`

這是一個 Swift 執行檔（SwiftPM），不依賴第三方套件。

```bash
cd native/macos/capture-probe
swift build -c release
./.build/release/CaptureProbe --mode both --seconds 30 --fps 30 --tile 64
# 單元測試（ProbeCore：統計與延遲記錄規則）。只有 Command Line Tools 時要自己指定 Swift Testing 的 macro plugin 路徑：
swift test -Xswiftc -plugin-path -Xswiftc /Library/Developer/CommandLineTools/usr/lib/swift/host/plugins/testing
```

### 量測內容

每個模式各錄 N 秒。

| 指標 | 定義 |
|---|---|
| `displayToArrivalSignedMs` | 回呼抵達時間（`mach_absolute_time`）減去 `SCStreamFrameInfo.displayTime`，**有正負號**。每個有 displayTime 的 complete 影格都會記錄；負值表示影格在預定顯示時間之前送達。統計含 min |
| `displayToArrivalNegativeCount`／`displayToArrivalMissingCount` | 差值為負的影格數，以及 complete 但沒有 displayTime 的影格數。記錄規則在 `ProbeCore.DisplayLatencyRecorder`，有單元測試 |
| ~~`captureLatencyMs`~~ | 第 1 輪的舊欄位，只在 `displayTime ≤ 抵達` 時記錄，有選樣偏差，已移除 |
| `frameIntervalMs` | 相鄰兩個 complete 影格的抵達間隔 |
| `copyMs` | 把 `CVPixelBuffer` 逐列複製到自有的獨立緩衝（去掉 row padding），模擬 sanitizer 的隔離輸出 surface |
| `tileCompareMs` | 與前一幀做逐 tile 完整像素比對（`memcmp`，沒有容忍值），也就是 risk-router L1 證據的 CPU 成本 |
| `callbackTotalMs` | 單次回呼的總耗時 |
| `changedTileRatio` | 每幀變動 tile 的比例 |
| `framesComplete`／`framesIdle`／`framesOther` | SCK 回報的影格狀態計數（idle 是畫面沒有變動） |
| `footprint*MiB` | `task_vm_info.phys_footprint`：開始、峰值（每 15 幀取樣一次）、結束 |

兩個模式：

- `1080p`：`SCStreamConfiguration` 設為 1920×1080。內建螢幕是 16:10，所以 SCK 會縮放成 1080 高，並補上黑邊。
- `retina`：顯示模式的實體像素（`CGDisplayMode.pixelWidth/Height`），也就是 framebuffer 的尺寸。本機目前是 2940×1912，比面板的 2560×1664 大，因為使用者開了縮放。

格式為 BGRA8，`minimumFrameInterval = 1/30s`，`queueDepth = 6`，含游標。

`--animate`（預設開啟）會在左下角開一個 240×240 的無邊框視窗，以 60Hz 切換純色。這是為了讓畫面持續變動，取得穩定的影格率；視窗內容是合成色塊，不含任何資料。

### 隱私約束（已實作）

- **不把任何影格寫入磁碟。** 程式沒有任何寫檔 API，不建立 `CGImage`、影片或 dump，只在 stdout 印出統計數字 JSON，報告裡的 `framesWrittenToDisk` 固定為 0。原始碼稽核：唯一的寫出呼叫是把參數錯誤訊息寫到 stderr。
- 影格只存在記憶體。每個模式結束後，自有緩衝會先 `memset` 清零再釋放。SCK 自己的 IOSurface 由系統管理，不在程式的控制範圍內（見架構 §4.2 的保證邊界）。
- **不繞過權限。** 啟動時用 `CGPreflightScreenCaptureAccess()` 檢查；沒有權限就以 exit 2 結束，並輸出 `SCREEN_RECORDING_NOT_PERMITTED`。只有使用者明確加上 `--request-permission` 時，才會呼叫系統的授權對話框。

## 3. 權限與量測條件

- **量測解析度**：本機 Retina 模式量到的是 **2940×1912 px**。面板原生是 2560×1664，但使用者把顯示縮放設為「更多空間」（1470×956 pt），framebuffer 因此變大，SCK 就是擷取這個尺寸。工程端沒有更改顯示設定。其他縮放設定或面板原生解析度的數字會不同，要另外量。
- 權限：2026-12-14 在 Cursor 重開後，執行 `CGPreflightScreenCaptureAccess()` 的結果是 `true`。之前一次的結果是 `false`，那次依設計停下，沒有擷取，也沒有呼叫 `--request-permission`。權限由使用者在系統設定中授予，工程端沒有代為操作。
- 指令：`./.build/release/CaptureProbe --mode both --seconds 30 --fps 30 --tile 64`，連續跑 3 次（release build）。
- 隱私：3 次的 `framesWrittenToDisk` 都是 0，stderr 是空的。stdout 只有統計 JSON。
- GPU 負載：
  - 量測前我詢問過 AI 科學家和前端，兩邊都回報沒有在跑 GPU 工作：沒有 MPS 訓練，也沒有 WebGPU 或瀏覽器 E2E，而且量測期間都暫停不開始新的工作。
  - 但桌面上開著 Cursor、Brave、ChatGPT，所以 GPU 不是閒置的。`ioreg` 讀到的 IOAccelerator「Device Utilization %」：
    - 量測前抽樣：87、41、40、40、41、29。
    - 每次開跑前：第 1 次 16、第 2 次 27、第 3 次 34。
  - load average 約 2.2–4.1；沒有熱降頻或效能警告（`pmset -g therm`）。
  - 所以這組數字代表「一般桌面使用、沒有其他重 GPU 工作」的情境，不是乾淨的機器。

## 4. 結果（第 1 輪）

每格依序列出第 1／2／3 次的值。**擷取延遲欄無效，只保留作追溯，不得引用**，原因見本節最後。單位是 ms，記憶體是 MiB。

| 模式 | 實際尺寸 | 有效 fps | ~~擷取延遲 p50／p95／p99／max~~（**無效**） | 複製 p95 | tile 比對 p95 | 回呼總計 p95 | 記憶體 峰值 |
|---|---|---|---|---|---|---|---|
| 1080p | 1920×1080 | 29.37／29.44／29.45 | 0.52/0.99/1.03/1.11；0.49/0.99/2.82/8.84；0.54/0.98/1.12/1.12 | 0.82／1.17／1.02 | 1.87／2.80／2.63 | 5.37／6.61／6.25 | 28.5／28.5／28.5 |
| Retina | 2940×1912 | 29.48／29.38／29.43 | 0.36/0.80/1.09/1.09；0.74/1.29/1.52/1.59；0.50/0.92/1.11/1.22 | 1.48／2.75／2.51 | 2.36／6.03／5.00 | 4.25／9.17／7.70 | 71.6／73.8／71.4 |

補充數據（第 1／2／3 次）：

| 模式 | 回呼總計 max | 複製 max | tile 比對 max | 影格間隔 p95／max | complete／idle／other | changedTileRatio p50／p95 |
|---|---|---|---|---|---|---|
| 1080p | 6.84／7.76／7.36 | 1.47／2.64／1.40 | 3.07／3.78／3.67 | 34.9/44.3；34.8/38.7；34.7/36.7 | 907／910／909，idle 與 other 都是 0 | 0.071/0.110；0.063/0.110；0.063/0.112 |
| Retina | 8.39／12.63／10.12 | 3.15／4.03／3.47 | 5.79／7.79／6.73 | 34.7/40.1；35.0/39.2；34.8/39.2 | 933／937／939，idle 與 other 都是 0 | 0.049/0.074；0.051/0.205；0.048/0.064 |

記憶體：一開始約 9.4 MiB。Retina 模式是接在 1080p 之後跑的，所以起點約 28.5 MiB，峰值約 71–74 MiB。單幀 2940×1912 BGRA 約 21.4 MiB，程式自有兩份（目前幀加前一幀），數字大致吻合。

### 對照 §9 預算

- **回呼總計 p95 ≤ 15ms**：通過。最差一次是 Retina 第 2 次的 9.17ms，max 是 12.63ms。1080p 最差 6.61ms。
- **隔離複製 p95 ≤ 15ms**：通過。最差是 2.75ms（Retina），1080p 最差 1.17ms。
- **影格率**：兩個模式都穩定在 29.4–29.5 fps，間隔 p95 約 34.9ms，沒有 idle 或 other 影格（動畫視窗持續讓畫面變動）。
- 3 次之間有變化，主要出在 Retina 的第 2、3 次：tile 比對和回呼都比第 1 次高約 2 倍，開跑前的 GPU 使用率也比較高（27、34 對比 16）。這是在只有桌面 App 的負載下量到的；要確定和 GPU 或 CPU 爭用有關，還需要長時間的壓力測試。

### 第 1 輪擷取延遲無效：樣本有偏差

`captureLatencyMs` 每個模式只有 85–111 筆，同一段期間 complete 影格有 907–939 筆，也就是只有約 10–12% 的影格有樣本。原因在程式：`main.swift:185` 只在 `displayTime ≤ 抵達時間` 時才記錄。其餘大約 9 成的影格，`displayTime` 比回呼抵達時間還晚：SCK 在影格的預定顯示時間之前就交付了，或者兩者的時間基準不同。

所以表內的延遲數字只代表「displayTime 已經過去的那一小部分影格」，有選樣偏差。**這個欄位不能當成擷取延遲的基準。** 其他欄位不受影響。

修正方式（已完成，還沒重量）：probe 改為對每個 complete 影格記錄有正負號的差值，另外計算負值和缺少 displayTime 的筆數（`ProbeCore.DisplayLatencyRecorder`）。單元測試有 9 項。另外刻意把舊規則放回去做突變測試，4 項測試因此失敗。第 2 輪會在前端的 WebGPU E2E 結束、AI 科學家暫停之後再量。

## 4b. 結果（第 2 輪，修正後的 probe）

### 量測條件

- 時間：2026-12-14 15:19:59–15:23:09。指令與第 1 輪相同，只是外面多包了一層 `caffeinate -d`。
- 權限：開始前重新執行 `CGPreflightScreenCaptureAccess()`，結果是 `true`。
- 隱私：3 次的 `framesWrittenToDisk` 都是 0，stderr 是空的。
- 為什麼要加 `caffeinate -d`：第一次嘗試第 2 輪（11:32–11:34）時，第 1 次跑完，第 2 次在 11:33:34 失敗（`CAPTURE_FAILED`，SCK -3808），第 3 次回報 `NO_DISPLAY`。
  - 系統 log 顯示：
    - 11:33:34.246，`powerexperienced` 回報 `DisplayOn: 0`。
    - 11:33:34.995，`SCStream stopCapture`。
  - 也就是說，顯示器關閉後 SCK 停止了串流。
  - 那一次整組作廢，結果不採用。之後 Mac 在 11:59 睡眠。
  - 這次只在量測期間用 `caffeinate -d` 防止顯示器休眠，量完就自動解除，沒有更改任何系統設定。
- 負載：
  - AI 科學家和 QA 都確認沒有 GPU 工作，而且量測期間都暫停（前端的 WebGPU E2E 已在 11:31 結束）。
  - QA 只做小型測試，暫停了 cargo 和 pnpm 的建置。
  - 前端在做的是 CPU 工作（刪除 tesseract、跑測試和建置），列為背景負載。
  - 開跑前 `Cursor Helper (Renderer)` 占用約 100% CPU。
  - IOAccelerator「Device Utilization %」：開跑前抽樣 52、57、0、49、71；第 1、2、3 次開跑時分別是 53、48、42。
  - load average 約 2.1–2.6。

### displayTime → 抵達（有正負號），單位 ms，第 1／2／3 次

| 模式 | 樣本數／complete | 負值比例 | missing | min | p50 | p95 | p99 | max | mean |
|---|---|---|---|---|---|---|---|---|---|
| 1080p | 909/909；910/910；909/909 | 92.7%；91.6%；89.0% | 0／0／0 | −15.33／−15.38／−15.66 | −6.55／−6.91／−6.80 | 0.33／0.36／0.36 | 0.60／0.57／0.57 | 0.83／1.03／9.72 | −6.80／−6.84／−6.35 |
| Retina 2940×1912 | 927/927；941/941；938/938 | 93.4%；91.6%；88.2% | 0／0／0 | −15.54／−15.52／−15.44 | −6.30／−6.96／−6.98 | 0.24／0.27／0.26 | 0.62／0.67／0.48 | 0.94／0.82／0.83 | −6.64／−6.87／−6.60 |

判讀：

- 現在每個 complete 影格都有樣本，missing 是 0，所以第 1 輪的選樣偏差已經排除。
- 約 88–93% 的影格在 `displayTime` 之前就送到回呼了。差值大致分布在 −15.6 到 0 ms 之間，寬度接近一個 60Hz 刷新週期（16.7ms）。
- 這比較像是：`displayTime` 代表影格預定上屏的時間（目標刷新時刻），而不是「合成完成」的時間。這是從分布推測的，Apple 文件沒有明確寫。
- 因此這個指標**不能**解讀成「擷取延遲 6.8ms」。比較準確的說法是：「SCK 回呼最晚在預定上屏時間後約 0.6ms（p99）內就抵達，大多數影格在上屏之前就已經送到」。
- 從畫面真正改變到回呼抵達的端到端延遲，需要用已知時間戳的合成畫面另外量，這列為 open item（見 §5）。

### 處理成本，第 1／2／3 次

| 模式 | 有效 fps | 複製 p95 | tile 比對 p95 | 回呼總計 p95／max | 影格間隔 p95／max | 記憶體峰值 (MiB) |
|---|---|---|---|---|---|---|
| 1080p | 29.41／29.44／29.42 | 0.20／0.19／0.19 | 0.57／0.55／0.54 | 3.59/4.21；3.56/3.86；3.58/4.15 | 34.75/39.89；34.73/38.54；34.72/44.57 | 25.6／25.6／25.8 |
| Retina 2940×1912 | 29.41／29.43／29.43 | 0.77／0.78／0.77 | 1.29／1.32／1.28 | 2.42/3.96；2.46/4.79；2.44/3.85 | 34.70/39.85；34.70/38.72；34.79/38.41 | 68.7／68.8／68.8 |

- 兩輪的 §9 預算都通過：回呼總計 p95 最差 3.59ms（≤ 15ms）；複製 p95 最差 0.78ms（≤ 15ms）。
- 第 2 輪的 3 次之間很一致，而且整體比第 1 輪快。第 1 輪的 tile 比對 p95 是 1.87–6.03ms，回呼總計 p95 是 4.25–9.17ms。
- 兩輪的負載組成不同（第 2 輪 Cursor 的 renderer 吃滿一個核心，GPU 使用率反而比較高），所以目前無法把差異歸因到某一個原因。已列進 §5 的壓力測試待辦，本輪不追。

## 5. 待辦

- [x] 第 2 輪（2026-12-14 15:19–15:23 完成，見 §4 第 2 輪）：用修正後的 probe 重量 1080p／Retina 各 30 秒 × 3 次，取得有效的 displayTime→抵達分布（含負值比例）。
- [ ] 端到端擷取延遲：在合成畫面裡嵌入已知的時間戳（例如動畫視窗每幀換色，並記錄 mach 時間），直接量「畫面改變 → 回呼抵達」。`displayTime` 本身不能代表這段時間（見 §4b）。
- [ ] 長時間壓力測試（§9：60 分鐘、熱降頻、其他 GPU 工作）。用來確認第 1 輪 Retina 第 2、3 次變慢約 2 倍，是不是 GPU 或 CPU 爭用造成的。本輪不做（PM 2026-12-14 決定），列為 open item。

## 6. 判讀方式與限制（量測前就先寫定）

- 對照 §9：「擷取／座標／變動分析 p95 15ms」比的是 `callbackTotalMs` p95；「隔離複製 ≤15ms」比的是 `copyMs` p95。
- `displayToArrivalSignedMs` 只涵蓋顯示合成到回呼抵達這一段，不含後續 OCR、遮蔽、編碼，不能拿來當端到端延遲。
- 動畫視窗只占畫面一小塊，所以 `changedTileRatio` 會很低，`tileCompareMs` 接近最佳情況。全螢幕劇烈變動時，`memcmp` 會比較早遇到差異而提前結束，反而比較快；但 L0 後續的文字偵測會變重。壓力情境（§9：60 分鐘、熱降頻、其他 GPU 工作）留到後續測試。
- 這是 CPU 路徑的基準。正式版應該走 GPU 零複製（IOSurface 加 Metal，見 §4.2），本表只用來判斷「CPU 複製與比對是否在預算內」，以及作為之後的對照基準。
- 單機、單顯示器、SDR，不代表其他硬體。外接 1080p 螢幕的情況另外量測。
