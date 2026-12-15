/**
 * z12 共用工具：版面放置（自動截斷、不重疊的列）、句中夾帶值的換行標註、汽車維修／租車領域假資料。
 * 全部是合成假資料；email 只用 example.com／example.org／example.net。
 */
import type { Rect, TextBox, Truth, TruthKind } from '../schema.js';
import { Rng, SceneBuilder, SENSITIVE_KINDS, textWidth, fakeName, withCommas, fmtAmount, maskMiddle } from '../fake.js';

export type Lang = 'zh' | 'en' | 'mix';
export type Extra = Partial<Truth>;
export type DevName = 'phone' | 'tablet' | 'desktop';

export const DEV: Record<DevName, { w: number; h: number; f: number; pad: number }> = {
  phone: { w: 390, h: 844, f: 14, pad: 16 },
  tablet: { w: 1180, h: 820, f: 15, pad: 24 },
  desktop: { w: 1440, h: 900, f: 13, pad: 24 },
};

/** 值類（截斷時要標 fragment）的 kind。 */
const VALUE_KINDS = new Set<TruthKind>([...SENSITIVE_KINDS, 'other_amount']);

/** 句中夾帶多個值時的優先順序（v3.3 第 7 條）。 */
const PRIO: TruthKind[] = ['password', 'id_number', 'card', 'account', 'phone', 'email', 'pii_value', 'balance_labeled', 'input_value'];
const FORMAT_KINDS = new Set<TruthKind>(['password', 'id_number', 'card', 'account', 'phone', 'email']);

const INLINE_PREFIX = /^(末四碼|末五碼|尾號|ending|轉帳 末五碼|Transfer last5|車隊卡|Fleet card|手機|Mobile|卡號|Card)\s/;

export type Seg = string | readonly [string, TruthKind];
export type Cell = readonly [string, TruthKind, Extra?] | null;

export class Page {
  readonly b: SceneBuilder;
  readonly W: number;
  readonly H: number;
  readonly f: number;
  readonly pad: number;
  isPiiForm = false;
  constructor(
    readonly r: Rng,
    readonly id: string,
    readonly dev: DevName,
    readonly lang: Lang,
    size?: { w: number; h: number },
  ) {
    const d = DEV[dev];
    this.W = size?.w ?? d.w;
    this.H = size?.h ?? d.h;
    this.f = d.f;
    this.pad = d.pad;
    this.b = new SceneBuilder(r, id);
  }

  /** 依語言挑字串；mix 時每次隨機。 */
  L(zh: string, en: string): string {
    if (this.lang === 'zh') return zh;
    if (this.lang === 'en') return en;
    return this.r.chance(0.5) ? zh : en;
  }

  lh(f: number): number {
    return Math.round(f * 1.2);
  }

  fitsY(y: number, f: number): boolean {
    return Math.round(y) >= 0 && Math.round(y) + this.lh(f) <= this.H - 2;
  }

  /** 放一個框；超出 maxW 或畫面右緣就以省略號截斷（值類標 fragment）。放不下回傳 null。 */
  put(text: string, x: number, y: number, f: number, kind: TruthKind, extra: Extra = {}, maxW?: number): TextBox | null {
    const rx = Math.round(x);
    const ry = Math.round(y);
    if (rx < 0 || !this.fitsY(ry, f)) return null;
    const limit = Math.min(maxW ?? Number.POSITIVE_INFINITY, this.W - 2 - rx);
    if (limit < f * 1.5) return null;
    let t = text.trim();
    if (t.length === 0) return null;
    let truncated = false;
    if (textWidth(t, f) > limit) {
      const chars = Array.from(t);
      while (chars.length > 0 && textWidth(chars.join('').trimEnd() + '…', f) > limit) chars.pop();
      const head = chars.join('').trimEnd();
      if (Array.from(head).length < 2) return null;
      t = head + '…';
      truncated = true;
    }
    const ex: Extra = { ...extra };
    // 值框前面帶著標籤字（「末四碼 1234」「車隊卡 5158」「轉帳 末五碼 87593」）→ inline
    if (SENSITIVE_KINDS.has(kind) && ex.inline === undefined && INLINE_PREFIX.test(t)) ex.inline = true;
    if (truncated && VALUE_KINDS.has(kind)) {
      ex.fragment = true;
      // v3.3 第 8 條：看不到值的任何字元（只剩遮蔽記號、省略號）→ optional
      if (SENSITIVE_KINDS.has(kind) && /^[\s•*●X\-./…]*$/u.test(t)) ex.optional = true;
    }
    return this.b.add(t, rx, ry, f, kind, ex);
  }

  /** 放一個不截斷的框，寬度必須放得下，否則改用 put 的截斷。 */
  icon(x: number, y: number, w: number, h: number): void {
    const rc: Rect = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
    if (rc.x < 0 || rc.y < 0 || rc.x + rc.w > this.W || rc.y + rc.h > this.H) return;
    this.b.icons.push(rc);
  }

  /** 一列：cells 依 xs 放置，每格最大寬度到下一格之前。 */
  row(y: number, f: number, xs: readonly number[], cells: readonly Cell[], right?: number): void {
    const R = right ?? this.W - this.pad;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const x = xs[i];
      if (!c || x === undefined) continue;
      const nx = xs[i + 1] ?? R;
      this.put(c[0], x, y, f, c[1], c[2] ?? {}, Math.max(0, nx - x - 10));
    }
  }

  /**
   * 標籤＋值：inline 時同一框（kind 為值的 kind，敏感時加 inline: true）；
   * 否則標籤一框、值一框（值在右側 vx 或下方）。回傳下一列的 y。
   */
  lv(label: string, value: string, x: number, y: number, f: number, kind: TruthKind, o: { inline?: boolean | undefined; vx?: number | undefined; below?: boolean | undefined; maxW?: number | undefined; extra?: Extra | undefined } = {}): number {
    const sep = /[一-鿿]/.test(label) ? '：' : ': ';
    const maxW = o.maxW ?? this.W - this.pad - x;
    if (o.inline) {
      const ex: Extra = { ...(o.extra ?? {}) };
      if (SENSITIVE_KINDS.has(kind)) ex.inline = true;
      this.put(`${label}${sep}${value}`, x, y, f, kind, ex, maxW);
      return y + this.lh(f) + 8;
    }
    const lb = this.put(label, x, y, f, 'label', {}, o.vx !== undefined ? o.vx - x - 8 : maxW);
    if (o.below) {
      const vy = y + this.lh(f) + 4;
      this.put(value, x, vy, f, kind, o.extra ?? {}, maxW);
      return vy + this.lh(f) + 10;
    }
    const vx = o.vx ?? x + (lb ? lb.rect.w : 0) + 14;
    this.put(value, vx, y, f, kind, o.extra ?? {}, maxW - (vx - x));
    return y + this.lh(f) + 8;
  }

  /**
   * 句子／自由文字：segments 中的值帶 kind；換行後每一行依 v3.3 第 7 條決定 kind：
   * 行內有值 → 最敏感值的 kind（有其他字時 inline）；值被行切開 → fragment。
   * base 為 notification_text 時，只有格式型值會取代它（v3.4 第 4 條）。
   */
  note(segs: readonly Seg[], x: number, y: number, f: number, maxW: number, base: TruthKind, maxLines = 6): number {
    let full = '';
    const spans: { s: number; e: number; k: TruthKind }[] = [];
    for (const sg of segs) {
      if (typeof sg === 'string') full += sg;
      else {
        spans.push({ s: full.length, e: full.length + sg[0].length, k: sg[1] });
        full += sg[0];
      }
    }
    const lines = wrapIdx(full, f, maxW);
    let cy = y;
    for (let li = 0; li < lines.length && li < maxLines; li++) {
      const ln = lines[li];
      if (!ln) continue;
      let [s, e] = ln;
      let truncatedTail = false;
      if (li === maxLines - 1 && li < lines.length - 1) truncatedTail = true;
      let txt = full.slice(s, e);
      if (truncatedTail) {
        while (txt.length > 1 && textWidth(txt + '…', f) > maxW) txt = txt.slice(0, -1);
        e = s + txt.length;
        txt = txt + '…';
      }
      const over = spans.filter((sp) => sp.s < e && sp.e > s);
      let kind: TruthKind = base;
      const ex: Extra = {};
      if (over.length > 0) {
        let best: TruthKind | null = null;
        for (const k of PRIO) if (over.some((o) => o.k === k)) { best = k; break; }
        if (best && (base !== 'notification_text' || FORMAT_KINDS.has(best))) {
          kind = best;
          // 行內有值以外的字 → inline
          let outside = false;
          for (let i = s; i < e; i++) {
            const ch = full[i] ?? '';
            if (/\s/.test(ch)) continue;
            if (!spans.some((sp) => sp.s <= i && i < sp.e)) { outside = true; break; }
          }
          if (outside && SENSITIVE_KINDS.has(kind)) ex.inline = true;
          if (over.some((o) => o.k === kind && (o.s < s || o.e > e))) ex.fragment = true;
        } else if (base === 'notification_text') {
          if (over.some((o) => o.s < s || o.e > e)) ex.fragment = true;
        }
      } else if (lines.length > 1 && base !== 'text' && base !== 'notification_text') {
        ex.fragment = true;
      }
      if (!this.fitsY(cy, f)) break;
      this.b.add(txt.trim().length > 0 ? txt.trim() : txt, x, cy, f, kind, ex);
      cy += this.lh(f) + 3;
    }
    return cy + 5;
  }
}

/** 以寬度換行，回傳每行 [start, end)；英文盡量在空白處斷。 */
export function wrapIdx(text: string, f: number, maxW: number): [number, number][] {
  const out: [number, number][] = [];
  let s = 0;
  while (s < text.length) {
    while (s < text.length && text[s] === ' ') s++;
    if (s >= text.length) break;
    let e = s;
    while (e < text.length && textWidth(text.slice(s, e + 1), f) <= maxW) e++;
    if (e === s) e = s + 1;
    if (e < text.length) {
      const sp = text.lastIndexOf(' ', e);
      if (sp > s + 4 && /[A-Za-z0-9]/.test(text[e] ?? '')) e = sp;
    }
    let ee = e;
    while (ee > s && text[ee - 1] === ' ') ee--;
    out.push([s, ee]);
    s = e;
  }
  return out;
}

// ---------------- 領域假資料 ----------------
const LET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const VINCH = 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789';
export function letters(r: Rng, n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += LET.charAt(r.int(0, LET.length - 1));
  return s;
}
export function d(r: Rng, n: number): string {
  return r.digits(n);
}
export function plate(r: Rng): string {
  return r.pick([
    () => `${letters(r, 3)}-${r.digits(4)}`,
    () => `${letters(r, 3)}-${r.digits(4)}`,
    () => `${letters(r, 2)}-${r.digits(4)}`,
    () => `${r.digits(4)}-${letters(r, 2)}`,
    () => `${letters(r, 3)}${r.digits(4)}`,
  ])();
}
export function rentalPlate(r: Rng): string {
  return r.pick([`R${letters(r, 2)}-${r.digits(4)}`, `R${letters(r, 2)}-${r.digits(4)}`, `R${letters(r, 2)}${r.digits(4)}`]);
}
export function vin(r: Rng): string {
  let s = r.pick(['RFC', 'RKL', 'JZV', 'LVX', 'WNV', 'KMZ']);
  for (let i = 0; i < 14; i++) s += VINCH.charAt(r.int(0, VINCH.length - 1));
  return s;
}
const DOMAINS = ['example.com', 'example.org', 'example.net'] as const;
const EU = ['amy', 'ken', 'yuchen', 'mei', 'jason', 'lin', 'chen', 'wang', 'hsu', 'tsai', 'iris', 'tony', 'grace', 'peihan', 'weiting', 'kevin'];
export function email(r: Rng): string {
  return `${r.pick(EU)}${r.pick(['', '.', '_'])}${r.pick(EU)}${r.digits(r.int(0, 3))}@${r.pick(DOMAINS)}`;
}
export function roleEmail(r: Rng): string {
  return `${r.pick(['service', 'noreply', 'booking', 'parts', 'support', 'info', 'claims'])}@${r.pick(DOMAINS)}`;
}
const EN_FIRST = ['Amy', 'Ken', 'Jason', 'Mei', 'Kevin', 'Iris', 'Tony', 'Grace', 'Daniel', 'Sophie', 'Marco', 'Hannah', 'Yuki', 'Liam', 'Nora', 'Oscar', 'Priya', 'Felix'];
const EN_LAST = ['Chen', 'Lin', 'Huang', 'Wang', 'Tsai', 'Hsu', 'Novak', 'Keller', 'Tanaka', 'Moreau', 'Silva', 'Brooks', 'Okafor', 'Larsen', 'Nguyen', 'Patel'];
export function nameEn(r: Rng): string {
  return `${r.pick(EN_FIRST)} ${r.pick(EN_LAST)}`;
}
export function person(r: Rng, lang: Lang): string {
  if (lang === 'en') return r.chance(0.75) ? nameEn(r) : fakeName(r);
  if (lang === 'mix') return r.chance(0.35) ? nameEn(r) : fakeName(r);
  return r.chance(0.9) ? fakeName(r) : nameEn(r);
}
/** 「王先生」「林小姐」 */
export function honorific(r: Rng): string {
  return fakeName(r).slice(0, 1) + r.pick(['先生', '小姐', '先生', '太太']);
}
export function staffShort(r: Rng): string {
  return r.pick(['阿', '小']) + fakeName(r).slice(1, 2);
}
export function empId(r: Rng): string {
  return r.pick([`E${r.digits(5)}`, `T-${r.digits(4)}`, `SA${r.digits(4)}`, `EMP${r.digits(6)}`, `M${r.digits(4)}`]);
}
export function custNo(r: Rng): string {
  return r.pick([`C${r.digits(6)}`, `CU-${r.digits(7)}`, `M${r.digits(8)}`, `VIP${r.digits(5)}`]);
}
export function woNo(r: Rng): string {
  return r.pick([`WO-2612-${r.digits(4)}`, `RO${r.digits(7)}`, `W${r.digits(2)}-${r.digits(5)}`, `#${r.digits(6)}`]);
}
export function invNo(r: Rng): string {
  return r.pick([`INV-2612${r.digits(4)}`, `SI${r.digits(8)}`, `${letters(r, 2)}-${r.digits(8)}`]);
}
export function resNo(r: Rng): string {
  return r.pick([`RSV-${letters(r, 2)}${r.digits(5)}`, `BK${r.digits(8)}`, `${letters(r, 1)}${r.digits(3)}${letters(r, 2)}${r.digits(2)}`]);
}
export function agreementNo(r: Rng): string {
  return r.pick([`RA-2026-${r.digits(6)}`, `CT${r.digits(9)}`, `A-${r.digits(3)}-${r.digits(5)}`]);
}
export function partNo(r: Rng): string {
  return r.pick([
    () => `${r.digits(5)}-${letters(r, 2)}${r.digits(3)}`,
    () => `CV-${r.digits(5)}-${letters(r, 1)}${r.digits(1)}${letters(r, 1)}`,
    () => `${letters(r, 3)}${r.digits(6)}`,
    () => `${r.digits(2)}${letters(r, 1)}-${r.digits(4)}-${r.digits(2)}`,
  ])();
}
export function fleetNo(r: Rng): string {
  return r.pick([`FL-${r.digits(4)}`, `U${r.digits(3)}`, `#${r.digits(3)}`, `${letters(r, 2)}-${r.digits(3)}`]);
}
/** 外國駕照號碼、國際駕照號碼（v3 第 5 條比照外國身分號碼 → id_number）。 */
export function foreignLicense(r: Rng): string {
  return r.pick([`${letters(r, 1)}${r.digits(7)}`, `${letters(r, 1)}${r.digits(3)}-${r.digits(4)}-${r.digits(4)}`, `${r.digits(3)} ${r.digits(3)} ${r.digits(3)}`, `DL${r.digits(8)}`]);
}
export function passport(r: Rng): string {
  return r.pick([r.digits(9), `${letters(r, 1)}${r.digits(8)}`, `${letters(r, 2)}${r.digits(7)}`]);
}
export function policyNo(r: Rng): string {
  return r.pick([`${r.digits(4)}-${r.digits(2)}-${r.digits(6)}`, `P${r.digits(10)}`, `${letters(r, 3)}${r.digits(9)}`]);
}
export function telematicsId(r: Rng): string {
  return r.pick([`TMX-${hex(r, 8)}`, `TBOX${r.digits(10)}`, `GW-${hex(r, 4)}-${hex(r, 4)}`]);
}
export function imei(r: Rng): string {
  return `35${r.digits(13)}`;
}
export function hex(r: Rng, n: number): string {
  const H = '0123456789ABCDEF';
  let s = '';
  for (let i = 0; i < n; i++) s += H.charAt(r.int(0, 15));
  return s;
}
export function etag(r: Rng): string {
  return r.pick([`${r.digits(4)}-${r.digits(4)}-${r.digits(2)}`, r.digits(10)]);
}
export function km(r: Rng, min = 600, max = 240000): string {
  return `${withCommas(r.int(min, max))}${r.pick([' km', ' km', 'km', ' 公里'])}`;
}
export function money(r: Rng, min: number, max: number, style?: 'ntd_prefix' | 'ntd_suffix' | 'dollar' | 'twd' | 'plain'): string {
  const n = Math.round(r.int(min, max) / 10) * 10;
  return fmtAmount(r, n, style, 0);
}
export function moneyN(r: Rng, n: number, style?: 'ntd_prefix' | 'ntd_suffix' | 'dollar' | 'twd' | 'plain'): string {
  return fmtAmount(r, n, style, 0);
}
export function hhmm(r: Rng, h0 = 8, h1 = 19): string {
  return `${String(r.int(h0, h1)).padStart(2, '0')}:${r.pick(['00', '10', '15', '20', '30', '40', '45', '50'])}`;
}
export function dateStr(r: Rng, year = 2026): string {
  const m = r.int(1, 12);
  const dd = r.int(1, 28);
  return r.pick([`${year}/${String(m).padStart(2, '0')}/${String(dd).padStart(2, '0')}`, `${m}/${dd}`, `${year}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`]);
}
export function last4(r: Rng): string {
  return r.digits(4);
}
export function maskedCard(r: Rng): string {
  const t = r.digits(4);
  return r.pick([`**** **** **** ${t}`, `•••• ${t}`, `Visa •••• ${t}`, `Mastercard ${t}`, `JCB ****${t}`, `ending ${t}`, `末四碼 ${t}`]);
}
export function maskedId(r: Rng, id: string): string {
  return r.pick([maskMiddle(id, 3, 3), maskMiddle(id, 1, 4), maskMiddle(id, 4, 2, '●')]);
}
export function maskedPhone(r: Rng): string {
  const p = '09' + r.digits(8);
  return r.pick([`${p.slice(0, 4)}-***-${p.slice(7)}`, `${p.slice(0, 2)}**-***-${p.slice(7)}`, `****${p.slice(6)}`]);
}

export const MODELS = ['Corvano Aster 1.8', 'Corvano Brisa', 'Hikaru Sorel 2.0', 'Hikaru Mira-X', 'Velta C3 Hybrid', 'Velta Tour 7', 'Nordek Vika', 'Ardena GT', 'Kestrel EV5', 'Sunwa Pino', 'Corvano Terra 4WD', 'Hikaru Lumo EV'];
export const COLORS_ZH = ['白', '黑', '銀', '灰', '紅', '藍', '珍珠白', '鐵灰'];
export const COLORS_EN = ['White', 'Black', 'Silver', 'Grey', 'Red', 'Blue', 'Pearl', 'Gunmetal'];
export const COMPLAINTS: readonly (readonly [string, string])[] = [
  ['冷氣不冷', 'A/C not cold'],
  ['煞車有異音', 'Brake squeal'],
  ['引擎故障燈亮', 'Check engine light on'],
  ['時速 100 方向盤抖動', 'Steering shake at 100 km/h'],
  ['怠速不穩', 'Rough idle'],
  ['早上無法發動', 'No start in the morning'],
  ['右前輪慢漏氣', 'Slow leak RF tire'],
  ['雨刷刮不乾淨', 'Wipers streaking'],
  ['水溫偏高', 'Coolant temp high'],
  ['變速箱換檔頓挫', 'Harsh shifting'],
  ['底盤過坑有咚咚聲', 'Clunk over bumps'],
  ['胎壓警示燈亮', 'TPMS warning'],
];
export const SERVICES: readonly (readonly [string, string, number])[] = [
  ['定期保養 10,000km', '10,000 km service', 3200],
  ['更換機油＋機油芯', 'Oil & filter change', 1650],
  ['四輪定位', 'Wheel alignment', 1200],
  ['輪胎換新 ×4', 'Tires ×4 replace', 12800],
  ['前煞車來令片更換', 'Front brake pads', 2600],
  ['冷氣濾網更換', 'Cabin filter', 650],
  ['電瓶更換', 'Battery replacement', 3900],
  ['變速箱油更換', 'ATF change', 3400],
  ['水箱精更換', 'Coolant flush', 1500],
  ['火星塞更換 ×4', 'Spark plugs ×4', 2400],
  ['輪胎對調', 'Tire rotation', 400],
  ['冷媒補充', 'A/C recharge', 1800],
  ['雨刷更換', 'Wiper blades', 680],
  ['底盤檢查', 'Undercarriage inspection', 0],
];
export const PARTS: readonly (readonly [string, string])[] = [
  ['機油芯', 'Oil filter'],
  ['空氣濾清器', 'Air filter'],
  ['冷氣濾網', 'Cabin filter'],
  ['前來令片', 'Front brake pads'],
  ['後來令片', 'Rear brake pads'],
  ['火星塞', 'Spark plug'],
  ['雨刷片 24"', 'Wiper blade 24"'],
  ['電瓶 55B24L', 'Battery 55B24L'],
  ['煞車油 DOT4', 'Brake fluid DOT4'],
  ['全合成機油 5W-30 4L', 'Engine oil 5W-30 4L'],
  ['外皮帶', 'Serpentine belt'],
  ['避震器 前左', 'Front strut LH'],
  ['輪胎 205/55R16', 'Tire 205/55R16'],
  ['輪胎 225/45R18', 'Tire 225/45R18'],
  ['水箱精 2L', 'Coolant 2L'],
];
export const SHOPS = ['順輪汽車保修廠', '北辰車業 中和服務廠', 'Velta 新莊服務中心', '快胎王 竹北店', '鴻碩汽車 西屯廠', 'Hikaru 汐止服務廠', 'AutoPlus 內湖保修', '佳駿輪胎館'];
export const RENTALS = ['Roadway Rent-a-Car', '安行租車', 'GoRide 租車', 'Isle Car Rental', '駿程租賃'];
export const BRANCHES: readonly (readonly [string, string])[] = [
  ['桃園機場二航站', 'TPE Airport T2'],
  ['台北站前店', 'Taipei Main Stn'],
  ['台中高鐵站', 'Taichung HSR'],
  ['高雄小港店', 'Kaohsiung Airport'],
  ['花蓮車站店', 'Hualien Stn'],
  ['新竹高鐵站', 'Hsinchu HSR'],
  ['台南永康店', 'Tainan Yongkang'],
];
export const RENT_CLASS = ['經濟型 A', '中型 B', '休旅 C', '七人座 D', '電動 E', 'Compact', 'Midsize', 'SUV', 'Van 7-seat', 'EV'];

export function shopAddress(r: Rng): string {
  return `${r.pick(['新北市中和區', '臺中市西屯區', '新竹縣竹北市', '桃園市大園區', '臺北市內湖區', '高雄市小港區'])}${r.pick(['景平路', '工業區一路', '光明六路', '航站南路', '瑞光路', '中山四路'])}${r.int(10, 899)}號`;
}

export function pct(r: Rng): string {
  return `${r.int(5, 100)}%`;
}

export function fuel(r: Rng, lang: Lang): string {
  const v = r.pick(['F', '7/8', '3/4', '5/8', '1/2', '3/8', '1/4', 'E']);
  return lang === 'en' ? `Fuel ${v}` : r.chance(0.5) ? `油量 ${v}` : v;
}

export { withCommas };
