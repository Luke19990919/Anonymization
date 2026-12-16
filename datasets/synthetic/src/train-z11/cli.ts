/**
 * train-z11 自我檢查：產生 seed 1 × 300 個場景並驗證結構與標註規則。不寫任何檔案。
 * 執行：node_modules/.bin/tsx datasets/synthetic/src/train-z11/cli.ts
 */
import type { Scene, TruthKind } from '../schema.js';
import { SENSITIVE_KINDS } from '../fake.js';
import { generateTrainZ11, Z11_LAYOUT_NAMES } from './generate.js';

const SEED = 1;
const COUNT = 300;
const ALLOWED_DOMAINS = ['example.com', 'example.org', 'example.net'];
const ALL_KINDS = new Set<TruthKind>([
  'id_number', 'phone', 'email', 'account', 'card', 'password', 'pii_value', 'input_value',
  'balance_labeled', 'balance_unlabeled', 'notification_text',
  'other_amount', 'notification_meta', 'label', 'placeholder', 'text',
]);

const errors: string[] = [];
const err = (m: string): void => {
  if (errors.length < 200) errors.push(m);
  else if (errors.length === 200) errors.push('…（更多錯誤省略）');
};

const scenes = generateTrainZ11(SEED, COUNT);
if (scenes.length !== COUNT) err(`場景數 ${scenes.length} ≠ ${COUNT}`);

// 決定性：同 (seed, count) 逐位元組相同；較小 count 是前綴
const again = JSON.stringify(generateTrainZ11(SEED, COUNT));
if (again !== JSON.stringify(scenes)) err('同一 (seed, count) 的輸出不一致');
const small = generateTrainZ11(SEED, 37);
small.forEach((s, i) => {
  if (JSON.stringify(s) !== JSON.stringify(scenes[i])) err(`count=37 的第 ${i} 個場景不是 count=300 的前綴`);
});
const other = generateTrainZ11(2, 5);
if (JSON.stringify(other) === JSON.stringify(scenes.slice(0, 5))) err('seed 2 與 seed 1 輸出相同');

const kindCount = new Map<string, number>();
const layoutCount = new Map<string, number>();
const sceneIds = new Set<string>();
let maxBoxes = 0;
let maxBoxesScene = '';
let totalBoxes = 0;
let piiForms = 0;
const flagCount = { inline: 0, fragment: 0, optional: 0 };

function inFrame(s: Scene, x: number, y: number, w: number, h: number): boolean {
  return x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= s.width && y + h <= s.height;
}

for (const s of scenes) {
  if (sceneIds.has(s.id)) err(`場景 id 重複 ${s.id}`);
  sceneIds.add(s.id);
  if (!s.layout.startsWith('z11_')) err(`${s.id}: 版型名稱沒有 z11_ 前綴`);
  if (!s.id.startsWith(`z11-${SEED}-`) || !s.id.endsWith(`-${s.layout}`)) err(`${s.id}: 場景 id 格式錯誤`);
  if (s.split !== 'holdout') err(`${s.id}: split 應為 holdout`);
  if (s.ctx.frameWidth !== s.width || s.ctx.frameHeight !== s.height) err(`${s.id}: ctx 尺寸不符`);
  layoutCount.set(s.layout, (layoutCount.get(s.layout) ?? 0) + 1);
  if (s.isPiiForm) piiForms++;
  if (s.boxes.length > maxBoxes) {
    maxBoxes = s.boxes.length;
    maxBoxesScene = s.id;
  }
  if (s.boxes.length > 600) err(`${s.id}: 方框數 ${s.boxes.length} > 600`);
  if (s.boxes.length === 0) err(`${s.id}: 沒有方框`);
  totalBoxes += s.boxes.length;

  const ids = new Set<string>();
  for (const b of s.boxes) {
    if (ids.has(b.id)) err(`${s.id}: 方框 id 重複 ${b.id}`);
    ids.add(b.id);
    if (!inFrame(s, b.rect.x, b.rect.y, b.rect.w, b.rect.h)) err(`${s.id}: 方框超出畫面 ${b.id} ${JSON.stringify(b.rect)} "${b.text}"`);
    if (!b.text.trim()) err(`${s.id}: 空白方框 ${b.id}`);
    const t = s.truth[b.id];
    if (!t) {
      err(`${s.id}: 方框沒有真值 ${b.id}`);
      continue;
    }
    if (!ALL_KINDS.has(t.kind)) err(`${s.id}: 未知 kind ${t.kind}`);
    if (t.sensitive !== SENSITIVE_KINDS.has(t.kind)) err(`${s.id}: sensitive 與 kind 不符 ${b.id} ${t.kind}`);
    if (t.inline && !SENSITIVE_KINDS.has(t.kind)) err(`${s.id}: inline 用在非敏感 kind ${b.id} ${t.kind}`);
    // optional 只用在指引允許之處：notification_meta、無法判斷的 balance_unlabeled、組織信箱、看不到值字元的片段
    if (t.optional && !(t.kind === 'notification_meta' || t.kind === 'balance_unlabeled' || t.kind === 'email' || t.fragment)) {
      err(`${s.id}: optional 用在不允許的地方 ${b.id} ${t.kind} "${b.text}"`);
    }
    if (t.kind === 'notification_meta' && !t.optional) err(`${s.id}: notification_meta 應為 optional（v3.2 第 8 條）${b.id}`);
    if (t.kind === 'input_value' && !s.isPiiForm) err(`${s.id}: input_value 出現在非個資填寫頁 ${b.id}`);
    kindCount.set(t.kind, (kindCount.get(t.kind) ?? 0) + 1);
    if (t.inline) flagCount.inline++;
    if (t.fragment) flagCount.fragment++;
    if (t.optional) flagCount.optional++;
    // email 網域
    for (const m of b.text.matchAll(/@([A-Za-z0-9.\-]*)/g)) {
      const dom = (m[1] ?? '').replace(/\.$/, '');
      const ok = ALLOWED_DOMAINS.includes(dom) || (t.fragment === true && ALLOWED_DOMAINS.some((d) => d.startsWith(dom)));
      if (!ok) err(`${s.id}: email 網域不允許 "${b.text}"`);
    }
  }
  for (const id of Object.keys(s.truth)) if (!ids.has(id)) err(`${s.id}: 孤兒真值 ${id}`);
  // 重疊
  const bs = s.boxes;
  for (let i = 0; i < bs.length; i++) {
    const a = (bs[i] as (typeof bs)[number]).rect;
    for (let j = i + 1; j < bs.length; j++) {
      const b = (bs[j] as (typeof bs)[number]).rect;
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) {
        err(`${s.id}: 方框重疊 ${(bs[i] as (typeof bs)[number]).id} / ${(bs[j] as (typeof bs)[number]).id}`);
      }
    }
  }
  for (const ic of s.icons) if (!inFrame(s, ic.x, ic.y, ic.w, ic.h)) err(`${s.id}: 圖示超出畫面 ${JSON.stringify(ic)}`);
}

for (const name of Z11_LAYOUT_NAMES) if (!layoutCount.has(name)) err(`版型 ${name} 在 300 個場景中沒有出現`);

console.log(`train-z11 自我檢查：seed ${SEED} × ${COUNT}`);
console.log(`版型數 ${Z11_LAYOUT_NAMES.length}，方框總數 ${totalBoxes}，個資填寫頁 ${piiForms}，最大方框數 ${maxBoxes}（${maxBoxesScene}）`);
console.log('\n各 kind 方框數：');
for (const [k, n] of [...kindCount.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${k.padEnd(18)} ${String(n).padStart(6)}${SENSITIVE_KINDS.has(k as TruthKind) ? '  (sensitive)' : ''}`);
}
console.log(`\n旗標：inline ${flagCount.inline}，fragment ${flagCount.fragment}，optional ${flagCount.optional}`);
console.log('\n各版型場景數：');
for (const [k, n] of [...layoutCount.entries()].sort()) console.log(`  ${k.padEnd(30)} ${n}`);

if (errors.length) {
  console.error(`\n錯誤 ${errors.length} 項：`);
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}
console.log('\nOK：所有檢查通過');
