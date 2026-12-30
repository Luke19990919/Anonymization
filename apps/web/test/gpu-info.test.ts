import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../src/copy/en.json';
import zh from '../src/copy/zh-TW.json';
import { GPU_FIELD_MAX, GPU_INFO_WAIT_MS, gpuLabel, readGpuInfo, sanitizeGpuInfo } from '../src/sender/gpu-info';

// 顯示卡診斷（PM 12-19，下一版；gpu-diag-design §3）：S2 速度不夠時，第 4 項下面一行「顯示卡 {gpu}・約 {seconds} 秒」，
// 只在受測者自己的畫面，不送出、不記錄。

const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
const slice = (s: string, a: string, b: string) => {
  const i = s.indexOf(a);
  expect(i, a).toBeGreaterThanOrEqual(0);
  return s.slice(i, s.indexOf(b, i + a.length));
};
const MAIN = strip(src('../src/sender/main.ts'));
const WORKER = strip(src('../src/sender/analysis.worker.ts'));
const PIPELINE = strip(src('../src/sender/pipeline.ts'));
const HTML = src('../index.html');

describe('sanitizeGpuInfo', () => {
  it('keeps vendor and architecture as short lowercase words', () => {
    expect(sanitizeGpuInfo({ vendor: 'nvidia', architecture: 'ampere' })).toEqual({ vendor: 'nvidia', architecture: 'ampere' });
    expect(sanitizeGpuInfo({ vendor: 'Intel', architecture: 'Gen-12LP' })).toEqual({ vendor: 'intel', architecture: 'gen-12lp' });
  });

  it('drops anything outside [a-z0-9 _-], collapses spaces and caps each field at 32 characters', () => {
    expect(sanitizeGpuInfo({ vendor: 'amd<script>', architecture: 'rdna-2 (0x73bf)' })).toEqual({ vendor: 'amdscript', architecture: 'rdna-2 0x73bf' });
    expect(sanitizeGpuInfo({ vendor: '  apple   m2  ', architecture: '' })).toEqual({ vendor: 'apple m2', architecture: '' });
    expect(sanitizeGpuInfo({ vendor: '顯示卡 nvidia', architecture: 'ampere\n' })).toEqual({ vendor: 'nvidia', architecture: 'ampere' });
    const long = sanitizeGpuInfo({ vendor: 'v'.repeat(80), architecture: 'a b'.repeat(40) })!;
    expect(long.vendor).toHaveLength(GPU_FIELD_MAX);
    expect(long.architecture.length).toBeLessThanOrEqual(GPU_FIELD_MAX);
    expect(long.architecture).toBe(long.architecture.trim());
  });

  it('no usable vendor → null (no line); vendor without architecture → vendor alone (designer 12-19)', () => {
    for (const x of [null, undefined, 'nvidia', 42, {}, { vendor: '' }, { vendor: '()' }, { vendor: 7, architecture: 'ampere' }, { architecture: 'ampere' }]) {
      expect(sanitizeGpuInfo(x)).toBeNull();
    }
    const g = sanitizeGpuInfo({ vendor: 'intel', architecture: '' })!;
    expect(g).toEqual({ vendor: 'intel', architecture: '' });
    expect(gpuLabel(g)).toBe('intel');
    expect(gpuLabel({ vendor: 'nvidia', architecture: 'ampere' })).toBe('nvidia ampere');
  });

  it('reads getters on the prototype (like GPUAdapterInfo) and nothing but vendor and architecture', () => {
    class Info {
      get vendor() {
        return 'nvidia';
      }
      get architecture() {
        return 'ampere';
      }
      get description() {
        return 'NVIDIA GeForce RTX 3060';
      }
      get device() {
        return '0x2504';
      }
    }
    expect(sanitizeGpuInfo(new Info())).toEqual({ vendor: 'nvidia', architecture: 'ampere' });
  });
});

describe('readGpuInfo (worker, after the OCR warm-up)', () => {
  it('reads adapterInfo from the device ORT uses (a GPUDevice or a promise of one)', async () => {
    expect(await readGpuInfo(() => ({ adapterInfo: { vendor: 'nvidia', architecture: 'ampere' } }))).toEqual({ vendor: 'nvidia', architecture: 'ampere' });
    expect(await readGpuInfo(() => Promise.resolve({ adapterInfo: { vendor: 'amd', architecture: 'rdna-3' } }))).toEqual({ vendor: 'amd', architecture: 'rdna-3' });
  });

  it('no device, no adapterInfo, a throwing getter or a rejected promise → null', async () => {
    expect(await readGpuInfo(() => undefined)).toBeNull();
    expect(await readGpuInfo(() => ({}))).toBeNull();
    expect(
      await readGpuInfo(() => {
        throw new Error('no env');
      }),
    ).toBeNull();
    expect(await readGpuInfo(() => Promise.reject(new Error('lost')))).toBeNull();
  });

  it('a device that never arrives does not hold up S2: null after the wait', async () => {
    const t0 = Date.now();
    expect(await readGpuInfo(() => new Promise(() => undefined), 30)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(GPU_INFO_WAIT_MS).toBeLessThanOrEqual(500);
  });

  it('the worker reads it after warm-up and only puts it in the ready message', () => {
    expect(WORKER).toMatch(
      /await warmup\(ocr, m\.warmupWidth, m\.warmupHeight\);\s*const warmupMs = Math\.round\(performance\.now\(\) - t0\);\s*const gpu = await readGpuInfo\(ortWebGpuDevice\);\s*post\(\{ type: 'ready', warmupMs, gpu \}\);/,
    );
    expect(WORKER.match(/readGpuInfo\(/g)).toHaveLength(1);
    // 扣掉 import 路徑和原本的 navigator.gpu 檢查，剩下的只有 const gpu 和 ready 訊息裡的 gpu
    const rest = WORKER.replace("import { readGpuInfo } from './gpu-info';", '').replace('if (!(self.navigator as Navigator & { gpu?: unknown }).gpu) {', '');
    expect(rest.match(/\bgpu\b/g)).toHaveLength(2);
    expect(WORKER.match(/post\(\{[^}]*\bgpu\b/g)).toHaveLength(1);
  });

  it('the pipeline passes it from the ready message to startAnalysisWorker\'s caller and nowhere else', () => {
    const start = slice(PIPELINE, 'export async function startAnalysisWorker(', '\n}\n');
    expect(start).toContain("if (e.data.type === 'ready') resolve({ warmupMs: e.data.warmupMs, gpu: e.data.gpu ?? null });");
    expect(start).toContain('return { worker: w, warmupMs, gpu };');
    const rest = PIPELINE.replace(start, '').replace("import type { GpuInfo } from './gpu-info';", '');
    expect(rest).not.toMatch(/GpuInfo|\.gpu\b|\bgpu:/);
  });
});

describe('the line stays on this screen (egress)', () => {
  it('gpu-info.ts has no way out: no network, storage, messaging, DOM, globals or console', () => {
    const s = strip(src('../src/sender/gpu-info.ts'));
    for (const x of ['fetch', 'send', 'postMessage', 'Storage', 'indexedDB', 'WebSocket', 'RTC', 'console', 'import ', 'document', 'globalThis', 'self.']) {
      expect(s, x).not.toContain(x);
    }
  });

  it('main.ts uses perfGpu only to fill #perf-gpu (not in heartbeats, signaling, telemetry or probes)', () => {
    // 宣告、暖機後的指定、renderPerfGpu 裡讀兩次；多一次就是有別的地方用到
    expect(MAIN.match(/perfGpu/g)).toHaveLength(4);
    expect(MAIN).toContain('let perfGpu: GpuInfo | null = null;');
    expect(MAIN).toContain('perfGpu = started.gpu;');
    const render = slice(MAIN, 'function renderPerfGpu(seconds: string): void {', '\n}\n');
    expect(render).toContain('if (!perfGpu) {\n    line.hidden = true;\n    return;\n  }');
    expect(render).toContain("setCopy(line, 'sender.selfcheck.perf.gpu', { gpu: gpuLabel(perfGpu), seconds });");
    for (const x of ['sig.', 'send(', 'fetch', 'Storage', 'postMessage', 'console', 'globalThis', '__anon', 'dataset']) expect(render, x).not.toContain(x);
  });

  it('modules that send, store or count things never mention it', () => {
    for (const f of [
      '../src/sender/transport.ts',
      '../src/sender/local-telemetry.ts',
      '../src/sender/stop-diag.ts',
      '../src/sender/probe-timeline.ts',
      '../src/sender/mask-probe.ts',
      '../src/shared/protocol.ts',
      '../src/shared/heartbeat.ts',
    ]) {
      expect(strip(src(f)), f).not.toMatch(/\bgpu\b|GpuInfo|adapterInfo|perfGpu|gpuLabel/);
    }
  });
});

describe('S2 item 4: when the line shows', () => {
  it('only after the two too-slow results (perf.busy, perf.fail.slow); pass returns before it', () => {
    expect(MAIN.match(/renderPerfGpu\(/g)).toHaveLength(2); // 定義和唯一的呼叫
    const perf = slice(MAIN, 'async function checkPerf(): Promise<boolean> {', '\n}\n');
    expect(perf).toMatch(
      /if \(ui\.action === 'perf-retry'\) showPerfBusy\(ui\.remaining, seconds\);\s*else selfcheckFail\('perf', ui\.detailKey\);\s*if \(verdict === 'slow'\) renderPerfGpu\(seconds\);\s*return false;/,
    );
    expect(perf.indexOf("if (ui.state === 'pass') {")).toBeGreaterThan(0);
    expect(perf.indexOf("if (ui.state === 'pass') {")).toBeLessThan(perf.indexOf('renderPerfGpu('));
  });

  it('any setCheck hides it first (like data-tone), so a retry or a new check never shows an old line', () => {
    // 12-30：setCheck 的內容搬到 checklist.ts 的 renderCheck
    expect(slice(MAIN, "function setCheck(id: string, state: CheckState, detail = ''): void {", '\n}\n')).toContain('renderCheck(');
    const sc = slice(strip(src('../src/sender/checklist.ts')), "export function renderCheck(li: HTMLElement, state: CheckState, detail = ''): void {", '\n}\n');
    expect(sc).toMatch(/const gpuLine = li\.querySelector<HTMLElement>\('\.checklist__gpu'\);\s*if \(gpuLine\) gpuLine\.hidden = true;/);
  });

  it('#perf-gpu sits in item 4 under the detail: hidden at first, fine print, not an alert or live region', () => {
    const li = slice(HTML, '<li class="checklist__item" data-check="perf"', '</li>');
    expect(li).toContain('<span class="checklist__detail"></span><span class="checklist__gpu fine-print" id="perf-gpu" hidden></span>');
    expect(li).not.toMatch(/role=|aria-live/);
    expect(HTML.match(/id="perf-gpu"/g)).toHaveLength(1);
  });

  it('the copy key exists in both languages with {gpu} and {seconds}', () => {
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const z = (zh as Record<string, string>)['sender.selfcheck.perf.gpu'];
    const e = (en as Record<string, string>)['sender.selfcheck.perf.gpu'];
    expect(z).toBeDefined();
    expect(e).toBeDefined();
    expect(ph(z!)).toEqual(['gpu', 'seconds']);
    expect(ph(e!)).toEqual(['gpu', 'seconds']);
  });
});
