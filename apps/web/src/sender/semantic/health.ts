/**
 * ADR-015（PM 2026-12-16 裁定）：單幀失敗後的恢復與升級。
 *
 * | 事件 | 該幀 | T_escalate 的累計值 F |
 * |---|---|---|
 * | success：模型在時限內成功 | 恢復期還沒滿 N_recover 幀 → B；滿了 → 規則 ∪ 模型 | 歸零 |
 * | failure：逾時、錯誤、NaN／輸出異常、REASON_NOT_IN_VOCAB | B | 這一幀分析完成到下一幀分析完成的間隔加進 F |
 * | neutral：預算不夠而跳過模型 | B | 暫停（不加、不歸零） |
 *
 * - F_now = F +（最新一幀是真正失敗時）(now − t_fail)；下一幀到來時把這一段結算進 F。F_now ≥ 30 s → 升級為工作階段失敗
 *   （SEMANTIC_PERSISTENT_FAILURE），終止分享。這裡只在每幀分析完成時判斷；沒有新影格的情況由 stall guard 處理。
 * - N_recover：一次失敗之後，第 N 次成功才恢復；之前的成功幀照 B。恢復期間再失敗 → 重新計數；neutral 不推進也不重設。
 * - 方案 B 的截斷幀（超過 maxBoxes、視窗內模型有結果）：前端視為 success（視窗內的模型證明可用；超過的框由 plan 照 B 處理）。
 */
export const N_RECOVER = 3;
export const T_ESCALATE_MS = 30_000;

export type HealthEvent = 'success' | 'failure' | 'neutral';
/** normal：用規則 ∪ 模型；b：這一幀 fail-closed（失敗、跳過或恢復期）；escalate：終止分享 */
export type HealthVerdict = 'normal' | 'b' | 'escalate';

export class SemanticHealth {
  private recoverLeft = 0;
  /** 已結算的真正失敗累計時間（ms） */
  private failMs = 0;
  /** 最新一幀是真正失敗時，該幀分析完成的時間 */
  private lastFailAt: number | null = null;

  constructor(
    private readonly nRecover = N_RECOVER,
    private readonly tEscalateMs = T_ESCALATE_MS,
  ) {}

  /** now = 這一幀分析完成的時間 */
  record(ev: HealthEvent, now: number): HealthVerdict {
    if (this.lastFailAt !== null) {
      this.failMs += Math.max(0, now - this.lastFailAt);
      this.lastFailAt = null;
    }
    if (ev === 'success') {
      this.failMs = 0;
      if (this.recoverLeft > 0) this.recoverLeft--;
      return this.recoverLeft > 0 ? 'b' : 'normal';
    }
    if (ev === 'failure') {
      this.recoverLeft = this.nRecover;
      this.lastFailAt = now;
    }
    return this.failMs >= this.tEscalateMs ? 'escalate' : 'b';
  }

  /** 目前的 F_now（量測建置的探針用） */
  failNowMs(now: number): number {
    return this.failMs + (this.lastFailAt === null ? 0 : Math.max(0, now - this.lastFailAt));
  }
}
