// 擁有者：AI 科學家（src/policy/）。
/**
 * 敏感資訊判斷政策（policy-engine，architecture-v0.2 §4.1 L3、§6、§7）。
 *
 * 輸入只有 OCR 文字框（網頁版沒有無障礙樹，見 ADR-001），所以全部依文字與版面位置判斷：
 *   1. 通知卡片：寄件者／標題／內文 → notification_text；App 名稱與時間保留；圖示沒有文字框，本來就不會產生候選。
 *   2. 個資樣式：身分證（含檢查碼）、email、卡號（Luhn）、手機／市話、帳號。
 *   3. 欄位標籤旁的值：姓名、地址、生日、密碼、身分證字號……
 *   4. 個資填寫頁：判定後預遮所有輸入欄位的值。
 *   5. 金額：只遮餘額。標籤 → 表格欄標題 → 帳戶卡片／價格情境 → 金融頁大字主金額；都判斷不了的是 unknown，預設遮蔽。
 *
 * 不確定時預設遮蔽（contracts §2）。一般金額絕不輸出為 Candidate（planMasks 會遮所有 Candidate）。
 * 畫面文字只當資料處理，不執行、不影響政策。
 */
import type { Candidate, Category, Rect, TextBox, TextSpan } from '../types.js';
import type { PageContext } from './context.js';
import {
  ACCOUNT_CONTEXT_CUES,
  AVAILABLE_CREDIT_LABELS,
  BALANCE_LABELS,
  FORM_CUES,
  GENERIC_FORM_LABELS,
  V1_FORM_FIELD_LABELS,
  FORM_EDIT_CUES,
  FA_SETTING_TERMS,
  NOTIF_APP_NAMES,
  NOTIF_TIME_RE,
  OTHER_AMOUNT_LABELS,
  PII_LABELS,
  PLACEHOLDER_CUES,
  PRICE_CONTEXT_CUES,
  QUANTITY_LABELS,
  PROMO_CUES,
  ASSET_PAGE_CUES,
  WEAK_OTHER_LABELS,
  COMMERCE_PAGE_CUES,
  STRONG_OTHER_AMOUNT_LABELS,
  EXT_LABELS,
  CARD_TAIL_LABELS,
  PERSON_ISSUED_LABELS,
  V33_PERSON_LABELS,
  USER_COLUMN_HEADERS_STRONG,
  USER_COLUMN_HEADERS_WEAK,
  CARD_BACK_CODE_LABELS,
  HS_CODE_LABELS,
  STAFF_ID_LABELS,
  V81_PII_LABELS,
  V81_STAFF_ID_LABELS,
  V81_BALANCE_LABELS,
  ATTENDANCE_CUE_RE,
  CARD_UID_HEADER_EXACT,
  BADGE_COLUMN_HEADERS,
  UNIT_LABELS,
  UNIT_LABELS_EN_EXACT,
  PICKUP_CODE_LABELS,
  SCHOOL_ID_LABELS,
  ACCOUNT_HEADER_EXACT,
  ACCOUNT_NAME_HEADERS,
  PAYMENT_CODE_LABELS,
  BILL_CODE_LABELS,
  VIN_LABELS,
  MEMBER_BARE_EXACT,
  V81_PHONE_LABELS,
  V81_PASSCODE_LABELS,
  type PiiField,
} from './lexicon.js';
import * as LEXICON from './lexicon.js';
import { KEEP_REASONS, REASON_CODES } from './reasons.js';
import { compoundSurnameStart, urlSensitive, standaloneUsername, commonWordNotName, urlOneTimeOnly, fourCharSingleSurname, vinRunValue, vinRunLoose, vinStandalone, memberIdValue, withNormCache, NO_LABEL_RULES, unitShape, UNIT_STRONG_IN, UNIT_LEAD, pickupCodeValue, userToken, logUserAccount, gluedPieces, shortDigitsValue, isLabelOnlyWithH, compact, containsEmbeddedName, containsSecret, detectPattern, detectPatternWide, looksLikeAddress, looksLikeName, sfFold, surnameNameShape, findTerm, PLATE_RE, fuzzyFindTerm, isNumericLike, lower, parseAmount, type AmountParse, type PatternHit, digitFix, foldTermChars, latinFullName, v1FormLabel, BN_ACTION_CUE_RE, BN_PLAY_RE, BN_STORE_NAV_RE, v1ContentAdd } from './text.js';

export type AmountSemantic = 'balance' | 'other_amount' | 'unknown';

export type Decision = {
  boxId: string;
  action: 'mask' | 'keep';
  /** action 為 mask 時才有。 */
  category?: Category;
  reason: string;
  confidence: number;
  /** 金額方框的語意判斷（非金額方框不填）。 */
  amount?: AmountSemantic;
  /** contracts v0.5：只遮方框中這段文字（UTF-16 [start, end)）；沒有就遮整個框。 */
  span?: TextSpan;
  /**
   * 第八輪（PM 2026-12-16，ADR-015 B）：這個框在版面上的角色。模型那一幀失敗而逐幀 fail-closed 時，前端只留 label 和 header，其餘全遮。
   * 判準刻意保守：有任何數字、像人名、像帳號、同框帶值、或規則判成要遮的框，一律是 content。理由代碼不受影響（模型輸入不變）。
   */
  boxRole: BoxRole;
};
export type BoxRole = 'label' | 'header' | 'content';
/** explain() 內部累積的判定（boxRole 最後才補上）。 */
type RawDecision = Omit<Decision, 'boxRole'>;

export type PageAnalysis = { isPiiForm: boolean; notificationBoxIds: string[] };

type Info = {
  box: TextBox;
  r: Rect;
  cx: number;
  cy: number;
  lower: string;
  compact: string;
  pattern: PatternHit | undefined;
  amount: AmountParse | undefined;
  numeric: boolean;
  piiLabel: PiiField | undefined;
  /** 第六輪 I：這個標籤只有 V33_PERSON_LABELS 認得（不算填寫頁的個資欄位；鍵值配對的值要含數字）。 */
  v33Label: boolean;
  /** 第六輪 K：這個標籤只因「卡片背面末三碼」類說法才是密碼標籤（值只接受 3–4 碼數字或圓點）。 */
  kLabel: boolean;
  /** 第六輪：同框「標籤 值」只因第六輪的標籤才成立（不算填寫頁的個資欄位）。 */
  inline6: boolean;
  /** 第七輪：這個標籤只因第七輪新增的詞才成立（Y、S、Ac、Pc），記下是哪一類：值有額外限制，也不算填寫頁的個資欄位。 */
  label7: R7Kind | undefined;
  /** v8.1 Lx：只因 V81_PII_LABELS 才是標籤。只用來找自己的值；對其他規則仍然不算標籤（isAnyLabel），所以既有的決定都不變（只加遮）。 */
  lxOnly: boolean;
  /** 第七輪：同框「標籤 值」只因第七輪的標籤才成立。 */
  inline7: boolean;
  inlinePii: PiiField | undefined;
  formLabel: boolean;
  placeholder: boolean;
  /** v1 Fa：只因 V1_FORM_FIELD_LABELS 才是標籤。對其他規則不算標籤（isAnyLabel 不看它），只在第 4 步之後找自己的值（延後加遮）。 */
  faLabel: boolean;
};

const PII_FIELD_CATEGORY: Record<PiiField, Category> = {
  id: 'id_number',
  phone: 'phone',
  email: 'email',
  account: 'account',
  card: 'card',
  password: 'password_field',
  name: 'personal_info',
  address: 'personal_info',
  birthday: 'personal_info',
  pii_other: 'personal_info',
  health_finding: 'personal_info',
  health_narrative: 'personal_info',
  body_measure: 'personal_info',
};

const PII_FIELD_REASON: Record<PiiField, string> = {
  id: REASON_CODES.LABEL_ADJ_ID,
  phone: REASON_CODES.LABEL_ADJ_PHONE,
  email: REASON_CODES.LABEL_ADJ_EMAIL,
  account: REASON_CODES.LABEL_ADJ_ACCOUNT,
  card: REASON_CODES.LABEL_ADJ_CARD,
  password: REASON_CODES.PASSWORD_LABEL_ADJ,
  name: REASON_CODES.LABEL_ADJ_NAME,
  address: REASON_CODES.LABEL_ADJ_ADDRESS,
  birthday: REASON_CODES.LABEL_ADJ_BIRTHDAY,
  pii_other: REASON_CODES.LABEL_ADJ_PII_OTHER,
  health_finding: REASON_CODES.LABEL_ADJ_PII_OTHER,
  health_narrative: REASON_CODES.LABEL_ADJ_PII_OTHER,
  body_measure: REASON_CODES.LABEL_ADJ_PII_OTHER,
};

const PATTERN_CATEGORY: Record<PatternHit['kind'], Category> = {
  id: 'id_number',
  email: 'email',
  card: 'card',
  phone: 'phone',
  account: 'account',
  password: 'password_field',
};

// ---------------- 標籤判斷 ----------------
/** 第八輪 boxRole：整框等於這些詞（compact 後）才可能是 label（ADR-015 B，fail-closed 時只留 label、header）。 */
const ROLE_LABEL_VOCAB: ReadonlySet<string> = new Set([...PII_LABELS.flatMap(([, ts]) => ts), ...GENERIC_FORM_LABELS].map((t) => compact(t)));
/** 第八輪 boxRole：也常當選項值出現的標籤詞（tune 集 z2、z4 量到），沒有冒號、星號標記時不算 label。 */
const ROLE_AMBIGUOUS_WORDS: ReadonlySet<string> = new Set(
  ['配偶', '電話', '手機', '市話', '行動電話', 'phone', 'mobile', 'tel', 'email', 'e-mail', '電子郵件', '信箱', '護照', 'passport', '身分證', '身份證', '居留證', 'nationalid', 'education', '常客',
    // 通知的標題（z3：「簡訊驗證碼」「Verification code」「學號」）
    '簡訊驗證碼', '驗證碼', 'verificationcode', 'otp', '學號'].map((t) => compact(t)),
);
/** 第八輪 boxRole（PM 裁定 2026-12-16，寫進 ADR-015）：帳號與憑證類的詞即使在表頭列也不算 header（另外，piiLabel 是 account、password 的也不算）。 */
const ROLE_CREDENTIAL_WORDS: ReadonlySet<string> = new Set(
  ['帳號', '帳戶', '登入帳號', '使用者帳號', '帳號名稱', '使用者名稱', '用戶名', '用戶名稱', '登入名稱', '登入', '密碼', '驗證碼', '簡訊驗證碼',
    'account', 'accountid', 'userid', 'user id', 'username', 'user name', 'login', 'loginid', 'login id', 'password', 'passcode', 'pin', 'otp', 'verificationcode'].map((t) => compact(t)),
);
/** 第八輪 boxRole：表頭列裡、整框等於這些一般欄頭詞（不是個資欄位）也算 header。 */
const ROLE_HEADER_VOCAB: ReadonlySet<string> = new Set([
  ...ROLE_LABEL_VOCAB,
  ...['日期', '時間', '日期時間', '時段', '狀態', '類型', '類別', '分類', '項目', '說明', '內容', '備註', '操作', '動作', '金額', '數量', '單價', '小計', '合計', '總計',
    '編號', '序號', '標題', '主旨', '訊息', '地點', '部門', '角色', '等級', '優先', '來源', '結果', '建立時間', '更新時間',
    'no', 'no.', '#', 'date', 'time', 'datetime', 'status', 'type', 'category', 'item', 'description', 'details', 'note', 'notes', 'action', 'actions',
    'amount', 'qty', 'quantity', 'price', 'total', 'subtotal', 'id', 'ref', 'reference', 'location', 'department', 'role', 'level', 'priority', 'source',
    'result', 'created', 'updated', 'title', 'subject', 'message'].map((t) => compact(t)),
]);

const MAX_LABEL_LEN = 28;
/** 標籤字高上限（邏輯 px）。OCR 方框高約為字級的 0.95×（tesseract）到 1.45×（PP-OCR），28 涵蓋到約 19px 的標籤字。 */
const MAX_LABEL_FONT = 28;

/** 第七輪新增的標籤類別（只在第六輪的標籤都沒命中時才看）。 */
// 第八輪的 vin（Vn）、member（Mb）也走同一套機制：值有額外限制、不算填寫頁的個資欄位、use7 = false 時不看。
type R7Kind = 'pickup' | 'school' | 'acct' | 'pay' | 'bill' | 'carduid' | 'vin' | 'member';
const R7_FIELD: Record<R7Kind, PiiField> = { pickup: 'password', school: 'account', acct: 'account', pay: 'password', bill: 'account', carduid: 'account', vin: 'account', member: 'account' };
function r7LabelKind(text: string): R7Kind | undefined {
  // 標籤詞要佔框的大部分（框比詞最多多 6 個字）：「…您的包裹已放置於管理室，取件碼」這種句子不是標籤
  const short = (terms: readonly string[]) => { const t = findTerm(text, terms); return t !== undefined && compact(text).length - compact(t).length <= 6; };
  if (NO_LABEL_RULES.Y && short(PICKUP_CODE_LABELS)) return 'pickup';
  if (NO_LABEL_RULES.Pc && short(PAYMENT_CODE_LABELS)) return 'pay';
  if (NO_LABEL_RULES.Pc && short(BILL_CODE_LABELS)) return 'bill';
  if (NO_LABEL_RULES.S && (short(SCHOOL_ID_LABELS) || short(STAFF_ID_LABELS) || (NO_LABEL_RULES.Lx && short(V81_STAFF_ID_LABELS)))) return 'school';
  if (NO_LABEL_RULES.Cu && CARD_UID_HEADER_EXACT.includes(compact(text))) return 'carduid';
  // Ac：整框就是 Account／Login（Account balance、My account 不算）
  if (NO_LABEL_RULES.Ac && ACCOUNT_HEADER_EXACT.includes(compact(text))) return 'acct';
  // 第八輪 Vn：VIN、車身／車架號碼、引擎號碼（v3.5 第 1 條）；Mb：整框就是「會員／Member」
  if (NO_LABEL_RULES.Vn && (short(VIN_LABELS) || (NO_LABEL_RULES.Vh && /^v[il1]?n(?:no|#|number)?$/.test(compact(text))))) return 'vin'; // Vh：OCR 讀錯的欄頭（VlN、V1N、V|N）
  if (NO_LABEL_RULES.Mb && MEMBER_BARE_EXACT.includes(compact(text))) return 'member';
  return undefined;
}
/**
 * 第八輪 Vn：VIN 欄、標籤旁的值。可以是完整 17 碼（含 OCR 讀錯的 O、I、Q）、水平捲動後只剩的後段（…793512047、KF317562），
 * 或引擎號碼；開頭可以有「No.」「#」或刪節號，值後面可以接別的字（VIN JTDKB20U793512047 召回）。
 */
function vinValue(text: string): boolean {
  const t = text.normalize('NFKC').trim().replace(/^(?:no\.?|#|[:：])\s*/i, '').replace(/^(?:…|\.{2,3}|⋯)\s*/, '');
  const run = /^[A-Z0-9][A-Z0-9-]*/.exec(t)?.[0] ?? '';
  if (vinRunValue(run) && /^(?:$|[\s　-鿿＀-￯(（])/.test(t.slice(run.length))) return true;
  return NO_LABEL_RULES.Vh && vinRunLoose(text); // Vh：小寫、值中間多切的空白、截斷的前段
}
/**
 * 第七輪 Ac：Account／Login 欄頭或標籤旁的值要像帳號：只有帳號用的英數字和分隔符號（不含冒號、中文、空白），有英文字母，
 * 而且有帳號的分隔符號（hank.lee、s,liu88、CORP\\lee.k）或數字。排除：全大寫的底線代碼（VIEW_PII 是動作名稱）、
 * 只有 1 個數字而且換回字母就是一般英文字的 OCR 錯字（5ecurity）。
 */
function acValue(text: string): boolean {
  const t = text.normalize('NFKC').trim();
  if (!/^[A-Za-z0-9._@\\,，-]{3,40}$/.test(t) || !/[A-Za-z]/.test(t) || NON_PII_SHORT.test(t) || /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(t)) return false;
  if (/[A-Za-z0-9][._\\@,，][A-Za-z0-9]/.test(t)) return true;
  const digits = (t.match(/\d/g) ?? []).length;
  if (digits === 1 && /^[A-Za-z]+$/.test(t.replace(/5/g, 's').replace(/0/g, 'o').replace(/1/g, 'l').replace(/8/g, 'b'))) return false;
  return digits >= 1;
}
/** 第七輪標籤的值限制（避免把旁邊的欄頭、狀態詞、按鈕當成值）。 */
function r7Value(kind: R7Kind, text: string): boolean {
  const t = text.normalize('NFKC').trim();
  switch (kind) {
    case 'pickup':
      return pickupCodeValue(t);
    case 'pay':
      return pickupCodeValue(t) || ((t.match(/\d/g) ?? []).length >= 6 && t.length <= 40);
    case 'bill':
      return (t.match(/\d/g) ?? []).length >= 4;
    case 'school':
      return /\d/.test(t) && t.length <= 24;
    case 'acct':
      return acValue(t);
    case 'carduid':
      // 冒號分隔的十六進位（3D:D0:6B:06）、8–20 碼英數（0498529AA8031E、4F08480E）、或 1–3 字母＋4 碼以上的卡號（V-5350）
      return /^[0-9A-F]{2}(?::[0-9A-F]{2}){3,9}$/i.test(t) || (/^[0-9A-F]{8,20}$/i.test(t) && /\d/.test(t)) || /^[A-Z]{1,3}-?\d{4,10}$/.test(t) || /^\d{6,20}$/.test(t);
    case 'vin':
      return vinValue(t);
    case 'member':
      return memberIdValue(t);
  }
}

/** use6 = false：不看第六輪新增的標籤（K、I），用來判斷一個標籤是不是只因第六輪才成立。use7 = false：不看第七輪新增的標籤。 */
/** v8.1 Lw：命中的 Lx 詞是英文時，整框（去掉結尾的冒號、星號）要剛好是那個詞；中文詞照舊。 */
function lxLatinWhole(text: string, terms: readonly string[]): boolean {
  const hit = findTerm(text, terms);
  if (hit === undefined || !/^[a-z.\s]+$/i.test(String(hit))) return true;
  const whole = compact(text.normalize('NFKC').replace(/[\s:：*＊]+$/, '').replace(/^[\s*＊]+/, ''));
  return terms.some((t) => /^[a-z]+$/.test(t) && whole === t);
}
function piiFieldOf(text: string, use6 = true, use7 = true, useLx = true): PiiField | undefined {
  // 第五輪 N：發給個人的編號（停車證號、門禁卡號、Permit no.、Badge no.）→ account；放在最前面，避免「門禁卡號」先命中卡號
  // 第六輪 K：卡片背面末三碼的通用說法 → 密碼（放最前面：「卡片背面末三碼」不能先被當成卡號）
  if (use6 && NO_LABEL_RULES.K && findTerm(text, CARD_BACK_CODE_LABELS)) return 'password';
  if (NO_LABEL_RULES.N && findTerm(text, PERSON_ISSUED_LABELS)) return 'account';
  // 第六輪 I（指引 v3.3 第 3、9 條）：裝置識別碼、司機／外包人員代號、員編
  if (use6 && NO_LABEL_RULES.I && findTerm(text, V33_PERSON_LABELS)) return 'account';
  for (const [field, terms] of PII_LABELS) if (findTerm(text, terms)) return field;
  // 第七輪：第六輪以前的標籤都沒命中時，才看第七輪新增的詞（不改變既有標籤的類別）
  const k7 = use7 ? r7LabelKind(text) : undefined;
  if (k7) return R7_FIELD[k7];
  // v8.1 Lx：既有的詞表都沒命中時，才看 v8.1 核准的詞（不改變既有標籤的類別）
  if (use7 && useLx && NO_LABEL_RULES.Lx) for (const [field, terms] of V81_PII_LABELS) if (findTerm(text, terms)) {
    if (NO_LABEL_RULES.Lw && !lxLatinWhole(text, terms)) continue;
    return field;
  }
  // v8.1 R-c：聯絡方式、連絡方式、聯繫方式 → 電話（和 Lx 一樣，useLx = false 時不算，所以只用來找自己的值）
  if (use7 && useLx && NO_LABEL_RULES.Rc && findTerm(text, V81_PHONE_LABELS)) return 'phone';
  // v8.1 Lp：通行碼、門禁密碼 → 密碼（和 Lx 一樣，useLx = false 時不算）
  if (use7 && useLx && NO_LABEL_RULES.Lp && findTerm(text, V81_PASSCODE_LABELS)) return 'password';
  // R1：OCR 把標籤裡的字母讀成數字（Security c0de、M0bile、EmaiI、Pers0nal）時，換回字母再比一次
  const unconf = letterFix(text);
  if (unconf !== text) for (const [field, terms] of PII_LABELS) if (findTerm(unconf, terms)) return field;
  return undefined;
}

/** 英文字之間被讀成數字的字母換回來：c0de→code、M0bile→Mobile、Emai1→Emaill（只用於標籤比對）。 */
function letterFix(text: string): string {
  return text.replace(/(?<=[A-Za-z])[0](?=[A-Za-z])|(?<=[A-Za-z]{2})0\b/g, 'o').replace(/(?<=[A-Za-z])[1|](?=[A-Za-z])|(?<=[A-Za-z]{2})[1|]\b/g, 'l').replace(/(?<=[A-Za-z])5(?=[A-Za-z])/g, 's').replace(/(?<=[a-z])I(?=[a-z]|\b)/g, 'l');
}

/** 明確的範例提示：例／範例／e.g.／格式，或 you@、name@ 這類範例值。只有這種 placeholder 可以讓格式型比對不遮（R0a）。 */
function isExamplePlaceholder(text: string): boolean {
  const l = lower(text);
  return /例[：:如]|例如|範例|格式|e\.g\.|eg[:：]|example[:：]|ex[.:：]|sample|such as/.test(l) || /(?<![a-z0-9._%+-])(you|your|name|yourname|user|username|example|someone|xxx)@/.test(l) || /0912[-\s]?345[-\s]?678|a123456789/.test(l);
}

function isPlaceholder(text: string): boolean {
  const l = lower(text);
  return PLACEHOLDER_CUES.some((c) => l.startsWith(c) || (c.length > 3 && l.includes(c)));
}

/** 同框「標籤：值」→ 標籤部分的欄位 */
function inlinePiiField(text: string, use6 = true, use7 = true): PiiField | undefined {
  // 第七輪：只因第七輪的標籤才成立時，值（第一個 token）要通過該類標籤的值限制
  const r7Ok = (head: string, value: string, field: PiiField | undefined): boolean => {
    if (!field || piiFieldOf(head, use6, false) === field) return true;
    const k = r7LabelKind(head);
    const first = /^\S+/.exec(value.normalize('NFKC').trim())?.[0] ?? '';
    return k !== undefined && (r7Value(k, first) || r7Value(k, value));
  };
  const l0 = lower(text);
  // v8.1 Hv：第一個冒號是時刻（「行動電話 · 09:41」）就不是標籤的冒號，改走下面「沒有冒號」那條
  const m = NO_LABEL_RULES.Hv && hvClockColon(l0, l0.indexOf(':')) ? null : /^\s*\*?\s*([^:]{1,20}?)\s*:\s*(.+)$/.exec(l0);
  if (m) {
    const value = (m[2] as string).trim();
    if (!value || isPlaceholder(value)) return undefined;
    const f = piiFieldOf(m[1] as string, use6, use7);
    if (f && NO_LABEL_RULES.Hv && hvNotValue(f, value)) return undefined;
    return r7Ok(m[1] as string, /:\s*(.+)$/.exec(text.normalize('NFKC').replace(/[：﹕]/g, ':'))?.[1] ?? value, f) ? f : undefined;
  }
  // 沒有冒號：「Acct 5241337」「保單號碼 L514098279」「收款人 王小明」
  const t = text.normalize('NFKC').trim();
  const sp = /^(\S{1,12}?)(?:\s+|(?<=[\u4e00-\u9fff])(?=[A-Za-z0-9*]))(.+)$/.exec(t);
  if (!sp) return undefined;
  const head = sp[1] as string;
  const rest = (sp[2] as string).trim();
  const field = piiFieldOf(head, use6, use7);
  if (!field || isPlaceholder(rest)) return undefined;
  if (NO_LABEL_RULES.Hv && hvNotValue(field, rest)) return undefined;
  if (field === 'name') return looksLikeName(rest) ? field : undefined;
  if (field === 'address') return looksLikeAddress(rest) ? field : undefined;
  if (!r7Ok(head, rest, field)) return undefined;
  if (/\d/.test(rest) && /[\d*]{3,}/.test(rest.replace(/[\s-]/g, ''))) return field;
  // 第七輪 Ac：「Account wang_yt Admin」：Account 後面第一個 token 就是帳號形狀
  if (field === 'account' && NO_LABEL_RULES.Ac && r7LabelKind(head) === 'acct' && piiFieldOf(head, use6, false) !== field) return field;
  return undefined;
}

/**
 * v8.1 Na（核心審查 12-16 第 3 點）：NFKC 之後 index 能不能對回原文。每個 code point 單獨 NFKC 後 UTF-16 長度不變，
 * 而且整串的 NFKC 等於逐字 NFKC 的串接（組合字元在字與字之間合成時不成立）。不成立就不給 span → 核心遮整框。
 */
export function nfkcAligned(text: string): boolean {
  let cat = '';
  for (const ch of text) {
    const f = ch.normalize('NFKC');
    if (f.length !== ch.length) return false;
    cat += f;
  }
  return cat === text.normalize('NFKC');
}

/**
 * contracts v0.5：同框「標籤：值」中值的 UTF-16 範圍 [start, end)，讓核心只遮值。
 * 只在 NFKC 正規化不改變長度時產生（index 才能對回原文）；算不出來就不給 span，核心會遮整個框。
 */
export function inlineValueSpan(text: string): TextSpan | undefined {
  const t = text.normalize('NFKC');
  if (t.length !== text.length) return undefined;
  if (NO_LABEL_RULES.Na && !nfkcAligned(text)) return undefined;
  const end = t.trimEnd().length;
  const colon = /^\s*\*?\s*[^:]{1,20}?\s*:\s*/.exec(t);
  const sp = colon ?? /^\s*\S{1,12}?(?:\s+|(?<=[\u4e00-\u9fff])(?=[A-Za-z0-9*]))/.exec(t);
  if (!sp) return undefined;
  const start = sp[0].length;
  return start > 0 && start < end ? { start, end } : undefined;
}

function buildInfo(b: TextBox): Info {
  const l = lower(b.text);
  const c = compact(b.text);
  const pattern = detectPatternWide(b.text);
  let amount = pattern ? undefined : parseAmount(b.text);
  // 同框餘額標籤＋沒有幣別的數字（「購物金餘額 936」「紅利點數 12,000」）
  if (!pattern && !amount && /\d/.test(b.text)) {
    const m = /(\d[\d,]*(?:\.\d+)?)/.exec(b.text.normalize('NFKC'));
    const residue = b.text.normalize('NFKC').replace(/\d[\d,]*(?:\.\d+)?/, ' ').trim();
    if (m && /\d{2,}/.test(m[1] as string) && residue && findTerm(residue, BALANCE_LABELS) && !findTerm(residue, STRONG_OTHER_AMOUNT_LABELS)) amount = { amountText: m[1] as string, residue, masked: false };
  }
  const placeholder = isPlaceholder(b.text);
  const shortLabel = !placeholder && b.fontPx <= MAX_LABEL_FONT && c.length > 0 && c.length <= MAX_LABEL_LEN && !/\d{3,}/.test(c) && !pattern && !amount;
  const inlinePii = inlinePiiField(b.text);
  const piiLabel = shortLabel && !inlinePii ? piiFieldOf(b.text) : undefined;
  // v8.1 Lx：只因 V81 詞才成立的標籤（lxOnly）不算表單標籤，也不算進個資填寫頁的欄位數（只加遮，不改變既有的判斷）
  const lxOnly = piiLabel !== undefined && NO_LABEL_RULES.Lx && piiFieldOf(b.text, true, true, false) === undefined;
  const formLabel =
    shortLabel &&
    !inlinePii &&
    ((piiLabel !== undefined && !lxOnly) ||
      findTerm(b.text, GENERIC_FORM_LABELS) !== undefined ||
      /[:]\s*$/.test(l) ||
      /^\s*\*/.test(l) ||
      /\*\s*$/.test(l));
  return {
    box: b,
    r: b.rect,
    cx: b.rect.x + b.rect.w / 2,
    cy: b.rect.y + b.rect.h / 2,
    lower: l,
    compact: c,
    pattern,
    amount,
    numeric: isNumericLike(b.text) || amount !== undefined,
    piiLabel,
    v33Label: piiLabel === 'account' && NO_LABEL_RULES.I && findTerm(b.text, V33_PERSON_LABELS) !== undefined && piiFieldOf(b.text, false) !== 'account',
    kLabel: piiLabel === 'password' && NO_LABEL_RULES.K && piiFieldOf(b.text, false) !== 'password',
    inline6: inlinePii !== undefined && inlinePiiField(b.text, false) !== inlinePii,
    label7: piiLabel !== undefined && piiFieldOf(b.text, true, false) !== piiLabel ? r7LabelKind(b.text) : undefined,
    lxOnly,
    inline7: inlinePii !== undefined && inlinePiiField(b.text, true, false) !== inlinePii,
    inlinePii,
    formLabel,
    placeholder,
    faLabel: NO_LABEL_RULES.Fa && shortLabel && !inlinePii && !formLabel && piiLabel === undefined &&
      v1FormLabel(b.text, V1_FORM_FIELD_LABELS),
  };
}

// ---------------- v8.1 R-d：同框任何位置的欄位標籤（PM 2026-12-16；核心規格 R-d-inline-label-anywhere.md） ----------------
// 等價原則：同一框的「… L V …」，遮蔽的程度至少要和把 L、V 拆成相鄰兩框時一樣。只在 explain 的 3g 使用（判成 keep 的框 → mask），不改 Info。
/** 標籤詞的比對鍵：小寫、去空白和標點、簡體／日文字形換成繁體。R-d 要求整個視窗「剛好是一個標籤詞」：「電話費」「Hotel」「手機殼」「Telegram」都不是。 */
const rdKey = (s: string): string => foldTermChars(compact(s));
// 快取依 Rh 分開（golden 在同一個程序裡切換旗標）
const RD_TERMS = new Map<boolean, Set<string>>();
function rdTermSet(): Set<string> {
  const hit = RD_TERMS.get(NO_LABEL_RULES.Rh);
  if (hit) return hit;
  const all: string[] = [
    ...CARD_BACK_CODE_LABELS, ...PERSON_ISSUED_LABELS, ...V33_PERSON_LABELS, ...PII_LABELS.flatMap(([, t]) => t),
    ...PICKUP_CODE_LABELS, ...PAYMENT_CODE_LABELS, ...BILL_CODE_LABELS, ...SCHOOL_ID_LABELS, ...STAFF_ID_LABELS, ...V81_STAFF_ID_LABELS,
    ...CARD_UID_HEADER_EXACT, ...ACCOUNT_HEADER_EXACT, ...VIN_LABELS, ...MEMBER_BARE_EXACT, ...V81_PII_LABELS.flatMap(([, t]) => t), ...V81_PHONE_LABELS, ...V81_PASSCODE_LABELS,
    // Rh（PM 12-16 22:5x）：帳號名稱、使用者名稱這類帳號欄頭也是 R-d 的帳號標籤（「帳號名稱 mayling88」）
    ...(NO_LABEL_RULES.Rh ? ACCOUNT_NAME_HEADERS : []),
  ];
  const set = new Set(all.map(rdKey).filter((k) => k.length > 0));
  RD_TERMS.set(NO_LABEL_RULES.Rh, set);
  return set;
}
/** 標籤後面的尾綴（「電話號碼：」「Phone No.」「ID #」）與值前面要跳過的部分。 */
const RD_SUFFIX_TAIL = /(?:\s*(?:號碼|號|no\.?|number|num|#|[:：﹕]))+$/i;
/** 標籤和值之間的連接詞（核心審查 12-16：「電話請撥 02-…」「帳號是 …」）。 */
const RD_CONNECTIVE = '請撥打|請撥|請打|請洽|請聯絡|請聯繫|請填|撥打|是|為';
const RD_CONNECTIVE_ONLY = new RegExp(`^(?:${RD_CONNECTIVE})$`);
const RD_CONNECTIVE_START = new RegExp(`^(?:${RD_CONNECTIVE})`);
// v8.1 Rg：no／num／number 後面要是詞邊界（「Recipient not home」的 not 不是 No.）；英文的 is／was／are 和中文的「是」一樣是連接詞（「My birthday is 1968-03-28」）
const RD_SUFFIX_HEAD = new RegExp(`^(?:\\s*(?:號碼|no\\.?(?![a-z])|number(?![a-z])|num(?![a-z])|#|[:：﹕=]|(?:is|was|are)(?![a-z])|${RD_CONNECTIVE}))*\\s*`, 'i');
const RD_CJK = /[㐀-鿿豈-﫿]/;
type RdLabel = { s: number; e: number; field: PiiField; v33: boolean; k: boolean; l7: R7Kind | undefined; lxOnly: boolean; role?: boolean };
/**
 * v8.1 Rp（R-d 等價性質 12-16）：人的角色詞當人名標籤。拆成兩框時，值框「林翰雅」「鄭先生」單獨就會被 NAME_PATTERN 遮；
 * 合成一框（「收貨人 林翰雅」「Created by 曾雅」）後，值的開頭要通過 rdNameAt（人名形狀）才遮，span 只到人名。
 */
const RD_ROLE_LABELS = [
  '收貨人', '收件人', '寄件人', '聯絡人', '申請人', '填表人', '經手人', '司機', '騎士', '外送員', '送貨員', '召集人', '主辦人', '主持人',
  '邀請對象', '與會者', '參與者', '出席者', '客戶', '顧客', '房客', '住客', '乘客', '病患', '家長', '店長', '主管', '發言人', '負責人', '承辦人', '經辦人',
  '聯絡窗口', '窗口', '業務', '主治', '醫師', '老師', '導師', '作者', '署名',
  'created by', 'assigned to', 'assignee', 'organizer', 'host', 'attendees', 'guests', 'recipients', 'participants', 'driver', 'customer',
  'owner', 'author', 'contact', 'reporter', 'sender', 'recipient', 'attn', 'by', 'from', 'to',
];
let RD_ROLES: Set<string> | undefined;
const rdRoleSet = (): Set<string> => (RD_ROLES ??= new Set(RD_ROLE_LABELS.map(rdKey)));
const RD_HONORIFIC = /^(?:先生|小姐|女士|太太|同學|老師|醫師|經理|主任)/;
/** 值開頭的人名（rdNameAt）：中文 2–4 字（可接稱謂：「鄭先生」「王小姐」）或拉丁字母 2–4 個首字大寫的字。回傳人名的長度，不是人名回傳 0。 */
function rdNameAt(v: string): number {
  const c = /^[\u4e00-\u9fff○〇*＊]{1,6}/.exec(v);
  if (c) {
    const run = c[0];
    for (let k = Math.min(4, run.length); k >= 2; k--) {
      const cand = run.slice(0, k), tail = run.slice(k);
      if ((tail === '' || RD_HONORIFIC.test(tail)) && looksLikeName(cand)) return tail === '' ? k : k + (RD_HONORIFIC.exec(tail)?.[0].length ?? 0);
    }
    // 姓（或姓名）＋稱謂，後面還有字（「鄭先生您好」「王小姐，」）：looksLikeName('鄭○') 只看姓氏
    for (let k = 1; k <= 3 && k < run.length; k++) {
      const h = RD_HONORIFIC.exec(run.slice(k));
      if (h && (k === 1 ? looksLikeName(`${run[0]}○`) : looksLikeName(run.slice(0, k)))) return k + h[0].length;
    }
    return 0;
  }
  const l = /^[A-Z][a-z]+(?:[ .'-][A-Z][a-z]*\.?){1,3}/.exec(v);
  if (l && (looksLikeName(l[0]) || LX_LATIN_NAME_RE.test(l[0]))) return l[0].length;
  return 0;
}
/**
 * Rp 的「to」前面是這些詞時不是角色詞（「Intro to Machine Learning」「Welcome to Taipei」「Back to Home」）。
 * 用排除表、不用動詞白名單：「update my emergency contact to <人名>」「talked to <人名>」都要遮（golden 敏感 4 框，12-16 23:4x）。
 */
const RD_TO_NOT = /(?:^|\s)(?:intro|introduction|guide|welcome|back|go|up|due|next|how|path|road|journey|according|compared|similar|related|prior|subscribe|subscribed|upgrade|upgraded|downgrade|downgraded|migrate|migrated|convert|converted|translate|translated|add|added|return|returned|listen|listening|jump|skip|scroll)$/i;
/** Rp 的角色詞後面：人名後面直接接下一個標籤詞也算（「客戶 王小明電話 946…」：電話是下一個標籤）。 */
function rdNameLead(v: string): number {
  const k = rdNameAt(v);
  if (k) return k;
  const run = /^[\u4e00-\u9fff]{3,10}/.exec(v)?.[0];
  if (!run) return 0;
  for (let k2 = Math.min(4, run.length - 2); k2 >= 2; k2--) {
    const cand = run.slice(0, k2), tail = run.slice(k2);
    if (!looksLikeName(cand)) continue;
    for (let j = Math.min(8, tail.length); j >= 2; j--) { const L = rdLabelAt(tail, 0, j); if (L && !L.role) return k2; }
  }
  return 0;
}
/** 標籤後面的「值」其實是說明或另一個標籤（核心 golden 12-16 的誤遮）：英文狀態詞開頭（Password changed、Passport expiry、Recipient not home）。 */
const RD_STATUS_WORD = /^(?:changed|updated|reset|expired|expiry|expires|expiration|holder|data|scanned|sent|verified|required|optional|not|will|strength|hint|format|type|status|details|info|information|history|settings|policy|issued|valid|validity|photo|copy|scan|page|on|must|should|can|cannot|does|may|preview|bank)(?=\s|$|[,;:!?](?:\s|$))/u;
/** 值整段只有虛詞（「Security code for」）。開頭是虛詞但後面還有東西的照常判斷（「Update address for Tony Tsai」）。 */
const RD_FUNCTION_ONLY = /^(?:(?:for|of|in|and|or|the|a|an|with|to|is|was|by)\s*)+$/i;
/**
 * 整段只是一個標籤（Rg 用）：沒有數字，全是拉丁字母（≤ 3 個字）或全是中文（≤ 8 字），而且含有欄位標籤詞
 *（「Current password」「National ID」「訂房編號」）。混了值的不算（「address 臺中市東區」「0912345678 地址 …」）。
 */
function labelPhrase(x: string): boolean {
  const t = x.normalize('NFKC').trim().replace(/[:：*＊]+$/, '').trim();
  if (!t || /\d/.test(t)) return false;
  // 核心第二次審查第 2 點：Rp 的角色詞（老師、To、by）不算標籤詞，否則「聯絡人 王老師 電話 …」的「王老師」會被當成標籤
  const lab = (u: string): boolean => { const L = rdLabelAt(u, 0, u.length); return L !== undefined && !L.role; };
  if (lab(t)) return true;
  if (/^[A-Za-z][A-Za-z.'/-]*(?:\s+[A-Za-z][A-Za-z.'/-]*){0,2}$/.test(t)) {
    // 英文的修飾詞在前、標籤名詞在最後（Current password、National ID、Passport number）；最後一個字不是標籤詞就不是標籤（nameIris Okafor）
    const w = t.split(/\s+/), last = w[w.length - 1]!, last2 = w.slice(-2).join(' ');
    const k = lab(last) ? 1 : w.length >= 2 && lab(last2) ? 2 : 0;
    if (!k) return false;
    // 核心第 1 點：前面是人名（「John Smith Phone」：電話在另一個框）就不是標籤
    const pre = w.slice(0, w.length - k).join(' ');
    return !(pre && (rdNameAt(pre) === pre.length || looksLikeName(pre)));
  }
  if (/^[\u4e00-\u9fff]{2,8}$/.test(t)) {
    // 中文：以標籤詞結尾（訂房編號、英文姓名）；前面是人名的不算（核心第 1 點：「王小明電話」）
    for (let k = 2; k < t.length; k++) if (lab(t.slice(t.length - k))) {
      const pre = t.slice(0, t.length - k);
      return !(rdNameAt(pre) === pre.length || looksLikeName(pre));
    }
  }
  return false;
}
/**
 * Sw（span 白名單，PM 12-16 22:3x 裁定 B，取代 Sg）：span 外面只能是標籤詞、角色詞、一般欄頭詞、連接詞、說明詞與標點，否則不給 span、整框遮。
 * 這是「span 外面沒有未知內容」的保證（核心第二次審查：黑名單只能靠量測，白名單可以逐字證明）。
 * 中文逐字、英文逐字（整個字）比對，可以由幾個詞接成（「收件人姓名」「Phone number」）；有數字的字一律不在白名單。
 */
const SW_TERMS = new Map<boolean, Set<string>>();
function swTermSet(): Set<string> {
  const hit = SW_TERMS.get(NO_LABEL_RULES.Rh);
  if (hit) return hit;
  const extra = ['號碼', '號', 'no', 'number', 'num', 'is', 'was', 'are', '的', ...RD_CONNECTIVE.split('|'), ...RD_NOTE_WORDS];
  const set = new Set<string>([...rdTermSet(), ...rdRoleSet(), ...[...ROLE_HEADER_VOCAB].map(rdKey), ...extra.map(rdKey)]);
  // 也常是值的標籤詞（關係「配偶」、客戶分類「常客」）不算
  for (const w of ['配偶', '常客']) set.delete(rdKey(w));
  set.delete('');
  SW_TERMS.set(NO_LABEL_RULES.Rh, set);
  return set;
}
function spanOutsideWhitelisted(out: string): boolean {
  const T = swTermSet();
  for (const chunk of out.normalize('NFKC').split(/[:：﹕=*＊#()（）[\]【】/／,，、|·•;；!?！？「」"'。…]+/)) {
    const units = chunk.match(/[A-Za-z0-9]+(?:[.'’-][A-Za-z0-9]+)*\.?|[\u3400-\u9fff\uf900-\ufaff]|[^\s]/g) ?? [];
    // 純標點的單位（-、.、&）不影響；其他要能整段切成白名單的詞
    const u = units.filter((x) => /[\p{L}\p{N}]/u.test(x));
    if (!u.length) continue;
    const ok = new Array<boolean>(u.length + 1).fill(false);
    ok[0] = true;
    for (let a = 0; a < u.length; a++) {
      if (!ok[a]) continue;
      for (let b = a + 1; b <= Math.min(u.length, a + 12); b++) if (!ok[b] && T.has(rdKey(u.slice(a, b).join(' ')))) ok[b] = true;
    }
    if (!ok[u.length]) return false;
  }
  return true;
}
/** Rg：值前面可以跳過的說明括號（白名單；核心第二次審查第 3 點：括號裡可能就是值，「負責人（王小明）」）。 */
const RD_NOTE_WORDS = ['如有', '若有', '必填', '選填', '非必填', '可不填', '可空白', '選擇性', '中文', '英文', '西元', '民國', '本人', '含區碼', '含國碼', '同上',
  'optional', 'required', 'if any', 'if applicable', 'as on passport', 'as shown on passport', 'as on id', 'as shown on id', 'as on card', 'same as above', 'english', 'chinese',
  'yyyy/mm/dd', 'yyyy-mm-dd', 'mm/dd/yyyy', 'dd/mm/yyyy', 'yyyy.mm.dd'];
const RD_NOTE = RD_NOTE_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/ /g, '\\s*')).join('|');
const RD_NOTE_SKIP = /^(?:[*＊]\s*|[(（][^)）]{1,24}[)）]\s*|[/／,，、|]\s*)/u;
/** 值是括號包起來的人名（「Owner (王小明)」「Assigned to (Iris Okafor)」「負責人（王小明）」，核心第二次審查第 3 點）：回傳括號內人名的 [起點, 長度]。 */
function rdParenName(v: string): [number, number] | undefined {
  const m = /^\s*[(（]\s*([^)）]{2,24}?)\s*[)）]/.exec(v);
  if (!m) return undefined;
  const inner = m[1] as string, k = rdNameAt(inner);
  if (k !== inner.length && !looksLikeName(inner)) return undefined;
  return [m[0].indexOf(inner), inner.length];
}
/** 搜尋框、輸入提示（「搜尋姓名 / 訂房編號」「Search name, unit, phone」）：整框不做 R-d。 */
const RD_PROMPT_BOX = /^\s*(?:搜尋|搜索|查詢|輸入|請輸入|search|find|enter|type)(?![a-z])/i;
function rdPromptOnly(n: string): boolean {
  const m = RD_PROMPT_BOX.exec(n);
  if (!m) return false;
  const parts = n.slice(m[0].length).replace(/(?:…|\.{3})\s*$/, '').split(/[/／,，、|:：]|\s+(?:or|and)\s+|或|及/i).map((p) => p.trim()).filter(Boolean);
  // 每一段都要像欄位名：標籤詞、白名單的詞、以編號／號碼／名稱結尾、或全小寫的英文字（人名會大寫）；人名形狀的不算（「搜尋 王小明」）
  return parts.every((p) => !/\d/.test(p) && compact(p).length <= 12 && rdNameAt(p) === 0 && !looksLikeName(p) &&
    (labelPhrase(p) || spanOutsideWhitelisted(p) || /(?:編號|號碼|單號|代碼|名稱|關鍵字)$/.test(p) || /^[a-z]+(?:\s[a-z]+){0,2}$/.test(p)));
}
/** 視窗 [s, e) 是不是標籤：先試只去掉結尾冒號／# 的原樣（「帳號」「學號」「卡號」這類本身以「號」結尾的詞），再試去掉「號碼／號／no.」後綴的（「電話號碼」→「電話」）。 */
function rdLabelAt(n: string, s: number, e: number): RdLabel | undefined {
  const raw = n.slice(s, e);
  const a = raw.replace(/(?:\s*[:：﹕#])+$/, '').trim(), b = raw.replace(RD_SUFFIX_TAIL, '').trim();
  return rdLabelTry(a, s, e) ?? (b !== a ? rdLabelTry(b, s, e) : undefined);
}
function rdLabelTry(lab: string, s: number, e: number): RdLabel | undefined {
  if (!lab || compact(lab).length > 12) return undefined;
  const fixed = letterFix(lab).replace(/(?<=[a-z])I\b/g, 'l'); // OCR：Te1、TeI → Tel
  if (/\d/.test(fixed)) return undefined;
  if (NO_LABEL_RULES.Rp && !rdTermSet().has(rdKey(fixed)) && rdRoleSet().has(rdKey(fixed))) return { s, e, field: 'name', v33: false, k: false, l7: undefined, lxOnly: false, role: true };
  if (!rdTermSet().has(rdKey(fixed)) && !(NO_LABEL_RULES.Vh && /^v[il1]?n(?:no|#|number)?$/.test(compact(lab)))) return undefined;
  const field = piiFieldOf(lab) ?? piiFieldOf(fixed);
  if (!field) return undefined;
  const l = piiFieldOf(lab) ? lab : fixed;
  return {
    s, e, field,
    v33: field === 'account' && NO_LABEL_RULES.I && findTerm(l, V33_PERSON_LABELS) !== undefined && piiFieldOf(l, false) !== 'account',
    k: field === 'password' && NO_LABEL_RULES.K && piiFieldOf(l, false) !== 'password',
    l7: piiFieldOf(l, true, false) !== field ? r7LabelKind(l) : undefined,
    lxOnly: NO_LABEL_RULES.Lx && piiFieldOf(l, true, true, false) === undefined,
  };
}
type RdTok = { s: number; e: number; cjk: boolean };
/** 以空白、中文／非中文的交界切 token；英數 token 裡黏在一起的「字母標籤＋數字」（Tel0946597593、Tel:0946）再切一次。 */
function rdTokens(n: string): RdTok[] {
  const out: RdTok[] = [];
  const re = /[㐀-鿿豈-﫿]+|[^\s㐀-鿿豈-﫿]+/g;
  for (let m: RegExpExecArray | null; (m = re.exec(n)); ) {
    const cjk = RD_CJK.test(m[0][0] as string);
    const g = cjk ? null : /^([A-Za-z][A-Za-z.]{1,11}[:#]?)(?=[0-9(+*])/.exec(m[0]);
    if (g) {
      out.push({ s: m.index, e: m.index + (g[1] as string).length, cjk });
      out.push({ s: m.index + (g[1] as string).length, e: m.index + m[0].length, cjk });
    } else out.push({ s: m.index, e: m.index + m[0].length, cjk });
  }
  return out;
}
/** 標籤後面要是空白、冒號、#、數字（含括號、+、遮罩點）、No.／號碼，或框尾（規格 §2.1）。 */
function rdBoundaryOk(n: string, e: number): boolean {
  const rest = n.slice(e);
  return rest === '' || /^[\s:：﹕#0-9(+*•●]/.test(rest) || /^no\.?/i.test(rest) || rest.startsWith('號碼') || RD_CONNECTIVE_START.test(rest);
}
function rdLabels(n: string, skipHead: boolean): RdLabel[] {
  const toks = rdTokens(n);
  if (toks.length < 2) return [];
  const first = toks[0]!;
  const headIsLabel = first.cjk && rdLabelAt(n, first.s, first.e) !== undefined;
  const found: RdLabel[] = [];
  for (let j = 0; j < toks.length; j++) {
    const t = toks[j]!;
    const cands: [number, number][] = [];
    for (let w = 3; w >= 1; w--) {
      if (j + w > toks.length) continue;
      const seg = toks.slice(j, j + w);
      if (seg.some((x) => x.cjk !== t.cjk)) continue;
      cands.push([t.s, toks[j + w - 1]!.e]);
    }
    // 中文 token 裡的標籤：後段（「客戶王小明電話」的「電話」），或後面只接連接詞（「電話請撥」「王小明電話是」）；
    // 開頭的 token 本身就是標籤時，交給現行規則
    if (t.cjk && !(j === 0 && headIsLabel)) {
      for (let i = t.s; i < t.e - 1; i++) for (let k = Math.min(8, t.e - i); k >= 2; k--) {
        if (i === t.s && k === t.e - t.s) continue; // 整個 token 已經在上面試過
        const tail = n.slice(i + k, t.e);
        if (tail === '' || RD_CONNECTIVE_ONLY.test(tail)) cands.push([i, i + k]);
      }
    }
    for (const [s, e] of cands) {
      // 框開頭的標籤：現行的 inlinePiiField 已經判出欄位時交給它；沒判出時（「病歷 高血壓」「密碼 hunter」：開頭規則要 ≥ 3 位數字）由 R-d 照相鄰框的判準補（核心審查 12-16 第 2 點，只加遮）
      if (s === first.s && skipHead) continue;
      if (!rdBoundaryOk(n, e)) continue;
      const L = rdLabelAt(n, s, e);
      // Rp 的角色詞只有後面接著人名時才算標籤（「due to give birth」的 to 不能把前一個標籤的值切斷）
      if (L && L.role && rdKey(n.slice(L.s, L.e)) === 'to' && RD_TO_NOT.test(n.slice(0, L.s).trimEnd())) continue;
      if (L && L.role && !rdNameLead(n.slice(e).replace(RD_SUFFIX_HEAD, '')) && !rdParenName(n.slice(e).replace(RD_SUFFIX_HEAD, ''))) continue;
      if (L) { found.push(L); break; }
    }
  }
  found.sort((a, b) => a.s - b.s || b.e - a.e);
  const out: RdLabel[] = [];
  for (const L of found) if (!out.length || L.s >= out[out.length - 1]!.e) out.push(L);
  return out;
}
type RdHit = { field: PiiField; span?: TextSpan; labels: number };
/** 3g 用：框裡（第 2 個 token 起）每個標籤後面的值，通過該欄位相鄰框時的判準就遮。span = 所有通過的值的聯集（NFKC 改變長度時不給 span → 整框）。 */
function inlineAnywhere(b: TextBox): RdHit | undefined {
  const n = b.text.normalize('NFKC');
  if (NO_LABEL_RULES.Rg && rdPromptOnly(n)) return undefined;
  // Rh（PM 12-16 22:5x，只加遮）：框開頭的標籤也由 R-d 判（3g 只看 keep 的框，所以開頭規則沒遮的才會到這裡；「帳號名稱 mayling88」）
  const labs = rdLabels(n, !NO_LABEL_RULES.Rh && inlinePiiField(b.text) !== undefined);
  if (!labs.length) return undefined;
  let field: PiiField | undefined;
  let s0 = Infinity, e0 = -1, hits = 0;
  for (let x = 0; x < labs.length; x++) {
    const L = labs[x]!;
    let vs = L.e;
    vs += RD_SUFFIX_HEAD.exec(n.slice(vs))?.[0].length ?? 0;
    // 地址的值裡面的地址詞（「Address 12 Baker Street」的 Street）不切斷值
    let nx = x + 1;
    while (NO_LABEL_RULES.Rh && L.field === 'address' && nx < labs.length && labs[nx]!.field === 'address') nx++;
    let ve = nx < labs.length ? labs[nx]!.s : n.length;
    while (ve > vs && /\s/.test(n[ve - 1] as string)) ve--;
    if (ve <= vs) continue;
    // v8.1 Rg（R-d 的精確化，12-16 golden 誤遮）：值前面的必填星號、不含數字的說明括號（「車牌（如有） *」「Name (as on passport)」）跳過
    if (NO_LABEL_RULES.Rg) {
      // 對框尾比對（說明括號可能跨過下一個標籤：「Name (as on passport)」）；括號跨過值的結尾 → 這個標籤沒有值
      for (let guard = 0; guard < 6; guard++) {
        const m = RD_NOTE_SKIP.exec(n.slice(vs));
        if (!m) break;
        // 括號裡像值（人名形狀、@、數字：「Owner (王小明)」「負責人（王小明）」）就不跳過；說明文字（「（每組限用一次）」「(as in passport)」）跳過
        const inner = /^[(（]\s*([^)）]*?)\s*[)）]/.exec(m[0])?.[1];
        if (inner !== undefined && (/[@\d]/.test(inner) || rdNameAt(inner) === inner.length || looksLikeName(inner))) break;
        vs += m[0].length;
      }
      if (ve <= vs) continue;
    }
    if (NO_LABEL_RULES.Rk) {
      // 值後面接第二個「標籤:」（「Name Iris Okafor Note: none」「姓名 王小明 備註: 無」）：先試切在第二個標籤前的值，不通過再用整段
      const cut = /\s+[^\s:：\d][^\s:：]{0,15}\s*[:：]/.exec(n.slice(vs + 1, ve));
      if (cut) {
        const ce = vs + 1 + cut.index;
        const e = rdJudge(b, n, L, vs, ce);
        if (e > vs) { field ??= L.field; s0 = Math.min(s0, vs); e0 = Math.max(e0, e); hits++; continue; }
      }
    }
    const e = rdJudge(b, n, L, vs, ve);
    if (e <= vs) continue;
    field ??= L.field;
    s0 = Math.min(s0, vs);
    e0 = Math.max(e0, e);
    hits++;
  }
  if (!field) return undefined;
  return n.length === b.text.length && (!NO_LABEL_RULES.Na || nfkcAligned(b.text)) ? { field, span: { start: s0, end: e0 }, labels: hits } : { field, labels: hits };
}
/** v8.2 Ea：email 標籤的值是「(us|me) @ 一般詞」的句子（「Email us @ support」「Email @ 客服」），不是 email。 */
const EA_PROSE_RE = /^\s*(?:(?:us|me|we)\s+)?@\s+(?:(?:the|our)\s+)?(?:support|help|helpdesk|work|office|front|service|services|customer|team|sales|desk|reception|客服|服務|櫃台|總機|公司|官方)(?![A-Za-z0-9_.@-])/i;
/** R-d：標籤 L 後面 [vs, ve) 的值通過該欄位相鄰框的判準嗎；通過回傳 span 的結尾（人名角色詞只到人名），不通過回傳 -1。 */
function rdJudge(b: TextBox, n: string, L: RdLabel, vs: number, ve: number): number {
  {
    // 人名欄位、角色詞：括號裡的人名（核心第 3 點）只判斷括號內，span 也只到括號內
    if (NO_LABEL_RULES.Rg && L.field === 'name') {
      const pn = rdParenName(n.slice(vs, ve));
      if (pn) return rdJudge(b, n, L, vs + pn[0], vs + pn[0] + pn[1]);
    }
    const v = n.slice(vs, ve);
    if (!/[\p{L}\p{N}]/u.test(v) || isPlaceholder(v) || isExamplePlaceholder(v)) return -1; // 範例提示、只有標點（第七輪 Y）
    if (NO_LABEL_RULES.Rg) {
      // 值本身是另一個標籤（雙語標籤「目前密碼 Current password」「Passport number」「異常項目 Findings」），或英文狀態詞開頭
      // 值到框尾整段是標籤也算（「目前密碼 Current password」：Current 後面緊接著下一個標籤 password）
      const vt = v.trim();
      const nameLike = rdNameAt(vt) > 0 || looksLikeName(vt);
      if (!nameLike && (labelPhrase(vt) || labelPhrase(n.slice(vs).trim()))) return -1;
      if (RD_STATUS_WORD.test(vt) || RD_FUNCTION_ONLY.test(vt)) return -1;
      // 人名欄位的值至少要有一個字母或漢字（「Return to sender (3)」的 (3) 是件數）
      if (L.field === 'name' && !/\p{L}/u.test(vt)) return -1;
      // 人名欄位的英文值，第一個字是介面詞（「Name Format Invalid」「Name Change Request」「Full Name Field」；和 Lg 用同一個詞表）
      if (L.field === 'name' && /^[A-Za-z]/.test(vt) && LG_UI_WORDS.has((/^[A-Za-z]+/.exec(vt)?.[0] ?? '').toLowerCase())) return -1;
    }
    if (L.field === 'name' && L.role) {
      // Rp 的角色詞：值開頭要是人名形狀（拆成兩框時值框會被 NAME_PATTERN 遮的那種），span 只到人名。
      // 本來就是人名欄位的標籤（姓名、收件人、與被保險人關係）照 v81e 用 plausibleValue（「關係 父」拆成兩框時也遮）
      const k = rdNameAt(v);
      return k ? vs + k : -1;
    }
    // v8.2 Ea（Email-@，policy.test R2 的 v8.1 已知誤遮）：email 標籤後面是「(us|me) @ support」這種句子，不是 email 值。
    // 只認 @ 後面是客服、說明這類一般詞（白名單）；@ 後面是其他字（「ken @ hotmail」「amy lin @ gmail com」是 OCR 斷開的 email）照遮。
    if (NO_LABEL_RULES.Ea && L.field === 'email' && EA_PROSE_RE.test(v)) return -1;
    if (!plausibleValue(L.field, buildInfo({ ...b, id: `${b.id}#rd`, text: v }))) return -1;
    if ((L.v33 && !/\d/.test(v)) || (L.k && !/^[\d*•●]{3,4}$/.test(v.trim())) || (L.l7 && !r7Value(L.l7, v))) return -1;
    if (L.lxOnly && (L.field === 'name' || L.field === 'address') &&
      !(L.field === 'name' ? looksLikeName(v) || LX_LATIN_NAME_RE.test(v.trim()) : looksLikeAddress(v) || LX_LATIN_STREET_RE.test(v.trim()))) return -1;
    // 免付費客服專線：只有「值本身」完整是 080x 號碼、而且不含 09 手機時才放過（同框其他地方有 080x 不算；核心審查 12-16）
    if (L.field === 'phone' || L.field === 'account') {
      const d = digitFix(v);
      const m = /(?<!\d)080\d[\s-]?\d{3}[\s-]?\d{3}(?!\d)/.exec(d);
      if (m && d.replace(/\D/g, '') === m[0].replace(/\D/g, '') && !/(?<!\d)(?:\+?886|0)9\d{2}/.test(d.replace(/[\s-]/g, ''))) return -1;
    }
    return ve;
  }
}

/**
 * v8.1 Rv（R-d 等價性質 12-16，只加遮）：框尾的一段「單獨看就會被遮的值」。拆成兩框時，值框「王明傑」「鄭先生」「●●●●」單獨就被
 * NAME_PATTERN／PASSWORD_DOTS 遮；合成一框（「通報人 王明傑」「Booked by 周柏婷」「密碼鎖 ●●●●」）時前面的詞不一定是標籤詞，
 * 所以不靠標籤表：框尾（最後一個空白之後）整段是人名形狀（rdNameAt 吃完整段；英文要 looksLikeName 的「名 姓」）或一串遮罩點，
 * 前面的部分短（≤ 16 字，不是句子）時遮框尾的 span。
 */
function valueTail(n: string): { field: PiiField; reason: string; start: number } | undefined {
  if (rdPromptOnly(n)) return undefined;
  const head = (k: number): boolean => { const h = n.slice(0, k).trim(); const c = compact(h); return c.length >= 1 && c.length <= 16 && !/[。！？!?]/.test(h); };
  const c = /\s([\u4e00-\u9fff○〇*＊]{2,6})\s*$/.exec(n);
  if (c && head(c.index) && rdNameAt(c[1] as string) === (c[1] as string).length) return { field: 'name', reason: REASON_CODES.NAME_PATTERN, start: c.index + 1 };
  for (const w of [3, 2]) {
    const l = new RegExp(`\\s((?:[A-Z][a-z]+[ -]){${w - 1}}[A-Z][a-z]+)\\s*$`).exec(n);
    if (l && head(l.index) && looksLikeName(l[1] as string)) return { field: 'name', reason: REASON_CODES.NAME_PATTERN, start: l.index + 1 };
  }
  const p = /\s([●•*·]{4,})\s*$/.exec(n);
  if (p && head(p.index)) return { field: 'password', reason: REASON_CODES.PASSWORD_DOTS, start: p.index + 1 };
  return undefined;
}

// ---------------- v8.1 候選 Hv（R-d0 第 2 版；會減遮，和 R-d 分開量、分開裁定；預設關） ----------------
// 第 1 版的 Hb（標籤詞後面接中文字就不算）和 Hv（值要通過相鄰框的 plausibleValue）在 golden 上分別放掉 183、12 個真個資
//（「手機改為 0957…」「驗證碼傳到我手機了：836167」「員工編號已存在：201」「身分證字號重複：Y21」），已撤掉；
// 第 2 版只認「冒號是時刻」和「值明顯不是個資」的窄形狀，其他一律照舊。
/** 冒號是時刻的一部分（「行動電話 · 09:41」「Phone · 1O:l7am」）：冒號前 1–2 位、後 2 位（可接 :ss、am/pm），前後不接其他字母數字，至少 2 個真數字。l 已經 lower()。 */
function hvClockColon(l: string, idx: number): boolean {
  const pre = /(?:^|[^\p{L}\p{N}])([0-9oli|]{1,2})$/u.exec(l.slice(0, idx));
  const post = /^([0-9olisb|]{2})(?::[0-9olisb|]{2})?(?:\s?(?:am|pm))?(?![\p{L}\p{N}])/u.exec(l.slice(idx + 1));
  if (!pre || !post) return false;
  return ((pre[1] as string) + (post[1] as string)).replace(/\D/g, '').length >= 2;
}
/** Hv：同框標籤後面的值明顯不是個資（規格、數量、金額、距離、密碼強度、「已於 日期 變更」）。 */
function hvNotValue(field: PiiField, value: string): boolean {
  const v = value.normalize('NFKC').toLowerCase().trim();
  switch (field) {
    case 'phone': case 'account': case 'id': case 'card':
      // ≤ 4 位整數（或千分位）＋單位（128GB、6.7 吋、350 元、2 個）；只有千分位的金額（1,280）；貨幣開頭（NT$ 390）
      return /^(?:\d{1,4}|\d{1,3}(?:,\d{3})+)(?:\.\d+)?\s*(?:gb|tb|mb|kb|mah|吋|寸|inch|元|塊|個|件|入|台|支|組)(?![\p{L}\p{N}])/u.test(v)
        || /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(v)
        || /^(?:nt\$|ntd|us\$|\$)\s*\d/.test(v);
    case 'address':
      return /^\d+(?:\.\d+)?\s*(?:m|km|公尺|公里|米)$/.test(v);
    case 'password':
      return /^(?:很弱|弱|中等|中|強|很強|普通|weak|fair|medium|good|strong)$/.test(v)
        || /^(?:已於|已在|於)?\s*\d{4}[/.-]\d{1,2}[/.-]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?\s*(?:變更|更新|修改|重設)(?:完成|成功)?[。.!！]?$/.test(v);
    default:
      return false;
  }
}

// ---------------- Lg：開頭的人名標籤和人名黏在一起（PM 12-16 22:4x，v8e hotfix 第二項；只加遮，整框） ----------------
// QA mislabel 第 4 頁：畫「姓名 林美華」，OCR 吃掉空白讀成「姓名林美華」，沒有任何候選、每一幀外露。英文也一樣
//（「Name Iris Okafor Note: none」「NameMaryLee」）。所有規則判完以後仍是 keep 的框，開頭是人名標籤、後面緊接人名形狀的字 → 整框遮。
/** 人名標籤：PII_LABELS 的人名欄位詞，加上 OCR 混淆的寫法和常見的人名角色標籤（只用在 Lg）。 */
const LG_CJK_LABELS: readonly string[] = [...new Set([
  ...(PII_LABELS.find(([f]) => f === 'name')?.[1] ?? []).filter((t) => /^[一-鿿]+$/.test(t) && t !== '姓氏' && t !== '轉帳給'),
  '姓 名', '性名', '收貨人', '申請人', '負責人', '承辦人', '經辦人', '填表人', '監護人', '法定代理人', '緊急聯絡人', '聯絡窗口',
  '真實姓名', '會員姓名', '客戶姓名', '旅客姓名', '乘客姓名', '住客姓名', '病患姓名', '學生姓名', '家長姓名',
  '收件人姓名', '寄件人姓名', '聯絡人姓名', '申請人姓名', '負責人姓名', '收貨人姓名',
])].sort((a, b) => b.length - a.length);
const LG_LATIN_LABEL_RE = /^(?:full\s*name|name\s*on\s*card|card\s*holder(?:\s*name)?|account\s*holder(?:\s*name)?|account\s*name|billing\s*name|shipping\s*name|recipient(?:\s*name)?|sender(?:\s*name)?|contact(?:\s*name)?|customer\s*name|guest\s*name|passenger\s*name|patient\s*name|applicant(?:\s*name)?|receiver(?:\s*name)?|attendee|payee|attn\.?|first\s*name|last\s*name|surname|given\s*names?|name)/i;
/** 英文人名形狀裡不能出現的介面詞（「Name Format Invalid」「Contact Support Team」「Recipient Address Line」）。 */
const LG_UI_WORDS = new Set(('required optional invalid format field fields details detail info information settings setting change changes request ' +
  'us support team list search sort display name names email mail phone mobile address line number no type status date time card holder note notes ' +
  'first last middle given family full your my our the and or of for to by new edit update add remove delete save cancel submit confirm verify here ' +
  'below above must should cannot not is are was be please enter select choose click tap input missing error too long short length only characters ' +
  'letters match matches does do exist exists already taken available unavailable saved updated changed mismatch empty blank will can may appear ' +
  'appears shown show hide as on in at from with without this that these those all any none unknown default example sample placeholder label value ' +
  'title header column row order filter group view page tab menu button link profile account user username customer contact recipient sender ' +
  'member guest owner admin manager agent staff service services policy center centre desk office department company inc ltd co corp llc ' +
  'information list details summary history record records form id code').split(' '));
const LG_HONORIFIC = /^(?:先生|小姐|女士|太太|同學|老師|醫師|經理|主任)/;
// 效能（核心審查 12-16 22:5x：768 框 +9～17 ms）：正規式、詞表都在模組載入時準備好；開頭的字不可能是標籤時直接跳過
const LG_CJK_LABEL_RES: readonly RegExp[] = LG_CJK_LABELS.map((L) => new RegExp(`^${[...L.replace(/\s+/g, '')].join('\\s?')}[:：]?`));
const LG_CJK_FIRST: ReadonlySet<string> = new Set(LG_CJK_LABELS.map((L) => L[0] as string));
const LG_LABEL_KEYS: readonly string[] = [...new Set(PII_LABELS.flatMap(([, ts]) => ts.map((t) => compact(t))).filter((k) => k.length >= 2))];
/** 中文窗的開頭是已知的標籤詞或一般欄頭詞（「姓名電話」「收件人地址台北市」「姓名欄位」）。 */
function lgLabelWord(w: string): boolean {
  const k = compact(w);
  if (ROLE_HEADER_VOCAB.has(k)) return true;
  for (const tk of LG_LABEL_KEYS) if (k.startsWith(tk)) return true;
  return false;
}
/** Lg 的地址、生日：PM 12-16 22:4x 第 2 項「其他以標籤判斷的類別」掃描時找到的黏字缺口（「地址台北市信義區松仁路」「DOB1990-03-28」）。 */
const LG_ADDR_LABELS: readonly string[] = (PII_LABELS.find(([f]) => f === 'address')?.[1] ?? []).filter((t) => /^[\u4e00-\u9fff]+$/.test(t)).sort((a, b) => b.length - a.length);
const LG_DOB_RE = /^(?:date\s*of\s*birth|birth\s*date|birthday|dob)[:：]?(?=\d)/i;
const LG_DATE_RE = /^\d{1,4}[/.\-]\d{1,2}[/.\-]\d{1,4}(?!\d)/;
const LG_ADDR_FIRST: ReadonlySet<string> = new Set(LG_ADDR_LABELS.map((L) => L[0] as string));
function lgGluedValue(text: string): PiiField | undefined {
  if (lgGluedName(text)) return 'name';
  const t = text.normalize('NFKC').replace(/^[\s*＊]+/, '');
  if (!LG_ADDR_FIRST.has(t[0] ?? '') && !/^[bdBD]/.test(t)) return undefined;
  for (const L of LG_ADDR_LABELS) if (t.startsWith(L)) {
    const rest = t.slice(L.length).replace(/^[:：]/, '');
    if (/^[\u4e00-\u9fff]/.test(rest) && looksLikeAddress(rest)) return 'address';
    break;
  }
  const m = LG_DOB_RE.exec(t);
  if (m && LG_DATE_RE.test(t.slice(m[0].length))) return 'birthday';
  return undefined;
}
function lgGluedName(text: string): boolean {
  const t = text.normalize('NFKC').replace(/^[\s*＊]+/, '');
  const c0 = t[0] ?? '';
  if (!LG_CJK_FIRST.has(c0) && !/[A-Za-z]/.test(c0)) return false;
  // 中文的人名標籤（容許標籤字中間有 OCR 多切的空白「姓 名」），後面可以接冒號，但不能接空白（有空白的照原本的規則）
  if (LG_CJK_FIRST.has(c0)) for (const re of LG_CJK_LABEL_RES) {
    const m = re.exec(t);
    if (!m) continue;
    const rest = t.slice(m[0].length);
    const run = /^[一-鿿○〇]{2,8}/.exec(rest)?.[0];
    if (run) {
      for (let k = Math.min(4, run.length); k >= 2; k--) {
        const cand = run.slice(0, k), tail = run.slice(k);
        if (lgLabelWord(cand) || !looksLikeName(cand)) continue;
        // 2 個字的窗要接框尾、稱謂或下一個標籤詞（「姓名王明」「姓名王明電話」；「姓名長度不足」不算）
        if (k === 2 && tail !== '' && !LG_HONORIFIC.test(tail) && !lgLabelWord(tail)) continue;
        return true;
      }
    }
    if (lgLatinName(rest)) return true;
    break;
  }
  const m = LG_LATIN_LABEL_RE.exec(t);
  if (m) {
    const rest = t.slice(m[0].length);
    // 標籤後面是冒號、空白，或直接黏著大寫字母（NameMaryLee）；接小寫的是同一個字（Names、Namespace）
    const sep = /^\s*[:：]?\s*/.exec(rest)?.[0] ?? '';
    if (sep === '' && !/^[A-Z]/.test(rest)) return false;
    return lgLatinName(rest.slice(sep.length));
  }
  return false;
}
/** 英文人名形狀：2–3 個首字大寫的字（空白、連字號，或 CamelCase 黏在一起），沒有介面詞。不靠名單（Okafor 不在名單裡也算）。 */
function lgLatinName(v: string): boolean {
  const m = /^([A-Z][a-z]+)((?:(?:[ -]|(?=[A-Z]))[A-Z][a-z]+){1,2})(?![A-Za-z])/.exec(v) ?? /^([A-Z][a-z]+)((?:(?:[ -]|(?=[A-Z]))[A-Z][a-z]+){1,2})/.exec(v);
  if (!m) return false;
  const words = m[0].split(/[ -]|(?=[A-Z])/).filter(Boolean);
  for (let w = Math.min(3, words.length); w >= 2; w--) {
    const ws = words.slice(0, w);
    if (ws.every((x) => !LG_UI_WORDS.has(x.toLowerCase()))) return true;
  }
  return false;
}

// ---------------- Lv：標籤的簡體詞、OCR 異體字（QA 12-16 22:4x mislabel 第 4 頁：「戶别9F-1」沒有候選；只加遮，整框） ----------------
// 核心審查 12-16 22:5x：簡體的「詞」和繁體不同（联系人／聯絡人、手机号／手機號碼），不能只靠逐字換，所以先換詞、再換字。
/** 簡體（含大陸用語）的標籤詞 → 規則詞表裡的繁體詞。長的放前面。 */
const LV_WORDS: ReadonlyArray<readonly [string, string]> = ([
  ['联系人', '聯絡人'], ['联系电话', '聯絡電話'], ['联系方式', '聯絡方式'], ['联系地址', '聯絡地址'], ['手机号码', '手機號碼'], ['手机号', '手機號碼'], ['手机', '手機'],
  ['身份证号码', '身分證號碼'], ['身份证号', '身分證號碼'], ['身份证', '身分證'], ['电子邮箱', '電子郵件'], ['邮箱地址', '電子郵件'], ['邮箱', '電子郵件'],
  ['用户名', '使用者名稱'], ['用户账号', '使用者帳號'], ['账户', '帳戶'], ['银行卡号', '銀行卡號'], ['银行账号', '銀行帳號'], ['收货人', '收貨人'], ['收货地址', '收貨地址'],
  ['详细地址', '詳細地址'], ['护照号码', '護照號碼'], ['出生日期', '出生日期'], ['验证码', '驗證碼'], ['密码', '密碼'], ['车牌号', '車牌號碼'], ['工号', '員工編號'],
  ['学号', '學號'], ['门牌号', '門牌號碼'], ['房号', '房號'],
  // v8.1：一字多對的「钟」（姓氏是鍾，時鐘是鐘）
  ['钟表', '鐘錶'], ['闹钟', '鬧鐘'], ['分钟', '分鐘'], ['钟点', '鐘點'], ['钟头', '鐘頭'],
] as const).slice().sort((a, b) => b[0].length - a[0].length);
/** OCR 異體字、簡體字 → 繁體字。 */
const LV_PAIRS = '别別号號码碼话話证證户戶帐帳账帳机機邮郵联聯络絡护護车車学學员員门門层層区區县縣乡鄉镇鎮楼樓电電编編关關龄齡岁歲签簽亲親属屬监監负負责責请請収收発發単單缴繳费費额額统統资資项項数數总總' +
  // 簡體的常見姓氏（「收件人陈大文」：人名本身也是簡體時，looksLikeName 要繁體的姓）
  '陈陳吴吳黄黃张張刘劉杨楊赵趙郑鄭谢謝许許邓鄧冯馮韩韓叶葉罗羅苏蘇卢盧蒋蔣贾賈钟鍾骆駱龙龍顾顧孙孫马馬韦韋庄莊严嚴欧歐' +
  // v8.1（核心審查 12-16 23:5x：繁體「蕭美華」「賴美玲」會遮、簡體不遮，繁簡不一致）
  '萧蕭赖賴陆陸吕呂钱錢连連汤湯邹鄒华華贺賀谭譚龚龔温溫阎閻齐齊颜顏纪紀鲁魯万萬乔喬宁寧聂聶卫衛蓝藍' +
  // v8.1 Nw：常用詞的第二個字（換了一半的「許愿瓶」「羅盘」比不到 CJK_STOP_V81）
  '设設旧舊贴貼开開愿願绝絕边邊围圍园園处處条條盘盤价價尔爾讯訊体體报報约約称稱历歷镜鏡圆圓锁鎖线線续續简簡录錄';
const LV_FOLD: ReadonlyMap<string, string> = new Map([...LV_PAIRS].flatMap((ch, i, a) => (i % 2 === 0 ? [[ch, a[i + 1] as string] as [string, string]] : [])));
const LV_RE = new RegExp(`[${[...LV_FOLD.keys()].join('')}]`, 'g');
const LV_WORD_RE = new RegExp(LV_WORDS.map(([w]) => w).join('|'), 'g');
const LV_WORD_MAP: ReadonlyMap<string, string> = new Map(LV_WORDS);
function lvFold(text: string): string {
  LV_RE.lastIndex = 0;
  if (!LV_RE.test(text)) return text;
  LV_WORD_RE.lastIndex = 0; LV_RE.lastIndex = 0;
  return text.replace(LV_WORD_RE, (w) => LV_WORD_MAP.get(w) ?? w).replace(LV_RE, (ch) => LV_FOLD.get(ch) ?? ch);
}
/**
 * 換字後才出現就要再判的標籤詞：只取 lexicon.ts 裡「後面接個資值」的標籤表（核心審查 12-16 23:2x：不收金額、頁面線索、App 名稱這類詞），
 * 而且詞裡要有換字目標字（戶別、電話、號碼…）。
 */
const LV_TERM_LISTS: ReadonlyArray<readonly string[]> = [
  LEXICON.PII_LABELS.flatMap(([, t]) => t), LEXICON.UNIT_LABELS, LEXICON.ACCOUNT_NAME_HEADERS, LEXICON.USER_COLUMN_HEADERS_STRONG, LEXICON.PERSON_ISSUED_LABELS,
  LEXICON.SCHOOL_ID_LABELS, LEXICON.STAFF_ID_LABELS, LEXICON.V33_PERSON_LABELS, LEXICON.VIN_LABELS, LEXICON.BADGE_COLUMN_HEADERS,
  LEXICON.CARD_BACK_CODE_LABELS, LEXICON.CARD_TAIL_LABELS, LEXICON.PAYMENT_CODE_LABELS, LEXICON.PICKUP_CODE_LABELS, LEXICON.EXT_LABELS,
  LEXICON.BILL_CODE_LABELS, LEXICON.BALANCE_LABELS, LEXICON.AVAILABLE_CREDIT_LABELS, LEXICON.STRONG_OTHER_AMOUNT_LABELS,
];
const LV_TERM_RE: RegExp = (() => {
  const targets = new Set<string>([...LV_FOLD.values(), ...LV_WORDS.flatMap(([, t]) => [...t])]);
  const terms = new Set<string>();
  for (const list of LV_TERM_LISTS) for (const v of list) if (/^[\u4e00-\u9fff]{2,}$/.test(v) && [...v].some((ch) => targets.has(ch))) terms.add(v);
  return new RegExp([...terms].sort((a, b) => b.length - a.length).join('|'));
})();
/** 簡體姓氏、地址用字（換到這些字時才需要看人名、地址的形狀）。 */
const LV_SURNAME_SRC = new Set([...'陈吴黄张刘杨赵郑谢许邓冯韩叶罗苏卢蒋贾钟骆龙顾孙马韦庄严欧萧赖陆吕钱连汤邹华贺谭龚温阎齐颜纪鲁万乔宁聂卫蓝']);
const LV_ADDR_SRC = new Set([...'区县乡镇号楼层门']);
/**
 * v8e hotfix Ls：簡體 → 繁體的常用字（不含姓氏），用來判斷頁面或框是不是繁體上下文。
 * 簡繁同形的字、繁體也常用的字（公里的「里」）、OCR 異體字（别、户）不算；姓氏另外處理（rec 誤讀的就是姓氏，不能拿來判上下文）。
 */
const LS_SCRIPT_PAIRS = '们們这這个個说說时時来來对對会會为為发發与與从從国國学學实實点點让讓还還进進过過开開关關问問题題长長门門见見记記带帶资資约約' +
  '诊診读讀贤賢达達责責转轉帐帳请請确確认認钱錢买買卖賣东東书書业業电電话話号號码碼间間后後样樣办辦当當应應该該么麼谁誰预預览覽' +
  '线線经經订訂单單货貨务務项項设設网網页頁续續际際级級图圖历歷视視频頻节節试試验驗证證联聯络絡车車员員层層区區楼樓总總数數';
const LS_SIMP = new Set([...LS_SCRIPT_PAIRS].filter((_, k) => k % 2 === 0));
const LS_TRAD = new Set([...LS_SCRIPT_PAIRS].filter((_, k) => k % 2 === 1));
/** 簡體姓氏 → 繁體姓氏（只換姓氏）。 */
const LS_SURNAME_FOLD: ReadonlyMap<string, string> = new Map([...'陈陳吴吳黄黃张張刘劉杨楊赵趙郑鄭谢謝许許邓鄧冯馮韩韓叶葉罗羅苏蘇卢盧蒋蔣贾賈钟鍾骆駱龙龍顾顧孙孫马馬韦韋庄莊严嚴欧歐']
  .flatMap((ch, k, a) => (k % 2 === 0 ? [[ch, a[k + 1] as string] as [string, string]] : [])));
/** 框裡的繁體字數、簡體字數（LS_SCRIPT_PAIRS 裡的字）。 */
function lsScript(text: string): [number, number] {
  let tr = 0, si = 0;
  for (const ch of text) { if (LS_TRAD.has(ch)) tr++; else if (LS_SIMP.has(ch)) si++; }
  return [tr, si];
}
function lsFoldSurname(text: string): string {
  let out = '';
  for (const ch of text) out += LS_SURNAME_FOLD.get(ch) ?? ch;
  return out;
}
/**
 * v8e hotfix Ls（PM 12-17）：rec 把繁體姓氏讀成簡體（黃雅怡→黄雅怡、吳宗佳→吴宗佳、鍾→钟）。繁體上下文裡，判定前先把框裡的簡體姓氏字換回繁體，
 * 整頁照 OCR 讀對的樣子判一次（不重判，成本只有掃一遍文字）。繁體上下文＝整頁的繁體字 ≥ 3、而且 ≥ 簡體字的 3 倍，
 * 或這一框自己有 ≥ 2 個繁體字、沒有簡體字；簡中頁不換。換字是一對一、同長度，span 的位置不變；輸出只用 boxId，不帶文字。
 */
const LS_SIMP_SURNAME_RE = new RegExp(`[${[...LS_SURNAME_FOLD.keys()].join('')}]`);
function lsFoldInput(boxes: readonly TextBox[]): readonly TextBox[] {
  if (!boxes.some((b) => LS_SIMP_SURNAME_RE.test(b.text))) return boxes;
  let tr = 0, si = 0;
  for (const b of boxes) { const [a, s] = lsScript(b.text); tr += a; si += s; }
  const pageTrad = tr >= 3 && tr >= 3 * si;
  return boxes.map((b) => {
    const f = lsFoldSurname(b.text);
    if (f === b.text) return b;
    if (!pageTrad) { const [a, s] = lsScript(b.text); if (a < 2 || s > 0) return b; }
    return { ...b, text: f };
  });
}
/**
 * 便宜的篩選（核心審查 12-16 22:5x：簡中頁每個框都呼叫 explain 會 +105 ms）。號碼形狀和換字無關，原文已經判過。
 * 回傳 'explain'（換字後才出現規則詞表裡的詞，而且框裡不只是那個詞：單獨的標籤框本來就不會遮）、'name'（換到簡體姓氏後才像人名，直接判，不呼叫 explain）、或 undefined。
 */
function lvTrigger(orig: string, folded: string): 'explain' | PiiField | undefined {
  const m = LV_TERM_RE.exec(folded);
  if (m && !LV_TERM_RE.test(orig) && compact(folded).length > compact(m[0]).length + 1) {
    // 詞後面要有像值的部分（數字、@、人名或地址形狀）；只有說明文字的句子（「请确认手机号码是否正确」）單獨判也不會遮
    const rest = (folded.slice(0, m.index) + ' ' + folded.slice(m.index + m[0].length)).trim();
    if (/\d|@/.test(rest) || looksLikeName(rest) || containsEmbeddedName(rest) || looksLikeAddress(rest)) return 'explain';
  }
  const changed = (set: ReadonlySet<string>): boolean => { for (const ch of orig) if (set.has(ch)) return true; return false; };
  if (changed(LV_SURNAME_SRC)) {
    const g = lgGluedValue(folded);
    if (g) return g;
    if (!looksLikeName(orig) && looksLikeName(folded)) return 'name';
  }
  if (changed(LV_ADDR_SRC) && !looksLikeAddress(orig) && looksLikeAddress(folded)) return 'explain';
  return undefined;
}

// ---------------- 幾何 ----------------
function sameRow(a: Info, b: Info): boolean {
  return Math.abs(a.cy - b.cy) <= 0.5 * Math.max(a.r.h, b.r.h);
}
function xOverlap(a: Rect, b: Rect): number {
  return Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
}
function vGapBelow(top: Rect, bottom: Rect): number {
  return bottom.y - (top.y + top.h);
}

/** 標籤右側同列的方框，依距離排序。 */
function rightOf(all: Info[], a: Info, maxGap: number): Info[] {
  return rowCands(all, a)
    .filter((o) => o !== a && sameRow(a, o) && o.r.x >= a.r.x + a.r.w - 4 && o.r.x - (a.r.x + a.r.w) <= maxGap)
    .sort((p, q) => p.r.x - q.r.x);
}
/** 左側同列的方框，由近到遠。 */
function leftOf(all: Info[], a: Info, maxGap: number): Info[] {
  return rowCands(all, a)
    .filter((o) => o !== a && sameRow(a, o) && o.r.x + o.r.w <= a.r.x + 4 && a.r.x - (o.r.x + o.r.w) <= maxGap)
    .sort((p, q) => q.r.x + q.r.w - (p.r.x + p.r.w));
}
/** 下方、左對齊或水平重疊的方框，由近到遠。 */
function below(all: Info[], a: Info, maxGap: number): Info[] {
  return belowCands(all, a, maxGap)
    .filter((o) => o !== a && vGapBelow(a.r, o.r) >= -4 && vGapBelow(a.r, o.r) <= maxGap && (xOverlap(a.r, o.r) > 0 || Math.abs(o.r.x - a.r.x) <= 40))
    .sort((p, q) => p.r.y - q.r.y);
}
/** 上方、左對齊或水平重疊的方框，由近到遠。 */
function above(all: Info[], a: Info, maxGap: number): Info[] {
  return aboveCands(all, a, maxGap)
    .filter((o) => o !== a && vGapBelow(o.r, a.r) >= -4 && vGapBelow(o.r, a.r) <= maxGap && (xOverlap(a.r, o.r) > 0 || Math.abs(o.r.x - a.r.x) <= 40))
    .sort((p, q) => q.r.y - p.r.y);
}

// ===================== v8.1.1：簽名區塊人名、麵包屑人名、一字一框的電話鏈（PM 12-17；AI 科學家原型 6e23d5bd，核心審查改寫） =====================
// v8.1 Ns（只有標點的框不能當通知種子）之後，v8e 靠 NOTIF_TEXT 碰巧遮到的人名和電話片段沒有規則了（匯出統計 72 框，main 4299ae0 都有遮）。
// 這裡的規則全部只加遮：只把 keep 改成 mask，整框、不給 span；已遮的框不動，也不改已遮框的理由。旗標見 text.ts 的 Sig、Bc、Nsp。
const SIG_SEP_RE = /^(?:-{2,3}|—{1,2}|–{1,2}|- -|_{2,3}|一一)$/;
const SIG_CLOSE_RE = /^(?:best regards|kind regards|warm regards|warmest regards|regards|best wishes|thanks|thank you|many thanks|thanks again|cheers|sincerely|yours sincerely|sincerely yours|yours truly|br|敬祝\s*(?:商祺|順利|平安|安好)|順頌\s*(?:時祺|商祺)|此致(?:\s*敬禮)?|祝好|祝\s*順利|謝謝|感謝)[\s,，.。!！~]*$/i;
const SIG_ORG_RE = /(客服|團隊|小組|部門|中心|公司|集團|工作室|事務所|服務|同仁|全體|敬上|謹上|附件|謝謝|感謝|祝好|此致|敬禮|大家|各位|您好)/;
const SIG_TITLE_ZH = /(經理|專員|主任|工程師|設計師|總監|主管|助理|業務|顧問|協理|副理|襄理|處長|董事|總經理|執行長|秘書|行政|會計|人資|組長|課長|部長|店長|專案|分析師|律師|醫師|講師|教授|研究員|代表|負責人|創辦人|部$)/;
const SIG_TITLE_EN = /\b(?:manager|engineer|specialist|analyst|designer|director|lead|officer|consultant|coordinator|assistant|executive|president|vp|ceo|cto|cfo|coo|founder|head|representative|associate|intern|developer|architect|administrator|supervisor|accountant|recruiter|advisor|partner|agent|producer|editor|writer|scientist|researcher|technician|owner)\b/i;
/** 拉丁名不收的字：團隊、部門、介面詞，以及電子報頁尾和郵件程式的字（核心審查：「-- / Unsubscribe / 公司 / 網址 / email」被當成簽名人名）。 */
const SIG_LATIN_STOP = new Set(['team', 'support', 'service', 'services', 'customer', 'customers', 'sales', 'marketing', 'office', 'department', 'dept', 'inc', 'co', 'ltd', 'llc', 'group', 'company', 'admin', 'billing', 'account', 'accounts', 'help', 'desk', 'center', 'centre', 'staff', 'hr', 'the', 'best', 'regards', 'thanks', 'thank', 'sincerely', 'cheers', 'hello', 'hi', 'dear', 'all', 'everyone', 'home', 'details', 'history', 'edit', 'orders', 'patients', 'dashboard', 'workspace', 'settings', 'profile', 'overview', 'reply', 'send', 'sent', 'draft', 'inbox', 'members', 'contacts', 'users', 'clients', 'notes', 'note', 'address', 'email', 'phone', 'mobile', 'web', 'website',
  'unsubscribe', 'subscribe', 'newsletter', 'confidential', 'confidentiality', 'disclaimer', 'notice', 'legal', 'privacy', 'policy', 'terms', 'copyright', 'view', 'online', 'browser', 'click', 'here', 'read', 'more', 'from', 'mail', 'iphone', 'ipad', 'android', 'outlook', 'gmail', 'forwarded', 'original', 'message', 'subject', 'date', 'attachment', 'attachments', 'manage', 'preferences', 'follow', 'contact']);
/**
 * 時段：「9:00–18:00」「09：00～18：00」「9:00〜18:00」「10:00 to 14:00」「9am–6pm」「9:00 a.m. – 6:00 p.m.」。
 * 排除條件先拿掉時段才看尾端的時刻，所以上班時間不會被當成通知或清單的時間（PM 12-17）。
 */
const SIG_HOURS_RANGE_RE = /\d{1,2}\s*[:：]\s*\d{2}\s*(?:[ap]\.?m\.?\s*)?(?:[-–—~～〜‐‑‒−至到]|to)\s*\d{1,2}\s*[:：]\s*\d{2}(?:\s*[ap]\.?m\.?)?|\d{1,2}\s*[ap]\.?m\.?\s*(?:[-–—~～〜‐‑‒−至到]|to)\s*\d{1,2}\s*[ap]\.?m\.?/gi;
/** 接受條件 (b) 的「上班時間」行。 */
const SIG_HOURS_RE = /(?:週|周|星期)[一二三四五六日].{0,3}[至~～\-–—到].{0,3}(?:週|周|星期)?[一二三四五六日]|\bmon\w*\s*[-–—~]\s*fri\w*|服務時間|上班時間|營業時間|辦公時間|office hours|business hours/i;
/**
 * 排除條件用：看起來是營業、上班時間的行，裡面的時刻（「週六 10:00」「Office hours · 10:00」「Open daily from 10:00」）不是通知或清單的時間。
 * 核心審查 12-17：原型只拿掉時段，「|」「·」分隔、單一時刻、逗號後接星期幾的寫法都會讓整個簽名不遮。
 */
const SIG_HOURS_HINT_RE = /\b(?:open(?:s|ing)?|close[sd]?|closing|daily|from|until|till|hours?|weekdays?|weekends?)\b|起|開始|開門|打烊|午休|休息|營業|服務|上班|下班|辦公|門市|假日|平日/i;
const sigHoursLine = (s: string): boolean => SIG_HOURS_RE.test(s) || SIG_HOURS_HINT_RE.test(s);
const SIG_NOTIF_TIME_RE = /\d+\s*(?:分鐘|小時|天)前|\d+\s*(?:min|mins|minutes|hr|hrs|hours|h|d|days)\s+ago|剛剛|just now|昨天|yesterday/i;
/** 聊天、動態清單的「名字 · 時間」列。時間單位只認小寫（「Engineer | 3D Design」的 3D 不是時間）。 */
const SIG_CHAT_ROW_RE = /^.{1,24}?\s*[·•|]\s*(?:\d{1,2}[:：]\d{2}|剛剛|\d+\s*分鐘前|昨天|[Nn]ow\b|\d+\s*(?:m|min|h|d)\b)/;
const SIG_PHONE_LABEL_RE = /^(?:tel|t|m|p|ph|phone|mobile|mob|cell|office|direct|fax|f|o|電話|手機|行動|行動電話|分機|辦公室|公司電話|專線|傳真)\s*[:：.]?\s*/i;
const SIG_COMPANY_RE = /(股份有限公司|有限公司|公司|工作室|事務所|集團|企業社|商行|\b(?:inc|co|ltd|llc|corp|corporation|gmbh|group|studio|studios|labs?|company|limited|plc)\b\.?)/i;
const BC_SEP_RE = /^[>›»\/]$/;
/** Csx：「商店」前面不是「超」「便利」、後面不是「號」「代號」「編號」。 */
const CSX_STORE_RE = /(?<!超|便利)商店(?!號|代號|編號)/;
const BC_UI_RE = /^(?:明細|帳單|編輯|紀錄|記錄|設定|總覽|首頁|詳情|歷史|列表|清單|管理|報表|檔案|資料|概覽|主控台|工作區|新增|刪除|搜尋|訊息|通知|付款|發票|訂購|退貨|評價|收藏|幫助|說明)$/;
const BC_COLLECTION_RE = /^(?:customers?|clients?|accounts?|orders?|patients?|members?|contacts?|users?|students?|employees?|staff|客戶(?:管理|清單|列表)?|會員(?:列表|管理)?|聯絡人|帳戶|訂單|病患|使用者|用戶|員工|學生)$/i;
/** BC_COLLECTION_RE 不錨定的版本：頁面上沒有任何框含這些字，就不可能有麵包屑人名（只用來提早結束，結果不變）。 */
const BC_COLLECTION_ANY_RE = /customers?|clients?|accounts?|orders?|patients?|members?|contacts?|users?|students?|employees?|staff|客戶|會員|聯絡人|帳戶|訂單|病患|使用者|用戶|員工|學生/i;
/**
 * Ln：清單或段落行首的完整中文人名（3 字、姓氏開頭、不是常用詞）＋一句敘述（AI 科學家 v4；z5 交接頁「陳宇宗 搬貨時扭傷手腕，已送醫」）。
 * 核心審查 12-17：姓氏字開頭的 3 字常用詞太多（「高品質，限時特價中」「石墨烯 散熱效果更好」「曾購買 此商品的顧客也買了」「周一起，全台氣溫回升」，
 * 108 句真實畫面的行首句有 47 句誤遮，清單、編號版型也一樣），逐詞排除追不完。v8.1.1 只收窄版：敘述的前 6 個字內要有只有人會發生的事
 * （受傷、送醫、請假、遲到、值班…），而且是事件、不是功能名稱（PM 12-17：「值班表」「請假系統」「加班費試算」「出差申請單」不算）。
 * 完整版（稱呼句「邱雅君，您的會籍…」等）留到 v8.1.2。
 */
const LN_RE = /^(?:\d{1,2}[.、)）]\s*)?([\u4e00-\u9fff]{3})(?:\s+|[，,、]\s*)([\u4e00-\u9fff].{3,})$/;
const LN_HUMAN_EVENT_RE = /^.{0,5}(?:受傷|扭傷|挫傷|跌倒|摔倒|送醫|就醫|住院|確診|發燒|請假|病假|事假|喪假|遲到|早退|曠職|離職|到職|報到|值班|代班|調班|加班|出差|休假|未打卡|忘記打卡)(?!表|單|系統|流程|申請|費|規定|規則|辦法|紀錄|記錄|天數|時數|時間|管理|設定|功能|頁面|查詢|試算|統計|政策|室|處|櫃|人員|人數|名單|專線|日|旅費|津貼|補助)/;
/** Ln 的名字不能是地點或建築（「高雄站 值班人員…」「林口店 請假…」）：最後一個字是這些字尾就不算人名。 */
const LN_PLACE_TAIL_RE = /[站區市縣鄉鎮路街巷館店廠室院所處場港局課系校層樓]$/;
const LN_STOP_RE = /^(?:許多人|許多年|許多事|許多次|高雄市|林口區|方便性|方向盤|萬一要|余額為|王牌級|丁字路|宋體字|黃金價|金額為|於是我|何時能|何不先|武器庫|史上最|曾經是|施工中|關於此|向下滑|白色款|紅色款|藍色款|黃色款|黑色款)$/;
/**
 * v8.1.2 Lnj：OCR 吞掉名字後面空白的黏字版（「林俊豪上午值班時扭傷腳踝，已送醫」；QA 12-17：PP-OCRv5 不保留半形空白，第 10 頁 4 列全部黏字）。
 * 黏字時名字和敘述的邊界只能靠人名形狀：名字固定 3 字，第 2、3 字都要是常見的名字用字（LN_GIVEN_CHARS），
 * 事件詞要在敘述的前 4 個字內。其餘條件和 Ln 相同。核心 12-17 實驗：只靠姓氏和常用詞表時「游泳池值班救生員兩名」「古早味請假也要吃」會誤遮。
 * 名字用字表：一般台灣常見名字用字（不是從資料統計出來的），去掉常當普通詞用的字（上、中、生、天、大、小、一、人…）；生成資料的名字池只有 24 個字
 * （AI 科學家 12-17 統計），表裡都有，但召回要另外用池外的名字驗證。
 */
const LN_GLUE_RE = /^(?:\d{1,2}[.、)）]\s*)?([\u4e00-\u9fff]{3})([\u4e00-\u9fff].+)$/;
const LN_GLUE_EVENT_RE = new RegExp(LN_HUMAN_EVENT_RE.source.replace('^.{0,5}', '^.{0,3}'));
/**
 * v8.1.2：休假類事件詞（AI 科學家 12-17 召回缺口）。這些詞也常出現在公告（「游泳池 輪休公告」「高峰期 暫停輪休」），
 * 所以有空白的版本也要名字形狀嚴格（lnGivenShape）才算；黏字版本來就要求。
 */
const LN_LEAVE_RE = /^.{0,5}(?:公假|特休|輪休|調休|補休)(?!表|單|系統|流程|申請|費|規定|規則|辦法|紀錄|記錄|天數|時數|時間|管理|設定|功能|頁面|查詢|試算|統計|政策|室|處|櫃|人員|人數|名單|專線|日|旅費|津貼|補助)/;
const LN_GLUE_LEAVE_RE = new RegExp(LN_LEAVE_RE.source.replace('^.{0,5}', '^.{0,3}'));
// v8.2 Rl v2b（QA 12-17 第 12 頁「組長｜高志遠」）：加「遠」（志遠、明遠、致遠）。Ln、Lnj 共用這張表，核心掃描 Ln 語料 0 變化。
const LN_GIVEN_CHARS = new Set([...'志遠明俊傑豪宏偉建文家冠宇翔哲銘嘉育彥承柏廷庭宗祥凱威鴻鈞政民國榮興德仁勇強成誠信正平安昌盛輝耀光進福財旺龍雄峰翰宸睿昱晨皓浩澤瀚逸軒恩宥佑祐碩毅勳達賢銓煌富貴元弘泓竣聖晉晟崇坤堯舜斌彬騰駿驊瑋煒暉琦瑞璋璟霖霆揚洋海濤源泉清淵鑫永春秋怡婷雅佳欣美君淑玲慧惠芳珍華秀麗英琪筠婉靜萱涵妤瑜蓁穎綺瑄芸薇娟蓉莉琳茹如心思詩語晴韻宜妍姿依伶珮佩慈貞素月雲鳳蘭梅珠玉寶卉蕙菁菱婕嫻嬿媛瑩璇瑤琬琇瓊鈴霞燕碧翠嵐青彤蕾盈淳純真甄儀雯敏琴娥香蓮菊桂鶯珊姍倩曉晶昕昀晏歆馨沛汝采若亭映湘郁毓予妡苡芯霓子芬均品博振萍辰潔柔']);
/** Lnj：第 2、3 字合起來是常用詞（「高華麗」「高光澤」「黃金融」）就不當黏字的名字（空白分隔的 Ln 不受影響）。 */
const LN_GIVEN_WORD_STOP = new Set('華麗 光澤 美麗 清潔 文明 安全 平安 永恆 光明 明亮 心情 詩意 春秋 真心 如意 寶貝 珍珠 月光 思念 心思 雅緻 晴朗 清淡 正宗 春節 心得 信心 安心 成功 平凡 富貴 品質 品味 品牌 均衡 優雅 溫柔 香水 玉米 金融 金牌 子女 家用 家庭 家電 宜家 秋季 春季 夏季 冬季 月份 雲端 海洋 海鮮 心理 真實 正常 正式 安裝 安排 成本 成長 成人 民宿 民眾 國際 國內 興趣 進行 進入 光線 光碟 元素 元月 源頭 泉水 清楚 清單 清理 永久 長期 英文 文青 梅子 成品 清晨 清明 清真 安靜 達成 榮耀 真正 真誠 國家 國民 國語 國文 民國 美國 英國 德國 財富 財政 興盛 昌盛 美德 美玉 秀麗 文雅 光榮 春光 誠信 正品 恩惠 仁慈 仁德 品德 珍品 珍貴 寶寶 君子 語文 清泉 淵源 鑫鑫 芳香 芬芳 薇薇 毓秀 心心 豪華 英雄 英俊 英明 英勇 俊美 平均 婷婷 建國 雄偉 慈祥 仁心 安平 昌明 光輝 輝煌 興旺 雄心 皓月 浩瀚 恩澤 逸品 安逸 賢慧 弘揚 斌斌 祥瑞 洋洋 海濤 泉源 清淵 永春 純潔 振興 柔美 博雅 博愛 辰光 柔和 潔白 萍水'.split(' '));
/** 3 字人名的嚴格形狀：第 2、3 字都是名字用字，而且合起來不是常用詞。 */
function lnGivenShape(nm: string): boolean {
  const g = nm.slice(1);
  return nm.length === 3 && LN_GIVEN_CHARS.has(g[0] as string) && LN_GIVEN_CHARS.has(g[1] as string) && !LN_GIVEN_WORD_STOP.has(g) && !commonWordNotName(g);
}
/**
 * v8.2 Rl：「角色｜名字」「角色：名字」同一框（「櫃台｜林俊豪」「師傅：周妤翰」「By: 洪妤翰」；AI 科學家 12-17：z11 頁首 1001 個、冒號類 5,828 個敏感框，
 * v8.1.2 規則全部不遮）。角色詞＋直線或冒號（全形半形都算，NFKC 以後是 | 和 :，前後可以有空白）＋整個值是名字形狀（rlNameShape）。
 * By、Cc 這類短英文標籤只靠名字形狀擋（「By: 2026-12-17」「By: system」「By: Admin」都不是名字；「Sort by:」「Powered by:」不在框開頭）。整框遮、不給 span：理由同 v8.1.1 的新規則（span 要靠 chars 幾何，多段框照 span 切過會外露），
 * 而且頁首右上角本來就是登入者區，一起遮掉角色詞只是很小的誤遮。
 * v2b（QA 12-17 第 12 頁、PM 裁定）：加「主任」和常見職稱（課長、處長、副理、襄理、院長、校長、導師、站長、廠長、秘書）；值一樣要過嚴格的名字形狀。
 * 右邊不是名字的（「首頁｜會員中心」「分館｜Xinyi」「Desk | Closed」「Front Desk | 2F」「店長｜副店長」）靠名字形狀擋掉。
 * v2（QA 12-17 第 11 頁真實 OCR）：rec 會把全形直線讀成 ASCII「|」（NFKC 本來就一樣），或整個吃掉（「櫃台鄭美玲」），還會把「櫃」讀成簡體「柜」。
 * 比對前先用 Zt 的換字表（foldTermChars，規則詞比對共用的那一張，不另做一張）把簡體字換回繁體；無分隔的版本見 RL_NOSEP_RE。
 */
const RL_ROLE_ZH = '櫃台|櫃檯|值班人員|值班|當班|店長|副店長|店員|門市人員|收銀員|收銀|服務人員|服務員|客服人員|客服|專員|經理|主管|主任|課長|處長|副理|襄理|院長|校長|導師|站長|廠長|秘書|組長|領班|教練|講師|授課教師|教師|老師|護理師|藥師|醫師|技師|維修師傅|師傅|報修人|報修|業務|管理員|操作員|承辦人|承辦|經辦人|經辦|負責人|接待|櫃員|理專|會計|出納|司機|登入者|使用者|助理|設計師|美容師|面試官|面試邀約|面試|承租人|租客|房客|客戶簽名|簽名|簽收人|揀貨員|理貨員|新訊息|新郵件|缺席|當事人|會員|納稅義務人|申辦人|申請人|理賠專員|通報人|核准人|指派給|交接人|職務代理人|家人';
const RL_ROLE_EN = 'front desk|desk|reception|receptionist|cashier|manager|staff|operator|agent|clerk|coach|trainer|instructor|teller|host|supervisor|officer|advisor|nurse|doctor|driver|technician|tech|stylist|therapist|signed in as|logged in as|on duty|interviewer|interview|lnterview|renter|tenant|signed by|signed|picker|member|applicant|holder|beneficiary|reported by|ship to|deliver to|cc|(by)';
const RL_RE = new RegExp(`^(?:${RL_ROLE_ZH}|(?:${RL_ROLE_EN})(?![a-z]))\\s*(?:\\d{1,2}\\s*)?[|丨:]\\s*(.+?)\\s*[▾▼⌄˅∨]?$`, 'i');
/**
 * v8.2 Rl v2 無分隔版（Rln）：OCR 吃掉直線時，角色詞後面直接接名字（「櫃台鄭美玲」「值班吳家豪」），中間也可以只剩空白。
 * 吃掉的是分隔符號，跟角色詞無關，所以所有中文角色詞都收（PM 12-17 裁定，QA 建議）；英文角色詞不收。角色詞由長到短比對（「收銀員王小明」先試「收銀員」）。
 * 名字只收嚴格的中文形狀（rlNameShape 的 3 字和複姓 4 字），英文名和 2 字名都不收：
 * 「值班夜班」「客服中心」「承辦單位」的值是 2 字，「櫃台服務處」「主管會議室」「店長推薦款」的姓氏或名字用字對不上，「業務林口店」是地名結尾，都擋掉。
 */
const RL_NOSEP_RE = new RegExp(`^(?:${RL_ROLE_ZH.split('|').sort((a, b) => b.length - a.length).join('|')})\\s*([\\u4e00-\\u9fff]{3,4})\\s*[▾▼⌄˅∨]?$`);
/**
 * Rl 的名字形狀：中文 3 字（lnGivenShape，和 v8.1.2 黏字版相同），或複姓 4 字；英文「名 姓」（latinFullName）。
 * 2 字中文名不收：「王國」「丁香」「唐揚」「洪峰」這類常用詞剛好是「姓＋名字用字」，而資料裡的名字都是 3 字（核心 12-17 掃描）。
 * 「By」只收中文 3 字或 4 字（AI 科學家、PM 12-17：英文名的 By 誤遮風險高，而且已經有 NAME_EMBEDDED）。
 */
function rlNameShape(v: string, byLabel: boolean): boolean {
  if (/^[\u4e00-\u9fff]{3}$/.test(v)) return looksLikeName(v) && lnGivenShape(v) && !LN_PLACE_TAIL_RE.test(v) && !LN_STOP_RE.test(v);
  // 複姓 4 字：直接查複姓表（「諸葛」「端木」的第一個字不是單姓，looksLikeName 不收；AI 科學家 12-17 池外快篩）
  if (/^[\u4e00-\u9fff]{4}$/.test(v)) return compoundSurnameStart(v) && LN_GIVEN_CHARS.has(v[2] as string) && LN_GIVEN_CHARS.has(v[3] as string) && !LN_PLACE_TAIL_RE.test(v);
  return !byLabel && latinFullName(v);
}
/** 行首：同列左邊沒有別的框，或只有清單記號（「3.」「•」）。 */
const LN_MARK_RE = /^(?:\d{1,2}[.、)）]?|[•·\-*‧●○■□]|[(（]\d{1,2}[)）])$/;
/**
 * Ic：角色或證件詞＋個人短編號（停車證 P-0342、倉管 #257；AI 科學家 v4，main 4299ae0 的交接頁有遮，不能退步）。
 * 詞前面是行首、空白、標點或「找、洽、聯絡、打、撥、的、之」（不吃「施工號誌」的「工號」）；編號是字母＋數字、#＋數字、或 3–8 位數字（可有一個 -）。
 * 核心審查 12-17：詞和編號之間只收「號碼／編號／號」（原型允許任意 ≤ 4 字的 token：「停車證 申請費 500」「門禁卡 型號 EM-125」）；
 * 編號後面接單位就不是編號（「停車證 2024 年版」「識別證 套 100 入」「停車證 每月 1500 元」）。
 */
const IC_RE = /(?<=^|[\s,，。.;；：:、（(「]|找|洽|聯絡|打|撥|的|之)(停車證|識別證|員工證|門禁卡|員編|職編|工號|員工編號|會員編號|證號|倉管|分機)\s*[:：]?\s*(?:(?:號碼|編號|號)\s*[:：]?\s*)?(#\s?\d{2,6}|[A-Za-z]{1,3}-?\d{2,7}|\d{2,4}-?\d{1,5})(?![\d:：/.])(?!\s*(?:元|塊|圓|入|張|個|份|年|月|日|天|次|件|組|台|臺|支|盒|包|款|型|樓|折|%|％|(?:kg|cm|mm|ml|g)\b))/;
/** 電話鏈裡允許的字（「×」「=」、字母、漢字就停；核心審查 12-17：「( 1 + 2 ) × 3 4」不是電話）。 */
const NSP_CHAIN_CH_RE = /^[0-9*＊+＋()（）\-.]$/;

const sigNorm = (t: string): string => t.normalize('NFKC').trim();
function sigLatinName(t: string, strict: boolean): boolean {
  const toks = t.split(/\s+/).filter(Boolean);
  if (toks.length < (strict ? 2 : 1) || toks.length > 3) return false;
  let full = 0;
  for (const k of toks) {
    if (/^[A-Z]\.$/.test(k)) { if (strict) return false; continue; }
    if (!/^[A-Z][a-zà-öø-ÿ'’-]+$/.test(k) || SIG_LATIN_STOP.has(k.toLowerCase()) || SIG_TITLE_EN.test(k)) return false;
    full++;
  }
  return full >= 1;
}
function sigHanName(t: string): boolean {
  const c = t.replace(/\s/g, '');
  return /^[一-鿿]{2,4}$/.test(c) && (t.match(/\s/g)?.length ?? 0) <= 1 && !SIG_ORG_RE.test(c) && !SIG_TITLE_ZH.test(c);
}
/** 簽名區塊的名字行（寬鬆：只有名字、縮寫、逗號倒裝、空格、混英文名、名字＋職稱）。不是名字行回傳 undefined；是的話回傳同框的職稱部分（可能是空字串）。 */
function sigNameLine(raw: string): string | undefined {
  const t = sigNorm(raw);
  if (!t || /[:：@\d]/.test(t) || t.length > 40) return undefined;
  if (/^[A-Z][a-z'’-]+,\s*[A-Z][a-z'’-]+(?:\s+[A-Z]\.?)?$/.test(t)) return '';
  const parts = t.split(/\s*[|｜/／·•]\s*|\s+[-–—]\s+/).filter(Boolean);
  if (parts.length > 2) return undefined;
  const head = parts[0] as string, rest = parts[1] ?? '';
  if (sigLatinName(head, false) || sigHanName(head)) return rest;
  if (/^[一-鿿]{2,4}\s+[A-Z][a-z]+$/.test(head) && sigHanName(head.split(/\s+/)[0] as string)) return rest;
  const m = head.match(/^([一-鿿]{2,4})\s+(\S.*)$/);
  if (m && sigHanName(m[1] as string) && (SIG_TITLE_ZH.test(m[2] as string) || SIG_TITLE_EN.test(m[2] as string))) return m[2] as string;
  return undefined;
}
/** 簽名裡的電話行（OCR 雜訊讓電話規則沒認出：「(049)16~2093」）。時刻、上班時間、日期（「2026/12/17」）不算。 */
function sigPhone(raw: string): boolean {
  let t = sigNorm(raw);
  if (SIG_HOURS_RE.test(t) || /\d{1,2}\s*[:：]\s*\d{2}/.test(t) || /^\d{4}\s*[/.\-]\s*\d{1,2}\s*[/.\-]\s*\d{1,2}$/.test(t)) return false;
  t = t.replace(SIG_PHONE_LABEL_RE, '').replace(/\s*(?:ext\.?|x|分機|#)\s*\d+\s*$/i, '');
  const digits = (t.match(/\d/g) ?? []).length, chars = t.replace(/\s/g, '').length;
  return digits >= 7 && digits / Math.max(1, chars) >= 0.5 && /^[\d\s()+\-.~/]+$/.test(t);
}
const sigEmail = (t: string): boolean => /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/.test(t);
const sigUrl = (t: string): boolean => /(?:https?:\/\/|www\.)\S+/i.test(t) || /^(?:w(?:eb)?\s*[:：]\s*)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|tw|jp|cn|hk|edu|gov|biz|info)(?:\.[a-z]{2})?(?:\/\S*)?$/i.test(sigNorm(t));
const sigTitle = (t: string): boolean => SIG_TITLE_ZH.test(t) || SIG_TITLE_EN.test(t);
/** 區塊裡的通知、清單時間：相對時間一定算；營業、上班時間的行不算；其他行拿掉時段以後，尾端單獨的時刻才算。 */
function sigNotifTime(t: string): boolean {
  const s = sigNorm(t);
  if (SIG_NOTIF_TIME_RE.test(s)) return true;
  if (sigHoursLine(s)) return false;
  return /(?:^|[\s·•|])\d{1,2}\s*[:：]\s*\d{2}\s*$/.test(s.replace(SIG_HOURS_RANGE_RE, ''));
}
/** 名字行附近的「名字 · 時間」列（聊天、動態清單）。營業、上班時間的行不算，時段先拿掉。 */
function sigChatRow(t: string): boolean {
  const s = sigNorm(t);
  return !sigHoursLine(s) && SIG_CHAT_ROW_RE.test(s.replace(SIG_HOURS_RANGE_RE, ''));
}
/** 同欄（左緣 ±max(14, 0.7 行高)）緊接的下一行；行距不超過 max(1.2 行高, 12)。 */
function sigNextLine(all: Info[], a: Info): Info | undefined {
  const tol = Math.max(14, 0.7 * a.r.h);
  let best: Info | undefined;
  for (const o of all) {
    if (o === a || Math.abs(o.r.x - a.r.x) > tol || o.r.y < a.r.y + 0.5 * a.r.h) continue;
    const gap = o.r.y - (a.r.y + a.r.h);
    if (gap < -0.3 * a.r.h || gap > Math.max(1.2 * Math.min(a.r.h, o.r.h), 12)) continue;
    if (!best || o.r.y < best.r.y) best = o;
  }
  return best;
}
type SigBlock = { name: Info; lines: Info[] };
/**
 * 簽名區塊：錨點（獨立的分隔線「--」，或結尾敬語「Best regards,」「敬祝 商祺」）下一行（中間可以再隔一條分隔線）是名字行，
 * 再往下最多 4 行要有聯絡線索。接受條件（coreOnly＝只用第一項）：
 *   核心：強線索（電話、email、網址、公司）≥ 1，而且有職稱，或公司和電話都有；
 *   (a) 兩種以上的聯絡方式（電話、email、網址）；(b) 職稱＋上班時間；
 *   SigBare：錨點是分隔線、名字是嚴格人名，下面沒有別的行或只有一行職稱。
 * 排除：區塊裡有通知或清單的時間（上班時間不算）；名字行上下 6 行內有「名字 · 時間」的列。
 * 核心審查 12-17：拿掉原型的「同欄 ≥ 3 個區塊就排除」：信件串裡每封回信都有簽名，整串會一起不遮；通訊錄沒有錨點，本來就不會觸發。
 */
function signatureBlocks(all: Info[], coreOnly: boolean): SigBlock[] {
  const out: SigBlock[] = [];
  for (const a of all) {
    const at = sigNorm(a.box.text);
    if (!SIG_SEP_RE.test(at) && !SIG_CLOSE_RE.test(at)) continue;
    let n = sigNextLine(all, a);
    if (n && SIG_SEP_RE.test(sigNorm(n.box.text))) n = sigNextLine(all, n);
    if (!n) continue;
    const rest = sigNameLine(n.box.text);
    if (rest === undefined) continue;
    const lines: Info[] = [];
    let cur: Info = n;
    for (let k = 0; k < 4; k++) { const nx = sigNextLine(all, cur); if (!nx) break; lines.push(nx); cur = nx; }
    const bareOk = NO_LABEL_RULES.SigBare && SIG_SEP_RE.test(at) && rest === '' && bcStrictName(n.box.text) && (lines.length === 0 || (lines.length === 1 && sigTitle((lines[0] as Info).box.text)));
    if (!lines.length && !bareOk) continue;
    const txt = lines.map((l) => l.box.text);
    const phone = txt.filter(sigPhone).length, email = txt.filter(sigEmail).length, url = txt.filter(sigUrl).length;
    const company = txt.filter((t) => SIG_COMPANY_RE.test(t)).length, hours = txt.filter((t) => SIG_HOURS_RE.test(t)).length;
    const title = txt.filter(sigTitle).length + (rest && sigTitle(rest) ? 1 : 0);
    const strong = txt.filter((t) => sigPhone(t) || sigEmail(t) || sigUrl(t) || SIG_COMPANY_RE.test(t)).length;
    const types = (phone ? 1 : 0) + (email ? 1 : 0) + (url ? 1 : 0);
    const okCore = strong >= 1 && (title >= 1 || (company >= 1 && phone >= 1));
    if (!bareOk && !(okCore || (!coreOnly && (types >= 2 || (title >= 1 && hours >= 1))))) continue;
    if ([a, n, ...lines].some((l) => sigNotifTime(l.box.text))) continue;
    const lh = n.r.h;
    if (all.some((o) => o !== n && Math.abs(o.cy - n.cy) <= 6 * lh && Math.abs(o.r.x - n.r.x) <= Math.max(40, 3 * lh) && sigChatRow(o.box.text))) continue;
    out.push({ name: n, lines });
  }
  return out;
}
/**
 * 麵包屑和 SigBare 用的嚴格人名：中文是姓氏開頭的 2–4 字、不是介面詞或常用詞；
 * 拉丁字母要「名 姓」而且有名字訊號（latinFullName：核心審查 12-17，只靠兩個大寫字會把 Access Control、Payment Methods、Gold Plan 當成人名）。
 */
function bcStrictName(t: string): boolean {
  const s = sigNorm(t);
  if (/^[一-鿿]{2,4}$/.test(s)) return (surnameNameShape(s) || looksLikeName(s)) && !BC_UI_RE.test(s) && !commonWordNotName(s) && !SIG_ORG_RE.test(s) && !SIG_TITLE_ZH.test(s);
  return sigLatinName(s, true) && latinFullName(s);
}
function bcReadingPrev(all: Info[], n: Info): Info | undefined {
  const h = n.r.h;
  let best: Info | undefined;
  for (const o of all) {
    if (o === n || Math.abs(o.cy - n.cy) > 0.5 * h) continue;
    const gap = n.r.x - (o.r.x + o.r.w);
    if (gap < -2 || gap > 3 * h) continue;
    if (!best || o.r.x > best.r.x) best = o;
  }
  if (best) return best;
  for (const o of all) {
    const vg = n.r.y - (o.r.y + o.r.h);
    if (o === n || o.cy >= n.cy || vg < -0.3 * h || vg > 1.6 * h || o.r.x < n.r.x - h || o.r.x > n.r.x + 20 * h) continue;
    if (!best || o.r.x > best.r.x) best = o;
  }
  return best;
}
/** 麵包屑：集合名（客戶、病患…）後面的人名。分開的框（「Customers」「>」「Ryan Novak」，可能換行）或同一框（「Home > Customers > Ryan Novak > Billing」）。 */
function breadcrumbNameIds(all: Info[]): Set<string> {
  const ids = new Set<string>();
  if (!all.some((i) => BC_COLLECTION_ANY_RE.test(sigNorm(i.box.text)))) return ids;
  for (const n of all) {
    const t = sigNorm(n.box.text);
    const sepIn = t.match(/\s([>›»\/])\s/);
    if (sepIn) {
      const parts = t.split(new RegExp(`\\s*\\${sepIn[1]}\\s*`)).map((p) => p.trim());
      if (parts.length >= 3 && parts.some((p, k) => k > 0 && BC_COLLECTION_RE.test(parts[k - 1] as string) && bcStrictName(p))) ids.add(n.box.id);
      continue;
    }
    if (!bcStrictName(t)) continue;
    const p = bcReadingPrev(all, n);
    if (!p) continue;
    const pt = sigNorm(p.box.text);
    if (BC_SEP_RE.test(pt)) { const pp = bcReadingPrev(all, p); if (pp && BC_COLLECTION_RE.test(sigNorm(pp.box.text))) ids.add(n.box.id); }
    else if (/[>›»\/]$/.test(pt) && BC_COLLECTION_RE.test(pt.replace(/\s*[>›»\/]$/, ''))) ids.add(n.box.id);
  }
  return ids;
}
/**
 * Nsp：「(」「+」開頭、往下（或往右）接著單字元框的電話鏈（表格電話欄被 OCR 讀成一字一框），鏈裡至少 4 個數字或星號 → 回傳整條鏈。
 * 鏈只收電話字元（NSP_CHAIN_CH_RE），遇到別的字就停。不改 Ns 的通知種子，只加遮。
 */
function nsPhoneChain(all: Info[], i: Info): Info[] {
  if (!/^[(（+＋]$/.test(i.box.text.trim())) return [];
  let cnt = 0;
  const chain: Info[] = [i];
  for (const dir of ['down', 'right'] as const) {
    let cur = i;
    for (let k = 0; k < 14; k++) {
      const h = cur.r.h;
      const nx = all.find((o) => o !== cur && o.box.text.trim().length === 1 && (dir === 'down'
        ? Math.abs(o.r.x - cur.r.x) <= 0.6 * h && o.r.y > cur.r.y && o.r.y - (cur.r.y + cur.r.h) <= 1.0 * h
        : Math.abs(o.cy - cur.cy) <= 0.4 * h && o.r.x > cur.r.x && o.r.x - (cur.r.x + cur.r.w) <= 0.6 * h));
      if (!nx || !NSP_CHAIN_CH_RE.test(nx.box.text.trim())) break;
      if (/[0-9*＊]/.test(nx.box.text)) cnt++;
      chain.push(nx);
      cur = nx;
    }
  }
  return cnt >= 4 ? chain : [];
}

// ---------------- v8.1 效能：同列／上下的候選索引（PM 12-17，0 差異） ----------------
// rightOf、leftOf、above、below 原本每次都掃整頁（all.filter），v8.1 新的規則對每個候選框都呼叫，大頁變成 O(n²)。
// 這裡每頁建一次排好序的索引，只拿掉「不可能符合篩選條件」的框，篩選條件和排序完全照舊，所以結果逐一相同：
//   - 候選一律照 all 原本的順序（依 all 的索引排序）；篩選再 stable sort，和對 all 篩選再 stable sort 的結果相同。
//   - 同列：sameRow 要 |a.cy − o.cy| ≤ 0.5·max(a.h, o.h)。框高 ≤ hCap 的框只可能在 a.cy ± 0.5·max(a.h, hCap) 內；
//     框高 > hCap 的框（很少）每次都逐一列入候選。
//   - 上方：vGapBelow(o, a) ∈ [−4, maxGap] ⇔ o 的框底 ∈ [a.y − maxGap, a.y + 4]；下方：o 的框頂 ∈ [a 的框底 − 4, a 的框底 + maxGap]。
//   - 範圍兩端各多放 1 px（座標限制在 ±1e7 內，浮點誤差遠小於 1）；多放進來的框會被原本的條件篩掉。
//   - 框數少於 GEO_MIN、座標不是有限數或超過 ±1e7、框高為負、maxGap 不是有限數時不用索引，回傳 all（原本的寫法）。
//   - 索引以 all 這個陣列為鍵（WeakMap）；classify 不會改 all 和框的座標。
const GEO_MIN = 48;
const GEO_LIM = 1e7;
interface GeoIndex { cyIdx: Int32Array; cyKey: Float64Array; tall: Int32Array; hCap: number; topIdx: Int32Array; topKey: Float64Array; botIdx: Int32Array; botKey: Float64Array }
const geoIndexCache = new WeakMap<readonly Info[], GeoIndex | null>();
const geoOk = (i: Info): boolean =>
  Math.abs(i.r.x) <= GEO_LIM && Math.abs(i.r.y) <= GEO_LIM && Math.abs(i.r.w) <= GEO_LIM && i.r.h >= 0 && i.r.h <= GEO_LIM && Math.abs(i.cy) <= GEO_LIM;
function geoSorted(idx: readonly number[], key: (k: number) => number): { idx: Int32Array; key: Float64Array } {
  const ks = Float64Array.from({ length: idx.length }, (_, k) => key(idx[k] as number));
  const ord = Array.from({ length: idx.length }, (_, k) => k).sort((p, q) => (ks[p] as number) - (ks[q] as number) || p - q);
  return { idx: Int32Array.from(ord, (k) => idx[k] as number), key: Float64Array.from(ord, (k) => ks[k] as number) };
}
function geoIndex(all: readonly Info[]): GeoIndex | null {
  let ix = geoIndexCache.get(all);
  if (ix === undefined) {
    ix = null;
    if (all.length >= GEO_MIN && all.every(geoOk)) {
      const hs = all.map((i) => i.r.h).sort((p, q) => p - q);
      const hCap = 2 * (hs[Math.floor(0.9 * (hs.length - 1))] as number);
      const ids = all.map((_, k) => k);
      const row = geoSorted(ids.filter((k) => (all[k] as Info).r.h <= hCap), (k) => (all[k] as Info).cy);
      const top = geoSorted(ids, (k) => (all[k] as Info).r.y);
      const bot = geoSorted(ids, (k) => (all[k] as Info).r.y + (all[k] as Info).r.h);
      ix = { cyIdx: row.idx, cyKey: row.key, tall: Int32Array.from(ids.filter((k) => (all[k] as Info).r.h > hCap)), hCap, topIdx: top.idx, topKey: top.key, botIdx: bot.idx, botKey: bot.key };
    }
    geoIndexCache.set(all, ix);
  }
  return ix;
}
/** key 在 [lo, hi] 的框（all 的索引）。 */
function geoRange(idx: Int32Array, key: Float64Array, lo: number, hi: number, out: number[]): void {
  let a = 0;
  let b = key.length;
  while (a < b) { const m = (a + b) >> 1; if ((key[m] as number) < lo) a = m + 1; else b = m; }
  for (let k = a; k < key.length && (key[k] as number) <= hi; k++) out.push(idx[k] as number);
}
const geoPick = (all: Info[], ids: number[]): Info[] => ids.sort((p, q) => p - q).map((k) => all[k] as Info);
/** sameRow(a, ·) 可能成立的框，照 all 的順序。 */
function rowCands(all: Info[], a: Info): Info[] {
  const ix = geoIndex(all);
  if (!ix || !geoOk(a)) return all;
  const R = 0.5 * Math.max(a.r.h, ix.hCap) + 1;
  const ids = Array.from(ix.tall);
  geoRange(ix.cyIdx, ix.cyKey, a.cy - R, a.cy + R, ids);
  return geoPick(all, ids);
}
/** 框頂在 [lo, hi] 的框（呼叫端的條件要隱含 lo ≤ o.r.y ≤ hi），照 all 的順序。 */
function topCands(all: Info[], lo: number, hi: number): Info[] {
  const ix = geoIndex(all);
  if (!ix || !(Math.abs(lo) <= GEO_LIM) || !(Math.abs(hi) <= GEO_LIM)) return all;
  const ids: number[] = [];
  geoRange(ix.topIdx, ix.topKey, lo - 1, hi + 1, ids);
  return geoPick(all, ids);
}
/** 框底在 [a.y − maxGap, a.y + 4] 的框（above 的必要條件），照 all 的順序。 */
function aboveCands(all: Info[], a: Info, maxGap: number): Info[] {
  const ix = geoIndex(all);
  if (!ix || !geoOk(a) || !Number.isFinite(maxGap) || Math.abs(maxGap) > GEO_LIM) return all;
  const ids: number[] = [];
  geoRange(ix.botIdx, ix.botKey, a.r.y - maxGap - 1, a.r.y + 4 + 1, ids);
  return geoPick(all, ids);
}
/** 框頂在 [a 的框底 − 4, a 的框底 + maxGap] 的框（below 的必要條件），照 all 的順序。 */
function belowCands(all: Info[], a: Info, maxGap: number): Info[] {
  const ix = geoIndex(all);
  if (!ix || !geoOk(a) || !Number.isFinite(maxGap) || Math.abs(maxGap) > GEO_LIM) return all;
  const ids: number[] = [];
  const ab = a.r.y + a.r.h;
  geoRange(ix.topIdx, ix.topKey, ab - 4 - 1, ab + maxGap + 1, ids);
  return geoPick(all, ids);
}

// ---------------- 第八輪效能：欄位索引 ----------------
// 「同一欄、在上方／下方」的方框。原本每一格都做一次 all.filter(...).sort(...)，表格頁變成 O(n²)（第七輪 Wc 讓 W 的
// wPeers 每一格都多做一次，表格頁 +45%）。這裡改成每頁依框頂 y 排好一次，需要時才往下掃。結果和原本的寫法逐一相同：
//   - Array.prototype.sort 是 stable：y 相同時照 all 原本的順序。篩選排好的序列，和「先篩選再 stable sort」的順序相同。
//   - 篩選條件和原本一字不差（xOverlap、Math.min 都對稱）。
//   - 上方：c.r.y + c.r.h <= o.r.y + 2 在框高 ≥ 0 時隱含 c.r.y <= o.r.y + 2，所以從第一個 y <= o.r.y + 2 的位置開始掃；
//     下方：條件本身就是 q.r.y >= o.r.y + o.r.h - 2，從第一個符合的位置開始掃。
//   - 有框高為負或座標不是有限數時不建索引，退回原本的寫法。
//   - generator 最多產生 limit 個，和原本的 .slice(0, limit) 相同；呼叫端 break 的語意不變。
interface ColIndex { asc: Info[]; desc: Info[] }
const colIndexCache = new WeakMap<readonly Info[], ColIndex | null>();
function colIndex(all: readonly Info[]): ColIndex | null {
  let ix = colIndexCache.get(all);
  if (ix === undefined) {
    const ok = all.every((i) => Number.isFinite(i.r.x) && Number.isFinite(i.r.y) && Number.isFinite(i.r.w) && Number.isFinite(i.r.h) && i.r.h >= 0);
    ix = ok ? { asc: [...all].sort((p, q) => p.r.y - q.r.y), desc: [...all].sort((p, q) => q.r.y - p.r.y) } : null;
    colIndexCache.set(all, ix);
  }
  return ix;
}
function colPeer(c: Info, o: Info): boolean {
  return xOverlap(c.r, o.r) > Math.min(8, 0.3 * Math.min(c.r.w, o.r.w));
}
/** 同一欄、在 o 上方的方框，由近到遠（框頂 y 由大到小），最多 limit 個。 */
function* colAboveOf(all: readonly Info[], o: Info, limit: number): Generator<Info> {
  const ix = colIndex(all);
  if (!ix) {
    yield* all.filter((c) => c !== o && c.r.y + c.r.h <= o.r.y + 2 && colPeer(c, o)).sort((p, q) => q.r.y - p.r.y).slice(0, limit);
    return;
  }
  const d = ix.desc;
  const lim = o.r.y + 2;
  let lo = 0;
  let hi = d.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if ((d[m] as Info).r.y <= lim) hi = m; else lo = m + 1; }
  let n = 0;
  for (let k = lo; k < d.length && n < limit; k++) {
    const c = d[k] as Info;
    if (c !== o && c.r.y + c.r.h <= lim && colPeer(c, o)) { n++; yield c; }
  }
}
/** 同一欄、在 o 下方的方框，由近到遠（框頂 y 由小到大），最多 limit 個。 */
function* colBelowOf(all: readonly Info[], o: Info, limit: number): Generator<Info> {
  const ix = colIndex(all);
  if (!ix) {
    yield* all.filter((q) => q !== o && q.r.y >= o.r.y + o.r.h - 2 && colPeer(q, o)).sort((p, q) => p.r.y - q.r.y).slice(0, limit);
    return;
  }
  const a = ix.asc;
  const lim = o.r.y + o.r.h - 2;
  let lo = 0;
  let hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if ((a[m] as Info).r.y >= lim) hi = m; else lo = m + 1; }
  let n = 0;
  for (let k = lo; k < a.length && n < limit; k++) {
    const q = a[k] as Info;
    if (q !== o && colPeer(q, o)) { n++; yield q; }
  }
}

function isAnyLabel(i: Info): boolean {
  return i.formLabel || (i.piiLabel !== undefined && !i.lxOnly);
}

/** 找標籤對應的值：先右側同列，再下方。 */
function valueFor(all: Info[], label: Info, accept?: (v: Info) => boolean): Info | undefined {
  // 第八輪 Fp（PM 2026-12-16）：距離用字級（網頁 v8 送 det 框高 ÷ k），不再用框高推字級；fontPx 缺（0）時才退回框高 ÷ 1.2
  const fp = NO_LABEL_RULES.Fp ? label.box.fontPx || label.r.h / 1.2 : Math.max(label.box.fontPx, label.r.h / 1.2);
  const first = rightOf(all, label, Math.max(28 * fp, 480))[0];
  const d = below(all, label, 2.6 * label.r.h + 10)[0];
  const rightGap = first ? first.r.x - (label.r.x + label.r.w) : Infinity;
  const downGap = d ? d.r.y - (label.r.y + label.r.h) : Infinity;
  // 兩欄式表單：右邊較遠的方框通常是另一欄的標籤，取較近者
  // 兩欄式「標籤欄｜值欄」：下方方框與標籤左緣對齊（多半是下一個標籤），同列右邊又有近的候選時，取右邊
  const dIsNextLabelRow = d !== undefined && first !== undefined && Math.abs(d.r.x - label.r.x) <= 4 && rightGap <= 8 * fp && Math.abs(first.r.h - label.r.h) <= 0.5 * label.r.h;
  const order = dIsNextLabelRow || rightGap <= Math.max(downGap * 3, 2 * fp) ? [first, d] : [d, first];
  for (const c of order) {
    if (!c) continue;
    if (c.placeholder) return undefined;
    if (isAnyLabel(c)) continue;
    // 有判準時，較近的候選不像值（例如下一列的「可用餘額」）就試另一個方向
    if (accept && !accept(c)) continue;
    return c;
  }
  return undefined;
}

/** 第五輪 H：常見的非個資短值（狀態、是否、空值），帳號欄裡出現時不當成帳號。 */
const NON_PII_SHORT = /^(?:n\/?a|na|nil|null|none|yes|no|y|n|on|off|ok|tbd|tba|todo|new|old|all|any|add|set|run|end|top|low|mid|max|min|avg|sum|qty|vip|ceo|cfo|cto|hr|it|pm|qa|ui|ux|ops|dev|uat|prd|sit|api|sso|mfa|otp|sms|pdf|csv|xls|doc|zip|jpg|png|svg|log|bak|tmp|usd|twd|ntd|jpy|eur|gbp|mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|am|pm|pass|fail|done|open|lock|live|beta|test|demo|edit|view|read|save|copy|more|less|next|prev|back|exit|stop|wait|hold|sick|lost|void|paid|due|sent)$/i;
/**
 * 第五輪 H：帳號欄（欄頭是帳號類標籤）裡的值：3 字元以上的帳號名稱（clu、sko、wang.yt）或網域帳號（CORP\hank.lee）。
 * 排除 NON_PII_SHORT、全中文、純標點、只有大寫縮寫（HR、VIP）。
 */
function columnAccountValue(text: string): boolean {
  const t = text.normalize('NFKC').trim();
  if (/^[A-Za-z][A-Za-z0-9-]{1,15}\\[A-Za-z0-9._-]{2,}$/.test(t)) return true;
  if (!/^[A-Za-z0-9][A-Za-z0-9._@-]{2,}$/.test(t) || !/[a-z]/.test(t)) return false;
  return !NON_PII_SHORT.test(t);
}

/**
 * 第六輪 W（H fail-closed）：格式型個資欄裡「明確不是值」的格子：空白或只有標點、N/A、狀態詞、筆數、日期時間。
 * 這些格子不遮，但也不中斷欄位；欄裡其他不像值的格子（OCR 讀錯的帳號 tsai,jh、tsai jh）一律遮。
 */
const W_STATUS = /^(?:無|未設定|未綁定|尚未設定|未提供|未填|未填寫|不公開|未驗證|已驗證|驗證中|啟用|停用|已啟用|已停用|未啟用|正常|鎖定|已鎖定|凍結|已凍結|待審核|審核中|已核准|已刪除|已註銷|離職|在職|有效|失效|過期|已過期|待開通|已開通|預設|主要|備用|空白|active|inactive|enabled|disabled|locked|unlocked|pending|verified|unverified|suspended|expired|deleted|removed|default|primary|backup|blank|empty|hidden|not\s?set|not\s?provided|none\s?set|unknown)$/i;
function wNonValue(text: string): boolean {
  const t = text.normalize('NFKC').trim();
  if (!/[\p{L}\p{N}]/u.test(t)) return true;
  if (NON_PII_SHORT.test(t) || W_STATUS.test(t)) return true;
  if (/^(?:共\s*)?\d[\d,]*\s*(?:results?|records?|items?|rows?|entries|筆|項|個|則|人)(?:\s*(?:資料|結果))?$/i.test(t) || /^(?:共|total|合計|小計)\s*[:：]?\s*\d/i.test(t)) return true;
  if (/^\d{1,4}[\/.-]\d{1,2}[\/.-]\d{1,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$|^\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]m)?$/i.test(t)) return true;
  if (/^(?:\d{2,4}年)?\d{1,2}月\d{1,2}日$/.test(t)) return true; // 中文日期
  if (/^(?:統編|統一編號|公司統編)\s*[:：]?\s*\d{8}$/.test(t)) return true; // 公司統一編號（指引：不遮）
  if (NO_LABEL_RULES.Wc && /^(?:tax\s?id|vat(?:\s?no\.?)?|ubn)\s*[:：#]?\s*\d{8}$/i.test(t)) return true; // 第七輪：英文的公司統一編號
  if (/^(?:nt\$|us\$|\$|twd|ntd|usd|€|¥)\s?\d[\d,]*(?:\.\d+)?$|^\d[\d,]*(?:\.\d+)?\s?(?:元|塊|twd|ntd|usd)$/i.test(t)) return true; // 金額
  if (/^\d[\d,]*(?:\.\d+)?\s?(?:k|m|mg|ml|g|kg|cm|mm|km|%|pcs|件|個|箱|天|小時|分鐘)$/i.test(t)) return true; // 數量、單位
  return false;
}
/**
 * 第六輪 W：格式型個資欄裡可以 fail-closed 遮的格子：最多兩段、不是長句（長句代表欄位已經結束，例如表尾說明），
 * 而且至少有 3 個英數字（OCR 讀錯的帳號、號碼仍是英數；中文的提示語、按鈕、訊息不是）。
 */
function wCellShape(text: string): boolean {
  const t = text.normalize('NFKC').trim();
  const toks = t.split(/\s+/);
  if (t.length < 2 || t.replace(/\s/g, '').length > 24 || toks.length > 2 || (t.match(/[A-Za-z0-9]/g) ?? []).length < 3 || wNonValue(t)) return false;
  // 讀錯的號碼或帳號仍留著「號碼的痕跡」：有數字（不是數量單位）、token 內有分隔符（tsai,jh、A12-3）、
  // 全小寫的單一 token（tsaijh），或「全小寫＋1–3 字母縮寫」（tsai jh）。英文的標籤、按鈕（Landline、Clear history、Submit）不算。
  if (/\d/.test(t)) return !toks.some((x) => /^\d[\d,]*(?:\.\d+)?(?:mg|ml|g|kg|cm|mm|km|k|%)$/i.test(x));
  if (toks.some((x) => /[A-Za-z0-9][._,，。@\\-][A-Za-z0-9]/.test(x))) return true;
  if (toks.length === 1) return /^[a-z]{3,16}$/.test(t);
  return /^[a-z]{2,12}$/.test(toks[0] as string) && /^[a-z]{1,3}$/.test(toks[1] as string);
}

/** 標籤旁的值是否像該欄位的值（避免把表格中的其他格、按鈕當成值）。 */
/** v8.1 Lx：健康欄裡的空白格佔位符號（v3.5 第 2 條；OCR 常把「—」讀成「一」）：不是值、不遮，欄位往上走時跳過、不中斷。 */
/** v8.1 Lx：英文人名（Clara Tanaka、Marta O.）與英文街道地址（5603 Juniper Ln）的形狀；looksLikeName／looksLikeAddress 以中文為主。 */
const LX_LATIN_NAME_RE = /^[A-Z][a-z]+(?:[ .'-][A-Z][a-z]*\.?){1,3}$/;
const LX_LATIN_STREET_RE = /^\d{1,6}\s+[A-Za-z][A-Za-z.]+/;
/** v8.1 Lx：健康欄裡的狀態、處置詞（不是檢查結果）。 */
const HEALTH_STATUS_RE = /^(?:追蹤|待追蹤|已追蹤|複檢|複查|回診|正常|異常|無異常|已完成|follow-?up|normal|abnormal|recheck|retest)/i;
const HEALTH_PLACEHOLDER_RE = /^(?:[—–\-－−一~～]+|n\/?a|無|未填|空白|none|null)$/i;

function plausibleValue(field: PiiField, v: Info): boolean {
  const t = v.box.text.normalize('NFKC');
  const digits = t.replace(/[^0-9]/g, '').length;
  const stars = /[*●•○]/.test(t);
  switch (field) {
    case 'phone':
      // 標籤旁被切斷的號碼（「(824」「0931」「097 422」）：只要是 ≥3 位數字、只含電話符號（ADR-014 補充 B，R5）
      return digits >= 7 || (stars && digits >= 3) || (digits >= 3 && /^[\d\s()+.\-|‐–]+$/.test(t.trim()));
    case 'email':
      // OCR 小字常把 @ 讀成 e／©、把 . 讀成 ,：標籤已說是 email 時，像網域的值也算
      return t.includes('@') || stars || /[a-z0-9]{2,}[.,]\s?(com|net|org|tw|edu|gov)\b/i.test(t) || (/^[a-z0-9._%+-]{3,}$/i.test(t.trim()) && /[._\d]/.test(t));
    case 'id':
      return (/[A-Za-z]/.test(t) && digits >= 4) || (stars && digits >= 2) || /^[A-Za-z0-9._@-]{4,}$/.test(t.trim());
    case 'card':
      return digits >= 4 || stars;
    case 'account':
      return digits >= 4 || stars || /^[A-Za-z0-9._@-]{4,}$/.test(t.trim());
    case 'password':
      // 密碼／驗證碼／PIN：單一 token（不含空白），或圓點
      return stars || /^\d[\d\s]{2,10}\d$/.test(t.trim()) || /^\d{3,4}\|?$/.test(t.trim()) || (/^\S{3,24}$/.test(t.trim()) && findTerm(t, FORM_CUES) === undefined);
    case 'birthday':
      return digits >= 2 || /[年月]/.test(t);
    case 'name':
      return !v.amount && digits < 3 && !/[:]/.test(v.lower) && v.compact.length <= 30 && findTerm(t, FORM_CUES) === undefined;
    case 'address':
      return looksLikeAddress(t) || (/\d/.test(t) && v.compact.length >= 6) || stars;
    // v8.1 Lx（PM 2026-12-16）：健康資料標籤的值。佔位符號（—、一、無、N/A）不是值；事件經過只配像句子的值（旁邊的短標籤「傷勢」「通報人」不算）；身體數值要有數字
    case 'health_finding':
      // 狀態、處置的詞（追蹤、複檢、正常、Follow-up）不是異常項目
      return !v.amount && findTerm(t, FORM_CUES) === undefined && !HEALTH_PLACEHOLDER_RE.test(t.trim()) && !HEALTH_STATUS_RE.test(v.compact);
    case 'health_narrative':
      // 像句子：有句讀，或中文 ≥ 8 字，或英文 ≥ 4 個詞（「Injury」「First aid」「Reported by」這類英文標籤不算）
      return !v.amount && findTerm(t, FORM_CUES) === undefined && (/[，。；、,.;!?！？]/.test(t) || (t.match(/[\u3400-\u9fff]/g) ?? []).length >= 8 || t.trim().split(/\s+/).filter((w) => /[A-Za-z]{2,}/.test(w)).length >= 4);
    case 'body_measure':
      return /\d/.test(t) && findTerm(t, FORM_CUES) === undefined;
    default:
      return !v.amount && findTerm(t, FORM_CUES) === undefined;
  }
}

// ---------------- 通知 ----------------
/** 瀏覽器通知的來源網域（social.example.org）；完整網址（含 http 或路徑）不算。 */
/** Dl 補償用：true 時 isDomain 照 v8e（不要求英文字母），只在 explainPage 的 Dl 補償裡暫時打開。 */
let domainV8e = false;
function isDomain(t: string): boolean {
  // v8.1 Dl（PM 12-17 核准、核心第二次審查的寫法）：至少要有一個英文字母（稅則號「8542.31.00.00-1」不是網域）。
  // 只看最後一段會讓「wei.447」不算網域，通知的帳號標頭種子就偵測不到（核心實測：內文 mask→keep），所以看整個 token
  return /^(?!https?:)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(t) && !/^\d+(\.\d+)+$/.test(t) && (!NO_LABEL_RULES.Dl || domainV8e || /[a-z]/.test(t));
}

/** v8e hotfix Nh(3)：時鐘時間（「下午3:12」「10:32」「3:12pm」）。NOTIF_TIME_RE 是對 compact 後的字比，compact 會拿掉「:」，時鐘的分支比不到。 */
const NOTIF_CLOCK_RE = /^(?:上午|下午|am|pm)?\d{1,2}:\d{2}(?:am|pm)?$/;
/** v8e hotfix Nh(3)：把時間片語接成一個 token（「下午 3:12」「3:12 pm」「2 分鐘前」「5 min ago」）。 */
function joinTimePhrases(l: string): string {
  return l
    .replace(/(上午|下午|\bam|\bpm)\s+(?=\d{1,2}:\d{2})/gi, '$1')
    .replace(/(\d{1,2}:\d{2})\s+(am|pm)\b/gi, '$1$2')
    .replace(/(\d{1,2})\s*(分鐘|分|小時|mins?|hrs?|[mh])\s*(前|ago)/gi, '$1$2$3');
}
function notifTokensNh(i: Info): string[] {
  return joinTimePhrases(i.lower).split(/[\s·•・|｜,，、]+/).filter(Boolean);
}
/** 尾端的時間片語（「下午 3:12」「10:32」「2 分鐘前」「5m」「剛剛」「now」）。英文字的時間前面不能接英文字母（「know」不是 now）。 */
const NH_TIME_AT_END: readonly RegExp[] = [
  /(?:上午|下午|\bam|\bpm)\s?\d{1,2}:\d{2}$/i,
  /(?<![\d:])\d{1,2}:\d{2}(?:\s?(?:am|pm))?$/i,
  /(?<!\d)\d{1,2}\s?(?:分鐘|分|小時|mins?|hrs?|[mh])\s?(?:前|ago)?$/i,
  /(?:現在|剛剛|昨天)$/,
  /(?<![a-z])(?:just\s?now|now|yesterday)$/i,
];
/**
 * v8e hotfix Nh：把框切成「名稱部分」和尾端的時間片語。真實 OCR 會把分隔的「·」讀成「.」、吃掉空白
 *（QA 12-17 第 5 頁：「LINE.2分鐘前」「許志明10:32」「tsaijh5·5分鐘前」「wei.447· now」），所以從時間片語的位置切，
 * 名稱部分再用空白和「·•・|｜,，、」切 token（不用「.」切：帳號 wei.447、網域 mail.google.com 裡有點）。
 */
function timeTailNh(i: Info): { head: string[]; time: string } | undefined {
  const t = i.box.text.normalize('NFKC').trim();
  for (const re of NH_TIME_AT_END) {
    const m = re.exec(t);
    if (!m) continue;
    const head = t.slice(0, m.index).replace(/[\s·•・.|｜,，、:：-]+$/, '').trim();
    return { head: head.split(/[\s·•・|｜,，、]+/).filter(Boolean), time: m[0] };
  }
  return undefined;
}
function isNotifTimeNh(t: string): boolean {
  const l = t.toLowerCase();
  return NOTIF_TIME_RE.test(compact(l)) || NOTIF_CLOCK_RE.test(l.replace(/[.,;)\]」]+$/, ''));
}
/** v8e hotfix Nh(1)(2)：token 是帳號（和單獨一框遮 ACCOUNT_PATTERN 的 standaloneUsername 同一個判斷；版本號 v1.2.3 不算）。 */
function isAccountTokenNh(t: string): boolean {
  const v = t.replace(/[.,;:)\]」"”'。，]+$/, '');
  return standaloneUsername(v) && !/^v\d+(?:\.\d+)+$/.test(v);
}
function hasAccountToken(i: Info): boolean {
  return NO_LABEL_RULES.Nh && (notifTokensNh(i).some(isAccountTokenNh) || (timeTailNh(i)?.head.some(isAccountTokenNh) ?? false));
}
/** v8e hotfix Nh(3)：合併標頭「App 名稱或網域＋時間片語」（原本的 isNotifMeta 不收的才算；isNotifMeta 本身不動）。 */
/** v8e hotfix Nh(2)：2 字的姓氏開頭常用詞（v8.1 Nw 的常用詞表的 2 字部分，PM 12-17：「陳列 · 10:32」這類不當人名）。 */
/** 核心 12-17 審查（PM 裁定）：姓氏開頭的 2 字自然詞、3 字常用詞（「楊柳 · 昨天」「馬克杯 2分鐘前」不是人名）。 */
const NH_COMMON_EXTRA = new Set(['楊柳', '林立', '江河', '白雲', '白雪', '江山', '黃河', '高山', '林木', '石油', '金色', '白色', '藍天', '馬克杯', '馬拉松', '馬鈴薯', '高爾夫', '高跟鞋', '白開水', '白蘭地', '葉黃素', '金字塔', '周年慶', '方便麵', '程式碼', '黃金葛']);
const NH_COMMON_2 = new Set(['陳列', '陳述', '陳設', '陳舊', '林業', '林地', '林蔭', '黃色', '黃昏', '黃油', '黃瓜', '黃豆', '張貼', '張開', '張力', '李子', '劉海', '楊梅', '楊桃', '許願', '許多', '許久', '謝謝', '謝絕', '謝意', '洪水', '賴床', '周邊', '周期', '周到', '周圍', '徐徐', '葉子', '葉片', '莊園', '莊嚴', '何處', '何必', '蕭條', '羅盤', '羅列', '羅馬', '高手', '高溫', '高度', '高速', '高價', '高端', '高效', '高中', '簡單', '簡介', '簡訊', '簡體', '簡報', '簡約', '簡易', '簡稱', '簡歷', '方法', '方便', '方向', '方面', '方塊', '方形', '方針', '宋體', '古典', '古代', '古城', '古董', '古早', '程度', '程序', '溫馨', '溫暖', '溫柔', '溫泉', '溫和', '温馨', '温暖', '温柔', '温泉', '温和', '顏色', '顏值', '紀律', '施行', '梁柱', '沈默', '沈重', '游泳', '游客', '胡椒', '胡說', '石頭', '石材', '田野', '白天', '白菜', '白酒', '白銀', '白板', '鍾愛', '鍾情', '孫子', '馬桶', '馬路', '馬達', '藍牙', '藍莓', '連接', '連續', '連線', '連鎖', '連假', '歐洲', '歐美', '湯圓', '湯品', '湯麵', '湯底']);
/** v8e hotfix Nh(2)：標頭裡的人名 token。中文收 2 字（不在上面的常用詞表）、3 字、複姓開頭的 3–4 字；
 *  4 字單姓樣式常是標題（王者榮耀），不收。英文照 looksLikeName。 */
const NH_COMPOUND_SURNAME_RE = /^(?:歐陽|欧阳|司馬|司马|諸葛|诸葛|上官|東方|东方|皇甫|尉遲|尉迟|公孫|公孙|慕容|長孫|长孙|夏侯|范姜|張簡|张简|司徒|西門|西门|令狐|宇文|端木|南宮|南宫)/;
function nameTokenNh(tok: string): boolean {
  const t = tok.normalize('NFKC').trim();
  if (!looksLikeName(t)) return false;
  if (!/^[\u4e00-\u9fff○〇Ｏ*＊]+$/.test(t)) return true;
  const n = [...t].length;
  const f = sfFold(t); // Sf：簡體寫法也查繁體的詞表
  if (NH_COMMON_EXTRA.has(t) || NH_COMMON_EXTRA.has(f)) return false;
  return (n === 2 && !NH_COMMON_2.has(t) && !NH_COMMON_2.has(f)) || n === 3 || (NH_COMPOUND_SURNAME_RE.test(t) && n >= 3 && n <= 4);
}
const nhApp = (t: string): boolean => NOTIF_APP_NAMES.includes(compact(t)) || (!/^[\d.]+$/.test(t) && isDomain(t.toLowerCase()));
function hasAppNh(i: Info): boolean {
  return notifTokensNh(i).some(nhApp) || (timeTailNh(i)?.head.some(nhApp) ?? false);
}
/** v8e hotfix Cp：姓氏開頭、常放在冒號前面的一般詞（核心 12-17 審查：「游戏：已下载」「周報：已寄出」「江南：小雨」），繁簡都列。 */
const CP_COMMON = new Set(['遊戲', '游戏', '游戲', '周報', '周报', '週報', '周刊', '週刊', '周會', '週會', '周会', '江南', '葉面', '叶面', '康復', '康复', '林場', '林场', '吳郭魚', '吴郭鱼']);
/** v8e hotfix Cp：聊天預覽「人名：訊息」的人名部分（第一個冒號前面，不含數字，冒號後面要有訊息）。
 *  人名形狀和 Nh 相同（nameTokenNh：中文 2 字不在常用詞表、3 字、複姓開頭的 3–4 字；4 字單姓「温馨提示」不收；英文照 looksLikeName）；
 *  標籤詞（說明、注意、備註、狀態、時間、姓名、電話…：個資欄位標籤或一般表單標籤）、Nh 的常用詞（陳列、方向、黃金、周末、楊柳、馬克杯…）、
 *  上面的 CP_COMMON、星期（周一…周日）不算。 */
const CP_PREVIEW_RE = /^\s*([^:：\d]{2,24}?)\s*[:：]\s*(\S.*)$/;
export function chatPreviewNameCp(raw: string): boolean {
  const m = CP_PREVIEW_RE.exec(raw.normalize('NFKC'));
  if (!m) return false;
  const head = (m[1] as string).trim();
  // 先看人名形狀（便宜、多數框在這裡就不是），過了才查標籤詞表和常用詞（核心 12-17 bench 建議；結果相同）
  if (!nameTokenNh(head)) return false;
  return !(piiFieldOf(head) !== undefined || findTerm(head, GENERIC_FORM_LABELS) !== undefined || NH_COMMON_2.has(head) || NH_COMMON_EXTRA.has(head) || CP_COMMON.has(head) || /^[周週][一二三四五六日末]$/.test(head));
}
function hasTimeNh(i: Info): boolean {
  return notifTokensNh(i).some(isNotifTimeNh) || timeTailNh(i) !== undefined;
}
function isMergedHeaderNh(i: Info): boolean {
  if (!NO_LABEL_RULES.Nh || i.compact.length > 24 || isNotifMeta(i)) return false;
  // 純數字的點分 token（8471.50.00、1.2.3、192.168.0.1）不算網域（PM 12-17：第 0 頁 HS 稅則表）
  const app = nhApp;
  // 尾端是時間片語、前面的 token 都是 App 名稱或網域（「LINE.2分鐘前」「Slack·下午4:05」）
  const tail = timeTailNh(i);
  if (tail && tail.head.length > 0 && tail.head.every((t) => compact(t) === '' || app(t)) && tail.head.some(app)) return true;
  const tokens = notifTokensNh(i);
  if (tokens.length < 2) return false;
  return tokens.every((t) => compact(t) === '' || isNotifTimeNh(t) || app(t)) && tokens.some(isNotifTimeNh) && tokens.some(app);
}

function isNotifMeta(i: Info): boolean {
  const tokens = i.lower.split(/[\s·•|,，、]+/).filter(Boolean);
  if (tokens.length === 0) return false;
  return tokens.every((t) => {
    const c = compact(t);
    return c === '' || NOTIF_TIME_RE.test(c) || NOTIF_APP_NAMES.includes(c) || isDomain(t);
  });
}

function inside(r: Rect, region: Rect): boolean {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  return cx >= region.x && cx <= region.x + region.w && cy >= region.y && cy <= region.y + region.h;
}

function detectNotifications(all: Info[], ctx: PageContext, failed?: Info[]): Map<string, 'text' | 'meta'> {
  const out = new Map<string, 'text' | 'meta'>();
  const W = ctx.frameWidth;
  const H = ctx.frameHeight;

  // (a) 呼叫端提供的通知區（桌面版 OS 事件；網頁版沒有）
  for (const region of ctx.notificationRegions ?? []) {
    for (const i of all) if (inside(i.r, region)) out.set(i.box.id, isNotifMeta(i) ? 'meta' : 'text');
  }

  // (b) 影像偵測：畫面右側角落、含時間或 App 名稱線索的小卡片群
  // 通知可能出現在右上（macOS）、右下（Windows）、或瀏覽器通知的左下／右下
  const right = (i: Info): boolean => i.r.x >= 0.55 * W && i.r.y >= 0.03 * H;
  const bottom = (i: Info): boolean => i.r.y >= 0.6 * H;
  const seedOk = (i: Info): boolean => {
    if (!isNotifMeta(i) || i.compact.length > 24) return false;
    // v8.1 Ns：只有標點、箭頭的框（下拉選單的「<」）不能當種子。星號遮罩的值（「****-」「************」）照 v8e（PM 12-17：z5 路線頁的電話片段、z7 的卡別靠它遮）
    if (NO_LABEL_RULES.Ns && i.compact === '' && !/[*＊]/.test(i.box.text)) return false;
    const domainOnly = i.lower.split(/[\s·•|]+/).filter(Boolean).every((t) => isDomain(t));
    if (right(i) || bottom(i)) return true;
    // 只有網域的種子可出現在其他位置，但不能是鍵值列中的值（例如 OCR 把「amy@example.com」讀成「amyeexample.com」，
    // 左邊是「Email」標籤），否則會把整欄標籤誤判成通知內文
    return domainOnly && leftOf(all, i, 400).length === 0;
  };
  const seeds = all.filter(seedOk);
  for (const seed of seeds) {
    if (out.has(seed.box.id)) continue;
    const card = notifCard(all, seed, isNotifMeta);
    if (!card) { failed?.push(seed); continue; } // v8.2.1 Ni 的後處理只重試這些種子
    const { header, body } = card;
    for (const m of header) out.set(m.box.id, isNotifMeta(m) ? 'meta' : 'text');
    for (const m of body) out.set(m.box.id, 'text');
  }
  return out;
}

/** v8.2.1 Ni（v821f）：只有後處理時才做 Ni 重試（原本的路徑、Nh、Nu 先在不重試的狀態下跑完，和 v8.2 逐框相同）。 */
let niRetry = false;
// v8.2.2 Ncx：只在 Ni 後處理的第二輪為 true（第一輪是 hc 原樣，見下面 U）
let ncxOn = false;
// v8.2.2 Ncx2：只在 Ni 後處理的第三輪為 true（第一、二輪等於 v822c）
let ncx2On = false;

/** 種子所在的通知卡片：標頭列（同一列、水平 320px 內）＋下方左緣對齊的內文（最多 4 行）。不像卡片時回傳 undefined。 */
function notifCard(all: Info[], seed: Info, isMeta: (i: Info) => boolean, colGap = 4): { header: Info[]; body: Info[]; ni?: true } | undefined {
  // 標頭列：與種子同一列、水平 320px 內的方框（App 名稱、時間、網域）
  const header = all.filter((o) => sameRow(seed, o) && Math.abs(o.cx - seed.cx) <= 320);
  const card = notifCardFrom(all, seed, isMeta, colGap, header);
  if (card || !NO_LABEL_RULES.Ni || !niRetry) return card;
  // 第一步（v821c，照舊）：去掉讀不出字的圖示框；這一步成立的卡片 v821e 一定照樣成立（核心 12-17 審查：v821e 遮的 ⊇ v821c 遮的）
  // v8.2.1 Ni：原本不成立時，去掉標頭列最左邊的圖示框再找一次（核心 12-17 審查 F2：分兩步，先只去掉沒有字母或數字的框，
  // 還不成立才再去掉「≤ 2 字而且信心 < 0.5」的框，免得把讀錯的短 App 名稱「LI」「Me」也拿掉，左緣跑到時間框）。
  // 圖示框不算標頭、也不當內文，所以圖示本身不會因此被遮。F3：清單（郵件、聊天列表）的列距常是 5 行，時間欄檢查用 6 行。
  let prev = -1;
  for (const strict of [true, false]) {
    const icons = header.filter((o) => iconLikeNiC(o, seed, strict));
    if (icons.length === prev) continue;
    prev = icons.length;
    const text = header.filter((o) => !icons.includes(o));
    if (icons.length === 0 || text.length === 0) continue;
    const left = Math.min(...text.map((o) => o.r.x));
    // 只接受緊貼在標頭文字左邊的圖示（間隔 ≤ max(24px, 1.5 倍圖示高)）；gate11b：表格裡空值的「—」離標頭 200px 以上，不是圖示
    if (!icons.every((o) => o.r.x + o.r.w <= left + 2 && left - (o.r.x + o.r.w) <= Math.max(24, 1.5 * o.r.h))) continue;
    const c = notifCardFrom(all, seed, isMeta, colGap, text, new Set(icons));
    if (c) return { ...c, ni: true };
  }
  // 第二步（v821d）：還不成立時，把標頭列最左邊的框當成 App 圖示去掉再找一次（v821d，QA 12-17 第 7 頁真實 OCR：圖示裡的字形讀得很有把握，
  // 「E」0.83–0.99、「K」0.97、「訊」1.00，所以不看信心；文字型圖示「LINE」也算）。只去掉最左邊那一個，免得把讀錯的短 App 名稱也拿掉（核心審查 F2）。
  // 圖示框不算標頭、也不當內文，所以圖示本身不會因此被遮。F3：清單（郵件、聊天列表）的列距常是 5 行，時間欄檢查用 6 行。
  const icon = header.reduce((p, o) => (o.r.x < p.r.x ? o : p));
  if (!iconLikeNi(icon, seed)) return undefined;
  const text = header.filter((o) => o !== icon);
  if (text.length === 0) return undefined;
  const left = Math.min(...text.map((o) => o.r.x));
  // 緊貼在標頭文字左邊：間隔 ≤ max(24px, 1.5 倍圖示高, 1.2 倍標頭高)（gate11b：表格裡空值的「—」離標頭 200px 以上；只框到圖示裡一部分的字形，間隔會大一點）
  const gap = left - (icon.r.x + icon.r.w);
  if (gap < -2 || gap > Math.max(24, 1.5 * icon.r.h, 1.2 * seed.r.h)) return undefined;
  const ref = icon === seed ? text.reduce((p, o) => (o.r.x < p.r.x ? o : p)) : seed;
  const c = notifCardFrom(all, ref, isMeta, colGap, text, new Set([icon]));
  return c ? { ...c, ni: true } : undefined;
}

/**
 * v8.2.1 Ni：App 圖示被 det 框成的方框。strict：只認讀不出字的框（沒有任何字母或數字，例如空白、「@」）；
 * 非 strict：再加上 ≤ 2 字而且 rec 信心 < 0.5 的框。都要接近正方形（寬高比 0.5–2），高度不超過種子的 4 倍。種子本身不算。
 */
function iconLikeNiC(o: Info, seed: Info, strict: boolean): boolean {
  if (o === seed) return false;
  const t = o.box.text.normalize('NFKC').replace(/\s+/g, '');
  const unreadable = !/[\p{L}\p{N}]/u.test(t) || (!strict && [...t].length <= 2 && o.box.confidence < 0.5);
  const ar = o.r.w / Math.max(1, o.r.h);
  // v821g：只框到圖示一角的空白碎片（QA 第 7 頁「」7×3px）高度不到標頭一半，不可能是字，不看寬高比
  if (t === '' && o.r.h <= 0.5 * seed.r.h && o.r.w <= 2 * seed.r.h) return true;
  return unreadable && ar >= 0.5 && ar <= 2 && o.r.h <= 4 * seed.r.h;
}

/**
 * v8.2.1 Ni（v821d）：標頭列最左邊、可能是 App 圖示的框。不是種子（整框是 App 名稱的種子例外）；不是欄位標籤（表格的「標籤｜值」列）；去掉空白後 ≤ 6 個字
 * （空白、「@」、圖示裡的字形「E」「訊」、文字型圖示「LINE」）；高度 ≤ 3 倍標頭高（macOS 橫幅 40px 圖示對 14–16px 的標頭字約 2.5–2.9 倍）；
 * 0–1 個字的要接近正方形（寬高比 0.5–2），3–6 個字的文字型圖示可以是長條；剛好 2 個字的不算（頭像縮寫，gate11e）。
 */
function iconLikeNi(o: Info, seed: Info): boolean {
  // 種子本身只有在它整框是 App 名稱時可以當圖示（文字型圖示「LINE」被當成種子，標頭的「下午 3:12」本身不是 meta）
  if ((o === seed && !NOTIF_APP_NAMES.includes(o.compact)) || o.formLabel || o.piiLabel !== undefined) return false;
  const t = o.box.text.normalize('NFKC').replace(/\s+/g, '');
  const n = [...t].length;
  if (n > 6 || /[:：]$/.test(t) || o.r.h > 3 * seed.r.h) return false;
  // v821h（gate11g 12-17 20:3x）：金額形狀（3 位以上數字，或數字中間有逗號、小數點：「4,000」「2,400」）不是圖示：訂單表格的金額欄在「LINE Pay」付款方式的左邊，
  // 被當成圖示後整個表格成立成卡片（z6_course_orders 8 框）。真實圖示是字形（「E」「K」「訊」）、文字型（「LINE」「CHAT」）或讀不出字的碎片。
  if (/\d{3,}|\d[.,，]\d/.test(t)) return false;
  const ar = o.r.w / Math.max(1, o.r.h);
  // gate11e：留言串的頭像縮寫（「OL」「佳俊」）是 2 個字；圖示裡的字形是 1 個字（「E」「訊」），文字型圖示 3–6 個字（「LINE」）
  if (n === 2) return false;
  return n > 2 || (ar >= 0.5 && ar <= 2);
}

/** v8.2.2 Ncx：內文列裡、從 next 往右連續（間隔 ≤ 2 行高）的框以外的遠端框，全部是另一張卡片的完整標頭（App／未知 App ＋時間）
 *  或緊貼這種標頭左邊的圖示框（≤ 6 字）、而且至少有一個標頭時，回傳去掉它們的列；否則原樣回傳（表格的其他欄 → 照樣中斷）。 */
function dropFarCardHeadsNcx(row: Info[], next: Info, cardOf?: Info[]): Info[] {
  const rh = next.r.h;
  const sorted = [...row].sort((p, q) => p.r.x - q.r.x);
  const chain = new Set<Info>();
  let edge = next.r.x + next.r.w;
  for (const o of sorted) {
    if (o.r.x <= next.r.x || o.r.x - edge <= 2 * rh) { chain.add(o); edge = Math.max(edge, o.r.x + o.r.w); continue; }
    break;
  }
  const far = sorted.filter((o) => !chain.has(o));
  if (far.length === 0) return row;
  // 完整的標頭（App／網域或未知 App ＋時間）：只有時間的欄（收件匣右邊的「10:32」）、只有 App 名稱的欄不算，表格照樣中斷
  const headLike = (o: Info): boolean => o.compact !== '' && o.compact.length <= 24 && (unknownHeaderNu(o) || isMergedHeaderNh(o) || (isNotifMeta(o) && hasAppNh(o) && hasTimeNh(o)));
  const iconOf = (o: Info): boolean => [...o.box.text.normalize('NFKC').replace(/\s+/g, '')].length <= 6 && far.some((b) => b !== o && headLike(b) && b.r.x - (o.r.x + o.r.w) >= -2 && b.r.x - (o.r.x + o.r.w) <= Math.max(24, 1.5 * o.r.h));
  if (!far.some(headLike) || !far.every((o) => headLike(o) || iconOf(o))) return row;
  // Ncx2（cardOf = 全部的框）：遠端每個標頭下面都要緊接一行左緣對齊（±14）、不是標頭形狀的框（它自己的內文）。
  // 兩欄表格（「最後同步｜Dropbox · 剛剛」）右欄下一列還是標頭形狀，或下面什麼都沒有 → 不算，照 v822c。
  // 核心 12-18：混合欄的設定頁（下一列是「狀態｜已連線」）→ 那個內文框的同一列，在 chain 左緣到遠端標頭之間不能有別的框（有就是表格的一列）
  if (cardOf && !far.filter(headLike).every((hd) => cardOf.some((b) => b !== hd && !row.includes(b) && !headLike(b) && b.compact !== '' && Math.abs(b.r.x - hd.r.x) <= 14 && b.r.y >= hd.r.y + hd.r.h - 2 && b.r.y - (hd.r.y + hd.r.h) <= Math.max(1.6 * b.r.h, 14) && !cardOf.some((o) => o !== b && sameRow(b, o) && o.r.x >= next.r.x - 14 && o.r.x + o.r.w <= hd.r.x)))) return row;
  return row.filter((o) => chain.has(o));
}

/** notifCard 的本體：給定標頭列，找下方左緣對齊的內文。skip 裡的框（Ni 去掉的圖示）不當內文。 */
function notifCardFrom(all: Info[], seed: Info, isMeta: (i: Info) => boolean, colGap: number, header: Info[], skip?: Set<Info>): { header: Info[]; body: Info[] } | undefined {
    // 表格中的時間欄（上下對齊還有其他時間）不是通知標頭；通知標頭最多 3 個方框
    const timeColumn = all.some((o) => o !== seed && Math.abs(o.r.x - seed.r.x) < 10 && Math.abs(o.cy - seed.cy) < colGap * seed.r.h && isMeta(o));
    if (timeColumn || header.length > 3) return undefined;
    const x0 = Math.min(...header.map((o) => o.r.x));
    const headerBottom = Math.max(...header.map((o) => o.r.y + o.r.h));
    // 內文：在標頭下方、與標頭左緣對齊（±14px）的連續行，最多 4 行，行距不超過一個行高
    const body: Info[] = [];
    let bottomEdge = headerBottom;
    for (let line = 0; line < 4; line++) {
      const next = all
        .filter((o) => !skip?.has(o) && !header.includes(o) && !body.includes(o) && Math.abs(o.r.x - x0) <= 14 && o.r.y >= bottomEdge - 2 && o.r.y - bottomEdge <= Math.max(1.6 * o.r.h, 14))
        .sort((p, q) => p.r.y - q.r.y)[0];
      if (!next) break;
      // 同一行可能被 OCR 切成數塊：一起納入
      let row = all.filter((o) => !skip?.has(o) && sameRow(next, o) && o.r.x >= x0 - 4 && o.r.x <= x0 + 480);
      // v8.2.2 Ncx（只在 Ni 後處理）：並排的網頁 toast 和通知疊同高時，內文列會吃到右邊另一張卡片的圖示和標頭（QA 第 7 頁 top 格）。
      // 從這一行左邊連續（間隔 ≤ 2 行高）的框以外，遠在右邊的框都是另一張卡片的標頭或緊貼標頭的圖示時，才不算；表格的其他欄不是標頭，照樣中斷。
      if (row.length > 2 && niRetry && ncxOn) row = dropFarCardHeadsNcx(row, next);
      // v8.2.2 Ncx2（只在第三輪）：2 框的列，遠端是另一張卡片的完整標頭（下面緊接它自己的內文）時也不算（QA 第 10 頁沒有圖示的通知疊）
      else if (row.length === 2 && niRetry && ncx2On) row = dropFarCardHeadsNcx(row, next, all);
      if (row.length > 2) break; // 通知內文是一段文字，不是表格列
      body.push(...row);
      bottomEdge = Math.max(...row.map((o) => o.r.y + o.r.h));
    }
    const bodyText = body.filter((m) => !isNotifMeta(m) || true);
    if (bodyText.length === 0) return undefined;
    // 通知卡片很小：內文行數多於 4 或寬度過大的不是通知（避免吸入頁面表格）
    const width = Math.max(...[...header, ...body].map((o) => o.r.x + o.r.w)) - Math.min(...[...header, ...body].map((o) => o.r.x));
    if (width > 560) return undefined;
    return { header, body };
}

/**
 * v8e hotfix Nh(3)（PM 12-17，只加遮）：合併標頭「App 或網域＋時間片語」（「LINE · 下午 3:12」「Slack · 10:32」「Mail · 5 min ago」
 * 「wei.447 · 2 分鐘前」）當種子，位置和卡片形狀的條件和原本一樣（右側或下方）。原本的通知偵測（isNotifMeta、種子、分群、timeColumn）
 * 一字不動；這裡找到的卡片框（已經在原本通知裡的除外）只回傳 id，最後只對仍是 keep 的框加遮，所以不會讓任何框從遮變不遮、也不改已遮框的理由。
 * 標頭本身是 App 或網域加時間時不遮（和原本的 NOTIF_META 一樣）；有帳號 token 的標頭照 Nh(1) 遮。
 */
function detectNotificationsNh(all: Info[], ctx: PageContext, out: Map<string, 'text' | 'meta'>, failed?: Info[], retry?: readonly Info[]): Set<string> {
  const extra = new Set<string>();
  if (!NO_LABEL_RULES.Nh) return extra;
  const W = ctx.frameWidth;
  const H = ctx.frameHeight;
  // 右側、下方（和原本一樣），加上左上角（核心 12-17：四個角落；頂端 3% 是選單列）
  // 只用右側和下方（核心 12-17 審查、PM 裁定：左上角會把側欄網域下面的導覽列整排遮掉，移到 (4) 搭配排除條件）
  const corner = (i: Info): boolean => (i.r.x >= 0.55 * W && i.r.y >= 0.03 * H) || i.r.y >= 0.6 * H;
  const metaMemo = new Map<Info, boolean>();
  const metaNh = (i: Info): boolean => { let v = metaMemo.get(i); if (v === undefined) { v = isNotifMeta(i) || isMergedHeaderNh(i); metaMemo.set(i, v); } return v; };
  // v8.2.1 Ni 後處理（retry）：只跑第一次卡片不成立的種子，打開 Ni 重試，只收重試才成立的卡片
  for (const seed of retry ?? all) {
    // 種子：合併標頭，或原本的 meta 標頭（卡片被 4 行內的另一張卡片標頭當成時間欄而沒成立的，在這裡用 2.5 行再試一次）。
    // 後者要同時有 App 名稱或網域和時間（「LINE · 2分鐘前」）：只有時間的框（動態、聊天清單的「剛剛」「44 分鐘前」）、
    // 只有網域形狀的框（表格裡的使用者名稱 chen.mx）不重試
    if (out.has(seed.box.id) || extra.has(seed.box.id) || seed.compact.length > 24 || !corner(seed) || !(isMergedHeaderNh(seed) || (isNotifMeta(seed) && hasTimeNh(seed) && hasAppNh(seed)))) continue;
    // 疊放的通知卡片（標頭間隔約 4 行）不算時間欄：只看 2.5 行內上下對齊的標頭
    const card = notifCard(all, seed, metaNh, 2.5);
    if (!card) { failed?.push(seed); continue; }
    if (retry && !card.ni) continue;
    for (const m of card.header) if (!out.has(m.box.id) && (!metaNh(m) || hasAccountToken(m))) extra.add(m.box.id);
    for (const m of card.body) if (!out.has(m.box.id)) extra.add(m.box.id);
  }
  return extra;
}

/** v8e hotfix Nu：側欄、導覽列的整框詞（中英、繁簡）。卡片內文任一行整框是這些詞就不是通知。 */
const NU_NAV_WORDS = new Set([
  '首頁', '首页', '主頁', '主页', '設定', '设定', '設置', '设置', '會員中心', '会员中心', '個人資料', '个人资料', '帳號設定', '账号设置', '帳戶', '账户',
  '訂單查詢', '订单查询', '我的訂單', '我的订单', '我的收藏', '收藏', '收藏庫', '遊戲庫', '游戏库', '說明中心', '帮助中心', '幫助中心', '意見回饋', '意见反馈',
  '登出', '登入', '登录', '退出', '總覽', '总览', '活動紀錄', '活动记录', '通知設定', '通知设置', '匯出資料', '导出数据', '帳單與方案', '账单与方案',
  '商店', '社群', '社区', '好友', '好友列表', '下載', '下载', '歷史紀錄', '历史记录', '書籤', '书签', '最近造訪', '最近更新', '探索', '搜尋', '搜索', '訊息', '消息',
  'home', 'settings', 'library', 'store', 'community', 'friends', 'profile', 'downloads', 'history', 'bookmarks', 'account', 'help', 'sign out', 'log out',
  'sign in', 'log in', 'logout', 'login', 'overview', 'dashboard', 'activity', 'explore', 'discover', 'search', 'favorites', 'recent', 'wishlist', 'news', 'support',
  // 信箱的資料夾（核心 12-17 審查：左上角「wei.447 · 10:32」下面的「收件匣」「寄件備份」「草稿」）
  '收件匣', '收件夾', '寄件備份', '寄件匣', '草稿', '草稿匣', '垃圾郵件', '垃圾桶', '封存', '已傳送', '已加星號', '收件箱', '发件箱', '草稿箱', '垃圾箱', '已发送',
  'inbox', 'sent', 'drafts', 'spam', 'trash', 'archive', 'starred', 'outbox', 'junk',
]);
function navWordNu(text: string): boolean {
  const c = text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  if (NU_NAV_WORDS.has(c)) return true;
  // 圖示讀成的前綴（「三 訂單查詢」「8 會員中心」「*設定」「☆ 收藏」）
  const s = c.replace(/^(?:[^\p{L}\p{N}]+|\S\s+)/u, '').trim();
  return s !== c && NU_NAV_WORDS.has(s);
}
/** v8e hotfix Nu：好友清單的狀態、下載清單的狀態（QA 第 7 頁左側面板：「線上·10:32」「遊戲中·剛剛」「已完成·5分鐘前」）。 */
const NU_STATUS = '線上|在線|在线|離線|离线|遊戲中|游戏中|忙碌|離開|离开|閒置|闲置|勿擾|勿扰|上次上線|上次上线|最後上線|最后上线|已完成|下載中|下载中|已暫停|已暂停|失敗|失败|已取消|' +
  'online|offline|in-?game|in game|away|busy|idle|playing|last online|last seen|last active|completed|downloading|paused|failed|cancell?ed|canceled';
/** X4：框的結尾（「王小明 遊戲中」「Kevin · Online」）或開頭（「遊戲中·剛剛」「離線·昨天」「上次上線：3天前」）是狀態詞。 */
const NU_STATUS_RE = new RegExp(`(?:^|[\\s·•|,，、(（-])(?:${NU_STATUS})[)）]?$|^(?:${NU_STATUS})(?:[\\s·•|:：,，.]|$)`, 'i');
/** 標頭的標題整個是狀態詞（「線上·10:32」「已完成·5分鐘前」）時不當未知 App 的標頭。 */
const NU_STATUS_HEAD_RE = new RegExp(`^(?:${NU_STATUS})$`, 'i');
/** 日期形狀的標題（「Aug 8」「11/15」「Yesterday」「週三」）。 */
const NU_DATE_HEAD_RE = /^(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*\d{0,2}|\d{1,4}\s*[/.\-年月]\s*\d{1,2}(?:\s*[/.\-月日]\s*\d{0,4})?\s*日?|yesterday|today|tomorrow|昨天|今天|明天|前天|(?:週|周|星期)[一二三四五六日天]|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?)$/i;
/**
 * v8e hotfix Nu（(4)）：未知 App 的通知標頭「短標題＋分隔＋尾端時間片語」（「範例通訊·剛剛」「ExampleChat · 10:32」「tsaijh5·5分鐘前」）。
 * 標題 1–3 個 token、2–20 字；不是日期、純數字、句子、個資或表單標籤、導覽詞、狀態詞；數字只能在帳號形狀的 token 裡。
 * 時間要是時鐘、「剛剛／現在／now／昨天」或「N 單位＋前／ago」（時長「2h」不算）。App 名稱不必認得。
 */
function unknownHeaderNu(i: Info): boolean {
  if (i.compact.length > 24) return false;
  const tail = timeTailNh(i);
  if (!tail || tail.head.length < 1 || tail.head.length > 3) return false;
  // 標題和時間之間要有分隔（「範例通訊·剛剛」「ExampleChat · 10:32」「範例通訊.2 分鐘前」）；黏在一起的（OCR 的「war ro0m」）不算
  const t = i.box.text.normalize('NFKC').trim();
  if (!/[\s·•・.|｜,，、:：-]/.test(t[t.length - tail.time.length - 1] ?? '')) return false;
  const head = tail.head.join(' ');
  // 日期（「Aug 8 10:18」「Yesterday 12:39pm」「11/15 10:32」「週三 10:32」）不是 App 標題
  if (NU_DATE_HEAD_RE.test(head.trim())) return false;
  // 時間要是時鐘、「剛剛／現在／now／昨天」或「N 單位＋前／ago」：只有時長的「加班 2h」「USB-C cable 2m」「3h 06m」不算
  if (!/:\d{2}|剛剛|現在|昨天|now|yesterday|前$|ago$/i.test(tail.time.trim())) return false;
  // 標題裡的數字只能在帳號形狀的 token 裡（「tsaijh5」「chen.0912」）；編號、日期（「S45924 · 12/27」「FD-9250」「Thu, Feb 13」）不是 App 標題
  if (tail.head.some((k) => /\d/.test(k) && !/^[a-z]{3,12}\d{1,5}$/.test(k) && !isAccountTokenNh(k))) return false;
  const hc = compact(head);
  if (hc.length < 2 || hc.length > 20 || /^[\d.,:]+$/.test(hc) || /[，。！？!?：:;；]/.test(head)) return false;
  return piiFieldOf(head) === undefined && findTerm(head, GENERIC_FORM_LABELS) === undefined && !navWordNu(head) && !NU_STATUS_HEAD_RE.test(head.trim());
}
/** v8e hotfix Nu：卡片標頭裡 OCR 吃掉點的帳號（「tsaijh5」）。只在確定的卡片裡用（卡片外照 PM 12-17 的裁定不遮）。 */
function looseAccountNu(i: Info): boolean {
  return timeTailNh(i)?.head.some((t) => /^[a-z]{3,12}\d{1,5}$/.test(t)) ?? false;
}
/**
 * v8e hotfix Nu（(4)，PM 12-17 核准）：未知 App 的通知卡片。種子是 unknownHeaderNu，位置是右側 30%（x ≥ 0.7W）或左緣（x ≤ 0.12W），只看桌面寬度（W ≥ 1000）。
 * 卡片形狀用 notifCard（2.5 行的時間欄檢查＝X1 疊放的標頭，未知 App 的標頭也算），再排除：
 *   X2 清單：內文最後一行下面還接著左緣對齊的行（4 行以上的清單、側欄）；
 *   X3 導覽詞：內文任一行整框是導覽詞（首頁、設定、Home、Library…）；
 *   X4 好友清單：內文（含同列右邊的框）有「名字＋狀態」（線上、遊戲中、Online、Away…）；
 *   X5 明細：內文有欄位標籤（「Phone」「收件人」）；
 *   X6 紀錄：標頭那一列有別的框，或內文有只有時間的框、「X · 時間」的列，或內文沒有文字（看板、紀錄、語音信箱、成員清單）；
 *   X7 左緣清單（PM 12-17 裁定）：左緣的種子上下 4 行內（用種子的行高算）還有左緣對齊的標頭形狀的框 → 聊天、郵件、動態清單，不是卡片。
 *      左緣只認孤立的單張卡片；真實的 macOS、Windows 通知在右側，左緣疊放的通知卡片不偵測（已知限制）。
 * 距離門檻都相對於種子的行高（框高；normalizeGeometry 已經除過 dpiScale），用 max(原本的 px, 倍數 × 行高)：一般字高時和原本一樣，
 * dpiScale 沒有給或字比較大的畫面門檻跟著放大（只會排除更多，不會多遮）。
 * 回傳要遮的 id：內文全部；標頭只有帳號形狀（含 tsaijh5）時才遮。已經在原本通知或 Nh 卡片裡的種子跳過。
 */
function detectNotificationsNu(all: Info[], ctx: PageContext, done: (id: string) => boolean, headersOut?: Set<string>, failed?: Info[], retry?: readonly Info[]): Set<string> {
  const extra = new Set<string>();
  if (!NO_LABEL_RULES.Nu) return extra;
  const W = ctx.frameWidth;
  const H = ctx.frameHeight;
  // 位置：右側 30%（macOS 右上、Windows 右下）或左緣 12%（瀏覽器通知的左下）。上方中間、下方中間的通知不在範圍（已知限制）。只看桌面寬度的畫面（W ≥ 1000）：
  // 手機、平板版型的左緣和右側就是一般內容（golden 的值班表、房務看板）
  if (W < 1000) return extra;
  const zone = (i: Info): boolean => i.r.y >= 0.03 * H && (i.r.x >= 0.7 * W || i.r.x <= 0.12 * W);
  const memo = new Map<Info, boolean>();
  const metaNu = (i: Info): boolean => { let v = memo.get(i); if (v === undefined) { v = isNotifMeta(i) || isMergedHeaderNh(i) || unknownHeaderNu(i); memo.set(i, v); } return v; };
  // 效能（核心 12-17，逐框結果不變）：notifCard、X2 只看 y 視窗內的框。topCands(all, lo, hi) 回傳框頂在 [lo, hi] 的框、照 all 的順序
  // （沒有索引時回傳 all），所以 filter／some／sort（穩定排序）的結果和掃整個 all 相同。範圍放寬到「條件可能成立的框一定在裡面」：
  // maxH 是全頁最大的 |框高|，o.r.y = o.cy − o.r.h/2 ∈ [o.cy − maxH/2, o.cy + maxH/2]。
  const maxH = all.reduce((m, o) => Math.max(m, Math.abs(o.r.h)), 0);
  const near = (y0: number, y1: number): Info[] => topCands(all, y0, y1);
  for (const seed of retry ?? all) { // v8.2.1 Ni 後處理（retry）：同 Nh
    if (done(seed.box.id) || extra.has(seed.box.id) || seed.compact.length > 24 || !zone(seed) || !unknownHeaderNu(seed)) continue;
    const lh = seed.r.h; // 行高
    const tolX = Math.max(14, 0.7 * lh);
    // X7：左緣的種子上下 4 行內還有左緣對齊的標頭形狀的框（「阿明 · 10:32」「Kevin · 09:15」…）→ 清單；
    // 拆開的標頭（「ExampleChat」｜「剛剛」：同列右邊 12 行高內是只有時間的框）也算
    const splitHdr = (o: Info): boolean => rowCands(all, o).some((t) => t !== o && sameRow(o, t) && t.r.x >= o.r.x + o.r.w && t.r.x - (o.r.x + o.r.w) <= 12 * lh && NOTIF_TIME_RE.test(t.compact));
    if (seed.r.x <= 0.12 * W && topCands(all, seed.r.y - 4 * lh, seed.r.y + 4 * lh).some((o) => o !== seed && Math.abs(o.r.x - seed.r.x) <= tolX && Math.abs(o.r.y - seed.r.y) <= 4 * lh && o.compact.length <= 24 && (metaNu(o) || splitHdr(o)))) continue;
    // notifCard 會看的框：標頭（和種子同列）、時間欄（|Δcy| < 2.5·種子框高）、往下最多 4 行內文（每行往下最多 step）
    const step = Math.max(1.6 * maxH, 14) + 2 * maxH + 4;
    const card = notifCard(near(seed.cy - 3.5 * maxH - 4, seed.cy + 2.5 * maxH + 4 * step + 4), seed, metaNu, 2.5);
    if (!card) { failed?.push(seed); continue; }
    if (retry && !card.ni) continue;
    const { header } = card;
    if (header.length !== 1) continue; // X6：標頭那一列只有種子自己（看板、表格列不是通知標頭）
    // 疊放的通知卡片：內文到下一個標頭形狀的框（下一張卡片的「App · 時間」）為止
    const next = card.body.filter((o) => metaNu(o)).sort((p, q) => p.r.y - q.r.y)[0];
    const body = next ? card.body.filter((o) => o.r.y < next.r.y - Math.max(2, 0.1 * lh)) : card.body;
    if (body.length === 0) continue;
    const x0 = Math.min(...header.map((o) => o.r.x));
    const bottom = Math.max(...[...header, ...body].map((o) => o.r.y + o.r.h));
    // X2：下一行不是下一張卡片的標頭，而且還接著左緣對齊的行
    if (!next && near(bottom - Math.max(2, 0.1 * lh) - 1, bottom + Math.max(1.6 * maxH, 14) + 1).some((o) => !header.includes(o) && !body.includes(o) && Math.abs(o.r.x - x0) <= tolX && o.r.y >= bottom - Math.max(2, 0.1 * lh) && o.r.y - bottom <= Math.max(1.6 * o.r.h, 14))) continue;
    if (body.some((o) => navWordNu(o.box.text))) continue; // X3
    if (body.some((o) => o.formLabel || o.piiLabel !== undefined)) continue; // X5：內文有欄位標籤（「Phone」「收件人」）是表單或明細，不是通知
    // X6 紀錄：內文沒有只有時間的框、沒有「X · 時間」的列（紀錄、語音信箱、成員清單），而且至少一行是文字
    const timeRow = (o: Info): boolean => {
      const tl = timeTailNh(o);
      if (!tl) return false;
      const s = o.box.text.normalize('NFKC').trim();
      return tl.head.length === 0 || /[·•|｜]/.test(s.slice(0, s.length - tl.time.length)); // 「管理員 · 12/04 22:14」「mobile · 2:43」
    };
    if (body.some(timeRow)) continue;
    if (!body.some((o) => /[\u4e00-\u9fff].*[\u4e00-\u9fff]|[A-Za-z]{3}/.test(o.box.text))) continue;
    // X4：內文那幾列（同列、卡片寬度內）有狀態詞
    if (body.some((b) => rowCands(all, b).some((o) => sameRow(b, o) && o.r.x >= x0 - Math.max(4, 0.2 * lh) && o.r.x <= x0 + Math.max(560, 28 * lh) && NU_STATUS_RE.test(o.box.text.normalize('NFKC').trim())))) continue;
    for (const m of header) if (!metaNu(m) || hasAccountToken(m) || looseAccountNu(m)) extra.add(m.box.id);
    for (const m of body) extra.add(m.box.id);
    if (headersOut) for (const m of header) headersOut.add(m.box.id);
  }
  return extra;
}

// ---------------- 個資填寫頁 ----------------
function detectPiiForm(all: Info[]): boolean {
  const fields = new Set<PiiField>();
  for (const i of all) {
    const f = (i.v33Label || i.kLabel || i.label7 || i.lxOnly ? undefined : i.piiLabel) ?? (i.inline6 || i.inline7 ? undefined : i.inlinePii);
    if (f && f !== 'password') fields.add(f);
  }
  const hasCue = all.some((i) => i.compact.length <= 24 && findTerm(i.box.text, FORM_CUES) !== undefined);
  const placeholders = all.filter((i) => i.placeholder).length;
  const requiredMarks = all.filter((i) => i.formLabel && /^\s*\*|\*\s*$/.test(i.lower)).length;
  // 只有展示（例如會員資料頁）不算填寫頁：需要有輸入線索（按鈕、提示文字、必填星號）
  return fields.size >= 2 && (hasCue || placeholders >= 1 || requiredMarks >= 1);
}

/**
 * v1 A2（PM 12-18）：編輯型表單。≥ 2 種個資欄位標籤（通知、訂閱設定的列不算）＋短的「取消／儲存／編輯」按鈕；
 * 有欄字母表頭（同一列 ≥ 4 個單一大寫字母）或「fx」的試算表不算。
 */
function detectPiiFormA2(all: Info[]): boolean {
  const fields = new Set<PiiField>();
  for (const i of all) {
    if (findTerm(i.box.text, FA_SETTING_TERMS) !== undefined) continue;
    const f = (i.v33Label || i.kLabel || i.label7 || i.lxOnly ? undefined : i.piiLabel) ?? (i.inline6 || i.inline7 ? undefined : i.inlinePii);
    if (f && f !== 'password') fields.add(f);
  }
  if (fields.size < 2 || !all.some((i) => i.compact.length <= 12 && findTerm(i.box.text, FORM_EDIT_CUES) !== undefined)) return false;
  // PM 12-18：A2 收緊（變體 2）。同頁要有「取消」和「儲存」一對，而且沒有搜尋框（後台列表、金融儀表板常只有儲存或有搜尋）。
  const editKey = (re: RegExp) => all.some((i) => i.compact.length <= 12 && re.test(i.compact));
  if (!(editKey(/^(?:取消|cancel)$/) && editKey(/^(?:儲存|儲存變更|save|savechanges|更新資料)$/))) return false;
  if (all.some((i) => /搜尋|search/i.test(i.compact) && i.compact.length <= 30)) return false;
  if (all.some((i) => /^(?:fx|ƒx|f\(x\))$/i.test(i.box.text.normalize('NFKC').trim()))) return false;
  const letters = all.filter((i) => /^[A-Z]$/.test(i.box.text.normalize('NFKC').trim()));
  return !letters.some((a) => letters.filter((b) => Math.abs(b.cy - a.cy) <= 0.5 * a.r.h).length >= 4);
}

/** v1 Fa：值的位置上其實是說明、提示或 placeholder（「選填」「yyyy/mm/dd」「我們不會公開此資訊」「有新訊息時寄信給我。」）。 */
function faHint(text: string): boolean {
  const t = text.normalize('NFKC').trim();
  if (/^(?:[(（]?(?:選填|非必填|optional)[)）]?|請|please|-{2,}|—+|yyyy|yy\/mm|mm\/yy|mm\/dd|dd\/mm|例[:：如]|e\.g\.|※|\*)/i.test(t)) return true;
  if (/^(?:選擇|select|choose|pick).{0,12}(?:…|\.\.\.)$/i.test(t) || /^(?:最多|至多|上限|max(?:imum)?|up to)\s*\d+\s*(?:個)?(?:字|characters?|chars?|words?)/i.test(t)) return true;
  if (/^(?:我們|將|若|如果|當|有新|收到|寄送給|接收|此|本欄|僅|只有|提醒|注意|we |you |get |receive |when |if |this |only |note|tip|on the |found on|see |estimate|send me|subject to)/i.test(t)) return true;
  return t.replace(/\s/g, '').length >= 12 && /[。！？!?]$/.test(t);
}

/**
 * v1 Fa：值那一列是選項組（radio、chips）：值和同列相鄰的框都是短字（1–12 字、沒有 2 位以上的數字、沒有任何樣式），
 * 框和框之間隔 2–12 個字寬（中間有圓點、空白），至少 2 個；整組串起來也不能是人名或任何樣式。
 * 「王　小明」「Grace　Nguyen」「0912　345　678」、卡號四段都不算（間隔太小、人名、數字）。只決定 Fa 自己遮不遮，不改其他規則的結果。
 */
function faOptionGroup(all: Info[], labs: Info[], v: Info): boolean {
  const fp = v.box.fontPx || v.r.h / 1.2;
  const row = all.filter((o) => o.compact.length > 0 && Math.abs(o.cy - v.cy) <= 0.4 * Math.max(o.r.h, v.r.h)).sort((p, q) => p.r.x - q.r.x);
  const k = row.indexOf(v);
  const opt = (o: Info): boolean => !labs.includes(o) && !o.faLabel && o.compact.length <= 12 && !/\d{2,}/.test(o.compact) && !o.pattern && !o.amount;
  const near = (a: Info, b: Info): boolean => { const g = b.r.x - (a.r.x + a.r.w); return g >= 2 * fp && g <= 12 * fp; };
  if (k < 0 || !opt(v)) return false;
  let lo = k, hi = k;
  while (lo > 0 && opt(row[lo - 1] as Info) && near(row[lo - 1] as Info, row[lo] as Info)) lo--;
  while (hi < row.length - 1 && opt(row[hi + 1] as Info) && near(row[hi] as Info, row[hi + 1] as Info)) hi++;
  if (hi - lo < 1) return false;
  const ps = row.slice(lo, hi + 1).map((o) => o.box.text.normalize('NFKC').trim());
  const spaced = ps.join(' '), glued = ps.join('');
  return !(looksLikeName(glued) || looksLikeName(spaced) || latinFullName(spaced) || surnameNameShape(glued) || detectPatternWide(spaced) || detectPatternWide(glued));
}

/** v1 Fa：值的位置上是另一組「鍵 值」的鍵：同列右邊 28 個字寬內緊接金額或數字（「小計 $1,160」「保費 NT$ 3,000」）。 */
function faKeyOfPair(all: Info[], v: Info): boolean {
  if (v.numeric || v.amount) return false;
  const fp = v.box.fontPx || v.r.h / 1.2;
  const r = rightOf(all, v, 28 * fp)[0];
  const d = below(all, v, 1.6 * v.r.h + 6)[0];
  return [r, d].some((o) => o !== undefined && (o.amount !== undefined || o.numeric));
}
/** v1 Fa：區塊標題或按鈕（動詞開頭）。 */
const FA_SECTION_RE = /^(?:edit|update|add|change|upload|remove|delete|manage|編輯|新增|修改|更新|變更|上傳|刪除|移除|更換|管理)(?![a-z])/i;
/** v1 Fa：值是金額時，標籤要是金額類。 */
const FA_MONEY_LABEL_RE = /金額|額度|保額|薪|待遇|費|價|amount|insured|salary|budget|premium|price|fee|cost/i;
/** v1 Fa：新標籤要和頁面上另一個標籤左緣或右緣對齊（表單的標籤欄）；選單、頁首的字不會。 */
function faAligned(labs: Info[], i: Info): boolean {
  const tol = 0.6 * (i.box.fontPx || i.r.h / 1.2);
  return labs.some((o) => o !== i && (Math.abs(o.r.x - i.r.x) <= tol || Math.abs(o.r.x + o.r.w - (i.r.x + i.r.w)) <= tol));
}

/** v1 Fa：標籤其實是選單、分頁列的一項（「首頁　方案　常見問題　登入」）：同列連續 ≥ 3 個短框、間隔 2–12 個字寬，標籤左邊還有框，裡面沒有任何個資或表單標籤。 */
function faMenuRow(all: Info[], labs: Info[], i: Info): boolean {
  const fp = i.box.fontPx || i.r.h / 1.2;
  const row = all.filter((o) => o.compact.length > 0 && Math.abs(o.cy - i.cy) <= 0.4 * Math.max(o.r.h, i.r.h)).sort((p, q) => p.r.x - q.r.x);
  const k = row.indexOf(i);
  const short = (o: Info): boolean => o.compact.length <= 12 && !o.pattern;
  const near = (a: Info, b: Info): boolean => { const g = b.r.x - (a.r.x + a.r.w); return g >= 2 * fp && g <= 12 * fp; };
  let lo = k, hi = k;
  while (lo > 0 && short(row[lo - 1] as Info) && near(row[lo - 1] as Info, row[lo] as Info)) lo--;
  while (hi < row.length - 1 && short(row[hi + 1] as Info) && near(row[hi] as Info, row[hi + 1] as Info)) hi++;
  const run = row.slice(lo, hi + 1);
  // 標籤是這一列最左邊那格時是「標籤＋值」，交給 faOptionGroup 判斷（「關於我　王　小明」不是選單）
  return run.length >= 3 && run[0] !== i && !run.some((o) => o !== i && labs.includes(o) && !o.faLabel);
}

// ---------------- 表頭列 ----------------
type HeaderRow = { y: number; bottom: number; cells: Info[] };

/** 同一列 3 個以上短文字（非數字）方框，且下方有對齊的數字 → 表頭列。 */
function detectHeaderRows(all: Info[], medianFont: number): HeaderRow[] {
  const cand = all.filter((i) => !isCell(i) && i.compact.length > 0 && i.compact.length <= 20 && i.box.fontPx <= 1.3 * medianFont && !i.amount);
  const rows: HeaderRow[] = [];
  const used = new Set<Info>();
  for (const c of cand.slice().sort((p, q) => p.cy - q.cy)) {
    if (used.has(c)) continue;
    const row = cand.filter((o) => !used.has(o) && Math.abs(o.cy - c.cy) <= 0.4 * Math.max(o.r.h, c.r.h)).sort((p, q) => p.r.x - q.r.x);
    if (row.length < 3) continue;
    const bottom = Math.max(...row.map((o) => o.r.y + o.r.h));
    // 下方 3 行內要有落在某個表頭欄下的數字
    const hasNumbersBelow = all.some((o) => isCell(o) && o.r.y > bottom && o.r.y - bottom < 4 * c.r.h && row.some((h) => xOverlap(h.r, o.r) > 0 || Math.abs(h.r.x - o.r.x) < 40));
    if (!hasNumbersBelow) continue;
    row.forEach((o) => used.add(o));
    rows.push({ y: Math.min(...row.map((o) => o.r.y)), bottom, cells: row });
  }
  return rows.sort((p, q) => p.y - q.y);
}

/** 金額所屬欄的表頭（最近的上方表頭列中，水平位置對應的那一格）。 */
function headerCellFor(rows: HeaderRow[], a: Info): Info | undefined {
  const above = rows.filter((r) => r.bottom <= a.r.y + 2 && a.r.y - r.bottom <= 1000);
  // 由近到遠：資料列也可能長得像表頭（日期、描述、備註），取第一個「該欄有語意」的表頭列
  for (let k = above.length - 1; k >= 0; k--) {
    const row = above[k] as HeaderRow;
    let best: Info | undefined;
    let bestScore = -Infinity;
    for (const h of row.cells) {
      const ov = xOverlap(h.r, a.r);
      const score = ov > 0 ? 1000 + ov : -Math.min(Math.abs(h.r.x - a.r.x), Math.abs(h.r.x + h.r.w - (a.r.x + a.r.w)), Math.abs(h.cx - a.cx));
      if (score > bestScore) {
        bestScore = score;
        best = h;
      }
    }
    if (best && bestScore > -120 && baseLabelSemantic(best.box.text) !== undefined) return best;
  }
  return undefined;
}

// ---------------- 金額語意 ----------------
type AmountVerdict = { sem: AmountSemantic; reason: string; confidence: number };

function baseLabelSemantic(text: string): 'balance' | 'other_amount' | 'quantity' | undefined {
  if (findTerm(text, QUANTITY_LABELS)) return 'quantity';
  if (findTerm(text, AVAILABLE_CREDIT_LABELS)) return 'balance'; // ADR-006
  if (findTerm(text, STRONG_OTHER_AMOUNT_LABELS)) return 'other_amount';
  if (findTerm(text, BALANCE_LABELS) || (NO_LABEL_RULES.Lx && findTerm(text, V81_BALANCE_LABELS))) return 'balance';
  if (findTerm(text, OTHER_AMOUNT_LABELS)) return 'other_amount';
  return undefined;
}

/** ADR-006：餘額判定的標籤若屬「可用額度」類，reason 改為 AVAILABLE_CREDIT */
function balanceReason(labelText: string, fallback: string): string {
  return findTerm(labelText, AVAILABLE_CREDIT_LABELS) ? REASON_CODES.AVAILABLE_CREDIT : fallback;
}

/** 第六輪 T：帶點的稅則號形狀（8471.30、8471.30.00、8471.30.00.00-1）。前兩碼是 01–97 章；10 碼且 09 開頭的不算（可能是點分的手機）。 */
function hsCodeValue(raw: string): boolean {
  const v = raw.normalize('NFKC').trim().replace(/^(?:hs|hs\s?code|稅則(?:號別|號列)?|ccc)\s*[:：#]?\s*/i, '');
  if (!/^\d{4}\.\d{2}(?:\.\d{2}){0,2}(?:-\d)?$/.test(v)) return false;
  const digits = v.replace(/\D/g, '');
  const ch = Number(digits.slice(0, 2));
  if (ch < 1 || ch > 97) return false;
  if (digits.length === 10 && digits.startsWith('09')) return false;
  return detectPattern(v)?.kind !== 'phone';
}

/** 第六輪 T：同框、左邊緊鄰，或同一欄往上第一個非稅則號方框（欄頭）是 HS／稅則號標籤。 */
function hsLabelled(all: Info[], i: Info, headerRows: HeaderRow[]): boolean {
  const isHs = (o: Info) => o.compact.length <= 16 && findTerm(o.box.text, HS_CODE_LABELS) !== undefined;
  if (/^(?:hs|hs\s?code|稅則(?:號別|號列)?|ccc)\s*[:：#]?\s*\d/i.test(i.box.text.normalize('NFKC').trim())) return true;
  const left = leftOf(all, i, Math.max(10 * i.box.fontPx, 160))[0];
  if (left && isHs(left)) return true;
  const hc = headerCellFor(headerRows, i);
  if (hc) return isHs(hc);
  let prev = i;
  for (const c of colAboveOf(all, i, 40)) {
    if (prev.r.y - (c.r.y + c.r.h) > 4 * Math.max(i.r.h, c.r.h)) return false;
    prev = c;
    if (hsCodeValue(c.box.text)) continue;
    return isHs(c);
  }
  return false;
}

function isCell(i: Info): boolean {
  return i.numeric || i.pattern !== undefined || /^[\d\s\/:.\-+%]+$/.test(i.lower);
}

/** v8.1 Nf：人名情境的標籤（人名欄位的標籤由 piiLabel === 'name' 涵蓋，這裡補「負責人、By、From」這類）。 */
const NAME_CONTEXT_LABELS = ['負責人', '承辦人', '經辦人', '聯絡窗口', '窗口', '業務', '主治', '醫師', '老師', '導師', '發言人', '作者', '署名', 'by', 'from', 'to', 'author', 'contact', 'owner', 'assignee', 'reporter', 'sender', 'recipient', 'attn'];
const NAME_GREETING_AFTER_RE = /^(?:您好|你好|妳好|敬上|敬啟|謹上|謹啟|拜上|先生|小姐|女士|同學|老師|醫師|經理|主任|收|啟)/;
const NAME_GREETING_BEFORE_RE = /(?:親愛的|敬愛的|致|嗨|哈囉|dear|hi|hello|to)\s*[:：,，]?$/i;
/** v8.1 Pd：商品卡上的折扣徽章（-35%、−35 %、7 折、75折、33% off）。 */
const DISCOUNT_BADGE_RE = /^(?:[-−]\s?\d{1,2}\s?%|\d{1,2}(?:\.\d)?\s?折|\d{1,2}\s?%\s?off)$/i;
/** v8.1 Pd：框裡含折扣徽章（前面是框頭、空白或括號；後面不接數字：line 片段的無空白串法「-35%NT$448」也算）。 */
const DISCOUNT_INLINE_RE = /(?:^|[\s(（])(?:[-−]\s?\d{1,2}\s?%|\d{1,2}(?:\.\d)?\s?折|\d{1,2}\s?%\s?off)(?![\d.,])/i;
function classifyAmount(all: Info[], a: Info, financePage: boolean, medianFont: number, headerRows: HeaderRow[], commercePage: boolean, assetPage: boolean): AmountVerdict {
  // 資產總覽頁：「金額」「保險」這類弱標籤代表的是持有部位
  const labelSemantic = (text: string): ReturnType<typeof baseLabelSemantic> => {
    const s = baseLabelSemantic(text);
    // OCR 讀錯的餘額標籤（例如 Balanee、可用餘絡）：精確比對都沒命中時，模糊比對餘額詞彙
    if (s === undefined && text.length <= 40 && fuzzyFindTerm(text, BALANCE_LABELS)) return 'balance';
    if (assetPage && s === 'other_amount' && WEAK_OTHER_LABELS.includes(compact(text).replace(/twd|ntd|usd|nt\$|元/g, ''))) return 'balance';
    return s;
  };
  // 1) 同框標籤
  if (a.amount && a.amount.residue) {
    if (findTerm(a.amount.residue, PROMO_CUES) && !findTerm(a.amount.residue, ['餘額', 'balance', '可用', 'available'])) {
      return { sem: 'other_amount', reason: KEEP_REASONS.OTHER_AMOUNT_PRICE_CONTEXT, confidence: 0.7 };
    }
    const s = labelSemantic(a.amount.residue);
    if (s === 'balance') return { sem: 'balance', reason: balanceReason(a.amount.residue, REASON_CODES.BALANCE_LABEL_INLINE), confidence: 0.95 };
    if (s === 'other_amount') return { sem: 'other_amount', reason: KEEP_REASONS.OTHER_AMOUNT_LABEL_INLINE, confidence: 0.9 };
    if (s === 'quantity') return { sem: 'other_amount', reason: KEEP_REASONS.QUANTITY_NOT_AMOUNT, confidence: 0.85 };
    if (findTerm(a.amount.residue, PRICE_CONTEXT_CUES)) return { sem: 'other_amount', reason: KEEP_REASONS.OTHER_AMOUNT_PRICE_CONTEXT, confidence: 0.8 };
    // 句子中的金額（聊天、通知以外的自由文字）：沒有餘額類詞彙就視為一般金額
    if (a.amount.residue.replace(/[^\p{L}]/gu, '').length >= 4) return { sem: 'other_amount', reason: KEEP_REASONS.OTHER_AMOUNT_FREE_TEXT, confidence: 0.6 };
  }

  const h = a.r.h;
  const columnMates = all.filter((o) => o !== a && o.amount && xOverlap(o.r, a.r) > 0 && Math.abs(o.cy - a.cy) <= 4.5 * h);
  const inColumn = columnMates.length > 0;

  const byLabel = (): AmountVerdict | undefined => {
    // 左側同列最近的非數字方框（只看最近一個，避免抓到表格中遠處的描述）
    // 列中沒有日期（不是交易明細）時，允許較寬的「標籤 …… 金額」間距
    const rowHasDate = all.some((o) => o !== a && sameRow(a, o) && /\d{1,4}[\/.-]\d{1,2}([\/.-]\d{1,4})?|\d{1,2}:\d{2}|\d+月\d+日/.test(o.lower));
    const left = leftOf(all, a, rowHasDate ? Math.max(14 * a.box.fontPx, 260) : 600).filter((o) => !isCell(o))[0];
    if (left) {
      const s = labelSemantic(left.box.text);
      if (s === 'balance') return { sem: 'balance', reason: balanceReason(left.box.text, REASON_CODES.BALANCE_LABEL_ADJ), confidence: 0.9 };
      if (s === 'other_amount') return { sem: 'other_amount', reason: KEEP_REASONS.OTHER_AMOUNT_LABEL_ADJ, confidence: 0.9 };
      if (s === 'quantity') return { sem: 'other_amount', reason: KEEP_REASONS.QUANTITY_NOT_AMOUNT, confidence: 0.85 };
    }
    // 正上方最近的非數字方框（標籤在上、值在下）
    const up = above(all, a, 2.5 * h + 12).filter((o) => !isCell(o))[0];
    if (up) {
      const s = labelSemantic(up.box.text);
      if (s === 'balance') return { sem: 'balance', reason: balanceReason(up.box.text, REASON_CODES.BALANCE_LABEL_ADJ), confidence: 0.88 };
      if (s === 'other_amount') return { sem: 'other_amount', reason: KEEP_REASONS.OTHER_AMOUNT_LABEL_ADJ, confidence: 0.88 };
      if (s === 'quantity') return { sem: 'other_amount', reason: KEEP_REASONS.QUANTITY_NOT_AMOUNT, confidence: 0.85 };
    }
    // 右側緊鄰的單位／標註（例如「元／股」「/月」）
    const right = rightOf(all, a, 3 * a.box.fontPx)[0];
    if (right && findTerm(right.box.text, PRICE_CONTEXT_CUES) && right.compact.length <= 6) {
      return { sem: 'other_amount', reason: KEEP_REASONS.OTHER_AMOUNT_PRICE_CONTEXT, confidence: 0.8 };
    }
    return undefined;
  };

  const byColumn = (): AmountVerdict | undefined => {
    const ups = all
      .filter((o) => o !== a && o.r.y + o.r.h <= a.r.y + 4 && a.r.y - o.r.y <= 900 && xOverlap(o.r, a.r) > 0.3 * Math.min(o.r.w, a.r.w))
      .sort((p, q) => q.r.y - p.r.y);
    let lastTop = a.r.y;
    for (const o of ups) {
      // 欄位要連續：與上一個走訪到的方框距離太大就停止（避免掃到導覽列）
      if (lastTop - (o.r.y + o.r.h) > 3.5 * h + 8) return undefined;
      lastTop = Math.min(lastTop, o.r.y);
      if (isCell(o)) continue;
      const s = labelSemantic(o.box.text);
      if (s === 'balance') return { sem: 'balance', reason: balanceReason(o.box.text, REASON_CODES.BALANCE_COLUMN_HEADER), confidence: 0.88 };
      if (s === 'other_amount') return { sem: 'other_amount', reason: KEEP_REASONS.OTHER_AMOUNT_COLUMN_HEADER, confidence: 0.88 };
      if (s === 'quantity') return { sem: 'other_amount', reason: KEEP_REASONS.QUANTITY_NOT_AMOUNT, confidence: 0.85 };
      return undefined; // 第一個非數字方框就是欄標題；不屬於任何詞彙 → 交給上下文
    }
    return undefined;
  };

  const byHeaderRow = (): AmountVerdict | undefined => {
    const hc = headerCellFor(headerRows, a);
    if (!hc) return undefined;
    const s = labelSemantic(hc.box.text);
    if (s === 'balance') return { sem: 'balance', reason: balanceReason(hc.box.text, REASON_CODES.BALANCE_COLUMN_HEADER), confidence: 0.88 };
    if (s === 'other_amount') return { sem: 'other_amount', reason: KEEP_REASONS.OTHER_AMOUNT_COLUMN_HEADER, confidence: 0.88 };
    if (s === 'quantity') return { sem: 'other_amount', reason: KEEP_REASONS.QUANTITY_NOT_AMOUNT, confidence: 0.85 };
    return undefined;
  };

  const nearLeft = leftOf(all, a, Math.max(8 * a.box.fontPx, 140)).filter((o) => !isCell(o))[0];
  const keyValue = nearLeft !== undefined && labelSemantic(nearLeft.box.text) !== undefined;
  const first = keyValue ? byLabel() : inColumn ? byHeaderRow() ?? byColumn() ?? byLabel() : byLabel() ?? byHeaderRow() ?? byColumn();
  if (first) return first;
  // 帶正負號、位於有日期／時間的列表中 → 交易金額
  if (/^[-−+]/.test(a.lower.trim()) && inColumn) {
    return { sem: 'other_amount', reason: KEEP_REASONS.OTHER_AMOUNT_SIGNED_LIST, confidence: 0.6 };
  }

  // 1b) 鍵值版面：左側同列緊鄰一個「不是餘額類、也不是帳戶線索」的短標籤，且該列沒有日期（不是交易明細）
  //     → 一般金額（例如薪資單、帳單明細項）。資產總覽頁不適用。
  if (!assetPage) {
    const rowBoxes = all.filter((o) => o !== a && sameRow(a, o));
    const hasDate = rowBoxes.some((o) => /\d{1,4}[\/.-]\d{1,2}([\/.-]\d{1,4})?|\d{1,2}:\d{2}|[a-z]{3} \d{1,2},? \d{4}|\d+月\d+日/i.test(o.lower));
    const left = leftOf(all, a, 600)[0];
    if (!hasDate && left && !isCell(left) && left.compact.length <= 24 && labelSemantic(left.box.text) === undefined &&
        findTerm(left.box.text, ACCOUNT_CONTEXT_CUES) === undefined && left.pattern === undefined) {
      return { sem: 'other_amount', reason: KEEP_REASONS.OTHER_AMOUNT_NONBALANCE_LABEL, confidence: 0.55 };
    }
  }

  // 2) 卡片上下文（帶正負號的列表金額已在上面判為交易金額）：附近（上方 260px、下方 120px、左右 260px）的帳戶線索 vs 價格線索，取最近者
  let bestAcct = Infinity;
  // v8.1 Pd：同一框裡就有折扣徽章（「-35% NT$ 448」：line 片段把徽章和價格串成一框）→ 價格線索的距離是 0
  let bestPrice = NO_LABEL_RULES.Pd && DISCOUNT_INLINE_RE.test(a.box.text.normalize('NFKC')) ? 0 : Infinity;
  for (const o of all) {
    if (o === a) continue;
    const dy = o.cy - a.cy;
    if (dy < -260 || dy > 120) continue;
    if (o.r.x + o.r.w < a.r.x - 260 || o.r.x > a.r.x + a.r.w + 260) continue;
    const d = Math.hypot(o.cx - a.cx, dy);
    // 第六輪 U：日誌裡的登入帳號（tsai.jh）不是銀行帳戶線索
    const acct = findTerm(o.box.text, ACCOUNT_CONTEXT_CUES) !== undefined || (o.pattern?.kind === 'account' && !(NO_LABEL_RULES.U && logUserAccount(o.box.text)));
    // v8.1 Pd：大字主金額（字級 ≥ 1.35 倍中位數）旁的「-22%」是漲跌幅，不當折扣徽章（PM 12-17：z3 動態頁的餘額）
    const price = findTerm(o.box.text, PRICE_CONTEXT_CUES) !== undefined || (NO_LABEL_RULES.Pd && a.box.fontPx < 1.35 * medianFont && DISCOUNT_BADGE_RE.test(o.box.text.normalize('NFKC').trim()));
    if (acct) bestAcct = Math.min(bestAcct, d);
    if (price) bestPrice = Math.min(bestPrice, d);
  }
  if (bestAcct < bestPrice) return { sem: 'balance', reason: REASON_CODES.UNLABELED_ACCOUNT_CARD, confidence: 0.75 };
  if (bestPrice < bestAcct) return { sem: 'other_amount', reason: KEEP_REASONS.OTHER_AMOUNT_PRICE_CONTEXT, confidence: 0.7 };
  // 整頁是購物／報價情境，且附近沒有帳戶線索 → 一般金額
  if (bestAcct === Infinity && commercePage) return { sem: 'other_amount', reason: KEEP_REASONS.OTHER_AMOUNT_PAGE_COMMERCE, confidence: 0.6 };

  // 3) 金融頁上的大字主金額
  if (financePage && a.box.fontPx >= 1.35 * medianFont) {
    return { sem: 'balance', reason: REASON_CODES.UNLABELED_HERO_AMOUNT, confidence: 0.65 };
  }
  // 4) 不明 → 預設遮蔽
  return { sem: 'unknown', reason: REASON_CODES.UNKNOWN_AMOUNT_DEFAULT_MASK, confidence: 0.3 };
}

// ---------------- 主流程 ----------------
function digitFixed(i: Info): string {
  return i.box.text.normalize('NFKC').replace(/[Oo]/g, '0').replace(/[lI|]/g, '1');
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] as number;
}

/** 逐框判定（含保留判定與理由），供評測與除錯；classify 只取其中要遮的。 */
/**
 * 幾何正規化：policy 的距離門檻都以「邏輯 px（1pt）」為單位調校。分析影格中 1pt = ctx.dpiScale px
 * （ADR-004：dpr × s）。這裡把方框、畫面尺寸、已知區域都除以 dpiScale，判斷完只回傳 boxId，不影響遮罩幾何。
 */
function normalizeGeometry(boxes: readonly TextBox[], ctx: PageContext): { boxes: readonly TextBox[]; ctx: PageContext } {
  const k = ctx.dpiScale;
  if (k === undefined || !Number.isFinite(k) || k <= 0 || Math.abs(k - 1) < 1e-6) return { boxes, ctx };
  const sr = (r: Rect): Rect => ({ x: r.x / k, y: r.y / k, w: r.w / k, h: r.h / k });
  const nctx: PageContext = { ...ctx, frameWidth: ctx.frameWidth / k, frameHeight: ctx.frameHeight / k, dpiScale: 1 };
  if (ctx.knownInputFields) nctx.knownInputFields = ctx.knownInputFields.map(sr);
  if (ctx.notificationRegions) nctx.notificationRegions = ctx.notificationRegions.map(sr);
  return { boxes: boxes.map((b) => ({ ...b, rect: sr(b.rect), fontPx: b.fontPx / k })), ctx: nctx };
}

export function explain(rawBoxes: readonly TextBox[], rawCtx: PageContext): { decisions: Decision[]; page: PageAnalysis } {
  // 第八輪：lower()／compact() 的快取只活在這一次呼叫裡（見 text.ts）
  return withNormCache(() => explainPage(rawBoxes, rawCtx));
}

function explainPage(rawBoxes: readonly TextBox[], rawCtx: PageContext): { decisions: Decision[]; page: PageAnalysis } {
  const geo = normalizeGeometry(rawBoxes, rawCtx);
  const ctx = geo.ctx;
  const boxes = NO_LABEL_RULES.Ls ? lsFoldInput(geo.boxes) : geo.boxes;
  const all = boxes.map(buildInfo);
  // v8.1 Lx（PM 2026-12-16）：出勤頁的「異常項目／異常說明」是打卡異常，不是健康資料 → 不當標籤。
  // 出勤頁 = 同頁至少 3 個框有打卡、出勤、上班、下班、遲到（PM 裁定 B：HR 系統的導覽列幾乎都有一項「出勤管理」，只看 1 個框的話健康規則在 HR 系統裡等於不存在）
  if (NO_LABEL_RULES.Lx && all.some((i) => i.piiLabel === 'health_finding') && all.filter((i) => ATTENDANCE_CUE_RE.test(i.box.text)).length >= 3) for (const i of all) if (i.piiLabel === 'health_finding') i.piiLabel = undefined;
  const byId = new Map(all.map((i) => [i.box.id, i]));
  const decided = new Map<string, RawDecision>();
  const mask = (i: Info, category: Category, reason: string, confidence: number, amount?: AmountSemantic, span?: TextSpan): void => {
    if (decided.get(i.box.id)?.action === 'mask') return; // 先到先贏（優先序由呼叫順序決定）
    const d: RawDecision = { boxId: i.box.id, action: 'mask', category, reason, confidence };
    if (amount) d.amount = amount;
    if (span) d.span = span;
    decided.set(i.box.id, d);
  };
  const keep = (i: Info, reason: string, confidence: number, amount?: AmountSemantic): void => {
    if (decided.has(i.box.id)) return;
    const d: RawDecision = { boxId: i.box.id, action: 'keep', reason, confidence };
    if (amount) d.amount = amount;
    decided.set(i.box.id, d);
  };

  const medianFontEarly = median(all.map((i) => i.box.fontPx));
  const headerRowsEarly = detectHeaderRows(all, medianFontEarly);

  // 1) 通知
  const niFailed: Info[] = [], niFailedNh: Info[] = [], niFailedNu: Info[] = []; // v8.2.1 Ni：第一次卡片不成立的種子
  const notif = detectNotifications(all, ctx, niFailed);
  for (const [id, role] of notif) {
    const i = byId.get(id) as Info;
    if (role === 'text') mask(i, 'notification_text', ctx.notificationRegions?.some((r) => inside(i.r, r)) ? REASON_CODES.NOTIF_REGION_TEXT : REASON_CODES.NOTIF_TEXT, 0.9);
    else keep(i, KEEP_REASONS.NOTIF_META, 0.8);
  }

  // 1b) 第八輪 Ur（PM 2026-12-16）：網址列的敏感片段（?email=…、/user/12345678、&token=…）只遮那一段（span）。
  //     只會「加遮」：沒有敏感片段的網址不在這裡判，照後面原本的規則走；span 不合法就遮整框。
  const urSpanIds = new Set<string>();
  if (NO_LABEL_RULES.Ur) {
    for (const i of all) {
      if (decided.has(i.box.id)) continue;
      const u = urlSensitive(i.box.text);
      if (!u) continue;
      urSpanIds.add(i.box.id);
      // 範圍是在原文上算的（不經過 NFKC），所以不必像 inlineValueSpan 那樣要求 NFKC 不改變長度（截斷的「…」會變成 3 個字元）
      const span = !u.whole && u.start >= 0 && u.end <= i.box.text.length && u.start < u.end ? { start: u.start, end: u.end } : undefined;
      if (u.reason) mask(i, PII_FIELD_CATEGORY[u.field], u.reason, 0.9, undefined, span);
      else mask(i, PII_FIELD_CATEGORY[u.field], PII_FIELD_REASON[u.field], 0.85, undefined, span);
    }
  }

  // 2) 個資樣式
  for (const i of all) {
    const p = i.pattern;
    if (!p) continue;
    // 範例提示（例：0912-345-678、e.g. you@example.com）不是使用者資料。
    // ADR-014 補充 B（R0a）：「整框不遮」的捷徑只在明確的範例提示下生效；框裡有符合格式的值、又沒有範例提示時照樣遮
    if (i.placeholder && isExamplePlaceholder(i.box.text)) {
      keep(i, KEEP_REASONS.NO_RULE, 0.5);
      continue;
    }
    // v8.1 Tl：畫面左上角（x ≤ 4% 寬、框底 ≤ 6% 高）剛好 3 個圓點：macOS 視窗按鈕（紅黃綠），不是密碼遮罩。旁邊有密碼標籤時照遮
    if (NO_LABEL_RULES.Tl && p.reason === 'PASSWORD_DOTS' && /^[•●⚫]{3}$/.test(i.box.text.normalize('NFKC').replace(/\s/g, '')) && i.r.x <= 0.04 * ctx.frameWidth && i.r.y + i.r.h <= 0.06 * ctx.frameHeight && !rightOf(all, i, 6 * i.r.h).some((o) => o.piiLabel === 'password')) {
      keep(i, KEEP_REASONS.NO_RULE, 0.5);
      continue;
    }
    // 0800／080x 免付費客服專線是公司電話（標註指引明列不算）；只比對 080x 開頭的完整號碼，不會吃到 09 手機
    if ((p.kind === 'phone' || p.kind === 'account') && /(?<!\d)080\d[\s-]?\d{3}[\s-]?\d{3}(?!\d)/.test(digitFixed(i)) && !/(?<!\d)(?:\+?886|0)9\d{2}/.test(digitFixed(i).replace(/[\s-]/g, ''))) {
      keep(i, KEEP_REASONS.TOLL_FREE_NUMBER, 0.7);
      continue;
    }
    // fail-closed（PM 2026-12-14，捲動外露）：「訂單編號／Invoice／代號」這類非敏感編號標籤，**不得**推翻任何格式型比對
    // （手機、市話、身分證、卡號、email、帳號樣式）。這類 keep 只能讓原本會被當成一般金額或未知數字的值不遮。
    // 代價：長的訂單、發票、追蹤號碼若長得像帳號會被遮（誤遮）；漏遮的代價更高。
    // 第六輪 T（PM 2026-12-15 有條件核准，§M）：HS 稅則號。上面的 fail-closed 原則的唯一例外，條件全部要成立：
    // 樣式只命中「帳號」、值是帶點的稅則號形狀（8471.30.00.00-1）、而且同框、左邊或欄頭的標籤明說是 HS／稅則號。
    if (NO_LABEL_RULES.T && p.kind === 'account' && hsCodeValue(i.box.text) && hsLabelled(all, i, headerRowsEarly)) {
      keep(i, KEEP_REASONS.HS_CODE_LABEL, 0.6);
      continue;
    }
    // 第八輪 Uo（PM 2026-12-16）：網址的帳號樣式只來自訂單、商品這類一次性物件的編號（指引 v3.5 第 4 條：text）。
    // 只放過「帳號」樣式；電話、證號、卡號、email 照遮。keep 的理由用 NO_RULE：NON_SENSITIVE_NUMBER_LABEL 在訓練資料裡沒有，
    // 執行期會變成 <unk> 而被逐框 fail-closed 遮掉。後面的規則仍可以改遮這一框。
    if (NO_LABEL_RULES.Uo && p.kind === 'account' && urlOneTimeOnly(i.box.text)) {
      keep(i, KEEP_REASONS.NO_RULE, 0.55);
      continue;
    }
    const freeText = i.compact.length > 30;
    mask(i, PATTERN_CATEGORY[p.kind], freeText ? REASON_CODES.FREE_TEXT_PII : p.reason, p.reason.endsWith('FORMAT') || p.reason === 'ACCOUNT_LONG_DIGITS' ? 0.7 : 0.97);
  }

  // v8.1 Nf：人名情境（PM 2026-12-16）。標籤相鄰、人名欄、招呼與署名、對話的發言者位置
  const nameContext = (i: Info): boolean => {
    const h = i.r.h;
    const isNameLabel = (o: Info | undefined): boolean => !!o && (o.piiLabel === 'name' || findTerm(o.box.text, NAME_CONTEXT_LABELS) !== undefined);
    if (isNameLabel(leftOf(all, i, Math.max(16 * h, 200)).filter((o) => !isCell(o))[0])) return true;
    if (isNameLabel(above(all, i, 2.5 * h + 12).filter((o) => !isCell(o))[0])) return true;
    const hc = headerCellFor(headerRowsEarly, i) ?? headerRowsEarly.filter((r) => r.bottom <= i.r.y + 2).flatMap((r) => r.cells).filter((c) => xOverlap(c.r, i.r) > 0).pop();
    if (hc && isNameLabel(hc)) return true;
    const right = rightOf(all, i, 3 * i.box.fontPx)[0];
    if (right && NAME_GREETING_AFTER_RE.test(right.box.text.normalize('NFKC').trim())) return true;
    const left = leftOf(all, i, 3 * i.box.fontPx)[0];
    if (left && NAME_GREETING_BEFORE_RE.test(left.box.text.normalize('NFKC').trim())) return true;
    // 對話的發言者：正下方（左對齊）是一段較長的訊息，字級不比訊息大；或同列有時間
    const msg = below(all, i, 1.2 * h).filter((o) => Math.abs(o.r.x - i.r.x) <= 2 * h)[0];
    if (msg && msg.compact.length >= 8 && i.box.fontPx <= 1.05 * msg.box.fontPx) return true;
    if (rowCands(all, i).some((o) => o !== i && sameRow(i, o) && Math.abs(o.r.x - (i.r.x + i.r.w)) <= 12 * h && /^(?:(?:上午|下午|am|pm)?\s?\d{1,2}:\d{2}(?:\s?(?:am|pm))?|昨天|剛剛|yesterday|just now)$/i.test(o.box.text.normalize('NFKC').trim()))) return true;
    // v8.1 Nc：名單（好友列表、群組成員、側邊聯絡人：同一欄左緣對齊；會議參與者：同一列、字級相同）裡還有一個清楚的人名。
    // 「清楚」＝ looksLikeName 而且不是 4 字單姓樣式，所以一排遊戲名（古城謎案、林中小屋）不會互相當成名單
    if (NO_LABEL_RULES.Nc) {
      const clear = (o: Info): boolean => o !== i && !o.amount && !o.placeholder && looksLikeName(o.box.text) && !fourCharSingleSurname(o.box.text);
      // 12-16 golden：只有一個清楚人名時，聯絡人裡的公司名（藍鯨顧問）、選項清單（簡訊備援）也會被當名單 → 要 ≥ 2 個清楚的人名
      if (topCands(all, i.r.y - 12 * h, i.r.y + 12 * h).filter((o) => Math.abs(o.r.x - i.r.x) <= Math.max(4, 0.5 * h) && Math.abs(o.r.y - i.r.y) <= 12 * h && clear(o)).length >= 2) return true;
      if (rowCands(all, i).filter((o) => sameRow(i, o) && Math.abs(o.box.fontPx - i.box.fontPx) <= 0.15 * i.box.fontPx && clear(o)).length >= 2) return true;
    }
    return false;
  };
  // v8.1 Nw：常用詞要「完全沒有人名線索」才不當人名。除了 nameContext，再加上較寬的寄件者版型（核心審查 12-17 00:1x：
  // 聊天清單、通知卡片的寄件者字級常比訊息大，nameContext 的發言者條件認不到）：正下方左對齊有一段訊息（≥ 8 字），或同一列有時間
  const nwNameCue = (i: Info): boolean => {
    if (nameContext(i)) return true;
    const h = i.r.h;
    if (below(all, i, 1.8 * h).some((o) => Math.abs(o.r.x - i.r.x) <= 2 * h && o.compact.length >= 8)) return true;
    return rowCands(all, i).some((o) => o !== i && sameRow(i, o) && /^(?:(?:上午|下午|am|pm)?\s?\d{1,2}:\d{2}(?:\s?(?:am|pm))?|昨天|前天|剛剛|刚刚|\d+\s?(?:分鐘|分钟|小時|小时)前|yesterday|just now|now)$/i.test(o.box.text.normalize('NFKC').trim()));
  };

  // v8.1 Nf／Nw（PM 12-17 裁定，golden 敏感 mask→keep 7 框）：欄位的值（同列左邊或正上方是欄位標籤：服務單位、國籍、品名）照 v8e 當人名判。
  // 標籤：表單標籤、個資標籤，或 2–6 字、沒有數字、不像人名、字級不比值大的短字
  const fieldValueCue = (i: Info): boolean => {
    const h = i.r.h;
    const tail = rightOf(all, i, 12 * h).length === 0; // 框本身右邊沒有東西（「顏色｜銀色」這列的「顏色」是標籤，不是值）
    // generic：一般短字當標籤（沒有冒號、不在標籤詞表）。在上方時要緊貼（間距 ≤ 1 個框高）：等距排列的清單（「小林製藥／山田電器／田中商店」）是同一欄的項目，不是標籤和值
    const lab = (o: Info | undefined, generic = true): boolean => !!o && !o.amount && o.pattern === undefined &&
      (o.formLabel || o.piiLabel !== undefined || (generic && tail && o.compact.length >= 2 && o.compact.length <= 6 && !/\d/.test(o.box.text) && !looksLikeName(o.box.text) && o.box.fontPx <= 1.05 * i.box.fontPx));
    if (lab(leftOf(all, i, Math.max(8 * h, 120)).filter((o) => !isCell(o))[0])) return true;
    const up = above(all, i, 2.5 * h + 12).filter((o) => !isCell(o) && Math.abs(o.r.x - i.r.x) <= 2 * h)[0];
    return lab(up, !!up && i.r.y - (up.r.y + up.r.h) <= h);
  };
  const nameCueV81 = (i: Info): boolean => nwNameCue(i) || fieldValueCue(i);
  // Nf 另外：個資填寫頁（detectPiiForm）上的 4 字單姓樣式照 v8e 當人名（沒有標籤的值欄，例如保險申請頁的被保險人）
  let piiFormMemo: boolean | undefined;
  const nfCue = (i: Info): boolean => nameCueV81(i) || (piiFormMemo ??= detectPiiForm(all));

  // 2b) 啟發式：地址、人名、自由文字中的密碼
  for (const i of all) {
    if (decided.has(i.box.id) || i.placeholder) continue;
    // R0c：「WiFi 密碼 olivia_hsu92」會被當成標籤；框裡有含數字或符號的值時，照樣當句中密碼遮
    if (i.piiLabel && !i.lxOnly) {
      if (containsSecret(i.box.text) && /\S\s*[:：]?\s*\S*[\d!@#$%^&_*•●]\S*\s*$/.test(i.box.text.normalize('NFKC')) && !isPlaceholder(i.box.text)) mask(i, 'password_field', REASON_CODES.FREE_TEXT_SECRET, 0.8);
      continue;
    }
    if (containsSecret(i.box.text)) mask(i, 'password_field', REASON_CODES.FREE_TEXT_SECRET, 0.8);
    else if (PLATE_RE.test(i.box.text.normalize('NFKC').toUpperCase())) mask(i, 'personal_info', REASON_CODES.PLATE_PATTERN, 0.7);
    else if (looksLikeAddress(i.box.text)) mask(i, 'personal_info', REASON_CODES.ADDRESS_PATTERN, 0.75, undefined, i.inlinePii ? inlineValueSpan(i.box.text) : undefined);
    else if (!i.amount && looksLikeName(i.box.text) && !(NO_LABEL_RULES.Nf && fourCharSingleSurname(i.box.text) && !nfCue(i)) && !(commonWordNotName(i.box.text) && !nameCueV81(i))) mask(i, 'personal_info', REASON_CODES.NAME_PATTERN, 0.6, undefined, i.inlinePii ? inlineValueSpan(i.box.text) : undefined);
    else if (!i.amount && containsEmbeddedName(i.box.text)) mask(i, 'personal_info', REASON_CODES.NAME_EMBEDDED, 0.6, undefined, i.inlinePii ? inlineValueSpan(i.box.text) : undefined);
  }

  // 3) 欄位標籤旁的值、同框「標籤：值」
  for (const i of all) {
    if (i.inlinePii) mask(i, PII_FIELD_CATEGORY[i.inlinePii], PII_FIELD_REASON[i.inlinePii], 0.85, undefined, inlineValueSpan(i.box.text));
    if (!i.piiLabel) continue;
    const field = i.piiLabel;
    // 第六輪 I：只有 V33 認得的標籤（Driver ID、Emp. ID 常是表頭格）只配含數字的值，不配旁邊的表頭格（Plan、Date、Plate）
    // v8.1 Lx：只因 V81 詞成立的人名、地址標籤，值要像人名（looksLikeName）、像地址（looksLikeAddress）（旁邊的標籤「Seat」「Carrier ID」「Areas of expertise」不算）
    const v = valueFor(all, i, (c) => plausibleValue(field, c) && (!i.lxOnly || (field !== 'name' && field !== 'address') || (field === 'name' ? looksLikeName(c.box.text) || LX_LATIN_NAME_RE.test(c.box.text.trim()) : looksLikeAddress(c.box.text) || LX_LATIN_STREET_RE.test(c.box.text.trim()))) && (!i.v33Label || /\d/.test(c.box.text)) && (!i.kLabel || /^[\d*•●]{3,4}$/.test(c.box.text.normalize('NFKC').trim())) && (!i.label7 || r7Value(i.label7, c.box.text)));
    if (!v) continue;
    // 表頭列的「姓名」欄：只遮看起來像人名的格子（避免把股票名稱當人名）
    if (i.piiLabel === 'name' && headerRowsEarly.some((r) => r.cells.includes(i)) && !looksLikeName(v.box.text)) continue;
    // 標籤旁是一般金額或已判為不敏感的編號時，不因標籤而遮
    if (decided.get(v.box.id)?.reason === KEEP_REASONS.TOLL_FREE_NUMBER) continue;
    // 第七輪 Y 的副作用修正（同 3b）：只有標點的格子（「—」）不是值
    if (NO_LABEL_RULES.Y && !/[\p{L}\p{N}*•●○]/u.test(v.box.text)) continue;
    mask(v, PII_FIELD_CATEGORY[i.piiLabel], PII_FIELD_REASON[i.piiLabel], 0.85);
  }

  // 3b) 欄標題是個資標籤（客戶編號、Member ID、保單號碼…）：沿同欄往上找，遇到個資標籤就遮（ADR-014）。
  //     只穿過「緊密排列的格子」（相鄰兩格的垂直間隔 ≤ 4 行高），表格外的標籤不算。
  //     第五輪 H：帳號欄的值另外接受 3 字元的帳號名稱（clu、sko）與網域帳號（CORP\hank.lee），但排除常見的非個資短值。
  const colPlausible = (field: PiiField, v: Info): boolean => plausibleValue(field, v) || (NO_LABEL_RULES.H && field === 'account' && columnAccountValue(v.box.text));
  //     第六輪 W（H fail-closed，QA mislabel 頁）：帳號、證號、電話、email、卡號欄裡不像值的格子，除非明確不是值（wNonValue），也當成值遮，
  //     而且不中斷欄位。欄位結束的條件：別的標籤、穿過表頭列、相鄰兩格的垂直間隔 > 2.5 行高、對齊改變、字級差太多、長句。
  const W_FIELDS: readonly PiiField[] = ['account', 'id', 'phone', 'email', 'card'];
  for (const o of all) {
    if (decided.get(o.box.id)?.action === 'mask' || o.placeholder || isAnyLabel(o) || o.compact.length === 0 || o.compact.length > 40) continue;
    let prev = o;
    const between: Info[] = [];
    let crossedHeader = false;
    const crossedCells: Info[] = [];
    let maxGapRatio = 0;
    for (const c of colAboveOf(all, o, 40)) {
      if (prev.r.y - (c.r.y + c.r.h) > 4 * Math.max(o.r.h, c.r.h)) break;
      maxGapRatio = Math.max(maxGapRatio, (prev.r.y - (c.r.y + c.r.h)) / Math.max(o.r.h, c.r.h));
      prev = c;
      if (!c.piiLabel) {
        if (isAnyLabel(c)) break; // 別的標籤：這一欄不屬於任何個資標籤
        if (headerRowsEarly.some((r) => r.cells.includes(c))) { crossedHeader = true; crossedCells.push(c); }
        between.push(c);
        continue;
      }
      // 值的樣式判準弱的欄位（姓名、地址、生日、其他個資）不可穿過別的表頭列；格式型欄位靠下面的同質檢查
      // 姓名（要通過 looksLikeName）與像日期的生日也算強判準
      const strongValue = ['account', 'id', 'phone', 'email', 'card', 'password', 'name'].includes(c.piiLabel) || (c.piiLabel === 'birthday' && /\d{1,4}[\/.-]\d{1,2}[\/.-]\d{1,4}|\d+年\d+月/.test(o.box.text));
      if (crossedHeader && !strongValue) break;
      const field = c.piiLabel;
      // W：只在 H 開啟、格式型欄位、沒有穿過表頭列、相鄰格的間隔 ≤ 2.5 行高時使用；每一格都要和欄頭下第一格對齊、字級相近
      const firstW = between[between.length - 1] ?? o;
      const tolW = 2 * Math.max(c.box.fontPx, firstW.box.fontPx);
      const alignedW = (b: Info) => Math.min(Math.abs(b.r.x - firstW.r.x), Math.abs(b.r.x + b.r.w - firstW.r.x - firstW.r.w), Math.abs(b.cx - firstW.cx)) <= tolW && Math.abs(b.r.h - firstW.r.h) <= 0.5 * firstW.r.h;
      // 鍵值清單的標籤（「Email … someone@example.com」，右邊同列有格式型的值）不是欄頭；標籤樣的格子（可用餘額、手續費、表單標籤）不是值
      const rightOfC = all.filter((q) => q !== c && sameRow(q, c) && q.r.x >= c.r.x + c.r.w - 2).sort((p, q) => p.r.x - q.r.x)[0];
      const kvLabelC = rightOfC !== undefined && rightOfC.pattern !== undefined;
      const labelish = (b: Info) => isAnyLabel(b) || b.formLabel || baseLabelSemantic(b.box.text) !== undefined;
      // 第七輪 Wc：欄裡已經因帳號樣式遮住的格子（wang,yt、CORP\\lee,k）也算像值的格子，不中斷欄位
      const wcPattern = (b: Info) => NO_LABEL_RULES.Wc && W_FIELDS.includes(field) && b.pattern?.kind === field && decided.get(b.box.id)?.action === 'mask';
      // 第七輪 Wc：被誤判成表頭列的資料列（同一欄的格子本身就是帳號，例如表格右邊還有數字欄時）不算穿過表頭
      const crossedOk = !crossedHeader || (NO_LABEL_RULES.Wc && W_FIELDS.includes(field) && crossedCells.every((b) => colPlausible(field, b) || wcPattern(b) || decided.get(b.box.id)?.action === 'mask'));
      const wBase = NO_LABEL_RULES.W && NO_LABEL_RULES.H && W_FIELDS.includes(field) && crossedOk && maxGapRatio <= 2.5 && c.compact.length <= 14 && !kvLabelC && !between.some(labelish);
      // 真的是一欄：欄頭以下（o 的上方，加上 o 下方連續、對齊的格子）至少 2 格本來就像值，而且像值的格子至少佔一半（表單的單一輸入欄不算）
      const wPeers = (): boolean => {
        const below: Info[] = [];
        let last = o;
        for (const q of colBelowOf(all, o, 40)) {
          if (q.r.y - (last.r.y + last.r.h) > 2.5 * Math.max(o.r.h, q.r.h) || labelish(q) || !alignedW(q)) break;
          below.push(q);
          last = q;
        }
        const cells = [...between, ...below];
        const n = cells.filter((b) => colPlausible(field, b) || wcPattern(b)).length;
        if (n >= 2 && n >= 0.5 * (cells.length + 1)) return true;
        // 第七輪 Wc（缺口第 2 項）：帳號名稱欄（Username、使用者名稱、Account）整欄都被 OCR 讀錯（tsai jh、wang yt）：
        // 欄裡至少 3 格（含 o），每一格都是 W 的 fail-closed 形狀或本來就像值，就算一欄
        return NO_LABEL_RULES.Wc && field === 'account' && findTerm(c.box.text, ACCOUNT_NAME_HEADERS) !== undefined && compact(c.box.text).length <= 12 &&
          cells.length >= 2 && [o, ...cells].every((b) => colPlausible(field, b) || wcPattern(b) || (wCellShape(b.box.text) && alignedW(b) && !labelish(b)));
      };
      let wMemo: boolean | undefined;
      const wOn = (): boolean => (wMemo ??= wBase && wPeers()); // 只在需要時才算（便宜的判準先過）
      const wSkip = (b: Info) => wBase && wNonValue(b.box.text) && alignedW(b) && wOn();
      const wCell = (b: Info) => wBase && !b.pattern && wCellShape(b.box.text) && alignedW(b) && !labelish(b) && wOn();
      if (!colPlausible(field, o) && wSkip(o)) break; // 明確不是值：不遮（W 只增加遮蔽：本來就算值的格子照舊）
      const oByW = !colPlausible(field, o) && wCell(o);
      if (c.compact.length > 14 || (!colPlausible(field, o) && !oByW)) break;
      // 第六輪 I：只有 V33 認得的欄頭（Telematics ID、Driver ID）只接含數字的格子（同上，第 3 步）
      const v33Cell = (b: Info) => /\d/.test(b.box.text) && !/\s/.test(b.box.text.trim());
      if (c.v33Label && (!v33Cell(o) || between.some((b) => !v33Cell(b)))) break;
      if (c.kLabel && !/^[\d*•●]{3,4}$/.test(o.box.text.normalize('NFKC').trim())) break;
      // 第七輪：只因第七輪的詞才是欄頭（接送碼、Account、考生編號）：欄裡每一格都要通過該類的值限制
      const k7 = c.label7;
      // 欄裡明確不是值的格子（「—」、N/A、狀態詞）跳過：不遮，也不中斷欄位
      // 第八輪 Ka：中間已經被遮成同一類的格子（user=lin_amy 因日誌線索遮成帳號）不中斷欄位；o 本身仍要通過值限制
      const kaMasked = (b: Info) => NO_LABEL_RULES.Ka && decided.get(b.box.id)?.action === 'mask' && decided.get(b.box.id)?.category === PII_FIELD_CATEGORY[field];
      if (k7 && (!r7Value(k7, o.box.text) || between.some((b) => !r7Value(k7, b.box.text) && !wNonValue(b.box.text) && !kaMasked(b)))) break;
      // H 只用在值的形狀判準強的欄位；密碼、其他個資欄的值判準太寬（任何單一詞都算），不放寬
      const hField = NO_LABEL_RULES.H && ['account', 'id', 'phone', 'email', 'card', 'birthday'].includes(field);
      // v8.1 Lx：健康欄裡的佔位格子（—、一、−）跳過，不算「不像值」
      const hfSkip = (b: Info): boolean => NO_LABEL_RULES.Lx && field === 'health_finding' && HEALTH_PLACEHOLDER_RE.test(b.box.text.normalize('NFKC').trim());
      let usedH = !plausibleValue(field, o) || between.some((b) => !plausibleValue(field, b) && !hfSkip(b));
      // 鍵值式標籤（同列右邊緊接著就有值，例如「Passcode｜797298」）不是欄標題
      const fpc = NO_LABEL_RULES.Fp ? c.box.fontPx || c.r.h / 1.2 : Math.max(c.box.fontPx, c.r.h / 1.2); // 第八輪 Fp（同 valueFor）
      // 第五輪 H：右邊緊鄰的格子如果自己底下也有一欄、而且和這一欄的第一格同列，它是另一個欄頭（「帳號｜狀態｜最後登入」），不是值。
      // 鍵值清單（「Policy no.｜GM-981239」下一列「Policyholder｜王小明」）不算：欄頭列要有 3 格以上，而且右鄰本身不像值（沒有格式型樣式、數字少於 3 個）
      const firstCell = between[between.length - 1] ?? o;
      const headerRowSize = all.filter((q) => q !== c && sameRow(q, c) && Math.abs(q.r.h - c.r.h) <= 0.5 * c.r.h).length + 1;
      const isOtherHeader = (r: Info) => headerRowSize >= 3 && !r.pattern && (r.box.text.match(/\d/g) ?? []).length < 3 &&
        all.some((q) => q !== r && q !== firstCell && q.r.y >= r.r.y + r.r.h - 2 && xOverlap(q.r, r.r) > 0 && sameRow(q, firstCell));
      // v8.1 Lx：右鄰是 V81 的標籤（基礎代謝）時也算另一個欄頭，不當成鍵值標籤（只會讓更多欄成立 → 只加遮）
      const kvRight = rightOf(all, c, 8 * fpc).filter((r) => !isAnyLabel(r) && !r.lxOnly && Math.abs(r.r.h - c.r.h) <= 0.5 * c.r.h);
      // 第七輪：第七輪的欄頭（接送碼…）值的限制夠嚴，右鄰是另一個欄頭時同樣不當成鍵值標籤
      const hOrK7 = hField || k7 !== undefined;
      if (kvRight.some((r) => !(hOrK7 && isOtherHeader(r)))) break;
      if (kvRight.length > 0) usedH = true;
      if (usedH && !hOrK7) break;
      // 只靠 H 才接上的帳號欄（放寬了值或欄頭判準，或欄頭是 H 才重新成為標籤的雙語表頭）：含空白的格子
      // （表尾的「3,659 results」、說明列「資料更新時間 2026/10/08 02:00」）要本身符合格式型樣式才遮。H 關閉時本來就接得上的欄不受影響。
      if ((usedH || (NO_LABEL_RULES.H && isLabelOnlyWithH(c.box.text))) && field === 'account' && !o.pattern && /\s/.test(o.box.text.trim()) && !wCell(o)) break;
      if (field === 'name' && !looksLikeName(o.box.text)) break;
      // 同質欄：中間每一格也都要像同一種值（避免穿過別的區塊接到遠處的標籤）；W 另外接受 fail-closed 的格子和明確不是值的格子
      if (between.some((b) => isAnyLabel(b) || !(colPlausible(field, b) || wCell(b) || wSkip(b) || wcPattern(b) || (k7 !== undefined && wNonValue(b.box.text)) || hfSkip(b)) || (field === 'name' && !looksLikeName(b.box.text)))) break;
      // 欄標題下方第一格要對齊（左緣、右緣或中心差 < 2 個字寬）
      const first = between[between.length - 1] ?? o;
      const tol = 2 * Math.max(c.box.fontPx, first.box.fontPx);
      if (Math.min(Math.abs(c.r.x - first.r.x), Math.abs(c.r.x + c.r.w - first.r.x - first.r.w), Math.abs(c.cx - first.cx)) > tol) break;
      if (decided.get(o.box.id)?.reason === KEEP_REASONS.TOLL_FREE_NUMBER) break;
      // 第七輪 Y 的副作用修正：只有標點的格子（「—」「-」「…」）不是值。第七輪的欄頭（接送碼）變成標籤以後，
      // 左邊的欄（車牌）不再因為「右鄰不是標籤」而中斷，欄裡的「—」會被當成值；圓點、星號（隱藏的密碼）不受影響
      if (NO_LABEL_RULES.Y && !/[\p{L}\p{N}*•●○]/u.test(o.box.text)) break;
      mask(o, PII_FIELD_CATEGORY[field], PII_FIELD_REASON[field], 0.8);
      break;
    }
  }
  // 3c) 驗證碼輸入格（一格一碼，≥4 格同列，上方有「驗證碼／code」）與備用碼清單（4-4 分組，頁面有「備用碼／backup code」）
  const codeCue = (i: Info) => /驗證碼|認證碼|確認碼|一次性|otp|passcode|verification|security\s?c[o0]de|enter\s?(the\s)?(\d[-\s]?digit\s)?c[o0]de|c[o0]de\s(sent|has been sent)|emailed\s(you\s)?a\sc[o0]de|sent\s(you\s)?a\sc[o0]de|check\syour\s(phone|email|inbox)|重新傳送|重新發送|重寄驗證|resend\s?(the\s)?c[o0]de|didn.t\sget\sa\sc[o0]de|沒收到/i.test(i.box.text);
  // R6：一格一碼，格子內容可以是數字、圓點（已輸入但隱藏），或 OCR 混淆字母
  const digitCells = all.filter((i) => /^[\dOolIS|•●*]$/.test(i.box.text.normalize('NFKC').trim()));
  for (const c of digitCells) {
    if (decided.get(c.box.id)?.action === 'mask') continue;
    const row = digitCells.filter((o) => Math.abs(o.cy - c.cy) < 0.4 * Math.max(o.r.h, c.r.h) && Math.abs(o.r.h - c.r.h) < 0.3 * c.r.h).sort((p, q) => p.r.x - q.r.x);
    // 部分輸入（6 格只填了 3 格）也算；只剩 1–2 格時，格子要接近正方形，而且提示語就在正上方（≤ 4 行高）
    const cueRightAbove = all.some((o) => o.r.y < c.r.y && c.r.y - o.r.y < 4 * Math.max(c.r.h, o.r.h) && codeCue(o));
    if (row.length < 3 && !(cueRightAbove && row.every((o) => o.r.w <= 1.6 * o.r.h))) continue;
    const gaps = row.slice(1).map((o, k) => o.r.x - ((row[k] as Info).r.x + (row[k] as Info).r.w));
    if (gaps.some((g) => g > 6 * c.r.h)) continue;
    if (!all.some((o) => o.r.y < c.r.y && c.r.y - o.r.y < 14 * c.r.h && codeCue(o))) continue;
    for (const o of row) mask(o, 'password_field', REASON_CODES.CODE_CELLS, 0.85);
  }
  // R0c：備用碼頁面的提示語也包括「這些代碼存放在安全的地方」「只能使用一次」「keep them safe」；格式另接受 8 碼數字
  if (all.some((i) => /備用碼|備用驗證碼|復原碼|backup\s?c[o0]des?|recovery\s?c[o0]des?|這些代碼|只能使用一次|妥善保存|妥善保管|can\s?be\s?used\s?once|keep\s?(them|these)\s?(somewhere\s?)?safe|store\s?these|lose\s?your\s?phone/i.test(i.box.text))) {
    for (const i of all) {
      const t = i.compact.length ? digitFixed(i).trim() : '';
      if ((/^[a-z0-9]{4}[\s-][a-z0-9]{4}$/i.test(t) && /\d/.test(i.box.text)) || /^[a-z0-9]{4}-[a-z0-9]{4}$/i.test(t) || /^\d{8}$/.test(t)) mask(i, 'password_field', REASON_CODES.CODE_CELLS, 0.85);
    }
  }

  // 3d) R7（ADR-014 補充 B）：換行拆成兩行的號碼。上一行的結尾接下一行的開頭才符合手機、身分證、卡號、email 樣式，
  //     而且兩行各自都不符合時，兩行都遮。只看緊接的下一行（行距 ≤ 0.8 行高、字級相近、左緣對齊或水平重疊）。
  for (const a of all) {
    if (a.compact.length === 0 || a.placeholder) continue;
    const below = all.filter((b) => b !== a && b.r.y >= a.r.y + 0.5 * a.r.h && b.r.y - (a.r.y + a.r.h) <= 0.8 * a.r.h && Math.abs(b.r.h - a.r.h) <= 0.3 * a.r.h &&
      (Math.abs(b.r.x - a.r.x) <= 2 * a.box.fontPx || xOverlap(a.r, b.r) > 0)).sort((p, q) => p.r.y - q.r.y || p.r.x - q.r.x);
    const b = below[0];
    if (!b || b.placeholder) continue;
    if (decided.get(a.box.id)?.action === 'mask' && decided.get(b.box.id)?.action === 'mask') continue;
    const tail = a.box.text.normalize('NFKC').trimEnd().slice(-16);
    const head = b.box.text.normalize('NFKC').trimStart().slice(0, 18);
    // 只看換行處兩側的 token：上一行最後一個 token 接下一行第一個 token，才是被拆開的號碼
    const lastTok = (/(\S+)\s*$/.exec(a.box.text.normalize('NFKC'))?.[1] ?? '').replace(/(?:…|\.\.\.)$/, '');
    const firstTok = /^\s*(\S+)/.exec(b.box.text.normalize('NFKC'))?.[1] ?? '';
    if (!lastTok || !firstTok) continue;
    // 換行拆開的憑證（「…確認碼」／「34454199」）：接起來才是句中憑證時，遮含 4 位以上數字的那一行
    if (!containsSecret(a.box.text) && !containsSecret(b.box.text) && containsSecret(tail + head)) {
      if (/\d{4,}/.test(head.slice(0, 12))) mask(b, 'password_field', REASON_CODES.WRAPPED_NUMBER, 0.7);
      if (/\d{4,}/.test(tail.slice(-14))) mask(a, 'password_field', REASON_CODES.WRAPPED_NUMBER, 0.7);
    }
    const numberish = (tok: string) => /[\d@+]/.test(tok);
    const tailRest = tail.slice(0, Math.max(0, tail.length - lastTok.length - (tail.endsWith('…') ? 1 : 0)));
    const headRest = head.slice(Math.min(head.length, head.indexOf(firstTok) + firstTok.length));
    for (const sep of ['', ' ']) {
      const hit = detectPattern(tail + sep + head);
      if (!hit || !['phone', 'id', 'card', 'email'].includes(hit.kind)) continue;
      // 換行處的 token 必須是「必要的」：拿掉它就不再符合，才表示號碼真的跨行（避免把號碼上一行的時間、標籤一起遮）
      const needA = detectPattern(tailRest + sep + head)?.kind !== hit.kind;
      const needB = detectPattern(tail + sep + headRest)?.kind !== hit.kind;
      if (!needA && !needB) continue;
      if (needA && numberish(lastTok)) mask(a, PATTERN_CATEGORY[hit.kind], REASON_CODES.WRAPPED_NUMBER, 0.75);
      if (needB && (numberish(firstTok) || /^\.?[a-z0-9-]*(?:\.[a-z0-9-]+)*\.?[a-z]{2,}[>)」"”']?$/i.test(firstTok))) mask(b, PATTERN_CATEGORY[hit.kind], REASON_CODES.WRAPPED_NUMBER, 0.75);
      break;
    }
  }

  // 3e) 第四輪 Bn（窄化版形狀 B）：整框是 1–3 個大寫字母接 4–5 碼（E74053），而且同一列（右邊或左邊 ≤ 25 字寬）
  //     或同一張卡片（正上方或正下方 ≤ 3 行高、左緣對齊或水平重疊）有一個人名框，才當成可識別個人的代號。
  const nameLike = (o: Info) => !o.placeholder && ((decided.get(o.box.id)?.reason ?? '').includes('NAME') || looksLikeName(o.box.text.trim()));
  /** 同一列（左右 ≤ rowChars 字寬）或同一張卡片（正上方或正下方 ≤ stackLines 行高、左緣對齊或水平重疊）有人名框。 */
  const nearPersonName = (i: Info, rowChars: number, stackLines: number): boolean => {
    const f = i.box.fontPx || i.r.h / 1.2;
    return all.some((o) => {
      if (o === i || !nameLike(o)) return false;
      const vOverlap = Math.min(o.r.y + o.r.h, i.r.y + i.r.h) - Math.max(o.r.y, i.r.y) > 0.4 * Math.min(o.r.h, i.r.h);
      const sameRow = rowChars > 0 && vOverlap && Math.min(Math.abs(i.r.x - (o.r.x + o.r.w)), Math.abs(o.r.x - (i.r.x + i.r.w))) <= rowChars * f;
      const stacked = (Math.abs(o.r.x - i.r.x) <= 2 * f || xOverlap(o.r, i.r) > 0) && Math.abs((o.r.y + o.r.h / 2) - (i.r.y + i.r.h / 2)) <= stackLines * 1.2 * f;
      return sameRow || stacked;
    });
  };
  // 第七輪 Sn：學號、考生編號的形狀（115A44578、4115E5983、B10901234、s7194987）同樣要旁邊有人名。第一個字之後的 O／o、l／I 換回數字（B1O901234）。
  const SN_SHAPE = /^(?:\d{3,4}[A-Z]\d{4,5}|[A-Z]\d{8}|[a-z]\d{6,8})$/;
  const snFix = (t: string) => t.slice(0, 1) + t.slice(1).replace(/[Oo]/g, '0').replace(/[lI|]/g, '1');
  if (NO_LABEL_RULES.Bn || NO_LABEL_RULES.Sn) {
    for (const i of all) {
      if (decided.get(i.box.id)?.action === 'mask') continue;
      const t = i.box.text.trim();
      const bn = NO_LABEL_RULES.Bn && /^[A-Z]{1,3}\d{4,5}$/.test(t);
      const sn = NO_LABEL_RULES.Sn && SN_SHAPE.test(snFix(t.normalize('NFKC')));
      if (!bn && !sn) continue;
      if (nearPersonName(i, 25, 3)) mask(i, 'account', REASON_CODES.ACCOUNT_SHAPE_NEAR_NAME, 0.6);
    }
  }
  // 第七輪 Sn：時間開頭的事件紀錄裡的學生帳號（「09:39:02  s1428750 switched tab」「12:24:58  交卷 s7685127 score pending」）
  if (NO_LABEL_RULES.Sn) {
    for (const i of all) {
      if (decided.get(i.box.id)?.action === 'mask') continue;
      const t = i.box.text.normalize('NFKC');
      if (!/^\s*(?:\d{4}[-/]\d{2}[-/]\d{2}[\sT]+)?\d{1,2}:\d{2}(?::\d{2})?\s/.test(t)) continue;
      if (t.split(/\s+/).some((w) => /^[a-z]\d{6,8}$/.test(snFix(w.replace(/[.,;:)\]」"”'。，]+$/, ''))))) mask(i, 'account', REASON_CODES.ACCOUNT_PATTERN, 0.65);
    }
  }

  // 3f) 第五輪 X、L（指引 v3.2 第 1、2 條）：分機欄、付款方式欄的短值（#537、6918、0953）。值的形狀本身不帶答案，
  //     只在標籤旁（右邊或下方）或同一欄的欄頭是這類標籤時才遮。欄內往下走，遇到別的標籤或連續 3 格不像值就停。
  //     付款方式欄常混著「現金」「轉帳」，所以 L 容許連續 8 格不像值；分機欄 3 格。
  const shortRules: Array<{ on: boolean; labels: readonly string[]; kind: 'ext' | 'last4'; cat: Category; reason: string; maxMisses: number }> = [
    { on: NO_LABEL_RULES.X, labels: EXT_LABELS, kind: 'ext', cat: 'phone', reason: REASON_CODES.PHONE_EXTENSION, maxMisses: 3 },
    { on: NO_LABEL_RULES.L, labels: CARD_TAIL_LABELS, kind: 'last4', cat: 'card', reason: REASON_CODES.CARD_LAST4, maxMisses: 8 },
  ];
  for (const rule of shortRules) {
    if (!rule.on) continue;
    const ok = (v: Info) => !v.placeholder && shortDigitsValue(v.box.text, rule.kind);
    for (const h of all) {
      if (h.compact.length === 0 || h.compact.length > 24 || /\d{2,}/.test(h.compact) || h.placeholder || !findTerm(h.box.text, rule.labels)) continue;
      const v = valueFor(all, h, ok);
      if (v && ok(v)) mask(v, rule.cat, rule.reason, 0.8);
      let prevBottom = h.r.y + h.r.h;
      let misses = 0;
      for (const o of colBelowOf(all, h, 80)) {
        if (o.r.y - prevBottom > 4 * Math.max(o.r.h, h.r.h)) break;
        prevBottom = Math.max(prevBottom, o.r.y + o.r.h);
        if (ok(o)) {
          mask(o, rule.cat, rule.reason, 0.75);
          misses = 0;
          continue;
        }
        if (isAnyLabel(o) || findTerm(o.box.text, rule.labels)) break;
        if (++misses >= rule.maxMisses) break;
      }
    }
  }
  // 3g) 第五輪 X：人名卡片裡單獨的「#537」「#1878」（3–4 碼）。只看同一張卡片（正上方或正下方 ≤ 4 行高），
  //     不看同一列，避免把工單列表「#6585｜申請人」的工單號當成分機。
  if (NO_LABEL_RULES.X) {
    for (const i of all) {
      if (decided.get(i.box.id)?.action === 'mask') continue;
      const t = i.box.text.normalize('NFKC').trim();
      if (!/^#\s?[\dOolISBZ]{3,4}$/.test(t) || (t.match(/\d/g) ?? []).length < 3) continue;
      if (nearPersonName(i, 0, 4)) mask(i, 'phone', REASON_CODES.PHONE_EXTENSION, 0.6);
    }
  }

  // 3h) 第六輪 G：欄頭是「人」的欄位（使用者、操作者、Actor、對象…）。沿同一欄往上走過緊密排列、同樣像帳號的格子，
  //     第一個不像帳號的方框就是欄頭。strong 欄頭接受任何帳號名稱（userToken loose）；weak 欄頭（對象、Target、Badge）
  //     只接受明確的帳號形狀（帶點／底線、網域帳號、字母接數字）或人員代號（1–3 個大寫字母、可帶連字號、接 4–6 碼）。
  if (NO_LABEL_RULES.G) {
    // 第七輪 Sn：學號形狀（4114E9560、115A44578、s7594214）也算人員代號
    const codeShape = (t: string) => /^[A-Z]{1,3}-?\d{4,6}$/.test(t) || (NO_LABEL_RULES.Sn && SN_SHAPE.test(snFix(t)));
    const cellOk = (t: string, strong: boolean) => userToken(t, strong) || (!strong && userToken(t, true) && /[._\\\d]/.test(t)) || codeShape(t);
    /** 明確的帳號形狀（不靠 loose）：帶點／底線、網域帳號、人員代號。 */
    const strictCell = (t: string) => userToken(t, false) || codeShape(t) || (userToken(t, true) && /[._\\\d]/.test(t));
    /** 欄頭本身就是這些詞（雙語「操作者 Actor」也算）：拿掉所有欄頭詞後，剩下的字 ≤ 3 個（排除「to improve new user」這種換行的句子）。 */
    const headerOnly = (ct: string) => {
      let rest = compact(ct);
      for (const term of [...USER_COLUMN_HEADERS_STRONG, ...USER_COLUMN_HEADERS_WEAK].sort((p, q) => q.length - p.length)) rest = rest.split(term).join('');
      return [...rest].length <= 3;
    };
    for (const o of all) {
      if (decided.get(o.box.id)?.action === 'mask' || o.placeholder) continue;
      const t = o.box.text.normalize('NFKC').trim();
      const vbCell = (x: string) => NO_LABEL_RULES.Vb && /^[A-Z]{1,3}-?\d{3}$/.test(x);
      if (!cellOk(t, true) && !vbCell(t)) continue;
      // 第七輪 Sn：只因學號形狀才算帳號格的格子（snExtra）只在 o 本身也是學號形狀時才可以穿過；
      // 其他格子（MA1102 這種課程代碼）的結果和第六輪相同
      const snExtra = (x: string) => NO_LABEL_RULES.Sn && SN_SHAPE.test(snFix(x));
      const oSn = snExtra(t);
      let prev = o;
      let strictPeers = 0;
      for (const c of colAboveOf(all, o, 40)) {
        if (prev.r.y - (c.r.y + c.r.h) > 4 * Math.max(o.r.h, c.r.h)) break;
        prev = c;
        const ct = c.box.text.normalize('NFKC').trim();
        if ((cellOk(ct, true) || vbCell(ct)) && !isAnyLabel(c) && (oSn || !snExtra(ct))) { if (strictCell(ct)) strictPeers++; continue; } // 同一欄的其他帳號格（Vb：訪客證代號）
        if (snExtra(ct) && !oSn) break;
        if (c.compact.length > 16 || !headerOnly(ct)) break;
        const strong = findTerm(ct, USER_COLUMN_HEADERS_STRONG) !== undefined;
        const weak = !strong && findTerm(ct, USER_COLUMN_HEADERS_WEAK) !== undefined;
        // 第七輪 Vb：訪客證、識別證欄的 3 碼代號（V-005、VB-012）
        if (NO_LABEL_RULES.Vb && findTerm(ct, BADGE_COLUMN_HEADERS) !== undefined && /^[A-Z]{1,3}-?\d{3}$/.test(t)) { mask(o, 'account', REASON_CODES.ACCOUNT_PATTERN, 0.65); break; }
        // 純小寫字母（pcwu）只在同一欄另有明確帳號格時才算（避免把換行的一般英文字當帳號）
        const looseOnly = !strictCell(t);
        if (strong && cellOk(t, true) && (!looseOnly || strictPeers >= 1)) mask(o, 'account', REASON_CODES.ACCOUNT_PATTERN, 0.7);
        else if (weak && cellOk(t, false)) mask(o, 'account', REASON_CODES.ACCOUNT_PATTERN, 0.7);
        break;
      }
    }
  }

  // 3i) 第七輪 R（指引 v3.4 第 1 條）：社區住戶的棟樓戶別 → account。
  //     (a) 同框「戶別 A棟12F-3 已繳」「戶號:B-12F-3」「戶別A棟12F-3已繳」「Unit 12F-3」；(b) 標籤旁的值，以及標籤當欄頭時同一欄的值
  //     （往下走，遇到別的標籤或連續 3 格不像戶別就停）；(c) 明確的戶別形狀（strong），整框或框裡的一段。
  //     Rn：弱形狀（15F-3、D16-5、A1105）在 (a)(b) 之外，只在同框有人名（「19F-1 蔡小姐」），或同一欄已經有 2 格以上遮住的戶別，
  //     或整欄 3 格以上都是「樓層F-戶」（15F-2、11F-6）時才遮。
  const unitMasked = new Set<string>();
  const unitMask = (i: Info, conf: number, span?: TextSpan) => {
    if (decided.get(i.box.id)?.action === 'mask') return;
    mask(i, 'account', REASON_CODES.RESIDENCE_UNIT, conf, undefined, span);
    unitMasked.add(i.box.id);
  };
  const HONORIFIC = /^[\u4e00-\u9fff]{1,3}(?:先生|小姐|太太|女士|媽媽|爸爸|伯伯|阿姨|奶奶|爺爺|叔叔|阿伯|阿嬤|阿公|同學|老師)$/;
  /** 「戶別＋人名」或「人名＋戶別」同框（Rn），回傳戶別的形狀。 */
  const unitWithName = (t: string): 'strong' | 'weak' | undefined => {
    const m = /^(\S{2,14})\s+(\S.{0,10})$/.exec(t.normalize('NFKC').trim());
    if (!m) return undefined;
    const [a, b] = [m[1] as string, (m[2] as string).trim()];
    const ua = unitShape(a), ub = unitShape(b);
    if (ua && (HONORIFIC.test(b) || looksLikeName(b))) return ua;
    if (ub && (HONORIFIC.test(a) || looksLikeName(a))) return ub;
    return undefined;
  };
  if (NO_LABEL_RULES.R) {
    const enExact = (t: string) => UNIT_LABELS_EN_EXACT.includes(compact(t));
    // 標籤詞要佔框的大部分（框比詞最多多 2 個字，例如「戶別：」「住戶 *」）：「住戶管理系統」這種標題不是標籤
    const unitLabel = (i: Info): boolean => {
      if (i.placeholder || i.compact.length === 0 || i.compact.length > 10 || /\d/.test(i.compact)) return false;
      if (enExact(i.box.text)) return true;
      const term = findTerm(i.box.text, UNIT_LABELS);
      return term !== undefined && i.compact.length - term.length <= 2;
    };
    // 標籤旁或欄裡的值：戶別形狀、開頭就是戶別的短框（「B-12F-3 管理費」「E-10F-1 許佳品」）；「戶號」另外接受水電的用戶號碼
    const unitValue = (v: Info, label: Info): boolean => {
      if (v.placeholder) return false;
      const t = v.box.text.normalize('NFKC').trim();
      if (unitShape(t) || (t.length <= 24 && UNIT_LEAD.test(t) && unitShape(t.split(/\s+/)[0] as string) !== undefined)) return true;
      return label.compact.includes('戶號') && /^[\d\s-]{6,20}$/.test(t) && (t.match(/\d/g) ?? []).length >= 6;
    };
    for (const i of all) {
      if (decided.get(i.box.id)?.action === 'mask' || i.placeholder || i.compact.length === 0) continue;
      const t = i.box.text.normalize('NFKC');
      // (a) 同框：標籤在開頭（中文標籤可以直接黏著值），或英文標籤整個 token
      const zh = UNIT_LABELS.find((term) => t.trimStart().startsWith(term));
      const head = /^\s*(\S+?)[:：]?\s+(.+)$/.exec(t);
      const rest = zh !== undefined ? t.trimStart().slice(zh.length) : head && enExact(head[1] as string) ? (head[2] as string) : undefined;
      if (rest !== undefined && UNIT_LEAD.test(rest)) {
        const lead = (UNIT_LEAD.exec(rest)?.[0] ?? '').replace(/^\s*[:：]?\s*/, '');
        if (unitShape(lead)) { unitMask(i, 0.85, inlineValueSpan(i.box.text)); continue; }
      }
      // 句中的「戶別」「住戶」標籤後面接戶別（「已核對 戶別 B-12F-3」）
      const mid = UNIT_LABELS.map((term) => t.indexOf(term) >= 0 ? t.slice(t.indexOf(term) + term.length) : undefined).find((r) => r !== undefined && UNIT_LEAD.test(r));
      if (mid !== undefined && unitShape((UNIT_LEAD.exec(mid)?.[0] ?? '').replace(/^\s*[:：]?\s*/, ''))) { unitMask(i, 0.8); continue; }
      // (c) 明確的戶別形狀：整框或框裡的一段
      const sm = UNIT_STRONG_IN.exec(t);
      if (sm && unitShape(sm[0]) === 'strong') { unitMask(i, 0.75); continue; }
    }
    // (b) 標籤旁、標籤當欄頭的一欄
    for (const h of all) {
      if (!unitLabel(h)) continue;
      const v = valueFor(all, h, (c) => unitValue(c, h));
      if (v && unitValue(v, h)) unitMask(v, 0.8);
      let prevBottom = h.r.y + h.r.h;
      let misses = 0;
      for (const o of colBelowOf(all, h, 80)) {
        if (o.r.y - prevBottom > 4 * Math.max(o.r.h, h.r.h)) break;
        prevBottom = Math.max(prevBottom, o.r.y + o.r.h);
        if (unitValue(o, h)) { unitMask(o, 0.75); misses = 0; continue; }
        if (isAnyLabel(o) || unitLabel(o)) break;
        if (++misses >= 3) break;
      }
    }
  }
  if (NO_LABEL_RULES.Rn) {
    // (d) 弱形狀＋人名同框
    for (const i of all) {
      if (decided.get(i.box.id)?.action === 'mask' || i.placeholder) continue;
      if (unitWithName(i.box.text)) unitMask(i, 0.65);
    }
    const weakCell = (i: Info) => !i.placeholder && decided.get(i.box.id)?.action !== 'mask' && (unitShape(i.box.text) !== undefined || unitWithName(i.box.text) !== undefined);
    /** 同一欄（水平重疊、上下相鄰 ≤ 4 行高）的格子，o 的上方和下方各最多 20 格。 */
    const columnOf = (o: Info): Info[] => {
      const out: Info[] = [];
      for (const dir of [-1, 1]) {
        let edge = o;
        for (const q of dir < 0 ? colAboveOf(all, o, 20) : colBelowOf(all, o, 20)) {
          const gap = dir < 0 ? edge.r.y - (q.r.y + q.r.h) : q.r.y - (edge.r.y + edge.r.h);
          if (gap > 4 * Math.max(o.r.h, q.r.h)) break;
          out.push(q);
          edge = q;
        }
      }
      return out;
    };
    // (e) 同一欄已經有 2 格以上遮住的戶別
    for (const o of all) {
      if (!weakCell(o)) continue;
      if (columnOf(o).filter((q) => unitMasked.has(q.box.id)).length >= 2) unitMask(o, 0.6);
    }
    // (f) 整欄 3 格以上都是「樓層F-戶」（15F-2、11F-6）
    const floorUnit = (t: string) => /^[0-9lIO]{1,2}F[-‐–][0-9lIO]{1,2}$/.test(t.normalize('NFKC').trim()) && unitShape(t) === 'weak';
    for (const o of all) {
      if (!weakCell(o) || !floorUnit(o.box.text)) continue;
      if (columnOf(o).filter((q) => floorUnit(q.box.text) || unitMasked.has(q.box.id)).length >= 2) unitMask(o, 0.6);
    }
  }

  // 3j) 第七輪 Um（第六輪已知缺口第 3 項）：帳號和其他字同框，而且不是金額框（「wang_yt 交換器」「備註 tsai.jh」「Account wang_yt Admin」）。
  //     只認明確的帳號形狀（logUserAccount：帶點或底線的帳號、網域帳號、Q 的逗號形狀）；金額框由第 5 步的 O 處理。
  if (NO_LABEL_RULES.Um && NO_LABEL_RULES.U) {
    for (const i of all) {
      if (decided.has(i.box.id) || i.placeholder || i.amount || i.compact.length > 60) continue;
      const ws = i.box.text.normalize('NFKC').split(/\s+/).filter(Boolean);
      // OCR 吃掉所有空白（「Accountwang_ytAdmin」）：拿掉開頭的帳號標籤、在「小寫→大寫開頭的字」交界切開
      const umPieces = (t: string): string[] => {
        const pre = t.replace(/^(?:account|username|userid|user|login|帳號|使用者)[:：]?(?=[a-z])/i, '');
        // 只在拿掉了開頭的帳號標籤時才切大小寫交界（OCR 把 l 讀成 I 的「queue.fIush」不切）
        return pre === t ? [] : [pre, ...pre.split(/(?<=[a-z0-9])(?=[A-Z][a-z])/)];
      };
      const extra = ws.flatMap(umPieces);
      if (ws.length < 2 && extra.length === 0) continue;
      const toks = NO_LABEL_RULES.J ? [...ws, ...ws.flatMap((t) => gluedPieces(t)), ...extra] : [...ws, ...extra];
      // 只看 token 本身的帳號形狀（userToken 的嚴格版本：帶點或底線、網域帳號、Q 的逗號形狀）；不用 logUserAccount 的句首規則
      //（「Labor inspection已於…」的「inspection已」會被當成「帳號＋已」）
      if (toks.some((t) => userToken(t, false))) mask(i, 'account', REASON_CODES.ACCOUNT_PATTERN, 0.65);
    }
  }

  // v1 Fa：第 4 步多出來的值，explain 最後才套（只把 keep 改成 mask）
  const faLate = new Set<string>();
  // 4) 個資填寫頁 → 預遮所有輸入欄位的值
  const isPiiForm = detectPiiForm(all);
  if (isPiiForm) {
    for (const i of all) {
      if (!i.formLabel) continue;
      const v = valueFor(all, i);
      // 第六輪：只因 I、K 才成立的標籤，值的限制同第 3 步（避免把旁邊的表頭格當成輸入值）
      if (v && ((i.v33Label && !/\d/.test(v.box.text)) || (i.kLabel && !/^[\d*•●]{3,4}$/.test(v.box.text.normalize('NFKC').trim())) || (i.label7 && !r7Value(i.label7, v.box.text)))) continue;
      if (v && !v.placeholder && !(v.compact.length <= 8 && findTerm(v.box.text, FORM_CUES) !== undefined)) mask(v, 'input_field', REASON_CODES.FORM_PAGE_INPUT, 0.8);
    }
    for (const field of ctx.knownInputFields ?? []) {
      for (const i of all) if (inside(i.r, field) && !i.placeholder) mask(i, 'input_field', REASON_CODES.FORM_KNOWN_INPUT_FIELD, 0.9);
    }
  }
  // v1 Fa（PM 12-18 A 項）：(i) 填寫頁上 V1_FORM_FIELD_LABELS 的標籤也找值；(A2) 編輯型表單（取消／儲存＋≥ 2 個個資欄位、不是試算表）
  // 也當填寫頁，原本的表單標籤和新標籤都找值。值是 placeholder、說明文字、選項組（「男　女」「月繳方案　年繳方案」）時不遮。
  // 這裡不呼叫 mask()：結果寫進 faLate，explain 最後才把 keep 改成 mask，所以之前每一步的 decided 都和沒有 Fa 時相同。
  if (NO_LABEL_RULES.Fa && (isPiiForm || detectPiiFormA2(all))) {
    const labs = all.filter((i) => isAnyLabel(i) || i.faLabel);
    const valueOf = new Map(labs.map((l) => [l, valueFor(all, l)] as const));
    const asValue = new Set([...valueOf.values()]);
    for (const i of labs) {
      if (isPiiForm ? !i.faLabel : !(i.formLabel || i.faLabel)) continue;
      if (i.faLabel && (asValue.has(i) || faMenuRow(all, labs, i) || !faAligned(labs, i))) continue; // 自己是別的標籤的值（「方案」下面那排的「月繳方案」）、選單列的一項，或沒和任何標籤對齊
      if (FA_SECTION_RE.test(i.box.text.normalize('NFKC').trim())) continue; // 「Edit address」「新增地址」這類區塊標題、按鈕
      const v = valueOf.get(i);
      if (!v || v.placeholder || v.faLabel || faHint(v.box.text) || (v.compact.length <= 8 && (findTerm(v.box.text, FORM_CUES) !== undefined || findTerm(v.box.text, FORM_EDIT_CUES) !== undefined))) continue;
      if (faKeyOfPair(all, v)) continue; // 值的位置其實是另一組「鍵 值」的鍵（「小計 $1,160」「累計消費 12,000」）
      if (!/[\p{L}]/u.test(v.compact.replace(/[a-z]{1,2}$/, '')) && !/\d{4,}/.test(v.compact)) continue; // 只有 1–3 位數字或符號（「2」「✓」「914」）
      if (v.amount && !FA_MONEY_LABEL_RE.test(i.box.text)) continue; // 金額只跟金額類標籤（「申請金額」）走
      if (FA_SECTION_RE.test(v.box.text.normalize('NFKC').trim()) && v.compact.length <= 16) continue; // 「Upload new photo」「新增標籤」「修改收件資訊」
      if (i.formLabel && ((i.v33Label && !/\d/.test(v.box.text)) || (i.kLabel && !/^[\d*•●]{3,4}$/.test(v.box.text.normalize('NFKC').trim())) || (i.label7 && !r7Value(i.label7, v.box.text)))) continue;
      if (faOptionGroup(all, labs, v)) continue;
      faLate.add(v.box.id);
    }
  }

  // 5) 金額
  const financePage = all.some((i) => i.compact.length <= 20 && findTerm(i.box.text, ACCOUNT_CONTEXT_CUES) !== undefined);
  const medianFont = median(all.map((i) => i.box.fontPx));
  const headerRows = detectHeaderRows(all, medianFont);
  const assetPage = all.some((i) => i.compact.length <= 30 && findTerm(i.box.text, ASSET_PAGE_CUES) !== undefined);
  // v8.1.1 Csx：Cs 的「商店」不算「超商店號」「便利商店」「商店代號／編號」（超商繳費、取貨頁不是購物頁）。只會讓更少頁算商務頁，金額更少保留
  const commercePage = all.filter((i) => i.compact.length <= 40 && (findTerm(i.box.text, COMMERCE_PAGE_CUES) !== undefined || (NO_LABEL_RULES.Cs && (NO_LABEL_RULES.Csx ? CSX_STORE_RE.test(i.compact) : i.compact.includes('商店'))))).length >= 2;
  // 第六輪 O（PM 2026-12-15，fail-open 外露）：金額分支要把框判成「不遮」時，框裡其他 token 若是明確的帳號、證號、電話或 email，改成遮。
  // 例：OCR 把相鄰的欄合成一框（「8517.62.00 wang_yt」「NT$1,200 tsai.jh」）。只增加遮蔽；只看 token 本身：帳號形狀（U 的 logUserAccount）、
  // 手機、email、證號。
  const residueHit = (i: Info): PatternHit | undefined => {
    if (!NO_LABEL_RULES.O) return undefined;
    const ws = i.box.text.normalize('NFKC').split(/\s+/).filter(Boolean);
    // 第六輪 J：OCR 吃掉窄空白時，token 也在字元類別的交界切開（「8471.30.00tsai,jh」→ 8471.30.00、tsai,jh）
    const toks = NO_LABEL_RULES.J ? [...ws, ...ws.flatMap((t) => gluedPieces(t))] : ws;
    if (toks.length < 2) return undefined;
    for (const t of toks) {
      if (NO_LABEL_RULES.U && logUserAccount(t)) return { kind: 'account', reason: 'ACCOUNT_PATTERN' };
      const p = detectPattern(t);
      // 帳號只認 logUserAccount 的帳號形狀：token 層級的帳號樣式太寬（month4.5、price86.94 這類黏著的金額也會中）；框裡的帳號號碼第 2 步已經整框比對過
      if (p && (p.kind === 'phone' || p.kind === 'email' || p.kind === 'id')) return p;
    }
    return undefined;
  };
  for (const i of all) {
    if (!i.amount || decided.has(i.box.id)) continue;
    const v = classifyAmount(all, i, financePage, medianFont, headerRows, commercePage, assetPage);
    if (v.sem === 'balance') mask(i, 'balance', v.reason, v.confidence, 'balance');
    else if (v.sem === 'unknown') mask(i, 'unknown_sensitive', v.reason, v.confidence, 'unknown');
    else {
      const r = residueHit(i);
      if (r) mask(i, PATTERN_CATEGORY[r.kind], REASON_CODES.FREE_TEXT_PII, 0.7);
      else keep(i, v.reason, v.confidence, 'other_amount');
    }
  }

  for (const i of all) keep(i, KEEP_REASONS.NO_RULE, 0.5);
  // 第八輪 Vs（v8 修正，PM 2026-12-16：結構上只加遮）：所有規則都判完以後，判成 keep 的框如果整框是 VIN 的值，才改成 mask。
  // 不經過 detectPattern（i.pattern 不變），所以不影響任何規則、標籤、欄頭、表格、通知與 boxRole 的推導，也不會把任何 mask 變成 keep。
  if (NO_LABEL_RULES.Vs) {
    for (const i of all) {
      if (decided.get(i.box.id)?.action === 'keep' && vinStandalone(i.box.text)) {
        decided.set(i.box.id, { boxId: i.box.id, action: 'mask', category: 'account', reason: REASON_CODES.ACCOUNT_SHAPE, confidence: 0.6 });
      }
    }
  }
  // v8.1 R-d（3g，PM 2026-12-16，只加遮）：所有規則與 Vs 都判完以後，判成 keep 的框（含沒有任何規則命中、最後補成 NO_RULE 的框）
  // 如果框的中間有欄位標籤、後面接該欄位的值，就改成 mask，只遮值的 span。不改 Info，所以不影響任何規則、標籤、欄頭、表格與通知的推導；
  // 已經是 mask 的框不動（mask 不會變成 keep，也不會改 reason／span）。
  const rdMasked = new Set<string>();
  if (NO_LABEL_RULES.Rd) {
    for (const i of all) {
      if (decided.get(i.box.id)?.action !== 'keep') continue;
      const h = inlineAnywhere(i.box);
      if (!h) continue;
      const d: RawDecision = { boxId: i.box.id, action: 'mask', category: PII_FIELD_CATEGORY[h.field], reason: PII_FIELD_REASON[h.field], confidence: 0.85 };
      // PM 12-17：span 不能比 main（Lg 整框遮）小 → Lg 會判的框整框遮
      if (h.span && !(NO_LABEL_RULES.Lg && lgGluedValue(i.box.text))) d.span = h.span;
      decided.set(i.box.id, d);
      rdMasked.add(i.box.id);
    }
  }
  // Rv：判成 keep 的框，或 3g 剛加遮而且有 span 的框（「客戶 王小明 通報人 劉怡」：span 取聯集）
  const addTail = (i: Info, start: number, end: number, mk: () => RawDecision): void => {
    const cur = decided.get(i.box.id);
    const aligned = i.box.text.normalize('NFKC').length === i.box.text.length && (!NO_LABEL_RULES.Na || nfkcAligned(i.box.text));
    if (cur?.action === 'keep') {
      const d = mk();
      if (aligned) d.span = { start, end };
      decided.set(i.box.id, d);
    } else if (cur && rdMasked.has(i.box.id) && cur.span) {
      if (aligned) cur.span = { start: Math.min(cur.span.start, start), end: Math.max(cur.span.end, end) };
      else delete cur.span;
    }
  };
  if (NO_LABEL_RULES.Rd && NO_LABEL_RULES.Rv) {
    for (const i of all) {
      const a = decided.get(i.box.id)?.action;
      if (!(a === 'keep' || rdMasked.has(i.box.id))) continue;
      const n = i.box.text.normalize('NFKC');
      const t = valueTail(n);
      if (!t) continue;
      let end = n.length;
      while (end > t.start && /\s/.test(n[end - 1] as string)) end--;
      addTail(i, t.start, end, () => ({ boxId: i.box.id, action: 'mask', category: PII_FIELD_CATEGORY[t.field], reason: t.reason, confidence: 0.8 }));
    }
  }

  // v8e hotfix Cp（PM 12-17，只加遮）：聊天預覽「人名：訊息」，只改仍是 keep 的框，整框遮、不給 span
  if (NO_LABEL_RULES.Cp) {
    for (const i of all) {
      if (decided.get(i.box.id)?.action !== 'keep' || !chatPreviewNameCp(i.box.text)) continue;
      decided.set(i.box.id, { boxId: i.box.id, action: 'mask', category: 'personal_info', reason: REASON_CODES.NAME_PATTERN, confidence: 0.6 });
    }
  }
  // 第八輪 boxRole（PM 2026-12-16，ADR-015 B）：保守地分出「標籤」與「欄頭」，其餘都是 content。
  const headerCells = new Set(headerRowsEarly.flatMap((r) => r.cells));
  const valueLike = (i: Info): boolean => {
    const t = i.box.text.normalize('NFKC');
    const bare = t.replace(/[\s:：*＊]+$/, '').replace(/^[\s*＊]+/, '');
    return /\d/.test(t) || /@/.test(t) || i.pattern !== undefined || i.amount !== undefined || i.inlinePii !== undefined || i.placeholder ||
      i.compact.length === 0 || i.compact.length > 16 || looksLikeName(bare) || containsEmbeddedName(t) || containsSecret(t) || logUserAccount(t) ||
      /[A-Za-z][._\\,][A-Za-z]/.test(t) || /^[a-z]{3,12}$/.test(bare);
  };
  // 只認「整框就是一個已知的標籤詞」（去掉頭尾的冒號、星號）；含有標籤詞的句子或值（「電話聯繫」「賴詩家 生日」「性別女」「Missed call · mobile」）
  // 都是 content。欄頭也一樣：表頭偵測會把名單列當成欄頭（tune 集 z1、z2 量到），所以欄頭的字也要是已知的詞。
  // 和標籤詞同字的值（「ID type: ｜ Passport」「與申請人關係 ／ 配偶」「分類： ｜ 常客」）：同一列左邊（16 個框高內）有標籤、
  // 或正上方（2.5 個框高內）有標籤 → 這一框是值。寧可把真的標籤當成 content（fail-closed 時多遮），不要把值當成標籤。
  const labelish = (i: Info): boolean => i.formLabel || (i.piiLabel !== undefined && !i.lxOnly);
  const valueOfLabel = (i: Info): boolean => {
    const h = i.r.h;
    for (const j of all) {
      if (j === i || !labelish(j)) continue;
      const sameRow = Math.abs(j.cy - i.cy) < 0.5 * Math.max(h, j.r.h) && j.r.x + j.r.w <= i.r.x + 2 && i.r.x - (j.r.x + j.r.w) < 16 * h;
      if (sameRow && !(headerCells.has(i) && headerCells.has(j))) return true;
      const ov = Math.min(i.r.x + i.r.w, j.r.x + j.r.w) - Math.max(i.r.x, j.r.x);
      if (j.r.y + j.r.h <= i.r.y + 2 && i.r.y - (j.r.y + j.r.h) < 2.5 * h && ov > 0) return true;
    }
    return false;
  };
  // 欄頭：表頭列裡至少還有另一格也是已知的欄頭詞（試算表的資料列、公式列「H3｜fx｜電話」不算表頭）
  const headerOk = (i: Info): boolean => {
    const row = headerRowsEarly.find((r) => r.cells.includes(i));
    return row !== undefined && row.cells.some((c) => c !== i && ROLE_HEADER_VOCAB.has(roleKey(c)));
  };
  const roleKey = (i: Info): string => i.compact.replace(/[:*＊]+$/, '').replace(/^[*＊]+/, '');
  const roleOf = (i: Info, d: RawDecision): BoxRole => {
    if (d.action === 'mask' || valueLike(i)) return 'content';
    if (notif.has(i.box.id)) return 'content'; // 通知裡的字（標題「簡訊驗證碼」「Verification code」）都是通知內容
    if (/(?:…|\.{3})\s*$/.test(i.box.text)) return 'content'; // 截斷的字（「MRN…」）看不出全文
    const key = roleKey(i);
    // 也常是選項值或通知標題的標籤詞（聯絡方式「電話」、關係「配偶」、證件類型「Passport」、學歷「Education」、客戶分類「常客」）：要有冒號或星號標記才算
    if (ROLE_AMBIGUOUS_WORDS.has(key) && !/[:：]\s*$|^\s*[*＊]|[*＊]\s*$/.test(i.box.text)) return 'content';
    if (headerCells.has(i)) {
      // PM 裁定（2026-12-16，ADR-015）：帳號與憑證類的欄頭不保留（fail-closed 時多遮幾格欄頭，換 0 外露）
      if (i.piiLabel === 'account' || i.piiLabel === 'password' || ROLE_CREDENTIAL_WORDS.has(key)) return 'content';
      return ROLE_HEADER_VOCAB.has(key) && headerOk(i) ? 'header' : 'content';
    }
    if (!ROLE_LABEL_VOCAB.has(key) || valueOfLabel(i)) return 'content';
    return 'label';
  };
  // v8e hotfix Lv（QA 12-16 22:4x，只加遮）：仍是 keep、而且有簡體詞或異體字的框，換成繁體後，換字才出現的標籤或值形狀成立時，再判一次；
  // 會遮就整框遮（reason、category 照換字後的判定，不給 span）。已遮的框不動
  if (NO_LABEL_RULES.Lv) {
    // 需要再判的框一起送進一次 explain（核心審查 12-16 22:5x 的效能：逐框呼叫每次 0.2～0.5 ms），座標照舊。
    // 已知限制：單獨的標籤框不送（lvTrigger），所以標籤和值分在兩個框（「户别」＋「9F-1」）不在範圍內
    const batch: TextBox[] = [];
    const orig = new Map<string, string>();
    for (const i of all) {
      if (decided.get(i.box.id)?.action !== 'keep') continue;
      const folded = lvFold(i.box.text);
      if (folded === i.box.text) continue;
      const trig = lvTrigger(i.box.text, folded);
      if (!trig) continue;
      if (trig !== 'explain') {
        // v8.1：和第 2 段的 NAME_PATTERN 相同的條件（金額框不算；Nf：四字、單姓、沒有人名情境的不算，「连接设备」「陈列商品」）
        if (trig === 'name' && (i.amount || (NO_LABEL_RULES.Nf && fourCharSingleSurname(folded) && !nfCue(i)) || (commonWordNotName(folded) && !nameCueV81(i)))) continue;
        // 換到簡體姓氏後才成立的人名（「陈大文」「收件人陈大文」）：直接遮，和繁體時的 NAME_PATTERN／LABEL_ADJ_NAME 相同
        decided.set(i.box.id, { boxId: i.box.id, action: 'mask', category: PII_FIELD_CATEGORY[trig], reason: trig === 'name' && !lgGluedValue(folded) ? REASON_CODES.NAME_PATTERN : PII_FIELD_REASON[trig], confidence: 0.7 });
        continue;
      }
      orig.set(`${i.box.id}#lv`, i.box.id);
      batch.push({ ...i.box, id: `${i.box.id}#lv`, text: folded });
    }
    if (batch.length) for (const alt of explain(batch, ctx).decisions) {
      if (alt.action !== 'mask' || !alt.category) continue;
      const id = orig.get(alt.boxId);
      if (id !== undefined && decided.get(id)?.action === 'keep') decided.set(id, { boxId: id, action: 'mask', category: alt.category, reason: alt.reason, confidence: Math.min(0.8, alt.confidence ?? 0.8) });
    }
  }
  // v8.1／v8e hotfix Lg（PM 12-16 22:4x，只加遮）：所有規則判完以後仍是 keep 的框，開頭是人名標籤、後面緊接人名形狀的字（OCR 吃掉空白的
  //「姓名林美華」、英文的「Name Iris Okafor Note: none」「NameMaryLee」），或地址、生日標籤黏著值（「地址台北市信義區松仁路」「DOB1990-03-28」）→ 整框遮，不給 span；已遮的框不動（不改 reason、category、span）
  // v8.1 Du（PM 12-17 裁定）：里程表、體重的欄位值（正上方或同列左邊是「里程」「Mileage」「Odometer」「體重」「Weight」標籤）照 v8e 當不明金額遮。
  // 其他地方的距離（保養紀錄的里程、地圖的 3.2 km）照 Du 不當金額
  if (NO_LABEL_RULES.Du) {
    const DU_FIELD_LABEL_RE = /^(?:目前|現在|當前|車輛|總)?(?:里程數?|公里數)$|^(?:current\s+)?(?:mileage|odometer)(?:\s*\(km\))?$|^(?:體重|体重|body\s*weight|weight)(?:\s*\((?:kg|公斤)\))?$/i;
    for (const i of all) {
      if (decided.get(i.box.id)?.action !== 'keep' || !/^\s*\d[\d,，.\s]*\s?(?:km|公里|kg|公斤)\s*$/i.test(i.box.text.normalize('NFKC'))) continue;
      const h = i.r.h;
      const lab = above(all, i, 2.5 * h + 12).filter((o) => Math.abs(o.r.x - i.r.x) <= 2 * h)[0] ?? leftOf(all, i, Math.max(8 * h, 120))[0];
      if (lab && DU_FIELD_LABEL_RE.test(lab.box.text.normalize('NFKC').replace(/[\s:：*＊]+$/, '').trim())) mask(i, 'unknown_sensitive', REASON_CODES.UNKNOWN_AMOUNT_DEFAULT_MASK, 0.3, 'unknown');
    }
  }
  // v8.1 Ns 補償（PM 12-17，只加遮）：標籤和值中間隔著只有標點的框（「WiFi 密碼」｜「:」｜「tzuhan_…」，上下或左右排列）。
  // v8e 靠「:」當通知種子碰巧把值遮掉；Ns 拿掉這個種子後，這裡跳過標點框找個資標籤。只改仍是 keep 的框，整框遮。
  if (NO_LABEL_RULES.Ns) {
    const punct = (o: Info | undefined): o is Info => !!o && o.compact === '' && !/[*＊]/.test(o.box.text);
    for (const i of all) {
      if (decided.get(i.box.id)?.action !== 'keep' || i.compact === '' || i.placeholder || i.piiLabel !== undefined || i.formLabel) continue;
      const h = i.r.h;
      const up = above(all, i, 2.5 * h + 12)[0];
      const lf = leftOf(all, i, 4 * h)[0];
      const lab = punct(up) ? above(all, up, 2.5 * up.r.h + 12).filter((o) => o !== i)[0] : punct(lf) ? leftOf(all, lf, 4 * h)[0] : undefined;
      const f = lab?.piiLabel;
      if (!f) continue;
      decided.set(i.box.id, { boxId: i.box.id, action: 'mask', category: PII_FIELD_CATEGORY[f], reason: PII_FIELD_REASON[f], confidence: 0.75 });
    }
  }
  if (NO_LABEL_RULES.Lg) {
    for (const i of all) {
      if (decided.get(i.box.id)?.action !== 'keep') continue;
      if (isPlaceholder(i.box.text) || isExamplePlaceholder(i.box.text)) continue;
      const f = lgGluedValue(i.box.text);
      if (f) decided.set(i.box.id, { boxId: i.box.id, action: 'mask', category: PII_FIELD_CATEGORY[f], reason: PII_FIELD_REASON[f], confidence: 0.8 });
    }
  }
  // v8e hotfix Nh（PM 12-17，只加遮）：以下只改仍是 keep 的框，整框遮、不給 span；已遮的框不動（和 Lg 一樣）
  const nuHeaders = new Set<string>(); // Nu 卡片的標頭（Ns2 的 S1 用）
  let nhIdsAll = new Set<string>(); // v8.2.2 Ncx：疊放續接的種子也從 Nh／Nu 卡片裡找
  const nuIdsAll = new Set<string>();
  let nuDone: ((id: string) => boolean) | undefined;
  if (NO_LABEL_RULES.Nh) {
    // (1) 通知標頭（原本的偵測判成 meta）裡有帳號 token（「wei.447 · now」「LINE · wei.447 · now」）→ 當通知內文遮。
    //     放在最後而不是改角色指派：標頭被電話、網址等規則遮過的（「Phone303.555.0154」）不改 reason
    for (const [id, role] of notif) {
      const i = byId.get(id) as Info;
      if (role !== 'meta' || decided.get(id)?.action !== 'keep' || !hasAccountToken(i)) continue;
      const inRegion = ctx.notificationRegions?.some((r) => inside(i.r, r)) ?? false;
      decided.set(id, { boxId: id, action: 'mask', category: 'notification_text', reason: inRegion ? REASON_CODES.NOTIF_REGION_TEXT : REASON_CODES.NOTIF_TEXT, confidence: 0.9 });
    }
    // (3) 合併標頭「App 或網域＋時間片語」的卡片
    const nhIds = detectNotificationsNh(all, ctx, notif, niFailedNh);
    nhIdsAll = nhIds;
    for (const id of nhIds) {
      if (decided.get(id)?.action !== 'keep') continue;
      decided.set(id, { boxId: id, action: 'mask', category: 'notification_text', reason: REASON_CODES.NOTIF_TEXT, confidence: 0.9 });
    }
    // (4) Nu：未知 App 的通知卡片（「範例通訊·剛剛」｜「志強」｜訊息）
    nuDone = (id) => notif.has(id) || nhIds.has(id);
    for (const id of detectNotificationsNu(all, ctx, nuDone, nuHeaders, niFailedNu)) {
      nuIdsAll.add(id);
      if (decided.get(id)?.action !== 'keep') continue;
      decided.set(id, { boxId: id, action: 'mask', category: 'notification_text', reason: REASON_CODES.NOTIF_TEXT, confidence: 0.9 });
    }
    // (2) 帳號或人名和時間同框（「chen.0912 · 下午 3:12」「王小明 · 2小時前」「歐陽小明 · 3 分鐘前」）
    for (const i of all) {
      if (decided.get(i.box.id)?.action !== 'keep') continue;
      const toks = notifTokensNh(i);
      const tail = timeTailNh(i);
      // 名稱部分：尾端時間片語前面的 1–3 個 token（標頭的形狀）
      const head = tail && tail.head.length >= 1 && tail.head.length <= 3 && compact(tail.head.join('')).length <= 20 ? tail.head : [];
      // 帳號：和單獨一框遮的同一個判斷（要有「.」「_」，排除版本號）。OCR 吃掉帳號的點（tsai.jh5 → tsaijh5）的「小寫字母＋數字」不收：
      // 通知以外的「iphone15 · now」「windows11 · 10:32」「room101 · 下午 3:12」是產品名、房號（核心 12-17 審查、PM 裁定）；
      // 通知卡片裡的框在 (1)(3) 已經遮了，這種標頭本身不當種子（左上角的 tsaijh5 移到 (4)）
      if ((toks.length >= 2 && toks.some(isNotifTimeNh) && toks.some(isAccountTokenNh)) || head.some(isAccountTokenNh))
        decided.set(i.box.id, { boxId: i.box.id, action: 'mask', category: 'account', reason: REASON_CODES.ACCOUNT_PATTERN, confidence: 0.65 });
      else if (head.some(nameTokenNh) || (head.length > 1 && /^[A-Za-z]/.test(head[0] as string) && looksLikeName(head.join(' '))))
        decided.set(i.box.id, { boxId: i.box.id, action: 'mask', category: 'personal_info', reason: REASON_CODES.NAME_PATTERN, confidence: 0.6 });
    }
  }
  // v8.2.1 Ni 後處理（v821f）：通知標頭列有 App 圖示框時卡片的左緣被圖示拉走、卡片不成立。上面三條路徑都在不重試的狀態下跑完（和 v8.2 逐框相同），
  // 這裡只拿第一次不成立的種子打開 Ni 重試，重試才成立的卡片：內文和非 meta 的標頭仍是 keep 的才遮（圖示本身不遮）。只會把 keep 改成 mask。
  // v8.2.2 Ncx 第二輪多出來的框：不在這裡套，延到 explain 最後（Sw 之後）才把仍是 keep 的改成 mask（核心 12-17 審查，見最後）
  const ncxLate = new Set<string>();
  // v8.2.3 NiLate：第一輪的加遮也延後（見 text.ts）
  const niAdd = new Set<string>();
  if (NO_LABEL_RULES.Ni) {
    const add = niAdd;
    // v8.2.2 U（核心 12-17 審查、PM 裁定）：Ncx 放寬內文列以後，卡片會多讀幾行，多讀到的行可能讓原本成立的卡片整張被拒
    // （寬度 > 560、Nu 的導覽詞、欄位標籤、時間列、狀態列，續接／Nit 的導覽詞）。所以整段後處理跑兩次：第一輪 ncxOn = false，
    // 逐框等於 v8.2.1 hc，照舊在這裡套；第二輪 ncxOn = true，結果寫進 ncxLate，到 explain 最後才套（後面的 Dl 補償會讀鄰居的 category，
    // 提早套會改變它的結果）。所以最後那段之前每一步的 decided 都和 hc 逐框相同，最後那段只把 keep 改成 mask：結構上只加遮。
    const niPass = (out: Set<string>): void => {
      for (const seed of niFailed) {
        if (notif.has(seed.box.id)) continue; // 種子後來被別張卡片收進去了
        const card = notifCard(all, seed, isNotifMeta);
        if (!card?.ni) continue;
        for (const m of card.header) if (!isNotifMeta(m)) out.add(m.box.id);
        for (const m of card.body) out.add(m.box.id);
      }
      if (NO_LABEL_RULES.Nh && nuDone) {
        for (const id of detectNotificationsNh(all, ctx, notif, undefined, niFailedNh)) out.add(id);
        for (const id of detectNotificationsNu(all, ctx, nuDone, undefined, undefined, niFailedNu)) out.add(id);
      }
      // v821g（QA 12-17 第 7 頁，A、B 都有）：疊放的卡片間距小時，上一張卡片的內文（最多 4 行）把下一張卡片的標頭吸進去，下一張卡片自己的
      // 最後一行內文超出 4 行而外露（「晚餐要吃什麼」）。原本路徑卡片內文裡的標頭形狀框（App／網域＋時間、合併標頭、未知 App＋時間）當新的種子，
      // 找它下面左緣對齊的內文，到下一個標頭形狀的列為止（不吸下一張卡片的圖示和標頭）。這個框已經在被接受的卡片裡，所以不做時間欄檢查。只加遮。
      const hdrShape = (o: Info): boolean => o.compact.length <= 24 && (isNotifMeta(o) || isMergedHeaderNh(o) || unknownHeaderNu(o));
      // v821h（gate11g 12-17 20:30）：新種子要是完整的標頭：App／網域或未知 App ＋時間在同一框，或已知 App 的框＋同列只有時間的框。
      // 只有時間（「Yesterday」「昨天」「剛剛」）、只有 App 形狀的詞（「System」「Reminders」「LINE Pay」）、只有符號（「--」「**** ****」）的框不當種子：
      // 它們在表格欄、留言串、信件簽名、設定頁裡，會讓原本就誤成立的卡片往下延伸（gate11g 的 43 個非敏感多遮）。停止條件照舊用 hdrShape。
      const clockLikeC = (o: Info): boolean => NOTIF_TIME_RE.test(o.compact) || /^(?:上午|下午|am|pm)?\s*\d{1,2}[:：]\d{2}$/i.test(o.box.text.normalize('NFKC').trim());
      const fullHdr = (o: Info): boolean => o.compact.length <= 24 && (unknownHeaderNu(o) || isMergedHeaderNh(o) || (isNotifMeta(o) && hasAppNh(o) && (hasTimeNh(o) || all.some((t) => t !== o && sameRow(o, t) && Math.abs(t.cx - o.cx) <= 320 && isNotifMeta(t) && !hasAppNh(t) && clockLikeC(t)))));
      // v8.2.2 Ncx（QA 12-17 第 7 頁新版面 FI k40）：上一張卡片在第一輪就由 Nh 成立，把下一張卡片的標頭吸進 4 行內文，Nu 看到它已在卡片裡就跳過，
      // 最後一行內文外露。所以種子也從 Nh／Nu 卡片和上面重試加遮的框裡找（同樣要是完整標頭、上方有卡片間距）。
      const contSeeds: Info[] = [];
      for (const [id, role] of notif) if (role === 'text') contSeeds.push(byId.get(id) as Info);
      if (ncxOn) for (const id of new Set([...nhIdsAll, ...nuIdsAll, ...add, ...ncxLate])) if (!notif.has(id)) contSeeds.push(byId.get(id) as Info);
      for (const h of contSeeds) {
        if (!fullHdr(h)) continue;
        // 下一張卡片的標頭上方有卡片間距（QA 第 7 頁 26px ≈ 1.1 行、mislabel-5 36px ≈ 1.5 行）；卡片內文行距只有 3–6px。
        // 內文本身剛好是標頭形狀（「會議 · 下午 3:00」）、上方是正常行距的不當新種子（核心 12-17 審查）。
        const aboveB = all.filter((o) => o !== h && Math.abs(o.r.x - h.r.x) <= 14 && o.r.y + o.r.h <= h.r.y + 2 && h.r.y - (o.r.y + o.r.h) <= 2 * h.r.h).reduce((m, o) => Math.max(m, o.r.y + o.r.h), -Infinity);
        if (aboveB === -Infinity || h.r.y - aboveB < 0.6 * h.r.h) continue;
        let hrow = all.filter((o) => sameRow(h, o) && Math.abs(o.cx - h.cx) <= 320);
        let hskip: Set<Info> | undefined;
        if (ncxOn) {
          // v8.2.2 Ncx：標頭列左邊緊貼的 App 圖示（「K」）會把左緣拉走、內文對不齊：去掉並當 skip（同 Ni 第二步的條件；圖示本身不遮）
          const lefts = hrow.filter((o) => o !== h && o.r.x + o.r.w <= h.r.x + 2);
          const icon = lefts.length === 1 ? lefts[0] as Info : undefined;
          if (icon && iconLikeNi(icon, h) && h.r.x - (icon.r.x + icon.r.w) <= Math.max(24, 1.5 * icon.r.h, 1.2 * h.r.h)) { hrow = hrow.filter((o) => o !== icon); hskip = new Set([icon]); }
        }
        const c = notifCardFrom(all, h, isNotifMeta, 0, hrow, hskip);
        if (!c) continue;
        // 側欄、導覽列（「總覽」「匯出資料」）不是通知內文（同 Nu X3）：整張不收
        if (c.body.some((m) => navWordNu(m.box.text))) continue;
        // 到下一張卡片的標頭列為止：標頭形狀的框，或拆開的標頭（「ExampleMail」｜「10:32」：同列有只有時間的框）
        const timeLike = (o: Info): boolean => NOTIF_TIME_RE.test(o.compact) || /^(?:上午|下午|am|pm)?\s*\d{1,2}[:：]\d{2}$/i.test(o.box.text.normalize('NFKC').trim());
        const stop = c.body.filter((m) => hdrShape(m) || c.body.some((o) => sameRow(m, o) && timeLike(o))).sort((p, q) => p.r.y - q.r.y)[0];
        for (const m of c.body) if (!stop || (m.r.y < stop.r.y && !sameRow(m, stop))) out.add(m.box.id);
      }
      // v8.2.2 候選 Nit（PM 12-17 裁定 (b')，QA 建議）：頂端 3% 帶（選單列）的種子原本不收。全螢幕 App（選單列隱藏）、分頁擷取裡網頁自己的 toast
      // 可能貼近頂端（標頭 y 20–30）。只收：(i) 'icon'：標頭左邊緊貼著圖示（Ni 重試才成立的卡片）；'any'：不要求圖示；
      // (ii) 標頭同時有 App 名稱或網域和時間（只有時鐘「週四 19:35」「19:35」的選單列不算）；(iii) 下面有左緣對齊的內文。只加遮。
      if (NO_LABEL_RULES.Nit) {
        const Wt = ctx.frameWidth, Ht = ctx.frameHeight;
        const metaT = (o: Info): boolean => isNotifMeta(o) || isMergedHeaderNh(o);
        for (const seed of all) {
          if (seed.r.y >= 0.03 * Ht || seed.r.x < 0.55 * Wt || seed.compact.length > 24 || notif.has(seed.box.id) || !metaT(seed) || !hasAppNh(seed) || !hasTimeNh(seed)) continue;
          const card = notifCard(all, seed, metaT, isNotifMeta(seed) ? 4 : 2.5);
          if (!card || (NO_LABEL_RULES.Nit === 'icon' && !card.ni) || card.body.length === 0) continue;
          if (card.body.some((m) => navWordNu(m.box.text))) continue;
          // 內文到下一張卡片的標頭列為止（同疊放續接）
          const timeLikeT = (o: Info): boolean => NOTIF_TIME_RE.test(o.compact) || /^(?:上午|下午|am|pm)?\s*\d{1,2}[:：]\d{2}$/i.test(o.box.text.normalize('NFKC').trim());
          const stopT = card.body.filter((m) => hdrShape(m) || card.body.some((o) => sameRow(m, o) && timeLikeT(o))).sort((p, q) => p.r.y - q.r.y)[0];
          const bodyT = card.body.filter((m) => !stopT || (m.r.y < stopT.r.y && !sameRow(m, stopT)));
          if (bodyT.length === 0) continue;
          for (const m of card.header) if (!metaT(m)) out.add(m.box.id);
          for (const m of bodyT) out.add(m.box.id);
        }
      }
    };
    niRetry = true;
    try {
      ncxOn = false;
      niPass(add);
      if (NO_LABEL_RULES.Ncx) {
        ncxOn = true;
        niPass(ncxLate);
        // v8.2.2 Ncx2：第三輪只多了 2 框列的例外，結果一樣寫進 ncxLate（延後套用）；第二輪照舊，所以 ncxLate ⊇ v822c 的 ncxLate
        if (NO_LABEL_RULES.Ncx2) {
          ncx2On = true;
          niPass(ncxLate);
        }
      }
    } finally {
      niRetry = false;
      ncxOn = false;
      ncx2On = false;
    }
    if (!NO_LABEL_RULES.NiLate) {
      for (const id of add) {
        if (decided.get(id)?.action !== 'keep') continue;
        decided.set(id, { boxId: id, action: 'mask', category: 'notification_text', reason: REASON_CODES.NOTIF_TEXT, confidence: 0.9 });
      }
    }
  }
  // v8e hotfix Ns2（PM 12-17，只加遮）：結構上確定是人的清單或通知時，2–3 字姓氏開頭的人名形狀不套常用詞表（Nh／Cp 的詞表會漏掉
  // 剛好是常用詞的真名：鍾情、田野、沈默、楊梅、溫柔）。標籤詞、星期照舊排除；單獨一行的照舊不遮。
  //   S1：Nu 卡片的標頭「X · 時間」；
  //   S2：聊天清單，≥ 2 行左緣對齊的「X：訊息」（相鄰間距 ≤ 4.5 行），而且 (b) 這一行和另一行同列右邊有時間（規格表、設定頁沒有時間欄）；
  //   S3：動態標頭，≥ 2 個左緣對齊的「X · 時間」（間距 ≤ 12 行、下面接內文），而且 (a) 清單裡另一個 X 是明確的人名，或 (c) 下面接的內文是文字
//       （不是數字、不是另一個「X · 時間」）。
  //   規格表「高度：120cm／寬度：80cm」沒有 (b)；「最近瀏覽：馬克杯 · 2分鐘前／高跟鞋 · 昨天」沒有 (a)，下一行也不是內文，不遮。
  if (NO_LABEL_RULES.Ns2) {
    const ns2Memo = <V>(fn: (i: Info) => V): ((i: Info) => V) => { const m = new Map<Info, V>(); return (i) => { if (m.has(i)) return m.get(i) as V; const v = fn(i); m.set(i, v); return v; }; };
    const cpHead = ns2Memo((i: Info): string | undefined => { const m = CP_PREVIEW_RE.exec(i.box.text.normalize('NFKC')); return m ? (m[1] as string).trim() : undefined; });
    const notLabel = (h: string): boolean => piiFieldOf(h) === undefined && findTerm(h, GENERIC_FORM_LABELS) === undefined && !/^[周週][一二三四五六日末]$/.test(h);
    const relaxed = (h: string): boolean => surnameNameShape(h) && notLabel(h);
    const clear = (h: string): boolean => nameTokenNh(h) && !NH_COMMON_2.has(h) && !NH_COMMON_EXTRA.has(h) && !CP_COMMON.has(h) && notLabel(h);
    const timeOnly = (o: Info): boolean => { const tl = timeTailNh(o); return !!tl && tl.head.length === 0; };
    const timeRight = ns2Memo((i: Info): boolean => rowCands(all, i).some((o) => o !== i && sameRow(i, o) && o.r.x > i.r.x + i.r.w && o.r.x - (i.r.x + i.r.w) <= Math.max(640, 32 * i.r.h) && timeOnly(o)));
    const headOf = ns2Memo((i: Info): string | undefined => { const tl = timeTailNh(i); return tl && tl.head.length === 1 ? (tl.head[0] as string).normalize('NFKC').trim() : undefined; });
    // 清單：seed 出發、沿有向邊 s→o「左緣對齊（|Δx| ≤ max(4, 0.5·s.h)）且相鄰（|Δcy| ≤ gap·s.h）」可達的框（含 seed）。
    // 呼叫端只問「可達集合裡有沒有 seed 以外、符合 want 的框」。原本每個種子整池掃描＋out.includes，長的左緣對齊清單整頁 O(n³)（810 框的規格表 +5 s）。
    // 做法（結果相同）：邊用 cy 排序＋二分搜尋找候選（多留 1px，再套原條件）；Tarjan 求強連通分量（輸出順序：後繼分量先出），
    // 每個分量記「可達的符合框，最多 2 個不同的」；seed 的答案＝自己分量的記錄裡有 seed 以外的框。整體 O(框＋邊)。
    const chainOf = (pool: Info[], gap: number) => {
      const edge = (s: Info, o: Info): boolean => Math.abs(o.r.x - s.r.x) <= Math.max(4, 0.5 * s.r.h) && Math.abs(o.cy - s.cy) <= gap * s.r.h;
      const ok = pool.every((o) => Number.isFinite(o.cy) && Math.abs(o.cy) < 1e7);
      const byCy = ok ? [...pool].sort((p, q) => p.cy - q.cy) : pool;
      const lower = (v: number): number => { let lo = 0, hi = byCy.length; while (lo < hi) { const m = (lo + hi) >> 1; if ((byCy[m] as Info).cy < v) lo = m + 1; else hi = m; } return lo; };
      const succ = new Map<Info, Info[]>();
      for (const p of pool) {
        const a: Info[] = [];
        const g = gap * p.r.h;
        if (!ok || !Number.isFinite(g) || g > 1e7) { for (const o of pool) if (o !== p && edge(p, o)) a.push(o); }
        else if (g >= 0) for (let j = lower(p.cy - g - 1); j < byCy.length && (byCy[j] as Info).cy <= p.cy + g + 1; j++) { const o = byCy[j] as Info; if (o !== p && edge(p, o)) a.push(o); }
        succ.set(p, a);
      }
      const idx = new Map<Info, number>(), low = new Map<Info, number>(), onSt = new Set<Info>(), st: Info[] = [];
      const comp = new Map<Info, number>(), comps: Info[][] = [];
      let n = 0;
      const open = (v: Info): void => { idx.set(v, n); low.set(v, n); n++; st.push(v); onSt.add(v); };
      for (const root of pool) {
        if (idx.has(root)) continue;
        open(root);
        const work: [Info, number][] = [[root, 0]];
        while (work.length) {
          const top = work[work.length - 1] as [Info, number];
          const v = top[0], ns = succ.get(v) as Info[];
          if (top[1] < ns.length) {
            const w = ns[top[1]++] as Info;
            if (!idx.has(w)) { open(w); work.push([w, 0]); } else if (onSt.has(w)) low.set(v, Math.min(low.get(v) as number, idx.get(w) as number));
            continue;
          }
          work.pop();
          if (work.length) { const u = (work[work.length - 1] as [Info, number])[0]; low.set(u, Math.min(low.get(u) as number, low.get(v) as number)); }
          if (low.get(v) === idx.get(v)) { const c: Info[] = []; let w: Info; do { w = st.pop() as Info; onSt.delete(w); comp.set(w, comps.length); c.push(w); } while (w !== v); comps.push(c); }
        }
      }
      return (want: (o: Info) => boolean): ((seed: Info) => boolean) => {
        const hits: Info[][] = [];
        for (let c = 0; c < comps.length; c++) {
          const h: Info[] = [];
          const add = (o: Info): void => { if (h.length < 2 && !h.includes(o)) h.push(o); };
          for (const v of comps[c] as Info[]) if (want(v)) add(v);
          for (const v of comps[c] as Info[]) { if (h.length >= 2) break; for (const w of succ.get(v) as Info[]) { const cw = comp.get(w) as number; if (cw !== c) for (const o of hits[cw] as Info[]) add(o); } }
          hits.push(h);
        }
        return (seed) => (hits[comp.get(seed) as number] as Info[]).some((o) => o !== seed);
      };
    };
    const ns2 = (i: Info): void => {
      if (decided.get(i.box.id)?.action === 'keep') decided.set(i.box.id, { boxId: i.box.id, action: 'mask', category: 'personal_info', reason: REASON_CODES.NAME_PATTERN, confidence: 0.6 });
    };
    for (const id of nuHeaders) { const i = byId.get(id) as Info; const hd = headOf(i); if (hd !== undefined && relaxed(hd)) ns2(i); } // S1
    const cps = all.filter((i) => cpHead(i) !== undefined);
    const chainCp = chainOf(cps, 4.5);
    const otherTimeRight = chainCp(timeRight);
    for (const i of cps) { // S2
      if (decided.get(i.box.id)?.action !== 'keep' || !relaxed(cpHead(i) as string)) continue;
      // (b) 這一行和清單裡另一行同列右邊都有時間（「另一行」存在就表示 ≥ 2 行）。
      // 不用 (a)「另一行是明確人名」：規格表裡一個沒被排除的詞（OCR 讀成簡體的「温度」）就會讓整欄 60 列的「江南：…」「方向：…」都被遮
      //（QA usability 第 8 頁 +157 框；zc 的聊天清單每一個命中的行都同時有 (b)，拿掉 (a) 不掉 recall）
      if (timeRight(i) && otherTimeRight(i)) ns2(i);
    }
    // 標頭正下方、左緣對齊的第一行（最靠近的那一個）；這一行是另一個「X · 時間」時（最近瀏覽、紀錄的清單）不算動態標頭
    const bodyOf = ns2Memo((i: Info): Info | undefined => all.filter((o) => o !== i && Math.abs(o.r.x - i.r.x) <= Math.max(14, 0.7 * i.r.h) && o.r.y >= i.r.y + i.r.h - Math.max(2, 0.1 * i.r.h) && o.r.y - (i.r.y + i.r.h) <= Math.max(1.6 * o.r.h, 14)).sort((p, q) => p.r.y - q.r.y)[0]);
    // (c)：內文是文字，不是數字、單位（「32.1%」「120 cm」）
    const textBody = (o: Info | undefined): boolean => {
      if (!o) return false;
      const s = o.box.text.normalize('NFKC').trim();
      return /[\u4e00-\u9fffA-Za-z]/.test(s) && !/^[\d.,\s]+[a-z%°]*$/i.test(s) && [...s].length >= 2;
    };
    const feed = all.filter((i) => { const hd = headOf(i); const b = hd !== undefined ? bodyOf(i) : undefined; return hd !== undefined && (relaxed(hd) || clear(hd)) && b !== undefined && !timeTailNh(b); });
    const chainFeed = chainOf(feed, 12);
    const otherHead = chainFeed(() => true);
    const otherClearHd = chainFeed((o) => clear(headOf(o) as string));
    for (const i of feed) { // S3
      if (decided.get(i.box.id)?.action !== 'keep' || !relaxed(headOf(i) as string)) continue;
      // 原本：≥ 2 個標頭，而且 (a) 另一個是明確人名，或 (c) 這一個下面接的是文字內文
      if (otherClearHd(i) || (textBody(bodyOf(i)) && otherHead(i))) ns2(i);
    }
  }
  // v8e hotfix Lb（PM 12-17，只加遮）：框裡有人名標籤（2b 會跳過標籤框），但人名黏在標籤後面、後面又接著句子
  //（「已轉帳給劉佩君，請確認是否收到」：標籤：值的切法拿不到乾淨的值）→ 句中人名（containsEmbeddedName）成立就整框遮。已遮的框不動
  if (NO_LABEL_RULES.Lb) {
    for (const i of all) {
      if (decided.get(i.box.id)?.action !== 'keep' || !i.piiLabel || i.amount || i.placeholder) continue;
      if (containsEmbeddedName(i.box.text)) decided.set(i.box.id, { boxId: i.box.id, action: 'mask', category: 'personal_info', reason: REASON_CODES.NAME_EMBEDDED, confidence: 0.6 });
    }
  }
  // v8.1 Dl 補償（PM 12-17，只加遮）：v8e 把沒有字母、有減號的數字（「-52.00」）當成網域，碰巧把整欄金額當通知內文遮掉；
  // Dl 拿掉這個種子後，欄裡沒有幣別的純數字（z3「289」）就沒有規則會遮。頁面上有這種 token 時，才用 v8e 的網域判斷再找一次通知：
  // v8e 在通知裡、現在不在的框，仍是 keep、是純數字，而且同一欄（左緣或右緣對齊、上下 8 個框高內）有 2 個以上已遮的金額 → 照遮不明金額。
  // 其他頁、其他框完全不動（前一版對所有金額欄補遮，golden 非敏感新增 2353 框）；稅則表（第 0 頁「8471.50.00」）是多段號碼、旁邊是帳號卡號形狀的遮罩，照舊不遮
  if (NO_LABEL_RULES.Dl && all.some((i) => i.lower.split(/[\s·•|,，、]+/).some((t) => t.includes('-') && /^[0-9-]+(\.[0-9-]+)+$/.test(t)))) {
    const oldIds = ((): Set<string> => {
      domainV8e = true;
      try {
        const old = detectNotifications(all, ctx);
        return new Set([...old.keys(), ...detectNotificationsNh(all, ctx, old)]);
      } finally {
        domainV8e = false;
      }
    })();
    const amountMasked = (o: Info): boolean => {
      const d = decided.get(o.box.id);
      // 帳號卡號形狀的遮罩（UNLABELED_ACCOUNT_CARD：稅則表的「8471.30.00」）不算金額
      return d?.action === 'mask' && (d.category === 'balance' || d.category === 'unknown_sensitive') && d.reason !== REASON_CODES.UNLABELED_ACCOUNT_CARD && /\d/.test(o.box.text);
    };
    for (const i of all) {
      // 純數字：最多一個小數點（「289」「1,280.50」）；「8471.50.00」這類多段號碼不是金額。v8.1.1 Dlx：前面可以有 OCR 把 $ 讀成的 D／S（「D 510」）
      if (!oldIds.has(i.box.id) || notif.has(i.box.id) || decided.get(i.box.id)?.action !== 'keep' || !(NO_LABEL_RULES.Dlx ? /^\s*(?:[DS$]\s?)?\d[\d,，]*(?:\.\d+)?\s*$/ : /^\s*\d[\d,，]*(?:\.\d+)?\s*$/).test(i.box.text.normalize('NFKC'))) continue;
      const h = i.r.h;
      const col = all.filter((o) => o !== i && Math.abs(o.cy - i.cy) <= 8 * h &&
        (Math.abs(o.r.x - i.r.x) <= 0.5 * h || Math.abs(o.r.x + o.r.w - (i.r.x + i.r.w)) <= 0.5 * h) && amountMasked(o));
      if (col.length >= 2) mask(i, 'unknown_sensitive', REASON_CODES.UNKNOWN_AMOUNT_DEFAULT_MASK, 0.3, 'unknown');
    }
  }
  // ===== v8.1.1（PM 12-17；只把 keep 改成 mask，整框、不給 span；已遮的框不動，先到先贏）=====
  const keptNow = (i: Info): boolean => decided.get(i.box.id)?.action === 'keep';
  if (NO_LABEL_RULES.Sig) {
    for (const b of signatureBlocks(all, NO_LABEL_RULES.SigCore)) {
      if (keptNow(b.name)) mask(b.name, 'personal_info', REASON_CODES.NAME_SIGNATURE, 0.8);
      for (const l of b.lines) if (keptNow(l) && sigPhone(l.box.text)) mask(l, PII_FIELD_CATEGORY.phone, REASON_CODES.SIGNATURE_PHONE, 0.75);
    }
  }
  if (NO_LABEL_RULES.Nsp) {
    for (const i of all) for (const c of nsPhoneChain(all, i)) if (keptNow(c)) mask(c, PII_FIELD_CATEGORY.phone, REASON_CODES.PHONE_CHAR_CHAIN, 0.7);
  }
  if (NO_LABEL_RULES.Ln) {
    for (const i of all) {
      if (!keptNow(i)) continue;
      const tx = sigNorm(i.box.text);
      let m = LN_RE.exec(tx);
      let glued = false;
      if (!m && NO_LABEL_RULES.Lnj) {
        const g = LN_GLUE_RE.exec(tx);
        if (g && lnGivenShape(g[1] as string)) { m = g; glued = true; }
      }
      if (!m) continue;
      const nm = m[1] as string;
      const rest = m[2] as string;
      const event = glued
        ? LN_GLUE_EVENT_RE.test(rest) || LN_GLUE_LEAVE_RE.test(rest)
        : LN_HUMAN_EVENT_RE.test(rest) || (NO_LABEL_RULES.Lnj && LN_LEAVE_RE.test(rest) && lnGivenShape(nm));
      if (!event || LN_PLACE_TAIL_RE.test(nm) || !looksLikeName(nm) || commonWordNotName(nm) || LN_STOP_RE.test(nm) || BC_UI_RE.test(nm) || SIG_ORG_RE.test(nm) || SIG_TITLE_ZH.test(nm)) continue;
      if (leftOf(all, i, 4 * i.r.h).some((o) => sameRow(i, o) && !LN_MARK_RE.test(sigNorm(o.box.text)))) continue;
      mask(i, 'personal_info', REASON_CODES.NAME_LINE_START, 0.7);
    }
  }
  if (NO_LABEL_RULES.Ic) {
    for (const i of all) {
      if (!keptNow(i)) continue;
      const m = IC_RE.exec(sigNorm(i.box.text));
      if (m) mask(i, m[1] === '分機' || m[1] === '倉管' ? PII_FIELD_CATEGORY.phone : PII_FIELD_CATEGORY.account, REASON_CODES.ROLE_ID_CODE, 0.7);
    }
  }
  if (NO_LABEL_RULES.Rl) {
    for (const i of all) {
      if (!keptNow(i)) continue;
      // v2：簡體角色詞（「柜台」）先換回繁體（Zt 的換字表，一字換一字）
      const t = foldTermChars(sigNorm(i.box.text));
      const m = RL_RE.exec(t);
      const n = m || !NO_LABEL_RULES.Rln ? null : RL_NOSEP_RE.exec(t);
      if (m ? rlNameShape(m[2] as string, m[1] !== undefined) : n !== null && rlNameShape(n[1] as string, false)) mask(i, 'personal_info', REASON_CODES.NAME_ROLE_LABEL, 0.7);
    }
  }
  if (NO_LABEL_RULES.Bc) {
    for (const id of breadcrumbNameIds(all)) { const i = byId.get(id); if (i && keptNow(i)) mask(i, 'personal_info', REASON_CODES.NAME_BREADCRUMB, 0.75); }
  }
  // Ax：「Store credit」「購物金」左鄰的金額是餘額；「Linked card」左鄰的金額語意不明，預設遮蔽（同 Dl 補償）
  if (NO_LABEL_RULES.Ax) {
    for (const i of all) {
      const d = decided.get(i.box.id);
      if (d?.action !== 'keep' || !i.amount) continue;
      const left = leftOf(all, i, 800)[0];
      if (!left || !sameRow(i, left)) continue;
      const lab = sigNorm(left.box.text).replace(/[\s:：]+$/, '');
      if (d.reason === KEEP_REASONS.OTHER_AMOUNT_PRICE_CONTEXT && /^(?:store credit|credit balance|購物金(?:餘額)?|儲值金(?:餘額)?)$/i.test(lab)) mask(i, 'balance', REASON_CODES.BALANCE_LABEL_ADJ, 0.7, 'balance');
      else if (d.reason === KEEP_REASONS.OTHER_AMOUNT_NONBALANCE_LABEL && /^(?:linked card|linked account|綁定的?(?:卡|帳戶)|已連結的?(?:卡|帳戶))$/i.test(lab)) mask(i, 'unknown_sensitive', REASON_CODES.UNKNOWN_AMOUNT_DEFAULT_MASK, 0.3, 'unknown');
    }
  }
  // v8.1 Sw（span 白名單，PM 12-16 22:3x 裁定 B，取代 Sg；只會拿掉 span）：span 外面不全是標籤詞、連接詞、標點時，整框遮。
  // 框裡有一段被認出、另一段沒被認出（「姓名 王小明 備註: 無」只給「無」）時，網頁照 span 切會讓沒認出的那段外露（多段框現在就有 chars）。
  // 網址（Ur）的 span 不在這裡：網址的結構由 urlSensitive 判斷，span 外是網址的其他段（另列核心審查）
  if (NO_LABEL_RULES.Sw) {
    for (const i of all) {
      const d = decided.get(i.box.id);
      if (d?.action !== 'mask' || !d.span || urSpanIds.has(i.box.id)) continue;
      const out = i.box.text.slice(0, d.span.start) + ' ' + i.box.text.slice(d.span.end);
      if (!spanOutsideWhitelisted(out)) delete d.span;
    }
  }
  // v8.2.2 Ncx：第二輪多出來的框最後才套（核心 12-17 審查）。在這之前每一步的 decided 都和 v8.2.1 hc 逐框相同，這裡只把 keep 改成 mask
  for (const id of NO_LABEL_RULES.NiLate ? [...niAdd, ...ncxLate] : ncxLate) {
    if (decided.get(id)?.action !== 'keep') continue;
    decided.set(id, { boxId: id, action: 'mask', category: 'notification_text', reason: REASON_CODES.NOTIF_TEXT, confidence: 0.9 });
  }
  // v1 Fa：在通知的延後加遮之後，只把還是 keep 的框改成 mask
  for (const id of faLate) {
    if (decided.get(id)?.action !== 'keep') continue;
    decided.set(id, { boxId: id, action: 'mask', category: 'input_field', reason: REASON_CODES.FORM_PAGE_INPUT, confidence: 0.8 });
  }
  // v1 Cx：單框內容規則，最後才套，只把還是 keep 的框改成 mask
  // Bn 不套在有動作按鈕的商店、媒體頁（同頁有 BN_ACTION_CUE_RE 的整框；PM 12-18 選項 b 收窄版）
  const bnCue = (re: RegExp) => all.some((i) => re.test(i.box.text.normalize('NFKC').trim()));
  const bnAction = NO_LABEL_RULES.Lfn && (bnCue(BN_ACTION_CUE_RE) || (bnCue(BN_PLAY_RE) && bnCue(BN_STORE_NAV_RE)));
  if (NO_LABEL_RULES.Cx) for (const i of all) {
    if (decided.get(i.box.id)?.action !== 'keep') continue;
    const h = v1ContentAdd(i.box.text, bnAction);
    if (h) decided.set(i.box.id, { boxId: i.box.id, action: 'mask', category: h.category, reason: h.reason, confidence: 0.8 });
  }
  const decisions: Decision[] = all.map((i) => {
    const d = decided.get(i.box.id) as RawDecision;
    return { ...d, boxRole: roleOf(i, d) };
  });
  return { decisions, page: { isPiiForm, notificationBoxIds: [...notif.keys()] } };
}

/** contracts §2：回傳需遮蔽的候選。一般金額不會出現在結果中。 */
export function classify(boxes: readonly TextBox[], ctx: PageContext): Candidate[] {
  const { decisions } = explain(boxes, ctx);
  const out: Candidate[] = [];
  for (const d of decisions) {
    if (d.action === 'mask' && d.category) {
      const c: Candidate = { boxId: d.boxId, category: d.category, reason: d.reason, confidence: d.confidence };
      if (d.span) c.span = d.span;
      out.push(c);
    }
  }
  return out;
}

/** 第八輪：只給差分測試用（tests/perf-equivalence.test.ts），不屬於公開 API（policy/index.ts 沒有轉出）。 */
export const __perfInternals = { colAboveOf, colBelowOf };
