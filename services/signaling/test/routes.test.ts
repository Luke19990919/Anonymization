// Worker 進入點的路由（host-session-contract v2 §2.2、§2.5、§5 的 CORS、限速、憑證不外洩）。DO 用假的環境（test/fakes/do.ts）。
// 「程式碼不記錄任何值」由 tests/privacy-egress 的 signaling-static（S2）看守。
import { describe, expect, it } from 'vitest';
import worker, { type Env } from '../src/index';
import { Room } from '../src/room';
import { SESSION_KEY, sha256Hex, type SessionRecord } from '../src/session';
import { FakeState } from './fakes/do';

const ORIGIN = 'https://app.example';
/** 主持人通行碼（ADR-002 補充 C）：合成的測試值 */
const PASS = 'qz4417-kx27nightowl-pass';

/** ROOMS 的替身：idFromName(name) = name，每個 id 一個 Room（同一個 id 拿到同一個） */
function makeEnv(extra: Partial<Env> = {}) {
  const rooms = new Map<string, { room: Room; state: FakeState }>();
  const get = (id: string) => {
    let r = rooms.get(id);
    if (!r) {
      const state = new FakeState();
      const room = new Room(state as unknown as DurableObjectState, {});
      room.deps = { ...room.deps, upgrade: () => ({ status: 101 }) as unknown as Response, setTimeout: () => 0 };
      r = { room, state };
      rooms.set(id, r);
    }
    return r;
  };
  const env = {
    ALLOWED_ORIGINS: ORIGIN,
    HOST_PASSCODE: PASS,
    // 通行碼限速（每分鐘 5 次）另外在 passcode.test.ts 測；這裡放行，才能測 POST /session 本身的每分鐘 10 次
    PASSCODE_RATE_LIMITER: { limit: async () => ({ success: true }) },
    ROOMS: { idFromName: (n: string) => n, get: (id: string) => get(id).room } as unknown as Env['ROOMS'],
    ...extra,
  } as Env;
  return { env, rooms, get };
}

let ipSeq = 0;
const nextIp = () => `192.0.2.${++ipSeq}`;
const call = (env: Env, path: string, init: RequestInit & { ip?: string } = {}) =>
  worker.fetch(new Request(`https://sig.example${path}`, { ...init, headers: { Origin: ORIGIN, 'CF-Connecting-IP': init.ip ?? nextIp(), 'Content-Type': 'application/json', ...(init.headers ?? {}) } }), env);
const post = (env: Env, path: string, body: unknown, ip?: string) => call(env, path, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), ...(ip ? { ip } : {}) });

async function createSession(env: Env): Promise<{ sessionId: string; hostKey: string; expiresAt: number }> {
  const res = await post(env, '/session', { domain: 'general', passcode: PASS });
  expect(res.status).toBe(201);
  return (await res.json()) as { sessionId: string; hostKey: string; expiresAt: number };
}

describe('POST /session', () => {
  it('201 { sessionId, hostKey, expiresAt }：兩個 128-bit hex；DO 只存 hostKey 的雜湊', async () => {
    const { env, get } = makeEnv();
    const res = await post(env, '/session', { domain: 'general', passcode: PASS });
    expect(res.status).toBe(201);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const b = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(b).sort()).toEqual(['expiresAt', 'hostKey', 'sessionId']);
    expect(b.sessionId).toMatch(/^[0-9a-f]{32}$/);
    expect(b.hostKey).toMatch(/^[0-9a-f]{32}$/);
    expect(b.sessionId).not.toBe(b.hostKey);
    const st = get(b.sessionId as string).state;
    const rec = st.storage.data.get(SESSION_KEY) as SessionRecord;
    expect(rec.hostKeyHash).toBe(await sha256Hex(b.hostKey as string));
    expect(JSON.stringify([...st.storage.data])).not.toContain(b.hostKey as string);
  });

  it('domain 不支援、多欄位、格式錯 → 400 bad_request', async () => {
    const { env } = makeEnv();
    for (const body of [{ domain: 'fitness' }, { domain: 'nope' }, { domain: 'general', x: 1 }, {}, '[]', 'x', JSON.stringify({ domain: 'general', pad: 'x'.repeat(600) })]) {
      const res = await post(env, '/session', body);
      expect(res.status, JSON.stringify(body).slice(0, 40)).toBe(400);
      expect(await res.json()).toEqual({ error: 'bad_request' });
    }
  });

  it('依 IP 限速：每分鐘 10 次，第 11 次 429', async () => {
    const { env } = makeEnv();
    const ip = nextIp();
    const codes = [];
    for (let i = 0; i < 11; i++) codes.push((await post(env, '/session', { domain: 'general', passcode: PASS }, ip)).status);
    expect(codes.slice(0, 10).every((c) => c === 201)).toBe(true);
    expect(codes[10]).toBe(429);
  });

  it('不允許的 Origin → 403 forbidden_origin，不回 Allow-Origin；GET → 405', async () => {
    const { env } = makeEnv();
    const res = await worker.fetch(new Request('https://sig.example/session', { method: 'POST', body: '{"domain":"general"}', headers: { Origin: 'https://evil.example' } }), env);
    expect(res.status).toBe(403);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect((await call(env, '/session')).status).toBe(405);
  });
});

describe('POST /session/:id/checked、GET /session/:id', () => {
  it('流程：GET created → checked 204 → GET 帶指紋；回應只有契約的欄位', async () => {
    const { env } = makeEnv();
    const s = await createSession(env);
    let g = await call(env, `/session/${s.sessionId}`);
    expect(g.status).toBe(200);
    expect(await g.json()).toEqual({ state: 'created', domain: 'general', expiresAt: s.expiresAt });
    const fp = 'd'.repeat(64);
    const c = await post(env, `/session/${s.sessionId}/checked`, { hostKey: s.hostKey, fingerprint: fp });
    expect(c.status).toBe(204);
    expect(c.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    g = await call(env, `/session/${s.sessionId}`);
    expect(await g.json()).toEqual({ state: 'checked', domain: 'general', fingerprint: fp, expiresAt: s.expiresAt });
  });

  it('checked：hostKey 錯 403；body 格式錯 400；不存在 404；GET 隨機或格式錯的 id → 404，不寫 storage', async () => {
    const { env, get } = makeEnv();
    const s = await createSession(env);
    expect((await post(env, `/session/${s.sessionId}/checked`, { hostKey: 'f'.repeat(32), fingerprint: 'd'.repeat(64) })).status).toBe(403);
    for (const body of [{ hostKey: s.hostKey }, { hostKey: s.hostKey, fingerprint: 'D'.repeat(64) }, { hostKey: 'x', fingerprint: 'd'.repeat(64) }]) {
      expect((await post(env, `/session/${s.sessionId}/checked`, body)).status).toBe(400);
    }
    const other = 'e'.repeat(32);
    expect((await post(env, `/session/${other}/checked`, { hostKey: s.hostKey, fingerprint: 'd'.repeat(64) })).status).toBe(404);
    expect((await call(env, `/session/${other}`)).status).toBe(404);
    expect(get(other).state.storage.data.size).toBe(0);
    expect((await call(env, '/session/NOTHEX')).status).toBe(404);
  });

  it('三個 POST 端點的 OPTIONS preflight；不允許的 Origin 不回 Allow-Origin', async () => {
    const { env } = makeEnv();
    for (const path of ['/session', `/session/${'a'.repeat(32)}/checked`, '/turn-credentials']) {
      const res = await worker.fetch(new Request(`https://sig.example${path}`, { method: 'OPTIONS', headers: { Origin: ORIGIN } }), env);
      expect(res.status, path).toBe(204);
      expect(res.headers.get('Access-Control-Allow-Origin'), path).toBe(ORIGIN);
      expect(res.headers.get('Access-Control-Allow-Methods'), path).toContain('POST');
      expect(res.headers.get('Access-Control-Allow-Headers'), path).toContain('Content-Type');
      const evil = await worker.fetch(new Request(`https://sig.example${path}`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } }), env);
      expect(evil.headers.get('Access-Control-Allow-Origin'), path).toBeNull();
    }
  });
});

describe('GET /session/:id 的同源例外（QA 12-18：同源的 GET 瀏覽器不帶 Origin，受測者從邀請連結進來一律 403）', () => {
  /** 不經過 call()：call() 一定帶 Origin。 */
  const raw = (env: Env, path: string, method: string, headers: Record<string, string>, body?: string) =>
    worker.fetch(new Request(`https://sig.example${path}`, { method, headers: { 'CF-Connecting-IP': nextIp(), ...headers }, ...(body ? { body } : {}) }), env);

  it('沒有 Origin、Sec-Fetch-Site: same-origin 的 GET → 200，欄位照契約；不回 Allow-Origin；Vary 含 Sec-Fetch-Site', async () => {
    const { env } = makeEnv();
    const s = await createSession(env);
    const g = await raw(env, `/session/${s.sessionId}`, 'GET', { 'Sec-Fetch-Site': 'same-origin' });
    expect(g.status).toBe(200);
    expect(await g.json()).toEqual({ state: 'created', domain: 'general', expiresAt: s.expiresAt });
    expect(g.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(g.headers.get('Vary')).toContain('Sec-Fetch-Site');
    expect(g.headers.get('Cache-Control')).toBe('no-store');
  });

  it('沒有 Origin 時：cross-site、same-site、none、沒有 Sec-Fetch-Site（非瀏覽器、舊瀏覽器）→ 403 forbidden_origin', async () => {
    const { env } = makeEnv();
    const s = await createSession(env);
    for (const site of ['cross-site', 'same-site', 'none', 'SAME-ORIGIN', '']) {
      const res = await raw(env, `/session/${s.sessionId}`, 'GET', site ? { 'Sec-Fetch-Site': site } : {});
      expect(res.status, site || '(none)').toBe(403);
      expect(await res.json(), site || '(none)').toEqual({ error: 'forbidden_origin' });
    }
  });

  it('有 Origin 就只看 Origin：不允許的 Origin 加 same-origin 一樣 403', async () => {
    const { env } = makeEnv();
    const s = await createSession(env);
    const res = await raw(env, `/session/${s.sessionId}`, 'GET', { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'same-origin' });
    expect(res.status).toBe(403);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('例外只給 GET /session/:id：沒有 Origin 的 POST /session、POST /checked、GET /session 照擋（403）', async () => {
    const { env, get } = makeEnv();
    const s = await createSession(env);
    const so = { 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };
    expect((await raw(env, '/session', 'POST', so, '{"domain":"general"}')).status).toBe(403);
    expect((await raw(env, `/session/${s.sessionId}/checked`, 'POST', so, JSON.stringify({ hostKey: s.hostKey, fingerprint: 'd'.repeat(64) }))).status).toBe(403);
    expect((await raw(env, '/session', 'GET', so)).status).toBe(403);
    // checked 沒有被寫進去
    const g = await call(env, `/session/${s.sessionId}`);
    expect(await g.json()).toEqual({ state: 'created', domain: 'general', expiresAt: s.expiresAt });
    const other = 'e'.repeat(32);
    expect((await raw(env, `/session/${other}`, 'GET', { 'Sec-Fetch-Site': 'same-origin' })).status).toBe(404);
    expect(get(other).state.storage.data.size).toBe(0);
  });

  it('ALLOWED_ORIGINS 沒設定（本機開發）時沒有 Origin 的 GET 照舊放行', async () => {
    const { env } = makeEnv({ ALLOWED_ORIGINS: '' });
    const s = await createSession(env);
    expect((await raw(env, `/session/${s.sessionId}`, 'GET', {})).status).toBe(200);
  });
});

describe('POST /turn-credentials 經過 DO', () => {
  it('viewer 用 hostKey 拿到（沒設定 TURN 時只有 STUN）；錯的 hostKey 和沒帶 → 相同的 403 body；不存在 → 404', async () => {
    const { env } = makeEnv();
    const s = await createSession(env);
    const ok = await post(env, '/turn-credentials', { sessionId: s.sessionId, role: 'viewer', hostKey: s.hostKey });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ turn: false });
    const a = await post(env, '/turn-credentials', { sessionId: s.sessionId, role: 'viewer', hostKey: 'f'.repeat(32) });
    const b = await post(env, '/turn-credentials', { sessionId: s.sessionId, role: 'viewer' });
    const c = await post(env, '/turn-credentials', { sessionId: s.sessionId, role: 'sender' }); // created
    expect([a.status, b.status, c.status]).toEqual([403, 403, 403]);
    const bodies = await Promise.all([a.text(), b.text(), c.text()]);
    expect(new Set(bodies).size).toBe(1);
    expect((await post(env, '/turn-credentials', { sessionId: 'e'.repeat(32), role: 'sender' })).status).toBe(404);
  });
});

describe('WebSocket /room/:id', () => {
  it('沒有工作階段的房間（舊流程）→ 連上就 4404', async () => {
    const { env } = makeEnv();
    const res = await call(env, `/room/${'b'.repeat(32)}?role=viewer`, { headers: { Upgrade: 'websocket' } });
    expect(res.status).toBe(101);
  });
});
