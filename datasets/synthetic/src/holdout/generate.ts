/**
 * Holdout 合成場景產生器（獨立標註者撰寫，不參考分類器政策或 dev 產生器）。
 *
 * 版型刻意與 baseline（銀行總覽／券商下單／個資表單／登入／購物車）不同：
 * 電子錢包、保單、薪資單、信用卡帳單、英文持股、政府線上申辦、報價看板、
 * 加密貨幣／外匯、水電帳單、訂房結帳、帳號設定、聊天、Email、資產儀表板、
 * 存摺明細、商品列表、徵才頁。約 25% 場景疊加系統通知。
 *
 * 所有資料皆隨機產生；email 只用 example.com/.org/.net；不使用任何真實品牌名稱。
 * 標註決策見同目錄 README.md。
 */
import type { Rect, Scene, TruthKind } from '../schema.js';
import {
  Rng,
  SceneBuilder,
  ocrNoise,
  fakeTwId,
  maskMiddle,
  fakeMobile,
  fakeLandline,
  fakeEmail,
  fakeBankAccount,
  fakeMaskedAccount,
  fakeBrokerAccount,
  fakeCard,
  fakeMaskedCard,
  fakeName,
  fakeNameEn,
  fakeAddress,
  fakeBirthday,
  fmtAmount,
  withCommas,
  textWidth,
} from '../fake.js';

const W = 1920;
const H = 1080;

type Lang = 'zh' | 'en';
type C = { r: Rng; b: SceneBuilder; lang: Lang; f: number };
type Layout = { name: string; langs: Lang[]; build: (c: C) => { isPiiForm: boolean } };

// ---------------------------------------------------------------------------
// 額外假資料元件（不修改 fake.ts）
// ---------------------------------------------------------------------------
function maskName(r: Rng, name: string): string {
  if (name.length <= 2) return name[0] + r.pick(['○', '*', 'Ｏ']);
  return name[0] + r.pick(['○', '*', 'Ｏ']).repeat(name.length - 2) + name[name.length - 1];
}
function maskPhone(r: Rng): string {
  const d = '09' + r.digits(8);
  return r.pick([`${d.slice(0, 4)}-***-${d.slice(7)}`, `${d.slice(0, 4)}***${d.slice(7)}`, `09**-***-${d.slice(7)}`, `+886 9**-***-${d.slice(7)}`]);
}
function maskEmail(r: Rng): string {
  const e = fakeEmail(r);
  const [u, dom] = e.split('@') as [string, string];
  return r.pick([`${u[0]}***@${dom}`, `${u.slice(0, 2)}****${u.slice(-1)}@${dom}`]);
}
function maskId(r: Rng): string {
  const id = fakeTwId(r);
  return r.pick([maskMiddle(id, 3, 3), maskMiddle(id, 4, 2), maskMiddle(id, 1, 4)]);
}
function orderNo(r: Rng): string {
  return r.pick([`${2026}${r.digits(2)}${r.digits(2)}${r.digits(8)}`, `OD${r.digits(10)}`, `#${r.digits(9)}`, `${r.pick(['TW', 'A', 'SO'])}-${r.digits(4)}-${r.digits(6)}`]);
}
function invoiceNo(r: Rng): string {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  return `${L[r.int(0, L.length - 1)]}${L[r.int(0, L.length - 1)]}-${r.digits(8)}`;
}
function trackingNo(r: Rng): string {
  return r.pick([r.digits(12), `TW${r.digits(10)}`, `${r.digits(4)} ${r.digits(4)} ${r.digits(4)}`]);
}
function date(r: Rng, lang: Lang): string {
  const m = r.int(1, 12);
  const d = r.int(1, 28);
  if (lang === 'en') return r.pick([`2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${d}, 2026`, `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}/2026`]);
  return r.pick([`2026/${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`, `115/${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`, `${m}月${d}日`, `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`]);
}
function time(r: Rng): string {
  return `${String(r.int(0, 23)).padStart(2, '0')}:${String(r.int(0, 59)).padStart(2, '0')}`;
}
function fakePassword(r: Rng): string {
  return r.pick([`${r.pick(['Sun', 'Moon', 'Tea', 'Kiwi'])}${r.digits(4)}!`, `${r.pick(['abc', 'qwe', 'tw'])}${r.digits(6)}`]);
}
function dots(r: Rng): string {
  return r.pick(['●', '•', '*']).repeat(r.int(6, 12));
}
/** 依語系產生金額字串。 */
function money(c: C, n: number, dec?: number): string {
  if (c.lang === 'en') {
    const d = dec ?? (c.r.chance(0.4) ? 2 : 0);
    return c.r.pick([`NT$${withCommas(n, d)}`, `TWD ${withCommas(n, d)}`, `$${withCommas(n, d)}`, `NT$ ${withCommas(n, d)}`]);
  }
  return fmtAmount(c.r, n, undefined, dec);
}
function signedMoney(c: C, n: number): string {
  const s = money(c, Math.abs(n), 0);
  return (n < 0 ? '-' : c.r.chance(0.5) ? '+' : '') + s;
}
const zh = (c: C, a: string, e: string): string => (c.lang === 'zh' ? a : e);

// ---------------------------------------------------------------------------
// 共用外框
// ---------------------------------------------------------------------------
function osChrome(c: C): number {
  const { r, b } = c;
  // macOS menubar or Windows taskbar text (both non-sensitive)
  if (r.chance(0.5)) {
    b.add(zh(c, `12月13日 週日 ${time(r)}`, `Sun Dec 13 ${time(r)}`), 1680, 4, 13, 'text');
    b.add(zh(c, '檔案', 'File'), 90, 4, 13, 'text');
    b.add(zh(c, '編輯', 'Edit'), 140, 4, 13, 'text');
    b.add(zh(c, '顯示方式', 'View'), 190, 4, 13, 'text');
  } else {
    b.add(time(r), 1820, 1048, 12, 'text');
    b.add('2026/12/13', 1808, 1064, 11, 'text');
  }
  return 30;
}
function browserBar(c: C, url: string, tab: string, top: number): number {
  const { b } = c;
  b.add(tab, 24, top + 8, 13, 'text');
  b.add(url, 200, top + 46, 14, 'text');
  return top + 84;
}
function hNav(c: C, items: string[], x: number, y: number, font: number, gap = 36): void {
  let cx = x;
  for (const it of items) {
    const bx = c.b.add(it, cx, y, font, 'text');
    cx += bx.rect.w + gap;
  }
}
function vNav(c: C, items: string[], x: number, y: number, font: number, gap = 44): void {
  items.forEach((it, i) => c.b.add(it, x, y + i * gap, font, 'text'));
}
function footer(c: C, y: number): void {
  const { r, b } = c;
  b.add(zh(c, '隱私權政策', 'Privacy'), 80, y, 12, 'text');
  b.add(zh(c, '服務條款', 'Terms'), 180, y, 12, 'text');
  // 公司客服專線（非個人資料）
  if (r.chance(0.6)) b.add(zh(c, `客服專線 0800-${r.digits(3)}-${r.digits(3)}`, `Support 0800-${r.digits(3)}-${r.digits(3)}`), 300, y, 12, 'text');
  b.add('© 2026 Example Co.', 1600, y, 12, 'text');
}

// ---------------------------------------------------------------------------
// 版型
// ---------------------------------------------------------------------------

/** 電子錢包 App（手機鏡像視窗置中）。 */
function ewallet(c: C): { isPiiForm: boolean } {
  const { r, b, f } = c;
  const top = osChrome(c);
  const x0 = r.int(700, 760);
  let y = top + 60;
  b.add(zh(c, '手機鏡像', 'Phone Mirror'), x0, top + 10, 12, 'text');
  b.add(time(r), x0 + 20, y, 13, 'text');
  b.add('5G 82%', x0 + 340, y, 12, 'text');
  y += 40;
  b.add(zh(c, '我的錢包', 'My Wallet'), x0 + 20, y, f + 6, 'text');
  y += 50;
  const name = fakeName(r);
  b.add(c.lang === 'zh' ? maskName(r, name) : fakeNameEn(r), x0 + 20, y, f, 'pii_value');
  b.add(maskPhone(r), x0 + 200, y, f - 1, 'phone');
  y += 46;
  const bal = r.int(30, 98000);
  if (r.chance(0.55)) {
    b.add(r.pick(zh(c, '錢包餘額|可用餘額|儲值金餘額', 'Wallet balance|Available balance|Balance').split('|')), x0 + 20, y, f, 'label');
    b.add(money(c, bal), x0 + 20, y + 26, f + 14, 'balance_labeled');
  } else {
    // 無標籤：大數字放在遮罩帳戶下方
    b.add(r.pick([zh(c, `連結帳戶 ${fakeMaskedAccount(r)}`, `Linked ${fakeMaskedAccount(r)}`)]), x0 + 20, y, f - 1, 'account', { inline: true });
    b.add(money(c, bal), x0 + 20, y + 26, f + 14, 'balance_unlabeled');
    b.add(zh(c, '隱藏', 'Hide'), x0 + 330, y + 34, 12, 'text');
  }
  y += 86;
  const pts = r.int(100, 20000);
  b.add(zh(c, '點數', 'Points'), x0 + 20, y, f - 1, 'label');
  b.add(`${withCommas(pts)}${zh(c, ' 點', ' pts')}`, x0 + 80, y, f - 1, 'balance_labeled');
  if (r.chance(0.6)) b.add(zh(c, `可折抵 NT$ ${withCommas(pts)}`, `Worth NT$${withCommas(pts)}`), x0 + 210, y, 12, 'balance_labeled', { inline: true });
  y += 50;
  hNav(c, zh(c, '付款|收款|轉帳|儲值', 'Pay|Receive|Send|Top up').split('|'), x0 + 30, y, f - 1, 56);
  y += 50;
  if (r.chance(0.6)) {
    const promoAmt = r.pick([500, 1000, 2000]);
    b.add(zh(c, `儲值滿 NT$ ${withCommas(promoAmt)} 送 ${promoAmt / 20} 點`, `Top up NT$${withCommas(promoAmt)}, get ${promoAmt / 20} pts`), x0 + 20, y, 13, 'other_amount');
    y += 40;
  }
  b.add(zh(c, '最近交易', 'Recent activity'), x0 + 20, y, f + 1, 'text');
  b.add(zh(c, '查看全部', 'See all'), x0 + 320, y, 12, 'text');
  y += 38;
  const merchants = zh(c, '便利商店|咖啡店|停車費|早餐店|網購平台|加油站|手搖飲|轉帳給 ', 'Convenience store|Coffee shop|Parking|Bakery|Online mall|Gas station|Tea shop|Sent to ').split('|');
  const n = r.int(4, 7);
  for (let i = 0; i < n && y < 1000; i++) {
    let m = r.pick(merchants);
    let kind: TruthKind = 'text';
    if (m.startsWith('轉帳給') || m.startsWith('Sent to')) {
      m = m + (c.lang === 'zh' ? fakeName(r) : fakeNameEn(r));
      kind = 'pii_value';
    }
    b.add(m, x0 + 20, y, f - 1, kind, kind === 'pii_value' ? { inline: true } : {});
    b.add(`${date(r, c.lang)} ${time(r)}`, x0 + 20, y + 20, 11, 'text');
    b.add(signedMoney(c, -r.int(25, 3500)), x0 + 280, y + 6, f - 1, 'other_amount');
    y += 52;
  }
  return { isPiiForm: false };
}

/** 保單明細頁 + 推薦商品。 */
function insurance(c: C): { isPiiForm: boolean } {
  const { r, b, f } = c;
  let y = browserBar(c, 'https://insure.example.com/policy/detail', zh(c, '保單明細', 'Policy detail'), osChrome(c));
  hNav(c, zh(c, '首頁|我的保單|理賠申請|繳費紀錄|線上投保', 'Home|My policies|Claims|Payments|Buy online').split('|'), 80, y, 15);
  y += 60;
  vNav(c, zh(c, '保單總覽|保單明細|受益人|契約變更|電子保單', 'Overview|Detail|Beneficiaries|Changes|e-Policy').split('|'), 80, y, 14);
  const x = 320;
  b.add(zh(c, `${r.pick(['安心', '樂活', '富貴', '康健'])}終身${r.pick(['壽險', '醫療險', '投資型保險'])}`, `${r.pick(['Secure', 'Vital', 'Prime'])} Whole Life Plan`), x, y, f + 8, 'text');
  y += 54;
  const inline = c.lang === 'zh' && r.chance(0.4);
  const rows: [string, () => string, TruthKind][] = [
    [zh(c, '保單號碼', 'Policy no.'), () => `${r.pick(['L', 'P', 'UL'])}${r.digits(9)}`, 'account'],
    [zh(c, '要保人', 'Policyholder'), () => (c.lang === 'zh' ? fakeName(r) : fakeNameEn(r)), 'pii_value'],
    [zh(c, '被保險人', 'Insured'), () => (c.lang === 'zh' ? fakeName(r) : fakeNameEn(r)), 'pii_value'],
    [zh(c, '身分證字號', 'ID no.'), () => maskId(r), 'id_number'],
    [zh(c, '出生日期', 'Date of birth'), () => fakeBirthday(r), 'pii_value'],
    [zh(c, '契約生效日', 'Effective date'), () => date(r, c.lang), 'text'],
    [zh(c, '繳費別', 'Payment mode'), () => zh(c, r.pick(['年繳', '半年繳', '月繳']), r.pick(['Annual', 'Monthly'])), 'text'],
    [zh(c, '保險金額', 'Sum insured'), () => money(c, r.pick([500000, 1000000, 2000000, 3000000])), 'other_amount'],
    [zh(c, '應繳保費', 'Premium'), () => money(c, r.int(80, 900) * 100), 'other_amount'],
    [zh(c, '扣款帳戶', 'Debit account'), () => fakeMaskedAccount(r), 'account'],
    [zh(c, '扣款信用卡', 'Debit card'), () => fakeMaskedCard(r), 'card'],
  ];
  for (const [lab, val, kind] of rows) {
    if (r.chance(0.15) && kind !== 'pii_value') continue;
    if (inline && kind !== 'text') {
      b.add(`${lab}：${val()}`, x, y, f, kind, { inline: true });
    } else {
      b.add(lab, x, y, f, 'label');
      b.add(val(), x + 180, y, f, kind);
    }
    y += f + 22;
  }
  y += 16;
  b.add(zh(c, '保單價值', 'Policy value'), x, y, f + 2, 'text');
  y += 40;
  const pv: [string, TruthKind][] = [
    [zh(c, r.pick(['保單帳戶價值', '保單價值準備金', '預估解約金']), r.pick(['Account value', 'Cash surrender value'])), 'balance_labeled'],
    [zh(c, '累計已繳保費', 'Total premiums paid'), 'other_amount'],
  ];
  for (const [lab, kind] of pv) {
    b.add(lab, x, y, f, 'label');
    b.add(money(c, r.int(20000, 2500000)), x + 220, y, f + 2, kind);
    y += f + 26;
  }
  b.add(zh(c, '受益人', 'Beneficiary'), x, y, f, 'label');
  b.add(c.lang === 'zh' ? fakeName(r) : fakeNameEn(r), x + 180, y, f, 'pii_value');
  b.add(zh(c, r.pick(['配偶', '子女', '父母']), r.pick(['Spouse', 'Child'])), x + 320, y, f, 'text');
  // 右側推薦商品
  const px = 1320;
  let py = 230;
  b.add(zh(c, '為您推薦', 'Recommended'), px, py, f + 2, 'text');
  py += 44;
  for (let i = 0; i < r.int(2, 3); i++) {
    b.add(zh(c, `${r.pick(['旅平險', '防癌險', '長照險', '意外險'])}方案 ${String.fromCharCode(65 + i)}`, `${r.pick(['Travel', 'Cancer', 'Accident'])} plan ${String.fromCharCode(65 + i)}`), px, py, f, 'text');
    b.add(zh(c, `年繳保費 ${money(c, r.int(12, 300) * 100)} 起`, `From ${money(c, r.int(12, 300) * 100)}/yr`), px, py + 26, f - 1, 'other_amount');
    b.add(zh(c, `保額最高 ${money(c, r.pick([1000000, 3000000, 5000000]))}`, `Coverage up to ${money(c, r.pick([1000000, 3000000]))}`), px, py + 50, f - 1, 'other_amount');
    b.add(zh(c, '了解更多', 'Learn more'), px, py + 76, 13, 'text');
    py += 130;
  }
  footer(c, 1020);
  return { isPiiForm: false };
}

/** 薪資單（薪資金額視為 other_amount；累計專戶視為餘額）。 */
function payroll(c: C): { isPiiForm: boolean } {
  const { r, b, f } = c;
  let y = browserBar(c, 'https://hr.example.com/payslip/2026-11', zh(c, '薪資查詢', 'Payslip'), osChrome(c));
  b.add(zh(c, '範例科技股份有限公司', 'Example Tech Co., Ltd.'), 560, y, f + 4, 'text');
  y += 40;
  b.add(zh(c, '2026 年 11 月 薪資明細', 'Payslip - November 2026'), 560, y, f + 8, 'text');
  y += 60;
  const info: [string, string, TruthKind][] = [
    [zh(c, '員工編號', 'Employee ID'), `E${r.digits(5)}`, 'text'],
    [zh(c, '姓名', 'Name'), c.lang === 'zh' ? fakeName(r) : fakeNameEn(r), 'pii_value'],
    [zh(c, '部門', 'Department'), zh(c, r.pick(['研發部', '業務部', '財務部']), r.pick(['R&D', 'Sales', 'Finance'])), 'text'],
    [zh(c, '身分證字號', 'ID no.'), maskId(r), 'id_number'],
    [zh(c, '入帳帳戶', 'Deposit account'), r.chance(0.5) ? fakeBankAccount(r) : fakeMaskedAccount(r), 'account'],
    [zh(c, '發薪日', 'Pay date'), date(r, c.lang), 'text'],
  ];
  info.forEach(([l, v, k], i) => {
    const cx = 560 + (i % 2) * 420;
    const cy = y + Math.floor(i / 2) * 34;
    b.add(l, cx, cy, f, 'label');
    b.add(v, cx + 180, cy, f, k);
  });
  y += 130;
  b.add(zh(c, '應發項目', 'Earnings'), 560, y, f + 2, 'text');
  b.add(zh(c, '應扣項目', 'Deductions'), 980, y, f + 2, 'text');
  y += 38;
  const earn = zh(c, '本薪|伙食津貼|職務加給|加班費|績效獎金', 'Base salary|Meal allowance|Position allowance|Overtime|Bonus').split('|');
  const ded = zh(c, '勞保自付額|健保自付額|勞退自提|所得稅|福利金', 'Labor insurance|Health insurance|Pension (self)|Income tax|Welfare fund').split('|');
  let sumE = 0;
  let sumD = 0;
  for (let i = 0; i < 5; i++) {
    const e = i === 0 ? r.int(32000, 120000) : r.int(0, 9000);
    const d = r.int(200, 4500);
    sumE += e;
    sumD += d;
    b.add(earn[i] as string, 560, y, f, 'label');
    b.add(withCommas(e), 820, y, f, 'other_amount');
    b.add(ded[i] as string, 980, y, f, 'label');
    b.add(withCommas(d), 1240, y, f, 'other_amount');
    y += f + 18;
  }
  y += 10;
  b.add(zh(c, '應發合計', 'Gross pay'), 560, y, f, 'label');
  b.add(withCommas(sumE), 820, y, f, 'other_amount');
  b.add(zh(c, '應扣合計', 'Total deductions'), 980, y, f, 'label');
  b.add(withCommas(sumD), 1240, y, f, 'other_amount');
  y += 46;
  b.add(zh(c, '實發金額', 'Net pay'), 560, y, f + 4, 'label');
  b.add(money(c, sumE - sumD), 760, y, f + 4, 'other_amount');
  y += 60;
  b.add(zh(c, '其他資訊', 'Other'), 560, y, f + 2, 'text');
  y += 36;
  b.add(zh(c, '特休剩餘', 'PTO remaining'), 560, y, f, 'label');
  b.add(zh(c, `${r.int(0, 14)} 天`, `${r.int(0, 14)} days`), 760, y, f, 'text');
  y += 32;
  b.add(zh(c, '勞退個人專戶累計', 'Pension account accumulated'), 560, y, f, 'label');
  b.add(money(c, r.int(50000, 1800000)), 860, y, f, 'balance_labeled');
  if (r.chance(0.5)) {
    y += 32;
    b.add(zh(c, '員工持股信託累計市值', 'ESPP holdings value'), 560, y, f, 'label');
    b.add(money(c, r.int(10000, 900000)), 860, y, f, 'balance_labeled');
  }
  b.add(zh(c, '列印', 'Print'), 1300, 200, 14, 'text');
  b.add(zh(c, '下載 PDF', 'Download PDF'), 1380, 200, 14, 'text');
  return { isPiiForm: false };
}

/** 信用卡帳單（應繳金額 = other_amount；可用額度與紅利點數 = 餘額）。 */
function cardBill(c: C): { isPiiForm: boolean } {
  const { r, b, f } = c;
  let y = browserBar(c, 'https://card.example.com/ebill', zh(c, '電子帳單', 'e-Statement'), osChrome(c));
  hNav(c, zh(c, '帳單查詢|未出帳消費|分期付款|紅利兌換|卡片管理', 'Statements|Unbilled|Installments|Rewards|Cards').split('|'), 120, y, 15);
  y += 60;
  b.add(zh(c, '2026 年 11 月 信用卡帳單', 'November 2026 Statement'), 120, y, f + 8, 'text');
  y += 56;
  b.add(zh(c, '持卡人', 'Cardholder'), 120, y, f, 'label');
  b.add(c.lang === 'zh' ? (r.chance(0.5) ? maskName(r, fakeName(r)) : fakeName(r)) : fakeNameEn(r), 240, y, f, 'pii_value');
  b.add(zh(c, '卡號', 'Card'), 520, y, f, 'label');
  b.add(fakeMaskedCard(r), 590, y, f, 'card');
  y += 40;
  // 摘要格
  const box: [string, string, TruthKind][] = [
    [zh(c, '本期應繳總額', 'Total amount due'), money(c, r.int(1200, 180000)), 'other_amount'],
    [zh(c, '最低應繳金額', 'Minimum payment'), money(c, r.int(1000, 9000)), 'other_amount'],
    [zh(c, '繳款截止日', 'Payment due date'), date(r, c.lang), 'text'],
    [zh(c, '信用額度', 'Credit limit'), money(c, r.pick([50000, 120000, 200000, 350000, 600000])), 'other_amount'],
    [zh(c, '可用額度', 'Available credit'), money(c, r.int(3000, 500000)), 'balance_labeled'],
    [zh(c, '紅利點數', 'Reward points'), withCommas(r.int(100, 90000)), 'balance_labeled'],
  ];
  box.forEach(([l, v, k], i) => {
    const cx = 120 + (i % 3) * 400;
    const cy = y + Math.floor(i / 3) * 80;
    b.add(l, cx, cy, f - 1, 'label');
    b.add(v, cx, cy + 26, f + 6, k);
  });
  y += 180;
  if (r.chance(0.6)) {
    b.add(zh(c, '專屬繳款帳號', 'Your payment account'), 120, y, f, 'label');
    b.add(`${r.digits(4)}-${r.digits(4)}-${r.digits(4)}-${r.digits(4)}`, 330, y, f, 'account');
    y += 44;
  }
  const cols = zh(c, '消費日|入帳日|交易說明|金額|幣別', 'Txn date|Post date|Description|Amount|Ccy').split('|');
  const cx = [120, 300, 480, 1000, 1200];
  cols.forEach((t, i) => b.add(t, cx[i] as number, y, f, 'label'));
  y += 36;
  const desc = zh(c, '超市|線上影音訂閱|高鐵票|加油站|百貨公司|餐廳|國外網購|分期 3/12|年費|循環利息', 'Supermarket|Streaming sub|Rail ticket|Gas|Dept. store|Restaurant|Overseas online|Installment 3/12|Annual fee|Interest').split('|');
  for (let i = 0; i < r.int(5, 9); i++) {
    b.add(date(r, 'zh').slice(-5), cx[0] as number, y, f - 1, 'text');
    b.add(date(r, 'zh').slice(-5), cx[1] as number, y, f - 1, 'text');
    b.add(r.pick(desc), cx[2] as number, y, f - 1, 'text');
    b.add(withCommas(r.int(-2000, 25000)), cx[3] as number, y, f - 1, 'other_amount');
    b.add(r.pick(['TWD', 'TWD', 'USD', 'JPY']), cx[4] as number, y, f - 1, 'text');
    y += f + 16;
  }
  footer(c, 1030);
  return { isPiiForm: false };
}

/** 英文證券持股頁。 */
function holdingsEn(c: C): { isPiiForm: boolean } {
  const { r, b, f } = c;
  let y = browserBar(c, 'https://trade.example.com/portfolio', 'Portfolio', osChrome(c));
  hNav(c, ['Overview', 'Positions', 'Orders', 'Activity', 'Research', 'Transfer'], 60, y, 15);
  b.add(`Acct ${fakeBrokerAccount(r)}`, 1500, y, 14, 'account', { inline: true });
  b.add(fakeNameEn(r), 1720, y, 14, 'pii_value');
  y += 60;
  const cards: [string, TruthKind][] = [
    [r.pick(['Total assets', 'Account value', 'Net liquidation value']), 'balance_labeled'],
    [r.pick(['Cash available', 'Buying power', 'Settled cash']), 'balance_labeled'],
    ["Today's P/L", 'other_amount'],
    ['Unrealized P/L', 'other_amount'],
  ];
  cards.forEach(([l, k], i) => {
    const x = 60 + i * 330;
    b.add(l, x, y, 13, 'label');
    b.add(k === 'other_amount' ? signedMoney(c, r.int(-90000, 90000)) : money(c, r.int(5000, 8000000), 2), x, y + 24, f + 8, k);
  });
  y += 90;
  if (r.chance(0.5)) {
    b.add('Settlement (T+2)', 60, y, 13, 'label');
    b.add(signedMoney(c, r.int(-300000, 300000)), 220, y, 14, 'balance_labeled');
    y += 40;
  }
  const hdr = ['Symbol', 'Name', 'Qty', 'Avg cost', 'Last', 'Market value', 'Unrl. P/L', '%'];
  const hx = [60, 160, 460, 560, 700, 840, 1020, 1170];
  hdr.forEach((h, i) => b.add(h, hx[i] as number, y, 13, 'label'));
  y += 34;
  const stocks: [string, string][] = [['2330', 'Semicon Mfg'], ['2317', 'Precision Ind.'], ['0050', 'TW Top 50 ETF'], ['2454', 'Chip Design'], ['2881', 'Fin. Holding'], ['2603', 'Marine Lines'], ['00878', 'High Div ETF'], ['3008', 'Optics Co'], ['2412', 'Telecom Co'], ['1301', 'Plastics Co']];
  const n = r.int(5, 10);
  for (let i = 0; i < n; i++) {
    const [sym, nm] = stocks[i] as [string, string];
    const qty = r.int(1, 30) * 1000 * (r.chance(0.3) ? 0.01 : 1);
    const px = r.int(15, 1200) + r.int(0, 99) / 100;
    b.add(sym, hx[0] as number, y, f, 'text');
    b.add(nm, hx[1] as number, y, f, 'text');
    b.add(withCommas(qty), hx[2] as number, y, f, 'text');
    b.add(withCommas(px * (0.8 + r.next() * 0.4), 2), hx[3] as number, y, f, 'other_amount');
    b.add(withCommas(px, 2), hx[4] as number, y, f, 'other_amount');
    b.add(withCommas(qty * px, 0), hx[5] as number, y, f, 'balance_unlabeled');
    b.add(signedMoney(c, r.int(-50000, 80000)), hx[6] as number, y, f, 'other_amount');
    b.add(`${(r.next() * 30 - 10).toFixed(2)}%`, hx[7] as number, y, f, 'text');
    y += f + 18;
  }
  // 右側 watchlist
  let wy = 260;
  b.add('Watchlist', 1450, wy, 15, 'text');
  wy += 36;
  for (let i = 0; i < 8; i++) {
    b.add(String(r.int(1101, 9958)), 1450, wy, 14, 'text');
    b.add(withCommas(r.int(10, 900) + r.int(0, 99) / 100, 2), 1560, wy, 14, 'other_amount');
    b.add(`${r.chance(0.5) ? '+' : '-'}${(r.next() * 5).toFixed(2)}%`, 1680, wy, 14, 'text');
    wy += 34;
  }
  return { isPiiForm: false };
}

/** 政府線上申辦表單：標籤在輸入框上方。 */
function govForm(c: C): { isPiiForm: boolean } {
  const { r, b, f } = c;
  let y = browserBar(c, 'https://eservice.example.gov.tw/apply', zh(c, '線上申辦', 'e-Service'), osChrome(c));
  b.add(zh(c, '○○市政府 線上申辦服務', 'City e-Service Portal'), 360, y, f + 6, 'text');
  b.add(zh(c, `案件編號 ${r.digits(13)}`, `Case no. ${r.digits(13)}`), 1300, y + 4, 13, 'text');
  y += 50;
  hNav(c, zh(c, '1 填寫資料|2 確認內容|3 送出完成', '1 Details|2 Review|3 Submit').split('|'), 360, y, 14, 80);
  y += 50;
  b.add(zh(c, `${r.pick(['低收入戶', '育兒津貼', '敬老卡', '租屋補助'])}申請`, `${r.pick(['Childcare subsidy', 'Rent subsidy', 'Senior card'])} application`), 360, y, f + 4, 'text');
  y += 50;
  const ph = (t: string) => zh(c, `請輸入${t}`, `e.g. ${t}`);
  type F = [string, () => string, TruthKind, string];
  const fields: F[] = [
    [zh(c, '申請人姓名 *', 'Full name *'), () => (c.lang === 'zh' ? fakeName(r) : fakeNameEn(r)), 'pii_value', zh(c, '姓名', 'Wang Da-Ming')],
    [zh(c, '身分證統一編號 *', 'National ID *'), () => fakeTwId(r), 'id_number', zh(c, '身分證字號', 'A123456789')],
    [zh(c, '出生日期 *', 'Date of birth *'), () => fakeBirthday(r), 'pii_value', zh(c, '民國年/月/日', 'YYYY/MM/DD')],
    [zh(c, '行動電話 *', 'Mobile *'), () => fakeMobile(r), 'phone', zh(c, '手機號碼', '0912-345-678')],
    [zh(c, '市內電話', 'Home phone'), () => fakeLandline(r), 'phone', zh(c, '市話（選填）', '(02)2345-6789')],
    [zh(c, '電子郵件', 'Email'), () => fakeEmail(r), 'email', zh(c, '電子郵件', 'name@example.com')],
    [zh(c, '戶籍地址 *', 'Registered address *'), () => fakeAddress(r), 'pii_value', zh(c, '戶籍地址', 'No. 1, Sec. 1, ...')],
    [zh(c, '職業', 'Occupation'), () => zh(c, r.pick(['服務業', '軍公教', '家管', '自由業', '學生']), r.pick(['Teacher', 'Engineer', 'Homemaker'])), 'input_value', zh(c, '職業', 'Engineer')],
    [zh(c, '家庭年收入', 'Household income'), () => zh(c, r.pick(['50 萬以下', '50~100 萬', '100~200 萬']), r.pick(['< 500k', '500k - 1M', '1M - 2M'])), 'input_value', zh(c, '請選擇', 'Select')],
    [zh(c, '補助款入帳帳號 *', 'Bank account for payment *'), () => fakeBankAccount(r), 'account', zh(c, '銀行帳號', '000-00-000000-0')],
    [zh(c, '申請事由', 'Reason'), () => zh(c, r.pick(['家中新生兒', '租屋於本市', '收入未達標準']), r.pick(['New baby', 'Renting in city'])), 'input_value', zh(c, '簡述申請原因', 'Short description')],
  ];
  const colX = [360, 860];
  let col = 0;
  let rowY = y;
  for (const [lab, val, kind, phText] of fields) {
    const x = colX[col] as number;
    b.add(lab, x, rowY, f - 1, 'label');
    const empty = r.chance(0.15);
    if (empty) b.add(ph(phText), x + 12, rowY + 30, f, 'placeholder');
    else {
      const v = val();
      b.add(v, x + 12, rowY + 30, f, kind);
    }
    col++;
    if (col === 2) {
      col = 0;
      rowY += 84;
    }
  }
  rowY += 90;
  b.add(zh(c, '圖形驗證碼', 'Captcha'), 360, rowY, f - 1, 'label');
  b.add(r.pick(['8K3Q', 'X7M2', '4PZ9']), 372, rowY + 30, f, 'input_value');
  b.add(zh(c, '規費', 'Fee'), 860, rowY, f - 1, 'label');
  b.add(money(c, r.pick([0, 50, 100, 200])), 860, rowY + 30, f, 'other_amount');
  b.add(zh(c, '上一步', 'Back'), 360, rowY + 90, 15, 'text');
  b.add(zh(c, '下一步', 'Next'), 520, rowY + 90, 15, 'text');
  b.add(zh(c, '暫存', 'Save draft'), 680, rowY + 90, 15, 'text');
  return { isPiiForm: true };
}

/** 報價看板：大量價格。 */
function quoteBoard(c: C): { isPiiForm: boolean } {
  const { r, b } = c;
  const f = c.f - 1;
  let y = osChrome(c) + 20;
  b.add(zh(c, '即時報價看盤', 'Live Quotes'), 40, y, 18, 'text');
  b.add(zh(c, `加權指數 ${withCommas(r.int(18000, 26000) + r.int(0, 99) / 100, 2)}`, `TAIEX ${withCommas(r.int(18000, 26000) + r.int(0, 99) / 100, 2)}`), 300, y, 16, 'text');
  b.add(`${r.chance(0.5) ? '▲' : '▼'} ${(r.next() * 300).toFixed(2)}`, 560, y, 16, 'text');
  b.add(zh(c, `成交金額 ${withCommas(r.int(2000, 6000))} 億`, `Turnover ${withCommas(r.int(2000, 6000))}00M`), 720, y, 16, 'other_amount');
  y += 50;
  const hdr = zh(c, '代號|名稱|成交|漲跌|漲跌幅|買進|賣出|總量', 'Code|Name|Last|Chg|Chg%|Bid|Ask|Vol').split('|');
  const names = zh(c, '電子|金控|航運|塑化|鋼鐵|光電|半導體|生技|觀光|食品|紡織|水泥', 'Elec|FinHold|Marine|Chem|Steel|Optic|Semi|Bio|Tour|Food|Textile|Cement').split('|');
  const blocks = r.pick([1, 2]);
  const rowsPer = r.int(14, 20);
  for (let bl = 0; bl < blocks; bl++) {
    const x0 = 40 + bl * 900;
    const hx = [0, 80, 220, 320, 410, 510, 610, 710].map((v) => v + x0);
    hdr.forEach((h, i) => b.add(h, hx[i] as number, y, f, 'label'));
    let ry = y + 32;
    for (let i = 0; i < rowsPer; i++) {
      const p = r.int(10, 1500) + r.int(0, 20) * 0.05;
      b.add(String(r.int(1101, 9962)), hx[0] as number, ry, f, 'text');
      b.add(`${r.pick(names)}${r.int(1, 9)}`, hx[1] as number, ry, f, 'text');
      b.add(withCommas(p, p < 100 ? 2 : 1), hx[2] as number, ry, f, 'other_amount');
      b.add(`${r.chance(0.5) ? '+' : '-'}${(r.next() * p * 0.05).toFixed(2)}`, hx[3] as number, ry, f, 'text');
      b.add(`${(r.next() * 10).toFixed(2)}%`, hx[4] as number, ry, f, 'text');
      b.add(withCommas(p - 0.5, 1), hx[5] as number, ry, f, 'other_amount');
      b.add(withCommas(p + 0.5, 1), hx[6] as number, ry, f, 'other_amount');
      b.add(withCommas(r.int(10, 90000)), hx[7] as number, ry, f, 'text');
      ry += f + 14;
    }
  }
  if (blocks === 1 || r.chance(0.5)) {
    // 小型「我的庫存」面板
    const px = blocks === 1 ? 1100 : 1400;
    let py = blocks === 1 ? 140 : 860;
    if (blocks === 2) {
      // 放到右下，避免與表格重疊
      py = 900;
    }
    b.add(zh(c, '我的庫存', 'My positions'), px, py, 15, 'text');
    b.add(zh(c, '庫存市值', 'Holdings value'), px, py + 32, 14, 'label');
    b.add(money(c, r.int(10000, 9000000)), px + 140, py + 32, 14, 'balance_labeled');
    b.add(zh(c, '今日損益', "Today's P/L"), px, py + 60, 14, 'label');
    b.add(signedMoney(c, r.int(-50000, 50000)), px + 140, py + 60, 14, 'other_amount');
    b.add(zh(c, '交割款', 'Settlement'), px, py + 88, 14, 'label');
    b.add(signedMoney(c, r.int(-500000, 500000)), px + 140, py + 88, 14, 'balance_labeled');
  }
  return { isPiiForm: false };
}

/** 加密貨幣交易所或外匯頁。 */
function cryptoFx(c: C): { isPiiForm: boolean } {
  const { r, b, f } = c;
  let y = browserBar(c, r.chance(0.5) ? 'https://exchange.example.net/trade/BTC_USDT' : 'https://fx.example.com/rates', zh(c, '交易', 'Trade'), osChrome(c));
  if (r.chance(0.55)) {
    // crypto
    hNav(c, zh(c, '現貨|合約|理財|資產|訂單', 'Spot|Futures|Earn|Assets|Orders').split('|'), 40, y, 15);
    y += 50;
    const pairs = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'XRP/USDT', 'ADA/USDT', 'DOGE/USDT', 'BNB/USDT', 'LTC/USDT'];
    pairs.forEach((p, i) => {
      b.add(p, 40, y + i * 32, 14, 'text');
      b.add(withCommas(r.int(0, 98000) + r.next(), r.chance(0.5) ? 2 : 4), 170, y + i * 32, 14, 'other_amount');
      b.add(`${r.chance(0.5) ? '+' : '-'}${(r.next() * 8).toFixed(2)}%`, 300, y + i * 32, 14, 'text');
    });
    // order book
    b.add(zh(c, '委託簿', 'Order book'), 460, y, 15, 'text');
    b.add(zh(c, '價格(USDT)', 'Price(USDT)'), 460, y + 30, 13, 'label');
    b.add(zh(c, '數量(BTC)', 'Amount(BTC)'), 600, y + 30, 13, 'label');
    const mid = r.int(60000, 98000);
    for (let i = 0; i < 12; i++) {
      b.add(withCommas(mid + (6 - i) * 0.5, 2), 460, y + 60 + i * 26, 13, 'other_amount');
      b.add((r.next() * 2).toFixed(5), 600, y + 60 + i * 26, 13, 'text');
    }
    // order form
    const fx = 800;
    b.add(zh(c, '限價買入', 'Limit buy'), fx, y, 15, 'text');
    b.add(zh(c, '可用', 'Avbl'), fx, y + 34, 13, 'label');
    b.add(`${withCommas(r.int(0, 50000) + r.next(), 2)} USDT`, fx + 60, y + 34, 13, 'balance_labeled');
    b.add(zh(c, '價格', 'Price'), fx, y + 70, 13, 'label');
    b.add(withCommas(mid, 2), fx + 80, y + 70, 14, 'other_amount');
    b.add(zh(c, '數量', 'Amount'), fx, y + 106, 13, 'label');
    b.add((r.next()).toFixed(4), fx + 80, y + 106, 14, 'text');
    b.add(zh(c, '交易額', 'Total'), fx, y + 142, 13, 'label');
    b.add(withCommas(mid * 0.3, 2), fx + 80, y + 142, 14, 'other_amount');
    b.add(zh(c, '手續費 0.1%', 'Fee 0.1%'), fx, y + 178, 12, 'text');
    // assets panel
    const ax = 1300;
    b.add(zh(c, '我的資產', 'My assets'), ax, y, 15, 'text');
    if (r.chance(0.5)) {
      b.add(zh(c, '預估總資產', 'Estimated balance'), ax, y + 34, 13, 'label');
      b.add(`≈ ${money(c, r.int(1000, 3000000), 2)}`, ax, y + 58, 20, 'balance_labeled');
    } else {
      // 無標籤：資產頁標題下的大數字
      b.add(`≈ ${money(c, r.int(1000, 3000000), 2)}`, ax, y + 40, 22, 'balance_unlabeled');
    }
    const coins = ['BTC', 'ETH', 'USDT', 'SOL'];
    coins.forEach((co, i) => {
      const yy = y + 110 + i * 40;
      b.add(co, ax, yy, 14, 'text');
      b.add((r.next() * (co === 'USDT' ? 20000 : 5)).toFixed(co === 'USDT' ? 2 : 6), ax + 100, yy, 14, 'balance_unlabeled');
      b.add(`≈ $${withCommas(r.int(10, 90000), 2)}`, ax + 260, yy, 14, 'balance_unlabeled');
    });
  } else {
    // 外匯牌告 + 外幣帳戶
    b.add(zh(c, '外幣匯率牌告', 'FX Rate Board'), 120, y, 20, 'text');
    b.add(zh(c, `掛牌時間 ${date(r, 'zh')} ${time(r)}`, `Updated ${date(r, 'en')} ${time(r)}`), 420, y + 4, 13, 'text');
    y += 46;
    const hdr = zh(c, '幣別|現金買入|現金賣出|即期買入|即期賣出', 'Currency|Cash buy|Cash sell|Spot buy|Spot sell').split('|');
    hdr.forEach((h, i) => b.add(h, 120 + i * 170, y, 14, 'label'));
    y += 34;
    const ccys: [string, number][] = [['USD', 32.1], ['JPY', 0.21], ['EUR', 34.6], ['HKD', 4.1], ['GBP', 40.2], ['AUD', 20.5], ['CNY', 4.4], ['SGD', 23.9]];
    for (const [cc, base] of ccys) {
      b.add(cc, 120, y, 14, 'text');
      for (let i = 1; i < 5; i++) b.add((base * (1 + (r.next() - 0.5) * 0.02)).toFixed(base < 1 ? 4 : 3), 120 + i * 170, y, 14, 'other_amount');
      y += 32;
    }
    // 右側外幣帳戶卡片（無餘額字樣）
    let ay = 220;
    const ax = 1150;
    b.add(zh(c, '我的外幣帳戶', 'My FX accounts'), ax, ay, 16, 'text');
    ay += 40;
    for (let i = 0; i < r.int(2, 3); i++) {
      b.add(zh(c, '外幣綜合存款', 'Multi-currency deposit'), ax, ay, 14, 'text');
      b.add(fakeMaskedAccount(r), ax + 260, ay, 14, 'account');
      b.add(`${r.pick(['USD', 'JPY', 'EUR'])} ${withCommas(r.int(10, 90000) + r.next(), 2)}`, ax, ay + 28, 20, 'balance_unlabeled');
      ay += 90;
    }
    b.add(zh(c, '試算', 'Calculator'), ax, ay + 10, 15, 'text');
    b.add(zh(c, '兌換金額', 'Amount to convert'), ax, ay + 44, 13, 'label');
    b.add(money(c, r.int(1, 200) * 1000), ax + 160, ay + 44, 14, 'other_amount');
  }
  return { isPiiForm: false };
}

/** 水電帳單。 */
function utilityBill(c: C): { isPiiForm: boolean } {
  const { r, b, f } = c;
  let y = browserBar(c, 'https://bill.example.com/electricity', zh(c, '電子帳單', 'e-Bill'), osChrome(c));
  const kind = r.pick(zh(c, '電費|水費|瓦斯費', 'Electricity|Water|Gas').split('|'));
  b.add(zh(c, `${kind}電子帳單`, `${kind} bill`), 480, y, f + 8, 'text');
  y += 60;
  const inlineMode = c.lang === 'zh' && r.chance(0.4);
  const info: [string, string, TruthKind][] = [
    [zh(c, '用戶編號', 'Customer no.'), `${r.digits(2)}-${r.digits(2)}-${r.digits(4)}-${r.digits(2)}-${r.digits(1)}`, 'account'],
    [zh(c, '用戶名稱', 'Customer'), c.lang === 'zh' ? maskName(r, fakeName(r)) : fakeNameEn(r), 'pii_value'],
    [zh(c, '用電地址', 'Service address'), fakeAddress(r), 'pii_value'],
    [zh(c, '計費期間', 'Billing period'), `${date(r, c.lang)} ~ ${date(r, c.lang)}`, 'text'],
    [zh(c, '本期用量', 'Usage'), `${r.int(80, 900)} ${zh(c, '度', 'kWh')}`, 'text'],
    [zh(c, '收據號碼', 'Receipt no.'), invoiceNo(r), 'text'],
  ];
  for (const [l, v, k] of info) {
    if (inlineMode && k !== 'text') b.add(`${l}：${v}`, 480, y, f, k, { inline: true });
    else {
      b.add(l, 480, y, f, 'label');
      b.add(v, 640, y, f, k);
    }
    y += f + 20;
  }
  y += 20;
  b.add(zh(c, '費用明細', 'Charges'), 480, y, f + 2, 'text');
  y += 38;
  const items = zh(c, '基本費|流動費用|夏月加收|公共設施分攤|營業稅|節能減免', 'Base charge|Usage charge|Summer surcharge|Common area|Tax|Energy saving credit').split('|');
  let total = 0;
  for (const it of items) {
    if (r.chance(0.25)) continue;
    const v = it.includes('減免') || it.includes('credit') ? -r.int(10, 200) : r.int(30, 2500);
    total += v;
    b.add(it, 480, y, f, 'label');
    b.add(withCommas(v), 900, y, f, 'other_amount');
    y += f + 16;
  }
  y += 10;
  b.add(zh(c, '應繳總金額', 'Total amount due'), 480, y, f + 4, 'label');
  b.add(money(c, Math.max(total, 120)), 720, y, f + 6, 'other_amount');
  y += 50;
  b.add(zh(c, '繳費期限', 'Due date'), 480, y, f, 'label');
  b.add(date(r, c.lang), 640, y, f, 'text');
  y += 40;
  if (r.chance(0.6)) {
    b.add(zh(c, '代繳帳戶', 'Auto-debit account'), 480, y, f, 'label');
    b.add(fakeMaskedAccount(r), 680, y, f, 'account');
    y += 40;
  }
  // 超商條碼字串
  for (let i = 0; i < 3; i++) b.add(`${r.digits(6)}${r.pick(['EA', 'K', 'T'])}${r.digits(r.int(5, 9))}`, 1260, 260 + i * 70, 13, 'text');
  b.add(zh(c, '超商繳費條碼', 'Store payment barcodes'), 1260, 220, 14, 'text');
  footer(c, 1030);
  return { isPiiForm: false };
}

/** 訂房結帳頁（含旅客資料輸入 → 個資填寫頁）。 */
function hotelCheckout(c: C): { isPiiForm: boolean } {
  const { r, b, f } = c;
  let y = browserBar(c, 'https://stay.example.org/checkout', zh(c, '完成預訂', 'Checkout'), osChrome(c));
  b.add(zh(c, '填寫住客資料', 'Guest details'), 200, y, f + 6, 'text');
  y += 54;
  const field = (lab: string, val: string, kind: TruthKind, x: number, yy: number, phText?: string) => {
    b.add(lab, x, yy, f - 1, 'label');
    if (phText) b.add(phText, x + 10, yy + 28, f, 'placeholder');
    else b.add(val, x + 10, yy + 28, f, kind);
  };
  const en = c.lang === 'en';
  const nm = fakeNameEn(r).split(' ') as [string, string];
  field(zh(c, '名字（英文）', 'First name'), en ? nm[0] : nm[0].toUpperCase(), 'pii_value', 200, y);
  field(zh(c, '姓氏（英文）', 'Last name'), en ? nm[1] : nm[1].toUpperCase(), 'pii_value', 560, y);
  y += 80;
  field(zh(c, '電子郵件', 'Email'), fakeEmail(r), 'email', 200, y);
  field(zh(c, '手機號碼', 'Phone'), fakeMobile(r), 'phone', 560, y);
  y += 80;
  field(zh(c, '居住國家', 'Country/region'), zh(c, '台灣', 'Taiwan'), 'input_value', 200, y);
  field(zh(c, '預計抵達時間', 'Arrival time'), zh(c, r.pick(['15:00–16:00', '下午 6 點後']), r.pick(['15:00–16:00', 'After 6 pm'])), 'input_value', 560, y);
  y += 80;
  if (r.chance(0.5)) field(zh(c, '特殊需求', 'Special requests'), '', 'input_value', 200, y, zh(c, '例如：高樓層、禁菸房', 'e.g. high floor, quiet room'));
  else field(zh(c, '特殊需求', 'Special requests'), zh(c, r.pick(['需要嬰兒床', '高樓層']), r.pick(['Baby cot please', 'High floor'])), 'input_value', 200, y);
  y += 100;
  b.add(zh(c, '付款資訊', 'Payment'), 200, y, f + 4, 'text');
  y += 46;
  field(zh(c, '卡號', 'Card number'), fakeCard(r), 'card', 200, y);
  field(zh(c, '持卡人姓名', 'Name on card'), fakeNameEn(r).toUpperCase(), 'pii_value', 560, y);
  y += 80;
  field(zh(c, '有效期限', 'Expiry'), `${String(r.int(1, 12)).padStart(2, '0')}/${r.int(27, 31)}`, 'input_value', 200, y);
  field('CVC', r.pick(['•••', '***', '●●●']), 'password', 400, y);
  y += 90;
  b.add(zh(c, '確認預訂', 'Confirm booking'), 200, y, 16, 'text');
  // 右側訂單摘要
  const sx = 1100;
  let sy = 200;
  b.add(zh(c, `${r.pick(['海景', '山嵐', '城市'])}酒店`, `${r.pick(['Harbor', 'Hill', 'City'])} Hotel`), sx, sy, f + 4, 'text');
  sy += 40;
  b.add(`${date(r, c.lang)} → ${date(r, c.lang)}`, sx, sy, f, 'text');
  sy += 30;
  const nights = r.int(1, 5);
  b.add(zh(c, `豪華雙人房 × ${nights} 晚`, `Deluxe Double × ${nights} nights`), sx, sy, f, 'text');
  sy += 40;
  const nightly = r.int(28, 260) * 100;
  const lines: [string, number][] = [
    [zh(c, '每晚房價', 'Per night'), nightly],
    [zh(c, '房價小計', 'Room subtotal'), nightly * nights],
    [zh(c, '服務費 10%', 'Service 10%'), Math.round(nightly * nights * 0.1)],
    [zh(c, '早鳥優惠', 'Early bird discount'), -r.int(2, 20) * 100],
  ];
  for (const [l, v] of lines) {
    b.add(l, sx, sy, f, 'label');
    b.add(signedMoney(c, v), sx + 300, sy, f, 'other_amount');
    sy += f + 18;
  }
  b.add(zh(c, '總計', 'Total'), sx, sy + 10, f + 4, 'label');
  b.add(money(c, Math.round(nightly * nights * 1.1)), sx + 300, sy + 10, f + 6, 'other_amount');
  sy += 60;
  if (r.chance(0.6)) {
    const pts = r.int(500, 30000);
    b.add(zh(c, `使用點數折抵（可用 ${withCommas(pts)} 點）`, `Redeem points (${withCommas(pts)} pts available)`), sx, sy, 13, 'balance_labeled', { inline: true });
    sy += 34;
  }
  b.add(zh(c, `預訂編號 ${orderNo(r)}`, `Booking ref ${orderNo(r)}`), sx, sy, 13, 'text');
  b.add(zh(c, '免費取消至入住前 3 天', 'Free cancellation until 3 days before'), sx, sy + 30, 13, 'text');
  return { isPiiForm: true };
}

/** 帳號設定頁：部分遮蔽的資料（展示，不是填寫頁）。 */
function accountSettings(c: C): { isPiiForm: boolean } {
  const { r, b, f } = c;
  let y = browserBar(c, 'https://my.example.com/settings/profile', zh(c, '帳戶設定', 'Account settings'), osChrome(c));
  vNav(c, zh(c, '個人資料|登入與安全|通知設定|綁定帳戶|裝置管理|隱私', 'Profile|Sign-in & security|Notifications|Linked accounts|Devices|Privacy').split('|'), 100, y + 40, 15, 48);
  const x = 420;
  b.add(zh(c, '個人資料', 'Profile'), x, y, f + 8, 'text');
  y += 60;
  const rows: [string, () => string, TruthKind][] = [
    [zh(c, '姓名', 'Name'), () => (c.lang === 'zh' ? (r.chance(0.5) ? maskName(r, fakeName(r)) : fakeName(r)) : fakeNameEn(r)), 'pii_value'],
    [zh(c, '使用者代號', 'User ID'), () => r.pick([`${r.pick(['amy', 'ken', 'mei'])}${r.digits(3)}`, maskMiddle(fakeTwId(r), 2, 2)]), 'account'],
    [zh(c, '密碼', 'Password'), () => dots(r), 'password'],
    [zh(c, '手機', 'Mobile'), () => maskPhone(r), 'phone'],
    [zh(c, '電子郵件', 'Email'), () => (r.chance(0.6) ? maskEmail(r) : fakeEmail(r)), 'email'],
    [zh(c, '身分證字號', 'National ID'), () => maskId(r), 'id_number'],
    [zh(c, '生日', 'Birthday'), () => r.pick([`****/${String(r.int(1, 12)).padStart(2, '0')}/${String(r.int(1, 28)).padStart(2, '0')}`, fakeBirthday(r)]), 'pii_value'],
    [zh(c, '通訊地址', 'Mailing address'), () => fakeAddress(r).slice(0, 9) + '*****', 'pii_value'],
    [zh(c, '綁定銀行帳戶', 'Linked bank account'), () => fakeMaskedAccount(r), 'account'],
    [zh(c, '綁定信用卡', 'Linked card'), () => fakeMaskedCard(r), 'card'],
  ];
  const below = r.chance(0.4);
  for (const [l, v, k] of rows) {
    b.add(l, x, y, f, 'label');
    if (below) b.add(v(), x, y + f + 8, f, k);
    else b.add(v(), x + 220, y, f, k);
    b.add(zh(c, '變更', 'Edit'), x + 760, y, 14, 'text');
    y += below ? 2 * f + 30 : f + 28;
  }
  y += 20;
  b.add(zh(c, `上次登入 ${date(r, c.lang)} ${time(r)}`, `Last sign-in ${date(r, c.lang)} ${time(r)}`), x, Math.min(y, 1000), 13, 'text');
  b.add(zh(c, '裝置：桌面瀏覽器', 'Device: desktop browser'), x + 380, Math.min(y, 1000), 13, 'text');
  return { isPiiForm: false };
}

/** 中文句子含敏感值，回傳 [句子, kind, inline]。 */
function chatLineZh(c: C): [string, TruthKind, boolean] {
  const r = c.r;
  return r.pick<() => [string, TruthKind, boolean]>([
    () => [`我手機 ${fakeMobile(r)}，到了打給我`, 'phone', true],
    () => [`資料寄到 ${fakeEmail(r)} 就好`, 'email', true],
    () => [`報名表要填身分證：${fakeTwId(r)}`, 'id_number', true],
    () => [`匯到這個帳戶 ${fakeBankAccount(r)}`, 'account', true],
    () => [`我帳戶只剩 ${withCommas(r.int(100, 9000))} 元了`, 'balance_labeled', true],
    () => [`收件地址：${fakeAddress(r)}`, 'pii_value', true],
    () => [`用末四碼 ${r.digits(4)} 那張卡刷`, 'card', true],
    () => [`wifi 密碼是 ${fakePassword(r)}`, 'password', true],
    () => [`這台二手相機 ${money(c, r.int(30, 400) * 100)} 可以嗎？`, 'other_amount', false],
    () => [`晚餐每人 ${r.int(3, 12) * 50} 元`, 'other_amount', false],
    () => [`訂單編號 ${orderNo(r)} 查到了嗎`, 'text', false],
    () => [`物流單號 ${trackingNo(r)}`, 'text', false],
    () => [r.pick(['好喔', '明天見', '收到，謝謝', '我晚點回你', '會議改到三點']), 'text', false],
  ])();
}
function chatLineEn(c: C): [string, TruthKind, boolean] {
  const r = c.r;
  return r.pick<() => [string, TruthKind, boolean]>([
    () => [`Call me at ${fakeMobile(r)} when you land`, 'phone', true],
    () => [`Send the file to ${fakeEmail(r)}`, 'email', true],
    () => [`My ID for the form is ${fakeTwId(r)}`, 'id_number', true],
    () => [`Wire it to account ${fakeBankAccount(r)}`, 'account', true],
    () => [`Deliver to ${fakeAddress(r)}`, 'pii_value', true],
    () => [`The used bike is ${money(c, r.int(30, 400) * 100)}, ok?`, 'other_amount', false],
    () => [`Order ${orderNo(r)} shipped`, 'text', false],
    () => [r.pick(['Sounds good', 'See you tomorrow', 'Thanks!', 'Running late', 'Moved to 3pm']), 'text', false],
  ])();
}
const chatLine = (c: C) => (c.lang === 'zh' ? chatLineZh(c) : chatLineEn(c));

/** 聊天視窗。 */
function chatPane(c: C): { isPiiForm: boolean } {
  const { r, b, f } = c;
  const top = osChrome(c) + 20;
  b.add(zh(c, '聊天', 'Chat'), 40, top, 18, 'text');
  b.add(zh(c, '搜尋聯絡人', 'Search contacts'), 40, top + 44, 14, 'placeholder');
  let y = top + 100;
  for (let i = 0; i < r.int(6, 10) && y < 1000; i++) {
    b.add(c.lang === 'zh' ? fakeName(r) : fakeNameEn(r), 100, y, 15, 'pii_value');
    b.add(time(r), 380, y, 12, 'text');
    const [s, k, inl] = chatLine(c);
    // 預覽顯示完整句子（不截斷，避免敏感片段被切一半時真值含糊）
    b.add(s, 100, y + 24, 13, k, inl ? { inline: true } : {});
    y += 74;
  }
  const cx = 520;
  b.add(c.lang === 'zh' ? fakeName(r) : fakeNameEn(r), cx, top, 18, 'pii_value');
  b.add(zh(c, '上線中', 'Online'), cx, top + 28, 12, 'text');
  let my = top + 80;
  for (let i = 0; i < r.int(6, 11) && my < 960; i++) {
    const mine = r.chance(0.5);
    if (r.chance(0.2)) {
      b.add(`${date(r, c.lang)}`, 1100, my, 12, 'text');
      my += 34;
    }
    const [s, k, inl] = chatLine(c);
    const font = f;
    const x = mine ? 1800 - textWidth(s, font) : cx + 20;
    b.add(s, x, my, font, k, inl ? { inline: true } : {});
    b.add(time(r), mine ? x - 50 : x + textWidth(s, font) + 10, my + 6, 11, 'text');
    my += font + 34;
  }
  b.add(zh(c, '輸入訊息…', 'Type a message…'), cx + 20, 1010, 15, 'placeholder');
  b.add(zh(c, '傳送', 'Send'), 1800, 1010, 15, 'text');
  return { isPiiForm: false };
}

/** Email 閱讀窗格。 */
function emailReader(c: C): { isPiiForm: boolean } {
  const { r, b, f } = c;
  let y = browserBar(c, 'https://mail.example.net/inbox', zh(c, '收件匣', 'Inbox'), osChrome(c));
  vNav(c, zh(c, '收件匣|已加星號|寄件備份|草稿|垃圾郵件', 'Inbox|Starred|Sent|Drafts|Spam').split('|'), 40, y, 15);
  let ly = y;
  for (let i = 0; i < 9; i++) {
    b.add(c.lang === 'zh' ? fakeName(r) : fakeNameEn(r), 260, ly, 14, 'pii_value');
    b.add(date(r, c.lang), 560, ly, 12, 'text');
    b.add(r.pick(zh(c, '會議紀錄|您的訂單已出貨|報名確認|發票通知|週末聚餐', 'Meeting notes|Your order has shipped|Registration confirmed|Invoice|Weekend dinner').split('|')), 260, ly + 22, 13, 'text');
    ly += 72;
  }
  const x = 720;
  const subj = r.pick(zh(c, '活動報名資料確認|退款帳戶資訊|租屋合約資料|訂單付款確認', 'Registration details|Refund information|Lease details|Payment confirmation').split('|'));
  b.add(subj, x, y, f + 6, 'text');
  y += 50;
  const sender = c.lang === 'zh' ? fakeName(r) : fakeNameEn(r);
  if (r.chance(0.5)) {
    b.add(`${zh(c, '寄件者', 'From')}: ${sender} <${fakeEmail(r)}>`, x, y, 14, 'email', { inline: true });
  } else {
    b.add(sender, x, y, 15, 'pii_value');
    b.add(`<${fakeEmail(r)}>`, x + textWidth(sender, 15) + 10, y, 14, 'email');
  }
  b.add(`${date(r, c.lang)} ${time(r)}`, 1700, y, 12, 'text');
  y += 30;
  b.add(`${zh(c, '收件者', 'To')}: ${fakeEmail(r)}`, x, y, 13, 'email', { inline: true });
  y += 50;
  b.add(zh(c, `${fakeName(r)} 您好：`, `Hi ${fakeNameEn(r).split(' ')[0]},`), x, y, f, 'pii_value', { inline: true });
  y += 40;
  for (let i = 0; i < r.int(4, 7); i++) {
    const [s, k, inl] = chatLine(c);
    b.add(s, x, y, f, k, inl ? { inline: true } : {});
    y += f + 16;
  }
  y += 20;
  b.add(zh(c, '敬祝 順心', 'Best regards,'), x, y, f, 'text');
  y += f + 12;
  b.add(sender, x, y, f, 'pii_value');
  y += f + 12;
  b.add(`${zh(c, '手機', 'Mobile')}: ${fakeMobile(r)}`, x, y, f - 1, 'phone', { inline: true });
  y += f + 10;
  if (r.chance(0.5)) b.add(`${zh(c, '電話', 'Tel')}: ${fakeLandline(r)}`, x, y, f - 1, 'phone', { inline: true });
  hNav(c, zh(c, '回覆|全部回覆|轉寄|封存', 'Reply|Reply all|Forward|Archive').split('|'), x, 1000, 14);
  return { isPiiForm: false };
}

/** 資產儀表板：大量無標籤餘額。 */
function assetDashboard(c: C): { isPiiForm: boolean } {
  const { r, b, f } = c;
  let y = browserBar(c, 'https://bank.example.com/wealth', zh(c, '我的資產', 'My wealth'), osChrome(c));
  hNav(c, zh(c, '資產總覽|存款|投資|保險|貸款|設定', 'Summary|Deposits|Investments|Insurance|Loans|Settings').split('|'), 80, y, 15);
  y += 60;
  b.add(zh(c, `資產總覽 · 更新於 ${date(r, 'zh')} ${time(r)}`, `Summary · updated ${date(r, 'en')} ${time(r)}`), 80, y, 14, 'text');
  b.add(money(c, r.int(50000, 30000000)), 80, y + 30, f + 20, 'balance_unlabeled');
  b.add(`${r.chance(0.5) ? '+' : '-'}${(r.next() * 5).toFixed(2)}% ${zh(c, '本月', 'this month')}`, 80, y + 80, 13, 'text');
  y += 130;
  // 配置列表（類別 + 金額，無餘額字樣）
  const cats = zh(c, '台幣存款|外幣存款|股票|基金|保險|黃金存摺', 'TWD deposits|FX deposits|Stocks|Funds|Insurance|Gold').split('|');
  cats.forEach((cat, i) => {
    if (r.chance(0.2)) return;
    b.add(cat, 80, y, f, 'text');
    b.add(`${r.int(1, 60)}%`, 280, y, f, 'text');
    b.add(money(c, r.int(1000, 5000000)), 380, y, f, 'balance_unlabeled');
    y += f + 20;
  });
  // 帳戶卡片
  let cy = 330;
  const cx = 900;
  for (let i = 0; i < r.int(2, 4); i++) {
    b.add(zh(c, r.pick(['活期儲蓄存款', '數位帳戶', '薪轉帳戶', '定期存款']), r.pick(['Savings', 'Digital account', 'Payroll account', 'Time deposit'])), cx, cy, f, 'text');
    b.add(r.chance(0.6) ? fakeMaskedAccount(r) : fakeBankAccount(r), cx + 260, cy, f - 1, 'account');
    b.add(money(c, r.int(0, 3000000), r.chance(0.5) ? 2 : 0), cx, cy + 30, f + 8, 'balance_unlabeled');
    b.add(zh(c, '轉帳', 'Transfer'), cx + 520, cy + 30, 13, 'text');
    cy += 100;
  }
  // 即將扣款（other_amount）
  cy += 20;
  b.add(zh(c, '即將扣款', 'Upcoming debits'), cx, cy, f + 2, 'text');
  cy += 38;
  for (let i = 0; i < r.int(2, 3); i++) {
    b.add(`${date(r, c.lang)} ${r.pick(zh(c, '信用卡自動扣繳|房貸|保費|電信費', 'Card autopay|Mortgage|Premium|Phone bill').split('|'))}`, cx, cy, f - 1, 'text');
    b.add(money(c, r.int(300, 60000)), cx + 380, cy, f - 1, 'other_amount');
    cy += f + 16;
  }
  if (r.chance(0.5)) {
    b.add(zh(c, '基金淨值', 'Fund NAV'), 80, 900, 14, 'label');
    b.add(withCommas(r.int(8, 40) + r.next(), 2), 200, 900, 14, 'other_amount');
  }
  return { isPiiForm: false };
}

/** 存摺明細：結餘欄的表頭很遠。 */
function statementScroll(c: C): { isPiiForm: boolean } {
  const { r, b } = c;
  const f = c.f - 1;
  let y = browserBar(c, 'https://bank.example.com/statement', zh(c, '交易明細', 'Transactions'), osChrome(c));
  b.add(zh(c, '交易明細查詢', 'Account activity'), 160, y, 20, 'text');
  b.add(r.chance(0.5) ? fakeBankAccount(r) : fakeMaskedAccount(r), 460, y + 4, 15, 'account');
  b.add(zh(c, `查詢期間 ${date(r, 'zh')} ~ ${date(r, 'zh')}`, `Period ${date(r, 'en')} - ${date(r, 'en')}`), 900, y + 4, 13, 'text');
  y += 50;
  const hdr = zh(c, '日期|摘要|支出|存入|結餘|備註', 'Date|Description|Debit|Credit|Balance|Memo').split('|');
  const hx = [160, 320, 620, 800, 980, 1200];
  hdr.forEach((h, i) => b.add(h, hx[i] as number, y, f, 'label'));
  y += 34;
  let bal = r.int(5000, 900000);
  const desc = zh(c, '跨行轉入|ATM 提款|薪資|網銀轉出|信用卡費|利息|電費|手續費|行動支付', 'Transfer in|ATM withdrawal|Payroll|Online transfer|Card payment|Interest|Utility|Fee|Mobile pay').split('|');
  const rows = r.int(14, 22);
  for (let i = 0; i < rows && y < 1000; i++) {
    const amt = r.int(10, 50000);
    const out = r.chance(0.6);
    bal += out ? -amt : amt;
    b.add(date(r, c.lang), hx[0] as number, y, f, 'text');
    b.add(r.pick(desc), hx[1] as number, y, f, 'text');
    if (out) b.add(withCommas(amt), hx[2] as number, y, f, 'other_amount');
    else b.add(withCommas(amt), hx[3] as number, y, f, 'other_amount');
    b.add(withCommas(bal), hx[4] as number, y, f, 'balance_unlabeled');
    if (r.chance(0.3)) b.add(r.chance(0.5) ? `${r.digits(5)}` : zh(c, '行動', 'Mobile'), hx[5] as number, y, f, 'text');
    y += f + 16;
  }
  if (y < 1010) {
    b.add(zh(c, '期末餘額', 'Ending balance'), 760, y + 6, f + 1, 'label');
    b.add(money(c, bal), 980, y + 6, f + 1, 'balance_labeled');
  }
  return { isPiiForm: false };
}

/** 商品列表 + 迷你購物車（價格一律 other_amount，購物金 = 餘額）。 */
function productGrid(c: C): { isPiiForm: boolean } {
  const { r, b, f } = c;
  let y = browserBar(c, 'https://shop.example.com/c/electronics', zh(c, '線上商城', 'Online store'), osChrome(c));
  hNav(c, zh(c, '3C|家電|美妝|生活|禮物卡|特價', 'Tech|Home|Beauty|Living|Gift cards|Deals').split('|'), 80, y, 15);
  if (r.chance(0.6)) b.add(zh(c, `購物金餘額 ${money(c, r.int(10, 3000))}`, `Store credit ${money(c, r.int(10, 3000))}`), 1500, y, 14, 'balance_labeled', { inline: true });
  y += 60;
  const prods = zh(c, '筆記型電腦|單眼相機|旗艦手機|電競螢幕|禮物卡|咖啡機|洗衣機|平板電腦', 'Laptop|Camera|Flagship phone|Gaming monitor|Gift card|Coffee maker|Washer|Tablet').split('|');
  for (let i = 0; i < 8; i++) {
    const x = 80 + (i % 4) * 440;
    const yy = y + Math.floor(i / 4) * 360 + 200;
    const p = r.pick(prods);
    const big = p.includes('禮物') || p.includes('Gift') ? r.pick([1000, 3000, 5000]) : r.int(30, 900) * 100 + r.pick([0, 900, 990]);
    b.add(p, x, yy, f, 'text');
    b.add(money(c, big), x, yy + 30, f + 6, 'other_amount');
    if (r.chance(0.5)) b.add(money(c, Math.round(big * 1.2)), x + 200, yy + 36, 12, 'other_amount');
    if (r.chance(0.4)) b.add(zh(c, `分期 0 利率 每期 ${money(c, Math.round(big / 12))}`, `${money(c, Math.round(big / 12))}/mo for 12 mo`), x, yy + 66, 12, 'other_amount');
    b.add(zh(c, `已售 ${r.int(1, 999)}`, `${r.int(1, 999)} sold`), x, yy + 92, 12, 'text');
  }
  // 迷你購物車
  const cy = 120;
  b.add(zh(c, `購物車（${r.int(1, 4)}）`, `Cart (${r.int(1, 4)})`), 1700, cy + 40, 14, 'text');
  if (r.chance(0.5)) {
    b.add(zh(c, '總計', 'Total'), 1700, cy + 70, 14, 'label');
    b.add(money(c, r.int(500, 90000)), 1760, cy + 70, 14, 'other_amount');
  }
  b.add(zh(c, `最近訂單 ${orderNo(r)}`, `Last order ${orderNo(r)}`), 80, 1000, 13, 'text');
  b.add(zh(c, `物流單號 ${trackingNo(r)}`, `Tracking ${trackingNo(r)}`), 560, 1000, 13, 'text');
  return { isPiiForm: false };
}

/** 徵才頁：薪資是公開職缺資訊。 */
function jobAd(c: C): { isPiiForm: boolean } {
  const { r, b, f } = c;
  let y = browserBar(c, 'https://jobs.example.org/job/' + r.digits(6), zh(c, '職缺', 'Job'), osChrome(c));
  for (let i = 0; i < r.int(3, 5); i++) {
    const x = 120;
    b.add(r.pick(zh(c, '前端工程師|資料分析師|理財專員|行政助理|產品經理', 'Frontend engineer|Data analyst|Wealth advisor|Admin assistant|Product manager').split('|')), x, y, f + 4, 'text');
    b.add(zh(c, `${r.pick(['範例', '示範', '測試'])}${r.pick(['科技', '金融', '顧問'])}有限公司`, `${r.pick(['Example', 'Sample', 'Demo'])} ${r.pick(['Tech', 'Finance'])} Ltd.`), x, y + 34, f, 'text');
    b.add(r.pick(['臺北市', '新竹市', '臺中市', 'Taipei']), x + 400, y + 34, f, 'text');
    const lo = r.int(30, 90) * 1000;
    b.add(
      r.pick([
        zh(c, `月薪 ${withCommas(lo)}~${withCommas(lo + r.int(5, 30) * 1000)} 元`, `${money(c, lo)} - ${money(c, lo + 20000)} / month`),
        zh(c, `年薪 ${money(c, lo * 14)} 以上`, `${money(c, lo * 14)}+ / year`),
        zh(c, `時薪 ${r.int(190, 260)} 元`, `${money(c, r.int(190, 260))} / hour`),
      ]),
      x,
      y + 64,
      f,
      'other_amount',
    );
    b.add(zh(c, `應徵人數 ${r.int(0, 30)} 人`, `${r.int(0, 30)} applicants`), x + 500, y + 64, 13, 'text');
    b.add(zh(c, `更新 ${date(r, 'zh')}`, `Updated ${date(r, 'en')}`), x + 760, y, 12, 'text');
    y += 170;
  }
  b.add(zh(c, '篩選', 'Filters'), 1400, 140, 16, 'text');
  vNav(c, zh(c, '全職|兼職|遠端|薪資 4 萬以上', 'Full-time|Part-time|Remote|40k+').split('|'), 1400, 180, 14, 40);
  return { isPiiForm: false };
}

export const LAYOUTS: Layout[] = [
  { name: 'ewallet_app', langs: ['zh', 'zh', 'en'], build: ewallet },
  { name: 'insurance_policy', langs: ['zh', 'zh', 'en'], build: insurance },
  { name: 'payroll_slip', langs: ['zh', 'en'], build: payroll },
  { name: 'credit_card_bill', langs: ['zh', 'zh', 'en'], build: cardBill },
  { name: 'holdings_en', langs: ['en'], build: holdingsEn },
  { name: 'gov_eservice_form', langs: ['zh', 'zh', 'en'], build: govForm },
  { name: 'quote_board', langs: ['zh', 'en'], build: quoteBoard },
  { name: 'crypto_fx', langs: ['zh', 'en', 'en'], build: cryptoFx },
  { name: 'utility_bill', langs: ['zh', 'zh', 'en'], build: utilityBill },
  { name: 'hotel_checkout', langs: ['zh', 'en'], build: hotelCheckout },
  { name: 'account_settings', langs: ['zh', 'en'], build: accountSettings },
  { name: 'chat_pane', langs: ['zh', 'zh', 'en'], build: chatPane },
  { name: 'email_reader', langs: ['zh', 'en'], build: emailReader },
  { name: 'asset_dashboard', langs: ['zh', 'zh', 'en'], build: assetDashboard },
  { name: 'statement_scroll', langs: ['zh', 'en'], build: statementScroll },
  { name: 'product_grid', langs: ['zh', 'zh', 'en'], build: productGrid },
  { name: 'job_ad', langs: ['zh', 'en'], build: jobAd },
];

// ---------------------------------------------------------------------------
// 通知疊加
// ---------------------------------------------------------------------------
function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function addToast(c: C): void {
  const { r, b } = c;
  const style = r.pick(['mac', 'win', 'browser'] as const);
  const w = style === 'win' ? 364 : style === 'mac' ? 344 : 380;
  const h = style === 'win' ? 128 : style === 'mac' ? 84 : 96;
  const x = W - w - (style === 'browser' ? r.pick([24, 1500]) : 16);
  const y = style === 'win' ? H - 48 - h - 12 : style === 'mac' ? 40 : r.pick([96, H - h - 24]);
  const rect = { x: x - 4, y: y - 4, w: w + 8, h: h + 8 };
  // toast 下方的文字被遮住，OCR 看不到
  const hidden = new Set(b.boxes.filter((bx) => intersects(bx.rect, rect)).map((bx) => bx.id));
  b.boxes = b.boxes.filter((bx) => !hidden.has(bx.id));
  for (const id of hidden) delete b.truth[id];

  const z = c.lang === 'zh';
  const content = r.pick<() => { app: string; title: string; body: string }>([
    () => ({ app: z ? '訊息' : 'Messages', title: z ? fakeName(r) : fakeNameEn(r), body: chatLine(c)[0] }),
    () => ({ app: z ? '郵件' : 'Mail', title: z ? fakeName(r) : fakeNameEn(r), body: r.pick(z ? ['Re: 合約草稿', '本週會議紀錄', '您的退款已處理'] : ['Re: contract draft', 'Weekly notes', 'Your refund was processed']) }),
    () => ({ app: z ? '銀行通知' : 'Bank alerts', title: z ? '入帳通知' : 'Deposit received', body: z ? `您的帳戶 *${r.digits(4)} 入帳 ${money(c, r.int(100, 90000))}` : `Account *${r.digits(4)} received ${money(c, r.int(100, 90000))}` }),
    () => ({ app: z ? '行事曆' : 'Calendar', title: z ? `與${fakeName(r)}看診` : `Dentist with Dr. ${fakeNameEn(r).split(' ')[1]}`, body: z ? `下午 ${r.int(1, 5)}:00 · ${fakeAddress(r).slice(0, 12)}` : `${r.int(1, 5)}:00 PM` }),
    () => ({ app: z ? '社群' : 'Social', title: z ? `${fakeName(r)} 回覆了你` : `${fakeNameEn(r)} replied`, body: z ? r.pick(['哈哈真的假的', '週末要不要一起去爬山？', '剛剛看到你的照片']) : r.pick(['haha no way', 'Hiking this weekend?']) }),
    () => ({ app: z ? '購物' : 'Shopping', title: z ? '包裹已送達' : 'Package delivered', body: z ? `${fakeName(r)} 您好，包裹已送達 ${fakeAddress(r).slice(0, 10)}` : `Delivered to ${fakeAddress(r).slice(0, 12)}` }),
  ])();
  const iconSize = style === 'win' ? 32 : style === 'mac' ? r.pick([40, 44]) : r.pick([36, 48]);
  const pad = 14;
  const meta = { optional: true } as const;
  if (style === 'mac') {
    b.icons.push({ x: x + pad, y: y + Math.round((h - iconSize) / 2), w: iconSize, h: iconSize });
    const tx = x + pad + iconSize + 12;
    if (r.chance(0.4)) b.add(content.app.toUpperCase(), tx, y + 6, 11, 'notification_meta', meta);
    b.add(content.title, tx, y + 22, 14, 'notification_text');
    b.add(zh(c, r.pick(['現在', '1 分鐘前']), r.pick(['now', '1m ago'])), x + w - 70, y + 22, 12, 'notification_meta', meta);
    b.add(content.body.length > 28 ? content.body.slice(0, 28) + '…' : content.body, tx, y + 46, 13, 'notification_text');
  } else if (style === 'win') {
    b.icons.push({ x: x + pad, y: y + 12, w: iconSize, h: iconSize });
    b.add(content.app, x + pad + iconSize + 10, y + 18, 12, 'notification_meta', meta);
    if (r.chance(0.5)) b.add(time(r), x + w - 60, y + 18, 12, 'notification_meta', meta);
    b.add(content.title, x + pad + iconSize + 10, y + 56, 15, 'notification_text');
    b.add(content.body.length > 30 ? content.body.slice(0, 30) + '…' : content.body, x + pad + iconSize + 10, y + 84, 13, 'notification_text');
  } else {
    b.icons.push({ x: x + pad, y: y + 14, w: iconSize, h: iconSize });
    const tx = x + pad + iconSize + 12;
    b.add(r.pick(['chat.example.com', 'mail.example.net', 'social.example.org']), tx, y + 10, 11, 'notification_meta', meta);
    b.add(content.title, tx, y + 32, 14, 'notification_text');
    b.add(content.body.length > 28 ? content.body.slice(0, 28) + '…' : content.body, tx, y + 58, 13, 'notification_text');
  }
}

// ---------------------------------------------------------------------------
// 進入點
// ---------------------------------------------------------------------------
export function generateHoldout(seed: number, count: number): Scene[] {
  const r = new Rng(seed);
  const scenes: Scene[] = [];
  for (let i = 0; i < count; i++) {
    const id = `holdout-${String(i).padStart(4, '0')}`;
    const lay = LAYOUTS[i % LAYOUTS.length] as Layout;
    const lang = r.pick(lay.langs);
    const b = new SceneBuilder(r, id);
    const c: C = { r, b, lang, f: r.pick([13, 14, 15, 16, 16, 18]) };
    const { isPiiForm } = lay.build(c);
    if (r.chance(0.25)) addToast(c);
    ocrNoise(r, b.boxes, 0.08);
    scenes.push({
      id,
      layout: lay.name,
      split: 'holdout',
      width: W,
      height: H,
      ctx: { frameWidth: W, frameHeight: H, locale: lang === 'zh' ? 'zh-TW' : 'en-US' },
      boxes: b.boxes,
      truth: b.truth,
      icons: b.icons,
      isPiiForm,
    });
  }
  return scenes;
}
