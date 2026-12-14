// GOOD: onnxruntime-web WASM served same-origin; room ID read from the fragment
import * as ort from 'onnxruntime-web/jspi';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm?url';

export function initAsset(): void {
  ort.env.wasm.wasmPaths = { wasm: wasmUrl };
}

const ORT_DIR = '/ocr/ort/';
export function initDir(): void {
  ort.env.wasm.wasmPaths = ORT_DIR;
}

export function initMeta(): void {
  ort.env.wasm.wasmPaths = { wasm: new URL('./ort-wasm-simd-threaded.jspi.wasm', import.meta.url).href };
}

export function initOrigin(): void {
  ort.env.wasm.wasmPaths = `${self.location.origin}/ocr/ort/`;
}

export function roomFromFragment(): string | null {
  return new URLSearchParams(location.hash.slice(1)).get('room');
}

export async function turnViaPost(base: string, room: string) {
  return fetch(`${base}/turn-credentials`, { method: 'POST', body: JSON.stringify({ room }) });
}

export function viewerLink(origin: string, room: string): string {
  return `${origin}/view.html#room=${room}`;
}
