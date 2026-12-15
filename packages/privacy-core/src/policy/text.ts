// 擁有者：AI 科學家（src/policy/）。
/** 文字正規化、詞彙比對與個資樣式偵測（純函式，不依賴 DOM）。 */

/** NFKC（全形轉半形）、小寫、全形冒號轉半形。 */
export function lower(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/[：﹕]/g, ':');
}

/** 比對用的緊湊形式：去掉空白、冒號、星號、括號與常見標點。 */
export function compact(s: string): string {
  return lower(s).replace(/[\s:*＊()（）\[\]【】.,，、·•\-_/|>＞<]/g, '');
}

const ASCII_RE = /^[\x00-\x7f]+$/;
const termReCache = new Map<string, RegExp>();

/** 詞彙比對：中文用子字串；英文詞彙要求詞邊界（避免 'tel' 命中 'hotel'），詞內可有空白／連字號。 */
export function hasTerm(text: string, term: string): boolean {
  if (ASCII_RE.test(term)) {
    let re = termReCache.get(term);
    if (!re) {
      const body = [...term].map((c) => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('[\\s_-]*');
      re = new RegExp(`(?<![a-z])${body}(?![a-z])`);
      termReCache.set(term, re);
    }
    return re.test(lower(text));
  }
  return compact(text).includes(term);
}

export function findTerm(text: string, terms: readonly string[]): string | undefined {
  for (const t of terms) if (hasTerm(text, t)) return t;
  return undefined;
}

/**
 * OCR 字母數字混淆修正：與數字相鄰的 O/o→0、l/I/|→1、S→5、B→8。
 * 身分證開頭字母（後面接 9 個類數字字元）保留不改。
 */
export function digitFix(s: string): string {
  const src = s.normalize('NFKC');
  const chars = [...src];
  const isDigitish = (c: string | undefined): boolean => c !== undefined && /[0-9OolIS|B]/.test(c);
  const isDigit = (c: string | undefined): boolean => c !== undefined && /[0-9]/.test(c);
  const map: Record<string, string> = { O: '0', o: '0', l: '1', I: '1', '|': '1', S: '5', B: '8' };
  const out = chars.slice();
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i] as string;
    const m = map[c];
    if (m === undefined) continue;
    const prevAlpha = i > 0 && /[A-Za-z]/.test(chars[i - 1] as string);
    const atWordStart = i === 0 || !/[A-Za-z0-9]/.test(chars[i - 1] as string);
    // 身分證開頭字母：後面 9 個字元皆為類數字
    if (atWordStart && /[A-Z]/.test(c)) {
      let k = 0;
      while (k < 9 && isDigitish(chars[i + 1 + k])) k++;
      if (k === 9) continue;
    }
    if (prevAlpha && !isDigit(chars[i + 1])) continue;
    const sepThenDigit = (j: number, step: number): boolean => /[,.]/.test(chars[j] ?? '') && isDigit(chars[j + step]);
    if (isDigit(chars[i - 1]) || isDigit(chars[i + 1]) || sepThenDigit(i + 1, 1) || sepThenDigit(i - 1, -1)) out[i] = m;
  }
  return out.join('');
}

// ---------------- 身分證 ----------------
const ID_LETTER_CODE: Record<string, number> = {
  A: 10, B: 11, C: 12, D: 13, E: 14, F: 15, G: 16, H: 17, I: 34, J: 18, K: 19, L: 20, M: 21,
  N: 22, O: 35, P: 23, Q: 24, R: 25, S: 26, T: 27, U: 28, V: 29, W: 32, X: 30, Y: 31, Z: 33,
};
const OLD_ARC_SECOND: Record<string, number> = { A: 10, B: 11, C: 12, D: 13 };

/** 台灣身分證／居留證（新式第二碼 8、9；舊式第二碼 A–D）檢查碼驗證。 */
export function twIdValid(id: string): boolean {
  if (!/^[A-Z][0-9A-D][0-9]{8}$/.test(id)) return false;
  const code = ID_LETTER_CODE[id[0] as string];
  if (code === undefined) return false;
  const c2 = id[1] as string;
  const second = /[A-D]/.test(c2) ? (OLD_ARC_SECOND[c2] as number) % 10 : Number(c2);
  let sum = Math.floor(code / 10) + (code % 10) * 9 + second * 8;
  const w = [7, 6, 5, 4, 3, 2, 1];
  for (let i = 0; i < 7; i++) sum += Number(id[i + 2]) * (w[i] as number);
  sum += Number(id[9]);
  return sum % 10 === 0;
}

export type PatternHit =
  | { kind: 'id'; reason: 'ID_TW_CHECKSUM' | 'ID_TW_FORMAT' | 'ID_TW_PARTIAL' | 'ID_FOREIGN_FORMAT' }
  | { kind: 'email'; reason: 'EMAIL_PATTERN' }
  | { kind: 'card'; reason: 'CARD_LUHN' | 'CARD_FORMAT' | 'CARD_MASKED' | 'CARD_LAST4' }
  | { kind: 'phone'; reason: 'PHONE_MOBILE' | 'PHONE_LANDLINE' | 'PHONE_MASKED' | 'PHONE_EXTENSION' }
  | { kind: 'account'; reason: 'ACCOUNT_PATTERN' | 'ACCOUNT_LONG_DIGITS' | 'ACCOUNT_MASKED' | 'ACCOUNT_SHAPE' | 'ACCOUNT_NETWORK_ADDRESS' | 'ACCOUNT_PERSON_ISSUED' }
  | { kind: 'password'; reason: 'PASSWORD_DOTS' };

export function luhnValid(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

const EMAIL_RE = /[a-z0-9._%+*-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}/i;
const ID_RE = /(?<![A-Za-z0-9])[A-Z][0-9A-D]\d{8}(?!\d)/;
const ID_PARTIAL_RE = /(?<![A-Za-z0-9])[A-Z][0-9*]{9}(?![0-9*])/;
const CARD_MASKED_RE = /(\*{4}[\s-]?){2,3}\d{4}|\d{4}[\s-]?\*{4}[\s-]?\*{4}[\s-]?\d{4}|\d{4}[\s-]?\*{2,}[\s-]?\d{4}/;
const MOBILE_RE = /(?<![\d*])(?:\+?886[\s-]?|0)9\d{2}[\s-]?\d{3}[\s-]?\d{3}(?![\d*])/;
const LANDLINE_RE = /(?<![\d*])(?:\(0\d{1,3}\)\s?|0\d{1,3}[\s-]|\+?886[\s-]?\(?\d{1,3}\)?[\s-])\d{2,4}[\s-]?\d{4}(?![\d*])/;
const PHONE_MASKED_RE = /(?<![\d*])(?:\+?886[\s-]?|0)9\d{1,2}[\s-]?[\d*]{3}[\s-]?[\d*]{3}(?![\d*])|(?<!\d)09\d{2}[\s-]?\*{3}[\s-]?\d{3}/;
const DIGIT_GROUP_RE = /(?<![\d.,])\d+(?:[\s-]\d+)*(?![\d.,])/g;
const DOTS_RE = /^[•●·∙⚫○◦*＊]{3,}$/;
const MASKED_ACCOUNT_RE = /(?<![\d*])\*{1,}[\s-]?\d(?:\s?\d){2,4}(?!\d)|(?<!\d)\d{2,6}[\s-]?\*{3,}[\s-]?\*{0,6}\d{2,5}(?!\d)|(尾號|末四碼|末4碼|末五碼|尾碼|ending(?:\s?in)?|last\s?4)\s*:?\s*\d(?:\s?\d){2,4}(?!\d)/i;
const EMAIL_OCR_RE = /[a-z0-9._%+*-]+\s?@\s?[a-z0-9-]+(?:[.,]\s?[a-z0-9-]+)*[.,]\s?[a-z]{2,}/i;
const ACCOUNT_OCR_RE = /(?<![\d.,])\d{2,6}(?:[-.]\d{1,8}){2,4}(?![\d.,])/g;
const SSN_RE = /(?<![\d*])(?:\d{3}|\*{3})-(?:\d{2}|\*{2})-\d{4}(?!\d)/;
export const PLATE_RE = /(?<![A-Za-z0-9-])(?!(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|Q[1-4]|FY|ISO|COVID)-)(?:[A-Z]{2,3}-\d{4}|\d{4}-[A-Z]{2,3})(?![A-Za-z0-9-])/;
/** 點分隔的台灣手機（第六輪，開關 M）：0912.345.678、0912.34.5678、0912.345678、09.1234.5678、+886.912.345.678；中段可含 *。 */
const MOBILE_DOT_RE = /(?<![\dA-Za-z.*])(?:(?:\+?886[.\s]?)9\d{2}\.[\d*]{3}\.[\d*]{3}|09\d{2}\.(?:[\d*]{3}\.[\d*]{3}|\d{2}\.\d{4}|\d{6})|09\.\d{4}\.\d{4})(?![\d*]|\.\d)/;
const NANP_RE = /(?<![\d*$])(?:(?:\+?1[\s.-]?)?(?:\(\d{3}\)\s?\d{3}[.-]?|\d{3}[.-]\d{3}[.-])\d{4}|\+1[\s.-]?\d{3}[\s.-]\d{3}[\s.-]\d{4})(?!\d)/;
const ELLIPSIS_TAIL_RE = /(?<![\d.])(?:\.{3}|…)\s?\d{4}(?![\d.,])/;
const MASKED_ID_GENERIC_RE = /(?<![A-Z0-9*])[A-Z0-9]{1,4}\*{3,}[A-Z0-9]{2,5}(?![A-Z0-9*])/;
const EMAIL_TRUNC_RE = /[a-z0-9._%+-]{2,}@[a-z0-9-]{2,}(?:\.[a-z0-9-]*)*\s?(?:…|\.\.\.)/i;
const DATE_RE = /^(\d{2,4})[\/.-](\d{1,2})[\/.-](\d{1,2})$/;

/**
 * 對單一方框文字跑所有個資樣式偵測，回傳第一個命中（優先序：密碼點、email、身分證、卡號、電話、帳號）。
 * OCR 漏讀空白時（「Tel0947569261」「TeI+886912345678」「IDA123456789」），字母和數字會黏在一起，
 * 讓手機被誤判成帳號樣式。所以在字母／數字交界補空白後再比一次：命中手機、市話、身分證、卡號、email 時，
 * 以該類別為準（fail-closed：格式型的判定只會更嚴，不會變成不遮）。
 */
export function detectPattern(raw: string): PatternHit | undefined {
  const first = detectPatternCore(raw);
  if (first && first.kind !== 'account') return first;
  const t = raw.normalize('NFKC');
  if (!/[A-Za-z\u4e00-\u9fff][\d+]|\d[A-Za-z]/.test(t)) return first;
  const variants = [
    t.replace(/([A-Za-z\u4e00-\u9fff])(?=[\d+])/g, '$1 ').replace(/(\d)(?=[A-Za-z])/g, '$1 '), // Tel 0947569261
    t.replace(/([A-Za-z])([A-Za-z])(?=\d)/g, '$1 $2'), // ID A123456789（證號字母前面黏著標籤）
  ];
  for (const v of variants) {
    const hit = detectPatternCore(v);
    if (hit && hit.kind !== 'account' && hit.kind !== 'password') return hit;
  }
  return first;
}

/**
 * ADR-014 補充 B：在 detectPattern 之外再加的 fail-closed 比對（只加遮）。
 * R1 OCR 字元混淆、R2 使用者名稱、R4 遮蔽殘留、R5 截斷、第 9 類（形狀像證件或帳號的獨立字串）。
 * 先跑原本的 detectPattern；沒命中（或只命中帳號）時才看這裡。
 */
export function detectPatternWide(raw: string, opts: { noLabelIds?: boolean } = {}): PatternHit | undefined {
  const base = detectPattern(raw);
  if (base && base.kind !== 'account') return base;
  const t = raw.normalize('NFKC');
  // R1：數字環境裡的字母混淆（971.5SS.0133、0943-SSB-398、末四碼 SS77）；email 網域的 c0m／0rg
  const fixed = numericRunFix(t);
  // 第五輪 V（指引 v3.2 第 4、9 條）：IP 與 MAC 位址。原本只有總位數 ≥ 10 的 IP 會被當成帳號樣式，短的 IP 會被當成金額
  if (NO_LABEL_RULES.V && (hasNetworkAddress(t) || (fixed !== t && hasNetworkAddress(fixed)))) return { kind: 'account', reason: 'ACCOUNT_NETWORK_ADDRESS' };
  // 第五輪 X（指引 v3.2 第 1 條）：同框的分機（「分機 6918」「ext. 2231」「（分機 1o83）」）
  if (NO_LABEL_RULES.X && EXT_INLINE_RE.test(fixed)) return { kind: 'phone', reason: 'PHONE_EXTENSION' };
  // 第五輪 L（指引 v3.2 第 2 條）：卡別＋完整末四碼（「Visa 0953」「信用卡 0953」「Mastercard •• 4410」）
  if (NO_LABEL_RULES.L && CARD_LAST4_INLINE_RE.test(fixed)) return { kind: 'card', reason: 'CARD_LAST4' };
  // 第五輪 N（指引 v3.2 第 3 條）：工作許可、居留許可的函號（「勞動發事字第 1015804217 號」）
  // 第六輪 I：句中「員工／職員／司機／學生＋代號」（「更新員工 E13155 的眷屬資料」「Update employee 20109255 dependents」）
  if (NO_LABEL_RULES.I && /(?:員工|職員|司機|學生|\b(?:employee|staff|driver|student)\b)\s*(?:[A-Z]{1,3}-?\d{4,9}|\d{6,9})(?![\d.,%])/i.test(fixed) && !/\d{6,9}\s*(?:元|人|名|位|筆|件|次|天|小時|%|(?:people|persons?|employees|staff|members|users|times|days|hours|items|units|pcs|records|rows|results|ntd?|twd|usd|dollars?)\b)/i.test(fixed)) return { kind: 'account', reason: 'ACCOUNT_SHAPE' };
  // 第六輪 I（指引 v3.3 第 3、9 條；第五輪 N 的同框版本只認「門禁卡號」這種完整標籤）：句中的「門禁卡 W4450832」「識別證 B-21719」
  if (NO_LABEL_RULES.I && /(?:門禁卡|識別證|員工證|停車證|餐卡|access\s?card|badge)\s*(?:號碼|卡號|號|no\.?|number|#)?\s*[:：]?\s*[A-Z]{0,3}-?\d{5,}(?![\d.,])/i.test(fixed)) return { kind: 'account', reason: 'ACCOUNT_PERSON_ISSUED' };
  if (NO_LABEL_RULES.N && /勞動發事字第\s*\d{6,}\s*號|(?:work\s?permit|residence\s?permit)\s*(?:no\.?|number|#)\s*[:：]?\s*[A-Z0-9-]{6,}/i.test(fixed)) return { kind: 'account', reason: 'ACCOUNT_PERSON_ISSUED' };
  const emailFixed = fixed.replace(/@([A-Za-z0-9.-]+)/g, (_m, d: string) => '@' + d.replace(/0/g, 'o').replace(/[1|]/g, 'l'));
  for (const v of [fixed, emailFixed]) {
    if (v === t) continue;
    const hit = detectPattern(v);
    if (hit && hit.kind !== 'account') return hit;
    if (hit && !base) return hit;
  }
  if (base) return base;
  const tm = fixed.replace(/[•●⚫○◦＊]/g, '*');
  // R4：遮蔽殘留（SSN 的 XXX-XX-dddd、北美電話 •••-•••-dddd、「account •••」）
  if (/(?<![0-9*X])(?:X{3}|\*{3})[-\s](?:X{2}|\*{2})[-\s]\d{4}(?!\d)/i.test(tm)) return { kind: 'id', reason: 'ID_FOREIGN_FORMAT' };
  if (/(?<![\d*])\*{3}[-.\s]\*{3}[-.\s]\d{2,4}(?!\d)/.test(tm)) return { kind: 'phone', reason: 'PHONE_MASKED' };
  if (/(?:\b(?:account|acct|a\/c|card)\b|帳號|帳戶|卡號)\s*(?:no\.?|number|#|ending(?:\s?in)?)?\s*[:：]?\s*(?:\*{3,}|[•●]+\s*(?:…|\.\.\.)?\s*$)/i.test(t.replace(/[⚫○◦]/g, '•')) && /\*{3,}|[•●]/.test(tm.replace(/\*/g, '•')) && !/\s\*\s*$/.test(t)) return { kind: 'account', reason: 'ACCOUNT_MASKED' };
  // 卡號只露前兩段（「您的信用卡 5555 8801 消費」）、遮蔽殘留的證號（E23**、K85****145）
  if (/(?:信用卡|金融卡|卡號|\bcard(?:\s*no\.?|\s*number)?)\s*[:：]?\s*\d{4}[\s-]?[\d*]{4}(?![\d.,])/i.test(tm)) return { kind: 'card', reason: 'CARD_MASKED' };
  if (/^[A-Z0-9]{1,4}\*{2,}[A-Z0-9]{0,5}$/.test(tm.trim().toUpperCase())) return { kind: 'account', reason: 'ACCOUNT_MASKED' };
  // R5：截斷的手機、市話、北美號碼（省略號結尾，或整框只剩號碼開頭）
  const ell = /(?:…|\.\.\.)\s*$/.test(tm.trim()) || /(?:…|\.\.\.)/.test(tm);
  const phonePrefix = /(?<![\d*])(?:\+?886[\s-]?\(?0?\)?\d{1,2}[\s-]?[\d*][\d*\s-]*|09[\d*]{2}[\s-]?[\d*][\d*\s-]*|0\d{1,2}-\d{3,}[\d\s-]*|\(0\d{1,2}\)\s?\d{2,}[\d\s-]*|\(\d{3}\)\s?\d[\d\s.-]*|\(\d{3}(?=\s*(?:…|\.\.\.|$)))/;
  if (ell && phonePrefix.test(tm)) return { kind: 'phone', reason: 'PHONE_MASKED' };
  const whole = tm.trim();
  if (/^(?:\+?886[\s-]?9[\d\s-]{2,}|09\d{2}[\s-]?\d{1,3}[\s-]?\d{0,3}|\(\d{3}\)\s?\d{1,3}[-.]?\d{0,4}|\d{3}[.-]\d{3}[.-]\d{0,4}|\(0\d{1,2}\)\s?\d{2,}[\d-]*)\|?$/.test(whole) && whole.replace(/\s/g, '').length >= 5) return { kind: 'phone', reason: 'PHONE_MASKED' };
  // R5：轉帳對象或撥打對象被截斷（「轉帳到 919-42…」「Wire to account 9020-36…」「Call me at +88…」）
  if (ell && /(?:轉帳到|轉入|匯到|匯款至|wire\s+to|transfer\s+to|send\s+to)\s*(?:account|帳號|帳戶)?\s*[:：]?\s*\d[\d\s-]*(?:…|\.\.\.)/i.test(tm)) return { kind: 'account', reason: 'ACCOUNT_MASKED' };
  if (ell && /(?:call|text|撥打|電話|手機|聯絡|tel|phone|mobile|contact\s*(?:number|no\.?)|number)\b.{0,20}?\+?\d[\d\s()-]*(?:…|\.\.\.)/i.test(tm)) return { kind: 'phone', reason: 'PHONE_MASKED' };
  // 部分 SSN（捲動或欄寬切掉一邊）：847-06-87、47-06-8796、551-06-（排除合理的日期）
  if (/^(?:\d{3}-\d{2}-\d{0,4}|\d{2}-\d{2}-\d{4}|\d{3}-\d{2}-?)$/.test(whole) && !isPlausibleDate(whole)) return { kind: 'id', reason: 'ID_FOREIGN_FORMAT' };
  // 驗證錯誤訊息回顯的無效 email（「"felix.duarte5example.com" is not a valid email」）
  if (/不是有效的電子|不是有效的?\s*email|not\s+a\s+valid\s+e-?mail|invalid\s+e-?mail/i.test(t) && /[「"“'][^「」"“”']{4,}[」"”']/.test(t)) return { kind: 'email', reason: 'EMAIL_PATTERN' };
  // 個人頁面網址（portfolio.example.net/hsinming.li、/u/tzuan_hsieh2、/in/…）
  if (/(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\/(?:(?:u|user|users|in|profile|people|@)\/[\w.-]+|@?[a-z][a-z0-9]*[._][\w.]*|@?[a-z]+\d{1,4})\/?$/i.test(whole)) return { kind: 'account', reason: 'ACCOUNT_PATTERN' };
  // R5：截斷的 email（本地部分＋@、不完整網域、「<本地部分…」）
  if (/[a-z0-9._%+-]{2,}@[a-z0-9-]*(?:\.[a-z0-9-]*)*(?=$|[\s"'」”>)…]|\.\.\.)/i.test(fixed)) return { kind: 'email', reason: 'EMAIL_PATTERN' };
  if (/<[a-z0-9._%+-]{2,}(?:@[^>\s]*)?(?:…|\.\.\.|$)/i.test(fixed.trim())) return { kind: 'email', reason: 'EMAIL_PATTERN' };
  if (/^@[a-z0-9-]+\.[a-z0-9.-]*(?:>|…|\.\.\.)?$/i.test(whole)) return { kind: 'email', reason: 'EMAIL_PATTERN' };
  // R2：@handle（不是 email 的網域）、「加我／add me／我的帳號是…」
  const handle = /(?<![\w.@])@([a-z0-9][a-z0-9._]{2,29})(?![\w@])/i.exec(t);
  if (handle && ((handle[1] as string).match(/[a-z]/gi)?.length ?? 0) >= 1 && (handle[1] as string).length >= 4 && !/^\d{1,2}(?:am|pm)$/i.test(handle[1] as string) && !/@[a-z0-9-]+\.(?:com|org|net|tw|io)\b/i.test(t)) return { kind: 'account', reason: 'ACCOUNT_PATTERN' };
  if (/(?:add\s?me\b|加我|我的帳號(?:是)?|帳號是|my\s(?:user\s?name|handle|id)\s+is|account\s?id\s*(?:is)?)\s*[:：]?\s*@?[A-Za-z0-9][\w.-]{2,}/i.test(t)) return { kind: 'account', reason: 'ACCOUNT_PATTERN' };
  // R0b：句中或同框的「可識別個人編號」標籤＋值（employee id E46727、member # CX-428055、Member no.3379165604、Medical record no.：MRN-…）
  // 第五輪 H：雙語表頭「員工編號 Emp. ID」的「Emp.」不是值（原本會把表頭當成帳號遮掉，表頭也就不再是標籤）。
  //   值的「. 或 _」後面要接英數字或是框尾（「員工編號 ken.」被截斷時仍算）；中文標籤後面可以再接英文標籤（「員工編號 Emp. IDE03B30」）
  if (r0bLabelValue(fixed, NO_LABEL_RULES.H)) return { kind: 'account', reason: 'ACCOUNT_PATTERN' };
  // 第六輪 U：日誌與稽核紀錄裡的登入帳號（「user=ops_wu87」「Created by chen_pc8」「登入者：cheng.yh」「CORP\\ryan.su」「hsu.jo24 登入系統」、獨立的 tsai.jh）
  if (NO_LABEL_RULES.U && logUserAccount(t)) return { kind: 'account', reason: 'ACCOUNT_PATTERN' };
  // 同上，值是純字母的帳號名稱（員工編號 ihuang、Member no. esato）：值必須是框的最後一個 token
  if (/(?:\b(?:employee|staff|student|member(?:ship)?|badge|customer)\s*(?:id|n[o0]\.?|number|#)|職員編號|員工編號|會員編號|客編)\s*[:：]?\s*[a-z]{4,20}\s*$/i.test(fixed) && !/\b(?:required|optional|none|n\/a|edit|copy|hidden|unknown)\s*$/i.test(fixed)) return { kind: 'account', reason: 'ACCOUNT_PATTERN' };
  // 欄位驗證錯誤訊息回顯使用者輸入（"309-55S-" is not valid、0936 985 82 is not a valid phone number、「hsinpo」格式不符）：
  // 回顯的值若含 3 位以上數字、@、或像帳號名稱／缺 @ 的 email，就是格式型個資
  {
    const err = /\bis\s+n[o0]t\s+(?:a\s+)?va[l1I]id|\bis\s+n[o0]\s*$|\bn[o0]t\s+va[l1I]id|\binvalid\b|格式不符|格式錯誤|不是有效|無效的/i;
    if (err.test(fixed)) {
      const quoted = /["“「『']([^"”」』']{3,})(?:["”」』']|$)/.exec(t)?.[1];
      const lead = /^\s*(\S+(?:\s\S+){0,3}?)\s+(?:is\s+n[o0]t|is\s+n[o0]\s*$|格式|不是)/i.exec(t)?.[1];
      const v = (quoted ?? lead ?? '').trim();
      const fv = numericRunFix(v);
      if (v && ((fv.match(/\d/g) ?? []).length >= 3 || /@/.test(v) || /^[a-z][a-z0-9]*[._][a-z0-9._]+$|^[a-z]+\d+$|example\.|mail\./i.test(v) || /^[a-z]{4,20}$/i.test(v) && !!quoted))
        return /@|example|mail\./i.test(v) ? { kind: 'email', reason: 'EMAIL_PATTERN' } as PatternHit : (fv.match(/\d/g) ?? []).length >= 6 ? { kind: 'phone', reason: 'PHONE_MASKED' } as PatternHit : { kind: 'account', reason: 'ACCOUNT_SHAPE' };
    }
  }
  // 第四輪 R8a：句中的保單代號（「保單 GM-981239 已續約」「your policy CX-206939 was renewed」）。
  // 「Policy」後面必須直接接一個含 4 碼以上數字的代號，所以「Privacy Policy」「Policy updated」不會觸發（R0b 的裁定）。
  if (NO_LABEL_RULES.P && /(?:\bpolicy|保單)\s*[:：#]?\s*(?:[A-Z]{1,4}-?\d{4,}|\d{6,})\b/i.test(fixed)) return { kind: 'account', reason: 'ACCOUNT_PATTERN' };
  // 護照號碼黏在標籤後面（PassportX14097274）
  if (/passport\s*[:：#]?\s*[A-Z]{0,2}\d{7,9}\b/i.test(fixed)) return { kind: 'id', reason: 'ID_FOREIGN_FORMAT' };
  // 第 9 類形狀的 token 出現在「客戶／會員／病人…」後面，或被引號括住（「C763819」格式不符）
  if (/(?:\b(?:customer|member|patient|student|employee|client)\b|客戶|會員|病人)\s+[A-Z]{1,3}\d{5,9}\b|[「"“'][A-Z]{1,3}\d{6,9}[」"”']/.test(t)) return { kind: 'account', reason: 'ACCOUNT_SHAPE' };
  // 第 9 類（ADR-014 補充 B 第 2 點）：形狀像證件或帳號的獨立字串，不看標籤（1–3 個英文字母接 6–9 位數字）
  const rawWhole = t.trim();
  if (!opts.noLabelIds) {
    if (/^[A-Z]{1,3}\d{6,9}$/.test(rawWhole)) return { kind: 'account', reason: 'ACCOUNT_SHAPE' };
    // PM 裁定（ADR-014 補充 B，第三輪）：另外啟用 A、C、D 三條不看標籤的形狀規則；B（1–3 字母＋4–5 碼）不啟用
    // C：連字號版本（CX-615616、MRN-2866466）
    if (NO_LABEL_RULES.C && /^[A-Z]{1,4}-\d{6,9}$/.test(rawWhole)) return { kind: 'account', reason: 'ACCOUNT_SHAPE' };
    // A：整框只有 6–9 位數字（看起來像日期的 8 碼除外）
    if (NO_LABEL_RULES.A && /^\d{6,9}$/.test(rawWhole) && !/^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(rawWhole)) return { kind: 'account', reason: 'ACCOUNT_SHAPE' };
    // D：ddd-dddd 或 ddd-ddddd（977-89742、555-0100）
    if (NO_LABEL_RULES.D && /^\d{3}-\d{4,5}$/.test(rawWhole)) return { kind: 'account', reason: 'ACCOUNT_SHAPE' };
    // 第四輪 E：OCR 在號碼中間多切了一個空白（6 5617787、4 08696）：整框是 1–3 碼＋空白＋4–8 碼
    if (NO_LABEL_RULES.E && /^\d{1,3} \d{4,8}$/.test(rawWhole)) return { kind: 'account', reason: 'ACCOUNT_SHAPE' };
    // 第四輪 F：使用者代號（u0558897）：整框是 u 接 6–8 碼
    if (NO_LABEL_RULES.F && /^[uU]\d{6,8}$/.test(rawWhole)) return { kind: 'account', reason: 'ACCOUNT_SHAPE' };
  }
  return undefined;
}

// ---------------- 第六輪 U：日誌與稽核紀錄的登入帳號（指引 v3.3；§M）----------------
/** 系統角色或常見的非個資詞：出現在線索詞後面也不算帳號。 */
const USER_STOP_WORDS = /^(?:admin|administrator|root|system|sys|guest|service|anonymous|support|ops|bot|cron|scheduler|api|svc|default|unknown|null|none|nobody|user|users|everyone|public|manager|staff|auto|automation|batch|job|worker|daemon|import|export|sync|email|mobile|web|app|portal|kiosk|scanner|migration|script|rule|policy|workflow|trigger|all|any|name|date|time|status|type|newest|oldest|latest|price|relevance|yes|no|true|false|on|off|n\/a|na|tbd|self|me|you|someone|customer|driver|agent|operator|owner|team)$/i;
/** 帶點的程式碼／網址片段（window.location、app.config、mailto.example、user.name）：任一段是這些詞就不是帳號。 */
const USER_CODE_PARTS = /^(?:window|document|location|config|settings|example|module|index|main|app|api|data|user|users|name|test|demo|item|value|key|id|info|log|tmp|src|lib|util|utils|core|common|default|prod|dev|staging|local|admin|root|system|static|assets|public|private|www|mail|mailto|http|https|ftp|com|net|org|json|env|props|state|this|self|console|math|object|string|array|event|err|error|res|req|response|request)$/;
const USER_FILE_EXT_RE = /\.(?:pdf|csv|xlsx?|docx?|pptx?|zip|jpe?g|png|gif|svg|txt|log|json|xml|ya?ml|js|ts|py|java|html?|css|md|sh|bak|tmp|exe|apk|ipa|dmg|mp4|mov|heic)$/i;
const USER_TLD_RE = /\.(?:c[o0]m|n[e3]t|[o0]rg|tw|io|gov|edu|co|jp|cn|hk|app|dev|ai|local|internal|lan|corp)$/i;
/** 第六輪 Q：逗號分隔的兩個常見詞（yes,no、red,blue、mr,lee）不是帳號。 */
const USER_PUNCT_COMMON = /^(?:yes|no|ok|and|or|etc|the|to|in|on|of|for|at|by|if|is|it|we|us|he|she|an|so|but|not|all|any|new|old|red|blue|top|low|hi|bye|tel|fax|mr|ms|mrs|dr|vs|am|pm|max|min|qty|pcs|kg|cm|mm|km|usd|twd|ntd|eur|jpy|mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)$/i;

/**
 * 帳號名稱 token：網域帳號（CORP\\hank.lee）、帶點或底線的小寫帳號（tsai.jh、chen_pc8）、小寫字母接 2–5 碼數字（yang6688）。
 * loose：在明確的登入線索後面，另外接受 3–12 個小寫字母（pcwu、jhliu）。排除系統角色、檔名、網域、OCR 讀錯的數字（l9.0）。
 */
export function userToken(tok: string, loose: boolean): boolean {
  const v = tok.replace(/[.,;:)\]」"”'。，]+$/, '');
  if (v.length < 3 || USER_STOP_WORDS.test(v) || USER_FILE_EXT_RE.test(v) || USER_TLD_RE.test(v)) return false;
  if (/^[A-Za-z][A-Za-z0-9-]{1,15}\\[A-Za-z0-9._-]{2,}$/.test(v)) return true;
  if (/^[a-z]{2}[a-z0-9]{0,11}[._][a-z][a-z0-9]{0,7}(?:[._][a-z0-9]{1,8})?$/.test(v)) return !v.split(/[._]/).some((part) => USER_CODE_PARTS.test(part));
  // 第六輪 Q：OCR 把帳號的分隔點讀成逗號、全形逗號或句號（tsai,jh、chen，mx、lee。k）。只接受「2–12 個小寫字母＋分隔＋1–3 個小寫字母」
  // （姓＋名字縮寫的形狀），兩段都不是常見詞；一般的逗號列舉（王, 李、A,B、yes,no）和金額（1,234）不符合。
  if (NO_LABEL_RULES.Q && /^[a-z]{2,12}[,，。][a-z]{1,3}$/.test(v)) {
    const parts = v.split(/[,，。]/) as [string, string];
    return !parts.some((part) => USER_PUNCT_COMMON.test(part) || USER_STOP_WORDS.test(part) || USER_CODE_PARTS.test(part));
  }
  if (/^[a-z]{2,12}\d{2,5}$/.test(v)) return loose;
  // 第七輪 Sn：學生帳號（1 個小寫字母＋6–8 碼，s7594214）只在明確的帳號線索或使用者欄頭下才算（同 loose）
  if (NO_LABEL_RULES.Sn && /^[a-z]\d{6,8}$/.test(v)) return loose;
  return loose && /^[a-z]{3,12}$/.test(v);
}

/** 同框的登入線索詞＋帳號（loose 的線索詞才接受純小寫字母的帳號）。 */
const LOG_USER_CUES: ReadonlyArray<readonly [RegExp, boolean]> = [
  [/\b(?:user(?:name)?|uid|actor|operator|login|signed[\s_-]?in[\s_-]?user)["']?\s*[=:：]\s*["'「]?([A-Za-z][A-Za-z0-9._\\-]{1,40})/gi, true], // 含 JSON 日誌「"actor": "leo.huang"」
  [/\bby\s*[=:：]\s*["'「]?([A-Za-z][A-Za-z0-9._\\-]{1,40})/gi, false],
  [/\b(?:created|updated|modified|approved|assigned|reviewed|submitted|edited|deleted|exported|requested|rejected|closed|opened|handled|uploaded|changed|reset|disabled|enabled|signed|performed|initiated|cancell?ed|voided|released|escalated|reassigned)\s+by\s+@?([A-Za-z][A-Za-z0-9._\\-]{1,40})/gi, true],
  [/\b(?:signed\s+in(?:\s+as)?|logged\s+in\s+as|log(?:ged)?\s*in\s*:|login\s+as)\s*[:：]?\s*([A-Za-z][A-Za-z0-9._\\-]{1,40})/gi, true],
  [/(?:登入者|操作者|操作人員|執行者|建立者|經辦人|承辦人|處理人員|異動者|修改者|申請人帳號|登入帳號|使用者帳號|帳號)\s*[:：]?\s*([A-Za-z][A-Za-z0-9._\\-]{1,40})/g, true],
  // 「建單人員 ops_liu02」「覆核者 lin.yc」：中文的「…人員／…者」後面直接接帳號（只接受明確的帳號形狀，不接受純小寫字）
  [/[\u4e00-\u9fff]{1,4}(?:人員|者)\s*[:：]?\s*([a-z][A-Za-z0-9._\\-]{2,40})/g, false],
];
const LOG_USER_LEAD_RE = /^\s*(?:\[[^\]]{1,24}\]\s*)?([a-z][a-z0-9._]{1,20})\s*(?:登入|登出|修改|重設|新增|刪除|將|匯出|匯入|檢視|下載|核准|駁回|停用|啟用|建立|更新|上傳|指派|加入|移除|調閱|列印|撤銷|退回|已)/;

/**
 * 第六輪 J：OCR 把 token 之間的窄空白吃掉時（「8471.30.00tsai,jh」「huang,mh交換器」「HS8517.62.00user=tsai.jh」），
 * 在字元類別的交界切開：先切「英數↔中文」，再切「數字↔英文字母」。回傳切出來的片段（不含原 token 本身、不含純中文片段）；
 * 沒有交界時回傳空陣列。片段只拿來找帳號、證號、電話、email，所以只會增加遮蔽。
 */
const GLUE_CJK = /[\u3400-\u9fff\uf900-\ufaff]/;
export function gluedPieces(tok: string): string[] {
  const out = new Set<string>();
  const coarse = tok.split(/(?<=[\u3400-\u9fff\uf900-\ufaff])(?=[^\u3400-\u9fff\uf900-\ufaff])|(?<=[^\u3400-\u9fff\uf900-\ufaff])(?=[\u3400-\u9fff\uf900-\ufaff])/);
  for (const c of coarse) {
    if (!c || GLUE_CJK.test(c)) continue;
    out.add(c);
    // 數字段只有在片段的頭尾、或至少 4 個數字（稅則號、金額）時才切：夾在字母中間的短數字多半是 OCR 把字母讀成數字
    //（queue.flu5h、con50le.l0g），切開會把普通的字切成像帳號的碎片
    const segs: string[] = [];
    let last = 0;
    for (const m of c.matchAll(/\d(?:[\d.,-]*\d)?/g)) {
      const s0 = m.index ?? 0, e0 = s0 + m[0].length;
      if (!(s0 === 0 || e0 === c.length || m[0].replace(/\D/g, '').length >= 4)) continue;
      if (s0 > last) segs.push(c.slice(last, s0));
      segs.push(m[0]); last = e0;
    }
    if (last < c.length) segs.push(c.slice(last));
    for (const f of segs) {
      if (!f) continue;
      out.add(f);
      // 千分位金額後面直接黏了其他數字（「NT$1,2000912345678」＝ NT$1,200 ＋ 0912345678）：最後一組只取 3 碼，多出來的另成一段
      const g = /^(.*?\d{1,3}(?:,\d{3})+)(\d{4,})$/.exec(f);
      if (g) { out.add(g[1] as string); out.add(g[2] as string); }
    }
  }
  out.delete(tok);
  return [...out];
}

export function logUserAccount(raw: string): boolean {
  if (logUserAccountWhole(raw)) return true;
  // 第六輪 J：黏在一起的 token 切開之後，任一片段單獨就是帳號（網域帳號、帶點或底線的帳號、Q 的逗號形狀、線索詞＋帳號）。
  // 只看「有字元類別交界」的 token：用空白分開的「wang_yt 交換器」不在這裡處理（第七輪的缺口第 3 項）。
  if (!NO_LABEL_RULES.J) return false;
  for (const tok of raw.normalize('NFKC').split(/\s+/)) {
    // 檔名、網址整個是一個 token（new_hires_2o2608.csv）：切開會失去副檔名的線索
    const bare = tok.replace(/[.,;:)\]」"”'。，]+$/, '');
    if (USER_FILE_EXT_RE.test(bare) || USER_TLD_RE.test(bare)) continue;
    for (const p of gluedPieces(tok)) if (logUserAccountWhole(p)) return true;
  }
  return false;
}

function logUserAccountWhole(raw: string): boolean {
  const t = raw.normalize('NFKC');
  const whole = t.trim();
  if (/^[A-Za-z][A-Za-z0-9-]{1,15}\\[A-Za-z0-9._-]{2,}$/.test(whole) && userToken(whole, false)) return true;
  if (/(?<![\w\\])[A-Z][A-Z0-9-]{1,15}\\[a-z][a-z0-9._-]{2,}/.test(t)) return true; // 句中的網域帳號
  // 獨立的帶點／底線帳號（tsai.jh、ops_wu87）：整框只有它
  if (/^[a-z]{2}[a-z0-9]{0,11}[._][a-z][a-z0-9]{0,11}(?:[._][a-z0-9]{1,8})?$/.test(whole) && userToken(whole, false)) return true;
  // 第六輪 Q：分隔點被 OCR 讀成逗號、全形逗號或句號（tsai,jh）：整框只有它（條件見 userToken）
  if (NO_LABEL_RULES.Q && /^[a-z]{2,12}[,，。][a-z]{1,3}$/.test(whole) && userToken(whole, false)) return true;
  for (const [re, loose] of LOG_USER_CUES) {
    re.lastIndex = 0;
    for (let m = re.exec(t); m; m = re.exec(t)) if (userToken(m[1] as string, loose)) return true;
  }
  const lead = LOG_USER_LEAD_RE.exec(t);
  return !!lead && userToken(lead[1] as string, true);
}

// ---------------- 第五輪：網路位址、分機、末四碼（指引 v3.2）----------------
const IPV4_RE = /(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/\d{1,2}|:\d{1,5})?(?![\d]|\.\d)/g;
/** 點分數字前面緊接這些詞時是版本號或章節編號，不是 IP。 */
const DOTTED_NOT_IP_BEFORE = /(?:\bv|\bver\.?|\bversion|版本|版號|\bbuild|\bfirmware|\bfw|\brelease|\bapp|\bsdk|\bapi|第|§|\bsection|\bsec\.?|\bclause|\bitem|\brule|\brfc|\boid|\bchapter|\bch\.?|條|章|節)\s*[:：]?\s*$/i;
const DOTTED_NOT_IP_AFTER = /^\s*(?:節|條|章|款|項)/;
/** 四段都是個位數（1.2.3.4）時，多半是版本號或章節編號：框裡要有 IP 的線索詞才算。 */
const IP_CUE_RE = /\bip\b|ip\s?位址|位址|\baddress\b|\bhost\b|\bserver\b|\bfrom\b|來源|登入|\bdns\b|\bgateway\b|閘道/i;
const IPV6_RE = /(?<![0-9a-f:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,7}:|(?:[0-9a-f]{1,4}:){1,6}:[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,5}(?::[0-9a-f]{1,4}){1,2}|(?:[0-9a-f]{1,4}:){1,4}(?::[0-9a-f]{1,4}){1,3}|(?:[0-9a-f]{1,4}:){1,3}(?::[0-9a-f]{1,4}){1,4}|(?:[0-9a-f]{1,4}:){1,2}(?::[0-9a-f]{1,4}){1,5}|[0-9a-f]{1,4}:(?::[0-9a-f]{1,4}){1,6}|:(?::[0-9a-f]{1,4}){1,7})(?![0-9a-f:])/gi;
const MAC_RE = /(?<![0-9a-f:-])[0-9a-f]{2}([:-])(?:[0-9a-f]{2}\1){4}[0-9a-f]{2}(?![0-9a-f:-])/i;

/** IPv4（四段都 ≤ 255，可帶 /CIDR 或 :port）、IPv6、MAC。版本號、章節編號、OID（超過四段）、時間（01:40:11）不算。 */
export function hasNetworkAddress(t: string): boolean {
  if (MAC_RE.test(t)) return true;
  for (const m of t.matchAll(IPV4_RE)) {
    const oct = [m[1], m[2], m[3], m[4]].map(Number);
    if (oct.some((o) => o > 255)) continue;
    const before = t.slice(0, m.index);
    if (DOTTED_NOT_IP_BEFORE.test(before) || DOTTED_NOT_IP_AFTER.test(t.slice((m.index ?? 0) + m[0].length))) continue;
    if (oct.every((o) => o <= 9) && !IP_CUE_RE.test(t)) continue;
    return true;
  }
  for (const m of t.matchAll(IPV6_RE)) {
    const s = m[0];
    if ((s.match(/:/g) ?? []).length >= 3 && (s.includes('::') || /[a-f]/i.test(s))) return true;
  }
  return false;
}

/** 同框分機：「分機 6918」「ext. 2231」「Extension: 21」「02-2345-6789 轉 123」。「x30」「X12」（數量、型號）不算。 */
const EXT_INLINE_RE = /(?:分機|\bext\b\.?|\bextension\b|(?<=\d)\s*轉)\s*(?:no\.?|號碼)?\s*[:：#]?\s*(?=(?:[OolISBZ]*\d){2})[\dOolISBZ]{2,6}(?![\dA-Za-z]|[/.-]\d)/i;
const CARD_BRANDS = '(?:\\bvisa\\b|master\\s?card|\\bjcb\\b|\\bamex\\b|american\\s?express|union\\s?pay|銀聯|\\bdiscover\\b|\\bdiners\\b|信用卡|金融卡|簽帳卡|公司卡|\\bdebit\\s?card\\b|\\bcredit\\s?card\\b|\\bcorporate\\s?card\\b)';
/** 卡別＋完整末四碼；後面接年、元、點數的（「Visa 2026 年度回饋」「信用卡 1200 元」）不算。 */
const CARD_LAST4_INLINE_RE = new RegExp(`${CARD_BRANDS}\\s*(?:[•●*·xX]{1,8}\\s*|ending(?:\\s?in)?\\s*|末四碼\\s*|尾號\\s*)?[-:：]?\\s*\\d{4}(?![\\d,.])(?!\\s*(?:年|元|點|points?\\b|pts\\b|ntd|twd|usd))`, 'i');
/** 第五輪 X、L 的「短值」：去掉前綴後只剩 2–6（分機）或 4（末四碼）個類數字字元，OCR 混淆字母（O、l、I、S、B、Z）可以有，但真正的數字要占多數。 */
export function shortDigitsValue(raw: string, kind: 'ext' | 'last4'): boolean {
  // OCR 在短號碼中間多切一個空白（「8 000」「#6 691」）：去掉一個內部空白再比
  const t = raw.normalize('NFKC').trim().replace(/^(#?\s?[\dOolIS|BZ]{1,4}) ([\dOolIS|BZ]{1,4})$/, '$1$2');
  const body = kind === 'ext'
    ? t.replace(/^(?:#|ext\.?|分機|x)\s*/i, '')
    : t.replace(new RegExp(`^${CARD_BRANDS}\\s*`, 'i'), '').replace(/^(?:[•●*·xX]{1,8}|ending(?:\s?in)?|末四碼|尾號)\s*/i, '');
  const n = kind === 'ext' ? /^[\dOolIS|BZ]{2,6}$/.test(body) : /^[\dOolIS|BZ]{4}$/.test(body);
  if (!n) return false;
  const digits = (body.match(/\d/g) ?? []).length;
  return digits >= Math.max(2, body.length - 1);
}
export { CARD_BRANDS };

const R0B_LABELS = '(?:\\b(?:travel\\s+document|passport|employee|staff|student|member(?:ship)?|loyalty(?:\\sprogram)?|badge|household(?:\\sregistration)?|enrollment|matriculation|medical\\srecord|patient|customer|policy)\\s*(?:id|n[o0]\\.?|number|#)|職員編號|員工編號|學號|會員號|會員編號|病歷號碼?|保單號碼?|客編)';
const R0B_OLD = new RegExp(`${R0B_LABELS}\\s*[:：]?\\s*(?:[A-Z]{0,4}[-\\s]?\\d{4,}|[a-z0-9][\\w.]{2,}(?:[._]|\\d)[\\w.]*)`, 'i');
const R0B_H = new RegExp(`${R0B_LABELS}\\s*[:：]?\\s*(?:emp(?:loyee)?\\.?\\s*(?:id|n[o0]\\.?|number)\\s*[:：]?\\s*)?(?:[A-Z]{0,4}[-\\s]?\\d{4,}|[a-z0-9][\\w.]{2,}(?:[._](?=\\w|\\s*$)|\\d)[\\w.]*)`, 'i');
/** R0b：句中或同框的「可識別個人編號」標籤＋值。h = 第五輪 H 的版本（見 detectPatternWide 的註解）。 */
function r0bLabelValue(fixed: string, h: boolean): boolean {
  return (h ? R0B_H : R0B_OLD).test(fixed);
}
/** 第五輪 H：這個框在 H 關閉時會被 R0b 當成「標籤＋值」，H 開啟後才是單純的標籤（雙語表頭「員工編號 Emp. ID」）。 */
export function isLabelOnlyWithH(raw: string): boolean {
  const fixed = numericRunFix(raw.normalize('NFKC'));
  return R0B_OLD.test(fixed) && !R0B_H.test(fixed);
}

/**
 * 第七輪 R（指引 v3.4 第 1 條）：社區住戶的棟樓戶別。
 * strong：字母棟別＋樓層 F＋戶（B-12F-3、C-03F-12、B12F-3）、字母＋「棟」＋樓層（A棟12F-3、D棟7F-1、A棟12樓之3）；
 * weak：只有樓層＋戶（15F-3）、字母＋樓＋戶（D16-5、A4-2）、字母＋4 碼（C0405、A1105）、「12樓之3」。
 * OCR：數字位置的 l／I／|／O／o 換回數字（B-l2F-4、A棟O3F-2），「楝」當「棟」，token 中間多切的一個空白（C1 8-4）。
 */
const UD = '[0-9lI|Oo]';
const UNIT_STRONG_SRC = `[A-Z][-‐–]?${UD}{1,2}F[-‐–]${UD}{1,2}|[A-Z]\\s?[棟楝]\\s?${UD}{1,2}(?:F[-‐–]?${UD}{1,2}|樓(?:之${UD}{1,2})?)`;
const UNIT_WEAK_SRC = `${UD}{1,2}F[-‐–]${UD}{1,2}|[A-Z]${UD}{1,2}[-‐–]${UD}{1,2}|[A-Z]${UD}{4}|${UD}{1,2}樓之${UD}{1,2}`;
const UNIT_STRONG_WHOLE = new RegExp(`^(?:${UNIT_STRONG_SRC})$`);
const UNIT_WEAK_WHOLE = new RegExp(`^(?:${UNIT_WEAK_SRC})$`);
/** 框裡任何位置的 strong 戶別（前後不能緊接英數字：黏著中文可以，「戶別A棟12F-3已繳」）。 */
export const UNIT_STRONG_IN = new RegExp(`(?<![A-Za-z0-9])(?:${UNIT_STRONG_SRC})(?![A-Za-z0-9])`);
/** 開頭的戶別（strong 或 weak），用在標籤後面的值。 */
export const UNIT_LEAD = new RegExp(`^\\s*[:：]?\\s*(?:${UNIT_STRONG_SRC}|${UNIT_WEAK_SRC})(?![A-Za-z0-9])`);
function unitDigitsOk(t: string): boolean {
  // 數字位置的混淆字母最多一個，真正的數字至少 2 個
  const conf = (t.match(/(?<=[\d\-‐–FA-Z棟楝樓之])[lI|Oo]|[lI|Oo](?=[\d\-‐–F])/g) ?? []).length;
  return conf <= 1 && (t.match(/\d/g) ?? []).length >= 2;
}
export function unitShape(raw: string): 'strong' | 'weak' | undefined {
  const t0 = raw.normalize('NFKC').trim();
  if (t0.length < 3 || t0.length > 14) return undefined;
  for (const t of t0.includes(' ') ? [t0, t0.replace(/ /, '')] : [t0]) {
    if (/\s/.test(t) && !/[棟楝]/.test(t)) continue;
    if (UNIT_STRONG_WHOLE.test(t) && unitDigitsOk(t)) return 'strong';
    if (UNIT_WEAK_WHOLE.test(t) && unitDigitsOk(t)) return 'weak';
  }
  return undefined;
}
/** 第七輪 Y：取件碼家族標籤旁的值：3–8 碼數字（可有一個 OCR 混淆字母、可分成兩段「110 157」）、圓點，或含 2 個以上數字的短英數碼。 */
export function pickupCodeValue(raw: string): boolean {
  const t = raw.normalize('NFKC').trim();
  if (/^[•●*]{3,}$/.test(t)) return true;
  const body = t.replace(/^(\d{3}) (\d{3})$/, '$1$2');
  if (/^[\dOolIS|B]{3,8}$/.test(body)) return (body.match(/\d/g) ?? []).length >= Math.max(3, body.length - 1);
  return /^[A-Za-z0-9]{4,10}$/.test(body) && (body.match(/\d/g) ?? []).length >= 2 && /\d/.test(body[body.length - 1] as string);
}

function isPlausibleDate(s: string): boolean {
  const m = /^(\d{1,4})-(\d{1,2})-(\d{1,4})$/.exec(s);
  if (!m) return false;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return (a <= 12 && b <= 31 && (c >= 1900 || m[3]!.length <= 2)) || (a <= 31 && b <= 12) || (a >= 1900 && b <= 12 && c <= 31);
}

/** 不看標籤的形狀規則開關（PM 裁定啟用 A、C、D；量測用，可個別關掉）。 */
export const NO_LABEL_RULES: {
  A: boolean; C: boolean; D: boolean; P: boolean; E: boolean; F: boolean; Bn: boolean; X: boolean; L: boolean; V: boolean; N: boolean; H: boolean; U: boolean; I: boolean; G: boolean; T: boolean; K: boolean; M: boolean; Q: boolean; W: boolean; O: boolean; J: boolean;
  R: boolean; Rn: boolean; Y: boolean; S: boolean; Sn: boolean; Ac: boolean; Wc: boolean; Um: boolean; Pc: boolean; Cu: boolean; Vb: boolean; Sr: boolean;
} = {
  A: true, C: true, D: true,
  // 第四輪候選（§K）：P 句中保單代號、E 多一個空白的號碼、F 使用者代號、Bn 窄化版形狀 B（旁邊有人名才遮，在 classify.ts）
  P: true, E: true, F: true, Bn: true,
  // 第五輪（指引 v3.2，§L）：X 分機、L 完整末四碼、V IP／MAC 位址、N 發給個人的編號（同框的部分在這裡，標籤與欄頭的部分在 classify.ts）
  X: true, L: true, V: true, N: true,
  // 第五輪 H：欄頭是個資標籤時的欄位推導修正（classify.ts 3b）與雙語表頭「員工編號 Emp. ID」不再被當成值（PM 判準見 §L）
  H: true,
  // 第六輪（指引 v3.3，ADR-014 §11，§M）：U 日誌／稽核紀錄的登入帳號（同框的線索詞與獨立的帳號形狀，這裡）；
  // I 裝置識別碼、司機／員工代號標籤（classify.ts）；G 欄頭是使用者／操作者類的欄位（classify.ts）；
  // T HS 稅則號只在標籤或欄頭明說時不遮（減少遮蔽，classify.ts）；K 卡片背面末三碼標籤 → 密碼（classify.ts）
  U: true, I: true, G: true, T: true, K: true,
  // 第六輪 M：點分隔的台灣手機（QA 回報的既有缺口，PM 裁定本輪修）
  M: true,
  // 第六輪 Q：帳號的分隔點被 OCR 讀成逗號或句號（tsai,jh）；W：H 的帳號／證號／電話／email／卡號欄改成 fail-closed（classify.ts 3b）
  //（QA 第六輪嚴格 E2E 的 mislabel 頁；第五輪就有的缺口，PM 裁定本輪修）
  Q: true, W: true,
  // 第六輪 O：金額分支判「不遮」的框，裡面另有明確的帳號、證號、電話、email token 時改成遮（classify.ts 第 5 步；PM 裁定本輪修）
  O: true,
  // 第六輪 J：OCR 吃掉 token 之間的窄空白（8471.30.00tsai,jh、chen.mx交換器19）：U／Q 的帳號、O 的 token 也在字元類別的交界切開找（PM 裁定本輪修）
  J: true,
  // 第七輪（指引 v3.4，ADR-014 §12，§N）。每一條都可以單獨關掉；標籤類的開關只控制第七輪新增的詞（第六輪就有的標籤不受影響）。
  // R 社區住戶的棟樓戶別（v3.4 第 1 條）：戶號／戶別／住戶等標籤旁、同框、同欄的戶別，以及明確的戶別形狀（B-12F-3、A棟12F-3），classify.ts 3i；
  // Rn 只有樓層＋戶的弱形狀（15F-3、D16-5、A1105）：同框有人名，或同一欄已經有遮住的戶別（classify.ts 3i）；
  // Y 取件碼家族的標籤（v3.4 第 3 條：接送碼、取書碼、取件碼，lexicon PICKUP_CODE_LABELS；句中的線索在 containsSecret）；
  // S 學籍與考試的編號標籤（考生編號、准考證，lexicon SCHOOL_ID_LABELS）；Sn 學號形狀＋人名（形狀 B 的延伸，classify.ts 3e）；
  // Ac 英文欄頭 Account／Login（整框只有這個詞才算，值要像帳號；第六輪已知缺口第 1 項）；
  // Wc 整欄的帳號都被 OCR 讀錯（W 的「同欄至少 2 格本來就像值」放寬，只限帳號名稱欄；缺口第 2 項）；
  // Um 帳號和其他字同框、不是金額框（「wang_yt 交換器」「備註 tsai.jh」；缺口第 3 項）；Pc 付款碼、銷帳編號的標籤（v3.4 第 6 條）
  // Cu 門禁卡、感應卡的卡片識別碼欄（欄頭只寫「Card」「卡片」，值是 3D:D0:6B:06、0498529AA8031E；v3.2 第 3 條 → account）；
  // Vb 訪客證、識別證欄的 3 碼代號（V-005；G 的 weak 欄頭原本只接受 4–6 碼）；Sr 句中「密碼／code 重設為 0150」的說法
  R: true, Rn: true, Y: true, S: true, Sn: true, Ac: true, Wc: true, Um: true, Pc: true, Cu: true, Vb: true, Sr: true,
};
/** 舊開關：只控制 C（連字號版本）。 */
export function setNoLabelIdHyphen(v: boolean): void { NO_LABEL_RULES.C = v; }

/**
 * R1：一段「以數字為主」的字串（數字、混淆字母、分隔符號），把混淆字母全部換成數字。
 * 條件：這一段至少 4 個字、真正的數字至少 2 個且占一半以上，避免改到一般英文字。
 */
export function numericRunFix(s: string): string {
  const map: Record<string, string> = { O: '0', o: '0', l: '1', I: '1', '|': '1', S: '5', s: '5', B: '8' };
  // 一個 token（空白分隔）內的連續段；分隔符號只接受 - . ( )，不跨空白，避免把「is 1234」的 s 也改掉
  return s.replace(/[0-9OolIS|sB](?:[0-9OolIS|sB]|[-.()](?=[0-9OolIS|sB]))*/g, (run, offset: number) => {
    const chars = run.replace(/[-.()]/g, '');
    const digits = (chars.match(/\d/g) ?? []).length;
    if (chars.length < 4 || digits < 2 || digits * 2 < chars.length) return run;
    // 前面緊接著英文字（ZB-3782…、ORD-…）：開頭的字母是代碼字首，不換；只換第一個數字之後的混淆字母
    if (offset > 0 && /[A-Za-z]/.test(s[offset - 1] as string)) {
      const k = run.search(/\d/);
      return run.slice(0, k) + run.slice(k).replace(/[OolIS|sB]/g, (c) => map[c] as string);
    }
    return run.replace(/[OolIS|sB]/g, (c) => map[c] as string);
  });
}

function detectPatternCore(raw: string): PatternHit | undefined {
  const t = digitFix(raw).normalize('NFKC');
  const trimmed = t.replace(/\s/g, '');
  if (DOTS_RE.test(trimmed)) return { kind: 'password', reason: 'PASSWORD_DOTS' };
  if (EMAIL_RE.test(t)) return { kind: 'email', reason: 'EMAIL_PATTERN' };

  // 遮蔽字元（•●⚫○◦＊）視同 *；中點 · ∙ 常當分隔符，不轉
  const tm = t.replace(/[•●⚫○◦＊]/g, '*');
  const up = tm.toUpperCase();
  const idm = ID_RE.exec(up.replace(/(?<=[A-Z0-9])[\s-](?=\d)/g, ''));
  if (idm) {
    const id = idm[0];
    if (twIdValid(id)) return { kind: 'id', reason: 'ID_TW_CHECKSUM' };
    if (/^[A-Z][1289]/.test(id)) return { kind: 'id', reason: 'ID_TW_FORMAT' };
  }
  const upNs = up.replace(/(?<=[A-Z0-9*])\s+(?=[0-9*])/g, '');
  if (/\*/.test(upNs) && ID_PARTIAL_RE.test(upNs) && /\*{2,}/.test(upNs)) {
    const m = ID_PARTIAL_RE.exec(upNs);
    if (m && /^[A-Z][0-9]/.test(m[0])) return { kind: 'id', reason: 'ID_TW_PARTIAL' };
  }

  if (CARD_MASKED_RE.test(tm)) return { kind: 'card', reason: 'CARD_MASKED' };
  if (/(?<![A-Za-z0-9])[A-Z]{1,3}\d{8,}(?!\d)/.test(up)) return { kind: 'account', reason: 'ACCOUNT_PATTERN' };
  if (MOBILE_RE.test(t)) return { kind: 'phone', reason: 'PHONE_MOBILE' };
  if (PHONE_MASKED_RE.test(tm)) return { kind: 'phone', reason: 'PHONE_MASKED' };
  if (NO_LABEL_RULES.M && MOBILE_DOT_RE.test(tm)) return { kind: 'phone', reason: /\*/.test(tm.match(MOBILE_DOT_RE)?.[0] ?? '') ? 'PHONE_MASKED' : 'PHONE_MOBILE' };

  // 數字群組：卡號／帳號
  for (const m of t.matchAll(DIGIT_GROUP_RE)) {
    const grp = m[0];
    const digits = grp.replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19) {
      if (luhnValid(digits)) return { kind: 'card', reason: 'CARD_LUHN' };
      if (/^\d{4}([\s-])\d{4}\1\d{4}\1\d{4}$/.test(grp)) return { kind: 'card', reason: 'CARD_FORMAT' };
    }
  }
  if (LANDLINE_RE.test(t)) return { kind: 'phone', reason: 'PHONE_LANDLINE' };
  // ADR-014：外國身分號碼（SSN／ITIN），含部分遮蔽
  if (SSN_RE.test(tm)) return { kind: 'id', reason: 'ID_FOREIGN_FORMAT' };
  // 北美格式（(409) 555-0100、947.555.0159、+1 415-555-0100）
  if (NANP_RE.test(t)) return { kind: 'phone', reason: 'PHONE_LANDLINE' };
  for (const m of t.matchAll(DIGIT_GROUP_RE)) {
    const grp = m[0];
    const digits = grp.replace(/\D/g, '');
    if (DATE_RE.test(grp) || /^\d{4}-\d{1,2}-\d{1,2}\b/.test(grp)) continue;
    // 10–20 碼：帳號、付款條碼數字（ADR-014）；訂單、追蹤號碼由標籤排除
    if (digits.length >= 10 && digits.length <= 20) {
      if (/-/.test(grp)) return { kind: 'account', reason: 'ACCOUNT_PATTERN' };
      return { kind: 'account', reason: 'ACCOUNT_LONG_DIGITS' };
    }
  }
  if (MASKED_ACCOUNT_RE.test(tm) || ELLIPSIS_TAIL_RE.test(tm)) return { kind: 'account', reason: 'ACCOUNT_MASKED' };
  // 部分遮蔽的證件號／帳號：DV0***555、3*****428、C9****978（前後都要有英數字，至少 3 個遮蔽字元）
  if (MASKED_ID_GENERIC_RE.test(tm.toUpperCase())) return { kind: 'account', reason: 'ACCOUNT_MASKED' };
  // 「Account 8491756」「帳號 12345678」：帳戶詞後面緊接 6 碼以上數字
  if (/(?:\b(?:account|acct|a\/c)\b|帳號|帳戶)\s*(?:no\.?|number|#)?\s*[:：]?\s*\d{6,}/i.test(t)) return { kind: 'account', reason: 'ACCOUNT_PATTERN' };
  // 帳戶選單「42191333: Hannah Patel」：6–12 碼數字＋冒號＋人名（排除 yyyymmdd 日期）
  const acctName = /^\s*(\d{6,12})\s*[:：]\s*(.+)$/.exec(t);
  if (acctName && !/^(19|20)\d{2}(0[1-9]|1[0-2])\d{2}$/.test(acctName[1] as string) && /^[\p{L}][\p{L}\s.'·-]{1,30}$/u.test((acctName[2] as string).trim())) return { kind: 'account', reason: 'ACCOUNT_PATTERN' };
  // ADR-014：獨立的使用者名稱方框（mei_lin21、admin.jason65、@amy_017）：英文字開頭、含 . 或 _、以數字結尾，不像網域或檔名
  if (/^@?[a-z][a-z0-9]*[._][a-z0-9._]*\d{1,4}$/i.test(t.trim()) && !/\.(com|net|org|tw|io|pdf|png|jpg|docx?|xlsx?|csv|txt|zip)\b/i.test(t)) return { kind: 'account', reason: 'ACCOUNT_PATTERN' };
  // 手機條碼載具（/ABC+123，斜線開頭 8 碼）
  if (/(?<![\w/])\/[0-9A-Z.+-]{7}(?![\w])/.test(t)) return { kind: 'account', reason: 'ACCOUNT_PATTERN' };
  // OCR 截斷的 email：「amy_tsai2@example.o…」
  if (EMAIL_TRUNC_RE.test(t)) return { kind: 'email', reason: 'EMAIL_PATTERN' };
  // OCR 容錯（小字常見）：email 的「.」讀成「,」、「@」前後多出空白；帳號分隔的「-」讀成「.」（至少保留一個「-」，避免把金額當帳號）
  if (EMAIL_OCR_RE.test(t)) return { kind: 'email', reason: 'EMAIL_PATTERN' };
  for (const m of t.matchAll(ACCOUNT_OCR_RE)) {
    const digits = m[0].replace(/\D/g, '');
    // 至少一個「-」，或分隔符號 ≥3 個（金額最多 2 個「.」千分位誤讀；「436.02.763232.5」是帳號）
    if (digits.length >= 10 && digits.length <= 16 && (m[0].includes('-') || (m[0].match(/[-.]/g)?.length ?? 0) >= 3)) {
      return { kind: 'account', reason: 'ACCOUNT_PATTERN' };
    }
  }
  // 身分證開頭字母被讀成符號（S→$、5；I→1 等）：只有換回字母後檢查碼正確才算
  const lead = /(?<![A-Za-z0-9])[$§]\s?([12]\d{8})(?!\d)/.exec(t);
  if (lead && twIdValid('S' + lead[1])) return { kind: 'id', reason: 'ID_TW_CHECKSUM' };
  return undefined;
}

// ---------------- 金額 ----------------
const CUR = '(?:nt\\$|ntd|twd|usd|us\\$|hk\\$|jpy|eur|\\$|¥|€|£)';
const NUM = '[-−+]?\\(?\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?\\)?|[-−+]?\\(?\\d+(?:\\.\\d+)?\\)?';
const AMOUNT_RE = new RegExp(
  `${CUR}\\s?(?:${NUM})|(?:${NUM})\\s?(?:元(?![大寶素旦首件月年宵氣])|萬|億|點|pts|points|usdt|usdc|btc|eth|${CUR})|[-−+]?\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|[-−+]?\\d+\\.\\d{1,8}(?![\\d.%])`,
  'i',
);
const MASKED_AMOUNT_RE = /(?:nt\$|\$|twd)\s?\*{3,}|\*{3,}\s?元/i;
/** 三段式版本號（4.10.8、v5.12.7、17.2.1）：前後不接數字或點，第一段 1–2 位、第二段 1–3 位、第三段 1–4 位。
 *  金額比對前先把它換成空白，避免從中間切出「10.8」當金額（第六輪；四段的 IP、帶點的電話不受影響）。 */
const SEMVER_RE = /(?<![\d.a-uw-z])\d{1,2}\.\d{1,3}\.\d{1,4}(?![\d.])/g; // 前面可以是 v（v5.12.7），不能是其他英文字母（OCR 雜訊的 IP「156.z1.54.232」）

export type AmountParse = { amountText: string; residue: string; masked: boolean };

/**
 * 判斷方框是否含金額。residue 是金額以外的文字（可能是同框標籤，例如「可用餘額」）。
 * 日期、時間、百分比不算金額。
 */
export function parseAmount(raw: string): AmountParse | undefined {
  const t = lower(digitFix(raw)).replace(/(?<=\d,?\d*)\s(?=\d{2,3}(?!\d))/g, '').replace(SEMVER_RE, (v) => ' '.repeat(v.length));
  if (MASKED_AMOUNT_RE.test(t)) return { amountText: t, residue: t.replace(MASKED_AMOUNT_RE, ''), masked: true };
  const m = AMOUNT_RE.exec(t);
  if (!m) return undefined;
  const s = m[0];
  // 排除百分比、日期、時間
  const after = t.slice((m.index ?? 0) + s.length, (m.index ?? 0) + s.length + 1);
  if (after === '%') return undefined;
  if (/^\d{1,4}[\/-]\d{1,2}([\/-]\d{1,2})?$/.test(s.trim()) || /^\d{1,4}\.\d{1,2}\.\d{1,2}$/.test(s.trim())) return undefined;
  if (/\d:\d/.test(t) && !/[$元,]/.test(s)) return undefined;
  const residue = (t.slice(0, m.index) + ' ' + t.slice((m.index ?? 0) + s.length)).trim();
  return { amountText: s, residue, masked: false };
}

export function isNumericLike(raw: string): boolean {
  const c = lower(digitFix(raw)).replace(/[\s,.$元%+\-−()*]/g, '');
  return c.length > 0 && /^(nt|twd|usd|ntd)?\d+$/.test(c);
}

// ---------------- 地址、人名、自由文字密碼（啟發式）----------------
const ADDRESS_RE = /(\d{3,6})?[\u4e00-\u9fff]{1,3}[市縣][\u4e00-\u9fff]{1,4}[區鄉鎮市][\u4e00-\u9fff\d]{0,8}(路|街|大道|巷|弄|里|村)/;
const ADDRESS_EN_RE = /\b(no\.?\s?\d+|\d+\s?f\.?|lane\s\d+|sec\.?\s?\d)\b.*\b(rd|road|st|street|ave|dist)\b/i;

export function looksLikeAddress(raw: string): boolean {
  const t = raw.normalize('NFKC');
  return ADDRESS_RE.test(t) || ADDRESS_EN_RE.test(t) || /[\u4e00-\u9fff]{1,3}[市縣][\u4e00-\u9fff]{1,4}[區鄉鎮市][\u4e00-\u9fff]{0,6}\*{2,}/.test(t);
}

/** 常見台灣姓氏（中文）與羅馬拼音姓氏。只用來辨識畫面上的人名樣式，不含任何個人資料。 */
const CJK_SURNAMES = '陳林黃張李王吳劉蔡楊許鄭謝郭洪曾邱廖賴周徐蘇葉莊呂江何蕭羅高潘簡朱鍾彭游詹胡施沈余盧梁趙顏柯翁魏孫戴范方宋鄧杜傅侯曹薛丁卓馬阮董唐温溫藍蔣石古紀姚連歐馮程湯黎田康白涂';
const ROMAN_SURNAMES = new Set(
  'chen lin huang chang zhang lee li wang wu liu tsai cai yang hsu xu cheng zheng hsieh xie kuo guo hung hong tseng zeng chiu qiu liao lai chou zhou hsiao xiao lo luo kao gao pan chu zhu chung zhong peng yu chan ho he kang su yeh ye chuang zhuang lu lyu fang shih shi tang sung song teng deng wei sun tai dai fan tu du fu hou tsao cao hsueh xue ting ding cho zhuo ma juan ruan tung dong yen yan ko ke weng chao zhao chien jian lan chiang jiang yao lien lian ou feng tien tian pai bai'.split(' '),
);
const CJK_STOP = new Set(['高雄', '高鐵', '高級', '方案', '方式', '周末', '周年', '林口', '張數', '許可', '曾經', '何時', '江湖', '游戲', '朱紅', '黃金', '白金', '石油', '田園', '馬上', '康健', '溫度', '程式', '連結', '歐元', '唐朝', '丁字', '杜絕', '范例', '鄭重', '董事', '董事會', '施工', '蘇打', '黎明', '藍色', '白色', '紀錄', '紀念', '湯匙', '馮', '石', '康']);

/** 單獨一個方框是人名（2–4 個中文字且姓氏常見，或「名 姓」英文樣式），或含有遮蔽過的人名（陳○明）。 */
export function looksLikeName(raw: string): boolean {
  const t = raw.normalize('NFKC').trim();
  if (/^[\u4e00-\u9fff][○〇Ｏ*＊Oxｘ][\u4e00-\u9fff]?$/.test(t) || /^[\u4e00-\u9fff][○〇Ｏ*＊]{1,2}$/.test(t)) return CJK_SURNAMES.includes(t[0] as string);
  if (/^[\u4e00-\u9fff]{2,4}$/.test(t)) return CJK_SURNAMES.includes(t[0] as string) && !CJK_STOP.has(t) && !CJK_STOP.has(t.slice(0, 2));
  const m = /^([A-Z][a-z]+|[A-Z]+)(?:[ -]([A-Z][a-z]+|[A-Z]+))?\s+([A-Z][a-z]+|[A-Z]+)$/.exec(t);
  if (m) return ROMAN_SURNAMES.has((m[3] as string).toLowerCase()) || ROMAN_SURNAMES.has((m[1] as string).toLowerCase());
  return false;
}

/** 句子中嵌入的人名：「轉帳給 李淑婷」「Sent to Iris Huang」「與陳小明看診」「王小明 回覆了你」「Dr. Chen」。 */
export function containsEmbeddedName(raw: string): boolean {
  const t = raw.normalize('NFKC');
  const cjk = new RegExp(`(給|與|致|和|跟|收件人|寄件人|付款人|收款人|from|to)\\s*[${CJK_SURNAMES}][\\u4e00-\\u9fff○〇*]{1,2}(?![\\u4e00-\\u9fff])|[${CJK_SURNAMES}][\\u4e00-\\u9fff○〇*]{1,2}\\s*(您好|你好|先生|小姐|回覆|傳送|說|邀請|已|看診|醫師)`);
  if (cjk.test(t)) return true;
  for (const m of t.matchAll(/\b([A-Z][a-z]+)\s+([A-Z][a-z]+)\b/g)) {
    if (ROMAN_SURNAMES.has((m[2] as string).toLowerCase())) return true;
  }
  if (/\b(dr|mr|mrs|ms|miss)\.?\s+[A-Z][a-z]+/i.test(t)) return true;
  if (/^(hi|hello|hey|dear)\s+[A-Z][a-z]+\s*[,，!]?$/i.test(t.trim()) || /^(親愛的|嗨|哈囉)\s*[\u4e00-\u9fff]{1,3}\s*[,，]?$/.test(t.trim())) return true;
  return false;
}

/** 自由文字中的密碼／驗證碼：「wifi 密碼是 tw513326」「OTP 123456」。 */
export function containsSecret(raw: string): boolean {
  const n = raw.normalize('NFKC');
  // R1：OCR 混淆（8O21B331、c0nfirm、c0de）先換回來再比
  const t0 = n.toLowerCase();
  const t1 = numericRunFix(n).toLowerCase().replace(/(?<=[a-z])0(?=[a-z])|(?<=\b[a-z])0(?=[a-z])/g, 'o').replace(/(?<=[a-z])1(?=[a-z])/g, 'l');
  return secretIn(t0) || (t1 !== t0 && secretIn(t1));
}

function secretIn(t: string): boolean {
  return (
    // 第七輪 Y（指引 v3.4 第 3 條）：取件碼家族（學童接送碼、取書碼、取件密碼、簽收碼）
    (NO_LABEL_RULES.Y && /(接送碼|取書碼|取書密碼|取件密碼|簽收碼)\s*(是|為|:|：)?\s*[a-z0-9]{3,}/.test(t)) ||
    // 第七輪 Sr：「保險箱密碼重設 0150」「safe code reset to 7071」「PIN changed to 4821」
    (NO_LABEL_RULES.Sr && /(密碼|密碼鎖|code|pin|passcode|password)\s*(已)?(重設為?|重置為?|改為|改成|設為|設定為|更新為|reset\s+to|changed\s+to|set\s+to|updated\s+to)\s*[:：]?\s*[a-z0-9]{3,8}\b/.test(t)) ||
    /(確認碼|授權碼|交易授權碼|取件碼|提貨碼|取貨碼|登入碼|動態碼|驗證碼|認證碼)\s*(是|為|:|：)?\s*[a-z0-9]{4,}/.test(t) ||
    /\d{4,8}\s*[，,。.]?\s*(\d+\s*分鐘內有效|請於.{0,10}(取件|取貨|使用|輸入))/.test(t) ||
    /複製\s*(驗證碼)?\s*[「"“]?\d{4,8}/.test(t) ||
    /(security|verification|login|sign[-\s]?in|one[-\s]?time|access|auth\w*|confirmation)\s*code\b.{0,30}?[:：]\s*\d{4,8}\b/.test(t) ||
    /(密碼|password|pas[s5]w[o0]rd|passcode|pwd|pin碼|驗證碼|otp|安全碼)\s*(是|為|:|：|is)?\s*[a-z0-9!@#$%^&*._-]{4,}/.test(t) ||
    /(your|verification|security|login|sign[-\s]?in|one[-\s]?time|2fa|access|sms)\s*code\s*(is|:|：)?\s*\d{4,8}\b/.test(t) ||
    /\bpin\s*(code)?\s*(is|:|：)?\s*\d{4,8}\b/.test(t) ||
    // ADR-014 補充 B（R3）：句中的憑證
    /(密碼|password|passcode|pin)\s*(是|為|:|：|is)?\s*[•●*]{4,}/.test(t) ||
    /\b\d{4,8}\b[^\d]{0,6}\b(is\s+your|是您的|為您的)\b.{0,30}(code|otp|pin|passcode|碼)/.test(t) ||
    /(wi[-\s]?fi\s*)?(pw|password|passcode|pass|密碼)\s*[:：]\s*[a-z0-9_.!@#$%-]{4,}/.test(t) && /(wi[-\s]?fi|\bpw\b|door|locker|門禁)/.test(t) ||
    /(pick[-\s]?up|collection|door|gate|locker|entry|access|wi[-\s]?fi|取件|取貨|門禁|開門|置物櫃)\s*(code|碼|密碼|pw|pass(word)?)?\s*(是|為|:|：|is)?\s*[a-z0-9_!@#$%-]*\d[a-z0-9_!@#$%-]*/.test(t) && /(code|碼|密碼|pw|pass|門禁|wi[-\s]?fi)/.test(t) ||
    /\buse\s+\d{4,8}\s+to\s+(confirm|verify|sign|log|complete|continue)/.test(t) ||
    // 簡訊驗證碼被換行切斷（「146085 is your 速達物流 sign-in」「速達物流: use 307373 to」）
    /^\s*\d{4,8}\s+(is\s+your|是您的|為您的)\b/.test(t) || /\buse\s+\d{4,8}\s+to\s*$/.test(t) ||
    /\bcopy\s*(code)?\s*["“「]?\d{4,8}\b/.test(t) ||
    /\bcode\s*(is|:|：)\s*\d{4,8}\b/.test(t) ||
    /\b\d{4,8}\b\.?\s*(it\s+)?(expires|is\s+valid|never\s+share|don'?t\s+share|do\s+not\s+share)|\d{4,8}\s*[，,。.]?\s*(請勿|勿告知|有效時間|分鐘內有效)/.test(t)
  );
}

function editDistance(a: string, b: string, cap: number): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > cap) return cap + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/**
 * OCR 容錯的詞彙比對（只用於「偏向遮蔽」的方向，例如餘額標籤）：
 * ASCII 詞長 ≥5 容許 1 個編輯、≥8 容許 2 個；CJK 詞長 ≥3 容許 1 個替換。短詞不做模糊比對。
 */
export function fuzzyFindTerm(text: string, terms: readonly string[]): string | undefined {
  const asciiText = lower(text).replace(/[^a-z]/g, '');
  const cjkText = compact(text);
  for (const t of terms) {
    const ascii = ASCII_RE.test(t);
    const term = ascii ? t.toLowerCase().replace(/[^a-z]/g, '') : t;
    const cap = ascii ? (term.length >= 8 ? 2 : term.length >= 5 ? 1 : 0) : [...term].length >= 3 ? 1 : 0;
    if (cap === 0) continue;
    const hay = ascii ? asciiText : cjkText;
    for (let len = term.length - cap; len <= term.length + cap; len++) {
      for (let i = 0; i + len <= hay.length; i++) {
        if (editDistance(term, hay.slice(i, i + len), cap) <= cap) return t;
      }
    }
  }
  return undefined;
}
