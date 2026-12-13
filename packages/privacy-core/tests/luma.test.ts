import { describe, expect, it } from 'vitest';
import { LumaError, toLuma } from '../src/index.js';
import { loadVector } from './helpers.js';

type C = { name: string; w: number; h: number; rgba: number[]; bgra: number[]; expect: number[] };
const V = loadVector<{ cases: C[] }>('geometry/luma.json');

describe('toLuma — test vectors（Python 獨立實作產生）', () => {
  for (const c of V.cases) {
    it(c.name, () => {
      expect([...toLuma(new Uint8Array(c.rgba), c.w, c.h, 'RGBA')]).toEqual(c.expect);
      expect([...toLuma(new Uint8Array(c.bgra), c.w, c.h, 'BGRA')]).toEqual(c.expect);
      // canvas ImageData 用的是 Uint8ClampedArray
      expect([...toLuma(new Uint8ClampedArray(c.rgba), c.w, c.h, 'RGBA')]).toEqual(c.expect);
    });
  }
});

describe('toLuma — 窮舉與驗證', () => {
  it('對所有 R、G 與 B ∈ {0, 1, 127, 128, 254, 255}：結果 = floor((77R+150G+29B)/256)，且在 0–255', () => {
    const bs = [0, 1, 127, 128, 254, 255];
    const px = new Uint8Array(256 * 256 * 4);
    for (const b of bs) {
      for (let i = 0; i < 65536; i++) px.set([i >> 8, i & 255, b, 255], i * 4);
      const out = toLuma(px, 256, 256, 'RGBA');
      for (let i = 0; i < 65536; i++) expect(out[i]).toBe(Math.floor(((i >> 8) * 77 + (i & 255) * 150 + b * 29) / 256));
    }
  });
  it('尺寸、長度、格式不合法 → LumaError', () => {
    expect(() => toLuma(new Uint8Array(8), 2, 1, 'RGBA')).not.toThrow();
    expect(() => toLuma(new Uint8Array(7), 2, 1, 'RGBA')).toThrow(LumaError);
    expect(() => toLuma(new Uint8Array(12), 2, 1, 'RGBA')).toThrow(LumaError);
    expect(() => toLuma(new Uint8Array(0), 0, 1, 'RGBA')).toThrow(LumaError);
    expect(() => toLuma(new Uint8Array(8), 2.5, 1, 'RGBA')).toThrow(LumaError);
    expect(() => toLuma(new Uint8Array(8), 2, 1, 'ARGB' as never)).toThrow(LumaError);
  });
});
