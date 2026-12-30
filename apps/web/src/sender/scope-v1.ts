/**
 * v1 範圍遮蔽的前端接線（PM 2026-12-17 v1 範圍；核心 privacy-core/src/scope，profile 'v1.1'；SCOPE_PROFILE）。
 *
 * worker 的順序（analysis.worker.ts）：
 * 1. explain → applyScopeV1：規則候選 = scope.candidates（取代 classify()）。
 * 2. 行片段候選照同一張理由表過濾（scopeFilterCandidates）。
 * 3. 讀不出字的框（unreadable.ts）：只留在區域內的（regionOf），或旁邊有號碼形數字串的（lines.ts digitNeighborScan）。
 *    rec 沒跑的框不在這裡：那種幀一定有 (b) 全遮（incomplete-failclosed.ts）。
 * 4. 鄰接候選、(b) 保守遮蔽不過濾。
 * 5. 通知卡片整卡遮：**另外呼叫一次 planMasks**（不帶 ink），結果接在主要遮罩後面。不和主要那次共用框清單，
 *    因為 planMasks 用全部的框建 refineToInk 的鄰框索引，卡片大小的合成框會改到卡片外文字框的上下緣（G 第 8 點）。
 *    重疊沒有問題：paintMasks 一條 nonzero path、verifyMasks 逐塊檢查。
 *
 * 只會放行的不變量由核心看守（scope 的結果 ⊆ explain ∪ v1 新候選）；這裡只做過濾和接上卡片。
 */
import { SCOPE_REASONS, isOwnMoneyLabel, outRegionOf, planMasks, regionOf, type Candidate, type MaskRect, type NotifCard, type OutRegion, type Region, type ScopeOutClass, type ScopeRelease, type ScopeResult, type TextBox } from '@anon/privacy-core';
import { FAIL_CLOSED_AMOUNTS, type AmountContext } from './lines';

/** v1 範圍遮蔽開關。量測用 VITE_SCOPE_OFF=1 建置會回到 v8.2 行為（多遮，方向安全）。 */
export const SCOPE_V1 = import.meta.env.VITE_SCOPE_OFF !== '1';

/** 卡片合成框的 id 前綴（OCR 框 id 不會有冒號）。 */
export const CARD_ID_PREFIX = 'scope:';
/** 卡片整卡遮的理由（核心 v1.1 的 SCOPE_REASONS.NOTIF_CARD；不在規則指紋裡）。 */
export const NOTIF_CARD_REASON = SCOPE_REASONS.NOTIF_CARD;

/**
 * 鄰接金額的情境（PM 12-18 裁定 (iii)，fail-closed；核心 v1.4）：金額框落在核心的正面 OUT 區域或頁面裡（outRegionOf，和 regionOf 同一種判斷）
 * 才排除；自己的錢的標籤（核心 isOwnMoneyLabel）在 OUT 裡也否決。沒有 OUT 區域（包括 isPiiForm 頁：核心一律給空的）→ 一律照遮。
 */
export function amountContext(outRegions: readonly OutRegion[]): AmountContext {
  if (outRegions.length === 0) return FAIL_CLOSED_AMOUNTS;
  return { positiveOut: (b) => outRegionOf(b, outRegions) !== null, isLabel: isOwnMoneyLabel };
}

/** 讀不出字的框：區域內或數字片段例外的留下，其他放行。 */
export function scopeUnreadable(
  unreadable: readonly Candidate[],
  boxes: readonly TextBox[],
  regions: readonly Region[],
  digitKept: ReadonlySet<string>,
): { kept: Candidate[]; dropped: Candidate[] } {
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const kept: Candidate[] = [];
  const dropped: Candidate[] = [];
  for (const c of unreadable) {
    const b = byId.get(c.boxId);
    // 找不到框：保留（planMasks 會丟 UnlocatableCandidateError → fatal，不會放行）
    if (!b || digitKept.has(c.boxId) || regionOf(b, regions) !== null) kept.push(c);
    else dropped.push(c);
  }
  return { kept, dropped };
}

/** 通知卡片的合成框（inkStatus 'OK'：planMasks 直接用 rect，不做墨水校正）。 */
export function cardBoxes(cards: readonly NotifCard[]): TextBox[] {
  return cards.map((c) => ({ id: `${CARD_ID_PREFIX}${c.id}`, text: '', rect: c.rect, confidence: 1, fontPx: c.rect.h, inkStatus: 'OK' as const }));
}

/** 卡片遮罩：獨立的一次 planMasks（不帶 ink；外擴、夾在影格內、整數化都和其他遮罩相同）。 */
export function cardMasks(cards: readonly NotifCard[], dpiScale: number, frame: { width: number; height: number }): MaskRect[] {
  if (cards.length === 0) return [];
  const boxes = cardBoxes(cards);
  const cands: Candidate[] = boxes.map((b) => ({ boxId: b.id, category: 'notification_text', reason: NOTIF_CARD_REASON, confidence: 1 }));
  return planMasks(boxes, cands, dpiScale, frame);
}

/** 主要遮罩 + 卡片遮罩，維持 planMasks 的輸出順序（y、x、sourceBoxId）。 */
export function withCardMasks(masks: readonly MaskRect[], cards: readonly MaskRect[]): MaskRect[] {
  if (cards.length === 0) return masks as MaskRect[];
  return [...masks, ...cards].sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || (a.sourceBoxId < b.sourceBoxId ? -1 : a.sourceBoxId > b.sourceBoxId ? 1 : 0));
}

/** 量測建置：含卡片合成框的遮罩，來源加上 'notif'（origins 和 masks 同索引）。 */
export function withCardOrigins<O extends string>(origins: readonly O[][], masks: readonly MaskRect[]): (O | 'notif')[][] {
  return origins.map((o, i) => (masks[i]?.sourceBoxIds.some((id) => id.startsWith(CARD_ID_PREFIX)) ? [...new Set<O | 'notif'>([...o, 'notif'])].sort() : o));
}

/** 量測探針的 scope 區塊（只有計數和代碼，沒有框文字）。 */
export type ScopeProbe = {
  profile: string;
  regions: Record<Region['kind'], number>;
  released: Record<ScopeRelease['why'], number>;
  outRegions: Record<OutRegion['kind'], number>;
  outClass: Record<ScopeOutClass, number>;
  lineReleased: number;
  unreadableKept: number;
  unreadableDropped: number;
  unreadableDigitKept: number;
  cards: number;
  /** v1.7a：登入頁（使用者 12-18：只遮輸入欄位）。只有真假，沒有文字。 */
  loginPage: boolean;
};

export function scopeProbe(
  scope: Pick<ScopeResult, 'profile' | 'regions' | 'released' | 'notifCards' | 'outRegions' | 'loginPage'>,
  lineReleased: readonly ScopeRelease[],
  unreadable: { kept: readonly Candidate[]; dropped: readonly Candidate[] },
  digitKept: ReadonlySet<string>,
  regions: readonly Region[],
  boxes: readonly TextBox[],
): ScopeProbe {
  const byKind: ScopeProbe['regions'] = { field: 0, notif: 0, chat: 0, profile: 0, conversation: 0, page: 0, finance: 0, input: 0 };
  for (const r of scope.regions) byKind[r.kind]++;
  const why: ScopeProbe['released'] = { outside_region: 0, out_of_scope: 0, unmasked_field: 0, button_or_placeholder: 0, public_contact: 0, no_shape: 0 };
  for (const r of scope.released) why[r.why]++;
  // v1.4：正面 OUT 的種類（區域、放行理由），只計數
  const outKinds: ScopeProbe['outRegions'] = { admin: 0, quote: 0, product_page: 0, people: 0, product_card: 0, login: 0 };
  for (const r of scope.outRegions) outKinds[r.kind]++;
  const outClass: ScopeProbe['outClass'] = { plate: 0, admin: 0, quote: 0, product: 0, people: 0, login: 0 };
  for (const r of scope.released) if (r.outClass) outClass[r.outClass]++;
  const byId = new Map(boxes.map((b) => [b.id, b]));
  // 數字片段例外「真的救回」的：區域外、只因為數字片段而留下的框
  const digitOnly = unreadable.kept.filter((c) => digitKept.has(c.boxId) && byId.has(c.boxId) && regionOf(byId.get(c.boxId)!, regions) === null).length;
  return {
    profile: scope.profile,
    regions: byKind,
    released: why,
    outRegions: outKinds,
    outClass,
    lineReleased: lineReleased.length,
    unreadableKept: unreadable.kept.length,
    unreadableDropped: unreadable.dropped.length,
    unreadableDigitKept: digitOnly,
    cards: scope.notifCards.length,
    loginPage: scope.loginPage,
  };
}
