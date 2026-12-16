/**
 * train-z11：健身房、健身俱樂部、瑜珈／舞蹈教室、攀岩館的員工端系統畫面（櫃台、教練、店長）。
 * 盲測撰寫者 z11，依標註指引 v3.4 標註。只用假資料（fake.ts 與本檔的隨機組合）。
 * 決定性：每個場景的亂數只由 (seed, 場景序號) 推導，不用 Math.random／Date.now。
 */
import type { Rect, Scene, TextBox, Truth, TruthKind } from '../schema.js';
import {
  Rng,
  SceneBuilder,
  SENSITIVE_KINDS,
  textWidth,
  fakeName,
  fakeTwId,
  fakeMobile,
  fakeLandline,
  fakeAddress,
  fakeBirthday,
  fakeEmail,
  withCommas,
  maskMiddle,
  ocrNoise,
} from '../fake.js';

// ======================================================================
// 基本型別
// ======================================================================
type Lang = 'zh' | 'en' | 'mix';
type Dev = 'phone' | 'tablet' | 'desktop';
type Extra = Partial<Truth>;

/** 句子的片段：一段文字和它的類別（'text' 表示一般文字）。 */
type Seg = { t: string; k: TruthKind };

/** 表格儲存格。字串＝一般文字。null＝空白。 */
type Cell = string | { t: string; k: TruthKind; e?: Extra } | null;

interface Col {
  h: string;
  w: number;
}

interface Club {
  name: string;
  short: string;
  type: 'gym' | 'yoga' | 'climb' | 'dance' | 'club';
  mem: (r: Rng) => string;
}

interface Ctx {
  r: Rng;
  cv: Canvas;
  lang: Lang;
  dev: Dev;
  W: number;
  H: number;
  club: Club;
  branch: string;
  pii: boolean;
  T: (zh: string, en: string) => string;
}

const VALUE_KINDS = new Set<TruthKind>([...SENSITIVE_KINDS, 'other_amount']);
const FORMAT_ORDER: TruthKind[] = ['password', 'id_number', 'card', 'account', 'phone', 'email'];
const SOFT_ORDER: TruthKind[] = ['pii_value', 'input_value', 'balance_labeled', 'balance_unlabeled', 'notification_text'];

// ======================================================================
// 版面工具
// ======================================================================
function fitText(text: string, f: number, avail: number, cut: 'ell' | 'hard'): string {
  const ell = cut === 'ell' ? '…' : '';
  const budget = avail - (ell ? textWidth(ell, f) : 0);
  let out = '';
  for (const ch of text) {
    if (textWidth(out + ch, f) > budget) break;
    out += ch;
  }
  out = out.replace(/\s+$/, '');
  return out ? out + ell : '';
}

/** v3.3 第 8 條：片段裡看不到值的任何字元（只剩卡別、遮蔽記號、省略號）。 */
function noVisibleValue(t: string): boolean {
  const rest = t.replace(/Visa|VISA|Mastercard|MasterCard|JCB|AMEX|末四碼|尾號|ending/g, '').replace(/[…•*●·\s\-]/g, '');
  return rest.length === 0;
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** 除錯用：因與既有框重疊而沒放進畫面的框（不影響輸出）。 */
export const Z11_DEBUG_DROPS: string[] = [];

class Canvas {
  readonly b: SceneBuilder;
  private taken: Rect[] = [];
  constructor(r: Rng, prefix: string, readonly W: number, readonly H: number) {
    this.b = new SceneBuilder(r, prefix);
  }

  private free(rect: Rect): boolean {
    if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > this.W || rect.y + rect.h > this.H) return false;
    for (const t of this.taken) if (overlaps(t, rect)) return false;
    return true;
  }

  /**
   * 放一個文字框。超出可用寬度時截斷（'ell' 加省略號；'hard' 在畫面邊緣切掉），
   * 值類別被截斷時標 fragment；看不到任何值字元時另標 optional（v3.3 第 8 條）。
   * 超出畫面或與既有框重疊時不放（回傳 null）。
   */
  put(text: string, x: number, y: number, f: number, kind: TruthKind, extra: Extra = {}, maxW = 1e9, cut: 'ell' | 'hard' = 'ell'): TextBox | null {
    const rx = Math.round(x);
    const ry = Math.round(y);
    if (rx < 0 || ry < 0) return null;
    const h = Math.round(f * 1.2);
    if (ry + h > this.H) return null;
    const avail = Math.min(maxW, this.W - rx);
    let t = text;
    let truncated = false;
    if (textWidth(t, f) > avail) {
      t = fitText(t, f, avail, cut);
      truncated = true;
    }
    if (!t || t.replace(/[…\s]/g, '') === '') return null;
    const ex: Extra = { ...extra };
    if (truncated && VALUE_KINDS.has(kind)) {
      ex.fragment = true;
      if (SENSITIVE_KINDS.has(kind) && noVisibleValue(t)) ex.optional = true;
    }
    if (ex.inline && !SENSITIVE_KINDS.has(kind)) delete ex.inline;
    const rect: Rect = { x: rx, y: ry, w: textWidth(t, f), h };
    if (!this.free(rect)) {
      if (Z11_DEBUG_DROPS.length < 5000 && rect.x + rect.w <= this.W && rect.y + rect.h <= this.H) Z11_DEBUG_DROPS.push(`${this.b.boxes[0]?.id.replace(/-b\d+$/, '') ?? '?'}: ${kind} "${t}"`);
      return null;
    }
    const box = this.b.add(t, rx, ry, f, kind, ex);
    this.taken.push(box.rect);
    return box;
  }

  /** 保留一塊區域（例如視窗、抽屜），之後的框不得放進去。 */
  reserve(x: number, y: number, w: number, h: number): void {
    this.taken.push({ x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
  }

  icon(x: number, y: number, w: number, h: number): void {
    const rect: Rect = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
    if (!this.free(rect)) return;
    this.taken.push(rect);
    this.b.icons.push(rect);
  }
}

/** 把字串切成換行用的小段：拉丁字詞整段、CJK 逐字、空白獨立。 */
function tokenize(t: string): string[] {
  return t.match(/[A-Za-z0-9@._\-:\/#+()$,%=&'’]+|\s+|./gu) ?? [];
}

type Tok = { s: string; si: number };

/**
 * 句子（可換行）。每一行的類別依 v3.3 第 7 條：取該行最敏感的值；有格式型的值用格式型；
 * 沒有格式型時，base 為 notification_text 就標 notification_text（v3.4 第 4 條），否則取軟性敏感類別。
 * 同一行還有其他文字時標 inline；值被拆到兩行時標 fragment。回傳下一行的 y。
 */
function sentence(cv: Canvas, segs: Seg[], x: number, y: number, f: number, maxW: number, opts: { lineH?: number; maxLines?: number; base?: 'text' | 'notification_text' } = {}): number {
  const lineH = opts.lineH ?? Math.round(f * 1.5);
  const toks: Tok[] = [];
  segs.forEach((sg, si) => {
    for (const piece of tokenize(sg.t)) {
      if (textWidth(piece, f) <= maxW) toks.push({ s: piece, si });
      else for (const ch of piece) toks.push({ s: ch, si });
    }
  });
  const lines: Tok[][] = [];
  let cur: Tok[] = [];
  let curW = 0;
  for (const tk of toks) {
    const w = textWidth(tk.s, f);
    if (cur.length && curW + w > maxW) {
      lines.push(cur);
      cur = [];
      curW = 0;
      if (/^\s+$/.test(tk.s)) continue;
    }
    cur.push(tk);
    curW += w;
  }
  if (cur.length) lines.push(cur);
  const maxLines = opts.maxLines ?? 99;
  let shown = lines.slice(0, maxLines);
  const overflow = lines.length > maxLines;
  // 每段的非空白字元總數
  const segTotal = segs.map((sg) => sg.t.replace(/\s/g, '').length);
  let yy = y;
  shown.forEach((ln, li) => {
    let toksL = ln;
    let suffix = '';
    if (overflow && li === shown.length - 1) {
      suffix = '…';
      while (toksL.length && textWidth(toksL.map((t) => t.s).join('') + suffix, f) > maxW) toksL = toksL.slice(0, -1);
    }
    const text = (toksL.map((t) => t.s).join('').replace(/\s+$/, '') + suffix).replace(/^\s+/, '');
    if (!text) return;
    const count = new Map<number, number>();
    for (const t of toksL) count.set(t.si, (count.get(t.si) ?? 0) + t.s.replace(/\s/g, '').length);
    let kind: TruthKind | null = null;
    let partial = false;
    const present = [...count.entries()].filter(([, n]) => n > 0);
    const kindsHere = present.map(([si]) => (segs[si] as Seg).k);
    for (const k of FORMAT_ORDER) if (!kind && kindsHere.includes(k)) kind = k;
    if (!kind) {
      if (opts.base === 'notification_text') kind = 'notification_text';
      else for (const k of SOFT_ORDER) if (!kind && kindsHere.includes(k)) kind = k;
    }
    if (!kind) kind = kindsHere.length > 0 && kindsHere.every((k) => k === 'other_amount') ? 'other_amount' : 'text';
    for (const [si, n] of present) {
      const sk = (segs[si] as Seg).k;
      if (SENSITIVE_KINDS.has(sk) && n < (segTotal[si] ?? 0)) partial = true;
    }
    const hasOther = present.some(([si]) => (segs[si] as Seg).k !== kind);
    const ex: Extra = {};
    if (SENSITIVE_KINDS.has(kind) && hasOther && kind !== 'notification_text') ex.inline = true;
    if (partial || (overflow && li === shown.length - 1 && SENSITIVE_KINDS.has(kind))) ex.fragment = true;
    if (ex.fragment && SENSITIVE_KINDS.has(kind) && noVisibleValue(text)) ex.optional = true;
    cv.put(text, x, yy, f, kind, ex, maxW + 2);
    yy += lineH;
  });
  shown = [];
  return yy;
}

function para(cv: Canvas, t: string, k: TruthKind, x: number, y: number, f: number, maxW: number, opts: { lineH?: number; maxLines?: number } = {}): number {
  return sentence(cv, [{ t, k }], x, y, f, maxW, opts);
}

function cellOf(c: Cell): { t: string; k: TruthKind; e: Extra } | null {
  if (c === null) return null;
  if (typeof c === 'string') return { t: c, k: 'text', e: {} };
  return { t: c.t, k: c.k, e: c.e ?? {} };
}

/** 表格。cols 超出畫面右緣時，最後一欄在邊緣硬切（捲動到邊緣的半框）。回傳下一列 y。 */
function table(cv: Canvas, x: number, y: number, cols: Col[], rows: Cell[][], o: { f: number; rowH: number; header: boolean; headerF?: number; maxY?: number }): number {
  let yy = y;
  const maxY = o.maxY ?? cv.H;
  if (o.header) {
    let cx = x;
    for (const col of cols) {
      if (cx >= cv.W - 4) break;
      const hard = cx + col.w > cv.W;
      cv.put(col.h, cx, yy, o.headerF ?? o.f, 'label', {}, Math.min(col.w - 8, cv.W - cx), hard ? 'hard' : 'ell');
      cx += col.w;
    }
    yy += o.rowH;
  }
  for (const row of rows) {
    if (yy + Math.round(o.f * 1.2) > maxY) break;
    let cx = x;
    row.forEach((cell, ci) => {
      const col = cols[ci];
      if (!col) return;
      const cc = cellOf(cell);
      if (cc && cx < cv.W - 4) {
        const hard = cx + col.w > cv.W;
        cv.put(cc.t, cx, yy, o.f, cc.k, cc.e, Math.min(col.w - 8, cv.W - cx), hard ? 'hard' : 'ell');
      }
      cx += col.w;
    });
    yy += o.rowH;
  }
  return yy;
}

type KV = [string, string, TruthKind, Extra?];

/** 標籤＋值清單。style：side＝值在右、below＝值在下、inline＝同一框（敏感值標 inline）。 */
function kvList(c: Ctx, x: number, y: number, w: number, pairs: KV[], o: { f: number; style: 'side' | 'below' | 'inline'; labelW?: number; rowH?: number; wrap?: boolean }): number {
  const { cv } = c;
  const rowH = o.rowH ?? Math.round(o.f * (o.style === 'below' ? 2.9 : 1.8));
  let yy = y;
  const colon = c.lang === 'en' ? ': ' : '：';
  for (const [lb, val, k, e] of pairs) {
    if (yy + o.f * 1.2 > cv.H) break;
    if (o.style === 'inline') {
      cv.put(`${lb}${colon}${val}`, x, yy, o.f, k, SENSITIVE_KINDS.has(k) ? { ...(e ?? {}), inline: true } : { ...(e ?? {}) }, w);
      yy += rowH;
    } else if (o.style === 'below') {
      cv.put(lb, x, yy, Math.max(10, o.f - 2), 'label', {}, w);
      if (o.wrap && textWidth(val, o.f) > w) {
        yy = para(cv, val, k, x, yy + o.f * 1.25, o.f, w, { lineH: Math.round(o.f * 1.35), maxLines: 3 }) + Math.round(o.f * 0.6);
      } else {
        cv.put(val, x, yy + o.f * 1.25, o.f, k, e ?? {}, w);
        yy += rowH;
      }
    } else {
      const lw = o.labelW ?? 110;
      cv.put(lb, x, yy, o.f, 'label', {}, lw - 6);
      if (o.wrap && textWidth(val, o.f) > w - lw) {
        yy = para(cv, val, k, x + lw, yy, o.f, w - lw, { lineH: Math.round(o.f * 1.35), maxLines: 3 }) + Math.round(o.f * 0.45);
      } else {
        cv.put(val, x + lw, yy, o.f, k, e ?? {}, w - lw);
        yy += rowH;
      }
    }
  }
  return yy;
}

// ======================================================================
// 假資料（本領域）
// ======================================================================
const CLUBS: Club[] = [
  { name: '鐵峰健身 IronPeak', short: 'IronPeak', type: 'gym', mem: (r) => 'IP' + r.digits(8) },
  { name: 'Pulse Fit 脈動健身', short: 'PulseFit', type: 'gym', mem: (r) => `PF-${r.digits(6)}` },
  { name: '蓮流瑜珈 Lotus Flow', short: 'LotusFlow', type: 'yoga', mem: (r) => `LF${r.int(19, 26)}${r.digits(5)}` },
  { name: '頂點抱石 Summit Boulder', short: 'Summit', type: 'climb', mem: (r) => `SB-${r.digits(3)}-${r.digits(4)}` },
  { name: 'BeatBox 舞蹈工作室', short: 'BeatBox', type: 'dance', mem: (r) => `BB${r.digits(6)}` },
  { name: '晨曦運動俱樂部 Dawnrise Club', short: 'Dawnrise', type: 'club', mem: (r) => `DR${r.digits(2)}-${r.digits(5)}` },
  { name: 'Kinetic Lab 動能實驗室', short: 'Kinetic', type: 'gym', mem: (r) => `KL${r.digits(7)}` },
  { name: '岩究所 Crux Climbing', short: 'Crux', type: 'climb', mem: (r) => `CX${r.digits(4)}${r.pick(['A', 'B', 'C'])}${r.digits(2)}` },
];
const BRANCHES = ['信義館', '板橋館', '中壢館', '西屯館', '左營館', '竹北館', '內湖館', '新店館', 'Xinyi', 'Neihu', 'Banqiao', 'Taichung HQ'];
const EN_FIRST = ['Amy', 'Ken', 'Jason', 'Mei', 'Kevin', 'Iris', 'Tony', 'Grace', 'Vivian', 'Eric', 'Hannah', 'Leo', 'Sophie', 'Ryan', 'Chloe', 'Daniel', 'Ivy', 'Max', 'Nina', 'Oscar', 'Peggy', 'Sean'];
const EN_LAST = ['Chen', 'Lin', 'Huang', 'Wang', 'Tsai', 'Hsu', 'Chang', 'Lee', 'Wu', 'Liu', 'Kuo', 'Yeh', 'Hung', 'Lai'];
const CLASS_NAMES = ['飛輪 RPM', '核心訓練', 'HIIT 燃脂', '流瑜珈 Vinyasa', '陰瑜珈', '皮拉提斯 Mat', 'Zumba', 'K-POP 舞蹈', 'Body Pump', '拳擊有氧', 'TRX 懸吊', '抱石入門', '先鋒攀登', '伸展放鬆', '空中瑜珈', 'Hip-hop 初級', 'Spin 45', 'Power Yoga', 'Barre', 'Kettlebell'];
const STUDIOS = ['A 教室', 'B 教室', '飛輪教室', 'Studio 2', 'Studio 3', '瑜珈室 1', '攀岩區 C', '有氧教室', 'Room 305', '舞蹈教室 4F', 'Boulder Wall 2'];
const PLANS = ['月繳會籍', '年約白金', '12 個月一般', '學生方案', '離峰會籍', '雙人方案', '10 堂課卡', '20 堂 PT 套裝', 'Day Pass', '季繳', 'Annual Gold', 'Monthly Basic', '攀岩月票', '瑜珈 30 堂'];

function nameEn(r: Rng): string {
  return `${r.pick(EN_FIRST)} ${r.pick(EN_LAST)}`;
}
function person(r: Rng, lang: Lang): string {
  if (lang === 'en') return r.chance(0.6) ? nameEn(r) : fakeName(r);
  if (lang === 'mix') return r.chance(0.3) ? nameEn(r) : fakeName(r);
  return r.chance(0.08) ? nameEn(r) : fakeName(r);
}
/** 教練稱呼：真名或「英文名＋教練」，都是姓名（v3.3 第 7 條：員工的真名也是姓名）。 */
function coachName(r: Rng, lang: Lang): string {
  const v = r.int(0, 3);
  if (v === 0) return `${r.pick(EN_FIRST)} 教練`;
  if (v === 1) return `Coach ${r.pick(EN_FIRST)}`;
  return person(r, lang);
}
function email(r: Rng): string {
  return fakeEmail(r).replace('@mail.example.com', '@example.com');
}
function maskedMobile(r: Rng): string {
  const d = '09' + r.digits(8);
  return r.pick([`${d.slice(0, 4)}-***-${d.slice(7)}`, `${d.slice(0, 4)}***${d.slice(7)}`, `****-***-${d.slice(7)}`, `09**-***-${d.slice(7)}`]);
}
function phoneAny(r: Rng): string {
  return r.chance(0.3) ? maskedMobile(r) : fakeMobile(r);
}
function maskedId(r: Rng): string {
  return maskMiddle(fakeTwId(r), 3, 3);
}
function accessCard(r: Rng): string {
  return r.pick([r.digits(10), `RF-${r.digits(8)}`, `${r.digits(4)} ${r.digits(4)} ${r.digits(2)}`]);
}
function staffId(r: Rng): string {
  return r.pick([`EMP-${r.digits(4)}`, `S${r.digits(5)}`, `ST${r.int(10, 99)}-${r.digits(3)}`]);
}
function staffUser(r: Rng): string {
  return `${r.pick(['fd', 'coach', 'mgr', 'desk', 'pt'])}_${r.pick(['amy', 'ken', 'mei', 'leo', 'ivy', 'sean', 'nina'])}${r.digits(r.int(1, 3))}`;
}
function cardLast4(r: Rng): string {
  const t = r.digits(4);
  return r.pick([`Visa •••• ${t}`, `Mastercard ••${t}`, `JCB ****${t}`, `**** ${t}`, `末四碼 ${t}`]);
}
function date(r: Rng, y = 2026): string {
  return `${y}/${String(r.int(1, 12)).padStart(2, '0')}/${String(r.int(1, 28)).padStart(2, '0')}`;
}
function dateShort(r: Rng): string {
  return `${String(r.int(1, 12)).padStart(2, '0')}/${String(r.int(1, 28)).padStart(2, '0')}`;
}
function hhmm(r: Rng, h0 = 6, h1 = 22): string {
  return `${String(r.int(h0, h1)).padStart(2, '0')}:${r.pick(['00', '15', '30', '45', '10', '50'])}`;
}
function classCode(r: Rng): string {
  return `${r.pick(['CY', 'YG', 'HT', 'PL', 'ZB', 'BX', 'CL', 'DN', 'TR'])}-${r.int(100, 499)}`;
}
function locker(r: Rng): string {
  return r.pick([`${r.pick(['A', 'B', 'C', 'M', 'F'])}-${r.int(1, 240)}`, `${r.int(100, 399)}`, `L${r.int(10, 99)}`, `男 ${r.int(1, 180)}`, `女 ${r.int(1, 180)}`]);
}
function money(r: Rng, lo: number, hi: number, step = 10): number {
  return Math.round(r.int(lo, hi) / step) * step;
}
function ntd(r: Rng, n: number): string {
  return r.pick([`NT$ ${withCommas(n)}`, `$${withCommas(n)}`, `${withCommas(n)} 元`, withCommas(n)]);
}
function bizAddress(r: Rng): string {
  return fakeAddress(r);
}

// ======================================================================
// 殼層（畫面外框）
// ======================================================================
const SIDE_ZH = ['儀表板', '會員', '入場紀錄', '課程', '預約', '教練', '置物櫃', '租借', '帳務', '報表', '行銷', '設定'];
const SIDE_EN = ['Dashboard', 'Members', 'Check-ins', 'Classes', 'Bookings', 'Coaches', 'Lockers', 'Rentals', 'Billing', 'Reports', 'Marketing', 'Settings'];

/** 依裝置畫外框，回傳內容區。 */
function shell(c: Ctx, title: string): Rect {
  const { cv, r, T, W, H } = c;
  if (c.dev === 'phone') {
    cv.put(hhmm(r, 7, 21), 24, 12, 13, 'text');
    cv.put(`${r.pick(['5G', '4G', 'Wi-Fi'])} ${r.int(12, 99)}%`, W - 90, 12, 12, 'text');
    cv.put('‹', 14, 52, 20, 'text');
    cv.put(title, 44, 54, 17, 'text', {}, W - 100);
    cv.icon(W - 44, 50, 26, 26);
    const tabs = [T('首頁', 'Home'), T('會員', 'Members'), T('課表', 'Classes'), T('我的', 'Me')];
    const tw = W / tabs.length;
    tabs.forEach((t, i) => {
      cv.icon(i * tw + tw / 2 - 12, H - 66, 24, 24);
      cv.put(t, i * tw + tw / 2 - textWidth(t, 11) / 2, H - 36, 11, 'text');
    });
    return { x: 16, y: 96, w: W - 32, h: H - 96 - 80 };
  }
  const topH = 56;
  cv.icon(16, 14, 28, 28);
  cv.put(c.club.name, 52, 19, 15, 'text', {}, 260);
  cv.put(`${T('分館', 'Branch')}: ${c.branch} ▾`, 330, 21, 13, 'text');
  const staff = person(r, c.lang);
  const who = r.int(0, 2);
  if (who === 0) cv.put(staff, W - 150, 21, 13, 'pii_value', {}, 110);
  else if (who === 1) cv.put(`${T('櫃台', 'Desk')}｜${staff}`, W - 190, 21, 13, 'pii_value', { inline: true }, 150);
  else cv.put(staffUser(r), W - 150, 21, 13, 'account', {}, 110);
  cv.icon(W - 36, 16, 24, 24);
  let sideW = 0;
  if (c.dev === 'desktop') {
    sideW = r.pick([180, 200, 210]);
    const items = c.lang === 'en' ? SIDE_EN : c.lang === 'zh' ? SIDE_ZH : SIDE_EN.map((e, i) => (r.chance(0.5) ? e : (SIDE_ZH[i] as string)));
    items.forEach((it, i) => {
      if (topH + 24 + i * 38 + 20 < H) {
        cv.icon(16, topH + 22 + i * 38, 18, 18);
        cv.put(it, 44, topH + 24 + i * 38, 14, 'text', {}, sideW - 50);
      }
    });
  }
  const x = sideW + 24;
  cv.put(title, x, topH + 16, 20, 'text', {}, W - x - 24);
  return { x, y: topH + 56, w: W - x - 24, h: H - topH - 56 - 12 };
}

/** 手機或平板最上方的系統通知卡片。 */
function notifCard(c: Ctx, x: number, y: number, w: number, title: Seg[], body: Seg[]): number {
  const { cv, r } = c;
  cv.icon(x + 10, y + 10, 22, 22);
  cv.put(c.club.short + ' Staff', x + 40, y + 12, 12, 'notification_meta', { optional: true }, w - 120);
  cv.put(r.pick(['剛剛', 'now', `${r.int(1, 59)} 分鐘前`, `${r.int(2, 40)}m ago`]), x + w - 74, y + 12, 12, 'notification_meta', { optional: true }, 70);
  let yy = sentence(cv, title, x + 12, y + 36, 14, w - 24, { base: 'notification_text', lineH: 20, maxLines: 1 });
  yy = sentence(cv, body, x + 12, yy + 2, 13, w - 24, { base: 'notification_text', lineH: 19, maxLines: 2 });
  return yy + 12;
}

// ======================================================================
// 版型
// ======================================================================

/** 會員名冊（桌機／平板，寬表格；平板右側欄位被切掉）。 */
function lRoster(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('會員名冊', 'Member roster'));
  let y = a.y;
  if (r.chance(0.35)) cv.put(person(r, c.lang), a.x + 8, y, 14, 'pii_value');
  else cv.put(T('搜尋姓名／手機／會員編號', 'Search name, phone or member no.'), a.x + 8, y, 14, 'placeholder');
  const chips = [T('全部', 'All'), T('有效', 'Active'), T('凍結中', 'Frozen'), T('30 天內到期', 'Expiring'), T('欠費', 'Overdue')];
  let cx = a.x + 360;
  for (const ch of chips) {
    const b = cv.put(ch, cx, y + 1, 13, 'text');
    cx += (b ? b.rect.w : 40) + 22;
  }
  y += 40;
  const total = r.int(800, 9600);
  cv.put(T(`共 ${withCommas(total)} 位會員`, `${withCommas(total)} members`), a.x, y, 13, 'text');
  y += 28;
  const showStored = r.chance(0.5);
  const cols: Col[] = [
    { h: T('會員編號', 'Member No.'), w: 132 },
    { h: T('姓名', 'Name'), w: 110 },
    { h: T('手機', 'Mobile'), w: 150 },
    { h: 'Email', w: 230 },
    { h: T('方案', 'Plan'), w: 130 },
    { h: T('到期日', 'Expires'), w: 108 },
    { h: T('狀態', 'Status'), w: 84 },
  ];
  const showId = r.chance(0.35);
  if (showStored) cols.push({ h: T('儲值金', 'Stored value'), w: 110 });
  if (showId) cols.push({ h: T('身分證', 'ID No.'), w: 120 });
  cols.push({ h: T('入會分館', 'Home club'), w: 100 });
  const rows: Cell[][] = [];
  for (let i = 0; i < 24; i++) {
    const row: Cell[] = [
      { t: c.club.mem(r), k: 'account' },
      { t: person(r, c.lang), k: 'pii_value' },
      { t: phoneAny(r), k: 'phone' },
      r.chance(0.85) ? { t: email(r), k: 'email' } : '—',
      r.pick(PLANS),
      date(r, r.pick([2026, 2027])),
      r.pick([T('有效', 'Active'), T('有效', 'Active'), T('凍結', 'Frozen'), T('已到期', 'Expired'), T('欠費', 'Overdue')]),
    ];
    if (showStored) row.push({ t: ntd(r, money(r, 0, 12000)), k: 'balance_labeled' });
    if (showId) row.push({ t: r.chance(0.7) ? maskedId(r) : fakeTwId(r), k: 'id_number' });
    row.push(r.pick(BRANCHES));
    rows.push(row);
  }
  const header = r.chance(0.7);
  y = table(cv, a.x, y, cols, rows, { f: 13, rowH: 30, header, maxY: c.H - 50 });
  cv.put(`‹  1  2  3  …  ${r.int(20, 400)}  ›`, a.x, Math.min(y + 8, c.H - 40), 13, 'text');
}

/** 會員資料頁（檢視）。 */
function lMemberProfile(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('會員資料', 'Member profile'));
  const phone = c.dev === 'phone';
  let y = a.y;
  cv.icon(a.x, y, 56, 56);
  const nm = person(r, c.lang);
  cv.put(nm, a.x + 70, y + 2, 20, 'pii_value', {}, a.w - 80);
  // 名字下方沒有標籤的會員編號
  cv.put(c.club.mem(r), a.x + 70, y + 32, 13, 'account');
  cv.put(r.pick(['白金會員', 'Gold', '一般會員', 'Student', 'VIP']), a.x + 240, y + 32, 13, 'text');
  y += 76;
  const style = r.pick<'side' | 'below' | 'inline'>(['side', 'side', 'below', 'inline']);
  const colW = phone ? a.w : Math.floor((a.w - 40) / 2);
  cv.put(T('基本資料', 'Personal info'), a.x, y, 15, 'text');
  const basic: KV[] = [
    [T('性別', 'Gender'), r.pick([T('女', 'Female'), T('男', 'Male')]), 'pii_value'],
    [T('生日', 'Birthday'), fakeBirthday(r), 'pii_value'],
    [T('身分證字號', 'ID No.'), r.chance(0.5) ? maskedId(r) : fakeTwId(r), 'id_number'],
    [T('手機', 'Mobile'), fakeMobile(r), 'phone'],
    ['Email', email(r), 'email'],
    [T('通訊地址', 'Address'), fakeAddress(r), 'pii_value'],
  ];
  const y1 = kvList(c, a.x, y + 30, colW, basic, { f: 14, style, labelW: 100, wrap: true });
  const x2 = phone ? a.x : a.x + colW + 40;
  let y2 = phone ? y1 + 10 : y;
  cv.put(T('會籍', 'Membership'), x2, y2, 15, 'text');
  const plan: KV[] = [
    [T('方案', 'Plan'), r.pick(PLANS), 'text'],
    [T('合約期間', 'Term'), `${date(r, 2026)} – ${date(r, 2027)}`, 'text'],
    [T('合約編號', 'Contract No.'), `CT${r.int(2024, 2026)}-${r.digits(5)}`, 'account'],
    [T('門禁卡號', 'Access card'), accessCard(r), 'account'],
    [T('儲值金餘額', 'Stored value'), ntd(r, money(r, 0, 9000)), 'balance_labeled'],
    [T('剩餘堂數', 'Sessions left'), `${r.int(0, 30)} ${T('堂', 'sessions')}`, 'balance_labeled'],
    [T('月費', 'Monthly fee'), ntd(r, money(r, 999, 2999, 1)), 'other_amount'],
  ];
  y2 = kvList(c, x2, y2 + 30, colW, plan, { f: 14, style, labelW: 110 });
  let y3 = Math.max(y1, y2) + 10;
  cv.put(T('緊急聯絡人', 'Emergency contact'), a.x, y3, 15, 'text');
  y3 = kvList(c, a.x, y3 + 30, colW, [
    [T('姓名', 'Name'), person(r, c.lang), 'pii_value'],
    [T('關係', 'Relation'), r.pick([T('配偶', 'Spouse'), T('母親', 'Mother'), T('父親', 'Father'), T('朋友', 'Friend'), T('姊姊', 'Sister')]), 'pii_value'],
    [T('電話', 'Phone'), r.chance(0.7) ? fakeMobile(r) : fakeLandline(r), 'phone'],
  ], { f: 14, style, labelW: 100 });
  cv.put(T('教練備註', 'Coach notes'), a.x, y3 + 6, 15, 'text');
  const notes = [
    T('膝蓋舊傷（前十字韌帶重建），深蹲限制在 90 度內', 'Old ACL reconstruction on left knee, limit squat depth'),
    T('有氣喘病史，高強度課前需攜帶吸入劑', 'History of asthma; carry inhaler for HIIT'),
    T('高血壓，醫師建議心率不超過 150', 'Hypertension, keep HR under 150 per doctor'),
    T('孕期 20 週，只上產前瑜珈', 'Pregnant (20 wks), prenatal yoga only'),
    T('腰椎椎間盤突出，避免硬舉', 'Lumbar disc herniation, avoid deadlifts'),
  ];
  para(cv, r.pick(notes), 'pii_value', a.x, y3 + 34, 14, Math.min(a.w, 520), { lineH: 20, maxLines: 3 });
}

/** 櫃台報到畫面。 */
function lCheckin(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('櫃台報到', 'Front desk check-in'));
  const leftW = c.dev === 'phone' ? a.w : Math.floor(a.w * 0.55);
  let y = a.y;
  cv.put(T('請刷會員卡或掃描入場 QR', 'Tap member card or scan entry QR'), a.x, y, 14, 'text');
  y += 30;
  cv.put(T('卡號', 'Card'), a.x, y + 2, 13, 'label');
  cv.put(accessCard(r), a.x + 60, y, 16, 'account');
  y += 44;
  cv.icon(a.x, y, 72, 72);
  const nm = person(r, c.lang);
  cv.put(nm, a.x + 88, y, 26, 'pii_value', {}, leftW - 100);
  cv.put(c.club.mem(r), a.x + 88, y + 40, 14, 'account');
  y += 92;
  const overdue = r.chance(0.35);
  if (overdue) {
    cv.put(T('⚠ 會費逾期，請先繳費', '⚠ Payment overdue'), a.x, y, 16, 'text');
    y += 30;
    const amt = ntd(r, money(r, 500, 6000));
    if (r.chance(0.5)) cv.put(`${T('尚欠', 'Outstanding')} ${amt}`, a.x, y, 15, 'balance_labeled', { inline: true });
    else {
      cv.put(T('尚欠金額', 'Amount due'), a.x, y, 14, 'label');
      cv.put(amt, a.x + 100, y, 15, 'balance_labeled');
    }
    y += 34;
  } else {
    cv.put(T('✓ 可入場', '✓ Access granted'), a.x, y, 18, 'text');
    y += 36;
  }
  y = kvList(c, a.x, y, leftW, [
    [T('方案', 'Plan'), r.pick(PLANS), 'text'],
    [T('到期日', 'Expires'), date(r, 2027), 'text'],
    [T('置物櫃', 'Locker'), locker(r), 'text'],
    [T('今日課程', "Today's class"), `${hhmm(r)} ${r.pick(CLASS_NAMES)}`, 'text'],
    [T('剩餘點數', 'Points left'), `${withCommas(r.int(0, 9000))} ${T('點', 'pts')}`, 'balance_labeled'],
  ], { f: 14, style: 'side', labelW: 100 });
  cv.put(T('發放毛巾', 'Issue towel'), a.x, y + 6, 14, 'text');
  cv.put(T('完成報到', 'Confirm'), a.x + 120, y + 6, 14, 'text');
  if (c.dev === 'phone') return;
  const x2 = a.x + leftW + 30;
  const w2 = a.w - leftW - 30;
  let y2 = a.y;
  cv.put(`${T('今日入場', 'Today')} ${r.int(40, 900)}`, x2, y2, 15, 'text');
  cv.put(`${T('場內人數', 'In club')} ${r.int(10, 160)}`, x2 + 150, y2, 15, 'text');
  y2 += 34;
  const rows: Cell[][] = [];
  for (let i = 0; i < 16; i++) {
    rows.push([
      hhmm(r, 6, 22),
      { t: person(r, c.lang), k: 'pii_value' },
      r.chance(0.5) ? { t: maskMiddle(c.club.mem(r), 2, 3), k: 'account' } : `${T('閘門', 'Gate')} ${r.int(1, 4)}`,
      locker(r),
    ]);
  }
  table(cv, x2, y2, [
    { h: T('時間', 'Time'), w: 64 },
    { h: T('姓名', 'Name'), w: Math.max(90, Math.floor(w2 * 0.32)) },
    { h: T('會員／閘門', 'Member/Gate'), w: Math.max(100, Math.floor(w2 * 0.34)) },
    { h: T('櫃號', 'Locker'), w: 70 },
  ], rows, { f: 13, rowH: 28, header: r.chance(0.8) });
}

/** 週課表（桌機）。 */
function lTimetable(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('本週課表', 'Weekly timetable'));
  const days = c.lang === 'en' ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] : ['週一', '週二', '週三', '週四', '週五', '週六', '週日'];
  const nd = c.dev === 'phone' ? 3 : c.dev === 'tablet' ? 5 : 7;
  const colW = Math.floor(a.w / nd);
  const startDay = r.int(1, 20);
  for (let d = 0; d < nd; d++) {
    cv.put(`${days[d] ?? ''} 12/${startDay + d}`, a.x + d * colW + 4, a.y, 13, 'label', {}, colW - 8);
    let y = a.y + 28;
    const n = r.int(3, 7);
    for (let k = 0; k < n; k++) {
      if (y + 80 > c.H) break;
      const x = a.x + d * colW + 6;
      const mw = colW - 14;
      cv.put(`${hhmm(r, 6 + k * 2, 7 + k * 2)}`, x, y, 12, 'text', {}, mw);
      cv.put(r.pick(CLASS_NAMES), x, y + 16, 13, 'text', {}, mw);
      cv.put(coachName(r, c.lang), x, y + 34, 12, 'pii_value', {}, mw);
      const cap = r.int(8, 30);
      cv.put(`${r.pick(STUDIOS)} · ${r.int(0, cap)}/${cap}`, x, y + 50, 11, 'text', {}, mw);
      y += 78;
    }
  }
}

/** 單堂課預約名單（平板／手機）。 */
function lBookingList(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('預約名單', 'Booking list'));
  let y = a.y;
  const cls = r.pick(CLASS_NAMES);
  cv.put(`${cls}  ${classCode(r)}`, a.x, y, 17, 'text', {}, a.w);
  y += 28;
  cv.put(`${date(r)} ${hhmm(r)} · ${r.pick(STUDIOS)}`, a.x, y, 13, 'text', {}, a.w);
  y += 22;
  const coachStyle = r.int(0, 1);
  if (coachStyle === 0) cv.put(`${T('教練', 'Coach')}：${coachName(r, c.lang)}`, a.x, y, 13, 'pii_value', { inline: true });
  else {
    cv.put(T('教練', 'Coach'), a.x, y, 13, 'label');
    cv.put(coachName(r, c.lang), a.x + 50, y, 13, 'pii_value');
  }
  const cap = r.int(12, 30);
  cv.put(`${T('已預約', 'Booked')} ${r.int(6, cap)}/${cap} · ${T('候補', 'Waitlist')} ${r.int(0, 8)}`, a.x + 220, y, 13, 'text', {}, a.w - 220);
  y += 34;
  const phone = c.dev === 'phone';
  const cols: Col[] = phone
    ? [{ h: '#', w: 40 }, { h: T('姓名', 'Name'), w: 96 }, { h: T('手機', 'Mobile'), w: 130 }, { h: T('狀態', 'Status'), w: 90 }]
    : [{ h: T('車號／墊位', 'Spot'), w: 90 }, { h: T('姓名', 'Name'), w: 130 }, { h: T('會員編號', 'Member No.'), w: 140 }, { h: T('手機', 'Mobile'), w: 150 }, { h: T('預約編號', 'Booking ID'), w: 140 }, { h: T('狀態', 'Status'), w: 90 }, { h: T('報到時間', 'Checked in'), w: 90 }];
  const rows: Cell[][] = [];
  for (let i = 0; i < 26; i++) {
    const st = r.pick([T('已報到', 'Checked in'), T('未到', 'No-show'), T('已預約', 'Booked'), T('取消', 'Cancelled')]);
    const spot = `#${String(r.int(1, cap)).padStart(2, '0')}`;
    const nm: Cell = { t: person(r, c.lang), k: 'pii_value' };
    const ph: Cell = { t: phoneAny(r), k: 'phone' };
    if (phone) rows.push([spot, nm, ph, st]);
    else rows.push([spot, nm, { t: c.club.mem(r), k: 'account' }, ph, `BK${r.digits(8)}`, st, st === T('已報到', 'Checked in') ? hhmm(r) : '—']);
  }
  table(cv, a.x, y, cols, rows, { f: 13, rowH: 30, header: r.chance(0.75), maxY: c.H - (phone ? 84 : 10) });
}

/** 候補名單（手機），上方有系統通知。 */
function lWaitlist(c: Ctx): void {
  const { cv, r, T } = c;
  const W = c.W;
  let y0 = 0;
  if (r.chance(0.7)) {
    const nm = person(r, c.lang);
    const variant = r.int(0, 2);
    const title: Seg[] = variant === 0 ? [{ t: T('候補遞補成功', 'Waitlist promoted'), k: 'text' }] : [{ t: T('有人取消預約', 'Booking cancelled'), k: 'text' }];
    const body: Seg[] =
      variant === 2
        ? [{ t: T('會員 ', 'Member '), k: 'text' }, { t: c.club.mem(r), k: 'account' }, { t: T(` 取消 ${hhmm(r)} ${r.pick(CLASS_NAMES)}`, ` cancelled ${hhmm(r)} ${r.pick(CLASS_NAMES)}`), k: 'text' }]
        : [{ t: nm, k: 'pii_value' }, { t: T(` 已遞補 ${hhmm(r)} ${r.pick(CLASS_NAMES)}，請通知會員`, ` moved into ${hhmm(r)} ${r.pick(CLASS_NAMES)}`), k: 'text' }];
    y0 = notifCard(c, 10, 34, W - 20, title, body);
  }
  const a = shell(c, T('候補名單', 'Waitlist'));
  let y = Math.max(a.y, y0 + 8);
  cv.put(`${r.pick(CLASS_NAMES)} · ${dateShort(r)} ${hhmm(r)}`, a.x, y, 15, 'text', {}, a.w);
  y += 30;
  const n = r.int(4, 12);
  for (let i = 0; i < n; i++) {
    if (y + 60 > c.H - 84) break;
    cv.put(`${i + 1}`, a.x, y + 8, 18, 'text');
    cv.put(person(r, c.lang), a.x + 36, y, 15, 'pii_value', {}, a.w - 140);
    cv.put(r.chance(0.5) ? maskedMobile(r) : fakeMobile(r), a.x + 36, y + 22, 13, 'phone', {}, a.w - 140);
    cv.put(`${T('加入', 'Joined')} ${hhmm(r)}`, a.x + a.w - 90, y + 4, 12, 'text');
    y += 56;
  }
  cv.put(T('自動遞補：開課前 2 小時截止', 'Auto-promote closes 2h before class'), a.x, Math.min(y + 6, c.H - 104), 12, 'text', {}, a.w);
}

/** 個資填寫頁的欄位：標籤在上、輸入框在下；有值→input_value，沒值→placeholder。 */
function formField(c: Ctx, x: number, y: number, w: number, label: string, value: string | null, ph: string, f = 14): number {
  const { cv } = c;
  cv.put(label, x, y, f - 1, 'label', {}, w);
  if (value !== null) {
    if (textWidth(value, f) > w - 16 && c.r.chance(0.6)) {
      return para(cv, value, 'input_value', x + 8, y + f * 1.4 + 6, f, w - 16, { lineH: Math.round(f * 1.35), maxLines: 2 }) + 14;
    }
    cv.put(value, x + 8, y + f * 1.4 + 6, f, 'input_value', {}, w - 16);
  } else cv.put(ph, x + 8, y + f * 1.4 + 6, f, 'placeholder', {}, w - 16);
  return y + Math.round(f * 4.4);
}

/** 個人教練課預約（桌機行事曆＋右側抽屜）。 */
function lPtBooking(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('私人教練課程', 'PT sessions'));
  const drawerW = c.dev === 'phone' ? 0 : Math.min(380, Math.floor(a.w * 0.38));
  const calW = a.w - drawerW - (drawerW ? 20 : 0);
  const coaches = r.int(2, c.dev === 'desktop' ? 4 : 3);
  const colW = Math.floor((calW - 60) / coaches);
  for (let k = 0; k < coaches; k++) cv.put(coachName(r, c.lang), a.x + 60 + k * colW + 4, a.y, 13, 'pii_value', {}, colW - 8);
  for (let h = 0; h < 12; h++) {
    const y = a.y + 28 + h * 52;
    if (y + 20 > c.H) break;
    cv.put(`${String(7 + h).padStart(2, '0')}:00`, a.x, y, 12, 'text');
    for (let k = 0; k < coaches; k++) {
      if (!r.chance(0.45)) continue;
      const x = a.x + 60 + k * colW + 6;
      cv.put(person(r, c.lang), x, y, 13, 'pii_value', {}, colW - 14);
      cv.put(`${r.pick(['PT 60′', 'PT 90′', '體驗課', 'Assessment', '雙人 PT'])} · ${r.pick(['PT 區 1', 'PT 區 2', 'Room 305', '重訓區'])}`, x, y + 18, 11, 'text', {}, colW - 14);
    }
  }
  if (!drawerW) return;
  const dx = a.x + calW + 20;
  let y = a.y;
  cv.put(T('課程詳情', 'Session detail'), dx, y, 16, 'text');
  cv.put('✕', dx + drawerW - 20, y, 16, 'text');
  y += 34;
  const nm = person(r, c.lang);
  cv.put(nm, dx, y, 18, 'pii_value', {}, drawerW - 10);
  y += 26;
  cv.put(`${c.club.mem(r)} · ${maskedMobile(r)}`, dx, y, 13, 'account', { inline: true }, drawerW - 10);
  y += 30;
  const pkgN = r.pick([10, 20, 30, 40]);
  const used = r.int(1, pkgN);
  y = kvList(c, dx, y, drawerW, [
    [T('時段', 'Time'), `${dateShort(r)} ${hhmm(r)}–${hhmm(r)}`, 'text'],
    [T('教練', 'Coach'), coachName(r, c.lang), 'pii_value'],
    [T('課程方案', 'Package'), `${pkgN} 堂 PT 套裝`, 'text'],
    [T('已上堂數', 'Used'), `${used}`, 'text'],
    [T('剩餘堂數', 'Remaining'), `${pkgN - used}`, 'balance_labeled'],
    [T('單堂價格', 'Per session'), ntd(r, money(r, 1200, 2800, 100)), 'other_amount'],
    [T('預約編號', 'Booking ID'), `PT-${r.digits(7)}`, 'text'],
    [T('訓練目標', 'Goal'), r.pick([T('增肌', 'Hypertrophy'), T('體態雕塑', 'Body shaping'), T('馬拉松備賽', 'Marathon prep'), T('核心穩定', 'Core stability')]), 'text'],
  ], { f: 13, style: r.pick<'side' | 'inline'>(['side', 'inline']), labelW: 90, rowH: 26 });
  cv.put(T('健康注意事項', 'Health notes'), dx, y + 6, 13, 'label');
  const hn = r.pick([
    T('右肩旋轉肌袖修補術後 6 個月，避免過頭推舉', 'Right rotator cuff repair 6 months ago; no overhead press'),
    T('第二型糖尿病，訓練前確認血糖', 'Type 2 diabetes, check glucose before training'),
    T('脊椎側彎 15 度', 'Scoliosis 15°'),
    T('心律不整，心率帶全程監測', 'Arrhythmia — keep HR strap on'),
  ]);
  y = para(cv, hn, 'pii_value', dx, y + 28, 13, drawerW - 10, { lineH: 19, maxLines: 3 });
  cv.put(T('改期', 'Reschedule'), dx, y + 14, 14, 'text');
  cv.put(T('取消課程', 'Cancel'), dx + 90, y + 14, 14, 'text');
  cv.put(T('標記已上課', 'Mark done'), dx + 190, y + 14, 14, 'text');
}

/** 教練今日行程（手機）。 */
function lCoachSchedule(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('我的行程', 'My schedule'));
  let y = a.y;
  const wd = r.int(0, 5);
  cv.put(`${date(r)} ${c.lang === 'en' ? (['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][wd] ?? '') : `週${['一', '二', '三', '四', '五', '六'][wd] ?? ''}`}`, a.x, y, 15, 'text');
  y += 26;
  cv.put(T(`今日 ${r.int(3, 9)} 堂 · 本月 ${r.int(40, 120)} 堂`, `${r.int(3, 9)} today · ${r.int(40, 120)} this month`), a.x, y, 13, 'text');
  y += 22;
  if (r.chance(0.6)) {
    cv.put(`${T('本月抽成', 'Commission (MTD)')} ${ntd(r, money(r, 8000, 60000, 100))}`, a.x, y, 13, 'other_amount');
    y += 22;
  }
  y += 10;
  const n = r.int(4, 9);
  for (let i = 0; i < n; i++) {
    if (y + 70 > a.y + a.h) break;
    const pt = r.chance(0.6);
    cv.put(`${hhmm(r, 6 + i, 7 + i)}–${hhmm(r, 7 + i, 8 + i)}`, a.x, y, 13, 'text');
    if (pt) {
      cv.put(person(r, c.lang), a.x + 110, y, 15, 'pii_value', {}, a.w - 110);
      cv.put(`${r.pick(['PT 60′', 'PT 90′', 'Assessment'])} · ${r.pick(['PT 區 1', 'PT 區 2', 'Room 305'])}`, a.x + 110, y + 22, 12, 'text', {}, a.w - 110);
      const left = r.int(0, 18);
      if (r.chance(0.4)) cv.put(c.lang === 'en' ? `${left} sessions left` : `剩 ${left} 堂`, a.x + 110, y + 40, 12, 'balance_labeled', { inline: true });
      else if (r.chance(0.3)) cv.put(maskedMobile(r), a.x + 110, y + 40, 12, 'phone');
    } else {
      cv.put(r.pick(CLASS_NAMES), a.x + 110, y, 15, 'text', {}, a.w - 110);
      const cap = r.int(10, 30);
      cv.put(`${r.pick(STUDIOS)} · ${r.int(0, cap)}/${cap}`, a.x + 110, y + 22, 12, 'text', {}, a.w - 110);
    }
    y += 68;
  }
}

/** 置物櫃配置（平板／桌機）。 */
function lLockers(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('置物櫃管理', 'Locker management'));
  const zone = r.pick(['A', 'B', 'M', 'F']);
  cv.put(`${T('區域', 'Zone')} ${zone} · ${T('月租櫃', 'Monthly lockers')}`, a.x, a.y, 14, 'text');
  const gridW = c.dev === 'phone' ? a.w : Math.floor(a.w * 0.58);
  const cell = 64;
  const cols = Math.floor(gridW / cell);
  let y = a.y + 30;
  for (let row = 0; row < 6; row++) {
    for (let k = 0; k < cols; k++) {
      const no = `${zone}-${String(row * cols + k + 1).padStart(3, '0')}`;
      cv.put(no, a.x + k * cell, y, 12, 'text', {}, cell - 6);
      cv.put(r.pick([T('使用中', 'In use'), T('空', 'Free'), T('使用中', 'In use'), T('維修', 'Repair')]), a.x + k * cell, y + 16, 11, 'text', {}, cell - 6);
    }
    y += 44;
  }
  const px = c.dev === 'phone' ? a.x : a.x + gridW + 24;
  const pw = c.dev === 'phone' ? a.w : a.w - gridW - 24;
  let py = c.dev === 'phone' ? y + 10 : a.y + 30;
  cv.put(`${T('櫃號', 'Locker')} ${zone}-${String(r.int(1, 40)).padStart(3, '0')}`, px, py, 18, 'text');
  py += 34;
  const pinShown = r.chance(0.5);
  py = kvList(c, px, py, pw, [
    [T('使用者', 'Holder'), person(r, c.lang), 'pii_value'],
    [T('會員編號', 'Member No.'), c.club.mem(r), 'account'],
    [T('租期', 'Term'), `${date(r)} – ${date(r, 2027)}`, 'text'],
    [T('月租', 'Monthly'), ntd(r, money(r, 200, 600)), 'other_amount'],
    [T('押金', 'Deposit'), ntd(r, r.pick([300, 500, 1000])), 'other_amount'],
    [T('密碼鎖', 'Combination'), pinShown ? r.digits(4) : '●●●●', 'password'],
  ], { f: 14, style: r.pick<'side' | 'below'>(['side', 'below']), labelW: 90 });
  cv.put(T('重設密碼', 'Reset code'), px, py + 8, 14, 'text');
  cv.put(T('退租', 'Release'), px + 100, py + 8, 14, 'text');
}

/** 毛巾與器材租借紀錄。 */
function lRentals(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('毛巾／器材租借', 'Towel & gear rental'));
  const items = [T('毛巾', 'Towel'), T('大浴巾', 'Bath towel'), T('心率帶', 'HR strap'), T('瑜珈墊', 'Yoga mat'), T('攀岩鞋 42', 'Climbing shoes 42'), T('粉袋', 'Chalk bag'), T('拳套 12oz', 'Gloves 12oz'), T('吊帶 M', 'Harness M')];
  cv.put(`${T('今日租出', 'Out today')} ${r.int(20, 300)} · ${T('未歸還', 'Not returned')} ${r.int(0, 30)}`, a.x, a.y, 14, 'text', {}, a.w);
  const narrow = c.dev === 'phone';
  const cols: Col[] = narrow
    ? [{ h: T('時間', 'Time'), w: 56 }, { h: T('品項', 'Item'), w: 92 }, { h: T('租借人', 'Renter'), w: 90 }, { h: T('歸還', 'Ret.'), w: 60 }]
    : [{ h: T('時間', 'Time'), w: 70 }, { h: T('品項', 'Item'), w: 150 }, { h: T('財產編號', 'Asset tag'), w: 120 }, { h: T('租借人', 'Renter'), w: 120 }, { h: T('手環／櫃號', 'Band/Locker'), w: 110 }, { h: T('押金', 'Deposit'), w: 90 }, { h: T('租金', 'Fee'), w: 80 }, { h: T('歸還', 'Returned'), w: 80 }, { h: T('經手', 'Staff'), w: 90 }];
  const rows: Cell[][] = [];
  for (let i = 0; i < 26; i++) {
    const ret = r.pick(['✓', '✓', '—', `${hhmm(r)}`]);
    const renter: Cell = r.chance(0.8) ? { t: person(r, c.lang), k: 'pii_value' } : { t: c.club.mem(r), k: 'account' };
    if (narrow) rows.push([hhmm(r), r.pick(items), renter, ret]);
    else rows.push([hhmm(r), r.pick(items), `${r.pick(['TW', 'HR', 'YM', 'CS', 'GL'])}-${r.digits(4)}`, renter, locker(r), { t: ntd(r, r.pick([0, 100, 200, 500])), k: 'other_amount' }, { t: ntd(r, r.pick([0, 20, 30, 50])), k: 'other_amount' }, ret, { t: person(r, c.lang), k: 'pii_value' }]);
  }
  table(cv, a.x, a.y + 32, cols, rows, { f: 13, rowH: 29, header: r.chance(0.7), maxY: c.H - (narrow ? 84 : 8) });
}

/** 會費帳單（含超商代收三段條碼）。 */
function lInvoice(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('會費帳單', 'Membership invoice'));
  const w = Math.min(a.w, 720);
  let y = a.y;
  cv.put(`${T('帳單編號', 'Invoice')} INV-${r.int(2025, 2026)}${r.digits(6)}`, a.x, y, 14, 'text');
  cv.put(`${T('帳單日期', 'Date')} ${date(r)}`, a.x + Math.min(360, w - 200), y, 14, 'text');
  y += 32;
  y = kvList(c, a.x, y, w, [
    [T('會員', 'Member'), person(r, c.lang), 'pii_value'],
    [T('會員編號', 'Member No.'), c.club.mem(r), 'account'],
    [T('帳單地址', 'Billing address'), fakeAddress(r), 'pii_value'],
    ...(r.chance(0.4) ? ([[T('統一編號', 'Tax ID'), r.digits(8), 'text']] as KV[]) : []),
    ...(r.chance(0.6) ? ([[T('手機條碼載具', 'Carrier'), `/${r.pick(['A', 'K', 'Q', 'X', '7'])}${r.digits(2)}${r.pick(['.', '+', '-', 'Z'])}${r.pick(['P', 'R', '3'])}${r.digits(2)}`, 'account']] as KV[]) : []),
  ], { f: 14, style: 'side', labelW: 120, wrap: true });
  y += 10;
  const lines: Cell[][] = [];
  let sum = 0;
  const nItems = r.int(2, 5);
  for (let i = 0; i < nItems; i++) {
    const it = r.pick([T('月費', 'Monthly dues'), T('私人教練課 ×4', 'PT ×4'), T('置物櫃月租', 'Locker rental'), T('毛巾方案', 'Towel plan'), T('入會費', 'Joining fee'), T('團課加購', 'Class add-on')]);
    const qty = r.int(1, 3);
    const unit = money(r, 200, 3000);
    sum += qty * unit;
    lines.push([it, `${qty}`, { t: withCommas(unit), k: 'other_amount' }, { t: withCommas(qty * unit), k: 'other_amount' }]);
  }
  y = table(cv, a.x, y, [{ h: T('項目', 'Item'), w: Math.floor(w * 0.45) }, { h: T('數量', 'Qty'), w: Math.floor(w * 0.12) }, { h: T('單價', 'Unit'), w: Math.floor(w * 0.2) }, { h: T('金額', 'Amount'), w: Math.floor(w * 0.2) }], lines, { f: 14, rowH: 30, header: true });
  y += 6;
  const prev = r.chance(0.4) ? money(r, 300, 4000) : 0;
  const pairs: KV[] = [
    [T('本期應繳', 'Amount due'), ntd(r, sum), 'other_amount'],
    [T('營業稅', 'Tax'), ntd(r, Math.round(sum * 0.05)), 'other_amount'],
  ];
  if (prev) pairs.push([T('前期尚欠', 'Previous balance owed'), ntd(r, prev), 'balance_labeled']);
  if (r.chance(0.4)) pairs.push([T('預繳餘額', 'Prepaid balance'), ntd(r, money(r, 100, 5000)), 'balance_labeled']);
  pairs.push([T('繳費期限', 'Due by'), date(r), 'text']);
  y = kvList(c, a.x + Math.floor(w * 0.4), y, Math.floor(w * 0.6), pairs, { f: 14, style: 'side', labelW: 150 });
  y += 8;
  const pay = r.int(0, 2);
  if (pay === 0) {
    cv.put(T('付款方式', 'Payment'), a.x, y, 13, 'label');
    cv.put(cardLast4(r), a.x + 90, y, 13, 'card');
    cv.put(`${T('授權碼', 'Auth')} ${r.digits(6)}`, a.x + 290, y, 13, 'text');
    y += 30;
  } else if (pay === 1) {
    cv.put(T('轉帳虛擬帳號', 'Virtual account'), a.x, y, 13, 'label');
    cv.put(`(${r.pick(['822', '013', '808'])}) ${r.digits(14)}`, a.x + 120, y, 13, 'account');
    y += 30;
  }
  if (r.chance(0.7)) {
    cv.put(T('超商代收條碼', 'Convenience store barcodes'), a.x, y, 13, 'label');
    y += 24;
    const segs = r.chance(0.8);
    if (segs) {
      cv.put(`${r.digits(6)}${r.pick(['6F7', 'FT1', '7J3'])}`, a.x + 10, y, 13, 'text');
      cv.put(`${r.digits(4)}${c.club.short.slice(0, 2).toUpperCase()}${r.digits(10)}`, a.x + 10, y + 24, 13, 'account');
      cv.put(`${r.digits(4)}${r.pick(['00', '**', '01'])}${String(sum).padStart(9, '0')}`, a.x + 10, y + 48, 13, 'other_amount');
      y += 76;
    } else {
      cv.put(`${r.digits(9)} ${r.digits(16)} ${r.digits(15)}`, a.x + 10, y, 13, 'account');
      y += 28;
    }
  }
  cv.put(T('如有疑問請洽櫃台', 'Questions? Ask the front desk'), a.x, y + 6, 12, 'text');
}

/** 收款紀錄表。 */
function lPayments(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('收款紀錄', 'Payment records'));
  cv.put(`${date(r)} – ${date(r)}`, a.x, a.y, 13, 'text');
  cv.put(`${T('合計', 'Total')} ${ntd(r, money(r, 20000, 900000, 100))}`, a.x + 260, a.y, 14, 'other_amount', {}, a.w - 260);
  const methods = (): Cell => {
    const m = r.int(0, 4);
    if (m === 0 || m === 1) return { t: cardLast4(r), k: 'card' };
    if (m === 2) return T('現金', 'Cash');
    if (m === 3) return { t: `${T('轉帳末五碼', 'Transfer')} ${r.digits(5)}`, k: 'account', e: { inline: true } };
    return r.pick(['LINE Pay', 'Apple Pay', '街口支付']);
  };
  const rows: Cell[][] = [];
  for (let i = 0; i < 26; i++) {
    rows.push([
      `${dateShort(r)} ${hhmm(r)}`,
      `R${r.int(2025, 2026)}${r.digits(7)}`,
      { t: person(r, c.lang), k: 'pii_value' },
      { t: c.club.mem(r), k: 'account' },
      r.pick([T('月費', 'Dues'), T('PT 課程', 'PT pack'), T('儲值', 'Top-up'), T('置物櫃', 'Locker'), T('商品', 'Retail'), T('入會費', 'Join fee')]),
      methods(),
      { t: ntd(r, money(r, 100, 36000)), k: 'other_amount' },
      r.chance(0.6) ? r.digits(6) : '—',
      { t: person(r, c.lang), k: 'pii_value' },
    ]);
  }
  const cols: Col[] = [
    { h: T('時間', 'Time'), w: 110 }, { h: T('收據號碼', 'Receipt'), w: 130 }, { h: T('會員', 'Member'), w: 100 }, { h: T('會員編號', 'Member No.'), w: 130 },
    { h: T('項目', 'Item'), w: 90 }, { h: T('付款方式', 'Method'), w: 150 }, { h: T('金額', 'Amount'), w: 100 }, { h: T('授權碼', 'Auth code'), w: 80 }, { h: T('經手人', 'Cashier'), w: 90 },
  ];
  table(cv, a.x, a.y + 34, cols, rows, { f: 13, rowH: 28, header: r.chance(0.7), maxY: c.H - 8 });
}

const FREEZE_REASONS_ZH = ['外派上海工作三個月', '右腳踝骨折，醫師建議休養 8 週', '懷孕待產', '準備研究所考試', '家人住院需要照顧', '出國留學', '腰椎手術後復健'];
const FREEZE_REASONS_EN = ['Relocated abroad for 3 months', 'Fractured right ankle, 8 weeks rest', 'Pregnancy', 'Exam preparation', 'Caring for hospitalised parent', 'Study abroad', 'Rehab after back surgery'];

/** 凍結／轉讓申請列表。 */
function lFreezeList(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('凍結／轉讓申請', 'Freeze & transfer requests'));
  const tabs = [T('待審核', 'Pending'), T('已核准', 'Approved'), T('已駁回', 'Rejected')];
  tabs.forEach((t, i) => cv.put(`${t} (${r.int(0, 30)})`, a.x + i * 120, a.y, 13, 'text'));
  let y = a.y + 34;
  const n = r.int(4, 8);
  const cardW = c.dev === 'phone' ? a.w : Math.min(a.w, 900);
  for (let i = 0; i < n; i++) {
    if (y + 100 > c.H - (c.dev === 'phone' ? 84 : 8)) break;
    const transfer = r.chance(0.35);
    cv.put(`${transfer ? 'TR' : 'FR'}-${r.int(2025, 2026)}-${r.digits(4)}`, a.x, y, 12, 'text');
    cv.put(transfer ? T('會籍轉讓', 'Transfer') : T('會籍凍結', 'Freeze'), a.x + 130, y, 12, 'text');
    cv.put(r.pick([T('待審核', 'Pending'), T('已核准', 'Approved')]), a.x + cardW - 80, y, 12, 'text');
    y += 22;
    const nm = person(r, c.lang);
    if (transfer) {
      sentence(cv, [{ t: nm, k: 'pii_value' }, { t: ' → ', k: 'text' }, { t: person(r, c.lang), k: 'pii_value' }], a.x, y, 15, cardW - 10, { maxLines: 1 });
      y += 24;
      cv.put(`${T('轉讓費', 'Transfer fee')} ${ntd(r, r.pick([500, 1000, 1500]))}`, a.x, y, 13, 'other_amount');
      cv.put(c.club.mem(r), a.x + 200, y, 13, 'account');
      y += 24;
    } else {
      cv.put(nm, a.x, y, 15, 'pii_value');
      cv.put(c.club.mem(r), a.x + 120, y + 1, 13, 'account');
      y += 24;
      cv.put(`${date(r)} – ${date(r)} · ${r.int(1, 6)} ${T('個月', 'mo')}`, a.x, y, 13, 'text');
      y += 22;
      const useCat = r.chance(0.3);
      if (useCat) cv.put(`${T('類別', 'Type')}：${r.pick([T('出國', 'Travel'), T('傷病', 'Medical'), T('懷孕', 'Pregnancy'), T('其他', 'Other')])}`, a.x, y, 13, 'text');
      else {
        const k = r.int(0, FREEZE_REASONS_ZH.length - 1);
        const reason = c.lang === 'en' ? (FREEZE_REASONS_EN[k] as string) : (FREEZE_REASONS_ZH[k] as string);
        sentence(cv, [{ t: T('原因：', 'Reason: '), k: 'text' }, { t: reason, k: 'pii_value' }], a.x, y, 13, cardW - 10, { maxLines: 2, lineH: 19 });
      }
      y += 22;
    }
    cv.put(`${T('審核人', 'Reviewer')} ${person(r, c.lang)}`, a.x, y, 12, 'pii_value', { inline: true });
    y += 36;
  }
}

/** 凍結申請表（個資填寫頁）。 */
function lFreezeForm(c: Ctx): void {
  const { cv, r, T } = c;
  c.pii = true;
  const a = shell(c, T('新增凍結申請', 'New freeze request'));
  const two = c.dev !== 'phone';
  const fw = two ? Math.floor((Math.min(a.w, 860) - 24) / 2) : a.w;
  const filled = (p: number): boolean => r.chance(p);
  let y = a.y;
  const k = r.int(0, FREEZE_REASONS_ZH.length - 1);
  const fields: Array<[string, string | null, string]> = [
    [T('會員編號 *', 'Member No. *'), filled(0.95) ? c.club.mem(r) : null, T('掃描或輸入', 'Scan or type')],
    [T('姓名 *', 'Full name *'), filled(0.95) ? person(r, c.lang) : null, T('請輸入姓名', 'Enter name')],
    [T('聯絡手機 *', 'Mobile *'), filled(0.85) ? fakeMobile(r) : null, T('例：0912-345-678', 'e.g. 0912-345-678')],
    [T('凍結類別', 'Type'), filled(0.8) ? `${r.pick([T('出國', 'Travel'), T('傷病', 'Medical'), T('懷孕', 'Pregnancy')])} ▾` : null, T('請選擇', 'Select')],
    [T('開始日期', 'Start'), filled(0.8) ? date(r, 2027) : null, 'YYYY/MM/DD'],
    [T('結束日期', 'End'), filled(0.7) ? date(r, 2027) : null, 'YYYY/MM/DD'],
    [T('凍結月數', 'Months'), filled(0.7) ? `${r.int(1, 6)}` : null, '1–6'],
    [T('證明文件', 'Document'), filled(0.5) ? r.pick(['診斷證明書.pdf', 'work_visa_scan.jpg', '機票行程單.pdf', 'IMG_2231.HEIC']) : null, T('上傳檔案', 'Upload file')],
  ];
  let rowMax1 = y;
  fields.forEach(([lb, v, ph], i) => {
    const col = two ? i % 2 : 0;
    rowMax1 = Math.max(rowMax1, formField(c, a.x + col * (fw + 24), y, fw, lb, v, ph));
    if (!two || col === 1 || i === fields.length - 1) y = rowMax1;
  });
  const reason = c.lang === 'en' ? (FREEZE_REASONS_EN[k] as string) : (FREEZE_REASONS_ZH[k] as string);
  y = formField(c, a.x, y, two ? fw * 2 + 24 : a.w, T('原因說明', 'Reason'), r.chance(0.8) ? reason : null, T('請簡述原因（必填）', 'Describe the reason'));
  cv.put(`${T('凍結手續費', 'Freeze fee')} ${ntd(r, r.pick([0, 200, 300, 500]))}`, a.x, y, 14, 'other_amount');
  cv.put(T('（依方案自動計算）', '(auto-calculated)'), a.x + 200, y, 12, 'text');
  y += 34;
  cv.put(T('取消', 'Cancel'), a.x, y, 15, 'text');
  cv.put(T('送出申請', 'Submit'), a.x + 100, y, 15, 'text');
}

/** 訪客通行證（列表＋簽發結果視窗）。 */
function lGuestPass(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('訪客通行證', 'Guest passes'));
  // 先畫簽發結果視窗，再保留它的區域；底下的表格被視窗蓋住的部分不出現
  const mw = Math.min(420, c.W - 40);
  const mx = Math.floor((c.W - mw) / 2);
  const top = Math.max(Math.floor(c.H * 0.3), a.y + 40);
  let my = top;
  cv.put(T('已簽發訪客通行證', 'Guest pass issued'), mx + 20, my, 17, 'text');
  my += 34;
  my = kvList(c, mx + 20, my, mw - 40, [
    [T('訪客姓名', 'Guest'), person(r, c.lang), 'pii_value'],
    [T('證件號碼', 'ID'), maskedId(r), 'id_number'],
    [T('邀請會員', 'Host member'), c.club.mem(r), 'account'],
    [T('有效日期', 'Valid'), `${date(r)} ${T('當日', 'only')}`, 'text'],
    [T('通行碼', 'Entry code'), r.chance(0.7) ? `${r.digits(3)} ${r.digits(3)}` : r.digits(6), 'password'],
    [T('本月剩餘', 'Left this month'), `${r.int(0, 4)} ${T('張', 'passes')}`, 'balance_labeled'],
  ], { f: 14, style: 'side', labelW: 110, rowH: 26 });
  cv.put(T('傳送簡訊', 'Send SMS'), mx + 20, my + 6, 14, 'text');
  cv.put(T('列印', 'Print'), mx + 140, my + 6, 14, 'text');
  cv.reserve(mx, top - 20, mw, my - top + 60);
  const rows: Cell[][] = [];
  for (let i = 0; i < 18; i++) {
    rows.push([
      `GP${r.digits(6)}`,
      { t: person(r, c.lang), k: 'pii_value' },
      { t: maskedMobile(r), k: 'phone' },
      { t: person(r, c.lang), k: 'pii_value' },
      r.pick([T('已入場', 'Entered'), T('未使用', 'Unused'), T('已過期', 'Expired')]),
      { t: ntd(r, r.pick([0, 250, 300, 400])), k: 'other_amount' },
    ]);
  }
  const narrow = c.dev === 'phone';
  const cols: Col[] = narrow
    ? [{ h: T('訪客', 'Guest'), w: 100 }, { h: T('手機', 'Mobile'), w: 120 }, { h: T('狀態', 'Status'), w: 80 }]
    : [{ h: T('通行證號', 'Pass No.'), w: 120 }, { h: T('訪客', 'Guest'), w: 120 }, { h: T('手機', 'Mobile'), w: 140 }, { h: T('邀請會員', 'Host'), w: 120 }, { h: T('狀態', 'Status'), w: 90 }, { h: T('費用', 'Fee'), w: 90 }];
  const rr = narrow ? rows.map((row) => [row[1] ?? null, row[2] ?? null, row[4] ?? null]) : rows;
  table(cv, a.x, a.y, cols, rr, { f: 13, rowH: 30, header: true, maxY: c.H - 90 });
}

/** 新會員入會表單（個資填寫頁）。 */
function lNewMember(c: Ctx): void {
  const { cv, r, T } = c;
  c.pii = true;
  const a = shell(c, T('新會員入會', 'New member sign-up'));
  const two = c.dev !== 'phone';
  const fw = two ? Math.floor((Math.min(a.w, 900) - 24) / 2) : a.w;
  let y = a.y;
  cv.put(T('步驟 1／3　基本資料', 'Step 1 of 3 · Personal details'), a.x, y, 14, 'text');
  y += 30;
  const fill = r.next();
  const v = (s: string): string | null => (r.next() < fill + 0.15 ? s : null);
  const fields: Array<[string, string | null, string]> = [
    [T('姓名 *', 'Full name *'), v(person(r, c.lang)), T('請輸入姓名', 'Enter full name')],
    [T('身分證字號 *', 'National ID *'), v(fakeTwId(r)), T('例：A123456789', 'e.g. A123456789')],
    [T('生日 *', 'Date of birth *'), v(fakeBirthday(r)), 'YYYY/MM/DD'],
    [T('手機 *', 'Mobile *'), v(fakeMobile(r)), T('09xx-xxx-xxx', '09xx-xxx-xxx')],
    ['Email', v(email(r)), 'name@example.com'],
    [T('職業', 'Occupation'), v(r.pick(['工程師', '護理師', '學生', '自營', 'Designer', '教師'])), T('選填', 'Optional')],
    [T('入會方案 *', 'Plan *'), v(`${r.pick(PLANS)} ▾`), T('請選擇方案', 'Select plan')],
    [T('開始日期', 'Start date'), v(date(r, 2027)), 'YYYY/MM/DD'],
    [T('推薦人會員編號', 'Referrer No.'), v(c.club.mem(r)), T('選填', 'Optional')],
    [T('得知管道', 'Heard via'), v(r.pick(['Instagram', '朋友介紹', '路過', 'Google'])), T('請選擇', 'Select')],
  ];
  let rowMax2 = y;
  fields.forEach(([lb, val, ph], i) => {
    const col = two ? i % 2 : 0;
    rowMax2 = Math.max(rowMax2, formField(c, a.x + col * (fw + 24), y, fw, lb, val, ph));
    if (!two || col === 1 || i === fields.length - 1) y = rowMax2;
  });
  // 性別單選：選中的選項就是填入的值
  cv.put(T('性別', 'Gender'), a.x, y, 13, 'label');
  const female = r.chance(0.5);
  const opts = [T('女', 'Female'), T('男', 'Male'), T('不透露', 'Prefer not to say')];
  let ox = a.x + 70;
  opts.forEach((o, i) => {
    const sel = (female && i === 0) || (!female && i === 1);
    const b = cv.put(`${sel ? '◉' : '○'} ${o}`, ox, y, 14, sel ? 'input_value' : 'text');
    ox += (b ? b.rect.w : 60) + 24;
  });
  y += 36;
  y = formField(c, a.x, y, two ? fw * 2 + 24 : a.w, T('通訊地址', 'Address'), v(fakeAddress(r)), T('請輸入地址', 'Street address'));
  y = formField(c, a.x, y, two ? fw * 2 + 24 : a.w, T('健康狀況聲明', 'Health declaration'), v(r.pick([T('無', 'None'), T('氣喘', 'Asthma'), T('高血壓，有服藥控制', 'Hypertension, on medication'), T('膝蓋舊傷', 'Old knee injury')])), T('如有心血管疾病請註明', 'List any heart conditions'));
  cv.put(`☐ ${T('我已閱讀並同意會員條款', 'I agree to the membership terms')}`, a.x, y, 13, 'text', {}, a.w);
  y += 30;
  cv.put(T('下一步', 'Next'), a.x, y, 15, 'text');
}

/** 身體組成量測紀錄（健康資料）。 */
function lBodyComp(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('身體組成量測', 'Body composition'));
  let y = a.y;
  const nm = person(r, c.lang);
  if (r.chance(0.5)) cv.put(nm, a.x, y, 18, 'pii_value');
  else cv.put(`${T('會員', 'Member')}：${nm}`, a.x, y, 18, 'pii_value', { inline: true });
  cv.put(c.club.mem(r), a.x + 230, y + 3, 13, 'account');
  y += 30;
  const h = r.int(150, 190);
  const sex = r.pick([T('女', 'F'), T('男', 'M')]);
  // 年齡、性別、身高放在同一行，各自成框
  cv.put(`${r.int(18, 70)} ${T('歲', 'y/o')}`, a.x, y, 13, 'pii_value');
  cv.put(sex, a.x + 70, y, 13, 'pii_value');
  cv.put(`${h} cm`, a.x + 120, y, 13, 'pii_value');
  cv.put(`${T('量測儀器', 'Device')} InBody ${r.pick(['270', '570', '770'])}`, a.x + 220, y, 13, 'text', {}, a.w - 220);
  y += 34;
  let wgt = r.int(45, 110) + r.int(0, 9) / 10;
  let fat = r.int(12, 38) + r.int(0, 9) / 10;
  const rows: Cell[][] = [];
  for (let i = 0; i < r.int(4, 10); i++) {
    const mus = Math.round(wgt * (0.35 + r.next() * 0.1) * 10) / 10;
    rows.push([
      date(r),
      { t: `${wgt.toFixed(1)}`, k: 'pii_value' },
      { t: `${fat.toFixed(1)}%`, k: 'pii_value' },
      { t: `${mus}`, k: 'pii_value' },
      { t: `${(wgt / ((h / 100) * (h / 100))).toFixed(1)}`, k: 'pii_value' },
      { t: `${r.int(3, 16)}`, k: 'pii_value' },
      { t: `${r.int(1100, 2100)}`, k: 'pii_value' },
    ]);
    wgt = Math.round((wgt + (r.next() - 0.6) * 1.5) * 10) / 10;
    fat = Math.round((fat + (r.next() - 0.6)) * 10) / 10;
  }
  const narrow = c.dev === 'phone';
  const cw = narrow ? 70 : 110;
  y = table(cv, a.x, y, [
    { h: T('日期', 'Date'), w: narrow ? 92 : 120 },
    { h: T('體重 kg', 'Weight kg'), w: cw },
    { h: T('體脂率', 'Body fat'), w: cw },
    { h: T('骨骼肌 kg', 'SMM kg'), w: cw },
    { h: 'BMI', w: cw },
    { h: T('內臟脂肪', 'Visceral'), w: cw },
    { h: T('基礎代謝', 'BMR kcal'), w: cw },
  ], rows, { f: 13, rowH: 28, header: true });
  y += 10;
  cv.put(T('教練評語', 'Coach comment'), a.x, y, 14, 'label');
  const cm = r.pick([
    T('體脂下降 1.8%，但血壓偏高（148/95），建議先做有氧並回診', 'Body fat down 1.8%, BP high (148/95) — see GP'),
    T('骨骼肌增加，膝蓋疼痛改善，下週開始加重', 'Muscle up, knee pain improving; progress load next week'),
    T('體重快速下降，疑似飲食不足，注意低血糖', 'Rapid weight loss, possible under-eating; watch hypoglycemia'),
    T('數值穩定，維持目前菜單', 'Stable; keep current programme'),
  ]);
  y = para(cv, cm, 'pii_value', a.x, y + 24, 14, Math.min(a.w, 560), { lineH: 20, maxLines: 3 });
  cv.put(`${T('下次量測', 'Next')} ${date(r, 2027)}`, a.x, y + 8, 13, 'text');
}

/** 事故／受傷通報（檢視）。 */
function lIncident(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('事故通報單', 'Incident report'));
  const w = Math.min(a.w, 760);
  let y = a.y;
  cv.put(`${T('通報編號', 'Report')} IR-${r.int(2025, 2026)}-${r.digits(4)}`, a.x, y, 14, 'text');
  cv.put(r.pick([T('處理中', 'Open'), T('已結案', 'Closed')]), a.x + w - 80, y, 14, 'text');
  y += 32;
  y = kvList(c, a.x, y, w, [
    [T('發生時間', 'Time'), `${date(r)} ${hhmm(r)}`, 'text'],
    [T('地點', 'Location'), r.pick([T('重訓區 B，深蹲架 3', 'Free weights B, rack 3'), T('飛輪教室', 'Cycle studio'), T('抱石牆 2 號線', 'Boulder wall 2'), T('更衣室淋浴間', 'Locker room showers'), T('跑步機 #12', 'Treadmill #12')]), 'text'],
    [T('當事人', 'Person involved'), person(r, c.lang), 'pii_value'],
    [T('會員編號', 'Member No.'), c.club.mem(r), 'account'],
    [T('聯絡電話', 'Phone'), fakeMobile(r), 'phone'],
  ], { f: 14, style: r.pick<'side' | 'inline'>(['side', 'inline']), labelW: 100 });
  y += 6;
  cv.put(T('事件經過', 'What happened'), a.x, y, 14, 'label');
  const story = r.pick([
    T('會員於跑步機上跑步時突然頭暈跌倒，右手肘擦傷流血，意識清楚，自述早餐未進食。', 'Member felt dizzy on treadmill and fell, grazing right elbow; conscious, skipped breakfast.'),
    T('抱石下攀時從約 3 公尺處落地，左腳踝內翻扭傷，明顯腫脹無法負重。', 'Fell from ~3 m while down-climbing, rolled left ankle, swelling, cannot bear weight.'),
    T('深蹲時腰部劇痛，疑似椎間盤突出復發，由教練協助平躺。', 'Sharp low-back pain during squat, suspected disc herniation flare-up.'),
    T('飛輪課中胸悶、呼吸急促，休息後未改善，已撥打 119。', 'Chest tightness and shortness of breath during spin class; called 119.'),
  ]);
  y = para(cv, story, 'pii_value', a.x, y + 24, 14, w, { lineH: 21, maxLines: 4 }) + 6;
  y = kvList(c, a.x, y, w, [
    [T('傷勢', 'Injury'), r.pick([T('右手肘擦傷', 'Right elbow abrasion'), T('左腳踝扭傷', 'Left ankle sprain'), T('疑似腰椎受傷', 'Possible lumbar injury'), T('疑似心絞痛', 'Possible angina')]), 'pii_value'],
    [T('現場處置', 'First aid'), r.pick([T('冰敷、包紮，通知家屬', 'Ice, bandage, family notified'), T('AED 待命，救護車送往醫院', 'AED on standby, ambulance to hospital'), T('協助平躺休息 30 分鐘', 'Rested lying down 30 min')]), 'pii_value'],
    [T('通報人', 'Reported by'), person(r, c.lang), 'pii_value'],
    [T('員工編號', 'Staff ID'), staffId(r), 'account'],
    [T('目擊者', 'Witness'), person(r, c.lang), 'pii_value'],
    [T('目擊者電話', 'Witness phone'), phoneAny(r), 'phone'],
    [T('附件', 'Attachments'), `${T('現場照片', 'photo')}_${r.int(1, 4)}.jpg`, 'text'],
  ], { f: 14, style: 'side', labelW: 110, wrap: true });
  cv.put(T('後續追蹤：3 日內致電關心', 'Follow-up: call within 3 days'), a.x, y + 6, 13, 'text', {}, w);
}

/** 員工排班表。 */
function lShiftBoard(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('員工排班', 'Staff shifts'));
  const startDay = r.int(1, 22);
  const days = c.dev === 'phone' ? 3 : 7;
  const cols: Col[] = [{ h: T('員工', 'Staff'), w: c.dev === 'phone' ? 110 : 170 }, { h: T('職務', 'Role'), w: 80 }];
  if (c.dev !== 'phone') cols.push({ h: T('分機', 'Ext.'), w: 70 });
  for (let d = 0; d < days; d++) cols.push({ h: `12/${startDay + d}`, w: c.dev === 'phone' ? 64 : 92 });
  const rows: Cell[][] = [];
  for (let i = 0; i < 18; i++) {
    const nm = person(r, c.lang);
    const st = r.int(0, 2);
    const who: Cell = st === 0 ? { t: nm, k: 'pii_value' } : st === 1 ? { t: `${nm} (${staffId(r)})`, k: 'account', e: { inline: true } } : { t: nm, k: 'pii_value' };
    const row: Cell[] = [who, r.pick([T('櫃台', 'Desk'), T('教練', 'Coach'), T('清潔', 'Cleaning'), T('店長', 'Manager'), T('業務', 'Sales')])];
    if (c.dev !== 'phone') row.push({ t: r.pick([`#${r.int(100, 899)}`, `${T('分機', 'ext.')} ${r.int(1000, 9999)}`]), k: 'phone' });
    for (let d = 0; d < days; d++) row.push(r.pick([T('早 07–15', 'AM 07–15'), T('晚 14–22', 'PM 14–22'), T('休', 'Off'), T('全 09–21', 'Full'), T('大夜', 'Night')]));
    rows.push(row);
  }
  const header = r.chance(0.65);
  const y = table(cv, a.x, a.y, cols, rows, { f: 13, rowH: 30, header, maxY: c.H - 70 });
  if (y + 40 < c.H - 30) {
    sentence(cv, [{ t: T('代班：', 'Swap: '), k: 'text' }, { t: person(r, c.lang), k: 'pii_value' }, { t: ' ↔ ', k: 'text' }, { t: person(r, c.lang), k: 'pii_value' }, { t: ` 12/${startDay + 2}`, k: 'text' }], a.x, y + 10, 13, a.w, { maxLines: 1 });
  }
}

/** 分館儀表板。 */
function lDashboard(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('分館總覽', 'Branch dashboard'));
  const kpis: Array<[string, string, TruthKind]> = [
    [T('今日入場', 'Check-ins today'), withCommas(r.int(100, 1500)), 'text'],
    [T('新入會', 'New joins'), `${r.int(0, 40)}`, 'text'],
    [T('本月營收', 'Revenue MTD'), ntd(r, money(r, 300000, 6000000, 1000)), 'other_amount'],
    [T('續約率', 'Renewal rate'), `${r.int(40, 95)}%`, 'text'],
    [T('團課滿班率', 'Class fill'), `${r.int(30, 99)}%`, 'text'],
  ];
  const per = c.dev === 'phone' ? 2 : c.dev === 'tablet' ? 3 : 5;
  const kw = Math.floor(a.w / per);
  let y = a.y;
  kpis.forEach(([lb, v, k], i) => {
    const col = i % per;
    const row = Math.floor(i / per);
    cv.put(lb, a.x + col * kw, y + row * 70, 13, 'label', {}, kw - 10);
    cv.put(v, a.x + col * kw, y + row * 70 + 22, 22, k, {}, kw - 10);
  });
  y += Math.ceil(kpis.length / per) * 70 + 10;
  // 圖表座標軸
  for (let h = 0; h < 8; h++) cv.put(`${String(6 + h * 2).padStart(2, '0')}`, a.x + h * Math.floor(a.w / 8), y + 120, 11, 'text');
  cv.put(T('每小時入場人數', 'Hourly check-ins'), a.x, y, 13, 'text');
  y += 150;
  const half = c.dev === 'phone' ? a.w : Math.floor(a.w / 2) - 10;
  let y1 = y;
  cv.put(T('教練業績排行', 'Coach leaderboard'), a.x, y1, 14, 'text');
  y1 += 26;
  for (let i = 0; i < 5; i++) {
    cv.put(`${i + 1}. ${coachName(r, c.lang)}`, a.x, y1, 13, 'pii_value', { inline: true }, half - 120);
    cv.put(ntd(r, money(r, 20000, 300000, 100)), a.x + half - 110, y1, 13, 'other_amount', {}, 110);
    y1 += 24;
  }
  const x2 = c.dev === 'phone' ? a.x : a.x + half + 20;
  let y2 = c.dev === 'phone' ? y1 + 16 : y;
  cv.put(T('待處理', 'To do'), x2, y2, 14, 'text');
  y2 += 26;
  const todos: Seg[][] = [
    [{ t: T(`${r.int(1, 9)} 筆退款待審核`, `${r.int(1, 9)} refunds awaiting approval`), k: 'text' }],
    [{ t: person(r, c.lang), k: 'pii_value' }, { t: T(` 的會籍 ${r.int(1, 7)} 天後到期`, `'s membership expires in ${r.int(1, 7)} days`), k: 'text' }],
    [{ t: T('跑步機 #7 皮帶異音，已報修', 'Treadmill #7 belt noise, ticket filed'), k: 'text' }],
    [{ t: T('會員 ', 'Member '), k: 'text' }, { t: c.club.mem(r), k: 'account' }, { t: T(' 扣款失敗 2 次', ' card declined twice'), k: 'text' }],
  ];
  for (const t of todos) y2 = sentence(cv, t, x2, y2, 13, half, { maxLines: 2, lineH: 20 }) + 4;
  y2 += 10;
  cv.put(T('分館資訊', 'Branch info'), x2, y2, 14, 'text');
  y2 = para(cv, bizAddress(r), 'text', x2, y2 + 24, 13, half, { lineH: 19, maxLines: 2 });
  // 分館市話依指引仍是 phone（只有 0800 免付費專線不算）
  if (r.chance(0.7)) cv.put(fakeLandline(r), x2, y2, 13, 'phone');
  else cv.put(`0800-${r.digits(3)}-${r.digits(3)}`, x2, y2, 13, 'text');
  cv.put(`${T('營業時間', 'Hours')} 06:00–24:00`, x2 + 170, y2, 13, 'text');
}

/** 行銷活動列表＋收件人預覽抽屜。 */
function lCampaigns(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('行銷活動', 'Campaigns'));
  const drawer = c.dev === 'desktop' && r.chance(0.6);
  const dw = drawer ? 340 : 0;
  // 抽屜先畫並保留
  if (drawer) {
    const dx = c.W - dw - 16;
    let y = a.y;
    cv.put(T('收件人預覽', 'Recipient preview'), dx, y, 15, 'text');
    y += 30;
    for (let i = 0; i < 8; i++) {
      cv.put(person(r, c.lang), dx, y, 13, 'pii_value', {}, 110);
      const viaMail = r.chance(0.6);
      cv.put(viaMail ? email(r) : maskedMobile(r), dx + 118, y, 13, viaMail ? 'email' : 'phone', {}, dw - 120);
      y += 26;
    }
    const sender = `${r.pick(['noreply', 'marketing', 'hello'])}@${r.pick(['example.com', 'example.org'])}`;
    cv.put(T('寄件者', 'From'), dx, y + 8, 13, 'label');
    cv.put(sender, dx + 60, y + 8, 13, 'email', { optional: true });
    y += 36;
    sentence(cv, [{ t: T('測試信已寄至 ', 'Test sent to '), k: 'text' }, { t: email(r), k: 'email' }], dx, y, 13, dw, { maxLines: 2, lineH: 19 });
    cv.reserve(dx - 10, a.y - 10, dw + 20, c.H - a.y);
  }
  const rows: Cell[][] = [];
  for (let i = 0; i < 18; i++) {
    rows.push([
      r.pick([T('冬季回流 8 折', 'Winter comeback 20% off'), T('生日月禮', 'Birthday perk'), T('PT 體驗 1 元', 'PT trial $1'), T('舊會員推薦送月費', 'Refer a friend'), T('早鳥年約', 'Early-bird annual'), T('瑜珈新課上線', 'New yoga classes')]),
      r.pick(['SMS', 'Email', 'LINE', 'App Push']),
      r.pick([T('90 天未到店', 'Inactive 90d'), T('30 天內到期', 'Expiring 30d'), T('全體會員', 'All members'), T('體驗課未入會', 'Trial no-join')]),
      withCommas(r.int(80, 9000)),
      `${r.int(5, 70)}%`,
      `${r.pick(['WINTER', 'BDAY', 'PT1', 'YOGA', 'EARLY'])}${r.int(24, 27)}`,
      { t: ntd(r, money(r, 0, 80000, 100)), k: 'other_amount' },
      { t: person(r, c.lang), k: 'pii_value' },
    ]);
  }
  table(cv, a.x, a.y, [
    { h: T('活動名稱', 'Campaign'), w: 190 }, { h: T('管道', 'Channel'), w: 80 }, { h: T('對象', 'Segment'), w: 130 }, { h: T('人數', 'Audience'), w: 80 },
    { h: T('開信率', 'Open'), w: 70 }, { h: T('優惠碼', 'Promo code'), w: 110 }, { h: T('預算', 'Budget'), w: 100 }, { h: T('負責人', 'Owner'), w: 90 },
  ], rows, { f: 13, rowH: 30, header: true, maxY: c.H - 8 });
}

/** 續約追蹤名單。 */
function lRenewals(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('續約追蹤', 'Renewal follow-up'));
  cv.put(T(`30 天內到期 ${r.int(10, 200)} 位`, `${r.int(10, 200)} expiring in 30 days`), a.x, a.y, 14, 'text');
  const notes = (): Cell => {
    const k = r.int(0, 4);
    if (k === 0) return T('已致電，週末回覆', 'Called, will reply on weekend');
    if (k === 1) return { t: `${T('手機改為', 'New mobile')} ${fakeMobile(r)}`, k: 'phone', e: { inline: true } };
    if (k === 2) return { t: `${T('考慮轉讓給', 'May transfer to')} ${person(r, c.lang)}`, k: 'pii_value', e: { inline: true } };
    if (k === 3) return { t: T('膝傷復健中，想先凍結', 'Knee rehab, wants to freeze'), k: 'pii_value' };
    return T('未接', 'No answer');
  };
  const rows: Cell[][] = [];
  for (let i = 0; i < 22; i++) {
    rows.push([
      { t: person(r, c.lang), k: 'pii_value' },
      { t: c.club.mem(r), k: 'account' },
      r.pick(PLANS),
      date(r, 2027),
      `${r.int(0, 30)} ${T('天', 'd')}`,
      { t: ntd(r, money(r, 9000, 32000, 100)), k: 'other_amount' },
      { t: ntd(r, money(r, 0, 5000)), k: 'balance_labeled' },
      notes(),
      { t: person(r, c.lang), k: 'pii_value' },
    ]);
  }
  table(cv, a.x, a.y + 32, [
    { h: T('姓名', 'Name'), w: 100 }, { h: T('會員編號', 'Member No.'), w: 130 }, { h: T('方案', 'Plan'), w: 120 }, { h: T('到期日', 'Expires'), w: 105 },
    { h: T('剩餘', 'Left'), w: 60 }, { h: T('續約價', 'Renewal'), w: 100 }, { h: T('儲值金餘額', 'Stored bal.'), w: 100 }, { h: T('聯繫紀錄', 'Notes'), w: 260 }, { h: T('業務', 'Sales'), w: 90 },
  ], rows, { f: 13, rowH: 30, header: r.chance(0.7), maxY: c.H - 8 });
}

/** 系統稽核日誌（等寬字）。 */
function lAuditLog(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('系統日誌', 'Audit log'));
  let y = a.y;
  const f = c.dev === 'phone' ? 11 : 12;
  for (let i = 0; i < 40; i++) {
    if (y + 20 > c.H - (c.dev === 'phone' ? 84 : 6)) break;
    const ts: Seg = { t: `2026-${dateShort(r).replace('/', '-')} ${hhmm(r)}:${String(r.int(0, 59)).padStart(2, '0')} `, k: 'text' };
    const term: Seg = { t: `[${r.pick(['desk-01', 'desk-02', 'gate-3', 'pos-1', 'api'])}] `, k: 'text' };
    const kind = r.int(0, 7);
    let segs: Seg[];
    if (kind === 0) segs = [ts, term, { t: 'user=', k: 'text' }, { t: staffUser(r), k: 'account' }, { t: ' ip=', k: 'text' }, { t: `10.${r.int(0, 20)}.${r.int(0, 255)}.${r.int(1, 254)}`, k: 'account' }, { t: ' LOGIN ok', k: 'text' }];
    else if (kind === 1) segs = [ts, term, { t: 'CHECKIN member=', k: 'text' }, { t: c.club.mem(r), k: 'account' }, { t: ` gate=${r.int(1, 4)}`, k: 'text' }];
    else if (kind === 2) segs = [ts, term, { t: 'PAY card=', k: 'text' }, { t: `****${r.digits(4)}`, k: 'card' }, { t: ` amt=${withCommas(money(r, 100, 30000))} auth=${r.digits(6)}`, k: 'text' }];
    else if (kind === 3) segs = [ts, term, { t: `LOCKER ${locker(r)} pin reset -> `, k: 'text' }, { t: r.digits(4), k: 'password' }];
    else if (kind === 4) segs = [ts, term, { t: `SYNC classes ok rows=${r.int(10, 400)}`, k: 'text' }];
    else if (kind === 5) segs = [ts, term, { t: 'PROFILE_EDIT name=', k: 'text' }, { t: person(r, c.lang), k: 'pii_value' }, { t: ' field=mobile', k: 'text' }];
    else if (kind === 6) segs = [ts, term, { t: `BOOKING BK${r.digits(8)} cancelled by `, k: 'text' }, { t: staffUser(r), k: 'account' }];
    else segs = [ts, term, { t: `REFUND R${r.digits(9)} amt=${withCommas(money(r, 100, 9000))} status=done`, k: 'text' }];
    y = sentence(cv, segs, a.x, y, f, a.w, { lineH: Math.round(f * 1.6), maxLines: c.dev === 'phone' ? 2 : 1 });
  }
}

/** 員工群組對話／交接（手機）。 */
function lChat(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T(`${c.branch} 櫃台群組`, `${c.branch} desk team`));
  let y = a.y;
  const msgs = (): Seg[] => {
    const k = r.int(0, 6);
    if (k === 0) return [{ t: person(r, c.lang), k: 'pii_value' }, { t: T(' 明天 10 點會來補簽合約，手機 ', ' will come at 10 tomorrow to sign, mobile '), k: 'text' }, { t: fakeMobile(r), k: 'phone' }];
    if (k === 1) return [{ t: T('B 區飲水機壞了，已報修', 'Water fountain in zone B broken, ticket filed'), k: 'text' }];
    if (k === 2) return [{ t: T(`置物櫃 ${locker(r)} 密碼已重設為 `, `Locker ${locker(r)} code reset to `), k: 'text' }, { t: r.digits(4), k: 'password' }];
    if (k === 3) return [{ t: T('會員 ', 'Member '), k: 'text' }, { t: c.club.mem(r), k: 'account' }, { t: T(' 說刷卡進不去，幫忙看一下', " can't get through the gate"), k: 'text' }];
    if (k === 4) return [{ t: person(r, c.lang), k: 'pii_value' }, { t: T(' 深蹲時腰閃到，已冰敷，家人來接', ' tweaked back on squats, iced, family picking up'), k: 'text' }];
    if (k === 5) return [{ t: T(`今晚 ${r.pick(CLASS_NAMES)} 改到 ${r.pick(STUDIOS)}`, `Tonight's ${r.pick(CLASS_NAMES)} moved to ${r.pick(STUDIOS)}`), k: 'text' }];
    return [{ t: T('交接：收銀短少 ', 'Handover: till short by '), k: 'text' }, { t: ntd(r, money(r, 10, 900)), k: 'other_amount' }, { t: T('，明早再點一次', ', recount tomorrow'), k: 'text' }];
  };
  const n = r.int(5, 10);
  for (let i = 0; i < n; i++) {
    if (y + 60 > a.y + a.h) break;
    const mine = r.chance(0.3);
    const bx = mine ? a.x + 50 : a.x;
    const bw = a.w - 50;
    if (!mine) {
      cv.put(person(r, c.lang), bx, y, 12, 'pii_value', {}, 140);
      cv.put(hhmm(r), bx + 150, y, 11, 'text');
      y += 18;
    }
    y = sentence(cv, msgs(), bx + 10, y + 4, 14, bw - 20, { lineH: 20, maxLines: 3 }) + 12;
  }
  cv.put(T('輸入訊息…', 'Message…'), a.x + 10, a.y + a.h - 10, 14, 'placeholder');
}

/** 攀岩館入場檢核（免責聲明與確保認證）。 */
function lClimbCheck(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('入場檢核', 'Climber check'));
  let y = a.y;
  cv.put(person(r, c.lang), a.x, y, 22, 'pii_value', {}, a.w);
  y += 34;
  // 會員編號→account；單次票號指向一筆交易→text
  if (r.chance(0.6)) cv.put(c.club.mem(r), a.x, y, 14, 'account');
  else cv.put(`${T('單次票', 'Day pass')} #${r.digits(5)}`, a.x, y, 14, 'text');
  y += 30;
  const minor = r.chance(0.35);
  const pairs: KV[] = [
    [T('免責聲明', 'Waiver'), `${T('已簽署', 'Signed')} ${date(r)}`, 'text'],
    [T('確保認證', 'Belay cert'), r.pick([T('上方確保 ✓', 'Top-rope ✓'), T('先鋒確保 ✓', 'Lead ✓'), T('未認證', 'None')]), 'text'],
    [T('確保證號', 'Belay card No.'), `BC-${r.int(2023, 2026)}-${r.digits(4)}`, 'account'],
    [T('生日', 'Birthday'), fakeBirthday(r), 'pii_value'],
  ];
  if (minor) {
    pairs.push([T('監護人', 'Guardian'), person(r, c.lang), 'pii_value']);
    pairs.push([T('監護人電話', 'Guardian phone'), fakeMobile(r), 'phone']);
  }
  pairs.push([T('租借', 'Rental'), r.pick([T('攀岩鞋 40、吊帶 S', 'Shoes 40, harness S'), T('無', 'None'), T('粉袋', 'Chalk bag')]), 'text']);
  pairs.push([T('入場費', 'Entry fee'), ntd(r, r.pick([350, 400, 450, 500])), 'other_amount']);
  y = kvList(c, a.x, y, Math.min(a.w, 560), pairs, { f: 15, style: r.pick<'side' | 'below'>(['side', 'below']), labelW: 120 });
  cv.put(T('允許入場', 'Allow entry'), a.x, y + 10, 16, 'text');
  cv.put(T('需先上安全課', 'Needs safety class'), a.x + 140, y + 10, 16, 'text');
}

/** 門禁閘門設備管理。 */
function lDevices(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('門禁設備', 'Access devices'));
  const mac = (): string => {
    const hx = (): string => r.int(0, 255).toString(16).padStart(2, '0');
    const sep = r.pick([':', '-']);
    return [hx(), hx(), hx(), hx(), hx(), hx()].join(sep);
  };
  const rows: Cell[][] = [];
  for (let i = 0; i < r.int(4, 8); i++) {
    rows.push([
      `${T('閘門', 'Gate')} ${i + 1}`,
      r.pick([T('大廳', 'Lobby'), T('更衣室', 'Locker room'), T('員工通道', 'Staff door'), T('攀岩區', 'Climbing hall')]),
      { t: `192.168.${r.int(0, 9)}.${r.int(2, 254)}`, k: 'account' },
      { t: mac(), k: 'account' },
      { t: `SN${r.digits(10)}`, k: 'account' },
      `v${r.int(1, 4)}.${r.int(0, 9)}.${r.int(0, 20)}`,
      r.pick([T('在線', 'Online'), T('離線', 'Offline')]),
    ]);
  }
  let y = table(cv, a.x, a.y, [
    { h: T('名稱', 'Name'), w: 90 }, { h: T('位置', 'Location'), w: 110 }, { h: 'IP', w: 140 }, { h: 'MAC', w: 170 }, { h: T('序號', 'S/N'), w: 140 }, { h: T('韌體', 'Firmware'), w: 90 }, { h: T('狀態', 'Status'), w: 80 },
  ], rows, { f: 13, rowH: 30, header: true });
  y += 16;
  cv.put(T('最近刷卡', 'Recent swipes'), a.x, y, 14, 'text');
  y += 28;
  const sw: Cell[][] = [];
  for (let i = 0; i < 14; i++) {
    sw.push([
      `${hhmm(r)}:${String(r.int(0, 59)).padStart(2, '0')}`,
      `${T('閘門', 'Gate')} ${r.int(1, 6)}`,
      { t: accessCard(r), k: 'account' },
      { t: person(r, c.lang), k: 'pii_value' },
      r.pick([T('通過', 'OK'), T('拒絕：會籍到期', 'Denied: expired'), T('通過', 'OK'), T('拒絕：非營業時間', 'Denied: hours')]),
    ]);
  }
  table(cv, a.x, y, [{ h: T('時間', 'Time'), w: 90 }, { h: T('閘門', 'Gate'), w: 80 }, { h: T('卡號', 'Card'), w: 150 }, { h: T('持卡人', 'Holder'), w: 120 }, { h: T('結果', 'Result'), w: 180 }], sw, { f: 13, rowH: 28, header: r.chance(0.7), maxY: c.H - 8 });
}

/** 會籍方案設定（幾乎沒有個資）。 */
function lPlans(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('方案與價格', 'Plans & pricing'));
  const per = c.dev === 'phone' ? 1 : c.dev === 'tablet' ? 2 : 3;
  const cw = Math.floor(a.w / per);
  const n = per === 1 ? 3 : per * 2;
  for (let i = 0; i < n; i++) {
    const x = a.x + (i % per) * cw;
    let y = a.y + Math.floor(i / per) * 250;
    if (y + 200 > c.H) break;
    cv.put(r.pick(PLANS), x, y, 17, 'text', {}, cw - 20);
    y += 28;
    cv.put(ntd(r, money(r, 399, 32000, 1)), x, y, 22, 'other_amount', {}, cw - 20);
    cv.put(r.pick([T('/月', '/mo'), T('/年', '/yr'), T('/堂', '/class')]), x + 150, y + 6, 13, 'text');
    y += 36;
    for (const perk of [T('全分館通用', 'All branches'), T(`每月凍結 ${r.int(0, 3)} 次`, `${r.int(0, 3)} freezes / yr`), T(`團課 ${r.pick(['無限', '8 堂', '4 堂'])}`, `Classes: ${r.pick(['unlimited', '8', '4'])}`), T('免費毛巾', 'Free towel')]) {
      cv.put(`· ${perk}`, x, y, 13, 'text', {}, cw - 20);
      y += 22;
    }
    cv.put(`${T('使用中會員', 'Active')} ${withCommas(r.int(0, 4000))}`, x, y + 4, 12, 'text');
    y += 26;
    if (r.chance(0.4)) cv.put(`${T('建立者', 'Created by')} ${person(r, c.lang)}`, x, y, 12, 'pii_value', { inline: true }, cw - 20);
    else cv.put(`${T('更新於', 'Updated')} ${date(r)}`, x, y, 12, 'text');
  }
}

/** 櫃台 POS 結帳（以儲值金付款）。 */
function lPos(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('櫃台結帳', 'Front desk POS'));
  const gridW = c.dev === 'phone' ? a.w : Math.floor(a.w * 0.55);
  const products = [T('高蛋白飲', 'Protein shake'), T('能量棒', 'Energy bar'), T('礦泉水', 'Water'), T('運動毛巾', 'Sports towel'), T('止滑手套', 'Grip gloves'), T('粉球', 'Chalk ball'), T('瑜珈襪', 'Yoga socks'), T('單次入場', 'Drop-in'), T('體驗課', 'Trial class')];
  const tile = 130;
  const per = Math.max(2, Math.floor(gridW / tile));
  let y = a.y;
  const nP = c.dev === 'phone' ? 4 : 9;
  for (let i = 0; i < nP; i++) {
    const x = a.x + (i % per) * tile;
    const yy = y + Math.floor(i / per) * 62;
    cv.put(products[i] ?? '', x, yy, 13, 'text', {}, tile - 10);
    cv.put(ntd(r, money(r, 20, 800)), x, yy + 20, 13, 'other_amount', {}, tile - 10);
  }
  y += Math.ceil(nP / per) * 62 + 10;
  const px = c.dev === 'phone' ? a.x : a.x + gridW + 24;
  const pw = c.dev === 'phone' ? a.w : a.w - gridW - 24;
  let py = c.dev === 'phone' ? y : a.y;
  if (r.chance(0.5)) {
    // 會員錢包卡片：只有錢包名稱、沒有說明數字是什麼 → balance_unlabeled（v3.3 第 6 條）
    cv.icon(px, py, 28, 28);
    cv.put(`${c.club.short} Wallet`, px + 38, py + 4, 13, 'text');
    cv.put(ntd(r, money(r, 0, 20000)), px + 38, py + 24, 22, 'balance_unlabeled');
    py += 64;
  }
  cv.put(person(r, c.lang), px, py, 16, 'pii_value', {}, pw - 130);
  cv.put(c.club.mem(r), px + Math.min(140, pw - 120), py + 2, 13, 'account');
  py += 32;
  let sum = 0;
  for (let i = 0; i < r.int(1, 4); i++) {
    const q = r.int(1, 3);
    const p = money(r, 20, 600);
    sum += q * p;
    cv.put(`${r.pick(products)} ×${q}`, px, py, 13, 'text', {}, pw - 100);
    cv.put(withCommas(q * p), px + pw - 80, py, 13, 'other_amount');
    py += 24;
  }
  const bal = money(r, sum, sum + 8000);
  py = kvList(c, px, py + 6, pw, [
    [T('合計', 'Total'), ntd(r, sum), 'other_amount'],
    [T('付款方式', 'Pay with'), T('儲值金', 'Stored value'), 'text'],
    [T('儲值金餘額', 'Balance'), ntd(r, bal), 'balance_labeled'],
    [T('扣款後餘額', 'After payment'), ntd(r, bal - sum), 'balance_labeled'],
    [T('本次獲得點數', 'Points earned'), `+${Math.floor(sum / 100)}`, 'other_amount'],
    [T('累計點數', 'Total points'), withCommas(r.int(0, 20000)), 'balance_labeled'],
  ], { f: 14, style: 'side', labelW: 120, rowH: 26 });
  cv.put(T('確認結帳', 'Charge'), px, py + 8, 16, 'text');
}

/** 員工手機鎖定畫面的多張通知。 */
function lStaffNotifs(c: Ctx): void {
  const { cv, r, T } = c;
  cv.put(hhmm(r, 6, 23), Math.floor(c.W / 2) - 60, 90, 48, 'text');
  cv.put(`${dateShort(r)} ${r.pick([T('星期二', 'Tue'), T('星期五', 'Fri'), T('星期日', 'Sun')])}`, Math.floor(c.W / 2) - 50, 160, 15, 'text');
  let y = 210;
  const n = r.int(3, 5);
  for (let i = 0; i < n; i++) {
    if (y + 110 > c.H - 60) break;
    const k = r.int(0, 4);
    let title: Seg[];
    let body: Seg[];
    if (k === 0) {
      title = [{ t: T('新的 PT 預約', 'New PT booking'), k: 'text' }];
      body = [{ t: person(r, c.lang), k: 'pii_value' }, { t: T(` 預約 ${dateShort(r)} ${hhmm(r)} PT 60′`, ` booked ${dateShort(r)} ${hhmm(r)} PT 60′`), k: 'text' }];
    } else if (k === 1) {
      title = [{ t: T('訪客通行碼已發送', 'Guest code sent'), k: 'text' }];
      body = [{ t: T('通行碼 ', 'Code '), k: 'text' }, { t: `${r.digits(3)} ${r.digits(3)}`, k: 'password' }, { t: T('，限今日使用', ', valid today'), k: 'text' }];
    } else if (k === 2) {
      title = [{ t: T('扣款失敗', 'Payment failed'), k: 'text' }];
      body = [{ t: T('會員 ', 'Member '), k: 'text' }, { t: c.club.mem(r), k: 'account' }, { t: T(' 的信用卡扣款失敗', ' card was declined'), k: 'text' }];
    } else if (k === 3) {
      title = [{ t: T('課程異動', 'Class change'), k: 'text' }];
      body = [{ t: T(`${hhmm(r)} ${r.pick(CLASS_NAMES)} 改由 `, `${hhmm(r)} ${r.pick(CLASS_NAMES)} now taught by `), k: 'text' }, { t: coachName(r, c.lang), k: 'pii_value' }];
    } else {
      title = [{ t: T('系統登入驗證', 'Sign-in code'), k: 'text' }];
      body = [{ t: T('您的驗證碼是 ', 'Your code is '), k: 'text' }, { t: r.digits(6), k: 'password' }, { t: T('，5 分鐘內有效', ', valid 5 minutes'), k: 'text' }];
    }
    y = notifCard(c, 12, y, c.W - 24, title, body) + 10;
  }
  cv.icon(30, c.H - 70, 40, 40);
  cv.icon(c.W - 70, c.H - 70, 40, 40);
}

/** 新增／編輯團課（作業資料表單，不是個資填寫頁）。 */
function lClassEdit(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('編輯課程', 'Edit class'));
  const two = c.dev !== 'phone';
  const fw = two ? Math.floor((Math.min(a.w, 860) - 24) / 2) : a.w;
  // 表單欄位值依自己的類別標（v3.3 §1：只填作業資料的表單不算個資填寫頁）
  const fields: Array<[string, string, TruthKind]> = [
    [T('課程名稱', 'Class name'), r.pick(CLASS_NAMES), 'text'],
    [T('課程代碼', 'Class code'), classCode(r), 'text'],
    [T('授課教練', 'Instructor'), `${coachName(r, c.lang)} ▾`, 'pii_value'],
    [T('代課教練', 'Substitute'), `${coachName(r, c.lang)} ▾`, 'pii_value'],
    [T('教室', 'Studio'), `${r.pick(STUDIOS)} ▾`, 'text'],
    [T('名額', 'Capacity'), `${r.int(8, 40)}`, 'text'],
    [T('時段', 'Time slot'), `${r.pick([T('每週二', 'Tue'), T('每週四', 'Thu'), T('每週六', 'Sat')])} ${hhmm(r)}–${hhmm(r)}`, 'text'],
    [T('單堂價格（非會員）', 'Drop-in price'), ntd(r, money(r, 250, 800)), 'other_amount'],
    [T('開放預約', 'Booking opens'), T('開課前 7 天', '7 days before'), 'text'],
    [T('取消期限', 'Cancel by'), T('開課前 2 小時', '2 hours before'), 'text'],
  ];
  let y = a.y;
  let rowMax = y;
  fields.forEach(([lb, v, k], i) => {
    const col = two ? i % 2 : 0;
    const x = a.x + col * (fw + 24);
    cv.put(lb, x, y, 13, 'label', {}, fw);
    cv.put(v, x + 8, y + 26, 14, k, {}, fw - 16);
    rowMax = Math.max(rowMax, y + 62);
    if (!two || col === 1 || i === fields.length - 1) y = rowMax;
  });
  cv.put(T('課程說明', 'Description'), a.x, y, 13, 'label');
  y = para(cv, T('適合初學者，請自備毛巾與水壺。孕婦及有心血管疾病者請先諮詢教練。', 'Beginner friendly; bring a towel and water. Consult the coach first if pregnant or with heart conditions.'), 'text', a.x + 8, y + 26, 14, two ? fw * 2 + 8 : a.w - 16, { lineH: 20, maxLines: 3 });
  y += 12;
  cv.put(`${T('最後修改', 'Last edited by')} ${staffUser(r)} · ${date(r)}`, a.x, y, 12, 'account', { inline: true }, a.w);
  y += 30;
  cv.put(T('取消', 'Cancel'), a.x, y, 15, 'text');
  cv.put(T('儲存', 'Save'), a.x + 90, y, 15, 'text');
}

/** 體驗課與潛在客戶名單（業務追蹤）。 */
function lTrialLeads(c: Ctx): void {
  const { cv, r, T } = c;
  const a = shell(c, T('體驗課名單', 'Trial leads'));
  cv.put(T(`本週體驗 ${r.int(5, 60)} 人 · 成交 ${r.int(0, 20)}`, `${r.int(5, 60)} trials this week · ${r.int(0, 20)} joined`), a.x, a.y, 14, 'text');
  const narrow = c.dev === 'phone';
  if (narrow) {
    let y = a.y + 34;
    for (let i = 0; i < 8; i++) {
      if (y + 76 > c.H - 84) break;
      cv.put(person(r, c.lang), a.x, y, 15, 'pii_value', {}, a.w - 100);
      cv.put(r.pick([T('待聯繫', 'To call'), T('已成交', 'Joined'), T('考慮中', 'Thinking')]), a.x + a.w - 80, y, 12, 'text');
      cv.put(phoneAny(r), a.x, y + 22, 13, 'phone');
      cv.put(`LINE: ${r.pick(['amy', 'ken', 'mei', 'leo', 'ivy'])}${r.pick(['_', '.', ''])}${r.pick(['fit', 'run', 'yoga', 'tw'])}${r.digits(r.int(0, 4))}`, a.x, y + 42, 13, 'account', { inline: true }, a.w);
      y += 72;
    }
    return;
  }
  const rows: Cell[][] = [];
  for (let i = 0; i < 22; i++) {
    rows.push([
      dateShort(r),
      { t: person(r, c.lang), k: 'pii_value' },
      { t: phoneAny(r), k: 'phone' },
      { t: `${r.pick(['amy', 'ken', 'mei', 'leo', 'ivy', 'sean'])}${r.pick(['_', '.', ''])}${r.pick(['fit', 'run', 'yoga', 'tw'])}${r.digits(r.int(0, 4))}`, k: 'account' },
      r.pick(['Instagram', 'Google', T('朋友介紹', 'Referral'), T('路過', 'Walk-in'), 'Facebook']),
      r.pick([T('減脂', 'Fat loss'), T('增肌', 'Muscle'), T('瑜珈', 'Yoga'), T('攀岩', 'Climbing'), T('產後恢復', 'Postnatal')]),
      { t: coachName(r, c.lang), k: 'pii_value' },
      r.pick([T('待聯繫', 'To call'), T('已成交', 'Joined'), T('考慮中', 'Thinking'), T('未出席', 'No-show')]),
    ]);
  }
  table(cv, a.x, a.y + 32, [
    { h: T('日期', 'Date'), w: 70 }, { h: T('姓名', 'Name'), w: 110 }, { h: T('手機', 'Mobile'), w: 150 }, { h: 'LINE ID', w: 140 },
    { h: T('來源', 'Source'), w: 100 }, { h: T('興趣', 'Interest'), w: 100 }, { h: T('負責教練', 'Coach'), w: 110 }, { h: T('狀態', 'Status'), w: 90 },
  ], rows, { f: 13, rowH: 30, header: r.chance(0.7), maxY: c.H - 8 });
}

// ======================================================================
// 註冊表與主函式
// ======================================================================
type LayoutSpec = { name: string; devs: Dev[]; fn: (c: Ctx) => void };

const LAYOUTS: LayoutSpec[] = [
  { name: 'z11_member_roster', devs: ['desktop', 'desktop', 'tablet'], fn: lRoster },
  { name: 'z11_member_profile', devs: ['desktop', 'tablet', 'phone'], fn: lMemberProfile },
  { name: 'z11_checkin_desk', devs: ['desktop', 'tablet', 'tablet'], fn: lCheckin },
  { name: 'z11_class_timetable', devs: ['desktop', 'tablet', 'phone'], fn: lTimetable },
  { name: 'z11_class_booking_list', devs: ['tablet', 'phone', 'desktop'], fn: lBookingList },
  { name: 'z11_waitlist_phone', devs: ['phone'], fn: lWaitlist },
  { name: 'z11_pt_session_booking', devs: ['desktop', 'tablet'], fn: lPtBooking },
  { name: 'z11_coach_schedule_phone', devs: ['phone'], fn: lCoachSchedule },
  { name: 'z11_locker_assignment', devs: ['tablet', 'desktop', 'phone'], fn: lLockers },
  { name: 'z11_rental_log', devs: ['desktop', 'tablet', 'phone'], fn: lRentals },
  { name: 'z11_membership_invoice', devs: ['desktop', 'tablet'], fn: lInvoice },
  { name: 'z11_payment_records', devs: ['desktop', 'desktop', 'tablet'], fn: lPayments },
  { name: 'z11_freeze_transfer_list', devs: ['desktop', 'tablet', 'phone'], fn: lFreezeList },
  { name: 'z11_freeze_request_form', devs: ['desktop', 'tablet', 'phone'], fn: lFreezeForm },
  { name: 'z11_guest_pass', devs: ['desktop', 'tablet', 'phone'], fn: lGuestPass },
  { name: 'z11_new_member_form', devs: ['tablet', 'desktop', 'phone'], fn: lNewMember },
  { name: 'z11_body_composition', devs: ['tablet', 'desktop', 'phone'], fn: lBodyComp },
  { name: 'z11_incident_report', devs: ['desktop', 'tablet', 'phone'], fn: lIncident },
  { name: 'z11_staff_shift_board', devs: ['desktop', 'tablet', 'phone'], fn: lShiftBoard },
  { name: 'z11_branch_dashboard', devs: ['desktop', 'tablet', 'phone'], fn: lDashboard },
  { name: 'z11_campaign_list', devs: ['desktop', 'desktop', 'tablet'], fn: lCampaigns },
  { name: 'z11_renewal_followup', devs: ['desktop', 'tablet'], fn: lRenewals },
  { name: 'z11_audit_log', devs: ['desktop', 'tablet', 'phone'], fn: lAuditLog },
  { name: 'z11_staff_chat', devs: ['phone'], fn: lChat },
  { name: 'z11_climbing_entry_check', devs: ['tablet', 'phone'], fn: lClimbCheck },
  { name: 'z11_access_devices', devs: ['desktop', 'tablet'], fn: lDevices },
  { name: 'z11_plans_pricing', devs: ['desktop', 'tablet', 'phone'], fn: lPlans },
  { name: 'z11_pos_checkout', devs: ['tablet', 'desktop', 'phone'], fn: lPos },
  { name: 'z11_staff_lockscreen_notifs', devs: ['phone'], fn: lStaffNotifs },
  { name: 'z11_class_edit_form', devs: ['desktop', 'tablet', 'phone'], fn: lClassEdit },
  { name: 'z11_trial_leads', devs: ['desktop', 'tablet', 'phone'], fn: lTrialLeads },
];

const SIZES: Record<Dev, Array<[number, number]>> = {
  phone: [[390, 844], [375, 812], [412, 915], [360, 780]],
  tablet: [[834, 1194], [1194, 834], [820, 1180], [1024, 768]],
  desktop: [[1440, 900], [1366, 768], [1280, 800], [1536, 864], [1920, 1080]],
};

function mixSeed(seed: number, i: number): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = (h ^ Math.imul((i + 0x632be5ab) >>> 0, 0xc2b2ae35)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0x27d4eb2f) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h || 1;
}

export const Z11_LAYOUT_NAMES: readonly string[] = LAYOUTS.map((l) => l.name);

export function generateTrainZ11(seed: number, count: number): Scene[] {
  const out: Scene[] = [];
  const n = LAYOUTS.length;
  for (let i = 0; i < count; i++) {
    const spec = LAYOUTS[(((i + seed) % n) + n) % n] as LayoutSpec;
    const r = new Rng(mixSeed(seed, i));
    const dev = r.pick(spec.devs);
    const [W, H] = r.pick(SIZES[dev]);
    const lang = r.pick<Lang>(['zh', 'zh', 'zh', 'mix', 'mix', 'en']);
    const id = `z11-${seed}-${i}-${spec.name}`;
    const cv = new Canvas(r, id, W, H);
    const langT = lang;
    // 混合語系：同一個字串在同一個場景裡固定用同一種語言（像真實系統的半翻譯介面）
    const mixMemo = new Map<string, boolean>();
    const pickZh = (zh: string): boolean => {
      const m = mixMemo.get(zh);
      if (m !== undefined) return m;
      const v = r.chance(0.55);
      mixMemo.set(zh, v);
      return v;
    };
    const c: Ctx = {
      r,
      cv,
      lang,
      dev,
      W,
      H,
      club: r.pick(CLUBS),
      branch: r.pick(BRANCHES),
      pii: false,
      T: (zh: string, en: string) => (langT === 'zh' ? zh : langT === 'en' ? en : pickZh(zh) ? zh : en),
    };
    spec.fn(c);
    const p = r.pick([0, 0, 0.03, 0.05, 0.08, 0.12]);
    if (p > 0) ocrNoise(r, cv.b.boxes, p);
    out.push({
      id,
      layout: spec.name,
      split: 'holdout',
      width: W,
      height: H,
      ctx: { frameWidth: W, frameHeight: H, locale: lang === 'en' ? 'en-US' : 'zh-TW' },
      boxes: cv.b.boxes,
      truth: cv.b.truth,
      icons: cv.b.icons,
      isPiiForm: c.pii,
    });
  }
  return out;
}
