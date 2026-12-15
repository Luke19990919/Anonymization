/**
 * z5 自我檢查：產生場景並驗證結構與標註一致性。不寫任何檔案。
 *
 * 執行（repo 根目錄）：node_modules/.bin/tsx datasets/synthetic/src/train-z5/cli.ts [seed=1] [count=300]
 * 有任何錯誤時 exit 1。
 */
import { SENSITIVE_KINDS } from '../fake.js';
import type { Rect, Scene, TruthKind } from '../schema.js';
import { Z5_LAYOUTS, generateTrainZ5, z5DroppedBoxes } from './generate.js';

type Proc = { argv: string[]; exit(code: number): never };
const proc = (globalThis as unknown as { process: Proc }).process;

const seed = Number(proc.argv[2] ?? 1);
const count = Number(proc.argv[3] ?? 300);
const MAX_BOXES = 600;
const EMAIL_OK = new Set(['example.com', 'example.org', 'example.net']);
/** 指引允許 optional 的類別：通知的 App 名稱與時間、組織角色信箱、無法判斷的無標籤餘額。 */
const OPTIONAL_OK = new Set<TruthKind>(['notification_meta', 'email', 'balance_unlabeled']);
const ALL_KINDS: TruthKind[] = [
  'id_number', 'phone', 'email', 'account', 'card', 'password', 'pii_value', 'input_value', 'balance_labeled', 'balance_unlabeled', 'notification_text',
  'other_amount', 'notification_meta', 'label', 'placeholder', 'text',
];

let errorCount = 0;
const errors: string[] = [];
function fail(msg: string): void {
  errorCount++;
  if (errors.length < 60) errors.push(msg);
}

const inside = (r: Rect, w: number, h: number): boolean => r.x >= 0 && r.y >= 0 && r.w > 0 && r.h > 0 && r.x + r.w <= w && r.y + r.h <= h;
const hit = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// ---------- 可重現性 ----------
const scenes: Scene[] = generateTrainZ5(seed, count);
const dropped = z5DroppedBoxes();
const json = JSON.stringify(scenes);
if (JSON.stringify(generateTrainZ5(seed, count)) !== json) fail('same (seed, count) produced different output');
const prefixN = Math.min(count, 61);
if (JSON.stringify(generateTrainZ5(seed, prefixN)) !== JSON.stringify(scenes.slice(0, prefixN))) fail(`count=${prefixN} is not a prefix of count=${count}`);
if (count > 0 && JSON.stringify(generateTrainZ5(seed + 1, Math.min(count, 5))) === JSON.stringify(scenes.slice(0, Math.min(count, 5)))) fail('different seeds produced identical output');
if (scenes.length !== count) fail(`expected ${count} scenes, got ${scenes.length}`);

// ---------- 逐場景檢查 ----------
const kindStats = new Map<TruthKind, { n: number; inline: number; fragment: number; optional: number }>();
for (const k of ALL_KINDS) kindStats.set(k, { n: 0, inline: 0, fragment: 0, optional: 0 });
const layoutStats = new Map<string, { scenes: number; boxes: number; maxBoxes: number; pii: boolean }>();
for (const l of Z5_LAYOUTS) layoutStats.set(l.name, { scenes: 0, boxes: 0, maxBoxes: 0, pii: l.pii });
const devStats = { phone: 0, tablet: 0, desktop: 0 };
const localeStats = new Map<string, number>();
const sceneIds = new Set<string>();
const allBoxIds = new Set<string>();
let totalBoxes = 0;
let sensitiveBoxes = 0;
let maxBoxes = 0;
let maxScene = '';
let emailBoxes = 0;

scenes.forEach((s, i) => {
  const where = s.id;
  if (s.id !== `z5-${seed}-${i}-${s.layout}`) fail(`${where}: id does not match z5-${seed}-${i}-<layout>`);
  if (!s.layout.startsWith('z5_')) fail(`${where}: layout must start with z5_`);
  if (!layoutStats.has(s.layout)) fail(`${where}: unknown layout ${s.layout}`);
  if (s.split !== 'holdout') fail(`${where}: split must be holdout`);
  if (s.ctx.frameWidth !== s.width || s.ctx.frameHeight !== s.height) fail(`${where}: ctx frame size differs from scene size`);
  if (sceneIds.has(s.id)) fail(`${where}: duplicate scene id`);
  sceneIds.add(s.id);
  if (s.boxes.length === 0) fail(`${where}: no boxes`);
  if (s.boxes.length > MAX_BOXES) fail(`${where}: ${s.boxes.length} boxes > ${MAX_BOXES}`);
  if (s.boxes.length > maxBoxes) {
    maxBoxes = s.boxes.length;
    maxScene = s.id;
  }
  totalBoxes += s.boxes.length;
  const ls = layoutStats.get(s.layout);
  if (ls) {
    ls.scenes++;
    ls.boxes += s.boxes.length;
    ls.maxBoxes = Math.max(ls.maxBoxes, s.boxes.length);
  }
  if (s.width <= 430) devStats.phone++;
  else if (s.width <= 1180) devStats.tablet++;
  else devStats.desktop++;
  const loc = s.ctx.locale ?? '(none)';
  localeStats.set(loc, (localeStats.get(loc) ?? 0) + 1);

  const ids = new Set<string>();
  let inputValues = 0;
  for (const b of s.boxes) {
    if (ids.has(b.id)) fail(`${where}: duplicate box id ${b.id}`);
    ids.add(b.id);
    if (allBoxIds.has(b.id)) fail(`${where}: box id ${b.id} reused across scenes`);
    allBoxIds.add(b.id);
    if (!b.text || !b.text.trim()) fail(`${where}/${b.id}: empty text`);
    if (!inside(b.rect, s.width, s.height)) fail(`${where}/${b.id}: rect outside frame ${JSON.stringify(b.rect)}`);
    if (!(b.confidence > 0 && b.confidence <= 1)) fail(`${where}/${b.id}: confidence ${b.confidence}`);
    const t = s.truth[b.id];
    if (!t) {
      fail(`${where}/${b.id}: no truth entry`);
      continue;
    }
    const st = kindStats.get(t.kind);
    if (!st) {
      fail(`${where}/${b.id}: unknown kind ${t.kind}`);
      continue;
    }
    st.n++;
    if (t.inline) st.inline++;
    if (t.fragment) st.fragment++;
    if (t.optional) st.optional++;
    if (t.sensitive) sensitiveBoxes++;
    if (t.sensitive !== SENSITIVE_KINDS.has(t.kind)) fail(`${where}/${b.id}: sensitive=${t.sensitive} but kind=${t.kind}`);
    if (t.inline && !SENSITIVE_KINDS.has(t.kind)) fail(`${where}/${b.id}: inline on non-sensitive kind ${t.kind}`);
    if (t.optional && !OPTIONAL_OK.has(t.kind)) fail(`${where}/${b.id}: optional not allowed on kind ${t.kind}`);
    if (t.kind === 'notification_meta' && !t.optional) fail(`${where}/${b.id}: notification_meta must be optional (guide v3.2 #8)`);
    if (t.kind === 'input_value') inputValues++;
    if (t.kind === 'email') {
      emailBoxes++;
      if (!t.fragment && !b.text.includes('@')) fail(`${where}/${b.id}: email box without @: ${b.text}`);
    }
    // email 網域只能是 example.com／.org／.net（任何框都檢查，不只 email 類）
    const re = /@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(b.text)) !== null) {
      const dom = (m[1] ?? '').toLowerCase();
      if (!EMAIL_OK.has(dom)) fail(`${where}/${b.id}: email domain not allowed: ${dom}`);
    }
  }
  for (const key of Object.keys(s.truth)) if (!ids.has(key)) fail(`${where}: orphan truth ${key}`);
  if (s.isPiiForm && inputValues === 0) fail(`${where}: isPiiForm but no input_value boxes`);
  if (!s.isPiiForm && inputValues > 0) fail(`${where}: input_value on a non-form page`);
  if (ls && ls.pii !== s.isPiiForm) fail(`${where}: isPiiForm differs from layout definition`);

  // 重疊：依 y 排序後只比較垂直範圍有交集的框
  const sorted = [...s.boxes].sort((p, q) => p.rect.y - q.rect.y);
  for (let a = 0; a < sorted.length; a++) {
    const A = sorted[a];
    if (!A) continue;
    for (let c = a + 1; c < sorted.length; c++) {
      const B = sorted[c];
      if (!B) continue;
      if (B.rect.y >= A.rect.y + A.rect.h) break;
      if (hit(A.rect, B.rect)) fail(`${where}: boxes overlap ${A.id} "${A.text}" / ${B.id} "${B.text}"`);
    }
  }
  for (const ic of s.icons) {
    if (!inside(ic, s.width, s.height)) fail(`${where}: icon outside frame ${JSON.stringify(ic)}`);
    for (const b of s.boxes) if (hit(ic, b.rect)) fail(`${where}: icon overlaps box ${b.id}`);
  }
});

// ---------- 報告 ----------
const pct = (a: number, b: number): string => (b ? ((a / b) * 100).toFixed(1) : '0.0') + '%';
const padR = (s: string, n: number): string => s + ' '.repeat(Math.max(0, n - s.length));
const padL = (s: string, n: number): string => ' '.repeat(Math.max(0, n - s.length)) + s;

console.log(`z5 self-check  seed=${seed} count=${count}`);
console.log(`scenes ${scenes.length}  boxes ${totalBoxes}  sensitive ${sensitiveBoxes} (${pct(sensitiveBoxes, totalBoxes)})  mean boxes/scene ${(totalBoxes / Math.max(1, scenes.length)).toFixed(1)}`);
console.log(`max boxes/scene ${maxBoxes} (${maxScene})  limit ${MAX_BOXES}`);
console.log(`devices  phone ${devStats.phone}  tablet ${devStats.tablet}  desktop ${devStats.desktop}`);
console.log(`locales  ${[...localeStats.entries()].map(([k, v]) => `${k} ${v}`).join('  ')}`);
console.log(`pii-form scenes ${scenes.filter((s) => s.isPiiForm).length}  email boxes ${emailBoxes}`);
console.log(`(info) boxes dropped by the layout guard before emission: ${dropped}`);
console.log('');
console.log(`${padR('kind', 20)}${padR('sens', 6)}${padL('boxes', 8)}${padL('inline', 8)}${padL('frag', 7)}${padL('opt', 6)}`);
for (const k of ALL_KINDS) {
  const st = kindStats.get(k);
  if (!st) continue;
  console.log(`${padR(k, 20)}${padR(SENSITIVE_KINDS.has(k) ? 'yes' : 'no', 6)}${padL(String(st.n), 8)}${padL(String(st.inline), 8)}${padL(String(st.fragment), 7)}${padL(String(st.optional), 6)}`);
}
console.log('');
console.log(`${padR('layout', 28)}${padL('scenes', 7)}${padL('avg', 7)}${padL('max', 6)}  form`);
for (const [name, st] of layoutStats) {
  console.log(`${padR(name, 28)}${padL(String(st.scenes), 7)}${padL(st.scenes ? (st.boxes / st.scenes).toFixed(0) : '-', 7)}${padL(String(st.maxBoxes), 6)}  ${st.pii ? 'yes' : ''}`);
}
console.log('');
if (errorCount) {
  console.log(`FAILED: ${errorCount} error(s)`);
  for (const e of errors) console.log('  - ' + e);
  if (errorCount > errors.length) console.log(`  ... and ${errorCount - errors.length} more`);
  proc.exit(1);
}
console.log('OK: all checks passed');
