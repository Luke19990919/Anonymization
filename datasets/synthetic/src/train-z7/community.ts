/** 社區物業管理（一）：住戶名冊、管理費、訪客、包裹、交接班 */
import type { LayoutDef } from './generate.js';
import { Page, T, V, c, table, rowsFit, field, kv, type Cell, type Col } from './core.js';
import { desktopShell, phoneShell, tabletBar, MENU_COMMUNITY } from './shell.js';
import {
  COMMUNITIES, COMMUNITIES_EN, SYS_COMMUNITY, PM_COMPANIES, CARRIERS, pad2, enName, email, phone, maskedPhone,
  twIdMasked, passportMasked, passport, unitCode, plate, cardUid, virtualAcct, pickupCode, tracking, date, hhmm, money,
  sizeTag, staffName, honorific, HEALTH_NOTES_ZH, HEALTH_NOTES_EN, fakeName, fakeTwId, fakeMobile, fakeLandline,
} from './data.js';
import { fakeAddress, fakeBirthday, withCommas } from '../fake.js';

function commName(p: Page): string {
  return p.zh ? p.r.pick(COMMUNITIES) : p.r.pick(COMMUNITIES_EN);
}

// ---------------------------------------------------------------- 住戶名冊
function residentRoster(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const df = r.int(0, 2);
  const comm = commName(p);
  const a = desktopShell(p, r.pick(SYS_COMMUNITY), MENU_COMMUNITY, 1, p.t(`住戶名冊 · ${comm}`, `Residents · ${comm}`));
  const drawer = r.chance(0.45);
  const dw = drawer ? Math.max(340, Math.min(430, Math.round(a.w * 0.36))) : 0;
  const edge = drawer ? p.W - dw - 12 : p.W;
  let y = a.y;
  const header = r.chance(0.75);
  if (header) {
    p.put(p.t('搜尋姓名、戶號、電話', 'Search name, unit, phone'), a.x + 12, y + 8, 13, 'placeholder', { edge });
    const tabs = p.zh ? [`全部 (${r.int(300, 1400)})`, '屋主', '租客', '已遷出'] : [`All (${r.int(300, 1400)})`, 'Owners', 'Tenants', 'Moved out'];
    let tx = a.x + 300;
    for (const t of tabs) {
      const b = p.put(t, tx, y + 8, 13, 'text', { edge });
      tx += (b?.rect.w ?? 40) + 24;
    }
    p.putR(p.t('匯出 CSV', 'Export CSV'), edge - 30, y + 8, 13, 'text');
    y += 48;
  }
  const cols: Col[] = [
    { h: p.t('戶號', 'Unit'), w: 104 },
    { h: p.t('姓名', 'Name'), w: 110 },
    { h: p.t('身分', 'Role'), w: 72 },
    { h: p.t('手機', 'Mobile'), w: 150 },
    { h: 'Email', w: 230 },
    { h: p.t('入住日', 'Since'), w: 110 },
    { h: p.t('門禁卡', 'Cards'), w: 76, r: true },
    { h: p.t('車位', 'Parking'), w: 96 },
    { h: p.t('狀態', 'Status'), w: 86 },
  ];
  const rowH = r.pick([34, 38, 42]);
  const maxY = a.y + a.h - 40;
  const n = rowsFit(y, maxY, rowH, header);
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    rows.push([
      c(unitCode(r, uf), 'account'),
      c(r.chance(0.9) ? fakeName(r) : enName(r, 0), 'pii_value'),
      p.t(r.pick(['屋主', '租客', '家屬', '屋主']), r.pick(['Owner', 'Tenant', 'Family', 'Owner'])),
      c(r.chance(0.85) ? fakeMobile(r) : fakeLandline(r), 'phone'),
      r.chance(0.65) ? c(email(r), 'email') : '—',
      date(r, df),
      `${r.int(0, 4)}${p.zh ? ' 張' : ''}`,
      r.chance(0.5) ? `B${r.int(1, 3)}-${String(r.int(1, 260)).padStart(3, '0')}` : '—',
      p.t(r.pick(['居住中', '居住中', '待審核', '已遷出']), r.pick(['Active', 'Active', 'Pending', 'Moved out'])),
    ]);
  }
  const fy = table(p, a.x, y, cols, rows, { font: 13, rowH, header, edge, hFont: 12 });
  p.put(p.t(`第 ${r.int(1, 9)} / ${r.int(10, 48)} 頁`, `Page ${r.int(1, 9)} of ${r.int(10, 48)}`), a.x + 8, Math.min(fy + 8, p.H - 30), 12, 'text', { edge });
  if (drawer) residentDrawer(p, edge + 12, a.y - 8, p.W - edge - 28, uf);
}

function residentDrawer(p: Page, x: number, y0: number, w: number, uf: number): void {
  const r = p.r;
  const lw = p.zh ? 84 : 110;
  const vw = w - lw - 8;
  p.put(p.t('住戶資料', 'Resident'), x, y0, 15, 'text');
  p.icon(x + w - 22, y0, 18);
  let y = y0 + 34;
  p.icon(x, y, 44);
  const nm = r.chance(0.9) ? fakeName(r) : enName(r, 0);
  p.put(nm, x + 56, y, 20, 'pii_value', { maxW: w - 60 });
  p.sent([V(unitCode(r, uf), 'account'), T(p.tc(` · ${r.pick(['屋主', '租客'])}`, ` · ${r.pick(['Owner', 'Tenant'])}`))], x + 56, y + 28, 13, w - 60);
  y += 64;
  y = kv(p, x, y, lw, vw, p.t('身分證', 'ID no.'), twIdMasked(r), 'id_number', 13, 28);
  y = kv(p, x, y, lw, vw, p.t('生日', 'Birthday'), fakeBirthday(r), 'pii_value', 13, 28);
  y = kv(p, x, y, lw, vw, p.t('手機', 'Mobile'), fakeMobile(r), 'phone', 13, 28);
  if (r.chance(0.5)) y = kv(p, x, y, lw, vw, p.t('對講分機', 'Intercom'), `#${r.int(1, 21)}${pad2(r.int(1, 6))}`, 'phone', 13, 28);
  y = kv(p, x, y, lw, vw, 'Email', email(r), 'email', 13, 28);
  p.put(p.t('通訊地址', 'Mailing addr.'), x, y, 12, 'label');
  y = p.para([V(fakeAddress(r), 'pii_value')], x + lw, y, 13, vw, { as: 'pii_value', lineH: 20 }) + 8;
  p.put(p.t('同住成員', 'Household'), x, y, 13, 'label');
  y += 24;
  for (let i = 0, m = r.int(1, 3); i < m; i++) {
    p.put(fakeName(r), x + 8, y, 13, 'pii_value');
    p.put(p.t(r.pick(['配偶', '子女', '父母', '室友']), r.pick(['Spouse', 'Child', 'Parent', 'Roommate'])), x + 110, y, 12, 'text');
    y += 24;
  }
  y += 6;
  p.put(p.t('車輛', 'Vehicles'), x, y, 13, 'label');
  y += 24;
  for (let i = 0, m = r.int(0, 2); i < m; i++) {
    p.put(plate(r), x + 8, y, 13, 'pii_value');
    p.put(`B${r.int(1, 3)}-${String(r.int(1, 260)).padStart(3, '0')}`, x + 110, y, 12, 'text');
    y += 24;
  }
  p.put(p.t('門禁卡', 'Access cards'), x, y + 6, 13, 'label');
  y += 30;
  for (let i = 0, m = r.int(1, 2); i < m; i++) {
    p.put(cardUid(r), x + 8, y, 13, 'account');
    p.put(p.t(r.pick(['啟用', '掛失']), r.pick(['Active', 'Lost'])), x + 170, y, 12, 'text');
    y += 24;
  }
  if (y < p.H - 90) {
    p.put(p.t('緊急聯絡人', 'Emergency contact'), x, y + 6, 13, 'label');
    y += 30;
    if (r.chance(0.5)) {
      p.sent([V(fakeName(r), 'pii_value'), T(' '), V(fakeMobile(r), 'phone')], x + 8, y, 13, w - 8);
    } else {
      p.put(fakeName(r), x + 8, y, 13, 'pii_value');
      p.put(fakeMobile(r), x + 110, y, 13, 'phone');
    }
    y += 30;
  }
  if (y < p.H - 60) {
    p.put(p.t('備註', 'Notes'), x, y, 13, 'label');
    const note: import('./core.js').Seg[] = r.chance(0.5)
      ? [V(p.zh ? r.pick(HEALTH_NOTES_ZH) : r.pick(HEALTH_NOTES_EN), 'pii_value'), T(p.tc('，緊急時請先聯絡家屬', '; call family first in emergencies'))]
      : [T(p.tc('裝修期間 12/20–1/10，工班 08:00 後進場', 'Renovation 12/20–1/10, crew after 08:00'))];
    p.para(note, x + lw, y, 13, vw, { lineH: 20, maxLines: 3 });
  }
}

// ---------------------------------------------------------------- 管理費帳單
function feeBilling(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const comm = commName(p);
  const a = desktopShell(p, r.pick(SYS_COMMUNITY), MENU_COMMUNITY, 2, p.t(`管理費 · ${comm} · 2026 年 ${r.int(1, 12)} 月`, `Management fees · ${comm}`));
  let y = a.y;
  const header = r.chance(0.7);
  if (header) {
    const cw = Math.floor((a.w - 48) / 4);
    const kpis: [string, string, string, import('../schema.js').TruthKind][] = [
      ['本期應收', 'Billed', money(p, r.int(300, 2400) * 1000 + r.int(0, 9) * 100), 'other_amount'],
      ['已收', 'Collected', money(p, r.int(200, 1800) * 1000), 'other_amount'],
      ['收繳率', 'Collection rate', `${r.int(70, 99)}.${r.int(0, 9)}%`, 'text'],
      ['欠繳戶數', 'Overdue units', `${r.int(2, 60)}`, 'text'],
    ];
    kpis.forEach((k, i) => {
      const x = a.x + i * (cw + 16);
      p.put(p.t(k[0], k[1]), x + 14, y + 8, 12, 'label', { maxW: cw - 20 });
      p.put(k[2], x + 14, y + 30, 22, k[3], { maxW: cw - 20 });
    });
    y += 84;
  }
  const scrolled = !header && r.chance(0.6);
  const cols: Col[] = [
    { h: p.t('戶號', 'Unit'), w: 100 },
    { h: p.t('繳款人', 'Payer'), w: 100 },
    { h: p.t('坪數', 'Area (ping)'), w: 84, r: true },
    { h: p.t('單價', 'Rate'), w: 76, r: true },
    { h: p.t('本期應繳', 'Due'), w: 110, r: true },
    { h: p.t('前期欠繳', 'Arrears'), w: 104, r: true },
    { h: p.t('預繳餘額', 'Prepaid bal.'), w: 110, r: true },
    { h: p.t('繳費虛擬帳號', 'Virtual acct'), w: 176 },
    { h: p.t('狀態', 'Status'), w: 78 },
    { h: p.t('繳費日', 'Paid on'), w: 100 },
  ];
  const rowH = r.pick([32, 36, 40]);
  const maxY = a.y + a.h - (scrolled ? 8 : 70);
  const n = rowsFit(y, maxY, rowH, !scrolled);
  const rows: Cell[][] = [];
  const balKind = scrolled ? 'balance_unlabeled' : 'balance_labeled';
  for (let i = 0; i < n; i++) {
    const area = r.int(18, 72) + r.int(0, 99) / 100;
    const rate = r.pick([60, 65, 72, 80, 85, 90, 100]);
    const due = Math.round(area * rate);
    const paid = r.chance(0.7);
    rows.push([
      c(unitCode(r, uf), 'account'),
      c(fakeName(r), 'pii_value'),
      area.toFixed(2),
      c(String(rate), 'other_amount'),
      c(withCommas(due), 'other_amount'),
      c(paid ? '0' : withCommas(due * r.int(1, 4)), 'other_amount'),
      r.chance(0.35) ? c(withCommas(r.int(1, 30) * 100 + due), balKind) : '—',
      c(virtualAcct(r), 'account'),
      paid ? p.t('已繳', 'Paid') : p.t(r.pick(['未繳', '逾期']), r.pick(['Unpaid', 'Overdue'])),
      paid ? date(r, 1, 12, r.int(1, 15)) : '—',
    ]);
  }
  const fy = table(p, a.x, y, cols, rows, { font: 13, rowH, header: !scrolled, hFont: 12 });
  if (!scrolled && fy + 50 < p.H) {
    const bank = r.pick(['812', '007', '013', '822', '700']);
    p.sent(
      [T(p.tc(`收款帳戶：${comm}管理委員會 銀行代碼 ${bank} 帳號 `, `Remit to: ${comm} committee, bank ${bank}, acct `)), V(`${r.digits(4)}-${r.digits(3)}-${r.digits(6)}`, 'account')],
      a.x + 8, fy + 12, 12, a.w - 16,
    );
    p.put(p.t(`製表：${r.pick(PM_COMPANIES)}`, `Prepared by ${r.pick(PM_COMPANIES)}`), a.x + 8, fy + 34, 12, 'text');
  }
}

// ---------------------------------------------------------------- 訪客紀錄
const PURPOSE_ZH = ['親友拜訪', '裝修施工', '外送', '看房', '搬家', '家教', '居家照護', '水電維修', '送貨'];
const PURPOSE_EN = ['Visiting family', 'Renovation', 'Food delivery', 'Viewing', 'Moving', 'Tutor', 'Home care', 'Plumber', 'Delivery'];

/** 手機版訪客紀錄：卡片清單，值多半沒有標籤。 */
function visitorCardsPhone(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const a = phoneShell(p, p.t('今日訪客', 'Visitors today'), p.zh ? ['首頁', '訪客', '包裹', '我的'] : ['Home', 'Visitors', 'Parcels', 'Me']);
  let y = a.y;
  p.put(p.t('搜尋姓名或戶號', 'Search name or unit'), a.x, y, 13, 'placeholder', { maxW: a.w });
  y += 34;
  while (y + 96 < a.y + a.h) {
    const pi = r.int(0, PURPOSE_ZH.length - 1);
    const delivery = pi === 2 && r.chance(0.6);
    if (delivery) p.put(p.t('外送員', 'Courier'), a.x + 10, y, 15, 'text');
    else p.put(r.chance(0.85) ? fakeName(r) : enName(r, 0), a.x + 10, y, 15, 'pii_value', { maxW: a.w - 90 });
    p.putR(hhmm(r, 7, 22), a.x + a.w - 10, y + 2, 12, 'text');
    p.put(unitCode(r, uf), a.x + 10, y + 26, 13, 'account', { maxW: 110 });
    p.put(p.t(PURPOSE_ZH[pi] as string, PURPOSE_EN[pi] as string), a.x + 130, y + 26, 13, 'text', { maxW: a.w - 140 });
    p.put(r.chance(0.6) ? fakeMobile(r) : maskedPhone(r), a.x + 10, y + 48, 13, 'phone', { maxW: a.w - 110 });
    if (!delivery) p.putR(`V-${String(r.int(1, 60)).padStart(3, '0')}`, a.x + a.w - 10, y + 48, 12, 'account');
    if (!delivery && r.chance(0.5)) p.put(twIdMasked(r), a.x + 10, y + 70, 12, 'id_number');
    else p.put(r.chance(0.5) ? p.t('在場', 'On site') : p.t(`離開 ${hhmm(r, 8, 23)}`, `Left ${hhmm(r, 8, 23)}`), a.x + 10, y + 70, 12, 'text');
    y += 104;
  }
}

function visitorLog(p: Page): void {
  if (p.device === 'phone') {
    visitorCardsPhone(p);
    return;
  }
  const r = p.r;
  const uf = r.int(0, 4);
  const comm = commName(p);
  const a = p.device === 'desktop'
    ? desktopShell(p, r.pick(SYS_COMMUNITY), MENU_COMMUNITY, 3, p.t('訪客登記紀錄', 'Visitor log'))
    : tabletBar(p, comm, p.t('訪客登記紀錄', 'Visitor log'));
  let y = a.y;
  const header = r.chance(0.75);
  if (header) {
    p.put(p.t(`今日 12/${pad2(r.int(1, 28))}（${r.pick(['一', '二', '三', '四', '五', '六', '日'])}）`, `Today, Dec ${r.int(1, 28)}`), a.x, y, 14, 'text');
    p.put(p.t(`在場 ${r.int(0, 25)} 人 · 今日 ${r.int(20, 140)} 人次`, `${r.int(0, 25)} on site · ${r.int(20, 140)} today`), a.x + 230, y, 13, 'text');
    p.putR(p.t('+ 新增訪客', '+ New visitor'), a.x + a.w - 4, y, 13, 'text');
    y += 40;
  }
  const cols: Col[] = [
    { h: p.t('進入', 'In'), w: 64 },
    { h: p.t('訪客', 'Visitor'), w: 120 },
    { h: p.t('證件', 'ID'), w: 140 },
    { h: p.t('電話', 'Phone'), w: 172 },
    { h: p.t('拜訪戶', 'Unit'), w: 100 },
    { h: p.t('事由', 'Purpose'), w: 120 },
    { h: p.t('訪客證', 'Badge'), w: 80 },
    { h: p.t('離開', 'Out'), w: 64 },
    { h: p.t('值班', 'Guard'), w: 90 },
  ];
  const rowH = r.pick([34, 38]);
  const n = rowsFit(y, a.y + a.h - 10, rowH, header);
  const guard = staffName(r);
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    const pi = r.int(0, PURPOSE_ZH.length - 1);
    const delivery = pi === 2 && r.chance(0.6);
    const idv = r.pick([0, 0, 0, 1, 2]);
    rows.push([
      hhmm(r, 7, 22),
      delivery ? p.t('外送員', 'Courier') : c(r.chance(0.85) ? fakeName(r) : enName(r, 0), 'pii_value'),
      delivery ? '—' : c(idv === 0 ? twIdMasked(r) : idv === 1 ? passportMasked(r) : fakeTwId(r), 'id_number'),
      c(r.chance(0.6) ? fakeMobile(r) : maskedPhone(r), 'phone'),
      c(unitCode(r, uf), 'account'),
      p.t(PURPOSE_ZH[pi] as string, PURPOSE_EN[pi] as string),
      delivery ? '—' : c(`V-${String(r.int(1, 60)).padStart(3, '0')}`, 'account'),
      r.chance(0.6) ? hhmm(r, 8, 23) : p.t('在場', 'On site'),
      c(r.chance(0.7) ? guard : staffName(r), 'pii_value'),
    ]);
  }
  table(p, a.x, y, cols, rows, { font: p.device === 'desktop' ? 13 : 14, rowH, header, hFont: 12 });
}

// ---------------------------------------------------------------- 訪客登記表（個資填寫頁）
function visitorForm(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const comm = commName(p);
  p.isPiiForm = true;
  const a = p.device === 'phone' ? phoneShell(p, p.t('訪客登記', 'Visitor sign-in'), null) : tabletBar(p, comm, p.t('訪客登記', 'Visitor sign-in'));
  const twoCol = a.w > 700;
  const colW = twoCol ? Math.floor((a.w - 40) / 2) : a.w;
  const f = p.device === 'phone' ? 14 : 15;
  const fill = r.next();
  const val = (v: string): string | null => (r.next() < 0.25 + fill * 0.7 ? v : null);
  const idType = r.int(0, 2);
  const fields: [string, string | null, string][] = [
    [p.t('訪客姓名', 'Visitor name'), val(r.chance(0.85) ? fakeName(r) : enName(r, 0)), p.t('請輸入姓名', 'Full name')],
    [p.t('證件類型', 'ID type'), val(p.t(['身分證', '居留證', '護照'][idType] as string, ['National ID', 'ARC', 'Passport'][idType] as string)), p.t('請選擇', 'Select')],
    [p.t('證件號碼', 'ID number'), val(idType === 2 ? passport(r) : fakeTwId(r)), p.t('例：A123456789', 'e.g. A123456789')],
    [p.t('手機', 'Mobile'), val(fakeMobile(r)), p.t('09xx-xxx-xxx', '09xx-xxx-xxx')],
    [p.t('拜訪戶號', 'Unit'), val(unitCode(r, uf)), p.t('例：A12-3', 'e.g. A12-3')],
    [p.t('受訪住戶', 'Host resident'), val(r.chance(0.5) ? fakeName(r) : honorific(r)), p.t('住戶姓名', 'Resident name')],
    [p.t('來訪事由', 'Purpose'), val(p.t(r.pick(PURPOSE_ZH), r.pick(PURPOSE_EN))), p.t('請選擇', 'Select')],
    [p.t('同行人數', 'Party size'), val(String(r.int(1, 5))), '1'],
    [p.t('車牌（如有）', 'Plate (if any)'), val(plate(r)), p.t('例：ABC-1234', 'e.g. ABC-1234')],
    [p.t('訪客證號', 'Badge no.'), val(`V-${String(r.int(1, 60)).padStart(3, '0')}`), p.t('發放時填寫', 'Fill on issue')],
    [p.t('預計離開', 'Expected out'), val(hhmm(r, 9, 22)), 'HH:MM'],
  ];
  let y = a.y + 4;
  p.put(p.t(`${comm} 管理中心 · 訪客請於櫃台出示證件`, `${comm} lobby · please show photo ID`), a.x, y, 13, 'text', { maxW: a.w });
  y += 34;
  let col = 0;
  let yL = y;
  let yR = y;
  for (const [lab, v, ph] of fields) {
    const x = twoCol && col === 1 ? a.x + colW + 40 : a.x;
    const cy = twoCol && col === 1 ? yR : yL;
    if (cy > a.y + a.h - 150) break;
    const ny = field(p, x, cy, colW, lab, v, 'input_value', { font: f, ph, req: r.chance(0.3) });
    if (twoCol && col === 1) yR = ny;
    else yL = ny;
    if (twoCol) col = 1 - col;
  }
  y = Math.max(yL, yR);
  if (y < a.y + a.h - 130) {
    const note = val(p.t(`幫${r.pick(['A', 'B', 'C'])}棟住戶搬運家具，約兩小時`, 'Helping move furniture, ~2 hours'));
    y = field(p, a.x, y, a.w, p.t('備註', 'Notes'), note, 'input_value', { font: f, ph: p.t('選填', 'Optional'), lines: 2 });
  }
  if (y < a.y + a.h - 90) {
    y = p.para([T(p.tc('依個人資料保護法，本社區蒐集訪客資料僅供門禁安全管理之用，保存 30 日後刪除。', 'Visitor data is collected for building security only and deleted after 30 days.'))], a.x, y, 12, a.w, { lineH: 18 });
  }
  const by = Math.min(a.y + a.h - 40, Math.max(y + 12, a.y + a.h - 60));
  p.put(p.t('取消', 'Cancel'), a.x + 10, by, 15, 'text');
  p.putR(p.t('登記並列印訪客證', 'Sign in & print badge'), a.x + a.w - 10, by, 15, 'text');
}

// ---------------------------------------------------------------- 包裹收發列表
/** 手機版待領包裹：卡片清單。 */
function parcelCardsPhone(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const a = phoneShell(p, p.t(`待領包裹 (${r.int(10, 160)})`, `Waiting parcels (${r.int(10, 160)})`), p.zh ? ['首頁', '訪客', '包裹', '我的'] : ['Home', 'Visitors', 'Parcels', 'Me']);
  let y = a.y;
  p.put(p.t('掃描條碼', 'Scan barcode'), a.x, y, 13, 'placeholder');
  y += 34;
  const dots = r.chance(0.4);
  while (y + 82 < a.y + a.h) {
    p.put(unitCode(r, uf), a.x + 10, y, 15, 'account', { maxW: 120 });
    p.put(r.chance(0.8) ? fakeName(r) : honorific(r), a.x + 140, y, 15, 'pii_value', { maxW: a.w - 220 });
    p.putR(`${String.fromCharCode(65 + r.int(0, 5))}-${r.int(1, 12)}`, a.x + a.w - 10, y + 2, 12, 'text');
    p.put(r.pick(CARRIERS), a.x + 10, y + 26, 12, 'text', { maxW: 110 });
    p.put(tracking(r), a.x + 130, y + 26, 12, 'text', { maxW: a.w - 140 });
    p.put(`${date(r, 1, 12)} ${hhmm(r, 8, 21)}`, a.x + 10, y + 48, 12, 'text');
    if (r.chance(0.7)) p.putR(dots ? '●●●●●●' : pickupCode(r), a.x + a.w - 10, y + 46, 14, 'password');
    else p.putR(p.t('已通知', 'Notified'), a.x + a.w - 10, y + 48, 12, 'text');
    y += 90;
  }
}

function parcelList(p: Page): void {
  if (p.device === 'phone') {
    parcelCardsPhone(p);
    return;
  }
  const r = p.r;
  const uf = r.int(0, 4);
  const comm = commName(p);
  const a = p.device === 'desktop'
    ? desktopShell(p, r.pick(SYS_COMMUNITY), MENU_COMMUNITY, 4, p.t('包裹收發', 'Parcels'))
    : tabletBar(p, comm, p.t('包裹收發', 'Parcels'));
  let y = a.y;
  const header = r.chance(0.7);
  if (header) {
    const tabs = p.zh ? [`待領取 (${r.int(10, 160)})`, `今日到件 (${r.int(5, 80)})`, '已領取', '退件'] : [`Waiting (${r.int(10, 160)})`, `Today (${r.int(5, 80)})`, 'Picked up', 'Returned'];
    let tx = a.x;
    for (const t of tabs) {
      const b = p.put(t, tx, y, 14, 'text');
      tx += (b?.rect.w ?? 60) + 28;
    }
    p.putR(p.t('掃描條碼或輸入追蹤號碼', 'Scan barcode / tracking #'), a.x + a.w - 4, y, 13, 'placeholder');
    y += 42;
  }
  const dots = r.chance(0.4);
  const cols: Col[] = [
    { h: p.t('編號', 'No.'), w: 76 },
    { h: p.t('到件', 'Arrived'), w: 100 },
    { h: p.t('物流', 'Carrier'), w: 110 },
    { h: p.t('追蹤號碼', 'Tracking'), w: 150 },
    { h: p.t('收件戶', 'Unit'), w: 96 },
    { h: p.t('收件人', 'Recipient'), w: 110 },
    { h: p.t('件數', 'Qty'), w: 70 },
    { h: p.t('儲位', 'Shelf'), w: 70 },
    { h: p.t('取件碼', 'Pickup code'), w: 100 },
    { h: p.t('代收', 'COD'), w: 80, r: true },
    { h: p.t('狀態', 'Status'), w: 90 },
  ];
  const rowH = r.pick([34, 38]);
  const n = rowsFit(y, a.y + a.h - 10, rowH, header);
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    const picked = r.chance(0.25);
    rows.push([
      `P${r.digits(5)}`,
      `${date(r, 1, 12, r.int(1, 15))} ${hhmm(r, 8, 21)}`,
      r.pick(CARRIERS),
      tracking(r),
      c(unitCode(r, uf), 'account'),
      c(r.chance(0.8) ? fakeName(r) : r.chance(0.5) ? honorific(r) : enName(r, 0), 'pii_value'),
      `${r.int(1, 3)} / ${sizeTag(r, p.zh)}`,
      `${String.fromCharCode(65 + r.int(0, 5))}-${r.int(1, 12)}`,
      picked ? '—' : c(dots ? '●●●●●●' : pickupCode(r), 'password'),
      r.chance(0.15) ? c(withCommas(r.int(1, 60) * 50), 'other_amount') : '',
      picked ? p.t('已領取', 'Picked up') : p.t(r.pick(['待領取', '待領取', '已通知', '逾期 7 天']), r.pick(['Waiting', 'Waiting', 'Notified', 'Overdue 7d'])),
    ]);
  }
  table(p, a.x, y, cols, rows, { font: 13, rowH, header, hFont: 12 });
}

// ---------------------------------------------------------------- 交接班
function guardHandover(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const comm = commName(p);
  const a = p.device === 'phone' ? phoneShell(p, p.t('交接班紀錄', 'Shift handover'), p.zh ? ['首頁', '巡邏', '交接', '我的'] : ['Home', 'Patrol', 'Handover', 'Me']) : tabletBar(p, comm, p.t('交接班紀錄', 'Shift handover'));
  const f = p.device === 'phone' ? 13 : 14;
  let y = a.y;
  const shifts = p.zh ? ['夜班 → 早班', '早班 → 中班', '中班 → 夜班'] : ['Night → Day', 'Day → Swing', 'Swing → Night'];
  p.put(`${date(r, 0, 12)} ${r.pick(shifts)}`, a.x, y, f + 1, 'text', { maxW: a.w });
  y += 30;
  if (r.chance(0.6)) {
    y = kv(p, a.x, y, 70, a.w - 80, p.t('交班', 'From'), staffName(r, p.lang === 'en'), 'pii_value', f, 26);
    y = kv(p, a.x, y, 70, a.w - 80, p.t('接班', 'To'), staffName(r, p.lang === 'en'), 'pii_value', f, 30);
  } else {
    y = p.sent([T(p.tc('交班 ', 'From ')), V(staffName(r, p.lang === 'en'), 'pii_value'), T(p.tc(' → 接班 ', ' → to ')), V(staffName(r, p.lang === 'en'), 'pii_value')], a.x, y, f, a.w) + 6;
  }
  p.put(p.t('交接事項', 'Notes for next shift'), a.x, y, f, 'label');
  y += 26;
  const items: import('./core.js').Seg[][] = [];
  const pool = [
    () => [T(`${hhmm(r, 0, 6)} `), V(unitCode(r, uf), 'account'), T(p.tc(' 住戶反映樓上噪音，已電話勸導', ' reported noise upstairs, called neighbour'))],
    () => [T(`${hhmm(r, 0, 6)} `), T(p.tc('外送員機車 ', 'Courier scooter ')), V(plate(r), 'pii_value'), T(p.tc(' 違停車道，已請離開', ' blocked ramp, asked to move'))],
    () => [T(p.tc('B2 車道鐵捲門感應器異常，已報修 ', 'B2 ramp door sensor faulty, ticket ')), T(`WO-2026-${r.digits(4)}`)],
    () => [T(p.tc('代收 ', 'Holding ')), T(`${r.int(2, 30)}`), T(p.tc(' 件包裹，其中冷藏 ', ' parcels, chilled ')), T(`${r.int(0, 4)}`), T(p.tc(' 件', ''))],
    () => [V(honorific(r), 'pii_value'), T(p.tc('（', ' (')), V(unitCode(r, uf), 'account'), T(p.tc('）明早 9 點搬家，請預留貨梯', ') moving 9am tomorrow, reserve freight lift'))],
    () => [T(p.tc('頂樓門鑰匙 K-07 借給水電師傅 ', 'Roof key K-07 lent to plumber ')), V(fakeName(r), 'pii_value'), T(p.tc('，尚未歸還', ', not returned'))],
    () => [T(p.tc('訪客 ', 'Visitor ')), V(fakeName(r), 'pii_value'), T(p.tc(' 留下手機 ', ' left number ')), V(fakeMobile(r), 'phone'), T(p.tc(' 等住戶回電', ' for callback'))],
    () => [T(p.tc('消防受信總機 03:12 誤報一次，已復歸', 'Fire panel false alarm 03:12, reset'))],
    () => [T(p.tc('垃圾車 19:30 到站，資源回收改週四', 'Garbage truck 19:30; recycling moved to Thu'))],
    () => [V(unitCode(r, uf), 'account'), T(p.tc(' 住戶 ', ' resident ')), V(fakeName(r), 'pii_value'), T(p.tc(' 跌倒送醫，家屬已到', ' fell, taken to hospital, family on site'))],
  ];
  for (let i = 0, m = r.int(4, 7); i < m; i++) items.push(r.pick(pool)());
  for (const it of items) {
    if (y > a.y + a.h - 120) break;
    p.put('•', a.x, y, f, 'text');
    y = p.para(it, a.x + 16, y, f, a.w - 20, { lineH: Math.round(f * 1.45), maxLines: p.device === 'phone' ? 3 : 2 }) + 6;
  }
  y += 6;
  if (y < a.y + a.h - 110) {
    p.put(p.t('鑰匙借出', 'Keys out'), a.x, y, f, 'label');
    y += 26;
    const cols: Col[] = p.device === 'phone'
      ? [{ h: p.t('鑰匙', 'Key'), w: 96 }, { h: p.t('借用人', 'Borrower'), w: 100 }, { h: p.t('時間', 'Time'), w: 70 }]
      : [{ h: p.t('鑰匙', 'Key'), w: 160 }, { h: p.t('借用人', 'Borrower'), w: 140 }, { h: p.t('戶號', 'Unit'), w: 110 }, { h: p.t('借出', 'Out'), w: 80 }, { h: p.t('歸還', 'Back'), w: 80 }];
    const rows: Cell[][] = [];
    const keys = p.zh ? ['頂樓門 K-07', '機房 K-02', '健身房 K-11', '交誼廳 K-05', '水塔 K-09'] : ['Roof K-07', 'Plant room K-02', 'Gym K-11', 'Lounge K-05', 'Water tank K-09'];
    for (let i = 0; i < 4; i++) {
      const row: Cell[] = [r.pick(keys), c(fakeName(r), 'pii_value')];
      if (p.device !== 'phone') row.push(r.chance(0.6) ? c(unitCode(r, uf), 'account') : p.t('廠商', 'Vendor'));
      row.push(hhmm(r, 8, 22));
      if (p.device !== 'phone') row.push(r.chance(0.5) ? hhmm(r, 9, 23) : '—');
      rows.push(row);
    }
    y = table(p, a.x, y, cols, rows, { font: f - 1, rowH: 28, maxY: a.y + a.h - 40 });
  }
  if (y < a.y + a.h - 30) p.put(p.t('確認交接（簽名）', 'Confirm handover (sign)'), a.x, Math.max(y + 8, a.y + a.h - 30), f, 'text');
}

export const COMMUNITY_LAYOUTS: LayoutDef[] = [
  { name: 'z7_resident_roster', devices: ['desktop'], build: residentRoster },
  { name: 'z7_fee_billing', devices: ['desktop'], build: feeBilling },
  { name: 'z7_visitor_log', devices: ['desktop', 'tablet', 'phone'], build: visitorLog },
  { name: 'z7_visitor_form', devices: ['tablet', 'tablet', 'phone'], build: visitorForm },
  { name: 'z7_parcel_list', devices: ['desktop', 'tablet', 'phone'], build: parcelList },
  { name: 'z7_guard_handover', devices: ['phone', 'tablet'], build: guardHandover },
];
