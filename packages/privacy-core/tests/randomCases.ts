import type { Candidate, FrameSize, TextBox } from '../src/index.js';
import { rng } from './helpers.js';

export const DPI_SCALES = [0.75, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3];

/** 決定性隨機案例：允許小數座標（1/4、1/8 px，可精確表示）與超出影格的框。 */
export function randomCase(seed: number): { dpiScale: number; frame: FrameSize; boxes: TextBox[]; cands: Candidate[] } {
  const r = rng(seed);
  const dpiScale = DPI_SCALES[Math.floor(r() * DPI_SCALES.length)]!;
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
    boxes.push({ id: `b${i}`, text: '', rect, confidence: 1, fontPx: rect.h });
  }
  const cands: Candidate[] = boxes
    .filter(() => r() < 0.8)
    .map((b) => ({ boxId: b.id, category: 'unknown_sensitive', reason: 'TEST', confidence: 1 }));
  return { dpiScale, frame, boxes, cands };
}
