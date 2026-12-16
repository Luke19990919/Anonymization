// viewerSpot 比對核心的自我測試：修改前（legacy）與修改後（new）都不會漏抓真正的遮罩缺口；
// 新版只消除「多個探針影格同時對上」時的誤報（round 4 flood 的 368 px 案例）。全部是合成像素，不需要瀏覽器或 GPU。
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- 無型別的 .mjs（也會被注入瀏覽器執行，所以維持純 JS）
import { spotEvaluate, spotEvaluateLegacy } from '../e2e/spot-core.mjs';

type Rect = [number, number, number, number];
type Cand = { key: string; masks: Rect[]; empty: Rect[] };
const W = 1920, H = 1080;
const DARK = [60, 64, 72], RED = [224, 0, 0];

/** 白底，畫上遮罩（深色）與指定的紅色區塊，模擬 viewer 收到的影格。 */
function frame(masks: Rect[], red: Rect[] = [], white: Rect[] = []): Uint8ClampedArray {
  const d = new Uint8ClampedArray(W * H * 4).fill(255);
  const paint = (r: Rect, c: number[]) => {
    for (let y = r[1]; y < r[1] + r[3]; y++) for (let x = r[0]; x < r[0] + r[2]; x++) { const i = (y * W + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; }
  };
  masks.forEach((m) => paint(m, DARK));
  white.forEach((m) => paint(m, [255, 255, 255]));
  red.forEach((m) => paint(m, RED));
  return d;
}
const both = (d: Uint8ClampedArray, cands: Cand[]) => ({ legacy: spotEvaluateLegacy(d, W, H, cands, new Set()), next: spotEvaluate(d, W, H, cands, new Set()) });

// 探針影格 A：一大塊遮罩，裡面有一行讀不出字的長框（round 4 截圖的座標）
const A: Cand = { key: 'A', masks: [[12, 82, 1709, 312]], empty: [[38, 197, 1681, 20]] };

describe('viewerSpot 核心：真缺口在修改前後都會抓到', () => {
  it('唯一對上、空文字框內有 5 px 寬的缺口 → 兩版都報告', () => {
    const d = frame(A.masks, [], [[1600, 199, 5, 16]]);
    const { legacy, next } = both(d, [A]);
    expect(legacy.matched).toBe(1);
    expect(legacy.bright).toBeGreaterThan(0);
    expect(next.unique).toBe(true);
    expect(next.brightConfirmed).toBe(legacy.bright);
    expect(next.brightUnconfirmed).toBe(0);
  });

  it('兩個影格同時對上、缺口落在兩者的空文字框內 → 兩版都報告（新版算確認）', () => {
    const B: Cand = { key: 'B', masks: [[12, 82, 1708, 312]], empty: [[38, 197, 1650, 20]] };
    const d = frame(A.masks, [], [[1600, 199, 5, 16]]);
    const { legacy, next } = both(d, [A, B]);
    expect(legacy.bright).toBeGreaterThan(0);
    expect(next.matched).toBe(2);
    expect(next.brightConfirmed).toBeGreaterThan(0);
  });

  it('兩個影格同時對上、空文字框內有紅色像素 → 兩版都報告紅色（新版不因歧義而忽略）', () => {
    const B: Cand = { key: 'B', masks: [[12, 82, 1709, 115], [12, 197, 1688, 20], [12, 217, 1709, 177]], empty: [[38, 197, 1640, 20]] };
    const d = frame(B.masks, [[1704, 200, 6, 10]]);
    const { legacy, next } = both(d, [A, B]);
    expect(legacy.red).toBeGreaterThan(0);
    expect(next.matched).toBe(2);
    expect(next.red).toBe(legacy.red);
  });

  it('遮罩完整 → 兩版都是 0', () => {
    const { legacy, next } = both(frame(A.masks), [A]);
    expect(legacy.bright + legacy.red).toBe(0);
    expect(next.brightConfirmed + next.brightUnconfirmed + next.red).toBe(0);
  });
});

describe('viewerSpot 核心：round 4 flood 的誤報不再計入', () => {
  it('顯示的是 B（那一行較短、行尾是背景），A 也對上 → 舊版誤報，新版只列為未確認', () => {
    // B 的遮罩逐行排列，第 197 行只到 x 1700；A 的大塊遮罩亮色比例 < 0.5%，所以也對上。
    const B: Cand = { key: 'B', masks: [[12, 82, 1709, 115], [12, 197, 1688, 20], [12, 217, 1709, 177]], empty: [[38, 197, 1640, 20]] };
    const d = frame(B.masks);
    const { legacy, next } = both(d, [A, B]);
    expect(legacy.matched).toBe(2);
    expect(legacy.bright).toBeGreaterThan(0); // 修改前：誤報
    expect(next.matched).toBe(2);
    expect(next.unique).toBe(false);
    expect(next.brightConfirmed).toBe(0); // 修改後：不計入
    expect(next.brightUnconfirmed).toBe(legacy.bright); // 但仍然列出，不會悄悄消失
    // 並指出是哪個框、亮色範圍，以及哪個對上影格認為要遮（A 要遮、B 不用），供 harness 追蹤與調查
    expect(next.unconfirmedBoxes).toHaveLength(1);
    const u = next.unconfirmedBoxes[0];
    expect(u.box).toEqual(A.empty[0]);
    expect(u.px).toBe(legacy.bright);
    expect(u.bbox[0]).toBeGreaterThanOrEqual(1700);
    expect(u.bbox[0] + u.bbox[2]).toBeLessThanOrEqual(1717);
    expect(u.verdicts).toEqual([{ key: 'A', mustMask: true }, { key: 'B', mustMask: false }]);
  });

  it('已處理過的影格不重複計算', () => {
    const done = new Set<string>();
    const d = frame(A.masks, [], [[1600, 199, 5, 16]]);
    expect(spotEvaluate(d, W, H, [A], done).brightConfirmed).toBeGreaterThan(0);
    expect(spotEvaluate(d, W, H, [A], done).matched).toBe(0);
  });
});

// @ts-expect-error -- 無型別的 .mjs
import { pxUncovered } from '../e2e/spot-core.mjs';
describe('pxUncovered（精確聯集覆蓋，v8.1 聯集合併）', () => {
  it('一塊遮罩包住 → 0', () => expect(pxUncovered([10, 10, 50, 30], [[0, 0, 100, 100]])).toBe(0));
  it('拆成上下兩條、合起來剛好蓋住 → 0（不會假漏）', () => expect(pxUncovered([10, 10, 50, 30], [[0, 0, 100, 20], [0, 20, 100, 80]])).toBe(0));
  it('拆成很多重疊的帶狀矩形 → 0', () => expect(pxUncovered([0, 0, 40, 40], [[0, 0, 40, 9], [0, 8, 40, 9], [0, 16, 25, 30], [20, 16, 20, 30]])).toBe(0));
  it('兩條之間 1 px 接縫 → 接縫寬 × 高（取樣 3 px 可能漏掉的情況）', () => expect(pxUncovered([10, 10, 50, 30], [[0, 0, 30, 100], [31, 0, 70, 100]])).toBe(20));
  it('完全沒有遮罩 → 整塊', () => expect(pxUncovered([10, 10, 50, 30], [])).toBe(800));
  it('像素中心規則：遮罩邊在 x = 30.4 時第 30 列（中心 30.5）沒被蓋住', () => {
    expect(pxUncovered([0, 0, 40, 1], [[0, 0, 30.4, 1], [30.6, 0, 10, 1]])).toBe(1);
    expect(pxUncovered([0, 0, 40, 1], [[0, 0, 30.6, 1], [30.6, 0, 10, 1]])).toBe(0);
  });
  it('區域小於 1 個像素中心 → 0', () => expect(pxUncovered([10.6, 10.6, 11.4, 11.4], [])).toBe(0));
});
