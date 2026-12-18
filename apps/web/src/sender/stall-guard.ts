/**
 * 分析卡住時的快速終止（ADR-010 §6）。
 *
 * analysisTimeoutMs（15 s）只是 worker 卡死的監視器；真正讓分享停下來的是 release gate：
 *  1. 送去分析中的影格一旦超過 deadline，就用 sweepOverdue 拒絕（DEADLINE_EXCEEDED），計入連續拒絕。
 *  2. 之後每個擷取時槽（預設 30 Hz）都因「唯一的分析器已逾期」而無法在期限內處理 → 也記為 DEADLINE_EXCEEDED。
 *     以經過時間計算時槽數（計時器被節流也不會少算）。
 *  → worker 不回應時，在 deadline 之後約 1 秒（30 幀）因連續拒絕而終止，不必等 15 秒。
 *
 * 分析中影格尚未逾期時，期間的擷取時槽只是被較新的影格取代，不產生判定，
 * 所以「慢但在期限內」（例如 1.3 s）的正常運作不會被誤判終止。
 *
 * 監視從擷取時間（capturedAt，縮圖之前）開始：pipeline 在 createImageBitmap 之前就 begin()，縮圖期間也 tick（PM 12-18 盲區修正）。
 *
 * ADR-011 補充 A：首幀寬限。還沒有任何影格放行（S4，沒有送出任何畫面）時，tick(now, true) 不產生任何拒絕，
 * 只由 analysisTimeoutMs（15 s）監視器把關；超過就以逾時結束，送出 0 幀。
 * 一旦有影格放行，就回到上述語意，換頁也不給寬限。
 * 不含任何畫面內容，只有影格中繼資料。
 */
import { createFrame, reject, sweepOverdue, type Frame } from '@anon/privacy-core';

export const CAPTURE_SLOT_MS = 1000 / 30;

export class StallGuard {
  private inflight: Frame | null = null;
  private inflightRejected = false;
  private lastSlotAt = 0;
  private seq = 0;

  constructor(
    private readonly deadlineMs: number,
    private readonly slotMs = CAPTURE_SLOT_MS,
  ) {}

  /** 開始分析一幀。 */
  begin(frame: Frame): void {
    this.inflight = frame;
    this.inflightRejected = false;
  }

  /**
   * 定期呼叫。回傳這次需要記錄為拒絕的影格（第一個是逾期的分析中影格，其後是逾期期間的擷取時槽）。
   * inGrace：首幀寬限中（尚未放行任何影格）→ 一律不拒絕，逾期的首幀交給 release gate 判定。
   */
  tick(nowMs: number, inGrace = false): Frame[] {
    const f = this.inflight;
    if (!f || inGrace) return [];
    const out: Frame[] = [];
    if (!this.inflightRejected) {
      const [swept] = sweepOverdue([f], nowMs, { deadlineMs: this.deadlineMs });
      if (!swept || swept.state !== 'REJECTED') return [];
      this.inflightRejected = true;
      this.lastSlotAt = f.capturedAtMs + this.deadlineMs;
      out.push(swept);
    }
    const slots = Math.floor((nowMs - this.lastSlotAt) / this.slotMs);
    for (let i = 1; i <= slots; i++) {
      const at = this.lastSlotAt + i * this.slotMs;
      out.push(reject(createFrame(`stall${++this.seq}`, at, f.geometryVersion), 'DEADLINE_EXCEEDED'));
    }
    if (slots > 0) this.lastSlotAt += slots * this.slotMs;
    return out;
  }

  /** 分析中（或縮圖中）的影格已經被判為逾期拒絕（PM 12-18：縮圖期間就逾期的幀不送分析）。 */
  get overdue(): boolean {
    return this.inflight !== null && this.inflightRejected;
  }

  /** 分析結果回來了。回傳 true 表示這幀已經被判為逾期拒絕，結果必須丟棄。 */
  end(): boolean {
    const was = this.inflightRejected;
    this.inflight = null;
    this.inflightRejected = false;
    return was;
  }
}
