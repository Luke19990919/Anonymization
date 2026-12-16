/**
 * rec 結果沿用（ADR-005 b′ 在 PP-OCR 上的版本）：det 每幀整頁跑（形狀固定），
 * rec 只對「裁切像素與上一幀某框逐位元組相同」的框沿用文字。雜湊只用來找候選，
 * 一定再逐位元組比對，所以雜湊碰撞不會讓錯的文字被沿用。快取只在記憶體，每幀只保留本幀用到的框。
 */
import type { DetBox, RecResult } from './ppocr';

type Entry = { w: number; h: number; bytes: Uint8Array; result: RecResult };

/**
 * 捲動時 det 框相對字形會有 ±1 px 抖動，框內裁切因此不會逐位元組相同。所以快取鍵改用框內的「墨水緊框」：
 * 與框背景（四角中位亮度）差 ≥ INK_DELTA 的像素範圍。門檻刻意很低（12），淡灰字也算墨水，
 * 所以緊框外只剩幾乎純背景；緊框內 RGBA 逐位元組相同（加上背景亮度相同），代表框裡的字完全一樣。
 */
export const INK_DELTA = 12;

export function inkBox(luma: Uint8Array, W: number, b: DetBox): { box: DetBox; bg: number } | null {
  const c = [luma[b.y0 * W + b.x0]!, luma[b.y0 * W + b.x1 - 1]!, luma[(b.y1 - 1) * W + b.x0]!, luma[(b.y1 - 1) * W + b.x1 - 1]!].sort(
    (p, q) => p - q,
  );
  const bg = (c[1]! + c[2]!) >> 1;
  let x0 = b.x1;
  let y0 = b.y1;
  let x1 = b.x0 - 1;
  let y1 = b.y0 - 1;
  for (let y = b.y0; y < b.y1; y++) {
    const row = y * W;
    for (let x = b.x0; x < b.x1; x++) {
      if (Math.abs(luma[row + x]! - bg) >= INK_DELTA) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < x0 ? null : { box: { x0, y0, x1: x1 + 1, y1: y1 + 1 }, bg };
}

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
  /** 本幀與前一幀的條目（ADR-005 補充 B：兩代，捲動時半像素相位交替、或捲回原位時可以命中）。 */
  private map = new Map<string, Entry[]>();
  private prev = new Map<string, Entry[]>();

  clear(): void {
    this.map.clear();
    this.prev.clear();
  }

  /**
   * 依框查快取：hit 的直接給結果，miss 的交給 recognize（同順序）。
   * **只沿用文字**（RecResult 不含座標）：框的位置與寬度一律由呼叫端用當前幀的 det 決定。
   * recognize 對預算內來不及辨識的框回傳 null：結果維持 null、不進快取，下一幀再辨識。
   * 完成後快取保留兩代：本幀的框成為新一代，上一代的條目再留一幀。
   */
  async resolve(
    px: Uint8Array,
    W: number,
    boxes: readonly DetBox[],
    recognize: (miss: DetBox[]) => Promise<(RecResult | null)[]>,
    luma?: Uint8Array,
  ): Promise<{ results: (RecResult | null)[]; recomputed: number; skipped: number }> {
    const keys = boxes.map((b) => {
      // 有亮度圖時用墨水緊框當鍵（抗 det 抖動）；沒有墨水的框以整框為鍵
      const ink = luma ? inkBox(luma, W, b) : null;
      const k = ink?.box ?? b;
      const bytes = cropBytes(px, W, k);
      const tag = ink ? `i${ink.bg}` : 'b';
      return { bytes, key: `${tag}:${k.x1 - k.x0}x${k.y1 - k.y0}:${hashBytes(bytes)}`, w: k.x1 - k.x0, h: k.y1 - k.y0 };
    });
    const find = (m: Map<string, Entry[]>, key: string, bytes: Uint8Array) => m.get(key)?.find((e) => same(e.bytes, bytes))?.result;
    const results: (RecResult | null)[] = keys.map(({ key, bytes }) => {
      const r = find(this.map, key, bytes) ?? find(this.prev, key, bytes) ?? null;
      // 量測建置限定（☆ 信心漂移調查）：命中時回傳標了 hit 的複本（快取條目本身不改）
      return r && import.meta.env.VITE_PERF_PROBE === '1' ? { ...r, hit: true } : r;
    });
    const missIdx = results.flatMap((r, i) => (r ? [] : [i]));
    let skipped = 0;
    if (missIdx.length) {
      const fresh = await recognize(missIdx.map((i) => boxes[i]!));
      if (fresh.length !== missIdx.length) throw new Error('rec_length_mismatch');
      missIdx.forEach((i, k) => {
        results[i] = fresh[k] ?? null;
        if (!fresh[k]) skipped++;
      });
    }
    if (import.meta.env.VITE_PERF_PROBE === '1') keys.forEach(({ key }, i) => results[i] && (results[i]!.ck = key));
    const next = new Map<string, Entry[]>();
    keys.forEach(({ key, bytes, w, h }, i) => {
      const r = results[i];
      if (!r) return;
      const list = next.get(key) ?? next.set(key, []).get(key)!;
      if (!list.some((e) => same(e.bytes, bytes))) {
        const result: RecResult = { text: r.text, confidence: r.confidence };
        // 量測建置限定：保留第一次辨識時的批次、掃描與幀序號，命中時才看得到信心是在哪個 bw、哪一幀算出來的
        if (import.meta.env.VITE_PERF_PROBE === '1') Object.assign(result, { rb: r.rb, sweep: r.sweep, fr: r.fr });
        list.push({ w, h, bytes, result });
      }
    });
    this.prev = this.map;
    this.map = next;
    return { results, recomputed: missIdx.length - skipped, skipped };
  }
}

/** ADR-013 §7：行數 ≥ 8 時的中位片段框高（分析影格像素）；不足 8 行回傳 null。 */
export function medianBoxHeight(boxes: readonly { rect: { h: number } }[]): number | null {
  if (boxes.length < 8) return null;
  const hs = boxes.map((b) => b.rect.h).sort((a, b) => a - b);
  const m = hs.length >> 1;
  return hs.length % 2 ? hs[m]! : (hs[m - 1]! + hs[m]!) / 2;
}
