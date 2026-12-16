/**
 * train-z14 自我檢查。從 repo 根目錄執行：
 *   node_modules/.bin/tsx datasets/synthetic/src/train-z14/cli.ts
 * 產生 seed 1 × 300 個場景並檢查真值與版面；不寫任何檔案。有錯誤時 exit 1。
 */
import { SENSITIVE_KINDS } from '../fake.js';
import type { Rect, Scene, TruthKind } from '../schema.js';
import { generateTrainZ14, LAYOUT_NAMES } from './generate.js';
import { diagnostics, overlaps } from './kit.js';

const SEED = 1;
const COUNT = 300;
const MAX_BOXES = 600;
const EMAIL_DOMAINS = new Set(['example.com', 'example.org', 'example.net']);
/** optional 只允許：通知 meta（v3.2 第 8 條）、組織角色信箱（v3.1 第 3 條）、無法判斷的無標籤餘額（邊界規則）。 */
const OPTIONAL_KINDS = new Set<TruthKind>(['notification_meta', 'email', 'balance_unlabeled']);

const errors: string[] = [];
const err = (m: string): void => {
  if (errors.length < 200) errors.push(m);
  else if (errors.length === 200) errors.push('… (more errors truncated)');
};

function inside(r: Rect, s: Scene): boolean {
  return r.x >= 0 && r.y >= 0 && r.w > 0 && r.h > 0 && r.x + r.w <= s.width && r.y + r.h <= s.height;
}

diagnostics.collisions.length = 0;
const scenes = generateTrainZ14(SEED, COUNT);
if (diagnostics.collisions.length > 0) {
  err(`${diagnostics.collisions.length} boxes were skipped by the layout engine because of collisions, e.g. ${diagnostics.collisions.slice(0, 5).join(' | ')}`);
}
if (scenes.length !== COUNT) err(`expected ${COUNT} scenes, got ${scenes.length}`);

// 決定性與前綴
const again = generateTrainZ14(SEED, COUNT);
if (JSON.stringify(scenes) !== JSON.stringify(again)) err('output is not byte-identical for the same (seed, count)');
const small = generateTrainZ14(SEED, 97);
for (let i = 0; i < small.length; i++) {
  if (JSON.stringify(small[i]) !== JSON.stringify(scenes[i])) {
    err(`count=97 is not a prefix of count=${COUNT} (scene ${i})`);
    break;
  }
}
const other = generateTrainZ14(SEED + 1, 5);
if (JSON.stringify(other) === JSON.stringify(scenes.slice(0, 5))) err('seed 2 output equals seed 1 output');

const kindCount = new Map<TruthKind, number>();
const layoutCount = new Map<string, number>();
const sceneIds = new Set<string>();
const allBoxIds = new Set<string>();
let maxBoxes = 0;
let maxBoxesScene = '';
let nBoxes = 0;
let nFrag = 0;
let nInline = 0;
let nOptional = 0;
let nSensitive = 0;
let nPiiForm = 0;

for (const s of scenes) {
  const m = /^z14-(\d+)-(\d+)-(z14_[a-z0-9_]+)$/.exec(s.id);
  if (!m) err(`${s.id}: bad scene id format`);
  else if (m[3] !== s.layout) err(`${s.id}: id layout != layout ${s.layout}`);
  if (!s.layout.startsWith('z14_')) err(`${s.id}: layout not prefixed z14_`);
  if (s.split !== 'holdout') err(`${s.id}: split must be holdout`);
  if (sceneIds.has(s.id)) err(`${s.id}: duplicate scene id`);
  sceneIds.add(s.id);
  if (s.ctx.frameWidth !== s.width || s.ctx.frameHeight !== s.height) err(`${s.id}: ctx size mismatch`);
  if (typeof s.isPiiForm !== 'boolean') err(`${s.id}: isPiiForm not boolean`);
  if (s.isPiiForm) nPiiForm++;
  layoutCount.set(s.layout, (layoutCount.get(s.layout) ?? 0) + 1);
  if (s.boxes.length > maxBoxes) {
    maxBoxes = s.boxes.length;
    maxBoxesScene = s.id;
  }
  if (s.boxes.length > MAX_BOXES) err(`${s.id}: ${s.boxes.length} boxes > ${MAX_BOXES}`);
  if (s.boxes.length === 0) err(`${s.id}: no boxes`);

  const ids = new Set<string>();
  let hasInput = false;
  for (const b of s.boxes) {
    nBoxes++;
    if (ids.has(b.id)) err(`${s.id}: duplicate box id ${b.id}`);
    ids.add(b.id);
    if (allBoxIds.has(b.id)) err(`${s.id}: box id ${b.id} reused across scenes`);
    allBoxIds.add(b.id);
    if (!b.text || b.text.trim().length === 0) err(`${b.id}: empty text`);
    if (!inside(b.rect, s)) err(`${b.id}: box outside frame ${JSON.stringify(b.rect)} in ${s.width}x${s.height}`);
    if (!(b.confidence > 0 && b.confidence <= 1)) err(`${b.id}: bad confidence`);
    const t = s.truth[b.id];
    if (!t) {
      err(`${b.id}: missing truth`);
      continue;
    }
    kindCount.set(t.kind, (kindCount.get(t.kind) ?? 0) + 1);
    if (t.sensitive !== SENSITIVE_KINDS.has(t.kind)) err(`${b.id}: sensitive=${t.sensitive} does not match kind ${t.kind}`);
    if (t.sensitive) nSensitive++;
    if (t.inline !== undefined && t.inline !== true) err(`${b.id}: inline must be true or absent`);
    if (t.inline && !SENSITIVE_KINDS.has(t.kind)) err(`${b.id}: inline on non-sensitive kind ${t.kind}`);
    if (t.inline) nInline++;
    if (t.fragment !== undefined && t.fragment !== true) err(`${b.id}: fragment must be true or absent`);
    if (t.fragment) nFrag++;
    if (t.optional !== undefined && t.optional !== true) err(`${b.id}: optional must be true or absent`);
    if (t.optional) {
      nOptional++;
      if (!OPTIONAL_KINDS.has(t.kind)) err(`${b.id}: optional not allowed on kind ${t.kind}`);
    }
    if (t.kind === 'notification_meta' && !t.optional) err(`${b.id}: notification_meta must be optional (v3.2 §8)`);
    if (t.kind === 'input_value') hasInput = true;
    if (t.kind === 'input_value' && !s.isPiiForm) err(`${b.id}: input_value on a non-PII-form scene`);
    for (const em of b.text.matchAll(/[A-Za-z0-9._%+\-]+@([A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)+)/g)) {
      const dom = (em[1] ?? '').toLowerCase();
      if (!EMAIL_DOMAINS.has(dom)) err(`${b.id}: email domain ${dom} not allowed`);
    }
    if (b.text.includes('@') && !['email', 'input_value', 'placeholder'].includes(t.kind) && /@[A-Za-z0-9\-]+\./.test(b.text) && !t.inline) err(`${b.id}: email-like text not labeled email`);
  }
  if (s.isPiiForm && !hasInput) err(`${s.id}: PII form without any input_value`);
  for (const id of Object.keys(s.truth)) if (!ids.has(id)) err(`${s.id}: orphan truth ${id}`);
  for (const ic of s.icons) if (!inside(ic, s)) err(`${s.id}: icon outside frame ${JSON.stringify(ic)}`);

  // 重疊（方框之間、方框與圖示）
  const bs = s.boxes;
  for (let i = 0; i < bs.length; i++) {
    const a = bs[i];
    if (!a) continue;
    for (let j = i + 1; j < bs.length; j++) {
      const c = bs[j];
      if (c && overlaps(a.rect, c.rect)) err(`${s.id}: overlap ${a.id} "${a.text}" / ${c.id} "${c.text}"`);
    }
    for (const ic of s.icons) if (overlaps(a.rect, ic)) err(`${s.id}: box ${a.id} "${a.text}" overlaps an icon`);
  }
}

for (const name of LAYOUT_NAMES) if (!layoutCount.has(name)) err(`layout ${name} never generated in ${COUNT} scenes`);

console.log(`train-z14 self-check: seed ${SEED} × ${COUNT} scenes, ${nBoxes} boxes (${nSensitive} sensitive), ${LAYOUT_NAMES.length} layouts, ${nPiiForm} PII-form scenes`);
console.log(`max boxes per scene: ${maxBoxes} (${maxBoxesScene}); fragments ${nFrag}, inline ${nInline}, optional ${nOptional}`);
console.log('\nper kind:');
for (const [k, v] of [...kindCount.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(18)} ${String(v).padStart(6)}  ${SENSITIVE_KINDS.has(k) ? 'sensitive' : 'keep'}`);
console.log('\nper layout:');
for (const [k, v] of [...layoutCount.entries()].sort((a, b) => a[0].localeCompare(b[0]))) console.log(`  ${k.padEnd(30)} ${String(v).padStart(4)}`);

if (errors.length > 0) {
  console.error(`\n${errors.length} error(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('\nOK: all checks passed');
