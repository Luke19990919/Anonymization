// 與 services/signaling/src/protocol.ts 相同的信令訊息（contracts.md §3 + heartbeat，ADR-002 §7）
export type Role = 'sender' | 'viewer';
export type TerminateReason = 'privacy_failure' | 'user_stop' | 'performance_insufficient';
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
  | { type: 'heartbeat'; seq: number; lastReleaseAgeMs: number }
  | { type: 'peer-left' };

/** 信令伺服器在角色已被占用時使用的關閉碼。 */
export const CLOSE_ROLE_TAKEN = 4409;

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
        ? { type: 'heartbeat', seq: o.seq as number, lastReleaseAgeMs: o.lastReleaseAgeMs }
        : null;
    case 'peer-left':
      return { type: 'peer-left' };
    default:
      return null;
  }
}
