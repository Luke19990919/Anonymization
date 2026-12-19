import { describe, expect, it } from 'vitest';
import type { TextBox } from '@anon/privacy-core';
import { FAIL_CLOSED_AMOUNTS, digitNeighborScan, timeDateNumber } from '../src/sender/lines';

/**
 * 數字片段例外的「日期、時間」排除，開頭那一側（TD_HEAD；AI 科學家 12-19，和核心 v1.8a shape.ts 的 `(?![\d\/])` 一致）：
 * 日期或時間後面不能再接數字、斜線或冒號。「12/19/3456…」是帶斜線的編號，「12:34:56:78」是位址（PM 12-19 (a)），都不是日期或時間，
 * 所以旁邊讀不出字的框照遮。只會少排除（多遮），方向安全。尾端那一側（TD_TAIL）不變。全部是合成字串。
 */
const box = (id: string, text: string, x: number, w: number, h = 20, y = 100): TextBox => ({
  id,
  text,
  rect: { x, y, w, h },
  confidence: text ? 0.95 : 0,
  fontPx: h,
});
const kept = (boxes: TextBox[]) => [...digitNeighborScan(boxes, FAIL_CLOSED_AMOUNTS).keptUnreadable].sort();

describe('TD_HEAD: a date or time at the head must not run on into digits, slashes or colons', () => {
  it('plain dates and times at the head are still excluded (unchanged)', () => {
    for (const t of ['12/19', '12/19 到期', '2026/12/19', '2026-12-19 送出', '09:30', '下午 3:12', '12:34:56', '9:05 am'])
      expect(timeDateNumber(t, 'head'), t).toBe(true);
  });

  it('a month/day followed by a slash and more digits is a slashed number, not a date', () => {
    for (const t of ['12/19/3456789', '12/19/88', '2026/12/19/77', '12/19/'])
      expect(timeDateNumber(t, 'head'), t).toBe(false);
  });

  it('a time followed by another colon is an address-like run, not a time (PM 12-19 (a))', () => {
    for (const t of ['12:34:56:78', '09:30:', '09:30：'])
      expect(timeDateNumber(t, 'head'), t).toBe(false);
  });

  it('a date or time followed by a digit was already not excluded (unchanged)', () => {
    for (const t of ['12/195', '09:305']) expect(timeDateNumber(t, 'head'), t).toBe(false);
  });

  it('the tail side is unchanged', () => {
    for (const t of ['截止 12/19', '更新 09:30', '2026/12/19']) expect(timeDateNumber(t, 'tail'), t).toBe(true);
  });

  it('digitNeighborScan: the unreadable box before a slashed number is kept (masked); before a real date it is still released', () => {
    expect(kept([box('u', '', 40, 96), box('n', '12/19/3456789', 140, 150)])).toEqual(['u']);
    expect(kept([box('u', '', 40, 96), box('n', '12:34:56:78', 140, 130)])).toEqual(['u']);
    expect(kept([box('u', '', 40, 96), box('d', '12/19 到期', 140, 110)])).toEqual([]);
    expect(kept([box('u', '', 40, 96), box('t', '09:30', 140, 60)])).toEqual([]);
  });
});
