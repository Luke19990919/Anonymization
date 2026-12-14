/**
 * 語意模型選型：把 dev 生成器的場景匯出成「逐框＋版面脈絡」的 JSONL，供模型訓練與評估。
 * 只用 dev 生成器（我寫的），不碰任何 holdout（PM 指示）。
 *
 * 用法：pnpm exec tsx tests/routing-recall/semantic/dump.ts <out.jsonl> (--seed N --count M | --file dev.json)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { explain } from '../../../packages/privacy-core/src/policy/index.js';
import type { TextBox } from '../../../packages/privacy-core/src/types.js';
import { generateDev } from '../../../datasets/synthetic/src/dev/generate.js';
import type { Scene } from '../../../datasets/synthetic/src/schema.js';

const args = process.argv.slice(2);
const out = args[0]!;
const arg = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const scenes: Scene[] = arg('--file')
  ? (JSON.parse(readFileSync(arg('--file')!, 'utf8')).scenes as Scene[])
  : generateDev(Number(arg('--seed')), Number(arg('--count')));

const cy = (b: TextBox) => b.rect.y + b.rect.h / 2;
const sameRow = (a: TextBox, b: TextBox) => Math.abs(cy(a) - cy(b)) < 0.6 * Math.max(a.rect.h, b.rect.h);
const xOverlap = (a: TextBox, b: TextBox) => Math.min(a.rect.x + a.rect.w, b.rect.x + b.rect.w) - Math.max(a.rect.x, b.rect.x);
const isNum = (t: string) => /^[\s\d.,:\/+\-−$%NT元*]+$/i.test(t.normalize('NFKC'));
const clip = (t: string | undefined, n = 24) => (t ?? '').slice(0, n);

const lines: string[] = [];
for (const sc of scenes) {
  const boxes = sc.boxes as TextBox[];
  const ex = explain(boxes, sc.ctx as never);
  const dec = new Map(ex.decisions.map((d) => [d.boxId, d]));
  const fonts = boxes.map((b) => b.fontPx).sort((a, b) => a - b);
  const medFont = fonts[Math.floor(fonts.length / 2)] ?? 16;
  const page = [...boxes].sort((a, b) => a.rect.y - b.rect.y).slice(0, 3).map((b) => clip(b.text, 12)).join(' / ');
  for (const b of boxes) {
    const t = sc.truth[b.id];
    if (!t) continue;
    const left = boxes.filter((o) => o !== b && sameRow(o, b) && o.rect.x + o.rect.w <= b.rect.x + 4 && b.rect.x - (o.rect.x + o.rect.w) < 600)
      .sort((p, q) => q.rect.x - p.rect.x)[0];
    const above = boxes.filter((o) => o !== b && o.rect.y + o.rect.h <= b.rect.y + 2 && b.rect.y - o.rect.y < 3.5 * b.rect.h && xOverlap(o, b) > -20)
      .sort((p, q) => q.rect.y - p.rect.y)[0];
    const col = boxes.filter((o) => o !== b && o.rect.y < b.rect.y && xOverlap(o, b) > 0 && !isNum(o.text) && b.rect.y - o.rect.y < 500)
      .sort((p, q) => q.rect.y - p.rect.y)[0];
    const row = boxes.filter((o) => o !== b && sameRow(o, b)).sort((p, q) => p.rect.x - q.rect.x).slice(0, 4).map((o) => clip(o.text, 12));
    const d = dec.get(b.id);
    const pos = `${Math.round((10 * b.rect.x) / sc.width)},${Math.round((10 * b.rect.y) / sc.height)},${(b.fontPx / medFont).toFixed(1)}`;
    const notif = ex.page.notificationBoxIds.includes(b.id) ? '通知卡' : '';
    lines.push(JSON.stringify({
      scene: sc.id, layout: sc.layout, boxId: b.id,
      text: b.text,
      ctx: `左:${clip(left?.text)}｜上:${clip(above?.text)}｜欄:${clip(col?.text)}｜列:${row.join(' · ')}｜頁:${page}｜位:${pos}｜${notif}${ex.page.isPiiForm ? '填寫頁' : ''}`,
      rule: { action: d?.action ?? 'keep', reason: d?.reason ?? 'NONE', category: d?.category ?? null },
      truth: t,
    }));
  }
}
writeFileSync(out, lines.join('\n') + '\n');
console.error(`wrote ${lines.length} boxes from ${scenes.length} scenes → ${out}`);
