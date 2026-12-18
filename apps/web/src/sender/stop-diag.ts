/**
 * 停止畫面的診斷行（PM 12-18；ui-spec S7、S8，sender.diag.*）。分享自動停止或連線中斷時，受測者可以把這行唸給管理者聽。
 *
 * 本機遙測的規則（ADR-013、local-telemetry.ts）：只有處理時間和頁面是否在背景，不含畫面內容、文字或任何識別碼；
 * 只在記憶體裡，只顯示在畫面上，不送出、不寫入 storage。
 *
 * 三個數字都以「停止那一刻還在處理的那一幀」為準（因逾時而停止時，出問題的就是那一幀）；停止時沒有幀在處理，就用最後完成的那一幀：
 * - captureMs：從擷取到縮好影像。停止時還在縮圖，就算到停止為止（縮圖卡住會是一個很大的數字）。
 * - analysisMs：最近一次 worker 回報的分析時間（卡住的那一幀通常還沒回來，用它代表平常分析要多久）。
 * - waitMs：那一幀的總時間（擷取到停止或完成）減掉 captureMs 和 analysisMs，最小為 0：worker 以外的時間（排隊、交回主執行緒），或分析比平常慢的部分。
 * - background：停止時在背景，或停止前 RECENT_HIDDEN_MS 內曾經在背景（節流造成的停止，常常是回到前景之後才被判定）。
 * worker 一次都沒有回報過（首幀逾時等）→ 沒有診斷行。
 */

export const RECENT_HIDDEN_MS = 5000;

export type StopDiag = { captureMs: number; analysisMs: number; waitMs: number; background: boolean };

export class StopDiagRecorder {
  /** 處理中那一幀的擷取時間（沒有幀在處理時為 null） */
  private frameAt: number | null = null;
  /** 那一幀縮好影像的時間 */
  private scaledAt: number | null = null;
  /** 最後完成的那一幀 */
  private last: { captureMs: number; totalMs: number } | null = null;
  private analysisMs: number | null = null;
  private hidden = false;
  /** 最後一次在背景的時間（回到前景的那一刻） */
  private lastHiddenAt: number | null = null;
  private result: StopDiag | null = null;
  private stopped = false;

  captured(at: number): void {
    this.frameAt = at;
    this.scaledAt = null;
  }

  scaled(at: number): void {
    if (this.frameAt !== null) this.scaledAt = at;
  }

  /** worker 回報這一幀的分析時間（包括逾期才回來的幀） */
  analysed(analysisMs: number): void {
    this.analysisMs = analysisMs;
  }

  /** 這一幀處理完（放行、扣住、拒絕或丟棄都算） */
  finished(at: number): void {
    if (this.frameAt === null) return;
    this.last = { captureMs: (this.scaledAt ?? at) - this.frameAt, totalMs: at - this.frameAt };
    this.frameAt = null;
    this.scaledAt = null;
  }

  visibility(hidden: boolean, at: number): void {
    if (this.hidden && !hidden) this.lastHiddenAt = at;
    this.hidden = hidden;
  }

  /** 只記第一次：之後的呼叫不改變結果 */
  stop(at: number): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.analysisMs === null) return;
    let captureMs: number;
    let totalMs: number;
    if (this.frameAt !== null) {
      captureMs = (this.scaledAt ?? at) - this.frameAt;
      totalMs = at - this.frameAt;
    } else if (this.last) {
      ({ captureMs, totalMs } = this.last);
    } else {
      return;
    }
    const ms = (v: number) => Math.max(0, Math.round(v));
    this.result = {
      captureMs: ms(captureMs),
      analysisMs: ms(this.analysisMs),
      waitMs: ms(totalMs - captureMs - this.analysisMs),
      background: this.hidden || (this.lastHiddenAt !== null && at - this.lastHiddenAt <= RECENT_HIDDEN_MS),
    };
  }

  /** 停止之後才有值；沒有診斷行時為 null */
  get diag(): StopDiag | null {
    return this.result;
  }
}
