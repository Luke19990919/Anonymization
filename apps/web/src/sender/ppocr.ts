/**
 * PP-OCRv5 mobile（det＋rec）經 onnxruntime-web WebGPU 執行（ADR-013）。
 * 規格：docs/architecture/ppocr-v5-web-reference.md。只在 analysis worker 內使用；影像不離開本機。
 *
 * - det：分析影格不縮放，只補成 32 的倍數（補白），BGR、ImageNet mean/std。形狀在一次分享中固定。
 * - det 後處理：prob > 0.3 → 4 鄰接連通元件 → 捨棄 < 4 px 或平均機率 < 0.6 → 外接框向外擴 unclip 1.5。
 * - rec：每框縮成高 48，寬度補到固定分桶，批次一律補到 16 → WebGPU 只會遇到 |BUCKETS| 種形狀（S2 全部暖機）。
 *   det 常把整行（含好幾個詞）連成一框：超過最大分桶的框在字間空白切段（沒有空白就重疊切），
 *   絕不水平壓縮（壓縮後的字辨識不出來 → 個資漏判）。
 * - CTC 貪婪解碼；argmax／max 在 GPU 上算（onnx-argmax.ts），只讀回 [N, T]。信心 = 輸出字元 max 機率平均。
 * - chars：CTC 只有粗略的時間步位置，估不準 → 不填（planMasks 對帶 span 的候選退回遮整框；多遮不漏遮）。
 */
import * as ort from 'onnxruntime-web/jspi';
import { argmaxModel } from './onnx-argmax';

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
export const DICT_LENGTH = 18383;

/** 量測建置用的分段計時（正式建置不讀） */
export const timing = { detPre: 0, detRun: 0, detPost: 0, recPre: 0, recModel: 0, recRun: 0, recDecode: 0, recBatches: 0 };
const now = () => performance.now();

export type DetBox = { x0: number; y0: number; x1: number; y1: number };
export type RecResult = { text: string; confidence: number };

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

/** rec 寬度：max(8, ceil(48·w/h))。呼叫前必須先 splitLongBoxes，所以不會超過 REC_MAX_W。 */
export function recWidth(b: DetBox): number {
  const w = Math.max(8, Math.ceil((REC_H * (b.x1 - b.x0)) / Math.max(1, b.y1 - b.y0)));
  return Math.min(w, REC_MAX_W);
}

/**
 * 把縮放後寬度 > REC_MAX_W 的框切成數段（每段縮放後 ≤ REC_MAX_W）。
 * 優先切在字間空白的中央（空白 = 框內整欄都是背景，寬度 ≥ max(2, 0.25·h)）；
 * 找不到空白時硬切，且下一段往回重疊 overlap 欄，任何寬度 ≤ overlap 的字串一定完整落在某一段裡。
 * blankCol(x) 回傳 x 欄在框的列範圍內是否全為背景。
 */
export function splitLongBox(b: DetBox, blankCol: (x: number) => boolean): DetBox[] {
  const h = Math.max(1, b.y1 - b.y0);
  const maxSrc = Math.floor((REC_MAX_W * h) / REC_H);
  if (b.x1 - b.x0 <= maxSrc) return [b];
  const minGap = Math.max(2, Math.round(0.25 * h));
  const overlap = Math.floor(maxSrc / 3);
  // 空白欄的連續段 → 候選切點（段中央）
  const cuts: number[] = [];
  let run = 0;
  for (let x = b.x0; x <= b.x1; x++) {
    if (x < b.x1 && blankCol(x)) run++;
    else {
      if (run >= minGap) cuts.push(x - Math.ceil(run / 2));
      run = 0;
    }
  }
  const out: DetBox[] = [];
  let start = b.x0;
  while (b.x1 - start > maxSrc) {
    const limit = start + maxSrc;
    let cut = -1;
    for (const c of cuts) if (c > start + minGap && c <= limit) cut = c;
    if (cut > 0) {
      out.push({ ...b, x0: start, x1: cut });
      start = cut;
    } else {
      out.push({ ...b, x0: start, x1: limit });
      start = limit - overlap;
    }
  }
  out.push({ ...b, x0: start, x1: b.x1 });
  return out;
}

/** 依亮度圖判斷「欄 x 在列 [y0, y1) 都是背景」：與框四角的中位亮度差 < 40。 */
export function blankColumnFn(luma: Uint8Array, W: number, b: DetBox): (x: number) => boolean {
  const corners = [
    luma[b.y0 * W + b.x0]!,
    luma[b.y0 * W + b.x1 - 1]!,
    luma[(b.y1 - 1) * W + b.x0]!,
    luma[(b.y1 - 1) * W + b.x1 - 1]!,
  ].sort((p, q) => p - q);
  const bg = (corners[1]! + corners[2]!) / 2;
  return (x: number) => {
    for (let y = b.y0; y < b.y1; y++) if (Math.abs(luma[y * W + x]! - bg) >= 40) return false;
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
  for (let t = 0; t < Math.min(T, steps); t++) {
    const best = Number(idx[offset + t]!);
    if (best !== 0 && best !== prev) {
      text += chars[best] ?? '';
      confSum += max[offset + t]!;
      confN++;
    }
    prev = best;
  }
  return { text, confidence: confN ? confSum / confN : 0 };
}

// ───────────── onnxruntime-web 執行 ─────────────

export type PpOcr = {
  det: ort.InferenceSession;
  rec: ort.InferenceSession;
  argmax: ort.InferenceSession;
  chars: string[];
};

/** 建立 WebGPU session。沒有 navigator.gpu 或建立失敗就丟錯（S2 擋下）。 */
export async function createPpOcr(origin: string): Promise<PpOcr> {
  if (!(self.navigator as Navigator & { gpu?: unknown }).gpu) throw new Error('no_webgpu');
  // wasm 由 Vite 以同源、帶雜湊的資產輸出（ort.jspi bundle 內的 new URL(..., import.meta.url)），CSP 不放寬
  ort.env.wasm.numThreads = 1; // 沒有 COEP → 沒有 SharedArrayBuffer；WebGPU 路徑不受影響
  ort.env.wasm.proxy = false;
  ort.env.logLevel = 'error';
  const opts: ort.InferenceSession.SessionOptions = { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' };
  const [det, rec, argmax, dict] = await Promise.all([
    ort.InferenceSession.create(new URL('/ocr/ppocr/det.onnx', origin).href, opts),
    // rec 的機率張量留在 GPU，直接餵給 argmax（不讀回）
    ort.InferenceSession.create(new URL('/ocr/ppocr/rec.onnx', origin).href, { ...opts, preferredOutputLocation: 'gpu-buffer' }),
    ort.InferenceSession.create(argmaxModel(), opts),
    fetch(new URL('/ocr/ppocr/dict.json', origin).href).then((r) => r.json() as Promise<string[]>),
  ]);
  if (!Array.isArray(dict) || dict.length !== DICT_LENGTH) throw new Error('bad_dict');
  return { det, rec, argmax, chars: ['<blank>', ...dict, ' '] };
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

/** 依分桶、每批固定 16 跑 rec；回傳與 boxes 同順序的結果。 */
export async function runRec(ocr: PpOcr, src: OffscreenCanvas, boxes: readonly DetBox[]): Promise<RecResult[]> {
  const out: RecResult[] = new Array(boxes.length);
  const items = boxes.map((b, i) => ({ i, b, w: recWidth(b) }));
  const byBucket = new Map<number, typeof items>();
  for (const it of items) {
    const k = bucketFor(it.w);
    (byBucket.get(k) ?? byBucket.set(k, []).get(k)!).push(it);
  }
  const crop = new OffscreenCanvas(8, REC_H);
  const g = crop.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('no_2d_context');
  for (const [bw, list] of byBucket) {
    for (let s = 0; s < list.length; s += REC_BATCH) {
      let t = now();
      const batch = list.slice(s, s + REC_BATCH);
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
      const probs = r[ocr.rec.outputNames[0]!]!;
      const T = probs.dims[1]!;
      timing.recModel += now() - t;
      let am: ort.InferenceSession.ReturnType;
      try {
        am = await ocr.argmax.run({ probs });
      } finally {
        probs.dispose();
      }
      const idx = (await am.idx!.getData()) as BigInt64Array;
      const mx = (await am.max!.getData()) as Float32Array;
      timing.recRun += now() - t;
      t = now();
      batch.forEach((it, bi) => {
        out[it.i] = ctcDecodeArgmax(idx, mx, bi * T, T, Math.ceil(it.w / 8), ocr.chars);
      });
      timing.recDecode += now() - t;
      timing.recBatches += 1;
    }
  }
  return out;
}

/** S2 暖機：det（給定的分析影格尺寸）與每個 rec 分桶各跑一次，讓 WebGPU 先編好 shader。 */
export async function warmup(ocr: PpOcr, W: number, H: number): Promise<void> {
  const blank = new Uint8Array(W * H * 4).fill(255);
  await runDet(ocr, blank, W, H);
  for (const bw of REC_BUCKETS) for (const nb of REC_BATCH_SIZES) {
    const r = await ocr.rec.run({
      [ocr.rec.inputNames[0]!]: new ort.Tensor('float32', new Float32Array(nb * 3 * REC_H * bw), [nb, 3, REC_H, bw]),
    });
    const probs = r[ocr.rec.outputNames[0]!]!;
    const am = await ocr.argmax.run({ probs });
    probs.dispose();
    await am.idx!.getData();
  }
}
