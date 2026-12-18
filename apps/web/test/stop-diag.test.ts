import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../src/copy/en.json';
import zh from '../src/copy/zh-TW.json';
import { RECENT_HIDDEN_MS, StopDiagRecorder } from '../src/sender/stop-diag';

// 停止畫面的診斷行（PM 12-18；ui-spec S7、S8，sender.diag.*）。三個數字以停止那一刻還在處理的那一幀為準，沒有就用最後完成的幀。

describe('StopDiagRecorder: what the S7 / S8 line says', () => {
  it('no worker result yet (first-frame timeout): no line', () => {
    const d = new StopDiagRecorder();
    d.captured(0);
    d.scaled(5);
    d.stop(15_000);
    expect(d.diag).toBeNull();
  });

  it('stopped while scaling (capture stuck): capture runs to the stop, analysis is the last reported, no wait', () => {
    const d = new StopDiagRecorder();
    d.captured(0);
    d.scaled(4);
    d.analysed(1200);
    d.finished(1300);
    d.captured(10_000);
    d.stop(12_470);
    expect(d.diag).toEqual({ captureMs: 2470, analysisMs: 1200, waitMs: 0, background: false });
  });

  it('stopped while waiting for the worker: the time beyond capture + usual analysis is the wait', () => {
    const d = new StopDiagRecorder();
    d.captured(0);
    d.scaled(3);
    d.analysed(1200);
    d.finished(1250);
    d.captured(2000);
    d.scaled(2005);
    d.stop(4470);
    expect(d.diag).toEqual({ captureMs: 5, analysisMs: 1200, waitMs: 1265, background: false });
  });

  it('stopped between frames (e.g. connection lost): the last finished frame', () => {
    const d = new StopDiagRecorder();
    d.captured(0);
    d.scaled(4);
    d.analysed(1150);
    d.finished(1300);
    d.stop(9000);
    expect(d.diag).toEqual({ captureMs: 4, analysisMs: 1150, waitMs: 146, background: false });
  });

  it('a frame discarded as overdue right after scaling is finished without an analysis of its own', () => {
    const d = new StopDiagRecorder();
    d.captured(0);
    d.scaled(2);
    d.analysed(1100);
    d.finished(1200);
    d.captured(2000);
    d.scaled(4600); // 縮圖本身就逾期
    d.finished(4600);
    d.stop(4700);
    expect(d.diag).toEqual({ captureMs: 2600, analysisMs: 1100, waitMs: 0, background: false });
  });

  it('background: hidden at the stop, or hidden within RECENT_HIDDEN_MS before it', () => {
    const run = (events: Array<[boolean, number]>, stopAt: number) => {
      const d = new StopDiagRecorder();
      for (const [h, at] of events) d.visibility(h, at);
      d.captured(0);
      d.analysed(1000);
      d.finished(1100);
      d.stop(stopAt);
      return d.diag!.background;
    };
    expect(run([[false, 0]], 20_000)).toBe(false);
    expect(run([[false, 0], [true, 5000]], 20_000)).toBe(true);
    expect(run([[false, 0], [true, 5000], [false, 20_000 - RECENT_HIDDEN_MS]], 20_000)).toBe(true);
    expect(run([[false, 0], [true, 5000], [false, 20_000 - RECENT_HIDDEN_MS - 1]], 20_000)).toBe(false);
    expect(run([[true, 0]], 20_000)).toBe(true);
    expect(RECENT_HIDDEN_MS).toBe(5000);
  });

  it('only the first stop counts; numbers are whole, non-negative ms', () => {
    const d = new StopDiagRecorder();
    d.captured(0.4);
    d.scaled(3.6);
    d.analysed(1199.5);
    d.stop(1000.2);
    expect(d.diag).toEqual({ captureMs: 3, analysisMs: 1200, waitMs: 0, background: false });
    d.visibility(true, 1001);
    d.stop(9000);
    expect(d.diag).toEqual({ captureMs: 3, analysisMs: 1200, waitMs: 0, background: false });
  });

  it('holds only times and one boolean (local telemetry: nothing from the screen, nothing sent or stored)', () => {
    const d = new StopDiagRecorder();
    d.captured(0);
    d.analysed(1);
    d.stop(2);
    expect(Object.keys(d.diag!).sort()).toEqual(['analysisMs', 'background', 'captureMs', 'waitMs']);
    const src = readFileSync(new URL('../src/sender/stop-diag.ts', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    for (const s of ['fetch', 'send', 'postMessage', 'Storage', 'indexedDB', 'sendBeacon', 'import ', 'document', 'globalThis']) expect(src).not.toContain(s);
  });
});

const PIPELINE = readFileSync(new URL('../src/sender/pipeline.ts', import.meta.url), 'utf8');
const MAIN = readFileSync(new URL('../src/sender/main.ts', import.meta.url), 'utf8');
const HTML = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const slice = (s: string, a: string, b: string) => {
  const i = s.indexOf(a);
  expect(i).toBeGreaterThanOrEqual(0);
  return s.slice(i, s.indexOf(b, i + a.length));
};

describe('diag line wiring (static)', () => {
  it('pipeline records capture, scale, analysis and the end of each frame, and freezes the numbers in stop()', () => {
    const order = [
      'capturedAt = performance.now();',
      'this.diag.captured(capturedAt);',
      'bitmap = b;\n          this.diag.scaled(performance.now());',
      '        this.stall.end();\n        this.diag.finished(performance.now());',
      'const result = await this.analyze(frame.frameId, bitmap, dpiScale, capturedAt);',
      "if (result?.type === 'sanitized') this.diag.analysed(result.analysisMs);",
      'if (result !== null) this.diag.finished(performance.now());',
    ];
    let at = -1;
    for (const s of order) {
      const i = PIPELINE.indexOf(s);
      expect(i, s).toBeGreaterThan(at);
      at = i;
    }
    const stop = slice(PIPELINE, '  stop(): void {', '\n  }\n');
    expect(stop.indexOf('this.diag.stop(performance.now());')).toBeGreaterThan(stop.indexOf('this.running = false;'));
    expect(stop.indexOf('this.diag.stop(performance.now());')).toBeLessThan(stop.indexOf('for (const t of this.raw.getTracks()) t.stop();'));
    expect(stop).toContain("document.removeEventListener('visibilitychange', this.onVisibility);");
    expect(PIPELINE).toContain("document.addEventListener('visibilitychange', this.onVisibility);");
  });

  it('main fills the line before showing S7 / S8, from the numbers taken at pipeline.stop(); nowhere else', () => {
    expect(MAIN.match(/renderDiag\('/g)).toHaveLength(2);
    expect(MAIN).toMatch(/renderDiag\('terminated', diag\);\n\s*showScreen\('terminated'\);/);
    expect(MAIN).toMatch(/renderDiag\('lost', diag\);\n\s*showScreen\('lost'\);/);
    const stopAll = slice(MAIN, 'function stopAll(', '\n}\n');
    expect(stopAll.indexOf('const diag = pipeline?.stopDiag() ?? null;')).toBeGreaterThan(stopAll.indexOf('pipeline?.stop();'));
    expect(stopAll.indexOf('const diag = pipeline?.stopDiag() ?? null;')).toBeLessThan(stopAll.indexOf('pipeline = null;'));
    const render = slice(MAIN, 'function renderDiag(', '\n}\n');
    // 沒有數字 → 整組不顯示；{page} 用和所在那一行相同的語言
    expect(render).toContain('box.hidden = d === null;');
    expect(render).toContain("t('sender.diag.line', { ...nums, page: t(page) })");
    expect(render).toContain("tEn('sender.diag.line', { ...nums, page: tEn(page) ?? '' })");
    for (const s of ['sig', 'send(', 'fetch', 'Storage', 'postMessage']) expect(render).not.toContain(s);
  });

  it('S7: role="alert" is on the reason / tip box only, the title is described by the lead, the diag lines sit outside the alert (designer 12-18 (A))', () => {
    const s7 = slice(HTML, '<section class="screen" data-screen="terminated"', '</section>');
    expect(s7.split('\n')[0]).not.toContain('role="alert"');
    expect(s7.match(/role="alert"/g)).toHaveLength(1);
    expect(s7).toContain('<div class="alert" data-tone="warning" role="alert">');
    expect(s7).toContain('id="s7-title" tabindex="-1" aria-describedby="terminated-lead"');
    expect(s7).toContain('id="terminated-lead"');
    const alertBox = slice(s7, '<div class="alert" data-tone="warning" role="alert">', '</div>');
    expect(alertBox).not.toContain('diag');
    // 一次性連結的說明（PM 12-18 A）在卡片之後、診斷行之前（end-screens-newlink.test.ts）
    expect(s7.indexOf('<div id="terminated-diag" hidden>')).toBeGreaterThan(s7.indexOf('data-copy="sender.newLink.text"'));
    expect(s7.indexOf('data-copy="sender.newLink.text"')).toBeGreaterThan(s7.indexOf('sender.stopped.summary.noRecording'));
    const s8 = slice(HTML, '<section class="screen" data-screen="lost"', '</section>');
    expect(s8).not.toContain('role="alert"');
    expect(s8.indexOf('<div id="lost-diag" hidden>')).toBeGreaterThan(s8.indexOf('sender.stopped.summary.noRecording'));
    expect(s8.indexOf('<div id="lost-diag" hidden>')).toBeGreaterThan(s8.indexOf('data-copy="sender.newLink.text"'));
    expect(s7.indexOf('<div id="terminated-diag" hidden>')).toBeLessThan(s7.indexOf('<div class="screen__actions">'));
    expect(s8.indexOf('<div id="lost-diag" hidden>')).toBeLessThan(s8.indexOf('<div class="screen__actions">'));
    for (const id of ['terminated-diag-label', 'terminated-diag-line', 'lost-diag-label', 'lost-diag-line']) expect(HTML).toContain(`<p class="fine-print" id="${id}"></p>`);
  });

  it('the four sender.diag keys exist in both languages with the same placeholders', () => {
    for (const k of ['sender.diag.label', 'sender.diag.line', 'sender.diag.page.front', 'sender.diag.page.back']) {
      expect(zh).toHaveProperty([k]);
      expect(en).toHaveProperty([k]);
    }
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    expect(ph((zh as Record<string, string>)['sender.diag.line']!)).toEqual(['analysisMs', 'captureMs', 'page', 'waitMs']);
    expect(ph((en as Record<string, string>)['sender.diag.line']!)).toEqual(['analysisMs', 'captureMs', 'page', 'waitMs']);
  });
});
