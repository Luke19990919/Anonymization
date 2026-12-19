import { DEFAULT_CONSECUTIVE_REJECT_THRESHOLD, DEFAULT_DEADLINE_MS } from '@anon/privacy-core';

/**
 * 語意模型功能旗標（建置時決定）。用常數而不是只放在 CONFIG 裡：旗標關閉的建置，打包工具會把整個模型路徑移除。
 */
export const SEMANTIC_MODEL_BUILD = import.meta.env.VITE_SEMANTIC_MODEL === '1';

/** 可調參數。門檻依 ADR-003 §5（暫定，待原型校準）。 */
export const CONFIG = {
  /** release gate 期限：擷取後 1500ms 內必須完成並放行，否則 REJECTED。 */
  frameDeadlineMs: DEFAULT_DEADLINE_MS,
  /** 連續拒絕達此數即終止分享（privacy_failure）。 */
  consecutiveRejectThreshold: DEFAULT_CONSECUTIVE_REJECT_THRESHOLD,
  /**
   * 單幀分析硬性逾時：只用來偵測 worker 卡住 → fatal。
   * 「慢」的影格由 release gate 的 deadline 拒絕（不放行），不靠這個值；
   * 密集畫面的整頁 OCR（場景切換）可能需要數秒，設太短會把「慢」誤判成「卡住」（ADR-005 §6）。
   */
  analysisTimeoutMs: 15000,
  /**
   * rec 時間預算（ADR-005 補充 B）：從擷取時間起算，超過就不再送新的 rec 批次；
   * 還沒辨識的 det 框一律以 unknown_sensitive 整框遮蔽，這一幀照常放行（只會多遮）。
   * 留給 classify、planMasks、驗證與放行的餘裕 = frameDeadlineMs − recBudgetMs。
   */
  recBudgetMs: 1100,
  /**
   * 沒跑完的幀的凍結上限 T_hold（PM 12-19：凍結）：距離上一次**完整**放行 < T_hold 時，沒跑完的幀（budget 或 nosplit）不放行，
   * 輸出保留上一張已放行的影像；否則放行帶保守遮罩 (b) 的版本。安全由 (b) 保證，T_hold 只影響可用性（incomplete-failclosed.ts shouldHold）。
   * 1200：QA p2728 第 23–25 頁的 nosplit 幀全部在這個上限內被扣住，最長凍結約 1.06 s，在 viewer 延遲提示（stale.ts enterAfterMs 1500）之前。
   * 換頁（budget）要不要加長（p90 ≤ 3 s → 3000），等 QA 第 30 頁的收斂時間分布定案。
   */
  recHoldMs: 1200,
  /**
   * 語意模型（ADR-013 補充 E）：功能旗標預設關閉。只有建置時設 VITE_SEMANTIC_MODEL=1（並由 fetch-semantic-model.mjs
   * 以鎖檔驗證、放進 public/semantic/）才會開啟；嚴格 E2E 通過、使用者同意之前，測試站不開。
   */
  semanticModel: SEMANTIC_MODEL_BUILD,
  /**
   * 工作階段層級的失敗（模型載入失敗、執行時版本不符）：'block' = 擋下分享（ADR-015 暫定，PM 12-16）；
   * 'failclosed' = 照常分享但每一幀 fail-closed。等使用者確認 ADR-015 後只改這裡。
   * 裝置遺失一律終止（OCR 也無法運作）。
   */
  semanticSessionFailure: 'block' as 'block' | 'failclosed',
  /**
   * 模型必須在擷取後這麼多 ms 內跑完，否則不跑（MODEL_BUDGET）或不等（MODEL_TIMEOUT），該幀 fail-closed。
   * 留給 planMasks、繪製、驗證與放行的餘裕 = frameDeadlineMs − semanticDeadlineMs。數字待 QA 量完 768 框與帳號密集頁後校正。
   */
  semanticDeadlineMs: 1350,
  /**
   * 自檢：1080p 約 400 字合成畫面的整頁處理 p95 必須小於此值（ADR-005 §5）。
   * 2026-12-19 起 1300（原 1000，ADR-005 補充 D）：v1.7c 起處理跟不上是暫停、慢的影格不放行，不再終止；仍要小於 frameDeadlineMs（1500）。
   */
  selftestP95MaxMs: 1300,
  /** 自檢速度不合格（覆蓋通過）時，「再測一次速度」最多幾次（P2，PM 12-16）；之後顯示 .perf.fail.slow。「重新檢查」會歸零。 */
  selftestBusyRetries: 2,
  /** 心跳（走信令 WebSocket，ADR-002 §7）。 */
  heartbeatIntervalMs: 1000,
  heartbeatTimeoutMs: 5000,
  /** 等待管理者加入多久後顯示提示。 */
  viewerJoinHintMs: 60_000,
  /** 不透明遮罩色，與 tokens.css --mask-fill (#3d434c) 一致。 */
  maskColor: [0x3d, 0x43, 0x4c] as const,
};

function defaultSignalingUrl(): string {
  const fromEnv = import.meta.env.VITE_SIGNALING_URL as string | undefined;
  if (fromEnv) return fromEnv.replace(/\/$/, '');
  if (import.meta.env.DEV) return 'ws://localhost:8787';
  // 未設定時假設信令與網頁同源（CSP connect-src 'self'）
  return typeof location !== 'undefined' ? location.origin.replace(/^http/, 'ws') : '';
}

export const SIGNALING_URL = defaultSignalingUrl();

export function signalingHttpUrl(path: string): string {
  return SIGNALING_URL.replace(/^ws/, 'http') + path;
}
