import type { Rect, TextBox } from '@anon/privacy-core';
import { createScheduler, createWorker, type Page, type Scheduler } from 'tesseract.js';
import { mergeLine, type RawLine } from './words';
import { inkProfile, keepBox, overlapFromProfile, planRegion, sum, type Area, type OcrRegion } from './bands';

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

/** ADR-005：N = min(hardwareConcurrency − 1, 6)，至少 1。 */
export function poolSize(hc: number | undefined): number {
  return Math.max(1, Math.min((hc ?? 2) - 1, 6));
}

export type OcrPool = { scheduler: Scheduler; size: number };

/** 在（我們自己的）Web Worker 內建立 N 個 tesseract worker（各自是同源的巢狀 worker）。 */
export async function createOcrPool(langs: string, size: number): Promise<OcrPool> {
  const { workerPath, corePath, langPath } = ocrPaths(self.location.href);
  const scheduler = createScheduler();
  const workers = await Promise.all(
    Array.from({ length: size }, () =>
      createWorker(langs.split('+'), 1, {
        workerPath,
        corePath,
        langPath,
        workerBlobURL: false,
        gzip: true,
        logger: () => {},
        errorHandler: () => {},
      }),
    ),
  );
  for (const w of workers) scheduler.addWorker(w);
  return { scheduler, size };
}

const toRect = (b: { x0: number; y0: number; x1: number; y1: number }, dx: number, dy: number): Rect => ({
  x: b.x0 + dx,
  y: b.y0 + dy,
  w: b.x1 - b.x0,
  h: b.y1 - b.y0,
});

/** tesseract 結果 → 以行分組的 word（座標加上 (offsetX, offsetY)）。合併在去重之後做（words.ts）。 */
export function pageToLines(page: Page, offsetX: number, offsetY: number): RawLine[] {
  const lines: RawLine[] = [];
  for (const block of page.blocks ?? []) {
    for (const para of block.paragraphs) {
      for (const line of para.lines) {
        lines.push({
          lineHeight: line.bbox.y1 - line.bbox.y0,
          words: line.words.map((w) => ({
            text: w.text,
            rect: toRect(w.bbox, offsetX, offsetY),
            confidence: w.confidence,
            symbols: (w.symbols ?? []).map((s) => ({ text: s.text, rect: toRect(s.bbox, offsetX, offsetY) })),
          })),
        });
      }
    }
  }
  return lines;
}

function crop(src: OffscreenCanvas, a: Area): OffscreenCanvas {
  const w = a.x1 - a.x0;
  const h = a.y1 - a.y0;
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d', { alpha: false });
  if (!g) throw new Error('no_2d_context');
  g.drawImage(src, a.x0, a.y0, w, h, 0, 0, w, h);
  return c;
}

/**
 * 對多個更新範圍做並行帶狀 OCR。每個範圍依墨水量切成帶狀後全部丟進 scheduler，由閒置的 worker 平行處理。
 * 回傳與各範圍相交的新框：各帶狀只保留核心區內的 word（幾何去重），之後才依行合併。
 */
export async function recognizeAreas(
  pool: OcrPool,
  src: OffscreenCanvas,
  rgba: Uint8Array,
  areas: readonly Area[],
  nextId: () => string,
): Promise<TextBox[]> {
  const profs = areas.map((a) => inkProfile(rgba, src.width, a));
  // 重疊量 ≥ 量到的最大字行高；帶狀數依墨水量分配，總數約等於 worker 數
  const overlap = Math.max(...profs.map((p) => overlapFromProfile(p)));
  const mass = profs.map((p) => sum(p) + 1);
  const total = mass.reduce((x, y) => x + y, 0);
  const regions: OcrRegion[] = areas.map((a, i) =>
    planRegion(a, src.width, src.height, Math.max(1, Math.round((pool.size * mass[i]!) / total)), overlap, profs[i]!),
  );
  const jobs = regions.flatMap((region) =>
    region.bands.map(async (band, i) => {
      const img = crop(src, band.ocr);
      const res = await pool.scheduler.addJob('recognize', img, {}, { blocks: true, text: false });
      // 先以 word 為單位做帶狀去重（核心區歸屬），再合併成 TextBox
      return pageToLines(res.data, band.ocr.x0, band.ocr.y0).map((l) => ({
        ...l,
        words: l.words.filter((w) => keepBox(w.rect, band, region, i === 0, i === region.bands.length - 1)),
      }));
    }),
  );
  return (await Promise.all(jobs)).flat().flatMap((l) => mergeLine(l, nextId));
}
