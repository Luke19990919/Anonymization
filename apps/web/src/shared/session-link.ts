/**
 * 受測者連結（host-session-contract v2 §2.6）：`<origin>/#s=<sessionId>&d=<domain>&c=1`。
 * 全部放在 fragment：不會送到伺服器，也不會出現在 Referer（ADR-002 §1）。
 * `d`、`c` **只給 E0／S1 的 UX 提早顯示用**；放行與否一律以 `GET /session/:id` 的伺服器狀態為準（C3）。
 * 遮蔽流程（pipeline、worker、classify、模型）不得 import 這個模組（test/session-isolation.test.ts 檢查）。
 */
export const SESSION_ID_RE = /^[0-9a-f]{32}$/;
/** 產品類型代碼的格式（實際的白名單在 domains.ts；這裡只擋明顯不合法的字串） */
const DOMAIN_CODE_RE = /^[A-Za-z][A-Za-z0-9]{0,31}$/;

export type SenderLink = { sessionId: string; d: string | null; c: boolean };

export function buildSenderLink(origin: string, sessionId: string, domain: string): string {
  if (!SESSION_ID_RE.test(sessionId)) throw new Error('bad_session_id');
  if (!DOMAIN_CODE_RE.test(domain)) throw new Error('bad_domain');
  return `${origin}/#s=${sessionId}&d=${domain}&c=1`;
}

/** 解析 fragment。沒有 `s=` 或格式不對時回傳 null（E0 noSession）。`d` 格式不對時當作沒有（只影響提早顯示）。 */
export function parseSenderLink(hash: string): SenderLink | null {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const s = p.get('s');
  if (!s || !SESSION_ID_RE.test(s)) return null;
  const d = p.get('d');
  return { sessionId: s, d: d && DOMAIN_CODE_RE.test(d) ? d : null, c: p.get('c') === '1' };
}
