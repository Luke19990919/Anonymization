/// <reference lib="webworker" />
/**
 * 分析 worker：OCR → classify → planMasks → OffscreenCanvas 不透明遮蔽 → 遮罩抽樣驗證。
 * 原始影格只存在這個 worker 的記憶體裡；回傳給主執行緒的只有「遮蔽後」影像。
 * 任何例外都回報 rejected（fail closed），絕不回傳原始影像。
 */
import { MaskPlanningError, classify, planMasks, type MaskRect, type RejectReason } from '@anon/privacy-core';
import type { Worker as TesseractWorker } from 'tesseract.js';
import { CONFIG } from '../shared/config';
import { createOcr, recognize } from './ocr';
import { paintMasks, verifyMasks } from './sanitize';
import type { FromWorker, ToWorker } from './worker-protocol';

declare const self: DedicatedWorkerGlobalScope;

let ocr: TesseractWorker | null = null;
let rawCanvas: OffscreenCanvas | null = null;
let outCanvas: OffscreenCanvas | null = null;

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

type Analysis = { bitmap: ImageBitmap; masks: MaskRect[] };

/** 對一張來源影像做完整分析與遮蔽。 */
async function analyze(source: CanvasImageSource, w: number, h: number, dpiScale: number): Promise<Analysis> {
  if (!ocr) throw new Reject('PIPELINE_FAULT', true);
  if (!(w > 0 && h > 0)) throw new Reject('SOURCE_ERROR', true);
  rawCanvas = sized(rawCanvas, w, h);
  outCanvas = sized(outCanvas, w, h);
  const rctx = ctx2d(rawCanvas);
  rctx.drawImage(source, 0, 0);

  let boxes;
  try {
    boxes = await recognize(ocr, rawCanvas);
  } catch {
    throw new Reject('ANALYSIS_FAILED');
  } finally {
    rctx.fillRect(0, 0, w, h); // 用完即覆蓋原始像素
  }

  let masks: MaskRect[];
  try {
    const cands = classify(boxes, { frameWidth: w, frameHeight: h, dpiScale, locale: 'zh-TW' });
    masks = planMasks(boxes, cands, dpiScale, { width: w, height: h });
  } catch (e) {
    // 候選無法定位：不能放行，也不能靠重試解決 → fatal（依架構 §5 終止）
    if (e instanceof MaskPlanningError && e.code === 'UNLOCATABLE_CANDIDATE') throw new Reject('UNLOCATABLE', true);
    throw new Reject('ANALYSIS_FAILED');
  }

  const octx = ctx2d(outCanvas);
  octx.drawImage(source, 0, 0);
  paintMasks(octx, masks, CONFIG.maskColor);
  if (!verifyMasks(octx, masks, CONFIG.maskColor)) {
    octx.fillRect(0, 0, w, h);
    throw new Reject('INCOMPLETE');
  }
  return { bitmap: outCanvas.transferToImageBitmap(), masks };
}

async function onFrame(m: Extract<ToWorker, { type: 'frame' }>): Promise<void> {
  const t0 = performance.now();
  const { bitmap } = m;
  try {
    const r = await analyze(bitmap, bitmap.width, bitmap.height, m.dpiScale);
    post(
      {
        type: 'sanitized',
        frameId: m.frameId,
        bitmap: r.bitmap,
        width: r.bitmap.width,
        height: r.bitmap.height,
        analysisMs: performance.now() - t0,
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
 * 合成測試畫面自檢（不讀受測者螢幕）：在已知位置畫上假電話與假 email，
 * 確認整條管線會把它們完全遮住。
 */
async function selftest(dpiScale: number): Promise<void> {
  const t0 = performance.now();
  const W = 1920;
  const H = 1080;
  const c = new OffscreenCanvas(W, H);
  const ctx = ctx2d(c);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#000';
  ctx.font = '32px sans-serif';
  ctx.textBaseline = 'top';
  const targets: Array<{ x: number; y: number; text: string }> = [
    { x: 300, y: 160, text: '0912-345-678' },
    { x: 300, y: 300, text: 'test.user@example.com' },
  ];
  ctx.fillText('手機', 120, 160);
  ctx.fillText('Email', 120, 300);
  for (const t of targets) ctx.fillText(t.text, t.x, t.y);
  const regions = targets.map((t) => ({ x: t.x, y: t.y + 4, w: Math.ceil(ctx.measureText(t.text).width), h: 24 }));

  try {
    // 模擬實際分享時的影格大小
    const r = await analyze(c, W, H, dpiScale);
    const covered = regions.every((g) =>
      r.masks.some(
        (m) =>
          m.rect.x <= g.x + 2 &&
          m.rect.y <= g.y + 2 &&
          m.rect.x + m.rect.w >= g.x + g.w - 2 &&
          m.rect.y + m.rect.h >= g.y + g.h - 2,
      ),
    );
    r.bitmap.close();
    post({ type: 'selftest-result', ok: covered, code: covered ? 'ok' : 'synthetic_pii_not_covered', ms: performance.now() - t0 });
  } catch (e) {
    post({
      type: 'selftest-result',
      ok: false,
      code: e instanceof Reject ? e.reason : 'exception',
      ms: performance.now() - t0,
    });
  }
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  switch (m.type) {
    case 'init':
      try {
        ocr = await createOcr(m.langs);
        post({ type: 'ready' });
      } catch {
        post({ type: 'init-error', code: 'ocr_load_failed' });
      }
      return;
    case 'frame':
      await onFrame(m);
      return;
    case 'selftest':
      await selftest(m.dpiScale);
      return;
  }
};
