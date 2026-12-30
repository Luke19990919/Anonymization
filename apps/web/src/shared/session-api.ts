/**
 * 工作階段端點的客戶端（host-session-contract v2 §2.2）。
 * - 憑證（hostKey）一律放在 JSON body，不放 URL（§2.5 B7）。sessionId 在路徑上，和 `/room/:id` 相同（契約核准的做法）。
 * - 回應嚴格驗證形狀；任何不符合契約的回應都當成 `bad_response`（呼叫端 fail-closed：不放行、不產生連結）。
 * - 不記錄任何值（§2.8）。
 */
import { signalingHttpUrl } from './config';
import { SESSION_ID_RE } from './session-link';

export type SessionState = 'created' | 'checked' | 'joined' | 'sharing' | 'used';
export type SessionInfo = { state: SessionState; domain: string; fingerprint: string | null; expiresAt: number | null };
/**
 * bad_request：伺服器回 400（body 格式錯、domain 不支援、fingerprint 不是 64 hex；核心 B1 12-17）。
 * unauthorized：POST /session 的主持人通行碼錯誤或沒帶（401，兩種情況伺服器回應相同；核心 12-30）。
 * not_configured：伺服器沒有設定主持人通行碼（POST /session 回 503 {"error":"not_configured"}）。
 */
export type SessionApiError = 'not_found' | 'forbidden' | 'conflict' | 'rate_limited' | 'bad_request' | 'unauthorized' | 'not_configured' | 'bad_response' | 'network';
export type Result<T> = { ok: true; value: T } | { ok: false; error: SessionApiError };

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
const HEX32 = /^[0-9a-f]{32}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const STATES: readonly SessionState[] = ['created', 'checked', 'joined', 'sharing', 'used'];

function statusError(status: number): SessionApiError {
  if (status === 400) return 'bad_request';
  if (status === 401) return 'unauthorized';
  if (status === 404) return 'not_found';
  if (status === 403) return 'forbidden';
  if (status === 409) return 'conflict';
  if (status === 429) return 'rate_limited';
  return 'bad_response';
}

/**
 * credentials 用 'same-origin'，不用 'omit'：staging 在 Cloudflare Access 後面，沒帶 Access cookie 的請求會被 302 轉到登入網域，
 * fetch 跟著轉址到別的網域就被 CORS 擋掉，變成 network（12-18 使用者實測「連不上服務」）。
 * 'same-origin' 只在信令和頁面同網域時帶 cookie；VITE_SIGNALING_URL 指到別的網域時，和 'omit' 一樣不帶。
 */
async function call(f: Fetch, path: string, init: RequestInit): Promise<Response | null> {
  try {
    return await f(signalingHttpUrl(path), { cache: 'no-store', credentials: 'same-origin', ...init });
  } catch {
    return null;
  }
}

const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

async function json(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const d: unknown = await res.json();
    return typeof d === 'object' && d !== null && !Array.isArray(d) ? (d as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** H1：建立工作階段。201 { sessionId, hostKey, expiresAt }。 */
/**
 * H1「建立測試」：POST /session，body `{ domain, passcode }`（核心 12-30）。
 * 主持人通行碼只放在 POST body：不放 URL、不寫進 localStorage／sessionStorage／cookie、不記錄（PM 12-30）；呼叫端也不保留它。
 */
export async function createSession(domain: string, passcode: string, f: Fetch = fetch): Promise<Result<{ sessionId: string; hostKey: string; expiresAt: number }>> {
  const res = await call(f, '/session', post({ domain, passcode }));
  if (!res) return { ok: false, error: 'network' };
  if (res.status === 503) return { ok: false, error: (await json(res))?.error === 'not_configured' ? 'not_configured' : 'bad_response' };
  if (res.status !== 201) return { ok: false, error: statusError(res.status) };
  const d = await json(res);
  if (!d || typeof d.sessionId !== 'string' || !SESSION_ID_RE.test(d.sessionId) || typeof d.hostKey !== 'string' || !HEX32.test(d.hostKey) || !Number.isFinite(d.expiresAt)) {
    return { ok: false, error: 'bad_response' };
  }
  return { ok: true, value: { sessionId: d.sessionId, hostKey: d.hostKey, expiresAt: d.expiresAt as number } };
}

/** H2d：標記檢查完成並記下指紋。204。 */
export async function markChecked(sessionId: string, hostKey: string, fingerprint: string, f: Fetch = fetch): Promise<Result<null>> {
  if (!SESSION_ID_RE.test(sessionId) || !HEX32.test(hostKey) || !HEX64.test(fingerprint)) return { ok: false, error: 'bad_response' };
  const res = await call(f, `/session/${sessionId}/checked`, post({ hostKey, fingerprint }));
  if (!res) return { ok: false, error: 'network' };
  return res.status === 204 ? { ok: true, value: null } : { ok: false, error: statusError(res.status) };
}

/** E0、主持人恢復：查詢狀態。不建立任何伺服器狀態（§2.2 C12）。 */
export async function getSession(sessionId: string, f: Fetch = fetch): Promise<Result<SessionInfo>> {
  if (!SESSION_ID_RE.test(sessionId)) return { ok: false, error: 'not_found' };
  const res = await call(f, `/session/${sessionId}`, { method: 'GET' });
  if (!res) return { ok: false, error: 'network' };
  if (res.status !== 200) return { ok: false, error: statusError(res.status) };
  const d = await json(res);
  if (!d || !STATES.includes(d.state as SessionState) || typeof d.domain !== 'string') return { ok: false, error: 'bad_response' };
  if (d.fingerprint !== undefined && !(typeof d.fingerprint === 'string' && HEX64.test(d.fingerprint))) return { ok: false, error: 'bad_response' };
  if (d.expiresAt !== undefined && !Number.isFinite(d.expiresAt)) return { ok: false, error: 'bad_response' };
  return {
    ok: true,
    value: { state: d.state as SessionState, domain: d.domain, fingerprint: (d.fingerprint as string | undefined) ?? null, expiresAt: (d.expiresAt as number | undefined) ?? null },
  };
}
