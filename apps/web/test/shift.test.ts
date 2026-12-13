import type { TextBox } from '@anon/privacy-core';
import { describe, expect, it } from 'vitest';
import { estimateVerticalShift, planShiftReuse, rowHashes, rowMatches } from '../src/sender/shift';

const W = 64;
const H = 120;

/** 內容列：每 6 列一行「文字」（4 列有圖樣、2 列空白），圖樣依內容列號而不同 */
function contentRow(c: number, x: number): number {
  if (c % 6 >= 4) return 0xffffffff; // 空白列
  return (Math.imul(c + 1, 2654435761) ^ Math.imul(x + 1, 40503)) >>> 0;
}

/** 依 rowOf(y, x) 產生 RGBA 影格（rowOf 回傳 32-bit 像素值） */
function frame(rowOf: (y: number, x: number) => number): Uint8Array {
  const buf = new Uint8Array(W * H * 4);
  const words = new Uint32Array(buf.buffer);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) words[y * W + x] = rowOf(y, x);
  return buf;
}
const scrolled = (s: number, header = 0) => frame((y, x) => (y < header ? contentRow(10_000 + y, x) : contentRow(y + s, x)));

/** 每一行文字一個框：內容列 c..c+4 → 影格 y = c − s */
function boxesAt(s: number, header = 0): TextBox[] {
  const out: TextBox[] = [];
  for (let y = 0; y < H; y++) {
    const c = y + s;
    if (y >= header && c % 6 === 0 && y + 4 <= H) out.push({ id: `c${c}`, text: `line${c}`, rect: { x: 0, y, w: W, h: 4 }, confidence: 1, fontPx: 4 });
  }
  return out;
}

function run(prev: Uint8Array, cur: Uint8Array, prevBoxes: TextBox[]) {
  const est = estimateVerticalShift(rowHashes(prev, W, H), rowHashes(cur, W, H), 90, 4);
  const d = est?.d ?? 0;
  const fixed = rowMatches(prev, cur, W, H, 0);
  const shifted = est ? rowMatches(prev, cur, W, H, d) : new Uint8Array(H);
  return { est, ...planShiftReuse(prevBoxes, fixed, shifted, d, 2, 2) };
}

describe('scroll shift reuse (ADR-011 §2)', () => {
  it('pure vertical scroll: reuses shifted boxes, re-OCRs only the newly exposed band (+1 line)', () => {
    const r = run(scrolled(0), scrolled(12), boxesAt(0));
    expect(r.est?.d).toBe(12);
    // 沿用的框位置 = 舊位置 − 12，內容 id 與目前影格相同
    const expected = boxesAt(12).filter((b) => b.rect.y + 4 + 2 <= H - 12);
    for (const b of expected) expect(r.reused.find((x) => x.id === b.id)?.rect.y).toBe(b.rect.y);
    // 新露出的是最下面 12 列，往上擴 2 列
    expect(r.dirty).toEqual([{ y0: H - 12 - 2, y1: H }]);
  });

  it('fixed header: header rows are kept in place, body uses the shift', () => {
    const prevBoxes = [{ id: 'hdr', text: 'Header', rect: { x: 0, y: 2, w: W, h: 4 }, confidence: 1, fontPx: 4 }, ...boxesAt(0, 12)];
    const r = run(scrolled(0, 12), scrolled(18, 12), prevBoxes);
    expect(r.est?.d).toBe(18);
    expect(r.reused.find((b) => b.id === 'hdr')?.rect.y).toBe(2); // 表頭原地沿用
    // 剛好在表頭下緣、捲進表頭後面的內容不能沿用（位置被表頭蓋住）
    for (const b of r.reused) if (b.id !== 'hdr') expect(b.rect.y).toBeGreaterThanOrEqual(12);
    // 表頭與捲動區交界：舊內容在 y = 12..30 之間被捲到表頭底下 → 不在任何沿用框中
    expect(r.reused.some((b) => b.id === 'c12')).toBe(false);
  });

  it('local scroll (only the left half scrolls): no full-row match → nothing reused from the moving part', () => {
    const prev = frame((y, x) => (x < W / 2 ? contentRow(y, x) : contentRow(5000 + y, x)));
    const cur = frame((y, x) => (x < W / 2 ? contentRow(y + 12, x) : contentRow(5000 + y, x)));
    const prevBoxes = boxesAt(0);
    const r = run(prev, cur, prevBoxes);
    // 有字的列整列都不一致（左半捲動、右半不動）→ 不沿用任何框，且所有有字的列都要重跑
    expect(r.reused).toEqual([]);
    for (const b of boxesAt(12)) expect(r.dirty.some((s) => s.y0 <= b.rect.y && s.y1 >= b.rect.y + 4)).toBe(true);
  });

  it('a single 1-pixel difference breaks the shift for that line', () => {
    const prev = scrolled(0);
    const cur = scrolled(12);
    const target = boxesAt(12).find((b) => b.rect.y > 30 && b.rect.y < 60)!;
    // 改目前影格中某一行的一個位元組
    const i = (target.rect.y + 1) * W * 4 + 17;
    cur[i] = cur[i]! ^ 1;
    const r = run(prev, cur, boxesAt(0));
    expect(r.est?.d).toBe(12);
    expect(r.reused.some((b) => b.id === target.id)).toBe(false);
    expect(r.dirty.some((s) => s.y0 <= target.rect.y && s.y1 >= target.rect.y + 4)).toBe(true);
    // 其他行仍可沿用
    expect(r.reused.length).toBeGreaterThan(5);
  });

  it('only blank rows in common → no shift estimate', () => {
    const prev = frame((y, x) => (y % 6 >= 4 ? 0xffffffff : contentRow(y, x)));
    const cur = frame((y, x) => (y % 6 >= 4 ? 0xffffffff : contentRow(9000 + y, x)));
    expect(run(prev, cur, []).est).toBeNull();
  });

  it('every reused box lies on rows that are byte-identical under its mapping (safety invariant)', () => {
    for (const s of [1, 5, 12, 40]) {
      const prev = scrolled(0);
      const cur = scrolled(s);
      const fixed = rowMatches(prev, cur, W, H, 0);
      const shifted = rowMatches(prev, cur, W, H, s);
      const r = planShiftReuse(boxesAt(0), fixed, shifted, s, 2, 2);
      for (const b of r.reused) {
        for (let y = b.rect.y; y < b.rect.y + b.rect.h; y++) expect(fixed[y] || shifted[y]).toBe(1);
        expect(r.dirty.some((d) => d.y0 < b.rect.y + b.rect.h && d.y1 > b.rect.y)).toBe(false);
      }
    }
  });

  it('shifts char geometry together with the box', () => {
    const box: TextBox = { id: 'a', text: 'ab', rect: { x: 0, y: 30, w: 10, h: 4 }, confidence: 1, fontPx: 4, chars: [{ start: 0, end: 1, rect: { x: 0, y: 30, w: 5, h: 4 } }] };
    const ones = new Uint8Array(H).fill(1);
    const r = planShiftReuse([box], new Uint8Array(H), ones, 10, 2, 2);
    expect(r.reused[0]!.rect.y).toBe(20);
    expect(r.reused[0]!.chars![0]!.rect.y).toBe(20);
  });
});
