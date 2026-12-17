import { SIGNALING_URL, signalingHttpUrl } from './config';
import { CLOSE_ROLE_TAKEN, parseSignalMsg, type JoinCreds, type Role, type SignalMsg } from './protocol';
import { SESSION_ID_RE } from './session-link';

export type SignalingEvents = {
  onMessage: (m: SignalMsg) => void;
  onClose: (code: number) => void;
};

export class SignalingError extends Error {
  constructor(readonly code: 'not_configured' | 'role_taken' | 'connect_failed') {
    super(code);
  }
}

/** 連到 wss://<worker>/room/:roomId?role=...，連上後立即送 join。 */
export function connectSignaling(roomId: string, role: Role, ev: SignalingEvents): Promise<Signaling> {
  if (!SIGNALING_URL) return Promise.reject(new SignalingError('not_configured'));
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${SIGNALING_URL}/room/${roomId}?role=${role}`);
    let settled = false;
    const s = new Signaling(ws);
    ws.onopen = () => {
      // 伺服器在角色被占用時會接受後立刻以 4409 關閉；稍等一下再確認連線可用
      window.setTimeout(() => {
        if (settled || ws.readyState !== WebSocket.OPEN) return;
        settled = true;
        s.send({ type: 'join', role });
        resolve(s);
      }, 50);
    };
    ws.onmessage = (e) => {
      const m = parseSignalMsg(e.data);
      if (m && settled) ev.onMessage(m);
    };
    ws.onclose = (e) => {
      if (!settled) {
        settled = true;
        reject(new SignalingError(e.code === CLOSE_ROLE_TAKEN ? 'role_taken' : 'connect_failed'));
      } else ev.onClose(e.code);
    };
  });
}

/**
 * host-session v2（契約 §2.5）：連到 `/room/:sessionId?role=`，連上後立即送出帶憑證的 join（憑證不放 URL）。
 * 連上就 resolve；DO 的拒絕（4403／4404／4409／4410／4412）可能在之後才到，一律經由 `onClose(code)` 交給呼叫端，
 * 用 `closeKind(code)` 分類。只有連線本身失敗（沒有 open）才 reject。
 * TODO(B2 步驟 2、3)：sender 和 /host 改用這個之後，刪掉舊的 connectSignaling（舊流程在同一個部署停用，裁定 1）。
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

/**
 * 取得 ICE 伺服器（含短效 TURN 憑證）。只對格式正確的 roomId 發放（ADR-002 §4）。
 * contracts v0.4：POST，roomId 放在 JSON body，不放在 URL（ADR-002 §1：roomId 不得進 URL 日誌）。
 */
export async function fetchIceServers(roomId: string): Promise<{ ok: boolean; iceServers: RTCIceServer[] }> {
  try {
    const res = await fetch(signalingHttpUrl('/turn-credentials'), {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room: roomId }),
    });
    if (!res.ok) return { ok: false, iceServers: STUN_FALLBACK };
    const body = (await res.json()) as { iceServers?: RTCIceServer[] };
    return {
      ok: true,
      iceServers: Array.isArray(body.iceServers) && body.iceServers.length ? body.iceServers : STUN_FALLBACK,
    };
  } catch {
    return { ok: false, iceServers: STUN_FALLBACK };
  }
}

/**
 * host-session v2 的 TURN 憑證（契約 §2.5 B6）：`POST /turn-credentials`，body `{ sessionId, role, hostKey?, resumeSecret? }`。
 * viewer 帶 hostKey；sender 在 checked／joined 時只帶 sessionId 和 role（sharing 時的重連才帶 resumeSecret）。
 */
export async function fetchSessionIceServers(sessionId: string, creds: JoinCreds, f: typeof fetch = fetch): Promise<{ ok: boolean; iceServers: RTCIceServer[] }> {
  const body: Record<string, string> = { sessionId, role: creds.role };
  if (creds.role === 'viewer') body.hostKey = creds.hostKey;
  else if (creds.resumeSecret) body.resumeSecret = creds.resumeSecret;
  try {
    const res = await f(signalingHttpUrl('/turn-credentials'), {
      method: 'POST',
      cache: 'no-store',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) return { ok: false, iceServers: STUN_FALLBACK };
    const b = (await res.json()) as { iceServers?: RTCIceServer[] };
    return { ok: true, iceServers: Array.isArray(b.iceServers) && b.iceServers.length ? b.iceServers : STUN_FALLBACK };
  } catch {
    return { ok: false, iceServers: STUN_FALLBACK };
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
