import type { Rect, TextBox } from '../types.js';
import type { Decision } from '../policy/classify.js';
import { compact } from '../policy/text.js';
import { isFieldLabel } from '../policy/field-label.js';
import { CURRENCY_PATTERN } from './currency.js';

/**
 * v1.2 本人的錢（使用者 12-17「自己的錢要遮，商品價格不遮」；PM 核准的設計，Q1–Q3 已裁定）。
 *
 * - isOwnMoneyLabel：自己的錢的標籤（餘額、點數、購物金、錢包、交易金額、支出、應繳金額、小計、總計…）。前端的數字片段例外也用它。
 * - detectFinancePage：金融或消費頁（銀行、信用卡、電子錢包、帳單、購物車、結帳、訂單紀錄）→ 'finance' 區域（整頁）。
 *   判斷：金融或消費線索的種類 ≥ 2，而且多於商品頁線索的種類；有人名欄的管理端表格（員工餐卡、會員名冊）不算（PM Q1：第三方的餘額放行）。
 * - ownMoneyBoxes：規則判成一般金額（OTHER_AMOUNT_*）但其實是自己的錢的框：
 *   (a) 自己的錢的標籤旁（同框、同列左邊、正上方）的單一金額，任何地方（表格的欄頭不算，欄只在金融頁裡遮，PM Q1）；
 *   (b) 金融頁裡每一個金額形狀的框（PM 12-17 晚：v8.2 依標註指引把交易金額、費用、總計、損益留著不遮，所以只保留 v8.2 的遮不夠；
 *       自己交易頁的報價欄也遮）。例外：商品卡片、菜單、列表的價格（旁邊有「加入購物車」「已售」），數量欄，日期和時間，訂單編號這類號碼，長句。
 * 規則（classify.ts）不改；這個檔不在規則指紋的閉包裡。
 */

// ---------------------------------------------------------------------------------------------
// 標籤
// ---------------------------------------------------------------------------------------------

/** 自己的錢的標籤詞（緊湊形式：小寫、去空白標點）。長的在前（「可用信用額度」先於「額度」）。 */
const OWN_MONEY_TERMS: readonly string[] = [
  // 餘額、額度、點數、儲值（PM Q2：點數、紅利、購物金、Steam 錢包都是測試者自己的儲值）
  '餘額', '結餘', '可用額度', '剩餘額度', '可動用額度', '可用信用額度', '可用信用', '可使用額度', '可刷額度', '紅利點數', '紅利', '點數', '積分', '購物金',
  '儲值金', '錢包', '存款', '活存', '定存', '總資產', '資產總值', '帳戶總值', '庫存市值', '市值', '可用資金', '購買力', '交割款', '可提領', '尚欠', '預繳',
  'balance', 'availablecredit', 'creditavailable', 'availablelimit', 'remainingcredit', 'points', 'pts', 'rewards', 'storecredit', 'wallet',
  'totalassets', 'networth', 'buyingpower', 'cashbalance', 'accountvalue', 'portfoliovalue', 'marketvalue', 'outstanding',
  // 交易、帳單
  '交易金額', '支出', '存入', '消費', '刷卡金額', '應繳金額', '本期應繳', '最低應繳', '本期帳單', '帳單金額', '扣款', '轉出', '轉入', '轉帳金額', '提款',
  '提領', '付款金額', '實付金額', '已付金額', '繳費金額', '應付金額', '訂單金額', '訂單總額', '總金額', '小計', '總計', '合計',
  'amountdue', 'minimumdue', 'minimumpayment', 'statementbalance', 'totaldue', 'paymentdue', 'amountpaid', 'totalpaid', 'subtotal', 'total',
  'ordertotal', 'grandtotal', 'debit', 'withdrawal', 'deposit', 'spent', 'spending',
].slice().sort((a, b) => b.length - a.length);

/** 標籤詞以外可以剩下的修飾（「Current balance」「Total points」「本期應繳金額」）。 */
const QUALIFIER_RE = /^(?:current|available|account|total|statement|wallet|card|new|previous|ending|closing|opening|my|your|cash|steam|store|grand|order|minimum|amount|payment|this|month|monthly|reward|estimated|remaining|after)+$/;
const HAN_ONLY_RE = /^\p{Script=Han}+$/u;
/** 標籤裡的幣別字（「餘額(NT$)」「金額（元）」）。 */
const CUR_WORD_RE = /nt\$|ntd|twd|usd|us\$|hk\$|jpy|eur|[$¥€£元円]/g;
/** 框尾的金額（「餘額 NT$ 12,345」「小計：$1,290」「剩餘點數 1,200 點」）。 */
const TRAILING_AMOUNT_RE = new RegExp(`[\\s:：]*(?:${CURRENCY_PATTERN})?\\s*[-−+]?\\(?\\d[\\d,]*(?:\\.\\d+)?\\)?\\s*(?:元|円|twd|ntd|usd|點|pts?)?\\s*$`, 'i');

/** 緊湊文字是不是「只是自己的錢的標籤」：拿掉標籤詞和幣別字後，剩 ≤ 2 字、≤ 4 個漢字，或只剩修飾詞。 */
function ownLabelCompact(c0: string): boolean {
  const c = c0.replace(CUR_WORD_RE, '');
  if (!c || c.length > 24) return false;
  for (const t of OWN_MONEY_TERMS) {
    const i = c.indexOf(t);
    if (i < 0) continue;
    const rest = c.slice(0, i) + c.slice(i + t.length);
    if (rest.length <= 2 || (rest.length <= 4 && HAN_ONLY_RE.test(rest)) || QUALIFIER_RE.test(rest)) return true;
  }
  return false;
}

/**
 * 框是自己的錢的標籤（可以後面跟著金額：「餘額 NT$ 12,345」）。只看文字：前端的數字片段例外用它判斷同一行或附近有沒有這種標籤。
 * 不含「金額」「價格」這種不分是誰的錢的詞；不含「運費」（商品頁也有，PM 12-17 只當消費頁線索）。
 */
export function isOwnMoneyLabel(text: string): boolean {
  const t = text.normalize('NFKC').toLowerCase().trim();
  if (!t || t.length > 40) return false;
  const stripped = t.replace(TRAILING_AMOUNT_RE, '');
  return /[\p{L}]/u.test(stripped) && ownLabelCompact(compact(stripped));
}

/**
 * 金額形狀（任何地方的 (a) 用：不讓「總計 87 分」這種成績被當錢遮）：有幣別、千分位、兩位小數，或帶正負號。
 * v1.6（QA 第 19、20 頁）：OCR 把 NT$ 的 $ 讀成 S／5（「-NTS 899」「NTS 640」）也算幣別；前面不能是字母（「points 500」不算）。
 * CURRENCY_PATTERN 不動（要和 policy/text.ts 的字面值相同，在規則指紋的閉包裡）。
 */
const AMOUNT_SHAPE_RE = new RegExp(
  `(?:${CURRENCY_PATTERN})\\s?[-−+]?\\d|(?<![a-z])nt[s5]\\s?[-−+]?\\d|\\d\\s?(?:元|円|twd|ntd|usd)(?![a-z])|(?:^|[^\\d.,])\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?(?![\\d,])|\\d\\.\\d{2}(?!\\d)|(?:^|\\s)[-−+]\\s?\\d`,
  'i',
);
const amountShaped = (t: string): boolean => AMOUNT_SHAPE_RE.test(t.normalize('NFKC').toLowerCase());
const hasLetter = (t: string): boolean => /[\p{L}]/u.test(t.replace(new RegExp(CURRENCY_PATTERN, 'gi'), '').replace(/元|円|twd|ntd|usd|點|pts?/gi, ''));

// ---------------------------------------------------------------------------------------------
// 金融或消費頁
// ---------------------------------------------------------------------------------------------

/** 金融或消費頁的線索（緊湊形式，框的緊湊文字 ≤ 16 字時比對「包含」）。消費頁只算專屬線索：「購物車」「結帳」要是頁面標題（見 TITLE_CUES）。 */
const FIN_CUES: readonly string[] = [
  '餘額', '結餘', '帳戶總覽', '我的帳戶', '存款總覽', '我的資產', '資產總覽', '交易明細', '交易紀錄', '交易記錄', '存款明細', '帳戶明細', '往來明細', '近期交易',
  '交易金額', '支出', '存入', '信用卡', '帳單', '繳費', '電子錢包', '錢包', '轉帳', '存款', '活存', '定存', '可用額度', '剩餘額度', '紅利', '點數', '購物金', '儲值金',
  '庫存', '帳務', '交割', '總資產', '應繳', '消費紀錄', '消費明細', '購買紀錄', '購買記錄', '訂單紀錄', '訂單記錄', '訂單明細', '我的訂單', '訂單編號',
  '付款方式', 'paymentmethod',
  // gate 6：結帳流程的頁面（步驟列的「購物車」字太小，不算標題）
  '您的訂單', '配送方式', '運送方式', 'yourorder', 'shippingmethod', 'deliverymethod',
  'balance', 'statement', 'transactions', 'transactionhistory', 'accountsummary', 'myaccounts', 'billing', 'paybills', 'amountdue', 'wallet', 'transfer',
  'portfolio', 'holdings', 'purchasehistory', 'orderhistory', 'myorders', 'orderdetails', 'ordernumber', 'availablecredit',
  'rewards', 'points',
  // v1.3 D（PM 12-17 晚）：證券、政府和保險、貸款（小計、總計、運費、應付這類摘要詞改成區塊，見 SUMMARY_TERMS，不再算整頁線索）
  '持倉', '購買力', '市值', 'buyingpower', 'netliquidation', 'marketvalue', '核付', '罰鍰', '規費', '燃料費', '繳納', '部分負擔', '給付總額',
  '扣繳稅額', '稅額', '所得', '還款', '貸款', 'loanamount',
  // PM 12-17 晚：薪資、稅務、保險、福利、房東收租、期貨／外匯／加密、外送訂單
  '薪資單', '薪資明細', '薪資條', '實領', '應發', '扣除', '勞保', '健保', '所得稅', '扣繳', '應納稅額', '退稅', '補稅', '綜合所得稅', '保單', '保費', '保額', '保單價值',
  '解約金', '福利', '自付', '租金', '收租', '房租', '保證金', '部位', '未平倉', '損益', '外送費', '平台費',
  'payslip', 'payroll', 'netpay', 'grosspay', 'deductions', 'taxreturn', 'taxdue', 'refund', 'premium', 'policyvalue', 'coverage', 'benefits', 'rent',
  'margin', 'position', 'positions', 'pnl', 'unrealized', 'equity', 'leverage', 'deliveryfee', 'servicefee',
].slice().sort((a, b) => b.length - a.length);
/** 只有當頁面標題（字級 ≥ 1.3 × 中位數）時才算的消費頁線索：頂部連結和「加入購物車」按鈕上也有這些字。 */
const TITLE_CUES: ReadonlySet<string> = new Set(['購物車', '我的購物車', '結帳', '確認訂單', '訂單確認', 'cart', 'shoppingcart', 'yourcart', 'checkout']);
/** 不是本人的錢的頁面線索：商品列表、商品詳情、菜單、房源列表、整頁報價板（PM 12-17 晚：報價板、商品、菜單、列表價格 OUT）。 */
const PRODUCT_CUES: readonly string[] = [
  '加入購物車', '立即購買', '馬上購買', '直接購買', '已售', '商品評價', '評價', '選擇規格', '規格', '熱銷', '特價', '原價', '售價', '定價', '優惠價', '加入收藏', '免運',
  'addtocart', 'buynow', 'sold', 'reviews', 'bestseller', 'wishlist', 'onsale', 'instock', 'outofstock', 'freeshipping',
  '菜單', '加點', '人氣餐點', '招牌', 'menu', 'popularitems', '每晚', '房型', 'pernight', '行情', '報價', '自選股', '熱門股', '排行', '大盤', '加權指數',
  'watchlist', 'topmovers', 'gainers', 'losers', 'screener',
].slice().sort((a, b) => b.length - a.length);
/** v1.3 D 註：「理賠」不當線索（gate 6：物流後台導覽列的「帳務」「理賠」就讓整頁變金融頁，z5_cod_recon 1,446 個非敏感金額照遮）。 */
/** v1.3 D：報價板的英文字只在整框剛好是這個字時才算（「Market Value」是證券頁的市值，不是報價板）。 */
const PRODUCT_EXACT: ReadonlySet<string> = new Set(['market', 'markets', 'quotes', 'livequotes', 'last']);
/**
 * v1.3 A（PM 12-17 晚裁定 1）：消費的摘要區塊（小計、運費、總計、折扣、應付…）。≥ 2 個這種標籤靠在一起（左緣對齊或同一欄、上下 ≤ 12 行）
 * 就是一個區塊，區塊（加上右邊 24h 內的值）算 'finance' 區域；商品格子的價格在區塊外，照樣放行。
 */
const SUMMARY_TERMS: readonly string[] = [
  '小計', '總計', '合計', '運費', '折扣', '應付', '應付金額', '應付總額', '總金額', '稅金', '服務費', '附加費', '月付金', '每月應繳', '申請金額', '訂單摘要',
  '營業稅', '優惠', '折抵', '運送費用', '配送費用', '運費小計',
  'subtotal', 'total', 'ordertotal', 'grandtotal', 'triptotal', 'taxesfees', 'taxes', 'estimatedtax', 'salestax', 'tax', 'fees', 'shipping', 'discount', 'promo', 'monthlypayment',
  'ordersummary',
].slice().sort((a, b) => b.length - a.length);
/**
 * v1.3 B（PM 12-17 晚裁定 3）：管理端、商家端的線索（第三方的錢）。種類 ≥ 2、而且沒有本人線索 → 不是金融頁，也沒有摘要區塊。
 */
const ADMIN_TERMS: readonly string[] = [
  '批次', '審核', '對帳', '住客', '房號', '客戶', '賣家', '出貨', '核准', '退回', '匯出', '員工編號', '搜尋員工', '名冊', '後台', '管理後台',
  'roster', 'export', 'approve', 'reconcile', 'guest', 'seller', 'payroll', 'nightaudit', 'backoffice', 'adminpanel',
].slice().sort((a, b) => b.length - a.length);
/**
 * 本人線索。B（管理端）只認第一人稱的字（gate 6：人資的福利管理頁有「眷屬」欄、「投保人數」，那是管理端的欄名）；
 * C（人名欄）用寬的一組（PM 裁定 3 的列表）。同一框也有管理線索的不算（「匯出投保名冊」）。
 */
const OWN_STRICT: readonly string[] = ['本人', '納稅義務人'];
const OWN_WIDE: readonly string[] = [...OWN_STRICT, '眷屬', '被保險人', '投保', '我的', '個人', 'myaccount'];
/**
 * PM 12-18 裁定 (a)：同一畫面上有自己的錢的訊號（自己帳戶的標籤、餘額、交易），就不把整頁當管理頁。欄頭（下面有 ≥ 2 格）不算：
 * 管理表格的「餘額」欄是第三方的。
 */
const OWN_MONEY_SIGNALS: readonly string[] = [
  '交易金額', '轉帳額度', '付款確認', '轉入帳號', '收款帳號', 'transferamount', 'confirmpayment',
  '我的帳戶', '帳戶總覽', '我的資產', '資產總覽', '存款總覽', '活存', '定存', '交易明細', '交易紀錄', '交易記錄', '近期交易', '電子錢包', '我的錢包',
  '可用餘額', '帳戶餘額', '錢包餘額', '購物金', '儲值金', '可用額度', '本期應繳', '我的訂單', '購買紀錄', '消費紀錄',
  'myaccounts', 'accountsummary', 'availablebalance', 'accountbalance', 'walletbalance', 'transactionhistory', 'recenttransactions', 'storecredit',
  'availablecredit', 'myorders', 'purchasehistory',
].slice().sort((a, b) => b.length - a.length);
/** 報價板的線索（PRODUCT_CUES 的子集；PM 12-17：整頁報價板 OUT）。 */
const QUOTE_CUES: ReadonlySet<string> = new Set(['行情', '自選股', '熱門股', '大盤', '加權指數', 'watchlist', 'topmovers', 'gainers', 'losers', 'screener', 'market', 'markets', 'quotes', 'livequotes', 'last']);
/** 商品卡片、菜單品項的按鈕或標記（價格旁邊有這些 → 是商品的價格，不是自己的錢）。 */
const PRODUCT_CARD_RE = /加入購物車|立即購買|馬上購買|直接購買|已售|加點|addtocart|buynow|sold|^add$|^\+$/;
/**
 * 人名欄頭（管理端表格：員工、會員、客戶、學生、住戶、病患、住客；PM Q1：第三方的餘額放行）。交易對象（戶名、收款人）不算；
 * 房客、承租人不算（PM 12-17 晚：房東的收租頁是本人的錢，IN）。
 */
const PEOPLE_HEADERS: ReadonlySet<string> = new Set([
  '姓名', '員工', '員工姓名', '會員', '會員姓名', '客戶', '客戶姓名', '客戶名稱', '學生', '學生姓名', '住戶', '住戶姓名', '病患', '聯絡人',
  'name', 'fullname', 'employee', 'employeename', 'member', 'membername', 'customer', 'customername', 'student', 'studentname', 'staff', 'resident',
  'guest', 'guestname', 'patient',
]);

const right = (r: Rect): number => r.x + r.w;
const bottom = (r: Rect): number => r.y + r.h;
const vOverlap = (a: Rect, b: Rect): number => (Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y)) / Math.max(1e-9, Math.min(a.h, b.h));
const xOverlap = (a: Rect, b: Rect): boolean => a.x < right(b) && b.x < right(a);

/** 依 y 排序的框和查詢（一次 applyScopeV1 內建一次）。 */
export type MoneyIx = { byY: TextBox[]; ys: number[]; maxH: number; c: Map<TextBox, string>; rec?: Rect[]; fx?: Rect[] };
export function makeMoneyIx(boxes: readonly TextBox[]): MoneyIx {
  const byY = boxes.slice().sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const c = new Map<TextBox, string>();
  let maxH = 0;
  for (const b of boxes) {
    c.set(b, compact((b.text ?? '').normalize('NFKC')));
    if (b.rect.h > maxH) maxH = b.rect.h;
  }
  return { byY, ys: byY.map((b) => b.rect.y), maxH, c };
}
function band(ix: MoneyIx, y0: number, y1: number): TextBox[] {
  let lo = 0, hi = ix.ys.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if ((ix.ys[m] as number) < y0) lo = m + 1;
    else hi = m;
  }
  const out: TextBox[] = [];
  for (let i = lo; i < ix.ys.length && (ix.ys[i] as number) <= y1; i++) out.push(ix.byY[i] as TextBox);
  return out;
}
const median = (v: number[]): number => {
  if (!v.length) return 0;
  const s = v.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
};
const firstTerm = (c: string, terms: readonly string[]): string | undefined => terms.find((t) => c.includes(t));

/** 框下方 x 有重疊的框數（欄頭判斷）。 */
function belowCount(ix: MoneyIx, b: TextBox, depth: number): number {
  const h = Math.max(1, b.rect.h);
  return band(ix, bottom(b.rect) - 0.25 * h, bottom(b.rect) + depth * h).filter((o) => o !== b && o.rect.y >= bottom(b.rect) - 0.25 * h && xOverlap(o.rect, b.rect)).length;
}

export type FinancePage = { finance: boolean; cartOnly?: boolean; seeds: string[]; fin: string[]; product: string[]; people: boolean; admin: boolean; adminTerms: string[]; blocks: Rect[]; ownSignal: boolean; productPage: boolean; quote: boolean; backOffice: boolean; backOfficeCues: string[]; financeOrig: boolean; blocksOrig: Rect[]; storePage: boolean };

/**
 * v1.3 C（PM 裁定 3）：人名欄頭下面最近的 3 格。≥ 2 格是規則遮成人名的框 → 人名表；≥ 2 格是欄位標籤（姓名／身分證字號／出生日期這種堆疊的鍵值標籤，
 * isFieldLabel）而且人名不到 2 格 → 不是人名表；其他照 v1.2（下方有 ≥ 3 格就算）。gate 6：只認人名的話，規則沒遮成人名的客戶欄（z11_payment_records）
 * 會變成金融頁，第三方的金額和帳號照遮。
 */
function nameColumn(ix: MoneyIx, b: TextBox, names: ReadonlySet<string>): boolean {
  const h = Math.max(1, b.rect.h);
  const cells = band(ix, bottom(b.rect) - 0.25 * h, bottom(b.rect) + 12 * h)
    .filter((o) => o !== b && o.rect.y >= bottom(b.rect) - 0.25 * h && xOverlap(o.rect, b.rect))
    .slice(0, 3);
  if (cells.filter((o) => names.has(o.id)).length >= 2) return true;
  return cells.filter((o) => isFieldLabel(o.text ?? '')).length < 2;
}

/** v1.3 A：摘要標籤（拿掉框尾的金額後，緊湊文字是摘要詞，或摘要詞加 ≤ 4 字的修飾）。 */
function summaryTerm(ix: MoneyIx, b: TextBox): string | undefined {
  const t = (b.text ?? '').normalize('NFKC').toLowerCase().trim();
  if (!t || t.length > 32) return undefined;
  const c = compact(t.replace(TRAILING_AMOUNT_RE, '')).replace(CUR_WORD_RE, '');
  if (!c) return undefined;
  const term = SUMMARY_TERMS.find((x) => c.includes(x));
  return term && c.length <= term.length + 4 ? term : undefined;
}

/**
 * v1.3 A：摘要區塊。≥ 2 種摘要詞、左緣差 ≤ 2h 或 x 重疊、上下跨度 ≤ 24h（約 12 行；中間可以夾不是摘要詞的列，像「Items」「Promo」）。
 * 區塊 = 標籤的外接框，往右 24h、上下各 0.5h。
 */
function summaryBlocks(ix: MoneyIx): { rects: Rect[]; seeds: string[] } {
  const labs = ix.byY.map((b) => ({ b, t: summaryTerm(ix, b) })).filter((q): q is { b: TextBox; t: string } => q.t !== undefined);
  const used = new Set<TextBox>();
  const rects: Rect[] = [];
  const seeds: string[] = [];
  for (const { b: s0 } of labs) {
    if (used.has(s0)) continue;
    const h = Math.max(1, s0.rect.h);
    const group = [labs.find((q) => q.b === s0) as { b: TextBox; t: string }];
    for (const q of labs) {
      if (q.b === s0 || used.has(q.b) || q.b.rect.y < s0.rect.y) continue;
      if (bottom(q.b.rect) - s0.rect.y > 24 * h) continue;
      if (Math.abs(q.b.rect.x - s0.rect.x) > 2 * h && !xOverlap(q.b.rect, s0.rect)) continue;
      group.push(q);
    }
    if (new Set(group.map((q) => q.t)).size < 2) continue;
    for (const q of group) used.add(q.b);
    const x0 = Math.min(...group.map((q) => q.b.rect.x)), y0 = Math.min(...group.map((q) => q.b.rect.y));
    // v1.4：寬版面（桌面的訂單摘要，金額靠右）24h 不夠，放寬到 48h（多遮的方向）
    const x1 = Math.max(...group.map((q) => right(q.b.rect))) + 48 * h, y1 = Math.max(...group.map((q) => bottom(q.b.rect)));
    rects.push({ x: x0, y: y0 - 0.5 * h, w: x1 - x0, h: y1 - y0 + h });
    seeds.push(...group.map((q) => q.b.id));
  }
  return { rects, seeds };
}

/**
 * v1.6（PM 12-18 (b)，使用者「商品價格不遮」）：商店頁的線索。整框（緊湊形式，去掉框尾的件數「願望清單(3)」）剛好是這些字。
 * 商店頁 = 有商店線索，而且有 ≥ 2 個折扣徽章（「-35%」）或商品線索；購物車、結帳頁（消費頁標題）不算。
 * 商店頁不加自己的錢、不畫整頁的金融區域（摘要區塊照舊：購物車、結帳的金額照遮）；規則遮罩的決定照 v1.5（judge 用 financeKeep）。
 */
const STORE_CUES: ReadonlySet<string> = new Set([
  '商店', '你的商店', '點數商店', '搜尋商店', '線上商店', '商城', '遊戲商店', '瀏覽分類', '依價格瀏覽', '特別優惠', '特價中', '願望清單', '新品與值得注意',
  'store', 'yourstore', 'searchstore', 'shop', 'browse', 'specialoffers', 'featured', 'wishlist',
]);
const DISCOUNT_BADGE_RE = /^[-−]\s?\d{1,2}\s?%$/;
/** 框尾的件數（「購物車(3)」「願望清單 (3)」緊湊後是「購物車3」）。 */
const countless = (c: string): string => c.replace(/\d{1,3}$/, '');

/** 金融或消費頁（整頁）和摘要區塊。seeds = 命中金融線索的框（排序固定）。names = 規則遮成人名的框（C）。 */
export function detectFinancePage(ix: MoneyIx, names: ReadonlySet<string> = new Set()): FinancePage {
  const fontMed = median(ix.byY.map((b) => b.fontPx).filter((v) => Number.isFinite(v) && v > 0));
  const hMed = median(ix.byY.map((b) => b.rect.h));
  const fin = new Set<string>();
  const product = new Set<string>();
  const seeds: string[] = [];
  const adminT = new Set<string>();
  let ownStrict = false, ownWide = false, peopleHdr = false, spendTitle = false, ownSignal = false;
  const titleCues = new Set<string>();
  let people = false;
  let storeCue = 0, badges = 0;
  for (const b of ix.byY) {
    const c = ix.c.get(b) ?? '';
    if (DISCOUNT_BADGE_RE.test((b.text ?? '').normalize('NFKC').trim())) badges++;
    if (c && (STORE_CUES.has(c) || STORE_CUES.has(countless(c)))) storeCue++;
    if (!c || c.length > 16) continue;
    // v1.4：買家訂單列表的狀態「已出貨」不是管理端的字
    const a = c === '已出貨' ? undefined : firstTerm(c, ADMIN_TERMS);
    if (!ownSignal && firstTerm(c, OWN_MONEY_SIGNALS) && belowCount(ix, b, 6) < 2) ownSignal = true;
    if (a) adminT.add(a);
    else {
      if (firstTerm(c, OWN_STRICT)) ownStrict = true;
      if (firstTerm(c, OWN_WIDE)) ownWide = true;
    }
    const p = PRODUCT_EXACT.has(c) ? c : firstTerm(c, PRODUCT_CUES);
    if (p) {
      product.add(p);
      continue;
    }
    // v1.6（QA 第 20 頁）：標題後面的件數（「購物車(3)」）
    if (TITLE_CUES.has(c) || TITLE_CUES.has(countless(c))) {
      const title = fontMed > 0 && Number.isFinite(b.fontPx) && b.fontPx > 0 ? b.fontPx >= 1.3 * fontMed : b.rect.h >= 1.3 * hMed;
      if (title) {
        fin.add(c);
        titleCues.add(c);
        seeds.push(b.id);
        spendTitle = true;
      }
      continue;
    }
    const f = firstTerm(c, FIN_CUES);
    if (f) {
      fin.add(f);
      seeds.push(b.id);
    }
    if (!peopleHdr && PEOPLE_HEADERS.has(c) && belowCount(ix, b, 12) >= 3 && nameColumn(ix, b, names)) peopleHdr = true;
  }
  people = peopleHdr && !ownWide;
  const admin = adminT.size >= 2 && !ownStrict && !ownSignal;
  const bo = backOfficeCues(ix);
  const backOffice = bo.strong >= 1 && bo.concepts >= 2 && !ownStrict && !ownSignal;
  const blk = admin || people ? { rects: [], seeds: [] } : summaryBlocks(ix);
  // 摘要區塊算一個整頁線索（gate 6：結帳頁只有「Payment method」「Use my points」加上摘要區塊）；
  // 購物車、結帳頁：消費頁標題 + 摘要區塊 → 整頁（PM Q3：購物車、結帳 IN；推薦商品卡片的價格仍由 inProductCard 放行）
  const nFin = fin.size + (blk.rects.length > 0 ? 1 : 0);
  const finance = !people && !admin && ((nFin >= 2 && nFin > product.size) || (spendTitle && blk.rects.length > 0));
  // v1.6.1 (i)（QA 第 20 頁，PM 12-18）：沒有消費頁標題就不會是金融頁 → 購物車、結帳頁。金額照整頁收，但區域只畫金額和摘要區塊（頁尾的店家聯絡方式、圖片在區域外）
  const nFin0 = [...fin].filter((x) => !titleCues.has(x)).length + (blk.rects.length > 0 ? 1 : 0);
  const cartOnly = finance && spendTitle && !(nFin0 >= 2 && nFin0 > product.size);
  // v1.4（PM 12-18 fail-closed）：正面判定 OUT 的頁面訊號。商品頁：商品線索 ≥ 1 而且不少於金融線索；報價板：有報價板線索
  const productPage = !finance && !ownSignal && fin.size === 0 && blk.rects.length === 0 && product.size >= 1;
  // v1.4：報價板要沒有任何金融線索（加密錢包、券商頁有自己的錢），也沒有自己的錢的訊號
  const quote = !finance && fin.size === 0 && !ownSignal && blk.rects.length === 0 && [...product].some((p) => QUOTE_CUES.has(p));
  // v1.6 (b)：商店頁
  const storePage = !spendTitle && !admin && !people && storeCue >= 1 && (badges >= 2 || product.size >= 1);
  // v1.5 (c)：後台頁不畫金融區域、不加自己的錢（finance、blocks 給區域和 ownMoneyBoxes 用）；productPage、quote 照上面用原本的 finance 判斷，不新增放行
  return {
    finance: finance && !backOffice && !storePage, storePage, cartOnly: cartOnly && !backOffice && !storePage, seeds: seeds.sort(), fin: [...fin].sort(), product: [...product].sort(), people, admin, adminTerms: [...adminT].sort(),
    blocks: backOffice ? [] : blk.rects, ownSignal, productPage, quote, backOffice, backOfficeCues: bo.cues, financeOrig: finance, blocksOrig: blk.rects,
  };
}

/**
 * v1.5（PM 12-18 裁定 (c)）：員工、後台的操作畫面（櫃台、物流、物業、旅館、健身房的管理系統）。這種頁面上的錢是客人、住戶、會員的，
 * scope 不再額外加「自己的錢」的遮罩，也不畫金融區域；規則本身的遮罩和 fail-closed 的放行條件都不變（整頁的 OUT 類別照 v1.4 的判斷）。
 * 判斷：整框剛好是下面的字（緊湊形式），強的至少 1 個、全部至少 2 種，而且沒有本人的線索（本人、我的帳戶這類）。
 */
const BACKOFFICE_STRONG: ReadonlySet<string> = new Set([
  '報表', 'reports', '系統設定', '值班帳號', '交接班', 'handover', '夜審', 'nightaudit', '住戶管理', '司機管理', '派車看板', '收繳率', '欠繳戶數', '繳款人', 'payer', 'arrears', '櫃台結帳', '開信率',
]);
const BACKOFFICE_WEAK: ReadonlySet<string> = new Set([
  '教練', 'coaches', '置物櫃', 'lockers', '司機', 'drivers', 'dispatch', 'fleet', '車隊追蹤', '房務', '預算', 'budget', '負責人', 'audience', 'segment', '應收', '值班', '主任', '專員', '主管', 'manager', 'cashier', 'shift', '行銷活動',
]);
/** v1.5：中英對照的同一個概念只算一次（「報表」＋「Reports」是同一個導覽項目，不是兩個後台線索）。 */
const BACKOFFICE_CONCEPT: ReadonlyMap<string, string> = new Map([
  ['reports', '報表'], ['handover', '交接班'], ['nightaudit', '夜審'], ['payer', '繳款人'], ['coaches', '教練'], ['lockers', '置物櫃'],
  ['drivers', '司機'], ['budget', '預算'], ['manager', '主管'], ['fleet', '車隊追蹤'], ['dispatch', '派車看板'],
]);
export function backOfficeCues(ix: MoneyIx): { strong: number; cues: string[]; concepts: number } {
  const seen = new Set<string>();
  let strong = 0;
  for (const b of ix.byY) {
    const c = ix.c.get(b) ?? '';
    if (!c || c.length > 12) continue;
    const k = BACKOFFICE_STRONG.has(c) ? c : BACKOFFICE_WEAK.has(c) ? c : c.length <= 8 && c.startsWith('櫃台') && c !== '櫃台結帳' ? '櫃台…' : '';
    if (!k || seen.has(k)) continue;
    seen.add(k);
    if (BACKOFFICE_STRONG.has(k)) strong++;
  }
  return { strong, cues: [...seen].sort(), concepts: new Set([...seen].map((k) => BACKOFFICE_CONCEPT.get(k) ?? k)).size };
}

/** 框的中心在矩形裡。 */
export const centerIn = (b: TextBox, r: Rect): boolean => {
  const cx = b.rect.x + b.rect.w / 2, cy = b.rect.y + b.rect.h / 2;
  return cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h;
};

// ---------------------------------------------------------------------------------------------
// 規則判成一般金額的框
// ---------------------------------------------------------------------------------------------

/** 規則判成一般金額的保留理由（數量欄不算）。 */
const KEPT_AMOUNT: ReadonlySet<string> = new Set([
  'OTHER_AMOUNT_LABEL_INLINE', 'OTHER_AMOUNT_LABEL_ADJ', 'OTHER_AMOUNT_COLUMN_HEADER', 'OTHER_AMOUNT_PRICE_CONTEXT', 'OTHER_AMOUNT_PAGE_COMMERCE',
  'OTHER_AMOUNT_NONBALANCE_LABEL', 'OTHER_AMOUNT_SIGNED_LIST', 'OTHER_AMOUNT_FREE_TEXT',
]);
/** 金融頁裡也不加遮的保留理由：號碼（訂單編號、發票、免付費電話、稅則號）、數量、通知的 App 名稱和時間。 */
const NOT_MONEY_KEEP: ReadonlySet<string> = new Set(['NON_SENSITIVE_NUMBER_LABEL', 'TOLL_FREE_NUMBER', 'HS_CODE_LABEL', 'QUANTITY_NOT_AMOUNT', 'NOTIF_META']);
/** 數量的標籤或欄頭（股數、張數、數量）。 */
const QUANTITY_RE = /股數|張數|數量|單位數|口數|成交量|^qty$|quantity|^shares$|^units$|^lots$|^vol$|volume/;
/** 日期、時間形狀（「2026/03/12」「12/17」「14:30」「2026-12-17」）。 */
const DATE_TIME_RE = /\d{1,4}[/／-]\d{1,2}(?:[/／-]\d{1,4})?|\d{1,2}[:：]\d{2}/;
/** 沒有千分位、幣別的純數字。 */
const BARE_NUMBER_RE = /^\s*[-−+]?\d+(?:\.\d+)?\s*$/;
/** 金額類的欄頭或標籤（緊湊形式）。 */
const MONEY_HEADER_RE = /金額|價|費|額|餘|計|款|租金|薪|稅|損益|市值|amount|price|fee|total|balance|due|paid|cost|rent|pay|tax|premium|pnl|p&l|value/;
/** 金額以外的字不多（「NT$ 1,290」「+3.25%」「餘額 12,000」可以；一整句促銷文字不行）。 */
const amountDominant = (t: string): boolean => compact(t.normalize('NFKC').replace(/[\d,.%+\-−$¥€£]/g, '')).replace(CUR_WORD_RE, '').length <= 8;

type LabelOf = { text: string; column: boolean } | undefined;

/** 金額框的標籤：同框（INLINE）→ 欄頭（往上經過數字格子找到的文字框，下方有 ≥ 2 格）→ 同列左邊最近的文字框 → 正上方的文字框（間距 ≤ 1.5h）。 */
function labelOf(ix: MoneyIx, b: TextBox, d: Decision): LabelOf {
  if (d.reason === 'OTHER_AMOUNT_LABEL_INLINE') return { text: b.text ?? '', column: false };
  const h = Math.max(1, b.rect.h);
  // 往上走：x 有重疊、間距 ≤ 2.5h 的最近框；數字格子就繼續往上，文字框就是欄頭或標籤
  let cur = b, cells = 0, header: TextBox | undefined;
  for (let k = 0; k < 60; k++) {
    const ch = Math.max(1, cur.rect.h);
    const above = band(ix, cur.rect.y - 3.5 * ix.maxH, cur.rect.y)
      .filter((o) => o !== cur && o !== b && bottom(o.rect) <= cur.rect.y + 0.25 * ch && cur.rect.y - bottom(o.rect) <= 2.5 * ch && xOverlap(o.rect, cur.rect))
      .sort((p, q) => bottom(q.rect) - bottom(p.rect) || Math.abs(p.rect.x - b.rect.x) - Math.abs(q.rect.x - b.rect.x) || (p.id < q.id ? -1 : 1));
    const o = above[0];
    if (!o) break;
    if (!hasLetter(o.text ?? '')) {
      cur = o;
      cells++;
      continue;
    }
    header = o;
    break;
  }
  if (header && (cells >= 1 || belowCount(ix, header, 6) >= 2)) return { text: header.text ?? '', column: true };
  const left = band(ix, b.rect.y - ix.maxH, bottom(b.rect))
    .filter((o) => o !== b && vOverlap(o.rect, b.rect) >= 0.5 && right(o.rect) <= b.rect.x + 0.25 * h && b.rect.x - right(o.rect) <= 24 * h && hasLetter(o.text ?? ''))
    .sort((p, q) => right(q.rect) - right(p.rect) || (p.id < q.id ? -1 : 1))[0];
  if (left) return { text: left.text ?? '', column: false };
  if (header && b.rect.y - bottom(header.rect) <= 1.5 * h) return { text: header.text ?? '', column: false };
  return undefined;
}

/**
 * v1.6（PM 12-18 (c)，QA 第 21 頁）：推薦清單的欄。標題（「推薦遊戲」「你可能也喜歡」）下方、左緣對齊（±1.5h）的一串框，
 * 上下間距 ≤ 10h，裡面至少 2 個價格或「免費」→ 這一欄是商品卡片（第三方的價格）。欄裡有自己的錢的標籤就不算（fail-closed）。
 */
const RECOMMEND_HEADERS: ReadonlySet<string> = new Set([
  '推薦', '推薦遊戲', '推薦商品', '為你推薦', '為您推薦', '你可能也喜歡', '您可能也喜歡', '猜你喜歡', '相關商品', '相關推薦', '熱門商品', '熱門遊戲', '精選推薦', '更多推薦',
  'recommended', 'recommendedforyou', 'youmayalsolike', 'youmightalsolike', 'similaritems', 'relatedproducts', 'morelikethis', 'trending',
]);
const FREE_RE = /^(?:免費|免費遊玩|free|freetoplay)$/;
function recommendRects(ix: MoneyIx): Rect[] {
  if (ix.rec) return ix.rec;
  const out: Rect[] = [];
  for (const hd of ix.byY) {
    if (!RECOMMEND_HEADERS.has(ix.c.get(hd) ?? '')) continue;
    const h = Math.max(1, hd.rect.h);
    let edge = bottom(hd.rect), x1 = right(hd.rect), prices = 0, own = false;
    for (const o of band(ix, bottom(hd.rect) - 0.25 * h, bottom(hd.rect) + 60 * h)) {
      if (o === hd || o.rect.y < bottom(hd.rect) - 0.25 * h || Math.abs(o.rect.x - hd.rect.x) > 1.5 * h) continue;
      if (o.rect.y - edge > 10 * h) break;
      const c = ix.c.get(o) ?? '';
      if (isOwnMoneyLabel(o.text ?? '')) own = true;
      if (amountShaped(o.text ?? '') || FREE_RE.test(c)) prices++;
      edge = Math.max(edge, bottom(o.rect));
      x1 = Math.max(x1, right(o.rect));
    }
    if (prices >= 2 && !own) out.push({ x: hd.rect.x - 1.5 * h, y: hd.rect.y, w: x1 - hd.rect.x + 2.5 * h, h: edge - hd.rect.y + 0.5 * h });
  }
  ix.rec = out;
  return out;
}

/**
 * v1.6.1（QA 第 19 頁，PM 12-18）：利率、匯率不是使用者自己的錢。
 * - 利率類百分比（數字後面緊接著 %、同框沒有幣別記號，而且同框或標籤是利率、年利率、APR、牌告、利息、interest rate）不收。
 *   報酬率、損益、漲跌、收益、獲利率這類（自己的投資表現）照收（PM 12-18 裁定 ②；前端的「報酬率 +12.35%」鎖定測試）。
 * - 匯率區塊：匯率／牌告／利率類欄頭下方（間距 ≤ 10h），≥ 2 列「幣別標籤（美元 USD、日圓JPY…）＋同列右側的裸數字（< 1000、沒有千分位和幣別記號）」，
 *   區塊裡沒有本人的錢的標籤 → 區塊內的裸數字不收。外幣存款的餘額（「外幣存款」欄頭、有千分位或 ≥ 1000）照收。
 */
const PCT_RE = /\d(?:[.,]\d+)?\s?[%％]/;
/** compact 之後的文字（小寫、去空白）：利率類 → 百分比不收；表現類優先（「獲利率」含「利率」也照收） */
const INTEREST_RE = /利率|利息|牌告|(?<![a-z])apr(?![a-z])|interest/;
const PERFORMANCE_RE = /報酬|报酬|損益|损益|漲跌|涨跌|收益|獲利|获利|盈虧|盈亏|績效|绩效|return|yield|gain|pnl|p&l|roi|change|profit/;
const interestText = (c: string): boolean => INTEREST_RE.test(c) && !PERFORMANCE_RE.test(c);
const CUR_MARK_RE = new RegExp(`(?:${CURRENCY_PATTERN})|元|円|twd|ntd`, 'i');
const RATE_HEADER_RE = /匯率|汇率|牌告|利率|即期|現金買入|現金賣出|现金买入|现金卖出|exchangerate|fxrate|^rates?$/;
const FX_LABEL_RE = /(?:^|[^a-z])(?:usd|jpy|eur|cny|rmb|hkd|gbp|aud|cad|sgd|krw|thb|chf|nzd|zar|sek|myr|php|idr|vnd)(?:$|[^a-z])|美元|美金|日圓|日圆|日幣|日币|日元|歐元|欧元|人民幣|人民币|港幣|港币|英鎊|英镑|澳幣|澳币|加幣|加币|新加坡幣|新加坡币|韓元|韩元|泰銖|泰铢|瑞士法郎|紐幣|纽币|南非幣|南非币|瑞典幣|瑞典币/i;
const bareRate = (t: string): boolean => { const n = t.normalize('NFKC').trim(); return BARE_NUMBER_RE.test(n) && Math.abs(Number(n.replace(/[−]/g, '-'))) < 1000; };
const sameLine = (a: Rect, b: Rect): boolean => Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y) >= 0.5 * Math.min(a.h, b.h);

function fxRects(ix: MoneyIx): Rect[] {
  if (ix.fx) return ix.fx;
  const out: Rect[] = [];
  for (const hd of ix.byY) {
    if (!RATE_HEADER_RE.test(ix.c.get(hd) ?? '')) continue;
    const h = Math.max(1, hd.rect.h);
    let edge = bottom(hd.rect), x0 = hd.rect.x, x1 = right(hd.rect), rows = 0, own = false;
    for (const o of band(ix, bottom(hd.rect) - 0.25 * h, bottom(hd.rect) + 60 * h)) {
      if (o === hd || o.rect.y < bottom(hd.rect) - 0.25 * h || Math.abs(o.rect.x - hd.rect.x) > 3 * h) continue;
      if (o.rect.y - edge > 10 * h) break;
      const t = (o.text ?? '').normalize('NFKC');
      if (isOwnMoneyLabel(o.text ?? '')) own = true;
      if (!FX_LABEL_RE.test(t)) continue;
      const nums = band(ix, o.rect.y - ix.maxH, bottom(o.rect)).filter((r) => r !== o && r.rect.x >= right(o.rect) && sameLine(r.rect, o.rect) && bareRate(r.text ?? ''));
      if (!nums.length) continue;
      rows++;
      edge = Math.max(edge, bottom(o.rect));
      x0 = Math.min(x0, o.rect.x);
      x1 = Math.max(x1, ...nums.map((r) => right(r.rect)));
    }
    if (rows >= 2 && !own) out.push({ x: x0 - h, y: hd.rect.y, w: x1 - x0 + 2 * h, h: edge - hd.rect.y + 0.5 * h });
  }
  ix.fx = out;
  return out;
}

/**
 * v1.4：商品卡片的區域（給前端判斷讀不出字框旁的金額）。每個「加入購物車」這類標記往左右 3h、上下 5h 擴（h = 標記的字高），
 * 和 inProductCard 反過來看同一個範圍（價格框的字高和標記相近時一致）。
 */
export function productCardRects(ix: MoneyIx): Rect[] {
  const out: Rect[] = [];
  for (const o of ix.byY) {
    if (!PRODUCT_CARD_RE.test(ix.c.get(o) ?? '')) continue;
    const h = Math.max(1, o.rect.h);
    out.push({ x: o.rect.x - 3 * h, y: o.rect.y - 5 * h, w: o.rect.w + 6 * h, h: o.rect.h + 10 * h });
  }
  return [...out, ...recommendRects(ix)];
}

/** 商品卡片、菜單品項的價格：上下 5h 內、水平相近處有「加入購物車」「已售」「加點」這類按鈕或標記。 */
export function inProductCard(ix: MoneyIx, b: TextBox): boolean {
  const h = Math.max(1, b.rect.h);
  const zone: Rect = { x: b.rect.x - 3 * h, y: b.rect.y - 5 * h, w: b.rect.w + 6 * h, h: b.rect.h + 10 * h };
  return band(ix, zone.y - ix.maxH, bottom(zone)).some((o) => o !== b && xOverlap(o.rect, zone) && o.rect.y < bottom(zone) && bottom(o.rect) > zone.y && PRODUCT_CARD_RE.test(ix.c.get(o) ?? ''))
    || recommendRects(ix).some((r) => centerIn(b, r));
}

/** 規則判成一般金額、但在 v1.2 是自己的錢的框（SCOPE_OWN_MONEY 候選）。 */
export function ownMoneyBoxes(ix: MoneyIx, decisions: ReadonlyMap<string, Decision>, finance: boolean, blocks: readonly Rect[] = [], admin = false): string[] {
  const out: string[] = [];
  for (const b of ix.byY) {
    const d = decisions.get(b.id);
    if (!d || d.action !== 'keep') continue;
    const text = b.text ?? '';
    const keptAmount = KEPT_AMOUNT.has(d.reason);
    // (a) 自己的錢的標籤旁的單一金額（任何地方；表格欄只在金融頁裡遮）。v1.3 B：管理端頁面不算（第三方的餘額，PM Q1）
    if (!admin && keptAmount && d.reason !== 'OTHER_AMOUNT_FREE_TEXT') {
      const lab = labelOf(ix, b, d);
      if (lab && !lab.column && isOwnMoneyLabel(lab.text) && amountShaped(text)) {
        out.push(b.id);
        continue;
      }
    }
    // (b) 金融頁裡（v1.3 A：或摘要區塊裡）每一個金額形狀的框
    if (!(finance || blocks.some((r) => centerIn(b, r))) || NOT_MONEY_KEEP.has(d.reason)) continue;
    const nt = text.normalize('NFKC');
    if (!amountDominant(text) || DATE_TIME_RE.test(nt)) continue;
    const lab = labelOf(ix, b, d);
    const labC = lab ? compact(lab.text.normalize('NFKC')) : '';
    // v1.6.1（PM 12-18 裁定 (A)）：利率類百分比、匯率區塊的裸數字不是自己的錢
    if (PCT_RE.test(nt) && !CUR_MARK_RE.test(nt) && !PERFORMANCE_RE.test(compact(nt)) && (interestText(compact(nt)) || interestText(labC))) continue;
    if (bareRate(text) && fxRects(ix).some((r) => centerIn(b, r))) continue;
    // 沒有千分位的純數字（「125」）：欄頭或標籤是金額類的才算（信用卡帳單的「金額」欄）
    if (!(keptAmount || amountShaped(text) || (BARE_NUMBER_RE.test(nt) && MONEY_HEADER_RE.test(labC)))) continue;
    if ((lab && QUANTITY_RE.test(labC)) || inProductCard(ix, b)) continue;
    out.push(b.id);
  }
  return out.sort();
}
