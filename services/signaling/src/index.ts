import { DurableObject } from 'cloudflare:workers';
// 注意：Worker 進入點只能匯出 handler 與 Durable Object class，常數請放在其他模組。
import {
  CLOSE_ROLE_TAKEN,
  RateLimiter,
  isOriginAllowed,
  isRole,
  isValidRoomId,
  validateClientMessage,
  type Role,
  type SignalMsg,
} from './protocol';
import { corsHeaders, handleTurnCredentials, json, type TurnEnv } from './turn';

export interface Env extends TurnEnv {
  ROOMS: DurableObjectNamespace<Room>;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === '/turn-credentials') return handleTurnCredentials(req, env);

    const m = /^\/room\/([^/]+)$/.exec(url.pathname);
    if (m) {
      const roomId = m[1] ?? '';
      if (!isValidRoomId(roomId)) return json({ error: 'invalid_room' }, 400);
      const role = url.searchParams.get('role');
      if (!isRole(role)) return json({ error: 'invalid_role' }, 400);
      if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return json({ error: 'expected_websocket' }, 426);
      }
      if (!isOriginAllowed(req.headers.get('Origin'), env.ALLOWED_ORIGINS)) {
        return json({ error: 'forbidden_origin' }, 403);
      }
      const stub = env.ROOMS.get(env.ROOMS.idFromName(roomId));
      return stub.fetch(req);
    }

    if (url.pathname === '/' || url.pathname === '/health') {
      return json({ ok: true, service: 'anonymization-signaling' }, 200, corsHeaders(req, env));
    }
    return json({ error: 'not_found' }, 404);
  },
} satisfies ExportedHandler<Env>;

/** 單一房間：最多 1 個 sender、1 個 viewer。只轉送白名單訊息，不保存、不記錄任何訊息內容。 */
export class Room extends DurableObject<Env> {
  private limiters = new WeakMap<WebSocket, RateLimiter>();

  async fetch(req: Request): Promise<Response> {
    const role = new URL(req.url).searchParams.get('role');
    if (!isRole(role)) return json({ error: 'invalid_role' }, 400);
    const pair = new WebSocketPair();
    if (this.ctx.getWebSockets(role).length > 0) {
      // 一個連結只允許一位觀看者（ADR-003 §4）：接受後立即以 4409 關閉，讓前端顯示「已有人在觀看」
      pair[1].accept();
      pair[1].close(CLOSE_ROLE_TAKEN, 'role_taken');
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    const [client, server] = [pair[0], pair[1]];
    // Hibernation API：以 role 當 tag，DO 休眠時連線仍保留
    this.ctx.acceptWebSocket(server, [role]);
    server.serializeAttachment({ role });
    return new Response(null, { status: 101, webSocket: client });
  }

  private roleOf(ws: WebSocket): Role | null {
    const a = ws.deserializeAttachment() as { role?: unknown } | null;
    return a && isRole(a.role) ? a.role : null;
  }

  private peerOf(role: Role): WebSocket | undefined {
    return this.ctx.getWebSockets(role === 'sender' ? 'viewer' : 'sender')[0];
  }

  private send(ws: WebSocket | undefined, msg: SignalMsg): void {
    if (!ws) return;
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* peer 已關閉 */
    }
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const role = this.roleOf(ws);
    if (!role) {
      ws.close(1008, 'no_role');
      return;
    }
    let limiter = this.limiters.get(ws);
    if (!limiter) {
      limiter = new RateLimiter(200, 10_000);
      this.limiters.set(ws, limiter);
    }
    if (!limiter.allow(Date.now())) {
      ws.close(1008, 'rate_limited');
      return;
    }
    const v = validateClientMessage(raw, role);
    if (!v.ok) {
      // 不轉送、不記錄內容；格式錯誤直接斷線
      ws.close(1008, v.error);
      return;
    }
    const peer = this.peerOf(role);
    if (v.msg.type === 'join') {
      // 告知對方有人加入，並讓加入者知道對方是否已在房內
      this.send(peer, v.msg);
      if (peer) this.send(ws, { type: 'join', role: role === 'sender' ? 'viewer' : 'sender' });
      return;
    }
    this.send(peer, v.msg);
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    const role = this.roleOf(ws);
    if (role) this.send(this.peerOf(role), { type: 'peer-left' });
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, 'closed');
    } catch {
      /* already closed */
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws, 1011);
  }
}
