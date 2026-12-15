/**
 * z7 自我檢查：產生 seed 1 × 300，驗證結構與標註規則，印出各類別與各版型數量。
 * 不寫任何檔案；有錯誤時 exit 1。
 *
 *   node_modules/.bin/tsx datasets/synthetic/src/train-z7/cli.ts
 */
import type { Rect, Scene } from '../schema.js';
import { SENSITIVE_KINDS } from '../fake.js';
import { buildScene, generateTrainZ7, LAYOUTS } from './generate.js';

// 預設 seed 1 × 300；可選參數 `--seed N --count N` 供額外檢查其他 seed
const argv = process.argv.slice(2);
const argNum = (name: string, def: number): number => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] !== undefined ? Number(argv[i + 1]) : def;
};
const SEED = argNum('--seed', 1);
const COUNT = argNum('--count', 300);
const MAX_BOXES = 600;
const EMAIL_DOMAINS = new Set(['example.com', 'example.org', 'example.net']);
/** optional 只允許出現在這些類別，或片段（v3.3 第 8 條） */
const OPTIONAL_OK = new Set(['notification_meta', 'balance_unlabeled', 'email']);
const VALUE_KINDS = new Set([...SENSITIVE_KINDS, 'other_amount']);

const errors: string[] = [];
const err = (m: string) => {
  if (errors.length < 200) errors.push(m);
  else if (errors.length === 200) errors.push('…（錯誤過多，略）');
};

const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (a: Rect, W: number, H: number) => a.x >= 0 && a.y >= 0 && a.x + a.w <= W && a.y + a.h <= H && a.w > 0 && a.h > 0;

const scenes: Scene[] = [];
let skipped = 0;
for (let i = 0; i < COUNT; i++) {
  const b = buildScene(SEED, i);
  scenes.push(b.scene);
  skipped += b.skipped;
}

// ---- 決定性與前綴 ----
const j1 = JSON.stringify(scenes);
const j2 = JSON.stringify(generateTrainZ7(SEED, COUNT));
if (j1 !== j2) err('同一 (seed, count) 兩次輸出不同（不具決定性）');
const PREFIX = Math.max(1, Math.floor(COUNT * 0.39));
const small = generateTrainZ7(SEED, PREFIX);
if (JSON.stringify(small) !== JSON.stringify(scenes.slice(0, PREFIX))) err(`count=${PREFIX} 不是 count=${COUNT} 的前綴`);
const other = generateTrainZ7(SEED + 1, 5);
if (JSON.stringify(other) === JSON.stringify(scenes.slice(0, 5))) err('不同 seed 產生相同輸出');

// ---- 逐場景檢查 ----
const boxIds = new Set<string>();
const sceneIds = new Set<string>();
const kindCount = new Map<string, number>();
const kindSens = new Map<string, number>();
const layoutCount = new Map<string, number>();
const layoutBoxes = new Map<string, number>();
let inlineN = 0;
let fragN = 0;
let optN = 0;
let piiForms = 0;
let maxBoxes = 0;
let maxBoxScene = '';
let totalBoxes = 0;

for (const s of scenes) {
  if (sceneIds.has(s.id)) err(`${s.id}: 場景 id 重複`);
  sceneIds.add(s.id);
  if (!s.layout.startsWith('z7_')) err(`${s.id}: 版型名稱沒有 z7_ 前綴`);
  if (!s.id.startsWith(`z7-${SEED}-`) || !/^z7-\d+-\d+-z7_/.test(s.id) || !s.id.endsWith(`-${s.layout}`)) err(`${s.id}: 場景 id 格式不符 z7-<seed>-<i>-<layout>`);
  if (s.split !== 'holdout') err(`${s.id}: split 應為 holdout`);
  if (s.ctx.frameWidth !== s.width || s.ctx.frameHeight !== s.height) err(`${s.id}: ctx 尺寸與場景不符`);
  if (typeof s.isPiiForm !== 'boolean') err(`${s.id}: isPiiForm 不是 boolean`);
  if (s.boxes.length > MAX_BOXES) err(`${s.id}: 方框數 ${s.boxes.length} > ${MAX_BOXES}`);
  if (s.boxes.length < 12) err(`${s.id}: 方框太少（${s.boxes.length}）`);
  if (s.boxes.length > maxBoxes) {
    maxBoxes = s.boxes.length;
    maxBoxScene = s.id;
  }
  totalBoxes += s.boxes.length;
  layoutCount.set(s.layout, (layoutCount.get(s.layout) ?? 0) + 1);
  layoutBoxes.set(s.layout, (layoutBoxes.get(s.layout) ?? 0) + s.boxes.length);
  if (s.isPiiForm) piiForms++;

  const ids = new Set<string>();
  for (const b of s.boxes) {
    if (boxIds.has(b.id)) err(`${s.id}: 方框 id 重複 ${b.id}`);
    boxIds.add(b.id);
    ids.add(b.id);
    if (!inside(b.rect, s.width, s.height)) err(`${s.id}/${b.id}: 方框超出畫面 ${JSON.stringify(b.rect)}`);
    if (!b.text.trim()) err(`${s.id}/${b.id}: 空白文字`);
    if (!(b.confidence > 0 && b.confidence <= 1)) err(`${s.id}/${b.id}: confidence 不合理`);
    const t = s.truth[b.id];
    if (!t) {
      err(`${s.id}/${b.id}: 缺少真值`);
      continue;
    }
    if (t.sensitive !== SENSITIVE_KINDS.has(t.kind)) err(`${s.id}/${b.id}: sensitive=${t.sensitive} 與 kind=${t.kind} 不符`);
    if (t.inline && !SENSITIVE_KINDS.has(t.kind)) err(`${s.id}/${b.id}: inline 只能用在敏感類別（${t.kind}）`);
    if (t.fragment && !VALUE_KINDS.has(t.kind)) err(`${s.id}/${b.id}: fragment 用在非值類別（${t.kind}）`);
    if (t.optional && !OPTIONAL_OK.has(t.kind) && !t.fragment) err(`${s.id}/${b.id}: optional 用在不允許的地方（${t.kind}）「${b.text}」`);
    for (const m of b.text.matchAll(/@([A-Za-z0-9.-]+)/g)) {
      const dom = (m[1] as string).toLowerCase();
      if (!EMAIL_DOMAINS.has(dom)) err(`${s.id}/${b.id}: email 網域不允許 ${dom}`);
    }
    kindCount.set(t.kind, (kindCount.get(t.kind) ?? 0) + 1);
    if (t.sensitive) kindSens.set(t.kind, (kindSens.get(t.kind) ?? 0) + 1);
    if (t.inline) inlineN++;
    if (t.fragment) fragN++;
    if (t.optional) optN++;
  }
  for (const k of Object.keys(s.truth)) if (!ids.has(k)) err(`${s.id}: 孤兒真值 ${k}`);
  for (let a = 0; a < s.boxes.length; a++) {
    const A = s.boxes[a]!;
    for (let b = a + 1; b < s.boxes.length; b++) {
      const B = s.boxes[b]!;
      if (overlap(A.rect, B.rect)) err(`${s.id}: 方框重疊 ${A.id}「${A.text}」 與 ${B.id}「${B.text}」`);
    }
  }
  s.icons.forEach((ic, k) => {
    if (!inside(ic, s.width, s.height)) err(`${s.id}: 圖示 ${k} 超出畫面`);
    for (const b of s.boxes) if (overlap(ic, b.rect)) err(`${s.id}: 圖示 ${k} 與方框 ${b.id}「${b.text}」重疊`);
  });
}

// ---- 輸出 ----
const pct = (n: number) => ((n / totalBoxes) * 100).toFixed(1).padStart(5);
console.log(`z7 自我檢查：seed ${SEED} × ${COUNT} 場景，版型 ${LAYOUTS.length} 種，方框 ${totalBoxes}，最大 ${maxBoxes}（${maxBoxScene}）`);
console.log(`個資填寫頁 ${piiForms}；inline ${inlineN}；fragment ${fragN}；optional ${optN}；版面略過（放不下）${skipped}`);
console.log('\n各類別：');
const kinds = [...kindCount.entries()].sort((a, b) => b[1] - a[1]);
for (const [k, n] of kinds) console.log(`  ${(SENSITIVE_KINDS.has(k as never) ? '遮 ' : '留 ') + k.padEnd(18)} ${String(n).padStart(6)}  ${pct(n)}%`);
const sensTotal = [...kindSens.values()].reduce((a, b) => a + b, 0);
console.log(`  敏感合計 ${sensTotal}（${pct(sensTotal)}%）`);
console.log('\n各版型（場景數 / 平均方框）：');
for (const [l, n] of [...layoutCount.entries()].sort()) console.log(`  ${l.padEnd(28)} ${String(n).padStart(4)}  ${String(Math.round((layoutBoxes.get(l) ?? 0) / n)).padStart(4)}`);
const unused = LAYOUTS.map((l) => l.name).filter((n) => !layoutCount.has(n));
if (unused.length) err(`有版型沒出現：${unused.join(', ')}`);

if (errors.length) {
  console.error(`\n錯誤 ${errors.length} 項：`);
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}
console.log('\n全部檢查通過。');
