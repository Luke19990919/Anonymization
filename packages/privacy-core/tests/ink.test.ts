import { describe, expect, it } from 'vitest';
import {
  InkError,
  MaskPlanningError,
  defaultMaxExpandPx,
  defaultMinGapPx,
  INK_THRESHOLD_DEFAULT,
  planMasks,
  pxPerPt,
  refineToInk,
  resolveInkSourceRegion,
  resolveSpanCut,
  type Candidate,
  type Category,
  type CharBox,
  type FrameSize,
  type Rect,
  type TextBox,
  type TextSpan,
} from '../src/index.js';
import { HEAVY, loadVector } from './helpers.js';
import { type Scene, randomRefineCase, randomSpanPlanCase, renderScene } from './inkScenes.js';

type V = {
  frame: FrameSize;
  refine: { name: string; scene: Scene; rect: Rect; opts?: object; expect: { rect: Rect; status: string } }[];
  spanCut: {
    name: string;
    scene: Scene;
    box: Rect;
    approxX: number;
    side: 'start' | 'end';
    expect: { x: number; gap: { start: number; end: number } } | null;
  }[];
  plan: {
    name: string;
    dpiScale: number;
    scene: Scene;
    boxes: { id: string; text: string; rect: Rect; chars?: CharBox[]; inkStatus?: 'OK' | 'INK_UNRESOLVED' }[];
    candidates: { boxId: string; category: Category; span?: TextSpan }[];
    expect: { masks: { rect: Rect; sourceBoxIds: string[]; categories: Category[] }[] };
  }[];
};

const V = loadVector<V>('geometry/ink-refine.json');

const toBox = (b: V['plan'][number]['boxes'][number]): TextBox => ({ confidence: 1, fontPx: b.rect.h, ...b });
const toCand = (c: V['plan'][number]['candidates'][number]): Candidate => ({ ...c, reason: 'TEST', confidence: 1 });

describe('refineToInk — test vectors（手算）', () => {
  for (const c of V.refine) {
    it(c.name, () => {
      expect(refineToInk(c.rect, renderScene(c.scene, V.frame), V.frame, c.opts)).toEqual(c.expect);
    });
  }
});

describe('resolveSpanCut — test vectors（手算）', () => {
  for (const c of V.spanCut) {
    it(c.name, () => {
      expect(resolveSpanCut(c.box, renderScene(c.scene, V.frame), V.frame, c.approxX, c.side)).toEqual(c.expect);
    });
  }
});

describe('planMasks(ink) — test vectors（手算）', () => {
  for (const c of V.plan) {
    it(c.name, () => {
      const masks = planMasks(c.boxes.map(toBox), c.candidates.map(toCand), c.dpiScale, V.frame, {
        luma: renderScene(c.scene, V.frame),
      });
      expect(masks.map((m) => ({ rect: m.rect, sourceBoxIds: m.sourceBoxIds, categories: m.categories }))).toEqual(
        c.expect.masks,
      );
    });
  }
});

describe('resolveInkSourceRegion — span 退回原因（v0.8）', () => {
  const frame = { width: 240, height: 80 };
  const chars = [0, 1, 2, 3].map((i) => ({ start: i, end: i + 1, rect: { x: 100 + 10 * i, y: 30, w: 8, h: 16 } }));
  const box: TextBox = { id: 'a', text: 'ab12', rect: { x: 100, y: 30, w: 38, h: 16 }, confidence: 1, fontPx: 16, chars };
  const span = { start: 2, end: 4 };
  it('inkStatus 為 OK 但沒有灰階影像 → NO_INK_EVIDENCE（不可只憑 OCR 字元框切）', () => {
    const r = resolveInkSourceRegion({ ...box, inkStatus: 'OK' }, { rect: box.rect, status: 'OK' }, span, undefined, frame);
    expect(r).toEqual({ rect: box.rect, mode: 'box', fallback: 'NO_INK_EVIDENCE' });
    const m = planMasks([{ ...box, inkStatus: 'OK' }], [{ boxId: 'a', category: 'phone', reason: 'T', confidence: 1, span }], 1, frame);
    expect(m[0]!.rect).toEqual({ x: 98, y: 28, w: 42, h: 20 });
  });
  it('校正結果 INK_UNRESOLVED → INK_UNRESOLVED；字元幾何不合法 → 沿用 v0.5 原因', () => {
    const luma = new Uint8Array(240 * 80).fill(255);
    const ink = { luma };
    expect(resolveInkSourceRegion(box, { rect: box.rect, status: 'INK_UNRESOLVED' }, span, ink, frame).fallback).toBe('INK_UNRESOLVED');
    const { chars: _c, ...noChars } = box;
    expect(resolveInkSourceRegion(noChars, { rect: box.rect, status: 'OK' }, span, ink, frame).fallback).toBe('NO_CHAR_GEOMETRY');
  });
});

describe('refineToInk — 參數驗證', () => {
  const frame = { width: 4, height: 3 };
  const luma = new Uint8Array(12).fill(255);
  it('luma 長度不符、影格不合法、矩形不合法、選項不合法都丟 InkError', () => {
    expect(() => refineToInk({ x: 0, y: 0, w: 1, h: 1 }, new Uint8Array(11), frame)).toThrow(InkError);
    expect(() => refineToInk({ x: 0, y: 0, w: 1, h: 1 }, luma, { width: 0, height: 3 })).toThrow(InkError);
    expect(() => refineToInk({ x: 0, y: 0, w: -1, h: 1 }, luma, frame)).toThrow(InkError);
    expect(() => refineToInk({ x: 0, y: 0, w: 1, h: 1 }, luma, frame, { threshold: 255 })).toThrow(InkError);
    expect(() => refineToInk({ x: 0, y: 0, w: 1, h: 1 }, luma, frame, { maxExpandPx: 0 })).toThrow(InkError);
    expect(() => refineToInk({ x: 0, y: 0, w: 1, h: 1 }, luma, frame, { minGapPx: 1.5 })).toThrow(InkError);
  });
  it('planMasks 的 ink 不合法 → MaskPlanningError(INVALID_INK)', () => {
    const b: TextBox = { id: 'a', text: '', rect: { x: 0, y: 0, w: 1, h: 1 }, confidence: 1, fontPx: 1 };
    const cand: Candidate = { boxId: 'a', category: 'phone', reason: 'T', confidence: 1 };
    expect(() => planMasks([b], [cand], 1, frame, { luma: new Uint8Array(3) })).toThrow(MaskPlanningError);
    try {
      planMasks([b], [cand], 1, frame, { luma, threshold: -1 });
    } catch (e) {
      expect((e as MaskPlanningError).code).toBe('INVALID_INK');
    }
  });
  it('預設值：門檻 24、上限 = ceil(h)、停止縫隙 = ceil(行高/4)', () => {
    expect(INK_THRESHOLD_DEFAULT).toBe(24);
    expect(defaultMaxExpandPx({ x: 0, y: 0, w: 1, h: 15.2 })).toBe(16);
    expect(defaultMaxExpandPx({ x: 0, y: 0, w: 1, h: 0 })).toBe(1);
    expect([1, 4, 5, 16, 17].map(defaultMinGapPx)).toEqual([1, 1, 2, 4, 5]);
  });
});

// ---------------------------------------------------------------------------------------------
// 性質測試
// ---------------------------------------------------------------------------------------------

const outward = (r: Rect) => ({
  x0: Math.floor(r.x),
  y0: Math.floor(r.y),
  x1: Math.ceil(r.x + r.w),
  y1: Math.ceil(r.y + r.h),
});

function inkMask(luma: Uint8Array, frame: FrameSize, rect: Rect, threshold: number) {
  // 背景值用和實作相同定義的獨立計算（視窗外圈眾數）
  const L = defaultMaxExpandPx(rect);
  const b = outward(rect);
  const c = (v: number, hi: number) => Math.min(hi, Math.max(0, v));
  const bx = { x0: c(b.x0, frame.width), y0: c(b.y0, frame.height), x1: c(b.x1, frame.width), y1: c(b.y1, frame.height) };
  const hist = new Array<number>(256).fill(0);
  for (let y = c(b.y0 - L, frame.height); y < c(b.y1 + L, frame.height); y++)
    for (let x = c(b.x0 - L, frame.width); x < c(b.x1 + L, frame.width); x++)
      if (!(x >= bx.x0 && x < bx.x1 && y >= bx.y0 && y < bx.y1)) hist[luma[y * frame.width + x]!]!++;
  const bg = hist.indexOf(Math.max(...hist));
  return (x: number, y: number) => Math.abs(luma[y * frame.width + x]! - bg) > threshold;
}

describe('refineToInk — 性質（1000 組隨機場景）', () => {
  const N = 1000;
  it('OK：包含整數框；四邊外側連續 G 條背景；往外推過的邊最外一條有墨水（緊貼，不多擴）', HEAVY, () => {
    let ok = 0;
    let moved = 0;
    for (let seed = 1; seed <= N; seed++) {
      const k = randomRefineCase(seed);
      const luma = renderScene(k.scene, k.frame);
      const res = refineToInk(k.rect, luma, k.frame, k.opts);
      if (res.status !== 'OK') continue;
      ok++;
      const ib0 = outward(k.rect);
      if (ib0.x1 <= 0 || ib0.y1 <= 0 || ib0.x0 >= k.frame.width || ib0.y0 >= k.frame.height) {
        expect(res.rect).toEqual(k.rect); // 完全在影格外：原樣回傳
        continue;
      }
      const T = k.opts.threshold ?? INK_THRESHOLD_DEFAULT;
      const G = defaultMinGapPx(defaultMaxExpandPx(k.rect));
      const isInk = inkMask(luma, k.frame, k.rect, T);
      const r = res.rect;
      const ib = outward(k.rect);
      const R = { x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h };
      for (const v of [r.x, r.y, r.w, r.h]) expect(Number.isInteger(v)).toBe(true);
      expect(R.x0).toBeLessThanOrEqual(Math.max(0, ib.x0));
      expect(R.y0).toBeLessThanOrEqual(Math.max(0, ib.y0));
      expect(R.x1).toBeGreaterThanOrEqual(Math.min(k.frame.width, ib.x1));
      expect(R.y1).toBeGreaterThanOrEqual(Math.min(k.frame.height, ib.y1));
      const col = (x: number) => {
        for (let y = R.y0; y < R.y1; y++) if (isInk(x, y)) return true;
        return false;
      };
      const row = (y: number) => {
        for (let x = R.x0; x < R.x1; x++) if (isInk(x, y)) return true;
        return false;
      };
      for (let d = 1; d <= G; d++) {
        if (R.x0 - d >= 0) expect(col(R.x0 - d), `seed ${seed} left ring`).toBe(false);
        if (R.x1 - 1 + d < k.frame.width) expect(col(R.x1 - 1 + d), `seed ${seed} right ring`).toBe(false);
        if (R.y0 - d >= 0) expect(row(R.y0 - d), `seed ${seed} top ring`).toBe(false);
        if (R.y1 - 1 + d < k.frame.height) expect(row(R.y1 - 1 + d), `seed ${seed} bottom ring`).toBe(false);
      }
      if (R.x0 < ib.x0) (moved++, expect(col(R.x0), `seed ${seed} left tight`).toBe(true));
      if (R.x1 > ib.x1) (moved++, expect(col(R.x1 - 1), `seed ${seed} right tight`).toBe(true));
      if (R.y0 < ib.y0) (moved++, expect(row(R.y0), `seed ${seed} top tight`).toBe(true));
      if (R.y1 > ib.y1) (moved++, expect(row(R.y1 - 1), `seed ${seed} bottom tight`).toBe(true));
    }
    expect(ok).toBeGreaterThan(N * 0.6);
    expect(moved).toBeGreaterThan(N * 0.5);
  });

  /**
   * 獨立 oracle（集合寫法，與實作的逐邊推進不同）：從整數框出發，反覆把「十字鄰域」——
   * 左右各 G 欄 × 目前列範圍、上下各 G 列 × 目前欄範圍——內的墨水像素併入外接框，直到不變。
   */
  function closure(
    isInk: (x: number, y: number) => boolean,
    frame: FrameSize,
    rect: Rect,
    G: number,
    win?: { x0: number; y0: number; x1: number; y1: number },
  ) {
    const b = outward(rect);
    let x0 = Math.max(0, b.x0), y0 = Math.max(0, b.y0), x1 = Math.min(frame.width, b.x1), y1 = Math.min(frame.height, b.y1);
    for (;;) {
      let nx0 = x0, ny0 = y0, nx1 = x1, ny1 = y1;
      for (let y = y0; y < y1; y++)
        for (let x = Math.max(0, x0 - G); x < Math.min(frame.width, x1 + G); x++)
          if (isInk(x, y)) (nx0 = Math.min(nx0, x), nx1 = Math.max(nx1, x + 1));
      for (let x = x0; x < x1; x++)
        for (let y = Math.max(0, y0 - G); y < Math.min(frame.height, y1 + G); y++)
          if (isInk(x, y)) (ny0 = Math.min(ny0, y), ny1 = Math.max(ny1, y + 1));
      // contracts v0.10（ADR-010 補充 B）：每輪夾在視窗 W 內 → 最小的「封閉」矩形（每邊外側 G 條無墨水，或在 W 的邊界）
      if (win) (nx0 = Math.max(nx0, win.x0), ny0 = Math.max(ny0, win.y0), nx1 = Math.min(nx1, win.x1), ny1 = Math.min(ny1, win.y1));
      if (nx0 === x0 && ny0 === y0 && nx1 === x1 && ny1 === y1) return { x0, y0, x1, y1 };
      (x0 = nx0), (y0 = ny0), (x1 = nx1), (y1 = ny1);
    }
  }

  it('與獨立 oracle 一致：OK ⇔ 閉包在「OCR 框 + 上限」內；rect = 夾在 W 內的閉包（v0.10 逐邊釘住，OK 時就是閉包本身）', HEAVY, () => {
    let unresolved = 0;
    let smaller = 0;
    for (let seed = 1; seed <= N; seed++) {
      const k = randomRefineCase(seed);
      const luma = renderScene(k.scene, k.frame);
      const res = refineToInk(k.rect, luma, k.frame, k.opts);
      const L = defaultMaxExpandPx(k.rect);
      const G = defaultMinGapPx(L);
      const ib = outward(k.rect);
      if (ib.x1 <= 0 || ib.y1 <= 0 || ib.x0 >= k.frame.width || ib.y0 >= k.frame.height) continue;
      const isInk = inkMask(luma, k.frame, k.rect, k.opts.threshold ?? INK_THRESHOLD_DEFAULT);
      const c0 = closure(isInk, k.frame, k.rect, G);
      const within = c0.x0 >= ib.x0 - L && c0.y0 >= ib.y0 - L && c0.x1 <= ib.x1 + L && c0.y1 <= ib.y1 + L;
      expect(res.status, `seed ${seed}`).toBe(within ? 'OK' : 'INK_UNRESOLVED');
      const c = (v: number, hi: number) => Math.min(hi, Math.max(0, v));
      const win = { x0: c(ib.x0 - L, k.frame.width), y0: c(ib.y0 - L, k.frame.height), x1: c(ib.x1 + L, k.frame.width), y1: c(ib.y1 + L, k.frame.height) };
      const cw = closure(isInk, k.frame, k.rect, G, win);
      expect(res.rect, `seed ${seed}`).toEqual({ x: cw.x0, y: cw.y0, w: cw.x1 - cw.x0, h: cw.y1 - cw.y0 });
      if (res.status === 'INK_UNRESOLVED') {
        unresolved++;
        if (res.rect.w * res.rect.h < (win.x1 - win.x0) * (win.y1 - win.y0)) smaller++;
      }
    }
    expect(unresolved).toBeGreaterThan(20);
    expect(smaller, '逐邊釘住要真的比整個 W 小（有被測到）').toBeGreaterThan(10);
  });

  it('乾淨場景（目標詞與其他墨水至少隔 G+1）：涵蓋目標詞所有墨水；遮罩超出「墨水 ∪ OCR 框」每側 < 2pt', HEAVY, () => {
    let checked = 0;
    for (let seed = 1; seed <= N; seed++) {
      const k = randomRefineCase(seed);
      if (!k.clear) continue;
      const luma = renderScene(k.scene, k.frame);
      const T = k.opts.threshold ?? INK_THRESHOLD_DEFAULT;
      const isInk = inkMask(luma, k.frame, k.rect, T);
      // 目標詞的實際墨水外接框（依門檻）
      let ix0 = Infinity, iy0 = Infinity, ix1 = -Infinity, iy1 = -Infinity;
      for (let y = k.target.y - 2; y < k.target.y + k.target.h + 2; y++)
        for (let x = k.target.x - 2; x < k.target.x + k.target.w + 2; x++)
          if (x >= 0 && y >= 0 && x < k.frame.width && y < k.frame.height && isInk(x, y)) {
            ix0 = Math.min(ix0, x); iy0 = Math.min(iy0, y); ix1 = Math.max(ix1, x + 1); iy1 = Math.max(iy1, y + 1);
          }
      if (ix0 === Infinity) continue; // 門檻高到目標詞全被視為背景（低對比 + threshold 40）
      const res = refineToInk(k.rect, luma, k.frame, k.opts);
      if (res.status !== 'OK') continue; // 偏移超過上限 → 保守退回（另有性質涵蓋）
      checked++;
      const r = res.rect;
      expect(r.x, `seed ${seed}`).toBeLessThanOrEqual(ix0);
      expect(r.y, `seed ${seed}`).toBeLessThanOrEqual(iy0);
      expect(r.x + r.w, `seed ${seed}`).toBeGreaterThanOrEqual(ix1);
      expect(r.y + r.h, `seed ${seed}`).toBeGreaterThanOrEqual(iy1);

      for (const dpiScale of [1, 2]) {
        const pad = pxPerPt(dpiScale);
        const box: TextBox = { id: 't', text: '', rect: k.rect, confidence: 1, fontPx: k.rect.h };
        const [m] = planMasks([box], [{ boxId: 't', category: 'phone', reason: 'T', confidence: 1 }], dpiScale, k.frame, {
          luma,
          ...(k.opts.threshold === undefined ? {} : { threshold: k.opts.threshold }),
        });
        const ib = outward(k.rect);
        const ux0 = Math.max(0, Math.min(ix0, ib.x0));
        const uy0 = Math.max(0, Math.min(iy0, ib.y0));
        const ux1 = Math.min(k.frame.width, Math.max(ix1, ib.x1));
        const uy1 = Math.min(k.frame.height, Math.max(iy1, ib.y1));
        expect(ux0 - m!.rect.x, `seed ${seed} dpi ${dpiScale} ux0`).toBeLessThan(2 * pad);
        expect(uy0 - m!.rect.y, `seed ${seed} dpi ${dpiScale} uy0`).toBeLessThan(2 * pad);
        expect(m!.rect.x + m!.rect.w - ux1, `seed ${seed} dpi ${dpiScale} m!.rect.x`).toBeLessThan(2 * pad);
        expect(m!.rect.y + m!.rect.h - uy1, `seed ${seed} dpi ${dpiScale} m!.rect.y`).toBeLessThan(2 * pad);
      }
    }
    expect(checked).toBeGreaterThan(300);
  });
});

describe('planMasks(ink) + span — 性質（600 組隨機「標籤＋值」）', () => {
  it('值的每個墨水像素都被遮；縫隙夠寬時只遮值（不遮整個框）；沒有 ink 時一律整框', HEAVY, () => {
    let spanMode = 0;
    let wideGap = 0;
    let endCuts = 0;
    let preciseStart = 0;
    let ambiguous = 0;
    for (let seed = 1; seed <= 600; seed++) {
      const k = randomSpanPlanCase(seed);
      const luma = renderScene(k.scene, k.frame);
      const masks = planMasks(k.boxes, k.cands, k.dpiScale, k.frame, { luma });
      const isInk = inkMask(luma, k.frame, k.boxes[0]!.rect, INK_THRESHOLD_DEFAULT);
      for (let y = k.value.y; y < k.value.y + k.value.h; y++)
        for (let x = k.value.x; x < k.value.x + k.value.w; x++) {
          if (!isInk(x, y)) continue;
          const hit = masks.some((m) => x >= m.rect.x && x < m.rect.x + m.rect.w && y >= m.rect.y && y < m.rect.y + m.rect.h);
          expect(hit, `seed ${seed} value ink (${x},${y}) exposed`).toBe(true);
        }
      const refined = refineToInk(k.boxes[0]!.rect, luma, k.frame);
      const { span: _s, ...noSpan } = k.cands[0]!;
      const whole = planMasks([{ ...k.boxes[0]!, rect: refined.rect, inkStatus: refined.status }], [noSpan], k.dpiScale, k.frame)[0]!;
      const isWhole = masks.length === 1 && JSON.stringify(masks[0]!.rect) === JSON.stringify(whole.rect);
      if (!isWhole) {
        spanMode++;
        // ADR-010 補充 A：切在縫隙靠值的一緣 → 切點側相對值的墨水外擴 < 2pt
        const pad = pxPerPt(k.dpiScale);
        let vx0 = Infinity, vx1 = -Infinity;
        for (let y = k.value.y; y < k.value.y + k.value.h; y++)
          for (let x = k.value.x; x < k.value.x + k.value.w; x++)
            if (isInk(x, y)) (vx0 = Math.min(vx0, x), vx1 = Math.max(vx1, x + 1));
        const m = masks[0]!.rect;
        // 框內的背景直條（整個框高都是背景）；只有「值旁邊的縫隙」是框內唯一最寬時，切點才是明確的
        const rb = refined.rect;
        const runs: [number, number][] = [];
        let st = -1;
        for (let x = rb.x; x <= rb.x + rb.w; x++) {
          let bgCol = x < rb.x + rb.w;
          for (let y = rb.y; bgCol && y < rb.y + rb.h; y++) if (isInk(x, y)) bgCol = false;
          if (bgCol && st < 0) st = x;
          if (!bgCol && st >= 0) (runs.push([st, x]), (st = -1));
        }
        const uniqueWidest = (edge: number, at: 'end' | 'start') => {
          const mine = runs.find((r) => (at === 'end' ? r[1] === edge : r[0] === edge));
          return !!mine && runs.every((r) => r === mine || r[1] - r[0] < mine[1] - mine[0]);
        };
        // 完整覆蓋：不論是否明確都成立
        expect(vx0 - m.x, `seed ${seed} start-cut covers`).toBeGreaterThanOrEqual(pad - 1e-9);
        if (uniqueWidest(vx0, 'end')) {
          expect(vx0 - m.x, `seed ${seed} start-cut overshoot`).toBeLessThan(2 * pad);
          preciseStart++;
        } else ambiguous++;
        if (k.text.endsWith('U')) {
          expect(m.x + m.w - vx1, `seed ${seed} end-cut covers`).toBeGreaterThanOrEqual(pad - 1e-9);
          if (uniqueWidest(vx1, 'start')) {
            expect(m.x + m.w - vx1, `seed ${seed} end-cut overshoot`).toBeLessThan(2 * pad);
            endCuts++;
          } else ambiguous++;
        }
      }
      if (k.labelValueGap > defaultMinGapPx(k.boxes[0]!.rect.h) + 1) wideGap++;
      // 沒有 ink：整框
      const noInk = planMasks(k.boxes, k.cands, k.dpiScale, k.frame);
      const plain = planMasks(k.boxes, [noSpan], k.dpiScale, k.frame);
      expect(noInk).toEqual(plain);
    }
    // 大多數縫隙夠寬的案例應該能只遮值（偏移過大或 UNRESOLVED 時會退回整框）
    expect(spanMode).toBeGreaterThan(wideGap * 0.5);
    expect(preciseStart).toBeGreaterThan(300);
    expect(endCuts).toBeGreaterThan(100);
    process.stdout.write(`INFO span cuts: precise start ${preciseStart}, precise end ${endCuts}, ambiguous (over-mask only) ${ambiguous}\n`);
  });
});

export { randomRefineCase, randomSpanPlanCase };
