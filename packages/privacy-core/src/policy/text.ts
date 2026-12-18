// 擁有者：AI 科學家（src/policy/）。
/** 文字正規化、詞彙比對與個資樣式偵測（純函式，不依賴 DOM）。 */

// 第八輪效能（§O）：lower()、compact() 是純函式，但同一框的文字會被每個詞彙表的每個詞重算一次
// （plain 頁 1500 框：lower 佔 classify 自身時間約 29%，compact 和它的 regex 約 9%）。
// 快取只在單次 explain()（classify() 經由 explain()）呼叫內有效：進入時建立、離開時丟掉（核心 review：快取存的是
// 螢幕上的 OCR 原文，不能跨幀留在 worker 裡）。範圍外呼叫 lower()／compact() 就直接算，不快取。結果和不快取時完全相同。
import type { PiiField } from './lexicon.js';

let lowerCache: Map<string, string> | null = null;
let compactCache: Map<string, string> | null = null;
let cacheDepth = 0;

/**
 * 在 fn 執行期間啟用 lower()／compact() 的快取；巢狀呼叫共用最外層的快取，最外層結束（含拋出例外）時丟掉。
 * **fn 必須是同步的**（核心 review）：如果 fn 中間 await，兩次呼叫會交錯、共用同一份快取，而且快取會在 fn 真正結束前被丟掉。
 * 傳入回傳 Promise 的函式在型別上就不允許（參數型別變成 never）。
 */
export function withNormCache<T>(fn: T extends PromiseLike<unknown> ? never : () => T): T {
  if (cacheDepth++ === 0) {
    lowerCache = new Map();
    compactCache = new Map();
  }
  try {
    return (fn as () => T)();
  } finally {
    if (--cacheDepth === 0) {
      lowerCache = null;
      compactCache = null;
    }
  }
}

/** NFKC（全形轉半形）、小寫、全形冒號轉半形。 */
export function lower(s: string): string {
  let v = lowerCache?.get(s);
  if (v === undefined) {
    v = s.normalize('NFKC').toLowerCase().replace(/[：﹕]/g, ':');
    lowerCache?.set(s, v);
  }
  return v;
}

/** 比對用的緊湊形式：去掉空白、冒號、星號、括號與常見標點。 */
export function compact(s: string): string {
  let v = compactCache?.get(s);
  if (v === undefined) {
    v = lower(s).replace(/[\s:*＊()（）\[\]【】.,，、·•\-_/|>＞<]/g, '');
    compactCache?.set(s, v);
  }
  return v;
}

/** 只給測試用：目前有沒有快取（範圍外必須是 false）。 */
export function __normCacheActive(): boolean {
  return lowerCache !== null || compactCache !== null;
}

const ASCII_RE = /^[\x00-\x7f]+$/;
/** 詞 → 英文詞的 regex；非 ASCII 的詞（用 compact 子字串比對）記成 null。第八輪：連「是不是 ASCII」也只判一次。 */
const termReCache = new Map<string, RegExp | null>();
function termRe(term: string): RegExp | null {
  let re = termReCache.get(term);
  if (re === undefined) {
    if (ASCII_RE.test(term)) {
      const body = [...term].map((c) => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('[\\s_-]*');
      re = new RegExp(`(?<![a-z])${body}(?![a-z])`);
    } else re = null;
    termReCache.set(term, re);
  }
  return re;
}

/** v8.1 Zt：簡體／日文字形 → 繁體（只給中文詞比對用，見 NO_LABEL_RULES.Zt）。字表：tune OCR 有出現、而且繁體字在規則詞裡。 */
const ST_PAIRS = '缴繳黄黃额額内內页頁柜櫃吴吳统統别別编編费費参參题題装裝领領结結数數级級给給辑輯暦曆资資损損组組络絡删刪网網败敗専專頼賴陈陳电電国國项項储儲约約预預圆圓紧緊频頻刚剛细細红紅楼樓税稅来來裏裡';
const ST_FOLD: ReadonlyMap<string, string> = new Map([...ST_PAIRS].flatMap((c, i, a) => (i % 2 === 0 ? [[c, a[i + 1] as string] as [string, string]] : [])));
const ST_RE = new RegExp(`[${[...ST_FOLD.keys()].join('')}]`, 'g');
/** 只在 Zt 開著、而且字串裡有表上的字時才換；其餘原樣回傳（同一個字串物件）。 */
export function foldTermChars(s: string): string {
  if (!NO_LABEL_RULES.Zt) return s;
  ST_RE.lastIndex = 0;
  if (!ST_RE.test(s)) return s;
  ST_RE.lastIndex = 0;
  return s.replace(ST_RE, (c) => ST_FOLD.get(c) ?? c);
}

/** 詞彙比對：中文用子字串；英文詞彙要求詞邊界（避免 'tel' 命中 'hotel'），詞內可有空白／連字號。 */
export function hasTerm(text: string, term: string): boolean {
  const re = termRe(term);
  return re ? re.test(lower(text)) : foldTermChars(compact(text)).includes(term);
}

/** 第八輪：和逐詞呼叫 hasTerm 相同（regex 沒有 g／y 旗標，test 不帶狀態），只是 lower、compact 每次呼叫最多各算一次。 */
export function findTerm(text: string, terms: readonly string[]): string | undefined {
  let lo: string | undefined;
  let co: string | undefined;
  for (const t of terms) {
    const re = termRe(t);
    if (re ? re.test((lo ??= lower(text))) : (co ??= foldTermChars(compact(text))).includes(t)) return t;
  }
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
/** v8.1 R-a：OCR 讀壞的手機號碼（「0946  597 593」「0946_597_593」「(0946) 597 593」「0946 - 597 - 593」）。 */
const MOBILE_RA_RE = /(?<![\d*])(?:\+?886[\s._-]{0,3}|\(\s?0|0)9\d{2}\s?\)?[\s._-]{0,3}\d{3}[\s._-]{0,3}\d{3}(?![\d*])/;
const LANDLINE_RE = /(?<![\d*])(?:\(0\d{1,3}\)\s?|0\d{1,3}[\s-]|\+?886[\s-]?\(?\d{1,3}\)?[\s-])\d{2,4}[\s-]?\d{4}(?![\d*])/;
const PHONE_MASKED_RE = /(?<![\d*])(?:\+?886[\s-]?|0)9\d{1,2}[\s-]?[\d*]{3}[\s-]?[\d*]{3}(?![\d*])|(?<!\d)09\d{2}[\s-]?\*{3}[\s-]?\d{3}/;
const DIGIT_GROUP_RE = /(?<![\d.,])\d+(?:[\s-]\d+)*(?![\d.,])/g;
const DOTS_RE = /^[•●·∙⚫○◦*＊]{3,}$/;
const MASKED_ACCOUNT_RE = /(?<![\d*])\*{1,}[\s-]?\d(?:\s?\d){2,4}(?!\d)|(?<!\d)\d{2,6}[\s-]?\*{3,}[\s-]?\*{0,6}\d{2,5}(?!\d)|(尾號|末四碼|末4碼|末五碼|尾碼|ending(?:\s?in)?|last\s?4|後四碼|後4碼|末四位|後四位|尾數|last\s?four(?:\s?digits)?|last\s?4\s?digits)\s*[:：]?\s*\d(?:\s?\d){2,4}(?!\d)/i; // v8.1：後四碼、後4碼、末四位、後四位、尾數、last four（PM 2026-12-16）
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
/**
 * v1 Bn：英文名表的擴充（一般常見名字，從公開的常用名慣例挑一半；另一半留著量池外召回，不收）。只給 latinFullNameV1 用，
 * 既有的 latinFullName（Rl、麵包屑、Fa 選項組）不變。不是資料生成器的名字池，也不含任何個人資料。
 * 也是英文常用字的名字不收（Price、Long、Green、Hill、Hall、Cook、Reed、Ward、Gray、Costa、Ali；Roman、Nova、Luna、Jade、Hunter、Carter、Melody、Serenity、Piper、
 * Savannah、Lincoln）：「Last Price」「Limit Price」「Roman Holiday」這類不是人名。
 * 核心 12-18 審：拿掉和 QA harness 頁面重疊的（okafor、quinn、kai，harness 才能當池外）和容易撞品牌、介面字的（seo、jin、sakura、marino、klein）。
 * 核心要求量過再決定的，訓練集都沒有貢獻、又撞到品牌或地名，也拿掉：avery、jameson、santiago、athena、isla、emilia、mateus、francesca、freya、jensen。
 */
const EN_GIVEN_V1 = new Set(('mateo sebastian asher wyatt julian grayson ezra jayden josiah caleb ezekiel jaxon adrian waylon landon ' +
  'everett wesley silas beau carson xavier camila scarlett eleanor gianna naomi lillian addison valentina delilah madelyn sadie ' +
  'josephine hailey emery eloise ariana adeline ayla madeline maeve hadley priya rahul diego hiro ' +
  'kofi chidi omar yusuf lars marta matteo carmen').split(' '));
const EN_SURNAMES_V1 = new Set(('silva rossi dubois ivanov mensah singh sharma sasaki kato andersen larsen ' +
  'oliveira ferreira weber becker schulz schneider petrov horvath kovacs dvorak walsh duffy moretti bianchi colombo bruno conti').split(' '));
/**
 * v1 Bn（PM 12-18 選項 b，收窄版）：商店、媒體頁的「動作按鈕」（整框）。同頁有一個就不套 Bn：遊戲、影視標題常是人名形狀（「Alan Wake」「Arthur Morgan」）。
 * 導覽列的字（Library、Store、Community、商店、遊戲庫）不算：Steam 這類 App 每頁都有，個人檔案、聊天頁上的真名照遮。
 */
export const BN_ACTION_CUE_RE = /^(?:install|install now|add to cart|add to wishlist|watch now|加入購物車|加入願望清單|安裝|立即觀看|開始遊戲)$/i;
/** 單獨的「Play」也出現在語音信箱、語音訊息（來電者真名是 IN），所以只有同頁也有商店、遊戲庫導覽字時才算動作按鈕。 */
export const BN_PLAY_RE = /^(?:play|play now)$/i;
export const BN_STORE_NAV_RE = /^(?:store|library|商店|遊戲庫)$/i;
/** v1 Bn：結尾是地名、機構詞的不是人名（「Grace Hopper Building」「Owen Kim Clinic」「Riverside Park」）。 */
const LATIN_ORG_WORDS = new Set(('building clinic hospital center centre park street st road rd avenue ave hall school university college bank hotel restaurant cafe store shop ' +
  'mall station airport inc ltd llc co corp group foundation institute museum library church plaza tower square bridge river lake mountain island beach garden gardens ' +
  'market theater theatre studio studios lab labs team club academy company partners associates law firm dental pharmacy medical care home homes court apartments ' +
  'apartment residence suites arena stadium field fields valley heights hill hills bay port harbor harbour city county state states district village town campus terrace ' +
  'lane drive way place air airlines airways wars electric health healthcare solo audit energy motors insurance capital games entertainment records media ' +
  'digital systems solutions services logistics express grill whiskey wine vista boutique lingerie').split(' '));
/** v1 Bn：整框英文全名。既有 latinFullName，或形狀相同（2–3 個首字大寫的字、沒有介面詞）而且名在 EN_GIVEN_V1 或姓在 EN_SURNAMES_V1（任一個就算）；任何一個字是機構詞就不算。 */
export function latinFullNameV1(raw: string): boolean {
  const t = raw.normalize('NFKC').trim();
  const toks = t.split(/\s+/).filter(Boolean);
  if (toks.length < 2 || toks.length > 3 || !toks.every((k) => /^[A-Z][a-zà-öø-ÿ'’-]+$/.test(k))) return false;
  const low = toks.map((k) => k.toLowerCase());
  if (low.some((k) => LATIN_ORG_WORDS.has(k))) return false;
  if (latinFullName(t)) return true;
  if (low.some((k) => LATIN_UI_WORDS.has(k))) return false;
  return EN_GIVEN_V1.has(low[0] as string) || EN_SURNAMES_V1.has(low[low.length - 1] as string);
}

/** v1 Cx：問候語後面接的不是人名的字。 */
const CX_CJK_STOP = new Set(['回來', '光臨', '使用', '加入', '大家', '各位', '朋友', '新朋友', '會員', '用戶', '使用者', '同學', '夥伴', '您', '你', '妳', '老師', '主管', '先生', '小姐',
  '早安', '午安', '晚安', '您好', '你好', '歡迎', '貴賓', '訪客', '團隊', '回家', '登入', '今天', '一下', '朋友們', '大家好']);
const CX_EN_STOP = new Set(['back', 'there', 'all', 'everyone', 'everybody', 'team', 'folks', 'guys', 'friend', 'friends', 'world', 'again', 'aboard', 'home', 'to', 'guest',
  'user', 'admin', 'member', 'members', 'customer', 'dear', 'sir', 'madam', 'visitor', 'new', 'you', 'and', 'from', 'the', 'our', 'your', 'me', 'us', 'anonymous', 'unknown']);
const CX_GREET_RE = /^(?:hi|hello|hey|嗨|哈囉|welcome back|welcome|歡迎回來|歡迎|早安|午安|晚安|你好|您好)\s*[,，!！]?\s*/i;
const CX_SIGNED_RE = /^(?:[5S]igned in as|logged in as|登入身分[:：]?|目前登入(?:帳號)?[:：]?)\s*/i;
/** v1 Cx：一個名字（1–3 個中文字，或 1–3 個首字大寫的英文字），不是介面詞或稱呼。 */
function cxName(rest: string): boolean {
  if (/^[\u4e00-\u9fff]{1,3}$/.test(rest)) return !CX_CJK_STOP.has(rest) && !CJK_STOP.has(rest);
  return /^[A-Z][a-z]+(?:[ -][A-Z][a-z]+){0,2}$/.test(rest) && !rest.toLowerCase().split(/[ -]/).some((w) => LATIN_UI_WORDS.has(w) || CX_EN_STOP.has(w));
}
/**
 * v1 Cx（PM 12-18，z2／z12 缺口 C、E2、F）：單框內容就能確定的個資，回傳 category 和 reason（都是既有的碼）。classify 在 explain 最後才套（只把 keep 改成 mask）。
 * C：整框是「問候語＋名字」（「Hi, Jonah」「嗨，詩佳」「歡迎回來，品妤」；「歡迎回來」「Hi team」不算），或「Signed in as X」「目前登入：X」。
 * E2：同框的卡片效期（「有效期限09 / 29」「Expiry01 / 29」；不含 valid until）、黏住的「CVV/CVC808」、遮過的金鑰（「key_••••••WB08」）、
 *     改密碼的句子（「Wi-Fi 密碼改成 Garage3588!」「password is now Velta0407!」，值要有數字或符號）。
 * F：句中的個人編號（「your ID is m199971」「我的編號是 id840727」「您的會籍 Z-91299749 已完成續約」「your membership X-90729762 was renewed」）、
 *    「EmpIDE361708」「車機 ID TU-894849」、VIN 標籤後的 17 碼（不驗檢查碼）。
 */
export function v1ContentAdd(raw: string, noBn = false): { category: 'personal_info' | 'account' | 'card' | 'password_field'; reason: string } | undefined {
  const t = raw.normalize('NFKC').trim();
  const g = CX_GREET_RE.exec(t);
  if (g && g[0].length < t.length && cxName(t.slice(g[0].length).replace(/[\s!！,，.。~～\p{Extended_Pictographic}]+$/u, ''))) return { category: 'personal_info', reason: 'NAME_EMBEDDED' };
  const s = CX_SIGNED_RE.exec(t);
  if (s && s[0].length < t.length) {
    const rest = t.slice(s[0].length).trim();
    if (/[@\d._]/.test(rest) && /^\S{3,}$/.test(rest)) return { category: 'account', reason: 'ACCOUNT_PATTERN' };
    if (cxName(rest)) return { category: 'personal_info', reason: 'NAME_EMBEDDED' };
  }
  if (/(?:有效期限|有效月年|到期日|exp(?:iry|iration)?(?:\s*date)?|valid\s*thru|valid\s*through)\s*[:：]?\s*(?:0[1-9]|1[0-2])\s*\/\s*\d{2}(?:\d{2})?(?![\d/])/i.test(t)) return { category: 'card', reason: 'LABEL_ADJ_CARD' };
  if (/(?:cvv2?|cvc2?)\s*\/\s*cv[cv]2?\s*[:：]?\s*\d{3,4}(?!\d)/i.test(t)) return { category: 'password_field', reason: 'PASSWORD_LABEL_ADJ' };
  if (/(?:^|[\s:：])(?:key|sk|pk|rk|tok|token|api|secret|ak)_[•*●·]{3,}[A-Za-z0-9]{2,8}(?![A-Za-z0-9])/i.test(t)) return { category: 'password_field', reason: 'FREE_TEXT_SECRET' };
  const pw = /(?:password|passcode|pass\s?word|密碼)\s*(?:is now|changed to|set to|改成|改為|換成|更新為)\s*[:：]?\s*(\S{4,})/i.exec(t);
  if (pw && /[\d!@#$%^&*]/.test(pw[1] as string)) return { category: 'password_field', reason: 'FREE_TEXT_SECRET' };
  const f = /(?:your ID is|我的編號是|您的會籍|你的會籍|會籍|your membership|membership(?:\s*(?:no\.?|number|ID))?|member\s*ID)\s*[:：#]?\s*([A-Za-z]{0,4}-?[0-9A-Za-z]*\d[0-9A-Za-z-]{2,})/i.exec(t);
  if (f && (f[1] as string).length >= 5 && ((f[1] as string).match(/\d/g) ?? []).length >= 3) return { category: 'account', reason: 'ACCOUNT_PERSON_ISSUED' };
  if (/^EmpID[A-Z]?\d{4,}$/i.test(t) || /車機\s*ID\s*[A-Z]{1,3}-?\d{4,}/.test(t)) return { category: 'account', reason: 'ACCOUNT_PERSON_ISSUED' };
  if (NO_LABEL_RULES.Lfn && !noBn && latinFullNameV1(t)) return { category: 'personal_info', reason: 'NAME_PATTERN' };
  const vin = /(?:\bVIN|車身號碼|車架號碼|車身號|車架號)\s*[:：]?\s*([A-HJ-NPR-Z0-9]{17})(?![A-Za-z0-9])/.exec(t);
  if (vin && ((vin[1] as string).match(/\d/g) ?? []).length >= 2 && ((vin[1] as string).match(/[A-Z]/g) ?? []).length >= 2) return { category: 'account', reason: 'ACCOUNT_SHAPE' };
  return undefined;
}

/** v1 A 項：整框是不是 V1_FORM_FIELD_LABELS 的一個標籤（緊湊後去掉 & 和開頭的「選擇／您的／your／select」、結尾的「選填／optional」，要完全相等）。
 *  classify 的 faLabel 用它。field-label.ts 的 isFieldLabel 這一批不改：它不在 explain 路徑上，網頁欄位區要不要跟進由前端／核心決定。 */
export function v1FormLabel(text: string, terms: readonly string[]): boolean {
  const set = v1FormSet ??= new Set(terms);
  for (const s of [text, text.replace(/(?<=[A-Za-z])[0](?=[A-Za-z])/g, 'o').replace(/(?<=[A-Za-z])[1|](?=[A-Za-z])|(?<=[A-Za-z]{2})[1|]\b/g, 'l')]) {
    const c = foldTermChars(compact(s).replace(/&/g, ''));
    const d = c.replace(/^(?:請選擇|選擇|您的|你的|預計|希望|your|select|choose|preferred)/, '').replace(/(?:選填|非必填|必填|optional|required)$/, '');
    if (set.has(c) || set.has(d)) return true;
  }
  return false;
}
let v1FormSet: Set<string> | undefined;

/** ADR-014：獨立的使用者名稱（mei_lin21、admin.jason65、@amy_017、wei.447）：英文字開頭、含 . 或 _、以數字結尾，不像網域或檔名。
 *  v8e hotfix Nh 用同一個判斷找通知標頭裡的帳號 token。 */
export function standaloneUsername(t: string): boolean {
  return /^@?[a-z][a-z0-9]*[._][a-z0-9._]*\d{1,4}$/i.test(t.trim()) && !/\.(com|net|org|tw|io|pdf|png|jpg|docx?|xlsx?|csv|txt|zip)\b/i.test(t);
}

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
 * v1 Mz：護照、居留證背面的機器可讀區（MRZ）一行。OCR 常把填充的「<」讀成「く」「‹」「«」或「K」，也會插空白。
 * 都要只含大寫英數和「<」，英文字母 ≥ 4 個。
 * (a) ≥ 10 字，有 ≥ 3 個連續的「<」填充，而且數字 ≥ 5 個（證號行、TD1 第一二行），或字母之間夾著「<」（姓名行「P<TWNCHEN<<MEI<LING<<<…」、
 *     TD1 第三行）。「HOME<<SETTINGS<<PROFILE」「COUT<<NAME<<ENDL」沒有填充，「LOADING<<<」「SALE<<<<」字母之間沒有「<」，都不算。
 * (b) ≥ 20 字，結尾連續 ≥ 5 個 K 或「<」，前面那段要有數字，或在字母之間有「KK」「<<」分隔（姓、名）：
 *     「PKTWNCHENKKMEIKLINGKKKK…」、「IKTWNA123456789KKKK…」。鍵盤測試的「QWERTYKKKK…」沒有分隔也沒有數字，不算。
 * (c) 證號行的「<」被讀成 K：≥ 28 字，中間有連續 ≥ 5 個 K，數字 ≥ 10 個。
 */
export function mrzLine(raw: string): boolean {
  const s = raw.normalize('NFKC').replace(/\s/g, '').replace(/[く‹«]/g, '<');
  if (!/^[A-Z0-9<]+$/.test(s) || (s.match(/[A-Z]/g) ?? []).length < 4) return false;
  if (s.length >= 10 && s.includes('<<<') && ((s.match(/\d/g) ?? []).length >= 5 || /[A-Z]<+[A-Z]/.test(s))) return true;
  if (s.length >= 20 && /[K<]{5,}$/.test(s)) {
    const head = s.replace(/[K<]{5,}$/, '');
    if (/\d/.test(head) || /[A-Z](?:KK|<<)[A-Z]/.test(head)) return true;
  }
  return s.length >= 28 && /K{5,}/.test(s) && (s.match(/\d/g) ?? []).length >= 10;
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
  // 第八輪 Xg：「Ext:#675」（冒號後再接 #）、「Ext.2231Front desk」（OCR 把後面大寫開頭的英文字黏上來）
  if (NO_LABEL_RULES.Xg && EXT_INLINE_R8.test(fixed)) return { kind: 'phone', reason: 'PHONE_EXTENSION' };
  if (NO_LABEL_RULES.Ec && EXT_CONN_RE.test(fixed)) return { kind: 'phone', reason: 'PHONE_EXTENSION' };
  // 第八輪 Vn（指引 v3.5 第 1 條）：VIN、車身／車架號碼、引擎號碼＋值（同框、冒號黏字、OCR 吃掉空白的 VIN1HGCM82633A004352）
  if (NO_LABEL_RULES.Vn && vinInline(t)) return { kind: 'account', reason: 'ACCOUNT_SHAPE' };
  // 第八輪 Vs 不在這裡：它在 classify 的最後一步，只把 keep 改成 mask（PM 2026-12-16：結構上只加遮，不改變任何推導）
  // 第八輪 Mb：「會員／Member」後面接會員編號形狀（會員 SB-318-2056 取消 19:30、會員LF2304718、Host member BB204871Guest pass）
  if (NO_LABEL_RULES.Mb && memberInline(t)) return { kind: 'account', reason: 'ACCOUNT_SHAPE' };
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
  // v1 修正 2（12-18 z12 多遮分析，PM 裁定、核心審）：「<」後面只是比較式的數字（「Speeding <20」「溫度 <30」「Price <100.00」「<3.5kg」「<1.5m」）
  // 不算 email：≤ 4 位整數、可帶 ≤ 2 位小數和 ≤ 2 個字母的單位，而且沒有截斷記號。其他照舊遮：英文字開頭的本地部分、
  // 數字開頭的網域（「wei.447<163.com」「j.chen<21cn.com」）、長數字（QQ 信箱「<12345678」）、截斷的「<20…」，以及框裡有 @ 或 MRZ 的「<<」
  { const w = fixed.trim(); const m = /<([a-z0-9._%+-]{2,})(?:@[^>\s]*)?(?:…|\.\.\.|$)/i.exec(w);
    if (m && !(/^\d{1,4}(?:\.\d{1,2})?[a-z]{0,2}$/i.test(m[1]!) && !/(?:…|\.\.\.)$/.test(w) && !/@|<</.test(fixed))) return { kind: 'email', reason: 'EMAIL_PATTERN' }; }
  // v1 Mz（PM 12-18：護照屬於 v1 的格式 PII）：機器可讀區（MRZ）的姓名行、證號行（TD1／TD2／TD3），只加遮。
  if (NO_LABEL_RULES.Mz && mrzLine(t)) return { kind: 'id', reason: 'ID_FOREIGN_FORMAT' };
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
  // 第八輪 Cd：同上，編號帶連字號（UPDATE customer CU-9701273 field=phone、客戶 CU-2565087）
  if (NO_LABEL_RULES.Cd && /(?:\b(?:customer|member|patient|student|employee|client)\b|客戶|會員|病人)\s+[A-Z]{1,3}-\d{5,9}\b/i.test(t)) return { kind: 'account', reason: 'ACCOUNT_SHAPE' };
  // 第八輪 Lf：車隊卡、加油卡＋完整末四碼（第五輪 L 的卡別清單沒有這兩種）
  if (NO_LABEL_RULES.Lf && FLEET_CARD_LAST4_RE.test(fixed)) return { kind: 'card', reason: 'CARD_LAST4' };
  // 第八輪 Pn：人名後面括號裡的員編或會員編號（陳涵詩 (ST14-756)、Ryan Lin (EMP-0826)、林淑怡 (ST81…）
  if (NO_LABEL_RULES.Pn) {
    const pn = /^(.{2,24}?)\s*[(（]\s*([A-Z]{1,4}\d{0,2}-?\d{2,8})\s*(?:[)）]|…|\.{3}|$)$/.exec(t.trim());
    if (pn && ((pn[2] as string).match(/\d/g) ?? []).length >= 2 && looksLikeName((pn[1] as string).trim())) return { kind: 'account', reason: 'ACCOUNT_SHAPE' };
  }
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
  // 第八輪 Qi：s,liu88、s.liu88（姓的部分不是常見詞或程式碼片段）
  if (NO_LABEL_RULES.Qi && QI_RE.test(v)) {
    const last = v.slice(2).replace(/\d+$/, '');
    return !(USER_PUNCT_COMMON.test(last) || USER_STOP_WORDS.test(last) || USER_CODE_PARTS.test(last));
  }
  if (/^[a-z]{2,12}\d{2,5}$/.test(v)) return loose;
  // 第八輪 Ul：明確的登入／操作者線索後面，1–3 個大寫字母接 4–8 碼的員工代號（user=E86678、user=SA7888、user=EMP233689）
  if (NO_LABEL_RULES.Ul && /^[A-Z]{1,3}\d{4,8}$/.test(v)) return loose;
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
/** 第八輪 Ug：前面緊接大寫字母的 user=／uid=／login=（不用 /i：大寫開頭的 User= 前面是小寫字母時，例如 SuperUser=，不算）。 */
const LOG_USER_CUE_GLUED = /(?<=[A-Z])(?:user(?:name)?|uid|login)\s*=\s*["'「]?([A-Za-z][A-Za-z0-9._\\-]{1,40})/g;
/** 第八輪 Qi：1 個小寫字母＋分隔（逗號、全形逗號、句號、點）＋3–10 個小寫字母＋1–4 碼數字。 */
const QI_RE = /^[a-z][,，。.][a-z]{3,10}\d{1,4}$/;
const LOG_USER_LEAD_RE =/^\s*(?:\[[^\]]{1,24}\]\s*)?([a-z][a-z0-9._]{1,20})\s*(?:登入|登出|修改|重設|新增|刪除|將|匯出|匯入|檢視|下載|核准|駁回|停用|啟用|建立|更新|上傳|指派|加入|移除|調閱|列印|撤銷|退回|已)/;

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
  // 第八輪 Qi：名字縮寫＋分隔＋姓＋數字（s,liu88、s.liu88；Q 的點被讀成逗號，但開頭只有 1 個字母）：整框只有它
  if (NO_LABEL_RULES.Qi && QI_RE.test(whole) && userToken(whole, false)) return true;
  for (const [re, loose] of LOG_USER_CUES) {
    re.lastIndex = 0;
    for (let m = re.exec(t); m; m = re.exec(t)) if (userToken(m[1] as string, loose)) return true;
  }
  // 第八輪 Ug：user=、uid=、login= 黏在大寫字串後面（OCR 吃掉空白的「HSuser=tsai.jh」；原本的線索要求 \buser）
  if (NO_LABEL_RULES.Ug) {
    LOG_USER_CUE_GLUED.lastIndex = 0;
    for (let m = LOG_USER_CUE_GLUED.exec(t); m; m = LOG_USER_CUE_GLUED.exec(t)) if (userToken(m[1] as string, true)) return true;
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
/**
 * 第八輪 Xg：同上，另外接受冒號後再接 #（Ext:#675），以及值後面黏著「大寫開頭、接小寫」的英文字（Ext.2231Front desk）。
 * 不用 /i：值後面的字要分大小寫（2231Front 算，2231F、2231x、x30 不算）；標籤部分自己列出大小寫。
 */
/** v8.1 Ec：分機＋連接詞（請撥、請轉、請打、撥、轉、是、為）＋號碼。號碼的條件和 EXT_INLINE_R8 相同。 */
const EXT_CONN_RE = /分機\s*(?:請撥|請轉|請打|撥打|撥|轉|是|為)\s*[:：]?\s*#?\s*(?=(?:[OolISBZ]*\d){2})[\dOolISBZ]{2,6}(?![\dA-Za-z]|[/.-]\d)/;
const EXT_INLINE_R8 = /(?:分機|(?<![A-Za-z])(?:[Ee]xt|EXT|[Ee]xtension|EXTENSION)(?![A-Za-z])\.?)\s*(?:[Nn]o\.?|NO\.?|號碼)?\s*[:：]?\s*#?\s*(?=(?:[OolISBZ]*\d){2})[\dOolISBZ]{2,6}(?![\da-z]|[A-Z](?![a-z])|[/.-]\d)/;

/**
 * 第八輪 Vn：VIN／車身號碼／車架號碼／引擎號碼的線索詞，後面接值（可有 No.、#、冒號、開頭的刪節號；可以黏字）。
 * 英文的 VIN 只認大寫（Vin 可能是人名），後面不能接小寫字（Vinyl）。值的後面可以黏中文或「大寫開頭、接小寫」的英文字。
 */
const VIN_CUE_RE = /(?:(?<![A-Za-z])(?:VIN|V\.I\.N\.?)(?![a-z])|車輛識別號?碼|車身號碼?|車架號碼?|車身碼|引擎號碼?|底盤號碼?|(?<![A-Za-z])(?:[Ee]ngine|ENGINE|[Cc]hassis|CHASSIS|[Ff]rame|FRAME)\s?(?:[Nn]o\.?|NO\.?|#|[Nn]umber|NUMBER))\s*(?:[Nn]o\.?|NO\.?|#)?\s*[:：#]?\s*(?:…|\.{2,3}|⋯)?\s*([A-Z0-9][A-Z0-9-]{4,19})(?![a-z0-9]|[A-Z](?![a-z]))/g;
/** VIN（或引擎號碼）的值：去掉連字號後 6–20 個英數字、至少 4 個數字（完整 17 碼，或水平捲動後只剩的後段 KF317562）。 */
export function vinRunValue(run: string): boolean {
  const c = run.replace(/-/g, '');
  if (c.length < 6 || c.length > 20 || (c.match(/\d/g) ?? []).length < 4) return false;
  // 沒有英文字母的值（後段只剩數字：793512047）：不能有連字號（日期 2026-11-13、電話 0912-345-678 不算），至少 8 碼
  if (!/[A-Z]/.test(c)) return !/-/.test(run) && c.length >= 8;
  return true;
}
/** v8 Vs：整框就是一個 VIN（不靠標籤）。O／Q→0、I／L→1、S→5 只在第 13–17 碼換（序號段）。 */
export function vinStandalone(raw: string): boolean {
  let t = raw.normalize('NFKC').trim().replace(/^[#:：\s]+|[.,;:：\s]+$/g, '');
  // v8 修正（核心 2026-12-16）：rec 在值中間多切出單一空白（最多 2 處，「1HGCM 82633A 004352」），接回來剛好 17 碼才判斷
  if (/^[A-Za-z0-9]+(?: [A-Za-z0-9]+){1,2}$/.test(t) && t.replace(/ /g, '').length === 17) t = t.replace(/ /g, '');
  // v8 修正（核心 2026-12-16）：第 1 碼的 1 被 OCR 讀成 I 或小寫 l（「IHGCM82633A004352」）
  if (/^[Il]/.test(t)) t = `1${t.slice(1)}`;
  if (!/^[A-Za-z0-9]{17}$/.test(t) || (t.match(/[a-z]/g) ?? []).length > 3 || (t.match(/[A-Z]/g) ?? []).length < 2) return false;
  const u = t.toUpperCase();
  const tail = u.slice(12).replace(/[OQ]/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5');
  if (!/^\d{5}$/.test(tail)) return false;
  const head = u.slice(0, 11);
  if ((head.match(/[A-Z]/g) ?? []).length < 2 || !/[A-Z]/.test(u.slice(3, 11)) || /^[0OIQ]/.test(u)) return false;
  if (/(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:[0-2]\d|3[01])/.test(u)) return false; // 交易、訂單編號（TXN20261216000123）
  return (u.match(/\d/g) ?? []).length >= 5;
}
/** v8 Vh：VIN 情境裡值的候選：去掉開頭的 No.／#／冒號／刪節號，依序接上被單一空白切開的英數段（最多 4 段、20 字）。 */
function vinCandidates(rest: string): string[] {
  const s = rest.normalize('NFKC').replace(/^\s*(?:no\.?|#)?\s*[:：#]?\s*(?:…|\.{2,3}|⋯)?\s*/i, '');
  const out: string[] = [];
  let acc = '';
  const toks = s.split(/ (?=\S)/);
  for (let k = 0; k < Math.min(4, toks.length); k++) {
    const tk = toks[k] as string;
    const m = /^[A-Za-z0-9][A-Za-z0-9-]*/.exec(tk);
    if (!m) break;
    acc += m[0];
    if (acc.length > 20) break;
    if (k === 0 || acc.length >= 10) out.push(acc);
    if (m[0].length !== tk.length) break;
  }
  return out;
}
/** v8 Vh：VIN 情境（欄頭、標籤旁、線索詞後）的值：轉大寫、接回空白後照 vinRunValue；截斷的前段（4–16 個英數字＋刪節號、含數字）也算。 */
export function vinRunLoose(rest: string): boolean {
  if (vinCandidates(rest).some((c) => (c.match(/[a-z]/g) ?? []).length <= 3 && vinRunValue(c.toUpperCase()))) return true;
  return /^\s*(?:no\.?|#)?\s*[:：#]?\s*[A-Za-z0-9]{4,16}(?:…|\.{2,3}|⋯)/i.test(rest.normalize('NFKC')) && /\d/.test(rest) && /[A-Za-z]/.test(rest.replace(/^\s*no\.?/i, ''));
}
const VIN_CUE_LOOSE_RE = /(?:(?<![A-Za-z])(?:VIN|V[Il1|]N|V\.I\.N\.?)(?![a-z])|車輛識別號?碼|車身號碼?|車架號碼?|車身碼|引擎號碼?|底盤號碼?|(?<![A-Za-z])(?:[Ee]ngine|ENGINE|[Cc]hassis|CHASSIS|[Ff]rame|FRAME)\s?(?:[Nn]o\.?|NO\.?|#|[Nn]umber|NUMBER))/g;
export function vinInline(t: string): boolean {
  if (vinInlineStrict(t)) return true;
  if (!NO_LABEL_RULES.Vh) return false;
  VIN_CUE_LOOSE_RE.lastIndex = 0;
  for (let m = VIN_CUE_LOOSE_RE.exec(t); m; m = VIN_CUE_LOOSE_RE.exec(t)) if (vinRunLoose(t.slice(m.index + m[0].length))) return true;
  return false;
}
function vinInlineStrict(t: string): boolean {
  VIN_CUE_RE.lastIndex = 0;
  for (let m = VIN_CUE_RE.exec(t); m; m = VIN_CUE_RE.exec(t)) if (vinRunValue(m[1] as string)) return true;
  return false;
}

/**
 * 第八輪 Mb：「會員／Member／Host member」後面接會員編號形狀：1–3 個大寫字母（可接 2 碼）＋以連字號分段的數字
 * （SB-318-2056、S8-318-2056、DR07-51842、PF-482913、LF2304718、BB204871），或 7–12 碼純數字；數字合計至少 5 個。
 * 「會員 3 人」「會員價 1,200」「Membership」「Member since 2019」都不符合。值後面可以黏中文或大寫開頭的英文字（BB204871Guest）。
 */
const MEMBER_CUE_RE = /(?:(?<![A-Za-z])(?:(?:[Hh]ost|HOST|[Mm]ain|MAIN)\s?)?(?:[Mm]ember|MEMBER)(?![a-z])|會員)\s*[:：=#]?\s*([A-Z]{1,3}\d{0,2}(?:-?\d{2,}){1,3}|\d{7,12})(?![\d-]|[a-z]|[A-Z](?![a-z]))/g;
/** 會員編號的值（同上的形狀，整段）：給 classify.ts 的「會員」標籤、欄頭用。 */
export function memberIdValue(raw: string): boolean {
  const t = raw.normalize('NFKC').trim().replace(/^[#:：]\s*/, '');
  const m = /^([A-Z]{1,3}\d{0,2}(?:-?\d{2,}){1,3}|\d{7,12})(?![\d-]|[a-z]|[A-Z](?![a-z]))/.exec(t);
  return !!m && ((m[1] as string).match(/\d/g) ?? []).length >= 5;
}
// ---------------- 第八輪 Ur：網址裡的敏感片段（PM 2026-12-16） ----------------
/** 網址的開頭：scheme、www.，或「網域＋/?#:」。 */
const URL_START_RE = /(?:https?:\/\/|www\.)|(?<![A-Za-z0-9@._%+-])[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|net|org|tw|io|app|dev|co|gov|edu|me|info|biz|jp|cn|hk|uk|us)(?=[/?#:])/i;
/** 查詢參數名稱（小寫、去掉 - _ .）→ 欄位。一般的 id、q、page、ref、utm_* 不在這裡（只看值的形狀）。 */
const URL_PARAM_FIELD: ReadonlyMap<string, PiiField> = new Map(
  ([
    ['email', ['email', 'mail', 'emailaddress', 'useremail']],
    ['phone', ['phone', 'mobile', 'tel', 'cell', 'cellphone', 'msisdn', 'phonenumber']],
    ['account', ['user', 'userid', 'uid', 'username', 'login', 'loginid', 'account', 'acct', 'accountid', 'accountno', 'member', 'memberid', 'mid', 'memberno', 'customer', 'customerid', 'custid', 'clientid', 'userno']],
    ['name', ['name', 'fullname', 'firstname', 'lastname', 'realname', 'nickname']],
    ['id', ['idno', 'nationalid', 'nid', 'ssn', 'passport', 'passportno', 'idnumber']],
    ['card', ['card', 'cardno', 'cardnumber', 'pan', 'ccnum']],
    ['password', ['token', 'accesstoken', 'idtoken', 'refreshtoken', 'auth', 'authtoken', 'authorization', 'code', 'otp', 'session', 'sessionid', 'sid', 'jsessionid', 'phpsessid',
      'apikey', 'secret', 'password', 'pwd', 'pass', 'passwd', 'sig', 'signature', 'key', 'resettoken']],
    ['address', ['address', 'addr']],
  ] as const).flatMap(([f, ns]) => ns.map((n) => [n, f as PiiField] as const)),
);
/** 路徑裡「指向一個人」的段落；下一段是編號或帳號時算敏感（/user/12345678、/u/wang_yt）。 */
const URL_PERSON_SEGMENTS = new Set(['user', 'users', 'u', 'member', 'members', 'account', 'accounts', 'customer', 'customers', 'profile', 'profiles', 'people', 'person', 'client', 'clients', 'uid',
  'staff', 'employee', 'employees', 'emp', 'student', 'students', 'patient', 'patients']);
const URL_FIELD_RANK: Record<PiiField, number> = { card: 9, id: 8, password: 7, email: 6, phone: 5, account: 4, name: 3, address: 2, birthday: 1, pii_other: 0, health_finding: 0, health_narrative: 0, body_measure: 0 };
/** whole：span 以外的文字還有個資樣式、人名或密碼 → 不能只遮片段，要遮整框。 */
export type UrlHit = { field: PiiField; reason?: PatternHit['reason'] | undefined; start: number; end: number; whole?: boolean };
const urlDecode = (v: string): string => { try { return decodeURIComponent(v.replace(/\+/g, ' ')); } catch { return v; } };
/** 值本身的形狀：email、電話、證號、卡號（帳號樣式不算：商品、文章編號太常見）。 */
function urlValueShape(v: string): PatternHit | undefined {
  const p = detectPattern(urlDecode(v).replace(/(?:…|\.{3})$/, ''));
  return p && (p.kind === 'email' || p.kind === 'phone' || p.kind === 'id' || p.kind === 'card') ? p : undefined;
}
/** 網址的子字串（框裡任何位置）：scheme 或 www. 開頭，或「網域＋/?#:」開頭，到空白為止。 */
const URL_ANY_RE = /(?:https?:\/\/|www\.)\S+|(?<![A-Za-z0-9@._%+-])[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|net|org|tw|io|app|dev|co|gov|edu|me|info|biz|jp|cn|hk|uk|us)(?=[/?#:])\S*/gi;
/** 網址以外的文字裡的查詢片段（「重設連結 ?token=…」）。 */
const URL_QUERY_FRAG_RE = /[?&;]([A-Za-z_][\w.-]{0,30})=([^\s&;#]*)/g;
/** 網址以外的文字裡「指向一個人」的路徑（「個人頁面 /user/48213907」「個人頁面/user/48213907」）。 */
const URL_PERSON_PATH_RE = /(?<=^|[\s　-鿿＀-￯])\/?(user|users|u|member|members|account|accounts|customer|customers|profile|profiles|people|person|client|clients|uid|staff|employee|employees|emp|student|students|patient|patients)\/([^\s/?#&]+)/gi;
/** 一般的編號參數（id、no）：只有在路徑最後一段是「人」的時候才算帳號（/staff?id=B10901234）。 */
const URL_GENERIC_ID_PARAMS = new Set(['id', 'no', 'num', 'number']);
/** 查詢參數 name=value 的判斷（網址裡、網址外共用）。 */
function urlKv(name0: string, val: string, personPath: boolean, add: (f: PiiField, a: number, b: number, r?: PatternHit['reason']) => void, v0: number, v1: number): void {
  const name = name0.toLowerCase().replace(/[-_.]/g, '');
  if (val.replace(/(?:…|\.{3})$/, '').length < 2) return;
  const shape = urlValueShape(val);
  const named = URL_PARAM_FIELD.get(name) ?? (personPath && URL_GENERIC_ID_PARAMS.has(name) ? 'account' : undefined);
  if (shape) add(shape.kind as PiiField, v0, v1, shape.reason);
  else if (named) add(named, v0, v1);
  else if (!name.startsWith('utm') && val.length >= 20 && /^[A-Za-z0-9_\-.%~+=]+$/.test(val) && /[A-Za-z]/.test(val) && /\d/.test(val)) add('password', v0, v1);
}
/** v8 Uf：人名路徑段，6 個字以上的詞容許 1 個字元的差異（OCR 吃字：profil、acount、custmer）。 */
const URL_PERSON_LONG = [...URL_PERSON_SEGMENTS].filter((w) => w.length >= 6);
function editWithin1(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; let j = 0; let d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
}
function urlPersonSeg(seg: string): boolean {
  const s = seg.toLowerCase();
  if (URL_PERSON_SEGMENTS.has(s)) return true;
  return NO_LABEL_RULES.Uf && s.length >= 5 && /^[a-z]+$/.test(s) && URL_PERSON_LONG.some((w) => editWithin1(s, w));
}
/** 一條網址（u 在原文的 base 位置）裡的敏感片段：路徑與查詢字串。 */
function urlScan(u: string, base: number, add: (f: PiiField, a: number, b: number, r?: PatternHit['reason']) => void): void {
  const at = (f: PiiField, a: number, b: number, r?: PatternHit['reason']) => add(f, base + a, base + b, r);
  const q = u.indexOf('?'); const h = u.indexOf('#');
  const pathEnd = q >= 0 ? q : h >= 0 ? h : u.length;
  let off = 0; let prevPerson = false; let lastSeg = '';
  for (const seg of u.slice(0, pathEnd).split('/')) {
    const st = off; off += seg.length + 1;
    if (!seg) continue;
    // 路徑段落的形狀只認 email、證號、卡號（8 碼數字的商品、文章編號會被當成市話）；電話、編號要接在「人」的段落後面
    const shape = urlValueShape(seg);
    if (shape && shape.kind !== 'phone') at(shape.kind as PiiField, st, st + seg.length, shape.reason);
    else if (prevPerson && ((seg.match(/\d/g) ?? []).length >= 3 || userToken(urlDecode(seg), false) || /^[A-Z]{1,3}\d{0,2}(?:-?\d{2,}){1,3}$/.test(seg))) at('account', st, st + seg.length);
    prevPerson = urlPersonSeg(seg); lastSeg = seg;
  }
  const personPath = urlPersonSeg(lastSeg);
  const kvParts: [number, number][] = [];
  if (q >= 0) kvParts.push([q + 1, h > q ? h : u.length]);
  if (h >= 0 && u.slice(h + 1).includes('=')) kvParts.push([h + 1, u.length]);
  for (const [a0, a1] of kvParts) {
    let p0 = a0;
    for (const kv of u.slice(a0, a1).split(/[&;]/)) {
      const st = p0; p0 += kv.length + 1;
      const eq = kv.indexOf('=');
      if (eq <= 0) continue;
      urlKv(kv.slice(0, eq), kv.slice(eq + 1), personPath, at, st + eq + 1, st + kv.length);
    }
  }
}
/**
 * 第八輪 Ur：框裡的網址（任何位置）、網址以外的查詢片段（?token=…）和「人」的路徑（/user/48213907）裡的敏感片段，
 * 回傳涵蓋全部片段的範圍（一個框只能有一個 span；片段之間的字也會遮到，但網域和其他部分不遮）。沒有敏感片段 → undefined（交給其他規則）。
 * 敏感片段：敏感參數名稱的值（路徑最後一段是「人」時，id、no 也算）；值本身是 email、電話、證號、卡號；≥ 20 字元、英數混合的不透明值
 * （token、session；utm_* 除外）；路徑裡 /user/、/member/、/staff/… 的下一段（有 ≥ 3 個數字、帳號形狀或 email）。
 * 訂單、商品、文章編號不算（指引 v3.5 第 4 條）。
 */
export function urlSensitive(text: string): UrlHit | undefined {
  if (!/[/?&=]/.test(text)) return undefined;
  const hits: UrlHit[] = [];
  const add = (field: PiiField, start: number, end: number, reason?: PatternHit['reason']) => { if (end > start) hits.push({ field, reason, start, end }); };
  // 1. 網址子字串
  const covered: [number, number][] = [];
  URL_ANY_RE.lastIndex = 0;
  for (let m = URL_ANY_RE.exec(text); m; m = URL_ANY_RE.exec(text)) {
    const u = m[0].replace(/[)）」』,，。、]+$/, '');
    if (u.length < 8) continue;
    covered.push([m.index, m.index + u.length]);
    urlScan(u, m.index, add);
  }
  const outside = (a: number) => !covered.some(([x, y]) => a >= x && a < y);
  // 2. 網址以外的查詢片段
  URL_QUERY_FRAG_RE.lastIndex = 0;
  for (let m = URL_QUERY_FRAG_RE.exec(text); m; m = URL_QUERY_FRAG_RE.exec(text)) {
    if (!outside(m.index)) continue;
    const v0 = m.index + m[0].length - (m[2] as string).length;
    urlKv(m[1] as string, m[2] as string, false, add, v0, m.index + m[0].length);
  }
  // 3. 網址以外「人」的路徑
  URL_PERSON_PATH_RE.lastIndex = 0;
  for (let m = URL_PERSON_PATH_RE.exec(text); m; m = URL_PERSON_PATH_RE.exec(text)) {
    if (!outside(m.index)) continue;
    const seg = m[2] as string; const st = m.index + m[0].length - seg.length;
    if ((seg.match(/\d/g) ?? []).length >= 3 || userToken(urlDecode(seg), false) || urlValueShape(seg) || /^[A-Z]{1,3}\d{0,2}(?:-?\d{2,}){1,3}$/.test(seg)) add('account', st, st + seg.length);
  }
  if (hits.length === 0) return undefined;
  const top = hits.reduce((x, y) => (URL_FIELD_RANK[y.field] > URL_FIELD_RANK[x.field] ? y : x));
  const start = Math.min(...hits.map((x) => x.start)); const end = Math.max(...hits.map((x) => x.end));
  // 只遮片段的前提：片段以外的文字沒有別的個資（「amy@x.com GET /user/123」的 email 在網址外面）。有的話遮整框
  const rest0 = text.slice(0, start) + ' ' + text.slice(end);
  // Uo 開著時，片段以外的訂單、商品編號不算個資（指引 v3.5 第 4 條）
  const rest = NO_LABEL_RULES.Uo ? stripOneTimeIds(rest0).rest : rest0;
  const whole = detectPatternWide(rest) !== undefined || containsEmbeddedName(rest) || containsSecret(rest);
  return { field: top.field, reason: top.reason, start, end, ...(whole ? { whole: true } : {}) };
}

/** 第八輪 Uo：路徑裡的一次性物件（訂單、商品、文章、預約…）；下一段是它的編號。 */
const URL_ONE_TIME_SEGMENTS = new Set(['orders', 'order', 'products', 'product', 'p', 'items', 'item', 'sku', 'articles', 'article', 'posts', 'post', 'news', 'blog',
  'invoices', 'invoice', 'receipts', 'receipt', 'quotes', 'quote', 'bookings', 'booking', 'reservations', 'reservation', 'tickets', 'ticket', 'issues', 'issue', 'docs', 'doc', 'kb', 'help']);
/**
 * 第八輪 Uo：整框是網址（同 urlSensitive 的條件）、沒有 Ur 的敏感片段，路徑裡有一次性物件段落接著它的編號，
 * 而且把這些編號拿掉之後，整框不再命中任何個資樣式 → true（帳號樣式只來自訂單、商品這類編號）。
 */
export function urlOneTimeOnly(text: string): boolean {
  const m = URL_START_RE.exec(text);
  if (!m || m.index > 12) return false;
  const u = text.slice(m.index).replace(/\s+$/, '');
  if (/\s/.test(u) || urlSensitive(text)) return false;
  const r = stripOneTimeIds(text);
  return r.found && detectPatternWide(r.rest) === undefined;
}

/**
 * 把框裡網址的一次性物件編號（/orders/ORD-2026-558812 的 ORD-2026-558812）換成 x。只換「沒有樣式或只命中帳號樣式」的段落：
 * /orders/0912345678 這種段落是手機號碼的形狀，不換（電話、證號、卡號、email 照遮）。
 */
function stripOneTimeIds(text: string): { rest: string; found: boolean } {
  let found = false;
  const rest = text.replace(URL_ANY_RE, (u) => {
    const q = u.search(/[?#]/);
    let prev = '';
    const path = (q >= 0 ? u.slice(0, q) : u).split('/').map((seg) => {
      const one = URL_ONE_TIME_SEGMENTS.has(prev.toLowerCase()) && /\d/.test(seg);
      prev = seg;
      if (!one) return seg;
      const p = detectPatternWide(seg);
      if (p && p.kind !== 'account') return seg;
      found = true;
      return 'x';
    }).join('/');
    return path + (q >= 0 ? u.slice(q) : '');
  });
  URL_ANY_RE.lastIndex = 0;
  return { rest, found };
}

export function memberInline(t: string): boolean {
  MEMBER_CUE_RE.lastIndex = 0;
  for (let m = MEMBER_CUE_RE.exec(t); m; m = MEMBER_CUE_RE.exec(t)) if (((m[1] as string).match(/\d/g) ?? []).length >= 5) return true;
  return false;
}
const CARD_BRANDS = '(?:\\bvisa\\b|master\\s?card|\\bjcb\\b|\\bamex\\b|american\\s?express|union\\s?pay|銀聯|\\bdiscover\\b|\\bdiners\\b|信用卡|金融卡|簽帳卡|公司卡|\\bdebit\\s?card\\b|\\bcredit\\s?card\\b|\\bcorporate\\s?card\\b)';
/** 卡別＋完整末四碼；後面接年、元、點數的（「Visa 2026 年度回饋」「信用卡 1200 元」）不算。 */
const CARD_LAST4_INLINE_RE = new RegExp(`${CARD_BRANDS}\\s*(?:[•●*·xX]{1,8}\\s*|ending(?:\\s?in)?\\s*|末四碼\\s*|尾號\\s*)?[-:：]?\\s*\\d{4}(?![\\d,.])(?!\\s*(?:年|元|點|points?\\b|pts\\b|ntd|twd|usd))`, 'i');
/** 第八輪 Lf：車隊卡、加油卡＋完整末四碼（後面接年、元、點數的不算，同 CARD_LAST4_INLINE_RE）。 */
const FLEET_CARD_LAST4_RE = /(?:車隊卡|加油卡|油卡|\bfleet\s?card\b|\bfuel\s?card\b)\s*(?:[•●*·xX]{1,8}\s*|ending(?:\s?in)?\s*|末四碼\s*|尾號\s*)?[-:：]?\s*\d{4}(?![\d,.])(?!\s*(?:年|元|點|points?\b|pts\b|ntd|twd|usd))/i;
/** 第五輪 X、L 的「短值」：去掉前綴後只剩 2–6（分機）或 4（末四碼）個類數字字元，OCR 混淆字母（O、l、I、S、B、Z）可以有，但真正的數字要占多數。 */
export function shortDigitsValue(raw: string, kind: 'ext' | 'last4'): boolean {
  // OCR 在短號碼中間多切一個空白（「8 000」「#6 691」）：去掉一個內部空白再比
  const t = raw.normalize('NFKC').trim().replace(/^(#?\s?[\dOolIS|BZ]{1,4}) ([\dOolIS|BZ]{1,4})$/, '$1$2');
  const body = kind === 'ext'
    ? t.replace(/^(?:#|ext\.?|分機|x)\s*/i, '')
    : t.replace(new RegExp(`^${CARD_BRANDS}\\s*`, 'i'), '').replace(/^(?:[•●*·xX]{1,8}|ending(?:\s?in)?|last\s?(?:4|four)(?:\s?digits)?|(?:卡號)?(?:末四碼|末4碼|後四碼|後4碼|末四位|後四位|尾號|尾碼|尾數|結尾))\s*[:：]?\s*/i, '');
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
  Vn: boolean; Mb: boolean; Xg: boolean; Ug: boolean; Qi: boolean; Ka: boolean; Fp: boolean; Ul: boolean; Cd: boolean; Lf: boolean; Pn: boolean; Ur: boolean; Uo: boolean; Vs: boolean; Vh: boolean; Uf: boolean; Nf: boolean; Pd: boolean; Cs: boolean; Ns: boolean; Tl: boolean; Du: boolean; Zt: boolean; Lx: boolean;
  Ra: boolean; Rc: boolean; Rd: boolean; Hv: boolean; Rp: boolean; Rg: boolean; Rv: boolean; Lp: boolean; Sw: boolean; Rk: boolean; Rh: boolean; Ec: boolean; Nc: boolean; Nj: boolean; Nm: boolean; Na: boolean; Lw: boolean; Nw: boolean;
  Lg: boolean;
  Lv: boolean;
  Nh: boolean;
  Sig: boolean;
  SigCore: boolean;
  SigBare: boolean;
  Bc: boolean;
  Nsp: boolean;
  Csx: boolean;
  Dlx: boolean;
  Ax: boolean;
  Ln: boolean;
  Ic: boolean;
  Lnj: boolean;
  Rl: boolean;
  Rln: boolean;
  Ea: boolean;
  Ni: boolean;
  /** v8.2.2 候選：頂端 3% 帶的通知卡片（'icon'：要有緊貼的圖示；'any'：不要求）。false＝不收（v8.2.1）。 */
  Nit: false | 'icon' | 'any';
  Ncx: boolean;
  Ncx2: boolean;
  NiLate: boolean;
  Mz: boolean;
  Fa: boolean;
  Cx: boolean;
  Lfn: boolean;
  Cp: boolean;
  Ce: boolean;
  Dl: boolean;
  Nu: boolean;
  Ns2: boolean;
  Lb: boolean;
  Ls: boolean;
  Sf: boolean;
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
  // 第八輪（指引 v3.5，ADR-014 §15，§O）。每一條都可以單獨關掉，理由代碼沿用既有的（不新增代碼，模型的 reason vocab 不變）。
  // Vn 車輛識別碼、車身／車架號碼、引擎號碼 → account（v3.5 第 1 條）：同框、黏字（VIN1HGCM…）、標籤旁、欄頭（含水平捲動後的後段 …793512047）；
  // Mb 只寫「會員／Member」的標籤或句中線索＋會員編號形狀（會員 SB-318-2056、會員LF2304718、Host member BB204871Guest pass）；
  // Xg 同框分機的寬鬆版（Ext:#675、Ext.2231Front desk：冒號後的 #，以及後面黏著大寫開頭的英文字）；
  // Ug 日誌線索 user= 黏在大寫字串後面（HSuser=tsai.jh，原本要求 \buser）；Qi 名字縮寫＋分隔＋姓＋數字的帳號（s,liu88、s.liu88）；
  // Ka 第七輪標籤的欄頭（Account…）沿欄往上走時，已經被遮成同一類的格子（user=lin_amy）不中斷欄位；
  // Fp 標籤距離的字級改用 fontPx，不再用 max(fontPx, 框高 ÷ 1.2)（PM 2026-12-16：網頁的 det 框是字級的約 1.5 倍）
  Vn: true, Mb: true, Xg: true, Ug: true, Qi: true, Ka: true, Fp: true,
  // 第八輪，z11／z12 tune 集的缺口：Ul 日誌線索（user=、Created by…）後面接員工代號形狀（user=E86678、user=EMP233689）；
  // Cd 句中「customer／客戶…」後面接帶連字號的編號（UPDATE customer CU-9701273）；Lf 車隊卡、加油卡＋完整末四碼（車隊卡 6657）；
  // Pn 人名後面括號裡的員編（陳涵詩 (ST14-756)、林淑怡 (ST81…)）。
  // （試過、沒採用：Mn「會員編號形狀的格子＋同一列有人名」，tune 集新遮 260 個敏感框，但把 OT-2026-58394、KC-725-125168 這類申請單、派工單號
  //  誤遮 1,482 個；形狀分不出會員編號和單號，留給模型，見 §O）
  Ul: true, Cd: true, Lf: true, Pn: true,
  // Ur 網址列的敏感片段（PM 2026-12-16，設計師提醒）：只遮那一段（span），訂單編號這類一次性交易照指引 v3.5 第 4 條不遮（classify.ts 第 1b 步）
  Ur: true,
  // Uo 網址的路徑是一次性物件（/orders/ORD-2026-558812、/products/12345678），而且只有那一段命中帳號樣式：不遮（指引 v3.5 第 4 條；PM 2026-12-16，
  // 減少遮蔽的規則：只在像網址的框、框裡沒有 Ur 的敏感片段、拿掉物件編號之後沒有任何樣式時才生效；classify.ts 第 2 步）
  Uo: true,
  // v8 修正（QA 2026-12-16 mislabel 第 2 頁：真實 OCR 把三個字的「VIN」欄頭讀錯或讀成低信心，整欄 VIN 漏遮）：
  // Vs 整框就是 VIN 形狀的值（17 碼大寫英數字、後 5 碼是數字、前 11 碼至少 2 個英文字母、第 4–11 碼至少 1 個英文字母、
  //    第 1 碼不是 0／O／I／Q、沒有 yyyymmdd 日期）→ account，不依賴標籤
  Vs: true,
  // Vh VIN 情境的 OCR 容錯：值先轉大寫（o、l、s 讀成小寫）、去掉值中間 OCR 多切的單一空白、欄頭與線索詞 V[Il1|]N、
  //    截斷的前段（1HGCM…）在 VIN 欄或 VIN 標籤旁照遮
  Vh: true,
  // Uf 網址的人名路徑段（6 個字以上：profile、member、account…）容許 1 個字元的 OCR 差異（profil、acount）
  Uf: true,
  // v8e hotfix Lg（PM 12-16 22:4x，只加遮，整框）：開頭的人名標籤和人名黏在一起（OCR 吃掉空白的「姓名林美華」、「NameMaryLee」）
  Lg: true,
  // v8e hotfix Lv（QA 12-16 22:4x，只加遮，整框）：仍是 keep 的框把簡體標籤詞、OCR 異體字（别、号、码…）換成繁體，換字後才出現標籤或值形狀時單獨再判一次，會遮就整框遮
  Lv: true,
  // v8e hotfix Nh（PM 12-17，只加遮）：(1) 通知標頭裡的帳號 token（「wei.447 · now」）：原本判成 meta、最後仍是 keep 的標頭當內文遮；
  // (2) 帳號或人名和時間同框（「chen.0912 · 下午 3:12」「王小明 · 2小時前」）、最後仍是 keep 的框整框遮；
  // (3) 合併標頭「App 或網域＋時間片語」（「LINE · 下午 3:12」「Mail · 5 min ago」）另外當種子，卡片裡仍是 keep 的框遮成通知內文
  Nh: true,
  // v8e hotfix Cp（PM 12-17，只加遮，整框）：聊天預覽「人名：訊息」（「林志豪:報告我已經上傳到雲端了」「Kevin Wu: On my way」），
  // 冒號前面是人名形狀、最後仍是 keep 的框整框遮；冒號前面是標籤詞、常用詞的不算
  Cp: true,
  // v8.1 Ce（PM 12-17，usability 第 6 頁誤遮「帳單與方案」；核心第二次審查後改窄版）：句中人名的人名部分是常用詞（方案、方式、高度…），
  // 而且是「A與B」連接詞或「X已＋狀態變化」時不算
  Ce: true,
  // v8.1 Dl（PM 12-17）：網域形狀的 token 至少要有一個英文字母（「8542.31.00.00-1」這類稅則號不當網域，不再當通知種子）
  Dl: true,
  // v8e hotfix Nu（(4)，PM 12-17）：未知 App 的通知卡片（「範例通訊·剛剛」下面單獨一行的「志強」和訊息）。右側 30%、左緣 12%，W ≥ 1000
  // （上方中間、下方中間不在範圍）；疊放的標頭、清單、導覽詞、「名字＋狀態」清單、明細、紀錄都不算卡片（在 classify.ts）
  Nu: true,
  // v8e hotfix Ns2（PM 12-17）：結構上確定是人的清單或通知（聊天清單、動態標頭、通知卡片標頭）時，2–3 字姓氏開頭的人名形狀不套常用詞表
  //（「田野：報告寄給你了」「鍾情 · 剛剛」）；單獨一行的「方向：…」「楊柳 · 昨天」照舊不遮
  Ns2: true,
  // v8e hotfix Lb（PM 12-17）：框裡有人名標籤，人名黏在標籤後面又接著句子（「已轉帳給劉佩君，請確認是否收到」）時，照句中人名遮（在 classify.ts）
  Lb: true,
  // v8e hotfix Ls（PM 12-17）：繁體上下文裡，rec 把繁體姓氏讀成簡體（黃→黄、吳→吴）的框，判定前先把姓氏換回繁體（每頁只判一次，在 classify.ts）
  Ls: true,
  // v8e hotfix Sf（PM 12-17，keep 方向）：查常用詞表前先把簡體字換成繁體（「温度：規格值42」不當人名）
  Sf: true,
  // v8.1（PM 2026-12-16，usability 誤遮）：
  // Nf 4 個中文字、單姓的人名樣式（「古城謎案」這類遊戲名、短標題）只在人名情境才遮：標籤相鄰（姓名、聯絡人、收件人、負責人、By、From）、
  // 人名欄、招呼與署名（XX 您好、XX 敬上）、對話的發言者位置（PM 2026-12-16）。複姓（歐陽、范姜、張簡…）照舊
  Nf: true,
  // Pd 卡片附近的折扣徽章（-35%、7 折）是價格線索：商品卡上的 NT$ 448 是一般金額（附近有帳戶線索時照舊）
  Pd: true,
  // Cs 「商店」算整頁購物情境的線索（點數商店、你的商店、搜尋商店）
  Cs: true,
  // Ns 沒有內容的方框（只有標點、箭頭：下拉選單的「<」「v」）不能當通知的種子：設定頁右側的值（110%、靠右顯示）被當成通知內文
  Ns: true,
  // Tl 畫面左上角的 3 個圓點（macOS 視窗按鈕）不是密碼遮罩；其他位置、4 個以上照舊
  Tl: true,
  // Du 小數後面接時間、容量、距離、重量的單位（32.5 小時、1.5 GB、3.2 km）不是金額；有幣別（NT$、元）的照舊
  Du: true,
  // v8.1 Zt（PM 2026-12-16）：OCR 把標籤讀成簡體（性别、尚欠金额、今日已领取）或日文字形（暦、専）時，詞彙比對前把這些字換成繁體。
  // 只用在 hasTerm／findTerm 的中文詞比對（值、regex、其他 compact 用途都不變）；一字換一字，長度不變。字表是 tune 的 OCR 裡實際出現、
  // 而且繁體字出現在規則詞裡的 47 字（干、后這類本身也是繁體的字不換）。
  Zt: true,
  // v8.1 Lx（PM 2026-12-16）：tune OCR 詞表缺口的核准詞（lexicon.ts V81_*）：員工編號、今日剩餘轉帳額度、地址、人名、健康資料三種（指引 v3.6）
  Lx: true,
  // v8.1 R-a（PM 2026-12-16，flood 的電話讀壞）：手機號碼的分隔可以是 0–3 個空白、點、底線、連字號，也接受「(09xx)」
  Ra: true,
  // v8.1 R-c（PM 2026-12-16）：電話標籤加「聯絡方式、連絡方式、聯繫方式」（lexicon.ts V81_PHONE_LABELS；和 Lx 一樣只用來找自己的值）
  Rc: true,
  // v8.1 R-d（PM 2026-12-16，核心規格 R-d-inline-label-anywhere.md）：同框任何位置（第 2 個 token 起）的欄位標籤 → 遮它後面的值（classify 的 3g，只加遮）
  Rd: true,
  // v8.1（核心審查 12-16 第 1 點，Nf 的漏遮方向，只加遮）：
  // Nc 人名情境再加「名單」：同一欄（左緣對齊）或同一列（字級相同）還有一個清楚的人名（不是 4 字單姓樣式）→ 好友列表、群組成員、會議參與者、側邊聯絡人
  Nc: true,
  // Nj 日文人名：常見的 2 字日本姓＋2 字名（田中太郎、佐藤花子）當人名，不需要人名情境
  Nj: true,
  // Nm 冠夫姓：前兩字都是常見姓氏（陳林美玉）當人名，不需要人名情境
  Nm: true,
  // Na（第 3 點）：NFKC 後總長度相同、但字的位置錯開（ﬁ→fi 加上 e＋◌́→é）時不給 span，整框遮
  Na: true,
  // Lw（第 4 點）：Lx 的英文標籤詞（street、deliver to、renter、cashier、traveler）要整框就是標籤（可加冒號、星號），
  // 遊戲名、商品名裡的同一個字（Octopath Traveler II、Street Fighter 6）不算標籤（Steam 這類商店頁的誤遮）
  Lw: true,
  // v8.1 Ec（核心審查 12-16 補的句型）：「分機請撥 1234」「分機是 5678」「分機為 #321」：分機和號碼之間的連接詞（只加遮）
  Ec: true,
  // v8.1 Rp（R-d 等價性質 12-16，只加遮）：人的角色詞（收貨人、司機、召集人、Created by、Owner…）當 R-d 的人名標籤；值開頭要是人名形狀，span 只到人名
  Rp: true,
  // v8.1 Rg（R-d 的精確化，12-16 golden 誤遮，會減 R-d 自己加的遮）：值前的必填星號和說明括號跳過；值本身是另一個標籤（雙語標籤）、
  // 英文狀態詞開頭（Password changed）不算值；搜尋框、輸入提示整框不做 R-d
  Rg: true,
  // v8.1 Rv（R-d 等價性質 12-16，只加遮）：框尾一段單獨看就會被遮的值（人名形狀、一串遮罩點），前面是短的詞（通報人、Booked by、密碼鎖）→ 遮框尾
  Rv: true,
  // v8.1 Lp（PM 12-16 22:2x，只加遮；golden 和 tune 乾淨才進 v8.1）：通行碼、門禁密碼、門禁碼 → 密碼標籤
  Lp: true,
  // v8.1 Nw：姓氏字開頭的常用詞不當人名（CJK_STOP_V81）
  Nw: true,
  // v8.1 Rk（核心第二次審查、PM 12-16 22:4x，只加遮）：R-d 的值後面接第二個「標籤:」時，先試切在第二個標籤前的值（「#12 Name Iris Okafor Note: none」）
  Rk: true,
  // v8.1 Rh（PM 12-16 22:5x，只加遮）：框開頭的標籤也由 R-d 判（開頭規則沒遮的框）；地址的值不被值裡的地址詞（Street）切斷
  Rh: true,
  // v8.1 Sw（span 白名單，PM 12-16 22:3x 裁定 B，只會拿掉 span → 整框遮）：span 外面只能是標籤詞、角色詞、一般欄頭詞、連接詞、說明詞與標點
  Sw: true,
  // v8.1 候選 Hv（R-d0 第 2 版；PM 2026-12-16：會減遮，和 R-d 分開量、分開裁定；預設關）。第 1 版的 Hb、Hv 在 golden 放掉真個資，已撤掉。
  // 同框「標籤 值」：冒號是時刻（「行動電話 · 09:41」）不當標籤；值明顯不是個資（「手機 128GB 黑色」「電話費 350 元」「與地址距離：12 m」
  //「密碼強度：弱」「你的密碼已於 2026/12/04 變更」）不算標籤的值
  Hv: false,
  // ===== v8.1.1（PM 12-17；AI 科學家原型 6e23d5bd，核心審查改寫；全部只加遮：只把 keep 改成 mask，整框、不給 span）=====
  // v8.1 Ns（只有標點的框不能當通知種子）讓 v8e 靠 NOTIF_TEXT 碰巧遮到的 72 個敏感框沒有規則了；下面各項把它們補回來（gate：對 v8e 和 main 4299ae0
  // 敏感框遮→不遮 = 0，或逐框列出）。
  // Sig：email 簽名區塊的人名（NAME_SIGNATURE）和區塊裡沒被認出的電話行（SIGNATURE_PHONE）。SigCore＝只用核心接受條件（比較用，預設關）；
  //   SigBare：獨立分隔線下面只有嚴格人名（最多再一行職稱）。名稱避開 v8.1 以前的 span 旗標 Sg（已由 Sw 取代）。
  // Bc：麵包屑「集合名 > 人名」的人名（NAME_BREADCRUMB）；拉丁名要有名字訊號（latinFullName）。
  // Nsp：「(」「+」開頭、一字一框的電話鏈（PHONE_CHAR_CHAIN），鏈只收電話字元；不改 Ns 的通知種子。
  // Csx：Cs 的「商店」不算「超商店號」「便利商店」「商店代號」。Dlx：Dl 補償接受 OCR 把 $ 讀成 D／S。Ax：「Store credit」「Linked card」左鄰的金額。
  // Ln：行首 3 字人名＋只有人會發生的事（窄版，NAME_LINE_START）。Ic：角色或證件詞＋個人短編號（ROLE_ID_CODE）。
  Sig: true, SigCore: false, SigBare: true, Bc: true, Nsp: true, Csx: true, Dlx: true, Ax: true, Ln: true, Ic: true,
  // v8.1.2 Lnj：Ln 的黏字版（OCR 吞掉名字後面的空白；名字的第 2、3 字都要是常見名字用字，事件詞在前 4 字內），以及休假類事件詞（輪休、補休、特休、調休、公假，名字形狀同樣要嚴格）。只加遮，理由同 Ln。
  Lnj: true,
  // v8.2 Rl：「角色｜名字」「角色：名字」同一框（角色詞＋直線或冒號＋整個值是名字形狀），整框遮（NAME_ROLE_LABEL，只加遮）。
  Rl: true,
  // v8.2 Rl v2 的無分隔版（QA 12-17 第 11 頁真實 OCR：「櫃台｜鄭美玲」讀成「櫃台鄭美玲」）：所有中文角色詞後面直接接名字，名字只收 Rl 的嚴格中文形狀（3 字、複姓 4 字）。只加遮。
  Rln: true,
  // v8.2 Ea：email 標籤後面是「(us|me) @ support」這種句子時不當 email 值（policy.test R2 的 v8.1 已知誤遮）；@ 後面只認客服、說明這類一般詞，會減遮。
  Ea: true,
  // v8.2.1 Ni（PM 12-17 隱私問題）：通知標頭列最左邊有 App 圖示被 det 框起來（文字空白或只有符號）時，卡片的左緣被圖示拉走，內文對不齊，整張卡片不成立，
  // 內文不是人名就完全不遮。原本找不到卡片時，才去掉標頭最左邊的圖示框再找一次；原本成立的卡片一字不動，所以只加遮。
  Ni: true,
  // v8.2.2 候選 Nit（PM 12-17 (b')）：頂端帶的卡片，量測用變體
  Nit: 'any',
  // v8.2.2 Ncx（PM 12-18 範圍 1、2，只加遮，都在 Ni 後處理裡）：疊放續接的種子也從 Nh／Nu 卡片和後處理加遮的框裡找，標頭列緊貼的圖示當 skip；
  // 內文列因為 > 2 框而中斷時，遠在右邊、而且是另一張卡片標頭或圖示的框不算（並排的網頁 toast 和通知疊）。
  Ncx: true,
  // v8.2.2 Ncx2（QA 12-18 第 10 頁 topstack）：通知疊沒有圖示時，toast 內文那一列只有 2 框（內文＋那疊的標頭），Ncx 的例外（> 2 框）跑不到。
  // 2 框的列也套同樣的例外，但遠端標頭下面要緊接一行左緣對齊、不是標頭形狀的內文（真的是另一張卡片）；兩欄表格右欄是標頭形狀的不算。
  // 只在 Ni 後處理的第三輪，結果和 Ncx 一樣延後套用，所以第一、二輪逐框等於 v8.2.2（v822c）。
  Ncx2: true,
  // v8.2.3 NiLate（核心 12-17 審查、PM 12-18 範圍）：Ni 後處理第一輪（v8.2.1 起）的加遮也延到 explain 最後才套，和 Ncx 的第二、三輪一樣。
  // 原因：Dl 補償會讀鄰居的 category，第一輪在原位置遮成通知內文的純數字框不算進金額欄，同欄後面的框可能比 v8.2 少遮。延後以後，
  // 最後那段之前的 decided 和沒有 Ni 的 v8.2 逐框相同。關掉就是 v8.2.2（原位置套）。
  NiLate: true,
  // v1 Mz（PM 12-18）：MRZ 姓名行、證號行（detectPatternWide 的 mrzLine）。關掉就是 v8.2.3a。
  Mz: true,
  // v1 Fa（PM 12-18 A 項＝標籤擴充＋A2）：表單頁的一般欄位標籤（V1_FORM_FIELD_LABELS）、編輯型表單（A2），值延到 explain 最後才遮。關掉就是 Mz 版。
  Fa: true,
  // v1 Cx（PM 12-18 C／E2／F）：單框內容規則（問候語的人名、Signed in as、同框的卡片效期／CVV、遮過的金鑰、改密碼的句子、句中的會籍／編號、VIN），
  // explain 最後才套，只把 keep 改成 mask。關掉就是 Fa 版。
  Cx: true,
  // v1 Bn（PM 12-18 B 項；旗標叫 Lfn，因為 Bn 已是第四輪的窄化形狀 B）：整框是英文全名（latinFullNameV1：既有名表＋v1 擴充名表，地名、機構詞結尾的不算），
  // 和 Cx 同一段最後才套。關掉就是 Cx 版。
  Lfn: true,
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
  if (MOBILE_RE.test(t) || (NO_LABEL_RULES.Ra && MOBILE_RA_RE.test(t))) return { kind: 'phone', reason: 'PHONE_MOBILE' };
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
  if (standaloneUsername(t)) return { kind: 'account', reason: 'ACCOUNT_PATTERN' };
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
/** v8.1 Du：數字後面的時間、容量、距離、重量、頻率、倍數單位（後面不能再接中英文字：「1.5 GB」是，「3.5 hello」不是）。 */
const DURATION_UNIT_AFTER_RE = /^\s?(?:小時|個小時|分鐘|秒鐘?|天|週|周|個月|年|公里|公尺|公斤|公克|倍|度|hrs?|hours?|mins?|minutes?|secs?|seconds?|days?|weeks?|months?|years?|km|kg|mb|gb|tb|kb|fps|hz|khz|mhz|ghz|°c?|x)(?![a-z\u4e00-\u9fff])/i;
/** v8.1 Du（PM 12-17 裁定）：體溫（°C、度）、體重（同框有身體線索的 kg、公斤）是健康與身體資料（GUIDE v3.6），不套用 Du（照 v8e 當金額判）；
 *  3 公尺以下可能是身高，也不套用。里程表的欄位值（「里程」「Mileage」標籤下的 98,837 km）在 classify 的最後照 v8e 遮。 */
function duUnitOk(num: string, rest: string, whole: string): boolean {
  const m = DURATION_UNIT_AFTER_RE.exec(rest);
  if (!m) return false;
  const u = m[0].trim().toLowerCase();
  if (/^(?:°c?|度)$/.test(u)) return false;
  // 重量：同框有身體線索（「體重 68.5 kg」）才不套用；包裹重量（3 件 · 16.3 kg）照 Du。欄位值（「體重」標籤下的 68 kg）在 classify 最後處理
  if (/^(?:kg|公斤|公克)$/.test(u) && /體重|体重|\bweight\b|\bbmi\b|\bbody\b/i.test(whole)) return false;
  const v = Number(num.replace(/[^\d.]/g, ''));
  if (u === '公尺' && v < 3) return false; // 身高（1.72 公尺）是身體資料
  return true;
}
export function parseAmount(raw: string): AmountParse | undefined {
  const t = lower(digitFix(raw)).replace(/(?<=\d,?\d*)\s(?=\d{2,3}(?!\d))/g, '').replace(SEMVER_RE, (v) => ' '.repeat(v.length));
  if (MASKED_AMOUNT_RE.test(t)) return { amountText: t, residue: t.replace(MASKED_AMOUNT_RE, ''), masked: true };
  const m = AMOUNT_RE.exec(t);
  if (!m) return undefined;
  const s = m[0];
  // 排除百分比、日期、時間
  const after = t.slice((m.index ?? 0) + s.length, (m.index ?? 0) + s.length + 1);
  if (after === '%') return undefined;
  if (NO_LABEL_RULES.Du && !/[$元€¥£]|nt|twd|ntd|usd/.test(s) && duUnitOk(s, t.slice((m.index ?? 0) + s.length), t)) return undefined;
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

/**
 * v8.1 Nw（QA 12-17 00:0x 簡中 usability 第 5 頁：分類列、熱門搜尋的「葉子」「羅盤」「楊梅」「許願瓶」被當人名遮）：
 * 姓氏字開頭的常用詞（繁體字形；簡體由 classify 的 Lv 換字後比對）。classify 只在「沒有任何人名情境的單獨一框」才用它擋 NAME_PATTERN。
 * 不收可能是人名開頭的詞（王國、高明、江山、楊柳、卓越…）。
 */
const CJK_STOP_V81 = new Set(['陳列', '陳述', '陳設', '陳舊', '林業', '林地', '林蔭', '黃色', '黃昏', '黃油', '黃瓜', '黃豆', '張貼', '張開', '張力', '李子', '劉海', '楊梅', '楊桃', '許願', '許多', '許久', '謝謝', '謝絕', '謝意', '洪水', '賴床', '周邊', '周期', '周到', '周圍', '徐徐', '葉子', '葉片', '莊園', '莊嚴', '何處', '何必', '蕭條', '羅盤', '羅列', '羅馬', '高手', '高溫', '高度', '高速', '高價', '高端', '高效', '高爾夫', '高跟鞋', '高中', '簡單', '簡介', '簡訊', '簡體', '簡報', '簡約', '簡易', '簡稱', '簡歷', '方法', '方便', '方向', '方面', '方塊', '方形', '方針', '宋體', '古典', '古代', '古城', '古董', '古早', '程度', '程序', '溫馨', '溫暖', '溫柔', '溫泉', '溫和', '温馨', '温暖', '温柔', '温泉', '温和', '顏色', '顏值', '紀律', '施行', '梁柱', '沈默', '沈重', '游泳', '游客', '胡椒', '胡蘿蔔', '胡說', '石頭', '石材', '田野', '白天', '白菜', '白酒', '白銀', '白板', '白名單', '鍾愛', '鍾情', '孫子', '馬克杯', '馬桶', '馬路', '馬達', '馬拉松', '馬鈴薯', '馬卡龍', '藍牙', '藍莓', '連接', '連續', '連線', '連鎖', '連假', '連衣裙', '歐洲', '歐美', '湯圓', '湯品', '湯麵', '湯底', '許願瓶', '藍牙耳機']);
/**
 * v8.1 Nw：整框（NFKC、去掉前後空白）剛好是常用詞。只比完全相同，不比前綴（「方向明」「楊梅花」「葉子豪」照舊當人名）；
 * 也不在 looksLikeName 裡用：標籤、欄頭、寄件者這些人名情境由 classify 判（nameContext），那裡照遮。
 */
export const commonWordNotName = (raw: string): boolean => NO_LABEL_RULES.Nw && CJK_STOP_V81.has(raw.normalize('NFKC').trim());

/** v8.1 Nf：常見複姓（4 個中文字的人名樣式只認這些）。 */
const CJK_COMPOUND_SURNAMES = new Set(['歐陽', '范姜', '張簡', '司馬', '諸葛', '上官', '東方', '司徒', '端木', '皇甫', '夏侯', '公孫', '長孫', '慕容', '令狐', '宇文', '尉遲', '軒轅', '鍾離', '西門', '南宮', '呼延', '澹臺', '左丘', '張廖']);
/** v8.2 Rl：前兩字是常見複姓（「諸葛博晴」：「諸」不是單姓，looksLikeName 不收）。 */
export function compoundSurnameStart(t: string): boolean {
  return CJK_COMPOUND_SURNAMES.has(t.slice(0, 2));
}
/** v8.1 Nf：4 個中文字、前兩字不是複姓（單姓＋3 字：「古城謎案」這類標題，或冠夫姓的「陳林美玉」）。classify 只在人名情境才當人名遮。 */
export function fourCharSingleSurname(raw: string): boolean {
  const t = raw.normalize('NFKC').trim();
  if (!/^[\u4e00-\u9fff]{4}$/.test(t) || CJK_COMPOUND_SURNAMES.has(t.slice(0, 2))) return false;
  if (NO_LABEL_RULES.Nj && jpName4(t)) return false;
  // Nm 的兩個姓要不同（「謝謝光臨」不是冠夫姓；12-16 golden）
  if (NO_LABEL_RULES.Nm && t[0] !== t[1] && CJK_TOP_SURNAMES.includes(t[0] as string) && CJK_TOP_SURNAMES.includes(t[1] as string) && !MARRIED_STOP.has(t.slice(0, 2)) && !CJK_STOP.has(t.slice(0, 2))) return false;
  return true;
}
/** v8.1 Nm：冠夫姓只認最常見的 30 個姓（兩字都要是）；常見詞排除。 */
const CJK_TOP_SURNAMES = '陳林黃張李王吳劉蔡楊許鄭謝郭洪曾邱廖賴周徐蘇葉莊呂江何蕭羅高';
const MARRIED_STOP = new Set(['張羅', '何曾', '何許', '黃金', '江湖', '高高', '林林', '周周', '王王', '許許']);
/** v8.1 Nj：常見的 2 字日本姓（不收台灣常見地名：中山、中野、上野、宮崎、千葉、岡山、松山）。 */
const JP_SURNAMES = new Set(['佐藤', '鈴木', '高橋', '田中', '伊藤', '渡辺', '渡邊', '山本', '中村', '小林', '加藤', '吉田', '山田', '山口', '松本', '井上', '木村', '斎藤', '齋藤', '斉藤', '清水', '山崎', '池田', '橋本', '阿部', '石川', '山下', '中島', '石井', '小川', '前田', '岡田', '藤田', '後藤', '近藤', '村上', '遠藤', '青木', '坂本', '福田', '太田', '西村', '藤井', '岡本', '藤原', '三浦', '原田', '中川', '松田', '竹内', '小野', '田村', '和田', '石田', '森田', '上田', '柴田', '酒井', '工藤', '横山', '宮本', '内田', '高木', '安藤', '島田', '谷口', '大野', '高田', '丸山', '今井', '河野', '藤本', '村田', '武田', '杉山', '増田', '大塚', '平野', '菅原', '久保', '松井', '岩崎', '桜井', '木下', '野口', '松尾', '菊地', '野村', '新井']);
/** 2 字日本姓後面接的不是名字，而是店名、地名、機構（小林製藥、山田電器、田中商店）。 */
const JP_NAME_STOP_TAIL = new Set(['製藥', '製薬', '電器', '電機', '商店', '商事', '書店', '醫院', '病院', '診所', '銀行', '大學', '大学', '公園', '車站', '駅前', '神社', '工業', '株式', '食品', '屋台', '料理', '拉麵', '珈琲', '咖啡', '花園', '藥局', '薬局', '物產', '物産', '酒造', '本舖', '本店', '分店']);
function jpName4(t: string): boolean {
  return /^[\u4e00-\u9fff]{4}$/.test(t) && JP_SURNAMES.has(t.slice(0, 2)) && !JP_NAME_STOP_TAIL.has(t.slice(2)) && !CJK_STOP.has(t);
}

/**
 * v8e hotfix Sf（PM 12-17 第 8 頁，keep 方向）：常用詞表（CJK_STOP、Nh 的常用詞、CP_COMMON）只列繁體，簡體寫法（rec 讀成簡體或簡中介面）的
 * 「温度」「周边」「张数」查不到，就被當成人名（「温度：規格值42」被 Cp 遮）。查表前先把下面這些簡體字換成繁體，原文和換字後的任一個在表裡就算常用詞。
 * 字表只收詞表裡出現的字；只用在查表，不改框的文字，也不改人名形狀的判斷（姓氏表本來就繁簡都有）。
 */
const SF_PAIRS = '铁鐵级級张張数數许許经經时時戏戲红紅黄黃园園马馬温溫连連结結欧歐绝絕郑鄭会會苏蘇蓝藍纪紀录錄汤湯冯馮杨楊云雲铃鈴尔爾开開兰蘭叶葉庆慶' +
  '面麵码碼陈陳设設旧舊业業荫蔭贴貼刘劉愿願谢謝赖賴边邊围圍庄莊严嚴处處萧蕭条條罗羅盘盤价價简簡单單讯訊体體报報约約称稱历歷块塊针針颜顏说說头頭' +
  '银銀钟鍾爱愛孙孫达達续續线線锁鎖';
const SF_MAP: ReadonlyMap<string, string> = new Map([...SF_PAIRS].flatMap((ch, k, a) => (k % 2 === 0 ? [[ch, a[k + 1] as string] as [string, string]] : [])));
const SF_RE = new RegExp(`[${[...SF_MAP.keys()].join('')}]`, 'g');
/** 查常用詞表用：簡體字換成繁體（Sf 關掉時原樣回傳）。 */
export function sfFold(t: string): string {
  if (!NO_LABEL_RULES.Sf) return t;
  SF_RE.lastIndex = 0;
  return SF_RE.test(t) ? t.replace(SF_RE, (ch) => SF_MAP.get(ch) as string) : t;
}

/**
 * v8.1.1 latinFullName 用的常見英文名字和姓氏（一般常用名表，加上台灣常見的英文名；不是資料生成器的名字池）。
 * 和介面詞同形的名字（Mark、Will、Bill、Max、Page）不收。只用來辨識畫面上的人名樣式，不含任何個人資料。
 */
const EN_GIVEN_NAMES = new Set(
  ('james john robert michael william david richard joseph thomas charles christopher daniel matthew anthony donald steven paul andrew joshua kenneth kevin brian ' +
    'george timothy ronald edward jason jeffrey ryan jacob gary nicholas eric jonathan stephen larry justin scott brandon benjamin samuel gregory alexander frank ' +
    'patrick raymond jack dennis jerry tyler aaron jose adam nathan henry douglas zachary peter kyle ethan walter noah jeremy christian keith roger terry gerald ' +
    'harold sean austin carl arthur lawrence dylan jesse jordan bryan billy joe bruce gabriel logan albert willie alan juan wayne elijah randy roy vincent ralph ' +
    'eugene russell bobby mason philip louis liam oliver lucas leo owen luke oscar victor tony ken alex sam ben tom tim dan jim mike nick chris steve andy eddie ' +
    'hugo ivan jake leon marcus martin neil simon toby ian evan colin derek allen jimmy johnny willy howard calvin dean harry jeff ' +
    'mary patricia jennifer linda elizabeth barbara susan jessica sarah karen lisa nancy betty margaret sandra ashley kimberly emily donna michelle carol amanda ' +
    'dorothy melissa deborah stephanie rebecca sharon laura cynthia kathleen amy angela shirley anna brenda pamela emma nicole helen samantha katherine christine ' +
    'debra rachel carolyn janet catherine maria heather diane ruth julie olivia joyce virginia victoria kelly lauren christina joan evelyn judith megan andrea ' +
    'cheryl hannah jacqueline martha gloria teresa ann sara madison frances kathryn janice jean abigail alice judy sophia grace denise doris marilyn danielle ' +
    'beverly isabella theresa diana natalie brittany charlotte marie kayla alexis lori chloe clara wendy lucy nina paula iris mia ava ella zoe ruby lily jane ' +
    'amelia leah stella violet hazel claire eva fiona irene julia kate kathy vivian peggy tina ivy cindy sandy vicky annie penny sherry winnie yvonne sophie ' +
    'jenny joanna monica sabrina tiffany connie eileen elaine esther gina jasmine lydia nora rita sylvia vera').split(/\s+/),
);
const EN_SURNAMES = new Set(
  ('smith johnson williams jones garcia miller davis rodriguez martinez hernandez lopez gonzalez wilson anderson thomas taylor moore jackson martin thompson ' +
    'harris sanchez clark ramirez lewis robinson walker allen wright scott torres nguyen flores adams nelson baker rivera campbell mitchell carter roberts gomez ' +
    'phillips evans turner diaz parker cruz edwards collins reyes stewart morris morales murphy rogers gutierrez ortiz morgan cooper peterson bailey kelly howard ' +
    'ramos kim cox richardson watson brooks chavez james bennett mendoza ruiz hughes alvarez castillo sanders patel myers ross foster jimenez powell jenkins ' +
    'perry russell sullivan coleman butler henderson barnes gonzales fisher vasquez simmons romero patterson hamilton graham reynolds griffin wallace moreno ' +
    'hayes bryant herrera gibson ellis tran medina aguilar stevens murray castro marshall owens harrison fernandez mcdonald washington kennedy wells vargas ' +
    'tanaka suzuki sato watanabe yamamoto nakamura kobayashi park choi jung kang yoon').split(/\s+/),
);
/** 介面常用詞：「名 姓」的任何一個字是這些詞，就不是人名（Access Control、Payment Methods、Gold Plan、Lab Results、Grace Period）。 */
const LATIN_UI_WORDS = new Set(
  ('access control method methods payment payments plan plans gold silver bronze platinum premium basic pro plus result results request requests new add edit ' +
    'view list lists profile profiles account accounts history overview summary report reports order orders status tracking period call calls read unread ' +
    'alert alerts pay settings setting details detail info information general advanced security privacy notification notifications billing invoice invoices ' +
    'document documents file files note notes task tasks activity activities message messages inbox sent draft drafts archive trash search help support ' +
    'feedback home dashboard admin login logout sign signup register single data export import upload download share shared sharing member members group ' +
    'groups team teams role roles permission permissions user users customer customers client clients contact contacts patient patients employee employees ' +
    'staff student students lab labs test tests visit visits appointment appointments record records chart charts care corp inc ltd llc company studio store ' +
    'shop center centre service services product products item items cart checkout shipping delivery address addresses phone email mobile web website app ' +
    'apps light dark mode theme color colour red blue green yellow orange purple pink black white gray grey brown level tier points rewards gift card cards ' +
    'credit debit bank transfer transfers transaction transactions balance statement statements subscription subscriptions renewal').split(/\s+/),
);
/**
 * v8.1.1（Bc、SigBare）：英文「名 姓」，2–3 個大寫開頭的字，而且有名字訊號：第一個字是常見英文名字，或最後一個字是 ROMAN_SURNAMES／常見姓氏；
 * 任何一個字是介面常用詞就不算。核心審查 12-17：只靠「兩個大寫字」會把麵包屑的子頁標題（Access Control、Payment Methods）當成人名整框遮。
 */
export function latinFullName(raw: string): boolean {
  const toks = raw.normalize('NFKC').trim().split(/\s+/).filter(Boolean);
  if (toks.length < 2 || toks.length > 3 || !toks.every((k) => /^[A-Z][a-zà-öø-ÿ'’-]+$/.test(k))) return false;
  const low = toks.map((k) => k.toLowerCase());
  if (low.some((k) => LATIN_UI_WORDS.has(k))) return false;
  const last = low[low.length - 1] as string;
  return EN_GIVEN_NAMES.has(low[0] as string) || ROMAN_SURNAMES.has(last) || EN_SURNAMES.has(last);
}

/** 單獨一個方框是人名（2–4 個中文字且姓氏常見，或「名 姓」英文樣式），或含有遮蔽過的人名（陳○明）。 */
export function looksLikeName(raw: string): boolean {
  const t = raw.normalize('NFKC').trim();
  if (/^[\u4e00-\u9fff][○〇Ｏ*＊Oxｘ][\u4e00-\u9fff]?$/.test(t) || /^[\u4e00-\u9fff][○〇Ｏ*＊]{1,2}$/.test(t)) return CJK_SURNAMES.includes(t[0] as string);
  if (NO_LABEL_RULES.Nj && jpName4(t)) return true;
  if (/^[\u4e00-\u9fff]{2,4}$/.test(t)) {
    if (!CJK_SURNAMES.includes(t[0] as string) || CJK_STOP.has(t) || CJK_STOP.has(t.slice(0, 2))) return false;
    const f = sfFold(t); // Sf
    return f === t || (!CJK_STOP.has(f) && !CJK_STOP.has(f.slice(0, 2)));
  }
  const m = /^([A-Z][a-z]+|[A-Z]+)(?:[ -]([A-Z][a-z]+|[A-Z]+))?\s+([A-Z][a-z]+|[A-Z]+)$/.exec(t);
  if (m) return ROMAN_SURNAMES.has((m[3] as string).toLowerCase()) || ROMAN_SURNAMES.has((m[1] as string).toLowerCase());
  return false;
}

/** v8e hotfix Ns2：2–3 字、姓氏開頭的中文（不看常用詞表；只在結構上確定是人的位置用）。 */
export function surnameNameShape(raw: string): boolean {
  const t = raw.normalize('NFKC').trim();
  return /^[\u4e00-\u9fff]{2,3}$/.test(t) && CJK_SURNAMES.includes(t[0] as string);
}

/** 句子中嵌入的人名：「轉帳給 李淑婷」「Sent to Iris Huang」「與陳小明看診」「王小明 回覆了你」「Dr. Chen」。 */
export function containsEmbeddedName(raw: string): boolean {
  const t = raw.normalize('NFKC');
  const cjk = new RegExp(`(給|與|致|和|跟|收件人|寄件人|付款人|收款人|from|to)\\s*[${CJK_SURNAMES}][\\u4e00-\\u9fff○〇*]{1,2}(?![\\u4e00-\\u9fff])|[${CJK_SURNAMES}][\\u4e00-\\u9fff○〇*]{1,2}\\s*(您好|你好|先生|小姐|回覆|傳送|說|邀請|已|看診|醫師)`);
  if (!NO_LABEL_RULES.Ce) { if (cjk.test(t)) return true; }
  else {
    // Ce：逐個比對，人名部分（姓氏＋1–2 字）是常用詞，而且是「A與B」連接詞或「X已＋狀態變化」時不算（「帳單與方案」「付款與方式」「高度已調整」）。
    // 核心第二次審查（PM 12-17 裁定窄版）：常用詞也可能是真實人名（鍾情、田野、沈默、楊梅、溫柔），所以只有這兩種句型豁免；
    // 稱謂、問候、看診、說、邀請、傳送、回覆，以及已讀、已付款這類只有人會做的事，一定是人
    const g = new RegExp(cjk.source, 'g');
    for (const m of t.matchAll(g)) {
      const name = m[0].replace(/^(?:給|與|致|和|跟|收件人|寄件人|付款人|收款人|from|to)\s*/, '').replace(/\s*(?:您好|你好|先生|小姐|回覆|傳送|說|邀請|已|看診|醫師)$/, '');
      const human = /(?:您好|你好|先生|小姐|看診|醫師|說|邀請|傳送|回覆)$/.test(m[0]);
      const pre = /^(給|與|致|和|跟|收件人|寄件人|付款人|收款人|from|to)/.exec(m[0])?.[1];
      // 「A與B」：與／和／跟的前面緊接中文字（「帳單與方案」）；「和 鍾情 討論」「跟楊梅說」前面不是名詞，照遮
      const conj = (pre === '與' || pre === '和' || pre === '跟') && /[\u4e00-\u9fff]/.test(t[(m.index ?? 0) - 1] ?? '');
      // 「X已＋狀態變化」（「高度已調整」「連線已中斷」）；後面是人的動作（已讀、已付款、已回覆…）照遮
      const statusYi = /已$/.test(m[0]) && !/^(讀|付款|回覆|加入|接受|上傳|簽收|轉帳|傳送|邀請|確認|送出|分享|留言|查看|退出|離開|收到|請假|報到|出發|抵達)/.test(t.slice((m.index ?? 0) + m[0].length));
      if (human || (!CJK_STOP.has(name) && !CJK_STOP_V81.has(name)) || !(conj || statusYi)) return true;
    }
  }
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
