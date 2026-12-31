/**
 * v1.8b 輸入框框線偵測（inputRects；設計 input-rects-design，PM 12-19 核准）。
 *
 * 在 worker 裡、recognize 之後，用亮度圖（luma）和 RGBA 像素，以 det 框為錨點往外找輸入框的外框。
 * 結果交給核心 applyScopeV1 的 opts.inputRects（核心把框裡的值加進 inputBoxIds；'add' 模式也新增遮罩）。
 *
 * 方向：偏向精確，寧可漏（漏掉 = 退回 v1.8a）。只認：
 * - 四邊閉合的細框線（outline），或和外面底色不同的填色長方形（filled）；
 * - 單行、一群連續的文字，靠左；多行只認聊天輸入列（D5：畫面下半部、2 ～ 3 行、底下沒有別的文字、旁邊有送出鈕或圖示）；
 * - 內部底色彩度低（彩色的是按鈕）、均勻（圖片、橫幅不算）；
 * - 孤立（表格格線會穿過角、或緊貼平行線；斑馬紋表格每隔一列就有同樣的填色帶）。
 * 不做：只有底線的輸入框（D4）、聊天輸入列以外的多行輸入框（D5 只要聊天輸入列）。
 *
 * 純函式：不讀 DOM、不送出 worker、不保留像素。座標是分析幀的像素（和 det 框相同）。
 */
import type { Rect, TextBox } from '@anon/privacy-core';

export type InputRect = Rect & { kind: 'outline' | 'filled' };
export type InputRectReject = 'noEdges' | 'notClosed' | 'grid' | 'size' | 'lines' | 'chroma' | 'centered' | 'interior' | 'notBottom' | 'noSend';
export type InputRectScan = { rects: InputRect[]; anchors: number; rejected: Partial<Record<InputRectReject, number>>; ink: InkScan };
/**
 * 修正 A 第三案（PM 12-31）：只有墨跡單位才找得到的框（inkOnly）。recall 不用，只留給 B（要有打字證據才加遮）。
 * rightPadH：框裡文字右邊的空白 ÷ 框高（G1，只供探針評估，不是上鎖條件）。aborted：時間不夠，墨跡那一輪中途放棄。
 */
export type InkRect = InputRect & { inkOnly: true; rightPadH: number };
/** ms：兩輪各自的耗時（量測用，PM 12-31：交每幀 p50／p95 對照） */
export type InkScan = { rects: InkRect[]; anchors: number; rejected: Partial<Record<InputRectReject, number>>; aborted: boolean; ms: { v181: number; ink: number } };
/**
 * inkDeadline：墨跡那一輪的截止時間（now() 的值）；超過就放棄，不影響 v1.8.1 那一輪。
 * trace：量測建置才給（VITE_PERF_PROBE）；逐錨點的理由和量到的邊，只有幾何和代碼，不帶文字。
 */
export type InputRectOpts = { inkDeadline?: number; now?: () => number; trace?: number[][] };
/** 逐錨點理由代碼（探針 per 欄位）：0 = 找到框、−1 = 不能當錨點 */
export const REASON_CODE: Record<InputRectReject, number> = { noEdges: 1, notClosed: 2, grid: 3, size: 4, lines: 5, chroma: 6, centered: 7, interior: 8, notBottom: 9, noSend: 10 };
export const TRACE_MAX = 200;

/**
 * 開關（PM 12-19 D1：可以新增遮罩，但要能退回只補召回）。建置時的 VITE_INPUT_RECTS：
 * - 預設 'recall'：只把框裡的值算輸入框的值（核心 inputBoxIds），不新增遮罩；
 * - 'add'：框本身也新增遮罩（applyScopeV1 opts.inputRectMode）。12-31 驗收沒過：有邊框的按鈕、分頁和搜尋提示也被當成輸入框，只供量測；
 * - 'off'：不偵測，等於 v1.8a。
 * 認不得的值當成預設的 'recall'（驗收通過的模式）。
 */
export type InputRectMode = 'add' | 'recall' | 'off';
export const inputRectModeOf = (v: unknown): InputRectMode => (v === 'add' ? 'add' : v === 'off' ? 'off' : 'recall');
/** 直接比對 import.meta.env，建置時折成常數；和 inputRectModeOf 同一條規則（測試逐值比對） */
export const INPUT_RECTS_MODE: InputRectMode = import.meta.env.VITE_INPUT_RECTS === 'add' ? 'add' : import.meta.env.VITE_INPUT_RECTS === 'off' ? 'off' : 'recall';

export const INPUT_RECT_RULES = {
  /** 邊的對比門檻：T = clamp(contrastFrac × 文字對比, min, max)。分析圖每 CSS px 至少 1 像素（display.ts），1 px 的線最差對比減半 */
  minContrast: 8,
  maxContrast: 20,
  contrastFrac: 0.25,
  /** 上下邊的搜尋距離（字高的倍數） */
  vSearchH: 1.5,
  /** 左邊的搜尋距離（字高的倍數；內距加上左側圖示） */
  leftSearchH: 3,
  /** 輸入框高度範圍（字高的倍數，單行） */
  minHeightH: 1.3,
  maxHeightH: 4,
  /** 寬 ≥ minAspect × 框高（排除方形的勾選框、驗證碼格、圖示）；寬 ≤ maxWidthFrac × 畫面寬 */
  minAspect: 3,
  maxWidthFrac: 0.8,
  /** 框線最寬幾欄（1–2 px 的線加上反鋸齒）；更寬、而且碰不到上下邊的是框裡的圖示，跳過（maxIconH 字高以內） */
  maxSideW: 4,
  maxIconH: 1.5,
  /**
   * 游標（12-19，QA 第 46 頁：通知回覆框打好的字後面有游標，被當成右邊框，接著被判成格線）：
   * 離文字 caretReachH 字高以內、不超過 maxSideW 寬、碰不到上下邊內側一列的直線 → 不是邊，跳過。真的邊框會接到上下邊。
   */
  caretReachH: 0.5,
  /** 粗邊（修正 A，只在墨跡那一輪）：和邊相連、整條是墨跡的列（欄）最多再算 thickEdge 列進同一條邊 */
  thickEdge: 2,
  /** 上下邊的直線段（扣掉圓角）是邊的比例 */
  lineCover: 0.85,
  /** 內部底色的彩度上限（RGB 最大差；彩色填滿的是按鈕） */
  maxChroma: 24,
  /** 內部均勻：和內部底色差 ≤ uniformTol 的比例 ≥ uniformFrac（扣掉文字框） */
  uniformTol: 8,
  uniformFrac: 0.9,
  /** 靠左：最左邊文字到左邊的距離 ≤ maxLeftPadH × 字高 */
  maxLeftPadH: 1.5,
  /**
   * 斑馬紋的例外（12-19，QA 第 29 頁：上下兩個無邊框填色框，間距剛好一個框高，被當成斑馬紋）：
   * 兩個填色帶之間有一個左緣貼齊框外緣（差 ≤ max(2, labelAlignH × 字高)）的文字框（框上方的標籤），
   * 而且框裡的文字離框外緣至少 minInnerPadH 字高（輸入框的內距）→ 這一側是上下排列的表單欄位，不算斑馬紋。
   * 斑馬紋表格空白列的字和色帶裡的字在同一個內距，所以不會符合；空白列沒有字的照舊算斑馬紋。
   */
  labelAlignH: 0.2,
  minInnerPadH: 0.4,
  /** 置中：左右空白差 ≤ centeredTol × 框寬，而且左邊空白 ≥ 0.5 字高 */
  centeredTol: 0.15,
  /** 同一群文字：相鄰文字框的水平間距 ≤ clusterGapH × 字高 */
  clusterGapH: 2,
  /** 同一個輸入框被多個錨點找到：IoU ≥ mergeIoU 視為同一個 */
  mergeIoU: 0.9,
  /**
   * D5 聊天輸入列（PM 12-19）：多行的框只認「底部固定、旁邊有送出鈕或圖示」的版型，最多 chatMaxLines 行。
   * 只有單行偵測不成立、而且錨點在畫面下半部（chatBottomFrac）時才試。上下邊的搜尋距離 chatSearchH 字高（跳過其他文字框）；
   * 框高 2 字高 ～ chatMaxHeightH 字高，寬 ≥ chatMinWidthH 字高；框下方 chatBelowH 字高內不能有水平重疊的文字框（聊天泡泡下面還有輸入列）。
   */
  chatMaxLines: 3,
  chatBottomFrac: 0.5,
  chatSearchH: 4,
  chatMaxHeightH: 7.5,
  chatMinWidthH: 12,
  chatBelowH: 6,
  /** 換行的文字靠左對齊：每一行的左緣和第一行差 ≤ chatAlignH 字高；行距 ≤ chatLineGapH 字高 */
  chatAlignH: 1,
  chatLineGapH: 1,
  /** 送出圖示：框內文字右邊、或框外右側 sendReachH 字高內，一塊不是文字的墨跡，寬高各 sendMinH ～ sendMaxH 字高、長寬比 ≤ 2、填滿 ≥ sendFill */
  sendReachH: 3,
  sendMinH: 0.8,
  sendMaxH: 2.6,
  sendFill: 0.2,
} as const;

/**
 * 墨跡字高的下限（v1.8b 修正 A，PM 12-31）：只用在「不得小於」的門檻，thInk = max(墨跡高, INK_UNIT_FLOOR × det 框高)，
 * 防止極矮的墨跡（圓點、符號、數字）讓過矮的框通過。null = 不設下限。
 * 0.59 = QA 12-31 全部量測（DPR 1 和 2，去重）的中文墨跡高／det 框高中位數（PM 裁定：中文墨跡高接近真實字高）。
 * 不得超過 0.94（第 46 頁：0.94 × 26 ≤ 32 / 1.3）。
 */
export const INK_UNIT_FLOOR: number | null = 0.59;

/**
 * 下限類門檻的字高單位（修正 A）：墨跡高，不超過 det 框高。
 * det 框上下的留白不固定（QA raw winA 第 46 頁：14 px 的字，det 框 26 px；12-19 的合成測試是 20 px），
 * 用 det 框高時，比字高略高的輸入框（30 ～ 32 px）會被 minHeightH 排除（'size'）。上限類門檻照舊用 det 框高。
 * inkH = null（量不到墨跡）→ det 框高（和 v1.8.1 相同）。floor 預設 INK_UNIT_FLOOR（參數只給測試用）。
 */
export function textUnit(detH: number, inkH: number | null, floor: number | null = INK_UNIT_FLOOR): number {
  if (inkH === null || !(inkH > 0)) return detH;
  return Math.min(detH, floor === null ? inkH : Math.max(inkH, floor * detH));
}

/** 文字的送出鈕（框右側的文字框；整個框的文字完全相同才算） */
const SEND_WORDS = /^(?:送出|傳送|发送|發送|送信|send)$/iu;

const R = INPUT_RECT_RULES;

type Img = { luma: Uint8Array; rgba: Uint8Array; w: number; h: number };

function median(a: number[]): number {
  if (a.length === 0) return NaN;
  const s = [...a].sort((p, q) => p - q);
  return s[s.length >> 1]!;
}

function iou(a: Rect, b: Rect): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const i = ix * iy;
  return i === 0 ? 0 : i / (a.w * a.h + b.w * b.h - i);
}

/** 文字框的中心在長方形裡（左右邊之內、上下邊之內）。 */
function centerInside(b: TextBox, r: Rect): boolean {
  const cx = b.rect.x + b.rect.w / 2, cy = b.rect.y + b.rect.h / 2;
  return cx > r.x && cx < r.x + r.w - 1 && cy > r.y && cy < r.y + r.h - 1;
}

/**
 * 墨跡範圍（v1.8b 修正 A，PM 12-31）：det 框裡真正有字的那幾列。det 框上下的留白不固定（同樣 14 px 的字，det 框 20 ～ 26 px），
 * 所以「字高」改用墨跡高度。底色取 det 框自己那一圈（不取框外那一列：det 框可能緊貼輸入框的邊）。
 * 一列裡和底色差 ≥ 門檻的像素 ≥ 2 個就算有墨跡；橫跨 ≥ lineCover 寬的列是框線或底線，不是字，不算。
 * null = 量不到（框太小、沒有對比）。
 */
export function inkExtent(luma: Uint8Array, W: number, H: number, r: Rect): { top: number; bottom: number; h: number; bg: number } | null {
  const x0 = Math.max(0, Math.floor(r.x)), x1 = Math.min(W - 1, Math.ceil(r.x + r.w) - 1);
  const y0 = Math.max(0, Math.floor(r.y)), y1 = Math.min(H - 1, Math.ceil(r.y + r.h) - 1);
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;
  // 底色：det 框四周那一圈的中位數（det 框在字的外面留白；粗體字可能佔框裡一半以上的像素，所以不用整框的中位數）
  const rim: number[] = [];
  for (let x = x0; x <= x1; x++) rim.push(luma[y0 * W + x]!, luma[y1 * W + x]!);
  for (let y = y0 + 1; y < y1; y++) rim.push(luma[y * W + x0]!, luma[y * W + x1]!);
  const bg = median(rim);
  const px: number[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x += 2) px.push(luma[y * W + x]!);
  const d = px.map((v) => Math.abs(v - bg)).sort((p, q) => p - q);
  const contrast = d[Math.floor(d.length * 0.9)] ?? 0;
  if (contrast < 2 * R.minContrast) return null;
  const t = Math.max(R.minContrast, 0.5 * contrast);
  let top = -1, bottom = -1;
  for (let y = y0; y <= y1; y++) {
    let n = 0;
    for (let x = x0; x <= x1; x++) if (Math.abs(luma[y * W + x]! - bg) >= t) n++;
    if (n < 2 || n >= R.lineCover * (x1 - x0 + 1)) continue;
    if (top < 0) top = y;
    bottom = y;
  }
  return top < 0 ? null : { top, bottom, h: bottom - top + 1, bg };
}

/** 量測用（只在 VITE_PERF_PROBE 建置呼叫）：字的類別代碼，不帶文字。0 中文、1 純小寫拉丁、2 數字、3 其他 */
export function glyphClass(text: string): 0 | 1 | 2 | 3 {
  const s = text.replace(/\s+/g, '');
  if (s === '') return 3;
  if (/^[\p{Script=Han}\u3000-\u303f\uff00-\uffef]+$/u.test(s) && /\p{Script=Han}/u.test(s)) return 0;
  if (/^[a-z.,'’-]+$/.test(s) && /[a-z]/.test(s)) return 1;
  if (/^[0-9.,:/\-]+$/.test(s) && /[0-9]/.test(s)) return 2;
  return 3;
}

/** 量測用：每個 det 框 [類別, det 高, 墨跡高]（取整數；最多 GLYPH_MAX 筆）。只在 VITE_PERF_PROBE 建置呼叫 */
export const GLYPH_MAX = 400;
export function glyphStats(luma: Uint8Array, W: number, H: number, boxes: readonly TextBox[]): number[][] {
  const out: number[][] = [];
  for (const b of boxes) {
    if (out.length >= GLYPH_MAX) break;
    const ink = inkExtent(luma, W, H, b.rect);
    if (ink) out.push([glyphClass(b.text), Math.round(b.rect.h), ink.h]);
  }
  return out;
}

/**
 * 找出畫面上的輸入框。boxes：det 框（含讀不出字的框），座標是分析幀像素。
 * 回傳接受的長方形，以及被排除的候選數量（遙測用，不含文字）。
 * 兩輪（修正 A 第三案，PM 12-31）：
 * - 第一輪 rects／anchors／rejected：v1.8.1 的寫法（字高 = det 框高、從 det 框起算），recall 只用這一輪，結果和 v1.8.1 逐框相同；
 * - 第二輪 ink：第一輪全部跑完之後，才用墨跡單位重試沒找到框的錨點。找到的框標成 inkOnly，不影響第一輪的框數、去重和順序；
 *   超過 opts.inkDeadline 就放棄第二輪（aborted），第一輪照常。
 */
export function detectInputRects(luma: Uint8Array, rgba: Uint8Array, w: number, h: number, boxes: readonly TextBox[], opts: InputRectOpts = {}): InputRectScan {
  const img: Img = { luma, rgba, w, h };
  const rects: InputRect[] = [];
  const rejected: InputRectScan['rejected'] = {};
  let anchors = 0;
  const ink: InkScan = { rects: [], anchors: 0, rejected: {}, aborted: false, ms: { v181: 0, ink: 0 } };
  if (luma.length !== w * h || rgba.length !== w * h * 4) return { rects, anchors, rejected, ink };
  const now = opts.now ?? (() => performance.now());
  /** 量測用（opts.trace）：每個錨點一筆 [det x, y, w, h, 單行的理由代碼, 輪次, 聊天輸入列的理由代碼（−2 = 沒試）, yTop, yBot, xL, xR, 墨跡上緣, 墨跡下緣]（邊是單行那一次量到的），最多 TRACE_MAX 筆 */
  const codeOf = (r: InputRect | InputRectReject | null): number => (r === null ? -1 : typeof r === 'string' ? REASON_CODE[r] : 0);
  const note = (b: TextBox, single: InputRect | InputRectReject | null, pass: 0 | 1, ch: number, t: number[] | undefined): void => {
    if (!opts.trace || !t || opts.trace.length >= TRACE_MAX) return;
    const code = codeOf(single);
    opts.trace.push([Math.round(b.rect.x), Math.round(b.rect.y), Math.round(b.rect.w), Math.round(b.rect.h), code, pass, ch, ...t]);
  };
  const t0 = now();
  for (const b of boxes) {
    if (rects.some((r) => centerInside(b, r))) continue; // 已經在找到的輸入框裡
    const t = opts.trace ? [-1, -1, -1, -1, -1, -1] : undefined;
    let r = fromAnchor(img, b, boxes, false, false, t);
    const single = r;
    let ch = -2;
    // D5：單行不成立時，下半部的錨點再試一次聊天輸入列（null = 不在下半部，保留單行的結果）
    if (typeof r === 'string') {
      const c = fromAnchor(img, b, boxes, true, false);
      ch = codeOf(c);
      if (c !== null) {
        r = c;
      }
    }
    note(b, single, 0, ch, t);
    if (r === null) continue;
    anchors += 1;
    if (typeof r === 'string') {
      rejected[r] = (rejected[r] ?? 0) + 1;
      continue;
    }
    if (rects.some((q) => iou(q, r) >= R.mergeIoU)) continue;
    rects.push(r);
  }
  const t1 = now();
  ink.ms.v181 = t1 - t0;
  for (const b of boxes) {
    if (opts.inkDeadline !== undefined && now() > opts.inkDeadline) {
      ink.aborted = true;
      break;
    }
    if (rects.some((r) => centerInside(b, r)) || ink.rects.some((r) => centerInside(b, r))) continue;
    const t = opts.trace ? [-1, -1, -1, -1, -1, -1] : undefined;
    let r = fromAnchor(img, b, boxes, false, true, t);
    const single = r;
    let ch = -2;
    if (typeof r === 'string') {
      const c = fromAnchor(img, b, boxes, true, true);
      ch = codeOf(c);
      if (c !== null) {
        r = c;
      }
    }
    note(b, single, 1, ch, t);
    if (r === null) continue;
    ink.anchors += 1;
    if (typeof r === 'string') {
      ink.rejected[r] = (ink.rejected[r] ?? 0) + 1;
      continue;
    }
    const found = r;
    if (rects.some((q) => iou(q, found) >= R.mergeIoU) || ink.rects.some((q) => iou(q, found) >= R.mergeIoU)) continue;
    const inside = boxes.filter((q) => centerInside(q, found));
    const textRight = Math.max(...inside.map((q) => q.rect.x + q.rect.w));
    ink.rects.push({ ...found, inkOnly: true, rightPadH: Math.round(((found.x + found.w - textRight) / found.h) * 100) / 100 });
  }
  ink.ms.ink = now() - t1;
  return { rects, anchors, rejected, ink };
}

/**
 * 一個錨點：null = 不能當錨點（太小、貼邊、沒有文字對比；聊天模式還要在畫面下半部）；字串 = 排除原因；否則是找到的輸入框。
 * chat = D5 聊天輸入列：上下邊找得比較遠、跳過其他文字框；內容要 2 ～ 3 行靠左的文字；框要在底部、旁邊有送出鈕或圖示。
 */
function fromAnchor(img: Img, b: TextBox, boxes: readonly TextBox[], chat: boolean, inkUnit: boolean, tr?: number[]): InputRect | InputRectReject | null {
  const { luma, w: W, h: H } = img;
  const L = (x: number, y: number): number => luma[y * W + x]!;
  const th = Math.round(b.rect.h);
  const x0 = Math.floor(b.rect.x), x1 = Math.ceil(b.rect.x + b.rect.w) - 1;
  const dy0 = Math.floor(b.rect.y), dy1 = Math.ceil(b.rect.y + b.rect.h) - 1;
  if (th < 6 || x1 - x0 < 2 || x0 < 2 || dy0 < 3 || x1 > W - 3 || dy1 > H - 4) return null;
  if (chat && dy1 < R.chatBottomFrac * H) return null;
  // 修正 A（PM 12-31），只在第二輪（inkUnit）：真實字高在墨跡高和 det 框高之間。「不得大於」的門檻（搜尋距離、最高、間距、內距上限…）照舊乘 th（det 框高）；
  // 「不得小於」的門檻（minHeightH、聊天框最矮與最窄、minInnerPadH）改乘 thInk（墨跡高，textUnit）；文字的上下緣改用墨跡的上下緣（det 框的留白可能壓到輸入框的邊）。
  // 第一輪（!inkUnit）：thInk = th、上下緣 = det 框，和 v1.8.1 逐行相同。第二輪量不到墨跡時結果和第一輪相同，直接跳過。
  const ink = inkUnit ? inkExtent(luma, W, H, b.rect) : null;
  if (inkUnit && !ink) return null;
  const thInk = ink ? textUnit(th, ink.h) : th;
  const y0 = ink ? ink.top : dy0, y1 = ink ? ink.bottom : dy1;
  if (tr) { tr[4] = ink ? ink.top : -1; tr[5] = ink ? ink.bottom : -1; }

  // 內部底色：緊貼文字上下的那一列（輸入框的內距）
  const pad: number[] = [];
  for (let x = x0; x <= x1; x++) pad.push(L(x, y0 - 1), L(x, y1 + 1));
  const bgIn = median(pad);
  const diffs: number[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x += 2) diffs.push(Math.abs(L(x, y) - bgIn));
  diffs.sort((p, q) => p - q);
  const textContrast = diffs[Math.floor(diffs.length * 0.9)] ?? 0;
  if (textContrast < 2 * R.minContrast) return null;
  const T = Math.max(R.minContrast, Math.min(R.maxContrast, R.contrastFrac * textContrast));
  const off = (x: number, y: number): boolean => Math.abs(L(x, y) - bgIn) >= T;

  // 1. 上下邊：文字框寬度內 5 條垂直掃描線，往外找第一個不是內部底色的像素，5 條要一致（差 ≤ 1）
  // 聊天模式：其他行的文字不是邊，掃描時跳過附近文字框（外擴 1 px）裡的像素
  const reach = Math.ceil((chat ? R.chatSearchH : R.vSearchH) * th);
  const near = chat ? boxes.filter((q) => q !== b && q.rect.x <= x1 + 1 && q.rect.x + q.rect.w >= x0 - 1 && q.rect.y <= dy1 + reach && q.rect.y + q.rect.h >= dy0 - reach) : [];
  const inText = (x: number, y: number): boolean => near.some((q) => x >= q.rect.x - 1 && x <= q.rect.x + q.rect.w && y >= q.rect.y - 1 && y <= q.rect.y + q.rect.h);
  const xs = [1, 2, 3, 4, 5].map((i) => Math.round(x0 + ((x1 - x0) * i) / 6));
  const scan = (dir: -1 | 1): number | null => {
    const hits: number[] = [];
    for (const x of xs) {
      let hit = -1;
      // 從墨跡上下緣往外掃，最遠到 det 框上下緣外 reach 列（和 v1.8.1 同一個外界）：多掃的只有 det 框自己的留白
      for (let k = 1, kMax = reach + (dir < 0 ? y0 - dy0 : dy1 - y1); k <= kMax; k++) {
        const y = dir < 0 ? y0 - k : y1 + k;
        if (y < 1 || y > H - 2) break;
        if (chat && inText(x, y)) continue;
        if (off(x, y)) {
          hit = y;
          break;
        }
      }
      if (hit < 0) return null;
      hits.push(hit);
    }
    if (Math.max(...hits) - Math.min(...hits) > 1) return null;
    return dir < 0 ? Math.min(...hits) : Math.max(...hits);
  };
  const yTop = scan(-1), yBot = scan(1);
  if (tr) { tr[0] = yTop ?? -1; tr[1] = yBot ?? -1; }
  if (yTop === null || yBot === null) return 'noEdges';
  const fh = yBot - yTop + 1;

  // 2. 左右邊：中間一段（中心 ± 10% 框高）每一列都不是內部底色的欄。跳過其他文字框蓋住的欄（字的筆畫不是邊）
  const cy = Math.round((yTop + yBot) / 2);
  const m = Math.max(2, Math.round(0.1 * fh));
  const band = (b2: TextBox): boolean => b2.rect.y < cy + m && b2.rect.y + b2.rect.h > cy - m;
  const others = boxes.filter((q) => q !== b && band(q));
  const covered = (x: number): boolean => others.some((q) => x >= Math.floor(q.rect.x) && x <= Math.ceil(q.rect.x + q.rect.w) - 1);
  const isSide = (x: number): boolean => {
    if (covered(x)) return false;
    let n = 0;
    for (let y = cy - m; y <= cy + m; y++) if (off(x, y)) n++;
    return n >= R.lineCover * (2 * m + 1);
  };
  // 框裡的圖示（搜尋鏡、眼睛、清除鈕；不是 det 框）：比框線寬（> maxSideW）、不超過 maxIconH 字高，
  // 前後都回到內部底色，而且上下邊內側一列都是內部底色（碰不到上下邊）→ 跳過，繼續找真正的邊。
  // 兩個填色框之間的空隙會碰到上下邊內側，所以照樣當成邊。
  const iconCap = Math.ceil((chat ? R.sendMaxH : R.maxIconH) * th);
  // 從中間那一列沿著墨跡往上（ydir -1）或往下走：下一列在這一段左右各 2 px 內有墨跡就接著走（容許斷 1 列），
  // 走得到上下邊內側 2 列 = 接到框的上下邊（直的框線、圓角的弧線都會接上；游標走不到）
  const reachesEdge = (a0: number, b0: number, ydir: -1 | 1): boolean => {
    let a = a0, b = b0, gap = 0;
    const stop = ydir < 0 ? yTop + 2 : yBot - 2;
    for (let y = cy + ydir; ydir < 0 ? y >= stop : y <= stop; y += ydir) {
      let na = -1, nb = -1;
      for (let xx = Math.max(0, a - 2); xx <= Math.min(W - 1, b + 2); xx++) if (off(xx, y)) { if (na < 0) na = xx; nb = xx; }
      if (na < 0) {
        if (++gap > 1) return false;
        continue;
      }
      gap = 0;
      while (na > 0 && nb - na < fh && off(na - 1, y)) na--;
      while (nb < W - 1 && nb - na < fh && off(nb + 1, y)) nb++;
      a = na; b = nb;
    }
    return true;
  };
  const findSide =(from: number, dir: 1 | -1, lim: number): number => {
    for (let x = from; dir > 0 ? x <= lim : x >= lim; x += dir) {
      if (!isSide(x)) continue;
      let k = 0;
      while (k <= iconCap && (dir > 0 ? x + k * dir <= lim : x + k * dir >= lim) && isSide(x + k * dir)) k++;
      const end = x + k * dir;
      let icon = k > R.maxSideW && k <= iconCap && (dir > 0 ? end <= lim : end >= lim);
      for (let j = 0; icon && j < k; j++) icon = !off(x + j * dir, yTop + 2) && !off(x + j * dir, yBot - 2);
      // 游標（caretReachH）：緊貼文字的細直線，沿著墨跡往上、往下都走不到上下邊 → 不是邊
      const lo = Math.min(x, end - dir), hi = Math.max(x, end - dir);
      const caret = !icon && k <= R.maxSideW && (dir > 0 ? x - x1 : x0 - x) <= R.caretReachH * th && !reachesEdge(lo, hi, -1) && !reachesEdge(lo, hi, 1);
      if (!icon && !caret) return x;
      x = end - dir;
    }
    return -1;
  };
  const xL = findSide(x0 - 1, -1, Math.max(1, x0 - Math.ceil(R.leftSearchH * th)));
  if (tr) tr[2] = xL;
  if (xL < 0) return 'notClosed';
  const xR = findSide(x1 + 1, 1, Math.min(W - 2, x0 + Math.floor(R.maxWidthFrac * W)));
  if (tr) tr[3] = xR;
  if (xR < 0) return 'notClosed';
  const fw = xR - xL + 1;

  // 3. 上下邊閉合：扣掉圓角（半徑 ≤ 框高／2），直線段的 85% 是邊（容許上下 1 px 的反鋸齒）
  const r0 = Math.min(Math.floor(fh / 2), Math.floor(fw / 2) - 1);
  const edgeCover = (y: number): number => {
    let n = 0, t = 0;
    for (let x = xL + r0; x <= xR - r0; x++) {
      t++;
      if (off(x, y) || off(x, y - 1) || off(x, y + 1)) n++;
    }
    return t === 0 ? 0 : n / t;
  };
  if (edgeCover(yTop) < R.lineCover || edgeCover(yBot) < R.lineCover) return 'notClosed';

  // 4. 孤立：表格格線會穿過角，或緊貼平行線；填色帶要檢查斑馬紋
  const outside = L(Math.max(0, xL - 3), cy);
  const kind: InputRect['kind'] = Math.abs(outside - bgIn) < T ? 'outline' : 'filled';
  if (kind === 'outline') {
    const lineOut = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && off(x, y);
    // 粗邊（修正 A，只在墨跡那一輪，PM 12-31；QA 第 46 頁：聚焦的底線 2 px 疊在 1.5 px 框線上，底邊 3 列）：
    // 和邊相連、整條都是墨跡的列（欄），最多往外 thickEdge 列，算同一條邊；中間隔著底色的才是平行線。第一輪 eT…eR = 量到的邊，和 v1.8.1 相同
    const fullRow = (y: number): boolean => {
      if (y < 0 || y >= H) return false;
      let n = 0;
      for (let x = xL + r0; x <= xR - r0; x++) if (off(x, y)) n++;
      return n >= R.lineCover * Math.max(1, xR - xL - 2 * r0 + 1);
    };
    const fullCol = (x: number): boolean => {
      if (x < 0 || x >= W) return false;
      let n = 0;
      for (let y = cy - m; y <= cy + m; y++) if (off(x, y)) n++;
      return n >= R.lineCover * (2 * m + 1);
    };
    let eT = yTop, eB = yBot, eL = xL, eR = xR;
    if (inkUnit) {
      while (eT > yTop - R.thickEdge && fullRow(eT - 1)) eT--;
      while (eB < yBot + R.thickEdge && fullRow(eB + 1)) eB++;
      while (eL > xL - R.thickEdge && fullCol(eL - 1)) eL--;
      while (eR < xR + R.thickEdge && fullCol(eR + 1)) eR++;
    }
    // 線穿過角：上下邊往左右延伸、左右邊往上下延伸
    if (lineOut(eL - 3, yTop) || lineOut(eR + 3, yTop) || lineOut(eL - 3, yBot) || lineOut(eR + 3, yBot)) return 'grid';
    if (lineOut(xL, eT - 3) || lineOut(xR, eT - 3) || lineOut(xL, eB + 3) || lineOut(xR, eB + 3)) return 'grid';
    // 緊貼的平行線（相鄰的格子或雙線）
    for (const y of [eT - 2, eT - 3, eT - 4, eB + 2, eB + 3, eB + 4]) {
      if (y < 0 || y >= H) continue;
      let n = 0;
      for (let x = xL + r0; x <= xR - r0; x++) if (off(x, y)) n++;
      if (n >= R.lineCover * Math.max(1, xR - xL - 2 * r0 + 1)) return 'grid';
    }
  } else {
    // 斑馬紋：大約一個框高之外，又有一條同樣底色、同樣寬度的帶
    // 例外（labelAlignH、minInnerPadH）：兩條帶之間是貼齊框外緣的標籤、框裡的字有內距 → 上下排列的表單欄位，這一側不算
    const labelBetween = (dir: -1 | 1, k: number): boolean => {
      if (x0 - xL < R.minInnerPadH * thInk) return false;
      const lo = dir < 0 ? yTop - k : yBot + 1, hi = dir < 0 ? yTop - 1 : yBot + k;
      const tol = Math.max(2, R.labelAlignH * th);
      return boxes.some((q) => q !== b && q.rect.y >= lo && q.rect.y + q.rect.h <= hi + 1 && Math.abs(q.rect.x - xL) <= tol && q.rect.x + q.rect.w <= xR);
    };
    for (const dir of [-1, 1] as const) {
      for (let k = Math.round(fh * 0.8); k <= Math.round(fh * 1.25); k++) {
        const y = dir < 0 ? yTop - k : yBot + k;
        if (y < 0 || y >= H) continue;
        let n = 0, t = 0;
        for (let x = xL + 2; x <= xR - 2; x += 2) {
          t++;
          if (Math.abs(L(x, y) - bgIn) <= T / 2) n++;
        }
        if (t > 0 && n / t >= R.lineCover && Math.abs(L(Math.max(0, xL - 3), y) - outside) < T) {
          if (labelBetween(dir, k)) break;
          return 'grid';
        }
      }
    }
  }

  // 5. 尺寸（聊天模式：2 字高以上、最多 chatMaxHeightH 字高，而且夠寬）
  if (chat ? fh < 2 * thInk || fh > R.chatMaxHeightH * th || fw < R.chatMinWidthH * thInk || fw > R.maxWidthFrac * W : fh < R.minHeightH * thInk || fh > R.maxHeightH * th || fw < R.minAspect * fh || fw > R.maxWidthFrac * W) return 'size';
  const rect: Rect = { x: xL, y: yTop, w: fw, h: fh };

  // 6. 內容：單行、一群連續的文字（聊天模式：2 ～ chatMaxLines 行、靠左換行、行距緊）
  const inside = boxes.filter((q) => centerInside(q, rect));
  const overlapV = (p: TextBox, q: TextBox): number => Math.min(p.rect.y + p.rect.h, q.rect.y + q.rect.h) - Math.max(p.rect.y, q.rect.y);
  const sorted = [...inside].sort((p, q) => p.rect.x - q.rect.x);
  /** 每一行的左右範圍（聊天模式）；單行時就是 sorted 的範圍 */
  const rows: { x0: number; x1: number; y0: number; y1: number }[] = [];
  if (!chat) {
    if (inside.some((q) => overlapV(q, b) < 0.5 * Math.min(q.rect.h, b.rect.h))) return 'lines';
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i]!.rect.x - (sorted[i - 1]!.rect.x + sorted[i - 1]!.rect.w);
      if (gap > R.clusterGapH * th) return 'lines';
    }
  } else {
    for (const q of [...inside].sort((p, s) => p.rect.y - s.rect.y)) {
      const row = rows.find((r) => Math.min(r.y1, q.rect.y + q.rect.h) - Math.max(r.y0, q.rect.y) >= 0.5 * Math.min(r.y1 - r.y0, q.rect.h));
      if (row) {
        row.x0 = Math.min(row.x0, q.rect.x);
        row.x1 = Math.max(row.x1, q.rect.x + q.rect.w);
        row.y0 = Math.min(row.y0, q.rect.y);
        row.y1 = Math.max(row.y1, q.rect.y + q.rect.h);
      } else rows.push({ x0: q.rect.x, x1: q.rect.x + q.rect.w, y0: q.rect.y, y1: q.rect.y + q.rect.h });
    }
    if (rows.length < 2 || rows.length > R.chatMaxLines) return 'lines';
    rows.sort((p, q) => p.y0 - q.y0);
    for (let i = 1; i < rows.length; i++) {
      if (Math.abs(rows[i]!.x0 - rows[0]!.x0) > R.chatAlignH * th) return 'lines';
      if (rows[i]!.y0 - rows[i - 1]!.y1 > R.chatLineGapH * th) return 'lines';
    }
  }

  // 7. 內部底色彩度（彩色填滿的是按鈕）
  const chroma: number[] = [];
  for (let x = x0; x <= x1; x++)
    for (const y of [y0 - 1, y1 + 1]) {
      const j = (y * W + x) * 4;
      const c = [img.rgba[j]!, img.rgba[j + 1]!, img.rgba[j + 2]!];
      chroma.push(Math.max(...c) - Math.min(...c));
    }
  if (median(chroma) > R.maxChroma) return 'chroma';

  // 8. 靠左，不置中（聊天模式看最短的一行：靠左換行的最後一行右邊空很多，置中的泡泡每一行都置中）
  const minX = Math.min(...sorted.map((q) => q.rect.x));
  const textRight = Math.max(...sorted.map((q) => q.rect.x + q.rect.w));
  const maxX = chat ? Math.min(...rows.map((r) => r.x1)) : textRight;
  const leftPad = minX - xL, rightPad = xR + 1 - maxX;
  if (leftPad > R.maxLeftPadH * th) return 'centered';
  if (Math.abs(leftPad - rightPad) <= R.centeredTol * fw && leftPad >= 0.5 * th) return 'centered';

  // 9. 內部均勻（扣掉文字框，外擴 1 px）
  let uni = 0, tot = 0;
  for (let y = yTop + 2; y <= yBot - 2; y += 2)
    for (let x = xL + 2; x <= xR - 2; x += 2) {
      if (inside.some((q) => x >= q.rect.x - 1 && x <= q.rect.x + q.rect.w && y >= q.rect.y - 1 && y <= q.rect.y + q.rect.h)) continue;
      tot++;
      if (Math.abs(L(x, y) - bgIn) <= R.uniformTol) uni++;
    }
  if (tot > 0 && uni / tot < R.uniformFrac) return 'interior';

  if (chat) {
    // 10. 底部固定：框下方 chatBelowH 字高內沒有水平重疊的文字框（聊天泡泡下面還有別的泡泡或輸入列）
    const below = boxes.some((q) => !inside.includes(q) && q.rect.y >= yBot - 1 && q.rect.y <= yBot + R.chatBelowH * th && Math.min(q.rect.x + q.rect.w, xR) - Math.max(q.rect.x, xL) > 0.3 * Math.min(q.rect.w, fw));
    if (below) return 'notBottom';
    // 11. 送出鈕：文字的送出鈕，或框內文字右邊／框外右側的一塊圖示
    if (!hasSend(img, boxes, { x: xL, y: yTop, w: fw, h: fh }, textRight, th, bgIn, T)) return 'noSend';
  }

  return { ...rect, kind };
}

/**
 * D5 送出鈕：
 * - 框外右側 sendReachH 字高內（或框內），有一個文字完全是送出字樣的文字框；或
 * - 框內文字右邊（底色 = 內部底色）、或框外右側（底色 = 框外上方那一列），有一塊不是文字的墨跡：
 *   外接框寬高各 sendMinH ～ sendMaxH 字高、長寬比 ≤ 2、墨跡佔外接框 ≥ sendFill，而且碰不到搜尋範圍的上下緣（線條會碰到）。
 */
function hasSend(img: Img, boxes: readonly TextBox[], r: Rect, textRight: number, th: number, bgIn: number, T: number): boolean {
  const { luma, w: W, h: H } = img;
  const xR = r.x + r.w - 1, yTop = r.y, yBot = r.y + r.h - 1;
  const reach = Math.ceil(R.sendReachH * th);
  const words = boxes.filter((q) => q.rect.x >= textRight && q.rect.x <= xR + reach && q.rect.y + q.rect.h / 2 > yTop && q.rect.y + q.rect.h / 2 < yBot);
  if (words.some((q) => SEND_WORDS.test(q.text.trim()))) return true;
  const ok = (v: number) => v >= R.sendMinH * th && v <= R.sendMaxH * th;
  /** 搜尋範圍裡的墨跡（和底色差 ≥ T、不在文字框裡）分成 8 連通的塊；碰到範圍邊緣的塊（框的圓角、邊線）不算 */
  const blob = (xa: number, xb: number, ya: number, yb: number, bg: number): boolean => {
    xa = Math.max(0, xa);
    xb = Math.min(W - 1, xb);
    ya = Math.max(0, ya);
    yb = Math.min(H - 1, yb);
    const rw = xb - xa + 1, rh = yb - ya + 1;
    if (rw < R.sendMinH * th || rh < R.sendMinH * th) return false;
    const near = boxes.filter((q) => q.rect.x - 1 <= xb && q.rect.x + q.rect.w >= xa && q.rect.y - 1 <= yb && q.rect.y + q.rect.h >= ya);
    const ink = new Uint8Array(rw * rh);
    for (let y = ya; y <= yb; y++)
      for (let x = xa; x <= xb; x++)
        if (Math.abs(luma[y * W + x]! - bg) >= T && !near.some((q) => x >= q.rect.x - 1 && x <= q.rect.x + q.rect.w && y >= q.rect.y - 1 && y <= q.rect.y + q.rect.h)) ink[(y - ya) * rw + (x - xa)] = 1;
    const seen = new Uint8Array(rw * rh);
    const stack: number[] = [];
    for (let i = 0; i < ink.length; i++) {
      if (!ink[i] || seen[i]) continue;
      let n = 0, bx0 = rw, bx1 = -1, by0 = rh, by1 = -1;
      seen[i] = 1;
      stack.push(i);
      while (stack.length) {
        const j = stack.pop()!;
        const x = j % rw, y = (j - x) / rw;
        n++;
        bx0 = Math.min(bx0, x);
        bx1 = Math.max(bx1, x);
        by0 = Math.min(by0, y);
        by1 = Math.max(by1, y);
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= rw || ny >= rh) continue;
            const k = ny * rw + nx;
            if (ink[k] && !seen[k]) {
              seen[k] = 1;
              stack.push(k);
            }
          }
      }
      if (bx0 === 0 || by0 === 0 || bx1 === rw - 1 || by1 === rh - 1) continue;
      const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1;
      if (ok(bw) && ok(bh) && Math.max(bw, bh) <= 2 * Math.min(bw, bh) && n >= R.sendFill * bw * bh) return true;
    }
    return false;
  };
  // 框內：文字右邊到右邊框內側
  if (blob(Math.ceil(textRight) + Math.round(0.3 * th), xR - 3, yTop + 2, yBot - 2, bgIn)) return true;
  // 框外右側：底色取框外上方那一列
  const bgOut = luma[Math.max(0, yTop - 3) * W + Math.min(W - 1, xR + 3)]!;
  return blob(xR + 3, xR + reach, yTop - 1, yBot + 1, bgOut);
}
