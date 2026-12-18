import { describe, expect, it, vi } from 'vitest';
import {
  MemoryRateLimiter,
  STUN_ONLY,
  TURN_TTL_SECONDS,
  getIceServers,
  handleTurnCredentials,
  revokeTurnCredentials,
  revokeTurnCredentialsDetailed,
  turnUsernames,
  type TurnDeps,
  type TurnIssueResult,
} from '../src/turn';
import type { TurnRequest } from '../src/session';

const SID = '0123456789abcdef0123456789abcdef';
const HOST_KEY = 'fedcba9876543210fedcba9876543210';
const servers = [{ urls: ['turn:turn.cloudflare.com:3478'], username: 'u', credential: 'c' }];
const okFetch = () => vi.fn(async () => new Response(JSON.stringify({ iceServers: servers }), { status: 201 }));
/** DO 的替身：記下收到的請求，回固定結果 */
const issuer = (r: TurnIssueResult = { status: 200, body: { iceServers: servers, turn: true, ttl: TURN_TTL_SECONDS } }) => vi.fn(async (_q: TurnRequest) => r);
const deps = (over: Partial<TurnDeps> = {}): TurnDeps => ({
  limiter: new MemoryRateLimiter(2, 60_000),
  now: () => 0,
  issue: issuer(),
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
const viewerBody = (o: Record<string, unknown> = {}) => JSON.stringify({ sessionId: SID, role: 'viewer', hostKey: HOST_KEY, ...o });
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

describe('turnUsernames、revokeTurnCredentials（ADR-002 補充 A：工作階段結束時撤銷）', () => {
  it('取出 username、去重、略過沒有 username 的 STUN', () => {
    expect(turnUsernames([{ urls: 'stun:x' }, { urls: ['turn:a'], username: 'u1', credential: 'c' }, { urls: ['turns:a'], username: 'u1', credential: 'c' }])).toEqual(['u1']);
  });

  it('逐一 POST revoke；404 當成已完成；其他失敗回傳要重試的', async () => {
    const f = vi.fn(async (url: string) => new Response(null, { status: url.includes('/bad/') ? 500 : url.includes('/gone/') ? 404 : 204 }));
    const failed = await revokeTurnCredentials(env, ['ok', 'gone', 'bad', 'a/b'], f as unknown as typeof fetch);
    expect(failed).toEqual(['bad']);
    const urls = f.mock.calls.map((c) => c[0]);
    expect(urls).toContain('https://rtc.live.cloudflare.com/v1/turn/keys/kid/credentials/ok/revoke');
    // username 編碼後放進路徑
    expect(urls).toContain('https://rtc.live.cloudflare.com/v1/turn/keys/kid/credentials/a%2Fb/revoke');
    const boom = vi.fn(async () => {
      throw new Error('net');
    });
    expect(await revokeTurnCredentials(env, ['x'], boom as unknown as typeof fetch)).toEqual(['x']);
    // 沒有設定 TURN：不用撤銷、不呼叫
    const none = vi.fn();
    expect(await revokeTurnCredentials({}, ['x'], none as unknown as typeof fetch)).toEqual([]);
    expect(none).not.toHaveBeenCalled();
  });

  it('逐張結果：2xx = ok、404 = gone、其他或網路錯誤 = failed；沒有設定 TURN → 空陣列、不呼叫（PM 12-18：撤銷成功的 log）', async () => {
    let calls = 0;
    const f = vi.fn(async (url: string) => {
      calls += 1;
      if (url.includes('/net/')) throw new Error('net');
      return new Response(null, { status: url.includes('/bad/') ? 500 : url.includes('/gone/') ? 404 : url.includes('/acc/') ? 202 : 204 });
    });
    expect(await revokeTurnCredentialsDetailed(env, ['ok', 'acc', 'gone', 'bad', 'net'], f as unknown as typeof fetch)).toEqual([
      { u: 'ok', result: 'ok' }, { u: 'acc', result: 'ok' }, { u: 'gone', result: 'gone' }, { u: 'bad', result: 'failed' }, { u: 'net', result: 'failed' },
    ]);
    expect(calls).toBe(5);
    const none = vi.fn();
    expect(await revokeTurnCredentialsDetailed({}, ['x'], none as unknown as typeof fetch)).toEqual([]);
    expect(none).not.toHaveBeenCalled();
  });
});

describe('handleTurnCredentials（POST，host-session v2 §2.5 B6）', () => {
  it('格式錯的 body → 400 bad_request，不交給 DO', async () => {
    const d = deps();
    for (const body of ['', '{room:', '[]', 'null', '"x"', JSON.stringify({ room: SID }), JSON.stringify({ sessionId: SID }), viewerBody({ sessionId: SID.toUpperCase() }), viewerBody({ role: 'host' }), viewerBody({ hostKey: 'abc' }), viewerBody({ resumeSecret: 5 }), viewerBody({ pad: 'x' }), viewerBody({ hostKey: HOST_KEY + 'x'.repeat(300) })]) {
      const res = await handleTurnCredentials(req(body), env, d);
      expect(res.status, body.slice(0, 40)).toBe(400);
      expect(await res.json()).toEqual({ error: 'bad_request' });
    }
    expect(d.issue).not.toHaveBeenCalled();
  });

  it('合法的 body 交給工作階段的 DO，原樣回它的結果；回應不含 sessionId', async () => {
    const d = deps();
    const res = await handleTurnCredentials(req(viewerBody()), env, d);
    expect(d.issue).toHaveBeenCalledWith({ sessionId: SID, role: 'viewer', hostKey: HOST_KEY });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const text = await res.text();
    expect(text).not.toContain(SID);
    expect(JSON.parse(text)).toMatchObject({ turn: true, ttl: 11_400 });
    // viewer 沒帶 hostKey 不是格式錯：交給 DO（DO 回 403）
    const d2 = deps({ issue: issuer({ status: 403, body: { error: 'forbidden' } }) });
    const r2 = await handleTurnCredentials(req(JSON.stringify({ sessionId: SID, role: 'viewer' }), '192.0.2.2'), env, d2);
    expect(r2.status).toBe(403);
    expect(await r2.json()).toEqual({ error: 'forbidden' });
  });

  it('DO 回 429（每個工作階段的上限）→ 帶 Retry-After', async () => {
    const res = await handleTurnCredentials(req(viewerBody(), '192.0.2.3'), env, deps({ issue: issuer({ status: 429, body: { error: 'rate_limited' } }) }));
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('60');
  });

  it('refuses GET (even with ?sessionId=) with 405 and never calls the DO', async () => {
    const d = deps();
    const res = await handleTurnCredentials(new Request(`https://sig.example/turn-credentials?sessionId=${SID}`, { headers: { 'CF-Connecting-IP': '192.0.2.1' } }), env, d);
    expect(res.status).toBe(405);
    expect(res.headers.get('Allow')).toBe('POST, OPTIONS');
    expect(d.issue).not.toHaveBeenCalled();
  });

  it('preflight allows POST with Content-Type', async () => {
    const res = await handleTurnCredentials(new Request('https://sig.example/turn-credentials', { method: 'OPTIONS' }), env, deps());
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Methods')).toBe('POST, OPTIONS');
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('Content-Type');
  });

  it('rate-limits per IP before asking the DO', async () => {
    const d = deps();
    const codes = [];
    for (let i = 0; i < 3; i++) codes.push((await handleTurnCredentials(req(viewerBody()), env, d)).status);
    expect(codes).toEqual([200, 200, 429]);
    expect(d.issue).toHaveBeenCalledTimes(2);
    expect((await handleTurnCredentials(req(viewerBody(), '198.51.100.7'), env, d)).status).toBe(200);
  });

  it('enforces Origin allow-list', async () => {
    const e = { ...env, ALLOWED_ORIGINS: 'https://app.example' };
    const bad = req(viewerBody(), '192.0.2.9', { headers: { Origin: 'https://evil.example' } });
    const r = await handleTurnCredentials(bad, e, deps());
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({ error: 'forbidden_origin' });
    expect(r.headers.get('Access-Control-Allow-Origin')).toBeNull();
    const good = req(viewerBody(), '192.0.2.9', { headers: { Origin: 'https://app.example' } });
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
