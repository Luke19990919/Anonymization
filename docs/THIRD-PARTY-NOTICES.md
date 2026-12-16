# 第三方聲明（網頁版 dist 散布的第三方檔案）

依 ADR-008（相依套件與授權政策），以及 PM 2026-12-16 的裁定：**我們散布出去的每一個第三方檔案，都要附上對應的授權文字**。這是正式建置一律要做的，不受模型旗標控制；唯一例外是語意模型本身受旗標控制，它的授權檔也就跟著旗標。授權全文都取自套件本身附的檔案，或 repo 內的 `apps/web/licenses/`，不連網下載。

## 盤點（2026-12-16，正式建置的 dist）

| dist 裡的檔案 | 第三方內容 | 授權 | dist 裡附的授權文字 |
|---|---|---|---|
| `assets/analysis.worker-*.js` | onnxruntime-web 1.31.1 的 JS（打包進 worker） | MIT（Microsoft） | `licenses/onnxruntime-LICENSE.txt` |
| `assets/ort-wasm-simd-threaded.jspi-*.wasm` | ONNX Runtime 1.31.1 的 wasm，內含 Eigen、abseil、protobuf、XNNPACK 等第三方程式碼 | MIT，加上各第三方程式碼的授權 | `licenses/onnxruntime-LICENSE.txt`、`licenses/onnxruntime-ThirdPartyNotices.txt` |
| `assets/*.js`（頁面腳本） | Vite 注入的 modulepreload polyfill | MIT（VoidZero Inc. and Vite contributors） | `licenses/vite-LICENSE.txt` |
| `ocr/ppocr/det.onnx`、`rec.onnx`、`dict.json` | PaddleOCR PP-OCRv5 mobile 的 det 和 rec 模型、字典 | Apache-2.0，**有修改** | `ocr/LICENSE-Apache-2.0.txt`、`ocr/NOTICE.txt` |
| `semantic/page.fp16.onnx`、`vocab.txt`（只在模型旗標開啟時） | hfl/rbt3（Chinese-BERT-wwm，RBT3） | Apache-2.0，**有修改** | `semantic/LICENSE-Apache-2.0.txt`、`semantic/NOTICE.txt` |
| 總表 | — | — | `licenses/THIRD-PARTY-NOTICES.txt` |

不在 dist 裡的套件：
- `@anon/privacy-core` 是我們自己的程式碼。
- happy-dom、vitest、typescript、js-yaml、wrangler 只在建置和測試時使用，不會散布。
- onnxruntime-web 的相依套件 protobufjs、flatbuffers、long、guid-typescript、platform 沒有被打包進 dist。我們用的是 `onnxruntime-web/jspi` 這個自帶完整程式的建置，已經檢查過 dist，裡面沒有這些套件。

## 各項說明

### ONNX Runtime Web（MIT）

- npm 套件 onnxruntime-web 1.31.1 **本身沒有附 LICENSE，也沒有 ThirdPartyNotices**，`package.json` 只寫 `"license": "MIT"`。
- 所以 `apps/web/licenses/onnxruntime/` 的兩個檔，是從同一個專案的 Python wheel（onnxruntime 1.32.0）原樣複製的。版本和我們用的 1.31.1 差一個小版號，MIT 本文相同；ThirdPartyNotices 可能多或少列幾項，但只會多不會漏的可能性較高。
- **PM 裁定（2026-12-16）：staging 階段先接受 1.32.0 的檔案。** staging 在 Access 後面，只處理假資料。這份清單取自 onnxruntime 1.32.0，可能和 1.31.1 有些微差異。**公開上線前要換成 1.31.1 的原檔。** 換檔要從官方 repo 下載，需要使用者核准，已列進 PM 的公開上線前待辦。
- 升級 onnxruntime-web 時，請用同版本的 wheel 更新這兩個檔。說明寫在 `apps/web/licenses/onnxruntime/README.md`。

### PaddleOCR PP-OCRv5（Apache-2.0，有修改）

- 上游：github.com/PaddlePaddle/PaddleOCR。ONNX 檔取自 Hugging Face 的 PaddlePaddle 組織，用固定的 revision 下載，並以 SHA-256 驗證（`apps/web/scripts/fetch-ocr-models.mjs`）。
- 修改，照實寫在 `apps/web/licenses/ocr/NOTICE.txt`：
  - rec.onnx 在圖的輸出端接上 ArgMax 和 ReduceMax（`fuse-argmax.mjs`），權重不變；
  - dict.json 是把上游 inference.yml 的字典轉成 JSON，字元不變；
  - det.onnx 未修改。

### hfl/rbt3（Apache-2.0，有修改）

| 項目 | 內容 |
|---|---|
| 上游 | huggingface.co/hfl/rbt3；github.com/ymcui/Chinese-BERT-wwm |
| 授權查證 | PM 2026-12-16：model card 的 metadata 是 apache-2.0；上游 LICENSE 是標準的 Apache 2.0；沒有 NOTICE 檔，也沒有非商用限制 |
| 修改 | 微調成逐框的頁面分類模型（畫面去識別化），匯出成 ONNX，再轉成 fp16。vocab.txt 是上游原檔，沒有修改 |
| 授權檔 | `apps/web/licenses/semantic/NOTICE.txt`，加上共用的 Apache 全文。只在模型旗標開啟時，由 `fetch-semantic-model.mjs` 和模型一起放進 `/semantic/` |

上游作者請使用者引用：

- Yiming Cui, Wanxiang Che, Ting Liu, Bing Qin, Ziqing Yang. *Pre-Training With Whole Word Masking for Chinese BERT.* IEEE/ACM Transactions on Audio, Speech, and Language Processing, 29, 2021.
- Yiming Cui, Wanxiang Che, Ting Liu, Bing Qin, Shijin Wang, Guoping Hu. *Revisiting Pre-Trained Models for Chinese Natural Language Processing.* Findings of EMNLP 2020.

### Apache-2.0 全文

`apps/web/licenses/Apache-2.0.txt` 是 Apache License 2.0 條款（第 1–9 節）的全文，複製自 typescript 5.9.3 套件附的 LICENSE.txt。條款和 apache.org 的版本相同，只是排版不同，也不含「如何套用」附錄。

## 建置怎麼保證

- `apps/web/scripts/collect-licenses.mjs`：每次 `assets`、`dev`、`build` 都會執行，把上述授權檔放進 `public/ocr/` 和 `public/licenses/`。`public/licenses/` 是產生出來的檔案，不提交。
- `collect-licenses.mjs --check dist`：接在 `build` 和 `check:dist` 的最後。dist 只要缺少任何一個授權檔，就讓建置失敗；如果有 `semantic/`，也會檢查語意模型的授權檔。
- 授權檔裡的網址都不寫成 `//host` 的形式，以免被 `check-dist-cdn` 誤判為 CDN 網址。我們改的是自己的文字，沒有放寬那個檢查。
