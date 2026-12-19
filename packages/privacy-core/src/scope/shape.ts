import type { TextBox } from '../types.js';
import { digitFix, looksLikeAddress } from '../policy/text.js';
import { CURRENCY_PATTERN } from './currency.js';

/**
 * v1.8 形狀原則（使用者 12-19：「人名也不用遮」；PM 定案）：v1.7a.1 留下的遮罩裡，只有「本身是個資形狀」的文字才遮。
 * 輸入框的內容和通知卡片另外判斷（profile-v1.ts）。這裡只看一段文字（年份語境另外看相鄰的框）。
 *
 * 形狀只用來**放行**：保留 = v1.7a.1 的判斷 ∧（通知卡片 ∨ 輸入框 ∨ 形狀）。所以形狀寬一點只會少放行，不會多遮；
 * 金額的「自己的錢 IN、商品價格 OUT」也照 v1.7a.1（PM 12-19 補充 1）。
 */

const MON = '(?:0?[1-9]|1[0-2])';
const DAY = '(?:0?[1-9]|[12]\\d|3[01])';
/**
 * 不算個資數字的日期、時間、百分比（PM：照現有的排除處理）。月、日要在合理範圍，後面不能再接數字
 * （12-19 gate：「138-40-7880」不是民國日期）。生日也是日期：純文字的生日不遮（輸入框裡的照遮）。
 */
const DATE_TIME_PCT_RE = new RegExp(
  [
    // 西元年月日：2026/12/19、2026-12-19、2026.12.19、2026年12月19日
    `(?<!\\d)(?:19|20)\\d{2}\\s*[\\/\\-.年]\\s*${MON}\\s*[\\/\\-.月]\\s*${DAY}(?!\\d)\\s*日?`,
    // 民國年月日：113/12/19、115/02/19、113年12月19日
    `(?<!\\d)1\\d{2}\\s*[\\/\\-.年]\\s*${MON}\\s*[\\/\\-.月]\\s*${DAY}(?!\\d)\\s*日?`,
    // （PM 12-19 依 AI 科學家 DIGITS3-V2：美式、英文月份、點分隔的月日不補排除，收益 0.1% 而有格式 PII 的代價）
    // 年：2026年、民國113年
    '(?<!\\d)(?:19|20)\\d{2}\\s*年',
    '民國\\s*\\d{2,3}\\s*年',
    // 月日：12/19、12月19日（後面不能再接數字或斜線）
    `(?<!\\d)${MON}\\s*[\\/月]\\s*${DAY}\\s*日?(?![\\d\\/])`,
    // 時間：09:52、12:30:45（前後不能接冒號：MAC「e1:26:e3…」、卡片 UID「4A:D5:12:71」不是時間）
    '(?<![\\d:：])\\d{1,2}\\s*[:：]\\s*[0-5]\\d(?:\\s*[:：]\\s*[0-5]\\d)?(?![\\d:：])',
    // 百分比：3.5%、-12％
    '[+\\-−]?\\d+(?:[.,]\\d+)?\\s*[%％]',
  ].join('|'),
  'g',
);

/**
 * 年份語境（PM 12-19 裁定 (c)2，取代早上的「整框只有一個 4 位數字也不算」）：同一框或相鄰的框有 ©、年、copyright、版權、
 * all rights reserved，或相鄰的框是日期時，1900–2099 的 4 位數字（含「2003-2026」這種範圍）才不算。單獨的 4 位數字照遮（分機「2075」）。
 */
const YEAR_CONTEXT_RE = /[©Ⓒ年]|\(c\)|copyright|版權|版权|all\s*rights\s*reserved/i;
const YEAR_RE = /(?<![\dA-Za-z])(?:19|20)\d{2}(?!\d)/g; // 前面是字母的不是年份（戶號「D1901」）
const YEAR_ONE_RE = new RegExp(YEAR_RE.source);
const SEPARATORS_RE = /[\s,，.．\-–—()（）]/g;

/**
 * 拿掉日期、時間、百分比、有語境的年份和分隔符號（空白、千分位、小數點、連字號、括號）後，有 ≥ 3 個連續數字
 * （OCR 的 O/I/l/S/B 先換成數字）。yearCtx：相鄰的框是不是年份語境（只有框裡有 1900–2099 的數字、本身沒有語境時才問）。
 */
export function digitShape(text: string, yearCtx?: () => boolean): boolean {
  const t0 = text.normalize('NFKC');
  let t = digitFix(t0).replace(DATE_TIME_PCT_RE, ' ');
  if (YEAR_ONE_RE.test(t) && (YEAR_CONTEXT_RE.test(t0) || (yearCtx?.() ?? false))) t = t.replace(YEAR_RE, ' ');
  return /\d{3,}/.test(t.replace(SEPARATORS_RE, ''));
}

/** email：@ 兩邊有英數字（OCR 會讀成「a @ b」或全形＠）、網址編碼的 %40，或 & 代替 @ 而且有網域。 */
const EMAIL_RE = /[A-Za-z0-9._%+-]\s?[@＠]\s?[A-Za-z0-9]|%40[A-Za-z0-9]|[A-Za-z0-9._%+-]{2,}\s?&\s?[A-Za-z0-9-]+\.[A-Za-z]{2,}/;
export function emailShape(text: string): boolean {
  return EMAIL_RE.test(text.normalize('NFKC'));
}
/** (b) email 片段（PM 12-19）：「<liu…」「黃柏雅 <yuchen…」的開頭、「mple.net>」「.org>」「…2example.com」的網域結尾。 */
const EMAIL_FRAG_RE = /<\s*[A-Za-z0-9._%+-]{2,}|[A-Za-z0-9]\.[A-Za-z]{2,}\s*>|\.(?:com|net|org|edu|gov|io|co|tw|jp|cn|hk|me|info|biz|us|uk)(?:\.[a-z]{2})?(?![A-Za-z])/i;
export function emailFragShape(text: string): boolean {
  return EMAIL_FRAG_RE.test(text.normalize('NFKC'));
}
/** (b) 帳號代稱（PM 12-19）：@handle（@ 加 ≥ 3 字）和 DOMAIN\user。 */
const HANDLE_RE = /(?:^|[^A-Za-z0-9._%+-])@[A-Za-z0-9._-]{3,}|[A-Za-z0-9]{2,}\\[A-Za-z0-9._-]{2,}/;
export function handleShape(text: string): boolean {
  return HANDLE_RE.test(text.normalize('NFKC'));
}

/**
 * 地址：policy 的 looksLikeAddress（縣市＋區＋路街），再加上被換行切開的兩半：「縣市＋區」、「路街段巷弄…號」、「N 樓」、「巷弄 N」；
 * (b) 樓層戶號（PM 12-19）：「E棟12F-1」「B-10F-6」「C棟8F-1」。
 */
const CITY_DIST_RE = /\p{Script=Han}{1,3}[市縣]\p{Script=Han}{1,4}[區鄉鎮市]/u;
const ROAD_NO_RE = /[路街道段巷弄][\p{Script=Han}\d\s\-]{0,8}?\d+\s*[號号]|\d+\s*[樓楼]|[巷弄]\s*\d+/u;
const UNIT_RE = /\d{1,3}\s*[Ff]\s*[-之]\s*\d{1,3}|[A-Za-z0-9]\s*棟|(?<![A-Za-z0-9])[A-Z]\d{1,2}-\d{1,3}(?![A-Za-z0-9])/;
export function addressShape(text: string): boolean {
  const t = text.normalize('NFKC');
  return looksLikeAddress(t) || CITY_DIST_RE.test(t) || ROAD_NO_RE.test(t) || UNIT_RE.test(t);
}

/** 金額：幣別記號接數字，或數字接「元」、幣別代碼（「$45」「NT$ 0」位數少也算）。 */
const AMOUNT_RE = new RegExp(`${CURRENCY_PATTERN}\\s*[-−]?\\s*\\d|\\d\\s*(?:元|圓|ntd|twd|usd)`, 'i');
export function amountShape(text: string): boolean {
  return AMOUNT_RE.test(text.normalize('NFKC').toLowerCase());
}

/** 密碼圓點（整段都是圓點，≥ 3 個；結尾的游標「|」不算）。 */
const DOTS_RE = /^[•●∙·⋅◦*.…]{3,}$/;
export function dotsShape(text: string): boolean {
  return DOTS_RE.test(text.normalize('NFKC').replace(/\s+/g, '').replace(/[|｜]+$/, ''));
}
/** (b) 部分遮蔽的格式（PM 12-19）：「U2******66」「CX****C11」「09**-***-46」「信用卡號：••••」。 */
const MASKED_FORMAT_RE = /[*•●]{3,}|[A-Za-z0-9][-\s]?[*•●]{2,}|[*•●]{2,}[-\s]?[A-Za-z0-9]|[:：]\s*[*•●]{2,}/;
export function maskedFormatShape(text: string): boolean {
  return MASKED_FORMAT_RE.test(text.normalize('NFKC'));
}

/** (a) 冒號或連字號串起來的 ≥ 4 組 hex，而且有數字：MAC「e1:26:e3:c4:35:45」、卡片 UID「4A:D5:12:71」、IPv6。時間最多 3 組。 */
const HEX_CHAIN_RE = /(?<![0-9A-Za-z])[0-9A-Fa-f]{1,4}(?:[:\-][0-9A-Fa-f]{1,4}){3,}(?![0-9A-Za-z])/g;
export function hexChainShape(text: string): boolean {
  return (text.normalize('NFKC').match(HEX_CHAIN_RE) ?? []).some((m) => /\d/.test(m));
}
/** (b) 卡片 UID（PM 12-19）：≥ 8 位 hex 的 token，有數字也有 A–F（純數字由 digitShape 接）。 */
/** 加密貨幣的儲值地址（12-19 money-check：「0x」+ hex、bech32「bc1」）：數字常常不連續 3 位，digitShape 接不到。 */
const CRYPTO_ADDR_RE = /(?<![A-Za-z0-9])(?:0x[0-9a-fA-F]{8,}|bc1[02-9ac-hj-np-z]{8,})/;
export function hexIdShape(text: string): boolean {
  const t = text.normalize('NFKC');
  return CRYPTO_ADDR_RE.test(t) || t.split(/[^0-9A-Za-z]+/).some((w) => w.length >= 8 && /^[0-9A-Fa-f]+$/.test(w) && /\d/.test(w) && /[A-Fa-f]/.test(w));
}
/**
 * 手機條碼載具（12-19 gate：「發票載具：/ZG72.C3」；money-check：「/DJDVPZS」也可以全是英文字母）：「/」加 7 個大寫英數字或 .+-。
 * 整框就是它，或前面有載具、條碼的標籤，或裡面有數字或 .+-（句子裡的「/SETTINGS」這種路徑不算）。
 */
const CARRIER_RE = /(?<![A-Za-z0-9])\/(?=[0-9A-Z.+\-]{0,6}[0-9.+\-])[0-9A-Z.+\-]{7}(?![0-9A-Za-z])/;
const CARRIER_WHOLE_RE = /^\/[0-9A-Z.+\-]{7}$/;
const CARRIER_CUE_RE = /(?:載具|條碼|carrier|barcode)\s*(?:id)?\s*[:：]?\s*\/[0-9A-Z.+\-]{7}(?![0-9A-Za-z])/i;
export function carrierShape(text: string): boolean {
  const t = text.normalize('NFKC').trim();
  return CARRIER_RE.test(t) || CARRIER_WHOLE_RE.test(t) || CARRIER_CUE_RE.test(t);
}
/** (c)3 截斷的電話（PM 12-19）：「+」加 ≥ 2 位數字（「+88…」）。「+1」只有 1 位，屬於可見 ≤ 2 字的接受類別。 */
const PHONE_PLUS_RE = /\+\s?\d{2,}(?!\d*\s*[%％])/; // 「+17%」是百分比，不是國碼
export function phonePlusShape(text: string): boolean {
  return PHONE_PLUS_RE.test(digitFix(text.normalize('NFKC')));
}

/**
 * (b) 明文密碼（PM 12-19）：6–32 個可見 ASCII 字、沒有空白、有英文字母，而且有數字或符號。
 * 只有「-」「.」「'」連起來的英文字（「Sign-in」「e-mail」「Node.js」）不算。整框是一個 token 時看整框；
 * 框裡有密碼語境（密碼、password、code、PIN、驗證碼、Wi-Fi）時看語境後面的那個 token（「Wi-Fi 密碼是 Zm66$e56」）。
 */
const SECRET_CUE_RE = /(?:密碼|密码|password|passcode|passwd|pwd|pw|pin|code|驗證碼|验证码|wi-?fi)\s*(?:是|為|为|:|：|=)?\s*([\x21-\x7e]{4,32})/gi;
/**
 * 12-19 gate 的 N 例子（tune 組）：「12:28pm」「YYYY/MM/DD」「https://」「unboxing.mp4」「Role：All」不是密碼。
 * 時間、日期拿掉後要還有英文字母；檔名、日期樣板、網址開頭不算；整框判斷時（strict），只有一個分隔符號連起兩個英文字的不算。
 */
const FILE_NAME_RE = /^[\w-]+\.(?:mp4|mov|mp3|wav|jpe?g|png|gif|webp|heic|pdf|docx?|xlsx?|pptx?|zip|txt|csv)$/i;
const DATE_TEMPLATE_RE = /^(?:y{2,4}|m{1,2}|d{1,2})(?:[\/\-.](?:y{2,4}|m{1,2}|d{1,2})){1,2}$/i;
function secretToken(t: string, min: number, strict: boolean): boolean {
  const w = t.replace(/[,，.。;；:：)）」』]+$/, '');
  if (w.length < min || w.length > 32 || !/^[\x21-\x7e]+$/.test(w) || !/[A-Za-z]/.test(w)) return false;
  if (FILE_NAME_RE.test(w) || DATE_TEMPLATE_RE.test(w) || /^[a-z]+:\/\/?$/i.test(w)) return false;
  const rest = digitFix(w).replace(DATE_TIME_PCT_RE, '').replace(/(?:am|pm)$/i, '');
  if (!/[A-Za-z]/.test(rest)) return false;
  if (/\d/.test(rest)) return true;
  const sym = rest.replace(/[A-Za-z]/g, '');
  if (strict && /^[:：\/_.\-'’]?$/.test(sym)) return false;
  return /[^.\-'’]/.test(sym);
}
export function passwordShape(text: string): boolean {
  const t = text.normalize('NFKC').trim();
  if (!/\s/.test(t) && secretToken(t, 6, true)) return true;
  for (const m of t.matchAll(SECRET_CUE_RE)) if (secretToken(m[1] ?? '', 6, false)) return true;
  return false;
}

/** 形狀的種類（census 用來算每一類接住多少 N）；null = 沒有形狀。原本的五類在前，12-19 (b) 補的在後。 */
export type ShapeKind = 'digits' | 'email' | 'address' | 'amount' | 'dots' | 'masked-format' | 'hex-chain' | 'hex-id' | 'email-frag' | 'handle' | 'phone-plus' | 'carrier' | 'password';
export function shapeKind(text: string, yearCtx?: () => boolean): ShapeKind | null {
  if (digitShape(text, yearCtx)) return 'digits';
  if (emailShape(text)) return 'email';
  if (addressShape(text)) return 'address';
  if (amountShape(text)) return 'amount';
  if (dotsShape(text)) return 'dots';
  if (maskedFormatShape(text)) return 'masked-format';
  if (hexChainShape(text)) return 'hex-chain';
  if (hexIdShape(text)) return 'hex-id';
  if (emailFragShape(text)) return 'email-frag';
  if (handleShape(text)) return 'handle';
  if (phonePlusShape(text)) return 'phone-plus';
  if (carrierShape(text)) return 'carrier';
  if (passwordShape(text)) return 'password';
  return null;
}

/** 個資形狀：≥ 3 位數字（帳號、餘額、身分證、電話）、email、地址、金額、密碼圓點，加上 12-19 (b) 補的各類。 */
export function piiShape(text: string, yearCtx?: () => boolean): boolean {
  return shapeKind(text, yearCtx) !== null;
}

/**
 * 年份語境的相鄰框（PM 12-19 (c)2）：同一列（垂直重疊 ≥ 一半）水平間距 ≤ 3 個字高，或上下相鄰（垂直間距 ≤ 1.5 個字高、水平有重疊）
 * 的框，文字有 ©、年、copyright、版權，或本身是日期。回傳一個查詢函式（每個框算一次，記住結果）。
 */
const DATE_ONLY_RE = new RegExp(`^(?:${DATE_TIME_PCT_RE.source})$`);
export function yearContextOf(boxes: readonly TextBox[]): (b: TextBox) => boolean {
  const memo = new Map<string, boolean>();
  const cue = (o: TextBox): boolean => {
    const t = (o.text ?? '').normalize('NFKC').trim();
    return t !== '' && (YEAR_CONTEXT_RE.test(t) || DATE_ONLY_RE.test(digitFix(t)));
  };
  return (b) => {
    const hit = memo.get(b.id);
    if (hit !== undefined) return hit;
    const h = Math.max(1, b.rect.h);
    const r = boxes.some((o) => {
      if (o.id === b.id) return false;
      const vOv = Math.min(b.rect.y + b.rect.h, o.rect.y + o.rect.h) - Math.max(b.rect.y, o.rect.y);
      const hGap = Math.max(o.rect.x - (b.rect.x + b.rect.w), b.rect.x - (o.rect.x + o.rect.w));
      const sameLine = vOv >= 0.5 * Math.min(b.rect.h, o.rect.h) && hGap <= 3 * h;
      const vGap = Math.max(o.rect.y - (b.rect.y + b.rect.h), b.rect.y - (o.rect.y + o.rect.h));
      const hOv = Math.min(b.rect.x + b.rect.w, o.rect.x + o.rect.w) - Math.max(b.rect.x, o.rect.x);
      const stacked = vGap >= 0 && vGap <= 1.5 * h && hOv > 0;
      return (sameLine || stacked) && cue(o);
    });
    memo.set(b.id, r);
    return r;
  };
}

/** 候選要看的文字：有 span 就看 span 那段（只遮值的候選），沒有就看整框。 */
export function maskedText(text: string, span?: { start: number; end: number }): string {
  return span ? text.slice(span.start, span.end) : text;
}
