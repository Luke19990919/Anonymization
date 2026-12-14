import type { Candidate, Category, CharBox, FrameSize, TextBox } from '../src/index.js';
import { rng } from './helpers.js';

export const DPI_SCALES = [0.75, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3];

const GLYPHS = ['王', '小', '明', 'A', '1', '：', '-', '😀', '👍🏽', 'é'];
const CATS: Category[] = ['unknown_sensitive', 'personal_info', 'phone', 'account'];

/**
 * 決定性隨機案例：允許小數座標（1/4、1/8 px）與超出影格的框；
 * 部分文字框帶字元幾何（可能缺字或含不合法字元框），部分候選帶 span（可能不合法）。
 */
export function randomCase(seed: number): { dpiScale: number; frame: FrameSize; boxes: TextBox[]; cands: Candidate[] } {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const dpiScale = pick(DPI_SCALES);
  const frame = { width: 200 + Math.floor(r() * 400), height: 100 + Math.floor(r() * 300) };
  const n = 1 + Math.floor(r() * 12);
  const boxes: TextBox[] = [];
  for (let i = 0; i < n; i++) {
    const rect = {
      x: Math.round((r() * (frame.width + 40) - 20) * 4) / 4,
      y: Math.round((r() * (frame.height + 40) - 20) * 4) / 4,
      w: Math.round(r() * 120 * 8) / 8,
      h: Math.round((4 + r() * 30) * 8) / 8,
    };
    const glyphs = Array.from({ length: 1 + Math.floor(r() * 10) }, () => pick(GLYPHS));
    const text = glyphs.join('');
    const box: TextBox = { id: `b${i}`, text, rect, confidence: 1, fontPx: rect.h };
    if (r() < 0.75) {
      const cw = rect.w / glyphs.length;
      let at = 0;
      let chars: CharBox[] = glyphs.map((g, k) => {
        const c = { start: at, end: at + g.length, rect: { x: rect.x + k * cw, y: rect.y, w: cw, h: rect.h } };
        at += g.length;
        return c;
      });
      const roll = r();
      if (roll < 0.1 && chars.length > 1) chars = chars.filter((_, k) => k !== Math.floor(r() * chars.length));
      else if (roll < 0.15) chars[Math.floor(r() * chars.length)]!.rect.w = -1;
      box.chars = chars;
    }
    boxes.push(box);
  }
  const cands: Candidate[] = [];
  for (const b of boxes) {
    if (r() >= 0.8) continue;
    const k = r() < 0.15 ? 2 : 1;
    for (let j = 0; j < k; j++) {
      const c: Candidate = { boxId: b.id, category: pick(CATS), reason: 'TEST', confidence: 1 };
      if (r() < 0.6) {
        const len = b.text.length;
        const s = Math.floor(r() * (len + 1));
        const e = r() < 0.9 ? s + 1 + Math.floor(r() * (len - s)) : Math.floor(r() * (len + 2));
        c.span = { start: s, end: e };
      }
      cands.push(c);
    }
  }
  return { dpiScale, frame, boxes, cands };
}
