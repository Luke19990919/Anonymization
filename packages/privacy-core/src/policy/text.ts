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
  | { kind: 'card'; reason: 'CARD_LUHN' | 'CARD_FORMAT' | 'CARD_MASKED' }
  | { kind: 'phone'; reason: 'PHONE_MOBILE' | 'PHONE_LANDLINE' | 'PHONE_MASKED' }
  | { kind: 'account'; reason: 'ACCOUNT_PATTERN' | 'ACCOUNT_LONG_DIGITS' | 'ACCOUNT_MASKED' }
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
  const t = raw.normalize('NFKC').toLowerCase();
  return (
    /(密碼|password|passcode|pwd|pin碼|驗證碼|otp|安全碼)\s*(是|為|:|：|is)?\s*[a-z0-9!@#$%^&*._-]{4,}/.test(t) ||
    /(your|verification|security|login|sign[-\s]?in|one[-\s]?time|2fa|access|sms)\s*code\s*(is|:|：)?\s*\d{4,8}\b/.test(t) ||
    /\bpin\s*(code)?\s*(is|:|：)?\s*\d{4,8}\b/.test(t)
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
