import type { Candidate, Category, Rect, TextBox } from '../types.js';
import type { Decision } from '../policy/classify.js';
import type { PageContext } from '../policy/context.js';
import { personRecordIds, publicContactJudge, type ContactJudge } from './contact.js';
import { inProductCard, productCardRects, type FinancePage, type MoneyIx } from './money.js';
import { reasonClassV1 } from './reasons-v1.js';
import { compact } from '../policy/text.js';
import { analyzeRegions, formInputValue, hasDigitRun, isButtonText, isPlaceholderText, linkLike, regionOf, unreadableBox, type PageAnalysisV1, type ScopeCandidateKind } from './regions.js';
import { SCOPE_PROFILE, SCOPE_REASONS, type InputRect, type InputRectMode, type NotifCard, type OutRegion, type Region, type ScopeOutClass, type ScopeRelease, type ScopeResult } from './types.js';
import { maskedText, piiShape, yearContextOf } from './shape.js';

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
  /** v1.8a 形狀原則（見 shapeKeep）：輸入框內容的框、通知卡片（含登入頁密碼帶）、對話窗格開關和對話區域。 */
  inputIds: ReadonlySet<string>;
  cards: readonly Pick<NotifCard, 'rect'>[];
  /** 通知 P1：沒收成卡片的通知候選（ScopeResult.notifSoft）；裡面 v1.7a.1 保留的候選照遮，不加新的。 */
  soft: readonly Pick<NotifCard, 'rect'>[];
  chatStrict: boolean;
  /** v1.8a P0：個資填寫頁（只給放行白名單的人名用；金額等規則照 form）。 */
  piiForm: boolean;
  /** v1.8a P0／r2：人名的判斷（姓名標籤、角色標籤、Windows 通知區塊）。 */
  names: NameCtx;
  chatRegions: readonly Region[];
  /** v1.8a (c)2：相鄰的框是不是年份語境（©、年、版權、日期）。 */
  yearCtx: (b: TextBox) => boolean;
};
/** v1.8a：形狀原則的輸入（applyScopeV1 算好，scopeFilterCandidates、scopeShapeFilter 從 ScopeResult 讀）。 */
type ShapeOpts = { inputIds?: ReadonlySet<string>; cards?: readonly Pick<NotifCard, 'rect'>[]; soft?: readonly Pick<NotifCard, 'rect'>[]; chatStrict?: boolean; piiForm?: boolean };
/**
 * money 是 analyzeRegions 的金融頁判斷；沒有（scopeFilterCandidates）或 form（個資填寫頁：輸入欄位的值永遠是 IN，PM 12-18）時，金額一律照規則遮。
 */
const makeJudge = (boxes: readonly TextBox[], regions: readonly Region[], owner: Owner, names?: ReadonlySet<string>, money?: { page: FinancePage; ix: MoneyIx; form: boolean }, plates: ReadonlySet<string> = new Set(), personal?: ReadonlySet<string>, financeOnly: readonly Region[] = [], login = false, loginRelease: ReadonlySet<string> = new Set(), accountPage = false, shape: ShapeOpts = {}): Judge => ({
  inputIds: shape.inputIds ?? new Set(),
  cards: shape.cards ?? [],
  soft: shape.soft ?? [],
  chatStrict: shape.chatStrict === true,
  piiForm: shape.piiForm === true,
  names: makeNameCtx(boxes),
  chatRegions: regions.filter((r) => r.kind === 'chat' || r.kind === 'conversation'),
  yearCtx: yearContextOf(boxes),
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

// ---------------------------------------------------------------------------------------------
// v1.8a 形狀原則（使用者 12-19「人名也不用遮，照你的原則做」；PM 核准）：保留 = v1.7a.1 保留 ∧（通知卡片 ∨ 輸入框內容 ∨ 形狀）
// ---------------------------------------------------------------------------------------------

/** 對話窗格的開關（PM 12-19：等使用者回覆聊天內容要不要照遮；預設照新原則 = 沒有形狀就放）。applyScopeV1 的 opts 可以蓋掉。 */
export const CHAT_STRICT_DEFAULT = false;
/** 通知內文（規則只在偵測到的通知卡片裡給）：照遮。 */
const NOTIF_REASONS: ReadonlySet<string> = new Set(['NOTIF_TEXT', 'NOTIF_REGION_TEXT']);
/** ③ 本身就是密碼或驗證碼格子的遮罩（OTP 一格只有一位數字，形狀接不住）：照遮。 */
const SECRET_REASONS: ReadonlySet<string> = new Set(['PASSWORD_DOTS', 'CODE_CELLS']);
/**
 * 金額（PM 12-19 補充 1：「自己的錢 IN、商品價格 OUT」不變）：v1.7a.1 的金額判斷留下的，框裡有數字就照遮（「45」「NT$ 0」）；
 * 沒有任何數字的（選單的「信託帳戶餘額查詢」、注意事項的「可用餘額」）放行。
 */
const MONEY_REASONS: ReadonlySet<string> = new Set(['BALANCE_LABEL_INLINE', 'BALANCE_LABEL_ADJ', 'AVAILABLE_CREDIT', 'UNLABELED_ACCOUNT_CARD', 'UNLABELED_HERO_AMOUNT', 'BALANCE_COLUMN_HEADER', 'UNKNOWN_AMOUNT_DEFAULT_MASK', SCOPE_REASONS.OWN_MONEY]);
/** U2（PM 12-19：使用者的必遮清單有「使用者代號」）：帳號類規則留下的、純文字顯示的使用者代號。 */
const ACCOUNT_RULE_REASONS: ReadonlySet<string> = new Set(['LABEL_ADJ_ACCOUNT', 'ACCOUNT_PATTERN', 'ACCOUNT_LONG_DIGITS', 'ACCOUNT_MASKED', 'ACCOUNT_SHAPE', 'ACCOUNT_SHAPE_NEAR_NAME', 'ACCOUNT_NETWORK_ADDRESS', 'ACCOUNT_PERSON_ISSUED']);
/**
 * U2 也看的其他帳密標籤規則（12-19 gate：稽核紀錄的「iwu90」在密碼欄旁、「ttsai77」在 email 欄旁、卡片 UID 在卡號欄旁）。
 * 只用英數混合或含 ._- 的代號形狀，不用 (c)1 的全字母規則。
 */
const CODE_LABEL_REASONS: ReadonlySet<string> = new Set(['LABEL_ADJ_CARD', 'LABEL_ADJ_EMAIL', 'PASSWORD_LABEL_ADJ', 'FREE_TEXT_SECRET', 'FREE_TEXT_PII']);
/** (c)1 的值也可能和編號標籤、「Add me:」寫在同一框（「員工編號 ken.」「會員編號 avad」「Add me: isaacp」）：看標籤後面的那個 token。 */
const ID_CUE_TOKEN_RE = /(?:編號|代號|帳號|帳戶|使用者名稱|\bid\b|\badd me\b|\busername\b|\buser\s*id\b|\blogin\b)\s*[:：]?\s*(@?[A-Za-z][A-Za-z0-9._-]{2,31})/gi;
const USER_CODE_RE = /^[A-Za-z0-9._-]{4,32}$/;
/** U2 的值：4–32 字的英數 token（沒有空白、沒有中文），英數混合或含 ._-（全字母的「Settings」「Transfer」不算）。 */
export function userCodeShape(text: string): boolean {
  const t = text.normalize('NFKC').trim();
  return USER_CODE_RE.test(t) && /[A-Za-z]/.test(t) && (/\d/.test(t) || /[._-]/.test(t));
}
/** 一框裡的各個 token（括號、引號、冒號切開，結尾的「…」拿掉）：「員工編號 chunhao.29」「林淑怡 (ST81…」。 */
const tokensOf = (text: string): string[] => text.normalize('NFKC').split(/[\s()（）[\]【】<>「」『』,，:：;；"'{}]+/).map((w) => w.replace(/[….]+$/, '')).filter((w) => w !== '');
const userCodeIn = (text: string): boolean => userCodeShape(text) || tokensOf(text).some(userCodeShape);
/**
 * (c)1 全英文字母的使用者名稱（PM 12-19）：帳號類規則（LABEL_ADJ_ACCOUNT／ACCOUNT_*／帳號欄位的值）留下的值，3–32 字、
 * 沒有空白和中文、不是按鈕、選單或介面詞，就遮（使用者清單上的「使用者代號」：「ahsu」「scheng」）。
 */
const LETTER_USER_RE = /^@?[A-Za-z][A-Za-z0-9._-]{2,31}$/;
const UI_WORD_RE = /^(?:settings?|accounts?|username|users?|password|e-?mail|name|nickname|profile|admin|guest|none|null|n\/a|na|unknown|edit|delete|remove|add|search|help|home|menu|more|view|details?|change|update|manage|reset|verify|copy|show|hide|all|active|inactive|enabled|disabled|online|offline|pending|yes|no|true|false|id|uid|login|logout|log-in|log-out|signin|signup|sign-in|sign-up|register|submit|cancel|save|next|back|ok|done)$/i;
function letterUserShape(text: string): boolean {
  const t = text.normalize('NFKC').trim();
  return LETTER_USER_RE.test(t) && !UI_WORD_RE.test(t.replace(/^@/, '')) && !isButtonText(t) && !linkLike(t);
}
const inCards = (b: TextBox, cards: readonly Pick<NotifCard, 'rect'>[]): boolean => {
  const cx = b.rect.x + b.rect.w / 2, cy = b.rect.y + b.rect.h / 2;
  return cards.some((k) => cx >= k.rect.x && cx <= k.rect.x + k.rect.w && cy >= k.rect.y && cy <= k.rect.y + k.rect.h);
};

/**
 * v1.7a.1 保留的候選，在 v1.8a 還要不要遮。看**整框**的文字（worker 送 planMasks 前會拿掉 span、整框遮；一框裡有名字和電話時，
 * explain 只給一個理由，只看 span 會把電話放掉）。U2 另外看 span 那段（「使用者代號：qz4417x」的值）。
 */
function shapeKeep(c: Pick<Candidate, 'boxId' | 'reason' | 'span'>, box: TextBox | undefined, J: Judge): boolean {
  if (!box) return true; // 找不到框：不放行（和 judge 相同）
  if (NOTIF_REASONS.has(c.reason) || SECRET_REASONS.has(c.reason)) return true;
  if (J.inputIds.has(box.id) || inCards(box, J.cards)) return true;
  // 通知 P1（PM 12-19：通知裡的 S 不能被放掉）：沒收成卡片的通知候選裡，v1.7a.1 保留的照遮（只少放、不加遮）
  if (inCards(box, J.soft)) return true;
  // PM 12-19 (B)：個資填寫頁（整頁 page 區域）上「標籤：值」配對的值最可能是輸入框 → LABEL_ADJ_* 照遮（名字、生日也是）；NAME_PATTERN 照形狀原則。
  // v1.8b 的 inputRects 上線後再評估要不要放寬
  if (c.reason.startsWith('LABEL_ADJ_') && J.regions.some((r) => r.kind === 'page')) return true;
  const text = box.text ?? '';
  // 密碼標籤旁讀不出字的框（密碼圓點常讀不出來）：欄位區域沒偵測到時，這是唯一的保護 → 照遮（v1.7a 的 fail-closed 不改）
  if ((c.reason === 'PASSWORD_LABEL_ADJ' || c.reason === 'FREE_TEXT_SECRET') && (text.trim() === '' || !(box.confidence >= 0.6))) return true;
  // PM 12-19：自己的錢 mask→keep 必須是 0。讀不出數字的餘額（AI 科學家清單裡沒有數字的 48 框）也照遮，不看形狀
  if (MONEY_REASONS.has(c.reason)) return true;
  if (piiShape(text, () => J.yearCtx(box))) return true;
  const accountRule = ACCOUNT_RULE_REASONS.has(c.reason) || (c.reason === SCOPE_REASONS.FIELD_VALUE && J.owner(box.id)?.field?.type === 'account');
  if ((accountRule || CODE_LABEL_REASONS.has(c.reason)) && userCodeIn(text)) return true;
  // (c)1 的全英文帳號：帳號規則；另外密碼、email 標籤旁的單一英文字（12-19 gate：存取紀錄「achen」、全英文密碼「zYHSuJpBKi」）
  const letterUserRule = accountRule || c.reason === 'PASSWORD_LABEL_ADJ' || c.reason === 'LABEL_ADJ_EMAIL';
  if (letterUserRule && (letterUserShape(maskedText(text, c.span)) || letterUserShape(text))) return true;
  if (accountRule && [...text.normalize('NFKC').matchAll(ID_CUE_TOKEN_RE)].some((m) => letterUserShape((m[1] ?? '').replace(/[.]+$/, '')))) return true;
  if (!acceptedRelease(c.reason, text, box, J)) return true;
  return J.chatStrict && regionOf(box, J.chatRegions) !== null;
}

/**
 * PM 12-19 ~12:2x 放行白名單（部署規則：範圍內 mask→keep 只能是 PM 逐類接受的類別）：沒有形狀的 v1.7a.1 遮罩，
 * 只有下面這些才放，其他一律照 v1.7a.1 遮（fail-closed；白名單之後靠 gate 數據逐類擴大，不加特例）：
 * - ≤ 2 個可見字元的片段；
 * - 以箭頭開頭的選單連結（「〉配息紀錄查詢」，QA 第 30 頁；PM 接受的特例）；
 * - 框外的人名和暱稱（NAME_*、SCOPE_PROFILE_NAME；欄位的值、LABEL_ADJ_NAME、填寫頁和姓名標籤旁的照遮，見下面的 v1.8a P0）；國籍欄的值（使用者 12-17 豁免）；
 * - 自由文字和聊天預覽（FREE_TEXT_PII、SCOPE_CHAT_PREVIEW；chatStrict 照舊）— 有通知卡片的頁面除外；聊天預覽在有 notifSoft 的頁面也除外（通知版面後面只接受名字）；
 * - 生日不在白名單裡：PM 接受的是「輸入框外的生日」，v1.8b 的 inputRects 之前分不出哪些在輸入框裡（gate：isPiiForm 沒認出的編輯表單、開戶表單上有 100 個）→ 照遮；
 * - 截斷的 email 本地部分（email 理由、沒有 @）；沒有數字的學號。
 * 稽核紀錄的 actor 執行時分不出版面，照遮。
 */
const NAME_RELEASE_RE = /^NAME_|^SCOPE_PROFILE_NAME$/;
/**
 * v1.8a P0（PM 12-19，QA 第 31 頁「申報人姓名」「配偶姓名」輸入框裡的中文名字被放掉；使用者：輸入框的內容一律遮）：
 * inputRects 能分辨輸入框以前，下列人名照 v1.7a.1 遮（fail-closed，寧可在個人資料展示頁多遮）：
 * - 欄位的值（任何類型的欄位區域，含姓名欄的 SCOPE_FIELD_VALUE）和規則的 LABEL_ADJ_NAME（緊鄰姓名標籤）；
 * - 個資填寫頁上整框的人名（嵌在句子裡的 NAME_EMBEDDED 除外：「王小明您好」）；
 * - 左邊同一列或正上方緊鄰姓名類標籤（下面的 NAME_LABEL_RE，含英文 Name、Full name、Recipient、Contact、Cardholder、Account name）的人名；
 * - r2（PM 12-19，QA s2）：標籤和名字黏在同一框的（「姓名林美華」「Name John Smith」）；Windows 通知區塊（app 標頭＋關閉鈕 X 下方）裡的人名。
 * 職稱或角色標籤（負責人、承辦人、師傅、主管…，規則的 NAME_ROLE_LABEL）旁的人名是展示，放行；個資填寫頁上和輸入框裡（v1.8a.1 inputRects）的照遮。
 * 框外的人名（問候語、聊天、清單、通知版面後面的名字）照舊放行。
 */
/** 姓名類的欄位標籤（PM 12-19 r2：中文和英文；結尾比對緊湊形式）。職稱、角色（負責人、承辦人…）不在這裡。 */
// 英文只收 PM 列的（Name、Full name、Recipient、Contact、Cardholder、Account name）和同類的 first/last/legal name；Nickname、Username、Display name 不算（暱稱不遮）
// 契約當事人（v1.8a.1，PM 12-19：QA 第 11 頁「承租人：陳冠宇」照職稱放行了）：承租人、出租人、立約人、借款人、保證人、買方、賣方，和要保人、被保險人、受益人同一類
const NAME_LABEL_RE = /(?:姓名|名字|申報人|納稅義務人|配偶|聯絡人|收件人|寄件人|持卡人|戶名|被保險人|要保人|受益人|法定代理人|監護人|承租人|出租人|立約人|借款人|保證人|買方|賣方|審核人|核准人|建立者|修改者|^name|fullname|firstname|lastname|givenname|familyname|legalname|accountname|accountholder|cardholder(?:name)?|recipient(?:name)?|contact(?:name|person)?)$/;
/** 標籤和名字黏在同一框（「姓名林美華」「收件人：陳家豪」「Name John Smith」，緊湊形式）。 */
// 審核人、核准人、建立者、修改者（PM 12-19 r2）：紀錄、稽核欄位的行為者，照遮（和「稽核 actor 照遮」一致）
const NAME_LABEL_PREFIX_RE = /^(?:姓名|申報人|配偶|聯絡人|收件人|寄件人|持卡人|戶名|被保險人|要保人|受益人|承租人|出租人|立約人|借款人|保證人|買方|賣方|審核人|核准人|建立者|修改者)(?=.)/;
const NAME_LABEL_PREFIX_EN_RE = /^\s*(?:full\s*name|account\s*name|cardholder(?:\s*name)?|recipient|contact|name)\s*(?:[:：]\s*|\s)\S/i;
/** 職稱或角色標籤（PM 12-19 r2 核准的清單：展示，放行；個資填寫頁的欄位裡照遮，輸入框是 v1.8b）。 */
const ROLE_LABEL_RE = /(?:負責人|承辦人|經辦人|經辦|師傅|主管|經理|店長|業務|專員|技師|醫師|老師|講師|窗口|代表人|管理員|作者|講者|主持人|owner|manager|assignee|author|host)$/;
const ROLE_LABEL_PREFIX_RE = /^(?:負責人|承辦人|經辦人|經辦|師傅|主管|經理|店長|業務|專員|技師|醫師|老師|講師|窗口|代表人|管理員|作者|講者|主持人|owner|manager|assignee|author|host)(?=.)/;
/** Windows 通知（toast、通知中心）的關閉鈕：一個字的 X。 */
const CLOSE_GLYPH_RE = /^[…⋯.·]*[x×✕✖]$/; // 「…×」：選單鈕和關閉鈕被讀成一框
type NameCtx = { labelNear: (box: TextBox) => boolean; roleNear: (box: TextBox) => boolean; roleOwner: (region: Region | undefined) => boolean; toastNear: (box: TextBox) => boolean };
const makeNameCtx = (boxes: readonly TextBox[]): NameCtx => {
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const short = boxes.map((b) => ({ b, t: compact(b.text ?? '') })).filter((x) => x.t.length > 0 && x.t.length <= 16);
  const labels = short.filter((x) => NAME_LABEL_RE.test(x.t)).map((x) => x.b);
  const roles = short.filter((x) => ROLE_LABEL_RE.test(x.t)).map((x) => x.b);
  // 左邊同一列：垂直中心在對方的高度內，間隔 ≤ 12 個字高（標籤欄和值欄常隔很遠）；正上方：水平重疊，下緣離框的上緣 ≤ 2.5 個字高
  const near = (cands: readonly TextBox[]) => (box: TextBox): boolean => {
    const { x, y, w, h } = box.rect;
    const cy = y + h / 2;
    return cands.some((l) => {
      if (l.id === box.id) return false;
      const r = l.rect;
      if (Math.abs(r.y + r.h / 2 - cy) <= 0.5 * Math.max(r.h, h) && r.x + r.w <= x + 0.25 * h && x - (r.x + r.w) <= 12 * h) return true;
      return r.x < x + w && x < r.x + r.w && r.y + r.h <= y + 0.25 * h && y - (r.y + r.h) <= 2.5 * h;
    });
  };
  // Windows 通知的區塊（PM 12-19 r2，第 45、46 頁）：同一列右端有關閉鈕 X 的短標頭（app 名稱：「FabrikamMail」「ContosoChat」），
  // 標頭下方 6 個標頭字高、從標頭左邊 4 個字高到 X 的右緣
  const toasts: Rect[] = [];
  for (const c of short) {
    if (!CLOSE_GLYPH_RE.test(c.t) || c.b.rect.w > 2.5 * c.b.rect.h) continue;
    const X = c.b.rect, cy = X.y + X.h / 2;
    for (const hd of short) {
      const r = hd.b.rect;
      if (hd.b === c.b || hd.t.length < 2 || hd.t.length > 24 || (hd.t.match(/\d/g)?.length ?? 0) > 2 || /[:：]/.test(hd.b.text ?? '')) continue;
      if (Math.abs(r.y + r.h / 2 - cy) > 0.7 * Math.max(r.h, X.h) || r.x + r.w > X.x || X.x - (r.x + r.w) > 20 * r.h || X.x - (r.x + r.w) < 2 * r.h) continue;
      if (X.h > 1.8 * r.h) continue;
      const x0 = r.x - 4 * r.h;
      toasts.push({ x: x0, y: r.y, w: X.x + X.w - x0, h: r.h + 6 * r.h });
    }
  }
  const inRect = (b: TextBox, q: Rect) => { const cx = b.rect.x + b.rect.w / 2, cyb = b.rect.y + b.rect.h / 2; return cx >= q.x && cx <= q.x + q.w && cyb >= q.y && cyb <= q.y + q.h; };
  return {
    labelNear: near(labels),
    roleNear: near(roles),
    roleOwner: (region) => !!region && region.seedBoxIds.some((id) => ROLE_LABEL_RE.test(compact(byId.get(id)?.text ?? ''))),
    toastNear: (box) => toasts.some((q) => inRect(box, q)),
  };
};
const FREE_TEXT_RELEASE = new Set(['FREE_TEXT_PII', 'SCOPE_CHAT_PREVIEW']);
// 稽核／系統日誌的「user=帳號」（PM 12-19：稽核 actor 照遮）：自由文字裡帶帳號鍵值的，不算放行的自由文字
const LOG_ACCOUNT_KV_RE = /(?:^|[\s\[(,;|])(?:user(?:name)?|uid|account|acct|login|actor|operator|email|帳號|使用者|操作者)\s*[=:：]\s*[^\s=]{2,}/i;
function acceptedRelease(reason0: string, text: string, box: TextBox, J: Judge): boolean {
  const t = text.normalize('NFKC').trim();
  // 欄位值（SCOPE_FIELD_VALUE）看欄位類型：姓名欄 = 人名、國籍欄（使用者 12-17 豁免）；其他類型照遮
  const ft = reason0 === SCOPE_REASONS.FIELD_VALUE ? J.owner(box.id)?.field?.type : undefined;
  if (ft === 'nationality') return true;
  const reason = ft === 'name' ? 'NAME_FIELD' : reason0;
  if ([...t.replace(/[\s*•·●○_\-—–.…]+/g, '')].length <= 2) return true;
  if (/^[〉>›»▸►]/.test(t)) return true;
  if (reason === 'NAME_FIELD' || reason === 'LABEL_ADJ_NAME' || NAME_RELEASE_RE.test(reason)) {
    const ct = compact(t);
    if (NAME_LABEL_PREFIX_RE.test(ct) || NAME_LABEL_PREFIX_EN_RE.test(t)) return false; // 「姓名林美華」「Name John Smith」：欄位，照遮
    if (J.names.toastNear(box)) return false; // Windows 通知的區塊
    const owner = J.owner(box.id);
    // 職稱或角色標籤（「負責人：王淑芬」「承辦人 黃志明」、規則的 NAME_ROLE_LABEL）：展示，放行
    // 個資填寫頁上照遮（v1.8a.1，PM 12-19 r2「填寫頁欄位裡的職稱照遮」）：填寫頁整頁是輸入區域（PM 12-17），職稱標籤（「負責人」）本身不會變成欄位區域，
    // 所以用頁面判斷，不用 owner.field
    if ((ROLE_LABEL_PREFIX_RE.test(ct) || reason === 'NAME_ROLE_LABEL' || J.names.roleNear(box) || J.names.roleOwner(owner)) && !J.piiForm) return true;
    if (reason === 'NAME_FIELD' || reason === 'LABEL_ADJ_NAME' || owner?.field) return false;
    if (J.piiForm && reason !== 'NAME_EMBEDDED') return false;
    return !J.names.labelNear(box);
  }
  if (reason === 'SCOPE_CHAT_PREVIEW') return J.cards.length === 0 && J.soft.length === 0;
  if (FREE_TEXT_RELEASE.has(reason)) return J.cards.length === 0 && !LOG_ACCOUNT_KV_RE.test(t);
  if (/EMAIL/.test(reason) && !t.includes('@')) return true;
  if (/STUDENT/.test(reason) && !/\d/.test(t)) return true;
  return false;
}

/**
 * v1.8a：讀不出字的框只在通知卡片、輸入框（登入頁的登入欄位、個資填寫頁的欄位和整頁 page、D-B1 帳號和餘額的那幾列）裡遮；
 * 對話、聊天列只在 chatStrict 時。個人頁、展示頁和選單的欄位區域不再遮讀不出字的框。
 */
function shapeUnreadableRegions(regions: readonly Region[], inputRegionIds: ReadonlySet<string>, chatStrict: boolean, soft: readonly Rect[] = []): Region[] {
  const kept = shapeUnreadableKinds(regions, inputRegionIds, chatStrict);
  if (!soft.length) return kept;
  // PM 12-19「範圍內 mask→keep 和部署版比必須是 0」：notifSoft（通知候選、時間錨點範圍）裡退回 v1.7a.1 的遮法：
  // v1.8a 拿掉的區域只留它和 notifSoft 的交集（不會比 v1.7a.1 多遮）
  const keptIds = new Set(kept.map((r) => r.id));
  const out = [...kept];
  for (const r of regions) {
    if (keptIds.has(r.id)) continue;
    soft.forEach((s, i) => {
      const x = Math.max(r.rect.x, s.x), y = Math.max(r.rect.y, s.y);
      const w = Math.min(r.rect.x + r.rect.w, s.x + s.w) - x, h = Math.min(r.rect.y + r.rect.h, s.y + s.h) - y;
      if (w > 0 && h > 0) out.push({ ...r, id: `${r.id}~soft${i}`, rect: { x, y, w, h } });
    });
  }
  return out;
}

/**
 * v1.8a.1 inputRects（前端設計 §5.1）：文字框歸到哪個輸入框。交集面積 ÷ 文字框面積 ≥ 0.6，而且文字框的垂直中心在框裡；跨兩個框取交集大的。
 * placeholder、按鈕字、選單字（formInputValue）和欄位標籤（exclude：欄位區域的種子框、登入頁的標籤框）不算框裡的值，
 * 上鎖的框除外（v1.8b 逐框 add：locked[i]，框裡的字一律算，只看幾何）。被排除的字只能歸到上鎖的框。
 */
function assignInputRects(boxes: readonly TextBox[], rects: readonly Rect[], exclude: ReadonlySet<string>, locked: readonly boolean[]): { ids: string[]; byRect: string[][] } {
  const byRect: string[][] = rects.map(() => []);
  const ids: string[] = [];
  for (const b of boxes) {
    const value = !exclude.has(b.id) && formInputValue(b);
    const area = b.rect.w * b.rect.h;
    if (!(area > 0)) continue;
    const cy = b.rect.y + b.rect.h / 2;
    let best = -1, bestArea = 0;
    rects.forEach((r, i) => {
      if (!value && !locked[i]) return;
      if (cy < r.y || cy > r.y + r.h) return;
      const w = Math.min(b.rect.x + b.rect.w, r.x + r.w) - Math.max(b.rect.x, r.x), h = Math.min(b.rect.y + b.rect.h, r.y + r.h) - Math.max(b.rect.y, r.y);
      const a = w > 0 && h > 0 ? w * h : 0;
      if (a >= 0.6 * area && a > bestArea) { best = i; bestArea = a; }
    });
    if (best >= 0) { byRect[best]!.push(b.id); ids.push(b.id); }
  }
  return { ids: ids.sort(), byRect: byRect.map((l) => l.sort()) };
}

/** 單框的模式：v1.8b 逐框 add 的 'locked'（InputRect.add === true）、'add'（全域 add，有排除）、'recall'。 */
type RectMode = 'locked' | InputRectMode;

/**
 * 前端給的框：只收有限、正面積的，夾在影格內（Region.rect 的約定）。單框的 add 決定模式（true → locked、false → recall），沒有就照全域模式。
 * 輸出的索引是清理後的（'input:N' 的 N），不保證等於前端陣列的位置。
 */
function cleanInputRects(rects: readonly InputRect[], ctx: PageContext, mode: InputRectMode): { rects: Rect[]; modes: RectMode[] } {
  const out: Rect[] = [];
  const modes: RectMode[] = [];
  for (const r of rects) {
    if (![r.x, r.y, r.w, r.h].every(Number.isFinite) || r.w <= 0 || r.h <= 0) continue;
    const x = Math.max(0, r.x), y = Math.max(0, r.y);
    const w = Math.min(r.x + r.w, ctx.frameWidth) - x, h = Math.min(r.y + r.h, ctx.frameHeight) - y;
    if (!(w > 0 && h > 0)) continue;
    out.push({ x, y, w, h });
    modes.push(r.add === true ? 'locked' : r.add === false ? 'recall' : mode);
  }
  return { rects: out, modes };
}

/**
 * v1.8a.1：輸入框裡讀不出字的框。add、locked：每個框是一個 'input' 區域（id 'input:N'，種子 = 歸到它的值）；
 * recall：只收回 v1.7a.1 遮、v1.8a 拿掉的區域和框的交集（id '<區域>~inputN'，種類照原區域），不會比 v1.7a.1 多遮。
 * 順序：v1.8a 的區域、recall 框的交集（區域優先）、add／locked 框的 'input' 區域。全部同一模式時和 v1.8a.1 位元相同。
 */
function withInputRegions(out: Region[], base: readonly Region[], rects: readonly Rect[], byRect: readonly string[][], modes: readonly RectMode[]): Region[] {
  const outIds = new Set(out.map((r) => r.id));
  const res = [...out];
  if (modes.some((m) => m === 'recall')) {
    for (const r of base) {
      if (outIds.has(r.id)) continue;
      rects.forEach((q, i) => {
        if (modes[i] !== 'recall') return;
        const x = Math.max(r.rect.x, q.x), y = Math.max(r.rect.y, q.y);
        const w = Math.min(r.rect.x + r.rect.w, q.x + q.w) - x, h = Math.min(r.rect.y + r.rect.h, q.y + q.h) - y;
        if (w > 0 && h > 0) res.push({ ...r, id: `${r.id}~input${i}`, rect: { x, y, w, h } });
      });
    }
  }
  rects.forEach((rect, i) => {
    if (modes[i] !== 'recall') res.push({ id: `input:${i}`, kind: 'input', rect, seedBoxIds: [...byRect[i]!] });
  });
  return res;
}

function shapeUnreadableKinds(regions: readonly Region[], inputRegionIds: ReadonlySet<string>, chatStrict: boolean): Region[] {
  // v1.8a P0：姓名欄（field 類型 name）裡讀不出字的框照 v1.7a.1 遮（輸入框裡讀不出的名字）
  return regions.filter((r) => r.kind === 'notif' || r.kind === 'page' || (r.kind === 'field' && (inputRegionIds.has(r.id) || r.id.startsWith('account-row#') || r.field?.type === 'name')) || (chatStrict && (r.kind === 'chat' || r.kind === 'conversation')));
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
/**
 * applyScopeV1 的選項。inputRects（v1.8a.1，前端設計 §5.1）：前端在 worker 裡從像素找到的輸入框外框，分析影格像素座標（和 TextBox.rect 同單位）。
 * 沒有或是空陣列 → 結果和 v1.8a 完全相同（前端的開關 'off' 就不傳）。
 * inputRectMode 是沒有 add 的框的模式，預設 'recall'（v1.8b，12-31 驗收 add 沒過；v1.8a.1 是 'add'）。框的 add 見 InputRect。
 */
export type ScopeV1Opts = { chatStrict?: boolean; inputRects?: readonly InputRect[]; inputRectMode?: InputRectMode };

export function applyScopeV1(boxes: readonly TextBox[], decisions: readonly Decision[], page: PageAnalysisV1, ctx: PageContext, opts: ScopeV1Opts = {}): ScopeResult {
  const ra = analyzeRegions(boxes, decisions, page, ctx);
  const chatStrict = opts.chatStrict ?? CHAT_STRICT_DEFAULT;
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
  // v1.7a.1（PM 12-19，暫時借用）：登入頁密碼欄的帶狀遮罩走 notifCards 的「整個矩形照畫」通道（web 的 cardMasks），id 是 login-pw#k。
  // 探針的 cards 計數會多算、遮罩來源標成 notif；v1.7b 由前端改成 ScopeResult 的獨立欄位
  const notifCards = [...ra.regions.filter((r) => r.kind === 'notif').map((r) => ({ id: r.id, rect: r.rect })), ...(ra.loginPwBands ?? []).map((rect, i) => ({ id: `login-pw#${i}`, rect }))];
  // v1.8a.1 inputRects：框裡的值和 v1.8a 的輸入框內容取聯集（沒有框 → 和 v1.8a 相同）。v1.8b：沒有 add 的框預設 'recall'
  const { rects, modes } = cleanInputRects(opts.inputRects ?? [], ctx, opts.inputRectMode ?? 'recall');
  const labelIds = new Set<string>([...loginLabels, ...ra.regions.filter((r) => r.kind === 'field').flatMap((r) => r.seedBoxIds)]);
  const ir = rects.length ? assignInputRects(boxes, rects, labelIds, modes.map((m) => m === 'locked')) : null;
  const inputIds = ir ? [...new Set([...(ra.inputIds ?? []), ...ir.ids])].sort() : ra.inputIds ?? [];
  const J = makeJudge(boxes, judgeRegions, owner, names, money, plates, personal, financeOnly, ra.login === true, new Set([...loginRelease, ...loginLabels]), ra.accountPage === true, { inputIds: new Set(inputIds), cards: notifCards, soft: (ra.notifSoft ?? []).map((rect) => ({ rect })), chatStrict, piiForm: form });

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
    // v1.8a 形狀原則：v1.7a.1 保留的，還要是通知卡片、輸入框內容或有個資形狀
    if (!shapeKeep(d, byId.get(d.boxId), J)) {
      released.push({ boxId: d.boxId, reason: d.reason, why: 'no_shape' });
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
    if (!shapeKeep({ boxId: s.boxId, reason: k.reason }, byId.get(s.boxId), J)) continue; // v1.8a：沒有形狀的欄位值、聊天預覽、個人頁名字不加
    candidates.push({ boxId: s.boxId, category: k.category, reason: k.reason, confidence: 1 });
    kept.add(s.boxId);
  }
  for (const b of boxes) {
    if (kept.has(b.id) || publicOut.has(b.id) || !FUZZY_EMAIL_RE.test((b.text ?? '').normalize('NFKC')) || regionOf(b, judgeRegions) === null) continue;
    if (!shapeKeep({ boxId: b.id, reason: SCOPE_REASONS.EMAIL_FUZZY }, b, J)) continue;
    candidates.push({ boxId: b.id, category: 'email', reason: SCOPE_REASONS.EMAIL_FUZZY, confidence: 1 });
    kept.add(b.id);
  }
  // v1.8a.1 'add'（PM 12-19 D1）：框裡讀得出字、還沒遮的值補遮，v1.7a.1 放行的也遮（按鈕字、placeholder 在 assignInputRects 就排除了，
  // 和 judge 的 button_or_placeholder 同一組條件）；讀不出字的框由 'input' 區域遮
  // v1.8b 逐框 add：上鎖的框裡的字用 SCOPE_INPUT_RECT_LOCKED（assignInputRects 沒排除提示字、按鈕字、標籤）
  let rel = released;
  if (ir && modes.some((m) => m !== 'recall')) {
    const added = new Set<string>();
    ir.byRect.forEach((ids, i) => {
      const m = modes[i];
      if (m === 'recall') return;
      for (const id of ids) {
        const b = byId.get(id);
        if (kept.has(id) || !b || unreadableBox(b)) continue;
        candidates.push({ boxId: id, category: 'input_field', reason: m === 'locked' ? SCOPE_REASONS.INPUT_RECT_LOCKED : SCOPE_REASONS.INPUT_RECT, confidence: 1 });
        kept.add(id);
        added.add(id);
      }
    });
    if (added.size) rel = released.filter((r) => !added.has(r.boxId));
  }
  candidates.sort((a, b) => (a.boxId < b.boxId ? -1 : a.boxId > b.boxId ? 1 : a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0));
  rel.sort((a, b) => (a.boxId < b.boxId ? -1 : a.boxId > b.boxId ? 1 : a.reason < b.reason ? -1 : 1));
  const baseUnread = ra.accountPage ? accountPageUnreadable(ra.regions, candidates, boxes) : unreadableRegions(ra.regions, boxes);
  const shaped = shapeUnreadableRegions(baseUnread, new Set(ra.inputRegionIds ?? []), chatStrict, ra.notifSoft ?? []);
  const unreadableOut = ir ? withInputRegions(shaped, baseUnread, rects, ir.byRect, modes) : shaped;
  const outRegions: OutRegion[] = ra.login ? (ra.loginOut ?? []).map((rect) => ({ kind: 'login' as const, rect })) : outRegionsOf(money, ctx, boxes, names);
  return {
    profile: SCOPE_PROFILE,
    regions: unreadableOut,
    judgeRegions: ra.regions, loginPage: ra.login === true, loginReleaseIds: loginRelease, loginLabelIds: loginLabels,
    ...(ra.accountPage ? { accountPage: true } : {}),
    ...(inputIds.length ? { inputBoxIds: inputIds } : {}),
    ...(chatStrict ? { chatStrict: true } : {}),
    ...(ra.notifSoft?.length ? { notifSoft: ra.notifSoft } : {}),
    ...(form ? { piiFormPage: true } : {}),
    candidates, notifCards, released: rel, fieldValues: ra.fieldValues, nameBoxIds: [...names].sort(), outRegions,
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
type FilterScope = Pick<ScopeResult, 'regions' | 'fieldValues'> & { nameBoxIds?: readonly string[]; judgeRegions?: readonly Region[]; loginPage?: boolean; loginReleaseIds?: readonly string[]; loginLabelIds?: readonly string[]; accountPage?: boolean; inputBoxIds?: readonly string[]; notifCards?: readonly Pick<NotifCard, 'rect'>[]; notifSoft?: readonly Rect[]; chatStrict?: boolean; piiFormPage?: boolean };
const shapeOptsOf = (scope: FilterScope): ShapeOpts => ({ inputIds: new Set(scope.inputBoxIds ?? []), cards: scope.notifCards ?? [], soft: (scope.notifSoft ?? []).map((rect) => ({ rect })), chatStrict: scope.chatStrict === true, piiForm: scope.piiFormPage === true });

export function scopeFilterCandidates(cands: readonly Candidate[], boxes: readonly TextBox[], scope: FilterScope): { kept: Candidate[]; released: ScopeRelease[] } {
  const byId = new Map(boxes.map((b) => [b.id, b]));
  // v1.7a：判斷用 judgeRegions（= v1.6.1 的區域，含 page、finance）；舊的呼叫端沒有時退回 regions
  const jr = scope.judgeRegions ?? scope.regions;
  const regionById = new Map(jr.map((r) => [r.id, r]));
  const ownerMap = new Map(scope.fieldValues.map((v) => [v.boxId, regionById.get(v.regionId) as Region]));
  const kept: Candidate[] = [];
  const released: ScopeRelease[] = [];
  // 行片段：人名否決用 applyScopeV1 的 nameBoxIds，再加上這批候選裡的人名
  const names = new Set([...(scope.nameBoxIds ?? []), ...cands.filter((c) => c.reason.startsWith('NAME_') || c.reason === 'LABEL_ADJ_NAME').map((c) => c.boxId)]);
  const J = makeJudge(boxes, jr, (id) => ownerMap.get(id), names, undefined, new Set(), personRecordIds(cands, boxes), [], scope.loginPage === true, new Set([...(scope.loginReleaseIds ?? []), ...(scope.loginLabelIds ?? [])]), scope.accountPage === true, shapeOptsOf(scope));
  for (const c of cands) {
    const box = byId.get(c.boxId);
    const why = judge(c, box, J) ?? (shapeKeep(c, box, J) ? null : 'no_shape');
    if (why) released.push({ boxId: c.boxId, reason: c.reason, why });
    else kept.push(c);
  }
  return { kept, released };
}

/**
 * v1.8a：只套形狀原則（通知卡片 ∨ 輸入框內容 ∨ 形狀），不套 v1.7a.1 的理由表。給 web 的鄰接候選（讀不出字框旁的數字串，
 * lines.ts 的 digitNeighborScan）用：那些候選本來不依區域過濾（PM／核心 12-17），v1.8a 起沒有形狀的（「電話 09」）也放行。
 */
export function scopeShapeFilter(cands: readonly Candidate[], boxes: readonly TextBox[], scope: FilterScope): { kept: Candidate[]; released: ScopeRelease[] } {
  const byId = new Map(boxes.map((b) => [b.id, b]));
  const jr = scope.judgeRegions ?? scope.regions;
  const regionById = new Map(jr.map((r) => [r.id, r]));
  const ownerMap = new Map(scope.fieldValues.map((v) => [v.boxId, regionById.get(v.regionId) as Region]));
  const J = makeJudge(boxes, jr, (id) => ownerMap.get(id), undefined, undefined, new Set(), undefined, [], false, new Set(), false, shapeOptsOf(scope));
  const kept: Candidate[] = [];
  const released: ScopeRelease[] = [];
  for (const c of cands) {
    if (shapeKeep(c, byId.get(c.boxId), J)) kept.push(c);
    else released.push({ boxId: c.boxId, reason: c.reason, why: 'no_shape' });
  }
  return { kept, released };
}
