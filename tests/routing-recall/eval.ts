/**
 * 召回率評測（architecture-v0.2 §11.2）。
 *
 * 用法：npx -y tsx tests/routing-recall/eval.ts [--all | dataset.json ...] [--strict] [--misses N]
 *   不給檔案或給 --all：評測 dev、holdout、holdout-b 三份；檔案不存在時自動以固定 seed 產生。
 *
 * 指標：
 *  - 敏感實例召回率：被遮的敏感方框數 / 敏感方框總數，逐類報告（無標籤餘額、通知另列）。
 *    評測單位是 OCR 方框：只要政策輸出該方框的 Candidate，planMasks 就會覆蓋整個方框（幾何由核心模組負責，另行驗收）。
 *  - 場景零外露率：場景內所有敏感方框都遮住的比例；以場景為獨立單位，附單側 95% Clopper–Pearson 下界。
 *  - 一般金額保留率：未被遮的 other_amount / 全部 other_amount（目標 100%）。
 *  - App 圖示保留率：圖示沒有和任何遮罩（planMasks 產生，含 1pt 外擴）重疊的比例。
 *  - 誤遮率：被遮的非敏感方框 / 非敏感方框（optional 方框不計），另報面積比例。
 *  - 個資填寫頁判斷的正確率。
 *
 * 注意：這是合成資料上的結果，不代表正式驗收（§11.1 要求獨立標註、凍結 holdout 與真實版型）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { explain } from '../../packages/privacy-core/src/policy/index.js';
import { planMasks } from '../../packages/privacy-core/src/geometry/index.js';
import type { Candidate } from '../../packages/privacy-core/src/types.js';
import type { Dataset, Rect, Scene, TruthKind } from '../../datasets/synthetic/src/schema.js';

const SENSITIVE_ORDER: TruthKind[] = [
  'id_number', 'phone', 'email', 'account', 'card', 'password', 'pii_value', 'input_value',
  'balance_labeled', 'balance_unlabeled', 'notification_text',
];
const TARGET_RECALL = 0.99;

type Counter = { n: number; hit: number };
const inc = (m: Map<string, Counter>, k: string, hit: boolean): void => {
  const c = m.get(k) ?? { n: 0, hit: 0 };
  c.n++;
  if (hit) c.hit++;
  m.set(k, c);
};

// ---------- 統計 ----------
function logBinomPmf(n: number, k: number, p: number): number {
  let lc = 0;
  for (let i = 1; i <= k; i++) lc += Math.log(n - k + i) - Math.log(i);
  return lc + k * Math.log(p) + (n - k) * Math.log(1 - p);
}
/** P(X >= k | n, p) */
function upperTail(n: number, k: number, p: number): number {
  let s = 0;
  for (let i = k; i <= n; i++) s += Math.exp(logBinomPmf(n, i, p));
  return s;
}
/** 單側 95% Clopper–Pearson 下界 */
function cpLower(n: number, k: number, alpha = 0.05): number {
  if (n === 0 || k === 0) return 0;
  let lo = 0;
  let hi = 1;
  for (let it = 0; it < 60; it++) {
    const mid = (lo + hi) / 2;
    if (upperTail(n, k, mid) < alpha) lo = mid;
    else hi = mid;
  }
  return lo;
}

const pct = (c: Counter): string => (c.n === 0 ? '—' : `${((100 * c.hit) / c.n).toFixed(2)}%`);
const area = (r: Rect): number => r.w * r.h;
const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// ---------- 主程式 ----------
const args = process.argv.slice(2);
const strict = args.includes('--strict');
const missIdx = args.indexOf('--misses');
const maxMisses = missIdx >= 0 ? Number(args[missIdx + 1]) : 15;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'datasets', 'synthetic', 'out');
/** 已知資料集：檔案不存在時以固定 seed 在記憶體中重新產生（結果與 CLI 完全相同）。 */
const KNOWN: Record<string, () => Promise<Dataset>> = {
  'dev.json': async () => {
    const { generateDev } = await import('../../datasets/synthetic/src/dev/generate.js');
    return { schemaVersion: 1, generator: 'datasets/synthetic/src/dev/generate.ts', split: 'dev', seed: 20261213, createdNote: '', scenes: generateDev(20261213, 1600) };
  },
  'holdout.json': async () => {
    const { generateHoldout } = await import('../../datasets/synthetic/src/holdout/generate.js');
    return { schemaVersion: 1, generator: 'datasets/synthetic/src/holdout/generate.ts', split: 'holdout', seed: 20261213, createdNote: '', scenes: generateHoldout(20261213, 600) };
  },
  'holdout-b.json': async () => {
    const { generateHoldoutB } = await import('../../datasets/synthetic/src/holdout-b/generate.js');
    return { schemaVersion: 1, generator: 'datasets/synthetic/src/holdout-b/generate.ts', split: 'holdout', seed: 777001, createdNote: '', scenes: generateHoldoutB(777001, 600) };
  },
};

let files = args.filter((a, i) => !a.startsWith('--') && (missIdx < 0 || i !== missIdx + 1));
// --all／不給檔案：只評測 dev。holdout-A／B 已退役（PM 決定，2026-12-14：不再重新評分），要明確加 --rescore-retired
if (args.includes('--all') || files.length === 0) files = [join(OUT, 'dev.json')];
const RETIRED = ['holdout.json', 'holdout-b.json'];
for (const f of files) {
  if (RETIRED.includes(basename(f)) && !args.includes('--rescore-retired')) {
    console.error(`${basename(f)} 已退役（不再重新評分、不得依它調參）。確定要跑時加 --rescore-retired，並在報告中註明。`);
    process.exit(2);
  }
}

/** 凍結的資料集：語意模型完成前不得評測（PM 指示，2026-12-14）。解凍須明確加 --unfreeze。 */
const FROZEN = ['holdout-c.json'];
for (const f of files) {
  if (FROZEN.includes(basename(f)) && !args.includes('--unfreeze')) {
    console.error(`${basename(f)} 已凍結（語意模型完成前不得評測）。確定要解凍時加 --unfreeze，並在報告中註明。`);
    process.exit(2);
  }
}

async function loadDataset(file: string): Promise<Dataset> {
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as Dataset;
  const gen = KNOWN[basename(file)];
  if (!gen) {
    console.error(`找不到資料集 ${file}。已知資料集（會自動產生）：${Object.keys(KNOWN).join(', ')}`);
    process.exit(2);
  }
  console.error(`[eval] ${file} 不存在，以固定 seed 重新產生…`);
  const ds = await gen();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(ds));
  return ds;
}

let failed = false;
const outDir = join(dirname(fileURLToPath(import.meta.url)), 'out');
mkdirSync(outDir, { recursive: true });

for (const file of files) {
  const ds = await loadDataset(file);
  const recall = new Map<string, Counter>();
  const sceneLeak = new Map<string, Counter>(); // 逐類場景零外露
  const keepByKind = new Map<string, Counter>(); // hit = 被誤遮
  const unlabeledHow = new Map<string, number>();
  const otherAmountMaskedHow = new Map<string, number>();
  const layoutRecall = new Map<string, Counter>();
  const formAcc: Counter = { n: 0, hit: 0 };
  const icons: Counter = { n: 0, hit: 0 };
  const allScenes: Counter = { n: 0, hit: 0 };
  let keepArea = 0;
  let keepMaskedArea = 0;
  let unresolved = 0;
  let maskedTotal = 0;
  let planErrors = 0;
  const misses: string[] = [];
  const overMasks: string[] = [];

  for (const s of ds.scenes as Scene[]) {
    const { decisions, page } = explain(s.boxes, s.ctx);
    const dec = new Map(decisions.map((d) => [d.boxId, d]));
    const cands: Candidate[] = decisions
      .filter((d) => d.action === 'mask' && d.category)
      .map((d) => ({ boxId: d.boxId, category: d.category!, reason: d.reason, confidence: d.confidence, ...(d.span ? { span: d.span } : {}) }));
    maskedTotal += cands.length;
    unresolved += cands.filter((c) => c.reason.startsWith('UNKNOWN_')).length;

    // 圖示保留：用核心的 planMasks 產生實際遮罩（含外擴）
    let masks: Rect[] = [];
    try {
      masks = planMasks(s.boxes, cands, 1, { width: s.width, height: s.height }).map((m) => m.rect);
    } catch {
      planErrors++;
    }
    for (const ic of s.icons) {
      icons.n++;
      if (!masks.some((m) => overlaps(m, ic))) icons.hit++;
    }

    formAcc.n++;
    if (page.isPiiForm === s.isPiiForm) formAcc.hit++;

    const sceneKinds = new Map<string, boolean>();
    let sceneAllOk = true;
    let sceneHasSensitive = false;
    for (const b of s.boxes) {
      const t = s.truth[b.id];
      if (!t) continue;
      const d = dec.get(b.id);
      const masked = d?.action === 'mask';
      if (t.sensitive) {
        sceneHasSensitive = true;
        inc(recall, t.kind, masked);
        inc(recall, '__total__', masked);
        inc(layoutRecall, s.layout, masked);
        sceneKinds.set(t.kind, (sceneKinds.get(t.kind) ?? true) && masked);
        if (!masked) {
          sceneAllOk = false;
          if (misses.length < maxMisses) misses.push(`  - [${s.id} ${s.layout}] ${t.kind}: 「${b.text}」 → ${d?.reason ?? 'n/a'}`);
        }
        if (t.kind === 'balance_unlabeled' && masked) unlabeledHow.set(d!.reason, (unlabeledHow.get(d!.reason) ?? 0) + 1);
      } else if (!t.optional) {
        inc(keepByKind, t.kind, masked);
        inc(keepByKind, '__total__', masked);
        keepArea += area(b.rect);
        if (masked) {
          keepMaskedArea += area(b.rect);
          if (t.kind === 'other_amount') otherAmountMaskedHow.set(d!.reason, (otherAmountMaskedHow.get(d!.reason) ?? 0) + 1);
          if (overMasks.length < maxMisses) overMasks.push(`  - [${s.id} ${s.layout}] ${t.kind}: 「${b.text}」 → ${d?.reason}`);
        }
      }
    }
    for (const [k, ok] of sceneKinds) inc(sceneLeak, k, ok);
    if (sceneHasSensitive) {
      allScenes.n++;
      if (sceneAllOk) allScenes.hit++;
    }
  }

  // ---------- 報告 ----------
  const L: string[] = [];
  const name = basename(file);
  L.push(`# 召回率評測：${name}（split=${ds.split}，${ds.scenes.length} 個場景）`);
  L.push('');
  L.push('> 只是合成資料上的結果，不代表正式驗收。評測單位是 OCR 方框；遮罩幾何由 planMasks 負責。');
  L.push('');
  L.push('## 敏感實例召回率（逐類）');
  L.push('');
  L.push('| 類別 | 實例數 | 已遮 | 召回率 | 場景數 | 場景零外露 | 場景下界(95%) | ≥99%? |');
  L.push('|---|---:|---:|---:|---:|---:|---:|:-:|');
  for (const k of [...SENSITIVE_ORDER, '__total__']) {
    const c = recall.get(k);
    if (!c) continue;
    const sc = sceneLeak.get(k) ?? (k === '__total__' ? allScenes : { n: 0, hit: 0 });
    const ok = c.hit / c.n >= TARGET_RECALL;
    if (!ok) failed = true;
    const label = k === '__total__' ? '**總體**' : k === 'balance_unlabeled' ? 'balance_unlabeled（無標籤餘額，另列）' : k === 'notification_text' ? 'notification_text（通知，另列）' : k;
    L.push(`| ${label} | ${c.n} | ${c.hit} | ${pct(c)} | ${sc.n} | ${pct(sc)} | ${(100 * cpLower(sc.n, sc.hit)).toFixed(2)}% | ${ok ? '✅' : '❌'} |`);
  }
  L.push('');
  const oa = keepByKind.get('other_amount') ?? { n: 0, hit: 0 };
  const oaRet: Counter = { n: oa.n, hit: oa.n - oa.hit };
  if (oa.hit > 0) failed = true;
  L.push('## 保留指標');
  L.push('');
  L.push(`- 一般金額（other_amount）保留率：**${pct(oaRet)}**（${oaRet.hit}/${oaRet.n}，目標 100%）${oa.hit > 0 ? ' ❌' : ' ✅'}`);
  if (otherAmountMaskedHow.size) L.push(`  - 被誤遮原因：${[...otherAmountMaskedHow].map(([k, v]) => `${k}×${v}`).join('、')}`);
  L.push(`- App 圖示保留率：**${pct(icons)}**（${icons.hit}/${icons.n}）${icons.hit < icons.n ? ' ❌' : ' ✅'}`);
  if (icons.hit < icons.n) failed = true;
  const km = keepByKind.get('__total__') ?? { n: 0, hit: 0 };
  L.push(`- 誤遮率（非敏感方框被遮，optional 不計）：**${pct(km)}**（${km.hit}/${km.n}）；面積比例 ${((100 * keepMaskedArea) / Math.max(1, keepArea)).toFixed(2)}%`);
  for (const [k, c] of keepByKind) if (k !== '__total__' && k !== 'other_amount') L.push(`  - ${k}: ${pct(c)}（${c.hit}/${c.n}）`);
  L.push(`- 個資填寫頁判斷正確率：${pct(formAcc)}（${formAcc.hit}/${formAcc.n}）`);
  L.push(`- 遮罩中「語意未定、預設遮蔽」（UNKNOWN_*）的比例：${((100 * unresolved) / Math.max(1, maskedTotal)).toFixed(2)}%（${unresolved}/${maskedTotal}）；依 §6 須在期限內消歧，否則拒絕放行`);
  if (planErrors) L.push(`- planMasks 錯誤：${planErrors} 個場景`);
  L.push('');
  L.push('## 無標籤餘額：判定途徑');
  L.push('');
  const ul = recall.get('balance_unlabeled');
  L.push(`召回 ${ul ? pct(ul) : '—'}；被遮的途徑：${[...unlabeledHow].map(([k, v]) => `${k}×${v}`).join('、') || '—'}`);
  L.push('（UNKNOWN_AMOUNT_DEFAULT_MASK 表示是靠「不明就遮」，而不是語意判斷成功。）');
  L.push('');
  L.push('## 依版型的總召回');
  L.push('');
  for (const [k, c] of [...layoutRecall].sort()) L.push(`- ${k}: ${pct(c)}（${c.hit}/${c.n}）`);
  L.push('');
  L.push(`## 漏遮範例（最多 ${maxMisses} 筆，全為合成資料）`);
  L.push('');
  L.push(misses.length ? misses.join('\n') : '  （無）');
  L.push('');
  L.push(`## 誤遮範例（最多 ${maxMisses} 筆）`);
  L.push('');
  L.push(overMasks.length ? overMasks.join('\n') : '  （無）');

  const report = L.join('\n');
  console.log(report + '\n');
  const outBase = join(outDir, name.replace(/\.json$/, ''));
  writeFileSync(`${outBase}.report.md`, report + '\n');
  writeFileSync(
    `${outBase}.metrics.json`,
    JSON.stringify(
      {
        dataset: name,
        split: ds.split,
        scenes: ds.scenes.length,
        recall: Object.fromEntries(recall),
        sceneZeroLeak: Object.fromEntries(sceneLeak),
        otherAmountRetention: oaRet,
        iconRetention: icons,
        overMask: Object.fromEntries(keepByKind),
        overMaskAreaRatio: keepMaskedArea / Math.max(1, keepArea),
        piiFormAccuracy: formAcc,
        unresolvedMaskShare: unresolved / Math.max(1, maskedTotal),
      },
      null,
      2,
    ),
  );
}

if (strict && failed) process.exit(1);
