/**
 * contracts v0.10 的接縫驗收（PM 2026-12-16）：在真的 OffscreenCanvas（Chromium）上跑 sanitize.ts 的 paintMasks／verifyMasks。
 * 向量：packages/privacy-core/test-vectors/geometry/plan-masks-v0.10-union.json（核心產生）。每個案例：
 *   1. 底色（和遮蔽色不同）→ paintMasks(expect.masks) → 每個 draft（expandRect 後 clampRect）的每一個像素都必須是不透明遮蔽色：縫線像素 0；
 *   2. verifyMasks(expect.masks) 必須回傳 true；
 *   3. 反例：把 negativeHole 那 1 px 改回底色 → verifyMasks 必須回傳 false；舊的抽樣版（四角加中心）在同一情況回傳 true（證明抽樣抓不到）。
 * 另外示範 v0.10 (b) 的第二道保險（只記錄，不判定）：同一組塊在非整數縮放下，各自 fillRect 會在接縫留下半透明像素，同一條 path 一次 fill 不會。
 * --bench：verifyMasks 逐像素版和抽樣版的耗時（對照 ADR-013 補充 D 的預算），1920×1080 與 2880×1800，遮罩數照探針實測。
 *   這是計時量測：照 GPU 協議先登記時段，量完說「量完了」。
 * 不連網、不需要伺服器：頁面是 about:blank，程式碼由 vite 在記憶體中打包（write: false）後注入；不寫任何檔案、不截圖。
 * 用法：node apps/web/e2e/mask-seams.mjs [--bench]
 * 結束碼：全部通過 0；任何一項失敗 1；環境錯誤 2。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = resolve(HERE, '..');
const BENCH = process.argv.includes('--bench');
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const VECTORS = join(WEB, '../../packages/privacy-core/test-vectors/geometry/plan-masks-v0.10-union.json');

async function loadChromium() {
  const tries = [
    () => pathToFileURL(createRequire(join(process.cwd(), 'noop.js')).resolve('playwright-core')).href,
    () => pathToFileURL(createRequire(join(HERE, '../../../tests/privacy-egress/noop.js')).resolve('playwright-core')).href,
    () => 'playwright-core',
  ];
  for (const t of tries) {
    try {
      const m = await import(t());
      const c = m.chromium ?? m.default?.chromium;
      if (c) return c;
    } catch {
      /* 下一個 */
    }
  }
  console.error('playwright-core is not installed: run pnpm install at the repo root.');
  process.exit(2);
}

/** 把 sanitize.ts 和 privacy-core 的 expandRect／clampRect 打包成一段 IIFE（全域 __S），和正式建置用同一份原始碼。 */
async function bundle() {
  const { build } = await import(pathToFileURL(createRequire(join(WEB, 'noop.js')).resolve('vite')).href);
  const entry = `export { paintMasks, verifyMasks, MaskPaintError } from ${JSON.stringify(join(WEB, 'src/sender/sanitize.ts'))};\nexport { expandRect, clampRect } from '@anon/privacy-core';\n`;
  const out = await build({
    configFile: false,
    logLevel: 'silent',
    root: WEB,
    resolve: { alias: { '@anon/privacy-core': join(WEB, '../../packages/privacy-core/src/index.ts') } },
    plugins: [{ name: 'mask-seams-entry', enforce: 'pre', resolveId: (id) => (id.endsWith('virtual:mask-seams') ? '\0mask-seams' : null), load: (id) => (id === '\0mask-seams' ? entry : null) }],
    build: { write: false, minify: false, target: 'es2022', lib: { entry: 'virtual:mask-seams', formats: ['iife'], name: '__S', fileName: () => 'mask-seams.js' } },
  });
  const o = (Array.isArray(out) ? out[0] : out).output.find((c) => c.type === 'chunk');
  if (!o) throw new Error('bundle: no chunk');
  return o.code;
}

/** 頁內：逐案例驗收。maskColor 來自 CONFIG（由 Node 端讀 config.ts 的常數傳入，避免頁內再打包 config）。 */
function pageCheck({ cases, MASK, BASE }) {
  const S = globalThis.__S;
  const eq = (d, i, c) => d[i] === c[0] && d[i + 1] === c[1] && d[i + 2] === c[2] && d[i + 3] === 255;
  const sampled = (ctx, masks) => {
    for (const { rect: { x, y, w, h } } of masks)
      for (const [px, py] of [[x, y], [x + w - 1, y], [x, y + h - 1], [x + w - 1, y + h - 1], [x + Math.floor(w / 2), y + Math.floor(h / 2)]])
        if (!eq(ctx.getImageData(px, py, 1, 1).data, 0, MASK)) return false;
    return true;
  };
  const fresh = (f) => {
    const c = new OffscreenCanvas(f.width, f.height);
    const ctx = c.getContext('2d', { alpha: false, willReadFrequently: true }); // 和 analysis.worker.ts 的 ctx2d 相同
    ctx.fillStyle = `rgb(${BASE.join(', ')})`;
    ctx.fillRect(0, 0, f.width, f.height);
    return ctx;
  };
  const rows = [];
  for (const v of cases) {
    const r = { name: v.name, masks: v.expect.masks.length, seams: (v.seams ?? []).length };
    const ctx = fresh(v.frame);
    S.paintMasks(ctx, v.expect.masks, MASK, v.frame);
    const all = ctx.getImageData(0, 0, v.frame.width, v.frame.height).data;
    let draftPx = 0, draftBad = 0, seamPx = 0, seamBad = 0;
    for (const b of v.boxes) {
      const d = S.clampRect(S.expandRect(b.rect, v.dpiScale), v.frame);
      if (!d) continue;
      for (let y = d.y; y < d.y + d.h; y++) for (let x = d.x; x < d.x + d.w; x++) { draftPx++; if (!eq(all, (y * v.frame.width + x) * 4, MASK)) draftBad++; }
    }
    for (const s of v.seams ?? [])
      for (let k = s.from; k < s.to; k++)
        for (const [x, y] of s.axis === 'row' ? [[k, s.at - 1], [k, s.at]] : [[s.at - 1, k], [s.at, k]]) { seamPx++; if (!eq(all, (y * v.frame.width + x) * 4, MASK)) seamBad++; }
    Object.assign(r, { draftPx, draftBad, seamPx, seamBad, verify: S.verifyMasks(ctx, v.expect.masks, MASK, v.frame) });
    if (v.negativeHole) {
      const h = v.negativeHole;
      ctx.fillStyle = `rgb(${BASE.join(', ')})`;
      ctx.fillRect(h.x, h.y, h.w, h.h);
      r.negVerify = S.verifyMasks(ctx, v.expect.masks, MASK, v.frame);
      r.negSampled = sampled(ctx, v.expect.masks);
    }
    // (b) 示範：縮放 1.25 後，各自 fillRect 與同一條 path 一次 fill，在接縫上的「不是完全遮蔽色」像素數（只記錄）
    if ((v.seams ?? []).length) {
      const demo = (onePath) => {
        const f = { width: Math.ceil(v.frame.width * 1.25), height: Math.ceil(v.frame.height * 1.25) };
        const c = fresh(f);
        c.setTransform(1.25, 0, 0, 1.25, 0, 0);
        c.fillStyle = `rgb(${MASK.join(', ')})`;
        if (onePath) { c.beginPath(); for (const m of v.expect.masks) c.rect(m.rect.x, m.rect.y, m.rect.w, m.rect.h); c.fill('nonzero'); }
        else for (const m of v.expect.masks) c.fillRect(m.rect.x, m.rect.y, m.rect.w, m.rect.h);
        c.setTransform(1, 0, 0, 1, 0, 0);
        const d = c.getImageData(0, 0, f.width, f.height).data;
        let bad = 0;
        for (const s of v.seams)
          for (let k = s.from; k < s.to; k++) {
            const a = Math.floor(s.at * 1.25), t = Math.floor(k * 1.25) + 1; // 縮放後接縫所在（跨兩塊）的那一列（行），以及它上方（左方）一列，取共用範圍內側
            const [x, y] = s.axis === 'row' ? [t, a] : [a, t];
            for (const [dx, dy] of s.axis === 'row' ? [[0, -1], [0, 0]] : [[-1, 0], [0, 0]]) if (!eq(d, ((y + dy) * f.width + x + dx) * 4, MASK)) bad++;
          }
        return bad;
      };
      r.demoScaledSeamBad = { separateFillRect: demo(false), onePath: demo(true) };
    }
    // 前提檢查：非整數遮罩、非單位變換都必須拒絕（paintMasks 丟錯、verifyMasks 回 false）
    const g = fresh(v.frame);
    const m0 = v.expect.masks[0];
    const frac = [{ ...m0, rect: { ...m0.rect, x: m0.rect.x + 0.5 } }];
    let threw = null;
    try { S.paintMasks(g, frac, MASK, v.frame); } catch (e) { threw = e.code ?? String(e); }
    g.setTransform(1, 0, 0, 1, 0.25, 0);
    let threw2 = null;
    try { S.paintMasks(g, v.expect.masks, MASK, v.frame); } catch (e) { threw2 = e.code ?? String(e); }
    r.pre = { nonInteger: threw, nonIdentity: threw2, verifyFalseOnFrac: S.verifyMasks(fresh(v.frame), frac, MASK, v.frame) === false };
    rows.push(r);
  }
  return rows;
}

/** 頁內：耗時（ms）。每組遮罩畫一次，再重複驗證 REPS 次，取 p50／p95。遮罩散在整個畫面，外接矩形等於全畫面（最壞）。 */
function pageBench({ MASK, sets, REPS }) {
  const S = globalThis.__S;
  const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2); };
  const out = [];
  for (const { name, W, H, n, area } of sets) {
    const masks = [];
    if (n === 1) masks.push({ rect: { x: 0, y: 0, w: W, h: H } });
    else {
      const cols = Math.ceil(Math.sqrt((n * W) / H)), rows = Math.ceil(n / cols), cw = Math.floor(W / cols), ch = Math.floor(H / rows);
      const a = area / n, h = Math.max(1, Math.min(ch - 1, Math.round(Math.sqrt(a / 5)))), w = Math.max(1, Math.min(cw - 1, Math.round(a / h)));
      for (let i = 0; i < n; i++) masks.push({ rect: { x: (i % cols) * cw, y: Math.floor(i / cols) * ch, w, h } });
    }
    const f = { width: W, height: H };
    const c = new OffscreenCanvas(W, H).getContext('2d', { alpha: false, willReadFrequently: true });
    const tp = [], tv = [], ts = [];
    for (let i = 0; i < REPS; i++) {
      let t = performance.now(); S.paintMasks(c, masks, MASK, f); tp.push(performance.now() - t);
      t = performance.now(); const ok = S.verifyMasks(c, masks, MASK, f); tv.push(performance.now() - t);
      if (!ok) return { error: `${name}: verify false` };
      t = performance.now();
      for (const { rect: { x, y, w, h } } of masks) for (const [px, py] of [[x, y], [x + w - 1, y], [x, y + h - 1], [x + w - 1, y + h - 1], [x + (w >> 1), y + (h >> 1)]]) c.getImageData(px, py, 1, 1);
      ts.push(performance.now() - t);
    }
    const px = masks.reduce((s, m) => s + m.rect.w * m.rect.h, 0);
    out.push({ name, W, H, masks: masks.length, maskPx: px, paint: [q(tp, 0.5), q(tp, 0.95)], verifyPerPixel: [q(tv, 0.5), q(tv, 0.95)], verifySampledOld: [q(ts, 0.5), q(ts, 0.95)] });
  }
  return out;
}

const cfg = readFileSync(join(WEB, 'src/shared/config.ts'), 'utf8');
const mc = /maskColor:\s*\[0x([0-9a-f]+),\s*0x([0-9a-f]+),\s*0x([0-9a-f]+)\]/i.exec(cfg);
if (!mc) {
  console.error('could not read CONFIG.maskColor from src/shared/config.ts');
  process.exit(2);
}
const MASK = [parseInt(mc[1], 16), parseInt(mc[2], 16), parseInt(mc[3], 16)];
const BASE = [250, 250, 250];
const cases = JSON.parse(readFileSync(VECTORS, 'utf8')).cases;

let code;
try {
  code = await bundle();
} catch (e) {
  console.error('bundle failed:', e);
  process.exit(2);
}
const chromium = await loadChromium();
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const fails = [];
let rows, bench;
try {
  const p = await (await browser.newContext()).newPage();
  p.on('request', (q) => { if (!q.url().startsWith('about:') && !q.url().startsWith('data:')) fails.push(`unexpected request ${new URL(q.url()).origin}`); });
  await p.goto('about:blank');
  await p.addScriptTag({ content: code });
  rows = await p.evaluate(pageCheck, { cases, MASK, BASE });
  for (const r of rows) {
    if (r.draftBad) fails.push(`${r.name}: ${r.draftBad}/${r.draftPx} draft pixels not opaque mask colour`);
    if (r.seamBad) fails.push(`${r.name}: ${r.seamBad}/${r.seamPx} seam pixels not opaque mask colour`);
    if (r.verify !== true) fails.push(`${r.name}: verifyMasks returned ${r.verify} on a correctly painted canvas`);
    if ('negVerify' in r && r.negVerify !== false) fails.push(`${r.name}: verifyMasks missed the 1 px hole on the seam`);
    if ('negSampled' in r && r.negSampled !== true) fails.push(`${r.name}: negativeHole is not a sampling blind spot (sampled verify returned ${r.negSampled}); the counter-example does not prove anything`);
    if (r.pre.nonInteger !== 'NON_INTEGER_MASK') fails.push(`${r.name}: fractional mask was painted (${r.pre.nonInteger})`);
    if (r.pre.nonIdentity !== 'NON_IDENTITY_TRANSFORM') fails.push(`${r.name}: non-identity transform was accepted (${r.pre.nonIdentity})`);
    if (!r.pre.verifyFalseOnFrac) fails.push(`${r.name}: verifyMasks accepted a fractional mask`);
  }
  if (BENCH) {
    const sets = [];
    for (const [W, H, k] of [[1920, 1080, 1], [2880, 1800, 2.5]])
      sets.push(
        { name: 'usability', W, H, n: 20, area: 35000 * k },
        { name: 'mislabel', W, H, n: 90, area: 290000 * k },
        { name: 'stress-768', W, H, n: 768, area: 768 * 2000 * k },
        { name: 'full-frame', W, H, n: 1, area: W * H },
      );
    bench = await p.evaluate(pageBench, { MASK, sets, REPS: 40 });
    if (bench.error) fails.push(bench.error);
  }
} catch (e) {
  console.error(e);
  await browser.close();
  process.exit(2);
}
await browser.close();
console.log(JSON.stringify({ checked: rows.length, rows, ...(bench ? { bench } : {}), fails }, null, 1));
process.exit(fails.length ? 1 : 0);
