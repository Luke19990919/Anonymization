/**
 * z6 自我檢查：產生 seed 1 × 300 個場景並驗證結構與標註一致性。不寫任何檔案。
 *
 *   node_modules/.bin/tsx datasets/synthetic/src/train-z6/cli.ts [seed] [count]
 *
 * 任何錯誤 → exit 1。
 */
import type { Rect, Scene, TruthKind } from '../schema.js';
import { SENSITIVE_KINDS } from '../fake.js';
import { generateTrainZ6 } from './generate.js';

const seed = Number(process.argv[2] ?? 1);
const count = Number(process.argv[3] ?? 300);
const MAX_BOXES = 600;
const ALLOWED_DOMAINS = ['example.com', 'example.org', 'example.net'];
const ALL_KINDS: TruthKind[] = [
  'id_number', 'phone', 'email', 'account', 'card', 'password', 'pii_value', 'input_value',
  'balance_labeled', 'balance_unlabeled', 'notification_text', 'other_amount', 'notification_meta',
  'label', 'placeholder', 'text',
];
/** optional 只允許出現在：通知 meta、拿不準的無標籤餘額、組織角色信箱，以及片段。 */
const OPTIONAL_OK = new Set<TruthKind>(['notification_meta', 'balance_unlabeled', 'email']);
const PLAIN = new Set<TruthKind>(['label', 'text', 'placeholder', 'notification_meta']);

const errors: string[] = [];
function err(msg: string): void {
  if (errors.length < 200) errors.push(msg);
  else if (errors.length === 200) errors.push('…（錯誤過多，略）');
}

function inside(r: Rect, w: number, h: number): boolean {
  return r.x >= 0 && r.y >= 0 && r.w > 0 && r.h > 0 && r.x + r.w <= w && r.y + r.h <= h;
}
function overlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function checkScene(s: Scene, seen: Set<string>): void {
  const tag = s.id;
  if (!/^z6-\d+-\d+-z6_[a-z0-9_]+$/.test(s.id)) err(`${tag}: 場景 id 格式不符`);
  if (!s.layout.startsWith('z6_')) err(`${tag}: layout 沒有 z6_ 前綴`);
  if (!s.id.endsWith(`-${s.layout}`)) err(`${tag}: id 與 layout 不一致`);
  if (s.split !== 'holdout') err(`${tag}: split 應為 holdout`);
  if (s.ctx.frameWidth !== s.width || s.ctx.frameHeight !== s.height) err(`${tag}: ctx 尺寸與場景不符`);
  if (s.boxes.length === 0) err(`${tag}: 沒有任何框`);
  if (s.boxes.length > MAX_BOXES) err(`${tag}: 框數 ${s.boxes.length} > ${MAX_BOXES}`);

  const ids = new Set<string>();
  for (const b of s.boxes) {
    if (ids.has(b.id)) err(`${tag}: 框 id 重複 ${b.id}`);
    ids.add(b.id);
    if (seen.has(b.id)) err(`${tag}: 框 id 跨場景重複 ${b.id}`);
    seen.add(b.id);
    if (!b.text || !b.text.trim()) err(`${tag}: ${b.id} 文字為空`);
    if (!inside(b.rect, s.width, s.height)) err(`${tag}: ${b.id}「${b.text}」超出畫面 ${JSON.stringify(b.rect)}`);
    const t = s.truth[b.id];
    if (!t) {
      err(`${tag}: ${b.id} 沒有真值`);
      continue;
    }
    if (!ALL_KINDS.includes(t.kind)) err(`${tag}: ${b.id} 未知 kind ${t.kind}`);
    if (t.sensitive !== SENSITIVE_KINDS.has(t.kind)) err(`${tag}: ${b.id} sensitive 與 kind ${t.kind} 不符`);
    if (t.inline && !t.sensitive) err(`${tag}: ${b.id} inline 出現在非敏感 kind ${t.kind}`);
    if (t.fragment && PLAIN.has(t.kind)) err(`${tag}: ${b.id} fragment 出現在 ${t.kind}`);
    if (t.optional && !t.fragment && !OPTIONAL_OK.has(t.kind)) err(`${tag}: ${b.id} optional 不在允許範圍（${t.kind}）`);
    // email 網域
    const re = /[A-Za-z0-9._%+\-０-９]+@([A-Za-z0-9.\-]*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(b.text))) {
      const dom = (m[1] ?? '').toLowerCase().replace(/\.$/, '');
      const ok = ALLOWED_DOMAINS.includes(dom) || (t.fragment === true && ALLOWED_DOMAINS.some((d) => d.startsWith(dom)));
      if (!ok) err(`${tag}: ${b.id} email 網域不允許「${b.text}」`);
    }
  }
  for (const id of Object.keys(s.truth)) if (!ids.has(id)) err(`${tag}: 孤立真值 ${id}`);

  // 重疊：依 y 排序後掃描
  const bs = [...s.boxes].sort((a, b) => a.rect.y - b.rect.y);
  for (let i = 0; i < bs.length; i++) {
    const a = bs[i]!;
    for (let j = i + 1; j < bs.length; j++) {
      const b = bs[j]!;
      if (b.rect.y >= a.rect.y + a.rect.h) break;
      if (overlap(a.rect, b.rect)) err(`${tag}: 框重疊 ${a.id}「${a.text}」 × ${b.id}「${b.text}」`);
    }
  }
  for (const ic of s.icons) {
    if (!inside(ic, s.width, s.height)) err(`${tag}: 圖示超出畫面 ${JSON.stringify(ic)}`);
    for (const b of s.boxes) if (overlap(ic, b.rect)) err(`${tag}: 圖示與框重疊 ${b.id}「${b.text}」`);
  }
}

// ---------- 執行 ----------
const scenes = generateTrainZ6(seed, count);
if (scenes.length !== count) err(`場景數 ${scenes.length} ≠ ${count}`);
const sceneIds = new Set<string>();
const seenBoxes = new Set<string>();
for (const s of scenes) {
  if (sceneIds.has(s.id)) err(`場景 id 重複 ${s.id}`);
  sceneIds.add(s.id);
  checkScene(s, seenBoxes);
}

// 決定性：同一 (seed, count) 逐位元組相同
const again = JSON.stringify(generateTrainZ6(seed, count));
if (again !== JSON.stringify(scenes)) err('同一 (seed, count) 兩次輸出不同');
// 前綴：較小的 count 是較大 count 的前綴
const small = Math.max(1, Math.floor(count / 3));
const pre = generateTrainZ6(seed, small);
if (JSON.stringify(pre) !== JSON.stringify(scenes.slice(0, small))) err(`count=${small} 不是 count=${count} 的前綴`);
// 不同 seed 應該不同
if (JSON.stringify(generateTrainZ6(seed + 1, Math.min(count, 5))) === JSON.stringify(scenes.slice(0, 5))) err('不同 seed 產生相同輸出');

// ---------- 統計 ----------
const kindCount = new Map<string, number>();
const kindFrag = new Map<string, number>();
const kindInline = new Map<string, number>();
const kindOpt = new Map<string, number>();
const layoutCount = new Map<string, number>();
const layoutBoxes = new Map<string, number>();
let maxBoxes = 0;
let maxId = '';
let totalBoxes = 0;
let piiForms = 0;
for (const s of scenes) {
  layoutCount.set(s.layout, (layoutCount.get(s.layout) ?? 0) + 1);
  layoutBoxes.set(s.layout, Math.max(layoutBoxes.get(s.layout) ?? 0, s.boxes.length));
  if (s.boxes.length > maxBoxes) {
    maxBoxes = s.boxes.length;
    maxId = s.id;
  }
  totalBoxes += s.boxes.length;
  if (s.isPiiForm) piiForms++;
  for (const b of s.boxes) {
    const t = s.truth[b.id];
    if (!t) continue;
    kindCount.set(t.kind, (kindCount.get(t.kind) ?? 0) + 1);
    if (t.fragment) kindFrag.set(t.kind, (kindFrag.get(t.kind) ?? 0) + 1);
    if (t.inline) kindInline.set(t.kind, (kindInline.get(t.kind) ?? 0) + 1);
    if (t.optional) kindOpt.set(t.kind, (kindOpt.get(t.kind) ?? 0) + 1);
  }
}

console.log(`z6 self-check: seed=${seed} count=${count} scenes=${scenes.length} boxes=${totalBoxes} piiForms=${piiForms}`);
console.log(`max boxes per scene: ${maxBoxes} (${maxId})`);
console.log('\nkind                 sens   count  fragment  inline  optional');
for (const k of ALL_KINDS) {
  const c = kindCount.get(k) ?? 0;
  console.log(
    `${k.padEnd(20)} ${SENSITIVE_KINDS.has(k) ? 'yes' : ' no'}  ${String(c).padStart(6)}  ${String(kindFrag.get(k) ?? 0).padStart(8)}  ${String(kindInline.get(k) ?? 0).padStart(6)}  ${String(kindOpt.get(k) ?? 0).padStart(8)}`,
  );
}
console.log(`\nlayouts (${layoutCount.size}):`);
for (const [l, c] of [...layoutCount.entries()].sort()) console.log(`  ${l.padEnd(32)} ${String(c).padStart(4)}   max boxes ${layoutBoxes.get(l)}`);

if (errors.length) {
  console.error(`\n${errors.length} error(s):`);
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}
console.log('\nOK: all checks passed');
