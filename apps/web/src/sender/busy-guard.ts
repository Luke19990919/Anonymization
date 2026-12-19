/**
 * 處理不及暫停（PM 12-19 P0；設計 busy-pause-design，核心審查 busy-pause-REVIEW）。
 *
 * 使用者 12-19 在背景分頁分享，連續期限拒絕達門檻，分享被終止（「分享已終止」）。和字太小（small-text.ts）同一個原則：
 * **暫停，不終止**。暫停期間不放行任何新影格（隱私中性），處理跟得上以後自動恢復，整場分享不結束。
 *
 * 分流（核心 P0-1）：pipeline 依**每一幀自己的 rejectReason**，只把非 fatal 的 DEADLINE_EXCEEDED 交給這裡，
 * 不依 FatalReason。其他拒絕（驗證失敗、繪製錯誤、ANALYSIS_FAILED、STALE_VERSION…）照舊計入 recordFrameOutcome 的連續門檻，照舊終止。
 * 期限拒絕不計入那個門檻，也不重設它。還沒放行過任何幀時不走這裡（首幀寬限，見 pipeline.ts onRejected）。
 *
 * | 狀態   | 期限拒絕                                              | 準時回來的結果                                                   |
 * |--------|-------------------------------------------------------|------------------------------------------------------------------|
 * | LIVE   | 連續次數 + 1；到 enterAfter → PAUSED（畫一次全遮）     | 連續次數歸零                                                     |
 * | PAUSED | 恢復計數歸零                                          | 恢復計數 + 1；到 need → LIVE，**這一幀照常往後走**               |
 *
 * - enterAfter = 今天終止的門檻（CONFIG.consecutiveRejectThreshold = 30）：一幀擷取後超過 1500 ms，再連續 30 個 33 ms 時槽，約 2.5 秒。
 * - need：平常 BUSY_RESUME（3，和字太小相同）。防來回切換：恢復後 BUSY_FLAP_WINDOW_MS 內又進入暫停，need 加倍（上限 BUSY_RESUME_MAX）。
 *   數字等 QA 的背景分頁量測再定。
 * - 「準時回來」＝ 結果在期限內回到主執行緒（沒有被 StallGuard 判逾期）。暫停中的幀照常分析、照常過 gate，
 *   但 pipeline 在 drawImage 前一行檢查 paused（核心 P1-3），不畫、不呼叫 onReleased。
 * 不含任何畫面內容，只有計數和時間。
 */

/** 恢復：暫停之後連續準時的次數（PM 12-19：和字太小的 N = 3 相同） */
export const BUSY_RESUME = 3;
/** 防來回切換：恢復後多久內又進入暫停，算一次來回（ms；暫定，等 QA bg） */
export const BUSY_FLAP_WINDOW_MS = 10_000;
/** 防來回切換：need 加倍的上限（暫定，等 QA bg） */
export const BUSY_RESUME_MAX = 12;

export class BusyGuard {
  /** LIVE：連續期限拒絕的次數（準時回來的結果歸零） */
  private run = 0;
  private isPaused = false;
  /** PAUSED：連續準時的次數 */
  private ok = 0;
  private need: number;
  private resumedAt = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly enterAfter: number,
    private readonly resume = BUSY_RESUME,
    private readonly flapWindowMs = BUSY_FLAP_WINDOW_MS,
    private readonly maxResume = BUSY_RESUME_MAX,
  ) {
    this.need = resume;
  }

  get paused(): boolean {
    return this.isPaused;
  }

  /** 這次暫停要連續幾次準時才恢復（量測和測試用） */
  get resumeNeed(): number {
    return this.need;
  }

  /** 一次期限拒絕（DEADLINE_EXCEEDED，非 fatal）。回傳 true 表示這一次讓狀態進入暫停（只在進入的那一刻）。 */
  deadline(nowMs: number): boolean {
    this.ok = 0;
    if (this.isPaused) return false;
    this.run += 1;
    if (this.run < this.enterAfter) return false;
    this.run = 0;
    this.isPaused = true;
    this.need = nowMs - this.resumedAt < this.flapWindowMs ? Math.min(this.need * 2, this.maxResume) : this.resume;
    return true;
  }

  /** 一個準時回來的結果。回傳 true 表示這一次讓暫停結束（這一幀照常往後走）。 */
  onTime(nowMs: number): boolean {
    this.run = 0;
    if (!this.isPaused) return false;
    this.ok += 1;
    if (this.ok < this.need) return false;
    this.ok = 0;
    this.isPaused = false;
    this.resumedAt = nowMs;
    return true;
  }
}

/**
 * 頁面可見時間（PM 12-19 裁定：還沒放行過任何幀時，隱藏期間不計時）。
 * 只記 visibilitychange 的時間點；不含任何畫面內容。
 */
export class VisibilityClock {
  private hiddenAt: number | null;
  /** 已經結束的隱藏區間 [開始, 結束]（最多保留 64 段，夠涵蓋一次 15 秒的等待） */
  private spans: Array<[number, number]> = [];

  constructor(hidden: boolean, nowMs: number) {
    this.hiddenAt = hidden ? nowMs : null;
  }

  change(hidden: boolean, nowMs: number): void {
    if (hidden && this.hiddenAt === null) {
      this.hiddenAt = nowMs;
    } else if (!hidden && this.hiddenAt !== null) {
      this.spans.push([this.hiddenAt, nowMs]);
      if (this.spans.length > 64) this.spans.shift();
      this.hiddenAt = null;
    }
  }

  /** [fromMs, toMs] 之間隱藏了多少毫秒 */
  hiddenMs(fromMs: number, toMs: number): number {
    let sum = 0;
    const spans: Array<[number, number]> = this.hiddenAt === null ? this.spans : [...this.spans, [this.hiddenAt, toMs]];
    for (const [a, b] of spans) sum += Math.max(0, Math.min(b, toMs) - Math.max(a, fromMs));
    return sum;
  }

  /** [fromMs, toMs] 之間可見了多少毫秒 */
  visibleMs(fromMs: number, toMs: number): number {
    return Math.max(0, toMs - fromMs - this.hiddenMs(fromMs, toMs));
  }

  /** [fromMs, toMs] 之間有沒有任何時刻是隱藏的（現在隱藏也算） */
  hiddenDuring(fromMs: number, toMs: number): boolean {
    return this.hiddenAt !== null || this.hiddenMs(fromMs, toMs) > 0;
  }
}
