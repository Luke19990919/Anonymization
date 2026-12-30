import { SIGNALING_URL, signalingHttpUrl } from './config';
import { parseSignalMsg, type JoinCreds, type SignalMsg } from './protocol';
import { SESSION_ID_RE } from './session-link';

export type SignalingEvents = {
  onMessage: (m: SignalMsg) => void;
  onClose: (code: number) => void;
};

export class SignalingError extends Error {
  constructor(readonly code: 'not_configured' | 'connect_failed') {
    super(code);
  }
}

/**
 * host-session v2（契約 §2.5）：連到 `/room/:sessionId?role=`，連上後立即送出帶憑證的 join（憑證不放 URL）。
 * 連上就 resolve；DO 的拒絕（4403／4404／4409／4410／4412）可能在之後才到，一律經由 `onClose(code)` 交給呼叫端，
 * 用 `closeKind(code)` 分類。只有連線本身失敗（沒有 open）才 reject。
 * 舊流程的 connectSignaling／fetchIceServers（`{ room }`）已隨 B2 步驟 3 刪除（舊流程在同一個部署停用，裁定 1）。
 */
export function connectSession(sessionId: string, creds: JoinCreds, ev: SignalingEvents, Ws: typeof WebSocket = WebSocket): Promise<Signaling> {
  if (!SIGNALING_URL) return Promise.reject(new SignalingError('not_configured'));
  if (!SESSION_ID_RE.test(sessionId)) return Promise.reject(new SignalingError('connect_failed'));
  return new Promise((resolve, reject) => {
    const ws = new Ws(`${SIGNALING_URL}/room/${sessionId}?role=${creds.role}`);
    let opened = false;
    const s = new Signaling(ws);
    ws.onopen = () => {
      opened = true;
      ws.send(JSON.stringify({ type: 'join', ...creds }));
      resolve(s);
    };
    ws.onmessage = (e) => {
      const m = parseSignalMsg(e.data);
      if (m && opened) ev.onMessage(m);
    };
    ws.onclose = (e) => {
      if (!opened) reject(new SignalingError('connect_failed'));
      else ev.onClose(e.code);
    };
  });
}

export class Signaling {
  constructor(private readonly ws: WebSocket) {}
  send(m: SignalMsg): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }
  close(): void {
    try {
      this.ws.close(1000);
    } catch {
      /* ignore */
    }
  }
}

const STUN_FALLBACK: RTCIceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }];

/** 憑證還沒生效時最多等多久（核心 12-30：turnReadyInMs 是 0–120000 的整數）。 */
export const TURN_READY_MAX_MS = 120_000;
/** 暫時錯誤（網路錯誤、5xx、IP 限速 rate_limited）的重試間隔；共 3 次嘗試，總等待約 7 秒。不照 Retry-After 的 60 秒等。 */
export const ICE_RETRY_DELAYS_MS: readonly number[] = [2_000, 5_000];

/**
 * TURN 憑證的取得結果。
 * - ok：伺服器回了 2xx。
 * - relay：回應的 `turn === true`，而且 iceServers 裡至少有一個 `turn:` 或 `turns:` URL（兩者都要成立，核心 12-30）。
 *   伺服器退回只有 STUN（200 + turn:false）時 ok = true、relay = false，不能當成「有中繼」。
 * - readyInMs：憑證還要多久才生效（相對毫秒，伺服器時鐘；不用絕對時間，避免使用者電腦時鐘不準）。沒有中繼時是 0。
 * - error：沒有 ok 時的原因，只是列舉，不含任何回應內容。
 */
export type IceFetch = {
  ok: boolean;
  relay: boolean;
  iceServers: RTCIceServer[];
  readyInMs: number;
  error?: 'capped' | 'forbidden' | 'not_found' | 'rate_limited' | 'server' | 'network';
};

/**
 * 每頁每 60 秒最多送幾次 /turn-credentials（QA 12-30）。signaling 的 IP 限速是每個 IP 每 60 秒 10 次，
 * 受測者和管理者常在同一個 NAT 後面：sender 頁 6 + viewer 頁 4 = 10，兩頁加起來不會自己撞到限速。
 * 預算用完就不再送（回傳 rate_limited、不重試），呼叫端照樣用手上的設定。
 */
export const ICE_BUDGET = { sender: 6, viewer: 4, windowMs: 60_000 } as const;
const iceSent: number[] = [];

/** 測試用：清掉本頁的送出紀錄。 */
export function resetIceBudget(): void {
  iceSent.length = 0;
}

function takeIceBudget(role: 'sender' | 'viewer', now: number): boolean {
  while (iceSent.length && now - iceSent[0]! >= ICE_BUDGET.windowMs) iceSent.shift();
  if (iceSent.length >= ICE_BUDGET[role]) return false;
  iceSent.push(now);
  return true;
}

export type IceFetchOpts = {
  /** 第一次重試開始時呼叫一次（S2 第 5 項、管理者端換成等待提示）。 */
  onRetry?: () => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** iceServers 裡有沒有 TURN（scheme 是 turn 或 turns）。只看 scheme，不解析主機或埠。 */
export function hasRelayUrl(list: readonly RTCIceServer[]): boolean {
  return list.some((s) => (Array.isArray(s.urls) ? s.urls : [s.urls]).some((u) => typeof u === 'string' && /^turns?:/i.test(u)));
}

function clampReady(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(Math.round(v), TURN_READY_MAX_MS) : 0;
}

async function fetchIceOnce(body: Record<string, string>, f: typeof fetch): Promise<IceFetch & { retry: boolean }> {
  const fail = (error: NonNullable<IceFetch['error']>, retry: boolean) => ({ ok: false, relay: false, iceServers: STUN_FALLBACK, readyInMs: 0, error, retry });
  let res: Response;
  try {
    res = await f(signalingHttpUrl('/turn-credentials'), {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin', // Access 後面要帶 Access cookie，理由見 session-api.ts 的 call()
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return fail('network', true);
  }
  let b: { iceServers?: unknown; turn?: unknown; turnReadyInMs?: unknown; error?: unknown } = {};
  try {
    b = ((await res.json()) ?? {}) as typeof b;
  } catch {
    if (res.ok) return fail('server', true);
  }
  if (!res.ok) {
    if (res.status === 429) return b.error === 'capped' ? fail('capped', false) : fail('rate_limited', true);
    if (res.status === 403) return fail('forbidden', false);
    if (res.status === 404) return fail('not_found', false);
    return fail('server', res.status >= 500);
  }
  const list = Array.isArray(b.iceServers) && b.iceServers.length ? (b.iceServers as RTCIceServer[]) : STUN_FALLBACK;
  const relay = b.turn === true && hasRelayUrl(list);
  return { ok: true, relay, iceServers: list, readyInMs: relay ? clampReady(b.turnReadyInMs) : 0, retry: false };
}

/**
 * host-session v2 的 TURN 憑證（契約 §2.5 B6）：`POST /turn-credentials`，body `{ sessionId, role, hostKey?, resumeSecret? }`。
 * viewer 帶 hostKey；sender 在 checked（S2 第 5 項）只帶 sessionId 和 role；加入以後（joined、sharing）要帶 resumeSecret（12-18）。
 * 12-30：暫時錯誤（網路錯誤、5xx、rate_limited）有限次數重試；capped、403、404 不重試。
 * 拿不到中繼時照樣回 STUN（同網路仍可能直連），但 relay = false，呼叫端必須顯示或記下，不能當成通過。
 */
export async function fetchSessionIceServers(sessionId: string, creds: JoinCreds, f: typeof fetch = fetch, opts: IceFetchOpts = {}): Promise<IceFetch> {
  const body: Record<string, string> = { sessionId, role: creds.role };
  if (creds.role === 'viewer') body.hostKey = creds.hostKey;
  else if (creds.resumeSecret) body.resumeSecret = creds.resumeSecret;
  const sleep = opts.sleep ?? sleepMs;
  const now = opts.now ?? (() => performance.now());
  for (let i = 0; ; i++) {
    if (!takeIceBudget(creds.role, now())) return { ok: false, relay: false, iceServers: STUN_FALLBACK, readyInMs: 0, error: 'rate_limited' };
    const { retry, ...r } = await fetchIceOnce(body, f);
    if (!retry || i >= ICE_RETRY_DELAYS_MS.length) return r;
    if (i === 0) opts.onRetry?.();
    await sleep(ICE_RETRY_DELAYS_MS[i]!);
  }
}

export async function checkSignalingHealth(): Promise<boolean> {
  if (!SIGNALING_URL) return false;
  try {
    const res = await fetch(signalingHttpUrl('/health'), { cache: 'no-store' });
    return res.ok;
  } catch {
    return false;
  }
}
