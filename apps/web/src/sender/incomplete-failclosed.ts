/**
 * rec 沒跑完的幀的保守遮蔽 (b)（v8 阻擋項，PM 2026-12-16；設計 v3，核心審查）。
 *
 * 只要這一幀有任何框 rec 沒有真的跑過（REC_BUDGET、REC_NO_SPLIT，worker 的 skipped），worker 就一定加上這些候選，
 * 和其他候選走同一次 planMasks、verifyMasks——沒跑完的幀不存在「不帶 (b) 的版本」，扣住 (a) 只是少遮的手段，不是保證。
 *
 * (b) **PM 2026-12-16 裁定（核心提案）：遮掉這一幀所有的 det 文字框**（每一框一個整框候選，不依賴 unreadable.ts），
 *     所以 (b) 幀的遮罩 = 全部 det 框（PM 12-18 起只限 'budget' 幀；'nosplit' 幀見 noSplitCandidates）。改用全遮的原因：AI 科學家的清單顯示，
 *     原本的 (b1) 數字／前綴 ＋ (b2) 鄰框幾何在「標籤沒跑 rec」時只蓋到 419／501。
 *
 * (b2) 的幾何關係（b2Relation、isB2Neighbor）保留給探針和量測用（UN、段落層級經 PM 12-16 裁定不做）；'budget' 幀的 (b)（conservativeCandidates）不呼叫。
 *      'nosplit' 幀的 (b) 從 PM 12-18 起改用層級 1–3（noSplitCandidates，見檔尾），限切不開的框全部是大字（big-only），否則整幀全遮。
 *      - 同列右邊：垂直重疊 ≥ 0.5 × 較小框高，左緣在 B 右緣右側 0–8 × fontPx(B)
 *      - 同列左邊（右對齊的值）：同上，右緣在 B 左緣左側 0–8 × fontPx(B)
 *      - 正下方（上下排列的表單）：水平重疊 > 0 或左緣差 < 0.5·h，上緣在 B 下緣下方 0–2 × h
 *      - 整欄：B 下方所有 xOverlap > 0、或左／右／中心任一差 < 2 × fontPx(B) 的框（—、N/A、空白照樣跳過繼續）
 *      fontPx(B)：沒有文字的框用框高推算 h / WEB_FONT_K（segments.ts fontPxFromDetHeight）。
 */
import type { Candidate, TextBox } from '@anon/privacy-core';
import { medianBoxHeight } from './rec-cache';
import { fontPxFromDetHeight } from './segments';

export const HOLD_CONSERVATIVE = 'HOLD_CONSERVATIVE';
export const B2_ROW_REACH_FONT = 8;
export const B2_BELOW_REACH_H = 2;
export const B2_COLUMN_TOL_FONT = 2;
const vOverlap = (a: TextBox, b: TextBox) => Math.min(a.rect.y + a.rect.h, b.rect.y + b.rect.h) - Math.max(a.rect.y, b.rect.y);
const xOverlap = (a: TextBox, b: TextBox) => Math.min(a.rect.x + a.rect.w, b.rect.x + b.rect.w) - Math.max(a.rect.x, b.rect.x);

/** (b2)：r 是否和 skipped 框 b 有任一「標籤 → 值」幾何關係。 */
export function isB2Neighbor(b: TextBox, r: TextBox): boolean {
  return b2Relation(b, r) !== null;
}

/** (b2) 關係的層級（核心 UN 分層）：1 同列右、2 同列左、3 正下方、4 整欄；null = 沒有關係。回傳成立的最小層級。 */
export function b2Relation(b: TextBox, r: TextBox): 1 | 2 | 3 | 4 | null {
  const f = fontPxFromDetHeight(b.rect.h);
  const bR = b.rect.x + b.rect.w;
  const bB = b.rect.y + b.rect.h;
  const sameRow = vOverlap(b, r) >= 0.5 * Math.min(b.rect.h, r.rect.h);
  if (sameRow) {
    const right = r.rect.x - bR;
    if (right >= -1 && right <= B2_ROW_REACH_FONT * f) return 1;
    const left = b.rect.x - (r.rect.x + r.rect.w);
    if (left >= -1 && left <= B2_ROW_REACH_FONT * f) return 2;
  }
  const below = r.rect.y - bB;
  if (below >= -1) {
    if (below <= B2_BELOW_REACH_H * b.rect.h && (xOverlap(b, r) > 0 || Math.abs(r.rect.x - b.rect.x) < 0.5 * b.rect.h)) return 3;
    // 整欄：一直到影格底部，不在空隙中斷（—、N/A、空白格不影響：它們本身不需要遮，也不會擋住下面的框）
    const tol = B2_COLUMN_TOL_FONT * f;
    const rR = r.rect.x + r.rect.w;
    if (xOverlap(b, r) > 0 || Math.abs(r.rect.x - b.rect.x) < tol || Math.abs(rR - bR) < tol || Math.abs(r.rect.x + r.rect.w / 2 - (b.rect.x + b.rect.w / 2)) < tol) return 4;
  }
  return null;
}

/**
 * (b) 的候選：skipped 非空（rec 沒跑完的幀）時，**每一個** det 框（可讀、讀不出、沒跑的）都產生整框候選（不帶 span）。
 * 和其他候選一起進 planMasks：同一框若另有 span 候選，整框候選會蓋過（planMasks 以整框為準）。skipped 為空 → 不產生任何候選。
 */
export function conservativeCandidates(boxes: readonly TextBox[], skipped: ReadonlySet<string>): Candidate[] {
  if (!skipped.size) return [];
  return boxes.map((r) => ({ boxId: r.id, category: 'unknown_sensitive', reason: HOLD_CONSERVATIVE, confidence: 1 }));
}

/**
 * (a) 扣住（凍結）的判定（PM 12-19 裁定，取代 12-16 的定案 (A)）：
 * - **從上一次完整放行起算**（frameOutcome 'normal'；帶 (b) 的放行不算）；從未完整放行過就從第一幀的擷取時間起算。
 *   以前從「任何放行」起算：新頁一直讀不完時會變成「扣住 → 放一張全遮 → 再扣住 …」，管理者端每 T_hold 才動一次，最像當機。
 *   現在超過 T_hold 以後，每一個沒跑完的幀都照常放行 (b)，畫面會動；一出現完整幀就回到正常。
 * - **'budget' 和 'nosplit' 都扣住**（選項 N）：輪播頁的 nosplit 幀夾在完整幀之間（QA p2728：第 23–25 頁全部如此），
 *   扣住就不會閃出整幀全遮；一直切不開的靜止頁面，超過 T_hold 以後和以前一樣放行 (b)。
 * - 隱私中性：扣住不放出任何東西，能放行的仍然只有完整幀和帶 (b) 的版本，只改時機。
 * - T_hold = 0（量測開關）一律不扣住。
 */
export function shouldHold(incomplete: 'budget' | 'nosplit' | null, nowMs: number, lastCompleteReleaseAt: number | null, firstCaptureAt: number, holdMs: number): boolean {
  return incomplete !== null && nowMs - (lastCompleteReleaseAt ?? firstCaptureAt) < holdMs;
}

/**
 * 放行時鐘（凍結，PM 12-19）：上一次放行（任何一種）和上一次完整放行。
 * - `ageMs` = 心跳的 lastReleaseAgeMs（ADR-011 §3、ui-spec §4 stale）：**只有真正放行**（`released`）才歸零。
 *   扣住（凍結）時不呼叫 `released`，所以 age 照常變大，管理者端 1.5 秒後顯示延遲徽章，舊畫面不會被當成即時畫面（PM 硬性條件）。
 *   帶 (b) 的放行是真的有新內容，照樣歸零。
 * - `hold` 用上一次**完整**放行判斷要不要扣住（shouldHold）。
 */
export class ReleaseClock {
  private last: number | null = null;
  private lastComplete: number | null = null;
  /** 真正放行了一張影格；complete = 這一幀沒有沒跑完的框（frameOutcome 'normal'）。 */
  released(nowMs: number, complete: boolean): void {
    this.last = nowMs;
    if (complete) this.lastComplete = nowMs;
  }
  get lastReleaseAt(): number | null {
    return this.last;
  }
  get lastCompleteReleaseAt(): number | null {
    return this.lastComplete;
  }
  /** 距上次放行的毫秒數；尚未放行回傳 -1。 */
  ageMs(nowMs: number): number {
    return this.last === null ? -1 : Math.round(nowMs - this.last);
  }
  hold(incomplete: 'budget' | 'nosplit' | null, nowMs: number, firstCaptureAt: number, holdMs: number): boolean {
    return shouldHold(incomplete, nowMs, this.lastComplete, firstCaptureAt, holdMs);
  }
}

/**
 * 'nosplit' 幀的 (b)（PM 2026-12-18 裁定；QA 輪播版第 22 頁：只有 1–3 框切不開，原本整幀遮 43–52 框）：
 * 只遮**切不開的框**，加上它們的 (b2) 鄰框**層級 1–3**（同列右、同列左、正下方；**不含**層級 4 整欄）。
 * 「標籤在切不開的框裡、值在旁邊或正下方」照遮；其他框的 rec 都已經跑完，照一般規則判斷。
 * 'budget' 幀不受影響，照舊用 conservativeCandidates 全遮（budget 型的收窄要等 AI 科學家的模擬）。
 * 已知會露出的：值在切不開的框的整欄更下面（層級 4），只能靠自己的格式被認出來。
 *
 * **big-only（PM 12-18 18:4x；AI 科學家的悲觀模擬：收窄在 tune 會露出 68 個 S，整幀全遮是 0）**：
 * 只有這一幀**每一個**切不開的框都是大字（橫幅）時才收窄：框高 ≥ NOSPLIT_BIG_RATIO × 這一幀**全部** det 框高的中位數
 * （含切不開的框本身；medianBoxHeight，det 框 < 8 個時沒有中位數 → 不收窄）。其他情況和 'budget' 一樣整幀全遮。
 * 切不開的多半是兩種：橫幅大字（寬，但字少、沒有空白可切）和一般字高的長行（表格列、長句）。後者旁邊就是一般內容，收窄會漏，所以不收窄。
 * 上線條件（PM）：AI 科學家用同一個定義重算，tune 上 IN 的 S 露出 = 0，或逐框列給 PM 裁定。
 */
export const NOSPLIT_MAX_RELATION = 3;
export const NOSPLIT_BIG_RATIO = 1.5;
/** big-only：這一幀切不開的框是否全部是大字（det 框 < 8 個 → false）。noSplit 為空 → false。 */
export function noSplitAllBig(boxes: readonly TextBox[], noSplit: ReadonlySet<string>): boolean {
  const med = medianBoxHeight(boxes);
  if (med === null || !noSplit.size) return false;
  return boxes.every((b) => !noSplit.has(b.id) || b.rect.h >= NOSPLIT_BIG_RATIO * med);
}
export function noSplitCandidates(boxes: readonly TextBox[], noSplit: ReadonlySet<string>): Candidate[] {
  if (!noSplit.size) return [];
  // big-only：有任何一個切不開的框不是大字 → 和 'budget' 一樣整幀全遮
  if (!noSplitAllBig(boxes, noSplit)) return conservativeCandidates(boxes, noSplit);
  const anchors = boxes.filter((b) => noSplit.has(b.id));
  return boxes
    .filter((r) => noSplit.has(r.id) || anchors.some((b) => b !== r && (b2Relation(b, r) ?? Infinity) <= NOSPLIT_MAX_RELATION))
    .map((r) => ({ boxId: r.id, category: 'unknown_sensitive', reason: HOLD_CONSERVATIVE, confidence: 1 }));
}
