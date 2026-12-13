/// <reference lib="webworker" />
/**
 * 分析 worker：PP-OCRv5（WebGPU，ADR-013）→ classify → planMasks → OffscreenCanvas 不透明遮蔽 → 遮罩抽樣驗證。
 * 原始影格只存在這個 worker 的記憶體裡；回傳給主執行緒的只有「遮蔽後」影像。
 * 任何例外都回報 rejected（fail closed），絕不回傳原始影像。
 *
 * ADR-005 b′（PP-OCR 版）：
 *  - 整張影格與上一幀逐位元組相同（compareTiles 全部未變）→ 沿用上一幀的文字框，不跑 det／rec。
 *  - 否則 det 整頁跑（形狀在一次分享中固定，不會觸發 shader 重編），rec 只跑裁切像素與上一幀不同的框。
 *  - 每一幀都對整頁文字框做完整的 classify 與 planMasks（不是 L1 快取放行）。
 *  快取只在記憶體，worker 結束（分享結束／終止）即清除。
 */
import {
  MaskPlanningError,
  classify,
  compareTiles,
  planMasks,
  toLuma,
  type MaskRect,
  type RejectReason,
  type TextBox,
} from '@anon/privacy-core';
import { p95 } from '../shared/release-status';
import { CONFIG } from '../shared/config';
import { blankColumnFn, createPpOcr, runDet, runRec, splitLongBox, timing, warmup, type PpOcr } from './ppocr';
import { RecCache, medianBoxHeight } from './rec-cache';
import { unreadableCandidates } from './unreadable';
import { analysisContext, paintMasks, verifyMasks } from './sanitize';
import { SELFTEST_TARGETS, drawSelftestScreen } from './selftest-screen';
import type { FromWorker, ToWorker } from './worker-protocol';

declare const self: DedicatedWorkerGlobalScope;

const TILE = 32;
let ocr: PpOcr | null = null;
let rawCanvas: OffscreenCanvas | null = null;
let outCanvas: OffscreenCanvas | null = null;
let idSeq = 0;
const nextId = () => `b${++idSeq}`;

/** 上一幀（只在記憶體）：像素與文字框，供整幀未變時沿用。 */
type Cache = { key: string; pixels: Uint8Array; boxes: TextBox[] };
let cache: Cache | null = null;
const recCache = new RecCache();
let lastBoxes: TextBox[] = []; // 只在量測建置使用（合成畫面除錯）

function post(m: FromWorker, transfer: Transferable[] = []): void {
  self.postMessage(m, transfer);
}

function sized(c: OffscreenCanvas | null, w: number, h: number): OffscreenCanvas {
  return c && c.width === w && c.height === h ? c : new OffscreenCanvas(w, h);
}

function ctx2d(c: OffscreenCanvas): OffscreenCanvasRenderingContext2D {
  const ctx = c.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!ctx) throw new Reject('PIPELINE_FAULT', true);
  return ctx;
}

class Reject extends Error {
  constructor(
    readonly reason: RejectReason,
    readonly fatal = false,
  ) {
    super(reason);
  }
}

type Analysis = {
  bitmap: ImageBitmap;
  masks: MaskRect[];
  mode: 'full' | 'incremental';
  ocrFraction: number;
  /** 讀不出字而整框遮蔽的框數（REC_UNREADABLE） */
  unreadable: number;
  /** 本次有跑 det（整頁分析）時才有：中位框高，行數 < 8 為 null（ADR-013 §7） */
  medianBoxH?: number | null;
};

/** PP-OCR 整頁：det → rec（沿用相同裁切的結果）→ TextBox（chars 不填：CTC 位置估不準，planMasks 退回遮整框）。 */
async function recognize(px: Uint8Array, luma: Uint8Array, w: number, h: number, useCache: boolean): Promise<{ boxes: TextBox[]; recomputed: number }> {
  if (!ocr || !rawCanvas) throw new Reject('PIPELINE_FAULT', true);
  const o = ocr;
  const src = rawCanvas;
  // 整行長框在字間空白切段，不壓縮（ppocr.ts splitLongBox）
  const det = (await runDet(o, px, w, h)).flatMap((b) => splitLongBox(b, blankColumnFn(luma, w, b)));
  const rec = (miss: typeof det) => runRec(o, src, miss);
  const { results, recomputed } = useCache ? await recCache.resolve(px, w, det, rec) : { results: await rec(det), recomputed: det.length };
  const boxes: TextBox[] = [];
  if (import.meta.env.VITE_PERF_PROBE === '1') lastBoxes = boxes;
  det.forEach((b, i) => {
    const r = results[i]!;
    // 讀不出字的框也保留：之後以 unknown_sensitive 整框遮蔽（unreadable.ts），不能當成沒有內容
    const rect = { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 };
    boxes.push({ id: nextId(), text: r.text, rect, confidence: r.confidence, fontPx: rect.h });
  });
  return { boxes, recomputed };
}

/** 對一張來源影像做完整分析與遮蔽。useCache=false 時一律整頁且不更新快取（自檢用）。 */
async function analyze(source: CanvasImageSource, w: number, h: number, dpiScale: number, useCache: boolean): Promise<Analysis> {
  if (!ocr) throw new Reject('PIPELINE_FAULT', true);
  if (!(w > 0 && h > 0)) throw new Reject('SOURCE_ERROR', true);
  rawCanvas = sized(rawCanvas, w, h);
  outCanvas = sized(outCanvas, w, h);
  const rctx = ctx2d(rawCanvas);
  rctx.drawImage(source, 0, 0);

  // 版本向量：影格尺寸與 dpiScale（政策與模型在一次分享中固定）
  const key = `${w}x${h}@${dpiScale}`;
  let pixels: Uint8Array;
  let boxes: TextBox[];
  let mode: Analysis['mode'] = 'full';
  let ocrFraction = 1;
  let medianBoxH: number | null | undefined;
  let luma: Uint8Array;
  try {
    const d = rctx.getImageData(0, 0, w, h).data;
    pixels = new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
    luma = toLuma(pixels, w, h, 'RGBA');
    const unchanged =
      useCache && cache !== null && cache.key === key && compareTiles(cache.pixels, pixels, w, h, TILE).every((t) => t === 'IDENTICAL');
    if (unchanged && cache) {
      mode = 'incremental';
      ocrFraction = 0;
      boxes = cache.boxes;
    } else {
      if (!useCache || cache?.key !== key) recCache.clear();
      const r = await recognize(pixels, luma, w, h, useCache);
      boxes = r.boxes;
      ocrFraction = boxes.length ? r.recomputed / Math.max(1, r.recomputed + (boxes.length - r.recomputed)) : 1;
      medianBoxH = medianBoxHeight(boxes);
    }
  } catch {
    cache = null; // 下一幀整頁重跑
    recCache.clear();
    throw new Reject('ANALYSIS_FAILED');
  } finally {
    rctx.fillRect(0, 0, w, h); // 用完即覆蓋原始像素（快取的像素副本只用於下一幀比對）
  }

  let masks: MaskRect[];
  let unreadableCount = 0;
  try {
    // 每一幀都對整頁文字框做完整判斷
    const unreadable = unreadableCandidates(boxes);
    unreadableCount = unreadable.length;
    const cands = [...classify(boxes, analysisContext(w, h, dpiScale)), ...unreadable];
    // contracts v0.8／ADR-010：帶 luma → planMasks 以 refineToInk 校正框到真實字形
    masks = planMasks(boxes, cands, dpiScale, { width: w, height: h }, { luma });
  } catch (e) {
    cache = null;
    // 候選無法定位：不能放行，也不能靠重試解決 → fatal（依架構 §5 終止）
    if (e instanceof MaskPlanningError && e.code === 'UNLOCATABLE_CANDIDATE') throw new Reject('UNLOCATABLE', true);
    throw new Reject('ANALYSIS_FAILED');
  }

  const octx = ctx2d(outCanvas);
  octx.drawImage(source, 0, 0);
  paintMasks(octx, masks, CONFIG.maskColor);
  if (!verifyMasks(octx, masks, CONFIG.maskColor)) {
    octx.fillRect(0, 0, w, h);
    cache = null;
    throw new Reject('INCOMPLETE');
  }
  if (useCache) cache = { key, pixels, boxes };
  return { bitmap: outCanvas.transferToImageBitmap(), masks, mode, ocrFraction, unreadable: unreadableCount, ...(medianBoxH !== undefined ? { medianBoxH } : {}) };
}

async function onFrame(m: Extract<ToWorker, { type: 'frame' }>): Promise<void> {
  const t0 = performance.now();
  const { bitmap } = m;
  try {
    // 量測建置可關閉快取以比較（VITE_PERF_NO_CACHE=1）；正式建置一律使用 b′
    const noCache = import.meta.env.VITE_PERF_PROBE === '1' && import.meta.env.VITE_PERF_NO_CACHE === '1';
    const r = await analyze(bitmap, bitmap.width, bitmap.height, m.dpiScale, !noCache);
    post(
      {
        type: 'sanitized',
        frameId: m.frameId,
        bitmap: r.bitmap,
        width: r.bitmap.width,
        height: r.bitmap.height,
        analysisMs: performance.now() - t0,
        mode: r.mode,
        ocrRowFraction: r.ocrFraction,
        unreadableBoxes: r.unreadable,
        ...(r.medianBoxH !== undefined ? { medianBoxH: r.medianBoxH } : {}),
        ...(import.meta.env.VITE_PERF_PROBE === '1' && r.mode === 'full' ? { probeBoxes: lastBoxes.map((b) => [b.rect.x, b.rect.y, b.rect.w, b.rect.h, b.text]) } : {}),
        ...(import.meta.env.VITE_PERF_PROBE === '1' ? { probeMasks: r.masks.map((k) => [k.rect.x, k.rect.y, k.rect.w, k.rect.h]) } : {}),
      },
      [r.bitmap],
    );
  } catch (e) {
    const rj = e instanceof Reject ? e : new Reject('PIPELINE_FAULT', true);
    post({ type: 'rejected', frameId: m.frameId, reason: rj.reason, fatal: rj.fatal });
  } finally {
    bitmap.close();
  }
}

/**
 * 自檢（ADR-005 §5）：1080p、約 400 字的合成測試畫面（不讀受測者螢幕），
 * 以整頁路徑（PP-OCR det＋rec，不沿用）跑數次取 p95，並確認已知位置的假個資完全被遮住。
 */
async function selftest(dpiScale: number, runs: number): Promise<void> {
  const W = 1920;
  const H = 1080;
  const c = new OffscreenCanvas(W, H);
  const ctx = ctx2d(c);
  const { words, regions } = drawSelftestScreen(ctx, W, H);
  const times: number[] = [];
  let unreadableTotal = 0;
  let covered = true;
  try {
    for (const k of Object.keys(timing) as (keyof typeof timing)[]) timing[k] = 0;
    for (let i = 0; i < runs; i++) {
      const t0 = performance.now();
      const r = await analyze(c, W, H, dpiScale, false);
      times.push(performance.now() - t0);
      unreadableTotal += r.unreadable;
      covered &&= regions.every((g) =>
        r.masks.some(
          (m) => m.rect.x <= g.x + 2 && m.rect.y <= g.y + 2 && m.rect.x + m.rect.w >= g.x + g.w - 2 && m.rect.y + m.rect.h >= g.y + g.h - 2,
        ),
      );
      r.bitmap.close();
    }
    post({
      type: 'selftest-result',
      ok: covered,
      code: covered ? 'ok' : 'synthetic_pii_not_covered',
      ms: p95(times) ?? Number.POSITIVE_INFINITY,
      words,
      targets: SELFTEST_TARGETS.length,
      runsMs: times.map((t) => Math.round(t)),
      unreadableBoxes: runs ? Math.round(unreadableTotal / runs) : 0,
      ...(import.meta.env.VITE_PERF_PROBE === '1' ? { probeTiming: Object.fromEntries(Object.entries(timing).map(([k, v]) => [k, Math.round(v / runs)])), probeBoxes: lastBoxes.map((b) => [b.rect.x, b.rect.y, b.rect.w, b.rect.h, b.text]) } : {}),
    });
  } catch (e) {
    post({
      type: 'selftest-result',
      ok: false,
      code: e instanceof Reject ? e.reason : 'exception',
      ms: Number.POSITIVE_INFINITY,
      words,
      targets: SELFTEST_TARGETS.length,
    });
  }
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  switch (m.type) {
    case 'init': {
      // ADR-013 §2：沒有 WebGPU → no_webgpu（S2 擋下，不可重試）；建立 session 失敗 → gpu_init_failed（可重試）
      if (!(self.navigator as Navigator & { gpu?: unknown }).gpu) {
        post({ type: 'init-error', code: 'no_webgpu' });
        return;
      }
      try {
        ocr = await createPpOcr(self.location.origin);
      } catch (e) {
        post({ type: 'init-error', code: e instanceof Error && e.message === 'no_webgpu' ? 'no_webgpu' : 'gpu_init_failed' });
        return;
      }
      try {
        // S2 暖機：自檢畫面尺寸的 det 與每個 rec 分桶（shader 編譯不算進分享時的延遲）
        const t0 = performance.now();
        await warmup(ocr, m.warmupWidth, m.warmupHeight);
        post({ type: 'ready', warmupMs: Math.round(performance.now() - t0) });
      } catch {
        post({ type: 'init-error', code: 'gpu_init_failed' });
      }
      return;
    }
    case 'frame':
      await onFrame(m);
      return;
    case 'selftest':
      await selftest(m.dpiScale, m.runs);
      return;
  }
};
