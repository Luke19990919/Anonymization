/**
 * 把同一個 det 框切出的 rec 段落合併回一個 TextBox（QA 捲動外露的修正）。
 * - text：各段文字依接縫串接（字間空白 → ' '，字形之間 → ''），classify 看到的是完整的一行片段。
 * - chars：多段時，每段一個 CharBox，涵蓋該段的完整文字範圍、rect = 該段的框。
 *   刻意不做逐字的粗略框：核心的 span 切點以「前一個字的右緣」為參考，粗框會讓切點落進號碼裡。
 *   以段為單位，span 只可能在段與段之間（真正的背景空白）切開 → 最多多遮整段，不會漏遮。
 * - 任何一段讀不出字（空字串）或信心低 → 整個 det 框以 unknown_sensitive 遮蔽（unreadable.ts，confidence 設 0）。
 * - split 為 null（找不到任何可切的背景欄）→ 不做 rec，直接整框遮蔽。
 * - 某段的結果為 null（rec 時間預算內來不及辨識，ADR-005 補充 B）→ 同樣整框遮蔽。
 */
import type { CharBox, TextBox } from '@anon/privacy-core';
import type { DetBox, RecResult, Split } from './ppocr';

export function mergeSegments(id: string, det: DetBox, split: Split | null, results: readonly (RecResult | null)[]): TextBox {
  const rect = { x: det.x0, y: det.y0, w: det.x1 - det.x0, h: det.y1 - det.y0 };
  if (!split || results.length !== split.segs.length || results.some((r) => !r)) return { id, text: '', rect, confidence: 0, fontPx: rect.h };
  let text = '';
  const chars: CharBox[] = [];
  let confidence = 1;
  let anyEmpty = false;
  split.segs.forEach((s, i) => {
    const r = results[i]!; // 上面已排除 null
    if (i > 0 && split.joins[i - 1] === 'space') text += ' ';
    const start = text.length;
    text += r.text;
    if (r.text.trim() === '') anyEmpty = true;
    confidence = Math.min(confidence, r.confidence);
    if (r.text.length > 0) chars.push({ start, end: text.length, rect: { x: s.x0, y: s.y0, w: s.x1 - s.x0, h: s.y1 - s.y0 } });
  });
  const box: TextBox = { id, text, rect, confidence: anyEmpty ? 0 : confidence, fontPx: rect.h };
  if (split.segs.length > 1) box.chars = chars;
  return box;
}
