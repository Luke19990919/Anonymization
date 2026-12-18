import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { probeTimeline } from '../src/sender/probe-timeline';
import { unguarded } from './helpers/probe-guard';

// 量測建置限定的時間點（PM／QA 12-18 逾時調查）：worker 外的 gap 拆成 bitmap、postMessage、排隊、worker、回傳、主執行緒

const src = (f: string) => readFileSync(new URL(`../src/sender/${f}`, import.meta.url), 'utf8');
describe('probe timeline (probe builds only)', () => {
  it('turns main-thread and worker clocks into "ms after capture"', () => {
    const origin = 1_000_000;
    const tl = probeTimeline(100, origin, 130, { post: 131, msg: 1500, lag: 12.34 }, { in: origin + 140, built: origin + 1460 }, 1200, 1502, 1510, true);
    expect(tl).toEqual({ bmp: 30, post: 31, wIn: 40, wDone: 1240, wBuilt: 1360, msg: 1400, gate: 1402, drawn: 1410, lag: 12.3, hidden: true });
  });
  it('without worker times (old worker, early failure) the worker fields are left out; negative lag is 0', () => {
    const tl = probeTimeline(0, 0, 5, { post: 6, msg: 50, lag: -3 }, undefined, undefined);
    expect(tl).toEqual({ bmp: 5, post: 6, msg: 50, lag: 0 });
    expect(probeTimeline(0, 0, 5, { post: 6, msg: 50, lag: 0 }, { in: Number.NaN, built: 1 }, 10).wIn).toBeUndefined();
  });
  it('every use in the pipeline and the worker is behind the VITE_PERF_PROBE constant', () => {
    const pipeline = src('pipeline.ts');
    const worker = src('analysis.worker.ts');
    for (const needle of ['probeTimeline(', '__anonLate', 'probeClock', 'probeStages', 'this.probeWait = ', 'postAt = lastTick = now', 'lag = Math.max(lag']) expect(unguarded(pipeline, needle), needle).toEqual([]);
    for (const needle of ['probeClock', 'probeStages']) expect(unguarded(worker, needle).filter((l) => !l.startsWith('let probeStages: ')), needle).toEqual([]);
    expect(pipeline.match(/probeTimeline\(/g)!.length).toBeGreaterThanOrEqual(5);
  });
  it('the worker takes its "built" time after probeBoxes and probeMasks are built (last field of the message)', () => {
    const w = src('analysis.worker.ts');
    const masks = w.indexOf('? { probeMasks: r.masks.map(');
    const clock = w.indexOf('{ probeClock: { in: performance.timeOrigin + t0, built: performance.timeOrigin + performance.now() } }', masks);
    expect(masks).toBeGreaterThan(0);
    expect(clock).toBeGreaterThan(masks);
    expect(w.slice(clock, w.indexOf('[r.bitmap],', clock))).toMatch(/^[^\n]*\n {6}\},\n {6}$/);
  });
  it('light probe (VITE_PERF_LIGHT=1): no probeBoxes / probeMasks / __anonMasks / red check, timing stays; harness sees PERF_LIGHT', async () => {
    const w = src('analysis.worker.ts');
    const p = src('pipeline.ts');
    expect(w).toContain("const LIGHT = import.meta.env.VITE_PERF_PROBE === '1' && import.meta.env.VITE_PERF_LIGHT === '1';");
    expect(w).toContain("const PROBE_MODE = LIGHT ? 'PERF_LIGHT' : NOTEXT ? 'PERF_NOTEXT' : 'full';");
    expect(w).toContain('{ probeBoxes: LIGHT ? [] : lastBoxes.map(probeBoxRow), probeMode: PROBE_MODE }');
    expect(w).toContain("...(import.meta.env.VITE_PERF_PROBE === '1' && !LIGHT\n          ? { probeMasks: r.masks.map(");
    expect(p).toContain("const probeLight = import.meta.env.VITE_PERF_PROBE === '1' && import.meta.env.VITE_PERF_LIGHT === '1';");
    expect(p).toContain("if (probeLight) (globalThis as { __anonProbeMode?: string }).__anonProbeMode = 'PERF_LIGHT';");
    expect(p).toContain('if (perfProbe && !probeLight)\n        (globalThis as { __anonMasks?: unknown[] }).__anonMasks = [');
    expect(p).toContain('if (perfProbe && !probeLight) probeRedCheck(this.ctx, result, frame.frameId);');
    expect(p.match(/probeRedCheck\(this\.ctx/g)).toHaveLength(1);
    // 計時不受影響：tl、stages 的寫入沒有 probeLight 條件
    expect(p).not.toMatch(/probeLight[^\n]*probeTimeline\(/);
    const { PROBE_MARKERS } = await import('../scripts/check-dist-probe.mjs');
    expect(PROBE_MARKERS).toContain('PERF_LIGHT');
  });
  it('probeClock and probeStages are check:dist markers', async () => {
    const { PROBE_MARKERS } = await import('../scripts/check-dist-probe.mjs');
    expect(PROBE_MARKERS).toContain('probeClock');
    expect(PROBE_MARKERS).toContain('probeStages');
  });
});
