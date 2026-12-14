import { describe, expect, it } from 'vitest';
import { SELFTEST_CHAR_RANGE, SELFTEST_TARGET_CHARS, SELFTEST_TARGETS, countChars, drawSelftestScreen } from '../src/sender/selftest-screen';

/** 記錄 fillText 的假 2D context（measureText：CJK 16 px、其他 9 px）。 */
function fakeCtx() {
  const drawn: string[] = [];
  const ctx = {
    fillStyle: '',
    font: '',
    textBaseline: '',
    fillRect() {},
    fillText(t: string) {
      drawn.push(t);
    },
    measureText(t: string) {
      return { width: [...t].reduce((w, c) => w + (/[　-鿿]/.test(c) ? 16 : 9), 0) };
    },
  };
  return { ctx: ctx as unknown as OffscreenCanvasRenderingContext2D, drawn };
}

describe('self-test screen density (ADR-005 supplement A)', () => {
  it('draws 380–440 non-space characters including the fake PII targets', () => {
    const { ctx, drawn } = fakeCtx();
    const r = drawSelftestScreen(ctx, 1920, 1080);
    const total = drawn.reduce((n, t) => n + countChars(t), 0);
    expect(r.chars).toBe(total);
    expect(total).toBeGreaterThanOrEqual(SELFTEST_CHAR_RANGE[0]);
    expect(total).toBeLessThanOrEqual(SELFTEST_CHAR_RANGE[1]);
    expect(SELFTEST_TARGET_CHARS).toBeGreaterThanOrEqual(SELFTEST_CHAR_RANGE[0]);
    for (const t of SELFTEST_TARGETS) expect(drawn).toContain(t.text);
    expect(r.regions).toHaveLength(SELFTEST_TARGETS.length);
  });

  it('counts CJK as 1 each and ignores whitespace', () => {
    expect(countChars('NT$ 1,280')).toBe(8);
    expect(countChars('會員中心')).toBe(4);
  });

  it('the dense probe screen (~1500 chars) fits on 1080p', () => {
    const { ctx } = fakeCtx();
    const r = drawSelftestScreen(ctx, 1920, 1080, 1500);
    expect(r.chars).toBeGreaterThan(1400);
    expect(r.chars).toBeLessThanOrEqual(1500);
  });
});
