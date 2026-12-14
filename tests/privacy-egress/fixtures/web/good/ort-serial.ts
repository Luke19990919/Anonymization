// GOOD: sessions awaited one after another; only the dictionary download runs in parallel
import * as ort from 'onnxruntime-web/jspi';

const opts = { executionProviders: ['webgpu'] };

export async function load() {
  ort.env.wasm.wasmPaths = '/ocr/ort/';
  const dict = fetch('/ocr/ppocr/dict.json').then((r) => r.json());
  const det = await ort.InferenceSession.create('/ocr/ppocr/det.onnx', opts);
  const rec = await ort.InferenceSession.create('/ocr/ppocr/rec.onnx', opts);
  const [words] = await Promise.all([dict, Promise.resolve(det)]);
  return { det, rec, words };
}
