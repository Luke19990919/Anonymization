/**
 * z7 版面工具：在 SceneBuilder 外包一層，負責
 * - 邊界與重疊檢查（放不下的框直接略過，不會產生重疊或出框）
 * - 欄寬截斷（加省略號）與畫面邊緣裁切（不加省略號），自動標 fragment
 * - 換行段落與句子：依指引 v3.3 第 7 條決定每一行的 kind / inline / fragment
 */
import type { Rect, TextBox, Truth, TruthKind } from '../schema.js';
import { Rng, SceneBuilder, SENSITIVE_KINDS, textWidth } from '../fake.js';

export type Lang = 'zh' | 'en' | 'mix';
export type Device = 'phone' | 'tablet' | 'desktop';

export type PutOpt = {
  /** 欄寬上限；超過時以省略號截斷。 */
  maxW?: number;
  /** 右側裁切邊界（預設畫面寬）；超過時直接切掉（捲動出畫面），不加省略號。 */
  edge?: number | undefined;
  inline?: boolean;
  optional?: boolean;
  fragment?: boolean;
};

/** 片段（fragment）只對「值」有意義：敏感類別與一般金額。 */
const VALUE_KINDS = new Set<TruthKind>([...SENSITIVE_KINDS, 'other_amount']);

/** 句子中格式型值的優先順序（v3.3 第 7 條），其後接非格式型。 */
const PRIO: TruthKind[] = [
  'password', 'id_number', 'card', 'account', 'phone', 'email',
  'pii_value', 'balance_labeled', 'balance_unlabeled', 'input_value', 'notification_text',
];

/** 只剩卡別、遮蔽記號、省略號，看不到值的任何字元（v3.3 第 8 條）。 */
export function maskOnly(s: string): boolean {
  const core = s
    .replace(/(Visa|VISA|Mastercard|MasterCard|JCB|AMEX|Amex|ending|末四碼|尾號|卡號)/g, '')
    .replace(/[…•●*＊\s\-–/·.:：]/g, '');
  return !/[0-9A-Za-z぀-ヿ一-鿿０-９]/.test(core);
}

export function cutTo(s: string, font: number, maxW: number, ell: boolean): string {
  const tail = ell ? '…' : '';
  let out = '';
  for (const ch of Array.from(s)) {
    if (textWidth(out + ch + tail, font) > maxW) break;
    out += ch;
  }
  out = out.replace(/\s+$/, '');
  return out ? out + tail : '';
}

export type Seg = { s: string; k?: TruthKind; opt?: boolean };
/** 純文字段 */
export const T = (s: string): Seg => ({ s });
/** 有類別的值段 */
export const V = (s: string, k: TruthKind, opt = false): Seg => (opt ? { s, k, opt } : { s, k });

const TOKEN_RE = /[A-Za-z0-9@._\-+:#/()%$,'&=•●*]+|\s+|[\s\S]/gu;

export type ParaOpt = {
  lineH?: number;
  maxLines?: number;
  /** 整段是單一個值（地址換行、表單多行備註）：每行都標這個 kind，換行時標 fragment。 */
  as?: TruthKind;
  optional?: boolean;
  edge?: number | undefined;
};

export class Page {
  readonly sb: SceneBuilder;
  readonly occ: Rect[] = [];
  readonly blocks: Rect[] = [];
  skipped = 0;
  isPiiForm = false;
  /** mix 模式：介面字串依字串雜湊固定挑一種語言；句子內容用整頁固定的語言。 */
  private readonly mixSalt: number;
  private readonly contentZh: boolean;

  constructor(
    readonly r: Rng,
    id: string,
    readonly W: number,
    readonly H: number,
    readonly lang: Lang,
    readonly device: Device,
  ) {
    this.sb = new SceneBuilder(r, id);
    this.mixSalt = lang === 'mix' ? r.int(1, 1 << 20) : 0;
    this.contentZh = lang === 'mix' ? r.chance(0.7) : lang === 'zh';
  }

  /** 介面字串（標籤、選單、按鈕）。mix 時同一字串在同一頁固定用同一種語言。 */
  t(zh: string, en: string): string {
    if (this.lang === 'zh') return zh;
    if (this.lang === 'en') return en;
    let h = this.mixSalt;
    for (const ch of zh) h = (Math.imul(h, 31) + (ch.codePointAt(0) ?? 0)) | 0;
    return (h >>> 5) & 1 ? zh : en;
  }

  /** 句子內容（日誌、訊息、備註）：整頁同一種語言，避免一句話中英混雜。 */
  tc(zh: string, en: string): string {
    return this.contentZh ? zh : en;
  }

  /** 內容語言是否為中文（mix 時依整頁設定）。 */
  get zh(): boolean {
    return this.contentZh;
  }

  private hit(rc: Rect, list: Rect[]): boolean {
    for (const o of list) if (rc.x < o.x + o.w && o.x < rc.x + rc.w && rc.y < o.y + o.h && o.y < rc.y + rc.h) return true;
    return false;
  }

  private inside(rc: Rect): boolean {
    return rc.x >= 0 && rc.y >= 0 && rc.x + rc.w <= this.W && rc.y + rc.h <= this.H;
  }

  /** 遮擋區（對話框、抽屜）：之後放進這區域的背景文字會被略過。 */
  occlude(x: number, y: number, w: number, h: number): void {
    this.blocks.push({ x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
  }

  icon(x: number, y: number, w: number, h = w): boolean {
    const rc = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
    if (!this.inside(rc) || this.hit(rc, this.occ)) {
      this.skipped++;
      return false;
    }
    if (this.hit(rc, this.blocks)) return false;
    this.occ.push(rc);
    this.sb.icons.push(rc);
    return true;
  }

  put(text: string, x: number, y: number, font: number, kind: TruthKind, o: PutOpt = {}): TextBox | null {
    let s = text.replace(/\s+$/, '').replace(/^\s+/, '');
    if (!s) return null;
    x = Math.round(x);
    y = Math.round(y);
    const frameAvail = (o.edge ?? this.W) - x - 2;
    const lim = Math.min(o.maxW ?? Infinity, frameAvail);
    let cut = false;
    if (textWidth(s, font) > lim) {
      const ell = o.maxW !== undefined && o.maxW <= frameAvail;
      s = cutTo(s, font, lim, ell);
      if (!s || s === '…') return null;
      // 畫面邊緣只露出一兩個字元時，OCR 通常讀不到：略過
      if (!ell && s.replace(/\s/g, '').length < 3) return null;
      cut = true;
    }
    const rc = { x, y, w: textWidth(s, font), h: Math.round(font * 1.2) };
    if (this.hit(rc, this.blocks)) return null;
    if (!this.inside(rc) || this.hit(rc, this.occ)) {
      this.skipped++;
      return null;
    }
    const sens = SENSITIVE_KINDS.has(kind);
    const extra: Partial<Truth> = {};
    if (o.optional || (cut && sens && maskOnly(s))) extra.optional = true;
    if (o.inline && sens) extra.inline = true;
    if ((o.fragment || cut) && VALUE_KINDS.has(kind)) extra.fragment = true;
    const b = this.sb.add(s, x, y, font, kind, extra);
    this.occ.push(b.rect);
    return b;
  }

  /** 右對齊放字。 */
  putR(text: string, right: number, y: number, font: number, kind: TruthKind, o: PutOpt = {}): TextBox | null {
    const w = Math.min(textWidth(text, font), o.maxW ?? Infinity);
    return this.put(text, right - w, y, font, kind, o);
  }

  /** 單行句子（可截斷）。 */
  sent(segs: Seg[], x: number, y: number, font: number, maxW: number, o: ParaOpt = {}): number {
    return this.para(segs, x, y, font, maxW, { ...o, maxLines: 1 });
  }

  /** 「標籤：值」在同一框。值不敏感時 kind 為 text / other_amount。 */
  kvi(label: string, value: string, kind: TruthKind, x: number, y: number, font: number, maxW = 9999): number {
    const sep = /[一-鿿]$/.test(label) ? '：' : ': ';
    return this.sent([T(label + sep), V(value, kind)], x, y, font, maxW);
  }

  /**
   * 換行段落。每一行是一個框；kind 依該行可見的段決定：
   * - 有敏感段：取優先順序最高者，若同行還有一般文字則 inline；敏感段被換行或截斷切開則 fragment。
   * - 沒有敏感段：有金額段則 other_amount，否則 text。
   * 回傳下一行的 y。
   */
  para(segs: Seg[], x: number, y: number, font: number, maxW: number, o: ParaOpt = {}): number {
    const lineH = o.lineH ?? Math.round(font * 1.5);
    const lim = Math.min(maxW, (o.edge ?? this.W) - x - 2);
    type Tok = { s: string; g: number };
    const toks: Tok[] = [];
    segs.forEach((sg, g) => {
      for (const m of sg.s.matchAll(TOKEN_RE)) toks.push({ s: m[0], g });
    });
    const lines: Tok[][] = [[]];
    const txt = (ln: Tok[]) => ln.map((t) => t.s).join('');
    for (const tk of toks) {
      let ln = lines[lines.length - 1] as Tok[];
      if (/^\s+$/.test(tk.s)) {
        if (!ln.length) continue;
        if (textWidth(txt(ln) + tk.s, font) <= lim) ln.push(tk);
        else lines.push([]);
        continue;
      }
      if (textWidth(txt(ln) + tk.s, font) <= lim) {
        ln.push(tk);
        continue;
      }
      if (textWidth(tk.s, font) <= lim && ln.length) {
        lines.push([tk]);
        continue;
      }
      for (const ch of Array.from(tk.s)) {
        ln = lines[lines.length - 1] as Tok[];
        if (ln.length && textWidth(txt(ln) + ch, font) > lim) {
          lines.push([]);
          ln = lines[lines.length - 1] as Tok[];
        }
        ln.push({ s: ch, g: tk.g });
      }
    }
    let L = lines.filter((l) => l.some((t) => t.s.trim()));
    let truncated = false;
    if (o.maxLines && L.length > o.maxLines) {
      L = L.slice(0, o.maxLines);
      truncated = true;
      const last = L[L.length - 1] as Tok[];
      const chars: Tok[] = [];
      for (const t of last) for (const ch of Array.from(t.s)) chars.push({ s: ch, g: t.g });
      while (chars.length && textWidth(txt(chars) + '…', font) > lim) chars.pop();
      while (chars.length && /\s/.test((chars[chars.length - 1] as Tok).s)) chars.pop();
      chars.push({ s: '…', g: -1 });
      L[L.length - 1] = chars;
    }
    const total = segs.map((sg) => sg.s.replace(/\s/g, '').length);
    let cy = y;
    for (const ln of L) {
      while (ln.length && /^\s+$/.test((ln[0] as Tok).s)) ln.shift();
      while (ln.length && /^\s+$/.test((ln[ln.length - 1] as Tok).s)) ln.pop();
      const text = txt(ln);
      if (!text.trim() || text === '…') {
        cy += lineH;
        continue;
      }
      const cnt = new Map<number, number>();
      const vis = new Map<number, string>();
      for (const t of ln) {
        if (t.g < 0) continue;
        cnt.set(t.g, (cnt.get(t.g) ?? 0) + t.s.replace(/\s/g, '').length);
        vis.set(t.g, (vis.get(t.g) ?? '') + t.s);
      }
      const gs = [...cnt.keys()].filter((g) => (cnt.get(g) ?? 0) > 0);
      let kind: TruthKind;
      let inline = false;
      let frag = false;
      let optional = o.optional ?? false;
      if (o.as) {
        kind = o.as;
        // 通知內文換行時每一行本身就是通知文字，不當作片段
        frag = kind !== 'notification_text' && (L.length > 1 || truncated);
      } else {
        const sensGs = gs.filter((g) => {
          const k = (segs[g] as Seg).k;
          return k !== undefined && SENSITIVE_KINDS.has(k);
        });
        if (sensGs.length) {
          let best = PRIO.length;
          for (const g of sensGs) best = Math.min(best, PRIO.indexOf((segs[g] as Seg).k as TruthKind));
          kind = PRIO[best] as TruthKind;
          inline = gs.some((g) => !sensGs.includes(g) && ((vis.get(g) ?? '').trim().length > 0));
          frag = sensGs.some((g) => (cnt.get(g) ?? 0) < (total[g] ?? 0));
          if (frag && sensGs.every((g) => maskOnly(vis.get(g) ?? ''))) optional = true;
          // 句中只有組織角色信箱這類本身就是 optional 的值（v3.1 第 3 條）
          if (sensGs.every((g) => (segs[g] as Seg).opt)) optional = true;
        } else if (gs.some((g) => (segs[g] as Seg).k === 'other_amount')) {
          kind = 'other_amount';
        } else if (gs.length && gs.every((g) => (segs[g] as Seg).k === 'label')) {
          kind = 'label';
        } else {
          kind = 'text';
        }
      }
      this.put(text, x, cy, font, kind, { inline, fragment: frag, optional, edge: o.edge });
      cy += lineH;
    }
    return cy;
  }
}

// ---------- 表格 ----------
export type Cell = null | string | { t: string; k: TruthKind; o?: PutOpt | undefined } | { segs: Seg[] };
export const c = (t: string, k: TruthKind, o?: PutOpt): Cell => ({ t, k, o });
export type Col = { h: string; w: number; r?: boolean };

export type TableOpt = {
  font: number;
  rowH: number;
  header?: boolean;
  hFont?: number;
  pad?: number;
  maxY?: number;
  /** 右側可見邊界（抽屜、捲動容器）。 */
  edge?: number;
};

export function drawCell(p: Page, cell: Cell, cx: number, cy: number, col: Col, font: number, pad: number, edge?: number): void {
  if (cell === null) return;
  const maxW = col.w - 2 * pad;
  if (typeof cell === 'string') {
    if (col.r) p.putR(cell, cx + col.w - pad, cy, font, 'text', { maxW, edge });
    else p.put(cell, cx + pad, cy, font, 'text', { maxW, edge });
    return;
  }
  if ('segs' in cell) {
    p.sent(cell.segs, cx + pad, cy, font, maxW, { edge });
    return;
  }
  const o = { maxW, edge, ...cell.o };
  if (col.r) p.putR(cell.t, cx + col.w - pad, cy, font, cell.k, o);
  else p.put(cell.t, cx + pad, cy, font, cell.k, o);
}

export function table(p: Page, x: number, y: number, cols: Col[], rows: Cell[][], o: TableOpt): number {
  const pad = o.pad ?? 8;
  const edge = o.edge ?? p.W;
  let cy = y;
  if (o.header !== false) {
    let cx = x;
    for (const col of cols) {
      if (cx >= edge - 12) break;
      if (col.r) p.putR(col.h, Math.min(cx + col.w - pad, edge - 2), cy, o.hFont ?? o.font, 'label', { maxW: col.w - 2 * pad, edge });
      else p.put(col.h, cx + pad, cy, o.hFont ?? o.font, 'label', { maxW: col.w - 2 * pad, edge });
      cx += col.w;
    }
    cy += o.rowH;
  }
  const maxY = o.maxY ?? p.H - 8;
  for (const row of rows) {
    if (cy + o.font * 1.2 > maxY) break;
    let cx = x;
    row.forEach((cell, j) => {
      const col = cols[j] as Col;
      if (cx < edge - 12) drawCell(p, cell, cx, cy, col, o.font, pad, edge);
      cx += col.w;
    });
    cy += o.rowH;
  }
  return cy;
}

/** 可以放幾列 */
export function rowsFit(y: number, maxY: number, rowH: number, header = true): number {
  return Math.max(0, Math.floor((maxY - y) / rowH) - (header ? 1 : 0));
}

// ---------- 表單欄位 ----------
export type FieldOpt = { font?: number; ph?: string; req?: boolean; lines?: number; edge?: number };

/** 標籤在上、值在輸入框內。val 為 null 時顯示 placeholder（或空白）。回傳下一欄的 y。 */
export function field(p: Page, x: number, y: number, w: number, label: string, val: string | null, kind: TruthKind, o: FieldOpt = {}): number {
  const f = o.font ?? 14;
  p.put(label + (o.req ? ' *' : ''), x, y, f - 1, 'label', { maxW: w });
  const vy = y + Math.round((f - 1) * 1.2) + 10;
  const lines = o.lines ?? 1;
  if (val) {
    if (lines > 1) p.para([V(val, kind)], x + 10, vy, f, w - 20, { as: kind, maxLines: lines, lineH: Math.round(f * 1.45) });
    else p.put(val, x + 10, vy, f, kind, { maxW: w - 20 });
  } else if (o.ph) {
    p.put(o.ph, x + 10, vy, f, 'placeholder', { maxW: w - 20 });
  }
  return vy + Math.round(f * 1.45) * lines + 16;
}

/** 標籤在左、值在右（檢視頁）。回傳下一列 y。 */
export function kv(p: Page, x: number, y: number, labelW: number, valW: number, label: string, val: string, kind: TruthKind, font = 14, rowH?: number): number {
  p.put(label, x, y, font - 1, 'label', { maxW: labelW - 8 });
  p.put(val, x + labelW, y, font, kind, { maxW: valW });
  return y + (rowH ?? Math.round(font * 2));
}
