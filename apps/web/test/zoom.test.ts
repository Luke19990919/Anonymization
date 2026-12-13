import { describe, expect, it, vi } from 'vitest';
import { ZOOM_TOLERANCE, checkPageZoom, isChromium, stillSupported, watchDisplay } from '../src/shared/zoom';

/** Chrome 159（macOS，視窗 1400 px）實測：outerWidth 不變、innerWidth ÷ 縮放（見 docs/architecture/web-zoom-findings.md） */
const CHROME_MEASURED = [
  { zoom: 1, outerWidth: 1400, innerWidth: 1400 },
  { zoom: 0.9, outerWidth: 1400, innerWidth: 1555 },
  { zoom: 1.1, outerWidth: 1400, innerWidth: 1272 },
  { zoom: 1.25, outerWidth: 1400, innerWidth: 1120 },
  { zoom: 1.5, outerWidth: 1400, innerWidth: 933 },
  { zoom: 2, outerWidth: 1400, innerWidth: 700 },
];

describe('checkPageZoom (ADR-004 補充 A)', () => {
  it('passes only 100% among the measured Chrome zoom levels', () => {
    for (const m of CHROME_MEASURED) expect(checkPageZoom(m).ok, `zoom ${m.zoom}`).toBe(m.zoom === 1);
  });
  it('tolerance is ±3%', () => {
    expect(ZOOM_TOLERANCE).toBe(0.03);
    expect(checkPageZoom({ outerWidth: 1030, innerWidth: 1000 }).ok).toBe(true);
    expect(checkPageZoom({ outerWidth: 1031, innerWidth: 1000 }).ok).toBe(false);
    expect(checkPageZoom({ outerWidth: 970, innerWidth: 1000 }).ok).toBe(true);
    expect(checkPageZoom({ outerWidth: 969, innerWidth: 1000 }).ok).toBe(false);
  });
  it('side DevTools / sidebar distort the ratio → blocked (cannot confirm)', () => {
    // 實測：DevTools 停靠在側邊，100% 縮放下 outerWidth 1400、innerWidth 845
    expect(checkPageZoom({ outerWidth: 1400, innerWidth: 845 })).toMatchObject({ ok: false, reason: 'zoomed' });
  });
  it('missing or invalid values → unreliable', () => {
    for (const v of [
      { outerWidth: 0, innerWidth: 1000 },
      { outerWidth: 1000, innerWidth: 0 },
      { outerWidth: Number.NaN, innerWidth: 1000 },
    ]) {
      expect(checkPageZoom(v)).toEqual({ ok: false, reason: 'unreliable' });
    }
  });
});

describe('isChromium', () => {
  it('Chrome and Edge are Chromium; Firefox and Safari (no userAgentData) are not', () => {
    expect(isChromium({ brands: [{ brand: 'Google Chrome' }, { brand: 'Chromium' }] })).toBe(true);
    expect(isChromium({ brands: [{ brand: 'Microsoft Edge' }, { brand: 'Chromium' }] })).toBe(true);
    expect(isChromium(undefined)).toBe(false);
    expect(isChromium({ brands: [] })).toBe(false);
  });
});

describe('stillSupported (mid-share re-evaluation)', () => {
  const start = { dpr: 2, screenWidth: 1470, screenHeight: 956 };
  const now = { ...start, outerWidth: 1400, innerWidth: 1400 };
  it('unchanged → ok', () => expect(stillSupported(start, now)).toBe(true));
  it('page zoom → not ok', () => expect(stillSupported(start, { ...now, dpr: 2.2, innerWidth: 1272 })).toBe(false));
  it('dpr change alone (moved to another screen) → not ok', () => expect(stillSupported(start, { ...now, dpr: 1 })).toBe(false));
  it('screen size change → not ok', () => expect(stillSupported(start, { ...now, screenWidth: 1920 })).toBe(false));
  it('window resize at 100% → still ok', () => expect(stillSupported(start, { ...now, outerWidth: 900, innerWidth: 900 })).toBe(true));
});

/** 假 window：可改值、觸發 resize 與 matchMedia change */
function fakeWindow() {
  const listeners: Record<string, Set<() => void>> = { resize: new Set() };
  const mqlListeners = new Set<() => void>();
  const w = {
    devicePixelRatio: 2,
    outerWidth: 1400,
    innerWidth: 1400,
    screen: { width: 1470, height: 956 },
    addEventListener: (t: string, f: () => void) => listeners[t]?.add(f),
    removeEventListener: (t: string, f: () => void) => listeners[t]?.delete(f),
    matchMedia: () => ({
      addEventListener: (_: string, f: () => void) => mqlListeners.add(f),
      removeEventListener: (_: string, f: () => void) => mqlListeners.delete(f),
    }),
    setInterval: (f: () => void, ms: number) => setInterval(f, ms),
    clearInterval: (id: number) => clearInterval(id),
  };
  return {
    w: w as unknown as Window,
    raw: w,
    resize: () => [...listeners.resize!].forEach((f) => f()),
    dprChange: () => [...mqlListeners].forEach((f) => f()),
    listenerCount: () => listeners.resize!.size + mqlListeners.size,
  };
}

describe('watchDisplay', () => {
  const start = { dpr: 2, screenWidth: 1470, screenHeight: 956 };

  it('fires once on page zoom (resize event) and stops listening', () => {
    const f = fakeWindow();
    const cb = vi.fn();
    watchDisplay(start, cb, f.w);
    f.resize();
    expect(cb).not.toHaveBeenCalled();
    Object.assign(f.raw, { devicePixelRatio: 2.2, innerWidth: 1272 });
    f.resize();
    f.resize();
    expect(cb).toHaveBeenCalledTimes(1);
    expect(f.listenerCount()).toBe(0);
  });

  it('fires on dpr change (matchMedia resolution)', () => {
    const f = fakeWindow();
    const cb = vi.fn();
    watchDisplay(start, cb, f.w);
    f.raw.devicePixelRatio = 1;
    f.dprChange();
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('falls back to a 1 s poll if events are missed', () => {
    vi.useFakeTimers();
    try {
      const f = fakeWindow();
      const cb = vi.fn();
      watchDisplay(start, cb, f.w);
      f.raw.innerWidth = 1120; // 125%，沒有觸發事件
      vi.advanceTimersByTime(1000);
      expect(cb).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('fires immediately if already non-compliant, and stop() detaches everything', () => {
    const f = fakeWindow();
    const cb = vi.fn();
    f.raw.innerWidth = 700;
    watchDisplay(start, cb, f.w);
    expect(cb).toHaveBeenCalledTimes(1);
    const g = fakeWindow();
    const stop = watchDisplay(start, vi.fn(), g.w);
    stop();
    expect(g.listenerCount()).toBe(0);
  });
});
