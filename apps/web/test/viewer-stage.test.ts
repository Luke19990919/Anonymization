// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { attachStream, endKindForSignal, getView, removeVideo, setSlow, showEnd, showWaiting } from '../src/viewer/stage';

const html = readFileSync(resolve(import.meta.dirname, '../view.html'), 'utf8');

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
    setSlow(view, true);
    expect(view.stage.dataset.state).toBe('slow');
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
