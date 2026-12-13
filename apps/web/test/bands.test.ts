import type { TextBox, TileStatus } from '@anon/privacy-core';
import { describe, expect, it } from 'vitest';
import {
  balancedCuts,
  dedupe,
  fullArea,
  iou,
  keepBox,
  mergeAreas,
  overlapFromProfile,
  planIncremental,
  planRegion,
  reusableBoxes,
  settleAreas,
  snapToGaps,
  type Area,
} from '../src/sender/bands';
import { poolSize } from '../src/sender/ocr';

const box = (id: string, y: number, h = 20, x = 10, w = 100, text = id): TextBox => ({
  id,
  text,
  rect: { x, y, w, h },
  confidence: 1,
  fontPx: h,
});

describe('poolSize (ADR-005)', () => {
  it('N = min(hardwareConcurrency − 1, 6), at least 1', () => {
    expect(poolSize(10)).toBe(6);
    expect(poolSize(4)).toBe(3);
    expect(poolSize(1)).toBe(1);
    expect(poolSize(undefined)).toBe(1);
  });
});

describe('balancedCuts', () => {
  it('balances ink, not height, when text is concentrated', () => {
    // 前 300 列有文字（每 26 列一行，行高 16），其餘空白
    const prof = Array.from({ length: 1080 }, (_, y) => (y < 300 && y % 26 < 16 ? 50 : 0));
    const cuts = balancedCuts(prof, 4);
    expect(cuts).toHaveLength(3);
    expect(cuts.at(-1)!).toBeLessThan(320); // 全部切點都落在有字的區域附近
    for (const c of cuts) expect(prof[c]).toBe(0); // 切在空白列
  });
  it('falls back to equal height without ink', () => {
    expect(balancedCuts(new Array(400).fill(0), 4)).toEqual([100, 200, 300]);
  });
  it('overlap tracks the tallest line', () => {
    const prof = Array.from({ length: 200 }, (_, y) => (y >= 50 && y < 90 ? 1 : 0)); // 40 列高的字
    expect(overlapFromProfile(prof)).toBe(48);
    expect(overlapFromProfile(new Array(10).fill(0))).toBe(24);
  });
});

describe('planRegion + keepBox: every line kept by exactly one band', () => {
  it('cores partition keep; each line lies fully inside its owner OCR range', () => {
    const keep = fullArea(1920, 1080);
    const prof = Array.from({ length: 1080 }, (_, y) => (y % 26 < 16 ? 30 : 0));
    const region = planRegion(keep, 1920, 1080, 6, 40, prof);
    expect(region.bands).toHaveLength(6);
    expect(region.bands[0]!.core.y0).toBe(0);
    expect(region.bands.at(-1)!.core.y1).toBe(1080);
    for (let i = 1; i < region.bands.length; i++) expect(region.bands[i]!.core.y0).toBe(region.bands[i - 1]!.core.y1);
    for (let y = 0; y + 40 <= 1080; y += 7) {
      const b = box('x', y, 40);
      const owners = region.bands.filter((band, i) => keepBox(b.rect, band, region, i === 0, i === region.bands.length - 1));
      expect(owners).toHaveLength(1);
      expect(b.rect.y).toBeGreaterThanOrEqual(owners[0]!.ocr.y0);
      expect(b.rect.y + b.rect.h).toBeLessThanOrEqual(owners[0]!.ocr.y1);
    }
  });
  it('keeps boxes crossing keep edges, drops boxes only in the margins', () => {
    const keep: Area = { x0: 500, x1: 900, y0: 320, y1: 448 };
    const region = planRegion(keep, 1920, 1080, 1, 40, new Array(128).fill(0));
    const band = region.bands[0]!;
    expect(band.ocr).toEqual({ x0: 460, x1: 940, y0: 280, y1: 488 });
    const k = (x: number, y: number, w = 100) => keepBox({ x, y, w, h: 20 }, band, region, true, true);
    expect(k(600, 310)).toBe(true); // 跨上界
    expect(k(600, 440)).toBe(true); // 跨下界
    expect(k(450, 360, 80)).toBe(true); // 跨左界
    expect(k(600, 285)).toBe(false); // 只在上邊距
    expect(k(910, 360, 25)).toBe(false); // 只在右邊距
  });
});

describe('dedupe', () => {
  it('drops same-text overlapping duplicates only', () => {
    const a = box('a', 100, 20, 10, 100, 'hello');
    const b = box('b', 101, 20, 11, 100, 'hello');
    const c = box('c', 101, 20, 11, 100, 'world');
    expect(iou(a.rect, b.rect)).toBeGreaterThan(0.6);
    expect(dedupe([a, b, c]).map((x) => x.id)).toEqual(['a', 'c']);
  });
});

describe('planIncremental (b′)', () => {
  const W = 256;
  const H = 256; // 4×4 tiles of 64
  const all = (s: TileStatus) => new Array<TileStatus>(16).fill(s);

  it('identical frame → nothing to OCR', () => {
    expect(planIncremental(all('IDENTICAL'), W, H, 64)).toEqual({ full: false, areas: [] });
  });
  it('one changed tile → dilated by one tile in every direction', () => {
    const s = all('IDENTICAL');
    s[1 * 4 + 2] = 'CHANGED';
    expect(planIncremental(s, W, H, 64)).toEqual({ full: false, areas: [{ x0: 64, y0: 0, x1: 256, y1: 192 }] });
  });
  it('UNVERIFIED counts as changed; neighbouring dilations merge', () => {
    const s = all('IDENTICAL');
    s[0] = 'UNVERIFIED';
    s[2] = 'CHANGED';
    expect(planIncremental(s, W, H, 64)).toEqual({ full: false, areas: [{ x0: 0, y0: 0, x1: 256, y1: 128 }] });
  });
  it('scene change (> 50% changed) or bad input → full page', () => {
    expect(planIncremental(all('CHANGED'), W, H, 64)).toEqual({ full: true });
    expect(planIncremental([], W, H, 64)).toEqual({ full: true });
  });
  it('mergeAreas merges transitively', () => {
    expect(
      mergeAreas([
        { x0: 0, y0: 0, x1: 10, y1: 10 },
        { x0: 20, y0: 0, x1: 30, y1: 10 },
        { x0: 5, y0: 5, x1: 25, y1: 8 },
      ]),
    ).toEqual([{ x0: 0, y0: 0, x1: 30, y1: 10 }]);
  });
});

describe('settleAreas: never splits a word', () => {
  // 一行文字：x 100..700 有字，但 380..400 是 20px 的詞間空白；其他地方空白
  const W = 1000;
  const ink = Array.from({ length: W }, (_, x) => (x >= 100 && x < 700 && !(x >= 380 && x < 400) ? 5 : 0));
  const colInkFor = () => ink;

  it('snaps edges outward into blank gaps wide enough', () => {
    // 邊緣落在文字與空白的交界：左邊是第一個有字的欄，右邊是第一個空白欄
    expect(snapToGaps({ x0: 300, x1: 350, y0: 0, y1: 20 }, ink, 12)).toEqual({ x0: 100, x1: 380, y0: 0, y1: 20 });
    // gap 比詞間空白寬 → 推到整段文字外
    expect(snapToGaps({ x0: 300, x1: 350, y0: 0, y1: 20 }, ink, 30)).toEqual({ x0: 100, x1: 700, y0: 0, y1: 20 });
  });
  it('is idempotent', () => {
    for (const gap of [12, 30]) {
      const once = snapToGaps({ x0: 300, x1: 350, y0: 0, y1: 20 }, ink, gap);
      expect(snapToGaps(once, ink, gap)).toEqual(once);
    }
  });
  it('grows to cover every old box it touches, then reuses only untouched boxes', () => {
    const prev = [box('left', 0, 20, 120, 250), box('right', 0, 20, 410, 280), box('below', 200, 20, 120, 250)];
    const areas = settleAreas([{ x0: 300, x1: 350, y0: 0, y1: 20 }], prev, colInkFor, 12, W);
    for (const b of prev.slice(0, 1)) {
      const a = areas[0]!;
      expect(a.x0).toBeLessThanOrEqual(b.rect.x);
      expect(a.x1).toBeGreaterThanOrEqual(b.rect.x + b.rect.w);
    }
    // 與 left 相交 → 整個 left 涵蓋；right 在空白另一側 → 沿用
    expect(reusableBoxes(prev, areas).map((b) => b.id)).toEqual(['right', 'below']);
  });
  it('every reused box is disjoint from every re-OCR area', () => {
    const prev = Array.from({ length: 30 }, (_, i) => box(`b${i}`, (i % 6) * 30, 20, 50 + Math.floor(i / 6) * 180, 160));
    const areas = settleAreas([{ x0: 400, x1: 460, y0: 40, y1: 100 }], prev, colInkFor, 12, W);
    const reused = reusableBoxes(prev, areas);
    for (const b of reused) {
      for (const a of areas) {
        const hit = b.rect.x < a.x1 && b.rect.x + b.rect.w > a.x0 && b.rect.y < a.y1 && b.rect.y + b.rect.h > a.y0;
        expect(hit).toBe(false);
      }
    }
    // 被丟掉的舊框都完整落在某個重跑範圍內（會被重新辨識）
    for (const b of prev.filter((p) => !reused.includes(p))) {
      expect(
        areas.some((a) => a.x0 <= b.rect.x && a.x1 >= b.rect.x + b.rect.w && a.y0 <= b.rect.y && a.y1 >= b.rect.y + b.rect.h),
      ).toBe(true);
    }
  });
});
