/**
 * E0 連結檢查（ui-spec §4A.4、§4A.8；host-session-contract v2 §2.6）。純函式，方便測試。
 * - 放行與否只看伺服器狀態（`GET /session/:id`）。連結上的 `d`、`c` 不影響結果（C3）。
 * - 任何無法確認的情況都不放行（fail-closed）。E0 只是 UX 關卡：就算被繞過，遮蔽也不會變少。
 */
import { findDomain } from '../shared/domains';
import { closeKind } from '../shared/protocol';
import type { Result, SessionInfo } from '../shared/session-api';
import type { SenderLink } from '../shared/session-link';

/** `network`：查不到狀態（網路或伺服器）。文案待設計師（`sender.entry.error.network.*`，B2 待決） */
export const ENTRY_ERRORS = ['noSession', 'expired', 'notReady', 'versionChanged', 'network'] as const;
export type EntryError = (typeof ENTRY_ERRORS)[number];
export type EntryVerdict = { ok: true; sessionId: string; domain: string } | { ok: false; error: EntryError };

/**
 * @param ownFingerprint 受測者端自己算出的指紋（B4）。null = 還沒接上 C4，不比對。
 */
export function entryVerdict(link: SenderLink | null, res: Result<SessionInfo> | null, ownFingerprint: string | null = null): EntryVerdict {
  if (!link) return { ok: false, error: 'noSession' };
  if (!res) return { ok: false, error: 'network' };
  if (!res.ok) return { ok: false, error: res.error === 'not_found' ? 'expired' : 'network' };
  const s = res.value;
  switch (s.state) {
    case 'created':
      return { ok: false, error: 'notReady' };
    case 'sharing':
    case 'used':
      // 不是本人重連（加入時會拿到 4410）。最短路徑不做自動重連（PM 12-17），E0 一律當成已失效
      return { ok: false, error: 'expired' };
    case 'joined':
      // 受測者在 S4 重新整理時，DO 可能還沒處理到舊連線的關閉，短暫仍是 joined。E0 只是 UX 關卡，
      // 放行到 S1，真正的判斷由 S4 加入時的 DO 決定（另一位受測者在線 → 4409，照現有的「已被占用」處理）
    case 'checked':
      break;
  }
  // 照理不會發生（H1 擋下、POST /session 只接受支援的代碼），仍然擋
  if (!findDomain(s.domain)?.supported) return { ok: false, error: 'notReady' };
  if (ownFingerprint !== null && s.fingerprint !== ownFingerprint) return { ok: false, error: 'versionChanged' };
  return { ok: true, sessionId: link.sessionId, domain: s.domain };
}

/** S4 加入被拒時（connectSignaling 的錯誤）對應到 E0 的錯誤畫面。null = 不是 E0 的情況（照舊處理）。 */
export function joinRejectToEntry(code: string): EntryError | null {
  if (code === 'not_found' || code === 'used') return 'expired';
  if (code === 'not_checked') return 'notReady';
  return null;
}

export type SenderCloseOutcome = { kind: 'timeLimit' } | { kind: 'entry'; error: EntryError } | { kind: 'lost' };

/**
 * S4／S5 的信令關閉 → 結束方式（ui-spec §4A.8）。v2 的 DO 讀到 join 的憑證才拒絕，所以拒絕是連上之後的 close code：
 * 4404／4410／4412 → E0 錯誤畫面；4411 → S6 時間上限；其他（含 4409 已被占用、1006）→ S8，和現在一樣。
 */
export function senderCloseOutcome(code: number): SenderCloseOutcome {
  const k = closeKind(code);
  if (k === 'time_limit') return { kind: 'timeLimit' };
  const error = joinRejectToEntry(k);
  return error ? { kind: 'entry', error } : { kind: 'lost' };
}
