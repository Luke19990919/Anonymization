// 注意：Worker 進入點只能匯出 handler 與 Durable Object class，常數請放在其他模組。
import { isSupportedDomain } from '@anon/privacy-core/session';
import { isOriginAllowed, isRole, isValidRoomId } from './protocol';
import { Room } from './room';
import { checkPasscode, passcodeShapeOk, type PasscodeEnv } from './passcode';
import { parseCheckedBody, randomHex128, readJsonObject, sha256Hex } from './session';
import { MemoryRateLimiter, corsHeaders, defaultTurnLimiter, handleTurnCredentials, json, type RateLimiterLike, type TurnEnv } from './turn';

export { Room };

export interface Env extends TurnEnv, PasscodeEnv {
  ROOMS: DurableObjectNamespace<Room>;
  /** POST /session 依 IP 限速（host-session-contract v2 §2.2 B10；wrangler.toml [[ratelimits]]） */
  SESSION_RATE_LIMITER?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
}


/** 沒有 Rate Limiting binding 時的 isolate 內備援（每個 IP 每分鐘 10 次，§6 裁定 3）。 */
const sessionFallbackLimiter = new MemoryRateLimiter(10, 60_000);

function sessionLimiter(env: Env): RateLimiterLike {
  const b = env.SESSION_RATE_LIMITER;
  return b ? { allow: async (key) => (await b.limit({ key })).success } : sessionFallbackLimiter;
}

const room = (env: Env, id: string) => env.ROOMS.get(env.ROOMS.idFromName(id));

/**
 * POST /session（§2.2）：body `{ domain, passcode }` → 201 { sessionId, hostKey, expiresAt }。
 * 通行碼（ADR-002 補充 C）：沒設定 → 503 not_configured；錯或沒帶 → 401 unauthorized（同一個 body）；每個 IP 每分鐘 5 次（每次都計，不論對錯）。
 * 比對是兩邊各做 sha256 再等長比較（hashEquals），時間和通行碼的長度、內容無關。通行碼不記錄、不回傳。
 */
async function createSession(req: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (!(await sessionLimiter(env).allow(`session:${ip}`, Date.now()))) {
    return json({ error: 'rate_limited' }, 429, { ...cors, 'Retry-After': '60' });
  }
  const body = await readJsonObject(req);
  const domain = body?.domain;
  const passcode = body?.passcode;
  if (!body || Object.keys(body).some((k) => k !== 'domain' && k !== 'passcode') || !isSupportedDomain(domain)) return json({ error: 'bad_request' }, 400, cors);
  if (!passcodeShapeOk(passcode)) return json({ error: 'bad_request' }, 400, cors);
  const gate = await checkPasscode(env, passcode, ip, Date.now());
  if (gate === 'unset') return json({ error: 'not_configured' }, 503, cors);
  if (gate === 'limited') return json({ error: 'rate_limited' }, 429, { ...cors, 'Retry-After': '60' });
  if (gate === 'denied') return json({ error: 'unauthorized' }, 401, cors);
  // sessionId 和 hostKey 都是 128-bit 隨機值；DO 只存 hostKey 的 sha256。撞號（實際上不會發生）換一個再試一次
  for (let i = 0; i < 2; i++) {
    const sessionId = randomHex128();
    const hostKey = randomHex128();
    const r = await room(env, sessionId).create(domain, await sha256Hex(hostKey));
    if (r.ok) return json({ sessionId, hostKey, expiresAt: r.expiresAt }, 201, cors);
  }
  return json({ error: 'unavailable' }, 503, cors);
}

/**
 * /session 路由的 Origin 檢查（§2.2）。有 Origin 就照 ALLOWED_ORIGINS 比對。
 * 瀏覽器發**同源的 GET** 不帶 Origin（POST 和 WebSocket 會帶），所以只有 GET /session/:id 在沒有 Origin 時看 Fetch Metadata：
 * `Sec-Fetch-Site: same-origin` 才放行；cross-site、same-site、none，以及沒有這個標頭的（非瀏覽器、不支援 Fetch Metadata 的舊瀏覽器）照擋。
 * - Sec-Fetch-Site 是頁面腳本改不了的標頭（forbidden header）。非瀏覽器的請求本來就能偽造 Origin，這裡不改變它們能做的事。
 * - 跨站讀取：放行的回應不帶 Allow-Origin，跨站的頁面讀不到。CSRF：GET 不建立狀態（C12），POST 照舊一定要 Origin。
 */
function sessionOriginOk(req: Request, env: Env, infoGet: boolean): boolean {
  const origin = req.headers.get('Origin');
  if (origin === null && infoGet && req.headers.get('Sec-Fetch-Site') === 'same-origin') return true;
  return isOriginAllowed(origin, env.ALLOWED_ORIGINS);
}

/** /session、/session/:id、/session/:id/checked（§2.2）。CORS 和 Origin 檢查照 ALLOWED_ORIGINS；POST 的 preflight 都在這裡回。 */
async function sessionRoute(req: Request, env: Env, id: string | undefined, checked: boolean): Promise<Response> {
  // 回應依 Origin 和 Sec-Fetch-Site 而不同（同源 GET 的例外）
  const cors = { ...corsHeaders(req, env), 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', Vary: 'Origin, Sec-Fetch-Site' };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (!sessionOriginOk(req, env, req.method === 'GET' && id !== undefined && !checked)) return json({ error: 'forbidden_origin' }, 403, cors);
  if (id === undefined) {
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { ...cors, Allow: 'POST, OPTIONS' });
    return createSession(req, env, cors);
  }
  if (!isValidRoomId(id)) return json({ error: 'not_found' }, 404, cors);
  if (checked) {
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { ...cors, Allow: 'POST, OPTIONS' });
    const b = parseCheckedBody(await readJsonObject(req));
    if (!b) return json({ error: 'bad_request' }, 400, cors);
    const status = await room(env, id).markChecked(b.hostKey, b.fingerprint);
    if (status === 204) return new Response(null, { status: 204, headers: { ...cors, 'Cache-Control': 'no-store' } });
    return json({ error: status === 403 ? 'forbidden' : status === 409 ? 'conflict' : 'not_found' }, status, cors);
  }
  if (req.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, { ...cors, Allow: 'GET, OPTIONS' });
  // 查詢不建立狀態（C12）：隨機 id 只會建立空的 DO，不寫入 storage
  const info = await room(env, id).info();
  return info ? json(info, 200, cors) : json({ error: 'not_found' }, 404, cors);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === '/turn-credentials') {
      return handleTurnCredentials(req, env, {
        limiter: defaultTurnLimiter(env),
        now: () => Date.now(),
        issue: (r) => room(env, r.sessionId).issueTurn(r),
      });
    }

    const sm = /^\/session(?:\/([^/]+)(\/checked)?)?$/.exec(url.pathname);
    if (sm) return sessionRoute(req, env, sm[1], sm[2] !== undefined);

    const m = /^\/room\/([^/]+)$/.exec(url.pathname);
    if (m) {
      const roomId = m[1] ?? '';
      if (!isValidRoomId(roomId)) return json({ error: 'invalid_room' }, 400);
      const role = url.searchParams.get('role');
      if (!isRole(role)) return json({ error: 'invalid_role' }, 400);
      if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return json({ error: 'expected_websocket' }, 426);
      }
      if (!isOriginAllowed(req.headers.get('Origin'), env.ALLOWED_ORIGINS)) {
        return json({ error: 'forbidden_origin' }, 403);
      }
      return room(env, roomId).fetch(req);
    }

    if (url.pathname === '/' || url.pathname === '/health') {
      return json({ ok: true, service: 'anonymization-signaling' }, 200, corsHeaders(req, env));
    }
    return json({ error: 'not_found' }, 404);
  },
} satisfies ExportedHandler<Env>;
