/**
 * rec 結果沿用（ADR-005 b′ 在 PP-OCR 上的版本）：det 每幀整頁跑（形狀固定），
 * rec 只對「裁切像素與上一幀某框逐位元組相同」的框沿用文字。雜湊只用來找候選，
 * 一定再逐位元組比對，所以雜湊碰撞不會讓錯的文字被沿用。快取只在記憶體，每幀只保留本幀用到的框。
 */
import type { DetBox, RecResult } from './ppocr';

type Entry = { w: number; h: number; bytes: Uint8Array; result: RecResult };

/** 取出框內 RGBA（列優先、連續）。 */
export function cropBytes(px: Uint8Array, W: number, b: DetBox): Uint8Array {
  const w = b.x1 - b.x0;
  const out = new Uint8Array(w * (b.y1 - b.y0) * 4);
  for (let y = b.y0, o = 0; y < b.y1; y++, o += w * 4) out.set(px.subarray((y * W + b.x0) * 4, (y * W + b.x1) * 4), o);
  return out;
}

function hashBytes(a: Uint8Array): string {
  // 兩個獨立的 32 位元 FNV-1a 變體，只當候選索引用
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ a.length;
  for (let i = 0; i < a.length; i++) {
    h1 = Math.imul(h1 ^ a[i]!, 0x01000193);
    h2 = Math.imul(h2 ^ a[i]!, 0x5bd1e995);
  }
  return `${(h1 >>> 0).toString(36)}.${(h2 >>> 0).toString(36)}`;
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export class RecCache {
  private map = new Map<string, Entry[]>();

  clear(): void {
    this.map.clear();
  }

  /**
   * 依框查快取：hit 的直接給結果，miss 的交給 recognize（同順序）。
   * 完成後快取只保留本幀的框（舊的全部丟掉）。
   */
  async resolve(
    px: Uint8Array,
    W: number,
    boxes: readonly DetBox[],
    recognize: (miss: DetBox[]) => Promise<RecResult[]>,
  ): Promise<{ results: RecResult[]; recomputed: number }> {
    const keys = boxes.map((b) => {
      const bytes = cropBytes(px, W, b);
      return { bytes, key: `${b.x1 - b.x0}x${b.y1 - b.y0}:${hashBytes(bytes)}`, w: b.x1 - b.x0, h: b.y1 - b.y0 };
    });
    const results: (RecResult | undefined)[] = keys.map(({ key, bytes }) => this.map.get(key)?.find((e) => same(e.bytes, bytes))?.result);
    const missIdx = results.flatMap((r, i) => (r ? [] : [i]));
    if (missIdx.length) {
      const fresh = await recognize(missIdx.map((i) => boxes[i]!));
      if (fresh.length !== missIdx.length) throw new Error('rec_length_mismatch');
      missIdx.forEach((i, k) => (results[i] = fresh[k]));
    }
    const next = new Map<string, Entry[]>();
    keys.forEach(({ key, bytes, w, h }, i) => {
      const list = next.get(key) ?? next.set(key, []).get(key)!;
      if (!list.some((e) => same(e.bytes, bytes))) list.push({ w, h, bytes, result: results[i]! });
    });
    this.map = next;
    return { results: results as RecResult[], recomputed: missIdx.length };
  }
}

/** ADR-013 §7：行數 ≥ 8 時的中位片段框高（分析影格像素）；不足 8 行回傳 null。 */
export function medianBoxHeight(boxes: readonly { rect: { h: number } }[]): number | null {
  if (boxes.length < 8) return null;
  const hs = boxes.map((b) => b.rect.h).sort((a, b) => a - b);
  const m = hs.length >> 1;
  return hs.length % 2 ? hs[m]! : (hs[m - 1]! + hs[m]!) / 2;
}
