# PP-OCRv5 網頁版整合參考（ADR-013）

擁有者：AI 科學家（2026-12-14）。對象：前端。
參考實作：`tests/routing-recall/ocr-boundary/webgpu/harness.html`（瀏覽器，WebGPU／WASM）、`tests/routing-recall/ocr-boundary/ppocr.py`（Python，用於準確度實測）。兩者的前後處理一致，量測結果見 `docs/acceptance/semantic-model-evaluation.md` §B。

## 1. 權重來源與完整性（建置腳本必須逐檔驗證 SHA-256，不符就中止建置）

只用 PaddlePaddle 官方的 Hugging Face repo，**固定 commit**，不要用 `main`。授權 Apache-2.0；發佈時附授權聲明（ADR-008 §6）。

| 檔案 | 固定版本 URL | 位元組 | SHA-256 |
|---|---|---|---|
| det 模型 | `https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx/resolve/e6f4fa85f00e168c862bc462aebca69eef9b3d3d/inference.onnx` | 4,826,518 | `a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d` |
| det 設定 | `…/PP-OCRv5_mobile_det_onnx/resolve/e6f4fa85f00e168c862bc462aebca69eef9b3d3d/inference.yml` | 903 | `98069072e1b6b37d727fd9d9f11725faa46d6ea0de012f2ed26caea011c37699` |
| rec 模型 | `https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx/resolve/ed152b8b495f84de93cda5709d768548a9127622/inference.onnx` | 16,534,782 | `da72dc72ca4dc220df0dfde68c1dedc31c58d3e76a25871122e5056227d50092` |
| rec 設定（含字典） | `…/PP-OCRv5_mobile_rec_onnx/resolve/ed152b8b495f84de93cda5709d768548a9127622/inference.yml` | 148,345 | `5dfeb2777f6d0db8177d8128a8acfcf6e6276dc4ac73ea3bf0dc06d6a5e85d8e` |

- 兩個 `.onnx` 的 SHA-256 與 Hugging Face 公布的 LFS 雜湊完全一致（2026-12-14 以 API 查證）。`.yml` 不是 LFS 檔案，雜湊是我下載後在本地算的。
- det 的 yml 只是參考（前處理參數已寫在下方），不需要放上網站。
- **不要用** `server_rec`（在 WebGPU 上逾時，ADR-013 §2），也不要用社群轉檔，例如 onnx-community 那些沒有標授權的版本。

### 字典（建置時由 rec 的 inference.yml 產生 dict.json）

- 取 `PostProcess.character_dict`，**所有值都當字串讀**，型別不能被自動轉換：
  - js-yaml（MIT）用 `yaml.load(src, { schema: yaml.FAILSAFE_SCHEMA })`；
  - Python 用 `yaml.BaseLoader`。
  - 否則 `yes`、`on`、`null`、`~` 之類的字元會被轉成布林值或 null，字元表會錯位。
- 檢查：長度必須是 **18383**。我用 safe_load 和 BaseLoader 各讀一次並逐項比對，結果一致（0 個差異）。
- 執行期的字元表 = `['<blank>', ...dict, ' ']`：索引 0 是 CTC 空白，最後一個是空格，總長 18385。

## 2. onnxruntime-web 設定

- 套件：`onnxruntime-web`（MIT，實測版本 1.31.1）。用 `ort.all.min.mjs` 或 `ort.webgpu.min.mjs`；`env.wasm.wasmPaths` 指向自架的 `/ocr/ort/`（CSP 不放寬，ADR-002）。
- `InferenceSession.create(url, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' })`。
- **沒有 `navigator.gpu`，或建立 session 失敗，就在 S2 擋下**（ADR-013 §2）。WASM 只供開發備援。
- WebGPU 的輸出張量要 `await tensor.getData()` 才能讀。
- 讀取會出現 `CleanUnusedInitializersAndNodeArgs` 的警告，這是 Paddle 轉檔留下的未使用常數，可以忽略。
- **暖機**：在 S2 自檢時用代表性尺寸各跑一次 det 和 rec。第一次執行包含 shader 編譯，不能算進分享時的延遲。

## 3. 偵測（det）前處理

| 步驟 | 規格 |
|---|---|
| 輸入 | 分析影格（ADR-004：round(W·s) × round(H·s)），RGBA |
| **不縮放** | **不要**照 inference.yml 的 `resize_long: 960`，那會把小字再縮小，這正是 tesseract 失敗的原因。只把寬高補成 **32 的倍數**，補白（值 1.0，也就是 255／255） |
| 色序 | **BGR**：模型通道 0 = B、1 = G、2 = R |
| 正規化 | `x[c] = (v/255 − mean[c]) / std[c]`，mean = [0.485, 0.456, 0.406]，std = [0.229, 0.224, 0.225]，**依序套用在 B、G、R 通道上**（Paddle 原本就是這樣做；不要改成 RGB 順序） |
| 張量 | float32，形狀 [1, 3, H32, W32]，NCHW |

## 4. 偵測後處理（DBPostProcess 的簡化版，適用水平的螢幕文字）

1. 輸出機率圖 [1, 1, H32, W32]，只取左上的 H × W。
2. 二值化：`prob > 0.3`。
3. 4 鄰接連通元件。捨棄像素數 < 4 的元件，以及**平均機率 < 0.6** 的元件（box_thresh）。
4. 取元件的軸對齊外接框 (x0, y0, x1+1, y1+1)，**向外擴** `off = (w·h·1.5) / (2·(w+h))`（unclip_ratio 1.5，相當於「面積 × 比例 ÷ 周長」），再夾在影格內。
5. 每個框就是一個**行內片段**（標籤和值通常會分開，例如「臺中市中正區中山路221號」是一個框），符合 contracts v0.7，**不需要再合併**。

框高約是字級的 1.4–1.6 倍，所以中位行高的基準是 **< 17 px**（ADR-013 §7）；policy 已依 dpiScale 正規化，可以直接吃這種框。

## 5. 辨識（rec）

| 步驟 | 規格 |
|---|---|
| 裁切 | 每個偵測框從分析影格裁出，縮放成高 48、寬 `max(8, ceil(48·w/h))`，雙線性 |
| 色序與正規化 | BGR，`(v/255 − 0.5) / 0.5` |
| 批次 | 依寬度排序，每批最多 16 個，補到該批最寬（補 0） |
| 輸出 | [N, T, C]，已經過 softmax（每列和為 1，已驗證）；C = 18385；**T = 輸入寬 ÷ 8** |
| 解碼 | CTC 貪婪解碼：每個時間步取 argmax；去掉 0（空白）和連續重複；索引對應到上面的字元表 |
| 信心值 | 輸出字元的 max 機率平均（`TextBox.confidence`） |

### ⚠️ 形狀分桶（我的 harness 沒有做，正式版必須做）

WebGPU 遇到**新的輸入形狀**會重新編譯 shader，這次耗時數秒（server_rec 逾時就是同一個原因）。harness 每次都跑同一頁，形狀固定，所以 p50 391 ms 沒有包含這個成本。真實影格的框寬千變萬化，要：

- **寬度分桶**：把 rec 寬度補到固定的幾種，例如 {96, 192, 320, 480, 640, 960, 1280}，超過 1280 的長框切段或直接縮放。
- **批次大小固定**：一律補到 16（空位補 0，結果丟掉）。
- det 的輸入形狀在同一次分享中固定，因為分析影格尺寸固定；但 ADR-005 b′ 的變動區域如果送局部 tile，tile 尺寸也要固定。
- S2 暖機時把所有分桶各跑一次。

分桶之後，請前端回報 ADR-005 的 p50、p95、max（稀疏、400 字、1467 字、場景切換、捲動）。

## 6. 輸出成 TextBox

```ts
{ id, text, rect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, confidence, fontPx: y1 - y0 }
```

- 座標是分析影格的像素；classify 的 ctx 要帶 `dpiScale = dpr × s`（contracts v0.7 必填）。
- `chars`（字元框）：PP-OCR 的 CTC 沒有直接提供。如果需要 span 精準遮蔽，可以由時間步位置估出字元框：第 t 步對應裁切圖的 x ≈ 8t + 4，換算回原框是 x0 + (8t + 4)·w/寬。如果有補寬（分桶），要扣掉補白的部分。**估不準時不要填**，planMasks 會退回遮整個框。

## 7. 驗證

- 前端整合後，AI 科學家會用 `bench.mjs --adapter=web` 對 apps/web 實際的轉接器跑端到端與像素外露（ADR-013 的優先順序 (1)）。
- 自我檢查：在 harness 的同一個合成畫面上（seed 4242，416 字），值辨識要 30/30，偵測框約 60 個。
