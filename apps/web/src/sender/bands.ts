/**
 * ADR-005 的純幾何邏輯（可測，不依賴 DOM 或 tesseract）。
 *  (a) 並行帶狀 OCR：區域切成數條帶狀，帶狀之間至少重疊一行最大字高；切點依墨水量平衡並吸附到空白列；
 *      每個文字框只由「中心點落在自己核心區」的帶狀保留 → 幾何去重。
 *  (b′) 變動 tile：CHANGED／UNVERIFIED 的 tile 向外擴一個 tile，合併成矩形；矩形再擴大到
 *      (1) 完整涵蓋所有與它相交的舊文字框（不會只丟掉半個字），(2) 左右邊緣落在足夠寬的空白欄，
 *      只對這些矩形重跑 OCR。不與任何矩形相交的舊框（所在 tile 逐位元組相同）沿用。
 *
 * 安全原則：這裡只決定「哪裡要重跑 OCR」；墨水剖面只用來挑切點，不用來跳過任何變動區域。
 */
import type { Rect, TextBox, TileStatus } from '@anon/privacy-core';

/** 半開區間 [y0, y1)。 */
export type Span = { y0: number; y1: number };
/** 半開矩形 [x0, x1) × [y0, y1)。 */
export type Area = { x0: number; y0: number; x1: number; y1: number };

export type OcrBand = {
  /** 實際送去 OCR 的範圍（含重疊） */
  ocr: Area;
  /** 核心區（垂直）：中心點在此的框由這條帶狀保留 */
  core: Span;
};

export type OcrRegion = {
  /** 要更新的範圍：與它相交的舊框丟棄、新框保留 */
  keep: Area;
  bands: OcrBand[];
};

export const BAND_DEFAULTS = {
  /** 重疊上限（分析影格像素）；實際值 = 量到的最大字行高 + 8，至少 24 */
  overlap: 72,
  minCore: 24,
  tileSize: 64,
  /** CHANGED 比例超過就視為場景切換 → 整頁重跑 */
  sceneChangeRatio: 0.5,
};

export const fullArea = (w: number, h: number): Area => ({ x0: 0, y0: 0, x1: w, y1: h });
const areaH = (a: Area) => a.y1 - a.y0;
const areaW = (a: Area) => a.x1 - a.x0;

const lum = (p: Uint8Array, i: number) => p[i]! * 0.3 + p[i + 1]! * 0.59 + p[i + 2]! * 0.11;

/**
 * 每列的「墨水量」（只看 [x0,x1)）：水平相鄰像素亮度差 > 閾值的次數。文字列很高，空白列為 0。
 */
export function inkProfile(rgba: Uint8Array, width: number, a: Area, threshold = 40): Uint32Array {
  const prof = new Uint32Array(areaH(a));
  for (let y = a.y0; y < a.y1; y++) {
    let i = (y * width + a.x0) * 4;
    let prev = lum(rgba, i);
    let n = 0;
    for (let x = a.x0 + 1; x < a.x1; x++) {
      i += 4;
      const l = lum(rgba, i);
      if (Math.abs(l - prev) > threshold) n++;
      prev = l;
    }
    prof[y - a.y0] = n;
  }
  return prof;
}

/** 每欄的墨水量（只看 [y0,y1)，整張寬度）：垂直相鄰像素亮度差 > 閾值的次數。 */
export function columnInk(rgba: Uint8Array, width: number, y0: number, y1: number, threshold = 40): Uint32Array {
  const prof = new Uint32Array(width);
  for (let y = Math.max(1, y0); y < y1; y++) {
    const row = y * width * 4;
    const up = (y - 1) * width * 4;
    for (let x = 0; x < width; x++) {
      if (Math.abs(lum(rgba, row + x * 4) - lum(rgba, up + x * 4)) > threshold) prof[x]!++;
    }
  }
  return prof;
}

/** 最長連續有墨水列數 ≈ 最大字行高；用來決定重疊量。 */
export function overlapFromProfile(prof: ArrayLike<number>, minOverlap = 24, maxOverlap = BAND_DEFAULTS.overlap): number {
  let run = 0;
  let best = 0;
  for (let y = 0; y < prof.length; y++) {
    run = prof[y]! > 0 ? run + 1 : 0;
    if (run > best) best = run;
  }
  return Math.max(minOverlap, Math.min(maxOverlap, best + 8));
}

export function sum(prof: ArrayLike<number>): number {
  let m = 0;
  for (let i = 0; i < prof.length; i++) m += prof[i]!;
  return m;
}

/**
 * 依墨水量把 [0, prof.length) 平均切成 k 份，切點吸附到附近（±snap）墨水最少的列。
 * 沒有墨水時等高切分。回傳嚴格遞增、彼此至少相距 minCore 的切點（相對座標）。
 */
export function balancedCuts(prof: ArrayLike<number>, k: number, minCore = BAND_DEFAULTS.minCore, snap = 32): number[] {
  const h = prof.length;
  const total = sum(prof);
  const cuts: number[] = [];
  let cum = 0;
  let y = 0;
  for (let i = 1; i < k; i++) {
    let target: number;
    if (total > 0) {
      const goal = (total * i) / k;
      while (y < h && cum + prof[y]! <= goal) cum += prof[y++]!;
      target = y;
    } else {
      target = Math.round((h * i) / k);
    }
    const lo = Math.max((cuts.at(-1) ?? 0) + minCore, target - snap);
    const hi = Math.min(h - minCore, target + snap);
    if (lo > hi) continue;
    let best = Math.min(hi, Math.max(lo, target));
    for (let c = lo; c <= hi; c++) {
      const v = prof[c]!;
      const bv = prof[best]!;
      if (v < bv || (v === bv && Math.abs(c - target) < Math.abs(best - target))) best = c;
    }
    cuts.push(best);
  }
  return cuts;
}

/**
 * 把 keep 切成最多 n 條帶狀（依墨水量平衡）；OCR 範圍上下左右各擴 overlap，夾在影格內。
 * prof 是 keep 範圍的列墨水剖面（長度 = keep 高度）。
 */
export function planRegion(keep: Area, frameW: number, frameH: number, n: number, overlap: number, prof: ArrayLike<number>): OcrRegion {
  const h = areaH(keep);
  const k = Math.max(1, Math.min(n, Math.floor(h / BAND_DEFAULTS.minCore)));
  const edges = [0, ...balancedCuts(prof, k), h].map((c) => keep.y0 + c);
  const bands: OcrBand[] = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const core: Span = { y0: edges[i]!, y1: edges[i + 1]! };
    if (core.y1 <= core.y0) continue;
    bands.push({
      core,
      ocr: {
        x0: Math.max(0, keep.x0 - overlap),
        x1: Math.min(frameW, keep.x1 + overlap),
        y0: Math.max(0, core.y0 - overlap),
        y1: Math.min(frameH, core.y1 + overlap),
      },
    });
  }
  return { keep, bands };
}

const rectHits = (r: Rect, a: Area) => r.x < a.x1 && r.x + r.w > a.x0 && r.y < a.y1 && r.y + r.h > a.y0;

/**
 * 決定某條帶狀辨識到的框是否保留（座標已換回整張影格）。
 * 必須與 keep 相交（左右邊距裡、完全在 keep 外的框不要：舊框會沿用）。
 * 垂直方向：中心點在核心區 → 保留；第一條／最後一條帶狀另外保留跨越 keep 上／下界的框。
 */
export function keepBox(box: Rect, band: OcrBand, region: OcrRegion, isFirst: boolean, isLast: boolean): boolean {
  if (!rectHits(box, region.keep)) return false;
  const cy = box.y + box.h / 2;
  if (cy >= band.core.y0 && cy < band.core.y1) return true;
  return (isFirst && cy < region.keep.y0) || (isLast && cy >= region.keep.y1);
}

export function iou(a: Rect, b: Rect): number {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

/** 安全去重：文字相同且 IoU > 0.6 的框只留第一個。 */
export function dedupe(boxes: readonly TextBox[]): TextBox[] {
  const out: TextBox[] = [];
  for (const b of boxes) {
    if (!out.some((o) => o.text === b.text && iou(o.rect, b.rect) > 0.6)) out.push(b);
  }
  return out;
}

export type IncrementalPlan = { full: true } | { full: false; areas: Area[] };

const overlaps = (a: Area, b: Area) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const union = (a: Area, b: Area): Area => ({
  x0: Math.min(a.x0, b.x0),
  y0: Math.min(a.y0, b.y0),
  x1: Math.max(a.x1, b.x1),
  y1: Math.max(a.y1, b.y1),
});

/** 合併重疊的矩形直到彼此不重疊。 */
export function mergeAreas(areas: readonly Area[]): Area[] {
  let out = areas.map((a) => ({ ...a }));
  let changed = true;
  while (changed) {
    changed = false;
    const next: Area[] = [];
    for (const a of out) {
      const hit = next.findIndex((b) => overlaps(a, b));
      if (hit >= 0) {
        next[hit] = union(next[hit]!, a);
        changed = true;
      } else next.push(a);
    }
    out = next;
  }
  return out;
}

/**
 * 依 tile 比對結果決定要重跑 OCR 的矩形：非 IDENTICAL 的 tile 向外擴一個 tile（8 方向），合併重疊者。
 * 回傳 full=true 表示要整頁重跑（場景切換或無法判斷）。
 */
export function planIncremental(
  status: readonly TileStatus[],
  width: number,
  height: number,
  tileSize = BAND_DEFAULTS.tileSize,
  sceneChangeRatio = BAND_DEFAULTS.sceneChangeRatio,
): IncrementalPlan {
  const cols = Math.ceil(width / tileSize);
  const rows = Math.ceil(height / tileSize);
  if (status.length !== cols * rows || cols === 0) return { full: true };
  const areas: Area[] = [];
  let changed = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (status[r * cols + c] === 'IDENTICAL') continue;
      changed++;
      areas.push({
        x0: Math.max(0, (c - 1) * tileSize),
        y0: Math.max(0, (r - 1) * tileSize),
        x1: Math.min(width, (c + 2) * tileSize),
        y1: Math.min(height, (r + 2) * tileSize),
      });
    }
  }
  if (changed / status.length > sceneChangeRatio) return { full: true };
  return { full: false, areas: mergeAreas(areas) };
}

/**
 * 把 x 邊緣往外推到空白欄：從 x0 往左（x1 往右）找連續 gap 欄墨水為 0 的空白；
 * 邊緣放在空白與文字的交界（文字那一側），所以重複呼叫結果不變（冪等）。找不到就推到影格邊緣。
 */
export function snapToGaps(a: Area, colInk: ArrayLike<number>, gap: number): Area {
  const W = colInk.length;
  let x0 = 0;
  for (let x = Math.min(W - 1, a.x0 - 1), run = 0, start = 0; x >= 0; x--) {
    if (colInk[x] !== 0) {
      run = 0;
      continue;
    }
    if (run++ === 0) start = x;
    if (run >= gap) {
      x0 = start + 1;
      break;
    }
  }
  let x1 = W;
  for (let x = Math.max(0, a.x1), run = 0, start = 0; x < W; x++) {
    if (colInk[x] !== 0) {
      run = 0;
      continue;
    }
    if (run++ === 0) start = x;
    if (run >= gap) {
      x1 = start;
      break;
    }
  }
  return { ...a, x0: Math.min(x0, a.x0), x1: Math.max(x1, a.x1) };
}

/**
 * 讓重跑範圍穩定：反覆 (1) 涵蓋所有相交的舊框，(2) 左右吸附到空白欄，(3) 合併重疊，直到不再變化。
 * colInkFor(y0,y1) 回傳該高度範圍的欄墨水剖面（整張寬度）。
 */
export function settleAreas(
  areas: readonly Area[],
  prevBoxes: readonly TextBox[],
  colInkFor: (y0: number, y1: number) => ArrayLike<number>,
  gap: number,
  frameW: number,
): Area[] {
  let cur = mergeAreas(areas);
  for (let iter = 0; iter < 8; iter++) {
    const next = mergeAreas(
      cur.map((a) => {
        let b = a;
        for (const box of prevBoxes) {
          if (rectHits(box.rect, b)) {
            b = union(b, { x0: box.rect.x, y0: box.rect.y, x1: box.rect.x + box.rect.w, y1: box.rect.y + box.rect.h });
          }
        }
        b = { x0: Math.max(0, Math.floor(b.x0)), y0: Math.max(0, Math.floor(b.y0)), x1: Math.min(frameW, Math.ceil(b.x1)), y1: Math.ceil(b.y1) };
        return snapToGaps(b, colInkFor(b.y0, b.y1), gap);
      }),
    );
    const stable = next.length === cur.length && next.every((a, i) => {
      const c = cur[i]!;
      return a.x0 === c.x0 && a.x1 === c.x1 && a.y0 === c.y0 && a.y1 === c.y1;
    });
    cur = next;
    if (stable) return cur;
  }
  // 沒收斂：保守起見改成整列寬度
  return mergeAreas(cur.map((a) => ({ ...a, x0: 0, x1: frameW })));
}

/** 沿用不與任何重跑範圍相交的舊框。 */
export function reusableBoxes(prev: readonly TextBox[], areas: readonly Area[]): TextBox[] {
  return prev.filter((b) => !areas.some((a) => rectHits(b.rect, a)));
}

export const areaPixels = (areas: readonly Area[]) => areas.reduce((s, a) => s + areaW(a) * areaH(a), 0);
