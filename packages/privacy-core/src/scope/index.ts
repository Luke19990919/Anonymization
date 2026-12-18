// v1 範圍遮蔽設定（核心，2026-12-17）。不在 classify.ts 的 import 閉包內，不影響規則指紋。
export * from './types.js';
export { regionOf, detectRegions, analyzeRegions, strictNameShape, isButtonText, isPlaceholderText, type RegionAnalysis, type ScopeCandidateKind, type PageAnalysisV1 } from './regions.js';
export { applyScopeV1, outRegionOf, scopeFilterCandidates } from './profile-v1.js';
export { reasonClassV1, CLASSIFIED_REASONS_V1, type ReasonClassV1 } from './reasons-v1.js';
export { CURRENCY_PATTERN } from './currency.js';
// v1.2（使用者 12-17）：自己的錢的標籤、公司聯絡方式（前端的數字片段例外和鄰框路徑用；只看一框的文字）
export { isOwnMoneyLabel } from './money.js';
export { isOrgContactText } from './contact.js';
