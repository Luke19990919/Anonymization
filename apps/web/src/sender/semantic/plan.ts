/**
 * 語意模型與規則的合併（ADR-013 補充 E；docs/architecture/semantic-over-768-boxes.md 方案 B）。
 *
 * - 模型只能加遮：最後的候選 = 規則（含前端的行候選等，由呼叫端另外加）∪ 模型 ∪ fail-closed。
 *   這裡只產生「模型」與「fail-closed」兩種額外候選，不刪除、不改寫任何規則候選。
 * - 方案 B：依閱讀順序取前 maxBoxes 框送進模型；其餘的框「模型沒有結果」→ fail-closed。
 * - 單幀失敗（逾時、錯誤、NaN、預算不夠、理由查不到）→ 整幀 fail-closed。
 * - 逐框 fail-closed（PM 12-16，ADR-015）：視窗內理由對應到 <unk>（untrainedReasons）、而且規則沒有遮的框，
 *   不看模型分數一律遮；只影響那一框，不算單幀失敗（modelPath 仍是 model／truncated）。也不套用 keep。
 * - fail-closed：規則沒有判遮（decision.action !== 'mask'）的框整框遮，除非 keep(decision) 為真。
 *   worker 用 KEEP_HEADER：只有核心判成 boxRole = 'header'（表頭的欄頭）的框可以留（ADR-015 B，PM 12-16 更正：
 *   label 也要遮，因為剛好等於標籤詞的敏感值在 val 外露 2 / 156,925 框）。整幀失敗和視窗外（> maxBoxes）的框都適用；
 *   逐框 <unk> 不套用。沒有 decision 或沒有 boxRole 的框一律遮。KEEP_NONE 保留給測試和比較用。
 */
import { SEMANTIC_REASONS as CORE_REASONS, type Candidate, type Decision, type TextBox } from '@anon/privacy-core';

/** 理由代碼由 privacy-core 定義（src/model/reasons.ts；不在 REASON_CODES、不影響規則指紋）。 */
export const SEMANTIC_REASONS = {
  MODEL: CORE_REASONS.SEMANTIC_MODEL_MASK,
  FAILCLOSED: CORE_REASONS.UNKNOWN_SEMANTIC_FAILCLOSED,
} as const;

export type ModelPath = 'off' | 'model' | 'truncated' | 'failclosed';
export type ModelCode =
  | 'MODEL_TRUNCATED_768'
  | 'MODEL_TIMEOUT'
  | 'MODEL_ERROR'
  | 'MODEL_OUTPUT_INVALID'
  | 'MODEL_SKIPPED_BUDGET'
  | 'REASON_NOT_IN_VOCAB'
  | 'MODEL_SESSION_FAILCLOSED'
  /** ADR-015：單幀失敗後的恢復期（還沒累積到 N_recover 幀成功），照 B 處理 */
  | 'MODEL_RECOVERING';

/** 量測建置探針：這一幀模型本身的結果（恢復期的幀仍記 success／truncated） */
export type ModelOutcomeKind = 'success' | 'truncated' | 'timeout' | 'error' | 'nan' | 'skip' | 'session';

export function outcomeKind(o: SemanticOutcome): ModelOutcomeKind {
  if (o.kind === 'ok') return (o.truncated ?? 0) > 0 ? 'truncated' : 'success';
  switch (o.code) {
    case 'MODEL_TIMEOUT':
      return 'timeout';
    case 'MODEL_OUTPUT_INVALID':
      return 'nan';
    case 'MODEL_SKIPPED_BUDGET':
      return 'skip';
    case 'MODEL_SESSION_FAILCLOSED':
      return 'session';
    default:
      return 'error';
  }
}

export type KeepPredicate = (d: Decision | undefined) => boolean;
export const KEEP_NONE: KeepPredicate = () => false;
/** fail-closed 時唯一可以留的框：核心判成表頭欄頭（boxRole = 'header'）。label、content、沒有判定都遮。 */
export const KEEP_HEADER: KeepPredicate = (d) => d?.boxRole === 'header';

/** 同一列：垂直重疊 ≥ 0.5 × 兩框中較矮者的高（同 lines.ts 的行判斷）。 */
function sameRow(a: { y: number; h: number }, b: { y: number; h: number }): boolean {
  const ov = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return ov >= 0.5 * Math.min(a.h, b.h);
}

/**
 * 閱讀順序：依框的上緣排序，逐框歸入目前的列（和該列第一框同列）或開新列；列由上而下、列內由左而右。
 * 回傳 boxes 的索引。結果只取決於幾何，與輸入順序無關（同幾何時以 id 決定）。
 */
export function readingOrder(boxes: readonly Pick<TextBox, 'id' | 'rect'>[]): number[] {
  const idx = boxes.map((_, i) => i);
  const key = (i: number) => boxes[i]!;
  idx.sort((a, b) => key(a).rect.y - key(b).rect.y || key(a).rect.x - key(b).rect.x || (key(a).id < key(b).id ? -1 : key(a).id > key(b).id ? 1 : 0));
  const rows: number[][] = [];
  for (const i of idx) {
    const row = rows[rows.length - 1];
    if (row && sameRow(key(row[0]!).rect, key(i).rect)) row.push(i);
    else rows.push([i]);
  }
  const out: number[] = [];
  for (const row of rows) {
    row.sort((a, b) => key(a).rect.x - key(b).rect.x || (key(a).id < key(b).id ? -1 : key(a).id > key(b).id ? 1 : 0));
    out.push(...row);
  }
  return out;
}

export type ModelWindow = { order: number[]; window: number[]; truncated: number };

export function modelWindow(boxes: readonly Pick<TextBox, 'id' | 'rect'>[], maxBoxes: number): ModelWindow {
  const order = readingOrder(boxes);
  const window = order.slice(0, maxBoxes);
  return { order, window, truncated: order.length - window.length };
}

/** truncated：沒送進模型的框數（方案 B）；失敗的幀也帶著，供遙測計算截斷頻率 */
export type SemanticOutcome =
  /** unk[k] = 1：window[k] 的理由對應到 <unk>（逐框 fail-closed） */
  | { kind: 'ok'; window: readonly number[]; probs: ArrayLike<number>; truncated?: number; unk?: ArrayLike<number> }
  | { kind: 'failed'; code: Exclude<ModelCode, 'MODEL_TRUNCATED_768'>; truncated?: number };

export type SemanticPlan = {
  candidates: Candidate[];
  path: ModelPath;
  truncated: number;
  code?: ModelCode;
  modelMasked: number;
  failClosed: number;
  /** 視窗內理由是 <unk> 的框數（只在模型有結果的幀計算；整幀 fail-closed 的幀是 0） */
  unkBoxes: number;
  /** 其中規則沒有遮、因此逐框遮蔽的框 id（探針的遮罩來源 'unk'） */
  unkMaskedIds: string[];
};

export function planSemantic(
  boxes: readonly TextBox[],
  decisions: ReadonlyMap<string, Decision>,
  outcome: SemanticOutcome,
  threshold: number,
  keep: KeepPredicate = KEEP_NONE,
): SemanticPlan {
  const candidates: Candidate[] = [];
  const failClosedBox = (b: TextBox): boolean => {
    const d = decisions.get(b.id);
    if (d?.action === 'mask') return false; // 規則已遮（span 是規則正面判定的範圍）
    if (keep(d)) return false;
    candidates.push({ boxId: b.id, category: 'unknown_sensitive', reason: SEMANTIC_REASONS.FAILCLOSED, confidence: 1 });
    return true;
  };

  if (outcome.kind === 'failed') {
    let n = 0;
    for (const b of boxes) if (failClosedBox(b)) n++;
    return { candidates, path: 'failclosed', truncated: 0, code: outcome.code, modelMasked: 0, failClosed: n, unkBoxes: 0, unkMaskedIds: [] };
  }

  const { window, probs, unk } = outcome;
  if (probs.length !== window.length) throw new Error('semantic_probs_length');
  if (unk && unk.length !== window.length) throw new Error('semantic_unk_length');
  for (let k = 0; k < probs.length; k++) if (!(probs[k]! >= 0 && probs[k]! <= 1)) return planSemantic(boxes, decisions, { kind: 'failed', code: 'MODEL_OUTPUT_INVALID' }, threshold, keep);

  const inWindow = new Uint8Array(boxes.length);
  let modelMasked = 0;
  let unkBoxes = 0;
  const unkMaskedIds: string[] = [];
  window.forEach((i, k) => {
    inWindow[i] = 1;
    if (unk?.[k]) {
      unkBoxes++;
      const b = boxes[i]!;
      if (decisions.get(b.id)?.action !== 'mask') {
        candidates.push({ boxId: b.id, category: 'unknown_sensitive', reason: SEMANTIC_REASONS.FAILCLOSED, confidence: 1 });
        unkMaskedIds.push(b.id);
      }
    }
    const p = probs[k]!;
    if (p >= threshold) {
      candidates.push({ boxId: boxes[i]!.id, category: 'unknown_sensitive', reason: SEMANTIC_REASONS.MODEL, confidence: p });
      modelMasked++;
    }
  });
  let failClosed = 0;
  boxes.forEach((b, i) => {
    if (!inWindow[i] && failClosedBox(b)) failClosed++;
  });
  const truncated = boxes.length - window.length;
  return truncated > 0
    ? { candidates, path: 'truncated', truncated, code: 'MODEL_TRUNCATED_768', modelMasked, failClosed, unkBoxes, unkMaskedIds }
    : { candidates, path: 'model', truncated: 0, modelMasked, failClosed, unkBoxes, unkMaskedIds };
}
