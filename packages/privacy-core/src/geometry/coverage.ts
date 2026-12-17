/**
 * 區域覆蓋判定（contracts v0.10，PM 2026-12-16）。
 *
 * v0.10 起，planMasks 把重疊的一群框輸出成好幾塊不重疊的帶狀矩形，所以「某一塊遮罩完整包住區域」不再是覆蓋的必要條件：
 * 一個區域可能由兩三塊合起來蓋住。凡是要判斷「這個區域有沒有被遮住」的地方（S2 自檢、測試、harness），都用這裡的函式。
 *
 * **不依賴遮罩互不重疊**：先把每塊遮罩夾到區域內，再用 unionPieces 算這些交集的聯集面積，和區域面積比。
 * 交集的聯集一定 ⊆ 區域，所以面積相等 ⇔ 完整覆蓋（差一個測度為零的集合，對像素沒有影響）。
 * 就算以後有人破壞了「遮罩互不重疊」的契約，重疊的部分也不會被算兩次，只可能判成「沒蓋住」（fail-closed），不會誤判成「蓋住了」。
 */
import type { Rect } from '../types.js';
import { unionPieces } from './planMasks.js';

const finiteRect = (r: Rect): boolean => [r.x, r.y, r.w, r.h].every(Number.isFinite);

/** 每側內縮 inset；某一軸縮到沒有寬度時，改成那一軸中央、寬 min(1, 原寬) 的一條（內縮不能把區域縮成空的，否則等於不檢查）。 */
function insetRect(r: Rect, inset: number): Rect {
  const axis = (p: number, len: number): [number, number] => {
    if (len - 2 * inset > 0) return [p + inset, len - 2 * inset];
    const w = Math.min(1, len);
    return [p + (len - w) / 2, w];
  };
  const [x, w] = axis(r.x, r.w);
  const [y, h] = axis(r.y, r.h);
  return { x, y, w, h };
}

/**
 * region 是否被 masks 的聯集完整覆蓋。
 * - inset：每側容許不覆蓋的寬度（例如 S2 自檢沿用的 2 px）；預設 0。內縮不會把區域縮成空的（見 insetRect）。
 * - fail-closed：region 或 inset 不是有限數、region 面積 ≤ 0、inset < 0 → false（空的區域不能當成「蓋住了」的證據）。
 *   不是有限數或面積 ≤ 0 的遮罩不算數（不會幫忙覆蓋）。
 */
export function rectCoveredByMasks(region: Rect, masks: readonly { readonly rect: Rect }[], inset = 0): boolean {
  if (!finiteRect(region) || !(region.w > 0 && region.h > 0) || !Number.isFinite(inset) || inset < 0) return false;
  const need = insetRect(region, inset);
  const nx1 = need.x + need.w;
  const ny1 = need.y + need.h;
  const parts: Rect[] = [];
  for (const { rect: m } of masks) {
    if (!finiteRect(m) || !(m.w > 0 && m.h > 0)) continue;
    const x0 = Math.max(need.x, m.x);
    const y0 = Math.max(need.y, m.y);
    const x1 = Math.min(nx1, m.x + m.w);
    const y1 = Math.min(ny1, m.y + m.h);
    if (x1 > x0 && y1 > y0) parts.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  if (parts.length === 0) return false;
  const area = need.w * need.h;
  const covered = unionPieces(parts).reduce((a, p) => a + p.w * p.h, 0);
  // 整數座標時兩者完全相等；小數座標只容許浮點捨入（遠小於 1 px²）
  return covered >= area - 1e-9 * Math.max(1, area);
}
