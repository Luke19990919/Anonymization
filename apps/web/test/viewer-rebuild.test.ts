// @vitest-environment happy-dom
/**
 * 管理者端建立連線的行為測試（PM 12-30；QA 23:40：offerChain 和重建路徑之前只有原始碼比對）。
 * 用假的 RTCPeerConnection、WebSocket、fetch 跑 startSessionView：第一次連上之前 failed 會等受測者端重建的 offer、
 * 新一代的候選只會套到新的連線、連上以後斷線立即結束、處理 offer 失敗立即結束、總上限到了結束。全部是假資料，不連任何服務。
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyCopy, t } from '../src/shared/i18n';
import { VIEWER_CONNECT_TOTAL_MS } from '../src/shared/connect-retry';
import { resetIceBudget } from '../src/shared/signaling';
import { startSessionView } from '../src/viewer/session-view';

const ROOT = resolve(import.meta.dirname, '..');
const ID = '0123456789abcdef0123456789abcdef';
const KEY = 'fedcba9876543210fedcba9876543210';
const STUN_ONLY = { iceServers: [{ urls: ['stun:stun.example:3478'] }], turn: false };
const TURN_OK = { iceServers: [{ urls: 'stun:stun.example:3478' }, { urls: ['turn:turn.example:3478'], username: 'u', credential: 'c' }], turn: true };
const cand = (ufrag: string) => ({ candidate: `candidate:${ufrag}`, sdpMid: '0', sdpMLineIndex: 0, usernameFragment: ufrag });

class FakePc {
  static all: FakePc[] = [];
  remote: string | null = null;
  cands: unknown[] = [];
  closed = false;
  connectionState = 'new';
  onconnectionstatechange: (() => void) | null = null;
  onicecandidate: ((e: { candidate: unknown }) => void) | null = null;
  ontrack: ((e: unknown) => void) | null = null;
  constructor(readonly cfg: { iceServers: unknown[] }) {
    FakePc.all.push(this);
  }
  static slow: Promise<void> | null = null;
  async setRemoteDescription(d: { sdp: string }) {
    if (d.sdp === 'slow' && FakePc.slow) await FakePc.slow;
    if (d.sdp === 'bad') throw new Error('bad sdp');
    this.remote = d.sdp;
  }
  async createAnswer() {
    return { type: 'answer', sdp: `answer-${FakePc.all.indexOf(this) + 1}` };
  }
  async setLocalDescription() {
    // 有些瀏覽器在 setLocalDescription 期間就產生候選：要排在 answer 之後送出
    this.onicecandidate?.({ candidate: { ...cand(`v${FakePc.all.indexOf(this) + 1}`), toJSON: undefined } });
  }
  async addIceCandidate(c: unknown) {
    if (!this.remote) throw new Error('no remote description');
    this.cands.push(c);
  }
  close() {
    this.closed = true;
  }
  fire(st: string) {
    this.connectionState = st;
    this.onconnectionstatechange?.();
  }
}

class FakeWs {
  static last: FakeWs | null = null;
  static OPEN = 1;
  readyState = 1;
  sent: Array<{ type: string; sdp?: string; candidate?: { usernameFragment?: string } | null }> = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  constructor(readonly url: string) {
    FakeWs.last = this;
    queueMicrotask(() => this.onopen?.());
  }
  send(s: string) {
    this.sent.push(JSON.parse(s));
  }
  close() {
    this.readyState = 3;
  }
  deliver(m: object) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}

/** /turn-credentials 的回應依序取用；可以是 Promise（用來讓重拿憑證停在半路）。 */
let turnQueue: Array<object | Promise<object>> = [];
let turnCalls = 0;

async function flush(n = 10) {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
}

function load() {
  const html = readFileSync(join(ROOT, 'host.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body'), html.lastIndexOf('</body>')).replace(/<body[^>]*>/, '').replace(/<script\b[\s\S]*?<\/script>/g, '');
  applyCopy(document);
}

const stageState = () => document.querySelector<HTMLElement>('[data-state]#stage, .stage[data-state]')?.dataset.state ?? document.getElementById('stage')?.dataset.state;
const lostCodeText = () => document.querySelector('code')?.textContent ?? null;

async function start() {
  const ev = { onSharing: vi.fn(), onEnd: vi.fn(), onNewTest: vi.fn() };
  const p = startSessionView(ID, KEY, ev);
  await flush();
  await p;
  const ws = FakeWs.last!;
  ws.sent.length = 0; // join
  return { ev, ws };
}

beforeEach(() => {
  resetIceBudget();
  FakePc.all = [];
  FakePc.slow = null;
  FakeWs.last = null;
  turnQueue = [];
  turnCalls = 0;
  load();
  vi.stubGlobal('RTCPeerConnection', FakePc);
  vi.stubGlobal('WebSocket', FakeWs);
  vi.stubGlobal('fetch', async (url: string) => {
    if (String(url).endsWith('/turn-credentials')) {
      turnCalls++;
      const body = await (turnQueue.shift() ?? STUN_ONLY);
      return new Response(JSON.stringify(body), { status: 200 });
    }
    return new Response(JSON.stringify({ state: 'sharing', domain: 'eduAdmin' }), { status: 200 });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('viewer: first connection rebuild (behaviour)', () => {
  it('candidates go out after the answer, for every generation', async () => {
    turnQueue = [TURN_OK];
    const { ws } = await start();
    ws.deliver({ type: 'offer', sdp: 'offer-1' });
    await flush();
    expect(ws.sent.map((m) => m.type)).toEqual(['answer', 'ice']);
    expect(ws.sent[0]!.sdp).toBe('answer-1');
  });

  it('a failure before the first connect does not end the view; the rebuilt offer gets a new connection and its own answer', async () => {
    turnQueue = [TURN_OK];
    const { ws, ev } = await start();
    ws.deliver({ type: 'offer', sdp: 'offer-1' });
    await flush();
    FakePc.all[0]!.fire('failed');
    await flush();
    expect(ev.onEnd).not.toHaveBeenCalled();
    expect(lostCodeText()).toBeNull();
    expect(document.body.textContent).toContain(t('viewer.relayWait'));
    ws.deliver({ type: 'offer', sdp: 'offer-2' });
    await flush();
    expect(FakePc.all).toHaveLength(2);
    expect(FakePc.all[0]!.closed).toBe(true);
    expect(FakePc.all[1]!.remote).toBe('offer-2');
    expect(ws.sent.filter((m) => m.type === 'answer').map((m) => m.sdp)).toEqual(['answer-1', 'answer-2']);
    // 已經有中繼：不再多要一次憑證
    expect(turnCalls).toBe(1);
  });

  it('PM 2bf8dbc: candidates of the new generation that arrive while credentials are being refetched go to the new connection, never the old one', async () => {
    let release!: (v: object) => void;
    turnQueue = [STUN_ONLY, new Promise<object>((r) => (release = r))];
    const { ws } = await start();
    ws.deliver({ type: 'offer', sdp: 'offer-1' });
    await flush();
    ws.deliver({ type: 'ice', candidate: cand('s1') });
    await flush();
    expect(FakePc.all[0]!.cands).toEqual([cand('s1')]);
    FakePc.all[0]!.fire('failed'); // 沒有中繼 → 重拿憑證（停在半路）
    await flush();
    expect(turnCalls).toBe(2);
    ws.deliver({ type: 'offer', sdp: 'offer-2' });
    ws.deliver({ type: 'ice', candidate: cand('s2') });
    await flush();
    expect(FakePc.all).toHaveLength(1); // 還在等憑證，新連線還沒建立
    expect(FakePc.all[0]!.cands).toEqual([cand('s1')]); // 第 2 代的候選沒有套到舊連線
    release(TURN_OK);
    await flush();
    expect(FakePc.all).toHaveLength(2);
    expect(FakePc.all[1]!.cfg.iceServers).toEqual(TURN_OK.iceServers); // 新連線用重拿的中繼設定
    expect(FakePc.all[1]!.cands).toEqual([cand('s2')]);
  });

  it('after connecting, a failure ends immediately with ice_failed (no rebuild)', async () => {
    turnQueue = [TURN_OK];
    const { ws, ev } = await start();
    ws.deliver({ type: 'offer', sdp: 'offer-1' });
    await flush();
    FakePc.all[0]!.fire('connected');
    FakePc.all[0]!.fire('failed');
    await flush();
    expect(ev.onEnd).toHaveBeenCalled();
    expect(lostCodeText()).toBe('ice_failed');
  });

  it('a second failure before connecting ends with ice_failed, marked +no_relay when there was no relay', async () => {
    turnQueue = [STUN_ONLY, STUN_ONLY];
    const { ws, ev } = await start();
    ws.deliver({ type: 'offer', sdp: 'offer-1' });
    await flush();
    FakePc.all[0]!.fire('failed');
    await flush();
    ws.deliver({ type: 'offer', sdp: 'offer-2' });
    await flush();
    FakePc.all[1]!.fire('failed');
    await flush();
    expect(ev.onEnd).toHaveBeenCalled();
    expect(lostCodeText()).toBe('ice_failed+no_relay');
  });

  it('offers are handled one at a time: answers go out in offer order even when the first one is slow', async () => {
    turnQueue = [TURN_OK];
    const { ws } = await start();
    let go!: () => void;
    FakePc.slow = new Promise<void>((r) => (go = r));
    ws.deliver({ type: 'offer', sdp: 'slow' });
    ws.deliver({ type: 'offer', sdp: 'offer-2' });
    await flush();
    expect(ws.sent.filter((m) => m.type === 'answer')).toHaveLength(0); // 第 2 個 offer 排在第 1 個後面
    go();
    await flush();
    expect(ws.sent.filter((m) => m.type === 'answer').map((m) => m.sdp)).toEqual(['answer-1', 'answer-2']);
    expect(FakePc.all[0]!.closed).toBe(true);
  });

  it('an offer that cannot be applied ends the view (no answer left missing); offers queued behind it build nothing', async () => {
    turnQueue = [TURN_OK];
    const { ws, ev } = await start();
    ws.deliver({ type: 'offer', sdp: 'bad' });
    ws.deliver({ type: 'offer', sdp: 'offer-queued' }); // 已經排在失敗的 offer 後面
    await flush();
    expect(FakePc.all.filter((p) => p.remote === 'offer-queued')).toHaveLength(0);
    expect(ev.onEnd).toHaveBeenCalled();
    expect(lostCodeText()).toBe('offer_failed');
    expect(ws.sent.filter((m) => m.type === 'answer')).toHaveLength(0);
    ws.deliver({ type: 'offer', sdp: 'offer-2' });
    await flush();
    expect(FakePc.all.filter((p) => p.remote === 'offer-2')).toHaveLength(0);
  });

  it('the total limit ends a connection that never connects', async () => {
    turnQueue = [TURN_OK];
    const { ws, ev } = await start();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    ws.deliver({ type: 'offer', sdp: 'offer-1' });
    await vi.advanceTimersByTimeAsync(1);
    vi.advanceTimersByTime(VIEWER_CONNECT_TOTAL_MS - 10);
    expect(ev.onEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(20);
    expect(ev.onEnd).toHaveBeenCalled();
    expect(lostCodeText()).toBe('ice_timeout');
    expect(stageState()).toBe('lost');
  });
});
