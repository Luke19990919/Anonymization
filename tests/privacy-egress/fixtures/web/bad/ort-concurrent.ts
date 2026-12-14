// BAD: WebGPU InferenceSessions created concurrently (W8)
import * as ort from 'onnxruntime-web/jspi';
import { InferenceSession } from 'onnxruntime-web/jspi';

const opts = { executionProviders: ['webgpu'] };

export async function both() {
  ort.env.wasm.wasmPaths = '/ocr/ort/';
  const [det, rec] = await Promise.all([ // expect: ort-session-serial
    ort.InferenceSession.create('/ocr/ppocr/det.onnx', opts),
    ort.InferenceSession.create('/ocr/ppocr/rec.onnx', opts),
  ]);
  return { det, rec };
}

export async function mapped(urls: string[]) {
  return Promise.allSettled(urls.map((u) => InferenceSession.create(u, opts))); // expect: ort-session-serial
}
