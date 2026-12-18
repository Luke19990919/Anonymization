import type { Candidate, Category, Rect, TextBox } from '../types.js';
import type { Decision } from '../policy/classify.js';
import type { PageContext } from '../policy/context.js';
import { personRecordIds, publicContactJudge, type ContactJudge } from './contact.js';
import { inProductCard, productCardRects, type FinancePage, type MoneyIx } from './money.js';
import { reasonClassV1 } from './reasons-v1.js';
import { compact } from '../policy/text.js';
import { analyzeRegions, hasDigitRun, isButtonText, isPlaceholderText, regionOf, type PageAnalysisV1, type ScopeCandidateKind } from './regions.js';
import { SCOPE_PROFILE, SCOPE_REASONS, type OutRegion, type Region, type ScopeOutClass, type ScopeRelease, type ScopeResult } from './types.js';

/**
 * v1 範圍過濾（設計 §1–§4）。
 *
 * 不變量（設計 §4，測試看守）：
 * 1. 只會放行：結果遮的框 ⊆ explain 遮的框 ∪ v1 新候選的框。
 * 2. anywhere 類（格式型個資、卡號、密碼、驗證碼、標籤旁的值、標籤旁的餘額）不管區域，和 explain 相同；
 *    例外（v1.2，使用者 12-17）：公司或店家的聯絡方式（contact.ts）在區域外放行，why = 'public_contact'。
 *    finance 類（欄頭下的餘額欄、大字金額、語意不明的金額）只在金融或消費頁保留。
 *    never 類（車牌）放行，除非框在對話窗格裡，或是要遮的欄位的值裡的車牌，或是個資表單頁的欄位值（PM 12-17）。
 * 3. 純函式、和 boxes／decisions 的順序無關。
 */

/** 區域內的 OCR 容錯 email（PM 裁定 4）：& ／ ＠ 代替 @、@ 前後有空白、網域缺尾巴（example.ne）。 */
const FUZZY_EMAIL_RE = /[A-Za-z0-9._%+-]{2,}\s?[@＠&]\s?[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\.?/;

const SCOPE_KIND_REASON: Record<ScopeCandidateKind, { reason: string; category: Category }> = {
  field_value: { reason: SCOPE_REASONS.FIELD_VALUE, category: 'input_field' },
  chat_preview: { reason: SCOPE_REASONS.CHAT_PREVIEW, category: 'personal_info' },
  profile_name: { reason: SCOPE_REASONS.PROFILE_NAME, category: 'personal_info' },
  own_money: { reason: SCOPE_REASONS.OWN_MONEY, category: 'balance' },
};

type Owner = (boxId: string) => Region | undefined;

/** never 類裡、當要遮的欄位的值時保留的理由（車牌）；finance 類只在金融頁或個資表單頁的欄位裡保留。 */
const FIELD_VALUE_NEVER_KEPT: ReadonlySet<string> = new Set(['PLATE_PATTERN']);
/** v1.5：逗號後面接 4 個以上的數字（「561,28745」「6I0,58267」）→ 不是金額，多半是讀錯的卡號、帳號。
 *  逗號後 3 位裡有 OCR 錯字（「1,50o」「2,Z67」）或被截斷（「NT$ 5,…」）的仍是金額，照常判斷。 */
const MALFORMED_AMOUNT_RE = /,[\dIlOoSZ]{4,}/;
/** v1.3 E：車牌形狀、字母是幣別的金額（「TWD-1250」「1250-NTD」）。 */
const PLATE_AMOUNT_RE = /(?:^|[^A-Za-z])(?:TWD|NTD|NT|USD|HKD|JPY|EUR|RMB|CNY)-\d{4}(?!\d)|(?<!\d)\d{4}-(?:TWD|NTD|NT|USD|HKD|JPY|EUR|RMB|CNY)(?![A-Za-z])/i;

/**
 * 公司聯絡方式算「在區域內」的區域（使用者 12-17：輸入欄位、個人頁、通知、聊天預覽、金融或消費頁裡照遮）。展示用的欄位區域不算：
 * 「客服電話：02-2345-6789」的標籤本身就會造出電話欄位，算進去就永遠放不掉。沒有標籤的輸入框（'unlabeled'）和個資表單頁（'page'）算。
 */
const contactRegion = (r: Region): boolean => r.kind !== 'field' || r.field?.type === 'unlabeled';

/**
 * v1.4（PM 12-18 fail-closed）：車牌只在表格的一欄裡放行（第三方的車牌清單，PM 裁定 1）：同一欄往上第一個不是車牌形狀的框（欄頭）有車輛的字，
 * 而且這一欄還有別的車牌（≥ 2 個）。單一的「車牌：ABC-1234」（表單、個人頁、通知、聊天）照遮；PLATE_PATTERN 也命中員工編號（EMP-8418、HQ-8513），
 * 沒有車輛欄頭的照遮。
 */
const VEHICLE_CUE_RE = /車牌|車號|牌照|車輛|車籍|licenseplate|plate|vehicle/i;
function makePlateCue(boxes: readonly TextBox[], plates: ReadonlySet<string>): (b: TextBox) => boolean {
  const cue = (t: string | undefined) => VEHICLE_CUE_RE.test((t ?? '').normalize('NFKC').replace(/\s+/g, ''));
  return (b) => {
    const r = b.rect;
    let up: TextBox | undefined;
    let mates = 0;
    for (const o of boxes) {
      if (o === b) continue;
      const q = o.rect;
      const ov = Math.min(q.x + q.w, r.x + r.w) - Math.max(q.x, r.x);
      if (ov < 0.5 * Math.min(q.w, r.w)) continue;
      if (plates.has(o.id)) { mates++; continue; }
      if (q.y + q.h > r.y + 1) continue;
      if (!up || q.y > up.rect.y) up = o;
    }
    // 欄頭和這一格之間不能隔著別的車牌以外的框（up 是往上最近的非車牌框）；同一欄至少還有一個車牌
    return mates >= 1 && up !== undefined && cue(up.text);
  };
}

/**
 * v1.4：人名框（遮的 NAME_*）所在的列。從人名框往左右串同一列的格子（垂直中心差 ≤ 0.5h），相鄰格子的間隔 ≤ 12h 才接上；
 * 列 = 串到的格子的聯集。表格的一列會整列接上，隔壁面板（間隔大）接不上。
 */
function nameRows(boxes: readonly TextBox[], names?: ReadonlySet<string>): Rect[] {
  if (!names?.size) return [];
  const out: Rect[] = [];
  for (const n of boxes) {
    if (!names.has(n.id)) continue;
    const h = n.rect.h, cy = n.rect.y + h / 2;
    const row = boxes.filter((o) => Math.abs(o.rect.y + o.rect.h / 2 - cy) <= 0.5 * h).sort((a, b) => a.rect.x - b.rect.x);
    const i = row.indexOf(n);
    let lo = i, hi = i;
    while (lo > 0 && row[lo]!.rect.x - (row[lo - 1]!.rect.x + row[lo - 1]!.rect.w) <= 12 * h) lo--;
    while (hi < row.length - 1 && row[hi + 1]!.rect.x - (row[hi]!.rect.x + row[hi]!.rect.w) <= 12 * h) hi++;
    const x0 = row[lo]!.rect.x, x1 = Math.max(...row.slice(lo, hi + 1).map((o) => o.rect.x + o.rect.w));
    out.push({ x: x0, y: n.rect.y, w: x1 - x0, h });
  }
  return out;
}
const sameRow = (b: TextBox, r: Rect): boolean => {
  const cy = b.rect.y + b.rect.h / 2;
  return cy >= r.y - 0.25 * r.h && cy <= r.y + 1.25 * r.h && b.rect.x + b.rect.w > r.x && b.rect.x < r.x + r.w;
};

type MoneyOutClass = 'admin' | 'product' | 'quote' | 'people';
type Judge = {
  regions: readonly Region[]; contactRegions: readonly Region[]; finance: readonly Region[]; owner: Owner; contact: ContactJudge;
  /** v1.4：金額的正面 OUT 判定；null = 照規則遮。 */
  moneyOut: (box: TextBox) => MoneyOutClass | null;
  /** v1.4：放行的框 → 正面 OUT 的類別（ScopeRelease.outClass）。 */
  outClass: Map<string, ScopeOutClass>;
  plateCue: (box: TextBox) => boolean;
  /** 個資填寫頁：金額、車牌都照規則遮。 */
  form: boolean;
  /** v1.7a：登入頁（表單外 finance／never 類放行，outClass login）。 */
  login: boolean;
  /** v1.7a：登入頁上放行的框：anywhere 類誤判（驗證碼圖片、公告上的本人的錢；regions.ts 已確認在區域外），以及整框是欄位標籤的框。 */
  loginRelease: ReadonlySet<string>;
  /** v1.7a.1 D-B1：本人帳戶頁（見 accountPageOut）。 */
  accountPage: boolean;
};
/**
 * money 是 analyzeRegions 的金融頁判斷；沒有（scopeFilterCandidates）或 form（個資填寫頁：輸入欄位的值永遠是 IN，PM 12-18）時，金額一律照規則遮。
 */
const makeJudge = (boxes: readonly TextBox[], regions: readonly Region[], owner: Owner, names?: ReadonlySet<string>, money?: { page: FinancePage; ix: MoneyIx; form: boolean }, plates: ReadonlySet<string> = new Set(), personal?: ReadonlySet<string>, financeOnly: readonly Region[] = [], login = false, loginRelease: ReadonlySet<string> = new Set(), accountPage = false): Judge => ({
  plateCue: makePlateCue(boxes, plates),
  login,
  accountPage,
  loginRelease,
  form: money?.form === true,
  regions,
  contactRegions: regions.filter(contactRegion),
  finance: [...regions.filter((r) => r.kind === 'finance'), ...financeOnly],
  owner,
  contact: publicContactJudge(boxes, names, personal),
  outClass: new Map(),
  // v1.4 金額的正面 OUT（PM 核准的類別）：商品卡片、第三方後台、報價板、商品頁、人名表格的一列（會員名冊、付款紀錄）。
  // 欄位的值（詳細頁的「金額：…」）不套整頁的判定；個資填寫頁上什麼都不放。
  moneyOut: (box) => {
    if (!money || money.form) return null;
    if (inProductCard(money.ix, box)) return 'product';
    if (owner(box.id)?.field) return null;
    const p = money.page;
    if (p.admin) return 'admin';
    if (p.quote) return 'quote';
    if (p.productPage) return 'product';
    return p.people && nameRows(boxes, names).some((r) => sameRow(box, r)) ? 'people' : null;
  },
});

/**
 * v1.7a.1 D-B1（使用者 12-19：餘額查詢頁只遮帳號和那幾個餘額金額；PM 設計方向）：本人帳戶頁上規則的誤判放行。
 * 框裡有 ≥ 3 位連續數字（拿掉空白、千分位、小數點、連字號後；「$1,531」「NT$ 899」「$0.99」）一律照遮：句子裡的金額、電話、帳號都算。沒有的話：
 * - 表單輸入（FORM_*）、標籤旁的帳號／電話（LABEL_ADJ_ACCOUNT／PHONE；LABEL_ADJ_PII_OTHER 可能是地址，照遮）：放行（選單字「繳費/繳稅」「定期存款」、注意事項）；
 * - 標籤旁的餘額（BALANCE_LABEL_INLINE／ADJ）：長句（緊湊 ≥ 24 字）才放行（注意事項裡的「帳戶餘額」「可用餘額」）。
 * gate 39：「Your current balance is $1,531. Contact support」這種句子裡的本人餘額，用 ≥ 7 位的門檻會被放行。
 * 帳號格式、餘額欄的金額、格式型個資（身分證、電話、email）、姓名、地址、通知都不在這裡，照遮。
 */
const ACCOUNT_PAGE_OUT_ADJ: ReadonlySet<string> = new Set(['FORM_PAGE_INPUT', 'FORM_KNOWN_INPUT_FIELD', 'LABEL_ADJ_ACCOUNT', 'LABEL_ADJ_PHONE']);
const ACCOUNT_PAGE_OUT_SENTENCE: ReadonlySet<string> = new Set(['BALANCE_LABEL_INLINE', 'BALANCE_LABEL_ADJ']);
function accountPageOut(reason: string, text: string): boolean {
  if (hasDigitRun(text, 3)) return false;
  if (ACCOUNT_PAGE_OUT_ADJ.has(reason)) return true;
  if (ACCOUNT_PAGE_OUT_SENTENCE.has(reason)) return compact(text).length >= 24;
  return false;
}

/** D-B1：本人帳戶頁上讀不出字的框只在通知卡片，和帳號、餘額那幾列（表格的 x 範圍內）裡遮；圖示、選單、注意事項不遮。 */
const ACCOUNT_ROW_REASONS: ReadonlySet<string> = new Set(['ACCOUNT_PATTERN', 'ACCOUNT_LONG_DIGITS', 'ACCOUNT_MASKED', 'BALANCE_COLUMN_HEADER', 'UNLABELED_ACCOUNT_CARD', 'AVAILABLE_CREDIT', 'BALANCE_LABEL_ADJ', 'BALANCE_LABEL_INLINE', 'CARD_LUHN', 'CARD_FORMAT', 'CARD_MASKED', 'CARD_LAST4']);
function accountPageUnreadable(regions: readonly Region[], cands: readonly Candidate[], boxes: readonly TextBox[]): Region[] {
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const ins = cands.filter((c) => ACCOUNT_ROW_REASONS.has(c.reason)).map((c) => byId.get(c.boxId)).filter((b): b is TextBox => !!b);
  const out: Region[] = regions.filter((r) => r.kind === 'notif');
  if (!ins.length) return out;
  const hs = ins.map((b) => b.rect.h).sort((a, b) => a - b);
  const h = hs[hs.length >> 1] as number;
  const x0 = Math.min(...ins.map((b) => b.rect.x)) - 2 * h, x1 = Math.max(...ins.map((b) => b.rect.x + b.rect.w)) + 2 * h;
  ins.forEach((b, i) => out.push({ id: `account-row#${i}`, kind: 'field', rect: { x: x0, y: b.rect.y - 0.3 * b.rect.h, w: x1 - x0, h: 1.6 * b.rect.h }, seedBoxIds: [b.id], field: { type: 'account', masked: true } }));
  return out;
}

/** 一個候選在 v1 要不要保留；放行時回傳原因。 */
function judge(c: Pick<Candidate, 'boxId' | 'reason'> & { category?: string }, box: TextBox | undefined, J: Judge): ScopeRelease['why'] | null {
  const { regions, owner } = J;
  // v1.7a（PM 12-18，QA 第 25 頁）：登入頁上的驗證碼圖片（讀成「0000」判成 LABEL_ADJ_*）、公告和行銷字上的本人的錢的誤判。
  // 只有 regions.ts 列出的框（登入頁、區域外、驗證碼形狀或公告語境），anywhere 類的其他框照遮
  if (J.login && J.loginRelease.has(c.boxId)) {
    J.outClass.set(c.boxId, 'login');
    return 'out_of_scope';
  }
  // v1.7a.1 D-B1：本人帳戶頁上的選單字、注意事項的長句（見 accountPageOut）
  if (J.accountPage && box && accountPageOut(c.reason, box.text ?? '')) return 'out_of_scope';
  const cls = reasonClassV1(c.reason, box?.text, c.category);
  if (cls === 'anywhere') {
    if (box && J.contact(box, c.reason, c.category) && regionOf(box, J.contactRegions) === null) return 'public_contact';
    return null;
  }
  if (!box) return cls === 'never' || cls === 'finance' ? 'out_of_scope' : null; // 找不到框：不放行（planMasks 會丟 UnlocatableCandidateError）
  // v1.7a（使用者 12-18：登入頁只遮輸入欄位）：登入頁上、任何區域以外的 finance／never 類（宣傳的點數、金額）放行。
  // region 類照 v1.4 fail-closed 保留：AI 科學家 12-18 的表單外 S 清單（真登入頁 tune 43 頁）有 29 個 region 類（上次登入 IP、句中個資、
  // 人名、帳號），PM 條件是清單上每一個都要照遮。anywhere、input 類照遮（安全網）
  if (J.login && (cls === 'finance' || cls === 'never') && regionOf(box, regions) === null) {
    J.outClass.set(box.id, 'login');
    return 'out_of_scope';
  }
  // finance 類：整頁的金融頁，或 v1.3 A 的摘要區塊裡保留。v1.3 E（PM 12-17 晚裁定 3）：金融區域裡被當成車牌的金額（字母是幣別：TWD-1250）也保留；
  // 真的車牌照 never 類（gate 6：租車紀錄、後台的車牌）
  if ((cls === 'finance' || (cls === 'never' && PLATE_AMOUNT_RE.test((box.text ?? '').normalize('NFKC')))) && J.finance.length && regionOf(box, J.finance) !== null) return null;
  if (cls === 'never' || cls === 'finance') {
    // PM 12-17：對話窗格裡不放行任何 v8.2 的遮蔽；要遮的欄位的值裡的車牌是範圍內，保留
    // 個資表單頁（有 'page' 區域 = isPiiForm）的欄位值全部遮，金額也是（PM 12-17：使用者 D3「所有輸入欄位類型都遮」，測試者輸入的金額是輸入）
    if (owner(box.id)?.field?.masked && (FIELD_VALUE_NEVER_KEPT.has(c.reason) || regions.some((r) => r.kind === 'page'))) return null;
    // v1.4 fail-closed（PM 12-18 裁定 0）：任何 v1 區域（欄位、輸入框、通知、對話、清單…）裡都不放行（v1.2 只看對話窗格）；
    // 區域外也只有正面判定 OUT 才放：表格裡的車牌欄（裁定 1），或 moneyOut 的金額類別
    if (regionOf(box, regions) !== null) return null;
    if (cls === 'never' && !PLATE_AMOUNT_RE.test((box.text ?? '').normalize('NFKC'))) {
      if (J.form || !J.plateCue(box)) return null;
      J.outClass.set(box.id, 'plate');
      return 'out_of_scope';
    }
    // v1.5：千分位不對的「金額」（「561,28745」）多半是 OCR 讀錯的卡號、帳號，不放
    if (MALFORMED_AMOUNT_RE.test((box.text ?? '').normalize('NFKC'))) return null;
    const oc = J.moneyOut(box);
    if (!oc) return null;
    J.outClass.set(box.id, oc);
    return 'out_of_scope';
  }
  if (cls === 'input') {
    const o = owner(box.id);
    if (o?.field && !o.field.masked) return 'unmasked_field';
    if (isButtonText(box.text ?? '') || isPlaceholderText(box.text ?? '')) return 'button_or_placeholder';
    return null; // 有標籤的欄位，或沒有標籤的輸入框（fail-closed）
  }
  if (regionOf(box, regions) !== null) return null;
  // v1.4 fail-closed：區域外也照規則遮（v1.3 在這裡放行 'outside_region'）；只有正面判定（不遮的欄位類型，國籍欄的值）才放行
  const o = owner(box.id);
  if (o?.field && !o.field.masked) return 'unmasked_field';
  return null;
}

/**
 * explain 的結果 → v1 的候選、區域、通知卡片。取代 worker 裡的 classify()：
 * ```
 * const { decisions, page } = explain(boxes, pageCtx);
 * const scope = applyScopeV1(boxes, decisions, page, pageCtx);
 * ruleCands = scope.candidates;               // 送 planMasks
 * notifCards = scope.notifCards;              // 整卡遮（inkStatus 'OK' 的合成框）
 * unreadable 只留 regionOf(box, scope.regions) !== null 的（加上前端的數字片段例外）
 * ```
 */
export function applyScopeV1(boxes: readonly TextBox[], decisions: readonly Decision[], page: PageAnalysisV1, ctx: PageContext): ScopeResult {
  const ra = analyzeRegions(boxes, decisions, page, ctx);
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const regionById = new Map(ra.regions.map((r) => [r.id, r]));
  const ownerMap = new Map(ra.fieldValues.map((v) => [v.boxId, regionById.get(v.regionId) as Region]));
  const owner: Owner = (id) => ownerMap.get(id);
  // v1.3 F：規則遮成人名的框（公司線放行的人名否決用）
  const names = new Set(decisions.filter((d) => d.action === 'mask' && (d.reason.startsWith('NAME_') || d.reason === 'LABEL_ADJ_NAME')).map((d) => d.boxId));
  const plates = new Set(decisions.filter((d) => d.reason === 'PLATE_PATTERN').map((d) => d.boxId));
  // 個資填寫頁（explain 的 isPiiForm）：金額、車牌都不放（PM 12-18：輸入欄位的值永遠是 IN，整頁或區域的 OUT 判定不能放掉輸入框裡的值）。
  // 比 regions.ts 的 'page' 區域寬（那裡還要求規則遮了表單輸入框）：寄件單「申報價值」這種沒有認得的標籤的輸入框也算；fail-closed，寧可多遮
  // v1.7a.1 D-B1：本人帳戶頁不是填寫頁（explain 的 isPiiForm 被選單的「繳費/繳稅」這種 FORM_* 誤判撐起來）
  const form = page.isPiiForm === true && ra.accountPage !== true;
  const money = ra.money && { ...ra.money, form };
  // v1.5（PM 12-18 (b)）：個人紀錄的遮罩（公司線放行的列否決用）
  const personal = personRecordIds(decisions.filter((d) => d.action === 'mask'), boxes);
  // v1.5 (c)：後台頁拿掉的金融區域照樣算進判斷（規則遮罩的保留、放行和 v1.4 相同；只是不加自己的錢、不給前端）
  const judgeRegions: Region[] = [...ra.regions, ...(ra.financeKeep ?? []).map((rect, i): Region => ({ id: `finance-keep#${i}`, kind: 'finance', rect, seedBoxIds: [] }))];
  const financeOnly: Region[] = (ra.financeJudge ?? []).map((rect, i): Region => ({ id: `finance-judge#${i}`, kind: 'finance', rect, seedBoxIds: [] }));
  const loginRelease = ra.loginRelease ?? [];
  const loginLabels = ra.loginLabels ?? [];
  const J = makeJudge(boxes, judgeRegions, owner, names, money, plates, personal, financeOnly, ra.login === true, new Set([...loginRelease, ...loginLabels]), ra.accountPage === true);

  const candidates: Candidate[] = [];
  const released: ScopeRelease[] = [];
  const kept = new Set<string>();
  // 公司聯絡方式放行的框：v1 新候選（欄位值、OCR 容錯 email）也不補回去
  const publicOut = new Set<string>();
  for (const d of decisions) {
    if (d.action !== 'mask' || !d.category) continue;
    const why = judge(d, byId.get(d.boxId), J);
    if (why) {
      const oc = J.outClass.get(d.boxId);
      released.push(oc ? { boxId: d.boxId, reason: d.reason, why, outClass: oc } : { boxId: d.boxId, reason: d.reason, why });
      if (why === 'public_contact') publicOut.add(d.boxId);
      continue;
    }
    const c: Candidate = { boxId: d.boxId, category: d.category, reason: d.reason, confidence: d.confidence };
    if (d.span) c.span = d.span;
    candidates.push(c);
    kept.add(d.boxId);
  }
  // v1 新候選（只加遮）：欄位值、聊天預覽、個人頁名字；區域內的 OCR 容錯 email
  for (const s of ra.scopeBoxes) {
    if (kept.has(s.boxId) || publicOut.has(s.boxId) || !byId.has(s.boxId)) continue;
    const k = SCOPE_KIND_REASON[s.kind];
    candidates.push({ boxId: s.boxId, category: k.category, reason: k.reason, confidence: 1 });
    kept.add(s.boxId);
  }
  for (const b of boxes) {
    if (kept.has(b.id) || publicOut.has(b.id) || !FUZZY_EMAIL_RE.test((b.text ?? '').normalize('NFKC')) || regionOf(b, judgeRegions) === null) continue;
    candidates.push({ boxId: b.id, category: 'email', reason: SCOPE_REASONS.EMAIL_FUZZY, confidence: 1 });
    kept.add(b.id);
  }
  candidates.sort((a, b) => (a.boxId < b.boxId ? -1 : a.boxId > b.boxId ? 1 : a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0));
  released.sort((a, b) => (a.boxId < b.boxId ? -1 : a.boxId > b.boxId ? 1 : a.reason < b.reason ? -1 : 1));
  // v1.7a.1（PM 12-19，暫時借用）：登入頁密碼欄的帶狀遮罩走 notifCards 的「整個矩形照畫」通道（web 的 cardMasks），id 是 login-pw#k。
  // 探針的 cards 計數會多算、遮罩來源標成 notif；v1.7b 由前端改成 ScopeResult 的獨立欄位
  const notifCards = [...ra.regions.filter((r) => r.kind === 'notif').map((r) => ({ id: r.id, rect: r.rect })), ...(ra.loginPwBands ?? []).map((rect, i) => ({ id: `login-pw#${i}`, rect }))];
  const outRegions: OutRegion[] = ra.login ? (ra.loginOut ?? []).map((rect) => ({ kind: 'login' as const, rect })) : outRegionsOf(money, ctx, boxes, names);
  return {
    profile: SCOPE_PROFILE, regions: ra.accountPage ? accountPageUnreadable(ra.regions, candidates, boxes) : unreadableRegions(ra.regions, boxes), judgeRegions: ra.regions, loginPage: ra.login === true, loginReleaseIds: loginRelease, loginLabelIds: loginLabels,
    ...(ra.accountPage ? { accountPage: true } : {}),
    candidates, notifCards, released, fieldValues: ra.fieldValues, nameBoxIds: [...names].sort(), outRegions,
  };
}

/**
 * v1.7a D-A1：chat、conversation、profile 區域只遮字大小的讀不出字框。PM 12-18（AI 科學家第 4 項：tune 上只靠「區域內讀不出字」
 * 接住的 S 有 2 個在表單頁的 page 區域，含一個 id_number）：個資填寫頁（isPiiForm）的 page 區域也一樣，只留字大小的，圖片不遮。
 */
const TEXT_SIZE_KINDS: ReadonlySet<Region['kind']> = new Set(['chat', 'conversation', 'profile', 'page']);
const readable = (b: TextBox): boolean => (b.text ?? '').trim() !== '' && b.confidence >= 0.6;
const medianOf = (v: number[]): number => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
};

/**
 * v1.7a（使用者 12-18「圖片不用遮」，PM D-A1）：讀不出字的框要遮的區域 = 欄位、通知卡片，加上帶 maxUnreadableH 的 chat、conversation、profile。
 * 整頁的 page、finance 只給 judge（judgeRegions）。
 */
function unreadableRegions(regions: readonly Region[], boxes: readonly TextBox[]): Region[] {
  const pageH = medianOf(boxes.filter(readable).map((b) => b.rect.h).filter((h) => Number.isFinite(h) && h > 0));
  const out: Region[] = [];
  for (const r of regions) {
    if (r.kind === 'field' || r.kind === 'notif') out.push(r);
    else if (TEXT_SIZE_KINDS.has(r.kind)) {
      const inside = boxes.filter((b) => readable(b) && regionOf(b, [r]) !== null).map((b) => b.rect.h).filter((h) => Number.isFinite(h) && h > 0);
      const m = inside.length ? medianOf(inside) : pageH;
      out.push({ ...r, maxUnreadableH: m > 0 ? 1.6 * m : 0 });
    }
  }
  return out;
}

/**
 * v1.4（PM 12-18 裁定 (iii)）：正面判定 OUT 的區域，給前端判斷讀不出字框旁的金額。整頁的判定（第三方後台、報價板、商品頁）= 整個畫面；
 * 人名表格 = 有遮的人名的列；商品卡片 = 每個購物車標記附近。和 judge 的 moneyOut 同一套判斷（欄位的值的例外只在 judge 裡）。個資填寫頁：沒有。
 */
function outRegionsOf(money: { page: FinancePage; ix: MoneyIx; form: boolean } | undefined, ctx: PageContext, boxes: readonly TextBox[], names: ReadonlySet<string>): OutRegion[] {
  if (!money || money.form) return [];
  const p = money.page;
  const whole = { x: 0, y: 0, w: ctx.frameWidth, h: ctx.frameHeight };
  const kind = p.admin ? 'admin' : p.quote ? 'quote' : p.productPage ? 'product_page' : null;
  const out: OutRegion[] = kind ? [{ kind, rect: whole }] : [];
  if (!kind && p.people) for (const r of nameRows(boxes, names)) out.push({ kind: 'people', rect: { x: r.x, y: r.y - 0.25 * r.h, w: r.w, h: 1.5 * r.h } });
  for (const rect of productCardRects(money.ix)) out.push({ kind: 'product_card', rect });
  // 和框的順序無關：整頁的在前，其餘依 kind、y、x、w、h 排序，相同的只留一個（同一列的兩個人名）
  const rank = (o: OutRegion) => (o.kind === 'people' || o.kind === 'product_card' ? 1 : 0);
  const key = (o: OutRegion) => [rank(o), o.kind, o.rect.y, o.rect.x, o.rect.w, o.rect.h] as const;
  out.sort((a, b) => {
    const ka = key(a), kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i]! < kb[i]! ? -1 : 1;
    return 0;
  });
  return out.filter((o, i) => i === 0 || key(o).some((v, j) => v !== key(out[i - 1]!)[j]));
}

/** 框落在哪個正面 OUT 區域（中心在裡面，或 ≥ 50% 面積重疊，和 regionOf 相同）；沒有 → null。 */
export function outRegionOf(box: Pick<TextBox, 'rect'>, out: readonly OutRegion[]): OutRegion['kind'] | null {
  const b = box.rect, cx = b.x + b.w / 2, cy = b.y + b.h / 2, area = b.w * b.h;
  for (const o of out) {
    const q = o.rect;
    if (cx >= q.x && cx <= q.x + q.w && cy >= q.y && cy <= q.y + q.h) return o.kind;
    const ix = Math.min(b.x + b.w, q.x + q.w) - Math.max(b.x, q.x), iy = Math.min(b.y + b.h, q.y + q.h) - Math.max(b.y, q.y);
    if (area > 0 && ix > 0 && iy > 0 && ix * iy >= 0.5 * area) return o.kind;
  }
  return null;
}

/**
 * 其他來源的候選（lineCandidates 的行片段）照同一張理由表過濾。unreadable 與 unreadableNeighborCandidates 不走這裡（前端處理：
 * unreadable 用 regionOf ＋ 數字片段例外；鄰框候選不過濾）。
 */
export function scopeFilterCandidates(cands: readonly Candidate[], boxes: readonly TextBox[], scope: Pick<ScopeResult, 'regions' | 'fieldValues'> & { nameBoxIds?: readonly string[]; judgeRegions?: readonly Region[]; loginPage?: boolean; loginReleaseIds?: readonly string[]; loginLabelIds?: readonly string[]; accountPage?: boolean }): { kept: Candidate[]; released: ScopeRelease[] } {
  const byId = new Map(boxes.map((b) => [b.id, b]));
  // v1.7a：判斷用 judgeRegions（= v1.6.1 的區域，含 page、finance）；舊的呼叫端沒有時退回 regions
  const jr = scope.judgeRegions ?? scope.regions;
  const regionById = new Map(jr.map((r) => [r.id, r]));
  const ownerMap = new Map(scope.fieldValues.map((v) => [v.boxId, regionById.get(v.regionId) as Region]));
  const kept: Candidate[] = [];
  const released: ScopeRelease[] = [];
  // 行片段：人名否決用 applyScopeV1 的 nameBoxIds，再加上這批候選裡的人名
  const names = new Set([...(scope.nameBoxIds ?? []), ...cands.filter((c) => c.reason.startsWith('NAME_') || c.reason === 'LABEL_ADJ_NAME').map((c) => c.boxId)]);
  const J = makeJudge(boxes, jr, (id) => ownerMap.get(id), names, undefined, new Set(), personRecordIds(cands, boxes), [], scope.loginPage === true, new Set([...(scope.loginReleaseIds ?? []), ...(scope.loginLabelIds ?? [])]), scope.accountPage === true);
  for (const c of cands) {
    const why = judge(c, byId.get(c.boxId), J);
    if (why) released.push({ boxId: c.boxId, reason: c.reason, why });
    else kept.push(c);
  }
  return { kept, released };
}
