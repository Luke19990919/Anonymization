import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { SCOPE_REASONS, applyScopeV1, explain, toLuma, type Rect, type TextBox } from '@anon/privacy-core';
import { GLYPH_MAX, INK_UNIT_FLOOR, INPUT_RECTS_MODE, INPUT_RECT_RULES, detectInputRects, glyphClass, glyphStats, inkExtent, inputRectModeOf, textUnit, REASON_CODE, type InputRectOpts, type InputRectReject } from '../src/sender/input-rects';

/**
 * v1.8b 輸入框框線偵測（設計 input-rects-design.md，PM 12-19 核准；偏向精確，寧可漏）。
 * 全部是程式畫的合成像素（不用截圖）：底色、框線、圓角、填色，文字用「每 3 px 一條 2 px 的直筆畫」代替。
 */
type RGB = readonly [number, number, number];
const WHITE: RGB = [255, 255, 255];
const GRAY: RGB = [200, 200, 200];
const INK: RGB = [40, 40, 40];

class Canvas {
  readonly rgba: Uint8Array;
  constructor(
    readonly w = 800,
    readonly h = 400,
    bg: RGB = WHITE,
  ) {
    this.rgba = new Uint8Array(w * h * 4);
    this.fill({ x: 0, y: 0, w, h }, bg);
  }
  set(x: number, y: number, c: RGB): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const j = (y * this.w + x) * 4;
    this.rgba[j] = c[0];
    this.rgba[j + 1] = c[1];
    this.rgba[j + 2] = c[2];
    this.rgba[j + 3] = 255;
  }
  fill(r: Rect, c: RGB): this {
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) this.set(x, y, c);
    return this;
  }
  /** 圓角長方形：border = 框線顏色（t px），fill = 內部顏色（省略 = 不填） */
  box(r: Rect, opts: { border?: RGB; fill?: RGB; radius?: number; t?: number }): this {
    const rad = opts.radius ?? 0, t = opts.t ?? 1;
    const inside = (px: number, py: number, q: Rect, rr: number): boolean => {
      if (px < q.x || py < q.y || px >= q.x + q.w || py >= q.y + q.h) return false;
      const nx = Math.min(Math.max(px, q.x + rr), q.x + q.w - 1 - rr);
      const ny = Math.min(Math.max(py, q.y + rr), q.y + q.h - 1 - rr);
      return Math.hypot(px - nx, py - ny) <= rr + 0.5;
    };
    const inner = { x: r.x + t, y: r.y + t, w: r.w - 2 * t, h: r.h - 2 * t };
    for (let y = r.y; y < r.y + r.h; y++)
      for (let x = r.x; x < r.x + r.w; x++) {
        if (!inside(x, y, r, rad)) continue;
        if (opts.border && !inside(x, y, inner, Math.max(0, rad - t))) this.set(x, y, opts.border);
        else if (opts.fill) this.set(x, y, opts.fill);
      }
    return this;
  }
  /** 文字：框裡每 3 px 一條 2 px 寬的直筆畫（上下各留 2 px），回傳 det 框 */
  text(id: string, r: Rect, c: RGB = INK, text = '王小明'): TextBox {
    for (let x = r.x + 1; x < r.x + r.w - 1; x += 3)
      for (let y = r.y + 2; y < r.y + r.h - 2; y++) {
        this.set(x, y, c);
        this.set(x + 1, y, c);
      }
    return { id, text, rect: r, confidence: 0.95, fontPx: r.h };
  }
  detect(boxes: TextBox[], opts: InputRectOpts = {}) {
    return detectInputRects(toLuma(this.rgba, this.w, this.h, 'RGBA'), this.rgba, this.w, this.h, boxes, opts);
  }
}

const near = (a: Rect, b: Rect, tol = 1) => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol && Math.abs(a.w - b.w) <= 2 * tol && Math.abs(a.h - b.h) <= 2 * tol;
const rejectedAs = (s: ReturnType<Canvas['detect']>, ...why: InputRectReject[]) => why.some((k) => (s.rejected[k] ?? 0) > 0);

describe('inputRects: outline inputs are found', () => {
  it('a 1 px gray outline on white, text left-aligned', () => {
    const c = new Canvas();
    const R = { x: 100, y: 100, w: 300, h: 36 };
    c.box(R, { border: GRAY });
    const s = c.detect([c.text('v', { x: 110, y: 108, w: 80, h: 20 })]);
    expect(s.rects).toHaveLength(1);
    expect(near(s.rects[0]!, R)).toBe(true);
    expect(s.rects[0]!.kind).toBe('outline');
  });

  it('rounded corners (r 8) and a pill-shaped search box (r = h/2)', () => {
    const c = new Canvas();
    const A = { x: 100, y: 60, w: 300, h: 36 };
    const B = { x: 100, y: 200, w: 360, h: 36 };
    c.box(A, { border: GRAY, radius: 8 });
    c.box(B, { border: GRAY, radius: 18 });
    const s = c.detect([c.text('a', { x: 112, y: 68, w: 90, h: 20 }), c.text('b', { x: 124, y: 208, w: 90, h: 20 })]);
    expect(s.rects).toHaveLength(2);
    expect(s.rects.some((r) => near(r, A))).toBe(true);
    expect(s.rects.some((r) => near(r, B, 2))).toBe(true);
  });

  it('dark theme: light border on a dark page, light text', () => {
    const c = new Canvas(800, 400, [30, 30, 30]);
    const R = { x: 80, y: 120, w: 320, h: 40 };
    c.box(R, { border: [95, 95, 95] });
    const s = c.detect([c.text('v', { x: 92, y: 130, w: 70, h: 20 }, [225, 225, 225])]);
    expect(s.rects).toHaveLength(1);
    expect(near(s.rects[0]!, R)).toBe(true);
  });

  it('a 1 px border split by the downscale into 2 px at half contrast is still found', () => {
    const c = new Canvas();
    const R = { x: 100, y: 100, w: 300, h: 38 };
    c.box(R, { border: [228, 228, 228], t: 2 });
    const s = c.detect([c.text('v', { x: 112, y: 109, w: 80, h: 20 })]);
    expect(s.rects).toHaveLength(1);
  });

  it('a value split into several det boxes, and dots in a password field, give one input', () => {
    const c = new Canvas();
    const R = { x: 100, y: 100, w: 300, h: 36 };
    c.box(R, { border: GRAY });
    const s = c.detect([c.text('a', { x: 110, y: 108, w: 30, h: 20 }), c.text('b', { x: 148, y: 108, w: 60, h: 20 }), c.text('u', { x: 214, y: 108, w: 40, h: 20 }, INK, '')]);
    expect(s.rects).toHaveLength(1);
  });

  it('an icon at the right end (not a det box) only shortens the input; the value is still inside', () => {
    const c = new Canvas();
    const R = { x: 100, y: 100, w: 300, h: 36 };
    c.box(R, { border: GRAY });
    c.fill({ x: 372, y: 110, w: 16, h: 16 }, [90, 90, 90]);
    const v = c.text('v', { x: 110, y: 108, w: 80, h: 20 });
    const s = c.detect([v]);
    expect(s.rects).toHaveLength(1);
    const r = s.rects[0]!;
    expect(r.x).toBe(100);
    expect(r.x + r.w).toBeGreaterThan(v.rect.x + v.rect.w);
  });

  it('two filled inputs 12 px apart stay two inputs (the gap reaches the top and bottom, so it is not skipped as an icon)', () => {
    const c = new Canvas();
    const A = { x: 100, y: 100, w: 200, h: 40 };
    const B = { x: 312, y: 100, w: 200, h: 40 };
    c.box(A, { fill: [228, 228, 228] });
    c.box(B, { fill: [228, 228, 228] });
    const s = c.detect([c.text('a', { x: 112, y: 110, w: 60, h: 20 }), c.text('b', { x: 324, y: 110, w: 60, h: 20 })]);
    expect(s.rects).toHaveLength(2);
    expect(s.rects.some((r) => near(r, A))).toBe(true);
    expect(s.rects.some((r) => near(r, B))).toBe(true);
  });

  it('a filled input (no border, gray fill on white) is found as filled', () => {
    const c = new Canvas();
    const R = { x: 100, y: 100, w: 300, h: 40 };
    c.box(R, { fill: [228, 228, 228], radius: 4 });
    const s = c.detect([c.text('v', { x: 112, y: 110, w: 80, h: 20 })]);
    expect(s.rects).toHaveLength(1);
    expect(s.rects[0]!.kind).toBe('filled');
  });
});

describe('inputRects: things that are not inputs (precision first)', () => {
  it('a table grid: lines run through the corners → grid', () => {
    const c = new Canvas();
    for (let i = 0; i <= 3; i++) c.fill({ x: 100, y: 80 + i * 36, w: 451, h: 1 }, GRAY);
    for (let j = 0; j <= 3; j++) c.fill({ x: 100 + j * 150, y: 80, w: 1, h: 109 }, GRAY);
    const s = c.detect([c.text('v', { x: 260, y: 124, w: 80, h: 20 })]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'grid')).toBe(true);
  });

  it('a colored button (blue fill, white centered text) → not closed within the left padding, chroma or centered', () => {
    const c = new Canvas();
    c.box({ x: 100, y: 100, w: 200, h: 40 }, { fill: [37, 99, 235], radius: 6 });
    const s = c.detect([c.text('btn', { x: 170, y: 110, w: 60, h: 20 }, WHITE, '登入')]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'notClosed', 'chroma', 'centered')).toBe(true);
  });

  it('a colored button whose text sits close to the left edge is still refused by chroma', () => {
    const c = new Canvas();
    c.box({ x: 100, y: 100, w: 200, h: 40 }, { fill: [37, 99, 235], radius: 6 });
    const s = c.detect([c.text('btn', { x: 112, y: 110, w: 60, h: 20 }, WHITE, '登入')]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'chroma')).toBe(true);
  });

  it('a neutral outline button with centered text → not closed within the left padding, or centered', () => {
    const c = new Canvas();
    c.box({ x: 100, y: 100, w: 200, h: 36 }, { border: GRAY, radius: 6 });
    const s = c.detect([c.text('btn', { x: 170, y: 108, w: 60, h: 20 }, INK, '取消')]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'notClosed', 'centered')).toBe(true);
  });

  it('a narrow neutral button whose centered text is within the left padding → centered', () => {
    const c = new Canvas();
    c.box({ x: 100, y: 100, w: 130, h: 36 }, { border: GRAY, radius: 6 });
    const s = c.detect([c.text('btn', { x: 125, y: 108, w: 80, h: 20 }, INK, 'Submit')]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'centered')).toBe(true);
  });

  it('a square box (checkbox, code cell, icon tile) → size', () => {
    const c = new Canvas();
    c.box({ x: 100, y: 100, w: 36, h: 36 }, { border: GRAY });
    const s = c.detect([c.text('d', { x: 110, y: 108, w: 14, h: 20 }, INK, '7')]);
    expect(s.rects).toEqual([]);
  });

  it('a short box (width < 3 × height) with left-aligned text → size', () => {
    const c = new Canvas();
    c.box({ x: 100, y: 100, w: 100, h: 40 }, { border: GRAY });
    const s = c.detect([c.text('v', { x: 110, y: 110, w: 30, h: 20 }, INK, '12')]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'size')).toBe(true);
  });

  it('a highlight 25 px high around one line (det 20, ink 16): v1.8.1 refused it as size, fix A finds it only in the ink pass (inkOnly; recall unchanged)', () => {
    const c = new Canvas();
    c.box({ x: 100, y: 98, w: 300, h: 25 }, { border: GRAY });
    const s = c.detect([c.text('v', { x: 106, y: 100, w: 80, h: 20 })]);
    // 修正 A 帶來的已知改變（PM 12-31）：minHeightH 是下限類，改乘墨跡高 16 → 25 ≥ 1.3 × 16。v1.8.1 乘 det 高 20 → 25 < 26 → size。
    // 第三案（PM 12-31）：只有墨跡那一輪找得到 → inkOnly，recall（rects）和 v1.8.1 相同；B 要有打字證據才鎖，這一框列入 B 的誤判評估。
    expect(s.rects).toEqual([]);
    expect(s.ink.rects).toHaveLength(1);
    expect(s.ink.rects[0]!.inkOnly).toBe(true);
    expect(near(s.ink.rects[0]!, { x: 100, y: 98, w: 300, h: 25 })).toBe(true);
  });

  it('a tight highlight around one line (height < 1.3 ink heights) → size', () => {
    const c = new Canvas();
    // 框緊貼墨跡上下各 2 px（20 < 1.3 × 16）；det 框在框線內側
    c.box({ x: 100, y: 100, w: 300, h: 20 }, { border: GRAY });
    c.text('v', { x: 106, y: 100, w: 80, h: 20 });
    const s = c.detect([{ id: 'v', text: '王小明', rect: { x: 106, y: 101, w: 80, h: 18 }, confidence: 0.95, fontPx: 18 }]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'size')).toBe(true);
  });

  it('a two-line card inside a border → not closed between the lines, or lines', () => {
    const c = new Canvas();
    c.box({ x: 100, y: 100, w: 400, h: 70 }, { border: GRAY, radius: 6 });
    const s = c.detect([c.text('l1', { x: 112, y: 110, w: 300, h: 20 }), c.text('l2', { x: 112, y: 138, w: 260, h: 20 })]);
    expect(s.rects).toEqual([]);
  });

  it('a zebra-striped table row → grid or lines', () => {
    const c = new Canvas();
    for (let i = 0; i < 6; i++) if (i % 2 === 0) c.fill({ x: 60, y: 60 + i * 36, w: 600, h: 36 }, [224, 224, 224]);
    const boxes = [c.text('a', { x: 70, y: 68, w: 80, h: 20 }), c.text('b', { x: 300, y: 68, w: 80, h: 20 }), c.text('c', { x: 520, y: 68, w: 80, h: 20 })];
    const s = c.detect(boxes);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'grid', 'lines')).toBe(true);
  });

  it('a zebra row with a single text cell → grid (the zebra check alone refuses it)', () => {
    const c = new Canvas();
    for (let i = 0; i < 6; i++) if (i % 2 === 0) c.fill({ x: 60, y: 60 + i * 36, w: 600, h: 36 }, [224, 224, 224]);
    const s = c.detect([c.text('a', { x: 70, y: 68, w: 80, h: 20 })]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'grid')).toBe(true);
  });

  it('a top border with a gap of a third (away from the text) → not closed', () => {
    const c = new Canvas();
    c.box({ x: 100, y: 100, w: 300, h: 36 }, { border: GRAY });
    c.fill({ x: 260, y: 100, w: 100, h: 1 }, WHITE);
    const s = c.detect([c.text('v', { x: 110, y: 108, w: 80, h: 20 })]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'notClosed')).toBe(true);
  });

  it('a stacked label and value inside one bordered box → lines', () => {
    const c = new Canvas();
    // 兩行都要在上下邊的搜尋距離（1.5 字高）內，才會走到單行檢查
    c.box({ x: 100, y: 100, w: 400, h: 52 }, { border: GRAY, radius: 6 });
    const s = c.detect([c.text('l', { x: 112, y: 104, w: 200, h: 20 }, INK, '姓名'), c.text('v', { x: 330, y: 128, w: 70, h: 20 })]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'lines')).toBe(true);
  });

  it('text that starts two text heights in (not left-aligned) → centered', () => {
    const c = new Canvas();
    c.box({ x: 100, y: 100, w: 300, h: 36 }, { border: GRAY });
    const s = c.detect([c.text('v', { x: 140, y: 108, w: 60, h: 20 })]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'centered')).toBe(true);
  });

  it('a bordered list row with a label and a far-away value on one line → lines (not one text run)', () => {
    const c = new Canvas();
    c.box({ x: 100, y: 100, w: 400, h: 36 }, { border: GRAY });
    const s = c.detect([c.text('k', { x: 110, y: 108, w: 80, h: 20 }, INK, '帳號'), c.text('v', { x: 330, y: 108, w: 60, h: 20 }, INK, '1234')]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'lines')).toBe(true);
  });

  it('plain text with no frame around it → no edges', () => {
    const c = new Canvas();
    const s = c.detect([c.text('p', { x: 100, y: 100, w: 300, h: 20 })]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'noEdges')).toBe(true);
  });

  it('a photo-like noisy interior → interior', () => {
    const c = new Canvas();
    const R = { x: 100, y: 100, w: 300, h: 40 };
    c.box(R, { border: GRAY });
    for (let y = 102; y < 138; y++) for (let x = 240; x < 398; x++) c.set(x, y, (x * 7 + y * 13) % 3 === 0 ? [120, 120, 120] : WHITE);
    const s = c.detect([c.text('v', { x: 110, y: 110, w: 80, h: 20 })]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'interior')).toBe(true);
  });

  it('anchors too small or touching the frame edge are skipped; mismatched buffers return nothing', () => {
    const c = new Canvas();
    c.box({ x: 0, y: 0, w: 300, h: 36 }, { border: GRAY });
    expect(c.detect([c.text('e', { x: 1, y: 8, w: 80, h: 20 })]).anchors).toBe(0);
    expect(c.detect([c.text('s', { x: 300, y: 200, w: 10, h: 4 })]).anchors).toBe(0);
    expect(detectInputRects(new Uint8Array(4), c.rgba, c.w, c.h, []).rects).toEqual([]);
  });
});

describe('inputRects: rules and limits', () => {
  it('the numbers in the design (PM 12-19)', () => {
    expect(INPUT_RECT_RULES.minHeightH).toBe(1.3);
    expect(INPUT_RECT_RULES.maxHeightH).toBe(4);
    expect(INPUT_RECT_RULES.minAspect).toBe(3);
    expect(INPUT_RECT_RULES.lineCover).toBe(0.85);
    expect(INPUT_RECT_RULES.maxChroma).toBe(24);
    expect(INPUT_RECT_RULES.minContrast).toBe(8);
  });

  it('a very faint border (below the contrast floor) is missed, not guessed (falls back to v1.8a)', () => {
    const c = new Canvas();
    c.box({ x: 100, y: 100, w: 300, h: 36 }, { border: [250, 250, 250] });
    expect(c.detect([c.text('v', { x: 110, y: 108, w: 80, h: 20 })]).rects).toEqual([]);
  });

  it('cost: 300 anchors of plain text on a 1280×720 frame stay cheap (no frame-wide scan)', () => {
    const c = new Canvas(1280, 720);
    const boxes: TextBox[] = [];
    for (let i = 0; i < 300; i++) boxes.push(c.text(`t${i}`, { x: 20 + (i % 10) * 120, y: 20 + Math.floor(i / 10) * 23, w: 100, h: 16 }));
    const t0 = performance.now();
    const s = c.detect(boxes);
    expect(s.rects).toEqual([]);
    expect(performance.now() - t0).toBeLessThan(200);
  });
});

describe('inputRects: switch and worker wiring (PM 12-19 D1)', () => {
  const worker = readFileSync(resolve(import.meta.dirname, '../src/sender/analysis.worker.ts'), 'utf8');
  const body = worker.slice(worker.indexOf('async function analyze('));

  /** QA 12-31：只有字面值 'add' 開 add；沒設、空字串、認不得的值都是 recall */
  const MODE_CASES: Array<[unknown, string]> = [
    [undefined, 'recall'], ['', 'recall'], ['recall', 'recall'], ['off', 'off'], ['add', 'add'],
    ['ADD ', 'recall'], ['ADD', 'recall'], [' add', 'recall'], ['add ', 'recall'], ['Add', 'recall'], ['yes', 'recall'], ['true', 'recall'],
    ['1', 'recall'], ['Off', 'recall'], ['0', 'recall'], [true, 'recall'], [1, 'recall'], [null, 'recall'],
  ];

  it('VITE_INPUT_RECTS: default recall; only the literal add turns on add; off is off; anything else is recall (QA 12-31)', () => {
    for (const [v, want] of MODE_CASES) expect(inputRectModeOf(v), String(v)).toBe(want);
    expect(INPUT_RECTS_MODE).toBe('recall'); // 測試環境沒設
  });

  it('the build-time constant follows the same rule as inputRectModeOf for every string value', async () => {
    try {
      for (const [v, want] of MODE_CASES) {
        if (typeof v !== 'string') continue;
        vi.stubEnv('VITE_INPUT_RECTS', v);
        vi.resetModules();
        const m = await import('../src/sender/input-rects');
        expect(m.INPUT_RECTS_MODE, JSON.stringify(v)).toBe(want);
      }
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("no other source turns on add: 'add' appears only in the switch, and the worker always passes the mode explicitly", () => {
    const src = readFileSync(resolve(import.meta.dirname, '../src/sender/input-rects.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    const addLines = src.split('\n').filter((l) => l.includes("'add'")).map((l) => l.trim());
    expect(addLines).toEqual([
      "export type InputRectMode = 'add' | 'recall' | 'off';",
      "export const inputRectModeOf = (v: unknown): InputRectMode => (v === 'add' ? 'add' : v === 'off' ? 'off' : 'recall');",
      "export const INPUT_RECTS_MODE: InputRectMode = import.meta.env.VITE_INPUT_RECTS === 'add' ? 'add' : import.meta.env.VITE_INPUT_RECTS === 'off' ? 'off' : 'recall';",
    ]);
    const worker = readFileSync(resolve(import.meta.dirname, '../src/sender/analysis.worker.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(worker).not.toMatch(/'add'|"add"|VITE_INPUT_RECTS/); // worker 只用 INPUT_RECTS_MODE；核心的 inputRectMode ?? 'add' 因此走不到
    expect(worker).toContain('inputRectMode: INPUT_RECTS_MODE }');
  });

  it('computed from this frame right after recognize, inside the try (an error rejects the frame), before the raw pixels are painted over', () => {
    const tryAt = body.indexOf('  try {\n    const d = rctx.getImageData(');
    const call = body.indexOf("if (INPUT_RECTS_MODE !== 'off') {\n        const irScan = detectInputRects(luma, pixels, w, h, boxes, irTrace ? { trace: irTrace } : {});\n        inputRects = irScan.rects;\n        inkRects = irScan.ink.rects;");
    const rec = body.indexOf('const r = await recognize(pixels, luma, w, h, useCache, deadline);');
    const fin = body.indexOf('rctx.fillRect(0, 0, w, h);');
    expect(tryAt).toBeGreaterThan(0);
    expect(rec).toBeGreaterThan(tryAt);
    expect(call).toBeGreaterThan(rec);
    expect(body.indexOf('} catch (e) {', rec)).toBeGreaterThan(call);
    expect(fin).toBeGreaterThan(call);
    expect(body.match(/detectInputRects\(/g)).toHaveLength(1);
  });

  it('cached with the boxes and reused only when the boxes are reused', () => {
    expect(worker).toMatch(/type Cache = \{[^}]*inputRects: readonly InputRect\[\]; inkRects: readonly InkRect\[\] \};/);
    const unchanged = body.slice(body.indexOf('if (unchanged && cache) {'), body.indexOf('} else {', body.indexOf('if (unchanged && cache) {')));
    expect(unchanged).toContain('boxes = cache.boxes;');
    expect(unchanged).toContain('inputRects = cache.inputRects;');
    expect(unchanged).toContain('inkRects = cache.inkRects;');
    expect(body).toContain('if (useCache) cache = { key, pixels, boxes, complete: budgetMasked === 0, notRecognized, incomplete, nonBlankP, inputRects, inkRects };');
  });
});

describe('inputRects probe (measurement builds only: geometry and reject counts, no text)', () => {
  const worker = readFileSync(resolve(import.meta.dirname, '../src/sender/analysis.worker.ts'), 'utf8');
  const pipeline = readFileSync(resolve(import.meta.dirname, '../src/sender/pipeline.ts'), 'utf8');
  const GATE = "import.meta.env.VITE_PERF_PROBE === '1'";

  it('every probeInputRects statement in the worker is behind the VITE_PERF_PROBE constant (removed from production builds)', () => {
    const blockStart = worker.indexOf(`if (${GATE}) {\n      const tp = performance.now();`);
    const blockEnd = worker.indexOf('probeMs = performance.now() - tp;');
    const resetStart = worker.indexOf(`if (${GATE}) {\n    probeRec = undefined;`);
    const resetEnd = worker.indexOf('  }', resetStart);
    expect(blockStart).toBeGreaterThan(0);
    expect(resetStart).toBeGreaterThan(0);
    const bad: string[] = [];
    let seen = 0;
    for (let i = worker.indexOf('probeInputRects'); i >= 0; i = worker.indexOf('probeInputRects', i + 1)) {
      seen++;
      const line = worker.slice(worker.lastIndexOf('\n', i) + 1, worker.indexOf('\n', i));
      const ok = line.startsWith('let probeInputRects: ') || line.includes(GATE) || (i > blockStart && i < blockEnd) || (i > resetStart && i < resetEnd);
      if (!ok) bad.push(line.trim());
    }
    expect(seen).toBeGreaterThanOrEqual(6);
    expect(bad).toEqual([]);
  });

  it('rows are [x, y, w, h, kind] of the input rects (ink rows add rightPadH); counts, per-anchor reasons and pass times come from this frame’s scan, −1 anchors when reused from the cache', () => {
    const set = worker.split('\n').filter((l) => /^\s*probeInputRects = \{ rects: inputRects/.test(l));
    expect(set).toHaveLength(1);
    expect(set[0]!.trim()).toBe("probeInputRects = { rects: inputRects.map((r) => [r.x, r.y, r.w, r.h, r.kind === 'filled' ? 1 : 0]), anchors: probeInputRects?.anchors ?? -1, rejected: probeInputRects?.rejected ?? {}, ...(probeInputRects?.glyph ? { glyph: probeInputRects.glyph } : {}), ink: inkRects.map((r) => [r.x, r.y, r.w, r.h, r.kind === 'filled' ? 1 : 0, r.rightPadH]), ...(probeInputRects?.ms ? { inkAnchors: probeInputRects.inkAnchors, inkRejected: probeInputRects.inkRejected, inkAborted: probeInputRects.inkAborted, ms: probeInputRects.ms, per: probeInputRects.per } : {}), ...(lockRes ? { locks: lockRes.stats.probe } : {}) };");
    expect(worker).toContain(`if (${GATE}) probeInputRects = { rects: [], anchors: irScan.anchors, rejected: irScan.rejected, glyph: glyphStats(luma, w, h, boxes), inkAnchors: irScan.ink.anchors, inkRejected: irScan.ink.rejected, inkAborted: irScan.ink.aborted, ms: [irScan.ink.ms.v181, irScan.ink.ms.ink], per: irTrace };`);
    // 逐錨點的理由只在量測建置收：正式建置 irTrace 是 undefined，detectInputRects 不收 trace
    expect(worker).toContain(`const irTrace: number[][] | undefined = ${GATE} ? [] : undefined;`);
  });

  it('copied into the __anonMasks entry as inputRects, behind the VITE_PERF_PROBE constant; probeInputRects is a check:dist marker', async () => {
    const lines = pipeline.split('\n').filter((l) => l.includes('result.probeInputRects'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`${GATE} && result.probeInputRects ? { inputRects: result.probeInputRects } : {}`);
    const { PROBE_MARKERS } = await import('../scripts/check-dist-probe.mjs');
    expect(PROBE_MARKERS).toContain('probeInputRects');
  });
});

/**
 * D5 聊天輸入列（PM 12-19）：多行的框只在「底部固定、旁邊有送出鈕或圖示」的版型才算，最多 3 行；聊天泡泡不能被當成輸入框。
 * 畫布 800×600，輸入列在下半部。
 */
describe('inputRects D5: chat compose row (2–3 lines, at the bottom, with a send control)', () => {
  const BUBBLE: RGB = [235, 235, 235];
  const BLUE: RGB = [37, 99, 235];

  it('a two-line compose box with a send icon inside at the right is found', () => {
    const c = new Canvas(800, 600);
    const R0 = { x: 60, y: 470, w: 560, h: 80 };
    c.box(R0, { border: GRAY, radius: 8 });
    c.fill({ x: 580, y: 515, w: 24, h: 24 }, [70, 70, 70]);
    const s = c.detect([c.text('l1', { x: 72, y: 482, w: 300, h: 20 }), c.text('l2', { x: 72, y: 506, w: 180, h: 20 })]);
    expect(s.rects).toHaveLength(1);
    expect(near(s.rects[0]!, R0)).toBe(true);
  });

  it('a three-line compose box whose first line fills the width, with a round send button outside on the right, is found', () => {
    const c = new Canvas(800, 600);
    const R0 = { x: 60, y: 470, w: 560, h: 94 };
    c.box(R0, { border: GRAY, radius: 8 });
    c.box({ x: 634, y: 498, w: 36, h: 36 }, { fill: BLUE, radius: 18 });
    const s = c.detect([c.text('l1', { x: 72, y: 482, w: 532, h: 20 }), c.text('l2', { x: 72, y: 506, w: 280, h: 20 }), c.text('l3', { x: 72, y: 530, w: 120, h: 20 })]);
    expect(s.rects).toHaveLength(1);
    expect(near(s.rects[0]!, R0)).toBe(true);
  });

  it('a send word button (送出) to the right also counts', () => {
    const c = new Canvas(800, 600);
    c.box({ x: 60, y: 470, w: 520, h: 80 }, { border: GRAY, radius: 8 });
    c.box({ x: 590, y: 490, w: 70, h: 40 }, { fill: BLUE, radius: 6 });
    const send = c.text('send', { x: 600, y: 500, w: 40, h: 20 }, WHITE, '送出');
    const s = c.detect([c.text('l1', { x: 72, y: 482, w: 300, h: 20 }), c.text('l2', { x: 72, y: 506, w: 180, h: 20 }), send]);
    expect(s.rects).toHaveLength(1);
  });

  it('chat bubbles above the compose row are not inputs (text below them → notBottom); the single-line compose row is still found', () => {
    const c = new Canvas(800, 600);
    c.box({ x: 60, y: 420, w: 320, h: 60 }, { fill: BUBBLE, radius: 12 });
    const compose = { x: 60, y: 520, w: 560, h: 44 };
    c.box(compose, { border: GRAY, radius: 8 });
    c.fill({ x: 585, y: 532, w: 20, h: 20 }, [70, 70, 70]);
    const s = c.detect([
      c.text('b1', { x: 72, y: 428, w: 280, h: 20 }),
      c.text('b2', { x: 72, y: 452, w: 150, h: 20 }),
      c.text('ph', { x: 72, y: 532, w: 120, h: 20 }, [150, 150, 150], '輸入訊息'),
    ]);
    expect(s.rects).toHaveLength(1);
    expect(near(s.rects[0]!, compose)).toBe(true);
    expect(rejectedAs(s, 'notBottom')).toBe(true);
  });

  it('the last bubble at the bottom with nothing to its right → noSend', () => {
    const c = new Canvas(800, 600);
    c.box({ x: 60, y: 500, w: 320, h: 60 }, { fill: BUBBLE, radius: 12 });
    const s = c.detect([c.text('b1', { x: 72, y: 508, w: 280, h: 20 }), c.text('b2', { x: 72, y: 532, w: 150, h: 20 })]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'noSend')).toBe(true);
  });

  it('read ticks inside a bubble are too small to be a send icon → noSend', () => {
    const c = new Canvas(800, 600);
    c.box({ x: 60, y: 500, w: 400, h: 60 }, { fill: BUBBLE, radius: 12 });
    c.fill({ x: 430, y: 540, w: 12, h: 8 }, [70, 70, 70]);
    const s = c.detect([c.text('b1', { x: 72, y: 508, w: 280, h: 20 }), c.text('b2', { x: 72, y: 532, w: 150, h: 20 })]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'noSend')).toBe(true);
  });

  it('an own (blue) bubble at the bottom is not an input', () => {
    const c = new Canvas(800, 600);
    c.box({ x: 380, y: 500, w: 360, h: 60 }, { fill: BLUE, radius: 12 });
    c.fill({ x: 750, y: 518, w: 24, h: 24 }, [70, 70, 70]);
    const s = c.detect([c.text('b1', { x: 392, y: 508, w: 300, h: 20 }, WHITE), c.text('b2', { x: 392, y: 532, w: 150, h: 20 }, WHITE)]);
    expect(s.rects).toEqual([]);
  });

  it('four lines are too many for D5 → lines', () => {
    const c = new Canvas(800, 600);
    c.box({ x: 60, y: 450, w: 560, h: 118 }, { border: GRAY, radius: 8 });
    c.fill({ x: 580, y: 530, w: 24, h: 24 }, [70, 70, 70]);
    const s = c.detect([0, 1, 2, 3].map((i) => c.text(`l${i}`, { x: 72, y: 462 + i * 24, w: 300 - i * 40, h: 20 })));
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'lines')).toBe(true);
  });

  it('the same two-line box with a send icon in the upper half of the frame is not tried (D5 is bottom-only)', () => {
    const c = new Canvas(800, 600);
    c.box({ x: 60, y: 100, w: 560, h: 80 }, { border: GRAY, radius: 8 });
    c.fill({ x: 580, y: 145, w: 24, h: 24 }, [70, 70, 70]);
    const s = c.detect([c.text('l1', { x: 72, y: 112, w: 300, h: 20 }), c.text('l2', { x: 72, y: 136, w: 180, h: 20 })]);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'notBottom', 'noSend')).toBe(false);
  });

  it('D5 rules (PM 12-19)', () => {
    expect(INPUT_RECT_RULES.chatMaxLines).toBe(3);
    expect(INPUT_RECT_RULES.chatBottomFrac).toBe(0.5);
  });
});

describe('inputRects: QA page 29 (game-platform sign-in, zh) at 1920×1080 DPR 1 (PM 12-19)', () => {
  // QA 12-19：DPR 1 下 12 px 標籤被 OCR 讀錯一個字，標籤規則沒對上，帳號值每一幀都沒遮。
  // 結構上的解法是 inputRects：無邊框的深灰填色框，不靠標籤。幾何照 harness 第 27／29 頁（分析影格 = CSS px，s = 1、dpr = 1）。
  const PANEL: RGB = [0x18, 0x1b, 0x22];
  const FIELD: RGB = [0x32, 0x35, 0x3c];
  const ACCENT: RGB = [0x2a, 0xa0, 0xf5];
  const RED: RGB = [0xff, 0x34, 0x34];
  const LIGHT: RGB = [0xe9, 0xec, 0xf0];
  const page = () => {
    const c = new Canvas(1100, 600, PANEL);
    const account = { x: 580, y: 284, w: 400, h: 40 };
    const password = { x: 580, y: 364, w: 400, h: 40 };
    c.box(account, { fill: FIELD, radius: 2 });
    c.box(password, { fill: FIELD, radius: 2 });
    const boxes = [
      c.text('label-account', { x: 580, y: 259, w: 96, h: 18 }, ACCENT, '使用帳戶名稱登人'), // 讀錯一個字的標籤
      c.text('value-account', { x: 590, y: 293, w: 54, h: 22 }, RED, 'qz4417'),
      c.text('label-password', { x: 580, y: 339, w: 26, h: 18 }, LIGHT, '密碼'),
      c.text('dots', { x: 590, y: 372, w: 100, h: 24 }, LIGHT, '••••••••••••'),
    ];
    return { c, boxes, account, password };
  };

  it('the account value box sits in a filled input rect without needing the label', () => {
    const { c, boxes, account } = page();
    const s = c.detect(boxes);
    const hit = s.rects.find((r) => near(r, account, 2));
    expect(hit, JSON.stringify({ rects: s.rects, rejected: s.rejected })).toBeDefined();
    expect(hit!.kind).toBe('filled');
  });

  it('the password field is found too; the labels above make no rect of their own', () => {
    const { c, boxes, account, password } = page();
    const s = c.detect(boxes);
    expect(s.rects.some((r) => near(r, password, 2))).toBe(true);
    expect(s.rects).toHaveLength(2);
    for (const r of s.rects) expect(near(r, account, 2) || near(r, password, 2)).toBe(true);
  });
});

describe('inputRects: stacked filled fields vs zebra stripes (12-19, page 29)', () => {
  const PANEL: RGB = [0x18, 0x1b, 0x22];
  const FIELD: RGB = [0x32, 0x35, 0x3c];
  const LIGHT: RGB = [0xe9, 0xec, 0xf0];

  it('three stacked filled fields, each with a label at the field edge above it: all three are inputs', () => {
    const c = new Canvas(1000, 700, PANEL);
    const fields = [0, 1, 2].map((i) => ({ x: 200, y: 120 + i * 80, w: 400, h: 40 }));
    const boxes: TextBox[] = [];
    fields.forEach((f, i) => {
      c.box(f, { fill: FIELD, radius: 2 });
      boxes.push(c.text(`label${i}`, { x: 200, y: f.y - 25, w: 60, h: 18 }, LIGHT, '欄位'));
      boxes.push(c.text(`value${i}`, { x: 210, y: f.y + 9, w: 70, h: 22 }, LIGHT, 'ab1234'));
    });
    const s = c.detect(boxes);
    for (const f of fields) expect(s.rects.some((r) => near(r, f, 2) && r.kind === 'filled'), JSON.stringify(s)).toBe(true);
    expect(s.rects).toHaveLength(3);
  });

  it('zebra list whose plain rows hold text at the same inset as the striped rows → still grid', () => {
    const c = new Canvas();
    for (let i = 0; i < 6; i++) if (i % 2 === 0) c.fill({ x: 60, y: 60 + i * 36, w: 600, h: 36 }, [224, 224, 224]);
    const boxes = [0, 1, 2, 3, 4, 5].map((i) => c.text(`row${i}`, { x: 70, y: 68 + i * 36, w: 80, h: 20 }));
    const s = c.detect(boxes);
    expect(s.rects).toEqual([]);
    expect(rejectedAs(s, 'grid')).toBe(true);
  });

  it('zebra list with no inner padding (text flush with the stripe edge, plain-row text too) → still grid', () => {
    const c = new Canvas();
    for (let i = 0; i < 6; i++) if (i % 2 === 0) c.fill({ x: 60, y: 60 + i * 36, w: 600, h: 36 }, [224, 224, 224]);
    const boxes = [0, 1, 2, 3, 4, 5].map((i) => c.text(`row${i}`, { x: 62, y: 68 + i * 36, w: 80, h: 20 }));
    const s = c.detect(boxes);
    expect(s.rects).toEqual([]);
  });

  it('rule values', () => {
    expect(INPUT_RECT_RULES.labelAlignH).toBe(0.2);
    expect(INPUT_RECT_RULES.minInnerPadH).toBe(0.4);
  });
});

describe('inputRects: QA page 46 (Windows 11-style reply toast, designer page 03) at DPR 1', () => {
  // QA 12-19 12:12：線上 v1.7c.1 第 46 頁，通知回覆框裡打好的字每一幀都沒遮（Windows 通知卡片偵測不到，P1 在核心）。
  // inputRects 不靠卡片：回覆框是單行、白底灰框、聚焦時底邊藍色，字後面有游標，右邊框外有傳送箭頭。幾何照設計稿 03（卡片 x 1544–1908）。
  const CARD: RGB = [249, 249, 249];
  const BORDER: RGB = [200, 200, 200];
  const FOCUS: RGB = [0, 103, 192];
  const TEXT: RGB = [26, 26, 26];
  const HINT: RGB = [120, 120, 120];
  const replyRow = (opts: { typed: boolean }) => {
    const c = new Canvas(1920, 1080, CARD);
    const R = { x: 1560, y: 760, w: 292, h: 32 };
    c.box(R, { border: BORDER, fill: [255, 255, 255], radius: 4 });
    if (opts.typed) c.fill({ x: R.x + 4, y: R.y + R.h - 2, w: R.w - 8, h: 2 }, FOCUS); // 聚焦的藍色底邊
    const t = opts.typed
      ? c.text('reply', { x: 1570, y: 766, w: 154, h: 20 }, TEXT, '收到，我下午三點前回覆')
      : c.text('hint', { x: 1570, y: 766, w: 70, h: 20 }, HINT, '輸入回覆…');
    if (opts.typed) c.fill({ x: 1727, y: 767, w: 1, h: 18 }, TEXT); // 游標：字後面 3 px 的一條直線
    // 框外右邊的傳送箭頭（簡化成實心三角形）
    for (let y = 0; y < 20; y++) c.fill({ x: 1866, y: 766 + y, w: Math.round(16 - Math.abs(10 - y) * 1.6), h: 1 }, opts.typed ? FOCUS : BORDER);
    return { c, t, R };
  };

  it('the typed reply (caret right after the text) is found as an outline input', () => {
    const { c, t, R } = replyRow({ typed: true });
    const s = c.detect([t]);
    const hit = s.rects.find((r) => near(r, R, 2));
    expect(hit, JSON.stringify({ rects: s.rects, rejected: s.rejected })).toBeDefined();
    expect(hit!.kind).toBe('outline');
  });

  it('the empty reply box with only the hint is found too (whether the hint is masked is core\'s placeholder rule)', () => {
    const { c, t, R } = replyRow({ typed: false });
    const s = c.detect([t]);
    expect(s.rects.some((r) => near(r, R, 2)), JSON.stringify({ rects: s.rects, rejected: s.rejected })).toBe(true);
  });
});

describe('inputRects: a caret is not a side (12-19, page 46)', () => {
  it('a square box whose right border sits 2 px after the text: that border is still the side (it reaches the top and bottom)', () => {
    const c = new Canvas();
    const R = { x: 100, y: 100, w: 120, h: 32 };
    c.box(R, { border: GRAY });
    const s = c.detect([c.text('v', { x: 108, y: 106, w: 108, h: 20 })]);
    expect(s.rects.some((r) => near(r, R, 1)), JSON.stringify(s)).toBe(true);
  });

  it('a caret on the left of a placeholder (empty field, caret at the start) is skipped as well', () => {
    const c = new Canvas();
    const R = { x: 100, y: 100, w: 300, h: 32 };
    c.box(R, { border: GRAY, radius: 4 });
    c.fill({ x: 108, y: 107, w: 1, h: 18 }, INK);
    const s = c.detect([c.text('hint', { x: 111, y: 106, w: 80, h: 20 }, [150, 150, 150])]);
    expect(s.rects.some((r) => near(r, R, 1)), JSON.stringify(s)).toBe(true);
  });

  it('rule value', () => {
    expect(INPUT_RECT_RULES.caretReachH).toBe(0.5);
  });
});

describe('inputRects: caret reach', () => {
  it('a rounded (radius 8) box whose right border is far from the text keeps that border, even though the border misses the rows near the corners', () => {
    const c = new Canvas();
    const R = { x: 100, y: 100, w: 300, h: 36 };
    c.box(R, { border: GRAY, radius: 8 });
    const s = c.detect([c.text('v', { x: 110, y: 108, w: 80, h: 20 })]);
    expect(s.rects.some((r) => near(r, R, 1)), JSON.stringify(s)).toBe(true);
  });
});

describe('inputRects: a real border next to the text is never taken for a caret', () => {
  it('rounded (radius 6) outline box, text 8 px from the left border and 7 px from the right: found', () => {
    const c = new Canvas();
    const R = { x: 100, y: 100, w: 200, h: 32 };
    c.box(R, { border: GRAY, radius: 6 });
    const s = c.detect([c.text('v', { x: 108, y: 106, w: 184, h: 20 })]);
    expect(s.rects.some((r) => near(r, R, 1)), JSON.stringify(s)).toBe(true);
  });

  it('pill-shaped (radius 16) outline box with the text 10 px from the left end (within caret reach): found', () => {
    const c = new Canvas();
    const R = { x: 100, y: 100, w: 240, h: 32 };
    c.box(R, { border: GRAY, radius: 16 });
    // 左右內距不同（左右相同會被當成置中的按鈕，那是另一條規則）
    const s = c.detect([c.text('v', { x: 110, y: 106, w: 140, h: 20 })]);
    expect(s.rects.some((r) => near(r, R, 1)), JSON.stringify(s)).toBe(true);
  });

  it('a short divider 2 text heights right of the text (search box with a category menu) is not skipped like a caret: no rect runs past it', () => {
    const c = new Canvas();
    const R = { x: 100, y: 100, w: 400, h: 36 };
    c.box(R, { border: GRAY, radius: 4 });
    c.fill({ x: 230, y: 108, w: 1, h: 20 }, GRAY);
    const s = c.detect([c.text('v', { x: 110, y: 108, w: 80, h: 20 })]);
    // 分隔線當成右邊（框的上邊穿過這個角，照原本的規則是 grid）；游標的跳過只限文字旁邊 caretReachH 字高內
    expect(s.rects.some((r) => r.x + r.w > 240), JSON.stringify(s)).toBe(false);
    expect(s.rejected.grid ?? 0, JSON.stringify(s)).toBeGreaterThan(0);
  });
});

describe('v1.8b end to end: QA page 29 at DPR 1 → detectInputRects → applyScopeV1 opts (core v1.8a.1)', () => {
  // QA 12-19：1920×1080 DPR 1 時 12 px 的帳號標籤被讀錯一個字，標籤規則沒對上，帳號值每一幀都沒遮。帳號是虛構的合成值。
  const PANEL: RGB = [0x18, 0x1b, 0x22];
  const FIELD: RGB = [0x32, 0x35, 0x3c];
  const ACCENT: RGB = [0x2a, 0xa0, 0xf5];
  const RED: RGB = [0xff, 0x34, 0x34];
  const LIGHT: RGB = [0xe9, 0xec, 0xf0];
  const CTX = { frameWidth: 1100, frameHeight: 600 };
  const build = () => {
    const c = new Canvas(1100, 600, PANEL);
    const account = { x: 580, y: 284, w: 400, h: 40 };
    c.box(account, { fill: FIELD, radius: 2 });
    c.box({ x: 580, y: 364, w: 400, h: 40 }, { fill: FIELD, radius: 2 });
    const boxes = [
      c.text('label-account', { x: 580, y: 259, w: 96, h: 18 }, ACCENT, '使用帳戶名稱登人'),
      c.text('value-account', { x: 590, y: 293, w: 54, h: 22 }, RED, 'qz4417'),
      c.text('label-password', { x: 580, y: 339, w: 26, h: 18 }, LIGHT, '密碼'),
      c.text('dots', { x: 590, y: 372, w: 100, h: 24 }, LIGHT, '••••••••••••'),
    ];
    return { c, boxes, account };
  };
  const scopeOf = (boxes: TextBox[], opts?: Parameters<typeof applyScopeV1>[4]) => {
    const { decisions, page } = explain(boxes, CTX);
    return opts ? applyScopeV1(boxes, decisions, page, CTX, opts) : applyScopeV1(boxes, decisions, page, CTX);
  };
  const geometry = (rects: readonly Rect[]) => rects.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h }));

  // 12-30：核心的標籤容錯（v18a1-label-on-iface）上線後，這一格不用 rects 也會遮（QA 第 29 頁的漏遮由核心先擋）。
  // v1.8b 變成這一格的第二道防線（PM 裁定）：下一個測試確認 add 模式仍把它當成輸入框內容（inputBoxIds）。
  it('without rects, core label tolerance already masks the account value; it is not counted as input content', () => {
    const { boxes } = build();
    const off = scopeOf(boxes);
    expect(off.candidates.some((q) => q.boxId === 'value-account')).toBe(true);
    expect(off.candidates.some((q) => q.reason === SCOPE_REASONS.INPUT_RECT)).toBe(false);
    expect(off.inputBoxIds ?? []).not.toContain('value-account');
  });

  it("add: the account value inside the detected rect is masked and counted as input content; the labels stay readable", () => {
    const { c, boxes, account } = build();
    const rects = geometry(c.detect(boxes).rects);
    expect(rects.some((r) => near(r, account, 2)), JSON.stringify(rects)).toBe(true);
    const add = scopeOf(boxes, { inputRects: rects, inputRectMode: 'add' });
    expect(add.candidates.some((q) => q.boxId === 'value-account'), JSON.stringify(add.candidates)).toBe(true);
    expect(add.inputBoxIds).toContain('value-account');
    for (const id of ['label-account', 'label-password']) expect(add.candidates.some((q) => q.boxId === id), id).toBe(false);
  });

  it("off (no opts, or an empty list) is identical to v1.8a on this page; recall never adds SCOPE_INPUT_RECT", () => {
    const { c, boxes } = build();
    const off = JSON.stringify(scopeOf(boxes));
    expect(JSON.stringify(scopeOf(boxes, {}))).toBe(off);
    expect(JSON.stringify(scopeOf(boxes, { inputRects: [] }))).toBe(off);
    const recall = scopeOf(boxes, { inputRects: geometry(c.detect(boxes).rects), inputRectMode: 'recall' });
    expect(recall.candidates.some((q) => q.reason === SCOPE_REASONS.INPUT_RECT)).toBe(false);
    expect(recall.regions.some((r) => r.kind === 'input')).toBe(false);
  });
});

describe('inkExtent / glyph probe (v1.8b fix A step 1, PM 12-31)', () => {
  const lumaOf = (c: Canvas) => toLuma(c.rgba, c.w, c.h, 'RGBA');

  it('measures the rows that carry ink, not the det box padding', () => {
    const c = new Canvas();
    const t = c.text('a', { x: 100, y: 100, w: 120, h: 26 }); // 筆畫在 y 102..123
    expect(inkExtent(lumaOf(c), c.w, c.h, t.rect)).toEqual({ top: 102, bottom: 123, h: 22, bg: 255 });
  });

  it('a border or underline crossing the det box is not ink (QA raw winA, page 46: det 1558,785,166×26, reply box 1553,784,298×32)', () => {
    const c = new Canvas(1920, 1080, [249, 249, 249]);
    c.box({ x: 1553, y: 784, w: 298, h: 32 }, { border: [43, 108, 212], fill: [255, 255, 255], radius: 4, t: 2 });
    c.fill({ x: 1555, y: 810, w: 294, h: 2 }, [43, 108, 212]); // 底線落在 det 框裡（最壞的情況）
    for (let x = 1564; x < 1718; x += 3) for (let y = 793; y < 807; y++) { c.set(x, y, [26, 26, 26]); c.set(x + 1, y, [26, 26, 26]); }
    const ink = inkExtent(lumaOf(c), c.w, c.h, { x: 1558, y: 785, w: 166, h: 26 });
    expect(ink).toMatchObject({ top: 793, bottom: 806, h: 14 });
  });

  it('no contrast or a degenerate box → null', () => {
    const c = new Canvas();
    expect(inkExtent(lumaOf(c), c.w, c.h, { x: 10, y: 10, w: 50, h: 20 })).toBeNull();
    expect(inkExtent(lumaOf(c), c.w, c.h, { x: 10, y: 10, w: 2, h: 20 })).toBeNull();
  });

  it('glyph classes carry no text: 0 Han, 1 lowercase Latin, 2 digits, 3 other', () => {
    for (const [t, k] of [['收到，我下午三點前回覆', 0], ['王小明', 0], ['search', 1], ["don't stop", 1], ['0912-468-357', 2], ['186,000', 2], ['2026/12/31', 2],
      ['Search', 3], ['ABC', 3], ['報價單v3', 3], ['', 3], ['   ', 3], ['…', 3], ['，', 3]] as const)
      expect(glyphClass(t), t).toBe(k);
  });

  it('glyphStats: [class, det h, ink h] integers only, capped at GLYPH_MAX', () => {
    const c = new Canvas();
    const t = c.text('a', { x: 100, y: 100, w: 120, h: 26 }, INK, '收到');
    expect(glyphStats(lumaOf(c), c.w, c.h, [t])).toEqual([[0, 26, 22]]);
    const many = Array.from({ length: GLYPH_MAX + 5 }, () => t);
    expect(glyphStats(lumaOf(c), c.w, c.h, many)).toHaveLength(GLYPH_MAX);
    for (const row of glyphStats(lumaOf(c), c.w, c.h, [t])) for (const v of row) expect(Number.isInteger(v)).toBe(true);
  });

  it('the worker calls glyphStats only on the VITE_PERF_PROBE line', () => {
    const w = readFileSync(resolve(import.meta.dirname, '../src/sender/analysis.worker.ts'), 'utf8');
    const lines = w.split('\n').filter((l) => /\bglyphStats\(/.test(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.trim().startsWith("if (import.meta.env.VITE_PERF_PROBE === '1') probeInputRects = {")).toBe(true);
  });
});

describe('inputRects fix A: lower bounds in ink height, upper bounds in det height (PM 12-31)', () => {
  /**
   * 實際的 det 框（QA raw），筆畫只畫在 det 框中間 inkH 列（QA 第一批分布：墨跡高／det 高，頁 22–30 DPR 1，去重後）。
   * 每個框都用分布的兩端和中間試：墨跡越矮，det 框的留白越多。
   */
  const inked = (c: Canvas, id: string, det: Rect, inkH: number, col: RGB, text: string, at?: number): TextBox => {
    const top = at ?? det.y + Math.floor((det.h - inkH) / 2);
    for (let x = det.x + 2; x < det.x + det.w - 2; x += 3)
      for (let y = top; y < top + inkH; y++) {
        c.set(x, y, col);
        c.set(x + 1, y, col);
      }
    return { id, text, rect: det, confidence: 0.95, fontPx: det.h };
  };
  /**
   * QA 12-31 全部量測（頁 0–30、42–48、盲測，DPR 1 和 2，去重）：
   * 數字 min 0.13（DPR 2）／0.33（DPR 1）、中位 0.56 ～ 0.64、max 1.00；其他 min 0.04、中位 0.59 ～ 0.65、max 1.00；中文中位 0.59（兩種 DPR 都是）
   */
  const DIGITS = [0.33, 0.56, 1];
  const OTHER = [0.38, 0.65, 1];
  /** 分布最低尾（數字 0.13、其他 0.04、單列墨跡）：墨跡不到 det 框的一成，文字對比（p90）量不到，v1.8.1 和新版都不當錨點 */
  const THIN = { digits: 0.13, other: 0.04 };
  const inkOf = (detH: number, r: number) => Math.max(1, Math.round(r * detH));

  it('textUnit: ink height when measured (never above the det height), det height when not; the floor only raises it', () => {
    expect(textUnit(26, 14, null)).toBe(14);
    expect(textUnit(26, 30, null)).toBe(26);
    expect(textUnit(26, null, null)).toBe(26);
    expect(textUnit(26, 0, null)).toBe(26);
    expect(textUnit(26, 14, 0.5)).toBe(14);
    expect(textUnit(26, 10, 0.5)).toBe(13);
    expect(textUnit(26, 10, 2)).toBe(26);
    expect(textUnit(26, null, 0.5)).toBe(26);
  });

  it('the floor is the median Han ink/det ratio (0.59, PM 12-31) and stays within what page 46 allows (≤ 0.94)', () => {
    expect(INK_UNIT_FLOOR).toBe(0.59);
    expect(INK_UNIT_FLOOR!).toBeLessThanOrEqual(0.94);
    expect(textUnit(26, 14)).toBeCloseTo(15.34, 5);
    expect(textUnit(26, 18)).toBe(18);
    expect(32).toBeGreaterThanOrEqual(INPUT_RECT_RULES.minHeightH * textUnit(26, 14, 0.94));
  });

  it('only the lower bounds use the ink height: the upper-bound numbers are unchanged', () => {
    const src = readFileSync(resolve(import.meta.dirname, '../src/sender/input-rects.ts'), 'utf8');
    const lower = [...src.matchAll(/[\w.]+ \* thInk\b/g)].map((m) => m[0]);
    expect(lower.sort()).toEqual(['2 * thInk', 'R.chatMinWidthH * thInk', 'R.minHeightH * thInk', 'R.minInnerPadH * thInk'].sort());
    for (const k of ['vSearchH', 'leftSearchH', 'maxHeightH', 'chatMaxHeightH', 'chatSearchH', 'maxIconH', 'caretReachH', 'clusterGapH', 'maxLeftPadH', 'labelAlignH', 'chatAlignH', 'chatLineGapH', 'chatBelowH', 'sendReachH', 'sendMinH', 'sendMaxH'])
      expect(src, k).toMatch(new RegExp(`R\\.${k}(\\)| :[^)]*\\))? \\* th\\b`));
  });

  // QA raw winA（v1.8.1，DPR 1）：第 46 頁 c1 回覆框。harness：輸入框 x 1553、iy 784、298×32、圓角 4、打了字時框線 #2b6cd4、
  // 底線 rect(x+18, iy+30, iw-4, 2)；字 14 px 從 iy+8 起；游標 1.5×18 在 iy+7、字後 2 px。det 框 1558,785,166×26（上緣壓在框線上）。
  // QA 12-31 實測：這一列是 [0, 26, 18]，18 包含 det 框裡的游標（1.5×18，從 iy+7 起）；字本身的墨跡約 13–14（同卡片 14 px 的行 26/13、27/14）。
  // 游標會閃：同一個框的墨跡高在 13 和 18 之間跳，兩種都要找得到（caretIn = 游標在 det 框裡）。
  const p46 = (inkH: number, caretIn = false) => {
    const c = new Canvas(1920, 1080, [249, 249, 249]);
    const R = { x: 1553, y: 784, w: 298, h: 32 };
    const BLUE: RGB = [43, 108, 212];
    c.box(R, { border: BLUE, fill: WHITE, radius: 4, t: 2 });
    c.fill({ x: 1555, y: 814, w: 294, h: 2 }, BLUE);
    // 字 14 px 的墨跡約在 793..806；其他墨跡高以同一個中心（800）往上下延伸
    const t = inked(c, 'reply', { x: 1558, y: 785, w: 166, h: 26 }, inkH, [26, 26, 26], '收到，我下午三點前回覆', 800 - Math.ceil(inkH / 2));
    c.fill({ x: caretIn ? 1718 : 1724, y: 791, w: 2, h: 18 }, [26, 26, 26]);
    return { c, t, R };
  };

  for (const [inkH, caretIn] of [[13, false], [14, false], [13, true]] as const) {
    it(`page 46: det 26 in a 32 px box is found in the ink pass (inkOnly) with ${inkH} ink rows${caretIn ? ' and the caret inside the det box (QA: 18)' : ''} (v1.8.1: 32 / 26 < minHeightH → size)`, () => {
      expect(32 / 26).toBeLessThan(INPUT_RECT_RULES.minHeightH);
      const { c, t, R } = p46(inkH, caretIn);
      if (caretIn) expect(inkExtent(toLuma(c.rgba, c.w, c.h, 'RGBA'), c.w, c.h, t.rect)?.h).toBe(18);
      const s = c.detect([t]);
      expect(s.rects, "第一輪（recall）和 v1.8.1 相同").toEqual([]);
      const hit = s.ink.rects.find((r) => near(r, R, 2));
      expect(hit, JSON.stringify({ ink: s.ink })).toBeDefined();
      expect(hit!.kind).toBe('outline');
    });
  }

  // QA 第 46 頁 c1 的真實像素（harness 畫的假資料頁，QA PNG 加 raw 第 244 幀的 det 框，12-31 實測亮度）：
  // 聚焦的 2 px 底線（814–815，亮度 100）疊在 1.5 px 框線上（816，137），底邊 3 列。PNG 不進 repo，這裡照實測亮度畫。
  // scratch 用 QA 的 PNG 跑過：v181 單行 grid、聊天 grid；墨跡那一輪找到 [1554,784,298,31]、rightPadH 4.13。這個夾具要給出一樣的結果。
  const p46real = (bottom: 'thick' | 'double') => {
    const c = new Canvas(1920, 1080, [249, 249, 249]);
    const BLUE: RGB = [43, 108, 212];
    // 亮度 v（100 = 框線藍）：藍色往白色混，混到 luma 約等於 v
    const lv = (v: number): RGB => BLUE.map((k) => Math.round(k + ((255 - k) * (v - 100)) / 155)) as unknown as RGB;
    const px = (x: number, y: number, v: number) => c.set(x, y, v === 249 ? [249, 249, 249] : lv(v));
    c.fill({ x: 1554, y: 785, w: 298, h: 29 }, WHITE);
    for (let x = 1555; x <= 1848; x++) {
      px(x, 783, 137);
      px(x, 784, 139);
      px(x, 814, 100);
      px(x, 815, 100);
      if (bottom === 'thick') px(x, 816, 137);
      else px(x, 817, 100); // 反例：真的雙線，中間隔一列底色（816）
    }
    for (let y = 786; y <= 812; y++) {
      px(1552, y, 212);
      px(1553, y, 100);
      px(1554, y, y <= 787 ? 177 : 216);
    }
    for (let y = 787; y <= 811; y++) {
      px(1851, y, 139);
      px(1852, y, 137);
    }
    // 圓角（實測）
    px(1554, 784, 174); px(1554, 785, 100); px(1553, 813, 137); px(1554, 813, 139); px(1554, 814, 100); px(1554, 815, 174);
    px(1849, 783, 174); px(1849, 784, 100); px(1849, 785, 216); px(1852, 786, 212); px(1852, 812, 174); px(1852, 813, 174);
    for (const [x, y] of [[1850, 784], [1850, 785], [1851, 785], [1851, 786], [1850, 812], [1851, 812], [1850, 813], [1851, 813], [1849, 814], [1850, 814], [1849, 815]] as const) px(x, y, x === 1849 ? 100 : 139);
    if (bottom === 'thick') px(1849, 816, 212);
    const t = inked(c, 'reply', { x: 1558, y: 785, w: 166, h: 26 }, 13, [26, 26, 26], '收到，我下午三點前回覆', 793);
    c.fill({ x: 1718, y: 791, w: 2, h: 18 }, [26, 26, 26]); // 游標，在 det 框裡（QA：墨跡 18 列）
    return { c, t };
  };
  const traceOf = (c: Canvas, t: TextBox) => {
    const trace: number[][] = [];
    const s = c.detect([t], { trace });
    return { s, v181: trace.find((r) => r[5] === 0)!, ink: trace.find((r) => r[5] === 1) };
  };

  it('page 46 real pixels: the focus underline on the stroke makes a 3-row bottom edge; v1.8.1 reads row 816 as a parallel line (grid), the ink pass merges it and finds the input (inkOnly)', () => {
    const { c, t } = p46real('thick');
    const { s, v181, ink } = traceOf(c, t);
    // 第一輪（recall）和 v1.8.1 相同：單行 grid、聊天輸入列也 grid，量到的邊 784..814 × 1554..1851（和 QA PNG 一樣）
    expect(s.rects).toEqual([]);
    expect(v181.slice(4, 11)).toEqual([REASON_CODE.grid, 0, REASON_CODE.grid, 784, 814, 1554, 1851]);
    // 墨跡那一輪：粗邊併成同一條邊 → 找到；單行就成立，沒試聊天（−2）
    expect(ink!.slice(4, 7)).toEqual([0, 1, -2]);
    expect(s.ink.rects).toHaveLength(1);
    const r = s.ink.rects[0]!;
    expect(near(r, { x: 1554, y: 784, w: 298, h: 31 }), JSON.stringify(r)).toBe(true);
    expect(r.kind).toBe('outline');
    expect(r.rightPadH).toBeCloseTo(4.13, 1);
  });

  it('inkDeadline: when time is up the ink pass is abandoned (aborted, no inkOnly rects) and the v1.8.1 pass is unchanged', () => {
    const { c, t } = p46real('thick');
    const full = c.detect([t]);
    let clock = 0;
    const cut = c.detect([t], { inkDeadline: 5, now: () => (clock += 10) });
    expect(cut.ink.aborted).toBe(true);
    expect(cut.ink.rects).toEqual([]);
    expect(cut.ink.anchors).toBe(0);
    expect({ rects: cut.rects, anchors: cut.anchors, rejected: cut.rejected }).toEqual({ rects: full.rects, anchors: full.anchors, rejected: full.rejected });
    expect(full.ink.aborted).toBe(false);
    expect(full.ink.rects).toHaveLength(1);
  });

  it('counter-example: a real double line (one background row between) stays grid in both passes', () => {
    const { c, t } = p46real('double');
    const { s, v181, ink } = traceOf(c, t);
    expect(s.rects).toEqual([]);
    expect(s.ink.rects).toEqual([]);
    expect(v181[4]).toBe(REASON_CODE.grid);
    expect(ink![4]).toBe(REASON_CODE.grid);
  });

  it('counter-example: a table grid (lines through the corners) stays grid in the ink pass too', () => {
    const c = new Canvas();
    for (let i = 0; i <= 3; i++) c.fill({ x: 100, y: 80 + i * 36, w: 451, h: 2 }, GRAY);
    for (let j = 0; j <= 3; j++) c.fill({ x: 100 + j * 150, y: 80, w: 2, h: 110 }, GRAY);
    const { s, v181, ink } = traceOf(c, c.text('v', { x: 260, y: 124, w: 80, h: 20 }));
    expect(s.rects).toEqual([]);
    expect(s.ink.rects).toEqual([]);
    expect(v181[4]).toBe(REASON_CODE.grid);
    expect(ink![4]).toBe(REASON_CODE.grid);
  });

  it('page 46: ink is measured inside the det box even though its top row is the border', () => {
    const { c, t } = p46(14);
    expect(inkExtent(toLuma(c.rgba, c.w, c.h, 'RGBA'), c.w, c.h, t.rect)).toMatchObject({ top: 793, bottom: 806, h: 14 });
  });

  // 「v1.8.1 找得到的框，新版也要找得到」（PM 12-31 第 3 點）：QA raw u2230d1A（DPR 1）的實際幾何
  // 第 22 頁圖形驗證碼欄：harness box('圖形驗證碼', 506, 210) = 96,532,210×44、圓角 6、框線 #cfd6df、白色卡片；值 18 px #e00000；det 框 104,539,51×26
  for (const r of DIGITS) {
    it(`page 22 captcha field (det 26 in 44) stays found with ink/det ${r}`, () => {
      const c = new Canvas(1920, 1080, WHITE);
      const R = { x: 96, y: 532, w: 210, h: 44 };
      c.box(R, { border: [207, 214, 223], fill: WHITE, radius: 6 });
      const t = inked(c, 'v', { x: 104, y: 539, w: 51, h: 26 }, inkOf(26, r), [224, 0, 0], '5829');
      const s = c.detect([t]);
      expect(s.rects.some((q) => near(q, R, 2)), JSON.stringify({ rects: s.rects, rejected: s.rejected })).toBe(true);
    });
  }

  // 第 29 頁帳號欄：harness rrect(LX, 284, FW, 40, 2, field) = 580,284,400×40 填色 #32353c、底 #181b22；det 框 587,291,58×24
  for (const r of OTHER) {
    it(`page 29 account field (filled, det 24 in 40) stays found with ink/det ${r}`, () => {
      const c = new Canvas(1100, 600, [0x18, 0x1b, 0x22]);
      const R = { x: 580, y: 284, w: 400, h: 40 };
      c.box(R, { fill: [0x32, 0x35, 0x3c], radius: 2 });
      const t = inked(c, 'v', { x: 587, y: 291, w: 58, h: 24 }, inkOf(24, r), [0xff, 0x34, 0x34], 'qz4417');
      const s = c.detect([t]);
      const hit = s.rects.find((q) => near(q, R, 2));
      expect(hit, JSON.stringify({ rects: s.rects, rejected: s.rejected })).toBeDefined();
      expect(hit!.kind).toBe('filled');
    });
  }

  // 密碼圓點（第 29 頁）：det 框 591,378,64×9，框 580,364,400×40。v1.8.1 也找不到（40 > maxHeightH × 9）；上限照舊用 det 高，所以結果不變
  for (const r of OTHER) {
    it(`page 29 password dots (det 9 in a 40 px box): not found, same as v1.8.1 (ink/det ${r})`, () => {
      const c = new Canvas(1100, 600, [0x18, 0x1b, 0x22]);
      c.box({ x: 580, y: 364, w: 400, h: 40 }, { fill: [0x32, 0x35, 0x3c], radius: 2 });
      const t = inked(c, 'dots', { x: 591, y: 378, w: 64, h: 9 }, inkOf(9, r), [0xe9, 0xec, 0xf0], '');
      expect(c.detect([t]).rects).toEqual([]);
    });
  }

  // 掃描的外界和 v1.8.1 相同（det 框外 reach 列）：小寫拉丁（QA 12-31：detH 中位 10、墨跡比 min 0.40）在內距較大的框裡，
  // 框邊離 det 框 14 列（≤ 1.5 × 10），離墨跡 17 列。外界若只從墨跡算，這一框會弄丟。
  it('lowercase Latin (det 10, ink 4) with the border 14 rows past the det box: found by v1.8.1 and still found', () => {
    const c = new Canvas();
    const R = { x: 100, y: 86, w: 300, h: 38 };
    c.box(R, { border: GRAY, radius: 4 });
    const t = inked(c, 'v', { x: 110, y: 100, w: 60, h: 10 }, 4, INK, 'search');
    const s = c.detect([t]);
    expect(s.rects.some((r) => near(r, R, 1)), JSON.stringify({ rects: s.rects, rejected: s.rejected })).toBe(true);
  });

  it('the thinnest ink in the distribution gives no anchor, same as v1.8.1 (text contrast is the p90 over the det box)', () => {
    const a = new Canvas(1920, 1080, WHITE);
    a.box({ x: 96, y: 532, w: 210, h: 44 }, { border: [207, 214, 223], fill: WHITE, radius: 6 });
    expect(a.detect([inked(a, 'v', { x: 104, y: 539, w: 51, h: 26 }, inkOf(26, THIN.digits), [224, 0, 0], '5829')]).anchors).toBe(0);
    const b = new Canvas(1100, 600, [0x18, 0x1b, 0x22]);
    b.box({ x: 580, y: 284, w: 400, h: 40 }, { fill: [0x32, 0x35, 0x3c], radius: 2 });
    expect(b.detect([inked(b, 'v', { x: 587, y: 291, w: 58, h: 24 }, inkOf(24, THIN.other), [0xff, 0x34, 0x34], 'qz4417')]).anchors).toBe(0);
    const { c, t } = p46(1);
    expect(c.detect([t]).anchors).toBe(0);
  });

  it('a det box with no measurable ink falls back to the det height (same as v1.8.1)', () => {
    const c = new Canvas();
    const R = { x: 100, y: 100, w: 300, h: 36 };
    c.box(R, { border: GRAY });
    // 每一列都是滿版的墨跡（≥ lineCover）→ inkExtent 當成框線，量不到墨跡
    c.fill({ x: 110, y: 110, w: 80, h: 16 }, INK);
    const t: TextBox = { id: 'v', text: '王小明', rect: { x: 110, y: 108, w: 80, h: 20 }, confidence: 0.95, fontPx: 20 };
    expect(inkExtent(toLuma(c.rgba, c.w, c.h, 'RGBA'), c.w, c.h, t.rect)).toBeNull();
    expect(c.detect([t]).rects.some((r) => near(r, R, 1))).toBe(true);
  });
});
