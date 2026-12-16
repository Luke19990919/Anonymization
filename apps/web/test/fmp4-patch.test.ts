import { describe, expect, it } from 'vitest';
import { FragmentPatcher, MAX_BOX_BYTES, Mp4PatchError, parseMoof, secondsToTicks, type FragmentPiece, type Mp4Piece } from '../src/recording/fmp4-patch';

// ---- 合成 fMP4（只有測試用到的欄位；像素是固定種子的假資料） ----
const enc = new TextEncoder();
const cat = (...p: Uint8Array[]): Uint8Array => {
  const o = new Uint8Array(p.reduce((a, x) => a + x.length, 0));
  let k = 0;
  for (const x of p) o.set(x, k), (k += x.length);
  return o;
};
const u32 = (...v: number[]): Uint8Array => {
  const b = new Uint8Array(4 * v.length);
  v.forEach((x, i) => new DataView(b.buffer).setUint32(i * 4, x >>> 0));
  return b;
};
const u64 = (v: number): Uint8Array => u32(Math.floor(v / 2 ** 32), v % 2 ** 32);
const box = (type: string, ...parts: Uint8Array[]): Uint8Array => cat(u32(8 + parts.reduce((a, x) => a + x.length, 0)), enc.encode(type), ...parts);
const largeBox = (type: string, ...parts: Uint8Array[]): Uint8Array => cat(u32(1), enc.encode(type), u64(16 + parts.reduce((a, x) => a + x.length, 0)), ...parts);
const full = (type: string, version: number, flags: number, ...parts: Uint8Array[]): Uint8Array => box(type, u32(((version & 255) << 24) | flags), ...parts);
const rng = (seed: number) => () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);
const noise = (n: number, seed: number): Uint8Array => {
  const r = rng(seed);
  return Uint8Array.from({ length: n }, () => Math.floor(r() * 256));
};

const SYNC = 0x02000000; // depends_on = 2（I 幀）
const NON_SYNC = 0x01010000; // depends_on = 1、non-sync

interface InitOpts { timescale?: number; trackId?: number; trexDur?: number; trexFlags?: number; mdhdV1?: boolean; tracks?: number }
function initSeg(o: InitOpts = {}): Uint8Array {
  const ts = o.timescale ?? 90000;
  const id = o.trackId ?? 1;
  const mdhd = o.mdhdV1 ? full('mdhd', 1, 0, u64(0), u64(0), u32(ts), u64(0), u32(0)) : full('mdhd', 0, 0, u32(0, 0, ts, 0, 0));
  const trak = (tid: number) => box('trak', full('tkhd', 0, 3, u32(0, 0, tid, 0, 0)), box('mdia', mdhd, full('hdlr', 0, 0, u32(0), enc.encode('vide'), u32(0, 0, 0), new Uint8Array(1))));
  const traks = Array.from({ length: o.tracks ?? 1 }, (_, i) => trak(id + i));
  return cat(
    box('ftyp', enc.encode('isom'), u32(0x200), enc.encode('isomiso6mp41')),
    box('moov', full('mvhd', 0, 0, u32(0, 0, 1000, 0), new Uint8Array(80)), ...traks, box('mvex', full('trex', 0, 0, u32(id, 1, o.trexDur ?? 0, 0, o.trexFlags ?? 0)))),
  );
}

interface FragOpts {
  seq: number;
  tfdt: number;
  durs: number[];
  /** 拆成幾個 trun（樣本平均分） */
  truns?: number;
  tfdtV0?: boolean;
  perSampleDur?: boolean;
  tfhdDefaultDur?: number;
  baseDataOffset?: boolean;
  firstSampleFlags?: boolean;
  firstNonSync?: boolean;
  mdatBytes?: number;
  largeMdat?: boolean;
  prefix?: Uint8Array[];
  trackId?: number;
  trafs?: number;
}
function frag(o: FragOpts): { bytes: Uint8Array; mdat: Uint8Array; moofLen: number; prefixLen: number } {
  const n = o.durs.length;
  const mdatBytes = o.mdatBytes ?? 600 + n * 37;
  const sizes = Array.from({ length: n }, (_, i) => Math.floor(mdatBytes / n) + (i === n - 1 ? mdatBytes % n : 0));
  const per = o.perSampleDur === false ? 0 : 0x100;
  const firstFl = o.firstSampleFlags !== false;
  const trunFlags = 0x1 | (firstFl ? 0x4 : 0x400) | per | 0x200;
  const k = o.truns ?? 1;
  const tfhdFlags = 0x020000 | (o.baseDataOffset ? 0x1 : 0) | (o.tfhdDefaultDur !== undefined ? 0x8 : 0);
  const build = (dataOffset: number) => {
    const truns: Uint8Array[] = [];
    for (let t = 0; t < k; t++) {
      const a = Math.floor((t * n) / k);
      const b = Math.floor(((t + 1) * n) / k);
      const rows: number[] = [];
      for (let i = a; i < b; i++) {
        if (per) rows.push(o.durs[i]!);
        rows.push(sizes[i]!);
        if (!firstFl) rows.push(i === 0 ? (o.firstNonSync ? NON_SYNC : SYNC) : NON_SYNC);
      }
      const head = firstFl && t === 0 ? [dataOffset, o.firstNonSync ? NON_SYNC : SYNC] : [dataOffset];
      truns.push(full('trun', 0, t === 0 ? trunFlags : trunFlags & ~0x4, u32(b - a), u32(...head), u32(...rows)));
    }
    const tfhd = full('tfhd', 0, tfhdFlags, u32(o.trackId ?? 1), ...(o.baseDataOffset ? [u64(123456)] : []), ...(o.tfhdDefaultDur !== undefined ? [u32(o.tfhdDefaultDur)] : []));
    const tfdt = o.tfdtV0 ? full('tfdt', 0, 0, u32(o.tfdt)) : full('tfdt', 1, 0, u64(o.tfdt));
    const traf = box('traf', tfhd, tfdt, ...truns);
    return box('moof', full('mfhd', 0, 0, u32(o.seq)), ...Array.from({ length: o.trafs ?? 1 }, () => traf));
  };
  const hdr = o.largeMdat ? 16 : 8;
  const moof = build(build(0).length + hdr);
  const payload = noise(mdatBytes, 1000 + o.seq);
  const mdat = o.largeMdat ? largeBox('mdat', payload) : box('mdat', payload);
  const prefix = cat(...(o.prefix ?? []));
  return { bytes: cat(prefix, moof, mdat), mdat, moofLen: moof.length, prefixLen: prefix.length };
}

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const D = 3000; // 30 fps @ 90 kHz
const durs = (n: number, d = D) => Array.from({ length: n }, () => d);

/** 依種子把位元組切成隨機大小的塊（含 1 byte 的塊）送進去 */
function feed(p: FragmentPatcher, bytes: Uint8Array, seed: number, maxChunk = 997): Mp4Piece[] {
  const r = rng(seed);
  const out: Mp4Piece[] = [];
  for (let o = 0; o < bytes.length; ) {
    const n = Math.min(bytes.length - o, r() < 0.2 ? 1 : 1 + Math.floor(r() * maxChunk));
    out.push(...p.push(bytes.subarray(o, o + n)));
    o += n;
  }
  return out;
}
const frags = (ps: Mp4Piece[]) => ps.filter((x): x is FragmentPiece => x.kind === 'fragment');
/** 和原始位元組不同的位置 */
const diffAt = (a: Uint8Array, b: Uint8Array) => {
  expect(b.length).toBe(a.length);
  const d: number[] = [];
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d.push(i);
  return d;
};
const indexOfBytes = (hay: Uint8Array, needle: Uint8Array): number => {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
};

/** 有停住空洞的錄影：F0 [0, 30 幀]、停住 2.5 s、F1 從 tfdt 跳過去開始，F2 緊接著 */
function gappyRecording() {
  const init = initSeg();
  const f0 = frag({ seq: 1, tfdt: 0, durs: durs(30) });
  const t1 = 30 * D + 225000; // 洞 = 2.5 s
  const f1 = frag({ seq: 2, tfdt: t1, durs: durs(60) });
  const t2 = t1 + 60 * D;
  const f2 = frag({ seq: 3, tfdt: t2, durs: durs(45) });
  return { init, f: [f0, f1, f2], t: [0, t1, t2], all: cat(init, f0.bytes, f1.bytes, f2.bytes) };
}

describe('FragmentPatcher：縫合', () => {
  it('任意切塊（含 1 byte）縫回 init ＋ 各 fragment；沒有洞時輸出和輸入逐位元組相同', () => {
    const init = initSeg();
    const f = [0, 1, 2, 3].map((i) => frag({ seq: i + 1, tfdt: i * 60 * D, durs: durs(60) }));
    const all = cat(init, ...f.map((x) => x.bytes));
    for (const seed of [1, 2, 3, 42, 1234]) {
      const p = new FragmentPatcher();
      const out = [...feed(p, all, seed), ...p.finish()];
      expect(out.map((x) => x.kind)).toEqual(['init', 'fragment', 'fragment', 'fragment', 'fragment']);
      expect(cat(...out.map((x) => x.bytes))).toEqual(all);
      expect(out[0]!.bytes).toEqual(init);
      expect(frags(out).map((x) => x.patch.status)).toEqual(['none', 'none', 'none', 'none']);
    }
  });

  it('一次送整份、或每次 1 byte，結果相同', () => {
    const { all } = gappyRecording();
    const a = new FragmentPatcher();
    const one = [...a.push(all), ...a.finish()];
    const b = new FragmentPatcher();
    const bytewise: Mp4Piece[] = [];
    for (let i = 0; i < all.length; i++) bytewise.push(...b.push(all.subarray(i, i + 1)));
    bytewise.push(...b.finish());
    expect(bytewise.map((x) => x.bytes)).toEqual(one.map((x) => x.bytes));
  });

  it('上傳晚一個 fragment：init 在 moov 完整時就回傳；fragment i 要等 i+1 的 moof 到了才回傳；最後一個在 finish', () => {
    const { init, f } = gappyRecording();
    const p = new FragmentPatcher();
    expect(p.push(init.subarray(0, init.length - 1))).toEqual([]);
    expect(p.timescale).toBeNull();
    expect(p.push(init.subarray(init.length - 1)).map((x) => x.kind)).toEqual(['init']);
    expect(p.timescale).toBe(90000);
    expect(p.push(f[0]!.bytes)).toEqual([]); // 還不知道 F0 的終點
    const moof1 = f[1]!.bytes.subarray(0, f[1]!.moofLen);
    expect(p.push(moof1.subarray(0, moof1.length - 1))).toEqual([]);
    const r = p.push(moof1.subarray(moof1.length - 1)); // F1 的 moof 一完整，F0 就能放
    expect(frags(r).map((x) => x.index)).toEqual([0]);
    expect(p.push(f[1]!.bytes.subarray(f[1]!.moofLen))).toEqual([]);
    expect(frags(p.push(f[2]!.bytes)).map((x) => x.index)).toEqual([1]);
    expect(frags(p.finish()).map((x) => x.index)).toEqual([2]);
  });

  it('不修改傳入的切塊（補洞改的是自己的副本）', () => {
    const { all } = gappyRecording();
    const copy = all.slice();
    const p = new FragmentPatcher();
    const out = [...p.push(all), ...p.finish()];
    expect(all).toEqual(copy);
    expect(frags(out)[0]!.patch.status).toBe('patched');
  });

  it('fragment 前面的 styp／sidx／prft，以及 moof 和 mdat 之間的 box，依原順序留在同一個 fragment；最後一個 mdat 之後的 box 是 tail', () => {
    const init = initSeg();
    const styp = box('styp', enc.encode('msdh'), u32(0), enc.encode('msdhmsix'));
    const prft = full('prft', 1, 0, u32(1), u64(0), u64(0));
    const f0 = frag({ seq: 1, tfdt: 0, durs: durs(10), prefix: [styp, prft] });
    const f1 = frag({ seq: 2, tfdt: 10 * D, durs: durs(10), prefix: [styp] });
    const mfra = box('mfra', full('mfro', 0, 0, u32(16)));
    const p = new FragmentPatcher();
    const out = [...feed(p, cat(init, f0.bytes, f1.bytes, mfra), 7), ...p.finish()];
    expect(out.map((x) => x.kind)).toEqual(['init', 'fragment', 'fragment', 'tail']);
    expect(frags(out)[0]!.bytes).toEqual(f0.bytes);
    expect(frags(out)[1]!.bytes).toEqual(f1.bytes);
    expect(out[3]).toMatchObject({ kind: 'tail', types: ['mfra'] });
  });

  it('64-bit largesize 的 mdat、tfdt version 0、mdhd version 1 都能讀', () => {
    const init = initSeg({ mdhdV1: true, timescale: 30000 });
    const f0 = frag({ seq: 1, tfdt: 0, durs: durs(10, 1000), largeMdat: true, tfdtV0: true });
    const f1 = frag({ seq: 2, tfdt: 25000, durs: durs(10, 1000), tfdtV0: true });
    const p = new FragmentPatcher();
    const out = [...feed(p, cat(init, f0.bytes, f1.bytes), 9), ...p.finish(40000)];
    expect(out[0]).toMatchObject({ kind: 'init', timescale: 30000, trackId: 1 });
    const [a, b] = frags(out);
    expect(a).toMatchObject({ tfdt: 0, end: 25000, patch: { status: 'patched', gapTicks: 15000, addedTicks: 15000 } });
    expect(b).toMatchObject({ tfdt: 25000, end: 40000, patch: { status: 'patched', gapTicks: 5000 } });
  });
});

describe('FragmentPatcher：補洞（大小不變、像素不動）', () => {
  it('停住的洞：前一個 fragment 補完的終點 = 下一個的 tfdt；大小不變；mdat 逐位元組相同；只改最後一個樣本時長的 4 bytes', () => {
    const { all, f, t } = gappyRecording();
    for (const seed of [5, 6, 77]) {
      const p = new FragmentPatcher();
      const out = frags([...feed(p, all, seed), ...p.finish()]);
      const [a, b, c] = out;
      // 終點對齊
      expect(a!.end).toBe(t[1]);
      expect(b!.end).toBe(t[2]);
      expect(c!.end).toBe(t[2]! + 45 * D);
      expect(a!.patch).toEqual({ status: 'patched', gapTicks: 225000, addedTicks: 225000 });
      expect(b!.patch.status).toBe('none');
      expect(c!.patch.status).toBe('none'); // finish() 沒給終點
      // 大小不變、mdat 一樣
      expect(a!.bytes.length).toBe(f[0]!.bytes.length);
      expect(a!.bytes.subarray(f[0]!.bytes.length - f[0]!.mdat.length)).toEqual(f[0]!.mdat);
      expect(b!.bytes).toEqual(f[1]!.bytes);
      // 只有一個 32-bit 欄位不同，值 = 原本的時長 + 洞
      const d = diffAt(f[0]!.bytes, a!.bytes);
      expect(d.length).toBeGreaterThan(0);
      expect(d.at(-1)! - d[0]!).toBeLessThan(4);
      const pos = d.at(-1)! - 3;
      expect(pos).toBeLessThan(f[0]!.moofLen); // 在 moof 裡，不在 mdat 裡
      expect(new DataView(a!.bytes.buffer, a!.bytes.byteOffset).getUint32(pos)).toBe(D + 225000);
      expect(new DataView(f[0]!.bytes.buffer, f[0]!.bytes.byteOffset).getUint32(pos)).toBe(D);
    }
  });

  it('補完的 fragment 重新解析：Σ樣本時長延長了洞的長度，樣本數、關鍵幀不變', () => {
    const { all } = gappyRecording();
    const p = new FragmentPatcher();
    const out = [...p.push(all), ...p.finish()];
    const a = frags(out)[0]!;
    const info = parseMoof(a.bytes, { timescale: 90000, trackId: 1, defaultDuration: 0, defaultFlags: 0 });
    expect(info.sumDuration).toBe(30 * D + 225000);
    expect(info.tfdt + info.sumDuration).toBe(a.end);
    expect(info.samples).toBe(30);
    expect(info.firstIsKey).toBe(true);
  });

  it('finish(stop)：最後一個 fragment 延長到停止時間（尾端停住也不會被截掉）', () => {
    const { all, t } = gappyRecording();
    const p = new FragmentPatcher();
    feed(p, all, 3);
    const stop = t[2]! + 45 * D + secondsToTicks(2.07, 90000);
    const [last] = frags(p.finish(stop));
    expect(last).toMatchObject({ index: 2, end: stop, patch: { status: 'patched', gapTicks: 186300, addedTicks: 186300 } });
  });

  it('多個 trun：改的是最後一個 trun 的最後一個樣本', () => {
    const init = initSeg();
    const d0 = [3000, 3003, 2997, 3000, 3001, 2999, 3000];
    const f0 = frag({ seq: 1, tfdt: 1000, durs: d0, truns: 3 });
    const f1 = frag({ seq: 2, tfdt: 1000 + sum(d0) + 4500, durs: durs(5) });
    const p = new FragmentPatcher();
    const [a] = frags([...feed(p, cat(init, f0.bytes, f1.bytes), 11), ...p.finish()]);
    expect(a).toMatchObject({ samples: 7, end: 1000 + sum(d0) + 4500, patch: { status: 'patched', addedTicks: 4500 } });
    const d = diffAt(f0.bytes, a!.bytes);
    const pos = d.at(-1)! - 3;
    expect(new DataView(a!.bytes.buffer).getUint32(pos)).toBe(3000 + 4500); // 最後一個 trun 的最後一個樣本原本是 3000
  });

  it('沒有洞（下一個 tfdt 剛好等於終點）：不改任何位元組', () => {
    const init = initSeg();
    const f0 = frag({ seq: 1, tfdt: 0, durs: durs(30) });
    const f1 = frag({ seq: 2, tfdt: 30 * D, durs: durs(30) });
    const p = new FragmentPatcher();
    const out = frags([...p.push(cat(init, f0.bytes, f1.bytes)), ...p.finish(60 * D)]);
    expect(out.map((x) => x.patch)).toEqual([
      { status: 'none', gapTicks: 0, addedTicks: 0 },
      { status: 'none', gapTicks: 0, addedTicks: 0 },
    ]);
    expect(out[0]!.bytes).toEqual(f0.bytes);
    expect(out[1]!.bytes).toEqual(f1.bytes);
  });
});

describe('FragmentPatcher：補不了的情況（不丟錯，標出來，位元組不動）', () => {
  it('trun 沒有逐樣本時長（用 tfhd 預設值）：NO_SAMPLE_DURATION，終點照原值', () => {
    const init = initSeg();
    const f0 = frag({ seq: 1, tfdt: 0, durs: durs(10), perSampleDur: false, tfhdDefaultDur: D });
    const f1 = frag({ seq: 2, tfdt: 10 * D + 9000, durs: durs(10), perSampleDur: false, tfhdDefaultDur: D });
    const p = new FragmentPatcher();
    const [a] = frags([...p.push(cat(init, f0.bytes, f1.bytes)), ...p.finish()]);
    expect(a).toMatchObject({ end: 10 * D, patch: { status: 'NO_SAMPLE_DURATION', gapTicks: 9000, addedTicks: 0 } });
    expect(a!.bytes).toEqual(f0.bytes);
  });

  it('沒有逐樣本時長、也沒有 tfhd 預設值：用 trex 預設值算終點', () => {
    const init = initSeg({ trexDur: 1500 });
    const f0 = frag({ seq: 1, tfdt: 0, durs: durs(8, 1500), perSampleDur: false });
    const p = new FragmentPatcher();
    const [a] = frags([...p.push(cat(init, f0.bytes)), ...p.finish(12000)]);
    expect(a).toMatchObject({ end: 12000, samples: 8, patch: { status: 'none', gapTicks: 0 } });
  });

  it('時長會超過 32 bit：DURATION_OVERFLOW', () => {
    const init = initSeg({ timescale: 1_000_000 });
    const f0 = frag({ seq: 1, tfdt: 0, durs: durs(10, 33333) });
    const f1 = frag({ seq: 2, tfdt: 333330 + 0x100000000, durs: durs(10, 33333) }); // 停住約 72 分鐘 @ 1 MHz
    const p = new FragmentPatcher();
    const [a] = frags([...p.push(cat(init, f0.bytes, f1.bytes)), ...p.finish()]);
    expect(a!.patch.status).toBe('DURATION_OVERFLOW');
    expect(a!.bytes).toEqual(f0.bytes);
  });

  it('下一個 tfdt 比終點早（重疊）：OVERLAP，不縮短', () => {
    const init = initSeg();
    const f0 = frag({ seq: 1, tfdt: 0, durs: durs(10) });
    const f1 = frag({ seq: 2, tfdt: 10 * D - 500, durs: durs(10) });
    const p = new FragmentPatcher();
    const [a] = frags([...p.push(cat(init, f0.bytes, f1.bytes)), ...p.finish()]);
    expect(a).toMatchObject({ end: 10 * D, patch: { status: 'OVERLAP', gapTicks: -500, addedTicks: 0 } });
    expect(a!.bytes).toEqual(f0.bytes);
  });
});

describe('FragmentPatcher：附帶資訊', () => {
  it('index 從 0 連續；mfhdSeq、tfdt、樣本數照原值', () => {
    const { all, t } = gappyRecording();
    const p = new FragmentPatcher();
    const out = frags([...p.push(all), ...p.finish()]);
    expect(out.map((x) => [x.index, x.mfhdSeq, x.tfdt, x.samples])).toEqual([
      [0, 1, t[0], 30],
      [1, 2, t[1], 60],
      [2, 3, t[2], 45],
    ]);
  });

  it('firstIsKey：first_sample_flags 或逐樣本 flags 都讀得到；非關鍵幀開頭時為 false', () => {
    const init = initSeg();
    const k1 = frag({ seq: 1, tfdt: 0, durs: durs(5), firstSampleFlags: false });
    const k2 = frag({ seq: 2, tfdt: 5 * D, durs: durs(5), firstNonSync: true });
    const k3 = frag({ seq: 3, tfdt: 10 * D, durs: durs(5), firstSampleFlags: false, firstNonSync: true });
    const p = new FragmentPatcher();
    const out = frags([...p.push(cat(init, k1.bytes, k2.bytes, k3.bytes)), ...p.finish()]);
    expect(out.map((x) => x.firstIsKey)).toEqual([true, false, false]);
  });

  it('tfhd 帶 base-data-offset 時標出 absoluteBaseOffset（伺服器插 sidx 會讓位移失效）', () => {
    const init = initSeg();
    const f0 = frag({ seq: 1, tfdt: 0, durs: durs(5), baseDataOffset: true });
    const f1 = frag({ seq: 2, tfdt: 5 * D, durs: durs(5) });
    const p = new FragmentPatcher();
    const out = frags([...p.push(cat(init, f0.bytes, f1.bytes)), ...p.finish()]);
    expect(out.map((x) => x.absoluteBaseOffset)).toEqual([true, false]);
  });
});

describe('FragmentPatcher：壞資料一律丟 Mp4PatchError（錄影中止，不跳過）', () => {
  const code = (fn: () => unknown): string => {
    try {
      fn();
    } catch (e) {
      expect(e).toBeInstanceOf(Mp4PatchError);
      return (e as Mp4PatchError).code;
    }
    return 'no error';
  };
  const init = initSeg();
  const f0 = frag({ seq: 1, tfdt: 0, durs: durs(5) });

  it('停止時還有半個 box：TRUNCATED', () => {
    const p = new FragmentPatcher();
    p.push(cat(init, f0.bytes.subarray(0, f0.bytes.length - 3)));
    expect(code(() => p.finish())).toBe('TRUNCATED');
  });

  it('停止時 moof 後面沒有 mdat：TRUNCATED', () => {
    const p = new FragmentPatcher();
    p.push(cat(init, f0.bytes.subarray(0, f0.moofLen)));
    expect(code(() => p.finish())).toBe('TRUNCATED');
  });

  it('moov 之前就來 moof 或 mdat；或從頭到尾沒有 moov', () => {
    expect(code(() => new FragmentPatcher().push(f0.bytes))).toBe('NO_MOOV');
    expect(code(() => new FragmentPatcher().push(cat(box('ftyp', enc.encode('isom')), box('mdat', u32(1)))))).toBe('MDAT_WITHOUT_MOOF');
    const p = new FragmentPatcher();
    p.push(box('ftyp', enc.encode('isom')));
    expect(code(() => p.finish())).toBe('NO_MOOV');
  });

  it('mdat 前面沒有 moof；連續兩個 moof', () => {
    const p = new FragmentPatcher();
    expect(code(() => p.push(cat(init, f0.bytes, f0.mdat)))).toBe('MDAT_WITHOUT_MOOF');
    const q = new FragmentPatcher();
    const moof = f0.bytes.subarray(0, f0.moofLen);
    expect(code(() => q.push(cat(init, moof, moof)))).toBe('MOOF_WITHOUT_MDAT');
  });

  it('多軌（兩個 trak 或兩個 traf）；traf 的 track_ID 和 init 不同', () => {
    expect(code(() => new FragmentPatcher().push(initSeg({ tracks: 2 })))).toBe('MULTI_TRACK');
    expect(code(() => new FragmentPatcher().push(cat(init, frag({ seq: 1, tfdt: 0, durs: durs(5), trafs: 2 }).bytes)))).toBe('MULTI_TRACK');
    expect(code(() => new FragmentPatcher().push(cat(init, frag({ seq: 1, tfdt: 0, durs: durs(5), trackId: 2 }).bytes)))).toBe('TRACK_MISMATCH');
  });

  it('串流裡的 size 0 box、size 比標頭小、超過上限的 box', () => {
    expect(code(() => new FragmentPatcher().push(cat(u32(0), enc.encode('free'))))).toBe('BAD_BOX');
    expect(code(() => new FragmentPatcher().push(cat(u32(4), enc.encode('free'))))).toBe('BAD_BOX');
    expect(code(() => new FragmentPatcher().push(cat(u32(MAX_BOX_BYTES + 1), enc.encode('mdat'))))).toBe('TOO_LARGE');
  });

  it('trun 的樣本表超出 box：BAD_BOX', () => {
    const bad = f0.bytes.slice(0, f0.moofLen);
    const at = indexOfBytes(bad, enc.encode('trun'));
    new DataView(bad.buffer).setUint32(at + 8, 1000); // sample_count
    expect(code(() => new FragmentPatcher().push(cat(init, bad)))).toBe('BAD_BOX');
  });

  it('finish 之後不能再 push 或 finish', () => {
    const p = new FragmentPatcher();
    p.push(cat(init, f0.bytes));
    p.finish();
    expect(code(() => p.push(u32(1)))).toBe('FINISHED');
    expect(code(() => p.finish())).toBe('FINISHED');
  });
});

describe('FragmentPatcher：核心審查 12-17 的補強', () => {
  const errCode = (fn: () => unknown): string => {
    try {
      fn();
    } catch (e) {
      expect(e).toBeInstanceOf(Mp4PatchError);
      return (e as Mp4PatchError).code;
    }
    return 'no error';
  };
  const okTfhd = full('tfhd', 0, 0x020000, u32(1));
  const okTfdt = full('tfdt', 1, 0, u64(0));
  const okTrun = full('trun', 0, 0x301, u32(1), u32(0), u32(3000, 10));
  const moofWith = (traf: Uint8Array[], mfhd: Uint8Array = full('mfhd', 0, 0, u32(1))) => box('moof', mfhd, box('traf', ...traf));

  it('錯誤會黏住：之後 push、finish 都丟 FAILED；同一次 push 裡已經放出、還沒交給呼叫端的部分清零', () => {
    const { init, f } = gappyRecording();
    const p = new FragmentPatcher();
    const released: FragmentPiece[] = [];
    const spy = p as unknown as { release: (...a: unknown[]) => FragmentPiece };
    const orig = spy.release.bind(p);
    spy.release = (...a: unknown[]) => {
      const r = orig(...a);
      released.push(r);
      return r;
    };
    const input = cat(init, f[0]!.bytes, f[1]!.bytes, f[1]!.mdat); // 最後多一個沒有 moof 的 mdat
    const copy = input.slice();
    expect(errCode(() => p.push(input))).toBe('MDAT_WITHOUT_MOOF');
    expect(released).toHaveLength(1); // F0 在 F1 的 moof 到時已經放出，但沒交出去
    expect(released[0]!.bytes.every((x) => x === 0)).toBe(true);
    expect(input).toEqual(copy); // 呼叫端的切塊不動
    expect(errCode(() => p.push(f[2]!.bytes))).toBe('FAILED');
    expect(errCode(() => p.finish())).toBe('FAILED');
  });

  it('abort()：半個 box、等下一個 moof 的 fragment 都清零，之後丟 FAILED；呼叫端的切塊不動', () => {
    const { init, f } = gappyRecording();
    const p = new FragmentPatcher();
    const input = cat(init, f[0]!.bytes, f[1]!.bytes.subarray(0, 100));
    const copy = input.slice();
    p.push(input);
    const peek = p as unknown as { pending: Uint8Array; held: { parts: Uint8Array[] } | null };
    const pend = peek.pending;
    const held = peek.held!.parts;
    expect(pend.length).toBe(100);
    expect(held.some((x) => x.some((b) => b !== 0))).toBe(true);
    p.abort();
    expect(pend.every((b) => b === 0)).toBe(true);
    expect(held.every((x) => x.every((b) => b === 0))).toBe(true);
    expect(input).toEqual(copy);
    expect(errCode(() => p.push(u32(1)))).toBe('FAILED');
    expect(errCode(() => p.finish())).toBe('FAILED');
  });

  it('trun 沒有任何逐樣本欄位、sample_count 是 2^32−1：不跑迴圈（不卡住），用預設時長算出總長；超過 2^53 丟 TOO_LARGE', () => {
    const moofNoPer = (n: number, defDur: number) => moofWith([full('tfhd', 0, 0x020008, u32(1), u32(defDur)), okTfdt, full('trun', 0, 0x1, u32(n), u32(0))]);
    const p = new FragmentPatcher();
    const t0 = performance.now();
    p.push(cat(initSeg(), moofNoPer(0xffffffff, 3000), box('mdat', noise(64, 1))));
    const [a] = frags(p.finish(0xffffffff * 3000 + 500));
    expect(performance.now() - t0).toBeLessThan(200);
    expect(a).toMatchObject({ samples: 0xffffffff, end: 0xffffffff * 3000, patch: { status: 'NO_SAMPLE_DURATION', gapTicks: 500 } });
    expect(errCode(() => new FragmentPatcher().push(cat(initSeg(), moofNoPer(0xffffffff, 0xffffffff))))).toBe('TOO_LARGE');
  });

  it('box 比欄位短：一律 BAD_BOX（不是 RangeError，也不會靜靜讀到下一個 box）', () => {
    const init = initSeg();
    const cases: Uint8Array[] = [
      moofWith([full('tfhd', 0, 0x020028, u32(1)), okTfdt, okTrun]), // tfhd 宣告了預設時長和旗標，內容卻只有 track_ID（後面緊接 tfdt）
      moofWith([okTfhd, okTfdt, full('trun', 0, 0x5, u32(1))]), // trun 宣告了 data_offset 和 first_sample_flags（在 buffer 結尾）
      moofWith([okTfhd, okTfdt, full('trun', 0, 0x301, u32(2), u32(0), u32(3000, 10))]), // 樣本表少一列
      moofWith([okTfhd, full('tfdt', 1, 0, u32(0)), okTrun]), // tfdt v1 只有 4 bytes
      moofWith([okTfhd, okTfdt, okTrun], full('mfhd', 0, 0)), // mfhd 沒有 sequence_number
      moofWith([box('tfhd'), okTfdt, okTrun]), // 連 version／flags 都沒有
    ];
    for (const m of cases) expect(errCode(() => new FragmentPatcher().push(cat(init, m)))).toBe('BAD_BOX');
    const shortTkhd = cat(box('ftyp', enc.encode('isom')), box('moov', box('trak', full('tkhd', 0, 3, u32(0)))));
    expect(errCode(() => new FragmentPatcher().push(shortTkhd))).toBe('BAD_BOX');
  });

  it('finish 的停止時間比最後一個樣本的名目終點早：OVERLAP（停止時離最後一幀很近，正常），不縮短、位元組不動', () => {
    const { all, f, t } = gappyRecording();
    const p = new FragmentPatcher();
    p.push(all);
    const [last] = frags(p.finish(t[2]! + 45 * D - 1000));
    expect(last).toMatchObject({ end: t[2]! + 45 * D, patch: { status: 'OVERLAP', gapTicks: -1000, addedTicks: 0 } });
    expect(last!.bytes).toEqual(f[2]!.bytes);
  });

  it('heldLastSampleStart／lastSampleStart：最後一個樣本的起點（補洞前），給停止時間的上限保護用', () => {
    const { all, t } = gappyRecording();
    const p = new FragmentPatcher();
    expect(p.heldLastSampleStart).toBeNull();
    const out = frags(p.push(all));
    expect(out.map((x) => x.lastSampleStart)).toEqual([29 * D, t[1]! + 59 * D]);
    expect(p.heldLastSampleStart).toBe(t[2]! + 44 * D);
    const [last] = frags(p.finish(t[2]! + 50 * D));
    expect(last!.lastSampleStart).toBe(t[2]! + 44 * D);
    expect(p.heldLastSampleStart).toBeNull();
  });
});
