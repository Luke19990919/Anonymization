/**
 * ADR-013 §7：執行期最低字高。PP-OCRv5 的中位片段框高 < 17 px（行數 ≥ 8 才計算），
 * 連續 2 次整頁分析低於基準就終止。只是補強，不能單獨作為支援判定。
 */
export const PPOCR_MIN_MEDIAN_BOX_PX = 17;
export const SMALL_TEXT_CONSECUTIVE = 2;

export class SmallTextGuard {
  private streak = 0;
  constructor(
    private readonly minPx = PPOCR_MIN_MEDIAN_BOX_PX,
    private readonly consecutive = SMALL_TEXT_CONSECUTIVE,
  ) {}

  /** medianPx：本次整頁分析的中位框高；undefined = 不是整頁分析（不影響連續計數）；null = 行數不足 8（重置）。回傳 true 表示要終止。 */
  observe(medianPx: number | null | undefined): boolean {
    if (medianPx === undefined) return false;
    if (medianPx === null || medianPx >= this.minPx) {
      this.streak = 0;
      return false;
    }
    this.streak += 1;
    return this.streak >= this.consecutive;
  }
}
