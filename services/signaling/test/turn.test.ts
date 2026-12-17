import { describe, expect, it, vi } from 'vitest';
import {
  MemoryRateLimiter,
  STUN_ONLY,
  TURN_TTL_SECONDS,
  getIceServers,
  handleTurnCredentials,
  type TurnDeps,
} from '../src/turn';

const ROOM = '0123456789abcdef0123456789abcdef';
const servers = [{ urls: ['turn:turn.cloudflare.com:3478'], username: 'u', credential: 'c' }];
const okFetch = () => vi.fn(async () => new Response(JSON.stringify({ iceServers: servers }), { status: 201 }));
const deps = (over: Partial<TurnDeps> = {}): TurnDeps => ({
  fetch: okFetch() as unknown as typeof fetch,
  limiter: new MemoryRateLimiter(2, 60_000),
  now: () => 0,
  ...over,
});
/** POST /turn-credentials，body 為 JSON 字串（或任意字串，用來測錯誤格式） */
const req = (body: string, ip = '192.0.2.1', init: RequestInit = {}) =>
  new Request('https://sig.example/turn-credentials', {
    method: 'POST',
    body,
    ...init,
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...(init.headers ?? {}) },
  });
const roomBody = (room: unknown = ROOM) => JSON.stringify({ room });
const env = { TURN_KEY_ID: 'kid', TURN_KEY_API_TOKEN: 'tok' };

describe('getIceServers', () => {
  it('returns STUN only without TURN env', async () => {
    const f = vi.fn();
    expect(await getIceServers({}, f as unknown as typeof fetch)).toEqual({ iceServers: STUN_ONLY, turn: false });
    expect(f).not.toHaveBeenCalled();
  });

  it('requests credentials that outlive the 3 h share limit when configured (ADR-002 addendum A)', async () => {
    const f = okFetch();
    const r = await getIceServers(env, f as unknown as typeof fetch);
    expect(r).toEqual({ iceServers: servers, turn: true, ttl: 11_400 });
    expect(TURN_TTL_SECONDS).toBe(11_400);
    // 分享上限 3 小時：有效期必須更長，否則走中繼的連線會在分享中途斷掉
    expect(TURN_TTL_SECONDS).toBeGreaterThan(3 * 60 * 60);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/turn/keys/kid/credentials/generate-ice-servers');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(JSON.parse(init.body as string)).toEqual({ ttl: 11_400 });
  });

  it('falls back to STUN when upstream fails or throws', async () => {
    const bad = vi.fn(async () => new Response('err', { status: 500 }));
    expect(await getIceServers(env, bad as unknown as typeof fetch)).toEqual({ iceServers: STUN_ONLY, turn: false });
    const boom = vi.fn(async () => {
      throw new Error('net');
    });
    expect(await getIceServers(env, boom as unknown as typeof fetch)).toEqual({ iceServers: STUN_ONLY, turn: false });
  });
});

describe('handleTurnCredentials (POST, contracts v0.4)', () => {
  it('rejects malformed bodies and roomIds with 400 without calling upstream', async () => {
    const d = deps();
    for (const body of ['', '{room:', '[]', 'null', '"x"', roomBody(''), roomBody('abc'), roomBody(ROOM.toUpperCase()), roomBody(`${ROOM}x`), roomBody(123), roomBody([ROOM]), JSON.stringify({ room: ROOM, pad: 'x'.repeat(300) })]) {
      const res = await handleTurnCredentials(req(body), env, d);
      expect(res.status, body.slice(0, 40)).toBe(400);
    }
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it('issues credentials for a valid roomId in the body, without echoing it', async () => {
    const res = await handleTurnCredentials(req(roomBody()), env, deps());
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const text = await res.text();
    expect(text).not.toContain(ROOM);
    expect(JSON.parse(text)).toMatchObject({ turn: true, ttl: 11_400 });
  });

  it('refuses GET (even with ?room=) with 405 and never calls upstream', async () => {
    const d = deps();
    const res = await handleTurnCredentials(new Request(`https://sig.example/turn-credentials?room=${ROOM}`, { headers: { 'CF-Connecting-IP': '192.0.2.1' } }), env, d);
    expect(res.status).toBe(405);
    expect(res.headers.get('Allow')).toBe('POST, OPTIONS');
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it('preflight allows POST with Content-Type', async () => {
    const res = await handleTurnCredentials(new Request('https://sig.example/turn-credentials', { method: 'OPTIONS' }), env, deps());
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Methods')).toBe('POST, OPTIONS');
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('Content-Type');
  });

  it('rate-limits per IP', async () => {
    const d = deps();
    const codes = [];
    for (let i = 0; i < 3; i++) codes.push((await handleTurnCredentials(req(roomBody()), env, d)).status);
    expect(codes).toEqual([200, 200, 429]);
    // 另一個 IP 不受影響
    expect((await handleTurnCredentials(req(roomBody(), '198.51.100.7'), env, d)).status).toBe(200);
  });

  it('enforces Origin allow-list', async () => {
    const e = { ...env, ALLOWED_ORIGINS: 'https://app.example' };
    const bad = req(roomBody(), '192.0.2.9', { headers: { Origin: 'https://evil.example' } });
    expect((await handleTurnCredentials(bad, e, deps())).status).toBe(403);
    const good = req(roomBody(), '192.0.2.9', { headers: { Origin: 'https://app.example' } });
    const res = await handleTurnCredentials(good, e, deps());
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example');
  });
});

describe('MemoryRateLimiter', () => {
  it('resets after the period', async () => {
    const l = new MemoryRateLimiter(1, 1000);
    expect(await l.allow('a', 0)).toBe(true);
    expect(await l.allow('a', 500)).toBe(false);
    expect(await l.allow('a', 1000)).toBe(true);
  });
});
