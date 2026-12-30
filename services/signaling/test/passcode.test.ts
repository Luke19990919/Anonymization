// 主持人通行碼（ADR-002 補充 C，PM 12-30）：POST /session 要帶通行碼；沒設定 → 503（fail-closed）；錯或沒帶 → 401；
// 每個 IP 每分鐘 5 次（每次都計）；受測者端的端點不受影響；通行碼不出現在回應和 console。
import { describe, expect, it, vi } from 'vitest';
import worker, { type Env } from '../src/index';
import { PASSCODE_MAX_CHARS, PASSCODE_MIN_CHARS, PASSCODE_RATE_LIMIT, checkPasscode, passcodeMode, passcodeShapeOk } from '../src/passcode';
import { Room } from '../src/room';
import { MemoryRateLimiter } from '../src/turn';
import { FakeState } from './fakes/do';

const ORIGIN = 'https://app.example';
/** 獨特的假通行碼標記（回應和 console grep 這個字串要是 0） */
const PASS = 'PASSMARK-qz4417-kx27nightowl';
const allow = { limit: async () => ({ success: true }) };

function makeEnv(extra: Partial<Env> = {}): Env {
  const rooms = new Map<string, Room>();
  const get = (id: string) => {
    let r = rooms.get(id);
    if (!r) {
      r = new Room(new FakeState() as unknown as DurableObjectState, {});
      r.deps = { ...r.deps, upgrade: () => ({ status: 101 }) as unknown as Response, setTimeout: () => 0 };
      rooms.set(id, r);
    }
    return r;
  };
  return {
    ALLOWED_ORIGINS: ORIGIN,
    HOST_PASSCODE: PASS,
    SESSION_RATE_LIMITER: allow,
    PASSCODE_RATE_LIMITER: allow,
    ROOMS: { idFromName: (n: string) => n, get } as unknown as Env['ROOMS'],
    ...extra,
  } as Env;
}
let ipSeq = 0;
const nextIp = () => `198.51.100.${++ipSeq}`;
const create = (env: Env, body: unknown, ip = nextIp()) =>
  worker.fetch(new Request('https://sig.example/session', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { Origin: ORIGIN, 'CF-Connecting-IP': ip, 'Content-Type': 'application/json' },
  }), env);

describe('passcodeMode：沒設定就 fail-closed', () => {
  it('16–128 字元（去掉前後空白）→ required；沒設、空白、太短、太長 → unset；ALLOW_OPEN_SESSIONS=1 只在沒設時開放', () => {
    expect(passcodeMode({ HOST_PASSCODE: PASS })).toBe('required');
    expect(passcodeMode({ HOST_PASSCODE: `  ${PASS}\n` })).toBe('required');
    expect(passcodeMode({ HOST_PASSCODE: 'a'.repeat(PASSCODE_MIN_CHARS) })).toBe('required');
    expect(passcodeMode({ HOST_PASSCODE: '通'.repeat(PASSCODE_MAX_CHARS) })).toBe('required');
    expect(passcodeMode({})).toBe('unset');
    expect(passcodeMode({ HOST_PASSCODE: '' })).toBe('unset');
    expect(passcodeMode({ HOST_PASSCODE: '   ' })).toBe('unset');
    expect(passcodeMode({ HOST_PASSCODE: 'a'.repeat(PASSCODE_MIN_CHARS - 1) })).toBe('unset');
    expect(passcodeMode({ HOST_PASSCODE: 'a'.repeat(PASSCODE_MAX_CHARS + 1) })).toBe('unset');
    expect(passcodeMode({ ALLOW_OPEN_SESSIONS: '1' })).toBe('open');
    for (const v of ['true', 'yes', '1 ', ' 1', '0', '']) expect(passcodeMode({ ALLOW_OPEN_SESSIONS: v }), JSON.stringify(v)).toBe('unset');
    // 設了通行碼就一定要通行碼；太短的通行碼不會因為 ALLOW_OPEN_SESSIONS 變成開放
    expect(passcodeMode({ HOST_PASSCODE: PASS, ALLOW_OPEN_SESSIONS: '1' })).toBe('required');
    expect(passcodeMode({ HOST_PASSCODE: 'short', ALLOW_OPEN_SESSIONS: '1' })).toBe('unset');
  });

  it('body 裡的 passcode：沒帶或 1–128 字元的非空白字串；其他 → 不合格', () => {
    for (const v of [undefined, 'x', PASS, '通'.repeat(PASSCODE_MAX_CHARS)]) expect(passcodeShapeOk(v)).toBe(true);
    for (const v of ['', '   ', 'x'.repeat(PASSCODE_MAX_CHARS + 1), 5, null, [PASS], { p: PASS }]) expect(passcodeShapeOk(v), JSON.stringify(v)).toBe(false);
  });
});

describe('POST /session 的通行碼', () => {
  it('對 → 201；錯、沒帶 → 401 unauthorized（同一個 body）；空字串、太長、非字串 → 400', async () => {
    const env = makeEnv();
    expect((await create(env, { domain: 'general', passcode: PASS })).status).toBe(201);
    expect((await create(env, { domain: 'general', passcode: ` ${PASS} ` })).status).toBe(201);
    const bodies: string[] = [];
    for (const b of [{ domain: 'general', passcode: PASS + 'x' }, { domain: 'general', passcode: PASS.slice(1) }, { domain: 'general', passcode: PASS.toLowerCase() }, { domain: 'general' }]) {
      const r = await create(env, b);
      expect(r.status, JSON.stringify(b)).toBe(401);
      expect(r.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
      bodies.push(await r.text());
    }
    expect(new Set(bodies)).toEqual(new Set(['{"error":"unauthorized"}']));
    for (const p of ['', '  ', 'x'.repeat(PASSCODE_MAX_CHARS + 1), 5, null, [PASS]]) {
      const r = await create(env, { domain: 'general', passcode: p });
      expect(r.status, JSON.stringify(p)).toBe(400);
    }
  });

  it('沒設定通行碼（或太短）→ 503 not_configured，不建立任何工作階段；ALLOW_OPEN_SESSIONS=1 才開放', async () => {
    for (const extra of [{ HOST_PASSCODE: undefined }, { HOST_PASSCODE: 'tooshort' }, { HOST_PASSCODE: undefined, ALLOW_OPEN_SESSIONS: 'true' }]) {
      const env = makeEnv(extra as Partial<Env>);
      for (const b of [{ domain: 'general' }, { domain: 'general', passcode: PASS }, { domain: 'general', passcode: 'tooshort' }]) {
        const r = await create(env, b);
        expect(r.status, JSON.stringify([extra, b])).toBe(503);
        expect(await r.json()).toEqual({ error: 'not_configured' });
      }
    }
    const open = makeEnv({ HOST_PASSCODE: undefined, ALLOW_OPEN_SESSIONS: '1' } as Partial<Env>);
    expect((await create(open, { domain: 'general' })).status).toBe(201);
    expect((await create(open, { domain: 'general', passcode: 'anything' })).status).toBe(201);
  });

  it(`通行碼限速：每個 IP 每分鐘 ${PASSCODE_RATE_LIMIT.limit} 次，對錯都計；第 ${PASSCODE_RATE_LIMIT.limit + 1} 次 429（帶 Retry-After），連正確的也擋；別的 IP 不受影響`, async () => {
    const env = makeEnv({ PASSCODE_RATE_LIMITER: undefined });
    const ip = nextIp();
    const codes: number[] = [];
    for (let i = 0; i < PASSCODE_RATE_LIMIT.limit; i++) codes.push((await create(env, { domain: 'general', passcode: i === 0 ? PASS : `wrong-${i}` }, ip)).status);
    expect(codes).toEqual([201, 401, 401, 401, 401]);
    const blocked = await create(env, { domain: 'general', passcode: PASS }, ip);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBe('60');
    expect(await blocked.json()).toEqual({ error: 'rate_limited' });
    expect((await create(env, { domain: 'general', passcode: PASS })).status).toBe(201);
  });

  it('binding 有設定時用 binding，key 是 passcode:<IP>', async () => {
    const keys: string[] = [];
    const env = makeEnv({ PASSCODE_RATE_LIMITER: { limit: async ({ key }) => { keys.push(key); return { success: false }; } } });
    const r = await create(env, { domain: 'general', passcode: PASS }, '203.0.113.5');
    expect(r.status).toBe(429);
    expect(keys).toEqual(['passcode:203.0.113.5']);
  });

  it('比對：兩邊先雜湊再等長比較（長度不同也不會提早結束）；限速器每次都被呼叫', async () => {
    const l = new MemoryRateLimiter(100, 60_000);
    const spy = vi.spyOn(l, 'allow');
    expect(await checkPasscode({ HOST_PASSCODE: PASS }, PASS, 'ip', 0, l)).toBe('ok');
    expect(await checkPasscode({ HOST_PASSCODE: PASS }, 'x', 'ip', 0, l)).toBe('denied');
    expect(await checkPasscode({ HOST_PASSCODE: PASS }, PASS + 'x'.repeat(100), 'ip', 0, l)).toBe('denied');
    expect(await checkPasscode({ HOST_PASSCODE: PASS }, undefined, 'ip', 0, l)).toBe('denied');
    expect(spy).toHaveBeenCalledTimes(4);
    expect(await checkPasscode({}, PASS, 'ip', 0, l)).toBe('unset');
    expect(spy).toHaveBeenCalledTimes(4);
  });

  it('受測者端不受影響：/checked、GET /session/:id、/turn-credentials 都不用通行碼', async () => {
    const env = makeEnv();
    const c = (await (await create(env, { domain: 'general', passcode: PASS })).json()) as { sessionId: string; hostKey: string };
    const h = { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': nextIp() };
    const ck = await worker.fetch(new Request(`https://sig.example/session/${c.sessionId}/checked`, { method: 'POST', headers: h, body: JSON.stringify({ hostKey: c.hostKey, fingerprint: 'a'.repeat(64) }) }), env);
    expect(ck.status).toBe(204);
    const g = await worker.fetch(new Request(`https://sig.example/session/${c.sessionId}`, { headers: h }), env);
    expect(g.status).toBe(200);
    const t = await worker.fetch(new Request('https://sig.example/turn-credentials', { method: 'POST', headers: h, body: JSON.stringify({ sessionId: c.sessionId, role: 'sender' }) }), env);
    expect(t.status).toBe(200);
  });

  it('通行碼不出現在任何回應和 console（對、錯、限速、沒設定、格式錯）', async () => {
    const out: string[] = [];
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => { out.push(a.map(String).join(' ')); }));
    try {
      const texts: string[] = [];
      const envs = [makeEnv(), makeEnv({ PASSCODE_RATE_LIMITER: { limit: async () => ({ success: false }) } }), makeEnv({ HOST_PASSCODE: undefined })];
      for (const env of envs) for (const p of [PASS, PASS + 'x', 'x'.repeat(PASSCODE_MAX_CHARS + 1)]) {
        const r = await create(env, { domain: 'general', passcode: p });
        texts.push(await r.text(), JSON.stringify([...r.headers]));
      }
      const all = texts.join('\n') + out.join('\n');
      expect(all).not.toContain('PASSMARK');
      expect(all).not.toContain('passcode');
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});
