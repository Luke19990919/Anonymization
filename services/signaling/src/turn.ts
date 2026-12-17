// GET /turn-credentials?room=<roomId>：Cloudflare Realtime TURN 短效憑證；未設定時只回 STUN。
// ADR-002 §4：只對格式正確的 roomId 發放、依 IP 限速。TTL 11400 秒（3 小時分享上限 ＋ 10 分鐘，ADR-002 補充 A）。
import { isOriginAllowed, isValidRoomId } from './protocol';

export type IceServer = { urls: string | string[]; username?: string; credential?: string };

export const STUN_ONLY: IceServer[] = [{ urls: ['stun:stun.cloudflare.com:3478'] }];
/**
 * 憑證有效期（秒）。瀏覽器在通話中用原本的憑證更新 TURN allocation，沒有中途換憑證的機制，所以有效期要涵蓋整次分享
 * （Cloudflare TURN 的建議：ttl 大於最長的通話）。600 秒會讓走中繼的連線在 10–20 分鐘後斷掉（ADR-002 補充 A）。
 */
export const TURN_TTL_SECONDS = 11_400;
/** 每個 IP 每分鐘最多幾次（沒有 Rate Limiting binding 時的記憶體內備援值）。 */
export const TURN_RATE_LIMIT = { limit: 10, periodMs: 60_000 };

export type TurnEnv = {
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
  ALLOWED_ORIGINS?: string;
  /** Workers Rate Limiting binding（wrangler.toml [[ratelimits]]）。 */
  TURN_RATE_LIMITER?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
};

export interface RateLimiterLike {
  allow(key: string, now: number): Promise<boolean>;
}

/** isolate 內的備援限速（不跨 isolate／機房，只是最後一道保險）。 */
export class MemoryRateLimiter implements RateLimiterLike {
  private hits = new Map<string, { start: number; count: number }>();
  constructor(
    private readonly limit = TURN_RATE_LIMIT.limit,
    private readonly periodMs = TURN_RATE_LIMIT.periodMs,
  ) {}
  async allow(key: string, now: number): Promise<boolean> {
    const h = this.hits.get(key);
    if (!h || now - h.start >= this.periodMs) {
      if (this.hits.size > 10_000) this.hits.clear();
      this.hits.set(key, { start: now, count: 1 });
      return true;
    }
    h.count += 1;
    return h.count <= this.limit;
  }
}

export type TurnDeps = {
  fetch: typeof fetch;
  limiter: RateLimiterLike;
  now: () => number;
};

const fallbackLimiter = new MemoryRateLimiter();

export function defaultTurnDeps(env: TurnEnv): TurnDeps {
  const binding = env.TURN_RATE_LIMITER;
  return {
    fetch: (...a) => fetch(...a),
    limiter: binding
      ? { allow: async (key) => (await binding.limit({ key })).success }
      : fallbackLimiter,
    now: () => Date.now(),
  };
}

export async function getIceServers(
  env: TurnEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<{ iceServers: IceServer[]; turn: boolean; ttl?: number }> {
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) {
    return { iceServers: STUN_ONLY, turn: false };
  }
  const url = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(
    env.TURN_KEY_ID,
  )}/credentials/generate-ice-servers`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ttl: TURN_TTL_SECONDS }),
    });
  } catch {
    return { iceServers: STUN_ONLY, turn: false };
  }
  if (!res.ok) {
    // 取不到 TURN 時退回 STUN，不把錯誤細節回給前端
    return { iceServers: STUN_ONLY, turn: false };
  }
  const body = (await res.json()) as { iceServers?: IceServer | IceServer[] };
  const list = Array.isArray(body.iceServers) ? body.iceServers : body.iceServers ? [body.iceServers] : [];
  if (list.length === 0) return { iceServers: STUN_ONLY, turn: false };
  return { iceServers: list, turn: true, ttl: TURN_TTL_SECONDS };
}

export function corsHeaders(req: Request, env: TurnEnv): Record<string, string> {
  const origin = req.headers.get('Origin');
  const h: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
  if (!(env.ALLOWED_ORIGINS ?? '').trim()) h['Access-Control-Allow-Origin'] = '*';
  else if (origin && isOriginAllowed(origin, env.ALLOWED_ORIGINS)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

export function json(body: unknown, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
  });
}

/** body 上限：{"room":"<32 hex>"} 只需要約 45 bytes。 */
export const MAX_TURN_BODY_BYTES = 256;

/** 從 JSON body 讀 room；body 不是物件、room 不是合法字串、或格式錯誤 → null。 */
async function readRoom(req: Request): Promise<string | null> {
  let text: string;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (text.length > MAX_TURN_BODY_BYTES) return null;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const room = (body as { room?: unknown }).room;
  return typeof room === 'string' && isValidRoomId(room) ? room : null;
}

/** /turn-credentials 處理函式（POST，body {"room": "<32 hex>"}）；env 與 deps 可注入，方便測試。 */
export async function handleTurnCredentials(
  req: Request,
  env: TurnEnv,
  deps: TurnDeps = defaultTurnDeps(env),
): Promise<Response> {
  const cors = corsHeaders(req, env);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  // contracts v0.4：只接受 POST，roomId 放在 JSON body（ADR-002 §1：roomId 不得出現在 URL）
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { ...cors, Allow: 'POST, OPTIONS' });
  if (!isOriginAllowed(req.headers.get('Origin'), env.ALLOWED_ORIGINS)) {
    return json({ error: 'forbidden_origin' }, 403, cors);
  }
  const room = await readRoom(req);
  if (room === null) return json({ error: 'invalid_room' }, 400, cors);
  const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (!(await deps.limiter.allow(`turn:${ip}`, deps.now()))) {
    return json({ error: 'rate_limited' }, 429, { ...cors, 'Retry-After': '60' });
  }
  return json(await getIceServers(env, deps.fetch), 200, cors);
}
