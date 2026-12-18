// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../src/shared/i18n';
import { attachStream, endKindForSignal, getView, removeVideo, setStale, showEnd, showError, showPreparing, showReplaced, showWaiting } from '../src/viewer/stage';

const html = readFileSync(resolve(import.meta.dirname, '../host.html'), 'utf8');

function fakeStream() {
  const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
  const stream = new MediaStream();
  // happy-dom 的 MediaStream 沒有 getTracks，補上假的 track 以驗證 stop()
  Object.defineProperty(stream, 'getTracks', { value: () => tracks });
  return { stream, tracks };
}

beforeEach(() => {
  document.body.innerHTML = html.slice(html.indexOf('<body'), html.indexOf('</body>')).replace(/^<body[^>]*>/, '').replace(/<script[\s\S]*?<\/script>/g, '');
});

describe('viewer stage', () => {
  it('attaches the stream in a dedicated video element and goes live', () => {
    const view = getView();
    showWaiting(view, false);
    const { stream } = fakeStream();
    const v = attachStream(view, stream);
    expect(v.className).toBe('stage__video');
    expect(v.srcObject).toBe(stream);
    expect(view.stage.dataset.state).toBe('live');
    setStale(view, { stale: true, ageMs: 2000, showDetail: false, announce: null });
    expect(view.stage.dataset.state).toBe('stale');
    expect(view.stage.querySelector('video')).toBe(v); // stale 時 video 保留
  });

  it('terminate(privacy_failure) removes the video and its last frame before showing the message', () => {
    const view = getView();
    const { stream, tracks } = fakeStream();
    attachStream(view, stream);
    const kind = endKindForSignal({ type: 'terminate', reason: 'privacy_failure' });
    expect(kind).toBe('privacy_failure');
    const state = showEnd(view, kind!);
    expect(state).toBe('terminated');
    expect(document.querySelectorAll('video')).toHaveLength(0);
    for (const t of tracks) expect(t.stop).toHaveBeenCalled();
    expect(view.stage.dataset.state).toBe('terminated');
    expect(view.overlay.getAttribute('role')).toBe('alert');
    expect(view.overlayTitle.textContent).toContain('分享因隱私處理異常而結束');
    expect(view.result.textContent).toContain('本次未啟用錄影');
  });

  it('user_stop → ended, peer-left → lost; both remove the video', () => {
    for (const [msg, state] of [
      [{ type: 'terminate', reason: 'user_stop' }, 'ended'],
      [{ type: 'peer-left' }, 'lost'],
    ] as const) {
      const view = getView();
      attachStream(view, fakeStream().stream);
      expect(showEnd(view, endKindForSignal(msg)!)).toBe(state);
      expect(document.querySelectorAll('video')).toHaveLength(0);
    }
  });

  it('performance_insufficient → terminated alert with performance copy, no screenshot reminder', () => {
    const view = getView();
    attachStream(view, fakeStream().stream);
    expect(endKindForSignal({ type: 'terminate', reason: 'performance_insufficient' })).toBe('performance_insufficient');
    expect(showEnd(view, 'performance_insufficient')).toBe('terminated');
    expect(view.stage.querySelectorAll('video')).toHaveLength(0);
    expect(view.overlay.getAttribute('role')).toBe('alert');
    expect(view.overlayTitle.textContent).toContain('未送出任何畫面');
    const text = view.result.textContent ?? '';
    expect(text).toContain('不會自動重新連線');
    expect(text).not.toContain(t('viewer.terminated.copies'));
    expect(text).toContain(t('viewer.recording.none'));
  });

  it('S4 first-frame grace: heartbeat with lastReleaseAgeMs −1 shows the preparing overlay while waiting', () => {
    const view = getView();
    showWaiting(view, false);
    showPreparing(view);
    expect(view.stage.dataset.state).toBe('waiting');
    expect(view.spinner.hidden).toBe(false);
    expect(view.overlayTitle.textContent).toBe(t('viewer.preparing.title'));
    // 已有畫面或已結束時不覆蓋
    attachStream(view, fakeStream().stream);
    showPreparing(view);
    expect(view.stage.dataset.state).toBe('live');
  });

  it('non-ending messages do not end the session', () => {
    expect(endKindForSignal({ type: 'heartbeat', seq: 1, lastReleaseAgeMs: 0 })).toBeNull();
    expect(endKindForSignal({ type: 'offer', sdp: 'v=0' })).toBeNull();
  });

  it('removeVideo clears srcObject before removing', () => {
    const view = getView();
    const v = attachStream(view, fakeStream().stream);
    removeVideo(view.stage);
    expect(v.srcObject).toBeNull();
    expect(v.isConnected).toBe(false);
  });
});

describe('viewer overlay after live (designer 12-18)', () => {
  /** session-view.ts 在收到 track 時做的事：attachStream ＋ overlay 的 aria-label（viewer.live.announce）。 */
  const goLive = () => {
    const view = getView();
    attachStream(view, fakeStream().stream);
    view.overlay.setAttribute('aria-label', t('viewer.live.announce'));
    return view;
  };

  it('ended, terminated, lost, replaced and both errors drop the live aria-label', () => {
    const leave: [string, (v: ReturnType<typeof getView>) => void][] = [
      ['ended', (v) => showEnd(v, 'user_stop')],
      ['time limit', (v) => showEnd(v, 'time_limit')],
      ['terminated', (v) => showEnd(v, 'privacy_failure')],
      ['performance', (v) => showEnd(v, 'performance_insufficient')],
      ['lost', (v) => showEnd(v, 'lost')],
      ['replaced', (v) => showReplaced(v)],
      ['network error', (v) => showError(v, 'network', { newTest: () => undefined })],
      ['browser error', (v) => showError(v, 'browser')],
    ];
    for (const [name, fn] of leave) {
      const view = goLive();
      expect(view.overlay.getAttribute('aria-label'), name).toBe(t('viewer.live.announce'));
      fn(view);
      expect(view.overlay.hasAttribute('aria-label'), name).toBe(false);
    }
  });

  it('stale keeps the live aria-label (still the live screen)', () => {
    const view = goLive();
    setStale(view, { stale: true, ageMs: 3000, showDetail: true, announce: 'enter' });
    expect(view.overlay.getAttribute('aria-label')).toBe(t('viewer.live.announce'));
  });

  it('the error titles carry the English line like every other overlay title (copy unchanged)', () => {
    for (const kind of ['network', 'browser'] as const) {
      const view = getView();
      showError(view, kind, kind === 'network' ? { newTest: () => undefined } : {});
      const en = view.overlayTitle.querySelector('span.en');
      expect(en, kind).not.toBeNull();
      expect(en!.getAttribute('lang')).toBe('en');
      expect(en!.className).toBe('en'); // block，不是 inline
      const zh = [...view.overlayTitle.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('');
      expect(zh).toBe(t(`viewer.error.${kind}`));
      expect(en!.textContent!.length).toBeGreaterThan(0);
      expect(document.activeElement).toBe(view.overlayTitle);
    }
  });
});
