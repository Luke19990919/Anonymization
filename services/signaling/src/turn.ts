// POST /turn-credentials：TURN 短效憑證（Metered 或 Cloudflare Realtime，見 turnProvider）；都沒設定時只回 STUN。
// host-session-contract v2 §2.5 B6：body {sessionId, role, hostKey?, resumeSecret?}；發不發由工作階段的 DO 依狀態決定，
// 發出去的 username 存在 DO，工作階段結束（used、到期）時撤銷（ADR-002 補充 A）。依 IP 限速、每個工作階段有張數上限。
import { isOriginAllowed } from './protocol';
import { SESSION_TTL_MS, SHARING_TTL_MS, parseTurnBody, readJsonObject, type TurnRequest } from './session';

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
  /** Metered 的 app 主機名（`<app>.metered.live`，不含 scheme 和路徑）。和 METERED_SECRET_KEY 都有、而且格式正確才走 Metered（ADR-002 補充 B）。 */
  METERED_DOMAIN?: string;
  /** Metered 的 secretKey（只在伺服器端用，不回給前端、不記錄）。 */
  METERED_SECRET_KEY?: string;
  ALLOWED_ORIGINS?: string;
  /** Workers Rate Limiting binding（wrangler.toml [[ratelimits]]）。 */
  TURN_RATE_LIMITER?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
};

// -------------------------------------------------------------------------------------------------
// Metered（ADR-002 補充 B，PM 12-30）：每個工作階段建一張、兩端共用；新憑證最多 2 分鐘才生效，到期硬切。
// secretKey 只能放在 query string，所以任何錯誤、日誌、回應都不帶 URL；apiKey 和 secretKey 都不回給前端。
// -------------------------------------------------------------------------------------------------

/** `<app>.metered.live`：只接受一層 DNS label（小寫英數和連字號），避免把 secretKey 送到別的主機。 */
const METERED_HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.metered\.live$/;
/** 新憑證生效需要的時間（Metered 文件：最多 2 分鐘）。 */
export const METERED_READY_MS = 120_000;
/** Metered 憑證有效期在工作階段最晚的結束時間之後再多留的秒數。 */
export const METERED_MARGIN_S = 600;
/**
 * Metered 憑證有效期的上限（秒）= 工作階段 2 小時 + 分享上限 3 小時 + 10 分鐘 = 18600（PM 12-30，privacy-egress 檢查）。
 * 超過就不建立（{@link createMeteredCredential} 回 null）。Cloudflare 的 {@link TURN_TTL_SECONDS} 上限不變。
 */
export const METERED_MAX_EXPIRY_S = (SESSION_TTL_MS + SHARING_TTL_MS) / 1000 + METERED_MARGIN_S;

/**
 * Metered 憑證要給多長的有效期（秒）：涵蓋工作階段最晚可能的結束時間。Metered 到期是硬切，通話中也會斷，所以不能短。
 * - 還沒分享：expiresAt（建立後 2 小時）之前隨時可能開始分享，再加分享上限 3 小時；
 * - 分享中：expiresAt 已經是硬上限。
 * 兩種都再加 {@link METERED_MARGIN_S}。
 */
export function meteredExpirySeconds(sharing: boolean, expiresAt: number, now: number): number {
  const end = sharing ? expiresAt : expiresAt + SHARING_TTL_MS;
  return Math.ceil((end - now) / 1000) + METERED_MARGIN_S;
}
/** 對 Metered 的單次呼叫逾時（毫秒）；markChecked 的回應最多因此多慢這麼久。 */
export const METERED_TIMEOUT_MS = 5_000;
/** 建立中的標記多久之後視為失效（呼叫逾時 + 餘裕），之後的請求可以再試一次。 */
export const METERED_PENDING_MS = 15_000;
/** 建立憑證時給 Metered 的 label（固定字串，不含工作階段 ID）。 */
export const METERED_LABEL = 'anonymization-session';

/** 用哪一家：Metered 的兩個祕密都有而且主機名合法 → metered；否則 Cloudflare 的兩個祕密都有 → cloudflare；都沒有 → null（只回 STUN）。 */
export function turnProvider(env: TurnEnv): 'metered' | 'cloudflare' | null {
  if (meteredHost(env)) return 'metered';
  if (env.TURN_KEY_ID && env.TURN_KEY_API_TOKEN) return 'cloudflare';
  return null;
}

/** 合法的 Metered 主機名，或 null（沒設定、沒有 secretKey、格式不對）。 */
export function meteredHost(env: TurnEnv): string | null {
  const d = (env.METERED_DOMAIN ?? '').trim().toLowerCase();
  if (!env.METERED_SECRET_KEY || !METERED_HOST_RE.test(d)) return null;
  return d;
}

/** 一張 Metered 憑證在 DO 裡的紀錄（不回給前端）。password 不存：每次發放時用 apiKey 向 Metered 取 iceServers。 */
export type MeteredCred = { u: string; apiKey: string; createdAt: number; exp: number };

const okStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 512;

async function meteredFetch(fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<Response | null> {
  try {
    return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(METERED_TIMEOUT_MS) });
  } catch {
    // 錯誤物件可能帶 URL（含 secretKey）：丟掉，不往外傳
    return null;
  }
}

/**
 * 建立一張 Metered 憑證（POST /api/v1/turn/credential?secretKey=…）。失敗、逾時、回應格式不對 → null。
 * 回傳 username 和 apiKey（password 不留）；createdAt／exp 由呼叫端依回應時間填。
 */
export async function createMeteredCredential(
  env: TurnEnv,
  expiryInSeconds: number,
  fetchImpl: typeof fetch = fetch,
): Promise<{ u: string; apiKey: string } | null> {
  const host = meteredHost(env);
  if (!host || !Number.isInteger(expiryInSeconds) || expiryInSeconds <= 0 || expiryInSeconds > METERED_MAX_EXPIRY_S) return null;
  const res = await meteredFetch(fetchImpl, `https://${host}/api/v1/turn/credential?secretKey=${encodeURIComponent(env.METERED_SECRET_KEY ?? '')}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiryInSeconds, label: METERED_LABEL }),
  });
  if (!res || !res.ok) return null;
  try {
    const b = (await res.json()) as { username?: unknown; apiKey?: unknown };
    return okStr(b.username) && okStr(b.apiKey) ? { u: b.username, apiKey: b.apiKey } : null;
  } catch {
    return null;
  }
}

const isUrls = (v: unknown): v is string | string[] =>
  (typeof v === 'string' && v.length > 0 && v.length <= 512) || (Array.isArray(v) && v.length > 0 && v.length <= 16 && v.every((x) => typeof x === 'string' && x.length > 0 && x.length <= 512));

/**
 * 用憑證的 apiKey 取 iceServers（GET /api/v1/turn/credentials?apiKey=…）。只留 {urls, username, credential} 三個欄位；
 * 失敗、逾時、格式不對、空陣列 → null。
 */
export async function getMeteredIceServers(env: TurnEnv, apiKey: string, fetchImpl: typeof fetch = fetch): Promise<IceServer[] | null> {
  const host = meteredHost(env);
  if (!host) return null;
  const res = await meteredFetch(fetchImpl, `https://${host}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`, { method: 'GET' });
  if (!res || !res.ok) return null;
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return null;
  }
  if (!Array.isArray(body) || body.length === 0 || body.length > 16) return null;
  const out: IceServer[] = [];
  for (const e of body as Record<string, unknown>[]) {
    if (typeof e !== 'object' || e === null || !isUrls(e.urls)) return null;
    const s: IceServer = { urls: e.urls };
    if (e.username !== undefined || e.credential !== undefined) {
      if (!okStr(e.username) || !okStr(e.credential)) return null;
      s.username = e.username;
      s.credential = e.credential;
    }
    out.push(s);
  }
  return out;
}

/**
 * Metered 模式 /turn-credentials 的 200 body：`{ iceServers, turn, ttl?, turnReadyInMs? }`（前端 12-30 談定）。
 * ttl = 憑證剩下的秒數；turnReadyInMs = 還要多久生效（0–{@link METERED_READY_MS}，已生效就省略）。turn:false 時兩個都不帶。
 */
export function meteredIceBody(list: IceServer[], cred: Pick<MeteredCred, 'createdAt' | 'exp'>, now: number): { iceServers: IceServer[]; turn: boolean; ttl?: number; turnReadyInMs?: number } {
  const turn = hasTurnRelay(list);
  const readyIn = Math.min(METERED_READY_MS, Math.max(0, cred.createdAt + METERED_READY_MS - now));
  return {
    iceServers: list,
    turn,
    ...(turn ? { ttl: Math.max(0, Math.floor((cred.exp - now) / 1000)) } : {}),
    ...(turn && readyIn > 0 ? { turnReadyInMs: Math.ceil(readyIn) } : {}),
  };
}

/** 清單裡有沒有可用的中繼：scheme 是 turn: 或 turns:，而且帶 username 和 credential。 */
export function hasTurnRelay(list: readonly IceServer[]): boolean {
  return list.some((s) => !!s.username && !!s.credential && (Array.isArray(s.urls) ? s.urls : [s.urls]).some((u) => /^turns?:/i.test(u)));
}

/**
 * 撤銷 Metered 憑證（DELETE /api/v1/turn/credential?secretKey=…，body {username}），逐張回傳結果：
 * 2xx = ok；400（Metered 找不到 username 時回 400，不是 404）= gone；其他狀態或網路錯誤 = failed（要重試）。
 * 沒有設定 Metered → 空陣列（不呼叫）。
 */
export async function revokeMeteredCredentialsDetailed(env: TurnEnv, usernames: readonly string[], fetchImpl: typeof fetch = fetch): Promise<RevokeResult[]> {
  const host = meteredHost(env);
  if (!host || usernames.length === 0) return [];
  const url = `https://${host}/api/v1/turn/credential?secretKey=${encodeURIComponent(env.METERED_SECRET_KEY ?? '')}`;
  const out: RevokeResult[] = [];
  for (const u of usernames) {
    const res = await meteredFetch(fetchImpl, url, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u }) });
    out.push({ u, result: !res ? 'failed' : res.ok ? 'ok' : res.status === 400 ? 'gone' : 'failed' });
  }
  return out;
}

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

/** DO 的回覆（index.ts 經 RPC 呼叫 Room.issueTurn）。body 已經是要回給用戶端的 JSON。 */
export type TurnIssueResult = { status: number; body: unknown };

export type TurnDeps = {
  limiter: RateLimiterLike;
  now: () => number;
  /** 交給工作階段的 DO 決定發不發（index.ts：env.ROOMS.get(idFromName(sessionId)).issueTurn(req)） */
  issue: (req: TurnRequest) => Promise<TurnIssueResult>;
};

const fallbackLimiter = new MemoryRateLimiter();

export function defaultTurnLimiter(env: TurnEnv): RateLimiterLike {
  const binding = env.TURN_RATE_LIMITER;
  return binding ? { allow: async (key) => (await binding.limit({ key })).success } : fallbackLimiter;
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

/** 回應裡的 TURN username（去重）。只存在 DO storage，用來撤銷；不記錄。 */
export function turnUsernames(list: readonly IceServer[]): string[] {
  return [...new Set(list.map((s) => s.username).filter((u): u is string => typeof u === 'string' && u.length > 0 && u.length <= 512))];
}

/** 一張憑證的撤銷結果：ok = Cloudflare 回 2xx；gone = 404（已經過期或撤銷過，不用重試）；failed = 其他狀態或網路錯誤（要重試）。 */
export type RevokeResult = { u: string; result: 'ok' | 'gone' | 'failed' };

/**
 * 撤銷 TURN 憑證（Cloudflare Realtime：POST /v1/turn/keys/:keyId/credentials/:username/revoke），逐張回傳結果。
 * 沒有設定 TURN → 空陣列（不呼叫 Cloudflare，全部當成不用撤銷）。不記錄任何值。
 */
export async function revokeTurnCredentialsDetailed(env: TurnEnv, usernames: readonly string[], fetchImpl: typeof fetch = fetch): Promise<RevokeResult[]> {
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN || usernames.length === 0) return [];
  const out: RevokeResult[] = [];
  for (const u of usernames) {
    const url = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.TURN_KEY_ID)}/credentials/${encodeURIComponent(u)}/revoke`;
    try {
      const res = await fetchImpl(url, { method: 'POST', headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}` } });
      out.push({ u, result: res.ok ? 'ok' : res.status === 404 ? 'gone' : 'failed' });
    } catch {
      out.push({ u, result: 'failed' });
    }
  }
  return out;
}

/** 回傳撤銷失敗、之後要重試的 username（{@link revokeTurnCredentialsDetailed} 的 failed）；沒有設定 TURN → 全部當成不用撤銷。 */
export async function revokeTurnCredentials(env: TurnEnv, usernames: readonly string[], fetchImpl: typeof fetch = fetch): Promise<string[]> {
  return (await revokeTurnCredentialsDetailed(env, usernames, fetchImpl)).filter((r) => r.result === 'failed').map((r) => r.u);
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

/** body 上限：{"sessionId":32 hex,"role":"viewer","hostKey":32 hex} 約 110 bytes。 */
export const MAX_TURN_BODY_BYTES = 256;

/** /turn-credentials 處理函式（POST，body 見 {@link TurnRequest}）；deps 可注入，方便測試。 */
export async function handleTurnCredentials(req: Request, env: TurnEnv, deps: TurnDeps): Promise<Response> {
  const cors = corsHeaders(req, env);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  // 只接受 POST，sessionId 和憑證都放在 JSON body（ADR-002 §1、契約 §2.5 B7：不得出現在 URL）
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, { ...cors, Allow: 'POST, OPTIONS' });
  if (!isOriginAllowed(req.headers.get('Origin'), env.ALLOWED_ORIGINS)) {
    return json({ error: 'forbidden_origin' }, 403, cors);
  }
  const body = parseTurnBody(await readJsonObject(req, MAX_TURN_BODY_BYTES));
  if (body === null) return json({ error: 'bad_request' }, 400, cors);
  const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (!(await deps.limiter.allow(`turn:${ip}`, deps.now()))) {
    return json({ error: 'rate_limited' }, 429, { ...cors, 'Retry-After': '60' });
  }
  const r = await deps.issue(body);
  return json(r.body, r.status, r.status === 429 ? { ...cors, 'Retry-After': '60' } : cors);
}
