import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { clampRect, expandRect, type MaskRect, type Rect } from '@anon/privacy-core';
import { MaskPaintError, paintMasks, verifyMasks } from '../src/sender/sanitize';
import { CONFIG } from '../src/shared/config';

/**
 * contracts v0.10 的接縫保證（PM 12-16）：paintMasks 一條 path 一次 fill；verifyMasks 逐像素、一次 getImageData。
 * 這裡用軟體畫布（整數矩形的光柵化，記錄每個呼叫）驗呼叫形狀、前提檢查與逐像素判定；
 * 真的 OffscreenCanvas（含小數座標反鋸齒的情況）在 e2e/mask-seams.mjs 用 Chromium 驗。
 */

const HERE = dirname(fileURLToPath(import.meta.url));
type Vec = {
  name: string;
  dpiScale: number;
  frame: { width: number; height: number };
  boxes: { id: string; rect: Rect }[];
  expect: { masks: MaskRect[] };
  seams?: { axis: 'row' | 'col'; at: number; from: number; to: number }[];
  negativeHole: Rect | null;
};
const VECTORS: Vec[] = JSON.parse(readFileSync(join(HERE, '../../../packages/privacy-core/test-vectors/geometry/plan-masks-v0.10-union.json'), 'utf8')).cases;

const MASK = CONFIG.maskColor;
const BASE: [number, number, number] = [250, 250, 250];

class SoftCanvas {
  readonly buf: Uint8ClampedArray;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.buf = new Uint8ClampedArray(width * height * 4);
  }
}

/** 最小的 2D context 替身：只光柵化整數矩形（非整數的情況由 sanitize 的前提檢查擋下，不會走到這裡）。 */
class SoftCtx {
  calls: string[] = [];
  fillStyle = '#000';
  globalAlpha = 1;
  globalCompositeOperation = 'source-over';
  shadowColor = 'rgba(0, 0, 0, 0)';
  filter = 'none';
  private t = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  private path: Rect[] = [];
  private stack: { fillStyle: string; t: SoftCtx['t'] }[] = [];
  constructor(readonly canvas: SoftCanvas) {}
  getTransform() {
    return { ...this.t };
  }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.t = { a, b, c, d, e, f };
  }
  save() {
    this.stack.push({ fillStyle: this.fillStyle, t: { ...this.t } });
  }
  restore() {
    const s = this.stack.pop();
    if (s) ({ fillStyle: this.fillStyle, t: this.t } = s);
  }
  beginPath() {
    this.calls.push('beginPath');
    this.path = [];
  }
  rect(x: number, y: number, w: number, h: number) {
    this.calls.push('rect');
    this.path.push({ x, y, w, h });
  }
  fill(rule?: string) {
    this.calls.push(`fill:${rule}`);
    for (const r of this.path) this.paint(r);
  }
  fillRect(x: number, y: number, w: number, h: number) {
    this.calls.push('fillRect');
    this.paint({ x, y, w, h });
  }
  getImageData(x: number, y: number, w: number, h: number) {
    this.calls.push(`getImageData:${x},${y},${w},${h}`);
    const data = new Uint8ClampedArray(w * h * 4);
    for (let j = 0; j < h; j++) data.set(this.canvas.buf.subarray(((y + j) * this.canvas.width + x) * 4, ((y + j) * this.canvas.width + x + w) * 4), j * w * 4);
    return { width: w, height: h, data };
  }
  setPixel(x: number, y: number, rgb: readonly number[]) {
    this.canvas.buf.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], (y * this.canvas.width + x) * 4);
  }
  pixel(x: number, y: number): number[] {
    return [...this.canvas.buf.subarray((y * this.canvas.width + x) * 4, (y * this.canvas.width + x) * 4 + 4)];
  }
  private paint(r: Rect) {
    const m = /rgb\((\d+), (\d+), (\d+)\)/.exec(this.fillStyle);
    const rgb = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
    for (let y = Math.max(0, r.y); y < Math.min(this.canvas.height, r.y + r.h); y++)
      for (let x = Math.max(0, r.x); x < Math.min(this.canvas.width, r.x + r.w); x++) this.setPixel(x, y, rgb);
  }
}

function setup(frame: { width: number; height: number }) {
  const ctx = new SoftCtx(new SoftCanvas(frame.width, frame.height));
  ctx.fillStyle = `rgb(${BASE[0]}, ${BASE[1]}, ${BASE[2]})`;
  ctx.fillRect(0, 0, frame.width, frame.height);
  ctx.calls = [];
  return { ctx, oc: ctx as unknown as OffscreenCanvasRenderingContext2D };
}

/** 舊版（v0.9 以前）的抽樣驗證：四角加中心。只留在測試裡，證明它抓不到接縫漏畫一列。 */
function verifySampled(ctx: SoftCtx, masks: readonly MaskRect[]): boolean {
  for (const { rect: { x, y, w, h } } of masks)
    for (const [px, py] of [
      [x, y],
      [x + w - 1, y],
      [x, y + h - 1],
      [x + w - 1, y + h - 1],
      [x + Math.floor(w / 2), y + Math.floor(h / 2)],
    ] as const) {
      const d = ctx.pixel(px, py);
      if (d[0] !== MASK[0] || d[1] !== MASK[1] || d[2] !== MASK[2] || d[3] !== 255) return false;
    }
  return true;
}

const mask = (x: number, y: number, w: number, h: number): MaskRect => ({ rect: { x, y, w, h }, sourceBoxIds: ['a'], categories: ['unknown_sensitive'] }) as unknown as MaskRect;

describe('sanitize: paintMasks / verifyMasks (contracts v0.10)', () => {
  it('has all seam vectors from core', () => {
    expect(VECTORS.map((v) => v.name)).toEqual(
      expect.arrayContaining(['union_l_shape_no_bbox', 'union_l_shape_fractional', 'union_comb_fractional', 'union_stacked_seam_fractional']),
    );
  });

  for (const v of VECTORS) {
    describe(v.name, () => {
      it('paints every mask in one path with a single nonzero fill', () => {
        const { ctx, oc } = setup(v.frame);
        paintMasks(oc, v.expect.masks, MASK, v.frame);
        expect(ctx.calls).toEqual(['beginPath', ...v.expect.masks.map(() => 'rect'), 'fill:nonzero']);
      });

      it('covers every pixel of every draft (seam pixels 0) and verifyMasks reads the bounding box once', () => {
        const { ctx, oc } = setup(v.frame);
        paintMasks(oc, v.expect.masks, MASK, v.frame);
        let bad = 0;
        for (const b of v.boxes) {
          const d = clampRect(expandRect(b.rect, v.dpiScale), v.frame);
          if (!d) continue;
          for (let y = d.y; y < d.y + d.h; y++) for (let x = d.x; x < d.x + d.w; x++) if (ctx.pixel(x, y).join() !== [...MASK, 255].join()) bad++;
        }
        expect(bad).toBe(0);
        for (const s of v.seams ?? [])
          for (let k = s.from; k < s.to; k++)
            for (const [x, y] of s.axis === 'row' ? [[k, s.at - 1], [k, s.at]] : [[s.at - 1, k], [s.at, k]]) expect(ctx.pixel(x!, y!).slice(0, 3)).toEqual([...MASK]);
        ctx.calls = [];
        expect(verifyMasks(oc, v.expect.masks, MASK, v.frame)).toBe(true);
        expect(ctx.calls.filter((c) => c.startsWith('getImageData'))).toHaveLength(1);
      });

      if (v.negativeHole) {
        it('negative: one unpainted seam pixel → per-pixel verify false, old sampled verify true', () => {
          const { ctx, oc } = setup(v.frame);
          paintMasks(oc, v.expect.masks, MASK, v.frame);
          ctx.setPixel(v.negativeHole!.x, v.negativeHole!.y, BASE);
          expect(verifyMasks(oc, v.expect.masks, MASK, v.frame)).toBe(false);
          expect(verifySampled(ctx, v.expect.masks)).toBe(true);
        });
      }
    });
  }

  it('one missing row on a hand-made seam is caught; the sampled version misses it', () => {
    const frame = { width: 64, height: 48 };
    const ms = [mask(4, 4, 40, 10), mask(4, 14, 12, 20)];
    const { ctx, oc } = setup(frame);
    paintMasks(oc, ms, MASK, frame);
    for (let x = 5; x < 15; x++) ctx.setPixel(x, 14, BASE); // 接縫下方那一列（第二塊的第一列）漏畫，避開角落和中心
    expect(verifyMasks(oc, ms, MASK, frame)).toBe(false);
    expect(verifySampled(ctx, ms)).toBe(true);
  });

  it('refuses to paint when the contract preconditions do not hold, and verify fails closed', () => {
    const frame = { width: 32, height: 32 };
    const cases: [string, MaskRect[], { width: number; height: number }, ((c: SoftCtx) => void) | null][] = [
      ['NON_INTEGER_MASK', [mask(1.5, 2, 4, 4)], frame, null],
      ['NON_INTEGER_MASK', [mask(1, 2, 4, Number.NaN)], frame, null],
      ['NON_INTEGER_MASK', [mask(1, 2, -1, 4)], frame, null],
      ['MASK_OUT_OF_FRAME', [mask(30, 2, 4, 4)], frame, null],
      ['MASK_OUT_OF_FRAME', [mask(-1, 2, 4, 4)], frame, null],
      ['CANVAS_SIZE_MISMATCH', [mask(1, 2, 4, 4)], { width: 32, height: 31 }, null],
      ['NON_IDENTITY_TRANSFORM', [mask(1, 2, 4, 4)], frame, (c) => c.setTransform(2, 0, 0, 2, 0, 0)],
      ['NON_IDENTITY_TRANSFORM', [mask(1, 2, 4, 4)], frame, (c) => c.setTransform(1, 0, 0, 1, 0.5, 0)],
    ];
    for (const [code, ms, f, tweak] of cases) {
      const { ctx, oc } = setup(frame);
      tweak?.(ctx);
      expect(() => paintMasks(oc, ms, MASK, f), code).toThrow(MaskPaintError);
      try {
        paintMasks(oc, ms, MASK, f);
      } catch (e) {
        expect((e as MaskPaintError).code).toBe(code);
      }
      expect(ctx.calls.filter((c) => c.startsWith('fill'))).toEqual([]);
      expect(verifyMasks(oc, ms, MASK, f), code).toBe(false);
    }
  });

  it('empty and zero-area masks verify true without reading pixels', () => {
    const frame = { width: 16, height: 16 };
    const { ctx, oc } = setup(frame);
    expect(verifyMasks(oc, [], MASK, frame)).toBe(true);
    expect(verifyMasks(oc, [mask(3, 3, 0, 5)], MASK, frame)).toBe(true);
    expect(ctx.calls.filter((c) => c.startsWith('getImageData'))).toEqual([]);
  });

  it('a mask painted in a different colour fails verification', () => {
    const frame = { width: 16, height: 16 };
    const ms = [mask(2, 2, 6, 6)];
    const { ctx, oc } = setup(frame);
    paintMasks(oc, ms, [MASK[0], MASK[1], MASK[2] + 1], frame);
    expect(verifyMasks(oc, ms, MASK, frame)).toBe(false);
    expect(ctx.pixel(2, 2).slice(0, 3)).toEqual([MASK[0], MASK[1], MASK[2] + 1]);
  });
});
