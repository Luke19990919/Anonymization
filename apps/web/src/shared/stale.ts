/**
 * 管理者端「畫面更新延遲」判定（ADR-011 §3、ui-spec §4 stale）。純邏輯，不碰 DOM。
 *
 * age = 最近一次心跳的 lastReleaseAgeMs + max(0, 現在 − 收到那次心跳的時間 − 心跳間隔 1000 ms)；
 *   lastReleaseAgeMs = −1 或尚未收到心跳 → 視為無限大。
 *   只把「心跳比預期晚到」的時間算進去（PM 12-19，QA bg：背景時回報最高約 850、心跳間隔最高約 1020，
 *   舊算法 回報 + 心跳後經過 會超過 1500，畫面一直在更新卻約 2/3 的時間顯示 stale）。
 *   心跳正常時 age 就是 sender 回報的距上次放行時間；sender 停止放行時，回報值每次心跳都變大，約 2 秒內進入；
 *   心跳停止時，最後一次回報加上超過 1 秒的部分，約 2 秒內進入（回報 500 → 2.0 秒）；5 秒心跳逾時照舊結束。
 * 進入：age > 1500 ms 立即進入。
 * 離開：最近一次心跳回報 ≤ 1000 ms（且推算的 age 仍 ≤ 1500）而且 stale 已持續 ≥ 2000 ms。
 * 第二段說明：age > 5000 ms 時顯示，同一段 stale 期間不收起。
 * 朗讀：進入時朗讀，每 30 秒最多一次；恢復時只有這段 stale 曾顯示第二段說明才朗讀。
 */
export const STALE_RULES = {
  enterAfterMs: 1500,
  /** 心跳預期間隔（= CONFIG.heartbeatIntervalMs，stale.test.ts 會檢查兩者一致）；在這之內收到下一次心跳不算延遲 */
  heartbeatGraceMs: 1000,
  leaveAtOrBelowMs: 1000,
  minStaleMs: 2000,
  detailAfterMs: 5000,
  announceEveryMs: 30_000,
};

export type StaleView = {
  stale: boolean;
  /** 推算的距上次放行毫秒數（無法得知時為 Infinity） */
  ageMs: number;
  showDetail: boolean;
  /** 這次更新需要朗讀的內容 */
  announce: 'enter' | 'recovered' | null;
};

export class StaleTracker {
  private reported = -1;
  private beatAt: number | null = null;
  private stale = false;
  private staleSince = 0;
  private detail = false;
  private lastAnnounce = Number.NEGATIVE_INFINITY;

  beat(nowMs: number, lastReleaseAgeMs: number): void {
    this.reported = lastReleaseAgeMs;
    this.beatAt = nowMs;
  }

  age(nowMs: number): number {
    if (this.beatAt === null || this.reported < 0) return Number.POSITIVE_INFINITY;
    return this.reported + Math.max(0, nowMs - this.beatAt - STALE_RULES.heartbeatGraceMs);
  }

  update(nowMs: number): StaleView {
    const age = this.age(nowMs);
    let announce: StaleView['announce'] = null;
    if (!this.stale) {
      if (age > STALE_RULES.enterAfterMs) {
        this.stale = true;
        this.staleSince = nowMs;
        this.detail = false;
        if (nowMs - this.lastAnnounce >= STALE_RULES.announceEveryMs) {
          announce = 'enter';
          this.lastAnnounce = nowMs;
        }
      }
    } else if (
      this.reported >= 0 &&
      this.reported <= STALE_RULES.leaveAtOrBelowMs &&
      age <= STALE_RULES.enterAfterMs &&
      nowMs - this.staleSince >= STALE_RULES.minStaleMs
    ) {
      this.stale = false;
      if (this.detail) announce = 'recovered';
      this.detail = false;
    }
    if (this.stale && age > STALE_RULES.detailAfterMs) this.detail = true;
    return { stale: this.stale, ageMs: age, showDetail: this.stale && this.detail, announce };
  }
}
