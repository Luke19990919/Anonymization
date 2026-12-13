/**
 * Holdout-B 盲測合成場景產生器（獨立標註者撰寫，未參考分類器政策或其他 holdout）。
 *
 * 全部為隨機合成假資料：姓名、身分證、帳號、卡號、電話、email、地址、金額皆隨機產生。
 * 品牌、銀行、券商、股票名稱均為虛構；email 只用 example.com / .org / .net。
 * 標註原則見同目錄 README.md。
 */
import {
  Rng,
  SceneBuilder,
  ocrNoise,
  fakeTwId,
  fakeMobile,
  fakeLandline,
  fakeEmail,
  fakeBankAccount,
  fakeMaskedAccount,
  fakeBrokerAccount,
  fakeMaskedCard,
  fakeName,
  fakeNameEn,
  fakeAddress,
  fakeBirthday,
  fmtAmount,
  withCommas,
  maskMiddle,
  textWidth,
  type AmountStyle,
} from '../fake.js';
import type { Rect, Scene, TruthKind, Truth } from '../schema.js';

const W = 1920;
const H = 1080;

type Mode = 'left' | 'above' | 'inline';
type Os = 'mac' | 'win';

// ---------- 虛構名稱 ----------
const BANKS = ['樺林銀行', '青嵐商業銀行', '遠岫銀行', '澄川銀行', '嵐汀銀行'];
const BANKS_EN = ['Harborlight Bank', 'Maplestone Bank', 'Oakridge Savings', 'Clearwater Bank', 'Tidewell Bank'];
const BROKERS = ['鴻遠證券', '晴川證券', '岱峰證券', '澄岳證券'];
const STOCKS: [string, string][] = [
  ['翔鋒電子', '3317'], ['晶創科技', '6642'], ['綠川能源', '1793'], ['海晏航運', '2681'], ['嵐石金控', '2809'],
  ['穗禾食品', '1258'], ['昱光半導體', '3486'], ['恆岳建設', '2547'], ['青禾生技', '4172'], ['澄峰材料', '1736'],
];
const FUNDS = ['晴川全球科技基金', '遠岫亞太高股息基金', '澄川美元短期收益基金', '樺林永續平衡基金', 'Larkspur Global Bond Fund A', 'Fernway Asia Equity Fund'];
const OCCUPATIONS = ['軟體工程師', '國小教師', '自營商', '公務人員', '護理師', '行銷專員', '會計師', '業務經理'];
const OCCUPATIONS_EN = ['Software engineer', 'Teacher', 'Self-employed', 'Civil servant', 'Nurse', 'Marketing specialist'];
const COMPANIES = ['禾岳科技股份有限公司', '澄光設計有限公司', '青峰物流股份有限公司', '晨曦顧問有限公司', 'Northbay Labs Ltd.', 'Pinegrove Trading Co.'];

const r2 = (n: number) => String(n).padStart(2, '0');
function slug(r: Rng): string {
  return r.pick(['harborlight', 'maplestone', 'qinglan', 'yuanxiu', 'chengchuan', 'tidewell', 'larkspur', 'fernway']);
}
function isValueKind(k: TruthKind): boolean {
  return k !== 'label' && k !== 'text' && k !== 'placeholder';
}
function fit(text: string, font: number, maxW: number): string {
  if (textWidth(text, font) <= maxW) return text;
  let s = text;
  while (s.length > 1 && textWidth(s + '…', font) > maxW) s = s.slice(0, -1);
  return s + '…';
}
function passport(r: Rng): string {
  return r.pick(['3', '1', '35']) + r.digits(8);
}

// ---------- 頁面工具 ----------
class Page {
  en: boolean;
  os: Os;
  top = 0;
  bottom = H;
  isPiiForm = false;
  ms: AmountStyle;
  formMode: 'left' | 'above';
  hh: number;
  mm: number;
  constructor(public r: Rng, public b: SceneBuilder, enP = 0.4) {
    this.en = r.chance(enP);
    this.os = r.chance(0.5) ? 'mac' : 'win';
    this.ms = this.en ? r.pick<AmountStyle>(['twd', 'ntd_prefix', 'dollar']) : r.pick<AmountStyle>(['ntd_prefix', 'ntd_suffix', 'dollar', 'twd', 'plain']);
    this.formMode = r.chance(0.5) ? 'left' : 'above';
    this.hh = r.int(8, 22);
    this.mm = r.int(0, 59);
  }
  T(zh: string, en: string): string {
    return this.en ? en : zh;
  }
  t(text: string, x: number, y: number, f = 16, kind: TruthKind = 'text', extra: Partial<Truth> = {}) {
    return this.b.add(text, x, y, f, kind, extra);
  }
  m(n: number, dec = 0): string {
    return fmtAmount(this.r, n, this.ms, dec);
  }
  amt(min: number, max: number, step = 1): number {
    return this.r.int(Math.ceil(min / step), Math.floor(max / step)) * step;
  }
  mode(inline = true): Mode {
    const x = this.r.next();
    if (inline && x < 0.22) return 'inline';
    return x < 0.6 ? 'left' : 'above';
  }
  /** 展示用「標籤 + 值」；回傳佔用高度。 */
  field(label: string, value: string, x: number, y: number, kind: TruthKind, o: { mode?: Mode; f?: number; vf?: number; labelW?: number } = {}): number {
    const f = o.f ?? 16;
    const vf = o.vf ?? f;
    const mode = o.mode ?? this.mode();
    if (mode === 'inline') {
      const sep = this.en ? ': ' : this.r.pick(['：', '：', ' ']);
      this.t(label + sep + value, x, y, vf, kind, isValueKind(kind) ? { inline: true } : {});
      return vf * 1.2 + 14;
    }
    if (mode === 'above') {
      this.t(label, x, y, Math.max(12, f - 2), 'label');
      this.t(value, x, y + f * 1.2 + 4, vf, kind);
      return f * 1.2 + 4 + vf * 1.2 + 16;
    }
    const lw = o.labelW ?? textWidth(label, f) + 18;
    this.t(label, x, y + Math.max(0, (vf - f) / 2), f, 'label');
    this.t(value, x + lw, y, vf, kind);
    return Math.max(f, vf) * 1.2 + 14;
  }
  /** 表單輸入欄；value=null 時顯示 placeholder。回傳佔用高度。 */
  input(label: string, value: string | null, ph: string, x: number, y: number, kind: TruthKind, o: { mode?: 'left' | 'above'; f?: number; labelW?: number } = {}): number {
    const f = o.f ?? 15;
    const mode = o.mode ?? this.formMode;
    let vx = x;
    let vy = y;
    if (mode === 'above') {
      this.t(label, x, y, f - 1, 'label');
      vy = y + f * 1.2 + 10;
    } else {
      this.t(label, x, y + 6, f, 'label');
      vx = x + (o.labelW ?? 140);
    }
    if (value === null) this.t(ph, vx + 10, vy + 6, f, 'placeholder');
    else this.t(value, vx + 10, vy + 6, f, kind);
    return mode === 'above' ? f * 1.2 + 10 + f * 1.2 + 30 : f * 1.2 + 34;
  }
  clock(): string {
    return `${r2(this.hh)}:${r2(this.mm)}`;
  }
  chrome(tab: string, url: string): void {
    const { r } = this;
    if (this.os === 'mac') {
      const menus = this.en ? ['Browser', 'File', 'Edit', 'View', 'History', 'Window'] : ['瀏覽器', '檔案', '編輯', '顯示方式', '歷史記錄', '視窗'];
      let x = 44;
      for (const m of menus) x += this.t(m, x, 5, 13).rect.w + 22;
      this.t(this.en ? `Mon Dec 14  ${this.clock()}` : `12月14日 週一 ${this.clock()}`, 1720, 5, 13);
      this.t(fit(tab, 13, 220), 96, 40, 13);
      if (r.chance(0.6)) this.t(fit(r.pick(this.en ? ['New Tab', 'Search results', 'Docs - Notes'] : ['新分頁', '搜尋結果', '文件 - 筆記']), 13, 200), 360, 40, 13);
      this.t(url, 220, 74, 14);
      this.top = 110;
      this.bottom = 1070;
    } else {
      this.t(fit(tab, 13, 220), 60, 10, 13);
      if (r.chance(0.6)) this.t(fit(r.pick(this.en ? ['New tab', 'Inbox', 'Search'] : ['新索引標籤', '收件匣', '搜尋']), 13, 200), 320, 10, 13);
      this.t(url, 180, 46, 14);
      this.t(this.clock(), 1840, 1036, 12);
      this.t('2026/12/14', 1822, 1056, 12);
      this.t(this.en ? 'Search' : '搜尋', 120, 1046, 13);
      this.top = 90;
      this.bottom = 1028;
    }
  }
  sideNav(items: string[], x = 32, y = this.top + 90, gap = 44): void {
    for (const it of items) {
      this.t(it, x, y, 15);
      y += gap;
    }
  }
  topNav(items: string[], x: number, y: number, f = 15): void {
    for (const it of items) x += this.t(it, x, y, f).rect.w + 32;
  }
}

// ======================= 版型 =======================

/** 1. 房屋貸款線上申請（個資填寫頁） */
function loanApplication(p: Page): void {
  const { r } = p;
  const bank = p.en ? r.pick(BANKS_EN) : r.pick(BANKS);
  p.chrome(p.T(`${bank}｜房貸申請`, `${bank} | Mortgage`), `https://loan.${slug(r)}.example.com/apply/step${r.int(1, 2)}`);
  let y = p.top + 16;
  p.t(bank, 60, y, 22);
  p.topNav(p.en ? ['Loans', 'Deposits', 'Cards', 'Help'] : ['個人貸款', '存款服務', '信用卡', '常見問題'], 1100, y + 4);
  y += 64;
  p.t(p.T('房屋貸款線上申請', 'Online Mortgage Application'), 260, y, 28);
  y += 52;
  p.t(p.T('① 基本資料　② 貸款資訊　③ 文件上傳　④ 確認送出', '1 Personal  2 Loan details  3 Documents  4 Review'), 260, y, 15);
  y += 46;
  p.isPiiForm = true;
  const e = p.en;
  const fields: [string, string, string, TruthKind][] = [
    [e ? 'Full name' : '* 申請人姓名', e ? fakeNameEn(r) : fakeName(r), e ? 'Enter your name' : '請輸入姓名', 'pii_value'],
    [e ? 'National ID' : '* 身分證字號', fakeTwId(r), e ? 'e.g. A123456789' : '例：A123456789', 'id_number'],
    [e ? 'Date of birth' : '* 出生日期', fakeBirthday(r), 'YYYY/MM/DD', 'pii_value'],
    [e ? 'Mobile' : '* 行動電話', fakeMobile(r), e ? 'Mobile number' : '請輸入手機號碼', 'phone'],
    [e ? 'Email' : '電子郵件', fakeEmail(r), e ? 'name@example.com' : '請輸入 Email', 'email'],
    [e ? 'Occupation' : '職業', e ? r.pick(OCCUPATIONS_EN) : r.pick(OCCUPATIONS), e ? 'Select' : '請選擇', 'input_value'],
    [e ? 'Employer' : '服務單位', r.pick(COMPANIES), e ? 'Company name' : '請輸入公司名稱', 'input_value'],
    [e ? 'Annual income' : '年收入（元）', withCommas(p.amt(400000, 3600000, 10000)), e ? 'Amount' : '請輸入金額', 'input_value'],
    [e ? 'Loan amount' : '* 申請金額（元）', withCommas(p.amt(2000000, 18000000, 100000)), e ? 'Amount' : '請輸入金額', 'input_value'],
    [e ? 'Term' : '貸款期間', `${r.pick([20, 25, 30, 40])} ${e ? 'years' : '年'}`, e ? 'Select' : '請選擇', 'input_value'],
  ];
  const colX = [260, 830];
  const y0 = y;
  fields.forEach((f, i) => {
    const col = i % 2;
    if (col === 0 && i > 0) y += p.formMode === 'above' ? 76 : 52;
    const empty = r.chance(0.15);
    p.input(f[0], empty ? null : f[1], f[2], colX[col] as number, y, f[3], { labelW: 150 });
  });
  y += p.formMode === 'above' ? 76 : 52;
  p.input(e ? 'Mailing address' : '* 通訊地址', r.chance(0.12) ? null : fakeAddress(r), e ? 'Street, city' : '請輸入地址', 260, y, 'pii_value', { labelW: 150 });
  y += p.formMode === 'above' ? 76 : 52;
  p.input(e ? 'Property address' : '擔保品地址', r.chance(0.3) ? null : fakeAddress(r), e ? 'Same as above' : '同通訊地址請勾選', 260, y, 'pii_value', { labelW: 150 });
  y += p.formMode === 'above' ? 90 : 64;
  p.t(p.T('□ 本人已閱讀並同意個人資料蒐集告知事項', '☐ I agree to the privacy notice'), 260, y, 14);
  p.t(p.T('上一步', 'Back'), 260, y + 48, 16);
  p.t(p.T('下一步', 'Next'), 420, y + 48, 16);
  // 試算面板
  let py = y0;
  const px = 1440;
  p.t(p.T('月付金試算', 'Payment estimate'), px, py, 20);
  py += 44;
  py += p.field(p.T('預估月付金', 'Est. monthly payment'), p.m(p.amt(9000, 68000)), px, py, 'other_amount', { mode: r.chance(0.5) ? 'above' : 'left', f: 15, vf: 22 });
  py += p.field(p.T('參考利率', 'Ref. rate'), `${r.pick(['2.185', '2.06', '2.33', '2.47'])}%`, px, py, 'text', { mode: 'left', f: 15 });
  py += p.field(p.T('總利息', 'Total interest'), p.m(p.amt(400000, 5000000, 100)), px, py, 'other_amount', { mode: 'left', f: 15 });
  py += p.field(p.T('開辦手續費', 'Setup fee'), p.m(r.pick([3000, 5000, 6000])), px, py, 'other_amount', { mode: 'left', f: 15 });
  p.t(p.T('* 試算結果僅供參考', '* For reference only'), px, py + 8, 12);
  p.t(p.T(`客服專線 0800-0${r.digits(2)}-${r.digits(3)}`, `Hotline 0800-0${r.digits(2)}-${r.digits(3)}`), px, py + 40, 14);
}

/** 2. 證券 App 手機畫面鏡像到桌面 */
function brokerMobileMirror(p: Page): void {
  const { r } = p;
  p.en = false;
  p.chrome('裝置鏡像', 'mirror://device/iphone');
  // 左側桌面工具
  p.t('裝置鏡像 — 測試機 A', 60, p.top + 30, 18);
  p.t('連線中・USB', 60, p.top + 64, 14);
  p.t(`解析度 1170×2532`, 60, p.top + 94, 13);
  p.t('錄製', 60, p.top + 140, 14);
  p.t('截圖', 60, p.top + 176, 14);
  const x0 = 740;
  const pw = 440;
  let y = p.top + 24;
  p.t('9:41', x0 + 24, y, 14);
  p.t('5G 87%', x0 + pw - 80, y, 12);
  y += 36;
  const broker = r.pick(BROKERS);
  p.t(broker, x0 + 24, y, 20);
  y += 40;
  const acct = r.chance(0.5) ? fakeBrokerAccount(r) : `${r.digits(4)}-***${r.digits(4)}`;
  if (r.chance(0.5)) p.t(`證券帳號 ${acct}`, x0 + 24, y, 13, 'account', { inline: true });
  else p.t(acct, x0 + 24, y, 13, 'account');
  y += 30;
  const total = p.amt(300000, 9000000);
  if (r.chance(0.5)) {
    p.t('總資產（台幣）', x0 + 24, y, 13, 'label');
    p.t(withCommas(total), x0 + 24, y + 20, 30, 'balance_labeled');
  } else {
    // 帳號下方大字，無標籤：仍是使用者自己的資產
    p.t(withCommas(total), x0 + 24, y + 12, 30, 'balance_unlabeled');
  }
  y += 70;
  const pnl = p.amt(-80000, 150000);
  const mv = p.amt(200000, total);
  const cols: [string, string, TruthKind][] = [
    ['庫存市值', withCommas(mv), 'balance_labeled'],
    ['交割款', withCommas(p.amt(-200000, 200000)), 'balance_labeled'],
    ['未實現損益', (pnl > 0 ? '+' : '') + withCommas(pnl), 'other_amount'],
  ];
  cols.forEach(([l, v, k], i) => {
    p.t(l, x0 + 24 + i * 138, y, 12, 'label');
    p.t(v, x0 + 24 + i * 138, y + 18, 15, k);
  });
  y += 60;
  p.t('庫存', x0 + 24, y, 16);
  p.t('委託', x0 + 90, y, 16);
  p.t('成交', x0 + 156, y, 16);
  y += 34;
  const hdr = ['商品', '股數', '現價', '市值', '損益'];
  const cx = [x0 + 16, x0 + 130, x0 + 196, x0 + 262, x0 + 350];
  hdr.forEach((h, i) => p.t(h, cx[i] as number, y, 12, 'label'));
  y += 24;
  const n = r.int(4, 7);
  const used = new Set<number>();
  for (let i = 0; i < n; i++) {
    let si = r.int(0, STOCKS.length - 1);
    while (used.has(si)) si = (si + 1) % STOCKS.length;
    used.add(si);
    const [nm, code] = STOCKS[si] as [string, string];
    const price = p.amt(12, 980) + (r.chance(0.5) ? 0.5 : 0);
    const qty = p.amt(1, 20) * 1000 - (r.chance(0.2) ? p.amt(1, 900) : 0);
    p.t(nm, cx[0] as number, y, 13);
    p.t(code, cx[0] as number, y + 18, 11);
    p.t(withCommas(qty), cx[1] as number, y, 13);
    p.t(price.toFixed(2), cx[2] as number, y, 13, 'other_amount');
    p.t(withCommas(Math.round(price * qty)), cx[3] as number, y, 13, 'balance_labeled');
    const pl = p.amt(-30000, 60000);
    p.t((pl > 0 ? '+' : '') + withCommas(pl), cx[4] as number, y, 13, 'other_amount');
    y += 48;
  }
  const by = p.top + 860;
  ['首頁', '行情', '下單', '庫存', '我的'].forEach((t, i) => p.t(t, x0 + 30 + i * 84, by, 12));
  // 右側：鏡像工具的記錄
  p.t('事件記錄', 1300, p.top + 30, 16);
  for (let i = 0; i < 5; i++) p.t(`${r2(p.hh)}:${r2((p.mm + i) % 60)}:${r2(r.int(0, 59))}  ${r.pick(['tap (212, 640)', 'scroll', 'screen on', 'swipe up'])}`, 1300, p.top + 66 + i * 28, 13);
}

/** 3. 基金申購頁 */
function fundPurchase(p: Page): void {
  const { r } = p;
  p.en = false;
  const bank = r.pick(BANKS);
  p.chrome(`${bank} 基金申購`, `https://wm.${slug(r)}.example.com/fund/subscribe`);
  let y = p.top + 16;
  p.t(bank, 60, y, 22);
  const nm = fakeName(r);
  p.t(r.chance(0.5) ? `${nm} 您好` : `您好，${maskMiddle(nm, 1, 1, '○')}`, 1560, y + 4, 14, 'pii_value');
  p.sideNav(['財富總覽', '基金查詢', '基金申購', '定期定額', '我的庫存', '交易紀錄']);
  y += 70;
  const fund = r.pick(FUNDS);
  p.t(fund, 280, y, 26);
  p.t(`代碼 ${r.pick(['A', 'B', 'F'])}${r.digits(4)}　風險等級 RR${r.int(2, 5)}`, 280, y + 40, 14);
  y += 90;
  const usd = r.chance(0.35);
  const nav = r.int(800, 4200) / 100 + r.digits(2).length / 10000;
  y += p.field(`淨值（2026/12/${r.int(10, 12)}）`, usd ? `USD ${nav.toFixed(4)}` : nav.toFixed(4), 280, y, 'other_amount', { mode: r.chance(0.5) ? 'left' : 'above' });
  y += p.field('漲跌', `${r.chance(0.5) ? '+' : '-'}${(r.int(1, 90) / 100).toFixed(2)} (${(r.int(1, 200) / 100).toFixed(2)}%)`, 280, y, 'text', { mode: 'left' });
  y += p.field('最低申購金額', p.m(r.pick([3000, 10000])), 280, y, 'other_amount', { mode: 'left' });
  y += 20;
  p.t('申購資料', 280, y, 20);
  y += 44;
  const amount = p.amt(3000, 300000, 1000);
  y += p.input('申購金額', withCommas(amount), '請輸入金額', 280, y, 'other_amount');
  y += p.field('手續費率', `${r.pick(['1.5', '1.2', '0.6', '3.0'])}%（優惠後）`, 280, y, 'text', { mode: 'left' });
  y += p.field('手續費', p.m(Math.round(amount * 0.015)), 280, y, 'other_amount', { mode: p.mode() });
  y += p.field('扣款金額合計', p.m(Math.round(amount * 1.015)), 280, y, 'other_amount', { mode: 'left', vf: 20 });
  // 扣款帳戶
  let ay = p.top + 260;
  const ax = 1120;
  p.t('扣款帳戶', ax, ay, 16, 'label');
  ay += 30;
  const acct = r.chance(0.6) ? `活存 ${fakeMaskedAccount(r)}` : fakeBankAccount(r);
  p.t(acct, ax + 10, ay, 15, 'account');
  const bal = p.amt(5000, 900000);
  const v = r.int(0, 2);
  if (v === 0) {
    p.t(p.m(bal), ax + 260, ay, 15, 'balance_unlabeled');
  } else if (v === 1) {
    ay += 34;
    p.field('可用餘額', p.m(bal), ax + 10, ay, 'balance_labeled', { mode: 'left', f: 14 });
  } else {
    ay += 34;
    p.t(`可用餘額：${p.m(bal)}`, ax + 10, ay, 14, 'balance_labeled', { inline: true });
  }
  ay += 60;
  p.t('配息方式', ax, ay, 16, 'label');
  p.t(r.pick(['現金配息', '再投資']), ax + 100, ay, 16);
  ay += 60;
  p.t('□ 我已詳閱公開說明書及風險預告書', ax, ay, 14);
  p.t('確認申購', ax, ay + 50, 16);
  p.t('取消', ax + 140, ay + 50, 16);
  ay += 120;
  p.t('績效（台幣計價）', ax, ay, 16);
  ['近1月', '近3月', '近6月', '近1年', '成立以來'].forEach((k, i) => {
    p.t(k, ax + i * 120, ay + 34, 13, 'label');
    p.t(`${(r.int(-500, 3000) / 100).toFixed(2)}%`, ax + i * 120, ay + 56, 14);
  });
  p.t(`客服 0800-0${r.digits(2)}-${r.digits(3)}`, 280, p.bottom - 50, 13);
}

/** 4. P2P 轉帳完成確認 */
function p2pConfirm(p: Page): void {
  const { r } = p;
  const bank = p.en ? r.pick(BANKS_EN) : r.pick(BANKS);
  p.chrome(p.T('轉帳結果', 'Transfer result'), `https://ebank.${slug(r)}.example.com/p2p/result`);
  p.t(bank, 60, p.top + 16, 22);
  p.topNav(p.en ? ['Home', 'Transfer', 'Pay', 'Settings', 'Log out'] : ['首頁', '轉帳', '繳費', '設定', '登出'], 1240, p.top + 20);
  const cx = 620;
  let y = p.top + 100;
  p.t(p.T('轉帳成功', 'Transfer successful'), cx + 220, y, 28);
  y += 60;
  const amount = p.amt(100, 50000);
  if (r.chance(0.5)) {
    // 頁面上方大字＝轉帳金額（非餘額）
    p.t(p.m(amount), cx + 220, y, 34, 'other_amount');
    y += 70;
  }
  const lw = 170;
  const rows: [string, string, TruthKind][] = [];
  rows.push([p.T('轉帳金額', 'Amount'), p.m(amount), 'other_amount']);
  rows.push([p.T('手續費', 'Fee'), p.m(r.pick([0, 0, 10, 15])), 'other_amount']);
  const payee = p.en ? fakeNameEn(r) : fakeName(r);
  rows.push([p.T('收款人', 'Payee'), r.chance(0.4) ? maskMiddle(payee, 1, 1, '*') : payee, 'pii_value']);
  if (r.chance(0.5)) rows.push([p.T('收款手機', 'Payee mobile'), r.chance(0.5) ? `09${r.digits(2)}-***-${r.digits(3)}` : fakeMobile(r), 'phone']);
  else rows.push([p.T('收款帳號', 'Payee account'), `(${r.digits(3)}) ${r.chance(0.5) ? fakeMaskedAccount(r) : fakeBankAccount(r)}`, 'account']);
  const srcAcct = `${p.T('活存', 'Savings')} ${fakeMaskedAccount(r)}`;
  rows.push([p.T('轉出帳戶', 'From'), srcAcct, 'account']);
  rows.push([p.T('交易時間', 'Time'), `2026/12/14 ${p.clock()}:${r2(r.int(0, 59))}`, 'text']);
  rows.push([p.T('交易序號', 'Reference no.'), `${r.digits(4)}${r.digits(4)}${r.digits(6)}`, 'text']);
  rows.push([p.T('備註', 'Memo'), r.pick(p.en ? ['Dinner split', 'Rent', 'Gift'] : ['晚餐分帳', '房租', '團購', '生日禮物']), 'text']);
  const after = r.int(0, 2);
  const bal = p.amt(1000, 600000);
  for (const [l, v, k] of rows) {
    if (k === 'account' && l === p.T('轉出帳戶', 'From') && after === 2) {
      // 轉出帳戶旁無標籤餘額
      p.t(l, cx, y, 16, 'label');
      p.t(v, cx + lw, y, 16, 'account');
      p.t(p.m(bal), cx + lw + textWidth(v, 16) + 40, y, 16, 'balance_unlabeled');
      y += 46;
      continue;
    }
    y += p.field(l, v, cx, y, k, { labelW: lw, mode: k === 'text' ? 'left' : r.chance(0.2) ? 'inline' : 'left' }) + 10;
  }
  if (after === 0) y += p.field(p.T('轉出後可用餘額', 'Available balance after transfer'), p.m(bal), cx, y, 'balance_labeled', { labelW: lw + 40, mode: r.chance(0.3) ? 'inline' : 'left' }) + 10;
  y += 30;
  p.t(p.T('再轉一筆', 'New transfer'), cx, y, 16);
  p.t(p.T('回首頁', 'Home'), cx + 160, y, 16);
  p.t(p.T('分享收據', 'Share receipt'), cx + 300, y, 16);
}

/** 5. 網銀台幣轉帳表單 */
function transferForm(p: Page): void {
  const { r } = p;
  const bank = p.en ? r.pick(BANKS_EN) : r.pick(BANKS);
  p.chrome(p.T(`${bank} 網路銀行`, `${bank} Online`), `https://ebank.${slug(r)}.example.com/transfer/twd`);
  p.t(bank, 40, p.top + 16, 22);
  p.t(p.T(`上次登入 2026/12/${r.int(10, 13)} ${r2(r.int(8, 22))}:${r2(r.int(0, 59))}`, `Last login 2026/12/${r.int(10, 13)}`), 1500, p.top + 22, 13);
  p.sideNav(p.en ? ['Overview', 'TWD transfer', 'FX transfer', 'Bill pay', 'Payees', 'Settings'] : ['帳戶總覽', '台幣轉帳', '外幣轉帳', '繳費', '約定帳號', '設定']);
  let y = p.top + 90;
  const x = 300;
  p.t(p.T('台幣轉帳', 'TWD Transfer'), x, y, 26);
  y += 60;
  p.t(p.T('轉出帳戶', 'From account'), x, y, 16, 'label');
  y += 30;
  p.t(`${p.T('活期存款', 'Savings')} ${r.chance(0.5) ? fakeMaskedAccount(r) : fakeBankAccount(r)}`, x + 12, y, 16, 'account');
  const bal = p.amt(2000, 1500000);
  if (r.chance(0.6)) {
    p.t(p.m(bal), x + 420, y, 16, 'balance_unlabeled');
    y += 40;
  } else {
    y += 34;
    y += p.field(p.T('可用餘額', 'Available balance'), p.m(bal), x + 12, y, 'balance_labeled', { mode: r.chance(0.5) ? 'inline' : 'left', f: 14 });
  }
  y += 20;
  const mode = r.chance(0.5) ? 'left' : 'above';
  y += p.input(p.T('轉入銀行', 'To bank'), `${r.digits(3)} ${p.en ? r.pick(BANKS_EN) : r.pick(BANKS)}`, '', x, y, 'text', { mode });
  y += p.input(p.T('轉入帳號', 'To account'), r.chance(0.15) ? null : fakeBankAccount(r), p.T('請輸入帳號', 'Account number'), x, y, 'account', { mode });
  const amount = p.amt(100, 200000);
  y += p.input(p.T('轉帳金額', 'Amount'), r.chance(0.1) ? null : withCommas(amount), p.T('請輸入金額', 'Enter amount'), x, y, 'other_amount', { mode });
  y += p.field(p.T('手續費', 'Fee'), p.m(r.pick([0, 10, 15, 30])), x, y, 'other_amount', { mode: 'left' });
  y += p.input(p.T('轉帳日期', 'Date'), r.pick(['2026/12/14', '2026/12/15', '2026/12/20']), '', x, y, 'text', { mode });
  y += p.input(p.T('備註（選填）', 'Memo (optional)'), r.chance(0.5) ? null : r.pick(['房租', '還款', 'Tuition', '貨款']), p.T('最多 20 字', 'Up to 20 chars'), x, y, 'text', { mode });
  y += 10;
  p.t(p.T('下一步', 'Next'), x, y, 16);
  p.t(p.T('清除', 'Clear'), x + 120, y, 16);
  // 右側：限額與約定帳號
  let ry = p.top + 150;
  const rx = 1280;
  p.t(p.T('轉帳限額', 'Transfer limits'), rx, ry, 18);
  ry += 40;
  ry += p.field(p.T('今日已轉出', 'Sent today'), p.m(p.amt(0, 50000)), rx, ry, 'other_amount', { mode: 'left', f: 14 });
  ry += p.field(p.T('今日剩餘轉帳額度', 'Remaining daily limit'), p.m(p.amt(50000, 3000000, 1000)), rx, ry, 'other_amount', { mode: 'left', f: 14 });
  ry += 30;
  p.t(p.T('常用轉入帳號', 'Saved payees'), rx, ry, 18);
  ry += 40;
  for (let i = 0; i < r.int(2, 4); i++) {
    p.t(p.en ? fakeNameEn(r) : fakeName(r), rx, ry, 15, 'pii_value');
    p.t(`(${r.digits(3)}) ${fakeMaskedAccount(r)}`, rx + 150, ry, 15, 'account');
    ry += 40;
  }
  p.t(p.T(`24 小時客服 0800-0${r.digits(2)}-${r.digits(3)}`, `24h hotline 0800-0${r.digits(2)}-${r.digits(3)}`), rx, p.bottom - 50, 13);
}

/** 6. 綜合所得稅申報 */
function taxFiling(p: Page): void {
  const { r } = p;
  p.en = false;
  p.chrome('綜合所得稅電子結算申報', `https://tax.${slug(r)}.example.org/efile/${r.chance(0.5) ? 'basic' : 'calc'}`);
  p.t('綜合所得稅電子結算申報（115 年度）', 60, p.top + 16, 22);
  p.t('申報期間 5/1～5/31', 1560, p.top + 22, 14);
  p.sideNav(['1 基本資料', '2 所得資料', '3 扣除額', '4 稅額試算', '5 退稅帳戶', '6 確認申報'], 40, p.top + 100);
  const x = 300;
  let y = p.top + 90;
  if (r.chance(0.5)) {
    // 基本資料：個資填寫頁
    p.isPiiForm = true;
    p.t('納稅義務人基本資料', x, y, 22);
    y += 56;
    const lw = 150;
    const rows: [string, string, string, TruthKind][] = [
      ['納稅義務人姓名', fakeName(r), '請輸入姓名', 'pii_value'],
      ['身分證統一編號', fakeTwId(r), '請輸入身分證號', 'id_number'],
      ['出生日期', fakeBirthday(r), '民國年/月/日', 'pii_value'],
      ['戶籍地址', fakeAddress(r), '請輸入戶籍地址', 'pii_value'],
      ['聯絡電話', r.chance(0.5) ? fakeMobile(r) : fakeLandline(r), '請輸入電話', 'phone'],
      ['電子郵件', fakeEmail(r), '用於寄送申報收執', 'email'],
      ['配偶姓名', fakeName(r), '無配偶免填', 'pii_value'],
      ['配偶身分證', fakeTwId(r), '無配偶免填', 'id_number'],
    ];
    for (const [l, v, ph, k] of rows) y += p.input(l, r.chance(0.12) ? null : v, ph, x, y, k, { labelW: lw }) + 4;
    // 扶養親屬表格
    y += 10;
    p.t('受扶養親屬', 1180, p.top + 146, 18);
    ['稱謂', '姓名', '身分證號'].forEach((h, i) => p.t(h, 1180 + i * 130, p.top + 186, 14, 'label'));
    for (let i = 0; i < r.int(1, 3); i++) {
      const ry = p.top + 222 + i * 40;
      p.t(r.pick(['子女', '父', '母']), 1180, ry, 14, 'input_value');
      p.t(fakeName(r), 1310, ry, 14, 'pii_value');
      p.t(r.chance(0.4) ? maskMiddle(fakeTwId(r), 3, 3) : fakeTwId(r), 1440, ry, 14, 'id_number');
    }
    p.t('新增親屬', 1180, p.top + 400, 14);
    p.t('暫存', x, Math.min(y + 10, p.bottom - 60), 16);
    p.t('下一步', x + 120, Math.min(y + 10, p.bottom - 60), 16);
  } else {
    // 稅額試算
    p.t('稅額試算', x, y, 22);
    const name = fakeName(r);
    p.t(r.chance(0.5) ? `納稅義務人：${maskMiddle(name, 1, 1, '○')}` : `納稅義務人：${name}`, 900, y + 4, 15, 'pii_value', { inline: true });
    p.t(r.chance(0.5) ? maskMiddle(fakeTwId(r), 3, 3) : fakeTwId(r), 1260, y + 4, 15, 'id_number');
    y += 60;
    const sal = p.amt(450000, 2800000);
    const intr = p.amt(0, 60000);
    const div = p.amt(0, 120000);
    const exempt = 97000 * r.int(1, 4);
    const std = r.pick([131000, 262000]);
    const salDed = 218000;
    const net = Math.max(0, sal + intr + div - exempt - std - salDed);
    const tax = Math.round(net * r.pick([0.05, 0.12]));
    const withheld = Math.round(sal * r.pick([0.03, 0.05, 0.06]));
    const lines: [string, number][] = [
      ['薪資所得', sal], ['利息所得', intr], ['股利所得', div], ['免稅額', exempt], ['標準扣除額', std], ['薪資所得特別扣除額', salDed],
      ['綜合所得淨額', net], ['應納稅額', tax], ['已扣繳稅額', withheld],
    ];
    for (const [l, v] of lines) {
      p.t(l, x, y, 16, 'label');
      p.t(p.m(v), x + 360, y, 16, 'other_amount');
      y += 42;
    }
    const diff = tax - withheld;
    y += 10;
    p.field(diff >= 0 ? '應自行繳納稅額' : '應退稅額', p.m(Math.abs(diff)), x, y, 'other_amount', { mode: r.chance(0.3) ? 'inline' : 'left', vf: 22, labelW: 360 });
    y += 60;
    p.t('退稅帳戶', x, y, 16, 'label');
    p.t(`${r.digits(3)}-${r.chance(0.5) ? fakeMaskedAccount(r) : fakeBankAccount(r)}`, x + 140, y, 16, 'account');
    p.t('上一步', x, y + 60, 16);
    p.t('確認申報', x + 120, y + 60, 16);
    p.t('稅額試算說明', 1180, p.top + 160, 18);
    p.t('免稅額每人 97,000 元；70 歲以上 145,500 元', 1180, p.top + 200, 14);
    p.t('標準扣除額 單身 131,000 元；有配偶 262,000 元', 1180, p.top + 230, 14);
    p.t(`諮詢專線 0800-0${r.digits(2)}-${r.digits(3)}`, 1180, p.top + 280, 14);
  }
}

/** 7. 醫院門診網路掛號（個資填寫頁） */
function medicalRegistration(p: Page): void {
  const { r } = p;
  const hosp = p.en ? r.pick(['Kanghe General Hospital', 'Riverside Medical Center']) : r.pick(['康和綜合醫院', '安澄紀念醫院', '仁溪醫療中心']);
  p.chrome(p.T('網路掛號', 'Online registration'), `https://reg.${r.pick(['kanghe', 'anchen', 'renxi'])}.example.org/opd/book`);
  p.t(hosp, 60, p.top + 16, 22);
  p.topNav(p.en ? ['Departments', 'Doctors', 'Book', 'Check / Cancel'] : ['門診時刻表', '醫師介紹', '網路掛號', '查詢／取消掛號'], 1080, p.top + 20);
  p.isPiiForm = true;
  const x = 260;
  let y = p.top + 100;
  p.t(p.T('門診網路掛號', 'Outpatient Booking'), x, y, 26);
  y += 56;
  const dept = p.en ? r.pick(['Family Medicine', 'Dermatology', 'ENT', 'Cardiology']) : r.pick(['家醫科', '皮膚科', '耳鼻喉科', '心臟內科', '眼科']);
  const docName = p.en ? fakeNameEn(r) : fakeName(r);
  const lw = 150;
  y += p.input(p.T('就診科別', 'Department'), dept, p.T('請選擇', 'Select'), x, y, 'input_value', { labelW: lw });
  y += p.input(p.T('醫師', 'Doctor'), p.en ? `Dr. ${docName}` : `${docName} 醫師`, p.T('請選擇', 'Select'), x, y, 'pii_value', { labelW: lw });
  y += p.input(p.T('看診日期', 'Date'), `2026/12/${r.int(15, 30)} ${p.T(r.pick(['上午診', '下午診', '夜診']), r.pick(['AM', 'PM', 'Evening']))}`, '', x, y, 'input_value', { labelW: lw });
  p.t(p.T('○ 初診　● 複診', '○ First visit  ● Return visit'), x, y + 6, 15);
  y += 46;
  const rows: [string, string, string, TruthKind][] = [
    [p.T('身分證／居留證號', 'ID / ARC No.'), fakeTwId(r), p.T('請輸入證號', 'ID number'), 'id_number'],
    [p.T('出生日期', 'Date of birth'), fakeBirthday(r), 'YYYY/MM/DD', 'pii_value'],
    [p.T('姓名', 'Name'), p.en ? fakeNameEn(r) : fakeName(r), p.T('初診必填', 'Required for first visit'), 'pii_value'],
    [p.T('手機號碼', 'Mobile'), fakeMobile(r), p.T('掛號通知簡訊', 'For SMS reminder'), 'phone'],
    [p.T('健保卡號', 'NHI card No.'), `0000${r.digits(8)}`, p.T('卡片正面號碼', 'Card number'), 'pii_value'],
  ];
  for (const [l, v, ph, k] of rows) y += p.input(l, r.chance(0.15) ? null : v, ph, x, y, k, { labelW: lw });
  p.t(p.T('送出掛號', 'Submit'), x, y + 10, 16);
  // 右側：門診表與費用
  let ry = p.top + 156;
  const rx = 1150;
  p.t(p.T(`${dept} 本週門診`, `${dept} this week`), rx, ry, 18);
  ry += 40;
  ['一', '二', '三', '四', '五'].forEach((d, i) => p.t(p.en ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'][i] as string : `週${d}`, rx + 110 + i * 120, ry, 14, 'label'));
  ry += 30;
  for (const sess of p.en ? ['AM', 'PM'] : ['上午', '下午']) {
    p.t(sess, rx, ry, 14, 'label');
    for (let i = 0; i < 5; i++) if (r.chance(0.6)) p.t(p.en ? fakeNameEn(r).split(' ')[1] as string : fakeName(r), rx + 110 + i * 120, ry, 14, 'pii_value');
    ry += 40;
  }
  ry += 20;
  y = ry;
  y += p.field(p.T('掛號費', 'Registration fee'), p.m(r.pick([100, 150, 200])), rx, y, 'other_amount', { mode: 'left', f: 15 });
  y += p.field(p.T('部分負擔', 'Copayment'), p.m(r.pick([0, 50, 170, 420])), rx, y, 'other_amount', { mode: 'left', f: 15 });
  p.t(p.T(`掛號專線 0800-${r.digits(3)}-${r.digits(3)}`, `Hotline 0800-${r.digits(3)}-${r.digits(3)}`), rx, y + 20, 14);
}

/** 8. 電信資費方案結帳 */
function telecomCheckout(p: Page): void {
  const { r } = p;
  p.en = false;
  const tel = r.pick(['遠颯電信', '星澄電信', '青鳥行動']);
  p.chrome(`${tel} 線上門市`, `https://shop.${r.pick(['yuansa', 'xingcheng', 'qingniao'])}.example.net/checkout`);
  p.t(tel, 60, p.top + 16, 22);
  p.topNav(['手機', '資費方案', '攜碼', '家用寬頻', '購物車'], 1100, p.top + 20);
  p.t('結帳確認', 260, p.top + 90, 26);
  const plans: [string, number][] = [['4G 499 型', 499], ['5G 799 輕量', 799], ['5G 1399 吃到飽', 1399], ['5G 1699 雙卡', 1699]];
  let x = 260;
  const sel = r.int(0, 3);
  plans.forEach(([n, pr], i) => {
    p.t(n + (i === sel ? '（已選）' : ''), x, p.top + 150, 16);
    p.t(`${p.m(pr)}/月`, x, p.top + 180, 15, 'other_amount');
    p.t(`${r.pick([24, 30, 36])} 個月合約`, x, p.top + 206, 13);
    x += 280;
  });
  let y = p.top + 270;
  const device = `${r.pick(['星耀', '曜石', '凌光'])} ${r.pick(['X12', 'S9', 'Note 7'])} ${r.pick(['128GB', '256GB'])}`;
  p.t('商品', 260, y, 16, 'label');
  p.t(device, 400, y, 16);
  p.t(p.m(p.amt(2000, 30000, 10)), 900, y, 16, 'other_amount');
  y += 44;
  const portIn = r.chance(0.5);
  y += p.field(portIn ? '攜碼門號' : '新選門號', fakeMobile(r).replace(/^\+886[- ]/, '0'), 260, y, 'phone', { labelW: 140 });
  y += 10;
  p.t('申辦人資料', 260, y, 18);
  y += 40;
  const name = fakeName(r);
  y += p.field('申辦人', r.chance(0.5) ? maskMiddle(name, 1, 1, '*') : name, 260, y, 'pii_value', { labelW: 140 });
  y += p.field('身分證字號', r.chance(0.6) ? maskMiddle(fakeTwId(r), 3, 3) : fakeTwId(r), 260, y, 'id_number', { labelW: 140 });
  y += p.field('聯絡 Email', fakeEmail(r), 260, y, 'email', { labelW: 140 });
  y += p.field('帳單地址', fakeAddress(r), 260, y, 'pii_value', { labelW: 140 });
  p.t('修改資料', 260, y + 6, 14);
  // 金額摘要
  let ry = p.top + 270;
  const rx = 1300;
  p.t('付款摘要', rx, ry, 18);
  ry += 44;
  const items: [string, number][] = [['手機專案價', p.amt(0, 25000, 10)], ['預繳月租', plans[sel]![1] * r.pick([1, 2, 3])], ['SIM 卡費', 300], ['門號折扣', -r.pick([0, 200, 500])]];
  for (const [l, v] of items) {
    p.t(l, rx, ry, 15, 'label');
    p.t(p.m(v), rx + 240, ry, 15, 'other_amount');
    ry += 36;
  }
  const total = items.reduce((a, [, v]) => a + v, 0);
  ry += p.field('應付總額', p.m(total), rx, ry + 8, 'other_amount', { mode: r.chance(0.3) ? 'inline' : 'left', vf: 22, labelW: 240 });
  p.t('付款方式', rx, ry + 30, 15, 'label');
  p.t(fakeMaskedCard(r), rx + 120, ry + 30, 15, 'card');
  p.t('確認付款', rx, ry + 90, 16);
  p.t(`客服 0800-0${r.digits(2)}-${r.digits(3)}`, rx, p.bottom - 50, 13);
}

/** 9. 外送訂單頁 */
function foodDelivery(p: Page): void {
  const { r } = p;
  const app = p.T(r.pick(['飽飽外送', '快遞喵']), r.pick(['Fooddash', 'BiteRun']));
  p.chrome(p.T(`${app}｜訂單`, `${app} | Order`), `https://www.${r.pick(['baobao', 'kuaimiao', 'biterun'])}.example.com/orders/${r.digits(8)}`);
  p.t(app, 60, p.top + 16, 22);
  const walletV = r.int(0, 2);
  const wallet = p.amt(0, 3000);
  if (walletV === 0) p.t(`${p.T('錢包餘額', 'Wallet balance')} ${p.m(wallet)}`, 1500, p.top + 22, 14, 'balance_labeled', { inline: true });
  else if (walletV === 1) {
    p.t(p.T('錢包', 'Wallet'), 1500, p.top + 22, 14, 'label');
    p.t(p.m(wallet), 1560, p.top + 22, 14, 'balance_unlabeled');
  }
  let y = p.top + 90;
  const x = 300;
  p.t(p.T('訂單狀態：外送中', 'Order status: On the way'), x, y, 24);
  p.t(p.T(`預計 ${r2(p.hh)}:${r2((p.mm + 25) % 60)} 送達`, `ETA ${r2(p.hh)}:${r2((p.mm + 25) % 60)}`), x, y + 40, 16);
  p.t(p.T(`訂單編號 #${r.digits(10)}`, `Order #${r.digits(10)}`), x, y + 70, 14);
  y += 120;
  const rest = p.T(r.pick(['老街雞腿飯', '巷口麵館', '晨光早午餐']), r.pick(['Corner Noodle', 'Sunny Brunch', 'Green Bowl']));
  p.t(rest, x, y, 20);
  y += 44;
  const menu = p.en ? ['Chicken rice', 'Beef noodles', 'Caesar salad', 'Iced tea', 'Fries'] : ['雞腿便當', '紅燒牛肉麵', '燙青菜', '珍珠奶茶', '滷蛋', '酸辣湯'];
  let sub = 0;
  for (let i = 0; i < r.int(2, 5); i++) {
    const q = r.int(1, 3);
    const pr = p.amt(20, 260, 5);
    sub += q * pr;
    p.t(`${r.pick(menu)} × ${q}`, x, y, 16);
    p.t(p.m(q * pr), x + 500, y, 16, 'other_amount');
    y += 36;
  }
  y += 10;
  const fees: [string, number][] = [[p.T('小計', 'Subtotal'), sub], [p.T('外送費', 'Delivery fee'), p.amt(0, 79)], [p.T('服務費', 'Service fee'), Math.round(sub * 0.05)], [p.T('優惠折抵', 'Promo'), -r.pick([0, 30, 50, 80])]];
  for (const [l, v] of fees) {
    p.t(l, x, y, 15, 'label');
    p.t(p.m(v), x + 500, y, 15, 'other_amount');
    y += 32;
  }
  const total = fees.reduce((a, [, v]) => a + v, 0);
  p.t(p.T('合計', 'Total'), x, y + 6, 18, 'label');
  p.t(p.m(total), x + 500, y + 6, 18, 'other_amount');
  y += 50;
  const byCard = r.chance(0.6);
  p.field(p.T('付款方式', 'Payment'), byCard ? fakeMaskedCard(r) : p.T('貨到付款', 'Cash on delivery'), x, y, byCard ? 'card' : 'text', { mode: byCard ? undefined : 'left' });
  // 右側：配送資訊
  let ry = p.top + 210;
  const rx = 1080;
  p.t(p.T('配送資訊', 'Delivery details'), rx, ry, 20);
  ry += 44;
  ry += p.field(p.T('收件人', 'Recipient'), p.en ? fakeNameEn(r) : fakeName(r), rx, ry, 'pii_value');
  ry += p.field(p.T('聯絡電話', 'Phone'), fakeMobile(r), rx, ry, 'phone');
  ry += p.field(p.T('外送地址', 'Address'), fakeAddress(r), rx, ry, 'pii_value');
  ry += p.field(p.T('給外送員的備註', 'Note to courier'), r.pick(p.en ? ['Leave at door', 'Call on arrival'] : ['放管理室', '到了請打電話', '不要按電鈴']), rx, ry, 'text', { mode: 'above' });
  ry += 20;
  p.t(p.T('外送夥伴', 'Your courier'), rx, ry, 16, 'label');
  p.t(p.en ? fakeNameEn(r) : fakeName(r), rx + 120, ry, 16, 'pii_value');
  p.t(`★ ${(r.int(45, 50) / 10).toFixed(1)}`, rx + 260, ry, 14);
  p.t(p.T('聯絡外送員', 'Contact courier'), rx, ry + 40, 15);
  p.t(p.T(`客服 0800-${r.digits(3)}-${r.digits(3)}`, `Support 0800-${r.digits(3)}-${r.digits(3)}`), rx, p.bottom - 50, 13);
}

/** 10. 試算表個人預算（支出表或存款表） */
function budgetSheet(p: Page): void {
  const { r } = p;
  const e = p.en;
  const savings = r.chance(0.55);
  const fileName = p.T(r.pick(['2026 家庭預算', '我的記帳本', '理財規劃']), r.pick(['Budget 2026', 'My finances', 'Household budget']));
  p.chrome(`${fileName} - ${p.T('試算表', 'Sheets')}`, `https://sheets.example.com/d/${r.digits(6)}${r.pick(['abc', 'xyz', 'k2q'])}/edit`);
  let y = p.top + 10;
  p.t(fileName, 60, y, 18);
  p.topNav(e ? ['File', 'Edit', 'View', 'Insert', 'Format', 'Data', 'Tools'] : ['檔案', '編輯', '檢視', '插入', '格式', '資料', '工具'], 60, y + 30, 13);
  y += 70;
  const fy = y;
  y += 40;
  const colW = 220;
  const gx = 80;
  const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
  letters.forEach((l, i) => p.t(l, gx + i * colW + colW / 2 - 4, y, 12));
  y += 26;
  type Cell = { text: string; kind: TruthKind; ref: string };
  const cells: Cell[] = [];
  const row = (rn: number, vals: [string, TruthKind][]) => {
    const ry = y + (rn - 1) * 30;
    p.t(String(rn), 40, ry, 12);
    vals.forEach(([v, k], i) => {
      if (!v) return;
      p.t(v, gx + i * colW + 6, ry, 14, k);
      cells.push({ text: v, kind: k, ref: `${letters[i]}${rn}` });
    });
  };
  if (savings) {
    const labeled = r.chance(0.35);
    const months = e ? ['Oct', 'Nov', 'Dec'] : ['10月', '11月', '12月'];
    const hdr: [string, TruthKind][] = labeled
      ? [[e ? 'Account' : '帳戶', 'label'], [e ? 'Number' : '帳號', 'label'], [e ? 'Balance' : '目前餘額', 'label'], [e ? 'Note' : '備註', 'label']]
      : [[e ? 'Account' : '帳戶', 'label'], [e ? 'Number' : '帳號', 'label'], ...months.map((m): [string, TruthKind] => [m, 'label']), [e ? 'Note' : '備註', 'label']];
    row(1, hdr);
    const accts = e ? ['Harborlight checking', 'Maplestone savings', 'Time deposit', 'USD account', 'Brokerage cash'] : ['樺林 活存', '青嵐 數位帳戶', '定存', '外幣帳戶(USD)', '證券交割戶'];
    const n = r.int(3, 5);
    const totals = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      const acct = r.chance(0.6) ? fakeMaskedAccount(r) : '';
      const vals: [string, TruthKind][] = [[accts[i] as string, 'text'], [acct, 'account']];
      const base = p.amt(5000, 800000);
      if (labeled) {
        totals[0]! += base;
        vals.push([withCommas(base), 'balance_labeled']);
      } else {
        for (let k = 0; k < 3; k++) {
          const v = Math.max(0, base + p.amt(-20000, 20000));
          totals[k]! += v;
          vals.push([withCommas(v), 'balance_unlabeled']);
        }
      }
      vals.push([r.pick(e ? ['', 'emergency', 'travel fund'] : ['', '緊急預備金', '旅遊基金', '1.6%']), 'text']);
      row(i + 2, vals);
    }
    const tr: [string, TruthKind][] = [[e ? 'Total' : '合計', 'label'], ['', 'text']];
    if (labeled) tr.push([withCommas(totals[0]!), 'balance_labeled']);
    else for (let k = 0; k < 3; k++) tr.push([withCommas(totals[k]!), 'balance_unlabeled']);
    row(n + 3, tr);
  } else {
    row(1, [[e ? 'Date' : '日期', 'label'], [e ? 'Category' : '類別', 'label'], [e ? 'Item' : '項目', 'label'], [e ? 'Amount' : '金額', 'label'], [e ? 'Paid by' : '付款方式', 'label']]);
    const cats = e ? ['Food', 'Transport', 'Rent', 'Utilities', 'Fun'] : ['餐飲', '交通', '房租', '水電', '娛樂', '日用品'];
    const items = e ? ['Lunch', 'MRT top-up', 'Rent Dec', 'Electric bill', 'Movie', 'Groceries'] : ['午餐', '悠遊卡加值', '12月房租', '電費', '電影', '超市'];
    const n = r.int(6, 12);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const v = p.amt(40, 18000);
      sum += v;
      const pay = r.pick(['cash', 'card', 'transfer']);
      row(i + 2, [
        [`12/${r2(r.int(1, 14))}`, 'text'], [r.pick(cats), 'text'], [r.pick(items), 'text'], [withCommas(v), 'other_amount'],
        [pay === 'cash' ? (e ? 'Cash' : '現金') : pay === 'card' ? `${e ? 'Card' : '信用卡'} *${r.digits(4)}` : e ? 'Transfer' : '轉帳', pay === 'card' ? 'card' : 'text'],
      ]);
    }
    row(n + 3, [[e ? 'Total' : '合計', 'label'], ['', 'text'], ['', 'text'], [withCommas(sum), 'other_amount']]);
    const budget = p.amt(sum, sum + 20000, 1000);
    const sx = gx + 6 * colW - 120;
    p.t(e ? 'Monthly budget' : '本月預算', sx, y + 30, 14, 'label');
    p.t(withCommas(budget), sx, y + 52, 16, 'other_amount');
    p.t(e ? 'Budget left' : '剩餘預算', sx, y + 92, 14, 'label');
    p.t(withCommas(budget - sum), sx, y + 114, 16, 'other_amount');
  }
  // 公式列：顯示選取儲存格內容（真值同該儲存格）
  const selCell = r.pick(cells.filter((c) => c.kind !== 'label'));
  p.t(selCell.ref, 60, fy, 13);
  p.t('fx', 140, fy, 13);
  p.t(selCell.text, 180, fy, 13, selCell.kind);
  // 工作表分頁
  const tabs = e ? ['Expenses', 'Income', 'Savings', 'Summary'] : ['支出', '收入', '存款', '總覽'];
  let tx = 80;
  for (const t of tabs) tx += p.t(t, tx, p.bottom - 34, 13).rect.w + 40;
}

/** 11. CRM 客戶資料頁 */
function crmRecord(p: Page): void {
  const { r } = p;
  const app = p.T('雲途 CRM', 'Cloudpath CRM');
  p.chrome(`${app}`, `https://crm.example.com/contacts/${r.digits(7)}`);
  p.t(app, 40, p.top + 16, 20);
  p.sideNav(p.en ? ['Dashboard', 'Leads', 'Contacts', 'Accounts', 'Deals', 'Reports'] : ['儀表板', '潛在客戶', '聯絡人', '公司', '商機', '報表']);
  const x = 280;
  let y = p.top + 80;
  const custName = p.en ? fakeNameEn(r) : fakeName(r);
  p.t(custName, x, y, 28, 'pii_value');
  const company = r.pick(COMPANIES);
  p.t(`${p.T(r.pick(['採購經理', '財務長', '專案經理']), r.pick(['Procurement Manager', 'CFO', 'Project Lead']))} · ${company}`, x, y + 42, 15);
  p.t(`${p.T('客戶編號', 'Customer ID')} CUS-${r.digits(8)}`, x, y + 70, 13);
  y += 120;
  const rows: [string, string, TruthKind][] = [
    [p.T('公司電話', 'Office'), fakeLandline(r) + (r.chance(0.5) ? ` #${r.int(100, 999)}` : ''), 'phone'],
    [p.T('手機', 'Mobile'), fakeMobile(r), 'phone'],
    ['Email', fakeEmail(r), 'email'],
    [p.T('地址', 'Address'), fakeAddress(r), 'pii_value'],
    [p.T('生日', 'Birthday'), fakeBirthday(r), 'pii_value'],
    [p.T('客戶等級', 'Tier'), r.pick(['A', 'B', 'VIP']), 'text'],
    [p.T('負責業務', 'Owner'), p.en ? fakeNameEn(r) : fakeName(r), 'pii_value'],
  ];
  for (const [l, v, k] of rows) y += p.field(l, v, x, y, k, { labelW: 130, mode: k === 'text' ? 'left' : undefined });
  // 商機表
  let ty = p.top + 80;
  const tx = 960;
  p.t(p.T('商機', 'Deals'), tx, ty, 20);
  ty += 40;
  const hdr = p.en ? ['Deal', 'Amount', 'Stage', 'Owner'] : ['商機名稱', '金額', '階段', '負責人'];
  const cxs = [tx, tx + 300, tx + 470, tx + 610];
  hdr.forEach((h, i) => p.t(h, cxs[i] as number, ty, 14, 'label'));
  ty += 32;
  for (let i = 0; i < r.int(2, 5); i++) {
    p.t(p.T(r.pick(['年度維護合約', '設備汰換', '教育訓練', '雲端授權']), r.pick(['Annual support', 'Hardware refresh', 'Training', 'Cloud licences'])) + ` ${2026 + r.int(0, 1)}`, cxs[0] as number, ty, 14);
    p.t(p.m(p.amt(30000, 3000000, 1000)), cxs[1] as number, ty, 14, 'other_amount');
    p.t(p.T(r.pick(['提案', '議價', '成交', '流失']), r.pick(['Proposal', 'Negotiation', 'Won', 'Lost'])), cxs[2] as number, ty, 14);
    p.t(p.en ? fakeNameEn(r) : fakeName(r), cxs[3] as number, ty, 14, 'pii_value');
    ty += 36;
  }
  ty += 30;
  p.t(p.T('活動紀錄', 'Activity'), tx, ty, 20);
  ty += 40;
  for (let i = 0; i < r.int(2, 4); i++) {
    p.t(`12/${r2(r.int(1, 13))}`, tx, ty, 13);
    p.t(p.en ? fakeNameEn(r) : fakeName(r), tx + 70, ty, 14, 'pii_value');
    p.t(p.T(r.pick(['致電討論報價', '寄送合約草稿', '安排現場拜訪', '更新聯絡資料']), r.pick(['called about quote', 'sent draft contract', 'scheduled site visit'])), tx + 200, ty, 14);
    ty += 34;
  }
  p.t(p.T('編輯', 'Edit'), x, p.bottom - 60, 15);
  p.t(p.T('新增商機', 'New deal'), x + 100, p.bottom - 60, 15);
}

/** 12. HR 新進人員到職資料（個資填寫頁） */
function hrOnboarding(p: Page): void {
  const { r } = p;
  const e = p.en;
  p.chrome(p.T('到職資料填寫', 'Onboarding'), `https://hr.example.com/onboarding/${r.digits(5)}`);
  p.t(p.T('人資系統 · 新進人員報到', 'People Portal · New hire onboarding'), 60, p.top + 16, 20);
  p.t(p.T(`到職日 2027/01/${r2(r.int(2, 15))}　部門：${r.pick(['產品設計部', '資訊部', '財務部'])}`, `Start date 2027/01/${r2(r.int(2, 15))}  Dept: ${r.pick(['Design', 'IT', 'Finance'])}`), 60, p.top + 50, 14);
  p.isPiiForm = true;
  const cols = [120, 720, 1320];
  const fieldsA: [string, string, string, TruthKind][] = [
    [e ? 'Legal name' : '中文姓名', e ? fakeNameEn(r) : fakeName(r), e ? 'As on ID' : '同身分證', 'pii_value'],
    [e ? 'Preferred name' : '英文姓名', fakeNameEn(r), e ? 'Optional' : '同護照', 'pii_value'],
    [e ? 'National ID' : '身分證字號', fakeTwId(r), 'A123456789', 'id_number'],
    [e ? 'Date of birth' : '出生日期', fakeBirthday(r), 'YYYY/MM/DD', 'pii_value'],
    [e ? 'Gender' : '性別', e ? r.pick(['Female', 'Male']) : r.pick(['女', '男']), e ? 'Select' : '請選擇', 'pii_value'],
    [e ? 'Education' : '最高學歷', e ? r.pick(["Master's", "Bachelor's"]) : r.pick(['碩士', '學士', '專科']), e ? 'Select' : '請選擇', 'input_value'],
  ];
  const fieldsB: [string, string, string, TruthKind][] = [
    [e ? 'Mobile' : '手機', fakeMobile(r), e ? 'Mobile' : '09xx-xxx-xxx', 'phone'],
    [e ? 'Home phone' : '住家電話', fakeLandline(r), e ? 'Optional' : '選填', 'phone'],
    [e ? 'Personal email' : '個人 Email', fakeEmail(r), 'name@example.com', 'email'],
    [e ? 'Home address' : '戶籍地址', fakeAddress(r), e ? 'Address' : '請輸入地址', 'pii_value'],
    [e ? 'Mailing address' : '通訊地址', fakeAddress(r), e ? 'Same as home' : '同戶籍地址', 'pii_value'],
    [e ? 'Marital status' : '婚姻狀況', e ? r.pick(['Single', 'Married']) : r.pick(['未婚', '已婚']), e ? 'Select' : '請選擇', 'input_value'],
  ];
  const fieldsC: [string, string, string, TruthKind][] = [
    [e ? 'Emergency contact' : '緊急聯絡人', e ? fakeNameEn(r) : fakeName(r), e ? 'Name' : '姓名', 'pii_value'],
    [e ? 'Relationship' : '關係', e ? r.pick(['Spouse', 'Parent', 'Sibling']) : r.pick(['配偶', '母親', '父親', '兄弟']), e ? 'Select' : '請選擇', 'input_value'],
    [e ? 'Emergency phone' : '緊急聯絡電話', fakeMobile(r), e ? 'Phone' : '請輸入電話', 'phone'],
    [e ? 'Payroll bank code' : '薪轉銀行代碼', r.digits(3), '000', 'input_value'],
    [e ? 'Payroll account' : '薪轉帳號', fakeBankAccount(r), e ? 'Account number' : '請輸入帳號', 'account'],
    [e ? 'Set password' : '設定登入密碼', '●'.repeat(r.int(8, 12)), e ? '8+ characters' : '至少 8 碼', 'password'],
  ];
  [fieldsA, fieldsB, fieldsC].forEach((fs, ci) => {
    let y = p.top + 110;
    p.t([e ? 'Personal' : '個人資料', e ? 'Contact' : '聯絡資料', e ? 'Emergency & payroll' : '緊急聯絡與薪轉'][ci] as string, cols[ci] as number, y, 18);
    y += 44;
    for (const [l, v, ph, k] of fs) y += p.input(l, r.chance(0.12) ? null : v, ph, cols[ci] as number, y, k, { mode: 'above' });
  });
  p.t(p.T('上傳身分證正反面', 'Upload ID (front/back)'), 120, p.bottom - 110, 15);
  p.t(p.T('儲存草稿', 'Save draft'), 120, p.bottom - 60, 16);
  p.t(p.T('送出', 'Submit'), 280, p.bottom - 60, 16);
}

/** 13. 航空訂位旅客資料（個資填寫頁） */
function airlinePassenger(p: Page): void {
  const { r } = p;
  p.en = r.chance(0.75);
  const air = p.T('雲雀航空', 'Skylark Air');
  p.chrome(p.T(`${air} 訂位`, `${air} Booking`), `https://book.skylark.example.com/passengers`);
  p.t(air, 60, p.top + 16, 22);
  p.t(p.T('1 選擇航班　2 旅客資料　3 選位　4 付款', '1 Flights  2 Passengers  3 Seats  4 Payment'), 600, p.top + 22, 15);
  p.isPiiForm = true;
  const x = 200;
  let y = p.top + 90;
  const nPax = r.int(1, 2);
  for (let k = 0; k < nPax; k++) {
    p.t(p.T(`旅客 ${k + 1}（成人）`, `Passenger ${k + 1} (Adult)`), x, y, 20);
    y += 44;
    const first = fakeNameEn(r).split(' ');
    const rowA: [string, string, string, TruthKind][] = [
      [p.T('稱謂', 'Title'), r.pick(['Mr', 'Ms', 'Mrs']), p.T('請選擇', 'Select'), 'pii_value'],
      [p.T('名（英文）', 'Given name'), (first[0] as string).toUpperCase(), p.T('同護照', 'As in passport'), 'pii_value'],
      [p.T('姓（英文）', 'Surname'), (first[1] as string).toUpperCase(), p.T('同護照', 'As in passport'), 'pii_value'],
      [p.T('出生日期', 'Date of birth'), fakeBirthday(r), 'DD/MM/YYYY', 'pii_value'],
    ];
    const rowB: [string, string, string, TruthKind][] = [
      [p.T('國籍', 'Nationality'), p.T('中華民國（臺灣）', 'Taiwan'), p.T('請選擇', 'Select'), 'input_value'],
      [p.T('護照號碼', 'Passport No.'), passport(r), p.T('護照號碼', 'Passport number'), 'pii_value'],
      [p.T('護照效期', 'Passport expiry'), `20${r.int(28, 35)}/${r2(r.int(1, 12))}/${r2(r.int(1, 28))}`, 'YYYY/MM/DD', 'input_value'],
      [p.T('會員卡號', 'Frequent flyer No.'), `SK${r.digits(9)}`, p.T('選填', 'Optional'), 'account'],
    ];
    for (const row of [rowA, rowB]) {
      row.forEach(([l, v, ph, kd], i) => p.input(l, r.chance(0.12) ? null : v, ph, x + i * 300, y, kd, { mode: 'above' }));
      y += 82;
    }
    y += 10;
  }
  p.t(p.T('聯絡資訊', 'Contact details'), x, y, 20);
  y += 44;
  p.input('Email', r.chance(0.1) ? null : fakeEmail(r), 'name@example.com', x, y, 'email', { mode: 'above' });
  p.input(p.T('手機號碼', 'Mobile'), r.chance(0.1) ? null : fakeMobile(r), '+886', x + 400, y, 'phone', { mode: 'above' });
  p.input(p.T('座位偏好', 'Seat preference'), r.pick(['Aisle', 'Window', null]), p.T('無偏好', 'No preference'), x + 800, y, 'input_value', { mode: 'above' });
  // 右側摘要
  let ry = p.top + 90;
  const rx = 1480;
  p.t(p.T('行程摘要', 'Trip summary'), rx, ry, 20);
  ry += 40;
  const fl = `SK ${r.int(100, 899)}`;
  p.t(`TPE → ${r.pick(['NRT', 'KIX', 'ICN', 'BKK', 'SIN'])}  ${fl}`, rx, ry, 16);
  p.t(`2027/0${r.int(1, 3)}/${r2(r.int(1, 28))} ${r2(r.int(6, 20))}:${r.pick(['05', '30', '50'])}`, rx, ry + 28, 14);
  ry += 80;
  const fare = p.amt(4000, 22000, 10);
  const tax = p.amt(900, 2400, 10);
  ry += p.field(p.T('票價', 'Fare'), p.m(fare * nPax), rx, ry, 'other_amount', { mode: 'left', f: 15, labelW: 160 });
  ry += p.field(p.T('稅金及附加費', 'Taxes & fees'), p.m(tax * nPax), rx, ry, 'other_amount', { mode: 'left', f: 15, labelW: 160 });
  ry += p.field(p.T('總計', 'Total'), p.m((fare + tax) * nPax), rx, ry, 'other_amount', { mode: 'left', f: 15, vf: 20, labelW: 160 });
  p.t(p.T('繼續', 'Continue'), rx, ry + 30, 16);
}

/** 14. 信用卡線上申辦（個資填寫頁） */
function cardApplication(p: Page): void {
  const { r } = p;
  p.en = false;
  const bank = r.pick(BANKS);
  p.chrome(`${bank} 信用卡申辦`, `https://card.${slug(r)}.example.com/apply`);
  p.t(bank, 60, p.top + 16, 22);
  p.isPiiForm = true;
  const cardName = r.pick(['晨星御璽卡', '海潮回饋卡', '雲端數位卡', '旅程無限卡']);
  p.t(`申辦：${cardName}`, 260, p.top + 80, 24);
  p.t(`首年免年費，次年 ${p.m(r.pick([1200, 1800, 2400, 3600]))}`, 260, p.top + 120, 14, 'other_amount');
  p.t(`國內一般消費 ${r.pick(['1', '1.5', '2'])}% 回饋`, 700, p.top + 120, 14);
  let y = p.top + 176;
  const rows: [string, string, string, TruthKind][] = [
    ['中文姓名', fakeName(r), '請輸入姓名', 'pii_value'],
    ['身分證字號', fakeTwId(r), '請輸入身分證號', 'id_number'],
    ['出生日期', fakeBirthday(r), '民國年/月/日', 'pii_value'],
    ['行動電話', fakeMobile(r), '請輸入手機', 'phone'],
    ['電子郵件', fakeEmail(r), '電子帳單寄送用', 'email'],
    ['居住地址', fakeAddress(r), '請輸入地址', 'pii_value'],
  ];
  const rows2: [string, string, string, TruthKind][] = [
    ['公司名稱', r.pick(COMPANIES), '請輸入公司名稱', 'input_value'],
    ['職稱', r.pick(['工程師', '經理', '專員', '負責人']), '請輸入職稱', 'input_value'],
    ['年收入', `${r.int(40, 300)} 萬元`, '請輸入年收入', 'input_value'],
    ['現職年資', `${r.int(1, 25)} 年`, '請選擇', 'input_value'],
    ['公司電話', fakeLandline(r), '請輸入電話', 'phone'],
    ['自動扣繳帳號', fakeBankAccount(r), '選填', 'account'],
  ];
  const y0 = y;
  for (const [l, v, ph, k] of rows) y += p.input(l, r.chance(0.12) ? null : v, ph, 260, y, k, { labelW: 140 });
  y = y0;
  for (const [l, v, ph, k] of rows2) y += p.input(l, r.chance(0.12) ? null : v, ph, 960, y, k, { labelW: 140 });
  p.t('帳單寄送方式', 1500, y0 + 6, 15, 'label');
  p.t('● 電子帳單　○ 紙本帳單', 1500, y0 + 36, 14);
  p.t('□ 同意共同行銷', 1500, y0 + 80, 14);
  p.t('下一步：上傳財力證明', 260, p.bottom - 70, 16);
  p.t(`申辦諮詢 0800-0${r.digits(2)}-${r.digits(3)}`, 1500, p.bottom - 70, 13);
}

/** 15. 二手市集商品頁 */
function marketplaceListing(p: Page): void {
  const { r } = p;
  p.en = false;
  const app = r.pick(['好物轉轉', '舊愛二手', '巷弄市集']);
  p.chrome(`${app}`, `https://www.${r.pick(['zhuanzhuan', 'jiuai', 'xianglong'])}.example.net/item/${r.digits(9)}`);
  p.t(app, 60, p.top + 16, 22);
  p.t('搜尋商品', 400, p.top + 20, 15, 'placeholder');
  const wv = r.int(0, 2);
  const wal = p.amt(0, 8000);
  if (wv === 0) p.t(p.m(wal), 1700, p.top + 20, 14, 'balance_unlabeled');
  else if (wv === 1) p.t(`錢包 ${p.m(wal)}`, 1680, p.top + 20, 14, 'balance_labeled', { inline: true });
  p.t('賣東西', 1560, p.top + 20, 14);
  const x = 780;
  let y = p.top + 90;
  const item = r.pick(['九成新 手沖咖啡機', '兒童腳踏車 16 吋', '人體工學椅 自取優先', '露營折疊桌椅組', '二手機械鍵盤']);
  p.t(item, x, y, 26);
  y += 54;
  const price = p.amt(200, 12000, 10);
  p.t(p.m(price), x, y, 30, 'other_amount');
  if (r.chance(0.6)) p.t(`原價 ${p.m(Math.round(price * (1.5 + r.next())))}`, x + 260, y + 10, 15, 'other_amount');
  y += 60;
  y += p.field('商品狀況', r.pick(['九成新', '近全新', '有使用痕跡']), x, y, 'text', { mode: 'left' });
  y += p.field('交易方式', r.pick(['面交 / 店到店', '宅配', '限面交']), x, y, 'text', { mode: 'left' });
  y += p.field('所在地', `${r.pick(['臺北市', '新北市', '臺中市', '高雄市'])}${r.pick(['大安區', '板橋區', '西屯區', '前鎮區'])}`, x, y, 'text', { mode: 'left' });
  y += p.field('運費', p.m(r.pick([0, 60, 100, 150])), x, y, 'other_amount', { mode: 'left' });
  y += 10;
  p.t('商品描述', x, y, 18);
  y += 34;
  for (const line of ['使用約半年，功能正常，附原廠盒。', '可小議，誠可議價勿爛砍。', `${r.pick(['平日晚上', '週末'])}可面交，捷運站附近。`]) {
    p.t(line, x, y, 15);
    y += 28;
  }
  if (r.chance(0.4)) {
    p.t(`聯絡電話 ${fakeMobile(r)}`, x, y, 15, 'phone', { inline: true });
    y += 28;
  }
  p.t(`刊登於 12/${r.int(1, 13)}　瀏覽 ${r.int(20, 900)} 次`, x, y + 10, 13);
  // 賣家卡片
  let sy = p.top + 90;
  const sx = 1480;
  p.t('賣家', sx, sy, 14, 'label');
  sy += 28;
  p.t(fakeName(r), sx, sy, 18, 'pii_value');
  p.t(`★ ${(r.int(40, 50) / 10).toFixed(1)}（${r.int(3, 400)} 則評價）`, sx, sy + 32, 13);
  p.t(`回應率 ${r.int(70, 100)}%`, sx, sy + 56, 13);
  p.t('聊聊', sx, sy + 100, 16);
  p.t('立即購買', sx + 100, sy + 100, 16);
  // 相似商品
  let gy = p.top + 620;
  p.t('你可能也喜歡', 160, gy, 18);
  gy += 40;
  for (let i = 0; i < 5; i++) {
    const gx = 160 + i * 320;
    p.t(r.pick(['藍牙喇叭', '咖啡磨豆機', '電競滑鼠', '嬰兒推車', '登山背包', '檯燈']), gx, gy + 150, 15);
    p.t(p.m(p.amt(100, 5000, 10)), gx, gy + 176, 15, 'other_amount');
  }
}

/** 16. 點數／會員回饋中心 */
function rewardsCenter(p: Page): void {
  const { r } = p;
  const prog = p.T(r.pick(['晴點會員', '樺林 Points']), r.pick(['Skylark Rewards', 'Harborlight Points']));
  p.chrome(p.T(`${prog} 點數中心`, `${prog} Center`), `https://rewards.${slug(r)}.example.com/points`);
  p.t(prog, 60, p.top + 16, 22);
  p.topNav(p.en ? ['Earn', 'Redeem', 'History', 'Help'] : ['賺點', '兌換', '點數紀錄', '說明'], 1200, p.top + 20);
  const x = 200;
  let y = p.top + 90;
  const name = p.en ? fakeNameEn(r) : fakeName(r);
  p.t(name, x, y, 20, 'pii_value');
  p.t(p.T(r.pick(['金卡會員', '白金會員', '一般會員']), r.pick(['Gold', 'Platinum', 'Member'])), x + 200, y + 4, 14);
  y += 36;
  y += p.field(p.T('會員編號', 'Member No.'), r.chance(0.5) ? r.digits(10) : `M${r.digits(3)}****${r.digits(3)}`, x, y, 'account', { mode: 'left', f: 14 });
  y += 10;
  const pts = p.amt(100, 250000);
  if (r.chance(0.5)) {
    y += p.field(p.T('目前點數', 'Points balance'), withCommas(pts), x, y, 'balance_labeled', { mode: r.chance(0.5) ? 'above' : 'left', f: 15, vf: 34 });
  } else {
    // 卡片中的大字點數，無標籤，只有「點」單位
    p.t(`${withCommas(pts)} ${p.T('點', 'pts')}`, x, y, 34, 'balance_unlabeled');
    y += 60;
  }
  y += p.field(p.T('即將到期點數', 'Expiring points'), `${withCommas(p.amt(0, Math.min(pts, 5000)))}（2026/12/31）`, x, y, 'balance_labeled', { mode: 'left', f: 14 });
  y += p.field(p.T('點數價值約', 'Approx. value'), p.m(Math.round(pts / r.pick([1, 10, 20]))), x, y, 'balance_labeled', { mode: 'left', f: 14 });
  y += 20;
  p.t(p.T('點數紀錄', 'Points history'), x, y, 18);
  y += 36;
  for (let i = 0; i < r.int(3, 6); i++) {
    p.t(`12/${r2(r.int(1, 13))}`, x, y, 14);
    p.t(p.T(r.pick(['消費回饋', '生日禮', '兌換商品', '活動加碼']), r.pick(['Purchase', 'Birthday bonus', 'Redemption', 'Promo'])), x + 80, y, 14);
    const d = r.chance(0.7) ? p.amt(5, 800) : -p.amt(500, 9000);
    p.t((d > 0 ? '+' : '') + withCommas(d), x + 300, y, 14, 'other_amount');
    y += 32;
  }
  // 兌換目錄
  let gy = p.top + 90;
  const gx = 820;
  p.t(p.T('熱門兌換', 'Popular rewards'), gx, gy, 20);
  gy += 46;
  const goods = p.en ? ['Coffee voucher', 'Movie ticket', 'Airline miles 1,000', 'Shopping credit', 'Bluetooth earbuds'] : ['咖啡兌換券', '電影票', '航空哩程 1,000 哩', '購物金 100 元', '藍牙耳機', '保溫杯'];
  for (let i = 0; i < 6; i++) {
    const cx = gx + (i % 3) * 330;
    const cy = gy + Math.floor(i / 3) * 220;
    p.t(r.pick(goods), cx, cy + 120, 15);
    p.t(`${withCommas(p.amt(300, 60000, 100))} ${p.T('點', 'pts')}`, cx, cy + 148, 15, 'other_amount');
    if (r.chance(0.4)) p.t(`+ ${p.m(p.amt(19, 399))}`, cx + 150, cy + 148, 14, 'other_amount');
    p.t(p.T('兌換', 'Redeem'), cx, cy + 178, 14);
  }
}

/** 17. 期貨／選擇權下單 */
function futuresTrading(p: Page): void {
  const { r } = p;
  const broker = p.en ? r.pick(['Fernway Futures', 'Larkspur Futures']) : r.pick(['鴻遠期貨', '晴川期貨']);
  p.chrome(p.T(`${broker} 網路下單`, `${broker} Web Trader`), `https://trade.${slug(r)}.example.com/futures`);
  p.t(broker, 40, p.top + 16, 20);
  const acct = r.chance(0.5) ? `F${r.digits(3)}-${r.digits(7)}` : `F${r.digits(3)}-***${r.digits(4)}`;
  p.field(p.T('期貨帳號', 'Account'), acct, 1400, p.top + 18, 'account', { mode: r.chance(0.4) ? 'inline' : 'left', f: 14 });
  // 報價表
  const options = r.chance(0.4);
  let y = p.top + 80;
  const x = 40;
  if (!options) {
    const hdr = p.en ? ['Contract', 'Last', 'Chg', 'Bid', 'Ask', 'Volume'] : ['商品', '成交價', '漲跌', '買價', '賣價', '總量'];
    const cxs = [x, x + 220, x + 340, x + 440, x + 560, x + 680];
    hdr.forEach((h, i) => p.t(h, cxs[i] as number, y, 14, 'label'));
    y += 30;
    const contracts = p.en ? ['Index Fut 2612', 'Index Fut 2701', 'Mini Index 2612', 'Tech Fut 2612', 'Gold Fut 2702'] : ['大型指數期 2612', '大型指數期 2701', '小型指數期 2612', '電子期 2612', '黃金期 2702'];
    for (const c of contracts) {
      const last = p.amt(800, 24000);
      p.t(c, cxs[0] as number, y, 14);
      p.t(withCommas(last), cxs[1] as number, y, 14, 'other_amount');
      const ch = p.amt(-300, 300);
      p.t((ch > 0 ? '+' : '') + ch, cxs[2] as number, y, 14, 'other_amount');
      p.t(withCommas(last - 1), cxs[3] as number, y, 14, 'other_amount');
      p.t(withCommas(last + 1), cxs[4] as number, y, 14, 'other_amount');
      p.t(withCommas(p.amt(100, 200000)), cxs[5] as number, y, 14);
      y += 32;
    }
  } else {
    p.t(p.T('選擇權 T 字報價 2612 週選', 'Options chain 2612 weekly'), x, y, 16);
    y += 34;
    const hdr = p.en ? ['Call bid', 'Call ask', 'Strike', 'Put bid', 'Put ask'] : ['買權買價', '買權賣價', '履約價', '賣權買價', '賣權賣價'];
    hdr.forEach((h, i) => p.t(h, x + i * 150, y, 13, 'label'));
    y += 28;
    const atm = p.amt(220, 240) * 100;
    for (let k = -3; k <= 3; k++) {
      const s = atm + k * 100;
      const c = Math.max(1, 150 - k * 45 + r.int(-5, 5));
      const pu = Math.max(1, 150 + k * 45 + r.int(-5, 5));
      p.t(String(c), x, y, 14, 'other_amount');
      p.t(String(c + 1), x + 150, y, 14, 'other_amount');
      p.t(String(s), x + 300, y, 14, 'other_amount');
      p.t(String(pu), x + 450, y, 14, 'other_amount');
      p.t(String(pu + 1), x + 600, y, 14, 'other_amount');
      y += 30;
    }
  }
  // 下單盒
  let oy = p.top + 80;
  const ox = 880;
  p.t(p.T('下單', 'Order ticket'), ox, oy, 18);
  oy += 40;
  p.t(p.T('買進　賣出', 'Buy  Sell'), ox, oy, 15);
  oy += 36;
  oy += p.field(p.T('口數', 'Qty'), String(r.int(1, 10)), ox, oy, 'text', { mode: 'left', labelW: 100 });
  oy += p.field(p.T('委託價', 'Price'), withCommas(p.amt(800, 24000)), ox, oy, 'other_amount', { mode: 'left', labelW: 100 });
  oy += p.field(p.T('條件', 'TIF'), r.pick(['ROD', 'IOC', 'FOK']), ox, oy, 'text', { mode: 'left', labelW: 100 });
  oy += p.field(p.T('預估保證金', 'Est. margin'), p.m(p.amt(20000, 400000, 10)), ox, oy, 'other_amount', { mode: 'left', labelW: 120 });
  p.t(p.T('送出委託', 'Place order'), ox, oy + 10, 16);
  // 帳戶權益
  let ay = p.top + 80;
  const ax = 1400;
  p.t(p.T('帳戶權益', 'Account equity'), ax, ay, 18);
  ay += 40;
  const eq = p.amt(100000, 8000000);
  const rows: [string, string, TruthKind][] = [
    [p.T('權益數', 'Equity'), withCommas(eq), 'balance_labeled'],
    [p.T('帳戶餘額', 'Cash balance'), withCommas(eq - p.amt(-50000, 50000)), 'balance_labeled'],
    [p.T('可用保證金', 'Available margin'), withCommas(Math.round(eq * (0.3 + r.next() * 0.6))), 'balance_labeled'],
    [p.T('原始保證金', 'Initial margin'), withCommas(p.amt(20000, 900000)), 'other_amount'],
    [p.T('維持保證金', 'Maintenance margin'), withCommas(p.amt(15000, 700000)), 'other_amount'],
    [p.T('未平倉損益', 'Unrealized P&L'), withCommas(p.amt(-200000, 300000)), 'other_amount'],
    [p.T('風險指標', 'Risk ratio'), `${r.int(120, 900)}%`, 'text'],
  ];
  for (const [l, v, k] of rows) ay += p.field(l, v, ax, ay, k, { mode: k === 'text' ? 'left' : r.chance(0.15) ? 'inline' : 'left', f: 14, labelW: 170 });
  // 未平倉部位
  let py = Math.max(y, oy) + 70;
  p.t(p.T('未平倉部位', 'Open positions'), x, py, 18);
  py += 36;
  const hdr = p.en ? ['Contract', 'Side', 'Qty', 'Avg price', 'Last', 'P&L'] : ['商品', '買賣', '口數', '成交均價', '現價', '損益'];
  hdr.forEach((h, i) => p.t(h, x + i * 170, py, 13, 'label'));
  py += 28;
  for (let i = 0; i < r.int(1, 4); i++) {
    const avg = p.amt(800, 24000);
    p.t(p.T(r.pick(['大型指數期 2612', '小型指數期 2612', '電子期 2612']), r.pick(['Index Fut 2612', 'Mini Index 2612'])), x, py, 14);
    p.t(p.T(r.pick(['買', '賣']), r.pick(['Long', 'Short'])), x + 170, py, 14);
    p.t(String(r.int(1, 8)), x + 340, py, 14);
    p.t(withCommas(avg), x + 510, py, 14, 'other_amount');
    p.t(withCommas(avg + p.amt(-200, 200)), x + 680, py, 14, 'other_amount');
    const pl = p.amt(-80000, 120000);
    p.t((pl > 0 ? '+' : '') + withCommas(pl), x + 850, py, 14, 'other_amount');
    py += 30;
  }
}

/** 18. 銀行「帳戶詳情」頁 */
function accountDetails(p: Page): void {
  const { r } = p;
  const bank = p.en ? r.pick(BANKS_EN) : r.pick(BANKS);
  p.chrome(p.T(`${bank} 帳戶詳情`, `${bank} Account details`), `https://ebank.${slug(r)}.example.com/accounts/${r.digits(6)}`);
  p.t(bank, 40, p.top + 16, 22);
  p.sideNav(p.en ? ['Accounts', 'Transfers', 'Cards', 'Investments', 'Settings'] : ['我的帳戶', '轉帳', '信用卡', '投資理財', '設定']);
  const x = 300;
  let y = p.top + 80;
  p.t(p.T(r.pick(['我的薪轉戶', '日常帳戶', '數位存款帳戶']), r.pick(['Everyday account', 'Salary account', 'Digital savings'])), x, y, 22);
  y += 40;
  const acct = r.chance(0.5) ? fakeBankAccount(r) : fakeMaskedAccount(r);
  p.t(acct, x, y, 16, 'account');
  p.t(p.T('複製', 'Copy'), x + textWidth(acct, 16) + 24, y, 14);
  y += 50;
  const bal = p.amt(100, 3000000) + (r.chance(0.3) ? 0.5 : 0);
  const v = r.int(0, 2);
  const balStr = r.chance(0.5) ? p.m(Math.round(bal)) : `${p.en ? 'TWD' : 'NT$'} ${withCommas(bal, r.chance(0.5) ? 2 : 0)}`;
  if (v === 0) {
    p.t(balStr, x, y, 40, 'balance_unlabeled');
    y += 70;
  } else if (v === 1) {
    p.t(p.T('可用餘額', 'Available balance'), x, y, 14, 'label');
    p.t(balStr, x, y + 22, 40, 'balance_labeled');
    y += 92;
  } else {
    p.t(balStr, x, y, 40, 'balance_unlabeled');
    p.t(p.T('截至 2026/12/14 ' + p.clock(), 'As of 2026/12/14 ' + p.clock()), x, y + 54, 13);
    y += 90;
  }
  p.t(p.T('轉帳', 'Transfer'), x, y, 16);
  p.t(p.T('繳費', 'Pay bills'), x + 120, y, 16);
  p.t(p.T('存摺下載', 'Statements'), x + 240, y, 16);
  y += 60;
  const owner = p.en ? fakeNameEn(r) : fakeName(r);
  const rows: [string, string, TruthKind][] = [
    [p.T('戶名', 'Account holder'), owner, 'pii_value'],
    [p.T('開戶分行', 'Branch'), p.T(r.pick(['中山分行', '信義分行', '板橋分行']), r.pick(['Zhongshan', 'Xinyi', 'Banqiao'])) + ` (${r.digits(4)})`, 'text'],
    [p.T('開戶日', 'Opened'), `20${r.int(10, 24)}/${r2(r.int(1, 12))}/${r2(r.int(1, 28))}`, 'text'],
    [p.T('活存利率', 'Interest rate'), `${(r.int(50, 180) / 100).toFixed(2)}%`, 'text'],
    [p.T('本期利息', 'Interest this period'), p.m(p.amt(0, 3000)), 'other_amount'],
    ['SWIFT', r.pick(['HLBKTWTP', 'MSBKTWTP', 'CCBKTWTP']), 'text'],
  ];
  for (const [l, vv, k] of rows) y += p.field(l, vv, x, y, k, { labelW: 180, mode: k === 'text' ? 'left' : undefined });
  // 最近交易（無逐筆餘額欄）
  let ty = p.top + 80;
  const tx = 1100;
  p.t(p.T('最近交易', 'Recent activity'), tx, ty, 20);
  ty += 44;
  for (let i = 0; i < r.int(4, 8); i++) {
    p.t(`12/${r2(14 - i)}`, tx, ty, 14);
    const isIn = r.chance(0.3);
    const desc = isIn ? p.T(r.pick(['薪資轉入', '利息', '跨行轉入']), r.pick(['Payroll', 'Interest', 'Incoming transfer'])) : p.T(r.pick(['ATM 提款', '電費代繳', '網路轉帳', '信用卡費']), r.pick(['ATM withdrawal', 'Utility bill', 'Transfer out', 'Card payment']));
    p.t(desc, tx + 80, ty, 14);
    const a = p.amt(50, 80000);
    p.t((isIn ? '+' : '-') + p.m(a), tx + 420, ty, 14, 'other_amount');
    ty += 38;
  }
  p.t(p.T('查看全部', 'View all'), tx, ty + 10, 14);
}

/** 19. 視訊會議側欄（參與者列表） */
function videoCallSidebar(p: Page): void {
  const { r } = p;
  const app = p.T('會議通', 'MeetSpace');
  p.chrome(`${app}`, `https://meet.example.com/j/${r.digits(10)}`);
  const n = r.int(3, 8);
  const people = Array.from({ length: n }, () => (p.en || r.chance(0.3) ? fakeNameEn(r) : fakeName(r)));
  const meId = r.int(0, n - 1);
  const top = p.top + 10;
  p.t(r.pick(p.en ? ['Weekly sync', 'Usability test debrief', 'Design review'] : ['週會', '可用性測試回顧', '設計審查']), 40, top, 16);
  p.t(`${r2(r.int(0, 1))}:${r2(r.int(0, 59))}:${r2(r.int(0, 59))}`, 400, top, 14);
  // 影像格
  const tw = 460;
  const th = 280;
  for (let i = 0; i < Math.min(n, 6); i++) {
    const tx = 40 + (i % 3) * (tw + 16);
    const ty = top + 50 + Math.floor(i / 3) * (th + 16);
    p.t(people[i] + (i === meId ? p.T('（你）', ' (You)') : ''), tx + 12, ty + th - 32, 14, 'pii_value');
  }
  // 工具列
  const bar = p.bottom - 60;
  p.topNav(p.en ? ['Mute', 'Stop video', 'Share screen', 'Chat', 'Record', 'Leave'] : ['靜音', '關閉視訊', '分享畫面', '聊天', '錄製', '離開'], 360, bar, 14);
  // 側欄
  const sx = 1500;
  let sy = top;
  p.t(`${p.T('參與者', 'Participants')} (${n})`, sx, sy, 18);
  sy += 40;
  p.t(p.T('搜尋參與者', 'Search people'), sx, sy, 14, 'placeholder');
  sy += 40;
  people.forEach((nm, i) => {
    p.t(nm + (i === meId ? p.T('（你）', ' (You)') : ''), sx + 50, sy, 15, 'pii_value');
    if (i === 0) p.t(p.T('主持人', 'Host'), sx + 330, sy, 12);
    if (r.chance(0.5)) {
      p.t(fakeEmail(r), sx + 50, sy + 22, 12, 'email');
      sy += 54;
    } else sy += 40;
  });
  sy += 20;
  p.t(p.T('會議資訊', 'Meeting info'), sx, sy, 16);
  sy += 34;
  p.t(`${p.T('會議 ID', 'Meeting ID')} ${r.digits(3)} ${r.digits(4)} ${r.digits(4)}`, sx, sy, 13);
  sy += 26;
  const pw = r.pick(['a8Kd21', 'Xq72mP', '583902', 'tk9Rz4']);
  if (r.chance(0.5)) p.t(`${p.T('密碼', 'Passcode')}: ${pw}`, sx, sy, 13, 'password', { inline: true });
  else {
    p.t(p.T('密碼', 'Passcode'), sx, sy, 13, 'label');
    p.t(pw, sx + 80, sy, 13, 'password');
  }
  sy += 26;
  p.t(p.T(`撥入 0800-${r.digits(3)}-${r.digits(3)}`, `Dial-in 0800-${r.digits(3)}-${r.digits(3)}`), sx, sy, 13);
  p.t(p.T('邀請', 'Invite'), sx, p.bottom - 60, 14);
  p.t(p.T('全部靜音', 'Mute all'), sx + 100, p.bottom - 60, 14);
}

/** 20. 行事曆會議邀請 */
function calendarInvite(p: Page): void {
  const { r } = p;
  p.chrome(p.T('行事曆', 'Calendar'), `https://calendar.example.com/week/2026/12/14`);
  const x0 = 40;
  let y = p.top + 10;
  p.t(p.T('2026 年 12 月', 'December 2026'), x0, y, 20);
  p.t(p.T('今天', 'Today'), x0 + 260, y + 4, 14);
  p.t(p.T('週', 'Week'), x0 + 340, y + 4, 14);
  y += 50;
  // 小月曆
  for (let d = 1; d <= 31; d++) {
    const col = (d + 1) % 7;
    const row = Math.floor((d + 1) / 7);
    p.t(String(d), x0 + col * 30, y + row * 26, 12);
  }
  // 週格
  const gx = 300;
  const gy = p.top + 60;
  const days = p.en ? ['Mon 14', 'Tue 15', 'Wed 16', 'Thu 17', 'Fri 18'] : ['週一 14', '週二 15', '週三 16', '週四 17', '週五 18'];
  days.forEach((d, i) => p.t(d, gx + 60 + i * 190, gy, 14));
  for (let h = 9; h <= 18; h++) p.t(`${r2(h)}:00`, gx, gy + 40 + (h - 9) * 80, 12);
  const titles = p.en ? ['Standup', '1:1', 'Sprint review', 'Lunch', 'Focus time', 'Vendor call'] : ['站立會議', '一對一', '迭代檢視', '午餐', '專注時間', '廠商會議'];
  for (let i = 0; i < r.int(5, 10); i++) {
    const d = r.int(0, 4);
    const h = r.int(0, 8);
    p.t(r.pick(titles), gx + 64 + d * 190, gy + 44 + h * 80 + (i % 2) * 30, 12);
  }
  // 邀請詳情面板
  const px = 1300;
  let py = p.top + 60;
  const title = p.en ? r.pick(['Q1 planning review', 'Usability study kickoff', 'Contract walkthrough']) : r.pick(['Q1 規劃檢討', '可用性研究啟動會', '合約逐條確認']);
  p.t(title, px, py, 22);
  py += 40;
  p.t(p.T(`2026年12月${r.int(15, 18)}日 ${r2(r.int(9, 16))}:00–${r2(r.int(16, 18))}:00`, `Dec ${r.int(15, 18)}, 2026 ${r2(r.int(9, 16))}:00–${r2(r.int(16, 18))}:00`), px, py, 14);
  py += 28;
  p.t(p.T(`${r.int(3, 15)}F ${r.pick(['大會議室', '會議室 B', '線上'])}`, `${r.int(3, 15)}F ${r.pick(['Board room', 'Room B', 'Online'])}`), px, py, 14);
  py += 40;
  const org = fakeNameEn(r);
  p.t(p.T('主辦人', 'Organizer'), px, py, 13, 'label');
  py += 22;
  p.t(p.en ? org : fakeName(r), px, py, 15, 'pii_value');
  p.t(fakeEmail(r), px + 180, py, 13, 'email');
  py += 40;
  const nA = r.int(3, 7);
  p.t(`${p.T('與會者', 'Guests')} (${nA})`, px, py, 13, 'label');
  p.t(p.T(`${r.int(1, nA)} 人接受`, `${r.int(1, nA)} yes`), px + 140, py, 12);
  py += 26;
  for (let i = 0; i < nA; i++) {
    const nm = r.chance(0.5) ? fakeNameEn(r) : fakeName(r);
    const em = fakeEmail(r);
    if (r.chance(0.35)) {
      p.t(fit(`${nm} <${em}>`, 13, 480), px, py, 13, 'email');
    } else {
      p.t(nm, px, py, 14, 'pii_value');
      p.t(em, px + 160, py + 1, 12, 'email');
    }
    p.t(p.T(r.pick(['已接受', '未回覆', '暫定']), r.pick(['Yes', 'Awaiting', 'Maybe'])), px + 520, py, 12);
    py += 32;
  }
  py += 10;
  p.t(p.T(`電話撥入 0800-${r.digits(3)}-${r.digits(3)}，會議碼 ${r.digits(3)} ${r.digits(3)} ${r.digits(3)}#`, `Dial-in 0800-${r.digits(3)}-${r.digits(3)}, PIN ${r.digits(3)} ${r.digits(3)} ${r.digits(3)}#`), px, py, 13);
  py += 32;
  p.t(p.T('請先閱讀附件議程。', 'Please review the agenda beforehand.'), px, py, 13);
  py += 40;
  p.t(p.T('參加？ 是　否　也許', 'Going?  Yes  No  Maybe'), px, py, 14);
}

// ======================= 通知 toast =======================

const TOAST_APPS_ZH = ['訊聊', '郵件', '行事曆', '樺林銀行', '社群圈', '購物通'];
const TOAST_APPS_EN = ['Chatter', 'Mail', 'Calendar', 'Harborlight', 'Circle', 'ShopNow'];

function toastMsg(p: Page): { sender: string; body: string } {
  const { r } = p;
  const sender = r.chance(0.6) ? (p.en ? fakeNameEn(r) : fakeName(r)) : p.T(r.pick(['帳戶通知', '包裹通知', '群組：週末爬山']), r.pick(['Account alert', 'Delivery update', 'Group: Hiking']));
  const zh = [
    '晚上要不要一起吃飯？', '合約我改好了，再麻煩確認一下', `您已轉入 ${fmtAmount(r, p.amt(100, 90000))}，帳戶餘額 ${fmtAmount(r, p.amt(1000, 500000))}`,
    `驗證碼 ${r.digits(6)}，五分鐘內有效，請勿告知他人`, '你的包裹已送達超商，請於 7 天內取件', '明天的會議改到下午三點', `我的新號碼是 ${fakeMobile(r)}`, '看到請回電，有急事',
  ];
  const en = [
    'Are we still on for dinner?', 'I updated the contract, please take a look', `You received ${fmtAmount(r, p.amt(100, 90000), 'twd')}`,
    `Your code is ${r.digits(6)}. Do not share it.`, 'Your parcel has been delivered', 'Can you call me back?', `New email: ${fakeEmail(r)}`,
  ];
  return { sender, body: r.pick(p.en ? en : zh) };
}

/** 回傳 toast 外框；內容框直接加入 builder。 */
function drawToast(p: Page, x: number, y: number, w: number, shape: 'banner' | 'two', place: boolean): { rect: Rect; draw: () => void } {
  const { r } = p;
  const app = p.en ? r.pick(TOAST_APPS_EN) : r.pick(TOAST_APPS_ZH);
  const time = p.en ? r.pick(['now', '1m ago', p.clock()]) : r.pick(['現在', '1 分鐘前', p.clock()]);
  const msg = toastMsg(p);
  const mac = p.os === 'mac';
  const h = shape === 'banner' ? 48 : mac ? 80 : 104;
  const rect = { x, y, w, h };
  void place;
  const draw = () => {
    const b = p.b;
    if (shape === 'banner') {
      b.icons.push({ x: x + 12, y: y + 12, w: 24, h: 24 });
      const timeW = textWidth(time, 12);
      b.add(fit(`${msg.sender}: ${msg.body}`, 14, w - 46 - timeW - 24), x + 46, y + 15, 14, 'notification_text');
      b.add(time, x + w - 12 - timeW, y + 17, 12, 'notification_meta', { optional: true });
    } else if (mac) {
      b.icons.push({ x: x + 12, y: y + 18, w: 36, h: 36 });
      b.add(app, x + 58, y + 8, 12, 'notification_meta', { optional: true });
      b.add(time, x + w - 12 - textWidth(time, 12), y + 8, 12, 'notification_meta', { optional: true });
      b.add(fit(msg.sender, 14, w - 70), x + 58, y + 28, 14, 'notification_text');
      b.add(fit(msg.body, 13, w - 70), x + 58, y + 52, 13, 'notification_text');
    } else {
      b.icons.push({ x: x + 12, y: y + 12, w: 16, h: 16 });
      b.add(app, x + 36, y + 12, 12, 'notification_meta', { optional: true });
      if (r.chance(0.5)) b.add(time, x + w - 12 - textWidth(time, 12), y + 12, 12, 'notification_meta', { optional: true });
      b.add(fit(msg.sender, 15, w - 24), x + 12, y + 40, 15, 'notification_text');
      b.add(fit(msg.body, 14, w - 24), x + 12, y + 68, 14, 'notification_text');
    }
  };
  return { rect, draw };
}

function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function addToasts(p: Page): string {
  const { r } = p;
  const shape = r.pick(['banner', 'two', 'two', 'stack'] as const);
  const mac = p.os === 'mac';
  const w = mac ? 356 : 364;
  const x = W - w - (mac ? 14 : 12);
  const toasts: { rect: Rect; draw: () => void }[] = [];
  if (shape === 'stack') {
    if (mac) {
      const t1 = drawToast(p, x, 38, w, 'two', true);
      const t2 = drawToast(p, x, 38 + t1.rect.h + 8, w, 'two', true);
      toasts.push(t1, t2);
    } else {
      const bottom = 1032 - 12;
      const t2 = drawToast(p, x, bottom - 104, w, 'two', true);
      const t1 = drawToast(p, x, bottom - 104 - 8 - 104, w, 'two', true);
      toasts.push(t1, t2);
    }
  } else {
    const hh = shape === 'banner' ? 48 : mac ? 80 : 104;
    const y = mac ? 38 : 1032 - 12 - hh;
    toasts.push(drawToast(p, x, y, w, shape, true));
  }
  // 移除被遮住的頁面方框
  const occl = toasts.map((t) => ({ x: t.rect.x - 4, y: t.rect.y - 4, w: t.rect.w + 8, h: t.rect.h + 8 }));
  p.b.boxes = p.b.boxes.filter((bx) => {
    const hit = occl.some((o) => intersects(o, bx.rect));
    if (hit) delete p.b.truth[bx.id];
    return !hit;
  });
  for (const t of toasts) t.draw();
  return `${p.os}-${shape}`;
}

// ======================= 主產生器 =======================

type LayoutFn = (p: Page) => void;
export const LAYOUTS: [string, LayoutFn][] = [
  ['loan_application', loanApplication],
  ['broker_mobile_mirror', brokerMobileMirror],
  ['fund_purchase', fundPurchase],
  ['p2p_transfer_confirm', p2pConfirm],
  ['bank_transfer_form', transferForm],
  ['tax_filing', taxFiling],
  ['medical_registration', medicalRegistration],
  ['telecom_checkout', telecomCheckout],
  ['food_delivery_order', foodDelivery],
  ['budget_spreadsheet', budgetSheet],
  ['crm_record', crmRecord],
  ['hr_onboarding', hrOnboarding],
  ['airline_passenger', airlinePassenger],
  ['card_application', cardApplication],
  ['marketplace_listing', marketplaceListing],
  ['rewards_center', rewardsCenter],
  ['futures_trading', futuresTrading],
  ['account_details', accountDetails],
  ['video_call_sidebar', videoCallSidebar],
  ['calendar_invite', calendarInvite],
];

export function generateHoldoutB(seed: number, count: number): Scene[] {
  const scenes: Scene[] = [];
  const order = new Rng(seed);
  // 每輪隨機排列版型，確保各版型數量均衡
  let bag: number[] = [];
  for (let i = 0; i < count; i++) {
    if (bag.length === 0) {
      bag = LAYOUTS.map((_, k) => k);
      for (let k = bag.length - 1; k > 0; k--) {
        const j = order.int(0, k);
        [bag[k], bag[j]] = [bag[j] as number, bag[k] as number];
      }
    }
    const li = bag.pop() as number;
    const [layout, fn] = LAYOUTS[li] as [string, LayoutFn];
    const id = `hb-${String(i).padStart(4, '0')}`;
    const r = new Rng((Math.imul(seed, 2654435761) ^ Math.imul(i + 1, 40503)) >>> 0);
    const b = new SceneBuilder(r, id);
    const p = new Page(r, b);
    fn(p);
    if (r.chance(0.25)) addToasts(p);
    // 裁掉超出影格的方框（實際畫面上不可見）
    b.boxes = b.boxes.filter((bx) => {
      const ok = bx.rect.x >= 0 && bx.rect.y >= 0 && bx.rect.x + bx.rect.w <= W && bx.rect.y + bx.rect.h <= H;
      if (!ok) delete b.truth[bx.id];
      return ok;
    });
    ocrNoise(r, b.boxes, 0.08);
    scenes.push({
      id,
      layout,
      split: 'holdout',
      width: W,
      height: H,
      ctx: { frameWidth: W, frameHeight: H },
      boxes: b.boxes,
      truth: b.truth,
      icons: b.icons,
      isPiiForm: p.isPiiForm,
    });
  }
  return scenes;
}
