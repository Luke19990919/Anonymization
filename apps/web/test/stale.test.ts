// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/shared/config';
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

  it('enters immediately once extrapolated age exceeds 1500 ms (between heartbeats too, counting only the time past the 1 s heartbeat interval)', () => {
    const s = new StaleTracker();
    s.beat(0, 200);
    expect(s.update(1000)).toMatchObject({ stale: false, ageMs: 200 }); // 下一次心跳還沒遲到
    expect(s.update(2300)).toMatchObject({ stale: false, ageMs: 1500 }); // 200 + (2300 − 1000)
    const v = s.update(2301); // age 1501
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
    expect(s.update(4000).showDetail).toBe(false); // age 2000 + 3000 = 5000
    expect(s.update(4001).showDetail).toBe(true); // age 5001
    s.beat(4100, 1200);
    expect(s.update(4100).showDetail).toBe(true); // age 降回 1200 仍不收起
    s.beat(4200, 100);
    expect(s.update(4200)).toMatchObject({ stale: false, showDetail: false, announce: 'recovered' });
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

/**
 * PM 12-19：age 只把「心跳比預期晚到」的時間算進去（QA bg：背景分頁放行間隔都 ≤ 1.5 秒，舊算法卻約 2/3 的時間顯示 stale）。
 * viewer 每 250 ms 呼叫一次 update（session-view.ts），這裡照同樣的節奏取樣。
 */
describe('StaleTracker: background cadence vs. a real stop (PM 12-19, QA bg)', () => {
  /** 從 from 到 to，每 250 ms 取樣一次；回傳第一次 stale 的時間（沒有就 null） */
  function firstStale(s: StaleTracker, from: number, to: number, beats: Array<[number, number]> = []): number | null {
    const queue = [...beats];
    for (let t = from; t <= to; t += 250) {
      while (queue.length && queue[0]![0] <= t) {
        const [at, age] = queue.shift()!;
        s.beat(at, age);
      }
      if (s.update(t).stale) return t;
    }
    return null;
  }

  it('the heartbeat grace equals the sender heartbeat interval; the 5 s heartbeat timeout is unchanged', () => {
    expect(STALE_RULES.heartbeatGraceMs).toBe(CONFIG.heartbeatIntervalMs);
    expect(CONFIG.heartbeatTimeoutMs).toBe(5000);
    expect(STALE_RULES.enterAfterMs).toBe(1500); // ui-spec §4 的數字不變
    const sv = readFileSync(resolve(import.meta.dirname, '../src/viewer/session-view.ts'), 'utf8');
    expect(sv).toContain('new HeartbeatMonitor(CONFIG.heartbeatTimeoutMs)');
  });

  it('background cadence (QA bg: releases alternate ~200 / ~800 ms, heartbeat every 1000–1020 ms, reported ≤ 850) never enters stale over 7 minutes', () => {
    const s = new StaleTracker();
    // sender：放行間隔 200、800 交替，偶爾 850
    const releases: number[] = [];
    for (let t = 0, i = 0; t < 7 * 60_000; i++) {
      releases.push(t);
      t += i % 2 ? (i % 7 === 0 ? 850 : 800) : 200;
    }
    let ri = 0;
    const beats: Array<[number, number]> = [];
    let maxReported = 0;
    for (let k = 0, sendAt = 500; sendAt < 7 * 60_000; k++) {
      while (ri + 1 < releases.length && releases[ri + 1]! <= sendAt) ri++;
      const reported = sendAt - releases[ri]!;
      maxReported = Math.max(maxReported, reported);
      beats.push([sendAt + 15, reported]); // 傳遞約 15 ms
      sendAt += 1000 + (k % 3 === 0 ? 20 : k % 3 === 1 ? 0 : 10); // 心跳間隔 1000–1020
    }
    expect(maxReported).toBeLessThanOrEqual(850);
    expect(maxReported).toBeGreaterThan(700);
    s.beat(beats[0]![0], beats[0]![1]);
    expect(firstStale(s, beats[0]![0], 7 * 60_000, beats.slice(1))).toBeNull();
  });

  it('worst case of that cadence (reported 850, next heartbeat 1020 ms later) stays under 1500', () => {
    const s = new StaleTracker();
    s.beat(0, 850);
    expect(s.update(1020)).toMatchObject({ stale: false, ageMs: 870 });
  });

  it('heartbeats stop → stale within about 2 s (reported 500 → 2.0 s; reported 0 → 2.5 s at most), before the 5 s heartbeat timeout', () => {
    for (const [reported, by] of [
      [500, 2000],
      [850, 1650],
      [0, 2500],
    ] as const) {
      const s = new StaleTracker();
      s.beat(10_000, reported);
      expect(s.update(10_000 + by).stale, `reported ${reported}`).toBe(false);
      const v = s.update(10_000 + by + 1);
      expect(v.stale, `reported ${reported}`).toBe(true);
      expect(v.announce).toBe('enter');
      expect(by + 1).toBeLessThan(CONFIG.heartbeatTimeoutMs);
    }
  });

  it('sender frozen for > 1.5 s while heartbeats keep coming → stale at the first heartbeat that reports > 1500 (within 2.5 s of the last release)', () => {
    const s = new StaleTracker();
    // 正常運作到 t = 20000：每 1000 ms 一次心跳，回報 300
    const beats: Array<[number, number]> = [];
    for (let at = 0; at <= 20_000; at += 1000) beats.push([at, 300]);
    // t = 20200 最後一次放行之後凍結；心跳照常，回報值一直變大
    const lastRelease = 20_200;
    for (let at = 21_000; at <= 30_000; at += 1000) beats.push([at, at - lastRelease]);
    s.beat(0, 300);
    const at = firstStale(s, 0, 30_000, beats.slice(1));
    expect(at).not.toBeNull();
    expect(at!).toBeGreaterThan(lastRelease + 1500);
    expect(at!).toBeLessThanOrEqual(lastRelease + 2500);
    expect(at).toBe(22_000); // 第一次回報 1800 的心跳
  });

  it('the old extrapolation (reported + all time since the heartbeat) would flap on that cadence — kept as the reason for the change', () => {
    const old = (reported: number, sinceBeat: number) => reported + sinceBeat;
    expect(old(850, 1000)).toBeGreaterThan(STALE_RULES.enterAfterMs);
    const s = new StaleTracker();
    s.beat(0, 850);
    expect(s.update(1000).ageMs).toBe(850);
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
