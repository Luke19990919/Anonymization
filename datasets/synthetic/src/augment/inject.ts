/**
 * 第四輪資料擴充（semantic-model-evaluation.md §K；ADR-014 §7）：在「訓練頁」注入沒有欄位標籤的代號。
 *
 * 目的：讓模型學會「同一個形狀的代號，要看上下文才知道敏不敏感」，而不是記形狀。
 * - 敏感組（account）：可識別個人的編號（員工、會員、學號、病歷、保單、客戶、常客代號）。
 *   旁邊沒有欄位標籤，但上下文指向一個人：同一張卡片或同一列裡有人名，或是對某個人說話的句子。
 *   依 ANNOTATION-GUIDE v3 第 1 條與 kind 表（account：所有可識別個人的編號；保單號碼）。
 * - 對照組（text）：形狀完全相同，但指向物品或交易：型號、SKU、版本、班次、房號、登機門、
 *   訂單、發票、追蹤、工單號碼（指引 v3 第 1 條：指向交易而不是人的編號不遮）。
 * - 每一組隨機決定敏感或對照（各半），形狀從同一個分佈抽，所以形狀本身不帶答案。
 *
 * 防止對著考題調：形狀與情境只從指引的類別泛化而來，不使用任何評估集的版型或字串。
 * 只能用在訓練 seed（dump_pages.ts 會檢查）。真值照指引 v3.1 標：句子裡含代號的框整框標 account 並加 inline。
 * 只用假資料（fake.ts 的姓名產生器、隨機代號）。
 */
import { Rng, fakeBankAccount, fakeEmail, fakeMobile, fakeName, fakeNameEn, fakeTwId, textWidth } from '../fake.js';
import type { Rect, Scene, TextBox, Truth, TruthKind } from '../schema.js';

export type AugmentOptions = {
  /** 被注入的頁面比例。 */
  rate: number;
  /** 每頁最多幾組。 */
  maxGroups: number;
  /** 頁面框數達到這個數就不再注入（模型上限 768）。 */
  maxBoxesPerPage: number;
  /** 代號帶 OCR 混淆（O/0、l/1、S/5、B/8）的機率。 */
  confuse: number;
  /** r4：第四輪的組合（預設，可重現第四輪的訓練檔）；r5：第五輪的組合（§L，ADR-014 §9 第 3 條）；r6：第六輪（§M.5，ADR-014 §11）；
   *  r7：第七輪（§N，ADR-014 §12）＝ r6，但房號對照組只用旅館客房與會議室的情境（指引 v3.4 第 1、2 條）；
   *  r8：第八輪（§O，ADR-014 §15）：注入的內容和 r7 相同；另外由 dump_pages 呼叫 expandGeometry 模擬網頁 det 框的外擴。 */
  profile: 'r4' | 'r5' | 'r6' | 'r7' | 'r8';
};
export const AUGMENT_DEFAULTS: AugmentOptions = { rate: 0.4, maxGroups: 3, maxBoxesPerPage: 760, confuse: 0.12, profile: 'r4' };

export type AugmentStats = {
  pages: number;
  pagesAugmented: number;
  groups: Record<string, number>; // 依「敏感／對照 × 情境」
  shapes: Record<string, number>; // 依「敏感／對照 × 形狀」
  boxesAdded: number;
  placementFailed: number;
};

// ---------- 代號形狀（敏感與對照共用同一個分佈） ----------
const SHAPES = ['letters+digits', 'letters-digits', 'digits', 'prefix+digits', 'digits-digits'] as const;
type Shape = (typeof SHAPES)[number];
const UPPER = 'ABCDEFGHJKLMNPRSTUVWXYZ';

function letters(r: Rng, n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += UPPER[r.int(0, UPPER.length - 1)];
  return s;
}

function code(r: Rng, shape: Shape, confuseP: number): string {
  let s: string;
  switch (shape) {
    case 'letters+digits': s = letters(r, r.int(1, 3)) + r.digits(r.int(4, 9)); break;
    case 'letters-digits': s = `${letters(r, r.int(1, 4))}-${r.digits(r.int(4, 9))}`; break;
    case 'digits': s = String(r.int(1, 9)) + r.digits(r.int(5, 8)); break;
    case 'prefix+digits': s = r.pick(['u', 'm', 'id', 'U', 'S']) + r.digits(r.int(6, 8)); break;
    case 'digits-digits': s = `${r.digits(r.int(3, 4))}-${r.digits(r.int(4, 5))}`; break;
  }
  if (r.chance(confuseP)) {
    const map: Record<string, string> = { '0': 'O', '1': 'l', '5': 'S', '8': 'B' };
    const idx = [...s].map((c, i) => (c in map ? i : -1)).filter((i) => i > 0);
    if (idx.length) { const i = r.pick(idx); s = s.slice(0, i) + map[s[i] as string] + s.slice(i + 1); }
  }
  return s;
}

// ---------- 情境 ----------
type Item = { text: string; dx: number; dy: number; font: number; kind: TruthKind; extra?: Partial<Truth> };
type Group = { name: string; items: Item[] };

const DEPTS = ['財務部', '人資部', '業務一組', '客服中心', 'Engineering', 'Marketing', 'Operations', '資訊室', 'Sales', '研發處'];
const ROLES = ['專員', '主任', '經理', 'Associate', 'Lead', 'Intern', 'Analyst', '組長'];
const PERSON_STATUS = ['在職', '試用期', 'Active', 'On leave', '已驗證', 'Pending', 'VIP', '一般會員'];
const PRODUCTS = ['無線滑鼠', '人體工學椅', 'USB-C 充電器', '藍牙耳機', 'Standing desk', 'Monitor arm', '保溫瓶', 'Laptop stand', '行動電源', 'Webcam'];
const PLACES = ['會議室', 'Room', '機房', 'Locker', '倉庫', 'Gate', '月台', 'Bay'];
/** r7：不用單獨的「Room」（可能被讀成住宅單位），改成會議室。指引 v3.4 第 1 條：居住單位編號 → account。 */
const PLACES_R7 = ['會議室', 'Meeting room', '機房', 'Locker', '倉庫', 'Gate', '月台', 'Bay'];
const THING_STATUS = ['已出貨', '庫存 12', 'In stock', 'Shipped', '已完成', 'Delayed', 'On time', '待處理', 'v2 stable', 'Deployed'];

function personName(r: Rng): string { return r.chance(0.6) ? fakeName(r) : fakeNameEn(r); }

/** 敏感組：代號指向一個人。 */
function sensitiveGroup(r: Rng, c: string, f: number): Group {
  const name = personName(r);
  const kind = r.int(0, 3);
  if (kind === 0) {
    // 卡片：人名在上，代號在下（沒有欄位標籤），可能再加部門或職稱
    const items: Item[] = [
      { text: name, dx: 0, dy: 0, font: Math.round(f * 1.15), kind: 'pii_value' },
      { text: c, dx: 0, dy: Math.round(f * 1.6), font: f, kind: 'account' },
    ];
    if (r.chance(0.6)) items.push({ text: `${r.pick(DEPTS)} · ${r.pick(ROLES)}`, dx: 0, dy: Math.round(f * 3.0), font: f, kind: 'text' });
    return { name: 'card', items };
  }
  if (kind === 1) {
    // 列表的一列：人名｜代號｜狀態（表頭不在畫面上）
    const w1 = textWidth(name, f) + Math.round(f * 2);
    const items: Item[] = [
      { text: name, dx: 0, dy: 0, font: f, kind: 'pii_value' },
      { text: c, dx: w1, dy: 0, font: f, kind: 'account' },
    ];
    if (r.chance(0.7)) items.push({ text: r.pick(PERSON_STATUS), dx: w1 + textWidth(c, f) + Math.round(f * 2), dy: 0, font: f, kind: 'text' });
    return { name: 'row', items };
  }
  if (kind === 2) {
    // 對某個人說話的句子，代號在句中（整框 account、inline）
    const t = r.pick([
      `${name}，您的會籍 ${c} 已完成續約`,
      `${name} 您好，保單 ${c} 已生效`,
      `Hi ${name.split(' ')[0]}, your membership ${c} was renewed`,
      `${name}'s staff code ${c} has been reset`,
      `請 ${name}（${c}）於週五前完成教育訓練`,
      `Welcome aboard ${name} — your ID is ${c}`,
      `病人 ${name}　${c}　已報到`,
    ]);
    return { name: 'sentence', items: [{ text: t, dx: 0, dy: 0, font: f, kind: 'account', extra: { inline: true } }] };
  }
  // 人名與代號在同一框（chip／頭像旁的小字），整框 account、inline
  return { name: 'chip', items: [{ text: r.pick([`${name} · ${c}`, `${name}（${c}）`, `${name} ${c}`]), dx: 0, dy: 0, font: f, kind: 'account', extra: { inline: true } }] };
}

/** 對照組：同樣形狀的代號指向物品或交易，照指引不遮。forced 只給 r5 用（指定情境，降低「列」的比例）；r4 不傳，亂數消耗和第四輪相同。 */
function contrastGroup(r: Rng, c: string, f: number, forced?: number, places: readonly string[] = PLACES): Group {
  const PLACES = places;
  const kind = forced ?? r.int(0, 3);
  if (kind === 0) {
    const thing = r.chance(0.6) ? r.pick(PRODUCTS) : `${r.pick(PLACES)} ${r.int(1, 30)}`;
    const items: Item[] = [
      { text: thing, dx: 0, dy: 0, font: Math.round(f * 1.15), kind: 'text' },
      { text: c, dx: 0, dy: Math.round(f * 1.6), font: f, kind: 'text' },
    ];
    if (r.chance(0.6)) items.push({ text: r.pick(THING_STATUS), dx: 0, dy: Math.round(f * 3.0), font: f, kind: 'text' });
    return { name: 'card', items };
  }
  if (kind === 1) {
    const thing = r.chance(0.6) ? r.pick(PRODUCTS) : `${r.pick(PLACES)} ${r.int(1, 30)}`;
    const w1 = textWidth(thing, f) + Math.round(f * 2);
    const items: Item[] = [
      { text: thing, dx: 0, dy: 0, font: f, kind: 'text' },
      { text: c, dx: w1, dy: 0, font: f, kind: 'text' },
    ];
    if (r.chance(0.7)) items.push({ text: r.pick(THING_STATUS), dx: w1 + textWidth(c, f) + Math.round(f * 2), dy: 0, font: f, kind: 'text' });
    return { name: 'row', items };
  }
  if (kind === 2) {
    const t = r.pick([
      `訂單 ${c} 已出貨`,
      `Order ${c} has shipped`,
      `發票 ${c} 已開立`,
      `Tracking ${c} — out for delivery`,
      `工單 ${c} 已結案`,
      `Build ${c} deployed to staging`,
      `班次 ${c} 改至第 ${r.int(1, 12)} 月台`,
      `Model ${c} is back in stock`,
    ]);
    return { name: 'sentence', items: [{ text: t, dx: 0, dy: 0, font: f, kind: 'text' }] };
  }
  const thing = r.chance(0.6) ? r.pick(PRODUCTS) : `${r.pick(PLACES)} ${r.int(1, 30)}`;
  return { name: 'chip', items: [{ text: r.pick([`${thing} · ${c}`, `${thing}（${c}）`, `${thing} ${c}`]), dx: 0, dy: 0, font: f, kind: 'text' }] };
}

// ---------- 第五輪（profile r5）：新類別（ADR-014 §9 第 3 條；指引 v3.2） ----------
// 參考的是類別（第四輪 §K.8、§K.9 的失敗分類），不是實例：字串、版型都自己寫，人名、號碼都用 fake.ts 或隨機產生。
/** 敏感 60%、對照 40%。對照組的「列」從第四輪的約 12.5% 降到 4%。 */
const R5_MIX: ReadonlyArray<readonly [string, number]> = [
  ['敏感:r4', 20], ['敏感:cvc', 6], ['敏感:fragment', 7], ['敏感:glued', 7], ['敏感:username_col', 7], ['敏感:leave_reason', 6], ['敏感:noname_row', 7],
  ['對照:card', 8], ['對照:sentence', 8], ['對照:chip', 6], ['對照:row', 4], ['對照:short_number', 4], ['對照:host_col', 4], ['對照:leave_type', 3], ['對照:glued', 3],
];
const CONTRAST_SCENES: Record<string, number> = { card: 0, row: 1, sentence: 2, chip: 3 };

function weighted(r: Rng, table: ReadonlyArray<readonly [string, number]>): string {
  const total = table.reduce((a, [, w]) => a + w, 0);
  let x = r.next() * total;
  for (const [k, w] of table) { if ((x -= w) < 0) return k; }
  return (table[table.length - 1] as readonly [string, number])[0];
}

const SURNAMES = ['chen', 'lin', 'wang', 'huang', 'lee', 'wu', 'tsai', 'liu', 'yang', 'hsu', 'chang', 'ko', 'yeh', 'chou', 'hsieh', 'kuo', 'lai', 'tseng', 'su', 'lu'];
const GIVEN = ['amy', 'ken', 'mei', 'jason', 'grace', 'eric', 'tina', 'owen', 'iris', 'leo', 'vivian', 'hank', 'nina', 'ryan', 'sean', 'wendy'];
function username(r: Rng): string {
  const sn = r.pick(SURNAMES), gv = r.pick(GIVEN), ini = letters(r, r.int(1, 2)).toLowerCase();
  switch (r.int(0, 6)) {
    case 0: return `${ini[0]}${sn}`;
    case 1: return `${sn}.${ini}`;
    case 2: return `${sn}_${ini}`;
    case 3: return `${sn}${r.digits(r.int(2, 4))}`;
    case 4: return `${r.pick(['CORP', 'HQ', 'AD'])}\\${gv}.${sn}`;
    case 5: return `${gv}.${sn}`;
    default: return `${ini}${sn}${r.digits(2)}`;
  }
}
function memberNo(r: Rng, confuse: number): string {
  return r.chance(0.5) ? code(r, r.pick(SHAPES), confuse) : `${r.pick(['M', 'VIP', 'C', 'NO.'])}${r.digits(r.int(6, 9))}`;
}
function dateText(r: Rng): string { return r.chance(0.5) ? `2026-${String(r.int(1, 12)).padStart(2, '0')}-${String(r.int(1, 28)).padStart(2, '0')}` : `${r.int(1, 12)}/${r.int(1, 28)} ${String(r.int(8, 19)).padStart(2, '0')}:${String(r.int(0, 59)).padStart(2, '0')}`; }

type Cell = { text: string; kind: TruthKind; extra?: Partial<Truth> };
/** 沒有表頭的幾列（表頭已捲出畫面）：欄寬取該欄最寬的格子。 */
function rowsGroup(name: string, rows: Cell[][], f: number): Group {
  const ncol = Math.max(...rows.map((row) => row.length));
  const colW: number[] = [];
  for (let c = 0; c < ncol; c++) colW.push(Math.max(...rows.map((row) => (row[c] ? textWidth(row[c]!.text, f) : 0))));
  const items: Item[] = [];
  rows.forEach((row, ri) => {
    let x = 0;
    row.forEach((cell, ci) => {
      items.push({ text: cell.text, dx: x, dy: Math.round(ri * f * 1.9), font: f, kind: cell.kind, extra: cell.extra });
      x += (colW[ci] as number) + Math.round(f * 2);
    });
  });
  return { name, items };
}
/** 標籤在左（同列）或在上，值在旁邊；或標籤和值在同一框（值的 kind、inline）。 */
function labelValue(name: string, label: string, value: string, kind: TruthKind, f: number, r: Rng, extra: Partial<Truth> = {}): Group {
  const a = r.int(0, 2);
  if (a === 2) return { name, items: [{ text: `${label} ${value}`, dx: 0, dy: 0, font: f, kind, extra: { ...extra, ...(kind === 'text' ? {} : { inline: true }) } }] };
  const lw = textWidth(label, f);
  return {
    name,
    items: [
      { text: label, dx: 0, dy: 0, font: f, kind: 'label' },
      a === 0 ? { text: value, dx: lw + Math.round(f * r.int(1, 4)), dy: 0, font: f, kind, extra } : { text: value, dx: 0, dy: Math.round(f * 1.6), font: f, kind, extra },
    ],
  };
}

const LEAVE_TYPES = ['病假', '事假', '特休', '產假', '婚假', '喪假', '家庭照顧假', '生理假', 'Sick leave', 'Personal leave', 'Annual leave', 'Family care leave'];
const LEAVE_REASONS = [
  '腸胃炎就醫', '住院開刀', '產檢', '復健治療', '牙齒手術', '小孩發燒需照顧', '陪同母親回診', '確診流感在家休養', '術後回診', '心理諮商',
  '家中長輩住院', '辦理離婚手續', '參加告別式', '搬家', '處理房屋過戶', 'Migraine, seeing a doctor', 'Prenatal checkup', 'Dental surgery', 'Physiotherapy session', 'Child is sick at home',
];
const HOSTS = (r: Rng) => r.pick([`web-0${r.int(1, 9)}`, `db-prod-${r.int(1, 4)}`, 'svc-backup', `ci-runner-${r.int(1, 12)}`, 'gateway', 'redis-cache', 'api-gw', 'batch-job', 'admin', 'viewer', 'editor', 'readonly', 'deploy-bot']);
const ROLES5 = ['Admin', 'Viewer', 'Editor', '管理員', '一般使用者', '稽核', 'HR', 'Finance', 'Owner', 'Guest'];

const R5_GEN: Record<string, (r: Rng, f: number, confuse: number) => Group> = {
  // 短安全碼（password）：3 碼為主，美國運通 4 碼
  cvc: (r, f) => labelValue('cvc', r.pick(['安全碼', 'CVC', 'CVV', 'Security code', '卡片背面末三碼', 'CVC/CVV']), r.chance(0.8) ? r.digits(3) : r.digits(4), 'password', f, r),
  // 截斷片段（≥ 5 個字元，fragment：kind 照完整值；指引 v3.1 第 1 條，必須遮）
  fragment: (r, f) => {
    const k = r.int(0, 3);
    const full = k === 0 ? fakeMobile(r) : k === 1 ? fakeEmail(r) : k === 2 ? fakeBankAccount(r) : fakeTwId(r);
    const kind: TruthKind = (['phone', 'email', 'account', 'id_number'] as const)[k] as TruthKind;
    const keep = Math.max(5, Math.min(full.length - 2, r.int(5, Math.max(5, full.length - 2))));
    const text = r.chance(0.6) ? `${full.slice(0, keep)}…` : r.chance(0.5) ? `…${full.slice(full.length - keep)}` : full.slice(full.length - keep);
    if (r.chance(0.5)) return { name: 'fragment', items: [{ text, dx: 0, dy: 0, font: f, kind, extra: { fragment: true } }] };
    const label = (k === 0 ? ['手機', 'Mobile'] : k === 1 ? ['Email', '電子郵件'] : k === 2 ? ['帳號', 'Account'] : ['身分證字號', 'ID'])[r.int(0, 1)] as string;
    return labelValue('fragment', label, text, kind, f, r, { fragment: true });
  },
  // 標籤黏著值（OCR 漏了空白或冒號）：整框是值的 kind、inline
  glued: (r, f, confuse) => {
    const pairs: Array<[string, () => string, TruthKind]> = [
      ['電話', () => fakeMobile(r), 'phone'], ['手機', () => fakeMobile(r).replace(/-/g, ''), 'phone'], ['Tel', () => fakeMobile(r), 'phone'],
      ['Email', () => fakeEmail(r), 'email'], ['帳號', () => fakeBankAccount(r), 'account'], ['會員編號', () => memberNo(r, confuse), 'account'],
      ['EmpID', () => `E${r.digits(r.int(5, 6))}`, 'account'], ['身分證', () => fakeTwId(r), 'id_number'], ['User', () => username(r), 'account'], ['ID', () => fakeTwId(r), 'id_number'],
    ];
    const [label, gen, kind] = r.pick(pairs);
    return { name: 'glued', items: [{ text: `${label}${r.chance(0.4) ? ':' : ''}${gen()}`, dx: 0, dy: 0, font: f, kind, extra: { inline: true } }] };
  },
  // 沒有標籤的登入帳號欄（表頭不在畫面上）：帳號｜角色｜最後登入
  username_col: (r, f) => rowsGroup('username_col', Array.from({ length: r.int(3, 5) }, () => [
    { text: username(r), kind: 'account' as TruthKind }, { text: r.pick(ROLES5), kind: 'text' as TruthKind }, { text: dateText(r), kind: 'text' as TruthKind },
  ]), f),
  // 請假原因（指引 v3.2 第 7 條）：假別 → text，事由的自由文字 → pii_value
  leave_reason: (r, f) => {
    if (r.chance(0.3)) return labelValue('leave_reason', r.pick(['事由', '請假原因', 'Reason']), r.pick(LEAVE_REASONS), 'pii_value', f, r);
    const withName = r.chance(0.5);
    return rowsGroup('leave_reason', Array.from({ length: r.int(2, 4) }, () => [
      ...(withName ? [{ text: personName(r), kind: 'pii_value' as TruthKind }] : []),
      { text: r.pick(LEAVE_TYPES), kind: 'text' as TruthKind }, { text: r.pick(LEAVE_REASONS), kind: 'pii_value' as TruthKind },
    ]), f);
  },
  // 只有 email 或會員編號、沒有人名的敏感列
  noname_row: (r, f, confuse) => rowsGroup('noname_row', Array.from({ length: r.int(2, 4) }, () => [
    r.chance(0.5) ? { text: fakeEmail(r), kind: 'email' as TruthKind } : { text: memberNo(r, confuse), kind: 'account' as TruthKind },
    { text: r.pick(PERSON_STATUS), kind: 'text' as TruthKind }, { text: dateText(r), kind: 'text' as TruthKind },
  ]), f),
  // 對照：標籤旁的短數字（數量、房號、桌號、頁碼）
  short_number: (r, f) => labelValue('short_number', r.pick(['數量', 'Qty', '房號', 'Room', '樓層', 'Gate', '桌號', 'Table', '頁', 'Page', '座位', 'Seat', '分數', 'Score']), String(r.chance(0.7) ? r.int(100, 999) : r.int(1000, 9999)), 'text', f, r),
  // 對照：主機、服務帳號、角色名稱欄
  host_col: (r, f) => rowsGroup('host_col', Array.from({ length: r.int(3, 5) }, () => [
    { text: HOSTS(r), kind: 'text' as TruthKind }, { text: r.pick(['production', 'staging', 'dev', '正式環境', '測試環境', 'internal']), kind: 'text' as TruthKind }, { text: dateText(r), kind: 'text' as TruthKind },
  ]), f),
  // 對照：只有假別、日期、時數（沒有事由）
  leave_type: (r, f) => rowsGroup('leave_type', Array.from({ length: r.int(2, 4) }, () => [
    { text: r.pick(LEAVE_TYPES), kind: 'text' as TruthKind }, { text: dateText(r), kind: 'text' as TruthKind }, { text: `${r.int(1, 8)} ${r.pick(['小時', 'hr'])}`, kind: 'text' as TruthKind },
  ]), f),
  // 對照：標籤黏著不敏感的值（訂單、數量、房號、SKU）
  glued_contrast: (r, f, confuse) => {
    const [label, v] = r.pick<[string, string]>([
      ['訂單編號', code(r, r.pick(SHAPES), confuse)], ['Order#', r.digits(r.int(6, 9))], ['數量', String(r.int(1, 99))], ['Qty', String(r.int(1, 99))],
      ['Room', String(r.int(101, 1299))], ['房號', String(r.int(101, 1299))], ['SKU', `${letters(r, 2)}-${r.digits(4)}`], ['型號', `${letters(r, 2)}${r.digits(3)}`],
    ]);
    return { name: 'glued', items: [{ text: `${label}${r.chance(0.4) ? ':' : ''}${v}`, dx: 0, dy: 0, font: f, kind: 'text' }] };
  },
};

// ---------- 第六輪（profile r6）：上下文對照與指引 v3.3 的類別（§M.5；ADR-014 §11） ----------
// 參考的是類別，不是實例：句子、標籤、號碼都自己寫或隨機產生；不使用 dev、z2、z6、z7 的任何字串。
// r5 的組合照舊（權重縮成約 70%），加上：
//   對照 chat_pair：一則帶個資的訊息（敏感、inline）旁邊接一則一般回覆（text）——一般回覆不該因為鄰近個資而被遮
//   對照 audit_pair：同句型的稽核行，操作者是使用者帳號（account、inline）或系統／排程（text）
//   敏感 v33：裝置識別碼（account）、取件碼與交貨 PIN（password）、加油卡與車隊卡（card）、API 金鑰（password）
//   對照 v33_thing：資產標籤、型號、HS 稅則號、授權碼、車隊編號（text）
const R6_MIX: ReadonlyArray<readonly [string, number]> = [
  ...R5_MIX.map(([k, w]) => [k, w * 0.7] as const),
  ['對照:chat_pair', 8], ['對照:audit_pair', 7], ['敏感:v33', 8], ['對照:v33_thing', 7],
];
const REPLIES = [
  '收到，謝謝', '好喔，我晚點看', '沒問題，週五前處理', '了解，已轉給同事', '可以，照這樣辦', '我這邊確認過了', '辛苦了！', '稍等，我查一下',
  'OK, thanks!', 'Got it, will check later', 'Sounds good to me', 'Noted, I will follow up', 'Sure, no problem', 'Thanks, received', 'Let me look into it',
  '明早開會再討論', '先這樣，有問題再說', '已更新，麻煩再看一次', '這週比較忙，下週回覆', '同意這個做法',
];
function piiMessage(r: Rng, confuse: number): Cell {
  switch (r.int(0, 4)) {
    case 0: return { text: r.pick(['我的手機是 ', '電話 ', 'Call me at ', '聯絡電話：']) + fakeMobile(r), kind: 'phone', extra: { inline: true } };
    case 1: return { text: r.pick(['寄到 ', 'Email me at ', '信箱：', 'my email is ']) + fakeEmail(r), kind: 'email', extra: { inline: true } };
    case 2: return { text: r.pick(['匯到 ', '帳號 ', 'Account no. ', '轉帳到 ']) + fakeBankAccount(r), kind: 'account', extra: { inline: true } };
    case 3: return { text: r.pick(['會員編號 ', 'Member ID ', '我的編號是 ']) + memberNo(r, confuse), kind: 'account', extra: { inline: true } };
    default: return { text: r.pick(['身分證 ', 'ID: ', '證號 ']) + fakeTwId(r), kind: 'id_number', extra: { inline: true } };
  }
}
const PERMS = ['匯出報表', '管理排班', '檢視薪資', 'Edit roster', 'Export data', 'Approve leave', '重設密碼', 'Manage devices'];
const ROLES6 = ['管理員', '稽核人員', '一般使用者', 'Supervisor', 'Read-only', 'Operator'];
const SYSTEM_ACTORS = ['系統', '排程工作', '自動同步', 'System', 'Scheduler', 'Auto-sync', 'Batch job', 'Integration'];
function auditLine(r: Rng, actor: string, d: string): string {
  switch (r.int(0, 3)) {
    case 0: return `${actor} 於 ${d} 將「${r.pick(PERMS)}」加入「${r.pick(ROLES6)}」`;
    case 1: return `${d} ${actor} ${r.pick(['exported', 'updated', 'archived', 'approved'])} ${r.int(2, 40)} ${r.pick(['records', 'reports', 'items'])}`;
    case 2: return `${actor} ${r.pick(['停用了', '啟用了', '更新了'])}「${r.pick(PERMS)}」權限`;
    default: return `[${d}] ${actor}: ${r.pick(['login ok', 'export done', 'role changed', 'sync completed'])}`;
  }
}
/** HS 稅則的章（01–97）。 */
function hsChapter(r: Rng): string { return String(r.int(1, 97)).padStart(2, '0'); }
// ---------- 第七輪（profile r7）：房號對照組只用旅館客房與會議室（§N；ADR-014 §12；指引 v3.4 第 1、2 條） ----------
// r6 的 short_number、glued_contrast 用「房號」「Room」當對照（text），和社區的戶別（v3.4 → account）衝突（§M.8b）。
// r7 只換掉這兩組裡的房號標籤：旅館客房、會議室；值只用旅館式的 3–4 位數字，不出現棟、樓、戶別的形狀（A-101、12F-3）。
const R7_ROOM_LABELS = ['客房', '旅館房號', 'Hotel room', 'Guest room', '會議室', 'Meeting room'];
const R7_GEN: Record<string, (r: Rng, f: number, confuse: number) => Group> = {
  short_number: (r, f) => {
    const label = r.pick(['數量', 'Qty', R7_ROOM_LABELS[r.int(0, R7_ROOM_LABELS.length - 1)] as string, '樓層', 'Gate', '桌號', 'Table', '頁', 'Page', '座位', 'Seat', '分數', 'Score']);
    return labelValue('short_number', label, String(r.chance(0.7) ? r.int(100, 999) : r.int(1000, 9999)), 'text', f, r);
  },
  glued_contrast: (r, f, confuse) => {
    const [label, v] = r.pick<[string, string]>([
      ['訂單編號', code(r, r.pick(SHAPES), confuse)], ['Order#', r.digits(r.int(6, 9))], ['數量', String(r.int(1, 99))], ['Qty', String(r.int(1, 99))],
      ['Hotel room', String(r.int(101, 1299))], ['客房', String(r.int(101, 1299))], ['SKU', `${letters(r, 2)}-${r.digits(4)}`], ['型號', `${letters(r, 2)}${r.digits(3)}`],
    ]);
    return { name: 'glued', items: [{ text: `${label}${r.chance(0.4) ? ':' : ''}${v}`, dx: 0, dy: 0, font: f, kind: 'text' }] };
  },
};
const R6_GEN: Record<string, (r: Rng, f: number, confuse: number) => Group> = {
  chat_pair: (r, f, confuse) => {
    const rows: Cell[][] = [];
    const n = r.int(2, 3);
    const piiAt = r.int(0, n - 1);
    for (let i = 0; i < n; i++) rows.push([i === piiAt ? piiMessage(r, confuse) : { text: r.pick(REPLIES), kind: 'text' }]);
    return rowsGroup('chat_pair', rows, f);
  },
  audit_pair: (r, f) => rowsGroup('audit_pair', Array.from({ length: r.int(2, 4) }, () => {
    const user = r.chance(0.5);
    const text = auditLine(r, user ? username(r) : r.pick(SYSTEM_ACTORS), dateText(r));
    return [user ? { text, kind: 'account' as TruthKind, extra: { inline: true } } : { text, kind: 'text' as TruthKind }];
  }), f),
  v33: (r, f) => {
    switch (r.int(0, 3)) {
      case 0: {
        const [label, value] = r.pick<[string, () => string]>([
          ['IMEI', () => `35${r.digits(13)}`], ['ICCID', () => `8988${r.digits(r.int(15, 16))}`], ['裝置序號', () => `${letters(r, 2)}${r.digits(6)}${letters(r, 2)}`],
          ['S/N', () => `${letters(r, 3)}${r.digits(7)}`], ['車機 ID', () => `TU-${r.digits(6)}`], ['Device ID', () => `${letters(r, 2)}${r.digits(8)}`],
        ]);
        return labelValue('v33', label, value(), 'account', f, r);
      }
      case 1: return labelValue('v33', r.pick(['取件碼', '取貨密碼', '交貨 PIN', 'Pickup code', 'Locker PIN']), r.digits(r.int(4, 6)), 'password', f, r);
      case 2: return labelValue('v33', r.pick(['加油卡', '車隊卡', 'Fleet card', 'Fuel card']), r.chance(0.5) ? `${r.digits(4)} ${r.digits(4)} ${r.digits(4)} ${r.digits(4)}` : `•••• ${r.digits(4)}`, 'card', f, r);
      default: return labelValue('v33', r.pick(['API key', 'Secret key', 'Token', '金鑰']), r.chance(0.5) ? `sk_live_${letters(r, 6)}${r.digits(6)}`.toLowerCase() : `key_••••••${letters(r, 2)}${r.digits(2)}`, 'password', f, r);
    }
  },
  v33_thing: (r, f) => {
    const [label, value] = r.pick<[string, () => string]>([
      ['資產標籤', () => `AT-${r.digits(5)}`], ['Asset tag', () => `IT-${r.digits(6)}`], ['型號', () => `${letters(r, 2)}-${r.digits(4)}`], ['Model', () => `${letters(r, 3)}${r.digits(3)}`],
      ['HS Code', () => `${hsChapter(r)}${r.digits(2)}.${r.digits(2)}.${r.digits(2)}.${r.digits(2)}-${r.digits(1)}`], ['稅則號別', () => `${hsChapter(r)}${r.digits(2)}.${r.digits(2)}`],
      ['授權碼', () => `${letters(r, 1)}${r.digits(5)}`], ['Auth code', () => `${letters(r, 2)}${r.digits(4)}`], ['車隊編號', () => `FL-${r.digits(3)}`], ['Fleet no.', () => `${letters(r, 2)}-${r.digits(3)}`],
    ]);
    return labelValue('v33_thing', label, value(), 'text', f, r);
  },
};

// ---------- 放置 ----------
function overlaps(a: Rect, b: Rect, pad: number): boolean {
  return a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
}

function medianFont(sc: Scene): number {
  const fs = sc.boxes.map((b) => b.fontPx).filter((x) => x > 0).sort((a, b) => a - b);
  return Math.max(11, Math.min(20, Math.round(fs[Math.floor(fs.length / 2)] ?? 14)));
}

function place(r: Rng, sc: Scene, g: Group, taken: Rect[]): Rect[] | null {
  const rects0 = g.items.map((it) => ({ x: it.dx, y: it.dy, w: textWidth(it.text, it.font), h: Math.round(it.font * 1.2) }));
  const gw = Math.max(...rects0.map((q) => q.x + q.w)), gh = Math.max(...rects0.map((q) => q.y + q.h));
  if (gw + 16 > sc.width || gh + 16 > sc.height) return null;
  for (let t = 0; t < 40; t++) {
    const ox = r.int(8, sc.width - gw - 8), oy = r.int(8, sc.height - gh - 8);
    const rs = rects0.map((q) => ({ x: q.x + ox, y: q.y + oy, w: q.w, h: q.h }));
    const whole = { x: ox, y: oy, w: gw, h: gh };
    if (taken.some((o) => overlaps(whole, o, 10)) || sc.icons.some((o) => overlaps(whole, o, 10))) continue;
    return rs;
  }
  return null;
}

/** 對訓練場景做擴充（就地修改並回傳）。同一個 seed 結果相同。 */
export function augmentScenes(scenes: Scene[], seed: number, opts: Partial<AugmentOptions> = {}): { scenes: Scene[]; stats: AugmentStats } {
  const o = { ...AUGMENT_DEFAULTS, ...opts };
  const r = new Rng((seed * 2654435761) ^ 0x5eed4a07);
  const stats: AugmentStats = { pages: scenes.length, pagesAugmented: 0, groups: {}, shapes: {}, boxesAdded: 0, placementFailed: 0 };
  const inc = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1; };
  for (const sc of scenes) {
    if (!r.chance(o.rate)) continue;
    const taken: Rect[] = sc.boxes.map((b) => b.rect);
    const f = medianFont(sc);
    let k = 0, any = false;
    const n = r.int(1, o.maxGroups);
    for (let gi = 0; gi < n; gi++) {
      if (sc.boxes.length + 3 > o.maxBoxesPerPage) break;
      let g: Group, sens: boolean, shape: string;
      if (o.profile === 'r5' || o.profile === 'r6' || o.profile === 'r7' || o.profile === 'r8') {
        const r7 = o.profile === 'r7' || o.profile === 'r8';
        const [side, what] = weighted(r, o.profile === 'r5' ? R5_MIX : R6_MIX).split(':') as [string, string];
        sens = side === '敏感';
        if (what in R6_GEN) {
          g = (R6_GEN[what] as (r: Rng, f: number, confuse: number) => Group)(r, f, o.confuse);
          shape = '—';
        } else if (what === 'r4' || what in CONTRAST_SCENES) {
          const sh = r.pick(SHAPES);
          const c = code(r, sh, o.confuse);
          g = sens ? sensitiveGroup(r, c, f) : r7 ? contrastGroup(r, c, f, CONTRAST_SCENES[what], PLACES_R7) : contrastGroup(r, c, f, CONTRAST_SCENES[what]);
          shape = sh;
        } else {
          const key = sens || what !== 'glued' ? what : 'glued_contrast';
          g = ((r7 && key in R7_GEN ? R7_GEN[key] : R5_GEN[key]) as (r: Rng, f: number, confuse: number) => Group)(r, f, o.confuse);
          shape = '—';
        }
        if (sc.boxes.length + g.items.length > o.maxBoxesPerPage) break;
      } else {
        shape = r.pick(SHAPES);
        sens = r.chance(0.5);
        const c = code(r, shape as Shape, o.confuse);
        g = sens ? sensitiveGroup(r, c, f) : contrastGroup(r, c, f);
      }
      const rs = place(r, sc, g, taken);
      if (!rs) { stats.placementFailed++; continue; }
      g.items.forEach((it, i) => {
        const rect = rs[i] as Rect;
        const id = `${sc.id}-aug${k++}`;
        const box: TextBox = { id, text: it.text, rect, confidence: Math.round((0.82 + r.next() * 0.17) * 1000) / 1000, fontPx: it.font };
        const sensitive = !['text', 'label', 'placeholder', 'other_amount', 'notification_meta'].includes(it.kind);
        sc.boxes.push(box);
        sc.truth[id] = { sensitive, kind: it.kind, ...(it.extra ?? {}) };
        taken.push(rect);
        stats.boxesAdded++;
      });
      inc(stats.groups, `${sens ? '敏感' : '對照'}:${g.name}`);
      if (shape !== '—') inc(stats.shapes, `${sens ? '敏感' : '對照'}:${shape}`);
      any = true;
    }
    if (any) stats.pagesAugmented++;
  }
  return { scenes, stats };
}

/**
 * 第八輪（profile r8，§O；PM 裁定）：模擬網頁 det 框的 unclip 外擴。網頁的 det 框高約是字級的 1.2–1.8 倍，
 * 生成器的框緊貼文字（約 1.2 倍），所以模型的幾何特徵（h/H、w/W、位置、以中位框高為單位的座標）在訓練和推論之間有落差。
 * - 只回傳「模型看到的框」：dump_pages 用它輸出 x、y、w、h。規則判定照舊用原本的框和字級（網頁的規則看到的也是字級的語意），標註不變。
 * - 每頁以 rate 的機率外擴（其餘頁面維持原本的框，讓模型兩種都看過）：頁面的目標倍率 t ~ U[1.2, 1.8]，每框再乘 U[0.95, 1.05]。
 * - unclip 是把多邊形往外推一段固定距離，所以寬和高加同樣的量：四邊各外擴 max(0, (t·字級 − 框高) / 2)，以框中心為準，裁在畫面內。
 * - 用自己的亂數（和注入內容的亂數分開），所以不影響 r4–r8 注入的內容。
 */
export function expandGeometry(scenes: Scene[], seed: number, rate = 0.5): { rects: Map<string, Rect>; stats: { pages: number; pagesExpanded: number; boxesExpanded: number; meanTarget: number } } {
  const r = new Rng((seed * 40503) ^ 0x6e0b0c8);
  const rects = new Map<string, Rect>();
  const r2 = (v: number) => Math.round(v * 100) / 100;
  let pagesExpanded = 0, boxesExpanded = 0, tSum = 0;
  for (const sc of scenes) {
    if (!r.chance(rate)) continue;
    const t = 1.2 + 0.6 * r.next();
    pagesExpanded++; tSum += t;
    for (const b of sc.boxes) {
      const f = b.fontPx || b.rect.h / 1.2;
      const pad = Math.max(0, (t * (0.95 + 0.1 * r.next()) * f - b.rect.h) / 2);
      if (pad <= 0) continue;
      const x0 = Math.max(0, b.rect.x - pad), y0 = Math.max(0, b.rect.y - pad);
      const x1 = Math.min(sc.width, b.rect.x + b.rect.w + pad), y1 = Math.min(sc.height, b.rect.y + b.rect.h + pad);
      rects.set(`${sc.id}\u0000${b.id}`, { x: r2(x0), y: r2(y0), w: r2(x1 - x0), h: r2(y1 - y0) });
      boxesExpanded++;
    }
  }
  return { rects, stats: { pages: scenes.length, pagesExpanded, boxesExpanded, meanTarget: pagesExpanded ? Math.round((tSum / pagesExpanded) * 1000) / 1000 : 0 } };
}
