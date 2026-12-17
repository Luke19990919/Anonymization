// planMasks 合併的效能 guard（PM 2026-12-16）：v0.10 的聯集合併曾經對每一塊重建整群的 ids／cats，
// 一整群 1536 個框時要 ~475 ms（修正後 ~12 ms，本機）。門檻刻意放寬（CI runner 比較慢），只抓「每塊 × 整群」這種量級的退步。
import { describe, expect, it } from 'vitest';
import { planMasks, type Candidate, type TextBox } from '../src/index.js';
import { HEAVY } from './helpers.js';

/** 磚牆排列：一行 32 個框、行內不相鄰；上下兩行錯開半格、高度重疊 2 px → 全部連成一群，塊數 ∝ 框數。 */
function brickPage(n: number): { boxes: TextBox[]; cands: Candidate[] } {
  const boxes: TextBox[] = Array.from({ length: n }, (_, i) => ({
    id: `b${String(i).padStart(4, '0')}`,
    text: '',
    confidence: 1,
    fontPx: 16,
    rect: { x: 10 + (i % 32) * 56 + (Math.floor(i / 32) % 2) * 28, y: 10 + Math.floor(i / 32) * 14, w: 50, h: 16 },
  }));
  return { boxes, cands: boxes.map((b) => ({ boxId: b.id, category: 'unknown_sensitive', reason: 'T', confidence: 1 })) };
}
const FRAME = { width: 1920, height: 4400 };
function medianMs(f: () => unknown, k = 5): number {
  const t: number[] = [];
  for (let i = 0; i < k; i++) {
    const a = performance.now();
    f();
    t.push(performance.now() - a);
  }
  return t.sort((a, b) => a - b)[Math.floor(k / 2)]!;
}

describe('planMasks 合併的效能 guard', () => {
  it('前提：磚牆頁真的是一整群、拆成很多塊、每塊都帶整群的 id', () => {
    const { boxes, cands } = brickPage(768);
    const masks = planMasks(boxes, cands, 1, FRAME);
    expect(masks.length).toBeGreaterThan(700);
    for (const m of masks) expect(m.sourceBoxIds.length).toBe(768);
    // 各塊的 sourceBoxIds 是各自的陣列（共用 Set 只在內部）
    expect(masks[0]!.sourceBoxIds).not.toBe(masks[1]!.sourceBoxIds);
  });

  it('768 個框 < 100 ms、1536 個框 < 200 ms（中位數；本機約 5／12 ms，退步的版本約 120／475 ms）', HEAVY, () => {
    const a = brickPage(768);
    const b = brickPage(1536);
    planMasks(a.boxes, a.cands, 1, FRAME); // 暖機
    const t768 = medianMs(() => planMasks(a.boxes, a.cands, 1, FRAME));
    const t1536 = medianMs(() => planMasks(b.boxes, b.cands, 1, FRAME));
    expect(t768, `768 boxes: ${t768.toFixed(1)} ms`).toBeLessThan(100);
    expect(t1536, `1536 boxes: ${t1536.toFixed(1)} ms`).toBeLessThan(200);
  });
});
