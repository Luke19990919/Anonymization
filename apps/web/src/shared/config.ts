import { DEFAULT_CONSECUTIVE_REJECT_THRESHOLD, DEFAULT_DEADLINE_MS } from '@anon/privacy-core';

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
  /** 自檢：1080p 約 400 字合成畫面的整頁處理 p95 必須小於此值（ADR-005 §5）。 */
  selftestP95MaxMs: 1000,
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
