/**
 * 處理不及暫停（PM 12-19 P0：逾時改成暫停，不終止；設計 busy-pause-design，核心審查 busy-pause-REVIEW）。
 * 使用者 12-19 在背景分頁分享，連續期限拒絕達門檻而「分享已終止」。
 *
 * - BusyGuard、VisibilityClock 的狀態機；
 * - SanitizedPipeline 的行為（假的 worker、擷取和計時器）：背景節流造成連續期限拒絕 → 暫停、不終止；暫停期間不送新影格；
 *   lastReleaseAgeMs 持續增加；恢復正常後自動回到 live；
 * - 核心必修：依每一幀的 rejectReason 分流（P0-1）、逾期才回來的拒絕照樣計數（P0-2）；真正的錯誤照舊終止；
 * - PM 裁定：還沒放行過時，期限拒絕和首幀監視器只算頁面可見的時間；15 秒監視器照舊終止；
 * - 心跳 withheld 的列舉（smallText | busy）。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG } from '../src/shared/config';
import { parseSignalMsg } from '../src/shared/protocol';
import { STALE_RULES, StaleTracker } from '../src/shared/stale';
import type { WithholdReason } from '../src/shared/protocol';
import { BUSY_FLAP_WINDOW_MS, BUSY_RESUME, BUSY_RESUME_MAX, BusyGuard, VisibilityClock } from '../src/sender/busy-guard';
import { SanitizedPipeline, type FatalReason, type PipelineStats } from '../src/sender/pipeline';

const src = (p: string) => readFileSync(resolve(import.meta.dirname, p), 'utf8');
const ENTER = CONFIG.consecutiveRejectThreshold;

describe('BusyGuard：LIVE ⇄ PAUSED', () => {
  it('常數：進入門檻 = 今天終止的連續門檻（30）；恢復 3 次；防來回 10 秒、上限 12', () => {
    expect(ENTER).toBe(30);
    expect([BUSY_RESUME, BUSY_FLAP_WINDOW_MS, BUSY_RESUME_MAX]).toEqual([3, 10_000, 12]);
  });

  it('連續 30 次期限拒絕才進入，只有進入的那一次回傳 true；暫停中再多的期限拒絕也不會怎樣', () => {
    const g = new BusyGuard(ENTER);
    for (let i = 1; i < ENTER; i++) expect(g.deadline(i)).toBe(false);
    expect(g.paused).toBe(false);
    expect(g.deadline(ENTER)).toBe(true);
    expect(g.paused).toBe(true);
    for (let i = 0; i < 1000; i++) expect(g.deadline(100 + i)).toBe(false);
    expect(g.paused).toBe(true);
  });

  it('準時回來的結果把連續次數歸零（偶爾一幀慢不會累積成暫停）', () => {
    const g = new BusyGuard(ENTER);
    for (let round = 0; round < 10; round++) {
      for (let i = 0; i < ENTER - 1; i++) g.deadline(i);
      expect(g.onTime(0)).toBe(false);
    }
    expect(g.paused).toBe(false);
  });

  it('恢復要連續 3 次準時：前 2 次還在暫停，第 3 次結束暫停（這一幀照常往後走）', () => {
    const g = new BusyGuard(ENTER);
    for (let i = 0; i < ENTER; i++) g.deadline(0);
    expect(g.onTime(1)).toBe(false);
    expect(g.onTime(2)).toBe(false);
    expect(g.paused).toBe(true);
    expect(g.onTime(3)).toBe(true);
    expect(g.paused).toBe(false);
  });

  it('恢復途中一次期限拒絕 → 重新計數', () => {
    const g = new BusyGuard(ENTER);
    for (let i = 0; i < ENTER; i++) g.deadline(0);
    g.onTime(1);
    g.onTime(2);
    expect(g.deadline(3)).toBe(false);
    expect(g.onTime(4)).toBe(false);
    expect(g.onTime(5)).toBe(false);
    expect(g.onTime(6)).toBe(true);
  });

  it('防來回切換：恢復後 10 秒內又暫停 → 要的次數加倍（3 → 6 → 12，上限 12）；超過 10 秒才再暫停 → 回到 3', () => {
    const g = new BusyGuard(ENTER);
    const pauseAt = (t: number) => {
      for (let i = 0; i < ENTER; i++) g.deadline(t);
    };
    const resumeAt = (t: number) => {
      let n = 0;
      while (!g.onTime(t)) n++;
      return n + 1;
    };
    pauseAt(0);
    expect(resumeAt(1000)).toBe(3);
    pauseAt(5000);
    expect(g.resumeNeed).toBe(6);
    expect(resumeAt(6000)).toBe(6);
    pauseAt(7000);
    expect(g.resumeNeed).toBe(12);
    expect(resumeAt(8000)).toBe(12);
    pauseAt(9000);
    expect(g.resumeNeed).toBe(BUSY_RESUME_MAX);
    resumeAt(10_000);
    pauseAt(10_000 + BUSY_FLAP_WINDOW_MS);
    expect(g.resumeNeed).toBe(BUSY_RESUME);
  });
});

describe('VisibilityClock：可見時間', () => {
  it('隱藏區間、現在還隱藏、可見時間', () => {
    const c = new VisibilityClock(false, 0);
    c.change(true, 1000);
    c.change(false, 4000);
    expect(c.hiddenMs(0, 5000)).toBe(3000);
    expect(c.visibleMs(0, 5000)).toBe(2000);
    expect(c.hiddenDuring(0, 5000)).toBe(true);
    expect(c.hiddenDuring(4000, 5000)).toBe(false);
    c.change(true, 6000);
    expect(c.hiddenDuring(5000, 6500)).toBe(true);
    expect(c.hiddenMs(5000, 7000)).toBe(1000);
    expect(c.visibleMs(0, 7000)).toBe(3000);
  });
  it('一開始就隱藏；重複的事件不改變結果', () => {
    const c = new VisibilityClock(true, 0);
    c.change(true, 500);
    expect(c.visibleMs(0, 2000)).toBe(0);
    c.change(false, 2000);
    c.change(false, 2500);
    expect(c.visibleMs(0, 3000)).toBe(1000);
  });
});

// ───────────── SanitizedPipeline 的行為 ─────────────

type Resp = { kind: 'ok' } | { kind: 'rejected'; reason: string; fatal: boolean } | { kind: 'never' };

const W = 640;
const H = 360;

class FakeWorker {
  delayMs = 300;
  resp: Resp = { kind: 'ok' };
  /** 整頁分析的中位框高（null = 行數不足 8，算 ok；< 17 = 字太小） */
  medianBoxH: number | null = null;
  posted = 0;
  /** 事件順序：每個結果回來記 `result:<延遲>`，每次 drawImage 記 `draw`（一次只有一幀在分析，所以 draw 屬於前一個結果） */
  constructor(readonly log: string[]) {}
  private readonly ls = new Set<(e: { data: unknown }) => void>();
  addEventListener(type: string, fn: (e: { data: unknown }) => void): void {
    if (type === 'message') this.ls.add(fn);
  }
  removeEventListener(type: string, fn: (e: { data: unknown }) => void): void {
    if (type === 'message') this.ls.delete(fn);
  }
  postMessage(m: { type: string; frameId: string }): void {
    if (m.type !== 'frame') return;
    this.posted++;
    const r = this.resp;
    if (r.kind === 'never') return;
    const data =
      r.kind === 'ok'
        ? {
            type: 'sanitized', frameId: m.frameId, bitmap: { close() {} }, width: W, height: H, analysisMs: 100, mode: 'full', ocrRowFraction: 1,
            unreadableBoxes: 0, budgetMaskedBoxes: 0, incomplete: null, skippedBoxes: 0, conservativeBoxes: 0, boxes: 10, modelPath: 'off', modelTruncated: 0, medianBoxH: this.medianBoxH,
          }
        : { type: 'rejected', frameId: m.frameId, reason: r.reason, fatal: r.fatal };
    const d = this.delayMs;
    setTimeout(() => {
      this.log.push(`result:${d}`);
      this.emit(data);
    }, d);
  }
  emit(data: unknown): void {
    for (const l of [...this.ls]) l({ data });
  }
  terminate(): void {}
}

/** 靜止畫面：只有第一幀，之後由 frame-source 的重送（REPEAT_AFTER_MS）供幀 */
function fakeFrame(): { displayWidth: number; displayHeight: number; clone(): unknown; close(): void } {
  return { displayWidth: 1280, displayHeight: 720, clone: () => fakeFrame(), close: () => undefined };
}

function harness(opts: { hidden?: boolean; onStats?: (s: PipelineStats) => void } = {}) {
  vi.useFakeTimers({ now: 0, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] });
  const log: string[] = [];
  const ctx = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn(() => void log.push('draw')) };
  const vis = new Set<() => void>();
  const doc = {
    hidden: opts.hidden ?? false,
    createElement: (tag: string) =>
      tag === 'canvas'
        ? { width: 0, height: 0, getContext: () => ctx }
        : { muted: false, playsInline: false, srcObject: null, play: async () => undefined, pause: () => undefined, videoWidth: 0, videoHeight: 0 },
    addEventListener: (t: string, fn: () => void) => t === 'visibilitychange' && vis.add(fn),
    removeEventListener: (t: string, fn: () => void) => t === 'visibilitychange' && vis.delete(fn),
  };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', globalThis);
  let first = true;
  class Processor {
    readonly readable = {
      getReader: () => ({
        read: () => (first ? ((first = false), Promise.resolve({ done: false, value: fakeFrame() })) : new Promise(() => undefined)),
        cancel: () => Promise.resolve(),
      }),
    };
  }
  vi.stubGlobal('MediaStreamTrackProcessor', Processor);
  vi.stubGlobal('createImageBitmap', async () => ({ width: W, height: H, close: () => undefined }));
  const track = { readyState: 'live', addEventListener: () => undefined, stop: () => undefined };
  const raw = { getVideoTracks: () => [track], getTracks: () => [track] };
  const worker = new FakeWorker(log);
  const fatal = vi.fn<(r: FatalReason) => void>();
  const stats: PipelineStats[] = [];
  const plan = { ok: true as const, scale: 0.5, analysisWidth: W, analysisHeight: H, dpiScale: 1 };
  const p = new SanitizedPipeline(raw as unknown as MediaStream, worker as unknown as Worker, plan, {
    onStats: (s) => {
      stats.push(s);
      opts.onStats?.(s);
    },
    onFirstRelease: () => undefined,
    onFatal: fatal,
    onSourceEnded: () => undefined,
  });
  const setHidden = (h: boolean) => {
    doc.hidden = h;
    for (const fn of vis) fn();
  };
  return { p, ctx, worker, fatal, stats, setHidden, log };
}

/** log 裡從 mark 開始、延遲為 delayMs 的結果，各自有沒有被畫出來 */
function drawnAfter(log: string[], mark: number, delayMs: number): boolean[] {
  const out: boolean[] = [];
  for (let i = mark; i < log.length; i++) if (log[i] === `result:${delayMs}`) out.push(log[i + 1] === 'draw');
  return out;
}

const run = (ms: number) => vi.advanceTimersByTimeAsync(ms);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('pipeline：背景節流造成連續期限拒絕 → 暫停、不終止；恢復後自動回到 live（PM 12-19 P0 指定的測試）', () => {
  it('前景正常放行；變慢（每幀 3 秒）→ 約 2.5 秒內進入 busy、全遮一次；60 秒內不終止、不畫任何新影格、lastReleaseAgeMs 持續增加；變快 → 第 3 次準時恢復', async () => {
    const h = harness();
    await h.p.start();
    await run(3000);
    const drawnBefore = h.ctx.drawImage.mock.calls.length;
    expect(drawnBefore).toBeGreaterThan(3);
    expect(h.p.withheld()).toBeNull();
    expect(h.p.lastReleaseAgeMs()).toBeLessThan(1000);

    // 背景節流：每一幀都超過期限
    h.worker.delayMs = 3000;
    const slowAt = performance.now();
    let enteredAt: number | null = null;
    for (let t = 0; t < 6000 && enteredAt === null; t += 33) {
      await run(33);
      if (h.p.withheld() === 'busy') enteredAt = performance.now() - slowAt;
    }
    expect(enteredAt).not.toBeNull();
    // 進入的時間和今天終止的時間相同：在途那一幀的期限 + 30 個時槽（最多再多一幀的 400 ms 重送間隔）
    expect(enteredAt!).toBeLessThanOrEqual(CONFIG.frameDeadlineMs + 1100 + 400);
    expect(h.ctx.fillRect).toHaveBeenCalledTimes(1);
    expect(h.stats.at(-1)).toMatchObject({ withheld: true, withheldReason: 'busy' });
    const drawnAtPause = h.ctx.drawImage.mock.calls.length;

    const ages: number[] = [];
    for (let s = 0; s < 60; s++) {
      await run(1000);
      ages.push(h.p.lastReleaseAgeMs());
    }
    expect(h.fatal).not.toHaveBeenCalled();
    expect(h.ctx.drawImage.mock.calls.length).toBe(drawnAtPause);
    expect(h.ctx.fillRect).toHaveBeenCalledTimes(1);
    for (let i = 1; i < ages.length; i++) expect(ages[i]).toBeGreaterThan(ages[i - 1]!);
    expect(ages.at(-1)!).toBeGreaterThan(60_000);
    expect(ages.at(-1)!).toBeGreaterThan(STALE_RULES.detailAfterMs);
    expect(h.p.withheld()).toBe('busy');

    // 回到前景：處理跟得上 → 自動恢復（最後一個慢幀回來以後，3 幀準時）
    h.worker.delayMs = 300;
    let resumed = false;
    for (let t = 0; t < 7000 && !resumed; t += 50) {
      await run(50);
      resumed = h.ctx.drawImage.mock.calls.length > drawnAtPause;
    }
    expect(resumed).toBe(true);
    expect(h.p.withheld()).toBeNull();
    expect(h.p.lastReleaseAgeMs()).toBeLessThan(500);
    expect(h.stats.at(-1)).toMatchObject({ withheld: false, withheldReason: null });
    expect(h.fatal).not.toHaveBeenCalled();
    h.p.stop();
  });

  it('恢復要 3 幀：恢復後前 2 幀（準時、過了 gate）不畫，第 3 幀才畫', async () => {
    const h = harness();
    await h.p.start();
    await run(2000);
    h.worker.delayMs = 3000;
    await run(8000);
    expect(h.p.withheld()).toBe('busy');
    const mark = h.log.length;
    h.worker.delayMs = 300;
    // 前 2 個準時的結果回來以後：還在暫停（withheld 還是 busy），沒有呼叫 onReleased（lastReleaseAgeMs 沒有歸零）
    let checked = 0;
    for (let t = 0; t < 7000; t += 10) {
      await run(10);
      const fast = drawnAfter(h.log, mark, 300).length;
      if (fast >= 1 && fast <= 2) {
        expect(h.p.withheld()).toBe('busy');
        expect(h.p.lastReleaseAgeMs()).toBeGreaterThan(5000);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
    // 暫停中沒有任何一幀被畫：所有 3000 ms 的結果都逾期、丟棄
    expect(drawnAfter(h.log, 0, 3000).every((d) => !d)).toBe(true);
    // 恢復：前 2 個準時的結果不畫，第 3 個開始照常放行
    expect(drawnAfter(h.log, mark, 300).slice(0, 4)).toEqual([false, false, true, true]);
    h.p.stop();
  });
});

describe('pipeline：字太小和處理不及同時成立（核心 P1-4；PM 12-19：smallText 優先）', () => {
  it('兩個原因各全遮一次；心跳帶 smallText；兩個都恢復後第一張放行一起收起', async () => {
    const h = harness();
    await h.p.start();
    await run(2000);
    h.worker.medianBoxH = 10;
    await run(2000);
    expect(h.p.withheld()).toBe('smallText');
    expect(h.ctx.fillRect).toHaveBeenCalledTimes(1);
    h.worker.delayMs = 3000;
    await run(8000);
    // 第二個原因照樣記得到（12r3 的 enterWithheld 在已經暫停時會提早 return）
    expect(h.ctx.fillRect).toHaveBeenCalledTimes(2);
    expect(h.p.withheld()).toBe('smallText');
    expect(h.stats.at(-1)).toMatchObject({ withheld: true, withheldReason: 'smallText' });
    const drawn = h.ctx.drawImage.mock.calls.length;
    h.worker.delayMs = 300;
    h.worker.medianBoxH = null;
    await run(8000);
    expect(h.ctx.drawImage.mock.calls.length).toBeGreaterThan(drawn);
    expect(h.p.withheld()).toBeNull();
    expect(h.fatal).not.toHaveBeenCalled();
  });

  it('S5（靜態）：依原因切換提示和分頁標題；#share-busy 和 #share-smalltext 同一個位置', () => {
    const main = src('../src/sender/main.ts');
    expect(main).toContain("$('#share-smalltext').hidden = reason !== 'smallText';");
    expect(main).toContain("$('#share-busy').hidden = reason !== 'busy';");
    expect(main).toContain("setTitle(reason === 'busy' ? 'title.sender.busy'");
    expect(main).toContain('if (shown !== releaseStatus || reason !== shownPauseReason) {');
    const index = src('../index.html');
    const a = index.indexOf('id="share-smalltext"');
    const b = index.indexOf('<div class="alert" data-tone="warning" role="status" id="share-busy" hidden>');
    expect(b).toBeGreaterThan(a);
    expect(b).toBeLessThan(index.indexOf('<div class="hud">'));
    expect(index.slice(b, index.indexOf('</div>', b))).toContain('data-copy="sender.sharing.busy.title"');
  });
});

describe('pipeline：真正的錯誤照舊終止（核心 P0-1、P0-2；PM 必修）', () => {
  it('背景時（每幀都逾期）驗證失敗仍然會終止：逾期才回來的拒絕照它自己的原因計數，30 次終止，原因不是 timeout', async () => {
    const h = harness();
    await h.p.start();
    await run(2000);
    h.worker.delayMs = 3000;
    h.worker.resp = { kind: 'rejected', reason: 'INCOMPLETE', fatal: false };
    await run(30_000);
    expect(h.p.withheld()).toBe('busy');
    expect(h.fatal).not.toHaveBeenCalled();
    await run(120_000);
    expect(h.fatal).toHaveBeenCalledTimes(1);
    expect(h.fatal.mock.calls[0]![0]).not.toBe('timeout');
    expect(h.fatal.mock.calls[0]![0]).toBe('unknown');
  });

  it('逾期才回來的 fatal 拒絕會被計入：第一個就終止（engine）', async () => {
    const h = harness();
    await h.p.start();
    await run(2000);
    h.worker.delayMs = 3000;
    h.worker.resp = { kind: 'rejected', reason: 'PIPELINE_FAULT', fatal: true };
    await run(4000);
    expect(h.fatal).toHaveBeenCalledTimes(1);
    expect(h.fatal.mock.calls[0]![0]).toBe('engine');
  });

  it('前景的驗證失敗：照舊連續 30 次終止，用自己的原因（不再一律寫成 timeout）', async () => {
    const h = harness();
    await h.p.start();
    await run(2000);
    h.worker.resp = { kind: 'rejected', reason: 'INCOMPLETE', fatal: false };
    await run(60_000);
    expect(h.fatal).toHaveBeenCalledTimes(1);
    expect(h.fatal.mock.calls[0]![0]).toBe('unknown');
    expect(h.p.withheld()).toBeNull();
  });

  it('「驗證失敗＋期限拒絕」交錯：期限拒絕不重設連續計數，驗證失敗照樣累積到 30', async () => {
    const h = harness();
    await h.p.start();
    await run(2000);
    // 一幀驗證失敗（準時）、一幀逾期的成功結果（期限拒絕），交錯
    let n = 0;
    const post = h.worker.postMessage.bind(h.worker);
    h.worker.postMessage = (m) => {
      const fail = n++ % 2 === 0;
      h.worker.resp = fail ? { kind: 'rejected', reason: 'INCOMPLETE', fatal: false } : { kind: 'ok' };
      h.worker.delayMs = fail ? 300 : 3000;
      post(m);
    };
    await run(200_000);
    expect(h.fatal).toHaveBeenCalledTimes(1);
    expect(h.fatal.mock.calls[0]![0]).toBe('unknown');
  });

  it('暫停中 worker 回報 fatal（裝置遺失等）：照舊終止', async () => {
    const h = harness();
    await h.p.start();
    await run(2000);
    h.worker.delayMs = 3000;
    await run(8000);
    expect(h.p.withheld()).toBe('busy');
    h.worker.emit({ type: 'fatal', diag: 'SEMANTIC_DEVICE_LOST' });
    expect(h.fatal).toHaveBeenCalledWith('gpu');
  });

  it('放行過以後 worker 完全沒有回應：先進入 busy，15 秒監視器照舊終止（timeout；PM 12-19 裁定 2）', async () => {
    const h = harness();
    await h.p.start();
    await run(2000);
    h.worker.resp = { kind: 'never' };
    await run(3500);
    expect(h.p.withheld()).toBe('busy');
    expect(h.fatal).not.toHaveBeenCalled();
    await run(CONFIG.analysisTimeoutMs);
    expect(h.fatal).toHaveBeenCalledWith('timeout');
  });

  it('busy 期間縮放或螢幕改變：照樣結束（main.ts 的 displayChanged 不看暫停狀態）', () => {
    const main = src('../src/sender/main.ts');
    expect(main).toContain("stopDisplayWatch = watchDisplay(r.snapshot, () => endSession({ kind: 'privacy', reason: 'displayChanged' }));");
    const end = main.slice(main.indexOf('function endSession('));
    expect(end.slice(0, end.indexOf('\n}\n'))).not.toMatch(/withheld|busy/);
  });
});

describe('pipeline：還沒放行過任何幀（PM 12-19 裁定 3：隱藏期間不計時）', () => {
  it('隱藏時每幀都逾期：不計入，3 分鐘也不終止；回到前景後照舊計入，30 次以 firstFrameTimeout 結束', async () => {
    const h = harness({ hidden: true });
    await h.p.start();
    h.worker.delayMs = 3000;
    await run(180_000);
    expect(h.fatal).not.toHaveBeenCalled();
    expect(h.ctx.drawImage).not.toHaveBeenCalled();
    h.setHidden(false);
    await run(150_000);
    expect(h.fatal).toHaveBeenCalledWith('firstFrameTimeout');
    expect(h.ctx.drawImage).not.toHaveBeenCalled();
  });

  it('可見時每幀都逾期：和以前一樣，30 次以 firstFrameTimeout 結束', async () => {
    const h = harness();
    await h.p.start();
    h.worker.delayMs = 3000;
    await run(150_000);
    expect(h.fatal).toHaveBeenCalledWith('firstFrameTimeout');
  });

  it('worker 沒有回應：隱藏期間監視器不計時；回到前景後再 15 秒才以 firstFrameTimeout 結束', async () => {
    const h = harness({ hidden: true });
    await h.p.start();
    h.worker.resp = { kind: 'never' };
    await run(120_000);
    expect(h.fatal).not.toHaveBeenCalled();
    h.setHidden(false);
    await run(CONFIG.analysisTimeoutMs - 200);
    expect(h.fatal).not.toHaveBeenCalled();
    await run(600);
    expect(h.fatal).toHaveBeenCalledWith('firstFrameTimeout');
  });

  it('可見時 worker 沒有回應：照舊 15 秒結束', async () => {
    const h = harness();
    await h.p.start();
    h.worker.resp = { kind: 'never' };
    await run(CONFIG.analysisTimeoutMs - 200);
    expect(h.fatal).not.toHaveBeenCalled();
    await run(600);
    expect(h.fatal).toHaveBeenCalledWith('firstFrameTimeout');
  });
});

describe('pipeline（靜態檢查）：分流和判斷的位置', () => {
  const pipeline = src('../src/sender/pipeline.ts');
  it('onRejected 依這一幀的 rejectReason 分流（不依 FatalReason）；期限拒絕不進 recordFrameOutcome', () => {
    const r = pipeline.slice(pipeline.indexOf('private onRejected('));
    const body = r.slice(0, r.indexOf('\n  }\n'));
    const split = body.indexOf("if (!fatal && frame.rejectReason === 'DEADLINE_EXCEEDED') {");
    expect(split).toBeGreaterThan(0);
    expect(split).toBeLessThan(body.indexOf('this.termination = recordFrameOutcome('));
    expect(body).toContain("if (this.busy.deadline(now)) this.enterWithheld('busy');");
  });
  it('busy 的判斷緊貼在 drawImage 前面（核心 P1-3），兩者之間沒有 await；暫停中不呼叫 onReleased', () => {
    const i = pipeline.indexOf('if (this.busy.paused) {');
    const d = pipeline.indexOf('this.ctx.drawImage(result.bitmap, 0, 0);');
    expect(i).toBeGreaterThan(pipeline.indexOf("if (decision.decision === 'RELEASED' && this.running) {"));
    expect(d).toBeGreaterThan(i);
    const between = pipeline.slice(i, d);
    expect(between).not.toContain('await');
    expect(between).not.toContain('onReleased');
    expect(between).toContain("reason: 'HELD_BUSY'");
    expect(between).toContain('continue;');
  });
  it('逾期才回來的結果：rejected 照它自己的 reason 和 fatal 計數，sanitized 才丟（核心 P0-2）', () => {
    const a = pipeline.indexOf('if (alreadyRejected && result !== null) {');
    const block = pipeline.slice(a, pipeline.indexOf('\n        continue;\n      }\n', a));
    expect(block).toContain("if (result.type === 'sanitized') result.bitmap.close();");
    expect(block).toContain("if (result.type === 'rejected') {");
    expect(block).toContain('this.onRejected(reject(frame, result.reason), result.fatal,');
  });
});

describe('心跳 withheld：列舉 smallText | busy', () => {
  it('web：busy 保留；其他值（大小寫、空白、物件）丟掉', () => {
    expect(parseSignalMsg('{"type":"heartbeat","seq":3,"lastReleaseAgeMs":2400,"withheld":"busy"}')).toEqual({
      type: 'heartbeat',
      seq: 3,
      lastReleaseAgeMs: 2400,
      withheld: 'busy',
    });
    for (const w of ['"Busy"', '"busy "', '{"r":"busy"}', '["busy"]', '1'])
      expect(parseSignalMsg(`{"type":"heartbeat","seq":4,"lastReleaseAgeMs":10,"withheld":${w}}`)).toEqual({ type: 'heartbeat', seq: 4, lastReleaseAgeMs: 10 });
  });
});

/**
 * 重新進入字太小暫停前，管理者端先閃 stale（PM 12-19，QA 第 41 → 30 頁；v1.7c 的小問題）。
 * 字太小要連續 2 次小字才暫停（LIVE → SUSPECT → PAUSED），第 1 次的結果已經不放行，所以暫停時距離上一次放行約 2 次分析。
 * 舊的做法只有每秒一次的心跳，withheld 最多晚 1 秒才到；這段時間 lastReleaseAgeMs 超過 1.5 秒，管理者端就先顯示 stale。
 * 修正（main.ts renderStats）：暫停原因一變就立刻補送一次心跳。這裡用同樣的規則模擬心跳和管理者端（StaleTracker + 暫停優先）。
 */
describe('smallText re-entry: the viewer does not show stale before paused (PM 12-19, QA p41 → p30)', () => {
  /** 回傳每一次進入暫停之前，管理者端連續顯示 stale 的最長時間（ms；0 = 沒有閃） */
  async function staleBeforePaused(delayMs: number, switchOffset: number, immediate: boolean): Promise<number[]> {
    const beats: Array<{ at: number; age: number; withheld: WithholdReason | null }> = [];
    let sent: WithholdReason | null = null;
    let h: ReturnType<typeof harness> | undefined;
    const beat = () => {
      if (!h) return;
      sent = h.p.withheld();
      beats.push({ at: performance.now(), age: h.p.lastReleaseAgeMs(), withheld: sent });
    };
    // main.ts renderStats：暫停原因一變就補送（immediate）；週期心跳每秒一次
    h = harness({ onStats: () => void (immediate && h && h.p.withheld() !== sent && beat()) });
    h.worker.delayMs = delayMs;
    await h.p.start();
    setInterval(beat, CONFIG.heartbeatIntervalMs);
    const viewer = new StaleTracker();
    let paused: WithholdReason | null = null;
    let bi = 0;
    const states: Array<'live' | 'stale' | 'paused'> = [];
    setInterval(() => {
      const now = performance.now();
      while (bi < beats.length) {
        const b = beats[bi++]!;
        viewer.beat(b.at, b.age);
        paused = b.withheld;
      }
      states.push(paused ? 'paused' : viewer.update(now).stale ? 'stale' : 'live');
    }, 50);
    await run(4000 + switchOffset);
    expect(states.at(-1)).toBe('live');
    const out: number[] = [];
    for (let k = 0; k < 3; k++) {
      const mark = states.length;
      h.worker.medianBoxH = 11; // 字太小
      await run(5000);
      const seg = states.slice(mark);
      const firstPaused = seg.indexOf('paused');
      expect(firstPaused, `entry ${k}`).toBeGreaterThanOrEqual(0);
      let run0 = 0, best = 0;
      for (const s of seg.slice(0, firstPaused)) {
        run0 = s === 'stale' ? run0 + 50 : 0;
        best = Math.max(best, run0);
      }
      out.push(best);
      h.worker.medianBoxH = null; // 恢復
      await run(6000);
      expect(states.at(-1), `recovered ${k}`).toBe('live');
    }
    return out;
  }

  it('analysis 700 ms (pause ~1.4 s after the last release): with the immediate heartbeat no stale shows before paused, in any timer phase', async () => {
    for (let off = 0; off < 1000; off += 100) {
      const got = await staleBeforePaused(700, off, true);
      expect(got, `offset ${off}`).toEqual([0, 0, 0]);
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  }, 30_000);

  it('analysis 900 ms: periodic-only heartbeats show stale for up to ~1 s before paused (QA); the immediate heartbeat cuts it to ≤ 2 × 900 − 1500 ms', async () => {
    let worstOld = 0, worstNew = 0;
    for (let off = 0; off < 1000; off += 100) {
      worstOld = Math.max(worstOld, ...(await staleBeforePaused(900, off, false)));
      vi.useRealTimers();
      vi.unstubAllGlobals();
      worstNew = Math.max(worstNew, ...(await staleBeforePaused(900, off, true)));
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
    expect(worstOld).toBeGreaterThanOrEqual(700); // 重現：withheld 晚到，stale 先顯示將近 1 秒
    expect(worstNew).toBeLessThanOrEqual(2 * 900 - STALE_RULES.enterAfterMs + 100);
  }, 30_000);

  it('main.ts sends a heartbeat as soon as the pause reason changes, with the same conditions as the periodic one, and resets on stop', () => {
    const main = src('../src/sender/main.ts');
    const rs = main.slice(main.indexOf('function renderStats('));
    expect(rs.split('\n').slice(0, 6).join('\n')).toContain('if (pipeline?.isRunning && viewerJoined && pipeline.withheld() !== hbWithheld) sig?.send(heartbeatMsg(pipeline));');
    const hb = main.slice(main.indexOf('function heartbeatMsg('));
    expect(hb.slice(0, hb.indexOf('\n}'))).toContain('hbWithheld = withheld;');
    expect(main).toContain('}, CONFIG.heartbeatIntervalMs);');
    const stop = main.slice(main.indexOf('function stopAll('));
    expect(stop.slice(0, stop.indexOf('\n}'))).toContain('hbWithheld = null;');
  });
});
