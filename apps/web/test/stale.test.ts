// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { STALE_RULES, StaleTracker } from '../src/shared/stale';
import { getView, setStale, showEnd } from '../src/viewer/stage';

describe('StaleTracker (ADR-011 §3, ui-spec §4 stale)', () => {
  it('no heartbeat yet or lastReleaseAgeMs = −1 → stale', () => {
    const s = new StaleTracker();
    expect(s.update(0).stale).toBe(true);
    const t = new StaleTracker();
    t.beat(0, -1);
    expect(t.update(10).stale).toBe(true);
  });

  it('enters immediately once extrapolated age exceeds 1500 ms (between heartbeats too)', () => {
    const s = new StaleTracker();
    s.beat(0, 200);
    expect(s.update(1000).stale).toBe(false); // age 1200
    expect(s.update(1300).stale).toBe(false); // age 1500
    const v = s.update(1301); // age 1501
    expect(v.stale).toBe(true);
    expect(v.announce).toBe('enter');
  });

  it('leaves only when a heartbeat reports ≤ 1000 ms AND stale lasted ≥ 2000 ms', () => {
    const s = new StaleTracker();
    s.beat(0, 1600);
    expect(s.update(0).stale).toBe(true); // 進入 @0
    s.beat(500, 900);
    expect(s.update(500).stale).toBe(true); // 未滿 2 秒
    s.beat(1500, 1200);
    expect(s.update(2100).stale).toBe(true); // 回報 1200 > 1000（遲滯區）
    s.beat(2200, 300);
    expect(s.update(2200).stale).toBe(false);
  });

  it('shows the second-stage detail after 5 s, keeps it for the stale period, announces recovery only then', () => {
    const s = new StaleTracker();
    s.beat(0, 2000);
    expect(s.update(0).showDetail).toBe(false);
    expect(s.update(3001).showDetail).toBe(true); // age 5001
    s.beat(3100, 1200);
    expect(s.update(3100).showDetail).toBe(true); // age 降回 1200 仍不收起
    s.beat(3200, 100);
    expect(s.update(3200)).toMatchObject({ stale: false, showDetail: false, announce: 'recovered' });
  });

  it('short stale periods recover silently; enter announcements are rate-limited to one per 30 s', () => {
    const s = new StaleTracker();
    const cycle = (t: number) => {
      s.beat(t, 1600);
      const a = s.update(t).announce;
      s.beat(t + 2000, 100);
      const b = s.update(t + 2000).announce;
      return [a, b];
    };
    expect(cycle(0)).toEqual(['enter', null]);
    expect(cycle(5000)).toEqual([null, null]); // 30 秒內不重複朗讀
    expect(cycle(STALE_RULES.announceEveryMs + 1)).toEqual(['enter', null]);
  });
});

describe('setStale DOM (host.html)', () => {
  beforeEach(() => {
    const html = readFileSync(resolve(import.meta.dirname, '../host.html'), 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body'), html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '').replace(/^<body[^>]*>/, '');
  });

  it('live → stale toggles data-state, badge, icon, status tone, detail and announces', () => {
    const view = getView();
    view.stage.dataset.state = 'live';
    setStale(view, { stale: true, ageMs: 6400, showDetail: true, announce: 'enter' });
    expect(view.stage.dataset.state).toBe('stale');
    expect(document.getElementById('stage-badge-text')!.textContent).toContain('6');
    expect(document.getElementById('stage-badge-icon')!.getAttribute('href')).toBe('#i-clock');
    expect(document.getElementById('stage-stale')!.hidden).toBe(false);
    const status = document.getElementById('viewer-status')!;
    expect([status.dataset.tone, status.dataset.live, status.getAttribute('role')]).toEqual(['warning', 'false', null]);
    expect(document.getElementById('viewer-announce')!.textContent).not.toBe('');
    // video 不會被移除
    expect(document.querySelector('.stage__notice')).toBeNull();
  });

  it('does nothing outside live/stale, and terminate overrides stale', () => {
    const view = getView();
    view.stage.dataset.state = 'waiting';
    setStale(view, { stale: true, ageMs: 9000, showDetail: true, announce: null });
    expect(view.stage.dataset.state).toBe('waiting');
    view.stage.dataset.state = 'live';
    setStale(view, { stale: true, ageMs: 9000, showDetail: true, announce: null });
    expect(showEnd(view, 'privacy_failure')).toBe('terminated');
    expect(document.getElementById('stage-stale')!.hidden).toBe(true);
    setStale(view, { stale: false, ageMs: 100, showDetail: false, announce: null });
    expect(view.stage.dataset.state).toBe('terminated');
  });
});
