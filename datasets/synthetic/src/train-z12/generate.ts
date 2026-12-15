/**
 * 盲測撰寫者 z12：汽車維修廠與租車櫃台的員工端畫面（holdout）。
 * 每個場景的亂數只由 (seed, 場景序號) 決定，所以較小的 count 一定是較大 count 的前綴。
 */
import type { Scene } from '../schema.js';
import { Rng, ocrNoise } from '../fake.js';
import { Page, type DevName, type Lang } from './lib.js';
import * as A from './layouts-a.js';
import * as B from './layouts-b.js';
import * as C from './layouts-c.js';

type LayoutDef = { name: string; devs: readonly DevName[]; langs: readonly Lang[]; fn: (p: Page) => void; noise?: number };

export const LAYOUTS: readonly LayoutDef[] = [
  { name: 'z12_appt_calendar', devs: ['desktop', 'tablet'], langs: ['zh', 'zh', 'en', 'mix'], fn: A.apptCalendar },
  { name: 'z12_work_order', devs: ['desktop', 'tablet'], langs: ['zh', 'en', 'mix'], fn: A.workOrder },
  { name: 'z12_checkin_inspection', devs: ['tablet', 'phone'], langs: ['zh', 'zh', 'en'], fn: A.checkinInspection, noise: 0.1 },
  { name: 'z12_job_board', devs: ['desktop', 'desktop', 'phone'], langs: ['zh', 'en', 'mix'], fn: A.jobBoard },
  { name: 'z12_parts_inventory', devs: ['desktop', 'tablet'], langs: ['zh', 'en', 'mix'], fn: A.partsInventory },
  { name: 'z12_rental_res_list', devs: ['desktop', 'phone'], langs: ['zh', 'en', 'mix'], fn: A.rentalResList },
  { name: 'z12_rental_agreement_form', devs: ['tablet', 'phone'], langs: ['zh', 'en', 'mix'], fn: A.rentalAgreementForm },
  { name: 'z12_lockscreen', devs: ['phone'], langs: ['zh', 'en', 'mix'], fn: A.lockScreen },
  ...B.LAYOUTS_B,
  ...C.LAYOUTS_C,
];

export type { LayoutDef };

function mix(seed: number, i: number, salt: number): number {
  let h = (Math.imul(seed >>> 0, 0x9e3779b1) ^ Math.imul(i + 1, 0x85ebca6b) ^ Math.imul(salt + 7, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return h >>> 0 || 1;
}

/** 每 LAYOUTS.length 個場景為一輪，輪內版型順序以 (seed, 輪次) 洗牌。 */
function layoutFor(seed: number, i: number): LayoutDef {
  const n = LAYOUTS.length;
  const block = Math.floor(i / n);
  const order = LAYOUTS.map((_, k) => k);
  const r = new Rng(mix(seed, block, 101));
  for (let k = n - 1; k > 0; k--) {
    const j = r.int(0, k);
    const a = order[k] as number;
    order[k] = order[j] as number;
    order[j] = a;
  }
  return LAYOUTS[order[i % n] as number] as LayoutDef;
}

export function generateTrainZ12(seed: number, count: number): Scene[] {
  const out: Scene[] = [];
  for (let i = 0; i < count; i++) {
    const def = layoutFor(seed, i);
    const r = new Rng(mix(seed, i, 202));
    const dev = r.pick(def.devs);
    const lang = r.pick(def.langs);
    const id = `z12-${seed}-${i}-${def.name}`;
    const p = new Page(r, id, dev, lang);
    def.fn(p);
    ocrNoise(r, p.b.boxes, def.noise ?? r.pick([0, 0.03, 0.05, 0.08]));
    out.push({
      id,
      layout: def.name,
      split: 'holdout',
      width: p.W,
      height: p.H,
      ctx: { frameWidth: p.W, frameHeight: p.H, locale: lang === 'en' ? 'en-US' : 'zh-TW' },
      boxes: p.b.boxes,
      truth: p.b.truth,
      icons: p.b.icons,
      isPiiForm: p.isPiiForm,
    });
  }
  return out;
}
