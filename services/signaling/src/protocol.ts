// 信令協定驗證（contracts.md §3）。純函式，不依賴 Workers runtime，方便 vitest 測試。
// 原則：只轉送白名單訊息；重新序列化成只含已知欄位的物件，丟掉其他欄位；永不記錄 SDP。

export type Role = 'sender' | 'viewer';
export type TerminateReason = 'privacy_failure' | 'user_stop' | 'performance_insufficient';

export type JoinMsg = { type: 'join'; role: Role };
export type OfferMsg = { type: 'offer'; sdp: string };
export type AnswerMsg = { type: 'answer'; sdp: string };
export type IceMsg = { type: 'ice'; candidate: IceCandidate | null };
export type TerminateMsg = { type: 'terminate'; reason: TerminateReason };
export type PeerLeftMsg = { type: 'peer-left' };
/** 心跳（ADR-002 §7：控制訊息一律走信令）。lastReleaseAgeMs = 送出端距上次放行影格的毫秒數，-1 表示尚未放行。 */
export type HeartbeatMsg = { type: 'heartbeat'; seq: number; lastReleaseAgeMs: number };

export type ClientMsg = JoinMsg | OfferMsg | AnswerMsg | IceMsg | TerminateMsg | HeartbeatMsg;
export type SignalMsg = ClientMsg | PeerLeftMsg;

export type IceCandidate = {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
};

/** 單則訊息上限（UTF-8 bytes）。SDP 通常 < 10 KiB。 */
export const MAX_MESSAGE_BYTES = 32 * 1024;
export const MAX_SDP_CHARS = 30 * 1024;
export const MAX_CANDIDATE_CHARS = 1024;

/** 角色已被占用時的 WebSocket 關閉碼（瀏覽器拿不到 HTTP 狀態碼，所以改用關閉碼告知）。 */
export const CLOSE_ROLE_TAKEN = 4409;

/** 128-bit 房間 ID：32 個小寫十六進位字元。 */
export const ROOM_ID_RE = /^[0-9a-f]{32}$/;

/** 各角色可送出的訊息型別。peer-left 只由伺服器產生。 */
const ALLOWED_BY_ROLE: Record<Role, ReadonlySet<ClientMsg['type']>> = {
  sender: new Set(['join', 'offer', 'ice', 'terminate', 'heartbeat']),
  viewer: new Set(['join', 'answer', 'ice', 'terminate']),
};

export type ValidationResult =
  | { ok: true; msg: ClientMsg }
  | { ok: false; error: string };

export function isRole(v: unknown): v is Role {
  return v === 'sender' || v === 'viewer';
}

export function isValidRoomId(v: string): boolean {
  return ROOM_ID_RE.test(v);
}

function byteLength(raw: string | ArrayBuffer): number {
  return typeof raw === 'string' ? new TextEncoder().encode(raw).byteLength : raw.byteLength;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function optStringOrNull(v: unknown, max: number): v is string | null | undefined {
  return v === undefined || v === null || (typeof v === 'string' && v.length <= max);
}

function validateCandidate(v: unknown): IceCandidate | null | undefined {
  // null = end-of-candidates
  if (v === null) return null;
  if (!isPlainObject(v)) return undefined;
  const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = v;
  if (typeof candidate !== 'string' || candidate.length > MAX_CANDIDATE_CHARS) return undefined;
  if (!optStringOrNull(sdpMid, 64)) return undefined;
  if (!optStringOrNull(usernameFragment, 256)) return undefined;
  if (
    sdpMLineIndex !== undefined &&
    sdpMLineIndex !== null &&
    !(Number.isInteger(sdpMLineIndex) && (sdpMLineIndex as number) >= 0 && (sdpMLineIndex as number) < 64)
  ) {
    return undefined;
  }
  const out: IceCandidate = { candidate };
  if (sdpMid !== undefined) out.sdpMid = sdpMid as string | null;
  if (sdpMLineIndex !== undefined) out.sdpMLineIndex = sdpMLineIndex as number | null;
  if (usernameFragment !== undefined) out.usernameFragment = usernameFragment as string | null;
  return out;
}

/**
 * 驗證一則由 `role` 端送來的原始 WebSocket 訊息。
 * 成功時回傳「乾淨」的訊息物件（只含協定欄位），可直接 JSON.stringify 轉送。
 * 錯誤訊息只描述原因，不包含訊息內容（避免把 SDP 寫進 log）。
 */
export function validateClientMessage(raw: string | ArrayBuffer, role: Role): ValidationResult {
  if (typeof raw !== 'string') return { ok: false, error: 'binary_not_allowed' };
  if (byteLength(raw) > MAX_MESSAGE_BYTES) return { ok: false, error: 'too_large' };

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'invalid_json' };
  }
  if (!isPlainObject(data)) return { ok: false, error: 'not_object' };

  const type = data.type;
  if (typeof type !== 'string') return { ok: false, error: 'missing_type' };
  if (!(ALLOWED_BY_ROLE[role] as ReadonlySet<string>).has(type)) {
    return { ok: false, error: 'type_not_allowed' };
  }

  switch (type) {
    case 'join': {
      if (data.role !== role) return { ok: false, error: 'role_mismatch' };
      return { ok: true, msg: { type: 'join', role } };
    }
    case 'offer':
    case 'answer': {
      const sdp = data.sdp;
      if (typeof sdp !== 'string' || sdp.length === 0 || sdp.length > MAX_SDP_CHARS) {
        return { ok: false, error: 'invalid_sdp' };
      }
      return { ok: true, msg: { type, sdp } };
    }
    case 'ice': {
      const candidate = validateCandidate(data.candidate);
      if (candidate === undefined) return { ok: false, error: 'invalid_candidate' };
      return { ok: true, msg: { type: 'ice', candidate } };
    }
    case 'terminate': {
      const reason = data.reason;
      if (reason !== 'privacy_failure' && reason !== 'user_stop' && reason !== 'performance_insufficient') {
        return { ok: false, error: 'invalid_reason' };
      }
      // 只有 sender 能宣告 privacy_failure 與 performance_insufficient（隱私管線在 sender 端；contracts v0.9）
      if ((reason === 'privacy_failure' || reason === 'performance_insufficient') && role !== 'sender') {
        return { ok: false, error: 'reason_not_allowed' };
      }
      return { ok: true, msg: { type: 'terminate', reason } };
    }
    case 'heartbeat': {
      const { seq, lastReleaseAgeMs } = data;
      if (!Number.isSafeInteger(seq) || (seq as number) < 0) return { ok: false, error: 'invalid_heartbeat' };
      if (
        typeof lastReleaseAgeMs !== 'number' ||
        !Number.isFinite(lastReleaseAgeMs) ||
        lastReleaseAgeMs < -1 ||
        lastReleaseAgeMs > 86_400_000
      ) {
        return { ok: false, error: 'invalid_heartbeat' };
      }
      return { ok: true, msg: { type: 'heartbeat', seq: seq as number, lastReleaseAgeMs: Math.round(lastReleaseAgeMs) } };
    }
    default:
      return { ok: false, error: 'type_not_allowed' };
  }
}

/** 簡單固定視窗速率限制。 */
export class RateLimiter {
  private windowStart = 0;
  private count = 0;
  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}
  allow(now: number): boolean {
    if (now - this.windowStart >= this.windowMs) {
      this.windowStart = now;
      this.count = 0;
    }
    this.count += 1;
    return this.count <= this.limit;
  }
}

/** 比對 Origin 是否在允許清單；清單為空時不檢查。 */
export function isOriginAllowed(origin: string | null, allowedCsv: string | undefined): boolean {
  const allowed = (allowedCsv ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowed.length === 0) return true;
  return origin !== null && allowed.includes(origin);
}
