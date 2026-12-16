// 語意整頁模型的瀏覽器延遲量測（onnxruntime-web 1.31.1，與 apps/web 同版）。
// 用法：
//   node bench.mjs                          → 量 WebGPU／WASM 的 p50／p95，結果寫到 bench-result.json
//   node bench.mjs --loop [--minutes 10] [--cases fp16] [--model fp32|fp16|int8（預設 fp32：WebGPU 上 int8 的 MatMulInteger 會退回 CPU）] [--boxes 400]
//                                           → 持續負載：WebGPU 推論一直迴圈（給 QA 量「同時跑」對自檢 p95 的影響）
// Chrome 啟動參數與 tests/privacy-egress/e2e/strict-e2e.mjs 第 298–300 行相同。只綁 127.0.0.1，不連外。
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './server.mjs';
// repo 根目錄：本檔在 tests/routing-recall/semantic/browser-bench/，往上四層（可用 REPO 環境變數覆寫）
const REPO = process.env.REPO ?? resolve(fileURLToPath(new URL('../../../..', import.meta.url)));
const { chromium } = createRequire(REPO + '/tests/privacy-egress/noop.js')('playwright-core');
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const PORT = 4190;
const srv = await serve(PORT);
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--use-angle=metal'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.error('pageerror', e.message));
await page.goto(`http://127.0.0.1:${PORT}/bench.html`);
await page.waitForFunction(() => window.ready === true);
try {
  if (process.argv.includes('--loop')) {
    const ms = Number(arg('--minutes', '10')) * 60000;
    console.log(`[loop] WebGPU ${arg('--model', 'fp32')} ${arg('--boxes', '400')} boxes for ${ms / 60000} min — Ctrl-C to stop`);
    const r = await page.evaluate((c) => window.loop(c), { model: arg('--model', 'fp32'), N: Number(arg('--boxes', '400')), ms });
    console.log(`[loop] done: ${r.iterations} inferences in ${r.ms / 1000}s (${(r.ms / r.iterations).toFixed(1)} ms each)`);
  } else {
    const cfg = {
      warm: 5, runs: Number(arg('--runs', '30')),
      // 400 框（每框隨機 1–16 token）；1500 字的密集頁（150 框×10 token）；1500 框（每框隨機 1–16 token，上限情境）
      sizes: [{ name: '400框', N: 400 }, { name: '1500字(150框×10tok)', N: 150, tok: 10 }, { name: '1500框(上限)', N: 1500 }],
      // --cases fp16：只量第三輪的 fp16（部署候選，Workers 單檔 ≤ 25 MiB）與 fp32 對照
      cases: arg('--cases', '') === 'fp16' ? [
        { model: 'fp16', ep: 'webgpu' }, { model: 'fp32', ep: 'webgpu' },
        { model: 'fp16', ep: 'wasm', threads: 4 }, { model: 'fp32', ep: 'wasm', threads: 4 },
      ] : [
        { model: 'int8', ep: 'webgpu' }, { model: 'fp32', ep: 'webgpu' },
        { model: 'int8', ep: 'wasm', threads: 1 }, { model: 'fp32', ep: 'wasm', threads: 1 },
        { model: 'int8', ep: 'wasm', threads: 4 },
      ],
    };
    // 每個情境用一個新頁面：WASM 執行緒數每頁只能設定一次，WebGPU session 也不互相干擾。
    let r;
    for (const c of cfg.cases) {
      const pg = await browser.newPage();
      pg.on('pageerror', (e) => console.error('pageerror', e.message));
      await pg.goto(`http://127.0.0.1:${PORT}/bench.html`);
      await pg.waitForFunction(() => window.ready === true);
      const one = await pg.evaluate((x) => window.bench(x), { ...cfg, cases: [c] });
      if (!r) r = { ...one, results: [], warnings: [] };
      r.results.push(...one.results); r.warnings.push(...one.warnings.map((w) => `[${c.model} ${c.ep}] ${w}`));
      await pg.close();
    }
    r.chrome = browser.version(); r.when = new Date().toISOString();
    writeFileSync(new URL('./bench-result.json', import.meta.url), JSON.stringify(r, null, 1));
    console.log(`crossOriginIsolated=${r.crossOriginIsolated} hw=${r.hwThreads} gpu=${r.gpuAdapter} chrome=${r.chrome}`);
    for (const x of r.results) console.log(`${x.model} ${x.ep}${x.threads ? '×' + x.threads : ''} ${x.size ?? ''}: ${x.error ?? `p50 ${x.p50} ms  p95 ${x.p95} ms  max ${x.max} ms (n=${x.runs})`}`);
    if (r.warnings.length) console.log('warnings:', r.warnings);
  }
} finally { await browser.close(); srv.close(); }
