/**
 * 語意整頁模型（fp16，onnxruntime-web WebGPU EP）：載入、驗證、推論（ADR-013 補充 C、E；§M.10 第 2 項）。
 * 只在 analysis worker 內使用，和 PP-OCR 共用同一個 WebGPU 裝置，依序執行（不平行）。
 *
 * - 載入：/semantic/manifest.json → 模型與 vocab；privacy-core 的 verifyModelBinding 驗證 sha256、規則指紋、
 *   reason_vocab、特徵版本（'fr=glyph-v1'）。任何不符 → SemanticSessionError('SEMANTIC_VERSION_MISMATCH')。
 * - 推論：方案 B 視窗（閱讀順序前 maxBoxes 框）；執行前以成本估計檢查剩餘預算，不夠就不跑（MODEL_SKIPPED_BUDGET）。
 *   推論沒辦法中途取消：逾時就讓這一幀 fail-closed，下一幀若前一次推論還沒結束 → MODEL_SKIPPED_BUDGET（不排隊）。
 * - 回傳只有機率，不含文字；文字只在 worker 記憶體裡用來斷詞。
 */
import * as ort from 'onnxruntime-web/jspi';
// W7／ADR-002 §2：wasm 一律同源自架。和 ppocr.ts 相同的明確路徑（不依賴打包工具或函式庫的預設值）
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm?url';
import { WEB_FONT_K } from '../segments';
import { preprocessFingerprint } from '../preprocess';
import { DEFAULT_DEADLINE_MS, encodeReasonIds, verifyModelBinding, type Decision, type ModelBinding, type TextBox } from '@anon/privacy-core';
import { encodePage, FEATURES_ID } from './features';
import { modelWindow, type SemanticOutcome } from './plan';
import { createTokenizer, parseVocab, type Tokenizer } from './tokenizer';

/** SEMANTIC_PERSISTENT_FAILURE：ADR-015 T_escalate，單幀失敗持續太久，升級為工作階段失敗（分享中終止） */
export type SemanticDiag = 'SEMANTIC_LOAD_FAILED' | 'SEMANTIC_VERSION_MISMATCH' | 'SEMANTIC_DEVICE_LOST' | 'SEMANTIC_PERSISTENT_FAILURE';

export class SemanticSessionError extends Error {
  constructor(
    readonly diag: SemanticDiag,
    readonly detail: string,
  ) {
    super(diag);
  }
}

/** 量測建置專用的故障注入（VITE_PERF_PROBE=1 才生效；正式建置一律 none）。 */
/** skip：命中的幀強制「預算不夠而跳過」（ADR-015 的 neutral 事件，不計入 T_escalate），不實際延遲 */
export type ModelFault = 'none' | 'timeout' | 'overrun' | 'error' | 'nan' | 'skip' | 'mismatch' | 'mismatch-failclosed' | 'loadfail' | 'devicelost';
export const MODEL_FAULT: ModelFault =
  import.meta.env.VITE_PERF_PROBE === '1' ? ((import.meta.env.VITE_PERF_MODEL_FAULT as ModelFault | undefined) ?? 'none') : 'none';
const MODEL_DELAY_MS = import.meta.env.VITE_PERF_PROBE === '1' ? Number(import.meta.env.VITE_PERF_MODEL_DELAY_MS) || 0 : 0;
const FAULT_AFTER = import.meta.env.VITE_PERF_PROBE === '1' ? Number(import.meta.env.VITE_PERF_MODEL_FAULT_AFTER) || 0 : 0;
const FAULT_PLAN_RAW = import.meta.env.VITE_PERF_PROBE === '1' ? String(import.meta.env.VITE_PERF_MODEL_FAULT_PLAN ?? '') : '';
/** overrun 故障的推論持續時間（ms）：預設 2 × 幀 deadline（ADR-015 驗收「推論實際上持續 2 × deadline」） */
export const OVERRUN_MS =
  import.meta.env.VITE_PERF_PROBE === '1' ? Number(import.meta.env.VITE_PERF_MODEL_OVERRUN_MS) || 2 * DEFAULT_DEADLINE_MS : 0;

/**
 * 單幀故障的種類：timeout／overrun／error／nan 是真正的失敗；skip 讓預算檢查不通過（和自然超出預算走同一行程式）；
 * success 強制該時間窗不注入任何故障。兩種逾時（ADR-015 驗收，核心 12-16）都讓推論真的一直佔著 m.inflight：
 * - timeout：推論在 T_model 之後 50 ms 才真正開始，因此在 T_model 之後、下一幀 deadline 之前結束（案例 1–5）。
 * - overrun：推論先佔住 OVERRUN_MS（預設 2 × deadline）才真正開始，下一幀等它結束後超過 deadline → stall 終止。
 */
export type FrameFault = 'timeout' | 'overrun' | 'error' | 'nan' | 'skip' | 'success';
export type FaultWindow = { kind: FrameFault; from: number; to: number };

/** VITE_PERF_MODEL_FAULT_PLAN='timeout:0-20000,skip:20000-40000,success:20000-20001'（ms，相對分享中第一幀分析；[from, to)） */
export function parseFaultPlan(raw: string): FaultWindow[] {
  if (!raw.trim()) return [];
  return raw.split(',').map((part) => {
    const m = /^\s*(timeout|overrun|error|nan|skip|success):(\d+)-(\d+)\s*$/.exec(part);
    if (!m) throw new Error(`bad VITE_PERF_MODEL_FAULT_PLAN entry: ${part}`);
    return { kind: m[1] as FrameFault, from: Number(m[2]), to: Number(m[3]) };
  });
}

/** t（相對第一幀）落在哪個時間窗；多個重疊時 success 優先，其次依列出的順序。 */
export function faultAt(plan: readonly FaultWindow[], t: number): FrameFault | null {
  const hit = plan.filter((w) => t >= w.from && t < w.to);
  if (hit.some((w) => w.kind === 'success')) return 'success';
  return hit[0]?.kind ?? null;
}

/** 正式建置：PROBE 是常數 false，下列故障注入的程式碼都會被打包工具移除（dist 不含量測程式）。 */
const PROBE = import.meta.env.VITE_PERF_PROBE === '1';
const FAULT_PLAN = PROBE ? parseFaultPlan(FAULT_PLAN_RAW) : [];
/**
 * 量測建置專用（PM 12-16 核准）：v8 模型出來之前，只為了量時間，跳過規則指紋與 reasonVocab 涵蓋範圍的比對
 * （sha256、大小、結構、特徵版本照驗；查不到的理由一律對應 <unk>）。只有 VITE_PERF_PROBE=1 也開著時才有效，
 * 單獨開會讓建置失敗（fetch-semantic-model.mjs）；正式建置的 dist 不會有這段程式（check-dist-probe.mjs）。
 * 這種建置的結果只能當時間數字，不能當外露或結案的證據。S2 的 data-diag-detail 標示 UNBOUND_PROBE。
 */
export const UNBOUND = PROBE && import.meta.env.VITE_PERF_SEMANTIC_UNBOUND === '1';
/**
 * 量測建置專用（QA 12-16）：把列出的理由強制對應到 <unk>，在正式綁定的建置裡造出逐框 fail-closed 的框。
 * 例如 VITE_PERF_FORCE_UNK_REASONS=HS_CODE_LABEL,QUANTITY_NOT_AMOUNT。正式建置沒有這段程式。
 */
export const FORCE_UNK: ReadonlySet<string> = new Set(
  PROBE
    ? String(import.meta.env.VITE_PERF_FORCE_UNK_REASONS ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [],
);
let faultOrigin: number | null = null;

/**
 * 這一幀要注入的故障。sharing = false（自檢）時不套用時間窗計畫。
 * 時間窗計畫優先；沒有命中時，FAULT=timeout|error|nan|skip 從第 FAULT_AFTER 次推論之後每次注入。
 */
function frameFault(sharing: boolean, run: number): FrameFault | null {
  if (sharing && FAULT_PLAN.length) {
    faultOrigin ??= now();
    const f = faultAt(FAULT_PLAN, now() - faultOrigin);
    if (f) return f === 'success' ? null : f;
  }
  if ((MODEL_FAULT === 'timeout' || MODEL_FAULT === 'overrun' || MODEL_FAULT === 'error' || MODEL_FAULT === 'nan' || MODEL_FAULT === 'skip') && run > FAULT_AFTER) return MODEL_FAULT;
  return null;
}

export const INPUT_NAMES = ['ids', 'tmask', 'geo', 'cxy', 'fr', 'rule', 'rid', 'bmask'] as const;

/**
 * 推論成本估計（ms）：AI 科學家的 WebGPU bench（§J.9：400 框 p95 22.7、1500 框約 102）線性外插，再乘 1.5 的安全係數。
 * 第八輪 QA 量完 768 框與帳號密集頁後再校正。
 */
export function modelCostMs(n: number): number {
  return 1.5 * (5 + 0.065 * n);
}

export const semanticTiming = { encode: 0, run: 0, runs: 0 };

export type SemanticModel = {
  session: ort.InferenceSession;
  binding: ModelBinding;
  tokenizer: Tokenizer;
  threshold: number;
  maxBoxes: number;
  /** 前一次推論還沒結束（逾時後仍在 GPU 上跑） */
  inflight: Promise<unknown> | null;
  runs: number;
};

async function fetchBytes(url: string): Promise<Uint8Array> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`fetch ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

export async function loadSemantic(origin: string): Promise<SemanticModel> {
  const base = MODEL_FAULT === 'loadfail' ? '/semantic-missing/' : '/semantic/';
  let manifest: unknown;
  let model: Uint8Array;
  let vocabBytes: Uint8Array;
  try {
    manifest = await (await fetch(new URL(`${base}manifest.json`, origin).href)).json();
    const m = manifest as { model?: { file?: unknown }; tokenizer?: { file?: unknown } };
    const file = (f: unknown) => (typeof f === 'string' && /^[\w.-]+$/.test(f) ? f : 'invalid');
    model = await fetchBytes(new URL(`${base}${file(m.model?.file)}`, origin).href);
    vocabBytes = await fetchBytes(new URL(`${base}${file(m.tokenizer?.file)}`, origin).href);
  } catch (e) {
    throw new SemanticSessionError('SEMANTIC_LOAD_FAILED', e instanceof Error ? e.message : 'fetch');
  }
  // PREPROCESS_FINGERPRINT（PM 裁定 12-16）：fontPxScale 以數值綁、digest 綁 det／rec／切段／順序／解析度（preprocess.ts）
  // 不符 → PREPROCESS_MISMATCH → 和其他綁定錯誤一樣是 SEMANTIC_VERSION_MISMATCH
  const preprocess = { fontPxScale: WEB_FONT_K, digest: await preprocessFingerprint() };
  const verified = await verifyModelBinding(manifest, { model, tokenizer: vocabBytes }, UNBOUND ? unboundOptions(manifest) : { features: FEATURES_ID, preprocess });
  if (!verified.ok) throw new SemanticSessionError('SEMANTIC_VERSION_MISMATCH', verified.code);
  if (MODEL_FAULT === 'mismatch' || MODEL_FAULT === 'mismatch-failclosed') throw new SemanticSessionError('SEMANTIC_VERSION_MISMATCH', 'PROBE_FAULT');
  const { binding } = verified;
  const t = binding.manifest.tokenizer;
  const tokenizer = createTokenizer(parseVocab(new TextDecoder('utf-8', { fatal: true }).decode(vocabBytes)), {
    doLowerCase: t.doLowerCase,
    tokenizeChineseChars: t.tokenizeChineseChars,
    stripAccents: t.stripAccents,
    maxLen: t.maxLen,
  });
  let session: ort.InferenceSession;
  ort.env.wasm.wasmPaths = { wasm: ortWasmUrl };
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  try {
    // 和 PP-OCR 一樣只走 WebGPU；呼叫端保證 OCR 的 session 已建立完成（1.31.1 不允許同時建立兩個 WebGPU session）
    session = await ort.InferenceSession.create(model, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' });
  } catch (e) {
    throw new SemanticSessionError('SEMANTIC_LOAD_FAILED', e instanceof Error ? e.message : 'session');
  }
  const names = new Set(session.inputNames);
  if (INPUT_NAMES.some((n) => !names.has(n)) || !session.outputNames.includes('prob')) {
    throw new SemanticSessionError('SEMANTIC_VERSION_MISMATCH', 'MODEL_IO_MISMATCH');
  }
  return { session, binding, tokenizer, threshold: binding.manifest.threshold, maxBoxes: binding.manifest.maxBoxes, inflight: null, runs: 0 };
}

const now = () => performance.now();

/**
 * UNBOUND（量測建置）的綁定選項：規則指紋取 manifest 自己的值，不檢查 reasonVocab 涵蓋（PM 12-16）。
 * requiredReasons 用 manifest 自己的 untrainedReasons，不是空陣列：verifyModelBinding 要求每個
 * untrainedReason 都屬於 requiredReasons（「這一版規則的理由」），空陣列會讓它們全部被當成 stray 而拒絕。
 * 涵蓋檢查（required 都在 vocab 或 untrained 裡）在這個選擇下必然通過，等於跳過。
 */
export function unboundOptions(manifest: unknown): {
  features: string;
  expectedRules: { digest: string; reasonsSha256: string };
  requiredReasons: string[];
  preprocess: { fontPxScale: number; digest?: string };
} {
  const m = manifest as { rules?: { digest?: unknown; reasonsSha256?: unknown }; untrainedReasons?: unknown; preprocess?: { fontPxScale?: unknown; digest?: unknown } };
  const untrained = Array.isArray(m.untrainedReasons) ? m.untrainedReasons.filter((x): x is string => typeof x === 'string') : [];
  // 前處理和規則一樣取 manifest 自己的值：UNBOUND 只量時間，不宣稱模型和這份前處理綁定
  const pre = m.preprocess ?? {};
  return {
    features: FEATURES_ID,
    expectedRules: { digest: String(m.rules?.digest), reasonsSha256: String(m.rules?.reasonsSha256) },
    requiredReasons: untrained,
    preprocess: { fontPxScale: Number(pre.fontPxScale), ...(typeof pre.digest === 'string' ? { digest: pre.digest } : {}) },
  };
}

/** UNBOUND（量測建置）：查不到的理由對應 <unk>，只為了讓模型照常執行以量時間。 */
function unboundReasonIds(b: ModelBinding, reasons: readonly string[]): { ok: true; ids: Int32Array } {
  const unk = b.reasonIds.get('<unk>') ?? 1;
  return { ok: true, ids: Int32Array.from(reasons, (r) => b.reasonIds.get(r) ?? unk) };
}

/** 一次推論（不檢查預算）。回傳 [n] 機率。 */
async function infer(m: SemanticModel, t: ReturnType<typeof encodePage>): Promise<Float32Array> {
  const n = t.n;
  const L = t.maxLen;
  const feeds: Record<string, ort.Tensor> = {
    ids: new ort.Tensor('int64', t.ids, [1, n, L]),
    tmask: new ort.Tensor('bool', t.tmask, [1, n, L]),
    geo: new ort.Tensor('float32', t.geo, [1, n, 6]),
    cxy: new ort.Tensor('float32', t.cxy, [1, n, 4]),
    fr: new ort.Tensor('float32', t.fr, [1, n]),
    rule: new ort.Tensor('int64', t.rule, [1, n]),
    rid: new ort.Tensor('int64', t.rid, [1, n]),
    bmask: new ort.Tensor('bool', t.bmask, [1, n]),
  };
  const r = await m.session.run(feeds);
  const out = r.prob!;
  const data = (await out.getData()) as Float32Array;
  out.dispose();
  if (data.length !== n) throw new Error('prob_shape');
  return data;
}

/**
 * 對一幀跑模型（方案 B）。不丟錯：任何失敗都回傳 { kind: 'failed' }，由 planSemantic 整幀 fail-closed。
 * W、H 與框座標同單位（分析影格的實體像素）。
 */
export async function runSemantic(
  m: SemanticModel,
  boxes: readonly TextBox[],
  decisions: ReadonlyMap<string, Decision>,
  W: number,
  H: number,
  deadline: number,
  /** 分享中的幀（自檢為 false）：只有分享中才套用量測建置的時間窗故障計畫 */
  sharing = false,
): Promise<SemanticOutcome> {
  const win = modelWindow(boxes, m.maxBoxes);
  const failed = (code: Extract<SemanticOutcome, { kind: 'failed' }>['code']) => ({ kind: 'failed' as const, code, truncated: win.truncated });
  if (win.window.length === 0) return { kind: 'ok', window: [], probs: new Float32Array(0), truncated: win.truncated };
  // 前一次推論逾時後仍在 GPU 上跑：不排隊，這一幀算預算跳過（失敗已在逾時的那一幀記過）
  if (m.inflight) return failed('MODEL_SKIPPED_BUDGET');
  const fault = PROBE ? frameFault(sharing, m.runs + 1) : null;
  // 量測建置的 skip：把估計成本設成無限大，走和自然超出預算相同的這一行（ADR-015：不計為失敗）
  const probeSkip = PROBE && fault === 'skip' ? Infinity : 0;
  if (now() + MODEL_DELAY_MS + modelCostMs(win.window.length) + probeSkip > deadline) return failed('MODEL_SKIPPED_BUDGET');

  let t0 = now();
  const wb = win.window.map((i) => boxes[i]!);
  const reasons: string[] = [];
  const rule: number[] = [];
  for (const b of wb) {
    const d = decisions.get(b.id);
    if (!d) return failed('REASON_NOT_IN_VOCAB');
    reasons.push(d.reason);
    rule.push(d.action === 'mask' ? 1 : 0);
  }
  const rid = UNBOUND ? unboundReasonIds(m.binding, reasons) : encodeReasonIds(m.binding, reasons);
  if (!rid.ok) return failed('REASON_NOT_IN_VOCAB');
  const tensors = encodePage(wb, W, H, m.tokenizer, rule, rid.ids);
  // 逐框 fail-closed（PM 12-16）：理由對應到 <unk> 的框（正式綁定是 untrainedReasons；UNBOUND 另含查不到的理由）
  const unkId = m.binding.reasonIds.get('<unk>') ?? 1;
  if (PROBE && FORCE_UNK.size > 0) reasons.forEach((r, k) => FORCE_UNK.has(r) && (rid.ids[k] = unkId));
  const unk = Uint8Array.from(rid.ids, (id) => (id === unkId ? 1 : 0));
  semanticTiming.encode += now() - t0;

  t0 = now();
  m.runs++;
  const run = (async () => {
    if (PROBE && MODEL_DELAY_MS > 0) await new Promise((r) => setTimeout(r, MODEL_DELAY_MS));
    if (PROBE && fault === 'error') throw new Error('probe_fault');
    if (PROBE && fault === 'timeout') await new Promise((r) => setTimeout(r, Math.max(0, deadline - now()) + 50));
    if (PROBE && fault === 'overrun') await new Promise((r) => setTimeout(r, OVERRUN_MS));
    const p = await infer(m, tensors);
    if (PROBE && fault === 'nan') p[0] = NaN;
    return p;
  })();
  const inflight = run.finally(() => {
    if (m.inflight === inflight) m.inflight = null;
  });
  m.inflight = inflight;
  inflight.catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  // 沒有時限（自檢、deadline = Infinity）就不設計時器：setTimeout 的延遲超過 2^31−1 ms（含 Infinity）會被當成 0，
  // 立刻逾時（12-16 瀏覽器實測：自檢第一次就 MODEL_TIMEOUT，推論還在跑，下一次 OCR 就和它重疊，見 settleSemantic）。
  const timeout = Number.isFinite(deadline)
    ? new Promise<'timeout'>((r) => {
        timer = setTimeout(() => r('timeout'), Math.max(0, deadline - now()));
      })
    : new Promise<'timeout'>(() => undefined);
  try {
    const r = await Promise.race([run, timeout]);
    if (r === 'timeout') return failed('MODEL_TIMEOUT');
    // 輸出異常（NaN、Infinity、不在 [0, 1]）是真正的失敗（ADR-015），在這裡判定，health 才分得出來
    for (let k = 0; k < r.length; k++) if (!(r[k]! >= 0 && r[k]! <= 1)) return failed('MODEL_OUTPUT_INVALID');
    return { kind: 'ok', window: win.window, probs: r, truncated: win.truncated, unk };
  } catch {
    return failed('MODEL_ERROR');
  } finally {
    clearTimeout(timer);
    semanticTiming.run += now() - t0;
    semanticTiming.runs++;
  }
}

/**
 * 等前一次逾時後仍在跑的推論結束（不論成功或失敗）。OCR 和語意模型共用同一個 ORT wasm 實例（JSPI），
 * 一個 run 在等 GPU 時暫停，另一個 run 進入 wasm，就會共用到同一段堆疊記憶體，造成 memory access out of bounds
 * （12-16 瀏覽器實測，det 在語意推論還沒結束時執行）。所以每一幀在跑 OCR 之前先呼叫這個函式，同一時間只有一個 run。
 * 等待的時間算進這一幀的延遲；rec 預算照常從擷取時間起算，超過的批次照常整框遮（fail-closed）。
 */
export async function settleSemantic(m: SemanticModel | null): Promise<void> {
  const p = m?.inflight;
  if (p) await p.then(
    () => undefined,
    () => undefined,
  );
}

/** S2 暖機：最壞框數（maxBoxes）與一個典型框數各跑一次，shader 編譯不算進分享時的延遲。 */
export async function warmupSemantic(m: SemanticModel): Promise<void> {
  for (const n of [m.maxBoxes, Math.min(m.maxBoxes, 200)]) {
    const boxes = Array.from({ length: n }, (_, i) => ({ text: 'warmup', rect: { x: (i % 32) * 50, y: Math.floor(i / 32) * 30, w: 40, h: 20 }, fontPx: 14 }));
    const unk = m.binding.reasonIds.get('NO_RULE') ?? 1;
    await infer(m, encodePage(boxes, 1920, 1080, m.tokenizer, new Array(n).fill(0), new Array(n).fill(unk)));
  }
}

/** WebGPU 裝置遺失（OCR 與模型共用）：回傳一個在遺失時 resolve 的 promise；拿不到裝置就永遠不 resolve。 */
export async function deviceLost(): Promise<string> {
  const device = (await ort.env.webgpu.device) as unknown as { lost: Promise<{ reason?: string }>; destroy(): void } | undefined;
  if (!device) return new Promise<string>(() => undefined);
  if (MODEL_FAULT === 'devicelost') probeDevice = device;
  const info = await device.lost;
  return info?.reason ?? 'unknown';
}

let probeDevice: { destroy(): void } | null = null;
/** 量測建置：FAULT=devicelost 時，第 FAULT_AFTER 幀分析後呼叫 GPUDevice.destroy()，觸發真正的 device.lost。 */
export function maybeInjectDeviceLost(frames: number): void {
  if (MODEL_FAULT === 'devicelost' && probeDevice && frames >= Math.max(1, FAULT_AFTER)) {
    probeDevice.destroy();
    probeDevice = null;
  }
}
