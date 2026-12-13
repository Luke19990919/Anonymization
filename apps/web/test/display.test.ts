import { describe, expect, it } from 'vitest';
import { planDisplay, requiredScalePercent } from '../src/shared/display';

// ADR-004 表格：螢幕、dpr、s、結果。
// 注意：ADR 表格把 2880×1800 的 s 寫成 0.85；依公式 √(2073600/5184000) = 0.632（s×dpr = 1.26，結論同樣是支援）。
const TABLE: Array<[string, number, number, number, number, boolean]> = [
  ['1920×1080', 1920, 1080, 1, 1.0, true],
  ['MacBook 2880×1800', 2880, 1800, 2, 0.632, true],
  ['4K dpr 2', 3840, 2160, 2, 0.5, true],
  ['4K dpr 1.5', 3840, 2160, 1.5, 0.5, false],
  ['2560×1440 dpr 1', 2560, 1440, 1, 0.75, false],
];

describe('planDisplay (ADR-004)', () => {
  for (const [name, w, h, dpr, s, ok] of TABLE) {
    it(`${name} → ${ok ? '支援' : '擋'}`, () => {
      const r = planDisplay({ width: w, height: h, dpr, screenWidth: w / dpr });
      expect(r.ok).toBe(ok);
      if (r.ok) {
        expect(r.scale).toBeCloseTo(s, 2);
        expect(r.dpiScale).toBeCloseTo(dpr * r.scale, 9);
        expect(r.analysisWidth).toBe(Math.round(w * r.scale));
        expect(r.analysisHeight).toBe(Math.round(h * r.scale));
        expect(r.analysisWidth * r.analysisHeight).toBeLessThanOrEqual(1920 * 1080 + 4000);
      } else {
        expect(r.reason).toBe('too_small_text');
        expect(r.scale).toBeCloseTo(s, 2);
      }
    });
  }

  it('blocks when screen.width × dpr differs from capture width by more than 2%', () => {
    // 分享了另一個螢幕：瀏覽器所在螢幕 1440 CSS px × 2 = 2880，但擷取寬 1920
    expect(planDisplay({ width: 1920, height: 1080, dpr: 2, screenWidth: 1440 })).toEqual({ ok: false, reason: 'dpr_mismatch' });
    // 2% 以內可以
    expect(planDisplay({ width: 1920, height: 1080, dpr: 1, screenWidth: 1900 }).ok).toBe(true);
    expect(planDisplay({ width: 1920, height: 1080, dpr: 1, screenWidth: 1880 }).ok).toBe(false);
  });

  it('rejects invalid input', () => {
    expect(planDisplay({ width: 0, height: 1080, dpr: 1, screenWidth: 1920 })).toEqual({ ok: false, reason: 'invalid' });
    expect(planDisplay({ width: 1920, height: 1080, dpr: Number.NaN, screenWidth: 1920 }).ok).toBe(false);
  });
});

describe('requiredScalePercent', () => {
  it('rounds 1/s up to the next scale step', () => {
    expect(requiredScalePercent(0.5)).toBe(200); // 4K
    expect(requiredScalePercent(0.75)).toBe(150); // 2560×1440
    expect(requiredScalePercent(0.8)).toBe(125);
    expect(requiredScalePercent(0.3)).toBe(300);
  });
});

import { signalingOrigins } from '../vite.config';

describe('CSP connect-src from VITE_SIGNALING_URL', () => {
  it('pins a fixed signaling origin, never a wildcard or plaintext (except loopback)', () => {
    expect(signalingOrigins('wss://sig.example.com')).toEqual(['https://sig.example.com', 'wss://sig.example.com']);
    expect(signalingOrigins(undefined)).toEqual([]);
    expect(() => signalingOrigins('ws://sig.example.com')).toThrow();
    expect(() => signalingOrigins('wss://*.workers.dev')).toThrow();
    expect(signalingOrigins('ws://127.0.0.1:8787')).toEqual(['http://127.0.0.1:8787', 'ws://127.0.0.1:8787']);
  });
});
