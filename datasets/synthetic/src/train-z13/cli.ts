/**
 * z13 自我檢查：node_modules/.bin/tsx datasets/synthetic/src/train-z13/cli.ts
 * 產生 seed 1 × 300 個 scene 並檢查結構與標註一致性；有任何錯誤就 exit 1。不寫任何檔案。
 */
import type { Rect, Scene, TruthKind } from '../schema.js';
import { SENSITIVE_KINDS } from '../fake.js';
import { generateTrainZ13, LAYOUTS } from './generate.js';
import { STATS } from './kit.js';

const SEED = 1;
const COUNT = 300;
const MAX_BOXES = 600;
const ALLOWED_DOMAINS = new Set(['example.com', 'example.org', 'example.net']);
/** 指引允許 optional 的類別：通知 meta（v3.2 第 8 條）、組織信箱（v3.1 第 3 條）、無法判斷的餘額（邊界規則）。 */
const OPTIONAL_KINDS = new Set<TruthKind>(['notification_meta', 'email', 'balance_unlabeled']);
const VALUE_KINDS = new Set<TruthKind>([...SENSITIVE_KINDS, 'other_amount']);

const errors: string[] = [];
const err = (s: string) => {
  if (errors.length < 200) errors.push(s);
  else if (errors.length === 200) errors.push('… (more errors suppressed)');
};

function inside(rc: Rect, w: number, h: number): boolean {
  return rc.x >= 0 && rc.y >= 0 && rc.w > 0 && rc.h > 0 && rc.x + rc.w <= w && rc.y + rc.h <= h;
}
function overlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

const t0 = performance.now();
const scenes = generateTrainZ13(SEED, COUNT);
const elapsed = Math.round(performance.now() - t0);
const statsSnapshot = new Map([...STATS].map(([k, v]) => [k, { ...v }]));

if (scenes.length !== COUNT) err(`expected ${COUNT} scenes, got ${scenes.length}`);

const kindCount = new Map<string, number>();
const layoutCount = new Map<string, number>();
const sceneIds = new Set<string>();
const allBoxIds = new Set<string>();
let maxBoxes = 0;
let maxBoxesScene = '';
let totalBoxes = 0;
let sensitiveBoxes = 0;
let piiForms = 0;
const flagCount = { inline: 0, fragment: 0, optional: 0 };

scenes.forEach((s: Scene, i) => {
  const where = s.id;
  if (!/^z13_/.test(s.layout)) err(`${where}: layout not prefixed z13_`);
  if (s.id !== `z13-${SEED}-${i}-${s.layout}`) err(`${where}: bad scene id`);
  if (sceneIds.has(s.id)) err(`${where}: duplicate scene id`);
  sceneIds.add(s.id);
  if (s.split !== 'holdout') err(`${where}: split must be holdout`);
  if (s.ctx.frameWidth !== s.width || s.ctx.frameHeight !== s.height) err(`${where}: ctx frame mismatch`);
  layoutCount.set(s.layout, (layoutCount.get(s.layout) ?? 0) + 1);
  if (s.isPiiForm) piiForms++;
  if (s.boxes.length > maxBoxes) {
    maxBoxes = s.boxes.length;
    maxBoxesScene = s.id;
  }
  if (s.boxes.length > MAX_BOXES) err(`${where}: ${s.boxes.length} boxes > ${MAX_BOXES}`);
  if (s.boxes.length === 0) err(`${where}: no boxes`);
  totalBoxes += s.boxes.length;
  const ids = new Set<string>();
  for (const b of s.boxes) {
    if (ids.has(b.id)) err(`${where}: duplicate box id ${b.id}`);
    ids.add(b.id);
    if (allBoxIds.has(b.id)) err(`${where}: box id ${b.id} reused across scenes`);
    allBoxIds.add(b.id);
    const tr = s.truth[b.id];
    if (!tr) {
      err(`${where}: box ${b.id} has no truth`);
      continue;
    }
    if (!inside(b.rect, s.width, s.height)) err(`${where}: box ${b.id} outside frame ${JSON.stringify(b.rect)}`);
    if (!b.text.trim()) err(`${where}: box ${b.id} empty text`);
    if (tr.sensitive !== SENSITIVE_KINDS.has(tr.kind)) err(`${where}: box ${b.id} sensitive=${tr.sensitive} but kind=${tr.kind}`);
    if (tr.inline && !SENSITIVE_KINDS.has(tr.kind)) err(`${where}: box ${b.id} inline on non-sensitive kind ${tr.kind}`);
    if (tr.fragment && !VALUE_KINDS.has(tr.kind)) err(`${where}: box ${b.id} fragment on non-value kind ${tr.kind}`);
    if (tr.optional && !OPTIONAL_KINDS.has(tr.kind) && !tr.fragment) err(`${where}: box ${b.id} optional on ${tr.kind} (not allowed by guide)`);
    if (tr.kind === 'notification_meta' && !tr.optional) err(`${where}: notification_meta must be optional (v3.2 §8)`);
    if (tr.inline) flagCount.inline++;
    if (tr.fragment) flagCount.fragment++;
    if (tr.optional) flagCount.optional++;
    if (tr.sensitive) sensitiveBoxes++;
    kindCount.set(tr.kind, (kindCount.get(tr.kind) ?? 0) + 1);
    // email 網域
    // 被省略號截斷的片段（amy@examp…）：可見的網域必須是允許網域的開頭
    const domainOk = (dom: string, cut: boolean) =>
      ALLOWED_DOMAINS.has(dom) || (cut && tr.fragment === true && [...ALLOWED_DOMAINS].some((d) => d.startsWith(dom)));
    for (const m of b.text.matchAll(/@([A-Za-z0-9.\-]*)(…?)/g)) {
      const dom = (m[1] ?? '').toLowerCase().replace(/[.\-]+$/, '');
      if (!domainOk(dom, m[2] === '…' || (m.index ?? 0) + m[0].length === b.text.length)) err(`${where}: box ${b.id} email domain not allowed: ${dom}`);
    }
    for (const m of b.text.matchAll(/\/\/([A-Za-z0-9\-]+\.[A-Za-z]{2,}[A-Za-z0-9.\-]*)/g)) {
      const dom = (m[1] ?? '').toLowerCase().replace(/[.\-]+$/, '');
      if (!ALLOWED_DOMAINS.has(dom)) err(`${where}: box ${b.id} email domain (// form) not allowed: ${dom}`);
    }
    if (tr.kind === 'email' && !/@|\/\//.test(b.text) && !tr.fragment) err(`${where}: email box without @: ${b.text}`);
  }
  for (const k of Object.keys(s.truth)) if (!ids.has(k)) err(`${where}: orphan truth ${k}`);
  for (const ic of s.icons) if (!inside(ic, s.width, s.height)) err(`${where}: icon outside frame ${JSON.stringify(ic)}`);
  // 重疊
  const bs = s.boxes;
  for (let a = 0; a < bs.length; a++) {
    const ra = (bs[a] as (typeof bs)[number]).rect;
    for (let b = a + 1; b < bs.length; b++) {
      const rb = (bs[b] as (typeof bs)[number]).rect;
      if (overlap(ra, rb)) err(`${where}: boxes overlap ${(bs[a] as (typeof bs)[number]).id} / ${(bs[b] as (typeof bs)[number]).id}`);
    }
    for (const ic of s.icons) if (overlap(ra, ic)) err(`${where}: box ${(bs[a] as (typeof bs)[number]).id} overlaps an icon`);
  }
});

// 每個版型都要出現
for (const [name] of LAYOUTS) if (!layoutCount.has(name)) err(`layout ${name} never generated`);

// 可重現性與前綴性
const again = generateTrainZ13(SEED, COUNT);
if (JSON.stringify(again) !== JSON.stringify(scenes)) err('output is not byte-identical for the same (seed, count)');
const small = generateTrainZ13(SEED, 97);
if (JSON.stringify(small) !== JSON.stringify(scenes.slice(0, 97))) err('count=97 is not a prefix of count=300');
const other = generateTrainZ13(2, 20);
if (JSON.stringify(other) === JSON.stringify(scenes.slice(0, 20))) err('seed 2 produced the same output as seed 1');

// ---- 報告 ----
const SENS_ORDER: string[] = ['id_number', 'phone', 'email', 'account', 'card', 'password', 'pii_value', 'input_value', 'balance_labeled', 'balance_unlabeled', 'notification_text', 'other_amount', 'notification_meta', 'label', 'placeholder', 'text'];
console.log(`train-z13 self-check: seed ${SEED} × ${COUNT} scenes (${elapsed} ms)`);
console.log(`layouts defined: ${LAYOUTS.length}; boxes: ${totalBoxes}; sensitive boxes: ${sensitiveBoxes}; max boxes/scene: ${maxBoxes} (${maxBoxesScene}); PII-form scenes: ${piiForms}`);
console.log(`flags: inline ${flagCount.inline}, fragment ${flagCount.fragment}, optional ${flagCount.optional}`);
console.log('\nper kind:');
for (const k of SENS_ORDER) console.log(`  ${k.padEnd(18)} ${String(kindCount.get(k) ?? 0).padStart(6)}${SENSITIVE_KINDS.has(k as TruthKind) ? '  (sensitive)' : ''}`);
console.log('\nper layout:');
for (const [name] of LAYOUTS) {
  const st = statsSnapshot.get(name);
  console.log(`  ${name.padEnd(30)} ${String(layoutCount.get(name) ?? 0).padStart(4)}   collided=${st?.collided ?? 0} clipped=${st?.clipped ?? 0}`);
}
if (errors.length) {
  console.log(`\nERRORS (${errors.length}):`);
  for (const e of errors) console.log('  ' + e);
  process.exit(1);
}
console.log('\nOK: all checks passed');
