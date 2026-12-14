/**
 * 產生 holdout 資料集：datasets/synthetic/out/holdout.json
 * 執行：npx -y tsx datasets/synthetic/src/holdout/cli.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Dataset, TruthKind } from '../schema.js';
import { SENSITIVE_KINDS } from '../fake.js';
import { generateHoldout } from './generate.js';

const SEED = 20261213;
const COUNT = 600;

const here = dirname(fileURLToPath(import.meta.url));
const outPath = resolve(here, '../../out/holdout.json');

const scenes = generateHoldout(SEED, COUNT);

// ---- 完整性檢查 ----
const errors: string[] = [];
const kindCounts = new Map<TruthKind, number>();
const layoutCounts = new Map<string, number>();
let inline = 0;
let optional = 0;
let toastScenes = 0;
let piiForms = 0;
let outOfFrame = 0;
for (const s of scenes) {
  layoutCounts.set(s.layout, (layoutCounts.get(s.layout) ?? 0) + 1);
  if (s.icons.length > 0) toastScenes++;
  if (s.isPiiForm) piiForms++;
  const ids = new Set<string>();
  for (const b of s.boxes) {
    if (ids.has(b.id)) errors.push(`${s.id}: duplicate box ${b.id}`);
    ids.add(b.id);
    const t = s.truth[b.id];
    if (!t) errors.push(`${s.id}: box ${b.id} has no truth`);
    else {
      kindCounts.set(t.kind, (kindCounts.get(t.kind) ?? 0) + 1);
      if (t.sensitive !== SENSITIVE_KINDS.has(t.kind)) errors.push(`${s.id}: ${b.id} sensitive flag mismatch`);
      if (t.inline) inline++;
      if (t.optional) optional++;
    }
    const r = b.rect;
    if (r.x < 0 || r.y < 0 || r.x + r.w > s.width || r.y + r.h > s.height) outOfFrame++;
    if (!b.text.trim()) errors.push(`${s.id}: ${b.id} empty text`);
  }
  for (const id of Object.keys(s.truth)) if (!ids.has(id)) errors.push(`${s.id}: truth ${id} has no box`);
}

const dataset: Dataset = {
  schemaVersion: 1,
  generator: 'holdout/generate.ts (independent annotator)',
  split: 'holdout',
  seed: SEED,
  createdNote: 'Synthetic holdout scenes; all data randomly generated; emails use example.com/.org/.net only. See datasets/synthetic/src/holdout/README.md for labelling decisions.',
  scenes,
};
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(dataset, null, 1));

const totalBoxes = scenes.reduce((a, s) => a + s.boxes.length, 0);
console.log(`wrote ${outPath}`);
console.log(`scenes=${scenes.length} boxes=${totalBoxes} toastScenes=${toastScenes} piiForms=${piiForms} inline=${inline} optional=${optional} outOfFrame=${outOfFrame}`);
console.log('\nper kind:');
for (const [k, n] of [...kindCounts.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${SENSITIVE_KINDS.has(k) ? 'S' : 'K'} ${k.padEnd(18)} ${n}`);
console.log('\nper layout:');
for (const [k, n] of [...layoutCounts.entries()]) console.log(`  ${k.padEnd(18)} ${n}`);
if (errors.length) {
  console.error(`\n${errors.length} integrity errors:`);
  for (const e of errors.slice(0, 20)) console.error('  ' + e);
  process.exit(1);
}
console.log('\nintegrity: OK (every box has truth, every truth has a box)');
