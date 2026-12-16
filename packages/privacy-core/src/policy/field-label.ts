// 擁有者：AI 科學家（src/policy/）。
/**
 * 第八輪（核心 2026-12-16）：前端「讀不出字的框：幾何放行」G4 用的欄位標籤判斷（docs/architecture/unreadable-geometric-release.md）。
 * 附近的可讀框只要是個資或表單欄位的標籤，就不放行。寧可多判成標籤：多判只會讓放行變少。
 *
 * 不被 classify.ts import：在規則指紋（sha256-closure-v1，classify.ts 的 import 閉包）之外，改這個檔不影響規則指紋與模型綁定。
 * explain() 的 boxRole 不能取代它：boxRole 要看鄰框才判 label，單框的「手機」「後四碼」「驗證碼」「取件碼」會是 content。
 */
import {
  BILL_CODE_LABELS, CARD_BACK_CODE_LABELS, CARD_TAIL_LABELS, EXT_LABELS, GENERIC_FORM_LABELS, PAYMENT_CODE_LABELS, PERSON_ISSUED_LABELS,
  PICKUP_CODE_LABELS, PII_LABELS, SCHOOL_ID_LABELS, STAFF_ID_LABELS, UNIT_LABELS, UNIT_LABELS_EN_EXACT, VIN_LABELS,
} from './lexicon.js';
import { compact, findTerm } from './text.js';

/** lexicon 沒有、但常見的欄位說法（末幾碼、驗證碼、帳戶的變體）。 */
const EXTRA_FIELD_LABELS = [
  '後四碼', '後4碼', '後三碼', '後3碼', '末三碼', '末3碼', '卡末', '尾號', '手機號', '電話號', '身分證', '身份證', '帳戶', '戶號', '識別碼', '認證碼', '授權碼', '條碼號',
  'last4digits', 'lastfourdigits', 'last4', 'lastfour', 'endingin', 'cardending', 'verificationcode', 'securitycode', 'onetimecode', 'onetimepassword',
  'authcode', 'authenticationcode', 'confirmationcode', 'accountno', 'accountnumber', 'accountid', 'phonenumber', 'mobilenumber', 'idnumber', 'username', 'userid', 'loginid',
];
const ALL_TERMS: readonly string[] = [
  ...PII_LABELS.flatMap(([, terms]) => terms), ...CARD_TAIL_LABELS, ...CARD_BACK_CODE_LABELS, ...PICKUP_CODE_LABELS, ...PERSON_ISSUED_LABELS, ...EXT_LABELS,
  ...SCHOOL_ID_LABELS, ...STAFF_ID_LABELS, ...VIN_LABELS, ...PAYMENT_CODE_LABELS, ...BILL_CODE_LABELS, ...UNIT_LABELS, ...GENERIC_FORM_LABELS, ...EXTRA_FIELD_LABELS,
];
const EN_EXACT = new Set(UNIT_LABELS_EN_EXACT);
/** 標籤最長的緊湊字數（同 classify.ts 的 MAX_LABEL_LEN）。 */
const MAX_FIELD_LABEL_LEN = 28;

/** OCR 把標籤裡的字母讀成數字（M0bile、EmaiI、c0de）時換回字母（同 classify.ts 的 letterFix）。 */
function letterFix(text: string): string {
  return text.replace(/(?<=[A-Za-z])[0](?=[A-Za-z])|(?<=[A-Za-z]{2})0\b/g, 'o').replace(/(?<=[A-Za-z])[1|](?=[A-Za-z])|(?<=[A-Za-z]{2})[1|]\b/g, 'l').replace(/(?<=[A-Za-z])5(?=[A-Za-z])/g, 's').replace(/(?<=[a-z])I(?=[a-z]|\b)/g, 'l');
}

/**
 * 這段文字是不是個資或表單欄位的標籤（姓名、手機、電話、Email、地址、生日、身分證、護照、卡號、後四碼、帳號、會員編號、
 * 密碼、驗證碼、OTP、取件碼、分機、學號、員編、車身號碼、繳費編號、戶號，以及職業、國籍、性別這類表單欄位；含英文說法）。
 * 帶值的文字（有 ≥ 3 個連續數字）、空字串、超過 28 個緊湊字元的句子不算標籤。
 */
export function isFieldLabel(text: string): boolean {
  const c = compact(text);
  if (c.length === 0 || c.length > MAX_FIELD_LABEL_LEN || /\d{3,}/.test(c)) return false;
  if (EN_EXACT.has(c)) return true;
  if (findTerm(text, ALL_TERMS) !== undefined) return true;
  const fixed = letterFix(text);
  return fixed !== text && findTerm(fixed, ALL_TERMS) !== undefined;
}
