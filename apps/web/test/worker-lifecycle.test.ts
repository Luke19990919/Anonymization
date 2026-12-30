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
    const body = fn(m, 'function stopAll(reason: TerminateReason | null): StopDiag | null {');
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
    // 重新檢查（goSelfcheck）先結束上一次的 worker；所有失敗都走 selfcheckFail，第一件事就是 dropWorker
    expect(fn(m, 'async function goSelfcheck(): Promise<void> {')).toMatch(/dropWorker\(\);\s*const fail = selfcheckFail;/);
    expect(fn(m, 'function selfcheckFail(id: string, key: string): void {')).toMatch(/^\s*dropWorker\(\);/);
    expect(m).toMatch(/SEMANTIC_VERSION_MISMATCH'\) \{\s*dropWorker\(\);\s*blockSemanticMismatch\(\);/);
    // 第 4 項的每一個失敗出口都經過 selfcheckFail，只有「電腦較忙」例外（showPerfBusy）
    const perf = fn(m, 'async function checkPerf(): Promise<boolean> {');
    expect(perf.match(/selfcheckFail\(/g)?.length).toBe(3);
    expect(perf).toMatch(/if \(ui\.action === 'perf-retry'\) showPerfBusy\(ui\.remaining, seconds\);\s*else selfcheckFail\('perf', ui\.detailKey\);/);
  });
  it('S2「電腦較忙」：再測一次速度保留 worker，只重跑第 4 項；用完次數就回到重新檢查（v8.1 P2，ui-spec S2）', () => {
    expect(fn(m, 'function showPerfBusy(remaining: number, seconds: string): void {')).not.toMatch(/dropWorker|terminate/);
    const retry = fn(m, 'async function retryPerf(): Promise<void> {');
    expect(retry).not.toMatch(/dropWorker|terminate|startAnalysisWorker/);
    expect(retry).toMatch(/if \(!worker \|\| perfRetriesUsed >= CONFIG\.selftestBusyRetries\) return goSelfcheck\(\);/);
    expect(retry).toMatch(/if \(await checkPerf\(\)\) await checkNetwork\(\);/);
    // 重新檢查時次數歸零；按鈕兩用，所以「重新檢查」和「再測一次速度」不會同時出現
    expect(fn(m, 'async function goSelfcheck(): Promise<void> {')).toMatch(/perfRetriesUsed = 0;/);
    expect(m).toMatch(/\$\('#btn-retry'\)\.addEventListener\('click', \(\) => void \(\$\('#btn-retry'\)\.dataset\.retry === 'perf' \? retryPerf\(\) : goSelfcheck\(\)\)\);/);
    expect(m).not.toMatch(/btn-perf-retry/);
    // 無障礙：perf 模式的按鈕指向提示的標題和剩餘次數；回到 full 模式就拿掉（ui-spec S2）
    const mode = fn(m, "function setRetryMode(mode: 'full' | 'perf'): void {");
    expect(mode).toMatch(/if \(mode === 'perf'\) b\.setAttribute\('aria-describedby', 'perf-busy-title perf-busy-remaining'\);\s*else b\.removeAttribute\('aria-describedby'\);/);
    const busy = fn(m, 'function showPerfBusy(remaining: number, seconds: string): void {');
    expect(busy).toMatch(/id: 'perf-busy-title'/);
    expect(busy).toMatch(/id: 'perf-busy-remaining'/);
    // 電腦較忙的那一列：data-state 維持 fail，另加 data-tone="warning"（ui-spec §10）；任何 setCheck 都會清掉
    expect(busy).toMatch(/setCheck\('perf', 'fail', t\('sender\.selfcheck\.perf\.busy', \{ seconds \}\)\);\s*\$\('\[data-check="perf"\]'\)\.dataset\.tone = 'warning';/);
    expect(m).not.toMatch(/dataset\.variant/);
    // 12-30：setCheck 的內容搬到 checklist.ts 的 renderCheck（為了 DOM 測試），另外多了 warn（PM 12-30）
    expect(fn(m, "function setCheck(id: string, state: CheckState, detail = ''): void {")).toMatch(/renderCheck\(\$\(`\[data-check="\$\{id\}"\]`\), state, detail\);/);
    const sc = fn(src('checklist.ts'), "export function renderCheck(li: HTMLElement, state: CheckState, detail = ''): void {");
    expect(sc).toMatch(/li\.dataset\.state = state;\s*delete li\.dataset\.tone;/);
    // 報讀器：pass／warn／fail 時讀「{label}：通過／注意／未通過」，可見標題 aria-hidden；pending／running 時清空並還原
    expect(sc).toMatch(/if \(state === 'pass' \|\| state === 'warn' \|\| state === 'fail'\) \{/);
    expect(sc).toMatch(/const a11y = state === 'pass' \? 'a11y\.checkPass' : state === 'warn' \? 'a11y\.checkWarn' : 'a11y\.checkFail';\s*status\.textContent = t\(a11y, \{ label: label\.textContent \?\? '' \}\)/);
    expect(sc).toMatch(/label\.setAttribute\('aria-hidden', 'true'\);\s*\} else \{\s*if \(status\) status\.textContent = '';\s*label\.removeAttribute\('aria-hidden'\);/);
    // 自檢途中被重新開始：舊結果不再改畫面（run token，核心審查 12-16）
    const perf2 = fn(m, 'async function checkPerf(): Promise<boolean> {');
    expect(perf2).toMatch(/^\s*const run = selfcheckNo;/);
    expect(perf2).toMatch(/if \(worker !== w0 \|\| run !== selfcheckNo\) return false;/);
    // 第 5 項：await 之後先比對 run token，再改畫面；全部 pass 才記下這一輪通過
    const net = fn(m, 'async function checkNetwork(): Promise<void> {');
    expect(net).toMatch(/^\s*const run = selfcheckNo;/);
    expect(net).toMatch(/await newResume\(\);[^\n]*\n\s*if \(run !== selfcheckNo\) return;/);
    expect(net).toMatch(/await Promise\.all\(\[checkSignalingHealth\(\), fetchSessionIceServers\(sessionId, senderCreds\(\), fetch, \{ onRetry \}\)\]\);\s*if \(run !== selfcheckNo\) return;/);
    expect(net).toMatch(/if \(!selfcheckAllPass\(\)\) return selfcheckFail\('network', 'sender\.selfcheck\.network\.fail'\);\s*selfcheckPassedRun = run;/);
    expect(net.indexOf('selfcheckPassedRun = run')).toBeLessThan(net.indexOf('next.hidden = false'));
    // goSelect 只接受這一輪全部通過；goSelfcheck 每次換一個 run
    expect(fn(m, 'function goSelect(): void {')).toMatch(/^\s*\/\/[^\n]*\n\s*if \(selfcheckPassedRun !== selfcheckNo \|\| !selfcheckAllPass\(\)\) return void goSelfcheck\(\);/);
    expect(fn(m, 'async function goSelfcheck(): Promise<void> {')).toMatch(/selfcheckNo\+\+;/);
  });
  it('fatal 走 onFatal → endSession（privacy）', () => {
    expect(m).toMatch(/onFatal: \(reason\) => endSession\(\{ kind: 'privacy', reason \}\)/);
    expect(m).toMatch(/onSourceEnded: \(\) => endSession\(\{ kind: 'browser' \}\)/);
  });
});
