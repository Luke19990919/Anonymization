/// <reference lib="webworker" />
/**
 * 分析 worker：PP-OCRv5（WebGPU，ADR-013）→ classify → planMasks → OffscreenCanvas 不透明遮蔽 → 遮罩抽樣驗證。
 * 原始影格只存在這個 worker 的記憶體裡；回傳給主執行緒的只有「遮蔽後」影像。
 * 任何例外都回報 rejected（fail closed），絕不回傳原始影像。
 *
 * ADR-005 b′（PP-OCR 版）：
 *  - 整張影格與上一幀逐位元組相同（compareTiles 全部未變）→ 沿用上一幀的文字框，不跑 det／rec。
 *  - 否則 det 整頁跑（形狀在一次分享中固定，不會觸發 shader 重編），rec 只跑裁切像素與上一幀不同的框。
 *  - 每一幀都對整頁文字框做完整的 classify 與 planMasks（不是 L1 快取放行）。
 *  快取只在記憶體，worker 結束（分享結束／終止）即清除。
 */
import {
  MaskPlanningError,
  applyScopeV1,
  classify,
  compareTiles,
  explain,
  planMasks,
  toLuma,
  type Candidate,
  type Decision,
  type MaskRect,
  type RejectReason,
  type TextBox,
  rectCoveredByMasks,
  scopeFilterCandidates,
  scopeShapeFilter,
  type ScopeResult,
} from '@anon/privacy-core';
import { p95 } from '../shared/release-status';
import { CONFIG, SEMANTIC_MODEL_BUILD } from '../shared/config';
import { blankColumnFn, createPpOcr, ortWebGpuDevice, runDet, runRec, splitLongBox, timing, warmup, type PpOcr, type RecResult } from './ppocr';
import { InitError, classifyInitError } from './init-diag';
import { readGpuInfo } from './gpu-info';
import { INK_DELTA, RecCache, medianBoxHeight } from './rec-cache';
import { mergeSegments } from './segments';
import { FAIL_CLOSED_AMOUNTS, digitNeighborScan, lineCandidates } from './lines';
import { SCOPE_V1, amountContext, cardMasks, scopeProbe, scopeUnreadable, withCardMasks, withCardOrigins, type ScopeProbe } from './scope-v1';
import { INPUT_RECTS_MODE, detectInputRects, glyphStats, type InkRect, type InputRect, type InputRectReject } from './input-rects';
import { InputLocks, caretIn, scopeInputRects, textIn } from './input-locks';
import { isUnreadable, unreadableCandidates } from './unreadable';
import { maskProbe, type ProbeMaskInfo } from './mask-probe';
import { spanBoxIds, spanOffOutcome, stripSpans } from './span-off';
import { conservativeCandidates, noSplitCandidates } from './incomplete-failclosed';
import { REC_SHORT_W, recWidth } from './ppocr';
import { MaskPaintError, analysisContext, paintMasks, verifyMasks } from './sanitize';
import { SELFTEST_TARGETS, drawGridScreen, drawSelftestScreen } from './selftest-screen';
import type { FromWorker, MaskOrigin, ProbeBoxRow, ProbeSegRow, RejectDetail, ToWorker } from './worker-protocol';
import { candidatesFromDecisions, maskOrigins } from './semantic/candidates';
import { KEEP_HEADER, outcomeKind, planSemantic, type ModelCode, type ModelOutcomeKind, type ModelPath, type SemanticOutcome } from './semantic/plan';
import { SemanticHealth, type HealthEvent } from './semantic/health';
import { UNBOUND, deviceLost, loadSemantic, maybeInjectDeviceLost, MODEL_FAULT, runSemantic, semanticTiming, SemanticSessionError, settleSemantic, warmupSemantic, type SemanticModel } from './semantic/model';

declare const self: DedicatedWorkerGlobalScope;

const TILE = 32;
let ocr: PpOcr | null = null;
let rawCanvas: OffscreenCanvas | null = null;
let outCanvas: OffscreenCanvas | null = null;
let idSeq = 0;
const nextId = () => `b${++idSeq}`;

/**
 * 上一幀（只在記憶體）：像素與文字框，供整幀未變時沿用。complete = false：有框因 rec 預算被整框遮蔽，不可沿用。
 * inputRects（v1.8b）：同一份像素和文字框算出的輸入框外框，和文字框一起沿用（只有幾何）。
 */
type Cache = { key: string; pixels: Uint8Array; boxes: TextBox[]; complete: boolean; notRecognized: Set<string>; incomplete: Incomplete; nonBlankP: Map<string, number>; inputRects: readonly InputRect[]; inkRects: readonly InkRect[] };

/** rec 沒跑完的幀（v8 阻擋項）：'budget' = 有預算內沒送的段落；'nosplit' = 只有找不到切點的框；null = 完整 */
export type Incomplete = 'budget' | 'nosplit' | null;

/**
 * 量測建置的 rec 跳過故障注入（VITE_PERF_REC_FAULT=short｜random30:<seed>；halfbudget 在 pipeline 端把預算減半）。
 * 正式建置整段被移除（check-dist-probe 的 REC_FAULT／rec_fault／random30／halfbudget 標記）。
 */
const REC_FAULT: { mode: 'short' } | { mode: 'random'; seed: number } | null = (() => {
  if (import.meta.env.VITE_PERF_PROBE !== '1') return null;
  const v = String(import.meta.env.VITE_PERF_REC_FAULT ?? '');
  if (v === 'short') return { mode: 'short' };
  const m = /^random30:(\d+)$/.exec(v);
  return m ? { mode: 'random', seed: Number(m[1]) } : null;
})();
let faultFrame = 0;
/** 自我檢測期間不注入故障（自我檢測要求讀不出字的框 = 0，故障只用在分享中的影格） */
let inSelftest = false;
/** 固定 seed 的雜湊亂數（mulberry32 的一步），[0, 1) */
function faultRand(seed: number, frame: number, i: number): number {
  let t = (seed ^ Math.imul(frame, 0x9e3779b1) ^ Math.imul(i + 1, 0x85ebca6b)) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
let cache: Cache | null = null;
const recCache = new RecCache();
// v1.8.2 修正 B：輸入框的上鎖表（只有幾何和數字，最多 64 筆，不送出 worker）；locksKey = 建表時的畫面尺寸
const inputLocks = new InputLocks();
let locksKey = '';
let lastBoxes: TextBox[] = []; // 只在量測建置使用（合成畫面除錯）

/**
 * 語意模型（ADR-013 補充 E；功能旗標 CONFIG.semanticModel）。
 * - semantic：載入並驗證成功的模型。
 * - semanticSessionFailClosed：工作階段層級失敗且 CONFIG.semanticSessionFailure = 'failclosed' → 每一幀 fail-closed。
 * - 旗標開啟時，模型沒有就緒（init-semantic 尚未成功）就不可能分析影格：analyze 一律整幀 fail-closed。
 */
let semantic: SemanticModel | null = null;
let semanticSessionFailClosed = false;
let framesAnalyzed = 0;
/** ADR-015：分享中（useCache = true）的恢復與升級；自檢不計 */
const health = new SemanticHealth();
/** ADR-015 事件分類：預算跳過不算失敗（不開始也不清除 T_escalate 計時）。 */
function healthEvent(o: SemanticOutcome): HealthEvent {
  if (o.kind === 'ok') return 'success';
  return o.code === 'MODEL_SKIPPED_BUDGET' ? 'neutral' : 'failure';
}
const classifyTiming = { classify: 0, scope: 0, model: 0, failclosed: 0 };

function post(m: FromWorker, transfer: Transferable[] = []): void {
  self.postMessage(m, transfer);
}

/** 來源的像素尺寸必須等於分析影格（ImageBitmap、OffscreenCanvas 有 width／height；其他型別一律不接受）。 */
function sourceMatches(source: CanvasImageSource, w: number, h: number): boolean {
  const s = source as { width?: unknown; height?: unknown };
  return typeof s.width === 'number' && typeof s.height === 'number' && s.width === w && s.height === h;
}

function sized(c: OffscreenCanvas | null, w: number, h: number): OffscreenCanvas {
  return c && c.width === w && c.height === h ? c : new OffscreenCanvas(w, h);
}

function ctx2d(c: OffscreenCanvas): OffscreenCanvasRenderingContext2D {
  const ctx = c.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!ctx) throw new Reject('PIPELINE_FAULT', true);
  return ctx;
}

class Reject extends Error {
  constructor(
    readonly reason: RejectReason,
    readonly fatal = false,
    readonly detail?: RejectDetail,
  ) {
    super(reason);
  }
}

type Analysis = {
  bitmap: ImageBitmap;
  masks: MaskRect[];
  mode: 'full' | 'incremental';
  ocrFraction: number;
  /** 讀不出字而整框遮蔽的框數（REC_UNREADABLE，含預算遮蔽） */
  unreadable: number;
  /** rec 時間預算內來不及辨識、整框遮蔽的 det 框數（ADR-005 補充 B；incremental 為 0） */
  budgetMasked: number;
  incomplete: Incomplete;
  skippedBoxes: number;
  conservativeBoxes: number;
  /** 這一幀的 det 框數 */
  boxCount: number;
  /** 本次有跑 det（整頁分析）時才有：中位框高，行數 < 8 為 null（ADR-013 §7） */
  medianBoxH?: number | null;
  /** 語意模型：旗標關閉時為 off */
  modelPath: ModelPath;
  modelTruncated: number;
  modelCode?: ModelCode;
  /** 量測建置：每個遮罩的來源（與 masks 同序） */
  origins?: MaskOrigin[][];
  /** 量測建置：模型本身的結果與 ADR-015 的累計失敗時間 F_now */
  modelOutcome?: ModelOutcomeKind;
  escalateFailMs?: number;
  /** 量測建置：視窗內理由是 <unk> 的框數、其中逐框遮蔽的框數 */
  unkBoxes?: number;
  unkMasked?: number;
};

/** PP-OCR 整頁：det → rec（沿用相同裁切的結果）→ TextBox（chars 不填：CTC 位置估不準，planMasks 退回遮整框）。 */
async function recognize(
  px: Uint8Array,
  luma: Uint8Array,
  w: number,
  h: number,
  useCache: boolean,
  deadline: number,
): Promise<{ boxes: TextBox[]; recomputed: number; segments: number; budgetMasked: number; notRecognized: Set<string>; incomplete: Incomplete; nonBlankP: Map<string, number> }> {
  if (!ocr || !rawCanvas) throw new Reject('PIPELINE_FAULT', true);
  const o = ocr;
  const src = rawCanvas;
  // 整行長框切段只為了 rec 不壓縮（ppocr.ts splitLongBox）；辨識後同一個 det 框的段落合併回一個 TextBox 再 classify（segments.ts）
  // 同一個 ORT wasm 實例一次只能有一個 run：先等前一幀逾時後仍在跑的語意推論（model.ts settleSemantic）
  if (SEMANTIC_MODEL_BUILD) await settleSemantic(semantic);
  const plans = (await runDet(o, px, w, h)).map((b) => ({ b, split: splitLongBox(b, blankColumnFn(luma, w, b), blankColumnFn(luma, w, b, INK_DELTA)) }));
  const segs = plans.flatMap((p) => p.split?.segs ?? []);
  // ADR-005 補充 B：超過 deadline 的批次不送，那些段落回傳 null → 所屬 det 框整框遮蔽
  const rec = (miss: typeof segs) =>
    runRec(o, src, miss, deadline, !inSelftest).then((rs) => {
      // 量測建置限定（☆ 信心漂移調查）：記下第一次辨識的幀序號（命中快取時沿用這個值）
      if (import.meta.env.VITE_PERF_PROBE === '1') for (const r of rs) if (r) r.fr = framesAnalyzed;
      return rs;
    });
  const tRec = performance.now();
  const skipped0 = timing.recSkipped;
  const { results, recomputed } = useCache
    ? await recCache.resolve(px, w, segs, rec, luma)
    : await rec(segs).then((r) => ({ results: r, recomputed: r.filter(Boolean).length }));
  // 量測建置的 rec 跳過故障注入（PM 12-16）：被選中的段落結果設成 null，之後和真實預算完全同一條路（mergeSegments → notRecognized → G0 → (b)）
  if (import.meta.env.VITE_PERF_PROBE === '1' && REC_FAULT && !inSelftest) {
    faultFrame++;
    segs.forEach((sg, i) => {
      if (REC_FAULT.mode === 'short' ? recWidth(sg) <= REC_SHORT_W : REC_FAULT.mode === 'random' && faultRand(REC_FAULT.seed, faultFrame, i) < 0.3) results[i] = null;
    });
  }
  const boxes: TextBox[] = [];
  if (import.meta.env.VITE_PERF_PROBE === '1') {
    lastBoxes = boxes;
    const t = performance.now();
    probeRec = { recMs: Math.round(t - tRec), segs: segs.length, skipped: timing.recSkipped - skipped0, leftMs: Number.isFinite(deadline) ? Math.round(deadline - t) : -1 };
  }
  let k = 0;
  let budgetMasked = 0;
  let anyBudget = false;
  const notRecognized = new Set<string>();
  const nonBlankP = new Map<string, number>();
  if (import.meta.env.VITE_PERF_PROBE === '1') {
    boxWhy.clear();
    probeSegs.clear();
  }
  for (const p of plans) {
    const n = p.split?.segs.length ?? 0;
    const part = results.slice(k, k + n);
    const budget = part.some((r) => r === null);
    if (budget) budgetMasked++;
    // 讀不出字、預算內沒辨識到、或找不到可切的背景欄（split = null）的框也保留：之後以 unknown_sensitive 整框遮蔽（unreadable.ts）
    const tb = mergeSegments(nextId(), p.b, p.split, part);
    boxes.push(tb);
    if (import.meta.env.VITE_PERF_PROBE === '1' && !NOTEXT) probeSegs.set(tb.id, part.map(probeSegRow));
    // 幾何放行 G2b：各段 CTC 軟證據取最大（有段沒跑的框屬於 notRecognized，G0 先擋）
    if (part.length && part.every((r) => r && r.nonBlankP !== undefined)) nonBlankP.set(tb.id, Math.max(...part.map((r) => r!.nonBlankP!)));
    // rec 沒有真的跑過（找不到切點、預算內沒送）：這些框是整幀 fail-closed (b2) 的錨點（incomplete-failclosed.ts）
    if (!p.split || budget) notRecognized.add(tb.id);
    if (budget) anyBudget = true;
    // 量測建置：讀不出來的原因（usability 診斷，PM 12-16）
    if (import.meta.env.VITE_PERF_PROBE === '1' && !NOTEXT && isUnreadable(tb))
      boxWhy.set(tb.id, !p.split ? 'REC_NO_SPLIT' : budget ? 'REC_BUDGET' : tb.text.trim() === '' ? 'REC_EMPTY' : 'REC_LOW_CONF');
    k += n;
  }
  const incomplete: Incomplete = anyBudget ? 'budget' : notRecognized.size ? 'nosplit' : null;
  return { boxes, recomputed, segments: segs.length, budgetMasked, notRecognized, incomplete, nonBlankP };
}

/**
 * 逾時後推論還在跑（m.inflight）：通知主執行緒 busy，結束時再通知 settled。同一個 inflight 只通知一次。
 * stall guard 終止時主執行緒據此記 SEMANTIC_INFERENCE_OVERRUN（ADR-015）。
 */
let watchedInflight: Promise<unknown> | null = null;
function watchInflight(): void {
  const p = semantic?.inflight;
  if (!p || p === watchedInflight) return;
  watchedInflight = p;
  post({ type: 'semantic-inflight', busy: true });
  const done = () => {
    if (watchedInflight !== p) return;
    watchedInflight = null;
    post({ type: 'semantic-inflight', busy: false });
  };
  p.then(done, done);
}

/**
 * 量測建置的 NOTEXT 子模式（PM 12-17，真實畫面量測用）：VITE_PERF_PROBE=1 加 VITE_PERF_NOTEXT=1。只送幾何（框和遮罩的座標、來源 notif／other、延遲），
 * 不送 OCR 文字、rec 信心、快取鍵、理由代碼、逐框特徵（長度、字元類別；maskProbe 不呼叫），例外也不印內容。正式建置裡這整段不存在（check-dist-probe 以 PERF_NOTEXT 擋）。
 */
const NOTEXT = import.meta.env.VITE_PERF_PROBE === '1' && import.meta.env.VITE_PERF_NOTEXT === '1';
/** 量測模式標記：harness 依此判斷是否 NOTEXT（NOTEXT 時任何影像寫入都要硬停，QA 12-17）。 */
/**
 * 輕量探針（PM／QA 12-18 逾時調查）：VITE_PERF_PROBE=1 加 VITE_PERF_LIGHT=1。不送 probeBoxes、probeMasks（框和遮罩的大陣列在 analysisMs 之後才組、
 * 要結構化複製到主執行緒），只留計時（probeRec、probeStages、probeClock、probeMs）。用來對照完整探針本身造成多少 worker 外的 gap；沒有遮罩資料，不能做漏遮判定。
 */
const LIGHT = import.meta.env.VITE_PERF_PROBE === '1' && import.meta.env.VITE_PERF_LIGHT === '1';
const PROBE_MODE = LIGHT ? 'PERF_LIGHT' : NOTEXT ? 'PERF_NOTEXT' : 'full';
/**
 * NOTEXT 的遮罩來源只分兩類（PM 12-17）：notif = 通知卡片（未來的 notif-card# 合成框）或通知文字規則（category notification_text）蓋到；other = 其他。
 * 真實通知的評分只需要「卡片有沒有被蓋到」和「卡片外有沒有遮」，不留 rule／unreadable／model 這些細分。
 */
const notifOrigins = (masks: readonly MaskRect[], cands: readonly Candidate[]): MaskOrigin[][] => {
  const notif = new Set(cands.filter((c) => c.category === 'notification_text' || c.boxId.startsWith('notif-card')).map((c) => c.boxId));
  return masks.map((m) => [m.sourceBoxIds.some((id) => notif.has(id)) ? 'notif' : 'other']);
};
/** 量測建置：例外的內容（NOTEXT 時不印，因為訊息裡可能有框的文字或 id） */
const probeErr = (e: unknown): unknown => (NOTEXT ? '(notext)' : e);

/** 量測建置：probeBoxes 的一列 [x, y, w, h, text, fontPx（classify 實際用的值）, rec confidence]（QA／AI 科學家 12-16：Node 預檢對齊）；NOTEXT 時文字為 ''、信心 -1、沒有逐段欄 */
const probeBoxRow = (b: TextBox): ProbeBoxRow =>
  NOTEXT ? [b.rect.x, b.rect.y, b.rect.w, b.rect.h, '', b.fontPx, -1, null] : [b.rect.x, b.rect.y, b.rect.w, b.rect.h, b.text, b.fontPx, b.confidence, probeSegs.get(b.id) ?? null];
/**
 * 量測建置：probeBoxes 第 8 欄，每段一列 [bw, nb, 批次序號, cacheHit(0/1), 信心, 快取鍵, 第一次辨識的幀序號, 逐分桶掃描 | null]；
 * 沒有辨識到的段落為 null（☆ 信心漂移調查，PM 12-17）。批次欄位是「算出這個信心的那一次」，命中快取時是當初那一幀的值。
 */
const probeSegs = new Map<string, ProbeSegRow[]>();
const probeSegRow = (r: RecResult | null): ProbeSegRow =>
  r ? [r.rb?.[0] ?? -1, r.rb?.[1] ?? -1, r.rb?.[2] ?? -1, r.hit ? 1 : 0, Math.round(r.confidence * 10000) / 10000, r.ck ?? '', r.fr ?? -1, r.sweep ?? null] : null;
/** 量測建置：這一幀 rec 的用量（Retina 診斷，PM 12-16）；incremental 幀沒有 rec，為 undefined */
let probeRec: { recMs: number; segs: number; skipped: number; leftMs: number } | undefined;
/** 量測建置：讀不出來的框的原因（REC_NO_SPLIT／REC_BUDGET／REC_EMPTY／REC_LOW_CONF），以框 id 為鍵。 */
const boxWhy = new Map<string, string>();
/** 量測建置：每個遮罩的理由代碼與逐框特徵（__anonMasks 的第 6、7 欄；mask-probe.ts）。 */
let probeInfo: ProbeMaskInfo[] | undefined;
/** 量測建置：這一幀的 v1 範圍計數（scope-v1.ts scopeProbe；只有計數）。 */
let probeScope: ScopeProbe | undefined;
/**
 * 量測建置：這一幀沒跑 rec 的框（切不開或預算內沒送，即 notRecognized），每框一列 [x, y, w, h, fontPx]（分析座標）。
 * 只有幾何，NOTEXT／LIGHT 也送；QA 量 nosplit 的鄰框範圍用（12-18）。正式建置裡不存在（check:dist 有這個欄位名的標記）。
 */
let probeSkipped: number[][] | undefined;
/**
 * 量測建置：這一幀的輸入框外框（v1.8b，input-rects.ts），每框 [x, y, w, h, kind]（kind 0 = 框線、1 = 填色；分析座標），
 * 加上錨點數和各排除理由的次數（整幀沒變、沿用快取時 anchors = -1）。只有幾何，NOTEXT／LIGHT 也送；正式建置裡不存在（check:dist 標記）。
 */
let probeInputRects: { rects: number[][]; anchors: number; rejected: Partial<Record<InputRectReject, number>>; glyph?: number[][]; ink?: number[][]; inkAnchors?: number; inkRejected?: Partial<Record<InputRectReject, number>>; inkAborted?: boolean; ms?: number[]; per?: number[][]; locks?: { frame: number[]; rows: number[][] } } | undefined;
/** 量測建置：這一幀各階段的耗時（ms）（QA 12-18：逾時重現要逐幀分得出 classify／scope／planMasks／卡片） */
let probeStages: { classify: number; scope: number; plan: number; cards: number } | undefined;
/** 量測建置：這一幀花在探針（maskOrigins、spanOutcome、maskProbe）上的時間，算在 analysisMs 裡；QA 用 analysisMs − probeMs 對照正式建置（PM 12-16） */
let probeMs: number | undefined;

/** 對一張來源影像做完整分析與遮蔽。useCache=false 時一律整頁且不更新快取（自檢用）。 */
async function analyze(
  source: CanvasImageSource,
  w: number,
  h: number,
  dpiScale: number,
  useCache: boolean,
  deadline = Infinity,
  modelDeadline = Infinity,
): Promise<Analysis> {
  if (!ocr) throw new Reject('PIPELINE_FAULT', true);
  if (!(w > 0 && h > 0)) throw new Reject('SOURCE_ERROR', true);
  // contracts v0.10：來源、rawCanvas、outCanvas 都必須和分析影格同尺寸；drawImage(source, 0, 0) 不縮放，尺寸不同會裁切或留白
  if (!sourceMatches(source, w, h)) throw new Reject('SOURCE_ERROR', true);
  rawCanvas = sized(rawCanvas, w, h);
  outCanvas = sized(outCanvas, w, h);
  if (import.meta.env.VITE_PERF_PROBE === '1') {
    probeRec = undefined;
    probeMs = undefined;
    probeStages = undefined;
    probeInputRects = undefined;
  }
  const rctx = ctx2d(rawCanvas);
  rctx.drawImage(source, 0, 0);

  // 版本向量：影格尺寸與 dpiScale（政策與模型在一次分享中固定）
  const key = `${w}x${h}@${dpiScale}`;
  let pixels: Uint8Array;
  let boxes: TextBox[];
  let mode: Analysis['mode'] = 'full';
  let ocrFraction = 1;
  let medianBoxH: number | null | undefined;
  let luma: Uint8Array;
  let budgetMasked = 0;
  let notRecognized = new Set<string>();
  let incomplete: Incomplete = null;
  let nonBlankP = new Map<string, number>();
  let inputRects: readonly InputRect[] = [];
  let inkRects: readonly InkRect[] = [];
  try {
    const d = rctx.getImageData(0, 0, w, h).data;
    pixels = new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
    luma = toLuma(pixels, w, h, 'RGBA');
    const unchanged =
      // 上一次有框因 rec 預算被整框遮蔽（complete = false）→ 不能沿用，要接著辨識剩下的框（ADR-005 補充 B 收斂）
      useCache && cache !== null && cache.complete && cache.key === key && compareTiles(cache.pixels, pixels, w, h, TILE).every((t) => t === 'IDENTICAL');
    if (unchanged && cache) {
      mode = 'incremental';
      ocrFraction = 0;
      boxes = cache.boxes;
      notRecognized = cache.notRecognized;
      incomplete = cache.incomplete;
      nonBlankP = cache.nonBlankP;
      inputRects = cache.inputRects;
      inkRects = cache.inkRects;
    } else {
      if (!useCache || cache?.key !== key) recCache.clear();
      const r = await recognize(pixels, luma, w, h, useCache, deadline);
      boxes = r.boxes;
      budgetMasked = r.budgetMasked;
      notRecognized = r.notRecognized;
      incomplete = r.incomplete;
      nonBlankP = r.nonBlankP;
      ocrFraction = r.segments ? r.recomputed / r.segments : 1; // 重新辨識的 rec 段落比例（段落數 ≥ det 框數）
      medianBoxH = medianBoxHeight(boxes);
      // v1.8b 輸入框外框（input-rects.ts）：只用這一幀的像素和 det 框，在原始像素被蓋掉之前算；出錯和辨識失敗一樣整幀拒絕
      // 量測建置才收逐錨點的理由（只有幾何和代碼）；正式建置裡 irTrace 折成 undefined
      const irTrace: number[][] | undefined = import.meta.env.VITE_PERF_PROBE === '1' ? [] : undefined;
      if (INPUT_RECTS_MODE !== 'off') {
        const irScan = detectInputRects(luma, pixels, w, h, boxes, irTrace ? { trace: irTrace } : {});
        inputRects = irScan.rects;
        inkRects = irScan.ink.rects; // 修正 A 第三案：只留給 B（打字證據），recall 不用
        if (import.meta.env.VITE_PERF_PROBE === '1') probeInputRects = { rects: [], anchors: irScan.anchors, rejected: irScan.rejected, glyph: glyphStats(luma, w, h, boxes), inkAnchors: irScan.ink.anchors, inkRejected: irScan.ink.rejected, inkAborted: irScan.ink.aborted, ms: [irScan.ink.ms.v181, irScan.ink.ms.ink], per: irTrace };
      }
    }
  } catch (e) {
    cache = null; // 下一幀整頁重跑
    recCache.clear();
    if (import.meta.env.VITE_PERF_PROBE === '1') console.error('[analysis] recognize failed', probeErr(e));
    throw new Reject('ANALYSIS_FAILED');
  } finally {
    rctx.fillRect(0, 0, w, h); // 用完即覆蓋原始像素（快取的像素副本只用於下一幀比對）
  }

  let masks: MaskRect[];
  let conservative: Candidate[] = [];
  let conservativeAdded = 0;
  let unreadableCount = 0;
  let modelPath: ModelPath = 'off';
  let modelTruncated = 0;
  let unkBoxes = 0;
  let unkMaskedIds: string[] = [];
  let modelCode: ModelCode | undefined;
  let origins: MaskOrigin[][] | undefined;
  let probeOutcome: ModelOutcomeKind | undefined;
  let probeFailMs: number | undefined;
  try {
    // 每一幀都對整頁文字框做完整判斷
    // 逐框 classify ＋ 行片段 classify（跨 det 框的號碼，lines.ts）；planMasks 會合併重疊遮罩
    const pageCtx = analysisContext(w, h, dpiScale);
    let t = performance.now();
    let ruleCands: Candidate[];
    let semanticCands: Candidate[] = [];
    let scope: ScopeResult | null = null;
    if (import.meta.env.VITE_PERF_PROBE === '1') probeScope = undefined;
    if (import.meta.env.VITE_PERF_PROBE === '1') probeSkipped = undefined;
    const ct0 = import.meta.env.VITE_PERF_PROBE === '1' ? { ...classifyTiming } : null;
    // v1.8b：輸入框外框交給核心（applyScopeV1 opts，設計 §5.1）。兩個呼叫點用同一份；
    // 'off' 不傳任何 opts → 和 v1.8a 位元相同。只傳幾何（分析幀像素），不傳 kind
    // v1.8.2 修正 B（input-locks.ts）：recall 模式下，有輸入證據的框上鎖，以 add: true 交給核心；inkOnly 的框只有上鎖才交。
    // 證據在 scope 之前算 → 剛打的第一個字當幀就遮。畫面尺寸變了（換螢幕、縮放）整表清空。
    let lockRes: ReturnType<InputLocks['update']> | null = null;
    if (INPUT_RECTS_MODE === 'recall') {
      if (key !== locksKey) {
        inputLocks.reset();
        locksKey = key;
      }
      const obsOf = (r: InputRect) => {
        const t = textIn(r, boxes);
        const caret = t.textL !== null && t.textR !== null && caretIn(luma, w, h, r, t.textL, t.textR, t.minH);
        return { x: r.x, y: r.y, w: r.w, h: r.h, ...t, caret };
      };
      lockRes = inputLocks.update(performance.now(), [...inputRects.map(obsOf), ...inkRects.map(obsOf)], boxes.map((b) => b.rect));
    }
    const scopeRects = lockRes ? scopeInputRects(inputRects, inkRects, lockRes.locked.slice(0, inputRects.length), lockRes.locked.slice(inputRects.length)) : inputRects.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h }));
    const scopeOpts = INPUT_RECTS_MODE === 'off' ? {} : { inputRects: scopeRects, inputRectMode: INPUT_RECTS_MODE };
    if (SEMANTIC_MODEL_BUILD) {
      // 模型的 rule／rid 特徵要 explain() 的完整判定；規則候選由同一份判定導出（和 classify() 相同，見 candidates.ts）
      const { decisions, page } = explain(boxes, pageCtx);
      classifyTiming.classify += performance.now() - t;
      t = performance.now();
      if (SCOPE_V1) {
        scope = applyScopeV1(boxes, decisions, page, pageCtx, scopeOpts);
        ruleCands = scope.candidates;
      } else ruleCands = candidatesFromDecisions(decisions);
      classifyTiming.scope += performance.now() - t;
      t = performance.now();
      const byId = new Map<string, Decision>(decisions.map((d) => [d.boxId, d]));
      let outcome: SemanticOutcome;
      if (semanticSessionFailClosed) outcome = { kind: 'failed', code: 'MODEL_SESSION_FAILCLOSED' };
      else if (!semantic) outcome = { kind: 'failed', code: 'MODEL_ERROR' };
      else outcome = await runSemantic(semantic, boxes, byId, w, h, modelDeadline, useCache);
      if (outcome.kind === 'failed' && outcome.code === 'MODEL_TIMEOUT') watchInflight();
      probeOutcome = outcomeKind(outcome);
      if (useCache) {
        const tDone = performance.now();
        const verdict = health.record(healthEvent(outcome), tDone);
        probeFailMs = Math.round(health.failNowMs(tDone));
        if (verdict === 'escalate') {
          post({ type: 'fatal', diag: 'SEMANTIC_PERSISTENT_FAILURE' });
          throw new Reject('ANALYSIS_FAILED', true);
        }
        if (verdict === 'b' && outcome.kind === 'ok') outcome = { kind: 'failed', code: 'MODEL_RECOVERING', truncated: outcome.truncated ?? 0 };
      }
      classifyTiming.model += performance.now() - t;
      t = performance.now();
      const plan = planSemantic(boxes, byId, outcome, semantic?.threshold ?? 1, KEEP_HEADER);
      classifyTiming.failclosed += performance.now() - t;
      semanticCands = plan.candidates;
      modelPath = plan.path;
      modelTruncated = outcome.truncated ?? plan.truncated;
      unkBoxes = plan.unkBoxes;
      unkMaskedIds = plan.unkMaskedIds;
      if (plan.code) modelCode = plan.code;
    } else if (SCOPE_V1) {
      // v1 範圍（scope-v1.ts）：explain 的判定交給 applyScopeV1，規則候選 = scope.candidates（取代 classify()）
      const { decisions, page } = explain(boxes, pageCtx);
      classifyTiming.classify += performance.now() - t;
      t = performance.now();
      scope = applyScopeV1(boxes, decisions, page, pageCtx, scopeOpts);
      ruleCands = scope.candidates;
      classifyTiming.scope += performance.now() - t;
    } else {
      ruleCands = classify(boxes, pageCtx);
      classifyTiming.classify += performance.now() - t;
    }
    t = performance.now();
    // 讀不出字的框：v8.2 一律整框遮；v1 只留區域內的，和旁邊有號碼形數字串的（數字片段例外，lines.ts）。
    // rec 沒跑的框不受影響：那種幀一定帶 (b) 全遮（下面的 conservative）。
    const unreadableAll = unreadableCandidates(boxes);
    // 鄰接金額（PM 12-18 裁定 (iii)，fail-closed）：只有落在核心正面 OUT 區域或頁面裡的才排除；沒有 scope 結果時一律照遮
    const scan = digitNeighborScan(boxes, scope ? amountContext(scope.outRegions) : FAIL_CLOSED_AMOUNTS);
    const unreadableSplit = scope ? scopeUnreadable(unreadableAll, boxes, scope.regions, scan.keptUnreadable) : { kept: unreadableAll, dropped: [] };
    const unreadable = unreadableSplit.kept;
    unreadableCount = unreadable.length;
    const lineCandsScoped = lineCandidates(boxes, pageCtx);
    const lineScope = scope ? scopeFilterCandidates(lineCandsScoped, boxes, scope) : { kept: lineCandsScoped, released: [] };
    const lineCandsRaw = lineScope.kept;
    // 鄰接候選不依區域過濾（PM／核心 12-17）。v1.8a（使用者 12-19 形狀原則）：只留通知卡片、輸入框內容或有個資形狀的框（「電話 09」放行）
    const neighborCandsRaw = scope ? scopeShapeFilter(scan.cands, boxes, scope).kept : scan.cands;
    classifyTiming.scope += performance.now() - t;
    // span 止血（PM 12-16 隱私裁定，span-off.ts）：規則、語意、行片段、鄰接的候選一律不帶 span，全部遮整框。
    // 這裡先拿掉是為了讓下面的 whole／conservativeAdded 和探針看同一份；安全保證是送進 planMasks 前的最後一次 stripSpans。
    // 探針的 spanOutcome 對原本帶 span 的框報 'SPAN_OFF'（不會是 'SPAN'）；止血解除時改回 mask-probe 的 spanOutcomes()。
    const spanOff = import.meta.env.VITE_PERF_PROBE === '1' ? spanBoxIds([...ruleCands, ...semanticCands, ...lineCandsRaw, ...neighborCandsRaw, ...unreadable]) : undefined;
    ruleCands = stripSpans(ruleCands);
    semanticCands = stripSpans(semanticCands);
    const lineCands = stripSpans(lineCandsRaw);
    const neighborCands = stripSpans(neighborCandsRaw);
    // (b) 保守遮蔽（v8 阻擋項）：沒跑完的幀一定帶，和其他候選走同一次 planMasks／verifyMasks
    // 'budget'：全部 det 框；'nosplit'（PM 12-18）：切不開的框全部是大字（big-only）時，切不開的框 + 它們的 (b2) 鄰框層級 1–3（其他框的 rec 都跑完了），否則全部 det 框
    conservative = incomplete === 'budget' ? conservativeCandidates(boxes, notRecognized) : incomplete === 'nosplit' ? noSplitCandidates(boxes, notRecognized) : [];
    if (conservative.length) {
      // 探針與 perf 的 conservativeAdded：(b) 真正多遮的框數＝框數 − 原本就有整框候選的框（只有 span 的框算多遮）
      const whole = new Set([...ruleCands, ...lineCands, ...unreadable, ...neighborCands, ...semanticCands].filter((c) => c.span === undefined).map((c) => c.boxId));
      conservativeAdded = conservative.filter((c) => !whole.has(c.boxId)).length;
    }
    const extra = [...lineCands, ...unreadable, ...neighborCands, ...conservative];
    // 安全保證（span 止血）：送進 planMasks 的每個候選都沒有 span
    const cands = stripSpans([...ruleCands, ...extra, ...semanticCands]);
    // contracts v0.8／ADR-010：帶 luma → planMasks 以 refineToInk 校正框到真實字形
    const tPlan = import.meta.env.VITE_PERF_PROBE === '1' ? performance.now() : 0;
    masks = planMasks(boxes, cands, dpiScale, { width: w, height: h }, { luma });
    const tCards = import.meta.env.VITE_PERF_PROBE === '1' ? performance.now() : 0;
    // v1 通知卡片整卡遮：另外一次 planMasks（不帶 ink、不共用框清單，見 scope-v1.ts），接在後面
    const cards = scope ? cardMasks(scope.notifCards, dpiScale, { width: w, height: h }) : [];
    masks = withCardMasks(masks, cards);
    if (import.meta.env.VITE_PERF_PROBE === '1' && ct0) {
      const tEnd = performance.now();
      probeStages = {
        classify: Math.round(classifyTiming.classify - ct0.classify),
        scope: Math.round(classifyTiming.scope - ct0.scope),
        plan: Math.round(tCards - tPlan),
        cards: Math.round(tEnd - tCards),
      };
    }
    if (import.meta.env.VITE_PERF_PROBE === '1') {
      const tp = performance.now();
      origins = maskOrigins(masks, { rule: ruleCands, extra, semantic: semanticCands, unkIds: new Set(unkMaskedIds) });
      const spanOutcome = spanOffOutcome(spanOff);
      if (!NOTEXT) probeInfo = maskProbe(masks, boxes, { rule: ruleCands, line: lineCands, unreadable, neighbor: neighborCands, semantic: semanticCands, unkIds: new Set(unkMaskedIds), spanOutcome, nonBlankP }, boxWhy);
      if (NOTEXT) origins = notifOrigins(masks, cands);
      // v1：卡片遮罩的來源標 'notif'；scope 計數（只有計數）
      if (cards.length) origins = withCardOrigins(origins, masks);
      if (scope) probeScope = scopeProbe(scope, lineScope.released, unreadableSplit, scan.keptUnreadable, scope.regions, boxes);
      probeSkipped = boxes.filter((b) => notRecognized.has(b.id)).map((b) => [b.rect.x, b.rect.y, b.rect.w, b.rect.h, b.fontPx ?? b.rect.h]);
      probeInputRects = { rects: inputRects.map((r) => [r.x, r.y, r.w, r.h, r.kind === 'filled' ? 1 : 0]), anchors: probeInputRects?.anchors ?? -1, rejected: probeInputRects?.rejected ?? {}, ...(probeInputRects?.glyph ? { glyph: probeInputRects.glyph } : {}), ink: inkRects.map((r) => [r.x, r.y, r.w, r.h, r.kind === 'filled' ? 1 : 0, r.rightPadH]), ...(probeInputRects?.ms ? { inkAnchors: probeInputRects.inkAnchors, inkRejected: probeInputRects.inkRejected, inkAborted: probeInputRects.inkAborted, ms: probeInputRects.ms, per: probeInputRects.per } : {}), ...(lockRes ? { locks: lockRes.stats.probe } : {}) };
      probeMs = performance.now() - tp;
    }
  } catch (e) {
    cache = null;
    // 候選無法定位：不能放行，也不能靠重試解決 → fatal（依架構 §5 終止）
    if (e instanceof Reject) throw e; // 語意模型升級為工作階段失敗（ADR-015 T_escalate）
    if (e instanceof MaskPlanningError && e.code === 'UNLOCATABLE_CANDIDATE') throw new Reject('UNLOCATABLE', true);
    if (import.meta.env.VITE_PERF_PROBE === '1') console.error('[analysis] classify/plan failed', probeErr(e));
    throw new Reject('ANALYSIS_FAILED', false, e instanceof MaskPlanningError ? `plan:${e.code}` : undefined);
  }

  const octx = ctx2d(outCanvas);
  octx.drawImage(source, 0, 0);
  const frame = { width: w, height: h };
  let paintFault: RejectDetail | null = null;
  try {
    paintMasks(octx, masks, CONFIG.maskColor, frame);
  } catch (e) {
    // contracts v0.10 的前提不成立（非整數遮罩、尺寸不符、非單位變換）：和驗證失敗同樣處理，整幀不放行
    if (!(e instanceof MaskPaintError)) throw e;
    if (import.meta.env.VITE_PERF_PROBE === '1') console.error('[analysis] paintMasks precondition', e.code);
    paintFault = `paint:${e.code}`;
  }
  if (paintFault || !verifyMasks(octx, masks, CONFIG.maskColor, frame)) {
    // 整幀填滿：outCanvas 的 context 跨幀沿用，不依賴它剛好在預設狀態（核心審查 12-16）
    octx.setTransform(1, 0, 0, 1, 0, 0);
    octx.globalAlpha = 1;
    octx.globalCompositeOperation = 'source-over';
    octx.filter = 'none';
    octx.shadowColor = 'rgba(0, 0, 0, 0)';
    octx.fillStyle = `rgb(${CONFIG.maskColor[0]}, ${CONFIG.maskColor[1]}, ${CONFIG.maskColor[2]})`;
    octx.fillRect(0, 0, w, h);
    cache = null;
    throw new Reject('INCOMPLETE', false, paintFault ?? 'verify:PIXEL');
  }
  if (useCache) cache = { key, pixels, boxes, complete: budgetMasked === 0, notRecognized, incomplete, nonBlankP, inputRects, inkRects };
  framesAnalyzed++;
  if (SEMANTIC_MODEL_BUILD) maybeInjectDeviceLost(framesAnalyzed);
  return {
    bitmap: outCanvas.transferToImageBitmap(),
    masks,
    mode,
    ocrFraction,
    unreadable: unreadableCount,
    budgetMasked,
    incomplete,
    skippedBoxes: notRecognized.size,
    conservativeBoxes: conservativeAdded,
    boxCount: boxes.length,
    modelPath,
    modelTruncated,
    ...(modelCode ? { modelCode } : {}),
    ...(origins ? { origins } : {}),
    ...(import.meta.env.VITE_PERF_PROBE === '1' && probeOutcome ? { modelOutcome: probeOutcome } : {}),
    ...(import.meta.env.VITE_PERF_PROBE === '1' && probeFailMs !== undefined ? { escalateFailMs: probeFailMs } : {}),
    ...(import.meta.env.VITE_PERF_PROBE === '1' && SEMANTIC_MODEL_BUILD ? { unkBoxes, unkMasked: unkMaskedIds.length } : {}),
    ...(medianBoxH !== undefined ? { medianBoxH } : {}),
  };
}

async function onFrame(m: Extract<ToWorker, { type: 'frame' }>): Promise<void> {
  const t0 = performance.now();
  const { bitmap } = m;
  try {
    // 量測建置可關閉快取以比較（VITE_PERF_NO_CACHE=1）；正式建置一律使用 b′
    const noCache = import.meta.env.VITE_PERF_PROBE === '1' && import.meta.env.VITE_PERF_NO_CACHE === '1';
    // rec 預算：主執行緒算好剩餘毫秒數，這裡以收到的時間起算（兩個執行緒的時鐘不必對齊）
    const deadline = m.budgetMs === undefined ? Infinity : t0 + Math.max(0, m.budgetMs);
    const modelDeadline = m.modelBudgetMs === undefined ? Infinity : t0 + Math.max(0, m.modelBudgetMs);
    const r = await analyze(bitmap, bitmap.width, bitmap.height, m.dpiScale, !noCache, deadline, modelDeadline);
    post(
      {
        type: 'sanitized',
        frameId: m.frameId,
        bitmap: r.bitmap,
        width: r.bitmap.width,
        height: r.bitmap.height,
        analysisMs: performance.now() - t0,
        mode: r.mode,
        ocrRowFraction: r.ocrFraction,
        unreadableBoxes: r.unreadable,
        budgetMaskedBoxes: r.budgetMasked,
        incomplete: r.incomplete,
        skippedBoxes: r.skippedBoxes,
        conservativeBoxes: r.conservativeBoxes,
        boxes: r.boxCount,
        modelPath: r.modelPath,
        modelTruncated: r.modelTruncated,
        ...(r.modelCode ? { modelCode: r.modelCode } : {}),
        ...(r.modelOutcome ? { modelOutcome: r.modelOutcome } : {}),
        ...(r.escalateFailMs !== undefined ? { escalateFailMs: r.escalateFailMs } : {}),
        ...(r.unkBoxes !== undefined ? { unkBoxes: r.unkBoxes, unkMasked: r.unkMasked } : {}),
        ...(r.medianBoxH !== undefined ? { medianBoxH: r.medianBoxH } : {}),
        ...(import.meta.env.VITE_PERF_PROBE === '1' ? { probeBoxes: LIGHT ? [] : lastBoxes.map(probeBoxRow), probeMode: PROBE_MODE } : {}),
        ...(import.meta.env.VITE_PERF_PROBE === '1' && probeRec ? { probeRec } : {}),
        ...(import.meta.env.VITE_PERF_PROBE === '1' && probeMs !== undefined ? { probeMs: Math.round(probeMs * 10) / 10 } : {}),
        ...(import.meta.env.VITE_PERF_PROBE === '1' && probeScope ? { probeScope } : {}),
        ...(import.meta.env.VITE_PERF_PROBE === '1' && probeSkipped ? { probeSkipped } : {}),
        ...(import.meta.env.VITE_PERF_PROBE === '1' && probeInputRects ? { probeInputRects } : {}),
        ...(import.meta.env.VITE_PERF_PROBE === '1' && probeStages ? { probeStages } : {}),
        // 第 6 欄：理由代碼；第 7 欄：逐框特徵（不含文字）。前 5 欄不變，QA 既有的讀法照常可用
        ...(import.meta.env.VITE_PERF_PROBE === '1' && !LIGHT
          ? { probeMasks: r.masks.map((k, i) => [k.rect.x, k.rect.y, k.rect.w, k.rect.h, r.origins?.[i] ?? [], NOTEXT ? [] : (probeInfo?.[i]?.reasons ?? []), NOTEXT ? [] : (probeInfo?.[i]?.boxes ?? [])]) }
          : {}),
        // 最後一個欄位：在 probeBoxes／probeMasks 組好之後才取時間（probe-timeline.ts 的 wBuilt）
        ...(import.meta.env.VITE_PERF_PROBE === '1' ? { probeClock: { in: performance.timeOrigin + t0, built: performance.timeOrigin + performance.now() } } : {}),
      },
      [r.bitmap],
    );
  } catch (e) {
    const rj = e instanceof Reject ? e : new Reject('PIPELINE_FAULT', true);
    post({ type: 'rejected', frameId: m.frameId, reason: rj.reason, fatal: rj.fatal, ...(rj.detail ? { detail: rj.detail } : {}), ...(import.meta.env.VITE_PERF_PROBE === '1' ? { probeClock: { in: performance.timeOrigin + t0, built: performance.timeOrigin + performance.now() } } : {}) });
  } finally {
    bitmap.close();
  }
}

/**
 * 自檢（ADR-005 §5）：1080p、約 400 字的合成測試畫面（不讀受測者螢幕），
 * 以整頁路徑（PP-OCR det＋rec，不沿用）跑數次取 p95，並確認已知位置的假個資完全被遮住。
 */
async function selftest(dpiScale: number, runs: number): Promise<void> {
  const W = 1920;
  const H = 1080;
  const c = new OffscreenCanvas(W, H);
  const ctx = ctx2d(c);
  // 量測建置可改變自檢畫面的字元數以量密集畫面（VITE_PERF_SELFTEST_CHARS=1500）；正式建置一律用預設（約 400）
  const probeChars = import.meta.env.VITE_PERF_PROBE === '1' ? Number(import.meta.env.VITE_PERF_SELFTEST_CHARS) : NaN;
  // 第八輪：語意模型最壞情況的格子畫面（VITE_PERF_SELFTEST_BOXES=768，VITE_PERF_SELFTEST_KIND=account|text）
  const probeGrid = import.meta.env.VITE_PERF_PROBE === '1' ? Number(import.meta.env.VITE_PERF_SELFTEST_BOXES) : NaN;
  const gridKind = import.meta.env.VITE_PERF_SELFTEST_KIND === 'text' ? 'text' : 'account';
  const { chars: words, regions } =
    probeGrid > 0 ? drawGridScreen(ctx, W, H, probeGrid, gridKind) : probeChars > 0 ? drawSelftestScreen(ctx, W, H, probeChars) : drawSelftestScreen(ctx, W, H);
  const times: number[] = [];
  let unreadableTotal = 0;
  let covered = true;
  try {
    for (const k of Object.keys(timing) as (keyof typeof timing)[]) timing[k] = 0;
    for (const k of Object.keys(classifyTiming) as (keyof typeof classifyTiming)[]) classifyTiming[k] = 0;
    let boxCount = 0;
    const paths = new Set<string>();
    // 量測建置：逐次的時間分解（v8.1，PM 12-16：第一次自檢判 slow 的原因要分得出 det／rec／classify／model）
    const perRun: Record<string, number>[] = [];
    for (let i = 0; i < runs; i++) {
      const before = import.meta.env.VITE_PERF_PROBE === '1' ? { ...timing, ...classifyTiming } : null;
      const t0 = performance.now();
      inSelftest = true;
      const r = await analyze(c, W, H, dpiScale, false).finally(() => (inSelftest = false));
      times.push(performance.now() - t0);
      if (before) {
        const after: Record<string, number> = { ...timing, ...classifyTiming };
        perRun.push(Object.fromEntries(Object.entries(after).map(([k, v]) => [k, Math.round(v - (before as Record<string, number>)[k]!)])));
      }
      unreadableTotal += r.unreadable;
      boxCount = r.boxCount;
      paths.add(r.modelCode ?? r.modelPath);
      // contracts v0.10：一個區域可能由好幾塊不重疊的遮罩合起來蓋住，用聯集判定（核心審查 12-16）；每側容許 2 px 和以前相同
      covered &&= regions.every((g) => rectCoveredByMasks(g, r.masks, 2));
      r.bitmap.close();
    }
    post({
      type: 'selftest-result',
      ok: covered,
      code: covered ? 'ok' : 'synthetic_pii_not_covered',
      ms: p95(times) ?? Number.POSITIVE_INFINITY,
      words,
      targets: SELFTEST_TARGETS.length,
      runsMs: times.map((t) => Math.round(t)),
      unreadableBoxes: runs ? Math.round(unreadableTotal / runs) : 0,
      boxes: boxCount,
      modelPaths: [...paths].sort(),
      ...(import.meta.env.VITE_PERF_PROBE === '1'
        ? {
            probeTiming: Object.fromEntries(Object.entries({ ...timing, ...classifyTiming }).map(([k, v]) => [k, Math.round(v / runs)])),
            probePerRun: perRun,
            probeBoxes: lastBoxes.map(probeBoxRow),
          }
        : {}),
    });
  } catch (e) {
    post({
      type: 'selftest-result',
      ok: false,
      code: e instanceof Reject ? e.reason : 'exception',
      ms: Number.POSITIVE_INFINITY,
      words,
      targets: SELFTEST_TARGETS.length,
    });
  }
}

/**
 * 語意模型的載入、驗證與暖機（ADR-013 補充 E）。OCR 的 session 已建立完成後才呼叫（WebGPU session 必須依序建立）。
 * 工作階段層級失敗：CONFIG.semanticSessionFailure = 'block' → 回報 blocked（S2 擋下分享）；'failclosed' → 每一幀 fail-closed。
 * 裝置遺失（OCR 與模型共用）一律回報 fatal，主執行緒立即終止。
 */
async function initSemantic(): Promise<void> {
  if (!SEMANTIC_MODEL_BUILD) return;
  const t0 = performance.now();
  try {
    semantic = await loadSemantic(self.location.origin);
    await warmupSemantic(semantic);
  } catch (e) {
    const diag = e instanceof SemanticSessionError ? e.diag : 'SEMANTIC_LOAD_FAILED';
    const detail = e instanceof SemanticSessionError ? e.detail : 'warmup';
    if (import.meta.env.VITE_PERF_PROBE === '1') console.error('[analysis] semantic init failed', diag, NOTEXT ? '' : detail, probeErr(e));
    semantic = null;
    // 量測建置的 mismatch-failclosed：模擬「ADR-015 改成工作階段失敗也只做 fail-closed」
    const failClosedMode = CONFIG.semanticSessionFailure === 'failclosed' || MODEL_FAULT === 'mismatch-failclosed';
    semanticSessionFailClosed = failClosedMode;
    post({ type: 'semantic-error', diag, detail, blocked: !failClosedMode });
    return;
  }
  void deviceLost().then(() => {
    semantic = null;
    post({ type: 'fatal', diag: 'SEMANTIC_DEVICE_LOST' });
  });
  post({ type: 'semantic-ready', warmupMs: Math.round(performance.now() - t0), ...(UNBOUND ? { unbound: true } : {}) });
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  switch (m.type) {
    case 'init': {
      // ADR-013 §2：沒有 WebGPU → no_webgpu（S2 擋下，不可重試）；建立 session 或暖機失敗 → gpu_init_failed（可重試）
      // 診斷代碼只分類錯誤種類（init-diag.ts），不含畫面內容；原始訊息只在量測建置印出
      const failed = (code: 'no_webgpu' | 'gpu_init_failed', e: unknown) => {
        if (import.meta.env.VITE_PERF_PROBE === '1') console.error('[analysis] init failed', probeErr(e instanceof InitError ? e.cause : e));
        post({ type: 'init-error', code, diag: classifyInitError(e) });
      };
      if (!(self.navigator as Navigator & { gpu?: unknown }).gpu) {
        failed('no_webgpu', new Error('no_webgpu'));
        return;
      }
      try {
        ocr = await createPpOcr(self.location.origin);
      } catch (e) {
        failed(classifyInitError(e) === 'NO_WEBGPU' ? 'no_webgpu' : 'gpu_init_failed', e);
        return;
      }
      try {
        // S2 暖機：自檢畫面尺寸的 det 與每個 rec 分桶（shader 編譯不算進分享時的延遲）
        const t0 = performance.now();
        await warmup(ocr, m.warmupWidth, m.warmupHeight);
        const warmupMs = Math.round(performance.now() - t0);
        // 顯示卡診斷（gpu-info.ts）：暖機之後 ORT 的 GPUDevice 一定已經建好；拿不到就是 null，不影響初始化
        const gpu = await readGpuInfo(ortWebGpuDevice);
        post({ type: 'ready', warmupMs, gpu });
      } catch (e) {
        failed('gpu_init_failed', new InitError('warmup', e));
      }
      return;
    }
    case 'init-semantic':
      await initSemantic();
      return;
    case 'frame':
      await onFrame(m);
      return;
    case 'selftest':
      await selftest(m.dpiScale, m.runs);
      return;
  }
};
