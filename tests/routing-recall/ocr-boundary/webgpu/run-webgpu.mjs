/**
 * 啟動本地靜態伺服器＋本機 Chrome（Playwright，headless=new，啟用 WebGPU），跑 harness.html 量 PP-OCRv5 延遲。
 * 用法：PPOCR_DIR=<權重目錄> node webgpu/run-webgpu.mjs [--runs 5]
 * 權重只從 PPOCR_DIR 讀取（暫存區），不進 repo。
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const HERE = dirname(fileURLToPath(import.meta.url));
const ORT = join(HERE, '..', 'node_modules', 'onnxruntime-web', 'dist');
const PP = process.env.PPOCR_DIR;
if (!PP) { console.error('需要 PPOCR_DIR'); process.exit(2); }
const RUNS = process.argv.includes('--runs') ? process.argv[process.argv.indexOf('--runs') + 1] : '5';
const TYPES = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.onnx': 'application/octet-stream' };

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = normalize(decodeURIComponent(url.pathname));
  const file = p === '/' || p === '/harness.html' ? join(HERE, 'harness.html') : p.startsWith('/ort/') ? join(ORT, p.slice(5)) : p.startsWith('/models/') ? join(PP, p.slice(8)) : null;
  try {
    if (!file || !(await stat(file)).isFile()) throw new Error('404');
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' });
    res.end(await readFile(file));
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--use-angle=metal'] });
const results = [];
for (const [ep, rec, threads] of [['webgpu', 'mobile', 4], ['wasm', 'mobile', 4], ['wasm', 'mobile', 1]]) {
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.error('[page]', m.text().slice(0, 200)); });
  try {
    await page.goto(`http://127.0.0.1:${port}/harness.html?ep=${ep}&rec=${rec}&runs=${RUNS}&threads=${threads}`);
    await page.waitForFunction(() => document.title === 'DONE', null, { timeout: 600_000 });
    const r = await page.evaluate(() => window.__result);
    results.push(r); console.log(JSON.stringify(r));
  } catch (e) {
    const r = { ep, rec, threads, error: String(e).slice(0, 300) };
    results.push(r); console.log(JSON.stringify(r));
  }
  await page.close();
}
await browser.close();
server.close();
mkdirSync(join(HERE, '..', 'out'), { recursive: true });
writeFileSync(join(HERE, '..', 'out', 'engine-latency-browser.json'), JSON.stringify({ when: new Date().toISOString(), results }, null, 2));
