/**
 * train-z2 — forms being filled in / edited（表單填寫、編輯中的畫面）。
 *
 * Independent generator: sign-up / KYC / checkout / profile edit / address book / insurance / loan /
 * clinic / school / travel / job / gov e-service / back-office dialogs / editable grids, plus a few
 * non-PII forms (preferences, sign-in, product admin, flight search) as negatives.
 * Truth labels follow datasets/synthetic/ANNOTATION-GUIDE.md v3. All personal data is synthetic.
 * Deterministic: all randomness comes from fake.ts `Rng`.
 */
import type { Rect, Scene, TextBox, Truth, TruthKind } from '../schema.js';
import type { AmountStyle } from '../fake.js';
import {
  Rng, SceneBuilder, fakeAddress, fakeBankAccount, fakeBirthday, fakeCard, fakeEmail, fakeLandline,
  fakeMaskedCard, fakeMobile, fakeName, fakeTwId, fmtAmount, maskMiddle, ocrNoise, textWidth, withCommas,
} from '../fake.js';

type Kind = TruthKind;
type LabelPos = 'top' | 'left' | 'floating' | 'none';
type FState = 'filled' | 'empty' | 'partial' | 'error' | 'disabled' | 'ac';
type Opt = { text: string; kind: Kind };
type Area = { x: number; y: number; w: number };

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const CJK = /[　-鿿＀-￯]/;
const hasCJK = (s: string): boolean => CJK.test(s);
/** Masked card strings like "**** 1234" are pure values; "Visa •••• 1234" / "末四碼 1234" carry label text. */
const inl = (s: string): Partial<Truth> => (/[A-Za-z\u4e00-\u9fff]/.test(s) ? { inline: true } : {});
/** `fragment` applies to parts of values; labels and placeholders are not values. */
const valueKind = (k: Kind): boolean => k !== 'label' && k !== 'placeholder';
const FRAG: Partial<Truth> = { fragment: true };
/** Local-format digits of a phone, e.g. +886-912345678 -> 0912345678. */
const localDigits = (p: string): string => {
  const d = p.replace(/\D/g, '');
  return d.startsWith('886') ? `0${d.slice(3)}` : d.startsWith('1') && d.length === 11 ? d.slice(1) : d;
};

function shuffle<T>(r: Rng, a: readonly T[]): T[] {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = r.int(0, i);
    const t = b[i] as T;
    b[i] = b[j] as T;
    b[j] = t;
  }
  return b;
}
function jitter<T>(r: Rng, a: readonly T[], p = 0.3): T[] {
  const b = a.slice();
  for (let i = 0; i + 1 < b.length; i++) {
    if (!r.chance(p)) continue;
    const t = b[i] as T;
    b[i] = b[i + 1] as T;
    b[i + 1] = t;
  }
  return b;
}
function sample<T>(r: Rng, a: readonly T[], n: number): T[] {
  return shuffle(r, a).slice(0, n);
}
const U = (r: Rng, n: number): string => {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let s = '';
  for (let i = 0; i < n; i++) s += A[r.int(0, A.length - 1)] as string;
  return s;
};

function fitText(t: string, font: number, maxW: number, keepEnd = false): string {
  if (maxW <= 0) return '';
  if (textWidth(t, font) <= maxW) return t;
  const ch = Array.from(t);
  while (ch.length > 0 && textWidth(ch.join(''), font) > maxW) {
    if (keepEnd) ch.shift();
    else ch.pop();
  }
  return ch.join('');
}

function wrap(text: string, f: number, w: number): string[] {
  const out: string[] = [];
  let cur = '';
  const tokens = hasCJK(text) ? Array.from(text) : text.split(/(?<= )/);
  for (const tk of tokens) {
    if (cur && textWidth(cur + tk, f) > w) {
      out.push(cur.trimEnd());
      cur = tk.trimStart();
    } else cur += tk;
  }
  if (cur.trim()) out.push(cur.trimEnd());
  return out;
}

// ---------------------------------------------------------------------------
// Persona (one synthetic person per scene, used consistently across steps)
// ---------------------------------------------------------------------------
const ROM_LAST = ['CHEN', 'LIN', 'HUANG', 'CHANG', 'LI', 'WANG', 'WU', 'LIU', 'TSAI', 'YANG', 'HSU', 'CHENG', 'HSIEH', 'KUO', 'HUNG', 'TSENG'];
const ROM_GIVEN = ['YI', 'JUN', 'HAO', 'TING', 'YU', 'WEI', 'CHIA', 'HSUAN', 'PO', 'AN', 'MING', 'HSIN', 'TZU', 'KAI', 'PEI', 'CHUN'];
const EN_FIRST = ['Olivia', 'Ethan', 'Maya', 'Noah', 'Chloe', 'Lucas', 'Ava', 'Owen', 'Zoe', 'Liam', 'Nora', 'Caleb', 'Iris', 'Felix', 'Hazel', 'Miles', 'Ruby', 'Theo', 'Leah', 'Jonah', 'Clara', 'Adrian', 'Elise', 'Victor', 'Grace', 'Kevin', 'Mei', 'Tony', 'Priya', 'Mateo'];
const EN_LAST = ['Carter', 'Nguyen', 'Patel', 'Brooks', 'Kim', 'Ramirez', 'Foster', 'Hughes', 'Chen', 'Lin', 'Okafor', 'Larsen', 'Novak', 'Duarte', 'Whitfield', 'Sato', 'Moreau', 'Hale', 'Bennett', 'Tsai', 'Huang', 'Reyes', 'Quinn', 'Mercer'];
const US_STREETS = ['Maple', 'Birchwood', 'Larkspur', 'Juniper', 'Willow Creek', 'Harbor View', 'Cobalt', 'Fernhill', 'Pinecrest', 'Ashby', 'Quarry', 'Linden', 'Tamarack', 'Sorrel'];
const US_SUF = ['St', 'Ave', 'Rd', 'Ln', 'Blvd', 'Dr', 'Ct', 'Way'];
const US_CITIES: readonly (readonly [string, string])[] = [['Riverton', 'OR'], ['Lakemont', 'WA'], ['Fairhaven', 'CA'], ['Brookfield', 'IL'], ['Cedar Bluff', 'TX'], ['Ashford', 'NC'], ['Millbrook', 'NY'], ['Glenrock', 'CO'], ['Westvale', 'AZ'], ['Pine Hollow', 'MN']];
const ZH_CITY = ['臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市', '新竹縣', '苗栗縣', '彰化縣', '花蓮縣', '宜蘭縣', '屏東縣'];
const ZH_DIST = ['中正區', '大安區', '信義區', '板橋區', '三重區', '中壢區', '北屯區', '西屯區', '東區', '左營區', '竹北市', '頭份市', '員林市', '羅東鎮'];
const ZH_ROAD = ['仁愛路', '忠孝東路', '長春路', '永和路', '文心路', '青海路', '民族路', '博愛路', '林森北路', '南京西路', '大同路', '育英街', '松竹路', '和平路'];

interface Persona {
  zh: boolean; name: string; family: string; given: string; roman: string; rf: string; rg: string; user: string; email: string;
  phone: string; tel: string; id: string; passport: string; bday: string; addr: string; zip: string;
  city: string; district: string; street: string; plate: string; card: string;
}

function usPhone(r: Rng): string {
  const a = r.int(201, 989);
  const d = `01${r.digits(2)}`;
  return r.pick([`(${a}) 555-${d}`, `${a}-555-${d}`, `+1 ${a} 555 ${d}`, `${a}.555.${d}`, `+1 (${a}) 555-${d}`]);
}
function ssn(r: Rng): string {
  if (r.chance(0.2)) return `9${r.digits(2)}-${r.int(70, 88)}-${r.digits(4)}`; // ITIN-shaped
  return `${String(r.int(101, 665)).padStart(3, '0')}-${String(r.int(1, 99)).padStart(2, '0')}-${String(r.int(1, 9999)).padStart(4, '0')}`;
}
function usDate(r: Rng, y0: number, y1: number): string {
  const y = r.int(y0, y1);
  const m = r.int(1, 12);
  const d = r.int(1, 28);
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return r.pick([
    `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}/${y}`,
    `${MON[m - 1] as string} ${d}, ${y}`,
    `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
  ]);
}
function zhDate(r: Rng, y0: number, y1: number): string {
  const y = r.int(y0, y1);
  const m = String(r.int(1, 12)).padStart(2, '0');
  const d = String(r.int(1, 28)).padStart(2, '0');
  return r.pick([`${y}/${m}/${d}`, `${y}-${m}-${d}`, `${y - 1911}/${m}/${d}`]);
}

function persona(r: Rng, zh: boolean): Persona {
  if (zh) {
    const name = fakeName(r);
    const fam = ROM_LAST[r.int(0, ROM_LAST.length - 1)] as string;
    const g1 = r.pick(ROM_GIVEN);
    const g2 = r.pick(ROM_GIVEN);
    const roman = r.pick([`${fam}, ${g1}-${g2}`, `${g1}-${g2} ${fam}`, `${fam} ${g1} ${g2}`]);
    const user = `${(g1 + g2).toLowerCase()}${r.pick(['', '_', '.'])}${fam.toLowerCase()}${r.digits(r.int(0, 3))}`;
    const city = r.pick(ZH_CITY);
    const district = r.pick(ZH_DIST);
    const street = `${r.pick(ZH_ROAD)}${r.chance(0.4) ? r.pick(['一', '二', '三']) + '段' : ''}${r.chance(0.35) ? r.int(1, 250) + '巷' : ''}${r.int(1, 399)}號${r.chance(0.55) ? r.int(2, 18) + '樓' : ''}`;
    const zip = r.chance(0.6) ? String(r.int(100, 983)) : `${r.int(100, 983)}${r.digits(r.pick([2, 3]))}`;
    const addr = r.chance(0.6) ? `${r.chance(0.3) ? zip : ''}${city}${district}${street}` : fakeAddress(r);
    return {
      zh, name, family: name.slice(0, 1), given: name.slice(1), roman, rf: fam, rg: `${g1}-${g2}`, user,
      email: r.chance(0.6) ? `${user}@${r.pick(['example.com', 'example.org', 'example.net'])}` : fakeEmail(r),
      phone: fakeMobile(r), tel: fakeLandline(r), id: fakeTwId(r), passport: `3${r.digits(8)}`,
      bday: fakeBirthday(r), addr, zip, city, district, street,
      plate: r.pick([`${U(r, 3)}-${r.digits(4)}`, `${r.digits(4)}-${U(r, 2)}`, `${U(r, 2)}-${r.digits(4)}`]),
      card: fakeCard(r),
    };
  }
  const first = r.pick(EN_FIRST);
  const last = r.pick(EN_LAST);
  const user = `${first.toLowerCase()}${r.pick(['', '.', '_'])}${last.toLowerCase().slice(0, r.int(1, last.length))}${r.digits(r.int(0, 3))}`;
  const cs = r.pick(US_CITIES);
  const street = `${r.int(12, 9899)} ${r.pick(US_STREETS)} ${r.pick(US_SUF)}`;
  const zip = String(r.int(10001, 99899));
  const addr = `${street}${r.chance(0.3) ? `, Apt ${r.int(1, 40)}${r.pick(['A', 'B', ''])}` : ''}, ${cs[0]}, ${cs[1]} ${zip}`;
  return {
    zh, name: `${first} ${last}`, family: last, given: first, roman: `${last.toUpperCase()}, ${first.toUpperCase()}`, rf: last.toUpperCase(), rg: first.toUpperCase(), user,
    email: r.chance(0.7) ? `${first.toLowerCase()}${r.pick(['.', '', '_'])}${last.toLowerCase()}${r.digits(r.int(0, 2))}@${r.pick(['example.com', 'example.org', 'example.net'])}` : fakeEmail(r),
    phone: usPhone(r), tel: usPhone(r), id: ssn(r), passport: `${U(r, 1)}${r.digits(8)}`, bday: usDate(r, 1950, 2006),
    addr, zip, city: cs[0], district: cs[1], street, plate: `${r.int(1, 9)}${U(r, 3)}${r.digits(3)}`, card: fakeCard(r),
  };
}

// ---------------------------------------------------------------------------
// Scene context
// ---------------------------------------------------------------------------
type Ov = { rect: Rect; from: number; to: number; ifrom: number; ito: number };

class Ctx {
  r: Rng; W: number; H: number; zh: boolean; mixed: boolean; pii: boolean; p: Persona;
  b: SceneBuilder;
  overlays: Ov[] = [];
  acUsed = false;
  glue = 0;
  noScroll = false;
  fmin: number;
  fmax: number;
  constructor(r: Rng, W: number, H: number, zh: boolean, mixed: boolean, pii: boolean, p: Persona, prefix: string) {
    this.r = r; this.W = W; this.H = H; this.zh = zh; this.mixed = mixed; this.pii = pii; this.p = p;
    this.b = new SceneBuilder(r, prefix);
    const fr: [number, number] = W < 500 ? [13, 19] : W < 1000 ? [12, 22] : W < 1500 ? [11, 20] : W < 2000 ? [12, 24] : [14, 28];
    this.fmin = fr[0];
    this.fmax = fr[1];
  }
  /** UI string: zh / en; mixed scenes sometimes show English labels in a zh UI. */
  t(z: string | readonly string[], e: string | readonly string[]): string {
    const en = !this.zh || (this.mixed && this.r.chance(0.35));
    const a = en ? e : z;
    return typeof a === 'string' ? a : this.r.pick(a);
  }
  /** Locale-bound pick (no mixing) — used for values/options. */
  L<T>(z: readonly T[], e: readonly T[]): T {
    return this.r.pick(this.zh ? z : e);
  }
  font(d = 0): number {
    return clamp(this.r.int(this.fmin, this.fmax) + d, 11, 28);
  }
  add(text: string, x: number, y: number, font: number, kind: Kind, extra: Partial<Truth> = {}): TextBox | undefined {
    const f = clamp(Math.round(font), 11, 28);
    const xx = Math.max(0, Math.round(x));
    const t = fitText(text, f, this.W - xx - 1);
    if (!t.trim()) return undefined;
    return this.b.add(t, xx, y, f, kind, t !== text && valueKind(kind) ? { ...extra, ...FRAG } : extra);
  }
  /** Add text truncated to maxW (input / cell / panel width); a truncated value is marked fragment. */
  addFit(text: string, maxW: number, x: number, y: number, font: number, kind: Kind, extra: Partial<Truth> = {}, keepEnd = false): TextBox | undefined {
    const f = clamp(Math.round(font), 11, 28);
    const t = fitText(text, f, maxW, keepEnd);
    return this.add(t, x, y, f, kind, t !== text && valueKind(kind) ? { ...extra, ...FRAG } : extra);
  }
  /** Add several boxes that together form one value (wrapped lines / split boxes): all parts are fragments. */
  markFrag(boxes: readonly (TextBox | undefined)[]): void {
    if (boxes.length < 2) return;
    for (const b of boxes) {
      if (!b) continue;
      const t = this.b.truth[b.id];
      if (t && valueKind(t.kind)) t.fragment = true;
    }
  }
  addR(text: string, rx: number, y: number, font: number, kind: Kind, extra: Partial<Truth> = {}): TextBox | undefined {
    const f = clamp(Math.round(font), 11, 28);
    return this.add(text, rx - textWidth(text, f), y, f, kind, extra);
  }
  icon(x: number, y: number, w: number, h = w): void {
    if (x >= 0 && x + w <= this.W) this.b.icons.push({ x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
  }
  money(n: number, dec?: number): string {
    if (this.zh) return fmtAmount(this.r, n, this.r.pick<AmountStyle>(['ntd_prefix', 'ntd_suffix', 'dollar', 'twd']), dec ?? 0);
    return this.r.chance(0.85) ? `$${withCommas(n, dec ?? 2)}` : `USD ${withCommas(n, 2)}`;
  }
  mark(): [number, number] {
    return [this.b.boxes.length, this.b.icons.length];
  }
  ov(m: [number, number], rect: Rect): void {
    this.overlays.push({ rect, from: m[0], to: this.b.boxes.length, ifrom: m[1], ito: this.b.icons.length });
  }
}

// ---------------------------------------------------------------------------
// Field library
// ---------------------------------------------------------------------------
interface FieldInst {
  key: string; label: string; value: string; kind: Kind; ph: string;
  sec?: boolean; ml?: boolean; chips?: string[]; opts?: string[]; sug?: Opt[];
  echo?: string; mal?: string; wide?: boolean; pre?: boolean;
}
interface Def {
  zl: string[]; el: string[]; k: Kind;
  v?: (c: Ctx) => string;
  o?: [string[], string[]];
  zp?: string[]; ep?: string[];
  sec?: boolean; ml?: boolean;
  chips?: (c: Ctx) => string[];
  sug?: (c: Ctx, v: string) => Opt[];
  echo?: [(v: string) => string, (v: string) => string];
}

const MASK_PH = /^[\dYMDxX#_\-/ ().:+年月日]{4,}$/;

function amountInput(c: Ctx, lo: number, hi: number, step: number): string {
  const n = Math.round(c.r.int(lo, hi) / step) * step;
  const r = c.r;
  if (c.zh) return r.pick([withCommas(n), String(n), `${withCommas(n)} 元`, `NT$ ${withCommas(n)}`]);
  return r.pick([withCommas(n), `$${withCommas(n)}`, String(n)]);
}

function addrSugg(c: Ctx): Opt[] {
  const r = c.r;
  const out: Opt[] = [];
  const n = r.int(2, 5);
  for (let i = 0; i < n; i++) {
    const q = i === 0 ? c.p : persona(r, c.p.zh);
    out.push({ text: i === 0 ? c.p.addr : q.addr, kind: 'pii_value' });
  }
  if (r.chance(0.4)) out.push({ text: c.t(['使用目前位置', '手動輸入地址'], ['Use current location', 'Enter address manually']), kind: 'text' });
  return out;
}

const DEFS: Record<string, Def> = {
  fullName: { zl: ['姓名', '真實姓名', '申請人姓名', '中文姓名', '聯絡人姓名'], el: ['Full name', 'Name', 'Legal name', 'Your name', 'Applicant name'], k: 'pii_value', v: (c) => c.p.name, zp: ['請輸入姓名', '例：王小明', '與證件相同'], ep: ['Enter your full name', 'e.g. Jane Doe', 'As shown on your ID'], sug: (c) => [{ text: c.p.name, kind: 'pii_value' }, ...(c.r.chance(0.5) ? [{ text: persona(c.r, c.p.zh).name, kind: 'pii_value' as Kind }] : [])] },
  family: { zl: ['姓', '姓氏', '姓 Surname'], el: ['Last name', 'Surname', 'Family name'], k: 'pii_value', v: (c) => c.p.family, zp: ['姓', '例：陳'], ep: ['Last name', 'e.g. Smith'] },
  given: { zl: ['名', '名字', '名 Given name'], el: ['First name', 'Given name', 'First'], k: 'pii_value', v: (c) => c.p.given, zp: ['名字', '例：小明'], ep: ['First name', 'e.g. Jane'] },
  roman: { zl: ['英文姓名', '護照英文姓名', '英文名（同護照）'], el: ['Name (as in passport)', 'Passport name', 'Name in English'], k: 'pii_value', v: (c) => c.p.roman, zp: ['例：CHEN, YI-TING', '請與護照相同'], ep: ['SURNAME, GIVEN NAMES', 'As printed in passport'] },
  displayName: { zl: ['顯示名稱', '暱稱', '公開名稱'], el: ['Display name', 'Nickname', 'Public name'], k: 'pii_value', v: (c) => c.r.pick([c.p.given, `${c.p.given}${c.r.pick(['醬', '_', ' C.', '.'])}`, c.p.name]), zp: ['其他人看到的名稱'], ep: ['How others see you'] },
  email: {
    zl: ['電子郵件', 'Email', '電子信箱', 'E-mail 信箱', '聯絡信箱'], el: ['Email', 'Email address', 'Work email', 'Contact email'], k: 'email', v: (c) => c.p.email,
    zp: ['name@example.com', '請輸入 Email', '例：amy@example.com'], ep: ['you@example.com', 'Enter your email', 'name@example.com'],
    sug: (c) => {
      const u = c.p.email.split('@')[0] as string;
      return shuffle(c.r, ['example.com', 'example.org', 'example.net', 'mail.example.com']).slice(0, c.r.int(2, 4)).map((d) => ({ text: `${u}@${d}`, kind: 'email' as Kind }));
    },
    echo: [(v) => `「${v}」不是有效的電子郵件地址`, (v) => `"${v}" is not a valid email address`],
  },
  mobile: {
    zl: ['手機號碼', '行動電話', '手機', '聯絡電話'], el: ['Mobile number', 'Phone', 'Mobile', 'Phone number', 'Cell phone'], k: 'phone', v: (c) => c.p.phone,
    zp: ['09xx-xxx-xxx', '例：0912345678', '請輸入手機號碼'], ep: ['(555) 000-0000', 'Enter phone number', '+1 (___) ___-____'],
    sug: (c) => [{ text: c.p.phone, kind: 'phone' }, { text: c.p.tel, kind: 'phone' }],
    echo: [(v) => `手機號碼 ${v} 格式不符`, (v) => `${v} is not a valid phone number`],
  },
  tel: { zl: ['市話', '住家電話', '公司電話', '聯絡電話（日）'], el: ['Home phone', 'Work phone', 'Landline', 'Alternate phone'], k: 'phone', v: (c) => c.p.tel, zp: ['(02)xxxx-xxxx', '區碼-電話', '選填'], ep: ['Optional', '(555) 000-0000'] },
  idNo: {
    zl: ['身分證字號', '身分證統一編號', '國民身分證號碼', '身分證／居留證號'], el: ['SSN', 'Social Security number', 'National ID', 'Taxpayer ID (SSN/ITIN)'], k: 'id_number', v: (c) => c.p.id,
    zp: ['例：A123456789', '請輸入身分證字號', '英文字母請大寫'], ep: ['XXX-XX-XXXX', '###-##-####', '9 digits'],
    echo: [(v) => `身分證字號 ${v} 檢查碼錯誤`, (v) => `${v} is not a valid SSN`],
  },
  passport: { zl: ['護照號碼', '護照號', 'Passport No.'], el: ['Passport number', 'Passport no.', 'Travel document number'], k: 'id_number', v: (c) => c.p.passport, zp: ['9 碼數字', '請輸入護照號碼'], ep: ['Passport number', '9 characters'], echo: [(v) => `護照號碼 ${v} 效期不足六個月`, (v) => `Passport ${v} expires within 6 months`] },
  bday: { zl: ['出生日期', '生日', '出生年月日', '出生日期（西元）'], el: ['Date of birth', 'Birthday', 'DOB', 'Birth date'], k: 'pii_value', v: (c) => c.p.bday, zp: ['YYYY/MM/DD', '請選擇日期', '年/月/日'], ep: ['MM/DD/YYYY', 'mm/dd/yyyy', 'Select date'] },
  gender: { zl: ['性別', '生理性別', '稱謂'], el: ['Gender', 'Sex', 'Title'], k: 'input_value', o: [['男', '女', '不透露', '先生', '小姐'], ['Male', 'Female', 'Prefer not to say', 'Mr.', 'Ms.', 'Non-binary']] },
  nationality: { zl: ['國籍', '國別', '國籍／地區'], el: ['Nationality', 'Citizenship', 'Country of citizenship'], k: 'input_value', o: [['中華民國（臺灣）', '臺灣', '日本', '馬來西亞', '美國'], ['United States', 'Taiwan', 'Canada', 'Japan', 'Philippines']] },
  address: {
    zl: ['地址', '通訊地址', '戶籍地址', '收件地址', '居住地址'], el: ['Address', 'Street address', 'Mailing address', 'Home address', 'Shipping address'], k: 'pii_value', v: (c) => c.p.addr,
    zp: ['請輸入完整地址', '例：臺北市信義區…', '路／街、巷、弄、號、樓'], ep: ['Start typing your address', 'Street and number', 'e.g. 123 Main St'], sug: (c) => addrSugg(c),
  },
  street: { zl: ['街道門牌', '詳細地址', '路名門牌'], el: ['Address line 1', 'Street address', 'Street'], k: 'pii_value', v: (c) => c.p.street, zp: ['路／街、巷、號、樓', '詳細地址'], ep: ['Street address, P.O. box', 'House number and street'], sug: (c) => addrSugg(c) },
  line2: { zl: ['樓層／室', '大樓名稱（選填）', '其他地址資訊'], el: ['Address line 2', 'Apt, suite, unit', 'Apartment (optional)'], k: 'pii_value', v: (c) => (c.p.zh ? c.r.pick([`${c.r.int(2, 18)}樓之${c.r.int(1, 6)}`, `${c.r.pick(['松濤', '翠峰', '晴園'])}大樓 ${c.r.int(2, 18)}F`]) : `Apt ${c.r.int(1, 40)}${c.r.pick(['A', 'B', 'C'])}`), zp: ['選填'], ep: ['Optional'] },
  zip: { zl: ['郵遞區號', '郵遞區號（3+3）', '郵遞區號 Zip'], el: ['ZIP code', 'Postal code', 'ZIP'], k: 'pii_value', v: (c) => c.p.zip, zp: ['3 或 6 碼', '例：106'], ep: ['5-digit ZIP', '00000'], echo: [(v) => `郵遞區號 ${v} 與地址不符`, (v) => `ZIP ${v} doesn't match the city`] },
  city: { zl: ['縣市', '城市', '縣／市'], el: ['City', 'Town / City', 'City or town'], k: 'pii_value', v: (c) => c.p.city, o: [ZH_CITY, US_CITIES.map((x) => x[0])], zp: ['請選擇縣市'], ep: ['City'] },
  district: { zl: ['鄉鎮市區', '行政區', '區域'], el: ['State', 'State / Province', 'Region'], k: 'pii_value', v: (c) => c.p.district, o: [ZH_DIST, ['OR', 'WA', 'CA', 'IL', 'TX', 'NY']], zp: ['請選擇區域'], ep: ['Select state'] },
  country: { zl: ['國家', '國家／地區', '寄送國家'], el: ['Country', 'Country/Region', 'Country of residence'], k: 'input_value', o: [['臺灣', '日本', '香港', '新加坡', '美國'], ['United States', 'Canada', 'Taiwan', 'United Kingdom', 'Australia']] },
  occupation: { zl: ['職業', '職業類別', '目前職業'], el: ['Occupation', 'Profession', 'Job category'], k: 'input_value', o: [['軟體工程師', '護理師', '教師', '自由業', '業務專員', '會計', '學生', '退休', '餐飲服務'], ['Software engineer', 'Nurse', 'Teacher', 'Self-employed', 'Accountant', 'Student', 'Retired', 'Sales associate']] },
  employer: { zl: ['任職公司', '公司名稱', '服務單位'], el: ['Employer', 'Company', 'Company name'], k: 'input_value', v: (c) => c.L(['禾豐科技股份有限公司', '晨曦物流有限公司', '青嵐設計工作室', '鼎岳精密工業', '若水文創'], ['Brightfold Labs', 'Kestrel & Finch LLC', 'Norvale Logistics', 'Tessaro Systems', 'Amberline Foods']), zp: ['請輸入公司全名'], ep: ['Company name'] },
  jobTitle: { zl: ['職稱', '職位', '目前職稱'], el: ['Job title', 'Position', 'Role'], k: 'input_value', v: (c) => c.L(['資深工程師', '店長', '行政專員', '專案經理', '研究助理'], ['Senior engineer', 'Store manager', 'Office administrator', 'Project manager', 'Research assistant']), zp: ['例：專案經理'], ep: ['e.g. Product manager'] },
  income: { zl: ['年收入', '個人年收入', '平均月收入', '月收入'], el: ['Annual income', 'Yearly income', 'Monthly income', 'Gross annual income'], k: 'input_value', v: (c) => (c.r.chance(0.3) ? c.L(['50 萬以下', '50～100 萬', '100～200 萬', '200 萬以上'], ['Under $50,000', '$50,000 – $100,000', '$100,000+']) : amountInput(c, 300000, 2400000, 1000)), zp: ['請輸入金額', '單位：新臺幣'], ep: ['Enter amount', 'USD'] },
  loanAmount: { zl: ['申請金額', '貸款金額', '借款金額'], el: ['Loan amount', 'Amount requested', 'How much do you need?'], k: 'input_value', v: (c) => amountInput(c, 100000, 3000000, 10000), zp: ['最低 10 萬元', '請輸入金額'], ep: ['Min $1,000', 'Enter amount'] },
  term: { zl: ['貸款期間', '還款期數', '申請期數'], el: ['Loan term', 'Repayment term', 'Term'], k: 'input_value', o: [['24 期', '36 期', '60 期', '7 年', '84 個月'], ['24 months', '36 months', '60 months', '5 years']] },
  purpose: { zl: ['資金用途', '申請目的', '借款用途', '用途'], el: ['Purpose', 'Loan purpose', 'Reason for request'], k: 'input_value', o: [['購屋', '房屋修繕', '教育', '週轉', '購車', '個人理財'], ['Home renovation', 'Debt consolidation', 'Education', 'Car purchase', 'Personal']] },
  username: {
    zl: ['使用者名稱', '帳號', '會員帳號', '登入帳號'], el: ['Username', 'User ID', 'Login name', 'Handle'], k: 'account', v: (c) => c.p.user,
    zp: ['4–20 個英數字', '請設定帳號', '英文字母開頭'], ep: ['Choose a username', '4–20 characters', 'Letters and numbers'],
    sug: (c, v) => [1, 2, 3].map(() => ({ text: `${v}${c.r.digits(c.r.int(2, 4))}`, kind: 'account' as Kind })),
    echo: [(v) => `「${v}」已被使用，請換一個`, (v) => `${v} is already taken`],
  },
  password: { zl: ['密碼', '設定密碼', '登入密碼', '新密碼'], el: ['Password', 'Create password', 'New password', 'Current password'], k: 'password', sec: true, v: (c) => c.r.pick(['Sunny#2027', 'blue-Kite88', 'Mx7!rq2Lp', 'tea4Two&me']), zp: ['8–20 字元，含英數', '請輸入密碼', '至少 8 碼'], ep: ['At least 8 characters', 'Enter password', 'Min. 8 characters'] },
  password2: { zl: ['確認密碼', '再次輸入密碼', '密碼確認'], el: ['Confirm password', 'Re-enter password', 'Repeat password'], k: 'password', sec: true, v: (c) => c.r.pick(['Sunny#2027', 'blue-Kite88', 'Mx7!rq2Lp']), zp: ['請再輸入一次'], ep: ['Type it again'] },
  memberNo: { zl: ['會員編號', '會員卡號', '會員號碼'], el: ['Member ID', 'Membership number', 'Loyalty number'], k: 'account', v: (c) => c.r.pick([`M${c.r.digits(9)}`, c.r.digits(10), `${U(c.r, 2)}${c.r.digits(8)}`]), zp: ['選填，可累積點數'], ep: ['Optional — earn points'] },
  studentNo: { zl: ['學號', '學生證號', '學籍編號'], el: ['Student ID', 'Student number', 'Enrollment ID'], k: 'account', v: (c) => c.r.pick([`${c.r.int(110, 115)}${c.r.digits(5)}`, `S${c.r.digits(7)}`, `B${c.r.int(10, 13)}${c.r.digits(6)}`]), zp: ['系統自動產生'], ep: ['Assigned automatically'] },
  chartNo: { zl: ['病歷號碼', '病歷號', '就診卡號'], el: ['Medical record no.', 'MRN', 'Patient ID'], k: 'account', v: (c) => c.r.pick([c.r.digits(8), `MR-${c.r.digits(7)}`, `${c.r.digits(4)}-${c.r.digits(5)}`]), zp: ['初診免填'], ep: ['Leave blank for first visit'] },
  nhi: { zl: ['健保卡號', '健保卡卡號', 'IC 卡號'], el: ['Insurance member ID', 'Health plan ID', 'Policy holder ID'], k: 'account', v: (c) => c.r.pick([`0000 ${c.r.digits(4)} ${c.r.digits(4)}`, c.r.digits(12), `${U(c.r, 3)}${c.r.digits(9)}`]), zp: ['卡片正面 12 碼'], ep: ['On the front of your card'] },
  ff: { zl: ['常客會員號碼', '飛行常客號碼', '哩程會員卡號'], el: ['Frequent flyer number', 'Loyalty program no.', 'Miles member ID'], k: 'account', v: (c) => c.r.pick([`ZQ${c.r.digits(9)}`, c.r.digits(10), `${U(c.r, 2)} ${c.r.digits(4)} ${c.r.digits(4)}`]), zp: ['選填'], ep: ['Optional'] },
  household: { zl: ['戶號', '戶籍戶號', '戶口名簿戶號'], el: ['Household number', 'Household registration no.', 'Household ID'], k: 'account', v: (c) => `${U(c.r, 1)}${c.r.digits(7)}`, zp: ['戶口名簿上的戶號'], ep: ['As on the registration book'] },
  employeeNo: { zl: ['員工編號', '工號', '員工代號'], el: ['Employee ID', 'Staff number', 'Badge no.'], k: 'account', v: (c) => c.r.pick([`E${c.r.digits(6)}`, c.r.digits(7), `HR-${c.r.digits(5)}`]), zp: ['例：E000123'], ep: ['e.g. E000123'] },
  bankCode: { zl: ['銀行代碼', '金融機構代號', '收款銀行'], el: ['Routing number', 'Bank', 'Bank name'], k: 'input_value', v: (c) => (c.zh ? c.r.pick(['812 築光銀行', '045', '700 郵局', '103 晴川商銀']) : c.r.pick(['Corvanta Bank', 'Harlow Credit Union', `0${c.r.digits(8)}`])), zp: ['請選擇銀行'], ep: ['Select bank'] },
  bankAccount: { zl: ['撥款帳號', '銀行帳號', '收款帳號', '存款帳號'], el: ['Account number', 'Bank account', 'Deposit account no.'], k: 'account', v: (c) => fakeBankAccount(c.r), zp: ['請輸入本人帳戶'], ep: ['Must be in your name'], echo: [(v) => `帳號 ${v} 與戶名不符`, (v) => `Account ${v} could not be verified`] },
  card: { zl: ['卡號', '信用卡卡號', '信用卡號碼'], el: ['Card number', 'Credit card number', 'Debit card number'], k: 'card', v: (c) => c.p.card, zp: ['0000 0000 0000 0000', '請輸入卡號', 'XXXX XXXX XXXX XXXX'], ep: ['1234 1234 1234 1234', 'Card number', '0000 0000 0000 0000'] },
  expiry: { zl: ['有效期限', '到期日', '有效月年'], el: ['Expiry', 'Expiration date', 'MM / YY'], k: 'input_value', v: (c) => `${String(c.r.int(1, 12)).padStart(2, '0')}${c.r.pick(['/', ' / '])}${c.r.int(27, 33)}`, zp: ['MM/YY'], ep: ['MM / YY', 'MM/YY'] },
  cvv: { zl: ['安全碼', '背面末三碼', 'CVV/CVC'], el: ['CVC', 'Security code', 'CVV'], k: 'password', v: (c) => c.r.digits(3), zp: ['3 碼'], ep: ['123', 'CVC'] },
  cardholder: { zl: ['持卡人姓名', '持卡人', '卡片上姓名'], el: ['Name on card', 'Cardholder name', 'Card holder'], k: 'pii_value', v: (c) => (c.r.chance(0.6) ? c.p.roman.replace(',', '') : c.p.name), zp: ['同卡片上英文姓名'], ep: ['Full name on card'] },
  plate: { zl: ['車牌號碼', '車號', '車輛牌照號碼'], el: ['License plate', 'Plate number', 'Vehicle plate'], k: 'pii_value', v: (c) => c.p.plate, zp: ['例：ABC-1234', '請輸入車牌'], ep: ['e.g. 7ABC123', 'Plate'], echo: [(v) => `車牌 ${v} 已登記於其他住戶`, (v) => `Plate ${v} is already registered`] },
  vehicleModel: { zl: ['車型', '廠牌車型', '車輛型號'], el: ['Make & model', 'Vehicle model', 'Vehicle type'], k: 'input_value', o: [['五門掀背 1.5L', '休旅車 2.0L', '轎車 1.8L', '電動機車', '小貨車'], ['Hatchback 1.5L', 'SUV 2.0L', 'Sedan 1.8L', 'Electric scooter', 'Pickup']] },
  color: { zl: ['車色', '車身顏色', '顏色'], el: ['Color', 'Vehicle color', 'Body color'], k: 'input_value', o: [['白', '黑', '銀灰', '深藍'], ['White', 'Black', 'Silver', 'Navy']] },
  symptoms: { zl: ['主要症狀', '症狀描述', '就診原因', '不適症狀'], el: ['Symptoms', 'Reason for visit', 'Describe your symptoms'], k: 'pii_value', ml: true, o: [['喉嚨痛、發燒兩天，夜間咳嗽加劇', '腰痛三週，久坐後加劇', '反覆頭痛伴隨噁心', '右膝扭傷腫脹，無法彎曲', '皮膚紅疹發癢一週'], ['Sore throat and fever for 2 days', 'Lower back pain for 3 weeks, worse when sitting', 'Recurring headaches with nausea', 'Twisted right ankle, swelling', 'Itchy rash on both arms for a week']], zp: ['請簡述症狀與發生時間'], ep: ['Briefly describe what is wrong'] },
  allergy: { zl: ['藥物過敏', '過敏史', '過敏藥物／食物'], el: ['Allergies', 'Drug allergies', 'Known allergies'], k: 'pii_value', o: [['盤尼西林', '花生、蝦蟹', '無', '阿斯匹靈', '磺胺類'], ['Penicillin', 'Peanuts', 'None known', 'Aspirin', 'Latex']], zp: ['無則填「無」'], ep: ['Write "none" if none'] },
  history: { zl: ['過去病史', '慢性病史', '病史'], el: ['Medical history', 'Chronic conditions', 'Past diagnoses'], k: 'pii_value', o: [['高血壓', '第二型糖尿病', '氣喘', '甲狀腺機能低下', '無'], ['Hypertension', 'Type 2 diabetes', 'Asthma', 'Migraine', 'None']], zp: ['可複選'], ep: ['Select all that apply'] },
  dept: { zl: ['掛號科別', '科別', '看診科別'], el: ['Department', 'Clinic', 'Specialty'], k: 'input_value', o: [['家醫科', '耳鼻喉科', '骨科', '皮膚科', '內科', '小兒科'], ['Family medicine', 'ENT', 'Orthopedics', 'Dermatology', 'Internal medicine', 'Pediatrics']] },
  emName: { zl: ['緊急聯絡人', '緊急聯絡人姓名', '聯絡人'], el: ['Emergency contact', 'Emergency contact name', 'Contact person'], k: 'pii_value', v: (c) => persona(c.r, c.p.zh).name, zp: ['姓名'], ep: ['Full name'] },
  emPhone: { zl: ['緊急聯絡人電話', '聯絡人手機', '緊急聯絡電話'], el: ['Emergency phone', 'Contact phone', 'Emergency contact number'], k: 'phone', v: (c) => (c.p.zh ? fakeMobile(c.r) : usPhone(c.r)), zp: ['09xx-xxx-xxx'], ep: ['(555) 000-0000'] },
  relation: { zl: ['關係', '與申請人關係', '與被保險人關係'], el: ['Relationship', 'Relation to applicant', 'Relationship to insured'], k: 'input_value', o: [['父母', '配偶', '子女', '兄弟姊妹', '本人', '朋友'], ['Parent', 'Spouse', 'Child', 'Sibling', 'Self', 'Friend']] },
  school: { zl: ['原就讀學校', '畢業學校', '前一學校'], el: ['Previous school', 'Last school attended', 'High school'], k: 'input_value', v: (c) => c.L(['青溪國小', '明湖國中', '松濤實驗中學', '北辰高中'], ['Larchmere Middle School', 'Oakvale High', 'Silverpine Academy', 'Westbrook Prep']), zp: ['學校全名'], ep: ['School name'] },
  grade: { zl: ['就讀年級', '年級', '申請年級'], el: ['Grade', 'Grade level', 'Entering grade'], k: 'input_value', o: [['一年級', '三年級', '七年級', '高一', '幼兒園大班'], ['Grade 3', 'Grade 7', '9th grade', 'Kindergarten', '11th grade']] },
  lineId: { zl: ['LINE ID', '通訊軟體 ID', 'LINE 帳號'], el: ['Messenger handle', 'Chat ID', 'Telegram handle'], k: 'account', v: (c) => `${c.r.chance(0.4) ? '@' : ''}${c.p.user}`, zp: ['選填'], ep: ['Optional'] },
  profileUrl: { zl: ['個人網站', '作品集連結', '個人頁面'], el: ['Portfolio URL', 'Personal website', 'Profile link'], k: 'account', v: (c) => `${c.r.pick(['https://', ''])}${c.r.pick(['portfolio.example.net', 'www.example.org/u', 'example.com/@'])}/${c.p.user}`.replace('@/', '@'), zp: ['https://'], ep: ['https://'] },
  salaryExpect: { zl: ['期望薪資', '希望待遇', '期望月薪'], el: ['Expected salary', 'Desired pay', 'Salary expectation'], k: 'input_value', v: (c) => (c.r.chance(0.3) ? c.L(['依公司規定', '面議'], ['Negotiable', 'Open']) : amountInput(c, 35000, 150000, 1000)), zp: ['例：45,000'], ep: ['e.g. 85,000'] },
  startDate: { zl: ['可到職日', '最快到職日', '預計到職日'], el: ['Available from', 'Start date', 'Earliest start date'], k: 'input_value', v: (c) => (c.zh ? zhDate(c.r, 2027, 2027) : usDate(c.r, 2027, 2027)), zp: ['YYYY/MM/DD'], ep: ['MM/DD/YYYY'] },
  coverLetter: { zl: ['自我介紹', '自傳', '補充說明'], el: ['Cover letter', 'About you', 'Additional information'], k: 'input_value', ml: true, o: [['具五年前端開發經驗，熟悉元件化設計與無障礙規範，希望加入貴公司的產品團隊。', '曾負責門市營運與排班，擅長顧客溝通，期待新的挑戰。', '目前在職中，可於一個月內到職。'], ['I have five years of frontend experience and care deeply about accessible design.', 'Currently managing a small team; looking for a role with more ownership.', 'Available to start within four weeks of an offer.']], zp: ['最多 500 字'], ep: ['Up to 500 words'] },
  skills: { zl: ['專長', '技能', '擅長領域'], el: ['Skills', 'Tags', 'Areas of expertise'], k: 'input_value', chips: (c) => sample(c.r, c.zh ? ['TypeScript', '專案管理', 'Figma', '資料分析', 'SQL', '客戶服務', '日語 N2', '影像剪輯'] : ['TypeScript', 'Project management', 'Figma', 'Data analysis', 'SQL', 'Customer service', 'Spanish', 'Copywriting'], c.r.int(2, 5)), v: () => '', zp: ['輸入後按 Enter 新增'], ep: ['Type and press Enter'] },
  plan: { zl: ['投保方案', '方案', '保險方案'], el: ['Plan', 'Coverage plan', 'Policy type'], k: 'input_value', o: [['安心守護 A 方案', '旅平險 尊享型', '意外險 基本型', '住院醫療 B 方案'], ['Basic Shield', 'Plus 200', 'Travel Premier', 'Accident Essentials']] },
  coverage: { zl: ['保額', '投保金額', '保險金額'], el: ['Coverage amount', 'Sum insured', 'Benefit amount'], k: 'input_value', v: (c) => (c.zh ? c.r.pick([`${c.r.pick([100, 200, 300, 500])} 萬`, amountInput(c, 1000000, 5000000, 100000)]) : amountInput(c, 50000, 500000, 10000)), zp: ['請選擇保額'], ep: ['Select amount'] },
  beneficiary: { zl: ['受益人', '身故受益人', '受益人姓名'], el: ['Beneficiary', 'Primary beneficiary', 'Beneficiary name'], k: 'pii_value', v: (c) => (c.r.chance(0.2) ? c.L(['法定繼承人'], ['Estate']) : persona(c.r, c.p.zh).name), zp: ['姓名'], ep: ['Full name'] },
  taxId: { zl: ['統一編號', '公司統編', '發票統編'], el: ['Company tax ID', 'VAT number', 'Business tax ID'], k: 'input_value', v: (c) => c.r.digits(8), zp: ['8 碼，選填'], ep: ['Optional'] },
  carrier: { zl: ['手機條碼', '載具號碼', '電子發票載具'], el: ['E-invoice carrier', 'Mobile barcode', 'Invoice carrier ID'], k: 'account', v: (c) => `/${U(c.r, 2)}${c.r.digits(2)}${c.r.pick(['+', '.', '-'])}${U(c.r, 1)}${c.r.digits(1)}`, zp: ['/ 開頭共 8 碼'], ep: ['Starts with /'] },
  promo: { zl: ['優惠碼', '折扣碼', '活動代碼'], el: ['Promo code', 'Discount code', 'Gift code'], k: 'input_value', v: (c) => `${c.r.pick(['SPRING', 'WELCOME', 'NEW', 'VIP', 'SALE'])}${c.r.int(5, 30)}`, zp: ['選填'], ep: ['Optional'] },
  note: { zl: ['備註', '訂單備註', '給店家的話', '特殊需求'], el: ['Notes', 'Order notes', 'Special requests', 'Delivery instructions'], k: 'input_value', o: [['請放管理室', '下午到貨即可', '需要嬰兒床', '高樓層無菸房', '收件前請先來電'], ['Leave at the front desk', 'Ring the bell twice', 'Late check-in around 11pm', 'Non-smoking room please', 'Call before delivery']], zp: ['選填，最多 100 字'], ep: ['Optional'] },
  arrival: { zl: ['預計抵達時間', '入住時間', '抵達時段'], el: ['Estimated arrival', 'Arrival time', 'Check-in time'], k: 'input_value', o: [['15:00–16:00', '18:00 以後', '晚上 10 點後', '不確定'], ['3:00 PM', '6:00 PM – 7:00 PM', 'After 9 PM', "I don't know yet"]] },
  seat: { zl: ['座位偏好', '座位喜好', '選位偏好'], el: ['Seat preference', 'Seat', 'Preferred seat'], k: 'input_value', o: [['靠窗', '靠走道', '無偏好'], ['Window', 'Aisle', 'No preference']] },
  meal: { zl: ['特殊餐點', '餐食需求', '機上餐點'], el: ['Meal preference', 'Special meal', 'Dietary needs'], k: 'input_value', o: [['素食', '兒童餐', '無', '無麩質'], ['Vegetarian', 'Gluten-free', 'Standard', 'Child meal']] },
  shirt: { zl: ['衣服尺寸', 'T 恤尺寸', '紀念衫尺寸'], el: ['T-shirt size', 'Shirt size', 'Jersey size'], k: 'input_value', o: [['XS', 'S', 'M', 'L', 'XL', '2XL'], ['XS', 'S', 'M', 'L', 'XL', 'XXL']] },
  blood: { zl: ['血型', 'ABO 血型', '血型（選填）'], el: ['Blood type', 'Blood group', 'Blood type (optional)'], k: 'input_value', o: [['A', 'B', 'O', 'AB', 'A 型', 'O 型'], ['A+', 'B+', 'O-', 'AB+', 'O+']] },
  idIssueDate: { zl: ['發證日期', '換補發日期', '身分證發證日期'], el: ['Issue date', 'Date of issue', 'ID issue date'], k: 'input_value', v: (c) => (c.zh ? zhDate(c.r, 2008, 2024) : usDate(c.r, 2016, 2025)), zp: ['YYY/MM/DD（民國）', '年/月/日'], ep: ['MM/DD/YYYY'] },
  idIssuePlace: { zl: ['發證地點', '換補發地點', '發證機關'], el: ['Issuing authority', 'Place of issue', 'Issued by'], k: 'input_value', o: [['北市', '新北市', '中市', '高市', '桃市'], ['State of Oregon', 'Riverton DMV', 'Passport Agency', 'Dept. of State']] },
  idType: { zl: ['換補發類別', '證件類別', '證件種類'], el: ['ID type', 'Document type', 'Identity document'], k: 'input_value', o: [['初發', '補發', '換發'], ['Passport', "Driver's license", 'State ID']] },
  sourceFunds: { zl: ['資金來源', '主要收入來源', '財力來源'], el: ['Source of funds', 'Primary income source', 'Source of wealth'], k: 'input_value', o: [['薪資', '投資收益', '營業收入', '退休金', '家人贈與'], ['Salary', 'Investments', 'Business income', 'Pension', 'Inheritance']] },
  experience: { zl: ['投資經驗', '投資年資', '交易經驗'], el: ['Investment experience', 'Trading experience', 'Years investing'], k: 'input_value', o: [['無', '1 年以下', '1–3 年', '5 年以上'], ['None', 'Less than 1 year', '1–3 years', '5+ years']] },
  products: { zl: ['曾投資商品', '熟悉商品', '投資商品'], el: ['Products traded', 'Familiar products', 'Instruments'], k: 'input_value', chips: (c) => sample(c.r, c.zh ? ['股票', '基金', 'ETF', '債券', '期貨', '外幣'] : ['Stocks', 'Funds', 'ETFs', 'Bonds', 'Options', 'FX'], c.r.int(1, 4)), v: () => '', zp: ['可複選'], ep: ['Select all that apply'] },
  marital: { zl: ['婚姻狀況', '婚姻', '婚姻狀態'], el: ['Marital status', 'Relationship status', 'Marital'], k: 'input_value', o: [['未婚', '已婚', '離婚', '喪偶'], ['Single', 'Married', 'Divorced', 'Widowed']] },
  education: { zl: ['最高學歷', '教育程度', '學歷'], el: ['Education', 'Highest education', 'Degree'], k: 'input_value', o: [['大學', '碩士', '高中職', '專科', '博士'], ["Bachelor's", "Master's", 'High school', 'Associate', 'PhD']] },
  bio: { zl: ['自我介紹', '個人簡介', '關於我'], el: ['Bio', 'About me', 'Short bio'], k: 'input_value', ml: true, o: [['喜歡爬山和手沖咖啡，週末常在河濱騎車。', '貓奴一枚，正在學做麵包。', '熱愛攝影與旅行。'], ['Coffee, hiking and bad puns.', 'Weekend baker, weekday spreadsheet person.', 'Amateur photographer. Always planning the next trip.']], zp: ['介紹一下自己'], ep: ['Tell people about yourself'] },
  language: { zl: ['偏好語言', '介面語言', '語言'], el: ['Language', 'Preferred language', 'Display language'], k: 'input_value', o: [['繁體中文', 'English', '日本語'], ['English (US)', '繁體中文', 'Español', 'Français']] },
  timezone: { zl: ['時區', '所在時區', '顯示時區'], el: ['Time zone', 'Timezone', 'Your time zone'], k: 'input_value', o: [['(GMT+08:00) 台北', 'UTC+8', '(GMT+09:00) 東京'], ['(GMT-08:00) Pacific Time', '(GMT-05:00) Eastern Time', 'UTC']] },
  recipient: { zl: ['收件人', '收件人姓名', '收貨人'], el: ['Recipient', 'Ship to', 'Recipient name'], k: 'pii_value', v: (c) => (c.r.chance(0.8) ? c.p.name : persona(c.r, c.p.zh).name), zp: ['請填寫真實姓名以便取件'], ep: ['Full name'], sug: (c) => [{ text: c.p.name, kind: 'pii_value' }, { text: persona(c.r, c.p.zh).name, kind: 'pii_value' }] },
  orderNo: { zl: ['訂單編號', '訂單號碼', '相關訂單'], el: ['Order number', 'Order #', 'Related order'], k: 'input_value', v: (c) => c.r.pick([`${2026}${c.r.digits(4)}-${c.r.digits(4)}`, `#${c.r.digits(8)}`, `ORD-${U(c.r, 2)}${c.r.digits(6)}`]), zp: ['選填'], ep: ['Optional'] },
  topic: { zl: ['問題類型', '主旨', '詢問項目'], el: ['Topic', 'Subject', 'What can we help with?'], k: 'input_value', o: [['退換貨', '帳號問題', '付款問題', '商品瑕疵', '其他'], ['Returns', 'Account access', 'Billing', 'Damaged item', 'Other']] },
  message: { zl: ['問題描述', '訊息內容', '詳細說明'], el: ['Message', 'Describe the issue', 'Details'], k: 'input_value', ml: true, o: [['收到的商品外盒破損，想申請換貨。', '無法登入帳號，重設密碼信也沒收到。', '同一筆訂單被重複扣款兩次。'], ['The box arrived damaged and I would like a replacement.', "I can't log in and the reset email never arrives.", 'I was charged twice for the same order.']], zp: ['請盡量詳細描述'], ep: ['Please include as much detail as you can'] },
  copies: { zl: ['申請份數', '份數', '數量'], el: ['Copies', 'Number of copies', 'Quantity'], k: 'input_value', o: [['1', '2', '3'], ['1', '2', '3']] },
  pickup: { zl: ['領取方式', '取件方式', '寄送方式'], el: ['Delivery method', 'Pickup option', 'How to receive'], k: 'input_value', o: [['郵寄', '臨櫃領取', '電子檔下載'], ['Mail', 'In person', 'Digital copy']] },
  captcha: { zl: ['驗證碼', '圖形驗證碼', '請輸入右圖數字'], el: ['Verification code', 'Enter the characters', 'Captcha'], k: 'input_value', v: (c) => `${U(c.r, 2)}${c.r.digits(2)}`, zp: ['不分大小寫'], ep: ['Not case-sensitive'] },
  tier: { zl: ['會員等級', '等級', '客戶等級'], el: ['Tier', 'Membership tier', 'Segment'], k: 'input_value', o: [['一般', '銀卡', '金卡', 'VIP'], ['Standard', 'Silver', 'Gold', 'VIP']] },
  tags: { zl: ['標籤', '客戶標籤', '分類'], el: ['Tags', 'Labels', 'Segments'], k: 'input_value', chips: (c) => sample(c.r, c.zh ? ['VIP', '常客', '批發', '需追蹤', '電話訂購'] : ['VIP', 'Wholesale', 'Follow up', 'Newsletter', 'Phone order'], c.r.int(1, 3)), v: () => '', zp: ['新增標籤'], ep: ['Add tag'] },
  period: { zl: ['申請期間', '租期', '使用期間'], el: ['Permit period', 'Term', 'Duration'], k: 'input_value', o: [['1 個月', '3 個月', '半年', '一年'], ['1 month', '3 months', '6 months', '12 months']] },
  unitNo: { zl: ['戶別', '門牌樓層', '住戶單位'], el: ['Unit', 'Unit number', 'Apartment'], k: 'pii_value', v: (c) => (c.zh ? `${U(c.r, 1)}棟 ${c.r.int(2, 18)}樓之${c.r.int(1, 6)}` : `Unit ${c.r.int(101, 1820)}`), zp: ['例：A 棟 5 樓'], ep: ['e.g. 1204'] },
};

function malform(r: Rng, key: string, v: string): string {
  const ch = Array.from(v);
  if (key === 'email') return r.chance(0.5) ? v.replace('@', '') : v.replace(/\.(com|org|net)$/, '.c');
  if (key === 'idNo' || key === 'card' || key === 'bankAccount') {
    const last = ch[ch.length - 1] as string;
    ch[ch.length - 1] = /\d/.test(last) ? String((Number(last) + r.int(1, 8)) % 10) : last;
    return ch.join('');
  }
  const digitIdx = ch.map((x, i) => (/\d/.test(x) ? i : -1)).filter((i) => i >= 0);
  if (digitIdx.length > 3) {
    ch.splice(r.pick(digitIdx), 1);
    return ch.join('');
  }
  return v;
}

function fld(c: Ctx, key: string, over: Partial<FieldInst> = {}): FieldInst {
  const d = DEFS[key];
  if (!d) throw new Error(`unknown field ${key}`);
  const r = c.r;
  const opts = d.o ? (c.zh ? d.o[0] : d.o[1]) : undefined;
  const value = d.v ? d.v(c) : r.pick(opts ?? ['—']);
  const kind: Kind = d.k === 'input_value' && !c.pii ? 'text' : d.k;
  const label = c.t(d.zl, d.el);
  const selPh = c.t(['請選擇', '-- 請選擇 --', '選擇…'], ['Select…', 'Choose one', '-- Select --']);
  const ph = d.zp || d.ep ? c.t(d.zp ?? d.ep ?? [''], d.ep ?? d.zp ?? ['']) : d.o ? selPh : hasCJK(label) ? `請輸入${label}` : `Enter ${label.toLowerCase()}`;
  const f: FieldInst = { key, label, value, kind, ph };
  if (d.sec) f.sec = true;
  if (d.ml) f.ml = true;
  if (d.chips) f.chips = d.chips(c);
  if (opts && !d.v) f.opts = opts;
  if (d.sug) f.sug = d.sug(c, value);
  if (d.echo || /\d/.test(value) || key === 'email') {
    const mal = malform(r, key, value);
    f.mal = mal;
    if (d.echo) f.echo = c.zh ? d.echo[0](mal) : d.echo[1](mal);
  }
  return { ...f, ...over };
}

// ---------------------------------------------------------------------------
// Field rendering
// ---------------------------------------------------------------------------
interface Sty {
  pos: LabelPos; lf: number; vf: number; lw: number; padX: number; padY: number; gapL: number;
  colon: boolean; ralign: boolean; req: number;
}

function mkSty(c: Ctx, pos?: readonly LabelPos[]): Sty {
  const r = c.r;
  const vf = c.font();
  return {
    pos: r.pick(pos ?? (['top', 'top', 'top', 'left', 'left', 'floating', 'floating', 'none'] as const)),
    lf: clamp(vf + r.int(-3, 1), 11, 28), vf, lw: 0, padX: r.int(6, 16), padY: r.int(4, 14), gapL: r.int(3, 10),
    colon: r.chance(0.5), ralign: r.chance(0.35), req: r.pick([0, 0, 0.2, 0.5]),
  };
}

function halfOf(r: Rng, v: string): string {
  const ch = Array.from(v);
  if (ch.length <= 1) return v;
  const n = clamp(Math.round(ch.length * (0.25 + r.next() * 0.55)), 1, ch.length - 1);
  return ch.slice(0, n).join('');
}

function dropdown(c: Ctx, f: FieldInst, x: number, y: number, w: number, vf: number): void {
  if (c.acUsed) return;
  const items: Opt[] = f.sug && f.sug.length ? f.sug : f.opts ? f.opts.map((t) => ({ text: t, kind: 'text' as Kind })) : [];
  if (!items.length) return;
  c.acUsed = true;
  const r = c.r;
  const m = c.mark();
  const pad = r.int(6, 12);
  const rowH = Math.round(vf * 1.2) + pad * 2;
  let cy = y + 2;
  if (r.chance(0.3) && f.sug) {
    c.add(c.t(['建議', '最近使用', '已儲存的資料'], ['Suggestions', 'Recent', 'Saved info']), x + pad, cy + pad, clamp(vf - 2, 11, 28), 'text');
    cy += rowH - 4;
  }
  for (const it of items.slice(0, 7)) {
    c.addFit(it.text, w - pad * 2, x + pad, cy + pad, vf, it.kind);
    cy += rowH;
  }
  if (f.sug && f.kind !== 'text' && r.chance(0.3)) {
    c.add(c.t(['管理自動填入…', '清除紀錄'], ['Manage saved info…', 'Clear history']), x + pad, cy + pad, clamp(vf - 2, 11, 28), 'text');
    cy += rowH;
  }
  c.ov(m, { x, y, w, h: cy - y });
}

function chipsRow(c: Ctx, vals: readonly string[], kind: Kind, x: number, y: number, w: number, vf: number): number {
  const r = c.r;
  const vh = Math.round(vf * 1.2);
  const close = r.chance(0.5);
  let cx = x;
  let cy = y;
  for (const v of vals) {
    const tw = textWidth(v, vf) + 20 + (close ? textWidth('×', vf) + 6 : 0);
    if (cx + tw > x + w && cx > x) {
      cx = x;
      cy += vh + 14;
    }
    const b = c.add(v, cx + 10, cy + 4, vf, kind);
    if (close && b) c.add('×', b.rect.x + b.rect.w + 6, cy + 4, vf, 'text');
    cx += tw + 8;
  }
  return cy + vh + 8 - y;
}

const GENERIC_ERR: [string[], string[]] = [['此欄位為必填', '格式不正確', '請輸入有效的資料', '長度不符'], ['This field is required', 'Invalid format', 'Please check this field', 'Too short']];

function renderField(c: Ctx, f: FieldInst, x: number, y: number, w: number, s: Sty, st0: FState): number {
  const r = c.r;
  let st = st0;
  let pos = s.pos;
  if (pos === 'left' && w - s.lw < 140) pos = 'top';
  const lblBase = f.label + (r.chance(s.req) ? r.pick([' *', '*']) : '');
  const leftText = s.colon ? lblBase + (hasCJK(lblBase) ? '：' : ':') : lblBase;
  if (pos === 'left' && textWidth(leftText, s.lf) > s.lw - 8) pos = 'top';
  if ((f.chips || f.ml) && pos === 'none') pos = 'top';
  const lf = s.lf;
  const vf = s.vf;
  const lh = Math.round(lf * 1.2);
  const vh = Math.round(vf * 1.2);
  const lines = f.ml ? r.int(2, 3) : 1;
  const fieldH = vh * lines + 2 * s.padY;
  const lbl = lblBase;
  const dot = r.pick(['●', '•', '*']);
  const shown = f.sec ? (r.chance(0.12) ? f.value : dot.repeat(r.int(6, 12))) : f.value;
  if (f.chips && (st === 'partial' || st === 'error')) st = 'filled';

  // OCR noise (a): label and value glued into one box with missing space.
  if ((st === 'filled' || st === 'disabled') && (pos === 'top' || pos === 'left') && !f.ml && !f.chips && c.glue > 0 && r.chance(c.glue)) {
    const sep = r.pick(['', '', '', '', ':', '：', ' ']);
    c.addFit(f.label + sep + shown, w, x, y, vf, f.kind, { inline: true });
    return vh + r.int(4, 10);
  }

  let fx = x;
  let fy = y;
  let fw = w;
  if (pos === 'top') {
    c.add(fitText(lbl, lf, w), x, y, lf, 'label');
    fy = y + lh + s.gapL;
  } else if (pos === 'left') {
    const lt = leftText;
    const lw = textWidth(lt, lf);
    const lx = s.ralign ? x + Math.max(0, s.lw - 12 - lw) : x;
    c.add(lt, lx, y + s.padY + (vh - lh) / 2, lf, 'label');
    fx = x + s.lw;
    fw = w - s.lw;
  }
  let vx = fx + s.padX;
  let vy = fy + s.padY;
  let h = fy - y + fieldH;
  if (pos === 'floating') {
    if (st === 'empty') {
      c.add(fitText(f.label, vf, fx + fw - s.padX - vx), vx, vy, vf, 'label');
      return h;
    }
    const sf = clamp(Math.round(vf * 0.72), 11, 28);
    c.add(fitText(f.label, sf, fx + fw - s.padX - vx), vx, fy + Math.round(s.padY * 0.5), sf, 'label');
    vy = fy + Math.round(s.padY * 0.5) + Math.round(sf * 1.2) + 2;
    h = vy - y + vh * lines + s.padY;
  } else if (pos === 'none') {
    const is = Math.round(vf * 1.1);
    c.icon(vx, vy + (vh - is) / 2, is);
    vx += is + 10;
  }
  const right = fx + fw - s.padX;
  let avail = Math.max(20, right - vx);
  const badge = st === 'disabled' && !f.ml && !f.chips ? (r.chance(0.5) ? c.t(['已驗證', '不可修改', '已鎖定'], ['Verified', 'Locked', 'Read-only']) : '') : null;
  const toggle = st === 'filled' && f.sec && r.chance(0.4) ? c.t(['顯示', '隱藏'], ['Show', 'Hide']) : '';
  if (badge !== null) avail = Math.max(20, avail - (badge ? textWidth(badge, clamp(vf - 2, 11, 28)) : vf) - 10);
  if (toggle) avail = Math.max(20, avail - textWidth(toggle, clamp(vf - 2, 11, 28)) - 10);
  const put = (t: string, kind: Kind = f.kind, keepEnd = false): TextBox | undefined => c.addFit(t, avail, vx, vy, vf, kind, {}, keepEnd);
  const sub = clamp(vf - 2, 11, 28);
  const below = (): number => y + h + 4;
  const subX = pos === 'left' ? fx : x;

  if (st === 'ac' && !(f.sug || f.opts)) st = 'partial';
  if (st === 'ac' && c.acUsed) st = 'partial';

  switch (st) {
    case 'empty': {
      if (f.chips) {
        put(f.ph, 'placeholder');
      } else put(f.ph, 'placeholder');
      break;
    }
    case 'filled':
    case 'disabled': {
      if (f.chips) {
        const ch = chipsRow(c, f.chips, f.kind, vx - 6, vy - 4, avail + 6, clamp(vf - 1, 11, 28));
        h = Math.max(h, vy - y + ch + s.padY);
      } else if (f.ml) {
        const all = wrap(f.value, vf, avail);
        const ls = all.slice(0, lines + 1);
        const lb = ls.map((ln, i) => c.add(ln, vx, vy + i * Math.round(vf * 1.35), vf, f.kind));
        if (all.length > 1) c.markFrag(lb);
        h = Math.max(h, vy - y + ls.length * Math.round(vf * 1.35) + s.padY);
      } else {
        put(shown);
        if (toggle) c.addR(toggle, right, vy, sub, 'text');
      }
      if (badge) c.addR(badge, right, vy + (vh - sub * 1.2) / 2, sub, 'text');
      else if (badge === '') c.icon(right - vf, vy, vf);
      break;
    }
    case 'partial': {
      const half = f.sec ? dot.repeat(r.int(2, 6)) : halfOf(r, f.value);
      const hb = put(half + (r.chance(0.2) ? '|' : ''), f.kind, true);
      if (hb && !f.sec && MASK_PH.test(f.ph) && r.chance(0.7)) {
        const rest = Array.from(f.ph).slice(Array.from(half).length).join('');
        if (rest.trim()) c.add(rest, hb.rect.x + hb.rect.w + 1, vy, vf, 'placeholder');
      } else if (hb && !f.sec && r.chance(0.12) && !MASK_PH.test(f.ph)) {
        // ghost autocomplete hint after the caret (inline suggestion) — still the user's value
        const restV = Array.from(f.value).slice(Array.from(half).length).join('');
        if (restV.trim()) c.markFrag([hb, c.add(restV, hb.rect.x + hb.rect.w + 2, vy, vf, f.kind)]);
      }
      break;
    }
    case 'error': {
      put(f.sec ? shown : f.mal ?? f.value);
      const ey = below();
      if (f.echo && r.chance(0.65)) c.addFit(f.echo, Math.max(60, w - (subX - x)), subX, ey, sub, f.kind, { inline: true });
      else c.add(f.sec ? c.t(['密碼需包含英文與數字', '兩次輸入的密碼不一致', '密碼長度不足'], ['Must include a letter and a number', "Passwords don't match", 'Password is too short']) : c.t(GENERIC_ERR[0], GENERIC_ERR[1]), subX, ey, sub, 'text');
      h += Math.round(sub * 1.2) + 6;
      break;
    }
    case 'ac': {
      if (f.opts && r.chance(0.35)) put(f.ph, 'placeholder');
      else put(!f.opts && r.chance(0.6) ? halfOf(r, f.value) : f.value, f.kind, true);
      dropdown(c, f, fx, fy + fieldH + 2, fw, vf);
      break;
    }
  }
  // helper line under the field
  if (st !== 'error' && r.chance(0.1)) {
    const ex = /^(例|e\.g\.)/.test(f.ph);
    if (ex && st !== 'empty') c.add(f.ph, subX, below(), sub, 'placeholder');
    else c.add(c.t(['選填', '我們不會公開此資訊', '可於稍後修改', '請與證件資料一致'], ['Optional', "We'll never share this", 'You can change this later', 'Must match your ID']), subX, below(), sub, 'text');
    h += Math.round(sub * 1.2) + 6;
  }
  if (f.key === 'password' && (st === 'filled' || st === 'partial') && r.chance(0.35)) {
    c.add(c.t([`密碼強度：${r.pick(['弱', '中', '強'])}`, '至少 8 碼，需含英文與數字'], [`Strength: ${r.pick(['Weak', 'Fair', 'Strong'])}`, 'Use 8 or more characters']), subX, below(), sub, 'text');
    h += Math.round(sub * 1.2) + 6;
  }
  return h;
}

function stateFor(c: Ctx, i: number, k: number, f: FieldInst): FState {
  const r = c.r;
  if (f.pre && r.chance(0.75)) return 'disabled';
  if (i < k) return r.chance(0.08) ? 'error' : r.chance(0.04) ? 'disabled' : 'filled';
  if (i === k) {
    const x = r.next();
    if (x < 0.4) return 'partial';
    if (x < 0.75) return 'ac';
    if (x < 0.88) return 'error';
    return 'filled';
  }
  return r.chance(0.15) ? 'filled' : 'empty';
}

function grid(c: Ctx, fs: readonly FieldInst[], x: number, y: number, w: number, s: Sty, o: { cols?: number; k?: number; gy?: number } = {}): number {
  const r = c.r;
  const cols = Math.max(1, o.cols ?? 1);
  const gx = r.int(16, 40);
  const gy = o.gy ?? r.int(10, 28);
  const k = o.k ?? r.int(0, fs.length);
  const cw = Math.floor((w - gx * (cols - 1)) / cols);
  const lwMax = Math.max(60, ...fs.map((f) => textWidth(f.label + '：*', s.lf))) + r.int(12, 28);
  const sty: Sty = { ...s, lw: Math.min(lwMax, Math.round(cw * 0.45)) };
  let cy = y;
  let col = 0;
  let rowH = 0;
  fs.forEach((f, i) => {
    const span = f.wide || cols === 1 ? cols : 1;
    if (span > 1 && col > 0) {
      cy += rowH + gy;
      col = 0;
      rowH = 0;
    }
    const fw = span > 1 ? w : cw;
    const fx = x + col * (cw + gx);
    const fsty: Sty = r.chance(0.1) ? { ...sty, pos: r.pick(['top', 'left', 'floating', 'none'] as const) } : sty;
    const hh = renderField(c, f, fx, cy, fw, fsty, stateFor(c, i, k, f));
    rowH = Math.max(rowH, hh);
    col += span;
    if (col >= cols) {
      cy += rowH + gy;
      col = 0;
      rowH = 0;
    }
  });
  if (col > 0) cy += rowH + gy;
  return cy;
}

function autoCols(c: Ctx, w: number, max = 3): number {
  const r = c.r;
  if (w >= 900) return r.int(1, Math.min(3, max));
  if (w >= 540) return r.int(1, Math.min(2, max));
  return 1;
}

// ---------------------------------------------------------------------------
// Page chrome
// ---------------------------------------------------------------------------
function head(c: Ctx, app: string, nav: readonly string[] = []): number {
  const r = c.r;
  if (r.chance(0.15)) return r.int(16, 40);
  const h = r.int(44, 72);
  const f = clamp(c.font(-1), 12, 20);
  const s = Math.round(h * 0.55);
  const x0 = r.int(12, 40);
  c.icon(x0, (h - s) / 2, s);
  const ab = c.add(fitText(app, f + 2, c.W * 0.45 - x0 - s), x0 + s + 10, (h - f * 1.2) / 2, f + 2, 'text');
  if (c.W >= 900) {
    let nx = (ab ? ab.rect.x + ab.rect.w : x0 + 120) + r.int(30, 60);
    for (const n of nav) {
      if (nx + textWidth(n, f) > c.W - 320) break;
      const nb = c.add(n, nx, (h - f * 1.2) / 2, f, 'text');
      nx += (nb?.rect.w ?? 0) + r.int(18, 36);
    }
  }
  const rx = c.W - r.int(16, 40);
  const mode = r.int(0, 4);
  const ty = (h - f * 1.2) / 2;
  if (mode === 0) c.addR(c.t([`嗨，${c.p.given}`, `${c.p.name} 您好`], [`Hi, ${c.p.given}`, `Signed in as ${c.p.given}`]), rx, ty, f, 'pii_value', { inline: true });
  else if (mode === 1) c.icon(rx - s, (h - s) / 2, s);
  else if (mode === 2) c.addR(c.t(['登出', '客服中心', '說明'], ['Log out', 'Help', 'Support']), rx, ty, f, 'text');
  else if (mode === 3 && c.W >= 700) {
    const nb = c.addR(c.p.name, rx - s - 10, ty, f, 'pii_value');
    c.icon(rx - s, (h - s) / 2, s);
    void nb;
  }
  return h + r.int(12, 32);
}

function shell(c: Ctx, top: number, o: { side?: boolean; nav?: readonly string[]; maxW?: number }): { main: Area; side?: Area } {
  const r = c.r;
  const W = c.W;
  const m = W < 600 ? r.int(14, 22) : r.int(24, 64);
  if (o.side && W >= 1000 && r.chance(0.85)) {
    const total = Math.min(W - 2 * m, r.int(900, 1600));
    const x0 = r.chance(0.7) ? Math.round((W - total) / 2) : m;
    const sw = Math.round(total * r.pick([0.3, 0.34, 0.38]));
    const gap = r.int(24, 56);
    const mw = total - sw - gap;
    if (r.chance(0.85)) return { main: { x: x0, y: top, w: mw }, side: { x: x0 + mw + gap, y: top, w: sw } };
    return { main: { x: x0 + sw + gap, y: top, w: mw }, side: { x: x0, y: top, w: sw } };
  }
  if (o.nav && W >= 1100 && r.chance(0.55)) {
    const nw = r.int(180, 260);
    let y = top;
    const f = c.font(-2);
    for (const n of o.nav) {
      c.add(n, r.int(16, 28), y, f, 'text');
      y += Math.round(f * 1.2) + r.int(14, 24);
    }
    const x = nw + r.int(24, 48);
    return { main: { x, y: top, w: Math.min(W - x - m, o.maxW ?? r.int(600, 1100)) } };
  }
  const w = Math.min(W - 2 * m, o.maxW ?? r.int(480, 980));
  const x = r.chance(0.65) ? Math.round((W - w) / 2) : m;
  return { main: { x, y: top, w } };
}

function title(c: Ctx, text: string, x: number, y: number, d = 6): number {
  const f = clamp(c.font(d), 16, 28);
  c.add(text, x, y, f, 'text');
  return y + Math.round(f * 1.2) + c.r.int(10, 24);
}

function para(c: Ctx, text: string, x: number, y: number, w: number, d = -2): number {
  const f = c.font(d);
  let yy = y;
  for (const ln of wrap(text, f, w).slice(0, 3)) {
    c.add(ln, x, yy, f, 'text');
    yy += Math.round(f * 1.45);
  }
  return yy + c.r.int(6, 16);
}

/** One-line box carrying a value inside other text (e.g. "Code sent to amy@example.com"). */
function line(c: Ctx, text: string, x: number, y: number, kind: Kind, extra: Partial<Truth> = {}, d = -2): number {
  const f = c.font(d);
  c.add(text, x, y, f, kind, extra);
  return y + Math.round(f * 1.2) + c.r.int(8, 16);
}

function section(c: Ctx, text: string, x: number, y: number): number {
  const f = clamp(c.font(2), 13, 26);
  c.add(text, x, y, f, 'text');
  return y + Math.round(f * 1.2) + c.r.int(8, 18);
}

function buttons(c: Ctx, labels: readonly string[], x: number, y: number, w: number, kind: Kind = 'text'): number {
  const r = c.r;
  const f = c.font(-1);
  const pad = r.int(14, 28);
  const widths = labels.map((l) => textWidth(l, f) + pad * 2);
  const total = widths.reduce((a, b) => a + b, 0) + 12 * (labels.length - 1);
  const al = r.pick(['left', 'right', 'center'] as const);
  let bx = al === 'left' ? x : al === 'right' ? x + w - total : x + (w - total) / 2;
  bx = Math.max(x, bx);
  labels.forEach((l, i) => {
    c.add(l, bx + pad, y + r.int(8, 12), f, /\d/.test(l) ? kind : 'text');
    bx += (widths[i] as number) + 12;
  });
  return y + Math.round(f * 1.2) + 24 + r.int(8, 20);
}

function stepper(c: Ctx, steps: readonly string[], active: number, x: number, y: number, w: number): number {
  const r = c.r;
  const f = clamp(c.font(-2), 11, 20);
  const mode = w < 560 ? r.pick([1, 2]) : r.int(0, 2);
  const cur = steps[active] ?? '';
  if (mode === 0) {
    const seg = w / steps.length;
    steps.forEach((s, i) => {
      const sx = x + i * seg;
      let tx = sx;
      if (r.chance(0.8)) {
        const nb = c.add(i < active && r.chance(0.5) ? '✓' : String(i + 1), sx, y, f, 'text');
        tx = sx + (nb?.rect.w ?? 0) + 10;
      }
      c.add(fitText(s, f, seg - (tx - sx) - 6), tx, y, f, 'text');
    });
    return y + Math.round(f * 1.2) + r.int(18, 34);
  }
  if (mode === 1) {
    c.add(c.zh ? `步驟 ${active + 1} / ${steps.length}：${cur}` : `Step ${active + 1} of ${steps.length}: ${cur}`, x, y, f, 'text');
    return y + Math.round(f * 1.2) + r.int(14, 28);
  }
  c.add(cur, x, y, f, 'text');
  c.addR(`${Math.round(((active + 1) / steps.length) * 100)}%`, x + w, y, f, 'text');
  return y + Math.round(f * 1.2) + r.int(18, 30);
}

function footer(c: Ctx, app: string, x: number, y: number): void {
  const f = clamp(c.font(-3), 11, 16);
  c.add(c.t([`© 2026 ${app}　隱私權政策　服務條款`, `${app} 版權所有`], [`© 2026 ${app} · Privacy · Terms`, `${app} Inc. All rights reserved.`]), x, y + 20, f, 'text');
}

function checkbox(c: Ctx, text: string, x: number, y: number, w: number): number {
  const f = c.font(-2);
  c.icon(x, y + 2, Math.round(f));
  const ls = wrap(text, f, w - f - 12).slice(0, 2);
  ls.forEach((ln, i) => c.add(ln, x + f + 10, y + i * Math.round(f * 1.4), f, 'text'));
  return y + ls.length * Math.round(f * 1.4) + c.r.int(8, 16);
}

/** Label + amount summary row (label left, amount right). */
function amtRow(c: Ctx, lbl: string, amt: string, kind: Kind, x: number, y: number, w: number, f: number): number {
  c.add(fitText(lbl, f, w - textWidth(amt, f) - 12), x, y, f, 'label');
  c.addR(amt, x + w, y, f, kind);
  return y + Math.round(f * 1.2) + c.r.int(8, 14);
}

/** Review-style "label: value" rows; inline (one box) or split. */
function reviewRows(c: Ctx, rows: readonly FieldInst[], x: number, y: number, w: number): number {
  const r = c.r;
  const f = c.font(-1);
  const inline = r.chance(0.45);
  const lw = Math.min(Math.round(w * 0.4), Math.max(...rows.map((q) => textWidth(q.label, f))) + 24);
  const stacked = !inline && r.chance(0.3);
  let yy = y;
  for (const q of rows) {
    const v = q.sec ? '••••••••' : q.chips ? q.chips.join(', ') : q.value;
    if (inline) {
      c.addFit(`${q.label}${hasCJK(q.label) ? '：' : ': '}${v}`, w, x, yy, f, q.kind, { inline: true });
    } else if (stacked) {
      c.add(q.label, x, yy, clamp(f - 2, 11, 28), 'label');
      yy += Math.round((f - 2) * 1.2) + 4;
      c.addFit(v, w, x, yy, f, q.kind);
    } else {
      c.add(q.label, x, yy, f, 'label');
      c.addFit(v, w - lw, x + lw, yy, f, q.kind);
    }
    yy += Math.round(f * 1.2) + r.int(8, 16);
  }
  return yy;
}

const ITEMS_ZH = ['有機燕麥奶 1L × 6', '手沖濾掛咖啡 10 入', '陶瓷馬克杯（霧白）', '亞麻托特包', '無線充電座', '保溫便當盒 850ml', '香氛蠟燭・雪松', '純棉短襪 3 雙組', '行動電源 10000mAh'];
const ITEMS_EN = ['Oat milk 1L (6-pack)', 'Ceramic mug — matte white', 'Linen tote bag', 'Wireless charging pad', 'Insulated lunch box', 'Cedar scented candle', 'Cotton crew socks (3 pairs)', 'Power bank 10,000mAh', 'Bamboo cutting board'];

function orderSummary(c: Ctx, a: Area, credit: boolean): number {
  const r = c.r;
  const f = c.font(-1);
  let y = section(c, c.t(['訂單摘要', '購物明細', '您的訂單'], ['Order summary', 'Your order', 'In your cart']), a.x, a.y);
  if (r.chance(0.4)) y = line(c, c.zh ? `購物車編號 ${r.digits(8)}` : `Cart #${U(r, 2)}-${r.digits(5)}`, a.x, y, 'text');
  let sub = 0;
  for (const it of sample(r, c.zh ? ITEMS_ZH : ITEMS_EN, r.int(1, 4))) {
    const q = r.int(1, 3);
    const unit = c.zh ? r.int(9, 160) * 10 : r.int(399, 8999) / 100;
    sub += unit * q;
    c.addFit(it, a.w * 0.62, a.x, y, f, 'text');
    c.addR(c.money(unit * q), a.x + a.w, y, f, 'other_amount');
    y += Math.round(f * 1.2) + 4;
    c.add(r.pick([`× ${q}`, `x${q}`, c.zh ? `數量：${q}` : `Qty: ${q}`]), a.x, y, clamp(f - 2, 11, 28), 'text');
    y += Math.round(f * 1.2) + r.int(8, 14);
  }
  y += 6;
  y = amtRow(c, c.t(['小計', '商品金額'], ['Subtotal', 'Items']), c.money(sub), 'other_amount', a.x, y, a.w, f);
  const ship = c.zh ? r.pick([0, 60, 80, 120]) : r.pick([0, 4.99, 7.5, 12]);
  if (ship === 0) {
    c.add(c.t(['運費', '運送'], ['Shipping', 'Delivery']), a.x, y, f, 'label');
    c.addR(c.t(['免運', '免費'], ['Free', 'FREE']), a.x + a.w, y, f, 'text');
    y += Math.round(f * 1.2) + 10;
  } else y = amtRow(c, c.t(['運費', '運送費用'], ['Shipping', 'Delivery fee']), c.money(ship), 'other_amount', a.x, y, a.w, f);
  let disc = 0;
  if (r.chance(0.4)) {
    disc = c.zh ? r.pick([50, 100, 150]) : r.pick([5, 10]);
    y = amtRow(c, c.t(['折扣', '優惠折抵'], ['Discount', 'Promo']), `-${c.money(disc)}`, 'other_amount', a.x, y, a.w, f);
  }
  if (!c.zh && r.chance(0.6)) y = amtRow(c, r.pick(['Estimated tax', 'Tax']), c.money(sub * 0.0825), 'other_amount', a.x, y, a.w, f);
  y = amtRow(c, c.t(['總計', '應付金額', '合計'], ['Total', 'Order total', 'Total due']), c.money(sub + ship - disc), 'other_amount', a.x, y + 6, a.w, clamp(f + 2, 11, 28));
  if (credit) {
    const bal = c.zh ? r.int(0, 900) : r.int(0, 9000) / 100;
    if (r.chance(0.5)) y = amtRow(c, c.t(['購物金餘額', '可用購物金', '可用點數'], ['Store credit balance', 'Available credit', 'Points balance']), c.money(bal), 'balance_labeled', a.x, y + 8, a.w, f);
    else y = line(c, c.zh ? `可用點數 ${withCommas(r.int(20, 9000))} 點` : `You have ${withCommas(r.int(20, 9000))} points available`, a.x, y + 8, 'balance_labeled', { inline: true });
    y = checkbox(c, c.t(['使用購物金折抵', '本次使用點數'], ['Apply store credit', 'Use my points']), a.x, y, a.w);
  }
  return y;
}

// ---------------------------------------------------------------------------
// Layouts
// ---------------------------------------------------------------------------
function L_signup(c: Ctx): void {
  const r = c.r;
  const app = c.L(['樂匯會員', '雲杉生活', '晨光購', '小樹點點'], ['Pebbleloom', 'Brightnest', 'Quillary', 'Mossgate']);
  const top = head(c, app, c.zh ? ['首頁', '方案', '常見問題'] : ['Home', 'Pricing', 'FAQ']);
  const { main: a } = shell(c, top, { maxW: r.int(360, 640) });
  let y = title(c, c.t(['建立帳號', '註冊新會員', '加入會員', '免費註冊'], ['Create your account', 'Sign up', `Join ${app}`, 'Get started']), a.x, a.y);
  if (r.chance(0.5)) y = para(c, c.t(['只要一分鐘，即可開始使用。', '請填寫以下資料完成註冊。'], ['It only takes a minute.', 'Fill in the details below to continue.']), a.x, y, a.w);
  if (r.chance(0.2)) y = line(c, c.zh ? `驗證信已寄至 ${c.p.email}` : `We sent a link to ${c.p.email}`, a.x, y, 'email', { inline: true });
  const fs: FieldInst[] = [];
  const split = r.chance(0.35);
  if (split) fs.push(fld(c, 'family'), fld(c, 'given'));
  else fs.push(fld(c, 'fullName', { wide: true }));
  for (const k of jitter(r, ['email', 'mobile'])) if (r.chance(0.85)) fs.push(fld(c, k, { wide: true }));
  if (r.chance(0.35)) fs.push(fld(c, 'username', { wide: true }));
  fs.push(fld(c, 'password', { wide: true }));
  if (r.chance(0.6)) fs.push(fld(c, 'password2', { wide: true }));
  if (r.chance(0.4)) fs.push(fld(c, 'bday', { wide: true }));
  if (r.chance(0.3)) fs.push(fld(c, 'gender', { wide: true }));
  if (r.chance(0.25)) fs.push(fld(c, 'promo', { wide: true }));
  y = grid(c, fs, a.x, y, a.w, mkSty(c), { cols: split && a.w > 360 ? 2 : 1 });
  y = checkbox(c, c.t(['我已閱讀並同意服務條款與隱私權政策', '訂閱電子報，接收最新優惠'], ['I agree to the Terms of Service and Privacy Policy', 'Send me product news and offers']), a.x, y, a.w);
  y = buttons(c, [c.t(['註冊', '建立帳號', '下一步'], ['Create account', 'Sign up', 'Continue'])], a.x, y, a.w);
  y = para(c, c.t(['已經有帳號了？登入', '或使用其他方式繼續'], ['Already have an account? Log in', 'Or continue with another method']), a.x, y, a.w);
  footer(c, app, a.x, y);
}

function L_kycIdentity(c: Ctx): void {
  const r = c.r;
  const app = c.L(['築光證券', '晴川銀行 數位開戶', '遠岫投資', '鷺洲數位帳戶'], ['Corvanta Invest', 'Tidewren Bank', 'Ledgerly', 'Northvale Brokerage']);
  const top = head(c, app);
  const { main: a, side } = shell(c, top, { side: r.chance(0.5), maxW: r.int(560, 1100) });
  const steps = c.zh ? ['手機驗證', '身分資料', '財務狀況', '上傳證件', '確認送出'] : ['Verify phone', 'Identity', 'Financial profile', 'Documents', 'Review'];
  let y = stepper(c, steps, 1, a.x, a.y, a.w);
  y = title(c, c.t(['填寫身分資料', '基本資料', '身分驗證'], ['Tell us about yourself', 'Personal details', 'Verify your identity']), a.x, y, 4);
  if (r.chance(0.3)) y = line(c, c.zh ? `已驗證手機 ${maskMiddle(localDigits(c.p.phone), 4, 3)}` : `Phone verified: ${c.p.phone}`, a.x, y, 'phone', { inline: true });
  const keys = ['fullName', ...(r.chance(0.5) ? ['roman'] : []), 'idNo', 'bday', ...jitter(r, ['idIssueDate', 'idIssuePlace', 'idType']).filter(() => r.chance(0.7)), ...(r.chance(0.6) ? ['gender'] : []), ...(r.chance(0.5) ? ['nationality'] : []), ...(r.chance(0.4) ? ['marital'] : [])];
  const fs = keys.map((k) => fld(c, k));
  y = grid(c, fs, a.x, y, a.w, mkSty(c), { cols: autoCols(c, a.w) });
  y = section(c, c.t(['戶籍地址', '居住地址', '地址'], ['Residential address', 'Home address', 'Address']), a.x, y + 4);
  const adr = r.chance(0.5) ? [fld(c, 'zip'), fld(c, 'city'), fld(c, 'district'), fld(c, 'street', { wide: true })] : [fld(c, 'address', { wide: true })];
  y = grid(c, adr, a.x, y, a.w, mkSty(c), { cols: autoCols(c, a.w), k: r.int(0, adr.length) });
  if (r.chance(0.6)) y = checkbox(c, c.t(['通訊地址同戶籍地址', '寄送地址與上方相同'], ['Mailing address is the same', 'Use this as my mailing address']), a.x, y, a.w);
  if (r.chance(0.5)) {
    y = section(c, c.t(['上傳證件', '身分證正反面'], ['Upload ID', 'Photo of your ID']), a.x, y);
    c.add(c.t(['拖曳檔案到這裡或點擊上傳', '支援 JPG、PNG，檔案小於 10MB'], ['Drag a file here or browse', 'JPG or PNG, up to 10 MB']), a.x + 20, y + 10, c.font(-2), 'text');
    y += 50;
    if (r.chance(0.6)) {
      const named = r.chance(0.5);
      y = line(c, named ? `${c.zh ? '身分證正面' : 'id_front'}_${c.p.name.replace(' ', '_')}.jpg` : `IMG_${r.digits(4)}.jpg`, a.x + 20, y, named ? 'pii_value' : 'text', named ? { inline: true } : {});
    }
  }
  y = buttons(c, [c.t(['上一步', '返回'], ['Back', 'Previous']), c.t(['下一步', '儲存並繼續'], ['Next', 'Save and continue'])], a.x, y + 8, a.w);
  const sa = side ?? { x: a.x, y, w: a.w };
  let sy = section(c, c.t(['為什麼需要這些資料？', '資料安全'], ['Why we ask', 'Your data is safe']), sa.x, sa.y);
  sy = para(c, c.t(['依法令規定，開戶時需核對您的身分。資料將以加密方式傳輸與保存。', '我們僅將資料用於身分驗證與法令遵循。'], ['Regulations require us to verify who you are. Your information is encrypted in transit and at rest.', 'We only use this to verify your identity.']), sa.x, sy, sa.w);
  void sy;
}

function L_kycFinancial(c: Ctx): void {
  const r = c.r;
  const app = c.L(['築光證券', '遠岫投資', '鷺洲數位帳戶'], ['Corvanta Invest', 'Ledgerly', 'Northvale Brokerage']);
  const top = head(c, app);
  const { main: a } = shell(c, top, { nav: c.zh ? ['開戶進度', '基本資料', '財務狀況', '風險評估'] : ['Progress', 'Profile', 'Financial', 'Risk quiz'], maxW: r.int(560, 1000) });
  let y = stepper(c, c.zh ? ['基本資料', '財務狀況', '風險屬性', '確認'] : ['Profile', 'Finances', 'Risk', 'Confirm'], r.int(1, 2), a.x, a.y, a.w);
  y = title(c, c.t(['財務與職業資訊', '職業及收入', '投資經驗'], ['Employment & income', 'Financial information', 'Investment experience']), a.x, y, 4);
  const keys = jitter(r, ['occupation', 'employer', 'jobTitle', 'income', 'sourceFunds', 'experience', 'education', 'purpose']).filter(() => r.chance(0.75));
  if (r.chance(0.6)) keys.push('products');
  const fs = keys.map((k) => fld(c, k, k === 'products' ? { wide: true } : {}));
  y = grid(c, fs, a.x, y, a.w, mkSty(c), { cols: autoCols(c, a.w) });
  const f = c.font(-1);
  for (const q of sample(r, c.zh ? ['您是否為美國稅務居民？', '您或家屬是否擔任重要政治性職務？', '是否了解投資可能損及本金？'] : ['Are you a U.S. tax resident?', 'Are you a politically exposed person?', 'Do you understand you may lose principal?'], r.int(1, 3))) {
    c.add(fitText(q, f, a.w), a.x, y, f, 'text');
    y += Math.round(f * 1.2) + 6;
    let ox = a.x + f + 10;
    for (const o of c.zh ? ['是', '否'] : ['Yes', 'No']) {
      c.icon(ox - f - 8, y + 2, f);
      const b = c.add(o, ox, y, f, 'text');
      ox += (b?.rect.w ?? 20) + 48;
    }
    y += Math.round(f * 1.2) + r.int(12, 22);
  }
  buttons(c, [c.t(['上一步'], ['Back']), c.t(['下一步', '繼續'], ['Next', 'Continue'])], a.x, y, a.w);
}

function L_checkoutShipping(c: Ctx): void {
  const r = c.r;
  const app = c.L(['禾日選物', '小島良品', '拾光市集', '米粒生活館'], ['Velloria Shop', 'Bramblecart', 'Oddfellow Goods', 'Hollyhock Market']);
  const top = head(c, app);
  const { main: a, side } = shell(c, top, { side: true, maxW: r.int(520, 900) });
  let y = stepper(c, c.zh ? ['購物車', '填寫資料', '付款', '完成'] : ['Cart', 'Shipping', 'Payment', 'Review'], 1, a.x, a.y, a.w);
  y = section(c, c.t(['聯絡資訊', '訂購人資料', '聯絡方式'], ['Contact', 'Contact information', 'Your details']), a.x, y);
  const contact = jitter(r, ['email', 'mobile']).filter((_, i) => i === 0 || r.chance(0.7)).map((k) => fld(c, k));
  const s = mkSty(c);
  y = grid(c, contact, a.x, y, a.w, s, { cols: autoCols(c, a.w, 2), k: contact.length });
  if (r.chance(0.4)) y = checkbox(c, c.t(['訂購人與收件人相同', '儲存資料供下次使用'], ['Email me with news and offers', 'Save this information for next time']), a.x, y, a.w);
  y = section(c, c.t(['收件資訊', '寄送地址', '配送資料'], ['Shipping address', 'Delivery', 'Ship to']), a.x, y);
  const ship: FieldInst[] = [fld(c, 'recipient'), fld(c, 'mobile')];
  if (c.zh) {
    if (r.chance(0.6)) ship.push(fld(c, 'city'), fld(c, 'district'), fld(c, 'zip'), fld(c, 'street', { wide: true }));
    else ship.push(fld(c, 'address', { wide: true }));
  } else {
    ship.push(fld(c, 'country'), fld(c, 'street', { wide: true }));
    if (r.chance(0.5)) ship.push(fld(c, 'line2', { wide: true }));
    ship.push(fld(c, 'city'), fld(c, 'district'), fld(c, 'zip'));
  }
  if (r.chance(0.4)) ship.push(fld(c, 'note', { wide: true }));
  y = grid(c, ship, a.x, y, a.w, s.pos === 'left' && r.chance(0.5) ? mkSty(c) : s, { cols: autoCols(c, a.w, 3) });
  y = section(c, c.t(['配送方式', '運送方式'], ['Shipping method', 'Delivery options']), a.x, y);
  const f = c.font(-1);
  for (const [n, p] of sample(r, (c.zh ? [['宅配到府', 120], ['超商取貨', 60], ['郵局掛號', 80], ['門市自取', 0]] : [['Standard (5–7 days)', 5.99], ['Express (2 days)', 14.5], ['Next day', 24], ['Store pickup', 0]]) as [string, number][], r.int(2, 3))) {
    c.icon(a.x, y + 2, f);
    c.add(n, a.x + f + 10, y, f, 'text');
    if (p === 0) c.addR(c.t(['免費', '免運'], ['Free', 'FREE']), a.x + a.w, y, f, 'text');
    else c.addR(c.money(p), a.x + a.w, y, f, 'other_amount');
    y += Math.round(f * 1.2) + r.int(12, 20);
  }
  if (c.zh && r.chance(0.5)) {
    y = section(c, '發票資訊', a.x, y);
    y = grid(c, [fld(c, r.chance(0.6) ? 'carrier' : 'taxId')], a.x, y, a.w, mkSty(c), { k: 1 });
  }
  y = buttons(c, [c.t(['返回購物車', '上一步'], ['Return to cart', 'Back']), c.t(['繼續付款', '下一步：付款'], ['Continue to payment', 'Next'])], a.x, y, a.w);
  orderSummary(c, side ?? { x: a.x, y: y + 10, w: a.w }, r.chance(0.5));
}

function L_checkoutPayment(c: Ctx): void {
  const r = c.r;
  const app = c.L(['禾日選物', '小島良品', '拾光市集'], ['Velloria Shop', 'Bramblecart', 'Oddfellow Goods']);
  const top = head(c, app);
  const { main: a, side } = shell(c, top, { side: true, maxW: r.int(480, 860) });
  let y = stepper(c, c.zh ? ['購物車', '收件資料', '付款方式', '完成'] : ['Cart', 'Shipping', 'Payment', 'Review'], 2, a.x, a.y, a.w);
  if (r.chance(0.6)) {
    const f = c.font(-2);
    const full = c.zh ? `寄送至：${c.p.addr}` : `Ship to: ${c.p.addr}`;
    const cut = fitText(full, clamp(c.fmax - 2, 11, 28), a.w - 80);
    y = line(c, cut, a.x, y, 'pii_value', cut !== full ? { inline: true, ...FRAG } : { inline: true });
    c.addR(c.t(['修改', '變更'], ['Change', 'Edit']), a.x + a.w, y - Math.round(f * 1.2) - 12, f, 'text');
  }
  y = section(c, c.t(['付款方式', '選擇付款方式'], ['Payment', 'Payment method']), a.x, y);
  const f = c.font(-1);
  let tx = a.x;
  for (const t of c.zh ? ['信用卡', 'ATM 轉帳', '貨到付款', '行動支付'] : ['Card', 'Bank transfer', 'Pay later']) {
    const b = c.add(t, tx, y, f, 'text');
    tx += (b?.rect.w ?? 40) + r.int(24, 40);
  }
  y += Math.round(f * 1.2) + 18;
  if (r.chance(0.5)) {
    for (let i = 0; i < r.int(1, 2); i++) {
      c.icon(a.x, y, Math.round(f * 1.6), Math.round(f * 1.1));
      const mc = r.chance(0.5) ? fakeMaskedCard(r) : `${r.pick(['Visa', 'Mastercard', 'JCB'])} •••• ${r.digits(4)}`;
      c.add(mc, a.x + f * 2 + 10, y, f, 'card', inl(mc));
      y += Math.round(f * 1.2) + 14;
    }
    y = line(c, c.t(['＋ 使用新的卡片', '新增信用卡'], ['+ Add a new card', 'Use a different card']), a.x, y, 'text');
  }
  const cardF = [fld(c, 'card', { wide: true }), fld(c, 'expiry'), fld(c, 'cvv'), fld(c, 'cardholder', { wide: true })];
  y = grid(c, r.chance(0.3) ? jitter(r, cardF) : cardF, a.x, y, a.w, mkSty(c), { cols: a.w > 420 ? 2 : 1 });
  if (r.chance(0.5)) {
    y = section(c, c.t(['分期付款', '付款期數'], ['Installments', 'Pay over time']), a.x, y);
    for (const n of sample(r, [1, 3, 6, 12], r.int(2, 3))) {
      c.icon(a.x, y + 2, f);
      c.add(c.zh ? (n === 1 ? '一次付清' : `${n} 期 0 利率`) : n === 1 ? 'Pay in full' : `${n} payments`, a.x + f + 10, y, f, 'text');
      c.addR(c.zh ? `每期 ${c.money(r.int(200, 3000))}` : `${c.money(r.int(20, 300))}/mo`, a.x + a.w, y, f, 'other_amount');
      y += Math.round(f * 1.2) + 14;
    }
  }
  y = checkbox(c, c.t(['帳單地址同收件地址', '儲存此卡片供下次使用'], ['Billing address same as shipping', 'Save card for faster checkout']), a.x, y, a.w);
  y = buttons(c, [c.zh ? `確認付款 ${c.money(r.int(300, 9000))}` : `Pay ${c.money(r.int(20, 900))}`], a.x, y, a.w, 'other_amount');
  y = para(c, c.t(['付款資訊經 TLS 加密傳輸', '本頁面受加密保護'], ['Payments are encrypted and secure', 'Your card details are never stored on our servers']), a.x, y, a.w);
  orderSummary(c, side ?? { x: a.x, y, w: a.w }, r.chance(0.6));
}

function L_checkoutReview(c: Ctx): void {
  const r = c.r;
  const app = c.L(['禾日選物', '拾光市集', '米粒生活館'], ['Velloria Shop', 'Bramblecart', 'Hollyhock Market']);
  const top = head(c, app);
  const { main: a, side } = shell(c, top, { side: true, maxW: r.int(520, 900) });
  let y = stepper(c, c.zh ? ['購物車', '收件資料', '付款', '確認訂單'] : ['Cart', 'Shipping', 'Payment', 'Review'], 3, a.x, a.y, a.w);
  y = title(c, c.t(['確認訂單內容', '請確認以下資訊', '最後確認'], ['Review your order', 'Almost done', 'Confirm your details']), a.x, y, 3);
  const f = c.font(-2);
  y = section(c, c.t(['收件資訊', '寄送至'], ['Shipping to', 'Delivery details']), a.x, y);
  c.addR(c.t(['修改', '編輯'], ['Edit', 'Change']), a.x + a.w, y - 30, f, 'text');
  const rows = [fld(c, 'recipient'), fld(c, 'mobile'), fld(c, 'address')];
  if (r.chance(0.5)) rows.push(fld(c, 'email'));
  if (r.chance(0.3)) rows.push(fld(c, 'note'));
  if (r.chance(0.35)) {
    for (const q of rows) {
      c.addFit(q.value, a.w, a.x, y, f + 1, q.kind);
      y += Math.round((f + 1) * 1.2) + 8;
    }
  } else y = reviewRows(c, rows, a.x, y, a.w);
  y = section(c, c.t(['付款方式', '付款'], ['Payment', 'Payment method']), a.x, y + 8);
  const mc = r.pick([`Visa ${c.zh ? '末四碼' : 'ending in'} ${r.digits(4)}`, fakeMaskedCard(r), `•••• ${r.digits(4)}`]);
  y = line(c, mc, a.x, y, 'card', inl(mc), -1);
  if (c.zh && r.chance(0.4)) y = line(c, `發票載具：${DEFS.carrier?.v?.(c) ?? '/AB12+C3'}`, a.x, y, 'account', { inline: true });
  y = section(c, c.t(['配送方式'], ['Shipping method']), a.x, y + 6);
  y = line(c, c.t(['宅配到府（預計 2–3 天）', '超商取貨'], ['Standard — arrives Dec 18–20', 'Express — arrives tomorrow']), a.x, y, 'input_value');
  y = checkbox(c, c.t(['我同意退換貨政策', '送出即表示同意服務條款'], ['I agree to the return policy', 'By placing your order you agree to our Terms']), a.x, y + 6, a.w);
  y = buttons(c, [c.t(['送出訂單', '確認下單'], ['Place order', 'Confirm and pay'])], a.x, y, a.w);
  orderSummary(c, side ?? { x: a.x, y, w: a.w }, r.chance(0.4));
}

function L_profileEdit(c: Ctx): void {
  const r = c.r;
  const app = c.L(['雲杉生活', '樂匯會員', '若水社群', '青禾帳戶中心'], ['Brightnest', 'Pebbleloom', 'Quillary', 'Mossgate Account']);
  const top = head(c, app);
  const { main: a } = shell(c, top, { nav: c.zh ? ['個人資料', '登入與安全', '通知設定', '付款方式', '隱私'] : ['Profile', 'Sign-in & security', 'Notifications', 'Payment methods', 'Privacy'], maxW: r.int(560, 1000) });
  let y = title(c, c.t(['個人資料', '編輯個人檔案', '帳號設定'], ['Profile', 'Edit profile', 'Account settings']), a.x, a.y, 4);
  if (r.chance(0.6)) {
    const s = r.int(48, 80);
    c.icon(a.x, y, s);
    c.add(c.t(['更換大頭貼', '上傳照片'], ['Change photo', 'Upload new photo']), a.x + s + 16, y + s / 2 - 10, c.font(-2), 'text');
    y += s + 18;
  }
  const keys = ['displayName', 'fullName', 'username', 'email', 'mobile', 'bday', 'gender', 'address', 'language', 'bio'].filter((k) => k === 'email' || r.chance(0.7));
  const fs = jitter(r, keys, 0.2).map((k) => fld(c, k, k === 'email' || k === 'username' ? { pre: r.chance(0.5) } : k === 'bio' || k === 'address' ? { wide: true } : {}));
  y = grid(c, fs, a.x, y, a.w, mkSty(c), { cols: autoCols(c, a.w, 2), k: r.chance(0.7) ? fs.length : r.int(fs.length - 2, fs.length) });
  if (r.chance(0.4)) y = para(c, c.zh ? `上次更新：${zhDate(r, 2025, 2026)}` : `Last updated ${usDate(r, 2025, 2026)}`, a.x, y, a.w);
  y = buttons(c, [c.t(['取消'], ['Cancel']), c.t(['儲存變更', '儲存', '更新資料'], ['Save changes', 'Save', 'Update'])], a.x, y, a.w);
  if (r.chance(0.3)) line(c, c.t(['✓ 已儲存變更', '資料已更新'], ['✓ Changes saved', 'Profile updated']), a.x, y, 'text');
}

function L_addressBook(c: Ctx): void {
  const r = c.r;
  const app = c.L(['禾日選物', '小島良品', '米粒生活館'], ['Bramblecart', 'Oddfellow Goods', 'Hollyhock Market']);
  const top = head(c, app);
  const { main: a } = shell(c, top, { nav: c.zh ? ['我的訂單', '收件地址', '常用聯絡人', '帳號設定'] : ['Orders', 'Addresses', 'Contacts', 'Account'], maxW: r.int(560, 1100) });
  let y = title(c, c.t(['收件地址管理', '我的地址', '常用地址'], ['Address book', 'Saved addresses', 'Your addresses']), a.x, a.y, 4);
  const cols = a.w > 700 ? r.int(1, 2) : 1;
  const cw = (a.w - 24 * (cols - 1)) / cols;
  const n = r.int(2, 5);
  let rowH = 0;
  const f = c.font(-1);
  const editIdx = r.int(0, n - 1);
  const inlineEdit = r.chance(0.4);
  for (let i = 0; i < n; i++) {
    const q = i === 0 ? c.p : persona(r, c.p.zh);
    const cx = a.x + (i % cols) * (cw + 24);
    if (i % cols === 0 && i > 0) {
      y += rowH + 20;
      rowH = 0;
    }
    let cy = y + 14;
    if (inlineEdit && i === editIdx) {
      const fs = [fld(c, 'recipient', { value: q.name }), fld(c, 'mobile', { value: q.phone }), fld(c, 'address', { value: q.addr, wide: true })];
      cy = grid(c, fs, cx + 12, cy, cw - 24, mkSty(c, ['top', 'floating', 'left']), { k: r.int(1, 3) });
      cy = buttons(c, [c.t(['取消'], ['Cancel']), c.t(['儲存'], ['Save'])], cx + 12, cy, cw - 24);
    } else {
      const tag = r.chance(0.5) ? c.t(['預設', '住家', '公司'], ['Default', 'Home', 'Work']) : '';
      const nb = c.add(q.name, cx + 14, cy, f + 1, 'pii_value');
      if (tag && nb) c.add(tag, nb.rect.x + nb.rect.w + 12, cy, clamp(f - 2, 11, 28), 'text');
      cy += Math.round((f + 1) * 1.2) + 8;
      c.add(q.phone, cx + 14, cy, f, 'phone');
      cy += Math.round(f * 1.2) + 6;
      const al = wrap(q.addr, f, cw - 28);
      const ab: (TextBox | undefined)[] = [];
      for (const ln of al.slice(0, 2)) {
        ab.push(c.add(ln, cx + 14, cy, f, 'pii_value'));
        cy += Math.round(f * 1.2) + 6;
      }
      if (al.length > 1) c.markFrag(ab);
      let lx = cx + 14;
      for (const t of c.zh ? ['編輯', '刪除', '設為預設'] : ['Edit', 'Remove', 'Set as default']) {
        if (!r.chance(0.75)) continue;
        const b = c.add(t, lx, cy + 4, clamp(f - 1, 11, 28), 'text');
        lx += (b?.rect.w ?? 30) + 20;
      }
      cy += Math.round(f * 1.2) + 14;
    }
    rowH = Math.max(rowH, cy - y);
  }
  y += rowH + 20;
  y = line(c, c.t(['＋ 新增地址', '新增收件地址'], ['+ Add new address', 'Add an address']), a.x, y, 'text');
  if (!inlineEdit) {
    // modal dialog editing / adding an address
    const mw = Math.min(c.W - 32, r.int(380, 620));
    const mx = Math.round((c.W - mw) / 2);
    const my = clamp(r.int(60, Math.round(c.H * 0.25)), 20, c.H);
    const m = c.mark();
    let dy = title(c, c.t(['編輯地址', '新增地址', '修改收件資訊'], ['Edit address', 'Add a new address', 'Update address']), mx + 24, my + 20, 2);
    const fs: FieldInst[] = [fld(c, 'recipient'), fld(c, 'mobile')];
    if (c.zh) fs.push(...(r.chance(0.5) ? [fld(c, 'city'), fld(c, 'district'), fld(c, 'street', { wide: true })] : [fld(c, 'address', { wide: true })]));
    else fs.push(fld(c, 'street', { wide: true }), fld(c, 'city'), fld(c, 'district'), fld(c, 'zip'));
    dy = grid(c, fs, mx + 24, dy, mw - 48, mkSty(c), { cols: mw > 480 ? 2 : 1, k: r.int(1, fs.length) });
    dy = checkbox(c, c.t(['設為預設地址'], ['Make this my default address']), mx + 24, dy, mw - 48);
    dy = buttons(c, [c.t(['取消'], ['Cancel']), c.t(['儲存地址', '儲存'], ['Save address', 'Save'])], mx + 24, dy, mw - 48);
    c.ov(m, { x: mx, y: my, w: mw, h: dy - my + 12 });
  }
}

function L_insurance(c: Ctx): void {
  const r = c.r;
  const app = c.L(['晴川保險', '安和人壽 網路投保', '橡丘產險'], ['Quillstone Insurance', 'Mintbrook Mutual', 'Harlow Assurance']);
  const top = head(c, app);
  const { main: a, side } = shell(c, top, { side: true, maxW: r.int(560, 1000) });
  const car = r.chance(0.3);
  let y = stepper(c, c.zh ? ['選擇方案', '要保人資料', '被保險人', '告知事項', '確認'] : ['Plan', 'Policyholder', 'Insured', 'Health', 'Review'], r.int(1, 3), a.x, a.y, a.w);
  y = section(c, c.t(['要保人資料', '投保人資訊'], ['Policyholder', 'Your details']), a.x, y);
  const s = mkSty(c);
  const cols = autoCols(c, a.w);
  y = grid(c, ['fullName', 'idNo', 'bday', 'mobile', 'email', 'address'].filter((k) => k === 'fullName' || r.chance(0.8)).map((k) => fld(c, k, k === 'address' ? { wide: true } : {})), a.x, y, a.w, s, { cols, k: r.int(2, 6) });
  if (car) {
    y = section(c, c.t(['車輛資料', '投保車輛'], ['Vehicle', 'Insured vehicle']), a.x, y);
    y = grid(c, [fld(c, 'plate'), fld(c, 'vehicleModel'), fld(c, 'color')], a.x, y, a.w, s, { cols });
  } else {
    y = section(c, c.t(['被保險人', '受益人'], ['Insured person', 'Beneficiary']), a.x, y);
    y = grid(c, jitter(r, ['relation', 'beneficiary', 'occupation', 'plan', 'coverage']).filter(() => r.chance(0.8)).map((k) => fld(c, k)), a.x, y, a.w, s, { cols });
    y = section(c, c.t(['健康告知', '告知事項'], ['Health questions', 'Medical disclosure']), a.x, y);
    const f = c.font(-1);
    c.add(fitText(c.t(['過去五年內是否曾因疾病住院或手術？', '最近三個月是否有就醫紀錄？'], ['In the past 5 years, have you been hospitalized?', 'Have you seen a doctor in the last 3 months?']), f, a.w), a.x, y, f, 'text');
    y += Math.round(f * 1.2) + 8;
    c.add(c.t('是　　否', 'Yes     No'), a.x + 20, y, f, 'text');
    y += Math.round(f * 1.2) + 12;
    if (r.chance(0.6)) y = grid(c, [fld(c, r.chance(0.5) ? 'history' : 'symptoms', { wide: true })], a.x, y, a.w, s, { k: r.int(0, 1) });
  }
  y = buttons(c, [c.t(['上一步'], ['Back']), c.t(['下一步', '試算保費'], ['Continue', 'Get quote'])], a.x, y, a.w);
  const sa = side ?? { x: a.x, y, w: a.w };
  const f = c.font(-1);
  let sy = section(c, c.t(['保費試算', '方案摘要'], ['Your quote', 'Plan summary']), sa.x, sa.y);
  sy = line(c, c.L(['安心守護 A 方案', '旅平險 尊享型'], ['Basic Shield', 'Travel Premier']), sa.x, sy, 'text');
  sy = amtRow(c, c.t(['年繳保費', '保費'], ['Annual premium', 'Premium']), c.money(r.int(1200, 48000)), 'other_amount', sa.x, sy, sa.w, f);
  if (r.chance(0.6)) sy = amtRow(c, c.t(['月繳', '每月約'], ['Monthly', 'Per month']), c.money(r.int(100, 4000)), 'other_amount', sa.x, sy, sa.w, f);
  if (r.chance(0.5)) sy = amtRow(c, c.t(['身故保險金', '意外醫療限額'], ['Death benefit', 'Accident medical limit']), c.money(r.int(10, 500) * 10000), 'other_amount', sa.x, sy, sa.w, f);
  para(c, c.t(['保障期間：2027/01/01 – 2027/12/31', '實際保費以核保結果為準'], ['Coverage: Jan 1 – Dec 31, 2027', 'Final premium subject to underwriting']), sa.x, sy, sa.w);
}

function L_loan(c: Ctx): void {
  const r = c.r;
  const app = c.L(['築光銀行 信貸申請', '鷺洲金融', '晴川商銀'], ['Corvanta Lending', 'Tidewren Bank', 'Kestrel Credit']);
  const top = head(c, app);
  const { main: a, side } = shell(c, top, { side: true, maxW: r.int(560, 1000) });
  let y = title(c, c.t(['個人信貸線上申請', '貸款申請', '線上快速申貸'], ['Personal loan application', 'Apply for a loan', 'Check your rate']), a.x, a.y, 4);
  const f = c.font(-1);
  if (r.chance(0.6)) {
    const big = clamp(f + 8, 16, 28);
    c.add(c.t(['您想借多少？', '申請金額'], ['How much would you like to borrow?', 'Loan amount']), a.x, y, f, 'label');
    y += Math.round(f * 1.2) + 10;
    c.add(amountInput(c, 100000, 3000000, 10000), a.x, y, big, 'input_value');
    y += Math.round(big * 1.2) + 14;
    c.add(c.money(c.zh ? 100000 : 1000, 0), a.x, y, clamp(f - 2, 11, 28), 'other_amount');
    c.addR(c.money(c.zh ? 3000000 : 50000, 0), a.x + a.w, y, clamp(f - 2, 11, 28), 'other_amount');
    y += Math.round(f * 1.2) + 18;
  } else y = grid(c, [fld(c, 'loanAmount')], a.x, y, a.w, mkSty(c), { k: 1 });
  const keys = jitter(r, ['term', 'purpose', 'income', 'occupation', 'employer', 'jobTitle']).filter(() => r.chance(0.75));
  const s = mkSty(c);
  y = grid(c, keys.map((k) => fld(c, k)), a.x, y, a.w, s, { cols: autoCols(c, a.w) });
  y = section(c, c.t(['撥款帳戶', '入帳帳戶'], ['Where should we send the money?', 'Deposit account']), a.x, y);
  y = grid(c, [fld(c, 'bankCode'), fld(c, 'bankAccount')], a.x, y, a.w, s, { cols: autoCols(c, a.w, 2) });
  if (r.chance(0.5)) {
    y = section(c, c.t(['申請人資料'], ['About you']), a.x, y);
    y = grid(c, ['fullName', 'idNo', 'mobile', 'email'].map((k) => fld(c, k)), a.x, y, a.w, s, { cols: autoCols(c, a.w), k: 4 });
  }
  y = buttons(c, [c.t(['立即送出', '下一步'], ['Submit application', 'Continue'])], a.x, y, a.w);
  const sa = side ?? { x: a.x, y, w: a.w };
  let sy = section(c, c.t(['每月還款試算', '試算結果'], ['Estimated payment', 'Your estimate']), sa.x, sa.y);
  sy = amtRow(c, c.t(['每月應繳', '月付金'], ['Monthly payment', 'Per month']), c.money(r.int(1500, 60000)), 'other_amount', sa.x, sy, sa.w, f);
  sy = amtRow(c, c.t(['年利率', '利率'], ['APR', 'Interest rate']), `${(r.int(188, 1599) / 100).toFixed(2)}%`, 'other_amount', sa.x, sy, sa.w, f);
  sy = amtRow(c, c.t(['開辦費', '帳戶管理費'], ['Origination fee', 'Processing fee']), c.money(r.pick([0, 3000, 5000, 9000])), 'other_amount', sa.x, sy, sa.w, f);
  if (r.chance(0.5)) sy = amtRow(c, c.t(['最高可貸', '最高額度'], ['Max loan amount', 'Up to']), c.money(r.int(1, 5) * 1000000), 'other_amount', sa.x, sy, sa.w, f);
  para(c, c.t(['總費用年百分率不等於貸款利率。', '試算僅供參考，實際依審核結果為準。'], ['APR includes fees. Your actual rate may differ.', 'Estimate only. Subject to approval.']), sa.x, sy, sa.w);
}

function L_clinic(c: Ctx): void {
  const r = c.r;
  const app = c.L(['青禾診所 線上掛號', '安和聯合醫院', '晨曦家醫'], ['Mintbrook Health', 'Alderwell Clinic', 'Sunmeadow Medical']);
  const top = head(c, app);
  const { main: a } = shell(c, top, { maxW: r.int(520, 1000) });
  let y = title(c, c.t(['線上掛號', '初診資料填寫', '病人基本資料'], ['Book a visit', 'New patient registration', 'Patient information']), a.x, a.y, 4);
  y = line(c, c.zh ? `${zhDate(r, 2027, 2027)}（${r.pick(['一', '二', '三', '四', '五'])}）${r.pick(['上午診', '下午診', '夜診'])} · ${r.pick(['家醫科', '耳鼻喉科', '骨科', '皮膚科'])}` : `${usDate(r, 2027, 2027)} · ${r.pick(['9:30 AM', '2:15 PM', '6:40 PM'])} · ${r.pick(['Family medicine', 'ENT', 'Dermatology'])}`, a.x, y, 'text');
  const s = mkSty(c);
  const cols = autoCols(c, a.w);
  const first = r.chance(0.5);
  if (!first) y = grid(c, [fld(c, 'chartNo')], a.x, y, Math.min(a.w, 420), s, { k: 1 });
  else y = line(c, c.t(['☑ 初診（第一次就診）'], ['☑ First visit']), a.x, y, 'text');
  const base = ['fullName', 'idNo', 'bday', 'gender', 'mobile', ...(r.chance(0.5) ? ['tel'] : []), 'address', ...(r.chance(0.5) ? ['nhi'] : []), ...(r.chance(0.5) ? ['dept'] : [])].filter(() => r.chance(0.85));
  y = grid(c, base.map((k) => fld(c, k, k === 'address' ? { wide: true } : {})), a.x, y, a.w, s, { cols });
  y = section(c, c.t(['健康資訊', '就診資訊'], ['Health information', 'About your visit']), a.x, y);
  y = grid(c, ['symptoms', 'allergy', 'history'].filter((k) => k === 'symptoms' || r.chance(0.7)).map((k) => fld(c, k, k === 'symptoms' ? { wide: true } : {})), a.x, y, a.w, s, { cols });
  if (r.chance(0.6)) {
    y = section(c, c.t(['緊急聯絡人'], ['Emergency contact']), a.x, y);
    y = grid(c, [fld(c, 'emName'), fld(c, 'relation'), fld(c, 'emPhone')], a.x, y, a.w, s, { cols });
  }
  const f = c.font(-1);
  y = amtRow(c, c.t(['掛號費', '部分負擔'], ['Registration fee', 'Copay']), c.money(r.pick([50, 100, 150, 200, 25, 40])), 'other_amount', a.x, y, Math.min(a.w, 420), f);
  if (r.chance(0.4)) y = line(c, c.zh ? `預估看診號：${r.int(3, 60)} 號` : `Estimated queue number: ${r.int(3, 60)}`, a.x, y, 'text');
  buttons(c, [c.t(['確認掛號', '送出'], ['Confirm booking', 'Submit'])], a.x, y, a.w);
}

function L_school(c: Ctx): void {
  const r = c.r;
  const app = c.L(['松濤實驗中學 新生報到', '青溪國小 入學登記', '北辰高中 線上報名'], ['Oakhatch Academy', 'Silverpine School District', 'Larchmere Enrollment']);
  const top = head(c, app);
  const { main: a, side } = shell(c, top, { side: r.chance(0.5), maxW: r.int(560, 1000) });
  let y = title(c, c.t(['新生入學資料', '報名表', '學生資料登錄'], ['Student enrollment', 'New student registration', 'Enrollment form']), a.x, a.y, 4);
  const s = mkSty(c);
  const cols = autoCols(c, a.w);
  y = section(c, c.t(['學生資料', '學生基本資料'], ['Student', 'Student information']), a.x, y);
  const st = ['fullName', 'bday', 'gender', 'idNo', 'school', 'grade', 'studentNo'].filter((k) => k === 'fullName' || r.chance(0.75)).map((k) => fld(c, k, k === 'studentNo' ? { pre: true } : {}));
  y = grid(c, st, a.x, y, a.w, s, { cols, k: r.int(1, st.length) });
  y = section(c, c.t(['家長／監護人', '法定代理人'], ['Parent / guardian', 'Guardian']), a.x, y);
  const g = [fld(c, 'fullName', { label: c.t(['家長姓名', '監護人姓名', '法定代理人姓名'], ['Guardian name', 'Parent name', "Parent/guardian's name"]), value: persona(r, c.p.zh).name }), fld(c, 'relation'), fld(c, 'mobile'), fld(c, 'email'), fld(c, 'address', { wide: true })];
  y = grid(c, g.filter((_, i) => i < 3 || r.chance(0.8)), a.x, y, a.w, s, { cols });
  y = buttons(c, [c.t(['暫存', '儲存草稿'], ['Save draft']), c.t(['送出報名', '下一步'], ['Submit', 'Next'])], a.x, y, a.w);
  const sa = side ?? { x: a.x, y, w: Math.min(a.w, 460) };
  const f = c.font(-1);
  let sy = section(c, c.t(['應繳費用', '費用明細'], ['Fees', 'Tuition & fees']), sa.x, sa.y);
  let tot = 0;
  for (const n of sample(r, c.zh ? ['學費', '雜費', '代收代辦費', '午餐費', '保險費'] : ['Tuition', 'Registration fee', 'Activity fee', 'Lunch program', 'Technology fee'], r.int(2, 4))) {
    const v = c.zh ? r.int(5, 200) * 100 : r.int(50, 2500);
    tot += v;
    sy = amtRow(c, n, c.money(v), 'other_amount', sa.x, sy, sa.w, f);
  }
  sy = amtRow(c, c.t(['合計'], ['Total']), c.money(tot), 'other_amount', sa.x, sy, sa.w, f);
  line(c, c.zh ? `繳費期限：${zhDate(r, 2027, 2027)}` : `Due by ${usDate(r, 2027, 2027)}`, sa.x, sy, 'text');
}

function L_travel(c: Ctx): void {
  const r = c.r;
  const app = c.L(['遠帆旅行', '雲帆航空', '島嶼假期'], ['Tidewren Travel', 'Skylark Air', 'Farway Trips']);
  const top = head(c, app);
  const { main: a, side } = shell(c, top, { side: true, maxW: r.int(560, 1000) });
  let y = stepper(c, c.zh ? ['選擇航班', '旅客資料', '加購服務', '付款'] : ['Flights', 'Passengers', 'Extras', 'Payment'], 1, a.x, a.y, a.w);
  const nPax = r.int(1, 3);
  const s = mkSty(c);
  const cols = autoCols(c, a.w);
  for (let i = 0; i < nPax; i++) {
    y = section(c, c.zh ? `旅客 ${i + 1}・${i === 2 ? '兒童' : '成人'}` : `Passenger ${i + 1} · ${i === 2 ? 'Child' : 'Adult'}`, a.x, y);
    const q = i === 0 ? c.p : persona(r, c.p.zh);
    const fs = [
      fld(c, 'gender'),
      fld(c, 'family', { value: r.chance(0.8) ? q.rf : q.family }),
      fld(c, 'given', { value: r.chance(0.8) ? q.rg : q.given }),
      fld(c, 'bday', { value: q.bday }),
      fld(c, 'nationality'),
      fld(c, 'passport', { value: q.passport }),
      fld(c, 'idIssueDate', { label: c.t(['護照效期', '護照到期日', '有效期限'], ['Passport expiry', 'Expiration date', 'Valid until']), value: c.zh ? zhDate(r, 2028, 2036) : usDate(r, 2028, 2036) }),
      ...(r.chance(0.5) ? [fld(c, 'ff')] : []),
    ];
    y = grid(c, fs, a.x, y, a.w, s, { cols, k: i === 0 ? r.int(3, fs.length) : r.int(0, 3) });
  }
  y = section(c, c.t(['聯絡資訊', '訂位聯絡人'], ['Contact details', 'Booking contact']), a.x, y);
  y = grid(c, [fld(c, 'email'), fld(c, 'mobile')], a.x, y, a.w, s, { cols: autoCols(c, a.w, 2) });
  if (r.chance(0.5)) y = grid(c, [fld(c, 'seat'), fld(c, 'meal')], a.x, y, a.w, mkSty(c), { cols: autoCols(c, a.w, 2) });
  y = buttons(c, [c.t(['繼續', '下一步：加購'], ['Continue', 'Next: extras'])], a.x, y, a.w);
  const sa = side ?? { x: a.x, y, w: a.w };
  const f = c.font(-1);
  let sy = section(c, c.t(['行程摘要', '您的航班'], ['Trip summary', 'Your flights']), sa.x, sa.y);
  const [o, d] = sample(r, ['TPE', 'KHH', 'NRT', 'KIX', 'ICN', 'SFO', 'SEA', 'BKK', 'SIN'], 2);
  sy = line(c, `${o} → ${d}`, sa.x, sy, 'text', {}, 2);
  sy = line(c, `${U(r, 2)} ${r.int(10, 999)} · ${c.zh ? zhDate(r, 2027, 2027) : usDate(r, 2027, 2027)} · ${String(r.int(0, 23)).padStart(2, '0')}:${r.pick(['05', '20', '35', '50'])}`, sa.x, sy, 'text');
  const fare = c.zh ? r.int(30, 300) * 100 : r.int(180, 1800);
  sy = amtRow(c, c.zh ? `票價 × ${nPax}` : `Fare × ${nPax}`, c.money(fare * nPax), 'other_amount', sa.x, sy, sa.w, f);
  const tax = c.zh ? r.int(8, 40) * 100 : r.int(40, 260);
  sy = amtRow(c, c.t(['稅金及附加費', '燃油附加費'], ['Taxes & fees', 'Carrier surcharges']), c.money(tax), 'other_amount', sa.x, sy, sa.w, f);
  amtRow(c, c.t(['總金額', '應付總額'], ['Total', 'Trip total']), c.money(fare * nPax + tax), 'other_amount', sa.x, sy, sa.w, clamp(f + 2, 11, 28));
}

function L_job(c: Ctx): void {
  const r = c.r;
  const app = c.L(['職涯橋', '若水人力', '禾豐科技 徵才'], ['Zentrova Careers', 'Hireloom', 'Brightfold Jobs']);
  const top = head(c, app);
  const { main: a, side } = shell(c, top, { side: r.chance(0.6), maxW: r.int(560, 960) });
  let y = title(c, c.L(['資深前端工程師', '門市儲備幹部', '行政專員', '資料分析師'], ['Senior Frontend Engineer', 'Store Manager Trainee', 'Office Coordinator', 'Data Analyst']), a.x, a.y, 5);
  y = line(c, c.zh ? `月薪 ${c.money(r.int(35, 70) * 1000, 0)} – ${withCommas(r.int(75, 120) * 1000)}` : `$${withCommas(r.int(70, 120) * 1000)} – $${withCommas(r.int(125, 190) * 1000)} / year`, a.x, y, 'other_amount');
  const s = mkSty(c);
  const cols = autoCols(c, a.w, 2);
  const keys = ['fullName', 'email', 'mobile', ...some(r, ['profileUrl', 'lineId', 'salaryExpect', 'startDate', 'education', 'address'], 0.55), 'skills', ...(r.chance(0.6) ? ['coverLetter'] : [])];
  y = grid(c, keys.map((k) => fld(c, k, k === 'skills' || k === 'coverLetter' || k === 'address' ? { wide: true } : {})), a.x, y, a.w, s, { cols });
  y = section(c, c.t(['履歷附件', '上傳履歷'], ['Resume', 'Attachments']), a.x, y);
  if (r.chance(0.6)) {
    const named = r.chance(0.5);
    y = line(c, named ? `${c.zh ? '履歷' : 'Resume'}_${c.p.name.replace(' ', '_')}.pdf` : `resume_${r.int(2024, 2026)}${r.pick(['', '_v2', '_final'])}.pdf`, a.x, y, named ? 'pii_value' : 'text', named ? { inline: true } : {});
  } else y = line(c, c.t(['拖曳 PDF 至此或點擊上傳', '尚未上傳檔案'], ['Drop your PDF here or browse', 'No file chosen']), a.x, y, 'text');
  y = checkbox(c, c.t(['同意本公司依個資法蒐集、處理及利用個人資料', '我確認以上資料正確'], ['I consent to the processing of my personal data', 'I confirm the information above is accurate']), a.x, y, a.w);
  buttons(c, [c.t(['送出應徵', '投遞履歷'], ['Submit application', 'Apply now'])], a.x, y, a.w);
  if (side) {
    let sy = section(c, c.t(['職缺資訊', '工作內容'], ['About the role', 'Job details']), side.x, side.y);
    sy = para(c, c.t(['地點：臺北市（可混合辦公）', '經歷：3 年以上'], ['Location: Remote-friendly', 'Experience: 3+ years']), side.x, sy, side.w);
    para(c, c.t(['我們重視多元與包容，歡迎各種背景的人才。'], ['We are an equal opportunity employer.']), side.x, sy, side.w);
  }
}

function some<T>(r: Rng, a: readonly T[], p: number): T[] {
  return a.filter(() => r.chance(p));
}

function L_gov(c: Ctx): void {
  const r = c.r;
  const app = c.L(['海灣縣政府 線上申辦', '霧峰市民 e 服務', '虛構市戶政線上申請'], ['Harbor County e-Services', 'Cedar City Online Services', 'Fernvale Municipal Portal']);
  const top = head(c, app, c.zh ? ['申辦服務', '進度查詢', '常見問答'] : ['Services', 'Track application', 'FAQ']);
  const { main: a } = shell(c, top, { maxW: r.int(600, 1100) });
  const f = c.font(-2);
  let y = line(c, c.t(['首頁 > 戶政服務 > 戶籍謄本線上申請', '首頁 > 稅務 > 地價稅減免申請'], ['Home > Records > Request a certificate', 'Home > Permits > Residential permit']), a.x, a.y, 'text');
  y = title(c, c.t(['戶籍謄本申請', '地價稅自用住宅用地申請', '低收入戶資格申請'], ['Request a birth certificate copy', 'Homestead exemption application', 'Residential parking permit']), a.x, y, 4);
  if (r.chance(0.5)) y = line(c, c.zh ? `申辦案號：${r.pick(['E', 'A', 'T'])}${r.digits(10)}` : `Application no. ${U(r, 2)}-${r.digits(8)}`, a.x, y, 'text');
  const s = mkSty(c, ['left', 'left', 'top']);
  const keys = ['fullName', 'idNo', 'bday', ...(c.zh ? ['household'] : []), 'address', 'mobile', ...(r.chance(0.6) ? ['email'] : []), 'purpose', 'copies', 'pickup', 'captcha'].filter((k) => ['fullName', 'idNo', 'captcha'].includes(k) || r.chance(0.8));
  y = grid(c, keys.map((k) => fld(c, k, k === 'address' ? { wide: true } : {})), a.x, y, a.w, s, { cols: autoCols(c, a.w, 2) });
  if (keys.includes('captcha')) {
    const cb = c.add(`${U(r, 2)}${r.digits(2)}`, a.x, y, clamp(f + 6, 14, 28), 'text');
    c.add(c.t(['重新產生', '語音播放'], ['Refresh', 'Audio']), a.x + (cb?.rect.w ?? 60) + 24, y + 4, f, 'text');
    y += Math.round(clamp(f + 6, 14, 28) * 1.2) + 12;
  }
  y = amtRow(c, c.t(['規費', '每份工本費'], ['Fee', 'Fee per copy']), c.money(r.pick([15, 20, 50, 100, 25])), 'other_amount', a.x, y + 6, Math.min(a.w, 420), f);
  y = para(c, c.t(['※ 依個人資料保護法，本機關蒐集之資料僅用於本案辦理。', '※ 送出後可於「進度查詢」查看辦理狀態。'], ['Information collected is used only to process this request.', 'You can track your request under "Track application".']), a.x, y, a.w);
  buttons(c, [c.t(['清除', '重新填寫'], ['Clear']), c.t(['確認送出', '送出申請'], ['Submit', 'Send request'])], a.x, y, a.w);
}

function custCols(c: Ctx): { h: string; g: (q: Persona) => Opt; w: number }[] {
  const r = c.r;
  const pool: { h: string; g: (q: Persona) => Opt; w: number }[] = [
    { h: c.t(['姓名', '客戶姓名', '會員'], ['Name', 'Customer', 'Full name']), g: (q) => ({ text: q.name, kind: 'pii_value' }), w: 1.1 },
    { h: c.t(['手機', '電話', '聯絡電話'], ['Phone', 'Mobile', 'Tel']), g: (q) => ({ text: q.phone, kind: 'phone' }), w: 1.2 },
    { h: 'Email', g: (q) => ({ text: q.email, kind: 'email' }), w: 1.8 },
    { h: c.t(['會員編號', '客戶編號', '客編'], ['Member ID', 'Customer ID', 'Cust. no.']), g: () => ({ text: r.pick([`C${r.digits(6)}`, `M${r.digits(8)}`]), kind: 'account' }), w: 1 },
    { h: c.t(['生日', '出生日期'], ['Birthday', 'DOB']), g: (q) => ({ text: q.bday, kind: 'pii_value' }), w: 1 },
    { h: c.t(['地址', '通訊地址'], ['Address', 'Mailing address']), g: (q) => ({ text: q.addr, kind: 'pii_value' }), w: 2.2 },
    { h: c.t(['等級', '會員等級'], ['Tier', 'Level']), g: () => ({ text: c.L(['一般', '銀卡', '金卡', 'VIP'], ['Standard', 'Silver', 'Gold', 'VIP']), kind: 'input_value' }), w: 0.7 },
    { h: c.t(['備註', '註記'], ['Notes', 'Remarks']), g: () => ({ text: c.L(['偏好週末送貨', '已寄送樣品', '—', '電話聯繫'], ['Prefers weekend delivery', 'Sample sent', '—', 'Call first']), kind: 'input_value' }), w: 1.4 },
    { h: c.t(['身分證字號', '證號'], ['SSN', 'Tax ID']), g: (q) => ({ text: r.chance(0.5) ? maskMiddle(q.id, 3, 3) : q.id, kind: 'id_number' }), w: 1.1 },
  ];
  const keep = pool.filter((_, i) => i === 0 || r.chance(0.6));
  return keep;
}

function L_adminDialog(c: Ctx): void {
  const r = c.r;
  const app = c.L(['禾日後台', '雲杉 CRM', '米粒商家中心'], ['Velloria Admin', 'Ledgerly CRM', 'Bramblecart Seller Hub']);
  const top = head(c, app);
  const nav = c.zh ? ['總覽', '訂單', '客戶', '商品', '報表', '設定'] : ['Dashboard', 'Orders', 'Customers', 'Products', 'Reports', 'Settings'];
  const f = clamp(c.font(-2), 11, 18);
  let ny = top;
  const navW = c.W >= 900 ? r.int(160, 230) : 0;
  if (navW) for (const n of nav) {
    c.add(n, 20, ny, f, 'text');
    ny += Math.round(f * 1.2) + r.int(14, 22);
  }
  const tx = navW + 24;
  const tw = c.W - tx - 24;
  let y = title(c, c.t(['客戶管理', '客戶列表', '會員資料'], ['Customers', 'Customer list', 'Members']), tx, top, 3);
  // background table
  const cols = custCols(c);
  const tot = cols.reduce((s2, x) => s2 + x.w, 0) + 1;
  const unit = tw / tot;
  let cx = tx;
  for (const col of cols) {
    c.add(fitText(col.h, f, col.w * unit - 8), cx, y, f, 'label');
    cx += col.w * unit;
  }
  c.add(c.t(['累計消費', '消費總額'], ['Lifetime spend', 'Total spent']), cx, y, f, 'label');
  y += Math.round(f * 1.2) + 14;
  const rows = r.int(6, 14);
  for (let i = 0; i < rows; i++) {
    const q = persona(r, c.p.zh);
    cx = tx;
    for (const col of cols) {
      const o = col.g(q);
      c.addFit(o.text, col.w * unit - 8, cx, y, f, o.kind);
      cx += col.w * unit;
    }
    c.addFit(c.money(r.int(300, 90000), 0), unit - 4, cx, y, f, 'other_amount');
    y += Math.round(f * 1.2) + r.int(12, 20);
  }
  c.add(c.zh ? `共 ${r.int(40, 2000)} 筆，第 1 / ${r.int(3, 80)} 頁` : `Showing 1–${rows} of ${r.int(40, 2000)}`, tx, y + 6, f, 'text');
  // modal
  const mw = Math.min(c.W - 32, r.int(420, 760));
  const mx = Math.round((c.W - mw) / 2);
  const my = clamp(r.int(40, Math.round(c.H * 0.2)), 10, c.H);
  const m = c.mark();
  const cid = r.pick([`C${r.digits(6)}`, `M${r.digits(8)}`]);
  let dy = r.chance(0.6)
    ? line(c, c.zh ? `編輯客戶 ${cid}` : `Edit customer ${cid}`, mx + 24, my + 20, 'account', { inline: true }, 4)
    : title(c, c.t(['編輯客戶資料', '修改會員'], ['Edit customer', 'Update member']), mx + 24, my + 20, 3);
  const keys = ['fullName', 'email', 'mobile', ...some(r, ['bday', 'gender', 'address', 'tier', 'tags', 'memberNo', 'note'], 0.55)];
  const fs = keys.map((k) => fld(c, k, k === 'tags' || k === 'address' || k === 'note' ? { wide: true } : k === 'memberNo' ? { pre: true, value: cid } : {}));
  dy = grid(c, fs, mx + 24, dy, mw - 48, mkSty(c), { cols: mw > 560 ? 2 : 1, k: r.chance(0.6) ? fs.length : r.int(0, fs.length) });
  dy = buttons(c, [c.t(['取消'], ['Cancel']), c.t(['儲存', '更新'], ['Save', 'Update'])], mx + 24, dy, mw - 48);
  c.ov(m, { x: mx, y: my, w: mw, h: dy - my + 10 });
}

function L_grid(c: Ctx): void {
  const r = c.r;
  const f = clamp(c.font(-2), 11, 16);
  const rh = Math.round(f * 1.2) + r.int(8, 14);
  let y = r.int(8, 16);
  c.icon(12, y, 24);
  c.add(c.t(['客戶名單_2026Q4', '會員資料維護', 'CRM 匯出 1203'], ['Customers_Q4', 'Member roster', 'CRM export 1203']), 46, y + 2, f + 2, 'text');
  y += 34;
  let mx = 46;
  for (const m of c.zh ? ['檔案', '編輯', '檢視', '插入', '格式', '資料', '工具'] : ['File', 'Edit', 'View', 'Insert', 'Format', 'Data', 'Tools']) {
    const b = c.add(m, mx, y, f, 'text');
    mx += (b?.rect.w ?? 30) + 18;
  }
  y += rh + 8;
  const cols = custCols(c);
  const rowNumW = 44;
  const tot = cols.reduce((s2, x) => s2 + x.w, 0);
  const unit = Math.max(60, (c.W - rowNumW - 20) / tot);
  const rows = r.int(8, 30);
  const people = Array.from({ length: rows }, (_, i) => (i === 0 ? c.p : persona(r, c.p.zh)));
  const er = r.int(0, Math.min(rows - 1, 12));
  const ec = r.int(0, cols.length - 1);
  const ecol = cols[ec] ?? cols[0];
  const eq = people[er] ?? c.p;
  const ev = ecol ? ecol.g(eq) : { text: '', kind: 'text' as Kind };
  const typing = r.chance(0.6);
  const shownEdit = typing ? halfOf(r, ev.text) : ev.text;
  // formula bar
  c.add(`${String.fromCharCode(65 + ec)}${er + 2}`, 12, y, f, 'text');
  c.add('fx', 80, y, f, 'text');
  if (shownEdit) c.add(shownEdit, 110, y, f, ev.kind);
  y += rh + 8;
  let x = rowNumW;
  cols.forEach((col, i) => {
    c.add(String.fromCharCode(65 + i), x + (col.w * unit) / 2 - 4, y, f, 'text');
    x += col.w * unit;
  });
  y += rh;
  x = rowNumW;
  c.add('1', 14, y, f, 'text');
  for (const col of cols) {
    c.add(fitText(col.h, f, col.w * unit - 10), x + 5, y, f, 'label');
    x += col.w * unit;
  }
  y += rh;
  for (let i = 0; i < rows; i++) {
    c.add(String(i + 2), 14, y, f, 'text');
    x = rowNumW;
    cols.forEach((col, j) => {
      const q = people[i] ?? c.p;
      const o = i === er && j === ec ? { text: shownEdit + (typing && r.chance(0.5) ? '|' : ''), kind: ev.kind } : col.g(q);
      if (o.text) c.addFit(o.text, col.w * unit - 10, x + 5, y, f, o.kind, {}, i === er && j === ec);
      x += col.w * unit;
    });
    if (i === er && r.chance(0.3) && ev.kind !== 'input_value') {
      const tipX = rowNumW + cols.slice(0, ec).reduce((s2, q) => s2 + q.w * unit, 0);
      const m = c.mark();
      const tip = c.zh ? `「${shownEdit}」格式不符` : `"${shownEdit}" is not valid for this column`;
      c.add(tip, tipX + 5, y + rh + 4, f, ev.kind, { inline: true });
      c.ov(m, { x: tipX, y: y + rh, w: textWidth(tip, f) + 12, h: rh + 4 });
    }
    y += rh;
  }
  c.add(c.t(['客戶名單', '工作表1', '已停用'], ['Customers', 'Sheet1', 'Archive']), rowNumW, Math.max(y + 10, c.H - rh - 6), f, 'text');
}

function L_preferences(c: Ctx): void {
  const r = c.r;
  const app = c.L(['雲杉生活', '若水筆記', '晨光行事曆'], ['Brightnest', 'Quillary Notes', 'Tallyday']);
  const top = head(c, app);
  const { main: a } = shell(c, top, { nav: c.zh ? ['一般', '通知', '外觀', '語言與地區', '進階'] : ['General', 'Notifications', 'Appearance', 'Language & region', 'Advanced'], maxW: r.int(560, 1000) });
  let y = title(c, c.t(['偏好設定', '一般設定', '語言與地區'], ['Preferences', 'General settings', 'Language & region']), a.x, a.y, 4);
  if (r.chance(0.5)) y = line(c, c.zh ? `登入帳號：${c.p.email}` : `Signed in as ${c.p.email}`, a.x, y, 'email', { inline: true });
  const fs = jitter(r, ['language', 'timezone']).map((k) => fld(c, k));
  const extra = [
    { zl: ['日期格式', '日期顯示'], el: ['Date format', 'Dates'], o: c.zh ? ['YYYY/MM/DD', 'MM/DD/YYYY', '民國年'] : ['MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD'] },
    { zl: ['幣別', '預設幣別'], el: ['Currency', 'Default currency'], o: ['TWD', 'USD', 'JPY', 'EUR'] },
    { zl: ['主題', '外觀'], el: ['Theme', 'Appearance'], o: c.zh ? ['淺色', '深色', '跟隨系統'] : ['Light', 'Dark', 'System'] },
    { zl: ['每週起始日', '週開始於'], el: ['Week starts on', 'First day of week'], o: c.zh ? ['星期日', '星期一'] : ['Sunday', 'Monday'] },
    { zl: ['預設首頁', '開啟時顯示'], el: ['Start page', 'Open on launch'], o: c.zh ? ['收件匣', '今日', '上次頁面'] : ['Inbox', 'Today', 'Last page'] },
  ];
  for (const e of sample(r, extra, r.int(2, 5))) {
    const v = r.pick(e.o);
    fs.push({ key: 'pref', label: c.t(e.zl, e.el), value: v, kind: 'text', ph: c.t('請選擇', 'Select'), opts: e.o });
  }
  y = grid(c, fs, a.x, y, a.w, mkSty(c, ['left', 'top', 'floating']), { cols: autoCols(c, a.w, 2), k: r.int(fs.length - 1, fs.length) });
  y = section(c, c.t(['通知', '電子郵件通知'], ['Notifications', 'Email notifications']), a.x, y);
  const f = c.font(-1);
  for (const t of sample(r, c.zh ? ['新留言', '每週摘要', '活動與優惠', '安全性提醒', '提醒事項'] : ['New comments', 'Weekly digest', 'Product updates', 'Security alerts', 'Reminders'], r.int(2, 5))) {
    c.add(t, a.x, y, f, 'text');
    c.addR(r.chance(0.5) ? c.t('開啟', 'On') : c.t('關閉', 'Off'), a.x + a.w, y, f, 'text');
    y += Math.round(f * 1.2) + r.int(12, 22);
  }
  buttons(c, [c.t(['儲存設定', '套用'], ['Save preferences', 'Apply'])], a.x, y, a.w);
}

function L_signinOtp(c: Ctx): void {
  const r = c.r;
  const app = c.L(['築光銀行', '雲杉生活', '樂匯會員'], ['Tidewren Bank', 'Brightnest', 'Pebbleloom']);
  const top = head(c, app);
  const { main: a } = shell(c, top, { maxW: r.int(340, 520) });
  const mode = r.int(0, 2);
  let y = a.y + r.int(0, 60);
  if (mode === 0) {
    y = title(c, c.t(['登入', '歡迎回來', '會員登入'], ['Sign in', 'Welcome back', 'Log in to your account']), a.x, y);
    const fs = [r.chance(0.5) ? fld(c, 'email') : fld(c, 'username'), fld(c, 'password')];
    y = grid(c, fs, a.x, y, a.w, mkSty(c), { k: r.int(0, 2) });
    y = checkbox(c, c.t(['記住我', '保持登入'], ['Remember me', 'Keep me signed in']), a.x, y, a.w);
    y = buttons(c, [c.t(['登入'], ['Sign in', 'Log in'])], a.x, y, a.w);
    para(c, c.t(['忘記密碼？　還沒有帳號？立即註冊', '忘記帳號或密碼'], ['Forgot password? · Create an account', 'Trouble signing in?']), a.x, y, a.w);
    return;
  }
  y = title(c, c.t(['輸入驗證碼', '兩步驟驗證', '安全驗證'], ['Enter verification code', 'Two-step verification', 'Check your phone']), a.x, y);
  const target = r.chance(0.5) ? (c.p.zh ? maskMiddle(localDigits(c.p.phone), 4, 3) : `•••-•••-${localDigits(c.p.phone).slice(-4)}`) : c.p.phone;
  const isEmail = r.chance(0.35);
  y = line(c, isEmail ? (c.zh ? `驗證碼已寄至 ${c.p.email}` : `We emailed a code to ${c.p.email}`) : c.zh ? `我們已傳送簡訊驗證碼至 ${target}` : `Enter the 6-digit code sent to ${target}`, a.x, y, isEmail ? 'email' : 'phone', { inline: true });
  const f = clamp(c.font(6), 16, 28);
  const n = 6;
  const typed = r.int(0, n);
  const bw = Math.min(56, Math.floor((a.w - 10 * (n - 1)) / n));
  const masked = r.chance(0.3);
  for (let i = 0; i < n; i++) {
    if (i < typed) c.add(masked ? '•' : String(r.int(0, 9)), a.x + i * (bw + 10) + bw / 2 - f * 0.28, y + 10, f, 'password');
  }
  y += f * 1.2 + 34;
  y = line(c, c.zh ? `重新傳送（${String(r.int(0, 1)).padStart(2, '0')}:${String(r.int(0, 59)).padStart(2, '0')}）` : `Resend code in 0:${String(r.int(0, 59)).padStart(2, '0')}`, a.x, y, 'text');
  if (mode === 2) {
    y = para(c, c.t(['無法收到簡訊？改用備用碼', '使用備用驗證碼'], ["Can't get a code? Use a backup code", 'Use a recovery code']), a.x, y, a.w);
    y = grid(c, [{ key: 'backup', label: c.t(['備用碼', '復原碼'], ['Backup code', 'Recovery code']), value: `${r.digits(4)}-${r.digits(4)}`, kind: 'password', ph: 'XXXX-XXXX', mal: `${r.digits(4)}-${r.digits(3)}` }], a.x, y, a.w, mkSty(c), { k: 0 });
  }
  buttons(c, [c.t(['驗證', '確認'], ['Verify', 'Continue'])], a.x, y, a.w);
}

function L_productAdmin(c: Ctx): void {
  const r = c.r;
  const app = c.L(['米粒商家中心', '禾日後台'], ['Bramblecart Seller Hub', 'Velloria Admin']);
  const top = head(c, app);
  const { main: a, side } = shell(c, top, { side: true, maxW: r.int(560, 1000) });
  let y = title(c, c.t(['編輯商品', '新增商品', '商品資訊'], ['Edit product', 'Add product', 'Product details']), a.x, a.y, 4);
  const item = c.zh ? r.pick(ITEMS_ZH) : r.pick(ITEMS_EN);
  const mkF = (zl: string[], el: string[], v: string, kind: Kind, extra: Partial<FieldInst> = {}): FieldInst => ({ key: 'prod', label: c.t(zl, el), value: v, kind, ph: c.t('請輸入', 'Enter value'), ...extra });
  const price = c.zh ? r.int(9, 300) * 10 : r.int(499, 9999) / 100;
  const fs: FieldInst[] = [
    mkF(['商品名稱', '品名'], ['Product name', 'Title'], item, 'text', { wide: true }),
    mkF(['商品編號', '貨號', 'SKU'], ['SKU', 'Item code', 'Product code'], `${U(r, 3)}-${r.digits(5)}`, 'text'),
    mkF(['售價', '定價', '價格'], ['Price', 'List price', 'Retail price'], c.zh ? withCommas(price) : withCommas(price, 2), 'other_amount'),
    mkF(['特價', '促銷價'], ['Sale price', 'Compare-at price'], c.zh ? withCommas(Math.round(price * 0.8)) : withCommas(price * 0.8, 2), 'other_amount'),
    mkF(['成本', '進貨成本'], ['Cost per item', 'Unit cost'], c.zh ? withCommas(Math.round(price * 0.45)) : withCommas(price * 0.45, 2), 'other_amount'),
    mkF(['庫存數量', '庫存', '可售數量'], ['Quantity', 'Stock', 'Inventory'], String(r.int(0, 900)), 'text'),
    mkF(['重量', '商品重量'], ['Weight', 'Shipping weight'], c.zh ? `${r.int(100, 2500)} g` : `${(r.int(1, 90) / 10).toFixed(1)} lb`, 'text'),
    mkF(['分類', '商品類別'], ['Category', 'Collection'], c.L(['居家生活', '廚房用品', '3C 配件'], ['Home', 'Kitchen', 'Accessories']), 'text', { opts: c.zh ? ['居家生活', '廚房用品', '3C 配件', '服飾'] : ['Home', 'Kitchen', 'Accessories', 'Apparel'] }),
    mkF(['標籤'], ['Tags'], '', 'text', { wide: true, chips: sample(r, c.zh ? ['新品', '熱銷', '限量', '環保'] : ['New', 'Bestseller', 'Limited', 'Eco'], r.int(1, 3)) }),
    mkF(['商品描述', '說明'], ['Description', 'Details'], c.L(['質感霧面設計，適合日常使用，可放入洗碗機。', '輕巧耐用，附收納袋。'], ['Matte finish, dishwasher safe, everyday favorite.', 'Lightweight and durable. Comes with a pouch.']), 'text', { wide: true, ml: true }),
  ];
  const pick = fs.filter((_, i) => i < 3 || r.chance(0.7));
  y = grid(c, pick, a.x, y, a.w, mkSty(c), { cols: autoCols(c, a.w, 3), k: r.chance(0.5) ? pick.length : r.int(0, pick.length) });
  buttons(c, [c.t(['捨棄'], ['Discard']), c.t(['儲存商品', '發佈'], ['Save', 'Publish'])], a.x, y, a.w);
  const sa = side ?? { x: a.x, y: y + 60, w: a.w };
  const f = c.font(-1);
  let sy = section(c, c.t(['商品狀態', '銷售資訊'], ['Status', 'Sales']), sa.x, sa.y);
  sy = line(c, c.t(['上架中', '草稿', '已下架'], ['Active', 'Draft', 'Archived']), sa.x, sy, 'text');
  sy = amtRow(c, c.t(['近 30 天銷售額', '本月營收'], ['Sales (30 days)', 'Revenue this month']), c.money(r.int(1000, 900000)), 'other_amount', sa.x, sy, sa.w, f);
  sy = amtRow(c, c.t(['已售出', '銷售數量'], ['Units sold', 'Orders']), String(r.int(0, 3000)), 'text', sa.x, sy, sa.w, f);
  if (r.chance(0.6)) line(c, c.zh ? `最後編輯：${c.p.name}・${zhDate(r, 2026, 2026)}` : `Last edited by ${c.p.name} · ${usDate(r, 2026, 2026)}`, sa.x, sy, 'pii_value', { inline: true });
}

function L_flightSearch(c: Ctx): void {
  const r = c.r;
  const app = c.L(['遠帆旅行', '島嶼假期', '雲帆航空'], ['Tidewren Travel', 'Farway Trips', 'Skylark Air']);
  const top = head(c, app, c.zh ? ['機票', '訂房', '自由行', '我的訂單'] : ['Flights', 'Hotels', 'Packages', 'My trips']);
  const { main: a } = shell(c, top, { maxW: r.int(600, 1200) });
  let y = title(c, c.t(['搜尋機票', '找便宜機票', '去哪裡玩？'], ['Search flights', 'Find cheap flights', 'Where to next?']), a.x, a.y, 5);
  const ap = c.zh ? ['臺北 (TPE)', '高雄 (KHH)', '東京成田 (NRT)', '大阪關西 (KIX)', '首爾仁川 (ICN)', '曼谷 (BKK)', '新加坡 (SIN)'] : ['San Francisco (SFO)', 'Seattle (SEA)', 'Taipei (TPE)', 'Tokyo Narita (NRT)', 'Vancouver (YVR)', 'Honolulu (HNL)'];
  const mk = (zl: string[], el: string[], v: string, opts?: string[]): FieldInst => {
    const fi: FieldInst = { key: 'q', label: c.t(zl, el), value: v, kind: 'text', ph: c.t(['城市或機場', '請選擇'], ['City or airport', 'Select']) };
    if (opts) fi.sug = opts.map((t) => ({ text: t, kind: 'text' as Kind }));
    return fi;
  };
  const [o, d] = sample(r, ap, 2);
  const fs = [
    mk(['出發地', '從'], ['From', 'Leaving from'], o ?? '', ap),
    mk(['目的地', '到'], ['To', 'Going to'], d ?? '', ap),
    mk(['去程日期', '出發日'], ['Depart', 'Departure date'], c.zh ? zhDate(r, 2027, 2027) : usDate(r, 2027, 2027)),
    mk(['回程日期', '回程'], ['Return', 'Return date'], c.zh ? zhDate(r, 2027, 2027) : usDate(r, 2027, 2027)),
    mk(['旅客人數', '人數'], ['Travelers', 'Passengers'], c.zh ? `${r.int(1, 4)} 位成人${r.chance(0.3) ? `、${r.int(1, 2)} 位兒童` : ''}` : `${r.int(1, 4)} adult${r.chance(0.3) ? ', 1 child' : ''}`),
    mk(['艙等', '座艙'], ['Cabin', 'Class'], c.L(['經濟艙', '豪華經濟艙', '商務艙'], ['Economy', 'Premium economy', 'Business'])),
  ];
  y = grid(c, fs, a.x, y, a.w, mkSty(c, ['top', 'floating', 'none']), { cols: autoCols(c, a.w, 3), k: r.int(1, fs.length) });
  y = buttons(c, [c.t(['搜尋', '搜尋航班'], ['Search', 'Search flights'])], a.x, y, a.w);
  y = section(c, c.t(['最低票價日曆', '熱門航線'], ['Lowest fares', 'Popular routes']), a.x, y);
  const f = c.font(-2);
  const n = a.w > 700 ? 7 : 3;
  const cw = a.w / n;
  for (let i = 0; i < n; i++) {
    c.add(fitText(c.zh ? `${r.int(1, 12)}/${r.int(1, 28)}` : `${r.pick(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])} ${r.int(1, 28)}`, f, cw - 8), a.x + i * cw, y, f, 'text');
    c.addFit(c.money(c.zh ? r.int(30, 250) * 100 : r.int(120, 1400), 0), cw - 8, a.x + i * cw, y + Math.round(f * 1.2) + 6, f, 'other_amount');
  }
}

function L_mobileSignup(c: Ctx): void {
  const r = c.r;
  const W = c.W;
  const app = c.L(['樂匯', '小樹點點', '晨光購', '拾光'], ['Pebbleloom', 'Mossgate', 'Brightnest', 'Hollyhock']);
  const sf = 14;
  c.add(`${r.int(7, 23)}:${String(r.int(0, 59)).padStart(2, '0')}`, 24, 14, sf, 'text');
  c.icon(W - 40, 16, 22, 12);
  let y = 54;
  c.add('‹', 16, y, 22, 'text');
  c.add(app, W / 2 - textWidth(app, 17) / 2, y + 2, 17, 'text');
  y += 44;
  const steps = c.zh ? ['帳號', '個人資料', '驗證'] : ['Account', 'Profile', 'Verify'];
  const act = r.int(0, 2);
  y = stepper(c, steps, act, 20, y, W - 40);
  y = title(c, act === 0 ? c.t(['建立帳號', '註冊'], ['Create account', 'Sign up']) : act === 1 ? c.t(['填寫個人資料', '關於你'], ['About you', 'Your details']) : c.t(['驗證手機', '確認聯絡方式'], ['Verify your phone', 'Confirm contact']), 20, y, 4);
  const keys = act === 0 ? ['email', 'password', ...(r.chance(0.5) ? ['password2'] : [])] : act === 1 ? jitter(r, ['fullName', 'bday', 'gender', 'mobile', 'address']).slice(0, r.int(3, 5)) : ['mobile', 'captcha'];
  const fs = keys.map((k) => fld(c, k));
  const k = r.int(0, fs.length - 1);
  y = grid(c, fs, 20, y, W - 40, mkSty(c, ['floating', 'floating', 'top', 'none']), { k });
  y = buttons(c, [c.t(['下一步', '繼續'], ['Next', 'Continue'])], 20, y, W - 40);
  if (r.chance(0.65)) {
    // on-screen keyboard covering the lower part of the screen
    c.noScroll = true;
    const kh = Math.round(c.H * r.pick([0.34, 0.38, 0.4]));
    const ky = c.H - kh;
    const m = c.mark();
    const kf = r.int(16, 21);
    const focus = fs[k];
    const sug: Opt[] = focus && focus.kind === 'email' ? [{ text: c.p.email, kind: 'email' }] : focus && focus.kind === 'phone' ? [{ text: c.p.phone, kind: 'phone' }] : focus && focus.kind === 'pii_value' && focus.key === 'fullName' ? [{ text: c.p.name, kind: 'pii_value' }] : c.zh ? [{ text: '的', kind: 'text' }, { text: '我', kind: 'text' }, { text: '是', kind: 'text' }] : [{ text: 'the', kind: 'text' }, { text: 'I', kind: 'text' }, { text: 'and', kind: 'text' }];
    let sx = 16;
    for (const sg of sug) {
      const b = c.add(sg.text, sx, ky + 10, 15, sg.kind);
      sx += (b?.rect.w ?? 30) + 36;
    }
    const rows = c.zh && r.chance(0.6) ? ['ㄅㄉˇˋㄓˊ˙ㄚㄞㄢ', 'ㄆㄊㄍㄐㄔㄗㄧㄛㄟㄣ', 'ㄇㄋㄎㄑㄕㄘㄨㄜㄠㄤ'] : ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
    let ry = ky + 50;
    for (const row of rows) {
      const ks = Array.from(row);
      const kw = (W - 12) / Math.max(10, ks.length);
      const off = (W - kw * ks.length) / 2;
      ks.forEach((ch, i) => c.add(ch, off + i * kw + kw / 2 - kf * 0.3, ry, kf, 'text'));
      ry += Math.round(kh / 5);
    }
    c.add('123', 14, ry, 15, 'text');
    c.add(c.t(['空白', 'space'], ['space']), W / 2 - 24, ry, 15, 'text');
    c.add(c.t(['完成', '換行'], ['return', 'done']), W - 70, ry, 15, 'text');
    c.ov(m, { x: 0, y: ky, w: W, h: kh });
  }
}

function L_event(c: Ctx): void {
  const r = c.r;
  const app = c.L(['跑跑報名網', '河濱運動協會', '晴川活動通'], ['Racewell', 'Lakemont Run Club', 'Tallyday Events']);
  const top = head(c, app);
  const { main: a, side } = shell(c, top, { side: true, maxW: r.int(560, 1000) });
  let y = title(c, c.L(['2027 河濱半程馬拉松', '山城鐵人兩項挑戰賽', '春季親子健走'], ['2027 Riverside Half Marathon', 'Ridgeback Duathlon', 'Spring Family Fun Run']), a.x, a.y, 5);
  y = section(c, c.t(['選擇組別', '報名組別'], ['Choose your race', 'Category']), a.x, y);
  const f = c.font(-1);
  for (const [n, p] of sample(r, (c.zh ? [['半程馬拉松 21K', 1200], ['10K 挑戰組', 900], ['5K 健跑組', 600], ['親子組', 1500]] : [['Half marathon 21K', 85], ['10K', 55], ['5K fun run', 35], ['Kids dash', 15]]) as [string, number][], r.int(2, 4))) {
    c.icon(a.x, y + 2, f);
    c.add(n, a.x + f + 10, y, f, 'text');
    c.addR(c.money(p, 0), a.x + a.w, y, f, 'other_amount');
    y += Math.round(f * 1.2) + 14;
  }
  y = section(c, c.t(['參賽者資料', '選手資料'], ['Participant', 'Runner details']), a.x, y);
  const keys = ['fullName', 'idNo', 'bday', 'gender', 'mobile', 'email', 'shirt', 'blood', 'address'].filter((k) => k === 'fullName' || r.chance(0.75));
  const s = mkSty(c);
  const cols = autoCols(c, a.w);
  y = grid(c, keys.map((k) => fld(c, k, k === 'address' ? { wide: true } : {})), a.x, y, a.w, s, { cols });
  y = section(c, c.t(['緊急聯絡人'], ['Emergency contact']), a.x, y);
  y = grid(c, [fld(c, 'emName'), fld(c, 'relation'), fld(c, 'emPhone')], a.x, y, a.w, s, { cols });
  y = checkbox(c, c.t(['本人已詳閱並同意參賽切結書', '我同意主辦單位為我投保公共意外險'], ['I accept the participant waiver', 'I agree to the event rules']), a.x, y, a.w);
  y = buttons(c, [c.t(['前往付款', '確認報名'], ['Proceed to payment', 'Register'])], a.x, y, a.w);
  const sa = side ?? { x: a.x, y, w: a.w };
  let sy = section(c, c.t(['報名費用', '費用'], ['Registration', 'Order']), sa.x, sa.y);
  sy = amtRow(c, c.t(['報名費'], ['Entry fee']), c.money(c.zh ? 1200 : 85, 0), 'other_amount', sa.x, sy, sa.w, f);
  if (r.chance(0.5)) sy = amtRow(c, c.t(['加購紀念毛巾', '完賽獎牌刻字'], ['Finisher towel', 'Medal engraving']), c.money(c.zh ? 250 : 12, 0), 'other_amount', sa.x, sy, sa.w, f);
  sy = amtRow(c, c.t(['手續費'], ['Processing fee']), c.money(c.zh ? 30 : 4.5), 'other_amount', sa.x, sy, sa.w, f);
  line(c, fitText(c.zh ? `活動日期：${zhDate(r, 2027, 2027)}　集合 05:30` : `Race day: ${usDate(r, 2027, 2027)} · Start 6:30 AM`, c.fmax, sa.w), sa.x, sy, 'text');
}

function L_parking(c: Ctx): void {
  const r = c.r;
  const app = c.L(['松濤社區管委會', '翠峰大樓住戶服務', '海灣縣停車管理處'], ['Cedar Court HOA', 'Harbor County Parking', 'Linden Towers Residents']);
  const top = head(c, app);
  const { main: a } = shell(c, top, { maxW: r.int(520, 980) });
  let y = title(c, c.t(['車位／停車證申請', '住戶車輛登記', '月租車位申請'], ['Parking permit application', 'Register a vehicle', 'Monthly parking request']), a.x, a.y, 4);
  const s = mkSty(c);
  const cols = autoCols(c, a.w);
  y = section(c, c.t(['車輛資訊', '登記車輛'], ['Vehicle', 'Vehicle information']), a.x, y);
  y = grid(c, [fld(c, 'plate'), fld(c, 'vehicleModel'), fld(c, 'color')].filter((_, i) => i === 0 || r.chance(0.8)), a.x, y, a.w, s, { cols });
  if (r.chance(0.4)) {
    y = section(c, c.t(['第二輛車（選填）'], ['Second vehicle (optional)']), a.x, y);
    y = grid(c, [fld(c, 'plate', { value: persona(r, c.p.zh).plate })], a.x, y, a.w, s, { cols, k: r.int(0, 1) });
  }
  y = section(c, c.t(['申請人', '車主資料'], ['Applicant', 'Owner']), a.x, y);
  const keys = ['fullName', 'unitNo', 'mobile', ...some(r, ['idNo', 'email', 'household', 'address', 'period'], 0.5)];
  y = grid(c, keys.map((k) => fld(c, k, k === 'address' ? { wide: true } : {})), a.x, y, a.w, s, { cols });
  const f = c.font(-1);
  y = amtRow(c, c.t(['月租費', '每月費用', '登記費'], ['Monthly fee', 'Permit fee', 'Fee']), c.money(c.zh ? r.pick([800, 1500, 1800, 2500]) : r.pick([35, 60, 120])), 'other_amount', a.x, y, Math.min(a.w, 420), f);
  if (r.chance(0.5)) y = amtRow(c, c.t(['保證金', '押金'], ['Deposit', 'Key fob deposit']), c.money(c.zh ? 1000 : 25), 'other_amount', a.x, y, Math.min(a.w, 420), f);
  buttons(c, [c.t(['送出申請'], ['Submit'])], a.x, y, a.w);
}

function L_hotel(c: Ctx): void {
  const r = c.r;
  const app = c.L(['島嶼假期 訂房', '晴園旅店', '霧峰溫泉會館'], ['Farway Stays', 'Wrenhaven Hotels', 'Sorrel Inn']);
  const top = head(c, app);
  const { main: a, side } = shell(c, top, { side: true, maxW: r.int(560, 1000) });
  let y = stepper(c, c.zh ? ['選擇房型', '旅客資料', '付款'] : ['Room', 'Guest details', 'Payment'], 1, a.x, a.y, a.w);
  y = title(c, c.t(['填寫住客資料', '入住旅客資訊', '旅客資料'], ['Guest details', 'Who is checking in?', 'Your information']), a.x, y, 3);
  const s = mkSty(c);
  const fs = [fld(c, 'family'), fld(c, 'given'), fld(c, 'email', { wide: r.chance(0.5) }), fld(c, 'mobile'), ...(r.chance(0.6) ? [fld(c, 'country')] : []), ...(r.chance(0.5) ? [fld(c, 'memberNo')] : []), fld(c, 'arrival'), fld(c, 'note', { wide: true })];
  y = grid(c, fs, a.x, y, a.w, s, { cols: autoCols(c, a.w, 2) });
  y = checkbox(c, c.t(['我是幫其他人訂房', '寄送優惠資訊給我'], ["I'm booking for someone else", 'Send me deals and offers']), a.x, y, a.w);
  y = buttons(c, [c.t(['下一步：付款', '完成預訂'], ['Next: payment', 'Complete booking'])], a.x, y, a.w);
  const sa = side ?? { x: a.x, y, w: a.w };
  const f = c.font(-1);
  let sy = section(c, c.L(['晴園旅店 · 標準雙人房', '霧峰溫泉會館 · 和室四人房'], ['Wrenhaven Downtown · King room', 'Sorrel Inn · Twin room']), sa.x, sa.y);
  const nights = r.int(1, 5);
  sy = line(c, c.zh ? `${zhDate(r, 2027, 2027)} 入住 · ${nights} 晚` : `${usDate(r, 2027, 2027)} · ${nights} night${nights > 1 ? 's' : ''}`, sa.x, sy, 'text');
  const per = c.zh ? r.int(18, 90) * 100 : r.int(89, 420);
  sy = amtRow(c, c.zh ? `每晚 × ${nights}` : `${c.money(per)} × ${nights} nights`, c.money(per * nights), 'other_amount', sa.x, sy, sa.w, f);
  const tax = Math.round(per * nights * 0.1);
  sy = amtRow(c, c.t(['稅金與服務費', '服務費 10%'], ['Taxes & fees', 'Service charge']), c.money(tax), 'other_amount', sa.x, sy, sa.w, f);
  sy = amtRow(c, c.t(['總計'], ['Total']), c.money(per * nights + tax), 'other_amount', sa.x, sy, sa.w, clamp(f + 2, 11, 28));
  if (r.chance(0.5)) amtRow(c, c.t(['可用點數', '會員點數餘額'], ['Points balance', 'Available rewards']), withCommas(r.int(100, 40000)), 'balance_labeled', sa.x, sy + 8, sa.w, f);
}

function L_support(c: Ctx): void {
  const r = c.r;
  const app = c.L(['禾日選物 客服中心', '雲杉生活 幫助中心'], ['Velloria Help Center', 'Brightnest Support']);
  const top = head(c, app);
  const { main: a, side } = shell(c, top, { side: true, maxW: r.int(520, 900) });
  let y = title(c, c.t(['聯絡我們', '問題回報', '客服表單'], ['Contact us', 'Submit a request', 'How can we help?']), a.x, a.y, 4);
  const keys = ['fullName', 'email', ...some(r, ['mobile', 'orderNo'], 0.6), 'topic', 'message'];
  y = grid(c, keys.map((k) => fld(c, k, k === 'message' ? { wide: true } : {})), a.x, y, a.w, mkSty(c), { cols: autoCols(c, a.w, 2) });
  if (r.chance(0.5)) {
    y = section(c, c.t(['附件'], ['Attachments']), a.x, y);
    y = chipsRow(c, [`IMG_${r.digits(4)}.jpg`, `screenshot_${r.digits(3)}.png`].slice(0, r.int(1, 2)), 'text', a.x, y, a.w, c.font(-2)) + y + 6;
  }
  y = buttons(c, [c.t(['送出', '提交問題'], ['Send', 'Submit request'])], a.x, y, a.w);
  const sa = side ?? { x: a.x, y, w: a.w };
  let sy = section(c, c.t(['其他聯絡方式'], ['Other ways to reach us']), sa.x, sa.y);
  sy = line(c, c.zh ? `客服專線 0800-${r.digits(3)}-${r.digits(3)}` : `Toll-free 1-800-555-01${r.digits(2)}`, sa.x, sy, 'text');
  sy = line(c, c.t(['服務時間：週一至週五 09:00–18:00'], ['Mon–Fri, 9 AM – 6 PM']), sa.x, sy, 'text');
  if (r.chance(0.6)) {
    sy = section(c, c.t(['最近訂單'], ['Recent orders']), sa.x, sy);
    const f = c.font(-2);
    for (let i = 0; i < r.int(1, 3); i++) {
      c.add(c.zh ? `#${r.digits(8)}` : `#${U(r, 2)}${r.digits(6)}`, sa.x, sy, f, 'text');
      c.addR(c.money(r.int(100, 9000)), sa.x + sa.w, sy, f, 'other_amount');
      sy += Math.round(f * 1.2) + 12;
    }
  }
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------
type FrameClass = 'any' | 'desk' | 'phone';
interface LayoutDef { name: string; pii: boolean; frames: FrameClass; fn: (c: Ctx) => void }

const LAYOUTS: readonly LayoutDef[] = [
  { name: 'z2_signup_account', pii: true, frames: 'any', fn: L_signup },
  { name: 'z2_kyc_identity', pii: true, frames: 'any', fn: L_kycIdentity },
  { name: 'z2_kyc_financial', pii: true, frames: 'any', fn: L_kycFinancial },
  { name: 'z2_checkout_shipping', pii: true, frames: 'any', fn: L_checkoutShipping },
  { name: 'z2_checkout_payment', pii: true, frames: 'any', fn: L_checkoutPayment },
  { name: 'z2_checkout_review', pii: true, frames: 'any', fn: L_checkoutReview },
  { name: 'z2_profile_edit', pii: true, frames: 'any', fn: L_profileEdit },
  { name: 'z2_address_book', pii: true, frames: 'any', fn: L_addressBook },
  { name: 'z2_insurance_application', pii: true, frames: 'any', fn: L_insurance },
  { name: 'z2_loan_application', pii: true, frames: 'any', fn: L_loan },
  { name: 'z2_clinic_registration', pii: true, frames: 'any', fn: L_clinic },
  { name: 'z2_school_enrollment', pii: true, frames: 'any', fn: L_school },
  { name: 'z2_travel_passenger', pii: true, frames: 'any', fn: L_travel },
  { name: 'z2_job_application', pii: true, frames: 'any', fn: L_job },
  { name: 'z2_gov_eservice', pii: true, frames: 'any', fn: L_gov },
  { name: 'z2_admin_customer_dialog', pii: true, frames: 'desk', fn: L_adminDialog },
  { name: 'z2_customer_grid_edit', pii: true, frames: 'desk', fn: L_grid },
  { name: 'z2_mobile_signup_stepper', pii: true, frames: 'phone', fn: L_mobileSignup },
  { name: 'z2_event_registration', pii: true, frames: 'any', fn: L_event },
  { name: 'z2_parking_permit', pii: true, frames: 'any', fn: L_parking },
  { name: 'z2_hotel_guest_details', pii: true, frames: 'any', fn: L_hotel },
  { name: 'z2_contact_support_form', pii: true, frames: 'any', fn: L_support },
  { name: 'z2_preferences_settings', pii: false, frames: 'any', fn: L_preferences },
  { name: 'z2_signin_otp', pii: false, frames: 'any', fn: L_signinOtp },
  { name: 'z2_product_admin_edit', pii: false, frames: 'desk', fn: L_productAdmin },
  { name: 'z2_flight_search', pii: false, frames: 'any', fn: L_flightSearch },
];

const DESK: readonly (readonly [number, number])[] = [[1920, 1080], [1440, 900], [2560, 1440], [1280, 800], [1366, 768], [1536, 864], [1680, 1050]];
const TAB: readonly (readonly [number, number])[] = [[1024, 1366], [820, 1180], [1180, 820], [1366, 1024]];
const PHONE: readonly (readonly [number, number])[] = [[430, 932], [390, 844], [360, 800], [414, 896]];

function pickFrame(r: Rng, fc: FrameClass): readonly [number, number] {
  if (fc === 'phone') return r.pick(PHONE);
  if (fc === 'desk') return r.chance(0.85) ? r.pick(DESK) : r.pick([TAB[2], TAB[3]] as (readonly [number, number])[]);
  const x = r.next();
  return x < 0.68 ? r.pick(DESK) : x < 0.84 ? r.pick(TAB) : r.pick(PHONE);
}

// ---------------------------------------------------------------------------
// Post-processing: occlusion, scroll half-boxes, frame clipping, OCR noise
// ---------------------------------------------------------------------------
const overlap = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

const CONFUSE: Record<string, string[]> = { I: ['l', '1'], l: ['I', '1'], '1': ['l', 'I'], O: ['0'], '0': ['O'], o: ['0'], S: ['5'], '5': ['S'], B: ['8'], '8': ['B'] };
function confuse(r: Rng, s: string): string {
  const ch = Array.from(s);
  const idx = ch.map((x, i) => (CONFUSE[x] ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return s;
  for (const i of sample(r, idx, r.int(1, Math.min(2, idx.length)))) {
    const alts = CONFUSE[ch[i] as string];
    if (alts) ch[i] = r.pick(alts);
  }
  return ch.join('');
}

function finalize(c: Ctx, id: string, layout: string, locale: string, noise: { scroll: boolean; confuse: boolean; ocr: boolean }): Scene {
  const r = c.r;
  const W = c.W;
  const H = c.H;
  let boxes = c.b.boxes;
  let icons = c.b.icons;
  // 1. occlusion by overlays (dropdowns, dialogs, keyboards)
  if (c.overlays.length) {
    boxes = boxes.filter((b, i) => !c.overlays.some((o) => (i < o.from || i >= o.to) && overlap(b.rect, o.rect)));
    icons = icons.filter((ic, i) => !c.overlays.some((o) => (i < o.ifrom || i >= o.ito) && overlap(ic, o.rect)));
  }
  // 2. scroll offset so that a box is cut by the top (or bottom) frame edge
  if (noise.scroll && !c.noScroll && boxes.length > 8) {
    let dy = 0;
    const below = boxes.filter((b) => b.rect.y + b.rect.h * 0.5 > H && b.rect.y < H * 1.4);
    if (below.length && r.chance(0.4)) {
      const b = r.pick(below);
      dy = H - (b.rect.y + Math.round(b.rect.h * (0.3 + r.next() * 0.4)));
    } else {
      const cand = boxes.filter((b) => b.rect.y > H * 0.04 && b.rect.y < H * 0.45);
      if (cand.length) {
        const b = r.pick(cand);
        dy = -(b.rect.y + Math.round(b.rect.h * (0.3 + r.next() * 0.4)));
      }
    }
    if (dy < 0) {
      for (const b of boxes) b.rect.y += dy;
      for (const ic of icons) ic.y += dy;
    }
  }
  // 3. clip to frame (half-boxes at top/bottom edges; truncation at right edge)
  const kept: TextBox[] = [];
  for (const b of boxes) {
    const top = b.rect.y;
    const bot = b.rect.y + b.rect.h;
    if (bot <= 0 || top >= H) continue;
    if (top < 0 || bot > H) {
      const vis = Math.min(bot, H) - Math.max(top, 0);
      if (vis < 4) continue;
      const ch = Array.from(b.text);
      if (ch.length > 1) {
        const n = clamp(Math.round(ch.length * (0.35 + r.next() * 0.55)), 1, ch.length);
        const tr = c.b.truth[b.id];
        const keepEnd = tr?.inline ? true : r.chance(0.5);
        const t = keepEnd ? ch.slice(ch.length - n).join('') : ch.slice(0, n).join('');
        const nw = textWidth(t, b.fontPx);
        if (keepEnd) b.rect.x += Math.max(0, b.rect.w - nw);
        b.rect.w = nw;
        if (t !== b.text && tr && valueKind(tr.kind)) tr.fragment = true;
        b.text = t;
      }
      b.rect.y = Math.max(top, 0);
      b.rect.h = vis;
      b.confidence = Math.max(0.4, Math.round((b.confidence - 0.25) * 1000) / 1000);
    }
    if (b.rect.x < 0) b.rect.x = 0;
    if (b.rect.x + b.rect.w > W) {
      const t = fitText(b.text, b.fontPx, W - b.rect.x);
      if (!t.trim()) continue;
      const tr = c.b.truth[b.id];
      if (t !== b.text && tr && valueKind(tr.kind)) tr.fragment = true;
      b.text = t;
      b.rect.w = Math.min(textWidth(t, b.fontPx), W - b.rect.x);
    }
    if (b.rect.w <= 0 || b.rect.h <= 0 || !b.text.trim()) continue;
    kept.push(b);
  }
  const keptIcons: Rect[] = [];
  for (const ic of icons) {
    const y0 = Math.max(0, ic.y);
    const y1 = Math.min(H, ic.y + ic.h);
    const x0 = Math.max(0, ic.x);
    const x1 = Math.min(W, ic.x + ic.w);
    if (y1 - y0 >= 4 && x1 - x0 >= 4) keptIcons.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  // 4. OCR character confusion (labels and values) + fake.ts ocrNoise
  if (noise.confuse) {
    for (const b of kept) {
      if (!r.chance(0.18)) continue;
      const t = confuse(r, b.text);
      if (t !== b.text) {
        b.text = t;
        b.confidence = Math.max(0.45, Math.round((b.confidence - 0.12) * 1000) / 1000);
      }
    }
  }
  if (noise.ocr) ocrNoise(r, kept, 0.06);
  const truth: Record<string, Truth> = {};
  for (const b of kept) {
    const t = c.b.truth[b.id];
    if (t) truth[b.id] = t;
  }
  return {
    id, layout, split: 'dev', width: W, height: H,
    ctx: { frameWidth: W, frameHeight: H, locale },
    boxes: kept, truth, icons: keptIcons, isPiiForm: c.pii,
  };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------
export function generateTrainZ2(seed: number, count: number): Scene[] {
  const out: Scene[] = [];
  const off = new Rng((seed ^ 0x5a5a5a) >>> 0).int(0, LAYOUTS.length - 1);
  for (let i = 0; i < count; i++) {
    const L = LAYOUTS[(i + off) % LAYOUTS.length] as LayoutDef;
    const r = new Rng((Math.imul(seed + 0x3c6e, 0x9e3779b1) ^ Math.imul(i + 1, 0x85ebca6b)) >>> 0);
    const [W, H] = pickFrame(r, L.frames);
    const zh = r.chance(0.58);
    const mixed = zh && r.chance(0.2);
    const pzh = zh ? !r.chance(0.04) : r.chance(0.15);
    const p = persona(r, pzh);
    const id = `z2-${seed}-${i}-${L.name.slice(3)}`;
    const c = new Ctx(r, W, H, zh, mixed, L.pii, p, id);
    c.glue = r.chance(0.3) ? r.pick([0.25, 0.4, 0.6]) : 0;
    L.fn(c);
    out.push(finalize(c, id, L.name, zh ? 'zh-TW' : 'en-US', { scroll: r.chance(0.25), confuse: r.chance(0.3), ocr: r.chance(0.2) }));
  }
  return out;
}
