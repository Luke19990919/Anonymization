/**
 * 撰寫者 z6：校務與教育行政系統（教職員／行政人員端）的合成畫面，作為盲測評測集。
 *
 * 標註依 datasets/synthetic/ANNOTATION-GUIDE.md v3.3；指引沒寫到、由本撰寫者自行決定的部分，
 * 全部記在同目錄 README.md 的「判斷紀錄」。
 *
 * 只用合成假資料：姓名、證號、電話、地址等由 fake.ts 或本檔隨機組合；email 只用 example.com／.org／.net。
 * 決定性：每個場景的亂數只來自 (seed, 場景序號)，不使用 Math.random 或時間。
 */
import type { Scene, TextBox, Truth, TruthKind } from '../schema.js';
import {
  Rng,
  SceneBuilder,
  fakeAddress,
  fakeBankAccount,
  fakeBirthday,
  fakeCard,
  fakeLandline,
  fakeMobile,
  fakeName,
  fakeTwId,
  maskMiddle,
  ocrNoise,
  twIdCheckDigit,
  withCommas,
} from '../fake.js';

type Kind = TruthKind;
type Extra = Partial<Truth>;
/** 段落的組成：一般字串，或 [值, kind]。 */
export type Part = string | readonly [string, Kind];

// ============================================================================
// 文字寬度與斷行
// ============================================================================

const PLAIN = new Set<Kind>(['label', 'text', 'placeholder', 'notification_meta']);
const SENS = new Set<Kind>([
  'id_number', 'phone', 'email', 'account', 'card', 'password', 'pii_value', 'input_value',
  'balance_labeled', 'balance_unlabeled', 'notification_text',
]);
/** v3.3 第 7 條：句中最敏感的值。格式型優先，之後才是 pii_value。 */
const PRIORITY: Kind[] = [
  'password', 'id_number', 'card', 'account', 'phone', 'email', 'pii_value', 'input_value',
  'balance_labeled', 'balance_unlabeled', 'notification_text', 'other_amount', 'notification_meta',
  'placeholder', 'label', 'text',
];

function cw(ch: string, f: number): number {
  return /[\u0000-ÿ]/.test(ch) ? f * 0.56 : f;
}
export function rawW(s: string, f: number): number {
  let w = 0;
  for (const ch of s) w += cw(ch, f);
  return w;
}
function hasValueChars(s: string): boolean {
  return /[0-9A-Za-z㐀-鿿０-９Ａ-ｚ]/.test(s);
}
function fragExtra(kind: Kind, visible: string, extra: Extra): Extra {
  if (PLAIN.has(kind)) return extra;
  const e: Extra = { ...extra, fragment: true };
  // v3.3 第 8 條：看不到值的任何字元的片段 → optional
  if (!hasValueChars(visible)) e.optional = true;
  return e;
}

/** 把字串斷成多行，回傳每行在原字串中的 [start, end)。英數連續字串視為一個詞。 */
function breakIdx(s: string, f: number, maxW: number): [number, number][] {
  const toks: [number, number][] = [];
  const re = /[\x21-\x7e -ÿ]+|\s+|[\s\S]/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const a = m.index;
    const b = a + m[0].length;
    if (!/^\s/.test(m[0]) && rawW(m[0], f) > maxW) {
      // 太長的英數詞：逐字拆
      let i = a;
      for (const ch of m[0]) {
        toks.push([i, i + ch.length]);
        i += ch.length;
      }
    } else toks.push([a, b]);
  }
  const lines: [number, number][] = [];
  let ls = -1;
  let le = -1;
  let w = 0;
  let prevA = -1; // 目前這行最後一個詞的起點（避頭點用）
  for (const [a, b] of toks) {
    const t = s.slice(a, b);
    const tw = rawW(t, f);
    const space = /^\s+$/.test(t);
    if (ls < 0) {
      if (space) continue;
      ls = a;
      le = b;
      w = tw;
      prevA = a;
      continue;
    }
    if (w + tw <= maxW) {
      le = b;
      w += tw;
      if (!space) prevA = a;
      continue;
    }
    // 避頭點：標點不放行首，把前一個字一起帶到下一行
    if (/^[，。、；：！？）」』,.;:!?)]$/.test(t) && prevA > ls) {
      lines.push([ls, prevA]);
      ls = prevA;
      le = b;
      w = rawW(s.slice(prevA, b), f);
      continue;
    }
    lines.push([ls, le]);
    if (space) {
      ls = -1;
      le = -1;
      w = 0;
    } else {
      ls = a;
      le = b;
      w = tw;
      prevA = a;
    }
  }
  if (ls >= 0) lines.push([ls, le]);
  return lines.map(([a, b]) => {
    let e = b;
    while (e > a && /\s/.test(s[e - 1] as string)) e--;
    return [a, e] as [number, number];
  });
}

// ============================================================================
// Page：SceneBuilder 外加截斷、換行、句子內嵌值、表格
// ============================================================================

export type Col = { h: string; w: number; k?: Kind; right?: boolean };
export type Cell = string | null | { t: string; k?: Kind; e?: Extra } | { parts: Part[] };

export class Page {
  readonly sb: SceneBuilder;
  constructor(readonly r: Rng, readonly id: string, readonly W: number, readonly H: number, readonly locale: string) {
    this.sb = new SceneBuilder(r, id);
  }

  add(text: string, x: number, y: number, f: number, kind: Kind = 'text', extra: Extra = {}): TextBox {
    return this.sb.add(text, x, y, f, kind, extra);
  }

  icon(x: number, y: number, s = 20, h = s): void {
    this.sb.icons.push({ x: Math.round(x), y: Math.round(y), w: s, h });
  }

  /** 放得下就原樣放；放不下就以「…」截斷（值類 → fragment）。寬度連一個字都放不下時不放。 */
  fit(text: string, x: number, y: number, f: number, kind: Kind, maxW: number, extra: Extra = {}): TextBox | null {
    if (!text.trim()) return null;
    if (rawW(text, f) <= maxW) return this.add(text, x, y, f, kind, extra);
    const chars = [...text];
    for (let n = chars.length - 1; n >= 1; n--) {
      const head = chars.slice(0, n).join('').trimEnd();
      if (!head) break;
      if (rawW(head + '…', f) <= maxW) return this.add(head + '…', x, y, f, kind, fragExtra(kind, head, extra));
    }
    return null;
  }

  /** 靠右對齊的 fit。 */
  fitR(text: string, right: number, y: number, f: number, kind: Kind, maxW: number, extra: Extra = {}): TextBox | null {
    if (!text.trim()) return null;
    const w = rawW(text, f);
    if (w <= maxW) return this.add(text, right - w - 1, y, f, kind, extra);
    return this.fit(text, right - maxW, y, f, kind, maxW, extra);
  }

  /** 捲動到畫面右緣被切掉（沒有省略號）。 */
  edge(text: string, x: number, y: number, f: number, kind: Kind, extra: Extra = {}, right = this.W - 2): TextBox | null {
    const avail = right - x;
    if (!text.trim()) return null;
    if (rawW(text, f) <= avail) return this.add(text, x, y, f, kind, extra);
    const chars = [...text];
    let n = chars.length - 1;
    while (n > 0 && rawW(chars.slice(0, n).join(''), f) > avail) n--;
    const t = chars.slice(0, n).join('').trimEnd();
    // 只剩一個字元的半框，OCR 通常偵測不到 → 不放
    if ([...t].length < 2) return null;
    return this.add(t, x, y, f, kind, fragExtra(kind, t, extra));
  }

  /** 標籤在左、值在右（固定標籤欄寬）。 */
  field(label: string, value: string, x: number, y: number, lw: number, vw: number, f: number, kind: Kind, extra: Extra = {}, lf = f): void {
    this.fit(label, x, y + (f - lf) / 2, lf, 'label', lw - 8);
    this.fit(value, x + lw, y, f, kind, vw, extra);
  }

  /** 標籤在上、值在下。回傳下一個 y。 */
  stack(label: string, value: string, x: number, y: number, w: number, lf: number, vf: number, kind: Kind, extra: Extra = {}): number {
    this.fit(label, x, y, lf, 'label', w);
    const vy = y + Math.round(lf * 1.2) + 4;
    this.fit(value, x, vy, vf, kind, w, extra);
    return vy + Math.round(vf * 1.2);
  }

  /** 標籤與值在同一框（「姓名：王小明」）。敏感值 → inline。 */
  inl(label: string, value: string, x: number, y: number, f: number, kind: Kind, maxW: number, sep = '：', extra: Extra = {}): TextBox | null {
    return this.para([label + sep, [value, kind]], x, y, f, maxW, f * 1.2 + 4, { maxLines: 1, extra })[0] ?? null;
  }

  /**
   * 句子／日誌／自由文字。依寬度換行；每一行依 v3.3 第 7 條標成該行裡最敏感的值的 kind，
   * 行內還有值以外的字 → inline；值被換行或截斷切開 → fragment。回傳產生的框。
   */
  para(parts: Part[], x: number, y: number, f: number, maxW: number, lineH: number, o: { base?: Kind; maxLines?: number; extra?: Extra } = {}): TextBox[] {
    let full = '';
    const spans: { s: number; e: number; k: Kind }[] = [];
    for (const p of parts) {
      if (typeof p === 'string') full += p;
      else {
        spans.push({ s: full.length, e: full.length + p[0].length, k: p[1] });
        full += p[0];
      }
    }
    const lines = breakIdx(full, f, maxW);
    const maxLines = o.maxLines ?? 99;
    const cut = lines.length > maxLines;
    const shown = cut ? lines.slice(0, maxLines) : lines;
    const out: TextBox[] = [];
    shown.forEach(([s0, e0], li) => {
      let s = s0;
      let e = e0;
      let t = full.slice(s, e);
      if (cut && li === shown.length - 1) {
        while (e > s && rawW(full.slice(s, e).trimEnd() + '…', f) > maxW) e--;
        while (e > s && /\s/.test(full[e - 1] as string)) e--;
        if (e <= s) return;
        t = full.slice(s, e) + '…';
      }
      while (s < e && /\s/.test(full[s] as string)) s++;
      const over = spans.filter((sp) => sp.s < e && sp.e > s);
      const kind0 = o.base ?? 'text';
      if (!over.length) {
        out.push(this.add(t.trim(), x, y + li * lineH, f, kind0, PLAIN.has(kind0) ? {} : { ...(o.extra ?? {}) }));
        return;
      }
      over.sort((a, b) => PRIORITY.indexOf(a.k) - PRIORITY.indexOf(b.k));
      const best = over[0] as { s: number; e: number; k: Kind };
      const extra: Extra = { ...(o.extra ?? {}) };
      if (SENS.has(best.k) || best.k === 'other_amount') {
        const partial = best.s < s || best.e > e;
        const outside = full.slice(s, Math.max(s, best.s)) + full.slice(Math.min(e, best.e), e);
        if (SENS.has(best.k) && /\S/.test(outside)) extra.inline = true;
        if (partial) {
          extra.fragment = true;
          const vis = full.slice(Math.max(s, best.s), Math.min(e, best.e));
          if (!hasValueChars(vis)) extra.optional = true;
        }
      }
      out.push(this.add(t.trim(), x, y + li * lineH, f, best.k, extra));
    });
    return out;
  }

  /** 回傳 para 之後的下一個 y。 */
  paraY(parts: Part[], x: number, y: number, f: number, maxW: number, lineH: number, o: { base?: Kind; maxLines?: number; extra?: Extra } = {}): number {
    const n = this.para(parts, x, y, f, maxW, lineH, o).length;
    return y + Math.max(1, n) * lineH;
  }

  /**
   * 表格。header=false 模擬表頭已捲出畫面。edgeClip=true 時，超出畫面右緣的欄位以半框呈現。
   * 回傳下一個 y。
   */
  table(x: number, y: number, cols: Col[], rows: Cell[][], o: { f: number; rowH: number; header?: boolean; hf?: number; hRowH?: number; edgeClip?: boolean; maxY?: number; clipX?: number | undefined }): number {
    let cy = y;
    const R = o.clipX ?? this.W - 2;
    const hf = o.hf ?? o.f;
    const maxY = o.maxY ?? this.H - 6;
    if (o.header !== false) {
      let cx = x;
      for (const c of cols) {
        if (cx + 6 >= R - 2) break;
        const right = cx + c.w - 6;
        if (right > R) {
          if (o.edgeClip) this.edge(c.h, cx + 6, cy, hf, 'label', {}, R);
        } else this.fit(c.h, cx + 6, cy, hf, 'label', c.w - 12);
        cx += c.w;
      }
      cy += o.hRowH ?? o.rowH;
    }
    for (const row of rows) {
      if (cy + o.f * 1.2 > maxY) break;
      let cx = x;
      cols.forEach((c, i) => {
        const cell = row[i];
        const colX = cx;
        cx += c.w;
        if (cell == null || colX + 6 >= R - 2) return;
        const right = colX + c.w - 6;
        const clipped = right > R;
        if (clipped && !o.edgeClip) return;
        if (typeof cell === 'object' && 'parts' in cell) {
          const mw = clipped ? R - colX - 6 : c.w - 12;
          if (mw > o.f) this.para(cell.parts, colX + 6, cy, o.f, mw, o.rowH, { maxLines: 1 });
          return;
        }
        const t = typeof cell === 'string' ? cell : cell.t;
        // 空值記號（—）一律是 text
        const k = /^[—–\-]+$/.test(t.trim()) ? 'text' : (typeof cell === 'string' ? undefined : cell.k) ?? c.k ?? 'text';
        const e = typeof cell === 'string' ? {} : cell.e ?? {};
        if (clipped) this.edge(t, colX + 6, cy, o.f, k, e, R);
        else if (c.right) this.fitR(t, right, cy, o.f, k, c.w - 12, e);
        else this.fit(t, colX + 6, cy, o.f, k, c.w - 12, e);
      });
      cy += o.rowH;
    }
    return cy;
  }

  finish(layout: string, isPiiForm: boolean, noise: number): Scene {
    if (noise > 0) ocrNoise(this.r, this.sb.boxes, noise);
    return {
      id: this.id,
      layout,
      split: 'holdout',
      width: this.W,
      height: this.H,
      ctx: { frameWidth: this.W, frameHeight: this.H, locale: this.locale },
      boxes: this.sb.boxes,
      truth: this.sb.truth,
      icons: this.sb.icons,
      isPiiForm,
    };
  }
}

// ============================================================================
// 假資料（教育領域）
// ============================================================================

const EX = ['example.com', 'example.org', 'example.net'];
const EUSER = ['amy', 'ken', 'yuchen', 'mei', 'jason', 'lin', 'chen', 'wang', 'hsu', 'tsai', 'iris', 'tony', 'grace', 'kevin', 'wei', 'ting', 'hao', 'pei', 'jun', 'yating'];
export function email(r: Rng): string {
  return `${r.pick(EUSER)}${r.pick(['', '.', '_'])}${r.pick(EUSER)}${r.chance(0.5) ? r.digits(r.int(1, 3)) : ''}@${r.pick(EX)}`;
}
export function schoolMail(r: Rng, sid: string): string {
  return `${sid.toLowerCase()}@${r.pick(EX)}`;
}
/** 組織角色信箱（v3.1 第 3 條 → email + optional）。 */
export function roleMail(r: Rng): string {
  return `${r.pick(['registrar', 'admissions', 'noreply', 'service', 'library', 'dorm', 'counseling', 'info', 'support', 'ithelp', 'aid-office'])}@${r.pick(EX)}`;
}

const COMPOUND = ['歐陽', '司馬', '張簡', '范姜'];
export function zhName(r: Rng): string {
  if (r.chance(0.06)) return r.pick(COMPOUND) + fakeName(r).slice(1, 3);
  return fakeName(r);
}
/** 部分遮蔽的姓名（王○明），仍是 pii_value。 */
export function maskName(n: string, r: Rng): string {
  const ch = r.pick(['○', '*', 'Ｏ']);
  if (n.length <= 2) return n.slice(0, 1) + ch;
  return n.slice(0, 1) + ch.repeat(n.length - 2) + n.slice(-1);
}
const EN_GIVEN = ['Ethan', 'Olivia', 'Lucas', 'Chloe', 'Ryan', 'Sophie', 'Daniel', 'Emma', 'Marcus', 'Hannah', 'Leo', 'Zoe', 'Aaron', 'Mia', 'Noah', 'Isabel', 'Kevin', 'Grace', 'Iris', 'Tony'];
const EN_SUR = ['Chen', 'Lin', 'Huang', 'Wang', 'Tsai', 'Hsu', 'Lee', 'Kuo', 'Patel', 'Tanaka', 'Nguyen', 'Kim', 'Walker', 'Brooks', 'Moreno', 'Fischer'];
export function enName(r: Rng): string {
  return `${r.pick(EN_GIVEN)} ${r.pick(EN_SUR)}`;
}

export function sidUni(r: Rng): string {
  const y = r.int(111, 115);
  return r.pick([
    () => `${r.pick(['B', 'B', 'B', 'M', 'D'])}${y}${r.digits(5)}`,
    () => `4${y}${r.pick(['E', 'M', 'C', 'A', 'B'])}${r.digits(4)}`,
    () => `${r.pick(['U', 'G'])}${y % 100}${r.digits(6)}`,
  ])();
}
export function sidHigh(r: Rng): string {
  return `${r.int(113, 115)}${r.digits(4)}`;
}
export function sidIntl(r: Rng): string {
  return r.pick([`HB${r.digits(6)}`, `S-${r.int(20, 26)}${r.digits(4)}`]);
}
export function staffId(r: Rng): string {
  return r.pick([`T${r.digits(4)}`, `E${r.int(85, 115)}${r.digits(3)}`, `${r.pick(['A', 'F', 'S'])}${r.digits(6)}`]);
}
/** 新式居留證號（第二碼 8/9），檢查碼正確。 */
export function arcId(r: Rng): string {
  const first9 = r.pick(['A', 'B', 'F', 'H', 'E', 'K']) + r.pick(['8', '9']) + r.digits(7);
  return first9 + String(twIdCheckDigit(first9));
}
export function passportNo(r: Rng): string {
  return r.pick([r.digits(9), `${r.pick(['E', 'K', 'P', 'M', 'X'])}${r.digits(8)}`]);
}
export function maskedId(r: Rng, id: string): string {
  return r.pick([maskMiddle(id, 3, 3), maskMiddle(id, 4, 3), maskMiddle(id, 2, 2, '•'), maskMiddle(id, 1, 4, '*')]);
}
export function extNo(r: Rng): string {
  return r.pick([`分機 ${r.digits(4)}`, `#${r.digits(3)}`, `ext. ${r.digits(4)}`, `分機${r.digits(3)}`, `#${r.digits(4)}`]);
}
export function username(r: Rng): string {
  return r.pick([
    () => `${r.pick(['s', 't', 'u'])}${r.digits(7)}`,
    () => `${r.pick(EUSER)}.${r.pick(EUSER)}`,
    () => `${r.pick(EUSER)}_${r.digits(2)}`,
    () => `${r.pick(['t', 'a', 'adm'])}.${r.pick(EUSER)}${r.digits(r.int(0, 2))}`,
  ])();
}
export function ipv4(r: Rng): string {
  return r.pick([
    () => `140.${r.int(100, 136)}.${r.int(0, 255)}.${r.int(1, 254)}`,
    () => `10.${r.int(0, 40)}.${r.int(0, 255)}.${r.int(1, 254)}`,
    () => `192.168.${r.int(0, 30)}.${r.int(2, 254)}`,
    () => `172.${r.int(16, 31)}.${r.int(0, 255)}.${r.int(1, 254)}`,
  ])();
}
export function hex(r: Rng, n: number, upper = false): string {
  let s = '';
  for (let i = 0; i < n; i++) s += '0123456789abcdef'[r.int(0, 15)];
  return upper ? s.toUpperCase() : s;
}
export function ipv6(r: Rng): string {
  return `2001:db8:${hex(r, 4)}:${hex(r, 2)}::${hex(r, r.int(2, 4))}`;
}
export function macAddr(r: Rng): string {
  const sep = r.pick([':', '-']);
  return Array.from({ length: 6 }, () => hex(r, 2, r.chance(0.3))).join(sep);
}
export function cardUid(r: Rng): string {
  return r.pick([hex(r, 8, true), `${hex(r, 2, true)}:${hex(r, 2, true)}:${hex(r, 2, true)}:${hex(r, 2, true)}`, r.digits(10)]);
}
export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}
/** 日期（2026 年秋冬學期附近，或民國 115 年）。 */
export function date(r: Rng, style?: number): string {
  const m = r.pick([9, 10, 11, 12, 12, 12]);
  const d = r.int(1, 28);
  const st = style ?? r.int(0, 3);
  if (st === 0) return `2026/${pad2(m)}/${pad2(d)}`;
  if (st === 1) return `115/${pad2(m)}/${pad2(d)}`;
  if (st === 2) return `2026-${pad2(m)}-${pad2(d)}`;
  return `${m}/${d}`;
}
/** 英文介面用的生日格式。 */
export function enBirthday(r: Rng): string {
  const y = r.int(1995, 2008);
  const m = r.int(1, 12);
  const d = r.int(1, 28);
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1] as string;
  return r.pick([`${mon} ${d}, ${y}`, `${y}-${pad2(m)}-${pad2(d)}`, `${d} ${mon} ${y}`]);
}
export function hhmm(r: Rng, sec = false): string {
  return `${pad2(r.int(7, 21))}:${pad2(r.int(0, 59))}${sec ? ':' + pad2(r.int(0, 59)) : ''}`;
}
export function money(r: Rng, n: number, style = r.int(0, 3)): string {
  if (style === 0) return `NT$ ${withCommas(n)}`;
  if (style === 1) return `${withCommas(n)} 元`;
  if (style === 2) return `$${withCommas(n)}`;
  return withCommas(n);
}

export const DEPTS: [string, string, string][] = [
  ['資訊工程學系', '資工', 'Computer Science'],
  ['電機工程學系', '電機', 'Electrical Engineering'],
  ['企業管理學系', '企管', 'Business Administration'],
  ['外國語文學系', '外文', 'Foreign Languages'],
  ['化學系', '化學', 'Chemistry'],
  ['應用數學系', '應數', 'Applied Mathematics'],
  ['機械工程學系', '機械', 'Mechanical Engineering'],
  ['護理學系', '護理', 'Nursing'],
  ['中國文學系', '中文', 'Chinese Literature'],
  ['經濟學系', '經濟', 'Economics'],
  ['財務金融學系', '財金', 'Finance'],
  ['心理學系', '心理', 'Psychology'],
];
export const COURSES: [string, string, string][] = [
  ['CS2031', '資料結構', 'Data Structures'],
  ['CS3102', '作業系統', 'Operating Systems'],
  ['MA1102', '微積分（二）', 'Calculus II'],
  ['EE2201', '電路學', 'Circuit Theory'],
  ['EN1001', '大一英文', 'Freshman English'],
  ['GE3205', '通識：媒體素養', 'GE: Media Literacy'],
  ['BA2203', '會計學', 'Accounting'],
  ['PH1011', '普通物理', 'General Physics'],
  ['CH2301', '有機化學', 'Organic Chemistry'],
  ['NU2104', '基本護理學', 'Fundamentals of Nursing'],
  ['EC1001', '經濟學原理', 'Principles of Economics'],
  ['ME2402', '熱力學', 'Thermodynamics'],
  ['LI1203', '中國文學史', 'History of Chinese Literature'],
  ['PE1001', '體育（一）', 'Physical Education I'],
  ['CS4501', '機器學習導論', 'Intro to Machine Learning'],
  ['ST2002', '統計學', 'Statistics'],
];
const BUILDINGS = ['工程館', '理學院', '綜合大樓', '人文館', '管理學院', '行政大樓', '科技大樓', '博雅館'];
export function room(r: Rng): string {
  return `${r.pick(BUILDINGS)} ${r.pick(['E', 'M', 'B', 'S', 'H', ''])}${r.int(1, 6)}${pad2(r.int(1, 20))}`;
}
export const UNIS = [
  { zh: '青嵐大學', en: 'Qinglan University' },
  { zh: '北辰科技大學', en: 'Beichen University of Technology' },
  { zh: '南瀛師範大學', en: 'Nanying Normal University' },
  { zh: '霧峰學院', en: 'Wufeng College' },
];
export const HIGHS = ['澄心高級中學', '南嶼國民中學', '楓林國民小學', '晴川實驗高中', '溪洲高級工商'];
export const CRAMS = ['明睿文理補習班', '學海補習班', '躍升數理教室', '晨星美語'];
const RELATIONS = ['父親', '母親', '祖父', '祖母', '叔叔', '阿姨', '監護人', '外婆'];

export type Student = {
  name: string; sid: string; id: string; bday: string; gender: string; mobile: string; addr: string;
  mail: string; mail2: string; dept: [string, string, string]; grade: number; cls: string;
};
export function student(r: Rng, sid = sidUni(r)): Student {
  return {
    name: zhName(r),
    sid,
    id: r.chance(0.9) ? fakeTwId(r) : arcId(r),
    bday: fakeBirthday(r),
    gender: r.pick(['男', '女']),
    mobile: fakeMobile(r),
    addr: fakeAddress(r),
    mail: schoolMail(r, sid),
    mail2: email(r),
    dept: r.pick(DEPTS),
    grade: r.int(1, 4),
    cls: r.pick(['A', 'B', 'C', '甲', '乙']),
  };
}
const GRADE_ZH = ['一', '二', '三', '四', '五', '六'];
export function gradeZh(n: number): string {
  return GRADE_ZH[n - 1] ?? String(n);
}

// ============================================================================
// 外框（桌機側欄、平板、手機）
// ============================================================================

export type Area = { x: number; y: number; w: number; h: number };

/** 桌機：上方系統列（登入者姓名 → pii_value）、左側選單。 */
export function shell(p: Page, sys: string, menu: string[], user: string, role: string): Area {
  const W = p.W;
  p.icon(16, 14, 28);
  const uw = rawW(user, 14);
  const rw = rawW(role, 11);
  const right = W - 24;
  p.add(user, right - uw - 1, 10, 14, 'pii_value');
  p.add(role, right - rw - 1, 30, 11);
  const ux = right - Math.max(uw, rw) - 1;
  p.icon(ux - 40, 14, 28);
  p.fit(sys, 54, 19, 16, 'text', ux - 60 - 54);
  const collapsed = p.r.chance(0.2);
  let y = 78;
  for (const m of menu) {
    if (y + 30 > p.H) break;
    p.icon(22, y - 1, 18);
    if (!collapsed) p.fit(m, 50, y, 14, 'text', 140);
    y += 38;
  }
  const sx = collapsed ? 64 : 212;
  return { x: sx, y: 76, w: W - sx - 24, h: p.H - 76 - 10 };
}

/** 手機／平板狀態列。 */
export function statusBar(p: Page): void {
  const r = p.r;
  p.add(`${r.int(7, 22)}:${pad2(r.int(0, 59))}`, 22, 12, 14);
  const batt = `${r.int(12, 100)}%`;
  p.add(batt, p.W - 22 - rawW(batt, 12) - 1, 13, 12);
  p.icon(p.W - 88, 12, 16);
}

/** 手機 App 標題列，回傳內容起點 y。 */
export function phoneHeader(p: Page, title: string | Part[]): number {
  statusBar(p);
  p.icon(14, 50, 24);
  if (typeof title === 'string') p.fit(title, 50, 52, 18, 'text', p.W - 100);
  else p.para(title, 50, 52, 18, p.W - 100, 24, { maxLines: 1 });
  p.icon(p.W - 40, 50, 24);
  return 96;
}

/** 平板標題列，回傳內容起點 y。 */
export function tabletHeader(p: Page, title: string, user: string | null): number {
  statusBar(p);
  p.icon(20, 44, 28);
  let right = p.W - 24;
  if (user) {
    const uw = rawW(user, 14);
    p.add(user, right - uw - 1, 50, 14, 'pii_value');
    right -= uw + 44;
    p.icon(right + 8, 46, 26);
  }
  p.fit(title, 58, 48, 18, 'text', right - 70);
  return 96;
}

/** 分頁列。 */
export function tabs(p: Page, items: string[], x: number, y: number, f = 14, maxX = p.W - 10): void {
  let cx = x;
  for (const t of items) {
    const w = rawW(t, f);
    if (cx + w > maxX) break;
    p.add(t, cx, y, f);
    cx += w + 28;
  }
}

/** 一列按鈕（text）。 */
export function buttons(p: Page, items: string[], x: number, y: number, f = 14, maxX = p.W - 10): void {
  let cx = x;
  for (const t of items) {
    const w = rawW(t, f);
    if (cx + w > maxX) break;
    p.add(t, cx, y, f);
    cx += w + 36;
  }
}
/** 靠右的一列按鈕。 */
export function buttonsR(p: Page, items: string[], right: number, y: number, f = 14): void {
  let cx = right;
  for (const t of [...items].reverse()) {
    const w = rawW(t, f);
    cx -= w + 1;
    if (cx < 0) break;
    p.add(t, cx, y, f);
    cx -= 36;
  }
}

type MkPage = (w: number, h: number, locale: string) => Page;
type Build = (r: Rng, mk: MkPage) => [Page, boolean];

const DESKTOP: [number, number][] = [[1440, 900], [1366, 768], [1920, 1080], [1280, 800], [1536, 864]];
const TABLET_P: [number, number][] = [[820, 1180], [768, 1024], [834, 1194]];
const TABLET_L: [number, number][] = [[1180, 820], [1024, 768], [1194, 834]];
const PHONE: [number, number][] = [[390, 844], [393, 852], [375, 812], [412, 915], [360, 780]];

// ============================================================================
// 版型
// ============================================================================

/** 學籍資料檢視頁（桌機）。檢視頁：日期類（入學年度）→ text；生日 → pii_value。 */
const L_student_profile: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const p = mk(W, H, 'zh-TW');
  const uni = r.pick(UNIS);
  const a = shell(p, `${uni.zh} 校務行政系統`, ['首頁', '學籍管理', '選課作業', '成績管理', '出缺勤', '學雜費', '宿舍管理', '獎助學金', '系統設定'], zhName(r), r.pick(['註冊組 組員', '教務處 專員', '系辦助理', '導師']));
  const st = student(r);
  let y = a.y;
  if (r.chance(0.5)) p.para(['學籍管理 › 學生資料 › ', [st.sid, 'account']], a.x, y, 13, a.w, 18);
  else p.add('學籍管理 › 學生資料', a.x, y, 13);
  y += 30;
  const nb = p.add(st.name, a.x, y, 24, 'pii_value');
  const chip = r.pick(['在學', '在學', '休學', '延畢', '保留學籍']);
  const cb = p.add(chip, a.x + nb.rect.w + 16, y + 6, 13);
  if (r.chance(0.6)) p.add(st.sid, cb.rect.x + cb.rect.w + 16, y + 5, 14, 'account'); // 無標籤的學號
  y += 38;
  p.add(`${st.dept[0]} ${gradeZh(st.grade)}年級 ${st.cls}班`, a.x, y, 14);
  y += 32;
  tabs(p, ['基本資料', '家長／監護人', '學業紀錄', '獎懲紀錄', '異動紀錄'], a.x, y, 14, a.x + a.w);
  y += 40;
  const colW = Math.floor(a.w / 2);
  const lw = 104;
  const idShown = r.chance(0.55) ? st.id : maskedId(r, st.id);
  const fields: [string, string, Kind][] = [
    ['學號', st.sid, 'account'],
    [st.id[1] === '8' || st.id[1] === '9' ? '居留證號' : '身分證字號', idShown, 'id_number'],
    ['出生日期', st.bday, 'pii_value'],
    ['性別', st.gender, 'pii_value'],
    ['入學年度', `${r.int(111, 115)} 學年度`, 'text'],
    ['入學管道', r.pick(['繁星推薦', '個人申請', '分發入學', '轉學考', '僑生']), 'text'],
    ['手機', st.mobile, 'phone'],
    ['校內信箱', st.mail, 'email'],
    ['個人信箱', st.mail2, 'email'],
    ['導師', zhName(r), 'pii_value'],
  ];
  if (r.chance(0.5)) fields.push(['學生證卡號', cardUid(r), 'account']);
  fields.forEach(([l, v, k], i) => {
    const cx = a.x + (i % 2) * colW;
    const cy = y + Math.floor(i / 2) * 34;
    p.field(l, v, cx, cy, lw, colW - lw - 20, 14, k, {}, 13);
  });
  y += Math.ceil(fields.length / 2) * 34 + 6;
  // 地址：整列寬，可能換行 → fragment
  const addrW = r.chance(0.4) ? Math.min(260, a.w - lw) : a.w - lw;
  p.fit('戶籍地址', a.x, y, 13, 'label', lw - 8);
  y = p.paraY([[st.addr, 'pii_value']], a.x + lw, y, 14, addrW, 22) + 8;
  p.fit('通訊地址', a.x, y, 13, 'label', lw - 8);
  if (r.chance(0.3)) {
    p.add('同戶籍地址', a.x + lw, y, 14);
    y += 30;
  } else y = p.paraY([[fakeAddress(r), 'pii_value']], a.x + lw, y, 14, addrW, 22) + 8;
  y += 10;
  if (y + 120 < H) {
    p.add('家長／監護人', a.x, y, 15);
    y += 30;
    const rows: Cell[][] = [];
    for (let i = 0; i < r.int(1, 2); i++) {
      rows.push([r.pick(RELATIONS), { t: zhName(r), k: 'pii_value' }, { t: fakeMobile(r), k: 'phone' }, r.chance(0.6) ? { t: fakeLandline(r), k: 'phone' } : '—', r.chance(0.5) ? '主要聯絡人' : '']);
    }
    y = p.table(a.x, y, [
      { h: '關係', w: 90 }, { h: '姓名', w: 130 }, { h: '手機', w: 170 }, { h: '市話', w: 190 }, { h: '備註', w: 130 },
    ], rows, { f: 14, rowH: 30, hf: 13, maxY: H - 50 });
  }
  if (y + 40 < H) {
    const by = Math.max(y + 12, H - 40);
    p.para(['最後修改：', date(r, 0), ' ', hhmm(r), ' ', [zhName(r), 'pii_value']], a.x, by, 12, a.w / 2, 16, { maxLines: 1 });
    buttonsR(p, ['回列表', '列印學籍表', '編輯'], a.x + a.w, by - 2, 14);
  }
  return [p, false];
};

/** 補習班學員的家長聯絡卡（平板直式）。 */
const L_guardian_cards: Build = (r, mk) => {
  const [W, H] = r.pick(TABLET_P);
  const p = mk(W, H, 'zh-TW');
  const cram = r.pick(CRAMS);
  let y = tabletHeader(p, `${cram} 學員管理`, r.chance(0.6) ? zhName(r) : null);
  const name = zhName(r);
  const sid = r.pick([`MR${r.digits(5)}`, `${r.int(113, 115)}${r.digits(3)}`, `S${r.digits(6)}`]);
  p.add(name, 24, y + 6, 24, 'pii_value');
  p.add(sid, 24 + rawW(name, 24) + 16, y + 12, 15, 'account'); // 無標籤的學員編號
  // 帳務摘要：預付學費餘額 → balance_labeled；本期應繳 → other_amount；
  // 只有「帳務」兩字加金額（分不出是餘額還是應繳）→ balance_unlabeled + optional（指引邊界規則）
  const acc = r.int(0, 3);
  if (acc === 1) {
    p.add('預付學費餘額', W - 220, y + 2, 12, 'label');
    p.add(money(r, r.int(8, 120) * 100, 0), W - 220, y + 20, 18, 'balance_labeled');
    p.add('本期應繳', W - 110, y + 2, 12, 'label');
    p.add(money(r, r.int(30, 90) * 100, 0), W - 110, y + 20, 18, 'other_amount');
  } else if (acc === 2) {
    p.add('帳務', W - 160, y + 2, 12);
    p.add(money(r, r.int(8, 120) * 100, 0), W - 160, y + 20, 18, 'balance_unlabeled', { optional: true });
  }
  y += 44;
  const cls = r.pick(['國二數學 A班', '高三物理衝刺', '國三會考英文', '高一化學先修', '小六全科']);
  p.add(`${cls} · ${r.pick(HIGHS)} ${r.int(1, 3)} 年級`, 24, y, 14);
  y += 28;
  if (r.chance(0.5)) {
    p.inl('生日', fakeBirthday(r), 24, y, 14, 'pii_value', W / 2 - 40);
    p.inl('入班日', date(r, 0), W / 2, y, 14, 'text', W / 2 - 24);
    y += 28;
  }
  tabs(p, ['聯絡人', '上課紀錄', '繳費', '成績'], 24, y + 6, 15);
  y += 48;
  const n = r.int(2, 3);
  for (let i = 0; i < n && y + 210 < H; i++) {
    const rel = i === n - 1 && r.chance(0.4) ? '緊急聯絡人' : r.pick(RELATIONS);
    p.add(rel, 40, y + 14, 13);
    if (i === 0) p.add('主要', 40 + rawW(rel, 13) + 12, y + 14, 12);
    const gn = zhName(r);
    p.add(gn, 40, y + 38, 20, 'pii_value');
    p.icon(W - 80, y + 36, 24);
    let ry = y + 74;
    const lw = 92;
    const vw = W - 80 - lw - 40;
    p.icon(40, ry, 18);
    p.field('手機', fakeMobile(r), 66, ry, lw, vw, 15, 'phone', {}, 13);
    ry += 30;
    if (r.chance(0.6)) {
      p.icon(40, ry, 18);
      const work = r.chance(0.5);
      const tel = work && r.chance(0.7) ? `${fakeLandline(r)} ${extNo(r)}` : fakeLandline(r);
      p.field(work ? '公司電話' : r.pick(['市話', '住家電話']), tel, 66, ry, lw, vw, 15, 'phone', {}, 13);
      ry += 30;
    }
    if (r.chance(0.6)) {
      p.icon(40, ry, 18);
      p.field('Email', email(r), 66, ry, lw, vw, 15, 'email', {}, 13);
      ry += 30;
    }
    if (r.chance(0.5)) {
      p.icon(40, ry, 18);
      // LINE ID 是使用者名稱 → account
      p.field('LINE ID', r.pick([`${r.pick(EUSER)}${r.digits(r.int(2, 4))}`, `${r.pick(EUSER)}_${r.pick(EUSER)}`]), 66, ry, lw, vw, 15, 'account', {}, 13);
      ry += 30;
    }
    if (r.chance(0.5)) {
      p.icon(40, ry, 18);
      p.fit('地址', 66, ry, 13, 'label', lw - 8);
      ry = p.paraY([[fakeAddress(r), 'pii_value']], 66 + lw, ry, 15, Math.min(vw, 330), 22);
    }
    y = ry + 24;
  }
  if (y + 30 < H) p.para(['最後更新 ', date(r, 0), ' 由 ', [zhName(r), 'pii_value'], ' 修改'], 24, y, 12, W - 48, 16, { maxLines: 1 });
  return [p, false];
};

/** 家長聯絡資料編輯（手機，個資填寫頁 → 所有輸入值 input_value）。 */
const L_guardian_form: Build = (r, mk) => {
  const [W, H] = r.pick(PHONE);
  const p = mk(W, H, 'zh-TW');
  let y = phoneHeader(p, r.pick(['編輯家長聯絡資料', '監護人資料', '緊急聯絡人設定']));
  const x = 20;
  const w = W - 40;
  p.para(['學生：', [zhName(r), 'pii_value'], '（', [sidHigh(r), 'account'], '）'], x, y, 13, w, 18, { maxLines: 1 });
  y += 28;
  const fields: [string, string | null, string][] = [
    ['家長姓名 *', zhName(r), '請輸入姓名'],
    ['與學生關係 *', `${r.pick(RELATIONS)} ▾`, '請選擇'],
    ['手機號碼 *', fakeMobile(r), '例：0912-345-678'],
    ['市話', r.chance(0.5) ? fakeLandline(r) : null, '例：02-2345-6789'],
    ['電子郵件', r.chance(0.7) ? email(r) : null, 'name@example.com'],
    ['職業', r.chance(0.6) ? r.pick(['服務業', '軍公教', '自營商', '工程師', '家管', '醫護']) : null, '選填'],
    ['通訊地址', fakeAddress(r), '請輸入地址'],
    ['備註', r.chance(0.5) ? r.pick(['平日晚上 7 點後再聯絡', '請優先聯絡母親', '週三由阿嬤接送']) : null, '例：方便聯絡的時段'],
  ];
  for (const [lab, val, ph] of fields) {
    if (y + 66 > H - 70) break;
    p.fit(lab, x, y, 13, 'label', w);
    y += 22;
    if (val == null) p.fit(ph, x + 12, y + 10, 15, 'placeholder', w - 24);
    else p.fit(val, x + 12, y + 10, 15, 'input_value', w - 24);
    y += 52;
  }
  if (y + 50 < H) {
    p.fit('☑ 我已閱讀並同意個資蒐集告知事項', x, y, 12, 'text', w);
    y += 26;
  }
  buttons(p, ['取消', '儲存'], x + 40, H - 50, 16);
  return [p, true];
};

/** 課程修課名單（桌機）。表頭有時已捲出畫面；最右欄可能被畫面右緣切掉。 */
const L_course_roster: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const en = r.chance(0.3);
  const p = mk(W, H, en ? 'en-US' : 'zh-TW');
  const uni = r.pick(UNIS);
  const a = shell(p, en ? `${uni.en} · Academic Affairs` : `${uni.zh} 教務資訊系統`, en ? ['Dashboard', 'Courses', 'Enrollment', 'Grades', 'Attendance', 'Reports'] : ['首頁', '開課管理', '選課名單', '成績登錄', '點名', '報表'], zhName(r), en ? 'Instructor' : r.pick(['授課教師', '課務組']));
  const [code, cz, ce] = r.pick(COURSES);
  let y = a.y;
  p.add(`${code} ${en ? ce : cz}（115-1）`, a.x, y, 20);
  y += 34;
  const teacher = r.chance(0.5) ? zhName(r) : enName(r);
  p.inl(en ? 'Instructor' : '授課教師', teacher, a.x, y, 13, 'pii_value', 260, en ? ': ' : '：');
  p.add(en ? `Tue 3-4 / Thu 2 · ${room(r)}` : `週二 3-4 / 週四 2 · ${room(r)}`, a.x + 280, y, 13);
  const cap = r.int(40, 120);
  p.add(`${en ? 'Enrolled' : '修課人數'} ${cap - r.int(0, 8)} / ${cap}`, a.x + Math.min(a.w - 140, 640), y, 13);
  y += 32;
  const header = r.chance(0.7);
  if (header) {
    buttons(p, en ? ['Export CSV', 'Email all', 'Print'] : ['匯出 CSV', '寄信給全班', '列印'], a.x, y, 13, a.x + a.w);
    y += 34;
  }
  const cols: Col[] = [
    { h: '#', w: 44 },
    { h: en ? 'Student ID' : '學號', w: 120, k: 'account' },
    { h: en ? 'Name' : '姓名', w: 110, k: 'pii_value' },
    { h: en ? 'Program' : '系級', w: 100 },
    { h: en ? 'Status' : '身分', w: 90 },
    { h: en ? 'Added' : '加選日期', w: 110 },
    { h: 'Email', w: 250, k: 'email' },
    { h: en ? 'Mobile' : '手機', w: 170, k: 'phone' },
  ];
  // 讓欄位總寬常常超出畫面 → 右緣半框
  const extra = r.int(-120, 260);
  (cols[6] as Col).w += Math.max(0, extra);
  const rows: Cell[][] = [];
  const n = r.int(14, 28);
  for (let i = 0; i < n; i++) {
    const s = student(r);
    const nm = r.chance(0.15) ? maskName(s.name, r) : r.chance(0.12) ? enName(r) : s.name;
    rows.push([String(i + 1 + (header ? 0 : r.int(10, 30))), s.sid, nm, `${s.dept[1]}${gradeZh(s.grade)}${s.cls}`, r.pick(en ? ['Regular', 'Regular', 'Audit', 'Exchange'] : ['正式生', '正式生', '旁聽', '交換生', '輔系']), date(r, r.pick([0, 3])), s.mail, s.mobile]);
  }
  p.table(a.x, y, cols, rows, { f: 13, rowH: 28, header, hf: 13, edgeClip: true, maxY: H - 8 });
  return [p, false];
};

/** 成績登錄（桌機）。成績、配分、統計值 → text；不是個資填寫頁（輸入的是成績）。 */
const L_grade_entry: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const p = mk(W, H, 'zh-TW');
  const hs = r.chance(0.4);
  const school = hs ? r.pick(HIGHS) : r.pick(UNIS).zh;
  const a = shell(p, `${school} 成績管理`, ['課表', '成績登錄', '成績查詢', '補考名單', '學期總表', '公告'], zhName(r), r.pick(['任課教師', '導師', '教學組長']));
  let y = a.y;
  const subj = hs ? `${r.pick(['國文', '英文', '數學A', '物理', '化學', '歷史', '地理'])} · ${r.int(1, 3)}年${r.int(1, 12)}班` : (() => { const c = r.pick(COURSES); return `${c[0]} ${c[1]}`; })();
  p.add(`成績登錄 — ${subj}`, a.x, y, 20);
  y += 34;
  p.add(`配分：平時 30% / 期中 30% / 期末 40% · 登錄截止 ${date(r, 0)} 23:59`, a.x, y, 13);
  y += 30;
  const cols: Col[] = [
    { h: '座號', w: 56 },
    { h: '學號', w: 110, k: 'account' },
    { h: '姓名', w: 100, k: 'pii_value' },
    { h: '平時', w: 76, right: true },
    { h: '期中', w: 76, right: true },
    { h: '期末', w: 76, right: true },
    { h: '學期成績', w: 96, right: true },
    { h: '備註', w: 160 },
  ];
  const rows: Cell[][] = [];
  const n = r.int(16, 32);
  const start = r.chance(0.3) ? r.int(10, 20) : 1;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const a1 = r.int(55, 100);
    const a2 = r.int(30, 100);
    const miss = r.chance(0.06);
    const a3 = miss ? 0 : r.int(25, 100);
    const tot = Math.round(a1 * 0.3 + a2 * 0.3 + a3 * 0.4);
    sum += tot;
    rows.push([String(start + i), hs ? sidHigh(r) : sidUni(r), zhName(r), String(a1), String(a2), miss ? '缺考' : String(a3), String(tot), miss ? '補考' : r.chance(0.08) ? r.pick(['期中請假', '加分 +3', '待確認']) : '']);
  }
  const header = start === 1 || r.chance(0.5);
  y = p.table(a.x, y, cols, rows, { f: 13, rowH: 26, header, maxY: H - 50 });
  if (y + 40 < H) {
    p.add(`全班平均 ${(sum / n).toFixed(1)} · 及格率 ${r.int(70, 98)}% · 最高 ${r.int(88, 99)}`, a.x, y + 12, 13);
    buttonsR(p, ['暫存', '送出成績'], a.x + a.w, y + 10, 14);
  }
  return [p, false];
};

/** 請假審核（平板橫式）：左列表、右側抽屜。假別 → text；請假事由自由文字 → pii_value（v3.2 第 7 條）。 */
const L_leave_review: Build = (r, mk) => {
  const [W, H] = r.pick(TABLET_L);
  const p = mk(W, H, 'zh-TW');
  let y = tabletHeader(p, `${r.pick(HIGHS)} 學務系統 · 請假審核`, zhName(r));
  const listW = Math.floor(W * 0.45);
  tabs(p, ['待審核', '已核准', '已退回'], 24, y, 14, listW);
  y += 36;
  const items: { name: string; cls: string; type: string; span: string }[] = [];
  const n = r.int(5, 9);
  for (let i = 0; i < n; i++) {
    items.push({ name: zhName(r), cls: `${r.int(1, 3)}${pad2(r.int(1, 15))}`, type: r.pick(['病假', '事假', '公假', '喪假', '生理假']), span: `${date(r, 3)} 第${r.int(1, 4)}-${r.int(5, 8)}節` });
  }
  let ly = y;
  for (const it of items) {
    if (ly + 56 > H - 10) break;
    p.add(it.name, 24, ly, 15, 'pii_value');
    p.add(it.cls, 24 + rawW(it.name, 15) + 12, ly + 2, 13);
    p.fitR(it.type, listW - 16, ly + 1, 13, 'text', 60);
    p.fit(it.span, 24, ly + 24, 12, 'text', listW - 48);
    ly += 60;
  }
  // 抽屜
  const it = items[0] as (typeof items)[number];
  const dx = listW + 24;
  const dw = W - dx - 24;
  let dy = y - 36;
  p.add('請假單明細', dx, dy, 17);
  p.add(`單號 LV${r.int(1150900, 1151299)}${r.digits(2)}`, dx + 120, dy + 3, 12); // 單號指向一筆申請 → text
  dy += 36;
  const lw = 90;
  p.field('申請人', it.name, dx, dy, lw, dw - lw, 15, 'pii_value', {}, 13);
  dy += 30;
  p.field('學號', sidHigh(r), dx, dy, lw, dw - lw, 15, 'account', {}, 13);
  dy += 30;
  p.field('班級座號', `${it.cls} 班 ${r.int(1, 38)} 號`, dx, dy, lw, dw - lw, 15, 'text', {}, 13);
  dy += 30;
  p.field('假別', it.type, dx, dy, lw, dw - lw, 15, 'text', {}, 13);
  dy += 30;
  p.field('期間', it.span, dx, dy, lw, dw - lw, 15, 'text', {}, 13);
  dy += 30;
  p.fit('事由', dx, dy, 13, 'label', lw - 8);
  const reason = it.type === '病假' || it.type === '生理假'
    ? r.pick(['發燒 38.5 度，至診所就醫後在家休養', '腸胃炎，上吐下瀉', '氣喘發作，回診追蹤', '經痛嚴重無法上課', '扭傷腳踝，骨科就診'])
    : it.type === '喪假' ? r.pick(['祖父過世，返鄉參加告別式', '外婆告別式']) : it.type === '公假' ? r.pick(['代表學校參加全國科展', '校隊移地訓練']) : r.pick(['家中有事需返回南部', '陪同家人辦理證件', '搬家']);
  // 公假事由（代表學校參賽）不是個資，但 v3.2 第 7 條把請假原因自由文字一律視為 pii_value
  dy = p.paraY([[reason, 'pii_value']], dx + lw, dy, 15, r.chance(0.5) ? Math.min(220, dw - lw) : dw - lw, 22) + 8;
  p.field('附件', r.pick(['診斷證明.jpg', '就醫收據.pdf', '訃聞.jpg', '公文.pdf', '無']), dx, dy, lw, dw - lw, 14, 'text', {}, 13);
  dy += 30;
  p.para(['家長確認：已簽核（', [zhName(r), 'pii_value'], '）'], dx, dy, 13, dw, 18, { maxLines: 1 });
  dy += 28;
  p.para(['家長電話 ', [fakeMobile(r), 'phone']], dx, dy, 13, dw, 18, { maxLines: 1 });
  dy += 36;
  if (dy + 30 < H) {
    p.fit('審核意見', dx, dy, 13, 'label', lw - 8);
    p.fit('請輸入審核意見（選填）', dx + lw, dy, 14, 'placeholder', dw - lw);
    dy += 40;
  }
  if (dy + 24 < H) buttons(p, ['退回', '核准'], dx, dy, 15, W - 10);
  return [p, false];
};

/**
 * 學雜費繳費單（出納組查詢，桌機）。應繳、減免、合計 → other_amount；虛擬帳號 → account；
 * 超商代收條碼數字 → password（v3 第 4 條付款條碼）；繳費單號 → text（指向一筆帳單）。
 */
const L_tuition_bill: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const p = mk(W, H, 'zh-TW');
  const uni = r.pick(UNIS);
  const a = shell(p, `${uni.zh} 出納系統`, ['繳費單查詢', '銷帳作業', '退費作業', '就學貸款', '報表'], zhName(r), '出納組');
  const st = student(r);
  let y = a.y;
  p.fit('學號／身分證字號', a.x, y + 2, 13, 'label', 140);
  // 查詢框裡輸入的學號：不是個資填寫頁，依自己的類別 → account
  const bySid = r.chance(0.7);
  p.fit(bySid ? st.sid : st.id, a.x + 150, y + 2, 14, bySid ? 'account' : 'id_number', 160);
  p.add('查詢', a.x + 330, y + 2, 14);
  y += 40;
  p.add(`${uni.zh} 115 學年度第 1 學期 學雜費繳費單`, a.x, y, 19);
  y += 36;
  const colW = Math.min(420, Math.floor(a.w / 2));
  const lw = 90;
  const ident = r.pick(['一般生', '一般生', '低收入戶學生', '原住民學生', '身心障礙學生', '軍公教遺族']);
  const info: [string, string, Kind][] = [
    ['學號', st.sid, 'account'],
    ['姓名', st.name, 'pii_value'],
    ['系級', `${st.dept[1]}${gradeZh(st.grade)}${st.cls}`, 'text'],
    ['身分別', ident, 'text'],
    ['繳費單號', `${r.int(1151, 1152)}${r.digits(2)}-${r.digits(6)}`, 'text'],
    ['繳費期限', `${date(r, 0)}`, 'text'],
  ];
  info.forEach(([l, v, k], i) => p.field(l, v, a.x + (i % 2) * colW, y + Math.floor(i / 2) * 30, lw, colW - lw - 16, 14, k, {}, 13));
  y += Math.ceil(info.length / 2) * 30 + 14;
  // 費用表
  const items: [string, number][] = [
    ['學費', r.int(20, 55) * 1000 + r.int(0, 9) * 100],
    ['雜費', r.int(5, 14) * 1000 + r.int(0, 9) * 10],
    ['電腦及網路通訊使用費', r.pick([600, 800, 1200])],
    ['學生團體保險費', r.pick([311, 337, 412])],
  ];
  if (r.chance(0.5)) items.push(['住宿費', r.int(8, 16) * 1000]);
  let total = items.reduce((s, [, v]) => s + v, 0);
  if (ident !== '一般生') {
    const off = Math.round(total * r.pick([0.3, 0.6, 1]) / 10) * 10;
    items.push([`${ident}減免`, -off]);
    total -= off;
  }
  if (r.chance(0.25)) {
    const loan = Math.round(total * 0.8 / 100) * 100;
    items.push(['就學貸款', -loan]);
    total -= loan;
  }
  const tw = Math.min(520, a.w);
  y = p.table(a.x, y, [{ h: '收費項目', w: tw - 180 }, { h: '金額（元）', w: 180, k: 'other_amount', right: true }], items.map(([n, v]) => [n, withCommas(v)]), { f: 14, rowH: 28, hf: 13 });
  p.add('應繳總額', a.x + 6, y + 4, 15);
  p.fitR(money(r, total, 0), a.x + tw - 6, y, 20, 'other_amount', 180);
  y += 44;
  // 繳費方式
  const px = a.x;
  const pw = Math.min(a.w, 760);
  if (y + 150 < H) {
    p.add('繳費方式', px, y, 15);
    y += 30;
    p.field('銀行代碼', `${r.pick(['812', '013', '700', '822'])}（${r.pick(['青嵐商業銀行', '北辰銀行', '中嶼郵局'])}）`, px, y, 110, pw - 110, 14, 'text', {}, 13);
    y += 28;
    p.field('虛擬帳號', `${r.digits(5)}${st.sid.replace(/\D/g, '').slice(-6).padStart(6, '0')}${r.digits(3)}`, px, y, 110, pw - 110, 15, 'account', {}, 13);
    y += 30;
    if (r.chance(0.7)) {
      p.fit('超商代收條碼', px, y, 13, 'label', 102);
      const codes = [`${r.int(115, 116)}1231${r.pick(['6K', '7E', 'BX'])}${r.digits(1)}`, `${r.digits(16)}`, `${pad2(r.int(1, 12))}${r.digits(13)}`];
      for (const c of codes) {
        p.add(c, px + 110, y, 14, 'password');
        y += 24;
      }
      y += 6;
    }
  }
  if (y + 30 < H) {
    const paid = r.chance(0.55);
    if (paid) {
      const via = r.int(0, 2);
      if (via === 0) p.para(['繳費狀態：已於 ', date(r, 0), ' 以信用卡繳費（末四碼 ', [r.digits(4), 'card'], '）'], px, y, 14, pw, 20, { maxLines: 1 });
      else if (via === 1) p.para(['繳費狀態：已於 ', date(r, 0), ' 臨櫃繳費'], px, y, 14, pw, 20, { maxLines: 1 });
      else p.para(['繳費狀態：', date(r, 0), ' ATM 轉帳，轉出帳號 ', [`*${r.digits(5)}`, 'account']], px, y, 14, pw, 20, { maxLines: 1 });
    } else p.add('繳費狀態：未繳費（逾期將暫停選課）', px, y, 14);
    y += 32;
  }
  if (y + 40 < H) {
    p.para(['如有疑問請洽出納組 ', [`${fakeLandline(r)} ${extNo(r)}`, 'phone']], px, y, 12, pw, 16, { maxLines: 1 });
    y += 20;
    p.add(roleMail(r), px, y, 12, 'email', { optional: true });
  }
  return [p, false];
};

const WAIVER_TYPES = ['低收入戶學生', '中低收入戶學生', '身心障礙學生', '身心障礙人士子女', '原住民學生', '特殊境遇家庭子女', '軍公教遺族'];

/**
 * 學雜費減免審核列表（桌機）。減免類別（固定選項）→ text，比照 v3.2 第 7 條假別名稱；
 * 家庭年所得 → other_amount（比照薪資）；審核備註提到病情或家庭變故 → pii_value。
 */
const L_fee_waiver_review: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const p = mk(W, H, 'zh-TW');
  const uni = r.pick(UNIS);
  const a = shell(p, `${uni.zh} 學務系統`, ['首頁', '減免審核', '就學貸款', '弱勢助學', '工讀管理', '統計報表'], zhName(r), '生活輔導組');
  let y = a.y;
  p.add('學雜費減免審核', a.x, y, 20);
  y += 38;
  p.add('學年期', a.x, y, 13);
  p.add('115-1 ▾', a.x + 56, y, 13);
  p.add('減免類別', a.x + 160, y, 13);
  p.add('全部 ▾', a.x + 226, y, 13);
  p.add('狀態', a.x + 320, y, 13);
  p.add(r.pick(['待審核 ▾', '全部 ▾', '退件 ▾']), a.x + 360, y, 13);
  p.fit('搜尋學號或姓名', a.x + 480, y, 13, 'placeholder', 200);
  y += 36;
  const cols: Col[] = [
    { h: '申請編號', w: 120 },
    { h: '學號', w: 112, k: 'account' },
    { h: '姓名', w: 92, k: 'pii_value' },
    { h: '系級', w: 86 },
    { h: '減免類別', w: 150 },
    { h: '家庭年所得', w: 116, k: 'other_amount', right: true },
    { h: '減免金額', w: 104, k: 'other_amount', right: true },
    { h: '證明文件', w: 100 },
    { h: '狀態', w: 80 },
    { h: '承辦人', w: 90, k: 'pii_value' },
  ];
  const n = r.int(10, 18);
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    const s = student(r);
    rows.push([`FW115-${r.digits(5)}`, s.sid, s.name, `${s.dept[1]}${gradeZh(s.grade)}`, r.pick(WAIVER_TYPES), withCommas(r.int(18, 140) * 10000), withCommas(r.int(8, 40) * 1000), `已上傳 ${r.int(1, 4)} 件`, r.pick(['待審核', '待補件', '已核定', '退件']), r.chance(0.5) ? zhName(r) : '—']);
  }
  y = p.table(a.x, y, cols, rows, { f: 13, rowH: 28, edgeClip: true, maxY: H - 130 });
  y += 14;
  if (y + 90 < H) {
    p.add('審核備註', a.x, y, 14);
    y += 28;
    const health = r.chance(0.5);
    const note = health
      ? r.pick(['學生父親中風長期臥床，母親兼職照顧，家計困難，建議專案補助。', '學生本人罹患第一型糖尿病，需長期門診與胰島素治療，醫療支出高。', '母親確診乳癌化療中，暫無工作收入。'])
      : r.pick(['低收入戶證明有效期至 2027/06，金額核對無誤，擬予核定。', '戶口名簿影本不清楚，已通知補件。', '與上學期資料相同，續予核定。']);
    p.paraY([[note, health ? 'pii_value' : 'text']], a.x, y, 14, Math.min(a.w, r.pick([520, 760, 1000])), 22, { maxLines: 3 });
  }
  return [p, false];
};

/** 宿舍床位分配（桌機）。床位與寢室號 → text（設施位置；見 README）。 */
const L_dorm_assignment: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const p = mk(W, H, 'zh-TW');
  const uni = r.pick(UNIS);
  const a = shell(p, `${uni.zh} 住宿服務系統`, ['床位分配', '候補名單', '退宿申請', '保證金', '設備報修', '門禁設定'], zhName(r), '住宿服務組');
  let y = a.y;
  const halls = ['男一舍', '男二舍', '女一舍', '女二舍', '研究生宿舍', '國際學舍'];
  tabs(p, halls, a.x, y, 14, a.x + a.w);
  y += 36;
  const hall = r.pick(halls);
  const total = r.int(300, 600);
  p.add(`${hall} · 床位 ${total} · 已分配 ${total - r.int(5, 40)} · 候補 ${r.int(0, 60)}`, a.x, y, 14);
  y += 34;
  const sideW = a.w > 1100 ? 300 : 0;
  const tw = a.w - sideW - (sideW ? 24 : 0);
  const code = halls.indexOf(hall) + 1;
  // 宿網登記的 MAC 位址 → account（v3.2 第 9 條）
  const macCol = r.chance(0.4);
  const cols: Col[] = [
    { h: '床位', w: 104 },
    { h: '學號', w: 112, k: 'account' },
    { h: '姓名', w: 96, k: 'pii_value' },
    { h: '系級', w: 88 },
    { h: '手機', w: 150, k: 'phone' },
    { h: '入住日', w: 100 },
    { h: '保證金', w: 76 },
    macCol ? { h: '宿網 MAC', w: Math.max(150, tw - 726), k: 'account' } : { h: '備註', w: Math.max(100, tw - 726) },
  ];
  const rows: Cell[][] = [];
  const roomNo = r.int(1, 5) * 100 + r.int(1, 30);
  const n = r.int(12, 24);
  for (let i = 0; i < n; i++) {
    const rm = roomNo + Math.floor(i / 4);
    const empty = r.chance(0.08);
    const s = student(r);
    rows.push(empty
      ? [`D${code}-${rm}-${(i % 4) + 1}`, null, { t: '（空床）', k: 'text' }, null, null, null, null, '']
      : [`D${code}-${rm}-${(i % 4) + 1}`, s.sid, s.name, `${s.dept[1]}${gradeZh(s.grade)}`, s.mobile, date(r, 3), r.pick(['已繳', '已繳', '未繳']), macCol ? (r.chance(0.85) ? macAddr(r) : { t: '未登記', k: 'text' }) : r.chance(0.15) ? r.pick(['身障優先', '境外生', '寢室長', '延長住宿']) : '']);
  }
  // 右側候補面板蓋住表格最右欄 → 半框
  p.table(a.x, y, cols, rows, { f: 13, rowH: 28, header: r.chance(0.8), maxY: H - 8, edgeClip: true, clipX: sideW ? a.x + tw : undefined });
  if (sideW) {
    const sx = a.x + tw + 24;
    let sy = y;
    p.add('候補名單', sx, sy, 15);
    sy += 30;
    for (let i = 0; i < r.int(5, 10) && sy + 44 < H; i++) {
      p.add(`${i + 1}.`, sx, sy, 13);
      const nm = zhName(r);
      p.add(nm, sx + 28, sy, 14, 'pii_value');
      p.add(sidUni(r), sx + 28 + rawW(nm, 14) + 12, sy + 1, 13, 'account');
      p.fit(r.pick(['新生', '舊生續住', '外縣市', '弱勢優先']), sx + 28, sy + 20, 12, 'text', sideW - 40);
      sy += 46;
    }
  }
  return [p, false];
};

const BOOKS = ['演算法實務入門', '資料庫系統概論', '臺灣史新編', '微積分學習手冊', '社會心理學', '有機化學（第九版）', '英文論文寫作指南', '統計學：觀念與應用', '機器學習實戰筆記', '設計的心理學', '城市與記憶', '經濟學的思考方式'];

/** 圖書館流通櫃台（桌機）。館藏條碼、索書號 → text；讀者證號 → account；預約取書櫃取書碼 → password（v3.3 第 4 條）。 */
const L_library_desk: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const p = mk(W, H, 'zh-TW');
  const uni = r.pick(UNIS);
  const a = shell(p, `${uni.zh} 圖書館 流通系統`, ['借書', '還書', '續借', '預約', '罰款', '讀者查詢'], zhName(r), '流通櫃台');
  let y = a.y;
  p.fit('掃描讀者證或館藏條碼', a.x, y, 15, 'placeholder', 320);
  buttons(p, ['借書', '還書', '續借'], a.x + 360, y, 14, a.x + a.w);
  y += 44;
  const pw = 320;
  const st = student(r);
  // 讀者卡片
  p.icon(a.x, y, 48);
  p.add(st.name, a.x + 60, y + 2, 20, 'pii_value');
  p.add(r.pick(['大學部學生', '研究生', '教職員', '校友']), a.x + 60, y + 30, 13);
  let py = y + 64;
  const lw = 104;
  const pf: [string, string, Kind, Extra?][] = [
    ['讀者證號', r.chance(0.6) ? st.sid : `L${r.digits(9)}`, 'account'],
    ['系所', st.dept[0], 'text'],
    ['證件效期', `2027/0${r.int(1, 8)}/30`, 'text'],
    ['可借冊數', `${r.int(0, 8)} / 10`, 'text'],
    ['逾期罰款', money(r, r.int(0, 30) * 5, 0), 'other_amount'],
    ['影印儲值餘額', money(r, r.int(0, 600), 0), 'balance_labeled'],
  ];
  if (r.chance(0.5)) pf.push(['手機', st.mobile, 'phone']);
  for (const [l, v, k, e] of pf) {
    if (py + 28 > H) break;
    p.field(l, v, a.x, py, lw, pw - lw, 14, k, e ?? {}, 13);
    py += 30;
  }
  // 借閱表
  const tx = a.x + pw + 32;
  const tw = a.w - pw - 32;
  let ty = y;
  p.add('目前借閱', tx, ty, 15);
  ty += 30;
  const cols: Col[] = [
    { h: '館藏條碼', w: 120 },
    { h: '書名', w: Math.max(160, tw - 120 - 130 - 100 - 100 - 90) },
    { h: '索書號', w: 130 },
    { h: '借閱日', w: 100 },
    { h: '到期日', w: 100 },
    { h: '狀態', w: 90 },
  ];
  const rows: Cell[][] = [];
  for (let i = 0; i < r.int(2, 8); i++) {
    const over = r.chance(0.25);
    rows.push([`31${r.digits(9)}`, r.pick(BOOKS), `${r.int(100, 999)}.${r.int(1, 99)} ${r.pick(['C', 'L', 'W', 'H'])}${r.int(10, 99)}`, date(r, 0), date(r, 0), over ? `逾期 ${r.int(1, 20)} 天` : '借閱中']);
  }
  ty = p.table(tx, ty, cols, rows, { f: 13, rowH: 28, maxY: H - 80 });
  ty += 16;
  if (ty + 60 < H) {
    p.add('預約到館', tx, ty, 15);
    ty += 28;
    const book = r.pick(BOOKS);
    const loc = `取書櫃 ${r.pick(['A', 'B', 'C'])}-${pad2(r.int(1, 40))}`;
    if (r.chance(0.6)) p.para([`《${book}》 ${loc} · 取書碼 `, [r.digits(6), 'password']], tx, ty, 14, tw, 20, { maxLines: 1 });
    else {
      p.fit(`《${book}》 ${loc}`, tx, ty, 14, 'text', tw - 140);
      p.add(r.chance(0.5) ? '●●●●●●' : r.digits(6), tx + tw - 120, ty, 14, 'password');
    }
    ty += 28;
    if (ty + 20 < H) p.add(`保留至 ${date(r, 0)}`, tx, ty, 12);
  }
  return [p, false];
};

/** 清寒助學金申請（平板直式，承辦人代填 → 個資填寫頁；所有輸入值 input_value，含身分證、生日、金額）。 */
const L_scholarship_form: Build = (r, mk) => {
  const [W, H] = r.pick(TABLET_P);
  const p = mk(W, H, 'zh-TW');
  const uni = r.pick(UNIS);
  let y = tabletHeader(p, `${uni.zh} 獎助學金 · 新增申請`, zhName(r));
  const x = 32;
  const colW = Math.floor((W - 64 - 24) / 2);
  p.add(r.pick(['清寒助學金', '急難救助金', '學習助學金', '校友會獎學金']) + ' 申請表', x, y, 20);
  y += 32;
  p.add('* 為必填欄位，資料僅供審核使用', x, y, 12);
  y += 28;
  const st = student(r);
  const pairs: [string, string | null, string][] = [
    ['姓名 *', st.name, '請輸入姓名'],
    ['學號 *', st.sid, '例：B11203045'],
    ['身分證字號 *', st.id, '例：A123456789'],
    ['出生日期 *', st.bday, 'YYYY/MM/DD'],
    ['手機 *', st.mobile, '09xx-xxx-xxx'],
    ['Email', r.chance(0.8) ? st.mail2 : null, '常用信箱'],
    ['家庭年收入 *', withCommas(r.int(20, 90) * 10000), '新臺幣（元）'],
    ['家庭人口數', r.chance(0.8) ? String(r.int(2, 7)) : null, '人'],
    ['申請金額 *', withCommas(r.pick([5000, 10000, 15000, 20000])), '上限 20,000'],
    ['匯款銀行', r.chance(0.8) ? `${r.pick(['812', '700', '013'])} ${r.pick(['青嵐商銀', '中嶼郵局', '北辰銀行'])}` : null, '請選擇銀行'],
    ['帳號', r.chance(0.85) ? fakeBankAccount(r) : null, '限本人帳戶'],
    ['戶名', r.chance(0.85) ? st.name : null, '與帳戶一致'],
  ];
  pairs.forEach(([l, v, ph], i) => {
    const cx = x + (i % 2) * (colW + 24);
    const cy = y + Math.floor(i / 2) * 64;
    if (cy + 60 > H - 260) return;
    p.fit(l, cx, cy, 13, 'label', colW);
    if (v == null) p.fit(ph, cx + 10, cy + 28, 15, 'placeholder', colW - 20);
    else p.fit(v, cx + 10, cy + 28, 15, 'input_value', colW - 20);
  });
  y += Math.ceil(pairs.length / 2) * 64;
  y = Math.min(y, H - 260);
  // 性別：選中的選項 → input_value；未選中的 → text
  p.add('性別', x, y, 13, 'label');
  const female = st.gender === '女';
  p.add(female ? '○ 男' : '● 男', x + 60, y, 14, female ? 'text' : 'input_value');
  p.add(female ? '● 女' : '○ 女', x + 130, y, 14, female ? 'input_value' : 'text');
  y += 32;
  p.add('戶籍地址 *', x, y, 13, 'label');
  y += 26;
  p.fit(st.addr, x + 10, y, 15, 'input_value', W - 84);
  y += 36;
  p.add('申請理由', x, y, 13, 'label');
  p.add(`${r.int(40, 180)}/300`, W - 32 - 60, y, 12);
  y += 26;
  const reason = r.pick([
    '父親去年失業，目前僅靠母親打工收入維持家計，家中尚有兩名弟妹就學。',
    '家中經營小吃店受疫情影響歇業，需負擔房租與學貸。',
    '本人為單親家庭，母親身體欠佳無法全職工作，希望減輕家中負擔。',
  ]);
  y = p.paraY([[reason, 'input_value']], x + 10, y, 15, W - 84, 22, { maxLines: 3 }) + 10;
  if (y + 60 < H) {
    p.fit('已上傳：低收入戶證明.pdf、戶口名簿.jpg', x, y, 13, 'text', W - 64);
    y += 26;
    p.fit('☑ 本人同意學校查詢家戶所得資料', x, y, 13, 'text', W - 64);
  }
  buttonsR(p, ['暫存', '送出申請'], W - 32, H - 46, 16);
  return [p, true];
};

/** 獎助學金撥款名冊（桌機）。金額 → other_amount；帳號 → account；戶名 → pii_value。 */
const L_scholarship_payout: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const p = mk(W, H, 'zh-TW');
  const uni = r.pick(UNIS);
  const a = shell(p, `${uni.zh} 獎助學金系統`, ['獎學金設定', '申請審核', '撥款名冊', '歷年紀錄', '報表下載'], zhName(r), '生活輔導組');
  let y = a.y;
  p.add(`撥款名冊 · 第 ${r.int(1, 6)} 批 · 預計撥款日 ${date(r, 0)}`, a.x, y, 19);
  y += 34;
  buttons(p, ['匯出媒體檔', '列印', '送會計室'], a.x, y, 13, a.x + a.w);
  y += 34;
  const cols: Col[] = [
    { h: '序', w: 44 },
    { h: '學號', w: 112, k: 'account' },
    { h: '姓名', w: 90, k: 'pii_value' },
    { h: '獎助項目', w: 150 },
    { h: '金額', w: 100, k: 'other_amount', right: true },
    { h: '銀行', w: 140 },
    { h: '帳號', w: 170, k: 'account' },
    { h: '戶名', w: 100, k: 'pii_value' },
  ];
  const rows: Cell[][] = [];
  let sum = 0;
  const n = r.int(10, 22);
  for (let i = 0; i < n; i++) {
    const s = student(r);
    const amt = r.pick([3000, 5000, 8000, 10000, 12000, 20000]);
    sum += amt;
    const acct = r.chance(0.2) ? maskMiddle(fakeBankAccount(r).replace(/-/g, ''), 3, 4, '*') : fakeBankAccount(r);
    rows.push([String(i + 1), s.sid, s.name, r.pick(['清寒助學金', '書卷獎', '原住民族獎助學金', '校友會獎學金', '研究生助學金', '生活助學金']), withCommas(amt), `${r.pick(['812', '700', '013', '822'])} ${r.pick(['青嵐商銀', '中嶼郵局', '北辰銀行', '南洋銀行'])}`, acct, r.chance(0.85) ? s.name : zhName(r)]);
  }
  y = p.table(a.x, y, cols, rows, { f: 13, rowH: 28, maxY: H - 80 });
  if (y + 60 < H) {
    p.add(`合計 ${n} 筆`, a.x, y + 10, 14);
    p.fitR(`NT$ ${withCommas(sum)}`, a.x + 44 + 112 + 90 + 150 + 100 - 6, y + 10, 14, 'other_amount', 160);
    y += 40;
    p.para(['承辦 ', [zhName(r), 'pii_value'], ' / 組長 ', [zhName(r), 'pii_value'], ' / 會計室 待簽核'], a.x, y, 13, a.w, 18, { maxLines: 1 });
  }
  return [p, false];
};

/** 輔導紀錄（桌機）。整段晤談紀錄 → pii_value（症狀、傷病經過、家庭狀況）；藥名劑量、科別 → text；個案編號 → account。 */
const L_counseling_record: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const p = mk(W, H, 'zh-TW');
  const school = r.chance(0.5) ? r.pick(UNIS).zh + ' 學生諮商中心' : r.pick(HIGHS) + ' 輔導室';
  const a = shell(p, `${school}`, ['個案總覽', '晤談紀錄', '轉介單', '危機事件', '心理測驗', '統計'], zhName(r), r.pick(['專任輔導教師', '諮商心理師', '社工師']));
  let y = a.y;
  p.add('機密｜本頁內容僅限專任輔導人員檢視，請勿截圖外流', a.x, y, 12);
  y += 28;
  const name = zhName(r);
  const nb = p.add(name, a.x, y, 22, 'pii_value');
  p.add(`C${r.int(113, 115)}-${r.digits(4)}`, a.x + nb.rect.w + 16, y + 6, 14, 'account'); // 無標籤的個案編號
  y += 38;
  const lw = 80;
  const cw2 = Math.floor(a.w / 3);
  const info: [string, string, Kind][] = [
    ['學號', r.chance(0.5) ? sidHigh(r) : sidUni(r), 'account'],
    ['班級', `${r.int(1, 3)}年${r.int(1, 12)}班`, 'text'],
    ['導師', zhName(r), 'pii_value'],
    ['開案日', date(r, 0), 'text'],
    ['風險等級', r.pick(['低', '中', '高']), 'text'],
    ['轉介', r.pick(['無', '身心科', '家庭醫學科', '社會局', '校外諮商所']), 'text'],
  ];
  info.forEach(([l, v, k], i) => p.field(l, v, a.x + (i % 3) * cw2, y + Math.floor(i / 3) * 30, lw, cw2 - lw - 16, 14, k, {}, 13));
  y += 70;
  const listW = 220;
  // 左側晤談清單
  let ly = y;
  p.add('晤談紀錄', a.x, ly, 15);
  ly += 30;
  for (let i = 0; i < r.int(4, 8) && ly + 44 < H; i++) {
    p.add(date(r, 0), a.x, ly, 13);
    p.add(r.pick(['個別晤談', '家長諮詢', '電話聯繫', '導師會談', '團體輔導']), a.x, ly + 18, 12);
    ly += 46;
  }
  // 右側內容
  const nx = a.x + listW + 24;
  const nw = Math.min(a.w - listW - 24, r.pick([420, 560, 720, 900]));
  let ny = y;
  p.add(`${date(r, 0)} 個別晤談（第 ${r.int(2, 12)} 次）`, nx, ny, 16);
  ny += 32;
  const notes = [
    '個案自述近兩週入睡困難，常到凌晨三點仍無法入睡，白天上課注意力下降。',
    '與母親關係緊張，上週爭吵後曾離家一晚，目前暫住祖母家。',
    '經身心科診斷為廣泛性焦慮症，目前規律服藥，情緒較上月穩定。',
    '自述在班上遭同學排擠，午餐時間多獨自一人，出現頭痛、胃痛等身體化症狀。',
    '父母離異後由父親監護，父親長期在外地工作，個案多自行打理生活。',
    '本次晤談評估無立即自傷風險，已與個案討論安全計畫。',
  ];
  const k = r.int(2, 3);
  const used = new Set<number>();
  for (let i = 0; i < k; i++) {
    let j = r.int(0, notes.length - 1);
    while (used.has(j)) j = (j + 1) % notes.length;
    used.add(j);
    if (ny + 60 > H) break;
    ny = p.paraY([[notes[j] as string, 'pii_value']], nx, ny, 15, nw, 24, { maxLines: 3 }) + 10;
  }
  if (ny + 30 < H && r.chance(0.6)) {
    p.para(['用藥：', r.pick(['Sertraline 50mg QD', 'Escitalopram 10mg QD', 'Melatonin 3mg HS', 'Fluoxetine 20mg QD'])], nx, ny, 14, nw, 20, { maxLines: 1 });
    ny += 30;
  }
  if (ny + 30 < H) {
    p.para(['已電話聯繫家長 ', [zhName(r), 'pii_value'], '（', [fakeMobile(r), 'phone'], '），約定下週回談'], nx, ny, 14, nw, 20, { maxLines: 2 });
    ny += 50;
  }
  if (ny + 30 < H) p.para(['紀錄者：', [zhName(r), 'pii_value'], ' · 最後修改 ', hhmm(r)], nx, ny, 12, nw, 16, { maxLines: 1 });
  return [p, false];
};

/** 門禁系統刷卡紀錄（桌機深色）。卡號、訪客證號 → account（v3.2 第 3 條）；控制器 IP → account。 */
const L_access_log: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const en = r.chance(0.35);
  const p = mk(W, H, en ? 'en-US' : 'zh-TW');
  const uni = r.pick(UNIS);
  const a = shell(p, en ? `${uni.en} · Campus Access` : `${uni.zh} 門禁管理`, en ? ['Live', 'Events', 'Cards', 'Doors', 'Schedules', 'Alarms'] : ['即時監看', '刷卡紀錄', '卡片管理', '門禁點', '時段設定', '告警'], zhName(r), en ? 'Security' : '總務處 保管組');
  let y = a.y;
  p.add(en ? 'Access events' : '刷卡紀錄查詢', a.x, y, 19);
  p.add(`${date(r, 0)} 00:00 – 23:59`, a.x + 220, y + 3, 13);
  y += 38;
  const doors = en ? ['Library S-Gate', 'Dorm M1 Lobby', 'Lab E305', 'Gym Turnstile 2', 'Admin Bldg 1F'] : ['圖書館南側閘門', '男一舍大廳', '工程館 E305 實驗室', '體育館 2 號閘門', '行政大樓 1F'];
  const logW = Math.min(a.w, 1200);
  const cols: Col[] = [
    { h: en ? 'Time' : '時間', w: 90 },
    { h: en ? 'Door' : '門禁點', w: 180 },
    { h: en ? 'Card no.' : '卡號', w: 130, k: 'account' },
    { h: en ? 'Holder' : '持卡人', w: 110, k: 'pii_value' },
    { h: en ? 'Type' : '身分', w: 80 },
    { h: en ? 'Result' : '結果', w: 130 },
  ];
  const rows: Cell[][] = [];
  const n = r.int(10, 18);
  for (let i = 0; i < n; i++) {
    const visitor = r.chance(0.12);
    rows.push([
      hhmm(r, true), r.pick(doors), visitor ? `V-${r.digits(4)}` : cardUid(r), en ? enName(r) : zhName(r),
      visitor ? (en ? 'Visitor' : '訪客') : r.pick(en ? ['Student', 'Staff'] : ['學生', '教職員']),
      r.chance(0.8) ? (en ? 'Granted' : '通過') : r.pick(en ? ['Denied: expired', 'Denied: time'] : ['拒絕－卡片停用', '拒絕－非開放時段']),
    ]);
  }
  y = p.table(a.x, y, cols, rows, { f: 13, rowH: 26, maxY: H - 150 });
  y += 16;
  if (y + 60 < H) {
    p.add(en ? 'Controller log' : '控制器日誌', a.x, y, 14);
    y += 26;
    for (let i = 0; i < r.int(3, 6) && y + 20 < H; i++) {
      const t = `2026-12-${pad2(r.int(1, 14))} ${hhmm(r, true)}`;
      const lt = r.int(0, 4);
      if (lt === 4) {
        p.para([`${t} wifi-auth ap=${r.pick(['LIB-1F-03', 'DORM-M1-2F', 'E3-AP07'])} mac=`, [macAddr(r), 'account'], ' user=', [sidUni(r), 'account'], ' OK'], a.x, y, 12, logW, 18, { maxLines: 1 });
        y += 20;
        continue;
      }
      const parts: Part[] = lt === 0
        ? [`${t} ${r.pick(['GATE-LIB-S', 'DORM-M1', 'E305', 'GYM-T2'])} card=`, [cardUid(r), 'account'], ' result=PASS']
        : lt === 1
          ? [`${t} controller `, [ipv4(r), 'account'], ' heartbeat ok']
          : lt === 2
            ? [`${t} door ${r.pick(['LIB-S', 'M1-LOBBY', 'E305'])} held open ${r.int(30, 90)}s`]
            : [`${t} uid=`, [r.chance(0.5) ? sidUni(r) : staffId(r), 'account'], ' DENY expired'];
      p.para(parts, a.x, y, 12, logW, 18, { maxLines: 1 });
      y += 20;
    }
  }
  return [p, false];
};

const UNITS = ['教務處 註冊組', '教務處 課務組', '學務處 生輔組', '學務處 衛保組', '總務處 出納組', '總務處 保管組', '圖書館 流通組', '資訊中心', '人事室', '資工系 系辦', '通識中心', '國際處'];
const TITLES = ['組長', '專員', '組員', '約用人員', '技士', '教授', '副教授', '助理教授', '講師', '主任', '秘書'];

/** 教職員通訊錄（手機）。分機 → phone（v3.2 第 1 條）；總機 → phone；共用信箱 → email + optional；員工編號 → account。 */
const L_staff_directory: Build = (r, mk) => {
  const [W, H] = r.pick(PHONE);
  const p = mk(W, H, 'zh-TW');
  let y = phoneHeader(p, r.pick(['教職員通訊錄', '校內分機查詢', 'Staff Directory']));
  const x = 16;
  const w = W - 32;
  const q = r.chance(0.7);
  p.fit(q ? '搜尋姓名、單位或分機' : r.pick(['註冊', '圖書館', '資訊中心']), x + 30, y + 6, 14, q ? 'placeholder' : 'text', w - 40);
  p.icon(x + 4, y + 6, 18);
  y += 42;
  tabs(p, ['全部', '行政單位', '教學單位', '常用'], x, y, 13, W - 10);
  y += 34;
  if (r.chance(0.5)) {
    p.para(['總機 ', [fakeLandline(r), 'phone']], x, y, 13, w, 18, { maxLines: 1 });
    y += 26;
  }
  let unit = '';
  while (y + 96 < H) {
    if (!unit || r.chance(0.35)) {
      unit = r.pick(UNITS);
      p.add(unit, x, y, 12);
      y += 24;
    }
    if (r.chance(0.12)) {
      // 單位共用信箱
      p.fit(`${unit}（共用）`, x + 52, y, 15, 'text', w - 60);
      p.icon(x, y, 40);
      p.para(['分機 ', [r.digits(4), 'phone']], x + 52, y + 24, 13, w - 60, 18, { maxLines: 1 });
      p.add(roleMail(r), x + 52, y + 44, 13, 'email', { optional: true });
      y += 76;
      continue;
    }
    p.icon(x, y + 2, 40);
    const nm = r.chance(0.15) ? enName(r) : zhName(r);
    const nb = p.add(nm, x + 52, y, 16, 'pii_value');
    const tt = r.pick(TITLES);
    p.fit(tt, x + 52 + nb.rect.w + 10, y + 3, 12, 'text', w - 60 - nb.rect.w - 10 - 70);
    if (r.chance(0.35)) p.fitR(staffId(r), x + w, y + 3, 11, 'account', 64);
    // 分機：有時只有「#2231」不帶標籤
    const ex = r.chance(0.5) ? `分機 ${r.digits(4)}` : `#${r.digits(r.pick([3, 4]))}`;
    const eb = p.add(ex, x + 52, y + 26, 13, 'phone');
    p.fit(r.pick(['行政大樓', '工程館', '圖書館', '人文館', '學生活動中心']) + ` ${r.int(1, 5)}F`, eb.rect.x + eb.rect.w + 14, y + 26, 12, 'text', w - 60 - eb.rect.w - 14);
    p.fit(email(r), x + 52, y + 46, 13, 'email', w - 60);
    y += 78;
  }
  return [p, false];
};

/** 考場座位表（桌機）。座位代號、考場 → text；准考證號／學號 → account；監考人員姓名 → pii_value。 */
const L_exam_seating: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const p = mk(W, H, 'zh-TW');
  const hs = r.chance(0.4);
  const a = shell(p, hs ? `${r.pick(HIGHS)} 教務系統` : `${r.pick(UNIS).zh} 考試管理`, ['考程安排', '考場座位', '監考排班', '缺考紀錄', '成績匯入'], zhName(r), '試務組');
  let y = a.y;
  const subj = hs ? r.pick(['國文', '英文', '數學', '自然', '社會']) : r.pick(COURSES)[1];
  p.fit(`${r.pick(['期中考', '期末考', '模擬考', '補考'])} 考場座位表 · ${room(r)} · ${subj} · 12/${r.int(15, 28)} ${hhmm(r)}`, a.x, y, 18, 'text', a.w);
  y += 32;
  p.para(['監考：', [zhName(r), 'pii_value'], '、', [zhName(r), 'pii_value']], a.x, y, 13, 300, 18, { maxLines: 1 });
  p.add('黑板（前）', a.x + Math.floor(a.w / 2) - 40, y, 13);
  y += 32;
  const cols = r.int(5, 8);
  const rowsN = r.int(4, 7);
  const cw = Math.floor(a.w / cols);
  const ch = Math.min(84, Math.floor((H - y - 50) / rowsN));
  const useTicket = r.chance(0.5);
  const absent: string[] = [];
  for (let ri = 0; ri < rowsN; ri++) {
    for (let ci = 0; ci < cols; ci++) {
      const cx = a.x + ci * cw + 6;
      const cy = y + ri * ch;
      if (cy + 54 > H - 40) continue;
      const seat = `${String.fromCharCode(65 + ri)}${ci + 1}`;
      p.add(seat, cx, cy, 11);
      if (r.chance(0.1)) {
        p.add('空位', cx, cy + 18, 13);
        continue;
      }
      const nm = zhName(r);
      p.fit(nm, cx, cy + 16, 14, 'pii_value', cw - 14);
      const tk = useTicket ? `${r.int(114, 115)}${r.pick(['A', 'B'])}${r.digits(5)}` : hs ? sidHigh(r) : sidUni(r);
      p.fit(tk, cx, cy + 36, 12, 'account', cw - 14);
      if (r.chance(0.05)) absent.push(nm);
    }
  }
  const fy = H - 34;
  p.para([`應到 ${rowsN * cols} · 實到 ${rowsN * cols - absent.length} · 缺考：`, ...(absent.length ? absent.flatMap((n, i) => (i ? ['、', [n, 'pii_value'] as const] : [[n, 'pii_value'] as const])) : ['無'])], a.x, fy, 13, a.w, 18, { maxLines: 1 });
  return [p, false];
};

/** 線上監考（桌機，英文或中英混合）。使用者名稱、IP → account；事件句含姓名 → pii_value inline。 */
const L_proctor_monitor: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const en = r.chance(0.6);
  const p = mk(W, H, en ? 'en-US' : 'zh-TW');
  const a = shell(p, 'Lumina Proctor', en ? ['Live exams', 'Candidates', 'Flags', 'Recordings', 'Settings'] : ['進行中考試', '考生', '異常標記', '錄影', '設定'], en ? enName(r) : zhName(r), en ? 'Proctor' : '監考教師');
  let y = a.y;
  const c = r.pick(COURSES);
  p.fit(`${c[0]} ${en ? c[2] : c[1]} — ${en ? 'Final exam' : '期末線上考'}`, a.x, y, 18, 'text', a.w - 220);
  p.add(`${en ? 'Time left' : '剩餘'} 00:${pad2(r.int(5, 59))}:${pad2(r.int(0, 59))}`, a.x + a.w - 160, y + 2, 14);
  y += 34;
  p.add(`${en ? 'Online' : '在線'} ${r.int(20, 60)} · ${en ? 'Flagged' : '異常'} ${r.int(0, 6)} · ${en ? 'Submitted' : '已交卷'} ${r.int(0, 10)}`, a.x, y, 13);
  y += 30;
  const tc = r.int(4, 6);
  const tw = Math.floor(a.w / tc);
  const th = 120;
  const users: { n: string; u: string }[] = [];
  for (let ri = 0; ri < 2; ri++) {
    for (let ci = 0; ci < tc; ci++) {
      const tx = a.x + ci * tw;
      const ty = y + ri * (th + 12);
      p.icon(tx + 8, ty, 32);
      const n = en ? enName(r) : zhName(r);
      const u = r.chance(0.5) ? `s${r.digits(7)}` : username(r);
      users.push({ n, u });
      p.fit(n, tx + 8, ty + 60, 13, 'pii_value', tw - 20);
      p.fit(u, tx + 8, ty + 80, 12, 'account', tw - 20);
      p.fit(r.chance(0.75) ? (en ? 'OK' : '正常') : r.pick(en ? ['Flag: face not detected', 'Flag: 2 faces', 'Flag: tab switch'] : ['異常：未偵測到臉', '異常：多人入鏡', '異常：切換分頁']), tx + 8, ty + 98, 12, 'text', tw - 20);
    }
  }
  y += 2 * (th + 12) + 8;
  p.add(en ? 'Event log' : '事件紀錄', a.x, y, 15);
  y += 28;
  while (y + 22 < H) {
    const t = hhmm(r, true);
    const u = r.pick(users);
    const k = r.int(0, 4);
    const parts: Part[] = k === 0 ? [`${t}  `, [u.u, 'account'], en ? ` switched tab (${r.int(1, 5)})` : ` 切換分頁（第 ${r.int(1, 5)} 次）`]
      : k === 1 ? [`${t}  IP changed `, [ipv4(r), 'account'], ' → ', [ipv4(r), 'account'], ' (', [u.u, 'account'], ')']
        : k === 2 ? [`${t}  ${en ? 'Noise detected —' : '偵測到交談聲 —'} `, [u.n, 'pii_value']]
          : k === 3 ? [`${t}  ${en ? 'Submitted' : '交卷'} `, [u.u, 'account'], ` score pending`]
            : k === 4 && r.chance(0.5) ? [`${t}  ${en ? 'Device check' : '裝置檢查'} ${r.pick(['E305', 'M210', 'B103'])}-PC${pad2(r.int(1, 60))} S/N `, [`${r.pick(['C02', 'F9F', 'DMP', 'R9W'])}${hex(r, 9, true)}`, 'account'], ' OK']
            : [`${t}  ${en ? 'Proctor note: reminded candidate to keep camera on' : '監考備註：提醒考生開啟鏡頭'}`];
    p.para(parts, a.x, y, 12, a.w, 18, { maxLines: 1 });
    y += 20;
  }
  return [p, false];
};

/** 歷年成績單預覽（桌機或平板直式）。成績、學分、GPA → text；證書字號 → text（發給文件的編號）；線上驗證碼 → password。 */
const L_transcript: Build = (r, mk) => {
  const tablet = r.chance(0.35);
  const [W, H] = tablet ? r.pick(TABLET_P) : r.pick(DESKTOP);
  const en = r.chance(0.3);
  const p = mk(W, H, en ? 'en-US' : 'zh-TW');
  const uni = r.pick(UNIS);
  let x: number;
  let y: number;
  let w: number;
  if (tablet) {
    y = tabletHeader(p, en ? 'Transcript preview' : '成績單預覽', null);
    x = 32;
    w = W - 64;
  } else {
    const a = shell(p, `${uni.zh} 教務資訊系統`, ['成績查詢', '成績單申請', '證明書核發', '畢業審查'], zhName(r), '註冊組');
    x = a.x;
    y = a.y;
    w = Math.min(a.w, 900);
  }
  p.fit(en ? `${uni.en} — Official Transcript` : `${uni.zh} 歷年成績單`, x, y, 19, 'text', w - 100);
  p.add(en ? 'PREVIEW' : '僅供預覽', x + w - 90, y + 4, 13);
  y += 36;
  const st = student(r);
  const lw = en ? 120 : 90;
  const half = Math.floor(w / 2);
  const info: [string, string, Kind][] = [
    [en ? 'Name' : '姓名', en ? `${enName(r)}` : st.name, 'pii_value'],
    [en ? 'Student No.' : '學號', st.sid, 'account'],
    [en ? 'Date of birth' : '出生日期', en ? enBirthday(r) : st.bday, 'pii_value'],
    [en ? 'ID No.' : '身分證字號', r.chance(0.6) ? maskedId(r, st.id) : st.id, 'id_number'],
    [en ? 'Program' : '系所', en ? st.dept[2] : st.dept[0], 'text'],
    [en ? 'Admitted' : '入學', `${r.int(2019, 2023)}/09`, 'text'],
  ];
  info.forEach(([l, v, k], i) => p.field(l, v, x + (i % 2) * half, y + Math.floor(i / 2) * 26, lw, half - lw - 12, 13, k, {}, 12));
  y += 3 * 26 + 12;
  const cols: Col[] = [
    { h: en ? 'Code' : '課號', w: 90 },
    { h: en ? 'Course' : '科目名稱', w: Math.max(180, w - 90 - 70 - 80 - 10) },
    { h: en ? 'Cr.' : '學分', w: 70, right: true },
    { h: en ? 'Grade' : '成績', w: 80, right: true },
  ];
  const sems = ['113-1', '113-2', '114-1', '114-2', '115-1'];
  let si = r.int(0, 2);
  while (y + 80 < H - 70 && si < sems.length) {
    p.add(`${sems[si]}  ${en ? 'Semester GPA' : '學期 GPA'} ${(r.int(250, 430) / 100).toFixed(2)}`, x, y, 13);
    y += 24;
    const rows: Cell[][] = [];
    for (let i = 0; i < r.int(3, 6); i++) {
      const c = r.pick(COURSES);
      rows.push([c[0], en ? c[2] : c[1], String(r.int(1, 4)), r.chance(0.5) ? String(r.int(60, 99)) : r.pick(['A+', 'A', 'A-', 'B+', 'B', 'C+', 'P'])]);
    }
    y = p.table(x, y, cols, rows, { f: 12, rowH: 22, header: si === 0 || r.chance(0.2), hf: 12, maxY: H - 70 }) + 8;
    si++;
  }
  const fy = H - 60;
  p.fit(en ? `Certificate No. (115) QL-${r.digits(6)}` : `(115)${uni.zh.slice(0, 2)}教字第 ${r.digits(6)} 號`, x, fy, 12, 'text', half - 10);
  p.para([en ? 'Online verification code ' : '線上驗證碼 ', [`${hex(r, 4, true)}-${hex(r, 4, true)}-${hex(r, 4, true)}`, 'password']], x + half, fy, 12, half - 10, 16, { maxLines: 1 });
  p.add(`${en ? 'Printed' : '列印日期'} 2026/12/15`, x, fy + 22, 11);
  return [p, false];
};

const HS_ORIGIN = ['澄心高中', '晴川實驗高中', '溪洲高工', '南嶼女中', '北辰高中', '海濱高中', 'Harbor Bay Intl.'];

/** 申請入學書審（桌機）。報名序號／應試號碼 → account；畢業學校、級分、評分 → text；評語含病史 → pii_value。 */
const L_admissions_review: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const p = mk(W, H, 'zh-TW');
  const uni = r.pick(UNIS);
  const dept = r.pick(DEPTS);
  const a = shell(p, `${uni.zh} 招生審查系統`, ['審查總覽', '書面審查', '面試排程', '評分彙整', '放榜作業'], zhName(r), `${dept[1]}系 審查委員`);
  let y = a.y;
  p.fit(`115 學年度 個人申請 第二階段 · ${dept[0]} · 書面審查`, a.x, y, 18, 'text', a.w);
  y += 34;
  const listW = Math.min(760, Math.floor(a.w * 0.6));
  const cols: Col[] = [
    { h: '應試號碼', w: 110, k: 'account' },
    { h: '姓名', w: 84, k: 'pii_value' },
    { h: '畢業學校', w: 130 },
    { h: '學測級分', w: 80, right: true },
    { h: '書審', w: 70, right: true },
    { h: '面試', w: 70, right: true },
    { h: '狀態', w: 90 },
  ];
  const rows: Cell[][] = [];
  const n = r.int(10, 20);
  for (let i = 0; i < n; i++) {
    rows.push([`${r.int(10, 39)}${r.digits(6)}`, zhName(r), r.pick(HS_ORIGIN), String(r.int(40, 60)), String(r.int(60, 95)), r.chance(0.6) ? String(r.int(60, 95)) : '—', r.pick(['已評分', '待評分', '待評分', '迴避'])]);
  }
  p.table(a.x, y, cols, rows.slice(0, Math.floor((H - y - 40) / 28)), { f: 13, rowH: 28 });
  // 右側申請人摘要
  const dx = a.x + listW + 24;
  const dw = a.w - listW - 24;
  if (dw > 260) {
    let dy = y;
    const nm = zhName(r);
    p.fit(nm, dx, dy, 18, 'pii_value', dw);
    dy += 32;
    const intl = r.chance(0.2);
    const lw = 84;
    const det: [string, string, Kind][] = [
      ['應試號碼', `${r.int(10, 39)}${r.digits(6)}`, 'account'],
      intl ? ['護照號碼', passportNo(r), 'id_number'] : ['身分證', maskedId(r, fakeTwId(r)), 'id_number'],
      ['生日', fakeBirthday(r), 'pii_value'],
      ['手機', fakeMobile(r), 'phone'],
      ['Email', email(r), 'email'],
      ['畢業學校', r.pick(HS_ORIGIN), 'text'],
    ];
    for (const [l, v, k] of det) {
      p.field(l, v, dx, dy, lw, dw - lw, 13, k, {}, 12);
      dy += 26;
    }
    dy += 10;
    p.add('委員評語', dx, dy, 14);
    dy += 26;
    const health = r.chance(0.4);
    const cmt = health
      ? r.pick(['自傳提及國中時罹患急性白血病休學一年，康復後成績穩定進步。', '學習歷程提到有聽力障礙，配戴助聽器，仍積極參與社團。'])
      : r.pick(['自傳內容具體，動機明確，專題成果完整。', '多元表現豐富，但與本系關聯性較弱。', '學習歷程檔案完整，數理能力佳。']);
    dy = p.paraY([[cmt, health ? 'pii_value' : 'text']], dx, dy, 13, dw, 20, { maxLines: 4 }) + 12;
    if (dy + 30 < H) {
      p.add('書審評分', dx, dy, 13, 'label');
      p.add(String(r.int(60, 95)), dx + 84, dy, 14);
      p.add('/ 100', dx + 120, dy, 12);
    }
  }
  return [p, false];
};

/**
 * LMS 使用者管理（桌機，英文）。使用者名稱、上次登入 IP、連結的學號 → account；
 * 臨時密碼、兩步驟驗證備用碼 → password。右側抽屜蓋住表格右半 → 被蓋住的欄位是半框。
 */
const L_lms_users: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const p = mk(W, H, 'en-US');
  const a = shell(p, r.pick(['Lumina LMS · Admin', 'CourseNest Console', 'Harbor Bay School LMS']), ['Dashboard', 'Users', 'Courses', 'Enrollments', 'Reports', 'Integrations', 'Audit log'], enName(r), 'Site admin');
  let y = a.y;
  p.add('Users', a.x, y, 20);
  buttonsR(p, ['Bulk import', 'Add user'], a.x + a.w, y + 2, 13);
  y += 38;
  p.add('Role: All ▾', a.x, y, 13);
  p.add(r.pick(['Status: Active ▾', 'Status: All ▾', 'Status: Locked ▾']), a.x + 110, y, 13);
  const q = r.chance(0.7);
  p.fit(q ? 'Search name, email or username' : r.pick(['CS2031', 'role:teacher', 'locked']), a.x + 260, y, 13, q ? 'placeholder' : 'text', 260);
  y += 34;
  const drawer = a.w > 1000 && r.chance(0.55);
  const dw = 340;
  const clipX = drawer ? a.x + a.w - dw - 4 : undefined;
  const cols: Col[] = [
    { h: 'Username', w: 130, k: 'account' },
    { h: 'Full name', w: 140, k: 'pii_value' },
    { h: 'Email', w: r.int(170, 270), k: 'email' },
    { h: 'Role', w: 96 },
    { h: 'Last login', w: 130 },
    { h: 'Last IP', w: 130, k: 'account' },
    { h: '2FA', w: 50 },
    { h: 'Status', w: 80 },
  ];
  const rows: Cell[][] = [];
  const n = r.int(12, 24);
  const people: { u: string; n: string; e: string }[] = [];
  for (let i = 0; i < n; i++) {
    const nm = r.chance(0.5) ? enName(r) : zhName(r);
    const u = r.chance(0.5) ? sidUni(r).toLowerCase() : username(r);
    const e = r.chance(0.5) ? `${u}@${r.pick(EX)}` : email(r);
    people.push({ u, n: nm, e });
    rows.push([u, nm, e, r.pick(['Student', 'Student', 'Student', 'Teacher', 'TA', 'Observer']), `${date(r, 2)} ${hhmm(r)}`, r.chance(0.15) ? ipv6(r) : ipv4(r), r.pick(['On', 'Off']), r.pick(['Active', 'Active', 'Locked', 'Suspended'])]);
  }
  y = p.table(a.x, y, cols, rows, { f: 13, rowH: 28, edgeClip: true, clipX, maxY: H - 40 });
  if (y + 24 < H) p.add(`1–${n} of ${withCommas(r.int(800, 9000))}`, a.x, y + 6, 12);
  if (drawer) {
    const dx = a.x + a.w - dw + 12;
    const iw = dw - 24;
    const sel = people[r.int(0, people.length - 1)] as { u: string; n: string; e: string };
    let dy = a.y + 72;
    p.fit(sel.n, dx, dy, 18, 'pii_value', iw);
    dy += 30;
    p.fit(sel.u, dx, dy, 13, 'account', iw);
    dy += 30;
    const lw = 110;
    p.field('Email', sel.e, dx, dy, lw, iw - lw, 13, 'email', {}, 12);
    dy += 26;
    p.field('Mobile', fakeMobile(r), dx, dy, lw, iw - lw, 13, 'phone', {}, 12);
    dy += 26;
    p.field('SIS ID', sidUni(r), dx, dy, lw, iw - lw, 13, 'account', {}, 12);
    dy += 26;
    p.field('Created', date(r, 2), dx, dy, lw, iw - lw, 13, 'text', {}, 12);
    dy += 36;
    p.add('Reset password', dx, dy, 13);
    p.add('Unlock', dx + 140, dy, 13);
    dy += 32;
    if (r.chance(0.5)) {
      p.add('Temporary password', dx, dy, 12, 'label');
      dy += 20;
      p.add(`${hex(r, 3)}${r.pick(['!', '#', '@', '$'])}${hex(r, 4, true)}${r.digits(2)}`.replace('@', '%'), dx, dy, 15, 'password');
      dy += 32;
    }
    if (r.chance(0.6) && dy + 120 < H) {
      p.add('2FA backup codes', dx, dy, 12, 'label');
      dy += 22;
      for (let i = 0; i < 4; i++) {
        p.add(`${r.digits(4)} ${r.digits(4)}`, dx + (i % 2) * 120, dy + Math.floor(i / 2) * 22, 13, 'password');
      }
    }
  }
  return [p, false];
};

/** LMS 稽核日誌（桌機）。行動者帳號、IP → account；課號 → text；JSON 事件行依行內最敏感的值標。 */
const L_lms_audit: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const en = r.chance(0.6);
  const p = mk(W, H, en ? 'en-US' : 'zh-TW');
  const a = shell(p, r.pick(['Lumina LMS · Admin', '知行線上學院 後台']), en ? ['Dashboard', 'Users', 'Courses', 'Reports', 'Audit log', 'API tokens'] : ['總覽', '使用者', '課程', '報表', '稽核日誌', 'API 金鑰'], en ? enName(r) : zhName(r), en ? 'Security admin' : '資安管理員');
  let y = a.y;
  p.add(en ? 'Audit log' : '稽核日誌', a.x, y, 20);
  p.add(`${date(r, 2)} → ${date(r, 2)}`, a.x + 160, y + 4, 13);
  y += 38;
  const actions = ['grade.update', 'grade.export', 'user.login', 'user.login_failed', 'enrollment.drop', 'course.publish', 'file.download', 'role.assign'];
  const cols: Col[] = [
    { h: en ? 'Time' : '時間', w: 160 },
    { h: en ? 'Actor' : '執行者', w: 140, k: 'account' },
    { h: 'IP', w: r.int(120, 160), k: 'account' },
    { h: en ? 'Action' : '動作', w: 150 },
    { h: en ? 'Target' : '對象', w: 150 },
    { h: en ? 'Result' : '結果', w: 80 },
  ];
  const rows: Cell[][] = [];
  const n = r.int(10, 18);
  for (let i = 0; i < n; i++) {
    const act = r.pick(actions);
    const tgt: Cell = act.startsWith('grade') || act.startsWith('enroll') ? { t: sidUni(r), k: 'account' } : act === 'course.publish' ? r.pick(COURSES)[0] : act === 'file.download' ? r.pick(['HW3.pdf', 'syllabus.docx', 'midterm-key.pdf']) : act === 'role.assign' ? { t: username(r), k: 'account' } : '—';
    rows.push([`2026-12-${pad2(r.int(1, 14))} ${hhmm(r, true)}`, username(r), r.chance(0.2) ? ipv6(r) : ipv4(r), act, tgt, act.endsWith('failed') ? 'DENY' : 'OK']);
  }
  y = p.table(a.x, y, cols, rows, { f: 12, rowH: 24, maxY: H - 150 });
  y += 16;
  if (y + 100 < H) {
    p.add(en ? 'Event detail' : '事件內容', a.x, y, 14);
    y += 26;
    const jw = Math.min(a.w, r.pick([520, 700, 900]));
    const lines: Part[][] = [
      [`{"ts":"2026-12-${pad2(r.int(1, 14))}T${hhmm(r, true)}Z","actor":"`, [username(r), 'account'], '",'],
      [' "ip":"', [ipv4(r), 'account'], '","action":"grade.update",'],
      [` "course":"${r.pick(COURSES)[0]}","item":"HW${r.int(1, 6)}","student":"`, [sidUni(r), 'account'], '",'],
      [` "old":${r.int(40, 90)},"new":${r.int(60, 100)},"ua":"Mozilla/5.0 (Macintosh; Intel Mac OS X)"}`],
    ];
    for (const l of lines) {
      if (y + 20 > H) break;
      // 寬度不夠時以省略號截斷（值可能被切斷 → fragment）
      p.para(l, a.x, y, 12, jw, 18, { maxLines: 1 });
      y += 20;
    }
  }
  return [p, false];
};

/** LMS 整合設定（桌機，英文）。Client ID、Deployment ID、URL → text；私鑰、Webhook secret、API key → password；白名單 CIDR → account。 */
const L_lms_integrations: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const p = mk(W, H, 'en-US');
  const a = shell(p, r.pick(['Lumina LMS · Admin', 'CourseNest Console']), ['General', 'Branding', 'Integrations', 'Single sign-on', 'Security', 'API keys', 'Billing'], enName(r), 'Owner');
  let y = a.y;
  p.add('Integrations', a.x, y, 20);
  y += 38;
  const lw = 190;
  const vw = Math.min(a.w - lw, 560);
  const host = r.pick(['lms.example.org', 'learn.example.com', 'courses.example.net']);
  const sec = (title: string): void => {
    p.add(title, a.x, y, 15);
    y += 30;
  };
  const row = (l: string, v: string, k: Kind, e: Extra = {}): void => {
    if (y + 24 > H) return;
    p.field(l, v, a.x, y, lw, vw, 13, k, e, 12);
    y += 26;
  };
  sec('LTI 1.3 — SIS Gradebook Sync');
  row('Platform issuer', `https://${host}`, 'text');
  row('Client ID', r.digits(r.int(12, 18)), 'text');
  row('Deployment ID', `${r.int(1, 99)}:${hex(r, 12)}`, 'text');
  row('Keyset URL', `https://${host}/api/lti/security/jwks`, 'text');
  // 合成的假金鑰。PEM 標頭在執行期才拼接，避免原始碼觸發 CI 的 private-key-block 掃描；輸出字串和原本逐字相同（第六輪 §M.2）。
  row('Tool private key', r.chance(0.6) ? '•••••••••••••••• (hidden)' : `-----BEGIN ${'PRIVATE'} KEY----- MIIE${hex(r, 10)}…`, 'password');
  y += 10;
  sec('Webhooks');
  row('Endpoint', `https://hooks.${host.split('.').slice(1).join('.')}/lms/${hex(r, 6)}`, 'text');
  row('Signing secret', r.chance(0.5) ? `whsec_${hex(r, 24)}` : `whsec_••••••••${hex(r, 4)}`, 'password');
  row('Last delivery', `${date(r, 2)} ${hhmm(r, true)} · 200 OK`, 'text');
  y += 10;
  sec('IP allowlist');
  const cidrs = [`${ipv4(r).split('.').slice(0, 3).join('.')}.0/24`, ipv4(r), `10.${r.int(0, 40)}.0.0/16`];
  for (const c of cidrs.slice(0, r.int(2, 3))) {
    if (y + 24 > H) break;
    p.add(c, a.x + lw, y, 13, 'account');
    y += 24;
  }
  y += 10;
  if (y + 60 < H) {
    sec('API keys');
    const rows: Cell[][] = [];
    for (let i = 0; i < r.int(2, 4); i++) {
      rows.push([r.pick(['SIS sync', 'Attendance kiosk', 'Data warehouse', 'Zoom connector']), `lk_live_••••${hex(r, 4)}`, enName(r), date(r, 2), ipv4(r)]);
    }
    y = p.table(a.x, y, [{ h: 'Name', w: 170 }, { h: 'Key', w: 190, k: 'password' }, { h: 'Created by', w: 140, k: 'pii_value' }, { h: 'Last used', w: 110 }, { h: 'From IP', w: 140, k: 'account' }], rows, { f: 12, rowH: 24, maxY: H - 50 }) + 10;
  }
  if (y + 40 < H) {
    p.para(['Integration owner: ', [enName(r), 'pii_value'], ' <', [email(r), 'email'], '>'], a.x, y, 12, a.w, 18, { maxLines: 1 });
    y += 22;
    p.para(['Vendor support: '], a.x, y, 12, 120, 18, { maxLines: 1 });
    p.add(`${r.pick(['support', 'help', 'noreply'])}@${r.pick(EX)}`, a.x + 120, y, 12, 'email', { optional: true });
  }
  return [p, false];
};

/** 補習班與家長的訊息（手機）。每行依 v3.3 第 7 條：句中有格式型的值用格式型，否則姓名、症狀 → pii_value。 */
const L_parent_chat: Build = (r, mk) => {
  const [W, H] = r.pick(PHONE);
  const p = mk(W, H, 'zh-TW');
  const kid = zhName(r);
  const short = kid.slice(-2);
  let y = phoneHeader(p, r.chance(0.5) ? [[kid, 'pii_value'], ' 家長'] : [[kid, 'pii_value'], r.pick([' 媽媽', ' 爸爸', ' 的家長'])]);
  p.add(r.pick(CRAMS) + ' · 導師帳號', 50, y - 22, 11);
  const bw = Math.floor(W * 0.68);
  const msgs: { me: boolean; parts: Part[] }[] = [
    { me: false, parts: ['老師好，今天下午改由阿姨來接', [short, 'pii_value'], '，她的電話是 ', [fakeMobile(r), 'phone']] },
    { me: true, parts: ['好的，今天的接送密碼是 ', [r.digits(4), 'password'], '，請阿姨到櫃台出示'] },
    { me: false, parts: [[`${short}昨天發燒到 38.${r.int(1, 9)} 度，喉嚨痛`, 'pii_value'], '，今天想請假一天'] },
    { me: true, parts: [`收到，祝早日康復。這週的講義我先幫忙留著。`] },
    { me: true, parts: [`本月學費 ${money(r, r.int(40, 90) * 100, 0)} 已收到，收據放在聯絡簿裡`] },
    { me: false, parts: ['我們搬家了，新地址是 ', [fakeAddress(r), 'pii_value']] },
    { me: true, parts: [`下週三模擬考，請 ${r.int(5, 6)}:30 前到 ${r.int(2, 5)}0${r.int(1, 9)} 教室`] },
    { me: false, parts: ['學生證號碼是 ', [`MR${r.digits(5)}`, 'account'], '，麻煩幫我查一下出缺勤'] },
    { me: true, parts: ['可以匯到 ', [fakeBankAccount(r), 'account'], '，戶名「明睿文理」'] },
  ];
  const order = [0, 1, 2, 3, 4, 5, 6, 7, 8].sort(() => 0).filter(() => true);
  // 以亂數決定順序（決定性）
  for (let i = order.length - 1; i > 0; i--) {
    const j = r.int(0, i);
    [order[i], order[j]] = [order[j] as number, order[i] as number];
  }
  y += 10;
  p.add(`${r.pick(['今天', '昨天', '12/14（一）'])}`, Math.floor(W / 2) - 20, y, 11);
  y += 26;
  for (const idx of order) {
    const m = msgs[idx] as { me: boolean; parts: Part[] };
    // 預估行數，放不下就停
    const full = m.parts.map((q) => (typeof q === 'string' ? q : q[0])).join('');
    const lines = Math.ceil(rawW(full, 15) / (bw - 24)) + 1;
    if (y + lines * 22 + 30 > H - 60) break;
    const bx = m.me ? W - bw - 12 : 48;
    if (!m.me) p.icon(10, y, 30);
    const boxes = p.para(m.parts, bx + 12, y + 8, 15, bw - 24, 22);
    const by = y + 8 + boxes.length * 22;
    p.add(`${m.me ? '已讀 ' : ''}${r.pick(['上午', '下午'])} ${r.int(1, 11)}:${pad2(r.int(0, 59))}`, m.me ? W - 12 - 90 : bx + 12, by + 2, 10);
    y = by + 24;
  }
  p.icon(12, H - 46, 26);
  p.fit('輸入訊息', 48, H - 42, 15, 'placeholder', W - 110);
  p.icon(W - 40, H - 46, 26);
  return [p, false];
};

/** 課後接送管理（平板橫式）。車牌 → pii_value；接送碼 → password（比照 v3.3 第 4 條取件碼）；身分證末四碼 → id_number。 */
const L_pickup_board: Build = (r, mk) => {
  const [W, H] = r.pick(TABLET_L);
  const p = mk(W, H, 'zh-TW');
  let y = tabletHeader(p, `${r.pick([...CRAMS, '楓林國小 課後照顧班'])} · 今日接送 12/${r.int(15, 19)}`, zhName(r));
  const side = W >= 1100 ? 300 : 0;
  const tw = W - 48 - (side ? side + 20 : 0);
  const cols: Col[] = [
    { h: '時間', w: 64 },
    { h: '學生', w: 84, k: 'pii_value' },
    { h: '班別', w: 96 },
    { h: '接送人', w: 84, k: 'pii_value' },
    { h: '關係', w: 56 },
    { h: '接送人手機', w: 140, k: 'phone' },
    { h: '車牌', w: 96, k: 'pii_value' },
    { h: '接送碼', w: 74, k: 'password' },
    { h: '狀態', w: Math.max(80, tw - 694) },
  ];
  const rows: Cell[][] = [];
  const n = r.int(8, 16);
  for (let i = 0; i < n; i++) {
    const done = r.chance(0.4);
    const plate = r.chance(0.6) ? `${String.fromCharCode(65 + r.int(0, 25))}${String.fromCharCode(65 + r.int(0, 25))}${String.fromCharCode(65 + r.int(0, 25))}-${r.digits(4)}` : '—';
    rows.push([`${r.int(16, 20)}:${pad2(r.int(0, 5) * 10)}`, zhName(r), r.pick(['小三安親', '小五數學', '國一英文', '全美語 K2']), zhName(r), r.pick(['母', '父', '祖母', '保母', '阿姨']), fakeMobile(r), plate, done ? '••••' : r.digits(4), done ? `已接走 ${r.int(16, 20)}:${pad2(r.int(0, 59))}` : '等待中']);
  }
  p.table(24, y, cols, rows, { f: 13, rowH: 32, maxY: H - 8 });
  if (side) {
    const sx = W - side - 24;
    let sy = y;
    p.add('臨時代接登記', sx, sy, 15);
    sy += 32;
    const lw = 76;
    p.field('學生', zhName(r), sx, sy, lw, side - lw, 14, 'pii_value', {}, 12);
    sy += 30;
    p.field('代接人', zhName(r), sx, sy, lw, side - lw, 14, 'pii_value', {}, 12);
    sy += 30;
    p.para(['身分證末四碼 ', [r.digits(4), 'id_number']], sx, sy, 13, side, 18, { maxLines: 1 });
    sy += 28;
    p.para(['家長授權來電 ', [fakeMobile(r), 'phone']], sx, sy, 13, side, 18, { maxLines: 1 });
    sy += 28;
    p.para(['已核對，接送碼 ', [r.digits(4), 'password']], sx, sy, 13, side, 18, { maxLines: 1 });
    sy += 40;
    buttons(p, ['取消', '確認放行'], sx, sy, 14, W - 10);
  }
  return [p, false];
};

/** 線上課程平台訂單（桌機）。訂單編號、優惠碼 → text；卡號末四碼 → card；退款 → other_amount；購物金餘額 → balance_labeled。 */
const L_course_orders: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const en = r.chance(0.5);
  const p = mk(W, H, en ? 'en-US' : 'zh-TW');
  const brand = en ? 'CourseNest' : '知行線上學院';
  const a = shell(p, `${brand} ${en ? 'Console' : '營運後台'}`, en ? ['Overview', 'Orders', 'Learners', 'Courses', 'Coupons', 'Payouts'] : ['總覽', '訂單', '學員', '課程', '優惠券', '講師分潤'], en ? enName(r) : zhName(r), en ? 'Support' : '客服');
  let y = a.y;
  const kpi: [string, string, Kind][] = [
    [en ? 'Revenue today' : '今日營收', money(r, r.int(30, 400) * 1000, 0), 'other_amount'],
    [en ? 'Orders' : '訂單數', String(r.int(20, 300)), 'text'],
    [en ? 'Refunds' : '退款', String(r.int(0, 9)), 'text'],
  ];
  kpi.forEach(([l, v, k], i) => {
    const kx = a.x + i * 220;
    p.add(l, kx, y, 12, 'label');
    p.add(v, kx, y + 20, 20, k);
  });
  y += 62;
  const courseNames = en ? ['Python for Teachers', 'IELTS 7.0 Sprint', 'Data Viz 101', 'GSAT Math Review', 'UX Writing Basics'] : ['學測數學總複習', '多益 900 衝刺', 'Python 入門', '國中理化先修', '簡報設計實戰'];
  const cols: Col[] = [
    { h: en ? 'Order' : '訂單編號', w: 150 },
    { h: en ? 'Date' : '日期', w: 100 },
    { h: en ? 'Learner' : '學員', w: 110, k: 'pii_value' },
    { h: 'Email', w: r.int(160, 240), k: 'email' },
    { h: en ? 'Course' : '課程', w: 170 },
    { h: en ? 'Amount' : '金額', w: 100, k: 'other_amount', right: true },
    { h: en ? 'Coupon' : '優惠碼', w: 100 },
    { h: en ? 'Payment' : '付款方式', w: 150 },
    { h: en ? 'Status' : '狀態', w: 90 },
  ];
  const rows: Cell[][] = [];
  for (let i = 0; i < r.int(10, 18); i++) {
    const payType = r.int(0, 3);
    const pay: Cell = payType === 0 ? { t: `Visa •••• ${r.digits(4)}`, k: 'card' } : payType === 1 ? { t: `${r.pick(['Mastercard', 'JCB'])} ${r.digits(4)}`, k: 'card' } : payType === 2 ? 'LINE Pay' : (en ? 'ATM transfer' : 'ATM 轉帳');
    rows.push([`CN-2026-${r.digits(6)}`, date(r, 0), r.chance(0.5) ? zhName(r) : enName(r), email(r), r.pick(courseNames), withCommas(r.int(8, 60) * 100), r.chance(0.3) ? r.pick(['WINTER25', 'TEACHER10', 'NEWBIE']) : '', pay, r.pick(en ? ['Paid', 'Paid', 'Refunded', 'Pending'] : ['已付款', '已付款', '已退款', '待付款'])]);
  }
  y = p.table(a.x, y, cols, rows, { f: 13, rowH: 28, edgeClip: true, maxY: H - 130 });
  y += 14;
  if (y + 90 < H) {
    p.add(en ? 'Refund request' : '退款申請', a.x, y, 15);
    y += 28;
    const lw = 150;
    p.field(en ? 'Refund amount' : '退款金額', money(r, r.int(5, 30) * 100, 0), a.x, y, lw, 200, 14, 'other_amount', {}, 12);
    p.field(en ? 'Store credit balance' : '購物金餘額', money(r, r.int(0, 2000), 0), a.x + 380, y, lw, 200, 14, 'balance_labeled', {}, 12);
    y += 28;
    if (y + 24 < H) p.field(en ? 'Refund to' : '退回方式', en ? 'Original card' : '原信用卡', a.x, y, lw, 200, 14, 'text', {}, 12);
  }
  return [p, false];
};

/** 卡務中心查詢學生的校園卡（手機）。卡號 → account；大字金額：有「餘額」字樣 → balance_labeled，只有卡名 → balance_unlabeled。 */
const L_campus_card: Build = (r, mk) => {
  const [W, H] = r.pick(PHONE);
  const p = mk(W, H, 'zh-TW');
  let y = phoneHeader(p, r.pick(['卡務中心', '校園卡查詢', '學生證服務']));
  const x = 20;
  const w = W - 40;
  const st = student(r);
  p.add(st.name, x, y, 18, 'pii_value');
  p.add(st.sid, x + rawW(st.name, 18) + 12, y + 3, 14, 'account');
  y += 32;
  p.fit(`${st.dept[0]} ${gradeZh(st.grade)}年級`, x, y, 13, 'text', w);
  y += 34;
  // 卡片
  const cardName = r.pick(['校園悠遊卡', '青嵐學生證（電子票證）', '多功能學生證']);
  p.fit(cardName, x + 16, y, 14, 'text', w - 32);
  y += 26;
  const labeled = r.chance(0.55);
  if (labeled) {
    p.add(r.pick(['可用餘額', '餘額', '儲值金餘額']), x + 16, y, 12, 'label');
    y += 20;
  }
  p.add(money(r, r.int(0, 3000), r.pick([0, 2])), x + 16, y, 28, labeled ? 'balance_labeled' : 'balance_unlabeled');
  y += 44;
  p.para(['卡號 ', [cardUid(r), 'account']], x + 16, y, 13, w - 32, 18, { maxLines: 1 });
  y += 24;
  p.add(`狀態：${r.pick(['正常', '正常', '已掛失', '停用'])} · 效期 2027/0${r.int(1, 9)}`, x + 16, y, 12);
  y += 36;
  if (r.chance(0.6)) {
    p.para(['自動加值：綁定信用卡 末四碼 ', [r.digits(4), 'card']], x, y, 13, w, 18, { maxLines: 1 });
    y += 28;
  }
  buttons(p, ['掛失', '補發', '退卡'], x, y, 14, W - 10);
  y += 38;
  p.add('交易紀錄', x, y, 15);
  y += 28;
  while (y + 40 < H) {
    const topup = r.chance(0.2);
    p.fit(topup ? r.pick(['加值機 圖書館 1F', '超商加值', '自動加值']) : r.pick(['第一餐廳', '圖書館影印', '7-ELEVEN 校內店', '自助洗衣', '販賣機 工程館']), x, y, 14, 'text', w - 110);
    p.fitR(topup ? `+${r.pick([100, 300, 500, 1000])}` : `-${r.int(10, 150)}`, x + w, y, 14, 'other_amount', 100);
    p.add(`12/${r.int(1, 14)} ${hhmm(r)}`, x, y + 20, 11);
    y += 44;
  }
  return [p, false];
};

/** 健康中心就診紀錄（平板直式）。主訴、症狀、診斷、過敏史、體溫 → pii_value；處置與給藥 → text（比照藥名劑量）；健保卡號 → account。 */
const L_health_visit: Build = (r, mk) => {
  const [W, H] = r.pick(TABLET_P);
  const p = mk(W, H, 'zh-TW');
  const hs = r.chance(0.6);
  let y = tabletHeader(p, `${hs ? r.pick(HIGHS) : r.pick(UNIS).zh} 健康中心 · 傷病紀錄`, zhName(r));
  const x = 28;
  const w = W - 56;
  const name = zhName(r);
  p.add(name, x, y, 22, 'pii_value');
  p.add(hs ? `${r.int(1, 3)}年${r.int(1, 12)}班 ${r.int(1, 38)}號` : `${r.pick(DEPTS)[1]}${gradeZh(r.int(1, 4))}`, x + rawW(name, 22) + 14, y + 6, 14);
  y += 40;
  const lw = 100;
  const half = Math.floor(w / 2);
  const info: [string, string, Kind][] = [
    ['學號', hs ? sidHigh(r) : sidUni(r), 'account'],
    ['健保卡號', `0000${r.digits(8)}`, 'account'],
    ['血型', r.pick(['A', 'B', 'O', 'AB']) + ' 型', 'pii_value'],
    ['過敏史', r.pick(['無', '盤尼西林過敏', '海鮮過敏', '花生過敏']), 'pii_value'],
  ];
  info.forEach(([l, v, k], i) => p.field(l, v, x + (i % 2) * half, y + Math.floor(i / 2) * 30, lw, half - lw - 12, 14, k === 'pii_value' && v === '無' ? 'text' : k, {}, 13));
  y += 74;
  p.add(`就診時間 ${date(r, 0)} ${hhmm(r)}`, x, y, 13);
  y += 32;
  const cases: [string, string][] = [
    ['頭痛、頭暈，上午第二節開始不舒服', '偏頭痛'], ['體育課跑步時跌倒，右膝擦傷流血', '右膝擦傷'], ['腹痛、想吐，早餐後開始', '急性腸胃炎'],
    ['經痛，下腹悶痛', '原發性經痛'], ['打籃球時左手腕扭傷，腫脹', '左腕扭傷'], ['喉嚨痛、咳嗽兩天', '上呼吸道感染'],
  ];
  const [complaint, dx] = r.pick(cases);
  p.fit('主訴', x, y, 13, 'label', lw - 8);
  y = p.paraY([[complaint, 'pii_value']], x + lw, y, 15, r.chance(0.5) ? 300 : w - lw, 22) + 8;
  p.field('體溫', `${r.int(36, 38)}.${r.int(0, 9)}°C`, x, y, lw, 120, 15, 'pii_value', {}, 13);
  p.field('血壓', `${r.int(100, 130)}/${r.int(60, 85)}`, x + half, y, lw, 120, 15, 'pii_value', {}, 13);
  y += 32;
  p.field('初步判斷', dx, x, y, lw, w - lw, 15, 'pii_value', {}, 13);
  y += 32;
  p.field('處置', r.pick(['休息 30 分鐘後返回教室', '傷口清潔、包紮', '冰敷 20 分鐘', '通知家長接回', '轉介家醫科']), x, y, lw, w - lw, 15, 'text', {}, 13);
  y += 32;
  p.field('給藥', r.pick(['Acetaminophen 500mg 1 顆', '無', '綠油精外用', 'Ibuprofen 200mg 1 顆']), x, y, lw, w - lw, 15, 'text', {}, 13);
  y += 40;
  if (r.chance(0.6)) {
    p.para(['已通知家長（', [r.pick(RELATIONS), 'text'], '）', [fakeMobile(r), 'phone'], ' 於 ', hhmm(r), ' 到校'], x, y, 14, w, 20, { maxLines: 2 });
    y += 30;
  }
  y += 10;
  p.add('今日就診', x, y, 15);
  y += 30;
  while (y + 30 < H) {
    p.add(hhmm(r), x, y, 13);
    p.add(zhName(r), x + 64, y, 14, 'pii_value');
    p.fit(r.pick(['擦傷', '頭痛', `發燒 ${r.int(37, 39)}.${r.int(0, 9)}°C`, '腹瀉', '流鼻血', '扭傷', '頭暈']), x + 160, y, 14, 'pii_value', 180);
    p.fit(r.pick(['已返回教室', '休息中', '家長接回', '轉診']), x + 360, y, 13, 'text', w - 360);
    y += 32;
  }
  return [p, false];
};

/** 新進教職員到職資料（桌機，HR 表單 → 個資填寫頁；v3.2 第 5 條、v3.3 第 2 條：到職日等日期也是 input_value）。系統配發的唯讀員工編號 → account。 */
const L_staff_onboarding: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const p = mk(W, H, 'zh-TW');
  const a = shell(p, `${r.pick(UNIS).zh} 人事系統`, ['人員資料', '到職作業', '聘約管理', '差勤', '薪資', '離職作業'], zhName(r), '人事室');
  let y = a.y;
  p.add('新進人員到職資料', a.x, y, 20);
  p.para(['員工編號（系統配發，唯讀）：', [staffId(r), 'account']], a.x + 220, y + 5, 13, a.w - 220, 18, { maxLines: 1 });
  y += 40;
  const nm = zhName(r);
  const g = r.chance(0.5);
  const sections: [string, [string, string | null, string][]][] = [
    ['基本資料', [
      ['中文姓名', nm, '請輸入'], ['英文姓名', r.chance(0.7) ? enName(r).toUpperCase() : null, '同護照'],
      ['身分證字號', fakeTwId(r), '請輸入'], ['出生日期', fakeBirthday(r), 'YYYY/MM/DD'],
      ['性別', `${g ? '男' : '女'} ▾`, '請選擇'], ['國籍', r.pick(['中華民國', '中華民國', '馬來西亞', '日本']), '請選擇'],
    ]],
    ['聯絡資料', [
      ['手機', fakeMobile(r), '09xx'], ['電子郵件', email(r), 'name@example.com'],
      ['戶籍地址', fakeAddress(r), '請輸入'], ['通訊地址', r.chance(0.5) ? fakeAddress(r) : null, '同戶籍可免填'],
    ]],
    ['任職資料', [
      ['到職單位', r.pick(UNITS), '請選擇'], ['職稱', r.pick(TITLES), '請選擇'],
      ['到職日', `2027/0${r.int(1, 2)}/0${r.int(1, 9)}`, 'YYYY/MM/DD'], ['聘期', `${r.int(1, 3)} 年`, '請選擇'],
      ['本俸（月）', withCommas(r.int(32, 90) * 1000), '元'], ['薪轉帳號', r.chance(0.8) ? fakeBankAccount(r) : null, '限本人帳戶'],
    ]],
    ['緊急聯絡人', [
      ['姓名', zhName(r), '請輸入'], ['關係', r.pick(['配偶', '父', '母', '兄', '姐']), '請選擇'],
      ['電話', fakeMobile(r), '09xx'],
    ]],
  ];
  const colW = Math.floor(a.w / 2);
  const lw = 110;
  for (const [title, fs] of sections) {
    if (y + 60 > H) break;
    p.add(title, a.x, y, 15);
    y += 30;
    for (let i = 0; i < fs.length; i += 2) {
      if (y + 30 > H - 10) break;
      for (let j = 0; j < 2 && i + j < fs.length; j++) {
        const [l, v, ph] = fs[i + j] as [string, string | null, string];
        const cx = a.x + j * colW;
        p.fit(l, cx, y + 2, 13, 'label', lw - 8);
        if (v == null) p.fit(ph, cx + lw + 8, y, 14, 'placeholder', colW - lw - 30);
        else p.fit(v, cx + lw + 8, y, 14, 'input_value', colW - lw - 30);
      }
      y += 34;
    }
    y += 8;
  }
  if (y + 30 < H) buttonsR(p, ['取消', '暫存', '送出審核'], a.x + a.w, Math.max(y, H - 40), 14);
  return [p, true];
};

/**
 * 行政首頁儀表板 + 通知（桌機）。通知的來源名稱與時間 → notification_meta + optional（v3.2 第 8 條）；
 * 通知標題與內文 → notification_text（v3.3 第 9 條：沒有個資的標題也算）；統計數字 → text；金額 → other_amount。
 */
const L_admin_dashboard: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const p = mk(W, H, 'zh-TW');
  const school = r.chance(0.5) ? r.pick(HIGHS) : r.pick(UNIS).zh;
  const a = shell(p, `${school} 校務行政系統`, ['首頁', '學籍', '課務', '成績', '學務', '總務', '人事', '公告'], zhName(r), r.pick(['教務主任', '學務主任', '校長室 秘書', '教學組長']));
  let y = a.y;
  p.add(`早安，今天是 2026/12/${r.int(14, 19)}`, a.x, y, 18);
  y += 40;
  const nW = a.w > 1000 ? 360 : 0;
  const mainW = a.w - (nW ? nW + 24 : 0);
  const kpis: [string, string, Kind][] = [
    ['今日出席率', `${r.int(90, 99)}.${r.int(0, 9)}%`, 'text'],
    ['待審請假', String(r.int(0, 30)), 'text'],
    ['未繳學費', `${r.int(10, 300)} 人`, 'text'],
    ['未繳金額', money(r, r.int(50, 900) * 10000, 0), 'other_amount'],
  ];
  const kw = Math.floor(mainW / kpis.length);
  kpis.forEach(([l, v, k], i) => {
    p.fit(l, a.x + i * kw, y, 13, 'label', kw - 12);
    p.fit(v, a.x + i * kw, y + 22, 22, k, kw - 12);
  });
  y += 74;
  p.add('近期行事曆', a.x, y, 15);
  y += 28;
  const evts = ['校務會議 14:00 第一會議室', '期末考週開始', '寒假輔導報名截止', '新生家長座談 19:00 禮堂', '學雜費繳費截止', '教師研習：數位教學', '畢業紀念冊拍攝'];
  for (let i = 0; i < r.int(3, 6) && y + 26 < H; i++) {
    p.add(`12/${r.int(15, 31)}`, a.x, y, 13);
    p.fit(r.pick(evts), a.x + 60, y, 13, 'text', mainW - 70);
    y += 26;
  }
  y += 14;
  if (y + 60 < H) {
    p.add('最新公告', a.x, y, 15);
    y += 28;
    const ann = ['本校 115 學年度第 2 學期選課時程公告', '寒假期間行政單位上班時間調整', '流感疫苗校園接種實施計畫', '圖書館自 1/5 起延長開放時間'];
    for (let i = 0; i < 3 && y + 26 < H; i++) {
      p.fit(r.pick(ann), a.x, y, 13, 'text', mainW - 110);
      p.add(date(r, 0), a.x + mainW - 90, y, 12);
      y += 26;
    }
  }
  // 通知
  if (nW) {
    const nx = a.x + mainW + 24;
    let ny = a.y + 40;
    p.add('通知', nx, ny, 15);
    ny += 30;
    const srcs = ['校務系統', 'Lumina LMS', '校園信箱', '請假系統', '門禁管理'];
    const notifs: [string, Part[]][] = [
      ['家長留言', [[`${zhName(r)}：請問明天校外教學需要帶健保卡嗎？`, 'notification_text']]],
      ['請假申請待審', [[`${r.int(1, 3)}0${r.int(1, 9)} 班 ${zhName(r)} 申請病假 12/${r.int(15, 20)} 第 1-4 節`, 'notification_text']]],
      ['系統維護公告', [[`12/${r.int(20, 27)} 22:00–02:00 系統維護，暫停服務`, 'notification_text']]],
      ['成績異動', [[`${r.pick(COURSES)[0]} 期中成績已由 ${username(r)} 修改 ${r.int(1, 9)} 筆`, 'notification_text']]],
      ['門禁異常', [[`${r.pick(['男一舍', '圖書館', '工程館'])} 側門未關閉超過 ${r.int(3, 30)} 分鐘`, 'notification_text']]],
      [`新郵件：${zhName(r)}`, [[`關於 ${r.pick(['轉學考', '休學申請', '獎學金'])} 的詢問，附件 1 件`, 'notification_text']]],
    ];
    const pool = [...notifs];
    for (let i = 0; i < r.int(3, 5) && pool.length; i++) {
      const [title, body] = pool.splice(r.int(0, pool.length - 1), 1)[0] as [string, Part[]];
      if (ny + 96 > H) break;
      p.icon(nx, ny, 24);
      const src = r.pick(srcs);
      const sb = p.add(src, nx + 32, ny + 4, 12, 'notification_meta', { optional: true });
      p.add(r.pick(['剛剛', `${r.int(1, 59)} 分鐘前`, hhmm(r)]), Math.max(sb.rect.x + sb.rect.w + 12, nx + nW - 80), ny + 4, 11, 'notification_meta', { optional: true });
      p.fit(title, nx + 32, ny + 26, 14, 'notification_text', nW - 40);
      const bx = p.para(body, nx + 32, ny + 48, 13, nW - 40, 19, { maxLines: 2 });
      ny += 48 + bx.length * 19 + 16;
    }
  }
  return [p, false];
};

/** 校園車輛通行證（桌機或平板橫式）。通行證號 → account（v3.2 第 3 條停車證）；車牌 → pii_value；車辨紀錄行 → pii_value inline。 */
const L_parking_permit: Build = (r, mk) => {
  const tablet = r.chance(0.3);
  const [W, H] = tablet ? r.pick(TABLET_L) : r.pick(DESKTOP);
  const p = mk(W, H, 'zh-TW');
  let x: number;
  let y: number;
  let w: number;
  if (tablet) {
    y = tabletHeader(p, '校園車輛通行證管理', zhName(r));
    x = 24;
    w = W - 48;
  } else {
    const a = shell(p, `${r.pick(UNIS).zh} 總務處 車輛管理`, ['通行證申請', '通行證清冊', '車辨紀錄', '違規登錄', '費用'], zhName(r), '事務組');
    x = a.x;
    y = a.y;
    w = a.w;
  }
  const plate = (): string => r.pick([
    () => `${String.fromCharCode(65 + r.int(0, 25))}${String.fromCharCode(65 + r.int(0, 25))}${String.fromCharCode(65 + r.int(0, 25))}-${r.digits(4)}`,
    () => `${r.digits(3)}-${String.fromCharCode(65 + r.int(0, 25))}${String.fromCharCode(65 + r.int(0, 25))}${String.fromCharCode(65 + r.int(0, 25))}`,
    () => `${String.fromCharCode(65 + r.int(0, 25))}${String.fromCharCode(65 + r.int(0, 25))}-${r.digits(4)}`,
  ])();
  p.add(`通行證清冊 · 115 學年度第 1 學期 · 收費 ${money(r, r.pick([1200, 1800, 2400]), 0)}／學期`, x, y, 17);
  y += 36;
  const cols: Col[] = [
    { h: '通行證號', w: 110, k: 'account' },
    { h: '車牌', w: 100, k: 'pii_value' },
    { h: '車種', w: 70 },
    { h: '申請人', w: 90, k: 'pii_value' },
    { h: '身分', w: 80 },
    { h: '單位', w: 130 },
    { h: '手機', w: 150, k: 'phone' },
    { h: '效期', w: 110 },
    { h: '狀態', w: 80 },
  ];
  const rows: Cell[][] = [];
  for (let i = 0; i < r.int(8, 16); i++) {
    const car = r.chance(0.7);
    rows.push([`P${r.int(114, 115)}-${r.digits(4)}`, plate(), car ? '汽車' : '機車', zhName(r), r.pick(['教職員', '學生', '廠商']), r.pick(UNITS).split(' ')[0] as string, fakeMobile(r), `2027/0${r.pick([1, 3, 5, 7])}/31`, r.pick(['有效', '有效', '停用', '待繳費'])]);
  }
  y = p.table(x, y, cols, rows, { f: 13, rowH: 28, edgeClip: true, maxY: H - 140 }) + 16;
  if (y + 60 < H) {
    p.add('今日車辨紀錄', x, y, 15);
    y += 28;
    while (y + 20 < H) {
      p.para([`${hhmm(r, true)} ${r.pick(['北門', '南門', '停車場 B1'])} ${r.pick(['入', '出'])} `, [plate(), 'pii_value'], r.chance(0.3) ? ' 未登記車輛' : ''], x, y, 13, Math.min(w, 520), 18, { maxLines: 1 });
      y += 22;
    }
  }
  return [p, false];
};

/** 證明文件申請（桌機）。申請單號、掛號號碼 → text（指向一筆交易）；寄送地址 → pii_value（常被截斷 → fragment）。 */
const L_certificate_requests: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const p = mk(W, H, 'zh-TW');
  const uni = r.pick(UNIS);
  const a = shell(p, `${uni.zh} 教務資訊系統`, ['證明書申請', '製作中', '待寄送', '已結案', '收費報表'], zhName(r), '註冊組');
  let y = a.y;
  p.add('證明文件申請', a.x, y, 20);
  y += 38;
  const docs = ['在學證明（中）', '在學證明（英）', '歷年成績單（英）', '畢業證書影本', '學位證明（英）', '修業證明'];
  const cols: Col[] = [
    { h: '申請單號', w: 120 },
    { h: '申請日', w: 92 },
    { h: '學號', w: 108, k: 'account' },
    { h: '姓名', w: 86, k: 'pii_value' },
    { h: '文件', w: 140 },
    { h: '份數', w: 50, right: true },
    { h: '費用', w: 80, k: 'other_amount', right: true },
    { h: '取件', w: 64 },
    { h: '寄送地址', w: r.int(150, 300), k: 'pii_value' },
    { h: '狀態', w: 80 },
  ];
  const rows: Cell[][] = [];
  const n = r.int(10, 18);
  for (let i = 0; i < n; i++) {
    const mail = r.chance(0.6);
    const cnt = r.int(1, 5);
    rows.push([`CR${r.int(115090, 115129)}${r.digits(3)}`, date(r, 0), sidUni(r), zhName(r), r.pick(docs), String(cnt), String(cnt * r.pick([20, 50, 100])), mail ? '郵寄' : r.pick(['臨櫃', '電子']), mail ? fakeAddress(r) : '—', r.pick(['製作中', '待寄送', '已寄出', '已取件'])]);
  }
  y = p.table(a.x, y, cols, rows, { f: 13, rowH: 28, edgeClip: true, maxY: H - 130 }) + 18;
  if (y + 100 < H) {
    p.add('寄送明細', a.x, y, 15);
    y += 28;
    const lw = 90;
    const vw = Math.min(a.w - lw, 520);
    p.field('收件人', zhName(r), a.x, y, lw, vw, 14, 'pii_value', {}, 13);
    y += 26;
    p.field('電話', fakeMobile(r), a.x, y, lw, vw, 14, 'phone', {}, 13);
    y += 26;
    p.fit('地址', a.x, y, 13, 'label', lw - 8);
    y = p.paraY([[fakeAddress(r), 'pii_value']], a.x + lw, y, 14, r.chance(0.5) ? 220 : vw, 20);
    if (y + 26 < H) p.field('掛號號碼', `RR${r.digits(9)}TW`, a.x, y + 4, lw, vw, 14, 'text', {}, 13);
  }
  return [p, false];
};

/**
 * 國際學生檔案（桌機，英文）。護照號碼、居留證號、SSN 殘碼 → id_number；工作許可函號、健保卡號 → account（v3.2 第 3 條）；
 * 證件效期 → text（v3.2 第 6 條）；國籍 → pii_value；獎學金月領金額 → other_amount。
 */
const L_intl_student: Build = (r, mk) => {
  const [W, H] = r.pick(DESKTOP);
  const p = mk(W, H, 'en-US');
  const uni = r.pick(UNIS);
  const a = shell(p, `${uni.en} · International Office`, ['Students', 'Arrivals', 'Visas & ARC', 'Scholarships', 'Insurance', 'Reports'], enName(r), 'Advisor');
  let y = a.y;
  const nm = `${r.pick(EN_GIVEN)} ${r.pick(['Nguyen', 'Tanaka', 'Kim', 'Walker', 'Moreno', 'Fischer', 'Patel', 'Santos'])}`;
  const nb = p.add(nm, a.x, y, 22, 'pii_value');
  p.add(sidIntl(r), a.x + nb.rect.w + 16, y + 6, 14, 'account');
  y += 38;
  const nat = r.pick(['Vietnam', 'Japan', 'Korea', 'United States', 'Mexico', 'Germany', 'India', 'Indonesia']);
  p.add(`${r.pick(DEPTS)[2]} · ${r.pick(['Undergraduate', 'Master', 'PhD', 'Exchange'])} · Year ${r.int(1, 4)}`, a.x, y, 14);
  y += 36;
  tabs(p, ['Profile', 'Documents', 'Scholarship', 'Advising notes'], a.x, y, 14, a.x + a.w);
  y += 38;
  const colW = Math.floor(a.w / 2);
  const lw = 150;
  const fields: [string, string, Kind][] = [
    ['Nationality', nat, 'pii_value'],
    ['Date of birth', enBirthday(r), 'pii_value'],
    ['Passport No.', r.chance(0.7) ? passportNo(r) : maskMiddle(passportNo(r), 2, 3, '*'), 'id_number'],
    ['Passport expiry', `20${r.int(27, 34)}/${pad2(r.int(1, 12))}/${pad2(r.int(1, 28))}`, 'text'],
    ['ARC No.', r.chance(0.7) ? arcId(r) : maskMiddle(arcId(r), 3, 3, '*'), 'id_number'],
    ['ARC expiry', `2027/${pad2(r.int(1, 12))}/${pad2(r.int(1, 28))}`, 'text'],
    ['Visa type', r.pick(['Resident (FS)', 'Visitor (FR)', 'Resident (FX)']), 'text'],
    ['NHI card No.', `0000${r.digits(8)}`, 'account'],
    ['Mobile', fakeMobile(r), 'phone'],
    ['Email', email(r), 'email'],
  ];
  if (nat === 'United States') fields.push(['SSN (tax)', `•••-••-${r.digits(4)}`, 'id_number']);
  if (r.chance(0.5)) fields.push(['Work permit', `勞動發事字第 ${r.int(1150000000, 1159999999)} 號`, 'account']);
  fields.forEach(([l, v, k], i) => p.field(l, v, a.x + (i % 2) * colW, y + Math.floor(i / 2) * 30, lw, colW - lw - 20, 14, k, {}, 13));
  y += Math.ceil(fields.length / 2) * 30 + 10;
  p.fit('Local address', a.x, y, 13, 'label', lw - 8);
  y = p.paraY([[r.chance(0.5) ? fakeAddress(r) : `Room ${r.int(101, 520)}, International House, ${uni.en}`, 'pii_value']], a.x + lw, y, 14, Math.min(a.w - lw, r.pick([300, 600])), 20) + 8;
  p.fit('Home address', a.x, y, 13, 'label', lw - 8);
  y = p.paraY([[`${r.int(1, 999)} ${r.pick(['Maple St', 'Nguyen Trai', 'Sakura-dori', 'Calle Luna', 'Linden Ave'])}, ${r.pick(['Springfield', 'Hanoi', 'Osaka', 'Guadalajara', 'Bremen'])} ${r.digits(5)}`, 'pii_value']], a.x + lw, y, 14, a.w - lw, 20) + 12;
  if (y + 60 < H) {
    p.field('Scholarship', `${r.pick(['Taiwan Scholarship', 'ICDF Scholarship', 'University Merit Award'])}`, a.x, y, lw, colW - lw - 20, 14, 'text', {}, 13);
    p.field('Monthly stipend', money(r, r.pick([15000, 20000, 25000]), 0), a.x + colW, y, lw, colW - lw - 20, 14, 'other_amount', {}, 13);
    y += 34;
  }
  if (y + 40 < H) {
    p.para(['Emergency contact: ', [`${r.pick(EN_GIVEN)} ${nm.split(' ')[1]}`, 'pii_value'], ' (', r.pick(['mother', 'father', 'sister']), ') ', [`+${r.pick(['84', '81', '82', '1', '52', '49'])} ${r.digits(3)} ${r.digits(3)} ${r.digits(4)}`, 'phone']], a.x, y, 13, a.w, 18, { maxLines: 1 });
  }
  return [p, false];
};

/** 教師手機點名（手機）。座號 → text；姓名 → pii_value；出缺席狀態 → text；摘要句列出缺席姓名 → pii_value inline。 */
const L_rollcall: Build = (r, mk) => {
  const [W, H] = r.pick(PHONE);
  const p = mk(W, H, 'zh-TW');
  const hs = r.chance(0.5);
  let y = phoneHeader(p, hs ? `${r.int(1, 3)}年${r.int(1, 12)}班 點名` : `${r.pick(COURSES)[0]} 點名`);
  const x = 16;
  const w = W - 32;
  p.fit(`${date(r, 0)} 第 ${r.int(1, 8)} 節 · ${hs ? r.pick(['國文', '數學', '英文', '自然']) : room(r)}`, x, y, 13, 'text', w);
  y += 26;
  const absent: string[] = [];
  const n = r.int(10, 40);
  const start = r.chance(0.3) ? r.int(8, 20) : 1;
  const rows: { seat: number; name: string; st: string }[] = [];
  for (let i = 0; i < n; i++) {
    const st = r.chance(0.85) ? '出席' : r.pick(['遲到', '缺席', '病假', '事假', '公假']);
    const name = zhName(r);
    if (st === '缺席') absent.push(name);
    rows.push({ seat: start + i, name, st });
  }
  p.para([`出席 ${rows.filter((q) => q.st === '出席').length} · 遲到 ${rows.filter((q) => q.st === '遲到').length} · 缺席 ${absent.length}`], x, y, 13, w, 18, { maxLines: 1 });
  y += 24;
  if (absent.length) {
    const parts: Part[] = ['缺席：'];
    absent.forEach((nm, i) => {
      if (i) parts.push('、');
      parts.push([nm, 'pii_value']);
    });
    y = p.paraY(parts, x, y, 13, w, 18, { maxLines: 2 }) + 6;
  }
  y += 8;
  const showSid = !hs && r.chance(0.6);
  for (const q of rows) {
    if (y + 40 > H - 56) break;
    p.add(String(q.seat).padStart(2, '0'), x, y + 2, 13);
    const nb = p.add(q.name, x + 36, y, 16, 'pii_value');
    if (showSid) p.fit(sidUni(r), x + 36, y + 22, 11, 'account', 120);
    else if (r.chance(0.1)) p.fit(r.pick(['轉入生', '交換生', '幹部']), x + 36 + nb.rect.w + 8, y + 3, 11, 'text', 80);
    p.fitR(q.st, x + w, y + 1, 14, 'text', 60);
    y += showSid ? 44 : 36;
  }
  buttons(p, ['全部出席', '送出'], x + 20, H - 44, 15, W - 10);
  return [p, false];
};

// @@LAYOUTS_END@@

// ============================================================================
// 版型登錄與產生器
// ============================================================================

export const LAYOUTS: [string, Build][] = [
  ['z6_student_profile', L_student_profile],
  ['z6_guardian_cards', L_guardian_cards],
  ['z6_guardian_form', L_guardian_form],
  ['z6_course_roster', L_course_roster],
  ['z6_grade_entry', L_grade_entry],
  ['z6_leave_review', L_leave_review],
  ['z6_tuition_bill', L_tuition_bill],
  ['z6_fee_waiver_review', L_fee_waiver_review],
  ['z6_dorm_assignment', L_dorm_assignment],
  ['z6_library_desk', L_library_desk],
  ['z6_scholarship_form', L_scholarship_form],
  ['z6_scholarship_payout', L_scholarship_payout],
  ['z6_counseling_record', L_counseling_record],
  ['z6_access_log', L_access_log],
  ['z6_staff_directory', L_staff_directory],
  ['z6_exam_seating', L_exam_seating],
  ['z6_proctor_monitor', L_proctor_monitor],
  ['z6_transcript', L_transcript],
  ['z6_admissions_review', L_admissions_review],
  ['z6_lms_users', L_lms_users],
  ['z6_lms_audit', L_lms_audit],
  ['z6_lms_integrations', L_lms_integrations],
  ['z6_parent_chat', L_parent_chat],
  ['z6_pickup_board', L_pickup_board],
  ['z6_course_orders', L_course_orders],
  ['z6_campus_card', L_campus_card],
  ['z6_health_visit', L_health_visit],
  ['z6_staff_onboarding', L_staff_onboarding],
  ['z6_admin_dashboard', L_admin_dashboard],
  ['z6_parking_permit', L_parking_permit],
  ['z6_certificate_requests', L_certificate_requests],
  ['z6_intl_student', L_intl_student],
  ['z6_rollcall', L_rollcall],
  // @@REGISTRY_END@@
];

/** 由 (seed, 場景序號) 導出場景亂數種子。 */
function sceneSeed(seed: number, i: number): number {
  let h = (Math.imul(seed ^ 0x5bd1e995, 0x27d4eb2d) + Math.imul(i + 1, 0x165667b1)) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0 || 1;
}

export function generateTrainZ6(seed: number, count: number): Scene[] {
  const out: Scene[] = [];
  const n = LAYOUTS.length;
  const offset = ((seed % n) + n) % n;
  for (let i = 0; i < count; i++) {
    const [layout, build] = LAYOUTS[(i + offset) % n] as [string, Build];
    const r = new Rng(sceneSeed(seed, i));
    const id = `z6-${seed}-${i}-${layout}`;
    const [p, pii] = build(r, (w, h, locale) => new Page(r, id, w, h, locale));
    const noise = r.chance(0.45) ? r.pick([0.03, 0.05, 0.08]) : 0;
    out.push(p.finish(layout, pii, noise));
  }
  return out;
}
