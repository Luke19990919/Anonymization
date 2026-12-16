import { describe, expect, it } from 'vitest';
import {
  MaskPlanningError,
  UnlocatableCandidateError,
  coverageBounds,
  expandRect,
  overlaps,
  planMasks,
  pxPerPt,
  resolveInkSourceRegion,
  resolveSourceRegion,
  SNAP_EPSILON,
  type Candidate,
  type Category,
  type CharBox,
  type TextSpan,
  type FrameSize,
  type Rect,
  type TextBox,
} from '../src/index.js';
import { loadVector, rng } from './helpers.js';
import { DPI_SCALES, randomCase } from './randomCases.js';

type VBox = { id: string; rect: Rect; text?: string; chars?: CharBox[] };
type VCase = {
  name: string;
  dpiScale: number;
  frame: FrameSize;
  boxes: VBox[];
  candidates: { boxId: string; category: Category; span?: TextSpan }[];
  expect: { masks: { rect: Rect; sourceBoxIds: string[]; categories: Category[] }[] } | { error: string };
};

const toBox = (b: VBox): TextBox => {
  const box: TextBox = { id: b.id, text: b.text ?? '', rect: b.rect, confidence: 1, fontPx: b.rect.h };
  if (b.chars) box.chars = b.chars;
  return box;
};
const toCand = (c: { boxId: string; category: Category; span?: TextSpan }): Candidate => ({ ...c, reason: 'TEST', confidence: 1 });

describe('planMasks — test vectors', () => {
  const vec = loadVector<{ cases: VCase[] }>('geometry/plan-masks.json');
  for (const c of vec.cases) {
    it(c.name, () => {
      const run = () => planMasks(c.boxes.map(toBox), c.candidates.map(toCand), c.dpiScale, c.frame);
      if ('error' in c.expect) {
        let err: unknown;
        try {
          run();
        } catch (e) {
          err = e;
        }
        expect(err).toBeInstanceOf(MaskPlanningError);
        expect((err as MaskPlanningError).code).toBe(c.expect.error);
        return;
      }
      const got = run();
      expect(got.map((m) => ({ rect: m.rect, sourceBoxIds: m.sourceBoxIds, categories: m.categories }))).toEqual(
        c.expect.masks,
      );
      for (const m of got) {
        expect(m.sourceBoxId).toBe(m.sourceBoxIds[0]);
        expect(m.category).toBe(m.categories[0]);
      }
    });
  }
});

describe('planMasks — units', () => {
  it('1pt = dpiScale × 96/72 px', () => {
    expect(pxPerPt(1)).toBeCloseTo(4 / 3, 12);
    expect(pxPerPt(1.5)).toBe(2);
    expect(pxPerPt(2)).toBeCloseTo(8 / 3, 12);
  });

  it('unlocatable candidate throws UnlocatableCandidateError', () => {
    expect(() => planMasks([], [toCand({ boxId: 'x', category: 'phone' })], 1, { width: 10, height: 10 })).toThrow(
      UnlocatableCandidateError,
    );
  });

  it('snaps float noise so exact-integer edges do not grow an extra pixel', () => {
    // x+w+pad = 14.000000000000002：未吸附時 ceil 會是 15（多 1px），吸附後為 14。
    const x = 31 / 3;
    const w = 7 / 3;
    expect(x + w + pxPerPt(1)).toBeGreaterThan(14);
    expect(expandRect({ x, y: 10, w, h: 4 }, 1)).toEqual({ x: 9, y: 8, w: 5, h: 8 });
  });
});

// ───── 完整覆蓋與尺寸上限（隨機性質測試，決定性種子） ─────

/** 包含判斷，容許 SNAP_EPSILON 的浮點雜訊（規格第 2 點：與整數相差 ≤ 1e-9 先吸附）。 */
const contains = (outer: Rect, inner: Rect) =>
  outer.x <= inner.x + SNAP_EPSILON &&
  outer.y <= inner.y + SNAP_EPSILON &&
  outer.x + outer.w >= inner.x + inner.w - SNAP_EPSILON &&
  outer.y + outer.h >= inner.y + inner.h - SNAP_EPSILON;

function clip(r: Rect, f: FrameSize): Rect | null {
  const x0 = Math.max(0, r.x),
    y0 = Math.max(0, r.y);
  const x1 = Math.min(f.width, r.x + r.w),
    y1 = Math.min(f.height, r.y + r.h);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

describe('planMasks — 完整覆蓋（coverage）', () => {
  it('每個候選的來源區域（整框或 span，每側外擴 1pt，夾在影格內）都被某個遮罩完整覆蓋：500 組隨機案例', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const { dpiScale, frame, boxes, cands } = randomCase(seed);
      const masks = planMasks(boxes, cands, dpiScale, frame);
      for (const c of cands) {
        const box = boxes.find((b) => b.id === c.boxId)!;
        // 來源區域：沒有灰階影像時，span 一律退回整個框（contracts v0.8）
        const region = resolveInkSourceRegion(box, { rect: box.rect, status: box.inkStatus }, c.span, undefined, frame).rect;
        const need = clip(coverageBounds(region, dpiScale).required, frame);
        if (!need) continue;
        // contracts v0.10：一個來源區域可能被拆在同一群的幾塊裡。遮罩互不重疊，所以
        // 「need ∩ 各遮罩」的面積加總 = need 的面積 ⇔ 完整覆蓋；碰到 need 的每一塊都要列出這個框
        let covered = 0;
        for (const m of masks) {
          const w = Math.min(m.rect.x + m.rect.w, need.x + need.w) - Math.max(m.rect.x, need.x);
          const h = Math.min(m.rect.y + m.rect.h, need.y + need.h) - Math.max(m.rect.y, need.y);
          if (w <= 0 || h <= 0) continue;
          covered += w * h;
          expect(m.sourceBoxIds, `seed ${seed} box ${c.boxId}`).toContain(c.boxId);
        }
        expect(Math.abs(covered - need.w * need.h), `seed ${seed} box ${c.boxId}`).toBeLessThan(1e-6);
      }
    }
  });

  it('輸出遮罩為整數像素、在影格內、彼此沒有正面積重疊', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const { dpiScale, frame, boxes, cands } = randomCase(seed);
      const masks = planMasks(boxes, cands, dpiScale, frame);
      for (const m of masks) {
        for (const v of [m.rect.x, m.rect.y, m.rect.w, m.rect.h]) expect(Number.isInteger(v)).toBe(true);
        expect(m.rect.w).toBeGreaterThan(0);
        expect(m.rect.h).toBeGreaterThan(0);
        expect(contains({ x: 0, y: 0, w: frame.width, h: frame.height }, m.rect)).toBe(true);
      }
      for (let i = 0; i < masks.length; i++)
        for (let j = i + 1; j < masks.length; j++) expect(overlaps(masks[i]!.rect, masks[j]!.rect)).toBe(false);
    }
  });
});

describe('planMasks — 尺寸上限（precision upper bound）', () => {
  it('單一框：每側外擴 e 滿足 pad ≤ e < pad+1px，且 e < 2pt（不得變成每側 2pt）', () => {
    const r = rng(42);
    for (const dpiScale of DPI_SCALES) {
      const pad = pxPerPt(dpiScale);
      for (let k = 0; k < 400; k++) {
        const rect = { x: 50 + r() * 100, y: 50 + r() * 100, w: r() * 80, h: 1 + r() * 30 };
        const m = expandRect(rect, dpiScale);
        const sides = [
          rect.x - m.x,
          rect.y - m.y,
          m.x + m.w - (rect.x + rect.w),
          m.y + m.h - (rect.y + rect.h),
        ];
        for (const e of sides) {
          expect(e).toBeGreaterThanOrEqual(pad - 1e-9);
          expect(e).toBeLessThan(pad + 1);
          expect(e).toBeLessThan(2 * pad);
        }
        // 寬高總外擴：≥ 2pt 且 < 2pt + 2px
        expect(m.w - rect.w).toBeGreaterThanOrEqual(2 * pad - 1e-9);
        expect(m.w - rect.w).toBeLessThan(2 * pad + 2);
      }
    }
  });

  /** 每個候選解析後的來源區域，及其外擴＋夾邊後的矩形。 */
  function regionsOf(c: ReturnType<typeof randomCase>) {
    return c.cands.map((cand) => {
      const box = c.boxes.find((b) => b.id === cand.boxId)!;
      const region = resolveInkSourceRegion(box, { rect: box.rect, status: box.inkStatus }, cand.span, undefined, c.frame);
      return { boxId: cand.boxId, region, placed: clip(expandRect(region.rect, c.dpiScale), c.frame) };
    });
  }

  it('planMasks 輸出（含合併）不超過組成它的來源區域尺寸上限的外接矩形', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const rc = randomCase(seed);
      const regions = regionsOf(rc);
      for (const m of planMasks(rc.boxes, rc.cands, rc.dpiScale, rc.frame)) {
        // 組成者（contracts v0.10）：這一塊所屬的群 = 它列出的框；其他群的區域不可能和它正面積重疊
        const ids = new Set(m.sourceBoxIds);
        const parts = regions.filter((g) => g.placed && ids.has(g.boxId));
        expect(parts.length, `seed ${seed}`).toBeGreaterThan(0);
        for (const g of regions) if (g.placed && !ids.has(g.boxId)) expect(overlaps(m.rect, g.placed)).toBe(false);
        const limits = parts.map((g) => coverageBounds(g.region.rect, rc.dpiScale).limit);
        const x0 = Math.min(...limits.map((l) => l.x));
        const y0 = Math.min(...limits.map((l) => l.y));
        const x1 = Math.max(...limits.map((l) => l.x + l.w));
        const y1 = Math.max(...limits.map((l) => l.y + l.h));
        expect(m.rect.x).toBeGreaterThan(x0);
        expect(m.rect.y).toBeGreaterThan(y0);
        expect(m.rect.x + m.rect.w).toBeLessThan(x1);
        expect(m.rect.y + m.rect.h).toBeLessThan(y1);
        expect(new Set(parts.map((g) => g.boxId))).toEqual(new Set(m.sourceBoxIds));
      }
    }
  });

  it('只由單一來源區域組成的遮罩：每側外擴嚴格小於 2pt；沒有灰階影像時不產生 span 遮罩（v0.8）', () => {
    let spanMasks = 0;
    for (let seed = 1; seed <= 500; seed++) {
      const rc = randomCase(seed);
      const regions = regionsOf(rc);
      const pad = pxPerPt(rc.dpiScale);
      for (const m of planMasks(rc.boxes, rc.cands, rc.dpiScale, rc.frame)) {
        // 用所屬的群（列出的框）判斷：只有一個來源區域的群，輸出就是那個區域本身（v0.10 的帶狀塊不會誤判）
        const ids = new Set(m.sourceBoxIds);
        const parts = regions.filter((g) => g.placed && ids.has(g.boxId));
        const distinct = new Set(parts.map((g) => JSON.stringify(g.region.rect)));
        if (distinct.size !== 1) continue;
        const b = parts[0]!.region.rect;
        if (parts[0]!.region.mode === 'span') spanMasks++;
        expect(b.x - m.rect.x).toBeLessThan(2 * pad);
        expect(b.y - m.rect.y).toBeLessThan(2 * pad);
        expect(m.rect.x + m.rect.w - (b.x + b.w)).toBeLessThan(2 * pad);
        expect(m.rect.y + m.rect.h - (b.y + b.h)).toBeLessThan(2 * pad);
      }
    }
    expect(spanMasks).toBe(0);
  });
});

describe('resolveSourceRegion — span 退回原因（contracts v0.5）', () => {
  const NAME = '姓名：王小明';
  const chars: CharBox[] = [...NAME].map((_, i) => ({ start: i, end: i + 1, rect: { x: 100 + 12 * i, y: 50, w: 12, h: 12 } }));
  const box: TextBox = { id: 'n', text: NAME, rect: { x: 100, y: 50, w: 72, h: 12 }, confidence: 1, fontPx: 12, chars };

  it('有字元幾何：只取值「王小明」', () => {
    expect(resolveSourceRegion(box, { start: 3, end: 6 })).toEqual({
      rect: { x: 136, y: 50, w: 36, h: 12 },
      mode: 'span',
      range: { start: 3, end: 6 },
    });
  });

  it.each([
    ['NO_CHAR_GEOMETRY', { ...box, chars: undefined }, { start: 3, end: 6 }],
    ['INVALID_SPAN', box, { start: 3, end: 7 }],
    ['INVALID_SPAN', box, { start: 4, end: 4 }],
    ['INVALID_SPAN', box, { start: 1.5, end: 3 }],
    ['SPAN_NOT_COVERED', { ...box, chars: chars.filter((c) => c.start !== 4) }, { start: 3, end: 6 }],
    ['INVALID_CHAR_GEOMETRY', { ...box, chars: [...chars, { start: 6, end: 5, rect: chars[0]!.rect }] }, { start: 3, end: 6 }],
  ] as const)('%s → 退回整個框', (fallback, b, span) => {
    const r = resolveSourceRegion(b as TextBox, span);
    expect(r.mode).toBe('box');
    expect(r.fallback).toBe(fallback);
    expect(r.rect).toEqual(box.rect);
  });
});
