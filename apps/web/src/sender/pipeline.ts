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
import { CONFIG, SEMANTIC_MODEL_BUILD } from '../shared/config';
import type { DisplayPlan } from '../shared/display';
import { ReleaseStatusTracker, type ReleaseStatus } from '../shared/release-status';
import { SmallTextGuard } from './small-text';
import { StallGuard } from './stall-guard';
import { shouldHold } from './incomplete-failclosed';
import { countLocal } from './local-telemetry';
import { bitmapFromFrame, openTrackFrames, type TrackFrames } from './frame-source';
import { StopDiagRecorder, type StopDiag } from './stop-diag';
import { probeTimeline, type ProbeTimeline, type ProbeWait } from './probe-timeline';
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
  /** 累計：rec 沒跑完而扣住、沒有放行的幀數（HELD_REC_INCOMPLETE；不是拒絕） */
  held: number;
  /**
   * 字太小暫停中（ADR-013 §7，使用者 12-18：暫停不終止）：從進入 PAUSED 起，到恢復後第一張放行影格為止。
   * 和心跳的 withheld 同一個旗標，所以兩端同時切換（S5 提示、管理者端暫停說明）。
   */
  withheld: boolean;
};

/** displayChanged：分享中頁面縮放、dpr 或螢幕改變（ADR-004 補充 A），由 main.ts 的監看觸發。 */
/** firstFrameTimeout：尚未放行任何影格就逾時（ADR-011 補充 A；對外送 performance_insufficient，contracts v0.9）。 */
/** gpu：WebGPU 裝置遺失（OCR 與語意模型共用；S7 用 sender.terminated.reason.gpu） */
/** 字太小（ADR-013 §7）從 2026-12-18 起不再是終止原因：改成暫停（small-text.ts、PipelineStats.withheld）。 */
export type FatalReason = 'timeout' | 'firstFrameTimeout' | 'engine' | 'gpu' | 'capture' | 'unknown' | 'displayChanged';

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
type PerfSample = {
  t: number;
  latency: number;
  released: boolean;
  reason?: string;
  mode?: string;
  rows?: number;
  analysisMs?: number;
  unreadable?: number;
  budgetMasked?: number;
  boxes?: number;
  /** 語意模型（第八輪）：路徑、截斷框數、代碼、模型本身的結果、ADR-015 的 F_now */
  modelPath?: string;
  modelTruncated?: number;
  modelCode?: string;
  outcome?: string;
  escalateFailMs?: number;
  /** 逐框 fail-closed（PM 12-16）：視窗內理由是 <unk> 的框數、其中逐框遮蔽的框數 */
  unkBoxes?: number;
  unkMasked?: number;
  /** Retina 診斷（PM 12-16）：擷取與分析解析度、縮放比、dpiScale、交給 worker 的 rec 預算、rec 用量 */
  cap?: [number, number];
  ana?: [number, number];
  scale?: number;
  dpiScale?: number;
  recBudgetMs?: number;
  rec?: { recMs: number; segs: number; skipped: number; leftMs: number };
  /** 整幀 fail-closed（v8 阻擋項）：normal 完整放行；held 扣住（released false）；fallback 超過 T_hold 或只有 nosplit，放行帶 (b) 的版本（outcome 已是語意模型的結果，所以另取名） */
  frameOutcome?: 'normal' | 'held' | 'fallback';
  incomplete?: 'budget' | 'nosplit' | null;
  held?: boolean;
  /** HELD_SMALL_TEXT 幀：這次整頁分析的中位框高（null = 行數不足 8）；QA 量「暫停 → 恢復」用 */
  medianBoxH?: number | null;
  holdFallback?: boolean;
  /** 這段扣住到目前為止的時間（ms） */
  heldMs?: number;
  /** rec 沒跑過的框數 */
  skipped?: number;
  /** rec 沒跑過的框，每框 [x, y, w, h, fontPx]（分析座標，只有幾何；QA 12-18 量 nosplit 鄰框範圍）；沒有時省略 */
  skippedRects?: number[][];
  /** v1 範圍的計數（scope-v1.ts ScopeProbe：區域數、放行原因、OUT 類別、卡片數、loginPage；沒有文字和座標）；沒有 scope 時省略 */
  scope?: import('./scope-v1').ScopeProbe;
  /** 沒跑完的幀：結果回來時距離上一次放行的時間（ms；從未放行為 −1）——核心 12-16，看有多少超過 T_hold 直接走 (b) */
  sinceReleaseMs?: number;
  /** 這段扣住的第一個沒跑完的幀：結果回來時距離上一次放行（ms） */
  firstIncompleteSinceRelease?: number;
  /** 放行的幀：距離上一次放行的間隔（ms）；> 1500 時 viewer 會出現延遲提示（stale.ts） */
  releaseGapMs?: number;
  /** (b) 額外遮蔽的可讀框數 */
  conservativeAdded?: number;
  /** 幾何放行：每條擋下的框數、RELEASED 放行的框數 */
  release?: Record<string, number>;
  /** worker 各階段耗時（analysis.worker.ts 的階段計時，QA 12-18） */
  stages?: { classify: number; scope: number; plan: number; cards: number };
  /** 擷取到放行的時間點（probe-timeline.ts，PM／QA 12-18 逾時調查） */
  tl?: ProbeTimeline;
};
const perfProbe: PerfSample[] | null = import.meta.env.VITE_PERF_PROBE === '1' ? [] : null;
if (perfProbe) (globalThis as { __anonPerf?: PerfSample[] }).__anonPerf = perfProbe;
/**
 * 量測模式（PM 12-17）：'PERF_NOTEXT' = NOTEXT 子模式（VITE_PERF_NOTEXT=1）：探針只有幾何，沒有文字、信心、理由和逐框特徵。
 * 頁面一載入就有，harness 在寫任何影像（裁切、整幀截圖、紅色檢查圖）之前先讀它，NOTEXT 時硬停（QA 12-17）。
 */
if (perfProbe) (globalThis as { __anonProbeMode?: string }).__anonProbeMode = import.meta.env.VITE_PERF_NOTEXT === '1' ? 'PERF_NOTEXT' : 'full';
/** 輕量探針（VITE_PERF_LIGHT=1，PM／QA 12-18）：不存 __anonMasks、不做 probeRedCheck，只留 __anonPerf 的計時；harness 看到 PERF_LIGHT 不能做漏遮判定 */
const probeLight = import.meta.env.VITE_PERF_PROBE === '1' && import.meta.env.VITE_PERF_LIGHT === '1';
if (probeLight) (globalThis as { __anonProbeMode?: string }).__anonProbeMode = 'PERF_LIGHT';
/** 量測建置可放寬 deadline 與逾時，只為檢查遮蔽覆蓋率（VITE_PERF_DEADLINE_MS）；正式建置一律用 CONFIG。 */
const probeDeadline = perfProbe ? Number(import.meta.env.VITE_PERF_DEADLINE_MS) : NaN;
const DEADLINE_MS = probeDeadline > 0 ? probeDeadline : CONFIG.frameDeadlineMs;
/** 量測建置可改 rec 預算（VITE_PERF_REC_BUDGET_MS，例如設 0 測試全部預算遮蔽）；正式建置一律用 CONFIG。 */
const probeBudget = perfProbe ? Number(import.meta.env.VITE_PERF_REC_BUDGET_MS) : NaN;
const REC_BUDGET_MS = (probeBudget >= 0 ? probeBudget : CONFIG.recBudgetMs) * (import.meta.env.VITE_PERF_PROBE === '1' && import.meta.env.VITE_PERF_REC_FAULT === 'halfbudget' ? 0.5 : 1);
/** 量測建置可改 T_hold（VITE_PERF_HOLD_MS；0 = 一律不扣住，沒跑完的幀直接放行帶 (b) 的版本，單獨證明 (b)）；正式建置一律用 CONFIG。 */
const probeHold = perfProbe ? Number(import.meta.env.VITE_PERF_HOLD_MS) : NaN;
const HOLD_MS = probeHold >= 0 ? probeHold : CONFIG.recHoldMs;
/** 量測建置可改語意模型時限（VITE_PERF_SEMANTIC_DEADLINE_MS）；正式建置一律用 CONFIG。 */
const probeSemantic = perfProbe ? Number(import.meta.env.VITE_PERF_SEMANTIC_DEADLINE_MS) : NaN;
const SEMANTIC_DEADLINE_MS = probeSemantic >= 0 ? probeSemantic : CONFIG.semanticDeadlineMs;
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

export type SemanticStart =
  | { ok: true; warmupMs: number; unbound?: boolean }
  | { ok: false; diag: Extract<FromWorker, { type: 'semantic-error' }>['diag']; detail: string; blocked: boolean };

/** 旗標開啟時（SEMANTIC_MODEL_BUILD）：OCR 就緒後載入、驗證並暖機語意模型（ADR-013 補充 E）。 */
export function startSemantic(w: Worker): Promise<SemanticStart> {
  return new Promise((resolve) => {
    const onMsg = (e: MessageEvent<FromWorker>) => {
      const d = e.data;
      if (d.type === 'semantic-ready') resolve({ ok: true, warmupMs: d.warmupMs, ...(d.unbound ? { unbound: true } : {}) });
      else if (d.type === 'semantic-error') resolve({ ok: false, diag: d.diag, detail: d.detail, blocked: d.blocked });
      else if (d.type === 'fatal') resolve({ ok: false, diag: d.diag, detail: 'device_lost', blocked: true });
      else return;
      w.removeEventListener('message', onMsg);
    };
    w.addEventListener('message', onMsg);
    w.postMessage({ type: 'init-semantic' } satisfies ToWorker);
  });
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
  /** C1（frame-source.ts）：偵測得到 MediaStreamTrackProcessor 就直接從 track 取幀；null = 照舊用 <video>（start() 才決定） */
  private frames: TrackFrames<VideoFrame> | null = null;
  /** 停止畫面的診斷行（stop-diag.ts）：只有處理時間和是否在背景，只在記憶體裡 */
  private readonly diag = new StopDiagRecorder();
  private readonly onVisibility = () => this.diag.visibility(document.hidden, performance.now());
  private readonly ctx: CanvasRenderingContext2D;
  private readonly status = new ReleaseStatusTracker();
  private readonly stall = new StallGuard(DEADLINE_MS);
  private readonly smallText = new SmallTextGuard();
  private termination: TerminationState = INITIAL_TERMINATION_STATE;
  private running = true;
  private seq = 0;
  private timer: number | undefined;
  private lastReleaseAt: number | null = null;
  /** 首幀寬限期內（還沒放行過）扣住的起算點：第一幀的擷取時間 */
  private firstCaptureAt: number | null = null;
  /** 目前這段扣住的開始時間（放行任何一幀就清掉） */
  private holdStartAt: number | null = null;
  /** worker 回報：有語意推論逾時後仍在 GPU 上跑（ADR-015 overrun） */
  private semanticBusy = false;
  /** 量測建置：最近一次交給 worker 的 rec 預算（ms） */
  private lastRecBudgetMs = 0;
  /** 量測建置：上一次等待 worker 的時間點（probe-timeline.ts） */
  private probeWait: ProbeWait = { post: 0, msg: 0, lag: 0 };
  private stats: PipelineStats = { released: 0, rejected: 0, lastLatencyMs: null, p95Ms: null, status: 'normal', unreadableBoxes: 0, held: 0, withheld: false };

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

    for (const t of raw.getVideoTracks()) {
      t.addEventListener('ended', () => {
        if (!this.running) return;
        this.stop();
        this.cb.onSourceEnded();
      });
    }
    this.diag.visibility(document.hidden, performance.now());
    document.addEventListener('visibilitychange', this.onVisibility);
    worker.addEventListener('error', () => this.fatal('engine'));
    // 語意模型的分享中失敗（ADR-015）：裝置遺失 → gpu；持續失敗升級 → engine。量測建置記下診斷代碼
    worker.addEventListener('message', (e: MessageEvent<FromWorker>) => {
      if (e.data.type === 'semantic-inflight') {
        this.semanticBusy = e.data.busy;
        return;
      }
      if (e.data.type !== 'fatal') return;
      if (perfProbe) (globalThis as { __anonFatalDiag?: string }).__anonFatalDiag = e.data.diag;
      this.fatal(e.data.diag === 'SEMANTIC_DEVICE_LOST' ? 'gpu' : 'engine');
    });
  }

  async start(): Promise<void> {
    // C1（核心審查 12-18 (c)）：processor 在 start() 才開，建構之後、start 之前不讀幀、不留 VideoFrame；已經 stop() 就什麼都不開
    if (!this.running) return;
    // 偵測得到 processor 就從 track 直接取幀，<video> 不接來源、不播放；偵測不到照舊用 <video>（行為 0 差異）
    this.frames = openTrackFrames(this.raw);
    if (import.meta.env.VITE_PERF_PROBE === '1') (globalThis as { __anonCaptureSource?: string }).__anonCaptureSource = this.frames ? 'processor' : 'video';
    if (!this.frames) {
      this.video.muted = true;
      this.video.playsInline = true;
      this.video.srcObject = this.raw;
      await this.video.play();
    }
    this.timer = window.setInterval(() => this.tick(), 500);
    void this.loop();
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** 停止畫面的診斷行（stop() 之後才有值；worker 一次都沒有回報過時為 null）。 */
  stopDiag(): StopDiag | null {
    return this.diag.diag;
  }

  /** 距上次放行的毫秒數；尚未放行回傳 -1。 */
  lastReleaseAgeMs(): number {
    return this.lastReleaseAt === null ? -1 : Math.round(performance.now() - this.lastReleaseAt);
  }

  /** 心跳的 withheld（host-session-contract §2.4）：字太小暫停中回傳 'smallText'，否則 null。 */
  withheld(): 'smallText' | null {
    return this.stats.withheld ? 'smallText' : null;
  }

  /**
   * 進入字太小暫停（ADR-013 §7 I2）：輸出畫布用 maskColor 不透明填滿一次，之後到恢復為止都不再畫；
   * 恢復後第一張放行影格會整張蓋掉它。這張全遮不含任何畫面內容，所以不經過 release gate。
   */
  private enterWithheld(): void {
    const [r, g, b] = CONFIG.maskColor;
    this.ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    this.ctx.fillRect(0, 0, this.maskedCanvas.width, this.maskedCanvas.height);
    if (this.stats.withheld) return;
    this.stats.withheld = true;
    this.cb.onStats({ ...this.stats });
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
      // C1：先等下一個 VideoFrame。等待期間不算任何一幀（capturedAt 從拿到幀才開始，StallGuard 不看）。
      // 畫面靜止、擷取不送新幀時，frame-source.ts 重送上一幀的 clone（和 <video> 路徑重縮同一張畫面相同），一樣走完整分析和 release gate
      // C1 (a)（核心審查 12-18）：vf 是「拿到了、還沒交出去」的 VideoFrame。從 vf = got.frame 到交給 captureBitmap 之間，
      // 任何離開（return、例外）都由 finally 關閉它；交出去之後 vf 設回 null，改由 bitmapFromFrame 在縮圖結束時關閉
      let vf: VideoFrame | null = null;
      let vw: number;
      let vh: number;
      let capturedAt: number;
      let frame: ReturnType<typeof createFrame>;
      let bitmap: ImageBitmap;
      try {
        if (this.frames) {
          const readAt = import.meta.env.VITE_PERF_PROBE === '1' ? performance.now() : 0;
          const got = await this.frames.next();
          if (got.kind !== 'frame') {
            this.framesDone(got.kind);
            return;
          }
          vf = got.frame;
          if (!this.running) return;
          vw = vf.displayWidth;
          vh = vf.displayHeight;
          // 量測建置：每次等幀花了多久、是不是重送、最新一幀多舊、期間到了幾個新幀、當時是不是背景（定 REPEAT_AFTER_MS、看背景會不會變慢）
          if (import.meta.env.VITE_PERF_PROBE === '1') {
            const g = globalThis as { __anonReads?: unknown[] };
            const at = performance.now();
            g.__anonReads = [...(g.__anonReads ?? []).slice(-199), { t: at, wait: Math.round(at - readAt), repeat: got.repeat, age: this.frames.latestAgeMs(), arrived: this.frames.takeArrived(), hidden: document.hidden }];
          }
        } else {
          vw = this.video.videoWidth;
          vh = this.video.videoHeight;
          if (!vw || !vh) {
            await new Promise((r) => setTimeout(r, 50));
            continue;
          }
        }
        capturedAt = performance.now();
        this.firstCaptureAt ??= capturedAt;
        this.diag.captured(capturedAt);
        frame = createFrame(`f${++this.seq}`, capturedAt, 0);
        // 盲區修正（PM 12-18）：capturedAt 在縮圖之前，StallGuard 從這一刻起就要在看（以前縮圖期間沒有任何監視，
        // 縮圖 ≥ 約 2.47 秒時，回來後第一次 tick 一次補滿 30 個時槽）。縮圖本身也受 analysisTimeoutMs 監視器管
        this.stall.begin(frame);
        try {
          // 縮放成分析影格；輸出影格就是分析影格（ADR-004）。
          // captureBitmap 的第一個敘述就把幀交給 bitmapFromFrame（async 函式在第一個 await 之前同步執行），呼叫回來時幀已經交出去
          const scaling = this.captureBitmap(aw, ah, vf);
          vf = null;
          const b = await scaling;
          if (b === null) return; // 監視中已終止（StallGuard 連續拒絕或監視器逾時）
          bitmap = b;
          this.diag.scaled(performance.now());
        } catch {
          this.fatal('capture');
          return;
        }
      } finally {
        vf?.close();
      }
      const bmpAt = import.meta.env.VITE_PERF_PROBE === '1' ? performance.now() : 0;
      if (!this.running) {
        bitmap.close();
        return;
      }
      // 縮圖期間這一幀已經被判逾期（拒絕已記錄）：結果反正要丟，不送分析，直接擷取下一幀
      if (this.stall.overdue) {
        bitmap.close();
        this.stall.end();
        this.diag.finished(performance.now());
        // 量測建置：縮圖本身就逾期的幀（不進 __anonPerf；拒絕已由 StallGuard 記錄）
        if (import.meta.env.VITE_PERF_PROBE === '1') {
          const g = globalThis as { __anonLate?: unknown[] };
          g.__anonLate = [...(g.__anonLate ?? []).slice(-199), { t: bmpAt, type: 'bitmap-overdue', bmp: Math.round(bmpAt - capturedAt), hidden: document.hidden }];
        }
        continue;
      }
      const result = await this.analyze(frame.frameId, bitmap, dpiScale, capturedAt);
      // 診斷行：worker 回報的分析時間（逾期才回來的幀也算）；結果回來就算這一幀處理完（null = 已經終止，那一幀算停止時還在處理）
      if (result?.type === 'sanitized') this.diag.analysed(result.analysisMs);
      if (result !== null) this.diag.finished(performance.now());
      const alreadyRejected = this.stall.end();
      if (!this.running) {
        if (result?.type === 'sanitized') result.bitmap.close();
        return;
      }
      if (alreadyRejected && result !== null) {
        // 已被 StallGuard 判為逾期並記錄過：結果丟棄，不再判定第二次
        if (result.type === 'sanitized') result.bitmap.close();
        // 量測建置：逾期幀最後花了多久、時間花在哪（不進 __anonPerf，不影響 QA 既有的拒絕計數）
        if (import.meta.env.VITE_PERF_PROBE === '1') {
          const g = globalThis as { __anonLate?: unknown[] };
          const at = performance.now();
          g.__anonLate = [...(g.__anonLate ?? []).slice(-199), { t: at, latency: at - capturedAt, type: result.type, ...(result.type === 'sanitized' ? { analysisMs: Math.round(result.analysisMs), boxes: result.boxes, incomplete: result.incomplete, ...(result.probeStages ? { stages: result.probeStages } : {}) } : {}), tl: probeTimeline(capturedAt, performance.timeOrigin, bmpAt, this.probeWait, result.probeClock, result.type === 'sanitized' ? result.analysisMs : undefined, at, undefined, document.hidden) }];
        }
        continue;
      }
      if (result === null) {
        this.fatal(this.timeoutReason());
        return;
      }
      if (result.type === 'rejected') {
        if (result.detail) countLocal(result.detail);
        frame = reject(frame, result.reason);
        this.onRejected(frame, result.fatal, import.meta.env.VITE_PERF_PROBE === '1' ? { tl: probeTimeline(capturedAt, performance.timeOrigin, bmpAt, this.probeWait, result.probeClock, undefined, performance.now(), undefined, document.hidden) } : undefined);
        continue;
      }
      // ADR-013 §7（2026-12-18 修訂）：字太小 → 不放行；連續 2 次就暫停（全遮一次、心跳帶 withheld），連續 3 次 ok 才恢復。
      // 不放行的幀和 hold (a) 一樣：不算拒絕、不重設連續拒絕，StallGuard 不受影響；恢復後的幀照常通過下面所有閘門。
      const st = this.smallText.observe(result.medianBoxH);
      if (st.enteredPause) this.enterWithheld();
      if (!st.pass) {
        result.bitmap.close();
        const now = performance.now();
        perfProbe?.push({
          t: now, latency: now - capturedAt, released: false, reason: 'HELD_SMALL_TEXT', frameOutcome: 'held', held: true,
          mode: result.mode, analysisMs: Math.round(result.analysisMs), boxes: result.boxes,
          ...(import.meta.env.VITE_PERF_PROBE === '1' && result.medianBoxH !== undefined ? { medianBoxH: result.medianBoxH } : {}),
        });
        continue;
      }
      // MVP 不做快路：TRIAGED → FULL_ANALYSIS → MASK_READY → SANITIZED（worker 已驗證遮罩）
      frame = transition(transition(transition(transition(frame, 'TRIAGED'), 'FULL_ANALYSIS'), 'MASK_READY'), 'SANITIZED');
      const sizeOk = result.width === aw && result.height === ah;
      const model = {
        modelPath: result.modelPath,
        modelTruncated: result.modelTruncated,
        ...(result.modelCode ? { modelCode: result.modelCode } : {}),
        ...(result.modelOutcome ? { outcome: result.modelOutcome } : {}),
        ...(result.escalateFailMs !== undefined ? { escalateFailMs: result.escalateFailMs } : {}),
        ...(result.unkBoxes !== undefined ? { unkBoxes: result.unkBoxes, unkMasked: result.unkMasked ?? 0 } : {}),
      };
      // 整幀 fail-closed (a)（v8 阻擋項，設計 v3）：rec 預算沒跑完、而且距離上一次放行（或首幀擷取）< T_hold → 不放行這一幀。
      // 輸出 canvas 不動，viewer 繼續看上一張已放行的影像（從未放行過就什麼都不送）。這不是拒絕：不計入、也不重設連續拒絕，StallGuard 不受影響。
      // 超過 T_hold 就照常走 release gate，放行的點陣圖已經帶保守遮蔽 (b)（worker 保證）。只有 REC_NO_SPLIT 的幀不扣住（下一幀也切不開）。
      const holdNow = performance.now();
      // 第一個沒跑完的幀：結果回來時距離上一次放行多久（核心 12-16；超過 T_hold 的直接走 (b)）
      const firstIncompleteSinceRelease = this.holdStartAt === null && result.incomplete === 'budget' && this.lastReleaseAt !== null ? Math.round(holdNow - this.lastReleaseAt) : undefined;
      if (shouldHold(result.incomplete, holdNow, this.lastReleaseAt, this.firstCaptureAt ?? capturedAt, HOLD_MS)) {
        this.holdStartAt ??= holdNow; // 只用於遙測（heldMs），不影響判定
        result.bitmap.close();
        perfProbe?.push({
          t: holdNow, latency: holdNow - capturedAt, released: false, reason: 'HELD_REC_INCOMPLETE', frameOutcome: 'held', held: true,
          heldMs: Math.round(holdNow - this.holdStartAt), incomplete: result.incomplete, skipped: result.skippedBoxes,
          sinceReleaseMs: this.lastReleaseAt === null ? -1 : Math.round(holdNow - this.lastReleaseAt),
          ...(firstIncompleteSinceRelease !== undefined ? { firstIncompleteSinceRelease } : {}),
          mode: result.mode, rows: +result.ocrRowFraction.toFixed(2), analysisMs: Math.round(result.analysisMs), budgetMasked: result.budgetMaskedBoxes, boxes: result.boxes,
          ...(result.probeMs !== undefined ? { probeMs: result.probeMs } : {}), ...(import.meta.env.VITE_PERF_PROBE === '1' && result.probeStages ? { stages: result.probeStages } : {}),
          ...(import.meta.env.VITE_PERF_PROBE === '1' && result.probeScope ? { scope: result.probeScope } : {}),
          ...(import.meta.env.VITE_PERF_PROBE === '1' && result.probeSkipped?.length ? { skippedRects: result.probeSkipped } : {}),
          ...(import.meta.env.VITE_PERF_PROBE === '1' ? { tl: probeTimeline(capturedAt, performance.timeOrigin, bmpAt, this.probeWait, result.probeClock, result.analysisMs, holdNow, undefined, document.hidden) } : {}),
        });
        this.stats.held += 1;
        continue;
      }
      if (perfProbe && !probeLight)
        (globalThis as { __anonMasks?: unknown[] }).__anonMasks = [
          ...((globalThis as { __anonMasks?: unknown[] }).__anonMasks ?? []).slice(-3),
          // capturedAt：擷取時間的 epoch ms（QA usability：依時間分頁、丟掉換頁後的幀、算閃爍）
          // frame：分析影格的尺寸與 dpiScale（classify 的 PageContext；AI 科學家用來在 Node 重跑同一份輸入）
          { capturedAt: Math.round(performance.timeOrigin + capturedAt), frame: { width: result.width, height: result.height, dpiScale }, mode: result.mode, masks: result.probeMasks, boxes: result.probeBoxes, probeMode: result.probeMode, ...model },
        ];
      this.stats.unreadableBoxes += result.unreadableBoxes;
      const probeInfo = {
        mode: result.mode,
        rows: +result.ocrRowFraction.toFixed(2),
        analysisMs: Math.round(result.analysisMs),
        unreadable: result.unreadableBoxes,
        budgetMasked: result.budgetMaskedBoxes,
        boxes: result.boxes,
        ...(perfProbe ? model : {}),
        ...(perfProbe
          ? { cap: [vw, vh] as [number, number], ana: [aw, ah] as [number, number], scale: +this.plan.scale.toFixed(4), dpiScale: +dpiScale.toFixed(4), recBudgetMs: this.lastRecBudgetMs, ...(result.probeRec ? { rec: result.probeRec } : {}),
              ...(result.probeMs !== undefined ? { probeMs: result.probeMs } : {}), ...(import.meta.env.VITE_PERF_PROBE === '1' && result.probeStages ? { stages: result.probeStages } : {}),
              ...(import.meta.env.VITE_PERF_PROBE === '1' && result.probeScope ? { scope: result.probeScope } : {}),
              ...(import.meta.env.VITE_PERF_PROBE === '1' && result.probeSkipped?.length ? { skippedRects: result.probeSkipped } : {}),
              incomplete: result.incomplete, skipped: result.skippedBoxes, frameOutcome: (result.incomplete ? 'fallback' : 'normal') as 'fallback' | 'normal',
              releaseGapMs: this.lastReleaseAt === null ? -1 : Math.round(holdNow - this.lastReleaseAt),
              ...(firstIncompleteSinceRelease !== undefined ? { firstIncompleteSinceRelease } : {}),
              ...(result.incomplete ? { sinceReleaseMs: this.lastReleaseAt === null ? -1 : Math.round(holdNow - this.lastReleaseAt), holdFallback: true, heldMs: this.holdStartAt === null ? 0 : Math.round(performance.now() - this.holdStartAt), conservativeAdded: result.conservativeBoxes } : {}) }
          : {}),
      };
      const now = performance.now();
      const decision = sizeOk
        ? releaseGate(frame, now, { deadlineMs: DEADLINE_MS })
        : ({ decision: 'REJECTED', frame: reject(frame, 'STALE_VERSION') } as const);
      if (decision.decision === 'RELEASED' && this.running) {
        this.ctx.drawImage(result.bitmap, 0, 0);
        const drawnAt = import.meta.env.VITE_PERF_PROBE === '1' ? performance.now() : 0;
        if (perfProbe && !probeLight) probeRedCheck(this.ctx, result, frame.frameId);
        result.bitmap.close();
        this.onReleased(now, now - capturedAt, import.meta.env.VITE_PERF_PROBE === '1' ? { ...probeInfo, tl: probeTimeline(capturedAt, performance.timeOrigin, bmpAt, this.probeWait, result.probeClock, result.analysisMs, now, drawnAt, document.hidden) } : probeInfo);
      } else {
        result.bitmap.close();
        this.onRejected(decision.frame, false, import.meta.env.VITE_PERF_PROBE === '1' ? { ...probeInfo, tl: probeTimeline(capturedAt, performance.timeOrigin, bmpAt, this.probeWait, result.probeClock, result.analysisMs, now, undefined, document.hidden) } : probeInfo);
      }
    }
  }

  private onReleased(now: number, latency: number, info?: Partial<PerfSample>): void {
    perfProbe?.push({ t: now, latency, released: true, ...info });
    const first = this.stats.released === 0;
    this.stats.released += 1;
    this.stats.lastLatencyMs = latency;
    this.lastReleaseAt = now;
    this.holdStartAt = null;
    // 字太小暫停：恢復後第一張放行影格才收起（心跳的 lastReleaseAgeMs 已經很小，管理者端不會先閃一下 stale）
    if (this.stats.withheld) {
      this.stats.withheld = false;
      this.cb.onStats({ ...this.stats });
    }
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

  /** StallGuard 的一次檢查（ADR-010 §6）：逾期的分析中影格和之後的擷取時槽記為拒絕。回傳 false 表示已經終止。 */
  private stallTick(): boolean {
    for (const f of this.stall.tick(performance.now(), this.stats.released === 0)) {
      this.onRejected(f, false);
      if (!this.running) return false;
    }
    return true;
  }

  /**
   * 縮圖（createImageBitmap）期間的監視（PM 12-18 盲區）：和等待 worker 時一樣，每 33 ms 一次 StallGuard 檢查，
   * 加上 analysisTimeoutMs 監視器（縮圖卡住 → 和 worker 卡死一樣以逾時結束）。
   * 回傳點陣圖；已經終止（StallGuard 或監視器）時回傳 null。逾時後才回來的點陣圖直接關閉。createImageBitmap 的例外照舊往外丟（fatal 'capture'）。
   * C1：有 VideoFrame 時由 bitmapFromFrame 縮圖，它在縮圖結束後關閉這一幀（成功、失敗、監視器先結束都一樣）；沒有時照舊縮 <video>。
   * C1 (a)：第一個敘述就把幀交給 bitmapFromFrame，呼叫 captureBitmap 的那一刻擁有權就轉過去（loop 隨即把自己的參照設回 null）。
   * 監視器在同一段同步程式裡接著建立，縮圖的結果最早也要到下一個 microtask 才回來，所以縮圖一樣全程受監視。
   */
  private async captureBitmap(aw: number, ah: number, vf: VideoFrame | null): Promise<ImageBitmap | null> {
    const pending = vf
      ? bitmapFromFrame(vf, { resizeWidth: aw, resizeHeight: ah, resizeQuality: 'high' })
      : createImageBitmap(this.video, { resizeWidth: aw, resizeHeight: ah, resizeQuality: 'high' });
    let timer = 0;
    let stallTimer = 0;
    const watchdog = new Promise<null>((resolve) => {
      timer = window.setTimeout(() => {
        this.fatal(this.timeoutReason());
        resolve(null);
      }, ANALYSIS_TIMEOUT_MS);
      stallTimer = window.setInterval(() => {
        if (!this.stallTick()) resolve(null);
      }, 33);
    });
    try {
      const r = await Promise.race([pending, watchdog]);
      if (r === null) void pending.then((b) => b.close(), () => undefined);
      return r;
    } finally {
      window.clearTimeout(timer);
      window.clearInterval(stallTimer);
    }
  }

  private analyze(
    frameId: string,
    bitmap: ImageBitmap,
    dpiScale: number,
    capturedAt: number,
  ): Promise<Extract<FromWorker, { type: 'sanitized' | 'rejected' }> | null> {
    return new Promise((resolve) => {
      // 量測建置：postMessage 的時間、等待期間主執行緒的最大事件迴圈延遲（probe-timeline.ts）
      let postAt = 0;
      let lastTick = 0;
      let lag = 0;
      const done = (v: Extract<FromWorker, { type: 'sanitized' | 'rejected' }> | null) => {
        window.clearTimeout(timeout);
        window.clearInterval(stallTimer);
        this.worker.removeEventListener('message', onMsg);
        if (import.meta.env.VITE_PERF_PROBE === '1') this.probeWait = { post: postAt, msg: performance.now(), lag };
        resolve(v);
      };
      // analysisTimeoutMs 只是卡死監視器；逾期影格由 StallGuard 依 release gate 拒絕並計入連續門檻（ADR-010 §6）
      const timeout = window.setTimeout(() => done(null), ANALYSIS_TIMEOUT_MS);
      const stallTimer = window.setInterval(() => {
        if (import.meta.env.VITE_PERF_PROBE === '1') {
          const t = performance.now();
          lag = Math.max(lag, t - lastTick - 33);
          lastTick = t;
        }
        if (!this.stallTick()) return done(null);
      }, 33);
      const onMsg = (e: MessageEvent<FromWorker>) => {
        const d = e.data;
        if ((d.type === 'sanitized' || d.type === 'rejected') && d.frameId === frameId) done(d);
      };
      this.worker.addEventListener('message', onMsg);
      // ADR-005 補充 B：rec 預算從擷取時間起算，傳剩餘毫秒數（worker 的時鐘與這裡不同）
      const now = performance.now();
      const budgetMs = Math.max(0, capturedAt + REC_BUDGET_MS - now);
      if (perfProbe) this.lastRecBudgetMs = Math.round(budgetMs);
      if (import.meta.env.VITE_PERF_PROBE === '1') postAt = lastTick = now;
      // 第八輪：語意模型的時限（CONFIG.semanticDeadlineMs，同樣從擷取時間起算）；旗標關閉時不送
      const modelBudgetMs = SEMANTIC_MODEL_BUILD ? Math.max(0, capturedAt + SEMANTIC_DEADLINE_MS - now) : undefined;
      this.worker.postMessage(
        { type: 'frame', frameId, bitmap, dpiScale, budgetMs, ...(modelBudgetMs !== undefined ? { modelBudgetMs } : {}) } satisfies ToWorker,
        [bitmap],
      );
    });
  }

  /**
   * C1：processor 的串流不再給幀。stop() 造成的 → 什麼都不做；track 已結束（使用者在瀏覽器按停止分享）→ 和 'ended' 事件同一條路；
   * track 還在卻讀不到（讀取錯誤或串流自己關閉）→ capture。
   */
  private framesDone(kind: 'stopped' | 'ended' | 'error'): void {
    if (!this.running || kind === 'stopped') return;
    if (kind === 'error' || this.raw.getVideoTracks().some((t) => t.readyState === 'live')) {
      this.fatal('capture');
      return;
    }
    this.stop();
    this.cb.onSourceEnded();
  }

  /** 逾時類終止：還沒放行過任何影格 → firstFrameTimeout（沒有送出任何畫面）。 */
  private timeoutReason(): FatalReason {
    return this.stats.released === 0 ? 'firstFrameTimeout' : 'timeout';
  }

  private fatal(reason: FatalReason): void {
    if (!this.running) return;
    if (perfProbe) (globalThis as { __anonFatal?: string }).__anonFatal = reason;
    // ADR-015：stall guard／逾時終止時，語意推論還在跑 → 這是推論超出時間（overrun），不是一般的卡住。只記在本機
    if ((reason === 'timeout' || reason === 'firstFrameTimeout') && this.semanticBusy) {
      countLocal('SEMANTIC_INFERENCE_OVERRUN');
      if (perfProbe) (globalThis as { __anonFatalDiag?: string }).__anonFatalDiag = 'SEMANTIC_INFERENCE_OVERRUN';
    }
    this.stop();
    this.cb.onFatal(reason);
  }

  /** 關閉 gate、停止原始擷取、結束 worker。不清畫布（見 wipe）。可重複呼叫。 */
  stop(): void {
    this.running = false;
    this.diag.stop(performance.now());
    document.removeEventListener('visibilitychange', this.onVisibility);
    if (this.timer !== undefined) window.clearInterval(this.timer);
    this.frames?.stop(); // C1：關閉留住的上一幀、結束等待中的 read()；之後才讀到的幀在 frame-source 裡關閉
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
