import type { TextBox } from '@anon/privacy-core';
import { createWorker, type Page, type Worker as TesseractWorker } from 'tesseract.js';

/** OCR 資產一律同源自架（ADR-002 §2），由 scripts/copy-ocr-assets.mjs 放到 public/ocr/。 */
export const OCR_BASE = '/ocr/';

export function ocrPaths(base: string): { workerPath: string; corePath: string; langPath: string } {
  const u = (p: string) => new URL(OCR_BASE + p, base).href;
  return {
    workerPath: u('worker.min.js'),
    // 目錄：tesseract 依 CPU 能力挑選 relaxedsimd／simd／一般的 *-lstm.wasm.js
    corePath: u('core/'),
    langPath: u('lang'),
  };
}

/** 在（我們自己的）Web Worker 內建立 tesseract；tesseract 會再開一個同源的巢狀 worker 跑 WASM。 */
export async function createOcr(langs: string): Promise<TesseractWorker> {
  const { workerPath, corePath, langPath } = ocrPaths(self.location.href);
  return createWorker(langs.split('+'), 1, {
    workerPath,
    corePath,
    langPath,
    workerBlobURL: false,
    gzip: true,
    logger: () => {},
    errorHandler: () => {},
  });
}

/** tesseract 結果 → TextBox[]（word 層級）。 */
export function pageToBoxes(page: Page): TextBox[] {
  const boxes: TextBox[] = [];
  let n = 0;
  for (const block of page.blocks ?? []) {
    for (const para of block.paragraphs) {
      for (const line of para.lines) {
        const lineH = line.bbox.y1 - line.bbox.y0;
        for (const w of line.words) {
          const text = w.text.trim();
          if (!text) continue;
          boxes.push({
            id: `w${n++}`,
            text,
            rect: { x: w.bbox.x0, y: w.bbox.y0, w: w.bbox.x1 - w.bbox.x0, h: w.bbox.y1 - w.bbox.y0 },
            confidence: Math.max(0, Math.min(1, w.confidence / 100)),
            fontPx: lineH,
          });
        }
      }
    }
  }
  return boxes;
}

export async function recognize(ocr: TesseractWorker, canvas: OffscreenCanvas): Promise<TextBox[]> {
  const res = await ocr.recognize(canvas, {}, { blocks: true, text: false });
  return pageToBoxes(res.data);
}
