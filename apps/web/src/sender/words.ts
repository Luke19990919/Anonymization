/**
 * OCR word → TextBox 合併（contracts v0.7；規則同 tests/routing-recall/ocr-boundary/bench.mjs 的 toBoxes(merge=true)）。
 * 同一行中，間距 < 1.0 × 行高的相鄰 word 合併成一個 TextBox（中文會被切成單字，不合併 policy 認不出人名、地址）。
 * chars：每個字（tesseract symbol）的框與它在合併後 text 中的 UTF-16 範圍，讓 span 可以只遮值。
 * 任何一個 word 的 symbol 拼不回該 word 的文字 → 整個合併框不給 chars（planMasks 退回遮整框：多遮不漏遮）。
 *
 * 順序：並行帶狀的重疊去重（以 word 為單位）要在合併之前完成，見 ocr.ts。
 */
import type { CharBox, Rect, TextBox } from '@anon/privacy-core';

export type RawSymbol = { text: string; rect: Rect };
export type RawWord = { text: string; rect: Rect; confidence: number; symbols?: RawSymbol[] };
export type RawLine = { lineHeight: number; words: RawWord[] };

export const MERGE_GAP_LINE_HEIGHTS = 1.0;

const isAsciiAlnumEnd = (s: string) => /[A-Za-z0-9]$/.test(s);
const isAsciiAlnumStart = (s: string) => /^[A-Za-z0-9]/.test(s);

function symbolChars(w: RawWord, text: string, offset: number): CharBox[] | null {
  const syms = w.symbols;
  if (!syms || syms.length === 0) return null;
  const out: CharBox[] = [];
  let pos = 0;
  for (const s of syms) {
    const t = s.text;
    if (!t || text.slice(pos, pos + t.length) !== t) return null;
    out.push({ start: offset + pos, end: offset + pos + t.length, rect: s.rect });
    pos += t.length;
  }
  return pos === text.length ? out : null;
}

/** 合併一行的 word（已依 x 排序前會先排序）。 */
export function mergeLine(line: RawLine, nextId: () => string): TextBox[] {
  const lh = line.lineHeight;
  const words = line.words
    .map((w) => ({ ...w, text: w.text.trim() }))
    .filter((w) => w.text)
    .sort((a, b) => a.rect.x - b.rect.x);
  const out: TextBox[] = [];
  let cur: { text: string; rect: Rect; confidence: number; chars: CharBox[] | null } | null = null;
  const flush = () => {
    if (!cur) return;
    const box: TextBox = { id: nextId(), text: cur.text, rect: cur.rect, confidence: cur.confidence, fontPx: lh };
    if (cur.chars) box.chars = cur.chars;
    out.push(box);
    cur = null;
  };
  for (const w of words) {
    const conf = Math.max(0, Math.min(1, w.confidence / 100));
    if (cur && w.rect.x - (cur.rect.x + cur.rect.w) < MERGE_GAP_LINE_HEIGHTS * lh) {
      const c: { text: string; rect: Rect; confidence: number; chars: CharBox[] | null } = cur;
      const sep = isAsciiAlnumEnd(c.text) && isAsciiAlnumStart(w.text) ? ' ' : '';
      const offset = c.text.length + sep.length;
      const wc = symbolChars(w, w.text, offset);
      const x0 = Math.min(c.rect.x, w.rect.x);
      const y0 = Math.min(c.rect.y, w.rect.y);
      const x1 = Math.max(c.rect.x + c.rect.w, w.rect.x + w.rect.w);
      const y1 = Math.max(c.rect.y + c.rect.h, w.rect.y + w.rect.h);
      cur = {
        text: c.text + sep + w.text,
        rect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
        confidence: Math.min(c.confidence, conf),
        chars: c.chars && wc ? [...c.chars, ...wc] : null,
      };
      continue;
    }
    flush();
    cur = { text: w.text, rect: { ...w.rect }, confidence: conf, chars: symbolChars(w, w.text, 0) };
  }
  flush();
  return out;
}
