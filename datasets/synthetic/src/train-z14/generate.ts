/**
 * train-z14：家電維修與到府安裝派工（服務中心與外包安裝商的內部系統畫面）。
 * 盲測撰寫者 z14；依 ANNOTATION-GUIDE v3.5 標註。
 *
 * 決定性：每個場景的亂數只由 (seed, 場景索引) 推導；版型順序只由 seed 推導，
 * 所以較小的 count 一定是較大 count 的前綴。
 */
import { Rng, ocrNoise } from '../fake.js';
import type { Scene } from '../schema.js';
import { LAYOUTS_A } from './layouts-a.js';
import { LAYOUTS_B } from './layouts-b.js';
import { LAYOUTS_C } from './layouts-c.js';
import { LAYOUTS_D } from './layouts-d.js';

export const LAYOUTS: Record<string, (r: Rng, id: string) => Scene> = { ...LAYOUTS_A, ...LAYOUTS_B, ...LAYOUTS_C, ...LAYOUTS_D };
export const LAYOUT_NAMES: readonly string[] = Object.keys(LAYOUTS).sort();

/** 某些版型模擬拍照或截圖品質差，套用 OCR 雜訊（比例）。 */
const NOISE: Record<string, number> = {
  z14_tech_jobcard: 0.06,
  z14_inspection_checklist: 0.08,
  z14_paper_worksheet: 0.14,
  z14_invoice_receipt: 0.07,
  z14_lockscreen: 0.04,
  z14_parts_requisition: 0.06,
};

function mix(seed: number, i: number): number {
  let h = (Math.imul(seed >>> 0, 0x9e3779b1) ^ Math.imul(i + 0x7f4a7c15, 0x85ebca77)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x21f0aaad) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x735a2d97) >>> 0;
  h ^= h >>> 15;
  return h >>> 0 || 1;
}

function layoutOrder(seed: number): string[] {
  const r = new Rng(mix(seed, 0x5eed));
  const a = [...LAYOUT_NAMES];
  for (let i = a.length - 1; i > 0; i--) {
    const j = r.int(0, i);
    const t = a[i] as string;
    a[i] = a[j] as string;
    a[j] = t;
  }
  return a;
}

export function generateTrainZ14(seed: number, count: number): Scene[] {
  const order = layoutOrder(seed);
  const out: Scene[] = [];
  for (let i = 0; i < count; i++) {
    const name = order[i % order.length] as string;
    const fn = LAYOUTS[name];
    if (!fn) throw new Error(`unknown layout ${name}`);
    const r = new Rng(mix(seed, i));
    const scene = fn(r, `z14-${seed}-${i}-${name}`);
    const np = NOISE[name];
    if (np !== undefined) ocrNoise(r, scene.boxes, np);
    out.push(scene);
  }
  return out;
}
