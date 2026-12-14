/**
 * 假資料基本元件：可重現的亂數，加上合成身分證、電話、帳號、卡號、姓名、地址、金額。
 * 全部隨機產生，不對應任何真實個人。
 */
import type { Rect, TextBox, Truth, TruthKind } from './schema.js';

// ---------- 可重現亂數 ----------
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 1;
  }
  next(): number {
    // mulberry32
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)] as T;
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  digits(n: number): string {
    let s = '';
    for (let i = 0; i < n; i++) s += String(this.int(0, 9));
    return s;
  }
}

// ---------- 台灣身分證 ----------
const ID_LETTER_CODE: Record<string, number> = {
  A: 10, B: 11, C: 12, D: 13, E: 14, F: 15, G: 16, H: 17, I: 34, J: 18, K: 19, L: 20, M: 21,
  N: 22, O: 35, P: 23, Q: 24, R: 25, S: 26, T: 27, U: 28, V: 29, W: 32, X: 30, Y: 31, Z: 33,
};

export function twIdCheckDigit(first9: string): number {
  const code = ID_LETTER_CODE[first9[0] as string] as number;
  let sum = Math.floor(code / 10) + (code % 10) * 9;
  const w = [8, 7, 6, 5, 4, 3, 2, 1];
  for (let i = 0; i < 8; i++) sum += Number(first9[i + 1]) * (w[i] as number);
  return (10 - (sum % 10)) % 10;
}

/** 合成身分證：第二碼 1/2（國民）或 8/9（新式居留證），檢查碼正確。 */
export function fakeTwId(r: Rng): string {
  const letter = r.pick(Object.keys(ID_LETTER_CODE));
  const second = r.pick(['1', '2', '1', '2', '8', '9']);
  const first9 = letter + second + r.digits(7);
  return first9 + String(twIdCheckDigit(first9));
}

export function maskMiddle(s: string, keepHead: number, keepTail: number, ch = '*'): string {
  return s.slice(0, keepHead) + ch.repeat(Math.max(0, s.length - keepHead - keepTail)) + s.slice(s.length - keepTail);
}

// ---------- 電話 ----------
export function fakeMobile(r: Rng): string {
  const d = '09' + r.digits(8);
  return r.pick([
    `${d.slice(0, 4)}-${d.slice(4, 7)}-${d.slice(7)}`,
    `${d.slice(0, 4)}${d.slice(4)}`,
    `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}`,
    `+886 ${d.slice(1, 4)}-${d.slice(4, 7)}-${d.slice(7)}`,
    `+886-${d.slice(1)}`,
  ]);
}

export function fakeLandline(r: Rng): string {
  const area = r.pick(['02', '03', '04', '05', '06', '07', '08', '037', '049', '089']);
  const len = area === '02' ? 8 : area.length === 3 ? 6 : 7;
  const n = r.digits(len);
  const head = n.slice(0, len - 4);
  const tail = n.slice(len - 4);
  return r.pick([`(${area})${head}-${tail}`, `${area}-${head}-${tail}`, `${area}-${head}${tail}`, `+886-${area.slice(1)}-${head}-${tail}`]);
}

// ---------- email（只用保留網域）----------
const EMAIL_USERS = ['amy', 'ken', 'yuchen', 'mei', 'jason', 'lin', 'chen', 'wang', 'hsu', 'tsai', 'test', 'user'];
export function fakeEmail(r: Rng): string {
  const u = r.pick(EMAIL_USERS) + r.pick(['', '.', '_']) + r.pick(EMAIL_USERS) + r.digits(r.int(0, 3));
  return `${u}@${r.pick(['example.com', 'example.org', 'example.net', 'mail.example.com'])}`;
}

// ---------- 銀行／證券帳號 ----------
export function fakeBankAccount(r: Rng): string {
  return r.pick([
    () => `${r.digits(3)}-${r.digits(2)}-${r.digits(6)}-${r.digits(1)}`,
    () => r.digits(r.int(12, 14)),
    () => `${r.digits(4)}-${r.digits(3)}-${r.digits(6)}`,
    () => `${r.digits(3)}-${r.digits(9)}`,
  ])();
}

export function fakeMaskedAccount(r: Rng): string {
  return r.pick([`****${r.digits(4)}`, `*${r.digits(4)}`, `${r.digits(3)}-***-***${r.digits(3)}`, `尾號 ${r.digits(4)}`]);
}

export function fakeBrokerAccount(r: Rng): string {
  return r.pick([`${r.digits(4)}-${r.digits(7)}`, r.digits(7), `${r.digits(4)}${r.digits(7)}`]);
}

export function fakeUserId(r: Rng): string {
  return r.pick([fakeTwId(r), `${r.pick(['amy', 'ken', 'user', 'mei'])}${r.digits(r.int(2, 5))}`, r.digits(8)]);
}

// ---------- 信用卡（Luhn，測試用 BIN 前綴）----------
export function luhnCheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    let d = Number(body[body.length - 1 - i]);
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return (10 - (sum % 10)) % 10;
}

export function fakeCard(r: Rng): string {
  const prefix = r.pick(['400000', '411111', '555555', '520082', '378282', '356600']);
  const len = prefix.startsWith('37') ? 15 : 16;
  const body = prefix + r.digits(len - prefix.length - 1);
  const n = body + String(luhnCheckDigit(body));
  if (len === 15) return r.pick([`${n.slice(0, 4)} ${n.slice(4, 10)} ${n.slice(10)}`, n]);
  return r.pick([
    `${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8, 12)} ${n.slice(12)}`,
    `${n.slice(0, 4)}-${n.slice(4, 8)}-${n.slice(8, 12)}-${n.slice(12)}`,
    n,
  ]);
}

export function fakeMaskedCard(r: Rng): string {
  const t = r.digits(4);
  return r.pick([`**** **** **** ${t}`, `****-****-****-${t}`, `${r.pick(['4000', '5555'])} **** **** ${t}`, `末四碼 ${t}`]);
}

// ---------- 姓名／地址／生日 ----------
const SURNAMES = ['陳', '林', '黃', '張', '李', '王', '吳', '劉', '蔡', '楊', '許', '鄭', '謝', '郭', '洪', '曾', '邱', '廖', '賴', '周'];
const GIVEN = ['怡', '君', '志', '明', '雅', '婷', '家', '豪', '宗', '翰', '佳', '穎', '冠', '宇', '淑', '芬', '俊', '傑', '詩', '涵', '柏', '均', '品', '妤'];
export function fakeName(r: Rng): string {
  return r.pick(SURNAMES) + r.pick(GIVEN) + (r.chance(0.85) ? r.pick(GIVEN) : '');
}
export function fakeNameEn(r: Rng): string {
  return `${r.pick(['Amy', 'Ken', 'Jason', 'Mei', 'Kevin', 'Iris', 'Tony', 'Grace'])} ${r.pick(['Chen', 'Lin', 'Huang', 'Wang', 'Tsai', 'Hsu'])}`;
}

const CITIES = ['臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市', '新竹市', '基隆市', '嘉義市', '宜蘭縣'];
const DISTRICTS = ['中正區', '大安區', '板橋區', '中壢區', '西屯區', '東區', '前鎮區', '北區', '三民區', '信義區'];
const ROADS = ['中山路', '民生路', '和平東路', '復興南路', '光復路', '自由路', '建國路', '文化路', '成功路', '中華路'];
export function fakeAddress(r: Rng): string {
  const sec = r.chance(0.5) ? `${r.pick(['一', '二', '三'])}段` : '';
  const lane = r.chance(0.4) ? `${r.int(1, 300)}巷` : '';
  const floor = r.chance(0.6) ? `${r.int(2, 20)}樓` : '';
  return `${r.chance(0.3) ? r.int(100, 999) : ''}${r.pick(CITIES)}${r.pick(DISTRICTS)}${r.pick(ROADS)}${sec}${lane}${r.int(1, 500)}號${floor}`;
}

export function fakeBirthday(r: Rng): string {
  const y = r.int(1950, 2005);
  const m = String(r.int(1, 12)).padStart(2, '0');
  const d = String(r.int(1, 28)).padStart(2, '0');
  return r.pick([`${y}/${m}/${d}`, `${y}-${m}-${d}`, `民國${y - 1911}年${Number(m)}月${Number(d)}日`, `${y - 1911}/${m}/${d}`]);
}

// ---------- 金額 ----------
export function withCommas(n: number, decimals = 0): string {
  const [i, f] = Math.abs(n).toFixed(decimals).split('.');
  const s = (i as string).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (n < 0 ? '-' : '') + s + (f ? '.' + f : '');
}

export type AmountStyle = 'ntd_prefix' | 'ntd_suffix' | 'dollar' | 'twd' | 'plain' | 'usd';
export function fmtAmount(r: Rng, n: number, style?: AmountStyle, decimals?: number): string {
  const st = style ?? r.pick<AmountStyle>(['ntd_prefix', 'ntd_suffix', 'dollar', 'twd', 'plain']);
  const dec = decimals ?? (r.chance(0.3) ? 2 : 0);
  const v = withCommas(n, dec);
  switch (st) {
    case 'ntd_prefix':
      return `NT$ ${v}`;
    case 'ntd_suffix':
      return `${v} 元`;
    case 'dollar':
      return `$${v}`;
    case 'twd':
      return `TWD ${v}`;
    case 'usd':
      return `USD ${withCommas(n, 2)}`;
    case 'plain':
      return v;
  }
}

// ---------- 版面工具 ----------
export function textWidth(text: string, fontPx: number): number {
  let w = 0;
  for (const ch of text) w += /[\u0000-ÿ]/.test(ch) ? fontPx * 0.56 : fontPx;
  return Math.round(w);
}

export class SceneBuilder {
  boxes: TextBox[] = [];
  truth: Record<string, Truth> = {};
  icons: Rect[] = [];
  private n = 0;
  constructor(private r: Rng, private prefix: string) {}

  /** 新增一個文字框並回傳它；kind 決定真值。 */
  add(text: string, x: number, y: number, fontPx: number, kind: TruthKind, extra: Partial<Truth> = {}): TextBox {
    const id = `${this.prefix}-b${this.n++}`;
    const box: TextBox = {
      id,
      text,
      rect: { x: Math.round(x), y: Math.round(y), w: textWidth(text, fontPx), h: Math.round(fontPx * 1.2) },
      confidence: Math.round((0.82 + this.r.next() * 0.17) * 1000) / 1000,
      fontPx,
    };
    this.boxes.push(box);
    this.truth[id] = { sensitive: SENSITIVE_KINDS.has(kind), kind, ...extra };
    return box;
  }

  /** 標籤 + 值（值在標籤右邊，或在下方）。 */
  labelValue(label: string, value: string, x: number, y: number, fontPx: number, kind: TruthKind, opts: { below?: boolean; gap?: number; valueFont?: number } = {}): { label: TextBox; value: TextBox } {
    const lb = this.add(label, x, y, fontPx, 'label');
    const vf = opts.valueFont ?? fontPx;
    const vb = opts.below
      ? this.add(value, x, y + fontPx * 1.2 + (opts.gap ?? 6), vf, kind)
      : this.add(value, x + lb.rect.w + (opts.gap ?? 16), y + (fontPx - vf) / 2, vf, kind);
    return { label: lb, value: vb };
  }
}

export const SENSITIVE_KINDS = new Set<TruthKind>([
  'id_number', 'phone', 'email', 'account', 'card', 'password', 'pii_value', 'input_value',
  'balance_labeled', 'balance_unlabeled', 'notification_text',
]);

// ---------- OCR 雜訊 ----------
/**
 * 模擬 OCR 雜訊：全形數字、字母數字混淆（O/0、l/1、S/5、B/8）、多餘空白。
 * 機率低；真值不變（同一方框仍是同一實例）。
 */
export function ocrNoise(r: Rng, boxes: TextBox[], p = 0.08): void {
  for (const b of boxes) {
    if (!r.chance(p)) continue;
    const mode = r.int(0, 2);
    if (mode === 0) {
      b.text = b.text.replace(/[0-9]/g, (d) => (r.chance(0.5) ? String.fromCharCode(d.charCodeAt(0) + 0xfee0) : d));
    } else if (mode === 1) {
      const map: Record<string, string> = { '0': 'O', '1': 'l', '5': 'S', '8': 'B' };
      let done = false;
      b.text = b.text.replace(/[0158]/g, (d) => {
        if (done || !r.chance(0.3)) return d;
        done = true;
        return map[d] as string;
      });
    } else {
      b.text = b.text.replace(/(\d)(\d)/, (_m, a: string, c: string) => (r.chance(0.5) ? `${a} ${c}` : `${a}${c}`));
    }
    b.confidence = Math.max(0.5, b.confidence - 0.15);
  }
}
