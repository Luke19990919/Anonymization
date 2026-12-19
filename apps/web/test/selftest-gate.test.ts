import { describe, expect, it } from 'vitest';
import {
  COVERAGE_FAILED_CODE,
  SELFTEST_EXTRA_RUNS,
  SELFTEST_FIRST_RUNS,
  perfUi,
  sequentialSelftest,
  speedVerdict,
  type SelftestResult,
  type SelftestVerdict,
} from '../src/sender/selftest-gate';
import { CONFIG } from '../src/shared/config';

/**
 * S2 速度門檻的序列檢定（ADR-005 §5 的 p95 < CONFIG.selftestP95MaxMs，12-19 起 1300 ms，補充 D；v8.1 PM 12-16 核准）與「電腦較忙」的畫面決定（P2、設計師草稿 §1）。
 * 安全條件：覆蓋失敗（合成 PII 沒有全部遮住）→ 不追加、不重試，畫面上不能出現任何 slow／busy 的文案。
 */
const L = CONFIG.selftestP95MaxMs;
const fast = (n: number) => Array.from({ length: n }, () => 500);
const res = (runsMs: number[] | undefined, ok = true, code = ok ? 'ok' : COVERAGE_FAILED_CODE): SelftestResult => ({
  type: 'selftest-result',
  ok,
  code,
  ms: Math.max(...(runsMs ?? [Infinity])),
  words: 400,
  targets: 6,
  ...(runsMs ? { runsMs } : {}),
});
/** 假的 worker：依序回傳 batches 的結果，並記錄每次要求幾次 */
function fakeRun(batches: SelftestResult[]) {
  const asked: number[] = [];
  const run = async (n: number) => {
    asked.push(n);
    const r = batches.shift();
    if (!r) throw new Error('unexpected extra selftest batch');
    return r;
  };
  return { run, asked };
}

describe('speedVerdict (sequential p95 test)', () => {
  it('5 runs: all under → pass; exactly one at/over → more; two → fail', () => {
    expect(speedVerdict(fast(5))).toBe('pass');
    expect(speedVerdict([500, 500, L, 500, 500])).toBe('more'); // 剛好等於門檻算超過（p95 < 門檻）
    expect(speedVerdict([500, L + 200, 500, L + 100, 500])).toBe('fail');
  });
  it('20 runs: at most one at/over → pass (nearest-rank p95 < limit); two → fail', () => {
    expect(speedVerdict([...fast(19), L + 200])).toBe('pass');
    expect(speedVerdict([...fast(18), L + 200, L + 1])).toBe('fail');
  });
  it('NaN / Infinity count as over; any other length fails', () => {
    expect(speedVerdict([500, 500, Number.NaN, 500, 500])).toBe('more');
    expect(speedVerdict([500, Infinity, Number.NaN, 500, 500])).toBe('fail');
    expect(speedVerdict(fast(4))).toBe('fail');
    expect(speedVerdict(fast(6))).toBe('fail');
    expect(speedVerdict([])).toBe('fail');
  });
});

describe('sequentialSelftest', () => {
  it('passes on 5 fast runs without asking for more', async () => {
    const f = fakeRun([res(fast(5))]);
    const o = await sequentialSelftest(f.run);
    expect(o.verdict).toBe('pass');
    expect(f.asked).toEqual([SELFTEST_FIRST_RUNS]);
  });

  it('one slow run → 15 more; ≤ 1 slow in 20 passes, and the reported ms is the p95 of all 20', async () => {
    const f = fakeRun([res([500, L, 500, 500, 500]), res(fast(15))]);
    const o = await sequentialSelftest(f.run);
    expect(f.asked).toEqual([SELFTEST_FIRST_RUNS, SELFTEST_EXTRA_RUNS]);
    expect(o.verdict).toBe('pass');
    expect(o.result.runsMs).toHaveLength(20);
    expect(o.result.ms).toBe(500);
  });

  it('one slow run, then another slow run in the extra 15 → slow', async () => {
    const f = fakeRun([res([500, L, 500, 500, 500]), res([...fast(14), L + 1])]);
    expect((await sequentialSelftest(f.run)).verdict).toBe('slow');
  });

  it('two slow runs in the first 5 → slow without extra runs', async () => {
    const f = fakeRun([res([L + 200, L, 500, 500, 500])]);
    expect((await sequentialSelftest(f.run)).verdict).toBe('slow');
    expect(f.asked).toEqual([SELFTEST_FIRST_RUNS]);
  });

  it('coverage failure in the first batch → coverage, no extra runs (even when the runs were fast)', async () => {
    const f = fakeRun([res(fast(5), false)]);
    const o = await sequentialSelftest(f.run);
    expect(o.verdict).toBe('coverage');
    expect(f.asked).toEqual([SELFTEST_FIRST_RUNS]);
  });

  it('coverage failure in the extra batch → coverage (never slow, never pass)', async () => {
    const f = fakeRun([res([500, L, 500, 500, 500]), res(fast(15), false)]);
    const o = await sequentialSelftest(f.run);
    expect(o.verdict).toBe('coverage');
    expect(o.result.ok).toBe(false);
  });

  it('other worker failures are errors, not coverage claims', async () => {
    expect((await sequentialSelftest(fakeRun([res(undefined, false, 'exception')]).run)).verdict).toBe('error');
    expect((await sequentialSelftest(fakeRun([res(undefined, true)]).run)).verdict).toBe('error');
  });
});

describe('perfUi (S2 item 4, designer draft §1)', () => {
  const cap = CONFIG.selftestBusyRetries;
  it('cap is 2 (PM 12-16: retries are limited)', () => expect(cap).toBe(2));

  it('coverage failure never shows any slow / busy copy and never offers the speed retry, at any retry count', () => {
    for (let used = 0; used <= cap + 1; used++) {
      const u = perfUi('coverage', used);
      expect(u.state).toBe('fail');
      expect(u.action).toBe('full-retry');
      expect(u.detailKey).toBe('sender.selfcheck.perf.fail.coverage');
      expect(JSON.stringify(u)).not.toMatch(/slow|busy/);
    }
  });

  it('slow: busy + speed retry while retries remain (remaining counts down), then the final slow failure', () => {
    expect(perfUi('slow', 0)).toEqual({ state: 'fail', detailKey: 'sender.selfcheck.perf.busy', action: 'perf-retry', alert: 'busy', remaining: 2 });
    expect(perfUi('slow', 1)).toMatchObject({ action: 'perf-retry', remaining: 1 });
    expect(perfUi('slow', 2)).toEqual({ state: 'fail', detailKey: 'sender.selfcheck.perf.fail.slow', action: 'full-retry' });
    expect(perfUi('slow', 3).action).toBe('full-retry');
  });

  it('pass continues; other errors use the generic key that makes no claim', () => {
    expect(perfUi('pass', 1)).toEqual({ state: 'pass', detailKey: 'sender.selfcheck.perf.pass', action: 'continue' });
    const e = perfUi('error', 0);
    expect(e).toEqual({ state: 'fail', detailKey: 'sender.selfcheck.perf.fail', action: 'full-retry' });
  });

  it('every verdict maps to exactly one action; only slow can offer the speed retry', () => {
    const vs: SelftestVerdict[] = ['pass', 'slow', 'coverage', 'error'];
    for (const v of vs) for (let used = 0; used <= 3; used++) if (perfUi(v, used).action === 'perf-retry') expect(v).toBe('slow');
  });
});

describe('S2 speed limit (ADR-005 supplement D, PM 12-19: 1000 → 1300 ms)', () => {
  const runs = (n: number, ms: number) => Array.from({ length: n }, () => ms);
  it('the limit is 1300 ms and stays below the release deadline', () => {
    expect(L).toBe(1300);
    expect(L).toBeLessThan(CONFIG.frameDeadlineMs);
  });
  it('a machine at about 1.2 s per frame passes (user report 12-19); 1299 passes, 1300 counts as over', () => {
    expect(speedVerdict(runs(5, 1200))).toBe('pass');
    expect(speedVerdict(runs(5, 1299))).toBe('pass');
    expect(speedVerdict([1299, 1299, 1300, 1299, 1299])).toBe('more');
    expect(speedVerdict([...runs(19, 1250), 1300])).toBe('pass');
    expect(speedVerdict([...runs(18, 1250), 1300, 1400])).toBe('fail');
  });
  it('the old 1000 ms limit fails the same 1.2 s machine (what this hotfix changes)', () => {
    expect(speedVerdict(runs(5, 1200), 1000)).toBe('fail');
  });
});
