/**
 * 主持人頁 /host（B2 步驟 3，網頁版 v1；ui-spec §4A.v1、§4A.8）：H1 建立測試 → H3 受測者連結 → 觀看。
 * - 沒有產品類型選單、沒有內建的 H2：建立後在背景依序 POST /session、POST /session/:id/checked。
 * - sessionId、hostKey 只在這個分頁的記憶體（不放 sessionStorage／localStorage／URL）；重新整理 = 重新建立測試。
 * - 從 POST /session 成功到測試結束，啟用 beforeunload，畫面上顯示離開提醒。
 */
import { applyCopy, setCopy, setTitle, t } from '../shared/i18n';
import { createSession, getSession, markChecked } from '../shared/session-api';
import { buildSenderLink } from '../shared/session-link';
import { $, setStep, showScreen } from '../shared/ui';
import { startSessionView } from '../viewer/session-view';
import { V1_DOMAIN, createErrorAction, guardsUnload, hostFingerprint, initialCreateState, leaveNoteKey, passcodeReady, runCreate, type HostPhase, type SessionCreds } from './flow';

applyCopy();
setTitle('title.host.create');
setStep(1);
showScreen('create');

const state = initialCreateState();
let unloadGuard = false;
let copyTimer: number | undefined;

function onBeforeUnload(e: BeforeUnloadEvent): void {
  e.preventDefault();
}

/** beforeunload：建立成功（含 /checked 還沒成功時）到測試結束。瀏覽器不顯示自訂文字，畫面上的提醒是唯一說明。 */
function setUnloadGuard(on: boolean): void {
  if (on === unloadGuard) return;
  unloadGuard = on;
  if (on) window.addEventListener('beforeunload', onBeforeUnload);
  else window.removeEventListener('beforeunload', onBeforeUnload);
}

function setPhase(p: HostPhase): void {
  const key = leaveNoteKey(p);
  for (const note of document.querySelectorAll<HTMLElement>('[data-leave-note]')) {
    note.hidden = key === null;
    if (key) setCopy(note, key);
  }
  setUnloadGuard(guardsUnload(p) || (p === 'create' && state.session !== null));
}

// ---------- H1 建立測試 ----------
const createBtn = $<HTMLButtonElement>('#btn-create');
const networkAlert = $('#create-network');
const notConfiguredAlert = $('#create-not-configured');
const rateLimitedAlert = $('#create-rate-limited');
const retryBtn = $<HTMLButtonElement>('#btn-create-retry');
const createForm = $<HTMLFormElement>('#create-form');
/**
 * 主持人通行碼（核心 12-30、ui-spec §4A.v1）：送出時才從欄位讀，只放進 POST /session 的 body；
 * 不存在任何變數、localStorage、sessionStorage、cookie，也不放 URL、不記錄。建立成功後清空欄位。
 */
const passcodeInput = $<HTMLInputElement>('#passcode');
const passcodeError = $('#passcode-error');
let creating = false;

function showPasscodeError(key: 'host.create.passcode.empty' | 'host.create.passcode.wrong'): void {
  setCopy(passcodeError, key, undefined, 'block');
  passcodeError.hidden = false;
  passcodeInput.setAttribute('aria-invalid', 'true');
  passcodeInput.setAttribute('aria-describedby', 'passcode-hint passcode-error');
  passcodeInput.focus();
}

function clearPasscodeError(): void {
  passcodeError.hidden = true;
  passcodeError.textContent = '';
  passcodeInput.removeAttribute('aria-invalid');
  passcodeInput.setAttribute('aria-describedby', 'passcode-hint');
}

/** 建立按鈕上方的提示同時只顯示一則（設計師 12-30）。 */
function showCreateAlert(which: HTMLElement | null): void {
  for (const a of [networkAlert, notConfiguredAlert, rateLimitedAlert]) a.hidden = a !== which;
}

async function create(): Promise<void> {
  if (creating) return;
  // 按鈕一律可以按（ui-spec §4A.v1 12-30：Chrome 自動填入的值要等使用者互動後才讀得到；disabled 的按鈕報讀器常跳過），
  // 送出前才檢查欄位。還沒建立工作階段才需要通行碼；session 已建立（只差 /checked）時重試不用它
  if (!state.session && !passcodeReady(passcodeInput.value)) {
    showPasscodeError('host.create.passcode.empty');
    return;
  }
  clearPasscodeError();
  creating = true;
  for (const b of [createBtn, retryBtn]) {
    b.disabled = true;
    b.setAttribute('aria-busy', 'true');
  }
  const r = await runCreate(state, { createSession, markChecked, getSession, fingerprint: hostFingerprint }, () => setUnloadGuard(true), state.session ? '' : passcodeInput.value);
  creating = false;
  for (const b of [createBtn, retryBtn]) {
    b.disabled = false;
    b.removeAttribute('aria-busy');
  }
  if (!r.ok) {
    // 只重送失敗的那個請求（runCreate 記得 session 是否已建立）；session 被丟掉時 beforeunload 也拿掉
    setUnloadGuard(state.session !== null);
    const action = createErrorAction(r);
    if (action === 'passcode') {
      // 401：清空欄位、焦點回到欄位、不自動重試
      showCreateAlert(null);
      passcodeInput.value = '';
      showPasscodeError('host.create.passcode.wrong');
      return;
    }
    if (action === 'notConfigured' || action === 'rateLimited') {
      // 沒有重試鈕、不清空欄位；使用者稍後自己再按一次「建立測試」
      showCreateAlert(action === 'notConfigured' ? notConfiguredAlert : rateLimitedAlert);
      return;
    }
    showCreateAlert(networkAlert);
    retryBtn.focus();
    return;
  }
  showCreateAlert(null);
  passcodeInput.value = ''; // 已經不需要了：不留在頁面上
  showInvite(r.session);
}

createForm.addEventListener('submit', (e) => {
  e.preventDefault();
  void create();
});
passcodeInput.addEventListener('input', () => {
  if (!passcodeError.hidden) clearPasscodeError(); // 使用者開始輸入時就移除錯誤
});
retryBtn.addEventListener('click', () => void create());

// ---------- H3 受測者連結 ----------
function showInvite(s: SessionCreds): void {
  $<HTMLInputElement>('#invite-link').value = buildSenderLink(location.origin, s.sessionId, V1_DOMAIN);
  setTitle('title.host.invite');
  setStep(2);
  showScreen('invite');
  setPhase('invite');
  $('#btn-view').addEventListener('click', () => void showView(s), { once: true });
}

$('#btn-copy-link').addEventListener('click', () => void copyLink());

async function copyLink(): Promise<void> {
  const input = $<HTMLInputElement>('#invite-link');
  const btn = $('#btn-copy-link');
  try {
    await navigator.clipboard.writeText(input.value);
  } catch {
    // 剪貼簿不可用：選取文字，讓主持人自己複製
    input.select();
    return;
  }
  window.clearTimeout(copyTimer);
  btn.classList.add('copied');
  setCopy(btn, 'host.invite.copied', undefined, 'none');
  $('#copy-announce').textContent = t('host.invite.copied');
  copyTimer = window.setTimeout(() => {
    btn.classList.remove('copied');
    setCopy(btn, 'host.invite.copy', undefined, 'none');
    $('#copy-announce').textContent = '';
  }, 2000);
}

// ---------- 觀看 ----------
async function showView(s: SessionCreds): Promise<void> {
  setTitle('title.viewer.waiting');
  setStep(0);
  setCopy($('#banner-text'), 'common.banner.viewer');
  showScreen('view');
  setPhase('waiting');
  await startSessionView(s.sessionId, s.hostKey, {
    onSharing: () => setPhase('sharing'),
    onEnd: () => setPhase('ended'),
    // v1 沒有恢復：回到 H1 = 全新的測試。這時 beforeunload 已經拿掉了，重新載入不會跳出確認
    onNewTest: () => location.reload(),
  });
}
