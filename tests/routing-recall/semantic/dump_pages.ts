/**
 * 語意模型第二輪（ADR-013 §10）：把多個生成器的場景匯出成「整頁」JSONL，一行一頁，供整頁模型訓練與評估。
 *
 * 來源（--source）：
 *   dev  ：src/dev（AI 科學家，政策作者）——只當「評估」用：dev.json（seed 20261213）。訓練時預設排除。
 *   a    ：src/holdout（標註者 A）——holdout-A 已失效（ADR-009）；這裡只用它的生成器以「新 seed」產生訓練資料，
 *          不是重新評分 holdout-A。
 *   b    ：src/holdout-b（標註者 B）——同上。
 *   x, y ：src/train-x、src/train-y（第二輪新增的獨立撰寫者，只看過標註指引、schema、fake）。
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
  switch (source) {
    case 'dev': return { source, scenes: (await import('../../../datasets/synthetic/src/dev/generate.js')).generateDev(seed, count) };
    case 'a': return { source, scenes: (await import('../../../datasets/synthetic/src/holdout/generate.js')).generateHoldout(seed, count) };
    case 'b': return { source, scenes: (await import('../../../datasets/synthetic/src/holdout-b/generate.js')).generateHoldoutB(seed, count) };
    // @ts-ignore 第二輪新增的生成器（獨立撰寫者），檔案可能尚未存在
    case 'x': return { source, scenes: (await import('../../../datasets/synthetic/src/train-x/generate.js')).generateTrainX(seed, count) };
    // @ts-ignore 同上
    case 'y': return { source, scenes: (await import('../../../datasets/synthetic/src/train-y/generate.js')).generateTrainY(seed, count) };
    default: throw new Error(`未知來源 ${source}（holdout-C 的生成器不可讀）`);
  }
}

const { source, scenes } = await load();
const lines: string[] = [];
let nb = 0;
for (const sc of scenes) {
  const boxes = sc.boxes as TextBox[];
  const ctx = { ...sc.ctx, dpiScale: 1 } as PageContext;
  const ex = explain(boxes, ctx);
  const dec = new Map(ex.decisions.map((d) => [d.boxId, d]));
  const rows = [];
  for (const b of boxes) {
    const t = sc.truth[b.id];
    if (!t) continue;
    const d = dec.get(b.id);
    rows.push({
      id: b.id, t: b.text, x: b.rect.x, y: b.rect.y, w: b.rect.w, h: b.rect.h, f: b.fontPx,
      rule: d?.action === 'mask' ? 1 : 0, reason: d?.reason ?? 'NONE',
      y_: t.sensitive ? 1 : 0, opt: t.optional ? 1 : 0, kind: t.kind,
    });
  }
  nb += rows.length;
  lines.push(JSON.stringify({ source, scene: sc.id, layout: `${source}:${sc.layout}`, W: sc.width, H: sc.height, boxes: rows }));
}
writeFileSync(out, lines.join('\n') + '\n');
console.error(`[${source}] wrote ${scenes.length} pages / ${nb} boxes → ${out}`);
