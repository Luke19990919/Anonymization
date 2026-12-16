/**
 * 模型開啟時 worker 只跑一次 explain()，規則候選由 candidatesFromDecisions 導出。
 * 這必須和 classify() 逐筆相同（否則開關旗標會改變規則的遮蔽）。
 * - 內建頁：電話、Email、標籤＋值（span）、金額、一般文字。
 * - dev 合成頁（datasets/synthetic/out/dev.json，不進 repo；有才跑）：全部場景逐筆比對。只比對規則輸出，不評分、不調參。
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classify, explain, type PageContext, type TextBox } from '@anon/privacy-core';
import { candidatesFromDecisions } from '../src/sender/semantic/candidates';

const b = (id: string, text: string, x: number, y: number, w = 160, h = 20): TextBox => ({ id, text, rect: { x, y, w, h }, confidence: 0.99, fontPx: 16 });
const ctx: PageContext = { frameWidth: 1920, frameHeight: 1080, dpiScale: 1 } as PageContext;

describe('candidatesFromDecisions ≡ classify', () => {
  it('內建頁', () => {
    const boxes = [
      b('a', '手機', 40, 40, 60),
      b('b', '0912-345-678', 120, 40),
      b('c', 'Email：test.user@example.com', 40, 80, 320),
      b('d', '餘額', 40, 120, 60),
      b('e', 'NT$ 12,345', 120, 120),
      b('f', '訂單查詢', 40, 160),
      b('g', 'A123456789', 40, 200),
      b('h', '', 40, 240),
    ];
    expect(candidatesFromDecisions(explain(boxes, ctx).decisions)).toEqual(classify(boxes, ctx));
  });

  const DEV = new URL('../../../datasets/synthetic/out/dev.json', import.meta.url);
  it.skipIf(!existsSync(DEV))('dev 合成頁全部場景', () => {
    const dev = JSON.parse(readFileSync(DEV, 'utf8')) as { scenes: { boxes: TextBox[]; ctx: PageContext }[] };
    expect(dev.scenes.length).toBeGreaterThan(0);
    for (const sc of dev.scenes) {
      const c = { ...sc.ctx, dpiScale: 1 } as PageContext;
      expect(candidatesFromDecisions(explain(sc.boxes, c).decisions)).toEqual(classify(sc.boxes, c));
    }
  }, 120_000); // dev 全部場景各跑兩次規則：比預設的 5 s 久，和程式正確與否無關
});

describe('maskOrigins', () => {
  it('<unk> 逐框遮的來源是 unk，截斷的 fail-closed 仍是 failclosed', async () => {
    const { maskOrigins } = await import('../src/sender/semantic/candidates');
    const c = (boxId: string, reason: string) => ({ boxId, category: 'unknown_sensitive' as const, reason, confidence: 1 });
    const m = (ids: string[]) => ({ x: 0, y: 0, w: 1, h: 1, sourceBoxIds: ids }) as never;
    const o = maskOrigins([m(['a']), m(['b']), m(['c', 'a'])], {
      rule: [],
      extra: [],
      semantic: [c('a', 'UNKNOWN_SEMANTIC_FAILCLOSED'), c('b', 'UNKNOWN_SEMANTIC_FAILCLOSED'), c('c', 'SEMANTIC_MODEL_MASK')],
      unkIds: new Set(['a']),
    });
    expect(o).toEqual([['unk'], ['failclosed'], ['model', 'unk']]);
  });
});
