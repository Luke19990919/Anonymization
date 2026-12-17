// ADR-002 §4 與補充 A：/turn-credentials 發的 TURN 憑證 TTL 不得超過 11400 秒（3 小時分享上限 ＋ 10 分鐘）。
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './helpers.ts';

const TURN = join(REPO_ROOT, 'services/signaling/src/turn.ts');
const MAX_TTL_SECONDS = 11_400;
type GetIceServers = (env: Record<string, string>, fetchImpl: typeof fetch) => Promise<unknown>;
const mod = existsSync(TURN)
  ? ((await import(TURN)) as { TURN_TTL_SECONDS?: number; getIceServers?: GetIceServers })
  : undefined;

describe.skipIf(!mod)('services/signaling TURN credentials (ADR-002 §4)', () => {
  it.skipIf(mod?.TURN_TTL_SECONDS === undefined)(`TURN_TTL_SECONDS <= ${MAX_TTL_SECONDS}`, () => {
    expect(mod!.TURN_TTL_SECONDS).toBeLessThanOrEqual(MAX_TTL_SECONDS);
  });

  it.skipIf(!mod?.getIceServers)(`requests credentials from Cloudflare with ttl <= ${MAX_TTL_SECONDS}`, async () => {
    let ttl: number | undefined;
    const fakeFetch = (async (_url: unknown, init?: RequestInit) => {
      ttl = (JSON.parse(String(init?.body ?? '{}')) as { ttl?: number }).ttl;
      return new Response(JSON.stringify({ iceServers: [{ urls: ['turn:turn.example.test:3478'], username: 'u', credential: 'c' }] }));
    }) as typeof fetch;
    await mod!.getIceServers!({ TURN_KEY_ID: 'test-key-id', TURN_KEY_API_TOKEN: 'test-token' }, fakeFetch);
    expect(ttl).toBeDefined();
    expect(ttl!).toBeLessThanOrEqual(MAX_TTL_SECONDS);
  });
});

/**
 * /turn-credentials 行為測試（contracts v0.4 §3、ADR-002 §1／§4）：
 *   POST，body 為 { "room": "<32 hex>" }；格式錯誤 400；超過限速 429；roomId 不得出現在 URL。
 * 全部用注入的假 fetch／假時鐘／記憶體限速器，不連網。
 */
type TurnEnv = Record<string, unknown>;
type Limiter = { allow(key: string, now: number): Promise<boolean> };
type TurnModule = {
  handleTurnCredentials?: (req: Request, env: TurnEnv, deps?: { fetch: typeof fetch; limiter: Limiter; now: () => number }) => Promise<Response>;
  MemoryRateLimiter?: new (limit?: number, periodMs?: number) => Limiter;
  TURN_RATE_LIMIT?: { limit: number; periodMs: number };
};
const tm = mod as TurnModule | undefined;
const ORIGIN = 'https://app.example.test';
const ROOM = '0123456789abcdef0123456789abcdef';

function harness() {
  let upstreamCalls = 0;
  let clock = 1_000_000;
  const fakeFetch = (async () => {
    upstreamCalls += 1;
    return new Response(JSON.stringify({ iceServers: [{ urls: ['turn:turn.example.test:3478'], username: 'u', credential: 'c' }] }));
  }) as typeof fetch;
  const limit = tm?.TURN_RATE_LIMIT?.limit ?? 10;
  const periodMs = tm?.TURN_RATE_LIMIT?.periodMs ?? 60_000;
  const deps = { fetch: fakeFetch, limiter: new tm!.MemoryRateLimiter!(limit, periodMs), now: () => clock };
  const env: TurnEnv = { TURN_KEY_ID: 'test-key-id', TURN_KEY_API_TOKEN: 'test-token', ALLOWED_ORIGINS: ORIGIN };
  const post = (body: string, ip = '198.51.100.7', url = 'https://sig.example.test/turn-credentials') =>
    tm!.handleTurnCredentials!(new Request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'CF-Connecting-IP': ip },
      body,
    }), env, deps);
  return {
    post, env, deps, limit, periodMs,
    upstream: () => upstreamCalls,
    advance: (ms: number) => { clock += ms; },
  };
}

describe.skipIf(!tm?.handleTurnCredentials || !tm?.MemoryRateLimiter)('/turn-credentials behaviour (contracts v0.4, ADR-002 §1/§4)', () => {
  it('POST with a valid 128-bit room returns 200 with ICE servers, no-store, and no room echo', async () => {
    const h = harness();
    const res = await h.post(JSON.stringify({ room: ROOM }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('no-store');
    const text = await res.text();
    expect(text).not.toContain(ROOM);
    expect((JSON.parse(text) as { iceServers?: unknown[] }).iceServers?.length).toBeGreaterThan(0);
  });

  it('GET with ?room= in the URL is refused (room ID must never be in a URL)', async () => {
    const h = harness();
    const res = await tm!.handleTurnCredentials!(new Request(`https://sig.example.test/turn-credentials?room=${ROOM}`, {
      method: 'GET', headers: { Origin: ORIGIN, 'CF-Connecting-IP': '198.51.100.7' },
    }), h.env, h.deps);
    expect([400, 405]).toContain(res.status);
    expect(h.upstream()).toBe(0);
  });

  describe('room format → 400, and no TURN credentials are minted', () => {
    const bad: Array<[string, string]> = [
      ['missing room', JSON.stringify({})],
      ['empty string', JSON.stringify({ room: '' })],
      ['31 hex chars', JSON.stringify({ room: ROOM.slice(1) })],
      ['33 hex chars', JSON.stringify({ room: ROOM + 'a' })],
      ['uppercase hex', JSON.stringify({ room: ROOM.toUpperCase() })],
      ['non-hex characters', JSON.stringify({ room: 'g'.repeat(32) })],
      ['UUID with dashes', JSON.stringify({ room: '01234567-89ab-cdef-0123-456789abcdef' })],
      ['number instead of string', JSON.stringify({ room: 1234 })],
      ['array', JSON.stringify({ room: [ROOM] })],
      ['path traversal', JSON.stringify({ room: `../${ROOM}` })],
      ['invalid JSON body', '{room:'],
      ['JSON array body', JSON.stringify([{ room: ROOM }])],
    ];
    for (const [name, body] of bad) {
      it(name, async () => {
        const h = harness();
        const res = await h.post(body);
        expect(res.status).toBe(400);
        expect(h.upstream()).toBe(0);
      });
    }
  });

  it('rate limit per IP: requests beyond the limit get 429 with Retry-After and do not call Cloudflare', async () => {
    const h = harness();
    const body = JSON.stringify({ room: ROOM });
    for (let i = 0; i < h.limit; i++) expect((await h.post(body)).status).toBe(200);
    const blocked = await h.post(body);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(h.upstream()).toBe(h.limit);
  });

  it('rate limit is keyed by client IP (another IP is unaffected)', async () => {
    const h = harness();
    const body = JSON.stringify({ room: ROOM });
    for (let i = 0; i <= h.limit; i++) await h.post(body, '198.51.100.7');
    expect((await h.post(body, '203.0.113.9')).status).toBe(200);
  });

  it('rate limit window resets after the period', async () => {
    const h = harness();
    const body = JSON.stringify({ room: ROOM });
    for (let i = 0; i <= h.limit; i++) await h.post(body);
    expect((await h.post(body)).status).toBe(429);
    h.advance(h.periodMs);
    expect((await h.post(body)).status).toBe(200);
  });

  it('rotating the room ID does not bypass the IP limit', async () => {
    const h = harness();
    for (let i = 0; i < h.limit; i++) await h.post(JSON.stringify({ room: ROOM }));
    const other = 'f'.repeat(32);
    expect((await h.post(JSON.stringify({ room: other }))).status).toBe(429);
  });
});
