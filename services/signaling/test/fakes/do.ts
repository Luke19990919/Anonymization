// 假的 Durable Object 環境（PM 12-17：不加 @cloudflare/vitest-pool-workers）。只模擬 Room 用到的部分：
// storage（get/put/delete/deleteAll、單一 alarm）、Hibernation WebSocket（tag、attachment）、WebSocketPair。
// input gate：storage 的操作在 microtask 裡完成，而每個事件（連線、訊息、關閉）都在新的 macrotask 才交給 Room，
// 所以一個事件從「讀」到「寫」之間不會插進別的事件（Node 在兩個 timer 之間會跑完 microtask），和 DO 的 input gate 一致。
// 同時送兩則訊息（Promise.all）也一樣。Room 裡 storage 以外的 await（例如 sha256）在真的 DO 上可以被插隊，這裡則不會被插。
import { Room, type RoomDeps } from '../../src/room';
import type { TurnEnv } from '../../src/turn';

export class FakeWs {
  sent: unknown[] = [];
  closed: { code: number; reason: string } | null = null;
  private attachment: unknown = null;
  accept(): void {}
  send(s: string): void {
    if (this.closed) throw new Error('closed');
    this.sent.push(JSON.parse(s));
  }
  close(code = 1000, reason = ''): void {
    if (this.closed) throw new Error('already closed');
    this.closed = { code, reason };
  }
  serializeAttachment(v: unknown): void {
    this.attachment = structuredClone(v);
  }
  deserializeAttachment(): unknown {
    return structuredClone(this.attachment);
  }
  /** 收到的訊息裡最後一則（測試用） */
  last(): unknown {
    return this.sent[this.sent.length - 1];
  }
}

export class FakeStorage {
  data = new Map<string, unknown>();
  alarm: number | null = null;
  async get<T>(k: string): Promise<T | undefined> {
    return structuredClone(this.data.get(k)) as T | undefined;
  }
  async put(k: string, v: unknown): Promise<void> {
    this.data.set(k, structuredClone(v));
  }
  async delete(k: string): Promise<boolean> {
    return this.data.delete(k);
  }
  async deleteAll(): Promise<void> {
    this.data.clear();
    this.alarm = null;
  }
  async setAlarm(t: number): Promise<void> {
    this.alarm = t;
  }
  async getAlarm(): Promise<number | null> {
    return this.alarm;
  }
  async deleteAlarm(): Promise<void> {
    this.alarm = null;
  }
}

export class FakeState {
  storage = new FakeStorage();
  private sockets: { ws: FakeWs; tags: string[] }[] = [];
  acceptWebSocket(ws: FakeWs, tags: string[]): void {
    this.sockets.push({ ws, tags });
  }
  /** 還沒關閉的連線（伺服器關閉或用戶端斷線都算關閉） */
  getWebSockets(tag?: string): FakeWs[] {
    return this.sockets.filter((s) => !s.ws.closed && (tag === undefined || s.tags.includes(tag))).map((s) => s.ws);
  }
}

let lastPair: [FakeWs, FakeWs] | null = null;
(globalThis as unknown as { WebSocketPair: unknown }).WebSocketPair = class {
  0: FakeWs;
  1: FakeWs;
  constructor() {
    this[0] = new FakeWs();
    this[1] = new FakeWs();
    lastPair = [this[0], this[1]];
  }
};

export type Harness = {
  room: Room;
  state: FakeState;
  clock: { t: number };
  fetchCalls: { url: string; init?: RequestInit }[];
  timers: { fn: () => void; ms: number }[];
  /** 連上（還沒 join）；回傳伺服器端的連線 */
  connect: (role: 'sender' | 'viewer') => Promise<FakeWs>;
  send: (ws: FakeWs, msg: unknown) => Promise<void>;
  /** 用戶端斷線（網路斷掉或分頁關閉） */
  drop: (ws: FakeWs, code?: number) => Promise<void>;
  /** 休眠喚醒：同一份 storage 和連線、新的 Room 物件（記憶體清空） */
  rehydrate: () => Room;
};

export const TURN_ENV: TurnEnv = { TURN_KEY_ID: 'kid', TURN_KEY_API_TOKEN: 'tok' };

/** Cloudflare 的回應：每次產生不同的 username（u1、u2…）。revoke 的回應可以換。 */
export function makeHarness(opts: { env?: TurnEnv; revokeStatus?: () => number; generate?: () => Response; fetch?: (url: string, init?: RequestInit) => Promise<Response> } = {}): Harness {
  const state = new FakeState();
  const clock = { t: 1_000_000 };
  const fetchCalls: Harness['fetchCalls'] = [];
  const timers: Harness['timers'] = [];
  let n = 0;
  const fakeFetch = (async (url: string, init?: RequestInit) => {
    fetchCalls.push({ url, init });
    if (opts.fetch) return opts.fetch(url, init);
    if (url.endsWith('/revoke')) return new Response(null, { status: opts.revokeStatus?.() ?? 204 });
    if (opts.generate) return opts.generate();
    n += 1;
    return new Response(JSON.stringify({ iceServers: [{ urls: ['stun:stun.cloudflare.com:3478'] }, { urls: ['turn:turn.cloudflare.com:3478'], username: `u${n}`, credential: `c${n}` }] }), { status: 201 });
  }) as unknown as typeof fetch;
  const deps = (): RoomDeps => ({
    now: () => clock.t,
    fetch: fakeFetch,
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
    upgrade: () => ({ status: 101 }) as unknown as Response,
  });
  const make = () => {
    const r = new Room(state as unknown as DurableObjectState, opts.env ?? TURN_ENV);
    r.deps = deps();
    return r;
  };
  // 新的 macrotask：前一個事件的 microtask（storage 讀寫和後續）都跑完了才交付
  const gate = () => new Promise<void>((r) => setTimeout(r, 0));
  const h: Harness = {
    room: make(),
    state,
    clock,
    fetchCalls,
    timers,
    async connect(role) {
      await gate();
      lastPair = null;
      await h.room.fetch(new Request(`https://do/room/x?role=${role}`, { headers: { Upgrade: 'websocket' } }));
      if (!lastPair) throw new Error('no pair');
      return (lastPair as [FakeWs, FakeWs])[1];
    },
    async send(ws, msg) {
      await gate();
      await h.room.webSocketMessage(ws as unknown as WebSocket, typeof msg === 'string' ? msg : JSON.stringify(msg));
    },
    async drop(ws, code = 1006) {
      await gate();
      if (!ws.closed) ws.closed = { code, reason: 'client' };
      await h.room.webSocketClose(ws as unknown as WebSocket, code);
    },
    rehydrate() {
      h.room = make();
      return h.room;
    },
  };
  return h;
}
