// 與 services/signaling/src/protocol.ts 相同的信令訊息（contracts.md §3 + heartbeat，ADR-002 §7）
export type Role = 'sender' | 'viewer';
export type TerminateReason = 'privacy_failure' | 'user_stop' | 'performance_insufficient';
/** 送出端暫停的原因（ADR-013 §7、host-session-contract §2.4）：字太小，暫停分享、什麼都不送，字恢復正常後自動恢復。 */
export type WithholdReason = 'smallText';
export type IceCandidateJson = {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
};
export type SignalMsg =
  | { type: 'join'; role: Role }
  | { type: 'offer'; sdp: string }
  | { type: 'answer'; sdp: string }
  | { type: 'ice'; candidate: IceCandidateJson | null }
  | { type: 'terminate'; reason: TerminateReason }
  | { type: 'heartbeat'; seq: number; lastReleaseAgeMs: number; withheld?: WithholdReason }
  | { type: 'peer-left' };

/** 信令伺服器在角色已被占用時使用的關閉碼。 */
export const CLOSE_ROLE_TAKEN = 4409;

// ── host-session-contract v2 的關閉碼（§2.3、§2.5、§6 裁定 7）──
/** 同角色帶正確憑證的新連線取代了這條連線 */
export const CLOSE_REPLACED = 4000;
/** viewer 的 hostKey 不符 */
export const CLOSE_BAD_HOST_KEY = 4403;
/** 工作階段不存在或已到期（sharing 以外的到期） */
export const CLOSE_NOT_FOUND = 4404;
/** 工作階段已用過，或 sharing 時不是本人重連 */
export const CLOSE_USED = 4410;
/** sharing 到了 expiresAt（3 小時上限） */
export const CLOSE_TIME_LIMIT = 4411;
/** 主持人還沒完成測試前檢查（created） */
export const CLOSE_NOT_CHECKED = 4412;

/**
 * 送出的第一則 join 帶的憑證（契約 §2.5）。DO 轉送給對方時會重新序列化成 `{ type, role }`，憑證永遠不會轉送出去；
 * 收到的 join 也只解析 `{ type, role }`（parseSignalMsg）。
 * - viewer：hostKey（32 hex）
 * - sender：resumeHash = sha256(resumeSecret)（64 hex）；resumeSecret 只在重連時帶（最短路徑不做自動重連，PM 12-17）
 */
export type JoinCreds = { role: 'viewer'; hostKey: string } | { role: 'sender'; resumeHash: string; resumeSecret?: string };

/**
 * 關閉碼的分類。v2 的 DO 要讀到 join 裡的憑證才能決定拒絕，所以拒絕可能在連上之後才到；
 * 呼叫端一律依關閉碼分類，不靠「連上後等一下」的猜測。
 */
export type CloseKind = 'replaced' | 'bad_key' | 'not_found' | 'role_taken' | 'used' | 'time_limit' | 'not_checked' | 'other';
export function closeKind(code: number): CloseKind {
  switch (code) {
    case CLOSE_REPLACED:
      return 'replaced';
    case CLOSE_BAD_HOST_KEY:
      return 'bad_key';
    case CLOSE_NOT_FOUND:
      return 'not_found';
    case CLOSE_ROLE_TAKEN:
      return 'role_taken';
    case CLOSE_USED:
      return 'used';
    case CLOSE_TIME_LIMIT:
      return 'time_limit';
    case CLOSE_NOT_CHECKED:
      return 'not_checked';
    default:
      return 'other';
  }
}

export function candidateJson(c: RTCIceCandidate | null): IceCandidateJson | null {
  return c
    ? { candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex, usernameFragment: c.usernameFragment }
    : null;
}

export function parseSignalMsg(raw: unknown): SignalMsg | null {
  if (typeof raw !== 'string') return null;
  let d: unknown;
  try {
    d = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof d !== 'object' || d === null || Array.isArray(d)) return null;
  const o = d as Record<string, unknown>;
  switch (o.type) {
    case 'join':
      return o.role === 'sender' || o.role === 'viewer' ? { type: 'join', role: o.role } : null;
    case 'offer':
    case 'answer':
      return typeof o.sdp === 'string' ? { type: o.type, sdp: o.sdp } : null;
    case 'ice':
      return o.candidate === null || (typeof o.candidate === 'object' && o.candidate !== null)
        ? { type: 'ice', candidate: o.candidate as IceCandidateJson | null }
        : null;
    case 'terminate':
      return o.reason === 'privacy_failure' || o.reason === 'user_stop' || o.reason === 'performance_insufficient'
        ? { type: 'terminate', reason: o.reason }
        : null;
    case 'heartbeat':
      return Number.isInteger(o.seq) && typeof o.lastReleaseAgeMs === 'number'
        ? { type: 'heartbeat', seq: o.seq as number, lastReleaseAgeMs: o.lastReleaseAgeMs, ...(o.withheld === 'smallText' ? { withheld: 'smallText' as const } : {}) }
        : null;
    case 'peer-left':
      return { type: 'peer-left' };
    default:
      return null;
  }
}
