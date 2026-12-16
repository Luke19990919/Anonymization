# ONNX Runtime Web 的授權文字

dist 散布 onnxruntime-web 1.31.1 的 JS（打包進 analysis worker）和 wasm（`ort-wasm-simd-threaded.jspi.wasm`）。
wasm 內含 ONNX Runtime 本身，以及它的第三方程式碼（Eigen、abseil、protobuf、XNNPACK 等），所以要附 ThirdPartyNotices。

npm 套件 onnxruntime-web 1.31.1 本身沒有附 LICENSE 或 ThirdPartyNotices，`package.json` 只寫 `"license": "MIT"`。
這兩個檔是從同一個專案的 Python wheel（onnxruntime 1.32.0，`onnxruntime/LICENSE`、`onnxruntime/ThirdPartyNotices.txt`）原樣複製的，沒有連網下載。
升級 onnxruntime-web 時，請用同版本的 wheel 更新這兩個檔。

PM 裁定（2026-12-16）：staging 階段先接受 1.32.0 的檔案（Access 後面，只用假資料）。公開上線前要換成 1.31.1 的原檔；從官方 repo 下載需要使用者核准。
