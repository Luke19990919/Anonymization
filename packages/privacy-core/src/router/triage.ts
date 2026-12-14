/**
 * risk-router：每幀 L0 輕量檢查結果 → 分流決策（architecture-v0.2 §4.1）。
 *
 * 輸出：
 *   CACHE_VALID：L1，與上次完整分析的影格逐 tile 完整像素一致，且版本、時效、事件連續性都成立。
 *   SAFE       ：L2 安全快路，所有條件同時成立，以空遮罩放行（仍經 sanitizer 與 release gate）。
 *   RISK       ：出現正向風險訊號（輸入框、通知、場景切換、版本變動、新文字／數字／個資候選）。
 *   UNKNOWN    ：證據缺失、檢查失敗、不完整、未校準或低信心。
 * RISK 與 UNKNOWN 都走 FULL_ANALYSIS（見 gate/routeTriage）。
 *
 * 判斷順序：
 *   A. 每幀必做（健康、事件、文字檢查狀態）→ 有 RISK 或 UNKNOWN 理由就不可能進快取或快路。
 *   B. 快取前提（版本、時效、時鐘、事件連續性）。
 *   L1：A、B 沒有任何理由，且 tile 覆蓋完整、全部 IDENTICAL → CACHE_VALID。
 *   L2：否則評估快路條件；任何條件不成立都產生 RISK／UNKNOWN 理由。
 *   最終：有 RISK 理由 → RISK；否則有 UNKNOWN 理由 → UNKNOWN；否則 SAFE。
 *
 * 刻意不接受的輸入：系統負載。GPU 忙碌不能讓影格轉 SAFE（§11.3a）。
 * L2 的分類門檻必須由校準提供（safeThreshold），沒有就不可能 SAFE（§4.2：不得先填任意 0.9）。
 */

export type Signal = 'ABSENT' | 'PRESENT' | 'UNAVAILABLE';
export type TileStatus = 'IDENTICAL' | 'CHANGED' | 'UNVERIFIED';
export type TriageRoute = 'CACHE_VALID' | 'SAFE' | 'RISK' | 'UNKNOWN';

export const VERSION_FIELDS = ['source', 'geometry', 'dpiScale', 'window', 'crop', 'policy', 'model', 'permission'] as const;
export type VersionField = (typeof VERSION_FIELDS)[number];

export type VersionVector = {
  source: string;
  geometry: number;
  dpiScale: number;
  window: string;
  crop: string;
  policy: string;
  model: string;
  permission: string;
};

export type TextCandidateKind = 'text' | 'digit' | 'amount' | 'pii_suspect';

export type TextCandidateSummary = {
  kind: TextCandidateKind;
  /** 文字偵測是否已解析出可靠邊界與內容。 */
  resolved: boolean;
  /** 是否與先前「已驗證為非敏感」的內容逐像素一致（同版本下）。 */
  verifiedNonSensitiveIdentical: boolean;
};

export type TriageInput = {
  nowMs: number;
  versions: VersionVector;
  health: { coordinatesValid: boolean; timingValid: boolean; pipelineHealthy: boolean };
  events: { inputField: Signal; notification: Signal; sceneChange: Signal };
  /**
   * 相對於快取影格的逐 tile 比對結果（列優先）。IDENTICAL 只能來自逐 tile 完整像素比對（見 compareTiles）；
   * 硬體 dirty region 或有損縮圖只能產生 CHANGED／UNVERIFIED。
   */
  tiles: { expectedCount: number; status: TileStatus[] };
  text: { status: 'COMPLETE' | 'INCOMPLETE' | 'FAILED'; nativeResolution: boolean; candidates: TextCandidateSummary[] };
  page: {
    status: 'OK' | 'FAILED';
    safeScore: number;
    /** 校準後的安全門檻；null 表示尚未校準 → 不可能 SAFE。 */
    safeThreshold: number | null;
    acceptedScenario: boolean;
    outOfDistribution: boolean;
    checksConsistent: boolean;
  };
  /** 上次完成完整分析的快取；第一幀為 null。 */
  cache: null | { versions: VersionVector; analyzedAtMs: number; maxAgeMs: number; eventsContinuous: boolean };
};

/** 理由碼。陣列順序即輸出排序順序（跨語言一致）。 */
export const TRIAGE_REASONS = [
  // UNKNOWN（證據缺失／失敗）
  'COORDINATES_INVALID',
  'TIMING_INVALID',
  'PIPELINE_UNHEALTHY',
  'CLOCK_ANOMALY',
  'INPUT_FIELD_CHECK_UNAVAILABLE',
  'NOTIFICATION_CHECK_UNAVAILABLE',
  'SCENE_CHECK_UNAVAILABLE',
  'TEXT_CHECK_INCOMPLETE',
  'TEXT_CHECK_FAILED',
  'TEXT_CHECK_NOT_NATIVE',
  'CACHE_EXPIRED',
  'EVENTS_DISCONTINUOUS',
  'SCENARIO_NOT_ACCEPTED',
  'OUT_OF_DISTRIBUTION',
  'PAGE_CLASSIFIER_FAILED',
  'CLASSIFIER_UNCALIBRATED',
  'CLASSIFIER_LOW_CONFIDENCE',
  'CHECK_CONFLICT',
  // RISK（正向風險訊號）
  'INPUT_FIELD_PRESENT',
  'NOTIFICATION_PRESENT',
  'SCENE_CHANGED',
  'VERSION_CHANGED',
  'UNRESOLVED_TEXT',
  'PII_SUSPECT',
  'UNVERIFIED_AMOUNT',
  'NEW_DIGITS',
  'NEW_TEXT',
  // 資訊（不影響路由）
  'NO_CACHE',
  'TILES_CHANGED',
  'TILES_UNVERIFIED',
  'TILE_COVERAGE_INCOMPLETE',
  // 正向結論
  'CACHE_PIXEL_IDENTICAL',
  'SAFE_ALL_CHECKS_PASSED',
] as const;
export type TriageReason = (typeof TRIAGE_REASONS)[number];

const UNKNOWN_REASONS: ReadonlySet<TriageReason> = new Set(TRIAGE_REASONS.slice(0, TRIAGE_REASONS.indexOf('INPUT_FIELD_PRESENT')));
const RISK_REASONS: ReadonlySet<TriageReason> = new Set(
  TRIAGE_REASONS.slice(TRIAGE_REASONS.indexOf('INPUT_FIELD_PRESENT'), TRIAGE_REASONS.indexOf('NO_CACHE')),
);

export function reasonKind(r: TriageReason): 'UNKNOWN' | 'RISK' | 'INFO' | 'POSITIVE' {
  if (UNKNOWN_REASONS.has(r)) return 'UNKNOWN';
  if (RISK_REASONS.has(r)) return 'RISK';
  if (r === 'CACHE_PIXEL_IDENTICAL' || r === 'SAFE_ALL_CHECKS_PASSED') return 'POSITIVE';
  return 'INFO';
}

export type TriageResult = {
  route: TriageRoute;
  reasons: TriageReason[];
  /** 不能沿用上次結果的 tile：'ALL' 或列優先索引（已排序）。 */
  reprocessTiles: 'ALL' | number[];
  /** 與快取不同的版本欄位（VERSION_FIELDS 順序）。 */
  versionChanges: VersionField[];
};

function signalReasons(
  s: Signal,
  present: TriageReason,
  unavailable: TriageReason,
  out: Set<TriageReason>,
): void {
  if (s === 'PRESENT') out.add(present);
  else if (s !== 'ABSENT') out.add(unavailable); // UNAVAILABLE 或任何非預期值都視為未知
}

function sortReasons(s: Set<TriageReason>): TriageReason[] {
  return TRIAGE_REASONS.filter((r) => s.has(r));
}

export function triage(input: TriageInput): TriageResult {
  const reasons = new Set<TriageReason>();

  // ── A. 每幀必做 ──
  if (input.health.coordinatesValid !== true) reasons.add('COORDINATES_INVALID');
  if (input.health.timingValid !== true || !Number.isFinite(input.nowMs)) reasons.add('TIMING_INVALID');
  if (input.health.pipelineHealthy !== true) reasons.add('PIPELINE_UNHEALTHY');
  signalReasons(input.events.inputField, 'INPUT_FIELD_PRESENT', 'INPUT_FIELD_CHECK_UNAVAILABLE', reasons);
  signalReasons(input.events.notification, 'NOTIFICATION_PRESENT', 'NOTIFICATION_CHECK_UNAVAILABLE', reasons);
  signalReasons(input.events.sceneChange, 'SCENE_CHANGED', 'SCENE_CHECK_UNAVAILABLE', reasons);
  if (input.text.status === 'INCOMPLETE') reasons.add('TEXT_CHECK_INCOMPLETE');
  else if (input.text.status !== 'COMPLETE') reasons.add('TEXT_CHECK_FAILED');
  if (input.text.nativeResolution !== true) reasons.add('TEXT_CHECK_NOT_NATIVE');

  // ── B. 快取前提 ──
  const versionChanges: VersionField[] = [];
  const cache = input.cache;
  if (cache) {
    // 嚴格相等：NaN 永遠視為變動（保守），-0 與 0 視為相同（與 Rust f64 == 一致）。
    for (const f of VERSION_FIELDS) if (cache.versions[f] !== input.versions[f]) versionChanges.push(f);
    if (versionChanges.length > 0) reasons.add('VERSION_CHANGED');
    const age = input.nowMs - cache.analyzedAtMs;
    if (age < 0) reasons.add('CLOCK_ANOMALY');
    else if (!(Number.isFinite(cache.maxAgeMs) && cache.maxAgeMs > 0 && age <= cache.maxAgeMs)) reasons.add('CACHE_EXPIRED');
    if (cache.eventsContinuous !== true) reasons.add('EVENTS_DISCONTINUOUS');
  }

  // ── tile 覆蓋 ──
  const st = input.tiles.status;
  const coverageComplete = Number.isInteger(input.tiles.expectedCount) && input.tiles.expectedCount > 0 && st.length === input.tiles.expectedCount;
  const nonIdentical: number[] = [];
  st.forEach((s, i) => {
    if (s !== 'IDENTICAL') nonIdentical.push(i);
  });

  // ── L1 ──
  const blocking = [...reasons].some((r) => reasonKind(r) === 'UNKNOWN' || reasonKind(r) === 'RISK');
  if (cache && !blocking && coverageComplete && nonIdentical.length === 0) {
    return { route: 'CACHE_VALID', reasons: ['CACHE_PIXEL_IDENTICAL'], reprocessTiles: [], versionChanges };
  }

  // ── 資訊理由與重處理範圍 ──
  let reprocessTiles: 'ALL' | number[];
  if (!cache) {
    reasons.add('NO_CACHE');
    reprocessTiles = 'ALL';
  } else {
    if (st.some((s) => s === 'CHANGED')) reasons.add('TILES_CHANGED');
    if (st.some((s) => s !== 'CHANGED' && s !== 'IDENTICAL')) reasons.add('TILES_UNVERIFIED');
    if (!coverageComplete) reasons.add('TILE_COVERAGE_INCOMPLETE');
    // 有任何 A／B 阻擋理由（事件、檢查失敗、版本、時效）時，舊結果不可局部沿用 → 整幀重處理。
    reprocessTiles = blocking || !coverageComplete ? 'ALL' : nonIdentical;
  }

  // ── L2 安全快路條件 ──
  const p = input.page;
  if (p.acceptedScenario !== true) reasons.add('SCENARIO_NOT_ACCEPTED');
  if (p.outOfDistribution !== false) reasons.add('OUT_OF_DISTRIBUTION');
  if (p.status !== 'OK') reasons.add('PAGE_CLASSIFIER_FAILED');
  else if (p.safeThreshold === null || !Number.isFinite(p.safeThreshold)) reasons.add('CLASSIFIER_UNCALIBRATED');
  else if (!Number.isFinite(p.safeScore) || p.safeScore < p.safeThreshold) reasons.add('CLASSIFIER_LOW_CONFIDENCE');
  if (p.checksConsistent !== true) reasons.add('CHECK_CONFLICT');

  // 快取不可用時，「與先前已驗證內容逐像素一致」的證據也失效。
  const priorVerificationUsable = !!cache && !reasons.has('VERSION_CHANGED') && !reasons.has('CACHE_EXPIRED') && !reasons.has('CLOCK_ANOMALY') && !reasons.has('EVENTS_DISCONTINUOUS');
  for (const c of input.text.candidates) {
    if (c.kind === 'pii_suspect') {
      reasons.add('PII_SUSPECT');
      continue;
    }
    if (c.resolved !== true) {
      reasons.add('UNRESOLVED_TEXT');
      continue;
    }
    if (c.verifiedNonSensitiveIdentical === true && priorVerificationUsable) continue;
    if (c.kind === 'amount') reasons.add('UNVERIFIED_AMOUNT');
    else if (c.kind === 'digit') reasons.add('NEW_DIGITS');
    else if (c.kind === 'text') reasons.add('NEW_TEXT');
    else reasons.add('PII_SUSPECT'); // 未知種類：保守視為疑似個資
  }

  const sorted = sortReasons(reasons);
  const route: TriageRoute = sorted.some((r) => reasonKind(r) === 'RISK')
    ? 'RISK'
    : sorted.some((r) => reasonKind(r) === 'UNKNOWN')
      ? 'UNKNOWN'
      : 'SAFE';
  return {
    route,
    reasons: route === 'SAFE' ? [...sorted, 'SAFE_ALL_CHECKS_PASSED'] : sorted,
    reprocessTiles,
    versionChanges,
  };
}
