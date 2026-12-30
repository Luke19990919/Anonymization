import type { Rect, TextBox } from '../types.js';
import type { Decision, PageAnalysis } from '../policy/classify.js';
import type { PageContext } from '../policy/context.js';
import { isFieldLabel } from '../policy/field-label.js';
import { PII_LABELS, type PiiField } from '../policy/lexicon.js';
import { compact, findTerm, latinFullName, looksLikeName } from '../policy/text.js';
import type { FieldType, Region, RegionKind } from './types.js';
import { isCompanyLineLabel } from './contact.js';
import { detectFinancePage, makeMoneyIx, ownMoneyBoxes, type FinancePage, type MoneyIx } from './money.js';

/**
 * v1 區域偵測（設計 §3）。純函式：同樣的 boxes、decisions、page、ctx 產出同樣的結果，和輸入順序無關（排序固定）。
 * 幾何單位都是分析影格像素；h 指相關框的高。
 *
 * 效能（前端 12-17 bench：768 框時和 explain 一樣慢）：每個框的 NFKC、時間形狀、標頭形狀只算一次；「附近的框」一律用依 y 排序的索引
 * （bandY）查，不掃全部的框。標籤判斷依文字快取（表格欄頭常重複）。
 */

const right = (r: Rect): number => r.x + r.w;
const bottom = (r: Rect): number => r.y + r.h;
const midY = (r: Rect): number => r.y + r.h / 2;
const midX = (r: Rect): number => r.x + r.w / 2;
const unionR = (a: Rect, b: Rect): Rect => {
  const x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y);
  return { x: x0, y: y0, w: Math.max(right(a), right(b)) - x0, h: Math.max(bottom(a), bottom(b)) - y0 };
};
const clampR = (r: Rect, W: number, H: number): Rect => {
  const x0 = Math.max(0, r.x), y0 = Math.max(0, r.y);
  const x1 = Math.min(W, right(r)), y1 = Math.min(H, bottom(r));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
};
/** 垂直重疊 ÷ 較矮的框高（同一列的判斷）。 */
const vOverlap = (a: Rect, b: Rect): number => (Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y)) / Math.max(1e-9, Math.min(a.h, b.h));
const sameRow = (a: Rect, b: Rect): boolean => vOverlap(a, b) >= 0.5;
const xOverlaps = (a: Rect, x0: number, x1: number): boolean => a.x < x1 && x0 < right(a);
const nfkc = (s: string): string => s.normalize('NFKC').trim();
const byIdCmp = (a: TextBox, b: TextBox): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// ---------------------------------------------------------------------------------------------
// regionOf
// ---------------------------------------------------------------------------------------------

/**
 * 框屬於哪個區域：框的中心在區域內，或和區域的重疊面積 ≥ 0.5 × 框面積 → 依 regions 的順序回傳第一個符合的 id；沒有 → null。
 * masked: false 的欄位（國籍）不算。邊界取寬的（寧可算在區域內）。
 */
export function regionOf(box: Pick<TextBox, 'rect'>, regions: readonly Region[]): string | null {
  const b = box.rect;
  const cx = midX(b), cy = midY(b);
  const area = b.w * b.h;
  for (const r of regions) {
    if (r.field && !r.field.masked) continue;
    // v1.7a D-A1：帶 maxUnreadableH 的區域（chat、conversation、profile；只在 ScopeResult.regions）只收字大小的框，貼圖、照片、頭像不算在裡面
    if (r.maxUnreadableH !== undefined && !(b.h <= r.maxUnreadableH)) continue;
    const q = r.rect;
    if (cx >= q.x && cx <= right(q) && cy >= q.y && cy <= bottom(q)) return r.id;
    if (area > 0) {
      const ix = Math.min(right(b), right(q)) - Math.max(b.x, q.x);
      const iy = Math.min(bottom(b), bottom(q)) - Math.max(b.y, q.y);
      if (ix > 0 && iy > 0 && ix * iy >= 0.5 * area) return r.id;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// 索引
// ---------------------------------------------------------------------------------------------

type Ix = {
  boxes: readonly TextBox[];
  /** 依 rect.y（再依 x、id）排序。 */
  byY: TextBox[];
  ys: number[];
  maxH: number;
  text: Map<TextBox, string>;
  isTime: Map<TextBox, boolean>;
  headerLike: Map<TextBox, boolean>;
  medFont: number;
  W: number;
  H: number;
};

const median = (v: number[]): number => {
  if (!v.length) return 0;
  const s = v.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
};

function makeIx(boxes: readonly TextBox[], W: number, H: number): Ix {
  const byY = boxes.slice().sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || byIdCmp(a, b));
  const text = new Map<TextBox, string>();
  const isTime = new Map<TextBox, boolean>();
  const headerLikeM = new Map<TextBox, boolean>();
  let maxH = 0;
  for (const b of boxes) {
    const t = nfkc(b.text ?? '');
    text.set(b, t);
    isTime.set(b, t !== '' && TIME_RE.test(t));
    headerLikeM.set(b, headerLikeText(t));
    if (b.rect.h > maxH) maxH = b.rect.h;
  }
  return { boxes, byY, ys: byY.map((b) => b.rect.y), maxH, text, isTime, headerLike: headerLikeM, medFont: median(boxes.map((b) => b.fontPx).filter((v) => Number.isFinite(v) && v > 0)), W, H };
}

/** rect.y 落在 [y0, y1] 的框（依 y 排序）。 */
function bandY(ix: Ix, y0: number, y1: number): TextBox[] {
  const ys = ix.ys;
  let lo = 0, hi = ys.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if ((ys[m] as number) < y0) lo = m + 1;
    else hi = m;
  }
  const out: TextBox[] = [];
  for (let i = lo; i < ys.length && (ys[i] as number) <= y1; i++) out.push(ix.byY[i] as TextBox);
  return out;
}
/** 可能和 r 同一列的框（上緣在 (r.y − maxH, r.y + r.h) 內）。 */
const rowCands = (ix: Ix, r: Rect): TextBox[] => bandY(ix, r.y - ix.maxH, r.y + r.h);
/** 下緣在 [y0, y1] 內的框。 */
const bandBottom = (ix: Ix, y0: number, y1: number): TextBox[] => bandY(ix, y0 - ix.maxH, y1).filter((o) => bottom(o.rect) >= y0 && bottom(o.rect) <= y1);
const tx = (ix: Ix, b: TextBox): string => ix.text.get(b) ?? '';

// ---------------------------------------------------------------------------------------------
// 欄位標籤
// ---------------------------------------------------------------------------------------------

const PII_FIELD_TYPE: Record<PiiField, FieldType> = {
  id: 'id', phone: 'phone', email: 'email', account: 'account', card: 'card', password: 'password', name: 'name',
  address: 'address', birthday: 'birthday', pii_other: 'other', health_finding: 'other', health_narrative: 'other', body_measure: 'other',
};
/** pii_other 裡其實是人名或證號的詞。 */
const PII_OTHER_OVERRIDE: Record<string, FieldType> = { 配偶: 'name', 緊急聯絡: 'name', 健保卡號: 'id' };
/** 使用者 12-17：國籍不是個資（v1 唯一不遮的欄位類型）。 */
const NATIONALITY_RE = /國籍|国籍|nationality|citizenship/;

/** PII_LABELS 沒有、field-label.ts 認得的說法：依序比對緊湊形式（小寫、去空白標點）。 */
const EXTRA_TYPE_RES: ReadonlyArray<readonly [FieldType, RegExp]> = [
  // PM 12-17：護照、居留證、證件號碼的標籤一律當身分證號（外籍員工表格的護照號碼規則判成 ACCOUNT_SHAPE，真值是證號）
  // 12-18（gate 第 2 輪 a）：SSN、ITIN、Emp. ID
  ['id', /身分|身份|證號|证号|證件|证件|護照|护照|居留|學號|員編|員工編號|工號|studentid|employeeid|staffid|^empid$|^empno$|passport|nationalid|idno|idnumber|residencepermit|^arc(?:no|number)?$|documentno|documentnumber|visano|^ssn$|^itin$|socialsecurity|taxpayerid/],
  ['password', /驗證碼|認證碼|授權碼|取件碼|付款碼|otp|passcode|securitycode|onetimecode|verificationcode|authcode|confirmationcode/],
  ['card', /卡號|卡末|尾號|後[四4三3]碼|末[三3]碼|last4|lastfour|endingin|cardending/],
  ['account', /帳號|帳戶|賬號|戶號|account|username|userid|loginid|會員編號|會員號|memberid/],
  ['phone', /手機|電話|分機|phone|mobile|tel|^ext$|^extension$/],
  ['email', /email|e-mail|信箱|郵件/],
  ['address', /地址|住址|address|戶籍/],
  ['name', /姓名|名字|fullname|firstname|lastname|^name$/],
  ['birthday', /生日|出生|birthday|dateofbirth|dob/],
];
/** v1 要遮值的欄位類型。PM 12-17（gate 第 1 輪）：使用者說輸入欄位「所有類型」都遮，只有國籍例外，所以 'other' 也遮。 */
const MASKED_TYPES: ReadonlySet<FieldType> = new Set(['account', 'password', 'email', 'phone', 'address', 'id', 'card', 'name', 'birthday', 'other', 'unlabeled']);

const DECOR_RE = /[（(](?:必填|選填|required|optional)[)）]|\b(?:required|optional)\b|[\s:：*＊]/gi;
const LABEL_PREFIX_RE = /^(?:first|last|full|given|family|user|login|mobile|home|work|your|行動|手機|聯絡|住家|公司|戶籍|通訊|登入|使用者|會員|新|舊|確認|再次輸入|重新輸入|你的|您的)/;
const LABEL_SUFFIX_RE = /(?:號碼|地址|address|number|no|id|name|名稱|資訊|欄位|號|碼)$/;
// v1.4：英文的 enter／type 後面要接 your、a、the、here、to（「Type 2 diabetes」是病名，不是 placeholder）
const PLACEHOLDER_RE = /^(?:請輸入|請填寫|請選擇|請設定|輸入|選擇|(?:enter|type)\s+(?:your|a|an|the|here|to)\b|e\.g\.|例如|ex[:.])/i;
/** 按鈕字（設計 §3.4）：整框比對（NFKC、去空白、不分大小寫）。 */
const BUTTON_RE = /^(?:上一步|下一步|下一頁|上一頁|送出|提交|確認|確定|取消|返回|登入|登出|註冊|繼續|儲存|完成|next|back|submit|continue|cancel|save|signin|login|logout|signup|register|done|ok)$/i;

export function isButtonText(text: string): boolean {
  return BUTTON_RE.test(nfkc(text).replace(/\s+/g, ''));
}
export function isPlaceholderText(text: string): boolean {
  return PLACEHOLDER_RE.test(nfkc(text));
}

type LabelInfo = { type: FieldType; term: string };

/** 日期類的標頭（「居留期限」「護照效期」「ARC expiry」）不是證號欄，即使含「居留」「護照」。 */
const DATE_WORD_RE = /期限|到期|效期|有效|日期|expir|validuntil|validthru|date/;

/** 標籤的欄位類型（不判斷是不是標籤）。 */
function labelType(text: string): LabelInfo {
  const c = compact(text);
  const nat = NATIONALITY_RE.exec(c);
  if (nat) return { type: 'nationality', term: nat[0] };
  const info = labelType0(text, c);
  return info.type === 'id' && DATE_WORD_RE.test(c) ? { type: 'other', term: '' } : info;
}

function labelType0(text: string, c: string): LabelInfo {
  for (const [field, terms] of PII_LABELS) {
    const t = findTerm(text, terms);
    if (t !== undefined) return { type: PII_OTHER_OVERRIDE[t] ?? PII_FIELD_TYPE[field], term: t };
  }
  for (const [type, re] of EXTRA_TYPE_RES) {
    const m = re.exec(c);
    if (m) return { type, term: m[0] };
  }
  return { type: 'other', term: '' };
}

/** 文字「只是標籤」：拿掉標籤詞、裝飾、常見的前後綴之後剩 ≤ 2 個字（「帳號詳細資料」不算，「Email address」「行動電話號碼」算）。 */
function labelOnly(text: string, info: LabelInfo): boolean {
  let c = compact(nfkc(text).replace(DECOR_RE, ''));
  if (info.term && c.includes(info.term)) c = c.replace(info.term, '');
  else if (!info.term) return c.length <= 6;
  c = c.replace(LABEL_PREFIX_RE, '').replace(LABEL_SUFFIX_RE, '');
  return c.length <= 2;
}

/** 依文字快取的標籤判斷（一次 analyzeRegions 內）。 */
type LabelCache = { label: Map<string, LabelInfo | null>; inline: Map<string, LabelInfo | null> };

/** v1.2：頁面或區段名稱（「帳戶總覽」「交易明細」「帳號設定」「會員中心」）不是欄位標籤：銀行頁頂部連結「帳戶總覽｜轉帳」的「轉帳」不是帳號的值。 */
const SECTION_WORD_RE = /(?:總覽|明細|紀錄|記錄|設定|管理|中心|總表|清單|列表|overview|summary|settings|history|center)$/;

/**
 * v1.7a.1（PM 12-19 P0：使用者在 staging 測遊戲平台的登入頁，帳號沒遮）：「用帳戶名稱登入」型的帳號標籤（「SIGN IN WITH ACCOUNT NAME」
 * 「使用帳戶名稱登入」）。詞庫認得裡面的「account name」「帳戶」，但拿掉標籤詞後還剩「signinwith」「使用登入」，labelOnly 不算標籤 →
 * 沒有欄位區域，帳號只靠規則的人名、帳號形狀（「qz4417」都不符合）。整框比對緊湊形式，類型 account。所有頁面都認（只會多遮）。
 * 帳戶前面可以有一個 2–12 個字母的英文字（品牌名：「SIGN IN WITH HALVANE ACCOUNT NAME」）。
 * 一定要有「登入／sign in」的字：單獨的「帳戶名稱」「Account name」照舊（銀行頁上常是戶名＝人名；gate z3 tune 的小登入框 + 員工表，
 * 改成帳號類型會讓整頁變登入頁，員工編號、PIN 被放行）。
 */
const SIGNIN_ACCOUNT_LABEL_RE =
  /^(?:signin|login|logon)(?:with|using)(?:your)?(?:[a-z]{2,12})?(?:accountname|account|username|userid|loginid|loginname)$|^(?:使用|以|用)?(?:您的|你的)?(?:[a-z]{2,12})?(?:帳戶|帳號|账户|账号)(?:名稱|名称)?(?:登入|登錄|登录)$/;

/**
 * v1.8a.1 標籤容錯（PM 12-19 P0，QA 第 29 頁 DPR 1：「使用帳戶名稱登入」被 OCR 讀成「使用帳戶名登入」→ 沒有帳號欄位，帳號「kx27nightowl」放掉）。
 * 登入／帳號標籤的標準寫法是有限的字串（下面展開，不含品牌字）；整框（緊湊形式、拿掉品牌字）≥ 4 個字，和其中一個的編輯距離 ≤ 1 就算。
 * 含登出的詞（「使用帳號登出」和「…登入」只差一個字）不算；「用帳戶名稱登入」型的還要有登入的動詞（SIGNIN_VERB_RE）。
 */
const cross = (...parts: readonly (readonly string[])[]): string[] => parts.reduce<string[]>((acc, p) => acc.flatMap((a) => p.map((x) => a + x)), ['']);
const SIGNIN_ACCOUNT_CANON: readonly string[] = [
  ...cross(['', '使用', '以', '用'], ['', '您的', '你的'], ['帳戶', '帳號', '账户', '账号'], ['', '名稱', '名称'], ['登入', '登錄', '登录']),
  ...cross(['signin', 'login', 'logon'], ['with', 'using'], ['', 'your'], ['accountname', 'account', 'username', 'userid', 'loginid', 'loginname']),
];
const LOGIN_ACCOUNT_CANON: readonly string[] = [...cross(['使用者', '用戶', '登入', '網銀', '會員'], ['代號']), '使用者名稱', 'usercode', 'username', 'loginid'];
const LOGOUT_WORD_RE = /登出|注銷|註銷|注销|logout|logoff|signout/;
/** 容錯的「用帳戶名稱登入」還是要有登入的動詞（OCR 常把「入」讀成「人」「八」）：「帳號登記」和「帳號登錄」只差一個字，但不是登入。 */
const SIGNIN_VERB_RE = /登[入錄录人八]|sign|log/;
/** 編輯距離 ≤ 1（以字元計，不是 UTF-16 單位）。 */
function editAtMost1(a: readonly string[], b: readonly string[]): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1).join('') === b.slice(i + 1).join('');
  return a.length > b.length ? a.slice(i + 1).join('') === b.slice(i).join('') : a.slice(i).join('') === b.slice(i + 1).join('');
}
function nearLabel(sc: string, canon: readonly string[]): boolean {
  const s = [...sc];
  if (s.length < 4 || LOGOUT_WORD_RE.test(sc)) return false;
  return canon.some((c) => editAtMost1(s, [...c]));
}
/** 「用帳戶名稱登入」型的帳號標籤（緊湊形式），含 OCR 讀錯一個字的（品牌字先拿掉：中文的帳戶前面、英文的 with／using(your) 後面）。 */
export function signinAccountLabel(sc: string): boolean {
  if (SIGNIN_ACCOUNT_LABEL_RE.test(sc)) return true;
  if (!SIGNIN_VERB_RE.test(sc)) return false;
  const noBrand = sc.replace(/[a-z]{2,12}(?=(?:帳|账))/, '').replace(/^((?:signin|login|logon)(?:with|using)(?:your)?)[a-z]{2,12}(?=accountname|account|username|userid|loginid|loginname)/, '$1');
  return nearLabel(sc, SIGNIN_ACCOUNT_CANON) || (noBrand !== sc && nearLabel(noBrand, SIGNIN_ACCOUNT_CANON));
}

/** 整框是欄位標籤 → 類型；不是 → null。 */
function asLabel(cache: LabelCache, t: string): LabelInfo | null {
  let v = cache.label.get(t);
  if (v !== undefined) return v;
  v = null;
  const sc = compact(t);
  if (signinAccountLabel(sc)) {
    v = { type: 'account', term: sc };
    cache.label.set(t, v);
    return v;
  }
  if (SECTION_WORD_RE.test(compact(t))) {
    cache.label.set(t, v);
    return v;
  }
  if (isFieldLabel(t)) {
    const info = labelType(t);
    if (labelOnly(t, info)) v = info;
  }
  if (!v) v = compoundLabel(t);
  cache.label.set(t, v);
  return v;
}

/** 單獨一段是不是標籤：field-label.ts 認得，或 EXTRA_TYPE_RES 的詞（SSN、ARC no. 這類 field-label.ts 沒有的）。 */
function partLabel(p: string): LabelInfo | null {
  const info = labelType(p);
  if ((isFieldLabel(p) || info.type !== 'other') && labelOnly(p, info)) return info;
  return null;
}

/**
 * 12-18（gate 第 2 輪 a）：中英並列或斜線並列的表頭（「護照號碼 Passport no.」「姓名 Name」「SSN / ITIN」）。每一段單獨都要是標籤
 * （「Name 王小明」的第二段是值，不算）；類型取第一個不是 'other' 的段，有國籍就是國籍。
 */
const CL_HAN = '[\\p{Script=Han}（）()·・]+';
const CL_LAT = "[A-Za-z][A-Za-z0-9 .#&'’-]*";
const CL_HAN_LAT = new RegExp(`^(${CL_HAN})\\s*[\\/／|｜]?\\s*(${CL_LAT})$`, 'u');
const CL_LAT_HAN = new RegExp(`^(${CL_LAT}?)\\s*[\\/／|｜]?\\s*(${CL_HAN})$`, 'u');
const CL_HAS_HAN = /\p{Script=Han}/u;

function compoundLabel(t: string): LabelInfo | null {
  const s = nfkc(t).trim();
  if (!s || s.length > 40) return null;
  const slash = /[\/／|｜]/.test(s);
  // 快速排除：沒有斜線，又不是「中文＋拉丁字母」混在一起的框
  if (!slash && !(CL_HAS_HAN.test(s) && /[A-Za-z]/.test(s))) return null;
  const bi = CL_HAN_LAT.exec(s) ?? CL_LAT_HAN.exec(s);
  const parts = bi ? [bi[1] as string, bi[2] as string] : slash ? s.split(/\s*[\/／|｜]\s*/).filter(Boolean) : [];
  if (parts.length < 2 || parts.length > 3) return null;
  const infos = parts.map((x) => partLabel(x.trim()));
  if (infos.some((i) => i === null)) return null;
  const all = infos as LabelInfo[];
  return all.find((i) => i.type === 'nationality') ?? all.find((i) => i.type !== 'other') ?? (all[0] as LabelInfo);
}

/** 單框「標籤：值」或「標籤 值」：回傳標籤資訊；不是 → null。 */
function inlineField(cache: LabelCache, t: string): LabelInfo | null {
  let v = cache.inline.get(t);
  if (v !== undefined) return v;
  v = null;
  if (t.length <= 60) {
    const m = /^(.{1,16}?)\s*[:：]\s*(\S.*)$/.exec(t) ?? /^(\S{1,8})\s+(\S.*)$/.exec(t);
    if (m) v = asLabel(cache, m[1] as string);
  }
  cache.inline.set(t, v);
  return v;
}

// ---------------------------------------------------------------------------------------------
// 嚴格名字形狀（PM 裁定 2：個人頁的顯示名稱）
// ---------------------------------------------------------------------------------------------

const COMPOUND_SURNAMES = ['歐陽', '司馬', '上官', '諸葛', '東方', '皇甫', '尉遲', '公孫', '慕容', '長孫', '夏侯', '令狐', '司徒', '端木', '南宮', '西門', '軒轅', '呼延', '宇文', '澹臺', '張簡', '范姜'];

/** 中文 3 字（常見姓氏＋不在常用詞表）、複姓 4 字，或英文「名 姓」。 */
export function strictNameShape(text: string): boolean {
  const t = nfkc(text);
  if (/^[一-鿿]{3}$/.test(t)) return looksLikeName(t);
  if (/^[一-鿿]{4}$/.test(t)) return COMPOUND_SURNAMES.some((s) => t.startsWith(s));
  return latinFullName(t);
}

// ---------------------------------------------------------------------------------------------
// 偵測
// ---------------------------------------------------------------------------------------------

const TIME_RE =
  /^(?:(?:上午|下午|早上|晚上|中午|凌晨|am|pm)\s*)?\d{1,2}[:：]\d{2}(?:\s*(?:am|pm))?$|^(?:昨天|前天|今天|剛剛|星期[一二三四五六日天]|[週周][一二三四五六日]|\d{1,2}\/\d{1,2}|\d{1,2}月\d{1,2}日|\d+\s*(?:分鐘|小時|天)前|now|yesterday|mon|tue|wed|thu|fri|sat|sun|\d+\s*[mhd])$/i;
const PROFILE_CUE_RE = /^(?:個人資料|個人檔案|個人資訊|基本資料|會員資料|會員中心|帳戶資料|帳號資料|我的帳戶|我的帳號|帳戶設定|帳號設定|profile|myprofile|myaccount|accountsettings|personalinfo|personalinformation|personaldetails|accountinfo)$/;
const PERSONAL_TYPES: ReadonlySet<FieldType> = new Set(['name', 'phone', 'email', 'birthday', 'address', 'id', 'account']);
/** 對話窗格的輸入列（placeholder）。 */
const COMPOSER_RE = /^(?:輸入訊息|傳送訊息|輸入文字|寫訊息|發送訊息|说点什么|message|type a message|write a message|send a message|aa)(?:…|\.\.\.)?$/i;
/** 對話窗格標頭的狀態列（只在畫面上方 30% 認）。 */
const THREAD_STATUS_RE = /^(?:上線中|在線上|正在輸入|最後上線|last seen|typing|\d+\s*(?:位成員|members?\b|人在線|online\b))/i;

export type ScopeCandidateKind = 'field_value' | 'chat_preview' | 'profile_name' | 'own_money';

export type RegionAnalysis = {
  regions: Region[];
  /** 被選成某個欄位的值的框 → 欄位區域 id（masked 與否都記，用來判斷 FORM_* 的歸屬）。 */
  fieldValues: { boxId: string; regionId: string }[];
  /** v1 新候選的框（理由見 SCOPE_REASONS）。 */
  scopeBoxes: { boxId: string; kind: ScopeCandidateKind }[];
  /** v1.4：金融頁判斷的結果和索引（applyScopeV1 的金額正面 OUT 判定、outRegions 用）。 */
  money?: { page: FinancePage; ix: MoneyIx };
  /**
   * v1.5 (c)：後台頁拿掉的金融區域（整頁或摘要區塊）。不給前端（讀不出字的框不因此遮），只給 applyScopeV1 的判斷用，
   * 讓規則遮罩的保留和放行和 v1.4 完全相同。
   */
  financeKeep?: Rect[];
  /** v1.6.1 (i)：只給 judge 的金融判斷（規則的金額遮罩照整頁保留），不算區域、不算聯絡方式的區域 */
  financeJudge?: Rect[];
  /** v1.7a：登入頁（L1–L6） */
  login?: boolean;
  /** v1.7a：登入頁表單外的 OUT 帶狀區域 */
  loginOut?: Rect[];
  /** v1.7a：登入頁上放行的 anywhere 類誤判（驗證碼圖片、公告上的本人的錢），排序 */
  loginRelease?: string[];
  /** v1.7a：登入頁上整框是欄位標籤的框（web 的行片段把「身分證字號 A123456789」整行判成 ID、投影到標籤框），排序 */
  loginLabels?: string[];
  /** v1.7a.1：登入頁密碼欄的帶狀遮罩（見 loginPasswordBands），依 y、x 排序 */
  loginPwBands?: Rect[];
  /** v1.8a 通知 P1：沒收成卡片的通知候選（不加遮、不給前端畫）；裡面 v1.7a.1 已經遮的框照遮（shapeKeep），依 y、x 排序 */
  notifSoft?: Rect[];
  /** v1.7a.1 D-B1：本人帳戶頁（見 detectAccountPage） */
  accountPage?: boolean;
  /** v1.8a 形狀原則：輸入框內容的框（見 inputContent），排序 */
  inputIds?: string[];
  /** v1.8a：算輸入框的欄位區域（登入頁的登入欄位、個資填寫頁的欄位；標籤是選單字的不算），排序 */
  inputRegionIds?: string[];
};

type Draft = { kind: RegionKind; rect: Rect; seeds: string[]; field?: { type: FieldType; masked: boolean }; values?: string[]; scope?: { ids: string[]; kind: ScopeCandidateKind }; labelH?: number };

/** 欄位：標籤框、單框「標籤：值」、證件號碼欄頭下的整欄，以及沒有標籤的輸入框（FORM_* 決定的框，不在任何標籤區域內）。 */
/** 新候選（SCOPE_FIELD_VALUE）：要遮的類型；'other'（職業、性別、部門…）只在個資表單頁（isPiiForm）加，其他頁只保留規則本來的遮（展示用的「狀態：已出貨」不新增遮蔽）。 */
/** v1.2：公司線標籤（客服電話、服務專線、總機…）的欄位在個資表單頁以外不新增候選（使用者 12-17：公司聯絡方式在區域外放行）。 */
const newCands = (type: FieldType, piiForm: boolean, label = ''): boolean => MASKED_TYPES.has(type) && (type !== 'other' || piiForm) && (piiForm || !isCompanyLineLabel(label));

function detectFields(ix: Ix, decisions: ReadonlyMap<string, Decision>, cache: LabelCache, piiForm: boolean, login = false, captchaImages?: Set<string>, labelIds?: Set<string>): Draft[] {
  const { W, H } = ix;
  const out: Draft[] = [];
  const labels: { box: TextBox; info: LabelInfo }[] = [];
  const isLabel = new Set<TextBox>();
  // 頁面標題（字級 ≥ 1.3 × 中位數：「註冊帳號」「帳戶設定」）不是欄位標籤
  const titleFont = 1.3 * ix.medFont;
  for (const b of ix.byY) {
    const text = tx(ix, b);
    if (!text || isPlaceholderText(text) || (titleFont > 0 && b.fontPx >= titleFont)) continue;
    // 12-18（a）：整框是標籤（「Email address」「護照號碼 Passport no.」）先認，不拆成「標籤 值」，否則標籤自己會被當成值遮掉
    // v1.7a D-L3：登入頁專用的帳號標籤（「使用者代號」）
    // v1.8a.1：OCR 讀錯一個字的也算（「使用者代虢」）
    const loginAcct = login && loginAccountLabel(compact(text)) ? { type: 'account' as const, term: compact(text) } : null;
    const whole = loginAcct ?? asLabel(cache, b.text ?? '');
    if (whole) {
      isLabel.add(b);
      labelIds?.add(b.id);
      // v1.7a：登入頁上的說明連結（「忘記使用者代號/密碼？」）不是欄位標籤，右邊的框不是它的值（也不是別的標籤的值）
      // v1.7a.1（PM 12-19）：整框是「建立帳號」這類連結也一樣（中文登入頁右邊的「免費又簡單。探索數千款遊戲…」被當成它的值遮掉）
      if (login && (HELP_LINK_RE.test(compact(text)) || CREATE_ACCOUNT_LINK_RE.test(compact(text)))) continue;
      // v1.7a：登入頁只認登入欄位的標籤（導覽的「信用卡」被認成標籤時，右邊的「存款」「轉帳」會變成它的值被遮；12-18 重現）
      if (login && !LOGIN_FIELD_TYPES.has(whole.type)) continue;
      labels.push({ box: b, info: whole });
      continue;
    }
    const inl = inlineField(cache, text);
    if (inl && !(login && !LOGIN_FIELD_TYPES.has(inl.type))) {
      const masked = MASKED_TYPES.has(inl.type);
      const pad = 0.3 * b.rect.h;
      out.push({ kind: 'field', rect: clampR({ x: b.rect.x - pad, y: b.rect.y - pad, w: b.rect.w + 2 * pad, h: b.rect.h + 2 * pad }, W, H), seeds: [b.id], field: { type: inl.type, masked }, values: [b.id], labelH: Math.max(1, b.rect.h), ...(newCands(inl.type, piiForm, text) ? { scope: { ids: [b.id], kind: 'field_value' as const } } : {}) });
      continue;
    }
  }
  const usable = (o: TextBox): boolean => !isLabel.has(o);
  const xSort = (a: TextBox, b: TextBox): number => a.rect.x - b.rect.x || byIdCmp(a, b);
  for (const { box: lb, info } of labels) {
    const L = lb.rect, h = Math.max(1, L.h);
    const row = rowCands(ix, L).filter((o) => o !== lb && sameRow(o.rect, L));
    const rowLabels = row.filter((o) => isLabel.has(o) && o.rect.x >= right(L) - 0.25 * h);
    // 值的範圍取寬（輸入框常比值長，右端有眼睛、清除圖示）：區域只決定「哪裡可以遮」，要遮什麼還是看規則和讀不讀得出來
    const rightEnd = Math.min(right(L) + 24 * h, W, ...rowLabels.map((o) => o.rect.x));
    // 表格欄頭：正下方 10h 內最近的 3 個左緣對齊的框都不是標籤 → 不是欄位，下方不算值的範圍（標籤在上、輸入框在下的直式表單，對齊的框裡會有下一個標籤）
    const belowBand = bandY(ix, bottom(L) - 0.25 * h, bottom(L) + 10 * h);
    const aligned = belowBand.filter((o) => o !== lb && o.rect.y >= bottom(L) && o.rect.y < bottom(L) + 10 * h && Math.abs(o.rect.x - L.x) <= h).slice(0, 3);
    const column = aligned.length >= 3 && aligned.every((o) => !isLabel.has(o));
    const bx0 = L.x - 0.5 * h, bx1 = L.x + Math.max(L.w, 24 * h);
    const belowLabels = belowBand.filter((o) => o !== lb && isLabel.has(o) && o.rect.y <= bottom(L) + 2.5 * h && xOverlaps(o.rect, bx0, bx1));
    const belowEnd = Math.min(bottom(L) + 2.5 * h, H, ...belowLabels.map((o) => o.rect.y));
    // v1.7a.1：登入頁的下方第二段搜尋範圍（4h，一樣截在下一個標籤）
    const loginBelowEnd = login ? Math.min(bottom(L) + 4 * h, H, ...belowBand.filter((o) => o !== lb && isLabel.has(o) && o.rect.y <= bottom(L) + 4 * h && xOverlaps(o.rect, bx0, bx1)).map((o) => o.rect.y)) : belowEnd;
    // 值：右側同列最近的框起，連續（間距 ≤ 1.5h）的一串；右側沒有 → 下方最近的一列
    const run = (first: TextBox, limitX: number): TextBox[] => {
      const r = rowCands(ix, first.rect).filter((o) => usable(o) && o !== first && sameRow(o.rect, first.rect) && o.rect.x >= first.rect.x && o.rect.x < limitX).sort(xSort);
      const vals = [first];
      for (const o of r) {
        if (o.rect.x - right((vals[vals.length - 1] as TextBox).rect) > 1.5 * h) break;
        vals.push(o);
      }
      return vals;
    };
    let values: TextBox[] = [];
    // v1.7a D-L1（PM 12-18）：登入頁的欄位只框輸入框本身。值（第一串）之後，同一列的下一串如果是讀不出字的框，或不含英數的框
    // （驗證碼圖片、「換一張」、眼睛圖示），區域的右端就截在它的左緣；含英數的框一律當成值的一部分（值被切成兩段時不外露）
    let cutX = Infinity;
    // 驗證碼欄（QA 第 25 頁）：圖片常被 OCR 讀成「0000」這種英數字。驗證碼只有 4–6 個字，打進去的值不會被切成相隔很遠的兩段，
    // 所以第二串不論內容都截掉；第二串是驗證碼形狀（或讀不出字）的框記成驗證碼圖片（judge 在登入頁放行）
    const captcha = login && CAPTCHA_LABEL_RE.test(compact(tx(ix, lb)));
    const trimAfter = (vals: readonly TextBox[], cands: readonly TextBox[]): void => {
      if (!login || !vals.length) return;
      const last = vals[vals.length - 1] as TextBox;
      const next = cands.find((o) => o.rect.x > right(last.rect) && sameRow(o.rect, last.rect) && !vals.includes(o));
      if (!next) return;
      if (captcha) {
        cutX = Math.min(cutX, next.rect.x - 0.25 * h);
        if (captchaImages && (unreadableBox(next) || CAPTCHA_SHAPE_RE.test(compact(next.text ?? '')))) captchaImages.add(next.id);
      } else if (unreadableBox(next) || !/[0-9A-Za-z]/.test(nfkc(next.text ?? ''))) cutX = Math.min(cutX, next.rect.x - 0.25 * h);
    };
    // 驗證碼欄的輸入框還沒填（QA 第 25 頁）：右邊第一個框就是圖片。圖片的樣子：讀不出字，或驗證碼形狀而且高 ≥ 1.4 × 標籤高
    // （打進去的字和標籤差不多高）。遇到就截在它左緣，它和之後的框都不算值；一樣高的圖片分不出來，照舊當成值遮（多遮，不漏）
    const imageLike = (o: TextBox): boolean => unreadableBox(o) || (CAPTCHA_SHAPE_RE.test(compact(o.text ?? '')) && o.rect.h >= 1.4 * h);
    const splitImage = (cands: TextBox[]): TextBox[] => {
      if (!captcha) return cands;
      const k = cands.findIndex(imageLike);
      if (k < 0) return cands;
      const img = cands[k] as TextBox;
      cutX = Math.min(cutX, img.rect.x - 0.25 * h);
      captchaImages?.add(img.id);
      return cands.slice(0, k);
    };
    // 12-18（gate 第 2 輪 b）：表格欄頭的右邊是下一個欄頭（詞庫沒有的「英文名」「等級」「居留期限」），不是值
    // v1.7a.1：登入頁上，或標籤是「用帳戶名稱登入」型（判定不是登入頁時也一樣），同一列右邊的登入介面字（「OR SIGN IN WITH QR」
    // 「或使用 QR 碼登入」：含登入的詞，而且有空白或中文）不是值。d0affb8 不認這種標籤，所以不算放行
    const loginForm = login || signinAccountLabel(compact(tx(ix, lb)));
    const rightCands = column ? [] : row.filter((o) => usable(o) && o.rect.x >= right(L) - 0.25 * h && o.rect.x < rightEnd && !(loginForm && loginUiText(tx(ix, o)))).sort(xSort);
    // placeholder、按鈕字不是值（空欄位）；遇到就停
    const cutPlaceholder = (vals: TextBox[]): TextBox[] => {
      const k = vals.findIndex((v) => isPlaceholderText(tx(ix, v)) || isButtonText(tx(ix, v)));
      return k >= 0 ? vals.slice(0, k) : vals;
    };
    // 下方最近的一列（上緣在 end 之前）。v1.7a.1（PM 12-19 P0，遊戲平台登入頁）：登入頁上 2.5h 內沒有時，再找到 4h：
    // 小字的標籤（全大寫 12px）下面是高的輸入框，框裡的字（密碼圓點）離標籤超過 2.5 個標籤高
    const belowFirst = (pred: (o: TextBox) => boolean): TextBox[] => {
      const find = (end: number) => belowBand.filter((o) => usable(o) && o !== lb && o.rect.y < end && xOverlaps(o.rect, bx0, bx1) && pred(o)).sort((a, b) => a.rect.y - b.rect.y || xSort(a, b));
      const c = find(belowEnd);
      return c.length || !login ? c : find(loginBelowEnd);
    };
    let below = false;
    if (rightCands.length) {
      const keep = splitImage(rightCands);
      if (keep.length) {
        values = run(keep[0] as TextBox, Math.min(rightEnd, cutX));
        trimAfter(values, keep);
      }
      values = cutPlaceholder(values);
      // v1.7a.1（PM 12-19 P0，遊戲平台登入頁）：標籤在上、輸入框在下的版型，同一列右邊遠處另有別的框（「OR SIGN IN WITH QR」）時，
      // 右邊的框被當成值，正下方的帳號沒有算進來。正下方左緣對齊（差 ≤ 3h）的那一列也算值（只會多遮）。驗證碼欄照舊（右邊是圖片的邏輯）。
      // 只在登入頁和「用帳戶名稱登入」型的標籤（PM 12-19：使用者要銀行頁不多遮；所有頁面都適用時，向量裡的個人頁、地址列、第 21 頁的框
      // 都多遮了下一列的標籤）
      if (loginForm && !captcha) {
        const under = belowFirst((o) => o.rect.x >= L.x - h && o.rect.x <= L.x + 3 * h);
        if (under.length) {
          const first = under[0] as TextBox;
          const extra = cutPlaceholder(run(first, bx1)).filter((o) => !values.includes(o));
          if (extra.length) values = [...values, ...extra];
        }
      }
    } else if (!column) {
      const belowCands = belowFirst(() => true);
      if (belowCands.length) {
        const keep = splitImage(belowCands.filter((o) => sameRow(o.rect, (belowCands[0] as TextBox).rect)).sort(xSort));
        if (captcha ? keep.length : true) {
          values = run((captcha ? keep[0] : belowCands[0]) as TextBox, Math.min(bx1, cutX));
          below = true;
          trimAfter(values, keep);
        }
      }
      values = cutPlaceholder(values);
    }
    const rEnd = below ? rightEnd : Math.min(rightEnd, Math.max(right(L), cutX));
    const bEnd = Math.min(bx1, Math.max(bx0, cutX)); // 橫式版面的下方帶也截（高的驗證碼圖片可能伸進下方帶）
    let rect: Rect = column ? L : unionR(L, { x: right(L), y: L.y - 0.3 * h, w: Math.max(0, rEnd - right(L)), h: L.h + 0.6 * h });
    if (!column) rect = unionR(rect, { x: bx0, y: bottom(L), w: bEnd - bx0, h: Math.max(0, belowEnd - bottom(L)) });
    for (const v of values) rect = unionR(rect, v.rect);
    const masked = MASKED_TYPES.has(info.type);
    const ids = values.map((v) => v.id);
    out.push({ kind: 'field', rect: clampR(rect, W, H), seeds: [lb.id], field: { type: info.type, masked }, values: ids, labelH: h, ...(newCands(info.type, piiForm, tx(ix, lb)) && ids.length ? { scope: { ids, kind: 'field_value' as const } } : {}) });
    // 證件號碼欄頭（PM 12-17）：欄頭下方連續（間距 ≤ 3h、最多 40 列）和欄頭 x 範圍重疊的格子整欄算區域（只保留規則的遮，不新增候選）
    if (column && info.type === 'id') {
      const cells = bandY(ix, bottom(L) - 0.25 * h, bottom(L) + 120 * h).filter((o) => o !== lb && xOverlaps(o.rect, L.x - h, right(L) + h));
      let colRect: Rect = L;
      let edge = bottom(L);
      let n = 0;
      for (const c of cells) {
        if (c.rect.y - edge > 3 * h || n >= 40) break;
        if (isLabel.has(c) && asLabel(cache, c.text ?? '')?.type !== 'id') break;
        colRect = unionR(colRect, c.rect);
        edge = Math.max(edge, bottom(c.rect));
        n++;
      }
      if (n) out.push({ kind: 'field', rect: clampR({ x: colRect.x - 0.5 * h, y: colRect.y, w: colRect.w + h, h: colRect.h + 0.3 * h }, W, H), seeds: [lb.id], field: { type: 'id', masked: true }, values: [] });
    }
  }
  // 沒有標籤的輸入框（fail-closed）
  const valueOf = new Set(out.flatMap((d) => d.values ?? []));
  const maskedFieldRegions: Region[] = out.filter((r) => r.field?.masked).map((r, k) => ({ id: String(k), kind: 'field', rect: r.rect, seedBoxIds: [], field: r.field as NonNullable<Draft['field']> }));
  for (const b of ix.byY) {
    const d = decisions.get(b.id);
    if (!d || d.action !== 'mask' || (d.reason !== 'FORM_PAGE_INPUT' && d.reason !== 'FORM_KNOWN_INPUT_FIELD')) continue;
    if (valueOf.has(b.id) || isLabel.has(b) || isButtonText(tx(ix, b)) || isPlaceholderText(tx(ix, b))) continue;
    if (regionOf(b, maskedFieldRegions) !== null) continue;
    out.push({ kind: 'field', rect: b.rect, seeds: [b.id], field: { type: 'unlabeled', masked: true }, values: [b.id] });
    maskedFieldRegions.push({ id: String(maskedFieldRegions.length), kind: 'field', rect: b.rect, seedBoxIds: [], field: { type: 'unlabeled', masked: true } });
  }
  return out;
}

/** 尾端是時間片語的短框（通知標頭：「LINE · 下午 3:12」「範例通訊·剛剛」「wei.447 · 2 分鐘前」）。 */
const NOTIF_HEADER_TAIL_RE = /(?:(?:上午|下午|早上|晚上|中午|凌晨|am|pm)\s*)?\d{1,2}[:：]\d{2}(?:\s*(?:am|pm))?$|(?:剛剛|現在|now|昨天|yesterday|\d+\s*(?:秒|分鐘|分|小時|天)前|\d+\s*(?:sec|min|mins|minutes?|h|hr|hrs|hours?|d|days?)\s*ago)$/i;
const tailTrim = (t: string): string => t.replace(/[.,;)\]」]+$/, '');

/** 通知標頭形狀：短（緊湊 ≤ 24 字）、尾端是時間片語、前面還有非時間的標題（App、網域、帳號、人名）。 */
function headerLikeText(t0: string): boolean {
  const t = tailTrim(t0);
  if (!t || compact(t).length > 24) return false;
  const m = NOTIF_HEADER_TAIL_RE.exec(t);
  if (!m) return false;
  return /[\p{L}]/u.test(t.slice(0, m.index).replace(/(?:上午|下午|早上|晚上|中午|凌晨|am|pm)\s*$/i, ''));
}
/** 群的正上方補標頭用：尾端是時間片語的短框（前面可以沒有標題）。 */
const timeTailed = (t: string): boolean => compact(t).length <= 24 && NOTIF_HEADER_TAIL_RE.test(tailTrim(t));

/**
 * 角落卡片的內文（Nh(3)、Nu(4) 的卡片在 explain 的輸出裡看不出來時的近似）：已遮的框，位置在右側（x ≥ 0.55W、y ≥ 0.03H）或下方
 * （y ≥ 0.6H），往上是左緣對齊（±1h）、行距 ≤ 1h 的連續行（最多 4 行），最上面一行的正上方（間距 ≤ 0.8h、x 重疊）是通知標頭形狀的框；
 * 標頭不能在時間欄裡（上下 4 行內有左緣對齊的另一個標頭形狀的框：聊天清單、表格）。回傳內文、中間的行、標頭那一列的框。
 */
function cornerCardBodies(ix: Ix, decisions: ReadonlyMap<string, Decision>, done: ReadonlySet<string>): string[] {
  const { W, H } = ix;
  const out: string[] = [];
  const corner = (r: Rect): boolean => (r.x >= 0.55 * W && r.y >= 0.03 * H) || r.y >= 0.6 * H;
  const headers = ix.byY.filter((o) => ix.headerLike.get(o));
  if (!headers.length) return out;
  for (const b of ix.byY) {
    if (done.has(b.id) || decisions.get(b.id)?.action !== 'mask' || !corner(b.rect)) continue;
    const h = Math.max(1, b.rect.h);
    const lines: TextBox[] = [b];
    let top = b;
    let head: TextBox | undefined;
    for (let k = 0; k < 4 && !head; k++) {
      const above = bandBottom(ix, top.rect.y - 0.8 * h, top.rect.y + 0.2 * h)
        .filter((o) => o !== top && xOverlaps(o.rect, b.rect.x - 3 * h, right(b.rect)))
        .sort((x, y) => bottom(y.rect) - bottom(x.rect) || x.rect.x - y.rect.x || byIdCmp(x, y));
      head = above.find((o) => ix.headerLike.get(o));
      if (head) break;
      const next = above.find((o) => Math.abs(o.rect.x - b.rect.x) <= h);
      if (!next) break;
      lines.push(next);
      top = next;
    }
    if (!head) continue;
    const hd = head;
    if (headers.some((o) => o !== hd && Math.abs(o.rect.x - hd.rect.x) <= 10 && Math.abs(midY(o.rect) - midY(hd.rect)) < 4 * hd.rect.h)) continue;
    out.push(...lines.map((l) => l.id), hd.id);
    for (const o of rowCands(ix, hd.rect)) if (o !== hd && sameRow(o.rect, hd.rect) && xOverlaps(o.rect, b.rect.x - 3 * h, right(b.rect) + 3 * h)) out.push(o.id);
  }
  return out;
}

/** explain 的頁面分析，加上 AI 科學家要加的 0-diff 欄位（所有被接受的通知卡片的標頭和內文框；還沒有時是 undefined）。 */
export type PageAnalysisV1 = PageAnalysis & { notificationCardBoxIds?: readonly string[] };

/**
 * 通知卡片：種子 = page.notificationBoxIds ∪ page.notificationCardBoxIds ∪ 理由是 NOTIF_TEXT／NOTIF_REGION_TEXT 的框（Nh(3)、Nu(4) 的卡片
 * 不在 notificationBoxIds 裡）∪ 角落卡片的近似，依距離分群；群的正上方 1 行內、尾端是時間片語的短框當標頭補進來。
 * 外接矩形左右外擴 3h、上下 0.75h（12-17 卡片原型）。
 */
function detectNotifCards(ix: Ix, decisions: ReadonlyMap<string, Decision>, page: PageAnalysisV1): Draft[] {
  const { W, H } = ix;
  const ids = new Set([...page.notificationBoxIds, ...(page.notificationCardBoxIds ?? [])]);
  for (const [id, d] of decisions) if (d.action === 'mask' && (d.reason === 'NOTIF_TEXT' || d.reason === 'NOTIF_REGION_TEXT')) ids.add(id);
  // 近似（PM 12-17 同意，notificationCardBoxIds 進來前）：explain 已經遮了、在角落、正上方是通知標頭形狀的框 → 也當種子。
  // 只讓本來就遮的框保持遮（卡片整張遮的範圍除外），不會比 v8.2 少遮
  for (const b of cornerCardBodies(ix, decisions, ids)) ids.add(b);
  const nb = ix.byY.filter((b) => ids.has(b.id));
  if (!nb.length) return [];
  const parent = nb.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i] as number] as number;
    return i;
  };
  // nb 依 y 排序：b 的上緣離 a 的下緣超過 1.2 × maxH 以後，同列和上下相鄰都不可能成立
  for (let i = 0; i < nb.length; i++)
    for (let j = i + 1; j < nb.length; j++) {
      const a = (nb[i] as TextBox).rect, b = (nb[j] as TextBox).rect;
      if (b.y - bottom(a) > 1.2 * ix.maxH) break;
      const h = Math.max(a.h, b.h);
      const rowNear = sameRow(a, b) && Math.max(a.x, b.x) - Math.min(right(a), right(b)) <= 3 * h;
      const colNear = (xOverlaps(a, b.x, right(b)) || Math.abs(a.x - b.x) <= 2 * h) && Math.max(a.y, b.y) - Math.min(bottom(a), bottom(b)) <= 1.2 * h;
      if (rowNear || colNear) parent[find(j)] = find(i);
    }
  const groups = new Map<number, TextBox[]>();
  nb.forEach((b, i) => {
    const g = find(i);
    const arr = groups.get(g);
    if (arr) arr.push(b);
    else groups.set(g, [b]);
  });
  const out: Draft[] = [];
  for (const g0 of groups.values()) {
    const g = g0.slice();
    let bb = g.map((b) => b.rect).reduce(unionR);
    const h = median(g.map((b) => b.rect.h));
    // 標頭：群的正上方（間距 ≤ 0.8h）、和群的 x 範圍重疊、尾端是時間片語的短框，連同它同一列、卡片 x 範圍內的框
    const head = bandBottom(ix, bb.y - 0.8 * h, bb.y + 0.2 * h)
      .filter((o) => !ids.has(o.id) && xOverlaps(o.rect, bb.x - 3 * h, right(bb)) && timeTailed(tx(ix, o)))
      .sort((a, b) => b.rect.y - a.rect.y || a.rect.x - b.rect.x || byIdCmp(a, b))[0];
    if (head) {
      g.push(head);
      for (const o of rowCands(ix, head.rect)) if (o !== head && !ids.has(o.id) && sameRow(o.rect, head.rect) && xOverlaps(o.rect, bb.x - 3 * h, right(bb) + 3 * h)) g.push(o);
      bb = g.map((b) => b.rect).reduce(unionR);
    }
    out.push({ kind: 'notif', rect: clampR({ x: bb.x - 3 * h, y: bb.y - 0.75 * h, w: bb.w + 6 * h, h: bb.h + 1.5 * h }, W, H), seeds: [...new Set(g.map((b) => b.id))].sort() });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// v1.8a 通知卡片 P1（PM 12-19）：只用幾何，不靠 explain 的通知種子
// ---------------------------------------------------------------------------------------------

/** 通知卡片的時間（整框）：時鐘時間、相對時間（「18m ago」「1 小時前」「Just now」「8h」）。日期（「12/18」）、星期不算。 */
const NOTIF_TIME_RE =
  /^(?:(?:(?:上午|下午|早上|晚上|中午|凌晨)\s*)?(?!0[:：])\d{1,2}[:：]\d{2}(?:\s*(?:am|pm))?|\d+\s*(?:s|m|h|d|w|sec|secs|min|mins|minutes?|hr|hrs|hours?|days?|wk|wks|weeks?)(?:\s*ag[o0])?|\d[\dSsOo]*\s*(?:秒|分鐘|分|小時|天|週)前|just\s*now|now|yesterday|today|剛剛|現在|昨天|今天|前天)$/i;
/** 通知的動作列（整框）：卡片下方的按鈕字。購物、表單的按鈕不在裡面（商品卡、表單不能因此變成通知）。 */
const NOTIF_ACTION_RE =
  /^(?:dismiss|reply|mute|archive|view|open|manage|clear|close|snooze|mark\s*as\s*read|call\s*back|message|delete|accept|decline|join|later|remind\s*me|show|details|查看|回覆|回复|靜音|封存|關閉|開啟|打開|管理|清除|稍後提醒|稍後|標示為已讀|標為已讀|已讀|回撥|回電|傳訊息|傳送訊息|發送訊息|撥號|刪除|接受|拒絕|加入|忽略|詳情|檢視)$/i;
/** 通知面板的標題（整框）。「Messages」不在裡面（它常是 App 名稱，也是聊天清單的標題）。 */
const NOTIF_PANEL_RE = /^(?:notifications?|notification\s*cent(?:er|re)|alerts|clear\s*all|通知|通知中心|全部清除|清除全部|(?:還有|另有)\s*\d+\s*則.*|\d+\s*則通知|\d+\s*more\s*notifications?)$/i;

const notifTime = (ix: Ix, b: TextBox): boolean => NOTIF_TIME_RE.test(compactSpaces(digitFixNotif(tx(ix, b))));
const compactSpaces = (t: string): string => t.replace(/\s+/g, ' ').trim();
/** OCR 把數字讀成字母（「3:2O PM」「9h ag0」「下午 B:12」）：只修和數字、冒號相鄰的 O、o、l、I、B。 */
const digitFixNotif = (t: string): string =>
  t.replace(/(?<=\d)[Oo](?=\d|\s*(?:am|pm)?$)|(?<=[:：])[Oo]|[Oo](?=\d)/gi, '0').replace(/(?<=\d)[lI]|[lI](?=\d)/g, '1').replace(/(?<![A-Za-z])B(?=\d?[:：]\d)|(?<=[:：]\d?)B(?![A-Za-z])/g, '8');
/** 通知時間片語出現在框的尾端（不錨定開頭），和 NOTIF_TIME_RE 同一組。 */
const NOTIF_TIME_TAIL_RE = new RegExp(`(?:${NOTIF_TIME_RE.source.slice(1, -1)})$`, 'i');
/** 時間片語出現在框裡任何地方（「上午 12:38 · 線上會議」）：面板欄位的證據。 */
const NOTIF_TIME_ANY_RE = new RegExp(`(?:^|[\\s·•・|｜,，(（])(?:${NOTIF_TIME_RE.source.slice(1, -1)})(?=$|[\\s·•・|｜,，)）])`, 'i');
/**
 * 只給 notifSoft 錨點用（不影響卡片偵測、不加遮）：OCR 把時間裡的數字讀成字母更多種的情況
 * （「S5m」「Zh」「9:S1」「1:3S」「A5m」「l 小時前」「Z 分鐘前」「5:15p」）。小寫 s 不換（秒）。
 */
const softTime = (t: string): boolean => {
  if (t.length > 12) return false;
  const f = t
    .replace(/^[SZzlIGgq|](?=\s*(?:m|h|d|w|min|mins|hr|hrs)(?:\s*ag[o0])?$)/, (c) => SOFT_DIGIT[c] ?? c)
    .replace(/^[A-Za-z](?=\d{1,2}\s*(?:m|h|d|w)$)/, '')
    .replace(/[SZzGgqOoBlI](?=\d)|(?<=[:：])[SZzGgqOoBlI]|(?<=\d)[SZGgqOoBlI](?=\d|[:：]|$)/g, (c) => SOFT_DIGIT[c] ?? c)
    .replace(/[SZzlIGgqOoB|](?=\s*(?:秒|分鐘|分|小時|天|週)前)/g, (c) => SOFT_DIGIT[c] ?? c)
    .replace(/(?<=\d[:：]\d{2})\s*([ap])$/i, ' $1m');
  return f !== t && NOTIF_TIME_RE.test(f);
};
const SOFT_DIGIT: Record<string, string> = { S: '5', Z: '2', z: '2', l: '1', I: '1', '|': '1', G: '6', g: '9', q: '9', O: '0', o: '0', B: '8' };
/** 登出倒數、剩餘時間（「系統將於 09:52 後自動登出」「Session expires in 04:59」）：不是通知時間（QA 第 30 頁）。 */
const COUNTDOWN_RE = /登出|逾時|倒數|剩餘|logout|log\s*out|sign\s*out|session|expire|remaining|\d{1,2}[:：]\d{2}\s*(?:後|later)/i;
/** 句中的相對時間（「starts at 3h ago」「5 分鐘前」「剛剛」）：通知錨點範圍用；時鐘時間、「5 min」這種時長不算。 */
const NOTIF_REL_ANY_RE = /(?:\d[\dSsOo]*\s*(?:s|m|h|d|w|sec|secs|min|mins|minutes?|hr|hrs|hours?|days?|wk|wks|weeks?)\s*ag[o0]\b|\d[\dSsOo]*\s*(?:秒|分鐘|分|小時|天|週)前|\bjust\s*n[o0]w\b|\by[e3][s5]t[e3]rday\b|剛剛|昨天|前天)/i;
/** 「App · 時間」標頭（「Parley • 19m ago」「聊聊 · Yesterday」）：短（緊湊 ≤ 28 字）、尾端是通知時間、前面有字母或中文。 */
function notifHeaderTail(t0: string, strict = true): boolean {
  const t = compactSpaces(digitFixNotif(t0)).replace(/[.,;)\]」]+$/, '');
  if (!t || compact(t).length > 28) return false;
  const m = NOTIF_TIME_TAIL_RE.exec(t);
  if (!m || m.index === 0) return false;
  const pre = t.slice(0, m.index).replace(/(?:上午|下午|早上|晚上|中午|凌晨)\s*$/, '');
  // 「I know」「Order today」不是標頭：前一個字元要是分隔（空白、·、•、|、-），而且中間有分隔符號或時間裡有數字
  if (/[A-Za-z0-9]$/.test(pre)) return false;
  if (!/[·•・|｜\-–—]\s*$/.test(pre) && !/\d/.test(m[0])) return false;
  // PM 12-19 收緊：「9月2日 剛剛」「Sep 12 · 2h」是日期加時間，不是 App 標頭 → 拿掉日期、星期以後要還有字
  return /\p{L}/u.test(strict ? stripDateWords(pre) : pre);
}
/** 日期、星期字（「9月2日」「2026/09/02」「週四」「Sep 12」「Mon」）拿掉；標頭、標題列判斷用。 */
const stripDateWords = (t: string): string =>
  t
    .replace(/\d{1,4}\s*[年月日\/\-.]\s*(?:\d{1,2}\s*[月日]?)?(?:\s*\d{1,2}\s*日?)?/g, ' ')
    .replace(/(?:週|周|星期)[一二三四五六日天]/g, ' ')
    .replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*\d{0,2}\b/gi, ' ')
    .replace(/\b(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*\.?/gi, ' ');
/** 標題列 H 要像標題：拿掉金額、數字、貨幣字和日期以後還有字（「455 元」「NT$ 571」「11:30」不是標題）。 */
const hdTextOk = (t: string): boolean => /\p{L}/u.test(stripDateWords(t.normalize('NFKC')).replace(/NT\$|US\$|HK\$|\$|元|圓|TWD|USD|NTD|HKD|JPY|EUR/gi, '').replace(/[\d\s.,:：%+\-/]/g, ''));
/** 紀錄列（「台中市 · 12月14日」「Chrome · 2026/12/14」）：分隔符號後面是日期，結尾。 */
const ENTRY_DATE_TAIL_RE = /\S\s*[·•・|｜]\s*(?:\d{2,4}\s*[年\/\-.]\s*)?\d{1,2}\s*[月\/\-.]\s*\d{1,2}\s*日?$/;
/** 社群貼文的互動列（「141 likes」「Share」「3 則留言」）：有這種列的不是通知卡片。 */
const SOCIAL_RE = /^(?:\d[\d,.]*\s*[kKmM萬]?\s*)?(?:likes?|comments?|shares?|retweets?|reposts?|replies|views|讚|個讚|則留言|留言|分享|次分享|轉推|觀看次數)$|^(?:like|share|comment|retweet|repost|讚|留言|分享)$/i;

/**
 * 通知卡片（幾何）：錨點是列右側的通知時間框 T；同一列左邊（≤ 32h 內）最左的框是標題列 H（T 本身是「App · 時間」時 H = T）。
 * 往下收左緣對齊（−3h … +2h）、行距 ≤ 1h 的連續列（最多 5 列：標題、內文 1–3 行、動作列），遇到另一個錨點列、大字就停；
 * 正上方 ≤ 0.9h 的短框是 App 標頭（沒有時間的標頭列）。
 * 要有通知的證據才算卡片（聊天清單的一列、Email 收件匣的一列、留言、通話紀錄、商品卡都沒有）：見第二階段的說明。
 * 動作字（Reply、Call back…）單獨不算證據：留言串和通話紀錄每一列都有。explain 的通知種子也不算（它在留言串上也會誤判）。
 */
function detectNotifBlocks(ix: Ix, chatRects: readonly Rect[], soft?: Rect[]): Draft[] {
  const { W, H } = ix;
  const medH = median(ix.boxes.map((b) => b.rect.h).filter((v) => v > 0)) || 1;
  // PM 12-19 收緊：面板標題要自成一列（左右 6 字高內沒有別的字）；工具列、分頁、選單裡的「Alerts」「通知」不算（Email 的收件匣被整個收成卡片）
  const panels = ix.byY.filter((b) => {
    if (!NOTIF_PANEL_RE.test(compactSpaces(tx(ix, b)))) return false;
    const ph = Math.max(1, b.rect.h);
    if (rowCands(ix, b.rect).some((o) => o !== b && sameRow(o.rect, b.rect) && tx(ix, o) !== '' && o.rect.x < right(b.rect) + 6 * ph && right(o.rect) > b.rect.x - 6 * ph)) return false;
    // v1.8a r2（PM 12-19，QA 第 16 頁：帳號設定頁左側選單的「通知」被當成面板標題，整個設定表單變成通知卡片）：
    // 選單項目 = 正上方和正下方都緊接左緣對齊（±1 字高）、高度相近的短字（≤ 8 字、不是時間）；面板標題在欄位的最上面，上面沒有這種兄弟項目
    const sib = (o: TextBox): boolean => o !== b && Math.abs(o.rect.x - b.rect.x) <= ph && Math.abs(o.rect.h - ph) <= 0.35 * ph && [...compact(tx(ix, o))].length >= 1 && [...compact(tx(ix, o))].length <= 8 && !notifTime(ix, o);
    const above = bandBottom(ix, b.rect.y - 1.5 * ph, b.rect.y + 0.1 * ph).some(sib);
    const below = bandY(ix, bottom(b.rect) - 0.1 * ph, bottom(b.rect) + 1.5 * ph).some((o) => o.rect.y >= bottom(b.rect) - 0.1 * ph && sib(o));
    return !(above && below);
  });
  const bigClock = ix.byY.some((b) => b.rect.h >= 2.5 * medH && b.rect.y < 0.45 * H && /^\d{1,2}[:：]\d{2}$/.test(digitFixNotif(tx(ix, b)).replace(/\s+/g, '')));
  const shade = ix.byY.filter((b) => b.rect.y < 0.3 * H && shadeToggle(tx(ix, b))).length >= 2;
  const used = new Set<TextBox>();
  const out: Draft[] = [];
  const cands: NotifCand[] = [];
  // 標頭到時間的最大距離：桌面 32 字高；手機、平板（寬 ≤ 1200）的卡片橫跨整個畫面，時間在最右邊 → 0.95 W
  const hdReach = (h: number): number => (W <= 1200 ? Math.max(32 * h, 0.95 * W) : Math.max(32 * h, 0.4 * W)); // 桌面：小字（11px）的通知卡片寬 ~600px，32 字高不夠
  const tmM = new Map<TextBox, boolean>(), hdM = new Map<TextBox, boolean>();
  const isTm = (b: TextBox): boolean => { let v = tmM.get(b); if (v === undefined) tmM.set(b, (v = notifTime(ix, b))); return v; };
  // isHd（寬）：切列、停止條件用（任何像標頭的列都停）；isHdStrict（嚴）：能當卡片的 App 標頭（拿掉日期、數字以後要有字：「8月25日 02:47」不算）
  const isHd = (b: TextBox): boolean => { let v = hdM.get(b); if (v === undefined) hdM.set(b, (v = ix.headerLike.get(b) === true || notifHeaderTail(tx(ix, b), false))); return v; };
  const isHdStrict = (b: TextBox): boolean => notifHeaderTail(tx(ix, b)) || (ix.headerLike.get(b) === true && hdTextOk(tx(ix, b)));
  const inRect = (b: TextBox, r: Rect): boolean => {
    const cx = b.rect.x + b.rect.w / 2, cy = midY(b.rect);
    return cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h;
  };
  for (const T of ix.byY) {
    if (used.has(T)) continue;
    let headerTail = isHdStrict(T) && !isTm(T); // 只有時間的框（「Just now」「7 小時前」）不是標頭：往左找標頭
    // 「9月2日 剛剛」這種日期加時間：不算 App 標頭（weak：不收成卡片），但照樣當候選的標頭列，讓 notifSoft 接住 v1.7a.1 遮的
    let weak = false;
    if (!headerTail && !isTm(T) && isHd(T)) { headerTail = true; weak = true; }
    if (!headerTail && !isTm(T)) continue;
    const h = Math.max(1, T.rect.h);
    let Hd: TextBox | undefined;
    if (headerTail) Hd = T;
    else {
      Hd = rowCands(ix, T.rect)
        .filter((o) => o !== T && sameRow(o.rect, T.rect) && right(o.rect) <= T.rect.x + 0.5 * h && T.rect.x - o.rect.x <= hdReach(h) && tx(ix, o) !== '' && !isTm(o))
        .sort((a, b) => a.rect.x - b.rect.x || byIdCmp(a, b))[0];
    }
    if (!Hd) continue;
    // PM 12-19 收緊：「455 元」「11:30」不是標題列 → 不收成卡片（weak），但照樣是候選（notifSoft：v1.7a.1 遮的照遮，不能因收緊而多放）
    if (!headerTail && !hdTextOk(tx(ix, Hd))) weak = true;
    const L = Hd.rect.x, R = Math.max(right(T.rect), right(Hd.rect));
    const rowH = Math.max(Hd.rect.h, T.rect.h);
    const anchorRow = (o: TextBox): boolean =>
      rowCands(ix, o.rect).some((k) => k !== o && sameRow(k.rect, o.rect) && k.rect.x > right(o.rect) && k.rect.x <= R + h && (isTm(k) || isHd(k)));
    const rows: TextBox[][] = [];
    let prevBottom = Math.max(bottom(Hd.rect), bottom(T.rect));
    for (let k = 0; k < 5; k++) {
      const next = bandY(ix, prevBottom - 0.3 * rowH, prevBottom + 1.0 * rowH)
        .filter((o) => o.rect.y >= prevBottom - 0.3 * rowH && o.rect.x >= L - 3 * h && o.rect.x <= L + 2 * h && !used.has(o))
        .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || byIdCmp(a, b))[0];
      if (!next || next.rect.h > 1.6 * rowH || (k > 0 && anchorRow(next)) || isHd(next) || isTm(next)) break;
      // 內文常比標頭寬：同一列的框只看起點（在 next 右緣 + 2h 以內），next 本身一定算
      const row = rowCands(ix, next.rect).filter((o) => o === next || (sameRow(o.rect, next.rect) && o.rect.x >= L - 3 * h && o.rect.x <= Math.max(R, right(next.rect)) + 2 * h && !used.has(o)));
      if (k === 0 && anchorRow(next) && !headerTail) break;
      rows.push(row);
      prevBottom = Math.max(...row.map((o) => bottom(o.rect)));
    }
    if (!rows.length) continue;
    const head = bandBottom(ix, Hd.rect.y - 0.9 * rowH, Hd.rect.y + 0.1 * rowH)
      .filter((o) => o !== Hd && !used.has(o) && o.rect.x >= L - 3 * h && right(o.rect) <= R + h && compact(tx(ix, o)).length <= 24 && !notifTime(ix, o) && !NOTIF_PANEL_RE.test(compactSpaces(tx(ix, o))))
      .sort((a, b) => bottom(b.rect) - bottom(a.rect) || a.rect.x - b.rect.x || byIdCmp(a, b))[0];
    const lastRow = rows[rows.length - 1] as TextBox[];
    const action = lastRow.length > 0 && lastRow.every((o) => NOTIF_ACTION_RE.test(compactSpaces(tx(ix, o))));
    const bodyRows = action ? rows.length - 1 : rows.length;
    const threeLevel = (headerTail && bodyRows >= 2) || (!!head && bodyRows >= 1 && head.rect.h <= 1.05 * rowH) || (!headerTail && Hd.rect.h < 0.95 * (rows[0]?.[0]?.rect.h ?? rowH) && bodyRows >= 2);
    const all = [Hd, T, ...(head ? [head] : []), ...rows.flat()];
    for (const o of all) used.add(o);
    const bb = all.map((o) => o.rect).reduce(unionR);
    const inChat = chatRects.some((r) => inRect(Hd as TextBox, r));
    const social = rows.some((r) => r.some((o) => SOCIAL_RE.test(compactSpaces(tx(ix, o)))));
    // v1.8a r2（QA 第 16 頁：帳號設定頁的「最近登入」清單被收成卡片）：內文列裡還有「地點 · 日期」這種紀錄列 → 是一筆筆的紀錄（登入紀錄、活動紀錄）；
    // 同一疊裡只要有一張是紀錄，整疊都不收成卡片（第二階段；照樣是候選，v1.7a.1 遮的照遮）
    const entry = rows.slice(0, bodyRows).some((r) => r.some((o) => ENTRY_DATE_TAIL_RE.test(compactSpaces(tx(ix, o)))));
    cands.push({ all, bb, h, rowH, L, action, threeLevel, inChat, social, weak, nRows: rows.length, entry });
  }
  // 第二階段：同一欄（左緣 ±2h）、上下相鄰（間距 ≤ 4h）的候選串成一疊。
  // 一疊 ≥ 3 張 = 清單（留言串、通話紀錄、聊天、收件匣都長這樣）→ 只認頁面層級的證據：通知面板標題、鎖定畫面的大時鐘、通知欄的快速設定。
  // 一疊 1–2 張 = 浮動通知 → 另外接受「角落 + （App 標頭三層結構或動作列）」。聊天清單裡的列只認頁面層級的證據。
  const stackOf = cands.map((_, i) => i);
  const sf = (i: number): number => {
    while (stackOf[i] !== i) i = stackOf[i] = stackOf[stackOf[i] as number] as number;
    return i;
  };
  for (let i = 0; i < cands.length; i++)
    for (let j = 0; j < cands.length; j++) {
      if (i === j) continue;
      const a = cands[i] as NotifCand, b = cands[j] as NotifCand;
      const hh = Math.max(a.h, b.h);
      if (Math.abs(a.L - b.L) <= 2 * hh && b.bb.y >= a.bb.y && b.bb.y - bottom(a.bb) <= 4 * hh) stackOf[sf(j)] = sf(i);
    }
  const stacks = new Map<number, NotifCand[]>();
  cands.forEach((c, i) => {
    const s = sf(i);
    const arr = stacks.get(s);
    if (arr) arr.push(c);
    else stacks.set(s, [c]);
  });
  const wide = W >= 900;
  for (const st of stacks.values()) {
    const sb = st.map((c) => c.bb).reduce(unionR);
    const hh = median(st.map((c) => c.h)) || 1;
    const panel = panels.some((p) => bottom(p.rect) <= sb.y + 0.5 * hh && xOverlaps(p.rect, sb.x - 4 * hh, right(sb) + 4 * hh) && sb.y - bottom(p.rect) <= 0.6 * H);
    const pageCue = panel || bigClock || shade;
    const corner = wide ? (sb.x >= 0.55 * W && right(sb) >= 0.7 * W) || (sb.y >= 0.6 * H && sb.x >= 0.5 * W) : sb.y <= 0.12 * H && sb.w >= 0.6 * W;
    // 同一疊裡有卡片有通知證據（動作列、App 標頭三層）→ 這疊是通知，聊天偵測誤判成聊天列的也算候選
    const stackEv = st.some((c) => !c.weak && (c.action || c.threeLevel));
    // PM 12-19 收緊：≥ 4 張一樣的卡片（列數相同、高度差 ≤ 15%）、沒有通知證據 = 清單（收件匣、動態、事件紀錄），不收成卡片（照樣進 notifSoft，
    // v1.7a.1 遮的照遮）。鎖定畫面的大時鐘、通知欄的快速設定是頁面層級的證據，不套用。
    const medBb = median(st.map((c) => c.bb.h)) || 1;
    const entryStack = st.some((c) => c.entry);
    const listy = !bigClock && !shade && !stackEv && st.length >= 4 && st.every((c) => c.nRows === (st[0] as NotifCand).nRows && Math.abs(c.bb.h - medBb) <= 0.15 * medBb);
    for (const c of st) {
      const ok = !c.weak && !c.social && !listy && !entryStack && (pageCue || (!c.inChat && st.length <= 2 && corner && (c.threeLevel || c.action)));
      if (!ok) {
        // 沒收成卡片的通知候選（例如 3 張以上的浮動通知、沒有頁面證據）：不加遮，只讓 v1.7a.1 已經遮的框照遮（見 notifSoft）。聊天區域裡的只在有通知證據（動作列、App 標頭三層）時才算（一般聊天列照 chatStrict，由使用者決定）
        if (soft && (!c.inChat || c.action || c.threeLevel || stackEv)) soft.push(clampR({ x: c.bb.x - 0.5 * c.h, y: c.bb.y - 0.5 * c.h, w: c.bb.w + c.h, h: c.bb.h + c.h }, W, H));
        continue;
      }
      const all = c.all.slice();
      // 卡片左側的圖示（讀不出字的小框）一起遮
      for (const o of bandY(ix, c.bb.y - c.rowH, bottom(c.bb))) if (!all.includes(o) && right(o.rect) <= c.bb.x + 0.5 * c.h && c.bb.x - right(o.rect) <= 2 * c.h && o.rect.w <= 3 * c.rowH && (tx(ix, o) === '' || !(o.confidence >= 0.6))) all.push(o);
      const bb = all.map((o) => o.rect).reduce(unionR);
      out.push({ kind: 'notif', rect: clampR({ x: bb.x - 0.5 * c.h, y: bb.y - 0.5 * c.h, w: bb.w + 1.0 * c.h, h: bb.h + 1.0 * c.h }, W, H), seeds: [...new Set(all.map((o) => o.id))].sort() });
    }
  }
  // PM 12-19「範圍內 mask→keep 和部署版比必須是 0」：通知時間錨點附近退回 v1.7a.1 的遮法（notifSoft，不加遮）。
  // 錨點 = 整框是通知時間、像標頭（含「App · 時間」「8月25日 02:47」）或句中有時間片語的框；範圍 = 上 2.5 列、下 5 列，
  // 左邊到手機整個寬度、桌面 0.6 W（通知卡片可能橫跨整個清單）。聊天區域裡只認「App · 時間」標頭（一般聊天列照 chatStrict）。
  if (soft) {
    const zones: Array<{ z: Rect; h: number }> = [];
    // 鎖定畫面（大時鐘 ≥ 1.8 × 中位字高；卡片偵測用 2.5 ×）或通知欄：聊天區域的限制不適用（兩層的通知卡片和聊天列長得一樣）
    const lockLike = bigClock || shade || ix.byY.some((b) => b.rect.h >= 1.8 * medH && b.rect.y < 0.45 * H && /^\d{1,2}[:：]\d{2}$/.test(digitFixNotif(tx(ix, b)).replace(/\s+/g, '')));
    for (const T of ix.byY) {
      const tt = compactSpaces(digitFixNotif(tx(ix, T)));
      // 句中的時間只認相對時間（「3h ago」「19 分鐘前」「剛剛」）：「系統將於 09:52 後自動登出」這種時鐘時間不算（銀行頁的招呼語在旁邊，QA 第 30 頁）。
      const standalone = isTm(T) || isHd(T) || softTime(tt);
      const rel = tt.length <= 80 && NOTIF_REL_ANY_RE.test(tt);
      const h = Math.max(1, T.rect.h);
      // 聊天區域裡（chatStrict 等使用者決定；鎖定畫面的大時鐘、通知欄的快捷開關例外）：一般聊天列（標題＋時間、下一行預覽）不退回；
      // 錨點那一列下面、到下一個時間列之前，同一欄有 ≥ 2 列（App 標頭＋標題＋內文的通知被聊天偵測認成聊天列）才算。
      if (!lockLike && chatRects.some((r) => inRect(T, r)) && !isHdStrict(T)) {
        // 和錨點那一列任何一個框左對齊（時間軸左邊的日期欄也在同一列，不能只看最左邊）
        const xs = [T.rect.x, ...rowCands(ix, T.rect).filter((o) => sameRow(o.rect, T.rect)).map((o) => o.rect.x)];
        let n = 0;
        for (const o of bandY(ix, T.rect.y + 0.5 * h, T.rect.y + 8 * h)) {
          if (o.rect.y <= T.rect.y + 0.5 * h || !xs.some((x) => Math.abs(o.rect.x - x) <= 2 * h)) continue;
          // 下一個項目的標題列：同一列有時間，或右邊隔開 ≥ 4h、和錨點同一欄（左或右對齊 ±2h）的短字（「阿哲 … 星期一」這種沒認出來的時間）
          const head = rowCands(ix, o.rect).some((p) => p !== o && sameRow(p.rect, o.rect) && (isTm(p) || softTime(compactSpaces(digitFixNotif(tx(ix, p))))
            || (p.rect.x - right(o.rect) >= 4 * h && [...tx(ix, p)].length <= 10 && (Math.abs(p.rect.x - T.rect.x) <= 2 * h || Math.abs(right(p.rect) - right(T.rect)) <= 2 * h))));
          if (head || isTm(o)) break;
          n++;
        }
        if (n < 2) continue;
      }
      if (!standalone && !rel) {
        // 句中的時鐘時間（「20:21 與 曾穎 的會議即將開始」）：只退回這一欄（框本身和上下各 2.5 列），不往左延伸（銀行頁「您好，○○ … 系統將於 09:52 後自動登出」）
        if (tt.length <= 80 && NOTIF_TIME_ANY_RE.test(tt) && !COUNTDOWN_RE.test(tt) && T.rect.y >= 0.04 * H) soft.push(clampR({ x: T.rect.x - 2 * h, y: T.rect.y - 2.5 * h, w: T.rect.w + 4 * h, h: 6 * h }, W, H));
        continue;
      }
      const reach = W; // 鎖定畫面、桌面通知中心的卡片橫跨整個寬度（App 名稱在最左、時間在最右）
      const z = clampR({ x: T.rect.x - reach, y: T.rect.y - 6 * h, w: reach + T.rect.w + 2 * h, h: 16 * h }, W, H); // 上 6 列（上一張沒有時間的卡片）、下 10 列（卡片最多 5 列，內文字比時間大）
      soft.push(z);
      zones.push({ z, h });
    }
    // 同一欄上下兩個錨點範圍之間的空隙 ≤ 6 列 → 補起來（兩個認得的時間之間那張卡片的時間沒認出來，例如 OCR 讀錯）
    zones.sort((a, b) => a.z.y - b.z.y || a.z.x - b.z.x);
    zones.forEach((A, i) => {
      const B = zones.slice(i + 1).find((o) => o.z.y > A.z.y + A.z.h && Math.min(A.z.x + A.z.w, o.z.x + o.z.w) > Math.max(A.z.x, o.z.x));
      if (!B) return;
      const top = A.z.y + A.z.h, gap = B.z.y - top;
      const x = Math.max(A.z.x, B.z.x);
      if (gap <= 6 * Math.max(A.h, B.h)) soft.push({ x, y: top, w: Math.min(A.z.x + A.z.w, B.z.x + B.z.w) - x, h: gap });
    });
  }
  // 面板欄位：通知面板標題（「通知中心」「Notifications」）下面同一欄的框（左 −3h、寬到標題列最右的框或 22h），遇到 > 4h 的空白就停；
  // 欄位裡要有時間片語（整框或句中「上午 12:38 · …」）、「App · 時間」標頭或「還有 N 則」。依行距（> 0.9 × 中位字高）切成一張張卡片。
  // 鎖定畫面的卡片常常沒有右側的時間（錨點找不到），只能靠這條。
  for (const P of panels) {
    // 標題才往下找；「Clear all」「還有 8 則」這種不是標題
    if (!/^(?:notifications?|notification\s*cent(?:er|re)|alerts|通知|通知中心)$/i.test(compactSpaces(tx(ix, P)))) continue;
    const ph = Math.max(1, P.rect.h);
    const mates = rowCands(ix, P.rect).filter((o) => o !== P && sameRow(o.rect, P.rect) && o.rect.x > right(P.rect));
    const x0 = P.rect.x - 3 * ph, x1 = Math.max(P.rect.x + 22 * ph, ...mates.map((o) => right(o.rect)));
    const col: TextBox[] = [];
    let last = bottom(P.rect);
    for (const o of bandY(ix, bottom(P.rect) - 0.2 * ph, H)) {
      if (o === P || mates.includes(o) || o.rect.x < x0 || right(o.rect) > x1 + 2 * ph) continue;
      if (o.rect.y - last > 4 * ph) break;
      col.push(o);
      last = Math.max(last, bottom(o.rect));
    }
    if (col.length < 2) continue;
    if (!col.some((o) => isHd(o) || NOTIF_TIME_ANY_RE.test(compactSpaces(digitFixNotif(tx(ix, o)))) || NOTIF_PANEL_RE.test(compactSpaces(tx(ix, o))))) continue;
    const mh = median(col.map((o) => o.rect.h)) || ph;
    let grp: TextBox[] = [];
    let gb = -Infinity;
    const flush = (): void => {
      const g = grp.filter((o) => !NOTIF_PANEL_RE.test(compactSpaces(tx(ix, o))));
      if (g.length) {
        const bb = g.map((o) => o.rect).reduce(unionR);
        out.push({ kind: 'notif', rect: clampR({ x: bb.x - 0.5 * mh, y: bb.y - 0.5 * mh, w: bb.w + mh, h: bb.h + mh }, W, H), seeds: [...new Set(g.map((o) => o.id))].sort() });
      }
      grp = [];
    };
    for (const o of col) {
      if (grp.length && o.rect.y - gb > 0.9 * mh) flush();
      grp.push(o);
      gb = Math.max(gb, bottom(o.rect));
    }
    flush();
  }
  // 鎖定畫面的頁尾「另有 6 則通知」「3 more notifications」：往上收同一欄的框（左緣在頁尾左邊 16h 以內、右緣不超過頁尾右邊 16h、
  // 空白 ≤ 4h），至少 2 個框才算；一樣依行距切成卡片。
  for (const P of panels) {
    if (!/^(?:(?:還有|另有)\s*\d+\s*則.*|\d+\s*則通知|\d+\s*more\s*notifications?)$/i.test(compactSpaces(tx(ix, P)))) continue;
    const ph = Math.max(1, P.rect.h);
    const col: TextBox[] = [];
    let top = P.rect.y;
    for (const o of ix.byY.filter((o) => bottom(o.rect) <= P.rect.y + 0.2 * ph).reverse()) {
      if (W >= 1100 && (o.rect.x < P.rect.x - 16 * ph || right(o.rect) > right(P.rect) + 16 * ph)) continue; // 手機、平板：頁尾置中、卡片靠左 → 整個寬度
      if (top - bottom(o.rect) > 4 * ph) break;
      col.push(o);
      top = Math.min(top, o.rect.y);
    }
    if (col.length < 2) continue;
    col.reverse();
    const mh = median(col.map((o) => o.rect.h)) || ph;
    let grp: TextBox[] = [];
    let gb = -Infinity;
    const flush = (): void => {
      if (grp.length) {
        const bb = grp.map((o) => o.rect).reduce(unionR);
        out.push({ kind: 'notif', rect: clampR({ x: bb.x - 0.5 * mh, y: bb.y - 0.5 * mh, w: bb.w + mh, h: bb.h + mh }, W, H), seeds: [...new Set(grp.map((o) => o.id))].sort() });
      }
      grp = [];
    };
    for (const o of col) {
      if (grp.length && o.rect.y - gb > 0.9 * mh) flush();
      grp.push(o);
      gb = Math.max(gb, bottom(o.rect));
    }
    flush();
  }
  return out;
}
type NotifCand = { all: TextBox[]; bb: Rect; h: number; rowH: number; L: number; action: boolean; threeLevel: boolean; inChat: boolean; social: boolean; weak: boolean; nRows: number; entry: boolean };
/** Android 通知欄頂端的快速設定（整框，或被截成「Do no…」「Batte…」）：≥ 2 個在畫面上方 30% → 通知欄頁。 */
const SHADE_WORDS = ['do not disturb', 'auto-rotate', 'battery saver', 'airplane mode', 'flashlight', 'bluetooth', 'wi-fi', 'hotspot', 'location', 'night light', 'dark theme', '勿擾模式', '自動旋轉', '省電模式', '飛航模式', '手電筒', '藍牙', '行動熱點', '定位'];
function shadeToggle(t0: string): boolean {
  const t = t0.toLowerCase().replace(/[…]+$|\.{2,}$/, '').trim();
  if (t.length < 2) return false;
  return SHADE_WORDS.some((w) => w === t || (t0.trim().match(/[…]|\.{2,}$/) !== null && t.length >= 4 && w.startsWith(t)));
}

/** 聊天清單：每列 = 標題 T、同列右側的時間 K、T 下方左緣對齊的預覽 P；至少 2 列左緣對齊、列距相近（設計 §3.3）。 */
function detectChatRows(ix: Ix, notif: ReadonlySet<string>): Draft[] {
  const { W, H } = ix;
  const isTime = (b: TextBox): boolean => ix.isTime.get(b) === true;
  type Row = { t: TextBox; k: TextBox; p: TextBox };
  const rows: Row[] = [];
  if (!ix.boxes.some(isTime)) return [];
  for (const t of ix.byY) {
    const tt = tx(ix, t);
    if (!tt || tt.length > 24 || isTime(t) || notif.has(t.id)) continue;
    const h = Math.max(1, t.rect.h);
    const k = rowCands(ix, t.rect)
      .filter((o) => o !== t && isTime(o) && sameRow(o.rect, t.rect) && o.rect.x >= right(t.rect) && o.rect.x - right(t.rect) <= 25 * h)
      .sort((a, b) => a.rect.x - b.rect.x || byIdCmp(a, b))[0];
    if (!k) continue;
    const p = bandY(ix, bottom(t.rect) - 0.2 * h, bottom(t.rect) + 1.6 * h)
      .filter((o) => o !== t && o !== k && !isTime(o) && tx(ix, o).length >= 2 && Math.abs(o.rect.x - t.rect.x) <= h)
      .sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || byIdCmp(a, b))[0];
    if (!p) continue;
    rows.push({ t, k, p });
  }
  // 依 T 的左緣分欄，欄內依 y 排序，找列距相近（最大 ÷ 最小 ≤ 1.6）的連續段，長度 ≥ 2 才算清單
  rows.sort((a, b) => a.t.rect.x - b.t.rect.x || a.t.rect.y - b.t.rect.y || byIdCmp(a.t, b.t));
  const cols: Row[][] = [];
  for (const r of rows) {
    const c = cols.find((cc) => Math.abs((cc[0] as Row).t.rect.x - r.t.rect.x) <= r.t.rect.h);
    if (c) c.push(r);
    else cols.push([r]);
  }
  const chosen: Row[] = [];
  const threads: Draft[] = [];
  for (const c of cols) {
    c.sort((a, b) => a.t.rect.y - b.t.rect.y || byIdCmp(a.t, b.t));
    let s = 0;
    while (s < c.length - 1) {
      let e = s + 1;
      let lo = Infinity, hi = 0;
      while (e < c.length) {
        const pitch = (c[e] as Row).t.rect.y - (c[e - 1] as Row).t.rect.y;
        const nlo = Math.min(lo, pitch), nhi = Math.max(hi, pitch);
        if (pitch <= 0 || nhi / nlo > 1.6 || (c[e] as Row).t.rect.y < bottom((c[e - 1] as Row).p.rect)) break;
        lo = nlo, hi = nhi, e++;
      }
      if (e - s >= 2) {
        const seg = c.slice(s, e);
        // 12-18（gate 第 2 輪 d）：≥ 3 列而且 ≥ 60% 的發送者相同 → 是同一個人的對話串（客服對話、簡訊對話），不是聊天清單：
        // 對話窗格（不放行 v8.2 的遮），不加預覽候選（整個氣泡遮是 v1.1）
        const names = new Map<string, number>();
        for (const r of seg) names.set(compact(tx(ix, r.t)), (names.get(compact(tx(ix, r.t))) ?? 0) + 1);
        const top = Math.max(...names.values());
        if (seg.length >= 3 && top >= 0.6 * seg.length) {
          const x0 = Math.min(...seg.map((r) => r.t.rect.x - 4 * Math.max(1, r.t.rect.h)));
          threads.push({ kind: 'conversation', rect: clampR({ x: x0, y: 0, w: W - x0, h: H }, W, H), seeds: seg.map((r) => r.t.id).sort() });
        } else chosen.push(...seg);
      }
      s = e > s + 1 ? e : s + 1;
    }
  }
  return [...chosen.map((r) => {
    const pad = 0.2 * r.t.rect.h;
    const rect = unionR(unionR(r.t.rect, r.k.rect), r.p.rect);
    return { kind: 'chat' as const, rect: clampR({ x: rect.x - pad, y: rect.y - pad, w: rect.w + 2 * pad, h: rect.h + 2 * pad }, W, H), seeds: [r.t.id, r.p.id], scope: { ids: [r.p.id], kind: 'chat_preview' as const } };
  }), ...threads];
}

/**
 * 個人資料區（PM 裁定 2；PM 12-17 gate 第 1 輪核准不需要標題）。錨點是下面兩種之一：
 * 1. 個人頁標題（「個人資料」「My account」…）；
 * 2. 大字（≥ 1.15 × 中位數字級）而且通過嚴格名字形狀的顯示名稱（員工、客戶抽屜、聯絡人頁）。
 * 錨點下方 30 個錨點字高內、水平 20 個錨點字高內，至少 2 個個人欄位（姓名、電話、email、生日、地址、證號、帳號）→ 錨點和那些欄位的
 * 標籤、值的外接矩形（左右外擴 1h、上方延伸 4h、下方 1h）是 profile 區域；裡面通過嚴格名字形狀的大字 → SCOPE_PROFILE_NAME。
 */
function detectProfile(ix: Ix, fields: readonly Draft[]): Draft[] {
  const { W, H } = ix;
  const personal = fields.filter((f) => f.field?.masked && PERSONAL_TYPES.has(f.field.type) && f.labelH !== undefined);
  if (personal.length < 1) return [];
  const byId = new Map(ix.boxes.map((b) => [b.id, b]));
  const inField = new Set(fields.flatMap((f) => [...f.seeds, ...(f.values ?? [])]));
  const bigName = (b: TextBox): boolean => b.fontPx >= 1.15 * ix.medFont && strictNameShape(tx(ix, b));
  const anchors = ix.byY.filter((b) => PROFILE_CUE_RE.test(compact(tx(ix, b))) || (!inField.has(b.id) && bigName(b)));
  const out: Draft[] = [];
  const used = new Set<Draft>();
  for (const a of anchors) {
    const ah = Math.max(1, a.rect.h);
    const near = personal.filter((f) => {
      if (used.has(f)) return false;
      const lb = byId.get(f.seeds[0] as string) as TextBox;
      return lb.rect.y >= a.rect.y - 2 * ah && lb.rect.y <= bottom(a.rect) + 30 * ah && Math.abs(lb.rect.x - a.rect.x) <= 20 * ah;
    });
    // 12-18（gate 第 2 輪 c）：聯絡人詳細頁只有一個認得的欄位（「mobile」，其他是 home、spouse、handle）。大字姓名正下方
    // （8 個錨點字高內、左緣差 ≤ 2 個字高）緊接著電話或 email 欄位，也算 profile
    const contact = near.length === 1 && bigName(a) && (near[0]?.field?.type === 'phone' || near[0]?.field?.type === 'email') && (() => {
      const lb = byId.get(near[0]?.seeds[0] as string) as TextBox;
      return lb.rect.y >= bottom(a.rect) && lb.rect.y <= bottom(a.rect) + 8 * ah && Math.abs(lb.rect.x - a.rect.x) <= 2 * ah;
    })();
    if (near.length < 2 && !contact) continue;
    for (const f of near) used.add(f);
    let rect = a.rect;
    // 標籤和值的框（不用欄位區域：它往右延伸 24h，會把旁邊的內容包進來）
    for (const f of near) for (const id of [...f.seeds, ...(f.values ?? [])]) {
      const b = byId.get(id);
      if (b) rect = unionR(rect, b.rect);
    }
    // 12-18（c）：往下延伸到錨點那一欄的連續內容（左緣差 ≤ 2 個字高、間距 ≤ 3 個字高、最多 30 個錨點字高）：詞庫沒有的欄位
    // （spouse、handle）也在面板裡。區域只保留規則本來的遮，不新增候選，所以延伸只會少放行
    {
      let edge = bottom(rect);
      for (const b of bandY(ix, edge - ah, bottom(a.rect) + 30 * ah)) {
        if (b.rect.y < edge - ah || Math.abs(b.rect.x - a.rect.x) > 2 * ah) continue;
        if (b.rect.y - edge > 3 * ah) break;
        rect = unionR(rect, b.rect);
        edge = Math.max(edge, bottom(b.rect));
      }
    }
    rect = clampR({ x: rect.x - ah, y: rect.y - 4 * ah, w: rect.w + 2 * ah, h: rect.h + 4 * ah + ah }, W, H);
    const names = bandY(ix, rect.y - ix.maxH, bottom(rect)).filter((b) => {
      if (inField.has(b.id)) return false;
      const cx = midX(b.rect), cy = midY(b.rect);
      return cx >= rect.x && cx <= right(rect) && cy >= rect.y && cy <= bottom(rect) && bigName(b);
    });
    out.push({ kind: 'profile', rect, seeds: [a.id], ...(names.length ? { scope: { ids: names.map((b) => b.id).sort(), kind: 'profile_name' as const } } : {}) });
  }
  return out;
}

/**
 * 對話窗格（PM 12-17：對話視窗裡不放行任何 v8.2 的遮蔽）。線索：畫面下半部的輸入列 placeholder（「輸入訊息」「Type a message」「Aa」），
 * 或畫面上方 30% 的對話狀態列（「上線中」「last seen」「12 位成員」）。窗格 = 線索左緣往左 4h 到影格右緣、整個影格高（分欄的聊天 App 對話在右邊）。
 * 不產生候選（整個氣泡遮是 v1.1）。
 */
function detectConversation(ix: Ix): Draft[] {
  const { W, H } = ix;
  const cues = ix.byY.filter((b) => {
    const t = tx(ix, b);
    if (t.length > 24) return false;
    return (b.rect.y >= 0.5 * H && COMPOSER_RE.test(t)) || (b.rect.y < 0.3 * H && THREAD_STATUS_RE.test(t));
  });
  if (!cues.length) return [];
  const x0 = Math.min(...cues.map((c) => c.rect.x - 4 * Math.max(1, c.rect.h)));
  return [{ kind: 'conversation', rect: clampR({ x: x0, y: 0, w: W - x0, h: H }, W, H), seeds: cues.map((c) => c.id).sort() }];
}

// ---------------------------------------------------------------------------------------------
// v1.7a 登入頁（使用者 12-18：登入頁只遮身分證字號、使用者代號、密碼、圖形驗證碼的輸入框；設計 core/login/LOGIN-DESIGN.md §2、§8）
// ---------------------------------------------------------------------------------------------

/** L1 密碼欄的標籤（整框，緊湊形式）。「忘記密碼」「確認密碼」不算。 */
const LOGIN_PW_RE = /^(?:登入|使用者|網銀|網路銀行|會員|交易)?密碼$|^(?:password|passcode|pin|pincode)$/;
/** L2 登入按鈕或標題（整框，緊湊形式）。「上次登入時間」「登出」不算。 */
const LOGIN_CUE_RE = /^(?:立即|會員|網銀|網路銀行|個人網路銀行|個人網銀|企業網銀|帳戶)?(?:登入|登錄)(?:網銀|網路銀行|會員)?$|^(?:login|signin|logon)$/;
const LOGOUT_RE = /^(?:登出|logout|signout|logoff)$/;
/** L5 註冊或改密碼頁的線索（包含比對）。 */
const LOGIN_NOT_RE = /確認密碼|再次輸入密碼|重新輸入密碼|新密碼|舊密碼|原密碼|變更密碼|修改密碼|confirmpassword|newpassword|currentpassword|repeatpassword/;
/** L3 帳戶檢視的詞（QA 12-18：不含活存、定存這類產品名稱）。同一框有行銷字就不算。 */
const ACCOUNT_VIEW_RE = /帳戶總覽|我的帳戶|存款總覽|資產總覽|我的資產|可用餘額|帳戶餘額|錢包餘額|交易明細|交易紀錄|交易記錄|近期交易|本期應繳|我的訂單|購買紀錄|消費紀錄|myaccounts|accountsummary|availablebalance|accountbalance|walletbalance|transactionhistory|recenttransactions/;
const MARKETING_RE = /[%％]|最高|利率|年息|優惠|加碼|享|送|回饋|活動|專案|限時|立即|申辦|了解更多|點我|免費/;
/** QA 第 25 頁（12-18）：公告列表（「定存利率牌告」「客服專線維護時段」、日期）被規則判成 BALANCE_LABEL_INLINE。這種語境不是本人的錢。 */
const ANNOUNCE_RE = /牌告|公告|維護|時段|服務時間|暫停|異動|最新消息|注意事項|說明|通知|辦法|利率|匯率/;
const DATE_ONLY_RE = /^(?:(?:19|20)\d{2}\s?[\/\-.年]\s?\d{1,2}\s?[\/\-.月]\s?\d{1,2}日?|\d{1,2}\/\d{1,2})(?:\s*\d{1,2}:\d{2})?(?:\s*(?:[~～\-–至]|\(|（).*)?$/;
/** 登入頁上，規則判成本人的錢、但其實是行銷、公告或日期的框。 */
/** 公告、行銷字裡如果有這些詞，可能真的是本人的錢（「通知：您的帳戶餘額 NT$ 52,310」）→ 不算誤判，照 v1.6.1 判斷。 */
const OWN_WORD_RE = /餘額|結餘|可用|您的|你的|本人|帳戶|帳號|戶名/;
/** 只有點數或哩程的框（QA 第 25 頁：橫幅「再送 500 點」被切成「500點」，判成 UNLABELED_HERO_AMOUNT）：不是錢。 */
const POINTS_ONLY_RE = /^[+＋]?\s*[\d,，.]+\s*(?:點|点|pts?|points?|哩程|里程|miles?)$/i;
const ownMoneyMisfire = (text: string): boolean => {
  const t = nfkc(text);
  return DATE_ONLY_RE.test(t) || POINTS_ONLY_RE.test(t) || ((MARKETING_RE.test(t) || ANNOUNCE_RE.test(t)) && !OWN_WORD_RE.test(t));
};
/** PM 12-18：整框完全是欄位標籤才放行；有任何值的字元（數字、@）就照遮（「驗證碼(4碼)」也照遮）。 */
const LABEL_VALUE_CHAR_RE = /[0-9０-９@＠]/;
/** 驗證碼欄的標籤（D-L1：輸入框右邊的圖片）。 */
const CAPTCHA_LABEL_RE = /驗證碼|檢查碼|認證碼|captcha|verificationcode|securitycode/;
/** 驗證碼圖片被 OCR 讀成的樣子（QA 第 25 頁：「0000」）：3–8 個英數字，沒有其他字。 */
const CAPTCHA_SHAPE_RE = /^[0-9a-z]{3,8}$/;
/**
 * 說明連結（「忘記使用者代號/密碼？」「Forgot password?」）：詞庫認得裡面的「使用者代號」「密碼」，但它不是欄位標籤。
 * QA 第 22 頁（12-18）：它被算成第 6、7 個標籤，L5（標籤 > 5）讓整頁不算登入頁。
 */
const HELP_LINK_RE = /忘記|forgot|[?？]$/;
/**
 * v1.7a.1（PM 12-19）：登入頁上的「建立帳號」連結（整框，緊湊形式；後面接值的「建立帳號 abc123」不算）。詞庫認得裡面的「帳號」，
 * 拿掉後剩「建立」2 個字 → 被當成帳號標籤。只在 detectFields 的登入頁分支用；L5 的標籤數照舊（登入頁判定不變）。
 */
const CREATE_ACCOUNT_LINK_RE = /^(?:建立|註冊|申請|開立|创建|注册)(?:新|免費|免费)?(?:帳號|帳戶|账号|账户)$|^(?:create|open|register)(?:an|a|your)?(?:new|free)?account$/;
/** v1.7a.1：登入頁的介面字（不是使用者打的值）：含登入的詞，而且有空白或中文（帳號不會有空白或中文）。 */
const LOGIN_UI_WORD_RE = /signin|login|logon|登入|登錄|登录/;
const loginUiText = (t: string): boolean => LOGIN_UI_WORD_RE.test(compact(t)) && /\s|\p{Script=Han}/u.test(nfkc(t));
/** 冒號結尾（標籤的樣子）：L5 用它分開導覽字和 other 類的欄位標籤。 */
const LABEL_COLON_RE = /[:：]\s*$/;
/** L3：規則判成本人的錢的遮罩。 */
const OWN_MONEY_REASONS: ReadonlySet<string> = new Set(['BALANCE_LABEL_INLINE', 'BALANCE_LABEL_ADJ', 'AVAILABLE_CREDIT', 'UNLABELED_ACCOUNT_CARD', 'UNLABELED_HERO_AMOUNT', 'BALANCE_COLUMN_HEADER']);
/** 登入頁的欄位類型（身分證、使用者代號或帳號、密碼和驗證碼、手機、email、生日、卡號）。 */
const LOGIN_FIELD_TYPES: ReadonlySet<FieldType> = new Set(['id', 'account', 'password', 'phone', 'email', 'birthday', 'card']);
/** 登入頁專用的帳號標籤（D-L3：只在登入頁生效；「代號」單獨出現時常不是個資）。 */
const LOGIN_ACCOUNT_LABEL_RE = /^(?:使用者|用戶|登入|網銀|會員)代號$|^使用者名稱$|^(?:usercode|username|loginid)$/;
/** 登入頁專用的帳號標籤（緊湊形式），含 OCR 讀錯一個字的（v1.8a.1，「使用者代虢」）。 */
export const loginAccountLabel = (sc: string): boolean => LOGIN_ACCOUNT_LABEL_RE.test(sc) || nearLabel(sc, LOGIN_ACCOUNT_CANON);

// ---------------------------------------------------------------------------------------------
// v1.7a.1 D-B1 本人帳戶頁（使用者 12-19：餘額查詢頁只遮帳號和那幾個餘額金額，logo、選單、功能、注意事項都不遮；QA 第 28 頁）
// ---------------------------------------------------------------------------------------------

/** 帳號格式的規則遮罩。 */
const ACCOUNT_FORMAT_REASONS: ReadonlySet<string> = new Set(['ACCOUNT_PATTERN', 'ACCOUNT_LONG_DIGITS', 'ACCOUNT_MASKED']);

/** 拿掉分隔符號（空白、千分位、小數點、連字號、括號）後有 ≥ n 個連續數字。 */
export function hasDigitRun(text: string, n: number): boolean {
  return new RegExp(`\\d{${n},}`).test(nfkc(text).replace(/[\s,，.．\-–—()（）]/g, ''));
}

/**
 * 本人帳戶頁（強證據，全部成立）：不是登入頁、沒有對話窗格；帳戶檢視的詞（帳戶總覽、可用餘額…，非行銷）；規則遮了 ≥ 1 個帳號格式、
 * ≥ 2 個餘額欄的金額（BALANCE_COLUMN_HEADER）；不是後台、第三方、商店、購物車、報價、商品頁、人名表（規則遮的人名 < 2）。
 * 任何一條不成立 → 照 v1.7a（fail-closed）。
 */
function detectAccountPage(ix: Ix, decisions: ReadonlyMap<string, Decision>, fin: FinancePage, names: ReadonlySet<string>): boolean {
  if (fin.admin || fin.backOffice || fin.storePage || fin.cartOnly || fin.people || fin.quote || fin.productPage) return false;
  if (names.size >= 2) return false;
  if (!accountViewCue(ix)) return false;
  let acct = 0, bal = 0;
  for (const d of decisions.values()) {
    if (d.action !== 'mask') continue;
    if (ACCOUNT_FORMAT_REASONS.has(d.reason)) acct++;
    else if (d.reason === 'BALANCE_COLUMN_HEADER') bal++;
  }
  return acct >= 1 && bal >= 2;
}

/** 帳戶檢視的詞（非行銷語境）：L3 和 v1.7a 的「強證據」共用。 */
function accountViewCue(ix: Ix): boolean {
  return ix.byY.some((b) => {
    const c = compact(tx(ix, b));
    return c.length > 0 && c.length <= 12 && ACCOUNT_VIEW_RE.test(c) && !MARKETING_RE.test(nfkc(b.text ?? ''));
  });
}

/** L1–L6 全部成立才是登入頁；任何一條不成立 → 照 v1.6.1（fail-closed）。 */
function detectLoginPage(ix: Ix, decisions: ReadonlyMap<string, Decision>, cache: LabelCache, fin: FinancePage, convo: number): boolean {
  if (convo > 0) return false; // L6
  let pw = false, cue = false, labels = 0;
  for (const b of ix.byY) {
    const c = compact(tx(ix, b));
    if (!c) continue;
    if (LOGOUT_RE.test(c) || LOGIN_NOT_RE.test(c)) return false; // L4、L5
    if (c.length <= 10 && LOGIN_PW_RE.test(c)) pw = true;
    if (c.length <= 10 && LOGIN_CUE_RE.test(c)) cue = true;
    if (c.length <= 12) {
      const l = asLabel(cache, b.text ?? '');
      if (l) {
        if (l.type === 'name' || l.type === 'address') return false; // L5：註冊頁、KYC
        // L5 的標籤數：有類型的欄位標籤，加上冒號結尾的 other 標籤（「車牌：」「會議號碼：」）。
        // 不算：沒有冒號的 other（導覽的「信用卡」「信用卡優惠」，QA 第 22 頁 12-18 算成 7 個）和說明連結。
        // gate35（12-18 22:5x）：只算有類型的會讓 z3_modal 的混合彈窗（「Log in」+「Password:」+ 兩個「License plate:」）變成登入頁，車牌被放行
        if (!HELP_LINK_RE.test(c) && (l.type !== 'other' || LABEL_COLON_RE.test(b.text ?? ''))) labels++;
      }
    }
  }
  const textOf = new Map(ix.boxes.map((b) => [b.id, b.text ?? '']));
  for (const d of decisions.values()) {
    if (d.action !== 'mask') continue;
    // L3：本人的錢的規則遮罩（公告、行銷字、日期上的誤判不算，QA 第 25 頁）
    if (OWN_MONEY_REASONS.has(d.reason) && !ownMoneyMisfire(textOf.get(d.boxId) ?? '')) return false;
    if (d.reason === 'PASSWORD_DOTS' || d.reason === 'PASSWORD_LABEL_ADJ') pw = true;
  }
  if (!pw || !cue || labels > 5) return false; // L1、L2、L5
  // L3：帳戶檢視的詞、摘要區塊、購物車和結帳頁
  return !accountViewCue(ix) && fin.blocksOrig.length === 0 && !fin.cartOnly;
}

/** 密碼圓點被讀成的字（「••••」「****」「……」）。 */
const PW_DOTS_TEXT_RE = /^[•●∙·⋅◦*＊.…]+$/;

/**
 * v1.7a.1（PM 12-19，QA 第 27 頁）：登入頁密碼欄的帶狀遮罩。密碼圓點的偵測框常常只有一部分（22×7，只蓋到右半邊的圓點，左半邊露出），
 * 而且 rec 是空字串，規則的 PASSWORD_LABEL_ADJ 不認它。值框讀不出來或是圓點字時，遮罩改成整條：
 * - 左緣：標籤在上的版型（值在標籤下方）到標籤左緣（輸入框和標籤左對齊）；標籤在左的版型到標籤右緣（不遮標籤）；
 * - 右緣：值框右緣再加 1.5 個標籤高；上下：值框各加 0.3 個標籤高。
 * 驗證碼欄不做（右邊是圖片）。只會多遮。
 * 輸出：applyScopeV1 把它接在 notifCards 後面（id login-pw#k），**暫時借用** web 的 cardMasks「整個矩形照畫」通道（PM 12-19 同意）；
 * 探針的 cards 計數會多算、遮罩來源標成 notif。v1.7b 由前端改成 ScopeResult 的獨立欄位。
 */
function loginPasswordBands(fields: readonly Draft[], byId: ReadonlyMap<string, TextBox>, W: number, H: number): Rect[] {
  const out: Rect[] = [];
  for (const f of fields) {
    if (f.field?.type !== 'password' || !f.values?.length || f.labelH === undefined) continue;
    const lb = byId.get(f.seeds[0] as string);
    if (!lb || CAPTCHA_LABEL_RE.test(compact(lb.text ?? ''))) continue;
    const vals = f.values.map((id) => byId.get(id)).filter((v): v is TextBox => !!v && (unreadableBox(v) || PW_DOTS_TEXT_RE.test(nfkc(v.text ?? '').replace(/\s+/g, ''))));
    if (!vals.length) continue;
    const h = f.labelH;
    let v = vals[0] as TextBox;
    let r = v.rect;
    for (v of vals.slice(1)) r = unionR(r, v.rect);
    const belowLabel = r.y >= bottom(lb.rect) - 0.25 * h;
    const x0 = belowLabel ? Math.min(lb.rect.x, r.x) : Math.min(r.x, right(lb.rect) + 0.25 * h);
    const band = clampR({ x: x0, y: r.y - 0.3 * h, w: right(r) + 1.5 * h - x0, h: r.h + 0.6 * h }, W, H);
    if (band.w > 0 && band.h > 0) out.push(band);
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}

/** 讀不出字的框（和前端 apps/web/src/sender/unreadable.ts 相同：空字串或信心 < 0.6）。 */
export const unreadableBox = (b: TextBox): boolean => (b.text ?? '').trim() === '' || !(b.confidence >= 0.6);

/** 登入頁的 OUT 區域：表單外框 F（登入欄位區域的聯集，四周加 1 個字高）以外的四條帶狀區域。沒有欄位 → 沒有 OUT（fail-closed）。 */
export function loginOutBands(fields: readonly Rect[], W: number, H: number, pad: number): Rect[] {
  if (!fields.length) return [];
  let F = fields[0] as Rect;
  for (const r of fields.slice(1)) F = unionR(F, r);
  F = clampR({ x: F.x - pad, y: F.y - pad, w: F.w + 2 * pad, h: F.h + 2 * pad }, W, H);
  const out: Rect[] = [];
  if (F.y > 0) out.push({ x: 0, y: 0, w: W, h: F.y });
  if (bottom(F) < H) out.push({ x: 0, y: bottom(F), w: W, h: H - bottom(F) });
  if (F.x > 0) out.push({ x: 0, y: F.y, w: F.x, h: F.h });
  if (right(F) < W) out.push({ x: right(F), y: F.y, w: W - right(F), h: F.h });
  return out;
}

// ---------------------------------------------------------------------------------------------
// v1.8a 形狀原則的輸入框內容（使用者 12-19「人名也不用遮」；PM 核准：輸入框三條路的 ①②，③ 在 profile-v1.ts）
// ---------------------------------------------------------------------------------------------

/**
 * 選單、連結、功能項目的結尾詞（PM 12-19 核准的 10 個，加上 QA 第 30 頁的「評估」）：「基金業務通訊地址/電話異動」「線上信託開戶申請」
 * 「投資風險屬性評估」不是欄位，也不是值。
 */
export const MENU_SUFFIX_RE = /(?:查詢|申請|變更|異動|設定|申購|贖回|轉換|服務|專區|評估)$/;
/** 連結開頭的箭頭（QA 第 30 頁：「〉配息紀錄查詢」）。 */
const LINK_ARROW_RE = /^[〉›>»▸▶►＞→]/;
/** v1.8a：連結的樣子：開頭是連結箭頭，或結尾是選單詞。 */
export function linkLike(text: string): boolean {
  const t = nfkc(text);
  return LINK_ARROW_RE.test(t) || MENU_SUFFIX_RE.test(compact(t));
}
/** 登入頁的勾選框文字（AI 科學家 12-19：「Remember me」「記住我」被當成密碼的值）。 */
const LOGIN_CHECKBOX_RE = /^(?:rememberme|keepmesignedin|keepmeloggedin|staysignedin|記住我|記住帳號|記住使用者代號|保持登入|自動登入)$/;

/**
 * ① 登入欄位的值要像打進去的值：讀不出字、密碼圓點，或 ≥ 2 個字、沒有中文、最多一個空白（OCR 偶爾在長帳號中間插空白）、
 * 有英數字的一段字，而且不是勾選框文字（「Remember me」）、登入介面字（「OR SIGN IN WITH QR」）。「√」這種單一符號不算。
 */
function typedLoginValue(b: TextBox): boolean {
  if (unreadableBox(b)) return true;
  const t = nfkc(b.text ?? '');
  if (PW_DOTS_TEXT_RE.test(t.replace(/\s+/g, ''))) return true;
  if (t.length < 2 || /\p{Script=Han}/u.test(t) || (t.match(/\s+/g)?.length ?? 0) > 1 || !/[0-9A-Za-z]/.test(t)) return false;
  return !LOGIN_CHECKBOX_RE.test(compact(t)) && !loginUiText(t);
}

/** ② 個資填寫頁的值：不是選單字、按鈕字、placeholder。讀不出字的框算（OCR 讀不出的小字 autofill）。v1.8a.1 的 inputRects 也用這個條件。 */
export function formInputValue(b: TextBox): boolean {
  const t = b.text ?? '';
  return !linkLike(t) && !isButtonText(t) && !isPlaceholderText(t);
}

/**
 * 輸入框內容（v1.8a，不靠前端的框線偵測；v1.8b 會加上前端的 inputRects）：
 * ① 登入頁（L1–L6）：登入欄位（detectFields 的登入頁分支只造登入欄位類型，加上沒有標籤的 FORM_*）的值，要像打進去的值。
 * ② 個資填寫頁（formLike：isPiiForm 而且規則遮了 FORM_*；D-B1 本人帳戶頁不算）：要遮的欄位的值和規則的 FORM_*，選單字、按鈕、placeholder 除外。
 * 標籤是選單字（「通訊地址變更」）的欄位不算輸入框。其他頁面（展示頁、選單、個人頁）的欄位區域都不算：它們只是「旁邊有像標籤的字」。
 */
function inputContent(regions: readonly Region[], fieldValues: RegionAnalysis['fieldValues'], decisions: readonly Decision[], byId: ReadonlyMap<string, TextBox>, login: boolean, formLike: boolean): { ids: string[]; regionIds: string[] } {
  const menuSeed = (id: string): boolean => linkLike(byId.get(id)?.text ?? '');
  // v1.8a（12-19 向量 stacked_label_unreadable_value、v17a 的非登入頁密碼欄）：任何頁面上，欄位區域裡有「寬的讀不出字的框」
  // （寬 ≥ 3 倍高：輸入框裡的圓點或 rec 信心低的值；圖示是方的，不算）→ 這個區域是輸入框，裡面讀不出字的框照遮
  const wideUnread = [...byId.values()].filter((b) => unreadableBox(b) && b.rect.w >= 3 * b.rect.h);
  const inputLike = new Set<string>();
  for (const r of regions) {
    if (r.kind !== 'field' || !r.field?.masked || r.seedBoxIds.some(menuSeed)) continue;
    if (wideUnread.some((b) => regionOf(b, [r]) !== null)) inputLike.add(r.id);
  }
  if (!login && !formLike) return { ids: [], regionIds: [...inputLike].sort() };
  const regionIds = new Set<string>(inputLike);
  for (const r of regions) {
    if (r.kind !== 'field' || !r.field?.masked || r.seedBoxIds.some(menuSeed)) continue;
    regionIds.add(r.id);
  }
  const ids = new Set<string>();
  const ok = (b: TextBox | undefined): b is TextBox => !!b && (login ? typedLoginValue(b) : formInputValue(b));
  for (const v of fieldValues) if (regionIds.has(v.regionId) && ok(byId.get(v.boxId))) ids.add(v.boxId);
  if (formLike && !login) {
    for (const d of decisions) if (d.action === 'mask' && (d.reason === 'FORM_PAGE_INPUT' || d.reason === 'FORM_KNOWN_INPUT_FIELD') && ok(byId.get(d.boxId))) ids.add(d.boxId);
  }
  return { ids: [...ids].sort(), regionIds: [...regionIds].sort() };
}

const KIND_ORDER: Record<RegionKind, number> = { field: 0, notif: 1, chat: 2, profile: 3, conversation: 4, page: 5, finance: 6, input: 7 };

/** 完整分析（regions ＋ 欄位值歸屬 ＋ v1 新候選的框）。applyScopeV1 用；前端只需要 detectRegions 或 applyScopeV1 的結果。 */
export function analyzeRegions(boxes: readonly TextBox[], decisions: readonly Decision[], page: PageAnalysisV1, ctx: PageContext): RegionAnalysis {
  const W = ctx.frameWidth, H = ctx.frameHeight;
  const ix = makeIx(boxes, W, H);
  const dmap = new Map(decisions.map((d) => [d.boxId, d]));
  const cache: LabelCache = { label: new Map(), inline: new Map() };
  // 個資表單頁：explain 的 isPiiForm，而且 explain 遮了至少一個表單輸入框（FORM_*）。只有 isPiiForm 不夠：商店頁的「會員帳號」連結
  // ＋頁尾「客服電話」＋搜尋 placeholder 就會成立，整頁變區域會 over-mask（前端 12-17，fixture store_page_footer_phone_and_account_link）
  // v1.8a（QA 第 30 頁 12-19：銀行選單頁的「〉配息紀錄查詢」「〉投資風險屬性評估」被 FORM_PAGE_INPUT 遮，isPiiForm 是連結裡的「地址」「電話」撐起來的）：
  // 規則遮的表單輸入框全部是連結的樣子（linkLike）時，不算個資表單頁
  const textById = new Map(boxes.map((b) => [b.id, b.text ?? '']));
  const piiForm = page.isPiiForm === true && decisions.some((d) => d.action === 'mask' && (d.reason === 'FORM_PAGE_INPUT' || d.reason === 'FORM_KNOWN_INPUT_FIELD') && !linkLike(textById.get(d.boxId) ?? ''));
  // v1.2（使用者 12-17「自己的錢要遮」）：金融或消費頁整頁算區域；規則留著的一般金額裡，自己的錢加 SCOPE_OWN_MONEY 候選（money.ts）
  const mix = makeMoneyIx(boxes);
  // v1.3 C：人名欄要真的是人名（規則遮成 NAME_*、LABEL_ADJ_NAME 的框）
  const names = new Set(decisions.filter((d) => d.action === 'mask' && (d.reason.startsWith('NAME_') || d.reason === 'LABEL_ADJ_NAME')).map((d) => d.boxId));
  const fin0 = detectFinancePage(mix, names);
  const convo = detectConversation(ix);
  // v1.7a：登入頁（L1–L6）。登入頁的欄位值照填寫頁的規則加候選（使用者打的值）
  const login = detectLoginPage(ix, dmap, cache, fin0, convo.length);
  // v1.7a.1 D-B1（使用者 12-19：餘額查詢頁只遮帳號和餘額金額）：本人帳戶頁不算個資填寫頁（沒有整頁的 page 區域，欄位值不照填寫頁加）
  const accountPage = !login && convo.length === 0 && detectAccountPage(ix, dmap, fin0, names);
  const formLike = piiForm && !accountPage;
  const captchaImages = new Set<string>();
  const labelIds = new Set<string>();
  const fields = detectFields(ix, dmap, cache, formLike || login, login, captchaImages, labelIds);
  const notif0 = detectNotifCards(ix, dmap, page);
  const chats = detectChatRows(ix, new Set(page.notificationBoxIds));
  // v1.8a 通知卡片 P1（PM 12-19）：幾何偵測的卡片；中心已經在 explain 卡片裡的不重複加
  const notifSoft: Rect[] = [];
  const blocks = detectNotifBlocks(ix, chats.filter((c) => c.kind === 'chat').map((c) => c.rect), notifSoft)
    .filter((d) => !notif0.some((n) => d.rect.x >= n.rect.x && d.rect.y >= n.rect.y && right(d.rect) <= right(n.rect) && bottom(d.rect) <= bottom(n.rect)));
  const notif = [...notif0, ...blocks];
  const profile = detectProfile(ix, fields);
  // PM 12-17：個資表單頁整頁算輸入區域（v1.7a：只給 judge；登入頁沒有）
  const formPage: Draft[] = formLike && !login ? [{ kind: 'page', rect: { x: 0, y: 0, w: W, h: H }, seeds: [] }] : [];
  // v1.5 (c)：頁面上有本人的錢的標籤緊鄰單一金額（帳單的「本期應繳 NT$ …」）→ 不算純後台，照 v1.4（PM 12-18：IN:money 不能比 v1.4 少遮）
  const fin: FinancePage = fin0.backOffice && ownMoneyBoxes(mix, dmap, false, [], false).length
    ? { ...fin0, backOffice: false, finance: fin0.financeOrig && !fin0.storePage, blocks: fin0.blocksOrig }
    : fin0;
  // v1.3 A：整頁不是金融頁時，摘要區塊（小計、運費、總計…）各自是 'finance' 區域
  // v1.5 (c)：後台頁（fin.backOffice）不加自己的錢；finance、blocks 在 detectFinancePage 已經清掉
  // 12-18 試做的「弱證據金融頁不加」會漏掉稅務頁這類沒有帳戶檢視詞的本人金額（向量 money_tax_page_kv_name_not_people_table），
  // 導覽列的判斷要另外做而且要過 gate → 移到 v1.7b。v1.7a 的金融頁只是不再遮讀不出字的框（A），自己的錢和 v1.6.1 相同。
  const own = login ? [] : ownMoneyBoxes(mix, dmap, fin.finance, fin.finance ? [] : fin.blocks, fin.admin || fin.backOffice);
  // v1.6.1 (i)：購物車、結帳頁（cartOnly）的區域 = 摘要區塊 + 每個自己的錢的框（左右 1h、上下 0.3h）；判斷規則遮罩用的整頁另外給 judge（financeJudge，不算聯絡方式的區域）
  const byIdBox = new Map(boxes.map((b) => [b.id, b]));
  const ownRects = (): Rect[] => own.map((id) => byIdBox.get(id)).filter((b): b is TextBox => !!b).map((b) => { const hh = Math.max(1, b.rect.h); return clampR({ x: b.rect.x - hh, y: b.rect.y - 0.3 * hh, w: b.rect.w + 2 * hh, h: b.rect.h + 0.6 * hh }, W, H); });
  const financePage: Draft[] = login ? [] : fin.finance && fin.cartOnly
    ? [...fin.blocks, ...ownRects()].map((rect) => ({ kind: 'finance' as const, rect, seeds: [] }))
    : fin.finance
    ? [{ kind: 'finance', rect: { x: 0, y: 0, w: W, h: H }, seeds: fin.seeds }]
    : fin.blocks.map((rect) => ({ kind: 'finance' as const, rect, seeds: [] }));
  const drafts = [...fields, ...notif, ...chats, ...profile, ...convo, ...formPage, ...financePage].sort(
    (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.rect.y - b.rect.y || a.rect.x - b.rect.x || ((a.seeds[0] ?? '') < (b.seeds[0] ?? '') ? -1 : (a.seeds[0] ?? '') > (b.seeds[0] ?? '') ? 1 : a.rect.w - b.rect.w || a.rect.h - b.rect.h),
  );
  const count: Record<RegionKind, number> = { field: 0, notif: 0, chat: 0, profile: 0, conversation: 0, page: 0, finance: 0, input: 0 };
  const regions: Region[] = [];
  const fieldValues: RegionAnalysis['fieldValues'] = [];
  const scopeBoxes: RegionAnalysis['scopeBoxes'] = [];
  const seenScope = new Set<string>();
  for (const d of drafts) {
    const id = `${d.kind}#${count[d.kind]++}`;
    const r: Region = { id, kind: d.kind, rect: d.rect, seedBoxIds: d.seeds };
    if (d.field) r.field = d.field;
    regions.push(r);
    for (const v of d.values ?? []) fieldValues.push({ boxId: v, regionId: id });
    for (const v of d.scope?.ids ?? []) {
      if (seenScope.has(v)) continue;
      // D-B1：本人帳戶頁上，欄位值推論只留有 ≥ 3 位連續數字的值（帳號、金額）；導覽、選單、帳戶類別（「轉帳」「活期儲蓄存款」）不加
      if (accountPage && d.scope?.kind === 'field_value' && !hasDigitRun(byIdBox.get(v)?.text ?? '', 3)) continue;
      seenScope.add(v);
      scopeBoxes.push({ boxId: v, kind: (d.scope as NonNullable<Draft['scope']>).kind });
    }
  }
  for (const v of own) {
    if (seenScope.has(v)) continue;
    seenScope.add(v);
    scopeBoxes.push({ boxId: v, kind: 'own_money' });
  }
  // v1.5 (c)／v1.6 (b)：後台頁、商店頁拿掉的金融區域照樣給 judge（規則遮罩的保留和放行和 v1.5 相同）
  const financeKeep: Rect[] = login ? [] : fin.backOffice || (fin.storePage && fin.financeOrig) ? (fin.financeOrig ? [{ x: 0, y: 0, w: W, h: H }] : fin.blocksOrig) : [];
  const financeJudge: Rect[] = login ? [] : fin.finance && fin.cartOnly ? [{ x: 0, y: 0, w: W, h: H }] : [];
  // v1.7a：登入頁表單外的 OUT 帶狀區域（給前端的數字片段例外）
  const medH = median(boxes.map((b) => b.rect.h).filter((v) => Number.isFinite(v) && v > 0));
  const loginOut = login ? loginOutBands(regions.filter((r) => r.kind === 'field' && r.field?.masked !== false).map((r) => r.rect), W, H, Math.max(1, medH)) : [];
  // v1.7a：登入頁上要放行的 anywhere 類誤判（PM 12-18，QA 第 25 頁）：驗證碼圖片（被讀成「0000」、判成 LABEL_ADJ_*），
  // 以及公告、行銷字、日期上的本人的錢的遮罩（登入頁 L3 已經排除真的本人的錢）。只放區域外的框
  const loginRelease: string[] = [];
  if (login) {
    for (const d of decisions) {
      if (d.action !== 'mask') continue;
      const b = ix.boxes.find((x) => x.id === d.boxId);
      if (!b || regionOf(b, regions) !== null) continue;
      if ((captchaImages.has(d.boxId) && d.reason.startsWith('LABEL_ADJ_')) || (OWN_MONEY_REASONS.has(d.reason) && ownMoneyMisfire(b.text ?? ''))) loginRelease.push(d.boxId);
    }
  }
  const loginPwBands = login ? loginPasswordBands(fields, byIdBox, W, H) : [];
  const input = inputContent(regions, fieldValues, decisions, byIdBox, login, formLike);
  return { regions, fieldValues, scopeBoxes, notifSoft: notifSoft.sort((a, b) => a.y - b.y || a.x - b.x || a.w - b.w || a.h - b.h), money: { page: fin, ix: mix }, financeJudge, financeKeep, login, loginOut, loginPwBands, accountPage, inputIds: input.ids, inputRegionIds: input.regionIds, loginRelease: [...new Set(loginRelease)].sort(), loginLabels: login ? [...labelIds].filter((id) => !LABEL_VALUE_CHAR_RE.test(ix.boxes.find((b) => b.id === id)?.text ?? '0')).sort() : [] };
}

/** 區域（設計 §3）。和 applyScopeV1(...).regions 相同。 */
export function detectRegions(boxes: readonly TextBox[], decisions: readonly Decision[], page: PageAnalysisV1, ctx: PageContext): Region[] {
  return analyzeRegions(boxes, decisions, page, ctx).regions;
}
