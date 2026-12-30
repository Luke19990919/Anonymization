// Metered TURN（ADR-002 補充 B，PM 12-30）：選擇條件、API 呼叫、每個工作階段一張憑證兩端共用、生效延遲、撤銷與重試、祕密不外洩。
// 全部用假的 fetch；祕密是明顯合成的標記字串，回應、storage 以外的輸出和 console 都不能出現它。
import { describe, expect, it, vi } from 'vitest';
import { SENDER_TURN_CAP, SESSION_KEY, VIEWER_TURN_CAP, SHARING_TTL_MS, USED_DELETE_MS, sha256Hex, type SessionRecord } from '../src/session';
import {
  METERED_LABEL,
  METERED_MARGIN_S,
  METERED_PENDING_MS,
  METERED_READY_MS,
  STUN_ONLY,
  createMeteredCredential,
  getMeteredIceServers,
  hasTurnRelay,
  handleTurnCredentials,
  meteredHost,
  MemoryRateLimiter,
  revokeMeteredCredentialsDetailed,
  turnProvider,
  type TurnEnv,
} from '../src/turn';
import { makeHarness, type FakeWs, type Harness } from './fakes/do';

/** 獨特的假 secret 標記（QA 12-30：回應和 console grep 這個字串要是 0） */
const SECRET_MARK = 'MTRSECRET_qz4417_kx27nightowl';
const DOMAIN = 'qz4417.metered.live';
const M_ENV: TurnEnv = { METERED_DOMAIN: DOMAIN, METERED_SECRET_KEY: SECRET_MARK };
const HOST_KEY = '0123456789abcdef0123456789abcdef';
const SECRET = 'fedcba9876543210fedcba9876543210'; // privacy-scan:allow — fake hex test fixture, not a credential
const FP = 'a'.repeat(64);
const SID = '00112233445566778899aabbccddeeff';

const iceFor = (n: number) => [
  { urls: 'stun:stun.relay.example:80' },
  { urls: 'turn:relay.example:80', username: `mu${n}`, credential: `pw${n}`, extra: 'drop-me' },
  { urls: 'turn:relay.example:443?transport=tcp', username: `mu${n}`, credential: `pw${n}` },
  { urls: 'turns:relay.example:443?transport=tcp', username: `mu${n}`, credential: `pw${n}` },
];

type MOpts = { createStatus?: () => number; iceStatus?: () => number; deleteStatus?: () => number; onCreate?: () => Promise<void> };
/** Metered 的替身：POST 建立（mu1、mu2…，apiKey ak1…）、GET 依 apiKey 回 iceServers、DELETE 依設定的狀態碼。 */
function meteredFake(o: MOpts = {}) {
  let n = 0;
  return async (url: string, init?: RequestInit): Promise<Response> => {
    const u = new URL(url);
    const method = init?.method ?? 'GET';
    if (u.pathname === '/api/v1/turn/credential' && method === 'POST') {
      await o.onCreate?.();
      const st = o.createStatus?.() ?? 200;
      if (st !== 200) return new Response(JSON.stringify({ message: 'nope' }), { status: st });
      n += 1;
      const b = JSON.parse(init?.body as string) as { expiryInSeconds: number; label: string };
      return new Response(JSON.stringify({ username: `mu${n}`, password: `pw${n}`, expiryInSeconds: b.expiryInSeconds, label: b.label, apiKey: `ak${n}` }), { status: 200 });
    }
    if (u.pathname === '/api/v1/turn/credentials' && method === 'GET') {
      const st = o.iceStatus?.() ?? 200;
      if (st !== 200) return new Response(JSON.stringify({ error: 'Invalid API Key' }), { status: st });
      const k = Number((u.searchParams.get('apiKey') ?? '').replace('ak', ''));
      return new Response(JSON.stringify(iceFor(k)), { status: 200 });
    }
    if (u.pathname === '/api/v1/turn/credential' && method === 'DELETE') {
      const st = o.deleteStatus?.() ?? 200;
      return new Response(JSON.stringify(st === 200 ? { success: true, message: 'credential removed' } : { message: 'credential of the specified username is not found' }), { status: st });
    }
    return new Response('unexpected', { status: 599 });
  };
}

const mHarness = (o: MOpts = {}, env: TurnEnv = M_ENV) => makeHarness({ env, fetch: meteredFake(o) });
const rec = (h: Harness) => h.state.storage.data.get(SESSION_KEY) as SessionRecord | undefined;
const calls = (h: Harness, method: string, path: string) =>
  h.fetchCalls.filter((c) => (c.init?.method ?? 'GET') === method && new URL(c.url).pathname === path);
const creates = (h: Harness) => calls(h, 'POST', '/api/v1/turn/credential');
const gets = (h: Harness) => calls(h, 'GET', '/api/v1/turn/credentials');
const deletes = (h: Harness) => calls(h, 'DELETE', '/api/v1/turn/credential');
const pending = (h: Harness) => h.state.storage.data.get('revoke') as { creds: { u: string; exp: number; p?: string }[]; attempts: number; gaveUp?: true } | undefined;

async function created(h: Harness): Promise<void> {
  expect((await h.room.create('general', await sha256Hex(HOST_KEY))).ok).toBe(true);
}
async function checked(h: Harness): Promise<void> {
  await created(h);
  expect(await h.room.markChecked(HOST_KEY, FP)).toBe(204);
}
async function joinSender(h: Harness): Promise<FakeWs> {
  const ws = await h.connect('sender');
  await h.send(ws, { type: 'join', role: 'sender', resumeHash: await sha256Hex(SECRET) });
  return ws;
}
async function sharing(h: Harness): Promise<FakeWs> {
  await checked(h);
  const sender = await joinSender(h);
  await h.send(sender, { type: 'heartbeat', seq: 1, lastReleaseAgeMs: 0 });
  expect(rec(h)?.state).toBe('sharing');
  return sender;
}
const viewerReq = { sessionId: SID, role: 'viewer' as const, hostKey: HOST_KEY };
const senderReq = { sessionId: SID, role: 'sender' as const };

/** console.* 全部收集起來（測試結束還原），最後檢查沒有祕密 */
async function withConsole(fn: (lines: () => string) => Promise<void>): Promise<void> {
  const out: string[] = [];
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) =>
    vi.spyOn(console, k).mockImplementation((...a: unknown[]) => { out.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); }),
  );
  try {
    await fn(() => out.join('\n'));
  } finally {
    for (const s of spies) s.mockRestore();
  }
}

describe('選擇條件與主機名驗證', () => {
  it('兩個祕密都有、主機名是 <app>.metered.live → metered（優先於 Cloudflare）；否則維持 Cloudflare 或只有 STUN', () => {
    expect(turnProvider(M_ENV)).toBe('metered');
    expect(turnProvider({ ...M_ENV, TURN_KEY_ID: 'kid', TURN_KEY_API_TOKEN: 'tok' })).toBe('metered');
    expect(meteredHost({ METERED_DOMAIN: '  QZ4417.Metered.Live \n', METERED_SECRET_KEY: SECRET_MARK })).toBe(DOMAIN); // 前後空白（secret put 常帶換行）去掉
    expect(turnProvider({ METERED_DOMAIN: DOMAIN, TURN_KEY_ID: 'kid', TURN_KEY_API_TOKEN: 'tok' })).toBe('cloudflare');
    expect(turnProvider({ METERED_SECRET_KEY: SECRET_MARK })).toBeNull();
    expect(turnProvider({})).toBeNull();
  });

  it('不是單層 <app>.metered.live 的主機名一律不用（不把 secretKey 送到別處）', () => {
    for (const d of [
      'https://qz4417.metered.live', 'qz4417.metered.live/', 'qz4417.metered.live:443', 'qz4417.metered.live.evil.example',
      'evil.example', 'metered.live', '.metered.live', 'a.b.metered.live', 'qz4417.metered.live?x=1', 'qz4417@evil.example',
      '-qz.metered.live', 'qz_1.metered.live', 'qz4417.metered.liv', 'qz4417.metered.live#x', 'qz4417 .metered.live',
    ]) {
      expect(meteredHost({ METERED_DOMAIN: d, METERED_SECRET_KEY: SECRET_MARK }), JSON.stringify(d)).toBeNull();
      expect(turnProvider({ METERED_DOMAIN: d, METERED_SECRET_KEY: SECRET_MARK, TURN_KEY_ID: 'kid', TURN_KEY_API_TOKEN: 'tok' })).toBe('cloudflare');
    }
  });
});

describe('Metered API 呼叫（假的 fetch）', () => {
  it('建立：POST /api/v1/turn/credential?secretKey=…，body {expiryInSeconds, label}；只回 username 和 apiKey', async () => {
    const f = vi.fn(meteredFake());
    const c = await createMeteredCredential(M_ENV, 1234, f as unknown as typeof fetch);
    expect(c).toEqual({ u: 'mu1', apiKey: 'ak1' });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    const u = new URL(url);
    expect(u.origin).toBe(`https://${DOMAIN}`);
    expect(u.pathname).toBe('/api/v1/turn/credential');
    expect(u.searchParams.get('secretKey')).toBe(SECRET_MARK);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ expiryInSeconds: 1234, label: METERED_LABEL });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('建立失敗、丟錯、格式不對、有效期不合法 → null，而且不往外丟錯誤', async () => {
    expect(await createMeteredCredential(M_ENV, 60, meteredFake({ createStatus: () => 400 }) as unknown as typeof fetch)).toBeNull();
    const boom = vi.fn(async (url: string) => { throw new Error(`network down ${url}`); });
    expect(await createMeteredCredential(M_ENV, 60, boom as unknown as typeof fetch)).toBeNull();
    const bad = vi.fn(async () => new Response(JSON.stringify({ username: 'x' }), { status: 200 }));
    expect(await createMeteredCredential(M_ENV, 60, bad as unknown as typeof fetch)).toBeNull();
    const notJson = vi.fn(async () => new Response('<html>', { status: 200 }));
    expect(await createMeteredCredential(M_ENV, 60, notJson as unknown as typeof fetch)).toBeNull();
    const never = vi.fn();
    for (const e of [0, -1, 1.5, Number.NaN, 18_601]) expect(await createMeteredCredential(M_ENV, e, never as unknown as typeof fetch)).toBeNull();
    expect(await createMeteredCredential({ METERED_DOMAIN: 'evil.example', METERED_SECRET_KEY: SECRET_MARK }, 60, never as unknown as typeof fetch)).toBeNull();
    expect(never).not.toHaveBeenCalled();
  });

  it('iceServers：GET /api/v1/turn/credentials?apiKey=…；只留 urls、username、credential；格式不對或失敗 → null', async () => {
    const f = vi.fn(meteredFake());
    const list = await getMeteredIceServers(M_ENV, 'ak3', f as unknown as typeof fetch);
    expect(list).toEqual(iceFor(3).map(({ urls, username, credential }) => ({ urls, ...(username ? { username, credential } : {}) })));
    const u = new URL((f.mock.calls[0] as [string])[0]);
    expect(u.pathname).toBe('/api/v1/turn/credentials');
    expect(u.searchParams.get('apiKey')).toBe('ak3');
    expect(u.searchParams.has('secretKey')).toBe(false);
    expect(await getMeteredIceServers(M_ENV, 'ak3', meteredFake({ iceStatus: () => 401 }) as unknown as typeof fetch)).toBeNull();
    for (const body of [{}, [], [{ urls: 5 }], [{ urls: 'turn:x', username: 'u' }], [{ urls: [] }], 'x']) {
      const g = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
      expect(await getMeteredIceServers(M_ENV, 'ak1', g as unknown as typeof fetch), JSON.stringify(body)).toBeNull();
    }
  });

  it('hasTurnRelay：要有 turn: 或 turns: 而且帶帳密', () => {
    expect(hasTurnRelay(STUN_ONLY)).toBe(false);
    expect(hasTurnRelay([{ urls: 'turn:x:80' }])).toBe(false);
    expect(hasTurnRelay([{ urls: ['stun:x', 'turns:x:443'], username: 'u', credential: 'c' }])).toBe(true);
    expect(hasTurnRelay([{ urls: 'stun:x', username: 'u', credential: 'c' }])).toBe(false);
  });

  it('撤銷：每個 username 一次 DELETE（body {username}）；2xx = ok、400 = gone（Metered 找不到時回 400）、其他或網路錯誤 = failed', async () => {
    const statuses: Record<string, number> = { a: 200, b: 400, c: 500, d: 404 };
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      const name = (JSON.parse(init?.body as string) as { username: string }).username;
      if (name === 'net') throw new Error(`down ${url}`);
      return new Response(null, { status: statuses[name] ?? 200 });
    });
    expect(await revokeMeteredCredentialsDetailed(M_ENV, ['a', 'b', 'c', 'd', 'net'], f as unknown as typeof fetch)).toEqual([
      { u: 'a', result: 'ok' }, { u: 'b', result: 'gone' }, { u: 'c', result: 'failed' }, { u: 'd', result: 'failed' }, { u: 'net', result: 'failed' },
    ]);
    expect(f).toHaveBeenCalledTimes(5);
    for (const [url, init] of f.mock.calls as unknown as [string, RequestInit][]) {
      expect(init.method).toBe('DELETE');
      expect(new URL(url).pathname).toBe('/api/v1/turn/credential');
      expect(new URL(url).searchParams.get('secretKey')).toBe(SECRET_MARK);
    }
    const none = vi.fn();
    expect(await revokeMeteredCredentialsDetailed({}, ['a'], none as unknown as typeof fetch)).toEqual([]);
    expect(none).not.toHaveBeenCalled();
  });
});

describe('工作階段：每個工作階段一張、在 checked 時建立、兩端共用', () => {
  it('markChecked 建立一張；有效期涵蓋 expiresAt + 分享上限 3 小時 + 10 分鐘；重複 checked 不再建立', async () => {
    const h = mHarness();
    await created(h);
    const exp0 = (rec(h) as SessionRecord).expiresAt;
    expect(creates(h)).toHaveLength(0); // 建立工作階段時不建（未完成設定的工作階段不浪費憑證）
    expect(await h.room.markChecked(HOST_KEY, FP)).toBe(204);
    expect(creates(h)).toHaveLength(1);
    const expiry = (JSON.parse(creates(h)[0]?.init?.body as string) as { expiryInSeconds: number }).expiryInSeconds;
    expect(expiry).toBe(Math.ceil((exp0 + SHARING_TTL_MS - h.clock.t) / 1000) + METERED_MARGIN_S);
    expect(expiry).toBe(5 * 3600 + 600);
    const s = rec(h) as SessionRecord;
    expect(s.metered).toEqual({ u: 'mu1', apiKey: 'ak1', createdAt: h.clock.t, exp: h.clock.t + expiry * 1000 });
    expect(s.turnCreds).toEqual([{ u: 'mu1', exp: h.clock.t + expiry * 1000, p: 'm' }]);
    expect(s.meteredPendingAt).toBeUndefined();
    expect(await h.room.markChecked(HOST_KEY, 'b'.repeat(64))).toBe(204);
    expect(creates(h)).toHaveLength(1);
  });

  it('sender 和 viewer 拿到同一組 iceServers；turn:true、ttl、turnReadyInMs 從建立時起算，2 分鐘後省略；發放不再建立新憑證', async () => {
    const h = mHarness();
    await checked(h);
    const r1 = await h.room.issueTurn(senderReq);
    expect(r1.status).toBe(200);
    const b1 = r1.body as { iceServers: unknown[]; turn: boolean; ttl: number; turnReadyInMs?: number };
    expect(b1.turn).toBe(true);
    expect(b1.turnReadyInMs).toBe(METERED_READY_MS);
    expect(b1.ttl).toBe(5 * 3600 + 600);
    h.clock.t += 45_000;
    const b2 = (await h.room.issueTurn(viewerReq)).body as typeof b1;
    expect(b2.iceServers).toEqual(b1.iceServers);
    expect(b2.turnReadyInMs).toBe(METERED_READY_MS - 45_000);
    expect(b2.ttl).toBe(5 * 3600 + 600 - 45);
    h.clock.t += 75_000;
    const b3 = (await h.room.issueTurn(viewerReq)).body as typeof b1;
    expect(b3.turnReadyInMs).toBeUndefined();
    expect(Object.keys(b3).sort()).toEqual(['iceServers', 'ttl', 'turn']);
    expect(creates(h)).toHaveLength(1);
    expect(gets(h)).toHaveLength(3);
    expect((rec(h) as SessionRecord).senderTurnCount).toBe(1);
    expect((rec(h) as SessionRecord).viewerTurnCount).toBe(2);
    // 回應不含 apiKey、secretKey、主機名以外的任何祕密
    const text = JSON.stringify([b1, b2, b3]);
    expect(text).not.toContain(SECRET_MARK);
    expect(text).not.toContain('ak1');
    expect(text).not.toContain('apiKey');
  });

  it('checked 時建立失敗：仍回 204；第一次要 TURN 時補建，生效時間從那時起算', async () => {
    let fail = true;
    const h = mHarness({ createStatus: () => (fail ? 500 : 200) });
    await checked(h);
    expect(rec(h)?.metered).toBeUndefined();
    expect(rec(h)?.meteredPendingAt).toBeUndefined();
    fail = false;
    h.clock.t += 30_000;
    const r = await h.room.issueTurn(senderReq);
    expect(r.status).toBe(200);
    expect((r.body as { turnReadyInMs: number }).turnReadyInMs).toBe(METERED_READY_MS);
    expect(creates(h)).toHaveLength(2);
    expect(rec(h)?.metered?.createdAt).toBe(h.clock.t);
  });

  it('建立一直失敗 → 200 只有 STUN、turn:false，不計張數；取 iceServers 失敗也是 STUN', async () => {
    const h = mHarness({ createStatus: () => 503 });
    await checked(h);
    expect(await h.room.issueTurn(senderReq)).toEqual({ status: 200, body: { iceServers: STUN_ONLY, turn: false } });
    expect(rec(h)?.senderTurnCount).toBe(0);
    const h2 = mHarness({ iceStatus: () => 401 });
    await checked(h2);
    expect(await h2.room.issueTurn(viewerReq)).toEqual({ status: 200, body: { iceServers: STUN_ONLY, turn: false } });
  });

  it('另一個請求正在建立（標記未滿 15 s）→ 503 unavailable，不呼叫 Metered、不扣張數；連續多次 503 之後仍拿得到憑證（QA 12-30）', async () => {
    const h = mHarness();
    await created(h);
    const s = rec(h) as SessionRecord;
    s.state = 'checked';
    s.senderTurnCount = SENDER_TURN_CAP - 1; // 只剩 1 張：503 如果扣張數，下一次就會 capped
    s.viewerTurnCount = VIEWER_TURN_CAP - 1;
    s.meteredPendingAt = h.clock.t;
    h.state.storage.data.set(SESSION_KEY, s);
    const before = h.fetchCalls.length;
    for (let i = 0; i < 12; i++) {
      expect(await h.room.issueTurn(senderReq)).toEqual({ status: 503, body: { error: 'unavailable' } });
      expect(await h.room.issueTurn(viewerReq)).toEqual({ status: 503, body: { error: 'unavailable' } });
      h.clock.t += 1_000;
    }
    expect(h.fetchCalls.length).toBe(before);
    expect(rec(h)).toMatchObject({ senderTurnCount: SENDER_TURN_CAP - 1, viewerTurnCount: VIEWER_TURN_CAP - 1 });
    // 標記過期（建立的請求逾時或程序中斷）→ 下一次請求自己建立，拿到憑證
    h.clock.t += METERED_PENDING_MS;
    const r = await h.room.issueTurn(senderReq);
    expect(r.status).toBe(200);
    expect((r.body as { turn: boolean }).turn).toBe(true);
    expect((await h.room.issueTurn(viewerReq)).status).toBe(200);
    expect(creates(h)).toHaveLength(1);
    expect(rec(h)).toMatchObject({ senderTurnCount: SENDER_TURN_CAP, viewerTurnCount: VIEWER_TURN_CAP });
  });

  it('同時兩個請求：只建一張；另一個拿到 503（前端的 5xx 重試再要一次就拿到同一張）', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const h = mHarness({ onCreate: () => gate });
    await created(h);
    const s = rec(h) as SessionRecord;
    s.state = 'checked';
    h.state.storage.data.set(SESSION_KEY, s);
    const p1 = h.room.issueTurn(senderReq);
    await new Promise((r) => setTimeout(r, 0));
    const r2 = await h.room.issueTurn(viewerReq);
    expect(r2.status).toBe(503);
    expect(rec(h)?.viewerTurnCount).toBe(0);
    release();
    expect((await p1).status).toBe(200);
    expect(creates(h)).toHaveLength(1);
    expect((await h.room.issueTurn(viewerReq)).status).toBe(200);
  });

  it('分享中才補建：有效期只到 expiresAt（已經是硬上限）+ 10 分鐘', async () => {
    const h = mHarness();
    await sharing(h);
    const s = rec(h) as SessionRecord;
    // 模擬 checked 時建立失敗：工作階段裡沒有憑證
    delete s.metered;
    s.turnCreds = [];
    h.state.storage.data.set(SESSION_KEY, s);
    h.clock.t += 60_000;
    expect((await h.room.issueTurn({ ...senderReq, resumeSecret: SECRET })).status).toBe(200);
    const expiry = (JSON.parse(creates(h)[1]?.init?.body as string) as { expiryInSeconds: number }).expiryInSeconds;
    expect(expiry).toBe(Math.ceil((s.expiresAt - h.clock.t) / 1000) + METERED_MARGIN_S);
    expect(expiry).toBe(3 * 3600 - 60 + 600);
    // 到期點不早於分享的硬上限（expiresAt）+ 10 分鐘：分享結束之前不會被 Metered 硬切
    const m = rec(h)?.metered as NonNullable<SessionRecord['metered']>;
    expect(m.exp).toBe(s.expiresAt + METERED_MARGIN_S * 1000);
    expect(m.exp).toBeGreaterThanOrEqual(s.expiresAt + METERED_MARGIN_S * 1000);
    // 分享中 sender 斷線再重連，expiresAt 不延長（硬上限），所以這張一直涵蓋到分享結束
    expect(rec(h)?.expiresAt).toBe(s.expiresAt);
  });

  it('發放條件不變：created 的 sender、hostKey 錯的 viewer → 403；不存在 → 404；張數上限 → 429 capped', async () => {
    const h = mHarness();
    expect(await h.room.issueTurn(viewerReq)).toEqual({ status: 404, body: { error: 'not_found' } });
    await created(h);
    expect(await h.room.issueTurn(senderReq)).toEqual({ status: 403, body: { error: 'forbidden' } });
    expect(await h.room.issueTurn({ ...viewerReq, hostKey: 'f'.repeat(32) })).toEqual({ status: 403, body: { error: 'forbidden' } });
    expect(creates(h)).toHaveLength(0);
    expect(await h.room.markChecked(HOST_KEY, FP)).toBe(204);
    for (let i = 0; i < SENDER_TURN_CAP; i++) expect((await h.room.issueTurn(senderReq)).status).toBe(200);
    const n = h.fetchCalls.length;
    expect(await h.room.issueTurn(senderReq)).toEqual({ status: 429, body: { error: 'capped' } });
    expect(h.fetchCalls.length).toBe(n);
    // joined 之後 sender 要帶 resumeSecret
    await joinSender(h);
    const h2 = mHarness();
    await checked(h2);
    await joinSender(h2);
    expect((await h2.room.issueTurn(senderReq)).status).toBe(403);
    expect((await h2.room.issueTurn({ ...senderReq, resumeSecret: SECRET })).status).toBe(200);
  });

  it('HTTP 層：capped 和 IP 限速一樣帶 Retry-After；503 原樣回；回應不含 secret', async () => {
    const h = mHarness();
    const d = (issue: () => Promise<{ status: number; body: unknown }>) => ({ limiter: new MemoryRateLimiter(10, 60_000), now: () => 0, issue });
    const body = JSON.stringify(viewerReq);
    const req = () => new Request('https://sig.example/turn-credentials', { method: 'POST', body, headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.1' } });
    const capped = await handleTurnCredentials(req(), M_ENV, d(async () => ({ status: 429, body: { error: 'capped' } })));
    expect(capped.status).toBe(429);
    expect(capped.headers.get('Retry-After')).toBe('60');
    expect(await capped.json()).toEqual({ error: 'capped' });
    const un = await handleTurnCredentials(req(), M_ENV, d(async () => ({ status: 503, body: { error: 'unavailable' } })));
    expect(un.status).toBe(503);
    await checked(h);
    const ok = await handleTurnCredentials(req(), M_ENV, d(() => h.room.issueTurn(viewerReq)));
    expect(ok.status).toBe(200);
    expect(await ok.text()).not.toContain(SECRET_MARK);
  });
});

describe('撤銷（工作階段結束時，失敗照舊重試）', () => {
  it('terminate → used：DELETE 那一張；回 400 當成 gone，不重試', async () => {
    const h = mHarness({ deleteStatus: () => 400 });
    const sender = await sharing(h);
    await h.room.issueTurn(viewerReq);
    await h.send(sender, { type: 'terminate', reason: 'user_stop' });
    expect(deletes(h)).toHaveLength(1);
    expect(JSON.parse(deletes(h)[0]?.init?.body as string)).toEqual({ username: 'mu1' });
    expect(rec(h)?.state).toBe('used');
    expect(rec(h)?.metered).toBeUndefined();
    expect(rec(h)?.turnCreds).toEqual([]);
    expect(pending(h)).toBeUndefined();
    // used 之後不能再拿
    expect((await h.room.issueTurn(viewerReq)).status).toBe(403);
  });

  it('撤銷失敗：留在工作階段，刪除時再試；還失敗 → 待撤銷清單（p: m），alarm 用 Metered 重試到成功', async () => {
    let st = 500;
    const h = mHarness({ deleteStatus: () => st });
    const sender = await sharing(h);
    await h.send(sender, { type: 'terminate', reason: 'user_stop' });
    expect(deletes(h)).toHaveLength(1);
    expect(rec(h)?.turnCreds.map((c) => [c.u, c.p])).toEqual([['mu1', 'm']]);
    h.clock.t += USED_DELETE_MS;
    await h.room.alarm();
    expect(deletes(h)).toHaveLength(2);
    expect(pending(h)?.creds.map((c) => [c.u, c.p])).toEqual([['mu1', 'm']]);
    st = 200;
    h.clock.t += 60_000;
    await h.room.alarm();
    expect(deletes(h)).toHaveLength(3);
    expect(pending(h)).toBeUndefined();
    for (const c of deletes(h)) expect(JSON.parse(c.init?.body as string)).toEqual({ username: 'mu1' });
  });

  it('工作階段到期（未分享）也撤銷；建立期間工作階段結束 → 剛建好的那張立刻撤銷', async () => {
    const h = mHarness();
    await checked(h);
    h.clock.t = (rec(h) as SessionRecord).expiresAt;
    await h.room.alarm();
    expect(rec(h)).toBeUndefined();
    expect(deletes(h).map((c) => JSON.parse(c.init?.body as string))).toEqual([{ username: 'mu1' }]);

    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const h2 = mHarness({ onCreate: () => gate });
    await created(h2);
    const p = h2.room.markChecked(HOST_KEY, FP);
    await new Promise((r) => setTimeout(r, 0));
    // 建立期間：工作階段變成 used（例如另一個事件結束了它）
    const s = rec(h2) as SessionRecord;
    s.state = 'used';
    h2.state.storage.data.set(SESSION_KEY, s);
    release();
    expect(await p).toBe(204);
    expect(deletes(h2).map((c) => JSON.parse(c.init?.body as string))).toEqual([{ username: 'mu1' }]);
    expect(rec(h2)?.metered).toBeUndefined();
  });

  it('Cloudflare 發的舊憑證（沒有 p）照舊走 Cloudflare 撤銷，不送到 Metered', async () => {
    const h = makeHarness({
      env: { ...M_ENV, TURN_KEY_ID: 'kid', TURN_KEY_API_TOKEN: 'tok' },
      fetch: async (url, init) => (url.endsWith('/revoke') ? new Response(null, { status: 204 }) : meteredFake()(url, init)),
    });
    const sender = await sharing(h);
    const s = rec(h) as SessionRecord;
    s.turnCreds = [...s.turnCreds, { u: 'cf1', exp: h.clock.t + 1_000_000 }];
    h.state.storage.data.set(SESSION_KEY, s);
    await h.send(sender, { type: 'terminate', reason: 'user_stop' });
    expect(h.fetchCalls.filter((c) => c.url.endsWith('/credentials/cf1/revoke'))).toHaveLength(1);
    expect(deletes(h).map((c) => JSON.parse(c.init?.body as string))).toEqual([{ username: 'mu1' }]);
  });
});

describe('祕密不外洩（QA 12-30：標記字串在回應和 console 都是 0）', () => {
  it('整個流程（建立、發放、失敗、撤銷重試、到期）的回應和 console 都沒有 secret、apiKey、帶 query 的 URL', async () => {
    await withConsole(async (lines) => {
      let st = 500;
      const h = mHarness({ deleteStatus: () => st, iceStatus: () => 200 });
      const bodies: unknown[] = [];
      const sender = await sharing(h);
      bodies.push(await h.room.issueTurn(viewerReq), await h.room.issueTurn({ ...senderReq, resumeSecret: SECRET }), await h.room.info());
      await h.send(sender, { type: 'terminate', reason: 'user_stop' });
      h.clock.t += USED_DELETE_MS;
      await h.room.alarm();
      for (let i = 0; i < 5; i++) {
        h.clock.t += 60_000;
        await h.room.alarm();
      }
      st = 200;
      h.clock.t += 30 * 60_000;
      await h.room.alarm();
      // 網路錯誤的錯誤訊息裡帶 URL：也不能漏出來
      const hBoom = makeHarness({ env: M_ENV, fetch: async (url) => { throw new Error(`fetch failed ${url}`); } });
      await created(hBoom);
      expect(await hBoom.room.markChecked(HOST_KEY, FP)).toBe(204);
      bodies.push(await hBoom.room.issueTurn(viewerReq));
      const text = JSON.stringify(bodies) + '\n' + lines();
      expect(text).not.toContain(SECRET_MARK);
      expect(text).not.toContain('secretKey');
      expect(text).not.toContain('apiKey');
      expect(text).not.toContain('ak1');
      expect(text).not.toContain(DOMAIN);
      expect(lines()).toContain('turn_revoke_gave_up');
    });
  });
});
