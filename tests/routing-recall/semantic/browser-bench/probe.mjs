// 查 WebGPU EP 是否真的被選用，以及哪些節點退回 CPU（ORT verbose log）。
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './server.mjs';
// repo 根目錄：本檔在 tests/routing-recall/semantic/browser-bench/，往上四層（可用 REPO 環境變數覆寫）
const REPO = process.env.REPO ?? resolve(fileURLToPath(new URL('../../../..', import.meta.url)));
const { chromium } = createRequire(REPO + '/tests/privacy-egress/noop.js')('playwright-core');
const srv = await serve(4191);
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--use-angle=metal'] });
for (const model of ['fp32', 'int8']) {
  const page = await browser.newPage(); const logs = [];
  page.on('console', (m) => logs.push(m.text()));
  await page.goto('http://127.0.0.1:4191/bench.html'); await page.waitForFunction(() => window.ready === true);
  await page.evaluate(async (model) => {
    const ort = await import('./ort/ort.all.min.mjs');
    ort.env.logLevel = 'verbose';
    await ort.InferenceSession.create(`./models/${model}.onnx`, { executionProviders: ['webgpu'], logSeverityLevel: 0, logVerbosityLevel: 0 });
  }, model);
  const i0 = logs.findIndex((l) => /placed on \[CPUExecutionProvider\]/.test(l)); const tail = logs.slice(i0 + 1, i0 + 400).filter((l)=>/^\s|Node|node/.test(l.replace(/^.*\] /,''))); const cnt = {}; for (const l of logs.slice(i0+1, i0+400)) { const m = l.match(/(?:\s|^)(\w+) \(/) ; if (m) cnt[m[1]] = (cnt[m[1]]??0)+1; } console.log(model, 'cpu-op-types', JSON.stringify(cnt)); console.log(logs.slice(i0+1, i0+5).map(l=>'   >'+l.slice(0,180)).join('\n'));
  const cpu = logs.filter((l) => /placed on|assigned to|Node placements|All nodes|ExecutionProvider]/i.test(l) && !/Candidate for fallback/.test(l));
  const ops = new Map(); for (const l of cpu) { const m = l.match(/Op(?:Type)?[:= ]+\s*(\w+)|node[^:]*\(([A-Za-z]+)\)|\b(MatMulInteger|DynamicQuantizeLinear|DequantizeLinear|ConvInteger)\b/); const k = m?.[1] ?? m?.[2] ?? m?.[3]; if (k) ops.set(k, (ops.get(k) ?? 0) + 1); }
  console.log(`== ${model}: ${logs.length} log lines; CPU/fallback lines ${cpu.length}; ops`, Object.fromEntries(ops));
  console.log(cpu.slice(0, 40).map((l) => '   ' + l.replace(/^.*] /, '').slice(0, 160)).join('\n'));
  await page.close();
}
await browser.close(); srv.close();
