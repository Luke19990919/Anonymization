/**
 * train-y 完整性檢查（類似單元測試，不寫任何檔案）。
 *
 *   node_modules/.bin/tsx datasets/synthetic/src/train-y/cli.ts
 *
 * 產生 seed=1、count=400，檢查：
 * - 每個 box 都有 truth、沒有孤兒 truth、box id 不重複（全域）
 * - box 與 icon 都在影格內、尺寸為正、字級 11–48
 * - sensitive 與 kind 一致；inline 只出現在敏感 kind
 * - 場景 id 格式 ty-<n>、split=dev、ctx 與尺寸一致、locale 合法、box 數 20–150
 * - email 網域只用 example.com/.org/.net；網址 host 也只用 example 網域
 * - 同 seed 結果完全相同（決定性）
 * 最後印出各 kind、各版型統計。有錯誤時 exit code 1。
 */
import { SENSITIVE_KINDS } from '../fake.js';
import type { Scene, TruthKind } from '../schema.js';
import { generateTrainY, LAYOUTS } from './generate.js';

const SEED = 1;
const COUNT = 400;
const errors: string[] = [];
const err = (m: string): void => {
  if (errors.length < 200) errors.push(m);
};

const scenes: Scene[] = generateTrainY(SEED, COUNT);
if (scenes.length !== COUNT) err(`expected ${COUNT} scenes, got ${scenes.length}`);

const again = generateTrainY(SEED, COUNT);
if (JSON.stringify(again) !== JSON.stringify(scenes)) err('non-deterministic: two runs with the same seed differ');
const other = generateTrainY(SEED + 1, 5);
if (JSON.stringify(other) === JSON.stringify(scenes.slice(0, 5))) err('different seeds produced identical output');

const EXAMPLE = /(^|\.)example\.(com|org|net)$/i;
const allIds = new Set<string>();
const kindCount = new Map<TruthKind, number>();
type LStat = { scenes: number; boxes: number; sens: number; pii: number; minBoxes: number; maxBoxes: number; kinds: Map<TruthKind, number>; noisy: number };
const layoutStat = new Map<string, LStat>();
const frames = new Map<string, number>();
const locales = new Map<string, number>();
let inlineCount = 0;
let optionalCount = 0;
let iconCount = 0;

scenes.forEach((sc, i) => {
  const where = `${sc.id}(${sc.layout})`;
  if (sc.id !== `ty-${i}`) err(`${where}: id should be ty-${i}`);
  if (sc.split !== 'dev') err(`${where}: split must be dev`);
  if (sc.ctx.frameWidth !== sc.width || sc.ctx.frameHeight !== sc.height) err(`${where}: ctx size mismatch`);
  if (sc.ctx.locale !== 'zh-TW' && sc.ctx.locale !== 'en-US') err(`${where}: bad locale ${sc.ctx.locale}`);
  if (sc.boxes.length < 20 || sc.boxes.length > 150) err(`${where}: ${sc.boxes.length} boxes (want 20–150)`);
  frames.set(`${sc.width}x${sc.height}`, (frames.get(`${sc.width}x${sc.height}`) ?? 0) + 1);
  locales.set(sc.ctx.locale ?? '-', (locales.get(sc.ctx.locale ?? '-') ?? 0) + 1);
  const st: LStat = layoutStat.get(sc.layout) ?? { scenes: 0, boxes: 0, sens: 0, pii: 0, minBoxes: 1e9, maxBoxes: 0, kinds: new Map(), noisy: 0 };
  st.scenes++;
  st.boxes += sc.boxes.length;
  st.minBoxes = Math.min(st.minBoxes, sc.boxes.length);
  st.maxBoxes = Math.max(st.maxBoxes, sc.boxes.length);
  if (sc.isPiiForm) st.pii++;
  if (sc.boxes.some((b) => b.confidence < 0.8)) st.noisy++;
  layoutStat.set(sc.layout, st);

  const sceneIds = new Set<string>();
  for (const b of sc.boxes) {
    if (sceneIds.has(b.id)) err(`${where}: duplicate box id ${b.id}`);
    sceneIds.add(b.id);
    if (allIds.has(b.id)) err(`${where}: box id ${b.id} reused across scenes`);
    allIds.add(b.id);
    const t = sc.truth[b.id];
    if (!t) {
      err(`${where}: box ${b.id} has no truth`);
      continue;
    }
    const { x, y, w, h } = b.rect;
    if (!(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= sc.width && y + h <= sc.height)) err(`${where}: box ${b.id} "${b.text}" out of frame ${JSON.stringify(b.rect)}`);
    if (b.fontPx < 11 || b.fontPx > 48) err(`${where}: box ${b.id} font ${b.fontPx}`);
    if (!b.text.trim()) err(`${where}: box ${b.id} empty text`);
    if (b.confidence <= 0 || b.confidence > 1) err(`${where}: box ${b.id} confidence ${b.confidence}`);
    if (t.sensitive !== SENSITIVE_KINDS.has(t.kind)) err(`${where}: box ${b.id} sensitive flag mismatches kind ${t.kind}`);
    if (t.inline && !t.sensitive) err(`${where}: box ${b.id} inline on keep kind ${t.kind}`);
    if (t.inline) inlineCount++;
    if (t.optional) optionalCount++;
    for (const m of b.text.matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g)) {
      if (!EXAMPLE.test(m[1] as string)) err(`${where}: non-example email domain in "${b.text}"`);
    }
    for (const m of b.text.matchAll(/(?:https?:\/\/|www\.)([A-Za-z0-9.-]+)/g)) {
      const host = (m[0].startsWith('www.') ? 'www.' : '') + (m[1] as string);
      if (!EXAMPLE.test(host)) err(`${where}: non-example URL host in "${b.text}"`);
    }
    kindCount.set(t.kind, (kindCount.get(t.kind) ?? 0) + 1);
    st.kinds.set(t.kind, (st.kinds.get(t.kind) ?? 0) + 1);
    if (t.sensitive) st.sens++;
  }
  for (const id of Object.keys(sc.truth)) if (!sceneIds.has(id)) err(`${where}: orphan truth ${id}`);
  for (const ic of sc.icons) {
    iconCount++;
    if (!(ic.x >= 0 && ic.y >= 0 && ic.w > 0 && ic.h > 0 && ic.x + ic.w <= sc.width && ic.y + ic.h <= sc.height)) err(`${where}: icon out of frame ${JSON.stringify(ic)}`);
  }
});

// 每個版型都要出現；個資表單版型至少 3 種
for (const l of LAYOUTS) if (!layoutStat.has(l.name)) err(`layout ${l.name} never generated`);
const piiLayouts = LAYOUTS.filter((l) => l.piiForm).map((l) => l.name);
if (piiLayouts.length < 3) err(`only ${piiLayouts.length} PII-form layouts`);

// ---------- 報告 ----------
const totalBoxes = [...kindCount.values()].reduce((a, b) => a + b, 0);
console.log(`train-y seed=${SEED} count=${scenes.length} boxes=${totalBoxes} icons=${iconCount} inline=${inlineCount} optional=${optionalCount}`);
console.log(`layouts=${layoutStat.size}  pii-form layouts: ${piiLayouts.join(', ')}`);
console.log(`locales: ${[...locales].map(([k, v]) => `${k}=${v}`).join('  ')}`);
console.log(`frames:  ${[...frames].sort().map(([k, v]) => `${k}=${v}`).join('  ')}`);
console.log('\nper kind:');
const kinds = [...kindCount].sort((a, b) => b[1] - a[1]);
for (const [k, v] of kinds) console.log(`  ${SENSITIVE_KINDS.has(k) ? 'MASK' : 'keep'}  ${k.padEnd(18)} ${String(v).padStart(6)}  ${((v / totalBoxes) * 100).toFixed(1)}%`);
console.log('\nper layout:');
console.log(`  ${'layout'.padEnd(24)} scenes  boxes(min-max)  sens%  noisy  top kinds`);
for (const [name, st] of [...layoutStat].sort()) {
  const top = [...st.kinds].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k}:${v}`).join(' ');
  console.log(`  ${name.padEnd(24)} ${String(st.scenes).padStart(5)}  ${String(st.boxes).padStart(5)}(${st.minBoxes}-${st.maxBoxes})`.padEnd(48) + `${((st.sens / st.boxes) * 100).toFixed(0).padStart(4)}%  ${String(st.noisy).padStart(4)}   ${top}${st.pii ? `  [isPiiForm x${st.pii}]` : ''}`);
}

if (errors.length) {
  console.error(`\n${errors.length} error(s):`);
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}
console.log('\nOK: all integrity checks passed');
