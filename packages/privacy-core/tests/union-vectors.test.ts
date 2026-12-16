// 看守給前端的接縫向量檔（contracts v0.10 第 4 點）：plan-masks-v0.10-union.json 的期望值、接縫與反例像素
// 必須和 planMasks 目前的輸出一致。檔案過期 → 這裡失敗，前端的 sanitize 測試不會默默用到舊值。
import { describe, expect, it } from 'vitest';
import { clampRect, expandRect, planMasks, type Candidate, type MaskRect, type Rect, type TextBox } from '../src/index.js';
import { loadVector } from './helpers.js';

type Seam = { upperOrLeft: number; lowerOrRight: number; axis: 'row' | 'col'; at: number; from: number; to: number };
type VCase = {
  name: string;
  dpiScale: number;
  frame: { width: number; height: number };
  boxes: { id: string; rect: Rect; text?: string; confidence?: number; fontPx?: number }[];
  candidates: { boxId: string; category: Candidate['category']; reason?: string; confidence?: number }[];
  expect: { masks: Pick<MaskRect, 'rect' | 'sourceBoxIds' | 'categories'>[] };
  seams: Seam[];
  negativeHole: Rect | null;
};

const vec = loadVector<{ cases: VCase[] }>('geometry/plan-masks-v0.10-union.json');
const inside = (r: Rect, x: number, y: number) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;

describe('plan-masks-v0.10-union.json（給前端的接縫向量）', () => {
  it('7 個案例都在，名稱和 plan-masks.json 附加的 union 案例相同', () => {
    const names = vec.cases.map((c) => c.name);
    expect(names).toHaveLength(7);
    const main = loadVector<{ cases: { name: string }[] }>('geometry/plan-masks.json').cases.map((c) => c.name);
    for (const n of names) expect(main).toContain(n);
  });

  for (const c of vec.cases) {
    describe(c.name, () => {
      const boxes: TextBox[] = c.boxes.map((b) => ({ text: '', confidence: 1, fontPx: b.rect.h, ...b }));
      const cands: Candidate[] = c.candidates.map((x) => ({ reason: 'T', confidence: 1, ...x }));
      const masks = planMasks(boxes, cands, c.dpiScale, c.frame);

      it('expect 等於 planMasks 目前的輸出', () => {
        expect(masks.map((m) => ({ rect: m.rect, sourceBoxIds: m.sourceBoxIds, categories: m.categories }))).toEqual(c.expect.masks);
      });

      it('seams：列出的每一條都是兩塊真的共用的邊；沒有漏列的接縫', () => {
        const ms = c.expect.masks.map((m) => m.rect);
        for (const s of c.seams) {
          const a = ms[s.upperOrLeft]!, b = ms[s.lowerOrRight]!;
          if (s.axis === 'row') {
            expect(a.y + a.h).toBe(s.at);
            expect(b.y).toBe(s.at);
            expect(Math.max(a.x, b.x)).toBe(s.from);
            expect(Math.min(a.x + a.w, b.x + b.w)).toBe(s.to);
          } else {
            expect(a.x + a.w).toBe(s.at);
            expect(b.x).toBe(s.at);
            expect(Math.max(a.y, b.y)).toBe(s.from);
            expect(Math.min(a.y + a.h, b.y + b.h)).toBe(s.to);
          }
          expect(s.to).toBeGreaterThan(s.from);
        }
        let shared = 0;
        for (let i = 0; i < ms.length; i++)
          for (let j = 0; j < ms.length; j++) {
            if (i === j) continue;
            const a = ms[i]!, b = ms[j]!;
            const row = a.y + a.h === b.y && Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x);
            const col = a.x + a.w === b.x && Math.min(a.y + a.h, b.y + b.h) > Math.max(a.y, b.y);
            if (row || col) shared++;
          }
        expect(c.seams).toHaveLength(shared);
      });

      if (c.negativeHole) {
        it('negativeHole：1 px、在 draft 聯集內、緊貼某條接縫、避開所有遮罩的四角和中心', () => {
          const h = c.negativeHole!;
          expect([h.w, h.h]).toEqual([1, 1]);
          const drafts = boxes.map((b) => clampRect(expandRect(b.rect, c.dpiScale), c.frame)).filter((d): d is Rect => d !== null);
          expect(drafts.some((d) => inside(d, h.x, h.y))).toBe(true);
          const onSeam = c.seams.some((s) =>
            s.axis === 'row'
              ? h.x >= s.from && h.x < s.to && (h.y === s.at || h.y === s.at - 1)
              : h.y >= s.from && h.y < s.to && (h.x === s.at || h.x === s.at - 1),
          );
          expect(onSeam).toBe(true);
          for (const { rect: r } of c.expect.masks)
            for (const [px, py] of [
              [r.x, r.y],
              [r.x + r.w - 1, r.y],
              [r.x, r.y + r.h - 1],
              [r.x + r.w - 1, r.y + r.h - 1],
              [r.x + Math.floor(r.w / 2), r.y + Math.floor(r.h / 2)],
            ] as const)
              expect(px === h.x && py === h.y).toBe(false);
        });
      }
    });
  }
});
