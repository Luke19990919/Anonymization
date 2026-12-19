/**
 * train-z4：HR 與後台行政畫面的合成截圖場景（盲測評估用）。
 *
 * 主題：員工名冊、排班、請假／加班／薪資／報銷審核、權限與稽核紀錄、到職／離職作業、組織圖、
 * HR 服務台、福利與保險、出勤月報、健檢與職災、門禁與停車證、外籍員工證件、餐卡……
 *
 * 只用合成假資料（../fake.js 與本檔的隨機產生器），不對應任何真實個人；email 只用 example.* 網域。
 * 標註依 ANNOTATION-GUIDE v3.1；版型清單、雜訊與判斷原則見同目錄 README.md。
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
  fakeTwId,
  fmtAmount,
  maskMiddle,
  ocrNoise,
  textWidth,
  twIdCheckDigit,
  withCommas,
} from '../fake.js';
import type { AmountStyle } from '../fake.js';

// =====================================================================
// 基本型別與排版引擎
// =====================================================================

type X = Partial<Truth>;
/** 一段文字：純字串（標籤／說明）或帶真值類別的值。 */
type Part = string | { v: string; k: TruthKind; e?: X | undefined };
type Ch = { c: string; s: number };
type Span = { k: TruthKind; e: X; len: number };
/** 版面區域（虛擬座標；b = 下緣）。 */
type Area = { x: number; y: number; w: number; b: number };
type Lang = 'zh' | 'en' | 'bi';
type Mode = 'right' | 'below' | 'inline' | 'glued' | 'nolabel';

/** 這些類別被切斷時不標 fragment（不是「值」）。 */
const NO_FRAG = new Set<TruthKind>(['label', 'text', 'placeholder', 'notification_meta']);

const lh = (f: number): number => Math.round(f * 1.2);
const cw = (c: string, f: number): number => (c.charCodeAt(0) <= 0xff ? f * 0.56 : f);
function widthOf(chs: readonly Ch[], f: number): number {
  let w = 0;
  for (const c of chs) w += cw(c.c, f);
  return Math.round(w);
}
function hit(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
function at<T>(arr: readonly T[], i: number): T {
  return arr[i] as T;
}
function joinParts(parts: readonly Part[]): string {
  return parts.map((x) => (typeof x === 'string' ? x : x.v)).join('');
}

function explode(parts: readonly Part[]): { chs: Ch[]; spans: Span[] } {
  const chs: Ch[] = [];
  const spans: Span[] = [];
  for (const pt of parts) {
    if (typeof pt === 'string') {
      for (const c of pt) chs.push({ c, s: -1 });
    } else {
      const idx = spans.length;
      const arr = [...pt.v];
      spans.push({ k: pt.k, e: pt.e ?? {}, len: arr.filter((c) => c.trim() !== '').length });
      for (const c of arr) chs.push({ c, s: idx });
    }
  }
  return { chs, spans };
}

/** 以「…」截斷到 maxW 以內。 */
function ellipsize(chs: readonly Ch[], f: number, maxW: number): Ch[] {
  const ell = cw('…', f);
  let w = 0;
  let n = 0;
  for (const c of chs) {
    const d = cw(c.c, f);
    if (Math.round(w + d + ell) > maxW) break;
    w += d;
    n++;
  }
  if (n === 0) return [];
  const out = chs.slice(0, n);
  while (out.length > 0 && at(out, out.length - 1).c === ' ') out.pop();
  out.push({ c: '…', s: -1 });
  return out;
}

/** 偵錯用：檢查腳本可在 globalThis.__z4dbg 收集因重疊而被丟棄的方框數。 */
function dbg(key: string): void {
  const g = globalThis as { __z4dbg?: Record<string, number> };
  if (g.__z4dbg) g.__z4dbg[key] = (g.__z4dbg[key] ?? 0) + 1;
}

/**
 * 一張截圖。版面以「虛擬頁面」座標排版（VW × VH），影格只看得到 [cl, cl+W] × [ct, ct+H]：
 * cl／ct 模擬視窗被捲動或裁切（左／上被切掉），cr 模擬頁面比影格寬（右側被切掉）。
 * 跨出影格邊緣的方框會被切成半框，值的半框標 fragment。
 */
class Page {
  readonly sb: SceneBuilder;
  readonly icons: Rect[] = [];
  readonly W: number;
  readonly H: number;
  readonly cl: number;
  readonly ct: number;
  readonly VW: number;
  readonly VH: number;
  readonly cap = 690;
  readonly name: string;
  layer = 0;
  private occ: { r: Rect; layer: number }[] = [];

  constructor(r: Rng, prefix: string, W: number, H: number, cl: number, ct: number, cr: number, name: string) {
    this.sb = new SceneBuilder(r, prefix);
    this.W = W;
    this.H = H;
    this.cl = cl;
    this.ct = ct;
    this.VW = W + cl + cr;
    this.VH = H + ct;
    this.name = name;
  }

  get count(): number {
    return this.sb.boxes.length;
  }

  /** 遮擋區（modal、抽屜、通知橫幅）：layer 較低的方框落在這裡就看不到。 */
  occlude(x: number, y: number, w: number, h: number, layer: number): void {
    this.occ.push({ r: { x: Math.round(x - this.cl), y: Math.round(y - this.ct), w: Math.round(w), h: Math.round(h) }, layer });
  }

  private blocked(rect: Rect): boolean {
    for (const o of this.occ) if (o.layer > this.layer && hit(rect, o.r)) return true;
    for (const ic of this.icons) if (hit(rect, ic)) {
      dbg(`${this.name}:icon`);
      return true;
    }
    for (const b of this.sb.boxes) if (hit(rect, b.rect)) {
      dbg(`${this.name}:overlap`);
      return true;
    }
    return false;
  }

  icon(x: number, y: number, w: number, h: number): void {
    let X = Math.round(x - this.cl);
    let Y = Math.round(y - this.ct);
    let w2 = Math.round(w);
    let h2 = Math.round(h);
    if (X < 0) {
      w2 += X;
      X = 0;
    }
    if (Y < 0) {
      h2 += Y;
      Y = 0;
    }
    w2 = Math.min(w2, this.W - X);
    h2 = Math.min(h2, this.H - Y);
    if (w2 < 4 || h2 < 4) return;
    const rect = { x: X, y: Y, w: w2, h: h2 };
    for (const o of this.occ) if (o.layer > this.layer && hit(rect, o.r)) return;
    for (const b of this.sb.boxes) if (hit(rect, b.rect)) return;
    for (const ic of this.icons) if (hit(rect, ic)) return;
    this.icons.push(rect);
  }

  add(text: string, x: number, y: number, f: number, k: TruthKind, e: X = {}, maxW?: number): TextBox | null {
    return this.put([{ v: text, k, e }], x, y, f, maxW);
  }

  put(parts: readonly Part[], x: number, y: number, f: number, maxW?: number, fb: TruthKind = 'text'): TextBox | null {
    const { chs, spans } = explode(parts);
    const list = maxW !== undefined && widthOf(chs, f) > maxW ? ellipsize(chs, f, maxW) : chs;
    return this.emit(list, spans, x, y, f, fb);
  }

  /** 切邊、檢查重疊，並依實際看得到的字決定真值（kind／inline／fragment）。 */
  emit(src: readonly Ch[], spans: readonly Span[], x: number, y: number, f: number, fb: TruthKind): TextBox | null {
    if (this.count >= this.cap || src.length === 0) return null;
    const h = lh(f);
    const Y = Math.round(y - this.ct);
    if (Y < 0 || Y + h > this.H) return null;
    const chs = src.slice();
    let X = x - this.cl;
    const dropHead = (): void => {
      const c = chs.shift();
      if (c) X += cw(c.c, f);
    };
    while (chs.length > 0 && at(chs, 0).c === ' ') dropHead();
    while (chs.length > 0 && X < 0) dropHead();
    while (chs.length > 0 && at(chs, 0).c === ' ') dropHead();
    X = Math.max(0, Math.round(X));
    const trimTail = (): void => {
      while (chs.length > 0 && at(chs, chs.length - 1).c === ' ') chs.pop();
    };
    trimTail();
    while (chs.length > 0 && X + widthOf(chs, f) > this.W) chs.pop();
    trimTail();
    const text = chs.map((c) => c.c).join('');
    if (text.replace(/[…\s]/g, '') === '') return null;
    const rect: Rect = { x: X, y: Y, w: textWidth(text, f), h };
    if (rect.x + rect.w > this.W) return null;
    if (this.blocked(rect)) return null;

    const cnt: number[] = spans.map(() => 0);
    for (const c of chs) if (c.s >= 0 && c.c.trim() !== '') cnt[c.s] = (cnt[c.s] ?? 0) + 1;
    let best = -1;
    let bestScore = -1;
    spans.forEach((sp, i) => {
      const n = cnt[i] ?? 0;
      if (n === 0) return;
      const sc = (SENSITIVE_KINDS.has(sp.k) ? 1e6 : 0) + n;
      if (sc > bestScore) {
        bestScore = sc;
        best = i;
      }
    });
    let kind: TruthKind = fb;
    const extra: X = {};
    if (best >= 0) {
      const sp = at(spans, best);
      kind = sp.k;
      Object.assign(extra, sp.e);
      const other = chs.some((c) => c.s !== best && c.c.trim() !== '' && c.c !== '…');
      if (other && SENSITIVE_KINDS.has(kind)) extra.inline = true;
      if ((cnt[best] ?? 0) < sp.len && !NO_FRAG.has(kind)) extra.fragment = true;
    }
    return this.sb.add(text, X, Y, f, kind, extra);
  }
}

// =====================================================================
// 場景內容脈絡
// =====================================================================

type S = {
  r: Rng;
  p: Page;
  fs: number;
  pad: number;
  lang: Lang;
  idFmt: number;
  userFmt: number;
  domain: string;
  dateFmt: number;
  month: number;
  amt: AmountStyle;
  modes: Mode[];
};

/** 一般 UI 字串（bi 時用中文）。 */
function L(s: S, zh: string, en: string): string {
  return s.lang === 'en' ? en : zh;
}
/** 欄位標籤／表頭（bi 時中英並列）。 */
function H(s: S, zh: string, en: string): string {
  return s.lang === 'zh' ? zh : s.lang === 'en' ? en : `${zh} ${en}`;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}
function hm(r: Rng): string {
  return `${pad2(r.int(7, 22))}:${pad2(r.int(0, 59))}`;
}
function hms(r: Rng): string {
  return `${pad2(r.int(0, 23))}:${pad2(r.int(0, 59))}:${pad2(r.int(0, 59))}`;
}
function dstr(s: S, y: number, m: number, d: number): string {
  const mm = pad2(m);
  const dd = pad2(d);
  switch (s.dateFmt) {
    case 0:
      return `${y}/${mm}/${dd}`;
    case 1:
      return `${y}-${mm}-${dd}`;
    case 2:
      return `${y - 1911}/${mm}/${dd}`;
    default:
      return `${mm}/${dd}/${y}`;
  }
}
function rdate(s: S, y0 = 2026, y1 = 2026): string {
  return dstr(s, s.r.int(y0, y1), s.r.int(1, 12), s.r.int(1, 28));
}
function md(s: S): string {
  return `${pad2(s.month)}/${pad2(s.r.int(1, 28))}`;
}
function money(s: S, n: number, dec = 0): string {
  return fmtAmount(s.r, n, s.amt, dec);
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
function sampleOrdered<T>(r: Rng, arr: readonly T[], n: number): T[] {
  const idx = shuffle(r, arr.map((_, i) => i))
    .slice(0, n)
    .sort((a, b) => a - b);
  return idx.map((i) => at(arr, i));
}
function splitH(a: Area, frac: number, gap: number): [Area, Area] {
  const w1 = Math.round((a.w - gap) * frac);
  return [
    { x: a.x, y: a.y, w: w1, b: a.b },
    { x: a.x + w1 + gap, y: a.y, w: a.w - w1 - gap, b: a.b },
  ];
}
function maybeSplit(a: Area, on: boolean, frac: number, gap: number): [Area, Area | null] {
  if (!on) return [a, null];
  const [l, rr] = splitH(a, frac, gap);
  return [l, rr];
}
function inner(a: Area, pad: number): Area {
  return { x: a.x + pad, y: a.y + pad, w: a.w - 2 * pad, b: a.b - pad };
}

// =====================================================================
// 詞彙與假資料（全部合成）
// =====================================================================

const PRODUCTS = ['eHR 人資雲', 'PeopleDesk', 'HRone', 'Workforce Hub', '人資行政平台', 'BackOffice Admin', '智慧人事 iHR', 'TalentOps', '雲端差勤系統', 'StaffBase Console'];
const ADMIN_ROLES = ['HR 管理員', '系統管理員', 'Payroll Admin', '人資專員', 'Super Admin', '薪資主辦'];
const MENU_ZH = ['總覽', '員工資料', '組織架構', '出勤管理', '排班管理', '請假審核', '加班審核', '薪資作業', '費用報銷', '福利管理', '教育訓練', '權限管理', '稽核紀錄', '報表中心', '系統設定'];
const MENU_EN = ['Overview', 'Employees', 'Org chart', 'Attendance', 'Scheduling', 'Leave', 'Overtime', 'Payroll', 'Expenses', 'Benefits', 'Training', 'Access control', 'Audit log', 'Reports', 'Settings'];
const DEPTS_ZH = ['人力資源部', '財務部', '資訊部', '業務一部', '業務二部', '研發中心', '客服中心', '法務室', '採購部', '行銷部', '生產管理部', '品保部', '總務部', '稽核室', '物流中心'];
const DEPTS_EN = ['HR', 'Finance', 'IT', 'Sales I', 'Sales II', 'R&D', 'Customer Care', 'Legal', 'Procurement', 'Marketing', 'Production', 'QA', 'General Affairs', 'Logistics'];
const TITLES_ZH = ['專員', '資深專員', '工程師', '資深工程師', '經理', '副理', '課長', '組長', '助理', '主任', '協理', '處長', '技術員', '業務代表', '實習生'];
const TITLES_EN = ['Specialist', 'Senior Specialist', 'Engineer', 'Senior Engineer', 'Manager', 'Assistant Manager', 'Team Lead', 'Assistant', 'Director', 'Technician', 'Account Executive', 'Intern', 'Analyst'];
const EN_FIRST = ['Amy', 'Ken', 'Jason', 'Mei', 'Kevin', 'Iris', 'Tony', 'Grace', 'Vivian', 'Eric', 'Sandy', 'Allen', 'Joyce', 'Peter', 'Wendy', 'Leo', 'Cindy', 'Ryan', 'Tina', 'Howard', 'Zoe', 'Ivan', 'Nina', 'Owen', 'Ruby', 'Sean', 'Elsa', 'Frank', 'Hank', 'Jenny'];
const EN_LAST = ['Chen', 'Lin', 'Huang', 'Chang', 'Lee', 'Wang', 'Wu', 'Liu', 'Tsai', 'Yang', 'Hsu', 'Cheng', 'Hsieh', 'Kuo', 'Hung', 'Tseng', 'Chiu', 'Liao', 'Lai', 'Chou', 'Yeh', 'Su', 'Lu', 'Ko'];
const SITES = ['台北總部', '新竹廠', '台中營運中心', '高雄物流中心', '桃園一廠', '內湖辦公室'];
const OFFICES = ['台北總部 12F', '台北總部 8F', '新竹廠 A 棟', '台中營運中心', '高雄辦公室', 'Remote'];
const BANKS = ['(004) 臺灣銀行', '(006) 合作金庫', '(007) 第一銀行', '(008) 華南銀行', '(012) 台北富邦', '(013) 國泰世華', '(017) 兆豐銀行', '(700) 中華郵政', '(812) 台新銀行', '(822) 中國信託'];
const DIAG = ['急性腸胃炎', '上呼吸道感染', '流行性感冒', '偏頭痛', '腰椎間盤突出', '右踝扭傷', '急性結膜炎', '帶狀皰疹', 'COVID-19 確診', '急性支氣管炎', '胃食道逆流', '發燒、咳嗽', '牙周膿腫', '泌尿道感染', '左手腕骨折', '焦慮症回診', '過敏性鼻炎', '高血壓'];
const DIAG_EN = ['acute gastroenteritis', 'influenza', 'migraine', 'sprained ankle', 'acute bronchitis', 'fever and cough', 'herpes zoster'];
const LEAVE_ZH = ['特休', '特休', '事假', '病假', '病假', '婚假', '喪假', '公假', '產假', '陪產檢及陪產假', '生理假', '家庭照顧假', '補休'];
const LEAVE_EN = ['Annual', 'Annual', 'Personal', 'Sick', 'Sick', 'Marriage', 'Bereavement', 'Official', 'Maternity', 'Paternity', 'Family care', 'Comp-off'];
const REASONS_ZH = ['家庭因素', '處理私人事務', '出國旅遊', '搬家', '參加婚禮', '小孩學校活動', '返鄉', '辦理證件', '年度休假', '陪同家人', '—'];
const REASONS_EN = ['Family matters', 'Personal errands', 'Vacation', 'Moving house', 'Wedding', 'School event', '—'];
const ABNORMAL = ['血壓偏高', '總膽固醇過高', '脂肪肝', '尿酸偏高', '空腹血糖偏高', '肝功能異常', '貧血', '視力不良', '心電圖異常', 'BMI 過高', '聽力異常', '三酸甘油酯過高'];
const CLINICS = ['康安醫院健檢中心', '仁心聯合診所', '晨光醫學中心', '佑民醫院', '安和診所', '和平紀念醫院'];
const ROLES_ZH = ['系統管理員', 'HR 管理員', '薪資專員', '部門主管', '一般員工', '稽核人員', '唯讀檢視'];
const ROLES_EN = ['Admin', 'HR Admin', 'Payroll Specialist', 'Manager', 'Employee', 'Auditor', 'Read-only'];
const PERMS_ZH = ['檢視員工資料', '編輯員工資料', '檢視薪資', '編輯薪資', '核准請假', '核准加班', '匯出報表', '管理帳號', '檢視稽核紀錄', '設定組織架構', '管理福利方案', '檢視健檢資料'];
const PERMS_EN = ['View employees', 'Edit employees', 'View payroll', 'Edit payroll', 'Approve leave', 'Approve overtime', 'Export reports', 'Manage users', 'View audit log', 'Edit org chart', 'Manage benefits', 'View health data'];
const REPORTS_ZH = ['11 月薪資明細', '員工通訊錄', '出勤異常報表', '年度特休統計', '離職率分析', '加班時數排行'];
const REPORTS_EN = ['Payroll details Nov', 'Staff directory', 'Attendance exceptions', 'PTO summary', 'Turnover analysis'];
const SUBJ_ZH = ['薪資單疑問', '更新通訊地址', '申請在職證明', '眷屬加保', '加班費計算', '請假天數更正', '薪轉帳戶變更', '扣繳憑單補發', '勞退自提比例調整', '緊急聯絡人更新', '識別證遺失補辦'];
const SUBJ_EN = ['Payslip question', 'Address change', 'Employment certificate', 'Add a dependent', 'Overtime pay', 'Leave balance correction', 'Change payroll account', 'Tax form reissue', 'Emergency contact update', 'Lost badge'];
const EXP_ZH = ['交通費', '住宿費', '餐費', '差旅費', '文具用品', '交際費', '教育訓練費', '郵電費', '計程車資'];
const EXP_EN = ['Transport', 'Lodging', 'Meals', 'Travel', 'Office supplies', 'Entertainment', 'Training', 'Postage', 'Taxi'];
const DOORS = ['1F 大廳閘門', 'B1 停車場入口', '8F 機房', '3F 辦公區東側', '5F 檔案室', '廠區側門', '12F 主管辦公室', 'B2 機車出入口'];
const CITY = ['臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市', '新竹縣', '基隆市', '彰化縣', '宜蘭縣'];
const DIST = ['中正區', '大安區', '板橋區', '中壢區', '西屯區', '東區', '前鎮區', '竹北市', '北區', '三民區'];
const ROAD = ['中山路', '民生東路', '和平西路', '復興北路', '光復路', '自由路', '建國路', '文化路', '成功路', '中華路', '民權路'];
const AGENCIES = ['宏達人力仲介', '永信國際人力', '安順人力資源', '大成仲介'];

const PL = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
function letters(r: Rng, n: number): string {
  let t = '';
  for (let i = 0; i < n; i++) t += PL.charAt(r.int(0, PL.length - 1));
  return t;
}

type Person = { cn: string; en: string; id: string; user: string; email: string; mobile: string; ext: string; dept: string; title: string; hire: string };

function enName(r: Rng): string {
  return `${r.pick(EN_FIRST)} ${r.pick(EN_LAST)}`;
}
function anyName(s: S): string {
  return s.lang === 'en' ? (s.r.chance(0.7) ? enName(s.r) : fakeName(s.r)) : s.r.chance(0.85) ? fakeName(s.r) : enName(s.r);
}
function pickName(s: S, q: Person): string {
  return s.lang === 'en' ? (s.r.chance(0.7) ? q.en : q.cn) : s.r.chance(0.85) ? q.cn : q.en;
}
function dept(s: S): string {
  return s.lang === 'en' || s.r.chance(0.15) ? s.r.pick(DEPTS_EN) : s.r.pick(DEPTS_ZH);
}
function jobTitle(s: S): string {
  return s.lang === 'en' || s.r.chance(0.15) ? s.r.pick(TITLES_EN) : s.r.pick(TITLES_ZH);
}
function empId(s: S): string {
  const r = s.r;
  switch (s.idFmt) {
    case 0:
      return `E${r.digits(5)}`;
    case 1:
      return `A${r.digits(7)}`;
    case 2:
      return `${r.int(2009, 2026)}${r.digits(4)}`;
    case 3:
      return `TW${r.digits(6)}`;
    case 4:
      return `HQ-${r.digits(4)}`;
    case 5:
      return r.digits(8);
    case 6:
      return `EMP-${r.digits(6)}`;
    default:
      return `${r.pick(['N', 'S', 'C'])}${r.digits(6)}`;
  }
}
function username(s: S, first: string, last: string): string {
  const r = s.r;
  const f = first.toLowerCase();
  const l = last.toLowerCase();
  switch (s.userFmt) {
    case 0:
      return `${f}.${l}`;
    case 1:
      return `${f.slice(0, 1)}${l}${r.chance(0.3) ? r.digits(2) : ''}`;
    case 2:
      return `CORP\\${f}.${l}`;
    case 3:
      return `${l}${r.digits(4)}`;
    default:
      return `${l}.${f.slice(0, 2)}${r.digits(2)}`;
  }
}
function workEmail(s: S, first: string, last: string): string {
  const r = s.r;
  const u = r.chance(0.7) ? `${first}.${last}` : `${first.slice(0, 1)}${last}${r.chance(0.4) ? r.digits(2) : ''}`;
  return `${u.toLowerCase()}@${s.domain}`;
}
/** 組織的角色信箱（guide v3.1 §3：email + optional）。 */
function roleEmail(s: S): string {
  return `${s.r.pick(['hr', 'payroll', 'noreply', 'benefits', 'it-helpdesk', 'service', 'hr-service', 'recruit'])}@${s.domain}`;
}
function person(s: S): Person {
  const r = s.r;
  const first = r.pick(EN_FIRST);
  const last = r.pick(EN_LAST);
  const cn = fakeName(r);
  const id = empId(s);
  const user = username(s, first, last);
  const email = workEmail(s, first, last);
  return {
    cn,
    en: `${first} ${last}`,
    id,
    user,
    email,
    mobile: fakeMobile(r),
    ext: r.chance(0.6) ? r.digits(4) : `#${r.digits(3)}`,
    dept: dept(s),
    title: jobTitle(s),
    hire: rdate(s, 2009, 2026),
  };
}
function plate(r: Rng): string {
  return r.pick([
    () => `${letters(r, 3)}-${r.digits(4)}`,
    () => `${r.digits(4)}-${letters(r, 2)}`,
    () => `${letters(r, 2)}-${r.digits(4)}`,
    () => `${letters(r, 3)}-${r.digits(3)}`,
    () => `${r.digits(3)}-${letters(r, 3)}`,
  ])();
}
function arcNo(r: Rng): string {
  if (r.chance(0.6)) {
    const f9 = letters(r, 1) + r.pick(['8', '9']) + r.digits(7);
    return f9 + String(twIdCheckDigit(f9));
  }
  return `${letters(r, 1)}${r.pick(['A', 'B', 'C', 'D'])}${r.digits(8)}`;
}
function passportNo(r: Rng): string {
  return r.pick([() => `3${r.digits(8)}`, () => `${letters(r, 1)}${r.digits(7)}`, () => `${letters(r, 2)}${r.digits(7)}`, () => `P${r.digits(7)}${letters(r, 1)}`])();
}
function maskedId(r: Rng, id: string): string {
  return r.pick([maskMiddle(id, 3, 3), maskMiddle(id, 4, 2), maskMiddle(id, 1, 4, '•'), `${id.slice(0, 2)}******${id.slice(-2)}`]);
}
function itin(r: Rng): string {
  return r.chance(0.45) ? `9${r.digits(2)}-${r.pick(['70', '78', '88', '93'])}-${r.digits(4)}` : r.pick([`•••-••-${r.digits(4)}`, `XXX-XX-${r.digits(4)}`, `***-**-${r.digits(4)}`]);
}
function badgeNo(r: Rng): string {
  return r.pick([() => `00${r.digits(8)}`, () => `${r.digits(3)},${r.digits(5)}`, () => `${letters(r, 1)}${r.digits(7)}`])();
}
function nhiNo(r: Rng): string {
  return `0000 ${r.digits(4)} ${r.digits(4)}`;
}
function ticketNo(s: S, pre: string): string {
  const r = s.r;
  return r.pick([() => `${pre}-2026-${r.digits(5)}`, () => `${pre}2026${pad2(s.month)}${pad2(r.int(1, 28))}-${r.digits(3)}`, () => `${pre}#${r.digits(5)}`])();
}
function tempPassword(r: Rng): string {
  const al = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789#@!$%';
  let t = '';
  const n = r.int(9, 12);
  for (let i = 0; i < n; i++) t += al.charAt(r.int(0, al.length - 1));
  return t;
}
function backupCode(r: Rng): string {
  const al = 'abcdefghjkmnpqrstuvwxyz23456789';
  let t = '';
  for (let i = 0; i < 8; i++) t += al.charAt(r.int(0, al.length - 1));
  return r.pick([`${r.digits(4)}-${r.digits(4)}`, `${r.digits(4)} ${r.digits(4)}`, `${t.slice(0, 4)}-${t.slice(4)}`, r.digits(8)]);
}
function streetAddr(r: Rng): string {
  const sec = r.chance(0.4) ? `${r.pick(['一', '二', '三'])}段` : '';
  const lane = r.chance(0.4) ? `${r.int(1, 300)}巷` : '';
  const fl = r.chance(0.6) ? `${r.int(2, 18)}樓` : '';
  return `${r.pick(ROAD)}${sec}${lane}${r.int(1, 400)}號${fl}`;
}
/** 公司／院所等營業場所地址（guide v3.1 §2：text）。 */
function bizAddr(r: Rng): string {
  return `${r.pick(CITY)}${r.pick(DIST)}${r.pick(ROAD)}${r.int(1, 300)}號`;
}
function foreignName(r: Rng): string {
  return r.pick([
    () => `${r.pick(['NGUYEN', 'TRAN', 'LE', 'PHAM', 'HOANG', 'VU'])} ${r.pick(['VAN', 'THI', 'DUC', 'MINH'])} ${r.pick(['AN', 'BINH', 'HOA', 'LAN', 'TUAN', 'HUNG', 'LINH'])}`,
    () => `${r.pick(['SITI', 'DEWI', 'PUTRI', 'AGUS', 'BUDI', 'RINA'])} ${r.pick(['RAHAYU', 'LESTARI', 'SANTOSO', 'WATI', 'HARTONO'])}`,
    () => `${r.pick(['SANTOS', 'REYES', 'CRUZ', 'BAUTISTA', 'GARCIA'])}, ${r.pick(['MARIA', 'JOSE', 'ANGELICA', 'MARK', 'JOY'])}`,
    () => `${r.pick(['SOMCHAI', 'ANAN', 'KANYA', 'NIRAN'])} ${r.pick(['SRISAI', 'BOONMA', 'KAEWKLA', 'CHAIYA'])}`,
    () => `${r.pick(['SMITH', 'MILLER', 'DAVIS', 'TANAKA', 'SATO', 'KIM', 'PARK'])} ${r.pick(['JOHN', 'EMILY', 'DANIEL', 'YUKI', 'MINJI', 'HARU', 'SARAH'])}`,
  ])();
}

// =====================================================================
// 共用元件
// =====================================================================

/** 自動換行（最多 maxLines 行，超過以「…」截斷）。被拆開的值每一段都會標 fragment。回傳占用高度。 */
function putWrap(s: S, parts: readonly Part[], x: number, y: number, f: number, maxW: number, maxLines: number, fb: TruthKind): number {
  const { chs, spans } = explode(parts);
  const step = lh(f) + Math.max(2, Math.round(f * 0.3));
  if (widthOf(chs, f) <= maxW) {
    s.p.emit(chs, spans, x, y, f, fb);
    return lh(f);
  }
  if (maxLines <= 1) {
    s.p.emit(ellipsize(chs, f, maxW), spans, x, y, f, fb);
    return lh(f);
  }
  const lines: Ch[][] = [];
  let cur: Ch[] = [];
  let w = 0;
  for (const c of chs) {
    const d = cw(c.c, f);
    if (cur.length > 0 && Math.round(w + d) > maxW) {
      let k = -1;
      if (c.c.charCodeAt(0) <= 0xff && c.c !== ' ') {
        for (let j = cur.length - 1; j > 0 && j >= cur.length - 18; j--) {
          if (at(cur, j).c === ' ') {
            k = j;
            break;
          }
        }
      }
      if (k > 0) {
        const rest = cur.slice(k + 1);
        lines.push(cur.slice(0, k));
        cur = rest;
        w = 0;
        for (const q of cur) w += cw(q.c, f);
      } else {
        lines.push(cur);
        cur = [];
        w = 0;
      }
      if (c.c === ' ' && cur.length === 0) continue;
    }
    cur.push(c);
    w += d;
  }
  if (cur.length > 0) lines.push(cur);
  let out = lines;
  if (lines.length > maxLines) {
    out = lines.slice(0, maxLines);
    const tail = ([] as Ch[]).concat(...lines.slice(maxLines - 1));
    out[maxLines - 1] = ellipsize(tail, f, maxW);
  }
  out.forEach((ln, i) => {
    s.p.emit(ln, spans, x, y + i * step, f, fb);
  });
  return (out.length - 1) * step + lh(f);
}

type KvOpt = {
  mode?: Mode | undefined;
  f?: number | undefined;
  vf?: number | undefined;
  vx?: number | undefined;
  maxW?: number | undefined;
  e?: X | undefined;
  wrap?: number | undefined;
  lineGap?: number | undefined;
};

/** 標籤 + 值。right：值在右；below：值在下；inline／glued：同一個框（glued 漏掉分隔與空白）；nolabel：OCR 沒抓到標籤。 */
function kv(s: S, x: number, y: number, label: string, v: string, k: TruthKind, o: KvOpt = {}): number {
  const { p, r } = s;
  const f = o.f ?? s.fs;
  const vf = o.vf ?? f;
  const maxW = o.maxW ?? p.VW;
  const mode = o.mode ?? r.pick(s.modes);
  const gapY = o.lineGap ?? Math.round(f * 0.55);
  const wrap = o.wrap ?? 1;
  const val: Part = { v, k, e: o.e ?? {} };
  if (mode === 'inline' || mode === 'glued') {
    const sep = mode === 'glued' ? '' : r.pick(['：', '：', ': ', ' ']);
    return y + putWrap(s, [label + sep, val], x, y, f, maxW, wrap, 'label') + gapY;
  }
  if (mode === 'nolabel') return y + putWrap(s, [val], x, y, vf, maxW, wrap, 'text') + gapY;
  if (mode === 'below') {
    const lf = f - 1;
    p.add(label, x, y, lf, 'label', {}, maxW);
    const vy = y + lh(lf) + Math.round(f * 0.25);
    return vy + putWrap(s, [val], x, vy, vf, maxW, wrap, 'text') + gapY;
  }
  const vx = o.vx ?? x + textWidth(label, f) + Math.round(f * 1.2);
  p.add(label, x, y, f, 'label', {}, vx - x - Math.round(f * 0.6));
  const hgt = putWrap(s, [val], vx, y, vf, x + maxW - vx, wrap, 'text');
  return y + Math.max(lh(f), hgt) + gapY;
}

type KvItem = { l: string; v: string; k: TruthKind; e?: X | undefined; wrap?: number | undefined };
function kvList(s: S, a: Area, y: number, items: readonly KvItem[], o: { mode?: Mode | undefined; f?: number | undefined; vf?: number | undefined } = {}): number {
  const { r } = s;
  const f = o.f ?? s.fs;
  const base = o.mode ?? r.pick(s.modes);
  let lw = 0;
  for (const it of items) lw = Math.max(lw, textWidth(it.l, f));
  lw = Math.min(a.w * 0.45, lw) + Math.round(f * 1.2);
  for (const it of items) {
    if (y + lh(f) > a.b) break;
    let mode: Mode = base;
    if (r.chance(0.06)) mode = 'glued';
    else if (r.chance(0.04)) mode = 'nolabel';
    y = kv(s, a.x, y, it.l, it.v, it.k, { mode, f, vf: o.vf, vx: mode === 'right' ? a.x + lw : undefined, maxW: a.w, e: it.e, wrap: it.wrap });
  }
  return y;
}

type Cell = { t: string; k: TruthKind; e?: X | undefined; r?: boolean | undefined; sub?: { t: string; k: TruthKind } | undefined; parts?: Part[] | undefined } | null;
type Col = { h: string; r?: boolean | undefined; min?: number | undefined };
type TableOpt = { f?: number | undefined; hf?: number | undefined; header?: boolean | undefined; overflow?: boolean | undefined; maxRows?: number | undefined; twoLine?: boolean | undefined; rowPad?: number | undefined };
type TableRes = { y: number; xs: number[]; ws: number[]; gap: number };
type Def<T> = [Col, (x: T) => Cell];

function pc(parts: Part[]): Cell {
  return { t: joinParts(parts), k: 'text', parts };
}
function opt<T>(r: Rng, defs: Def<T>[], pr: number, d: Def<T>): void {
  if (r.chance(pr)) defs.push(d);
}
function shrink(nat: readonly number[], avail: number, minW: number): number[] {
  let lo = 0;
  let hi = Math.max(...nat);
  for (let it = 0; it < 30; it++) {
    const mid = (lo + hi) / 2;
    const t = nat.reduce((u, w) => u + Math.min(w, Math.max(mid, minW)), 0);
    if (t > avail) hi = mid;
    else lo = mid;
  }
  return nat.map((w) => Math.min(w, Math.max(lo, minW)));
}

/** 表格：欄寬依內容；放不下時截斷加「…」，或（overflow）讓右側欄位被影格切掉。 */
function table(s: S, a: Area, cols: readonly Col[], rowFn: (i: number) => Cell[], o: TableOpt = {}): TableRes {
  const { p, r } = s;
  const f = o.f ?? s.fs;
  const hf = o.hf ?? f;
  const header = o.header ?? true;
  const subF = Math.max(9, f - 2);
  const rowH = (o.twoLine ? lh(f) + lh(subF) + 2 : lh(f)) + Math.round(o.rowPad ?? s.pad) + 2;
  const headH = header ? lh(hf) + Math.round(Math.max(s.pad, f * 0.7)) + 2 : 0;
  const gap = Math.round(f * 1.3);
  const perRow = cols.length * (o.twoLine ? 1.4 : 1);
  let n = Math.floor((a.b - a.y - headH) / rowH);
  n = Math.min(n, o.maxRows ?? 1000, Math.floor((p.cap - p.count - 16 - cols.length) / perRow));
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) rows.push(rowFn(i));
  const nat = cols.map((c, j) => {
    let w = header ? textWidth(c.h, hf) : 0;
    for (const row of rows) {
      const cell = row[j];
      if (cell) {
        w = Math.max(w, textWidth(cell.t, f));
        if (cell.sub) w = Math.max(w, textWidth(cell.sub.t, subF));
      }
    }
    return Math.max(w, c.min ?? 0) + gap;
  });
  const total = nat.reduce((u, v) => u + v, 0);
  let ws: number[];
  if (total <= a.w) {
    const extra = Math.min((a.w - total) / Math.max(1, nat.length), f * r.pick([3, 6, 12, 40]));
    ws = nat.map((w) => w + extra);
  } else if (o.overflow && r.chance(0.5)) ws = nat;
  else ws = shrink(nat, a.w, Math.round(f * 3) + gap);
  const xs: number[] = [];
  let cx = a.x;
  for (const w of ws) {
    xs.push(cx);
    cx += w;
  }
  const cellX = (j: number, t: string, ff: number, right: boolean): number => {
    const avail = at(ws, j) - gap;
    return right ? at(xs, j) + avail - Math.min(textWidth(t, ff), avail) : at(xs, j);
  };
  let y = a.y;
  if (header) {
    cols.forEach((c, j) => {
      p.add(c.h, cellX(j, c.h, hf, !!c.r), y, hf, 'label', {}, at(ws, j) - gap);
    });
    y += headH;
  }
  for (const row of rows) {
    row.forEach((cell, j) => {
      if (!cell || j >= cols.length) return;
      const right = cell.r ?? at(cols, j).r ?? false;
      const avail = at(ws, j) - gap;
      const x = cellX(j, cell.t, f, right);
      if (cell.parts) p.put(cell.parts, x, y, f, avail);
      else p.add(cell.t, x, y, f, cell.k, cell.e ?? {}, avail);
      if (cell.sub) p.add(cell.sub.t, at(xs, j), y + lh(f) + 2, subF, cell.sub.k, {}, avail);
    });
    y += rowH;
  }
  return { y, xs, ws, gap };
}
function recTable<T>(s: S, a: Area, defs: readonly Def<T>[], mk: (i: number) => T, o: TableOpt = {}): TableRes {
  return table(
    s,
    a,
    defs.map((d) => d[0]),
    (i) => {
      const x = mk(i);
      return defs.map((d) => d[1](x));
    },
    o,
  );
}

/** 頂部列 + 側欄 + 麵包屑 + 頁面標題。回傳內容區。 */
function chrome(s: S, title: string, crumbs: readonly Part[], o: { side?: boolean | undefined; sub?: string | undefined } = {}): Area {
  const { p, r, fs } = s;
  const tbH = Math.round(fs * r.pick([2.8, 3.2, 3.6]));
  const tf = fs + r.int(0, 2);
  const my = (f: number): number => (tbH - lh(f)) / 2;
  const ic = Math.round(fs * 1.5);
  p.icon(fs, (tbH - ic) / 2, ic, ic);
  let x = fs + ic + Math.round(fs * 0.6);
  const prod = r.pick(PRODUCTS);
  p.add(prod, x, my(tf), tf, 'text');
  x += textWidth(prod, tf) + fs * 3;
  let rx = p.VW - fs;
  if (r.chance(0.7)) {
    const role = r.pick(ADMIN_ROLES);
    rx -= textWidth(role, fs - 1);
    p.add(role, rx, my(fs - 1), fs - 1, 'text');
    rx -= fs;
  }
  const admin = anyName(s);
  rx -= textWidth(admin, fs);
  p.add(admin, rx, my(fs), fs, 'pii_value');
  rx -= fs * 1.5;
  if (r.chance(0.5)) {
    const n = String(r.int(1, 28));
    rx -= textWidth(n, fs - 2) + fs * 1.2;
    p.add(n, rx, my(fs - 2), fs - 2, 'text');
  }
  if (r.chance(0.55)) {
    const ph = L(s, '搜尋員工、單據或功能…', 'Search people, requests…');
    if (x + textWidth(ph, fs) < rx - fs * 2) p.add(ph, x, my(fs), fs, 'placeholder');
  }
  const side = o.side ?? r.chance(0.8);
  let cx = Math.round(fs * 1.5);
  if (side) {
    const sw = Math.round(fs * r.pick([11, 13, 15]));
    const items = s.lang === 'en' ? MENU_EN : MENU_ZH;
    const pitch = Math.round(fs * r.pick([2.2, 2.6, 3]));
    let y = tbH + fs;
    const secAt = r.chance(0.4) ? r.int(3, 8) : -1;
    items.forEach((it, i) => {
      if (y + lh(fs) > p.VH - fs) return;
      if (i === secAt) {
        p.add(L(s, '行政作業', 'OPERATIONS'), fs, y, fs - 3, 'text');
        y += pitch;
      }
      p.add(it, Math.round(fs * 1.2), y, fs, 'text', {}, sw - fs * 2);
      y += pitch;
    });
    cx = sw + Math.round(fs * 1.5);
  }
  let y = tbH + Math.round(fs * 0.9);
  if (crumbs.length > 0 && r.chance(0.75)) {
    const cf = fs - 1;
    if (r.chance(0.5)) {
      const parts: Part[] = [];
      crumbs.forEach((c, i) => {
        if (i > 0) parts.push(' / ');
        parts.push(c);
      });
      p.put(parts, cx, y, cf, p.VW - cx - fs);
    } else {
      let bx = cx;
      crumbs.forEach((c, i) => {
        if (i > 0) {
          p.add('›', bx, y, cf, 'text');
          bx += textWidth('›', cf) + fs * 0.6;
        }
        p.put([c], bx, y, cf);
        bx += textWidth(typeof c === 'string' ? c : c.v, cf) + fs * 0.6;
      });
    }
    y += lh(cf) + Math.round(fs * 0.6);
  }
  const hf = fs + r.int(4, 9);
  p.add(title, cx, y, hf, 'text');
  y += lh(hf) + Math.round(fs * 0.4);
  if (o.sub) {
    p.add(o.sub, cx, y, fs - 1, 'text');
    y += lh(fs - 1) + Math.round(fs * 0.4);
  }
  y += Math.round(fs * 0.6);
  return { x: cx, y, w: p.VW - cx - Math.round(fs * 1.5), b: p.VH - fs };
}

type Tool = { t: string; k?: TruthKind | undefined };
function toolbar(s: S, a: Area, y: number, left: readonly Tool[], right: readonly Tool[]): number {
  const { p, fs } = s;
  const gap = fs * 1.8;
  let rx = a.x + a.w;
  for (const it of right) {
    const w = textWidth(it.t, fs);
    if (rx - w < a.x + a.w * 0.45) break;
    rx -= w;
    p.add(it.t, rx, y, fs, it.k ?? 'text');
    rx -= gap;
  }
  let x = a.x;
  for (const it of left) {
    const w = textWidth(it.t, fs);
    if (x + w > rx - gap) break;
    p.add(it.t, x, y, fs, it.k ?? 'text');
    x += w + gap;
  }
  return y + lh(fs) + Math.round(fs * 1.2);
}
function tabs(s: S, a: Area, y: number, items: readonly string[]): number {
  const { p, fs } = s;
  let x = a.x;
  for (const it of items) {
    const w = textWidth(it, fs);
    if (x + w > a.x + a.w) break;
    p.add(it, x, y, fs, 'text');
    x += w + fs * 2;
  }
  return y + lh(fs) + fs;
}
function pagination(s: S, a: Area, y: number): void {
  const { p, r, fs } = s;
  const f = fs - 1;
  const total = r.int(40, 5200);
  const per = r.pick([10, 20, 50, 100]);
  const pages = Math.max(1, Math.ceil(total / per));
  p.add(L(s, `共 ${withCommas(total)} 筆`, `${withCommas(total)} results`), a.x, y, f, 'text');
  const nums = pages <= 6 ? Array.from({ length: pages }, (_, i) => String(i + 1)) : ['1', '2', '3', '…', String(pages)];
  const items = ['‹', ...nums.filter((t) => t !== '…'), '›', L(s, `${per} 筆/頁`, `${per} / page`)];
  let rx = a.x + a.w;
  for (const it of items.reverse()) {
    const w = textWidth(it, f);
    rx -= w;
    p.add(it, rx, y, f, 'text');
    rx -= fs * 1.1;
  }
}
type Kpi = { l: string; v: string; k?: TruthKind | undefined; e?: X | undefined };
function kpis(s: S, a: Area, y: number, items: readonly Kpi[]): number {
  const { p, r, fs } = s;
  const n = items.length;
  const gap = fs;
  const w = (a.w - gap * (n - 1)) / n;
  const vf = fs + r.int(5, 11);
  const pad = Math.round(fs * 0.8);
  items.forEach((it, i) => {
    const x = a.x + i * (w + gap) + pad;
    p.add(it.l, x, y + pad, fs - 1, 'label', {}, w - 2 * pad);
    p.add(it.v, x, y + pad + lh(fs - 1) + Math.round(fs * 0.4), vf, it.k ?? 'text', it.e ?? {}, w - 2 * pad);
  });
  return y + pad * 2 + lh(fs - 1) + Math.round(fs * 0.4) + lh(vf) + fs;
}
function buttons(s: S, a: Area, y: number, items: readonly string[]): number {
  const { p, fs } = s;
  let rx = a.x + a.w;
  for (const it of [...items].reverse()) {
    const w = textWidth(it, fs);
    rx -= w;
    if (rx < a.x) break;
    p.add(it, rx, y, fs, 'text');
    rx -= fs * 2.2;
  }
  return y + lh(fs) + fs;
}
/** 置中 modal：先登記遮擋區，再畫背景（被蓋住的背景字不會出現）。 */
function modalRect(s: S, wFrac: number, hFrac: number): Area {
  const { p } = s;
  const w = Math.round(p.W * wFrac);
  const h = Math.round(p.H * hFrac);
  const x = p.cl + Math.round((p.W - w) / 2);
  const y = p.ct + Math.round((p.H - h) / 2);
  p.occlude(x, y, w, h, 1);
  return { x, y, w, b: y + h };
}
/** 右側抽屜。 */
function drawerRect(s: S, frac: number): Area {
  const { p } = s;
  const w = Math.round(p.W * frac);
  const x = p.cl + p.W - w;
  p.occlude(x, p.ct, w, p.H, 1);
  return { x, y: p.ct, w, b: p.ct + p.H };
}
function section(s: S, a: Area, y: number, title: string): number {
  s.p.add(title, a.x, y, s.fs + 1, 'text', {}, a.w);
  return y + lh(s.fs + 1) + Math.round(s.fs * 0.6);
}

/** 系統通知橫幅（右上角，蓋在畫面上）。 */
function banner(s: S): void {
  const { p, r } = s;
  const f = Math.max(11, Math.round(s.fs * 0.95));
  const w = Math.round(f * r.pick([22, 26]));
  const lines = r.int(1, 2);
  const h = Math.round(lh(f) * (2 + lines) + f * 2);
  const x = p.cl + p.W - w - f;
  const y = p.ct + Math.round(f * r.pick([1, 3.5, 5]));
  p.occlude(x, y, w, h, 9);
  p.layer = 9;
  const ic = Math.round(f * 1.8);
  p.icon(x + f * 0.6, y + f * 0.6, ic, ic);
  const tx = x + f * 0.6 + ic + f * 0.6;
  const tw = x + w - f * 0.6 - tx;
  const app = r.pick(['Teams', 'Slack', 'Outlook', 'LINE', '郵件', 'Mail', '行事曆', 'eHR 人資雲']);
  const when = r.pick(['現在', 'now', '2 分鐘前', '5m ago', hm(r), '剛剛']);
  p.add(app, tx, y + f * 0.6, f - 1, 'notification_meta', { optional: true });
  p.add(when, x + w - f * 0.6 - textWidth(when, f - 1), y + f * 0.6, f - 1, 'notification_meta', { optional: true });
  let yy = y + f * 0.6 + lh(f - 1) + Math.round(f * 0.2);
  const sender = r.chance(0.7) ? fakeName(r) : enName(r);
  p.add(sender, tx, yy, f, 'notification_text', {}, tw);
  yy += lh(f) + 2;
  const body = r.pick([
    `${fakeName(r)} 提出了請假申請（${r.pick(LEAVE_ZH)} ${r.int(1, 3)} 天），等待您審核`,
    `您好，我的新手機是 ${fakeMobile(r)}，再麻煩更新`,
    `薪資單已發布，請至 eHR 查看 ${s.month} 月明細`,
    `Can you approve my overtime for ${pad2(s.month)}/${pad2(r.int(1, 28))}? Thanks`,
    `提醒：${fakeName(r)} 的試用期將於本週屆滿`,
    `驗證碼 ${r.digits(6)}，10 分鐘內有效，請勿提供給他人`,
    `會議改到 ${hm(r)}，地點 ${r.pick(['8F 會議室 A', '12F 大會議室', 'Teams 線上'])}`,
  ]);
  putWrap(s, [{ v: body, k: 'notification_text' }], tx, yy, f, tw, lines, 'notification_text');
  p.layer = 0;
}

// =====================================================================
// 版型
// =====================================================================

type ColDef = { h: string; c: (q: Person) => Cell; r?: boolean | undefined };

function rosterDefs(s: S): ColDef[] {
  const { r } = s;
  const idCol: ColDef = { h: H(s, '員工編號', 'Emp. ID'), c: (q) => ({ t: q.id, k: 'account' }) };
  const nameCol: ColDef = { h: H(s, '姓名', 'Name'), c: (q) => ({ t: pickName(s, q), k: 'pii_value' }) };
  const defs: ColDef[] = r.chance(0.5) ? [idCol, nameCol] : [nameCol, idCol];
  const opts: [number, ColDef][] = [
    [0.35, { h: H(s, '英文名', 'English name'), c: (q) => ({ t: q.en, k: 'pii_value' }) }],
    [0.8, { h: H(s, '部門', 'Department'), c: (q) => ({ t: q.dept, k: 'text' }) }],
    [0.7, { h: H(s, '職稱', 'Title'), c: (q) => ({ t: q.title, k: 'text' }) }],
    [0.5, { h: H(s, '分機', 'Ext.'), c: (q) => ({ t: q.ext, k: 'phone' }) }],
    [0.5, { h: H(s, '手機', 'Mobile'), c: (q) => ({ t: q.mobile, k: 'phone' }) }],
    [0.6, { h: 'Email', c: (q) => ({ t: q.email, k: 'email' }) }],
    [0.5, { h: H(s, '到職日', 'Hire date'), c: (q) => ({ t: q.hire, k: 'text' }) }],
    [0.3, { h: H(s, '直屬主管', 'Manager'), c: () => ({ t: anyName(s), k: 'pii_value' }) }],
    [0.3, { h: H(s, '辦公地點', 'Office'), c: () => ({ t: r.pick(OFFICES), k: 'text' }) }],
    [0.3, { h: H(s, '帳號', 'Username'), c: (q) => ({ t: q.user, k: 'account' }) }],
    [0.6, { h: H(s, '狀態', 'Status'), c: () => ({ t: L(s, r.pick(['在職', '在職', '在職', '試用期', '留職停薪', '已離職']), r.pick(['Active', 'Active', 'Probation', 'On leave', 'Terminated'])), k: 'text' }) }],
  ];
  for (const [pr, d] of opts) if (r.chance(pr)) defs.push(d);
  return defs;
}

/** z4_employee_roster：員工名冊大表格（表頭遠在值上方，偶爾表頭已捲出畫面）。 */
function lyRoster(s: S): boolean {
  const { r, fs } = s;
  const a = chrome(s, L(s, '員工名冊', 'Employee Directory'), [L(s, '首頁', 'Home'), L(s, '人事管理', 'People'), L(s, '員工名冊', 'Directory')], {
    sub: r.chance(0.5) ? L(s, `在職 ${withCommas(r.int(120, 3800))} 人，本月新進 ${r.int(1, 40)} 人`, `${withCommas(r.int(120, 3800))} active · ${r.int(1, 40)} joined this month`) : undefined,
  });
  let y = a.y;
  if (r.chance(0.6)) y = tabs(s, a, y, [L(s, '全部', 'All'), L(s, '在職', 'Active'), L(s, '試用期', 'Probation'), L(s, '留職停薪', 'On leave'), L(s, '已離職', 'Former')].map((t) => `${t} (${r.int(3, 900)})`));
  y = toolbar(
    s,
    a,
    y,
    [{ t: L(s, '搜尋姓名、員工編號或 Email', 'Search name, ID or email'), k: 'placeholder' }, { t: `${L(s, '部門', 'Dept')}：${L(s, '全部', 'All')}` }, { t: `${L(s, '狀態', 'Status')}：${L(s, '在職', 'Active')}` }, { t: L(s, '更多篩選', 'More filters') }],
    [{ t: L(s, '+ 新增員工', '+ Add employee') }, { t: L(s, '匯出', 'Export') }, { t: L(s, '批次匯入', 'Import') }],
  );
  const defs = rosterDefs(s);
  const res = table(
    s,
    { ...a, y, b: a.b - lh(fs) * 2 },
    defs.map((d) => ({ h: d.h, r: d.r })),
    () => {
      const q = person(s);
      return defs.map((d) => d.c(q));
    },
    { header: !r.chance(0.12), overflow: true },
  );
  pagination(s, a, res.y + fs * 0.6);
  return false;
}

const SHIFT_ZH = ['早 07-15', '早 07-15', '中 15-23', '夜 23-07', '常日 09-18', '常日 09-18', '休', '例', '特休', '補休', '病假', '訓練'];
const SHIFT_EN = ['AM 07-15', 'AM 07-15', 'PM 15-23', 'Night 23-07', 'Day 09-18', 'Day 09-18', 'Off', 'Rest', 'PTO', 'Comp', 'Sick', 'Training'];
const WEEK_ZH = ['一', '二', '三', '四', '五', '六', '日'];
const WEEK_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** z4_shift_schedule：週排班格（姓名下方是無標籤的員工編號）＋代班聯絡人。 */
function lyShift(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '排班管理', 'Shift Scheduling'), [L(s, '出勤管理', 'Attendance'), L(s, '排班表', 'Schedule')]);
  const m = s.month;
  const d0 = r.int(1, 21);
  let y = toolbar(
    s,
    a,
    a.y,
    [{ t: `‹ ${dstr(s, 2026, m, d0)} – ${pad2(m)}/${pad2(d0 + 6)} ›` }, { t: `${L(s, '據點', 'Site')}：${r.pick(SITES)}` }, { t: `${L(s, '組別', 'Team')}：${r.pick(['A 組', 'B 組', '全部', 'Line 2'])}` }],
    [{ t: L(s, '發布班表', 'Publish') }, { t: L(s, '複製上週', 'Copy last week') }],
  );
  const [g, side] = maybeSplit({ ...a, y }, r.chance(0.35), 0.75, fs * 1.5);
  const two = r.chance(0.6);
  const nameW = Math.round(fs * r.pick([8, 10, 12]));
  const dayW = (g.w - nameW) / 7;
  const week = s.lang === 'en' ? WEEK_EN : WEEK_ZH;
  p.add(H(s, '員工', 'Employee'), g.x, y, fs, 'label', {}, nameW - fs);
  for (let d = 0; d < 7; d++) {
    const wd = s.lang === 'en' ? at(week, d) : `(${at(week, d)})`;
    p.add(`${pad2(m)}/${pad2(d0 + d)} ${wd}`, g.x + nameW + d * dayW, y, fs - 1, 'label', {}, dayW - fs);
  }
  y += lh(fs) + Math.round(fs * 0.8);
  const subF = fs - 2;
  const rowH = (two ? lh(fs) + lh(subF) + 2 : lh(fs)) + Math.round(s.pad) + 4;
  const codes = s.lang === 'en' ? SHIFT_EN : SHIFT_ZH;
  const footH = lh(fs) * 3 + fs * 2;
  while (y + rowH <= g.b - footH && p.count < p.cap - 40) {
    const q = person(s);
    p.add(pickName(s, q), g.x, y, fs, 'pii_value', {}, nameW - fs);
    if (two) p.add(q.id, g.x, y + lh(fs) + 2, subF, 'account', {}, nameW - fs);
    for (let d = 0; d < 7; d++) {
      const off = d >= 5 && r.chance(0.6);
      const code = off ? at(codes, r.chance(0.5) ? 6 : 7) : r.pick(codes);
      p.add(code, g.x + nameW + d * dayW, y, fs - 1, 'text', {}, dayW - fs);
      if (two && r.chance(0.1)) {
        const note = s.lang === 'en' ? r.pick(['Cover B', 'Training', 'Swap', 'OT 2h']) : r.pick(['支援 B 線', '教育訓練', '換班', '加班 2h', '盤點']);
        p.add(note, g.x + nameW + d * dayW, y + lh(fs) + 2, subF, 'text', {}, dayW - fs);
      }
    }
    y += rowH;
  }
  y += Math.round(fs * 0.4);
  p.add(H(s, '人力', 'Coverage'), g.x, y, fs - 1, 'label', {}, nameW - fs);
  for (let d = 0; d < 7; d++) p.add(`${r.int(4, 12)} / ${r.int(8, 12)}`, g.x + nameW + d * dayW, y, fs - 1, 'text', {}, dayW - fs);
  y += lh(fs) + fs;
  let lx = g.x;
  const legend = s.lang === 'en' ? ['AM 07:00–15:00', 'PM 15:00–23:00', 'Night 23:00–07:00', 'Rest = statutory day off'] : ['早班 07:00–15:00', '中班 15:00–23:00', '夜班 23:00–07:00', '例 = 例假日', '休 = 休息日'];
  for (const t of legend) {
    const w = textWidth(t, fs - 2);
    if (lx + w > g.x + g.w) break;
    p.add(t, lx, y, fs - 2, 'text');
    lx += w + fs * 2;
  }
  if (side) {
    let sy = section(s, side, side.y, L(s, '代班聯絡人', 'On-call contacts'));
    while (sy + lh(fs) * 4 < side.b && p.count < p.cap - 5) {
      const q = person(s);
      p.add(pickName(s, q), side.x, sy, fs, 'pii_value', {}, side.w);
      sy += lh(fs) + 3;
      sy = kv(s, side.x, sy, L(s, '手機', 'Mobile'), q.mobile, 'phone', { f: fs - 1, maxW: side.w });
      p.add(`${L(s, '可支援', 'Can cover')}：${r.pick(codes)}`, side.x, sy, fs - 2, 'text', {}, side.w);
      sy += lh(fs - 2) + fs;
    }
  }
  return false;
}

/** z4_leave_queue：請假審核佇列（病假事由屬健康資料）＋右側審核面板。 */
function lyLeave(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '請假審核', 'Leave Approvals'), [L(s, '簽核中心', 'Approvals'), L(s, '請假單', 'Leave')]);
  let y = tabs(s, a, a.y, [`${L(s, '待我審核', 'Awaiting me')} (${r.int(2, 48)})`, L(s, '已核准', 'Approved'), L(s, '已駁回', 'Rejected'), L(s, '全部', 'All')]);
  y = toolbar(s, a, y, [{ t: L(s, '搜尋申請人或單號', 'Search applicant or no.'), k: 'placeholder' }, { t: `${L(s, '假別', 'Type')}：${L(s, '全部', 'All')}` }, { t: `${L(s, '部門', 'Dept')}：${dept(s)}` }], [{ t: L(s, '批次核准', 'Approve selected') }]);
  const [ta, pa] = maybeSplit({ ...a, y }, r.chance(0.55), 0.63, fs * 1.5);
  const types = s.lang === 'en' ? LEAVE_EN : LEAVE_ZH;
  type Rec = { no: string; q: Person; type: string; sick: boolean; period: string; hours: string; pre: string; reason: { t: string; k: TruthKind }; agent: string; status: string; at: string };
  const mk = (): Rec => {
    const type = r.pick(types);
    const sick = type === '病假' || type === 'Sick';
    const d = r.int(1, 26);
    const days = r.int(1, 3);
    const diag = s.lang === 'en' ? r.pick(DIAG_EN) : r.pick(DIAG);
    const pre = sick && r.chance(0.5) ? L(s, '就醫：', 'Clinic: ') : '';
    const reason = sick ? { t: diag, k: 'pii_value' as TruthKind } : { t: s.lang === 'en' ? r.pick(REASONS_EN) : r.pick(REASONS_ZH), k: 'text' as TruthKind };
    return {
      no: ticketNo(s, 'LV'),
      q: person(s),
      type,
      sick,
      period: `${pad2(s.month)}/${pad2(d)} 09:00 – ${pad2(s.month)}/${pad2(d + days - 1)} 18:00`,
      hours: `${days * 8}${L(s, ' 小時', 'h')}`,
      pre,
      reason,
      agent: anyName(s),
      status: L(s, r.pick(['待審核', '待審核', '主管已核准', '退回補件']), r.pick(['Pending', 'Pending', 'Manager approved', 'Returned'])),
      at: `${md(s)} ${hm(r)}`,
    };
  };
  const hold: { v: Rec | null } = { v: null };
  const defs: Def<Rec>[] = [];
  defs.push([{ h: H(s, '單號', 'Request no.') }, (x) => ({ t: x.no, k: 'text' })]);
  defs.push([{ h: H(s, '申請人', 'Applicant') }, (x) => ({ t: pickName(s, x.q), k: 'pii_value' })]);
  opt(r, defs, 0.6, [{ h: H(s, '員工編號', 'Emp. ID') }, (x) => ({ t: x.q.id, k: 'account' })]);
  opt(r, defs, 0.5, [{ h: H(s, '部門', 'Dept') }, (x) => ({ t: x.q.dept, k: 'text' })]);
  defs.push([{ h: H(s, '假別', 'Type') }, (x) => ({ t: x.type, k: 'text' })]);
  defs.push([{ h: H(s, '期間', 'Period') }, (x) => ({ t: x.period, k: 'text' })]);
  opt(r, defs, 0.6, [{ h: H(s, '時數', 'Hours'), r: true }, (x) => ({ t: x.hours, k: 'text' })]);
  defs.push([{ h: H(s, '事由', 'Reason') }, (x) => (x.pre ? pc([x.pre, { v: x.reason.t, k: x.reason.k }]) : { t: x.reason.t, k: x.reason.k })]);
  opt(r, defs, 0.5, [{ h: H(s, '職務代理人', 'Delegate') }, (x) => ({ t: x.agent, k: 'pii_value' })]);
  defs.push([{ h: H(s, '狀態', 'Status') }, (x) => ({ t: x.status, k: 'text' })]);
  opt(r, defs, 0.4, [{ h: H(s, '送出時間', 'Submitted') }, (x) => ({ t: x.at, k: 'text' })]);
  const res = recTable(
    s,
    { ...ta, b: ta.b - lh(fs) * 2 },
    defs,
    (i) => {
      const x = mk();
      if (i === 1) hold.v = x;
      return x;
    },
    { overflow: !pa },
  );
  pagination(s, ta, res.y + fs * 0.5);
  if (pa) {
    const x = hold.v ?? mk();
    let py = pa.y;
    p.add(`${L(s, '請假單', 'Leave request')} ${x.no}`, pa.x, py, fs + 2, 'text', {}, pa.w);
    py += lh(fs + 2) + Math.round(fs * 0.3);
    p.add(x.status, pa.x, py, fs - 1, 'text');
    py += lh(fs - 1) + fs;
    py = kvList(s, { ...pa, b: pa.b - lh(fs) * 8 }, py, [
      { l: H(s, '申請人', 'Applicant'), v: pickName(s, x.q), k: 'pii_value' },
      { l: H(s, '員工編號', 'Emp. ID'), v: x.q.id, k: 'account' },
      { l: H(s, '部門', 'Dept'), v: x.q.dept, k: 'text' },
      { l: H(s, '假別', 'Type'), v: x.type, k: 'text' },
      { l: H(s, '期間', 'Period'), v: x.period, k: 'text', wrap: 2 },
      { l: H(s, '事由', 'Reason'), v: x.reason.t, k: x.reason.k, wrap: 2 },
      { l: H(s, '職務代理人', 'Delegate'), v: x.agent, k: 'pii_value' },
      { l: H(s, '特休剩餘', 'PTO left'), v: `${r.int(0, 30) / 2} ${L(s, '天', 'days')}`, k: 'text' },
      { l: H(s, '附件', 'Attachment'), v: x.sick ? L(s, '診斷證明書.pdf', 'medical_note.pdf') : '—', k: 'text' },
    ]);
    py += fs * 0.5;
    p.add(H(s, '審核意見', 'Comment'), pa.x, py, fs - 1, 'label');
    py += lh(fs - 1) + 4;
    p.add(L(s, '請輸入審核意見（選填）', 'Add a comment (optional)'), pa.x + fs * 0.6, py, fs, 'placeholder', {}, pa.w - fs);
    py += lh(fs) + fs * 1.6;
    py = buttons(s, pa, py, [L(s, '駁回', 'Reject'), L(s, '核准', 'Approve')]);
    putWrap(s, [L(s, '依勞工請假規則第 4 條，普通傷病假一年內未超過三十日部分，工資折半發給。', 'Sick leave up to 30 days a year is paid at half wage under the Leave Rules, Art. 4.')], pa.x, py, fs - 2, pa.w, 3, 'text');
  }
  return false;
}

/** z4_payroll_batch：薪資批次核准（薪轉帳號要遮；薪資金額依指引屬一般金額）。 */
function lyPayroll(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '薪資批次核准', 'Payroll Batch Approval'), [L(s, '薪資作業', 'Payroll'), `2026 / ${pad2(s.month)}`]);
  const n = r.int(30, 900);
  const cards: Kpi[] = [
    { l: H(s, '批次編號', 'Batch'), v: `PAY-2026${pad2(s.month)}-0${r.int(1, 3)}` },
    { l: H(s, '發薪日', 'Pay date'), v: dstr(s, 2026, s.month, 5) },
    { l: H(s, '人數', 'Headcount'), v: withCommas(n) },
    { l: H(s, '應發總額', 'Gross'), v: money(s, n * r.int(42000, 68000)), k: 'other_amount' },
    { l: H(s, '實發總額', 'Net'), v: money(s, n * r.int(36000, 56000)), k: 'other_amount' },
  ];
  let y = kpis(s, a, a.y, cards.slice(0, r.int(3, 5)));
  if (r.chance(0.6)) {
    const k = r.int(1, 6);
    p.add(L(s, `⚠ ${k} 筆薪轉帳戶驗證失敗，請於 ${pad2(s.month)}/03 前更正後再送出`, `⚠ ${k} bank accounts failed validation — fix them before submitting`), a.x, y, fs - 1, 'text', {}, a.w);
    y += lh(fs) + Math.round(fs * 0.6);
  }
  type Rec = { q: Person; bank: string; acct: string; base: number; allow: number; ot: number; ded: number; ok: boolean };
  const defs: Def<Rec>[] = [];
  defs.push([{ h: H(s, '員工編號', 'Emp. ID') }, (x) => ({ t: x.q.id, k: 'account' })]);
  defs.push([{ h: H(s, '姓名', 'Name') }, (x) => ({ t: pickName(s, x.q), k: 'pii_value' })]);
  opt(r, defs, 0.5, [{ h: H(s, '部門', 'Dept') }, (x) => ({ t: x.q.dept, k: 'text' })]);
  defs.push([{ h: H(s, '銀行', 'Bank') }, (x) => ({ t: x.bank, k: 'text' })]);
  defs.push([{ h: H(s, '帳號', 'Account no.') }, (x) => ({ t: x.acct, k: 'account' })]);
  defs.push([{ h: H(s, '本薪', 'Base'), r: true }, (x) => ({ t: money(s, x.base), k: 'other_amount' })]);
  opt(r, defs, 0.6, [{ h: H(s, '津貼', 'Allowance'), r: true }, (x) => ({ t: money(s, x.allow), k: 'other_amount' })]);
  opt(r, defs, 0.5, [{ h: H(s, '加班費', 'Overtime'), r: true }, (x) => ({ t: money(s, x.ot), k: 'other_amount' })]);
  defs.push([{ h: H(s, '扣款', 'Deductions'), r: true }, (x) => ({ t: money(s, -x.ded), k: 'other_amount' })]);
  defs.push([{ h: H(s, '實發', 'Net pay'), r: true }, (x) => ({ t: money(s, x.base + x.allow + x.ot - x.ded), k: 'other_amount' })]);
  opt(r, defs, 0.4, [{ h: H(s, '驗證', 'Check') }, (x) => ({ t: x.ok ? '✓' : L(s, '帳號錯誤', 'Invalid'), k: 'text' })]);
  const masked = r.chance(0.3);
  const res = recTable(
    s,
    { ...a, y, b: a.b - lh(fs) * 4 },
    defs,
    () => ({
      q: person(s),
      bank: r.pick(BANKS),
      acct: masked ? fakeMaskedAccount(r) : fakeBankAccount(r),
      base: r.int(28, 120) * 1000 + r.pick([0, 500]),
      allow: r.pick([0, 1000, 2400, 3000, 5000]),
      ot: r.int(0, 30) * r.pick([0, 190, 245]),
      ded: r.int(1800, 9800),
      ok: r.chance(0.92),
    }),
    { overflow: true },
  );
  let ty = res.y + Math.round(fs * 0.3);
  p.add(L(s, '合計', 'Total'), at(res.xs, 0), ty, fs, 'text');
  defs.forEach((d, j) => {
    if (!d[0].r) return;
    const t = money(s, r.int(1_000_000, 60_000_000));
    const avail = at(res.ws, j) - res.gap;
    p.add(t, at(res.xs, j) + avail - Math.min(textWidth(t, fs), avail), ty, fs, 'other_amount', {}, avail);
  });
  ty += lh(fs) + fs;
  kv(s, a.x, ty, L(s, '核准人', 'Approver'), anyName(s), 'pii_value', { maxW: a.w * 0.4 });
  buttons(s, { ...a, x: a.x + a.w * 0.45, w: a.w * 0.55 }, ty, [L(s, '退回', 'Return'), L(s, '核准並送出銀行', 'Approve & send to bank')]);
  return false;
}

function auditSentence(s: S, act: Person, tgt: Person): Part[] {
  const { r } = s;
  const A: Part = { v: act.user, k: 'account' };
  const T: Part = { v: tgt.user, k: 'account' };
  if (s.lang === 'en') {
    const role = r.pick(ROLES_EN);
    return r.pick<() => Part[]>([
      () => [A, ' signed in'],
      () => [A, ` granted role "${role}" to `, T],
      () => [A, ' reset the password of ', T],
      () => [A, ' disabled account ', T],
      () => [A, ` exported "${r.pick(REPORTS_EN)}"`],
      () => ['Account ', T, ' locked after 5 failed sign-in attempts'],
      () => [A, ' viewed payroll record of ', { v: tgt.id, k: 'account' }],
      () => [`Scheduled job PayrollSync finished (${r.int(50, 900)} records)`],
    ])();
  }
  const role = r.pick(ROLES_ZH);
  return r.pick<() => Part[]>([
    () => [A, ' 登入系統'],
    () => [A, ' 將 ', T, ` 加入角色「${role}」`],
    () => [A, ' 重設了 ', T, ' 的密碼'],
    () => [A, ' 停用帳號 ', T],
    () => [A, ` 匯出「${r.pick(REPORTS_ZH)}」`],
    () => ['帳號 ', T, ' 連續 5 次登入失敗，已自動鎖定'],
    () => [A, ' 檢視員工 ', { v: tgt.id, k: 'account' }, ' 的薪資明細'],
    () => [A, ' 修改了 ', { v: tgt.cn, k: 'pii_value' }, ' 的通訊地址'],
    () => [`排程工作 PayrollSync 執行完成（${r.int(50, 900)} 筆）`],
    () => [A, ` 將權限「${r.pick(PERMS_ZH)}」從角色「${role}」移除`],
  ])();
}

/** z4_access_audit_log：權限稽核紀錄（欄位式或句子式；可附 JSON 細節面板）。 */
function lyAudit(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '稽核紀錄', 'Audit Log'), [L(s, '系統管理', 'Admin'), L(s, '安全性', 'Security'), L(s, '稽核紀錄', 'Audit log')]);
  const y = toolbar(
    s,
    a,
    a.y,
    [{ t: `${L(s, '期間', 'Range')}：${dstr(s, 2026, s.month, 1)} – ${dstr(s, 2026, s.month, 28)}` }, { t: `${L(s, '事件類型', 'Event')}：${L(s, '全部', 'All')}` }, { t: L(s, '依操作者篩選…', 'Filter by actor…'), k: 'placeholder' }],
    [{ t: L(s, '匯出 CSV', 'Export CSV') }],
  );
  const [la, ra] = maybeSplit({ ...a, y }, r.chance(0.45), 0.62, fs * 1.5);
  const actors = Array.from({ length: 6 }, () => person(s));
  const ip = (): string => (r.chance(0.7) ? `10.${r.int(0, 40)}.${r.int(0, 255)}.${r.int(1, 254)}` : `192.168.${r.int(0, 20)}.${r.int(2, 254)}`);
  const ts = (): string => `${dstr(s, 2026, s.month, r.int(1, 28))} ${hms(r)}`;
  if (r.chance(0.5)) {
    const ev = s.lang === 'en' ? ['Sign-in', 'Role granted', 'Password reset', 'Account disabled', 'Report exported', 'Permission removed', 'Sign-in failed'] : ['登入', '授予角色', '重設密碼', '停用帳號', '匯出報表', '移除權限', '登入失敗'];
    recTable(
      s,
      la,
      [
        [{ h: H(s, '時間', 'Time') }, () => ({ t: ts(), k: 'text' })],
        [{ h: H(s, '操作者', 'Actor') }, () => ({ t: r.pick(actors).user, k: 'account' })],
        [{ h: H(s, '事件', 'Event') }, () => ({ t: r.pick(ev), k: 'text' })],
        [{ h: H(s, '對象', 'Target') }, () => (r.chance(0.7) ? { t: person(s).user, k: 'account' } : { t: s.lang === 'en' ? r.pick(REPORTS_EN) : r.pick(REPORTS_ZH), k: 'text' })],
        [{ h: 'IP' }, () => ({ t: ip(), k: 'account' })], // ANNOTATION-GUIDE v3.2 第 4 條：IP → account
        [{ h: H(s, '結果', 'Result') }, () => ({ t: L(s, r.pick(['成功', '成功', '成功', '失敗']), r.pick(['Success', 'Success', 'Failed'])), k: 'text' })],
      ] as Def<number>[],
      (i) => i,
      { overflow: !ra },
    );
  } else {
    let yy = la.y;
    const tf = fs - 1;
    const tsW = textWidth(ts(), tf) + fs * 1.5;
    while (yy + lh(fs) * 2 < la.b && p.count < p.cap - 30) {
      p.add(ts(), la.x, yy, tf, 'text');
      p.put(auditSentence(s, r.pick(actors), person(s)), la.x + tsW, yy, fs, la.w - tsW);
      if (r.chance(0.5)) {
        yy += lh(fs) + 2;
        p.put(['IP ', { v: ip(), k: 'account' }, ` · ${r.pick(['Chrome 131 / Windows', 'Safari / macOS', 'Edge / Windows', 'API token'])}`], la.x + tsW, yy, fs - 2, la.w - tsW); // v3.2 第 4 條：IP → account（框內只有 IP 是值，emit 依可見字元決定 kind／inline／fragment）
        yy += lh(fs - 2) + Math.round(s.pad) + fs * 0.5;
      } else yy += lh(fs) + Math.round(s.pad) + fs * 0.4;
    }
  }
  if (ra) {
    let jy = section(s, ra, ra.y, L(s, '事件詳細資料', 'Event details'));
    const jf = fs - 1;
    const act = r.pick(actors);
    const tgt = person(s);
    const lines: Part[][] = [
      ['{'],
      [`  "event": "${r.pick(['role.grant', 'user.disable', 'password.reset', 'report.export'])}",`],
      ['  "actor": "', { v: act.user, k: 'account' }, '",'],
      ['  "actor_name": "', { v: act.cn, k: 'pii_value' }, '",'],
      ['  "target_id": "', { v: tgt.id, k: 'account' }, '",'],
      ['  "target_email": "', { v: tgt.email, k: 'email' }, '",'],
      ['  "ip": "', { v: ip(), k: 'account' }, '",'],
      [`  "at": "2026-${pad2(s.month)}-${pad2(r.int(1, 28))}T${hms(r)}+08:00",`],
      [`  "request_id": "req_${r.digits(10)}",`],
      [`  "result": "${r.pick(['success', 'success', 'denied'])}"`],
      ['}'],
    ];
    for (const ln of lines) {
      if (jy + lh(jf) > ra.b) break;
      p.put(ln, ra.x, jy, jf, ra.w);
      jy += lh(jf) + 3;
    }
  }
  return false;
}

/** z4_onboarding_checklist：新人卡片（姓名、無標籤員編）＋到職清單（項目句子內含帳號／卡號）。 */
function lyOnboard(s: S): boolean {
  const { p, r, fs } = s;
  const q = person(s);
  const shown = pickName(s, q);
  const a = chrome(s, L(s, '到職作業', 'Onboarding'), [L(s, '人事管理', 'People'), L(s, '到職作業', 'Onboarding'), { v: shown, k: 'pii_value' }]);
  const [la, ra] = splitH(a, r.pick([0.3, 0.34]), fs * 2);
  let y = la.y;
  p.add(shown, la.x, y, fs + 6, 'pii_value', {}, la.w);
  y += lh(fs + 6) + 4;
  if (r.chance(0.6)) {
    p.add(q.en, la.x, y, fs, 'pii_value', {}, la.w);
    y += lh(fs) + 4;
  }
  const idShown = r.chance(0.5);
  if (idShown) {
    p.add(q.id, la.x, y, fs - 1, 'account', {}, la.w);
    y += lh(fs - 1) + 4;
  }
  p.add(`${q.title} · ${q.dept}`, la.x, y, fs - 1, 'text', {}, la.w);
  y += lh(fs - 1) + fs;
  const items: KvItem[] = [];
  if (!idShown) items.push({ l: H(s, '員工編號', 'Emp. ID'), v: q.id, k: 'account' });
  items.push(
    { l: H(s, '到職日', 'Start date'), v: rdate(s), k: 'text' },
    { l: H(s, '直屬主管', 'Manager'), v: anyName(s), k: 'pii_value' },
    { l: H(s, '工作信箱', 'Work email'), v: q.email, k: 'email' },
    { l: H(s, '手機', 'Mobile'), v: q.mobile, k: 'phone' },
    { l: H(s, '試用期至', 'Probation ends'), v: rdate(s, 2027, 2027), k: 'text' },
  );
  y = kvList(s, la, y, items, { f: fs - 1 });
  y += fs;
  y = section(s, la, y, L(s, '已上傳文件', 'Documents'));
  const docs: Part[][] = [
    ['勞動契約_', { v: q.cn, k: 'pii_value' }, '.pdf'],
    ['身分證正反面.jpg'],
    ['存摺封面.png'],
    [{ v: q.en.replace(' ', '_'), k: 'pii_value' }, '_resume.pdf'],
    ['體檢報告.pdf'],
    ['畢業證書影本.pdf'],
  ];
  for (const d of sampleOrdered(r, docs, r.int(3, 6))) {
    if (y + lh(fs - 1) > la.b) break;
    p.put(d, la.x, y, fs - 1, la.w);
    y += lh(fs - 1) + Math.round(fs * 0.5);
  }
  // 右：清單
  let ry = ra.y;
  const done = r.int(2, 11);
  p.add(`${L(s, '完成度', 'Progress')} ${done} / 12`, ra.x, ry, fs + 1, 'text');
  const pct = `${Math.round((done / 12) * 100)}%`;
  p.add(pct, ra.x + ra.w - textWidth(pct, fs + 1), ry, fs + 1, 'text');
  ry += lh(fs + 1) + fs;
  const cx = [0, fs * 1.8, ra.w * 0.5, ra.w * 0.7, ra.w * 0.86];
  const colW = (i: number): number => (i + 1 < cx.length ? at(cx, i + 1) - at(cx, i) - fs : ra.w - at(cx, i));
  const itemsAll: (() => Part[])[] = [
    () => [L(s, '簽署勞動契約與保密協定', 'Sign employment contract & NDA')],
    () => [L(s, '繳交身分證影本與照片', 'Submit ID copy and photo')],
    () => [L(s, '設定薪轉帳戶 ', 'Payroll account '), { v: r.chance(0.5) ? fakeMaskedAccount(r) : fakeBankAccount(r), k: 'account' }],
    () => [L(s, '建立 AD 帳號 ', 'Create AD account '), { v: q.user, k: 'account' }],
    () => [L(s, '配發筆電 ', 'Issue laptop '), `NB-2026-${r.digits(4)}`],
    () => [L(s, '製作門禁卡 ', 'Issue badge '), { v: badgeNo(r), k: 'account' }],
    () => [L(s, '開通信箱 ', 'Mailbox '), { v: q.email, k: 'email' }],
    () => [L(s, '完成資安與個資保護訓練', 'Security & privacy training')],
    () => [L(s, '勞健保加保申報', 'Labor & health insurance enrolment')],
    () => [L(s, '安排新人導師 ', 'Assign buddy '), { v: anyName(s), k: 'pii_value' }],
    () => [L(s, '設定差勤班別', 'Set attendance shift')],
    () => [L(s, '填寫緊急聯絡人', 'Emergency contact form')],
    () => [L(s, '加入部門群組', 'Join team channels')],
  ];
  const secs = s.lang === 'en' ? ['Before day 1', 'Day 1', 'Week 1'] : ['到職前', '第一天', '第一週'];
  const order = shuffle(r, itemsAll);
  let k = 0;
  for (const sec of secs) {
    if (ry + lh(fs) * 2 > ra.b) break;
    p.add(sec, ra.x, ry, fs, 'text');
    ry += lh(fs) + Math.round(fs * 0.5);
    const n = r.int(3, 5);
    for (let i = 0; i < n && k < order.length; i++, k++) {
      if (ry + lh(fs) > ra.b) break;
      const ok = r.chance(done / 12);
      p.add(ok ? '✓' : '☐', ra.x + at(cx, 0), ry, fs, 'text');
      p.put(at(order, k)(), ra.x + at(cx, 1), ry, fs, colW(1));
      p.add(anyName(s), ra.x + at(cx, 2), ry, fs - 1, 'pii_value', {}, colW(2));
      p.add(md(s), ra.x + at(cx, 3), ry, fs - 1, 'text', {}, colW(3));
      p.add(ok ? L(s, '完成', 'Done') : L(s, r.pick(['待辦', '進行中', '逾期']), r.pick(['To do', 'In progress', 'Overdue'])), ra.x + at(cx, 4), ry, fs - 1, 'text', {}, colW(4));
      ry += lh(fs) + Math.round(s.pad) + 4;
    }
    ry += fs * 0.6;
  }
  return false;
}

/** z4_org_chart：組織圖卡片（姓名、職稱、無標籤員編、分機），寬組織會被影格右緣切掉。 */
function lyOrg(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '組織架構', 'Organization Chart'), [L(s, '人事管理', 'People'), L(s, '組織架構', 'Org chart')], { side: r.chance(0.5) });
  const y0 = toolbar(
    s,
    a,
    a.y,
    [{ t: L(s, '搜尋人員或部門', 'Search people or teams'), k: 'placeholder' }, { t: `${L(s, '顯示層級', 'Depth')}：${r.int(2, 4)}` }, { t: `${L(s, '生效日', 'As of')}：${rdate(s)}` }],
    [{ t: L(s, '匯出 PNG', 'Export PNG') }, { t: L(s, '全部展開', 'Expand all') }, { t: `${r.pick([75, 90, 100, 125])}%` }],
  );
  const cw0 = Math.round(fs * r.pick([11, 12.5, 14]));
  const showId = r.chance(0.6);
  const showExt = r.chance(0.4);
  const showCount = r.chance(0.5);
  const pad = Math.round(fs * 0.6);
  const card = (x: number, y: number, w: number, top: boolean): number => {
    let cy = y + pad;
    const iw = w - 2 * pad;
    const q = person(s);
    const vacant = !top && r.chance(0.06);
    const nf = fs + (top ? 2 : 0);
    if (vacant) p.add(L(s, '（從缺）', '(Vacant)'), x + pad, cy, nf, 'text', {}, iw);
    else p.add(pickName(s, q), x + pad, cy, nf, 'pii_value', {}, iw);
    cy += lh(nf) + 2;
    p.add(top ? r.pick(['總經理', '執行長', 'CEO', '董事長']) : q.title, x + pad, cy, fs - 1, 'text', {}, iw);
    cy += lh(fs - 1) + 2;
    if (showId && !vacant) {
      p.add(q.id, x + pad, cy, fs - 2, 'account', {}, iw);
      cy += lh(fs - 2) + 2;
    }
    if (showExt && !vacant) {
      const e = r.digits(4);
      p.put(r.chance(0.5) ? [L(s, '分機 ', 'Ext. '), { v: e, k: 'phone' }] : [{ v: `#${e}`, k: 'phone' }], x + pad, cy, fs - 2, iw);
      cy += lh(fs - 2) + 2;
    }
    return cy + pad - y;
  };
  let y = y0 + fs;
  y += card(a.x + a.w / 2 - cw0 / 2, y, cw0, true) + fs * 2.5;
  const n1 = r.int(3, 7);
  const gapX = Math.round(fs * 1.4);
  const totalW = n1 * cw0 + (n1 - 1) * gapX;
  const sx = totalW <= a.w ? a.x + (a.w - totalW) / 2 : a.x;
  for (let i = 0; i < n1; i++) {
    const x = sx + i * (cw0 + gapX);
    let cy = y;
    if (showCount) p.add(`${dept(s)} · ${r.int(2, 60)}${L(s, ' 人', '')}`, x, cy, fs - 2, 'text', {}, cw0);
    cy += lh(fs - 2) + 4;
    cy += card(x, cy, cw0, false) + fs;
    const kids = r.int(0, 4);
    for (let k = 0; k < kids; k++) {
      if (cy + lh(fs) * 5 > a.b) break;
      cy += card(x + fs, cy, cw0 - fs, false) + Math.round(fs * 0.6);
    }
  }
  return false;
}

function ticketParas(s: S, q: Person): Part[][] {
  const { r } = s;
  const en = s.lang === 'en';
  const all: (() => Part[])[] = en
    ? [
        () => [`I'm ${q.en.split(' ')[0] ?? ''} from ${q.dept}, employee ID `, { v: q.id, k: 'account' }, '.'],
        () => ['My mobile number has changed to ', { v: fakeMobile(r), k: 'phone' }, '. Please update the system.'],
        () => ['My new mailing address is ', { v: fakeAddress(r), k: 'pii_value' }, '.'],
        () => ['Could you update my emergency contact to ', { v: enName(r), k: 'pii_value' }, ' (', { v: fakeMobile(r), k: 'phone' }, ')?'],
        () => ['Please send next year’s tax form to my personal email ', { v: fakeEmail(r), k: 'email' }, '.'],
        () => ['I think my overtime for last month was short by 4 hours. Could you check?'],
        () => [`I was on sick leave on ${md(s)} for `, { v: r.pick(DIAG_EN), k: 'pii_value' }, '; the doctor’s note is attached.'],
      ]
    : [
        () => ['我是', q.dept, '的', { v: q.cn, k: 'pii_value' }, '，員工編號 ', { v: q.id, k: 'account' }, '。'],
        () => ['我的手機號碼已更換為 ', { v: fakeMobile(r), k: 'phone' }, '，麻煩協助更新系統資料。'],
        () => ['新的通訊地址為', { v: fakeAddress(r), k: 'pii_value' }, '，請協助修改。'],
        () => ['想申請在職證明（中英文各 1 份），辦理簽證用，請問大約需要幾個工作天？'],
        () => ['薪轉帳戶要改為 ', r.pick(BANKS), ' ', { v: fakeBankAccount(r), k: 'account' }, '，存摺封面影本如附件。'],
        () => [`上週 ${md(s)} 因`, { v: r.pick(DIAG), k: 'pii_value' }, '請病假一天，診斷證明已上傳，再麻煩確認。'],
        () => ['11 月薪資單的加班費好像少算了 4 小時，麻煩幫我確認。'],
        () => ['離職後的扣繳憑單請寄到我的私人信箱 ', { v: fakeEmail(r), k: 'email' }, '。'],
        () => ['眷屬加保：配偶 ', { v: fakeName(r), k: 'pii_value' }, '，身分證字號 ', { v: fakeTwId(r), k: 'id_number' }, '。'],
      ];
  const out: Part[][] = [[en ? 'Hi HR team,' : r.pick(['您好：', 'HR 您好，', '人資同仁好：'])]];
  for (const fn of sampleOrdered(r, all, r.int(2, 4))) out.push(fn());
  out.push([en ? 'Thanks,' : r.pick(['謝謝！', '麻煩了，謝謝。', '感謝協助'])]);
  return out;
}

/** z4_hr_ticket_inbox：HR 服務台三欄收件匣（清單預覽句截斷、內文段落換行、簽名檔）。 */
function lyInbox(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, 'HR 服務台', 'HR Helpdesk'), [L(s, '服務台', 'Helpdesk'), L(s, '收件匣', 'Inbox')], { side: r.chance(0.4) });
  const fw = Math.round(fs * 9);
  let fy = a.y;
  const folders = s.lang === 'en' ? ['Inbox', 'Assigned to me', 'Waiting', 'Resolved', 'Spam'] : ['收件匣', '指派給我', '等待回覆', '已結案', '垃圾郵件'];
  for (const f0 of folders) {
    p.add(`${f0}  ${r.int(0, 80)}`, a.x, fy, fs, 'text', {}, fw - fs);
    fy += lh(fs) + Math.round(fs * 0.9);
  }
  const lx = a.x + fw;
  const lw = Math.round((a.w - fw) * r.pick([0.36, 0.42]));
  const rx = lx + lw + Math.round(fs * 1.5);
  const rw = a.x + a.w - rx;
  const subj = s.lang === 'en' ? SUBJ_EN : SUBJ_ZH;
  let y = a.y;
  p.add(L(s, '搜尋工單…', 'Search tickets…'), lx, y, fs, 'placeholder', {}, lw - fs);
  y += lh(fs) + fs;
  const itemGap = Math.round(fs * 0.9 + s.pad);
  while (y + lh(fs) * 4 < a.b && p.count < p.cap - 60) {
    const q = person(s);
    const time = r.pick([hm(r), md(s), L(s, '昨天', 'Yesterday'), L(s, `${r.int(2, 50)} 分鐘前`, `${r.int(2, 50)}m ago`)]);
    p.add(pickName(s, q), lx, y, fs, 'pii_value', {}, lw * 0.6);
    p.add(time, lx + lw - fs - textWidth(time, fs - 2), y, fs - 2, 'text');
    y += lh(fs) + 2;
    p.add(`${ticketNo(s, 'HR')} · ${r.pick(subj)}`, lx, y, fs - 1, 'text', {}, lw - fs);
    y += lh(fs - 1) + 2;
    if (r.chance(0.6)) {
      const paras = ticketParas(s, q);
      p.put(at(paras, 1), lx, y, fs - 2, lw - fs);
      y += lh(fs - 2) + 2;
    }
    y += itemGap;
  }
  // 閱讀窗格
  const q = person(s);
  let ry = a.y;
  p.add(r.pick(subj), rx, ry, fs + 3, 'text', {}, rw);
  ry += lh(fs + 3) + Math.round(fs * 0.6);
  const nm = pickName(s, q);
  p.add(nm, rx, ry, fs, 'pii_value', {}, rw * 0.4);
  const em = `<${q.email}>`;
  const ex = rx + Math.min(textWidth(nm, fs), rw * 0.4) + fs * 0.6;
  p.add(em, ex, ry, fs - 1, 'email', {}, rx + rw - ex - fs * 6);
  const tm = `${md(s)} ${hm(r)}`;
  p.add(tm, rx + rw - textWidth(tm, fs - 2), ry, fs - 2, 'text');
  ry += lh(fs) + 4;
  p.put([L(s, '收件者：', 'To: '), { v: roleEmail(s), k: 'email', e: { optional: true } }], rx, ry, fs - 1, rw);
  ry += lh(fs - 1) + fs;
  for (const para of ticketParas(s, q)) {
    if (ry + lh(fs) * 2 > a.b) break;
    ry += putWrap(s, para, rx, ry, fs, rw, 4, 'text') + Math.round(fs * 0.6);
  }
  ry += fs * 0.4;
  if (ry + lh(fs) * 5 < a.b) {
    p.add(nm, rx, ry, fs - 1, 'pii_value', {}, rw);
    ry += lh(fs - 1) + 2;
    p.add(`${q.title} · ${q.dept}`, rx, ry, fs - 2, 'text', {}, rw);
    ry += lh(fs - 2) + 2;
    p.put(r.chance(0.5) ? ['M: ', { v: q.mobile, k: 'phone' }] : [L(s, '分機 ', 'Ext. '), { v: r.digits(4), k: 'phone' }], rx, ry, fs - 2, rw);
    ry += lh(fs - 2) + fs;
  }
  if (ry + lh(fs) * 3 < a.b) {
    ry = kvList(s, { ...a, x: rx, w: rw }, ry, [
      { l: H(s, '指派給', 'Assignee'), v: anyName(s), k: 'pii_value' },
      { l: H(s, '優先順序', 'Priority'), v: L(s, r.pick(['高', '中', '低']), r.pick(['High', 'Normal', 'Low'])), k: 'text' },
      { l: 'SLA', v: L(s, `剩餘 ${r.int(1, 47)} 小時`, `${r.int(1, 47)}h left`), k: 'text' },
    ], { f: fs - 1 });
    p.add(L(s, '輸入回覆內容…', 'Write a reply…'), rx + fs * 0.6, ry + fs * 0.5, fs, 'placeholder', {}, rw - fs);
  }
  return false;
}

/** z4_expense_review：報銷審核表（公司卡末四碼、發票號碼）＋明細抽屜。 */
function lyExpense(s: S): boolean {
  const { p, r, fs } = s;
  const drawer = r.chance(0.55) ? drawerRect(s, r.pick([0.36, 0.42])) : null;
  const a0 = chrome(s, L(s, '費用報銷審核', 'Expense Review'), [L(s, '簽核中心', 'Approvals'), L(s, '費用報銷', 'Expenses')]);
  const a: Area = drawer && r.chance(0.65) ? { ...a0, w: Math.max(fs * 30, drawer.x - fs * 1.5 - a0.x) } : a0;
  let y = tabs(s, a, a.y, [`${L(s, '待審核', 'Pending')} (${r.int(1, 80)})`, L(s, '已核准', 'Approved'), L(s, '已撥款', 'Paid'), L(s, '退回', 'Returned')]);
  y = toolbar(s, a, y, [{ t: L(s, '搜尋單號、申請人', 'Search no. or claimant'), k: 'placeholder' }, { t: `${L(s, '類別', 'Category')}：${L(s, '全部', 'All')}` }, { t: `${L(s, '期間', 'Period')}：${pad2(s.month)}/01 – ${pad2(s.month)}/28` }], [{ t: L(s, '匯出', 'Export') }, { t: L(s, '批次核准', 'Approve selected') }]);
  const cats = s.lang === 'en' ? EXP_EN : EXP_ZH;
  type Rec = { no: string; q: Person; cat: string; date: string; amt: number; card: boolean; tail: string; inv: string; st: string };
  const mk = (): Rec => ({
    no: ticketNo(s, 'EXP'),
    q: person(s),
    cat: r.pick(cats),
    date: md(s),
    amt: r.int(80, 38000),
    card: r.chance(0.5),
    tail: r.digits(4),
    inv: `${letters(r, 2)}-${r.digits(8)}`,
    st: L(s, r.pick(['待審核', '待審核', '主管核准', '財務覆核', '退回補件']), r.pick(['Pending', 'Pending', 'Manager OK', 'Finance review', 'Returned'])),
  });
  const payCell = (x: Rec): Cell => {
    if (!x.card) return { t: L(s, '個人墊付', 'Reimburse'), k: 'text' };
    const v = r.int(0, 3);
    if (v === 0) return { t: `**** ${x.tail}`, k: 'card' };
    if (v === 1) return pc([L(s, '公司卡 ', 'Corp card '), { v: `••${x.tail}`, k: 'card' }]);
    if (v === 2) return pc([L(s, '末四碼 ', 'ending '), { v: x.tail, k: 'card' }]);
    return { t: x.tail, k: 'card' };
  };
  const defs: Def<Rec>[] = [];
  defs.push([{ h: H(s, '單號', 'Claim no.') }, (x) => ({ t: x.no, k: 'text' })]);
  defs.push([{ h: H(s, '申請人', 'Claimant') }, (x) => ({ t: pickName(s, x.q), k: 'pii_value' })]);
  opt(r, defs, 0.5, [{ h: H(s, '員工編號', 'Emp. ID') }, (x) => ({ t: x.q.id, k: 'account' })]);
  defs.push([{ h: H(s, '類別', 'Category') }, (x) => ({ t: x.cat, k: 'text' })]);
  defs.push([{ h: H(s, '消費日', 'Date') }, (x) => ({ t: x.date, k: 'text' })]);
  defs.push([{ h: H(s, '金額', 'Amount'), r: true }, (x) => ({ t: money(s, x.amt), k: 'other_amount' })]);
  defs.push([{ h: H(s, '付款方式', 'Payment') }, payCell]);
  opt(r, defs, 0.6, [{ h: H(s, '發票號碼', 'Invoice no.') }, (x) => ({ t: x.inv, k: 'text' })]);
  defs.push([{ h: H(s, '狀態', 'Status') }, (x) => ({ t: x.st, k: 'text' })]);
  const hold: { v: Rec | null } = { v: null };
  const res = recTable(
    s,
    { ...a, y, b: a.b - lh(fs) * 2 },
    defs,
    (i) => {
      const x = mk();
      if (i === 2) hold.v = x;
      return x;
    },
    { overflow: true },
  );
  pagination(s, a, res.y + fs * 0.5);
  if (drawer) {
    p.layer = 1;
    const d = inner(drawer, Math.round(fs * 1.3));
    const x = hold.v ?? mk();
    let dy = d.y;
    p.add(x.no, d.x, dy, fs + 3, 'text', {}, d.w - fs * 2);
    p.add('✕', d.x + d.w - textWidth('✕', fs + 2), dy, fs + 2, 'text');
    dy += lh(fs + 3) + Math.round(fs * 0.3);
    p.add(x.st, d.x, dy, fs - 1, 'text');
    dy += lh(fs - 1) + fs;
    const items: KvItem[] = [
      { l: H(s, '申請人', 'Claimant'), v: pickName(s, x.q), k: 'pii_value' },
      { l: H(s, '員工編號', 'Emp. ID'), v: x.q.id, k: 'account' },
      { l: H(s, '部門', 'Dept'), v: x.q.dept, k: 'text' },
      { l: H(s, '成本中心', 'Cost center'), v: `CC-${r.digits(4)}`, k: 'text' },
      { l: H(s, '事由', 'Purpose'), v: L(s, r.pick(['拜訪客戶（台中）', '參加產業研討會', '專案上線支援', '新人教育訓練講師']), r.pick(['Client visit, Taichung', 'Industry conference', 'Go-live support'])), k: 'text', wrap: 2 },
      { l: H(s, '金額', 'Amount'), v: money(s, x.amt), k: 'other_amount' },
    ];
    if (x.card) items.push({ l: H(s, '公司卡號', 'Corporate card'), v: r.chance(0.2) ? fakeCard(r) : fakeMaskedCard(r), k: 'card' });
    else items.push({ l: H(s, '匯款帳戶', 'Refund account'), v: r.chance(0.5) ? fakeBankAccount(r) : fakeMaskedAccount(r), k: 'account' });
    dy = kvList(s, d, dy, items);
    dy += fs * 0.5;
    dy = section(s, d, dy, L(s, '明細', 'Line items'));
    const lr = recTable(
      s,
      { ...d, y: dy, b: Math.min(d.b, dy + lh(fs) * 7) },
      [
        [{ h: H(s, '日期', 'Date') }, () => ({ t: md(s), k: 'text' })],
        [{ h: H(s, '項目', 'Item') }, () => ({ t: r.pick(cats), k: 'text' })],
        [{ h: H(s, '金額', 'Amount'), r: true }, () => ({ t: money(s, r.int(60, 9000)), k: 'other_amount' })],
      ] as Def<number>[],
      (i) => i,
      { maxRows: r.int(2, 4), f: fs - 1 },
    );
    dy = lr.y + fs * 0.6;
    dy = section(s, d, dy, L(s, '簽核歷程', 'Approval trail'));
    const steps = s.lang === 'en' ? ['Submitted', 'Manager approved', 'Finance review'] : ['送出申請', '主管核准', '財務覆核'];
    for (const st of steps) {
      if (dy + lh(fs) > d.b - lh(fs) * 3) break;
      p.put([`${st} · `, { v: anyName(s), k: 'pii_value' }, ` · ${md(s)} ${hm(r)}`], d.x, dy, fs - 1, d.w);
      dy += lh(fs - 1) + 4;
    }
    dy += fs * 0.6;
    if (dy + lh(fs) * 3 < d.b) {
      p.add(L(s, '輸入意見…', 'Add a note…'), d.x + fs * 0.6, dy, fs, 'placeholder', {}, d.w - fs);
      dy += lh(fs) + fs * 1.4;
      buttons(s, d, dy, [L(s, '退回', 'Return'), L(s, '核准', 'Approve')]);
    }
    p.layer = 0;
  }
  return false;
}

/** z4_user_console：使用者管理（帳號名稱、顯示名稱、Email）＋重設密碼／停用／解鎖 modal。 */
function lyUsers(s: S): boolean {
  const { p, r, fs } = s;
  const mt = r.pick(['reset', 'reset', 'disable', 'unlock', 'none', 'none']);
  const m = mt === 'none' ? null : modalRect(s, r.pick([0.38, 0.44]), r.pick([0.5, 0.58]));
  const a = chrome(s, L(s, '使用者管理', 'User Management'), [L(s, '系統管理', 'Admin'), L(s, '使用者', 'Users')]);
  let y = tabs(s, a, a.y, [L(s, '全部使用者', 'All users'), `${L(s, '已鎖定', 'Locked')} (${r.int(0, 9)})`, L(s, '未啟用 MFA', 'No MFA'), L(s, '服務帳號', 'Service accounts')]);
  y = toolbar(s, a, y, [{ t: L(s, '搜尋帳號、姓名、Email', 'Search username, name, email'), k: 'placeholder' }, { t: `${L(s, '角色', 'Role')}：${L(s, '全部', 'All')}` }], [{ t: L(s, '+ 新增使用者', '+ New user') }, { t: L(s, '同步 AD', 'Sync AD') }]);
  const roles = s.lang === 'en' ? ROLES_EN : ROLES_ZH;
  const defs: Def<Person>[] = [];
  defs.push([{ h: H(s, '使用者名稱', 'Username') }, (q) => ({ t: q.user, k: 'account' })]);
  defs.push([{ h: H(s, '顯示名稱', 'Display name') }, (q) => ({ t: pickName(s, q), k: 'pii_value' })]);
  defs.push([{ h: 'Email' }, (q) => ({ t: q.email, k: 'email' })]);
  defs.push([{ h: H(s, '角色', 'Role') }, () => ({ t: r.pick(roles), k: 'text' })]);
  opt(r, defs, 0.5, [{ h: H(s, '部門', 'Dept') }, (q) => ({ t: q.dept, k: 'text' })]);
  defs.push([{ h: 'MFA' }, () => ({ t: L(s, r.pick(['已啟用', '已啟用', '未啟用']), r.pick(['On', 'On', 'Off'])), k: 'text' })]);
  defs.push([{ h: H(s, '最後登入', 'Last sign-in') }, () => ({ t: `${md(s)} ${hm(r)}`, k: 'text' })]);
  defs.push([{ h: H(s, '狀態', 'Status') }, () => ({ t: L(s, r.pick(['啟用', '啟用', '啟用', '已鎖定', '停用']), r.pick(['Active', 'Active', 'Locked', 'Disabled'])), k: 'text' })]);
  opt(r, defs, 0.5, [{ h: H(s, '操作', 'Actions') }, () => ({ t: L(s, '編輯 · 停用', 'Edit · Disable'), k: 'text' })]);
  const res = recTable(s, { ...a, y, b: a.b - lh(fs) * 2 }, defs, () => person(s), { overflow: true });
  pagination(s, a, res.y + fs * 0.5);
  if (m) {
    p.layer = 1;
    const d = inner(m, Math.round(fs * 1.4));
    const q = person(s);
    let dy = d.y;
    if (mt === 'reset') {
      p.add(L(s, '重設密碼', 'Reset password'), d.x, dy, fs + 3, 'text');
      dy += lh(fs + 3) + fs;
      dy = kvList(s, d, dy, [
        { l: H(s, '使用者', 'User'), v: q.user, k: 'account' },
        { l: H(s, '姓名', 'Name'), v: pickName(s, q), k: 'pii_value' },
      ]);
      p.add(H(s, '臨時密碼', 'Temporary password'), d.x, dy, fs - 1, 'label');
      dy += lh(fs - 1) + 4;
      const pw = r.chance(0.55) ? tempPassword(r) : '●'.repeat(r.int(8, 12));
      p.add(pw, d.x + fs * 0.6, dy, fs + 1, 'password', {}, d.w * 0.7);
      const cp = L(s, '複製', 'Copy');
      p.add(cp, d.x + d.w - textWidth(cp, fs), dy, fs, 'text');
      dy += lh(fs + 1) + fs;
      p.add(L(s, '☑ 下次登入時要求變更密碼', '☑ Require change at next sign-in'), d.x, dy, fs - 1, 'text', {}, d.w);
      dy += lh(fs - 1) + Math.round(fs * 0.6);
      dy += putWrap(s, [L(s, '臨時密碼將寄送至 ', 'The password will be sent to '), { v: q.email, k: 'email' }], d.x, dy, fs - 1, d.w, 2, 'text') + fs;
    } else if (mt === 'disable') {
      p.add(L(s, '停用帳號', 'Disable account'), d.x, dy, fs + 3, 'text');
      dy += lh(fs + 3) + fs;
      dy += putWrap(s, [L(s, '確定要停用帳號 ', 'Disable account '), { v: q.user, k: 'account' }, L(s, ' 嗎？', '?')], d.x, dy, fs, d.w, 2, 'text') + fs * 0.6;
      dy += putWrap(s, [L(s, '停用後該使用者將無法登入，進行中的簽核將移交給代理人。', 'The user will no longer be able to sign in; pending approvals move to the delegate.')], d.x, dy, fs - 1, d.w, 3, 'text') + fs;
      dy = kvList(s, d, dy, [{ l: H(s, '代理人', 'Delegate'), v: anyName(s), k: 'pii_value' }]);
      p.add(L(s, '☐ 同時登出所有裝置', '☐ Sign out all sessions'), d.x, dy, fs - 1, 'text', {}, d.w);
      dy += lh(fs - 1) + fs;
    } else {
      p.add(L(s, '解除帳號鎖定', 'Unlock account'), d.x, dy, fs + 3, 'text');
      dy += lh(fs + 3) + fs;
      dy += putWrap(s, [L(s, '帳號 ', 'Account '), { v: q.user, k: 'account' }, L(s, ` 因連續登入失敗於 ${md(s)} ${hm(r)} 被鎖定。`, ` was locked on ${md(s)} after repeated failed sign-ins.`)], d.x, dy, fs, d.w, 3, 'text') + fs;
      p.add(L(s, '請輸入您的驗證碼以確認', 'Enter your verification code'), d.x, dy, fs - 1, 'label', {}, d.w);
      dy += lh(fs - 1) + Math.round(fs * 0.5);
      if (r.chance(0.5)) {
        const of = fs + 4;
        for (let i = 0; i < 6; i++) p.add(String(r.int(0, 9)), d.x + i * of * 1.6, dy, of, 'password');
        dy += lh(of) + fs;
      } else {
        p.add(`${r.digits(3)} ${r.digits(3)}`, d.x + fs * 0.6, dy, fs + 2, 'password');
        dy += lh(fs + 2) + fs;
      }
    }
    buttons(s, d, Math.max(dy, d.b - lh(fs) - fs * 0.5), [L(s, '取消', 'Cancel'), L(s, '確認', 'Confirm')]);
    p.layer = 0;
  }
  return false;
}

/** z4_benefits_enrolment：福利與團保名單（點數餘額）＋眷屬資料、福利錢包、持股信託。 */
function lyBenefits(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '福利與保險管理', 'Benefits Administration'), [L(s, '福利管理', 'Benefits'), L(s, '團體保險', 'Group insurance')]);
  let y = kpis(s, a, a.y, [
    { l: H(s, '投保人數', 'Enrolled'), v: withCommas(r.int(100, 3500)) },
    { l: H(s, '本月新增', 'New this month'), v: String(r.int(1, 40)) },
    { l: H(s, '待審核', 'Pending'), v: String(r.int(0, 25)) },
    { l: H(s, '預算執行率', 'Budget used'), v: `${r.int(20, 95)}%` },
  ]);
  y = toolbar(s, a, y, [{ t: L(s, '搜尋員工', 'Search employee'), k: 'placeholder' }, { t: `${L(s, '方案', 'Plan')}：${L(s, '全部', 'All')}` }], [{ t: L(s, '匯出投保名冊', 'Export roster') }]);
  const [ta, pa] = splitH({ ...a, y }, r.pick([0.56, 0.62]), fs * 1.5);
  const plans = s.lang === 'en' ? ['Plan A', 'Plan B', 'Plan A + dental', 'Basic'] : ['團保 A 方案', '團保 B 方案', 'A 方案＋牙科', '基本方案'];
  const pts = (n: number): string => (s.lang === 'en' ? `${withCommas(n)} pts` : r.chance(0.5) ? `${withCommas(n)} 點` : withCommas(n));
  const defs: Def<Person>[] = [];
  defs.push([{ h: H(s, '姓名', 'Name') }, (q) => ({ t: pickName(s, q), k: 'pii_value' })]);
  opt(r, defs, 0.7, [{ h: H(s, '員工編號', 'Emp. ID') }, (q) => ({ t: q.id, k: 'account' })]);
  defs.push([{ h: H(s, '方案', 'Plan') }, () => ({ t: r.pick(plans), k: 'text' })]);
  opt(r, defs, 0.6, [{ h: H(s, '眷屬', 'Dependents'), r: true }, () => ({ t: String(r.int(0, 4)), k: 'text' })]);
  defs.push([{ h: H(s, '月保費', 'Premium'), r: true }, () => ({ t: money(s, r.int(180, 2600)), k: 'other_amount' })]);
  defs.push([{ h: H(s, '點數餘額', 'Points balance'), r: true }, () => ({ t: pts(r.int(0, 30) * 500), k: 'balance_labeled' })]);
  opt(r, defs, 0.5, [{ h: H(s, '狀態', 'Status') }, () => ({ t: L(s, r.pick(['有效', '有效', '待生效', '退保']), r.pick(['Active', 'Active', 'Pending', 'Ended'])), k: 'text' })]);
  recTable(s, ta, defs, () => person(s));
  // 右側：選取員工
  const q = person(s);
  let py = pa.y;
  p.add(pickName(s, q), pa.x, py, fs + 4, 'pii_value', {}, pa.w);
  py += lh(fs + 4) + 3;
  p.add(q.id, pa.x, py, fs - 1, 'account', {}, pa.w * 0.45);
  p.add(q.dept, pa.x + pa.w * 0.5, py, fs - 1, 'text', {}, pa.w * 0.5);
  py += lh(fs - 1) + fs;
  const wallets = sampleOrdered(r, s.lang === 'en' ? ['Benefit wallet', 'Travel subsidy', 'Wellness fund'] : ['福利錢包', '旅遊補助', '健康補助金'], r.int(1, 3));
  const bf = fs + r.int(6, 12);
  const ww = pa.w / wallets.length;
  wallets.forEach((wn, i) => {
    p.add(wn, pa.x + i * ww, py, fs, 'text', {}, ww - fs);
    p.add(money(s, r.int(0, 20000)), pa.x + i * ww, py + lh(fs) + 4, bf, 'balance_unlabeled', {}, ww - fs);
  });
  py += lh(fs) + 4 + lh(bf) + 4;
  p.put([L(s, '年度額度 ', 'Annual cap '), { v: money(s, r.pick([12000, 15000, 20000, 30000])), k: 'other_amount' }], pa.x, py, fs - 1, pa.w * 0.5);
  p.put([L(s, '已使用 ', 'Used '), { v: money(s, r.int(0, 12000)), k: 'other_amount' }], pa.x + pa.w * 0.52, py, fs - 1, pa.w * 0.48);
  py += lh(fs - 1) + fs;
  if (r.chance(0.5)) {
    py = section(s, pa, py, L(s, '員工持股信託', 'Employee stock trust'));
    py = kvList(s, pa, py, [
      { l: H(s, '持有市值', 'Market value'), v: money(s, r.int(20000, 900000)), k: 'balance_labeled' },
      { l: H(s, '累計提撥', 'Contributed'), v: money(s, r.int(10000, 500000)), k: 'other_amount' },
      { l: H(s, '持有單位', 'Units'), v: withCommas(r.int(100, 9000) + r.int(0, 99) / 100, 2), k: 'text' },
    ], { f: fs - 1 });
    py += fs * 0.5;
  }
  py = section(s, pa, py, `${L(s, '眷屬', 'Dependents')} (${r.int(1, 3)})`);
  const rel = s.lang === 'en' ? ['Spouse', 'Child', 'Parent'] : ['配偶', '子女', '子女', '父親', '母親'];
  while (py + lh(fs) * 4 < pa.b && p.count < p.cap - 8) {
    const nm = anyName(s);
    p.add(nm, pa.x, py, fs, 'pii_value', {}, pa.w * 0.6);
    const rl = r.pick(rel);
    p.add(rl, pa.x + pa.w - textWidth(rl, fs - 1), py, fs - 1, 'text');
    py += lh(fs) + 3;
    const id = fakeTwId(r);
    py = kvList(s, pa, py, [
      { l: H(s, '生日', 'Birthday'), v: fakeBirthday(r), k: 'pii_value' },
      { l: H(s, '身分證字號', 'National ID'), v: r.chance(0.4) ? maskedId(r, id) : id, k: 'id_number' },
    ], { f: fs - 1 });
    py += fs * 0.4;
  }
  return false;
}

/** z4_attendance_report：出勤月報（KPI、圖表座標、表格；異常說明偶含就醫原因）。 */
function lyAttendance(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '出勤月報', 'Attendance Report'), [L(s, '報表中心', 'Reports'), L(s, '出勤', 'Attendance')]);
  let y = toolbar(s, a, a.y, [{ t: `${L(s, '月份', 'Month')}：2026/${pad2(s.month)}` }, { t: `${L(s, '部門', 'Dept')}：${dept(s)}` }, { t: L(s, '僅顯示異常', 'Exceptions only') }], [{ t: L(s, '匯出 Excel', 'Export Excel') }, { t: L(s, '列印', 'Print') }]);
  y = kpis(s, a, y, [
    { l: H(s, '應出勤人數', 'Headcount'), v: String(r.int(30, 900)) },
    { l: H(s, '遲到', 'Late'), v: String(r.int(0, 60)) },
    { l: H(s, '未打卡', 'Missed punches'), v: String(r.int(0, 40)) },
    { l: H(s, '加班總時數', 'Overtime hrs'), v: withCommas(r.int(100, 9000) + 0.5, 1) },
  ].slice(0, r.int(3, 4)));
  if (r.chance(0.5)) {
    const chH = Math.round(fs * r.pick([8, 10]));
    const lf = fs - 2;
    for (let i = 0; i <= 3; i++) {
      p.add(String((3 - i) * r.pick([10, 20])), a.x, y + (chH * i) / 3, lf, 'text');
    }
    const lx = a.x + fs * 3;
    for (let d = 1; d <= 28; d += r.pick([3, 4, 7])) p.add(String(d), lx + ((a.w * 0.7 - fs * 3) * (d - 1)) / 27, y + chH + lh(lf) + 4, lf, 'text');
    let gx = a.x + a.w * 0.75;
    for (const t of s.lang === 'en' ? ['● Attendance %', '● Overtime'] : ['● 出勤率', '● 加班時數']) {
      p.add(t, gx, y, fs - 1, 'text');
      gx += textWidth(t, fs - 1) + fs * 1.5;
    }
    y += chH + lh(lf) * 2 + fs * 1.2;
  }
  type Rec = { q: Person };
  const note = (): Cell => {
    const v = r.next();
    if (v < 0.5) return { t: '—', k: 'text' };
    if (v < 0.7) return { t: `${md(s)} ${L(s, '上班未打卡', 'missed clock-in')}`, k: 'text' };
    if (v < 0.83) return { t: `${md(s)} ${L(s, '忘刷卡（已補登）', 'forgot badge (fixed)')}`, k: 'text' };
    return pc([`${md(s)} ${L(s, '就醫：', 'clinic: ')}`, { v: s.lang === 'en' ? r.pick(DIAG_EN) : r.pick(DIAG), k: 'pii_value' }]);
  };
  const defs: Def<Rec>[] = [];
  defs.push([{ h: H(s, '員工編號', 'Emp. ID') }, (x) => ({ t: x.q.id, k: 'account' })]);
  defs.push([{ h: H(s, '姓名', 'Name') }, (x) => ({ t: pickName(s, x.q), k: 'pii_value' })]);
  opt(r, defs, 0.4, [{ h: H(s, '部門', 'Dept') }, (x) => ({ t: x.q.dept, k: 'text' })]);
  defs.push([{ h: H(s, '出勤天數', 'Days'), r: true }, () => ({ t: String(r.int(15, 23)), k: 'text' })]);
  defs.push([{ h: H(s, '遲到', 'Late'), r: true }, () => ({ t: String(r.int(0, 4)), k: 'text' })]);
  opt(r, defs, 0.5, [{ h: H(s, '早退', 'Early'), r: true }, () => ({ t: String(r.int(0, 2)), k: 'text' })]);
  defs.push([{ h: H(s, '未打卡', 'Missed'), r: true }, () => ({ t: String(r.int(0, 3)), k: 'text' })]);
  defs.push([{ h: H(s, '加班時數', 'OT hrs'), r: true }, () => ({ t: (r.int(0, 92) / 2).toFixed(1), k: 'text' })]);
  opt(r, defs, 0.6, [{ h: H(s, '請假時數', 'Leave hrs'), r: true }, () => ({ t: String(r.int(0, 5) * 4), k: 'text' })]);
  defs.push([{ h: H(s, '異常說明', 'Notes') }, note]);
  const res = recTable(s, { ...a, y, b: a.b - lh(fs) * 2 }, defs, () => ({ q: person(s) }), { overflow: true });
  p.add(L(s, `資料更新時間 2026/${pad2(s.month)}/${pad2(r.int(1, 28))} 02:00`, `Last refreshed ${pad2(s.month)}/${pad2(r.int(1, 28))} 02:00`), a.x, res.y + fs * 0.5, fs - 2, 'text');
  return false;
}

/** z4_employee_profile_drawer：名冊背景＋右側員工資料抽屜（身分證、生日、地址、緊急聯絡人、薪轉）。 */
function lyProfileDrawer(s: S): boolean {
  const { p, r, fs } = s;
  const d0 = drawerRect(s, r.pick([0.4, 0.46, 0.52]));
  const a = chrome(s, L(s, '員工名冊', 'Employee Directory'), [L(s, '人事管理', 'People'), L(s, '員工名冊', 'Directory')]);
  const y = toolbar(s, a, a.y, [{ t: L(s, '搜尋員工', 'Search employees'), k: 'placeholder' }, { t: `${L(s, '部門', 'Dept')}：${L(s, '全部', 'All')}` }], [{ t: L(s, '匯出', 'Export') }]);
  const defs = rosterDefs(s);
  table(s, { ...a, y }, defs.map((d) => ({ h: d.h, r: d.r })), () => {
    const q = person(s);
    return defs.map((d) => d.c(q));
  });
  p.layer = 1;
  const d = inner(d0, Math.round(fs * 1.4));
  const q = person(s);
  let dy = d.y;
  p.add('✕', d.x + d.w - textWidth('✕', fs + 2), dy, fs + 2, 'text');
  p.add(pickName(s, q), d.x, dy, fs + 6, 'pii_value', {}, d.w - fs * 2.5);
  dy += lh(fs + 6) + 3;
  if (r.chance(0.6)) {
    p.add(q.en, d.x, dy, fs, 'pii_value', {}, d.w);
    dy += lh(fs) + 3;
  }
  p.add(q.id, d.x, dy, fs - 1, 'account');
  const ix = d.x + textWidth(q.id, fs - 1) + fs;
  p.add(`${q.title} · ${q.dept}`, ix, dy, fs - 1, 'text', {}, d.x + d.w - ix);
  dy += lh(fs - 1) + fs;
  dy = tabs(s, d, dy, s.lang === 'en' ? ['Profile', 'Contact', 'Payroll', 'Dependents', 'Files'] : ['基本資料', '聯絡資訊', '薪資', '眷屬', '文件']);
  const id = fakeTwId(r);
  const mode = r.pick(s.modes);
  const secs: [string, KvItem[]][] = [
    [
      L(s, '基本資料', 'Profile'),
      sampleOrdered(r, [
        { l: H(s, '身分證字號', 'National ID'), v: r.chance(0.35) ? maskedId(r, id) : id, k: 'id_number' as TruthKind },
        { l: H(s, '出生日期', 'Date of birth'), v: fakeBirthday(r), k: 'pii_value' as TruthKind },
        { l: H(s, '性別', 'Gender'), v: L(s, r.pick(['男', '女']), r.pick(['Male', 'Female'])), k: 'pii_value' as TruthKind },
        { l: H(s, '婚姻狀況', 'Marital status'), v: L(s, r.pick(['未婚', '已婚']), r.pick(['Single', 'Married'])), k: 'pii_value' as TruthKind },
        { l: H(s, '到職日', 'Hire date'), v: q.hire, k: 'text' as TruthKind },
        { l: H(s, '職等', 'Grade'), v: `${r.pick(['P', 'M', 'T'])}${r.int(1, 7)}`, k: 'text' as TruthKind },
        { l: H(s, '健保卡號', 'NHI card no.'), v: nhiNo(r), k: 'account' as TruthKind },
      ], r.int(4, 6)),
    ],
    [
      L(s, '聯絡資訊', 'Contact'),
      sampleOrdered(r, [
        { l: H(s, '手機', 'Mobile'), v: q.mobile, k: 'phone' as TruthKind },
        { l: H(s, '住家電話', 'Home phone'), v: fakeLandline(r), k: 'phone' as TruthKind },
        { l: H(s, '公司信箱', 'Work email'), v: q.email, k: 'email' as TruthKind },
        { l: H(s, '私人信箱', 'Personal email'), v: fakeEmail(r), k: 'email' as TruthKind },
        { l: H(s, '戶籍地址', 'Registered address'), v: fakeAddress(r), k: 'pii_value' as TruthKind, wrap: 2 },
        r.chance(0.3) ? { l: H(s, '通訊地址', 'Mailing address'), v: L(s, '同戶籍地址', 'Same as registered'), k: 'text' as TruthKind } : { l: H(s, '通訊地址', 'Mailing address'), v: fakeAddress(r), k: 'pii_value' as TruthKind, wrap: 2 },
      ], r.int(4, 6)),
    ],
    [
      L(s, '緊急聯絡人', 'Emergency contact'),
      [
        { l: H(s, '姓名', 'Name'), v: anyName(s), k: 'pii_value' },
        { l: H(s, '關係', 'Relationship'), v: L(s, r.pick(['配偶', '父親', '母親', '兄弟', '姊妹']), r.pick(['Spouse', 'Father', 'Mother', 'Sibling'])), k: 'text' },
        { l: H(s, '電話', 'Phone'), v: fakeMobile(r), k: 'phone' },
      ],
    ],
    [
      L(s, '薪資', 'Payroll'),
      [
        { l: H(s, '本薪', 'Base salary'), v: money(s, r.int(28, 150) * 1000), k: 'other_amount' },
        { l: H(s, '職務加給', 'Role allowance'), v: money(s, r.pick([0, 2000, 3000, 5000, 8000])), k: 'other_amount' },
        { l: H(s, '薪轉銀行', 'Bank'), v: r.pick(BANKS), k: 'text' },
        { l: H(s, '薪轉帳號', 'Account no.'), v: r.chance(0.3) ? fakeMaskedAccount(r) : fakeBankAccount(r), k: 'account' },
        { l: H(s, '勞退自提', 'Pension self-contribution'), v: `${r.pick([0, 0, 3, 6])}%`, k: 'text' },
      ],
    ],
  ];
  for (const [title, items] of secs) {
    if (dy + lh(fs) * 3 > d.b) break;
    dy = section(s, d, dy, title);
    dy = kvList(s, d, dy, items, { mode, f: fs - 1 });
    dy += Math.round(fs * 0.6);
  }
  p.layer = 0;
  return false;
}

/** z4_role_permission_matrix：角色 × 權限矩陣＋角色成員表＋變更紀錄句。 */
function lyPerms(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '角色與權限', 'Roles & Permissions'), [L(s, '系統管理', 'Admin'), L(s, '權限管理', 'Access control')]);
  const [la, ra] = splitH(a, 0.2, fs * 1.5);
  const roles = s.lang === 'en' ? ROLES_EN : ROLES_ZH;
  let ly = section(s, la, la.y, L(s, '角色', 'Roles'));
  for (const rl of roles) {
    if (ly + lh(fs) > la.b) break;
    p.add(`${rl} (${r.int(1, 300)})`, la.x, ly, fs, 'text', {}, la.w);
    ly += lh(fs) + Math.round(fs * 0.8);
  }
  p.add(L(s, '+ 新增角色', '+ New role'), la.x, ly + fs * 0.5, fs, 'text', {}, la.w);
  const perms = sampleOrdered(r, s.lang === 'en' ? PERMS_EN : PERMS_ZH, r.int(6, 10));
  const cols = sampleOrdered(r, roles, r.int(4, 6));
  let pw = 0;
  for (const t of perms) pw = Math.max(pw, textWidth(t, fs));
  pw += fs * 1.5;
  const colW = (ra.w - pw) / cols.length;
  let y = ra.y;
  cols.forEach((c, i) => {
    p.add(c, ra.x + pw + i * colW, y, fs - 1, 'label', {}, colW - fs * 0.8);
  });
  y += lh(fs) + Math.round(fs * 0.8);
  for (const pm of perms) {
    p.add(pm, ra.x, y, fs, 'text', {}, pw - fs);
    cols.forEach((_, i) => {
      const v = r.next();
      p.add(v < 0.45 ? '✓' : v < 0.8 ? '—' : L(s, '僅檢視', 'View'), ra.x + pw + i * colW, y, fs, 'text', {}, colW - fs);
    });
    y += lh(fs) + Math.round(s.pad) + 4;
  }
  y += fs;
  y = section(s, ra, y, `${L(s, '角色成員', 'Members')}：${r.pick(cols)}`);
  const logH = lh(fs) * 4 + fs * 2;
  const res = recTable(
    s,
    { ...ra, y, b: ra.b - logH },
    [
      [{ h: H(s, '使用者', 'User') }, (q) => ({ t: q.user, k: 'account' })],
      [{ h: H(s, '姓名', 'Name') }, (q) => ({ t: pickName(s, q), k: 'pii_value' })],
      [{ h: 'Email' }, (q) => ({ t: q.email, k: 'email' })],
      [{ h: H(s, '加入時間', 'Added') }, () => ({ t: rdate(s, 2023, 2026), k: 'text' })],
      [{ h: '' }, () => ({ t: L(s, '移除', 'Remove'), k: 'text' })],
    ] as Def<Person>[],
    () => person(s),
    { maxRows: r.int(4, 12) },
  );
  let gy = section(s, ra, res.y + fs * 0.6, L(s, '最近變更', 'Recent changes'));
  for (let i = 0; i < 3; i++) {
    if (gy + lh(fs - 1) > ra.b) break;
    const pm = r.pick(perms);
    const rl = r.pick(cols);
    p.put([{ v: person(s).user, k: 'account' }, L(s, ` 於 ${md(s)} 將「${pm}」加入「${rl}」`, ` added "${pm}" to "${rl}" on ${md(s)}`)], ra.x, gy, fs - 1, ra.w);
    gy += lh(fs - 1) + 4;
  }
  return false;
}

type Field = { l: string; v: () => string; k: TruthKind; ph: string; wrap?: number | undefined };
/** 表單格線：標籤在上或在左；未填的欄位顯示 placeholder。 */
function formGrid(s: S, a: Area, y: number, fields: readonly Field[], o: { above: boolean; ncol: number; fill: number }): number {
  const { p, r, fs } = s;
  const gapX = Math.round(fs * 2);
  const colW = (a.w - gapX * (o.ncol - 1)) / o.ncol;
  let lw = 0;
  for (const fd of fields) lw = Math.max(lw, textWidth(fd.l, fs) + fs * 2);
  lw = Math.min(colW * 0.4, lw);
  const inH = lh(fs) + Math.round(fs * 0.9);
  let rowY = y;
  for (let i = 0; i < fields.length; i += o.ncol) {
    if (rowY + inH + lh(fs) > a.b) break;
    let rowH = 0;
    for (let c = 0; c < o.ncol && i + c < fields.length; c++) {
      const fd = at(fields, i + c);
      const x = a.x + c * (colW + gapX);
      let yy = rowY;
      const req = r.chance(0.35);
      const label = req ? (r.chance(0.5) ? `* ${fd.l}` : `${fd.l} *`) : fd.l;
      let ix = x;
      let iw = colW;
      if (o.above) {
        p.add(label, x, yy, fs - 1, 'label', {}, colW);
        yy += lh(fs - 1) + Math.round(fs * 0.35);
      } else {
        p.add(label, x, yy + Math.round(fs * 0.45), fs, 'label', {}, lw - fs);
        ix = x + lw;
        iw = colW - lw;
      }
      const tx = ix + Math.round(fs * 0.7);
      const tw = iw - Math.round(fs * 1.4);
      let h = inH;
      if (r.chance(o.fill)) {
        const used = putWrap(s, [{ v: fd.v(), k: fd.k }], tx, yy + Math.round(fs * 0.45), fs, tw, fd.wrap ?? 1, 'text');
        h = Math.max(inH, used + Math.round(fs * 0.9));
      } else p.add(fd.ph, tx, yy + Math.round(fs * 0.45), fs, 'placeholder', {}, tw);
      yy += h;
      rowH = Math.max(rowH, yy - rowY);
    }
    rowY += rowH + Math.round(fs * 0.9);
  }
  return rowY;
}

function schoolName(r: Rng): string {
  return `${r.pick(['國立', '私立'])}${r.pick(['東海岸', '中原野', '明德', '文華', '光啟', '育英'])}${r.pick(['大學', '科技大學'])}`;
}
function companyName(r: Rng): string {
  return `${r.pick(['宏遠', '長青', '聯合', '新樂', '大同興', '欣藍'])}${r.pick(['科技', '實業', '國際', '電子'])}股份有限公司`;
}

/** z4_new_hire_form（個資填寫頁）：新進人員資料表單，所有輸入值都要遮（非個資欄位標 input_value）。 */
function lyNewHireForm(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '新進人員資料填寫', 'New Hire Information'), [L(s, '到職報到', 'Onboarding'), L(s, '個人資料', 'Personal details')], { side: r.chance(0.3) });
  const steps = s.lang === 'en' ? ['1 Basics', '2 Contact', '3 Payroll & account', '4 Review'] : ['1 基本資料', '2 聯絡方式', '3 薪轉與帳號', '4 確認送出'];
  let sx = a.x;
  steps.forEach((st, i) => {
    if (i > 0) {
      p.add('›', sx, a.y, fs, 'text');
      sx += fs * 2;
    }
    p.add(st, sx, a.y, fs, 'text');
    sx += textWidth(st, fs) + fs * 1.2;
  });
  let y = a.y + lh(fs) + fs * 1.4;
  const en = s.lang === 'en';
  const basic: Field[] = [
    { l: H(s, '中文姓名', 'Name (Chinese)'), v: () => fakeName(r), k: 'pii_value', ph: L(s, '請輸入中文姓名', 'Enter your name') },
    { l: H(s, '英文姓名（同護照）', 'Name (as in passport)'), v: () => enName(r).toUpperCase(), k: 'pii_value', ph: L(s, '例：WANG, XIAO-MING', 'e.g. WANG, XIAO-MING') },
    { l: H(s, '身分證字號', 'National ID'), v: () => fakeTwId(r), k: 'id_number', ph: L(s, '例：A123456789', 'e.g. A123456789') },
    { l: H(s, '出生日期', 'Date of birth'), v: () => fakeBirthday(r), k: 'pii_value', ph: 'YYYY/MM/DD' },
    { l: H(s, '性別', 'Gender'), v: () => L(s, r.pick(['男', '女', '不提供']), r.pick(['Male', 'Female', 'Prefer not to say'])), k: 'pii_value', ph: L(s, '請選擇', 'Select') },
    { l: H(s, '婚姻狀況', 'Marital status'), v: () => L(s, r.pick(['未婚', '已婚']), r.pick(['Single', 'Married'])), k: 'pii_value', ph: L(s, '請選擇', 'Select') },
    { l: H(s, '最高學歷', 'Education'), v: () => L(s, r.pick(['大學', '碩士', '高中職', '博士', '專科']), r.pick(["Bachelor's", "Master's", 'High school', 'PhD'])), k: 'input_value', ph: L(s, '請選擇', 'Select') },
    { l: H(s, '畢業學校', 'School'), v: () => schoolName(r), k: 'input_value', ph: L(s, '請輸入學校名稱', 'School name') },
    { l: H(s, '科系', 'Major'), v: () => r.pick(['資訊管理系', '企業管理系', '會計系', '電機工程系', '外國語文學系']), k: 'input_value', ph: L(s, '請輸入科系', 'Major') },
    { l: H(s, '前一份工作', 'Previous employer'), v: () => companyName(r), k: 'input_value', ph: L(s, '無則免填', 'Leave blank if none') },
  ];
  const contact: Field[] = [
    { l: H(s, '手機', 'Mobile'), v: () => fakeMobile(r), k: 'phone', ph: L(s, '例：0912-345-678', 'e.g. 0912-345-678') },
    { l: H(s, '市話', 'Home phone'), v: () => fakeLandline(r), k: 'phone', ph: L(s, '例：02-2345-6789', 'e.g. 02-2345-6789') },
    { l: H(s, '個人 Email', 'Personal email'), v: () => fakeEmail(r), k: 'email', ph: 'name@example.com' },
    { l: H(s, '戶籍地址', 'Registered address'), v: () => fakeAddress(r), k: 'pii_value', ph: L(s, '請輸入完整地址（含鄰里）', 'Full address'), wrap: 2 },
    { l: H(s, '通訊地址', 'Mailing address'), v: () => fakeAddress(r), k: 'pii_value', ph: L(s, '同戶籍地址可免填', 'Leave blank if same'), wrap: 2 },
    { l: H(s, '緊急聯絡人', 'Emergency contact'), v: () => fakeName(r), k: 'pii_value', ph: L(s, '請輸入姓名', 'Name') },
    { l: H(s, '關係', 'Relationship'), v: () => L(s, r.pick(['父', '母', '配偶', '兄', '姊', '朋友']), r.pick(['Father', 'Mother', 'Spouse', 'Friend'])), k: 'input_value', ph: L(s, '請選擇', 'Select') },
    { l: H(s, '緊急聯絡電話', 'Emergency phone'), v: () => fakeMobile(r), k: 'phone', ph: L(s, '請輸入電話', 'Phone') },
  ];
  const pay: Field[] = [
    { l: H(s, '薪轉銀行', 'Bank'), v: () => r.pick(BANKS), k: 'input_value', ph: L(s, '請選擇銀行', 'Select bank') },
    { l: H(s, '分行', 'Branch'), v: () => `${r.pick(['南京東路', '板橋', '中壢', '西屯', '新竹科學園區', '前鎮'])}分行`, k: 'input_value', ph: L(s, '請輸入分行', 'Branch') },
    { l: H(s, '帳號', 'Account no.'), v: () => fakeBankAccount(r), k: 'account', ph: L(s, '請輸入 12–14 碼帳號', '12–14 digits') },
    { l: H(s, '戶名', 'Account holder'), v: () => fakeName(r), k: 'pii_value', ph: L(s, '須與本人姓名相同', 'Must match your name') },
    { l: H(s, '登入密碼', 'Password'), v: () => '●'.repeat(r.int(8, 12)), k: 'password', ph: L(s, '至少 8 碼，含英數字', 'At least 8 characters') },
    { l: H(s, '確認密碼', 'Confirm password'), v: () => '●'.repeat(r.int(8, 12)), k: 'password', ph: L(s, '再輸入一次', 'Re-enter') },
    { l: H(s, '預計到職日', 'Start date'), v: () => rdate(s, 2026, 2027), k: 'input_value', ph: 'YYYY/MM/DD' },
    { l: H(s, '制服尺寸', 'Uniform size'), v: () => r.pick(['S', 'M', 'L', 'XL']), k: 'input_value', ph: L(s, '請選擇', 'Select') },
    { l: H(s, '餐食偏好', 'Meal preference'), v: () => L(s, r.pick(['葷', '素', '蛋奶素']), r.pick(['Regular', 'Vegetarian'])), k: 'input_value', ph: L(s, '請選擇', 'Select') },
  ];
  const groups = [basic, contact, pay];
  const g0 = r.int(0, 2);
  const ncol = a.w > fs * 70 ? r.pick([2, 3]) : a.w > fs * 40 ? 2 : 1;
  const above = r.chance(0.6);
  for (let k = 0; k < 2; k++) {
    const g = at(groups, (g0 + k) % 3);
    if (y + lh(fs) * 4 > a.b) break;
    y = section(s, a, y, at(s.lang === 'en' ? ['Basic information', 'Contact', 'Payroll & sign-in'] : ['基本資料', '聯絡方式', '薪轉與登入帳號'], (g0 + k) % 3));
    y = formGrid(s, a, y, g, { above, ncol, fill: r.pick([0.6, 0.8, 0.95]) });
    y += fs * 0.5;
  }
  if (y + lh(fs) * 4 < a.b) {
    y += putWrap(s, [en ? '☐ I consent to the company collecting, processing and using the personal data above for HR purposes.' : '☐ 本人同意公司依個人資料保護法蒐集、處理及利用上述個人資料，作為人事管理之用。'], a.x, y, fs - 1, a.w, 2, 'text') + fs;
    buttons(s, a, y, [L(s, '上一步', 'Back'), L(s, '儲存草稿', 'Save draft'), L(s, '下一步', 'Next')]);
  }
  return true;
}

/** z4_profile_edit_form（個資填寫頁）：員工自助修改個人資料（唯讀欄位照原類別，輸入欄位照個資填寫頁規則）。 */
function lyProfileEditForm(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '修改個人資料', 'Edit My Profile'), [L(s, '員工自助', 'Self-service'), L(s, '個人資料', 'My profile')], { side: r.chance(0.6) });
  const q = person(s);
  let y = a.y;
  if (r.chance(0.6)) {
    p.put([L(s, '上次更新：', 'Last updated: '), `${rdate(s)} `, L(s, '由 ', 'by '), { v: person(s).user, k: 'account' }], a.x, y, fs - 2, a.w);
    y += lh(fs - 2) + fs * 0.6;
  }
  y = section(s, a, y, L(s, '基本資料（唯讀）', 'Basic info (read-only)'));
  const half = { ...a, w: a.w * 0.48 };
  const half2 = { ...a, x: a.x + a.w * 0.52, w: a.w * 0.48 };
  const y1 = kvList(s, half, y, [
    { l: H(s, '員工編號', 'Emp. ID'), v: q.id, k: 'account' },
    { l: H(s, '姓名', 'Name'), v: pickName(s, q), k: 'pii_value' },
  ], { mode: 'right' });
  const y2 = kvList(s, half2, y, [
    { l: H(s, '部門', 'Dept'), v: q.dept, k: 'text' },
    { l: H(s, '到職日', 'Hire date'), v: q.hire, k: 'text' },
  ], { mode: 'right' });
  y = Math.max(y1, y2) + fs * 0.6;
  const ncol = a.w > fs * 50 ? 2 : 1;
  const above = r.chance(0.4);
  const fill = r.pick([0.8, 0.9, 1]);
  const secs: [string, Field[]][] = [
    [
      L(s, '聯絡方式', 'Contact'),
      [
        { l: H(s, '手機', 'Mobile'), v: () => fakeMobile(r), k: 'phone', ph: L(s, '例：0912-345-678', 'e.g. 0912-345-678') },
        { l: H(s, '市話', 'Home phone'), v: () => fakeLandline(r), k: 'phone', ph: L(s, '選填', 'Optional') },
        { l: H(s, '私人信箱', 'Personal email'), v: () => fakeEmail(r), k: 'email', ph: 'name@example.com' },
      ],
    ],
    [
      L(s, '通訊地址', 'Mailing address'),
      [
        { l: H(s, '縣市', 'City'), v: () => r.pick(CITY), k: 'pii_value', ph: L(s, '請選擇', 'Select') },
        { l: H(s, '鄉鎮市區', 'District'), v: () => r.pick(DIST), k: 'pii_value', ph: L(s, '請選擇', 'Select') },
        { l: H(s, '郵遞區號', 'Postcode'), v: () => String(r.int(100, 983)), k: 'pii_value', ph: '000' },
        { l: H(s, '詳細地址', 'Street address'), v: () => streetAddr(r), k: 'pii_value', ph: L(s, '路名、巷弄、門牌、樓層', 'Street, lane, no., floor') },
      ],
    ],
    [
      L(s, '緊急聯絡人', 'Emergency contact'),
      [
        { l: H(s, '姓名', 'Name'), v: () => fakeName(r), k: 'pii_value', ph: L(s, '請輸入姓名', 'Name') },
        { l: H(s, '關係', 'Relationship'), v: () => L(s, r.pick(['配偶', '父親', '母親', '子女', '朋友']), r.pick(['Spouse', 'Parent', 'Child', 'Friend'])), k: 'input_value', ph: L(s, '請選擇', 'Select') },
        { l: H(s, '電話', 'Phone'), v: () => fakeMobile(r), k: 'phone', ph: L(s, '請輸入電話', 'Phone') },
      ],
    ],
    [
      L(s, '眷屬', 'Dependent'),
      [
        { l: H(s, '眷屬姓名', 'Name'), v: () => fakeName(r), k: 'pii_value', ph: L(s, '請輸入姓名', 'Name') },
        { l: H(s, '眷屬生日', 'Birthday'), v: () => fakeBirthday(r), k: 'pii_value', ph: 'YYYY/MM/DD' },
        { l: H(s, '眷屬身分證字號', 'Dependent ID'), v: () => fakeTwId(r), k: 'id_number', ph: L(s, '例：A123456789', 'e.g. A123456789') },
      ],
    ],
    [
      L(s, '變更密碼', 'Change password'),
      [
        { l: H(s, '目前密碼', 'Current password'), v: () => '●'.repeat(r.int(8, 12)), k: 'password', ph: L(s, '請輸入目前密碼', 'Current password') },
        { l: H(s, '新密碼', 'New password'), v: () => '●'.repeat(r.int(8, 12)), k: 'password', ph: L(s, '至少 8 碼', 'At least 8 characters') },
      ],
    ],
  ];
  for (const [t, fields] of sampleOrdered(r, secs, r.int(3, 5))) {
    if (y + lh(fs) * 4 > a.b) break;
    y = section(s, a, y, t);
    y = formGrid(s, a, y, fields, { above, ncol, fill });
  }
  if (y + lh(fs) * 4 < a.b) {
    p.add(H(s, '變更原因', 'Reason for change'), a.x, y, fs - 1, 'label');
    y += lh(fs - 1) + 4;
    if (r.chance(0.6)) p.add(L(s, r.pick(['搬家', '更換手機門號', '結婚後更新資料', '新增眷屬']), r.pick(['Moved house', 'New phone number', 'Added a dependent'])), a.x + fs * 0.7, y, fs, 'input_value');
    else p.add(L(s, '請簡述變更原因', 'Briefly describe'), a.x + fs * 0.7, y, fs, 'placeholder');
    y += lh(fs) + fs * 1.4;
    buttons(s, a, y, [L(s, '取消', 'Cancel'), L(s, '送出審核', 'Submit for review')]);
  }
  return true;
}

/** z4_payslip_view：薪資單檢視（PDF 樣式紙張，金額全是一般金額，匯入帳號要遮）。 */
function lyPayslip(s: S): boolean {
  const { p, r, fs } = s;
  const q = person(s);
  const tb = Math.round(fs * 3);
  const fy = (tb - lh(fs)) / 2;
  p.icon(fs, (tb - fs * 1.4) / 2, fs * 1.4, fs * 1.4);
  p.put([{ v: q.cn, k: 'pii_value' }, `_2026${pad2(s.month)}_${L(s, '薪資單', 'payslip')}.pdf`], fs * 3.2, fy, fs, p.VW * 0.4);
  let rx = p.VW - fs;
  for (const t of [L(s, '下載', 'Download'), L(s, '列印', 'Print'), `${r.pick([100, 125, 150])}%`, '1 / 1']) {
    rx -= textWidth(t, fs);
    p.add(t, rx, fy, fs, 'text');
    rx -= fs * 2;
  }
  const pw = Math.min(p.VW * r.pick([0.58, 0.66]), fs * 62);
  const px = (p.VW - pw) / 2;
  const pad = Math.round(fs * 2);
  const a: Area = { x: px + pad, y: tb + fs * 1.5 + pad, w: pw - 2 * pad, b: p.VH - fs };
  let y = a.y;
  p.add(companyName(r), a.x, y, fs + 4, 'text', {}, a.w);
  const conf = L(s, '機密 CONFIDENTIAL', 'CONFIDENTIAL');
  p.add(conf, a.x + a.w - textWidth(conf, fs - 2), y, fs - 2, 'text');
  y += lh(fs + 4) + 4;
  p.add(L(s, `2026 年 ${s.month} 月 薪資明細表`, `Payslip — ${pad2(s.month)}/2026`), a.x, y, fs + 2, 'text', {}, a.w);
  y += lh(fs + 2) + fs;
  const hl = { ...a, w: a.w * 0.48 };
  const hr = { ...a, x: a.x + a.w * 0.52, w: a.w * 0.48 };
  const mode = r.pick<Mode>(['right', 'inline', 'right']);
  const y1 = kvList(s, hl, y, [
    { l: H(s, '姓名', 'Name'), v: pickName(s, q), k: 'pii_value' },
    { l: H(s, '員工編號', 'Emp. ID'), v: q.id, k: 'account' },
    { l: H(s, '部門', 'Dept'), v: q.dept, k: 'text' },
    { l: H(s, '職稱', 'Title'), v: q.title, k: 'text' },
  ], { mode, f: fs - 1 });
  const y2 = kvList(s, hr, y, [
    { l: H(s, '發薪日', 'Pay date'), v: dstr(s, 2026, s.month, 5), k: 'text' },
    { l: H(s, '計薪期間', 'Period'), v: `${pad2(s.month)}/01–${pad2(s.month)}/28`, k: 'text' },
    { l: H(s, '匯入銀行', 'Bank'), v: r.pick(BANKS), k: 'text' },
    { l: H(s, '匯入帳號', 'Account'), v: r.chance(0.5) ? fakeMaskedAccount(r) : fakeBankAccount(r), k: 'account' },
  ], { mode, f: fs - 1 });
  y = Math.max(y1, y2) + fs;
  const earn = s.lang === 'en' ? ['Base salary', 'Meal allowance', 'Role allowance', 'Overtime', 'Attendance bonus'] : ['本薪', '伙食津貼', '職務加給', '加班費', '全勤獎金'];
  const ded = s.lang === 'en' ? ['Labor insurance', 'Health insurance', 'Pension (self)', 'Income tax', 'Welfare fund', 'Leave deduction'] : ['勞保費', '健保費', '勞退自提', '所得稅', '職工福利金', '請假扣款'];
  const tl = { ...a, w: a.w * 0.47 };
  const tr = { ...a, x: a.x + a.w * 0.53, w: a.w * 0.47 };
  const sums = [0, 0];
  const twoCol = (area: Area, head: string, items: readonly string[], lo: number, hi: number, si: number): number => {
    let yy = area.y;
    p.add(head, area.x, yy, fs, 'label');
    const ah = H(s, '金額', 'Amount');
    p.add(ah, area.x + area.w - textWidth(ah, fs), yy, fs, 'label');
    yy += lh(fs) + Math.round(fs * 0.6);
    for (const it of items) {
      p.add(it, area.x, yy, fs - 1, 'text', {}, area.w * 0.55);
      const n = r.int(lo, hi);
      sums[si] = (sums[si] ?? 0) + n;
      const v = money(s, n);
      p.add(v, area.x + area.w - textWidth(v, fs - 1), yy, fs - 1, 'other_amount');
      yy += lh(fs - 1) + Math.round(s.pad) + 3;
    }
    return yy;
  };
  const e1 = twoCol({ ...tl, y }, H(s, '應發項目', 'Earnings'), earn, 800, 60000, 0);
  const e2 = twoCol({ ...tr, y }, H(s, '應扣項目', 'Deductions'), sampleOrdered(r, ded, r.int(4, 6)), 0, 5000, 1);
  const gross = sums[0] ?? 0;
  const dedT = sums[1] ?? 0;
  y = Math.max(e1, e2) + fs;
  for (const [l0, big, amt] of [[H(s, '應發合計', 'Gross pay'), false, gross], [H(s, '應扣合計', 'Total deductions'), false, dedT], [H(s, '實發金額', 'Net pay'), true, gross - dedT]] as [string, boolean, number][]) {
    const f0 = big ? fs + 4 : fs;
    p.add(l0, a.x, y, f0, 'label');
    const v = money(s, amt);
    p.add(v, a.x + a.w - textWidth(v, f0), y, f0, 'other_amount');
    y += lh(f0) + Math.round(fs * 0.5);
  }
  y += fs * 0.5;
  p.put([L(s, '年度累計應稅所得 ', 'YTD taxable income '), { v: money(s, r.int(200000, 2000000)), k: 'other_amount' }], a.x, y, fs - 1, a.w);
  y += lh(fs - 1) + 4;
  p.add(L(s, `本月加班 ${r.int(0, 46)} 小時 · 特休剩餘 ${r.int(0, 30) / 2} 天 · 病假 ${r.int(0, 3)} 天`, `OT ${r.int(0, 46)}h · PTO left ${r.int(0, 30) / 2}d · Sick ${r.int(0, 3)}d`), a.x, y, fs - 1, 'text', {}, a.w);
  y += lh(fs - 1) + fs;
  p.add(L(s, '本薪資單僅供本人參閱，請妥善保管。', 'This payslip is confidential to the employee.'), a.x, y, fs - 2, 'text', {}, a.w);
  y += lh(fs - 2) + 4;
  p.put([L(s, '如有疑問請洽薪資組 ', 'Questions? Contact '), { v: roleEmail(s), k: 'email', e: { optional: true } }], a.x, y, fs - 2, a.w);
  y += lh(fs - 2) + 4;
  p.add(L(s, `員工服務專線 0800-${r.digits(3)}-${r.digits(3)}（週一至週五 9:00–18:00）`, `Employee hotline 0800-${r.digits(3)}-${r.digits(3)}`), a.x, y, fs - 2, 'text', {}, a.w);
  return false;
}

/** z4_overtime_review_modal：加班申請列表＋置中審核 modal。 */
function lyOvertime(s: S): boolean {
  const { p, r, fs } = s;
  const m = modalRect(s, r.pick([0.4, 0.46]), r.pick([0.6, 0.68]));
  const a = chrome(s, L(s, '加班審核', 'Overtime Approvals'), [L(s, '簽核中心', 'Approvals'), L(s, '加班', 'Overtime')]);
  const y = toolbar(s, a, a.y, [{ t: L(s, '搜尋申請人', 'Search applicant'), k: 'placeholder' }, { t: `${L(s, '月份', 'Month')}：2026/${pad2(s.month)}` }], [{ t: L(s, '批次核准', 'Approve selected') }]);
  type Rec = { no: string; q: Person; date: string; span: string; hrs: string; kind: string; st: string };
  const types = s.lang === 'en' ? ['Weekday', 'Rest day', 'Holiday'] : ['平日加班', '休息日加班', '國定假日'];
  const mk = (): Rec => {
    const h0 = r.int(18, 20);
    const n = r.int(1, 4);
    return { no: ticketNo(s, 'OT'), q: person(s), date: md(s), span: `${h0}:30 – ${h0 + n}:30`, hrs: n.toFixed(1), kind: r.pick(types), st: L(s, r.pick(['待審核', '待審核', '已核准']), r.pick(['Pending', 'Pending', 'Approved'])) };
  };
  recTable(
    s,
    { ...a, y },
    [
      [{ h: H(s, '單號', 'No.') }, (x) => ({ t: x.no, k: 'text' })],
      [{ h: H(s, '申請人', 'Applicant') }, (x) => ({ t: pickName(s, x.q), k: 'pii_value' })],
      [{ h: H(s, '員工編號', 'Emp. ID') }, (x) => ({ t: x.q.id, k: 'account' })],
      [{ h: H(s, '日期', 'Date') }, (x) => ({ t: x.date, k: 'text' })],
      [{ h: H(s, '時段', 'Time') }, (x) => ({ t: x.span, k: 'text' })],
      [{ h: H(s, '時數', 'Hours'), r: true }, (x) => ({ t: x.hrs, k: 'text' })],
      [{ h: H(s, '類型', 'Type') }, (x) => ({ t: x.kind, k: 'text' })],
      [{ h: H(s, '狀態', 'Status') }, (x) => ({ t: x.st, k: 'text' })],
    ] as Def<Rec>[],
    mk,
  );
  p.layer = 1;
  const d = inner(m, Math.round(fs * 1.4));
  const x = mk();
  let dy = d.y;
  p.add(L(s, '加班申請審核', 'Review overtime request'), d.x, dy, fs + 3, 'text', {}, d.w - fs * 2);
  p.add('✕', d.x + d.w - textWidth('✕', fs + 2), dy, fs + 2, 'text');
  dy += lh(fs + 3) + fs;
  dy = kvList(s, { ...d, b: d.b - lh(fs) * 5 }, dy, [
    { l: H(s, '單號', 'No.'), v: x.no, k: 'text' },
    { l: H(s, '申請人', 'Applicant'), v: pickName(s, x.q), k: 'pii_value' },
    { l: H(s, '員工編號', 'Emp. ID'), v: x.q.id, k: 'account' },
    { l: H(s, '日期', 'Date'), v: x.date, k: 'text' },
    { l: H(s, '時段', 'Time'), v: x.span, k: 'text' },
    { l: H(s, '類型', 'Type'), v: x.kind, k: 'text' },
    { l: H(s, '補償方式', 'Compensation'), v: L(s, r.pick(['加班費', '補休']), r.pick(['Overtime pay', 'Comp time'])), k: 'text' },
    { l: H(s, '預估加班費', 'Est. pay'), v: money(s, r.int(300, 4800)), k: 'other_amount' },
    { l: H(s, '本月累計', 'This month'), v: `${r.int(2, 45)}.5 / 46 ${L(s, '小時', 'h')}`, k: 'text' },
    { l: H(s, '事由', 'Reason'), v: L(s, r.pick(['版本上線支援', '月結作業', '客戶專案趕工', '設備故障搶修']), r.pick(['Release support', 'Month-end close', 'Customer deadline'])), k: 'text', wrap: 2 },
  ]);
  p.add(L(s, '⚠ 超過每月 46 小時上限將無法送出', '⚠ Requests over the 46h monthly cap are blocked'), d.x, dy, fs - 2, 'text', {}, d.w);
  dy += lh(fs - 2) + fs * 0.6;
  p.add(L(s, '審核意見（選填）', 'Comment (optional)'), d.x + fs * 0.6, dy, fs, 'placeholder', {}, d.w - fs);
  buttons(s, d, Math.max(dy + lh(fs) + fs, d.b - lh(fs)), [L(s, '駁回', 'Reject'), L(s, '核准', 'Approve')]);
  p.layer = 0;
  return false;
}

/** z4_offboarding_tracker：離職作業（流程步驟、資產歸還、帳號停用、離職後聯絡資訊、結算金額）。 */
function lyOffboard(s: S): boolean {
  const { p, r, fs } = s;
  const q = person(s);
  const a = chrome(s, L(s, '離職作業', 'Offboarding'), [L(s, '人事管理', 'People'), L(s, '離職作業', 'Offboarding')]);
  let y = a.y;
  p.add(pickName(s, q), a.x, y, fs + 5, 'pii_value', {}, a.w * 0.4);
  const st = L(s, '離職處理中', 'In progress');
  p.add(st, a.x + a.w - textWidth(st, fs), y, fs, 'text');
  y += lh(fs + 5) + 3;
  p.add(q.id, a.x, y, fs - 1, 'account');
  p.add(`${q.title} · ${q.dept}`, a.x + textWidth(q.id, fs - 1) + fs, y, fs - 1, 'text', {}, a.w * 0.5);
  y += lh(fs - 1) + fs;
  const thirds = [0, 1, 2].map((i) => ({ x: a.x + (a.w / 3) * i, y, w: a.w / 3 - fs, b: a.b }));
  const ys = [
    kvList(s, at(thirds, 0), y, [{ l: H(s, '最後工作日', 'Last day'), v: rdate(s, 2026, 2027), k: 'text' }], { f: fs - 1 }),
    kvList(s, at(thirds, 1), y, [{ l: H(s, '離職原因', 'Reason'), v: L(s, r.pick(['個人生涯規劃', '家庭因素', '轉換跑道', '退休', '契約期滿']), r.pick(['Career change', 'Family', 'Retirement', 'Contract ended'])), k: 'text' }], { f: fs - 1 }),
    kvList(s, at(thirds, 2), y, [{ l: H(s, '交接人', 'Handover to'), v: anyName(s), k: 'pii_value' }], { f: fs - 1 }),
  ];
  y = Math.max(...ys) + fs * 0.6;
  let sx = a.x;
  const steps = s.lang === 'en' ? ['Request', 'Manager OK', 'Handover', 'Assets', 'Accounts', 'Settlement'] : ['離職申請', '主管核准', '工作交接', '資產歸還', '帳號停用', '薪資結算'];
  const doneN = r.int(1, 5);
  steps.forEach((t, i) => {
    const tt = `${i < doneN ? '✓' : String(i + 1)} ${t}`;
    p.add(tt, sx, y, fs - 1, 'text');
    sx += textWidth(tt, fs - 1) + fs * 2.4;
  });
  y += lh(fs) + fs * 1.2;
  const [la, ra] = splitH({ ...a, y }, 0.56, fs * 2);
  let ly = section(s, la, la.y, L(s, '資產歸還', 'Asset return'));
  const items = s.lang === 'en' ? ['Laptop', 'Monitor', 'Badge', 'Phone', 'Locker key', 'Corporate card'] : ['筆記型電腦', '螢幕', '識別證', '公務手機', '置物櫃鑰匙', '公司卡'];
  const r1 = recTable(
    s,
    { ...la, y: ly, b: la.b - lh(fs) * 7 },
    [
      [{ h: H(s, '資產編號', 'Asset tag') }, () => ({ t: `${r.pick(['NB', 'MON', 'PH', 'KEY'])}-${r.int(2019, 2026)}-${r.digits(4)}`, k: 'text' })],
      [{ h: H(s, '品項', 'Item') }, () => ({ t: r.pick(items), k: 'text' })],
      [{ h: H(s, '狀態', 'Status') }, () => ({ t: L(s, r.pick(['已歸還', '待歸還', '遺失']), r.pick(['Returned', 'Pending', 'Lost'])), k: 'text' })],
      [{ h: H(s, '經手人', 'Handled by') }, () => ({ t: anyName(s), k: 'pii_value' })],
    ] as Def<number>[],
    (i) => i,
    { maxRows: r.int(3, 6), f: fs - 1 },
  );
  ly = section(s, la, r1.y + fs * 0.6, L(s, '系統帳號停用', 'Account deactivation'));
  recTable(
    s,
    { ...la, y: ly },
    [
      [{ h: H(s, '系統', 'System') }, () => ({ t: r.pick(['AD / Email', 'ERP', 'eHR', 'VPN', 'GitLab', 'CRM']), k: 'text' })],
      [{ h: H(s, '帳號', 'Account') }, () => ({ t: q.user, k: 'account' })],
      [{ h: H(s, '停用排程', 'Scheduled') }, () => ({ t: `${md(s)} 18:00`, k: 'text' })],
    ] as Def<number>[],
    (i) => i,
    { maxRows: r.int(3, 5), f: fs - 1 },
  );
  let ry = section(s, ra, ra.y, L(s, '離職後聯絡資訊', 'Post-employment contact'));
  ry = kvList(s, ra, ry, [
    { l: H(s, '私人信箱', 'Personal email'), v: fakeEmail(r), k: 'email' },
    { l: H(s, '手機', 'Mobile'), v: q.mobile, k: 'phone' },
    { l: H(s, '文件寄送地址', 'Mailing address'), v: fakeAddress(r), k: 'pii_value', wrap: 2 },
  ], { f: fs - 1 });
  ry = section(s, ra, ry + fs * 0.6, L(s, '結算', 'Final settlement'));
  kvList(s, ra, ry, [
    { l: H(s, '未休特休折算', 'Unused PTO payout'), v: money(s, r.int(0, 60000)), k: 'other_amount' },
    { l: H(s, '最後一期薪資', 'Final salary'), v: money(s, r.int(10000, 120000)), k: 'other_amount' },
    { l: H(s, '扣回項目', 'Recoveries'), v: money(s, -r.int(0, 9000)), k: 'other_amount' },
    { l: H(s, '離職證明', 'Separation certificate'), v: L(s, r.pick(['已開立', '待開立']), r.pick(['Issued', 'Pending'])), k: 'text' },
  ], { f: fs - 1 });
  return false;
}

/** z4_badge_access_log：門禁刷卡紀錄（卡號＝個人編號）＋異常事件句。 */
function lyBadge(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '門禁紀錄', 'Badge Access Log'), [L(s, '總務', 'Facilities'), L(s, '門禁', 'Access')]);
  const y = toolbar(s, a, a.y, [{ t: `${L(s, '日期', 'Date')}：${dstr(s, 2026, s.month, r.int(1, 28))}` }, { t: `${L(s, '門禁點', 'Door')}：${L(s, '全部', 'All')}` }, { t: L(s, '卡號或姓名', 'Card no. or name'), k: 'placeholder' }], [{ t: L(s, '匯出', 'Export') }]);
  const [ta, pa] = maybeSplit({ ...a, y }, r.chance(0.45), 0.66, fs * 1.5);
  const defs: Def<Person>[] = [
    [{ h: H(s, '時間', 'Time') }, () => ({ t: hms(r), k: 'text' })],
    [{ h: H(s, '門禁點', 'Door') }, () => ({ t: r.pick(DOORS), k: 'text' })],
    [{ h: H(s, '卡號', 'Card no.') }, () => ({ t: badgeNo(r), k: 'account' })],
    [{ h: H(s, '姓名', 'Name') }, (q) => ({ t: pickName(s, q), k: 'pii_value' })],
  ];
  opt(r, defs, 0.5, [{ h: H(s, '部門', 'Dept') }, (q) => ({ t: q.dept, k: 'text' })]);
  defs.push([{ h: H(s, '方向', 'Dir.') }, () => ({ t: L(s, r.pick(['進', '出']), r.pick(['In', 'Out'])), k: 'text' })]);
  defs.push([{ h: H(s, '結果', 'Result') }, () => ({ t: r.chance(0.88) ? L(s, '允許', 'Granted') : L(s, r.pick(['拒絕：卡片已停用', '拒絕：非授權時段']), r.pick(['Denied: card disabled', 'Denied: outside hours'])), k: 'text' })]);
  recTable(s, ta, defs, () => person(s), { overflow: !pa });
  if (pa) {
    let py = section(s, pa, pa.y, L(s, '異常事件', 'Alerts'));
    while (py + lh(fs) * 3 < pa.b && p.count < p.cap - 5) {
      p.add(`${md(s)} ${hm(r)} · ${r.pick(DOORS)}`, pa.x, py, fs - 2, 'text', {}, pa.w);
      py += lh(fs - 2) + 2;
      const v = r.int(0, 2);
      const parts: Part[] =
        v === 0
          ? [L(s, '卡號 ', 'Card '), { v: badgeNo(r), k: 'account' }, L(s, ' 連續 3 次被拒', ' denied 3 times')]
          : v === 1
            ? [{ v: anyName(s), k: 'pii_value' }, L(s, ' 疑似尾隨進入（已存影像）', ' suspected tailgating (video saved)')]
            : [L(s, '門未關妥超過 60 秒', 'Door held open > 60 s')];
      py += putWrap(s, parts, pa.x, py, fs - 1, pa.w, 2, 'text') + fs * 0.8;
    }
  }
  return false;
}

/** z4_parking_permits：員工停車證（車牌屬個資；停車證號視為個人編號）＋候補名單。 */
function lyParking(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '停車證管理', 'Parking Permits'), [L(s, '總務', 'Facilities'), L(s, '停車', 'Parking')]);
  let y = tabs(s, a, a.y, [`${L(s, '有效', 'Active')} (${r.int(20, 400)})`, `${L(s, '候補', 'Waitlist')} (${r.int(0, 80)})`, L(s, '已過期', 'Expired')]);
  y = toolbar(s, a, y, [{ t: L(s, '搜尋車牌、姓名', 'Search plate or name'), k: 'placeholder' }, { t: `${L(s, '車種', 'Type')}：${L(s, '全部', 'All')}` }], [{ t: L(s, '+ 核發', '+ Issue') }]);
  const [ta, pa] = maybeSplit({ ...a, y }, r.chance(0.4), 0.68, fs * 1.5);
  const defs: Def<Person>[] = [
    [{ h: H(s, '停車證號', 'Permit no.') }, () => ({ t: `P${r.int(2024, 2026)}-${r.digits(4)}`, k: 'account' })],
    [{ h: H(s, '姓名', 'Name') }, (q) => ({ t: pickName(s, q), k: 'pii_value' })],
  ];
  opt(r, defs, 0.6, [{ h: H(s, '員工編號', 'Emp. ID') }, (q) => ({ t: q.id, k: 'account' })]);
  defs.push([{ h: H(s, '車牌', 'Plate') }, () => ({ t: plate(r), k: 'pii_value' })]);
  defs.push([{ h: H(s, '車種', 'Type') }, () => ({ t: L(s, r.pick(['汽車', '汽車', '機車', '電動車']), r.pick(['Car', 'Car', 'Scooter', 'EV'])), k: 'text' })]);
  defs.push([{ h: H(s, '車位', 'Space') }, () => ({ t: `${r.pick(['B1', 'B2', 'B3'])}-${r.int(1, 260)}`, k: 'text' })]);
  opt(r, defs, 0.6, [{ h: H(s, '有效期限', 'Valid until') }, () => ({ t: rdate(s, 2026, 2027), k: 'text' })]);
  opt(r, defs, 0.6, [{ h: H(s, '月租', 'Monthly fee'), r: true }, () => ({ t: money(s, r.pick([0, 500, 800, 1200, 1500])), k: 'other_amount' })]);
  recTable(s, { ...ta, b: ta.b - lh(fs) * 2 }, defs, () => person(s), { overflow: !pa });
  if (pa) {
    let py = section(s, pa, pa.y, L(s, '候補名單', 'Waitlist'));
    let n = 1;
    while (py + lh(fs) * 3 < pa.b && p.count < p.cap - 5) {
      p.put([`${n}. `, { v: anyName(s), k: 'pii_value' }], pa.x, py, fs, pa.w * 0.6);
      const dt = md(s);
      p.add(dt, pa.x + pa.w - textWidth(dt, fs - 2), py, fs - 2, 'text');
      py += lh(fs) + 2;
      p.add(plate(r), pa.x + fs * 1.2, py, fs - 1, 'pii_value', {}, pa.w);
      py += lh(fs - 1) + fs * 0.8;
      n++;
    }
  }
  return false;
}

/** z4_health_check_admin：年度健檢管理（異常項目＝健康資料；院所名稱／地址為一般文字）。 */
function lyHealth(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '健康檢查管理', 'Health Check Admin'), [L(s, '職安衛', 'OSH'), L(s, '健康檢查', 'Health checks')]);
  let y = kpis(s, a, a.y, [
    { l: H(s, '應受檢', 'Required'), v: String(r.int(50, 900)) },
    { l: H(s, '已完成', 'Done'), v: String(r.int(20, 800)) },
    { l: H(s, '需複檢', 'Follow-up'), v: String(r.int(0, 90)) },
  ]);
  y = toolbar(s, a, y, [{ t: L(s, '搜尋員工', 'Search employee'), k: 'placeholder' }, { t: `${L(s, '年度', 'Year')}：2026` }, { t: `${L(s, '結果', 'Result')}：${L(s, '全部', 'All')}` }], [{ t: L(s, '匯出', 'Export') }]);
  type Rec = { q: Person; ab: boolean };
  const defs: Def<Rec>[] = [
    [{ h: H(s, '員工編號', 'Emp. ID') }, (x) => ({ t: x.q.id, k: 'account' })],
    [{ h: H(s, '姓名', 'Name') }, (x) => ({ t: pickName(s, x.q), k: 'pii_value' })],
  ];
  opt(r, defs, 0.4, [{ h: H(s, '生日', 'Birthday') }, () => ({ t: fakeBirthday(r), k: 'pii_value' })]);
  defs.push([{ h: H(s, '檢查日期', 'Exam date') }, () => ({ t: rdate(s), k: 'text' })]);
  defs.push([{ h: H(s, '院所', 'Clinic') }, () => ({ t: r.pick(CLINICS), k: 'text' })]);
  defs.push([{ h: H(s, '結果', 'Result') }, (x) => ({ t: x.ab ? L(s, '異常', 'Abnormal') : L(s, '正常', 'Normal'), k: 'text' })]);
  defs.push([{ h: H(s, '異常項目', 'Findings') }, (x) => (x.ab ? { t: sampleOrdered(r, ABNORMAL, r.int(1, 2)).join('、'), k: 'pii_value' } : { t: '—', k: 'text' })]);
  defs.push([{ h: H(s, '追蹤', 'Follow-up') }, (x) => ({ t: x.ab ? L(s, r.pick(['需複檢', '已複檢', '衛教完成']), r.pick(['Recheck', 'Rechecked', 'Counselled'])) : '—', k: 'text' })]);
  opt(r, defs, 0.4, [{ h: H(s, '健康管理師', 'Nurse') }, () => ({ t: anyName(s), k: 'pii_value' })]);
  const res = recTable(s, { ...a, y, b: a.b - lh(fs) * 3 }, defs, () => ({ q: person(s), ab: r.chance(0.35) }), { overflow: true });
  const cl = r.pick(CLINICS);
  p.add(`${L(s, '特約院所', 'Partner clinic')}：${cl} · ${bizAddr(r)}`, a.x, res.y + fs * 0.4, fs - 2, 'text', {}, a.w);
  p.add(L(s, '依職業安全衛生法第 20 條辦理，個別結果僅限職護與本人查閱。', 'Results are visible only to OSH nurses and the employee.'), a.x, res.y + fs * 0.4 + lh(fs - 2) + 4, fs - 2, 'text', {}, a.w);
  return false;
}

/** z4_injury_case_detail：職災案件詳情（傷病經過長段落逐行為片段、診斷、就醫院所）。 */
function lyInjury(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '職災案件', 'Workplace Injury Case'), [L(s, '職安衛', 'OSH'), L(s, '職災通報', 'Incidents')]);
  const no = `OSH-2026-${r.digits(4)}`;
  let y = a.y;
  p.add(no, a.x, y, fs + 3, 'text');
  p.add(L(s, r.pick(['處理中', '已通報勞檢', '結案']), r.pick(['Open', 'Reported', 'Closed'])), a.x + textWidth(no, fs + 3) + fs * 1.5, y + 2, fs - 1, 'text');
  y += lh(fs + 3) + fs;
  const [la, ra] = splitH({ ...a, y }, r.pick([0.42, 0.46]), fs * 2);
  const q = person(s);
  const id = fakeTwId(r);
  let ly = section(s, la, la.y, L(s, '當事人', 'Injured employee'));
  ly = kvList(s, la, ly, [
    { l: H(s, '姓名', 'Name'), v: pickName(s, q), k: 'pii_value' },
    { l: H(s, '員工編號', 'Emp. ID'), v: q.id, k: 'account' },
    { l: H(s, '身分證字號', 'National ID'), v: r.chance(0.3) ? maskedId(r, id) : id, k: 'id_number' },
    { l: H(s, '出生日期', 'Date of birth'), v: fakeBirthday(r), k: 'pii_value' },
    { l: H(s, '聯絡電話', 'Phone'), v: q.mobile, k: 'phone' },
    { l: H(s, '部門', 'Dept'), v: q.dept, k: 'text' },
    { l: H(s, '職稱', 'Title'), v: q.title, k: 'text' },
  ]);
  ly = section(s, la, ly + fs * 0.6, L(s, '通報資訊', 'Reporting'));
  kvList(s, la, ly, [
    { l: H(s, '通報人', 'Reported by'), v: anyName(s), k: 'pii_value' },
    { l: H(s, '通報時間', 'Reported at'), v: `${rdate(s)} ${hm(r)}`, k: 'text' },
    { l: H(s, '勞檢通報', 'Labor inspection'), v: L(s, '已於 8 小時內通報', 'Filed within 8 hours'), k: 'text' },
  ]);
  let ry = section(s, ra, ra.y, L(s, '事故資訊', 'Incident'));
  const place = r.pick(['桃園廠 B 棟 2F 包裝線', '新竹廠 無塵室 3 區', '高雄物流中心 倉儲區', '台北總部 茶水間', '送貨途中（中山路口）']);
  ry = kvList(s, ra, ry, [
    { l: H(s, '發生時間', 'Occurred at'), v: `${rdate(s)} ${hm(r)}`, k: 'text' },
    { l: H(s, '發生地點', 'Location'), v: place, k: 'text' },
  ]);
  p.add(H(s, '傷病經過', 'What happened'), ra.x, ry, fs - 1, 'label');
  ry += lh(fs - 1) + 4;
  const diag = r.pick(DIAG);
  const narrative = s.lang === 'en'
    ? `While ${r.pick(['operating a forklift', 'moving cartons', 'changing a cutting blade', 'walking down the stairs'])} at ${place}, the employee ${r.pick(['caught the right index finger in the machine', 'twisted the left ankle', 'fell and hit the right wrist on the floor', 'strained the lower back'])}. A colleague took the employee to the ER, where the diagnosis was ${diag}.`
    : `當事人於${place}${r.pick(['操作堆高機', '搬運紙箱', '更換刀具', '上下樓梯', '騎乘機車送件'])}時，${r.pick(['右手食指遭機台夾傷', '不慎扭傷左腳踝', '跌倒致右手腕撞擊地面', '腰背部拉傷', '頭部撞擊貨架'])}，經同事送往${r.pick(CLINICS)}急診，診斷為${diag}，醫囑休養 ${r.int(3, 30)} 天。`;
  ry += putWrap(s, [{ v: narrative, k: 'pii_value' }], ra.x, ry, fs, ra.w, 6, 'text') + fs;
  ry = kvList(s, ra, ry, [
    { l: H(s, '診斷', 'Diagnosis'), v: diag, k: 'pii_value' },
    { l: H(s, '就醫院所', 'Hospital'), v: r.pick(CLINICS), k: 'text' },
    { l: H(s, '科別', 'Department'), v: r.pick(['骨科', '急診醫學科', '復健科', '外科', '神經內科']), k: 'text' },
    { l: H(s, '職災補償', 'Compensation'), v: money(s, r.int(5000, 90000)), k: 'other_amount' },
    { l: H(s, '附件', 'Files'), v: r.pick(['診斷證明書.pdf', '現場照片 (3)', '目擊者說明.docx']), k: 'text' },
  ]);
  return false;
}

/** z4_bulk_import_preview：批次匯入新進人員預覽（驗證錯誤訊息內含原始值）。 */
function lyImport(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '批次匯入員工', 'Bulk Import Employees'), [L(s, '人事管理', 'People'), L(s, '批次匯入', 'Import')]);
  let sx = a.x;
  const steps = s.lang === 'en' ? ['① Upload', '② Map fields', '③ Preview & validate', '④ Import'] : ['① 上傳檔案', '② 欄位對應', '③ 預覽與驗證', '④ 匯入'];
  for (const st of steps) {
    p.add(st, sx, a.y, fs, 'text');
    sx += textWidth(st, fs) + fs * 2.5;
  }
  let y = a.y + lh(fs) + fs;
  const total = r.int(20, 400);
  const bad = r.int(1, Math.min(30, total));
  y = toolbar(s, a, y, [{ t: `new_hires_2026${pad2(s.month)}.csv` }, { t: L(s, `共 ${total} 列，成功 ${total - bad}，錯誤 ${bad}`, `${total} rows · ${total - bad} OK · ${bad} errors`) }, { t: L(s, '☐ 僅顯示錯誤', '☐ Errors only') }], [{ t: L(s, '略過錯誤並匯入', 'Skip errors & import') }, { t: L(s, '重新上傳', 'Re-upload') }]);
  type Rec = { n: number; q: Person; id: string; bday: string; err: Cell };
  const mk = (i: number): Rec => {
    const q = person(s);
    const id = fakeTwId(r);
    const v = r.next();
    let err: Cell = { t: '✓', k: 'text' };
    if (v < 0.08) err = pc([L(s, '身分證字號重複：', 'Duplicate national ID: '), { v: fakeTwId(r), k: 'id_number' }]);
    else if (v < 0.14) err = pc([L(s, '手機號碼位數不足：', 'Mobile too short: '), { v: `09${r.digits(2)}-${r.digits(3)}-${r.digits(2)}`, k: 'phone' }]);
    else if (v < 0.2) err = { t: L(s, 'Email 格式錯誤', 'Invalid email'), k: 'text' };
    else if (v < 0.25) err = pc([L(s, '員工編號已存在：', 'Employee ID exists: '), { v: empId(s), k: 'account' }]);
    return { n: i + 2, q, id, bday: fakeBirthday(r), err };
  };
  const defs: Def<Rec>[] = [
    [{ h: H(s, '列', 'Row'), r: true }, (x) => ({ t: String(x.n), k: 'text' })],
    [{ h: H(s, '員工編號', 'Emp. ID') }, (x) => ({ t: x.q.id, k: 'account' })],
    [{ h: H(s, '姓名', 'Name') }, (x) => ({ t: x.q.cn, k: 'pii_value' })],
    [{ h: H(s, '身分證字號', 'National ID') }, (x) => ({ t: x.id, k: 'id_number' })],
  ];
  opt(r, defs, 0.6, [{ h: H(s, '生日', 'Birthday') }, (x) => ({ t: x.bday, k: 'pii_value' })]);
  defs.push([{ h: 'Email' }, (x) => ({ t: x.q.email, k: 'email' })]);
  opt(r, defs, 0.6, [{ h: H(s, '手機', 'Mobile') }, (x) => ({ t: x.q.mobile, k: 'phone' })]);
  opt(r, defs, 0.5, [{ h: H(s, '到職日', 'Start date') }, () => ({ t: rdate(s, 2026, 2027), k: 'text' })]);
  defs.push([{ h: H(s, '驗證結果', 'Validation') }, (x) => x.err]);
  recTable(s, { ...a, y }, defs, mk, { overflow: true });
  return false;
}

/** z4_mfa_security：使用者安全性設定（兩步驟驗證備用碼＝密碼類、簡訊手機遮蔽殘留、登入紀錄）。 */
function lyMfa(s: S): boolean {
  const { p, r, fs } = s;
  const q = person(s);
  const nm = pickName(s, q);
  const a = chrome(s, L(s, '帳號安全性', 'Account Security'), [L(s, '使用者管理', 'Users'), { v: q.user, k: 'account' }, L(s, '安全性', 'Security')]);
  let y = a.y;
  p.add(nm, a.x, y, fs + 4, 'pii_value', {}, a.w * 0.5);
  y += lh(fs + 4) + 3;
  p.add(q.user, a.x, y, fs - 1, 'account');
  p.add(q.email, a.x + textWidth(q.user, fs - 1) + fs * 1.5, y, fs - 1, 'email', {}, a.w * 0.5);
  y += lh(fs - 1) + fs;
  const [la, ra] = splitH({ ...a, y }, 0.48, fs * 2);
  let ly = section(s, la, la.y, L(s, '兩步驟驗證', 'Two-step verification'));
  const mob = q.mobile.replace(/\D/g, '');
  ly = kvList(s, la, ly, [
    { l: H(s, '狀態', 'Status'), v: L(s, '已啟用', 'On'), k: 'text' },
    { l: H(s, '驗證 App', 'Authenticator'), v: r.pick(['iPhone 15', 'Pixel 8', 'Galaxy S24']), k: 'text' },
    { l: H(s, '簡訊備援', 'SMS backup'), v: r.pick([`09**-***-${mob.slice(-3)}`, `•••• ${mob.slice(-4)}`, maskMiddle(mob, 4, 3)]), k: 'phone' },
    { l: H(s, '復原信箱', 'Recovery email'), v: fakeEmail(r), k: 'email' },
  ]);
  ly = section(s, la, ly + fs * 0.5, L(s, '備用碼（每組限用一次）', 'Backup codes (single use)'));
  const cf = fs + 1;
  const n = r.pick([8, 10]);
  for (let i = 0; i < n; i += 2) {
    if (ly + lh(cf) > la.b) break;
    p.add(backupCode(r), la.x, ly, cf, 'password');
    p.add(backupCode(r), la.x + la.w * 0.5, ly, cf, 'password');
    ly += lh(cf) + Math.round(fs * 0.5);
  }
  ly += fs * 0.5;
  if (ly + lh(fs) < la.b) p.add(L(s, '重新產生備用碼', 'Regenerate codes'), la.x, ly, fs, 'text');
  const ry = section(s, ra, ra.y, L(s, '登入紀錄', 'Sign-in history'));
  recTable(
    s,
    { ...ra, y: ry },
    [
      [{ h: H(s, '時間', 'Time') }, () => ({ t: `${md(s)} ${hm(r)}`, k: 'text' })],
      [{ h: 'IP' }, () => ({ t: `${r.int(1, 223)}.${r.int(0, 255)}.${r.int(0, 255)}.${r.int(1, 254)}`, k: 'account' })], // ANNOTATION-GUIDE v3.2 第 4 條：IP → account
      [{ h: H(s, '地點', 'Location') }, () => ({ t: r.pick(['Taipei, TW', 'Hsinchu, TW', 'Taichung, TW', 'Tokyo, JP', 'Unknown']), k: 'text' })],
      [{ h: H(s, '裝置', 'Device') }, () => ({ t: r.pick(['Chrome / Windows', 'Safari / iOS', 'Edge / Windows', 'Firefox / macOS']), k: 'text' })],
      [{ h: H(s, '結果', 'Result') }, () => ({ t: L(s, r.pick(['成功', '成功', '成功', '密碼錯誤', 'MFA 失敗']), r.pick(['OK', 'OK', 'Bad password', 'MFA failed'])), k: 'text' })],
    ] as Def<number>[],
    (i) => i,
    { f: fs - 1 },
  );
  return false;
}

/** z4_foreign_staff_docs：外籍員工證件追蹤（護照、居留證、美籍員工 SSN/ITIN 遮蔽殘留）。 */
function lyForeign(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '外籍員工證件管理', 'Foreign Staff Documents'), [L(s, '人事管理', 'People'), L(s, '外籍員工', 'Foreign staff')]);
  let y = a.y;
  p.add(L(s, `⚠ ${r.int(1, 9)} 位員工的居留證將於 30 天內到期，請提醒辦理展延`, `⚠ ${r.int(1, 9)} residence permits expire within 30 days`), a.x, y, fs - 1, 'text', {}, a.w);
  y += lh(fs) + fs * 0.6;
  y = toolbar(s, a, y, [{ t: L(s, '搜尋姓名或證號', 'Search name or doc no.'), k: 'placeholder' }, { t: `${L(s, '國籍', 'Nationality')}：${L(s, '全部', 'All')}` }], [{ t: L(s, '匯出', 'Export') }]);
  const us = r.chance(0.5);
  const nats = s.lang === 'en' ? ['Vietnam', 'Indonesia', 'Philippines', 'Thailand', 'Japan', 'USA'] : ['越南', '印尼', '菲律賓', '泰國', '日本', '美國'];
  const defs: Def<number>[] = [
    [{ h: H(s, '姓名', 'Name') }, () => ({ t: foreignName(r), k: 'pii_value' })],
    [{ h: H(s, '國籍', 'Nationality') }, () => ({ t: r.pick(nats), k: 'text' })],
    [{ h: H(s, '員工編號', 'Emp. ID') }, () => ({ t: empId(s), k: 'account' })],
    [{ h: H(s, '護照號碼', 'Passport no.') }, () => ({ t: r.chance(0.2) ? maskMiddle(passportNo(r), 2, 3) : passportNo(r), k: 'id_number' })],
    [{ h: H(s, '居留證號', 'ARC no.') }, () => ({ t: arcNo(r), k: 'id_number' })],
    [{ h: H(s, '居留期限', 'ARC expiry') }, () => ({ t: rdate(s, 2026, 2028), k: 'text' })],
  ];
  opt(r, defs, 0.5, [{ h: H(s, '工作許可', 'Work permit') }, () => ({ t: `勞動發事字第 ${r.digits(10)} 號`, k: 'account' })]); // ANNOTATION-GUIDE v3.2 第 3 條：工作許可函號 → account（同 z6_intl_student）
  opt(r, defs, 0.4, [{ h: H(s, '仲介', 'Agency') }, () => ({ t: r.pick(AGENCIES), k: 'text' })]);
  const res = recTable(s, { ...a, y, b: us ? a.b - lh(fs) * 8 : a.b }, defs, (i) => i, { overflow: true });
  if (us) {
    let uy = section(s, a, res.y + fs * 0.6, L(s, '美國籍員工（W-4 扣繳資料）', 'US employees (W-4)'));
    while (uy + lh(fs) < a.b && p.count < p.cap - 3) {
      const nm = `${r.pick(['SMITH', 'MILLER', 'DAVIS', 'BROWN', 'WILSON'])}, ${r.pick(['JOHN', 'EMILY', 'DANIEL', 'SARAH', 'MICHAEL'])}`;
      p.add(nm, a.x, uy, fs, 'pii_value', {}, a.w * 0.3);
      kv(s, a.x + a.w * 0.35, uy, 'SSN / ITIN', itin(r), 'id_number', { maxW: a.w * 0.35, mode: r.pick<Mode>(['right', 'inline']) });
      p.add(r.pick(['Single', 'Married filing jointly', 'Head of household']), a.x + a.w * 0.75, uy, fs - 1, 'text', {}, a.w * 0.25);
      uy += lh(fs) + Math.round(fs * 0.6);
    }
  }
  return false;
}

/** z4_hr_dashboard：HR 總覽（KPI、本月壽星、新進同仁、待辦句子、公告）。 */
function lyDashboard(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, 'HR 總覽', 'HR Overview'), [L(s, '首頁', 'Home')], { sub: L(s, `早安，今天有 ${r.int(1, 30)} 件待辦`, `Good morning — ${r.int(1, 30)} items need attention`) });
  let y = kpis(s, a, a.y, [
    { l: H(s, '在職人數', 'Headcount'), v: withCommas(r.int(80, 4000)) },
    { l: H(s, '本月到職', 'Joiners'), v: String(r.int(0, 40)) },
    { l: H(s, '本月離職', 'Leavers'), v: String(r.int(0, 20)) },
    { l: H(s, '流動率', 'Turnover'), v: `${(r.int(2, 40) / 10).toFixed(1)}%` },
    { l: H(s, '待審單據', 'Pending'), v: String(r.int(0, 90)) },
  ].slice(0, r.int(3, 5)));
  const half = (a.w - fs * 2) / 2;
  const top: Area = { x: a.x, y, w: half, b: y + (a.b - y) * 0.5 - fs };
  const top2: Area = { x: a.x + half + fs * 2, y, w: half, b: top.b };
  const bot: Area = { x: a.x, y: top.b + fs * 1.5, w: half, b: a.b };
  const bot2: Area = { x: a.x + half + fs * 2, y: bot.y, w: half, b: a.b };
  let ty = section(s, top, top.y, L(s, '本月壽星', 'Birthdays this month'));
  while (ty + lh(fs) < top.b && p.count < p.cap - 40) {
    p.add(anyName(s), top.x, ty, fs, 'pii_value', {}, top.w * 0.4);
    p.add(`${pad2(s.month)}/${pad2(r.int(1, 28))}`, top.x + top.w * 0.42, ty, fs, 'pii_value');
    p.add(dept(s), top.x + top.w * 0.62, ty, fs - 1, 'text', {}, top.w * 0.38);
    ty += lh(fs) + Math.round(fs * 0.5);
  }
  let t2 = section(s, top2, top2.y, L(s, '新進同仁', 'New joiners'));
  while (t2 + lh(fs) * 2 < top2.b && p.count < p.cap - 30) {
    const q = person(s);
    p.add(pickName(s, q), top2.x, t2, fs, 'pii_value', {}, top2.w * 0.5);
    p.add(rdate(s), top2.x + top2.w * 0.6, t2, fs - 1, 'text', {}, top2.w * 0.4);
    t2 += lh(fs) + 2;
    p.add(q.id, top2.x, t2, fs - 2, 'account');
    p.add(q.dept, top2.x + textWidth(q.id, fs - 2) + fs, t2, fs - 2, 'text', {}, top2.w * 0.5);
    t2 += lh(fs - 2) + Math.round(fs * 0.6);
  }
  let by = section(s, bot, bot.y, L(s, '待辦事項', 'To do'));
  const todo = (): Part[] =>
    r.pick<() => Part[]>([
      () => [L(s, '審核 ', 'Review '), { v: anyName(s), k: 'pii_value' }, L(s, ' 的請假申請', "'s leave request")],
      () => [L(s, '確認 ', 'Confirm '), { v: anyName(s), k: 'pii_value' }, L(s, ' 試用期考核', ' probation review')],
      () => [L(s, `${r.int(2, 30)} 筆加班單待核准`, `${r.int(2, 30)} overtime requests pending`)],
      () => [L(s, '薪資批次 ', 'Payroll batch '), `PAY-2026${pad2(s.month)}-01`, L(s, ' 待送出', ' ready to submit')],
      () => [L(s, '更新員工 ', 'Update employee '), { v: empId(s), k: 'account' }, L(s, ' 的眷屬資料', ' dependents')],
    ])();
  while (by + lh(fs) < bot.b && p.count < p.cap - 15) {
    p.put(['☐ ', ...todo()], bot.x, by, fs, bot.w);
    by += lh(fs) + Math.round(fs * 0.55);
  }
  let b2 = section(s, bot2, bot2.y, L(s, '公告', 'Announcements'));
  const ann: Part[][] = [
    [L(s, '2027 年度健康檢查開放預約，請於 1/15 前完成登記。', '2027 health checks are open for booking until Jan 15.')],
    [L(s, '新版請假辦法（HR-POL-012）自 1/1 起生效。', 'Revised leave policy HR-POL-012 effective Jan 1.')],
    [L(s, '年終獎金預計於 1/24 發放。', 'Year-end bonus will be paid on Jan 24.')],
    [L(s, '員工服務專線 0800-000-123，或來信 ', 'HR hotline 0800-000-123, or email '), { v: roleEmail(s), k: 'email', e: { optional: true } }],
    [L(s, '人資窗口：', 'HR contact: '), { v: anyName(s), k: 'pii_value' }, L(s, '（分機 ', ' (ext. '), { v: r.digits(4), k: 'phone' }, L(s, '）', ')')],
  ];
  for (const ln of sampleOrdered(r, ann, r.int(3, 5))) {
    if (b2 + lh(fs) > bot2.b) break;
    b2 += putWrap(s, ln, bot2.x, b2, fs - 1, bot2.w, 2, 'text') + Math.round(fs * 0.6);
  }
  return false;
}

/** z4_meal_card_admin：員工餐卡儲值（餘額欄＝有標籤餘額；卡片大字＝無標籤餘額）。 */
function lyMealCard(s: S): boolean {
  const { p, r, fs } = s;
  const a = chrome(s, L(s, '員工餐卡管理', 'Meal Card Admin'), [L(s, '福利管理', 'Benefits'), L(s, '餐卡', 'Meal cards')]);
  const y = toolbar(s, a, a.y, [{ t: L(s, '搜尋卡號、姓名', 'Search card or name'), k: 'placeholder' }, { t: `${L(s, '狀態', 'Status')}：${L(s, '使用中', 'Active')}` }], [{ t: L(s, '批次儲值', 'Bulk top-up') }, { t: L(s, '匯出', 'Export') }]);
  const [ta, pa] = maybeSplit({ ...a, y }, r.chance(0.8), 0.64, fs * 1.5);
  const defs: Def<Person>[] = [
    [{ h: H(s, '卡號', 'Card no.') }, () => ({ t: badgeNo(r), k: 'account' })],
    [{ h: H(s, '姓名', 'Name') }, (q) => ({ t: pickName(s, q), k: 'pii_value' })],
  ];
  opt(r, defs, 0.5, [{ h: H(s, '員工編號', 'Emp. ID') }, (q) => ({ t: q.id, k: 'account' })]);
  opt(r, defs, 0.5, [{ h: H(s, '部門', 'Dept') }, (q) => ({ t: q.dept, k: 'text' })]);
  defs.push([{ h: H(s, '餘額', 'Balance'), r: true }, () => ({ t: money(s, r.int(0, 6000)), k: 'balance_labeled' })]);
  defs.push([{ h: H(s, '本月儲值', 'Top-ups'), r: true }, () => ({ t: money(s, r.pick([0, 500, 1000, 2000])), k: 'other_amount' })]);
  opt(r, defs, 0.7, [{ h: H(s, '本月消費', 'Spent'), r: true }, () => ({ t: money(s, r.int(0, 4000)), k: 'other_amount' })]);
  opt(r, defs, 0.5, [{ h: H(s, '最後交易', 'Last used') }, () => ({ t: `${md(s)} ${hm(r)}`, k: 'text' })]);
  defs.push([{ h: H(s, '狀態', 'Status') }, () => ({ t: L(s, r.pick(['使用中', '使用中', '掛失', '停用']), r.pick(['Active', 'Active', 'Lost', 'Disabled'])), k: 'text' })]);
  const res = recTable(s, { ...ta, b: ta.b - lh(fs) * 2 }, defs, () => person(s), { overflow: !pa });
  pagination(s, ta, res.y + fs * 0.5);
  if (pa) {
    const q = person(s);
    let py = section(s, pa, pa.y, L(s, '餐卡明細', 'Card details'));
    p.add(badgeNo(r), pa.x, py, fs - 1, 'account', {}, pa.w);
    py += lh(fs - 1) + 3;
    p.add(pickName(s, q), pa.x, py, fs, 'pii_value', {}, pa.w);
    py += lh(fs) + fs;
    const bf = fs + r.int(8, 14);
    if (r.chance(0.5)) {
      p.add(H(s, '可用餘額', 'Available balance'), pa.x, py, fs - 1, 'label');
      py += lh(fs - 1) + 4;
      p.add(money(s, r.int(0, 6000)), pa.x, py, bf, 'balance_labeled', {}, pa.w);
    } else p.add(money(s, r.int(0, 6000)), pa.x, py, bf, 'balance_unlabeled', {}, pa.w);
    py += lh(bf) + fs;
    py = section(s, pa, py, L(s, '近期交易', 'Recent transactions'));
    recTable(
      s,
      { ...pa, y: py },
      [
        [{ h: H(s, '時間', 'Time') }, () => ({ t: `${md(s)} ${hm(r)}`, k: 'text' })],
        [{ h: H(s, '地點', 'Where') }, () => ({ t: L(s, r.pick(['B1 員工餐廳', '3F 咖啡吧', '廠區福利社', '儲值機']), r.pick(['B1 canteen', '3F coffee bar', 'Kiosk'])), k: 'text' })],
        [{ h: H(s, '金額', 'Amount'), r: true }, () => ({ t: money(s, -r.int(30, 220)), k: 'other_amount' })],
      ] as Def<number>[],
      (i) => i,
      { maxRows: r.int(4, 10), f: fs - 1 },
    );
  }
  return false;
}

// =====================================================================
// 產生器
// =====================================================================

const LAYOUTS: readonly [string, (s: S) => boolean][] = [
  ['z4_employee_roster', lyRoster],
  ['z4_shift_schedule', lyShift],
  ['z4_leave_queue', lyLeave],
  ['z4_payroll_batch', lyPayroll],
  ['z4_access_audit_log', lyAudit],
  ['z4_onboarding_checklist', lyOnboard],
  ['z4_org_chart', lyOrg],
  ['z4_hr_ticket_inbox', lyInbox],
  ['z4_expense_review', lyExpense],
  ['z4_user_console', lyUsers],
  ['z4_benefits_enrolment', lyBenefits],
  ['z4_attendance_report', lyAttendance],
  ['z4_employee_profile_drawer', lyProfileDrawer],
  ['z4_role_permission_matrix', lyPerms],
  ['z4_new_hire_form', lyNewHireForm],
  ['z4_profile_edit_form', lyProfileEditForm],
  ['z4_payslip_view', lyPayslip],
  ['z4_overtime_review_modal', lyOvertime],
  ['z4_offboarding_tracker', lyOffboard],
  ['z4_badge_access_log', lyBadge],
  ['z4_parking_permits', lyParking],
  ['z4_health_check_admin', lyHealth],
  ['z4_injury_case_detail', lyInjury],
  ['z4_bulk_import_preview', lyImport],
  ['z4_mfa_security', lyMfa],
  ['z4_foreign_staff_docs', lyForeign],
  ['z4_hr_dashboard', lyDashboard],
  ['z4_meal_card_admin', lyMealCard],
];

const FRAMES: readonly [number, number][] = [
  [1280, 720],
  [1280, 800],
  [1366, 768],
  [1440, 900],
  [1536, 864],
  [1600, 900],
  [1680, 1050],
  [1920, 1080],
  [1920, 1200],
  [2048, 1280],
  [2560, 1440],
  [2560, 1600],
];

const CONFUSE: Record<string, readonly string[]> = { '0': ['O', 'o'], O: ['0'], '1': ['l', 'I'], l: ['1', 'I'], I: ['1', 'l'], '5': ['S'], S: ['5'], '8': ['B'], B: ['8'], '2': ['Z'] };
/** OCR 字形混淆：I/l/1、O/0、S/5、B/8（只換一個字元）。 */
function confuse(r: Rng, t: string): string {
  const chars = [...t];
  const idx: number[] = [];
  chars.forEach((c, i) => {
    if (CONFUSE[c]) idx.push(i);
  });
  if (idx.length === 0) return t;
  const i = r.pick(idx);
  chars[i] = r.pick(CONFUSE[at(chars, i)] ?? [at(chars, i)]);
  return chars.join('');
}

export function generateTrainZ4(seed: number, count: number): Scene[] {
  const master = new Rng((seed ^ 0x5a4e3d21) >>> 0);
  const scenes: Scene[] = [];
  let order: number[] = [];
  for (let i = 0; i < count; i++) {
    if (order.length === 0) order = shuffle(master, LAYOUTS.map((_, j) => j));
    const li = order.shift() as number;
    const [name, fn] = at(LAYOUTS, li);
    const r = new Rng((Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(i + 1, 0x85ebca6b) ^ li) >>> 0);
    const [W, H0] = r.pick(FRAMES);
    const hidpi = W >= 2048 && r.chance(0.55);
    const fs = hidpi ? r.int(20, 26) : W <= 1440 ? r.int(11, 14) : r.int(12, 16);
    const cl = r.chance(0.12) ? r.int(fs * 2, fs * 12) : 0;
    const ct = r.chance(0.08) ? r.int(fs, fs * 5) : 0;
    const cr = r.chance(0.1) ? r.int(fs * 4, fs * 20) : 0;
    const p = new Page(r, `z4-${seed}-${i}`, W, H0, cl, ct, cr, name);
    const s: S = {
      r,
      p,
      fs,
      pad: fs * r.pick([0.3, 0.5, 0.7, 1.0]),
      lang: r.pick<Lang>(['zh', 'zh', 'zh', 'en', 'bi']),
      idFmt: r.int(0, 7),
      userFmt: r.int(0, 4),
      domain: r.pick(['example.com', 'corp.example.com', 'example.org', 'hr.example.net', 'example.net']),
      dateFmt: r.pick([0, 0, 1, 2, 3]),
      month: r.int(1, 12),
      amt: r.pick<AmountStyle>(['ntd_prefix', 'ntd_suffix', 'dollar', 'twd', 'plain']),
      modes: r.pick<Mode[]>([
        ['right', 'right', 'right', 'below'],
        ['right', 'inline', 'inline', 'below'],
        ['below', 'below', 'right'],
        ['right', 'right', 'glued', 'inline', 'nolabel'],
      ]),
    };
    if (r.chance(0.1)) banner(s);
    const isPiiForm = fn(s);
    // OCR 雜訊：字形混淆＋全形數字／多餘空白（不改真值）
    const pConf = r.pick([0, 0.015, 0.03, 0.06]);
    for (const b of p.sb.boxes) {
      if (!r.chance(pConf)) continue;
      const t = confuse(r, b.text);
      if (t !== b.text) {
        b.text = t;
        b.confidence = Math.max(0.5, Math.round((b.confidence - 0.12) * 1000) / 1000);
      }
    }
    const pOcr = r.pick([0, 0, 0.01, 0.025]);
    if (pOcr > 0) ocrNoise(r, p.sb.boxes, pOcr);
    scenes.push({
      id: `z4-${seed}-${i}-${name}`,
      layout: name,
      split: 'holdout',
      width: W,
      height: H0,
      ctx: { frameWidth: W, frameHeight: H0 },
      boxes: p.sb.boxes,
      truth: p.sb.truth,
      icons: p.icons,
      isPiiForm,
    });
  }
  return scenes;
}
