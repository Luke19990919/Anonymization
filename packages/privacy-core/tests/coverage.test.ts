// rectCoveredByMasks（contracts v0.10，PM 2026-12-16）：區域是否被遮罩的聯集完整覆蓋，不假設遮罩互不重疊。
import { describe, expect, it } from 'vitest';
import { clampRect, expandRect, planMasks, rectCoveredByMasks, type Candidate, type Rect, type TextBox } from '../src/index.js';
import { loadVector, rng } from './helpers.js';

const M = (x: number, y: number, w: number, h: number) => ({ rect: { x, y, w, h } });
/** 舊寫法（v0.9 以前的 S2 自檢）：某一塊遮罩單獨包住區域（每側容許 inset）。 */
const singleContains = (g: Rect, masks: readonly { rect: Rect }[], inset = 0) =>
  masks.some(({ rect: m }) => m.x <= g.x + inset && m.y <= g.y + inset && m.x + m.w >= g.x + g.w - inset && m.y + m.h >= g.y + g.h - inset);

/** 像素 oracle（整數矩形）：區域內每一個像素中心都落在某塊遮罩內。 */
function pixelOracle(g: Rect, masks: readonly { rect: Rect }[]): boolean {
  for (let y = g.y; y < g.y + g.h; y++)
    for (let x = g.x; x < g.x + g.w; x++)
      if (!masks.some(({ rect: m }) => x + 0.5 > m.x && x + 0.5 < m.x + m.w && y + 0.5 > m.y && y + 0.5 < m.y + m.h)) return false;
  return true;
}

describe('rectCoveredByMasks', () => {
  it('L 形（v0.10 聯集拆成兩塊）：沒有任何一塊單獨包住，但聯集完整覆蓋 → 舊寫法 false、新寫法 true', () => {
    const v = loadVector<{ cases: { name: string; expect: { masks: { rect: Rect }[] } }[] }>('geometry/plan-masks-v0.10-union.json');
    const c = v.cases.find((x) => x.name === 'union_l_shape_no_bbox')!;
    const masks = c.expect.masks;
    expect(masks.length).toBeGreaterThan(1);
    // 跨兩塊的區域：橫的那塊的左端 + 直的那塊的上端
    const a = masks[0]!.rect, b = masks[1]!.rect;
    const g = { x: Math.max(a.x, b.x), y: a.y, w: 20, h: a.h + 10 };
    expect(pixelOracle(g, masks)).toBe(true); // 前提：真的蓋滿
    expect(singleContains(g, masks)).toBe(false);
    expect(rectCoveredByMasks(g, masks)).toBe(true);
  });

  it('梳子形、上下接縫：跨好幾塊的區域照樣判成蓋住', () => {
    // 上下相接的三塊（接縫在 y=20、y=30）、寬度不同
    const masks = [M(10, 10, 80, 10), M(10, 20, 40, 10), M(10, 30, 80, 10)];
    expect(rectCoveredByMasks({ x: 12, y: 12, w: 30, h: 26 }, masks)).toBe(true);
    // 中間那塊比較窄：伸到 x ≥ 50 的區域在 y 20–30 沒蓋到
    expect(rectCoveredByMasks({ x: 12, y: 12, w: 50, h: 26 }, masks)).toBe(false);
    // 梳子：一條橫的 + 三根齒
    const comb = [M(0, 0, 60, 6), M(0, 6, 6, 20), M(27, 6, 6, 20), M(54, 6, 6, 20)];
    expect(rectCoveredByMasks({ x: 27, y: 2, w: 6, h: 20 }, comb)).toBe(true);
    expect(rectCoveredByMasks({ x: 26, y: 2, w: 7, h: 20 }, comb)).toBe(false);
  });

  it('差 1 px（區域比聯集多一欄、多一列、多出 3 px）→ false', () => {
    const masks = [M(10, 10, 50, 10), M(10, 20, 50, 10)];
    expect(rectCoveredByMasks({ x: 10, y: 10, w: 50, h: 20 }, masks)).toBe(true);
    expect(rectCoveredByMasks({ x: 10, y: 10, w: 51, h: 20 }, masks)).toBe(false);
    expect(rectCoveredByMasks({ x: 9, y: 10, w: 51, h: 20 }, masks)).toBe(false);
    expect(rectCoveredByMasks({ x: 10, y: 10, w: 50, h: 21 }, masks)).toBe(false);
    expect(rectCoveredByMasks({ x: 10, y: 10, w: 53, h: 20 }, masks)).toBe(false);
    // 聯集中間缺 1 px
    const holed = [M(0, 0, 10, 10), M(11, 0, 9, 10)];
    expect(rectCoveredByMasks({ x: 0, y: 0, w: 20, h: 10 }, holed)).toBe(false);
  });

  it('不假設遮罩互不重疊：重疊的面積不會蓋掉別處的空隙（交集面積加總會誤判成蓋滿）', () => {
    const g = { x: 0, y: 0, w: 10, h: 10 };
    // 左半邊被兩塊完全重疊的遮罩蓋住，右半邊是空的：加總 = 100 = 區域面積
    const masks = [M(0, 0, 5, 10), M(0, 0, 5, 10)];
    const sum = masks.reduce((s, { rect: m }) => s + Math.max(0, Math.min(10, m.x + m.w) - Math.max(0, m.x)) * Math.max(0, Math.min(10, m.y + m.h) - Math.max(0, m.y)), 0);
    expect(sum).toBe(100); // 前提：加總的寫法會誤判
    expect(rectCoveredByMasks(g, masks)).toBe(false);
    // 部分重疊加一個空隙
    expect(rectCoveredByMasks(g, [M(0, 0, 6, 10), M(3, 0, 5, 10), M(9, 0, 1, 10)])).toBe(false);
    expect(rectCoveredByMasks(g, [M(0, 0, 6, 10), M(3, 0, 5, 10), M(8, 0, 2, 10)])).toBe(true);
  });

  it('inset：每側容許不覆蓋的寬度；縮到沒有寬度時改成中央 1 px 的一條，不會自動通過', () => {
    const masks = [M(12, 12, 16, 6)];
    expect(rectCoveredByMasks({ x: 10, y: 10, w: 20, h: 10 }, masks)).toBe(false);
    expect(rectCoveredByMasks({ x: 10, y: 10, w: 20, h: 10 }, masks, 2)).toBe(true);
    // 寬 3、inset 2：縮成中央 1 px 寬的一條，仍然要被蓋住
    expect(rectCoveredByMasks({ x: 50, y: 10, w: 3, h: 10 }, [], 2)).toBe(false);
    expect(rectCoveredByMasks({ x: 50, y: 10, w: 3, h: 10 }, [M(51, 12, 1, 6)], 2)).toBe(true);
    expect(rectCoveredByMasks({ x: 50, y: 10, w: 3, h: 10 }, [M(50, 12, 1, 6)], 2)).toBe(false);
  });

  it('fail-closed：區域或 inset 不合法 → false；不合法的遮罩不算數', () => {
    const ok = [M(0, 0, 10, 10)];
    for (const g of [{ x: 0, y: 0, w: 0, h: 5 }, { x: 0, y: 0, w: 5, h: -1 }, { x: Number.NaN, y: 0, w: 5, h: 5 }, { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 5 }])
      expect(rectCoveredByMasks(g, ok), JSON.stringify(g)).toBe(false);
    expect(rectCoveredByMasks({ x: 1, y: 1, w: 5, h: 5 }, ok, -1)).toBe(false);
    expect(rectCoveredByMasks({ x: 1, y: 1, w: 5, h: 5 }, ok, Number.NaN)).toBe(false);
    expect(rectCoveredByMasks({ x: 1, y: 1, w: 5, h: 5 }, [])).toBe(false);
    for (const bad of [M(Number.NaN, 0, 10, 10), M(0, 0, Number.POSITIVE_INFINITY, 10), M(0, 0, -10, 10), M(0, 0, 10, 0)])
      expect(rectCoveredByMasks({ x: 1, y: 1, w: 5, h: 5 }, [bad]), JSON.stringify(bad.rect)).toBe(false);
  });

  it('與像素 oracle 一致：2000 組隨機整數矩形（含重疊、相接、小空隙）', () => {
    const r = rng(20261216);
    let covered = 0;
    for (let k = 0; k < 2000; k++) {
      const g = { x: Math.floor(r() * 20), y: Math.floor(r() * 20), w: 1 + Math.floor(r() * 12), h: 1 + Math.floor(r() * 12) };
      const masks = Array.from({ length: Math.floor(r() * 6) }, () => M(Math.floor(r() * 30) - 2, Math.floor(r() * 30) - 2, 1 + Math.floor(r() * 16), 1 + Math.floor(r() * 16)));
      // 一半的案例刻意從「蓋滿」出發再挖洞或不挖，讓 true 也有足夠的數量
      if (k % 2 === 0) masks.push(M(g.x, g.y, g.w, Math.ceil(g.h / 2)), M(g.x, g.y + Math.ceil(g.h / 2) - (k % 4 === 0 ? 0 : 1), g.w, g.h));
      const want = pixelOracle(g, masks);
      if (want) covered++;
      expect(rectCoveredByMasks(g, masks), `case ${k}`).toBe(want);
    }
    expect(covered).toBeGreaterThan(500);
  });

  it('planMasks 的輸出：每個 draft（外擴、夾邊後）都被完整覆蓋（7 個 union 向量 + 500 組隨機頁）', () => {
    type V = { cases: { dpiScale: number; frame: { width: number; height: number }; boxes: { id: string; rect: Rect }[]; candidates: { boxId: string; category: Candidate['category'] }[] }[] };
    const cases = loadVector<V>('geometry/plan-masks-v0.10-union.json').cases.map((c) => ({
      dpi: c.dpiScale,
      frame: c.frame,
      boxes: c.boxes.map((b): TextBox => ({ text: '', confidence: 1, fontPx: b.rect.h, ...b })),
      cands: c.candidates.map((x): Candidate => ({ reason: 'T', confidence: 1, ...x })),
    }));
    const r = rng(7);
    for (let k = 0; k < 500; k++) {
      const boxes: TextBox[] = Array.from({ length: 2 + Math.floor(r() * 8) }, (_, i) => ({ id: `b${i}`, text: '', confidence: 1, fontPx: 12, rect: { x: r() * 300, y: r() * 200, w: 2 + r() * 90, h: 2 + r() * 30 } }));
      cases.push({ dpi: [1, 1.25, 2, 2.025][k % 4]!, frame: { width: 400, height: 260 }, boxes, cands: boxes.map((b) => ({ boxId: b.id, category: 'phone', reason: 'T', confidence: 1 })) });
    }
    for (const c of cases) {
      const masks = planMasks(c.boxes, c.cands, c.dpi, c.frame);
      for (const b of c.boxes) {
        const d = clampRect(expandRect(b.rect, c.dpi), c.frame);
        if (d) expect(rectCoveredByMasks(d, masks), b.id).toBe(true);
      }
    }
  });
});
