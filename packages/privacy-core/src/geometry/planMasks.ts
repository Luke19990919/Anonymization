import type { Candidate, Category, FrameSize, MaskRect, Rect, TextBox } from '../types.js';
import { CATEGORIES } from '../types.js';

/**
 * 遮罩幾何規格（architecture-v0.2 §8、contracts §2）
 *
 * 1. 1pt = dpiScale × 96/72 實體像素；每側外擴 pad = 1pt（寬高總外擴 2pt）。
 * 2. 保守取整：x0 = floor(x − pad)、y0 = floor(y − pad)、x1 = ceil(x + w + pad)、y1 = ceil(y + h + pad)。
 *    因此每側實際外擴 e 滿足 pad ≤ e < pad + 1px（取整誤差至多一個實體像素）。
 *    浮點誤差：與整數相差 ≤ SNAP_EPSILON 的值先吸附到該整數，避免 99.9999999 被 floor 成 99。
 * 3. 不得變成每側 2pt：要求 pad ≥ 1px（即 dpiScale ≥ MIN_DPI_SCALE），此時 pad + 1 ≤ 2·pad。
 * 4. 每個遮罩先夾在影格 [0,width)×[0,height) 內，面積為 0 者丟棄（完全在影格外）。
 * 5. 正面積重疊（只碰邊不算）的遮罩反覆合併為外接矩形，直到沒有重疊。
 * 6. 輸出依 (y, x, sourceBoxId) 排序；sourceBoxIds 依字典序，categories 依 CATEGORIES 順序。
 */

export const SNAP_EPSILON = 1e-9;
/** pad = dpiScale×4/3 ≥ 1px ⇔ dpiScale ≥ 0.75。 */
export const MIN_DPI_SCALE = 0.75;
export const MAX_DPI_SCALE = 8;

export class MaskPlanningError extends Error {
  constructor(
    readonly code: 'INVALID_DPI' | 'INVALID_FRAME' | 'INVALID_RECT' | 'DUPLICATE_BOX_ID' | 'UNLOCATABLE_CANDIDATE',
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

function mergeDrafts(input: Draft[]): Draft[] {
  const out = input.slice();
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i]!;
        const b = out[j]!;
        if (overlaps(a.rect, b.rect)) {
          out[i] = {
            rect: unionRect(a.rect, b.rect),
            ids: new Set([...a.ids, ...b.ids]),
            cats: new Set([...a.cats, ...b.cats]),
          };
          out.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  return out;
}

const catOrder = (c: Category): number => CATEGORIES.indexOf(c);

/**
 * 依候選產生遮罩。所有候選一律遮蔽；candidate.boxId 找不到對應文字框時丟出 UnlocatableCandidateError。
 *
 * 與 contracts §2 的差異：多一個必要參數 frame，用來把遮罩夾在影格邊界內。
 */
export function planMasks(
  boxes: readonly TextBox[],
  cands: readonly Candidate[],
  dpiScale: number,
  frame: FrameSize,
): MaskRect[] {
  assertDpi(dpiScale);
  assertFrame(frame);

  const byId = new Map<string, TextBox>();
  for (const b of boxes) {
    if (byId.has(b.id)) throw new MaskPlanningError('DUPLICATE_BOX_ID', `duplicate box id "${b.id}"`);
    assertRect(b.rect, `box "${b.id}"`);
    byId.set(b.id, b);
  }

  // 同一個 box 可能有多個候選：合成一個 draft，類別取聯集。
  const perBox = new Map<string, Draft>();
  for (const c of cands) {
    const box = byId.get(c.boxId);
    if (!box) throw new UnlocatableCandidateError(c.boxId);
    const existing = perBox.get(c.boxId);
    if (existing) {
      existing.cats.add(c.category);
      continue;
    }
    const clamped = clampRect(expandRect(box.rect, dpiScale), frame);
    if (!clamped) continue; // 完全在影格外：畫面上沒有可洩漏的像素
    perBox.set(c.boxId, { rect: clamped, ids: new Set([c.boxId]), cats: new Set([c.category]) });
  }

  const merged = mergeDrafts([...perBox.values()]);

  const masks: MaskRect[] = merged.map((d) => {
    const sourceBoxIds = [...d.ids].sort();
    const categories = [...d.cats].sort((a, b) => catOrder(a) - catOrder(b));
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
