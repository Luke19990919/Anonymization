/**
 * z7 盲測集：社區物業管理與旅宿櫃台的員工端畫面。
 * 每個場景的亂數只由 (seed, 場景序號) 決定，所以小 count 是大 count 的前綴。
 */
import type { Scene } from '../schema.js';
import { Rng, ocrNoise } from '../fake.js';
import { Page, type Device, type Lang } from './core.js';
import { COMMUNITY_LAYOUTS } from './community.js';
import { COMMUNITY2_LAYOUTS } from './community2.js';
import { COMMUNITY3_LAYOUTS } from './community3.js';
import { HOTEL_LAYOUTS } from './hotel.js';
import { HOTEL2_LAYOUTS } from './hotel2.js';
import { HOTEL3_LAYOUTS } from './hotel3.js';

export type LayoutDef = {
  name: string;
  devices: Device[];
  langs?: Lang[];
  build: (p: Page) => void;
};

export const LAYOUTS: LayoutDef[] = [...COMMUNITY_LAYOUTS, ...COMMUNITY2_LAYOUTS, ...COMMUNITY3_LAYOUTS, ...HOTEL_LAYOUTS, ...HOTEL2_LAYOUTS, ...HOTEL3_LAYOUTS];

const DIMS: Record<Device, [number, number][]> = {
  phone: [[390, 844], [360, 780], [412, 915], [375, 812]],
  tablet: [[1180, 820], [820, 1180], [1024, 768], [1366, 1024]],
  desktop: [[1440, 900], [1366, 768], [1920, 1080], [1280, 800], [1536, 864]],
};

function mix(a: number, b: number): number {
  let h = Math.imul(a ^ 0x5bd1e995, 0x9e3779b1) ^ Math.imul((b + 0x7f4a7c15) | 0, 0x85ebca77);
  h ^= h >>> 15;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 13;
  return h >>> 0;
}

function order(seed: number, cycle: number, n: number): number[] {
  const r = new Rng(mix(seed, 0x100000 + cycle));
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = r.int(0, i);
    const t = a[i] as number;
    a[i] = a[j] as number;
    a[j] = t;
  }
  return a;
}

export type BuiltScene = { scene: Scene; skipped: number };

export function buildScene(seed: number, i: number): BuiltScene {
  const n = LAYOUTS.length;
  const ord = order(seed, Math.floor(i / n), n);
  const def = LAYOUTS[ord[i % n] as number] as LayoutDef;
  const r = new Rng(mix(seed, i));
  const device = r.pick(def.devices);
  const [W, H] = r.pick(DIMS[device]);
  const lang = r.pick(def.langs ?? (['zh', 'zh', 'en', 'mix'] as Lang[]));
  const id = `z7-${seed}-${i}-${def.name}`;
  const p = new Page(r, id, W, H, lang, device);
  def.build(p);
  if (r.chance(0.3)) ocrNoise(r, p.sb.boxes, r.pick([0.04, 0.06, 0.1]));
  const scene: Scene = {
    id,
    layout: def.name,
    split: 'holdout',
    width: W,
    height: H,
    ctx: { frameWidth: W, frameHeight: H, locale: lang === 'en' ? 'en-US' : 'zh-TW' },
    boxes: p.sb.boxes,
    truth: p.sb.truth,
    icons: p.sb.icons,
    isPiiForm: p.isPiiForm,
  };
  return { scene, skipped: p.skipped };
}

export function generateTrainZ7(seed: number, count: number): Scene[] {
  const out: Scene[] = [];
  for (let i = 0; i < count; i++) out.push(buildScene(seed, i).scene);
  return out;
}
