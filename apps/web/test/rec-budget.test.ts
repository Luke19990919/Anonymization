/**
 * ADR-005 補充 B：rec 時間預算與兩代 RecCache。
 * - 模擬 rec 超時：每次 rec 呼叫「花」400 ms（假時鐘），超過 deadline 的批次不送；
 *   未辨識的框整框遮蔽（unknown_sensitive），而且整個流程不丟錯（worker 只有丟錯時才拒絕該幀）。
 * - RecCache 保留兩代，只沿用文字；框座標一律用當前幀的 det。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { classify, planMasks } from '@anon/privacy-core';

let clock = 0;
let recCalls = 0;
vi.mock('onnxruntime-web/jspi', () => ({
  env: { wasm: {} },
  Tensor: class {
    constructor(
      readonly type: string,
      readonly data: Float32Array,
      readonly dims: number[],
    ) {}
  },
  InferenceSession: { create: async () => ({}) },
}));
vi.mock('onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm?url', () => ({ default: '/assets/ort.wasm' }));

class FakeCanvas {
  constructor(
    public width: number,
    public height: number,
  ) {}
  getContext() {
    return { drawImage() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) };
  }
}

/** 假的 rec session：每次呼叫推進假時鐘 400 ms；每一列都輸出字典第 1 個字（'a'）。 */
function fakeOcr() {
  return {
    det: {},
    chars: ['<blank>', 'a', ' '],
    rec: {
      inputNames: ['x'],
      run: async (feeds: Record<string, { dims: number[] }>) => {
        recCalls++;
        clock += 400;
        const [n, , , w] = feeds.x!.dims as [number, number, number, number];
        const T = Math.ceil(w / 8);
        const idx = new BigInt64Array(n * T).fill(1n);
        const max = new Float32Array(n * T).fill(0.99);
        const t = (data: ArrayLike<unknown>) => ({ dims: [n, T], getData: async () => data, dispose() {} });
        return { idx: t(idx), max: t(max) };
      },
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clock = 0;
  recCalls = 0;
});

describe('rec time budget (ADR-005 補充 B)', () => {
  it('stops dispatching batches past the deadline; skipped boxes are null and get masked whole without throwing', async () => {
    vi.stubGlobal('OffscreenCanvas', FakeCanvas);
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const { runRec } = await import('../src/sender/ppocr');
    const { mergeSegments } = await import('../src/sender/segments');
    const { unreadableCandidates } = await import('../src/sender/unreadable');
    const { lineCandidates, unreadableNeighborCandidates } = await import('../src/sender/lines');
    const { analysisContext } = await import('../src/sender/sanitize');
    // 40 個框（20 px 高、200 px 寬 → rec 寬 480 → 分桶 512），三批：16、16、8
    const dets = Array.from({ length: 40 }, (_, i) => ({ x0: 40 + (i % 4) * 400, y0: 20 + Math.floor(i / 4) * 40, x1: 240 + (i % 4) * 400, y1: 40 + Math.floor(i / 4) * 40 }));
    const results = await runRec(fakeOcr() as never, new FakeCanvas(1920, 1080) as never, dets, 500); // 預算 500 ms：只放得下第一批
    expect(recCalls).toBe(1);
    const done = results.filter(Boolean).length;
    expect(done).toBe(16);
    expect(results.filter((r) => r === null)).toHaveLength(24);

    const boxes = dets.map((d, i) => mergeSegments(`b${i}`, d, { segs: [d], joins: [] }, [results[i]!]));
    const ctx = analysisContext(1920, 1080, 1);
    const W = 1920;
    const H = 1080;
    const luma = new Uint8Array(W * H).fill(250);
    for (const d of dets) for (let y = d.y0 + 4; y < d.y1 - 4; y++) luma.fill(30, y * W + d.x0 + 4, y * W + d.x1 - 4);
    const cands = [...classify(boxes, ctx), ...lineCandidates(boxes, ctx), ...unreadableCandidates(boxes), ...unreadableNeighborCandidates(boxes)];
    let masks: ReturnType<typeof planMasks> = [];
    expect(() => (masks = planMasks(boxes, cands, 1, { width: W, height: H }, { luma }))).not.toThrow();
    dets.forEach((d, i) => {
      if (results[i] !== null) return;
      const whole = masks.some((m) => m.rect.x <= d.x0 && m.rect.y <= d.y0 && m.rect.x + m.rect.w >= d.x1 && m.rect.y + m.rect.h >= d.y1);
      expect(whole, `box ${i} not masked whole`).toBe(true);
    });
  });

  it('a deadline already in the past recognizes nothing (all boxes masked), Infinity recognizes everything', async () => {
    vi.stubGlobal('OffscreenCanvas', FakeCanvas);
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const { runRec } = await import('../src/sender/ppocr');
    const dets = Array.from({ length: 5 }, (_, i) => ({ x0: 0, y0: i * 30, x1: 100, y1: i * 30 + 20 }));
    expect((await runRec(fakeOcr() as never, new FakeCanvas(1920, 1080) as never, dets, 0)).every((r) => r === null)).toBe(true);
    expect(recCalls).toBe(0);
    expect((await runRec(fakeOcr() as never, new FakeCanvas(1920, 1080) as never, dets)).every((r) => r?.text === 'a')).toBe(true);
  });
});

describe('RecCache keeps two generations and reuses text only', () => {
  const W = 400;
  const H = 120;
  /** 在 (x, y) 畫一個「字」（10×8 深色塊），回傳 RGBA 像素與亮度。 */
  function frame(glyphs: { x: number; y: number; v: number }[]) {
    const px = new Uint8Array(W * H * 4).fill(250);
    const luma = new Uint8Array(W * H).fill(250);
    for (const g of glyphs)
      for (let y = g.y; y < g.y + 8; y++)
        for (let x = g.x; x < g.x + 10; x++) {
          luma[y * W + x] = g.v;
          px.fill(g.v, (y * W + x) * 4, (y * W + x) * 4 + 3);
        }
    return { px, luma };
  }
  const box = (x: number, y: number) => ({ x0: x - 4, y0: y - 4, x1: x + 14, y1: y + 12 });

  it('hits across one intervening frame (A, B, A) but not two (A, B, C, A); never caches skipped (null) results', async () => {
    const { RecCache } = await import('../src/sender/rec-cache');
    const c = new RecCache();
    let calls = 0;
    const rec = async (miss: unknown[]) => miss.map(() => ({ text: `t${++calls}`, confidence: 0.9 }));
    const A = frame([{ x: 20, y: 20, v: 30 }]);
    const B = frame([{ x: 20, y: 20, v: 60 }]);
    const C = frame([{ x: 20, y: 20, v: 90 }]);
    expect((await c.resolve(A.px, W, [box(20, 20)], rec, A.luma)).recomputed).toBe(1);
    expect((await c.resolve(B.px, W, [box(20, 20)], rec, B.luma)).recomputed).toBe(1);
    expect((await c.resolve(A.px, W, [box(20, 20)], rec, A.luma)).recomputed).toBe(0); // 兩代內
    expect((await c.resolve(B.px, W, [box(20, 20)], rec, B.luma)).recomputed).toBe(0);
    expect((await c.resolve(C.px, W, [box(20, 20)], rec, C.luma)).recomputed).toBe(1);
    expect((await c.resolve(B.px, W, [box(20, 20)], rec, B.luma)).recomputed).toBe(0);
    expect((await c.resolve(A.px, W, [box(20, 20)], rec, A.luma)).recomputed).toBe(1); // 隔了兩代 → 重新辨識

    // 預算內沒辨識到（null）的框不進快取：下一幀照樣是 miss
    const d = new RecCache();
    const skip = async (miss: unknown[]) => miss.map(() => null);
    const r1 = await d.resolve(A.px, W, [box(20, 20)], skip, A.luma);
    expect(r1).toEqual({ results: [null], recomputed: 0, skipped: 1 });
    expect((await d.resolve(A.px, W, [box(20, 20)], rec, A.luma)).recomputed).toBe(1);
  });

  it('a hit returns only text/confidence; the box rect always comes from the current det', async () => {
    const { RecCache } = await import('../src/sender/rec-cache');
    const { mergeSegments } = await import('../src/sender/segments');
    const c = new RecCache();
    const rec = async (miss: unknown[]) => miss.map(() => ({ text: '0912', confidence: 0.9 }));
    const P1 = frame([{ x: 20, y: 20, v: 30 }]);
    const P2 = frame([{ x: 200, y: 70, v: 30 }]); // 同一個字，捲到別處
    await c.resolve(P1.px, W, [box(20, 20)], rec, P1.luma);
    const det2 = { x0: 193, y0: 63, x1: 216, y1: 84 }; // 當前幀的 det（寬度也不同）
    const hit = await c.resolve(P2.px, W, [det2], async () => {
      throw new Error('should hit');
    }, P2.luma);
    expect(hit.recomputed).toBe(0);
    expect(Object.keys(hit.results[0]!).sort()).toEqual(['confidence', 'text']); // 沒有任何座標
    const b = mergeSegments('x', det2, { segs: [det2], joins: [] }, hit.results);
    expect(b.rect).toEqual({ x: 193, y: 63, w: 23, h: 21 });
    expect(b.text).toBe('0912');
  });
});
