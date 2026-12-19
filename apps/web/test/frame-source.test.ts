import { readFileSync } from 'node:fs';
import { createFrame } from '@anon/privacy-core';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/shared/config';
import { StallGuard } from '../src/sender/stall-guard';
import {
  PROCESSOR_MAX_BUFFER, REPEAT_AFTER_MS, TrackFrames, bitmapFromFrame, openTrackFrames, processorCtor, type FrameLike, type FrameReader, type ScaleOptions,
} from '../src/sender/frame-source';
import { unguarded } from './helpers/probe-guard';

// C1（PM 12-18 背景分頁逾時）：MediaStreamTrackProcessor 直接從 track 取 VideoFrame。PM 要鎖住的三件事：
// (a) 每一條路徑的 VideoFrame 都有 close（逾期、例外、stop、換螢幕），留住的上一幀和交出去的 clone 都算
// (b) 偵測不到 processor 時，行為和現在 0 差異
// (c) 幀有缺口時，觀看端是凍結（停在上一張已放行的影像），不是終止，而且不放行沒遮蔽的幀；畫面靜止時重送上一幀（和 <video> 路徑一樣照常放行）
//
// 突變檢查（核心審查 12-18 要的清單）：每一項把程式改壞一處，跑完整 vitest，確認有測試失敗。左邊是改壞的地方，右邊是抓到它的測試。
// 交付 C1（diff 5）時的 12 項：
//   M1  新幀進來時不關舊的 latest               → 'a new frame is handed over as a clone…'、'frames that arrive while one is being analysed…'
//   M2  stop() 不關 latest                       → 'stop() while waiting to resend…'
//   M3  bitmapFromFrame 不關幀                   → 'C1 (a) bitmapFromFrame…' 那一組
//   M4  stop() 之後才讀到的幀不關                 → 'a frame that arrives after stop() is closed…'
//   M5  串流結束時不關 latest                     → 'the stream ending or failing…'
//   M6  永遠不重送                               → 'C1 static screen…' 那一組
//   M7  拿到幀時已經停止，卻不關它（diff 7 起由 finally 的 vf?.close() 負責）→ '(a) every VideoFrame path closes…'（靜態）
//   M8  沒有 processor 也不播 <video>             → '(b) without a processor the e22a814 <video> statements…'（靜態）
//   M9  pipeline.stop() 不停 frames               → '(a) every VideoFrame path closes…'（靜態）
//   M10 等幀的時候就開始 StallGuard               → '(c) waiting for a frame is not a frame…'（靜態）、stall-guard.test.ts
//   M11 track 還在也當成來源結束                  → '(a) the stream ending: stop() → nothing…'（靜態）
//   M12 clone 失敗時不關 latest                   → 'clone() failing…'
// diff 7（核心審查 12-18 的備註②、(a)、(c)）加的：
//   M13 重送只看 latest 到達的時間，不看上一次交出 → 'at most one resend per REPEAT_AFTER_MS…'
//   M14 交出幀時不記下時間                        → 'at most one resend per REPEAT_AFTER_MS…'
//   M15 新幀也要等重送間隔                        → 'at most one resend per REPEAT_AFTER_MS…' 等
//   M16 finally 不關 vf                           → '(a) every VideoFrame path closes…'（靜態）
//   M17 交出之前就把 vf 設成 null（captureBitmap 收到 null，改縮 <video>）→ '(a) every VideoFrame path closes…'（靜態）
//   M18 captureBitmap 先建監視器、後交出幀         → '(a) every VideoFrame path closes…'（靜態）
//   M19 stop() 之後的 start() 仍開 processor       → '(b) without a processor…'（靜態）
//   M20 processor 回到建構式開                    → '(b) without a processor…'（靜態）

/** 假的 VideoFrame：記下每一個建立的幀（含 clone），測試結束時檢查都剛好關一次 */
class Kit {
  readonly made: FakeFrame[] = [];
  frame(w = 1920, h = 1080): FakeFrame {
    return new FakeFrame(this, w, h);
  }
  open(): FakeFrame[] {
    return this.made.filter((f) => f.closed === 0);
  }
  twice(): FakeFrame[] {
    return this.made.filter((f) => f.closed > 1);
  }
}

class FakeFrame implements FrameLike<FakeFrame> {
  closed = 0;
  failClone = false;
  constructor(
    private readonly kit: Kit,
    readonly displayWidth: number,
    readonly displayHeight: number,
    readonly source: FakeFrame | null = null,
  ) {
    kit.made.push(this);
  }
  clone(): FakeFrame {
    // 和 VideoFrame 相同：已關閉的幀不能 clone
    if (this.closed || this.failClone) throw new Error('InvalidStateError');
    return new FakeFrame(this.kit, this.displayWidth, this.displayHeight, this.source ?? this);
  }
  close(): void {
    this.closed++;
  }
}

type ReadResult = { done: true; value?: FakeFrame } | { done: false; value: FakeFrame };

/** 由測試控制的 reader。cancelSettles：cancel 時是否結束等待中的 read（真的串流會；false 用來模擬 read 已經拿到幀、stop 才發生的競態） */
function controllable(opts: { cancelSettles?: boolean } = {}) {
  const waiting: Array<{ resolve: (r: ReadResult) => void; reject: (e: unknown) => void }> = [];
  const state = { reads: 0, cancels: 0 };
  const reader: FrameReader<FakeFrame> = {
    read: () => {
      state.reads++;
      return new Promise<ReadResult>((resolve, reject) => waiting.push({ resolve, reject }));
    },
    cancel: () => {
      state.cancels++;
      if (opts.cancelSettles !== false) while (waiting.length) waiting.shift()!.resolve({ done: true });
      return Promise.resolve();
    },
  };
  return {
    reader,
    state,
    /** 送一個幀，等 pump 處理完（pump 會再開一個 read） */
    push: async (f: FakeFrame) => {
      waiting.shift()!.resolve({ done: false, value: f });
      await flush();
    },
    end: async () => {
      waiting.shift()!.resolve({ done: true });
      await flush();
    },
    fail: async () => {
      waiting.shift()!.reject(new Error('read failed'));
      await flush();
    },
    get waiting() {
      return waiting.length;
    },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const OPTS: ScaleOptions = { resizeWidth: 1280, resizeHeight: 720, resizeQuality: 'high' };
const fakeBitmap = () => {
  const b = { closed: 0, close: () => void b.closed++ };
  return b as unknown as ImageBitmap & { closed: number };
};
/** 和 pipeline 相同：交出去的幀只交給 bitmapFromFrame */
const scale = (f: FakeFrame) => bitmapFromFrame(f, OPTS, () => Promise.resolve(fakeBitmap()));

function setup(opts: { cancelSettles?: boolean; repeatAfterMs?: number } = {}) {
  const kit = new Kit();
  const c = controllable(opts);
  const clock = { t: 0 };
  const frames = new TrackFrames(c.reader, opts.repeatAfterMs ?? REPEAT_AFTER_MS, () => clock.t);
  return { kit, c, clock, frames };
}

describe('C1 (a) TrackFrames: the held frame and every handed-out clone are closed', () => {
  it('a new frame is handed over as a clone; the held frame stays open until a newer one replaces it, then is closed once', async () => {
    const { kit, c, frames } = setup();
    await flush();
    const a = kit.frame();
    await c.push(a);
    const r = await frames.next();
    expect(r).toMatchObject({ kind: 'frame', repeat: false });
    const got = (r as { frame: FakeFrame }).frame;
    expect(got).not.toBe(a);
    expect(got.source).toBe(a);
    expect(a.closed).toBe(0);
    await scale(got);
    expect(got.closed).toBe(1);
    const b = kit.frame();
    await c.push(b);
    expect(a.closed).toBe(1);
    expect(b.closed).toBe(0);
    frames.stop();
    expect(b.closed).toBe(1);
    expect(kit.open()).toEqual([]);
    expect(kit.twice()).toEqual([]);
  });

  it('frames that arrive while one is being analysed: only the newest is kept, the rest are closed', async () => {
    const { kit, c, frames } = setup();
    await flush();
    const [a, b, d] = [kit.frame(), kit.frame(), kit.frame()];
    await c.push(a);
    await c.push(b);
    await c.push(d);
    expect([a.closed, b.closed, d.closed]).toEqual([1, 1, 0]);
    const r = (await frames.next()) as { frame: FakeFrame; repeat: boolean };
    expect(r.frame.source).toBe(d);
    expect(frames.takeArrived()).toBe(3);
    await scale(r.frame);
    frames.stop();
    expect(kit.open()).toEqual([]);
    expect(kit.twice()).toEqual([]);
  });

  it('a zero-size frame is closed and never handed over or kept', async () => {
    const { kit, c, frames } = setup();
    await flush();
    const empty = kit.frame(0, 1080);
    await c.push(empty);
    expect(empty.closed).toBe(1);
    expect(frames.latestAgeMs()).toBe(-1);
    const good = kit.frame();
    await c.push(good);
    const r = (await frames.next()) as { frame: FakeFrame };
    expect(r.frame.source).toBe(good);
    await scale(r.frame);
    frames.stop();
    expect(kit.open()).toEqual([]);
  });

  it('stop() before any frame: a waiting next() ends with stopped, the reader is cancelled once, stop() can be called again', async () => {
    const { c, frames } = setup();
    const p = frames.next();
    await flush();
    frames.stop();
    frames.stop();
    expect(await p).toEqual({ kind: 'stopped' });
    expect(c.state.cancels).toBe(1);
    expect(await frames.next()).toEqual({ kind: 'stopped' });
  });

  it('stop() while waiting to resend (display change, user stop, fatal): stopped, and the held frame is closed', async () => {
    const { kit, c, frames } = setup();
    await flush();
    const a = kit.frame();
    await c.push(a);
    await scale(((await frames.next()) as { frame: FakeFrame }).frame);
    const p = frames.next(); // 等新幀或等到該重送
    await flush();
    frames.stop();
    expect(await p).toEqual({ kind: 'stopped' });
    expect(a.closed).toBe(1);
    expect(kit.open()).toEqual([]);
    expect(kit.twice()).toEqual([]);
  });

  it('a frame that arrives after stop() is closed and not kept', async () => {
    const { kit, c, frames } = setup({ cancelSettles: false });
    await flush();
    frames.stop();
    const late = kit.frame();
    await c.push(late);
    expect(late.closed).toBe(1);
    expect(await frames.next()).toEqual({ kind: 'stopped' });
    expect(kit.open()).toEqual([]);
  });

  it('the stream ending or failing: ended / error, the held frame is closed, nothing more is handed over', async () => {
    const e = setup();
    await flush();
    const a = e.kit.frame();
    await e.c.push(a);
    await scale(((await e.frames.next()) as { frame: FakeFrame }).frame);
    await e.c.end();
    expect(a.closed).toBe(1);
    expect(await e.frames.next()).toEqual({ kind: 'ended' });

    const f = setup();
    await flush();
    const b = f.kit.frame();
    await f.c.push(b);
    await f.c.fail();
    expect(b.closed).toBe(1);
    expect(await f.frames.next()).toEqual({ kind: 'error' });
    expect([...e.kit.open(), ...f.kit.open()]).toEqual([]);

    // stop() 之後讀取失敗：就是 stopped
    const g = setup({ cancelSettles: false });
    await flush();
    g.frames.stop();
    await g.c.fail();
    expect(await g.frames.next()).toEqual({ kind: 'stopped' });
  });

  it('clone() failing: error, and the held frame is closed', async () => {
    const { kit, c, frames } = setup();
    await flush();
    const a = kit.frame();
    a.failClone = true;
    await c.push(a);
    expect(await frames.next()).toEqual({ kind: 'error' });
    expect(a.closed).toBe(1);
    expect(kit.open()).toEqual([]);
  });

  it('cancel() rejecting or throwing does not escape stop()', async () => {
    const never = () => new Promise<ReadResult>(() => undefined);
    const rejecting = new TrackFrames<FakeFrame>({ read: never, cancel: () => Promise.reject(new Error('x')) });
    expect(() => rejecting.stop()).not.toThrow();
    const throwing = new TrackFrames<FakeFrame>({
      read: never,
      cancel: () => {
        throw new Error('released');
      },
    });
    expect(() => throwing.stop()).not.toThrow();
    await flush();
  });

  it('whole share: new frames, a scaling failure, a resend that the watchdog abandons, then a display change → every frame and clone closed exactly once', async () => {
    const { kit, c, clock, frames } = setup();
    await flush();
    await c.push(kit.frame());
    await scale(((await frames.next()) as { frame: FakeFrame }).frame); // 正常
    clock.t = 100;
    await c.push(kit.frame());
    await c.push(kit.frame());
    const failing = ((await frames.next()) as { frame: FakeFrame }).frame;
    await expect(bitmapFromFrame(failing, OPTS, () => Promise.reject(new Error('decode')))).rejects.toThrow('decode'); // 例外
    clock.t = 100 + REPEAT_AFTER_MS;
    const again = (await frames.next()) as { frame: FakeFrame; repeat: boolean };
    expect(again.repeat).toBe(true);
    const d = deferred<ImageBitmap>();
    const pending = bitmapFromFrame(again.frame, OPTS, () => d.promise);
    expect(await Promise.race([pending, Promise.resolve(null)])).toBeNull(); // 監視器先結束（逾期）
    void pending.then((b) => b.close(), () => undefined);
    frames.stop(); // 換螢幕 → endSession → pipeline.stop()
    const bmp = fakeBitmap();
    d.resolve(bmp);
    await flush();
    expect(bmp.closed).toBe(1);
    expect(kit.open()).toEqual([]);
    expect(kit.twice()).toEqual([]);
  });
});

describe('C1 static screen (PM 12-18): no new frame for REPEAT_AFTER_MS → the held frame is resent, like the <video> path', () => {
  it('REPEAT_AFTER_MS is provisional 400 ms until QA measures the idle frame interval', () => {
    expect(REPEAT_AFTER_MS).toBe(400);
  });

  it('resends a clone once the held frame is older than REPEAT_AFTER_MS, and keeps resending while the screen stays still', async () => {
    const { kit, c, clock, frames } = setup();
    await flush();
    const a = kit.frame();
    await c.push(a);
    await scale(((await frames.next()) as { frame: FakeFrame }).frame);
    clock.t = REPEAT_AFTER_MS;
    const r1 = (await frames.next()) as { frame: FakeFrame; repeat: boolean };
    expect(r1).toMatchObject({ kind: 'frame', repeat: true });
    expect(r1.frame.source).toBe(a);
    expect(frames.latestAgeMs()).toBe(REPEAT_AFTER_MS);
    await scale(r1.frame);
    clock.t = 5000;
    const r2 = (await frames.next()) as { frame: FakeFrame; repeat: boolean };
    expect(r2.repeat).toBe(true);
    await scale(r2.frame);
    expect(a.closed).toBe(0); // 留著給下一次重送
    frames.stop();
    expect(kit.open()).toEqual([]);
    expect(kit.twice()).toEqual([]);
  });

  it('at most one resend per REPEAT_AFTER_MS, counted from the last hand-out (PM 12-18): a fast loop waits, a slow loop is not slowed further, a new frame is never held back', async () => {
    const R = 40; // 等待用真的計時器（每次最多 R ms 就重新檢查），時間看假的時鐘
    const { kit, c, clock, frames } = setup({ repeatAfterMs: R });
    /** 不需要計時器就交得出來（setTimeout 0 之前就有結果） */
    const atOnce = (p: Promise<unknown>) => Promise.race([p, flush().then(() => 'waited' as const)]);
    const handed: Array<{ t: number; repeat: boolean }> = [];
    const take = async (p: Promise<unknown> = frames.next()) => {
      const r = (await p) as { frame: FakeFrame; repeat: boolean };
      handed.push({ t: clock.t, repeat: r.repeat });
      await scale(r.frame);
      return r;
    };
    await flush();
    await c.push(kit.frame());
    await take(); // t = 0：新幀
    clock.t = R;
    await take(); // t = R：第一次重送
    // 分析很快（時鐘沒動）：下一次重送要等到上一次交出之後 R，這段時間 next() 不回來（讓出 CPU）
    let settled = false;
    const p = frames.next().then((r) => ((settled = true), r));
    await sleep(3 * R);
    expect(settled).toBe(false);
    clock.t = 2 * R - 1;
    await sleep(3 * R);
    expect(settled).toBe(false);
    clock.t = 2 * R;
    await take(p);
    // 分析很慢（約 1.2 秒）：回來時已經超過 R，立刻重送，放行間隔就是分析時間，不會再多等 R
    clock.t = 2 * R + 1200;
    const slow = frames.next();
    expect(await atOnce(slow)).not.toBe('waited');
    await take(slow);
    // 新幀不受間隔限制：剛重送完就到的新幀立刻交出
    await c.push(kit.frame());
    const fresh = frames.next();
    expect(await atOnce(fresh)).not.toBe('waited');
    await take(fresh);
    expect(handed).toEqual([
      { t: 0, repeat: false },
      { t: R, repeat: true },
      { t: 2 * R, repeat: true },
      { t: 2 * R + 1200, repeat: true },
      { t: 2 * R + 1200, repeat: false },
    ]);
    // 每一次重送距上一次交出都至少 R
    for (let i = 1; i < handed.length; i++) if (handed[i]!.repeat) expect(handed[i]!.t - handed[i - 1]!.t).toBeGreaterThanOrEqual(R);
    frames.stop();
    expect(kit.open()).toEqual([]);
    expect(kit.twice()).toEqual([]);
  });

  it('waits for the rest of REPEAT_AFTER_MS, and a new frame arriving meanwhile is handed over instead (not a repeat)', async () => {
    // 真實計時器：R 取 200 ms，機器忙（例如同時有 harness 在跑）時，5 ms 的等待和縮圖也不會吃掉整個 R。
    // 精確的節奏由上面的假時鐘測試鎖住，這裡只確認真的計時器會等。
    const R = 200;
    const kit = new Kit();
    const c = controllable();
    const frames = new TrackFrames(c.reader, R);
    await flush();
    await c.push(kit.frame());
    await scale(((await frames.next()) as { frame: FakeFrame }).frame);
    let settled = false;
    const p = frames.next().then((r) => ((settled = true), r));
    await sleep(5);
    expect(settled).toBe(false);
    const b = kit.frame();
    // t0 在 b 送進去之前取：b 交出的時間 ≥ t0，所以重送最早在 t0 + R。
    // 不能在 scale(r.frame) 之後才取：縮圖慢於 R 時重送已經到期，會立刻回來（12-18 突變 N7 那次的假失敗）。
    const t0 = performance.now();
    await c.push(b);
    const r = (await p) as { frame: FakeFrame; repeat: boolean };
    expect(r.repeat).toBe(false);
    expect(r.frame.source).toBe(b);
    await scale(r.frame);
    // 再來沒有新幀：b 交出後約 R 重送
    const r2 = (await frames.next()) as { frame: FakeFrame; repeat: boolean };
    expect(r2.repeat).toBe(true);
    expect(performance.now() - t0).toBeGreaterThanOrEqual(R - 10);
    await scale(r2.frame);
    frames.stop();
    expect(kit.open()).toEqual([]);
  });
});

describe('C1 (a) bitmapFromFrame: the frame is closed when scaling ends, on every path', () => {
  it('success: closed only after the bitmap exists; the bitmap is returned', async () => {
    const f = new Kit().frame();
    const d = deferred<ImageBitmap>();
    const p = bitmapFromFrame(f, OPTS, () => d.promise);
    await flush();
    expect(f.closed).toBe(0);
    const bmp = fakeBitmap();
    d.resolve(bmp);
    expect(await p).toBe(bmp);
    expect(f.closed).toBe(1);
  });

  it('scaling rejects (the pipeline ends with capture): closed, and the error passes through', async () => {
    const f = new Kit().frame();
    await expect(bitmapFromFrame(f, OPTS, () => Promise.reject(new Error('decode')))).rejects.toThrow('decode');
    expect(f.closed).toBe(1);
  });

  it('scaling throws synchronously: closed, and the call rejects', async () => {
    const f = new Kit().frame();
    const p = bitmapFromFrame(f, OPTS, () => {
      throw new Error('sync');
    });
    expect(f.closed).toBe(1);
    await expect(p).rejects.toThrow('sync');
  });

  it('the watchdog ends first (overdue, timeout, stop or display change during scaling): the frame and the late bitmap are each closed once when scaling ends', async () => {
    const f = new Kit().frame();
    const d = deferred<ImageBitmap>();
    // 和 pipeline 的 captureBitmap 相同：Promise.race([pending, watchdog])，監視器先回 null 時把晚到的點陣圖關掉
    const pending = bitmapFromFrame(f, OPTS, () => d.promise);
    const r = await Promise.race([pending, Promise.resolve(null)]);
    expect(r).toBeNull();
    void pending.then((b) => b.close(), () => undefined);
    expect(f.closed).toBe(0);
    const bmp = fakeBitmap();
    d.resolve(bmp);
    await flush();
    expect(f.closed).toBe(1);
    expect(bmp.closed).toBe(1);
  });

  it('scales with the same options as the <video> path', async () => {
    const seen: ScaleOptions[] = [];
    await bitmapFromFrame(new Kit().frame(), OPTS, (_f, o) => {
      seen.push(o);
      return Promise.resolve(fakeBitmap());
    });
    expect(seen).toEqual([{ resizeWidth: 1280, resizeHeight: 720, resizeQuality: 'high' }]);
  });
});

describe('C1 (b) detection: no processor → null → the pipeline keeps the <video> path', () => {
  const stream = (tracks: unknown[]) => {
    const s = { calls: 0, getVideoTracks: () => (s.calls++, tracks) };
    return s;
  };

  it('processorCtor: missing or not a constructor → null; this test environment has none', () => {
    expect(processorCtor({})).toBeNull();
    expect(processorCtor({ MediaStreamTrackProcessor: 1 })).toBeNull();
    const C = function () {};
    expect(processorCtor({ MediaStreamTrackProcessor: C })).toBe(C);
    expect(processorCtor()).toBeNull();
  });

  it('openTrackFrames: no processor → null without touching the stream', () => {
    const s = stream([{}]);
    expect(openTrackFrames(s as unknown as MediaStream, {})).toBeNull();
    expect(s.calls).toBe(0);
  });

  it('no video track, or the constructor throws → null (the share still works on the <video> path)', () => {
    const made: unknown[] = [];
    class Ok {
      readonly readable = { getReader: () => ({ read: () => new Promise(() => undefined), cancel: () => Promise.resolve() }) };
      constructor(init: unknown) {
        made.push(init);
      }
    }
    class Bad {
      constructor() {
        throw new Error('NotSupported');
      }
    }
    expect(openTrackFrames(stream([]) as unknown as MediaStream, { MediaStreamTrackProcessor: Ok })).toBeNull();
    expect(openTrackFrames(stream([{}]) as unknown as MediaStream, { MediaStreamTrackProcessor: Bad })).toBeNull();
    const track = { id: 't' };
    expect(openTrackFrames(stream([track]) as unknown as MediaStream, { MediaStreamTrackProcessor: Ok })).toBeInstanceOf(TrackFrames);
    expect(made).toEqual([{ track, maxBufferSize: PROCESSOR_MAX_BUFFER }]);
    expect(PROCESSOR_MAX_BUFFER).toBe(1);
  });
});

const PIPELINE = readFileSync(new URL('../src/sender/pipeline.ts', import.meta.url), 'utf8');
const between = (a: string, b: string, from = 0) => {
  const i = PIPELINE.indexOf(a, from);
  expect(i).toBeGreaterThanOrEqual(0);
  const j = PIPELINE.indexOf(b, i + a.length);
  expect(j).toBeGreaterThan(i);
  return PIPELINE.slice(i, j);
};

describe('C1 pipeline (static)', () => {
  it('(b) every line that touches C1 is in this list; each C1 branch is gated on this.frames / vf, which are null without a processor', () => {
    const C1 = /\bvf\b|this\.frames|framesDone|bitmapFromFrame|openTrackFrames|TrackFrames/;
    const lines = PIPELINE.split('\n')
      .filter((l) => C1.test(l) && !/^\s*(\/\/|\/\*|\*)/.test(l))
      .map((l) => l.trim());
    expect(lines).toEqual([
      "import { bitmapFromFrame, openTrackFrames, type TrackFrames } from './frame-source';",
      'private frames: TrackFrames<VideoFrame> | null = null;',
      'this.frames = openTrackFrames(this.raw);',
      "if (import.meta.env.VITE_PERF_PROBE === '1') (globalThis as { __anonCaptureSource?: string }).__anonCaptureSource = this.frames ? 'processor' : 'video';",
      'if (!this.frames) {',
      'let vf: VideoFrame | null = null;',
      'if (this.frames) {',
      'const got = await this.frames.next();',
      'this.framesDone(got.kind);',
      'vf = got.frame;',
      'vw = vf.displayWidth;',
      'vh = vf.displayHeight;',
      'g.__anonReads = [...(g.__anonReads ?? []).slice(-199), { t: at, wait: Math.round(at - readAt), repeat: got.repeat, age: this.frames.latestAgeMs(), arrived: this.frames.takeArrived(), hidden: document.hidden }];',
      'const scaling = this.captureBitmap(aw, ah, vf);',
      'vf = null;',
      'vf?.close();',
      'private async captureBitmap(aw: number, ah: number, vf: VideoFrame | null): Promise<ImageBitmap | null> {',
      'const pending = vf',
      "? bitmapFromFrame(vf, { resizeWidth: aw, resizeHeight: ah, resizeQuality: 'high' })",
      "private framesDone(kind: 'stopped' | 'ended' | 'error'): void {",
      'this.frames?.stop(); // C1：關閉留住的上一幀、結束等待中的 read()；之後才讀到的幀在 frame-source 裡關閉',
    ]);
  });

  it('(b) without a processor the e22a814 <video> statements run unchanged; since core review (c) they run in start(), where the processor is opened', () => {
    // 建構式不開 processor、不碰 <video>：建構之後、start 之前不讀幀、不留 VideoFrame
    const ctor = between('  constructor(\n', '  async start(): Promise<void> {');
    for (const s of ['openTrackFrames', 'this.frames', 'srcObject', 'this.video.']) expect(ctor).not.toContain(s);
    const start = between('  async start(): Promise<void> {', '\n  }\n');
    // 已經 stop() 就什麼都不開；接著開 processor；開不到才照舊接 <video>、播放（e22a814 的四個敘述，順序相同）
    const order = [
      '    if (!this.running) return;\n',
      '    this.frames = openTrackFrames(this.raw);\n',
      "    if (import.meta.env.VITE_PERF_PROBE === '1') (globalThis as { __anonCaptureSource?: string }).__anonCaptureSource",
      '    if (!this.frames) {\n      this.video.muted = true;\n      this.video.playsInline = true;\n      this.video.srcObject = this.raw;\n      await this.video.play();\n    }\n',
      '    this.timer = window.setInterval(() => this.tick(), 500);\n',
      '    void this.loop();',
    ];
    let at = -1;
    for (const s of order) {
      const i = start.indexOf(s);
      expect(i, s).toBeGreaterThan(at);
      at = i;
    }
    expect(PIPELINE.match(/openTrackFrames\(/g)).toHaveLength(1);
    expect(PIPELINE.match(/\.play\(\)/g)).toHaveLength(1);
    expect(PIPELINE).toContain(
      '        } else {\n' +
        '          vw = this.video.videoWidth;\n' +
        '          vh = this.video.videoHeight;\n' +
        '          if (!vw || !vh) {\n' +
        '            await new Promise((r) => setTimeout(r, 50));\n' +
        '            continue;\n' +
        '          }\n' +
        '        }\n' +
        '        capturedAt = performance.now();\n',
    );
    expect(PIPELINE).toContain("      : createImageBitmap(this.video, { resizeWidth: aw, resizeHeight: ah, resizeQuality: 'high' });\n");
    // vf 只在 processor 分支裡變成非 null（<video> 路徑上 vf 一直是 null，finally 的 vf?.close() 什麼都不做）
    const branch = between('        if (this.frames) {\n', '        } else {\n');
    expect(branch).toContain('vf = got.frame;');
    expect(PIPELINE.match(/\bvf = [^;\n]*;/g)).toEqual(['vf = got.frame;', 'vf = null;']);
  });

  it('(a) every VideoFrame path closes: until it is handed over a finally closes it (core review (a)), captureBitmap hands it to bitmapFromFrame first thing, stop() ends the reader, display change / fatal / source end go through stop()', () => {
    const loop = between('  private async loop(): Promise<void> {', '\n  }\n');
    // try 從拿到幀之前開始，finally 關閉還沒交出去的幀；try 的區塊一直包到 finally（中間沒有回到同一層縮排的敘述）
    const tryAt = loop.indexOf('      try {\n        if (this.frames) {\n');
    const finAt = loop.indexOf('      } finally {\n        vf?.close();\n      }\n');
    expect(tryAt).toBeGreaterThan(loop.indexOf('let vf: VideoFrame | null = null;'));
    expect(finAt).toBeGreaterThan(tryAt);
    expect(loop.slice(tryAt, finAt).split('\n').slice(1).filter((l) => /^ {0,6}\S/.test(l))).toEqual([]);
    // 拿到幀 → 停止了就 return（由 finally 關閉）→ 交給 captureBitmap → 呼叫回來之後才把 vf 設回 null
    const got = loop.indexOf('vf = got.frame;');
    const hand = loop.indexOf('const scaling = this.captureBitmap(aw, ah, vf);\n          vf = null;\n          const b = await scaling;\n');
    expect(got).toBeGreaterThan(tryAt);
    expect(hand).toBeGreaterThan(got);
    expect(finAt).toBeGreaterThan(hand);
    expect(loop).toMatch(/vf = got\.frame;\n\s*if \(!this\.running\) return;\n/);
    // 只有 finally 會關 vf；交出去之後由 bitmapFromFrame 關
    expect(PIPELINE.match(/\bvf\?\.close\(\)/g)).toHaveLength(1);
    expect(PIPELINE.match(/\bvf\.close\(/g)).toBeNull();
    // 唯一的消費者：captureBitmap，在 try 裡（例外 → fatal('capture')），它只把幀交給 bitmapFromFrame
    expect(PIPELINE.match(/this\.captureBitmap\(/g)).toHaveLength(1);
    expect(between('        try {\n', "          this.fatal('capture');", PIPELINE.indexOf('this.stall.begin(frame);'))).toContain('const scaling = this.captureBitmap(aw, ah, vf);');
    const cap = between('  private async captureBitmap(', '  private analyze(');
    expect(cap.match(/\bvf\b/g)).toHaveLength(3); // 參數、條件、交給 bitmapFromFrame
    // 第一個敘述就交出去（呼叫 captureBitmap 的那一刻擁有權就轉過去），監視器在後面
    expect(cap).toMatch(/Promise<ImageBitmap \| null> \{\n    const pending = vf\n      \? bitmapFromFrame\(vf, /);
    expect(cap.indexOf('const watchdog = new Promise<null>(')).toBeGreaterThan(cap.indexOf('const pending = vf'));
    // stop()：先結束 reader，再停 track
    const stop = between('  stop(): void {', '\n  }\n');
    expect(stop.indexOf('this.frames?.stop();')).toBeGreaterThan(stop.indexOf('this.running = false;'));
    expect(stop.indexOf('this.frames?.stop();')).toBeLessThan(stop.indexOf('for (const t of this.raw.getTracks()) t.stop();'));
    expect(between('  private fatal(reason: FatalReason): void {', '\n  }\n')).toContain('this.stop();');
    // 換螢幕（分享中縮放、dpr、螢幕改變）、fatal、來源結束 → main.ts 的 stopAll → pipeline.stop()
    const main = readFileSync(new URL('../src/sender/main.ts', import.meta.url), 'utf8');
    expect(main).toContain("watchDisplay(r.snapshot, () => endSession({ kind: 'privacy', reason: 'displayChanged' }));");
    expect(main).toContain('  pipeline?.stop();\n');
    // 分享中不能換分享來源（換了的話幀的尺寸會變，C1 要重新檢查）
    const capture = readFileSync(new URL('../src/sender/capture.ts', import.meta.url), 'utf8');
    expect(capture).toContain("surfaceSwitching: 'exclude',");
  });

  it('(a) the stream ending: stop() → nothing; the track ended → same as the ended event; the track still live → capture', () => {
    const done = between("  private framesDone(kind: 'stopped' | 'ended' | 'error'): void {", '\n  }\n');
    expect(done).toContain("if (!this.running || kind === 'stopped') return;");
    expect(done).toContain("if (kind === 'error' || this.raw.getVideoTracks().some((t) => t.readyState === 'live')) {\n      this.fatal('capture');\n      return;\n    }");
    expect(done).toMatch(/this\.stop\(\);\n\s*this\.cb\.onSourceEnded\(\);/);
  });

  it('(c) waiting for a frame is not a frame: no StallGuard, no timer, no termination during the wait', () => {
    const next = PIPELINE.indexOf('const got = await this.frames.next();');
    expect(next).toBeGreaterThan(0);
    expect(PIPELINE.indexOf('capturedAt = performance.now();')).toBeGreaterThan(next);
    expect(PIPELINE.indexOf('this.stall.begin(frame);')).toBeGreaterThan(PIPELINE.indexOf('capturedAt = performance.now();'));
    const branch = between('        if (this.frames) {\n', '        } else {\n');
    for (const s of ['this.stall', 'setTimeout', 'setInterval', 'this.fatal(', 'this.stop(']) expect(branch).not.toContain(s);
    // StallGuard 沒有 begin 的時候，經過多久都不記拒絕
    const guard = new StallGuard(CONFIG.frameDeadlineMs);
    expect(guard.tick(60_000, false)).toEqual([]);
    expect(guard.tick(120_000, true)).toEqual([]);
    guard.begin(createFrame('f1', 120_000, 0));
    expect(guard.tick(120_000 + CONFIG.frameDeadlineMs - 1, false)).toEqual([]);
    // 這一幀做完（end）之後又是一段沒有新幀的時間：一樣不記拒絕
    guard.end();
    expect(guard.tick(300_000, false)).toEqual([]);
  });

  it('(c) before the first frame next() just waits (no timer, no error); the first frame is then handed over normally', async () => {
    const { kit, c, frames } = setup();
    let settled = false;
    const p = frames.next().then((r) => ((settled = true), r));
    await sleep(50);
    expect(settled).toBe(false);
    expect(c.waiting).toBe(1);
    const f = kit.frame();
    await c.push(f);
    const r = (await p) as { kind: string; frame: FakeFrame; repeat: boolean };
    expect(r).toMatchObject({ kind: 'frame', repeat: false });
    expect(r.frame.source).toBe(f);
    await scale(r.frame);
    frames.stop();
    expect(kit.open()).toEqual([]);
  });

  it('(c) a resend takes the same path as a new frame: the pipeline never branches on repeat except in the probe', () => {
    expect(PIPELINE.match(/\.repeat\b/g)).toHaveLength(1);
    expect(unguarded(PIPELINE, 'got.repeat')).toEqual([]);
  });

  it('(c) nothing but a worker-sanitized, gate-released bitmap is drawn; the VideoFrame never reaches the canvas or the worker', () => {
    expect(PIPELINE.match(/drawImage\(/g)).toHaveLength(1);
    // 12-19 P0：drawImage 前一行是處理不及暫停的檢查（busy-pause.test.ts），中間沒有 await
    const gate = PIPELINE.indexOf("      if (decision.decision === 'RELEASED' && this.running) {\n");
    const draw = PIPELINE.indexOf('        this.ctx.drawImage(result.bitmap, 0, 0);\n');
    expect(gate).toBeGreaterThan(0);
    expect(draw).toBeGreaterThan(gate);
    const code = PIPELINE.slice(gate, draw)
      .split('\n')
      .filter((l) => !l.trim().startsWith('//'))
      .join('\n');
    expect(code).not.toMatch(/\bawait\b/);
    // worker 只收縮好的點陣圖（和 <video> 路徑相同）
    expect(PIPELINE).toContain('const result = await this.analyze(frame.frameId, bitmap, dpiScale, capturedAt);');
    expect(PIPELINE).toContain("{ type: 'frame', frameId, bitmap, dpiScale, budgetMs,");
  });

  it('probe-only lines are behind the VITE_PERF_PROBE constant', () => {
    expect(unguarded(PIPELINE, '__anonReads')).toEqual([]);
    expect(unguarded(PIPELINE, '__anonCaptureSource')).toEqual([]);
    expect(unguarded(PIPELINE, 'readAt')).toEqual([]);
    expect(unguarded(PIPELINE, 'latestAgeMs')).toEqual([]);
    expect(unguarded(PIPELINE, 'takeArrived')).toEqual([]);
  });
});
