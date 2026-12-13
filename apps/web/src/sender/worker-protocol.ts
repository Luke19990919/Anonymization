import type { RejectReason } from '@anon/privacy-core';

export type ToWorker =
  | { type: 'init'; langs: string }
  /** bitmap 已縮放成分析影格（ADR-004）；輸出影格 = 分析影格 */
  | { type: 'frame'; frameId: string; bitmap: ImageBitmap; dpiScale: number }
  | { type: 'selftest'; dpiScale: number };

/** 回傳內容只含計數與狀態碼，不含 OCR 文字。 */
export type FromWorker =
  | { type: 'ready' }
  | { type: 'init-error'; code: string }
  | { type: 'sanitized'; frameId: string; bitmap: ImageBitmap; width: number; height: number; analysisMs: number }
  | { type: 'rejected'; frameId: string; reason: RejectReason; fatal: boolean }
  | { type: 'selftest-result'; ok: boolean; code: string; ms: number };
