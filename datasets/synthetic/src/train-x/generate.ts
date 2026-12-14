/**
 * train-x 合成訓練資料：台灣日常生活服務（電信、水電瓦斯、保險、醫療／健保、政府 e 化服務、
 * 物流、外送叫車、學校、薪資、租屋、會員點數、鎖定畫面通知）。
 *
 * 只用合成假資料；所有品牌、商店、醫院、學校名稱都是虛構的。email 只用 example.com/.org/.net。
 * 標註依 datasets/synthetic/ANNOTATION-GUIDE.md；指引沒寫清楚的邊界情況，決定寫在 README.md。
 * 可重現：只用 fake.ts 的 Rng，不用 Math.random 或 Date。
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
  fakeMaskedCard,
  fakeName,
  fakeNameEn,
  fakeAddress,
  fakeBirthday,
  withCommas,
  fmtAmount,
  textWidth,
  ocrNoise,
  type AmountStyle,
} from '../fake.js';
import type { Rect, Scene, TextBox, Truth, TruthKind } from '../schema.js';

type Extra = Partial<Truth>;
type KV = [label: string, value: string, kind: TruthKind, extra?: Extra];
type Cell = [text: string, kind: TruthKind, extra?: Extra] | null;
type Col = [head: string, frac: number, align?: 'r'];
type KvMode = 'left' | 'above' | 'inline';
/** 表單欄位：value 為 null 時顯示 placeholder。 */
type FF = [label: string, value: string | null, kind: TruthKind, placeholder?: string];

const p2 = (n: number): string => String(n).padStart(2, '0');
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

const DESKTOP: [number, number][] = [[1920, 1080], [1920, 1080], [1440, 900], [2560, 1440], [1366, 768], [1536, 864]];
const MOBILE: [number, number][] = [[390, 844], [390, 844], [360, 800], [414, 896], [393, 852]];

// ---------- 虛構名稱 ----------
const TELCO = ['星河電信', '晨光行動', '島嶼通訊', '藍海電信'];
const BANKS = ['北辰商業銀行', '青松銀行', '東嶺銀行', '晴川儲蓄銀行'];
const BANK_BR = ['民生分行', '中山分行', '板橋分行', '西屯分行', '前鎮分行', '竹北分行'];
const INSURER = ['安禾人壽', '青松人壽', '晴川產物保險', '穩泰人壽'];
const INS_PRODUCT = ['安心住院醫療保險', '新終身壽險', '實支實付醫療附約', '意外傷害保險', '長期照顧終身保險', '重大傷病定期險', '旅平險'];
const HOSP = ['仁安醫院', '康和診所', '德心聯合醫院', '晨曦婦幼醫院', '松柏家醫診所', '青山眼科診所'];
const DEPT = ['家醫科', '內科', '耳鼻喉科', '皮膚科', '眼科', '骨科', '小兒科', '牙科', '復健科', '心臟內科', '新陳代謝科'];
const DRUGS = ['Acetaminophen 500mg', 'Amoxicillin 250mg', 'Loratadine 10mg', 'Omeprazole 20mg', 'Metformin 500mg', 'Ibuprofen 400mg', 'Cetirizine 10mg', 'Amlodipine 5mg', 'Famotidine 20mg'];
const DOSAGE = ['一天三次 飯後', '一天一次 睡前', '一天兩次 早晚', '需要時使用', '一天四次 飯後及睡前'];
const DIAG = ['急性上呼吸道感染', '過敏性鼻炎', '急性腸胃炎', '本態性高血壓', '第二型糖尿病', '腰椎扭傷', '急性結膜炎', '異位性皮膚炎', '齲齒'];
const CARRIERS = ['速達物流', '島內宅配', '快鴿快遞', '飛燕快遞'];
const STORES = ['全日超商', '好鄰居便利店', '街角超商'];
const STORE_BR = ['民生門市', '光復門市', '中華門市', '站前門市', '科園門市', '文化門市'];
const HUBS = ['桃園轉運中心', '台中物流中心', '高雄轉運站', '新竹營業所', '林口集貨場'];
const FOOD_APP = ['飽飽外送', '快食達'];
const REST = ['巷口牛肉麵', '晨光早午餐', '小林便當', '珍珠奶茶坊', '阿華滷味', '好食咖哩', '海港壽司', '老街豆花'];
const MENU: [string, number][] = [['招牌牛肉麵', 180], ['滷肉飯', 45], ['燙青菜', 40], ['珍珠奶茶 大杯', 60], ['雞腿便當', 110], ['鮭魚握壽司', 120], ['咖哩豬排飯', 150], ['花生豆花', 50], ['起司蛋餅', 45], ['美式咖啡', 70], ['炸雞翅 3 隻', 90], ['味噌湯', 30]];
const RIDE_APP = ['順路叫車', '城市快車'];
const LANDMARK = ['台北車站 東三門', '松山機場 第一航廈', '市政府捷運站 2號出口', '南港展覽館 1館', '高鐵台中站 5號出口', '巨蛋體育館', '大學醫院 急診入口', '市立美術館'];
const ROADS_PUB = ['民生東路', '松江路', '忠孝東路', '建國北路', '南京東路', '復興南路', '基隆路', '中山北路'];
const SCHOOL = ['國立北辰大學', '青嶺科技大學', '私立晨星大學'];
const UDEPT = ['資訊工程學系', '企業管理學系', '電機工程學系', '外國語文學系', '護理系', '財務金融學系'];
const COURSES = ['微積分（一）', '資料結構', '線性代數', '計算機概論', '英文寫作', '經濟學', '統計學', '作業系統', '演算法', '體育（三）', '通識：台灣史', '程式設計', '會計學', '組織行為'];
const COMPANY = ['昱辰精密股份有限公司', '和澄資訊股份有限公司', '青禾設計有限公司', '北辰物流股份有限公司', '晴光食品股份有限公司'];
const CODEPT = ['研發部', '業務部', '財務部', '人資部', '製造部', '資訊部'];
const COTITLE = ['工程師', '資深專員', '經理', '助理', '課長', '技術員'];
const RENTAL = ['安居租賃管理', '好住物業', '青松包租代管'];
const MEMBER = ['樂購會員', '綠葉藥妝', '小站咖啡', '家家生活百貨'];
const RELATION = ['配偶', '父', '母', '子', '女', '兄', '姊'];

// ---------- 假資料小工具 ----------
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
function up(r: Rng, n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += LETTERS[r.int(0, LETTERS.length - 1)];
  return s;
}
function money(r: Rng, lo: number, hi: number, step = 1): number {
  return r.int(Math.ceil(lo / step), Math.floor(hi / step)) * step;
}
function clock(r: Rng): string {
  return `${p2(r.int(6, 23))}:${p2(r.int(0, 59))}`;
}
function maskName(r: Rng, n: string): string {
  const m = r.pick(['*', '○', 'Ｏ']);
  return n.length <= 2 ? n[0] + m : n[0] + m + n.slice(2);
}
function maskMob(r: Rng): string {
  const d = '09' + r.digits(8);
  return r.pick([`${d.slice(0, 4)}-***-${d.slice(7)}`, `${d.slice(0, 4)}***${d.slice(7)}`, `09**-***-${d.slice(7)}`, `${d.slice(0, 4)}-${d.slice(4, 7)}-***`]);
}
function maskId(r: Rng): string {
  const id = fakeTwId(r);
  return r.pick([maskMiddle(id, 3, 3), maskMiddle(id, 4, 0), maskMiddle(id, 2, 4)]);
}
function maskAddr(r: Rng, a: string): string {
  return r.pick([a.slice(0, 6) + '****', a.replace(/\d+號/, '**號'), a.replace(/\d+(巷|號|樓)/g, '*$1')]);
}
function hotline(r: Rng): string {
  const a = r.digits(3);
  const b = r.digits(3);
  return r.pick([`0800-${a}-${b}`, `0800${a}${b}`, `0800 ${a} ${b}`, `0800-${a}${b}`]);
}
function plate(r: Rng): string {
  return r.pick([`${up(r, 3)}-${r.digits(4)}`, `${r.digits(4)}-${up(r, 2)}`, `${up(r, 2)}-${r.digits(4)}`]);
}
function tracking(r: Rng): string {
  return r.pick([r.digits(12), `${up(r, 2)}${r.digits(9)}TW`, `${r.digits(4)}-${r.digits(4)}-${r.digits(4)}`]);
}
function claimNo(r: Rng): string {
  return `CL2026${r.digits(6)}`;
}
function orderNo(r: Rng, pre: string): string {
  return r.pick([`${pre}2026${p2(r.int(1, 12))}${p2(r.int(1, 28))}${r.digits(5)}`, `${pre}-${r.digits(8)}`, `#${r.digits(9)}`]);
}
function invoiceNo(r: Rng): string {
  return r.pick([`${up(r, 2)}-${r.digits(8)}`, `${up(r, 2)}${r.digits(8)}`]);
}
function policyNo(r: Rng): string {
  return r.pick([`${up(r, 2)}${r.digits(8)}`, r.digits(10), `${up(r, 1)}${r.digits(3)}-${r.digits(6)}`]);
}
function wrap(s: string, f: number, maxW: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const ch of s) {
    if (cur && textWidth(cur + ch, f) > maxW) {
      out.push(cur);
      cur = '';
    }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
/** 換行後，標出哪些行含有敏感片段 span。 */
function wrapSpan(s: string, f: number, maxW: number, span: string | null): { line: string; hit: boolean }[] {
  const lines = wrap(s, f, maxW);
  const st = span ? s.indexOf(span) : -1;
  const en = st >= 0 && span ? st + span.length : -1;
  let pos = 0;
  return lines.map((line) => {
    const a = pos;
    const b = pos + line.length;
    pos = b;
    return { line, hit: st >= 0 && a < en && b > st };
  });
}
function shuffle<T>(r: Rng, arr: readonly T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = r.int(0, i);
    const t = a[i] as T;
    a[i] = a[j] as T;
    a[j] = t;
  }
  return a;
}

// ---------- 頁面建構 ----------
class Pg {
  readonly b: SceneBuilder;
  /** 超過這條線的框視為捲出畫面，不加入（頁尾、分頁列在設定 maxY 前先畫）。 */
  maxY: number;
  readonly cl: string;
  readonly ds: number;
  readonly as: AmountStyle;
  readonly inlineP: number;
  readonly f: number;
  constructor(readonly r: Rng, id: string, readonly W: number, readonly H: number, readonly mobile: boolean) {
    this.b = new SceneBuilder(r, id);
    this.maxY = H;
    this.cl = r.pick(['：', '：', '', ':']);
    this.ds = r.int(0, 3);
    this.as = r.pick<AmountStyle>(['ntd_prefix', 'ntd_prefix', 'dollar', 'ntd_suffix', 'plain', 'twd']);
    this.inlineP = r.pick([0, 0.1, 0.25, 0.45]);
    this.f = mobile ? r.pick([13, 14, 15]) : W >= 2400 ? r.pick([16, 17, 18]) : r.pick([13, 14, 15]);
  }

  t(text: string, x: number, y: number, f: number, kind: TruthKind, extra: Extra = {}, maxX = this.W - 4): TextBox {
    const rx = Math.max(2, Math.round(x));
    const ry = Math.round(y);
    let s = text;
    const lim = Math.min(maxX, this.W - 4) - rx;
    if (textWidth(s, f) > lim) {
      while (s.length > 1 && textWidth(s + '…', f) > lim) s = s.slice(0, -1);
      s += '…';
    }
    const h = Math.round(f * 1.2);
    if (ry < 0 || ry + h > this.maxY) {
      return { id: '', text: s, rect: { x: rx, y: ry, w: textWidth(s, f), h }, confidence: 0, fontPx: f };
    }
    return this.b.add(s, rx, ry, f, kind, extra);
  }
  /** 靠右對齊（xr 為右緣）。 */
  rt(text: string, xr: number, y: number, f: number, kind: TruthKind, extra: Extra = {}, minX = 2): TextBox {
    return this.t(text, Math.max(minX, xr - textWidth(text, f)), y, f, kind, extra, xr + 1);
  }
  ct(text: string, cx: number, y: number, f: number, kind: TruthKind, extra: Extra = {}): TextBox {
    return this.t(text, Math.max(4, cx - textWidth(text, f) / 2), y, f, kind, extra);
  }
  icon(x: number, y: number, w: number, h = w): void {
    const rc = { x: Math.round(x), y: Math.round(y), w, h };
    if (rc.x >= 0 && rc.y >= 0 && rc.x + w <= this.W && rc.y + h <= this.maxY) this.b.icons.push(rc);
  }
  lab(s: string): string {
    return s + this.cl;
  }
  amt(n: number, style?: AmountStyle): string {
    return n < 0 ? '-' + fmtAmount(this.r, -n, style ?? this.as, 0) : fmtAmount(this.r, n, style ?? this.as, 0);
  }
  date(y0 = 2026, y1 = 2026): string {
    const r = this.r;
    const y = r.int(y0, y1);
    const m = r.int(1, 12);
    const d = r.int(1, 28);
    switch (this.ds) {
      case 0:
        return `${y}/${p2(m)}/${p2(d)}`;
      case 1:
        return `${y}-${p2(m)}-${p2(d)}`;
      case 2:
        return `${y - 1911}/${p2(m)}/${p2(d)}`;
      default:
        return `${y - 1911}年${m}月${d}日`;
    }
  }
  inlineSep(): string {
    return this.r.pick(['：', '：', ':', '： ', ' ']);
  }

  /** 標籤 + 值。回傳下一行的 y。 */
  kv(label: string, value: string, x: number, y: number, f: number, kind: TruthKind, o: { mode?: KvMode; lw?: number; vf?: number; maxX?: number; gap?: number; extra?: Extra; noInline?: boolean } = {}): number {
    const vf = o.vf ?? f;
    const maxX = o.maxX ?? this.W - 12;
    const gap = o.gap ?? 10;
    let mode: KvMode = o.mode ?? 'left';
    if (mode !== 'inline' && !o.noInline && this.r.chance(this.inlineP * 0.5)) mode = 'inline';
    const lt = this.lab(label);
    const vx = x + (o.lw ?? textWidth(lt, f) + 12);
    if (mode === 'left' && vx + textWidth(value, vf) > maxX) mode = 'above';
    if (mode === 'inline') {
      this.t(label + this.inlineSep() + value, x, y, f, kind, { ...o.extra, inline: true }, maxX);
      return y + Math.round(f * 1.2) + gap;
    }
    if (mode === 'left') {
      this.t(lt, x, y + Math.max(0, vf - f) * 0.6, f, 'label', {}, vx - 4);
      this.t(value, vx, y, vf, kind, o.extra, maxX);
      return y + Math.round(Math.max(f, vf) * 1.2) + gap;
    }
    const lf = Math.max(11, f - 1);
    this.t(label, x, y, lf, 'label', {}, maxX);
    const vy = y + Math.round(lf * 1.2) + 4;
    this.t(value, x, vy, vf, kind, o.extra, maxX);
    return vy + Math.round(vf * 1.2) + gap;
  }

  grid(items: KV[], x: number, y: number, w: number, ncol: number, f: number, o: { mode?: KvMode; lw?: number; gap?: number } = {}): number {
    const cw = w / ncol;
    let yy = y;
    for (let i = 0; i < items.length; i += ncol) {
      let ny = yy;
      for (let c = 0; c < ncol && i + c < items.length; c++) {
        const [l, v, k, e] = items[i + c] as KV;
        ny = Math.max(ny, this.kv(l, v, x + c * cw, yy, f, k, { ...o, maxX: x + (c + 1) * cw - 16, extra: e }));
      }
      yy = ny;
    }
    return yy;
  }

  table(x: number, y: number, w: number, cols: Col[], rows: Cell[][], f: number, rowH = Math.round(f * 2.3)): number {
    const xs: number[] = [];
    const ws: number[] = [];
    let cx = x;
    for (const [, fr] of cols) {
      xs.push(cx);
      ws.push(fr * w);
      cx += fr * w;
    }
    cols.forEach(([h, , al], i) => {
      const x0 = xs[i] as number;
      const w0 = ws[i] as number;
      if (al === 'r') this.rt(h, x0 + w0 - 10, y, f, 'label', {}, x0);
      else this.t(h, x0, y, f, 'label', {}, x0 + w0 - 8);
    });
    let yy = y + rowH;
    for (const row of rows) {
      row.forEach((c, i) => {
        if (!c) return;
        const [s, k, e] = c;
        const x0 = xs[i] as number;
        const w0 = ws[i] as number;
        if ((cols[i] as Col)[2] === 'r') this.rt(s, x0 + w0 - 10, yy, f, k, e ?? {}, x0);
        else this.t(s, x0, yy, f, k, e ?? {}, x0 + w0 - 8);
      });
      yy += rowH;
    }
    return yy;
  }

  /** 手機清單列：左標籤、右值；值太長時換到下一行。 */
  mrow(label: string, value: string, y: number, kind: TruthKind, o: { f?: number; lk?: TruthKind; extra?: Extra; vf?: number } = {}): number {
    const f = o.f ?? this.f;
    const vf = o.vf ?? f;
    const x = 16;
    const xr = this.W - 16;
    if (this.r.chance(this.inlineP * 0.4)) {
      this.t(label + this.inlineSep() + value, x, y, f, kind, { ...o.extra, inline: true }, xr);
      return y + Math.round(f * 1.2) + 12;
    }
    this.t(label, x, y + Math.max(0, vf - f) * 0.6, f, o.lk ?? 'label');
    if (x + textWidth(label, f) + 16 + textWidth(value, vf) > xr) {
      const vy = y + Math.round(f * 1.2) + 4;
      this.t(value, x, vy, vf, kind, o.extra, xr);
      return vy + Math.round(vf * 1.2) + 12;
    }
    this.rt(value, xr, y, vf, kind, o.extra);
    return y + Math.round(Math.max(f, vf) * 1.2) + 12;
  }

  /** 表單欄位（個資填寫頁）。 */
  form(fields: FF[], x: number, y: number, w: number, ncol: number, f: number, above: boolean): number {
    const colW = w / ncol;
    const lw = Math.min(colW * 0.45, Math.max(...fields.map((x) => textWidth(`* ${x[0]}`, f))) + 14);
    let yy = y;
    for (let i = 0; i < fields.length; i += ncol) {
      for (let c = 0; c < ncol && i + c < fields.length; c++) {
        const [label, value, kind, ph] = fields[i + c] as FF;
        const cx = x + c * colW;
        const maxX = cx + colW - 24;
        const lt = this.r.chance(0.3) ? `* ${label}` : label;
        if (above) {
          this.t(lt, cx, yy, Math.max(11, f - 1), 'label', {}, maxX);
          if (value === null) this.t(ph ?? `請輸入${label}`, cx + 10, yy + 26, f, 'placeholder', {}, maxX);
          else this.t(value, cx + 10, yy + 26, f, kind, {}, maxX);
        } else {
          this.t(lt, cx, yy + 6, f, 'label', {}, cx + lw - 4);
          if (value === null) this.t(ph ?? `請輸入${label}`, cx + lw + 6, yy + 6, f, 'placeholder', {}, maxX);
          else this.t(value, cx + lw + 6, yy + 6, f, kind, {}, maxX);
        }
      }
      yy += above ? 64 : 42;
    }
    return yy;
  }
}

function occlude(pg: Pg, rc: Rect): void {
  const hit = (a: Rect): boolean => a.x < rc.x + rc.w && a.x + a.w > rc.x && a.y < rc.y + rc.h && a.y + a.h > rc.y;
  const keep: TextBox[] = [];
  for (const b of pg.b.boxes) {
    if (hit(b.rect)) delete pg.b.truth[b.id];
    else keep.push(b);
  }
  pg.b.boxes = keep;
  pg.b.icons = pg.b.icons.filter((i) => !hit(i));
}

// ---------- 外框 ----------
function deskShell(pg: Pg, brand: string, nav: string[], o: { side?: string[]; user?: string; footer?: boolean } = {}): { x: number; y: number; w: number } {
  const { W, H, r, f } = pg;
  pg.icon(24, 16, 32);
  const bt = pg.t(brand, 66, 21, 18, 'text');
  let nx = 66 + bt.rect.w + 48;
  const reserve = o.user ? 280 : 60;
  for (const n of nav) {
    const w = textWidth(n, f);
    if (nx + w > W - reserve) break;
    pg.t(n, nx, 24, f, 'text');
    nx += w + 32;
  }
  if (o.user) {
    const greet = r.pick([`您好，${o.user}`, o.user, `${o.user} 您好`, `Hi, ${o.user}`]);
    pg.t(greet, W - 100 - textWidth(greet, f), 24, f, 'pii_value');
    pg.t('登出', W - 70, 24, f, 'text');
  }
  if (o.footer !== false) {
    const fy = H - 40;
    pg.t(`客服專線 ${hotline(r)}`, 40, fy, 12, 'text', { inline: true });
    if (r.chance(0.5)) pg.t(r.pick(['服務時間 週一至週五 09:00-18:00', '24 小時服務']), 280, fy, 12, 'text');
    const cp = `© 2026 ${brand} 版權所有`;
    pg.t(cp, W - 40 - textWidth(cp, 12), fy, 12, 'text');
    pg.maxY = H - 60;
  }
  let x = Math.max(40, Math.round((W - 1200) / 2));
  let w = Math.min(W - 80, 1200);
  if (o.side) {
    let sy = 100;
    for (const s of o.side) {
      pg.icon(28, sy, 18);
      pg.t(s, 56, sy, f, 'text');
      sy += 44;
    }
    x = 260;
    w = Math.min(W - 300, 1400);
  }
  return { x, y: 92, w };
}

function mShell(pg: Pg, title: string, o: { tabs?: string[]; back?: boolean; titleKind?: TruthKind } = {}): number {
  const { W, H, r } = pg;
  pg.t(r.pick(['9:41', '10:08', '14:22', '21:37', clock(r)]), 24, 14, 15, 'text');
  pg.rt(`${r.int(15, 100)}%`, W - 20, 15, 12, 'text');
  if (o.back) pg.icon(12, 54, 22);
  pg.ct(title, W / 2, 56, 17, o.titleKind ?? 'text');
  if (o.tabs) {
    const cw = W / o.tabs.length;
    o.tabs.forEach((s, i) => {
      const cx = cw * i + cw / 2;
      pg.icon(cx - 12, H - 74, 24);
      pg.ct(s, cx, H - 46, 11, 'text');
    });
    pg.maxY = H - 84;
  } else pg.maxY = H - 24;
  return 100;
}

// ---------- 通知 ----------
function notif(pg: Pg): { app: string; title: string; body: string } {
  const r = pg.r;
  const name = fakeName(r);
  switch (r.int(0, 12)) {
    case 0:
      return { app: r.pick(CARRIERS), title: '包裹已送達門市', body: `您的包裹 ${tracking(r)} 已送達 ${r.pick(STORES)}${r.pick(STORE_BR)}，取件驗證碼 ${r.digits(6)}` };
    case 1:
      return { app: r.pick(FOOD_APP), title: '外送員已取餐', body: `外送員 ${name} 已取餐，預計 ${clock(r)} 送達` };
    case 2:
      return { app: r.pick(TELCO), title: '本月帳單已出帳', body: `${r.int(1, 12)}月帳單金額 ${pg.amt(money(r, 299, 2500))}，繳費期限 ${r.int(1, 12)}/${r.int(1, 28)}` };
    case 3:
      return { app: r.pick(HOSP), title: '看診提醒', body: `${name} 您好，您預約 ${r.int(1, 12)}/${r.int(1, 28)} ${r.pick(['上午診', '下午診', '夜診'])} ${r.pick(DEPT)}，看診號 ${r.int(1, 60)} 號` };
    case 4:
      return { app: '隨手付', title: '轉帳成功', body: `已將 ${pg.amt(money(r, 100, 20000, 10))} 轉給 ${name}` };
    case 5:
      return { app: '訊息', title: fakeMobile(r), body: `【${r.pick(INSURER)}】您的驗證碼為 ${r.digits(6)}，請於 5 分鐘內輸入` };
    case 6:
      return { app: r.pick(INSURER), title: '理賠核付通知', body: `理賠案件 ${claimNo(r)} 已核付 ${pg.amt(money(r, 1000, 80000, 10))}，將匯入尾號 ${r.digits(4)} 帳戶` };
    case 7:
      return { app: r.pick(MEMBER), title: '點數入帳通知', body: `本次消費獲得 ${r.int(5, 120)} 點，目前累積 ${withCommas(r.int(200, 30000))} 點` };
    case 8:
      return { app: '員工自助服務', title: '薪資單已發佈', body: `${r.int(1, 12)} 月薪資單已發佈，實發金額 ${pg.amt(money(r, 28000, 90000, 10))}` };
    case 9:
      return { app: '聊聊', title: name, body: r.pick(['房租我剛轉過去了，再麻煩確認', '明天幾點到？', `包裹寄到 ${fakeAddress(r)}`, '收到，謝謝！', `我的新號碼 ${fakeMobile(r)}`]) };
    case 10:
      return { app: r.pick(RIDE_APP), title: '司機即將抵達', body: `${name}（${plate(r)}）約 ${r.int(1, 8)} 分鐘後抵達` };
    case 11:
      return { app: r.pick(SCHOOL), title: '學雜費繳費提醒', body: `115學年度第${r.pick(['一', '二'])}學期學雜費 ${pg.amt(money(r, 20000, 60000, 10))}，請於 ${r.int(1, 12)}/${r.int(1, 28)} 前繳納` };
    default:
      return { app: '報稅通知', title: '退稅款已撥付', body: `退稅款 ${pg.amt(money(r, 500, 40000))} 已撥入您指定的帳戶` };
  }
}

function deskToast(pg: Pg): void {
  const { r, W, H } = pg;
  const w = 380;
  const h = 100;
  const x = W - w - 20;
  const y = r.chance(0.5) ? 76 : H - h - 70;
  occlude(pg, { x: x - 4, y: y - 4, w: w + 8, h: h + 8 });
  const n = notif(pg);
  pg.icon(x + 14, y + 14, 28);
  pg.t(n.app, x + 52, y + 16, 13, 'notification_meta', { optional: true }, x + w - 90);
  pg.rt(r.pick(['剛剛', '現在', `${r.int(1, 9)} 分鐘前`, clock(r)]), x + w - 14, y + 16, 12, 'notification_meta', { optional: true });
  pg.t(n.title, x + 52, y + 40, 14, 'notification_text', {}, x + w - 14);
  pg.t(n.body, x + 52, y + 66, 13, 'notification_text', {}, x + w - 14);
}

function mBanner(pg: Pg): void {
  const { r, W } = pg;
  const x = 8;
  const y = 8;
  occlude(pg, { x, y, w: W - 16, h: 90 });
  const n = notif(pg);
  pg.icon(x + 12, y + 12, 22);
  pg.t(n.app, x + 42, y + 14, 13, 'notification_meta', { optional: true }, W - 90);
  pg.rt(r.pick(['現在', '剛剛', `${r.int(1, 9)} 分鐘前`]), W - 22, y + 14, 12, 'notification_meta', { optional: true });
  pg.t(n.title, x + 12, y + 38, 14, 'notification_text', {}, W - 22);
  pg.t(n.body, x + 12, y + 62, 13, 'notification_text', {}, W - 22);
}

// =====================================================================
// 版型
// =====================================================================

function telecomBill(pg: Pg): void {
  const { r, f, W } = pg;
  const brand = r.pick(TELCO);
  const name = fakeName(r);
  const mob = r.chance(0.5) ? fakeMobile(r) : maskMob(r);
  const m = r.int(1, 11);
  const ym = r.pick([`115年${m}月`, `2026/${p2(m)}`, `2026年${m}月`]);
  const period = `${p2(m)}/01-${p2(m)}/${r.pick(['28', '30', '31'])}`;
  const charges: [string, number][] = [['月租費', r.pick([399, 499, 599, 999, 1399])]];
  if (r.chance(0.5)) charges.push(['行動上網超量費', money(r, 30, 400)]);
  if (r.chance(0.3)) charges.push(['國際漫遊費', money(r, 100, 1800)]);
  if (r.chance(0.5)) charges.push(['加值服務 影音平台', r.pick([150, 250, 290])]);
  if (r.chance(0.5)) charges.push(['小額付費代收', money(r, 30, 900)]);
  if (r.chance(0.4)) charges.push([`手機分期 第${r.int(1, 23)}/24期`, money(r, 500, 1500)]);
  charges.push(['門號優惠折抵', -money(r, 50, 200)]);
  const total = charges.reduce((a, c) => a + c[1], 0);
  const cap = r.pick([1000, 2000, 3000, 5000]);
  const used = money(r, 0, cap * 0.8);
  const acct = r.digits(10);
  const billNo = `${up(r, 1)}${r.digits(11)}`;
  const due = pg.date();
  const payKv: KV = r.chance(0.5) ? ['代繳信用卡', fakeMaskedCard(r), 'card'] : ['扣款帳戶', fakeMaskedAccount(r), 'account'];
  const sendKv: KV = r.chance(0.5) ? ['電子帳單信箱', fakeEmail(r), 'email'] : ['帳單地址', fakeAddress(r), 'pii_value'];
  const remainLabel = r.pick(['剩餘可用額度', '本月剩餘額度', '可用額度']);
  if (!pg.mobile) {
    const c = deskShell(pg, `${brand} 會員中心`, ['帳單查詢', '線上繳費', '方案變更', '門號服務', '網路門市', '客服中心'], { user: r.chance(0.6) ? name : undefined });
    let y = c.y;
    pg.t('首頁 > 帳單查詢 > 帳單明細', c.x, y, 12, 'text');
    y += 30;
    pg.t(`${ym} 電信帳單`, c.x, y, 22, 'text');
    y += 46;
    pg.t('本期應繳金額', c.x, y, f, 'label');
    pg.t(pg.amt(total), c.x, y + 26, 30, 'other_amount');
    pg.kv('繳費期限', due, c.x, y + 72, f, 'text');
    const gy = pg.grid([
      ['門號', mob, 'phone'], ['用戶編號', acct, 'account'],
      ['帳單編號', billNo, 'text'], ['計費期間', period, 'text'],
      ['資費方案', r.pick(['4G 599 吃到飽', '5G 1399 不限速', '輕量 399 方案', '5G 999 雙飽']), 'text'], ['電子發票', invoiceNo(r), 'text'],
    ], c.x + 320, y, c.w - 320, 2, f);
    y = Math.max(y + 110, gy) + 16;
    const rows: Cell[][] = charges.map(([n, a]) => [[n, 'text'], [period, 'text'], [pg.amt(a), 'other_amount']]);
    rows.push([['合計', 'label'], null, [pg.amt(total), 'other_amount']]);
    y = pg.table(c.x, y, c.w, [['費用項目', 0.45], ['計費期間', 0.3], ['金額', 0.25, 'r']], rows, f) + 12;
    const half = c.w / 2;
    pg.t('小額付費', c.x, y, 16, 'text');
    pg.t('繳費與寄送', c.x + half, y, 16, 'text');
    let ya = y + 30;
    ya = pg.kv('每月上限', pg.amt(cap), c.x, ya, f, 'other_amount');
    ya = pg.kv('本月已使用', pg.amt(used), c.x, ya, f, 'other_amount');
    pg.kv(remainLabel, pg.amt(cap - used), c.x, ya, f, 'balance_labeled');
    let yb = y + 30;
    yb = pg.kv(payKv[0], payKv[1], c.x + half, yb, f, payKv[2], { maxX: c.x + c.w });
    yb = pg.kv(sendKv[0], sendKv[1], c.x + half, yb, f, sendKv[2], { maxX: c.x + c.w });
    yb = pg.kv('帳戶名稱', r.chance(0.5) ? maskName(r, name) : name, c.x + half, yb, f, 'pii_value', { maxX: c.x + c.w });
    pg.t('下載 PDF 帳單', c.x, yb + 8, f, 'text');
    pg.t('立即繳費', c.x + 160, yb + 8, f, 'text');
    return;
  }
  let y = mShell(pg, '帳單查詢', { back: true, tabs: ['首頁', '帳單', '門號', '優惠', '我的'] });
  y = pg.mrow('門號', mob, y, 'phone');
  pg.ct(`${ym} 本期應繳金額`, W / 2, y + 4, 13, 'label');
  pg.ct(pg.amt(total), W / 2, y + 26, 28, 'other_amount');
  pg.ct(`繳費期限 ${due}`, W / 2, y + 66, 13, 'text', { inline: true });
  y += 100;
  for (const [n, a] of charges) y = pg.mrow(n, pg.amt(a), y, 'other_amount', { lk: 'text' });
  y += 8;
  pg.t('繳費資訊', 16, y, 16, 'text');
  y += 30;
  y = pg.mrow('用戶編號', acct, y, 'account');
  y = pg.mrow('帳單編號', billNo, y, 'text');
  y = pg.mrow(payKv[0], payKv[1], y, payKv[2]);
  y = pg.mrow('小額付費上限', pg.amt(cap), y, 'other_amount');
  y = pg.mrow(remainLabel, pg.amt(cap - used), y, 'balance_labeled');
  pg.ct('立即繳費', W / 2, y + 10, 16, 'text');
}

function utilityBill(pg: Pg): void {
  const { r, f, W } = pg;
  const type = r.pick(['電費', '水費', '瓦斯費'] as const);
  const brand = type === '電費' ? r.pick(['北辰電力', '島嶼電力']) : type === '水費' ? r.pick(['清泉自來水', '山泉水務']) : r.pick(['和暖瓦斯', '恆溫天然氣']);
  const noLabel = type === '電費' ? '電號' : type === '水費' ? '水號' : '用戶號碼';
  const no = type === '電費' ? `${p2(r.int(1, 30))}-${p2(r.int(10, 99))}-${r.digits(4)}-${r.digits(2)}-${r.digits(1)}` : type === '水費' ? `${r.digits(1)}-${r.digits(2)}-${r.digits(6)}-${r.digits(1)}` : r.digits(10);
  const addrLabel = type === '電費' ? '用電地址' : type === '水費' ? '用水地址' : '裝置地址';
  const name = fakeName(r);
  const items: [string, number][] = type === '電費'
    ? [['流動電費', money(r, 400, 4800)], ['基本電費', money(r, 0, 300)], ['營業稅', money(r, 20, 250)]]
    : type === '水費'
      ? [['基本費', money(r, 50, 180)], ['用水費', money(r, 150, 900)], ['水源保育費', money(r, 10, 60)], ['污水下水道使用費', money(r, 30, 200)], ['營業稅', money(r, 10, 60)]]
      : [['基本費', money(r, 50, 120)], ['燃氣費', money(r, 200, 1500)], ['營業稅', money(r, 10, 80)]];
  const total = items.reduce((a, c) => a + c[1], 0);
  const usage = r.int(40, 900);
  const prepaid: KV | null = r.chance(0.4) ? [r.pick(['預繳餘額', '溢繳待抵金額', '預存金餘額']), pg.amt(money(r, 50, 3000)), 'balance_labeled'] : null;
  const months = shuffle(r, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]).slice(0, 6).sort((a, b) => a - b);
  const headKv: KV[] = [
    ['用戶名稱', r.chance(0.5) ? maskName(r, name) : name, 'pii_value'],
    [noLabel, no, 'account'],
    [addrLabel, r.chance(0.3) ? maskAddr(r, fakeAddress(r)) : fakeAddress(r), 'pii_value'],
    ['計費期間', `${pg.date()} - ${pg.date()}`, 'text'],
    ['本期抄表度數', `${usage} 度`, 'text'],
    ['繳費期限', pg.date(), 'text'],
  ];
  if (!pg.mobile) {
    const c = deskShell(pg, `${brand} 線上服務`, ['帳單查詢', '用量分析', '線上繳費', '代繳申請', '停復用申請'], { user: r.chance(0.5) ? name : undefined });
    let y = c.y;
    pg.t(`${type}帳單`, c.x, y, 22, 'text');
    pg.t(r.pick(['本期帳單', '115 年第 6 期', `${r.int(1, 12)}月帳單`]), c.x + 140, y + 6, 14, 'text');
    y += 46;
    const gy = pg.grid(headKv, c.x, y, c.w * 0.62, 2, f);
    pg.t('本期應繳總金額', c.x + c.w * 0.68, y, f, 'label');
    pg.t(pg.amt(total), c.x + c.w * 0.68, y + 26, 30, 'other_amount');
    pg.t(r.pick(['尚未繳費', '已代繳扣款', '繳費處理中']), c.x + c.w * 0.68, y + 70, f, 'text');
    y = Math.max(gy, y + 100) + 14;
    const chartY = y;
    y = pg.table(c.x, y, c.w * 0.5, [['計費項目', 0.6], ['金額', 0.4, 'r']], items.map(([n, a]) => [[n, 'text'], [pg.amt(a), 'other_amount']]), f);
    // 用量長條圖（月份、度數都是一般文字）
    const bx = c.x + c.w * 0.58;
    let by = chartY;
    pg.t('近 6 期用量', bx, by, 15, 'text');
    by += 34;
    months.forEach((mo, i) => {
      const cx = bx + i * 70;
      pg.t(`${r.int(60, 900)}度`, cx, by, 11, 'text');
      pg.t(`${mo}月`, cx + 4, by + 120, 11, 'text');
    });
    y += 10;
    if (prepaid) y = pg.kv(prepaid[0], prepaid[1], c.x, y, f, prepaid[2]);
    if (r.chance(0.6)) y = pg.kv('代繳帳號', fakeMaskedAccount(r), c.x, y, f, 'account');
    pg.kv('超商代收條碼', `${r.digits(9)} ${r.digits(16)}`, c.x, y, 12, 'text');
    return;
  }
  let y = mShell(pg, `${type}帳單`, { back: true });
  pg.ct('本期應繳總金額', W / 2, y, 13, 'label');
  pg.ct(pg.amt(total), W / 2, y + 22, 28, 'other_amount');
  y += 72;
  for (const [l, v, k] of headKv) y = pg.mrow(l, v, y, k);
  y += 6;
  for (const [n, a] of items) y = pg.mrow(n, pg.amt(a), y, 'other_amount', { lk: 'text' });
  if (prepaid) y = pg.mrow(prepaid[0], prepaid[1], y, prepaid[2]);
  pg.ct(r.pick(['立即繳費', '申請代繳']), W / 2, y + 8, 16, 'text');
}

function insurancePolicy(pg: Pg): void {
  const { r, f } = pg;
  const insurer = r.pick(INSURER);
  const holder = fakeName(r);
  const c = deskShell(pg, `${insurer} 保戶服務`, ['首頁', '保單查詢', '線上服務', '最新消息'], { side: ['我的保單', '保費繳納', '理賠申請', '保單借款', '個人資料', '電子通知'], user: r.chance(0.6) ? holder : undefined });
  let y = c.y;
  pg.t('我的保單', c.x, y, 22, 'text');
  y += 44;
  const cards: KV[] = [
    ['有效保單', `${r.int(2, 6)} 張`, 'text'],
    ['本年度已繳保費', pg.amt(money(r, 8000, 120000, 10)), 'other_amount'],
    [r.pick(['保單價值準備金', '保單帳戶價值', '解約金']), pg.amt(money(r, 20000, 1500000)), 'balance_labeled'],
    [r.pick(['可借款金額', '保單借款可借額度']), pg.amt(money(r, 10000, 600000, 100)), 'balance_labeled'],
  ];
  const cw = c.w / 4;
  cards.forEach(([l, v, k], i) => pg.kv(l, v, c.x + i * cw, y, f, k, { mode: 'above', vf: 20, maxX: c.x + (i + 1) * cw - 16 }));
  y += 74;
  const n = r.int(3, 5);
  const rows: Cell[][] = [];
  const insured = [holder, fakeName(r), fakeName(r)];
  for (let i = 0; i < n; i++) {
    rows.push([
      [policyNo(r), 'account'],
      [r.pick(INS_PRODUCT), 'text'],
      [r.pick(insured), 'pii_value'],
      [pg.amt(money(r, 100000, 5000000, 10000)), 'other_amount'],
      [pg.amt(money(r, 2000, 60000, 10)), 'other_amount'],
      [r.pick(['有效', '有效', '繳費期滿', '停效']), 'text'],
      [pg.date(2026, 2027), 'text'],
    ]);
  }
  y = pg.table(c.x, y, c.w, [['保單號碼', 0.15], ['商品名稱', 0.22], ['被保險人', 0.11], ['保額', 0.14, 'r'], ['年繳保費', 0.13, 'r'], ['狀態', 0.1], ['下次繳費日', 0.15]], rows, f) + 10;
  pg.t('保單明細', c.x, y, 17, 'text');
  pg.kv('保單號碼', policyNo(r), c.x + 110, y + 2, f, 'account');
  y += 36;
  const card = r.chance(0.6);
  pg.grid([
    ['要保人', holder, 'pii_value'], ['身分證字號', r.chance(0.6) ? maskId(r) : fakeTwId(r), 'id_number'], ['出生日期', fakeBirthday(r), 'pii_value'],
    ['被保險人', r.pick(insured), 'pii_value'], ['受益人', `${fakeName(r)}（${r.pick(RELATION)}）`, 'pii_value'], ['聯絡電話', r.chance(0.7) ? fakeMobile(r) : fakeLandline(r), 'phone'],
    ['電子郵件', fakeEmail(r), 'email'], ['通訊地址', fakeAddress(r), 'pii_value'], ['繳別', r.pick(['年繳', '半年繳', '月繳']), 'text'],
    ['繳費方式', card ? '信用卡自動扣款' : '金融機構轉帳', 'text'], card ? ['扣款卡號', fakeMaskedCard(r), 'card'] : ['扣款帳號', fakeMaskedAccount(r), 'account'], ['契約始期', pg.date(2010, 2025), 'text'],
  ], c.x, y, c.w, 3, f);
}

function insuranceClaimStatus(pg: Pg): void {
  const { r, W } = pg;
  let y = mShell(pg, '理賠進度查詢', { back: true, tabs: ['首頁', '保單', '理賠', '服務', '我的'] });
  const insured = fakeName(r);
  const n = r.int(2, 3);
  for (let i = 0; i < n && y < pg.maxY - 120; i++) {
    const paid = r.chance(0.5);
    pg.t(`理賠編號 ${claimNo(r)}`, 16, y, 13, 'text', { inline: true });
    pg.rt(paid ? '已核付' : r.pick(['審核中', '待補件', '已受理']), W - 16, y, 13, 'text');
    y += 28;
    y = pg.mrow('被保險人', r.chance(0.3) ? fakeName(r) : insured, y, 'pii_value');
    y = pg.mrow('事故日期', pg.date(), y, 'text');
    y = pg.mrow('申請項目', r.pick(['住院醫療', '門診手術', '意外傷害', '癌症醫療', '骨折']), y, 'text');
    y = pg.mrow('醫療院所', r.pick(HOSP), y, 'text');
    if (paid) {
      y = pg.mrow('核付金額', pg.amt(money(r, 1200, 150000, 10)), y, 'other_amount');
      const tail = `尾號 ${r.digits(4)}`;
      const s = `已於 ${r.int(1, 12)}/${r.int(1, 28)} 匯入您${tail} 帳戶`;
      for (const p of wrapSpan(s, 13, W - 32, tail)) {
        pg.t(p.line, 16, y, 13, p.hit ? 'account' : 'text');
        y += 20;
      }
    } else {
      y = pg.mrow('申請金額', pg.amt(money(r, 1200, 150000, 10)), y, 'other_amount');
      pg.t(r.pick(['預計 7 個工作天內完成審核', '請上傳診斷證明書正本影像']), 16, y, 13, 'text');
      y += 22;
    }
    y += 16;
  }
  y = pg.mrow('理賠專員', fakeName(r), y, 'pii_value');
  y = pg.mrow('專員電話', `${fakeLandline(r)} 分機 ${r.digits(3)}`, y, 'phone');
  pg.t(`理賠專線 ${hotline(r)}`, 16, y, 12, 'text', { inline: true });
}

function insuranceClaimForm(pg: Pg): void {
  const { r, f } = pg;
  const insurer = r.pick(INSURER);
  const c = deskShell(pg, `${insurer} 線上理賠申請`, ['理賠申請', '申請進度', '應備文件', '常見問題']);
  let y = c.y;
  pg.t('線上理賠申請', c.x, y, 22, 'text');
  pg.t(r.pick(['① 填寫資料  ② 上傳文件  ③ 確認送出', '步驟 1/3 填寫資料']), c.x + 200, y + 6, 13, 'text');
  y += 44;
  const ncol = c.w >= 1100 ? 3 : 2;
  const above = r.chance(0.65);
  const opt = (v: string): string | null => (r.chance(0.12) ? null : v);
  pg.t('被保險人資料', c.x, y, 16, 'text');
  y += 30;
  y = pg.form([
    ['被保險人姓名', fakeName(r), 'pii_value'],
    ['身分證字號', fakeTwId(r), 'id_number'],
    ['出生日期', fakeBirthday(r), 'pii_value'],
    ['手機號碼', opt(fakeMobile(r)), 'phone', '例：0912345678'],
    ['電子郵件', opt(fakeEmail(r)), 'email', '例：name@example.com'],
    ['通訊地址', fakeAddress(r), 'pii_value'],
  ], c.x, y, c.w, ncol, f, above);
  pg.t('事故資料', c.x, y, 16, 'text');
  y += 30;
  y = pg.form([
    ['事故日期', pg.date(), 'input_value'],
    ['事故類型', r.pick(['疾病', '意外', '住院', '門診手術']), 'input_value'],
    ['就醫院所', opt(r.pick(HOSP)), 'input_value'],
    ['申請金額', opt(pg.amt(money(r, 1000, 200000, 10))), 'input_value'],
    ['事故經過', opt(r.pick(['騎機車於路口滑倒，右手骨折', '因發燒住院三天', '於家中跌倒扭傷腳踝', '白內障手術'])), 'input_value', '請簡述事故經過'],
    ['上傳文件', r.pick(['診斷證明書.jpg', '醫療收據.pdf', 'IMG_2034.jpg']), 'input_value'],
  ], c.x, y, c.w, ncol, f, above);
  pg.t('理賠金給付帳戶', c.x, y, 16, 'text');
  y += 30;
  y = pg.form([
    ['銀行', `${r.pick(BANKS)} ${r.pick(BANK_BR)}`, 'input_value'],
    ['帳號', opt(fakeBankAccount(r)), 'account'],
    ['戶名', fakeName(r), 'pii_value'],
  ], c.x, y, c.w, ncol, f, above);
  pg.t('□ 本人已詳閱並同意個人資料蒐集、處理及利用告知事項', c.x, y, 13, 'text');
  pg.t('上一步', c.x, y + 32, f, 'text');
  pg.t('下一步', c.x + 100, y + 32, f, 'text');
}

function clinicAppointment(pg: Pg): void {
  const { r, f } = pg;
  const hosp = r.pick(HOSP);
  const name = fakeName(r);
  const c = deskShell(pg, `${hosp} 網路掛號`, ['網路掛號', '看診進度', '取消掛號', '門診時刻表', '就醫須知']);
  let y = c.y;
  pg.t('掛號紀錄查詢', c.x, y, 22, 'text');
  y += 44;
  y = pg.grid([
    ['姓名', name, 'pii_value'], ['病歷號碼', r.digits(r.int(7, 8)), 'account'],
    ['身分證字號', maskId(r), 'id_number'], ['出生日期', fakeBirthday(r), 'pii_value'],
  ], c.x, y, c.w, 4, f) + 10;
  const docs = [fakeName(r), fakeName(r), fakeName(r), fakeName(r)];
  const rows: Cell[][] = [];
  for (let i = 0, n = r.int(3, 6); i < n; i++) {
    rows.push([
      [`${pg.date()}（${WEEK[r.int(1, 6)]}）`, 'text'],
      [r.pick(['上午診', '下午診', '夜診']), 'text'],
      [r.pick(DEPT), 'text'],
      [r.pick(docs), 'pii_value'],
      [`第 ${r.int(1, 40)} 診`, 'text'],
      [`${r.int(1, 80)} 號`, 'text'],
      [r.pick(['已掛號', '已報到', '已看診', '已取消']), 'text'],
      ['取消掛號', 'text'],
    ]);
  }
  y = pg.table(c.x, y, c.w, [['看診日期', 0.18], ['時段', 0.09], ['科別', 0.12], ['醫師', 0.12], ['診間', 0.1], ['看診號', 0.1], ['狀態', 0.13], ['操作', 0.16]], rows, f) + 10;
  pg.t(`目前 ${r.pick(DEPT)} 第 ${r.int(1, 40)} 診 看診進度：${r.int(1, 60)} 號`, c.x, y, f, 'text');
  y += 36;
  pg.t('本週門診醫師', c.x, y, 16, 'text');
  y += 30;
  const drows: Cell[][] = docs.slice(0, r.int(2, 4)).map((d) => [[d, 'pii_value'], [r.pick(DEPT), 'text'], [r.pick(['高血壓、糖尿病', '過敏、氣喘', '運動傷害', '一般內科']), 'text'], [`週${WEEK[r.int(1, 6)]} ${r.pick(['上午', '下午', '夜間'])}`, 'text']]);
  y = pg.table(c.x, y, c.w * 0.7, [['醫師', 0.2], ['科別', 0.2], ['專長', 0.35], ['門診時間', 0.25]], drows, f) + 6;
  pg.kv('總機', fakeLandline(r), c.x, y, f, 'phone');
  pg.kv('語音掛號', hotline(r), c.x + 300, y, f, 'text');
}

function nhiRecords(pg: Pg): void {
  const { r, f } = pg;
  const name = fakeName(r);
  const c = deskShell(pg, '全民健保 個人服務平台', ['健康存摺', '保費查詢', '線上申辦', '院所查詢'], { side: ['就醫紀錄', '用藥紀錄', '檢驗檢查', '預防保健', '過敏資料', '器捐意願'], user: r.chance(0.5) ? maskName(r, name) : undefined });
  let y = c.y;
  pg.t('就醫紀錄（近一年）', c.x, y, 22, 'text');
  y += 44;
  y = pg.grid([
    ['姓名', name, 'pii_value'], ['健保卡號', `0000${r.digits(8)}`, 'account'],
    ['投保單位', r.pick(COMPANY), 'text'], ['每月自付保費', pg.amt(money(r, 400, 2600)), 'other_amount'],
  ], c.x, y, c.w, 2, f) + 6;
  const rows: Cell[][] = [];
  for (let i = 0, n = r.int(4, 7); i < n; i++) {
    rows.push([[pg.date(), 'text'], [r.pick(HOSP), 'text'], [r.pick(DEPT), 'text'], [r.pick(DIAG), 'pii_value'], [pg.amt(r.pick([50, 80, 150, 170, 240, 420])), 'other_amount'], [withCommas(r.int(200, 4000)), 'other_amount']]);
  }
  y = pg.table(c.x, y, c.w, [['就醫日期', 0.14], ['醫事機構', 0.2], ['科別', 0.12], ['主診斷', 0.24], ['部分負擔', 0.14, 'r'], ['申報點數', 0.14, 'r']], rows, f) + 10;
  pg.t('用藥紀錄', c.x, y, 17, 'text');
  y += 32;
  const mrows: Cell[][] = [];
  for (let i = 0, n = r.int(2, 5); i < n; i++) mrows.push([[pg.date(), 'text'], [r.pick(DRUGS), 'text'], [r.pick(DOSAGE), 'text'], [`${r.pick([3, 5, 7, 14, 28])} 天`, 'text']]);
  pg.table(c.x, y, c.w * 0.8, [['調劑日期', 0.2], ['藥品名稱', 0.35], ['用法', 0.3], ['給藥天數', 0.15]], mrows, f);
}

function clinicFirstVisitForm(pg: Pg): void {
  const { r, f, W } = pg;
  const hosp = r.pick(HOSP);
  let y = mShell(pg, '初診資料填寫', { back: true });
  pg.t(`${hosp}｜請填寫以下資料`, 16, y, 13, 'text');
  y += 28;
  const fields: FF[] = shuffle(r, [
    ['電子郵件', r.chance(0.3) ? null : fakeEmail(r), 'email', '例：name@example.com'] as FF,
    ['職業', r.chance(0.3) ? null : r.pick(['教師', '工程師', '學生', '服務業', '家管', '退休']), 'input_value', '請選擇'] as FF,
    ['過敏藥物', r.chance(0.3) ? null : r.pick(['無', 'Penicillin', '阿斯匹靈', '磺胺類']), 'input_value', '無則填「無」'] as FF,
    ['緊急聯絡人電話', fakeMobile(r), 'phone'] as FF,
    ['英文姓名（同護照）', fakeNameEn(r), 'pii_value'] as FF,
  ]).slice(0, r.int(2, 4));
  const all: FF[] = [
    ['姓名', fakeName(r), 'pii_value'],
    ['身分證字號', fakeTwId(r), 'id_number'],
    ['出生日期', fakeBirthday(r), 'pii_value'],
    ['性別', r.pick(['男', '女']), 'pii_value'],
    ['手機號碼', fakeMobile(r), 'phone'],
    ['居住地址', fakeAddress(r), 'pii_value'],
    ['緊急聯絡人', `${fakeName(r)}（${r.pick(RELATION)}）`, 'pii_value'],
    ...fields,
  ];
  y = pg.form(all, 16, y, W - 16, 1, f, true);
  pg.t('慢性病史', 16, y, 13, 'label');
  y += 24;
  let cx = 16;
  for (const opt of ['無', '高血壓', '糖尿病', '心臟病', '氣喘']) {
    const sel = r.chance(0.3);
    const s = sel ? `☑ ${opt}` : `□ ${opt}`;
    if (cx + textWidth(s, 13) > W - 16) break;
    pg.t(s, cx, y, 13, sel ? 'input_value' : 'label');
    cx += textWidth(s, 13) + 14;
  }
  y += 36;
  pg.ct('送出資料', W / 2, y, 16, 'text');
}

function taxFiling(pg: Pg): void {
  const { r, f } = pg;
  const c = deskShell(pg, '綜合所得稅 電子結算申報', ['申報', '查詢', '繳退稅', '常見問題'], { footer: true });
  let y = c.y;
  pg.t('115 年度 綜合所得稅結算申報', c.x, y, 22, 'text');
  pg.t('步驟 3/5 確認所得與扣除額', c.x + 360, y + 6, 13, 'text');
  y += 40;
  const lw = c.w * 0.62;
  const rx = c.x + lw + 30;
  const rw = c.w - lw - 30;
  pg.t('納稅義務人', c.x, y, 16, 'text');
  y += 28;
  y = pg.grid([
    ['姓名', fakeName(r), 'pii_value'], ['身分證統一編號', fakeTwId(r), 'id_number'],
    ['出生日期', fakeBirthday(r), 'pii_value'], ['聯絡電話', fakeMobile(r), 'phone'],
  ], c.x, y, lw, 2, f);
  y = pg.kv('戶籍地址', fakeAddress(r), c.x, y, f, 'pii_value', { maxX: c.x + lw });
  if (r.chance(0.6)) {
    y = pg.grid([['配偶姓名', fakeName(r), 'pii_value'], ['配偶身分證', fakeTwId(r), 'id_number']], c.x, y, lw, 2, f);
  }
  pg.t('受扶養親屬', c.x, y + 4, 16, 'text');
  y += 32;
  const drows: Cell[][] = [];
  for (let i = 0, n = r.int(1, 3); i < n; i++) drows.push([[r.pick(['父', '母', '子', '女']), 'text'], [fakeName(r), 'pii_value'], [fakeTwId(r), 'id_number'], [fakeBirthday(r), 'pii_value']]);
  y = pg.table(c.x, y, lw, [['稱謂', 0.15], ['姓名', 0.25], ['身分證統一編號', 0.3], ['出生日期', 0.3]], drows, f) + 4;
  pg.t('所得資料', c.x, y, 16, 'text');
  y += 32;
  const irows: Cell[][] = [];
  let gross = 0;
  for (let i = 0, n = r.int(2, 4); i < n; i++) {
    const kind = i === 0 ? '薪資所得' : r.pick(['利息所得', '股利所得', '租賃所得', '執行業務所得']);
    const v = kind === '薪資所得' ? money(r, 400000, 2400000) : money(r, 500, 90000);
    gross += v;
    irows.push([[kind, 'text'], [kind === '薪資所得' ? r.pick(COMPANY) : r.pick(BANKS), 'text'], [pg.amt(v), 'other_amount'], [pg.amt(Math.round(v * 0.05)), 'other_amount']]);
  }
  pg.table(c.x, y, lw, [['所得類別', 0.2], ['扣繳單位', 0.36], ['給付總額', 0.22, 'r'], ['扣繳稅額', 0.22, 'r']], irows, f);
  // 右欄：稅額計算
  let ry = c.y + 68;
  pg.t('稅額試算', rx, ry, 16, 'text');
  ry += 32;
  const net = Math.max(0, gross - 97000 - 131000 - 218000);
  const tax = Math.round(net * 0.05);
  const withheld = Math.round(gross * 0.04);
  for (const [l, v] of [['綜合所得總額', gross], ['免稅額', 97000], ['標準扣除額', 131000], ['薪資所得特別扣除額', 218000], ['綜合所得淨額', net], ['應納稅額', tax], ['已扣繳稅額', withheld]] as [string, number][]) {
    pg.t(l, rx, ry, f, 'label');
    pg.rt(pg.amt(v), rx + rw, ry, f, 'other_amount');
    ry += 30;
  }
  const refund = withheld - tax;
  pg.t(refund >= 0 ? '應退稅額' : '應補稅額', rx, ry + 8, f, 'label');
  pg.t(pg.amt(Math.abs(refund)), rx, ry + 30, 26, 'other_amount');
  ry += 80;
  ry = pg.kv('退稅方式', r.pick(['直撥退稅', '存款帳戶轉帳']), rx, ry, f, 'text', { maxX: rx + rw });
  ry = pg.kv('退稅銀行', r.pick(BANKS), rx, ry, f, 'text', { maxX: rx + rw });
  pg.kv('退稅帳號', fakeBankAccount(r), rx, ry, f, 'account', { maxX: rx + rw });
}

function householdApplyForm(pg: Pg): void {
  const { r, f } = pg;
  const c = deskShell(pg, '戶政線上申辦', ['線上申請', '進度查詢', '預約服務', '常見問題']);
  let y = c.y;
  pg.rt('市民熱線 1999', c.x + c.w, y + 6, 13, 'text', { inline: true });
  pg.t('戶籍謄本 線上申請', c.x, y, 22, 'text');
  y += 36;
  pg.t('※ 送出後請於 7 日內持身分證至戶政事務所領件', c.x, y, 13, 'text');
  y += 30;
  const ncol = 2;
  const above = r.chance(0.5);
  pg.t('申請人資料', c.x, y, 16, 'text');
  y += 30;
  y = pg.form([
    ['申請人姓名', fakeName(r), 'pii_value'],
    ['國民身分證統一編號', fakeTwId(r), 'id_number'],
    ['出生日期', fakeBirthday(r), 'pii_value'],
    ['戶號', `${up(r, 1)}${r.digits(7)}`, 'account'],
    ['戶籍地址', fakeAddress(r), 'pii_value'],
    ['聯絡手機', fakeMobile(r), 'phone'],
    ['電子郵件', r.chance(0.2) ? null : fakeEmail(r), 'email', '選填'],
    ['簡訊驗證碼', r.chance(0.25) ? null : r.digits(6), 'password', '請輸入 6 位數驗證碼'],
  ], c.x, y, c.w, ncol, f, above);
  pg.t('申請內容', c.x, y, 16, 'text');
  y += 30;
  y = pg.form([
    ['謄本種類', r.pick(['現戶全部', '現戶部分', '個人記事']), 'input_value'],
    ['申請份數', String(r.int(1, 3)), 'input_value'],
    ['申請用途', r.chance(0.2) ? null : r.pick(['銀行開戶', '辦理繼承', '學校註冊', '租屋補貼']), 'input_value', '請選擇用途'],
    ['領件戶政事務所', `${r.pick(['中正', '大安', '板橋', '西屯', '前鎮'])}戶政事務所`, 'input_value'],
  ], c.x, y, c.w, ncol, f, above);
  pg.kv('規費', `每份 ${pg.amt(15)}`, c.x, y, f, 'other_amount');
  pg.t('確認送出', c.x, y + 36, f, 'text');
  pg.t('重新填寫', c.x + 110, y + 36, f, 'text');
}

function vehicleDmv(pg: Pg): void {
  const { r, f } = pg;
  const name = fakeName(r);
  const c = deskShell(pg, '監理線上服務', ['駕照服務', '車籍服務', '罰鍰查詢', '預約考照', '規費繳納'], { user: r.chance(0.4) ? maskName(r, name) : undefined });
  let y = c.y;
  pg.t('個人駕照及車籍資料', c.x, y, 22, 'text');
  y += 44;
  y = pg.grid([
    ['姓名', name, 'pii_value'], ['身分證字號', r.chance(0.5) ? maskId(r) : fakeTwId(r), 'id_number'], ['出生日期', fakeBirthday(r), 'pii_value'],
    ['駕照種類', r.pick(['普通小型車', '普通重型機車', '職業小型車']), 'text'], ['有效日期', r.pick(['無限期', pg.date(2027, 2040)]), 'text'], ['違規記點', `${r.int(0, 5)} 點`, 'text'],
    ['手機', fakeMobile(r), 'phone'], ['通訊地址', fakeAddress(r), 'pii_value'],
  ], c.x, y, c.w, 3, f) + 6;
  pg.t('名下車輛', c.x, y, 16, 'text');
  y += 30;
  const vrows: Cell[][] = [];
  for (let i = 0, n = r.int(1, 2); i < n; i++) {
    vrows.push([[plate(r), 'pii_value'], [r.pick(['自用小客車', '普通重型機車']), 'text'], [r.pick(['北辰汽車', '晴川機車', '青嶺動力']), 'text'], [`${r.int(2008, 2025)}/${p2(r.int(1, 12))}`, 'text'], [pg.date(2026, 2027), 'text'], [pg.amt(r.pick([450, 2160, 4800, 6210])), 'other_amount']]);
  }
  y = pg.table(c.x, y, c.w, [['車牌號碼', 0.15], ['車種', 0.17], ['廠牌', 0.15], ['出廠年月', 0.15], ['定檢期限', 0.18], ['燃料費', 0.2, 'r']], vrows, f) + 6;
  pg.t('未繳罰鍰', c.x, y, 16, 'text');
  y += 30;
  const frows: Cell[][] = [];
  let sum = 0;
  for (let i = 0, n = r.int(1, 4); i < n; i++) {
    const v = r.pick([600, 900, 1200, 1800, 3000, 6000]);
    sum += v;
    frows.push([[`${up(r, 2)}${r.digits(7)}`, 'text'], [pg.date(), 'text'], [`${r.pick(ROADS_PUB)}與${r.pick(ROADS_PUB)}口`, 'text'], [r.pick(['闖紅燈', '超速 20 公里內', '違規停車', '未依規定轉彎']), 'text'], [pg.amt(v), 'other_amount'], [pg.date(), 'text']]);
  }
  y = pg.table(c.x, y, c.w, [['違規單號', 0.14], ['違規日期', 0.14], ['違規地點', 0.22], ['違規事實', 0.18], ['罰鍰', 0.14, 'r'], ['應到案日期', 0.18]], frows, f) + 4;
  pg.kv('應繳罰鍰合計', pg.amt(sum), c.x, y, f, 'other_amount');
  pg.t('線上繳納', c.x + 360, y, f, 'text');
}

function parcelTracking(pg: Pg): void {
  const { r, f, W } = pg;
  const carrier = r.pick(CARRIERS);
  const track = tracking(r);
  const toStore = r.chance(0.5);
  const recvName = fakeName(r);
  const store = `${r.pick(STORES)}${r.pick(STORE_BR)}`;
  const status = r.pick(['配送中', '已送達門市', '已取件', '運送中']);
  const senderPerson = r.chance(0.4);
  const info: KV[] = [
    ['託運單號', track, 'text'],
    ['訂單編號', orderNo(r, 'SO'), 'text'],
    ['寄件人', senderPerson ? fakeName(r) : r.pick(['樂購網', '家家生活百貨', '綠葉藥妝線上商店']), senderPerson ? 'pii_value' : 'text'],
    ['收件人', r.chance(0.6) ? maskName(r, recvName) : recvName, 'pii_value'],
    ['收件電話', r.chance(0.7) ? maskMob(r) : fakeMobile(r), 'phone'],
    toStore ? ['取件門市', store, 'text'] : ['收件地址', r.chance(0.5) ? maskAddr(r, fakeAddress(r)) : fakeAddress(r), 'pii_value'],
    ['件數／重量', `${r.int(1, 3)} 件／${r.int(1, 20)} kg`, 'text'],
    ['代收貨款', r.chance(0.5) ? pg.amt(money(r, 199, 5000)) : pg.amt(0), 'other_amount'],
    ['運費', pg.amt(r.pick([60, 65, 120, 150, 180])), 'other_amount'],
    ['預計送達', pg.date(), 'text'],
  ];
  const ev: [string, TruthKind][] = [
    ['貨件已由寄件人交寄', 'text'],
    [`已抵達 ${r.pick(HUBS)}`, 'text'],
    [`已離開 ${r.pick(HUBS)}`, 'text'],
    [`配送員 ${fakeName(r)} 配送中`, 'pii_value'],
  ];
  if (toStore) {
    ev.push([`已送達 ${store}`, 'text']);
    ev.push([`取件驗證碼 ${r.digits(r.pick([4, 6]))}`, 'password']);
  } else {
    ev.push([`已由${r.pick(['本人', '管理室', '家人'])} ${maskName(r, recvName)} 簽收`, 'pii_value']);
  }
  const evs = ev.reverse().slice(0, r.int(4, ev.length));
  if (!pg.mobile) {
    const c = deskShell(pg, `${carrier} 貨態查詢`, ['寄件服務', '貨態查詢', '服務據點', '運費試算', '企業客戶']);
    let y = c.y;
    pg.t('貨態查詢', c.x, y, 22, 'text');
    y += 42;
    pg.t('託運單號', c.x, y + 4, f, 'label');
    pg.t(track, c.x + 90, y + 4, f, 'text');
    pg.t('查詢', c.x + 360, y + 4, f, 'text');
    y += 44;
    pg.t(status, c.x, y, 20, 'text');
    y += 40;
    const gy = pg.grid(info, c.x, y, c.w * 0.55, 2, f);
    let ty = y;
    const tx = c.x + c.w * 0.6;
    pg.t('配送歷程', tx, ty, 16, 'text');
    ty += 30;
    for (const [s, k] of evs) {
      pg.t(`${pg.date()} ${clock(r)}`, tx, ty, 12, 'text');
      pg.t(s, tx, ty + 18, f, k, {}, c.x + c.w);
      ty += 50;
    }
    pg.t('※ 如需改約配送時間，請於配送前一日聯繫客服', c.x, Math.max(gy, ty) + 10, 13, 'text');
    return;
  }
  let y = mShell(pg, '包裹追蹤', { back: true, tabs: ['首頁', '寄件', '追蹤', '門市', '我的'] });
  pg.ct(status, W / 2, y, 20, 'text');
  y += 36;
  for (const [l, v, k] of info.slice(0, 7)) y = pg.mrow(l, v, y, k);
  y += 6;
  for (const [s, k] of evs.slice(0, 4)) {
    pg.t(`${r.int(1, 12)}/${r.int(1, 28)} ${clock(r)}`, 16, y, 12, 'text');
    pg.t(s, 16, y + 18, 14, k, {}, W - 16);
    y += 46;
  }
}

function foodDeliveryOrder(pg: Pg): void {
  const { r, W } = pg;
  const app = r.pick(FOOD_APP);
  let y = mShell(pg, '訂單狀態', { back: true });
  pg.ct(r.pick(['外送員正在前往餐廳', '外送員已取餐', '餐點準備中', '即將抵達']), W / 2, y, 18, 'text');
  y += 30;
  pg.ct(`預計 ${clock(r)} 送達`, W / 2, y, 14, 'text');
  y += 32;
  ['已接單', '準備中', '配送中', '已送達'].forEach((s, i) => pg.ct(s, (W / 4) * i + W / 8, y, 11, 'text'));
  y += 30;
  pg.t(fakeName(r), 16, y, 15, 'pii_value');
  pg.rt(`★ ${(4 + r.next()).toFixed(1)}`, W - 120, y, 13, 'text');
  pg.t(`${r.pick(['白色', '黑色', '藍色'])}機車 ${plate(r)}`, 16, y + 22, 13, 'pii_value');
  pg.rt('傳訊息', W - 70, y + 10, 13, 'text');
  pg.rt('撥打', W - 16, y + 10, 13, 'text');
  y += 54;
  pg.t('外送地址', 16, y, 13, 'label');
  y += 20;
  for (const line of wrap(fakeAddress(r), 14, W - 32)) {
    pg.t(line, 16, y, 14, 'pii_value');
    y += 20;
  }
  pg.t(`備註：${r.pick(['請放管理室', '到了請打電話', '不用按電鈴', '請勿附餐具'])}`, 16, y, 13, 'text', { inline: true });
  y += 30;
  pg.t(r.pick(REST), 16, y, 16, 'text');
  y += 28;
  let sub = 0;
  for (const [n, p] of shuffle(r, MENU).slice(0, r.int(2, 4))) {
    const q = r.int(1, 3);
    sub += p * q;
    pg.t(`${q} x ${n}`, 16, y, 14, 'text');
    pg.rt(pg.amt(p * q), W - 16, y, 14, 'other_amount');
    y += 26;
  }
  const fee = r.pick([0, 29, 39, 49]);
  const svc = Math.round(sub * 0.05);
  const disc = r.chance(0.5) ? r.pick([30, 50, 80]) : 0;
  y = pg.mrow('小計', pg.amt(sub), y + 4, 'other_amount');
  y = pg.mrow('外送費', pg.amt(fee), y, 'other_amount');
  y = pg.mrow('服務費', pg.amt(svc), y, 'other_amount');
  if (disc) y = pg.mrow('優惠折抵', `-${pg.amt(disc)}`, y, 'other_amount');
  y = pg.mrow('合計', pg.amt(sub + fee + svc - disc), y, 'other_amount', { vf: 17 });
  if (r.chance(0.5)) y = pg.mrow('付款方式', fakeMaskedCard(r), y, 'card');
  else {
    y = pg.mrow('付款方式', `${app}錢包`, y, 'text');
    y = pg.mrow('錢包餘額', pg.amt(money(r, 0, 3000)), y, 'balance_labeled');
  }
  y = pg.mrow('訂單編號', orderNo(r, 'FD'), y, 'text');
  pg.mrow('下單時間', `${pg.date()} ${clock(r)}`, y, 'text');
}

function deliveryChat(pg: Pg): void {
  const { r, W, H } = pg;
  const rider = fakeName(r);
  const app = r.pick(FOOD_APP);
  let y = mShell(pg, rider, { back: true, titleKind: 'pii_value' });
  pg.ct(`${app} · 訂單 ${orderNo(r, 'FD')}`, W / 2, y - 18, 11, 'text');
  pg.ct(`待取件時開放對話，訂單完成後 2 小時關閉`, W / 2, y + 6, 11, 'text');
  y += 34;
  const addr = fakeAddress(r);
  const mob = fakeMobile(r);
  // 「陳先生」這類姓氏＋稱謂視為姓名的部分遮蔽形式 → pii_value
  const riderCall = `${rider[0]}${r.pick(['先生', '小姐'])}`;
  const msgs: [side: 'l' | 'r', text: string, span: string | null, kind: TruthKind][] = [
    ['l', `您好，我是${app}外送員 ${riderCall}`, riderCall, 'pii_value'],
    ['l', '已取餐，大約 10 分鐘後到', null, 'text'],
    ['l', '請問大樓有管理室嗎？', null, 'text'],
    ['r', `有，地址是 ${addr}，請放管理室`, addr, 'pii_value'],
    ['r', `到了可以打 ${mob}`, mob, 'phone'],
    ['l', '好的，我到樓下了', null, 'text'],
    ['l', `餐點 ${pg.amt(money(r, 150, 900))} 已線上付款，不用收現金喔`, null, 'text'],
    ['r', r.pick(['謝謝！', '辛苦了', '收到 感謝']), null, 'text'],
  ];
  pg.maxY = H - 70;
  let minute = r.int(11 * 60, 20 * 60);
  const hhmm = (): string => `${p2(Math.floor(minute / 60))}:${p2(minute % 60)}`;
  for (const [side, s, span, kind] of msgs.filter(() => r.chance(0.85))) {
    minute += r.int(0, 4);
    const fz = 14;
    for (const p of wrapSpan(s, fz, Math.round(W * 0.64), span)) {
      if (side === 'l') pg.t(p.line, 28, y, fz, p.hit ? kind : 'text');
      else pg.rt(p.line, W - 28, y, fz, p.hit ? kind : 'text');
      y += 22;
    }
    if (side === 'l') pg.t(hhmm(), 28, y, 11, 'text');
    else pg.rt(r.pick(['已讀 ', '']) + hhmm(), W - 28, y, 11, 'text');
    y += 26;
  }
  pg.maxY = H;
  let qx = 16;
  for (const q of ['我到了', '請放門口', '謝謝']) {
    pg.t(q, qx, H - 66, 12, 'text');
    qx += textWidth(q, 12) + 24;
  }
  pg.t(r.pick(['輸入訊息…', '傳送訊息給外送員']), 16, H - 36, 14, 'placeholder');
}

function rideHailing(pg: Pg): void {
  const { r, W } = pg;
  let y = mShell(pg, r.pick(['司機即將抵達', '行程進行中', '行程明細']), { back: true });
  // 地圖上的路名、地標：公開地點，一般文字
  for (let i = 0, n = r.int(2, 3); i < n; i++) pg.t(r.pick(ROADS_PUB), r.int(20, W - 110), y + 20 + i * 60 + r.int(0, 30), 11, 'text');
  pg.t('上車點', r.int(60, W - 140), y + 200, 12, 'text');
  if (r.chance(0.6)) pg.t(r.pick(['捷運站', '便利商店', '加油站', '公園']), r.int(20, W - 100), y + 228, 11, 'text');
  y += 250;
  pg.t(`約 ${r.int(1, 9)} 分鐘後抵達`, 16, y, 17, 'text');
  y += 32;
  pg.t(fakeName(r), 16, y, 15, 'pii_value');
  pg.rt(plate(r), W - 16, y - 2, 18, 'pii_value');
  pg.t(`${r.pick(['白色', '黑色', '銀色'])} ${r.pick(['轎車', '休旅車', '電動車'])} · ★ ${(4 + r.next()).toFixed(2)}`, 16, y + 24, 13, 'text');
  y += 58;
  const place = (): [string, TruthKind] => (r.chance(0.5) ? [r.pick(LANDMARK), 'text'] : [fakeAddress(r), 'pii_value']);
  const [p1, k1] = place();
  const [p2v, k2] = place();
  y = pg.mrow('上車', p1, y, k1);
  y = pg.mrow('下車', p2v, y, k2);
  y = pg.mrow(r.pick(['預估車資', '車資']), pg.amt(money(r, 85, 1200)), y, 'other_amount');
  y = pg.mrow('付款方式', fakeMaskedCard(r), y, 'card');
  if (r.chance(0.5)) y = pg.mrow(r.pick(['乘車金餘額', '乘車金']), pg.amt(money(r, 0, 800)), y, 'balance_labeled');
  if (r.chance(0.5)) {
    pg.t(`已將行程分享給 ${fakeName(r)}`, 16, y, 13, 'pii_value');
    y += 26;
  }
  pg.t(`行程編號 ${orderNo(r, 'RD')}`, 16, y, 12, 'text', { inline: true });
  y += 24;
  pg.t('緊急求助 110', 16, y + 6, 13, 'text');
  pg.ct('分享行程', W / 2, y + 6, 13, 'text');
  pg.rt('取消行程', W - 16, y + 6, 13, 'text');
}

function studentGrades(pg: Pg): void {
  const { r, f } = pg;
  const school = r.pick(SCHOOL);
  const name = fakeName(r);
  const c = deskShell(pg, `${school} 校務資訊系統`, ['個人資料', '選課系統', '成績查詢', '學雜費', '請假系統'], { user: r.chance(0.6) ? name : undefined });
  let y = c.y;
  pg.t('學期成績查詢', c.x, y, 22, 'text');
  pg.t(`學年期：115 學年度第 ${r.pick(['一', '二'])} 學期`, c.x + 200, y + 6, 13, 'text', { inline: true });
  y += 44;
  const teachers = [fakeName(r), fakeName(r), fakeName(r), fakeName(r), fakeName(r)];
  y = pg.grid([
    ['學號', `${r.pick(['B', 'M', 'D'])}${r.digits(8)}`, 'account'], ['姓名', name, 'pii_value'],
    ['系級', `${r.pick(UDEPT)} ${r.pick(['一', '二', '三', '四'])}年級`, 'text'], ['導師', r.pick(teachers), 'pii_value'],
  ], c.x, y, c.w, 4, f) + 8;
  const rows: Cell[][] = [];
  let credits = 0;
  for (const co of shuffle(r, COURSES).slice(0, r.int(5, 9))) {
    const cr = r.int(1, 3);
    credits += cr;
    rows.push([[`${up(r, 2)}${r.digits(4)}`, 'text'], [co, 'text'], [r.pick(['必修', '選修', '通識']), 'text'], [String(cr), 'text'], [String(r.int(45, 99)), 'text'], [r.pick(teachers), 'pii_value']]);
  }
  y = pg.table(c.x, y, c.w, [['課號', 0.12], ['課程名稱', 0.3], ['必選修', 0.1], ['學分', 0.08], ['成績', 0.1], ['授課教師', 0.3]], rows, f, Math.round(f * 2.1)) + 8;
  pg.grid([
    ['修習學分', String(credits), 'text'], ['學期平均', (60 + r.next() * 35).toFixed(2), 'text'],
    ['班排名', `${r.int(1, 40)}/${r.int(40, 60)}`, 'text'], ['操行成績', String(r.int(80, 95)), 'text'],
  ], c.x, y, c.w, 4, f);
}

function tuitionPayment(pg: Pg): void {
  const { r, f } = pg;
  const school = r.pick(SCHOOL);
  const name = fakeName(r);
  const c = deskShell(pg, `${school} 學雜費繳費系統`, ['繳費單列印', '繳費狀態', '就學貸款', '減免申請', '收據下載']);
  let y = c.y;
  pg.t(`115 學年度第 ${r.pick(['一', '二'])} 學期 學雜費繳費單`, c.x, y, 22, 'text');
  y += 44;
  y = pg.grid([
    ['學號', `${r.pick(['B', 'M'])}${r.digits(8)}`, 'account'], ['姓名', name, 'pii_value'], ['系所', r.pick(UDEPT), 'text'],
    ['繳費帳號', `${r.pick(['9', '8'])}${r.digits(13)}`, 'account'], ['代收銀行', r.pick(BANKS), 'text'], ['繳費期限', pg.date(), 'text'],
  ], c.x, y, c.w, 3, f) + 8;
  const items: [string, number][] = [['學費', money(r, 15000, 48000, 10)], ['雜費', money(r, 8000, 14000, 10)], ['電腦及網路使用費', r.pick([480, 600, 800])], ['學生平安保險費', r.pick([241, 290, 312])]];
  if (r.chance(0.4)) items.push(['宿舍住宿費', money(r, 7000, 15000, 100)]);
  if (r.chance(0.3)) items.push(['就學貸款抵免', -money(r, 20000, 40000, 10)]);
  const total = items.reduce((a, x) => a + x[1], 0);
  y = pg.table(c.x, y, c.w * 0.55, [['收費項目', 0.6], ['金額', 0.4, 'r']], items.map(([n, a]) => [[n, 'text'], [pg.amt(a), 'other_amount']]), f) + 4;
  const hx = c.x + c.w * 0.62;
  pg.t('應繳總額', hx, c.y + 120, f, 'label');
  pg.t(pg.amt(Math.max(0, total)), hx, c.y + 146, 28, 'other_amount');
  const paid = r.chance(0.4);
  pg.t(paid ? `您已於 ${pg.date()} 繳納 ${pg.amt(Math.max(0, total))}，感謝您` : '狀態：尚未繳費', hx, c.y + 196, 13, 'text', paid ? {} : { inline: true });
  pg.t('繳費方式', c.x, y, 16, 'text');
  y += 30;
  for (const s of ['臨櫃繳款', 'ATM 轉帳', '超商繳款（限 2 萬元以下）', '信用卡繳款（手續費 0.5%）']) {
    pg.t(`・${s}`, c.x, y, 13, 'text');
    y += 24;
  }
}

function payslip(pg: Pg): void {
  const { r, f } = pg;
  const name = fakeName(r);
  const co = r.pick(COMPANY);
  const c = deskShell(pg, `${co.slice(0, 2)} 員工自助服務`, ['公告', '薪資', '差勤', '福利'], { side: ['薪資單', '扣繳憑單', '差勤紀錄', '請假申請', '福利點數', '個人資料'], user: r.chance(0.6) ? name : undefined });
  let y = c.y;
  const m = r.int(1, 12);
  pg.t(`2026 年 ${m} 月 薪資明細`, c.x, y, 22, 'text');
  y += 44;
  y = pg.grid([
    ['員工編號', `${r.pick(['E', 'A', 'T'])}${r.digits(5)}`, 'account'], ['姓名', name, 'pii_value'], ['部門', r.pick(CODEPT), 'text'],
    ['職稱', r.pick(COTITLE), 'text'], ['發薪日', pg.date(), 'text'], ['公司統編', r.digits(8), 'text'],
  ], c.x, y, c.w, 3, f) + 8;
  const earn: [string, number][] = [['本薪', money(r, 28000, 95000, 100)], ['伙食津貼', 3000], ['職務加給', money(r, 0, 8000, 100)], ['加班費', money(r, 0, 9000)], ['全勤獎金', r.pick([0, 1000, 2000])]];
  const ded: [string, number][] = [['勞保費', money(r, 700, 1200)], ['健保費', money(r, 500, 1800)], ['勞退自提', money(r, 0, 5000)], ['所得稅', money(r, 0, 4000)], ['職工福利金', money(r, 50, 400)]];
  const es = earn.reduce((a, x) => a + x[1], 0);
  const dsum = ded.reduce((a, x) => a + x[1], 0);
  const half = c.w / 2 - 20;
  const y1 = pg.table(c.x, y, half, [['應發項目', 0.6], ['金額', 0.4, 'r']], [...earn.map(([n, a]): Cell[] => [[n, 'text'], [pg.amt(a), 'other_amount']]), [['應發合計', 'label'], [pg.amt(es), 'other_amount']]], f);
  const y2 = pg.table(c.x + half + 40, y, half, [['應扣項目', 0.6], ['金額', 0.4, 'r']], [...ded.map(([n, a]): Cell[] => [[n, 'text'], [pg.amt(a), 'other_amount']]), [['應扣合計', 'label'], [pg.amt(dsum), 'other_amount']]], f);
  y = Math.max(y1, y2) + 6;
  pg.t('實發金額', c.x, y, f, 'label');
  pg.t(pg.amt(es - dsum), c.x + 100, y - 6, 26, 'other_amount');
  y += 44;
  y = pg.grid([
    ['薪資轉帳帳戶', r.chance(0.5) ? fakeBankAccount(r) : fakeMaskedAccount(r), 'account'], ['轉帳銀行', `${r.pick(BANKS)} ${r.pick(BANK_BR)}`, 'text'],
    ['特休剩餘', `${r.int(0, 15)} 天 ${r.pick([0, 4])} 小時`, 'text'], [r.pick(['福利點數', '員工福利點數餘額']), `${withCommas(r.int(0, 6000))} 點`, 'balance_labeled'],
  ], c.x, y, c.w, 2, f);
  pg.t('※ 本薪資單僅供參考，如有疑問請洽人資部', c.x, y + 4, 12, 'text');
}

function rentalManagement(pg: Pg): void {
  const { r, f } = pg;
  const brand = r.pick(RENTAL);
  const c = deskShell(pg, `${brand} 房東後台`, ['總覽', '帳務', '通知'], { side: ['物件總覽', '租客管理', '收租紀錄', '報修管理', '合約文件', '設定'] });
  let y = c.y;
  pg.t('租客管理', c.x, y, 22, 'text');
  y += 40;
  y = pg.kv('物件地址', fakeAddress(r), c.x, y, f, 'pii_value', { maxX: c.x + c.w });
  const rentEach = money(r, 6000, 25000, 500);
  const n = r.int(4, 7);
  const cw = c.w / 4;
  [
    ['本月應收租金', pg.amt(rentEach * n), 'other_amount'],
    ['已收租金', pg.amt(rentEach * r.int(1, n)), 'other_amount'],
    ['逾期未繳', `${r.int(0, 3)} 筆`, 'text'],
    ['押金保管總額', pg.amt(rentEach * n * 2), 'other_amount'],
  ].forEach(([l, v, k], i) => pg.kv(l as string, v as string, c.x + i * cw, y, f, k as TruthKind, { mode: 'above', vf: 19, maxX: c.x + (i + 1) * cw - 16 }));
  y += 70;
  const tenants: string[] = [];
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    const t = fakeName(r);
    tenants.push(t);
    const room = `${r.pick(['A', 'B'])}棟 ${r.int(2, 12)}F-${r.int(1, 6)}`;
    rows.push([[room, 'text'], [t, 'pii_value'], [r.chance(0.8) ? fakeMobile(r) : maskMob(r), 'phone'], [`${pg.date(2025, 2026)} 起 ${r.pick([6, 12, 24])} 個月`, 'text'], [pg.amt(rentEach + r.int(-4, 4) * 500), 'other_amount'], [r.pick(['已繳', '已繳', '未繳', '逾期 5 天']), 'text']]);
  }
  y = pg.table(c.x, y, c.w, [['房號', 0.12], ['租客', 0.12], ['聯絡電話', 0.18], ['租期', 0.24], ['月租', 0.14, 'r'], ['本月狀態', 0.2]], rows, f, Math.round(f * 2.1)) + 6;
  pg.t('最新動態', c.x, y, 16, 'text');
  y += 28;
  for (let i = 0; i < 3; i++) {
    if (r.chance(0.6)) pg.t(`${pg.date()} ${r.pick(tenants)} 匯款 ${pg.amt(rentEach)}（${r.int(2, 12)}F-${r.int(1, 6)}）`, c.x, y, 13, 'pii_value');
    else pg.t(`${pg.date()} ${r.int(2, 12)}F-${r.int(1, 6)} 報修：${r.pick(['冷氣不冷', '浴室漏水', '門鎖故障', '熱水器無熱水'])}`, c.x, y, 13, 'text');
    y += 26;
  }
}

function rentalApplicationForm(pg: Pg): void {
  const { r, f, W } = pg;
  const brand = r.pick(RENTAL);
  const listing = `${r.pick(['大安區', '板橋區', '西屯區', '前鎮區', '中壢區'])} · ${r.pick(['獨立套房', '兩房一廳', '分租雅房', '三房兩廳'])} · ${r.int(5, 35)} 坪`;
  const rent = pg.amt(money(r, 6000, 35000, 500));
  const fields: FF[] = [
    ['姓名', fakeName(r), 'pii_value'],
    ['身分證字號', fakeTwId(r), 'id_number'],
    ['出生日期', fakeBirthday(r), 'pii_value'],
    ['手機', fakeMobile(r), 'phone'],
    ['電子郵件', r.chance(0.2) ? null : fakeEmail(r), 'email', '例：name@example.com'],
    ['現居地址', fakeAddress(r), 'pii_value'],
    ['職業', r.pick(['軟體工程師', '護理師', '學生', '業務', '自由業']), 'input_value'],
    ['公司／學校名稱', r.chance(0.2) ? null : r.pick([...COMPANY, ...SCHOOL]), 'input_value'],
    ['月收入', r.chance(0.2) ? null : r.pick(['3 萬以下', '3–5 萬', '5–8 萬', pg.amt(money(r, 25000, 120000, 1000))]), 'input_value', '請選擇'],
    ['入住人數', `${r.int(1, 4)} 人`, 'input_value'],
    ['預計入住日', pg.date(), 'input_value'],
    ['飼養寵物', r.pick(['無', '貓 1 隻', '小型犬 1 隻']), 'input_value'],
    ['緊急聯絡人', fakeName(r), 'pii_value'],
    ['緊急聯絡電話', fakeMobile(r), 'phone'],
    ['設定查詢密碼', r.chance(0.2) ? null : '●'.repeat(r.int(6, 10)), 'password', '6–12 碼英數字'],
  ];
  if (!pg.mobile) {
    const c = deskShell(pg, `${brand} 租屋網`, ['找房子', '刊登物件', '租屋申請', '會員中心']);
    let y = c.y;
    pg.t('租屋申請表', c.x, y, 22, 'text');
    y += 40;
    pg.t(listing, c.x, y, f, 'text');
    pg.kv('月租', rent, c.x + 420, y, f, 'other_amount');
    pg.kv('物件編號', `R${r.digits(7)}`, c.x + 640, y, f, 'text');
    y += 36;
    y = pg.form(fields, c.x, y, c.w, c.w >= 1100 ? 3 : 2, f, r.chance(0.6));
    pg.t('□ 我同意房東查核所填資料', c.x, y, 13, 'text');
    pg.t('送出申請', c.x, y + 32, f, 'text');
    return;
  }
  let y = mShell(pg, '租屋申請', { back: true });
  pg.t(listing, 16, y, 13, 'text');
  pg.t(`月租 ${rent}`, 16, y + 22, 13, 'other_amount', { inline: true });
  y += 54;
  y = pg.form(shuffle(r, fields.slice(6)).slice(0, 3).concat(fields.slice(0, 6)), 16, y, W - 16, 1, f, true);
  pg.ct('送出申請', W / 2, y, 16, 'text');
}

function membership(pg: Pg): void {
  const { r, W } = pg;
  const brand = r.pick(MEMBER);
  let y = mShell(pg, brand, { tabs: ['首頁', '點數', '優惠券', '門市', '會員'] });
  // 標頭右側：硬幣圖示旁的小數字，沒有標籤，可能是餘額也可能是別的 → optional
  if (r.chance(0.4)) {
    pg.icon(W - 90, 54, 18);
    pg.t(withCommas(r.int(10, 3000)), W - 68, 56, 13, 'balance_unlabeled', { optional: true });
  }
  const name = fakeName(r);
  pg.icon(16, y, 36);
  pg.t(r.pick(['金卡會員', '一般會員', '鑽石會員', 'VIP']), 60, y, 13, 'text');
  pg.t(r.chance(0.5) ? maskName(r, name) : name, 60, y + 18, 16, 'pii_value');
  y += 48;
  const mno = r.digits(r.pick([10, 13]));
  y = pg.mrow('會員編號', mno, y, 'account');
  pg.ct(mno.replace(/(\d{4})(?=\d)/g, '$1 '), W / 2, y + 6, 12, 'account');
  y += 34;
  const pts = r.int(50, 60000);
  pg.t(r.pick(['可用點數', '目前點數', '點數餘額']), 16, y, 13, 'label');
  pg.t(withCommas(pts), 16, y + 20, 26, 'balance_labeled');
  pg.t('點', 16 + textWidth(withCommas(pts), 26) + 6, y + 30, 13, 'text');
  pg.rt('兌換', W - 16, y + 26, 13, 'text');
  y += 66;
  pg.t(`${withCommas(r.int(10, Math.max(10, Math.min(pts, 2000))))} 點將於 ${pg.date(2026, 2027)} 到期`, 16, y, 13, 'balance_labeled');
  y += 28;
  y = pg.mrow(r.pick(['購物金', '儲值金餘額']), pg.amt(money(r, 0, 5000)), y, 'balance_labeled');
  if (r.chance(0.5)) {
    // 儲值卡卡面：只有大字金額，沒有標籤 → balance_unlabeled
    pg.icon(16, y, 40, 26);
    pg.t(pg.amt(money(r, 0, 3000), 'dollar'), 66, y + 2, 20, 'balance_unlabeled');
    y += 40;
  }
  pg.t('近期紀錄', 16, y, 15, 'text');
  y += 28;
  for (let i = 0, n = r.int(2, 4); i < n && y < pg.maxY - 50; i++) {
    const earn = r.chance(0.7);
    pg.t(`${pg.date()} ${r.pick(STORE_BR)}`, 16, y, 12, 'text');
    pg.t(`消費 ${pg.amt(money(r, 35, 3000))}`, 16, y + 18, 14, 'other_amount', { inline: true });
    pg.rt(earn ? `+${r.int(1, 120)} 點` : `-${r.int(50, 500)} 點`, W - 16, y + 10, 14, 'other_amount');
    y += 46;
  }
  pg.t(r.pick(['滿 500 折 50', '第二杯半價', '生日禮 200 點']), 16, y, 13, 'text');
  pg.rt(`有效期限 ${pg.date()}`, W - 16, y, 12, 'text');
}

function lockscreen(pg: Pg): void {
  const { r, W, H } = pg;
  pg.t(r.pick(TELCO), 20, 14, 13, 'text');
  pg.rt(`${r.int(15, 100)}%`, W - 20, 15, 12, 'text');
  pg.ct(`${r.int(1, 12)}月${r.int(1, 28)}日 星期${WEEK[r.int(0, 6)]}`, W / 2, 84, 18, 'text');
  pg.ct(`${p2(r.int(6, 23))}:${p2(r.int(0, 59))}`, W / 2, 110, 72, 'text');
  let y = 214;
  if (r.chance(0.6)) {
    pg.ct(r.pick([`${r.pick(['臺北', '臺中', '高雄', '新竹'])} ${r.int(12, 30)}°C 多雲`, `下一個行程 ${clock(r)} ${r.pick(['牙醫回診', '繳房租', '家長會', '取包裹'])}`]), W / 2, y, 13, 'text');
    y += 30;
  }
  pg.maxY = H - 50;
  let ago = 0;
  for (let k = 0; ; k++) {
    ago += k === 0 ? 0 : r.int(1, 40);
    const when = k === 0 ? '現在' : ago < 60 ? `${ago} 分鐘前` : ago < 300 ? `${Math.floor(ago / 60)} 小時前` : '昨天';
    const n = notif(pg);
    const lines = wrap(n.body, 14, W - 50);
    const two = lines.length > 1;
    const ch = two ? 112 : 92;
    if (y + ch > pg.maxY) break;
    pg.icon(24, y + 12, 22);
    pg.t(n.app, 54, y + 14, 13, 'notification_meta', { optional: true }, W - 100);
    pg.rt(when, W - 26, y + 14, 12, 'notification_meta', { optional: true });
    pg.t(n.title, 24, y + 40, 15, 'notification_text', {}, W - 26);
    pg.t(lines[0] as string, 24, y + 64, 14, 'notification_text', {}, W - 26);
    if (two) pg.t(lines.slice(1).join(''), 24, y + 84, 14, 'notification_text', {}, W - 26);
    y += ch + 10;
    if (r.chance(0.2) && y + 20 < pg.maxY) {
      pg.ct(`還有 ${r.int(2, 6)} 則通知`, W / 2, y - 6, 11, 'notification_meta', { optional: true });
      y += 14;
    }
  }
  pg.maxY = H;
  pg.ct('向上滑動以解鎖', W / 2, H - 36, 13, 'text');
}

// ---------- 版型表 ----------
type Spec = { name: string; frame: 'desktop' | 'mobile' | 'both'; form: boolean; fn: (pg: Pg) => void };
const LAYOUTS: Spec[] = [
  { name: 'telecom_bill', frame: 'both', form: false, fn: telecomBill },
  { name: 'utility_bill', frame: 'both', form: false, fn: utilityBill },
  { name: 'insurance_policy', frame: 'desktop', form: false, fn: insurancePolicy },
  { name: 'insurance_claim_status', frame: 'mobile', form: false, fn: insuranceClaimStatus },
  { name: 'insurance_claim_form', frame: 'desktop', form: true, fn: insuranceClaimForm },
  { name: 'clinic_appointment', frame: 'desktop', form: false, fn: clinicAppointment },
  { name: 'nhi_records', frame: 'desktop', form: false, fn: nhiRecords },
  { name: 'clinic_first_visit_form', frame: 'mobile', form: true, fn: clinicFirstVisitForm },
  { name: 'tax_filing', frame: 'desktop', form: false, fn: taxFiling },
  { name: 'household_apply_form', frame: 'desktop', form: true, fn: householdApplyForm },
  { name: 'vehicle_dmv', frame: 'desktop', form: false, fn: vehicleDmv },
  { name: 'parcel_tracking', frame: 'both', form: false, fn: parcelTracking },
  { name: 'food_delivery_order', frame: 'mobile', form: false, fn: foodDeliveryOrder },
  { name: 'delivery_chat', frame: 'mobile', form: false, fn: deliveryChat },
  { name: 'ride_hailing', frame: 'mobile', form: false, fn: rideHailing },
  { name: 'student_grades', frame: 'desktop', form: false, fn: studentGrades },
  { name: 'tuition_payment', frame: 'desktop', form: false, fn: tuitionPayment },
  { name: 'payslip', frame: 'desktop', form: false, fn: payslip },
  { name: 'rental_management', frame: 'desktop', form: false, fn: rentalManagement },
  { name: 'rental_application_form', frame: 'both', form: true, fn: rentalApplicationForm },
  { name: 'membership_loyalty', frame: 'mobile', form: false, fn: membership },
  { name: 'lockscreen_notifications', frame: 'mobile', form: false, fn: lockscreen },
];

// ---------- 自訂 OCR 混淆（真值不變）----------
function ocrConfuse(r: Rng, boxes: TextBox[], p: number): void {
  for (const b of boxes) {
    if (!r.chance(p)) continue;
    let s = b.text;
    switch (r.int(0, 5)) {
      case 0:
        s = s.replace(/：/g, ':');
        break;
      case 1:
        s = s.replace(/ /g, '');
        break;
      case 2:
        s = s.replace(/[0-9]/g, (d) => String.fromCharCode(d.charCodeAt(0) + 0xfee0));
        break;
      case 3:
        s = s.replace(/,/g, r.pick(['.', '，', '']));
        break;
      case 4:
        s = s.replace(/\$/g, r.pick(['S', '$ ']));
        break;
      default:
        s = s.replace(/[:：]\s*/g, '');
    }
    if (s && s !== b.text) {
      b.text = s;
      b.confidence = Math.max(0.5, Math.round((b.confidence - 0.1) * 1000) / 1000);
    }
  }
}

export const TRAIN_X_LAYOUTS: readonly string[] = LAYOUTS.map((l) => l.name);

export function generateTrainX(seed: number, count: number): Scene[] {
  const top = new Rng(seed);
  const out: Scene[] = [];
  let queue: Spec[] = [];
  for (let i = 0; i < count; i++) {
    if (queue.length === 0) queue = shuffle(top, LAYOUTS);
    const spec = queue.pop() as Spec;
    const r = new Rng((Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(i + 1, 0x85ebca6b)) >>> 0);
    const mobile = spec.frame === 'mobile' || (spec.frame === 'both' && r.chance(0.5));
    const [W, H] = r.pick(mobile ? MOBILE : DESKTOP);
    const id = `tx-${i}`;
    const pg = new Pg(r, id, W, H, mobile);
    spec.fn(pg);
    pg.maxY = H;
    if (spec.name !== 'lockscreen_notifications') {
      if (!mobile && r.chance(0.18)) deskToast(pg);
      else if (mobile && r.chance(0.15)) mBanner(pg);
    }
    if (r.chance(0.2)) ocrNoise(r, pg.b.boxes, 0.08);
    if (r.chance(0.25)) ocrConfuse(r, pg.b.boxes, 0.1);
    out.push({
      id,
      layout: spec.name,
      split: 'dev',
      width: W,
      height: H,
      ctx: { frameWidth: W, frameHeight: H, locale: 'zh-TW' },
      boxes: pg.b.boxes,
      truth: pg.b.truth,
      icons: pg.b.icons,
      isPiiForm: spec.form,
    });
  }
  return out;
}
