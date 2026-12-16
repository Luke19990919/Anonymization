/**
 * 錄影（r9 草案，flag 關）：MediaRecorder（video/mp4，fragmented MP4）輸出，在上傳之前原地修補。
 *
 * - 縫合：`rec.start(timeslice)` 送來的切塊和 box 邊界對不齊。這裡把切塊縫成完整的頂層 box，再切成
 *   init（第一個 moof 之前的全部，含 ftyp／moov）和 fragment（前綴 box ＋ moof ＋ mdat）。一個 fragment 就是一個上傳單位。
 * - 補洞：停住（stale）期間沒有新影格，下一個 fragment 的 tfdt 會往後跳，MSE 播放會卡在洞上。
 *   所以把 fragment i 最後一個樣本的時長延長到 fragment i+1 的 tfdt；最後一個 fragment 延長到停止時間（finish）。
 * - 只改 trun 裡的一個 32-bit 欄位：大小不變，mdat（像素）一個位元組都不動，data_offset 照樣有效，也不重新編碼、不重送影格。
 * - 順序：fragment i 要等到 fragment i+1 的 moof 到了才知道終點，所以上傳會晚一個 fragment。
 *
 * 只支援單一視訊軌（遮罩後的串流沒有音軌）。
 *
 * 呼叫端的規則（核心審查 12-17）：
 * - push／finish 丟出的**任何例外**都表示錄影中止：不能跳過任何 fragment（commit 要求序號連續）。
 *   例外一律是 Mp4PatchError，而且會黏住：之後 push／finish 都丟 FAILED，內部緩衝已清零（ADR-016：故障時沒上傳的 fragment 直接丟掉）。
 *   其他原因要中止時（隱私故障、使用者停止前的錯誤）呼叫 abort()。
 * - patcher 只清自己的緩衝；呼叫端自己持有的位元組也要清零（核心 12-17）：從 Blob 取出的 ArrayBuffer push 完之後、
 *   已經交出的 fragment 上傳成功之後、中止時手上還沒上傳的 pieces。
 * - 補不了的情況不丟錯，只在 patch.status 標出：
 *   - NO_SAMPLE_DURATION：照樣上傳，把 [end, 下一個 tfdt) 當停住區間寫進 metadata（ADR-016 §5.2 的基本做法）。
 *   - DURATION_OVERFLOW：中止錄影（Chrome 158 的 timescale 是 30000，要停住 39.8 小時才會溢位；碰到代表格式變了）。
 *   - OVERLAP：不縮短。finish 時出現是正常的（停止時間離最後一幀比那一幀的名目時長還近），不算異常；
 *     串流中段出現（下一個 tfdt 往回走）只記進 metadata，不中止（MSE 會覆蓋重疊，不影響隱私）。
 *
 * 停止時間換算成媒體時間（接線那一輪做，這裡先寫下來）：
 * - 媒體時間 0 對應錄影收到的第一張影格，不是 rec.start()：recorder 共用 canvas 的 track，停住時 canvas 不出影格。
 * - T0 = rec.start() **之後** pipeline 第一次把放行影格畫上 canvas 的 performance.now()（start 之前記的放行時間不能用，結尾會被算長）。
 * - T_stop = 呼叫 recorder.stop() 的那一刻（在 wipe() 之前）。endTicks = firstTfdt + round((T_stop − T0) × timescale)。
 * - 上限保護：補上去的長度不能超過 round((T_stop − T_lastDraw) × timescale) 再加一幀（T_lastDraw = 最後一次畫放行影格）。
 *   超過時（encoder 掉了第一幀、T0 取錯）改用以最後一幀為錨的 heldLastSampleStart + round((T_stop − T_lastDraw) × timescale)，
 *   並在 metadata 記一筆；這樣 3 小時下來也不會累積誤差。
 * - 結束順序：recorder.stop → 等最後一次 dataavailable → wipe() → finish(endTicks) → 上傳最後一個 fragment → final。
 *   finish 只動記憶體裡已經編碼好的資料，不會錄進全遮色的影格；wipe 不等上傳。
 */

export type PatchStatus = 'none' | 'patched' | 'NO_SAMPLE_DURATION' | 'DURATION_OVERFLOW' | 'OVERLAP';

export interface InitPiece {
  kind: 'init';
  bytes: Uint8Array;
  /** mdhd 的 timescale：tfdt 和樣本時長的單位 */
  timescale: number;
  trackId: number;
}

export interface FragmentPiece {
  kind: 'fragment';
  /** 上傳序號，從 0 起連續（commit 要求不跳號） */
  index: number;
  /** mfhd 的 sequence_number（編碼器自己的序號，只供診斷） */
  mfhdSeq: number;
  bytes: Uint8Array;
  /** 這個 fragment 的起點（媒體時間，timescale 單位） */
  tfdt: number;
  /** 終點 = tfdt + 所有樣本時長（補洞之後的值） */
  end: number;
  /** 最後一個樣本的起點（= 原本的終點 − 原本最後一個樣本時長），停止時間的上限保護用 */
  lastSampleStart: number;
  samples: number;
  /** 第一個樣本是不是同步樣本（關鍵幀）：MSE 從任一 fragment 開始播都需要 */
  firstIsKey: boolean;
  /** tfhd 帶 base-data-offset（絕對檔案位移）：伺服器在前面插 sidx 組下載檔時位移會錯，要知道 */
  absoluteBaseOffset: boolean;
  /** gapTicks = 目標終點 − 原本終點（沒有目標時為 0）；addedTicks = 實際加到最後一個樣本的時長 */
  patch: { status: PatchStatus; gapTicks: number; addedTicks: number };
}

/** 最後一個 mdat 之後的頂層 box（例如 mfra）。裡面可能有絕對位移，呼叫端決定要不要丟掉 */
export interface TailPiece {
  kind: 'tail';
  bytes: Uint8Array;
  types: string[];
}

export type Mp4Piece = InitPiece | FragmentPiece | TailPiece;

export type Mp4PatchErrorCode =
  | 'BAD_BOX'
  | 'TOO_LARGE'
  | 'NO_MOOV'
  | 'NO_TIMESCALE'
  | 'MULTI_TRACK'
  | 'TRACK_MISMATCH'
  | 'MDAT_WITHOUT_MOOF'
  | 'MOOF_WITHOUT_MDAT'
  | 'NO_TFDT'
  | 'NO_TRUN'
  | 'TRUNCATED'
  | 'FINISHED'
  | 'FAILED';

export class Mp4PatchError extends Error {
  constructor(
    readonly code: Mp4PatchErrorCode,
    message?: string,
  ) {
    super(message ? `${code}: ${message}` : code);
    this.name = 'Mp4PatchError';
  }
}

/** 單一頂層 box 的上限（防止壞掉的 size 讓緩衝無限長）；2 秒的畫面 fragment 通常只有幾 MB */
export const MAX_BOX_BYTES = 256 * 1024 * 1024;
const U32_MAX = 0xffffffff;

const TF_BASE_DATA_OFFSET = 0x000001;
const TF_SAMPLE_DESCRIPTION_INDEX = 0x000002;
const TF_DEFAULT_SAMPLE_DURATION = 0x000008;
const TF_DEFAULT_SAMPLE_SIZE = 0x000010;
const TF_DEFAULT_SAMPLE_FLAGS = 0x000020;
const TR_DATA_OFFSET = 0x000001;
const TR_FIRST_SAMPLE_FLAGS = 0x000004;
const TR_SAMPLE_DURATION = 0x000100;
const TR_SAMPLE_SIZE = 0x000200;
const TR_SAMPLE_FLAGS = 0x000400;
const TR_SAMPLE_CTO = 0x000800;
/** sample_flags 的 sample_is_non_sync_sample 位元 */
const SAMPLE_NON_SYNC = 0x00010000;

interface Box {
  type: string;
  /** box 起點（含標頭） */
  start: number;
  /** 內容起點 */
  body: number;
  end: number;
}

interface TrackDefaults {
  timescale: number;
  trackId: number;
  defaultDuration: number;
  defaultFlags: number;
}

interface MoofInfo {
  mfhdSeq: number;
  tfdt: number;
  samples: number;
  sumDuration: number;
  /** 最後一個樣本時長欄位在 moof 內的位移；沒有逐樣本時長時為 null */
  lastDurationPos: number | null;
  lastDuration: number;
  firstIsKey: boolean;
  absoluteBaseOffset: boolean;
}

const fourcc = (b: Uint8Array, o: number): string => String.fromCharCode(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!);
const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** 讀 box 內容之前先確認 [at, at+len) 不超出 box（超出 buffer 會丟 RangeError；只超出 box 會靜靜讀到下一個 box） */
function need(x: Box, at: number, len: number): void {
  if (at + len > x.end) throw new Mp4PatchError('BAD_BOX', `${x.type} too short`);
}

function u64(dv: DataView, o: number): number {
  const hi = dv.getUint32(o);
  if (hi > 0x1fffff) throw new Mp4PatchError('TOO_LARGE', '64-bit value above 2^53');
  return hi * 2 ** 32 + dv.getUint32(o + 4);
}

/** 讀 [start, end) 裡的子 box；size 0 表示延伸到 end（只在已知範圍內合法） */
function children(b: Uint8Array, start: number, end: number): Box[] {
  const dv = view(b);
  const out: Box[] = [];
  let o = start;
  while (o < end) {
    if (o + 8 > end) throw new Mp4PatchError('BAD_BOX', 'truncated header');
    let size = dv.getUint32(o);
    let h = 8;
    if (size === 1) {
      if (o + 16 > end) throw new Mp4PatchError('BAD_BOX', 'truncated largesize');
      size = u64(dv, o + 8);
      h = 16;
    } else if (size === 0) size = end - o;
    if (size < h || o + size > end) throw new Mp4PatchError('BAD_BOX', `bad size for ${fourcc(b, o + 4)}`);
    out.push({ type: fourcc(b, o + 4), start: o, body: o + h, end: o + size });
    o += size;
  }
  return out;
}

/** full box 的 version 和 flags（先確認有 4 bytes） */
function versionFlags(b: Uint8Array, x: Box): { v: number; f: number } {
  need(x, x.body, 4);
  return { v: b[x.body]!, f: view(b).getUint32(x.body) & 0xffffff };
}

function parseMoov(b: Uint8Array): TrackDefaults {
  const dv = view(b);
  const top = children(b, 0, b.length);
  const moov = top.find((x) => x.type === 'moov');
  if (!moov) throw new Mp4PatchError('NO_MOOV');
  const kids = children(b, moov.body, moov.end);
  const traks = kids.filter((x) => x.type === 'trak');
  if (traks.length !== 1) throw new Mp4PatchError('MULTI_TRACK', `${traks.length} tracks`);
  const trak = children(b, traks[0]!.body, traks[0]!.end);
  const tkhd = trak.find((x) => x.type === 'tkhd');
  if (!tkhd) throw new Mp4PatchError('BAD_BOX', 'no tkhd');
  const tkId = tkhd.body + (versionFlags(b, tkhd).v === 1 ? 20 : 12);
  need(tkhd, tkId, 4);
  const trackId = dv.getUint32(tkId);
  const mdia = trak.find((x) => x.type === 'mdia');
  const mdhd = mdia ? children(b, mdia.body, mdia.end).find((x) => x.type === 'mdhd') : undefined;
  if (!mdhd) throw new Mp4PatchError('NO_TIMESCALE');
  const tsAt = mdhd.body + (versionFlags(b, mdhd).v === 1 ? 20 : 12);
  need(mdhd, tsAt, 4);
  const timescale = dv.getUint32(tsAt);
  if (!timescale) throw new Mp4PatchError('NO_TIMESCALE');
  let defaultDuration = 0;
  let defaultFlags = 0;
  const mvex = kids.find((x) => x.type === 'mvex');
  for (const t of mvex ? children(b, mvex.body, mvex.end) : []) {
    if (t.type !== 'trex') continue;
    need(t, t.body, 24);
    if (dv.getUint32(t.body + 4) !== trackId) continue;
    defaultDuration = dv.getUint32(t.body + 12);
    defaultFlags = dv.getUint32(t.body + 20);
  }
  return { timescale, trackId, defaultDuration, defaultFlags };
}

/** 解析一個完整的 moof box（b 從 moof 標頭開始） */
export function parseMoof(b: Uint8Array, d: TrackDefaults): MoofInfo {
  const dv = view(b);
  const [moof] = children(b, 0, b.length);
  if (!moof || moof.type !== 'moof') throw new Mp4PatchError('BAD_BOX', 'not a moof');
  const kids = children(b, moof.body, moof.end);
  const mfhd = kids.find((x) => x.type === 'mfhd');
  if (mfhd) need(mfhd, mfhd.body, 8);
  const trafs = kids.filter((x) => x.type === 'traf');
  if (trafs.length !== 1) throw new Mp4PatchError('MULTI_TRACK', `${trafs.length} traf`);
  const traf = children(b, trafs[0]!.body, trafs[0]!.end);
  const tfhd = traf.find((x) => x.type === 'tfhd');
  if (!tfhd) throw new Mp4PatchError('BAD_BOX', 'no tfhd');
  const tf = versionFlags(b, tfhd).f;
  const tfhdLen =
    8 +
    (tf & TF_BASE_DATA_OFFSET ? 8 : 0) +
    (tf & TF_SAMPLE_DESCRIPTION_INDEX ? 4 : 0) +
    (tf & TF_DEFAULT_SAMPLE_DURATION ? 4 : 0) +
    (tf & TF_DEFAULT_SAMPLE_SIZE ? 4 : 0) +
    (tf & TF_DEFAULT_SAMPLE_FLAGS ? 4 : 0);
  need(tfhd, tfhd.body, tfhdLen);
  if (dv.getUint32(tfhd.body + 4) !== d.trackId) throw new Mp4PatchError('TRACK_MISMATCH');
  let o = tfhd.body + 8;
  const absoluteBaseOffset = (tf & TF_BASE_DATA_OFFSET) !== 0;
  if (tf & TF_BASE_DATA_OFFSET) o += 8;
  if (tf & TF_SAMPLE_DESCRIPTION_INDEX) o += 4;
  let defDur = d.defaultDuration;
  let defFlags = d.defaultFlags;
  if (tf & TF_DEFAULT_SAMPLE_DURATION) (defDur = dv.getUint32(o)), (o += 4);
  if (tf & TF_DEFAULT_SAMPLE_SIZE) o += 4;
  if (tf & TF_DEFAULT_SAMPLE_FLAGS) defFlags = dv.getUint32(o);
  const tfdtBox = traf.find((x) => x.type === 'tfdt');
  if (!tfdtBox) throw new Mp4PatchError('NO_TFDT');
  const tfdtV1 = versionFlags(b, tfdtBox).v === 1;
  need(tfdtBox, tfdtBox.body + 4, tfdtV1 ? 8 : 4);
  const tfdt = tfdtV1 ? u64(dv, tfdtBox.body + 4) : dv.getUint32(tfdtBox.body + 4);
  const truns = traf.filter((x) => x.type === 'trun');
  if (truns.length === 0) throw new Mp4PatchError('NO_TRUN');
  let samples = 0;
  let sumDuration = 0;
  let lastDurationPos: number | null = null;
  let lastDuration = 0;
  let firstFlags: number | null = null;
  for (const t of truns) {
    const f = versionFlags(b, t).f;
    const headLen = 8 + (f & TR_DATA_OFFSET ? 4 : 0) + (f & TR_FIRST_SAMPLE_FLAGS ? 4 : 0);
    need(t, t.body, headLen);
    const n = dv.getUint32(t.body + 4);
    let p = t.body + 8;
    if (f & TR_DATA_OFFSET) p += 4;
    let first: number | null = null;
    if (f & TR_FIRST_SAMPLE_FLAGS) (first = dv.getUint32(p)), (p += 4);
    if (n === 0) continue; // 空的 trun：最後一個樣本還在前一個 trun
    const per = [TR_SAMPLE_DURATION, TR_SAMPLE_SIZE, TR_SAMPLE_FLAGS, TR_SAMPLE_CTO].filter((x) => f & x).length * 4;
    if (per === 0) {
      // 沒有任何逐樣本欄位：樣本數不受 box 大小限制（壞值可到 2^32），不跑迴圈，直接用預設時長算（核心 12-17）
      if (samples === 0) firstFlags = first ?? defFlags;
      samples += n;
      sumDuration += n * defDur;
      lastDurationPos = null;
      lastDuration = defDur;
      continue;
    }
    // 有逐樣本欄位時，樣本表一定在 box 內，所以 n 受 box 大小限制
    need(t, p, n * per);
    for (let i = 0; i < n; i++) {
      let dur = defDur;
      let durPos: number | null = null;
      let fl: number | null = null;
      if (f & TR_SAMPLE_DURATION) (durPos = p), (dur = dv.getUint32(p)), (p += 4);
      if (f & TR_SAMPLE_SIZE) p += 4;
      if (f & TR_SAMPLE_FLAGS) (fl = dv.getUint32(p)), (p += 4);
      if (f & TR_SAMPLE_CTO) p += 4;
      if (samples === 0) firstFlags = i === 0 && first !== null ? first : (fl ?? defFlags);
      samples++;
      sumDuration += dur;
      lastDurationPos = durPos;
      lastDuration = dur;
    }
  }
  if (!Number.isSafeInteger(tfdt + sumDuration)) throw new Mp4PatchError('TOO_LARGE', 'fragment end above 2^53');
  return {
    mfhdSeq: mfhd ? dv.getUint32(mfhd.body + 4) : -1,
    tfdt,
    samples,
    sumDuration,
    lastDurationPos,
    lastDuration,
    firstIsKey: samples > 0 && ((firstFlags ?? 0) & SAMPLE_NON_SYNC) === 0,
    absoluteBaseOffset,
  };
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) out.set(p, o), (o += p.length);
  return out;
}

interface HeldFragment {
  parts: Uint8Array[];
  /** moof 在 fragment 裡的起點（前面是前綴 box） */
  moofAt: number;
  info: MoofInfo;
}

/** 秒 → 媒體時間（timescale 單位） */
export const secondsToTicks = (seconds: number, timescale: number): number => Math.round(seconds * timescale);

export class FragmentPatcher {
  private pending: Uint8Array = new Uint8Array(0);
  private initParts: Uint8Array[] = [];
  private track: TrackDefaults | null = null;
  /** 目前 fragment 已收到的 box（前綴、moof、moof 和 mdat 之間的 box） */
  private cur: Uint8Array[] = [];
  private curMoof: { at: number; info: MoofInfo } | null = null;
  private held: HeldFragment | null = null;
  private index = 0;
  private finished = false;
  private failed = false;

  /** init 的 timescale；moov 還沒到時為 null */
  get timescale(): number | null {
    return this.track?.timescale ?? null;
  }

  /** 還沒放出的最後一個 fragment，其最後一個樣本的起點（停止時間的上限保護用）；沒有時為 null */
  get heldLastSampleStart(): number | null {
    const i = this.held?.info;
    return i ? i.tfdt + i.sumDuration - i.lastDuration : null;
  }

  /** 收一個切塊；回傳現在可以上傳的部分（init 一完整就回傳；fragment i 在 i+1 的 moof 到達時回傳）。不修改傳入的切塊。 */
  push(chunk: Uint8Array): Mp4Piece[] {
    this.ready();
    const out: Mp4Piece[] = [];
    try {
      if (chunk.length === 0) return out;
      const p = new Uint8Array(this.pending.length + chunk.length);
      p.set(this.pending, 0);
      p.set(chunk, this.pending.length);
      this.pending.fill(0);
      this.pending = p;
      let o = 0;
      const dv = view(p);
      while (p.length - o >= 8) {
        let size = dv.getUint32(o);
        let h = 8;
        if (size === 1) {
          if (p.length - o < 16) break;
          size = u64(dv, o + 8);
          h = 16;
        } else if (size === 0) throw new Mp4PatchError('BAD_BOX', 'open-ended box in a stream');
        if (size < h) throw new Mp4PatchError('BAD_BOX', 'size smaller than header');
        if (size > MAX_BOX_BYTES) throw new Mp4PatchError('TOO_LARGE', `${fourcc(p, o + 4)} ${size} bytes`);
        if (p.length - o < size) break;
        this.onBox(fourcc(p, o + 4), p.slice(o, o + size), out);
        o += size;
      }
      this.pending = p.slice(o);
      p.fill(0);
      return out;
    } catch (e) {
      throw this.fail(e, out);
    }
  }

  /**
   * 錄影停止（最後一次 dataavailable 之後）：送出最後一個 fragment。
   * endTicks 有給時，最後一個樣本延長到那個媒體時間（停止時間）；沒給就不補。
   */
  finish(endTicks?: number): Mp4Piece[] {
    this.ready();
    this.finished = true;
    const out: Mp4Piece[] = [];
    try {
      if (this.pending.length > 0) throw new Mp4PatchError('TRUNCATED', `${this.pending.length} bytes of a partial box`);
      if (!this.track) throw new Mp4PatchError('NO_MOOV');
      if (this.curMoof) throw new Mp4PatchError('TRUNCATED', 'moof without mdat at end');
      if (this.held) out.push(this.release(this.held, endTicks)), (this.held = null);
      if (this.cur.length) {
        const bytes = concat(this.cur);
        this.wipeParts(this.cur);
        this.cur = [];
        out.push({ kind: 'tail', bytes, types: children(bytes, 0, bytes.length).map((x) => x.type) });
      }
      return out;
    } catch (e) {
      throw this.fail(e, out);
    }
  }

  /** 中止：清零所有還沒交出去的位元組（ADR-016：故障時沒上傳的 fragment 直接丟掉），之後 push／finish 都丟 FAILED */
  abort(): void {
    this.failed = true;
    this.pending.fill(0);
    this.pending = new Uint8Array(0);
    this.wipeParts(this.initParts);
    this.wipeParts(this.cur);
    if (this.held) this.wipeParts(this.held.parts);
    this.initParts = [];
    this.cur = [];
    this.curMoof = null;
    this.held = null;
  }

  private ready(): void {
    if (this.failed) throw new Mp4PatchError('FAILED');
    if (this.finished) throw new Mp4PatchError('FINISHED');
  }

  /** 例外會黏住：清零（含這次呼叫裡已經放出、但還沒交給呼叫端的部分），非 Mp4PatchError 一律轉成 BAD_BOX */
  private fail(e: unknown, notDelivered: Mp4Piece[]): Mp4PatchError {
    for (const x of notDelivered) x.bytes.fill(0);
    this.abort();
    return e instanceof Mp4PatchError ? e : new Mp4PatchError('BAD_BOX', e instanceof Error ? e.name : 'unexpected');
  }

  private wipeParts(parts: readonly Uint8Array[]): void {
    for (const x of parts) x.fill(0);
  }

  private onBox(type: string, box: Uint8Array, out: Mp4Piece[]): void {
    if (!this.track) {
      if (type === 'moof') throw new Mp4PatchError('NO_MOOV', 'moof before moov');
      if (type === 'mdat') throw new Mp4PatchError('MDAT_WITHOUT_MOOF');
      this.initParts.push(box);
      if (type === 'moov') {
        const bytes = concat(this.initParts);
        this.track = parseMoov(bytes);
        out.push({ kind: 'init', bytes, timescale: this.track.timescale, trackId: this.track.trackId });
        this.wipeParts(this.initParts);
        this.initParts = [];
      }
      return;
    }
    if (type === 'moof') {
      if (this.curMoof) throw new Mp4PatchError('MOOF_WITHOUT_MDAT');
      this.cur.push(box);
      const info = parseMoof(box, this.track);
      if (this.held) out.push(this.release(this.held, info.tfdt)), (this.held = null);
      this.curMoof = { at: this.cur.reduce((a, x) => a + x.length, 0) - box.length, info };
      return;
    }
    if (type === 'mdat') {
      this.cur.push(box);
      if (!this.curMoof) throw new Mp4PatchError('MDAT_WITHOUT_MOOF');
      this.held = { parts: this.cur, moofAt: this.curMoof.at, info: this.curMoof.info };
      this.cur = [];
      this.curMoof = null;
      return;
    }
    this.cur.push(box);
    if (type === 'moov') throw new Mp4PatchError('BAD_BOX', 'second moov');
    // styp／sidx／prft／emsg／free 等：依原順序留在 fragment 裡（data_offset 以 moof 為基準，不受前綴影響）
  }

  private release(h: HeldFragment, target: number | undefined): FragmentPiece {
    const bytes = concat(h.parts);
    this.wipeParts(h.parts);
    const i = h.info;
    const end0 = i.tfdt + i.sumDuration;
    const gapTicks = target === undefined ? 0 : target - end0;
    let status: PatchStatus = 'none';
    let addedTicks = 0;
    if (gapTicks < 0) status = 'OVERLAP';
    else if (gapTicks > 0) {
      if (i.lastDurationPos === null) status = 'NO_SAMPLE_DURATION';
      else if (i.lastDuration + gapTicks > U32_MAX) status = 'DURATION_OVERFLOW';
      else {
        view(bytes).setUint32(h.moofAt + i.lastDurationPos, i.lastDuration + gapTicks);
        status = 'patched';
        addedTicks = gapTicks;
      }
    }
    return {
      kind: 'fragment',
      index: this.index++,
      mfhdSeq: i.mfhdSeq,
      bytes,
      tfdt: i.tfdt,
      end: end0 + addedTicks,
      lastSampleStart: end0 - i.lastDuration,
      samples: i.samples,
      firstIsKey: i.firstIsKey,
      absoluteBaseOffset: i.absoluteBaseOffset,
      patch: { status, gapTicks, addedTicks },
    };
  }
}
