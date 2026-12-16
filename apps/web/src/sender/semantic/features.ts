/**
 * 語意模型的輸入特徵（對齊 train_page.py encode_pages／collate；features = 'fr=glyph-v1'）。
 *
 * 每框：
 * - ids／tmask：斷詞後最多 maxLen 個 token，右側補 0；空結果 → [unk]（tmask 第一格為 true）。
 * - geo：[x/W, y/H, (x+w)/W, (y+h)/H, w/W, h/H]
 * - cxy：[(x+w/2)/medh, (y+h/2)/medh, x/medh, (x+w)/medh]，medh = max(1, 排序後框高的第 ⌊n/2⌋ 個)
 * - fr：fontPx / 排序後 fontPx 的第 ⌊n/2⌋ 個（'fr=glyph-v1'，PM 12-16 裁定）。訓練用生成器的真實字級，
 *   網頁用 det 框高 ÷ k（segments.ts）；兩邊都是字級的語意，網頁上 k 會消掉。
 * - rule／rid：privacy-core explain() 的判定（mask → 1）與理由代碼 id（encodeReasonIds，查不到就是錯誤，不退回 <unk>）
 * - bmask：全為 true（一次只送一頁，不補框）
 *
 * 中位數取 Python 的 sorted(...)[n // 2]（偶數時取上中位數，不取平均）。
 * W、H 與座標的單位只要一致即可：geo 是比例、cxy 與 fr 以中位框高為單位，和 dpiScale 無關。
 */
import type { Rect } from '@anon/privacy-core';
import type { Tokenizer } from './tokenizer';

export const FEATURES_ID = 'fr=glyph-v1';

export type ModelBox = { text: string; rect: Rect; fontPx: number };

export type PageTensors = {
  n: number;
  maxLen: number;
  ids: BigInt64Array;
  tmask: Uint8Array;
  geo: Float32Array;
  cxy: Float32Array;
  fr: Float32Array;
  rule: BigInt64Array;
  rid: BigInt64Array;
  bmask: Uint8Array;
};

function upperMedian(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

export function encodePage(
  boxes: readonly ModelBox[],
  W: number,
  H: number,
  tokenizer: Tokenizer,
  rule: ArrayLike<number>,
  rid: ArrayLike<number>,
): PageTensors {
  const n = boxes.length;
  const L = tokenizer.maxLen;
  if (rule.length !== n || rid.length !== n) throw new Error('feature_length_mismatch');
  const ids = new BigInt64Array(n * L);
  const tmask = new Uint8Array(n * L);
  const geo = new Float32Array(n * 6);
  const cxy = new Float32Array(n * 4);
  const fr = new Float32Array(n);
  const ruleT = new BigInt64Array(n);
  const ridT = new BigInt64Array(n);
  const bmask = new Uint8Array(n).fill(1);
  if (n === 0) return { n, maxLen: L, ids, tmask, geo, cxy, fr, rule: ruleT, rid: ridT, bmask };

  const medh = Math.max(1, upperMedian(boxes.map((b) => b.rect.h)));
  const medf = upperMedian(boxes.map((b) => b.fontPx));
  for (let i = 0; i < n; i++) {
    const { text, rect, fontPx } = boxes[i]!;
    let t = tokenizer.encode(text);
    if (t.length === 0) t = [tokenizer.unkId];
    for (let k = 0; k < t.length; k++) {
      ids[i * L + k] = BigInt(t[k]!);
      tmask[i * L + k] = 1;
    }
    const { x, y, w, h } = rect;
    geo.set([x / W, y / H, (x + w) / W, (y + h) / H, w / W, h / H], i * 6);
    cxy.set([(x + w / 2) / medh, (y + h / 2) / medh, x / medh, (x + w) / medh], i * 4);
    fr[i] = fontPx / medf;
    ruleT[i] = BigInt(rule[i]!);
    ridT[i] = BigInt(rid[i]!);
  }
  return { n, maxLen: L, ids, tmask, geo, cxy, fr, rule: ruleT, rid: ridT, bmask };
}
