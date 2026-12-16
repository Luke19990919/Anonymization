/**
 * z13 版面工具：在 SceneBuilder 外面包一層，負責
 * - 截斷（省略號或捲動裁切）並自動標 fragment；
 * - 碰撞檢查（文字框之間、文字框與圖示之間不得重疊）；
 * - 句子換行（每一行依句中最敏感的值決定 kind，v3.3 第 7 條）；
 * - 表格、裝置尺寸、語言切換。
 * 只用 fake.ts 的 Rng，沒有 Math.random／Date.now。
 */
import type { Rect, Scene, TextBox, Truth, TruthKind } from '../schema.js';
import { Rng, SceneBuilder, SENSITIVE_KINDS, ocrNoise, textWidth } from '../fake.js';

export type Lang = 'zh' | 'en' | 'mix';

/** 除錯統計（每個版型因碰撞／超出畫面而沒放上的框數）；只給 cli 顯示，不影響輸出。 */
export const STATS = new Map<string, { collided: number; clipped: number }>();
export type Device = 'phone' | 'tablet' | 'desktop';

/** 會被標 fragment 的「值」類別（敏感類別加上一般金額）。 */
export const VALUE_KINDS = new Set<TruthKind>([...SENSITIVE_KINDS, 'other_amount']);

/** 格式型的值優先，之後才是 pii_value 與餘額（v3.3 第 7 條）。 */
const PRIORITY: TruthKind[] = [
  'password', 'id_number', 'card', 'account', 'phone', 'email',
  'pii_value', 'input_value', 'balance_labeled', 'balance_unlabeled',
];
const FORMAT_KINDS = new Set<TruthKind>(['password', 'id_number', 'card', 'account', 'phone', 'email']);

export function at<T>(arr: readonly T[], i: number): T {
  const v = arr[i];
  if (v === undefined) throw new Error(`index ${i} out of range (${arr.length})`);
  return v;
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** 右側以省略號截斷；連一個字都放不下時回傳 null。 */
export function truncEllipsis(s: string, font: number, maxW: number): string | null {
  const chars = [...s];
  for (let n = chars.length - 1; n >= 1; n--) {
    const t = chars.slice(0, n).join('').trimEnd() + '…';
    if (textWidth(t, font) <= maxW) return t;
  }
  return null;
}

/** 捲動裁切：只留前段（沒有省略號）。 */
export function clipHead(s: string, font: number, maxW: number): string | null {
  const chars = [...s];
  for (let n = chars.length - 1; n >= 1; n--) {
    const t = chars.slice(0, n).join('').trimEnd();
    if (t && textWidth(t, font) <= maxW) return t;
  }
  return null;
}

/** 捲動裁切：只留後段（水平捲動後左邊被切掉）。 */
export function clipTail(s: string, font: number, maxW: number): string | null {
  const chars = [...s];
  for (let n = 1; n < chars.length; n++) {
    const t = chars.slice(n).join('').trimStart();
    if (t && textWidth(t, font) <= maxW) return t;
  }
  return null;
}

/** 片段裡是否還看得到值的字元（v3.3 第 8 條：只剩卡別、遮蔽記號或省略號 → optional）。 */
export function hasValueChars(s: string): boolean {
  const stripped = s
    .replace(/Visa|VISA|Mastercard|MasterCard|MASTERCARD|JCB|AMEX|Amex|UnionPay|銀聯|末四碼|尾號|ending|Ending/g, '')
    .replace(/[•*●Xx×…\s\-–—/.:：,，()（）]/g, '');
  return /[0-9A-Za-z㐀-鿿]/.test(stripped);
}

export type TOpts = {
  maxW?: number;
  inline?: boolean;
  optional?: boolean;
  fragment?: boolean;
  /** 放不下時：ellipsis（預設）以省略號截斷；clip 直接裁掉；skip 不放。 */
  fit?: 'ellipsis' | 'clip' | 'skip';
};

/** 句子的一段：純文字，或 [值, kind]。 */
export type Seg = string | readonly [string, TruthKind];

export const DEVICE_SIZES: Record<Device, ReadonlyArray<readonly [number, number]>> = {
  phone: [[390, 844], [375, 812], [414, 896], [393, 852], [360, 800], [430, 932]],
  tablet: [[820, 1180], [768, 1024], [1024, 768], [1180, 820], [1024, 1366]],
  desktop: [[1440, 900], [1366, 768], [1920, 1080], [1280, 800], [1536, 864], [1680, 1050]],
};

export class Page {
  readonly sb: SceneBuilder;
  readonly icons: Rect[] = [];
  /** 因碰撞而沒放上的框數（除錯用，正常應為 0）。 */
  collided = 0;
  /** 超出畫面而沒放上的框數（捲動列表的正常現象）。 */
  clipped = 0;
  /** 遮住背景的區域（modal）：之後放的框若落在這裡就不放。 */
  readonly blocked: Rect[] = [];
  readonly font: number;
  readonly W: number;
  readonly H: number;
  constructor(
    readonly r: Rng,
    readonly id: string,
    readonly device: Device,
    readonly lang: Lang,
    size: readonly [number, number],
  ) {
    this.sb = new SceneBuilder(r, id);
    this.W = size[0];
    this.H = size[1];
    this.font = device === 'phone' ? r.pick([14, 15, 16]) : device === 'tablet' ? r.pick([13, 14, 15]) : r.pick([12, 13, 14]);
  }

  get zh(): boolean {
    return this.lang !== 'en';
  }

  /** 依語言選字；mix 時逐次隨機。 */
  tr(zh: string, en: string): string {
    if (this.lang === 'zh') return zh;
    if (this.lang === 'en') return en;
    return this.r.chance(0.5) ? zh : en;
  }

  lh(font = this.font): number {
    return Math.round(font * 1.2);
  }

  private collides(rc: Rect): boolean {
    for (const b of this.sb.boxes) if (overlaps(rc, b.rect)) return true;
    for (const ic of this.icons) if (overlaps(rc, ic)) return true;
    return false;
  }

  /** 放一個文字框。回傳框或 null（放不下／會重疊）。 */
  t(text: string, x: number, y: number, font: number, kind: TruthKind, o: TOpts = {}): TextBox | null {
    if (!text || !text.trim()) return null;
    const rx = Math.round(x);
    const ry = Math.round(y);
    const h = Math.round(font * 1.2);
    if (rx < 0 || ry < 0 || ry + h > this.H || rx >= this.W) {
      this.clipped++;
      return null;
    }
    const limit = Math.min(this.W, o.maxW !== undefined ? rx + o.maxW : this.W);
    let s = text;
    let frag = o.fragment ?? false;
    let opt = o.optional ?? false;
    if (rx + textWidth(s, font) > limit) {
      const fit = o.fit ?? 'ellipsis';
      if (fit === 'skip') {
        this.clipped++;
        return null;
      }
      const cut = fit === 'clip' ? clipHead(s, font, limit - rx) : truncEllipsis(s, font, limit - rx);
      if (cut === null) {
        this.clipped++;
        return null;
      }
      s = cut;
      if (VALUE_KINDS.has(kind)) {
        frag = true;
        if (SENSITIVE_KINDS.has(kind) && !o.inline && !hasValueChars(s)) opt = true;
      }
    }
    const rc: Rect = { x: rx, y: ry, w: textWidth(s, font), h };
    // 被 modal／抽屜擋住的背景框不放（不算碰撞）
    for (const bl of this.blocked) {
      if (overlaps(rc, bl)) {
        this.clipped++;
        return null;
      }
    }
    if (this.collides(rc)) {
      this.collided++;
      return null;
    }
    const extra: Partial<Truth> = {};
    if (o.inline && SENSITIVE_KINDS.has(kind)) extra.inline = true;
    if (frag) extra.fragment = true;
    if (opt) extra.optional = true;
    return this.sb.add(s, rx, ry, font, kind, extra);
  }

  /** 右對齊放置。 */
  rt(text: string, right: number, y: number, font: number, kind: TruthKind, o: TOpts = {}): TextBox | null {
    return this.t(text, right - textWidth(text, font), y, font, kind, o);
  }

  /** 標籤＋值在同一框（inline）。 */
  inl(label: string, value: string, x: number, y: number, font: number, kind: TruthKind, o: TOpts = {}): TextBox | null {
    return this.t(label + value, x, y, font, kind, { ...o, inline: SENSITIVE_KINDS.has(kind) });
  }

  /** 標籤在左、值在右（或在下）。回傳下一行的 y。 */
  lv(label: string, value: string, x: number, y: number, font: number, kind: TruthKind, o: TOpts & { below?: boolean; valueX?: number } = {}): number {
    const lb = this.t(label, x, y, font, 'label', o.valueX !== undefined && !o.below ? { maxW: o.valueX - x - 6 } : {});
    const vo: TOpts = {};
    if (o.maxW !== undefined) vo.maxW = o.maxW;
    if (o.optional !== undefined) vo.optional = o.optional;
    if (o.fit !== undefined) vo.fit = o.fit;
    if (o.below) {
      this.t(value, x, y + this.lh(font) + 3, font, kind, vo);
      return y + this.lh(font) * 2 + 10;
    }
    const vx = o.valueX ?? x + (lb ? lb.rect.w : textWidth(label, font)) + 12;
    this.t(value, vx, y, font, kind, vo);
    return y + this.lh(font) + 8;
  }

  /** 圖示（不與任何文字框重疊）。 */
  icon(x: number, y: number, w: number, h = w): boolean {
    const rc: Rect = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
    if (rc.x < 0 || rc.y < 0 || rc.x + rc.w > this.W || rc.y + rc.h > this.H) return false;
    for (const b of this.sb.boxes) if (overlaps(rc, b.rect)) return false;
    for (const ic of this.icons) if (overlaps(rc, ic)) return false;
    for (const bl of this.blocked) if (overlaps(rc, bl)) return false;
    this.icons.push(rc);
    return true;
  }

  /**
   * 句子換行。每一行的 kind：句中最敏感的值（格式型優先）；沒有值的行用 base。
   * base = notification_text 時，沒有格式型值的行仍是 notification_text（v3.4 第 4 條）。
   * 被拆到兩行的值，每一段標 fragment（v3.1 第 1 條）。回傳下一行的 y。
   */
  para(segs: readonly Seg[], x: number, y: number, font: number, maxW: number, o: { base?: TruthKind; lineGap?: number; maxLines?: number } = {}): number {
    const base = o.base ?? 'text';
    const gap = o.lineGap ?? 4;
    type Tok = { s: string; seg: number; space: boolean };
    const toks: Tok[] = [];
    const segKind: (TruthKind | null)[] = [];
    segs.forEach((sg, si) => {
      const s = typeof sg === 'string' ? sg : sg[0];
      segKind.push(typeof sg === 'string' ? null : sg[1]);
      const re = /\s+|[\x21-\x7e -ÿ•●…]+|[^\s]/gu;
      let m: RegExpExecArray | null;
      while ((m = re.exec(s)) !== null) {
        const v = m[0];
        toks.push({ s: v, seg: si, space: /^\s+$/.test(v) });
      }
    });
    const segTokCount = new Map<number, number>();
    for (const tk of toks) if (!tk.space) segTokCount.set(tk.seg, (segTokCount.get(tk.seg) ?? 0) + 1);
    // 切行
    const lines: Tok[][] = [];
    let cur: Tok[] = [];
    let curW = 0;
    const pushLine = () => {
      while (cur.length && (cur[cur.length - 1] as Tok).space) cur.pop();
      if (cur.length) lines.push(cur);
      cur = [];
      curW = 0;
    };
    for (const tk0 of toks) {
      const pieces: Tok[] = [];
      if (!tk0.space && textWidth(tk0.s, font) > maxW) {
        // 單一 token 太長：逐字硬切
        let buf = '';
        for (const ch of tk0.s) {
          if (textWidth(buf + ch, font) > maxW * 0.95 && buf) {
            pieces.push({ s: buf, seg: tk0.seg, space: false });
            buf = '';
          }
          buf += ch;
        }
        if (buf) pieces.push({ s: buf, seg: tk0.seg, space: false });
      } else pieces.push(tk0);
      for (const tk of pieces) {
        if (tk.space && cur.length === 0) continue;
        const w = textWidth(tk.s, font);
        if (curW + w > maxW && cur.length) pushLine();
        if (tk.space && cur.length === 0) continue;
        cur.push(tk);
        curW += w;
      }
    }
    pushLine();
    // 每段值的 token 數（硬切後要重算）
    const segPieceCount = new Map<number, number>();
    for (const ln of lines) for (const tk of ln) if (!tk.space) segPieceCount.set(tk.seg, (segPieceCount.get(tk.seg) ?? 0) + 1);
    void segTokCount;
    let yy = y;
    const maxLines = o.maxLines ?? 999;
    for (let li = 0; li < lines.length && li < maxLines; li++) {
      const ln = lines[li] as Tok[];
      let text = ln.map((t) => t.s).join('');
      const truncated = li === maxLines - 1 && li < lines.length - 1;
      // 每段在此行的 token 數
      const inLine = new Map<number, number>();
      for (const tk of ln) if (!tk.space) inLine.set(tk.seg, (inLine.get(tk.seg) ?? 0) + 1);
      let kind: TruthKind = base;
      let best = 999;
      for (const [si] of inLine) {
        const k = segKind[si];
        if (!k || !SENSITIVE_KINDS.has(k)) continue;
        if (base === 'notification_text' && !FORMAT_KINDS.has(k)) continue;
        const pr = PRIORITY.indexOf(k);
        if (pr >= 0 && pr < best) {
          best = pr;
          kind = k;
        }
      }
      const isValue = kind !== base || (base !== 'text' && SENSITIVE_KINDS.has(base));
      let inline = false;
      let fragment = false;
      if (kind !== base) {
        // 此行除了這個 kind 的值之外還有其他字 → inline
        const otherText = ln.some((tk) => !tk.space && segKind[tk.seg] !== kind);
        inline = otherText;
        const complete = [...inLine].some(([si, n]) => segKind[si] === kind && n === (segPieceCount.get(si) ?? 0));
        fragment = !complete;
      }
      if (truncated) {
        let t2 = text + '…';
        while (textWidth(t2, font) > maxW && t2.length > 2) t2 = [...t2].slice(0, -2).join('') + '…';
        text = t2;
        if (kind !== base) {
          const lastSeg = ln[ln.length - 1];
          if (lastSeg && segKind[lastSeg.seg] === kind) fragment = true;
        }
      }
      void isValue;
      this.t(text, x, yy, font, kind, { inline, fragment, maxW: maxW + 2 });
      yy += this.lh(font) + gap;
    }
    return yy;
  }

  scene(layout: string, isPiiForm: boolean, noise = 0.06): Scene {
    ocrNoise(this.r, this.sb.boxes, noise);
    const st = STATS.get(layout) ?? { collided: 0, clipped: 0 };
    st.collided += this.collided;
    st.clipped += this.clipped;
    STATS.set(layout, st);
    return {
      id: this.id,
      layout,
      split: 'holdout',
      width: this.W,
      height: this.H,
      ctx: { frameWidth: this.W, frameHeight: this.H, locale: this.lang === 'en' ? 'en' : 'zh-TW' },
      boxes: this.sb.boxes,
      truth: this.sb.truth,
      icons: this.icons,
      isPiiForm,
    };
  }
}

export function newPage(r: Rng, id: string, devices: readonly Device[], langs: readonly Lang[]): Page {
  const device = r.pick(devices);
  const lang = r.pick(langs);
  const size = r.pick(DEVICE_SIZES[device]);
  return new Page(r, id, device, lang, size);
}

/** 表格欄：依比例分配寬度。 */
export type Col = { x: number; w: number };
export function columns(x0: number, totalW: number, ratios: readonly number[]): Col[] {
  const sum = ratios.reduce((a, b) => a + b, 0);
  const out: Col[] = [];
  let x = x0;
  for (const rt of ratios) {
    const w = Math.floor((totalW * rt) / sum);
    out.push({ x, w });
    x += w;
  }
  return out;
}

export type Cell = { t: string; k: TruthKind; o?: TOpts } | null;
export function c(t: string, k: TruthKind = 'text', o?: TOpts): Cell {
  return o ? { t, k, o } : { t, k };
}

/**
 * 表格。viewL / viewR 是可見範圍（水平捲動時，左右被切掉的欄只留可見部分，標 fragment）。
 * 回傳下一列的 y；超出 bottom 的列不放。
 */
export function table(
  p: Page,
  cols: readonly Col[],
  y: number,
  header: readonly string[] | null,
  rows: readonly (readonly Cell[])[],
  font: number,
  rowH: number,
  opt: { viewL?: number; viewR?: number; bottom?: number; headerFont?: number } = {},
): number {
  const viewL = opt.viewL ?? 0;
  const viewR = opt.viewR ?? p.W;
  const bottom = opt.bottom ?? p.H;
  const place = (cell: Cell, col: Col, yy: number, f: number) => {
    if (!cell) return;
    const ty = yy + (rowH - Math.round(f * 1.2)) / 2;
    const left = col.x + 6;
    const right = Math.min(col.x + col.w - 6, viewR);
    if (col.x + col.w <= viewL + 4 || left >= viewR - 4) return;
    if (left < viewL) {
      const visW = right - viewL - 2;
      if (visW < f) return;
      const full = textWidth(cell.t, f);
      // 從左邊被切掉：只留後段
      const shown = full + left <= viewL + 2 ? null : full <= right - left ? clipTail(cell.t, f, Math.min(visW, left + full - viewL - 2)) : clipTail(cell.t, f, visW);
      if (!shown) return;
      const frag = VALUE_KINDS.has(cell.k);
      p.t(shown, viewL + 2, ty, f, cell.k, { ...cell.o, maxW: visW + 1, fragment: frag || (cell.o?.fragment ?? false) });
      return;
    }
    const fitClip = col.x + col.w > viewR;
    p.t(cell.t, left, ty, f, cell.k, { ...cell.o, maxW: right - left, ...(fitClip ? { fit: 'clip' as const } : {}) });
  };
  let yy = y;
  if (header) {
    const hf = opt.headerFont ?? font;
    if (yy + rowH <= bottom) {
      header.forEach((h, i) => {
        const col = cols[i];
        if (col) place({ t: h, k: 'label' }, col, yy, hf);
      });
      yy += rowH;
    }
  }
  for (const row of rows) {
    if (yy + rowH > bottom) break;
    row.forEach((cell, i) => {
      const col = cols[i];
      if (col) place(cell, col, yy, font);
    });
    yy += rowH;
  }
  return yy;
}

/** 由 (seed, index) 導出每個 scene 的亂數種子。 */
export function sceneSeed(seed: number, i: number): number {
  let h = (Math.imul(seed >>> 0, 0x9e3779b1) ^ Math.imul(i + 0x51ed27, 0x85ebca77)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) || 1;
}
