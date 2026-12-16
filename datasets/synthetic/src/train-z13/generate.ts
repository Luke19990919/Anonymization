/**
 * train-z13：旅行社與團體旅遊後台（盲測撰寫者 z13）。
 * generateTrainZ13(seed, count)：每個 scene 的亂數只由 (seed, index) 決定，
 * 所以同一組參數輸出完全相同，較小的 count 是較大 count 的前綴。
 */
import type { Scene } from '../schema.js';
import { Rng } from '../fake.js';
import { sceneSeed } from './kit.js';
import { type Builder, groupBookingList, paxManifest, pnrTerminal, staffChat, lockScreen, refundForm } from './layouts-a.js';
import { LAYOUTS_B } from './layouts-b.js';
import { LAYOUTS_C } from './layouts-c.js';

export const LAYOUTS: ReadonlyArray<readonly [string, Builder]> = [
  ['z13_group_booking_list', groupBookingList],
  ['z13_pax_manifest', paxManifest],
  ['z13_pnr_terminal', pnrTerminal],
  ['z13_staff_chat', staffChat],
  ['z13_lockscreen', lockScreen],
  ['z13_refund_form', refundForm],
  ...LAYOUTS_B,
  ...LAYOUTS_C,
];

/** 版型順序：由 seed 決定的排列，依 index 輪流（保證每個版型都出現）。 */
function layoutOrder(seed: number): number[] {
  const r = new Rng((seed ^ 0x2a13c0de) >>> 0);
  const idx = LAYOUTS.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = r.int(0, i);
    const a = idx[i] as number;
    idx[i] = idx[j] as number;
    idx[j] = a;
  }
  return idx;
}

export function generateTrainZ13(seed: number, count: number): Scene[] {
  const order = layoutOrder(seed);
  const out: Scene[] = [];
  for (let i = 0; i < count; i++) {
    const li = order[i % order.length] as number;
    const entry = LAYOUTS[li];
    if (!entry) throw new Error('layout index out of range');
    const [name, build] = entry;
    const r = new Rng(sceneSeed(seed, i));
    const sc = build(r, `z13-${seed}-${i}-${name}`);
    if (sc.layout !== name) throw new Error(`layout name mismatch: ${sc.layout} vs ${name}`);
    out.push(sc);
  }
  return out;
}
