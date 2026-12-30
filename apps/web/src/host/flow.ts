/**
 * 主持人頁 v1 的純邏輯（可單元測試；ui-spec §4A.v1、§4A.8，host-session-contract v2）。
 * - hostKey、sessionId 只在分頁記憶體（v1：沒有 sessionStorage、沒有恢復；重新整理 = 重新建立測試）。
 * - 不記錄任何值（契約 §2.8）。
 */
import { RULES_FINGERPRINT } from '@anon/privacy-core';
import { computeFingerprint } from '../shared/fingerprint';
import type { Result, SessionApiError, SessionInfo } from '../shared/session-api';

/** v1 沒有產品類型選單：固定送 'general'（PM 12-17；privacy-core DOMAINS 的白名單）。domain 不影響遮蔽。 */
export const V1_DOMAIN = 'general';

/**
 * 主持人送給 `POST /checked` 的指紋（契約 §2.7 要 64 hex）。v1 不比對指紋（受測者端 ownFingerprint = null），
 * 所以只有 rulesDigest 是真的；模型與建置 id 在 C4 採用時（v1.1）由鎖檔和建置 define 補上。
 */
export function hostFingerprint(): Promise<string> {
  return computeFingerprint({ rulesDigest: RULES_FINGERPRINT.digest, modelSha256: null, threshold: null, uncertainPolicy: 'mask', buildId: 'v1' });
}

export type SessionCreds = { sessionId: string; hostKey: string };

export type CreateApi = {
  createSession(domain: string, passcode: string): Promise<Result<{ sessionId: string; hostKey: string; expiresAt: number }>>;
  markChecked(sessionId: string, hostKey: string, fingerprint: string): Promise<Result<null>>;
  getSession(sessionId: string): Promise<Result<SessionInfo>>;
  fingerprint(): Promise<string>;
};

/** 建立流程的狀態：session 有值 = POST /session 已成功；checked = POST /checked 已成功。 */
export type CreateState = { session: SessionCreds | null; checked: boolean };
export const initialCreateState = (): CreateState => ({ session: null, checked: false });

export type CreateStep =
  | { ok: true; session: SessionCreds }
  | { ok: false; error: SessionApiError; failedAt: 'create' | 'checked' };

/**
 * H1「建立測試」：POST /session（domain 固定）→ POST /session/:id/checked → H3。
 * 重試只重送失敗的那個請求（ui-spec §4A.8「連不上服務」）：session 已建立就不會再建立第二個。
 * - `/checked` 回 409：先 GET，狀態已是 checked（之前那次其實成功、只是回應沒收到）就當成功；否則丟掉這個 session。
 * - `/checked` 回 404／403：這個 session 不能用了，丟掉；下次重試會建立新的。
 * onCreated 在 POST /session 成功時呼叫一次（beforeunload 從這時開始，DESIGN §8）。
 */
export async function runCreate(st: CreateState, api: CreateApi, onCreated: () => void, passcode: string): Promise<CreateStep> {
  if (!st.session) {
    // 主持人通行碼只在建立工作階段時用（核心 12-30）；重試 /checked 不用它
    const r = await api.createSession(V1_DOMAIN, passcode);
    if (!r.ok) return { ok: false, error: r.error, failedAt: 'create' };
    st.session = { sessionId: r.value.sessionId, hostKey: r.value.hostKey };
    st.checked = false;
    onCreated();
  }
  const s = st.session;
  if (!st.checked) {
    let fp: string;
    try {
      fp = await api.fingerprint();
    } catch {
      return { ok: false, error: 'bad_response', failedAt: 'checked' };
    }
    const r = await api.markChecked(s.sessionId, s.hostKey, fp);
    if (!r.ok) {
      if (r.error === 'conflict') {
        const g = await api.getSession(s.sessionId);
        if (g.ok && g.value.state === 'checked') {
          st.checked = true;
          return { ok: true, session: s };
        }
        if (!g.ok && g.error === 'network') return { ok: false, error: 'network', failedAt: 'checked' };
        st.session = null;
        return { ok: false, error: 'conflict', failedAt: 'checked' };
      }
      if (r.error === 'not_found' || r.error === 'forbidden') st.session = null;
      return { ok: false, error: r.error, failedAt: 'checked' };
    }
    st.checked = true;
  }
  return { ok: true, session: s };
}

/**
 * H1 建立失敗時畫面要做的事（核心 12-30、PM 12-30）：
 * - passcode：通行碼錯（401）→ 清空欄位、游標回到欄位、提示在欄位下方，不自動重試；
 * - notConfigured：伺服器沒設定通行碼（503）→ host.create.notConfigured 提示，沒有重試鈕，不清空欄位；
 * - rateLimited：建立時被限速（429：IP 限速或通行碼每 IP 每分鐘 5 次）→ host.create.rateLimited 提示，沒有重試鈕，不清空欄位；
 * - retry：其他（連不上、/checked 失敗）→ 照舊顯示「連不上服務」和「重試」（只重送失敗的那個請求）。
 * 設計師 12-30：這幾則提示放在同一個位置，同時只顯示一則。
 */
export type CreateErrorAction = 'passcode' | 'notConfigured' | 'rateLimited' | 'retry';
export function createErrorAction(step: Extract<CreateStep, { ok: false }>): CreateErrorAction {
  if (step.failedAt !== 'create') return 'retry';
  if (step.error === 'unauthorized') return 'passcode';
  if (step.error === 'not_configured') return 'notConfigured';
  if (step.error === 'rate_limited') return 'rateLimited';
  return 'retry';
}

/** 送出前的檢查：去掉前後空白後不能是空的，也不能超過 128 字元（伺服器同樣去空白後比對；核心 12-30）。 */
export const PASSCODE_MAX = 128;
export function passcodeReady(v: string): boolean {
  const s = v.trim();
  return s.length > 0 && v.length <= PASSCODE_MAX;
}

/** 觀看端的關閉分類（ui-spec §4「分享時間上限」、§4A.8）。 */
export type HostCloseKind = 'timeLimit' | 'ended' | 'replaced' | 'lost';
export const EXPIRY_SLACK_MS = 60_000;

/**
 * - 4411 → 到期；4000 → 被同一個 hostKey 的另一條連線取代；4410 → 本次測試已結束。
 * - 沒收到 4411、但在 sharing 的 expiresAt ±60 s 內關閉 → 也當成到期（契約 §6 裁定 3）。
 * - sharingExpiresAt 只能是 sharing 時查到的值（重設後的 3 小時）：建立時的 2 小時值不能拿來判斷到期。
 * - 其他（含 v1 不會出現的 4403／4404／4412）→ lost。
 */
export function classifyHostClose(code: number, now: number, sharingExpiresAt: number | null): HostCloseKind {
  if (code === 4411) return 'timeLimit';
  if (code === 4000) return 'replaced';
  if (code === 4410) return 'ended';
  if (sharingExpiresAt !== null && Math.abs(now - sharingExpiresAt) <= EXPIRY_SLACK_MS) return 'timeLimit';
  return 'lost';
}

/** 到期前多久顯示提示（ui-spec §4：10 分鐘，不做每秒倒數）。 */
export const EXPIRY_NOTICE_MS = 10 * 60_000;
export const expiryNoticeAt = (expiresAt: number): number => expiresAt - EXPIRY_NOTICE_MS;

/** 到期的本地時間 HH:MM（24 小時制）。 */
export function formatHHMM(epochMs: number): string {
  const d = new Date(epochMs);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * 離開提醒（ui-spec §4A.8）：從 POST /session 成功到測試結束。
 * - H3、觀看但還沒開始分享：host.leaveNote；受測者送出 offer（sharing）之後：viewer.live.leaveNote；結束：不顯示。
 */
export type HostPhase = 'create' | 'invite' | 'waiting' | 'sharing' | 'ended';
export function leaveNoteKey(phase: HostPhase): string | null {
  if (phase === 'invite' || phase === 'waiting') return 'host.leaveNote';
  if (phase === 'sharing') return 'viewer.live.leaveNote';
  return null;
}
/** beforeunload 的期間：建立成功後（invite 起）到結束前。create 階段 session 已建立但 /checked 失敗時由呼叫端另外開啟。 */
export const guardsUnload = (phase: HostPhase): boolean => phase === 'invite' || phase === 'waiting' || phase === 'sharing';
