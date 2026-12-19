/**
 * PP-OCRv5 mobile（det＋rec）經 onnxruntime-web WebGPU 執行（ADR-013）。
 * 規格：docs/architecture/ppocr-v5-web-reference.md。只在 analysis worker 內使用；影像不離開本機。
 *
 * - det：分析影格不縮放，只補成 32 的倍數（補白），BGR、ImageNet mean/std。形狀在一次分享中固定。
 * - det 後處理：prob > 0.3 → 4 鄰接連通元件 → 捨棄 < 4 px 或平均機率 < 0.6 → 外接框向外擴 unclip 1.5。
 * - rec：每框縮成高 48，寬度補到固定分桶，批次一律補到 16 → WebGPU 只會遇到 |BUCKETS| 種形狀（S2 全部暖機）。
 *   det 常把整行（含好幾個詞）連成一框：超過最大分桶的框在字間空白切段（沒有空白就重疊切），
 *   絕不水平壓縮（壓縮後的字辨識不出來 → 個資漏判）。
 * - CTC 貪婪解碼；rec.onnx 在建置時已在輸出接上 ArgMax／ReduceMax（scripts/fuse-argmax.mjs），
 *   只讀回 [N, T] 的 idx 與 max，不讀回 [N, T, 18385]。信心 = 輸出字元 max 機率平均。
 * - chars：CTC 只有粗略的時間步位置，估不準 → 不填（planMasks 對帶 span 的候選退回遮整框；多遮不漏遮）。
 */
import * as ort from 'onnxruntime-web/jspi';
// W7／ADR-002 §2：wasm 一律同源自架。明確指定路徑，不依賴打包工具或函式庫的預設值（預設值可能改成 CDN）
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm?url';
import { InitError, type InitStage } from './init-diag';

export const DET_MEAN = [0.485, 0.456, 0.406] as const;
export const DET_STD = [0.229, 0.224, 0.225] as const;
export const DET_THRESH = 0.3;
export const DET_BOX_THRESH = 0.6;
export const DET_MIN_PIXELS = 4;
export const DET_UNCLIP = 1.5;
export const REC_H = 48;
export const REC_BATCH = 16;
/** 批次大小也固定成少數幾種：剩 ≤ 4 個框時用 4，避免 16 格只填 1–2 格的浪費（每種都在 S2 暖機） */
export const REC_BATCH_SIZES = [4, REC_BATCH] as const;
export const batchSizeFor = (n: number) => REC_BATCH_SIZES.find((b) => b >= n) ?? REC_BATCH;
/** rec 寬度分桶（WebGPU 每種形狀只編譯一次，S2 全部暖機）。超過最大分桶的框在字間空白切段，不壓縮。 */
export const REC_BUCKETS = [96, 160, 256, 384, 512, 640] as const;
export const REC_MAX_W = REC_BUCKETS[REC_BUCKETS.length - 1]!;
/** rec 最小寬度（px） */
export const REC_MIN_W = 8;
/** splitLongBox：字間空白的最小寬度 = max(SPLIT_MIN_GAP_PX, round(SPLIT_MIN_GAP_RATIO · 框高)) */
export const SPLIT_MIN_GAP_RATIO = 0.25;
export const SPLIT_MIN_GAP_PX = 2;
/** blankColumnFn：字間空白的背景亮度差上限（字形之間的切點用 rec-cache.ts 的 INK_DELTA，較嚴） */
export const BLANK_SPACE_DELTA = 40;
// 以上常數會改變 explain 的輸入（框、文字、接縫），全部列在 preprocess.ts 的 PREPROCESS_PARAMS，改了 PREPROCESS_FINGERPRINT 會變
export const DICT_LENGTH = 18383;

/** 量測建置用的分段計時（正式建置不讀） */
export const timing = { detPre: 0, detRun: 0, detPost: 0, recPre: 0, recModel: 0, recRun: 0, recDecode: 0, recBatches: 0, recSkipped: 0 };
const now = () => performance.now();

export type DetBox = { x0: number; y0: number; x1: number; y1: number };
export type RecResult = {
  text: string;
  confidence: number;
  /**
   * CTC 的軟證據（幾何放行 G2b，PM 12-16）：max_t (1 − p_blank(t))，也就是任一時間步「不是 blank」的機率總和的最大值。
   * 發布的 rec 模型是 argmax 融合版（只讀回 argmax 類別與它的機率），拿不到單一非 blank 類別的機率，所以用這個上界（偏保守：只會更少放行）。
   * 任一時間步 argmax 不是 blank 時為 1。
   */
  nonBlankP?: number;
  /** 量測建置限定（☆ 信心漂移調查，PM 12-17）：算出這個結果的批次 [批寬 bw, 批次大小 nb, 本次 runRec 的批次序號]。正式建置不填。 */
  rb?: [number, number, number];
  /** 量測建置限定（VITE_PERF_REC_SWEEP=1）：同一份裁切依 REC_BUCKETS 各補到該寬度單獨跑一次的信心；比自己寬度窄的分桶為 -1。 */
  sweep?: number[];
  /** 量測建置限定：RecCache 命中（這一幀沒有重新辨識，沿用的是 fr 那一幀算出的結果）。 */
  hit?: boolean;
  /** 量測建置限定：RecCache 的鍵（墨水緊框的背景亮度、尺寸、位元組雜湊），用來分辨「輸入像素不同」和「補白不同」。 */
  ck?: string;
  /** 量測建置限定：第一次辨識出這個結果的幀序號（worker 的 framesAnalyzed）。 */
  fr?: number;
};

export const pad32 = (n: number) => Math.ceil(n / 32) * 32;

/** det 輸入張量：RGBA [W×H] → float32 [1,3,H32,W32]，BGR，補白（1.0）。 */
export function detInput(rgba: Uint8Array | Uint8ClampedArray, W: number, H: number): { data: Float32Array; W32: number; H32: number } {
  const W32 = pad32(W);
  const H32 = pad32(H);
  const plane = W32 * H32;
  const data = new Float32Array(3 * plane);
  // 通道 k：0 = B、1 = G、2 = R，mean/std 依序套用（Paddle 原本就是這樣）
  for (let k = 0; k < 3; k++) {
    const m = DET_MEAN[k]!;
    const s = DET_STD[k]!;
    const white = (1 - m) / s;
    const src = 2 - k; // RGBA 中的 B=2、G=1、R=0
    const base = k * plane;
    for (let y = 0; y < H32; y++) {
      const row = base + y * W32;
      if (y >= H) {
        data.fill(white, row, row + W32);
        continue;
      }
      let p = y * W * 4 + src;
      for (let x = 0; x < W; x++, p += 4) data[row + x] = (rgba[p]! / 255 - m) / s;
      if (W32 > W) data.fill(white, row + W, row + W32);
    }
  }
  return { data, W32, H32 };
}

/** det 後處理（DBPostProcess 的軸對齊簡化版）。prob 的 stride = W32，只看左上 W×H。 */
export function detBoxes(prob: ArrayLike<number>, W32: number, W: number, H: number): DetBox[] {
  const seen = new Uint8Array(W * H);
  const boxes: DetBox[] = [];
  const stack: number[] = [];
  const at = (x: number, y: number) => prob[y * W32 + x]!;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (seen[i] || at(x, y) <= DET_THRESH) continue;
      let x0 = x;
      let y0 = y;
      let x1 = x;
      let y1 = y;
      let n = 0;
      let sum = 0;
      seen[i] = 1;
      stack.push(i);
      while (stack.length) {
        const q = stack.pop()!;
        const qx = q % W;
        const qy = (q - qx) / W;
        n++;
        sum += at(qx, qy);
        if (qx < x0) x0 = qx;
        if (qx > x1) x1 = qx;
        if (qy < y0) y0 = qy;
        if (qy > y1) y1 = qy;
        if (qx > 0 && !seen[q - 1] && at(qx - 1, qy) > DET_THRESH) (seen[q - 1] = 1), stack.push(q - 1);
        if (qx < W - 1 && !seen[q + 1] && at(qx + 1, qy) > DET_THRESH) (seen[q + 1] = 1), stack.push(q + 1);
        if (qy > 0 && !seen[q - W] && at(qx, qy - 1) > DET_THRESH) (seen[q - W] = 1), stack.push(q - W);
        if (qy < H - 1 && !seen[q + W] && at(qx, qy + 1) > DET_THRESH) (seen[q + W] = 1), stack.push(q + W);
      }
      if (n < DET_MIN_PIXELS || sum / n < DET_BOX_THRESH) continue;
      const bw = x1 - x0 + 1;
      const bh = y1 - y0 + 1;
      const off = (bw * bh * DET_UNCLIP) / (2 * (bw + bh));
      boxes.push({
        x0: Math.max(0, Math.floor(x0 - off)),
        y0: Math.max(0, Math.floor(y0 - off)),
        x1: Math.min(W, Math.ceil(x1 + 1 + off)),
        y1: Math.min(H, Math.ceil(y1 + 1 + off)),
      });
    }
  }
  return boxes;
}

/** rec 寬度：max(8, ceil(48·w/h))。呼叫前必須先 splitLongBox，所以不會超過 REC_MAX_W。 */
export function recWidth(b: DetBox): number {
  const w = Math.max(REC_MIN_W, Math.ceil((REC_H * (b.x1 - b.x0)) / Math.max(1, b.y1 - b.y0)));
  return Math.min(w, REC_MAX_W);
}

/** 切段結果：段落彼此相連、不重疊；joins[i] 是第 i 段與第 i+1 段之間的接縫（字間空白 → 'space'，字形之間的 1 px 空白欄 → 'none'）。 */
export type Split = { segs: DetBox[]; joins: ('space' | 'none')[] };

/**
 * 把縮放後寬度 > REC_MAX_W 的框切成數段，只為了讓 rec 不必水平壓縮。**切段只影響 rec**：
 * 辨識後同一個 det 框的所有段會合併回一個 TextBox 再 classify（segments.ts），否則像
 * 「+886 943 | 421 949」這種被字間空白切開的號碼會各自認不出來（QA 捲動外露的根因）。
 * 切點優先順序：字間空白（寬 ≥ max(2, 0.25·h) 的背景欄，切在中央）→ 任一條背景欄（strictBlank，字形之間）。
 * 兩者都找不到就回傳 null，由呼叫端整框遮蔽（fail-closed），不做重疊硬切、也不壓縮。
 */
export function splitLongBox(b: DetBox, blankCol: (x: number) => boolean, strictBlank: (x: number) => boolean = blankCol): Split | null {
  const h = Math.max(1, b.y1 - b.y0);
  const maxSrc = Math.floor((REC_MAX_W * h) / REC_H);
  if (b.x1 - b.x0 <= maxSrc) return { segs: [b], joins: [] };
  const minGap = Math.max(SPLIT_MIN_GAP_PX, Math.round(SPLIT_MIN_GAP_RATIO * h));
  // 字間空白：連續背景欄 ≥ minGap → 切在中央
  const gaps: number[] = [];
  let run = 0;
  for (let x = b.x0; x <= b.x1; x++) {
    if (x < b.x1 && blankCol(x)) run++;
    else {
      if (run >= minGap) gaps.push(x - Math.ceil(run / 2));
      run = 0;
    }
  }
  const segs: DetBox[] = [];
  const joins: Split['joins'] = [];
  let start = b.x0;
  while (b.x1 - start > maxSrc) {
    const limit = start + maxSrc;
    let cut = -1;
    let join: 'space' | 'none' = 'space';
    for (const c of gaps) if (c > start && c <= limit) cut = c;
    if (cut < 0) {
      join = 'none';
      for (let x = limit; x > start; x--) {
        if (strictBlank(x)) {
          cut = x;
          break;
        }
      }
    }
    if (cut < 0) return null;
    segs.push({ ...b, x0: start, x1: cut });
    joins.push(join);
    start = cut;
  }
  segs.push({ ...b, x0: start, x1: b.x1 });
  return { segs, joins };
}

/** 依亮度圖判斷「欄 x 在列 [y0, y1) 都是背景」：與框四角的中位亮度差 < delta（字間空白用 40；字形之間的切點用較嚴的 12）。 */
export function blankColumnFn(luma: Uint8Array, W: number, b: DetBox, delta = BLANK_SPACE_DELTA): (x: number) => boolean {
  const corners = [
    luma[b.y0 * W + b.x0]!,
    luma[b.y0 * W + b.x1 - 1]!,
    luma[(b.y1 - 1) * W + b.x0]!,
    luma[(b.y1 - 1) * W + b.x1 - 1]!,
  ].sort((p, q) => p - q);
  const bg = (corners[1]! + corners[2]!) / 2;
  return (x: number) => {
    for (let y = b.y0; y < b.y1; y++) if (Math.abs(luma[y * W + x]! - bg) >= delta) return false;
    return true;
  };
}

/** 不小於 w 的最小分桶。 */
export function bucketFor(w: number): number {
  return REC_BUCKETS.find((b) => b >= w) ?? REC_BUCKETS[REC_BUCKETS.length - 1]!;
}

/**
 * CTC 貪婪解碼一個樣本：data 為 [T, C]（已 softmax），只解前 steps 個時間步（之後是分桶補白）。
 * chars = ['<blank>', ...dict, ' ']。
 */
export function ctcDecode(data: ArrayLike<number>, offset: number, T: number, C: number, steps: number, chars: readonly string[]): RecResult {
  let prev = 0;
  let text = '';
  let confSum = 0;
  let confN = 0;
  for (let t = 0; t < Math.min(T, steps); t++) {
    const base = offset + t * C;
    let best = 0;
    let bv = -Infinity;
    for (let c = 0; c < C; c++) {
      const v = data[base + c]!;
      if (v > bv) {
        bv = v;
        best = c;
      }
    }
    if (best !== 0 && best !== prev) {
      text += chars[best] ?? '';
      confSum += bv;
      confN++;
    }
    prev = best;
  }
  return { text, confidence: confN ? confSum / confN : 0 };
}

/** CTC 貪婪解碼（argmax 已在 GPU 算好）：idx／max 為 [N, T]，只解前 steps 個時間步（之後是分桶補白）。 */
export function ctcDecodeArgmax(
  idx: ArrayLike<number | bigint>,
  max: ArrayLike<number>,
  offset: number,
  T: number,
  steps: number,
  chars: readonly string[],
): RecResult {
  let prev = 0;
  let text = '';
  let confSum = 0;
  let confN = 0;
  let nonBlankP = 0;
  for (let t = 0; t < Math.min(T, steps); t++) {
    const best = Number(idx[offset + t]!);
    nonBlankP = Math.max(nonBlankP, best === 0 ? 1 - max[offset + t]! : 1);
    if (best !== 0 && best !== prev) {
      text += chars[best] ?? '';
      confSum += max[offset + t]!;
      confN++;
    }
    prev = best;
  }
  return { text, confidence: confN ? confSum / confN : 0, nonBlankP };
}

// ───────────── onnxruntime-web 執行 ─────────────

export type PpOcr = {
  det: ort.InferenceSession;
  rec: ort.InferenceSession;
  chars: string[];
};

/** 建立 WebGPU session。沒有 navigator.gpu 或建立失敗就丟錯（S2 擋下）。 */
export async function createPpOcr(origin: string): Promise<PpOcr> {
  if (!(self.navigator as Navigator & { gpu?: unknown }).gpu) throw new Error('no_webgpu');
  // jspi bundle 已內含 JS glue（不會另外載入 .mjs），只需要 wasm；Vite 以同源、帶雜湊的資產輸出。CSP 不放寬
  ort.env.wasm.wasmPaths = { wasm: ortWasmUrl };
  ort.env.wasm.numThreads = 1; // 沒有 COEP → 沒有 SharedArrayBuffer；WebGPU 路徑不受影響
  ort.env.wasm.proxy = false;
  ort.env.logLevel = 'error';
  const opts: ort.InferenceSession.SessionOptions = { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' };
  const dictP = fetch(new URL('/ocr/ppocr/dict.json', origin).href).then((r) => r.json() as Promise<string[]>);
  dictP.catch(() => undefined); // 錯誤在下方 await 時處理，避免未處理的 rejection
  // onnxruntime-web 1.31.1 不允許同時建立兩個 WebGPU session（"another WebGPU EP inference session is being created"）：
  // 必須依序建立。用 Promise.all 時，結果取決於下載速度（vite preview 剛好過、靜態伺服器或 Pages 會失敗）。QA 發現。
  const at = async <T>(stage: InitStage, p: () => Promise<T>): Promise<T> => {
    try {
      return await p();
    } catch (e) {
      throw new InitError(stage, e);
    }
  };
  const det = await at('det', () => ort.InferenceSession.create(new URL('/ocr/ppocr/det.onnx', origin).href, opts));
  const rec = await at('rec', () => ort.InferenceSession.create(new URL('/ocr/ppocr/rec.onnx', origin).href, opts));
  const dict = await at('dict', () => dictP);
  if (!Array.isArray(dict) || dict.length !== DICT_LENGTH) throw new InitError('dict', new Error('bad_dict'));
  // 必須是建置時接上 ArgMax 的版本（輸出 idx、max），否則讀回量會回到每批數百 MB
  if (!rec.outputNames.includes('idx') || !rec.outputNames.includes('max')) throw new InitError('rec', new Error('rec_not_fused'));
  return { det, rec, chars: ['<blank>', ...dict, ' '] };
}

export async function runDet(ocr: PpOcr, rgba: Uint8Array | Uint8ClampedArray, W: number, H: number): Promise<DetBox[]> {
  let t = now();
  const { data, W32, H32 } = detInput(rgba, W, H);
  timing.detPre += now() - t;
  t = now();
  const r = await ocr.det.run({ [ocr.det.inputNames[0]!]: new ort.Tensor('float32', data, [1, 3, H32, W32]) });
  const out = r[ocr.det.outputNames[0]!]!;
  const prob = (await out.getData()) as Float32Array;
  out.dispose();
  timing.detRun += now() - t;
  t = now();
  const boxes = detBoxes(prob, W32, W, H);
  timing.detPost += now() - t;
  return boxes;
}

/**
 * 短框優先（PM 12-16，v8 阻擋項）：rec 寬度 ≤ 這個值（約 w/h ≤ 4）的段落是標籤、欄頭、短代碼。
 * 它們的批寬小、rec 很便宜，排在最前面，預算不夠時最後才被砍（VIN dump：由寬到窄時欄頭「VIN」總是最先被跳過）。
 */
export const REC_SHORT_W = 4 * REC_H;

/**
 * 批次規劃：先短段落（rec 寬 ≤ REC_SHORT_W），再長段落；兩組各自由寬到窄排序後每 16 個一批（短組的最後一批不和長組混），
 * 批寬 = 該批最寬者的分桶，批次大小 = batchSizeFor(n)。形狀仍只有 |REC_BUCKETS| × |REC_BATCH_SIZES| 種（全部在 S2 暖機）；
 * 實測 WebGPU 成本 ≈ 12 ms／次 + 0.016 ms ×（批次 × 寬）。
 */
export function planRecBatches<T extends { w: number }>(items: readonly T[]): { bw: number; nb: number; batch: T[] }[] {
  const desc = (a: T, b: T) => b.w - a.w;
  const out: { bw: number; nb: number; batch: T[] }[] = [];
  for (const group of [items.filter((it) => it.w <= REC_SHORT_W).sort(desc), items.filter((it) => it.w > REC_SHORT_W).sort(desc)]) {
    for (let i = 0; i < group.length; i += REC_BATCH) {
      const batch = group.slice(i, i + REC_BATCH);
      out.push({ bw: bucketFor(Math.max(...batch.map((it) => it.w))), nb: batchSizeFor(batch.length), batch });
    }
  }
  return out;
}

/** 依 planRecBatches 跑 rec；回傳與 boxes 同順序的結果。 */
/** rec 一次呼叫的估計耗時（ms）：WebGPU、M5 實測約 12 ms ＋ 0.0159 ms／(批次 × 寬度)，乘 1.5 作為保守估計。 */
export function recBatchCostMs(nb: number, bw: number): number {
  return 1.5 * (12 + 0.0159 * nb * bw);
}

/**
 * 辨識各框。deadline（worker 的 performance.now() 時間）：開始每一批之前，若估計會超過 deadline 就不送這一批；
 * 大批（16）放不下時改切成 4 段的小批，逐一檢查（v8.1）。沒送出的框回傳 null（呼叫端整框遮蔽，ADR-005 補充 B）。已開始的 GPU 呼叫無法中斷。
 */
/** 量測建置的 A/B 開關（VITE_PERF_PROBE=1 且 VITE_PERF_REC_SPLIT=off 才不切批，給 flood 量基準用）；正式建置一律切批。 */
const SPLIT_ON_SKIP = !(import.meta.env.VITE_PERF_PROBE === '1' && import.meta.env.VITE_PERF_REC_SPLIT === 'off');
/**
 * 量測建置限定（PM 12-17，☆ 信心漂移調查）：rec 跑完以後，把信心 < REC_SWEEP_MAX_CONF 的段落（最多 REC_SWEEP_MAX 個）
 * 分別補到每個 REC_BUCKETS 寬度再跑一次，只記信心（結果不取代正式辨識）。同一個 bw 下批次夥伴和位置不影響輸出（12-17 實測），
 * 所以同寬度的段落合成一批。不在自檢中做。check-dist-probe 以 REC_SWEEP 擋正式建置。
 */
const REC_SWEEP = import.meta.env.VITE_PERF_PROBE === '1' && import.meta.env.VITE_PERF_REC_SWEEP === '1';
const REC_SWEEP_MAX_CONF = 0.95;
const REC_SWEEP_MAX = 16;

export async function runRec(ocr: PpOcr, src: OffscreenCanvas, boxes: readonly DetBox[], deadline = Infinity, sweep = false): Promise<(RecResult | null)[]> {
  const out: (RecResult | null)[] = new Array(boxes.length).fill(null);
  const items = boxes.map((b, i) => ({ i, b, w: recWidth(b) }));
  const crop = new OffscreenCanvas(8, REC_H);
  const g = crop.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('no_2d_context');
  type Item = (typeof items)[number];
  let batchSeq = 0;
  const runBatch = async (batch: readonly Item[], bw: number): Promise<RecResult[]> => {
    let t = now();
    const nb = batchSizeFor(batch.length);
    const x = new Float32Array(nb * 3 * REC_H * bw); // 空位與補白都是 0
    const sample = 3 * REC_H * bw;
    const plane = REC_H * bw;
    batch.forEach((it, bi) => {
      crop.width = it.w;
      g.drawImage(src, it.b.x0, it.b.y0, it.b.x1 - it.b.x0, it.b.y1 - it.b.y0, 0, 0, it.w, REC_H);
      const d = g.getImageData(0, 0, it.w, REC_H).data;
      for (let y = 0; y < REC_H; y++) {
        for (let xx = 0; xx < it.w; xx++) {
          const p = (y * it.w + xx) * 4;
          const o = bi * sample + y * bw + xx;
          x[o] = d[p + 2]! / 127.5 - 1; // B
          x[o + plane] = d[p + 1]! / 127.5 - 1; // G
          x[o + 2 * plane] = d[p]! / 127.5 - 1; // R
        }
      }
    });
    timing.recPre += now() - t;
    t = now();
    const r = await ocr.rec.run({ [ocr.rec.inputNames[0]!]: new ort.Tensor('float32', x, [nb, 3, REC_H, bw]) });
    timing.recModel += now() - t;
    const T = r.idx!.dims[1]!;
    const idx = (await r.idx!.getData()) as BigInt64Array;
    const mx = (await r.max!.getData()) as Float32Array;
    r.idx!.dispose();
    r.max!.dispose();
    timing.recRun += now() - t;
    t = now();
    const seq = batchSeq++;
    const res = batch.map((it, bi) => {
      const rr = ctcDecodeArgmax(idx, mx, bi * T, T, Math.ceil(it.w / 8), ocr.chars);
      if (import.meta.env.VITE_PERF_PROBE === '1') rr.rb = [bw, nb, seq];
      return rr;
    });
    timing.recDecode += now() - t;
    timing.recBatches += 1;
    return res;
  };
  const runInto = async (batch: readonly Item[], bw: number) => {
    const res = await runBatch(batch, bw);
    batch.forEach((it, bi) => {
      out[it.i] = res[bi]!;
    });
  };
  const small = REC_BATCH_SIZES[0];
  for (const { bw, nb: planned, batch: list } of planRecBatches(items)) {
    if (now() + recBatchCostMs(planned, bw) <= deadline) {
      await runInto(list, bw);
      continue;
    }
    if (planned <= small || !SPLIT_ON_SKIP) {
      timing.recSkipped += list.length;
      continue; // 較窄的批次也許還放得下
    }
    // v8.1（PM 12-16）：大批放不下時，切成最小批次（4 段）塞進剩下的時間；每一小批照樣先檢查預算，放不下的照舊回傳 null（整框遮）。
    // 小批的寬度取該小批最寬者的分桶（≤ 原批寬），形狀仍在 S2 暖機過的 REC_BUCKETS × REC_BATCH_SIZES 之內。
    for (let k = 0; k < list.length; k += small) {
      const part = list.slice(k, k + small);
      const pbw = bucketFor(Math.max(...part.map((it) => it.w)));
      if (now() + recBatchCostMs(batchSizeFor(part.length), pbw) > deadline) timing.recSkipped += part.length;
      else await runInto(part, pbw);
    }
  }
  if (REC_SWEEP && sweep) {
    // 量測建置限定：逐分桶掃描（不計入預算、不改正式結果）。這個 mark 字串讓 check-dist-probe 能在誤進正式建置時抓到。
    performance.mark('REC_SWEEP');
    const cand = items.filter((it) => out[it.i] && out[it.i]!.confidence < REC_SWEEP_MAX_CONF).slice(0, REC_SWEEP_MAX);
    for (const it of cand) out[it.i]!.sweep = REC_BUCKETS.map(() => -1);
    for (const [k, bw] of REC_BUCKETS.entries()) {
      const fit = cand.filter((it) => it.w <= bw);
      if (!fit.length) continue;
      const res = await runBatch(fit, bw);
      fit.forEach((it, bi) => {
        out[it.i]!.sweep![k] = Math.round(res[bi]!.confidence * 10000) / 10000;
      });
    }
  }
  return out;
}

/**
 * ORT 實際在用的 GPUDevice（OCR 與語意模型共用；native WebGPU EP 建好裝置時由 ORT 寫進 env.webgpu.device）。
 * 只給 gpu-info.ts 的 readGpuInfo 讀 adapterInfo（顯示卡診斷，只在本機顯示）。
 */
export const ortWebGpuDevice = (): unknown => (ort.env.webgpu as { device?: unknown }).device;

/** S2 暖機：det（給定的分析影格尺寸）與每個 rec 分桶各跑一次，讓 WebGPU 先編好 shader。 */
export async function warmup(ocr: PpOcr, W: number, H: number): Promise<void> {
  const blank = new Uint8Array(W * H * 4).fill(255);
  await runDet(ocr, blank, W, H);
  for (const bw of REC_BUCKETS) for (const nb of REC_BATCH_SIZES) {
    const r = await ocr.rec.run({
      [ocr.rec.inputNames[0]!]: new ort.Tensor('float32', new Float32Array(nb * 3 * REC_H * bw), [nb, 3, REC_H, bw]),
    });
    await r.idx!.getData();
    for (const t of Object.values(r)) t.dispose();
  }
}
