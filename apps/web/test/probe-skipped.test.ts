/**
 * 量測建置的 __anonPerf 欄位（QA 12-18）：
 * - skippedRects：rec 沒跑過的框的幾何（量 nosplit 鄰框範圍要知道切不開的框在哪）；
 * - scope：worker 的 probeScope（v1 範圍計數與 loginPage），之前只在 worker 訊息裡、沒有抄進 __anonPerf。
 * 兩者都只在量測建置存在，也都沒有文字。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const worker = readFileSync(new URL('../src/sender/analysis.worker.ts', import.meta.url), 'utf8');
const pipeline = readFileSync(new URL('../src/sender/pipeline.ts', import.meta.url), 'utf8');
const GATE = "import.meta.env.VITE_PERF_PROBE === '1'";

describe('skippedRects（量測建置：rec 沒跑過的框的幾何）', () => {
  it('every probeSkipped statement in the worker is behind the VITE_PERF_PROBE constant (removed from production builds)', () => {
    const blockStart = worker.indexOf(`if (${GATE}) {\n      const tp = performance.now();`);
    const blockEnd = worker.indexOf('probeMs = performance.now() - tp;');
    expect(blockStart).toBeGreaterThan(0);
    const bad: string[] = [];
    let i = worker.indexOf('probeSkipped');
    let seen = 0;
    while (i >= 0) {
      seen++;
      const lineStart = worker.lastIndexOf('\n', i) + 1;
      const line = worker.slice(lineStart, worker.indexOf('\n', i));
      const ok = /^let probeSkipped: number\[\]\[\] \| undefined;$/.test(line) || line.includes(GATE) || (i > blockStart && i < blockEnd);
      if (!ok) bad.push(line.trim());
      i = worker.indexOf('probeSkipped', i + 1);
    }
    expect(seen).toBeGreaterThanOrEqual(4);
    expect(bad).toEqual([]);
  });

  it('each row is geometry only: [x, y, w, h, fontPx] of the notRecognized boxes (no text, no confidence, no id)', () => {
    const set = worker.split('\n').filter((l) => /^\s*probeSkipped = /.test(l));
    expect(set).toHaveLength(1);
    expect(set[0]!.trim()).toBe('probeSkipped = boxes.filter((b) => notRecognized.has(b.id)).map((b) => [b.rect.x, b.rect.y, b.rect.w, b.rect.h, b.fontPx ?? b.rect.h]);');
  });
});

describe('__anonPerf 的 skippedRects 與 scope（pipeline）', () => {
  const uses = (needle: string) => pipeline.split('\n').filter((l) => l.includes(needle));
  it('skippedRects is copied on held and released frames, each behind the VITE_PERF_PROBE constant', () => {
    const lines = uses('{ skippedRects: ');
    expect(lines).toHaveLength(2);
    for (const l of lines) {
      expect(l).toContain(GATE);
      expect(l).toContain('{ skippedRects: result.probeSkipped }');
    }
  });
  it('scope is copied from the worker probeScope only (counts and loginPage), each behind the VITE_PERF_PROBE constant', () => {
    const lines = uses('{ scope: ');
    expect(lines).toHaveLength(2);
    for (const l of lines) {
      expect(l).toContain(GATE);
      expect(l).toContain('{ scope: result.probeScope }');
    }
    // 值本身帶 probeScope（已是 check:dist 標記）：這兩行若留在正式建置，check:dist 會擋下
    expect(uses('result.probeScope').every((l) => l.includes(GATE))).toBe(true);
  });
  it('probeSkipped, skippedRects and probeScope are check:dist markers', async () => {
    const { PROBE_MARKERS } = await import('../scripts/check-dist-probe.mjs');
    for (const m of ['probeSkipped', 'skippedRects', 'probeScope']) expect(PROBE_MARKERS).toContain(m);
  });
});
