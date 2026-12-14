// BAD: wasmPaths set, but not provably same-origin (W7)
import * as ort from 'onnxruntime-web';

export function fromParam(base: string): void {
  ort.env.wasm.wasmPaths = base; // expect: ocr-self-hosted
}

export function crossOrigin(): void {
  ort.env.wasm.wasmPaths = { wasm: new URL('ort.wasm', 'https://assets.example.test/') }; // expect: ocr-self-hosted
}

export function protocolRelative(): void {
  ort.env.wasm.wasmPaths = '//assets.example.test/ort/'; // expect: ocr-self-hosted
}

let mutable = '/ocr/ort/';
export function notConst(): void {
  mutable = location.hash;
  ort.env.wasm.wasmPaths = mutable; // expect: ocr-self-hosted
}

export async function dynamicUnset() {
  const m = await import('onnxruntime-web/webgpu');
  return m.env.wasm.numThreads;
}
