import { describe, expect, it } from 'vitest';
import type { TextBox } from '@anon/privacy-core';
import { DIGIT_FRAGMENT_MAX_H_RATIO, DIGIT_FRAGMENT_MAX_W_PER_H, FAIL_CLOSED_AMOUNTS, digitNeighborScan } from '../src/sender/lines';

/**
 * v1.7a F2（核心 12-18；使用者 12-18：圖片不遮）：數字片段例外只留「字大小」的讀不出字框。
 * 圖片上的紋理框旁邊剛好有數字（「2077」「120」）時，不再因為數字片段例外而在區域外整框遮。
 * 鄰接的數字框本身照舊遮（cands 不變），核心向量 digitNeighbor 的 28 個案例不變（scope-v1.test.ts）。
 */
const box = (id: string, text: string, x: number, w: number, h: number, y = 100): TextBox => ({
  id,
  text,
  rect: { x, y, w, h },
  confidence: text ? 0.95 : 0,
  fontPx: h,
});
const kept = (boxes: TextBox[]) => [...digitNeighborScan(boxes, FAIL_CLOSED_AMOUNTS).keptUnreadable].sort();
const masked = (boxes: TextBox[]) => [...new Set(digitNeighborScan(boxes, FAIL_CLOSED_AMOUNTS).cands.map((c) => c.boxId))].sort();

describe('v1.7a F2: only text-sized unreadable boxes are kept by the digit-fragment exception', () => {
  it('the thresholds are the ones core specified (h ≤ 1.6 × the digit box, w ≤ 8 × own h)', () => {
    expect(DIGIT_FRAGMENT_MAX_H_RATIO).toBe(1.6);
    expect(DIGIT_FRAGMENT_MAX_W_PER_H).toBe(8);
  });

  it('a split phone number keeps its text-sized unreadable part (unchanged)', () => {
    expect(kept([box('a', '電話 0912-', 40, 96, 20), box('u', '', 140, 96, 20)])).toEqual(['u']);
    expect(kept([box('u', '', 40, 96, 20), box('b', '345-678', 140, 84, 20)])).toEqual(['u']);
  });

  it('an image-sized texture box next to a number is no longer kept; the number itself is still masked', () => {
    // 遊戲封面上的「2077」：紋理框比字高很多（同一行片段：垂直重疊 ≥ 較小的高的一半）
    const tall = [box('n', '2077', 40, 48, 20, 100), box('u', '', 92, 90, 90, 70)];
    expect(kept(tall)).toEqual([]);
    expect(masked(tall)).toEqual(['n']);
    // 很寬的橫幅紋理
    const wide = [box('n', '120', 40, 36, 20), box('u', '', 80, 400, 20)];
    expect(kept(wide)).toEqual([]);
    expect(masked(wide)).toEqual(['n']);
  });

  it('boundaries: h = 1.6 × the digit box and w = 8 × own h are still text-sized; one pixel more is not', () => {
    expect(kept([box('n', '0912', 40, 48, 20, 100), box('u', '', 92, 96, 32, 94)])).toEqual(['u']);
    expect(kept([box('n', '0912', 40, 48, 20, 100), box('u', '', 92, 96, 33, 94)])).toEqual([]);
    expect(kept([box('n', '0912', 40, 48, 20), box('u', '', 92, 160, 20)])).toEqual(['u']);
    expect(kept([box('n', '0912', 40, 48, 20), box('u', '', 92, 161, 20)])).toEqual([]);
    // 寬度看讀不出字框自己的高，不是數字框的高：數字框 h 30 時，8 × 30 = 240 也不能讓 w 200、h 20 的框過關
    expect(kept([box('n', '0912', 40, 72, 30, 95), box('u', '', 116, 200, 20)])).toEqual([]);
  });

  it('either side may make it text-sized (a smaller digit box on one side does not cancel the other)', () => {
    // 左邊的數字框很小（h 10：1.6 × 10 < 20），右邊的數字框 h 20 → 右邊成立
    expect(kept([box('l', '12', 40, 12, 10, 105), box('u', '', 56, 96, 20), box('r', '345-678', 156, 84, 20)])).toEqual(['u']);
    expect(kept([box('l', '12', 40, 12, 10, 105), box('u', '', 56, 96, 20)])).toEqual([]);
  });

  it('a non-PII number (time, date, percentage) still never keeps it, whatever the size', () => {
    expect(kept([box('t', '下午 3:12', 40, 84, 20), box('u', '', 128, 96, 20)])).toEqual([]);
    expect(kept([box('u', '', 40, 96, 20), box('p', '-75%', 140, 48, 20)])).toEqual([]);
  });

  it('own money stays fail-closed: an amount with no positive OUT verdict keeps a text-sized neighbour', () => {
    expect(kept([box('amt', 'NT$ 12', 40, 72, 20), box('u', '', 116, 96, 20)])).toEqual(['u']);
  });
});
