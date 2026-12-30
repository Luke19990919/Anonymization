// 主持人通行碼（ADR-002 補充 C，PM 12-30）：站台不用登入，建立工作階段（POST /session）要帶通行碼，避免任何人借用 TURN 額度。
// 受測者端（/checked、/turn-credentials、/room、GET /session/:id）不受影響。通行碼不記錄、不回傳、不進 URL。
import { MemoryRateLimiter, type RateLimiterLike } from './turn';
import { hashEquals, sha256Hex } from './session';

export type PasscodeEnv = {
  /**
   * Worker 祕密，使用者自己 `wrangler secret put HOST_PASSCODE`。去掉前後空白後 16–128 字元才算設定；
   * 沒設定、太短或太長 → POST /session 一律 503 not_configured（fail-closed）。
   */
  HOST_PASSCODE?: string;
  /** 只給本機 `wrangler dev`（.dev.vars）和測試：值剛好是 "1" 而且沒設 HOST_PASSCODE 時，建立工作階段不用通行碼。部署設定裡不能有它（privacy-egress 檢查）。 */
  ALLOW_OPEN_SESSIONS?: string;
  /** 通行碼的依 IP 限速（wrangler [[ratelimits]] namespace 1003：每個 IP 每 60 秒 5 次） */
  PASSCODE_RATE_LIMITER?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
};

/** 通行碼長度（字元，去掉前後空白後）。 */
export const PASSCODE_MIN_CHARS = 16;
export const PASSCODE_MAX_CHARS = 128;
/** 通行碼限速的記憶體內備援值（每個 IP 每 60 秒 5 次）。 */
export const PASSCODE_RATE_LIMIT = { limit: 5, periodMs: 60_000 };
const passcodeFallbackLimiter = new MemoryRateLimiter(PASSCODE_RATE_LIMIT.limit, PASSCODE_RATE_LIMIT.periodMs);

function passcodeLimiter(env: PasscodeEnv): RateLimiterLike {
  const b = env.PASSCODE_RATE_LIMITER;
  return b ? { allow: async (key) => (await b.limit({ key })).success } : passcodeFallbackLimiter;
}

const chars = (s: string): number => [...s].length;

/**
 * 建立工作階段要不要通行碼（ADR-002 補充 C）：
 * - required：HOST_PASSCODE 去掉前後空白後 16–128 字元；
 * - open：沒設 HOST_PASSCODE（或空字串），而且 ALLOW_OPEN_SESSIONS 剛好是 "1"（只在本機和測試）；
 * - unset：其他（沒設、太短、太長）→ 503 not_configured，任何人都建不了。
 */
export function passcodeMode(env: PasscodeEnv): 'required' | 'open' | 'unset' {
  const p = (env.HOST_PASSCODE ?? '').trim();
  if (p !== '') return chars(p) >= PASSCODE_MIN_CHARS && chars(p) <= PASSCODE_MAX_CHARS ? 'required' : 'unset';
  return env.ALLOW_OPEN_SESSIONS === '1' ? 'open' : 'unset';
}

/** body 裡的 passcode：沒帶（undefined）或 1–128 字元、不是全空白的字串；其他 → 400。 */
export function passcodeShapeOk(v: unknown): boolean {
  return v === undefined || (typeof v === 'string' && v.trim() !== '' && chars(v) <= PASSCODE_MAX_CHARS);
}

/**
 * 建立工作階段前的檢查：unset（503）、limited（429）、denied（401：錯或沒帶，同一個結果）、ok。
 * required 模式每個請求都計一次限速（不論對錯；Rate Limiting binding 沒有「只查不計」的 API，每次都計也不洩漏對錯）。
 * 比對：兩邊各做 sha256 再等長比較（hashEquals），時間和通行碼的長度、內容無關。
 */
export async function checkPasscode(env: PasscodeEnv, passcode: unknown, ip: string, now: number, limiter: RateLimiterLike = passcodeLimiter(env)): Promise<'ok' | 'unset' | 'limited' | 'denied'> {
  const mode = passcodeMode(env);
  if (mode === 'unset') return 'unset';
  if (mode === 'open') return 'ok';
  if (!(await limiter.allow(`passcode:${ip}`, now))) return 'limited';
  const [given, want] = await Promise.all([sha256Hex(typeof passcode === 'string' ? passcode.trim() : ''), sha256Hex((env.HOST_PASSCODE ?? '').trim())]);
  return typeof passcode === 'string' && hashEquals(given, want) ? 'ok' : 'denied';
}
