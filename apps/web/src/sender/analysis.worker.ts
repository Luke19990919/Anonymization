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
import { InitError, classifyInitError } from './init-diag';
import { INK_DELTA, RecCache, medianBoxHeight } from './rec-cache';
import { mergeSegments } from './segments';
import { lineCandidates, unreadableNeighborCandidates } from './lines';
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

/** 上一幀（只在記憶體）：像素與文字框，供整幀未變時沿用。complete = false：有框因 rec 預算被整框遮蔽，不可沿用。 */
type Cache = { key: string; pixels: Uint8Array; boxes: TextBox[]; complete: boolean };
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
  /** 讀不出字而整框遮蔽的框數（REC_UNREADABLE，含預算遮蔽） */
  unreadable: number;
  /** rec 時間預算內來不及辨識、整框遮蔽的 det 框數（ADR-005 補充 B；incremental 為 0） */
  budgetMasked: number;
  /** 這一幀的 det 框數 */
  boxCount: number;
  /** 本次有跑 det（整頁分析）時才有：中位框高，行數 < 8 為 null（ADR-013 §7） */
  medianBoxH?: number | null;
};

/** PP-OCR 整頁：det → rec（沿用相同裁切的結果）→ TextBox（chars 不填：CTC 位置估不準，planMasks 退回遮整框）。 */
async function recognize(
  px: Uint8Array,
  luma: Uint8Array,
  w: number,
  h: number,
  useCache: boolean,
  deadline: number,
): Promise<{ boxes: TextBox[]; recomputed: number; segments: number; budgetMasked: number }> {
  if (!ocr || !rawCanvas) throw new Reject('PIPELINE_FAULT', true);
  const o = ocr;
  const src = rawCanvas;
  // 整行長框切段只為了 rec 不壓縮（ppocr.ts splitLongBox）；辨識後同一個 det 框的段落合併回一個 TextBox 再 classify（segments.ts）
  const plans = (await runDet(o, px, w, h)).map((b) => ({ b, split: splitLongBox(b, blankColumnFn(luma, w, b), blankColumnFn(luma, w, b, INK_DELTA)) }));
  const segs = plans.flatMap((p) => p.split?.segs ?? []);
  // ADR-005 補充 B：超過 deadline 的批次不送，那些段落回傳 null → 所屬 det 框整框遮蔽
  const rec = (miss: typeof segs) => runRec(o, src, miss, deadline);
  const { results, recomputed } = useCache
    ? await recCache.resolve(px, w, segs, rec, luma)
    : await rec(segs).then((r) => ({ results: r, recomputed: r.filter(Boolean).length }));
  const boxes: TextBox[] = [];
  if (import.meta.env.VITE_PERF_PROBE === '1') lastBoxes = boxes;
  let k = 0;
  let budgetMasked = 0;
  for (const p of plans) {
    const n = p.split?.segs.length ?? 0;
    const part = results.slice(k, k + n);
    if (part.some((r) => r === null)) budgetMasked++;
    // 讀不出字、預算內沒辨識到、或找不到可切的背景欄（split = null）的框也保留：之後以 unknown_sensitive 整框遮蔽（unreadable.ts）
    boxes.push(mergeSegments(nextId(), p.b, p.split, part));
    k += n;
  }
  return { boxes, recomputed, segments: segs.length, budgetMasked };
}

/** 對一張來源影像做完整分析與遮蔽。useCache=false 時一律整頁且不更新快取（自檢用）。 */
async function analyze(source: CanvasImageSource, w: number, h: number, dpiScale: number, useCache: boolean, deadline = Infinity): Promise<Analysis> {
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
  let budgetMasked = 0;
  try {
    const d = rctx.getImageData(0, 0, w, h).data;
    pixels = new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
    luma = toLuma(pixels, w, h, 'RGBA');
    const unchanged =
      // 上一次有框因 rec 預算被整框遮蔽（complete = false）→ 不能沿用，要接著辨識剩下的框（ADR-005 補充 B 收斂）
      useCache && cache !== null && cache.complete && cache.key === key && compareTiles(cache.pixels, pixels, w, h, TILE).every((t) => t === 'IDENTICAL');
    if (unchanged && cache) {
      mode = 'incremental';
      ocrFraction = 0;
      boxes = cache.boxes;
    } else {
      if (!useCache || cache?.key !== key) recCache.clear();
      const r = await recognize(pixels, luma, w, h, useCache, deadline);
      boxes = r.boxes;
      budgetMasked = r.budgetMasked;
      ocrFraction = r.segments ? r.recomputed / r.segments : 1; // 重新辨識的 rec 段落比例（段落數 ≥ det 框數）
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
    // 逐框 classify ＋ 行片段 classify（跨 det 框的號碼，lines.ts）；planMasks 會合併重疊遮罩
    const pageCtx = analysisContext(w, h, dpiScale);
    const cands = [...classify(boxes, pageCtx), ...lineCandidates(boxes, pageCtx), ...unreadable, ...unreadableNeighborCandidates(boxes)];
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
  if (useCache) cache = { key, pixels, boxes, complete: budgetMasked === 0 };
  return { bitmap: outCanvas.transferToImageBitmap(), masks, mode, ocrFraction, unreadable: unreadableCount, budgetMasked, boxCount: boxes.length, ...(medianBoxH !== undefined ? { medianBoxH } : {}) };
}

async function onFrame(m: Extract<ToWorker, { type: 'frame' }>): Promise<void> {
  const t0 = performance.now();
  const { bitmap } = m;
  try {
    // 量測建置可關閉快取以比較（VITE_PERF_NO_CACHE=1）；正式建置一律使用 b′
    const noCache = import.meta.env.VITE_PERF_PROBE === '1' && import.meta.env.VITE_PERF_NO_CACHE === '1';
    // rec 預算：主執行緒算好剩餘毫秒數，這裡以收到的時間起算（兩個執行緒的時鐘不必對齊）
    const deadline = m.budgetMs === undefined ? Infinity : t0 + Math.max(0, m.budgetMs);
    const r = await analyze(bitmap, bitmap.width, bitmap.height, m.dpiScale, !noCache, deadline);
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
        budgetMaskedBoxes: r.budgetMasked,
        boxes: r.boxCount,
        ...(r.medianBoxH !== undefined ? { medianBoxH: r.medianBoxH } : {}),
        ...(import.meta.env.VITE_PERF_PROBE === '1' ? { probeBoxes: lastBoxes.map((b) => [b.rect.x, b.rect.y, b.rect.w, b.rect.h, b.text]) } : {}),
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
  // 量測建置可改變自檢畫面的字元數以量密集畫面（VITE_PERF_SELFTEST_CHARS=1500）；正式建置一律用預設（約 400）
  const probeChars = import.meta.env.VITE_PERF_PROBE === '1' ? Number(import.meta.env.VITE_PERF_SELFTEST_CHARS) : NaN;
  const { chars: words, regions } = probeChars > 0 ? drawSelftestScreen(ctx, W, H, probeChars) : drawSelftestScreen(ctx, W, H);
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
      // ADR-013 §2：沒有 WebGPU → no_webgpu（S2 擋下，不可重試）；建立 session 或暖機失敗 → gpu_init_failed（可重試）
      // 診斷代碼只分類錯誤種類（init-diag.ts），不含畫面內容；原始訊息只在量測建置印出
      const failed = (code: 'no_webgpu' | 'gpu_init_failed', e: unknown) => {
        if (import.meta.env.VITE_PERF_PROBE === '1') console.error('[analysis] init failed', e instanceof InitError ? e.cause : e);
        post({ type: 'init-error', code, diag: classifyInitError(e) });
      };
      if (!(self.navigator as Navigator & { gpu?: unknown }).gpu) {
        failed('no_webgpu', new Error('no_webgpu'));
        return;
      }
      try {
        ocr = await createPpOcr(self.location.origin);
      } catch (e) {
        failed(classifyInitError(e) === 'NO_WEBGPU' ? 'no_webgpu' : 'gpu_init_failed', e);
        return;
      }
      try {
        // S2 暖機：自檢畫面尺寸的 det 與每個 rec 分桶（shader 編譯不算進分享時的延遲）
        const t0 = performance.now();
        await warmup(ocr, m.warmupWidth, m.warmupHeight);
        post({ type: 'ready', warmupMs: Math.round(performance.now() - t0) });
      } catch (e) {
        failed('gpu_init_failed', new InitError('warmup', e));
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
