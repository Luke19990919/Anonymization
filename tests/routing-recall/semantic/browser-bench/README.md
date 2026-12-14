# 語意整頁模型的瀏覽器延遲 bench

onnxruntime-web 1.31.1（與 apps/web 同版），用 playwright-core 啟動系統 Chrome（參數同 strict-e2e.mjs）。

**模型與 ORT 檔不進 repo**。使用前把這個資料夾複製到 scratchpad，並放入：
- `ort/`：`apps/web/node_modules/onnxruntime-web/dist/` 的 `ort.all.min.mjs` 與 `ort-wasm-simd-threaded*.{mjs,wasm}`
- `models/fp32.onnx`、`models/int8.onnx`：`latency_page.py` 的輸出

指令：
- `node bench.mjs`：量 WebGPU／WASM 的 p50／p95，寫入 `bench-result.json`。
- `node bench.mjs --loop --minutes 15`：持續負載。
- `node probe.mjs`：看節點分配到哪個 EP。

結果：`../results-round2/browser-latency.json`；說明見 `docs/acceptance/semantic-model-evaluation.md` §H.6。
