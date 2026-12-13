/**
 * 產生 holdout-B 盲測資料集：datasets/synthetic/out/holdout-b.json
 * 用法：npx -y tsx datasets/synthetic/src/holdout-b/cli.ts [seed] [count]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateHoldoutB } from './generate.js';
import { SENSITIVE_KINDS } from '../fake.js';
import type { Dataset, Rect } from '../schema.js';

const seed = Number(process.argv[2] ?? 777001);
const count = Number(process.argv[3] ?? 600);
const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'out');
mkdirSync(outDir, { recursive: true });

const ds: Dataset = {
  schemaVersion: 1,
  generator: 'datasets/synthetic/src/holdout-b/generate.ts',
  split: 'holdout',
  seed,
  createdNote: 'Holdout-B（獨立標註者盲測集）。全部為隨機合成假資料，不含真實個資；品牌皆虛構；email 只用 RFC 2606 保留網域。',
  scenes: generateHoldoutB(seed, count),
};

// ---------- 完整性檢查 ----------
const errors: string[] = [];
const ids = new Set<string>();
const hit = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
for (const s of ds.scenes) {
  if (ids.has(s.id)) errors.push(`duplicate scene id ${s.id}`);
  ids.add(s.id);
  if (!s.id.startsWith('hb-')) errors.push(`${s.id}: bad prefix`);
  const boxIds = new Set(s.boxes.map((b) => b.id));
  if (boxIds.size !== s.boxes.length) errors.push(`${s.id}: duplicate box ids`);
  for (const b of s.boxes) {
    const t = s.truth[b.id];
    if (!t) errors.push(`${s.id}/${b.id}: no truth`);
    else if (t.sensitive !== SENSITIVE_KINDS.has(t.kind)) errors.push(`${s.id}/${b.id}: sensitive/kind mismatch`);
    const r = b.rect;
    if (r.x < 0 || r.y < 0 || r.x + r.w > s.width || r.y + r.h > s.height || r.w <= 0 || r.h <= 0) errors.push(`${s.id}/${b.id}: out of frame`);
    if (!b.text.trim()) errors.push(`${s.id}/${b.id}: empty text`);
    for (const ic of s.icons) if (hit(ic, r)) errors.push(`${s.id}/${b.id}: overlaps icon`);
  }
  for (const id of Object.keys(s.truth)) if (!boxIds.has(id)) errors.push(`${s.id}: orphan truth ${id}`);
  for (const ic of s.icons) if (ic.x < 0 || ic.y < 0 || ic.x + ic.w > s.width || ic.y + ic.h > s.height) errors.push(`${s.id}: icon out of frame`);
  if (/[^\s]@(?!(mail\.)?example\.(com|org|net)\b|[^\s]*…)/.test(s.boxes.map((b) => b.text).join('\n'))) errors.push(`${s.id}: non-reserved email domain`);
}

// 方框重疊（警告用，不視為錯誤）
let overlaps = 0;
for (const s of ds.scenes)
  for (let i = 0; i < s.boxes.length; i++)
    for (let j = i + 1; j < s.boxes.length; j++) if (hit(s.boxes[i]!.rect, s.boxes[j]!.rect)) overlaps++;

const path = join(outDir, 'holdout-b.json');
writeFileSync(path, JSON.stringify(ds));

const kinds: Record<string, number> = {};
const layouts: Record<string, { scenes: number; pii: number; toast: number }> = {};
let toastScenes = 0;
let boxes = 0;
for (const s of ds.scenes) {
  boxes += s.boxes.length;
  const l = (layouts[s.layout] ??= { scenes: 0, pii: 0, toast: 0 });
  l.scenes++;
  if (s.isPiiForm) l.pii++;
  if (s.icons.length) {
    l.toast++;
    toastScenes++;
  }
  for (const t of Object.values(s.truth)) kinds[t.kind] = (kinds[t.kind] ?? 0) + 1;
}
console.log(`wrote ${path}: ${ds.scenes.length} scenes, ${boxes} boxes, ${toastScenes} scenes with toasts, ${overlaps} overlapping box pairs`);
console.log('per kind:');
console.table(Object.fromEntries(Object.entries(kinds).sort((a, b) => b[1] - a[1])));
console.log('per layout:');
console.table(layouts);
if (errors.length) {
  console.error(`INTEGRITY ERRORS (${errors.length}):`);
  for (const e of errors.slice(0, 40)) console.error('  ' + e);
  process.exit(1);
}
console.log('integrity: OK');
