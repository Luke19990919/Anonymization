/**
 * 語意模型層的理由代碼（第八輪，前端提出，2026-12-16）。
 *
 * 只用在前端組出的 Candidate，不會由 explain() 輸出，所以不放在 policy/reasons.ts：
 * 不影響規則指紋，也不在 reasonVocab 的必要清單裡（模型輸入不會有這兩個代碼）。
 * 遙測只記錄代碼，不記錄文字內容（同 REASON_CODES）。
 */
export const SEMANTIC_REASONS = {
  /** 模型判定遮蔽（prob ≥ manifest.threshold）。模型不輸出類別，Candidate.category 用 'unknown_sensitive'。 */
  SEMANTIC_MODEL_MASK: 'SEMANTIC_MODEL_MASK',
  /**
   * 模型在這一幀沒有可用結果（單幀逾時、輸出異常、理由不在 vocab），依 ADR-015 草稿 fail-closed 遮蔽。
   * 以 UNKNOWN_ 開頭：isUnresolved() 會把它計為「已預設遮蔽、語意未確定」，進誤遮統計。
   */
  UNKNOWN_SEMANTIC_FAILCLOSED: 'UNKNOWN_SEMANTIC_FAILCLOSED',
} as const;

export type SemanticReason = (typeof SEMANTIC_REASONS)[keyof typeof SEMANTIC_REASONS];
