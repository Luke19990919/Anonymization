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

/**
 * host-session v2 的 TURN 憑證（契約 §2.5 B6）：`POST /turn-credentials`，body `{ sessionId, role, hostKey?, resumeSecret? }`。
 * viewer 帶 hostKey；sender 在 checked（S2 第 5 項）只帶 sessionId 和 role；加入以後（joined、sharing）要帶 resumeSecret（12-18）。
 */
export async function fetchSessionIceServers(sessionId: string, creds: JoinCreds, f: typeof fetch = fetch): Promise<{ ok: boolean; iceServers: RTCIceServer[] }> {
  const body: Record<string, string> = { sessionId, role: creds.role };
  if (creds.role === 'viewer') body.hostKey = creds.hostKey;
  else if (creds.resumeSecret) body.resumeSecret = creds.resumeSecret;
  try {
    const res = await f(signalingHttpUrl('/turn-credentials'), {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin', // Access 後面要帶 Access cookie，理由見 session-api.ts 的 call()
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
