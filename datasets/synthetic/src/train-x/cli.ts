/**
 * train-x 完整性檢查（像單元測試，不寫任何檔案）。
 *   node_modules/.bin/tsx datasets/synthetic/src/train-x/cli.ts
 * 產生 seed 1、400 個場景，檢查真值完整、方框 id 不重複、方框與圖示都在影格內、
 * sensitive 與 kind 一致、可重現；最後印出各 kind、各版型的數量。有錯誤時以非 0 結束。
 */
import { SENSITIVE_KINDS } from '../fake.js';
import type { Scene } from '../schema.js';
import { generateTrainX, TRAIN_X_LAYOUTS } from './generate.js';

declare const process: { exitCode?: number };

const SEED = 1;
const COUNT = 400;
const MIN_BOXES = 20;
const MAX_BOXES = 150;

const scenes: Scene[] = generateTrainX(SEED, COUNT);
const errors: string[] = [];
const err = (m: string): void => {
  errors.push(m);
};

if (scenes.length !== COUNT) err(`場景數 ${scenes.length} ≠ ${COUNT}`);

const allBoxIds = new Set<string>();
const sceneIds = new Set<string>();
const byKind = new Map<string, number>();
const byLayout = new Map<string, { scenes: number; boxes: number; sensitive: number }>();
let inline = 0;
let optional = 0;
let totalBoxes = 0;
let formScenes = 0;

scenes.forEach((s, i) => {
  if (s.id !== `tx-${i}`) err(`${s.id}: 場景 id 應為 tx-${i}`);
  if (sceneIds.has(s.id)) err(`${s.id}: 場景 id 重複`);
  sceneIds.add(s.id);
  if (s.split !== 'dev') err(`${s.id}: split 應為 dev`);
  if (s.ctx.frameWidth !== s.width || s.ctx.frameHeight !== s.height || s.ctx.locale !== 'zh-TW') err(`${s.id}: ctx 與影格不一致`);
  if (typeof s.isPiiForm !== 'boolean') err(`${s.id}: isPiiForm 不是 boolean`);
  if (!Array.isArray(s.icons)) err(`${s.id}: icons 不是陣列`);
  if (s.boxes.length < MIN_BOXES || s.boxes.length > MAX_BOXES) err(`${s.id} (${s.layout}): 方框數 ${s.boxes.length} 不在 ${MIN_BOXES}–${MAX_BOXES}`);
  if (s.isPiiForm) formScenes++;

  const local = new Set<string>();
  let sens = 0;
  for (const b of s.boxes) {
    if (!b.id) err(`${s.id}: 有方框沒有 id`);
    if (local.has(b.id)) err(`${s.id}: 方框 id 重複 ${b.id}`);
    local.add(b.id);
    if (allBoxIds.has(b.id)) err(`${s.id}: 方框 id 與其他場景重複 ${b.id}`);
    allBoxIds.add(b.id);
    if (!b.text || !b.text.trim()) err(`${s.id}/${b.id}: 空白文字`);
    const { x, y, w, h } = b.rect;
    if (!(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= s.width && y + h <= s.height)) err(`${s.id}/${b.id}: 方框超出影格 ${JSON.stringify(b.rect)} 「${b.text}」`);
    if (b.fontPx < 11) err(`${s.id}/${b.id}: 字級 ${b.fontPx} < 11`);
    if (!(b.confidence > 0 && b.confidence <= 1)) err(`${s.id}/${b.id}: confidence ${b.confidence}`);
    const t = s.truth[b.id];
    if (!t) {
      err(`${s.id}/${b.id}: 沒有真值`);
      continue;
    }
    if (t.sensitive !== SENSITIVE_KINDS.has(t.kind)) err(`${s.id}/${b.id}: sensitive 與 kind ${t.kind} 不一致`);
    if (t.optional && t.sensitive && t.kind !== 'balance_unlabeled') err(`${s.id}/${b.id}: optional 只用於 keep 或 balance_unlabeled`);
    if (t.sensitive) sens++;
    byKind.set(t.kind, (byKind.get(t.kind) ?? 0) + 1);
    if (t.inline) inline++;
    if (t.optional) optional++;
  }
  for (const id of Object.keys(s.truth)) if (!local.has(id)) err(`${s.id}: 真值 ${id} 沒有對應方框`);
  for (const ic of s.icons) {
    if (!(ic.x >= 0 && ic.y >= 0 && ic.x + ic.w <= s.width && ic.y + ic.h <= s.height)) err(`${s.id}: 圖示超出影格 ${JSON.stringify(ic)}`);
  }
  // 個資填寫頁：label/placeholder/text 以外不應有 keep 的輸入值類型 notification 除外，這裡只做寬鬆檢查
  totalBoxes += s.boxes.length;
  const L = byLayout.get(s.layout) ?? { scenes: 0, boxes: 0, sensitive: 0 };
  L.scenes++;
  L.boxes += s.boxes.length;
  L.sensitive += sens;
  byLayout.set(s.layout, L);
});

for (const name of TRAIN_X_LAYOUTS) if (!byLayout.has(name)) err(`版型 ${name} 沒有任何場景`);

// 可重現：同一 seed 兩次結果相同；不同 seed 不同
const again = JSON.stringify(generateTrainX(SEED, COUNT));
if (again !== JSON.stringify(scenes)) err('同一 seed 產生結果不一致（不可重現）');
if (JSON.stringify(generateTrainX(SEED + 1, 5)) === JSON.stringify(scenes.slice(0, 5))) err('不同 seed 產生相同結果');

const pad = (s: string, n: number): string => s + ' '.repeat(Math.max(0, n - s.length));
console.log(`train-x seed=${SEED} count=${scenes.length} boxes=${totalBoxes} (avg ${(totalBoxes / scenes.length).toFixed(1)}) forms=${formScenes} inline=${inline} optional=${optional}`);
console.log('\n各 kind 數量：');
for (const [k, n] of [...byKind.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${pad(k, 20)} ${pad(String(n), 6)} ${SENSITIVE_KINDS.has(k as never) ? 'sensitive' : 'keep'}`);
console.log('\n各版型數量：');
for (const [k, v] of [...byLayout.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  console.log(`  ${pad(k, 26)} scenes=${pad(String(v.scenes), 4)} boxes/scene=${pad((v.boxes / v.scenes).toFixed(1), 6)} sensitive=${(v.sensitive / v.boxes * 100).toFixed(0)}%`);
}

if (errors.length) {
  console.log(`\n錯誤 ${errors.length} 筆（最多列 40 筆）：`);
  for (const e of errors.slice(0, 40)) console.log('  ' + e);
  process.exitCode = 1;
} else {
  console.log('\nOK：所有檢查通過');
}
