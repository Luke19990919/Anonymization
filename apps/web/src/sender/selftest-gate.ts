import { CONFIG } from '../shared/config';
import { p95 } from '../shared/release-status';
import type { FromWorker } from './worker-protocol';

/**
 * S2 速度門檻（ADR-005 §5：1080p 約 400 字的合成畫面，p95 < CONFIG.selftestP95MaxMs；12-19 起 1300 ms，補充 D）的序列檢定（v8.1，PM 12-16 核准）。
 * 原本固定跑 5 次、取最近排名 p95，等於「5 次全部 < 門檻」，比 ADR 寫的 p95 嚴。現在：
 * - 先跑 5 次：全部 < 門檻 → 通過；≥ 2 次 ≥ 門檻 → 失敗；剛好 1 次 → 再跑 15 次，
 * - 20 次之中最多 1 次 ≥ 門檻才通過（＝ 20 次的最近排名 p95 < 門檻）。
 * 門檻數字、合成畫面的工作量都不變。覆蓋（合成 PII 全部被遮住）每一次都必須成立：任何一批覆蓋失敗 → 立刻判定失敗，不再追加、不重試。
 */
export const SELFTEST_FIRST_RUNS = 5;
export const SELFTEST_EXTRA_RUNS = 15;

export type SelftestResult = Extract<FromWorker, { type: 'selftest-result' }>;
export type SpeedVerdict = 'pass' | 'more' | 'fail';
/** worker 判定「合成 PII 沒有全部遮住」時的代碼（analysis.worker.ts selftest）；其他 ok:false 是例外（模型錯誤、Reject 等）。 */
export const COVERAGE_FAILED_CODE = 'synthetic_pii_not_covered';
/**
 * pass：通過；slow：覆蓋通過、速度不合格；coverage：合成 PII 沒有全部遮住（安全條件，不追加、不重試）；
 * error：自檢途中的其他例外（不宣稱覆蓋結果）。
 */
export type SelftestVerdict = 'pass' | 'slow' | 'coverage' | 'error';
export type SelftestOutcome = { verdict: SelftestVerdict; result: SelftestResult };

const failed = (r: SelftestResult): SelftestVerdict => (r.code === COVERAGE_FAILED_CODE ? 'coverage' : 'error');

/** 超過門檻的次數；NaN、Infinity 一律算超過。 */
const overCount = (runsMs: readonly number[], limit: number) => runsMs.filter((t) => !(t < limit)).length;

export function speedVerdict(runsMs: readonly number[], limit = CONFIG.selftestP95MaxMs): SpeedVerdict {
  const over = overCount(runsMs, limit);
  if (runsMs.length === SELFTEST_FIRST_RUNS) return over === 0 ? 'pass' : over === 1 ? 'more' : 'fail';
  if (runsMs.length === SELFTEST_FIRST_RUNS + SELFTEST_EXTRA_RUNS) return over <= 1 ? 'pass' : 'fail';
  return 'fail';
}

/** run(n)：在 worker 上跑 n 次自檢（runSelftest）。回傳合併後的結果（ms ＝ 全部次數的最近排名 p95）。 */
export async function sequentialSelftest(run: (runs: number) => Promise<SelftestResult>, limit = CONFIG.selftestP95MaxMs): Promise<SelftestOutcome> {
  const first = await run(SELFTEST_FIRST_RUNS);
  if (!first.ok) return { verdict: failed(first), result: first };
  if (!first.runsMs) return { verdict: 'error', result: first };
  let v = speedVerdict(first.runsMs, limit);
  let result = first;
  if (v === 'more') {
    const extra = await run(SELFTEST_EXTRA_RUNS);
    const runsMs = [...first.runsMs, ...(extra.runsMs ?? [])];
    // 量測欄位（probeTiming、probeBoxes 等）取第二批的；runsMs 和 ms 是兩批合起來的
    result = {
      ...extra,
      ok: first.ok && extra.ok,
      code: extra.ok ? first.code : extra.code,
      runsMs,
      ms: p95(runsMs) ?? Number.POSITIVE_INFINITY,
      // 量測建置：兩批的逐次分解接起來（正式建置沒有這個欄位）
      ...(import.meta.env.VITE_PERF_PROBE === '1' && (first.probePerRun || extra.probePerRun)
        ? { probePerRun: [...(first.probePerRun ?? []), ...(extra.probePerRun ?? [])] }
        : {}),
    };
    if (!extra.ok) return { verdict: failed(extra), result };
    if (!extra.runsMs) return { verdict: 'error', result };
    v = speedVerdict(runsMs, limit);
  }
  return { verdict: v === 'pass' ? 'pass' : 'slow', result };
}

/**
 * S2 第 4 項的畫面決定（P2、設計師 v8.1 草稿 §1）：
 * - coverage → .perf.fail.coverage，只有「重新檢查」（不重試速度、不出現任何 busy／slow 文案）；
 * - error → 通用 .perf.fail，「重新檢查」；
 * - slow 且「再測一次速度」還沒用完（busyUsed < cap）→ .perf.busy＋info 提示＋「再測一次速度」，remaining = cap − busyUsed；
 * - slow 且用完 → .perf.fail.slow，「重新檢查」。
 * busyUsed 是受測者已經按過幾次「再測一次速度」；按「重新檢查」（重跑全部檢查）時歸零。
 */
export type PerfUi =
  | { state: 'pass'; detailKey: 'sender.selfcheck.perf.pass'; action: 'continue' }
  | { state: 'fail'; detailKey: 'sender.selfcheck.perf.busy'; action: 'perf-retry'; alert: 'busy'; remaining: number }
  | { state: 'fail'; detailKey: 'sender.selfcheck.perf.fail.slow' | 'sender.selfcheck.perf.fail.coverage' | 'sender.selfcheck.perf.fail'; action: 'full-retry' };

export function perfUi(verdict: SelftestVerdict, busyUsed: number, cap = CONFIG.selftestBusyRetries): PerfUi {
  switch (verdict) {
    case 'pass':
      return { state: 'pass', detailKey: 'sender.selfcheck.perf.pass', action: 'continue' };
    case 'coverage':
      return { state: 'fail', detailKey: 'sender.selfcheck.perf.fail.coverage', action: 'full-retry' };
    case 'slow':
      return busyUsed < cap
        ? { state: 'fail', detailKey: 'sender.selfcheck.perf.busy', action: 'perf-retry', alert: 'busy', remaining: cap - busyUsed }
        : { state: 'fail', detailKey: 'sender.selfcheck.perf.fail.slow', action: 'full-retry' };
    default:
      return { state: 'fail', detailKey: 'sender.selfcheck.perf.fail', action: 'full-retry' };
  }
}
