// contracts v0.10（PM 12-16 核准）：遮罩合併改成聯集，取代 v0.2 第 4 點的外接矩形。
// 這裡測 unionPieces 與 planMasks 的合併規則本身；隨機案例的覆蓋與上限性質在 geometry.test.ts。
import { describe, expect, it } from 'vitest';
import {
  MERGE_PIECE_CAP,
  expandRect,
  overlaps,
  planMasks,
  unionPieces,
  type Candidate,
  type Rect,
  type TextBox,
} from '../src/index.js';
import { rng } from './helpers.js';

const FRAME = { width: 400, height: 300 };
const box = (id: string, x: number, y: number, w: number, h: number): TextBox => ({
  id,
  text: '',
  rect: { x, y, w, h },
  confidence: 1,
  fontPx: h,
});
const cand = (boxId: string): Candidate => ({ boxId, category: 'phone', reason: 'T', confidence: 1 });

/** 像素集合（整數矩形），用來比對聯集。 */
function pixels(rects: readonly Rect[]): Set<number> {
  const s = new Set<number>();
  for (const r of rects) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) s.add(y * 10000 + x);
  return s;
}
const area = (rs: readonly Rect[]) => rs.reduce((a, r) => a + r.w * r.h, 0);
function expectDisjoint(rs: readonly Rect[]) {
  for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) expect(overlaps(rs[i]!, rs[j]!)).toBe(false);
}

describe('unionPieces', () => {
  it('L 形：塊互不重疊，像素集合等於聯集（不含角落）', () => {
    const a = { x: 10, y: 10, w: 100, h: 20 };
    const b = { x: 10, y: 10, w: 20, h: 100 };
    const p = unionPieces([a, b]);
    expectDisjoint(p);
    expect(pixels(p)).toEqual(pixels([a, b]));
    expect(area(p)).toBe(100 * 20 + 20 * 80);
  });

  it('x 範圍相同、上下相接的框 → 一塊', () => {
    expect(unionPieces([{ x: 5, y: 0, w: 30, h: 10 }, { x: 5, y: 10, w: 30, h: 10 }])).toEqual([{ x: 5, y: 0, w: 30, h: 20 }]);
  });

  it('同一個矩形重複兩次 → 一塊', () => {
    const r = { x: 3, y: 4, w: 5, h: 6 };
    expect(unionPieces([r, { ...r }])).toEqual([r]);
  });

  it('隨機整數矩形：塊互不重疊，像素集合等於聯集（2000 組）', () => {
    const r = rng(7);
    for (let k = 0; k < 2000; k++) {
      const n = 1 + Math.floor(r() * 6);
      const rs: Rect[] = [];
      for (let i = 0; i < n; i++) rs.push({ x: Math.floor(r() * 40), y: Math.floor(r() * 40), w: 1 + Math.floor(r() * 20), h: 1 + Math.floor(r() * 20) });
      const p = unionPieces(rs);
      expectDisjoint(p);
      expect(pixels(p)).toEqual(pixels(rs));
      for (const q of p) for (const v of [q.x, q.y, q.w, q.h]) expect(Number.isInteger(v)).toBe(true);
    }
  });
});

describe('planMasks — 聯集合併（contracts v0.10）', () => {
  it('L 形兩框只遮聯集；每一塊都列出兩個框', () => {
    const boxes = [box('a', 20, 20, 120, 16), box('b', 20, 20, 16, 120)];
    const masks = planMasks(boxes, [cand('a'), cand('b')], 1, FRAME);
    expect(masks.length).toBeGreaterThan(1);
    expectDisjoint(masks.map((m) => m.rect));
    for (const m of masks) expect(m.sourceBoxIds).toEqual(['a', 'b']);
    const bb = masks.map((m) => m.rect).reduce((u, r) => ({
      x: Math.min(u.x, r.x), y: Math.min(u.y, r.y),
      w: Math.max(u.x + u.w, r.x + r.w) - Math.min(u.x, r.x), h: Math.max(u.y + u.h, r.y + r.h) - Math.min(u.y, r.y),
    }));
    expect(area(masks.map((m) => m.rect))).toBeLessThan(bb.w * bb.h); // 角落沒遮
  });

  it('不重疊的框各自一塊（只碰到邊不算重疊）', () => {
    const masks = planMasks([box('a', 20, 20, 40, 16), box('b', 200, 20, 40, 16)], [cand('a'), cand('b')], 1, FRAME);
    expect(masks.map((m) => m.sourceBoxIds)).toEqual([['a'], ['b']]);
  });

  it(`塊數超過 ${MERGE_PIECE_CAP} × 框數 → 該群退回外接矩形（一塊）`, () => {
    // 10 直 10 橫的格子：聯集約 120 塊 > 4 × 20
    const boxes: TextBox[] = [];
    for (let i = 0; i < 10; i++) boxes.push(box(`v${i}`, 20 + i * 30, 10, 4, 280));
    for (let i = 0; i < 10; i++) boxes.push(box(`h${i}`, 10, 20 + i * 26, 360, 4));
    const masks = planMasks(boxes, boxes.map((b) => cand(b.id)), 1, FRAME);
    expect(masks).toHaveLength(1);
    expect([...masks[0]!.sourceBoxIds].sort()).toEqual(boxes.map((b) => b.id).sort());
  });

  it('退回外接矩形之後重新分群：蓋到的框併進同一群，輸出互不重疊', () => {
    const boxes: TextBox[] = [];
    for (let i = 0; i < 10; i++) boxes.push(box(`v${i}`, 20 + i * 30, 10, 4, 200));
    for (let i = 0; i < 10; i++) boxes.push(box(`h${i}`, 10, 20 + i * 20, 300, 4));
    // 落在格子的空格裡：外擴後和任何一條格線的 draft 都不重疊，但在外接矩形內
    const lone = box('lone', 30, 49, 10, 6);
    const draft = (b: TextBox) => expandRect(b.rect, 1);
    for (const b of boxes) expect(overlaps(draft(lone), draft(b)), `前提：lone 不碰 ${b.id}`).toBe(false);
    boxes.push(lone);
    const masks = planMasks(boxes, boxes.map((b) => cand(b.id)), 1, FRAME);
    expectDisjoint(masks.map((m) => m.rect));
    expect(masks).toHaveLength(1);
    expect(masks[0]!.sourceBoxIds).toContain('lone');
  });

  it('輸出排序：(y, x, sourceBoxId)；categories 依 CATEGORIES 順序', () => {
    const boxes = [box('a', 20, 20, 120, 16), box('b', 20, 20, 16, 120)];
    const masks = planMasks(boxes, [{ ...cand('a'), category: 'unknown_sensitive' }, cand('b')], 1, FRAME);
    for (let i = 1; i < masks.length; i++) {
      const p = masks[i - 1]!.rect, q = masks[i]!.rect;
      expect(p.y < q.y || (p.y === q.y && p.x <= q.x)).toBe(true);
    }
    for (const m of masks) expect(m.categories).toEqual(['phone', 'unknown_sensitive']);
  });

  it('小數座標、各種 dpiScale：輸出全是整數、互不重疊（500 組）', () => {
    const r = rng(11);
    for (let k = 0; k < 500; k++) {
      const dpi = [1, 1.125, 1.25, 1.5, 2, 2.025, 3][k % 7]!;
      const boxes: TextBox[] = [];
      for (let i = 0; i < 2 + Math.floor(r() * 5); i++)
        boxes.push(box(`b${i}`, r() * 300, r() * 200, 2 + r() * 80, 2 + r() * 40));
      const masks = planMasks(boxes, boxes.map((b) => cand(b.id)), dpi, FRAME);
      for (const m of masks) for (const v of [m.rect.x, m.rect.y, m.rect.w, m.rect.h]) expect(Number.isInteger(v)).toBe(true);
      expectDisjoint(masks.map((m) => m.rect));
    }
  });
});
