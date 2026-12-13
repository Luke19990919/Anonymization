/**
 * ADR-011 §2：捲動位移沿用（L3 優化，不是快取放行）。純函式，不依賴 DOM 或 tesseract。
 *
 * 1. 以列雜湊投票估計垂直位移 d（cur[y] 對應 prev[y + d]）。雜湊只用來「挑候選 d」，不作為一致的證據。
 *    單色列（空白）與任何位移都相符，不參與投票。
 * 2. 逐位元組比對整列：shifted[y] = cur 第 y 列與 prev 第 y + d 列完全相同；
 *    fixed[y] = cur 第 y 列與 prev 第 y 列完全相同（固定表頭、未動的部分）。
 * 3. 舊文字框只有在「它涵蓋的每一列（上下各多一行字高）都在同一個對應下逐位元組一致」時才沿用：
 *    fixed 對應 → 原座標；shifted 對應 → y − d。其他舊框所在的列都要重跑 OCR。
 * 4. 兩種對應都不一致的列（新露出的區域、視差、動畫、局部捲動），上下各擴一行最大字高後，整列寬重跑 OCR。
 *
 * 局部捲動（只有部分寬度捲動）：整列比對不會一致 → 整列重跑，不會誤沿用。
 * 目前只處理垂直位移；水平捲動會退回整頁或 tile 增量路徑（保守）。
 */
import type { TextBox } from '@anon/privacy-core';
import type { Span } from './bands';

/** 每列的 32-bit 雜湊（只用來投票挑候選位移）。 */
export function rowHashes(px: Uint8Array, width: number, height: number): { hash: Uint32Array; uniform: Uint8Array } {
  const hash = new Uint32Array(height);
  const uniform = new Uint8Array(height);
  const words = new Uint32Array(px.buffer, px.byteOffset, (width * height * 4) >> 2);
  for (let y = 0; y < height; y++) {
    const base = y * width;
    const first = words[base]!;
    let h = 0x811c9dc5; // 與 y 無關：相同內容的列在不同位置雜湊相同
    let uni = 1;
    for (let x = 0; x < width; x++) {
      const v = words[base + x]!;
      if (v !== first) uni = 0;
      h = Math.imul(h ^ v, 0x01000193) >>> 0;
      h ^= h >>> 15;
    }
    hash[y] = h >>> 0;
    uniform[y] = uni;
  }
  return { hash, uniform };
}

export type ShiftEstimate = { d: number; votes: number } | null;

/**
 * 依列雜湊投票估計垂直位移 d ≠ 0（|d| ≤ maxShift）。票數不足 minVotes 回傳 null。
 * 同一個雜湊出現太多次（重複列，例如表格格線）只取前 maxPerHash 個，避免某一列主導投票。
 */
export function estimateVerticalShift(
  prev: { hash: Uint32Array; uniform: Uint8Array },
  cur: { hash: Uint32Array; uniform: Uint8Array },
  maxShift: number,
  minVotes = 8,
  maxPerHash = 4,
): ShiftEstimate {
  const byHash = new Map<number, number[]>();
  for (let y = 0; y < prev.hash.length; y++) {
    if (prev.uniform[y]) continue;
    const list = byHash.get(prev.hash[y]!);
    if (!list) byHash.set(prev.hash[y]!, [y]);
    else if (list.length < maxPerHash) list.push(y);
  }
  const votes = new Map<number, number>();
  for (let y = 0; y < cur.hash.length; y++) {
    if (cur.uniform[y]) continue;
    for (const p of byHash.get(cur.hash[y]!) ?? []) {
      const d = p - y;
      if (d === 0 || Math.abs(d) > maxShift) continue;
      votes.set(d, (votes.get(d) ?? 0) + 1);
    }
  }
  let best: ShiftEstimate = null;
  for (const [d, v] of votes) {
    if (v >= minVotes && (!best || v > best.votes || (v === best.votes && Math.abs(d) < Math.abs(best.d)))) best = { d, votes: v };
  }
  return best;
}

/** match[y] = 1 ⇔ cur 第 y 列與 prev 第 y + d 列逐位元組相同（y + d 超出影格 → 0）。 */
export function rowMatches(prev: Uint8Array, cur: Uint8Array, width: number, height: number, d: number): Uint8Array {
  const out = new Uint8Array(height);
  const stride = width * 4;
  for (let y = 0; y < height; y++) {
    const p = y + d;
    if (p < 0 || p >= height) continue;
    const a = y * stride;
    const b = p * stride;
    let same = 1;
    for (let i = 0; i < stride; i++) {
      if (cur[a + i] !== prev[b + i]) {
        same = 0;
        break;
      }
    }
    out[y] = same;
  }
  return out;
}

const anySet = (m: Uint8Array, y0: number, y1: number) => {
  for (let y = Math.max(0, y0); y < Math.min(m.length, y1); y++) if (m[y]) return true;
  return false;
};

const allSet = (m: Uint8Array, y0: number, y1: number) => {
  if (y0 < 0 || y1 > m.length) return false;
  for (let y = y0; y < y1; y++) if (!m[y]) return false;
  return true;
};

export type ShiftReuse = {
  /** 沿用的舊框（座標已換到目前影格） */
  reused: TextBox[];
  /** 要重跑 OCR 的列範圍（整列寬） */
  dirty: Span[];
  /** dirty 列佔整張影格高度的比例 */
  dirtyFraction: number;
};

function shiftBox(b: TextBox, dy: number): TextBox {
  const out: TextBox = { ...b, rect: { ...b.rect, y: b.rect.y + dy } };
  if (b.chars) out.chars = b.chars.map((c) => ({ ...c, rect: { ...c.rect, y: c.rect.y + dy } }));
  return out;
}

/**
 * 決定哪些舊框可以沿用、哪些列要重跑。
 * margin：舊框上下各需一致的列數（一行最大字高），dilate：dirty 列上下各擴的列數。
 */
export function planShiftReuse(
  prevBoxes: readonly TextBox[],
  fixed: Uint8Array,
  shifted: Uint8Array,
  d: number,
  margin: number,
  dilate: number,
): ShiftReuse {
  const H = fixed.length;
  const dirtyRow = new Uint8Array(H);
  for (let y = 0; y < H; y++) if (!fixed[y] && !shifted[y]) dirtyRow[y] = 1;
  const reused: TextBox[] = [];
  const markDirty = (y0: number, y1: number) => {
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(H, Math.ceil(y1)); y++) dirtyRow[y] = 1;
  };
  for (const b of prevBoxes) {
    const y0 = Math.floor(b.rect.y);
    const y1 = Math.ceil(b.rect.y + b.rect.h);
    // fixed 對應：舊框原地不動
    if (allSet(fixed, Math.max(0, y0 - margin), Math.min(H, y1 + margin))) {
      reused.push(b);
      continue;
    }
    // shifted 對應：舊框在目前影格的位置是 y − d；必須完整在影格內
    const n0 = y0 - d;
    const n1 = y1 - d;
    if (n0 >= 0 && n1 <= H && allSet(shifted, Math.max(0, n0 - margin), Math.min(H, n1 + margin))) {
      reused.push(shiftBox(b, -d));
      continue;
    }
    // 無法沿用：只要它在某個對應下仍可能出現在目前影格（該對應有一致的列），那個位置就重跑
    if (anySet(fixed, y0, y1)) markDirty(y0, y1);
    if (anySet(shifted, n0, n1)) markDirty(n0, n1);
  }
  // 「只符合 fixed」與「只符合 shifted」的交界（例如固定表頭下緣）：
  // 跨越交界的字是兩幀拼起來的，上一幀從沒出現過 → 交界上下各 margin 列重跑
  let prevKind = 0;
  for (let y = 0; y < H; y++) {
    const kind = fixed[y] && !shifted[y] ? 1 : shifted[y] && !fixed[y] ? 2 : 0;
    if (kind && prevKind && kind !== prevKind) markDirty(y - margin, y + margin);
    if (kind) prevKind = kind;
    else if (!fixed[y]) prevKind = 0; // 不一致的列本身就重跑，交界重新計算
  }
  // 擴一行字高
  const grown = new Uint8Array(H);
  for (let y = 0; y < H; y++) {
    if (!dirtyRow[y]) continue;
    for (let k = Math.max(0, y - dilate); k <= Math.min(H - 1, y + dilate); k++) grown[k] = 1;
  }
  const dirty: Span[] = [];
  let count = 0;
  for (let y = 0; y < H; y++) {
    if (!grown[y]) continue;
    count++;
    const last = dirty[dirty.length - 1];
    if (last && last.y1 === y) last.y1 = y + 1;
    else dirty.push({ y0: y, y1: y + 1 });
  }
  return { reused, dirty, dirtyFraction: H ? count / H : 1 };
}
