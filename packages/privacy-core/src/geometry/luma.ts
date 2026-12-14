/**
 * RGBA／BGRA → 灰階（contracts v0.8 InkContext.luma、ADR-011 補充 A 第 5 點）。
 *
 * luma = (77·R + 150·G + 29·B) >> 8（BT.601 整數係數，係數和 = 256，結果無條件捨去，範圍 0–255）。
 * alpha 不參與計算。輸入必須是緊密排列（stride = w × 4）、長度剛好 w × h × 4。
 * TS 與 Rust 逐位元組一致，共用 test-vectors/geometry/luma.json。
 */

export type PixelFormat = 'RGBA' | 'BGRA';

export class LumaError extends Error {
  constructor(
    readonly code: 'INVALID_SIZE' | 'INVALID_FORMAT',
    message: string,
  ) {
    super(message);
    this.name = 'LumaError';
  }
}

export function toLuma(pixels: Uint8Array | Uint8ClampedArray, w: number, h: number, format: PixelFormat): Uint8Array {
  if (format !== 'RGBA' && format !== 'BGRA') throw new LumaError('INVALID_FORMAT', `unsupported format ${String(format)}`);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
    throw new LumaError('INVALID_SIZE', `invalid size ${w}×${h}`);
  }
  const n = w * h;
  if (pixels.length !== n * 4) throw new LumaError('INVALID_SIZE', `pixels length must be w×h×4 = ${n * 4}, got ${pixels.length}`);
  const [ri, bi] = format === 'RGBA' ? [0, 2] : [2, 0];
  const out = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    out[i] = (pixels[j + ri]! * 77 + pixels[j + 1]! * 150 + pixels[j + bi]! * 29) >> 8;
  }
  return out;
}
