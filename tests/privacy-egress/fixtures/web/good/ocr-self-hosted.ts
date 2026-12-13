// GOOD: OCR assets served same-origin; room ID read from the fragment
import { createWorker } from 'tesseract.js';

export async function ocr() {
  return createWorker('eng+chi_tra', 1, {
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr/core/',
    langPath: '/ocr/lang/',
  });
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
