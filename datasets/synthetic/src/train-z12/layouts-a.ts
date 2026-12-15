/**
 * z12 版型（第一批）：維修廠預約行事曆、工單、進廠檢查表、技師看板、零件庫存、租車預約列表、租約填寫、鎖定畫面。
 */
import { fakeName, fakeMobile, fakeLandline, fakeTwId, fakeAddress, fakeBirthday } from '../fake.js';
import type { Seg } from './lib.js';
import type { TruthKind } from '../schema.js';
import {
  Page, plate, rentalPlate, vin, email, person, honorific, empId, custNo, woNo, resNo, agreementNo, partNo,
  km, money, moneyN, hhmm, dateStr, MODELS, COLORS_ZH, COLORS_EN, COMPLAINTS, SERVICES, PARTS, SHOPS, RENTALS, BRANCHES,
  RENT_CLASS, foreignLicense, passport, maskedCard, maskedId, withCommas, letters, staffShort,
} from './lib.js';

/** 共用頁首：圖示、系統名稱、分店、登入者。回傳內容起始 y。 */
export function header(p: Page, title: string, sub?: string): number {
  const { r, pad } = p;
  const f = p.f + 2;
  p.icon(pad, 12, 26, 26);
  const rightEdge = p.dev === 'phone' ? p.W - pad : p.W - pad - 240;
  const t = p.put(title, pad + 36, 16, f, 'text', {}, Math.min(p.W * 0.4, rightEdge - pad - 36));
  if (sub && t) {
    const sx = pad + 36 + t.rect.w + 16;
    p.put(sub, sx, 18, p.f - 1, 'text', {}, rightEdge - sx - 10);
  }
  if (p.dev !== 'phone') {
    const who = person(r, p.lang);
    const x = p.W - pad - 230;
    p.put(who, x, 18, p.f, 'pii_value', {}, 110);
    if (r.chance(0.5)) p.put(empId(r), x + 120, 18, p.f - 1, 'account', {}, 100);
    else p.put(p.L('登出', 'Sign out'), x + 120, 18, p.f - 1, 'text', {}, 100);
  }
  return 56;
}

export function sidebar(p: Page, y0: number, items: readonly string[]): number {
  let y = y0 + 10;
  for (const it of items) {
    if (!p.fitsY(y, p.f)) break;
    p.put(it, p.pad, y, p.f, 'text', {}, 150);
    y += 34;
  }
  return p.pad + 170;
}

const NAV_SHOP_ZH = ['儀表板', '預約', '工單', '技師看板', '零件庫存', '採購', '估價', '收款', '客戶', '召回', '報表', '設定'];
const NAV_SHOP_EN = ['Dashboard', 'Appointments', 'Work Orders', 'Job Board', 'Parts', 'Purchasing', 'Estimates', 'Payments', 'Customers', 'Recalls', 'Reports', 'Settings'];
export function shopNav(p: Page): readonly string[] {
  return p.lang === 'en' ? NAV_SHOP_EN : p.lang === 'zh' ? NAV_SHOP_ZH : NAV_SHOP_ZH.map((z, i) => (p.r.chance(0.5) ? z : NAV_SHOP_EN[i] ?? z));
}
const NAV_RENT_ZH = ['今日取還車', '預約', '租約', '車輛', '押金', '車損案件', '鑰匙箱', '道路救援', '報表'];
const NAV_RENT_EN = ['Today', 'Reservations', 'Agreements', 'Fleet', 'Deposits', 'Damage claims', 'Key box', 'Roadside', 'Reports'];
export function rentNav(p: Page): readonly string[] {
  return p.lang === 'en' ? NAV_RENT_EN : p.lang === 'zh' ? NAV_RENT_ZH : NAV_RENT_ZH.map((z, i) => (p.r.chance(0.5) ? z : NAV_RENT_EN[i] ?? z));
}

function svc(p: Page): string {
  const s = p.r.pick(SERVICES);
  return p.L(s[0], s[1]);
}
function complaint(p: Page): string {
  const s = p.r.pick(COMPLAINTS);
  return p.L(s[0], s[1]);
}
function color(p: Page): string {
  return p.lang === 'en' ? p.r.pick(COLORS_EN) : p.r.pick(COLORS_ZH);
}

// ---------------- 1. 預約行事曆 ----------------
export function apptCalendar(p: Page): void {
  const { r, pad } = p;
  let y = header(p, p.r.pick(SHOPS), p.L('服務預約', 'Service Calendar'));
  p.put(`${dateStr(r)} ${p.L('（三）', 'Wed')}`, pad, y, p.f + 1, 'text');
  p.put(p.L('日', 'Day'), p.W - pad - 200, y, p.f, 'text');
  p.put(p.L('週', 'Week'), p.W - pad - 150, y, p.f, 'text');
  p.put(p.L('＋新增預約', '+ New'), p.W - pad - 100, y, p.f, 'text');
  y += 34;
  const nCols = p.dev === 'desktop' ? r.int(4, 6) : r.int(3, 4);
  const x0 = pad + 64;
  const colW = Math.floor((p.W - pad - x0) / nCols);
  const colKind = r.chance(0.5) ? 'bay' : 'advisor';
  for (let c = 0; c < nCols; c++) {
    const head = colKind === 'bay' ? p.L(`工位 ${c + 1}`, `Bay ${c + 1}`) : fakeName(r);
    p.put(head, x0 + c * colW + 6, y, p.f, colKind === 'bay' ? 'text' : 'pii_value', {}, colW - 12);
  }
  y += 28;
  const hourH = 64;
  const startH = 8;
  const nHours = Math.min(11, Math.floor((p.H - y - 10) / hourH));
  for (let h = 0; h < nHours; h++) p.put(`${String(startH + h).padStart(2, '0')}:00`, pad, y + h * hourH, p.f - 1, 'text');
  const f = p.f - 1;
  const lh = p.lh(f) + 3;
  for (let c = 0; c < nCols; c++) {
    let h = r.int(0, 1);
    while (h < nHours) {
      if (r.chance(0.3)) { h++; continue; }
      const dur = r.chance(0.35) && h + 1 < nHours ? 2 : 1;
      const bx = x0 + c * colW + 6;
      const by = y + h * hourH + 4;
      const maxW = colW - 14;
      const maxLines = dur === 2 ? 6 : 3;
      const lines: [string, 'text' | 'pii_value' | 'phone', boolean][] = [];
      lines.push([`${String(startH + h).padStart(2, '0')}:${r.pick(['00', '30'])}`, 'text', false]);
      const style = r.int(0, 2);
      if (style === 0) lines.push([`${honorific(r)} ${plate(r)}`, 'pii_value', true]);
      else if (style === 1) { lines.push([fakeName(r), 'pii_value', false]); lines.push([plate(r), 'pii_value', false]); }
      else lines.push([plate(r), 'pii_value', false]);
      lines.push([svc(p), 'text', false]);
      if (dur === 2) {
        if (r.chance(0.6)) lines.push([fakeMobile(r), 'phone', false]);
        lines.push([r.pick(MODELS), 'text', false]);
        if (r.chance(0.5)) lines.push([p.L('代步車', 'Loaner'), 'text', false]);
      }
      let ly = by;
      for (const [txt, kind, inl] of lines.slice(0, maxLines)) {
        p.put(txt, bx, ly, f, kind, inl ? { inline: true } : {}, maxW);
        ly += lh;
      }
      h += dur;
    }
  }
}

// ---------------- 2. 工單 ----------------
export function workOrder(p: Page): void {
  const { r, pad } = p;
  let y = header(p, p.r.pick(SHOPS), p.L('工單', 'Repair Order'));
  const left = p.dev === 'desktop' ? sidebar(p, y, shopNav(p)) : pad;
  const W = p.W - pad - left;
  p.put(`${p.L('工單', 'RO')} ${woNo(r)}`, left, y, p.f + 4, 'text');
  p.put(r.pick([p.L('施工中', 'In progress'), p.L('待料', 'Waiting parts'), p.L('待客戶確認', 'Awaiting approval')]), left + 260, y + 3, p.f, 'text');
  p.put(p.L('列印', 'Print'), p.W - pad - 120, y, p.f, 'text');
  p.put(p.L('結帳', 'Checkout'), p.W - pad - 60, y, p.f, 'text');
  y += 40;
  const inline = r.chance(0.4);
  const c2 = left + Math.floor(W / 2);
  const vx1 = left + 96;
  const vx2 = c2 + 96;
  const f = p.f;
  let yl = p.put(p.L('客戶資料', 'Customer'), left, y, f + 1, 'text') ? y + 28 : y;
  let yr = p.put(p.L('車輛資料', 'Vehicle'), c2, y, f + 1, 'text') ? y + 28 : y;
  const cust: [string, string, Parameters<Page['lv']>[5]][] = [
    [p.L('姓名', 'Name'), person(r, p.lang), 'pii_value'],
    [p.L('電話', 'Phone'), fakeMobile(r), 'phone'],
    [p.L('客戶編號', 'Cust. no.'), custNo(r), 'account'],
  ];
  if (r.chance(0.6)) cust.push(['Email', email(r), 'email']);
  if (r.chance(0.3)) cust.push([p.L('公司電話', 'Office'), `${fakeLandline(r)} ${p.L('分機', 'ext.')} ${r.digits(3)}`, 'phone']);
  for (const [l, v, k] of cust) yl = p.lv(l, v, left, yl, f, k, { inline, vx: inline ? undefined : vx1, maxW: c2 - left - 12 });
  const veh: [string, string, Parameters<Page['lv']>[5]][] = [
    [p.L('車牌', 'Plate'), plate(r), 'pii_value'],
    [p.L('車型', 'Model'), `${r.pick(MODELS)} ${r.int(2014, 2025)}`, 'text'],
    ['VIN', vin(r), 'account'],
    [p.L('進廠里程', 'Odometer'), km(r), 'text'],
    [p.L('顏色', 'Color'), color(p), 'text'],
  ];
  for (const [l, v, k] of veh) yr = p.lv(l, v, c2, yr, f, k, { inline, vx: inline ? undefined : vx2, maxW: p.W - pad - c2 });
  y = Math.max(yl, yr) + 6;
  p.lv(p.L('客訴', 'Concern'), complaint(p), left, y, f, 'text', { vx: vx1, maxW: c2 - left - 12 });
  p.lv(p.L('服務顧問', 'Advisor'), fakeName(r), c2, y, f, 'pii_value', { vx: vx2 });
  y += 26;
  p.lv(p.L('技師', 'Technician'), fakeName(r), left, y, f, 'pii_value', { vx: vx1, maxW: c2 - left - 12 });
  p.lv(p.L('工位', 'Bay'), `${p.L('', 'Bay ')}${r.int(1, 12)}${p.L(' 號工位', '')}`, c2, y, f, 'text', { vx: vx2 });
  y += 36;
  const cols = [left, left + W * 0.32, left + W * 0.52, left + W * 0.66, left + W * 0.74, left + W * 0.87];
  p.row(y, f, cols, [[p.L('項目', 'Item'), 'label'], [p.L('料號', 'Part no.'), 'label'], [p.L('工時', 'Hrs'), 'label'], [p.L('數量', 'Qty'), 'label'], [p.L('單價', 'Price'), 'label'], [p.L('小計', 'Amount'), 'label']]);
  y += 26;
  const n = r.int(3, 8);
  let total = 0;
  for (let i = 0; i < n && p.fitsY(y + 120, f); i++) {
    const isPart = r.chance(0.6);
    const name = isPart ? p.L(r.pick(PARTS)[0], r.pick(PARTS)[1]) : svc(p);
    const qty = isPart ? r.int(1, 4) : 1;
    const price = isPart ? Math.round(r.int(80, 6000) / 10) * 10 : Math.round(r.int(300, 3000) / 10) * 10;
    total += qty * price;
    p.row(y, f, cols, [
      [name, 'text'],
      isPart ? [partNo(r), 'text'] : null,
      isPart ? null : [(r.int(2, 30) / 10).toFixed(1), 'text'],
      [String(qty), 'text'],
      [withCommas(price), 'other_amount'],
      [withCommas(qty * price), 'other_amount'],
    ]);
    y += 26;
  }
  y += 6;
  const tax = Math.round(total * 0.05);
  for (const [l, v] of [[p.L('小計', 'Subtotal'), total], [p.L('營業稅 5%', 'Tax 5%'), tax], [p.L('合計', 'Total'), total + tax]] as const) {
    if (!p.fitsY(y, f)) break;
    p.put(l, left + W * 0.74, y, f, 'label');
    p.put(moneyN(r, v, 'ntd_prefix'), left + W * 0.87, y, f, 'other_amount');
    y += 24;
  }
  if (p.fitsY(y + 20, f)) {
    const ph = fakeMobile(r);
    const segs: Seg[] = r.pick<Seg[]>([
      [p.L('備註：客戶要求完工前先來電 ', 'Note: call customer before finishing '), [ph, 'phone']],
      [p.L('備註：', 'Note: '), [honorific(r), 'pii_value'], p.L(' 下午 5 點後取車，鑰匙放櫃台', ' picks up after 5pm, key at front desk')],
      [p.L('備註：舊件需保留給客戶，後保桿原有刮傷已拍照', 'Note: keep old parts for customer, rear bumper scratch photographed')],
    ]);
    p.note(segs, left, y + 6, f, W, 'text', 3);
  }
}

// ---------------- 3. 進廠檢查表 ----------------
export function checkinInspection(p: Page): void {
  const { r, pad } = p;
  let y = header(p, p.L('進廠檢查表', 'Vehicle Check-in'), p.r.pick(SHOPS));
  const f = p.f;
  p.put(plate(r), pad, y, f + 10, 'pii_value');
  p.put(`${p.L('工單', 'RO')} ${woNo(r)}`, pad + 220, y + 6, f, 'text');
  p.put(`${dateStr(r)} ${hhmm(r)}`, pad + 420, y + 6, f, 'text', {}, 200);
  y += 44;
  const mode = r.int(0, 2);
  if (mode === 0) {
    p.put(`${fakeName(r)}  ${fakeMobile(r)}`, pad, y, f, 'phone', { inline: true });
  } else {
    p.put(fakeName(r), pad, y, f, 'pii_value');
    p.put(r.chance(0.5) ? fakeMobile(r) : `${'09'}**-***-${r.digits(3)}`, pad + 150, y, f, 'phone');
  }
  p.put(r.pick(MODELS), pad + 360, y, f, 'text', {}, 220);
  y += 32;
  const colW = Math.floor((p.W - pad * 2) / (p.dev === 'phone' ? 1 : 2));
  const items: [string, string][] = [
    [p.L('里程', 'Odometer'), km(r)],
    [p.L('油量', 'Fuel'), r.pick(['F', '3/4', '1/2', '1/4', 'E', '62%'])],
    [p.L('前保桿', 'Front bumper'), r.pick([p.L('正常', 'OK'), p.L('刮傷 3cm', 'Scratch 3cm'), p.L('掉漆', 'Paint chip')])],
    [p.L('左前門', 'LF door'), r.pick([p.L('正常', 'OK'), p.L('凹痕', 'Dent')])],
    [p.L('右後門', 'RR door'), r.pick([p.L('正常', 'OK'), p.L('刮痕', 'Scratch')])],
    [p.L('擋風玻璃', 'Windshield'), r.pick([p.L('正常', 'OK'), p.L('飛石裂痕', 'Chip crack')])],
    [p.L('胎紋深度 LF', 'Tread LF'), `${(r.int(18, 80) / 10).toFixed(1)} mm`],
    [p.L('胎紋深度 RF', 'Tread RF'), `${(r.int(18, 80) / 10).toFixed(1)} mm`],
    [p.L('胎壓', 'Tire pressure'), `${r.int(28, 36)} psi`],
    [p.L('電瓶', 'Battery'), `${(r.int(118, 128) / 10).toFixed(1)} V`],
    [p.L('儀表警示燈', 'Warning lights'), r.pick([p.L('無', 'None'), 'ABS', 'TPMS', p.L('引擎', 'Engine')])],
    [p.L('車內物品', 'Belongings'), r.pick([p.L('行車記錄器、兒童座椅', 'Dashcam, child seat'), p.L('無貴重物品', 'No valuables'), p.L('雨傘、ETC 卡夾', 'Umbrella')])],
  ];
  const cols = p.dev === 'phone' ? 1 : 2;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it) continue;
    const c = i % cols;
    const row = Math.floor(i / cols);
    const yy = y + row * 30;
    const x = pad + c * colW;
    if (!p.fitsY(yy, f)) break;
    p.put(it[0], x, yy, f, 'label', {}, 140);
    p.put(it[1], x + 150, yy, f, 'text', {}, colW - 160);
  }
  y += Math.ceil(items.length / cols) * 30 + 10;
  if (p.fitsY(y, f)) {
    p.put(p.L('客戶描述', 'Customer concern'), pad, y, f, 'label');
    y = p.note([complaint(p), p.L('，', ', '), complaint(p)], pad + 150, y, f, p.W - pad * 2 - 150, 'text', 2);
  }
  if (p.fitsY(y, f)) {
    p.put(p.L('預計交車', 'Promised'), pad, y, f, 'label');
    p.put(`${dateStr(r)} ${hhmm(r, 12, 19)}`, pad + 150, y, f, 'text');
    y += 30;
  }
  if (p.fitsY(y + 30, f)) {
    const nm = fakeName(r);
    if (r.chance(0.5)) p.put(`${p.L('客戶簽名', 'Signed')}：${nm}`, pad, y + 10, f + 2, 'pii_value', { inline: true });
    else {
      const lb = p.put(p.L('客戶簽名', 'Customer signature'), pad, y + 10, f, 'label');
      p.put(nm, pad + (lb ? lb.rect.w : 0) + 20, y + 6, f + 6, 'pii_value', {}, 260);
    }
    if (p.dev !== 'phone') p.put(`${p.L('接車', 'Received by')} ${staffShort(r)}`, p.W - pad - 200, y + 10, f, 'pii_value', { inline: true });
  }
}

// ---------------- 4. 技師看板 ----------------
export function jobBoard(p: Page): void {
  const { r, pad } = p;
  let y = header(p, p.L('技師看板', 'Shop Floor Board'), r.pick(SHOPS));
  const stages = [p.L('待修', 'Queued'), p.L('施工中', 'In progress'), p.L('待料', 'Parts hold'), p.L('品檢', 'QC'), p.L('完工待取', 'Ready')];
  const nCol = p.dev === 'phone' ? 2 : stages.length;
  const colW = Math.floor((p.W - pad * 2) / nCol);
  const f = p.f - 1;
  for (let c = 0; c < nCol; c++) p.put(`${stages[c] ?? ''} (${r.int(1, 7)})`, pad + c * colW, y, p.f + 1, 'text', {}, colW - 10);
  y += 32;
  const cardH = 5 * (p.lh(f) + 3) + 14;
  for (let c = 0; c < nCol; c++) {
    let cy = y;
    const nCards = r.int(2, 6);
    for (let k = 0; k < nCards && cy + cardH < p.H; k++) {
      const x = pad + c * colW + 4;
      const mw = colW - 16;
      const lh = p.lh(f) + 3;
      p.put(`${p.L('工位', 'Bay')} ${r.int(1, 14)}`, x, cy, f, 'text', {}, 70);
      p.put(woNo(r), x + 74, cy, f, 'text', {}, mw - 74);
      p.put(plate(r), x, cy + lh, f + 3, 'pii_value', {}, mw);
      p.put(`${r.pick(MODELS)}`, x, cy + lh * 2 + 3, f, 'text', {}, mw);
      p.put(svc(p), x, cy + lh * 3 + 3, f, 'text', {}, mw);
      if (r.chance(0.7)) {
        const tech = r.chance(0.7) ? fakeName(r) : staffShort(r);
        p.put(tech, x, cy + lh * 4 + 3, f, 'pii_value', {}, 70);
        p.put(r.chance(0.5) ? `${r.int(0, 3)}h ${r.int(1, 59)}m` : `${p.L('交車', 'Due')} ${hhmm(r, 12, 19)}`, x + 76, cy + lh * 4 + 3, f, 'text', {}, mw - 76);
      }
      cy += cardH + 10;
    }
  }
}

// ---------------- 5. 零件庫存 ----------------
export function partsInventory(p: Page): void {
  const { r, pad } = p;
  let y = header(p, p.L('零件庫存', 'Parts Inventory'), r.pick(SHOPS));
  const left = p.dev === 'desktop' && r.chance(0.6) ? sidebar(p, y, shopNav(p)) : pad;
  const W = p.W - pad - left;
  p.put(p.L('搜尋料號或品名…', 'Search part no. or name…'), left, y, p.f, 'placeholder', {}, 300);
  p.put(p.L('只顯示低於安全量', 'Below min only'), left + 330, y, p.f, 'text', {}, 200);
  y += 36;
  const showUser = r.chance(0.5);
  const cols = showUser
    ? [left, left + W * 0.15, left + W * 0.38, left + W * 0.48, left + W * 0.56, left + W * 0.64, left + W * 0.74, left + W * 0.86]
    : [left, left + W * 0.17, left + W * 0.42, left + W * 0.53, left + W * 0.62, left + W * 0.71, left + W * 0.83];
  const f = p.f;
  if (r.chance(0.7)) {
    const heads = [p.L('料號', 'Part no.'), p.L('品名', 'Description'), p.L('庫位', 'Bin'), p.L('庫存', 'On hand'), p.L('安全量', 'Min'), p.L('單價', 'Unit cost'), p.L('供應商', 'Supplier')];
    if (showUser) heads.push(p.L('最後異動', 'Last edit'));
    p.row(y, f, cols, heads.map((h) => [h, 'label'] as const));
    y += 28;
  }
  while (p.fitsY(y, f)) {
    const part = r.pick(PARTS);
    const cells: (readonly [string, 'text' | 'other_amount' | 'pii_value'])[] = [
      [partNo(r), 'text'],
      [p.L(part[0], part[1]), 'text'],
      [`${letters(r, 1)}-${r.int(1, 12)}-${r.int(1, 6)}`, 'text'],
      [String(r.int(0, 60)), 'text'],
      [String(r.int(2, 10)), 'text'],
      [withCommas(Math.round(r.int(60, 8000) / 10) * 10), 'other_amount'],
      [r.pick(['冠宇汽材', '大通零件', 'NorthParts', '鈞昌輪胎', 'Velta 原廠']), 'text'],
    ];
    if (showUser) cells.push([fakeName(r), 'pii_value']);
    p.row(y, f, cols, cells);
    y += 26;
  }
}

// ---------------- 6. 租車預約列表 ----------------
export function rentalResList(p: Page): void {
  const { r, pad } = p;
  const brand = r.pick(RENTALS);
  const br = r.pick(BRANCHES);
  let y = header(p, brand, p.L(br[0], br[1]));
  const left = p.dev === 'desktop' ? sidebar(p, y, rentNav(p)) : pad;
  const W = p.W - pad - left;
  p.put(p.L('今日取車', "Today's pick-ups"), left, y, p.f + 3, 'text');
  p.put(p.L('搜尋姓名、電話、訂單號', 'Search name, phone, booking'), left + 220, y + 2, p.f, 'placeholder', {}, 320);
  y += 38;
  const f = p.f;
  const cols = p.dev === 'phone'
    ? [left, left + W * 0.45]
    : [left, left + W * 0.13, left + W * 0.26, left + W * 0.4, left + W * 0.5, left + W * 0.62, left + W * 0.74, left + W * 0.88];
  if (p.dev === 'phone') {
    while (p.fitsY(y + 80, f)) {
      p.put(resNo(r), left, y, f, 'text', {}, W * 0.45);
      p.put(hhmm(r), left + W * 0.7, y, f, 'text');
      p.put(person(r, p.lang), left, y + 22, f + 2, 'pii_value', {}, W * 0.5);
      p.put(fakeMobile(r), left + W * 0.5, y + 24, f, 'phone', {}, W * 0.5);
      if (r.chance(0.6)) p.put(`${r.pick(RENT_CLASS)} · ${rentalPlate(r)}`, left, y + 46, f, 'pii_value', { inline: true }, W);
      else p.put(`${r.pick(RENT_CLASS)} · ${p.L('未排車', 'Unassigned')}`, left, y + 46, f, 'text', {}, W);
      y += 84;
    }
    return;
  }
  const hasHead = r.chance(0.7);
  if (hasHead) {
    p.row(y, f, cols, [p.L('訂單', 'Booking'), p.L('承租人', 'Renter'), p.L('電話', 'Phone'), p.L('取車', 'Pick-up'), p.L('車種', 'Class'), p.L('車牌', 'Plate'), p.L('金額', 'Total'), p.L('狀態', 'Status')].map((h) => [h, 'label'] as const));
    y += 28;
  }
  // 35%：底部彈出「取車確認」面板，表格只畫到面板上方
  const sheet = r.chance(0.35);
  const sheetTop = p.H - 250;
  while (p.fitsY(y, f) && (!sheet || y + 30 < sheetTop)) {
    const assigned = r.chance(0.65);
    p.row(y, f, cols, [
      [resNo(r), 'text'],
      [person(r, p.lang), 'pii_value'],
      [r.chance(0.8) ? fakeMobile(r) : `+81 90-${r.digits(4)}-${r.digits(4)}`, 'phone'],
      [hhmm(r), 'text'],
      [r.pick(RENT_CLASS), 'text'],
      assigned ? [rentalPlate(r), 'pii_value'] : ['—', 'text'],
      [money(r, 1800, 24000, 'plain'), 'other_amount'],
      [r.pick([p.L('待取車', 'Pending'), p.L('已報到', 'Checked in'), p.L('已取車', 'Out'), p.L('未付款', 'Unpaid')]), 'text'],
    ]);
    y += 28;
  }
  if (!sheet) return;
  const sx = left + W * 0.2;
  const sw = W * 0.6;
  let sy = sheetTop + 14;
  p.put(p.L('取車確認', 'Confirm pick-up'), sx, sy, f + 3, 'text', {}, sw * 0.6);
  p.put('✕', sx + sw - 20, sy, f + 1, 'text');
  sy += 34;
  const c2 = sx + sw / 2;
  p.lv(p.L('承租人', 'Renter'), person(r, p.lang), sx, sy, f, 'pii_value', { vx: sx + 100, maxW: sw / 2 - 10 });
  p.lv(p.L('車牌', 'Plate'), rentalPlate(r), c2, sy, f, 'pii_value', { vx: c2 + 90, maxW: sw / 2 });
  sy += 28;
  p.lv(p.L('取車驗證碼', 'Pick-up code'), r.digits(6), sx, sy, f, 'password', { vx: sx + 100, maxW: sw / 2 - 10 });
  p.lv(p.L('預授權', 'Pre-auth'), moneyN(r, r.pick([5000, 10000, 15000]), 'ntd_prefix'), c2, sy, f, 'other_amount', { vx: c2 + 90, maxW: sw / 2 });
  sy += 28;
  p.lv(p.L('付款卡', 'Card'), maskedCard(r), sx, sy, f, 'card', { vx: sx + 100, maxW: sw / 2 - 10 });
  p.lv(p.L('還車', 'Return'), `${dateStr(r)} ${hhmm(r)}`, c2, sy, f, 'text', { vx: c2 + 90, maxW: sw / 2 });
  sy += 40;
  p.put(p.L('取消', 'Cancel'), sx, sy, f, 'text');
  p.put(p.L('確認交車', 'Hand over keys'), sx + sw - 140, sy, f, 'text');
}

// ---------------- 7. 租約填寫（個資填寫頁） ----------------
export function rentalAgreementForm(p: Page): void {
  const { r, pad } = p;
  // 40% 為唯讀的租約明細頁（不是個資填寫頁，值依自己的類別標）
  const view = r.chance(0.4);
  p.isPiiForm = !view;
  let y = header(p, view ? p.L('租約明細', 'Rental Agreement') : p.L('新增租約', 'New Rental Agreement'), r.pick(RENTALS));
  const f = p.f;
  p.put(`${p.L('租約編號', 'Agreement')} ${agreementNo(r)}`, pad, y, f, 'text');
  p.put(`${p.L('預約', 'Booking')} ${resNo(r)}`, pad + 300, y, f, 'text');
  y += 34;
  const foreign = r.chance(0.35);
  const fields: [string, string, string, TruthKind?][] = [
    [p.L('承租人姓名', 'Renter name'), foreign ? nameEn(r) : fakeName(r), p.L('請輸入姓名', 'Full name'), 'pii_value'],
    [foreign ? p.L('護照號碼', 'Passport no.') : p.L('身分證字號', 'National ID'), foreign ? passport(r) : fakeTwId(r), p.L('請輸入證號', 'ID number'), 'id_number'],
    [p.L('駕照號碼', 'Licence no.'), foreign ? foreignLicense(r) : fakeTwId(r), p.L('請輸入駕照號碼', 'Licence number'), 'id_number'],
    [p.L('出生日期', 'Date of birth'), fakeBirthday(r), p.L('例：1990/01/31', 'e.g. 1990-01-31'), 'pii_value'],
    [p.L('手機', 'Mobile'), foreign ? `+${r.pick(['81', '852', '1', '65'])} ${r.digits(3)}-${r.digits(4)}-${r.digits(4)}` : fakeMobile(r), p.L('例：0912-345-678', 'e.g. +886 912 345 678'), 'phone'],
    ['Email', email(r), p.L('選填', 'Optional'), 'email'],
    [p.L('通訊地址', 'Address'), foreign ? `${r.int(1, 99)} ${r.pick(['Maple Ave', 'Harbor Rd', 'Sakura-dori', 'Elm St'])}, ${r.pick(['Springfield', 'Osaka', 'Kowloon', 'Lyon'])}` : fakeAddress(r), p.L('請輸入地址', 'Street, city'), 'pii_value'],
    [p.L('緊急聯絡人', 'Emergency contact'), `${fakeName(r)} ${fakeMobile(r)}`, p.L('姓名與電話', 'Name & phone'), 'phone'],
    [p.L('取車日期', 'Pick-up'), `${dateStr(r)} ${hhmm(r)}`, 'YYYY/MM/DD'],
    [p.L('還車日期', 'Return'), `${dateStr(r)} ${hhmm(r)}`, 'YYYY/MM/DD'],
    [p.L('還車據點', 'Return branch'), p.L(r.pick(BRANCHES)[0], r.pick(BRANCHES)[1]), p.L('請選擇', 'Select')],
    [p.L('加購', 'Add-ons'), r.pick([p.L('兒童座椅、GPS', 'Child seat, GPS'), p.L('全險', 'Full cover'), p.L('第二駕駛', 'Extra driver')]), p.L('請選擇', 'Select')],
    [p.L('備註', 'Remarks'), r.pick([p.L('航班延誤可能晚到', 'Flight may be late'), p.L('需要收據抬頭', 'Needs company receipt'), p.L('自備 ETC', 'Own toll tag')]), p.L('選填', 'Optional')],
  ];
  const twoCol = p.dev !== 'phone';
  const colW = twoCol ? Math.floor((p.W - pad * 3) / 2) : p.W - pad * 2;
  const rowH = p.lh(f) * 2 + 22;
  for (let i = 0; i < fields.length; i++) {
    const fd = fields[i];
    if (!fd) continue;
    const c = twoCol ? i % 2 : 0;
    const row = twoCol ? Math.floor(i / 2) : i;
    const x = pad + c * (colW + pad);
    const yy = y + row * rowH;
    if (!p.fitsY(yy + p.lh(f) + 4, f)) break;
    p.put(fd[0], x, yy, f - 1, 'label', {}, colW);
    const empty = r.chance(0.15);
    if (view) {
      // 明細頁：日期、據點、加購等是 text（v3.2 第 6 條只用在檢視頁）；緊急聯絡人「姓名＋電話」同框 → phone + inline
      const k: TruthKind = fd[3] ?? 'text';
      let v = fd[1];
      if (k === 'id_number' && r.chance(0.5)) v = maskedId(r, v);
      p.put(empty && k === 'text' ? '—' : v, x + 8, yy + p.lh(f) + 6, f, k, i === 7 ? { inline: true } : {}, colW - 16);
    } else if (empty) p.put(fd[2], x + 8, yy + p.lh(f) + 6, f, 'placeholder', {}, colW - 16);
    else p.put(fd[1], x + 8, yy + p.lh(f) + 6, f, 'input_value', {}, colW - 16);
  }
  const nRows = twoCol ? Math.ceil(fields.length / 2) : fields.length;
  y += nRows * rowH + 8;
  if (p.fitsY(y + 30, f)) {
    p.put(p.L('預估租金', 'Estimated charge'), pad, y, f, 'label');
    p.put(money(r, 2000, 30000, 'ntd_prefix'), pad + 140, y, f + 2, 'other_amount');
    p.put(view ? p.L('列印', 'Print') : p.L('取消', 'Cancel'), p.W - pad - 200, y, f, 'text');
    p.put(view ? p.L('辦理還車', 'Check in') : p.L('下一步：押金', 'Next: deposit'), p.W - pad - 120, y, f, 'text');
  }
}

function nameEn(r: Page['r']): string {
  return person(r, 'en');
}

// ---------------- 8. 鎖定畫面通知 ----------------
export function lockScreen(p: Page): void {
  const { r, pad } = p;
  p.put(`${String(r.int(6, 23)).padStart(2, '0')}:${String(r.int(0, 59)).padStart(2, '0')}`, p.W / 2 - 70, 90, 56, 'text');
  p.put(p.L(`12月${r.int(1, 28)}日 星期${r.pick(['一', '二', '三', '四', '五', '六', '日'])}`, `${r.pick(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])}, Dec ${r.int(1, 28)}`), p.W / 2 - 70, 170, 16, 'text');
  let y = 230;
  const f = 14;
  const w = p.W - pad * 2 - 24;
  const n = r.int(3, 6);
  for (let i = 0; i < n && y < p.H - 140; i++) {
    const kind = r.int(0, 6);
    const app = r.pick(['順輪 DMS', 'Roadway Ops', 'TalkUp', 'Messages', 'Mail', '安行租車櫃台', 'ShopTalk', 'Calendar']);
    p.icon(pad + 12, y + 12, 20, 20);
    p.put(app, pad + 40, y + 13, 12, 'notification_meta', { optional: true }, 160);
    p.put(r.pick([p.L('現在', 'now'), `${r.int(2, 59)}${p.L(' 分鐘前', 'm ago')}`, hhmm(r)]), p.W - pad - 80, y + 13, 12, 'notification_meta', { optional: true }, 70);
    let ty = y + 36;
    const tx = pad + 12;
    let title: Seg[];
    let body: Seg[];
    if (kind === 0) {
      title = [p.L('新預約', 'New booking')];
      body = [p.L('明天 ', 'Tomorrow '), hhmm(r), ' ', [honorific(r), 'pii_value'], ' ', [plate(r), 'pii_value'], ' ', p.L('定期保養', 'service')];
    } else if (kind === 1) {
      title = [[fakeName(r), 'pii_value']];
      body = [p.L('客戶說鑰匙放櫃台，回電 ', 'Customer left key at desk, call back '), [fakeMobile(r), 'phone']];
    } else if (kind === 2) {
      title = [p.L('取車驗證碼', 'Pick-up code')];
      body = [p.L('訂單 ', 'Booking '), resNo(r), p.L(' 取車驗證碼 ', ' pick-up code '), [r.digits(6), 'password'], p.L('，10 分鐘內有效', ', valid 10 min')];
    } else if (kind === 3) {
      title = [p.L('DMS 登入', 'DMS sign-in')];
      body = [p.L('您的驗證碼是 ', 'Your verification code is '), [r.digits(6), 'password']];
    } else if (kind === 4) {
      title = [p.L('零件到貨', 'Parts arrived')];
      body = [partNo(r), ' ', p.L(r.pick(PARTS)[0], r.pick(PARTS)[1]), ` ×${r.int(1, 8)} `, p.L('已入庫', 'received')];
    } else if (kind === 5) {
      title = [p.L('預授權成功', 'Pre-auth approved')];
      body = [moneyN(r, r.pick([5000, 10000, 15000, 20000]), 'ntd_prefix'), p.L(' 卡號 ', ' card '), [`•••• ${r.digits(4)}`, 'card']];
    } else {
      title = [p.L('道路救援', 'Roadside')];
      body = [[plate(r), 'pii_value'], p.L(' 國道 3 號 南下 ', ' Fwy 3 southbound '), `${r.int(10, 360)}K`, p.L(' 爆胎，拖吊中', ' flat tire, towing')];
    }
    ty = p.note(title, tx, ty, f + 1, w, 'notification_text', 1) - 4;
    ty = p.note(body, tx, ty, f, w, 'notification_text', 3);
    y = ty + 14;
  }
}

export { fakeName };
