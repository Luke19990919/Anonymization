# 語意模型選型與 WebGPU OCR 引擎評估（2026-12-14，AI 科學家）

> **只用 dev 生成器（我寫的）評估，沒有碰任何 holdout。** holdout-C 已凍結（eval 預設拒絕）。所有權重都放在暫存區，沒有提交進 repo，也只下載了授權已確認的權重。延遲在 Apple M5（24 GB）上量測。
> 程式：`tests/routing-recall/semantic/`（dump.ts、train_encoder.py、llm_zeroshot.py、latency_onnx.py）、`tests/routing-recall/ocr-boundary/`（engine-latency.mjs、webgpu/）。

## 結論（先看這裡）

1. **語意模型：這一輪沒有任何候選達標，不建議整合。**
   - 小型 LLM 零樣本（Qwen3-0.6B、Qwen2.5-1.5B）：召回 50–80%，誤遮 18–60%，延遲以秒計。
   - 微調小型 encoder（hfl/rbt3）：在 dev 上（同分布）達到 99.99%，但**留一版型**時崩潰。沒看過的填寫頁版型上，填寫頁欄位值召回從 98.4% 掉到 1.2%。它學到的是 dev 範本，沒有學到語意。
   - 整頁逐框編碼的延遲：400 框約 3.7 秒（原生 CPU int8），超出預算。
2. **WebGPU OCR：PP-OCRv5 mobile（官方 ONNX，Apache-2.0）建議取代 tesseract.js**，理由是速度、小字辨識、片段式框三項都明顯較好：
   - 1080p、416 字：WebGPU p50 391 ms，tesseract 6 個 worker 的 p95 約 2.0 s（前端實測）。
   - 11–16px 端到端 100%，像素外露 0，s×dpr=0.75 時仍是 100%。

## A. 語意模型

### A1. 候選與授權（HF API 查證）

| 模型 | 參數 | 授權 | 處理 |
|---|---|---|---|
| hfl/rbt3（RoBERTa-wwm 3 層，中文） | 38M | Apache-2.0 | 已微調評估 |
| Qwen/Qwen3-0.6B | 0.75B | Apache-2.0 | 零樣本評估 |
| Qwen/Qwen2.5-1.5B-Instruct | 1.5B | Apache-2.0 | 零樣本評估 |
| microsoft/Multilingual-MiniLM-L12-H384 | 118M | MIT | 可用，本輪未跑 |
| FacebookAI/xlm-roberta-base | 278M | MIT | 可用，太大 |
| ckiplab 系列（albert-tiny-chinese、bert-tiny-chinese-ner） | — | **GPL-3.0** | **排除** |
| onnx-community/Qwen3-0.6B-ONNX | — | **未標授權** | **沒有下載**；需要時從官方權重自己匯出 |

### A2. 設計

- **混合式**：規則負責格式型個資（身分證、電話、email、卡號、帳號、密碼），模型只處理規則沒把握的方框（餘額、通知、姓名／地址、填寫頁欄位值）。
- encoder 的輸入是「方框文字 ＋ 版面脈絡（左邊的標籤、上方、欄標題、同列、頁首、位置）＋ 規則理由代碼」，做二元分類（是否遮）。
- 訓練資料：dev 生成器 seed 9001 的 3000 個場景（78.5k 個方框）。評估：dev.json（seed 20261213，41.7k 個方框）。

### A3. 結果

| 方法 | 評估集 | 總召回 | 一般金額保留 | 誤遮 | 延遲 |
|---|---|---|---|---|---|
| 規則（基線） | dev | 99.93% | 100%* | 0.00%* | < 10 ms |
| rbt3 混合 | dev（同分布） | 99.99% | 100% | 0.00% | 見 A4 |
| rbt3 混合，**留一版型**：bank_overview | 沒看過的版型 | 99.60%（規則 100%） | 100% | 0% | |
| 同上：card_bill | 〃 | 99.80%（規則 100%） | 100% | 0% | |
| 同上：shopping | 〃 | 100% | **98.54%**（規則 100%） | 1.84% | |
| 同上：broker_trade | 〃 | 100% | 99.49%（規則 99.66%） | 0.50% | |
| 同上：**pii_form** | 〃 | **72.69%**（規則 99.72%） | — | 0% | |
| 同上：chat_text | 〃 | 99.85%（規則 99.85%） | — | 0% | |
| Qwen2.5-1.5B 零樣本 | dev 前 80 個場景 | 79.9% | **31.6%** | **60.2%** | MPS p50 2.8 s／p95 6.8 s |
| Qwen3-0.6B 零樣本 | 〃 | 50.3% | 85.6% | 18.2% | MPS p50 0.64 s／p95 3.3 s |

\* 規則的數字是在本輪修正（網域誤判成通知）之後；修正前保留率是 99.85%，誤遮 0.13%。

留一版型的意思是：訓練時排除該版型，評估只用該版型。注意規則本身曾在 dev 的所有版型上調參，所以規則的數字偏樂觀；這項比較的用途是看「模型會不會泛化」，不是「模型和規則誰好」。

**解讀：**

- dev 同分布的 99.99% **沒有參考價值**，因為訓練和評估出自同一套範本。
- 留一版型的 pii_form 才是關鍵：填寫頁欄位值召回 1.2%（規則 98.4%），姓名／地址 74.6%（規則 100%）。原因是混合式讓模型**有權推翻規則的非格式型遮罩**（例如 FORM_PAGE_INPUT），而模型從沒看過這種頁面。
- 小型 LLM 零樣本：沒有範本偏誤，但能力不足，會把大量一般金額也遮掉，而且延遲不可接受。

### A4. 延遲（rbt3 ONNX，ONNX Runtime CPU，原生；瀏覽器 WASM 預估再慢 1.5–3 倍）

| 權重 | 大小 | 40 框 | 120 框 | 400 框 |
|---|---|---|---|---|
| fp32，1 執行緒 | 147 MB | 458 ms | 1344 ms | 4674 ms |
| int8，4 執行緒 | **37 MB** | 234 ms | 693 ms | 3687 ms |

量測時 OCR 實測同時在跑，數字偏高，但量級的結論不變。即使只把「規則沒把握的方框」送進模型，dev 中仍有 43–94% 的方框會被送進去（金融頁上滿是數字）。逐框做句對編碼不可行，要改成整頁一次編碼（token classification），或者只送 UNKNOWN_* 和 NO_RULE 的少數方框。

### A5. 建議的下一步

1. **改成只能「加遮」的聯集**：最終遮罩 = 規則遮罩 ∪ 模型遮罩，模型不得推翻任何規則遮罩。這樣召回不會低於規則，代價只在誤遮與一般金額保留，可以直接量。
2. **訓練資料要多樣化**：不能只用單一生成器。需要多位獨立撰寫者的生成器（holdout-A 和 B 已污染，不可用），或者授權明確的真實 UI 截圖語料，再加上 OCR 雜訊。
3. **模型形式**：改用整頁 token classification（layout-aware、輸入框座標），一次推論涵蓋所有框，目標是 400 框 < 100 ms（WebGPU）。候選：Multilingual-MiniLM（MIT）、rbt3 加上 2D 位置嵌入。
4. 驗收只在 holdout-C 上做一次（PM 指示：語意模型完成後才解凍）。

## B. WebGPU OCR 引擎（ADR-005 (d)）

### B1. 候選與授權

PP-OCRv5 mobile_det、mobile_rec、server_rec：用 **PaddlePaddle 官方 Hugging Face 的 ONNX**（`PaddlePaddle/PP-OCRv5_*_onnx`），授權 **Apache-2.0**，支援簡體、繁體、英文、日文。執行環境用 onnxruntime-web 1.31（MIT）。權重放在暫存區。

### B2. 延遲：1080p 合成畫面，416 字，60 個偵測框；Chrome headless，M5，10 次

| 引擎 | 執行後端 | p50 | max | 偵測 | 辨識 | 值辨識正確 |
|---|---|---|---|---|---|---|
| **PP-OCRv5 mobile** | **WebGPU** | **391 ms** | **399 ms** | 165 ms | 182 ms | 30/30 |
| PP-OCRv5 mobile | WASM，4 執行緒 | 981 ms | 1286 ms | 299 ms | 623 ms | 30/30 |
| PP-OCRv5 mobile | WASM，1 執行緒 | 1949 ms | 2352 ms | 601 ms | 1289 ms | 30/30 |
| tesseract.js（前端實測，ADR-010 補充） | WASM，6 個 worker | p95 ≈ 2.0 s | | | | 16px 時把「訂單」讀成「BE」 |
| PP-OCRv5 server_rec | WebGPU | 逾時（> 10 分鐘） | | | | 疑似每種輸入形狀都要重新編譯 shader；不建議 |

- 前後處理（JS 端的正規化、連通元件、CTC 解碼）約占 45 ms。初始化（模型下載與編譯）不算在內，應在 S2 自檢時完成。
- 未在 WebGPU 上驗證的：Windows／Intel 內顯、Safari。社群回報過 ORT-web 的 q4f16 在 Apple GPU 有 kernel 錯誤，所以我們用 fp32 的官方模型。

### B3. 繁中 12–16px 辨識與字框精度（bench.mjs，PP-OCRv5 mobile，ORT CPU，與 WebGPU 同一份 fp32 權重）

| 條件 | 11px | 12px | 16px | 完全正確率（12px） |
|---|---|---|---|---|
| 1080p 1x 端到端／像素外露 0 | 100／100 | 100／100 | 100／100 | 99–100% |
| 4K 2x | 100／100 | 100／100 | 100／100 | 99% |
| 2880×1800 2x | 100／100 | 100／100 | 100／100 | 97.9% |
| s×dpr=0.75（低於門檻） | 100／≥ 99 | 100／100 | 100／≥ 97.9 | 86.5–92.7% |
| （對照）tesseract，1080p 1x，行內片段 | 87.5–90.6 | 97.9–99.0 | 100 | 44.8–59.4% |

- PP-OCR 的偵測框天生就是**片段式**的（「臺中市中正區中山路221號」是一個框，標籤和值分開），正好符合 contracts v0.7，不需要另外合併。
- 字框比字形高約 1.4 倍（偵測時有外擴），所以**沒有墨水校正也沒有像素外露**。代價是遮罩面積比較大，誤遮面積待 §5 的完整校準時一起量。
- 實測期間發現並修正的 policy 問題：
  - 標籤字高上限原本寫死 22px，PP-OCR 的框較高，標籤因此失效 → 改成 28，並依 dpiScale 正規化。
  - 「@」前後的空白。

### B4. 建議

1. 網頁版 OCR 改用 **PP-OCRv5 mobile_det + mobile_rec，跑 onnxruntime-web 的 WebGPU**。沒有 WebGPU 的機器，退回 WASM 4 執行緒（約 1 s）；在 S2 自檢時就要判斷，不達標就擋下（ADR-005 §5）。
2. 前端可以直接參考 `tests/routing-recall/ocr-boundary/webgpu/harness.html` 的前後處理（偵測：DB 門檻 0.3 ＋ 連通元件 ＋ 外擴 1.5；辨識：高 48、依寬度分批、CTC 貪婪解碼）。`dict.json` 要由官方 inference.yml 轉出，這一步要放進資產建置流程。
3. 模型大小：det 4.6 MB、rec 15.8 MB（fp32，未壓縮），合計約 20 MB，**比 tesseract 大**（chi_tra＋eng best_int 的 gz 合計約 4.5 MB）。首次載入要多下載約 15 MB，可以靠快取與 gzip 傳輸緩解，或者評估 rec 的 int8 量化（量化後要重新驗證召回）。
4. 待前端驗證的：
   - 帶狀並行 ＋ 變動區域（ADR-005 a、b′）在 WebGPU 下是否還需要；
   - 真實 App 截圖的召回；
   - Windows Chrome 與 Intel 內顯。

## C. 進度與恢復（2026-12-14 休眠前）

### 目前狀態
- **沒有任何訓練或評估在執行中**，所以不需要 checkpoint。第一輪的結果都已寫進本文件。
- 第一輪結果的原始 JSON（不含權重）已搬進 repo：`tests/routing-recall/semantic/results-round1/`。
- 已交付：
  - 前端整合參考：`docs/architecture/ppocr-v5-web-reference.md`（含權重 SHA-256）。
  - ADR-004 報告：`docs/acceptance/ocr-boundary-adr004-2026-12-14.md`。
- 以下暫存檔都可以重建，遺失也不影響結論：
  - 暫存目錄 `/private/tmp/claude-501/s/935464181177/scratchpad/` 下的 `semvenv/`（Python 環境）、`hf/`（下載的權重快取）、`models/`（微調權重）、`ppocr/`（PP-OCR 權重）、`train.jsonl`、`devset.jsonl`。
  - 這個目錄在重開機或定期清理時可能被清空，休眠不會。

### 從零恢復（醒來後如果暫存區被清掉）
```bash
S=<暫存目錄>
uv venv $S/semvenv --python 3.12 && VIRTUAL_ENV=$S/semvenv uv pip install torch transformers onnxruntime onnx onnxscript optimum accelerate opencv-python-headless pyclipper pyyaml
pnpm exec tsx tests/routing-recall/semantic/dump.ts $S/train.jsonl --seed 9001 --count 3000
pnpm exec tsx tests/routing-recall/semantic/dump.ts $S/devset.jsonl --file datasets/synthetic/out/dev.json
# PP-OCR 權重：依 docs/architecture/ppocr-v5-web-reference.md §1 的固定 URL 下載並驗證 SHA-256，再由 rec 的 yml 產生 dict.json
(cd tests/routing-recall/ocr-boundary && npm install)
```
- 第一輪每個實驗都可以單獨重跑：`train_encoder.py`、`llm_zeroshot.py`、`latency_onnx.py`。全部只讀 dev，各自寫出 result JSON，沒有長時間的狀態。
- MPS 中斷的影響：`train_encoder.py` 一次只跑一個 epoch、約 10 分鐘，沒有中途 checkpoint，中斷就整個重跑。**第二輪的訓練腳本必須每 N 步存一次 checkpoint（model、optimizer、scheduler、RNG），並且支援 `--resume`**，這要在開始長時間訓練之前先做好。

### 下一步（依 ADR-013 的優先順序）
1. **前端接上 PP-OCRv5 之後**，用 `bench.mjs --adapter=web` 驗證端到端與像素外露（bench 已支援新的 `pageToBoxes(page, ox, oy, nextId)` 簽章）。注意：前端的轉接器會改吃 PP-OCR 的輸出，所以 bench 也要加一條路徑，把 PP-OCR 的結果餵給 apps/web 的轉接器，這一步要等看到前端實作後再接。
2. **語意模型第二輪**（還沒開始）：
   - a. 多來源訓練資料：請 2–3 位新的獨立撰寫者（不看 policy、dev、任何 holdout）各寫一個**訓練用**生成器。版型與 holdout-C 的撰寫者互不重疊；holdout-C 繼續凍結。
   - b. 模型：整頁 token classification（每個框一個 token 群，輸入框座標），以 rbt3 或 Multilingual-MiniLM 為底，目標 400 框 < 100 ms（WebGPU）。
   - c. 決策：規則遮罩 ∪ 模型遮罩（只能加遮）。指標要看召回增益，以及一般金額保留與誤遮的代價。
   - d. 驗證：留一「生成器」交叉驗證（比留一版型更嚴格）。最後只在 holdout-C 上驗收一次。
   - e. 訓練腳本先補上 checkpoint 和 resume（見上）。
3. **墨水停止縫隙 G 與門檻**：用真實系統字型（PingFang TC／Noto Sans TC 等）、深淺主題、低對比，量各種組合的外露與誤遮面積（bench 已支援 `BENCH_COLORS=all`）。

## D. 第二輪（2026-12-14 起，進行中）

### 決定（PM 核准，2026-12-14）
- **訓練來源**：
  - 標註者 A、B 的生成器以新 seed 產生（A：5101，B：5201）。兩者已失效（ADR-009，已同步更新狀態說明），原 seed（20261213、777001）由 `tests/routing-recall/semantic/dump_pages.ts` 擋下，用了會直接報錯。
  - 新的獨立撰寫者 train-x、train-y（只讀過標註指引、schema、fake.ts）。
  - holdout-C 的生成器永遠不讀。
- **評估**：
  - dev 生成器排除在訓練之外，dev.json 對模型而言是沒看過的生成器。
  - 但規則是在 dev 上調的（規則召回 99.93%），所以 dev 主要量得到**加遮的代價**：誤遮、一般金額保留。
  - **增益**另外用訓練來源之間的留一生成器交叉驗證來量（新 seed）。兩者分開列。
- **決策**：規則遮罩 ∪（模型機率 ≥ 門檻）。模型只能加遮。
- **GPU 負載**：前端的 WebGPU 效能量測優先；每次訓練都註明當時有沒有其他 GPU 負載。

### 工具
- `dump_pages.ts`：多來源整頁 JSONL（一行一頁，含規則判定與理由代碼）。
- `train_page.py`：整頁模型。
  - 一個 token 是一個 OCR 方框；共 8.2M 參數。
  - 方框文字經 rbt3 詞嵌入 PCA 到 256 維，再過 1 層 transformer。
  - 加上版面嵌入，再過 4 層整頁 transformer，注意力帶相對位置偏置。
  - checkpoint 與 `--resume`：模型、optimizer、scheduler、步數，以及 CPU、MPS、Python、NumPy 亂數狀態；原子寫入。
  - 實測：在第 13 步中斷後恢復，與不中斷的最終權重最大差 3e-5（MPS 浮點誤差）。
- `latency_page.py`：ONNX 匯出（fp32、int8），量 400 框延遲。

### E. 規則漏遮分流與規則修正（ADR-014，2026-12-14）

**分流**（`tests/routing-recall/semantic/triage_misses.py`，用文字、左鄰、上方、欄標題做啟發式分類，數字是近似值）：
- 舉例與修規則只看規則調參集：x seed 7301、y seed 7401。
- 交叉驗證集（6301／6401）只輸出計數。

| 調參集 | 漏遮 | (a) 邊界 | (b) 格式型真漏 | (c1) 有標籤 | (c2) 只能靠語意 | 指引 v2 明列的格式型召回 |
|---|---|---|---|---|---|---|
| train-x | 1192 | 289 | 11 | 122 | 770 | 99.27% |
| train-y | 3431 | 342 | **773** | 349 | 1967 | **77.99%** |

(a) 的裁定已寫進 ADR-014 與標註指引 v3。

**修正內容**（`packages/privacy-core/src/policy/`；理由代碼新增 `ID_FOREIGN_FORMAT`、`PLATE_PATTERN`、`CODE_CELLS`）：
- 遮蔽後的殘留碼：`••••8172`、`ending 1403`、`...1015`、`DV0***555`。
- 外國身分號碼：SSN／ITIN，含 `•••-••-3580`。
- 北美電話格式。
- OCR 截斷的 email。
- 車牌。
- 手機條碼。
- 10–20 碼數字，涵蓋付款條碼。
- 使用者名稱方框（如 `mei_lin21`）。
- 「Account 8491756」、「42191333: 姓名」。
- 句中驗證碼與 PIN。
- 密碼欄的值可以是純數字。
- 驗證碼逐格輸入，部分輸入也算。
- 備用碼清單。
- 欄標題是個資標籤時，沿欄往下遮（同質欄、對齊、不穿過鍵值式標籤）。
- 兩欄式「標籤欄｜值欄」優先取同列右側的值。
- 詞彙表：學號、員工編號、病歷號、戶號、常客、UID、會員卡、Buyer account、SSN／ITIN、護照、Surname／Given names、診斷類、車牌類，以及 ADR-014 的餘額詞彙。
- 新增 4 組單元測試；privacy-core 232 項全綠。

**驗證**（規則驗證集 x 7311、y 7411，修正前後對照）：
- 驗證集量了兩次：第一次通過後，我因為單元測試發現「Dial-in」誤遮而再修一次，所以重量。第二次的修正不是依驗證集的結果做的。

| 驗證集 | 版本 | 總召回 | 格式型召回（指引 v3） | 格式型召回（指引 v2 明列） | 一般金額保留 | 誤遮 |
|---|---|---|---|---|---|---|
| train-x | 修正前 | 78.51% | 93.21% | 99.28% | 85.92% | 2.76% |
| train-x | **修正後** | **86.90%** | **99.88%** | 99.88% | 85.92% | 3.00% |
| train-y | 修正前 | 67.79% | 71.84% | 79.21% | 84.71% | 4.57% |
| train-y | **修正後** | **81.18%** | **99.30%** | 99.81% | 84.77% | 4.65% |

- dev（dev 生成器裡沒有 ADR-014 影響的項目，v2 與 v3 的標註相同）：總召回 99.93%、誤遮 0.00%，修正前後相同，沒有退步。
- **另外要注意**：新生成器上，一般金額保留只有約 85%，誤遮 3–4.7%，修正前後差不多。這是規則原本就有的過擬合（例如 `UNKNOWN_AMOUNT_DEFAULT_MASK` 預設遮），這一輪沒有處理。
- 剩下的漏遮幾乎都是 (c2) 情境型：句中人名、通知、填寫頁的值、無標籤餘額。這是模型要補的部分。
- holdout-C 是依指引 v2 標註的，凍結期間不能重新標註。驗收時要另外列出 v3 新增類別的影響。

### F. 第二輪模型實驗：狀態（2026-12-14 15:45）

- **已就緒**：
  - 資料已用 ADR-014 規則重新匯出：訓練 A／B／x／y 各 3000 頁；評估 dev.json 加上 A／B／x／y 新 seed 各 600 頁。
  - 實驗清單在 `tests/routing-recall/semantic/run_round2.sh`：主模型、4 折留一生成器、2 個多樣性消融、不含規則輸入的消融。可以中斷，以 checkpoint 接續。
- **前導結果**（舊規則資料，A＋B 訓練，評估 dev）：閾值 0.9 時，dev 召回不變（99.93%），一般金額保留 99.90%，誤遮 0.02%。也就是在規則已經接近完美的分布上，加遮的代價很小。
- **暫停中**：PM 裁定 (B)。QA 和前端在追網頁版捲動情境的外露，那個問題和時序有關，所以 GPU 與大量 CPU 工作都讓出，等 PM 通知才開始。
- **ONNX 匯出**：第一次匯出失敗（in-place `|=` 不支援），已改寫，還沒重跑；延遲量測（400 框，目標 < 100 ms）等機器空出來再做。
- **GPU 使用紀錄**：見暫存區 `r2/gpu-log.txt`。前導實驗之後沒有任何訓練與他人量測重疊；第一個前導實驗的起始時間和前端的 WebGPU 量測重疊，已請前端作廢那段數字。

### G. 捲動外露修正：OCR 漏空白與 fail-closed（PM 指派，2026-12-14）

**原因**：OCR 漏讀空白時，`Tel0947569261` 的字母和數字黏在一起，先命中帳號樣式（`[A-Z]{1,3}\d{8,}`），沒有被判成手機。接著第 2 步只要看到上一行或左側出現「Invoice／訂單／代號」這類非敏感編號標籤，就判 keep，整支手機號碼外露。

**修正**（`packages/privacy-core/src/policy/`）：
- (a) `detectPattern`：第一次比對沒命中，或只命中帳號類時，在字母和數字的交界補上空白後再比一次（「Tel 0947569261」「ID A123456789」）。命中手機、市話、身分證、卡號、email 時，以該類別為準。身分證本身（A123456789）在第一次比對就會命中，不會被拆開。
- (b) fail-closed：刪除「非敏感編號標籤推翻格式型比對」的 keep。0800／080x 免付費專線是標註指引明列不遮的項目，所以保留，但改用獨立的理由代碼 `TOLL_FREE_NUMBER`；而且只比對 080x 開頭的完整號碼，不會吃到 09 開頭的手機。
- (c) 範圍：這類 keep 原本只用在格式型比對上，(b) 刪除之後，「上一行出現過標籤」就生效的路徑已經不存在。
- 單元測試：13 種變體，包括 Tel／Tex／Mail／TeI／Mobile／電話、+886、連字號、IDA…、Card…，搭配 5 種上一行內容，以及 Invoice 推翻帳號樣式的反例。privacy-core 248 項全綠。

**影響**：
- 規則驗證集（7311／7411）與交叉驗證集（6301／6401），交叉驗證集只看計數：

| 資料集 | 總召回 前 → 後 | v3 格式型 前 → 後 | 誤遮 前 → 後 |
|---|---|---|---|
| x 驗證集 | 86.90 → 86.92% | 99.88 → **99.94%** | 3.00 → 3.76% |
| y 驗證集 | 81.18 → 81.18% | 99.30 → **99.30%** | 4.65 → 5.02% |
| x 交叉驗證 | 86.27 → 86.31% | 99.37 → 99.49% | 2.94 → 3.71% |
| y 交叉驗證 | 80.94 → 80.94% | 99.24 → 99.24% | 4.62 → 4.98% |

- dev：召回 99.93 → 99.94%，**誤遮 0.00 → 0.25%**（83 個方框）。全部是購物頁的 14 碼訂單編號：77 個被判為帳號樣式，6 個剛好通過 Luhn 而被判為卡號。這是 fail-closed 刻意付出的代價。
- **網頁端確認**（前端回報）：用 staging 設定跑 QA 的正式 harness，split ×3、scroll ×3 外露全部是 0 px；密集頁上 classify 加 policy 合計約 50 ms，沒有拖慢。最終由 QA 用凍結的程式碼重跑驗收。
