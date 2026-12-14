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
const req = (q: string, ip = '192.0.2.1', init: RequestInit = {}) =>
  new Request(`https://sig.example/turn-credentials${q}`, { ...init, headers: { 'CF-Connecting-IP': ip, ...(init.headers ?? {}) } });
const env = { TURN_KEY_ID: 'kid', TURN_KEY_API_TOKEN: 'tok' };

describe('getIceServers', () => {
  it('returns STUN only without TURN env', async () => {
    const f = vi.fn();
    expect(await getIceServers({}, f as unknown as typeof fetch)).toEqual({ iceServers: STUN_ONLY, turn: false });
    expect(f).not.toHaveBeenCalled();
  });

  it('requests 600s credentials when configured', async () => {
    const f = okFetch();
    const r = await getIceServers(env, f as unknown as typeof fetch);
    expect(r).toEqual({ iceServers: servers, turn: true, ttl: 600 });
    expect(TURN_TTL_SECONDS).toBe(600);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/turn/keys/kid/credentials/generate-ice-servers');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(JSON.parse(init.body as string)).toEqual({ ttl: 600 });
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

describe('handleTurnCredentials', () => {
  it('rejects missing or malformed roomId without calling upstream', async () => {
    const d = deps();
    for (const q of ['', '?room=abc', '?room=0123456789ABCDEF0123456789ABCDEF', `?room=${ROOM}x`]) {
      const res = await handleTurnCredentials(req(q), env, d);
      expect(res.status).toBe(400);
    }
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it('issues credentials for a valid roomId', async () => {
    const res = await handleTurnCredentials(req(`?room=${ROOM}`), env, deps());
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toMatchObject({ turn: true, ttl: 600 });
  });

  it('rate-limits per IP', async () => {
    const d = deps();
    const codes = [];
    for (let i = 0; i < 3; i++) codes.push((await handleTurnCredentials(req(`?room=${ROOM}`), env, d)).status);
    expect(codes).toEqual([200, 200, 429]);
    // 另一個 IP 不受影響
    expect((await handleTurnCredentials(req(`?room=${ROOM}`, '198.51.100.7'), env, d)).status).toBe(200);
  });

  it('enforces Origin allow-list and method', async () => {
    const e = { ...env, ALLOWED_ORIGINS: 'https://app.example' };
    const bad = req(`?room=${ROOM}`, '192.0.2.9', { headers: { Origin: 'https://evil.example' } });
    expect((await handleTurnCredentials(bad, e, deps())).status).toBe(403);
    const good = req(`?room=${ROOM}`, '192.0.2.9', { headers: { Origin: 'https://app.example' } });
    const res = await handleTurnCredentials(good, e, deps());
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example');
    expect((await handleTurnCredentials(req(`?room=${ROOM}`, '192.0.2.9', { method: 'POST' }), env, deps())).status).toBe(405);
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
