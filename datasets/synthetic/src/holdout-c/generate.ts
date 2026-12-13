/**
 * holdout-C：獨立標註者撰寫的合成測試集產生器。
 *
 * 依 datasets/synthetic/ANNOTATION-GUIDE.md（v2，含 ADR-006「可用額度＝餘額、信用額度＝一般金額」）標註。
 * 版型、文案與邊界判斷都由本產生器自行設計，未參考任何既有版型或遮罩程式。
 *
 * 只用假資料：姓名隨機組合、身分證與卡號只有格式／檢查碼正確、email 只用保留網域、
 * 地址為虛構門牌；App、銀行、商店名稱皆為虛構。
 * 可重現：只用 fake.ts 的 Rng，不用 Math.random、不用 Date。
 */
import type { Rect, Scene, TextBox, Truth, TruthKind } from '../schema.js';
import {
  Rng,
  SceneBuilder,
  SENSITIVE_KINDS,
  fakeAddress,
  fakeBankAccount,
  fakeBirthday,
  fakeBrokerAccount,
  fakeCard,
  fakeEmail,
  fakeLandline,
  fakeMaskedAccount,
  fakeMaskedCard,
  fakeMobile,
  fakeName,
  fakeNameEn,
  fakeTwId,
  fakeUserId,
  fmtAmount,
  maskMiddle,
  ocrNoise,
  textWidth,
  withCommas,
} from '../fake.js';

type Lang = 'zh' | 'en' | 'mix';
type Arr = 'left' | 'right' | 'above' | 'inline';
type Device = 'phone' | 'tablet' | 'desktop';
type Extra = Partial<Truth>;
type Cell = [string, TruthKind, Extra?];

const MIN_FONT = 12;
const MAX_FONT = 32;
const clampFont = (f: number): number => Math.max(MIN_FONT, Math.min(MAX_FONT, Math.round(f)));

// ---------------------------------------------------------------------------
// 虛構名稱
// ---------------------------------------------------------------------------
const BANKS = ['星河銀行', 'Harbor Bank', '合泰商銀', '藍海銀行', 'Pinewood Bank', '北辰銀行'];
const BROKERS = ['富林證券', 'Summit Securities', '遠揚證券'];
const EXCHANGES = ['ZenX 交易所', 'Kumo Exchange', '雲幣 CloudCoin'];
const INSURERS = ['安心人壽', 'Evergreen Life', '福泰人壽'];
const WALLETS = ['樂付 LePay', 'PocketPay', '街角錢包'];
const TELCOS = ['雲端電信', 'Nova Mobile', '台星電信'];
const UTILITIES: [string, string, string][] = [
  ['城市電力', '電號', '用電度數'],
  ['清流自來水', '水號', '用水度數'],
  ['欣和瓦斯', '用戶號碼', '用氣度數'],
];
const HOSPITALS = ['仁心綜合醫院', 'Lakeside Medical Center', '康寧紀念醫院'];
const AIRLINES = ['極光航空 Aurora Air', '雲海航空 Cloudsea Air'];
const HOTELS = ['晴山酒店', 'Harbor View Hotel', '日光行旅'];
const JOBSITES = ['JobHub 職涯一百', '好工作人力銀行'];
const SHOPS = ['好買網 GoodBuy', 'Lumi 購物', '樂淘商城'];
const MERCHANTS = ['小日子咖啡', '城市百貨', '好鄰居超市', '捷運儲值', 'StreamFlix', 'FoodGo 外送', '高鐵購票', '加油站 #12', 'Bookworm 書店'];
const STOCKS = ['星河電', '富林金', '遠揚航', '光華材', '合泰電', '藍海生技', '北辰半導體', '晴山食品'];
const COINS: [string, number][] = [['BTC', 3_000_000], ['ETH', 110_000], ['USDT', 32], ['SOL', 6_500], ['ADA', 28]];
const PRODUCTS = ['無線藍牙耳機', '保溫杯 500ml', '機能運動外套', 'USB-C 充電線 2入', '有機燕麥片', '桌上型檯燈', 'Running Shoes', 'Notebook A5'];
const CHAT_APP = '聊聊 Chat';

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------
function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 一般日期（交易、帳單、預約等），不是生日。 */
function fakeDate(r: Rng): string {
  const y = r.int(2025, 2027);
  const m = r.int(1, 12);
  const d = r.int(1, 28);
  return r.pick([`${y}/${pad2(m)}/${pad2(d)}`, `${y}-${pad2(m)}-${pad2(d)}`, `${y - 1911}/${pad2(m)}/${pad2(d)}`, `${pad2(m)}/${pad2(d)}`]);
}

function fakeTime(r: Rng): string {
  return `${pad2(r.int(0, 23))}:${pad2(r.int(0, 59))}`;
}

function hotline(r: Rng): string {
  const d = r.digits(6);
  return r.pick([`0800-${d.slice(0, 3)}-${d.slice(3)}`, `0800${d}`, `0800 ${d.slice(0, 3)} ${d.slice(3)}`]);
}

function orderNo(r: Rng): string {
  return r.pick([`${r.int(2025, 2026)}${pad2(r.int(1, 12))}${pad2(r.int(1, 28))}${r.digits(8)}`, `TW${r.digits(10)}`, `#${r.digits(9)}`, `${r.pick(['A', 'B', 'K'])}${r.digits(11)}`]);
}

function signed(n: number, dec = 0): string {
  return `${n >= 0 ? '+' : '-'}${withCommas(Math.abs(n), dec)}`;
}

function pct(r: Rng, lo: number, hi: number): string {
  const v = r.int(lo, hi) / 100;
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
}

function maskedName(r: Rng): string {
  const n = fakeName(r);
  return n.length === 2 ? `${n[0]}*` : `${n[0]}*${n.slice(2)}`;
}

function maskedMobile(r: Rng): string {
  const d = '09' + r.digits(8);
  return r.pick([`${d.slice(0, 4)}-***-${d.slice(7)}`, `${d.slice(0, 2)}**-***-${d.slice(7)}`, `${d.slice(0, 4)}***${d.slice(7)}`]);
}

function fakePassport(r: Rng): string {
  return '3' + r.digits(8);
}

function stripInline(e: Extra): Extra {
  const { inline: _i, ...rest } = e;
  return rest;
}

/** 依寬度折行（模擬 OCR 將長字串拆成多個方框）。 */
function wrap(text: string, font: number, maxW: number): string[] {
  if (textWidth(text, font) <= maxW) return [text];
  const lines: string[] = [];
  let cur = '';
  for (const ch of text) {
    const next = cur + ch;
    if (cur && textWidth(next, font) > maxW) {
      const sp = cur.lastIndexOf(' ');
      if (/[A-Za-z0-9]/.test(ch) && sp > 0 && sp > cur.length - 12) {
        lines.push(cur.slice(0, sp));
        cur = cur.slice(sp + 1) + ch;
      } else {
        lines.push(cur);
        cur = ch === ' ' ? '' : ch;
      }
    } else {
      cur = next;
    }
  }
  if (cur.trim()) lines.push(cur);
  return lines.map((l) => l.trim()).filter((l) => l.length > 0);
}

// ---------------------------------------------------------------------------
// 版面畫布
// ---------------------------------------------------------------------------
class Page {
  y = 0;
  x0: number;
  x1: number;
  base: number;
  rowGap: number;
  arrDefault: Arr;
  constructor(
    readonly r: Rng,
    readonly sb: SceneBuilder,
    readonly W: number,
    readonly H: number,
    readonly device: Device,
    readonly lang: Lang,
  ) {
    const pad = device === 'phone' ? r.int(14, 24) : device === 'tablet' ? r.int(32, 64) : r.int(40, 80);
    this.x0 = pad;
    this.x1 = W - pad;
    this.base = device === 'phone' ? r.int(13, 17) : device === 'tablet' ? r.int(15, 19) : r.int(13, 18);
    this.rowGap = r.int(6, 16);
    this.arrDefault = r.pick<Arr>(['left', 'right', 'right', 'above', 'inline']);
  }

  get cw(): number {
    return this.x1 - this.x0;
  }
  f(d = 0): number {
    return clampFont(this.base + d);
  }
  /** 依頁面語言選字；mix 頁面每次隨機中英。 */
  t(zh: string, en: string): string {
    if (this.lang === 'zh') return zh;
    if (this.lang === 'en') return en;
    return this.r.chance(0.5) ? zh : en;
  }
  sepFor(label: string): string {
    return /[一-鿿]$/.test(label) ? this.r.pick(['：', '：', ':', ' ']) : ': ';
  }
  name(): string {
    return this.lang === 'en' ? fakeNameEn(this.r) : this.r.chance(0.85) ? fakeName(this.r) : fakeNameEn(this.r);
  }
  amt(n: number, decimals?: number): string {
    return this.lang === 'en'
      ? fmtAmount(this.r, n, this.r.pick(['ntd_prefix', 'twd', 'dollar'] as const), decimals)
      : fmtAmount(this.r, n, undefined, decimals);
  }
  pickArr(): Arr {
    return this.r.chance(0.75) ? this.arrDefault : this.r.pick<Arr>(['left', 'right', 'above', 'inline']);
  }
  room(h: number): boolean {
    return this.y + h <= this.H - 8;
  }
  gap(n = 12): void {
    this.y += n;
  }

  /** 放一段文字（必要時折行）；回傳方框與高度。 */
  put(text: string, x: number, y: number, font: number, kind: TruthKind, extra: Extra = {}, maxW = this.x1 - x): { boxes: TextBox[]; h: number } {
    const lines = wrap(text, font, Math.max(40, maxW));
    const lh = Math.round(font * 1.3);
    const boxes = lines.map((ln, i) => this.sb.add(ln, x, y + i * lh, font, kind, i === 0 ? extra : stripInline(extra)));
    return { boxes, h: lines.length * lh };
  }

  line(text: string, kind: TruthKind = 'text', d = 0, extra: Extra = {}, x = this.x0): TextBox[] {
    const font = this.f(d);
    if (!this.room(font * 1.3)) return [];
    const { boxes, h } = this.put(text, x, this.y, font, kind, extra);
    this.y += h + this.rowGap;
    return boxes;
  }

  heading(text: string, d = this.r.int(5, 10)): void {
    this.line(text, 'text', d);
    this.gap(this.r.int(2, 10));
  }

  /** 標籤＋值。arr：left（值緊接標籤）、right（值靠右對齊）、above（標籤在上）、inline（同一方框）。 */
  field(label: string, value: string, kind: TruthKind, o: { arr?: Arr; extra?: Extra; vd?: number } = {}): void {
    let arr = o.arr ?? this.pickArr();
    const extra = o.extra ?? {};
    const lf = this.f();
    const vf = this.f(o.vd ?? 0);
    const lw = textWidth(label, lf);
    const vw = textWidth(value, vf);
    if ((arr === 'left' || arr === 'right') && lw + 16 + vw > this.cw) arr = 'above';
    if (arr === 'inline') {
      if (!this.room(lf * 1.3)) return;
      const sens = SENSITIVE_KINDS.has(kind);
      const { h } = this.put(label + this.sepFor(label) + value, this.x0, this.y, lf, kind, sens ? { inline: true, ...extra } : extra);
      this.y += h + this.rowGap;
      return;
    }
    if (arr === 'above') {
      const sf = clampFont(lf - this.r.int(0, 3));
      if (!this.room(sf * 1.2 + 4 + vf * 1.3)) return;
      this.sb.add(label, this.x0, this.y, sf, 'label');
      this.y += Math.round(sf * 1.2) + 4;
      const { h } = this.put(value, this.x0, this.y, vf, kind, extra);
      this.y += h + this.rowGap;
      return;
    }
    const rowH = Math.max(lf, vf) * 1.3;
    if (!this.room(rowH)) return;
    this.sb.add(label, this.x0, this.y + (vf > lf ? (vf - lf) / 2 : 0), lf, 'label');
    const vx = arr === 'right' ? this.x1 - vw : this.x0 + lw + this.r.int(10, 24);
    this.sb.add(value, vx, this.y + (lf > vf ? (lf - vf) / 2 : 0), vf, kind, extra);
    this.y += Math.round(rowH) + this.rowGap;
  }

  /** 表格：表頭為 label，每列各欄自訂 kind。 */
  table(headers: string[], rows: Cell[][], weights?: number[]): void {
    const n = headers.length;
    const ws = weights ?? headers.map(() => 1);
    const tot = ws.reduce((a, b) => a + b, 0);
    const xs: number[] = [];
    let acc = this.x0;
    for (const w of ws) {
      xs.push(acc);
      acc += (this.cw * w) / tot;
    }
    const colW = (i: number): number => (this.cw * (ws[i] as number)) / tot - 6;
    const hf = clampFont(this.f(-1));
    if (!this.room(hf * 1.3)) return;
    headers.forEach((h, i) => {
      const f = this.fitFont(h, hf, colW(i));
      this.sb.add(h, xs[i] as number, this.y, f, 'label');
    });
    this.y += Math.round(hf * 1.3) + 6;
    const cf = this.f();
    for (const row of rows) {
      if (!this.room(cf * 1.3)) return;
      for (let i = 0; i < n && i < row.length; i++) {
        const [txt, kind, ex] = row[i] as Cell;
        if (!txt) continue;
        const f = this.fitFont(txt, cf, colW(i));
        this.sb.add(txt, xs[i] as number, this.y + (cf - f) / 2, f, kind, ex ?? {});
      }
      this.y += Math.round(cf * 1.3) + this.r.int(4, 12);
    }
  }

  fitFont(text: string, font: number, maxW: number): number {
    let f = font;
    while (f > MIN_FONT && textWidth(text, f) > maxW) f--;
    return f;
  }

  /** 一排按鈕／分頁等一般文字。 */
  row(items: Cell[], d = 0): void {
    const font = this.f(d);
    if (!this.room(font * 1.3)) return;
    const step = this.cw / items.length;
    items.forEach(([txt, kind, ex], i) => {
      const f = this.fitFont(txt, font, step - 6);
      this.sb.add(txt, this.x0 + i * step, this.y, f, kind, ex ?? {});
    });
    this.y += Math.round(font * 1.3) + this.rowGap;
  }

  icon(x: number, y: number, s: number): Rect {
    const rc = { x: Math.round(x), y: Math.round(y), w: s, h: s };
    this.sb.icons.push(rc);
    return rc;
  }

  /** PII 表單欄位：標籤在上（手機）或左（桌面），偶爾空白只顯示 placeholder。 */
  formField(label: string, value: string, kind: TruthKind, placeholder: string, opts: { emptyP?: number } = {}): void {
    const req = this.r.chance(0.35) ? '* ' : '';
    const lab = req + label;
    const empty = this.r.chance(opts.emptyP ?? 0.15);
    const v = empty ? placeholder : value;
    const k: TruthKind = empty ? 'placeholder' : kind;
    const arr: Arr = this.device === 'phone' ? (this.r.chance(0.85) ? 'above' : 'left') : this.r.pick<Arr>(['above', 'left', 'left']);
    this.field(lab, v, k, { arr });
  }
}

// ---------------------------------------------------------------------------
// 裝置外框、通知
// ---------------------------------------------------------------------------
function chrome(p: Page, appTitle: string): void {
  const { r, sb } = p;
  if (p.device === 'phone' || p.device === 'tablet') {
    sb.add(r.pick(['9:41', fakeTime(r), `上午${r.int(1, 12)}:${pad2(r.int(0, 59))}`]), p.x0, 6, 13, 'text');
    sb.add(r.pick(['5G', '4G', 'Wi-Fi']), p.W - 110, 6, 12, 'text');
    sb.add(`${r.int(8, 100)}%`, p.W - 60, 6, 12, 'text');
    p.y = 36;
  } else {
    // 瀏覽器分頁＋網站頂欄＋側欄
    sb.add(`${appTitle} - ${r.pick(['Online Service', '會員中心', 'Dashboard', '網頁版'])}`, 16, 8, 12, 'text');
    p.y = 40;
    if (r.chance(0.6)) {
      const menu = r.pick([
        ['首頁', '帳戶', '轉帳', '繳費', '設定'],
        ['Home', 'Accounts', 'Payments', 'Settings'],
        ['總覽', '我的訂單', '優惠', '客服'],
      ]);
      menu.forEach((m, i) => sb.add(m, 24, 110 + i * 40, 15, 'text'));
      p.x0 = Math.max(p.x0, 220);
    }
  }
}

function notification(p: Page): void {
  const { r, sb } = p;
  const bank = r.pick(BANKS);
  const d4 = r.digits(4);
  const tpl = r.int(0, 6);
  let app: string;
  let title: string;
  let body: string;
  switch (tpl) {
    case 0:
      app = bank;
      title = p.t('刷卡消費通知', 'Card transaction');
      body = p.t(`您的信用卡末四碼 ${d4} 於 ${r.pick(MERCHANTS)} 消費 NT$${withCommas(r.int(80, 24000))}`, `Card ending ${d4} charged NT$${withCommas(r.int(80, 24000))} at ${r.pick(MERCHANTS)}`);
      break;
    case 1:
      app = bank;
      title = p.t('入帳通知', 'Deposit received');
      body = p.t(`帳戶 ****${d4} 入帳 NT$${withCommas(r.int(500, 90000))}，餘額 NT$${withCommas(r.int(1000, 900000))}`, `Account ****${d4} received NT$${withCommas(r.int(500, 90000))}. Balance NT$${withCommas(r.int(1000, 900000))}`);
      break;
    case 2:
      app = p.t('訊息', 'Messages');
      title = r.chance(0.5) ? bank : fakeMobile(r);
      body = p.t(`【${bank}】您的驗證碼為 ${r.digits(6)}，5 分鐘內有效，切勿告知他人。`, `${bank}: your verification code is ${r.digits(6)}. Do not share it.`);
      break;
    case 3: {
      app = CHAT_APP;
      title = p.name();
      body = r.pick([`明天 ${fakeTime(r)} 在捷運站出口等`, `我手機是 ${fakeMobile(r)}`, `地址是 ${fakeAddress(r)}`, '收到了，謝謝！', `帳號 ${fakeBankAccount(r)} 再麻煩轉給我`]);
      break;
    }
    case 4:
      app = p.t('郵件', 'Mail');
      title = p.name();
      body = r.pick([`Re: 合約草稿 v${r.int(2, 5)}`, `您的帳單已寄出（${fakeDate(r)}）`, `面試時間確認 ${fakeDate(r)} ${fakeTime(r)}`, 'Q4 報告初稿，請協助確認']);
      break;
    case 5:
      app = r.pick(['快遞通', 'ParcelGo']);
      title = p.t('包裹已到店', 'Parcel arrived');
      body = `${p.name()} 您好，包裹已送達${r.pick(['民生', '光復', '中正', '自由'])}門市，取件驗證碼 ${r.digits(4)}`;
      break;
    default:
      app = r.pick(WALLETS);
      title = p.t('付款成功', 'Payment complete');
      body = p.t(`已支付 NT$${withCommas(r.int(30, 3000))}，帳戶餘額 NT$${withCommas(r.int(10, 40000))}`, `Paid NT$${withCommas(r.int(30, 3000))}. Wallet balance NT$${withCommas(r.int(10, 40000))}`);
  }
  const meta: Extra = { optional: true };
  const when = r.pick(['現在', 'now', `${r.int(1, 59)} 分鐘前`, fakeTime(r), '剛剛']);
  const desktop = p.device === 'desktop';
  const bw = desktop ? 360 : p.W - 16;
  const bx = desktop ? p.W - bw - 16 : 8;
  const by = desktop ? 44 : p.y;
  const is = r.int(28, 40);
  p.icon(bx + 12, by + 12, is);
  const tx = bx + 12 + is + 10;
  const mf = r.int(12, 13);
  sb.add(app, tx, by + 10, mf, 'notification_meta', meta);
  sb.add(when, bx + bw - 12 - textWidth(when, mf), by + 10, mf, 'notification_meta', meta);
  const tf = r.int(14, 16);
  const bf = r.int(13, 15);
  const maxW = bx + bw - 12 - tx;
  sb.add(title, tx, by + 30, tf, 'notification_text');
  // 內文：一或兩行，可能被截斷成「…」
  const lines = wrap(body, bf, maxW);
  const keep = Math.min(lines.length, r.chance(0.5) ? 1 : 2);
  let bottom = by + 30 + tf * 1.3;
  for (let i = 0; i < keep; i++) {
    const ln = (lines[i] as string) + (i === keep - 1 && keep < lines.length ? '…' : '');
    sb.add(ln, tx, bottom, bf, 'notification_text');
    bottom += bf * 1.3;
  }
  if (desktop) p.y = Math.max(p.y, Math.round(bottom + 16));
  else p.y = Math.round(bottom + 16);
}

// ---------------------------------------------------------------------------
// 版型
// ---------------------------------------------------------------------------
type LayoutFn = (p: Page) => boolean; // 回傳 isPiiForm

/** 銀行首頁：多張帳戶卡片，大字金額沒有標籤（balance_unlabeled）。 */
const bankHome: LayoutFn = (p) => {
  const { r } = p;
  p.heading(r.pick(BANKS));
  p.line(`${p.t(r.pick(['早安，', '午安，', '晚安，', '歡迎回來，']), r.pick(['Good morning, ', 'Welcome back, ']))}${p.name()}`, 'pii_value', 1, { inline: true });
  p.gap(8);
  const n = r.int(1, 3);
  for (let i = 0; i < n; i++) {
    p.line(p.t(r.pick(['活期儲蓄存款', '數位帳戶', '薪轉帳戶', '台幣活存']), r.pick(['Savings', 'Checking', 'Digital Account'])), 'text', -1);
    p.line(r.chance(0.5) ? fakeBankAccount(r) : fakeMaskedAccount(r), 'account', -2);
    p.line(p.amt(r.int(0, 3_500_000)), 'balance_unlabeled', r.int(10, 15));
    if (r.chance(0.4)) p.field(p.t('可用餘額', 'Available balance'), p.amt(r.int(0, 900_000)), 'balance_labeled', { vd: -1 });
    p.gap(r.int(8, 20));
  }
  if (r.chance(0.5)) {
    // 存錢目標：目前累積金額是否算「餘額」無法判斷 → optional
    p.line(p.t(r.pick(['旅遊基金', '買房頭期款', '緊急預備金']), 'Savings goal'), 'text');
    const goal = r.int(5, 50) * 10_000;
    p.line(`${withCommas(r.int(0, goal))} / ${withCommas(goal)}`, 'balance_unlabeled', 0, { optional: true });
  }
  p.row([[p.t('轉帳', 'Transfer'), 'text'], [p.t('繳費', 'Pay bills'), 'text'], [p.t('外匯', 'FX'), 'text'], [p.t('信用卡', 'Cards'), 'text']]);
  p.field(p.t('定存利率', 'TD rate'), `${(r.int(120, 190) / 100).toFixed(3)}%`, 'other_amount', { arr: 'inline' });
  p.field(p.t('客服專線', 'Hotline'), hotline(r), 'text', { arr: r.pick<Arr>(['inline', 'right']) });
  return false;
};

/** 外幣帳戶：表格欄位「餘額」→ balance_labeled；匯率 → other_amount。 */
const bankMultiCurrency: LayoutFn = (p) => {
  const { r } = p;
  p.heading(p.t('外幣綜合存款', 'Foreign Currency Account'));
  p.field(p.t('帳號', 'Account'), fakeBankAccount(r), 'account');
  p.field(p.t('約當台幣總額', 'Total (TWD equiv.)'), p.amt(r.int(10_000, 6_000_000)), 'balance_labeled', { vd: r.int(2, 8) });
  p.gap();
  const curr: [string, number][] = [['USD', 32.1], ['JPY', 0.21], ['EUR', 34.8], ['AUD', 20.9], ['CNY', 4.4], ['HKD', 4.1]];
  const rows: Cell[][] = [];
  const used = curr.slice(r.int(0, 2), r.int(3, 6));
  for (const [c, rate] of used) {
    const bal = r.int(0, 80_000) + (c === 'JPY' ? r.int(0, 2_000_000) : 0);
    rows.push([[c, 'text'], [withCommas(bal, c === 'JPY' ? 0 : 2), 'balance_labeled'], [withCommas(Math.round(bal * rate)), 'balance_labeled']]);
  }
  p.table([p.t('幣別', 'Currency'), p.t('餘額', 'Balance'), p.t('約當台幣', 'TWD equiv.')], rows, [1, 2, 2]);
  p.gap(16);
  p.line(p.t('即時匯率', 'Live FX rates'), 'text', 2);
  const fx: Cell[][] = used.slice(0, 3).map(([c, rate]) => [
    [c, 'text'],
    [(rate * (1 - r.int(1, 30) / 1000)).toFixed(c === 'JPY' ? 4 : 3), 'other_amount'],
    [(rate * (1 + r.int(1, 30) / 1000)).toFixed(c === 'JPY' ? 4 : 3), 'other_amount'],
  ]);
  p.table([p.t('幣別', 'Ccy'), p.t('即期買入', 'Buy'), p.t('即期賣出', 'Sell')], fx);
  p.line(`${p.t('更新時間', 'Updated')} ${fakeDate(r)} ${fakeTime(r)}`, 'text', -2);
  return false;
};

/** 房貸／信貸還款：貸款餘額視為帳戶目前餘額（balance_labeled）；原貸金額、應繳、利率為一般金額。 */
const bankLoan: LayoutFn = (p) => {
  const { r } = p;
  p.heading(p.t(r.pick(['我的貸款', '房屋貸款', '信用貸款']), 'My Loans'));
  p.field(p.t('貸款帳號', 'Loan account'), r.chance(0.6) ? fakeBankAccount(r) : fakeMaskedAccount(r), 'account');
  const orig = r.int(30, 1200) * 10_000;
  p.field(p.t('原貸金額', 'Original amount'), p.amt(orig), 'other_amount');
  p.field(p.t('貸款餘額', 'Outstanding balance'), p.amt(r.int(Math.round(orig * 0.1), orig)), 'balance_labeled', { vd: r.int(0, 6) });
  p.field(p.t('本期應繳金額', 'Amount due'), p.amt(r.int(3000, 60000)), 'other_amount');
  p.field(p.t('繳款日', 'Due date'), fakeDate(r), 'text');
  p.field(p.t('目前利率', 'Interest rate'), `${(r.int(180, 420) / 100).toFixed(2)}%`, 'other_amount');
  p.field(p.t('扣款帳號', 'Debit account'), fakeMaskedAccount(r), 'account');
  p.field(p.t('已繳期數', 'Installments paid'), `${r.int(1, 200)} / ${r.pick([84, 240, 360])}`, 'text');
  p.gap();
  const rows: Cell[][] = [];
  for (let i = 0; i < r.int(2, 4); i++) {
    const prin = r.int(5000, 40000);
    const int = r.int(500, 9000);
    rows.push([[fakeDate(r), 'text'], [withCommas(prin), 'other_amount'], [withCommas(int), 'other_amount'], [withCommas(prin + int), 'other_amount']]);
  }
  p.table([p.t('日期', 'Date'), p.t('本金', 'Principal'), p.t('利息', 'Interest'), p.t('合計', 'Total')], rows);
  p.field(p.t('客服專線', 'Hotline'), hotline(r), 'text', { arr: 'inline' });
  return false;
};

/** 信用卡帳單：ADR-006 —— 可用額度類 = 餘額；信用額度／預借現金額度 = 一般金額。 */
const creditCard: LayoutFn = (p) => {
  const { r } = p;
  p.heading(`${r.pick(BANKS)} ${p.t(r.pick(['鈦金卡', '御璽卡', '現金回饋卡']), r.pick(['Platinum', 'Cashback Card']))}`);
  p.line(r.chance(0.7) ? fakeMaskedCard(r) : fakeCard(r), 'card', r.int(1, 4));
  p.field(p.t('持卡人', 'Cardholder'), p.lang === 'en' ? fakeNameEn(r).toUpperCase() : p.name(), 'pii_value');
  const limit = r.int(3, 50) * 10_000;
  const avail = r.int(0, limit);
  const limitLabel = p.t(r.pick(['信用額度', '信用卡額度', '總額度']), r.pick(['Credit limit', 'Credit line']));
  const availLabel = p.t(r.pick(['可用額度', '剩餘額度', '可動用額度', '可用信用額度']), r.pick(['Available credit', 'Remaining credit']));
  if (r.chance(0.5)) {
    p.field(limitLabel, p.amt(limit), 'other_amount');
    p.field(availLabel, p.amt(avail), 'balance_labeled', { vd: r.int(0, 8) });
  } else {
    p.field(availLabel, p.amt(avail), 'balance_labeled', { vd: r.int(0, 8) });
    p.field(limitLabel, p.amt(limit), 'other_amount');
  }
  if (r.chance(0.4)) p.field(p.t('預借現金額度', 'Cash advance limit'), p.amt(Math.round(limit / 10)), 'other_amount');
  p.field(p.t('本期應繳總額', 'Statement balance due'), p.amt(r.int(0, 90_000)), 'other_amount');
  p.field(p.t('最低應繳金額', 'Minimum payment'), p.amt(r.int(0, 9000)), 'other_amount');
  p.field(p.t('繳款截止日', 'Payment due'), fakeDate(r), 'text');
  if (r.chance(0.5)) p.field(p.t('紅利點數', 'Reward points'), `${withCommas(r.int(0, 80_000))} ${p.t('點', 'pts')}`, 'balance_labeled');
  p.gap();
  const rows: Cell[][] = [];
  for (let i = 0; i < r.int(2, 5); i++) {
    rows.push([[fakeDate(r), 'text'], [r.pick(MERCHANTS), 'text'], [withCommas(r.int(30, 18000)), 'other_amount']]);
  }
  p.table([p.t('消費日', 'Date'), p.t('商店', 'Merchant'), p.t('金額', 'Amount')], rows, [2, 3, 2]);
  return false;
};

/** 轉帳確認頁：帳號、戶名、可用餘額、今日剩餘轉帳額度（餘額）；轉帳金額與手續費為一般金額。非個資表單。 */
const bankTransfer: LayoutFn = (p) => {
  const { r } = p;
  p.heading(p.t('轉帳確認', 'Confirm Transfer'));
  p.field(p.t('轉出帳號', 'From'), r.chance(0.5) ? fakeBankAccount(r) : fakeMaskedAccount(r), 'account');
  p.field(p.t('可用餘額', 'Available balance'), p.amt(r.int(0, 800_000)), 'balance_labeled');
  p.field(p.t('轉入銀行', 'To bank'), `(${r.digits(3)}) ${r.pick(BANKS)}`, 'text');
  p.field(p.t('轉入帳號', 'To account'), fakeBankAccount(r), 'account');
  p.field(p.t('戶名', 'Payee'), r.chance(0.6) ? maskedName(r) : p.name(), 'pii_value');
  p.field(p.t('轉帳金額', 'Amount'), p.amt(r.int(100, 200_000)), 'other_amount', { vd: r.int(0, 8) });
  p.field(p.t('手續費', 'Fee'), p.amt(r.pick([0, 10, 15, 30])), 'other_amount');
  p.field(p.t(r.pick(['今日剩餘轉帳額度', '非約定轉帳剩餘額度']), 'Remaining daily limit'), p.amt(r.int(0, 3_000_000)), 'balance_labeled');
  p.field(p.t('交易序號', 'Ref. no.'), orderNo(r), 'text');
  if (r.chance(0.5)) p.field(p.t('附言', 'Memo'), r.pick(['房租', '聚餐', 'Dec rent', '學費']), 'text');
  p.gap();
  p.row([[p.t('上一步', 'Back'), 'text'], [p.t('確認轉帳', 'Confirm'), 'text']]);
  return false;
};

/** 證券庫存：持有市值與交割帳戶餘額為餘額；損益、報酬率、現價為一般金額；股數 optional。 */
const brokerPortfolio: LayoutFn = (p) => {
  const { r } = p;
  p.heading(`${r.pick(BROKERS)} ${p.t('庫存損益', 'Portfolio')}`);
  p.field(p.t('證券帳號', 'Brokerage acct'), fakeBrokerAccount(r), 'account', { arr: r.pick<Arr>(['inline', 'left']) });
  const total = r.int(50_000, 20_000_000);
  if (r.chance(0.3)) {
    // 無標籤大字總市值
    p.line(p.amt(total), 'balance_unlabeled', r.int(10, 15));
  } else {
    p.field(p.t(r.pick(['庫存總市值', '總資產', '持有市值']), r.pick(['Market value', 'Total assets'])), p.amt(total), 'balance_labeled', { vd: r.int(2, 10) });
  }
  p.field(p.t('未實現損益', 'Unrealized P/L'), signed(r.int(-900_000, 1_500_000)), 'other_amount');
  p.field(p.t('報酬率', 'Return'), pct(r, -4000, 9000), 'other_amount');
  if (r.chance(0.5)) p.field(p.t('交割帳戶餘額', 'Settlement balance'), p.amt(r.int(0, 2_000_000)), 'balance_labeled');
  p.gap();
  const rows: Cell[][] = [];
  for (let i = 0; i < r.int(2, 5); i++) {
    const sh = r.int(1, 30) * 1000 + (r.chance(0.3) ? r.int(1, 999) : 0);
    const px = r.int(1500, 120_000) / 100;
    rows.push([
      [`${r.int(1101, 9958)} ${r.pick(STOCKS)}`, 'text'],
      [withCommas(sh), 'other_amount', { optional: true }],
      [px.toFixed(2), 'other_amount'],
      [withCommas(Math.round(sh * px)), 'balance_labeled'],
      [signed(r.int(-200_000, 300_000)), 'other_amount'],
    ]);
  }
  p.table([p.t('股票', 'Stock'), p.t('股數', 'Shares'), p.t('現價', 'Price'), p.t('市值', 'Value'), p.t('損益', 'P/L')], rows, [3, 2, 2, 2, 2]);
  return false;
};

/** 證券下單：大字股價、委託價、預估金額皆一般金額；可用交割金額為餘額。 */
const brokerOrder: LayoutFn = (p) => {
  const { r } = p;
  const px = r.int(1500, 120_000) / 100;
  p.line(`${r.int(1101, 9958)} ${r.pick(STOCKS)}`, 'text', 4);
  p.line(px.toFixed(2), 'other_amount', r.int(10, 15));
  p.line(`${signed(r.int(-500, 500) / 10, 2)} (${pct(r, -1000, 1000)})`, 'other_amount');
  p.gap();
  const rows: Cell[][] = [];
  for (let i = 0; i < 3; i++) {
    rows.push([
      [String(r.int(1, 900)), 'text'],
      [(px - (i + 1) * 0.5).toFixed(2), 'other_amount'],
      [(px + (i + 1) * 0.5).toFixed(2), 'other_amount'],
      [String(r.int(1, 900)), 'text'],
    ]);
  }
  p.table([p.t('委買量', 'Bid vol'), p.t('買價', 'Bid'), p.t('賣價', 'Ask'), p.t('委賣量', 'Ask vol')], rows);
  p.gap();
  p.field(p.t('證券帳號', 'Account'), fakeBrokerAccount(r), 'account');
  p.field(p.t('委託價', 'Limit price'), px.toFixed(2), 'other_amount');
  const lots = r.int(1, 20);
  p.field(p.t('數量（張）', 'Qty (lots)'), String(lots), 'text');
  p.field(p.t('預估金額', 'Est. amount'), p.amt(Math.round(px * lots * 1000)), 'other_amount');
  p.field(p.t('手續費', 'Commission'), p.amt(Math.max(20, Math.round(px * lots * 1.425))), 'other_amount');
  p.field(p.t(r.pick(['可用交割金額', '交割帳戶可用餘額']), 'Buying power'), p.amt(r.int(0, 3_000_000)), 'balance_labeled');
  p.row([[p.t('買進', 'Buy'), 'text'], [p.t('賣出', 'Sell'), 'text']], 2);
  if (r.chance(0.6)) p.field(p.t('委託書號', 'Order no.'), `${r.pick(['A', 'K', 'W'])}${r.digits(4)}`, 'text', { arr: 'inline' });
  return false;
};

/** 加密貨幣錢包：持有數量與估值為餘額；幣價、漲跌為一般金額；UID 與錢包地址為帳號。 */
const cryptoWallet: LayoutFn = (p) => {
  const { r } = p;
  p.heading(r.pick(EXCHANGES));
  p.field('UID', r.digits(r.int(8, 10)), 'account', { arr: 'inline' });
  const total = r.int(1000, 9_000_000);
  if (r.chance(0.35)) p.line(`≈ NT$ ${withCommas(total)}`, 'balance_unlabeled', r.int(8, 14));
  else p.field(p.t('總資產估值', 'Estimated balance'), `${withCommas(total / 32, 2)} USDT`, 'balance_labeled', { vd: r.int(4, 10) });
  p.field(p.t('今日損益', "Today's PnL"), `${signed(r.int(-50_000, 50_000) / 100, 2)} USDT`, 'other_amount');
  p.gap();
  const rows: Cell[][] = [];
  const coins = COINS.slice(0, r.int(2, 5));
  for (const [sym, price] of coins) {
    const qty = (r.int(1, 500_000) / 10_000) * (price < 100 ? 1000 : 1);
    rows.push([
      [sym, 'text'],
      [qty.toFixed(sym === 'USDT' ? 2 : 5), 'balance_labeled'],
      [withCommas(Math.round(price * (0.9 + r.next() * 0.2))), 'other_amount'],
      [pct(r, -1500, 1500), 'other_amount'],
    ]);
  }
  p.table([p.t('幣種', 'Coin'), p.t('持有', 'Holding'), p.t('價格 (TWD)', 'Price (TWD)'), '24h'], rows, [2, 3, 3, 2]);
  p.gap();
  p.field(p.t('入金地址 (ERC20)', 'Deposit address'), `0x${Array.from({ length: 40 }, () => r.pick('0123456789abcdef'.split(''))).join('')}`, 'account', { arr: 'above' });
  p.field(p.t('提領手續費', 'Withdrawal fee'), `${r.int(1, 30)} USDT`, 'other_amount');
  return false;
};

/** 保單：保單號碼 = 帳號；保額（給付上限）= 一般金額；保單帳戶價值 = 餘額。 */
const insurancePolicy: LayoutFn = (p) => {
  const { r } = p;
  p.heading(`${r.pick(INSURERS)} ${p.t('保單明細', 'Policy details')}`);
  p.line(p.t(r.pick(['終身醫療健康保險', '變額萬能壽險', '定期壽險', '意外傷害保險']), r.pick(['Whole Life', 'Variable Universal Life', 'Term Life'])), 'text', 2);
  p.field(p.t('保單號碼', 'Policy no.'), `${r.pick(['L', 'P', 'VU'])}${r.digits(r.int(8, 10))}`, 'account');
  p.field(p.t('要保人', 'Policyholder'), p.name(), 'pii_value');
  p.field(p.t('被保險人', 'Insured'), p.name(), 'pii_value');
  if (r.chance(0.6)) p.field(p.t('被保險人身分證', 'Insured ID'), r.chance(0.5) ? maskMiddle(fakeTwId(r), 3, 3) : fakeTwId(r), 'id_number');
  if (r.chance(0.6)) p.field(p.t('出生日期', 'Date of birth'), fakeBirthday(r), 'pii_value');
  p.field(p.t('保險金額', 'Sum insured'), p.amt(r.int(10, 500) * 10_000), 'other_amount');
  p.field(p.t('年繳保費', 'Annual premium'), p.amt(r.int(3000, 180_000)), 'other_amount');
  if (r.chance(0.6)) p.field(p.t('保單帳戶價值', 'Account value'), p.amt(r.int(0, 3_000_000)), 'balance_labeled', { vd: r.int(0, 6) });
  p.field(p.t('下次繳費日', 'Next premium due'), fakeDate(r), 'text');
  p.field(p.t('繳費方式', 'Payment method'), r.pick(['信用卡自動扣繳', '銀行轉帳', 'Annual / Card']), 'text');
  p.field(p.t('服務專線', 'Service line'), hotline(r), 'text');
  return false;
};

/** 電子錢包首頁：無標籤大字餘額、點數、購物金；交易金額為一般金額。 */
const ewalletHome: LayoutFn = (p) => {
  const { r } = p;
  p.heading(r.pick(WALLETS));
  // 一半有「錢包餘額」小標籤在上方（balance_labeled），一半只有大字金額（balance_unlabeled）
  const labeled = r.chance(0.5);
  if (labeled) p.line(p.t('錢包餘額', 'Balance'), 'label', -1);
  p.line(p.amt(r.int(0, 60_000)), labeled ? 'balance_labeled' : 'balance_unlabeled', r.int(10, 15));
  const pts = withCommas(r.int(0, 20_000));
  p.row([[`${p.t('點數', 'Points')} ${pts}`, 'balance_labeled', { inline: true }], [`${p.t('購物金', 'Credits')} $${withCommas(r.int(0, 800))}`, 'balance_labeled', { inline: true }]]);
  p.row([[p.t('付款', 'Pay'), 'text'], [p.t('儲值', 'Top up'), 'text'], [p.t('轉帳', 'Send'), 'text'], [p.t('掃碼', 'Scan'), 'text']]);
  p.field(p.t('會員編號', 'Member ID'), r.digits(10), 'account');
  if (r.chance(0.6)) p.field(p.t('手機條碼', 'E-invoice carrier'), `/${Array.from({ length: 7 }, () => r.pick('ABCDEFGHJKLMNPQRSTUVWXYZ0123456789+-.'.split(''))).join('')}`, 'account');
  p.line(p.t(`本月回饋 ${r.int(1, 5)}%`, `${r.int(1, 5)}% cashback this month`), 'other_amount', -1);
  p.gap();
  const rows: Cell[][] = [];
  for (let i = 0; i < r.int(2, 5); i++) {
    rows.push([[r.pick(MERCHANTS), 'text'], [fakeDate(r), 'text'], [`-${withCommas(r.int(20, 4000))}`, 'other_amount']]);
  }
  p.table([p.t('交易紀錄', 'Activity'), p.t('日期', 'Date'), p.t('金額', 'Amount')], rows, [3, 2, 2]);
  return false;
};

/** 電信帳單：用戶編號 = 帳號；門號 = 電話；應繳、月租 = 一般金額；0800 客服不是電話。 */
const telecomBill: LayoutFn = (p) => {
  const { r } = p;
  p.heading(`${r.pick(TELCOS)} ${p.t('電子帳單', 'e-Bill')}`);
  p.field(p.t('用戶編號', 'Customer no.'), r.digits(r.int(9, 11)), 'account');
  p.field(p.t('門號', 'Mobile no.'), r.chance(0.5) ? maskedMobile(r) : fakeMobile(r), 'phone');
  p.field(p.t('帳單期間', 'Billing period'), `${fakeDate(r)} ~ ${fakeDate(r)}`, 'text');
  const rows: Cell[][] = [
    [[p.t('月租費', 'Monthly plan'), 'text'], [withCommas(r.pick([399, 499, 599, 999, 1399])), 'other_amount']],
    [[p.t('通話費', 'Calls'), 'text'], [withCommas(r.int(0, 300)), 'other_amount']],
    [[p.t('加值服務', 'Add-ons'), 'text'], [withCommas(r.int(0, 200)), 'other_amount']],
    [[p.t('優惠折抵', 'Discount'), 'text'], [`-${withCommas(r.int(0, 300))}`, 'other_amount']],
  ];
  p.table([p.t('項目', 'Item'), p.t('金額', 'Amount')], rows, [3, 2]);
  p.field(p.t('本期應繳金額', 'Amount due'), p.amt(r.int(199, 3000)), 'other_amount', { vd: r.int(2, 8) });
  p.field(p.t('繳費期限', 'Due date'), fakeDate(r), 'text');
  p.field(p.t('數據用量', 'Data used'), `${r.int(1, 49)}.${r.int(0, 9)}GB / ${r.pick(['30GB', '50GB', p.t('無限', 'Unlimited')])}`, 'text');
  if (r.chance(0.6)) p.field(p.t('帳單地址', 'Billing address'), fakeAddress(r), 'pii_value');
  p.field(p.t('客服專線', 'Hotline'), hotline(r), 'text', { arr: r.pick<Arr>(['inline', 'right']) });
  return false;
};

/** 水電瓦斯帳單：電號／水號 = 帳號；戶名、地址 = 個資；度數 = 一般文字。 */
const utilityBill: LayoutFn = (p) => {
  const { r } = p;
  const [co, idLabel, usageLabel] = r.pick(UTILITIES);
  p.heading(`${co} ${p.t('繳費通知', 'Bill')}`);
  p.field(p.t(idLabel, 'Account no.'), `${r.digits(2)}-${r.digits(2)}-${r.digits(4)}-${r.digits(2)}-${r.digits(1)}`, 'account');
  p.field(p.t('戶名', 'Name'), r.chance(0.5) ? maskedName(r) : p.name(), 'pii_value', { arr: r.pick<Arr>(['inline', 'left']) });
  p.field(p.t('用戶地址', 'Service address'), fakeAddress(r), 'pii_value');
  p.field(p.t('計費期間', 'Period'), `${fakeDate(r)} - ${fakeDate(r)}`, 'text');
  p.field(p.t(usageLabel, 'Usage'), `${r.int(5, 900)} ${p.t('度', 'kWh')}`, 'text');
  p.field(p.t('應繳總金額', 'Total due'), p.amt(r.int(150, 8000)), 'other_amount', { vd: r.int(2, 10) });
  p.field(p.t('繳費期限', 'Due by'), fakeDate(r), 'text');
  if (r.chance(0.5)) p.field(p.t('代繳帳號', 'Auto-debit account'), fakeMaskedAccount(r), 'account');
  p.line(p.t('可至超商、ATM 或行動支付繳費', 'Pay at convenience stores or via mobile wallet'), 'text', -2);
  return false;
};

/** 醫院網路掛號表單（個資填寫頁）：所有輸入值都要遮。 */
const hospitalForm: LayoutFn = (p) => {
  const { r } = p;
  p.heading(`${r.pick(HOSPITALS)} ${p.t('網路掛號', 'Online Registration')}`);
  p.formField(p.t('身分證字號／居留證號', 'National ID / ARC no.'), fakeTwId(r), 'id_number', p.t('例：A123456789', 'e.g. A123456789'));
  p.formField(p.t('姓名', 'Full name'), p.name(), 'pii_value', p.t('請輸入姓名', 'Enter your name'));
  p.formField(p.t('出生日期', 'Date of birth'), fakeBirthday(r), 'pii_value', 'YYYY/MM/DD');
  p.formField(p.t('手機號碼', 'Mobile'), fakeMobile(r), 'phone', p.t('09xx-xxx-xxx', '09xx-xxx-xxx'));
  p.formField(p.t('初／複診', 'Visit type'), p.t(r.pick(['初診', '複診']), r.pick(['First visit', 'Follow-up'])), 'input_value', p.t('請選擇', 'Select'));
  p.formField(p.t('科別', 'Department'), p.t(r.pick(['家醫科', '皮膚科', '眼科', '耳鼻喉科', '骨科']), r.pick(['Family Med.', 'Dermatology', 'ENT'])), 'input_value', p.t('請選擇科別', 'Select department'));
  p.formField(p.t('看診日期', 'Visit date'), fakeDate(r), 'input_value', p.t('請選擇日期', 'Pick a date'));
  p.formField(p.t('時段', 'Session'), p.t(r.pick(['上午診', '下午診', '夜診']), r.pick(['Morning', 'Afternoon', 'Evening'])), 'input_value', p.t('請選擇', 'Select'));
  p.line(p.t('＊初診請攜帶健保卡及身分證件', '* Bring your NHI card on your first visit'), 'text', -2);
  p.row([[p.t('送出掛號', 'Submit'), 'text']]);
  return true;
};

/** 掛號成功頁（非表單）：病歷號 = 帳號（可識別個人）；看診號、診間 = 一般文字；掛號費 = 一般金額。 */
const hospitalDetail: LayoutFn = (p) => {
  const { r } = p;
  p.heading(p.t('掛號成功', 'Appointment confirmed'));
  p.line(r.pick(HOSPITALS), 'text', 2);
  p.field(p.t('病歷號碼', 'Medical record no.'), r.digits(r.int(7, 10)), 'account');
  p.field(p.t('姓名', 'Patient'), r.chance(0.4) ? maskedName(r) : p.name(), 'pii_value');
  p.field(p.t('看診日期', 'Date'), `${fakeDate(r)} ${p.t(r.pick(['上午', '下午']), r.pick(['AM', 'PM']))}`, 'text');
  p.field(p.t('科別／醫師', 'Dept / Doctor'), `${p.t(r.pick(['內科', '眼科', '小兒科']), r.pick(['Internal Med.', 'Pediatrics']))} ${fakeName(r).slice(0, 1)}醫師`, 'text');
  p.field(p.t('診間', 'Room'), `${r.int(1, 30)}${p.t(' 診', '')}`, 'text');
  p.field(p.t('看診號', 'Queue no.'), `${r.int(1, 80)} ${p.t('號', '')}`.trim(), 'text', { vd: r.int(4, 12) });
  p.field(p.t('掛號費', 'Registration fee'), p.amt(r.pick([100, 150, 200])), 'other_amount');
  p.field(p.t('部分負擔', 'Co-payment'), p.amt(r.pick([0, 50, 170, 250])), 'other_amount');
  p.field(p.t('預約查詢專線', 'Hotline'), hotline(r), 'text');
  return false;
};

/** 政府服務個人資料頁（展示，非表單）。 */
const govProfile: LayoutFn = (p) => {
  const { r } = p;
  p.heading(p.t(r.pick(['數位政府服務網', '我的 e 政府']), 'My e-Gov'));
  p.line(p.t('個人基本資料', 'Personal information'), 'text', 2);
  p.field(p.t('身分證統一編號', 'National ID'), r.chance(0.3) ? maskMiddle(fakeTwId(r), 3, 3) : fakeTwId(r), 'id_number');
  p.field(p.t('姓名', 'Name'), p.name(), 'pii_value');
  p.field(p.t('出生日期', 'Date of birth'), fakeBirthday(r), 'pii_value');
  p.field(p.t('戶籍地址', 'Registered address'), fakeAddress(r), 'pii_value');
  if (r.chance(0.5)) p.field(p.t('通訊地址', 'Mailing address'), fakeAddress(r), 'pii_value');
  p.field(p.t('手機', 'Mobile'), fakeMobile(r), 'phone');
  if (r.chance(0.4)) p.field(p.t('市話', 'Home phone'), fakeLandline(r), 'phone');
  p.field('Email', fakeEmail(r), 'email');
  if (r.chance(0.6)) p.field(p.t('健保卡號', 'NHI card no.'), r.digits(12), 'account');
  p.gap();
  p.row([[p.t('戶籍謄本', 'Household'), 'text'], [p.t('勞保查詢', 'Labor ins.'), 'text'], [p.t('稅務', 'Tax'), 'text']]);
  p.line(`${p.t('最後登入', 'Last login')} ${fakeDate(r)} ${fakeTime(r)}`, 'text', -2);
  return false;
};

/** 綜所稅申報表單（個資填寫頁）：薪資等輸入欄位依頁面規則一律 input_value；試算結果不是輸入欄位，為一般金額。 */
const taxForm: LayoutFn = (p) => {
  const { r } = p;
  p.heading(p.t('綜合所得稅結算申報', 'Income Tax e-Filing'));
  p.line(`${p.t('申報年度', 'Tax year')} ${r.pick(['114', '115', '2025'])}`, 'text', -1);
  p.formField(p.t('納稅義務人', 'Taxpayer'), p.name(), 'pii_value', p.t('請輸入姓名', 'Name'));
  p.formField(p.t('身分證統一編號', 'National ID'), fakeTwId(r), 'id_number', p.t('例：A123456789', 'A123456789'));
  if (r.chance(0.6)) {
    p.formField(p.t('配偶姓名', 'Spouse'), p.name(), 'pii_value', p.t('無配偶免填', 'Leave blank if none'));
    p.formField(p.t('配偶身分證字號', 'Spouse ID'), fakeTwId(r), 'id_number', p.t('例：B223456789', 'B223456789'));
  }
  p.formField(p.t('戶籍地址', 'Address'), fakeAddress(r), 'pii_value', p.t('請輸入地址', 'Address'));
  p.formField(p.t('薪資所得', 'Salary income'), withCommas(r.int(300_000, 3_000_000)), 'input_value', '0');
  p.formField(p.t('利息所得', 'Interest income'), withCommas(r.int(0, 80_000)), 'input_value', '0');
  p.formField(p.t('扶養人數', 'Dependents'), String(r.int(0, 4)), 'input_value', '0');
  p.formField(p.t('退稅帳戶', 'Refund account'), fakeBankAccount(r), 'account', p.t('請輸入帳號', 'Account no.'));
  p.gap();
  const tax = r.int(-30_000, 120_000);
  p.field(p.t(tax >= 0 ? '試算應納稅額' : '試算應退稅額', tax >= 0 ? 'Estimated tax due' : 'Estimated refund'), p.amt(Math.abs(tax)), 'other_amount', { vd: r.int(2, 8) });
  p.row([[p.t('暫存', 'Save'), 'text'], [p.t('下一步', 'Next'), 'text']]);
  return true;
};

/** 機票旅客資料（個資填寫頁）。 */
const flightForm: LayoutFn = (p) => {
  const { r } = p;
  p.heading(r.pick(AIRLINES));
  const route = r.pick(['TPE → NRT', 'TPE → KIX', 'KHH → HKG', 'TPE → LAX', 'RMQ → ICN', 'TPE → SIN']);
  p.line(`${route}  ${fakeDate(r)}  ${r.pick(['AU', 'CS'])} ${r.int(100, 899)}`, 'text', 1);
  p.field(p.t('票價總額（含稅）', 'Total fare (incl. tax)'), p.amt(r.int(4000, 60_000)), 'other_amount');
  p.line(p.t('旅客 1（成人）', 'Passenger 1 (Adult)'), 'text', 2);
  const en = fakeNameEn(r).toUpperCase().split(' ');
  p.formField(p.t('姓（英文）', 'Surname'), en[1] as string, 'pii_value', p.t('同護照', 'As in passport'));
  p.formField(p.t('名（英文）', 'Given name'), en[0] as string, 'pii_value', p.t('同護照', 'As in passport'));
  p.formField(p.t('性別', 'Gender'), p.t(r.pick(['男', '女']), r.pick(['Male', 'Female'])), 'input_value', p.t('請選擇', 'Select'));
  p.formField(p.t('出生日期', 'Date of birth'), fakeBirthday(r), 'pii_value', 'YYYY/MM/DD');
  p.formField(p.t('國籍', 'Nationality'), p.t('中華民國（臺灣）', 'Taiwan'), 'input_value', p.t('請選擇', 'Select'));
  p.formField(p.t('護照號碼', 'Passport no.'), fakePassport(r), 'id_number', p.t('請輸入護照號碼', 'Passport number'));
  p.formField(p.t('護照效期', 'Passport expiry'), `${r.int(2027, 2036)}/${pad2(r.int(1, 12))}/${pad2(r.int(1, 28))}`, 'input_value', 'YYYY/MM/DD');
  p.formField(p.t('手機號碼', 'Mobile'), fakeMobile(r), 'phone', '+886');
  p.formField('Email', fakeEmail(r), 'email', 'name@example.com');
  if (r.chance(0.5)) p.formField(p.t('會員卡號', 'Frequent flyer no.'), r.digits(10), 'account', p.t('選填', 'Optional'));
  p.row([[p.t('繼續', 'Continue'), 'text']]);
  return true;
};

/** 訂房旅客資料（個資填寫頁）：訂單摘要的價格、日期不是輸入欄位，為一般金額／文字。 */
const hotelForm: LayoutFn = (p) => {
  const { r } = p;
  p.heading(r.pick(HOTELS));
  const nights = r.int(1, 5);
  const [cy, cm, cd] = [r.int(2026, 2027), r.int(1, 12), r.int(1, 22)];
  p.line(`${p.t('入住', 'Check-in')} ${cy}/${pad2(cm)}/${pad2(cd)}  →  ${p.t('退房', 'Check-out')} ${cy}/${pad2(cm)}/${pad2(cd + nights)}`, 'text');
  const rate = r.int(2200, 12_000);
  p.field(p.t('房價', 'Room rate'), `${p.amt(rate)} x ${nights}`, 'other_amount');
  p.field(p.t('稅金及服務費', 'Taxes & fees'), p.amt(Math.round(rate * nights * 0.1)), 'other_amount');
  p.field(p.t('總計', 'Total'), p.amt(Math.round(rate * nights * 1.1)), 'other_amount', { vd: r.int(2, 6) });
  p.gap();
  p.line(p.t('住客資料', 'Guest details'), 'text', 2);
  p.formField(p.t('住客姓名', 'Guest name'), p.name(), 'pii_value', p.t('與證件相同', 'As on ID'));
  p.formField(p.t('手機', 'Phone'), fakeMobile(r), 'phone', p.t('請輸入手機', 'Phone number'));
  p.formField('Email', fakeEmail(r), 'email', p.t('接收訂房確認信', 'For confirmation'));
  p.formField(p.t('預計抵達時間', 'Arrival time'), `${pad2(r.int(12, 23))}:00`, 'input_value', p.t('請選擇', 'Select'));
  p.formField(p.t('特殊需求', 'Special requests'), r.pick(['高樓層、禁菸房', '需要嬰兒床', 'Late check-out please', '無']), 'input_value', p.t('選填', 'Optional'), { emptyP: 0.3 });
  if (r.chance(0.6)) {
    p.formField(p.t('信用卡號', 'Card number'), fakeCard(r), 'card', '0000 0000 0000 0000');
    p.formField(p.t('有效期限', 'Expiry'), `${pad2(r.int(1, 12))}/${r.int(27, 31)}`, 'input_value', 'MM/YY');
    p.formField(p.t('安全碼', 'CVV'), r.chance(0.5) ? '•••' : r.digits(3), 'password', 'CVV');
  }
  p.row([[p.t('確認訂房', 'Book now'), 'text']]);
  return true;
};

/** 求職履歷表單（個資填寫頁）：期望薪資是輸入欄位 → input_value。 */
const jobForm: LayoutFn = (p) => {
  const { r } = p;
  p.heading(`${r.pick(JOBSITES)} ${p.t('應徵資料', 'Application')}`);
  p.line(`${p.t('應徵職缺', 'Position')}：${r.pick(['前端工程師', '行政助理', 'Data Analyst', '門市人員', 'UI Designer'])}`, 'text');
  p.formField(p.t('姓名', 'Name'), p.name(), 'pii_value', p.t('請輸入姓名', 'Full name'));
  p.formField(p.t('出生年月日', 'Birthday'), fakeBirthday(r), 'pii_value', 'YYYY/MM/DD');
  p.formField(p.t('手機', 'Mobile'), fakeMobile(r), 'phone', '09xxxxxxxx');
  p.formField('Email', fakeEmail(r), 'email', 'you@example.com');
  p.formField(p.t('居住地址', 'Address'), fakeAddress(r), 'pii_value', p.t('縣市／區／路', 'City / Street'));
  p.formField(p.t('最高學歷', 'Education'), r.pick(['大學', '碩士', '高中職', 'Bachelor']), 'input_value', p.t('請選擇', 'Select'));
  p.formField(p.t('畢業學校', 'School'), r.pick(['星河科技大學', '北辰大學', '晴山高中']), 'input_value', p.t('請輸入學校', 'School'));
  p.formField(p.t('目前任職公司', 'Current employer'), r.pick(['藍海資訊股份有限公司', '自由業', '待業中', 'Pinewood Inc.']), 'input_value', p.t('選填', 'Optional'));
  p.formField(p.t('期望月薪', 'Expected salary'), p.amt(r.int(28, 120) * 1000), 'input_value', p.t('面議', 'Negotiable'));
  p.formField(p.t('可上班日', 'Available from'), fakeDate(r), 'input_value', p.t('請選擇', 'Select'));
  p.formField(p.t('自我介紹', 'About me'), r.pick(['三年前端開發經驗，熟悉 React 與 TypeScript。', '個性細心，擅長溝通協調。', 'Detail-oriented analyst with SQL skills.']), 'input_value', p.t('最多 500 字', 'Max 500 chars'), { emptyP: 0.25 });
  p.row([[p.t('送出履歷', 'Submit'), 'text']]);
  return true;
};

/** 薪資單：薪資各項、實發金額皆為一般金額；員工編號 = 帳號；入帳帳號 = 帳號。 */
const payroll: LayoutFn = (p) => {
  const { r } = p;
  p.heading(p.t(`${r.pick(['藍海資訊', '星河製造', '晴山食品'])} 薪資明細`, 'Payslip'));
  p.line(`${p.t('發薪月份', 'Pay period')} ${r.int(2025, 2026)}/${pad2(r.int(1, 12))}`, 'text');
  p.field(p.t('員工編號', 'Employee ID'), `${r.pick(['E', 'A', ''])}${r.digits(r.int(5, 7))}`, 'account');
  p.field(p.t('姓名', 'Name'), p.name(), 'pii_value');
  p.field(p.t('部門', 'Dept.'), r.pick(['研發部', '業務部', '財務部', 'Engineering']), 'text');
  const base = r.int(30, 120) * 1000;
  const meal = r.pick([0, 2400, 3000]);
  const ot = r.int(0, 15_000);
  const li = Math.round(base * 0.025);
  const hi = Math.round(base * 0.0211);
  const tax = Math.round(base * 0.05);
  const rows: Cell[][] = [
    [[p.t('本薪', 'Base salary'), 'text'], [withCommas(base), 'other_amount']],
    [[p.t('伙食津貼', 'Meal allowance'), 'text'], [withCommas(meal), 'other_amount']],
    [[p.t('加班費', 'Overtime'), 'text'], [withCommas(ot), 'other_amount']],
    [[p.t('勞保自付額', 'Labor insurance'), 'text'], [`-${withCommas(li)}`, 'other_amount']],
    [[p.t('健保自付額', 'Health insurance'), 'text'], [`-${withCommas(hi)}`, 'other_amount']],
    [[p.t('所得稅扣繳', 'Income tax'), 'text'], [`-${withCommas(tax)}`, 'other_amount']],
  ];
  p.table([p.t('項目', 'Item'), p.t('金額', 'Amount')], rows, [3, 2]);
  p.field(p.t('實發金額', 'Net pay'), p.amt(base + meal + ot - li - hi - tax), 'other_amount', { vd: r.int(4, 12) });
  p.field(p.t('入帳帳號', 'Paid to'), r.chance(0.5) ? fakeMaskedAccount(r) : fakeBankAccount(r), 'account');
  p.line(p.t('本薪資單僅供個人參考', 'For personal reference only'), 'text', -2);
  return false;
};

/** 購物車：價格、運費、折扣、總計 = 一般金額；可用購物金、點數餘額 = 餘額；優惠碼 = 一般文字。 */
const shopCart: LayoutFn = (p) => {
  const { r } = p;
  p.heading(`${r.pick(SHOPS)} ${p.t('購物車', 'Cart')}`);
  let sum = 0;
  for (let i = 0; i < r.int(1, 4); i++) {
    const price = r.int(49, 6000);
    const q = r.int(1, 3);
    sum += price * q;
    p.line(r.pick(PRODUCTS), 'text');
    if (r.chance(0.5)) p.line(`${p.t('規格', 'Option')}：${r.pick(['黑色', '白色 / M', '2入組', 'Navy / 42'])}`, 'text', -2);
    p.row([[p.amt(price), 'other_amount'], [`x ${q}`, 'text'], [withCommas(price * q), 'other_amount']]);
  }
  p.gap();
  const ship = r.pick([0, 60, 80, 120]);
  const disc = r.int(0, 300);
  p.field(p.t('商品小計', 'Subtotal'), p.amt(sum), 'other_amount', { arr: 'right' });
  p.field(p.t('運費', 'Shipping'), p.amt(ship), 'other_amount', { arr: 'right' });
  p.field(p.t('優惠碼', 'Coupon'), r.pick(['XMAS2026', 'NEW100', 'FREESHIP']), 'text');
  p.field(p.t('折扣', 'Discount'), `-${withCommas(disc)}`, 'other_amount', { arr: 'right' });
  p.field(p.t('可用購物金', 'Store credit available'), p.amt(r.int(0, 2000)), 'balance_labeled');
  if (r.chance(0.5)) p.field(p.t('點數餘額', 'Points balance'), `${withCommas(r.int(0, 30_000))} ${p.t('點', 'pts')}`, 'balance_labeled');
  p.field(p.t('應付總額', 'Total'), p.amt(sum + ship - disc), 'other_amount', { vd: r.int(4, 10) });
  p.row([[p.t('前往結帳', 'Checkout'), 'text']]);
  return false;
};

/** 訂單明細：訂單／物流編號 = 一般文字；收件人、地址、電話 = 個資；付款卡號末四碼 = 卡號。 */
const shopOrder: LayoutFn = (p) => {
  const { r } = p;
  p.heading(p.t('訂單明細', 'Order details'));
  p.field(p.t('訂單編號', 'Order no.'), orderNo(r), 'text');
  p.field(p.t('訂購日期', 'Order date'), `${fakeDate(r)} ${fakeTime(r)}`, 'text');
  p.field(p.t('訂單狀態', 'Status'), p.t(r.pick(['已出貨', '配送中', '已完成']), r.pick(['Shipped', 'Delivered'])), 'text');
  p.gap();
  p.line(p.t('收件資訊', 'Shipping to'), 'text', 2);
  p.field(p.t('收件人', 'Recipient'), p.name(), 'pii_value');
  p.field(p.t('手機', 'Phone'), r.chance(0.4) ? maskedMobile(r) : fakeMobile(r), 'phone');
  if (r.chance(0.6)) p.field(p.t('收件地址', 'Address'), fakeAddress(r), 'pii_value');
  else p.field(p.t('取貨門市', 'Pickup store'), `${r.pick(['民生', '光復', '自由', '成功'])}門市（店號 ${r.digits(6)}）`, 'text');
  p.field(p.t('物流單號', 'Tracking no.'), r.digits(12), 'text');
  p.gap();
  const rows: Cell[][] = [];
  let sum = 0;
  for (let i = 0; i < r.int(1, 3); i++) {
    const pr = r.int(99, 5000);
    sum += pr;
    rows.push([[r.pick(PRODUCTS), 'text'], ['1', 'text'], [withCommas(pr), 'other_amount']]);
  }
  p.table([p.t('商品', 'Item'), p.t('數量', 'Qty'), p.t('金額', 'Price')], rows, [4, 1, 2]);
  p.field(p.t('訂單總額', 'Order total'), p.amt(sum), 'other_amount');
  const d4 = r.digits(4);
  p.line(p.t(`信用卡 **** ${d4}`, `Visa •••• ${d4}`), 'card', 0, { inline: true });
  if (r.chance(0.5)) p.field(p.t('發票載具', 'E-invoice carrier'), `/${r.pick(['ABC', 'K9Q', 'X7M'])}${r.digits(1)}${r.pick(['.', '+', 'Z'])}${r.digits(2)}`, 'account');
  return false;
};

/** 群組聊天：發話者姓名 = 個資；訊息泡泡內含個資時，整個泡泡標成該 kind（inline）。 */
const groupChat: LayoutFn = (p) => {
  const { r } = p;
  p.heading(`${r.pick(['週末爬山團', '大學同學會', '公司午餐群', 'Family 家人'])} (${r.int(3, 40)})`, r.int(3, 6));
  const people = [p.name(), p.name(), p.name()];
  const msgs = r.int(5, 9);
  for (let i = 0; i < msgs; i++) {
    if (!p.room(60)) break;
    const mine = r.chance(0.3);
    const who = r.pick(people);
    const x = mine ? p.x0 + p.cw * 0.3 : p.x0 + 40;
    if (!mine) {
      p.icon(p.x0, p.y, 32); // 頭像（App 內圖示，保留）
      p.sb.add(who, x, p.y, clampFont(p.f(-3)), 'pii_value');
      p.y += Math.round(p.f(-3) * 1.3) + 2;
    }
    const kind = r.int(0, 9);
    let text: string;
    let k: TruthKind = 'text';
    let ex: Extra = {};
    switch (kind) {
      case 0:
        text = `${r.pick(['我的手機', '有事打給我', '聯絡電話'])} ${fakeMobile(r)}`;
        k = 'phone';
        ex = { inline: true };
        break;
      case 1:
        text = `${r.pick(['地址是', '寄到', '集合地點'])} ${fakeAddress(r)}`;
        k = 'pii_value';
        ex = { inline: true };
        break;
      case 2:
        text = `${r.pick(['轉帳到', '匯款帳號', '錢轉這裡'])} ${r.pick(['(812)', '(013)', ''])}${fakeBankAccount(r)}`;
        k = 'account';
        ex = { inline: true };
        break;
      case 3:
        text = `資料寄到 ${fakeEmail(r)}`;
        k = 'email';
        ex = { inline: true };
        break;
      case 4:
        text = `${r.pick(['車資', '餐費', '門票'])}每人 ${p.amt(r.int(50, 1500))}`;
        k = 'other_amount';
        break;
      case 5:
        text = `${r.pick(['會議密碼', 'Wi-Fi 密碼', '門禁密碼'])} ${r.pick([r.digits(6), `hike${r.digits(4)}`])}`;
        k = 'password';
        ex = { inline: true };
        break;
      default:
        text = r.pick(['好喔！', '我晚點到', '明天幾點集合？', '+1', '收到 👍', `訂單 ${orderNo(r)} 已經下好了`, `${fakeDate(r)} 可以嗎？`, '照片我等等上傳']);
    }
    const font = p.f();
    const { h } = p.put(text, x, p.y, font, k, ex, p.cw * 0.68);
    p.sb.add(fakeTime(r), mine ? x - 50 : x + Math.min(p.cw * 0.68, textWidth(text, font)) + 6, p.y + h - 14, 12, 'text');
    p.y += h + p.rowGap + 4;
  }
  p.y = Math.max(p.y, p.H - 50);
  p.y = Math.min(p.y, p.H - 40);
  p.line(p.t('輸入訊息', 'Type a message'), 'placeholder');
  return false;
};

/** 郵件閱讀：寄件人姓名、email、簽名檔個資；內文中有帳號／姓名時整行 inline。 */
const emailRead: LayoutFn = (p) => {
  const { r } = p;
  p.heading(r.pick([`Re: ${r.pick(['合約草稿', '報價單', '面試通知'])}`, `您的訂單 ${orderNo(r)} 已出貨`, '退款完成通知', 'Invoice for December']), r.int(4, 8));
  const sender = p.name();
  p.line(sender, 'pii_value', 1);
  p.line(`<${fakeEmail(r)}>`, 'email', -1);
  p.field(p.t('收件者', 'To'), fakeEmail(r), 'email', { arr: 'inline' });
  p.line(`${fakeDate(r)} ${fakeTime(r)}`, 'text', -2);
  p.gap();
  p.line(`${p.name()} ${p.t('您好：', 'Hi,')}`, 'pii_value', 0, { inline: true });
  p.line(r.pick(['附件是這次的報價，請參考。', '感謝您的耐心等候，退款已處理完成。', 'Please find the attached document.']), 'text');
  if (r.chance(0.6)) p.line(`${p.t('退款金額', 'Refund')} ${p.amt(r.int(100, 20000))} ${p.t('將退回帳戶', 'to account')} ${fakeMaskedAccount(r)}`, 'account', 0, { inline: true });
  if (r.chance(0.5)) p.line(`${p.t('報價總額', 'Quote total')} ${p.amt(r.int(10_000, 900_000))}（未稅）`, 'other_amount');
  p.line(p.t('如有問題請隨時與我聯繫。', 'Let me know if you have questions.'), 'text');
  p.gap();
  p.line('--', 'text');
  p.line(sender, 'pii_value');
  p.line(r.pick(['業務經理', 'Project Manager', '客服專員']), 'text', -1);
  p.line(`${r.pick(['M:', 'Tel:', '手機'])} ${fakeMobile(r)}`, 'phone', -1, { inline: true });
  if (r.chance(0.5)) p.line(`${p.t('客服', 'Support')} ${hotline(r)}`, 'text', -1);
  return false;
};

/** 個人設定頁：顯示中的個資值；密碼圓點 = password。 */
const settingsProfile: LayoutFn = (p) => {
  const { r } = p;
  p.heading(p.t(r.pick(['個人資料', '帳戶設定']), r.pick(['Profile', 'Account settings'])));
  if (r.chance(0.5)) p.icon(p.x0, p.y, 56);
  if (r.chance(0.5)) p.gap(60);
  p.field(p.t('姓名', 'Name'), p.name(), 'pii_value');
  p.field(p.t('登入帳號', 'User ID'), fakeUserId(r), 'account');
  p.field('Email', fakeEmail(r), 'email');
  p.field(p.t('手機號碼', 'Phone'), r.chance(0.3) ? maskedMobile(r) : fakeMobile(r), 'phone');
  p.field(p.t('生日', 'Birthday'), fakeBirthday(r), 'pii_value');
  p.field(p.t('密碼', 'Password'), '●'.repeat(r.int(6, 12)), 'password');
  p.gap();
  p.field(p.t('兩步驟驗證', 'Two-step verification'), p.t(r.pick(['已開啟', '未開啟']), r.pick(['On', 'Off'])), 'text', { arr: 'right' });
  p.field(p.t('語言', 'Language'), p.t('繁體中文', 'English'), 'text', { arr: 'right' });
  p.field(p.t('快取資料', 'Cache'), `${r.int(1, 900)} MB`, 'text', { arr: 'right' });
  p.field(p.t('版本', 'Version'), `v${r.int(1, 9)}.${r.int(0, 30)}.${r.int(0, 9)}`, 'text', { arr: 'right' });
  p.row([[p.t('登出', 'Sign out'), 'text']]);
  return false;
};

/** 網銀登入＋簡訊 OTP：帳號、密碼、驗證碼值皆遮；登入頁不算個資填寫頁。 */
const loginOtp: LayoutFn = (p) => {
  const { r } = p;
  p.heading(`${r.pick(BANKS)} ${p.t('網路銀行登入', 'Sign in')}`);
  p.formField(p.t('身分證字號', 'National ID'), r.chance(0.5) ? fakeTwId(r) : maskMiddle(fakeTwId(r), 3, 3), 'id_number', p.t('請輸入身分證字號', 'Enter ID'));
  p.formField(p.t('使用者代號', 'User code'), `${r.pick(['amy', 'ken', 'user', 'mei', 'abc'])}${r.digits(r.int(2, 5))}`, 'account', p.t('6-12 位英數字', '6-12 characters'));
  p.formField(p.t('密碼', 'Password'), '●'.repeat(r.int(6, 12)), 'password', p.t('請輸入密碼', 'Password'));
  p.gap();
  p.line(p.t(`簡訊驗證碼已傳送至 ${maskedMobile(r)}`, `Code sent to ${maskedMobile(r)}`), 'phone', -1, { inline: true });
  p.field(p.t('簡訊驗證碼', 'One-time code'), r.digits(6), 'password', { arr: 'above', vd: r.int(4, 10) });
  p.line(p.t(`重新發送（${r.int(5, 59)} 秒）`, `Resend in ${r.int(5, 59)}s`), 'text', -2);
  p.row([[p.t('登入', 'Sign in'), 'text'], [p.t('忘記密碼', 'Forgot password'), 'text']]);
  p.line(`${p.t('客服', 'Help')} ${hotline(r)}`, 'text', -2);
  return false;
};

const APP_TITLES: Record<string, string> = {
  bank: '網路銀行', broker: '證券下單', crypto: 'Crypto', insurance: '保戶專區', wallet: 'Wallet', telecom: '會員專區',
  utility: '電子帳單', hospital: '網路掛號', gov: 'e-Gov', travel: 'Booking', job: '求職', hr: 'HR Portal', shop: '購物',
  chat: 'Chat', mail: 'Webmail', settings: 'Settings',
};

const LAYOUTS: [string, LayoutFn, string][] = [
  ['bank_home_cards', bankHome, 'bank'],
  ['bank_multicurrency', bankMultiCurrency, 'bank'],
  ['bank_loan', bankLoan, 'bank'],
  ['credit_card_bill', creditCard, 'bank'],
  ['bank_transfer_confirm', bankTransfer, 'bank'],
  ['broker_portfolio', brokerPortfolio, 'broker'],
  ['broker_order', brokerOrder, 'broker'],
  ['crypto_wallet', cryptoWallet, 'crypto'],
  ['insurance_policy', insurancePolicy, 'insurance'],
  ['ewallet_home', ewalletHome, 'wallet'],
  ['telecom_bill', telecomBill, 'telecom'],
  ['utility_bill', utilityBill, 'utility'],
  ['hospital_booking_form', hospitalForm, 'hospital'],
  ['hospital_appointment_detail', hospitalDetail, 'hospital'],
  ['gov_eservice_profile', govProfile, 'gov'],
  ['tax_filing_form', taxForm, 'gov'],
  ['flight_passenger_form', flightForm, 'travel'],
  ['hotel_guest_form', hotelForm, 'travel'],
  ['job_application_form', jobForm, 'job'],
  ['payroll_slip', payroll, 'hr'],
  ['shop_cart', shopCart, 'shop'],
  ['shop_order_detail', shopOrder, 'shop'],
  ['group_chat', groupChat, 'chat'],
  ['email_read', emailRead, 'mail'],
  ['settings_profile', settingsProfile, 'settings'],
  ['bank_login_otp', loginOtp, 'bank'],
];

export const HOLDOUT_C_LAYOUTS: readonly string[] = LAYOUTS.map(([n]) => n);

const SIZES: Record<Device, [number, number][]> = {
  phone: [[360, 800], [375, 812], [390, 844], [393, 852], [412, 915], [430, 932]],
  tablet: [[768, 1024], [820, 1180], [834, 1194]],
  desktop: [[1280, 800], [1366, 768], [1440, 900], [1536, 864], [1920, 1080]],
};

/** OCR 雜訊：只加在含數字的值方框上（標籤不動）；真值不變。寬度依新文字重算。 */
function addNoise(r: Rng, sb: SceneBuilder): void {
  const targets = sb.boxes.filter((b) => {
    const k = sb.truth[b.id]?.kind;
    return k !== undefined && k !== 'label' && k !== 'placeholder' && /\d/.test(b.text);
  });
  ocrNoise(r, targets, r.pick([0.1, 0.15, 0.2]));
  for (const b of targets) b.rect.w = textWidth(b.text, b.fontPx);
}

function buildScene(seed: number, i: number, entry: [string, LayoutFn, string]): Scene {
  const [layout, fn, appKind] = entry;
  const r = new Rng((Math.imul(seed, 0x9e3779b1) ^ Math.imul(i + 1, 0x85ebca6b)) >>> 0);
  const device = r.pick<Device>(['phone', 'phone', 'phone', 'phone', 'tablet', 'desktop', 'desktop']);
  const [W, H] = r.pick(SIZES[device]);
  const lang = r.pick<Lang>(['zh', 'zh', 'zh', 'zh', 'mix', 'en']);
  const id = `hc-${String(i).padStart(4, '0')}`;
  const sb = new SceneBuilder(r, id);
  const p = new Page(r, sb, W, H, device, lang);
  chrome(p, APP_TITLES[appKind] ?? 'App');
  if (r.chance(0.25)) notification(p);
  // App 標頭圖示（偶爾）
  if (r.chance(0.3)) {
    p.icon(p.x0, p.y, r.int(24, 40));
    p.y += 44;
  }
  const isPiiForm = fn(p);
  if (r.chance(0.4)) addNoise(r, sb);
  return {
    id,
    layout,
    split: 'holdout',
    width: W,
    height: H,
    ctx: { frameWidth: W, frameHeight: H, locale: lang === 'en' ? 'en-US' : 'zh-TW' },
    boxes: sb.boxes,
    truth: sb.truth,
    icons: sb.icons,
    isPiiForm,
  };
}

export function generateHoldoutC(seed: number, count: number): Scene[] {
  const master = new Rng(seed);
  const offset = master.int(0, LAYOUTS.length - 1);
  const scenes: Scene[] = [];
  for (let i = 0; i < count; i++) {
    const entry = LAYOUTS[(i + offset) % LAYOUTS.length] as [string, LayoutFn, string];
    scenes.push(buildScene(seed, i, entry));
  }
  return scenes;
}
