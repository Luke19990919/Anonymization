/**
 * 語意模型的特徵編碼與合併（ADR-013 補充 E；semantic-over-768-boxes.md 方案 B）。
 * - 特徵：對照 train_page.py encode_pages 的公式（手算）。
 * - 合併：模型只能加遮；超過 maxBoxes 的框與單幀失敗一律 fail-closed；規則判遮的框不動。
 */
import { describe, expect, it } from 'vitest';
import type { Decision, TextBox } from '@anon/privacy-core';
import { encodePage } from '../src/sender/semantic/features';
import { KEEP_HEADER, KEEP_NONE, modelWindow, planSemantic, readingOrder, SEMANTIC_REASONS } from '../src/sender/semantic/plan';
import { createTokenizer, parseVocab } from '../src/sender/semantic/tokenizer';

const tok = createTokenizer(parseVocab(['[PAD]', '[UNK]', 'a', 'b'].join('\n')), { doLowerCase: true, tokenizeChineseChars: true, stripAccents: null, maxLen: 4 });

const box = (id: string, x: number, y: number, w: number, h: number, text = 'a'): TextBox => ({ id, text, rect: { x, y, w, h }, confidence: 1, fontPx: h });

describe('encodePage', () => {
  it('geo、cxy、fr 照訓練公式；中位數取 sorted[n//2]', () => {
    const boxes = [box('p', 10, 20, 40, 10), box('q', 100, 20, 60, 20), box('r', 0, 50, 30, 30)];
    const t = encodePage(boxes, 200, 100, tok, [1, 0, 0], [5, 2, 3]);
    // 框高排序 [10, 20, 30] → 第 1 個 = 20
    const medh = 20;
    expect(Array.from(t.geo.slice(0, 6))).toEqual(Array.from(new Float32Array([10 / 200, 20 / 100, 50 / 200, 30 / 100, 40 / 200, 10 / 100])));
    expect(Array.from(t.cxy.slice(4, 8))).toEqual(Array.from(new Float32Array([130 / medh, 30 / medh, 100 / medh, 160 / medh])));
    expect(Array.from(t.fr)).toEqual(Array.from(new Float32Array([0.5, 1, 1.5])));
    expect(Array.from(t.rule)).toEqual([1n, 0n, 0n]);
    expect(Array.from(t.rid)).toEqual([5n, 2n, 3n]);
    expect(Array.from(t.bmask)).toEqual([1, 1, 1]);
  });
  it('偶數框數取上中位數；medh 至少 1；fr 用 fontPx（glyph-v1），不是框高', () => {
    const t = encodePage([box('a', 0, 0, 1, 0.5), box('b', 0, 0, 1, 0.5)], 10, 10, tok, [0, 0], [1, 1]);
    expect(t.cxy[1]).toBeCloseTo(0.25 / 1); // medh = max(1, 0.5)
    expect(t.fr[0]).toBe(1); // fr 用未夾的中位 fontPx 0.5
    const g = encodePage([{ ...box('a', 0, 0, 1, 30), fontPx: 10 }, { ...box('b', 0, 0, 1, 30), fontPx: 20 }, { ...box('c', 0, 0, 1, 30), fontPx: 40 }], 10, 10, tok, [0, 0, 0], [1, 1, 1]);
    expect(Array.from(g.fr)).toEqual([0.5, 1, 2]);
  });
  it('ids 右補 0、tmask 標出長度；空結果 → [unk]', () => {
    const t = encodePage([box('a', 0, 0, 1, 1, 'a b'), box('b', 0, 0, 1, 1, '')], 10, 10, tok, [0, 0], [1, 1]);
    expect(Array.from(t.ids)).toEqual([2n, 3n, 0n, 0n, 1n, 0n, 0n, 0n]);
    expect(Array.from(t.tmask)).toEqual([1, 1, 0, 0, 1, 0, 0, 0]);
  });
  it('rule／rid 長度不符就丟錯', () => {
    expect(() => encodePage([box('a', 0, 0, 1, 1)], 10, 10, tok, [], [])).toThrow('feature_length_mismatch');
  });
});

describe('readingOrder／modelWindow', () => {
  it('列由上而下、列內由左而右；與輸入順序無關', () => {
    const boxes = [box('c', 200, 52, 50, 20), box('a', 0, 50, 50, 20), box('b', 100, 48, 50, 20), box('d', 0, 100, 50, 20)];
    const ids = (o: number[], bs: TextBox[]) => o.map((i) => bs[i]!.id);
    expect(ids(readingOrder(boxes), boxes)).toEqual(['a', 'b', 'c', 'd']);
    const rev = [...boxes].reverse();
    expect(ids(readingOrder(rev), rev)).toEqual(['a', 'b', 'c', 'd']);
  });
  it('只取前 maxBoxes 框，回報截斷數', () => {
    const boxes = Array.from({ length: 10 }, (_, i) => box(`b${i}`, 0, i * 30, 50, 20));
    const w = modelWindow(boxes, 7);
    expect(w.window).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(w.truncated).toBe(3);
  });
});

const decisionsOf = (pairs: [string, Decision['action'], string?][]) =>
  new Map<string, Decision>(pairs.map(([boxId, action, reason]) => [boxId, { boxId, action, reason: reason ?? 'X', confidence: 1, boxRole: 'content' as const, ...(action === 'mask' ? { category: 'phone' as const } : {}) }]));

describe('planSemantic', () => {
  const boxes = [box('r', 0, 0, 10, 10), box('m', 0, 20, 10, 10), box('k', 0, 40, 10, 10), box('t', 0, 60, 10, 10)];
  const dec = decisionsOf([
    ['r', 'mask'],
    ['m', 'keep', 'NO_RULE'],
    ['k', 'keep', 'NO_RULE'],
    ['t', 'keep', 'NO_RULE'],
  ]);

  it('只在 prob ≥ 門檻時加遮，不碰規則候選', () => {
    const p = planSemantic(boxes, dec, { kind: 'ok', window: [0, 1, 2, 3], probs: [0.1, 0.9, 0.8999, 0.95] }, 0.9);
    expect(p.path).toBe('model');
    expect(p.candidates.map((c) => [c.boxId, c.reason])).toEqual([
      ['m', SEMANTIC_REASONS.MODEL],
      ['t', SEMANTIC_REASONS.MODEL],
    ]);
    expect(p.candidates.every((c) => c.category === 'unknown_sensitive' && !c.span)).toBe(true);
  });

  it('逐框 fail-closed（PM 12-16）：理由是 <unk>、規則沒遮的框不看分數一律遮，只影響那一框，modelPath 仍是 model', () => {
    // r 規則已遮（<unk> 但不重複遮）；k 是 <unk>、規則沒遮、分數很低 → 照樣遮；m、t 照模型分數
    const p = planSemantic(boxes, dec, { kind: 'ok', window: [0, 1, 2, 3], probs: [0, 0.1, 0.01, 0.95], unk: [1, 0, 1, 0] }, 0.9);
    expect(p.path).toBe('model');
    expect(p.code).toBeUndefined();
    expect(p.unkBoxes).toBe(2);
    expect(p.unkMaskedIds).toEqual(['k']);
    expect(p.candidates.map((c) => [c.boxId, c.reason])).toEqual([
      ['k', SEMANTIC_REASONS.FAILCLOSED],
      ['t', SEMANTIC_REASONS.MODEL],
    ]);
    expect(p.failClosed).toBe(0);
  });

  it('<unk> 逐框遮也不看 keep；整幀失敗時 unkBoxes 是 0', () => {
    const keepAll = () => true;
    const p = planSemantic(boxes, dec, { kind: 'ok', window: [0, 1, 2, 3], probs: [0, 0, 0, 0], unk: [0, 1, 0, 0] }, 0.9, keepAll);
    expect(p.unkMaskedIds).toEqual(['m']);
    const f = planSemantic(boxes, dec, { kind: 'failed', code: 'MODEL_TIMEOUT' }, 0.9);
    expect([f.unkBoxes, f.unkMaskedIds]).toEqual([0, []]);
    expect(() => planSemantic(boxes, dec, { kind: 'ok', window: [0, 1], probs: [0, 0], unk: [0] }, 0.9)).toThrow('semantic_unk_length');
  });

  it('超過視窗的框 fail-closed（規則已遮的除外），記 MODEL_TRUNCATED_768', () => {
    const p = planSemantic(boxes, dec, { kind: 'ok', window: [1, 2], probs: [0, 0] }, 0.9);
    expect(p.path).toBe('truncated');
    expect(p.code).toBe('MODEL_TRUNCATED_768');
    expect(p.truncated).toBe(2);
    expect(p.candidates.map((c) => [c.boxId, c.reason])).toEqual([['t', SEMANTIC_REASONS.FAILCLOSED]]); // r 已被規則遮
  });

  it('單幀失敗 → 所有規則沒遮的框整框遮；keep 預設一個都不留', () => {
    const p = planSemantic(boxes, dec, { kind: 'failed', code: 'MODEL_TIMEOUT' }, 0.9);
    expect(p.path).toBe('failclosed');
    expect(p.code).toBe('MODEL_TIMEOUT');
    expect(p.candidates.map((c) => c.boxId)).toEqual(['m', 'k', 't']);
    expect(p.failClosed).toBe(3);
  });

  it('keep 判斷函式可替換（ADR-015 定案後）', () => {
    const keepLabel = (d: Decision | undefined) => d?.boxId === 'k';
    const p = planSemantic(boxes, dec, { kind: 'failed', code: 'MODEL_ERROR' }, 0.9, keepLabel);
    expect(p.candidates.map((c) => c.boxId)).toEqual(['m', 't']);
  });

  it('KEEP_HEADER（PM 12-16 更正）：只留 boxRole=header；規則判成 label 的敏感值在 fail-closed 幀上必須遮', () => {
    const bs = [box('h', 0, 0, 10, 10), box('l', 0, 20, 10, 10), box('c', 0, 40, 10, 10), box('hm', 0, 60, 10, 10), box('n', 0, 80, 10, 10)];
    const d = (boxId: string, boxRole: Decision['boxRole'], action: Decision['action'] = 'keep'): [string, Decision] => [
      boxId,
      { boxId, action, reason: 'X', confidence: 1, boxRole, ...(action === 'mask' ? { category: 'phone' as const } : {}) },
    ];
    // 'l'：文字剛好等於標籤詞（例如「姓名」）但其實是敏感值，規則判成 label、keep
    const dec = new Map<string, Decision>([d('h', 'header'), d('l', 'label'), d('c', 'content'), d('hm', 'header', 'mask')]);
    for (const code of ['MODEL_TIMEOUT', 'MODEL_ERROR', 'MODEL_RECOVERING'] as const) {
      const p = planSemantic(bs, dec, { kind: 'failed', code }, 0.9, KEEP_HEADER);
      expect(p.candidates.map((c) => c.boxId)).toEqual(['l', 'c', 'n']); // h 留、hm 已被規則遮、n 沒有判定 → 遮
      expect(p.failClosed).toBe(3);
    }
    // 視窗外（> maxBoxes）的框一樣只留 header
    const t = planSemantic(bs, dec, { kind: 'ok', window: [4], probs: [0] }, 0.9, KEEP_HEADER);
    expect(t.candidates.map((c) => c.boxId)).toEqual(['l', 'c']);
    // 逐框 <unk> 不套用 keep：header 也遮
    const u = planSemantic(bs, dec, { kind: 'ok', window: [0, 1, 2, 3, 4], probs: [0, 0, 0, 0, 0], unk: [1, 0, 0, 0, 0] }, 0.9, KEEP_HEADER);
    expect(u.candidates.map((c) => c.boxId)).toEqual(['h']);
  });

  it('worker 用 KEEP_HEADER', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/sender/analysis.worker.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/planSemantic\(boxes, byId, outcome, [^)]*, KEEP_HEADER\)/);
  });

  it('沒有 decision 的框也 fail-closed', () => {
    const p = planSemantic([box('x', 0, 0, 1, 1)], new Map(), { kind: 'failed', code: 'MODEL_SKIPPED_BUDGET' }, 0.9, KEEP_NONE);
    expect(p.candidates.map((c) => c.boxId)).toEqual(['x']);
  });

  it('任何 NaN／Infinity → 整幀 fail-closed（MODEL_OUTPUT_INVALID）', () => {
    const p = planSemantic(boxes, dec, { kind: 'ok', window: [0, 1, 2, 3], probs: [0, NaN, 0, 0] }, 0.9);
    expect(p.path).toBe('failclosed');
    expect(p.code).toBe('MODEL_OUTPUT_INVALID');
    expect(p.candidates.map((c) => c.boxId)).toEqual(['m', 'k', 't']);
  });

  it('probs 與視窗長度不符就丟錯（不默默少判）', () => {
    expect(() => planSemantic(boxes, dec, { kind: 'ok', window: [0, 1], probs: [0] }, 0.9)).toThrow('semantic_probs_length');
  });
});
