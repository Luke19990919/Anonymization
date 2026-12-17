// contracts v0.11（ADR-010 補充 C，V3）＋ v0.15（補充 D，G）：有傳 neighbors 時，被釘住的邊往內收。不重新收斂，status 照 v0.10。
// 上下：有同欄鄰框而且掃得到背景段 → V3 的谷底公式；否則 → 整數框 ± C，C = valleyClipMarginPx(h) = max(6, ⌈2h/5⌉)。
// 左右（v0.15）：被釘住 → 整數框 ± C_lr，C_lr = sideClipMarginPx(h) = max(6, ⌈3h/5⌉)；沒被釘住 → R1。
// 硬性不變式：OCR 框上下被裁 ≤ C、左右被裁 ≤ C_lr 時，v0.10 蓋到的自己的墨水外露 0 px。
import { describe, expect, it } from 'vitest';
import {
  InkError,
  INK_THRESHOLD_DEFAULT,
  defaultMaxExpandPx,
  defaultMinGapPx,
  planMasks,
  pxPerPt,
  rectCoveredByMasks,
  refineToInk,
  sideClipMarginPx,
  valleyClipMarginPx,
  type Candidate,
  type FrameSize,
  type MaskRect,
  type Rect,
  type TextBox,
} from '../src/index.js';
import { SNAP_EPSILON as SNAP } from '../src/geometry/constants.js';
import { HEAVY, loadVector, rng } from './helpers.js';
import { type Fill, type Scene, renderScene } from './inkScenes.js';

// ---------------------------------------------------------------------------------------------
// 獨立 oracle（不呼叫 ink.ts 的內部函式；照檔頭第 4–8 點的文字，用最直接的寫法）
// ---------------------------------------------------------------------------------------------
type IB = { x0: number; y0: number; x1: number; y1: number };
const outward = (r: Rect): IB => ({ x0: Math.floor(r.x), y0: Math.floor(r.y), x1: Math.ceil(r.x + r.w), y1: Math.ceil(r.y + r.h) });
const toRect = (b: IB): Rect => ({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 });
const ibOf = (r: Rect): IB => ({ x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h });
const snapV = (v: number): number => (Math.abs(v - Math.round(v)) <= SNAP ? Math.round(v) : v);
const fl = (v: number): number => Math.floor(snapV(v));
const ce = (v: number): number => Math.ceil(snapV(v));

const inkTest = (luma: Uint8Array, frame: FrameSize, rect: Rect, T: number, L: number) => {
  // 背景眾數：視窗 W 內、整數框外（同 ink.ts 第 4 點；這裡獨立重寫）
  const b = outward(rect);
  const c = (v: number, hi: number) => Math.min(hi, Math.max(0, v));
  const ib = { x0: c(b.x0, frame.width), y0: c(b.y0, frame.height), x1: c(b.x1, frame.width), y1: c(b.y1, frame.height) };
  const w = { x0: c(b.x0 - L, frame.width), y0: c(b.y0 - L, frame.height), x1: c(b.x1 + L, frame.width), y1: c(b.y1 + L, frame.height) };
  const hist = new Array(256).fill(0);
  for (let y = w.y0; y < w.y1; y++) for (let x = w.x0; x < w.x1; x++) if (!(y >= ib.y0 && y < ib.y1 && x >= ib.x0 && x < ib.x1)) hist[luma[y * frame.width + x]!]++;
  let bg = 0;
  for (let v = 1; v < 256; v++) if (hist[v] > hist[bg]) bg = v;
  return { isInk: (x: number, y: number) => Math.abs(luma[y * frame.width + x]! - bg) > T, ib, w };
};

/** v0.10：十字鄰域內的墨水反覆併入外接框，每輪夾在視窗內（同 ink.test.ts 的集合寫法）。 */
function closure(isInk: (x: number, y: number) => boolean, frame: FrameSize, ib: IB, G: number, win: IB): IB {
  let { x0, y0, x1, y1 } = ib;
  for (;;) {
    let nx0 = x0, ny0 = y0, nx1 = x1, ny1 = y1;
    for (let y = y0; y < y1; y++)
      for (let x = Math.max(0, x0 - G); x < Math.min(frame.width, x1 + G); x++) if (isInk(x, y)) (nx0 = Math.min(nx0, x), nx1 = Math.max(nx1, x + 1));
    for (let x = x0; x < x1; x++)
      for (let y = Math.max(0, y0 - G); y < Math.min(frame.height, y1 + G); y++) if (isInk(x, y)) (ny0 = Math.min(ny0, y), ny1 = Math.max(ny1, y + 1));
    (nx0 = Math.max(nx0, win.x0)), (ny0 = Math.max(ny0, win.y0)), (nx1 = Math.min(nx1, win.x1)), (ny1 = Math.min(ny1, win.y1));
    if (nx0 === x0 && ny0 === y0 && nx1 === x1 && ny1 === y1) return { x0, y0, x1, y1 };
    (x0 = nx0), (y0 = ny0), (x1 = nx1), (y1 = ny1);
  }
}

/** 某一邊「被釘住」⇔ 在視窗邊界、而且外側 G 條（影格內、另一軸是整個 R）有墨水。 */
function pinnedSides(isInk: (x: number, y: number) => boolean, frame: FrameSize, R: IB, win: IB, G: number) {
  const rowInk = (y: number) => y >= 0 && y < frame.height && Array.from({ length: R.x1 - R.x0 }, (_, i) => R.x0 + i).some((x) => isInk(x, y));
  const colInk = (x: number) => x >= 0 && x < frame.width && Array.from({ length: R.y1 - R.y0 }, (_, i) => R.y0 + i).some((y) => isInk(x, y));
  const any = (f: (d: number) => boolean) => Array.from({ length: G }, (_, i) => i + 1).some(f);
  return {
    l: R.x0 === win.x0 && any((d) => colInk(R.x0 - d)),
    r: R.x1 === win.x1 && any((d) => colInk(R.x1 - 1 + d)),
    t: R.y0 === win.y0 && any((d) => rowInk(R.y0 - d)),
    b: R.y1 === win.y1 && any((d) => rowInk(R.y1 - 1 + d)),
  };
}

/**
 * 第 8 點（V3）：列出所有同欄鄰框排序取第一個；列出所有背景段，取最靠鄰框的一段；三者取保守再夾回 W。
 * v0.15：沒有鄰框或沒有背景段 → 整數框 ± C；第 9 點：被釘住的左右 → 整數框 ± C_lr（夾回 W）。
 */
function oracleV3(isInk: (x: number, y: number) => boolean, frame: FrameSize, rect: Rect, ns: readonly Rect[], R1: IB, W: IB, ib: IB, pin: { l: boolean; r: boolean; t: boolean; b: boolean }): IB {
  const C = Math.max(6, ce((2 * rect.h) / 5));
  const Clr = Math.max(6, ce((3 * rect.h) / 5));
  const mid = (q: Rect) => q.y + q.h / 2;
  const cy = mid(rect);
  const sameCol = ns.filter((q) => {
    const xo = Math.min(rect.x + rect.w, q.x + q.w) - Math.max(rect.x, q.x);
    return xo > 0 && xo >= 0.5 * Math.min(rect.w, q.w);
  });
  const up = sameCol.filter((q) => mid(q) < cy).sort((a, b) => mid(b) - mid(a) || a.y + a.h - (b.y + b.h))[0];
  const dn = sameCol.filter((q) => mid(q) > cy).sort((a, b) => mid(a) - mid(b) || b.y - a.y)[0];
  const runs = (lo: number, hi: number): [number, number][] => {
    const out: [number, number][] = [];
    let s = -1;
    for (let y = lo; y <= hi + 1; y++) {
      let bgRow = y <= hi;
      if (bgRow) for (let x = R1.x0; x < R1.x1; x++) if (isInk(x, y)) bgRow = false;
      if (bgRow && s < 0) s = y;
      if (!bgRow && s >= 0) (out.push([s, y]), (s = -1));
    }
    return out;
  };
  const oc = fl(cy);
  const R = { ...R1 };
  if (pin.t) {
    const rs = up ? runs(Math.max(W.y0, fl(mid(up))), Math.min(frame.height - 1, oc)) : [];
    R.y0 = rs.length ? Math.max(W.y0, Math.min(Math.floor((rs[0]![0] + rs[0]![1]) / 2), fl(up!.y + up!.h), ib.y0 - C)) : Math.max(W.y0, ib.y0 - C);
  }
  if (pin.b) {
    const rs = dn ? runs(Math.max(0, oc), Math.min(W.y1 - 1, fl(mid(dn)))) : [];
    R.y1 = rs.length ? Math.min(W.y1, Math.max(Math.ceil((rs.at(-1)![0] + rs.at(-1)![1]) / 2), ce(dn!.y), ib.y1 + C)) : Math.min(W.y1, ib.y1 + C);
  }
  if (pin.l) R.x0 = Math.max(W.x0, ib.x0 - Clr);
  if (pin.r) R.x1 = Math.min(W.x1, ib.x1 + Clr);
  return R;
}

function oracle(luma: Uint8Array, frame: FrameSize, rect: Rect, ns: readonly Rect[], threshold?: number) {
  const L = defaultMaxExpandPx(rect);
  const G = defaultMinGapPx(L);
  const { isInk, ib, w: W } = inkTest(luma, frame, rect, threshold ?? INK_THRESHOLD_DEFAULT, L);
  const R1 = closure(isInk, frame, ib, G, W);
  const pin = pinnedSides(isInk, frame, R1, W, G);
  return { isInk, ib, W, R1, pin, R: oracleV3(isInk, frame, rect, ns, R1, W, ib, pin) };
}

/**
 * 形狀斷言（核心 12-17 的三個，v0.15 改左右）：⊆ R1；⊇ R1 ∩ (整數框 ±（上下 C、左右 C_lr））；
 * 左右：沒被釘住 = R1，被釘住 = max(R1 邊, 整數框 ± C_lr)。h = OCR 框高。
 */
function expectV3Shape(R: IB, R1: IB, ib: IB, h: number, pin: { l: boolean; r: boolean }, tag: string) {
  const C = valleyClipMarginPx(h);
  const Clr = sideClipMarginPx(h);
  expect(R.x0, `${tag} 左`).toBe(pin.l ? Math.max(R1.x0, ib.x0 - Clr) : R1.x0);
  expect(R.x1, `${tag} 右`).toBe(pin.r ? Math.min(R1.x1, ib.x1 + Clr) : R1.x1);
  expect(R.x0 >= R1.x0 && R.x1 <= R1.x1 && R.y0 >= R1.y0 && R.y1 <= R1.y1, `${tag} ⊆ R1`).toBe(true);
  expect(R.y0 <= Math.max(R1.y0, ib.y0 - C) && R.y1 >= Math.min(R1.y1, ib.y1 + C), `${tag} ⊇ R1 ∩ (整數框 ± C)`).toBe(true);
  expect(R.x0 <= Math.max(R1.x0, ib.x0 - Clr) && R.x1 >= Math.min(R1.x1, ib.x1 + Clr), `${tag} ⊇ R1 ∩ (整數框 ± C_lr)`).toBe(true);
}

const inside = (b: IB, x: number, y: number) => x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1;

// ---------------------------------------------------------------------------------------------
// 手算向量：test-vectors/geometry/ink-valley.json（TS 與 Rust 共用；refine 題的格式同 ink-refine.json，多了 opts.neighbors、expectV010、check；plan 題是 planMasks 層的縫）
// ---------------------------------------------------------------------------------------------
const FRAME: FrameSize = { width: 200, height: 200 };
type Res = { rect: Rect; status: string };
type VCase = { name: string; scene: Scene; rect: Rect; opts: { neighbors: Rect[] }; C: number; expectV010: Res; expect: Res; check?: { ownInk: Rect[]; mustCover: boolean; exposedPx: number }; why: string };
type PCase = { name: string; frame: FrameSize; dpiScale: number; scene: Scene; boxes: TextBox[]; candidates: string[]; mustCover: Rect[]; expectMasks: MaskRect[]; why: string };
const VV = loadVector<{ frame: FrameSize; refine: VCase[]; plan: PCase[] }>('geometry/ink-valley.json');

describe('refineToInk + neighbors — 向量（test-vectors/geometry/ink-valley.json）', () => {
  it('影格與題數', () => {
    expect(VV.frame).toEqual(FRAME);
    expect(VV.refine.length).toBe(24);
    expect(VV.plan.length).toBe(5);
    // 已知限制的題（裁切 > C）只有一題，而且真的露（讓 Rust 對同一個結果）
    expect(VV.refine.filter((c) => c.check && !c.check.mustCover).map((c) => c.check!.exposedPx)).toEqual([72]);
  });
  for (const c of VV.refine) {
    it(c.name, () => {
      const luma = renderScene(c.scene, VV.frame);
      const base = refineToInk(c.rect, luma, VV.frame);
      const res = refineToInk(c.rect, luma, VV.frame, c.opts);
      expect(base, 'v0.10（沒有 neighbors）').toEqual(c.expectV010);
      expect(res).toEqual(c.expect);
      expect(valleyClipMarginPx(c.rect.h)).toBe(c.C);
      const o = oracle(luma, VV.frame, c.rect, c.opts.neighbors);
      expect(c.expectV010.rect, 'v0.10 oracle').toEqual(toRect(o.R1));
      expect(c.expect.rect, 'V3 oracle').toEqual(toRect(o.R));
      expect(c.expect.status).toBe(c.expectV010.status);
      expectV3Shape(ibOf(res.rect), o.R1, o.ib, c.rect.h, o.pin, c.name);
      if (c.check) {
        let exposed = 0;
        for (const g of c.check.ownInk)
          for (let y = g.y; y < g.y + g.h; y++) for (let x = g.x; x < g.x + g.w; x++) if (inside(o.R1, x, y) && !inside(o.R, x, y)) exposed++;
        expect(exposed).toBe(c.check.exposedPx);
        if (c.check.mustCover) expect(exposed, '裁切 ≤ C → 外露 0').toBe(0);
      }
    });
  }
  for (const p of VV.plan) {
    it(`planMasks：${p.name}`, () => {
      const luma = renderScene(p.scene, p.frame);
      const cands: Candidate[] = p.candidates.map((id) => ({ boxId: id, category: 'personal_info', reason: 'T', confidence: 1 }));
      const masks = planMasks(p.boxes, cands, p.dpiScale, p.frame, { luma });
      expect(masks).toEqual(p.expectMasks);
      for (const r of p.mustCover) expect(rectCoveredByMasks(r, masks), `縫 ${JSON.stringify(r)}`).toBe(true);
      const pad = pxPerPt(p.dpiScale);
      for (const b of p.boxes.filter((q) => p.candidates.includes(q.id)))
        expect(rectCoveredByMasks({ x: b.rect.x - pad, y: b.rect.y - pad, w: b.rect.w + 2 * pad, h: b.rect.h + 2 * pad }, masks), b.id).toBe(true);
    });
  }
});

// ---------------------------------------------------------------------------------------------
// 隨機對齊向量：test-vectors/geometry/ink-valley-random.json（核心 12-17 用 ink.ts cc0db355d0e7 產生 400 題，種子 20261217；Rust 逐題對同一個檔）。
// 用途：TS 或 Rust 任一邊改了 refineToInk，兩邊的同名測試就會分岔失敗。另外每題也對獨立 oracle，所以不是循環驗證。
// ---------------------------------------------------------------------------------------------
type RCase = { scene: Scene; rect: Rect; opts: { neighbors: Rect[] }; expectV010: Res; expect: Res };
const VR = loadVector<{ frame: FrameSize; seed: number; refine: RCase[] }>('geometry/ink-valley-random.json');

describe('refineToInk + neighbors — 隨機對齊向量（test-vectors/geometry/ink-valley-random.json）', () => {
  it('400 題：等於檔案（TS ↔ Rust）、等於獨立 oracle、V3 形狀；至少 100 題真的收邊', HEAVY, () => {
    expect(VR.frame).toEqual({ width: 240, height: 240 });
    expect(VR.refine.length).toBe(400);
    let tightened = 0;
    for (const [i, c] of VR.refine.entries()) {
      const luma = renderScene(c.scene, VR.frame);
      const base = refineToInk(c.rect, luma, VR.frame);
      const res = refineToInk(c.rect, luma, VR.frame, c.opts);
      expect(base, `#${i} v0.10（沒有 neighbors）`).toEqual(c.expectV010);
      expect(res, `#${i}`).toEqual(c.expect);
      expect(res.status, `#${i} status = v0.10`).toBe(base.status);
      const o = oracle(luma, VR.frame, c.rect, c.opts.neighbors);
      expect(c.expectV010.rect, `#${i} v0.10 oracle`).toEqual(toRect(o.R1));
      expect(c.expect.rect, `#${i} V3 oracle`).toEqual(toRect(o.R));
      expectV3Shape(ibOf(res.rect), o.R1, o.ib, c.rect.h, o.pin, `#${i}`);
      if (res.rect.h !== base.rect.h || res.rect.w !== base.rect.w) tightened++;
    }
    // 檔案目前 131 題收邊；門檻防止重新產生後退化成「幾乎都不收」的弱向量
    expect(tightened).toBeGreaterThanOrEqual(100);
  });
});

// ---------------------------------------------------------------------------------------------
// 介面
// ---------------------------------------------------------------------------------------------
const line = (y: number, h = 12): Fill[] => [40, 50, 60, 70].map((x): Fill => [x, y, 8, h, 0]);
/** 12px 字、16px 列距（行間 4 列背景，< G = 5）：和 usability 第 8 頁相同的幾何。 */
const DENSE: Scene = { background: 255, fills: [20, 36, 52, 68, 84, 100].flatMap((y) => line(y)) };
const col17 = (y: number): Rect => ({ x: 38, y, w: 42, h: 17 });

describe('refineToInk + neighbors — 介面', () => {
  const luma = renderScene(DENSE, FRAME);
  it('沒有 neighbors → 和 v0.10 完全相同；空陣列 = 只有框自己 = 沒有鄰框 → 被釘住的上下收到 ±C（v0.15）', () => {
    const v010 = refineToInk(col17(48), luma, FRAME);
    expect(v010.status).toBe('INK_UNRESOLVED');
    expect(refineToInk(col17(48), luma, FRAME, undefined)).toEqual(v010);
    expect(refineToInk(col17(48), luma, FRAME, {})).toEqual(v010);
    const none = refineToInk(col17(48), luma, FRAME, { neighbors: [] });
    expect(refineToInk(col17(48), luma, FRAME, { neighbors: [col17(48), col17(48)] })).toEqual(none);
    // 12px 字、16px 列距：上下都被釘住；C = 7 → 48 − 7 = 41、65 + 7 = 72；左右沒被釘住 = v0.10
    expect(none).toEqual({ rect: { x: v010.rect.x, y: 41, w: v010.rect.w, h: 31 }, status: 'INK_UNRESOLVED' });
  });
  it('不合法的鄰框 → InkError INVALID_OPTIONS（不默默略過）', () => {
    for (const bad of [{ x: NaN, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: -1, h: 1 }, { x: 0, y: Infinity, w: 1, h: 1 }, null]) {
      const call = () => refineToInk(col17(48), luma, FRAME, { neighbors: [bad as unknown as Rect] });
      expect(call).toThrow(InkError);
      try {
        call();
      } catch (e) {
        expect((e as InkError).code).toBe('INVALID_OPTIONS');
      }
    }
    expect(() => refineToInk(col17(48), luma, FRAME, { neighbors: 'x' as unknown as Rect[] })).toThrow(InkError);
  });
  it('鄰框的順序不影響結果', () => {
    const ns = [col17(16), col17(32), col17(64), col17(80), { x: 38, y: 34, w: 42, h: 8 }, { x: 38, y: 36, w: 42, h: 4 }];
    const a = refineToInk(col17(48), luma, FRAME, { neighbors: ns });
    expect(refineToInk(col17(48), luma, FRAME, { neighbors: ns.slice().reverse() })).toEqual(a);
    expect(refineToInk(col17(48), luma, FRAME, { neighbors: [ns[4]!, ns[0]!, ns[5]!, ns[2]!, ns[1]!, ns[3]!] })).toEqual(a);
  });
  it('valleyClipMarginPx = max(6, ⌈2h/5⌉)：小框保底 6；吸附 SNAP_EPSILON（h 帶極小誤差不會多 1）', () => {
    const t: [number, number][] = [[1, 6], [10, 6], [15, 6], [15 + 1e-10, 6], [15.5, 7], [16, 7], [17, 7], [20, 8], [26, 11], [28, 12], [34, 14], [100, 40]];
    for (const [h, C] of t) expect(valleyClipMarginPx(h), `h=${h}`).toBe(C);
  });
  it('sideClipMarginPx = max(6, ⌈3h/5⌉)：小框保底 6；吸附 SNAP_EPSILON；一定 ≥ C', () => {
    const t: [number, number][] = [[1, 6], [10, 6], [10 + 1e-10, 6], [10.5, 7], [11, 7], [17, 11], [20, 12], [25, 15], [26, 16], [100, 60], [103, 62]];
    for (const [h, C] of t) expect(sideClipMarginPx(h), `h=${h}`).toBe(C);
    for (let h = 0.5; h <= 400; h += 0.5) expect(sideClipMarginPx(h)).toBeGreaterThanOrEqual(valleyClipMarginPx(h));
  });
});

// ---------------------------------------------------------------------------------------------
// 性質 1：隨機密集頁（多行、行間 1–6 列、字內可能整列斷開、OCR 框有邊距與 1–3px 裁切／偏移）。
// ---------------------------------------------------------------------------------------------
type Dense = { frame: FrameSize; scene: Scene; boxes: Rect[]; ink: Rect[][]; target: number; threshold?: number };

function randomDensePage(seed: number): Dense {
  const r = rng(seed * 104729 + 3);
  const dark = r() < 0.4;
  const bg = dark ? Math.floor(r() * 40) : 215 + Math.floor(r() * 40);
  const inkV = dark ? Math.min(255, bg + 110 + Math.floor(r() * 100)) : Math.max(0, bg - 110 - Math.floor(r() * 100));
  const gh = 8 + Math.floor(r() * 12);
  const gap = 1 + Math.floor(r() * 6);
  const pitch = gh + gap;
  const nLines = 5 + Math.floor(r() * 4);
  const cols = 1 + Math.floor(r() * 2);
  const top = Math.floor(r() * 2 * pitch);
  const frame = { width: cols * 150 + 20, height: top + nLines * pitch + Math.floor(r() * 2 * pitch) + 2 };
  const fills: Fill[] = [];
  const boxes: Rect[] = [];
  const inkRects: Rect[][] = [];
  const sharedCut = r() < 0.15;
  for (let c = 0; c < cols; c++)
    for (let l = 0; l < nLines; l++) {
      const y = top + l * pitch;
      let x = 10 + c * 150 + Math.floor(r() * 4);
      const n = 3 + Math.floor(r() * 6);
      const parts: Rect[] = [];
      const cutAt = 1 + Math.floor(r() * (gh - 2));
      const cutH = gap > 1 ? 1 + Math.floor(r() * (gap - 1)) : 0;
      for (let g = 0; g < n; g++) {
        const gw = Math.max(3, Math.round(gh * (0.4 + 0.5 * r())));
        const cut = cutH > 0 && (sharedCut || r() < 0.3) && cutAt + cutH < gh;
        if (cut) parts.push({ x, y, w: gw, h: cutAt }, { x, y: y + cutAt + cutH, w: gw, h: gh - cutAt - cutH });
        else parts.push({ x, y, w: gw, h: gh });
        x += gw + 1 + Math.floor(r() * 2);
      }
      for (const p of parts) fills.push([p.x, p.y, p.w, p.h, inkV]);
      inkRects.push(parts);
      const x0 = parts[0]!.x;
      const x1 = Math.max(...parts.map((p) => p.x + p.w));
      let bx = x0 - Math.floor(r() * 4), by = y - Math.floor(r() * 5);
      let bx1 = x1 + Math.floor(r() * 4), by1 = y + gh + Math.floor(r() * 5);
      if (r() < 0.3) {
        const d = 1 + Math.floor(r() * 3);
        const k = Math.floor(r() * 4);
        if (k === 0) by += d;
        else if (k === 1) by1 -= d;
        else if (k === 2) (by += d, by1 += d);
        else (by -= d, by1 -= d);
      }
      const half = r() < 0.2 ? 0.5 : 0;
      boxes.push({ x: bx + half, y: by + half, w: Math.max(1, bx1 - bx), h: Math.max(1, by1 - by) });
    }
  const thr = r() < 0.2 ? { threshold: 10 + Math.floor(r() * 40) } : {};
  return { frame, scene: { background: bg, fills }, boxes, ink: inkRects, target: Math.floor(r() * boxes.length), ...thr };
}

describe('refineToInk + neighbors — 性質 1（1200 組隨機密集頁，裁切 ≤ 3 < C）', () => {
  const N = 1200;
  it('等於獨立 oracle；status = v0.10；⊆ R1、⊇ R1 ∩ (整數框 ± C／C_lr)、左右照第 9 點；v0.10 蓋到的自己的墨水外露 0', HEAVY, () => {
    let applied = 0;
    let areaV010 = 0;
    let areaR5 = 0;
    for (let seed = 1; seed <= N; seed++) {
      const k = randomDensePage(seed);
      const luma = renderScene(k.scene, k.frame);
      const rect = k.boxes[k.target]!;
      const opts = k.threshold === undefined ? {} : { threshold: k.threshold };
      const base = refineToInk(rect, luma, k.frame, opts);
      const res = refineToInk(rect, luma, k.frame, { ...opts, neighbors: k.boxes });
      const o = oracle(luma, k.frame, rect, k.boxes, k.threshold);
      const R = ibOf(res.rect);
      for (const v of [R.x0, R.y0, R.x1, R.y1]) expect(Number.isInteger(v)).toBe(true);
      expect(base.rect, `seed ${seed} v0.10 oracle`).toEqual(toRect(o.R1));
      expect(res.rect, `seed ${seed} V3 oracle`).toEqual(toRect(o.R));
      expect(res.status, `seed ${seed} status`).toBe(base.status);
      expectV3Shape(R, o.R1, o.ib, rect.h, o.pin, `seed ${seed}`);
      // 只有 x 重疊 > 0 的鄰框會影響結果（planMasks 靠這點只傳 x 重疊的鄰框）
      const xOver = k.boxes.filter((q) => Math.min(rect.x + rect.w, q.x + q.w) - Math.max(rect.x, q.x) > 0);
      expect(refineToInk(rect, luma, k.frame, { ...opts, neighbors: xOver }), `seed ${seed} x-overlap subset`).toEqual(res);
      for (const p of k.ink[k.target]!)
        for (let y = p.y; y < p.y + p.h; y++)
          for (let x = p.x; x < p.x + p.w; x++) if (o.isInk(x, y) && inside(o.R1, x, y)) expect(inside(R, x, y), `seed ${seed} own ink (${x},${y}) exposed`).toBe(true);
      if (res.rect.h < base.rect.h) applied++;
      areaV010 += base.rect.w * base.rect.h;
      areaR5 += res.rect.w * res.rect.h;
    }
    expect(applied, '第 8 點要真的被測到').toBeGreaterThan(N * 0.2);
    expect(areaR5).toBeLessThan(areaV010);
    console.info(`INFO V3 dense: applied ${applied}/${N}, area ${((100 * areaR5) / areaV010).toFixed(1)}% of v0.10`);
  });
});

// ---------------------------------------------------------------------------------------------
// 性質 2（PM 的硬性不變式）：分離筆畫字形、字高 8–24、行距 −3..+gh/2（相黏、相碰、重疊）、上／下／上下／段落鄰框、
// 水平重疊含剛好 50%、鄰框照 det 外擴 0–4、小數座標、深淺主題；自己的框上或下被裁 k = 0..15（掃過 0..C 與 C 之外）。
// 裁切 ≤ C → 外露必須 0；裁切 > C 是已知限制，只記錄。「鄰框伸進自己的墨水列」那一組也只記錄（V3 的證明不依賴它）。
// ---------------------------------------------------------------------------------------------
type GF = [number, number, number, number];
const bar = (gh: number, t: number, y: number): GF => [0, Math.min(gh - t, Math.max(0, Math.round(y))), gh, t];
const GLYPHS: Record<string, (gh: number, t: number, ri: (a: number, b: number) => number) => GF[]> = {
  三: (gh, t) => [bar(gh, t, 0), bar(gh, t, (gh - t) / 2), bar(gh, t, gh - t)],
  二: (gh, t) => [bar(gh, t, gh * 0.15), bar(gh, t, gh - t)],
  一: (gh, t) => [bar(gh, t, (gh - t) / 2)],
  '=': (gh, t) => [bar(gh, t, gh * 0.3), bar(gh, t, gh * 0.65)],
  王: (gh, t) => [bar(gh, t, 0), bar(gh, t, (gh - t) / 2), bar(gh, t, gh - t), [Math.round((gh - t) / 2), 0, t, gh]],
  口: (gh, t) => [bar(gh, t, 0), bar(gh, t, gh - t), [0, 0, t, gh], [gh - t, 0, t, gh]],
  丨: (gh, t) => [[Math.round((gh - t) / 2), 0, t, gh]],
  彡: (gh, t) => {
    const out: GF[] = [];
    for (let k = 0; k < 3; k++) {
      const y0 = Math.round((k * gh) / 3);
      for (let i = 0; i < Math.max(1, Math.round(gh / 3) - t + 1); i++) out.push([Math.round(gh * 0.6) - i, y0 + i, t, t]);
    }
    return out;
  },
  氵: (gh, t) => [[0, 0, t + 1, t + 1], [0, Math.round(gh * 0.4), t + 1, t + 1], [0, gh - t - 1, t + 2, t + 1]],
  塊: (gh, t, ri) => {
    const out: GF[] = [];
    for (let i = ri(1, 4); i > 0; i--) {
      const x = ri(0, gh - t), y = ri(0, gh - t);
      out.push([x, y, Math.min(ri(t, gh), gh - x), Math.min(ri(t, Math.max(t, Math.round(gh / 3))), gh - y)]);
    }
    return out;
  },
};
const FW = 360, FH = 240;
type BB = { x0: number; y0: number; x1: number; y1: number };
const bboxOf = (ink: GF[]): BB => ({
  x0: Math.min(...ink.map((g) => g[0])), y0: Math.min(...ink.map((g) => g[1])), x1: Math.max(...ink.map((g) => g[0] + g[2])), y1: Math.max(...ink.map((g) => g[1] + g[3])),
});

function glyphPage(seed: number, kClip: number) {
  const r = rng(seed * 7919 + 11);
  const ri = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const gh = ri(8, 24), dark = r() < 0.3;
  const BG = dark ? ri(20, 50) : ri(235, 255), INK = dark ? ri(200, 240) : ri(0, 60);
  const set = r() < 0.5 ? ['三', '二', '彡', '氵', '王', '=', '一'] : Object.keys(GLYPHS);
  const sp = ri(1, Math.max(2, Math.round(gh / 5)));
  const t = Math.max(1, Math.round(gh / 10));
  const lead = () => ri(-3, Math.max(0, Math.round(gh / 2)));
  const mkLine = (x: number, y: number, n: number): GF[] => {
    const ink: GF[] = [];
    for (let i = 0, cx = x; i < n; i++, cx += gh + sp) for (const [a, b, w, h] of GLYPHS[pick(set)]!(gh, t, ri)) if (w > 0 && h > 0) ink.push([cx + a, y + b, w, h]);
    return ink;
  };
  const shift = (ink: GF[], dy: number): GF[] => ink.map(([a, b, w, h]): GF => [a, b + dy, w, h]);
  const padBox = (bb: BB, l: number, tp: number, rt: number, b: number): Rect => {
    const frac = r() < 0.3;
    const fx = frac ? r() * 0.9 : 0, fy = frac ? r() * 0.9 : 0;
    return { x: bb.x0 - l + fx, y: bb.y0 - tp + fy, w: bb.x1 - bb.x0 + l + rt, h: bb.y1 - bb.y0 + tp + b };
  };
  const np = () => ri(0, 4);
  const own = mkLine(ri(20, 60), ri(70, 110), ri(2, 6));
  const ob = bboxOf(own);
  const ownW = ob.x1 - ob.x0;
  const nX = () => {
    const m = r();
    return m < 0.2 ? ob.x0 + Math.round(ownW / 2) : m < 0.3 ? ob.x0 - Math.round(ownW / 2) : ob.x0 + ri(-10, 10);
  };
  const layout = pick(['above', 'below', 'both', 'both', 'paragraph-above'] as const);
  const others: GF[] = [];
  const nboxes: Rect[] = [];
  if (layout !== 'below') {
    let L1 = mkLine(nX(), 0, ri(2, 6));
    L1 = shift(L1, ob.y0 - lead() - bboxOf(L1).y1);
    others.push(...L1);
    if (layout === 'paragraph-above') {
      let L0 = mkLine(bboxOf(L1).x0, 0, ri(2, 6));
      L0 = shift(L0, bboxOf(L1).y0 - lead() - bboxOf(L0).y1);
      others.push(...L0);
      const b0 = bboxOf(L0), b1 = bboxOf(L1);
      nboxes.push(padBox({ x0: Math.min(b0.x0, b1.x0), y0: b0.y0, x1: Math.max(b0.x1, b1.x1), y1: b1.y1 }, np(), np(), np(), np()));
    } else nboxes.push(padBox(bboxOf(L1), np(), np(), np(), np()));
  }
  if (layout === 'below' || layout === 'both') {
    let L2 = mkLine(nX(), 0, ri(2, 6));
    L2 = shift(L2, ob.y1 + lead() - bboxOf(L2).y0);
    others.push(...L2);
    nboxes.push(padBox(bboxOf(L2), np(), np(), np(), np()));
  }
  const lr = () => (r() < 0.5 ? ri(0, 4) : -ri(1, 8));
  const topClipped = r() < 0.5;
  const other = r() < 0.5 ? ri(0, 4) : -ri(0, kClip);
  const box = padBox(ob, lr(), topClipped ? -kClip : other, lr(), topClipped ? other : -kClip);
  return box.w < 3 || box.h < 3 ? null : { BG, INK, own, ob, others, nboxes, box };
}

describe('refineToInk + neighbors — 性質 2（PM 硬性不變式：裁切 0..15 掃描，2400 頁）', () => {
  it('上下裁切 ≤ C 而且左右裁切 ≤ C_lr：外露 0（也等於 oracle、⊆ R1、⊇ R1 ∩ (整數框 ± C／C_lr)）；超過只記錄', HEAVY, () => {
    const N = 2400;
    const frame = { width: FW, height: FH };
    const withinByClip = new Array(16).fill(0);
    let within = 0, beyond = 0, beyondExp = 0, beyondPx = 0, applied = 0, intrude = 0, intrudeExpWithin = 0;
    for (let p = 0; p < N; p++) {
      const g = glyphPage(p + 1, p % 16);
      if (!g) continue;
      const luma = new Uint8Array(FW * FH).fill(g.BG);
      const own = new Uint8Array(FW * FH);
      const paint = (ink: GF[], mark: boolean) => {
        for (const [a, b, w, h] of ink)
          for (let y = Math.max(0, b); y < Math.min(FH, b + h); y++)
            for (let x = Math.max(0, a); x < Math.min(FW, a + w); x++) (luma[y * FW + x] = g.INK), mark && (own[y * FW + x] = 1);
      };
      paint(g.others, false);
      paint(g.own, true);
      const all = [g.box, ...g.nboxes];
      const base = refineToInk(g.box, luma, frame);
      const res = refineToInk(g.box, luma, frame, { neighbors: all });
      const o = oracle(luma, frame, g.box, all);
      const C = valleyClipMarginPx(g.box.h);
      const Clr = sideClipMarginPx(g.box.h);
      expect(base.rect, `page ${p} v0.10 oracle`).toEqual(toRect(o.R1));
      expect(res.rect, `page ${p} V3 oracle`).toEqual(toRect(o.R));
      expect(res.status).toBe(base.status);
      expectV3Shape(o.R, o.R1, o.ib, g.box.h, o.pin, `page ${p}`);
      let exp = 0;
      for (let y = Math.max(0, g.ob.y0); y < Math.min(FH, g.ob.y1); y++)
        for (let x = Math.max(0, g.ob.x0); x < Math.min(FW, g.ob.x1); x++) if (own[y * FW + x] && inside(o.R1, x, y) && !inside(o.R, x, y)) exp++;
      // 實際的上下裁切（整數框對自己的墨水；小數座標可能讓下緣少裁 1）
      const clip = Math.max(0, o.ib.y0 - g.ob.y0, g.ob.y1 - o.ib.y1);
      // v0.15：左右裁切（det 框左右漏掉的墨水）；超過 C_lr 是已知限制
      const hclip = Math.max(0, o.ib.x0 - g.ob.x0, g.ob.x1 - o.ib.x1);
      const intrudes = g.nboxes.some((q) => !(Math.ceil(q.y + q.h) <= g.ob.y0 || Math.floor(q.y) >= g.ob.y1));
      if (intrudes) intrude++;
      if (res.rect.h < base.rect.h) applied++;
      if (clip <= C && hclip <= Clr) {
        within++;
        withinByClip[Math.min(15, clip)]++;
        expect(exp, `page ${p} clip ${clip} ≤ C ${C}: exposed ${exp}px`).toBe(0);
        if (intrudes && exp) intrudeExpWithin++;
      } else {
        beyond++;
        if (exp) (beyondExp++, (beyondPx += exp));
      }
    }
    for (let k = 0; k <= 6; k++) expect(withinByClip[k], `裁切 ${k} 要被測到`).toBeGreaterThan(20);
    expect(applied).toBeGreaterThan(N * 0.1);
    expect(intrudeExpWithin).toBe(0);
    console.info(
      `INFO V3 invariant: within C ${within} (by clip ${withinByClip.join('/')}), applied ${applied}, neighbor-intrudes ${intrude}; ` +
        `known limitation (clip > C or hclip > C_lr): ${beyond} pages, exposed ${beyondExp} pages / ${beyondPx}px`,
    );
  });
});

// ---------------------------------------------------------------------------------------------
// planMasks 整合：第 8 頁形狀的規格表（12px 字、16px 列距）。候選框的遮罩只延伸到「框 ± C」（再加 1pt）；覆蓋判定照舊。
// ---------------------------------------------------------------------------------------------
function specTable(cols: number, rows: number, boxH: 17 | 20) {
  const fills: Fill[] = [];
  const boxes: TextBox[] = [];
  const ink: Rect[] = [];
  for (let c = 0; c < cols; c++)
    for (let r = 0; r < rows; r++) {
      const x = 40 + c * 235 + ((c * rows + r) * 7) % 5 - 2, y = 20 + r * 16;
      for (let g = 0; g < 8; g++) fills.push([x + g * 11, y + (g % 3 === 1 ? 1 : 0), 9, g % 3 === 1 ? 11 : 12, 31]);
      ink.push({ x, y, w: 8 * 11 - 2, h: 12 });
      const by = boxH === 17 ? y - 4 : y - 5;
      boxes.push({ id: `c${c}r${r}`, text: '', confidence: 1, fontPx: 12, rect: { x: x - 2, y: by, w: 8 * 11 + 2, h: boxH } });
    }
  return { scene: { background: 255, fills } as Scene, boxes, ink };
}

describe('planMasks(ink) + 第 8 點 — 規格表', () => {
  for (const boxH of [17, 20] as const) {
    it(`框高 ${boxH}：每個遮罩在「候選框 ± (C + 1pt)」內；每個候選框外擴 1pt 都被覆蓋；非候選行被蓋到的列數比 v0.10 的整行少`, () => {
      const frame = { width: 1920, height: 1080 };
      const t = specTable(8, 60, boxH);
      const luma = renderScene(t.scene, frame);
      const pick = t.boxes.filter((_, i) => i % 13 === 3);
      const cands: Candidate[] = pick.map((b) => ({ boxId: b.id, category: 'personal_info', reason: 'T', confidence: 1 }));
      const masks = planMasks(t.boxes, cands, 1, frame, { luma });
      const pad = pxPerPt(1);
      const C = valleyClipMarginPx(boxH);
      for (const m of masks) {
        const src = pick.filter((b) => m.sourceBoxIds.includes(b.id));
        expect(src.length).toBeGreaterThan(0);
        const y0 = Math.min(...src.map((b) => b.rect.y)), y1 = Math.max(...src.map((b) => b.rect.y + b.rect.h));
        expect(m.rect.y, JSON.stringify(m.rect)).toBeGreaterThanOrEqual(Math.floor(y0 - C - pad));
        expect(m.rect.y + m.rect.h, JSON.stringify(m.rect)).toBeLessThanOrEqual(Math.ceil(y1 + C + pad));
      }
      for (const b of pick) {
        const req = { x: b.rect.x - pad, y: b.rect.y - pad, w: b.rect.w + 2 * pad, h: b.rect.h + 2 * pad };
        expect(rectCoveredByMasks(req, masks), b.id).toBe(true);
      }
      const candIdx = new Set(pick.map((b) => t.boxes.indexOf(b)));
      let worst = 0;
      t.ink.forEach((r, i) => {
        if (candIdx.has(i)) return;
        let rowsHit = 0;
        for (let y = r.y; y < r.y + r.h; y++)
          if (masks.some((m) => y >= m.rect.y && y < m.rect.y + m.rect.h && m.rect.x < r.x + r.w && r.x < m.rect.x + m.rect.w)) rowsHit++;
        worst = Math.max(worst, rowsHit);
      });
      // 上方：上一行墨水是 y−16..y−5；遮罩上緣 = ⌊框上緣 − C − 4/3⌋。17px 框（框上緣 y−4、C 7）→ y−13 → 蓋到 9 列；
      // 20px 框（y−5、C 8）→ y−15 → 11 列。下方比較少（17px：6 列）。v0.10 是上下各一整行（12 列）再多。
      expect(worst).toBe(boxH === 17 ? 9 : 11);
    });
  }
});

// ---------------------------------------------------------------------------------------------
// 效能 guard：768 框全部是候選、全部上下被釘住（最壞情況：每框都找鄰框、掃一次背景段）。
// ---------------------------------------------------------------------------------------------
describe('refineToInk + neighbors — 效能', () => {
  // 絕對時間受機器負載影響（planMasks 768 框 < 100 ms 的 guard 在 plan-masks-perf.test.ts，照舊）；這裡用交錯量測比「有／沒有 neighbors」。
  it('768 框全部被釘住的規格表：有 neighbors 的成本 ≤ 1.5 × 沒有 neighbors + 10 ms（交錯量測的最小值）', HEAVY, () => {
    const frame = { width: 1920, height: 1080 };
    const fills: Fill[] = [];
    const rects: Rect[] = [];
    for (let c = 0; c < 12; c++)
      for (let r = 0; r < 64; r++) {
        const x = 20 + c * 158, y = 20 + r * 16;
        for (let g = 0; g < 8; g++) fills.push([x + g * 11, y, 9, 12, 31]);
        rects.push({ x: x - 2, y: y - 5, w: 90, h: 20 });
      }
    const luma = renderScene({ background: 255, fills }, frame);
    const run = (withNs: boolean) => {
      const a = performance.now();
      for (const r of rects) refineToInk(r, luma, frame, withNs ? { neighbors: rects } : {});
      return performance.now() - a;
    };
    // 前提：真的每框都被釘住、第 8 點真的有作用
    const one = refineToInk(rects[100]!, luma, frame, { neighbors: rects });
    expect(one.rect.h).toBeLessThan(refineToInk(rects[100]!, luma, frame).rect.h);
    run(false), run(true);
    // 最小值：機器忙碌時中位數會跳 2 倍（12-17 量到 158–302 ms），最小值最接近真正的成本
    const a: number[] = [], b: number[] = [];
    for (let i = 0; i < 9; i++) (a.push(run(false)), b.push(run(true)));
    const m = (v: number[]) => Math.min(...v);
    console.info(`INFO refine x768 pinned: without ${m(a).toFixed(1)} ms, with neighbors ${m(b).toFixed(1)} ms`);
    expect(m(b)).toBeLessThan(1.5 * m(a) + 10);
  });
});
