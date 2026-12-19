import { describe, expect, it } from 'vitest';
import type { TextBox } from '@anon/privacy-core';
import { classify, isUnresolved, planMasks, rectCoveredByMasks } from '@anon/privacy-core';
import {
  REC_BUCKETS,
  REC_H,
  REC_MAX_W,
  batchSizeFor,
  planRecBatches,
  REC_BATCH_SIZES,
  blankColumnFn,
  bucketFor,
  ctcDecode,
  ctcDecodeArgmax,
  detBoxes,
  detInput,
  pad32,
  recWidth,
  splitLongBox,
} from '../src/sender/ppocr';
import { RecCache, cropBytes, inkBox, medianBoxHeight } from '../src/sender/rec-cache';
import { SmallTextGuard } from '../src/sender/small-text';
import { REC_UNREADABLE, isUnreadable, unreadableCandidates } from '../src/sender/unreadable';
import { analysisContext } from '../src/sender/sanitize';

describe('PP-OCR det pre/post-processing (reference §3–4)', () => {
  it('pads to multiples of 32 with white, BGR channel order, ImageNet mean/std', () => {
    const rgba = new Uint8Array([10, 20, 30, 255]); // 1×1：R=10 G=20 B=30
    const { data, W32, H32 } = detInput(rgba, 1, 1);
    expect([W32, H32]).toEqual([32, 32]);
    const plane = 32 * 32;
    expect(data[0]).toBeCloseTo((30 / 255 - 0.485) / 0.229, 5); // 通道 0 = B
    expect(data[plane]).toBeCloseTo((20 / 255 - 0.456) / 0.224, 5);
    expect(data[2 * plane]).toBeCloseTo((10 / 255 - 0.406) / 0.225, 5);
    expect(data[1]).toBeCloseTo((1 - 0.485) / 0.229, 5); // 補白
    expect(pad32(1080)).toBe(1088);
  });

  it('connected components → unclipped boxes; drops tiny and low-mean components', () => {
    const W32 = 32;
    const prob = new Float32Array(32 * 32);
    for (let y = 4; y < 8; y++) for (let x = 4; x < 14; x++) prob[y * W32 + x] = 0.9; // 10×4 元件
    prob[20 * W32 + 20] = 0.9; // 單點 → 捨棄
    for (let y = 24; y < 27; y++) for (let x = 2; x < 8; x++) prob[y * W32 + x] = 0.4; // 平均 < 0.6 → 捨棄
    const boxes = detBoxes(prob, W32, 30, 30);
    expect(boxes).toHaveLength(1);
    const off = (10 * 4 * 1.5) / (2 * 14);
    expect(boxes[0]).toEqual({ x0: Math.floor(4 - off), y0: Math.floor(4 - off), x1: Math.ceil(14 + off), y1: Math.ceil(8 + off) });
  });
});

describe('rec shapes: buckets, fixed batch sizes, no horizontal squeeze', () => {
  it('bucket and batch size come from small fixed sets', () => {
    expect(bucketFor(1)).toBe(REC_BUCKETS[0]);
    expect(bucketFor(97)).toBe(160);
    expect(bucketFor(REC_MAX_W)).toBe(REC_MAX_W);
    expect([1, 4, 5, 16].map(batchSizeFor)).toEqual([4, 4, 16, 16]);
  });

  it('batches pack across buckets (widest first), cover every box once, and use only warmed shapes', () => {
    const items = [640, 90, 500, 600, 30, 160, 640, 640, 250, 380, 96, 97, 8, 640, 512, 400, 300, 200, 100, 50].map((w, i) => ({ i, w }));
    const plan = planRecBatches(items);
    expect(plan).toHaveLength(Math.ceil(items.length / 16));
    expect(plan.flatMap((p) => p.batch.map((b) => b.i)).sort((a, b) => a - b)).toEqual(items.map((b) => b.i));
    for (const p of plan) {
      expect(REC_BUCKETS).toContain(p.bw as (typeof REC_BUCKETS)[number]);
      expect(REC_BATCH_SIZES).toContain(p.nb as (typeof REC_BATCH_SIZES)[number]);
      expect(p.batch.length).toBeLessThanOrEqual(p.nb);
      for (const b of p.batch) expect(b.w).toBeLessThanOrEqual(p.bw);
    }
  });

  it('long line boxes are split at word gaps, never squeezed (E2E leak root cause)', () => {
    // 高 24 → 最大來源寬 = 640·24/48 = 320；每 100 px 一個 20 px 寬的空白
    const b = { x0: 0, y0: 0, x1: 1000, y1: 24 };
    const blank = (x: number) => x % 100 >= 80;
    const split = splitLongBox(b, blank)!;
    const segs = split.segs;
    expect(segs.length).toBeGreaterThan(3);
    expect(split.joins.every((j) => j === 'space')).toBe(true);
    for (const s of segs) {
      expect(s.x1 - s.x0).toBeLessThanOrEqual(320);
      expect(Math.ceil((REC_H * (s.x1 - s.x0)) / 24)).toBeLessThanOrEqual(REC_MAX_W);
      expect(recWidth(s)).toBe(Math.max(8, Math.ceil((REC_H * (s.x1 - s.x0)) / 24)));
    }
    // 切點都在空白裡，相鄰段首尾相接、涵蓋整框
    for (let i = 1; i < segs.length; i++) {
      expect(segs[i]!.x0).toBe(segs[i - 1]!.x1);
      expect(blank(segs[i]!.x0)).toBe(true);
    }
    expect(segs[0]!.x0).toBe(0);
    expect(segs.at(-1)!.x1).toBe(1000);
  });

  it('without word gaps, cuts fall on a 1 px blank column between glyphs; with none at all, null (mask the whole box)', () => {
    const b = { x0: 0, y0: 0, x1: 1000, y1: 24 };
    expect(splitLongBox(b, () => false, () => false)).toBeNull();
    const strict = (x: number) => x % 50 === 0; // 字形之間的 1 px 空白
    const split = splitLongBox(b, () => false, strict)!;
    expect(split.segs.length).toBeGreaterThan(3);
    expect(split.joins.every((j) => j === 'none')).toBe(true);
    for (let i = 1; i < split.segs.length; i++) {
      expect(split.segs[i]!.x0).toBe(split.segs[i - 1]!.x1); // 不重疊
      expect(strict(split.segs[i]!.x0)).toBe(true);
    }
  });

  it('short boxes are untouched; blank columns are judged against the box background', () => {
    const W = 10;
    const luma = new Uint8Array(W * 4).fill(250);
    luma[1 * W + 5] = 20; // 第 5 欄有墨水
    const b = { x0: 0, y0: 0, x1: 10, y1: 4 };
    const blank = blankColumnFn(luma, W, b);
    expect(blank(4)).toBe(true);
    expect(blank(5)).toBe(false);
    expect(splitLongBox(b, blank)).toEqual({ segs: [b], joins: [] });
  });
});

describe('CTC greedy decode', () => {
  const chars = ['<blank>', 'a', 'b', ' '];
  it('removes blanks and repeats; ignores padded steps; confidence = mean max prob', () => {
    // T=5, C=4：a a _ b [pad: a]
    const rows = [
      [0.1, 0.8, 0.05, 0.05],
      [0.1, 0.7, 0.1, 0.1],
      [0.9, 0.05, 0.03, 0.02],
      [0.1, 0.1, 0.6, 0.2],
      [0, 1, 0, 0],
    ];
    const r = ctcDecode(rows.flat(), 0, 5, 4, 4, chars);
    expect(r.text).toBe('ab');
    expect(r.confidence).toBeCloseTo((0.8 + 0.6) / 2, 6);
    const idx = rows.map((p) => BigInt(p.indexOf(Math.max(...p))));
    const mx = rows.map((p) => Math.max(...p));
    expect(ctcDecodeArgmax(idx, mx, 0, 5, 4, chars)).toEqual({ ...r, nonBlankP: 1 });
  });

  it('G2b 的軟證據：解碼為空時 nonBlankP = max_t (1 − p_blank(t))；補白的時間步不算', () => {
    const idx = [0n, 0n, 0n, 1n].map(BigInt);
    const mx = [0.95, 0.7, 0.9, 1];
    const r = ctcDecodeArgmax(idx, mx, 0, 4, 3, chars);
    expect(r.text).toBe('');
    expect(r.nonBlankP).toBeCloseTo(0.3, 6);
  });

});

describe('rec cache (b′ on PP-OCR): reuse only byte-identical crops', () => {
  const W = 8;
  const px = new Uint8Array(W * 4 * 4).map((_, i) => i % 251);
  const box = { x0: 1, y0: 1, x1: 5, y1: 3 };

  it('cropBytes copies the box rows', () => {
    const c = cropBytes(px, W, box);
    expect(c).toHaveLength(4 * 2 * 4);
    expect(c[0]).toBe(px[(1 * W + 1) * 4]);
  });

  it('second identical frame hits the cache; any changed byte in the crop misses', async () => {
    const cache = new RecCache();
    let calls = 0;
    const rec = async (miss: unknown[]) => {
      calls += miss.length;
      return miss.map(() => ({ text: 'x', confidence: 0.9 }));
    };
    expect((await cache.resolve(px, W, [box], rec)).recomputed).toBe(1);
    expect((await cache.resolve(px, W, [box], rec)).recomputed).toBe(0);
    const changed = px.slice();
    const at = (2 * W + 3) * 4;
    changed[at] = (changed[at] ?? 0) ^ 1;
    expect((await cache.resolve(changed, W, [box], rec)).recomputed).toBe(1);
    expect(calls).toBe(2);
  });
});

describe('rec cache keyed on the ink-tight crop (scroll: det boxes jitter ±1 px)', () => {
  // 20×10 白底，(8..11, 4..6) 有深色墨水，(14, 5) 有淡灰（差 20）
  const W = 20;
  const H = 10;
  const make = (faint: number) => {
    const px = new Uint8Array(W * H * 4).fill(255);
    const luma = new Uint8Array(W * H).fill(255);
    const ink = (x: number, y: number, v: number) => {
      luma[y * W + x] = v;
      px.fill(v, (y * W + x) * 4, (y * W + x) * 4 + 3);
    };
    for (let y = 4; y < 7; y++) for (let x = 8; x < 12; x++) ink(x, y, 20);
    ink(14, 5, faint);
    return { px, luma };
  };
  const rec = (calls: { n: number }) => async (miss: unknown[]) => {
    calls.n += miss.length;
    return miss.map(() => ({ text: 'x', confidence: 0.9 }));
  };

  it('ink box includes faint ink (≥ 12 from background)', () => {
    const { luma } = make(235);
    expect(inkBox(luma, W, { x0: 2, y0: 1, x1: 18, y1: 9 })?.box).toEqual({ x0: 8, y0: 4, x1: 15, y1: 7 });
    expect(inkBox(new Uint8Array(W * H).fill(255), W, { x0: 2, y0: 1, x1: 18, y1: 9 })).toBeNull();
  });

  it('a 1 px det jitter around identical ink hits the cache; a changed faint pixel misses', async () => {
    const calls = { n: 0 };
    const cache = new RecCache();
    const a = make(235);
    await cache.resolve(a.px, W, [{ x0: 2, y0: 1, x1: 18, y1: 9 }], rec(calls), a.luma);
    expect((await cache.resolve(a.px, W, [{ x0: 3, y0: 2, x1: 17, y1: 9 }], rec(calls), a.luma)).recomputed).toBe(0);
    const b = make(225); // 只改淡灰像素
    expect((await cache.resolve(b.px, W, [{ x0: 3, y0: 2, x1: 17, y1: 9 }], rec(calls), b.luma)).recomputed).toBe(1);
    expect(calls.n).toBe(2);
  });
});

describe('ADR-013 §7 runtime small-text guard', () => {
  const box = (h: number) => ({ rect: { h } });
  it('median only with ≥ 8 lines', () => {
    expect(medianBoxHeight(Array.from({ length: 7 }, () => box(10)))).toBeNull();
    expect(medianBoxHeight([10, 12, 14, 16, 18, 20, 22, 24].map(box))).toBe(17);
  });
  it('pauses (does not terminate) on 2 consecutive full analyses below 17 px; resets otherwise (state machine: small-text-pause.test.ts)', () => {
    const g = new SmallTextGuard();
    expect(g.observe(16).enteredPause).toBe(false);
    expect(g.observe(undefined).enteredPause).toBe(false); // 沿用幀不影響
    expect(g.observe(16.5).enteredPause).toBe(true);
    const g2 = new SmallTextGuard();
    expect(g2.observe(16).enteredPause).toBe(false);
    expect(g2.observe(null).pass).toBe(true); // 行數不足 → 重置
    expect(g2.observe(16).enteredPause).toBe(false);
    expect(g2.observe(17).pass).toBe(true);
    expect(g2.state).toBe('live');
  });
});

describe('fail closed: unreadable det boxes are always masked (architecture §1)', () => {
  const tb = (id: string, text: string, confidence: number, x: number): TextBox => ({
    id,
    text,
    confidence,
    rect: { x, y: 10, w: 120, h: 24 },
    fontPx: 24,
  });

  it('empty text or confidence < 0.6 → unknown_sensitive whole-box candidate with reason code', () => {
    expect(isUnreadable({ text: '', confidence: 0.99 })).toBe(true);
    expect(isUnreadable({ text: 'abc', confidence: 0.59 })).toBe(true);
    expect(isUnreadable({ text: 'abc', confidence: Number.NaN })).toBe(true);
    expect(isUnreadable({ text: '設定', confidence: 0.9 })).toBe(false);
    const c = unreadableCandidates([tb('a', '', 0, 0), tb('b', '設定', 0.95, 200)]);
    expect(c).toEqual([{ boxId: 'a', category: 'unknown_sensitive', reason: REC_UNREADABLE, confidence: 1 }]);
    expect(REC_UNREADABLE).toBe('UNKNOWN_REC_UNREADABLE');
    expect(isUnresolved(REC_UNREADABLE)).toBe(true); // 核心視為「預設遮蔽、語意未確定」
  });

  it('an unreadable box ends up fully covered by planMasks', () => {
    const boxes = [tb('u', 'N1280231491Acun', 0.3, 40), tb('k', '設定', 0.95, 400)];
    const cands = [...classify(boxes, analysisContext(1920, 1080, 1)), ...unreadableCandidates(boxes)];
    const masks = planMasks(boxes, cands, 1, { width: 1920, height: 1080 });
    const r = boxes[0]!.rect;
    expect(rectCoveredByMasks(r, masks)).toBe(true);
    // 讀得出、不敏感的框不被這條規則遮
    const k = boxes[1]!.rect;
    expect(masks.some((m) => m.rect.x < k.x + k.w && m.rect.x + m.rect.w > k.x)).toBe(false);
  });
});
