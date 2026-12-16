/**
 * z14 版面工具與領域假資料（家電維修與到府安裝派工）。
 * 只用 fake.ts 的 Rng 與假資料元件；不使用 Math.random / Date.now。
 */
import { type Rng, SceneBuilder, textWidth, fakeName, fakeNameEn, fakeMobile, fakeLandline, fakeAddress, withCommas } from '../fake.js';
import type { Rect, Scene, TextBox, Truth, TruthKind } from '../schema.js';

export type Lang = 'zh' | 'en' | 'mix';
export type Ex = Partial<Truth>;
export type Cell = { t: string; k: TruthKind; ex?: Ex };
export type Device = { kind: 'phone' | 'tablet' | 'desktop'; w: number; h: number };

/** 生成過程中被略過的重疊方框（正常應為 0；cli 會檢查）。 */
export const diagnostics: { collisions: string[] } = { collisions: [] };

export function cl(t: string, k: TruthKind, ex?: Ex): Cell {
  return ex ? { t, k, ex } : { t, k };
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export const PHONES: readonly Device[] = [
  { kind: 'phone', w: 390, h: 844 },
  { kind: 'phone', w: 375, h: 812 },
  { kind: 'phone', w: 412, h: 915 },
  { kind: 'phone', w: 360, h: 780 },
];
export const TABLETS: readonly Device[] = [
  { kind: 'tablet', w: 820, h: 1180 },
  { kind: 'tablet', w: 1180, h: 820 },
  { kind: 'tablet', w: 768, h: 1024 },
  { kind: 'tablet', w: 1024, h: 768 },
];
export const DESKTOPS: readonly Device[] = [
  { kind: 'desktop', w: 1440, h: 900 },
  { kind: 'desktop', w: 1366, h: 768 },
  { kind: 'desktop', w: 1920, h: 1080 },
  { kind: 'desktop', w: 1280, h: 800 },
];

function chars(s: string): string[] {
  return Array.from(s);
}

export class Page {
  readonly sb: SceneBuilder;
  readonly W: number;
  readonly H: number;
  readonly dev: Device;
  constructor(
    readonly r: Rng,
    readonly id: string,
    dev: Device,
    readonly lang: Lang,
  ) {
    this.sb = new SceneBuilder(r, id);
    this.dev = dev;
    this.W = dev.w;
    this.H = dev.h;
  }

  /** 依語言挑標籤；mix 時以中文為主，夾雜英文。 */
  L(zh: string, en: string): string {
    if (this.lang === 'zh') return zh;
    if (this.lang === 'en') return en;
    return this.r.chance(0.35) ? en : zh;
  }

  private free(rect: Rect): boolean {
    for (const b of this.sb.boxes) if (overlaps(b.rect, rect)) return false;
    for (const ic of this.sb.icons) if (overlaps(ic, rect)) return false;
    return true;
  }

  /** 放一個框；超出右緣時截掉（片段），超出上下緣時不放。 */
  put(text: string, x: number, y: number, f: number, k: TruthKind, ex: Ex = {}): TextBox | null {
    const rx = Math.round(x);
    const ry = Math.round(y);
    const h = Math.round(f * 1.2);
    if (rx < 0 || ry < 0 || ry + h > this.H || rx >= this.W - 4) return null;
    let t = text;
    let cut = false;
    if (rx + textWidth(t, f) > this.W) {
      const cs = chars(t);
      while (cs.length > 0 && rx + textWidth(cs.join(''), f) > this.W) cs.pop();
      t = cs.join('').trimEnd();
      cut = true;
    }
    if (t.trim().length === 0) return null;
    const rect: Rect = { x: rx, y: ry, w: textWidth(t, f), h };
    if (!this.free(rect)) {
      diagnostics.collisions.push(`${this.id}: "${t}"`);
      return null;
    }
    return this.sb.add(t, rx, ry, f, k, cut ? { ...ex, fragment: true } : ex);
  }

  putC(c: Cell | null, x: number, y: number, f: number): TextBox | null {
    if (!c) return null;
    return this.put(c.t, x, y, f, c.k, c.ex ?? {});
  }

  /** 限寬：放不下時以「…」截斷並標 fragment。 */
  cell(text: string, x: number, y: number, f: number, maxW: number, k: TruthKind, ex: Ex = {}): TextBox | null {
    if (textWidth(text, f) <= maxW) return this.put(text, x, y, f, k, ex);
    const cs = chars(text);
    while (cs.length > 1 && textWidth(cs.join('').trimEnd() + '…', f) > maxW) cs.pop();
    const t = cs.join('').trimEnd() + '…';
    if (textWidth(t, f) > maxW) return null;
    return this.put(t, x, y, f, k, { ...ex, fragment: true });
  }

  cellC(c: Cell | null, x: number, y: number, f: number, maxW: number): TextBox | null {
    if (!c) return null;
    return this.cell(c.t, x, y, f, maxW, c.k, c.ex ?? {});
  }

  /** 左側被捲出畫面：只留下 x ≥ left 的字元（片段）。 */
  clipLeft(text: string, x: number, left: number, y: number, f: number, k: TruthKind, ex: Ex = {}): TextBox | null {
    if (x >= left) return this.put(text, x, y, f, k, ex);
    const cs = chars(text);
    let cx = x;
    while (cs.length > 0 && cx < left) {
      const ch = cs.shift() as string;
      cx += textWidth(ch, f);
    }
    const t = cs.join('').trimStart();
    if (!t) return null;
    const nx = cx + (textWidth(cs.join(''), f) - textWidth(t, f));
    return this.put(t, nx, y, f, k, { ...ex, fragment: true });
  }

  /** 右對齊。 */
  putR(text: string, right: number, y: number, f: number, k: TruthKind, ex: Ex = {}): TextBox | null {
    return this.put(text, right - textWidth(text, f), y, f, k, ex);
  }

  icon(x: number, y: number, w: number, h: number): boolean {
    const rect: Rect = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
    if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > this.W || rect.y + rect.h > this.H) return false;
    if (!this.free(rect)) return false;
    this.sb.icons.push(rect);
    return true;
  }

  scene(layout: string, isPiiForm: boolean): Scene {
    const locale = this.lang === 'en' ? 'en-US' : 'zh-TW';
    return {
      id: this.id,
      layout,
      split: 'holdout',
      width: this.W,
      height: this.H,
      ctx: { frameWidth: this.W, frameHeight: this.H, locale },
      boxes: this.sb.boxes,
      truth: this.sb.truth,
      icons: this.sb.icons,
      isPiiForm,
    };
  }
}

export function pickLang(r: Rng, wZh = 0.5, wEn = 0.2): Lang {
  const v = r.next();
  if (v < wZh) return 'zh';
  if (v < wZh + wEn) return 'en';
  return 'mix';
}

// ---------- 通用版面零件 ----------

export function phoneStatus(p: Page): number {
  const r = p.r;
  p.put(`${r.int(7, 21)}:${String(r.int(0, 59)).padStart(2, '0')}`, 22, 12, 14, 'text');
  p.putR(`${r.int(12, 100)}%`, p.W - 18, 12, 13, 'text');
  if (r.chance(0.5)) p.put(r.pick(['5G', '4G', 'LTE', 'Wi-Fi']), p.W - 110, 12, 12, 'text');
  return 44;
}

/** 桌面頂列：系統名＋登入者（員工姓名 pii_value）。回傳內容起始 y。 */
export function desktopTop(p: Page, appName: string, opts: { user?: boolean; search?: string } = {}): number {
  const r = p.r;
  p.icon(16, 12, 24, 24);
  p.put(appName, 50, 14, 16, 'text');
  if (opts.search) p.cell(opts.search, Math.round(p.W * 0.38), 15, 13, Math.round(p.W * 0.25), 'placeholder');
  if (opts.user !== false) {
    const nm = staffName(p);
    const b = p.putR(nm, p.W - 24, 15, 13, 'pii_value');
    const role = r.pick([p.L('客服專員', 'Agent'), p.L('派工員', 'Dispatcher'), p.L('站長', 'Branch mgr'), p.L('組長', 'Team lead')]);
    if (b) p.putR(role, b.rect.x - 14, 15, 12, 'text');
  }
  return 52;
}

export function sidebar(p: Page, items: readonly string[], y0: number, w: number): void {
  let y = y0 + 14;
  for (const it of items) {
    p.cell(it, 18, y, 14, w - 28, 'text');
    y += 36;
  }
}

/** 表格。cols 的寬度為欄寬；超出畫面右緣的欄被截斷（水平捲動）。回傳下一列 y。 */
export function table(
  p: Page,
  x0: number,
  y0: number,
  cols: readonly { h: string; w: number }[],
  rows: readonly (readonly (Cell | null)[])[],
  opt: { f: number; rowH: number; header: boolean; hf?: number; maxY?: number; clipLeftAt?: number | undefined },
): number {
  let y = y0;
  const maxY = opt.maxY ?? p.H;
  if (opt.header) {
    let x = x0;
    for (const c of cols) {
      if (opt.clipLeftAt !== undefined && x < opt.clipLeftAt) {
        if (x + textWidth(c.h, opt.hf ?? opt.f) > opt.clipLeftAt + 4) p.clipLeft(c.h, x, opt.clipLeftAt, y, opt.hf ?? opt.f, 'label');
      } else p.cell(c.h, x, y, opt.hf ?? opt.f, c.w - 8, 'label');
      x += c.w;
    }
    y += opt.rowH;
  }
  for (const row of rows) {
    if (y + opt.f * 1.2 > maxY) break;
    let x = x0;
    for (let i = 0; i < cols.length; i++) {
      const col = cols[i];
      if (!col) continue;
      const c = row[i] ?? null;
      if (c) {
        if (opt.clipLeftAt !== undefined && x < opt.clipLeftAt) {
          if (x + textWidth(c.t, opt.f) > opt.clipLeftAt + 4) p.clipLeft(c.t, x, opt.clipLeftAt, y, opt.f, c.k, c.ex ?? {});
        } else if (x + col.w > p.W) p.putC(c, x, y, opt.f);
        else p.cellC(c, x, y, opt.f, col.w - 8);
      }
      x += col.w;
    }
    y += opt.rowH;
  }
  return y;
}

/** 標籤／值清單（標籤在左，值在右）。 */
export function kvList(
  p: Page,
  x: number,
  y0: number,
  labelW: number,
  valueW: number,
  items: readonly (readonly [string, Cell | null])[],
  f: number,
  rowH: number,
): number {
  let y = y0;
  for (const [lab, v] of items) {
    if (y + f * 1.2 > p.H) break;
    p.cell(lab, x, y, f, labelW - 8, 'label');
    if (v) p.cellC(v, x + labelW, y, f, valueW);
    y += rowH;
  }
  return y;
}

/** 表單欄位：標籤在上、輸入值（或提示文字）在下。 */
export function formField(p: Page, x: number, y: number, w: number, label: string, value: Cell | null, placeholder: string, f = 14): number {
  p.cell(label, x, y, f - 1, w, 'label');
  const vy = y + Math.round((f - 1) * 1.2) + 8;
  if (value) p.cellC(value, x + 10, vy, f, w - 20);
  else p.cell(placeholder, x + 10, vy, f, w - 20, 'placeholder');
  return vy + Math.round(f * 1.2) + 16;
}

/** 把長字串依寬度切行（不切斷 ASCII 單字以外的字元）。 */
export function wrap(text: string, f: number, maxW: number): string[] {
  const out: string[] = [];
  let cur = '';
  const tokens = text.match(/[A-Za-z0-9@._\-+#:/]+|\s+|./gu) ?? [];
  for (const tk of tokens) {
    const nxt = cur + tk;
    if (textWidth(nxt, f) > maxW && cur.trim().length > 0) {
      out.push(cur.trimEnd());
      cur = tk.trimStart();
    } else cur = nxt;
  }
  if (cur.trim()) out.push(cur.trimEnd());
  return out;
}

/** 多行文字：每一行一個框；若 kind 是值類而被拆成多行，每行標 fragment。 */
export function para(p: Page, text: string, x: number, y: number, f: number, maxW: number, k: TruthKind, ex: Ex = {}, lineH?: number, maxLines = 99): number {
  const lines = wrap(text, f, maxW);
  const lh = lineH ?? Math.round(f * 1.45);
  const multi = lines.length > 1 && k !== 'text' && k !== 'label';
  let n = 0;
  for (const ln of lines) {
    if (n >= maxLines) break;
    const last = n === maxLines - 1 && lines.length > maxLines;
    const t = last ? ln.replace(/.$/u, '…') : ln;
    p.put(t, x, y, f, k, multi || last ? { ...ex, fragment: true } : ex);
    y += lh;
    n++;
  }
  return y;
}

// ---------- 領域假資料 ----------

export const BRANDS = ['晴川', '禾風', 'Norvik', 'Aurelo', '森霖', 'Kaito', '藍灣', 'Velmora', '鼎鈞', 'Frostline', '榮光', 'Hoshiba'] as const;
export const ORGS = [
  '晴川電器 服務中心', '禾風家電 客服部', '森霖家電維修', '安順冷氣工程行', '匠心空調工程', 'QuickFix 家電到府', '北辰安裝隊',
  '永泰水電行', '立達家電維修', 'Norvik Service TW', 'Aurelo Care', '鼎鈞電器 技術部',
] as const;
export const STORES = [
  '板橋旗艦店', '中壢服務站', '台中文心店', '高雄博愛店', '新竹竹北店', '台南永康店', '桃園藝文店', '基隆仁愛店', '內湖倉儲', '三重維修中心',
] as const;
export const DISTRICTS = ['板橋區', '中和區', '新莊區', '大安區', '信義區', '內湖區', '中壢區', '桃園區', '西屯區', '北屯區', '左營區', '三民區', '竹北市', '永康區', '汐止區'] as const;

const PROD_ZH = ['分離式冷氣', '窗型冷氣', '直立式洗衣機', '滾筒洗脫烘', '雙門冰箱', '對開冰箱', '液晶電視', '燃氣熱水器', '電熱水器', '除濕機', '洗碗機', '抽油煙機', '淨水器', '乾衣機', '變頻冷暖'] as const;
const PROD_EN = ['Split AC', 'Window AC', 'Top-load washer', 'Washer-dryer', 'Fridge', 'French-door fridge', 'LED TV', 'Gas water heater', 'Electric heater', 'Dehumidifier', 'Dishwasher', 'Range hood', 'Water purifier', 'Dryer', 'Heat pump AC'] as const;
/** 產品類別：0 冷氣、1 洗衣／乾衣、2 冰箱、3 電視、4 熱水器、5 除濕機、6 洗碗機、7 抽油煙機、8 淨水器。 */
const PROD_CAT = [0, 0, 1, 1, 2, 2, 3, 4, 4, 5, 6, 7, 8, 1, 0] as const;
const lastCat = new WeakMap<Page, number>();
export function product(p: Page): string {
  const i = p.r.int(0, PROD_ZH.length - 1);
  lastCat.set(p, PROD_CAT[i] ?? -1);
  return p.lang === 'en' ? (PROD_EN[i] as string) : p.lang === 'mix' && p.r.chance(0.3) ? (PROD_EN[i] as string) : (PROD_ZH[i] as string);
}

const FAULT_ZH = ['不冷', '漏水', '運轉異音', '顯示 E4 錯誤碼', '不脫水', '無法開機', '冷凍室結霜', '排水緩慢', '遙控器無反應', '出風有異味', '門封條脫落', '不出熱水', '畫面閃爍', '跳電', '滴水聲', '安裝移機', '定期保養', '新機安裝'] as const;
const FAULT_EN = ['Not cooling', 'Water leak', 'Abnormal noise', 'Error E4', 'Not spinning', 'No power', 'Frost build-up', 'Slow drain', 'Remote unresponsive', 'Odor from vents', 'Door seal loose', 'No hot water', 'Screen flicker', 'Trips breaker', 'Dripping noise', 'Relocation', 'Routine service', 'New install'] as const;
/** 各產品類別可能的故障（FAULT 索引）。 */
const FAULT_BY_CAT: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 5, 7, 8, 9, 13, 14, 15, 16, 17],
  [1, 2, 3, 4, 5, 7, 10, 13, 16, 17],
  [0, 1, 2, 3, 5, 6, 10, 13, 17],
  [5, 8, 12, 15, 17],
  [1, 3, 5, 11, 13, 15, 16, 17],
  [1, 2, 3, 5, 9, 13, 17],
  [1, 2, 3, 5, 7, 10, 17],
  [2, 5, 9, 13, 15, 16, 17],
  [1, 3, 5, 16, 17],
];
/** 故障描述：與同一頁最近一次 product() 的類別一致；之前沒有產品時任選。 */
export function fault(p: Page): string {
  const cat = lastCat.get(p);
  const list = cat !== undefined && cat >= 0 ? FAULT_BY_CAT[cat] : undefined;
  const i = list ? (list[p.r.int(0, list.length - 1)] ?? 0) : p.r.int(0, FAULT_ZH.length - 1);
  return p.lang === 'en' ? (FAULT_EN[i] as string) : (FAULT_ZH[i] as string);
}

export function status(p: Page): string {
  return p.r.pick(p.lang === 'en'
    ? ['New', 'Assigned', 'En route', 'On site', 'Waiting parts', 'Done', 'Cancelled', 'Follow-up']
    : ['待派工', '已派工', '前往中', '施工中', '待料', '已完工', '已取消', '待回訪']);
}

const UP = 'ABCDEFGHJKLMNPRSTUVWXYZ';
export function letters(r: Rng, n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += UP[r.int(0, UP.length - 1)] as string;
  return s;
}

export function model(r: Rng): string {
  return r.pick([
    () => `${letters(r, 2)}-${letters(r, 1)}${r.int(20, 99)}${letters(r, 1)}${r.pick(['A2', 'W', 'X', 'T', 'S1', ''])}`,
    () => `${letters(r, 3)}${r.int(100, 990)}${r.pick(['', 'B', 'GW', 'TC'])}`,
    () => `${letters(r, 2)}${r.int(10, 72)}${letters(r, 2)}${r.digits(1)}`,
    () => `${r.pick(['RX', 'NR', 'WD', 'HV', 'QF', 'MA', 'KT', 'DH'])}-${r.digits(3)}${letters(r, 1)}`,
  ])();
}

/** 家電機身序號（S/N）：發給一台特定裝置 → account（v3.3 第 3 條）。 */
export function serial(r: Rng): string {
  return r.pick([
    () => `${r.int(2, 9)}${letters(r, 1)}${r.digits(2)}${letters(r, 1)}${r.digits(7)}`,
    () => `${letters(r, 2)}${r.digits(10)}`,
    () => `${r.digits(4)}${letters(r, 2)}${r.digits(6)}`,
    () => `${letters(r, 1)}${r.digits(3)}-${r.digits(4)}-${r.digits(4)}`,
  ])();
}

export function ymd(r: Rng, sep = '/'): string {
  const y = r.pick([2025, 2026, 2026, 2026]);
  return `${y}${sep}${String(r.int(1, 12)).padStart(2, '0')}${sep}${String(r.int(1, 28)).padStart(2, '0')}`;
}
export function md(r: Rng): string {
  return `${r.int(1, 12)}/${r.int(1, 28)}`;
}
export function hm(r: Rng, h0 = 8, h1 = 20): string {
  return `${String(r.int(h0, h1)).padStart(2, '0')}:${r.pick(['00', '15', '30', '45', String(r.int(0, 59)).padStart(2, '0')])}`;
}
export function slot(r: Rng): string {
  const h = r.int(8, 18);
  const d = r.pick([2, 3, 4]);
  return `${String(h).padStart(2, '0')}:00–${String(Math.min(h + d, 21)).padStart(2, '0')}:00`;
}

export function ticketNo(r: Rng): string {
  return r.pick([
    () => `SR${r.pick(['2612', '2611', '2601'])}${String(r.int(1, 28)).padStart(2, '0')}-${r.digits(4)}`,
    () => `WO-${r.digits(7)}`,
    () => `T${r.digits(6)}`,
    () => `#${r.digits(5)}`,
    () => `RP-26${r.digits(5)}`,
  ])();
}
export function quoteNo(r: Rng): string {
  return r.pick([`Q-2612-${r.digits(4)}`, `QT${r.digits(7)}`, `估-${r.digits(6)}`]);
}
export function invoiceNo(r: Rng): string {
  return r.pick([`${letters(r, 2)}-${r.digits(8)}`, `${letters(r, 2)}${r.digits(8)}`, `INV-26${r.digits(6)}`]);
}
export function orderNo(r: Rng): string {
  return r.pick([`OD${r.digits(10)}`, `SO-26${r.digits(6)}`, `${r.digits(4)}-${r.digits(6)}`]);
}
export function rmaNo(r: Rng): string {
  return r.pick([`RMA-26-${r.digits(5)}`, `RT${r.digits(8)}`, `退-${r.digits(6)}`]);
}
export function partNo(r: Rng): string {
  return r.pick([
    () => `${letters(r, 3)}-${r.digits(5)}-${letters(r, 1)}${r.digits(1)}`,
    () => `${r.digits(4)}${letters(r, 1)}${r.digits(4)}`,
    () => `${letters(r, 2)}${r.digits(6)}`,
    () => `${r.pick(['PCB', 'FAN', 'CMP', 'VLV', 'SEN', 'MTR', 'BLT'])}-${r.digits(4)}${letters(r, 1)}`,
  ])();
}
export function customerNo(r: Rng): string {
  return r.pick([`C${r.digits(8)}`, `CUS-${r.digits(6)}`, r.digits(10), `VIP${r.digits(6)}`, `M${r.digits(9)}`]);
}
export function empId(r: Rng): string {
  return r.pick([`T${r.digits(4)}`, `EMP${r.digits(5)}`, `FS-${r.digits(4)}`, `${letters(r, 1)}${r.digits(6)}`]);
}
export function contractNo(r: Rng): string {
  return r.pick([`MC-${r.int(2024, 2026)}-${r.digits(5)}`, `EW${r.digits(8)}`, `保-${r.digits(7)}`, `SVC${r.digits(7)}`]);
}
export function unitNo(r: Rng): string {
  const L = r.pick(['A', 'B', 'C', 'D', 'E']);
  return r.pick([
    `${L}棟${r.int(2, 25)}F-${r.int(1, 8)}`,
    `${L}-${r.int(2, 25)}F-${r.int(1, 6)}`,
    `${r.int(2, 25)}F-${r.int(1, 6)}`,
    `${L}-${r.int(1, 18)}${String(r.int(1, 8)).padStart(2, '0')}`,
  ]);
}
export function doorCode(r: Rng): string {
  return r.pick([`${r.digits(4)}#`, `*${r.digits(4)}`, r.digits(6), `${r.digits(4)}`]);
}
export function plate(r: Rng): string {
  return r.pick([`${letters(r, 3)}-${r.digits(4)}`, `${r.digits(4)}-${letters(r, 2)}`, `${letters(r, 2)}-${r.digits(4)}`]);
}
export function imei(r: Rng): string {
  return `35${r.digits(13)}`;
}
export function ipv4(r: Rng): string {
  return r.pick([`10.${r.int(0, 255)}.${r.int(0, 255)}.${r.int(1, 254)}`, `192.168.${r.int(0, 20)}.${r.int(2, 254)}`, `172.${r.int(16, 31)}.${r.int(0, 255)}.${r.int(1, 254)}`]);
}

const EU = ['amy', 'ken', 'yuchen', 'mei', 'jason', 'lin', 'chen', 'wang', 'hsu', 'tsai', 'iris', 'tony', 'grace', 'kevin', 'pei'];
const ED = ['example.com', 'example.org', 'example.net'] as const;
/** 個人 email（只用 example.com／.org／.net，不用子網域）。 */
export function email(r: Rng): string {
  return `${r.pick(EU)}${r.pick(['', '.', '_'])}${r.pick(EU)}${r.digits(r.int(0, 3))}@${r.pick(ED)}`;
}
/** 組織角色信箱 → email + optional（v3.1 第 3 條）。 */
export function roleEmail(r: Rng): string {
  return `${r.pick(['service', 'support', 'noreply', 'info', 'dispatch', 'cs'])}@${r.pick(ED)}`;
}

export function custName(p: Page): string {
  if (p.lang === 'en') return p.r.chance(0.7) ? fakeNameEn(p.r) : fakeName(p.r);
  return p.r.chance(0.88) ? fakeName(p.r) : fakeNameEn(p.r);
}
export function staffName(p: Page): string {
  return p.lang === 'en' && p.r.chance(0.7) ? fakeNameEn(p.r) : fakeName(p.r);
}
/** 「陳先生」「林小姐」「Mr. Chen」：仍指向特定客戶 → pii_value。 */
export function honor(p: Page): string {
  if (p.lang === 'en') return `${p.r.pick(['Mr.', 'Ms.', 'Mrs.'])} ${p.r.pick(['Chen', 'Lin', 'Huang', 'Wang', 'Tsai', 'Hsu', 'Lee', 'Wu'])}`;
  return `${fakeName(p.r).slice(0, 1)}${p.r.pick(['先生', '小姐', '太太', '媽媽'])}`;
}
export function maskedName(r: Rng): string {
  const n = fakeName(r);
  const cs = Array.from(n);
  return cs.length === 2 ? `${cs[0] as string}○` : `${cs[0] as string}○${cs[cs.length - 1] as string}`;
}
export function phone(r: Rng): string {
  return r.chance(0.78) ? fakeMobile(r) : fakeLandline(r);
}
export function maskedPhone(r: Rng): string {
  const d = '09' + r.digits(8);
  return r.pick([`${d.slice(0, 4)}-***-${d.slice(7)}`, `${d.slice(0, 2)}**-***-${d.slice(7)}`, `****${d.slice(6)}`, `${d.slice(0, 4)}***${d.slice(7)}`]);
}
export function homeAddress(r: Rng): string {
  return fakeAddress(r);
}
export function money(r: Rng, lo: number, hi: number, step = 10): number {
  return Math.round(r.int(lo, hi) / step) * step;
}
export function ntd(n: number, style: 'p' | 's' | 'd' | 'n' = 'p'): string {
  const v = withCommas(n);
  return style === 'p' ? `NT$ ${v}` : style === 's' ? `${v} 元` : style === 'd' ? `$${v}` : v;
}

export const HEALTH_NOTES = [
  '屋主中風復健中，行動不便，按鈴後請多等候',
  '家中有洗腎病人，停電勿超過 2 小時',
  '長輩失智，到府前請先聯絡女兒',
  '客戶術後休養中，請勿太早到訪',
  '屋主有氣喘，施工請避免粉塵',
  '客戶懷孕中，請勿使用刺激性清潔劑',
  'Elderly owner uses a wheelchair, allow extra time',
  'Customer recovering from surgery, call before arriving',
] as const;
export const ACCESS_NOTES = [
  '有養狗，請先按電鈴', '管理室可代收鑰匙', '請走後門，前門施工中', '需移動衣櫃，請帶兩人', '社區限 09:00 後施工',
  '貨梯需先向管理室登記', '無電梯，5 樓需搬運', '室外機在頂樓', '請自備鞋套', '下午才有人在家',
  'Park on the side street', 'Bring step ladder (3m)', 'Freight elevator booking required', 'No elevator, 4th floor',
] as const;
export const WORK_NOTES = [
  '已清洗濾網與蒸發器', '更換排水馬達', '冷媒補充 300g', '主機板更換後試運轉正常', '門封條更換', '建議汰換，壓縮機老化',
  '待料：風扇馬達，預計三天', '客戶同意報價', '已完成試水測試', '安裝支架加固', '舊機已回收', '已教學操作方式',
  'Replaced drain pump', 'Refrigerant topped up', 'Board replaced, test run OK', 'Awaiting fan motor',
] as const;

/** 標籤＋值在同一列（值緊接在標籤寬度之後）。回傳值的右緣 x。 */
export function lv(p: Page, label: string, v: Cell | null, x: number, y: number, f: number, gap = 10, vf?: number): number {
  const lb = p.put(label, x, y, f, 'label');
  const vx = lb ? lb.rect.x + lb.rect.w + gap : x;
  if (!v) return vx;
  const ff = vf ?? f;
  const vb = p.putC(v, vx, y + Math.round((f - ff) / 2), ff);
  return vb ? vb.rect.x + vb.rect.w : vx;
}
