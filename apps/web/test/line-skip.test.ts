/** H0'：行片段對 5 個 reason 停止投影，預設關閉（PM 12-16，等 tune OCR 與 split E2E 定案）。 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TextBox } from '@anon/privacy-core';

const ctx = { frameWidth: 1920, frameHeight: 1080, dpiScale: 1, locale: 'zh-TW' } as const;
const box = (id: string, text: string, x: number, w: number): TextBox => ({ id, text, rect: { x, y: 10, w, h: 22 }, confidence: 0.97, fontPx: 14.67 });
// 「台北市信義區」｜「松仁路100號」：串起來才是 ADDRESS_PATTERN
const boxes = [box('a', '台北市信義區', 100, 90), box('b', '松仁路100號', 192, 90)];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('LINE_SKIP_REASONS（H0\'）', () => {
  it('清單是 PM 裁定的 5 個 reason', async () => {
    const { LINE_SKIP_REASONS } = await import('../src/sender/lines');
    expect([...LINE_SKIP_REASONS].sort()).toEqual(['ADDRESS_PATTERN', 'BALANCE_LABEL_INLINE', 'LABEL_ADJ_NAME', 'NAME_PATTERN', 'RESIDENCE_UNIT']);
  });

  it('預設關閉：行片段照舊投影這些 reason', async () => {
    const { LINE_SKIP_ENABLED, lineCandidates } = await import('../src/sender/lines');
    expect(LINE_SKIP_ENABLED).toBe(false);
    const reasons = lineCandidates(boxes, ctx).map((c) => c.reason);
    expect(reasons.length).toBeGreaterThan(0);
  });

  it('VITE_LINE_SKIP=1：清單內的 reason 不投影，其他照舊', async () => {
    const off = (await import('../src/sender/lines')).lineCandidates(boxes, ctx).map((c) => c.reason);
    vi.resetModules();
    vi.stubEnv('VITE_LINE_SKIP', '1');
    const { LINE_SKIP_ENABLED, LINE_SKIP_REASONS, lineCandidates } = await import('../src/sender/lines');
    expect(LINE_SKIP_ENABLED).toBe(true);
    const on = lineCandidates(boxes, ctx).map((c) => c.reason);
    expect(on.filter((r) => LINE_SKIP_REASONS.has(r))).toEqual([]);
    expect(on).toEqual(off.filter((r) => !LINE_SKIP_REASONS.has(r)));
  });
});
