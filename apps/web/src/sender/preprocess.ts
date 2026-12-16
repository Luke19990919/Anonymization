/**
 * PREPROCESS_FINGERPRINT（PM 裁定，核心 12-16）：會改變 explain 輸入的前端前處理，和語意模型綁在一起。
 * 模型是用某一份前處理產生的框、文字、接縫、順序、字級訓練的；前處理一變，模型看到的分布就變了，必須重新驗證。
 *
 * 涵蓋：
 * 1. det 前後處理：MEAN、STD、閾值、unclip、最小像素數、補 32 的規則、連通區的找法；
 * 2. OCR 模型：det、rec onnx 與字典的 sha256（鎖檔 scripts/ocr-models.lock.json：官方原檔與實際發布的檔）；
 * 3. 長框切段和段落合併：rec 高度、分桶、最大寬度、最小寬度、字間空白的門檻、接縫用 ' ' 或 ''；
 * 4. 框的順序與 id：det 的掃描順序、id 的編法（explain 是 stable sort，同一個 y 依輸入順序）；
 * 5. 分析解析度與 dpiScale：縮放規則、像素預算、dpr 一致性容許值、縮放品質、亮度圖公式。
 * 不涵蓋（都在 explain 之後才用到）：RecCache、REC_MIN_CONFIDENCE、行片段、unreadable。
 * fontPxScale（WEB_FONT_K）另外以數值綁（manifest preprocess.fontPxScale），不重複算進 digest。
 *
 * 改任何一項：test/preprocess.test.ts 寫死的 digest 會失敗 → 同時更新 manifest 的 preprocess.digest（需要 AI 科學家重新驗證模型）。
 * 規則類的項目寫成版本字串：改了程式邏輯（不是常數）時，請一併把版本號加一。
 */
import { sha256Hex } from '@anon/privacy-core';
import { ANALYSIS_PIXEL_BUDGET, DPR_CONSISTENCY_TOLERANCE } from '../shared/display';
import OCR_LOCK from '../../scripts/ocr-models.lock.json';
import {
  BLANK_SPACE_DELTA,
  DET_BOX_THRESH,
  DET_MEAN,
  DET_MIN_PIXELS,
  DET_STD,
  DET_THRESH,
  DET_UNCLIP,
  DICT_LENGTH,
  REC_BUCKETS,
  REC_H,
  REC_MAX_W,
  REC_MIN_W,
  SPLIT_MIN_GAP_PX,
  SPLIT_MIN_GAP_RATIO,
} from './ppocr';
import { INK_DELTA } from './rec-cache';

const ocr = (name: keyof typeof OCR_LOCK & string) => {
  const l = OCR_LOCK[name] as { sha256: string; publishedSha256: string };
  return { sha256: l.sha256, published: l.publishedSha256 };
};

export const PREPROCESS_PARAMS = {
  v: 1,
  det: {
    mean: [...DET_MEAN],
    std: [...DET_STD],
    thresh: DET_THRESH,
    boxThresh: DET_BOX_THRESH,
    unclip: DET_UNCLIP,
    minPixels: DET_MIN_PIXELS,
    /** ppocr.ts detInput／detBoxes：BGR、/255 後套 mean/std、右下補 32 倍數（補白 1.0）、4 連通區、軸對齊框、面積/周長 unclip */
    rule: 'bgr-norm255-pad32-white;cc4-axis-aligned;unclip-area-perimeter;v1',
  },
  ocr: { det: ocr('det.onnx'), rec: ocr('rec.onnx'), dict: ocr('rec.yml') },
  rec: {
    h: REC_H,
    buckets: [...REC_BUCKETS],
    maxW: REC_MAX_W,
    minW: REC_MIN_W,
    dictLength: DICT_LENGTH,
    /** ppocr.ts：BGR、/127.5 − 1、寬度 ceil(48·w/h) 夾在 [minW, maxW]、右側補 0 到分桶寬度 */
    rule: 'bgr-norm127.5;width-ceil-clamp;bucket-pad-zero;ctc-argmax-fused;v1',
  },
  split: {
    minGapRatio: SPLIT_MIN_GAP_RATIO,
    minGapPx: SPLIT_MIN_GAP_PX,
    spaceDelta: BLANK_SPACE_DELTA,
    glyphDelta: INK_DELTA,
    /** ppocr.ts splitLongBox：先找字間空白（切在中央，接縫 ' '），再找任一背景欄（接縫 ''），都沒有 → null；segments.ts 依接縫串接 */
    rule: 'gap-center-space-then-strict-blank-none;merge-join-space-or-empty;v1',
  },
  /** detBoxes 逐列（y 外圈、x 內圈）掃描、每個連通區以第一個像素的順序輸出；analysis.worker.ts 依該順序編 id b<遞增序號> */
  order: 'det-raster-y-then-x-first-pixel;id-b-seq;v1',
  analysis: {
    pixelBudget: ANALYSIS_PIXEL_BUDGET,
    dprTolerance: DPR_CONSISTENCY_TOLERANCE,
    /** display.ts planDisplay、pipeline.ts createImageBitmap、privacy-core toLuma */
    rule: 'scale=min(1,sqrt(budget/(w*h)));size=round(w*scale)xround(h*scale);dpiScale=dpr*scale;resize=high;luma=privacy-core-toLuma;v1',
  },
} as const;

/** 固定順序的 JSON：物件鍵依字典序、陣列保留順序。 */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  if (typeof v === 'number' && !Number.isFinite(v)) throw new Error('non-finite number in preprocess params');
  return JSON.stringify(v);
}

let cached: Promise<string> | undefined;
/** PREPROCESS_FINGERPRINT：canonicalJson(PREPROCESS_PARAMS) 的 sha256（64 位小寫十六進位）。 */
export function preprocessFingerprint(): Promise<string> {
  cached ??= sha256Hex(new TextEncoder().encode(canonicalJson(PREPROCESS_PARAMS))).then((h) => {
    if (!h) throw new Error('sha256 unavailable');
    return h;
  });
  return cached;
}
