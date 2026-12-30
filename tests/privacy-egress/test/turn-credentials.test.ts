// ADR-002 §4、補充 A／B：/turn-credentials 發的 TURN 憑證有效期有上限（Cloudflare 11400 秒 = 3 小時分享上限 ＋ 10 分鐘；
// Metered 18600 秒 = 工作階段 2 小時 ＋ 分享 3 小時 ＋ 10 分鐘），工作階段結束時撤銷。
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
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

  // QA 12-17：上面兩條只看 turn.ts。工作階段的 DO 發憑證時也必須走 getIceServers（同一個 TURN_TTL_SECONDS），
  // 其他檔案不能自己呼叫 Cloudflare 的 generate 端點、也不能自己帶 ttl，否則上限檢查看不到。
  it('every credential request goes through turn.ts (no other file calls generate-ice-servers or sets a ttl)', () => {
    const dir = join(REPO_ROOT, 'services/signaling/src');
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
    const src = Object.fromEntries(files.map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
    expect(files.filter((f) => src[f]!.includes('generate-ice-servers'))).toEqual(['turn.ts']);
    expect(files.filter((f) => f !== 'turn.ts' && /\bttl\b\s*:/.test(src[f]!))).toEqual([]);
    if (src['room.ts']) expect(src['room.ts']).toMatch(/\bgetIceServers\(/);
  });
});

/**
 * Metered（ADR-002 補充 B，PM 12-30）：每個工作階段一張、兩端共用，Metered 到期是硬切，所以有效期要涵蓋整個工作階段，
 * 上限 = 工作階段 2 小時 + 分享上限 3 小時 + 10 分鐘 = 18600 秒。Cloudflare 的 11400 秒上限（上面）不變。
 * 只有 turn.ts 能呼叫 metered.live、決定 expiryInSeconds；createMeteredCredential 超過上限就拒絕（不呼叫 Metered）。
 */
const MAX_METERED_EXPIRY_SECONDS = 2 * 3600 + 3 * 3600 + 600;
type MeteredModule = {
  METERED_MAX_EXPIRY_S?: number;
  createMeteredCredential?: (env: Record<string, string>, expiryInSeconds: number, fetchImpl: typeof fetch) => Promise<unknown>;
  meteredExpirySeconds?: (sharing: boolean, expiresAt: number, now: number) => number;
};
const mm = mod as MeteredModule | undefined;
const METERED_ENV = { METERED_DOMAIN: 'qz4417.metered.live', METERED_SECRET_KEY: 'test-metered-secret' };

describe.skipIf(!mm?.createMeteredCredential)('services/signaling Metered credentials (ADR-002 addendum B)', () => {
  it(`METERED_MAX_EXPIRY_S <= ${MAX_METERED_EXPIRY_SECONDS}`, () => {
    expect(mm!.METERED_MAX_EXPIRY_S).toBeDefined();
    expect(mm!.METERED_MAX_EXPIRY_S!).toBeLessThanOrEqual(MAX_METERED_EXPIRY_SECONDS);
  });

  it(`createMeteredCredential refuses expiryInSeconds > ${MAX_METERED_EXPIRY_SECONDS} without calling Metered; at the cap it sends exactly that`, async () => {
    const seen: number[] = [];
    const fakeFetch = (async (_url: unknown, init?: RequestInit) => {
      seen.push((JSON.parse(String(init?.body ?? '{}')) as { expiryInSeconds: number }).expiryInSeconds);
      return new Response(JSON.stringify({ username: 'u', password: 'p', apiKey: 'k' }));
    }) as typeof fetch;
    for (const e of [MAX_METERED_EXPIRY_SECONDS + 1, 86_400, 30 * 86_400]) expect(await mm!.createMeteredCredential!(METERED_ENV, e, fakeFetch)).toBeNull();
    expect(seen).toEqual([]);
    expect(await mm!.createMeteredCredential!(METERED_ENV, Math.min(MAX_METERED_EXPIRY_SECONDS, mm!.METERED_MAX_EXPIRY_S ?? 0), fakeFetch)).not.toBeNull();
    expect(seen.every((e) => e <= MAX_METERED_EXPIRY_SECONDS)).toBe(true);
  });

  it('the expiry the DO asks for stays within the cap in the worst case (a fresh session, 2 h left)', () => {
    const now = 1_000_000;
    expect(mm!.meteredExpirySeconds!(false, now + 2 * 3600_000, now)).toBeLessThanOrEqual(MAX_METERED_EXPIRY_SECONDS);
    expect(mm!.meteredExpirySeconds!(true, now + 3 * 3600_000, now)).toBeLessThanOrEqual(MAX_METERED_EXPIRY_SECONDS);
  });

  it('only turn.ts talks to metered.live or sets expiryInSeconds', () => {
    const dir = join(REPO_ROOT, 'services/signaling/src');
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
    const src = Object.fromEntries(files.map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
    expect(files.filter((f) => f !== 'turn.ts' && /metered\.live|\/api\/v\d+\/turn\//.test(src[f]!))).toEqual([]);
    expect(files.filter((f) => f !== 'turn.ts' && /\bexpiryInSeconds\b\s*:/.test(src[f]!))).toEqual([]);
    if (src['room.ts']) expect(src['room.ts']).toMatch(/\bmeteredExpirySeconds\(/);
  });
});

/**
 * /turn-credentials 行為測試（host-session-contract v2 §2.5 B6、ADR-002 §1／§4）：
 *   POST，body 為 { sessionId: "<32 hex>", role, hostKey?, resumeSecret? }；格式錯誤 400；超過限速 429；
 *   sessionId 和憑證都不得出現在 URL。發不發由工作階段的 DO 決定（deps.issue），這裡只看 Worker 端的關卡：
 *   格式錯、限速、GET 都不會走到 DO，也就不會發出任何 TURN 憑證。
 * 全部用注入的假 DO／假時鐘／記憶體限速器，不連網。
 */
type TurnEnv = Record<string, unknown>;
type Limiter = { allow(key: string, now: number): Promise<boolean> };
type TurnReq = { sessionId: string; role: string; hostKey?: string; resumeSecret?: string };
type TurnModule = {
  handleTurnCredentials?: (req: Request, env: TurnEnv, deps: { limiter: Limiter; now: () => number; issue: (r: TurnReq) => Promise<{ status: number; body: unknown }> }) => Promise<Response>;
  MemoryRateLimiter?: new (limit?: number, periodMs?: number) => Limiter;
  TURN_RATE_LIMIT?: { limit: number; periodMs: number };
};
const tm = mod as TurnModule | undefined;
const ORIGIN = 'https://app.example.test';
const SID = '0123456789abcdef0123456789abcdef';
const HOST_KEY = 'fedcba9876543210fedcba9876543210';
const RESUME_SECRET = '0f1e2d3c4b5a69788796a5b4c3d2e1f0';
const senderBody = (sessionId: unknown = SID) => JSON.stringify({ sessionId, role: 'sender' });

const OK_RESULT = { status: 200, body: { iceServers: [{ urls: ['turn:turn.example.test:3478'], username: 'u', credential: 'c' }], turn: true } };

function harness(result: { status: number; body: unknown } = OK_RESULT) {
  let issued = 0;
  let clock = 1_000_000;
  const issue = async () => {
    issued += 1;
    return result;
  };
  const limit = tm?.TURN_RATE_LIMIT?.limit ?? 10;
  const periodMs = tm?.TURN_RATE_LIMIT?.periodMs ?? 60_000;
  const deps = { limiter: new tm!.MemoryRateLimiter!(limit, periodMs), now: () => clock, issue };
  const env: TurnEnv = { TURN_KEY_ID: 'test-key-id', TURN_KEY_API_TOKEN: 'test-token', ALLOWED_ORIGINS: ORIGIN };
  const post = (body: string, ip = '198.51.100.7', url = 'https://sig.example.test/turn-credentials', origin = ORIGIN) =>
    tm!.handleTurnCredentials!(new Request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, 'CF-Connecting-IP': ip },
      body,
    }), env, deps);
  return {
    post, env, deps, limit, periodMs,
    issued: () => issued,
    advance: (ms: number) => { clock += ms; },
  };
}

describe.skipIf(!tm?.handleTurnCredentials || !tm?.MemoryRateLimiter)('/turn-credentials behaviour (host-session v2 §2.5 B6, ADR-002 §1/§4)', () => {
  it('POST with a valid body returns 200 with ICE servers, no-store, and echoes neither the sessionId nor the hostKey', async () => {
    const h = harness();
    const res = await h.post(JSON.stringify({ sessionId: SID, role: 'viewer', hostKey: HOST_KEY }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('no-store');
    const text = await res.text();
    expect(text).not.toContain(SID);
    expect(text).not.toContain(HOST_KEY);
    expect((JSON.parse(text) as { iceServers?: unknown[] }).iceServers?.length).toBeGreaterThan(0);
  });

  it('GET with ?sessionId= or ?room= in the URL is refused (IDs must never be in a URL)', async () => {
    const h = harness();
    for (const q of [`sessionId=${SID}&role=sender`, `room=${SID}`]) {
      const res = await tm!.handleTurnCredentials!(new Request(`https://sig.example.test/turn-credentials?${q}`, {
        method: 'GET', headers: { Origin: ORIGIN, 'CF-Connecting-IP': '198.51.100.7' },
      }), h.env, h.deps);
      expect([400, 405]).toContain(res.status);
    }
    expect(h.issued()).toBe(0);
  });

  describe('body format → 400, and no TURN credentials are minted', () => {
    const bad: Array<[string, string]> = [
      ['missing sessionId', JSON.stringify({ role: 'sender' })],
      ['missing role', JSON.stringify({ sessionId: SID })],
      ['old v0.4 body { room }', JSON.stringify({ room: SID })],
      ['empty string', senderBody('')],
      ['31 hex chars', senderBody(SID.slice(1))],
      ['33 hex chars', senderBody(SID + 'a')],
      ['uppercase hex', senderBody(SID.toUpperCase())],
      ['non-hex characters', senderBody('g'.repeat(32))],
      ['UUID with dashes', senderBody('01234567-89ab-cdef-0123-456789abcdef')],
      ['number instead of string', senderBody(1234)],
      ['array', senderBody([SID])],
      ['path traversal', senderBody(`../${SID}`)],
      ['unknown role', JSON.stringify({ sessionId: SID, role: 'admin' })],
      ['malformed hostKey', JSON.stringify({ sessionId: SID, role: 'viewer', hostKey: 'xyz' })],
      ['malformed resumeSecret', JSON.stringify({ sessionId: SID, role: 'sender', resumeSecret: 'xyz' })],
      ['resumeSecret of 64 hex (that is the resumeHash length, never sent here)', JSON.stringify({ sessionId: SID, role: 'sender', resumeSecret: 'a'.repeat(64) })],
      ['smuggled field', JSON.stringify({ sessionId: SID, role: 'sender', frame: 'AAAA' })],
      ['invalid JSON body', '{sessionId:'],
      ['JSON array body', JSON.stringify([{ sessionId: SID, role: 'sender' }])],
    ];
    for (const [name, body] of bad) {
      it(name, async () => {
        const h = harness();
        const res = await h.post(body);
        expect(res.status).toBe(400);
        expect(h.issued()).toBe(0);
      });
    }
  });

  it('Origin not on the allow-list → 403 forbidden_origin, checked before the DO', async () => {
    const h = harness();
    const res = await h.post(senderBody(), '198.51.100.7', undefined, 'https://evil.example.test');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden_origin' });
    expect(h.issued()).toBe(0);
  });

  for (const refusal of [{ status: 403, body: { error: 'forbidden' } }, { status: 404, body: { error: 'not_found' } }]) {
    it(`a ${refusal.status} from the DO is passed through as-is: no credentials, no IDs, no-store`, async () => {
      const h = harness(refusal);
      const res = await h.post(JSON.stringify({ sessionId: SID, role: 'viewer', hostKey: HOST_KEY }));
      expect(res.status).toBe(refusal.status);
      expect(res.headers.get('Cache-Control')).toContain('no-store');
      const text = await res.text();
      expect(JSON.parse(text)).toEqual(refusal.body);
      for (const s of ['iceServers', 'username', 'credential', SID, HOST_KEY]) expect(text).not.toContain(s);
    });
  }

  it('a sender with resumeSecret gets 200 and the secret is not echoed', async () => {
    const h = harness();
    const res = await h.post(JSON.stringify({ sessionId: SID, role: 'sender', resumeSecret: RESUME_SECRET }));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(RESUME_SECRET);
    expect(text).not.toContain(SID);
  });

  it('rate limit per IP: requests beyond the limit get 429 with Retry-After and never reach the DO', async () => {
    const h = harness();
    const body = senderBody();
    for (let i = 0; i < h.limit; i++) expect((await h.post(body)).status).toBe(200);
    const blocked = await h.post(body);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(h.issued()).toBe(h.limit);
  });

  it('rate limit is keyed by client IP (another IP is unaffected)', async () => {
    const h = harness();
    const body = senderBody();
    for (let i = 0; i <= h.limit; i++) await h.post(body, '198.51.100.7');
    expect((await h.post(body, '203.0.113.9')).status).toBe(200);
  });

  it('rate limit window resets after the period', async () => {
    const h = harness();
    const body = senderBody();
    for (let i = 0; i <= h.limit; i++) await h.post(body);
    expect((await h.post(body)).status).toBe(429);
    h.advance(h.periodMs);
    expect((await h.post(body)).status).toBe(200);
  });

  it('rotating the session ID does not bypass the IP limit', async () => {
    const h = harness();
    for (let i = 0; i < h.limit; i++) await h.post(senderBody());
    expect((await h.post(senderBody('f'.repeat(32)))).status).toBe(429);
  });
});
