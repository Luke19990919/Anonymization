import type { MaskRect, PageContext } from '@anon/privacy-core';

/**
 * classify 的頁面上下文。dpiScale 必須和 planMasks 用同一個值：分析影格中 1pt 的像素數 = dpr × s（ADR-004、contracts v0.7）。
 */
export function analysisContext(frameWidth: number, frameHeight: number, dpiScale: number): PageContext {
  return { frameWidth, frameHeight, dpiScale, locale: 'zh-TW' };
}

type Ctx = OffscreenCanvasRenderingContext2D;
type Size = { readonly width: number; readonly height: number };

/**
 * contracts v0.10 的繪製前提：遮罩是整數像素矩形、落在影格內；canvas 和分析影格同尺寸；變換矩陣是單位矩陣。
 * 三者都成立時，每個像素的覆蓋率只會是 0 或 1，不會有反鋸齒的半透明邊或接縫。任何一項不成立都不能取整後放行。
 */
export type MaskPaintViolation = 'NON_INTEGER_MASK' | 'MASK_OUT_OF_FRAME' | 'CANVAS_SIZE_MISMATCH' | 'NON_IDENTITY_TRANSFORM';

export class MaskPaintError extends Error {
  constructor(readonly code: MaskPaintViolation) {
    super(code);
    this.name = 'MaskPaintError';
  }
}

function violation(ctx: Ctx, masks: readonly MaskRect[], frame: Size): MaskPaintViolation | null {
  if (ctx.canvas.width !== frame.width || ctx.canvas.height !== frame.height) return 'CANVAS_SIZE_MISMATCH';
  const t = ctx.getTransform();
  if (t.a !== 1 || t.b !== 0 || t.c !== 0 || t.d !== 1 || t.e !== 0 || t.f !== 0) return 'NON_IDENTITY_TRANSFORM';
  for (const { rect: r } of masks) {
    if (!Number.isInteger(r.x) || !Number.isInteger(r.y) || !Number.isInteger(r.w) || !Number.isInteger(r.h) || r.w < 0 || r.h < 0) return 'NON_INTEGER_MASK';
    if (r.x < 0 || r.y < 0 || r.x + r.w > frame.width || r.y + r.h > frame.height) return 'MASK_OUT_OF_FRAME';
  }
  return null;
}

/**
 * 以不透明純色填滿所有遮罩：全部放進同一條 path，fill('nonzero') 一次（contracts v0.10 (b)）。
 * 顏色相同又不透明，所以不分群。前提不成立就丟出 MaskPaintError（呼叫端視為 fail-closed，不放行）。
 */
export function paintMasks(ctx: Ctx, masks: readonly MaskRect[], rgb: readonly [number, number, number], frame: Size): void {
  const bad = violation(ctx, masks, frame);
  if (bad) throw new MaskPaintError(bad);
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.shadowColor = 'rgba(0, 0, 0, 0)';
  ctx.filter = 'none';
  ctx.fillStyle = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
  ctx.beginPath();
  for (const m of masks) ctx.rect(m.rect.x, m.rect.y, m.rect.w, m.rect.h);
  ctx.fill('nonzero');
  ctx.restore();
}

/**
 * 逐像素驗證（contracts v0.10）：只呼叫一次 getImageData，範圍是所有遮罩的外接矩形，
 * 檢查每個遮罩的每一個像素都是不透明的遮蔽色；接縫一定落在某塊之內，所以自然包括在內。
 * 前提不成立、或讀回的尺寸不對，一律回傳 false（fail-closed）。
 */
export function verifyMasks(ctx: Ctx, masks: readonly MaskRect[], rgb: readonly [number, number, number], frame: Size): boolean {
  if (violation(ctx, masks, frame)) return false;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const { rect: r } of masks) {
    if (r.w === 0 || r.h === 0) continue;
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  if (!(x1 > x0 && y1 > y0)) return true; // 沒有任何有面積的遮罩
  const bw = x1 - x0;
  const bh = y1 - y0;
  const img = ctx.getImageData(x0, y0, bw, bh);
  if (img.width !== bw || img.height !== bh || img.data.length !== bw * bh * 4) return false;
  const d = img.data;
  // 預期色由位元組組成，再用同一台機器的位元組序讀成 32 位元，因此不受位元組序影響
  const want = new Uint32Array(new Uint8Array([rgb[0], rgb[1], rgb[2], 255]).buffer)[0]!;
  const px = d.byteOffset % 4 === 0 ? new Uint32Array(d.buffer, d.byteOffset, bw * bh) : null;
  for (const { rect: r } of masks) {
    for (let y = r.y - y0, ye = y + r.h; y < ye; y++) {
      const row = y * bw;
      const xs = row + r.x - x0;
      const xe = xs + r.w;
      if (px) {
        for (let i = xs; i < xe; i++) if (px[i] !== want) return false;
      } else {
        for (let i = xs * 4; i < xe * 4; i += 4) if (d[i] !== rgb[0] || d[i + 1] !== rgb[1] || d[i + 2] !== rgb[2] || d[i + 3] !== 255) return false;
      }
    }
  }
  return true;
}
