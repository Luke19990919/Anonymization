/**
 * 管理者觀看區的 DOM 邏輯（可在 happy-dom 測試）。
 * terminated／lost／ended：同一個 tick 內先移除 video（含最後一幀），再切換狀態、顯示說明（ui-spec §4）。
 */
import { setCopy, t } from '../shared/i18n';
import type { SignalMsg } from '../shared/protocol';
import type { StaleView } from '../shared/stale';

export type StageState = 'waiting' | 'live' | 'stale' | 'ended' | 'terminated' | 'lost';
export type EndKind = 'privacy_failure' | 'performance_insufficient' | 'user_stop' | 'lost';
/**
 * 舊的 view.html#room= 流程在 B1 之下已不能用（{room} 請求回 400）；step 3 改成靜態舊連結頁（legacy.*）。
 * 在那之前：連結讀不出 → legacyLink（顯示 legacy.title）；occupied 在 v2 沒有了（第二個觀看者是 4000 取代），併入 network。
 */
export const ERROR_KINDS = ['legacyLink', 'browser', 'network'] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];
export const errorKey = (kind: ErrorKind): string => (kind === 'legacyLink' ? 'legacy.title' : `viewer.error.${kind}`);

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
  view.stage.dataset.state = 'live';
  view.overlay.setAttribute('role', 'status');
  view.overlayTitle.textContent = '';
  view.result.replaceChildren();
  return v;
}

export function showWaiting(view: StageView, connecting: boolean): void {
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

function para(doc: Document, cls: string, text: string): HTMLElement {
  const p = doc.createElement('p');
  p.className = cls;
  p.textContent = text;
  return p;
}

/** 結束：先移除畫面，再顯示說明。回傳新的 stage 狀態。 */
export function showEnd(view: StageView, kind: EndKind): StageState {
  removeVideo(view.stage); // 第一步
  const staleBox = view.stage.ownerDocument.getElementById('stage-stale');
  if (staleBox) staleBox.hidden = true;
  const doc = view.stage.ownerDocument;
  const perf = kind === 'performance_insufficient';
  const state: StageState = kind === 'privacy_failure' || perf ? 'terminated' : kind === 'user_stop' ? 'ended' : 'lost';
  const base = perf ? 'viewer.terminated.performance' : state === 'terminated' ? 'viewer.terminated' : state === 'ended' ? 'viewer.ended' : 'viewer.lost';
  view.stage.dataset.state = state;
  view.spinner.hidden = true;
  view.overlay.setAttribute('role', state === 'ended' ? 'status' : 'alert');
  setCopy(view.overlayTitle, `${base}.title`);
  const rows: HTMLElement[] = [para(doc, 'muted', t(`${base}.body`)), para(doc, 'result__row', t('viewer.recording.none'))];
  if (perf) {
    // 沒有送出過任何畫面 → 不提醒刪除截圖（ui-spec §4 處理速度不足而結束）
    rows.push(para(doc, 'muted', t('viewer.terminated.performance.next')));
  } else if (state === 'terminated') {
    rows.push(para(doc, 'muted', t('viewer.terminated.next')), para(doc, 'fine-print', t('viewer.terminated.copies')));
  }
  view.result.replaceChildren(...rows);
  if (state !== 'ended') view.overlayTitle.focus();
  return state;
}

export function showError(view: StageView, kind: ErrorKind): void {
  removeVideo(view.stage);
  view.stage.dataset.state = 'waiting';
  view.spinner.hidden = true;
  view.overlayTitle.textContent = t(errorKey(kind));
  view.result.replaceChildren();
}

/** 信令訊息 → 結束種類（沒有結束則回傳 null）。peer-left 前沒收到 terminate 視為 lost。 */
export function endKindForSignal(m: SignalMsg): EndKind | null {
  if (m.type === 'terminate') return m.reason;
  if (m.type === 'peer-left') return 'lost';
  return null;
}
