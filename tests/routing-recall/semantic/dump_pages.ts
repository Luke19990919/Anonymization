/**
 * 語意模型第二輪（ADR-013 §10）：把多個生成器的場景匯出成「整頁」JSONL，一行一頁，供整頁模型訓練與評估。
 *
 * 來源（--source）：
 *   dev  ：src/dev（AI 科學家，政策作者）——只當「評估」用：dev.json（seed 20261213）。訓練時預設排除。
 *   a    ：src/holdout（標註者 A）——holdout-A 已失效（ADR-009）；這裡只用它的生成器以「新 seed」產生訓練資料，
 *          不是重新評分 holdout-A。
 *   b    ：src/holdout-b（標註者 B）——同上。
 *   x, y ：src/train-x、src/train-y（第二輪新增的獨立撰寫者，只看過標註指引、schema、fake）。
 *   z1, z2, z3：src/train-z1／z2／z3（第三輪新增的獨立撰寫者：通訊與通知／填寫中的表單／自由版面；隔離條件同上）。
 *   z4   ：src/train-z4（第四輪的盲測撰寫者：HR／後台管理）。第五輪起不再是盲測（ADR-014 §9）：訓練 seed 7801，
 *          規則調校 7811、驗證 7821；eval 6801 保留為參考集（看過失敗分析，不能用來結案）。
 *   z5   ：src/train-z5（第五輪的盲測撰寫者：物流營運後台）。第六輪起進訓練（ADR-014 §11）：訓練 seed 7901，
 *          規則調校 7911、驗證 7921；eval 6901 保留為參考集（看過失敗分析，不能用來結案）。
 *   z6, z7：src/train-z6／z7（第六輪的盲測撰寫者：校務行政／社區物業與旅宿）。第七輪起進訓練（ADR-014 §12）：
 *          訓練 8611／8711，規則調校 8621／8721，驗證 8631／8731，修正驗證用的 eval 8641／8741（**不是盲測**）。
 *          第六輪盲測用的 eval 8601／8701 保留為紀錄，可以重新匯出，但不得用於訓練或調規則。
 *   z8, z9, z10：src/train-z8／z9／z10（第六輪新增的訓練撰寫者：醫療院所後台／保險與銀行內部作業／電信與 IT 服務台）。
 *          訓練 8801／8901／9001，規則調校 8811／8911／9011，驗證 8821／8921／9021，參考評估 8831／8931／9031。
 *          （三位都被 API 安全機制中止，沒有生成器。）
 *   z11, z12：src/train-z11／z12（第七輪的盲測撰寫者：健身房與課程預約／汽車維修與租車）。第八輪起進訓練（ADR-014 §15）：
 *          訓練 9111／9211，規則調校 9121／9221，驗證 9131／9231，eval 9141／9241（**不是盲測**）。
 *          第七輪盲測用的 eval 9101／9201 保留為紀錄，可以重新匯出，但不得用於訓練或調規則。
 *   z13, z14, z15：src/train-z13／z14／z15（第八輪的盲測撰寫者）。**只用來評估**：只接受 eval seed
 *          （z13 9301、z14 9401、z15 9501），其他 seed 一律拒絕。
 * --augment [比例]：資料擴充（src/augment/inject.ts），只允許用在訓練 seed；統計寫到 <out>.augment.json。
 * --augment-profile r4|r5|r6|r7|r8：擴充的內容組合（預設 r4，可重現第四輪；第五輪用 r5；第六輪用 r6，§M.5；第七輪用 r7，§N；
 *   第八輪用 r8，§O：內容同 r7，另外把模型看到的框（x、y、w、h）依 inject.ts 的 expandGeometry 外擴，模擬網頁 det 框；
 *   rule、reason 照舊用原本的框和字級判定，f 照舊是字級）。
 * holdout-C 的生成器永遠不讀（凍結，語意模型完成後才在 holdout-C 上驗收一次）。
 *
 * 用法：
 *   pnpm exec tsx tests/routing-recall/semantic/dump_pages.ts <out.jsonl> --source a --seed 5101 --count 3000
 *   pnpm exec tsx tests/routing-recall/semantic/dump_pages.ts <out.jsonl> --file datasets/synthetic/out/dev.json
 * 每頁：{ source, scene, layout, W, H, boxes: [{ id, t, x, y, w, h, f, rule, reason, y_, opt, kind }] }
 *   rule = 規則判遮（1/0），reason = 規則理由代碼（判保留時為 keep 理由），y_ = 真值 sensitive（1/0），opt = optional。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { explain } from '../../../packages/privacy-core/src/policy/index.js';
import type { PageContext, TextBox } from '../../../packages/privacy-core/src/types.js';
import type { Scene } from '../../../datasets/synthetic/src/schema.js';

const args = process.argv.slice(2);
const out = args[0]!;
const arg = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };

// 盲測撰寫者：只能匯出 eval seed（模型數字鎖定前只看彙總）。第八輪：z13–z15（z11、z12 第八輪起進訓練）
const BLIND_EVAL_SEEDS: Record<string, number> = { z13: 9301, z14: 9401, z15: 9501 };
// 第七輪的盲測 eval：保留為紀錄，可以重新匯出，但不得用於訓練或調規則（dump 不擋，由使用的腳本負責；這裡只在 --augment 時擋）
const RETIRED_BLIND_SEEDS: Record<string, number> = { z11: 9101, z12: 9201 };

const FORBIDDEN_SEEDS: Record<string, number[]> = {
  dev: [20261213], // dev.json 本身：評估集，不得拿來訓練
  a: [20261213], // holdout-A 原 seed
  b: [777001], // holdout-B 原 seed
};

async function load(): Promise<{ source: string; scenes: Scene[] }> {
  const file = arg('--file');
  if (file) {
    if (/holdout/.test(file)) throw new Error('dump_pages 不讀 holdout 檔（A/B 已失效、C 凍結）');
    return { source: arg('--source') ?? 'dev', scenes: JSON.parse(readFileSync(file, 'utf8')).scenes as Scene[] };
  }
  const source = arg('--source')!;
  const seed = Number(arg('--seed'));
  const count = Number(arg('--count'));
  if (!Number.isFinite(seed) || !Number.isFinite(count)) throw new Error('需要 --seed 與 --count');
  if (FORBIDDEN_SEEDS[source]?.includes(seed)) throw new Error(`${source} 的 seed ${seed} 是評估／holdout 用的 seed，不得用於訓練`);
  if (BLIND_EVAL_SEEDS[source] !== undefined && seed !== BLIND_EVAL_SEEDS[source]) throw new Error(`${source} 是盲測撰寫者，只能用 eval seed ${BLIND_EVAL_SEEDS[source]}，收到 ${seed}`);
  switch (source) {
    case 'dev': return { source, scenes: (await import('../../../datasets/synthetic/src/dev/generate.js')).generateDev(seed, count) };
    case 'a': return { source, scenes: (await import('../../../datasets/synthetic/src/holdout/generate.js')).generateHoldout(seed, count) };
    case 'b': return { source, scenes: (await import('../../../datasets/synthetic/src/holdout-b/generate.js')).generateHoldoutB(seed, count) };
    // @ts-ignore 第二輪新增的生成器（獨立撰寫者），檔案可能尚未存在
    case 'x': return { source, scenes: (await import('../../../datasets/synthetic/src/train-x/generate.js')).generateTrainX(seed, count) };
    // @ts-ignore 同上
    case 'y': return { source, scenes: (await import('../../../datasets/synthetic/src/train-y/generate.js')).generateTrainY(seed, count) };
    // @ts-ignore 第三輪新增的生成器（獨立撰寫者），檔案可能尚未存在
    case 'z1': return { source, scenes: (await import('../../../datasets/synthetic/src/train-z1/generate.js')).generateTrainZ1(seed, count) };
    // @ts-ignore 同上
    case 'z2': return { source, scenes: (await import('../../../datasets/synthetic/src/train-z2/generate.js')).generateTrainZ2(seed, count) };
    // @ts-ignore 同上
    case 'z3': return { source, scenes: (await import('../../../datasets/synthetic/src/train-z3/generate.js')).generateTrainZ3(seed, count) };
    // @ts-ignore 第四輪盲測撰寫者，檔案可能尚未存在
    case 'z4': return { source, scenes: (await import('../../../datasets/synthetic/src/train-z4/generate.js')).generateTrainZ4(seed, count) };
    // @ts-ignore 第五輪盲測撰寫者，檔案可能尚未存在
    case 'z5': return { source, scenes: (await import('../../../datasets/synthetic/src/train-z5/generate.js')).generateTrainZ5(seed, count) };
    // @ts-ignore 第六輪盲測撰寫者，檔案可能尚未存在
    case 'z6': return { source, scenes: (await import('../../../datasets/synthetic/src/train-z6/generate.js')).generateTrainZ6(seed, count) };
    // @ts-ignore 同上
    case 'z7': return { source, scenes: (await import('../../../datasets/synthetic/src/train-z7/generate.js')).generateTrainZ7(seed, count) };
    // @ts-ignore 第六輪訓練撰寫者，檔案可能尚未存在
    case 'z8': return { source, scenes: (await import('../../../datasets/synthetic/src/train-z8/generate.js')).generateTrainZ8(seed, count) };
    // @ts-ignore 同上
    case 'z9': return { source, scenes: (await import('../../../datasets/synthetic/src/train-z9/generate.js')).generateTrainZ9(seed, count) };
    // @ts-ignore 同上
    case 'z10': return { source, scenes: (await import('../../../datasets/synthetic/src/train-z10/generate.js')).generateTrainZ10(seed, count) };
    // @ts-ignore 第七輪盲測撰寫者，檔案可能尚未存在
    case 'z11': return { source, scenes: (await import('../../../datasets/synthetic/src/train-z11/generate.js')).generateTrainZ11(seed, count) };
    // @ts-ignore 同上
    case 'z12': return { source, scenes: (await import('../../../datasets/synthetic/src/train-z12/generate.js')).generateTrainZ12(seed, count) };
    // @ts-ignore 第八輪盲測撰寫者，檔案可能尚未存在
    case 'z13': return { source, scenes: (await import('../../../datasets/synthetic/src/train-z13/generate.js')).generateTrainZ13(seed, count) };
    // @ts-ignore 同上
    case 'z14': return { source, scenes: (await import('../../../datasets/synthetic/src/train-z14/generate.js')).generateTrainZ14(seed, count) };
    // @ts-ignore 同上
    case 'z15': return { source, scenes: (await import('../../../datasets/synthetic/src/train-z15/generate.js')).generateTrainZ15(seed, count) };
    default: throw new Error(`未知來源 ${source}（holdout-C 的生成器不可讀）`);
  }
}

/** 指引 v3.1 第 1 條：fragment、字元數 ≤ 4、沒有遮蔽殘留標記、附近沒有標籤 → optional。 */
function shortFragment(sc: Scene, b: TextBox): boolean {
  const t = sc.truth[b.id];
  if (!t?.fragment || !t.sensitive) return false;
  const compact = b.text.replace(/[\s…]/g, '').replace(/\.{3}$/, '');
  if ([...compact].length > 4 || /[•●*＊X]/.test(compact)) return false;
  const f = b.fontPx || b.rect.h / 1.2;
  const near = sc.boxes.some((o) => {
    if (o.id === b.id || sc.truth[o.id]?.kind !== 'label') return false;
    const vOverlap = Math.min(o.rect.y + o.rect.h, b.rect.y + b.rect.h) - Math.max(o.rect.y, b.rect.y) > 0.4 * Math.min(o.rect.h, b.rect.h);
    const hOverlap = Math.min(o.rect.x + o.rect.w, b.rect.x + b.rect.w) - Math.max(o.rect.x, b.rect.x) > 0;
    const leftAdj = vOverlap && o.rect.x + o.rect.w <= b.rect.x + 2 && b.rect.x - (o.rect.x + o.rect.w) <= 8 * f;
    const aboveAdj = hOverlap && o.rect.y + o.rect.h <= b.rect.y + 2 && b.rect.y - (o.rect.y + o.rect.h) <= 1.5 * f;
    return leftAdj || aboveAdj;
  });
  return !near;
}

// 不看標籤的形狀規則 A／C／D 的實驗開關（ADR-014 補充 B，PM 裁定依 A → C 順序拿掉）
{
  // 例如 --no-label-off AC：關掉 A 和 C；兩個字母的開關各算一個（Bn，第七輪的 Rn、Sn、Ac、Wc、Um、Pc、Cu、Vb、Sr；--no-label-off PEFBn、--no-label-off RRn）
  // 第八輪的開關：Vn、Mb、Xg、Ug、Qi、Ka、Fp、Ul、Cd、Lf、Pn、Ur、Uo（--no-label-off VnMbXg）
  const off = process.argv.indexOf('--no-label-off');
  if (off >= 0) {
    const r = (await import('../../../packages/privacy-core/src/policy/text.js')).NO_LABEL_RULES;
    const ks = (process.argv[off + 1] ?? '').match(/Bn|Rn|Sn|Ac|Wc|Um|Pc|Cu|Vb|Sr|Vn|Mb|Xg|Ug|Qi|Ka|Fp|Ul|Cd|Lf|Pn|Ur|Uo|Vs|Vh|Uf|[A-Z]/g) ?? [];
    for (const k of ks) { if (!(k in r)) throw new Error(`未知的規則開關 ${k}`); (r as Record<string, boolean>)[k] = false; }
  }
}
const { source, scenes } = await load();
/** 第八輪 r8：模型看到的框（key 是「scene id \0 box id」）；沒有的框用原本的框。 */
let modelRects: Map<string, { x: number; y: number; w: number; h: number }> | undefined;
// 第四輪資料擴充：只能用在訓練 seed（評估、dev、交叉驗證、規則調校／驗證的檔案必須和第三輪逐位元組相同）
// 第五輪：z4 加入訓練（seed 7801，ADR-014 §9）。第六輪：z5、z8、z9、z10 加入訓練（ADR-014 §11）。第七輪：z6、z7 加入訓練（ADR-014 §12）
// 第八輪：z11、z12 加入訓練（seed 9111、9211，ADR-014 §15）
const TRAIN_SEEDS: Record<string, number> = { a: 5101, b: 5201, x: 5301, y: 5401, z1: 7501, z2: 7601, z3: 7701, z4: 7801, z5: 7901, z6: 8611, z7: 8711, z8: 8801, z9: 8901, z10: 9001, z11: 9111, z12: 9211 };
if (args.includes('--augment')) {
  const seed = Number(arg('--seed'));
  if (RETIRED_BLIND_SEEDS[source] === seed) throw new Error(`${source} 的 seed ${seed} 是第七輪的盲測 eval，不得用於訓練`);
  if (TRAIN_SEEDS[source] !== seed || arg('--file')) throw new Error(`--augment 只能用在訓練 seed（${source} 的訓練 seed 是 ${TRAIN_SEEDS[source] ?? '無：不進訓練'}），收到 ${seed}`);
  const rateArg = arg('--augment');
  const rate = rateArg && /^[0-9.]+$/.test(rateArg) ? Number(rateArg) : undefined;
  const { augmentScenes } = await import('../../../datasets/synthetic/src/augment/inject.js');
  const profile = arg('--augment-profile') ?? 'r4';
  if (profile !== 'r4' && profile !== 'r5' && profile !== 'r6' && profile !== 'r7' && profile !== 'r8') throw new Error(`未知的 --augment-profile ${profile}`);
  const { stats } = augmentScenes(scenes, seed, { ...(rate === undefined ? {} : { rate }), profile });
  // 第八輪 r8：模型看到的框外擴（規則判定照舊用原本的框）
  if (profile === 'r8') {
    const { expandGeometry } = await import('../../../datasets/synthetic/src/augment/inject.js');
    const ex = expandGeometry(scenes, seed);
    modelRects = ex.rects;
    (stats as Record<string, unknown>).geometry = ex.stats;
  }
  writeFileSync(out + '.augment.json', JSON.stringify(stats, null, 1));
  console.error(`[${source}] augment: ${stats.pagesAugmented}/${stats.pages} pages, +${stats.boxesAdded} boxes, placement failed ${stats.placementFailed}`);
}
// 第八輪（核心審查要求）：規則輸入的 fontPx 改成 框高 ÷ K（模擬網頁端 fontPx = det 框高 ÷ k），看規則對 k 有多敏感。
// 只影響 rule／reason 欄位，輸出的 f 與框照舊；只給 tune／val 量測用，不得用在訓練匯出。
const ruleFontK = arg('--rule-fontpx-k') === undefined ? undefined : Number(arg('--rule-fontpx-k'));
if (ruleFontK !== undefined && (!(ruleFontK > 0) || args.includes('--augment'))) throw new Error('--rule-fontpx-k 要是正數，而且不能和 --augment 一起用');
// 第八輪 k 校準（核心審查）：規則的輸入改成「模擬的網頁 det 框」。框高 = 1.1058·f + 7.114 + 雜訊（前端 OCR 評估集 k-pairs 10,433 對的線性擬合，
// 殘差標準差 2.52 px，用框 id 決定的常態雜訊；--det-noise 0 關掉），四邊等量外擴（det 的 unclip）；
// fontPx 依模式：k1.5 = 框高 ÷ 1.5、k1.615 = 框高 ÷ 1.615、aff = (框高 − 7.114) ÷ 1.1058。輸出的 f 和框不變（只影響規則欄位）。
const ruleDet = arg('--rule-fontpx-det');
const detNoise = arg('--det-noise') === undefined ? 2.52 : Number(arg('--det-noise'));
if (ruleDet !== undefined && (!['k1.5', 'k1.615', 'aff'].includes(ruleDet) || ruleFontK !== undefined || args.includes('--augment'))) throw new Error('--rule-fontpx-det 是 k1.5、k1.615 或 aff，不能和 --rule-fontpx-k、--augment 一起用');
const hash01 = (s: string, salt: number): number => { let x = 2166136261 ^ salt; for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619); return ((x >>> 0) + 0.5) / 4294967296; };
const detBox = (b: TextBox): TextBox => {
  const f = b.fontPx ?? b.rect.h / 1.2;
  const z = Math.sqrt(-2 * Math.log(hash01(b.id, 1))) * Math.cos(2 * Math.PI * hash01(b.id, 2));
  const h = Math.max(4, 1.1058 * f + 7.114 + detNoise * z);
  const d = (h - b.rect.h) / 2;
  const fontPx = ruleDet === 'k1.5' ? h / 1.5 : ruleDet === 'k1.615' ? h / 1.615 : Math.max(1, (h - 7.114) / 1.1058);
  return { ...b, rect: { x: b.rect.x - d, y: b.rect.y - d, w: Math.max(1, b.rect.w + 2 * d), h }, fontPx };
};
const lines: string[] = [];
let nb = 0;
for (const sc of scenes) {
  const boxes = sc.boxes as TextBox[];
  const ctx = { ...sc.ctx, dpiScale: 1 } as PageContext;
  const ex = explain(ruleDet !== undefined ? boxes.map(detBox) : ruleFontK === undefined ? boxes : boxes.map((b) => ({ ...b, fontPx: b.rect.h / ruleFontK })), ctx);
  const dec = new Map(ex.decisions.map((d) => [d.boxId, d]));
  const rows = [];
  for (const b of boxes) {
    const t = sc.truth[b.id];
    if (!t) continue;
    const d = dec.get(b.id);
    const g = modelRects?.get(`${sc.id}\u0000${b.id}`) ?? b.rect;
    rows.push({
      id: b.id, t: b.text, x: g.x, y: g.y, w: g.w, h: g.h, f: b.fontPx,
      rule: d?.action === 'mask' ? 1 : 0, reason: d?.reason ?? 'NONE',
      y_: t.sensitive ? 1 : 0, opt: t.optional || t.kind === 'notification_meta' ? 1 : 0, kind: t.kind, // notification_meta 依 schema 定義一律 optional（各撰寫者的標法不一致）
      opt31: t.optional || t.kind === 'notification_meta' || shortFragment(sc, b) ? 1 : 0, frag: t.fragment ? 1 : 0, // 指引 v3.1：過短片段視為 optional
    });
  }
  nb += rows.length;
  lines.push(JSON.stringify({ source, scene: sc.id, layout: `${source}:${sc.layout}`, W: sc.width, H: sc.height, boxes: rows }));
}
writeFileSync(out, lines.join('\n') + '\n');
console.error(`[${source}] wrote ${scenes.length} pages / ${nb} boxes → ${out}`);
