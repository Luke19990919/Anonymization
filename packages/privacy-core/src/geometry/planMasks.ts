import type { Candidate, Category, FrameSize, MaskRect, Rect, TextBox, TextSpan } from '../types.js';
import { CATEGORIES } from '../types.js';
import { type InkStatus, refineToInk, resolveSpanCut, resolveThreshold, validateLuma } from './ink.js';

/**
 * 遮罩幾何規格（architecture-v0.2 §8、contracts §2）
 *
 * 1. 1pt = dpiScale × 96/72 實體像素；每側外擴 pad = 1pt（寬高總外擴 2pt）。
 * 2. 保守取整：x0 = floor(x − pad)、y0 = floor(y − pad)、x1 = ceil(x + w + pad)、y1 = ceil(y + h + pad)。
 *    因此每側實際外擴 e 滿足 pad ≤ e < pad + 1px（取整誤差至多一個實體像素）。
 *    浮點誤差：與整數相差 ≤ SNAP_EPSILON 的值先吸附到該整數，避免 99.9999999 被 floor 成 99。
 * 3. 不得變成每側 2pt：要求 pad ≥ 1px（即 dpiScale ≥ MIN_DPI_SCALE），此時 pad + 1 ≤ 2·pad。
 * 4. 每個遮罩先夾在影格 [0,width)×[0,height) 內，面積為 0 者丟棄（完全在影格外）。
 * 5. 合併（contracts v0.10）：draft 依正面積重疊（只碰邊不算）的連通關係分群，每群輸出「群內矩形的聯集」，
 *    拆成互不重疊的帶狀矩形（依 y 邊界切帶，帶內 x 區間取聯集、碰邊接起來；上下相鄰、區間相同的帶合成一塊）。
 *    每塊的 sourceBoxIds、categories 都是整群的值。某群的塊數 > MERGE_PIECE_CAP × 群內項目數 → 那一群換成
 *    一個外接矩形，再和其他項目**重新分群**，重複到沒有任何一群退回（每次項目數至少少 1，一定會停）。
 *    停下時各群兩兩不重疊，所以輸出互不重疊；覆蓋的像素 ⊇ 所有 draft 的聯集。
 *    所有 draft 都是整數矩形（第 2 點、clamp 在整數影格內），帶的切線取自 draft 的邊，所以輸出也都是整數；
 *    輸出前再檢查一次，不是整數就丟出 NON_INTEGER_MASK（不取整放行）。
 * 6. 輸出依 (y, x, sourceBoxId) 排序；sourceBoxIds 依字典序，categories 依 CATEGORIES 順序。
 * 7. span（contracts v0.5）：候選帶 span 且文字框有完整覆蓋該範圍的字元幾何時，來源矩形改為
 *    「與 span 有交集的字元框」的外接矩形（跨邊界的字素叢集整個納入）；否則退回整個文字框。
 *    退回條件：span 非整數、start ≥ end、超出 text.length（UTF-16）；沒有 chars；chars 有不合法元素；
 *    chars 未連續覆蓋 [start, end)。退回不丟錯（保守：多遮不漏遮）。
 * 8. 墨水校正（contracts v0.8、ADR-010）：planMasks 的第 5 個參數 ink 帶分析影格的灰階影像。
 *    - 文字框沒有 inkStatus 時，先以 refineToInk 校正（已有 inkStatus 者直接使用 box.rect）。
 *    - span 只遮值，必須同時滿足：有 ink、校正結果 OK、字元幾何合法（第 7 點），而且每個需要的切點
 *      都在 resolveSpanCut 驗證過的背景縫隙上。來源矩形 = [起切點, 迄切點) × 校正後框的整個高度。
 *    - 任一條件不成立 → 遮整個（校正後的）框。沒有 ink 時 span 一律遮整個框（NO_INK_EVIDENCE）：
 *      OCR 字元框本身不可信（ADR-010），不能單獨決定切點。
 */

export { SNAP_EPSILON } from './constants.js';
import { SNAP_EPSILON } from './constants.js';
/** pad = dpiScale×4/3 ≥ 1px ⇔ dpiScale ≥ 0.75。 */
export const MIN_DPI_SCALE = 0.75;
export const MAX_DPI_SCALE = 8;

export class MaskPlanningError extends Error {
  constructor(
    readonly code:
      | 'INVALID_DPI'
      | 'INVALID_FRAME'
      | 'INVALID_RECT'
      | 'INVALID_INK'
      | 'NON_INTEGER_MASK'
      | 'DUPLICATE_BOX_ID'
      | 'UNLOCATABLE_CANDIDATE',
    message: string,
  ) {
    super(message);
    this.name = 'MaskPlanningError';
  }
}

/** 候選找不到對應文字框：無法定位，不可放行。 */
export class UnlocatableCandidateError extends MaskPlanningError {
  constructor(readonly boxId: string) {
    super('UNLOCATABLE_CANDIDATE', `candidate references unknown box "${boxId}"`);
    this.name = 'UnlocatableCandidateError';
  }
}

/** 1pt 對應的實體像素數。 */
export function pxPerPt(dpiScale: number): number {
  assertDpi(dpiScale);
  return (dpiScale * 96) / 72;
}

function assertDpi(dpiScale: number): void {
  if (!Number.isFinite(dpiScale) || dpiScale < MIN_DPI_SCALE || dpiScale > MAX_DPI_SCALE) {
    throw new MaskPlanningError(
      'INVALID_DPI',
      `dpiScale must be within [${MIN_DPI_SCALE}, ${MAX_DPI_SCALE}], got ${dpiScale}`,
    );
  }
}

function assertRect(r: Rect, label: string): void {
  const ok =
    Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h) && r.w >= 0 && r.h >= 0;
  if (!ok) throw new MaskPlanningError('INVALID_RECT', `invalid rect for ${label}: ${JSON.stringify(r)}`);
}

function assertFrame(f: FrameSize): void {
  if (!Number.isInteger(f.width) || !Number.isInteger(f.height) || f.width <= 0 || f.height <= 0) {
    throw new MaskPlanningError('INVALID_FRAME', `invalid frame size: ${JSON.stringify(f)}`);
  }
}

function snap(v: number): number {
  const r = Math.round(v);
  return Math.abs(v - r) <= SNAP_EPSILON ? r : v;
}

const floorS = (v: number): number => Math.floor(snap(v));
const ceilS = (v: number): number => Math.ceil(snap(v));

export type SourceRegion = {
  /** 外擴前的來源矩形（整個文字框或 span 的字元外接矩形）。 */
  rect: Rect;
  /** 'span'：只遮 span；'box'：遮整個框（沒有 span 或退回）。 */
  mode: 'span' | 'box';
  /** mode 為 'span' 時，實際納入的字元範圍（已擴到完整字素叢集）。 */
  range?: TextSpan;
  /** 有 span 但退回整框的原因。 */
  fallback?: SpanFallback;
};

export type SpanFallback =
  | 'INVALID_SPAN'
  | 'NO_CHAR_GEOMETRY'
  | 'INVALID_CHAR_GEOMETRY'
  | 'SPAN_NOT_COVERED'
  /** planMasks 沒有收到灰階影像，無法驗證切點（v0.8）。 */
  | 'NO_INK_EVIDENCE'
  /** 文字框墨水校正失敗（v0.8）。 */
  | 'INK_UNRESOLVED'
  /** 標籤與值之間找不到可驗證的背景縫隙（v0.8）。 */
  | 'NO_BACKGROUND_GAP';

/** planMasks 的墨水校正輸入（contracts v0.8）。luma 長度必須等於 frame.width × frame.height。 */
export type InkContext = { luma: Uint8Array; threshold?: number };

/** 校正後的文字框（planMasks 內部與 resolveInkSourceRegion 使用）。 */
export type RefinedBox = { rect: Rect; status: InkStatus | undefined };

/**
 * 依墨水證據決定候選的來源區域（contracts v0.8）。box 為原始 TextBox（text、chars），refined 為校正後的框。
 * 回傳的 rect 一律以校正後的框為準。
 */
export function resolveInkSourceRegion(
  box: TextBox,
  refined: RefinedBox,
  span: TextSpan | undefined,
  ink: InkContext | undefined,
  frame: FrameSize,
): SourceRegion {
  const whole = (fallback?: SpanFallback): SourceRegion =>
    fallback ? { rect: refined.rect, mode: 'box', fallback } : { rect: refined.rect, mode: 'box' };
  if (span === undefined) return whole();
  const est = resolveSourceRegion(box, span);
  if (est.mode === 'box' || !est.range) return whole(est.fallback);
  if (!ink) return whole('NO_INK_EVIDENCE');
  if (refined.status !== 'OK') return whole('INK_UNRESOLVED');

  const len = box.text.length;
  const { start, end } = est.range;
  if (start === 0 && end === len) return whole();
  const chars = box.chars ?? [];
  const spanL = est.rect.x;
  const spanR = est.rect.x + est.rect.w;
  const opts = ink.threshold === undefined ? {} : { threshold: ink.threshold };
  const r = refined.rect;
  let x0 = r.x;
  let x1 = r.x + r.w;
  if (start > 0) {
    const prev = chars.filter((c) => c.end <= start);
    const approx = prev.length ? (Math.max(...prev.map((c) => c.rect.x + c.rect.w)) + spanL) / 2 : spanL;
    const cut = resolveSpanCut(r, ink.luma, frame, approx, 'start', opts);
    if (!cut) return whole('NO_BACKGROUND_GAP');
    x0 = cut.x;
  }
  if (end < len) {
    const next = chars.filter((c) => c.start >= end);
    const approx = next.length ? (Math.min(...next.map((c) => c.rect.x)) + spanR) / 2 : spanR;
    const cut = resolveSpanCut(r, ink.luma, frame, approx, 'end', opts);
    if (!cut) return whole('NO_BACKGROUND_GAP');
    x1 = cut.x;
  }
  if (x1 <= x0) return whole('NO_BACKGROUND_GAP');
  return { rect: { x: x0, y: r.y, w: x1 - x0, h: r.h }, mode: 'span', range: est.range };
}

const isIdx = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const rectOk = (r: Rect | undefined): r is Rect =>
  !!r && Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h) && r.w >= 0 && r.h >= 0;

/** 決定候選要遮的來源矩形（未外擴）。box.rect 須已驗證。 */
export function resolveSourceRegion(box: TextBox, span: TextSpan | undefined): SourceRegion {
  const whole = (fallback?: SourceRegion['fallback']): SourceRegion =>
    fallback ? { rect: box.rect, mode: 'box', fallback } : { rect: box.rect, mode: 'box' };
  if (span === undefined) return whole();
  const len = box.text.length;
  if (!isIdx(span.start) || !isIdx(span.end) || span.start >= span.end || span.end > len) return whole('INVALID_SPAN');
  const chars = box.chars;
  if (!chars || chars.length === 0) return whole('NO_CHAR_GEOMETRY');
  for (const c of chars) {
    if (!isIdx(c.start) || !isIdx(c.end) || c.start >= c.end || c.end > len || !rectOk(c.rect)) {
      return whole('INVALID_CHAR_GEOMETRY');
    }
  }
  const hits = chars.filter((c) => c.start < span.end && span.start < c.end).sort((a, b) => a.start - b.start || a.end - b.end);
  // 必須連續覆蓋 [span.start, span.end)
  let covered = span.start;
  for (const c of hits) {
    if (c.start > covered) break;
    covered = Math.max(covered, c.end);
  }
  if (hits.length === 0 || hits[0]!.start > span.start || covered < span.end) return whole('SPAN_NOT_COVERED');
  let u = hits[0]!.rect;
  for (const c of hits.slice(1)) u = unionRect(u, c.rect);
  const range = { start: Math.min(...hits.map((c) => c.start)), end: Math.max(...hits.map((c) => c.end)) };
  return { rect: u, mode: 'span', range };
}

/** 單一文字框外擴後的遮罩（未夾邊界）。 */
export function expandRect(rect: Rect, dpiScale: number): Rect {
  assertRect(rect, 'expandRect');
  const pad = pxPerPt(dpiScale);
  const x0 = floorS(rect.x - pad);
  const y0 = floorS(rect.y - pad);
  const x1 = ceilS(rect.x + rect.w + pad);
  const y1 = ceilS(rect.y + rect.h + pad);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * 驗證用的上下界（未夾邊界、浮點）：
 * - required：完整覆蓋所需的最小區域（原框每側外擴 pad）。
 * - limit：尺寸上限（原框每側外擴 pad + 1px，取整誤差）。合法遮罩必須嚴格小於 limit 的外緣。
 */
export function coverageBounds(rect: Rect, dpiScale: number): { required: Rect; limit: Rect; pad: number } {
  assertRect(rect, 'coverageBounds');
  const pad = pxPerPt(dpiScale);
  const grow = (p: number): Rect => ({ x: rect.x - p, y: rect.y - p, w: rect.w + 2 * p, h: rect.h + 2 * p });
  return { required: grow(pad), limit: grow(pad + 1), pad };
}

export function clampRect(r: Rect, frame: FrameSize): Rect | null {
  const x0 = Math.max(0, r.x);
  const y0 = Math.max(0, r.y);
  const x1 = Math.min(frame.width, r.x + r.w);
  const y1 = Math.min(frame.height, r.y + r.h);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** 正面積交集（只碰邊不算重疊）。 */
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function unionRect(a: Rect, b: Rect): Rect {
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.w, b.x + b.w);
  const y1 = Math.max(a.y + a.h, b.y + b.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

type Draft = { rect: Rect; ids: Set<string>; cats: Set<Category> };

/** 合併上限：某群拆出的塊數 > 這個倍數 × 群內項目數時，那一群退回外接矩形（contracts v0.10，暫定）。 */
export const MERGE_PIECE_CAP = 4;

/** 矩形聯集拆成互不重疊的帶狀矩形（contracts v0.10 第 1 點）。輸入是整數矩形時，輸出也是。 */
export function unionPieces(rects: readonly Rect[]): Rect[] {
  const ys = [...new Set(rects.flatMap((r) => [r.y, r.y + r.h]))].sort((a, b) => a - b);
  // 掃描線：依 y 排序，每個帶只看跨過它的矩形（輸出和逐帶 filter 全部矩形完全相同）
  const byY = rects.slice().sort((a, b) => a.y - b.y);
  let nextIn = 0;
  let active: Rect[] = [];
  const out: Rect[] = [];
  let open = new Map<string, Rect>();
  for (let i = 0; i + 1 < ys.length; i++) {
    const y0 = ys[i]!;
    const y1 = ys[i + 1]!;
    while (nextIn < byY.length && byY[nextIn]!.y < y1) active.push(byY[nextIn++]!);
    active = active.filter((r) => r.y + r.h > y0);
    const iv = active.map((r): [number, number] => [r.x, r.x + r.w]).sort((p, q) => p[0] - q[0]);
    const runs: Array<[number, number]> = [];
    for (const [x0, x1] of iv) {
      const last = runs[runs.length - 1];
      if (last && x0 <= last[1]) last[1] = Math.max(last[1], x1);
      else runs.push([x0, x1]);
    }
    const next = new Map<string, Rect>();
    for (const [x0, x1] of runs) {
      const key = `${x0},${x1}`;
      const prev = open.get(key);
      if (prev && prev.y + prev.h === y0) {
        prev.h = y1 - prev.y;
        next.set(key, prev);
        open.delete(key);
      } else next.set(key, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
    for (const r of open.values()) out.push(r);
    open = next;
  }
  for (const r of open.values()) out.push(r);
  return out;
}

/** 依正面積重疊的連通關係分群（union-find；群的順序 = 各群第一個項目的順序）。 */
function overlapGroups<T extends { rect: Rect }>(items: readonly T[]): T[][] {
  const parent = items.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  // 依 x 排序的掃描：只和 x 範圍還沒結束的項目比（連通關係和兩兩比對相同；群的內容與順序只取決於連通關係）
  const order = items.map((_, i) => i).sort((a, b) => items[a]!.rect.x - items[b]!.rect.x);
  let active: number[] = [];
  for (const j of order) {
    const r = items[j]!.rect;
    active = active.filter((i) => items[i]!.rect.x + items[i]!.rect.w > r.x);
    for (const i of active) if (overlaps(items[i]!.rect, r)) parent[find(j)] = find(i);
    active.push(j);
  }
  const groups = new Map<number, T[]>();
  items.forEach((d, i) => {
    const g = find(i);
    const list = groups.get(g);
    if (list) list.push(d);
    else groups.set(g, [d]);
  });
  return [...groups.values()];
}

/** 群的 ids／cats 只建一次，同一群的各塊共用（Draft 的 Set 建好之後只讀）。 */
const groupSets = (g: readonly Draft[]): Pick<Draft, 'ids' | 'cats'> => ({
  ids: new Set(g.flatMap((d) => [...d.ids])),
  cats: new Set(g.flatMap((d) => [...d.cats])),
});
const groupDraft = (g: readonly Draft[], rect: Rect): Draft => ({ rect, ...groupSets(g) });

/** 見檔頭第 5 點。 */
function mergeDrafts(input: Draft[]): Draft[] {
  let items = input;
  for (;;) {
    let changed = false;
    const next: Draft[] = [];
    for (const g of overlapGroups(items)) {
      if (g.length > 1 && unionPieces(g.map((d) => d.rect)).length > MERGE_PIECE_CAP * g.length) {
        next.push(groupDraft(g, g.map((d) => d.rect).reduce(unionRect)));
        changed = true;
      } else next.push(...g);
    }
    items = next;
    if (!changed) break;
  }
  const out: Draft[] = [];
  for (const g of overlapGroups(items)) {
    if (g.length === 1) {
      out.push(g[0]!);
      continue;
    }
    const sets = groupSets(g);
    for (const r of unionPieces(g.map((d) => d.rect))) out.push({ rect: r, ...sets });
  }
  return out;
}

const catOrder = (c: Category): number => CATEGORIES.indexOf(c);

/**
 * 依候選產生遮罩。所有候選一律遮蔽；candidate.boxId 找不到對應文字框時丟出 UnlocatableCandidateError。
 *
 * 與 contracts §2 的差異：多一個必要參數 frame，用來把遮罩夾在影格邊界內；
 * 可選參數 ink（v0.8）帶灰階影像，用於墨水校正與 span 切點驗證（見檔頭第 8 點）。
 */
/**
 * x 重疊索引（只為效能，不改結果）：回傳的函式給出 rects 中和 r 的 x 重疊 xo > 0 的全部框（xo 的算式和 ink.ts 第 8 點相同）。
 * 64px 分桶；桶號夾在 [-1, ⌈影格寬/64⌉]（單調，所以重疊的兩段一定共用某一桶），影格外很寬的框也不會讓迴圈變長。
 */
function xOverlapIndex(rects: readonly Rect[], frameWidth: number): (r: Rect) => Rect[] {
  const BIN = 64;
  const maxBin = Math.ceil(frameWidth / BIN);
  const binOf = (x: number): number => Math.min(maxBin, Math.max(-1, Math.floor(x / BIN)));
  const bins = new Map<number, number[]>();
  rects.forEach((q, i) => {
    for (let b = binOf(q.x), e = binOf(q.x + q.w); b <= e; b++) {
      let a = bins.get(b);
      if (!a) bins.set(b, (a = []));
      a.push(i);
    }
  });
  const seen = new Int32Array(rects.length);
  let gen = 0;
  return (r) => {
    gen++;
    const out: Rect[] = [];
    for (let b = binOf(r.x), e = binOf(r.x + r.w); b <= e; b++)
      for (const i of bins.get(b) ?? []) {
        if (seen[i] === gen) continue;
        seen[i] = gen;
        const q = rects[i]!;
        if (Math.min(r.x + r.w, q.x + q.w) - Math.max(r.x, q.x) > 0) out.push(q);
      }
    return out;
  };
}

export function planMasks(
  boxes: readonly TextBox[],
  cands: readonly Candidate[],
  dpiScale: number,
  frame: FrameSize,
  ink?: InkContext,
): MaskRect[] {
  assertDpi(dpiScale);
  assertFrame(frame);
  if (ink) {
    try {
      validateLuma(ink.luma, frame);
      resolveThreshold(ink.threshold);
    } catch (e) {
      throw new MaskPlanningError('INVALID_INK', (e as Error).message);
    }
  }

  const byId = new Map<string, TextBox>();
  for (const b of boxes) {
    if (byId.has(b.id)) throw new MaskPlanningError('DUPLICATE_BOX_ID', `duplicate box id "${b.id}"`);
    assertRect(b.rect, `box "${b.id}"`);
    byId.set(b.id, b);
  }

  // 同一個 box、同一個來源區域（整框或同一字元範圍）的多個候選合成一個 draft，類別取聯集。
  const refinedById = new Map<string, RefinedBox>();
  // contracts v0.11 草案（ADR-010 補充 C）：整幀的框都是 refineToInk 的鄰框（框自己會被排除）。第 8 點只看 x 重疊 > 0 的鄰框，
  // 所以每框只傳 x 重疊的那些（分桶找；結果和傳整幀相同，省掉每框 O(N) 的驗證與掃描）。
  let neighborsOf: ((r: Rect) => Rect[]) | undefined;
  const refinedOf = (box: TextBox): RefinedBox => {
    let r = refinedById.get(box.id);
    if (!r) {
      if (ink && box.inkStatus === undefined) {
        neighborsOf ??= xOverlapIndex(boxes.map((b) => b.rect), frame.width);
        const neighbors = neighborsOf(box.rect);
        const opts = ink.threshold === undefined ? { neighbors } : { threshold: ink.threshold, neighbors };
        r = refineToInk(box.rect, ink.luma, frame, opts);
      } else {
        r = { rect: box.rect, status: box.inkStatus };
      }
      refinedById.set(box.id, r);
    }
    return r;
  };

  const drafts = new Map<string, Draft | null>();
  for (const c of cands) {
    const box = byId.get(c.boxId);
    if (!box) throw new UnlocatableCandidateError(c.boxId);
    const region = resolveInkSourceRegion(box, refinedOf(box), c.span, ink, frame);
    const key = `${c.boxId}\u0000${region.range ? `${region.range.start}:${region.range.end}` : '*'}`;
    const existing = drafts.get(key);
    if (existing !== undefined) {
      existing?.cats.add(c.category);
      continue;
    }
    const clamped = clampRect(expandRect(region.rect, dpiScale), frame);
    // 完全在影格外：畫面上沒有可洩漏的像素（記為 null，避免重算）
    drafts.set(key, clamped ? { rect: clamped, ids: new Set([c.boxId]), cats: new Set([c.category]) } : null);
  }

  const merged = mergeDrafts([...drafts.values()].filter((d): d is Draft => d !== null));

  for (const d of merged) {
    const { x, y, w, h } = d.rect;
    if (![x, y, w, h].every(Number.isInteger)) throw new MaskPlanningError('NON_INTEGER_MASK', `non-integer mask ${JSON.stringify(d.rect)}`);
  }

  // 同一群的各塊共用同一個 Set：排序只做一次，每塊各拿一份複本（輸出的陣列互不共用）
  const sortedIds = new Map<Set<string>, string[]>();
  const sortedCats = new Map<Set<Category>, Category[]>();
  const masks: MaskRect[] = merged.map((d) => {
    let ids = sortedIds.get(d.ids);
    if (!ids) sortedIds.set(d.ids, (ids = [...d.ids].sort()));
    let cs = sortedCats.get(d.cats);
    if (!cs) sortedCats.set(d.cats, (cs = [...d.cats].sort((a, b) => catOrder(a) - catOrder(b))));
    const sourceBoxIds = ids.slice();
    const categories = cs.slice();
    return {
      rect: d.rect,
      category: categories[0]!,
      sourceBoxId: sourceBoxIds[0]!,
      sourceBoxIds,
      categories,
    };
  });

  masks.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || (a.sourceBoxId < b.sourceBoxId ? -1 : 1));
  return masks;
}
