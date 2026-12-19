import { DEFAULT_DEADLINE_MS, INITIAL_TERMINATION_STATE, createFrame, recordFrameOutcome, type TerminationState } from '@anon/privacy-core';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/shared/config';
import { StallGuard } from '../src/sender/stall-guard';

/**
 * 模擬管線：每 tickMs 呼叫 guard.tick，把拒絕記入終止狀態；回傳終止時間（ms，相對擷取時間）或 null。
 * PM 12-19 P0：放行過以後，pipeline 不再把這些期限拒絕記入終止狀態，改交給 BusyGuard（同一個門檻 → 處理不及暫停，不終止；
 * busy-pause.test.ts）。這裡的 terminatedAt 因此是「到達門檻」的時間，StallGuard 本身的語意沒有變。
 */
function simulate(
  stallMs: number,
  opts: { tickMs?: number; horizonMs?: number; grace?: boolean } = {},
): { terminatedAt: number | null; discarded: boolean } {
  const tickMs = opts.tickMs ?? 33;
  const guard = new StallGuard(CONFIG.frameDeadlineMs);
  let state: TerminationState = INITIAL_TERMINATION_STATE;
  guard.begin(createFrame('f1', 0, 0));
  for (let t = 0; t <= (opts.horizonMs ?? 20_000); t += tickMs) {
    if (t >= stallMs) {
      const discarded = guard.end();
      return { terminatedAt: null, discarded };
    }
    for (const f of guard.tick(t, opts.grace ?? false)) {
      expect(f.state).toBe('REJECTED');
      expect(f.rejectReason).toBe('DEADLINE_EXCEEDED');
      state = recordFrameOutcome(state, { decision: 'REJECTED' }, { consecutiveRejectThreshold: CONFIG.consecutiveRejectThreshold });
      if (state.terminated) return { terminatedAt: t, discarded: false };
    }
  }
  return { terminatedAt: null, discarded: false };
}

describe('StallGuard (ADR-010 §6: worker hang ends the share well before analysisTimeoutMs)', () => {
  it('uses the production deadline and watchdog values', () => {
    expect(CONFIG.frameDeadlineMs).toBe(DEFAULT_DEADLINE_MS);
    expect(CONFIG.consecutiveRejectThreshold).toBe(30);
    expect(CONFIG.analysisTimeoutMs).toBe(15_000);
  });

  it('worker never answers → terminated about 1 s (30 frames) after the deadline, not after 15 s', () => {
    const { terminatedAt } = simulate(Number.POSITIVE_INFINITY);
    expect(terminatedAt).not.toBeNull();
    expect(terminatedAt!).toBeGreaterThanOrEqual(CONFIG.frameDeadlineMs);
    expect(terminatedAt! - CONFIG.frameDeadlineMs).toBeLessThanOrEqual(1100);
    expect(terminatedAt!).toBeLessThan(CONFIG.analysisTimeoutMs / 5);
  });

  it('still terminates on time when the timer is throttled (1 tick per 500 ms)', () => {
    const { terminatedAt } = simulate(Number.POSITIVE_INFINITY, { tickMs: 500 });
    expect(terminatedAt!).toBeLessThanOrEqual(CONFIG.frameDeadlineMs + 1500);
  });

  it('slow but within the deadline (1.3 s) → no rejection at all', () => {
    expect(simulate(1300)).toEqual({ terminatedAt: null, discarded: false });
  });

  it('a result that arrives after the frame was swept must be discarded', () => {
    expect(simulate(1700)).toEqual({ terminatedAt: null, discarded: true });
  });
});

describe('first-frame grace (ADR-011 補充 A)', () => {
  it('before any release (S4), a 2–7 s first frame never terminates and its result is kept', () => {
    for (const ms of [2000, 3500, 5000, 7000]) {
      expect(simulate(ms, { grace: true })).toEqual({ terminatedAt: null, discarded: false });
    }
  });

  it('during grace only the 15 s watchdog applies: no rejection at all, even past 15 s', () => {
    // 監視器在 pipeline 層：analysisTimeoutMs 到期 → fatal('timeout')，此時尚未放行任何影格 → 送出 0 幀
    expect(simulate(Number.POSITIVE_INFINITY, { grace: true, horizonMs: 20_000 })).toEqual({ terminatedAt: null, discarded: false });
    expect(CONFIG.analysisTimeoutMs).toBe(15_000);
  });

  it('once frames have been released, an overdue frame still terminates about 1 s after the deadline', () => {
    const { terminatedAt } = simulate(Number.POSITIVE_INFINITY, { grace: false });
    expect(terminatedAt! - CONFIG.frameDeadlineMs).toBeLessThanOrEqual(1100);
  });

  it('pipeline grants grace only while nothing has been released', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/sender/pipeline.ts', import.meta.url), 'utf8');
    expect(src).toContain('this.stall.tick(performance.now(), this.stats.released === 0)');
  });
});

describe('createImageBitmap blind spot (PM 12-18): the frame is watched from capturedAt, before scaling', () => {
  it('overdue is set once the frame is swept and cleared by end()', () => {
    const guard = new StallGuard(CONFIG.frameDeadlineMs);
    expect(guard.overdue).toBe(false);
    guard.begin(createFrame('f1', 0, 0));
    expect(guard.tick(CONFIG.frameDeadlineMs - 1)).toEqual([]);
    expect(guard.overdue).toBe(false);
    expect(guard.tick(CONFIG.frameDeadlineMs + 1)).toHaveLength(1);
    expect(guard.overdue).toBe(true);
    expect(guard.end()).toBe(true);
    expect(guard.overdue).toBe(false);
  });

  it('a scale that never returns ends the share like a worker hang (same StallGuard clock: deadline + about 1 s)', () => {
    // StallGuard 不分縮圖或分析：begin 在縮圖之前，所以縮圖卡住和 worker 卡死走同一條路
    const { terminatedAt } = simulate(Number.POSITIVE_INFINITY);
    expect(terminatedAt! - CONFIG.frameDeadlineMs).toBeLessThanOrEqual(1100);
  });

  it('pipeline: begin() before createImageBitmap; scaling has the 33 ms StallGuard tick and the analysisTimeoutMs watchdog; an overdue frame is not analysed', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/sender/pipeline.ts', import.meta.url), 'utf8');
    expect(src.match(/this\.stall\.begin\(/g)).toHaveLength(1);
    expect(src.match(/createImageBitmap\(/g)).toHaveLength(1);
    const begin = src.indexOf('this.stall.begin(frame);');
    const scale = src.indexOf('const scaling = this.captureBitmap(aw, ah, vf);'); // C1：processor 路徑多傳 VideoFrame（frame-source.test.ts）
    const skip = src.indexOf('if (this.stall.overdue) {');
    const analyse = src.indexOf('await this.analyze(frame.frameId, bitmap, dpiScale, capturedAt);');
    expect(src.indexOf('capturedAt = performance.now();')).toBeGreaterThan(0);
    expect(begin).toBeGreaterThan(src.indexOf('capturedAt = performance.now();'));
    expect(scale).toBeGreaterThan(begin);
    expect(skip).toBeGreaterThan(scale);
    expect(analyse).toBeGreaterThan(skip);
    const cap = src.slice(src.indexOf('private async captureBitmap('), src.indexOf('private analyze('));
    expect(cap).toContain('createImageBitmap(this.video, { resizeWidth: aw, resizeHeight: ah, resizeQuality: \'high\' })');
    // 12-19：監視器改用 this.watchdog（還沒放行過時隱藏期間不計時；busy-pause.test.ts）
    expect(cap).toMatch(/cancel = this\.watchdog\(\(\) => \{\n\s+this\.fatal\(this\.timeoutReason\(\)\);\n\s+resolve\(null\);/);
    expect(cap).toContain('if (!this.stallTick()) resolve(null);');
    expect(cap).toContain('}, 33);');
    expect(cap).toContain('Promise.race([pending, watchdog])');
    // 逾時後才回來的點陣圖要關閉；計時器在 finally 清掉
    expect(cap).toContain('if (r === null) void pending.then((b) => b.close(), () => undefined);');
    expect(cap).toMatch(/finally \{\n\s*cancel\(\);\n\s*window\.clearInterval\(stallTimer\);/);
    // 等待 worker 時也是同一個 stallTick
    const ana = src.slice(src.indexOf('private analyze('), src.indexOf('private timeoutReason('));
    expect(ana).toContain('if (!this.stallTick()) return done(null);');
    // 逾期的幀：關閉點陣圖、end()，不放行也不送分析
    expect(src.slice(skip, analyse)).toMatch(/bitmap\.close\(\);\n\s*this\.stall\.end\(\);/);
  });
});
