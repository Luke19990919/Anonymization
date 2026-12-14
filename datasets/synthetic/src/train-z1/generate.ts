/**
 * train-z1：通訊與通知畫面（名字、電話、地址出現在沒有欄位標籤的流水文字裡）。
 *
 * 獨立撰寫的場景產生器：OS 通知（鎖定畫面／通知中心／橫幅）、聊天列表與對話、
 * email 收件匣／信件／討論串／撰寫、群組成員、行事曆邀請與週曆、留言串、通話紀錄、
 * 語音信箱、簡訊驗證碼、物流與訂位訊息、聯絡人、活動動態、視訊會議、活動報名表。
 *
 * 真值依 datasets/synthetic/ANNOTATION-GUIDE.md（v3）。所有個資皆為隨機合成，
 * email 只用 example.com / .org / .net；App 與公司名稱皆為虛構。
 *
 * 額外 OCR 雜訊（見 README）：標籤與值黏成一框、I/l/1 O/0 S/5 B/8 混淆、
 * 捲動造成的半截文字框（上下邊緣裁切），以及 fake.ts 的 ocrNoise。
 */
import type { Rect, Scene, TextBox, Truth, TruthKind } from '../schema.js';
import {
  Rng,
  SceneBuilder,
  SENSITIVE_KINDS,
  fakeAddress,
  fakeBankAccount,
  fakeBirthday,
  fakeCard,
  fakeEmail,
  fakeLandline,
  fakeMaskedAccount,
  fakeMaskedCard,
  fakeMobile,
  fakeName,
  fakeNameEn,
  fakeTwId,
  fmtAmount,
  maskMiddle,
  ocrNoise,
  textWidth,
} from '../fake.js';

// =====================================================================
// 基本工具
// =====================================================================

type Lang = 'zh' | 'en' | 'mix';
type Dev = 'phone' | 'tablet' | 'desktop';
type Words = string | readonly string[];

interface Noise {
  /** 標籤與值黏成一框的機率（每次 lv 呼叫）。 */
  glue: number;
  /** 捲動半截框：內容超出畫面、上下邊緣裁切。 */
  scroll: boolean;
  /** I/l/1、O/0、S/5、B/8 字元混淆。 */
  confuse: boolean;
  /** fake.ts 的 ocrNoise。 */
  ocr: boolean;
}

const FRAMES: Record<Dev, ReadonlyArray<readonly [number, number]>> = {
  desktop: [
    [1920, 1080], [1920, 1080], [1440, 900], [2560, 1440], [1280, 800], [1366, 768], [1536, 864], [1680, 1050], [1920, 1200],
  ],
  phone: [[430, 932], [390, 844], [375, 812], [412, 915], [360, 800], [393, 852]],
  tablet: [[820, 1180], [1024, 1366], [1180, 820], [768, 1024], [1366, 1024], [834, 1194]],
};

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const lh = (f: number): number => Math.round(f * 1.2);
const pad2 = (n: number): string => String(n).padStart(2, '0');
const cw = (ch: string, f: number): number => (/[\u0000-ÿ]/.test(ch) ? f * 0.56 : f);

/** 截斷到 maxW 寬（UI 省略號）。 */
function ellip(text: string, f: number, maxW: number): string {
  if (textWidth(text, f) <= maxW) return text;
  let w = cw('…', f);
  let out = '';
  for (const ch of text) {
    const d = cw(ch, f);
    if (w + d > maxW) break;
    out += ch;
    w += d;
  }
  return out.length ? out.trimEnd() + '…' : text.slice(0, 1);
}

// ---------- 帶有敏感片段的流水文字 ----------
type Part = string | readonly [string, TruthKind] | Msg;
type Span = { s: number; e: number; k: TruthKind };
interface Msg {
  text: string;
  spans: Span[];
}

function M(...parts: Part[]): Msg {
  let text = '';
  const spans: Span[] = [];
  for (const p of parts) {
    if (typeof p === 'string') {
      text += p;
    } else if (!Array.isArray(p)) {
      // 巢狀 Msg：保留其中的個資片段
      const sub = p as Msg;
      for (const sp of sub.spans) spans.push({ s: sp.s + text.length, e: sp.e + text.length, k: sp.k });
      text += sub.text;
    } else {
      const [v, k] = p as readonly [string, TruthKind];
      if (SENSITIVE_KINDS.has(k)) spans.push({ s: text.length, e: text.length + v.length, k });
      text += v;
    }
  }
  return { text, spans };
}

/** 一個框同時含多種個資時，以這個順序決定 kind（越前面越優先）。 */
const PRIO: readonly TruthKind[] = [
  'password', 'id_number', 'card', 'account', 'phone', 'email', 'pii_value', 'input_value', 'balance_labeled', 'balance_unlabeled', 'notification_text',
];

function kindFor(m: Msg, a: number, b: number): { kind: TruthKind; extra: Partial<Truth>; span?: Span } {
  let best: Span | undefined;
  for (const sp of m.spans) {
    if (sp.s < b && sp.e > a && (!best || PRIO.indexOf(sp.k) < PRIO.indexOf(best.k))) best = sp;
  }
  if (!best) return { kind: 'text', extra: {} };
  let ta = a;
  let tb = b;
  while (ta < tb && /\s/.test(m.text.charAt(ta))) ta++;
  while (tb > ta && /\s/.test(m.text.charAt(tb - 1))) tb--;
  const exact = m.spans.length === 1 && ta >= best.s && tb <= best.e;
  return { kind: best.k, extra: exact ? {} : { inline: true }, span: best };
}

/** 斷行：拉丁字以單字為單位，中文逐字；回傳各行 [start, end)。 */
function wrapRanges(text: string, f: number, maxW: number): Array<[number, number]> {
  const res: Array<[number, number]> = [];
  const re = /[\x21-\xff]+|\s+|[^]/g;
  let ls = -1;
  let le = -1;
  let lw = 0;
  const flush = (): void => {
    if (ls >= 0) {
      let e = le;
      while (e > ls && /\s/.test(text.charAt(e - 1))) e--;
      if (e > ls) res.push([ls, e]);
    }
    ls = -1;
    le = -1;
    lw = 0;
  };
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const s = m.index;
    const tok = m[0];
    const e = s + tok.length;
    if (/^\s/.test(tok)) {
      if (ls >= 0) {
        le = e;
        lw += textWidth(tok, f);
      }
      continue;
    }
    const tw = textWidth(tok, f);
    if (ls >= 0 && lw + tw > maxW) flush();
    if (ls < 0) {
      ls = s;
      le = s;
      lw = 0;
    }
    if (lw + tw <= maxW) {
      le = e;
      lw += tw;
      continue;
    }
    for (let i = s; i < e; i++) {
      const w1 = cw(text.charAt(i), f);
      if (lw + w1 > maxW && le > ls) {
        flush();
        ls = i;
        le = i;
        lw = 0;
      }
      le = i + 1;
      lw += w1;
    }
  }
  flush();
  return res;
}

// =====================================================================
// 場景上下文
// =====================================================================

interface LvOpt {
  below?: boolean;
  vf?: number;
  gap?: number;
  vx?: number | undefined;
  inlineP?: number;
  extra?: Partial<Truth>;
}

class C {
  readonly b: SceneBuilder;
  readonly sc: number;
  readonly ui: 'zh' | 'en';
  isPiiForm = false;

  constructor(
    readonly r: Rng,
    prefix: string,
    readonly W: number,
    readonly H: number,
    readonly dev: Dev,
    readonly lang: Lang,
    readonly nz: Noise,
  ) {
    this.b = new SceneBuilder(r, prefix);
    this.ui = lang === 'zh' ? 'zh' : lang === 'en' ? 'en' : r.chance(0.5) ? 'zh' : 'en';
    this.sc = dev === 'phone' ? 1 : dev === 'tablet' ? 1.08 : W >= 2400 ? 1.3 : W >= 1900 ? 1 : W >= 1600 ? 0.95 : 0.9;
  }

  /** UI 語言（混合場景偶爾切換）。 */
  uz(): boolean {
    const z = this.ui === 'zh';
    return this.lang === 'mix' && this.r.chance(0.15) ? !z : z;
  }
  /** 介面用語：依語言挑一個措辭變體。 */
  L(zh: Words, en: Words): string {
    const v = this.uz() ? zh : en;
    return typeof v === 'string' ? v : this.r.pick(v);
  }
  /** 內容（人名、訊息）是否用中文。 */
  cz(): boolean {
    return this.r.chance(this.lang === 'zh' ? 0.88 : this.lang === 'en' ? 0.15 : 0.5);
  }
  fs(base: number, jit = 1): number {
    return clamp(Math.round((base + this.r.int(-jit, jit)) * this.sc), 11, 28);
  }
  px(v: number): number {
    return Math.round(v * this.sc);
  }
  add(text: string, x: number, y: number, f: number, kind: TruthKind, extra: Partial<Truth> = {}): TextBox {
    return this.b.add(text, Math.max(0, x), y, f, kind, extra);
  }
  addW(text: string, x: number, y: number, f: number, kind: TruthKind, maxW: number, extra: Partial<Truth> = {}): TextBox {
    const t = ellip(text, f, Math.max(f, maxW));
    return this.add(t, x, y, f, kind, t !== text ? { ...extra, fragment: true } : extra);
  }
  addR(text: string, right: number, y: number, f: number, kind: TruthKind, extra: Partial<Truth> = {}): TextBox {
    return this.add(text, right - textWidth(text, f), y, f, kind, extra);
  }
  addC(text: string, cx: number, y: number, f: number, kind: TruthKind, extra: Partial<Truth> = {}): TextBox {
    return this.add(text, cx - textWidth(text, f) / 2, y, f, kind, extra);
  }
  /** 單行 Msg（必要時省略號截斷），kind 依可見部分決定。 */
  addM(m: Msg, x: number, y: number, f: number, maxW = 1e9, align: 'l' | 'r' | 'c' = 'l'): TextBox {
    const t = ellip(m.text, f, Math.max(f, maxW));
    const cut = t !== m.text;
    const vis = cut && t.endsWith('…') ? t.length - 1 : t.length;
    const ke = kindFor(m, 0, vis);
    const { kind } = ke;
    const extra: Partial<Truth> = cut && (ke.span ? ke.span.e > vis : true) ? { ...ke.extra, fragment: true } : ke.extra;
    if (align === 'r') return this.addR(t, x, y, f, kind, extra);
    if (align === 'c') return this.addC(t, x, y, f, kind, extra);
    return this.add(t, x, y, f, kind, extra);
  }
  meta(text: string, x: number, y: number, f: number): TextBox {
    return this.add(text, x, y, f, 'notification_meta', { optional: true });
  }
  metaR(text: string, right: number, y: number, f: number): TextBox {
    return this.addR(text, right, y, f, 'notification_meta', { optional: true });
  }
  icon(x: number, y: number, s: number): void {
    this.b.icons.push({ x: Math.round(Math.max(0, x)), y: Math.round(y), w: Math.round(s), h: Math.round(s) });
  }
  /** 清單迴圈的下限：捲動雜訊時刻意超出畫面。 */
  lim(margin: number): number {
    return this.nz.scroll ? this.H * 1.45 : this.H - margin;
  }
  /** 標籤 + 值；可能黏成一框（雜訊）或 UI 本身就是同框。回傳下一行 y。 */
  lv(label: string, value: string, x: number, y: number, f: number, kind: TruthKind, o: LvOpt = {}): number {
    const r = this.r;
    const vf = o.vf ?? f;
    const sens = SENSITIVE_KINDS.has(kind);
    const inl: Partial<Truth> = sens ? { inline: true, ...o.extra } : { ...o.extra };
    const bare = label.replace(/[\s:：]+$/, '');
    if (this.nz.glue > 0 && r.chance(this.nz.glue)) {
      const glued = bare + r.pick(['', '', '', ':', '：']) + value.replace(/^\s+/, '');
      this.add(glued, x, y, vf, kind, inl);
      return y + lh(vf) + 4;
    }
    if (r.chance(o.inlineP ?? 0.18)) {
      const sep = /[:：]$/.test(label) ? ' ' : r.pick([': ', '：', ' ', '  ']);
      this.add(label + sep + value, x, y, vf, kind, inl);
      return y + lh(vf) + 4;
    }
    const lb = this.add(label, x, y, f, 'label');
    if (o.below) {
      this.add(value, x, y + lh(f) + 2, vf, kind, o.extra ?? {});
      return y + lh(f) + 2 + lh(vf) + 4;
    }
    const vx = o.vx ?? x + lb.rect.w + (o.gap ?? r.int(8, 20));
    this.add(value, vx, y + (f - vf) / 2, vf, kind, o.extra ?? {});
    return y + Math.max(lh(f), lh(vf)) + 4;
  }
}

/** 多行流水文字：每行一框；含敏感片段的行標成該 kind（非整行時 inline）。 */
function emitMsg(
  c: C,
  m: Msg,
  x: number,
  y: number,
  f: number,
  maxW: number,
  o: { right?: number; maxLines?: number; nkind?: TruthKind; gap?: number; center?: number } = {},
): { h: number; w: number; n: number } {
  let ranges = wrapRanges(m.text, f, Math.max(f * 2, maxW));
  let cut = false;
  if (o.maxLines && ranges.length > o.maxLines) {
    ranges = ranges.slice(0, o.maxLines);
    cut = true;
  }
  const gap = o.gap ?? Math.round(f * 0.25);
  let cy = y;
  let wmax = 0;
  ranges.forEach(([a, b], i) => {
    let t = m.text.slice(a, b);
    if (cut && i === ranges.length - 1) t = ellip(t + '……', f, maxW);
    const ke: { kind: TruthKind; extra: Partial<Truth>; span?: Span } = o.nkind ? { kind: o.nkind, extra: {} } : kindFor(m, a, b);
    // 值被換行拆開或被行數上限截掉 → fragment（每一段都標）
    const split = o.nkind ? ranges.length > 1 || cut : ke.span !== undefined && (ke.span.s < a || ke.span.e > b);
    if (split) ke.extra = { ...ke.extra, fragment: true };
    const w = textWidth(t, f);
    wmax = Math.max(wmax, w);
    const xx = o.right !== undefined ? o.right - w : o.center !== undefined ? o.center - w / 2 : x;
    c.add(t, xx, cy, f, ke.kind, ke.extra);
    cy += lh(f) + gap;
  });
  return { h: Math.max(0, cy - y - gap), w: wmax, n: ranges.length };
}

// =====================================================================
// 假資料（人、訊息、通知）
// =====================================================================

const EN_FIRST = [
  'Hannah', 'Oliver', 'Priya', 'Marcus', 'Sofia', 'Daniel', 'Yuki', 'Ethan', 'Chloe', 'Rafael', 'Nadia', 'Leo', 'Ava', 'Mateo', 'Zoe',
  'Isaac', 'Mila', 'Owen', 'Lena', 'Felix', 'Iris', 'Grace', 'Kevin', 'Tony', 'Dana', 'Ruth', 'Simon', 'Clara', 'Jonah', 'Elise',
];
const EN_LAST = [
  'Lee', 'Chen', 'Okafor', 'Larsen', 'Novak', 'Patel', 'Moreau', 'Fischer', 'Tanaka', 'Reyes', 'Lin', 'Huang', 'Wang', 'Tsai', 'Hsu',
  'Kowalski', 'Brennan', 'Duarte', 'Sato', 'Whitfield', 'Abernathy', 'Quinlan', 'Marsh', 'Ferreira',
];
const ROMAN = ['yuchen', 'peiyu', 'chiahao', 'tingwei', 'hsinyi', 'weiting', 'yating', 'chunhao', 'mei', 'ken', 'amy', 'jason', 'shufen', 'kuanyu'];
const DOMAINS = ['example.com', 'example.org', 'example.net', 'mail.example.com', 'corp.example.com', 'example.com'];

interface Person {
  zh: boolean;
  name: string;
  first: string;
  last: string;
  honor: string;
  initials: string;
  email: string;
  phone: string;
  handle: string;
}

function usPhone(r: Rng): string {
  const a = r.pick(['206', '312', '415', '617', '718', '512', '303', '971']);
  const d = r.digits(2);
  return r.pick([`(${a}) 555-01${d}`, `+1 ${a}-555-01${d}`, `${a}.555.01${d}`, `+1 (${a}) 555-01${d}`]);
}

function person(c: C, zh = c.cz()): Person {
  const r = c.r;
  if (zh) {
    const name = fakeName(r);
    const last = name.slice(0, 1);
    const first = name.slice(1);
    const handle = r.pick(ROMAN) + r.pick(['', '_', '.']) + (r.chance(0.4) ? r.pick(ROMAN) : '') + r.digits(r.int(0, 4));
    return {
      zh,
      name,
      first,
      last,
      honor: last + r.pick(['先生', '小姐', '經理', '老師']),
      initials: first.length >= 2 ? first : name,
      email: r.chance(0.5) ? fakeEmail(r) : `${handle}@${r.pick(DOMAINS)}`,
      phone: r.chance(0.85) ? fakeMobile(r) : fakeLandline(r),
      handle,
    };
  }
  let first: string;
  let last: string;
  if (r.chance(0.25)) {
    const parts = fakeNameEn(r).split(' ');
    first = parts[0] ?? 'Amy';
    last = parts[1] ?? 'Lin';
  } else {
    first = r.pick(EN_FIRST);
    last = r.pick(EN_LAST);
  }
  const lf = first.toLowerCase();
  const ll = last.toLowerCase();
  const handle = r.pick([`${lf}.${ll}`, `${lf}_${ll}`, `${lf.charAt(0)}${ll}`, `${lf}${r.digits(2)}`, `${lf}${ll.charAt(0)}`]);
  return {
    zh,
    name: `${first} ${last}`,
    first,
    last,
    honor: `${r.pick(['Ms.', 'Mr.', 'Dr.', 'Mx.'])} ${last}`,
    initials: first.charAt(0) + last.charAt(0),
    email: `${r.pick([`${lf}.${ll}`, `${lf.charAt(0)}${ll}`, `${lf}${r.digits(2)}`, handle])}@${r.pick(DOMAINS)}`,
    phone: r.chance(0.5) ? usPhone(r) : fakeMobile(r),
    handle,
  };
}

function addrEn(r: Rng): string {
  const unit = r.pick(['', ', Apt 4C', ', Unit 12', ', Suite 300', ', Apt 2B']);
  return `${r.int(12, 9800)} ${r.pick(['Larkspur', 'Juniper', 'Halverson', 'Wren', 'Copperfield', 'Ashgrove', 'Bellmont'])} ${r.pick(['St', 'Ave', 'Rd', 'Lane', 'Blvd'])}${unit}, ${r.pick(['Larkhaven', 'Elmbridge', 'Copperton', 'Westmere', 'Briarford'])}, ${r.pick(['WA', 'OR', 'CA', 'TX', 'NY'])} ${r.digits(5)}`;
}
const addr = (c: C, zh = c.cz()): string => (zh ? fakeAddress(c.r) : addrEn(c.r));

function plate(r: Rng): string {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let s = '';
  for (let i = 0; i < 3; i++) s += L.charAt(r.int(0, L.length - 1));
  return r.chance(0.7) ? `${s}-${r.digits(4)}` : `${r.digits(4)}-${s.slice(0, 2)}`;
}

function pw(r: Rng): string {
  return r.pick([
    `${r.pick(['sunny', 'mango', 'tiger', 'blue', 'home'])}${r.digits(4)}`,
    `${r.digits(4)}#`,
    `${r.pick(['Kx', 'Qa', 'Zm', 'Pt'])}${r.digits(2)}${r.pick(['!w', '@r', '$e'])}${r.digits(2)}`,
    r.digits(6),
  ]);
}

const CHAT_APPS = ['Chatly', 'Parley', '聊聊', 'Kumo Chat', 'LoopTalk', 'Murmur', 'Hoot'];
const MAIL_APPS = ['Postbox', 'Inkwell Mail', '信鴿郵件', 'Mailroom', 'Quill'];
const CAL_APPS = ['Daybook', 'Agenda+', '行事曆', 'Calendo'];
const DELIV_APPS = ['速達物流', 'ParcelPath', '快遞鳥', 'Tidewater Express'];
const BANK_APPS = ['星河銀行', 'Harbor Bank', '禾豐銀行', 'Lumen Pay'];
const SOCIAL_APPS = ['Pinwheel', '圈圈', 'Mosaic', 'Kite'];
const WORK_APPS = ['Teamboard', 'Stackwise', '協作盤', 'Relay Desk'];
const RIDE_APPS = ['GoRide', '叫車通', 'Hopcab'];
const SHOP_APPS = ['好物市集', 'Marketeer', '小鎮選物', 'Cartwheel'];
const BIZ_ZH = ['雲帆科技', '青禾設計', '北辰物流', '晴空旅宿', '木棉文創', '星河資訊', '藍鯨顧問', '和光診所', '山嵐餐酒館'];
const BIZ_EN = ['Bluefinch Studio', 'Harbor & Pine', 'Quillstone Partners', 'Lumenrise', 'Orchid Lane Travel', 'Copperleaf Analytics', 'Brightmoor Clinic', 'Saltmarsh Bistro', 'Fernbrook Hotel'];
const STORES = ['好鄰居超商 光復門市', '安心便利 民生店', 'QuickStop 中山店', '日日超商 文化門市', 'Corner Mart #2281'];
const GROUPS_ZH = ['家庭群組', '大學同學會', '三年二班家長', '週末羽球團', 'Q4 行銷專案', '設計部', '租屋群', '登山社', '產品週會'];
const GROUPS_EN = ['Family', 'Design Team', 'Weekend Hikers', 'Project Falcon', 'Book Club', 'Roommates', 'Launch war room', 'Pickup soccer'];

const biz = (c: C): string => (c.uz() ? c.r.pick(BIZ_ZH) : c.r.pick(BIZ_EN));
const groupName = (c: C): string => (c.uz() ? c.r.pick(GROUPS_ZH) : c.r.pick(GROUPS_EN));

const ZH_CHAT = [
  '好的，我晚點看', '明天早上十點開會喔', '收到！', '報告我已經上傳到雲端了', '午餐要吃什麼？', '哈哈哈哈', '這個版本看起來不錯',
  '我在路上了，大概十分鐘到', '記得帶筆電', '可以幫我確認一下時間嗎', '謝謝你！', '週五前要交喔', '我先下線了', '剛剛的會議記錄在這裡',
  '好喔', '沒問題', '等我一下', '簡報第 5 頁的數字要再對一下', '今天會下雨，記得帶傘', '我覺得 B 方案比較好', '已經處理好了',
  '晚上要不要一起吃飯', '那就這樣決定囉', '檔案太大傳不上去', '這週的值班表更新了', '明天放假嗎？', '先這樣，有問題再說', '讚', '我再問問看',
];
const EN_CHAT = [
  'Sounds good, I will take a look later', 'Running 10 min late, sorry!', 'Can we move the sync to 3pm?', 'Thanks!', 'Just pushed the new draft',
  'lol', 'Who is bringing snacks on Friday?', 'Deck is in the shared folder', 'Let me check and get back to you', 'Approved', 'On my way',
  'Nice work on the demo today', 'Did anyone book the room?', 'Can you review my PR when you get a chance', 'Happy Friday everyone',
  'I will be offline tomorrow', 'Updated the timeline, see slide 4', 'Lunch at 12:30?', 'ok', 'Got it, thanks', 'The build is green again',
  'Sending the invoice now', 'Weather looks bad this weekend', 'Haha same', 'Any update on the contract?',
];

/** 聊天訊息；pPii 的機率夾帶個資片段。 */
function chatMsg(c: C, pPii = 0.3, zh = c.cz()): Msg {
  const r = c.r;
  if (!r.chance(pPii)) return M(r.pick(zh ? ZH_CHAT : EN_CHAT));
  const p = person(c, r.chance(0.8) ? zh : !zh);
  const Z = (a: readonly string[], b: readonly string[]): string => r.pick(zh ? a : b);
  switch (r.int(0, 13)) {
    case 0:
    case 1:
      return M(Z(['我的手機是 ', '有事打 ', '他的電話 ', '新號碼：', '可以打這支 '], ['My number is ', 'Call me at ', 'You can reach her at ', 'New cell: ', 'Text me at ']), [p.phone, 'phone'], Z(['', ' 找我', '，晚上比較方便'], ['', ' anytime', ' after 6']));
    case 2:
      return M(Z(['寄到 ', '我的信箱是 ', '請 cc 給 ', '改寄這個信箱 '], ['Send it to ', 'My email is ', 'Please cc ', 'Use this one: ']), [p.email, 'email'], Z(['', ' 就可以', ' 謝謝'], ['', ' thanks', ' please']));
    case 3:
      return M(Z(['地址是 ', '包裹寄到 ', '我搬家了，新地址 ', '來我家，地址 '], ['Ship it to ', 'New address: ', 'Come to my place: ', 'Pick me up at home, ']), [addr(c, zh ? r.chance(0.9) : r.chance(0.2)), 'pii_value']);
    case 4:
      return M(Z(['@', '@', ''], ['@', '@', '']), [r.chance(0.5) ? p.name : p.first, 'pii_value'], Z([' 你看一下', ' 麻煩確認', ' 這個交給你', ' 幫忙回覆客戶'], [' can you take a look?', ' ptal', ' thoughts?', ' this one is yours']));
    case 5:
      return M(Z(['剛剛 ', '', '我跟 ', '請找 '], ['', 'I talked to ', 'Spoke with ', 'Ask ']), [r.chance(0.6) ? p.name : p.honor, 'pii_value'], Z([' 打來找你', ' 說他會晚到', ' 討論過了', ' 處理'], [' will join later', ' about the budget', ' yesterday', ' for the keys']));
    case 6:
      return M(Z(['Wi-Fi 密碼是 ', '大門密碼 ', '共用帳號的密碼：', '置物櫃密碼 '], ['Wifi password is ', 'Door code: ', 'Temp password: ', 'Locker code ']), [pw(r), 'password']);
    case 7:
      return M(Z(['我的帳號是 ', '加我 ', '員工編號 ', '會員編號 '], ['My username is ', 'Add me: ', 'Employee ID ', 'Member no. ']), [r.chance(0.6) ? p.handle : `${r.pick(['E', 'M', 'A'])}${r.digits(r.int(5, 8))}`, 'account']);
    case 8:
      return M(Z(['我生日是 ', '她生日 ', '小孩生日 '], ['My birthday is ', 'DOB ', 'Her birthday: ']), [fakeBirthday(r), 'pii_value']);
    case 9:
      return M(Z(['我今天', '小孩', '昨天'], ['I have ', 'Kid has ', 'Down with ']), [r.pick(zh ? ['發燒 38.5 度', '喉嚨痛', '偏頭痛', '急性腸胃炎', '扭到腳踝', '過敏性鼻炎發作'] : ['a fever', 'a migraine', 'strep throat', 'a sprained ankle', 'the flu']), 'pii_value'], Z(['，請假一天', '，晚點回覆', ''], [', taking the day off', ', will be slow to reply', '']));
    case 10:
      return M(Z(['車牌 ', '我的車 ', '接送車號 '], ['My car is ', 'Plate ', 'Look for ']), [plate(r), 'pii_value'], Z([' 停在 B2', ' 在門口', ''], [' in lot B', ' out front', '']));
    case 11:
      return r.chance(0.6)
        ? M(Z(['身分證字號 ', '幫我訂票用：'], ['ID for the booking: ', 'ARC no. ']), [fakeTwId(r), 'id_number'])
        : M(Z(['SSN 末四碼 ', '護照號碼 '], ['SSN ', 'Passport no. ']), [r.chance(0.5) ? `•••-••-${r.digits(4)}` : `${r.pick(['X', 'P', 'K'])}${r.digits(8)}`, 'id_number']);
    case 12:
      return M(Z(['轉帳到 ', '我的帳號 ', '匯到這個戶頭 '], ['Wire to account ', 'Send to ', 'Account: ']), [fakeBankAccount(r), 'account']);
    default:
      return M([p.name, 'pii_value'], Z([' 的電話是 ', ' 手機 '], [' - cell ', '\'s number is ']), [p.phone, 'phone']);
  }
}

function otpMsg(c: C, brand?: string): Msg {
  const r = c.r;
  const code = r.digits(r.pick([4, 6, 6, 6, 8]));
  const b = brand ?? r.pick([...BANK_APPS, ...CHAT_APPS, ...SHOP_APPS]);
  if (c.uz()) {
    return r.pick([
      () => M(`【${b}】您的驗證碼為 `, [code, 'password'], `，${r.int(3, 10)} 分鐘內有效，請勿提供給他人。`),
      () => M(`${b} 登入驗證碼：`, [code, 'password'], '。若非本人操作請忽略此訊息。'),
      () => M(`[${b}] 交易授權碼 `, [code, 'password'], `，交易金額 NT$${r.int(100, 9000)}，切勿告知他人`),
      () => M(`您正在變更 ${b} 密碼，確認碼 `, [code, 'password']),
      () => M(`${b}：一次性密碼 `, [code, 'password'], ' (有效期限 5 分鐘)'),
    ])();
  }
  return r.pick([
    () => M(`Your ${b} verification code is `, [code, 'password'], `. It expires in ${r.int(3, 15)} minutes.`),
    () => M('', [code, 'password'], ` is your ${b} sign-in code. Do not share it with anyone.`),
    () => M(`${b}: use `, [code, 'password'], ` to confirm your payment of $${r.int(5, 900)}.00`),
    () => M(`Security code for ${b}: `, [code, 'password']),
    () => M(`[${b}] One-time passcode: `, [code, 'password'], '. Never share this code.'),
  ])();
}

function bankMsg(c: C): Msg {
  const r = c.r;
  const amt = fmtAmount(r, r.int(80, 60000), c.uz() ? r.pick(['ntd_prefix', 'ntd_suffix', 'twd'] as const) : 'dollar');
  const t = `${r.int(1, 12)}/${pad2(r.int(1, 28))} ${pad2(r.int(0, 23))}:${pad2(r.int(0, 59))}`;
  if (c.uz()) {
    return r.pick([
      () => M('您的帳戶 ', [fakeMaskedAccount(r), 'account'], ` 於 ${t} 轉出 ${amt}`),
      () => M('您的信用卡 ', [fakeMaskedCard(r).replace(/\*{4}[ -]\*{4}[ -]/, ''), 'card'], ` 消費 ${amt}，如有疑問請洽客服`),
      () => M(`轉帳成功：${amt} 已轉入 `, [maskMiddle(fakeBankAccount(r).replace(/-/g, ''), 3, 4), 'account']),
      () => M('您的帳戶 ', [`*${r.digits(4)}`, 'account'], ` 入帳 ${amt}，可用餘額 `, [fmtAmount(r, r.int(1000, 300000), 'ntd_prefix'), 'balance_labeled']),
    ])();
  }
  return r.pick([
    () => M('Your card ending ', [r.digits(4), 'card'], ` was charged ${amt} at ${r.pick(BIZ_EN)}.`),
    () => M('Transfer of ', amt, ' from account ', [`••••${r.digits(4)}`, 'account'], ' completed.'),
    () => M(`Deposit of ${amt} received. Available balance: `, [fmtAmount(r, r.int(1000, 90000), 'dollar', 2), 'balance_labeled']),
  ])();
}

function deliveryMsg(c: C): Msg {
  const r = c.r;
  const p = person(c);
  const code = r.digits(r.pick([4, 6]));
  const store = r.pick(STORES);
  if (c.uz()) {
    return r.pick([
      () => M(`【${r.pick(DELIV_APPS)}】`, [p.name, 'pii_value'], ` 您好，您的包裹已送達 ${store}，取件碼 `, [code, 'password'], '，請於 7 日內取件。'),
      () => M('您的包裹今日由司機 ', [p.honor, 'pii_value'], ' 配送，聯絡電話 ', [person(c, true).phone, 'phone']),
      () => M('包裹將送往 ', [fakeAddress(r), 'pii_value'], `，預計 ${r.int(12, 21)}:00 前送達`),
      () => M(`訂單 ${r.pick(['SO', 'TW', ''])}${r.digits(10)} 已出貨，追蹤號碼 ${r.digits(12)}`),
      () => M(`您的包裹已放置於管理室，簽收人 `, [p.name, 'pii_value']),
    ])();
  }
  return r.pick([
    () => M('Hi ', [p.first, 'pii_value'], `, your parcel is ready at ${store}. Pickup code: `, [code, 'password']),
    () => M('Out for delivery to ', [addr(c), 'pii_value'], '. Arriving by 6 PM.'),
    () => M('Your courier ', [p.first, 'pii_value'], ' is nearby. Call ', [person(c, false).phone, 'phone'], ' if needed.'),
    () => M(`Order #${r.digits(8)} has shipped. Tracking 1Z${r.digits(14)}`),
    () => M('Delivered. Signed for by ', [p.name, 'pii_value'], '.'),
  ])();
}

const EVT_ZH = ['週會', '產品評審', '設計討論', '客戶簡報', '季度規劃', '讀書會', '健身', '團隊午餐', 'Sprint 回顧', '預算審查', '牙醫', '專注時間'];
const EVT_EN = ['Weekly sync', 'Design review', 'Customer demo', 'Quarterly planning', 'Focus time', 'Team lunch', 'Retro', 'All hands', 'Budget review', 'Dentist', 'Gym'];
const ROOMS = ['會議室 A', '3F 大會議室', 'Room Orion', '線上會議', 'Huddle Room 2', 'Room Kestrel', '7F 討論區'];

function eventTitle(c: C): Msg {
  const r = c.r;
  const zh = c.uz();
  if (r.chance(0.55)) return M(r.pick(zh ? EVT_ZH : EVT_EN));
  const p = person(c);
  return r.pick(
    zh
      ? [
          () => M('1:1 ', [p.name, 'pii_value']),
          () => M([p.name, 'pii_value'], ' 生日'),
          () => M('與 ', [p.name, 'pii_value'], ' 面試'),
          () => M('和 ', [p.honor, 'pii_value'], ' 午餐'),
          () => M('回診：', [r.pick(['膝蓋韌帶復健', '糖尿病追蹤', '氣喘複診', '甲狀腺檢查']), 'pii_value']),
        ]
      : [
          () => M('1:1 ', [p.first, 'pii_value'], ' / me'),
          () => M('Call with ', [p.name, 'pii_value']),
          () => M('Interview: ', [p.name, 'pii_value'], ' (Backend)'),
          () => M([p.name, 'pii_value'], '\'s birthday'),
          () => M('Follow-up: ', [r.pick(['asthma check', 'knee ACL rehab', 'thyroid panel', 'migraine consult']), 'pii_value']),
        ],
  )();
}

function hm(c: C): string {
  const r = c.r;
  return `${r.int(1, 12)}:${pad2(r.int(0, 59))}`;
}
function clockStr(c: C): string {
  const r = c.r;
  const h = r.int(0, 23);
  const m = pad2(r.int(0, 59));
  if (c.uz()) return r.pick([`${h}:${m}`, `${h < 12 ? '上午' : '下午'} ${h % 12 || 12}:${m}`, `${h < 12 ? '上午' : '下午'}${h % 12 || 12}:${m}`]);
  return r.pick([`${h}:${m}`, `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`, `${h % 12 || 12}:${m}${h < 12 ? 'am' : 'pm'}`]);
}
function relStr(c: C): string {
  const r = c.r;
  const n = r.int(1, 59);
  const h = r.int(1, 11);
  if (c.uz()) return r.pick(['現在', '剛剛', `${n} 分鐘前`, `${n}分鐘前`, `${h} 小時前`, '昨天', clockStr(c)]);
  return r.pick(['now', 'Just now', `${n}m ago`, `${n} min ago`, `${h}h ago`, `${h}h`, 'Yesterday', clockStr(c)]);
}
const WD_ZH = ['一', '二', '三', '四', '五', '六', '日'];
const WD_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MON_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function dateLong(c: C): string {
  const r = c.r;
  const m = r.int(1, 12);
  const d = r.int(1, 28);
  const w = r.int(0, 6);
  if (c.uz()) return r.pick([`${m}月${d}日 星期${WD_ZH[w]}`, `${m}月${d}日 週${WD_ZH[w]}`, `星期${WD_ZH[w]}，${m}月${d}日`]);
  return r.pick([`${WD_EN[w]}, ${MON_EN[m - 1]} ${d}`, `${WD_EN[w]} ${d} ${MON_EN[m - 1]}`, `${(WD_EN[w] ?? '').slice(0, 3)}, ${(MON_EN[m - 1] ?? '').slice(0, 3)} ${d}`]);
}
function dateShort(c: C): string {
  const r = c.r;
  const m = r.int(1, 12);
  const d = r.int(1, 28);
  if (c.uz()) return r.pick([`${m}月${d}日`, `2026/${pad2(m)}/${pad2(d)}`, `${m}/${d}`, '昨天', `週${r.pick(WD_ZH)}`]);
  return r.pick([`${(MON_EN[m - 1] ?? '').slice(0, 3)} ${d}`, `${m}/${d}/26`, 'Yesterday', (r.pick(WD_EN) ?? '').slice(0, 3)]);
}

type NotifData = { app: string; time: string; lines: string[]; t?: 'msg' | 'mail' | 'otp' | 'call' | 'other' };

/** 一則系統通知的內容（卡片中寄件者／標題／內文都是 notification_text）。 */
function notif(c: C): NotifData {
  const r = c.r;
  const p = person(c);
  const time = relStr(c);
  switch (r.int(0, 13)) {
    case 0:
    case 1:
      return { app: r.pick(CHAT_APPS), time, lines: [r.chance(0.8) ? p.name : p.first, chatMsg(c, 0.35).text], t: 'msg' };
    case 2: {
      const g = groupName(c);
      const m = chatMsg(c, 0.3).text;
      return { app: r.pick(CHAT_APPS), time, lines: r.chance(0.5) ? [g, `${p.name}${c.uz() ? '：' : ': '}${m}`] : [g, p.name, m], t: 'msg' };
    }
    case 3:
      return { app: r.pick(MAIL_APPS), time, lines: [r.chance(0.75) ? p.name : biz(c), emailSubject(c).text, emailSnippet(c).text], t: 'mail' };
    case 4:
      return { app: c.L(['簡訊', '訊息'], ['Messages', 'SMS']), time, lines: [r.pick([r.digits(5), p.phone, r.pick(BANK_APPS)]), otpMsg(c).text], t: 'otp' };
    case 5:
      return { app: c.L(['電話', '通話'], ['Phone', 'Calls']), time, lines: [r.chance(0.6) ? p.name : p.phone, c.L(['未接來電', '行動電話 未接來電', '未接視訊通話'], ['Missed call', 'Missed call · mobile', 'Missed video call'])], t: 'call' };
    case 6:
      return { app: r.pick(DELIV_APPS), time, lines: [c.L(['包裹已送達', '您的包裹正在配送中', '取貨通知'], ['Your package was delivered', 'Out for delivery', 'Ready for pickup']), deliveryMsg(c).text] };
    case 7:
      return { app: r.pick(CAL_APPS), time, lines: [eventTitle(c).text, `${clockStr(c)} · ${r.pick(ROOMS)}`] };
    case 8:
      return { app: r.pick(BANK_APPS), time, lines: [c.L(['交易通知', '轉帳成功', '入帳通知'], ['Transaction alert', 'Transfer complete', 'Deposit received']), bankMsg(c).text] };
    case 9:
      return {
        app: r.pick(SOCIAL_APPS),
        time,
        lines: [c.L([`${p.name} 回應了你的貼文`, `${p.name} 在照片中標註了你`], [`${p.name} commented on your post`, `${p.first} tagged you in a photo`]), chatMsg(c, 0.2).text],
      };
    case 10:
      return {
        app: r.pick(RIDE_APPS),
        time,
        lines: [c.L(['司機即將抵達', '已為你媒合司機'], ['Your driver is arriving', 'Driver found']), `${p.honor} · ${plate(r)} · ${c.L(['白色休旅車', '灰色轎車'], ['White SUV', 'Grey sedan'])}`],
      };
    case 11:
      return { app: c.L(['提醒事項', '提醒'], ['Reminders', 'To-do']), time, lines: [c.L(`回電給 ${p.name}`, `Call back ${p.name}`), p.phone] };
    case 12:
      return { app: r.pick(WORK_APPS), time, lines: [c.L(`${p.name} 在 #${r.pick(['design', 'general', '行銷'])} 提到你`, `${p.name} mentioned you in #${r.pick(['design', 'general', 'ops'])}`), chatMsg(c, 0.3).text] };
    default:
      return {
        app: c.L(['系統', '設定'], ['System', 'Settings']),
        time,
        lines: [c.L(['系統更新', '儲存空間即將用盡'], ['Software Update', 'Storage almost full']), c.L(['有可用的更新，今晚將自動安裝。', '請刪除不需要的檔案以釋放空間。'], ['An update is available and will install tonight.', 'Free up space by removing unused files.'])],
      };
  }
}

const SUBJ_ZH = ['Q4 預算初稿', '週會記錄 12/14', '合約修訂版', '您的訂單已出貨', '發票開立通知', 'Re: 專案時程', '年終聚餐投票', '密碼重設通知', '下週出差行程', '【公告】辦公室搬遷', '報價單確認'];
const SUBJ_EN = ['Q4 budget draft', 'Notes from Monday sync', 'Updated contract', 'Your order has shipped', 'Invoice #48213', 'Re: project timeline', 'Holiday party vote', 'Reset your password', 'Trip itinerary', 'Office move FAQ', 'Quote for review'];

function emailSubject(c: C): Msg {
  const r = c.r;
  if (r.chance(0.7)) return M(r.pick(c.uz() ? SUBJ_ZH : SUBJ_EN));
  const p = person(c);
  return c.uz()
    ? r.pick([() => M('與 ', [p.name, 'pii_value'], ' 的面試時間確認'), () => M([p.name, 'pii_value'], ' 邀請你編輯「Q3 規劃」'), () => M('介紹：', [p.name, 'pii_value'], '（業務部）')])()
    : r.pick([() => M('Intro: ', [p.name, 'pii_value'], ' <> ', [person(c).name, 'pii_value']), () => M([p.name, 'pii_value'], ' shared a document with you'), () => M('Interview: ', [p.name, 'pii_value'])])();
}

const BODY_ZH = [
  '附件是這次會議的記錄，請大家確認。', '關於下週的時程，我們預計在週三前完成初稿。', '如有任何問題，歡迎隨時與我聯繫。', '感謝您的耐心等候，我們已處理完成。',
  '以下是本次報價的明細，請參考。', '麻煩在週五前回覆是否出席。', '新版合約已依照上次討論的內容修訂。', '請協助確認附件中的數字是否正確。',
];
const BODY_EN = [
  'Attached are the notes from today, please take a look.', 'We plan to have the first draft ready by Wednesday.', 'Let me know if you have any questions.',
  'Thanks for your patience, this has been resolved.', 'Please find the quote breakdown below.', 'Could you confirm attendance by Friday?',
  'The contract has been revised per our last call.', 'Please double check the numbers in the attachment.',
];

function greeting(c: C, p = person(c)): Msg {
  const r = c.r;
  if (r.chance(0.15)) return M(c.L(['各位好：', '大家好，', '您好，'], ['Hi all,', 'Hello team,', 'Hi everyone,']));
  if (p.zh && c.uz()) return r.pick([() => M([p.name, 'pii_value'], '您好：'), () => M([p.first, 'pii_value'], ' 你好，'), () => M([p.honor, 'pii_value'], '您好'), () => M('親愛的 ', [p.name, 'pii_value'], '：')])();
  if (!c.uz() || !p.zh) return r.pick([() => M('Hi ', [p.first, 'pii_value'], ','), () => M('Hello ', [p.first, 'pii_value'], ','), () => M('Dear ', [p.honor, 'pii_value'], ','), () => M('Hey ', [p.first, 'pii_value'], ' -'), () => M('Good morning ', [p.first, 'pii_value'], ',')])();
  return M('Dear ', [p.name, 'pii_value'], ',');
}

function emailSnippet(c: C): Msg {
  const r = c.r;
  const g = greeting(c);
  const body = bodyPara(c, 0.25);
  if (r.chance(0.6)) {
    const off = g.text.length + 1;
    return { text: `${g.text} ${body.text}`, spans: [...g.spans, ...body.spans.map((s) => ({ ...s, s: s.s + off, e: s.e + off }))] };
  }
  return body;
}

function bodyPara(c: C, pPii: number): Msg {
  const r = c.r;
  const zh = c.uz();
  if (!r.chance(pPii)) return M(r.pick(zh ? BODY_ZH : BODY_EN));
  const p = person(c);
  return r.pick(
    zh
      ? [
          () => M('如需協助，請撥打我的手機 ', [p.phone, 'phone'], ' 或直接回信。'),
          () => M('寄送地址請改為 ', [fakeAddress(r), 'pii_value'], '，謝謝。'),
          () => M('簽署後的文件請寄至 ', [p.email, 'email'], '。'),
          () => M('這個案子之後會由 ', [p.name, 'pii_value'], ' 接手，已將他加入副本。'),
          () => M('客戶聯絡人：', [p.honor, 'pii_value'], '，電話 ', [p.phone, 'phone'], '。'),
          () => M('我下週請病假（', [r.pick(['開刀', '骨折', '肺炎住院']), 'pii_value'], '），期間由同事代理。'),
        ]
      : [
          () => M('My direct line is ', [p.phone, 'phone'], ' if that is easier.'),
          () => M('Please send the signed copy to ', [p.email, 'email'], '.'),
          () => M('I have copied ', [p.name, 'pii_value'], ' who will take over from here.'),
          () => M('The courier will deliver to ', [addr(c), 'pii_value'], ' on Monday.'),
          () => M('I will be out next week for ', [r.pick(['knee surgery', 'a hospital stay', 'a medical procedure']), 'pii_value'], '.'),
          () => M('Your account ID is ', [`${r.pick(['CU', 'AC', ''])}${r.digits(8)}`, 'account'], ', keep it for reference.'),
        ],
  )();
}

// ---------- 共用畫面元件 ----------

function phoneStatus(c: C, y = 6): number {
  const r = c.r;
  const f = c.fs(13);
  c.add(r.chance(0.5) ? '9:41' : `${r.int(7, 23)}:${pad2(r.int(0, 59))}`, r.int(16, 28), y, f, 'text');
  const bat = `${r.int(8, 100)}%`;
  c.addR(bat, c.W - r.int(12, 20), y, f, 'text');
  if (r.chance(0.6)) c.addR(r.pick(['5G', '4G', 'LTE', 'Wi-Fi']), c.W - 20 - textWidth(bat, f) - 30, y, f, 'text');
  return y + lh(f) + 8;
}

/** 桌面頂端選單列；回傳內容起始 y。 */
function menuBar(c: C, app: string): number {
  const r = c.r;
  if (r.chance(0.3)) return r.int(0, 8);
  const f = c.fs(13);
  let x = r.int(30, 44);
  c.add(app, x, 4, f, 'text');
  x += textWidth(app, f) + 20;
  const items = c.uz() ? ['檔案', '編輯', '顯示', '視窗', '說明'] : ['File', 'Edit', 'View', 'Window', 'Help'];
  for (const it of items.slice(0, r.int(2, 5))) {
    c.add(it, x, 4, f, 'text');
    x += textWidth(it, f) + 18;
  }
  c.addR(r.chance(0.5) ? `${dateLong(c)} ${clockStr(c)}` : clockStr(c), c.W - 16, 4, f, 'text');
  return lh(f) + 10;
}

function dock(c: C): number {
  const r = c.r;
  const n = r.int(5, 12);
  const s = c.px(r.int(36, 52));
  const g = c.px(10);
  const tot = n * s + (n - 1) * g;
  const x0 = r.chance(0.7) ? (c.W - tot) / 2 : 12;
  const y = c.H - s - c.px(8);
  for (let i = 0; i < n; i++) c.icon(x0 + i * (s + g), y, s);
  return y - 8;
}

const DOC_ZH = ['本季目標是提升新用戶的留存率', '以下整理三個主要風險與對應的處理方式', '時程預計分為兩個階段進行', '第一階段完成後會再評估預算',
  '請各組在週三前提供估算', '測試環境將於下週一開放', '相關文件已放在共用資料夾', '本文件僅供內部討論使用', '待辦事項與負責單位如下表'];
const DOC_EN = ['Our goal this quarter is to improve new user retention', 'Below are the three main risks and mitigations', 'The rollout happens in two phases',
  'Budget will be revisited after phase one', 'Each team should send estimates by Wednesday', 'Staging opens next Monday', 'All related docs are in the shared folder', 'Internal draft, do not distribute'];

function filler(c: C, x: number, y: number, w: number, yEnd: number): void {
  const r = c.r;
  const f = c.fs(14);
  c.addW(c.L(['專案規劃書', '會議記錄', '產品需求文件', '週報'], ['Project plan', 'Meeting notes', 'Product spec', 'Weekly update']), x, y, c.fs(22, 2), 'text', w);
  y += lh(c.fs(22)) + 14;
  while (y + lh(f) < yEnd) {
    if (r.chance(0.15)) {
      c.addW(c.L(['背景', '目標', '時程', '風險'], ['Background', 'Goals', 'Timeline', 'Risks']), x, y, f + 3, 'text', w);
      y += lh(f + 3) + 6;
      continue;
    }
    const res = emitMsg(c, M(r.pick(c.uz() ? DOC_ZH : DOC_EN) + c.L('。', '.')), x, y, f, w);
    y += res.h + r.int(6, 14);
  }
}

// ---------- 通知卡片 ----------
type NStyle = 'ios' | 'ios2' | 'android' | 'mac' | 'win';

function notifCard(c: C, x: number, y: number, w: number, st: NStyle): number {
  const r = c.r;
  const n = notif(c);
  const pad = c.px(r.int(8, 14));
  const fm = c.fs(12);
  const ft = c.fs(15);
  const fb = c.fs(14);
  const isz = c.px(r.int(20, 32));
  const leftIcon = st === 'ios2' || st === 'mac' || (st === 'ios' && r.chance(0.5));
  const header = st === 'android' || st === 'win' || (st === 'ios' && !leftIcon) || (st === 'mac' && r.chance(0.4));
  let cy = y + pad;
  let tx = x + pad;
  const right = x + w - pad;
  if (leftIcon) {
    c.icon(tx, cy + 2, isz);
    tx += isz + c.px(10);
  }
  let timeShown = false;
  if (header) {
    let hx = tx;
    const hs = Math.round(fm * 1.3);
    if (!leftIcon) {
      c.icon(hx, cy, hs);
      hx += hs + 6;
    }
    if (st === 'android' && r.chance(0.6)) {
      c.meta(`${n.app} ${r.pick(['•', '·'])} ${n.time}`, hx, cy, fm);
      timeShown = true;
    } else {
      c.meta(st === 'ios' && r.chance(0.3) ? n.app.toUpperCase() : n.app, hx, cy, fm);
      if (r.chance(0.85)) {
        c.metaR(n.time, right, cy, fm);
        timeShown = true;
      }
    }
    cy += Math.max(lh(fm), hs) + 4;
  }
  const timeW = timeShown ? 0 : textWidth(n.time, fm) + 8;
  c.addW(n.lines[0] ?? '', tx, cy, ft, 'notification_text', right - tx - timeW);
  if (!timeShown) c.metaR(n.time, right, cy + (ft - fm) / 2, fm);
  cy += lh(ft) + 3;
  const maxL = r.int(1, 3);
  for (const line of n.lines.slice(1)) {
    const res = emitMsg(c, M(line), tx, cy, fb, right - tx, { nkind: 'notification_text', maxLines: maxL });
    cy += res.h + 3;
  }
  if ((st === 'android' || st === 'win' || st === 'mac') && r.chance(0.35)) {
    cy += 4;
    let ax = tx;
    const fa = c.fs(13);
    const acts =
      n.t === 'msg'
        ? [c.L('回覆', 'Reply'), c.L(['標示為已讀', '已讀'], ['Mark as read', 'Mute'])]
        : n.t === 'mail'
          ? [c.L('封存', 'Archive'), c.L(['刪除', '回覆'], ['Delete', 'Reply'])]
          : n.t === 'call'
            ? [c.L('回撥', 'Call back'), c.L('傳送訊息', 'Message')]
            : n.t === 'otp'
              ? [c.L(['複製驗證碼', '複製'], ['Copy code', 'Copy'])]
              : [c.L(['查看', '關閉'], ['View', 'Dismiss'])];
    for (const a of acts) {
      c.add(a, ax, cy, fa, 'text');
      ax += textWidth(a, fa) + c.px(26);
    }
    cy += lh(fa);
  }
  return cy + pad;
}

// =====================================================================
// 版型
// =====================================================================

/** 手機／平板鎖定畫面＋通知堆疊。 */
function lLock(c: C): void {
  const { r, W, H } = c;
  let y = phoneStatus(c);
  const centered = r.chance(0.75);
  const lx = r.int(20, 34);
  const put = (m: Msg, yy: number, f: number): void => {
    if (centered) c.addM(m, W / 2, yy, f, W - 20, 'c');
    else c.addM(m, lx, yy, f, W - lx - 10);
  };
  y += r.int(14, 60);
  const fd = c.fs(17, 2);
  const ft = clamp(c.fs(27, 1), 24, 28);
  if (r.chance(0.7)) {
    put(M(dateLong(c)), y, fd);
    y += lh(fd) + 4;
    put(M(hm(c)), y, ft);
    y += lh(ft);
  } else {
    put(M(hm(c)), y, ft);
    y += lh(ft) + 4;
    put(M(dateLong(c)), y, fd);
    y += lh(fd);
  }
  if (r.chance(0.35)) {
    y += 10;
    put(r.chance(0.5) ? M(c.L(['18°C 多雲', '晴 24°', '陣雨 21°'], ['64°F Cloudy', 'Sunny 75°', 'Showers 70°'])) : eventTitle(c), y, c.fs(13));
    y += lh(c.fs(13));
  }
  y = Math.max(y + r.int(16, 50), H * (0.24 + r.next() * 0.14));
  if (r.chance(0.25)) {
    c.add(c.L(['通知中心', '通知'], ['Notification Center', 'Notifications']), lx, y, c.fs(18, 2), 'text');
    y += lh(c.fs(18)) + 8;
  }
  const m = r.int(8, 18);
  const n = r.int(1, 7);
  const st: NStyle = r.pick(['ios', 'ios2', 'ios2', 'android']);
  for (let k = 0; k < n && y < c.lim(140); k++) y = notifCard(c, m, y, W - 2 * m, st) + r.int(4, 14);
  if (r.chance(0.35) && y < H - 120) {
    c.addC(c.L([`另有 ${r.int(2, 9)} 則通知`, `還有 ${r.int(2, 9)} 則`], [`${r.int(2, 9)} more notifications`, `+${r.int(2, 9)} more`]), W / 2, y, c.fs(12), 'text');
    y += 30;
  }
  if (y < H - 90) put(M(c.L(['向上滑動以解鎖', '滑動來打開', '按下主畫面按鈕以打開'], ['Swipe up to unlock', 'Swipe up to open', 'Press home to open'])), H - r.int(36, 64), c.fs(13));
}

/** 桌面通知中心側欄（背景是一般文件）。 */
function lNotifCenter(c: C): void {
  const { r, W, H } = c;
  const win = r.chance(0.4);
  const top = win ? r.int(0, 10) : menuBar(c, r.pick(['Finder', c.L('文件', 'Docs'), 'Notes']));
  const bottom = win ? H - c.px(48) : H;
  if (win) {
    const tf = c.fs(12);
    c.addR(clockStr(c), W - 16, H - c.px(40), tf, 'text');
    c.addR(dateShort(c), W - 16, H - c.px(40) + lh(tf), tf, 'text');
    for (let i = 0; i < r.int(4, 9); i++) c.icon(c.px(60) + i * c.px(44), H - c.px(40), c.px(32));
  }
  const pw = clamp(Math.round(W * (0.2 + r.next() * 0.08)), 300, 620);
  const px = W - pw - c.px(10);
  filler(c, r.int(40, 160), top + 40, Math.max(200, px - 200), bottom - 20);
  let y = top + c.px(10);
  if (win || r.chance(0.5)) {
    c.add(c.L(['通知', '通知中心'], ['Notifications', 'Notification Center']), px + 12, y, c.fs(16), 'text');
    if (r.chance(0.7)) c.addR(c.L(['全部清除', '清除'], ['Clear all', 'Clear']), px + pw - 12, y + 2, c.fs(13), 'text');
    y += lh(c.fs(16)) + 10;
  }
  if (r.chance(0.35)) {
    const f = c.fs(13);
    c.add(c.L(['今天', '行事曆'], ['Today', 'Up next']), px + 12, y, f, 'text');
    y += lh(f) + 4;
    for (let i = 0; i < r.int(1, 3); i++) {
      c.add(clockStr(c), px + 12, y, f, 'text');
      c.addM(eventTitle(c), px + 12 + c.px(80), y, f, pw - c.px(100));
      y += lh(f) + 6;
    }
    y += 10;
  }
  const st: NStyle = win ? 'win' : 'mac';
  while (y < (c.nz.scroll ? H * 1.4 : bottom - 140)) {
    if (r.chance(0.35)) {
      const f = c.fs(12);
      c.meta(r.pick([...CHAT_APPS, ...MAIL_APPS, ...BANK_APPS]), px + 12, y, f);
      if (r.chance(0.5)) c.addR(c.L(['顯示較少', '收合'], ['Show less', 'Collapse']), px + pw - 12, y, f, 'text');
      y += lh(f) + 6;
    }
    y = notifCard(c, px, y, pw, st) + r.int(6, 12);
  }
}

/** 桌面工作中跳出的橫幅通知（背景：文件、表格或程式碼）。 */
function lToast(c: C): void {
  const { r, W, H } = c;
  const top = menuBar(c, r.pick(['Sheets', 'Code', 'Docs', 'Slides']));
  const bg = r.int(0, 2);
  const x0 = r.int(20, 80);
  if (bg === 0) {
    filler(c, x0 + 40, top + 50, W * 0.6, H - 40);
  } else if (bg === 1) {
    // 任務表：負責人欄位是人名
    const f = c.fs(13);
    const cols = c.uz() ? ['工作項目', '負責人', '截止日', '狀態'] : ['Task', 'Owner', 'Due', 'Status'];
    const cwid = [W * 0.28, W * 0.16, W * 0.1, W * 0.1];
    let y = top + 50;
    let x = x0;
    cols.forEach((h, i) => {
      c.add(h, x, y, f, 'label');
      x += cwid[i] ?? 100;
    });
    y += lh(f) + 10;
    const tasks = c.uz() ? ['首頁改版', '登入流程', '報表匯出', '客服 FAQ', '價格頁', '推播設定', '資料遷移'] : ['Homepage revamp', 'Login flow', 'CSV export', 'Help center', 'Pricing page', 'Push settings', 'Data migration'];
    while (y < H - 60) {
      x = x0;
      c.addW(r.pick(tasks), x, y, f, 'text', (cwid[0] ?? 100) - 10);
      x += cwid[0] ?? 100;
      c.addW(person(c).name, x, y, f, 'pii_value', (cwid[1] ?? 100) - 10);
      x += cwid[1] ?? 100;
      c.add(dateShort(c), x, y, f, 'text');
      x += cwid[2] ?? 100;
      c.add(c.L(['進行中', '完成', '待處理'], ['In progress', 'Done', 'To do']), x, y, f, 'text');
      y += lh(f) + r.int(8, 14);
    }
  } else {
    const f = c.fs(13);
    let y = top + 40;
    const code = ['import { load } from \'./store\';', 'export function total(items) {', '  return items.reduce((a, b) => a + b.price, 0);', '}', 'const cfg = { retries: 3, timeout: 5000 };',
      '// TODO: handle empty cart', 'if (!user) throw new Error(\'unauthorized\');', 'await queue.flush();', 'console.log(\'done\');'];
    let ln = r.int(1, 120);
    while (y < H - 30) {
      c.add(String(ln++), x0, y, f, 'text');
      c.add(r.pick(code), x0 + c.px(50), y, f, 'text');
      y += lh(f) + 4;
    }
  }
  const tw = clamp(Math.round(c.px(r.int(330, 420))), 300, W - 40);
  const corner = r.int(0, 2);
  const tx = corner === 2 ? (W - tw) / 2 : W - tw - c.px(r.int(10, 24));
  const n = r.int(1, 3);
  let y = corner === 1 ? H - 100 - n * 120 : top + c.px(r.int(8, 20));
  y = Math.max(top + 4, y);
  for (let i = 0; i < n; i++) {
    y = notifCard(c, tx, y, tw, r.pick(['mac', 'win'])) + 4;
    if (r.chance(0.2)) {
      c.add(c.L(['輸入回覆…', '回覆…'], ['Type a reply…', 'Reply…']), tx + 14, y, c.fs(13), 'placeholder');
      y += 30;
    }
    y += r.int(4, 12);
  }
}

/** Android 下拉通知欄（快速設定＋通知）。 */
function lShade(c: C): void {
  const { r, W } = c;
  let y = phoneStatus(c);
  const f = c.fs(12);
  if (r.chance(0.7)) {
    c.add(dateLong(c), 18, y, c.fs(14), 'text');
    y += lh(c.fs(14)) + 10;
  }
  const tiles = c.uz() ? ['Wi-Fi', '藍牙', '飛航模式', '手電筒', '請勿打擾', '自動旋轉', '省電模式', '定位'] : ['Wi-Fi', 'Bluetooth', 'Airplane', 'Flashlight', 'Do not disturb', 'Auto-rotate', 'Battery Saver', 'Location'];
  const cols = W > 600 ? 4 : r.pick([2, 4]);
  const rows = r.int(1, 2);
  const tw = (W - 32) / cols;
  for (let i = 0; i < cols * rows; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    c.addW(tiles[i % tiles.length] ?? '', 18 + col * tw + 30, y + row * 54 + 14, f, 'text', tw - 40);
  }
  y += rows * 54 + 16;
  const n = r.int(2, 6);
  for (let k = 0; k < n && y < c.lim(90); k++) {
    if (r.chance(0.2)) {
      c.add(c.L(['對話', '無聲通知', '提醒'], ['Conversations', 'Silent', 'Alerts']), 18, y, f, 'text');
      y += lh(f) + 6;
    }
    y = notifCard(c, 10, y, W - 20, 'android') + 6;
  }
  if (y < c.H - 60) {
    c.add(c.L('管理', 'Manage'), 24, y + 10, c.fs(14), 'text');
    c.addR(c.L(['全部清除', '清除所有'], ['Clear all', 'Clear']), W - 24, y + 10, c.fs(14), 'text');
  }
}

/** 對話列表的一列。 */
function chatRow(c: C, x: number, y: number, w: number, f: number, avatar: boolean): number {
  const r = c.r;
  const fs2 = clamp(f - r.int(1, 3), 11, 28);
  const p = person(c);
  const av = c.px(r.int(36, 52));
  let tx = x;
  if (avatar) {
    if (r.chance(0.45)) c.addC(r.chance(0.6) ? p.initials : p.name.slice(0, 1), x + av / 2, y + av / 2 - fs2 * 0.6, fs2, 'pii_value', { optional: true });
    tx = x + av + c.px(10);
  }
  const time = r.chance(0.5) ? clockStr(c) : dateShort(c);
  const tW = textWidth(time, fs2);
  const t = r.next();
  let title: Msg;
  let preview: Msg;
  if (t < 0.5) {
    title = M([r.chance(0.85) ? p.name : p.first, 'pii_value'], r.chance(0.1) ? c.L(' (你)', ' (you)') : '');
    preview = r.chance(0.12) ? M(c.L(['[圖片]', '[貼圖]', '語音訊息 0:12', '你已收回一則訊息', '[草稿] 好喔'], ['Photo', 'Sticker', 'Voice message 0:12', 'You unsent a message', 'Draft: ok'])) : chatMsg(c, 0.3);
    if (r.chance(0.25)) {
      const you = c.L('你：', 'You: ');
      const pv = preview;
      preview = { text: you + pv.text, spans: pv.spans.map((s) => ({ ...s, s: s.s + you.length, e: s.e + you.length })) };
    }
  } else if (t < 0.8) {
    title = M(groupName(c));
    const m = chatMsg(c, 0.3);
    const who = r.chance(0.7) ? p.name : p.first;
    const sep = c.uz() ? '：' : ': ';
    preview = { text: who + sep + m.text, spans: [{ s: 0, e: who.length, k: 'pii_value' }, ...m.spans.map((s) => ({ ...s, s: s.s + who.length + sep.length, e: s.e + who.length + sep.length }))] };
  } else if (t < 0.9) {
    title = M(biz(c), r.chance(0.5) ? c.L(' 客服', ' Support') : '');
    preview = r.chance(0.5) ? deliveryMsg(c) : M(c.L(['您的預約已確認', '感謝您的來信，我們將盡快回覆', '本月優惠活動開跑'], ['Your appointment is confirmed', 'Thanks for reaching out!', 'New offers this month']));
  } else {
    // 未存聯絡人：只顯示電話
    title = M([p.phone, 'phone']);
    preview = chatMsg(c, 0.2);
  }
  c.addM(title, tx, y, f, x + w - tx - tW - 12);
  c.addR(time, x + w, y + (f - fs2) / 2, fs2, 'text');
  const py = y + lh(f) + 4;
  const unread = r.chance(0.3) ? String(r.int(1, 99)) : '';
  c.addM(preview, tx, py, fs2, x + w - tx - (unread ? 40 : 8));
  if (unread) c.addR(unread, x + w - 4, py, clamp(fs2 - 1, 11, 28), 'text');
  return Math.max(py + lh(fs2), y + (avatar ? av : 0)) + c.px(r.int(10, 20));
}

/** 聊天 App 對話列表（手機全頁，或桌面左欄＋右側對話）。 */
function lChatList(c: C): void {
  const { r, W, H } = c;
  const split = c.dev !== 'phone' && r.chance(0.6);
  const top = c.dev === 'phone' ? phoneStatus(c) : menuBar(c, r.pick(CHAT_APPS));
  let y = top;
  const lw = split ? clamp(Math.round(W * (0.26 + r.next() * 0.08)), 280, 560) : W;
  const x = c.px(r.int(12, 20));
  const f = c.fs(c.dev === 'phone' ? 16 : 14);
  if (r.chance(0.5)) c.icon(x, y + 4, c.px(28));
  c.add(c.L(['聊天', '訊息', '對話'], ['Chats', 'Messages', 'Inbox']), x + (r.chance(0.5) ? c.px(36) : 0), y + 4, c.fs(22, 3), 'text');
  y += lh(c.fs(22)) + 14;
  if (r.chance(0.7)) {
    c.add(c.L(['搜尋', '搜尋聊天或使用者', '搜尋…'], ['Search', 'Search chats', 'Search or start new chat']), x + 24, y, c.fs(14), 'placeholder');
    y += lh(c.fs(14)) + 14;
  }
  if (r.chance(0.5)) {
    let tx = x;
    for (const t of c.uz() ? ['全部', '未讀', '群組', '官方帳號'] : ['All', 'Unread', 'Groups', 'Business']) {
      c.add(t, tx, y, c.fs(13), 'text');
      tx += textWidth(t, c.fs(13)) + 22;
    }
    y += lh(c.fs(13)) + 12;
  }
  if (r.chance(0.2)) {
    c.add(c.L('已釘選', 'Pinned'), x, y, c.fs(12), 'text');
    y += lh(c.fs(12)) + 6;
  }
  const avatar = r.chance(0.8);
  while (y < c.lim(60)) y = chatRow(c, x, y, lw - 2 * x, f, avatar);
  if (split) {
    const peers = Array.from({ length: r.int(1, 6) }, () => person(c));
    thread(c, lw + 10, top + c.px(10), W - lw - 20, H, peers.length > 1, peers);
  }
}

/** 對話內容（氣泡）。在 [x0, x0+w] 區域內，由 y0 畫到 yEnd。 */
function thread(c: C, x0: number, y0: number, w: number, yEnd: number, group: boolean, peers: Person[]): void {
  const r = c.r;
  const f = c.fs(c.dev === 'phone' ? 15 : 14);
  const fsm = clamp(f - r.int(2, 4), 11, 28);
  let y = y0;
  // 頁首
  const head = group ? M(groupName(c)) : M([r.chance(0.8) ? (peers[0] ?? person(c)).name : (peers[0] ?? person(c)).first, 'pii_value']);
  c.addM(head, x0 + c.px(r.chance(0.5) ? 48 : 16), y, c.fs(17, 2), w - 120);
  y += lh(c.fs(17)) + 2;
  if (r.chance(0.7)) {
    c.add(
      group ? c.L([`${r.int(3, 180)} 位成員`, `${r.int(3, 180)} 人`], [`${r.int(3, 180)} members`, `${r.int(3, 40)} online`]) : c.L(['上線中', `最後上線 ${clockStr(c)}`, '正在輸入…'], ['online', `last seen ${clockStr(c)}`, 'Active now']),
      x0 + c.px(16),
      y,
      fsm,
      'text',
    );
    y += lh(fsm);
  }
  y += c.px(16);
  const avatar = group && r.chance(0.6);
  const inX = x0 + c.px(14) + (avatar ? c.px(42) : 0);
  const outR = x0 + w - c.px(18);
  const maxB = Math.round(w * (0.5 + r.next() * 0.22));
  const inputBar = !c.nz.scroll && r.chance(0.8);
  const end = c.nz.scroll ? c.H * 1.4 : yEnd - (inputBar ? 60 : 16);
  let last = -2;
  const showTime = r.chance(0.7);
  while (y + lh(f) * 2 < end) {
    const ev = r.next();
    if (ev < 0.07) {
      c.addC(dateShort(c), x0 + w / 2, y, fsm, 'text');
      y += lh(fsm) + 12;
      continue;
    }
    if (group && ev < 0.12) {
      const p = r.pick(peers);
      const sys = r.pick(
        c.uz()
          ? [() => M([p.name, 'pii_value'], ' 已加入群組'), () => M([p.name, 'pii_value'], ' 已離開群組'), () => M([p.name, 'pii_value'], ' 將群組名稱改為「', groupName(c), '」'), () => M([p.name, 'pii_value'], ' 已收回訊息')]
          : [() => M([p.name, 'pii_value'], ' joined the group'), () => M([p.first, 'pii_value'], ' left'), () => M([p.name, 'pii_value'], ' changed the group name'), () => M([p.first, 'pii_value'], ' unsent a message')],
      )();
      c.addM(sys, x0 + w / 2, y, fsm, w - 40, 'c');
      y += lh(fsm) + 12;
      continue;
    }
    const out = r.chance(0.4);
    const pi = r.int(0, peers.length - 1);
    const p = peers[pi] ?? person(c);
    if (!out && group && pi !== last) {
      if (avatar && r.chance(0.5)) c.add(p.initials, x0 + c.px(14), y + lh(fsm) + 4, fsm, 'pii_value', { optional: true });
      const nb = c.add(r.chance(0.8) ? p.name : p.first, inX + 4, y, fsm, 'pii_value');
      if (r.chance(0.2)) c.add(`@${p.handle}`, nb.rect.x + nb.rect.w + 8, y, fsm, 'account');
      y += lh(fsm) + 3;
    }
    last = out ? -1 : pi;
    if (r.chance(0.1)) {
      const q = r.pick(peers);
      const qt = c.uz() ? M('回覆 ', [q.name, 'pii_value']) : M('Replying to ', [q.first, 'pii_value']);
      if (out) c.addM(qt, outR - 12, y, fsm, maxB, 'r');
      else c.addM(qt, inX + 12, y, fsm, maxB);
      y += lh(fsm) + 2;
      const qm = chatMsg(c, 0.25);
      if (out) c.addM(qm, outR - 12, y, fsm, maxB - 20, 'r');
      else c.addM(qm, inX + 12, y, fsm, maxB - 20);
      y += lh(fsm) + 6;
    }
    let m: Msg;
    if (group && r.chance(0.15)) {
      const t = r.pick(peers);
      m = M('@', [t.name, 'pii_value'], ' ', chatMsg(c, 0.1));
    } else {
      m = chatMsg(c, 0.3);
    }
    const res = out ? emitMsg(c, m, 0, y, f, maxB, { right: outR - 12 }) : emitMsg(c, m, inX + 12, y, f, maxB);
    y += res.h;
    if (showTime) {
      const t = clockStr(c);
      if (out) {
        const rd = r.chance(0.5) ? c.L(['已讀', `已讀 ${r.int(1, 9)}`], ['Read', 'Seen']) : '';
        if (rd) c.addR(rd, outR - res.w - 24, y - lh(fsm) - lh(fsm) - 2, fsm, 'text');
        c.addR(t, outR - res.w - 24, y - lh(fsm), fsm, 'text');
      } else {
        c.add(t, inX + 12 + res.w + 20, y - lh(fsm), fsm, 'text');
      }
    }
    y += c.px(r.int(14, 24));
  }
  if (r.chance(0.15) && !c.nz.scroll) {
    const p = r.pick(peers);
    c.addM(c.uz() ? M([p.first, 'pii_value'], ' 正在輸入…') : M([p.first, 'pii_value'], ' is typing…'), inX + 12, end - lh(fsm) - 4, fsm, w);
  }
  if (inputBar) c.add(c.L(['輸入訊息', '傳送訊息…', 'Aa'], ['Message', 'Type a message', 'Write a message…']), x0 + c.px(56), yEnd - 40, c.fs(15), 'placeholder');
}

/** 聊天對話（1 對 1 或群組）。 */
function lChatThread(c: C): void {
  const { r, W, H } = c;
  const group = r.chance(0.5);
  const peers = Array.from({ length: group ? r.int(2, 7) : 1 }, () => person(c));
  const top = c.dev === 'phone' ? phoneStatus(c) : menuBar(c, r.pick(CHAT_APPS));
  if (c.dev !== 'phone' && r.chance(0.5)) {
    const sw = c.px(r.int(60, 80));
    for (let i = 0; i < r.int(3, 7); i++) c.icon(c.px(14), top + 20 + i * c.px(56), c.px(36));
    thread(c, sw, top + 10, W - sw - 10, H, group, peers);
  } else {
    const w = c.dev === 'phone' ? W : Math.min(W, c.px(r.int(700, 1100)));
    thread(c, c.dev === 'phone' ? 0 : (W - w) / 2, top + 10, w, H, group, peers);
  }
}

/** 對話中分享的聯絡人名片、位置、轉帳卡片。 */
function lChatCard(c: C): void {
  const { r, W, H } = c;
  const top = c.dev === 'phone' ? phoneStatus(c) : menuBar(c, r.pick(CHAT_APPS));
  const w = c.dev === 'phone' ? W : Math.min(W - 40, c.px(r.int(720, 1000)));
  const x0 = c.dev === 'phone' ? 0 : r.pick([20, (W - w) / 2]);
  const me = person(c);
  const p = person(c);
  c.add(r.chance(0.8) ? p.name : p.first, x0 + c.px(48), top + 6, c.fs(17, 2), 'pii_value');
  let y = top + lh(c.fs(17)) + c.px(24);
  const f = c.fs(15);
  const fsm = c.fs(12);
  const cardW = clamp(Math.round(w * (0.55 + r.next() * 0.2)), 220, 460);
  const items = r.int(3, 6);
  for (let i = 0; i < items && y < c.lim(80); i++) {
    const out = r.chance(0.45);
    const bx = out ? x0 + w - cardW - c.px(18) : x0 + c.px(18);
    const kind = r.int(0, 5);
    if (kind <= 1) {
      const res = emitMsg(c, chatMsg(c, 0.3), bx + 10, y, f, cardW - 20);
      y += res.h + c.px(18);
      continue;
    }
    if (kind === 2) {
      // 聯絡人名片
      const q = r.chance(0.3) ? me : person(c);
      c.add(c.L(['聯絡資訊', '分享的聯絡人', '名片'], ['Contact', 'Shared contact', 'Contact card']), bx + 12, y, fsm, 'text');
      y += lh(fsm) + 6;
      c.add(q.name, bx + 12, y, c.fs(17), 'pii_value');
      y += lh(c.fs(17)) + 4;
      if (r.chance(0.4)) {
        c.add(`${c.L(['業務經理', '設計師', '工程師'], ['Sales Manager', 'Designer', 'Engineer'])} · ${biz(c)}`, bx + 12, y, fsm, 'text');
        y += lh(fsm) + 4;
      }
      y = c.lv(c.L(['手機', '行動電話', '電話'], ['Mobile', 'Phone', 'Cell']), q.phone, bx + 12, y, fsm, 'phone', { below: r.chance(0.4), vf: c.fs(14) });
      if (r.chance(0.6)) y = c.lv(c.L(['電子郵件', 'Email', '信箱'], ['Email', 'E-mail', 'Work']), q.email, bx + 12, y, fsm, 'email', { below: r.chance(0.4), vf: c.fs(14) });
      y += 6;
      c.add(c.L(['加入聯絡人', '傳送訊息', '儲存'], ['Add contact', 'Message', 'Save']), bx + 12, y, c.fs(14), 'text');
      y += lh(c.fs(14)) + c.px(20);
    } else if (kind === 3) {
      const venue = r.chance(0.5);
      if (venue) {
        // 店家／場地的位置（v3.1：商家地址不遮）
        c.add(c.L(['餐廳位置', '集合地點', '活動場地'], ['Restaurant', 'Meeting spot', 'Venue']), bx + 12, y, fsm, 'text');
        y += lh(fsm) + 4;
        c.add(r.chance(0.5) ? r.pick(['山嵐餐酒館', 'Saltmarsh Bistro', '小巷食堂', '和光診所']) : r.pick(STORES), bx + 12, y, c.fs(14), 'text');
        y += lh(c.fs(14)) + 2;
      } else {
        c.add(c.L(['我的位置', '我家', '即時位置'], ['My location', 'Home', 'Live location']), bx + 12, y, fsm, 'text');
        y += lh(fsm) + 6;
      }
      const res = emitMsg(c, venue ? M(addr(c)) : M([addr(c), 'pii_value']), bx + 12, y, c.fs(14), cardW - 24);
      y += res.h + 6;
      c.add(c.L(['在地圖中開啟', '導航'], ['Open in Maps', 'Directions']), bx + 12, y, fsm, 'text');
      y += lh(fsm) + c.px(20);
    } else if (kind === 4) {
      const amt = fmtAmount(r, r.int(50, 20000), c.uz() ? 'ntd_prefix' : 'dollar');
      c.add(c.L(['轉帳', '收款', '分帳請求'], ['Transfer', 'Payment', 'Request']), bx + 12, y, fsm, 'text');
      y += lh(fsm) + 4;
      c.add(amt, bx + 12, y, c.fs(20, 2), 'other_amount');
      y += lh(c.fs(20)) + 4;
      c.addM(c.uz() ? M('來自 ', [p.name, 'pii_value']) : M('From ', [p.name, 'pii_value']), bx + 12, y, fsm, cardW);
      y += lh(fsm) + 4;
      c.add(c.L(['已收款', '待確認'], ['Received', 'Pending']), bx + 12, y, fsm, 'text');
      y += lh(fsm) + c.px(20);
    } else {
      // 活動卡
      c.addM(eventTitle(c), bx + 12, y, c.fs(15), cardW - 24);
      y += lh(c.fs(15)) + 4;
      c.add(`${dateShort(c)} ${clockStr(c)}`, bx + 12, y, fsm, 'text');
      y += lh(fsm) + 4;
      c.add(r.pick(ROOMS), bx + 12, y, fsm, 'text');
      y += lh(fsm) + c.px(20);
    }
  }
  if (!c.nz.scroll && y < H - 60) c.add(c.L(['輸入訊息', 'Aa'], ['Message', 'Write a message…']), x0 + c.px(50), H - 44, c.fs(15), 'placeholder');
}

/** email 收件匣列表。 */
function lInbox(c: C): void {
  const { r, W, H } = c;
  const phone = c.dev === 'phone';
  let y = phone ? phoneStatus(c) : menuBar(c, r.pick(MAIL_APPS));
  const me = person(c);
  const f = c.fs(phone ? 15 : 14);
  const fsm = clamp(f - r.int(1, 2), 11, 28);
  let x = c.px(16);
  let listW = W - 2 * x;
  if (!phone) {
    // 左側資料夾
    const sw = clamp(Math.round(W * 0.15), 180, 320);
    let sy = y + 50;
    if (r.chance(0.6)) {
      c.add(me.email, 16, y + 12, fsm, 'email');
      sy += 10;
    }
    const folders = c.uz() ? ['收件匣', '已加星號', '寄件備份', '草稿', '垃圾郵件', '封存'] : ['Inbox', 'Starred', 'Sent', 'Drafts', 'Spam', 'Archive'];
    for (const fo of folders.slice(0, r.int(3, 6))) {
      c.add(fo, 24, sy, fsm, 'text');
      if (r.chance(0.4)) c.addR(String(r.int(1, 240)), sw - 10, sy, fsm, 'text');
      sy += lh(fsm) + 12;
    }
    x = sw + 16;
    listW = W - x - 16;
    if (r.chance(0.4)) listW = Math.round(listW * 0.45);
    c.add(c.L(['搜尋郵件', '在郵件中搜尋'], ['Search mail', 'Search']), x + 30, y + 12, fsm, 'placeholder');
    y += 50;
  } else {
    c.add(c.L(['收件匣', '全部收件匣'], ['Inbox', 'All Inboxes']), x, y + 4, c.fs(24, 2), 'text');
    y += lh(c.fs(24)) + 14;
    if (r.chance(0.5)) {
      c.add(c.L('搜尋', 'Search'), x + 20, y, fsm, 'placeholder');
      y += lh(fsm) + 16;
    }
  }
  const twoLine = phone || r.chance(0.5);
  while (y < c.lim(40)) {
    const p = person(c);
    const sk = r.next();
    const sender: Msg = sk < 0.6 ? M([r.chance(0.8) ? p.name : p.first, 'pii_value']) : sk < 0.75 ? M(c.L('我、', 'me, '), [p.first, 'pii_value'], ` ${r.int(2, 6)}`) : sk < 0.85 ? M([p.email, 'email']) : M(biz(c));
    const date = r.chance(0.5) ? clockStr(c) : dateShort(c);
    const subj = emailSubject(c);
    const snip = emailSnippet(c);
    if (twoLine) {
      c.addM(sender, x, y, f, listW - 90);
      c.addR(date, x + listW, y, fsm, 'text');
      y += lh(f) + 3;
      c.addM(subj, x, y, fsm, listW - 10);
      y += lh(fsm) + 3;
      const res = emitMsg(c, snip, x, y, fsm, listW - 10, { maxLines: phone ? 2 : 1 });
      y += res.h + c.px(r.int(14, 22));
    } else {
      const sw = Math.round(listW * 0.22);
      c.addM(sender, x, y, f, sw - 10);
      const st = c.addM(subj, x + sw, y, f, listW * 0.4);
      c.addM({ text: `- ${snip.text}`, spans: snip.spans.map((s) => ({ ...s, s: s.s + 2, e: s.e + 2 })) }, st.rect.x + st.rect.w + 10, y, f, x + listW - 90 - (st.rect.x + st.rect.w + 6));
      c.addR(date, x + listW, y, fsm, 'text');
      y += lh(f) + c.px(r.int(12, 20));
    }
  }
}

/** 簽名檔。 */
function signature(c: C, x: number, y: number, p: Person, maxW: number): number {
  const r = c.r;
  const f = c.fs(13);
  c.add(c.L(['敬祝 商祺', '順心', '祝 好', '謝謝'], ['Best regards,', 'Thanks,', 'Cheers,', 'Kind regards,']), x, y, f, 'text');
  y += lh(f) + 10;
  if (r.chance(0.2)) {
    c.add('--', x, y, f, 'text');
    y += lh(f) + 2;
  }
  c.add(r.chance(0.8) || p.zh ? p.name : `${p.first} ${p.last.charAt(0)}.`, x, y, c.fs(15), 'pii_value');
  y += lh(c.fs(15)) + 2;
  if (r.chance(0.8)) {
    c.addW(`${c.L(['產品經理', '業務專員', '資深設計師', '人資專員', '技術主管'], ['Product Manager', 'Account Executive', 'Senior Designer', 'HR Partner', 'Engineering Lead'])}${r.chance(0.6) ? ` | ${biz(c)}` : ''}`, x, y, f, 'text', maxW);
    y += lh(f) + 2;
  }
  const lines: Array<[string, string, TruthKind]> = [];
  const tel = (): string => c.L(['電話', '手機', 'Tel', 'T', '行動'], ['Tel', 'T', 'Mobile', 'M', 'Phone', 'Cell']);
  lines.push([tel(), p.phone, 'phone']);
  if (r.chance(0.5)) lines.push([c.L(['公司', '市話', 'Office'], ['Office', 'Direct', 'O']), fakeLandline(r), 'phone']);
  if (r.chance(0.7)) lines.push([c.L(['Email', 'E', '信箱'], ['Email', 'E', 'e-mail']), p.email, 'email']);
  if (r.chance(0.35)) lines.push([c.L(['地址', 'Addr', '公司地址'], ['Address', 'A', 'Office']), addr(c), 'text']); // 公司地址（v3.1）
  for (const [lb, v, k] of r.chance(0.3) ? lines.reverse() : lines) {
    const label = r.chance(0.5) ? `${lb}:` : `${lb}`;
    y = c.lv(label, v, x, y, f, k, { inlineP: 0.6, gap: r.int(4, 12) });
  }
  if (r.chance(0.4)) {
    c.add(r.pick(['www.example.com', 'example.org', 'https://www.example.net']), x, y, f, 'text');
    y += lh(f) + 2;
  }
  return y;
}

/** 打開的單封 email。 */
function lEmailOpen(c: C): void {
  const { r, W, H } = c;
  const phone = c.dev === 'phone';
  const top = phone ? phoneStatus(c) : menuBar(c, r.pick(MAIL_APPS));
  const x = phone ? c.px(16) : r.chance(0.5) ? clamp(Math.round(W * 0.28), 200, 700) : c.px(r.int(40, 120));
  const w = W - x - c.px(phone ? 16 : 40);
  let y = top + c.px(phone ? 30 : 40);
  const subj = emailSubject(c);
  const sf = c.fs(phone ? 20 : 22, 2);
  const sres = emitMsg(c, subj, x, y, sf, w, { maxLines: 2 });
  y += sres.h + c.px(16);
  const s = person(c);
  const rcpt = person(c);
  const f = c.fs(14);
  const fsm = c.fs(12);
  const svc = r.chance(0.12);
  const sform = r.int(0, 3);
  if (svc) {
    const bn = c.add(biz(c), x, y, f, 'text');
    c.add(`<${r.pick(['noreply', 'no-reply', 'support', 'notifications', 'service', 'info', 'help', 'billing', 'hr', 'team'])}@${r.pick(DOMAINS)}>`, bn.rect.x + bn.rect.w + 8, y, fsm, 'email', { optional: true });
    y += lh(f) + 4;
  } else if (sform === 0) {
    c.add(`${s.name} <${s.email}>`, x, y, f, 'email', { inline: true });
    y += lh(f) + 4;
  } else if (sform === 1) {
    const nb = c.add(s.name, x, y, f, 'pii_value');
    c.add(`<${s.email}>`, nb.rect.x + nb.rect.w + 8, y, fsm, 'email');
    y += lh(f) + 4;
  } else if (sform === 2) {
    c.add(s.name, x, y, f, 'pii_value');
    y += lh(f) + 2;
    c.add(s.email, x, y, fsm, 'email');
    y += lh(fsm) + 4;
  } else {
    y = c.lv(c.L(['寄件者：', '寄件人', '來自：'], ['From:', 'From', 'Sender:']), s.email, x, y, f, 'email');
  }
  c.addR(`${dateShort(c)} ${clockStr(c)}`, x + w, y - lh(f), fsm, 'text');
  // 收件者
  const toForm = r.int(0, 2);
  if (toForm === 0) {
    const also = r.chance(0.5);
    const tm = c.uz() ? (also ? M('寄給 我、', [rcpt.name, 'pii_value']) : M('寄給 我')) : also ? M('to me, ', [rcpt.first, 'pii_value']) : M('to me');
    c.addM(tm, x, y, fsm, w);
  }
  else if (toForm === 1) c.lv(c.L(['收件者：', '收件人：'], ['To:', 'To']), rcpt.email, x, y, fsm, 'email');
  else c.lv(c.L(['收件者：', '收件人'], ['To:', 'To']), rcpt.name, x, y, fsm, 'pii_value');
  y += lh(fsm) + 4;
  if (r.chance(0.35)) {
    const cc = Array.from({ length: r.int(1, 3) }, () => person(c).email).join(', ');
    const ccT = ellip(cc, fsm, w - 60);
    y = c.lv(c.L(['副本：', '副本'], ['Cc:', 'CC']), ccT, x, y, fsm, 'email', ccT !== cc ? { extra: { fragment: true } } : {});
  }
  y += c.px(20);
  // 內文
  const bf = c.fs(15, 2);
  const g = greeting(c, rcpt);
  c.addM(g, x, y, bf, w);
  y += lh(bf) + c.px(12);
  const paras = r.int(1, 4);
  for (let i = 0; i < paras && y < c.lim(100); i++) {
    const res = emitMsg(c, bodyPara(c, 0.35), x, y, bf, w * (0.7 + r.next() * 0.3));
    y += res.h + c.px(14);
  }
  if (r.chance(0.3)) {
    c.add(c.L(['附件 (2)', '報價單.pdf', '會議記錄.docx'], ['2 attachments', 'quote.pdf', 'notes.docx']), x, y, fsm, 'text');
    y += lh(fsm) + 10;
  }
  y += 6;
  y = signature(c, x, y, s, w);
  if (r.chance(0.3) && y < H - 60) {
    const res = emitMsg(c, M(c.L('本郵件可能包含機密資訊，若您非指定收件人，請立即刪除。', 'This message may contain confidential information. If you are not the intended recipient, please delete it.')), x, y + 10, c.fs(11), w);
    y += res.h + 20;
  }
  if (!phone && y < H - 50) {
    let bx = x;
    for (const b of c.uz() ? ['回覆', '全部回覆', '轉寄'] : ['Reply', 'Reply all', 'Forward']) {
      c.add(b, bx, Math.min(H - 40, y + 20), c.fs(14), 'text');
      bx += textWidth(b, c.fs(14)) + 40;
    }
  }
}

/** email 討論串（含引用的前一封）。 */
function lEmailThread(c: C): void {
  const { r, W } = c;
  const top = menuBar(c, r.pick(MAIL_APPS));
  const x = c.px(r.int(40, 280));
  const w = Math.min(W - x - 40, c.px(r.int(700, 1200)));
  let y = top + c.px(30);
  c.addM(M('Re: ', emailSubject(c)), x, y, c.fs(20, 2), w);
  y += lh(c.fs(20)) + c.px(18);
  const people = Array.from({ length: r.int(2, 4) }, () => person(c));
  const f = c.fs(14);
  const fsm = c.fs(12);
  // 收合的較早訊息
  for (let i = 0; i < r.int(0, 3); i++) {
    const p = r.pick(people);
    c.add(p.name, x, y, f, 'pii_value');
    c.addR(dateShort(c), x + w, y, fsm, 'text');
    y += lh(f) + 2;
    c.addM(emailSnippet(c), x, y, fsm, w - 20);
    y += lh(fsm) + c.px(16);
  }
  // 展開的最新一封
  const s = r.pick(people);
  const nb = c.add(s.name, x, y, f, 'pii_value');
  if (r.chance(0.6)) c.add(`<${s.email}>`, nb.rect.x + nb.rect.w + 8, y, fsm, 'email');
  y += lh(f) + c.px(14);
  const bf = c.fs(14, 2);
  c.addM(greeting(c), x, y, bf, w);
  y += lh(bf) + 10;
  for (let i = 0; i < r.int(1, 2); i++) {
    const res = emitMsg(c, bodyPara(c, 0.35), x, y, bf, w);
    y += res.h + 12;
  }
  c.add(r.chance(0.7) ? s.first : s.name, x, y, bf, 'pii_value');
  y += lh(bf) + c.px(20);
  // 引用
  let depth = 0;
  while (y < c.lim(60) && depth < 3) {
    const q = r.pick(people);
    const qf = c.fs(13);
    const style = r.int(0, 2);
    const head: Msg =
      style === 0
        ? c.uz()
          ? M(`在 2026年${r.int(1, 12)}月${r.int(1, 28)}日 週${r.pick(WD_ZH)} ${clockStr(c)}，`, [q.name, 'pii_value'], ' <', [q.email, 'email'], '> 寫道：')
          : M(`On ${dateLong(c)} at ${clockStr(c)}, `, [q.name, 'pii_value'], ' <', [q.email, 'email'], '> wrote:')
        : style === 1
          ? M('-----Original Message-----')
          : M(c.L('寄件者: ', 'From: '), [q.name, 'pii_value']);
    const res = emitMsg(c, head, x, y, qf, w);
    y += res.h + 4;
    if (style === 1) {
      y = c.lv(c.L('寄件者:', 'From:'), `${q.name} <${q.email}>`, x, y, qf, 'email');
      y = c.lv(c.L('日期:', 'Sent:'), `${dateLong(c)} ${clockStr(c)}`, x, y, qf, 'text');
      y = c.lv(c.L('收件者:', 'To:'), r.pick(people).email, x, y, qf, 'email');
      y += 6;
    }
    const qx = x + c.px(12 + depth * 10);
    for (let i = 0; i < r.int(1, 4) && y < c.lim(40); i++) {
      const m = i === 0 ? greeting(c) : bodyPara(c, 0.3);
      const pre = r.chance(0.5) ? '> ' : '';
      const mm: Msg = { text: pre + m.text, spans: m.spans.map((sp) => ({ ...sp, s: sp.s + pre.length, e: sp.e + pre.length })) };
      const rr = emitMsg(c, mm, qx, y, qf, w - (qx - x));
      y += rr.h + 6;
    }
    y += c.px(16);
    depth++;
  }
}

/** 群組資訊／成員清單。 */
function lMembers(c: C): void {
  const { r, W } = c;
  const phone = c.dev === 'phone';
  let y = phone ? phoneStatus(c) : menuBar(c, r.pick([...CHAT_APPS, ...WORK_APPS]));
  const pw = phone ? W : clamp(Math.round(W * (0.25 + r.next() * 0.1)), 320, 640);
  const x0 = phone ? 0 : r.chance(0.6) ? W - pw : (W - pw) / 2;
  if (!phone) filler(c, 40, y + 40, Math.max(100, (x0 > 100 ? x0 : W) - 120), c.H - 20);
  const x = x0 + c.px(16);
  const w = pw - c.px(32);
  y += c.px(20);
  c.addW(groupName(c), x, y, c.fs(20, 2), 'text', w);
  y += lh(c.fs(20)) + 4;
  const total = r.int(4, 250);
  c.add(c.L([`成員 · ${total}`, `${total} 位成員`, `成員 (${total})`], [`${total} members`, `Members (${total})`, `Members · ${total}`]), x, y, c.fs(13), 'text');
  y += lh(c.fs(13)) + 10;
  if (r.chance(0.5)) {
    c.add(c.L(['搜尋成員', '搜尋'], ['Search members', 'Find a member']), x + 20, y, c.fs(13), 'placeholder');
    y += lh(c.fs(13)) + 14;
  }
  if (r.chance(0.6)) {
    c.add(c.L(['新增成員', '邀請'], ['Add members', 'Invite people']), x + c.px(48), y, c.fs(14), 'text');
    y += lh(c.fs(14)) + 14;
  }
  const f = c.fs(phone ? 16 : 14);
  const fsm = clamp(f - 2, 11, 28);
  const av = r.chance(0.7);
  const sub = r.int(0, 3);
  let first = true;
  while (y < c.lim(30)) {
    const p = person(c);
    const tx = av ? x + c.px(48) : x;
    if (av && r.chance(0.3)) c.add(p.initials, x + 6, y + 6, fsm, 'pii_value', { optional: true });
    const me = first && r.chance(0.4);
    first = false;
    c.addM(me ? M([p.name, 'pii_value'], c.L(' (你)', ' (you)')) : M([p.name, 'pii_value']), tx, y, f, w - (tx - x) - 80);
    if (r.chance(0.25)) c.addR(c.L(['管理員', '擁有者', '群主'], ['Admin', 'Owner', 'Moderator']), x + w, y, fsm, 'text');
    let yy = y + lh(f) + 2;
    const sk = sub === 3 ? r.int(0, 2) : sub;
    if (sk === 0) c.add(`@${p.handle}`, tx, yy, fsm, 'account');
    else if (sk === 1) c.add(p.phone, tx, yy, fsm, 'phone');
    else c.add(c.L(['上線中', '最後上線 3 小時前', '產品部', '設計師', '忙碌中'], ['Online', 'Last seen 3h ago', 'Product', 'Designer', 'Away']), tx, yy, fsm, 'text');
    yy += lh(fsm);
    y = yy + c.px(r.int(10, 18));
  }
}

/** 行事曆邀請／活動詳情。 */
function lInvite(c: C): void {
  const { r, W } = c;
  const phone = c.dev === 'phone';
  const top = phone ? phoneStatus(c) : menuBar(c, r.pick(CAL_APPS));
  const x = phone ? c.px(18) : c.px(r.int(60, 400));
  const w = (phone ? W : Math.min(W - x - 40, c.px(r.int(560, 900)))) - (phone ? 36 : 0);
  let y = top + c.px(24);
  c.addM(eventTitle(c), x, y, c.fs(22, 3), w);
  y += lh(c.fs(22)) + 8;
  const f = c.fs(14);
  c.add(`${dateLong(c)} · ${clockStr(c)} – ${clockStr(c)}`, x, y, f, 'text');
  y += lh(f) + 4;
  if (r.chance(0.4)) {
    c.add(c.L(['每週重複', '每兩週', '不重複'], ['Weekly on Thursdays', 'Every 2 weeks', 'Does not repeat']), x, y, c.fs(13), 'text');
    y += lh(c.fs(13)) + 4;
  }
  y += 10;
  const lf = c.fs(13);
  const org = person(c);
  const fields = r.int(0, 1) === 0;
  // 地點
  const loc = r.int(0, 3);
  if (loc === 0) y = c.lv(c.L(['地點', '位置'], ['Location', 'Where']), r.pick(ROOMS), x, y, lf, 'text', { below: fields });
  else if (loc === 1) {
    if (r.chance(0.5)) y = c.lv(c.L(['地點', '位置', '場地'], ['Location', 'Where', 'Venue']), `${biz(c)} ${addr(c)}`, x, y, lf, 'text', { below: fields });
    else y = c.lv(c.L(['地點（我家）', '聚會地點：我家', '住家'], ['Location (my place)', 'Where: our apartment', 'Home']), addr(c), x, y, lf, 'pii_value', { below: fields });
  }
  else if (loc === 2) {
    y = c.lv(c.L(['視訊會議', '線上會議'], ['Video call', 'Join online']), `meet.example.com/${r.digits(3)}-${r.digits(4)}-${r.digits(3)}`, x, y, lf, 'text', { below: fields });
    if (r.chance(0.7)) y = c.lv(c.L(['會議 ID', '會議號碼'], ['Meeting ID', 'Conference ID']), `${r.digits(3)} ${r.digits(4)} ${r.digits(4)}`, x, y, lf, 'text');
    if (r.chance(0.7)) y = c.lv(c.L(['密碼', '會議密碼'], ['Passcode', 'Password']), r.chance(0.5) ? r.digits(6) : pw(r), x, y, lf, 'password');
    if (r.chance(0.4)) y = c.lv(c.L(['撥入號碼', '電話撥入'], ['Dial-in', 'Join by phone']), r.chance(0.5) ? fakeLandline(r) : usPhone(r), x, y, lf, 'phone');
    if (r.chance(0.25)) y = c.lv('PIN', `${r.digits(r.int(4, 6))}#`, x, y, lf, 'password');
  } else {
    c.add(c.L('線上', 'Online'), x, y, lf, 'text');
    y += lh(lf) + 4;
  }
  y += 6;
  // 主辦人
  const of = r.int(0, 2);
  if (of === 0) y = c.lv(c.L(['主辦人', '召集人', '發起人'], ['Organizer', 'Host', 'Created by']), org.name, x, y, lf, 'pii_value', { below: fields });
  else if (of === 1) y = c.lv(c.L(['主辦人', '召集人'], ['Organizer', 'Host']), org.email, x, y, lf, 'email', { below: fields });
  else {
    c.add(c.L(['主辦人', '召集人'], ['Organizer', 'Host']), x, y, lf, 'label');
    y += lh(lf) + 2;
    c.add(org.name, x, y, f, 'pii_value');
    c.add(org.email, x + textWidth(org.name, f) + 14, y + 1, lf, 'email');
    y += lh(f) + 6;
  }
  y += 8;
  const n = r.int(2, 14);
  c.add(c.L([`參加者 (${n})`, `與會者 ${n} 人`, '邀請對象'], [`Guests (${n})`, `${n} attendees`, 'Attendees']), x, y, lf, 'label');
  y += lh(lf) + 6;
  const rsvp = r.chance(0.7);
  for (let i = 0; i < n && y < c.lim(80); i++) {
    const p = person(c);
    const show = r.int(0, 3);
    let bx: TextBox;
    if (show === 0) bx = c.add(p.email, x + 12, y, f, 'email');
    else if (show === 1) bx = c.add(`${p.name} <${p.email}>`, x + 12, y, f, 'email', { inline: true });
    else if (show === 2 && i === 0) bx = c.add(`${org.name}${c.L([' (主辦人)', '（召集人）'], [' (organizer)', ' · Organizer'])}`, x + 12, y, f, 'pii_value', { inline: true });
    else bx = c.add(p.name, x + 12, y, f, 'pii_value');
    if (rsvp) c.add(c.L(['已接受', '未回覆', '暫定', '已拒絕'], ['Accepted', 'Awaiting', 'Maybe', 'Declined']), Math.max(bx.rect.x + bx.rect.w + 16, x + w * 0.65), y, c.fs(12), 'text');
    y += lh(f) + c.px(r.int(6, 12));
  }
  y += 10;
  if (r.chance(0.6)) {
    const res = emitMsg(c, bodyPara(c, 0.25), x, y, c.fs(13), w);
    y += res.h + 14;
  }
  if (y < c.H - 50) {
    let bx = x;
    c.add(c.L(['要參加嗎？', '回覆'], ['Going?', 'RSVP']), bx, y, f, 'text');
    bx += textWidth(c.L('要參加嗎？', 'Going?'), f) + 20;
    for (const b of c.uz() ? ['是', '否', '也許'] : ['Yes', 'No', 'Maybe']) {
      c.add(b, bx, y, f, 'text');
      bx += textWidth(b, f) + 30;
    }
  }
}

/** 週曆：事件色塊裡的標題可能含人名。 */
function lCalWeek(c: C): void {
  const { r, W, H } = c;
  const top = menuBar(c, r.pick(CAL_APPS));
  const side = r.chance(0.6) ? clamp(Math.round(W * 0.16), 170, 340) : 0;
  const f = c.fs(13);
  const fsm = c.fs(12);
  const m = r.int(1, 12);
  c.add(c.uz() ? `2026年${m}月` : `${MON_EN[m - 1]} 2026`, side + 20, top + 10, c.fs(20, 2), 'text');
  if (side) {
    let y = top + 60;
    const me = person(c);
    c.add(c.L(['我的行事曆', '行事曆'], ['My calendars', 'Calendars']), 14, y, f, 'label');
    y += lh(f) + 8;
    if (r.chance(0.5)) c.add(me.name, 24, y, fsm, 'pii_value');
    else c.add(me.email, 24, y, fsm, 'email');
    y += lh(fsm) + 6;
    for (const s of c.uz() ? ['家人', '國定假日', '生日'] : ['Family', 'Holidays', 'Birthdays']) {
      c.add(s, 24, y, fsm, 'text');
      y += lh(fsm) + 6;
    }
    y += 10;
    c.add(c.L(['其他行事曆', '同事'], ['Other calendars', 'Coworkers']), 14, y, f, 'label');
    y += lh(f) + 8;
    for (let i = 0; i < r.int(1, 4); i++) {
      c.addW(person(c).name, 24, y, fsm, 'pii_value', side - 30);
      y += lh(fsm) + 6;
    }
  }
  const gx = side + c.px(60);
  const days = r.pick([5, 7, 7]);
  const dw = (W - gx - 10) / days;
  const hy = top + c.px(56);
  for (let d = 0; d < days; d++) {
    const dd = r.int(1, 28);
    c.add(c.uz() ? `週${WD_ZH[d]} ${dd}` : `${(WD_EN[d] ?? '').slice(0, 3)} ${dd}`, gx + d * dw + 6, hy, f, 'text');
  }
  const gy = hy + lh(f) + 16;
  const hh = c.px(r.int(44, 64));
  const startH = r.int(7, 10);
  for (let h = 0; gy + h * hh < H - 20; h++) {
    const hr = startH + h;
    c.add(c.uz() ? `${hr < 12 ? '上午' : '下午'} ${hr % 12 || 12} 時` : `${hr % 12 || 12} ${hr < 12 ? 'AM' : 'PM'}`, side + 4, gy + h * hh - 6, fsm, 'text');
  }
  const ev = r.int(4, 16);
  const used = new Set<string>();
  for (let i = 0; i < ev; i++) {
    const d = r.int(0, days - 1);
    const h = r.int(0, Math.max(0, Math.floor((H - gy - 60) / hh) - 1));
    const k = `${d}:${h}`;
    if (used.has(k)) continue;
    used.add(k);
    used.add(`${d}:${h + 1}`);
    const ex = gx + d * dw + 4;
    const ey = gy + h * hh + 2;
    const t = eventTitle(c);
    const res = emitMsg(c, t, ex, ey, fsm, dw - 10, { maxLines: 2 });
    if (r.chance(0.6)) c.addW(r.chance(0.5) ? `${startH + h}:00 – ${startH + h + 1}:00` : r.pick(ROOMS), ex, ey + res.h + 2, clamp(fsm - 1, 11, 28), 'text', dw - 10);
  }
}

/** 文件留言串（右側欄）。 */
function lComments(c: C): void {
  const { r, W, H } = c;
  const top = menuBar(c, r.pick(['Docs', 'Teamboard', '協作盤', 'Stackwise']));
  const sw = clamp(Math.round(W * (0.24 + r.next() * 0.08)), 300, 700);
  const sx = W - sw;
  filler(c, c.px(r.int(60, 200)), top + 50, sx - c.px(260), H - 20);
  let y = top + c.px(20);
  const f = c.fs(14);
  const fsm = c.fs(12);
  const x = sx + c.px(14);
  const w = sw - c.px(28);
  c.add(c.L(['留言', `${r.int(2, 30)} 則留言`, '評論'], ['Comments', `${r.int(2, 30)} comments`, 'Activity']), x, y, c.fs(16), 'text');
  y += lh(c.fs(16)) + 14;
  while (y < c.lim(60)) {
    const threadN = r.int(1, 4);
    if (r.chance(0.4)) {
      c.addW(`"${r.pick(c.uz() ? DOC_ZH : DOC_EN)}"`, x, y, fsm, 'text', w);
      y += lh(fsm) + 6;
    }
    for (let i = 0; i < threadN && y < c.lim(40); i++) {
      const p = person(c);
      const ix = x + (i > 0 ? c.px(20) : 0);
      if (r.chance(0.35)) c.add(p.initials, ix, y, fsm, 'pii_value', { optional: true });
      const nx = ix + (r.chance(0.5) ? c.px(34) : 0);
      const nb = c.add(p.name, nx, y, f, 'pii_value');
      c.add(relStr(c), nb.rect.x + nb.rect.w + 10, y + 1, fsm, 'text');
      y += lh(f) + 4;
      let m: Msg;
      const k = r.next();
      if (k < 0.2) {
        const q = person(c);
        m = r.chance(0.6) ? M('@', [q.name, 'pii_value'], ' ', chatMsg(c, 0).text) : M('+', [q.email, 'email'], ' ', c.L('請協助確認', 'please review'));
      } else if (k < 0.3) {
        const q = person(c);
        m = c.uz() ? M('已指派給 ', [q.name, 'pii_value']) : M('Assigned to ', [q.name, 'pii_value']);
      } else {
        m = chatMsg(c, 0.25);
      }
      const res = emitMsg(c, m, nx, y, f, w - (nx - x));
      y += res.h + 8;
    }
    if (r.chance(0.6)) {
      c.add(c.L(['回覆…', '回覆或新增其他人（使用 @）'], ['Reply…', 'Reply or add others with @']), x + 10, y, fsm, 'placeholder');
      if (r.chance(0.5)) c.addR(c.L(['解決', '標示為已解決'], ['Resolve', 'Mark resolved']), x + w, y, fsm, 'text');
      y += lh(fsm) + 10;
    }
    y += c.px(18);
  }
}

/** 通話紀錄（手機最近通話或桌面軟體電話）。 */
function lCallLog(c: C): void {
  const { r, W } = c;
  const phone = c.dev === 'phone';
  let y = phone ? phoneStatus(c) : menuBar(c, r.pick(['Dialer', '通話', 'Ringo']));
  const x = c.px(16);
  const f = c.fs(phone ? 17 : 14);
  const fsm = clamp(f - 3, 11, 28);
  c.add(c.L(['最近通話', '通話紀錄', '通話記錄'], ['Recents', 'Call history', 'Recent calls']), x, y + 6, c.fs(24, 3), 'text');
  y += lh(c.fs(24)) + 16;
  if (r.chance(0.6)) {
    c.add(c.L('全部', 'All'), x, y, c.fs(14), 'text');
    c.add(c.L(['未接', '未接來電'], ['Missed', 'Missed calls']), x + c.px(80), y, c.fs(14), 'text');
    y += lh(c.fs(14)) + 14;
  }
  const table = !phone && r.chance(0.6);
  const cols = [0, 0.32, 0.55, 0.78].map((p) => x + (W - 2 * x) * p);
  if (table) {
    const hd = c.uz() ? ['名稱', '號碼', '時間', '通話時長'] : ['Name', 'Number', 'Time', 'Duration'];
    hd.forEach((h, i) => c.add(h, cols[i] ?? x, y, fsm, 'label'));
    y += lh(fsm) + 10;
  }
  while (y < c.lim(phone ? 90 : 30)) {
    const p = person(c);
    const k = r.next();
    const missed = r.chance(0.3);
    if (table) {
      if (k < 0.75) c.add(p.name, cols[0] ?? x, y, f, 'pii_value');
      else c.add(c.L(['未知號碼', '私人號碼'], ['Unknown', 'No caller ID']), cols[0] ?? x, y, f, 'text');
      c.add(k < 0.9 ? p.phone : '0800-' + r.digits(3) + '-' + r.digits(3), cols[1] ?? x, y, f, k < 0.9 ? 'phone' : 'text');
      c.add(`${dateShort(c)} ${clockStr(c)}`, cols[2] ?? x, y, fsm, 'text');
      c.add(missed ? c.L('未接', 'Missed') : `${pad2(r.int(0, 59))}:${pad2(r.int(0, 59))}`, cols[3] ?? x, y, fsm, 'text');
      y += lh(f) + c.px(12);
      continue;
    }
    let title: Msg;
    let sub: Msg;
    if (k < 0.55) {
      title = r.chance(0.25) ? M([p.name, 'pii_value'], ` (${r.int(2, 5)})`) : M([p.name, 'pii_value']);
      sub = r.chance(0.3) ? M([p.phone, 'phone']) : M(c.L(['行動電話', '住家', '公司', '手機'], ['mobile', 'home', 'work']));
    } else if (k < 0.8) {
      title = M([p.phone, 'phone']);
      sub = M(c.L(['台北市', '新北市', '台灣', '未知'], ['Taiwan', 'Seattle, WA', 'Unknown']));
    } else if (k < 0.9) {
      title = M(c.L(['未知號碼', '私人號碼', '可能是詐騙'], ['Unknown', 'No Caller ID', 'Spam Risk']));
      sub = M(c.L('行動電話', 'mobile'));
    } else {
      title = M(biz(c));
      sub = r.chance(0.5) ? M(`0800-${r.digits(3)}-${r.digits(3)}`) : M([fakeLandline(r), 'phone']);
    }
    c.addM(title, x + c.px(30), y, f, W * 0.62);
    c.addR(r.chance(0.6) ? clockStr(c) : dateShort(c), W - x - c.px(30), y + 2, fsm, 'text');
    y += lh(f) + 2;
    c.addM(missed ? M(c.L('未接來電', 'Missed call'), ' · ', sub) : sub, x + c.px(30), y, fsm, W * 0.62);
    y += lh(fsm) + c.px(r.int(12, 20));
  }
  if (phone && !c.nz.scroll) {
    const tabs = c.uz() ? ['個人收藏', '最近通話', '聯絡人', '鍵盤', '語音信箱'] : ['Favorites', 'Recents', 'Contacts', 'Keypad', 'Voicemail'];
    const tw = W / tabs.length;
    tabs.forEach((t, i) => c.addC(t, tw * i + tw / 2, c.H - 30, c.fs(11), 'text'));
  }
}

/** 語音信箱（含轉錄文字）。 */
function lVoicemail(c: C): void {
  const { r, W } = c;
  let y = phoneStatus(c);
  const x = c.px(18);
  const w = W - 2 * x;
  c.add(c.L(['語音信箱', '語音留言'], ['Voicemail', 'Voice messages']), x, y + 4, c.fs(24, 3), 'text');
  y += lh(c.fs(24)) + 18;
  const f = c.fs(16);
  const fsm = c.fs(13);
  let expanded = r.int(0, 2);
  while (y < c.lim(60)) {
    const p = person(c);
    const known = r.chance(0.6);
    c.add(known ? p.name : p.phone, x, y, f, known ? 'pii_value' : 'phone');
    c.addR(dateShort(c), x + w, y, fsm, 'text');
    y += lh(f) + 2;
    c.add(`${known ? c.L('行動電話', 'mobile') : c.L('台灣', 'Taiwan')} · ${r.int(0, 2)}:${pad2(r.int(3, 59))}`, x, y, fsm, 'text');
    y += lh(fsm) + 6;
    if (expanded-- === 0 || r.chance(0.3)) {
      const caller = person(c);
      const t = c.uz()
        ? r.pick([
            () => M('嗨，我是', [caller.name, 'pii_value'], '，有空回電給我，我的號碼是 ', [caller.phone, 'phone'], '，謝謝。'),
            () => M('您好，這裡是', biz(c), '，關於您預約的門診，', [r.pick(['胃食道逆流', '高血壓', '過敏']), 'pii_value'], '的檢查報告已經出來了。'),
            () => M('喂，我是', [caller.first, 'pii_value'], '，鑰匙我放在警衛室了，晚點再聊。'),
            () => M('您好，包裹要送到 ', [fakeAddress(r), 'pii_value'], '，家裡沒人，請回電。'),
          ])()
        : r.pick([
            () => M('Hey, it is ', [caller.first, 'pii_value'], '. Call me back at ', [caller.phone, 'phone'], ' when you get a chance.'),
            () => M('Hi, this is ', biz(c), ' calling about your ', [r.pick(['blood test results', 'MRI follow-up', 'allergy panel']), 'pii_value'], '. Please call us back.'),
            () => M('Hi, ', [caller.name, 'pii_value'], ' here, just checking in about Friday. Talk soon.'),
            () => M('Delivery for ', [addrEn(r), 'pii_value'], ', nobody was home.'),
          ])();
      c.add(c.L(['轉錄文字', '逐字稿（測試版）'], ['Transcription', 'Transcript (beta)']), x, y, fsm, 'label');
      y += lh(fsm) + 4;
      const res = emitMsg(c, t, x, y, fsm, w);
      y += res.h + 8;
      let bx = x;
      for (const b of c.uz() ? ['播放', '回撥', '刪除'] : ['Play', 'Call back', 'Delete']) {
        c.add(b, bx, y, fsm, 'text');
        bx += textWidth(b, fsm) + 40;
      }
      y += lh(fsm) + 6;
    }
    y += c.px(r.int(12, 20));
  }
}

/** 簡訊對話：服務商傳來的驗證碼、交易與物流訊息。 */
function lSmsThread(c: C): void {
  const { r, W, H } = c;
  let y = phoneStatus(c);
  const brand = r.pick([...BANK_APPS, ...SHOP_APPS, ...DELIV_APPS]);
  const hk = r.int(0, 2);
  const f = c.fs(15);
  const fsm = c.fs(12);
  if (hk === 0) c.addC(r.digits(r.pick([5, 6, 8])), W / 2, y + 8, c.fs(16), 'text');
  else if (hk === 1) c.addC(brand, W / 2, y + 8, c.fs(16), 'text');
  else c.addC(r.chance(0.5) ? fakeMobile(r) : fakeLandline(r), W / 2, y + 8, c.fs(16), 'phone');
  y += lh(c.fs(16)) + 6;
  if (r.chance(0.6)) {
    c.addC(c.L(['簡訊', '文字簡訊'], ['Text Message', 'SMS']), W / 2, y + 10, fsm, 'text');
    y += lh(fsm) + 16;
  }
  const maxB = Math.round(W * (0.66 + r.next() * 0.12));
  const x = c.px(14);
  const end = c.nz.scroll ? H * 1.4 : H - 70;
  while (y < end - 60) {
    if (r.chance(0.3)) {
      c.addC(`${dateShort(c)} ${clockStr(c)}`, W / 2, y, fsm, 'text');
      y += lh(fsm) + 8;
    }
    const k = r.next();
    const m = k < 0.5 ? otpMsg(c, brand) : k < 0.7 ? bankMsg(c) : k < 0.88 ? deliveryMsg(c) : r.pick([
      () => (c.uz() ? M([person(c, true).honor, 'pii_value'], `您好，提醒您 ${dateShort(c)} ${clockStr(c)} 於${r.pick(BIZ_ZH)}的${r.pick(['牙科', '家醫科', '皮膚科'])}門診，如需取消請回覆 N。`) : M('Hi ', [person(c, false).first, 'pii_value'], `, reminder: your appointment at ${r.pick(BIZ_EN)} is on ${dateShort(c)}. Reply C to confirm.`)),
      () => M(c.L(`客服專線 0800-${r.digits(3)}-${r.digits(3)}，服務時間 9:00-18:00`, `Questions? Call 0800-${r.digits(3)}-${r.digits(3)} (toll-free)`)),
    ])();
    const res = emitMsg(c, m, x + 12, y, f, maxB - 24);
    y += res.h + 4;
    if (m.spans.some((s) => s.k === 'password') && r.chance(0.3)) {
      const code = m.spans.find((s) => s.k === 'password');
      if (code) {
        const v = m.text.slice(code.s, code.e);
        c.add(r.chance(0.5) ? c.L(`複製「${v}」`, `Copy "${v}"`) : c.L(`複製驗證碼 ${v}`, `Copy code ${v}`), x + 12, y + 4, fsm, 'password', { inline: true });
        y += lh(fsm) + 6;
      }
    }
    y += c.px(r.int(14, 24));
  }
  if (!c.nz.scroll) {
    if (r.chance(0.5)) c.add(c.L(['簡訊', '文字訊息'], ['Text Message', 'Message']), x + 40, H - 46, c.fs(14), 'placeholder');
    else c.add(c.L('無法回覆此簡訊', 'This sender does not accept replies'), x + 40, H - 46, c.fs(14), 'text');
  }
}

/** 簡訊收件匣。 */
function lSmsInbox(c: C): void {
  const { r, W } = c;
  let y = c.dev === 'desktop' ? menuBar(c, c.L('訊息', 'Messages')) : phoneStatus(c);
  const lw = c.dev === 'desktop' ? clamp(Math.round(W * 0.3), 320, 620) : W;
  const x = c.px(16);
  c.add(c.L(['訊息', '簡訊'], ['Messages', 'Texts']), x, y + 4, c.fs(24, 3), 'text');
  y += lh(c.fs(24)) + 14;
  if (r.chance(0.5)) {
    let tx = x;
    for (const t of c.uz() ? ['個人', '交易', '促銷', '垃圾訊息'] : ['Personal', 'Transactions', 'Promotions', 'Junk']) {
      c.add(t, tx, y, c.fs(13), 'text');
      tx += textWidth(t, c.fs(13)) + 22;
    }
    y += lh(c.fs(13)) + 14;
  }
  const f = c.fs(16);
  const fsm = c.fs(13);
  while (y < c.lim(30)) {
    const p = person(c);
    const k = r.next();
    const sender: Msg = k < 0.35 ? M([p.name, 'pii_value']) : k < 0.6 ? M([p.phone, 'phone']) : k < 0.8 ? M(r.digits(r.pick([5, 6, 8]))) : M(r.pick([...BANK_APPS, ...DELIV_APPS, ...SHOP_APPS]));
    const prev = k < 0.6 ? chatMsg(c, 0.35) : r.pick([() => otpMsg(c), () => bankMsg(c), () => deliveryMsg(c), () => M(c.L('本週限定 8 折，立即選購！', 'Flash sale: 20% off today only!'))])();
    const time = r.chance(0.5) ? clockStr(c) : dateShort(c);
    c.addM(sender, x + c.px(r.chance(0.5) ? 52 : 4), y, f, lw - 140);
    c.addR(time, lw - x, y + 2, fsm, 'text');
    y += lh(f) + 3;
    const res = emitMsg(c, prev, x + c.px(r.chance(0.5) ? 52 : 4), y, fsm, lw - x - c.px(70), { maxLines: 2 });
    y += res.h + c.px(r.int(14, 22));
  }
}

/** 物流／外送 App 的配送更新。 */
function lDelivery(c: C): void {
  const { r, W } = c;
  const phone = c.dev === 'phone';
  let y = phone ? phoneStatus(c) : menuBar(c, r.pick(DELIV_APPS));
  const w = phone ? W - c.px(32) : Math.min(W - 80, c.px(r.int(560, 860)));
  const x = phone ? c.px(16) : r.pick([c.px(60), (W - w) / 2]);
  c.add(r.pick(DELIV_APPS), x, y + 6, c.fs(20, 2), 'text');
  y += lh(c.fs(20)) + 20;
  const f = c.fs(14);
  const fsm = c.fs(12);
  const p = person(c);
  const cards = r.int(1, 4);
  for (let i = 0; i < cards && y < c.lim(80); i++) {
    c.add(c.L(['包裹已送達', '配送中', '已抵達取貨門市', '已出貨', '派送失敗'], ['Delivered', 'Out for delivery', 'Ready for pickup', 'Shipped', 'Delivery attempted']), x, y, c.fs(17, 2), 'text');
    c.addR(`${dateShort(c)} ${clockStr(c)}`, x + w, y + 3, fsm, 'text');
    y += lh(c.fs(17)) + 8;
    if (r.chance(0.5)) {
      const res = emitMsg(c, deliveryMsg(c), x, y, f, w);
      y += res.h + 8;
    }
    const fields: Array<() => void> = [
      () => (y = c.lv(c.L(['收件人', '收件者', '收貨人'], ['Recipient', 'Ship to', 'Deliver to']), r.chance(0.7) ? p.name : p.honor, x, y, fsm, 'pii_value', { vf: f })),
      () => (y = c.lv(c.L(['地址', '送貨地址', '配送地址'], ['Address', 'Shipping address', 'Deliver to']), addr(c, p.zh), x, y, fsm, 'pii_value', { vf: f, below: r.chance(0.5) })),
      () => (y = c.lv(c.L(['電話', '聯絡電話', '手機'], ['Phone', 'Contact', 'Mobile']), r.chance(0.5) ? maskMiddle(p.phone, 4, 3) : p.phone, x, y, fsm, 'phone', { vf: f })),
      () => (y = c.lv(c.L(['追蹤號碼', '貨運單號', '託運單號'], ['Tracking no.', 'Tracking', 'Waybill']), r.chance(0.5) ? r.digits(12) : `TW${r.digits(10)}`, x, y, fsm, 'text', { vf: f })),
      () => (y = c.lv(c.L(['訂單編號', '訂單號碼'], ['Order #', 'Order number']), `${r.pick(['', 'SO', 'A'])}${r.digits(r.int(8, 12))}`, x, y, fsm, 'text', { vf: f })),
      () => (y = c.lv(c.L(['取件碼', '取貨驗證碼', '取件密碼'], ['Pickup code', 'Locker PIN', 'Collection code']), r.digits(r.pick([4, 6])), x, y, fsm, 'password', { vf: f })),
      () => (y = c.lv(c.L(['取貨門市', '門市'], ['Pickup point', 'Store']), r.pick(STORES), x, y, fsm, 'text', { vf: f })),
      () => (y = c.lv(c.L(['貨到付款', '應付金額', '代收金額'], ['Cash on delivery', 'Amount due', 'COD']), fmtAmount(r, r.int(99, 9800)), x, y, fsm, 'other_amount', { vf: f })),
      () => (y = c.lv(c.L(['配送員', '司機'], ['Courier', 'Driver']), r.chance(0.5) ? person(c).honor : person(c).first, x, y, fsm, 'pii_value', { vf: f })),
      () => (y = c.lv(c.L(['預計送達', '預計到貨'], ['ETA', 'Arriving']), `${dateShort(c)} ${clockStr(c)}`, x, y, fsm, 'text', { vf: f })),
    ];
    const order = fields.map((fn, idx) => ({ fn, k: r.next() + (idx < 3 ? -0.3 : 0) })).sort((a, b) => a.k - b.k);
    for (const { fn } of order.slice(0, r.int(3, 8))) if (y < c.lim(30)) fn();
    if (r.chance(0.5)) {
      y += 6;
      for (const step of c.uz() ? ['已出貨', '轉運中', '配送中', '已送達'] : ['Shipped', 'In transit', 'Out for delivery', 'Delivered']) {
        if (r.chance(0.3)) continue;
        c.add(step, x + 20, y, fsm, 'text');
        c.addR(`${dateShort(c)} ${clockStr(c)}`, x + w, y, fsm, 'text');
        y += lh(fsm) + 8;
      }
    }
    y += c.px(24);
  }
  if (r.chance(0.4) && y < c.H - 40) c.add(c.L(`客服專線 0800-${r.digits(3)}-${r.digits(3)}`, `Support: 0800-${r.digits(3)}-${r.digits(3)}`), x, y, fsm, 'text');
}

/** 訂房／訂位／機票確認信或訊息。 */
function lBooking(c: C): void {
  const { r, W } = c;
  const phone = c.dev === 'phone';
  const top = phone ? phoneStatus(c) : menuBar(c, r.pick(MAIL_APPS));
  const w = phone ? W - c.px(32) : Math.min(W - 80, c.px(r.int(600, 900)));
  const x = phone ? c.px(16) : r.pick([c.px(80), (W - w) / 2]);
  let y = top + c.px(24);
  const kind = r.int(0, 2);
  const by = <T,>(hotel: T, rest: T, flight: T): T => (kind === 0 ? hotel : kind === 1 ? rest : flight);
  const brand = kind === 0 ? r.pick(['晴空旅宿', 'Fernbrook Hotel', '海岬民宿']) : kind === 1 ? r.pick(['山嵐餐酒館', 'Saltmarsh Bistro', '小巷食堂']) : r.pick(['Aurora Air', '遠颺航空', 'Skylark Airways']);
  c.add(brand, x, y, c.fs(18, 2), 'text');
  y += lh(c.fs(18)) + 10;
  c.add(by(c.L(['訂房確認', '您的預訂已確認'], ['Booking confirmed', 'Your stay is booked']), c.L(['訂位成功', '訂位確認'], ['Reservation confirmed', 'Table booked']), c.L(['電子機票收據', '訂票完成'], ['E-ticket receipt', 'Your trip is booked'])), x, y, c.fs(22, 3), 'text');
  y += lh(c.fs(22)) + 14;
  const p = person(c);
  const bf = c.fs(14);
  c.addM(greeting(c, p), x, y, bf, w);
  y += lh(bf) + 8;
  const intro = c.L(['感謝您的預訂，以下是您的預訂資訊：', '您的訂位已完成，期待您的光臨。'], ['Thank you for booking with us. Here are your details:', 'We look forward to welcoming you.']);
  y += emitMsg(c, M(intro), x, y, bf, w).h + 14;
  const lf = c.fs(13);
  const vf = c.fs(14);
  const below = r.chance(0.4);
  const vx = below ? undefined : x + c.px(r.int(110, 160));
  const fields: Array<[string, string, TruthKind]> = [
    [c.L(['訂位代號', '確認編號', '訂單編號'], ['Confirmation #', 'Booking ref', 'Reservation code']), r.chance(0.5) ? `${r.pick(['K', 'R', 'B'])}${r.digits(7)}` : `${'ABCDEFGHJKLMNPQRSTUVWXYZ'.charAt(r.int(0, 23))}${r.digits(2)}${'QWERTYUP'.charAt(r.int(0, 7))}${r.digits(2)}`, 'text'],
    [by(c.L(['住客', '姓名'], ['Guest', 'Name']), c.L(['訂位人', '姓名'], ['Booked by', 'Name']), c.L(['旅客姓名', '乘客'], ['Passenger', 'Traveler'])), r.chance(0.5) ? p.name : `${p.last.toUpperCase()}/${p.first.toUpperCase()}`, 'pii_value'],
    [by(c.L(['入住', '入住日期'], ['Check-in', 'Arrival']), c.L(['用餐時間', '日期'], ['Time', 'Date']), c.L(['出發', '起飛時間'], ['Departure', 'Departs'])), `${dateLong(c)} ${clockStr(c)}`, 'text'],
    by<[string, string, TruthKind]>(
      [c.L(['房型', '客房'], ['Room', 'Room type']), c.L(['雙人房', '家庭四人房', '豪華單人房'], ['Deluxe King', 'Twin Room', 'Family Suite']), 'text'],
      [c.L(['人數', '用餐人數'], ['Party size', 'Guests']), c.L(`${r.int(1, 8)} 位`, `${r.int(1, 8)} guests`), 'text'],
      [c.L(['座位', '航班'], ['Seat', 'Flight']), r.chance(0.5) ? `${r.int(1, 40)}${'ACDF'.charAt(r.int(0, 3))}` : `AU ${r.int(100, 999)}`, 'text'],
    ),
    [c.L(['聯絡電話', '手機', '電話'], ['Phone', 'Mobile', 'Contact']), p.phone, 'phone'],
    [c.L(['Email', '電子郵件'], ['Email', 'E-mail']), p.email, 'email'],
    [by(c.L(['會員編號', '會員卡號'], ['Member no.', 'Rewards ID']), c.L(['會員編號', '會員號'], ['Member no.', 'Loyalty #']), c.L(['常客號碼', '會員編號'], ['Frequent flyer #', 'Miles no.'])), r.chance(0.5) ? `${r.pick(['GM', 'SK', ''])}${r.digits(r.int(8, 10))}` : maskMiddle(r.digits(10), 2, 4), 'account'],
    [c.L(['付款卡片', '付款方式'], ['Card', 'Paid with']), fakeMaskedCard(r), 'card'],
    [c.L(['總金額', '應付金額', '訂金'], ['Total', 'Amount paid', 'Deposit']), fmtAmount(r, r.int(500, 48000), c.uz() ? undefined : 'dollar'), 'other_amount'],
    by<[string, string, TruthKind]>(
      [c.L(['飯店地址', '地址'], ['Hotel address', 'Address']), addr(c), 'text'],
      [c.L(['餐廳地址', '地址'], ['Location', 'Address']), addr(c), 'text'],
      [c.L(['帳單地址', '通訊地址'], ['Billing address', 'Mailing address']), addr(c), 'pii_value'],
    ),
  ];
  if (kind !== 1) fields.push([c.L(['證件號碼', '身分證字號', '護照號碼'], ['Passport', 'ID no.', 'Travel document']), r.chance(0.5) ? maskMiddle(fakeTwId(r), 3, 3) : `${r.pick(['X', 'P'])}${r.digits(8)}`, 'id_number']);
  const n = r.int(5, fields.length);
  const order = fields.map((fv, i) => ({ fv, k: i < 3 ? i - 10 : r.next() })).sort((a, b) => a.k - b.k).slice(0, n);
  for (const { fv } of order) {
    if (y > c.lim(30)) break;
    y = c.lv(fv[0], fv[1], x, y, lf, fv[2], { vf, below, vx, inlineP: 0.15 });
    y += 4;
  }
  y += 10;
  const tail = r.pick([
    () => M(c.L(`如需取消或變更，請撥打 0800-${r.digits(3)}-${r.digits(3)}`, `To change or cancel, call 0800-${r.digits(3)}-${r.digits(3)}`)),
    () => M(c.L('如有問題請來電 ', 'Questions? Call us at '), [fakeLandline(r), 'phone']),
    () => M(c.L('本信件由系統自動發送，請勿直接回覆。', 'This is an automated message, please do not reply.')),
  ])();
  emitMsg(c, tail, x, y, c.fs(12), w);
}

/** 聯絡人詳細資料（展示頁，不是填寫頁）。 */
function lContact(c: C): void {
  const { r, W } = c;
  const phone = c.dev === 'phone';
  let y = phone ? phoneStatus(c) : menuBar(c, c.L('聯絡人', 'Contacts'));
  const pw = phone ? W : clamp(Math.round(W * 0.45), 400, 900);
  const x0 = phone ? 0 : r.pick([c.px(280), (W - pw) / 2, W - pw - 20]);
  if (!phone && x0 >= c.px(280)) {
    let ly = y + 30;
    while (ly < c.H - 20 && ly < y + 30 + 40 * 30) {
      c.addW(person(c).name, 20, ly, c.fs(14), 'pii_value', x0 - 40);
      ly += lh(c.fs(14)) + 12;
    }
  }
  const p = person(c);
  const center = phone && r.chance(0.6);
  const cx = x0 + pw / 2;
  const x = x0 + c.px(24);
  y += c.px(30);
  if (r.chance(0.5)) {
    if (center) c.addC(p.initials, cx, y, c.fs(26), 'pii_value', { optional: true });
    else c.add(p.initials, x, y, c.fs(26), 'pii_value', { optional: true });
    y += lh(c.fs(26)) + 14;
  }
  const nf = c.fs(24, 3);
  if (center) c.addC(p.name, cx, y, nf, 'pii_value');
  else c.add(p.name, x, y, nf, 'pii_value');
  y += lh(nf) + 4;
  if (r.chance(0.6)) {
    const co = `${c.L(['業務經理', '設計師', '工程師', '會計'], ['Sales Manager', 'Designer', 'Engineer', 'Accountant'])} · ${biz(c)}`;
    if (center) c.addC(co, cx, y, c.fs(13), 'text');
    else c.add(co, x, y, c.fs(13), 'text');
    y += lh(c.fs(13)) + 4;
  }
  y += 14;
  const acts = c.uz() ? ['訊息', '通話', '視訊', '郵件'] : ['message', 'call', 'video', 'mail'];
  const aw = (pw - 40) / acts.length;
  acts.forEach((a, i) => c.addC(a, x0 + 20 + aw * i + aw / 2, y, c.fs(12), 'text'));
  y += lh(c.fs(12)) + 24;
  const lf = c.fs(13);
  const vf = c.fs(16);
  const below = r.chance(0.6);
  const rows: Array<() => void> = [
    () => (y = c.lv(c.L(['手機', '行動電話', '行動'], ['mobile', 'Mobile', 'cell']), p.phone, x, y, lf, 'phone', { below, vf })),
    () => (y = c.lv(c.L(['住家', '公司', '市話'], ['home', 'work', 'Office']), fakeLandline(r), x, y, lf, 'phone', { below, vf })),
    () => (y = c.lv(c.L(['電子郵件', '個人', '工作'], ['email', 'home', 'work']), p.email, x, y, lf, 'email', { below, vf })),
    () => (y = c.lv(c.L(['住家地址', '地址'], ['home', 'Address']), addr(c, p.zh), x, y, lf, 'pii_value', { below: true, vf })),
    () => (y = c.lv(c.L(['生日', '生日'], ['birthday', 'Birthday']), fakeBirthday(r), x, y, lf, 'pii_value', { below, vf })),
    () => (y = c.lv(c.L(['配偶', '家人', '緊急聯絡人'], ['spouse', 'sister', 'emergency contact']), person(c, p.zh).name, x, y, lf, 'pii_value', { below, vf })),
    () => (y = c.lv(c.L(['使用者名稱', '帳號'], ['username', 'handle']), `@${p.handle}`, x, y, lf, 'account', { below, vf })),
    () => {
      c.add(c.L(['備註', '附註'], ['notes', 'Notes']), x, y, lf, 'label');
      y += lh(lf) + 2;
      const nm = r.pick([
        () => M(c.L('大樓門禁密碼 ', 'Gate code '), [`${r.digits(4)}#`, 'password']),
        () => M(c.L(['大學同學', '房東', '小孩的導師'], ['Met at the conference', 'Landlord', 'Kid\'s teacher'])),
        () => M(c.L('車牌 ', 'Plate '), [plate(r), 'pii_value']),
        () => (c.uz() ? M('對', [r.pick(['花生過敏', '盤尼西林過敏', '海鮮過敏']), 'pii_value']) : M('Allergic to ', [r.pick(['peanuts', 'penicillin', 'shellfish']), 'pii_value'])),
      ])();
      y += emitMsg(c, nm, x, y, vf, pw - 48).h + 6;
    },
  ];
  const order = rows.map((fn, i) => ({ fn, k: i === 0 ? -1 : r.next() })).sort((a, b) => a.k - b.k).slice(0, r.int(3, rows.length));
  for (const { fn } of order) {
    if (y > c.lim(40)) break;
    fn();
    y += c.px(r.int(8, 16));
  }
  if (y < c.H - 60) {
    for (const t of c.uz() ? ['分享聯絡人', '加入我的最愛'] : ['Share Contact', 'Add to Favorites']) {
      if (y > c.H - 40) break;
      c.add(t, x, y, c.fs(15), 'text');
      y += lh(c.fs(15)) + 14;
    }
  }
}

/** App 內的活動／提及動態（非系統通知卡片）。 */
function lActivity(c: C): void {
  const { r, W } = c;
  const phone = c.dev === 'phone';
  let y = phone ? phoneStatus(c) : menuBar(c, r.pick([...WORK_APPS, ...SOCIAL_APPS]));
  const w = phone ? W - c.px(32) : clamp(Math.round(W * 0.4), 420, 900);
  const x = phone ? c.px(16) : r.pick([c.px(240), (W - w) / 2]);
  c.add(c.L(['通知', '動態', '活動'], ['Activity', 'Notifications', 'Inbox']), x, y + 6, c.fs(22, 3), 'text');
  if (r.chance(0.6)) c.addR(c.L(['全部標示為已讀', '全部已讀'], ['Mark all as read', 'Mark all read']), x + w, y + 10, c.fs(12), 'text');
  y += lh(c.fs(22)) + 20;
  const f = c.fs(14);
  const fsm = c.fs(12);
  while (y < c.lim(40)) {
    if (r.chance(0.12)) {
      c.add(c.L(['今天', '本週', '較早'], ['Today', 'This week', 'Earlier']), x, y, fsm, 'text');
      y += lh(fsm) + 8;
    }
    const p = person(c);
    const q = person(c);
    const zh = c.uz();
    const doc = r.pick(zh ? ['「Q4 預算」', '「上線檢查表」', '「設計規範」'] : ['"Q4 budget"', '"Launch checklist"', '"Design spec"']);
    const m = r.pick([
      () => (zh ? M([p.name, 'pii_value'], ` 在${doc}中提到了你`) : M([p.name, 'pii_value'], ` mentioned you in ${doc}`)),
      () => (zh ? M([p.name, 'pii_value'], ' 將任務指派給你：更新價格頁') : M([p.name, 'pii_value'], ' assigned you a task: Update pricing page')),
      () => (zh ? M([p.name, 'pii_value'], ' 和其他 ', String(r.int(2, 9)), ' 人回應了你的留言') : M([p.first, 'pii_value'], ` and ${r.int(2, 9)} others reacted to your comment`)),
      () => (zh ? M([p.name, 'pii_value'], ' 邀請 ', [q.name, 'pii_value'], ' 加入此專案') : M([p.name, 'pii_value'], ' added ', [q.email, 'email'], ' to the project')),
      () => M(zh ? `你的密碼已於 ${dateShort(c)} 變更` : `Your password was changed on ${dateShort(c)}`),
      () => M(zh ? `新裝置登入：${r.pick(['Windows', 'Android', 'Mac'])} · ${r.pick(['台北', '高雄', '台中'])}` : `New sign-in: ${r.pick(['Windows', 'Android', 'Mac'])} · ${r.pick(['Taipei', 'Seattle', 'Austin'])}`),
      () => M(zh ? `${r.int(2, 40)} 人對你的貼文按讚` : `${r.int(2, 40)} people liked your post`),
      () => (zh ? M([p.name, 'pii_value'], ' 開始追蹤你') : M([`@${p.handle}`, 'account'], ' started following you')),
      () => (zh ? M([p.name, 'pii_value'], ' 回覆：', chatMsg(c, 0.2)) : M([p.name, 'pii_value'], ' replied: ', chatMsg(c, 0.2))),
    ])();
    const ax = r.chance(0.6) ? x + c.px(44) : x;
    if (ax > x && r.chance(0.3)) c.add(p.initials, x + 4, y + 4, fsm, 'pii_value', { optional: true });
    const res = emitMsg(c, m, ax, y, f, w - (ax - x) - 10, { maxLines: 3 });
    y += res.h + 3;
    c.add(relStr(c), ax, y, fsm, 'text');
    y += lh(fsm) + c.px(r.int(14, 22));
  }
}

/** 視訊會議：參與者名牌、聊天、字幕。 */
function lVideoCall(c: C): void {
  const { r, W, H } = c;
  const f = c.fs(14);
  const fsm = c.fs(12);
  let y = r.int(6, 14);
  c.addM(r.chance(0.5) ? eventTitle(c) : M(c.L(['週會', '客戶簡報'], ['Weekly sync', 'Client review'])), c.px(16), y, f, W * 0.5);
  c.addR(`${pad2(r.int(0, 1))}:${pad2(r.int(0, 59))}:${pad2(r.int(0, 59))}`, W - c.px(16), y, fsm, 'text');
  if (r.chance(0.4)) c.addR(c.L('● 錄影中', '● Recording'), W - c.px(110), y, fsm, 'text');
  y += lh(f) + 10;
  const panel = r.chance(0.65) ? (r.chance(0.5) ? 'chat' : 'people') : 'none';
  const pw = panel === 'none' ? 0 : clamp(Math.round(W * 0.24), 260, 520);
  const gw = W - pw - 20;
  const people = Array.from({ length: r.int(2, 12) }, () => person(c));
  const cols = Math.ceil(Math.sqrt(people.length));
  const rowsN = Math.ceil(people.length / cols);
  const tileW = gw / cols;
  const gh = H - y - c.px(90);
  const tileH = gh / rowsN;
  people.forEach((p, i) => {
    const tx = 10 + (i % cols) * tileW;
    const ty = y + Math.floor(i / cols) * tileH;
    const label = i === 0 && r.chance(0.5) ? M(c.L('你', 'You')) : r.chance(0.15) ? M([p.name, 'pii_value'], c.L(' (主持人)', ' (Host)')) : M([r.chance(0.8) ? p.name : p.first, 'pii_value']);
    c.addM(label, tx + 10, ty + tileH - lh(fsm) - 12, fsm, tileW - 20);
    if (r.chance(0.2)) c.addC(p.initials, tx + tileW / 2, ty + tileH / 2 - 14, c.fs(26), 'pii_value', { optional: true });
  });
  if (r.chance(0.4)) {
    const sp = r.pick(people);
    const cap = c.uz() ? M([sp.name, 'pii_value'], '：', chatMsg(c, 0.2)) : M([sp.name, 'pii_value'], ': ', chatMsg(c, 0.2));
    c.addM(cap, gw / 2, H - c.px(120), c.fs(18, 2), gw - 60, 'c');
  }
  const tools = c.uz() ? ['靜音', '停止視訊', '分享螢幕', '參與者', '聊天', '離開'] : ['Mute', 'Stop video', 'Share screen', 'Participants', 'Chat', 'Leave'];
  const tw = gw / tools.length;
  tools.forEach((t, i) => c.addC(t, 10 + tw * i + tw / 2, H - c.px(34), fsm, 'text'));
  if (panel !== 'none') {
    const px = W - pw;
    let py = y;
    c.add(panel === 'chat' ? c.L(['聊天室', '會議聊天'], ['In-call messages', 'Chat']) : c.L(`參與者 (${people.length})`, `Participants (${people.length})`), px + 10, py, f, 'text');
    py += lh(f) + 14;
    if (panel === 'people') {
      for (const p of people) {
        if (py > c.lim(40)) break;
        c.addW(p.name, px + 14, py, f, 'pii_value', pw - 110);
        if (r.chance(0.3)) c.addR(c.L(['主持人', '已靜音'], ['Host', 'Muted']), W - 12, py, fsm, 'text');
        py += lh(f) + 10;
      }
    } else {
      while (py < (c.nz.scroll ? H * 1.3 : H - 80)) {
        const p = r.pick(people);
        const nb = c.add(p.name, px + 10, py, fsm, 'pii_value');
        c.add(clockStr(c), nb.rect.x + nb.rect.w + 8, py, fsm, 'text');
        py += lh(fsm) + 2;
        py += emitMsg(c, chatMsg(c, 0.35), px + 10, py, f, pw - 24).h + 12;
      }
      if (!c.nz.scroll) c.add(c.L(['傳送訊息給所有人', '輸入訊息…'], ['Send a message to everyone', 'Type message…']), px + 10, H - 46, fsm, 'placeholder');
    }
  }
}

/** 活動報名表（由邀請信點進來）：個資填寫頁。 */
function lSignup(c: C): void {
  const { r, W } = c;
  c.isPiiForm = true;
  const phone = c.dev === 'phone';
  const top = phone ? phoneStatus(c) : menuBar(c, c.L('瀏覽器', 'Browser'));
  const w = phone ? W - c.px(32) : Math.min(W - 80, c.px(r.int(520, 760)));
  const x = phone ? c.px(16) : (W - w) / 2;
  let y = top + c.px(24);
  c.addW(c.L(['年終交流會 報名表', '工作坊報名', '說明會報名'], ['Holiday meetup registration', 'Workshop sign-up', 'Info session RSVP']), x, y, c.fs(22, 3), 'text', w);
  y += lh(c.fs(22)) + 8;
  y += emitMsg(c, M(c.L(['請填寫以下資料，我們將寄送確認信給您。', '名額有限，請於 12/20 前完成報名。'], ['Fill in the form below and we will email you a confirmation.', 'Spots are limited, please register by Dec 20.'])), x, y, c.fs(13), w).h + 18;
  const p = person(c);
  const lf = c.fs(13);
  const vf = c.fs(15);
  const fields: Array<{ lb: string; v: string; k: TruthKind; ph: string }> = [
    { lb: c.L(['姓名', '中文姓名', '參加者姓名'], ['Full name', 'Name', 'Attendee name']), v: p.name, k: 'pii_value', ph: c.L('請輸入姓名', 'Your name') },
    { lb: c.L(['手機', '聯絡電話', '行動電話'], ['Mobile', 'Phone', 'Phone number']), v: p.phone, k: 'phone', ph: c.L('例：0912-345-678', 'e.g. (206) 555-0100') },
    { lb: c.L(['Email', '電子郵件'], ['Email', 'Work email']), v: p.email, k: 'email', ph: c.L('name@example.com', 'name@example.com') },
    { lb: c.L(['公司名稱', '服務單位'], ['Company', 'Organization']), v: biz(c), k: 'input_value', ph: c.L('請輸入公司名稱', 'Company') },
    { lb: c.L(['職稱', '部門'], ['Job title', 'Department']), v: c.L(['產品經理', '工程師', '業務'], ['Product Manager', 'Engineer', 'Sales']), k: 'input_value', ph: c.L('請輸入職稱', 'Title') },
    { lb: c.L(['參加人數', '同行人數'], ['Guests', 'Party size']), v: String(r.int(1, 4)), k: 'input_value', ph: '1' },
    { lb: c.L(['飲食需求', '素食／葷食'], ['Dietary needs', 'Meal preference']), v: c.L(['葷食', '素食', '不吃牛'], ['None', 'Vegetarian', 'No pork']), k: 'input_value', ph: c.L('例：素食', 'e.g. vegetarian') },
    { lb: c.L(['生日', '出生日期'], ['Date of birth', 'Birthday']), v: fakeBirthday(r), k: 'pii_value', ph: 'YYYY/MM/DD' },
    { lb: c.L(['備註', '其他需求'], ['Notes', 'Anything else?']), v: c.L(['需要停車位', '會晚到 30 分鐘'], ['Need parking', 'Arriving 30 min late']), k: 'input_value', ph: c.L('選填', 'Optional') },
  ];
  const n = r.int(4, fields.length);
  const fill = r.next();
  for (const fd of fields.slice(0, n)) {
    if (y > c.lim(80)) break;
    const empty = r.chance(fill < 0.3 ? 0.6 : 0.15);
    if (empty) {
      c.add(fd.lb, x, y, lf, 'label');
      y += lh(lf) + 6;
      c.add(fd.ph, x + 10, y, vf, 'placeholder');
      y += lh(vf) + c.px(16);
    } else {
      y = c.lv(fd.lb, fd.v, x, y, lf, fd.k, { below: true, vf, inlineP: 0.05 });
      y += c.px(12);
    }
  }
  if (y < c.H - 80) {
    y += emitMsg(c, M(c.L('我同意主辦單位依個資法蒐集與使用上述資料', 'I agree to the privacy notice')), x + 26, y, c.fs(12), w - 30).h + 16;
    c.add(c.L(['送出報名', '確認送出', '報名'], ['Submit', 'Register', 'Sign up']), x, y, c.fs(15), 'text');
  }
}

/** 撰寫 email（收件者自動完成下拉、簽名檔）。 */
function lCompose(c: C): void {
  const { r, W, H } = c;
  const top = menuBar(c, r.pick(MAIL_APPS));
  const w = Math.min(W - 60, c.px(r.int(620, 980)));
  const x = r.pick([c.px(30), (W - w) / 2, W - w - 30]);
  let y = top + c.px(20);
  const f = c.fs(14);
  const fsm = c.fs(12);
  c.add(c.L(['新郵件', '撰寫', '新訊息'], ['New Message', 'Compose', 'Draft']), x, y, f + 2, 'text');
  y += lh(f + 2) + 14;
  const to = Array.from({ length: r.int(1, 3) }, () => person(c));
  const tl = c.add(c.L(['收件者', '收件人'], ['To', 'Recipients']), x, y, fsm, 'label');
  let cx = tl.rect.x + tl.rect.w + 12;
  for (const p of to) {
    const chip = r.chance(0.5) ? p.name : p.email;
    const bx = c.add(chip, cx, y, fsm, chip === p.name ? 'pii_value' : 'email');
    cx = bx.rect.x + bx.rect.w + 14;
  }
  const typing = r.chance(0.5);
  if (typing) {
    const q = person(c);
    const partial = q.zh ? q.name.slice(0, 1) : q.first.slice(0, r.int(2, 4)).toLowerCase();
    c.add(partial, cx, y, fsm, 'pii_value', { optional: true });
    y += lh(fsm) + 8;
    for (let i = 0; i < r.int(2, 5); i++) {
      const s = person(c, q.zh);
      const nb = c.add(s.name, cx, y, fsm, 'pii_value');
      if (r.chance(0.8)) c.add(s.email, nb.rect.x + nb.rect.w + 12, y, fsm, 'email');
      y += lh(fsm) + 8;
    }
  } else {
    y += lh(fsm) + 8;
  }
  if (r.chance(0.3)) y = c.lv(c.L('副本', 'Cc'), person(c).email, x, y, fsm, 'email') + 4;
  const subj = emailSubject(c);
  const sk = kindFor(subj, 0, subj.text.length);
  y = c.lv(c.L(['主旨', '標題'], ['Subject', 'Subject:']), subj.text, x, y, fsm, sk.kind, { extra: sk.extra }) + 14;
  const g = greeting(c, to[0]);
  c.addM(g, x, y, f, w);
  y += lh(f) + 10;
  for (let i = 0; i < r.int(1, 3) && y < H - 160; i++) y += emitMsg(c, bodyPara(c, 0.35), x, y, f, w).h + 12;
  if (y < H - 140) y = signature(c, x, y, person(c), w);
  if (y < H - 40) {
    c.add(c.L('傳送', 'Send'), x, Math.min(H - 36, y + 20), f, 'text');
    if (r.chance(0.5)) c.add(c.L('已儲存草稿', 'Draft saved'), x + 120, Math.min(H - 36, y + 20), fsm, 'text');
  }
}

/** 聯絡人列表（A–Z）。 */
function lContactsList(c: C): void {
  const { r, W } = c;
  const phone = c.dev === 'phone';
  let y = phone ? phoneStatus(c) : menuBar(c, c.L('聯絡人', 'Contacts'));
  const lw = phone ? W : clamp(Math.round(W * 0.32), 320, 640);
  const x = c.px(18);
  c.add(c.L(['聯絡人', '通訊錄'], ['Contacts', 'People']), x, y + 4, c.fs(24, 3), 'text');
  y += lh(c.fs(24)) + 12;
  if (r.chance(0.6)) {
    c.add(c.L('搜尋', 'Search'), x + 20, y, c.fs(14), 'placeholder');
    y += lh(c.fs(14)) + 14;
  }
  const f = c.fs(16);
  const fsm = c.fs(12);
  if (r.chance(0.5)) {
    const me = person(c);
    c.add(me.name, x + c.px(50), y, c.fs(18), 'pii_value');
    y += lh(c.fs(18)) + 2;
    if (r.chance(0.5)) c.add(c.L('我的名片', 'My Card'), x + c.px(50), y, fsm, 'text');
    else c.add(me.phone, x + c.px(50), y, fsm, 'phone');
    y += lh(fsm) + 18;
  }
  const zh = c.uz();
  const keys = zh ? ['ㄅ', 'ㄇ', 'ㄉ', 'ㄌ', 'ㄍ', 'ㄏ', 'ㄐ', 'ㄓ', 'ㄗ', 'ㄧ'] : ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K', 'L', 'M'];
  let ki = r.int(0, 3);
  const sub = r.chance(0.4);
  while (y < c.lim(30)) {
    c.add(keys[ki % keys.length] ?? 'A', x, y, fsm, 'text');
    ki++;
    y += lh(fsm) + 6;
    for (let i = 0; i < r.int(1, 5) && y < c.lim(30); i++) {
      const p = person(c);
      c.addW(p.name, x + 10, y, f, 'pii_value', lw - 60);
      y += lh(f) + 2;
      if (sub) {
        const k = r.int(0, 2);
        c.add(k === 0 ? p.phone : k === 1 ? p.email : biz(c), x + 10, y, fsm, k === 0 ? 'phone' : k === 1 ? 'email' : 'text');
        y += lh(fsm);
      }
      y += c.px(r.int(10, 16));
    }
  }
  if (phone && r.chance(0.5)) {
    let iy = 120;
    for (const k of keys) {
      c.add(k, W - 16, iy, 11, 'text');
      iy += 18;
    }
  }
}

// =====================================================================
// 版型登錄
// =====================================================================

type LayoutFn = (c: C) => void;
const LAYOUTS: ReadonlyArray<readonly [string, LayoutFn, readonly Dev[]]> = [
  ['z1_lockscreen', lLock, ['phone', 'phone', 'tablet']],
  ['z1_notif_center_desktop', lNotifCenter, ['desktop']],
  ['z1_toast_over_work', lToast, ['desktop']],
  ['z1_android_shade', lShade, ['phone', 'phone', 'tablet']],
  ['z1_chat_list', lChatList, ['phone', 'desktop', 'tablet']],
  ['z1_chat_thread', lChatThread, ['phone', 'desktop', 'tablet']],
  ['z1_chat_shared_cards', lChatCard, ['phone', 'desktop']],
  ['z1_email_inbox', lInbox, ['desktop', 'tablet', 'phone']],
  ['z1_email_open', lEmailOpen, ['desktop', 'tablet', 'phone']],
  ['z1_email_thread_quoted', lEmailThread, ['desktop', 'tablet']],
  ['z1_group_members', lMembers, ['phone', 'desktop']],
  ['z1_calendar_invite', lInvite, ['desktop', 'phone', 'tablet']],
  ['z1_calendar_week', lCalWeek, ['desktop', 'tablet']],
  ['z1_comment_thread', lComments, ['desktop', 'tablet']],
  ['z1_call_log', lCallLog, ['phone', 'phone', 'desktop']],
  ['z1_voicemail', lVoicemail, ['phone', 'tablet']],
  ['z1_sms_service_thread', lSmsThread, ['phone']],
  ['z1_sms_inbox', lSmsInbox, ['phone', 'tablet', 'desktop']],
  ['z1_delivery_updates', lDelivery, ['phone', 'desktop']],
  ['z1_booking_confirmation', lBooking, ['desktop', 'phone', 'tablet']],
  ['z1_contact_detail', lContact, ['phone', 'desktop', 'tablet']],
  ['z1_activity_feed', lActivity, ['phone', 'desktop']],
  ['z1_video_call', lVideoCall, ['desktop', 'tablet']],
  ['z1_event_signup_form', lSignup, ['desktop', 'phone', 'tablet']],
  ['z1_email_compose', lCompose, ['desktop', 'tablet']],
  ['z1_contacts_list', lContactsList, ['phone', 'desktop']],
];

export const Z1_LAYOUTS: readonly string[] = LAYOUTS.map((l) => l[0]);

// =====================================================================
// 收尾：捲動裁切、邊界、字元混淆、ocrNoise
// =====================================================================

const CONF: Record<string, string> = { l: 'I1', I: 'l1', '1': 'lI', O: '0', '0': 'O', o: '0', S: '5', '5': 'S', s: '5', B: '8', '8': 'B' };

function confuse(r: Rng, t: string): string {
  const idx: number[] = [];
  for (let i = 0; i < t.length; i++) if (CONF[t.charAt(i)] !== undefined) idx.push(i);
  if (!idx.length) return t;
  const arr = t.split('');
  const n = Math.min(idx.length, r.int(1, 3));
  for (let k = 0; k < n; k++) {
    const i = r.pick(idx);
    const opts = CONF[t.charAt(i)] ?? '';
    if (opts) arr[i] = opts.charAt(r.int(0, opts.length - 1));
  }
  return arr.join('');
}

function clipRect(rc: Rect, W: number, H: number): boolean {
  const top = Math.max(0, rc.y);
  const bot = Math.min(H, rc.y + rc.h);
  const left = Math.max(0, rc.x);
  const right = Math.min(W, rc.x + rc.w);
  if (bot - top < rc.h * 0.3 || right - left < rc.w * 0.3 || bot <= top || right <= left) return false;
  rc.x = left;
  rc.y = top;
  rc.w = right - left;
  rc.h = bot - top;
  return true;
}

function markFragment(c: C, b: TextBox): void {
  const t = c.b.truth[b.id];
  if (t) t.fragment = true;
}

function finalize(c: C, id: string, layout: string): Scene {
  const { r, W, H } = c;
  // (c) 捲動：把整個畫面往上推，讓某個框被上緣切成半截；下緣自然有超出的內容。
  if (c.nz.scroll && r.chance(0.65)) {
    // 只選下方還有足夠內容的框，避免整個畫面被推空
    const bottom = c.b.boxes.reduce((m, b) => Math.max(m, b.rect.y + b.rect.h), 0);
    const cands = c.b.boxes.filter((b) => b.rect.y >= H * 0.03 && b.rect.y <= H * 0.45 && b.rect.h >= 10 && bottom - b.rect.y >= H * 0.4);
    if (cands.length) {
      const t = r.pick(cands);
      const shift = -(t.rect.y + Math.round(t.rect.h * (0.3 + r.next() * 0.4)));
      for (const b of c.b.boxes) b.rect.y += shift;
      for (const ic of c.b.icons) ic.y += shift;
    }
  }
  const kept: TextBox[] = [];
  for (const b of c.b.boxes) {
    const rc = b.rect;
    rc.x = Math.max(0, rc.x);
    const lead = b.text.length - b.text.trimStart().length;
    if (lead > 0 || /\s$/.test(b.text)) {
      rc.x += textWidth(b.text.slice(0, lead), b.fontPx);
      b.text = b.text.trim();
      rc.w = textWidth(b.text, b.fontPx);
    }
    const top = Math.max(0, rc.y);
    const bot = Math.min(H, rc.y + rc.h);
    const vis = bot - top;
    if (vis <= 0) continue;
    if (vis < rc.h) {
      if (!c.nz.scroll || vis / rc.h < 0.3) continue;
      const n = b.text.length;
      if (n > 2) {
        const k = Math.max(1, Math.round(n * (0.3 + r.next() * 0.5)));
        const head = r.chance(0.5);
        let s = head ? 0 : n - k;
        let e = head ? k : n;
        while (s < e && /\s/.test(b.text.charAt(s))) s++;
        while (e > s && /\s/.test(b.text.charAt(e - 1))) e--;
        if (e > s) {
          rc.x += textWidth(b.text.slice(0, s), b.fontPx);
          if (s > 0 || e < n) markFragment(c, b);
          b.text = b.text.slice(s, e);
          rc.w = textWidth(b.text, b.fontPx);
        }
      }
      rc.y = top;
      rc.h = vis;
      b.confidence = Math.max(0.3, Math.round((b.confidence - 0.3) * 1000) / 1000);
    }
    // 右緣超出：截掉看不到的字
    if (rc.x + rc.w > W) {
      let t = b.text;
      while (t.length && rc.x + textWidth(t, b.fontPx) > W) t = t.slice(0, -1);
      t = t.trimEnd();
      if (!t.length) continue;
      if (t !== b.text) markFragment(c, b);
      b.text = t;
      rc.w = textWidth(t, b.fontPx);
    }
    if (!b.text.trim().length || rc.w <= 0 || rc.x >= W) continue;
    rc.w = Math.min(rc.w, W - rc.x);
    kept.push(b);
  }
  const icons = c.b.icons.filter((ic) => clipRect(ic, W, H));
  // (b) 字元混淆：標籤與值都可能被改
  if (c.nz.confuse) {
    const p = 0.15 + r.next() * 0.2;
    for (const b of kept) {
      if (!r.chance(p)) continue;
      const t = confuse(r, b.text);
      if (t !== b.text) {
        b.text = t;
        b.confidence = Math.max(0.4, Math.round((b.confidence - 0.12) * 1000) / 1000);
      }
    }
  }
  // (d) fake.ts 的 ocrNoise（全形數字、混淆、多餘空白）
  if (c.nz.ocr) ocrNoise(r, kept, 0.06 + r.next() * 0.06);
  const truth: Record<string, Truth> = {};
  for (const b of kept) {
    const t = c.b.truth[b.id];
    if (t) truth[b.id] = t;
  }
  return {
    id,
    layout,
    split: 'dev',
    width: W,
    height: H,
    ctx: { frameWidth: W, frameHeight: H, locale: c.ui === 'zh' ? 'zh-TW' : 'en-US' },
    boxes: kept,
    truth,
    icons,
    isPiiForm: c.isPiiForm,
  };
}

// =====================================================================
// 入口
// =====================================================================

export function generateTrainZ1(seed: number, count: number): Scene[] {
  const r = new Rng((seed * 2654435761) ^ 0x5a17c0de);
  const out: Scene[] = [];
  for (let i = 0; i < count; i++) {
    const [name, fn, devs] = r.pick(LAYOUTS);
    const dev = r.pick(devs);
    const [W, H] = r.pick(FRAMES[dev]);
    const lang: Lang = r.pick(['zh', 'zh', 'en', 'en', 'mix'] as const);
    const noisy = r.chance(0.5);
    const nz: Noise = { glue: 0, scroll: false, confuse: false, ocr: false };
    if (noisy) {
      nz.glue = r.chance(0.6) ? 0.25 + r.next() * 0.35 : 0;
      nz.scroll = r.chance(0.5);
      nz.confuse = r.chance(0.5);
      nz.ocr = r.chance(0.35);
      if (!nz.glue && !nz.scroll && !nz.confuse && !nz.ocr) nz.confuse = true;
    }
    const id = `z1-${seed}-${i}-${name}`;
    const c = new C(r, id, W, H, dev, lang, nz);
    fn(c);
    out.push(finalize(c, id, name));
  }
  return out;
}
