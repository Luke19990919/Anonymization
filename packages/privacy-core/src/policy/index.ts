// 擁有者：AI 科學家（src/policy/）。
export type { PageContext } from './context.js';
export { classify, explain, inlineValueSpan, type Decision, type BoxRole, type AmountSemantic, type PageAnalysis } from './classify.js';
export { REASON_CODES, KEEP_REASONS, isUnresolved, type ReasonCode, type KeepReason } from './reasons.js';
export { twIdValid, luhnValid } from './text.js';
// 第八輪（核心 2026-12-16）：前端幾何放行 G4 用；不在 classify.ts 的 import 閉包內（不影響規則指紋）
export { isFieldLabel } from './field-label.js';
// 第八輪（PM 2026-12-16）：欄頭讀不出來時的加遮；不在 classify.ts 的 import 閉包內（不影響規則指紋）
export { headerFailClosed, strongValueShape, COL_HEADER_UNREADABLE, type RecState, type HeaderFailClosedOptions, type HeaderFailClosedMask } from './header-failclosed.js';
