/**
 * 管理者觀看區的 DOM 邏輯（可在 happy-dom 測試）。
 * terminated／lost／ended：同一個 tick 內先移除 video（含最後一幀），再切換狀態、顯示說明（ui-spec §4）。
 */
import { setCopy, t } from '../shared/i18n';
import type { SignalMsg } from '../shared/protocol';

export type StageState = 'waiting' | 'live' | 'slow' | 'ended' | 'terminated' | 'lost';
export type EndKind = 'privacy_failure' | 'user_stop' | 'lost';
export type ErrorKind = 'invalidLink' | 'occupied' | 'browser' | 'network';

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

export function setSlow(view: StageView, slow: boolean): void {
  const s = view.stage.dataset.state;
  if (s === 'live' || s === 'slow') view.stage.dataset.state = slow ? 'slow' : 'live';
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
  const doc = view.stage.ownerDocument;
  const state: StageState = kind === 'privacy_failure' ? 'terminated' : kind === 'user_stop' ? 'ended' : 'lost';
  const base = state === 'terminated' ? 'viewer.terminated' : state === 'ended' ? 'viewer.ended' : 'viewer.lost';
  view.stage.dataset.state = state;
  view.spinner.hidden = true;
  view.overlay.setAttribute('role', state === 'ended' ? 'status' : 'alert');
  setCopy(view.overlayTitle, `${base}.title`);
  const rows: HTMLElement[] = [para(doc, 'muted', t(`${base}.body`)), para(doc, 'result__row', t('viewer.recording.none'))];
  if (state === 'terminated') {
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
  view.overlayTitle.textContent = t(`viewer.error.${kind}`);
  view.result.replaceChildren();
}

/** 信令訊息 → 結束種類（沒有結束則回傳 null）。peer-left 前沒收到 terminate 視為 lost。 */
export function endKindForSignal(m: SignalMsg): EndKind | null {
  if (m.type === 'terminate') return m.reason;
  if (m.type === 'peer-left') return 'lost';
  return null;
}
