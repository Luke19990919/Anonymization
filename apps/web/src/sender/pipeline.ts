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
import type { FromWorker, ToWorker } from './worker-protocol';

export type PipelineStats = {
  released: number;
  rejected: number;
  /** 最近一次放行的 capture→release 延遲 */
  lastLatencyMs: number | null;
  p95Ms: number | null;
  status: ReleaseStatus;
};

export type FatalReason = 'timeout' | 'engine' | 'capture' | 'unknown';

export type PipelineCallbacks = {
  onStats: (s: PipelineStats) => void;
  onFirstRelease: () => void;
  onFatal: (reason: FatalReason) => void;
  /** 使用者用瀏覽器的「停止共用」結束擷取。 */
  onSourceEnded: () => void;
};

type Plan = Extract<DisplayPlan, { ok: true }>;

/** 建立 analysis worker 並等它載入 OCR。 */
export async function startAnalysisWorker(langs: string): Promise<Worker> {
  const w = new Worker(new URL('./analysis.worker.ts', import.meta.url), { type: 'module', name: 'analysis' });
  try {
    await new Promise<void>((resolve, rej) => {
      w.addEventListener('message', (e: MessageEvent<FromWorker>) => {
        if (e.data.type === 'ready') resolve();
        else if (e.data.type === 'init-error') rej(new Error(e.data.code));
      });
      w.addEventListener('error', () => rej(new Error('worker_error')), { once: true });
      w.postMessage({ type: 'init', langs } satisfies ToWorker);
    });
  } catch (e) {
    w.terminate();
    throw e;
  }
  return w;
}

export function runSelftest(w: Worker, dpiScale: number): Promise<Extract<FromWorker, { type: 'selftest-result' }>> {
  return new Promise((resolve) => {
    const onMsg = (e: MessageEvent<FromWorker>) => {
      if (e.data.type === 'selftest-result') {
        w.removeEventListener('message', onMsg);
        resolve(e.data);
      }
    };
    w.addEventListener('message', onMsg);
    w.postMessage({ type: 'selftest', dpiScale } satisfies ToWorker);
  });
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
  private termination: TerminationState = INITIAL_TERMINATION_STATE;
  private running = true;
  private seq = 0;
  private timer: number | undefined;
  private lastReleaseAt: number | null = null;
  private stats: PipelineStats = { released: 0, rejected: 0, lastLatencyMs: null, p95Ms: null, status: 'normal' };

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
      const result = await this.analyze(frame.frameId, bitmap, dpiScale);
      if (!this.running) {
        if (result?.type === 'sanitized') result.bitmap.close();
        return;
      }
      if (result === null) {
        this.fatal('timeout');
        return;
      }
      if (result.type === 'rejected') {
        frame = reject(frame, result.reason);
        this.onRejected(frame, result.fatal);
        continue;
      }
      // MVP 不做快路：TRIAGED → FULL_ANALYSIS → MASK_READY → SANITIZED（worker 已驗證遮罩）
      frame = transition(transition(transition(transition(frame, 'TRIAGED'), 'FULL_ANALYSIS'), 'MASK_READY'), 'SANITIZED');
      const sizeOk = result.width === aw && result.height === ah;
      const now = performance.now();
      const decision = sizeOk
        ? releaseGate(frame, now, { deadlineMs: CONFIG.frameDeadlineMs })
        : ({ decision: 'REJECTED', frame: reject(frame, 'STALE_VERSION') } as const);
      if (decision.decision === 'RELEASED' && this.running) {
        this.ctx.drawImage(result.bitmap, 0, 0);
        result.bitmap.close();
        this.onReleased(now, now - capturedAt);
      } else {
        result.bitmap.close();
        this.onRejected(decision.frame, false);
      }
    }
  }

  private onReleased(now: number, latency: number): void {
    const first = this.stats.released === 0;
    this.stats.released += 1;
    this.stats.lastLatencyMs = latency;
    this.lastReleaseAt = now;
    this.status.released(now, latency);
    this.termination = recordFrameOutcome(this.termination, { decision: 'RELEASED' });
    if (first) this.cb.onFirstRelease();
  }

  private onRejected(frame: Frame, fatal: boolean): void {
    const now = performance.now();
    this.stats.rejected += 1;
    this.status.rejected(now, now - frame.capturedAtMs);
    this.termination = recordFrameOutcome(
      this.termination,
      { decision: 'REJECTED', fatal },
      { consecutiveRejectThreshold: CONFIG.consecutiveRejectThreshold },
    );
    if (this.termination.terminated) {
      this.fatal(fatal ? fatalReasonFor(frame.rejectReason ?? 'PIPELINE_FAULT') : 'timeout');
    }
  }

  private analyze(
    frameId: string,
    bitmap: ImageBitmap,
    dpiScale: number,
  ): Promise<Extract<FromWorker, { type: 'sanitized' | 'rejected' }> | null> {
    return new Promise((resolve) => {
      const timeout = window.setTimeout(() => {
        this.worker.removeEventListener('message', onMsg);
        resolve(null);
      }, CONFIG.analysisTimeoutMs);
      const onMsg = (e: MessageEvent<FromWorker>) => {
        const d = e.data;
        if ((d.type === 'sanitized' || d.type === 'rejected') && d.frameId === frameId) {
          window.clearTimeout(timeout);
          this.worker.removeEventListener('message', onMsg);
          resolve(d);
        }
      };
      this.worker.addEventListener('message', onMsg);
      this.worker.postMessage({ type: 'frame', frameId, bitmap, dpiScale } satisfies ToWorker, [bitmap]);
    });
  }

  private fatal(reason: FatalReason): void {
    if (!this.running) return;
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
