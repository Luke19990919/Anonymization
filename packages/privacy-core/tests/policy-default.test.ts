import { describe, expect, it } from 'vitest';
import { classify, planMasks, type TextBox } from '../src/index.js';

// 整合不變量：classify 的輸出可直接交給 planMasks，且每個候選 box 都被遮罩覆蓋。
// 與具體政策無關（保守預設或正式政策都應成立）。
describe('policy → geometry integration', () => {
  it('classify 回傳的候選都能定位，且每個候選 box 都被遮蔽', () => {
    const boxes: TextBox[] = [
      { id: 'a', text: 'A123456789', rect: { x: 10, y: 10, w: 80, h: 12 }, confidence: 0.9, fontPx: 12 },
      { id: 'b', text: 'NT$ 1,234', rect: { x: 10, y: 40, w: 60, h: 12 }, confidence: 0.9, fontPx: 12 },
    ];
    const cands = classify(boxes, { frameWidth: 200, frameHeight: 100 });
    for (const c of cands) expect(typeof c.reason).toBe('string');
    const masks = planMasks(boxes, cands, 1, { width: 200, height: 100 });
    const masked = new Set(masks.flatMap((m) => m.sourceBoxIds));
    for (const c of cands) expect(masked.has(c.boxId)).toBe(true);
  });
});
