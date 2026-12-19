/**
 * 放行狀態（ADR-003 §5、ui-spec S5）：以 capture→release 延遲的滑動視窗 p95 判斷。
 *  normal ≤ 1300ms；slow > 1300ms；critical > 1500ms 或連續拒絕 ≥ 10 幀。
 *  （2026-12-19 起，原本 1000／1300；ADR-005 補充 D：slow = 自檢門檻 selftestP95MaxMs，critical = 幀期限 frameDeadlineMs。
 *  只影響受測者畫面上的顯示，不影響放行。通過自檢的電腦不會一開始就顯示黃色或紅色。）
 *  惡化立即切換；好轉要連續 3 秒符合較佳條件才切換（避免閃爍）。
 */
export type ReleaseStatus = 'normal' | 'slow' | 'critical';

export type ReleaseStatusConfig = {
  windowMs: number;
  slowP95Ms: number;
  criticalP95Ms: number;
  criticalConsecutiveRejects: number;
  recoverHoldMs: number;
};

export const DEFAULT_RELEASE_STATUS: ReleaseStatusConfig = {
  windowMs: 10_000,
  slowP95Ms: 1300,
  criticalP95Ms: 1500,
  criticalConsecutiveRejects: 10,
  recoverHoldMs: 3000,
};

const RANK: Record<ReleaseStatus, number> = { normal: 0, slow: 1, critical: 2 };

export function p95(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(0.95 * s.length) - 1)]!;
}

export class ReleaseStatusTracker {
  private samples: Array<{ at: number; ms: number }> = [];
  private consecutiveRejects = 0;
  private current: ReleaseStatus = 'normal';
  private betterSince: number | null = null;

  constructor(private readonly cfg: ReleaseStatusConfig = DEFAULT_RELEASE_STATUS) {}

  /** 放行一幀：latencyMs = capture→release。 */
  released(now: number, latencyMs: number): void {
    this.consecutiveRejects = 0;
    this.samples.push({ at: now, ms: latencyMs });
  }

  /** 拒絕一幀：elapsedMs = capture→拒絕（逾期影格也算進延遲分布）。 */
  rejected(now: number, elapsedMs: number): void {
    this.consecutiveRejects += 1;
    this.samples.push({ at: now, ms: elapsedMs });
  }

  p95(now: number): number | null {
    this.samples = this.samples.filter((s) => now - s.at <= this.cfg.windowMs);
    return p95(this.samples.map((s) => s.ms));
  }

  /** 依目前資料計算的原始狀態（無遲滯）。 */
  raw(now: number): ReleaseStatus {
    const v = this.p95(now);
    if (this.consecutiveRejects >= this.cfg.criticalConsecutiveRejects) return 'critical';
    if (v === null) return 'normal';
    if (v > this.cfg.criticalP95Ms) return 'critical';
    if (v > this.cfg.slowP95Ms) return 'slow';
    return 'normal';
  }

  /** 加上遲滯後的狀態。定時呼叫。 */
  status(now: number): ReleaseStatus {
    const r = this.raw(now);
    if (RANK[r] > RANK[this.current]) {
      this.current = r;
      this.betterSince = null;
    } else if (RANK[r] < RANK[this.current]) {
      if (this.betterSince === null) this.betterSince = now;
      if (now - this.betterSince >= this.cfg.recoverHoldMs) {
        this.current = r;
        this.betterSince = null;
      }
    } else {
      this.betterSince = null;
    }
    return this.current;
  }
}
