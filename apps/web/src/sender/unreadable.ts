/**
 * 架構 §1「不確定時預設遮蔽」（PM，ADR-013 E2E 外露後補上）：
 * det 偵測到文字、但 rec 讀不出來（空字串）或信心 < REC_MIN_CONFIDENCE 的框，
 * 不能被當成「沒有敏感內容」放行 → 以 unknown_sensitive 遮整個 det 框（無 span）。
 * 理由碼以 UNKNOWN_ 開頭，依 privacy-core 慣例（isUnresolved）計為「已預設遮蔽、語意未確定」，進誤遮統計。
 */
import { REASON_CODES, type Candidate, type TextBox } from '@anon/privacy-core';

export const REC_MIN_CONFIDENCE = 0.6;
/** 理由碼由 privacy-core 定義（REASON_CODES.UNKNOWN_REC_UNREADABLE），isUnresolved() 視為預設遮蔽 */
export const REC_UNREADABLE = REASON_CODES.UNKNOWN_REC_UNREADABLE;

export function isUnreadable(b: Pick<TextBox, 'text' | 'confidence'>): boolean {
  return b.text.trim() === '' || !(b.confidence >= REC_MIN_CONFIDENCE);
}

/** 對讀不出來的框補上整框遮蔽候選（已被 classify 判為候選的框也補，planMasks 會合併）。 */
export function unreadableCandidates(boxes: readonly TextBox[]): Candidate[] {
  return boxes.filter(isUnreadable).map((b) => ({ boxId: b.id, category: 'unknown_sensitive', reason: REC_UNREADABLE, confidence: 1 }));
}
