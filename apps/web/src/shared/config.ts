import { DEFAULT_CONSECUTIVE_REJECT_THRESHOLD, DEFAULT_DEADLINE_MS } from '@anon/privacy-core';

/** 可調參數。門檻依 ADR-003 §5（暫定，待原型校準）。 */
export const CONFIG = {
  /** release gate 期限：擷取後 1500ms 內必須完成並放行，否則 REJECTED。 */
  frameDeadlineMs: DEFAULT_DEADLINE_MS,
  /** 連續拒絕達此數即終止分享（privacy_failure）。 */
  consecutiveRejectThreshold: DEFAULT_CONSECUTIVE_REJECT_THRESHOLD,
  /** 單幀分析硬性逾時：worker 卡住 → fatal。 */
  analysisTimeoutMs: 5000,
  /** 自檢的合成畫面處理時間上限。 */
  selftestMaxMs: DEFAULT_DEADLINE_MS,
  /** 心跳（走信令 WebSocket，ADR-002 §7）。 */
  heartbeatIntervalMs: 1000,
  heartbeatTimeoutMs: 5000,
  /** 觀看端：超過這段時間沒有新影格才顯示 slow（ui-spec：2 秒）。 */
  viewerSlowAfterMs: 2000,
  /** 等待管理者加入多久後顯示提示。 */
  viewerJoinHintMs: 60_000,
  ocrLangs: 'chi_tra+eng',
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
