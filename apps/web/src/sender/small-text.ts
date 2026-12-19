/**
 * ADR-013 §7：執行期最低字高。PP-OCRv5 的中位片段框高 < 17 px（行數 ≥ 8 才計算）。只是補強，不能單獨作為支援判定。
 *
 * 2026-12-18 使用者決定：**暫停，不終止**（Cursor 介面的小字觸發了終止）。狀態機（smalltext-pause-design §1，PM 核准 N = 3）：
 *
 * | 狀態          | 觀測到 small                  | 觀測到 ok                                                     |
 * |---------------|-------------------------------|---------------------------------------------------------------|
 * | LIVE          | → SUSPECT，這一幀不放行        | 留在 LIVE，照常往後走                                          |
 * | SUSPECT       | → PAUSED，不放行，畫一次全遮   | → LIVE，照常往後走                                             |
 * | PAUSED        | 留在 PAUSED，不放行            | → RECOVERING(1)，不放行                                        |
 * | RECOVERING(k) | → PAUSED，不放行               | k + 1 < N → RECOVERING(k + 1)，不放行；= N → LIVE，照常往後走 |
 *
 * small：中位框高 < 17。ok：≥ 17，或行數不足 8（null）。undefined = 不是整頁分析：不改變狀態，只有 LIVE 照常往後走。
 * 隱私不變式 I1：small 的分析結果一律不放行（比以前嚴格：以前第 1 次會放行）。
 * 「照常往後走」= hold (a) → (b) → release gate → verifyMasks，一個閘門都不跳過（pipeline.ts）。
 */
export const PPOCR_MIN_MEDIAN_BOX_PX = 17;
/** 進入暫停：連續 small 的次數（ADR-013 §7 原值；狀態機寫死 LIVE → SUSPECT → PAUSED 兩步） */
export const SMALL_TEXT_CONSECUTIVE = 2;
/** 恢復：PAUSED 之後連續 ok 的次數（PM 12-18：N = 3，和進入的 2 形成遲滯） */
export const SMALL_TEXT_RESUME = 3;

export type SmallTextState = 'live' | 'suspect' | 'paused' | 'recovering';

export type SmallTextStep = {
  /** true：這一幀照常往後走；false：不放行（不算拒絕，和 hold (a) 一樣） */
  pass: boolean;
  /** 這一次觀測讓狀態進入 PAUSED（只在進入的那一刻為 true）：輸出畫布畫一次全遮 */
  enteredPause: boolean;
};

export class SmallTextGuard {
  private st: SmallTextState = 'live';
  private ok = 0;
  constructor(private readonly minPx = PPOCR_MIN_MEDIAN_BOX_PX) {}

  get state(): SmallTextState {
    return this.st;
  }

  /** medianPx：本次整頁分析的中位框高；undefined = 不是整頁分析；null = 行數不足 8（視為 ok）。 */
  observe(medianPx: number | null | undefined): SmallTextStep {
    if (medianPx === undefined) return { pass: this.st === 'live', enteredPause: false };
    const small = medianPx !== null && medianPx < this.minPx;
    switch (this.st) {
      case 'live':
        if (!small) return { pass: true, enteredPause: false };
        this.st = 'suspect';
        return { pass: false, enteredPause: false };
      case 'suspect':
        if (!small) {
          this.st = 'live';
          return { pass: true, enteredPause: false };
        }
        this.st = 'paused';
        this.ok = 0;
        return { pass: false, enteredPause: true };
      case 'paused':
      case 'recovering':
        if (small) {
          this.st = 'paused';
          this.ok = 0;
          return { pass: false, enteredPause: false };
        }
        this.ok += 1;
        if (this.ok >= SMALL_TEXT_RESUME) {
          this.st = 'live';
          this.ok = 0;
          return { pass: true, enteredPause: false };
        }
        this.st = 'recovering';
        return { pass: false, enteredPause: false };
    }
  }
}
