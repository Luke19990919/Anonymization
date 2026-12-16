/**
 * worker 的生命週期（PM 12-16：worker 裡有 OCR 文字的快取，所有結束路徑都要 worker.terminate()）。
 * main.ts／pipeline.ts 需要真的 DOM、canvas、getDisplayMedia，這裡用原始碼結構檢查每一條路徑，和 worker-context.test.ts 同一種做法。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = (p: string) => readFileSync(new URL(`../src/sender/${p}`, import.meta.url), 'utf8');
const fn = (s: string, head: string) => {
  const i = s.indexOf(head);
  expect(i, head).toBeGreaterThanOrEqual(0);
  // 取到下一個頂層宣告為止
  const rest = s.slice(i + head.length);
  const end = rest.search(/\n(?:async function|function|export |const |let |window\.|\/\/ ─|\/\*\*)/);
  return rest.slice(0, end < 0 ? undefined : end);
};

describe('pipeline：交給 pipeline 之後', () => {
  const p = src('pipeline.ts');
  it('stop() 結束 worker；fatal() 一定先 stop()', () => {
    expect(fn(p, '  stop(): void {')).toMatch(/this\.worker\.terminate\(\)/);
    expect(fn(p, '  private fatal(reason: FatalReason): void {')).toMatch(/this\.stop\(\)/);
  });
  it('worker 的 error 與 fatal 訊息（裝置遺失、持續失敗）都走 fatal()', () => {
    expect(p).toMatch(/worker\.addEventListener\('error', \(\) => this\.fatal\('engine'\)\)/);
    expect(p).toMatch(/SEMANTIC_DEVICE_LOST' \? 'gpu' : 'engine'/);
  });
  it('啟動失敗時 terminate', () => {
    expect(fn(p, 'export async function startAnalysisWorker(')).toMatch(/catch \(e\) \{\s*w\.terminate\(\);/);
  });
});

describe('main：所有結束路徑', () => {
  const m = src('main.ts');
  it('stopAll（使用者停止、privacy_failure、performance_insufficient、斷線、取消）結束 pipeline 與 worker', () => {
    const body = fn(m, 'function stopAll(reason: TerminateReason | null): void {');
    expect(body).toMatch(/pipeline\?\.stop\(\)/);
    expect(body).toMatch(/worker\?\.terminate\(\)/);
    expect(fn(m, 'function endSession(e: EndKind): void {')).toMatch(/stopAll\(/);
    expect(fn(m, 'async function cancelPreparing(): Promise<void> {')).toMatch(/stopAll\(/);
  });
  it('pagehide：分享中走 endSession，S2／S3 也結束 worker', () => {
    const i = m.indexOf("window.addEventListener('pagehide'");
    const h = m.slice(i, m.indexOf('\n});', i));
    expect(h).toMatch(/endSession\(/);
    expect(h).toMatch(/dropWorker\(\)/);
    expect(fn(m, 'function dropWorker(): void {')).toMatch(/worker\?\.terminate\(\);\s*worker = null;/);
  });
  it('S2：重試前、任何一項失敗、版本不一致擋下時都結束 worker', () => {
    const g = m.slice(m.indexOf('const fail = (id: string, key: string): void => {') - 200, m.indexOf('const fail = (id: string, key: string): void => {') + 120);
    expect(g).toMatch(/dropWorker\(\);\s*const fail = \(id: string, key: string\): void => \{\s*dropWorker\(\);/);
    expect(m).toMatch(/SEMANTIC_VERSION_MISMATCH'\) \{\s*dropWorker\(\);\s*blockSemanticMismatch\(\);/);
  });
  it('fatal 走 onFatal → endSession（privacy）', () => {
    expect(m).toMatch(/onFatal: \(reason\) => endSession\(\{ kind: 'privacy', reason \}\)/);
    expect(m).toMatch(/onSourceEnded: \(\) => endSession\(\{ kind: 'browser' \}\)/);
  });
});
