import { describe, expect, it } from 'vitest';
import {
  MaskPlanningError,
  UnlocatableCandidateError,
  coverageBounds,
  expandRect,
  overlaps,
  planMasks,
  pxPerPt,
  type Candidate,
  type Category,
  type FrameSize,
  type Rect,
  type TextBox,
} from '../src/index.js';
import { loadVector, rng } from './helpers.js';
import { DPI_SCALES, randomCase } from './randomCases.js';

type VBox = { id: string; rect: Rect };
type VCase = {
  name: string;
  dpiScale: number;
  frame: FrameSize;
  boxes: VBox[];
  candidates: { boxId: string; category: Category }[];
  expect: { masks: { rect: Rect; sourceBoxIds: string[]; categories: Category[] }[] } | { error: string };
};

const toBox = (b: VBox): TextBox => ({ id: b.id, text: '', rect: b.rect, confidence: 1, fontPx: b.rect.h });
const toCand = (c: { boxId: string; category: Category }): Candidate => ({ ...c, reason: 'TEST', confidence: 1 });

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

const contains = (outer: Rect, inner: Rect) =>
  outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.w >= inner.x + inner.w && outer.y + outer.h >= inner.y + inner.h;

function clip(r: Rect, f: FrameSize): Rect | null {
  const x0 = Math.max(0, r.x),
    y0 = Math.max(0, r.y);
  const x1 = Math.min(f.width, r.x + r.w),
    y1 = Math.min(f.height, r.y + r.h);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

describe('planMasks — 完整覆蓋（coverage）', () => {
  it('每個候選框（每側外擴 1pt，夾在影格內）都被某個遮罩完整覆蓋：500 組隨機案例', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const { dpiScale, frame, boxes, cands } = randomCase(seed);
      const masks = planMasks(boxes, cands, dpiScale, frame);
      for (const c of cands) {
        const box = boxes.find((b) => b.id === c.boxId)!;
        const need = clip(coverageBounds(box.rect, dpiScale).required, frame);
        if (!need) continue;
        const holder = masks.find((m) => m.sourceBoxIds.includes(c.boxId));
        expect(holder, `seed ${seed} box ${c.boxId}`).toBeDefined();
        expect(contains(holder!.rect, need), `seed ${seed} box ${c.boxId}`).toBe(true);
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

  it('planMasks 輸出（含合併）不超過來源框尺寸上限的外接矩形', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const { dpiScale, frame, boxes, cands } = randomCase(seed);
      for (const m of planMasks(boxes, cands, dpiScale, frame)) {
        const limits = m.sourceBoxIds.map((id) => coverageBounds(boxes.find((b) => b.id === id)!.rect, dpiScale).limit);
        const x0 = Math.min(...limits.map((l) => l.x));
        const y0 = Math.min(...limits.map((l) => l.y));
        const x1 = Math.max(...limits.map((l) => l.x + l.w));
        const y1 = Math.max(...limits.map((l) => l.y + l.h));
        expect(m.rect.x).toBeGreaterThan(x0);
        expect(m.rect.y).toBeGreaterThan(y0);
        expect(m.rect.x + m.rect.w).toBeLessThan(x1);
        expect(m.rect.y + m.rect.h).toBeLessThan(y1);
      }
    }
  });

  it('未合併的遮罩：每側外擴嚴格小於 2pt', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const { dpiScale, frame, boxes, cands } = randomCase(seed);
      const pad = pxPerPt(dpiScale);
      for (const m of planMasks(boxes, cands, dpiScale, frame)) {
        if (m.sourceBoxIds.length !== 1) continue;
        const b = boxes.find((x) => x.id === m.sourceBoxId)!.rect;
        expect(b.x - m.rect.x).toBeLessThan(2 * pad);
        expect(b.y - m.rect.y).toBeLessThan(2 * pad);
        expect(m.rect.x + m.rect.w - (b.x + b.w)).toBeLessThan(2 * pad);
        expect(m.rect.y + m.rect.h - (b.y + b.h)).toBeLessThan(2 * pad);
      }
    }
  });
});
