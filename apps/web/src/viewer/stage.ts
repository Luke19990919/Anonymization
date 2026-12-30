/**
 * 管理者觀看區的 DOM 邏輯（可在 happy-dom 測試）。
 * terminated／lost／ended：同一個 tick 內先移除 video（含最後一幀），再切換狀態、顯示說明（ui-spec §4）。
 */
import { setCopy, t } from '../shared/i18n';
import type { SignalMsg, WithholdReason } from '../shared/protocol';
import type { StaleView } from '../shared/stale';

export type StageState = 'waiting' | 'live' | 'stale' | 'paused' | 'ended' | 'terminated' | 'lost' | 'replaced';
/** time_limit：到達 3 小時上限（4411，或 sharing 的 expiresAt ±60 s 內斷線；ui-spec §4「分享時間上限」）。 */
export type EndKind = 'privacy_failure' | 'performance_insufficient' | 'user_stop' | 'lost' | 'time_limit';
/** 管理者端錯誤（ui-spec §4）：舊流程的 invalid_link、room_occupied 隨 B2 刪除（舊連結改成靜態的 view.html）。 */
export const ERROR_KINDS = ['browser', 'network'] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];
export const errorKey = (kind: ErrorKind): string => `viewer.error.${kind}`;
/** showEnd 的選項。newTest：v1 在 ended／terminated／lost 加「建立新的測試」（ui-spec §4A.v1）。 */
export type EndOptions = {
  newTest?: () => void;
  /** lost 時只在本機顯示的觸發代碼（PM 12-30；不送出、不記錄）。說明一行＋<code> 一行，結構同受測者端 S8。 */
  code?: string;
};

export type StageView = {
  stage: HTMLElement;
  overlayTitle: HTMLElement;
  result: HTMLElement;
  spinner: HTMLElement;
  overlay: HTMLElement;
};

export function getView(doc: Document = document): StageView {
  const q = (id: string) => {
    const e = doc.getElementById(id);
    if (!e) throw new Error(`missing #${id}`);
    return e;
  };
  return {
    stage: q('stage'),
    overlayTitle: q('overlay-title'),
    result: q('overlay-result'),
    spinner: q('stage-spinner'),
    overlay: q('stage-overlay'),
  };
}

/** 停止所有 track、清掉 srcObject、把 video 從 DOM 移除。 */
export function removeVideo(stage: HTMLElement): void {
  for (const v of Array.from(stage.querySelectorAll('video'))) {
    try {
      v.pause();
    } catch {
      /* ignore */
    }
    const src = v.srcObject as { getTracks?: () => Array<{ stop(): void }> } | null;
    src?.getTracks?.().forEach((tr) => tr.stop());
    v.srcObject = null;
    v.removeAttribute('src');
    try {
      v.load();
    } catch {
      /* ignore */
    }
    v.remove();
  }
}

export function attachStream(view: StageView, stream: MediaStream): HTMLVideoElement {
  const doc = view.stage.ownerDocument;
  let v = view.stage.querySelector('video');
  if (!v) {
    v = doc.createElement('video');
    v.className = 'stage__video';
    v.autoplay = true;
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.setAttribute('disablepictureinpicture', '');
    v.setAttribute('controlslist', 'nodownload');
    v.setAttribute('aria-label', t('a11y.viewerVideo'));
    view.stage.prepend(v);
  }
  v.srcObject = stream;
  void v.play?.()?.catch?.(() => undefined);
  hidePauseIcon(view);
  view.stage.dataset.state = 'live';
  view.overlay.setAttribute('role', 'status');
  view.overlayTitle.textContent = '';
  view.result.replaceChildren();
  return v;
}

/** 字太小暫停的圖示（#stage-pause-icon）只在 paused 顯示：其他畫面接手時一律收起。 */
function hidePauseIcon(view: StageView): void {
  const icon = view.stage.ownerDocument.getElementById('stage-pause-icon');
  if (icon) icon.hidden = true;
}

export function showWaiting(view: StageView, connecting: boolean): void {
  hidePauseIcon(view);
  view.stage.dataset.state = 'waiting';
  view.spinner.hidden = false;
  setCopy(view.overlayTitle, connecting ? 'viewer.connecting.title' : 'viewer.waiting.title');
  const body = view.stage.ownerDocument.createElement('p');
  body.className = 'muted';
  body.textContent = t('viewer.waiting.body');
  view.result.replaceChildren(body);
}

/**
 * 畫面更新延遲（ADR-011 §3）：只在 live／stale 之間切換；terminate、peer-left、心跳逾時由 showEnd 覆蓋。
 * JS 只切 data-state、hidden、文字與 data-tone／data-live（樣式在 base.css）。
 */
/**
 * 受測者端 S4 首幀寬限中（ADR-011 補充 A）：已收到心跳、lastReleaseAgeMs = −1、還沒有 video。
 * data-state 仍是 waiting，保留轉圈圖示，只換標題與說明。
 */
export function showPreparing(view: StageView): void {
  if (view.stage.dataset.state !== 'waiting' || view.stage.querySelector('video')) return;
  view.spinner.hidden = false;
  setCopy(view.overlayTitle, 'viewer.preparing.title', undefined, 'none');
  const body = view.stage.ownerDocument.createElement('p');
  body.className = 'muted';
  body.textContent = t('viewer.preparing.body');
  view.result.replaceChildren(body);
}

/**
 * 建立連線要多一點時間（PM 12-30：受測者端正在重試或等備用連線路線就緒，最長約 2 分鐘）：
 * 還在 waiting、沒有 video 時才換內文，標題維持原樣（設計師 12-30）。
 */
export function showRelayWait(view: StageView): void {
  if (view.stage.dataset.state !== 'waiting' || view.stage.querySelector('video')) return;
  view.result.replaceChildren(para(view.stage.ownerDocument, 'muted', t('viewer.relayWait')));
}

export function setStale(view: StageView, v: StaleView): void {
  const s = view.stage.dataset.state;
  if (s !== 'live' && s !== 'stale') return;
  const doc = view.stage.ownerDocument;
  view.stage.dataset.state = v.stale ? 'stale' : 'live';
  const badge = doc.getElementById('stage-badge-text');
  if (badge) {
    const seconds = Number.isFinite(v.ageMs) ? Math.floor(v.ageMs / 1000) : 0;
    setCopy(badge, v.stale ? 'viewer.stale.badge' : 'viewer.live.badge', v.stale ? { seconds } : undefined, 'none');
  }
  doc.getElementById('stage-badge-icon')?.setAttribute('href', v.stale ? '#i-clock' : '#i-shield');
  const detail = doc.getElementById('stage-stale');
  if (detail) detail.hidden = !v.showDetail;
  const status = doc.getElementById('viewer-status');
  if (status) {
    status.dataset.tone = v.stale ? 'warning' : 'success';
    status.dataset.live = v.stale ? 'false' : 'true';
  }
  const statusText = doc.getElementById('viewer-status-text');
  if (statusText) setCopy(statusText, v.stale ? 'viewer.stale.status' : 'viewer.live.status', undefined, 'none');
  if (v.announce) {
    const live = doc.getElementById('viewer-announce');
    if (live) live.textContent = t(v.announce === 'enter' ? 'viewer.stale.announce' : 'viewer.stale.recovered');
  }
}

/**
 * 字太小暫停（ADR-013 §7；ui-spec §4「字太小暫停」）：收到帶 withheld 的心跳就**立即**進入（不像 stale 等 5 秒才說明）。
 * - 從 waiting（還沒有畫面）、live、stale 進入；結束類畫面（ended／terminated／lost／replaced）不受影響，回傳 false。
 * - video 保留在 DOM（送出端畫的是單色全遮；CSS 只在 live／stale 顯示 video），不壓暗、不加內框。
 * - overlay 置中：#i-pause、viewer.smallText.title（中英）、viewer.smallText.body（只有中文）；role 照舊 status，焦點不移動。
 * - 徽章：#i-pause、viewer.smallText.badge；狀態列：warning、data-live=false、viewer.smallText.status。延遲說明（#stage-stale）收起。
 * 朗讀和分頁標題由 session-view 負責（每 30 秒最多一次）。
 *
 * 處理不及暫停（PM 12-19 P0，withheld: 'busy'）：同一個畫面，title、body、徽章換成 viewer.busy.*；狀態列共用 viewer.smallText.status（「已暫停」）。
 * 已經在 paused 時再呼叫（原因換了）：只換文字，回傳 true。
 */
export function showPaused(view: StageView, reason: WithholdReason = 'smallText'): boolean {
  const s = view.stage.dataset.state;
  if (s !== 'waiting' && s !== 'live' && s !== 'stale' && s !== 'paused') return false;
  const doc = view.stage.ownerDocument;
  view.stage.dataset.state = 'paused';
  // 區域名稱「直播中」和暫停的內容矛盾：和結束類畫面一樣拿掉（離開暫停、真的回到 live 時 leavePaused 補回）
  clearLiveLabel(view);
  view.spinner.hidden = true;
  const icon = doc.getElementById('stage-pause-icon');
  if (icon) icon.hidden = false;
  view.overlay.setAttribute('role', 'status');
  setCopy(view.overlayTitle, `viewer.${reason}.title`);
  view.result.replaceChildren(para(doc, 'muted', t(`viewer.${reason}.body`)));
  const staleBox = doc.getElementById('stage-stale');
  if (staleBox) staleBox.hidden = true;
  const badge = doc.getElementById('stage-badge-text');
  if (badge) setCopy(badge, `viewer.${reason}.badge`, undefined, 'none');
  doc.getElementById('stage-badge-icon')?.setAttribute('href', '#i-pause');
  const status = doc.getElementById('viewer-status');
  if (status) {
    status.dataset.tone = 'warning';
    status.dataset.live = 'false';
  }
  const statusText = doc.getElementById('viewer-status-text');
  if (statusText) setCopy(statusText, 'viewer.smallText.status', undefined, 'none');
  return true;
}

/**
 * 離開字太小暫停（收到不帶 withheld 的心跳）：有 video → 回到 live（徽章、狀態列由下一次 setStale 更新，之後照 stale 的規則）；
 * 還沒有 video → 回到 waiting。不是 paused 時什麼都不做，回傳 false。
 */
export function leavePaused(view: StageView): boolean {
  if (view.stage.dataset.state !== 'paused') return false;
  const doc = view.stage.ownerDocument;
  const icon = doc.getElementById('stage-pause-icon');
  if (icon) icon.hidden = true;
  if (view.stage.querySelector('video')) {
    view.stage.dataset.state = 'live';
    view.overlayTitle.textContent = '';
    view.result.replaceChildren();
    // 真的回到 live 才補回區域名稱（showPaused 拿掉了它）；回到 waiting 時不補，那時還沒有直播
    view.overlay.setAttribute('aria-label', t('viewer.live.announce'));
  } else {
    showWaiting(view, false);
  }
  return true;
}

/**
 * 離開 live：拿掉 session-view 進入 live 時設在 overlay 上的 aria-label（viewer.live.announce）。
 * 留著的話，結束、被取代和錯誤畫面的區域名稱會和內容矛盾（設計師 12-18）。
 */
function clearLiveLabel(view: StageView): void {
  view.overlay.removeAttribute('aria-label');
}

function para(doc: Document, cls: string, text: string): HTMLElement {
  const p = doc.createElement('p');
  p.className = cls;
  p.textContent = text;
  return p;
}

/** 結束：先移除畫面，再顯示說明。回傳新的 stage 狀態。 */
export function showEnd(view: StageView, kind: EndKind, opts: EndOptions = {}): StageState {
  removeVideo(view.stage); // 第一步
  const staleBox = view.stage.ownerDocument.getElementById('stage-stale');
  if (staleBox) staleBox.hidden = true;
  const doc = view.stage.ownerDocument;
  const perf = kind === 'performance_insufficient';
  const state: StageState = kind === 'privacy_failure' || perf ? 'terminated' : kind === 'user_stop' || kind === 'time_limit' ? 'ended' : 'lost';
  const base = perf
    ? 'viewer.terminated.performance'
    : kind === 'time_limit'
      ? 'viewer.ended.timeLimit'
      : state === 'terminated'
        ? 'viewer.terminated'
        : state === 'ended'
          ? 'viewer.ended'
          : 'viewer.lost';
  view.stage.dataset.state = state;
  view.spinner.hidden = true;
  hidePauseIcon(view);
  clearLiveLabel(view);
  view.overlay.setAttribute('role', state === 'ended' ? 'status' : 'alert');
  setCopy(view.overlayTitle, `${base}.title`);
  const rows: HTMLElement[] = [para(doc, 'muted', t(`${base}.body`)), para(doc, 'result__row', t('viewer.recording.none'))];
  if (perf) {
    // 沒有送出過任何畫面 → 不提醒刪除截圖（ui-spec §4 處理速度不足而結束）
    rows.push(para(doc, 'muted', t('viewer.terminated.performance.next')));
  } else if (state === 'terminated') {
    rows.push(para(doc, 'muted', t('viewer.terminated.next')), para(doc, 'fine-print', t('viewer.terminated.copies')));
  }
  if (state === 'lost' && opts.code) {
    const label = doc.createElement('p');
    label.className = 'fine-print';
    setCopy(label, 'viewer.lost.code.label');
    const line = doc.createElement('p');
    line.className = 'fine-print';
    const code = doc.createElement('code');
    code.textContent = opts.code;
    line.append(code);
    rows.push(label, line);
  }
  if (opts.newTest) rows.push(newTestButton(doc, opts.newTest));
  view.result.replaceChildren(...rows);
  if (state !== 'ended') view.overlayTitle.focus();
  return state;
}

/**
 * close code 4000（持有同一個 hostKey 的另一條連線加入；ui-spec §4A.8）：立即移除畫面（含最後一幀），
 * data-state="replaced"，status（polite）。v1 沒有按鈕，也不自動重連。
 */
export function showReplaced(view: StageView): void {
  removeVideo(view.stage); // 第一步
  const doc = view.stage.ownerDocument;
  const staleBox = doc.getElementById('stage-stale');
  if (staleBox) staleBox.hidden = true;
  view.stage.dataset.state = 'replaced';
  view.spinner.hidden = true;
  hidePauseIcon(view);
  clearLiveLabel(view);
  view.overlay.setAttribute('role', 'status');
  setCopy(view.overlayTitle, 'viewer.replaced.title');
  view.result.replaceChildren(para(doc, 'muted', t('viewer.replaced.body')));
}

/** 「建立新的測試」（viewer.ended.newTest，.btn--secondary）：結束畫面和連不上服務的錯誤共用；只觸發一次。 */
function newTestButton(doc: Document, onClick: () => void): HTMLButtonElement {
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn--secondary';
  btn.id = 'btn-new-test';
  setCopy(btn, 'viewer.ended.newTest', undefined, 'inline');
  btn.addEventListener('click', onClick, { once: true });
  return btn;
}

/**
 * 觀看頁的錯誤（v1 不重連；ui-spec §4「管理者端錯誤」）。network（連不上服務）附「建立新的測試」，讓主持人有下一步；
 * browser（瀏覽器不支援）不附按鈕：換一個測試也一樣不能看。兩種都和 lost 一樣：role="alert"，焦點移到 overlay 標題（設計師 12-18）。
 */
export function showError(view: StageView, kind: ErrorKind, opts: EndOptions = {}): void {
  removeVideo(view.stage);
  view.stage.dataset.state = 'waiting';
  view.spinner.hidden = true;
  hidePauseIcon(view);
  clearLiveLabel(view);
  view.overlay.setAttribute('role', 'alert');
  // 和其他 overlay 標題一樣附英文（block；設計師 12-18），文案不變
  setCopy(view.overlayTitle, errorKey(kind));
  view.result.replaceChildren(...(opts.newTest && kind === 'network' ? [newTestButton(view.stage.ownerDocument, opts.newTest)] : []));
  view.overlayTitle.focus();
}

/** 信令訊息 → 結束種類（沒有結束則回傳 null）。peer-left 前沒收到 terminate 視為 lost。 */
export function endKindForSignal(m: SignalMsg): EndKind | null {
  if (m.type === 'terminate') return m.reason;
  if (m.type === 'peer-left') return 'lost';
  return null;
}
