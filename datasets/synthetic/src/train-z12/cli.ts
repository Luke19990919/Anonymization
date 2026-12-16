/**
 * z12 自我檢查：node_modules/.bin/tsx datasets/synthetic/src/train-z12/cli.ts
 * 產生 seed 1 × 300，檢查結構、真值一致性與可重現性；不寫任何檔案；有錯誤時 exit 1。
 */
import type { Rect, Scene, TruthKind } from '../schema.js';
import { SENSITIVE_KINDS } from '../fake.js';
import { generateTrainZ12, LAYOUTS } from './generate.js';

const SEED = 1;
const COUNT = 300;
const MAX_BOXES = 600;
const errors: string[] = [];
const err = (m: string): void => {
  if (errors.length < 200) errors.push(m);
  else if (errors.length === 200) errors.push('…（錯誤過多，省略）');
};

const ALL_KINDS: readonly TruthKind[] = [
  'id_number', 'phone', 'email', 'account', 'card', 'password', 'pii_value', 'input_value', 'balance_labeled',
  'balance_unlabeled', 'notification_text', 'other_amount', 'notification_meta', 'label', 'placeholder', 'text',
];

function inside(rc: Rect, w: number, h: number): boolean {
  return rc.x >= 0 && rc.y >= 0 && rc.w > 0 && rc.h > 0 && rc.x + rc.w <= w && rc.y + rc.h <= h;
}
function overlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

const scenes: Scene[] = generateTrainZ12(SEED, COUNT);
const kindCount = new Map<string, number>();
const layoutCount = new Map<string, number>();
const sceneIds = new Set<string>();
const boxIds = new Set<string>();
let maxBoxes = 0;
let maxBoxesScene = '';
let totalBoxes = 0;
let piiForms = 0;
let fragments = 0;
let inlines = 0;
let optionals = 0;

if (scenes.length !== COUNT) err(`場景數 ${scenes.length} ≠ ${COUNT}`);
const layoutNames = new Set(LAYOUTS.map((l) => l.name));

for (const [i, s] of scenes.entries()) {
  if (sceneIds.has(s.id)) err(`${s.id}: 場景 id 重複`);
  sceneIds.add(s.id);
  if (s.id !== `z12-${SEED}-${i}-${s.layout}`) err(`${s.id}: 場景 id 格式不符`);
  if (!s.layout.startsWith('z12_') || !layoutNames.has(s.layout)) err(`${s.id}: layout 名稱 ${s.layout}`);
  if (s.split !== 'holdout') err(`${s.id}: split 不是 holdout`);
  if (s.ctx.frameWidth !== s.width || s.ctx.frameHeight !== s.height) err(`${s.id}: ctx 尺寸不符`);
  layoutCount.set(s.layout, (layoutCount.get(s.layout) ?? 0) + 1);
  if (s.isPiiForm) piiForms++;
  if (s.boxes.length > maxBoxes) {
    maxBoxes = s.boxes.length;
    maxBoxesScene = s.id;
  }
  if (s.boxes.length > MAX_BOXES) err(`${s.id}: 框數 ${s.boxes.length} > ${MAX_BOXES}`);
  if (s.boxes.length === 0) err(`${s.id}: 沒有任何框`);
  totalBoxes += s.boxes.length;
  const seen = new Set<string>();
  for (const b of s.boxes) {
    if (boxIds.has(b.id)) err(`${s.id}: 框 id 重複 ${b.id}`);
    boxIds.add(b.id);
    seen.add(b.id);
    if (!inside(b.rect, s.width, s.height)) err(`${s.id}: 框超出畫面 ${b.id} ${JSON.stringify(b.rect)} "${b.text}"`);
    if (b.text.trim().length === 0) err(`${s.id}: 空白框 ${b.id}`);
    const t = s.truth[b.id];
    if (!t) {
      err(`${s.id}: 框沒有真值 ${b.id}`);
      continue;
    }
    if (!ALL_KINDS.includes(t.kind)) err(`${s.id}: 未知 kind ${t.kind}`);
    if (t.sensitive !== SENSITIVE_KINDS.has(t.kind)) err(`${s.id}: sensitive 與 kind 不符 ${b.id} ${t.kind}`);
    if (t.inline && !SENSITIVE_KINDS.has(t.kind)) err(`${s.id}: inline 用在非敏感 kind ${b.id} ${t.kind} "${b.text}"`);
    if (t.kind === 'notification_meta' && t.optional !== true) err(`${s.id}: notification_meta 沒有 optional ${b.id}`);
    if (t.kind === 'input_value' && !s.isPiiForm) err(`${s.id}: input_value 出現在非個資填寫頁 ${b.id}`);
    kindCount.set(t.kind, (kindCount.get(t.kind) ?? 0) + 1);
    if (t.fragment) fragments++;
    if (t.inline) inlines++;
    if (t.optional) optionals++;
    for (const m of b.text.matchAll(/[A-Za-z0-9._%+\-]+@([A-Za-z0-9.\-]+)/g)) {
      const dom = (m[1] ?? '').toLowerCase();
      if (!['example.com', 'example.org', 'example.net'].includes(dom)) err(`${s.id}: email 網域不允許 ${dom} "${b.text}"`);
    }
  }
  for (const id of Object.keys(s.truth)) if (!seen.has(id)) err(`${s.id}: 孤兒真值 ${id}`);
  for (const ic of s.icons) if (!inside(ic, s.width, s.height)) err(`${s.id}: 圖示超出畫面 ${JSON.stringify(ic)}`);
  for (let a = 0; a < s.boxes.length; a++) {
    const ba = s.boxes[a];
    if (!ba) continue;
    for (let c = a + 1; c < s.boxes.length; c++) {
      const bc = s.boxes[c];
      if (!bc) continue;
      if (overlap(ba.rect, bc.rect)) err(`${s.id}: 框重疊 ${ba.id} "${ba.text}" × ${bc.id} "${bc.text}"`);
    }
    for (const ic of s.icons) if (overlap(ba.rect, ic)) err(`${s.id}: 框與圖示重疊 ${ba.id} "${ba.text}"`);
  }
}

// 可重現性與前綴性質
const again = JSON.stringify(generateTrainZ12(SEED, COUNT));
if (again !== JSON.stringify(scenes)) err('同一 (seed, count) 輸出不一致');
const small = JSON.stringify(generateTrainZ12(SEED, 37));
const prefix = JSON.stringify(scenes.slice(0, 37));
if (small !== prefix) err('count=37 不是 count=300 的前綴');
const other = JSON.stringify(generateTrainZ12(2, 20));
if (other === JSON.stringify(scenes.slice(0, 20))) err('不同 seed 產生相同輸出');

console.log(`z12 self-check: seed ${SEED} × ${COUNT} scenes, ${LAYOUTS.length} layouts`);
console.log(`boxes total ${totalBoxes}, max per scene ${maxBoxes} (${maxBoxesScene}), pii forms ${piiForms}`);
console.log(`fragment ${fragments}, inline ${inlines}, optional ${optionals}`);
console.log('\nper kind:');
for (const k of ALL_KINDS) console.log(`  ${k.padEnd(18)} ${String(kindCount.get(k) ?? 0).padStart(6)}`);
console.log('\nper layout:');
for (const l of LAYOUTS) console.log(`  ${l.name.padEnd(30)} ${String(layoutCount.get(l.name) ?? 0).padStart(4)}`);
if (errors.length > 0) {
  console.error(`\n${errors.length} error(s):`);
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}
console.log('\nOK');
