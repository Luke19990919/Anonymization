/**
 * 主執行緒的遮蔽管線控制器。這個檔案不使用 RTCPeerConnection。
 *
 *   原始 MediaStream ─(不掛到 DOM 的 <video>)─ createImageBitmap（縮放成分析影格，ADR-004）─► analysis worker
 *   worker 回傳遮蔽後影像 ─► releaseGate（privacy-core）─► 只有 RELEASED 才畫到 maskedCanvas
 *
 * 保證：
 *  - 一次只有一幀在分析（有界緩衝）。
 *  - maskedCanvas 只會被畫上 release gate 放行的遮蔽後影像；stop() 不會清除畫布
 *    （清除也算一次重畫，必須等傳輸 track 停止後再呼叫 wipe()）。
 *  - 連續拒絕達門檻、fatal 拒絕、分析逾時或來源錯誤 → onFatal（呼叫端送 terminate(privacy_failure)）。
 */
import {
  INITIAL_TERMINATION_STATE,
  createFrame,
  recordFrameOutcome,
  reject,
  releaseGate,
  transition,
  type Frame,
  type RejectReason,
  type TerminationState,
} from '@anon/privacy-core';
import { CONFIG } from '../shared/config';
import type { DisplayPlan } from '../shared/display';
import { ReleaseStatusTracker, type ReleaseStatus } from '../shared/release-status';
import { SmallTextGuard } from './small-text';
import { StallGuard } from './stall-guard';
import type { FromWorker, ToWorker } from './worker-protocol';

export type PipelineStats = {
  released: number;
  rejected: number;
  /** 最近一次放行的 capture→release 延遲 */
  lastLatencyMs: number | null;
  p95Ms: number | null;
  status: ReleaseStatus;
  /** 累計：rec 讀不出字而整框遮蔽的框數（REC_UNREADABLE，計入誤遮統計） */
  unreadableBoxes: number;
};

/** displayChanged：分享中頁面縮放、dpr 或螢幕改變（ADR-004 補充 A），由 main.ts 的監看觸發。 */
/** firstFrameTimeout：尚未放行任何影格就逾時（ADR-011 補充 A；對外送 performance_insufficient，contracts v0.9）。 */
export type FatalReason = 'timeout' | 'firstFrameTimeout' | 'engine' | 'capture' | 'unknown' | 'displayChanged' | 'smallText';

export type PipelineCallbacks = {
  onStats: (s: PipelineStats) => void;
  onFirstRelease: () => void;
  onFatal: (reason: FatalReason) => void;
  /** 使用者用瀏覽器的「停止共用」結束擷取。 */
  onSourceEnded: () => void;
};

type Plan = Extract<DisplayPlan, { ok: true }>;

/**
 * 效能量測探針（ADR-005 驗收）：只有以 VITE_PERF_PROBE=1 建置時存在，正式建置會被移除。
 * 只記錄延遲數字與拒絕原因，不含任何畫面內容。
 */
type PerfSample = { t: number; latency: number; released: boolean; reason?: string; mode?: string; rows?: number; analysisMs?: number; unreadable?: number; budgetMasked?: number; boxes?: number };
const perfProbe: PerfSample[] | null = import.meta.env.VITE_PERF_PROBE === '1' ? [] : null;
if (perfProbe) (globalThis as { __anonPerf?: PerfSample[] }).__anonPerf = perfProbe;
/** 量測建置可放寬 deadline 與逾時，只為檢查遮蔽覆蓋率（VITE_PERF_DEADLINE_MS）；正式建置一律用 CONFIG。 */
const probeDeadline = perfProbe ? Number(import.meta.env.VITE_PERF_DEADLINE_MS) : NaN;
const DEADLINE_MS = probeDeadline > 0 ? probeDeadline : CONFIG.frameDeadlineMs;
/** 量測建置可改 rec 預算（VITE_PERF_REC_BUDGET_MS，例如設 0 測試全部預算遮蔽）；正式建置一律用 CONFIG。 */
const probeBudget = perfProbe ? Number(import.meta.env.VITE_PERF_REC_BUDGET_MS) : NaN;
const REC_BUDGET_MS = probeBudget >= 0 ? probeBudget : CONFIG.recBudgetMs;
const ANALYSIS_TIMEOUT_MS = probeDeadline > 0 ? Math.max(probeDeadline, CONFIG.analysisTimeoutMs) : CONFIG.analysisTimeoutMs;

export type WorkerStartError = 'no_webgpu' | 'gpu_init_failed' | 'worker_error';

/** 建立 analysis worker、載入 PP-OCR（WebGPU）並暖機（det 自檢尺寸＋所有 rec 分桶）。失敗時丟出 Error(message = WorkerStartError)，並帶 diag（診斷代碼）。 */
export async function startAnalysisWorker(warmupWidth: number, warmupHeight: number): Promise<{ worker: Worker; warmupMs: number }> {
  const w = new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module', name: 'analysis' });
  try {
    const warmupMs = await new Promise<number>((resolve, rej) => {
      w.addEventListener('message', (e: MessageEvent<FromWorker>) => {
        if (e.data.type === 'ready') resolve(e.data.warmupMs);
        else if (e.data.type === 'init-error') rej(Object.assign(new Error(e.data.code), { diag: e.data.diag }));
      });
      w.addEventListener('error', () => rej(Object.assign(new Error('worker_error'), { diag: 'UNKNOWN' })), { once: true });
      w.postMessage({ type: 'init', warmupWidth, warmupHeight } satisfies ToWorker);
    });
    return { worker: w, warmupMs };
  } catch (e) {
    w.terminate();
    throw e;
  }
}

export function runSelftest(w: Worker, dpiScale: number, runs = 5): Promise<Extract<FromWorker, { type: 'selftest-result' }>> {
  return new Promise((resolve) => {
    const onMsg = (e: MessageEvent<FromWorker>) => {
      if (e.data.type === 'selftest-result') {
        w.removeEventListener('message', onMsg);
        resolve(e.data);
      }
    };
    w.addEventListener('message', onMsg);
    w.postMessage({ type: 'selftest', dpiScale, runs } satisfies ToWorker);
  });
}

/** 量測建置專用：放行後立刻檢查輸出畫布的紅色像素（合成假 PII 以紅色繪製），和同一幀的框／遮罩一起記錄。 */
function probeRedCheck(ctx: CanvasRenderingContext2D, r: Extract<FromWorker, { type: 'sanitized' }>, frameId: string): void {
  const { width: w, height: h } = ctx.canvas;
  const d = ctx.getImageData(0, 0, w, h).data;
  let n = 0;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    if (d[i]! > 150 && d[i + 1]! < 90 && d[i + 2]! < 90) {
      n++;
      const x = p % w;
      const y = (p - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  const g = globalThis as { __anonRed?: { checked: number; leaky: number; records: unknown[] } };
  const st = (g.__anonRed ??= { checked: 0, leaky: 0, records: [] });
  st.checked++;
  if (n > 0) {
    st.leaky++;
    if (st.records.length < 8) st.records.push({ frameId, red: n, bbox: [x0, y0, x1, y1], mode: r.mode, masks: r.probeMasks, boxes: r.probeBoxes });
  }
}

function fatalReasonFor(r: RejectReason): FatalReason {
  switch (r) {
    case 'DEADLINE_EXCEEDED':
      return 'timeout';
    case 'SOURCE_ERROR':
      return 'capture';
    case 'ANALYSIS_FAILED':
    case 'PIPELINE_FAULT':
    case 'UNLOCATABLE':
      return 'engine';
    default:
      return 'unknown';
  }
}

export class SanitizedPipeline {
  /** 遮蔽後畫布：唯一可以交給傳輸模組的東西。 */
  readonly maskedCanvas: HTMLCanvasElement;

  private readonly video = document.createElement('video');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly status = new ReleaseStatusTracker();
  private readonly stall = new StallGuard(DEADLINE_MS);
  private readonly smallText = new SmallTextGuard();
  private termination: TerminationState = INITIAL_TERMINATION_STATE;
  private running = true;
  private seq = 0;
  private timer: number | undefined;
  private lastReleaseAt: number | null = null;
  private stats: PipelineStats = { released: 0, rejected: 0, lastLatencyMs: null, p95Ms: null, status: 'normal', unreadableBoxes: 0 };

  constructor(
    private readonly raw: MediaStream,
    private readonly worker: Worker,
    private readonly plan: Plan,
    private readonly cb: PipelineCallbacks,
  ) {
    this.maskedCanvas = document.createElement('canvas');
    this.maskedCanvas.width = plan.analysisWidth;
    this.maskedCanvas.height = plan.analysisHeight;
    const ctx = this.maskedCanvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('no_2d_context');
    this.ctx = ctx;

    this.video.muted = true;
    this.video.playsInline = true;
    this.video.srcObject = raw;
    for (const t of raw.getVideoTracks()) {
      t.addEventListener('ended', () => {
        if (!this.running) return;
        this.stop();
        this.cb.onSourceEnded();
      });
    }
    worker.addEventListener('error', () => this.fatal('engine'));
  }

  async start(): Promise<void> {
    await this.video.play();
    this.timer = window.setInterval(() => this.tick(), 500);
    void this.loop();
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** 距上次放行的毫秒數；尚未放行回傳 -1。 */
  lastReleaseAgeMs(): number {
    return this.lastReleaseAt === null ? -1 : Math.round(performance.now() - this.lastReleaseAt);
  }

  private tick(): void {
    if (!this.running) return;
    const now = performance.now();
    this.stats.p95Ms = this.status.p95(now);
    this.stats.status = this.status.status(now);
    this.cb.onStats({ ...this.stats });
  }

  private async loop(): Promise<void> {
    const { analysisWidth: aw, analysisHeight: ah, dpiScale } = this.plan;
    while (this.running) {
      const vw = this.video.videoWidth;
      const vh = this.video.videoHeight;
      if (!vw || !vh) {
        await new Promise((r) => setTimeout(r, 50));
        continue;
      }
      const capturedAt = performance.now();
      let frame = createFrame(`f${++this.seq}`, capturedAt, 0);
      let bitmap: ImageBitmap;
      try {
        // 縮放成分析影格；輸出影格就是分析影格（ADR-004）
        bitmap = await createImageBitmap(this.video, { resizeWidth: aw, resizeHeight: ah, resizeQuality: 'high' });
      } catch {
        this.fatal('capture');
        return;
      }
      if (!this.running) {
        bitmap.close();
        return;
      }
      this.stall.begin(frame);
      const result = await this.analyze(frame.frameId, bitmap, dpiScale, capturedAt);
      const alreadyRejected = this.stall.end();
      if (!this.running) {
        if (result?.type === 'sanitized') result.bitmap.close();
        return;
      }
      if (alreadyRejected && result !== null) {
        // 已被 StallGuard 判為逾期並記錄過：結果丟棄，不再判定第二次
        if (result.type === 'sanitized') result.bitmap.close();
        continue;
      }
      if (result === null) {
        this.fatal(this.timeoutReason());
        return;
      }
      if (result.type === 'rejected') {
        frame = reject(frame, result.reason);
        this.onRejected(frame, result.fatal);
        continue;
      }
      // ADR-013 §7：中位框高連續 2 次整頁分析 < 17 px → 終止（這一幀也不放行）
      if (this.smallText.observe(result.medianBoxH)) {
        result.bitmap.close();
        this.fatal('smallText');
        return;
      }
      // MVP 不做快路：TRIAGED → FULL_ANALYSIS → MASK_READY → SANITIZED（worker 已驗證遮罩）
      frame = transition(transition(transition(transition(frame, 'TRIAGED'), 'FULL_ANALYSIS'), 'MASK_READY'), 'SANITIZED');
      const sizeOk = result.width === aw && result.height === ah;
      if (perfProbe) (globalThis as { __anonMasks?: unknown[] }).__anonMasks = [...((globalThis as { __anonMasks?: unknown[] }).__anonMasks ?? []).slice(-3), { mode: result.mode, masks: result.probeMasks, boxes: result.probeBoxes }];
      this.stats.unreadableBoxes += result.unreadableBoxes;
      const probeInfo = { mode: result.mode, rows: +result.ocrRowFraction.toFixed(2), analysisMs: Math.round(result.analysisMs), unreadable: result.unreadableBoxes, budgetMasked: result.budgetMaskedBoxes, boxes: result.boxes };
      const now = performance.now();
      const decision = sizeOk
        ? releaseGate(frame, now, { deadlineMs: DEADLINE_MS })
        : ({ decision: 'REJECTED', frame: reject(frame, 'STALE_VERSION') } as const);
      if (decision.decision === 'RELEASED' && this.running) {
        this.ctx.drawImage(result.bitmap, 0, 0);
        if (perfProbe) probeRedCheck(this.ctx, result, frame.frameId);
        result.bitmap.close();
        this.onReleased(now, now - capturedAt, probeInfo);
      } else {
        result.bitmap.close();
        this.onRejected(decision.frame, false, probeInfo);
      }
    }
  }

  private onReleased(now: number, latency: number, info?: Partial<PerfSample>): void {
    perfProbe?.push({ t: now, latency, released: true, ...info });
    const first = this.stats.released === 0;
    this.stats.released += 1;
    this.stats.lastLatencyMs = latency;
    this.lastReleaseAt = now;
    this.status.released(now, latency);
    this.termination = recordFrameOutcome(this.termination, { decision: 'RELEASED' });
    if (first) this.cb.onFirstRelease();
  }

  private onRejected(frame: Frame, fatal: boolean, info?: Partial<PerfSample>): void {
    const now = performance.now();
    perfProbe?.push({ t: now, latency: now - frame.capturedAtMs, released: false, reason: frame.rejectReason, ...info });
    this.stats.rejected += 1;
    this.status.rejected(now, now - frame.capturedAtMs);
    this.termination = recordFrameOutcome(
      this.termination,
      { decision: 'REJECTED', fatal },
      { consecutiveRejectThreshold: CONFIG.consecutiveRejectThreshold },
    );
    if (this.termination.terminated) {
      this.fatal(fatal ? fatalReasonFor(frame.rejectReason ?? 'PIPELINE_FAULT') : this.timeoutReason());
    }
  }

  private analyze(
    frameId: string,
    bitmap: ImageBitmap,
    dpiScale: number,
    capturedAt: number,
  ): Promise<Extract<FromWorker, { type: 'sanitized' | 'rejected' }> | null> {
    return new Promise((resolve) => {
      const done = (v: Extract<FromWorker, { type: 'sanitized' | 'rejected' }> | null) => {
        window.clearTimeout(timeout);
        window.clearInterval(stallTimer);
        this.worker.removeEventListener('message', onMsg);
        resolve(v);
      };
      // analysisTimeoutMs 只是卡死監視器；逾期影格由 StallGuard 依 release gate 拒絕並計入連續門檻（ADR-010 §6）
      const timeout = window.setTimeout(() => done(null), ANALYSIS_TIMEOUT_MS);
      const stallTimer = window.setInterval(() => {
        for (const f of this.stall.tick(performance.now(), this.stats.released === 0)) {
          this.onRejected(f, false);
          if (!this.running) return done(null);
        }
      }, 33);
      const onMsg = (e: MessageEvent<FromWorker>) => {
        const d = e.data;
        if ((d.type === 'sanitized' || d.type === 'rejected') && d.frameId === frameId) done(d);
      };
      this.worker.addEventListener('message', onMsg);
      // ADR-005 補充 B：rec 預算從擷取時間起算，傳剩餘毫秒數（worker 的時鐘與這裡不同）
      const budgetMs = Math.max(0, capturedAt + REC_BUDGET_MS - performance.now());
      this.worker.postMessage({ type: 'frame', frameId, bitmap, dpiScale, budgetMs } satisfies ToWorker, [bitmap]);
    });
  }

  /** 逾時類終止：還沒放行過任何影格 → firstFrameTimeout（沒有送出任何畫面）。 */
  private timeoutReason(): FatalReason {
    return this.stats.released === 0 ? 'firstFrameTimeout' : 'timeout';
  }

  private fatal(reason: FatalReason): void {
    if (!this.running) return;
    if (perfProbe) (globalThis as { __anonFatal?: string }).__anonFatal = reason;
    this.stop();
    this.cb.onFatal(reason);
  }

  /** 關閉 gate、停止原始擷取、結束 worker。不清畫布（見 wipe）。可重複呼叫。 */
  stop(): void {
    this.running = false;
    if (this.timer !== undefined) window.clearInterval(this.timer);
    for (const t of this.raw.getTracks()) t.stop();
    this.video.pause();
    this.video.srcObject = null;
    this.worker.terminate();
  }

  /** 傳輸 track 停止後才呼叫：清除最後一張遮蔽後影格。 */
  wipe(): void {
    this.ctx.fillRect(0, 0, this.maskedCanvas.width, this.maskedCanvas.height);
    this.maskedCanvas.width = 0;
    this.maskedCanvas.height = 0;
  }
}
