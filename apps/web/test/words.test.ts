import { classify, planMasks, type Rect } from '@anon/privacy-core';
import { describe, expect, it } from 'vitest';
import { planDisplay } from '../src/shared/display';
import { toLuma } from '@anon/privacy-core';
import { analysisContext } from '../src/sender/sanitize';
import { mergeLine, type RawWord } from '../src/sender/words';

const ids = () => {
  let n = 0;
  return () => `t${++n}`;
};
const r = (x: number, w: number, y = 100, h = 16): Rect => ({ x, y, w, h });
/** 每個字一個 symbol 的 word */
const word = (text: string, x: number, cw = 16, conf = 90): RawWord => {
  const chars = [...text];
  return {
    text,
    rect: r(x, chars.length * cw),
    confidence: conf,
    symbols: chars.map((c, i) => ({ text: c, rect: r(x + i * cw, cw) })),
  };
};

describe('mergeLine (contracts v0.7)', () => {
  it('merges single-character CJK words into one TextBox with per-char geometry', () => {
    const out = mergeLine({ lineHeight: 20, words: [word('王', 100), word('小', 118), word('明', 136)] }, ids());
    expect(out).toHaveLength(1);
    const b = out[0]!;
    expect(b.text).toBe('王小明');
    expect(b.rect).toEqual(r(100, 52));
    expect(b.chars).toEqual([
      { start: 0, end: 1, rect: r(100, 16) },
      { start: 1, end: 2, rect: r(118, 16) },
      { start: 2, end: 3, rect: r(136, 16) },
    ]);
  });

  it('label and value on one line become one box with chars for span', () => {
    const [b] = mergeLine({ lineHeight: 20, words: [word('姓名', 100), word('王', 140), word('小', 158), word('明', 176)] }, ids());
    expect(b!.text).toBe('姓名王小明');
    expect(b!.chars!.map((c) => [c.start, c.end])).toEqual([[0, 1], [1, 2], [2, 3], [3, 4], [4, 5]]);
    // ADR-010：span 只遮值需要 refineToInk 的 ink 證據；尚未接上前，span 一律保守地遮整個框
    const masks = planMasks([b!], [{ boxId: b!.id, category: 'personal_info', span: { start: 2, end: 5 }, confidence: 1, reason: 'test' } as never], 1, {
      width: 1920,
      height: 1080,
    });
    expect(masks).toHaveLength(1);
    expect(masks[0]!.rect.x).toBeLessThanOrEqual(100);
    expect(masks[0]!.rect.x + masks[0]!.rect.w).toBeGreaterThanOrEqual(192);
  });

  it('with luma ink evidence (contracts v0.8), span masks only the value', () => {
    const [b] = mergeLine({ lineHeight: 20, words: [word('姓名', 100), word('王', 140), word('小', 158), word('明', 176)] }, ids());
    const W = 400;
    const H = 200;
    const luma = new Uint8Array(W * H).fill(255);
    // 每個字的框內畫一塊深色「字形」（留 2px 邊）
    for (const c of b!.chars!) {
      for (let y = c.rect.y + 2; y < c.rect.y + c.rect.h - 2; y++) for (let x = c.rect.x + 2; x < c.rect.x + c.rect.w - 2; x++) luma[y * W + x] = 20;
    }
    const masks = planMasks([b!], [{ boxId: b!.id, category: 'personal_info', span: { start: 2, end: 5 }, confidence: 1, reason: 'test' } as never], 1, { width: W, height: H }, { luma });
    expect(masks).toHaveLength(1);
    expect(masks[0]!.rect.x).toBeGreaterThan(130); // 不含標籤「姓名」
    expect(masks[0]!.rect.x).toBeLessThanOrEqual(142); // 從「王」的字形開始
    expect(masks[0]!.rect.x + masks[0]!.rect.w).toBeGreaterThanOrEqual(190);
  });

  it('inserts a space between ASCII words and keeps chars consistent with text', () => {
    const [b] = mergeLine({ lineHeight: 20, words: [word('Account', 100, 9), word('No', 170, 9)] }, ids());
    expect(b!.text).toBe('Account No');
    for (const c of b!.chars!) expect(b!.text.slice(c.start, c.end)).not.toBe(' ');
    expect(b!.chars!.at(-1)).toEqual({ start: 9, end: 10, rect: r(179, 9) });
  });

  it('does not merge across a gap of ≥ 1.0 × line height', () => {
    const out = mergeLine({ lineHeight: 20, words: [word('設定', 100), word('通知', 152)] }, ids());
    expect(out.map((b) => b.text)).toEqual(['設定', '通知']);
  });

  it('drops chars for the whole merged box when symbols do not spell the word (conservative)', () => {
    const bad: RawWord = { ...word('0912', 140, 9), symbols: [{ text: '09', rect: r(140, 18) }, { text: '1', rect: r(158, 9) }] };
    const [b] = mergeLine({ lineHeight: 20, words: [word('手機', 100), bad] }, ids());
    expect(b!.text).toBe('手機0912');
    expect(b!.chars).toBeUndefined();
  });

  it('sorts by x, skips blank words, takes min confidence and unique ids', () => {
    const out = mergeLine({ lineHeight: 20, words: [word('B', 130, 9, 50), { ...word('A', 110, 9), text: ' A ' }, { ...word('x', 300), text: '  ' }] }, ids());
    expect(out).toHaveLength(1);
    expect(out[0]!.text).toBe('A B');
    expect(out[0]!.confidence).toBe(0.5);
  });
});

describe('toLuma (contracts v0.8, privacy-core)', () => {
  it('RGBA → one byte per pixel; worker uses the core version', () => {
    const rgba = new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255]);
    const l = toLuma(rgba, 4, 1, 'RGBA');
    expect(l).toHaveLength(4);
    expect(l[0]).toBe(255);
    expect(l[1]).toBe(0);
    expect(l[3]!).toBeGreaterThan(l[2]!); // 綠色比紅色亮
  });
});

describe('classify ctx.dpiScale (contracts v0.7)', () => {
  it('2x screen: classify gets dpr × s, the same value planMasks uses', () => {
    const plan = planDisplay({ width: 2880, height: 1800, dpr: 2, screenWidth: 1440 });
    if (!plan.ok) throw new Error('expected supported');
    expect(plan.dpiScale).toBeCloseTo(2 * Math.sqrt((1920 * 1080) / (2880 * 1800)), 6);
    const ctx = analysisContext(plan.analysisWidth, plan.analysisHeight, plan.dpiScale);
    expect(ctx.dpiScale).toBe(plan.dpiScale);
    expect(ctx.frameWidth).toBe(plan.analysisWidth);
    expect(ctx.frameHeight).toBe(plan.analysisHeight);
  });

  it('worker passes analysisContext to classify (no hard-coded ctx)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/sender/analysis.worker.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/classify\(boxes, analysisContext\(w, h, dpiScale\)\)/);
    // contracts v0.8：luma 由 privacy-core 的 toLuma 產生（RGBA），本地版本已刪除
    expect(src).toMatch(/luma = toLuma\(pixels, w, h, 'RGBA'\)/);
    expect(src).toMatch(/planMasks\(boxes, cands, dpiScale, \{ width: w, height: h \}, \{ luma \}\)/);
  });

  it('merged CJK name is recognised by classify while per-char words are not merged away', () => {
    const [b] = mergeLine({ lineHeight: 20, words: [word('姓名', 100), word('：', 132), word('王', 150), word('小', 168), word('明', 186)] }, ids());
    const cands = classify([b!], analysisContext(1920, 1080, 1));
    expect(cands.length).toBeGreaterThan(0);
  });
});
