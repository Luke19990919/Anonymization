import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countLocal, localCount } from '../src/sender/local-telemetry';

/**
 * 被拒絕的幀是哪一層壞了（核心 v0.10 (c) 審查 12-16）：MaskPlanningError 和 MaskPaintError 都有 NON_INTEGER_MASK，
 * 本機遙測要分得出 plan／paint／verify。只記代碼和次數；幀照舊不放行（reason 不變）。
 */
const src = (f: string) => readFileSync(new URL(`../src/sender/${f}`, import.meta.url), 'utf8');

describe('reject detail (plan: / paint: / verify:)', () => {
  it('the same error code from two layers is counted separately', () => {
    const plan0 = localCount('plan:NON_INTEGER_MASK');
    const paint0 = localCount('paint:NON_INTEGER_MASK');
    countLocal('plan:NON_INTEGER_MASK');
    countLocal('paint:NON_INTEGER_MASK');
    countLocal('paint:NON_INTEGER_MASK');
    expect(localCount('plan:NON_INTEGER_MASK') - plan0).toBe(1);
    expect(localCount('paint:NON_INTEGER_MASK') - paint0).toBe(2);
  });

  it('the worker tags each layer and keeps the reject reasons unchanged; the pipeline counts the tag', () => {
    const w = src('analysis.worker.ts');
    expect(w).toMatch(/throw new Reject\('ANALYSIS_FAILED', false, e instanceof MaskPlanningError \? `plan:\$\{e\.code\}` : undefined\);/);
    expect(w).toMatch(/paintFault = `paint:\$\{e\.code\}`;/);
    expect(w).toMatch(/throw new Reject\('INCOMPLETE', false, paintFault \?\? 'verify:PIXEL'\);/);
    expect(w).toMatch(/\.\.\.\(rj\.detail \? \{ detail: rj\.detail \} : \{\}\)/);
    expect(src('pipeline.ts')).toMatch(/if \(result\.type === 'rejected'\) \{\s*if \(result\.detail\) countLocal\(result\.detail\);\s*frame = reject\(frame, result\.reason\);/);
  });
});
