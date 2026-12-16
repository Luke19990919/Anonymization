/**
 * runSemantic 的時限與「同一時間只有一個 ORT run」（12-16 瀏覽器實測發現的兩個問題）：
 * 1. deadline = Infinity（自檢）時 setTimeout(Infinity) 會立刻觸發 → 每次都 MODEL_TIMEOUT。
 * 2. 逾時後推論仍在跑；下一幀的 OCR 若同時進入同一個 ORT wasm 實例（JSPI）就會 memory access out of bounds。
 *    worker 在 OCR 之前呼叫 settleSemantic 等它結束。
 */
import { describe, expect, it, vi } from 'vitest';
import { RULES_FINGERPRINT, requiredReasonCodes, verifyModelBinding, type Decision } from '@anon/privacy-core';
import type { TextBox } from '@anon/privacy-core';
import { fakeSemanticBundle } from './helpers/fake-semantic-model';

const ctl = vi.hoisted(() => ({ delayMs: 0, fail: false, started: 0, finished: 0 }));
vi.mock('onnxruntime-web/jspi', () => ({
  env: { wasm: {}, webgpu: {} },
  Tensor: class {
    constructor(
      public type: string,
      public data: unknown,
      public dims: number[],
    ) {}
  },
  InferenceSession: { create: async () => ({}) },
}));
vi.mock('onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm?url', () => ({ default: '/assets/ort.wasm' }));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function model() {
  const { createTokenizer, parseVocab } = await import('../src/sender/semantic/tokenizer');
  const vocab: Record<string, number> = { '<pad>': 0, '<unk>': 1 };
  requiredReasonCodes().forEach((c, i) => (vocab[c] = i + 2));
  const b = fakeSemanticBundle(RULES_FINGERPRINT, vocab);
  const v = await verifyModelBinding(b.manifest, { model: b.model, tokenizer: b.vocab }, { features: 'fr=glyph-v1', preprocess: b.manifest.preprocess });
  if (!v.ok) throw new Error(JSON.stringify(v));
  const session = {
    run: async (feeds: Record<string, { dims: number[] }>) => {
      ctl.started++;
      await sleep(ctl.delayMs);
      ctl.finished++;
      if (ctl.fail) throw new Error('gpu');
      const n = feeds.ids!.dims[1]!;
      return { prob: { getData: async () => new Float32Array(n).fill(0.5), dispose: () => undefined } };
    },
  };
  const tokenizer = createTokenizer(parseVocab(new TextDecoder().decode(b.vocab)), { doLowerCase: true, tokenizeChineseChars: true, stripAccents: true, maxLen: 16 });
  return { session, binding: v.binding, tokenizer, threshold: 0.9, maxBoxes: 768, inflight: null, runs: 0 } as unknown as import('../src/sender/semantic/model').SemanticModel;
}

const reason = () => requiredReasonCodes()[0]!;
const boxes: TextBox[] = [
  { id: 'a', text: '電話', rect: { x: 0, y: 0, w: 40, h: 20 }, confidence: 1, fontPx: 14 },
  { id: 'b', text: '電話', rect: { x: 0, y: 30, w: 40, h: 20 }, confidence: 1, fontPx: 14 },
];
const decisions = () =>
  new Map<string, Decision>(boxes.map((x) => [x.id, { boxId: x.id, action: 'keep', reason: reason(), confidence: 1, boxRole: 'content' } as Decision]));

describe('runSemantic 的時限', () => {
  it('deadline = Infinity（自檢）不會逾時：等推論跑完', async () => {
    const { runSemantic } = await import('../src/sender/semantic/model');
    const m = await model();
    ctl.delayMs = 40;
    ctl.fail = false;
    const r = await runSemantic(m, boxes, decisions(), 1920, 1080, Infinity);
    expect(r.kind).toBe('ok');
  });

  it('有限的 deadline 照常逾時（MODEL_TIMEOUT），推論留在 inflight', async () => {
    const { runSemantic, settleSemantic } = await import('../src/sender/semantic/model');
    const m = await model();
    ctl.delayMs = 120;
    ctl.fail = false;
    const before = ctl.finished;
    const r = await runSemantic(m, boxes, decisions(), 1920, 1080, performance.now() + 30);
    expect(r).toMatchObject({ kind: 'failed', code: 'MODEL_TIMEOUT' });
    expect(m.inflight).not.toBeNull();
    expect(ctl.finished).toBe(before); // 還在跑
    await settleSemantic(m);
    expect(ctl.finished).toBe(before + 1); // OCR 之前一定已經結束
    expect(m.inflight).toBeNull();
  });

  it('settleSemantic：失敗的 inflight 也會等完，不丟錯；沒有 inflight 或沒有模型就立刻返回', async () => {
    const { runSemantic, settleSemantic } = await import('../src/sender/semantic/model');
    const m = await model();
    ctl.delayMs = 80;
    ctl.fail = true;
    const r = await runSemantic(m, boxes, decisions(), 1920, 1080, performance.now() + 20);
    expect(r).toMatchObject({ kind: 'failed', code: 'MODEL_TIMEOUT' });
    await expect(settleSemantic(m)).resolves.toBeUndefined();
    expect(m.inflight).toBeNull();
    await expect(settleSemantic(m)).resolves.toBeUndefined();
    await expect(settleSemantic(null)).resolves.toBeUndefined();
  });
});

describe('worker 在 OCR 之前等語意推論', () => {
  it('recognize 先呼叫 settleSemantic，才跑 det', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/sender/analysis.worker.ts', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('async function recognize('), src.indexOf('async function analyze('));
    const settle = body.indexOf('await settleSemantic(semantic)');
    const det = body.indexOf('runDet(');
    expect(settle).toBeGreaterThan(0);
    expect(settle).toBeLessThan(det);
  });
});

describe('故障計畫的 overrun（ADR-015 驗收，核心 12-16）', () => {
  it('parseFaultPlan 接受 overrun', async () => {
    const { parseFaultPlan } = await import('../src/sender/semantic/model');
    expect(parseFaultPlan('timeout:0-20000,overrun:20000-40000')).toEqual([
      { kind: 'timeout', from: 0, to: 20000 },
      { kind: 'overrun', from: 20000, to: 40000 },
    ]);
  });

  it('overrun：推論真的佔著 inflight 至少 OVERRUN_MS，race 只判逾時', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_PERF_PROBE', '1');
    vi.stubEnv('VITE_PERF_MODEL_FAULT', 'overrun');
    vi.stubEnv('VITE_PERF_MODEL_OVERRUN_MS', '150');
    try {
      const mod = await import('../src/sender/semantic/model');
      expect(mod.OVERRUN_MS).toBe(150);
      const m = await model();
      ctl.delayMs = 0;
      ctl.fail = false;
      const started = ctl.started;
      const t0 = performance.now();
      const r = await mod.runSemantic(m, boxes, decisions(), 1920, 1080, performance.now() + 30);
      expect(r).toMatchObject({ kind: 'failed', code: 'MODEL_TIMEOUT' });
      expect(ctl.started).toBe(started); // 還在 overrun 的延遲裡，GPU 推論還沒開始
      expect(m.inflight).not.toBeNull();
      await mod.settleSemantic(m);
      expect(ctl.started).toBe(started + 1); // 延遲之後真的推論
      expect(performance.now() - t0).toBeGreaterThanOrEqual(145);
      expect(m.inflight).toBeNull();
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('正式建置（沒有 VITE_PERF_PROBE）OVERRUN_MS 是 0，故障一律 none', async () => {
    vi.resetModules();
    const mod = await import('../src/sender/semantic/model');
    expect(mod.OVERRUN_MS).toBe(0);
    expect(mod.MODEL_FAULT).toBe('none');
  });
});

describe('SEMANTIC_INFERENCE_OVERRUN（本機遙測）', () => {
  it('countLocal 只在記憶體計數', async () => {
    const { countLocal, localCount } = await import('../src/sender/local-telemetry');
    const before = localCount('SEMANTIC_INFERENCE_OVERRUN');
    countLocal('SEMANTIC_INFERENCE_OVERRUN');
    expect(localCount('SEMANTIC_INFERENCE_OVERRUN')).toBe(before + 1);
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/sender/local-telemetry.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/fetch\(|sendBeacon|WebSocket|XMLHttpRequest|localStorage|sessionStorage|indexedDB/);
  });

  it('worker 在 MODEL_TIMEOUT 後回報 inflight；pipeline 在 timeout／stall 終止時、推論還在跑才記 overrun', async () => {
    const { readFileSync } = await import('node:fs');
    const w = readFileSync(new URL('../src/sender/analysis.worker.ts', import.meta.url), 'utf8');
    expect(w).toMatch(/outcome\.code === 'MODEL_TIMEOUT'\) watchInflight\(\)/);
    expect(w).toMatch(/type: 'semantic-inflight', busy: true/);
    expect(w).toMatch(/type: 'semantic-inflight', busy: false/);
    const p = readFileSync(new URL('../src/sender/pipeline.ts', import.meta.url), 'utf8');
    const fatal = p.slice(p.indexOf('  private fatal(reason: FatalReason): void {'), p.indexOf('  stop(): void {'));
    expect(fatal).toMatch(/\(reason === 'timeout' \|\| reason === 'firstFrameTimeout'\) && this\.semanticBusy/);
    expect(fatal).toMatch(/countLocal\('SEMANTIC_INFERENCE_OVERRUN'\)/);
    expect(p).toMatch(/this\.semanticBusy = e\.data\.busy/);
  });
});
