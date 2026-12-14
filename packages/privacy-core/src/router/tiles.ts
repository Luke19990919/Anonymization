import type { TileStatus } from './triage.js';

/**
 * L1 快取證據：逐 tile 完整像素比對（列優先，tile 尺寸 tileSize×tileSize，最後一列／欄可能較小）。
 * 只做位元組完全相等比較，不用 hash、縮圖或容忍值（§4.1、§4.2）。
 * 尺寸或緩衝長度不符時，全部回傳 UNVERIFIED（不能當成相同）。
 */
export function tileGrid(width: number, height: number, tileSize: number): { cols: number; rows: number; count: number } {
  const cols = Math.ceil(width / tileSize);
  const rows = Math.ceil(height / tileSize);
  return { cols, rows, count: cols * rows };
}

export function compareTiles(
  prev: Uint8Array | readonly number[],
  cur: Uint8Array | readonly number[],
  width: number,
  height: number,
  tileSize: number,
  bytesPerPixel = 4,
): TileStatus[] {
  const valid =
    [width, height, tileSize, bytesPerPixel].every((v) => Number.isInteger(v) && v > 0) &&
    prev.length === width * height * bytesPerPixel &&
    cur.length === prev.length;
  const ok = [width, height, tileSize].every((v) => Number.isInteger(v) && v > 0);
  const { cols, rows, count } = ok ? tileGrid(width, height, tileSize) : { cols: 0, rows: 0, count: 0 };
  if (!valid) return new Array<TileStatus>(count).fill('UNVERIFIED');

  const out: TileStatus[] = [];
  const stride = width * bytesPerPixel;
  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      const x0 = tx * tileSize * bytesPerPixel;
      const x1 = Math.min(width, (tx + 1) * tileSize) * bytesPerPixel;
      const y1 = Math.min(height, (ty + 1) * tileSize);
      let same = true;
      for (let y = ty * tileSize; y < y1 && same; y++) {
        const row = y * stride;
        for (let i = row + x0; i < row + x1; i++) {
          if (prev[i] !== cur[i]) {
            same = false;
            break;
          }
        }
      }
      out.push(same ? 'IDENTICAL' : 'CHANGED');
    }
  }
  return out;
}
