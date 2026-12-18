/**
 * C1 擷取來源（PM 12-18 背景分頁逾時）。
 *
 * 背景分頁時，Chromium 可能不再更新 <video> 的畫面，createImageBitmap(video) 會拿到舊的幀或等很久。
 * MediaStreamTrackProcessor 直接從擷取 track 取 VideoFrame，不經過 <video> 的繪製。
 * 這裡只換「這一幀從哪裡來」：縮圖之後的分析、release gate、輸出都不變。
 *
 * - Chromium（Chrome、Edge 94 起）：MediaStreamTrackProcessor 掛在 Window 上（舊版形式）。
 * - Safari 18 起只在 DedicatedWorker 提供，Firefox 沒有 → 這裡偵測不到 → pipeline 照舊走 <video>，行為 0 差異。
 *
 * 靜止畫面（PM 12-18）：畫面沒變時擷取可能不送新幀。<video> 路徑每一輪都重新縮同一張畫面、照常放行；
 * 這裡也一樣：留住最新的一幀，它到達後超過 REPEAT_AFTER_MS 還沒有新幀，就交出它的 clone，走完全相同的分析和 release gate。
 * 觀看端因此不會因為畫面靜止而顯示「畫面更新延遲」。
 * 重送的節奏（PM 12-18）：每 REPEAT_AFTER_MS 最多重送一次，從上一次交出幀（新幀或重送）起算。
 * 分析比 REPEAT_AFTER_MS 快時，靜止畫面每 REPEAT_AFTER_MS 只送一次，讓出 CPU 給受測者正在用的程式；
 * 分析比較慢時（約 1.2 秒），下一次 next() 時已經過了 REPEAT_AFTER_MS，立刻重送，放行間隔就是分析時間，不會再多等
 * （觀看端「畫面更新延遲」的門檻是 1.5 秒）。新幀一律立刻交出，不受這個間隔限制。
 *
 * VideoFrame 的規則（漏關會占住擷取緩衝，管線會卡住）：
 * - 這裡留住的最新一幀（latest）：有新幀時、stop() 時、串流結束或失敗時關閉。
 * - next() 交出去的一律是 clone，由呼叫者擁有，只能交給 bitmapFromFrame：它保證縮圖結束後關閉（成功、失敗、監視器先結束都一樣）。
 * - 停止之後才讀到的幀、尺寸為 0 的幀，讀到就關閉。
 * - maxBufferSize 1：來不及讀的舊幀由瀏覽器丟掉（規格：processor 丟掉的幀由它自己關閉）。
 *
 * 還沒有任何幀時，next() 一直等，這段時間不算任何一幀（capturedAt 從拿到幀才開始），不會被 StallGuard 拒絕，也不會終止。
 */

/** VideoFrame 用到的部分（測試用假幀） */
export interface FrameLike<F> {
  readonly displayWidth: number;
  readonly displayHeight: number;
  clone(): F;
  close(): void;
}

/** ReadableStreamDefaultReader 用到的部分 */
export interface FrameReader<F> {
  read(): Promise<{ done: true; value?: F | undefined } | { done: false; value: F }>;
  cancel(reason?: unknown): Promise<void>;
}

type ProcessorCtor = new (init: { track: MediaStreamTrack; maxBufferSize?: number }) => { readonly readable: ReadableStream<VideoFrame> };

/** 來不及讀的幀只留最新的一個 */
export const PROCESSOR_MAX_BUFFER = 1;

/**
 * 最新一幀到達後超過這麼久沒有新幀，就重送它；而且距上一次交出幀也要超過這麼久，也就是每這麼久最多重送一次
 * （暫定 400 ms；PM：等 QA 用 __anonReads 量出 Chrome 靜止時的出幀間隔再定）
 */
export const REPEAT_AFTER_MS = 400;

/** 縮圖參數：和 <video> 路徑相同（ADR-004：輸出影格就是分析影格） */
export type ScaleOptions = { resizeWidth: number; resizeHeight: number; resizeQuality: 'high' };

/** Window 上的 MediaStreamTrackProcessor；沒有（Safari 的 Window、Firefox、測試環境）回傳 null。 */
export function processorCtor(scope: object = globalThis): ProcessorCtor | null {
  const c = (scope as { MediaStreamTrackProcessor?: unknown }).MediaStreamTrackProcessor;
  return typeof c === 'function' ? (c as ProcessorCtor) : null;
}

/** repeat：這一幀是重送（畫面靜止，沒有新幀） */
export type NextFrame<F> = { kind: 'frame'; frame: F; repeat: boolean } | { kind: 'stopped' } | { kind: 'ended' } | { kind: 'error' };

export class TrackFrames<F extends FrameLike<F>> {
  private stopped = false;
  /** 留住的最新一幀（只在這裡關閉） */
  private latest: F | null = null;
  private latestAt = 0;
  /** latest 還沒交出去過 */
  private fresh = false;
  /** 上一次交出幀（新幀或重送）的時間：重送至少隔 repeatAfterMs */
  private handedAt = Number.NEGATIVE_INFINITY;
  private end: 'ended' | 'error' | null = null;
  private wake: (() => void) | null = null;
  private arrived = 0;

  constructor(
    private readonly reader: FrameReader<F>,
    private readonly repeatAfterMs = REPEAT_AFTER_MS,
    private readonly now: () => number = () => performance.now(),
  ) {
    void this.pump();
  }

  /** 一直讀：每個新幀取代 latest（舊的關閉）。停止之後才讀到的幀、尺寸為 0 的幀直接關閉。 */
  private async pump(): Promise<void> {
    while (!this.stopped) {
      let r: Awaited<ReturnType<FrameReader<F>['read']>>;
      try {
        r = await this.reader.read();
      } catch {
        this.finish('error');
        return;
      }
      if (r.done) {
        this.finish('ended');
        return;
      }
      const f = r.value;
      if (this.stopped || !(f.displayWidth > 0 && f.displayHeight > 0)) {
        f.close();
        continue;
      }
      this.latest?.close();
      this.latest = f;
      this.latestAt = this.now();
      this.fresh = true;
      this.arrived++;
      this.notify();
    }
  }

  /**
   * 下一個要分析的幀（latest 的 clone，呼叫者擁有它，只能交給 bitmapFromFrame）。
   * 有沒交出去過的新幀 → 立刻交出它；沒有、而且 latest 到達和上一次交出都已超過 repeatAfterMs → 重送 latest；否則等新幀或等到該重送。
   * 已停止 → stopped；串流自己結束 → ended；讀取失敗或 clone 失敗 → error。這三種情況都沒有交出任何幀。
   */
  async next(): Promise<NextFrame<F>> {
    for (;;) {
      if (this.stopped) return { kind: 'stopped' };
      if (this.end) return { kind: this.end };
      const waitMs = this.latest ? Math.max(this.latestAt, this.handedAt) + this.repeatAfterMs - this.now() : Number.POSITIVE_INFINITY;
      if (this.latest && (this.fresh || waitMs <= 0)) {
        const repeat = !this.fresh;
        let c: F;
        try {
          c = this.latest.clone();
        } catch {
          this.finish('error');
          return { kind: 'error' };
        }
        this.fresh = false;
        this.handedAt = this.now();
        return { kind: 'frame', frame: c, repeat };
      }
      await new Promise<void>((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const done = () => {
          if (timer !== undefined) clearTimeout(timer);
          if (this.wake === done) this.wake = null;
          resolve();
        };
        this.wake = done;
        // 還沒有任何幀時不設計時器：只等新幀、stop 或串流結束
        if (Number.isFinite(waitMs)) timer = setTimeout(done, waitMs);
      });
    }
  }

  /** 量測用：latest 到達到現在幾毫秒（沒有 latest 為 -1） */
  latestAgeMs(): number {
    return this.latest ? Math.round(this.now() - this.latestAt) : -1;
  }

  /** 量測用：上次呼叫以來到達了幾個新幀 */
  takeArrived(): number {
    const n = this.arrived;
    this.arrived = 0;
    return n;
  }

  /** 可重複呼叫。關閉 latest，結束等待中的 next()；cancel 讓等待中的 read() 結束，之後才讀到的幀在 pump 裡關閉。 */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.dropLatest();
    this.notify();
    try {
      void this.reader.cancel().catch(() => undefined);
    } catch {
      // reader 已經結束
    }
  }

  private finish(kind: 'ended' | 'error'): void {
    if (this.stopped || this.end) return;
    this.end = kind;
    this.dropLatest();
    this.notify();
  }

  private dropLatest(): void {
    this.latest?.close();
    this.latest = null;
    this.fresh = false;
  }

  private notify(): void {
    this.wake?.();
  }
}

/**
 * 偵測得到 processor 就建立；偵測不到、沒有影像 track、建立失敗都回傳 null，pipeline 照舊走 <video>。
 */
export function openTrackFrames(raw: MediaStream, scope: object = globalThis): TrackFrames<VideoFrame> | null {
  const Ctor = processorCtor(scope);
  if (!Ctor) return null;
  const track = raw.getVideoTracks()[0];
  if (!track) return null;
  try {
    return new TrackFrames<VideoFrame>(new Ctor({ track, maxBufferSize: PROCESSOR_MAX_BUFFER }).readable.getReader());
  } catch {
    return null;
  }
}

/**
 * VideoFrame → 縮好的點陣圖。VideoFrame 在縮圖結束之後關閉，不論成功、失敗或同步例外；
 * 監視器先結束時，pipeline 不再碰這一幀，它一樣在縮圖結束時關閉。點陣圖是獨立的副本，關閉 VideoFrame 不影響它。
 */
export function bitmapFromFrame<F extends { close(): void }>(
  frame: F,
  opts: ScaleOptions,
  make: (f: F, o: ScaleOptions) => Promise<ImageBitmap> = (f, o) => createImageBitmap(f as unknown as VideoFrame, o),
): Promise<ImageBitmap> {
  let p: Promise<ImageBitmap>;
  try {
    p = make(frame, opts);
  } catch (e) {
    frame.close();
    return Promise.reject(e);
  }
  return p.finally(() => frame.close());
}
