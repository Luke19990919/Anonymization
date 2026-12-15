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

function isPlausibleDate(s: string): boolean {
  const m = /^(\d{1,4})-(\d{1,2})-(\d{1,4})$/.exec(s);
  if (!m) return false;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return (a <= 12 && b <= 31 && (c >= 1900 || m[3]!.length <= 2)) || (a <= 31 && b <= 12) || (a >= 1900 && b <= 12 && c <= 31);
}

/** 不看標籤的形狀規則開關（PM 裁定啟用 A、C、D；量測用，可個別關掉）。 */
export const NO_LABEL_RULES: { A: boolean; C: boolean; D: boolean; P: boolean; E: boolean; F: boolean; Bn: boolean; X: boolean; L: boolean; V: boolean; N: boolean; H: boolean } = {
  A: true, C: true, D: true,
  // 第四輪候選（§K）：P 句中保單代號、E 多一個空白的號碼、F 使用者代號、Bn 窄化版形狀 B（旁邊有人名才遮，在 classify.ts）
  P: true, E: true, F: true, Bn: true,
  // 第五輪（指引 v3.2，§L）：X 分機、L 完整末四碼、V IP／MAC 位址、N 發給個人的編號（同框的部分在這裡，標籤與欄頭的部分在 classify.ts）
  X: true, L: true, V: true, N: true,
  // 第五輪 H：欄頭是個資標籤時的欄位推導修正（classify.ts 3b）與雙語表頭「員工編號 Emp. ID」不再被當成值（PM 判準見 §L）
  H: true,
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

export type AmountParse = { amountText: string; residue: string; masked: boolean };

/**
 * 判斷方框是否含金額。residue 是金額以外的文字（可能是同框標籤，例如「可用餘額」）。
 * 日期、時間、百分比不算金額。
 */
export function parseAmount(raw: string): AmountParse | undefined {
  const t = lower(digitFix(raw)).replace(/(?<=\d,?\d*)\s(?=\d{2,3}(?!\d))/g, '');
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
