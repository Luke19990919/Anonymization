import type { FrameSize, Rect } from '../types.js';
import { SNAP_EPSILON } from './constants.js';

/**
 * 依墨水邊界校正 OCR 框（ADR-010、contracts v0.8）。
 *
 * 規格（TS 與 Rust 逐像素一致，共用 test-vectors/geometry/ink-*.json）：
 *
 * 1. 輸入 `luma` 是分析影格的灰階影像，長度 = width × height，row-major，stride = width，值 0–255。
 * 2. 整數化（只往外）：X0 = floor(x)、Y0 = floor(y)、X1 = ceil(x + w)、Y1 = ceil(y + h)
 *    （與整數相差 ≤ SNAP_EPSILON 先吸附），再夾在影格內。夾完為空（框完全在影格外）→ 原框原樣回傳、status OK。
 * 3. 擴張上限 L（px，正整數）：預設 max(1, ceil(h))，即 1 倍行高。
 *    停止縫隙 G（px，正整數）：預設 max(1, ceil(ceil(h) / 4))（**暫定**）。只有連續 G 條背景才算「找到背景」：
 *    字間縫隙（數字之間常只有 1–2px）和中文字筆畫間的橫向空隙不能讓擴張停下，否則會整個漏掉相鄰的字或筆畫。
 * 4. 局部背景 bg：搜尋視窗 W = [X0−L, X1+L) × [Y0−L, Y1+L)（夾在影格內）中「不在框內」像素的灰階眾數；
 *    外圈沒有像素時改用框內像素。同票取較小值。
 * 5. 墨水：|luma − bg| > threshold。背景：差異 ≤ threshold。threshold 預設 INK_THRESHOLD_DEFAULT（暫定）。
 * 6. 擴張：重複「左、右、上、下」四邊檢查，直到一輪都沒有變化：
 *    看該邊外側最近的 G 列（或 G 行，超出影格的部分視為背景），在目前另一軸範圍內找最近的墨水；
 *    找到在第 k 條，該邊就往外推 k px。
 *    **逐邊釘住**（contracts v0.10、ADR-010 補充 B）：某一邊要推過 W 的邊界（外擴超過 L）時，
 *    把那一邊釘在 W 的邊界，之後不再檢查它；其他邊照常推，直到一輪都沒有變化。
 *    沒有任何一邊被釘住時，結果是「包含整數框、四邊外側各有連續 G 條背景（或影格邊界）」的最小矩形
 *    （唯一，與檢查順序無關），status OK。
 * 7. 只往外擴，不往內縮，結果一定 ⊆ W。有任何一邊被釘住 → status INK_UNRESOLVED，rect 是收斂後的整數矩形：
 *    被釘住的邊外擴 L（和 v0.8 的 W 相同），沒被釘住的邊外側有連續 G 條背景（範圍是另一軸的整個 rect，
 *    包含被釘住的那段）。v0.8 在這種情況回傳整個 W（四邊都外擴 L）。
 * 8. **被釘住的上下邊往內收**（contracts v0.11 草案、ADR-010 補充 C 草案；只在有傳 `neighbors` 時）：
 *    第 6–7 點收斂得到 R1 = R_min(W)。R1 的上邊（或下邊）被釘住時，若下列條件都成立就往內收，否則那一邊照 v0.10：
 *    - 同欄鄰框：neighbors 中 x 重疊 xo > 0 而且 xo ≥ 0.5 × min(自己寬, 鄰框寬)、中心 y 嚴格在自己中心 y 之上（之下）的框，
 *      取中心最近的；同樣近時取保守的（上方取下緣最小、下方取上緣最大）。中心 y = y + h/2（f64），框自己和同高的框不算。
 *    - 第一段背景：從 ⌊鄰框中心⌋ 往 ⌊自己中心⌋ 逐列掃（上邊：列 max(W.y0, ⌊鄰框中心⌋) 往下到 min(H − 1, ⌊自己中心⌋)；
 *      下邊：列 min(W.y1 − 1, ⌊鄰框中心⌋) 往上到 max(0, ⌊自己中心⌋)），以 R1 的 x 範圍、第 4 點的 bg 與門檻判斷，
 *      遇到的第一段連續背景列 [s, e)。
 *    - **沒有同欄鄰框，或掃不到背景段**（contracts v0.15、ADR-010 補充 D）：上邊 T* = max(W.y0, Y0 − C)、下邊 B* = min(W.y1, Y1 + C)。
 *      v0.11 在這裡照 v0.10 外擴 L：紋理背景（圖片）上每邊都推到 L，遮罩變成 (w + 2h) × 3h。
 *    - 新邊界（三者取保守，再夾回 W）：上邊 T* = max(W.y0, min(⌊(s + e)/2⌋, ⌊鄰框下緣⌋, Y0 − C))；
 *      下邊 B* = min(W.y1, max(⌈(s + e)/2⌉, ⌈鄰框上緣⌉, Y1 + C))。C = 裁切容忍 valleyClipMarginPx(h) = max(6, ⌈2h/5⌉)（h = 框高）。
 *    - 結果 = [第 9 點的左右] × [T*, B*)：**不重新收斂**，status 和 v0.10 相同。
 *    - 性質：R1 ⊇ 整數框（v0.10 的不變量，Rust 照樣斷言）；結果 ⊆ R1，⊇ R1 ∩（整數框 ± C 的列），所以也 ⊇ 整數框；結果唯一、和鄰框順序無關。
 *      OCR 框上下被裁 ≤ C 時，自己的墨水都在 [Y0 − C, Y1 + C)，所以 v0.10 蓋到的自己的墨水一個像素都不會露
 *      （ADR-010 補充 C 的硬性不變式；只靠 C，谷底與鄰框兩項只會讓結果變大）；被裁 > C 是已知限制。
 *    - 相鄰候選之間沒有縫：A 在 B 上方、B 的上邊往內收時，T*_B ≤ ⌊A 下緣⌋；A 的遮罩下緣 ≥ ⌈A 下緣⌉（A 的下邊沒收時靠 R1 ⊇ 整數框，
 *      有收時 B*_A ≥ ⌈B 上緣⌉ > T*_B）。B 選到更近的 E 時一樣（向量 seam_*）。這個性質只在掃得到背景段時成立：
 *      掃不到時兩框之間全是墨水（紋理），相距 > 2C 的話中間那條帶不再被蓋住（v0.15 已知限制；依前提那裡沒有兩框自己的墨水）。
 * 9. **被釘住的左右邊往內收**（contracts v0.15、ADR-010 補充 D；只在有傳 `neighbors` 時）：左邊被釘住 → X0* = max(W.x0, X0 − C_lr)，
 *    右邊被釘住 → X1* = min(W.x1, X1 + C_lr)；C_lr = sideClipMarginPx(h) = max(6, ⌈3h/5⌉)（**暫定**，待真實 det 框左右裁切的數據）。
 *    沒被釘住的邊照 R1。被釘住 ⇔ 那一邊在 W 的邊界，所以結果 ⊆ R1；結果 ⊇ 整數框 ±（上下 C、左右 C_lr）∩ W。
 *    已知限制：det 框左右漏掉的字形超過 C_lr（例如漏掉一整個中文字，寬約 h）時，超出的部分會露出；v0.10 的 L 擴張會蓋住。
 */

/** 背景門檻預設值（灰階差，0–255）。**暫定**，由 AI 科學家以像素外露指標校準（ADR-010 §5）。 */
export const INK_THRESHOLD_DEFAULT = 24;

export type InkStatus = 'OK' | 'INK_UNRESOLVED';

export type InkOptions = {
  /** 背景門檻：|luma − bg| ≤ threshold 為背景。整數 0–254。 */
  threshold?: number;
  /** 擴張上限（px，正整數）。預設 max(1, ceil(rect.h))。 */
  maxExpandPx?: number;
  /** 停止縫隙（px，正整數）：連續這麼多條背景才算找到背景。預設 defaultMinGapPx(ceil(rect.h))。 */
  minGapPx?: number;
  /**
   * 同一幀的其他 OCR 框（分析影格座標；可以直接傳整幀的框，框自己會被排除）。有傳時，被釘住的上下邊改停在行間谷底（檔頭第 8 點）。
   * 沒傳 → 和 contracts v0.10 完全相同。
   */
  neighbors?: readonly Rect[];
};

export type InkResult = { rect: Rect; status: InkStatus };

export class InkError extends Error {
  constructor(
    readonly code: 'INVALID_LUMA' | 'INVALID_FRAME' | 'INVALID_RECT' | 'INVALID_OPTIONS',
    message: string,
  ) {
    super(message);
    this.name = 'InkError';
  }
}

function snap(v: number): number {
  const r = Math.round(v);
  return Math.abs(v - r) <= SNAP_EPSILON ? r : v;
}

const floorS = (v: number): number => Math.floor(snap(v));
const ceilS = (v: number): number => Math.ceil(snap(v));

type IBox = { x0: number; y0: number; x1: number; y1: number };

const clampI = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export function validateLuma(luma: Uint8Array, frame: FrameSize): void {
  if (!Number.isInteger(frame.width) || !Number.isInteger(frame.height) || frame.width <= 0 || frame.height <= 0) {
    throw new InkError('INVALID_FRAME', `invalid frame size: ${JSON.stringify(frame)}`);
  }
  if (!(luma instanceof Uint8Array) || luma.length !== frame.width * frame.height) {
    throw new InkError('INVALID_LUMA', `luma length must be width×height = ${frame.width * frame.height}`);
  }
}

function checkRect(r: Rect): void {
  const ok =
    Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h) && r.w >= 0 && r.h >= 0;
  if (!ok) throw new InkError('INVALID_RECT', `invalid rect: ${JSON.stringify(r)}`);
}

export function resolveThreshold(t: number | undefined): number {
  const v = t ?? INK_THRESHOLD_DEFAULT;
  if (!Number.isInteger(v) || v < 0 || v > 254) throw new InkError('INVALID_OPTIONS', `threshold must be an integer in [0, 254]`);
  return v;
}

/** 預設擴張上限：1 倍行高（框高），至少 1px。 */
export function defaultMaxExpandPx(rect: Rect): number {
  return Math.max(1, Math.ceil(snap(rect.h)));
}

/** 預設停止縫隙：行高的 1/4（無條件進位），至少 1px。**暫定**，與門檻一起由 AI 科學家校準。 */
export function defaultMinGapPx(lineHeightPx: number): number {
  return Math.max(1, Math.ceil(lineHeightPx / 4));
}

function resolveGap(g: number | undefined, lineH: number): number {
  const v = g ?? defaultMinGapPx(lineH);
  if (!Number.isInteger(v) || v < 1) throw new InkError('INVALID_OPTIONS', `minGapPx must be a positive integer`);
  return v;
}

function resolveLimit(rect: Rect, l: number | undefined): number {
  const v = l ?? defaultMaxExpandPx(rect);
  if (!Number.isInteger(v) || v < 1) throw new InkError('INVALID_OPTIONS', `maxExpandPx must be a positive integer`);
  return v;
}

/** 整數化（只往外），未夾邊界。 */
function outwardInt(r: Rect): IBox {
  return { x0: Math.floor(snap(r.x)), y0: Math.floor(snap(r.y)), x1: Math.ceil(snap(r.x + r.w)), y1: Math.ceil(snap(r.y + r.h)) };
}

function clampBox(b: IBox, f: FrameSize): IBox {
  return {
    x0: clampI(b.x0, 0, f.width),
    y0: clampI(b.y0, 0, f.height),
    x1: clampI(b.x1, 0, f.width),
    y1: clampI(b.y1, 0, f.height),
  };
}

const toRect = (b: IBox): Rect => ({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 });

/** 局部背景：視窗內、框外像素的灰階眾數（同票取較小值）；框外沒有像素時用框內。 */
function estimateBackground(luma: Uint8Array, width: number, box: IBox, win: IBox): number {
  const hist = new Uint32Array(256);
  let n = 0;
  for (let y = win.y0; y < win.y1; y++) {
    const inRows = y >= box.y0 && y < box.y1;
    for (let x = win.x0; x < win.x1; x++) {
      if (inRows && x >= box.x0 && x < box.x1) continue;
      hist[luma[y * width + x]!]!++;
      n++;
    }
  }
  if (n === 0) {
    for (let y = box.y0; y < box.y1; y++) for (let x = box.x0; x < box.x1; x++) hist[luma[y * width + x]!]!++;
  }
  let best = 0;
  for (let v = 1; v < 256; v++) if (hist[v]! > hist[best]!) best = v;
  return best;
}

type InkTest = (x: number, y: number) => boolean;

function inkTester(luma: Uint8Array, width: number, bg: number, threshold: number): InkTest {
  return (x, y) => Math.abs(luma[y * width + x]! - bg) > threshold;
}

function colHasInk(isInk: InkTest, x: number, y0: number, y1: number): boolean {
  for (let y = y0; y < y1; y++) if (isInk(x, y)) return true;
  return false;
}

function rowHasInk(isInk: InkTest, y: number, x0: number, x1: number): boolean {
  for (let x = x0; x < x1; x++) if (isInk(x, y)) return true;
  return false;
}

/** 從 from 起往 step 方向看最多 G 條線（不含超出 [0, limit) 的線），回傳最近有墨水的距離 k（1..G），沒有則 0。 */
function nearestInk(hasInk: (line: number) => boolean, from: number, step: 1 | -1, G: number, limit: number): number {
  for (let k = 1; k <= G; k++) {
    const line = from + step * (k - 1);
    if (line < 0 || line >= limit) return 0;
    if (hasInk(line)) return k;
  }
  return 0;
}

type Pins = { l: boolean; r: boolean; t: boolean; b: boolean };

/** 第 6 點的逐邊推進（v0.10 逐邊釘住），就地修改 b；回傳被釘住的邊。 */
function converge(isInk: InkTest, b: IBox, win: IBox, G: number, W: number, H: number): Pins {
  const col = (x: number): boolean => colHasInk(isInk, x, b.y0, b.y1);
  const row = (y: number): boolean => rowHasInk(isInk, y, b.x0, b.x1);
  // ADR-010 補充 B：推過視窗的那一邊釘在視窗的邊界、不再檢查；其他邊照常收斂
  const pin: Pins = { l: false, r: false, t: false, b: false };
  let changed = true;
  while (changed) {
    changed = false;
    if (!pin.l) {
      const k = nearestInk(col, b.x0 - 1, -1, G, W);
      if (k) {
        if (b.x0 - k < win.x0) {
          b.x0 = win.x0;
          pin.l = true;
        } else b.x0 -= k;
        changed = true;
      }
    }
    if (!pin.r) {
      const k = nearestInk(col, b.x1, 1, G, W);
      if (k) {
        if (b.x1 + k > win.x1) {
          b.x1 = win.x1;
          pin.r = true;
        } else b.x1 += k;
        changed = true;
      }
    }
    if (!pin.t) {
      const k = nearestInk(row, b.y0 - 1, -1, G, H);
      if (k) {
        if (b.y0 - k < win.y0) {
          b.y0 = win.y0;
          pin.t = true;
        } else b.y0 -= k;
        changed = true;
      }
    }
    if (!pin.b) {
      const k = nearestInk(row, b.y1, 1, G, H);
      if (k) {
        if (b.y1 + k > win.y1) {
          b.y1 = win.y1;
          pin.b = true;
        } else b.y1 += k;
        changed = true;
      }
    }
  }
  return pin;
}

function checkNeighbors(ns: readonly Rect[]): void {
  if (!Array.isArray(ns)) throw new InkError('INVALID_OPTIONS', 'neighbors must be an array of rects');
  for (const q of ns) {
    const ok =
      q !== null && typeof q === 'object' &&
      Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.w) && Number.isFinite(q.h) && q.w >= 0 && q.h >= 0;
    if (!ok) throw new InkError('INVALID_OPTIONS', `invalid neighbor rect: ${JSON.stringify(q)}`);
  }
}

/**
 * 第 8 點：同一欄、中心在上方（dir = -1）或下方（dir = 1）最近的鄰框；沒有 → null。
 * 中心同樣近的不只一個 → 取保守的：上方取下緣最小的、下方取上緣最大的（夾限放掉的列最少）。
 */
function nearestColumnNeighbor(rect: Rect, ns: readonly Rect[], dir: -1 | 1): Rect | null {
  const cy = rect.y + rect.h / 2;
  let best: Rect | null = null;
  let bestC = 0;
  for (const q of ns) {
    const xo = Math.min(rect.x + rect.w, q.x + q.w) - Math.max(rect.x, q.x);
    if (!(xo > 0 && xo >= 0.5 * Math.min(rect.w, q.w))) continue;
    const qy = q.y + q.h / 2;
    if (dir < 0 ? !(qy < cy) : !(qy > cy)) continue;
    const closer = best === null || (dir < 0 ? qy > bestC : qy < bestC);
    const tieSafer = best !== null && qy === bestC && (dir < 0 ? q.y + q.h < best.y + best.h : q.y > best.y);
    if (closer || tieSafer) {
      best = q;
      bestC = qy;
    }
  }
  return best;
}

/**
 * 第 8 點：從鄰框那一側往自己中心掃（上邊：y = lo 往下；下邊：y = hi 往上），第一段連續背景列 [s, e)（以 [x0, x1) 判斷）。沒有 → null。
 */
function firstBackgroundRun(isInk: InkTest, lo: number, hi: number, x0: number, x1: number, dir: -1 | 1): [number, number] | null {
  const bgRow = (y: number): boolean => !rowHasInk(isInk, y, x0, x1);
  if (dir < 0) {
    let y = lo;
    while (y <= hi && !bgRow(y)) y++;
    if (y > hi) return null;
    const s = y;
    while (y <= hi && bgRow(y)) y++;
    return [s, y];
  }
  let y = hi;
  while (y >= lo && !bgRow(y)) y--;
  if (y < lo) return null;
  const e = y + 1;
  while (y >= lo && bgRow(y)) y--;
  return [y + 1, e];
}

/**
 * 第 8 點的裁切容忍 C（px）= max(6, ⌈2h/5⌉)，h = OCR 框高（ADR-010 補充 C，PM 2026-12-17：真實 det 框上下裁切最大 0.18h，0.4h 留約 2.2 倍）。
 * 寫成 2h/5：h 是整數時 2h 精確、除以 5 只捨入一次，整除時結果精確（0.4 不是精確的二進位小數；實測 h ≤ 400 兩種寫法相同，但規格不依賴這點）。先 snap 再 ceil。Rust 照同一個式子。
 */
export function valleyClipMarginPx(h: number): number {
  return Math.max(6, ceilS((2 * h) / 5));
}

/**
 * 第 9 點的左右裁切容忍 C_lr（px）= max(6, ⌈3h/5⌉) = max(C, ⌈3h/5⌉)，h = OCR 框高（contracts v0.15、ADR-010 補充 D，PM 2026-12-17）。
 * **暫定**：真實 det 框左右裁切還沒量過；有真實 OCR crops 的數據後，依和 C 相同的 2.2 倍定。寫成 3h/5 的理由同 valleyClipMarginPx。
 */
export function sideClipMarginPx(h: number): number {
  return Math.max(6, ceilS((3 * h) / 5));
}

/** 校正 OCR 框到墨水邊界。見檔頭規格。 */
export function refineToInk(rect: Rect, luma: Uint8Array, frame: FrameSize, opts: InkOptions = {}): InkResult {
  validateLuma(luma, frame);
  checkRect(rect);
  const threshold = resolveThreshold(opts.threshold);
  const L = resolveLimit(rect, opts.maxExpandPx);
  const G = resolveGap(opts.minGapPx, defaultMaxExpandPx(rect));
  if (opts.neighbors !== undefined) checkNeighbors(opts.neighbors);

  const raw = outwardInt(rect);
  const b0 = clampBox(raw, frame);
  if (b0.x1 <= b0.x0 || b0.y1 <= b0.y0) return { rect, status: 'OK' };
  const win = clampBox({ x0: raw.x0 - L, y0: raw.y0 - L, x1: raw.x1 + L, y1: raw.y1 + L }, frame);

  const bg = estimateBackground(luma, frame.width, b0, win);
  const isInk = inkTester(luma, frame.width, bg, threshold);
  const W = frame.width;
  const H = frame.height;

  const b = { ...b0 };
  const pin = converge(isInk, b, win, G, W, H);
  const status = (p: Pins): InkStatus => (p.l || p.r || p.t || p.b ? 'INK_UNRESOLVED' : 'OK');
  const ns = opts.neighbors;
  if (!ns || !(pin.l || pin.r || pin.t || pin.b)) return { rect: toRect(b), status: status(pin) };

  // 第 8–9 點：被釘住的邊往內收（不重新收斂），但不收進「整數框 ± C」（上下）或「整數框 ± C_lr」（左右）
  const cy = floorS(rect.y + rect.h / 2);
  const C = valleyClipMarginPx(rect.h);
  const Clr = sideClipMarginPx(rect.h);
  let top = b.y0;
  let bottom = b.y1;
  if (pin.t) {
    const n = nearestColumnNeighbor(rect, ns, -1);
    const run = n === null ? null : firstBackgroundRun(isInk, Math.max(win.y0, floorS(n.y + n.h / 2)), Math.min(H - 1, cy), b.x0, b.x1, -1);
    // v0.11：有谷底 → 停在谷底、鄰框下緣、Y0 − C 三者最上面的；v0.15：沒有鄰框或沒有谷底 → Y0 − C
    top = Math.max(b.y0, n !== null && run ? Math.min(Math.floor((run[0] + run[1]) / 2), floorS(n.y + n.h), b0.y0 - C) : b0.y0 - C);
  }
  if (pin.b) {
    const n = nearestColumnNeighbor(rect, ns, 1);
    const run = n === null ? null : firstBackgroundRun(isInk, Math.max(0, cy), Math.min(win.y1 - 1, floorS(n.y + n.h / 2)), b.x0, b.x1, 1);
    bottom = Math.min(b.y1, n !== null && run ? Math.max(Math.ceil((run[0] + run[1]) / 2), ceilS(n.y), b0.y1 + C) : b0.y1 + C);
  }
  // v0.15 第 9 點：被釘住的左右邊收到 C_lr（被釘住 ⇔ 已推到 W 的邊界，所以結果仍 ⊆ R1）
  const left = pin.l ? Math.max(b.x0, b0.x0 - Clr) : b.x0;
  const right = pin.r ? Math.min(b.x1, b0.x1 + Clr) : b.x1;
  return { rect: toRect({ x0: left, y0: top, x1: right, y1: bottom }), status: status(pin) };
}

export type SpanCutSide = 'start' | 'end';

export type SpanCut = {
  /** 切點（整數 x，縫隙靠值的那一緣）。'start'：值從 x 開始；'end'：值到 x 為止（不含）。 */
  x: number;
  /** 已驗證的背景縫隙，欄 [start, end)。 */
  gap: { start: number; end: number };
};

export type SpanCutOptions = {
  threshold?: number;
  /** 以 approxX 為中心的搜尋半徑（px）。預設 = 框高（1 倍行高）。 */
  searchRadiusPx?: number;
  /** 縫隙最小寬度（px，正整數）。預設 defaultMinGapPx(框高)，與 refineToInk 相同。 */
  minGapPx?: number;
};

/**
 * 在（已校正的）文字框內找標籤與值之間的背景縫隙，切點放在縫隙靠值的那一緣（ADR-010 補充 A）。
 *
 * - 縫隙：連續 ≥ G 欄、每欄在框的全部高度都是背景。背景值用與 refineToInk 相同的方法估計
 *   （視窗 = 框外擴 1 倍行高）。
 * - 搜尋範圍：與 [approxX − R, approxX + R) 有交集的縫隙（縫隙本身以框內完整範圍計算，不被搜尋窗截斷）；
 *   approxX 是由 OCR 字元框推估的切點。
 * - 選擇：最寬的縫隙；同寬時取「安全側」——'start' 取最左（多遮標籤，不漏值）、'end' 取最右。
 * - 切點：'start' = 縫隙終點（值的墨水從這一欄開始），'end' = 縫隙起點（值的墨水到這一欄之前為止）。
 *   縫隙已驗證為背景，planMasks 再外擴 1pt，所以仍完整覆蓋值，而且切點側相對墨水 < 2pt。
 * - 找不到縫隙 → null（呼叫端遮整個框）。
 */
export function resolveSpanCut(
  box: Rect,
  luma: Uint8Array,
  frame: FrameSize,
  approxX: number,
  side: SpanCutSide,
  opts: SpanCutOptions = {},
): SpanCut | null {
  validateLuma(luma, frame);
  checkRect(box);
  if (!Number.isFinite(approxX)) throw new InkError('INVALID_OPTIONS', 'approxX must be finite');
  const threshold = resolveThreshold(opts.threshold);
  const raw = outwardInt(box);
  const b = clampBox(raw, frame);
  if (b.x1 <= b.x0 || b.y1 <= b.y0) return null;
  const lineH = Math.max(1, raw.y1 - raw.y0);
  const G = resolveGap(opts.minGapPx, lineH);
  const R = opts.searchRadiusPx ?? lineH;
  if (!Number.isFinite(R) || R < 0) throw new InkError('INVALID_OPTIONS', 'searchRadiusPx must be ≥ 0');

  const win = clampBox({ x0: raw.x0 - lineH, y0: raw.y0 - lineH, x1: raw.x1 + lineH, y1: raw.y1 + lineH }, frame);
  const bg = estimateBackground(luma, frame.width, b, win);
  const isInk = inkTester(luma, frame.width, bg, threshold);

  const wx0 = Math.max(b.x0, Math.floor(snap(approxX - R)));
  const wx1 = Math.min(b.x1, Math.ceil(snap(approxX + R)));
  // 縫隙以「整個框內」的完整範圍計算（不被搜尋窗截斷），只保留與搜尋窗 [wx0, wx1) 有交集者
  let best: { start: number; end: number } | null = null;
  let runStart = -1;
  for (let x = b.x0; x <= b.x1; x++) {
    const bgCol = x < b.x1 && !colHasInk(isInk, x, b.y0, b.y1);
    if (bgCol) {
      if (runStart < 0) runStart = x;
      continue;
    }
    if (runStart >= 0) {
      const run = { start: runStart, end: x };
      const len = run.end - run.start;
      runStart = -1;
      if (len < G || run.end <= wx0 || run.start >= wx1) continue;
      const bestLen = best ? best.end - best.start : 0;
      // 由左往右掃：'start' 同寬保留先找到的（較左），'end' 同寬改用後找到的（較右）
      if (!best || len > bestLen || (len === bestLen && side === 'end')) best = run;
    }
  }
  if (!best) return null;
  const x = side === 'start' ? best.end : best.start;
  return { x, gap: best };
}
