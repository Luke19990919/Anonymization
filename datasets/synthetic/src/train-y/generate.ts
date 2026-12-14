/**
 * train-y：合成訓練資料產生器（獨立標註者 Y）。
 *
 * 領域：辦公與金融類畫面（郵件、試算表、CRM、客服工單、聊天、行事曆、電子錢包、加密貨幣、
 * 英文券商／外匯、英文網銀、航空、訂房、電商賣家後台、密碼管理、帳號設定、視訊會議、個資表單）。
 *
 * 只用合成假資料：姓名隨機組合，email 只用 example.com／.org／.net，公司與 App 名稱全為虛構。
 * 標註依據 datasets/synthetic/ANNOTATION-GUIDE.md（v2）；指引未明確的情況，決定記錄在 README.md。
 * 只用 fake.ts 的 Rng（不使用 Math.random 或 Date），同一個 seed 一定產生相同結果。
 */
import {
  Rng,
  SceneBuilder,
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
  withCommas,
  fmtAmount,
  textWidth,
  ocrNoise,
} from '../fake.js';
import type { AmountStyle } from '../fake.js';
import type { Scene, TextBox, Truth, TruthKind } from '../schema.js';

// =====================================================================
// 基本型別與工具
// =====================================================================

type Lang = 'zh' | 'en' | 'mix';
type PutOpt = { maxW?: number; inline?: boolean; optional?: boolean };
type Val = { text: string; kind: TruthKind; inline?: boolean; optional?: boolean };
interface S {
  r: Rng;
  b: SceneBuilder;
  W: number;
  H: number;
  lang: Lang;
  mobile: boolean;
}

const V = (text: string, kind: TruthKind, inline = false): Val => (inline ? { text, kind, inline } : { text, kind });

const DESKTOP: ReadonlyArray<readonly [number, number]> = [
  [1920, 1080],
  [1920, 1080],
  [1680, 1050],
  [1366, 768],
  [1440, 900],
  [2560, 1440],
];
const MOBILE: ReadonlyArray<readonly [number, number]> = [
  [390, 844],
  [412, 915],
  [393, 852],
  [360, 800],
];

/** 依語系挑字串；mix 每次呼叫各自隨機，形成中英混排的介面。 */
function T(s: S, zh: string, en: string): string {
  if (s.lang === 'zh') return zh;
  if (s.lang === 'en') return en;
  return s.r.chance(0.5) ? zh : en;
}
function isEn(s: S): boolean {
  if (s.lang === 'zh') return false;
  if (s.lang === 'en') return true;
  return s.r.chance(0.4);
}
const pad = (n: number): string => String(n).padStart(2, '0');

/**
 * 放一個文字框。超出可用寬度時先縮字（最小 11px），仍放不下就截斷加「…」（模擬 UI 省略）。
 * 超出畫面下緣則不放（模擬捲動到畫面外），回傳 null。
 */
function put(s: S, text: string, x: number, y: number, font: number, kind: TruthKind, opt: PutOpt = {}): TextBox | null {
  x = Math.round(x);
  y = Math.round(y);
  if (!text || x < 0 || y < 0 || x > s.W - 16) return null;
  const limit = Math.min(opt.maxW ?? Number.POSITIVE_INFINITY, s.W - x - 2);
  let f = Math.round(font);
  let t = text;
  while (f > 11 && textWidth(t, f) > limit) f--;
  while (textWidth(t, f) > limit) {
    const cs = [...t.replace(/…$/, '')];
    if (cs.length <= 4) return null;
    t = cs.slice(0, -1).join('') + '…';
  }
  if (y + Math.round(f * 1.2) > s.H - 1) return null;
  const extra: Partial<Truth> = {};
  if (opt.inline) extra.inline = true;
  if (opt.optional) extra.optional = true;
  return s.b.add(t, x, y, f, kind, extra);
}
function putV(s: S, v: Val, x: number, y: number, font: number, opt: PutOpt = {}): TextBox | null {
  return put(s, v.text, x, y, font, v.kind, { ...opt, inline: v.inline ?? opt.inline, optional: v.optional ?? opt.optional });
}
/** 靠右對齊。 */
function putR(s: S, text: string, right: number, y: number, font: number, kind: TruthKind, opt: PutOpt = {}): TextBox | null {
  const w = Math.min(textWidth(text, font), opt.maxW ?? Number.POSITIVE_INFINITY);
  return put(s, text, Math.max(0, right - w), y, font, kind, opt);
}
function putVR(s: S, v: Val, right: number, y: number, font: number, opt: PutOpt = {}): TextBox | null {
  const w = Math.min(textWidth(v.text, font), opt.maxW ?? Number.POSITIVE_INFINITY);
  return putV(s, v, Math.max(0, right - w), y, font, opt);
}
function icon(s: S, x: number, y: number, w: number, h = w): void {
  x = Math.round(x);
  y = Math.round(y);
  if (x >= 0 && y >= 0 && x + w <= s.W && y + h <= s.H) s.b.icons.push({ x, y, w, h });
}

/**
 * 標籤 + 值。below=true 時值在標籤下方（label-above 版面），否則在右邊。
 * labelW 指定時值對齊到 x+labelW（表單式對齊欄）。回傳占用高度。
 */
function lv(
  s: S,
  label: string,
  v: Val,
  x: number,
  y: number,
  font: number,
  o: { below?: boolean; labelW?: number; maxW?: number; valueFont?: number; gap?: number } = {},
): number {
  const lb = put(s, label, x, y, o.below ? Math.max(11, font - 1) : font, 'label', o.labelW ? { maxW: o.labelW - 8 } : {});
  const vf = o.valueFont ?? font;
  if (o.below) {
    const vy = y + Math.round(font * 1.2) + (o.gap ?? 8);
    putV(s, v, x, vy, vf, { maxW: o.maxW });
    return Math.round(font * 1.2) + (o.gap ?? 8) + Math.round(vf * 1.2);
  }
  const vx = o.labelW ? x + o.labelW : x + (lb ? lb.rect.w : textWidth(label, font)) + (o.gap ?? 12);
  putV(s, v, vx, y + (font - vf) / 2, vf, { maxW: o.maxW });
  return Math.round(Math.max(font, vf) * 1.2);
}

/** 同框「標籤：值」。敏感值整框標成值的 kind 並加 inline；非敏感的維持原 kind 不加 inline。 */
function inl(label: string, v: Val, sep?: string): Val {
  const cjk = /[㐀-鿿]/.test(label);
  const sp = sep ?? (cjk ? (label.length % 2 ? '：' : ' ') : ': ');
  const sensitive = SENS.has(v.kind);
  return { text: `${label}${sp}${v.text}`, kind: v.kind, ...(sensitive ? { inline: true } : {}) };
}
const SENS = new Set<TruthKind>([
  'id_number', 'phone', 'email', 'account', 'card', 'password', 'pii_value', 'input_value',
  'balance_labeled', 'balance_unlabeled', 'notification_text',
]);

// =====================================================================
// 假資料（補充 fake.ts）
// =====================================================================

const EN_FIRST = ['Amy', 'Ken', 'Jason', 'Mei', 'Kevin', 'Iris', 'Tony', 'Grace', 'Olivia', 'Ethan', 'Chloe', 'Ryan', 'Sophie', 'Daniel', 'Hannah', 'Leo', 'Nina', 'Oscar', 'Paula', 'Victor', 'Wendy', 'Zoe', 'Brian', 'Clara', 'Megan', 'Aaron', 'Lucy', 'Henry'];
const EN_LAST = ['Chen', 'Lin', 'Huang', 'Wang', 'Tsai', 'Hsu', 'Carter', 'Morgan', 'Reyes', 'Patel', 'Nguyen', 'Brooks', 'Foster', 'Hayes', 'Kim', 'Lopez', 'Bennett', 'Parker', 'Ward', 'Ellis', 'Liu', 'Cho', 'Garcia', 'Murphy'];
const ROMAN_SUR = ['CHEN', 'LIN', 'HUANG', 'CHANG', 'LI', 'WANG', 'WU', 'LIU', 'TSAI', 'YANG', 'HSU', 'CHENG', 'HSIEH', 'KUO', 'HUNG', 'TSENG', 'CHIU', 'LIAO', 'LAI', 'CHOU'];
const ROMAN_GIVEN = ['YI', 'CHUN', 'CHIH', 'MING', 'YA', 'TING', 'CHIA', 'HAO', 'TSUNG', 'HAN', 'YING', 'KUAN', 'YU', 'SHU', 'FEN', 'CHIEH', 'SHIH', 'PO', 'PIN', 'WEN', 'HSIN', 'JUI'];
const DOMAINS = ['example.com', 'example.org', 'example.net'];
const STREETS = ['Maple', 'Cedar', 'Birch', 'Willow', 'Juniper', 'Aspen', 'Hawthorn', 'Linden', 'Sycamore', 'Chestnut'];
const TOWNS = ['Riverton', 'Lakeview', 'Fairhaven', 'Brookfield', 'Millbrook', 'Westvale', 'Elmstead', 'Pinecrest'];
const STATES = ['CA', 'WA', 'OR', 'NY', 'TX', 'IL', 'MA', 'NJ'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CO_ZH = ['星禾科技股份有限公司', '青嶼貿易有限公司', '遠澄設計工作室', '和川物流股份有限公司', '橙光文創有限公司', '北辰管理顧問', '森野食品有限公司', '晴空數位行銷'];
const CO_EN = ['Bluefield Co.', 'Harbor & Pine LLC', 'Lumen Works Inc.', 'Cobalt Trading Ltd.', 'Maplestone Group', 'Quillgate Inc.', 'Brightvale Studio', 'Orchid Lane Co.'];
const JOB_ZH = ['業務經理', '專案經理', '資深工程師', '行銷專員', '客服主任', '採購專員', '財務分析師', '產品設計師'];
const JOB_EN = ['Account Manager', 'Project Lead', 'Senior Engineer', 'Marketing Specialist', 'Support Lead', 'Procurement Officer', 'Financial Analyst', 'Product Designer'];
const PROD_ZH = ['無線藍牙耳機', '保溫隨行杯 500ml', '手工皂禮盒', 'USB-C 快充線 1m', '有機綠茶 20入', '帆布托特包', '陶瓷馬克杯', 'LED 檯燈', '瑜珈墊 6mm', '香氛蠟燭', '不鏽鋼便當盒', '機械鍵盤'];
const PROD_EN = ['Wireless Earbuds', 'Insulated Tumbler 500ml', 'Handmade Soap Set', 'USB-C Cable 1m', 'Organic Green Tea (20)', 'Canvas Tote Bag', 'Ceramic Mug', 'LED Desk Lamp', 'Yoga Mat 6mm', 'Scented Candle', 'Steel Lunch Box', 'Mechanical Keyboard'];
const CHAT_ZH = ['好的，收到', '我晚點再看一下', '明天早上十點開會喔', '簡報我放在共用資料夾了', '午餐要訂便當嗎？', '這版設計稿大家覺得如何', '我今天請假，有事留言', '已更新進度表', '謝謝大家辛苦了', '客戶說下週再確認', '報價單我改好了', '請大家記得填週報', '會議室改到 3F B 室', '這個 bug 已修正', '晚上聚餐 7 點', '收到，我來處理', '測試環境已部署', '先這樣，明天再討論'];
const CHAT_EN = ['Sounds good', 'I will take a look later', 'Standup moved to 10:30', 'Slides are in the shared folder', 'Who wants to order lunch?', 'Thoughts on the new mockups?', 'Out of office today, ping me if urgent', 'Updated the tracker', 'Thanks everyone!', 'Client will confirm next week', 'Revised quote attached', 'Please submit weekly reports', 'We are in room 3B now', 'That bug is fixed in the latest build', 'Dinner at 7?', 'On it', 'Staging is deployed', 'Let us continue tomorrow'];
const MERCH_ZH = ['便利商店', '早餐店', '停車費', '咖啡廳', '超市', '書店', '加油站', '夜市攤商', '手搖飲', '藥妝店'];
const MERCH_EN = ['Corner Market', 'Coffee Corner', 'City Parking', 'Fresh Grocer', 'Book Nook', 'Fuel Stop', 'Noodle House', 'Daily Pharmacy'];
const TICKERS = ['ABCX', 'QRLT', 'MNVA', 'ZEPH', 'KORA', 'VLTN', 'PRSM', 'HALO', 'TRVX', 'NOVL', 'BRIX', 'CYRA'];
const COINS = ['BTC', 'ETH', 'KLN', 'ZRA', 'MOX', 'VEL', 'QTM', 'AUR', 'NEB'];
const FX = ['EURUSD', 'USDJPY', 'GBPUSD', 'AUDUSD', 'USDCHF', 'USDCAD', 'NZDUSD', 'EURJPY', 'USDTWD', 'XAUUSD'];
const NOTIF_APPS = ['ChatNest', '聊聊', 'Kestrel Pay', '小雀錢包', 'Mail', 'Larkspur Bank', 'Corvid Exchange', 'ShopDock'];
const WALLET_APPS = ['Kestrel Pay', '小雀錢包', 'PocketLeaf', '點點付'];
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function letters(r: Rng, n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += UPPER[r.int(0, UPPER.length - 1)];
  return s;
}
function alnum(r: Rng, n: number, set = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'): string {
  let s = '';
  for (let i = 0; i < n; i++) s += set[r.int(0, set.length - 1)];
  return s;
}
function enName(r: Rng): string {
  return r.chance(0.2) ? fakeNameEn(r) : `${r.pick(EN_FIRST)} ${r.pick(EN_LAST)}`;
}
function name(s: S, en = isEn(s)): string {
  if (en) return enName(s.r);
  if (s.lang === 'mix' && s.r.chance(0.2)) return `${fakeName(s.r)} ${s.r.pick(EN_FIRST)}`;
  return fakeName(s.r);
}
function romanName(r: Rng): { sur: string; given: string } {
  const g1 = r.pick(ROMAN_GIVEN);
  const g2 = r.pick(ROMAN_GIVEN);
  return { sur: r.pick(ROMAN_SUR), given: r.pick([`${g1}${g2}`, `${g1}-${g2}`, `${g1} ${g2}`]) };
}
function usPhone(r: Rng): string {
  const area = String(r.int(201, 989));
  const line = '01' + r.digits(2);
  return r.pick([`(${area}) 555-${line}`, `${area}-555-${line}`, `+1 ${area} 555 ${line}`, `${area}.555.${line}`]);
}
function phone(s: S, en = isEn(s)): string {
  if (en) return s.r.chance(0.85) ? usPhone(s.r) : fakeMobile(s.r);
  return s.r.chance(0.75) ? fakeMobile(s.r) : fakeLandline(s.r);
}
/** 遮蔽中間數字（保留前 keepHead、後 keepTail 個數字）。 */
function maskDigits(str: string, keepHead: number, keepTail: number, ch = '*'): string {
  const cs = [...str];
  const idx = cs.map((c, i) => (/\d/.test(c) ? i : -1)).filter((i) => i >= 0);
  const m = new Set(idx.slice(keepHead, Math.max(keepHead, idx.length - keepTail)));
  return cs.map((c, i) => (m.has(i) ? ch : c)).join('');
}
function tollFree(r: Rng, en: boolean): string {
  if (en) return `1-${r.pick(['800', '888', '877'])}-555-01${r.digits(2)}`;
  return r.pick([`0800-${r.digits(3)}-${r.digits(3)}`, `0800 ${r.digits(3)} ${r.digits(3)}`, `0800${r.digits(6)}`]);
}
function emailFor(r: Rng, nm: string): string {
  const m = /^([A-Za-z]+) ([A-Za-z]+)$/.exec(nm);
  if (m && r.chance(0.8)) {
    const a = m[1] as string;
    const b = m[2] as string;
    const local = r.pick([`${a}.${b}`, `${a}${b}`, `${a.slice(0, 1)}${b}`, `${a}_${b}`]) + (r.chance(0.3) ? r.digits(2) : '');
    return `${local}@${r.pick(DOMAINS)}`.toLowerCase();
  }
  return fakeEmail(r);
}
function maskEmail(e: string): string {
  const [local, dom] = e.split('@') as [string, string];
  return `${local.slice(0, Math.min(2, local.length))}***${local.length > 3 ? local.slice(-1) : ''}@${dom}`;
}
function roleEmail(r: Rng): string {
  return `${r.pick(['noreply', 'support', 'billing', 'service', 'no-reply', 'notifications', 'hr-team'])}@${r.pick(DOMAINS)}`;
}
function usAddress(r: Rng): string {
  const apt = r.chance(0.3) ? `, Apt ${r.int(1, 40)}${r.pick(['A', 'B', 'C', ''])}` : '';
  return `${r.int(10, 9899)} ${r.pick(STREETS)} ${r.pick(['St', 'Ave', 'Rd', 'Blvd', 'Ln', 'Dr'])}${apt}, ${r.pick(TOWNS)}, ${r.pick(STATES)} ${r.digits(5)}`;
}
function address(s: S, en = isEn(s)): string {
  return en ? usAddress(s.r) : fakeAddress(s.r);
}
function dateS(r: Rng, en: boolean, year = true): string {
  const m = r.int(1, 12);
  const d = r.int(1, 28);
  if (en) return r.pick([`${MON[m - 1]} ${d}${year ? ', 2026' : ''}`, `${pad(m)}/${pad(d)}/2026`]);
  return r.pick([`2026/${pad(m)}/${pad(d)}`, `${m}月${d}日`, `${pad(m)}/${pad(d)}`]);
}
function clock(r: Rng, en: boolean): string {
  const h = r.int(7, 22);
  const m = pad(r.int(0, 59));
  const h12 = ((h + 11) % 12) + 1;
  if (en) return r.chance(0.6) ? `${h12}:${m} ${h < 12 ? 'AM' : 'PM'}` : `${pad(h)}:${m}`;
  return r.chance(0.5) ? `${h < 12 ? '上午' : '下午'} ${h12}:${m}` : `${pad(h)}:${m}`;
}
function birthday(s: S, en: boolean): string {
  if (!en) return fakeBirthday(s.r);
  const y = s.r.int(1950, 2005);
  const m = s.r.int(1, 12);
  const d = s.r.int(1, 28);
  return s.r.pick([`${pad(m)}/${pad(d)}/${y}`, `${MON[m - 1]} ${d}, ${y}`, `${y}-${pad(m)}-${pad(d)}`]);
}
function money(s: S, n: number, en = isEn(s), dec?: number): string {
  if (en) return `$${withCommas(n, dec ?? 2)}`;
  return fmtAmount(s.r, n, s.r.pick<AmountStyle>(['ntd_prefix', 'ntd_prefix', 'ntd_suffix', 'dollar', 'twd']), dec ?? 0);
}
function signed(s: S, n: number, en = isEn(s)): string {
  return (n < 0 ? '-' : '+') + money(s, Math.abs(n), en);
}
const orderNo = (r: Rng): string => r.pick([`SO-2026${r.digits(6)}`, `#${r.digits(8)}`, `2612${r.digits(2)}${letters(r, 4)}${r.digits(4)}`, `ORD-${r.digits(7)}`]);
const invoiceNo = (r: Rng): string => r.pick([`${letters(r, 2)}-${r.digits(8)}`, `INV-${r.digits(6)}`, `${letters(r, 2)}${r.digits(8)}`]);
const ticketNo = (r: Rng): string => r.pick([`#${r.int(10000, 99999)}`, `TK-${r.digits(6)}`, `#${r.int(1000, 9999)}`]);
const memberNo = (r: Rng): string => r.pick([`M${r.digits(8)}`, `VIP${r.digits(6)}`, r.digits(10), `MB-${r.digits(7)}`]);
const custId = (r: Rng): string => r.pick([`C${r.digits(6)}`, `CUS-${r.digits(5)}`, `CID${r.digits(7)}`]);
const pnr = (r: Rng): string => alnum(r, 6);
const eticket = (r: Rng): string => `${r.digits(3)}-${r.digits(10)}`;
const passport = (r: Rng): string => r.pick([`3${r.digits(8)}`, `${letters(r, 1)}${r.digits(8)}`, `${letters(r, 2)}${r.digits(7)}`]);
const ffNo = (r: Rng): string => `${letters(r, 2)}${r.digits(7)}`;
const carrier = (r: Rng): string => '/' + alnum(r, 7, '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ+-.');
const otp = (r: Rng): string => (r.chance(0.6) ? r.digits(6) : `${r.digits(3)} ${r.digits(3)}`);
const dots = (r: Rng): string => r.pick(['●', '•', '*']).repeat(r.int(8, 12));
const pwPlain = (r: Rng): string => alnum(r, r.int(10, 14), 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!#$%&*?');
const cryptoAddr = (r: Rng): string => (r.chance(0.5) ? 'bc1q' + alnum(r, 38, 'qpzry9x8gf2tvdw0s3jn54khce6mua7l') : '0x' + alnum(r, 40, '0123456789abcdef'));
const txid = (r: Rng): string => `0x${alnum(r, 6, '0123456789abcdef')}…${alnum(r, 4, '0123456789abcdef')}`;
const testIp = (r: Rng): string => `${r.pick(['203.0.113', '198.51.100', '192.0.2'])}.${r.int(2, 254)}`;
/** 美國個人稅號樣式（ITIN 區段 9XX-7X/8X），僅格式正確的假號碼。 */
const itin = (r: Rng): string => `9${r.digits(2)}-${r.int(70, 88)}-${r.digits(4)}`;

type Person = { name: string; en: boolean; email: string; phone: string; mobile: string; title: string; company: string };
function person(s: S, en = isEn(s)): Person {
  const r = s.r;
  const nm = en ? enName(r) : fakeName(r);
  return {
    name: nm,
    en,
    email: emailFor(r, nm),
    phone: en ? usPhone(r) : fakeLandline(r),
    mobile: en ? usPhone(r) : fakeMobile(r),
    title: r.pick(en ? JOB_EN : JOB_ZH),
    company: r.pick(en ? CO_EN : CO_ZH),
  };
}

// =====================================================================
// 句子：大多為一般文字；少數句子內嵌敏感值（整框標成該值的 kind + inline）
// =====================================================================

function sensSentence(s: S, en: boolean): Val {
  const r = s.r;
  const zh: Array<() => Val> = [
    () => V(`我的手機是 ${fakeMobile(r)}`, 'phone', true),
    () => V(`有問題請打 ${fakeLandline(r)} 找我`, 'phone', true),
    () => V(`寄到 ${fakeAddress(r)}`, 'pii_value', true),
    () => V(`麻煩匯到 ${fakeBankAccount(r)}`, 'account', true),
    () => V(`已轉帳給 ${fakeName(r)} NT$${withCommas(r.int(1, 300) * 100)}`, 'pii_value', true),
    () => V(`我的 email：${fakeEmail(r)}`, 'email', true),
    () => V(`@${fakeName(r)} 麻煩確認一下`, 'pii_value', true),
    () => V(`身分證字號 ${fakeTwId(r)}`, 'id_number', true),
    () => V(`驗證碼 ${r.digits(6)} 請勿外流`, 'password', true),
    () => V(`卡號末四碼 ${r.digits(4)} 那張`, 'card', true),
    () => V(`會員編號 ${memberNo(r)} 查不到點數`, 'account', true),
    () => V(`${fakeName(r)} 下週一到職`, 'pii_value', true),
  ];
  const enL: Array<() => Val> = [
    () => V(`My cell is ${usPhone(r)}`, 'phone', true),
    () => V(`Call me at ${usPhone(r)} if needed`, 'phone', true),
    () => V(`Ship it to ${usAddress(r)}`, 'pii_value', true),
    () => V(`Please wire to account ${fakeBankAccount(r)}`, 'account', true),
    () => V(`Sent $${r.int(5, 500)} to ${enName(r)}`, 'pii_value', true),
    () => V(`Email me at ${emailFor(r, enName(r))}`, 'email', true),
    () => V(`@${enName(r)} can you confirm?`, 'pii_value', true),
    () => V(`Your code is ${r.digits(6)}, do not share it`, 'password', true),
    () => V(`The card ending ${r.digits(4)} was declined`, 'card', true),
    () => V(`Member ID ${memberNo(r)} shows no points`, 'account', true),
    () => V(`${enName(r)} starts on Monday`, 'pii_value', true),
  ];
  return r.pick(en ? enL : zh)();
}
function keepSentence(s: S, en: boolean): Val {
  const r = s.r;
  const zh: Array<() => string> = [
    () => `訂單 ${orderNo(r)} 已出貨`,
    () => `報價 NT$ ${withCommas(r.int(20, 900) * 100)}（未稅）`,
    () => `發票號碼 ${invoiceNo(r)}`,
    () => `運費 NT$60，滿 NT$1,000 免運`,
    () => `工單 ${ticketNo(r)} 已結案`,
    () => `會議 ${clock(r, false)} 在 3F B 室`,
    () => `客服專線 ${tollFree(r, false)}`,
    () => `數量 ${r.int(1, 50)} 件，單價 NT$ ${withCommas(r.int(50, 3000))}`,
    () => `跨行手續費 NT$ ${r.pick([10, 15, 30])} 由買方負擔`,
    () => `第 ${r.int(1, 52)} 週週報已上傳`,
  ];
  const enL: Array<() => string> = [
    () => `Order ${orderNo(r)} has shipped`,
    () => `Quote is $${withCommas(r.int(20, 900) * 10)} before tax`,
    () => `Invoice ${invoiceNo(r)} attached`,
    () => `Shipping $5.99, free over $50`,
    () => `Ticket ${ticketNo(r)} is resolved`,
    () => `Meeting at ${clock(r, true)} in room 3B`,
    () => `Support hotline ${tollFree(r, true)}`,
    () => `Qty ${r.int(1, 50)} at $${withCommas(r.int(5, 300), 2)} each`,
    () => `A $${r.pick(['1.50', '2.99', '0.30'])} fee applies to this order`,
    () => `Week ${r.int(1, 52)} report uploaded`,
  ];
  return V(r.pick(en ? enL : zh)(), 'text');
}
function sentence(s: S, pSens: number, en = isEn(s)): Val {
  if (s.r.chance(pSens)) return sensSentence(s, en);
  if (s.r.chance(0.35)) return keepSentence(s, en);
  return V(s.r.pick(en ? CHAT_EN : CHAT_ZH), 'text');
}

// =====================================================================
// 共用外框
// =====================================================================

function appBar(s: S, app: string, search?: string, user = true): number {
  icon(s, 16, 12, 28);
  put(s, app, 54, 16, 18, 'text', { maxW: 280 });
  if (search) put(s, search, Math.round(s.W * 0.28), 19, 14, 'placeholder', { maxW: 300 });
  if (user) putR(s, name(s), s.W - 64, 19, 14, 'pii_value');
  return 60;
}
function navList(s: S, items: string[], x: number, y: number, step: number, font = 14, counts = false): number {
  for (const it of items) {
    put(s, it, x, y, font, 'text', { maxW: 170 });
    if (counts && s.r.chance(0.4)) put(s, String(s.r.int(1, 120)), x + 160, y + 1, 12, 'text');
    y += step;
  }
  return y;
}
function notifContent(s: S): { title: string; body: string } {
  const r = s.r;
  const en = isEn(s);
  return r.pick([
    () => ({ title: name(s, en), body: r.pick(en ? CHAT_EN : CHAT_ZH) }),
    () => ({ title: en ? 'Verification code' : '驗證碼', body: en ? `Your code is ${r.digits(6)}` : `您的驗證碼為 ${r.digits(6)}，5 分鐘內有效` }),
    () => ({ title: en ? 'Payment sent' : '付款成功', body: en ? `You paid $${withCommas(r.int(3, 400), 2)} at ${r.pick(MERCH_EN)}` : `已於${r.pick(MERCH_ZH)}付款 NT$ ${r.int(30, 2000)}` }),
    () => ({ title: en ? 'Money received' : '收到轉帳', body: en ? `${enName(r)} sent you $${r.int(5, 300)}` : `${fakeName(r)} 轉給你 NT$ ${r.int(1, 50) * 100}` }),
    () => ({ title: en ? 'New sign-in' : '新裝置登入', body: en ? `Sign-in from ${testIp(r)}` : `您的帳號於 ${clock(r, false)} 在新裝置登入` }),
  ])();
}
/** 手機狀態列；notif=true 時改畫通知橫幅（覆蓋狀態列與頂端區域）。回傳內容起始 y。 */
function statusBar(s: S, notif: boolean): number {
  const { r, W } = s;
  if (notif) {
    icon(s, 24, 22, 34);
    put(s, r.pick(NOTIF_APPS), 68, 20, 13, 'notification_meta', { optional: true, maxW: W - 170 });
    putR(s, T(s, r.pick(['現在', '2 分鐘前', '剛剛']), r.pick(['now', '2m ago', '1m ago'])), W - 26, 20, 12, 'notification_meta', { optional: true });
    const n = notifContent(s);
    put(s, n.title, 68, 40, 15, 'notification_text', { maxW: W - 68 - 24 });
    put(s, n.body, 68, 62, 13, 'notification_text', { maxW: W - 68 - 24 });
    return 104;
  }
  put(s, `${r.int(8, 23)}:${pad(r.int(0, 59))}`, 28, 14, 15, 'text');
  putR(s, `${r.int(12, 100)}%`, W - 24, 15, 13, 'text');
  return 50;
}
function tabBar(s: S, labels: string[]): void {
  const y = s.H - 58;
  const step = s.W / labels.length;
  labels.forEach((l, i) => {
    const cx = step * i + step / 2;
    icon(s, cx - 12, y, 24);
    put(s, l, cx - textWidth(l, 11) / 2, y + 30, 11, 'text');
  });
}
type Col = { h: string; w: number; v: () => Val; right?: boolean };
function scaleCols(cols: Col[], avail: number): Col[] {
  const sum = cols.reduce((a, c) => a + c.w, 0);
  return cols.map((c) => ({ ...c, w: Math.floor((c.w * avail) / sum) }));
}
/** 表格：表頭（label）+ 資料列。超出畫面下緣即停止。回傳結束 y。 */
function table(s: S, x: number, y: number, cols: Col[], maxRows: number, rowH: number, f: number, hf = f): number {
  let cx = x;
  for (const c of cols) {
    if (c.right) putR(s, c.h, cx + c.w - 12, y, hf, 'label', { maxW: c.w - 12 });
    else put(s, c.h, cx, y, hf, 'label', { maxW: c.w - 12 });
    cx += c.w;
  }
  y += Math.round(hf * 1.2) + 12;
  for (let i = 0; i < maxRows; i++) {
    if (y + rowH > s.H - 6) break;
    cx = x;
    const ty = y + (rowH - f * 1.2) / 2;
    for (const c of cols) {
      const v = c.v();
      if (c.right) putVR(s, v, cx + c.w - 12, ty, f, { maxW: c.w - 12 });
      else putV(s, v, cx, ty, f, { maxW: c.w - 12 });
      cx += c.w;
    }
    y += rowH;
  }
  return y;
}

// =====================================================================
// 版型
// =====================================================================

// ---------- 1. email_inbox ----------
function senderVal(s: S): Val {
  const x = s.r.next();
  const en = isEn(s);
  if (x < 0.55) return V(name(s, en), 'pii_value');
  if (x < 0.7) return V(emailFor(s.r, enName(s.r)), 'email');
  if (x < 0.88) return V(en ? `${s.r.pick(CO_EN)} ${s.r.pick(['Support', 'Billing', 'Team', 'HR'])}` : `${s.r.pick(CO_ZH).slice(0, 4)} ${s.r.pick(['客服中心', '帳務部', '人資部', '電子報'])}`, 'text');
  return V(roleEmail(s.r), 'text');
}
function subject(s: S): Val {
  const r = s.r;
  const en = isEn(s);
  const zh: Array<() => Val> = [
    () => V(`您的訂單 ${orderNo(r)} 已出貨`, 'text'),
    () => V(`電子發票開立通知 ${invoiceNo(r)}`, 'text'),
    () => V(`[工單 ${ticketNo(r)}] 已有新回覆`, 'text'),
    () => V(`${r.int(1, 12)} 月份會議記錄`, 'text'),
    () => V('Q4 預算檢討', 'text'),
    () => V(`報價單更新 v${r.int(2, 6)}`, 'text'),
    () => V(`週報 - 第 ${r.int(1, 52)} 週`, 'text'),
    () => V(`面試邀約：${fakeName(r)}`, 'pii_value', true),
    () => V(`Re: ${fakeName(r)} 的請假申請`, 'pii_value', true),
    () => V('密碼重設通知', 'text'),
    () => V('年終尾牙報名開始', 'text'),
    () => V(`合約草稿（${r.pick(CO_ZH).slice(0, 4)}）`, 'text'),
  ];
  const enL: Array<() => Val> = [
    () => V(`Your order ${orderNo(r)} has shipped`, 'text'),
    () => V(`Invoice ${invoiceNo(r)} is ready`, 'text'),
    () => V(`[Ticket ${ticketNo(r)}] New reply`, 'text'),
    () => V(`${MON[r.int(0, 11)]} meeting notes`, 'text'),
    () => V('Q4 budget review', 'text'),
    () => V(`Updated quote v${r.int(2, 6)}`, 'text'),
    () => V(`Weekly report - week ${r.int(1, 52)}`, 'text'),
    () => V(`Interview: ${enName(r)}`, 'pii_value', true),
    () => V(`Re: PTO request from ${enName(r)}`, 'pii_value', true),
    () => V('Password reset requested', 'text'),
    () => V('Holiday party RSVP', 'text'),
    () => V(`Contract draft (${r.pick(CO_EN)})`, 'text'),
  ];
  return r.pick(en ? enL : zh)();
}
function signature(s: S, p: Person, x: number, y: number, f: number, w: number): number {
  const r = s.r;
  const lh = Math.round(f * 1.55);
  put(s, '--', x, y, f, 'text');
  y += lh;
  put(s, p.name, x, y, f + 1, 'pii_value');
  y += lh;
  if (r.chance(0.5)) {
    put(s, `${p.title} | ${p.company}`, x, y, f - 1, 'text', { maxW: w });
    y += lh;
  } else {
    put(s, p.title, x, y, f - 1, 'text');
    y += lh;
    put(s, p.company, x, y, f - 1, 'text', { maxW: w });
    y += lh;
  }
  const st = r.int(0, 2);
  if (st === 0) {
    putV(s, inl(p.en ? 'T' : '電話', V(p.phone, 'phone'), p.en ? ': ' : ' '), x, y, f - 1, { maxW: w });
    y += lh;
    putV(s, inl(p.en ? 'M' : '手機', V(p.mobile, 'phone'), p.en ? ': ' : ' '), x, y, f - 1, { maxW: w });
    y += lh;
  } else if (st === 1) {
    put(s, p.mobile, x, y, f - 1, 'phone');
    y += lh;
  } else {
    const a = put(s, p.phone, x, y, f - 1, 'phone');
    put(s, p.en ? `ext. ${r.int(100, 899)}` : `分機 ${r.int(100, 899)}`, x + (a ? a.rect.w + 10 : 160), y, f - 1, 'text');
    y += lh;
  }
  putV(s, r.chance(0.5) ? inl('E', V(p.email, 'email'), ': ') : V(p.email, 'email'), x, y, f - 1, { maxW: w });
  y += lh;
  if (r.chance(0.35)) {
    put(s, address(s, p.en), x, y, f - 1, 'pii_value', { maxW: w });
    y += lh;
  }
  if (r.chance(0.5)) {
    put(s, `www.${r.pick(DOMAINS)}`, x, y, f - 1, 'text');
    y += lh;
  }
  if (r.chance(0.3)) {
    put(s, p.en ? `Customer care ${tollFree(r, true)}` : `客服專線 ${tollFree(r, false)}`, x, y, f - 1, 'text', { maxW: w });
    y += lh;
  }
  return y;
}
/** 一封展開的郵件（標題、寄件者、收件者、內文、簽名）。 */
function emailMessage(s: S, x0: number, y0: number, w: number, compact: boolean): number {
  const r = s.r;
  let y = y0;
  const subj = subject(s);
  putV(s, subj, x0, y, compact ? 18 : r.int(20, 22), { maxW: w });
  y += compact ? 36 : 44;
  const p = person(s);
  const f = compact ? 13 : r.int(14, 15);
  const v = r.int(0, 2);
  if (v === 0) {
    const nb = put(s, p.name, x0, y, f + 1, 'pii_value');
    put(s, `<${p.email}>`, x0 + (nb ? nb.rect.w + 8 : 80), y + 1, f - 1, 'email', { maxW: w - 200 });
  } else if (v === 1) {
    put(s, `${p.name} <${p.email}>`, x0, y, f, 'email', { maxW: w - 200 });
  } else {
    lv(s, p.en ? 'From:' : '寄件者：', V(p.name, 'pii_value'), x0, y, f);
  }
  putR(s, `${dateS(r, p.en)} ${clock(r, p.en)}`, x0 + w, y + 1, f - 2, 'text');
  y += Math.round(f * 1.7);
  const me = person(s, p.en);
  putV(s, r.chance(0.5) ? inl(p.en ? 'To' : '收件者', V(me.email, 'email')) : V(p.en ? 'to me' : '寄給 我', 'text'), x0, y, f - 1, { maxW: w });
  y += Math.round(f * 1.6);
  if (r.chance(0.4)) {
    putV(s, inl(p.en ? 'Cc' : '副本', V(name(s, p.en), 'pii_value')), x0, y, f - 1, { maxW: w });
    y += Math.round(f * 1.6);
  }
  y += 14;
  const lh = Math.round(f * 1.7);
  putV(s, r.chance(0.6) ? V(p.en ? `Hi ${me.name.split(' ')[0]},` : `${me.name} 您好：`, 'pii_value', true) : V(p.en ? 'Hi team,' : '各位好：', 'text'), x0, y, f);
  y += lh + 4;
  const nLines = compact ? r.int(2, 4) : r.int(3, 7);
  for (let i = 0; i < nLines; i++) {
    putV(s, sentence(s, 0.22, p.en), x0, y, f, { maxW: w });
    y += lh;
  }
  if (r.chance(0.3)) {
    putV(s, p.en ? inl('Your available balance', V(`$${withCommas(r.int(100, 90000), 2)}`, 'balance_labeled'), ' is ') : inl('您目前的可用餘額為', V(`NT$ ${withCommas(r.int(100, 900000))}`, 'balance_labeled'), ' '), x0, y, f, { maxW: w });
    y += lh;
  }
  put(s, p.en ? 'Best regards,' : '敬祝 順心', x0, y + 6, f, 'text');
  y += lh + 10;
  y = signature(s, p, x0, y, f, w);
  if (!compact && r.chance(0.6)) {
    y += 10;
    put(s, `${r.pick(['報價單', 'Quote', '會議記錄', 'Notes', 'Invoice'])}_${r.int(1, 9)}.pdf  ${r.int(40, 900)} KB`, x0, y, 12, 'text');
    y += 28;
  }
  if (!compact && r.chance(0.5)) {
    put(s, p.en ? 'Reply' : '回覆', x0, y + 6, 14, 'text');
    put(s, p.en ? 'Forward' : '轉寄', x0 + 90, y + 6, 14, 'text');
    y += 40;
  }
  return y;
}
function emailInbox(s: S): void {
  const { r, W, H } = s;
  const top = appBar(s, T(s, '郵件', 'Mail'), T(s, '搜尋郵件', 'Search mail'));
  const sideW = W >= 1600 ? 230 : 190;
  put(s, T(s, '撰寫', 'Compose'), 32, top + 14, 15, 'text');
  let y = navList(s, [T(s, '收件匣', 'Inbox'), T(s, '已加星號', 'Starred'), T(s, '寄件備份', 'Sent'), T(s, '草稿', 'Drafts'), T(s, '垃圾郵件', 'Spam'), T(s, '封存', 'Archive')], 32, top + 60, 30, 14);
  put(s, T(s, '標籤', 'Labels'), 32, y + 10, 12, 'label');
  y += 40;
  for (let i = r.int(2, 4); i > 0; i--) {
    put(s, r.pick([T(s, '客戶', 'Clients'), T(s, '專案', 'Projects'), T(s, '帳單', 'Bills'), T(s, '旅遊', 'Travel'), T(s, '人資', 'HR')]), 32, y, 13, 'text');
    y += 26;
  }
  const pane = W >= 1366 && r.chance(0.5);
  const listX = sideW + 16;
  const listR = pane ? Math.round(W * 0.52) : W - 24;
  [T(s, '主要', 'Primary'), T(s, '社交', 'Social'), T(s, '促銷', 'Promotions')].forEach((t, i) => put(s, t, listX + 40 + i * 130, top + 14, 14, 'text'));
  putR(s, `1–50 / ${withCommas(r.int(200, 3000))}`, listR - 12, top + 16, 12, 'text');
  y = top + 52;
  const rowH = r.pick([40, 58, 64]);
  const f = r.int(13, 15);
  for (let n = 0; n < 20 && y + rowH < H - 10; n++) {
    const sx = listX + 36;
    putV(s, senderVal(s), sx, y + 8, f, { maxW: 170 });
    const tx = sx + 190;
    const right = listR - 96;
    if (rowH >= 58) {
      putV(s, subject(s), tx, y + 6, f, { maxW: right - tx });
      putV(s, sentence(s, 0.18), tx, y + 8 + f * 1.4, f - 1, { maxW: right - tx });
    } else {
      const sb = putV(s, subject(s), tx, y + 8, f, { maxW: (right - tx) * 0.5 });
      if (sb && right - (sb.rect.x + sb.rect.w + 16) > 90) putV(s, sentence(s, 0.18), sb.rect.x + sb.rect.w + 16, y + 9, f - 1, { maxW: right - sb.rect.x - sb.rect.w - 16 });
    }
    putR(s, r.chance(0.5) ? clock(r, s.lang === 'en') : dateS(r, s.lang === 'en', false), listR - 12, y + 9, 12, 'text');
    y += rowH;
  }
  if (pane) emailMessage(s, listR + 28, top + 20, W - listR - 56, true);
}

// ---------- 2. email_open ----------
function emailOpen(s: S): void {
  const { r, W } = s;
  const top = appBar(s, T(s, '郵件', 'Mail'), T(s, '搜尋郵件', 'Search mail'));
  navList(s, [T(s, '收件匣', 'Inbox'), T(s, '寄件備份', 'Sent'), T(s, '草稿', 'Drafts'), T(s, '封存', 'Archive')], 32, top + 40, 32, 14, true);
  const x0 = W >= 1600 ? 300 : 230;
  const w = Math.min(980, W - x0 - 60);
  put(s, T(s, '← 返回收件匣', '← Back to inbox'), x0, top + 14, 13, 'text');
  let y = emailMessage(s, x0, top + 52, w, false);
  if (r.chance(0.55)) {
    // 引用前一封信
    const p = person(s);
    y += 10;
    putV(s, p.en ? V(`On ${dateS(r, true)}, ${p.name} <${p.email}> wrote:`, 'email', true) : V(`${dateS(r, false)} ${p.name} <${p.email}> 寫道：`, 'email', true), x0, y, 13, { maxW: w });
    y += 26;
    for (let i = r.int(2, 4); i > 0; i--) {
      putV(s, sentence(s, 0.25, p.en), x0 + 16, y, 13, { maxW: w - 16 });
      y += 22;
    }
    y = signature(s, p, x0 + 16, y + 4, 13, w - 16);
  }
}

// ---------- 3. email_mobile ----------
function emailMobile(s: S): void {
  const { r, W, H } = s;
  let y = statusBar(s, r.chance(0.25));
  if (r.chance(0.4)) {
    put(s, T(s, '‹ 收件匣', '‹ Inbox'), 16, y + 6, 15, 'text');
    emailMessage(s, 18, y + 42, W - 36, true);
    return;
  }
  put(s, T(s, '收件匣', 'Inbox'), 18, y + 6, 22, 'text');
  put(s, T(s, '搜尋', 'Search'), 18, y + 44, 14, 'placeholder');
  y += 82;
  const rowH = 80;
  for (let i = 0; i < 11 && y + rowH < H - 70; i++) {
    putV(s, senderVal(s), 18, y, 15, { maxW: W - 110 });
    putR(s, r.chance(0.6) ? clock(r, s.lang === 'en') : dateS(r, s.lang === 'en', false), W - 16, y + 2, 12, 'text');
    putV(s, subject(s), 18, y + 22, 14, { maxW: W - 36 });
    putV(s, sentence(s, 0.2), 18, y + 44, 13, { maxW: W - 36 });
    y += rowH;
  }
  tabBar(s, [T(s, '郵件', 'Mail'), T(s, '行事曆', 'Calendar'), T(s, '聯絡人', 'Contacts'), T(s, '設定', 'Settings')]);
}

// ---------- 4. sheet_members ----------
function sheetMembers(s: S): void {
  const { r, W, H } = s;
  const en = s.lang === 'en';
  icon(s, 12, 10, 24);
  put(s, en ? `member_list_${r.pick(['q3', 'q4', 'final', 'v2'])}.xlsx` : `會員名單_2026Q${r.int(1, 4)}.xlsx`, 46, 12, 15, 'text');
  [T(s, '檔案', 'File'), T(s, '編輯', 'Edit'), T(s, '檢視', 'View'), T(s, '插入', 'Insert'), T(s, '格式', 'Format'), T(s, '資料', 'Data')].forEach((m, i) => put(s, m, 46 + i * 64, 40, 13, 'text'));
  const all: Array<{ key: string; zh: string; en: string; w: number; v: () => Val; right?: boolean }> = [
    { key: 'id', zh: '會員編號', en: 'Member ID', w: 120, v: () => V(memberNo(r), 'account') },
    { key: 'name', zh: '姓名', en: 'Name', w: 110, v: () => V(name(s), 'pii_value') },
    { key: 'phone', zh: '手機', en: 'Mobile', w: 140, v: () => V(phone(s, s.lang === 'en'), 'phone') },
    { key: 'email', zh: 'Email', en: 'Email', w: 210, v: () => V(emailFor(r, isEn(s) ? enName(r) : ''), 'email') },
    { key: 'dob', zh: '生日', en: 'DOB', w: 110, v: () => V(birthday(s, en), 'pii_value') },
    { key: 'addr', zh: '地址', en: 'Address', w: 260, v: () => V(address(s, en), 'pii_value') },
    { key: 'pts', zh: '點數', en: 'Points', w: 80, v: () => V(withCommas(r.int(0, 60000)), 'balance_labeled'), right: true },
    { key: 'spend', zh: '累計消費', en: 'Lifetime spend', w: 120, v: () => V(withCommas(r.int(300, 400000)), 'other_amount'), right: true },
    { key: 'join', zh: '加入日期', en: 'Joined', w: 100, v: () => V(dateS(r, en), 'text') },
    { key: 'tier', zh: '等級', en: 'Tier', w: 70, v: () => V(en ? r.pick(['Gold', 'Silver', 'Basic', 'VIP']) : r.pick(['金卡', '銀卡', '一般', 'VIP']), 'text') },
    { key: 'note', zh: '備註', en: 'Notes', w: 150, v: () => V(en ? r.pick(['Birthday gift sent', 'Prefers email', 'VIP client', '-', 'Returned item']) : r.pick(['已寄生日禮', '偏好 email 聯絡', 'VIP 客戶', '-', '曾退貨']), 'text') },
  ];
  const keep = all.filter((c) => c.key === 'name' || r.chance(0.72));
  const cols = keep.slice(0, 9);
  const rowNumW = 44;
  const avail = W - rowNumW - 20;
  const sum = cols.reduce((a, c) => a + c.w, 0);
  const scale = Math.min(1.6, avail / sum);
  const widths = cols.map((c) => Math.floor(c.w * scale));
  const gridTop = 104;
  const rowH = r.pick([24, 26, 30]);
  const f = rowH >= 30 ? 14 : 13;
  const budget = Math.floor((138 - 16 - 2 * cols.length) / (cols.length + 1));
  const nRows = Math.max(3, Math.min(budget, Math.floor((H - gridTop - 80) / rowH) - 1, 22));
  // 欄字母
  let cx = rowNumW;
  widths.forEach((w, i) => {
    put(s, String.fromCharCode(65 + i), cx + w / 2 - 4, gridTop, 12, 'text');
    cx += w;
  });
  // 表頭（第 1 列）
  let y = gridTop + 24;
  put(s, '1', 14, y + 4, 12, 'text');
  cx = rowNumW;
  cols.forEach((c, i) => {
    put(s, T(s, c.zh, c.en), cx + 6, y + 4, f, 'label', { maxW: (widths[i] as number) - 10 });
    cx += widths[i] as number;
  });
  y += rowH;
  const cells: Val[] = [];
  for (let ri = 0; ri < nRows && y + rowH < H - 40; ri++) {
    put(s, String(ri + 2), 14, y + 4, 12, 'text');
    cx = rowNumW;
    cols.forEach((c, i) => {
      const v = c.v();
      cells.push(v);
      const w = widths[i] as number;
      if (c.right) putVR(s, v, cx + w - 8, y + 4, f, { maxW: w - 10 });
      else putV(s, v, cx + 6, y + 4, f, { maxW: w - 10 });
      cx += w;
    });
    y += rowH;
  }
  // 公式列：顯示選取儲存格的內容（沒有標籤，依儲存格內容標註）
  const sel = cells.length ? r.pick(cells) : V('=SUM(G2:G9)', 'text');
  put(s, `${String.fromCharCode(65 + r.int(0, cols.length - 1))}${r.int(2, nRows + 1)}`, 12, 74, 13, 'text');
  put(s, 'fx', 70, 74, 13, 'text');
  putV(s, sel.inline ? sel : { text: sel.text, kind: sel.kind }, 100, 74, 13, { maxW: W - 120 });
  [T(s, '工作表1', 'Sheet1'), T(s, '名單', 'List'), T(s, '樞紐分析', 'Pivot')].forEach((t, i) => put(s, t, 20 + i * 100, H - 30, 12, 'text'));
  putR(s, T(s, `計數：${nRows}`, `Count: ${nRows}`), W - 30, H - 30, 12, 'text');
}

// ---------- 5. crm_admin ----------
function crmAdmin(s: S): void {
  const { r, W, H } = s;
  const top = appBar(s, T(s, 'ClientDesk 客戶管理', 'ClientDesk CRM'), T(s, '搜尋客戶姓名、電話…', 'Search name, phone…'));
  navList(s, [T(s, '儀表板', 'Dashboard'), T(s, '客戶', 'Customers'), T(s, '商機', 'Deals'), T(s, '工單', 'Tickets'), T(s, '報表', 'Reports'), T(s, '設定', 'Settings')], 24, top + 30, 38, 14);
  const x0 = 200;
  const panelW = W >= 1600 ? 440 : 360;
  const tableW = W - x0 - panelW - 40;
  put(s, T(s, '客戶列表', 'Customers'), x0, top + 18, 20, 'text');
  putR(s, T(s, `第 1–20 筆，共 ${r.int(120, 4000)} 筆`, `1–20 of ${withCommas(r.int(120, 4000))}`), x0 + tableW, top + 24, 12, 'text');
  const en = isEn(s);
  let cols: Col[] = [
    { h: T(s, '客戶編號', 'Customer ID'), w: 110, v: () => V(custId(r), 'account') },
    { h: T(s, '姓名', 'Name'), w: 110, v: () => V(name(s, en), 'pii_value') },
    { h: T(s, '公司', 'Company'), w: 150, v: () => V(r.pick(en ? CO_EN : CO_ZH), 'text') },
    { h: T(s, '電話', 'Phone'), w: 140, v: () => V(phone(s, en), 'phone') },
    { h: 'Email', w: 200, v: () => V(emailFor(r, en ? enName(r) : ''), 'email') },
    { h: T(s, '等級', 'Tier'), w: 70, v: () => V(r.pick(['A', 'B', 'C', 'VIP']), 'text') },
    { h: T(s, '最近聯絡', 'Last contact'), w: 100, v: () => V(dateS(r, en, false), 'text') },
    { h: T(s, '負責業務', 'Owner'), w: 100, v: () => V(name(s, en), 'pii_value') },
  ];
  if (tableW < 900) cols = cols.filter((_c, i) => i !== 2 && i !== 7);
  table(s, x0, top + 64, scaleCols(cols, tableW), r.int(7, 10), r.pick([38, 44]), 13, 13);
  // 右側客戶詳情
  const px = W - panelW - 10;
  let y = top + 18;
  const nm = name(s, en);
  put(s, nm, px, y, 20, 'pii_value');
  y += 34;
  putV(s, inl(T(s, '客戶編號', 'Customer ID'), V(custId(r), 'account')), px, y, 13);
  y += 30;
  const lw = 112;
  const fields: Array<[string, Val]> = [
    [en ? 'ID No.' : '身分證字號', V(en ? `***-**-${r.digits(4)}` : maskMiddle(fakeTwId(r), 3, 3), 'id_number')],
    [T(s, '生日', 'Birthday'), V(birthday(s, en), 'pii_value')],
    [T(s, '手機', 'Mobile'), V(phone(s, en), 'phone')],
    ['Email', V(emailFor(r, en ? nm : ''), 'email')],
    [T(s, '地址', 'Address'), V(address(s, en), 'pii_value')],
    [T(s, '信用額度', 'Credit limit'), V(money(s, r.int(5, 300) * 1000, en), 'other_amount')],
    [T(s, '可用額度', 'Available credit'), V(money(s, r.int(1, 290000), en), 'balance_labeled')],
    [T(s, '累計消費', 'Lifetime spend'), V(money(s, r.int(500, 900000), en), 'other_amount')],
    [T(s, '購物金', 'Store credit'), V(money(s, r.int(0, 3000), en), 'balance_labeled')],
    [T(s, '退款帳號', 'Refund account'), V(en ? `••••${r.digits(4)}` : fakeMaskedAccount(r), 'account')],
  ];
  for (const [l, v] of fields) {
    if (v.kind !== 'id_number' && r.chance(0.12)) continue;
    y += lv(s, l, v, px, y, 13, { labelW: lw, maxW: panelW - lw - 16 }) + 12;
  }
  y += 10;
  put(s, T(s, '活動紀錄', 'Activity'), px, y, 15, 'text');
  y += 30;
  for (let i = r.int(3, 5); i > 0 && y < H - 40; i--) {
    put(s, dateS(r, en), px, y, 12, 'text');
    const act = r.pick<() => Val>([
      () => V(en ? `Order ${orderNo(r)} created` : `建立訂單 ${orderNo(r)}`, 'text'),
      () => V(en ? 'Called customer, no answer' : '致電客戶，未接', 'text'),
      () => V(en ? `Assigned to ${enName(r)}` : `指派給 ${fakeName(r)}`, 'pii_value', true),
      () => V(en ? `Invoice ${invoiceNo(r)} sent` : `寄出發票 ${invoiceNo(r)}`, 'text'),
      () => V(en ? `Updated phone to ${usPhone(r)}` : `電話更新為 ${fakeMobile(r)}`, 'phone', true),
    ])();
    putV(s, act, px + 110, y, 12, { maxW: panelW - 120 });
    y += 26;
  }
}

// ---------- 6. helpdesk_ticket ----------
function helpdesk(s: S): void {
  const { r, W, H } = s;
  const top = appBar(s, T(s, '客服工作台', 'Support Desk'), T(s, '搜尋工單', 'Search tickets'));
  navList(s, [T(s, '我的工單', 'My tickets'), T(s, '未指派', 'Unassigned'), T(s, '全部未結', 'All open'), T(s, '已解決', 'Solved'), T(s, '暫停中', 'On hold')], 24, top + 30, 34, 14, true);
  const x0 = 220;
  const sideW = W >= 1600 ? 380 : 320;
  const w = W - x0 - sideW - 50;
  const en = s.lang === 'en' ? true : s.lang === 'zh' ? false : r.chance(0.5);
  let y = top + 18;
  const tk = ticketNo(r);
  put(s, tk, x0, y, 14, 'text');
  put(s, r.pick(en ? ['Open', 'Pending', 'In progress'] : ['處理中', '待回覆', '新建立']), x0 + 110, y, 12, 'text');
  put(s, r.pick(en ? ['Priority: High', 'Priority: Normal'] : ['優先：高', '優先：一般']), x0 + 210, y, 12, 'text');
  y += 28;
  putV(s, r.chance(0.5) ? V(en ? `Refund for order ${orderNo(r)}` : `訂單 ${orderNo(r)} 退款問題`, 'text') : r.chance(0.5) ? V(en ? 'Cannot log in to my account' : '無法登入帳號', 'text') : V(en ? 'Wrong shipping address' : '收件地址填錯', 'text'), x0, y, 20, { maxW: w });
  y += 34;
  put(s, en ? `Created ${dateS(r, true)} ${clock(r, true)} via email` : `${dateS(r, false)} ${clock(r, false)} 透過 email 建立`, x0, y, 12, 'text');
  y += 34;
  const cust = person(s, en);
  const agentName = name(s, en);
  for (let m = 0; m < r.int(3, 5) && y < H - 160; m++) {
    const isCust = m % 2 === 0;
    const internal = !isCust && r.chance(0.25);
    put(s, isCust ? cust.name : agentName, x0, y, 14, 'pii_value');
    put(s, internal ? (en ? 'Internal note' : '內部備註') : isCust ? (en ? 'Customer' : '客戶') : en ? 'Agent' : '客服', x0 + 150, y + 1, 12, 'text');
    putR(s, `${dateS(r, en, false)} ${clock(r, en)}`, x0 + w, y + 1, 12, 'text');
    y += 28;
    for (let i = r.int(2, 4); i > 0; i--) {
      const v = isCust ? sentence(s, 0.35, en) : r.chance(0.25) ? V(en ? `You can also call ${tollFree(r, true)}` : `也可撥打客服專線 ${tollFree(r, false)}`, 'text') : internal ? sentence(s, 0.3, en) : keepSentence(s, en);
      putV(s, v, x0 + 12, y, 14, { maxW: w - 12 });
      y += 24;
    }
    y += 16;
  }
  put(s, en ? 'Type your reply…' : '輸入回覆內容…', x0 + 12, Math.min(y + 10, H - 60), 14, 'placeholder');
  // 右側申請人資訊
  const px = W - sideW - 10;
  let py = top + 18;
  put(s, en ? 'Requester' : '申請人', px, py, 15, 'text');
  py += 32;
  const rf: Array<[string, Val]> = [
    [en ? 'Name' : '姓名', V(cust.name, 'pii_value')],
    ['Email', V(cust.email, 'email')],
    [en ? 'Phone' : '電話', V(cust.mobile, 'phone')],
    [en ? 'Member ID' : '會員編號', V(memberNo(r), 'account')],
    [en ? 'Organization' : '公司', V(cust.company, 'text')],
  ];
  for (const [l, v] of rf) py += lv(s, l, v, px, py, 13, { below: true, maxW: sideW - 20 }) + 14;
  put(s, en ? `Tickets: ${r.int(1, 12)}` : `歷史工單：${r.int(1, 12)}`, px, py, 12, 'text');
  py += 34;
  put(s, en ? 'Related orders' : '相關訂單', px, py, 15, 'text');
  py += 30;
  for (let i = r.int(2, 3); i > 0; i--) {
    put(s, orderNo(r), px, py, 12, 'text');
    putR(s, money(s, r.int(100, 20000), en), px + sideW - 30, py, 12, 'other_amount');
    put(s, r.pick(en ? ['Delivered', 'Refunded', 'Shipped'] : ['已送達', '已退款', '已出貨']), px, py + 18, 11, 'text');
    py += 44;
  }
}

// ---------- 7. chat_group (desktop) ----------
function chatGroup(s: S): void {
  const { r, W, H } = s;
  const top = appBar(s, T(s, 'ChatNest 聊聊', 'ChatNest'), T(s, '搜尋', 'Search'), false);
  const en = isEn(s);
  put(s, T(s, '群組', 'Channels'), 24, top + 10, 12, 'label');
  let y = top + 36;
  const groups = en ? ['# general', '# design', '# sales-north', '# random', '# release'] : ['# 全體公告', '# 設計組', '# 業務北區', '# 閒聊', '# 版本發佈'];
  const curGroup = r.pick(groups);
  for (const g of groups) {
    put(s, g, 28, y, 14, 'text');
    y += 28;
  }
  put(s, T(s, '私訊', 'Direct messages'), 24, y + 12, 12, 'label');
  y += 40;
  for (let i = r.int(3, 6); i > 0 && y < H - 30; i--) {
    put(s, name(s, en), 28, y, 14, 'pii_value', { maxW: 180 });
    if (r.chance(0.4)) put(s, String(r.int(1, 9)), 210, y + 1, 12, 'text');
    y += 28;
  }
  const mx = 260;
  const memberW = W >= 1600 && r.chance(0.6) ? 260 : 0;
  const mw = W - mx - memberW - 40;
  put(s, curGroup, mx, top + 10, 18, 'text');
  put(s, T(s, `${r.int(5, 40)} 位成員`, `${r.int(5, 40)} members`), mx + 220, top + 14, 12, 'text');
  y = top + 56;
  put(s, en ? 'Today' : '今天', mx + mw / 2 - 20, y, 12, 'text');
  y += 30;
  const people = Array.from({ length: 5 }, () => name(s, en));
  for (let i = 0; i < 16 && y < H - 110; i++) {
    if (r.chance(0.08)) {
      put(s, en ? `${r.pick(people)} joined the channel` : `${r.pick(people)} 已加入群組`, mx + 40, y, 12, 'pii_value', { inline: true });
      y += 28;
      continue;
    }
    const who = r.pick(people);
    const nb = put(s, who, mx + 44, y, 14, 'pii_value');
    put(s, clock(r, en), mx + 44 + (nb ? nb.rect.w + 10 : 100), y + 2, 11, 'text');
    icon(s, mx, y, 32);
    y += 22;
    for (let k = r.chance(0.3) ? 2 : 1; k > 0; k--) {
      putV(s, sentence(s, 0.2, en), mx + 44, y, 14, { maxW: mw - 44 });
      y += 22;
    }
    y += 10;
  }
  put(s, en ? `Message ${curGroup}` : `傳訊息到 ${curGroup}`, mx + 12, H - 56, 14, 'placeholder');
  if (memberW) {
    const px = W - memberW;
    put(s, T(s, '成員', 'Members'), px, top + 10, 15, 'text');
    let py = top + 44;
    for (const p of people) {
      put(s, p, px, py, 13, 'pii_value', { maxW: memberW - 20 });
      put(s, r.pick(en ? ['Active', 'Away', 'In a meeting'] : ['上線中', '離開', '會議中']), px, py + 18, 11, 'text');
      py += 46;
    }
  }
}

// ---------- 8. chat_dm (mobile) ----------
function chatDm(s: S): void {
  const { r, W, H } = s;
  const en = isEn(s);
  let y = statusBar(s, r.chance(0.2));
  put(s, '‹', 12, y + 6, 20, 'text');
  const peer = name(s, en);
  put(s, peer, 44, y + 4, 17, 'pii_value');
  put(s, en ? 'Active now' : '上線中', 44, y + 28, 11, 'text');
  icon(s, W - 44, y + 6, 26);
  y += 62;
  put(s, dateS(r, en, false), W / 2 - 20, y, 11, 'text');
  y += 26;
  const maxB = W - 110;
  while (y < H - 120) {
    const mine = r.chance(0.5);
    const lines = r.chance(0.25) ? 2 : 1;
    if (r.chance(0.12)) {
      // 轉帳卡片
      const amt = r.int(1, 60) * 100;
      const x = mine ? W - 230 : 60;
      put(s, en ? 'Transfer' : '轉帳', x, y, 12, 'text');
      put(s, en ? `$${amt}.00` : `NT$ ${withCommas(amt)}`, x, y + 18, 18, 'other_amount');
      put(s, en ? `To ${mine ? peer : 'you'}` : `給 ${mine ? peer : '你'}`, x, y + 44, 12, mine ? 'pii_value' : 'text', mine ? { inline: true } : {});
      y += 76;
      continue;
    }
    for (let k = 0; k < lines; k++) {
      const v = sentence(s, 0.25, en);
      const w = Math.min(textWidth(v.text, 15), maxB);
      if (mine) putV(s, v, W - 26 - w, y, 15, { maxW: maxB });
      else putV(s, v, 60, y, 15, { maxW: maxB });
      y += 24;
    }
    const t = clock(r, en);
    if (mine) putR(s, `${en ? 'Read ' : '已讀 '}${t}`, W - 26, y, 11, 'text');
    else put(s, t, 60, y, 11, 'text');
    y += 30;
  }
  put(s, en ? 'Aa' : '輸入訊息', 56, H - 44, 15, 'placeholder');
}

// ---------- 9. calendar_invite ----------
function calendar(s: S): void {
  const { r, W, H } = s;
  const en = s.lang === 'en';
  const top = appBar(s, T(s, '行事曆', 'Calendar'), undefined);
  put(s, T(s, '今天', 'Today'), 24, top + 6, 14, 'text');
  put(s, en ? 'December 2026' : '2026 年 12 月', 110, top + 4, 20, 'text');
  [T(s, '日', 'Day'), T(s, '週', 'Week'), T(s, '月', 'Month')].forEach((t, i) => put(s, t, W - 560 + i * 60, top + 6, 13, 'text'));
  const panelW = W >= 1600 ? 460 : 400;
  const gx = 80;
  const gw = W - panelW - gx - 30;
  const dayW = gw / 5;
  const days = en ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] : ['週一', '週二', '週三', '週四', '週五'];
  days.forEach((d, i) => put(s, `${d} ${14 + i}`, gx + i * dayW + 8, top + 48, 13, 'text'));
  const hourH = Math.max(44, Math.floor((H - top - 110) / 10));
  for (let h = 0; h < 10; h++) put(s, en ? `${((h + 8 + 11) % 12) + 1} ${h + 8 < 12 ? 'AM' : 'PM'}` : `${h + 8}:00`, 14, top + 80 + h * hourH, 11, 'text');
  const evts: Array<() => Val> = [
    () => V(en ? 'Weekly sync' : '週會', 'text'),
    () => V(en ? 'Sprint planning' : '衝刺規劃', 'text'),
    () => V(en ? `1:1 with ${enName(r)}` : `與 ${fakeName(r)} 1:1`, 'pii_value', true),
    () => V(en ? `${enName(r)}'s birthday` : `${fakeName(r)} 生日`, 'pii_value', true),
    () => V(en ? 'Client demo' : '客戶展示', 'text'),
    () => V(en ? 'Lunch' : '午餐', 'text'),
    () => V(en ? 'Design review' : '設計審查', 'text'),
    () => V(en ? `Interview: ${enName(r)}` : `面試：${fakeName(r)}`, 'pii_value', true),
  ];
  const used = new Set<string>();
  for (let i = r.int(6, 11); i > 0; i--) {
    const d = r.int(0, 4);
    const h = r.int(0, 8);
    const k = `${d}-${h}`;
    if (used.has(k)) continue;
    used.add(k);
    const ex = gx + d * dayW + 6;
    const ey = top + 80 + h * hourH + 4;
    putV(s, r.pick(evts)(), ex, ey, 12, { maxW: dayW - 12 });
    put(s, `${h + 8}:${r.pick(['00', '30'])}`, ex, ey + 17, 11, 'text');
  }
  // 事件詳情
  const px = W - panelW;
  const pw = panelW - 30;
  let y = top + 48;
  put(s, r.pick(en ? ['Q1 roadmap review', 'Vendor kickoff', 'Budget alignment'] : ['Q1 產品路線圖', '廠商啟動會議', '預算對齊會議']), px, y, 20, 'text', { maxW: pw });
  y += 36;
  put(s, en ? `Thu, Dec 17 · 2:00 – 3:00 PM` : `12 月 17 日（四）下午 2:00 – 3:00`, px, y, 13, 'text');
  y += 30;
  y += lv(s, en ? 'Location' : '地點', V(en ? r.pick(['Room 3B', 'Online', 'Main lobby']) : r.pick(['3F 會議室 B', '線上會議', '大廳']), 'text'), px, y, 13, { labelW: 96 }) + 12;
  y += lv(s, en ? 'Organizer' : '主辦人', V(name(s, en), 'pii_value'), px, y, 13, { labelW: 96 }) + 18;
  const mid = `${r.digits(3)} ${r.digits(4)} ${r.digits(4)}`;
  const code = r.chance(0.5) ? r.digits(6) : alnum(r, 6, 'abcdefghjkmnpqrstuvwxyz23456789');
  put(s, en ? 'Join online meeting' : '加入線上會議', px, y, 14, 'text');
  y += 26;
  putV(s, r.chance(0.35) ? V(`https://meet.example.com/j/${mid.replace(/ /g, '')}?pwd=${code}`, 'password', true) : V(`https://meet.example.com/j/${mid.replace(/ /g, '')}`, 'text'), px, y, 12, { maxW: pw });
  y += 26;
  y += lv(s, en ? 'Meeting ID' : '會議 ID', V(mid, 'text'), px, y, 13, { labelW: 96 }) + 10;
  y += lv(s, en ? 'Passcode' : '密碼', V(code, 'password'), px, y, 13, { labelW: 96 }) + 10;
  if (r.chance(0.6)) {
    const toll = r.chance(0.5);
    y += lv(s, en ? 'Dial-in' : '電話撥入', V(toll ? tollFree(r, en) : en ? usPhone(r) : fakeLandline(r), toll ? 'text' : 'phone'), px, y, 13, { labelW: 96 }) + 18;
  }
  const n = r.int(3, 7);
  put(s, en ? `Guests (${n})` : `參與者（${n}）`, px, y, 14, 'text');
  y += 28;
  for (let i = 0; i < n && y < H - 60; i++) {
    const p = person(s, en);
    const mode = r.int(0, 2);
    if (mode === 0) put(s, p.name, px + 8, y, 13, 'pii_value');
    else if (mode === 1) put(s, p.email, px + 8, y, 13, 'email', { maxW: pw - 110 });
    else put(s, `${p.name} <${p.email}>`, px + 8, y, 13, 'email', { maxW: pw - 110 });
    putR(s, r.pick(en ? ['Accepted', 'Maybe', 'Awaiting'] : ['已接受', '暫定', '未回覆']), px + pw, y, 12, 'text');
    y += 26;
  }
  if (y < H - 60) put(s, en ? 'Agenda: review last quarter, confirm budget' : '議程：回顧上季、確認預算', px, y + 10, 13, 'text', { maxW: pw });
}

// ---------- 10. ewallet_home (mobile) ----------
function walletHome(s: S): void {
  const { r, W, H } = s;
  const en = s.lang === 'en';
  let y = statusBar(s, r.chance(0.2));
  icon(s, 18, y + 4, 28);
  put(s, r.pick(WALLET_APPS), 54, y + 8, 18, 'text');
  y += 46;
  const nm = name(s, en);
  putV(s, V(en ? r.pick([`Hi, ${nm}`, `Good morning, ${nm}`]) : r.pick([`Hi，${nm}`, `${nm} 您好`, `早安，${nm}`]), 'pii_value', true), 20, y, 15);
  y += 36;
  const bal = r.chance(0.3) ? r.int(0, 999) + r.int(0, 99) / 100 : r.int(1000, 250000);
  const balT = en ? `$${withCommas(bal, 2)}` : fmtAmount(r, Math.round(bal), r.pick<AmountStyle>(['ntd_prefix', 'dollar', 'plain']), 0);
  const st = r.int(0, 2);
  if (st === 0) {
    put(s, T(s, '錢包餘額', 'Wallet balance'), 24, y, 13, 'label');
    put(s, balT, 24, y + 22, r.int(28, 36), 'balance_labeled');
  } else if (st === 1) {
    put(s, balT, 24, y + 10, r.int(30, 38), 'balance_unlabeled');
    put(s, T(s, '查看明細 ›', 'Details ›'), W - 110, y + 22, 12, 'text');
  } else {
    putV(s, inl(T(s, '餘額', 'Balance'), V(balT, 'balance_labeled')), 24, y + 14, 20);
  }
  y += 72;
  const half = W / 2;
  lv(s, T(s, '點數', 'Points'), V(withCommas(r.int(0, 30000)), 'balance_labeled'), 24, y, 12, { below: true, valueFont: 17 });
  lv(s, T(s, '購物金', 'Credits'), V(en ? `$${withCommas(r.int(0, 300), 2)}` : `NT$ ${r.int(0, 3000)}`, 'balance_labeled'), half + 8, y, 12, { below: true, valueFont: 17 });
  y += 60;
  if (r.chance(0.35)) {
    // 綁定的電子票證卡片：小字金額沒有標籤，最可能是卡片餘額但無法確定 → balance_unlabeled + optional
    put(s, T(s, '綁定卡片', 'Linked card'), 24, y, 12, 'text');
    put(s, en ? `$${withCommas(r.int(0, 300), 2)}` : `$${r.int(0, 3000)}`, W - 110, y, 13, 'balance_unlabeled', { optional: true });
    y += 30;
  }
  const acts = [T(s, '付款', 'Pay'), T(s, '收款', 'Receive'), T(s, '轉帳', 'Transfer'), T(s, '儲值', 'Top up')];
  const step = (W - 24) / 4;
  acts.forEach((a, i) => {
    icon(s, 12 + step * i + step / 2 - 16, y, 32);
    put(s, a, 12 + step * i + step / 2 - textWidth(a, 12) / 2, y + 38, 12, 'text');
  });
  y += 70;
  put(s, r.pick(en ? ['Weekend bonus: 5% back', 'Invite friends, get $5'] : ['週末加碼 5% 回饋', '邀請好友送 50 點']), 20, y, 13, 'text', { maxW: W - 40 });
  y += 34;
  put(s, T(s, '最近交易', 'Recent activity'), 20, y, 15, 'text');
  putR(s, T(s, '查看全部', 'See all'), W - 20, y + 2, 12, 'text');
  y += 34;
  while (y < H - 120) {
    const e = isEn(s) || en;
    const n = r.int(30, 8000);
    const item = r.pick<() => [Val, number]>([
      () => [V(e ? `Sent to ${enName(r)}` : `轉帳給 ${fakeName(r)}`, 'pii_value', true), -n],
      () => [V(e ? `Received from ${enName(r)}` : `收到 ${fakeName(r)} 的轉帳`, 'pii_value', true), n],
      () => [V(r.pick(e ? MERCH_EN : MERCH_ZH), 'text'), -r.int(30, 900)],
      () => [V(e ? `Top-up from ••••${r.digits(4)}` : `儲值 尾號 ${r.digits(4)}`, 'account', true), r.int(5, 50) * 100],
      () => [V(e ? `Refund · ${orderNo(r)}` : `退款 ${orderNo(r)}`, 'text'), r.int(100, 3000)],
      () => [V(e ? 'Utility bill' : '繳費 電費帳單', 'text'), -r.int(300, 3000)],
    ])();
    putV(s, item[0], 20, y, 14, { maxW: W - 150 });
    put(s, `${dateS(r, e, false)} ${clock(r, e)}`, 20, y + 22, 11, 'text');
    putR(s, signed(s, item[1], e), W - 20, y + 4, 14, 'other_amount');
    y += 54;
  }
  tabBar(s, [T(s, '首頁', 'Home'), T(s, '優惠', 'Deals'), T(s, '掃碼', 'Scan'), T(s, '帳單', 'Bills'), T(s, '我的', 'Me')]);
}

// ---------- 11. ewallet_qrpay (mobile) ----------
function walletPay(s: S): void {
  const { r, W, H } = s;
  const en = s.lang === 'en';
  let y = statusBar(s, false);
  put(s, T(s, '付款', 'Pay'), W / 2 - 18, y + 6, 17, 'text');
  y += 44;
  [T(s, '付款碼', 'Pay code'), T(s, '掃描', 'Scan'), T(s, '收款碼', 'Receive')].forEach((t, i) => put(s, t, 24 + i * ((W - 48) / 3), y, 14, 'text'));
  y += 40;
  y += 70; // 條碼區
  put(s, `${r.digits(4)} ${r.digits(4)} ${r.digits(4)} ${r.digits(4)} ${r.digits(2)}`, 40, y, 16, 'password', { maxW: W - 80 });
  y += 30;
  y += 180; // QR 區
  put(s, T(s, '每 60 秒自動更新', 'Refreshes every 60s'), W / 2 - 70, y, 12, 'text');
  put(s, `00:${pad(r.int(5, 59))}`, W - 70, y, 12, 'text');
  y += 34;
  put(s, T(s, '付款方式', 'Pay with'), 20, y, 12, 'label');
  put(s, T(s, '切換', 'Change'), W - 60, y, 12, 'text');
  y += 22;
  const pm = r.int(0, 2);
  const app = r.pick(WALLET_APPS);
  if (pm === 0) put(s, en ? `Credit card ${fakeMaskedCard(r).replace('末四碼', 'ending')}` : `信用卡 ${fakeMaskedCard(r)}`, 20, y, 15, 'card', { maxW: W - 40 });
  else if (pm === 1) putV(s, inl(en ? `${app} balance` : `${app}餘額`, V(en ? `$${withCommas(r.int(0, 900), 2)}` : `NT$ ${withCommas(r.int(0, 20000))}`, 'balance_labeled'), ' '), 20, y, 15, { maxW: W - 40 });
  else put(s, en ? `Bank account ••••${r.digits(4)}` : `銀行帳戶 尾號 ${r.digits(4)}`, 20, y, 15, 'account', { inline: true });
  y += 38;
  putV(s, inl(T(s, '可折抵點數', 'Points available'), V(withCommas(r.int(0, 5000)), 'balance_labeled')), 20, y, 13);
  y += 34;
  y += lv(s, T(s, '手機條碼', 'Carrier code'), V(carrier(r), 'account'), 20, y, 13, { labelW: 110 }) + 16;
  y += lv(s, T(s, '會員卡號', 'Member card'), V(memberNo(r), 'account'), 20, y, 13, { labelW: 110 }) + 16;
  put(s, T(s, '請出示給店員掃描', 'Show this code to the cashier'), 20, y, 12, 'text');
  y += 28;
  putV(s, inl(T(s, '上次付款', 'Last payment'), V(`${r.pick(en ? MERCH_EN : MERCH_ZH)} ${en ? '$' + withCommas(r.int(2, 90), 2) : 'NT$ ' + r.int(30, 900)}`, 'text')), 20, y, 12, { maxW: W - 40 });
  if (y < H - 100) put(s, en ? `Help: ${tollFree(r, true)}` : `客服專線 ${tollFree(r, false)}`, 20, y + 28, 12, 'text');
  tabBar(s, [T(s, '首頁', 'Home'), T(s, '優惠', 'Deals'), T(s, '付款', 'Pay'), T(s, '帳單', 'Bills'), T(s, '我的', 'Me')]);
}

// ---------- 12. crypto_wallet ----------
function crypto(s: S): void {
  const { r, W, H } = s;
  const en = s.lang !== 'zh';
  const top = appBar(s, 'Corvid Exchange', undefined, false);
  [T(s, '市場', 'Markets'), T(s, '交易', 'Trade'), T(s, '合約', 'Futures'), T(s, '理財', 'Earn'), T(s, '錢包', 'Wallet')].forEach((t, i) => put(s, t, 280 + i * 90, 20, 14, 'text'));
  putR(s, `UID ${r.digits(8)}`, W - 30, 10, 12, 'account', { inline: true });
  putR(s, maskEmail(emailFor(r, enName(r))), W - 30, 30, 12, 'email');
  navList(s, [T(s, '總覽', 'Overview'), T(s, '現貨', 'Spot'), T(s, '資金', 'Funding'), T(s, '理財', 'Earn'), T(s, '歷史紀錄', 'History')], 24, top + 30, 36, 14);
  const x0 = 200;
  const rightW = Math.min(460, Math.round(W * 0.28));
  const lw = W - x0 - rightW - 50;
  let y = top + 20;
  const heroLabeled = r.chance(0.65);
  if (heroLabeled) put(s, T(s, '預估總資產', 'Estimated Balance'), x0, y, 13, 'label');
  const btc = r.int(1, 400000) / 100000;
  const usdTot = Math.round(btc * r.int(60000, 98000) * 100) / 100;
  const heroKind: TruthKind = heroLabeled ? 'balance_labeled' : 'balance_unlabeled';
  put(s, `${withCommas(btc, 5)} BTC`, x0, y + 24, r.int(26, 32), heroKind);
  put(s, `≈ $${withCommas(usdTot, 2)}`, x0, y + 64, 15, heroKind);
  lv(s, T(s, '今日損益', "Today's PnL"), V(`${r.chance(0.5) ? '+' : '-'}$${withCommas(r.int(1, 90000) / 100, 2)} (${(r.int(1, 900) / 100).toFixed(2)}%)`, 'other_amount'), x0 + 360, y + 30, 13, { below: true });
  [T(s, '儲值', 'Deposit'), T(s, '提領', 'Withdraw'), T(s, '劃轉', 'Transfer')].forEach((t, i) => put(s, t, x0 + lw - 300 + i * 100, y + 30, 14, 'text'));
  y += 110;
  const coins: string[] = [];
  for (const c of COINS) if (coins.length < 6 && (c === 'BTC' || c === 'ETH' || r.chance(0.5))) coins.push(c);
  const cols: Col[] = [
    { h: T(s, '幣種', 'Coin'), w: 90, v: () => V('', 'text') },
    { h: T(s, '總額', 'Total'), w: 140, v: () => V(withCommas(r.int(1, 500000) / 10000, 4), 'balance_labeled'), right: true },
    { h: T(s, '可用', 'Available'), w: 140, v: () => V(withCommas(r.int(1, 400000) / 10000, 4), 'balance_labeled'), right: true },
    { h: T(s, '凍結', 'In Order'), w: 120, v: () => V(withCommas(r.int(0, 90000) / 10000, 4), 'balance_labeled'), right: true },
    { h: T(s, '估值 (USD)', 'USD Value'), w: 140, v: () => V(`$${withCommas(r.int(1, 9000000) / 100, 2)}`, 'balance_labeled'), right: true },
    { h: T(s, '操作', 'Action'), w: 90, v: () => V(T(s, '交易', 'Trade'), 'text') },
  ];
  let ci = 0;
  const cc = cols[0] as Col;
  cc.v = () => V(coins[ci++ % coins.length] as string, 'text');
  y = table(s, x0, y, scaleCols(cols, lw), coins.length, 38, 13, 12);
  y += 24;
  if (y < H - 120) {
    put(s, T(s, '最近紀錄', 'Recent transactions'), x0, y, 15, 'text');
    y = table(s, x0, y + 30, scaleCols([
      { h: T(s, '時間', 'Time'), w: 140, v: () => V(`${dateS(r, en, false)} ${clock(r, en)}`, 'text') },
      { h: T(s, '類型', 'Type'), w: 100, v: () => V(r.pick(en ? ['Deposit', 'Withdraw', 'Buy', 'Sell'] : ['儲值', '提領', '買入', '賣出']), 'text') },
      { h: T(s, '數量', 'Amount'), w: 140, v: () => V(`${withCommas(r.int(1, 900000) / 10000, 4)} ${r.pick(COINS)}`, 'other_amount'), right: true },
      { h: T(s, '狀態', 'Status'), w: 100, v: () => V(r.pick(en ? ['Completed', 'Pending'] : ['完成', '處理中']), 'text') },
      { h: 'TxID', w: 150, v: () => V(txid(r), 'text') },
    ], lw), r.int(2, 4), 34, 12, 12);
  }
  // 右欄：行情 + 儲值地址
  const px = W - rightW - 20;
  let py = top + 20;
  put(s, T(s, '行情', 'Markets'), px, py, 15, 'text');
  py = table(s, px, py + 30, scaleCols([
    { h: T(s, '交易對', 'Pair'), w: 110, v: () => V(`${r.pick(COINS)}/USD`, 'text') },
    { h: T(s, '最新價', 'Last Price'), w: 120, v: () => V(withCommas(r.int(1, 9800000) / 100, 2), 'other_amount'), right: true },
    { h: T(s, '24h 漲跌', '24h Change'), w: 90, v: () => V(`${r.chance(0.5) ? '+' : '-'}${(r.int(1, 1500) / 100).toFixed(2)}%`, 'text'), right: true },
  ], rightW), r.int(6, 8), 30, 12, 12);
  py += 24;
  if (py < H - 160) {
    put(s, T(s, '儲值地址', 'Deposit Address'), px, py, 13, 'label');
    put(s, cryptoAddr(r), px, py + 24, 12, 'account', { maxW: rightW - 60 });
    put(s, T(s, '複製', 'Copy'), px + rightW - 44, py + 24, 12, 'text');
    put(s, T(s, '網路：BTC', 'Network: BTC'), px, py + 50, 12, 'text');
    put(s, en ? 'Minimum deposit 0.0001 BTC' : '最低儲值 0.0001 BTC', px, py + 72, 12, 'other_amount');
    put(s, en ? 'Withdrawal fee 0.0005 BTC' : '提領手續費 0.0005 BTC', px, py + 94, 12, 'other_amount');
  }
}

// ---------- 13. broker_en ----------
function broker(s: S): void {
  const { r, W, H } = s;
  const top = appBar(s, 'Tidewell Securities', T(s, '搜尋代號', 'Search symbol'));
  putV(s, inl(T(s, '帳戶', 'Account'), V(r.chance(0.5) ? fakeBrokerAccount(r) : `••••${r.digits(4)}`, 'account'), ' '), W - 520, 19, 13, { maxW: 220 });
  const x0 = 24;
  const rightW = Math.min(480, Math.round(W * 0.3));
  const lw = W - rightW - 70;
  let y = top + 20;
  const nl = r.int(5000, 3000000);
  const cards: Array<[string, Val]> = [
    [T(s, '總資產', 'Net Liquidation'), V(`$${withCommas(nl, 2)}`, 'balance_labeled')],
    [T(s, '購買力', 'Buying Power'), V(`$${withCommas(r.int(0, nl * 2), 2)}`, 'balance_labeled')],
    [T(s, '現金', 'Cash'), V(`$${withCommas(r.int(0, nl), 2)}`, 'balance_labeled')],
    [T(s, '今日損益', "Day's P&L"), V(`${r.chance(0.5) ? '+' : '-'}$${withCommas(r.int(1, 900000) / 100, 2)}`, 'other_amount')],
    [T(s, '未實現損益', 'Unrealized P&L'), V(`${r.chance(0.5) ? '+' : '-'}$${withCommas(r.int(1, 900000) / 100, 2)}`, 'other_amount')],
  ];
  const cw = lw / cards.length;
  cards.forEach(([l, v], i) => lv(s, l, v, x0 + i * cw, y, 12, { below: true, valueFont: r.int(17, 22), maxW: cw - 16 }));
  y += 80;
  put(s, T(s, '持倉', 'Positions'), x0, y, 16, 'text');
  y = table(s, x0, y + 32, scaleCols([
    { h: T(s, '代號', 'Symbol'), w: 90, v: () => V(r.pick(TICKERS), 'text') },
    { h: T(s, '股數', 'Qty'), w: 70, v: () => V(String(r.int(1, 900)), 'text'), right: true },
    { h: T(s, '平均成本', 'Avg Cost'), w: 100, v: () => V(withCommas(r.int(100, 90000) / 100, 2), 'other_amount'), right: true },
    { h: T(s, '現價', 'Last'), w: 100, v: () => V(withCommas(r.int(100, 90000) / 100, 2), 'other_amount'), right: true },
    { h: T(s, '市值', 'Market Value'), w: 130, v: () => V(`$${withCommas(r.int(100, 9000000) / 100, 2)}`, 'balance_labeled'), right: true },
    { h: T(s, '未實現損益', 'Unrealized P&L'), w: 130, v: () => V(`${r.chance(0.5) ? '+' : '-'}${withCommas(r.int(1, 900000) / 100, 2)}`, 'other_amount'), right: true },
  ], lw), r.int(4, 7), 36, 13, 12);
  y += 26;
  if (y < H - 140) {
    put(s, T(s, '委託', 'Orders'), x0, y, 16, 'text');
    table(s, x0, y + 32, scaleCols([
      { h: T(s, '委託編號', 'Order ID'), w: 120, v: () => V(String(r.int(10000000, 99999999)), 'text') },
      { h: T(s, '代號', 'Symbol'), w: 80, v: () => V(r.pick(TICKERS), 'text') },
      { h: T(s, '買賣', 'Side'), w: 60, v: () => V(r.pick(['Buy', 'Sell']), 'text') },
      { h: T(s, '數量', 'Qty'), w: 60, v: () => V(String(r.int(1, 500)), 'text'), right: true },
      { h: T(s, '委託價', 'Limit'), w: 90, v: () => V(withCommas(r.int(100, 90000) / 100, 2), 'other_amount'), right: true },
      { h: T(s, '狀態', 'Status'), w: 100, v: () => V(r.pick(['Working', 'Filled', 'Cancelled']), 'text') },
    ], lw), r.int(2, 3), 32, 12, 12);
  }
  // 右欄：自選報價 + 下單
  const px = W - rightW - 24;
  let py = top + 20;
  put(s, T(s, '自選股', 'Watchlist'), px, py, 16, 'text');
  py = table(s, px, py + 30, scaleCols([
    { h: T(s, '代號', 'Symbol'), w: 80, v: () => V(r.pick(TICKERS), 'text') },
    { h: T(s, '成交', 'Last'), w: 90, v: () => V(withCommas(r.int(100, 90000) / 100, 2), 'other_amount'), right: true },
    { h: T(s, '漲跌', 'Chg'), w: 70, v: () => V(`${r.chance(0.5) ? '+' : '-'}${(r.int(1, 900) / 100).toFixed(2)}`, 'other_amount'), right: true },
    { h: '%', w: 70, v: () => V(`${r.chance(0.5) ? '+' : '-'}${(r.int(1, 900) / 100).toFixed(2)}%`, 'text'), right: true },
  ], rightW), r.int(5, 8), 28, 12, 12);
  py += 20;
  if (py < H - 200) {
    const sym = r.pick(TICKERS);
    put(s, `${T(s, '下單', 'Order Ticket')} · ${sym}`, px, py, 15, 'text');
    py += 30;
    const bid = r.int(1000, 90000) / 100;
    put(s, `Bid ${bid.toFixed(2)} × ${r.int(1, 9)}00`, px, py, 12, 'other_amount');
    put(s, `Ask ${(bid + 0.03).toFixed(2)} × ${r.int(1, 9)}00`, px + rightW / 2, py, 12, 'other_amount');
    py += 28;
    py += lv(s, T(s, '數量', 'Quantity'), V(String(r.int(1, 50) * 10), 'text'), px, py, 13, { labelW: 130 }) + 12;
    py += lv(s, T(s, '委託類型', 'Order Type'), V(r.pick(['Limit', 'Market']), 'text'), px, py, 13, { labelW: 130 }) + 12;
    py += lv(s, T(s, '限價', 'Limit Price'), V(bid.toFixed(2), 'other_amount'), px, py, 13, { labelW: 130 }) + 12;
    py += lv(s, T(s, '預估金額', 'Est. Cost'), V(`$${withCommas(bid * r.int(1, 50) * 10, 2)}`, 'other_amount'), px, py, 13, { labelW: 130 }) + 12;
    lv(s, T(s, '手續費', 'Commission'), V('$0.00', 'other_amount'), px, py, 13, { labelW: 130 });
  }
}

// ---------- 14. forex_terminal ----------
function forex(s: S): void {
  const { r, W, H } = s;
  [T(s, '檔案', 'File'), T(s, '檢視', 'View'), T(s, '插入', 'Insert'), T(s, '圖表', 'Charts'), T(s, '工具', 'Tools'), T(s, '視窗', 'Window'), T(s, '說明', 'Help')].forEach((t, i) => put(s, t, 12 + i * 64, 8, 13, 'text'));
  icon(s, W - 40, 6, 22);
  const mwW = 300;
  let y = 44;
  put(s, T(s, '報價視窗', 'Market Watch'), 12, y, 13, 'text');
  const pairs = [...FX].slice(0, r.int(6, 9));
  let pi = 0;
  y = table(s, 12, y + 26, [
    { h: T(s, '商品', 'Symbol'), w: 100, v: () => V(pairs[pi++ % pairs.length] as string, 'text') },
    { h: T(s, '買價', 'Bid'), w: 95, v: () => V((r.int(50000, 200000) / 100000).toFixed(5), 'other_amount'), right: true },
    { h: T(s, '賣價', 'Ask'), w: 95, v: () => V((r.int(50000, 200000) / 100000).toFixed(5), 'other_amount'), right: true },
  ], pairs.length, 24, 12, 12);
  y += 20;
  put(s, T(s, '導覽', 'Navigator'), 12, y, 13, 'text');
  put(s, T(s, '帳戶', 'Accounts'), 20, y + 26, 12, 'text');
  put(s, `${r.digits(8)}: ${name(s)}`, 32, y + 48, 12, 'account', { inline: true, maxW: mwW - 40 });
  // 圖表
  const cx = mwW + 20;
  const termH = Math.min(260, Math.round(H * 0.3));
  const chartBottom = H - termH - 20;
  const sym = r.pick(FX);
  put(s, `${sym}, H1`, cx + 8, 44, 13, 'text');
  const base = r.int(60000, 160000) / 100000;
  for (let i = 0; i < 6; i++) putR(s, (base + (5 - i) * 0.0025).toFixed(5), W - 12, 60 + i * ((chartBottom - 90) / 5), 11, 'other_amount');
  for (let i = 0; i < 5; i++) put(s, `${pad(14 - (i % 3))} Dec ${pad(i * 4)}:00`, cx + 20 + i * ((W - cx - 120) / 5), chartBottom - 18, 11, 'text');
  // 終端
  let ty = H - termH;
  [T(s, '交易', 'Trade'), T(s, '曝險', 'Exposure'), T(s, '歷史', 'History'), T(s, '新聞', 'News')].forEach((t, i) => put(s, t, 12 + i * 90, H - 28, 12, 'text'));
  ty = table(s, 12, ty, scaleCols([
    { h: T(s, '單號', 'Ticket'), w: 90, v: () => V(String(r.int(10000000, 99999999)), 'text') },
    { h: T(s, '時間', 'Time'), w: 140, v: () => V(`2026.12.${pad(r.int(1, 14))} ${pad(r.int(0, 23))}:${pad(r.int(0, 59))}`, 'text') },
    { h: T(s, '類型', 'Type'), w: 60, v: () => V(r.pick(['buy', 'sell']), 'text') },
    { h: T(s, '手數', 'Volume'), w: 60, v: () => V((r.int(1, 300) / 100).toFixed(2), 'text'), right: true },
    { h: T(s, '商品', 'Symbol'), w: 80, v: () => V(r.pick(FX).toLowerCase(), 'text') },
    { h: T(s, '開倉價', 'Price'), w: 90, v: () => V((r.int(50000, 200000) / 100000).toFixed(5), 'other_amount'), right: true },
    { h: T(s, '現價', 'Price'), w: 90, v: () => V((r.int(50000, 200000) / 100000).toFixed(5), 'other_amount'), right: true },
    { h: T(s, '庫存費', 'Swap'), w: 70, v: () => V((r.int(-500, 200) / 100).toFixed(2), 'other_amount'), right: true },
    { h: T(s, '獲利', 'Profit'), w: 90, v: () => V((r.int(-90000, 90000) / 100).toFixed(2), 'other_amount'), right: true },
  ], W - 24), r.int(2, 5), 24, 12, 12);
  // 帳戶列：各自一框（同框標籤＋值）
  const bal = r.int(100000, 9000000) / 100;
  const eq = bal + r.int(-50000, 50000) / 100;
  const margin = r.int(1000, 200000) / 100;
  const sp = r.chance(0.5) ? ' ' : ',';
  const parts: Val[] = [
    inl(T(s, '餘額', 'Balance'), V(`${withCommas(bal, 2).replace(/,/g, sp)} USD`, 'balance_labeled')),
    inl(T(s, '淨值', 'Equity'), V(withCommas(eq, 2).replace(/,/g, sp), 'balance_labeled')),
    inl(T(s, '保證金', 'Margin'), V(withCommas(margin, 2).replace(/,/g, sp), 'other_amount')),
    inl(T(s, '可用保證金', 'Free margin'), V(withCommas(eq - margin, 2).replace(/,/g, sp), 'balance_labeled')),
    inl(T(s, '保證金比例', 'Margin level'), V(`${((eq / margin) * 100).toFixed(2)}%`, 'text')),
  ];
  let bx = 12;
  for (const p of parts) {
    const b = putV(s, p, bx, Math.min(ty + 4, H - 52), 12, {});
    bx += (b ? b.rect.w : 120) + 24;
  }
}

// ---------- 15. bank_en_overview ----------
function bankEn(s: S): void {
  const { r, W, H } = s;
  const top = appBar(s, 'Larkspur Bank', undefined, false);
  ['Accounts', 'Transfers', 'Bill Pay', 'Cards', 'Statements'].forEach((t, i) => put(s, t, 260 + i * 110, 20, 14, 'text'));
  putR(s, 'Sign out', W - 30, 20, 13, 'text');
  const nm = enName(r);
  let y = top + 20;
  put(s, r.pick([`Welcome back, ${nm}`, `Good afternoon, ${nm.split(' ')[0]}`]), 40, y, 22, 'pii_value', { inline: true });
  put(s, `Last sign-in ${dateS(r, true)} ${clock(r, true)}`, 40, y + 34, 12, 'text');
  y += 76;
  const rightW = W >= 1600 ? 420 : 340;
  const lw = W - rightW - 100;
  const cw = lw / 3;
  // 帳戶卡片
  const chk = r.int(10, 40000) + r.int(0, 99) / 100;
  const acc: Array<() => void> = [
    () => {
      put(s, r.pick(['Everyday Checking', 'Premier Checking']), 40, y, 15, 'text');
      put(s, `••••${r.digits(4)}`, 40, y + 22, 12, 'account');
      put(s, 'Available balance', 40, y + 48, 12, 'label');
      put(s, `$${withCommas(chk, 2)}`, 40, y + 66, r.int(22, 28), 'balance_labeled');
      putV(s, inl('Current balance', V(`$${withCommas(chk + r.int(0, 500), 2)}`, 'balance_labeled')), 40, y + 104, 12, { maxW: cw - 20 });
    },
    () => {
      const x = 40 + cw;
      put(s, r.pick(['High-Yield Savings', 'Savings Plus']), x, y, 15, 'text');
      put(s, `Savings ...${r.digits(4)}`, x, y + 22, 12, 'account', { inline: true });
      const lab = r.chance(0.6);
      if (lab) put(s, 'Available balance', x, y + 48, 12, 'label');
      put(s, `$${withCommas(r.int(100, 200000) + r.int(0, 99) / 100, 2)}`, x, y + 66, r.int(22, 28), lab ? 'balance_labeled' : 'balance_unlabeled');
      put(s, `APY ${(r.int(50, 450) / 100).toFixed(2)}%`, x, y + 104, 12, 'text');
    },
    () => {
      const x = 40 + cw * 2;
      put(s, 'Rewards Card', x, y, 15, 'text');
      put(s, `ending in ${r.digits(4)}`, x, y + 22, 12, 'card', { inline: true });
      put(s, 'Available credit', x, y + 48, 12, 'label');
      const lim = r.int(2, 30) * 1000;
      put(s, `$${withCommas(r.int(0, lim * 100) / 100, 2)}`, x, y + 66, r.int(20, 24), 'balance_labeled');
      put(s, `Credit limit $${withCommas(lim, 2)}`, x, y + 100, 12, 'other_amount');
      put(s, `Statement balance $${withCommas(r.int(0, 300000) / 100, 2)}`, x, y + 120, 12, 'other_amount', { maxW: cw - 20 });
      put(s, `Minimum due $${r.int(25, 300)}.00 · Due ${dateS(r, true, false)}`, x, y + 140, 12, 'other_amount', { maxW: cw - 20 });
    },
  ];
  acc.forEach((f) => f());
  y += 180;
  put(s, 'Recent transactions', 40, y, 16, 'text');
  let run = chk;
  table(s, 40, y + 32, scaleCols([
    { h: 'Date', w: 100, v: () => V(dateS(r, true, false), 'text') },
    {
      h: 'Description',
      w: 300,
      v: () =>
        r.pick<() => Val>([
          () => V(`${r.pick(MERCH_EN).toUpperCase()} #${r.int(100, 9999)}`, 'text'),
          () => V(`Transfer to ${enName(r)}`, 'pii_value', true),
          () => V(`Transfer from ${enName(r)}`, 'pii_value', true),
          () => V('Mobile check deposit', 'text'),
          () => V(`Payroll ${r.pick(CO_EN)}`, 'text'),
          () => V(`Card payment ••••${r.digits(4)}`, 'card', true),
          () => V('ATM withdrawal', 'text'),
        ])(),
    },
    { h: 'Category', w: 120, v: () => V(r.pick(['Groceries', 'Transfer', 'Income', 'Dining', 'Bills', 'Cash']), 'text') },
    { h: 'Amount', w: 110, v: () => V(`${r.chance(0.7) ? '-' : '+'}$${withCommas(r.int(100, 300000) / 100, 2)}`, 'other_amount'), right: true },
    { h: 'Balance', w: 120, v: () => V(`$${withCommas((run = Math.max(0, run - r.int(-20000, 40000) / 100)), 2)}`, 'balance_labeled'), right: true },
  ], lw), r.int(5, 9), 34, 13, 12);
  // 右欄：快速轉帳
  const px = W - rightW - 30;
  let py = top + 100;
  put(s, 'Quick transfer', px, py, 16, 'text');
  py += 34;
  py += lv(s, 'From', V(`Checking ••••${r.digits(4)}`, 'account'), px, py, 13, { below: true }) + 14;
  py += lv(s, 'To', V(`${enName(r)} ••••${r.digits(4)}`, 'pii_value'), px, py, 13, { below: true }) + 14;
  py += lv(s, 'Amount', V(r.chance(0.5) ? `$${r.int(1, 99) * 10}.00` : '0.00', 'other_amount'), px, py, 13, { below: true }) + 14;
  put(s, `Daily limit remaining: $${withCommas(r.int(0, 50) * 100, 2)}`, px, py, 12, 'balance_labeled', { inline: true, maxW: rightW });
  py += 26;
  put(s, 'Review transfer', px, py + 8, 14, 'text');
  py += 60;
  if (py < H - 80) {
    put(s, `Questions? Call ${tollFree(r, true)}`, px, py, 12, 'text');
    put(s, '© 2026 Larkspur Bank', px, py + 22, 11, 'text');
  }
}

// ---------- 16. airline_passenger_form (PII form) ----------
type Field = { label: string; v: Val; ph: string; w?: number };
/** 表單欄位網格（標籤在上、值在下）；空欄位顯示 placeholder。回傳結束 y。 */
function formGrid(s: S, fields: Field[], x0: number, y0: number, cols: number, colW: number, rowH: number, f: number, pEmpty = 0.15): number {
  let y = y0;
  let c = 0;
  for (const fd of fields) {
    const span = fd.w ?? 1;
    if (c + span > cols) {
      c = 0;
      y += rowH;
    }
    const x = x0 + c * colW;
    const maxW = colW * span - 24;
    const empty = s.r.chance(pEmpty) && fd.ph;
    put(s, fd.label, x, y, f - 1, 'label', { maxW });
    if (empty) put(s, fd.ph, x + 10, y + f * 1.2 + 14, f, 'placeholder', { maxW: maxW - 10 });
    else putV(s, fd.v, x + 10, y + f * 1.2 + 14, f, { maxW: maxW - 10 });
    c += span;
  }
  return y + rowH;
}
function airlineForm(s: S): void {
  const { r, W, H } = s;
  const en = s.lang === 'en' || (s.lang === 'mix' && r.chance(0.5));
  const L = (zh: string, e: string): string => (s.lang === 'mix' ? T(s, zh, e) : en ? e : zh);
  const top = appBar(s, 'Skyloom Air', undefined, false);
  [L('1 航班', '1 Flights'), L('2 旅客資料', '2 Passengers'), L('3 選位', '3 Seats'), L('4 付款', '4 Payment')].forEach((t, i) => put(s, t, 300 + i * 150, 20, 14, 'text'));
  const sumW = W >= 1600 ? 420 : 340;
  const x0 = 60;
  const fw = W - sumW - 120;
  const cols = fw > 900 ? 3 : 2;
  const colW = Math.floor(fw / cols);
  let y = top + 24;
  put(s, L('旅客資料', 'Passenger details'), x0, y, 22, 'text');
  put(s, L('姓名須與護照相同', 'Names must match the passport exactly'), x0, y + 34, 12, 'text');
  y += 70;
  const nPax = r.int(1, 2);
  for (let p = 1; p <= nPax && y < H - 200; p++) {
    put(s, L(`旅客 ${p}・成人`, `Passenger ${p} · Adult`), x0, y, 16, 'text');
    y += 34;
    const rn = romanName(r);
    const fields: Field[] = [
      { label: L('稱謂', 'Title'), v: V(r.pick(['MR', 'MS', 'MRS']), 'input_value'), ph: L('請選擇', 'Select') },
      { label: L('姓（英文）', 'Surname'), v: V(rn.sur, 'pii_value'), ph: L('例：CHEN', 'e.g. CHEN') },
      { label: L('名（英文）', 'Given names'), v: V(rn.given, 'pii_value'), ph: L('例：YICHUN', 'e.g. YICHUN') },
      { label: L('出生日期', 'Date of birth'), v: V(birthday(s, en), 'pii_value'), ph: 'YYYY/MM/DD' },
      { label: L('性別', 'Gender'), v: V(en ? r.pick(['Male', 'Female']) : r.pick(['男', '女']), 'input_value'), ph: L('請選擇', 'Select') },
      { label: L('國籍', 'Nationality'), v: V(r.pick(['TWN', 'Taiwan', '中華民國', 'USA', 'JPN']), 'input_value'), ph: L('請選擇', 'Select') },
      { label: L('護照號碼', 'Passport number'), v: V(passport(r), 'id_number'), ph: L('請輸入護照號碼', 'Enter passport number') },
      { label: L('護照效期', 'Passport expiry'), v: V(`20${r.int(27, 36)}/${pad(r.int(1, 12))}/${pad(r.int(1, 28))}`, 'input_value'), ph: 'YYYY/MM/DD' },
      { label: L('發照國家', 'Issuing country'), v: V(r.pick(['TWN', 'Taiwan', 'USA']), 'input_value'), ph: L('請選擇', 'Select') },
      { label: L('常客計畫', 'Frequent flyer programme'), v: V(r.pick(['Loom Club', 'SkyLoop', 'None']), 'input_value'), ph: L('選填', 'Optional') },
      { label: L('常客會員號碼', 'Frequent flyer number'), v: V(ffNo(r), 'account'), ph: L('選填', 'Optional') },
    ];
    y = formGrid(s, fields, x0, y, cols, colW, 72, 14, 0.15) + 8;
  }
  if (y < H - 120) {
    put(s, L('聯絡資訊', 'Contact details'), x0, y, 16, 'text');
    y += 34;
    y = formGrid(s, [
      { label: 'Email', v: V(emailFor(r, enName(r)), 'email'), ph: 'name@example.com' },
      { label: L('國碼', 'Country code'), v: V(r.pick(['+886', '+1', '+81']), 'input_value'), ph: '+886' },
      { label: L('手機號碼', 'Mobile number'), v: V(en ? usPhone(r) : fakeMobile(r), 'phone'), ph: L('請輸入手機號碼', 'Mobile number') },
    ], x0, y, cols, colW, 72, 14, 0.1);
    put(s, L('□ 我確認以上資料與護照相符', '□ I confirm the details match my passport'), x0, y, 13, 'text');
    put(s, L('繼續', 'Continue'), x0 + fw - 120, y + 30, 15, 'text');
  }
  // 行程摘要（非輸入，不遮金額）
  const px = W - sumW - 30;
  let py = top + 24;
  put(s, L('行程摘要', 'Trip summary'), px, py, 17, 'text');
  py += 36;
  const from = r.pick(['TPE', 'KHH', 'TSA']);
  const to = r.pick(['NRT', 'KIX', 'ICN', 'SFO', 'SIN', 'BKK']);
  put(s, `${from} → ${to}`, px, py, 18, 'text');
  py += 32;
  put(s, `CW ${r.int(100, 999)} · ${dateS(r, en)}`, px, py, 13, 'text');
  py += 24;
  put(s, `${pad(r.int(6, 22))}:${pad(r.int(0, 11) * 5)} – ${pad(r.int(6, 23))}:${pad(r.int(0, 11) * 5)}`, px, py, 13, 'text');
  py += 24;
  put(s, L('經濟艙 · 含 23kg 託運', 'Economy · 23kg checked bag'), px, py, 13, 'text');
  py += 40;
  const fare = r.int(40, 400) * 100;
  const tax = r.int(5, 40) * 100;
  const cur = r.pick(['TWD', 'NT$']);
  py += lv(s, L('票價', 'Base fare'), V(`${cur} ${withCommas(fare * nPax)}`, 'other_amount'), px, py, 13, { labelW: 160 }) + 12;
  py += lv(s, L('稅金及附加費', 'Taxes & fees'), V(`${cur} ${withCommas(tax * nPax)}`, 'other_amount'), px, py, 13, { labelW: 160 }) + 12;
  py += lv(s, L('總計', 'Total'), V(`${cur} ${withCommas((fare + tax) * nPax)}`, 'other_amount'), px, py, 15, { labelW: 160 }) + 20;
  put(s, L('票價規則', 'Fare rules'), px, py, 12, 'text');
  put(s, L(`客服 ${tollFree(r, false)}`, `Help ${tollFree(r, true)}`), px, py + 24, 12, 'text');
}

// ---------- 17. boarding_pass (mobile) ----------
function boardingPass(s: S): void {
  const { r, W, H } = s;
  const en = s.lang !== 'zh';
  const L = (zh: string, e: string): string => (s.lang === 'mix' ? T(s, zh, e) : en ? e : zh);
  let y = statusBar(s, r.chance(0.15));
  put(s, L('‹ 我的行程', '‹ My trips'), 16, y + 4, 14, 'text');
  y += 36;
  icon(s, 20, y, 30);
  put(s, 'Skyloom Air', 58, y + 6, 16, 'text');
  putR(s, L('登機證', 'BOARDING PASS'), W - 20, y + 8, 12, 'text');
  y += 48;
  const rn = romanName(r);
  put(s, L('旅客', 'Passenger'), 22, y, 11, 'label');
  put(s, `${rn.sur}/${rn.given.replace(/[- ]/g, '')} ${r.pick(['MR', 'MS', 'MRS'])}`, 22, y + 16, 17, 'pii_value', { maxW: W - 44 });
  y += 52;
  const from = r.pick(['TPE', 'KHH']);
  const to = r.pick(['NRT', 'KIX', 'ICN', 'HKG', 'SIN']);
  put(s, from, 22, y, 30, 'text');
  putR(s, to, W - 22, y, 30, 'text');
  put(s, L('台北', 'Taipei'), 22, y + 40, 12, 'text');
  putR(s, r.pick(['Tokyo', 'Osaka', 'Seoul', 'Hong Kong', 'Singapore']), W - 22, y + 40, 12, 'text');
  y += 70;
  const grid: Array<[string, string]> = [
    [L('航班', 'Flight'), `CW ${r.int(100, 999)}`],
    [L('日期', 'Date'), dateS(r, en, false)],
    [L('登機', 'Boarding'), `${pad(r.int(6, 22))}:${pad(r.int(0, 11) * 5)}`],
    [L('登機門', 'Gate'), `${r.pick(['A', 'B', 'C', 'D'])}${r.int(1, 30)}`],
    [L('座位', 'Seat'), `${r.int(1, 60)}${r.pick(['A', 'C', 'D', 'G', 'K'])}`],
    [L('區域', 'Zone'), String(r.int(1, 5))],
  ];
  const cw = (W - 44) / 3;
  grid.forEach(([l, v], i) => lv(s, l, V(v, 'text'), 22 + (i % 3) * cw, y + Math.floor(i / 3) * 54, 11, { below: true, valueFont: 16, gap: 4 }));
  y += 118;
  y += lv(s, L('訂位代號', 'Booking ref.'), V(pnr(r), 'text'), 22, y, 12, { labelW: 120 }) + 14;
  y += lv(s, L('電子機票', 'E-ticket'), V(eticket(r), 'text'), 22, y, 12, { labelW: 120 }) + 14;
  y += lv(s, L('常客會員', 'Frequent flyer'), V(r.chance(0.5) ? ffNo(r) : `${r.pick(['Gold', 'Silver'])} ••••${r.digits(4)}`, 'account'), 22, y, 12, { labelW: 120 }) + 14;
  if (r.chance(0.5)) y += lv(s, L('護照', 'Passport'), V(maskDigits(passport(r), 1, 3), 'id_number'), 22, y, 12, { labelW: 120 }) + 14;
  put(s, `SEQ ${pad(r.int(1, 99)).padStart(3, '0')}`, 22, y, 12, 'text');
  put(s, L('經濟艙', 'Economy'), W / 2, y, 12, 'text');
  y += 28;
  y += 150; // 條碼區
  put(s, L('登機門於起飛前 20 分鐘關閉', 'Gate closes 20 min before departure'), 22, Math.min(y, H - 90), 12, 'text', { maxW: W - 44 });
  put(s, L('加入錢包', 'Add to wallet'), 22, Math.min(y + 30, H - 60), 14, 'text');
  put(s, L('分享', 'Share'), W - 80, Math.min(y + 30, H - 60), 14, 'text');
}

// ---------- 18. hotel_guest_form (PII form) ----------
function hotelForm(s: S): void {
  const { r, W, H, mobile } = s;
  const en = s.lang === 'en';
  const L = (zh: string, e: string): string => T(s, zh, e);
  const hotel = r.pick(['Harborlight Hotel', '海岬旅店', 'Pinecrest Inn', '雲棲商旅']);
  const nights = r.int(1, 4);
  const rate = r.int(18, 90) * 100;
  const fields: Field[] = [
    { label: L('名字', 'First name'), v: V(en ? (enName(r).split(' ')[0] as string) : fakeName(r).slice(1), 'pii_value'), ph: L('請輸入名字', 'First name') },
    { label: L('姓氏', 'Last name'), v: V(en ? r.pick(EN_LAST) : fakeName(r).slice(0, 1), 'pii_value'), ph: L('請輸入姓氏', 'Last name') },
    { label: 'Email', v: V(emailFor(r, enName(r)), 'email'), ph: L('例：name@example.com', 'name@example.com') },
    { label: L('國碼', 'Code'), v: V(r.pick(['+886', '+1', '+852']), 'input_value'), ph: '+886' },
    { label: L('手機號碼', 'Phone'), v: V(phone(s, en), 'phone'), ph: L('請輸入手機號碼', 'Phone number') },
    { label: L('國家／地區', 'Country/Region'), v: V(L(r.pick(['台灣', '日本', '美國']), r.pick(['Taiwan', 'United States', 'Japan'])), 'input_value'), ph: L('請選擇', 'Select') },
    { label: L('預計抵達時間', 'Estimated arrival'), v: V(r.pick(['15:00–16:00', '18:00–19:00', '22:00 以後', 'After 10 PM']), 'input_value'), ph: L('請選擇', 'Select') },
    { label: L('入住人數', 'Guests'), v: V(L(`${r.int(1, 4)} 位成人`, `${r.int(1, 4)} adults`), 'input_value'), ph: L('請選擇', 'Select') },
    { label: L('特殊需求', 'Special requests'), v: V(r.pick(en ? ['High floor, non-smoking', 'Late check-in', 'Twin beds if possible', 'Quiet room'] : ['高樓層、無菸房', '會晚到，請保留房間', '希望兩張單人床', '安靜的房間']), 'input_value'), ph: L('選填', 'Optional'), w: 2 },
    { label: L('發票抬頭', 'Invoice company'), v: V(r.pick(en ? CO_EN : CO_ZH), 'input_value'), ph: L('選填', 'Optional') },
    { label: L('統一編號', 'Tax ID'), v: V(r.digits(8), 'input_value'), ph: L('選填', 'Optional') },
    { label: L('持卡人姓名', 'Cardholder name'), v: V(en ? enName(r).toUpperCase() : fakeName(r), 'pii_value'), ph: L('與信用卡相同', 'Name on card') },
    { label: L('信用卡號', 'Card number'), v: V(fakeCard(r), 'card'), ph: '1234 5678 9012 3456' },
    { label: L('有效期限', 'Expiry'), v: V(`${pad(r.int(1, 12))}/${r.int(27, 32)}`, 'input_value'), ph: 'MM/YY' },
    { label: L('安全碼', 'CVC'), v: V(r.chance(0.6) ? '•••' : r.digits(3), 'password'), ph: 'CVC' },
  ];
  const summary = (x: number, y: number, w: number, compact: boolean): number => {
    put(s, hotel, x, y, compact ? 16 : 18, 'text');
    y += 30;
    put(s, r.pick(en ? ['Deluxe Double Room', 'Superior Twin', 'Family Suite'] : ['豪華雙人房', '精緻雙床房', '家庭套房']), x, y, 13, 'text');
    y += 24;
    put(s, en ? `Dec ${r.int(15, 22)} – Dec ${r.int(23, 28)} · ${nights} night(s)` : `12/${r.int(15, 22)} – 12/${r.int(23, 28)}・${nights} 晚`, x, y, 13, 'text', { maxW: w });
    y += 30;
    if (!compact) {
      put(s, en ? `$${rate / 30 | 0}.00 × ${nights} nights` : `NT$ ${withCommas(rate)} × ${nights} 晚`, x, y, 13, 'other_amount');
      y += 24;
      putV(s, inl(L('稅金及服務費', 'Taxes & fees'), V(en ? `$${r.int(10, 80)}.00` : `NT$ ${withCommas(Math.round(rate * nights * 0.1))}`, 'other_amount')), x, y, 13, { maxW: w });
      y += 24;
    }
    putV(s, inl(L('總金額', 'Total'), V(en ? `$${withCommas(((rate / 30) | 0) * nights * 1.1, 2)}` : `NT$ ${withCommas(Math.round(rate * nights * 1.1))}`, 'other_amount')), x, y, 15, { maxW: w });
    y += 30;
    put(s, en ? `Free cancellation until Dec ${r.int(10, 14)}` : `12/${r.int(10, 14)} 前可免費取消`, x, y, 12, 'text', { maxW: w });
    return y + 30;
  };
  if (mobile) {
    let y = statusBar(s, false);
    put(s, L('‹ 填寫旅客資料', '‹ Guest details'), 16, y + 4, 16, 'text');
    y += 40;
    y = summary(20, y, W - 40, true);
    for (const fd of fields) {
      if (y > H - 80) break;
      const empty = r.chance(0.15);
      put(s, fd.label, 20, y, 12, 'label');
      if (empty) put(s, fd.ph, 30, y + 26, 15, 'placeholder', { maxW: W - 60 });
      else putV(s, fd.v, 30, y + 26, 15, { maxW: W - 60 });
      y += 66;
    }
    put(s, L('確認訂房', 'Book now'), W / 2 - 40, H - 44, 16, 'text');
    return;
  }
  const top = appBar(s, hotel, undefined, false);
  const sumW = W >= 1600 ? 420 : 340;
  const fw = W - sumW - 140;
  put(s, L('旅客資料', 'Guest details'), 60, top + 24, 22, 'text');
  put(s, L('* 為必填欄位', '* Required fields'), 60, top + 58, 12, 'text');
  const y = formGrid(s, fields.slice(0, 11), 60, top + 92, 3, Math.floor(fw / 3), 76, 14, 0.15);
  put(s, L('付款資訊', 'Payment'), 60, y, 17, 'text');
  const y2 = formGrid(s, fields.slice(11), 60, y + 34, 4, Math.floor(fw / 4), 76, 14, 0.1);
  put(s, L('□ 我同意住宿條款與隱私權政策', '□ I agree to the house rules and privacy policy'), 60, y2, 13, 'text');
  put(s, L('確認訂房', 'Complete booking'), 60 + fw - 160, y2 + 34, 16, 'text');
  summary(W - sumW - 30, top + 24, sumW - 20, false);
}

// ---------- 19. seller_orders ----------
function sellerOrders(s: S): void {
  const { r, W } = s;
  const en = s.lang === 'en';
  const top = appBar(s, T(s, 'ShopDock 賣家中心', 'ShopDock Seller Center'), T(s, '搜尋訂單編號、買家', 'Search order, buyer'), false);
  putR(s, r.pick(en ? ['Maple Goods', 'Tiny Thread Shop'] : ['小森雜貨', '日日手作']), W - 40, 19, 14, 'text');
  navList(s, [T(s, '首頁', 'Home'), T(s, '訂單管理', 'Orders'), T(s, '商品管理', 'Products'), T(s, '行銷活動', 'Marketing'), T(s, '財務', 'Finance'), T(s, '客服訊息', 'Messages')], 24, top + 30, 36, 14);
  const x0 = 200;
  const detail = W >= 1600 && r.chance(0.5);
  const dW = detail ? 380 : 0;
  const tw = W - x0 - dW - 50;
  let y = top + 20;
  const kpis: Array<[string, Val]> = [
    [T(s, '今日營業額', "Today's sales"), V(money(s, r.int(500, 200000), en, 0), 'other_amount')],
    [T(s, '待出貨', 'To ship'), V(String(r.int(0, 80)), 'text')],
    [T(s, '可提領金額', 'Available to withdraw'), V(money(s, r.int(0, 500000), en, 0), 'balance_labeled')],
    [T(s, '本月訂單', 'Orders this month'), V(String(r.int(10, 3000)), 'text')],
  ];
  kpis.forEach(([l, v], i) => lv(s, l, v, x0 + i * (tw / 4), y, 12, { below: true, valueFont: 20, maxW: tw / 4 - 20 }));
  y += 80;
  [T(s, '全部', 'All'), T(s, '待付款', 'Unpaid'), T(s, '待出貨', 'To ship'), T(s, '已出貨', 'Shipped'), T(s, '退貨', 'Returns')].forEach((t, i) => put(s, t, x0 + i * 100, y, 14, 'text'));
  y += 40;
  let cols: Col[] = [
    { h: T(s, '訂單編號', 'Order No.'), w: 150, v: () => V(orderNo(r), 'text') },
    { h: T(s, '下單時間', 'Placed'), w: 110, v: () => V(`${dateS(r, en, false)} ${clock(r, false)}`, 'text') },
    { h: T(s, '買家', 'Buyer'), w: 100, v: () => V(name(s, en), 'pii_value') },
    { h: T(s, '收件地址', 'Ship to'), w: 260, v: () => V(address(s, en), 'pii_value') },
    { h: T(s, '電話', 'Phone'), w: 130, v: () => V(phone(s, en), 'phone') },
    { h: T(s, '商品', 'Item'), w: 170, v: () => V(r.pick(en ? PROD_EN : PROD_ZH), 'text') },
    { h: T(s, '數量', 'Qty'), w: 50, v: () => V(String(r.int(1, 6)), 'text'), right: true },
    { h: T(s, '金額', 'Amount'), w: 100, v: () => V(money(s, r.int(99, 9000), en, 0), 'other_amount'), right: true },
    { h: T(s, '狀態', 'Status'), w: 80, v: () => V(r.pick(en ? ['To ship', 'Shipped', 'Unpaid'] : ['待出貨', '已出貨', '待付款']), 'text') },
  ];
  if (tw < 1100) cols = cols.filter((_c, i) => i !== 1 && i !== 6);
  table(s, x0, y, scaleCols(cols, tw), r.int(7, 11), r.pick([40, 46]), 13, 13);
  if (detail) {
    const px = W - dW - 10;
    let py = top + 20;
    const on = orderNo(r);
    put(s, T(s, `訂單 ${on}`, `Order ${on}`), px, py, 16, 'text', { maxW: dW - 20 });
    py += 36;
    const df: Array<[string, Val]> = [
      [T(s, '買家帳號', 'Buyer account'), V(r.pick(['amy', 'ken', 'mei', 'jason']) + r.digits(4), 'account')],
      [T(s, '收件人', 'Recipient'), V(name(s, en), 'pii_value')],
      [T(s, '電話', 'Phone'), V(phone(s, en), 'phone')],
      [T(s, '地址', 'Address'), V(address(s, en), 'pii_value')],
      [T(s, '物流單號', 'Tracking No.'), V(`${letters(r, 2)}${r.digits(10)}`, 'text')],
      [T(s, '商品小計', 'Subtotal'), V(money(s, r.int(100, 9000), en, 0), 'other_amount')],
      [T(s, '運費', 'Shipping'), V(money(s, r.pick([0, 60, 80, 120]), en, 0), 'other_amount')],
      [T(s, '平台手續費', 'Platform fee'), V(money(s, r.int(5, 300), en, 0), 'other_amount')],
      [T(s, '買家備註', 'Buyer note'), V(r.pick(en ? ['Please gift wrap', 'Leave at front desk', '-'] : ['請幫忙包裝', '放管理室即可', '-']), 'text')],
    ];
    for (const [l, v] of df) py += lv(s, l, v, px, py, 13, { labelW: 110, maxW: dW - 130 }) + 14;
  }
}

// ---------- 20. password_manager ----------
function passwordManager(s: S): void {
  const { r, W, H } = s;
  const en = s.lang !== 'zh';
  const top = appBar(s, 'LockNest', T(s, '搜尋保管庫', 'Search vault'));
  navList(s, [T(s, '所有項目', 'All items'), T(s, '我的最愛', 'Favorites'), T(s, '登入資訊', 'Logins'), T(s, '信用卡', 'Cards'), T(s, '身分', 'Identities'), T(s, '安全筆記', 'Secure notes'), T(s, '垃圾桶', 'Trash')], 24, top + 30, 34, 14, true);
  const lx = 220;
  const lw = W >= 1600 ? 360 : 300;
  let y = top + 20;
  put(s, T(s, '安全檢查：3 組密碼重複使用', 'Watchtower: 3 reused passwords'), lx, y, 12, 'text');
  y += 34;
  const sites = ['Bluefield Portal', 'Quillgate Mail', 'Harbor & Pine HR', 'Cobalt Cloud', 'Orchid Lane Shop', 'Lumen Works VPN', '星禾內部系統', '晴空電子報', 'Maplestone Wiki', 'Brightvale Git'];
  for (let i = 0; i < r.int(7, 11) && y < H - 60; i++) {
    icon(s, lx, y + 2, 28);
    put(s, r.pick(sites), lx + 40, y, 14, 'text', { maxW: lw - 50 });
    const u = r.chance(0.6) ? V(emailFor(r, enName(r)), 'email') : V(r.pick(['amy', 'ken.w', 'mei_lin', 'admin.jason']) + r.digits(2), 'account');
    putV(s, u, lx + 40, y + 20, 12, { maxW: lw - 50 });
    y += 52;
  }
  const dx = lx + lw + 30;
  const dw = W - dx - 40;
  y = top + 20;
  const isCard = r.chance(0.4);
  icon(s, dx, y, 40);
  put(s, isCard ? T(s, '公司信用卡', 'Work card') : r.pick(sites), dx + 54, y + 8, 20, 'text', { maxW: dw - 60 });
  y += 64;
  const lw2 = 150;
  if (isCard) {
    y += lv(s, T(s, '持卡人', 'Cardholder'), V(name(s), 'pii_value'), dx, y, 14, { labelW: lw2 }) + 18;
    y += lv(s, T(s, '卡號', 'Number'), V(r.chance(0.5) ? fakeCard(r) : fakeMaskedCard(r), 'card'), dx, y, 14, { labelW: lw2 }) + 18;
    y += lv(s, T(s, '安全碼', 'Security code'), V('•••', 'password'), dx, y, 14, { labelW: lw2 }) + 18;
    y += lv(s, 'PIN', V(r.chance(0.5) ? '••••' : r.digits(4), 'password'), dx, y, 14, { labelW: lw2 }) + 18;
    y += lv(s, T(s, '信用額度', 'Credit limit'), V(money(s, r.int(5, 50) * 10000, en, 0), 'other_amount'), dx, y, 14, { labelW: lw2 }) + 18;
  } else {
    const uv = r.chance(0.5) ? V(emailFor(r, enName(r)), 'email') : V(r.pick(['amy', 'ken.w', 'mei_lin']) + r.digits(3), 'account');
    y += lv(s, T(s, '使用者名稱', 'Username'), uv, dx, y, 14, { labelW: lw2 }) + 18;
    const shown = r.chance(0.3);
    y += lv(s, T(s, '密碼', 'Password'), V(shown ? pwPlain(r) : dots(r), 'password'), dx, y, 14, { labelW: lw2 });
    put(s, shown ? T(s, '隱藏', 'Hide') : T(s, '顯示', 'Show'), dx + lw2 + 220, y - 17, 13, 'text');
    y += 18;
    put(s, T(s, '強度：高', 'Strength: Strong'), dx + lw2, y, 12, 'text');
    y += 30;
    y += lv(s, T(s, '一次性密碼', 'One-time password'), V(otp(r), 'password'), dx, y, 14, { labelW: lw2, valueFont: 18 });
    put(s, T(s, `${r.int(3, 29)} 秒後更新`, `Expires in ${r.int(3, 29)}s`), dx + lw2 + 110, y - 18, 12, 'text');
    y += 20;
    y += lv(s, T(s, '網址', 'Website'), V(`https://${r.pick(['portal', 'mail', 'hr', 'vpn', 'shop'])}.${r.pick(DOMAINS)}/login`, 'text'), dx, y, 14, { labelW: lw2, maxW: dw - lw2 }) + 18;
    put(s, T(s, '備註', 'Notes'), dx, y, 14, 'label');
    putV(s, r.chance(0.5) ? V(en ? `Door PIN ${r.digits(4)}` : `門禁密碼 ${r.digits(4)}`, 'password', true) : V(en ? 'Shared with IT team' : '與 IT 共用', 'text'), dx + lw2, y, 14, { maxW: dw - lw2 });
    y += 36;
    if (r.chance(0.5)) {
      put(s, T(s, '安全問題', 'Security question'), dx, y, 14, 'label');
      put(s, T(s, '第一隻寵物的名字？', "First pet's name?"), dx + lw2, y, 14, 'text');
      y += 28;
      put(s, T(s, '答案', 'Answer'), dx, y, 14, 'label');
      put(s, dots(r), dx + lw2, y, 14, 'password');
      y += 36;
    }
  }
  put(s, en ? `Last edited ${dateS(r, true)} ${clock(r, true)}` : `最後編輯 ${dateS(r, false)} ${clock(r, false)}`, dx, y + 10, 12, 'text');
  put(s, en ? `Created ${dateS(r, true)}` : `建立於 ${dateS(r, false)}`, dx, y + 32, 12, 'text');
}

// ---------- 21. account_security ----------
function accountSecurity(s: S): void {
  const { r, W, H, mobile } = s;
  const en = isEn(s) || s.lang === 'en';
  const nm = name(s, en);
  const em = emailFor(r, en ? nm : '');
  const ph = phone(s, en);
  if (mobile) {
    let y = statusBar(s, r.chance(0.3));
    put(s, T(s, '‹ 兩步驟驗證', '‹ Two-step verification'), 16, y + 4, 16, 'text');
    y += 50;
    put(s, T(s, '輸入驗證碼', 'Enter verification code'), 24, y, 20, 'text');
    y += 40;
    put(s, en ? `We sent a 6-digit code to ${maskDigits(ph, 2, 3)}` : `驗證碼已傳送至 ${maskDigits(ph, 2, 3)}`, 24, y, 13, 'phone', { inline: true, maxW: W - 48 });
    y += 46;
    const code = r.digits(6);
    const filled = r.int(3, 6);
    const step = (W - 48) / 6;
    for (let i = 0; i < 6; i++) {
      if (i < filled) put(s, code[i] as string, 24 + i * step + step / 2 - 8, y, 24, 'password');
    }
    y += 56;
    put(s, T(s, `${r.int(5, 59)} 秒後可重新傳送`, `Resend in ${r.int(5, 59)}s`), 24, y, 12, 'text');
    y += 44;
    put(s, T(s, '帳號資訊', 'Account info'), 24, y, 15, 'text');
    y += 34;
    const rows: Array<[string, Val]> = [
      [T(s, '姓名', 'Name'), V(nm, 'pii_value')],
      [T(s, '帳號', 'User ID'), V(r.pick(['amy', 'ken', 'mei', 'user']) + r.digits(4), 'account')],
      ['Email', V(r.chance(0.5) ? maskEmail(em) : em, 'email')],
      [T(s, '手機', 'Phone'), V(r.chance(0.5) ? maskDigits(ph, 4, 3) : ph, 'phone')],
      [T(s, '生日', 'Birthday'), V(birthday(s, en), 'pii_value')],
      [T(s, '密碼', 'Password'), V(dots(r), 'password')],
    ];
    for (const [l, v] of rows) {
      if (y > H - 120) break;
      lv(s, l, v, 24, y, 13, { labelW: 90, maxW: W - 130 });
      y += 40;
    }
    put(s, T(s, '備用驗證碼', 'Backup codes'), 24, y, 13, 'label');
    y += 26;
    for (let i = 0; i < 4 && y < H - 30; i++) {
      put(s, `${r.digits(4)}-${r.digits(4)}`, 24, y, 14, 'password');
      put(s, `${r.digits(4)}-${r.digits(4)}`, W / 2, y, 14, 'password');
      y += 26;
    }
    return;
  }
  const top = appBar(s, T(s, '帳號設定', 'Account settings'), undefined, false);
  navList(s, [T(s, '個人資料', 'Profile'), T(s, '安全性', 'Security'), T(s, '通知', 'Notifications'), T(s, '隱私', 'Privacy'), T(s, '連結的應用程式', 'Connected apps'), T(s, '帳單', 'Billing')], 24, top + 30, 36, 14);
  const x0 = 260;
  const lw = 180;
  let y = top + 24;
  put(s, T(s, '個人資料', 'Profile'), x0, y, 20, 'text');
  y += 44;
  const prof: Array<[string, Val]> = [
    [T(s, '姓名', 'Full name'), V(nm, 'pii_value')],
    [T(s, '使用者 ID', 'User ID'), V(`@${r.pick(['amy', 'ken', 'mei', 'jason'])}_${r.digits(3)}`, 'account')],
    ['Email', V(r.chance(0.5) ? maskEmail(em) : em, 'email')],
    [T(s, '手機', 'Phone'), V(r.chance(0.5) ? maskDigits(ph, 4, 3) : ph, 'phone')],
    [T(s, '生日', 'Birthday'), V(birthday(s, en), 'pii_value')],
  ];
  if (r.chance(0.5)) prof.push([T(s, '通訊地址', 'Mailing address'), V(address(s, en), 'pii_value')]);
  for (const [l, v] of prof) {
    lv(s, l, v, x0, y, 14, { labelW: lw, maxW: 520 });
    put(s, T(s, '編輯', 'Edit'), x0 + lw + 560, y, 13, 'text');
    y += 40;
  }
  y += 20;
  put(s, T(s, '安全性', 'Security'), x0, y, 20, 'text');
  y += 44;
  lv(s, T(s, '密碼', 'Password'), V(dots(r), 'password'), x0, y, 14, { labelW: lw });
  put(s, T(s, `${r.int(1, 11)} 個月前變更`, `Changed ${r.int(1, 11)} months ago`), x0 + lw + 200, y, 12, 'text');
  y += 40;
  lv(s, T(s, '兩步驟驗證', 'Two-step verification'), V(T(s, '已開啟（驗證器 App）', 'On (authenticator app)'), 'text'), x0, y, 14, { labelW: lw });
  y += 44;
  put(s, T(s, '備用驗證碼（每組僅能使用一次）', 'Backup codes (each can be used once)'), x0, y, 13, 'label');
  y += 28;
  for (let i = 0; i < 8; i++) put(s, `${r.digits(4)} ${r.digits(4)}`, x0 + (i % 4) * 140, y + Math.floor(i / 4) * 28, 14, 'password');
  y += 76;
  put(s, T(s, '最近登入', 'Recent sign-ins'), x0, y, 16, 'text');
  y += 34;
  for (let i = r.int(2, 4); i > 0 && y < H - 30; i--) {
    put(s, r.pick(['Chrome · Windows', 'Safari · macOS', 'App · iOS', 'Firefox · Linux']), x0, y, 13, 'text');
    put(s, r.pick(en ? ['Taipei, TW', 'Taichung, TW', 'Seattle, US'] : ['臺北市', '臺中市', '高雄市']), x0 + 200, y, 13, 'text');
    put(s, testIp(r), x0 + 340, y, 13, 'text', { optional: true });
    put(s, `${dateS(r, en)} ${clock(r, en)}`, x0 + 500, y, 13, 'text');
    y += 30;
  }
}

// ---------- 22. video_conf ----------
function videoConf(s: S): void {
  const { r, W, H } = s;
  const en = isEn(s);
  icon(s, 12, 8, 24);
  put(s, 'MeetRoom', 44, 12, 14, 'text');
  put(s, r.pick(en ? ['Weekly product sync', 'Vendor review', 'All hands'] : ['產品週會', '廠商檢討會', '全員大會']), W / 2 - 80, 12, 14, 'text');
  const mid = `${r.digits(3)} ${r.digits(4)} ${r.digits(4)}`;
  put(s, en ? `Meeting ID: ${mid}` : `會議 ID：${mid}`, W / 2 - 80, 34, 11, 'text');
  putR(s, `${pad(r.int(0, 1))}:${pad(r.int(0, 59))}:${pad(r.int(0, 59))}`, W - 20, 12, 13, 'text');
  if (r.chance(0.4)) put(s, en ? '● REC' : '● 錄影中', W - 160, 12, 12, 'text');
  const panel = r.pick(['people', 'people', 'chat', 'chat', 'none']);
  const pw = panel === 'none' ? 0 : W >= 1600 ? 360 : 300;
  const mw = W - pw;
  const people = Array.from({ length: r.pick([4, 6, 9, 12]) }, () => name(s, en));
  const share = r.chance(0.3);
  const top = 60;
  const bottom = H - 70;
  if (share) {
    put(s, en ? `You are viewing ${people[0]}'s screen` : `您正在檢視 ${people[0]} 的畫面`, 20, top, 13, 'pii_value', { inline: true });
    put(s, r.pick(en ? ['Q4 Roadmap', 'Launch checklist', 'Budget overview'] : ['Q4 路線圖', '上線檢查清單', '預算總覽']), 80, top + 80, 28, 'text');
    for (let i = 0; i < r.int(3, 5); i++) putV(s, sentence(s, 0.1, en), 100, top + 140 + i * 36, 18, { maxW: mw - 400 });
    // 右側縮圖
    people.slice(0, 4).forEach((p, i) => put(s, p, mw - 220, top + 20 + i * 130 + 100, 12, 'pii_value', { maxW: 200 }));
  } else {
    const n = people.length;
    const cols = n <= 4 ? 2 : n <= 9 ? 3 : 4;
    const rows = Math.ceil(n / cols);
    const tw = (mw - 40) / cols;
    const th = (bottom - top - 20) / rows;
    people.forEach((p, i) => {
      const tx = 20 + (i % cols) * tw;
      const ty = top + Math.floor(i / cols) * th;
      let label: Val = V(p, 'pii_value');
      if (i === 0) label = r.chance(0.5) ? V(en ? 'You' : '我', 'text') : V(en ? `${p} (You)` : `${p}（我）`, 'pii_value', true);
      else if (i === 1) label = V(en ? `${p} (Host)` : `${p}（主持人）`, 'pii_value', true);
      putV(s, label, tx + 12, ty + th - 34, 13, { maxW: tw - 30 });
      if (r.chance(0.25)) {
        // 無視訊時的大字姓名
        put(s, p, tx + tw / 2 - textWidth(p, 22) / 2, ty + th / 2 - 14, 22, 'pii_value', { maxW: tw - 40 });
      }
    });
  }
  const tools = en ? ['Mute', 'Stop Video', 'Participants', 'Chat', 'Share Screen', 'Record', 'Reactions', 'Leave'] : ['靜音', '關閉視訊', '參與者', '聊天', '分享畫面', '錄影', '表情', '離開'];
  const ts = (mw - 40) / tools.length;
  tools.forEach((t, i) => {
    icon(s, 20 + i * ts + ts / 2 - 12, H - 62, 24);
    put(s, t, 20 + i * ts + ts / 2 - textWidth(t, 11) / 2, H - 32, 11, 'text');
  });
  if (panel === 'people') {
    const px = mw + 16;
    put(s, en ? `Participants (${people.length})` : `參與者（${people.length}）`, px, top, 15, 'text');
    let y = top + 36;
    for (const p of people) {
      if (y > H - 80) break;
      const b = put(s, p, px, y, 13, 'pii_value', { maxW: pw - 110 });
      if (r.chance(0.2)) put(s, en ? '(Guest)' : '（訪客）', px + (b ? b.rect.w + 8 : 120), y, 12, 'text');
      if (r.chance(0.25)) {
        y += 20;
        put(s, emailFor(r, en ? p : ''), px, y, 11, 'email', { maxW: pw - 30 });
      }
      y += 32;
    }
    if (y < H - 140) {
      put(s, en ? 'Invite' : '邀請', px, y + 10, 13, 'text');
      lv(s, en ? 'Passcode' : '密碼', V(r.digits(6), 'password'), px, y + 40, 13, { labelW: 90 });
    }
  } else if (panel === 'chat') {
    const px = mw + 16;
    put(s, en ? 'Meeting chat' : '會議聊天室', px, top, 15, 'text');
    let y = top + 36;
    while (y < H - 140) {
      const p = r.pick(people);
      put(s, en ? `From ${p} to Everyone` : `${p} 對所有人`, px, y, 11, 'pii_value', { inline: true, maxW: pw - 80 });
      putR(s, clock(r, en), W - 16, y, 11, 'text');
      y += 20;
      const v = r.chance(0.15) ? V(en ? `Passcode is ${r.digits(6)}` : `會議密碼 ${r.digits(6)}`, 'password', true) : sentence(s, 0.2, en);
      putV(s, v, px, y, 13, { maxW: pw - 30 });
      y += 36;
    }
    put(s, en ? 'Type message here…' : '輸入訊息…', px, H - 110, 13, 'placeholder');
  }
}

// ---------- 23. signup_form (mobile, PII form) ----------
function signupForm(s: S): void {
  const { r, W, H } = s;
  const en = s.lang === 'en';
  const L = (zh: string, e: string): string => T(s, zh, e);
  let y = statusBar(s, false);
  put(s, L('‹ 註冊會員', '‹ Create account'), 16, y + 4, 17, 'text');
  putR(s, L('步驟 2/3', 'Step 2 of 3'), W - 20, y + 8, 12, 'text');
  y += 46;
  const nm = name(s, en);
  const fields: Array<Field & { help?: string }> = [
    { label: L('姓名', 'Full name'), v: V(nm, 'pii_value'), ph: L('請輸入真實姓名', 'As shown on ID'), help: L('需與證件相同', 'Must match your ID') },
    en
      ? { label: 'SSN / ITIN', v: V(r.chance(0.5) ? itin(r) : `•••-••-${r.digits(4)}`, 'id_number'), ph: 'XXX-XX-XXXX' }
      : { label: '身分證字號', v: V(r.chance(0.8) ? fakeTwId(r) : maskMiddle(fakeTwId(r), 3, 3), 'id_number'), ph: '例：A123456789' },
    { label: L('出生日期', 'Date of birth'), v: V(birthday(s, en), 'pii_value'), ph: L('YYYY/MM/DD', 'MM/DD/YYYY') },
    { label: L('性別', 'Gender'), v: V(L(r.pick(['男', '女', '不透露']), r.pick(['Male', 'Female', 'Prefer not to say'])), 'input_value'), ph: L('請選擇', 'Select') },
    { label: L('手機號碼', 'Mobile number'), v: V(phone(s, en), 'phone'), ph: L('09xx-xxx-xxx', '(555) 000-0000') },
    { label: L('簡訊驗證碼', 'SMS code'), v: V(r.digits(6), 'password'), ph: L('請輸入 6 位數驗證碼', '6-digit code'), help: L(`重新發送（${r.int(5, 59)}s）`, `Resend (${r.int(5, 59)}s)`) },
    { label: 'Email', v: V(emailFor(r, en ? nm : ''), 'email'), ph: L('例：name@example.com', 'name@example.com') },
    { label: L('通訊地址', 'Home address'), v: V(address(s, en), 'pii_value'), ph: L('請輸入地址', 'Street, city, ZIP') },
    { label: L('職業', 'Occupation'), v: V(L(r.pick(['資訊業', '服務業', '學生', '自由業', '軍公教']), r.pick(['IT', 'Retail', 'Student', 'Self-employed', 'Teacher'])), 'input_value'), ph: L('請選擇', 'Select') },
    { label: L('年收入', 'Annual income'), v: V(L(r.pick(['50 萬以下', '50–80 萬', '80–120 萬', '120 萬以上']), r.pick(['Under $25k', '$25k–$50k', '$50k–$100k', 'Over $100k'])), 'input_value'), ph: L('請選擇', 'Select') },
    { label: L('推薦碼（選填）', 'Referral code (optional)'), v: V(alnum(r, 6), 'input_value'), ph: L('選填', 'Optional') },
    { label: L('設定密碼', 'Password'), v: V(dots(r), 'password'), ph: L('8–20 字元，含英數', '8–20 characters'), help: L('密碼強度：中', 'Strength: medium') },
    { label: L('確認密碼', 'Confirm password'), v: V(dots(r), 'password'), ph: L('再次輸入密碼', 'Re-enter password') },
  ];
  for (const fd of fields) {
    if (y > H - 130) break;
    put(s, fd.label, 20, y, 13, 'label', { maxW: W - 40 });
    const empty = r.chance(0.18);
    if (empty) put(s, fd.ph, 32, y + 28, 15, 'placeholder', { maxW: W - 64 });
    else putV(s, fd.v, 32, y + 28, 15, { maxW: W - 64 });
    y += 62;
    if (fd.help && r.chance(0.6)) {
      put(s, fd.help, 20, y - 6, 11, 'text');
      y += 16;
    }
  }
  put(s, L('□ 我已閱讀並同意服務條款與隱私權政策', '□ I agree to the Terms and Privacy Policy'), 20, H - 96, 12, 'text', { maxW: W - 40 });
  put(s, L('下一步', 'Next'), W / 2 - 24, H - 52, 16, 'text');
}

// ---------- 24. account_open_form (desktop, PII form) ----------
function accountOpenForm(s: S): void {
  const { r, W, H } = s;
  const en = s.lang === 'en';
  const L = (zh: string, e: string): string => T(s, zh, e);
  const firm = r.pick(['Tidewell Securities', 'Corvid Exchange', '潮汐證券', '青鷺投顧']);
  const top = appBar(s, firm, undefined, false);
  put(s, L('線上開戶', 'Open an account'), 60, top + 20, 22, 'text');
  put(s, L(`步驟 ${r.int(2, 4)} / 5・個人與財務資料`, `Step ${r.int(2, 4)} of 5 · Personal & financial profile`), 60, top + 56, 13, 'text');
  const sideW = W >= 1600 ? 380 : 300;
  const fw = W - sideW - 140;
  const cols = fw > 1000 ? 3 : 2;
  const cw = Math.floor(fw / cols);
  const nm = name(s, en);
  const sections: Array<[string, Field[]]> = [
    [L('基本資料', 'Personal information'), [
      { label: L('姓名', 'Legal name'), v: V(nm, 'pii_value'), ph: L('與證件相同', 'As on ID') },
      { label: L('出生日期', 'Date of birth'), v: V(birthday(s, en), 'pii_value'), ph: 'YYYY/MM/DD' },
      en ? { label: 'SSN / ITIN', v: V(itin(r), 'id_number'), ph: 'XXX-XX-XXXX' } : { label: '身分證字號', v: V(fakeTwId(r), 'id_number'), ph: '例：A123456789' },
      { label: L('國籍', 'Citizenship'), v: V(L('中華民國', 'United States'), 'input_value'), ph: L('請選擇', 'Select') },
    ]],
    [L('聯絡方式', 'Contact'), [
      { label: L('手機', 'Mobile'), v: V(phone(s, en), 'phone'), ph: L('請輸入手機', 'Mobile') },
      { label: 'Email', v: V(emailFor(r, en ? nm : ''), 'email'), ph: 'name@example.com' },
      { label: L('戶籍地址', 'Residential address'), v: V(address(s, en), 'pii_value'), ph: L('請輸入地址', 'Address'), w: 2 },
    ]],
    [L('職業與財務', 'Employment & finances'), [
      { label: L('就業狀態', 'Employment status'), v: V(L(r.pick(['受僱', '自營', '退休', '學生']), r.pick(['Employed', 'Self-employed', 'Retired', 'Student'])), 'input_value'), ph: L('請選擇', 'Select') },
      { label: L('任職公司', 'Employer'), v: V(r.pick(en ? CO_EN : CO_ZH), 'input_value'), ph: L('請輸入', 'Employer name') },
      { label: L('職稱', 'Job title'), v: V(r.pick(en ? JOB_EN : JOB_ZH), 'input_value'), ph: L('請輸入', 'Job title') },
      { label: L('年收入', 'Annual income'), v: V(en ? r.pick(['$50,000–$99,999', '$100,000–$199,999', 'Under $50,000']) : r.pick(['50–100 萬', '100–200 萬', '50 萬以下']), 'input_value'), ph: L('請選擇', 'Select') },
      { label: L('資產淨值', 'Net worth'), v: V(en ? r.pick(['$100k–$250k', '$250k–$1M', 'Under $100k']) : r.pick(['300 萬以下', '300–1000 萬', '1000 萬以上']), 'input_value'), ph: L('請選擇', 'Select') },
      { label: L('資金來源', 'Source of funds'), v: V(L(r.pick(['薪資', '投資收益', '繼承']), r.pick(['Salary', 'Investments', 'Inheritance'])), 'input_value'), ph: L('請選擇', 'Select') },
      { label: L('投資經驗', 'Investment experience'), v: V(L(r.pick(['1–3 年', '3–5 年', '無']), r.pick(['1–3 years', '3–5 years', 'None'])), 'input_value'), ph: L('請選擇', 'Select') },
      { label: L('風險承受度', 'Risk tolerance'), v: V(L(r.pick(['保守', '穩健', '積極']), r.pick(['Conservative', 'Moderate', 'Aggressive'])), 'input_value'), ph: L('請選擇', 'Select') },
    ]],
    [L('交割帳戶', 'Linked bank account'), [
      { label: L('銀行', 'Bank'), v: V(L(r.pick(['青鷺商業銀行', '海岬銀行']), r.pick(['Larkspur Bank', 'Fernway Credit Union'])), 'input_value'), ph: L('請選擇', 'Select') },
      { label: L('帳號', 'Account number'), v: V(fakeBankAccount(r), 'account'), ph: L('請輸入帳號', 'Account number') },
      { label: L('首次入金', 'Initial deposit'), v: V(en ? `$${withCommas(r.int(1, 100) * 100)}` : `NT$ ${withCommas(r.int(1, 100) * 1000)}`, 'input_value'), ph: L('選填', 'Optional') },
    ]],
  ];
  let y = top + 96;
  for (const [title, fs] of sections) {
    if (y > H - 100) break;
    put(s, title, 60, y, 16, 'text');
    y = formGrid(s, fs, 60, y + 32, cols, cw, 70, 14, 0.12) + 4;
  }
  put(s, L('儲存並繼續', 'Save and continue'), 60 + fw - 180, Math.min(y, H - 40), 15, 'text');
  const px = W - sideW - 30;
  let py = top + 96;
  put(s, L('為什麼需要這些資料？', 'Why do we ask?'), px, py, 15, 'text');
  py += 32;
  for (const line of en
    ? ['Regulations require us to verify', 'your identity and assess suitability.', 'Your information is encrypted.']
    : ['依法規須確認您的身分', '並評估投資適合度。', '您的資料將以加密方式保存。']) {
    put(s, line, px, py, 13, 'text', { maxW: sideW - 20 });
    py += 24;
  }
  py += 20;
  put(s, L(`開戶專線 ${tollFree(r, false)}`, `Questions? ${tollFree(r, true)}`), px, py, 13, 'text');
}

// =====================================================================
// OCR 雜訊（補充 fake.ts 的 ocrNoise）
// =====================================================================

/** 自訂 OCR 混淆：全半形冒號、@ 誤讀、連字號誤讀為「一」、rn/m、漏字、千分位逗點誤讀。真值不變。 */
function extraNoise(r: Rng, boxes: TextBox[], p: number): void {
  for (const b of boxes) {
    if (!r.chance(p)) continue;
    const before = b.text;
    // 含 example 網域的框不做字母層級的混淆（避免把保留網域改成看似真實的網域）
    const hasAt = /example\.(com|org|net)/.test(b.text);
    switch (r.int(0, 5)) {
      case 0:
        b.text = b.text.replace(/[:：]/, (c) => (c === ':' ? '：' : r.chance(0.5) ? ':' : ' '));
        break;
      case 1:
        b.text = b.text.replace('@', r.pick(['(a)', ' @', '@ ']));
        break;
      case 2:
        b.text = b.text.replace('-', r.pick(['一', '_', '~', '']));
        break;
      case 3:
        if (!hasAt) b.text = b.text.replace(/rn|m/, (m) => (m === 'm' ? 'rn' : 'm'));
        break;
      case 4: {
        const cs = [...b.text];
        if (!hasAt && cs.length > 6) {
          cs.splice(r.int(1, cs.length - 2), 1);
          b.text = cs.join('');
        }
        break;
      }
      case 5:
        b.text = b.text.replace(/(\d),(\d{3})/, (_m, a: string, c: string) => `${a}${r.pick(['.', '，', ' '])}${c}`);
        break;
    }
    if (b.text !== before) b.confidence = Math.max(0.45, Math.round((b.confidence - 0.12) * 1000) / 1000);
  }
}

// =====================================================================
// 版型表與主程式
// =====================================================================

type Frames = 'desktop' | 'mobile' | 'both';
type LayoutDef = { name: string; fn: (s: S) => void; frames: Frames; langs: Lang[]; piiForm: boolean };

export const LAYOUTS: LayoutDef[] = [
  { name: 'email_inbox', fn: emailInbox, frames: 'desktop', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'email_open', fn: emailOpen, frames: 'desktop', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'email_mobile', fn: emailMobile, frames: 'mobile', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'sheet_members', fn: sheetMembers, frames: 'desktop', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'crm_admin', fn: crmAdmin, frames: 'desktop', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'helpdesk_ticket', fn: helpdesk, frames: 'desktop', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'chat_group', fn: chatGroup, frames: 'desktop', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'chat_dm_mobile', fn: chatDm, frames: 'mobile', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'calendar_invite', fn: calendar, frames: 'desktop', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'ewallet_home', fn: walletHome, frames: 'mobile', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'ewallet_qrpay', fn: walletPay, frames: 'mobile', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'crypto_wallet', fn: crypto, frames: 'desktop', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'broker_en', fn: broker, frames: 'desktop', langs: ['en', 'en', 'mix'], piiForm: false },
  { name: 'forex_terminal', fn: forex, frames: 'desktop', langs: ['en', 'zh', 'mix'], piiForm: false },
  { name: 'bank_en_overview', fn: bankEn, frames: 'desktop', langs: ['en'], piiForm: false },
  { name: 'airline_passenger_form', fn: airlineForm, frames: 'desktop', langs: ['zh', 'en', 'mix'], piiForm: true },
  { name: 'boarding_pass', fn: boardingPass, frames: 'mobile', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'hotel_guest_form', fn: hotelForm, frames: 'both', langs: ['zh', 'en', 'mix'], piiForm: true },
  { name: 'seller_orders', fn: sellerOrders, frames: 'desktop', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'password_manager', fn: passwordManager, frames: 'desktop', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'account_security', fn: accountSecurity, frames: 'both', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'video_conf', fn: videoConf, frames: 'desktop', langs: ['zh', 'en', 'mix'], piiForm: false },
  { name: 'signup_form', fn: signupForm, frames: 'mobile', langs: ['zh', 'en', 'mix'], piiForm: true },
  { name: 'account_open_form', fn: accountOpenForm, frames: 'desktop', langs: ['zh', 'en', 'mix'], piiForm: true },
];

function buildScene(def: LayoutDef, seed: number, idx: number): Scene {
  const r = new Rng(seed);
  const lang = r.pick(def.langs);
  const mobile = def.frames === 'mobile' || (def.frames === 'both' && r.chance(0.45));
  const [W, H] = r.pick(mobile ? MOBILE : DESKTOP) as readonly [number, number];
  const id = `ty-${idx}`;
  const b = new SceneBuilder(r, id);
  const s: S = { r, b, W, H, lang, mobile };
  def.fn(s);
  // 少數場景加 OCR 雜訊（真值不變）
  if (r.chance(0.22)) ocrNoise(r, b.boxes, 0.05 + r.next() * 0.07);
  if (r.chance(0.15)) extraNoise(r, b.boxes, 0.05 + r.next() * 0.05);
  return {
    id,
    layout: def.name,
    split: 'dev',
    width: W,
    height: H,
    ctx: { frameWidth: W, frameHeight: H, locale: lang === 'en' ? 'en-US' : 'zh-TW' },
    boxes: b.boxes,
    truth: b.truth,
    icons: b.icons,
    isPiiForm: def.piiForm,
  };
}

/**
 * 產生 count 個場景。版型以「每輪打散、輪流」方式分配，確保各版型數量平均。
 * 完全由 seed 決定（只用 Rng）。
 */
export function generateTrainY(seed: number, count: number): Scene[] {
  const master = new Rng(seed * 7919 + 17);
  const out: Scene[] = [];
  let order: number[] = [];
  for (let i = 0; i < count; i++) {
    if (order.length === 0) {
      order = LAYOUTS.map((_l, k) => k);
      for (let k = order.length - 1; k > 0; k--) {
        const j = master.int(0, k);
        [order[k], order[j]] = [order[j] as number, order[k] as number];
      }
    }
    const def = LAYOUTS[order.shift() as number] as LayoutDef;
    out.push(buildScene(def, master.int(1, 2147483646), i));
  }
  return out;
}
