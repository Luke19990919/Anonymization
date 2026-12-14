// BAD: onnxruntime-web used without wasmPaths; the WASM source is left to bundler/library defaults (W7)
import * as ort from 'onnxruntime-web/jspi'; // expect: ocr-self-hosted

export async function load(origin: string) {
  ort.env.wasm.numThreads = 1;
  return ort.InferenceSession.create(new URL('/ocr/ppocr/det.onnx', origin).href, { executionProviders: ['webgpu'] });
}
