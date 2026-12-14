// BAD: onnxruntime-web WASM pointed at a public CDN (W7)
import * as ort from 'onnxruntime-web/webgpu';

export function init(): void {
  ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/'; // expect: ocr-self-hosted
}

export const modelUrl = `https://huggingface.co/x/y/resolve/main/det.onnx`; // expect: ocr-self-hosted
