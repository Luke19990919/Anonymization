// 主持人先建立的工作階段（host-session-contract v2 §2.2–§2.5）：常數、storage 的形狀、請求 body 驗證、雜湊比對。
// 純函式（只用 Web Crypto），不依賴 Workers runtime，方便 vitest 測試。不記錄任何值（§2.8）。
import type { MeteredCred } from './turn';

/** 工作階段狀態（§2.3）。 */
export type SessionState = 'created' | 'checked' | 'joined' | 'sharing' | 'used';

/**
 * DO storage 裡唯一的一筆（key {@link SESSION_KEY}）。只有 ID 的雜湊、產品類型、指紋、時間和 TURN 憑證的 username，
 * 沒有任何個資、畫面內容、IP 或使用者識別（§2.3）。整筆讀、整筆寫，所以每次轉移都是原子的。
 */
export type SessionRecord = {
  state: SessionState;
  domain: string;
  fingerprint?: string;
  /** sha256(hostKey)，64 hex */
  hostKeyHash: string;
  /** sha256(resumeSecret)，64 hex；sender 第一次 join 時寫入 */
  resumeHash?: string;
  /** epoch 毫秒。created 時是建立後 2 小時；進入 sharing 時重設為 3 小時（硬上限） */
  expiresAt: number;
  /** used 之後刪除的時間 */
  deleteAt?: number;
  /** sharing 時 sender 斷線：到這個時間還沒用 resumeSecret 重連 → used */
  graceAt?: number;
  /** 已發給 sender 的 TURN 憑證數（上限 {@link SENDER_TURN_CAP}，§2.5 B6、PM 12-17） */
  senderTurnCount: number;
  /** 已發給 viewer 的 TURN 憑證數（上限 {@link VIEWER_TURN_CAP}） */
  viewerTurnCount: number;
  /** 發出去、還沒撤銷的 TURN 憑證（username 和到期時間，工作階段結束時撤銷，ADR-002 補充 A）。不記錄、不回傳 */
  turnCreds: TurnCred[];
  /**
   * Metered 模式（ADR-002 補充 B）：這個工作階段共用的一張憑證（兩端都用它）。它的 username 同時也在 turnCreds（p: 'm'），結束時撤銷。
   * apiKey 只用來向 Metered 取 iceServers，不回傳、不記錄。
   */
  metered?: MeteredCred;
  /** 正在向 Metered 建立憑證（epoch ms）：其他請求看到這個標記就不重複建立（turn.ts 的 METERED_PENDING_MS 之後失效） */
  meteredPendingAt?: number;
};

/**
 * 一張 TURN 憑證：username，和它自己失效的時間（epoch ms）。p: 'm' = Metered 的憑證（撤銷走 Metered）；沒有 p = Cloudflare
 * （發出時間 + TURN_TTL_SECONDS）。
 */
export type TurnCred = { u: string; exp: number; p?: 'm' };

export const SESSION_KEY = 'session';

/** §6 裁定 3 */
export const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
export const SHARING_TTL_MS = 3 * 60 * 60 * 1000;
export const USED_DELETE_MS = 10 * 60 * 1000;
export const RESUME_GRACE_MS = 30 * 1000;
/** §2.5：連上之後 5 s 內沒有合法的 join 就關閉 */
export const JOIN_TIMEOUT_MS = 5 * 1000;
/** 每個工作階段最多發給 sender 幾張 TURN 憑證（PM 12-17）；超過回 429 */
export const SENDER_TURN_CAP = 10;
/**
 * viewer 的上限（核心提案，PM 12-17 核准）：v1 的主持人不重連（重新整理就結束），正常只要 1–2 張；
 * 上限只是讓 storage 和結束時的撤銷次數有界。超過回 429。
 */
export const VIEWER_TURN_CAP = 20;
/** 撤銷失敗時保留的 username 上限（同上，有界） */
export const MAX_TURN_USERNAMES = SENDER_TURN_CAP + VIEWER_TURN_CAP;

/** 關閉碼（§2.3、§2.5、§6 裁定 7）。 */
export const CLOSE_REPLACED = 4000;
export const CLOSE_BAD_HOST_KEY = 4403;
export const CLOSE_NOT_FOUND = 4404;
export const CLOSE_JOIN_TAKEN = 4409;
export const CLOSE_USED = 4410;
export const CLOSE_TIME_LIMIT = 4411;
export const CLOSE_NOT_CHECKED = 4412;

export const HEX32_RE = /^[0-9a-f]{32}$/;
export const HEX64_RE = /^[0-9a-f]{64}$/;

/** body 上限（bytes）。最長的是 checked：{"hostKey":32 hex,"fingerprint":64 hex} ≈ 130 bytes。 */
export const MAX_SESSION_BODY_BYTES = 512;

const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/** 128-bit 隨機值，32 個小寫 hex（sessionId、hostKey）。 */
export function randomHex128(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return hex(b);
}

export async function sha256Hex(s: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
}

/**
 * 兩個 64 hex 雜湊的等長比較（§2.5 B8）。Workers 有 crypto.subtle.timingSafeEqual；沒有時（vitest 的 Node）用逐位元 OR，
 * 一樣不會依內容提早結束。長度或格式不對 → false。
 */
export function hashEquals(a: string | undefined, b: string | undefined): boolean {
  if (a === undefined || b === undefined || !HEX64_RE.test(a) || !HEX64_RE.test(b)) return false;
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  const tse = (crypto.subtle as unknown as { timingSafeEqual?: (p: ArrayBufferView, q: ArrayBufferView) => boolean }).timingSafeEqual;
  if (typeof tse === 'function') return tse.call(crypto.subtle, x, y);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= (x[i] as number) ^ (y[i] as number);
  return d === 0;
}

/** 讀 JSON 物件 body；太大、不是 JSON、不是物件 → null。 */
export async function readJsonObject(req: Request, maxBytes = MAX_SESSION_BODY_BYTES): Promise<Record<string, unknown> | null> {
  let text: string;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (new TextEncoder().encode(text).byteLength > maxBytes) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** POST /session/:id/checked 的 body：{ hostKey: 32 hex, fingerprint: 64 hex }；不合 → null（400）。 */
export function parseCheckedBody(b: Record<string, unknown> | null): { hostKey: string; fingerprint: string } | null {
  if (!b) return null;
  const { hostKey, fingerprint } = b;
  if (typeof hostKey !== 'string' || !HEX32_RE.test(hostKey)) return null;
  if (typeof fingerprint !== 'string' || !HEX64_RE.test(fingerprint)) return null;
  return { hostKey, fingerprint };
}

/** POST /turn-credentials 的 body（§2.5 B6）。 */
export type TurnRequest = { sessionId: string; role: 'sender' | 'viewer'; hostKey?: string; resumeSecret?: string };

/**
 * 格式錯 → null（400）。viewer 沒帶 hostKey 不是格式錯，交給 DO 回 403（和 hostKey 錯誤同一個 body）。
 * 有帶的欄位一定要格式正確；不認得的欄位 → 400。
 */
export function parseTurnBody(b: Record<string, unknown> | null): TurnRequest | null {
  if (!b) return null;
  for (const k of Object.keys(b)) if (k !== 'sessionId' && k !== 'role' && k !== 'hostKey' && k !== 'resumeSecret') return null;
  const { sessionId, role, hostKey, resumeSecret } = b;
  if (typeof sessionId !== 'string' || !HEX32_RE.test(sessionId)) return null;
  if (role !== 'sender' && role !== 'viewer') return null;
  if (hostKey !== undefined && (typeof hostKey !== 'string' || !HEX32_RE.test(hostKey))) return null;
  if (resumeSecret !== undefined && (typeof resumeSecret !== 'string' || !HEX32_RE.test(resumeSecret))) return null;
  const out: TurnRequest = { sessionId, role };
  if (hostKey !== undefined) out.hostKey = hostKey;
  if (resumeSecret !== undefined) out.resumeSecret = resumeSecret;
  return out;
}

/** 最近的到期點（§2.3 A2）：used → min(expiresAt, deleteAt)；sharing 且 sender 斷線 → min(expiresAt, graceAt)；其他 → expiresAt。 */
export function nextAlarmAt(s: SessionRecord): number {
  let t = s.expiresAt;
  if (s.state === 'used' && s.deleteAt !== undefined) t = Math.min(t, s.deleteAt);
  if (s.state === 'sharing' && s.graceAt !== undefined) t = Math.min(t, s.graceAt);
  return t;
}

/** GET /session/:id 的回應（§2.2；前端 12-17：expiresAt 是 epoch 毫秒，所有狀態都帶）。 */
export function publicInfo(s: SessionRecord): { state: SessionState; domain: string; fingerprint?: string; expiresAt: number } {
  return { state: s.state, domain: s.domain, ...(s.fingerprint ? { fingerprint: s.fingerprint } : {}), expiresAt: s.expiresAt };
}
