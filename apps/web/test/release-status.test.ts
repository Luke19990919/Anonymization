import { describe, expect, it } from 'vitest';
import { ReleaseStatusTracker, p95 } from '../src/shared/release-status';
import { HeartbeatMonitor } from '../src/shared/heartbeat';

describe('p95', () => {
  it('uses nearest-rank', () => {
    expect(p95([])).toBeNull();
    expect(p95([5])).toBe(5);
    expect(p95(Array.from({ length: 100 }, (_, i) => i + 1))).toBe(95);
  });
});

describe('ReleaseStatusTracker (ADR-003 §5)', () => {
  it('normal ≤1000, slow >1000, critical >1300', () => {
    const a = new ReleaseStatusTracker();
    a.released(0, 900);
    expect(a.status(0)).toBe('normal');
    const b = new ReleaseStatusTracker();
    b.released(0, 1100);
    expect(b.status(0)).toBe('slow');
    const c = new ReleaseStatusTracker();
    c.released(0, 1400);
    expect(c.status(0)).toBe('critical');
  });

  it('10 consecutive rejects is critical; a release resets the streak', () => {
    const tr = new ReleaseStatusTracker();
    for (let i = 0; i < 9; i++) tr.rejected(0, 100);
    expect(tr.raw(0)).toBe('normal');
    tr.rejected(0, 100);
    expect(tr.raw(0)).toBe('critical');
    tr.released(0, 100);
    expect(tr.raw(0)).toBe('normal');
  });

  it('worsens immediately but needs 3s of better samples to recover', () => {
    const tr = new ReleaseStatusTracker();
    tr.released(0, 1500);
    expect(tr.status(0)).toBe('critical');
    // 舊樣本在 10 秒視窗後過期，之後都是快的影格
    for (let t = 10_001; t <= 13_100; t += 100) tr.released(t, 200);
    expect(tr.status(10_100)).toBe('critical'); // 剛好轉好，還沒滿 3 秒
    expect(tr.status(12_000)).toBe('critical');
    expect(tr.status(13_100)).toBe('normal');
  });

  it('counts deadline-rejected frames in the latency window', () => {
    const tr = new ReleaseStatusTracker();
    tr.released(0, 500);
    tr.rejected(0, 1600);
    expect(tr.raw(0)).toBe('critical');
  });
});

describe('HeartbeatMonitor', () => {
  it('does not expire before armed, expires after timeout', () => {
    const m = new HeartbeatMonitor(100);
    expect(m.expired(10_000)).toBe(false);
    m.arm(0);
    m.arm(50);
    expect(m.expired(100)).toBe(false);
    expect(m.expired(101)).toBe(true);
    m.beat(101);
    expect(m.expired(150)).toBe(false);
  });
});
