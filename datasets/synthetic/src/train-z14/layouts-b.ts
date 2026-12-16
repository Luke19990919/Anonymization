/**
 * z14 版型 B：到府檢測表、安裝行事曆、零件申領、車上庫存、維修報價單、電子發票、收款紀錄、客戶檔案、
 * 改址彈窗（個資填寫頁）、保養合約清單。
 */
import { type Rng, fakeMobile, fakeLandline, fakeMaskedCard, withCommas } from '../fake.js';
import type { Scene } from '../schema.js';
import {
  ACCESS_NOTES, BRANDS, type Cell, DESKTOPS, DISTRICTS, HEALTH_NOTES, ORGS, PHONES, Page, TABLETS, WORK_NOTES, cl,
  contractNo, custName, customerNo, desktopTop, doorCode, email, empId, fault, formField, hm, homeAddress, honor, imei, invoiceNo,
  kvList, letters, lv, md, roleEmail, model, money, ntd, para, partNo, phone, phoneStatus, pickLang, plate, product, quoteNo, serial,
  sidebar, slot, staffName, status, table, ticketNo, unitNo, ymd,
} from './kit.js';

// ---------- 7. 到府檢測表 ----------
export function inspectionChecklist(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(TABLETS), pickLang(r, 0.55, 0.2));
  const W = p.W;
  p.put(`${hm(r)}`, 20, 10, 13, 'text');
  p.putR(`${r.int(20, 99)}%`, W - 20, 10, 13, 'text');
  p.put(p.L('到府檢測表', 'On-site inspection'), 30, 44, 22, 'text');
  p.putR(ticketNo(r), W - 30, 50, 14, 'text');
  let y = 92;
  const half = Math.floor((W - 60) / 2);
  kvList(p, 30, y, 90, half - 100, [
    [p.L('客戶', 'Customer'), cl(r.chance(0.4) ? honor(p) : custName(p), 'pii_value')],
    [p.L('產品', 'Product'), cl(`${r.pick(BRANDS)} ${product(p)}`, 'text')],
  ], 14, 28);
  kvList(p, 30 + half, y, 90, half - 100, [
    [p.L('型號', 'Model'), cl(model(r), 'text')],
    [p.L('序號', 'S/N'), r.chance(0.85) ? cl(serial(r), 'account') : cl(p.L('未填', 'N/A'), 'text')],
  ], 14, 28);
  y += 70;
  p.put(p.L('檢查項目', 'Checks'), 30, y, 14, 'label');
  p.put(p.L('結果', 'Result'), 30 + Math.round(half * 0.9), y, 14, 'label');
  p.put(p.L('量測值', 'Reading'), 30 + Math.round(half * 1.35), y, 14, 'label');
  y += 30;
  const items: [string, string, () => string][] = [
    [p.L('電源電壓', 'Supply voltage'), 'V', () => `${r.chance(0.6) ? r.int(214, 228) : r.int(106, 118)}.${r.int(0, 9)} V`],
    [p.L('運轉電流', 'Running current'), 'A', () => `${r.int(2, 12)}.${r.int(0, 9)} A`],
    [p.L('冷媒壓力（低壓）', 'Suction pressure'), 'psi', () => `${r.int(110, 150)} psi`],
    [p.L('出風溫度', 'Outlet temp'), '°C', () => `${r.int(8, 16)}.${r.int(0, 9)} °C`],
    [p.L('回風溫度', 'Return temp'), '°C', () => `${r.int(24, 31)}.${r.int(0, 9)} °C`],
    [p.L('排水測試', 'Drain test'), '', () => p.L('順暢', 'OK')],
    [p.L('絕緣阻抗', 'Insulation'), 'MΩ', () => `${r.int(20, 200)} MΩ`],
    [p.L('接地', 'Grounding'), '', () => p.L('有', 'Yes')],
    [p.L('運轉時數', 'Run hours'), 'h', () => `${withCommas(r.int(200, 18000))} h`],
    [p.L('水壓', 'Water pressure'), 'kg', () => `${r.int(1, 4)}.${r.int(0, 9)} kg/cm²`],
    [p.L('噪音', 'Noise'), 'dB', () => `${r.int(38, 62)} dB`],
    [p.L('濾網狀況', 'Filter'), '', () => p.L('髒污，已清洗', 'Dirty, cleaned')],
  ];
  const n = r.int(6, items.length);
  for (const [lab, , val] of items.slice(0, n)) {
    if (y > p.H - 220) break;
    p.cell(`${r.chance(0.85) ? '☑' : '☐'} ${lab}`, 30, y, 14, Math.round(half * 0.85), 'text');
    p.put(r.chance(0.85) ? p.L('正常', 'Pass') : p.L('異常', 'Fail'), 30 + Math.round(half * 0.9), y, 14, 'text');
    p.cell(val(), 30 + Math.round(half * 1.35), y, 14, Math.round(half * 0.6), 'text');
    y += 30;
  }
  y += 14;
  p.put(p.L('技師備註', 'Technician notes'), 30, y, 14, 'label');
  y += 26;
  y = para(p, `${r.pick(WORK_NOTES)}；${r.pick(WORK_NOTES)}`, 30, y, 14, W - 60, 'text', {}, 22, 3);
  if (r.chance(0.3)) y = para(p, r.pick(HEALTH_NOTES), 30, y, 14, W - 60, 'pii_value', {}, 22, 2);
  y += 20;
  if (y + 90 < p.H) {
    const ex = lv(p, p.L('技師', 'Technician'), cl(staffName(p), 'pii_value'), 30, y, 13, 12, 14);
    if (r.chance(0.7)) p.put(empId(r), ex + 16, y, 13, 'account');
    p.put(p.L('客戶簽名', 'Customer signature'), 30 + half, y, 13, 'label');
    p.put(`${ymd(r)} ${hm(r)}`, 30, y + 34, 13, 'text');
  }
  return p.scene('z14_inspection_checklist', false);
}

// ---------- 8. 安裝預約行事曆（週檢視） ----------
export function installCalendar(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(DESKTOPS), pickLang(r, 0.5, 0.25));
  const y0 = desktopTop(p, `${r.pick(ORGS)}｜${p.L('安裝排程', 'Install schedule')}`);
  const W = p.W;
  const d0 = r.int(1, 20);
  p.put(p.L(`12月 ${d0}–${d0 + 5} 日`, `Dec ${d0}–${d0 + 5}`), 24, y0 + 10, 18, 'text');
  p.put(p.L('週', 'Week'), 260, y0 + 14, 13, 'text');
  p.put(p.L('月', 'Month'), 300, y0 + 14, 13, 'text');
  p.put(p.L(`安裝組：${r.pick(['A 組', 'B 組', '外包北辰'])}`, `Crew: ${r.pick(['A', 'B', 'Contractor'])}`), 360, y0 + 14, 13, 'text');
  const tW = 60;
  const days = 6;
  const cw = Math.floor((W - tW - 30) / days);
  const top = y0 + 50;
  const dn = p.lang === 'en' ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] : ['一', '二', '三', '四', '五', '六'];
  for (let d = 0; d < days; d++) p.put(`${dn[d] ?? ''} ${d0 + d}`, tW + 10 + d * cw + 6, top, 13, 'label');
  const gy = top + 30;
  const hourH = Math.floor((p.H - gy - 10) / 11);
  for (let h = 0; h < 11; h++) p.put(`${String(8 + h).padStart(2, '0')}:00`, 14, gy + h * hourH, 11, 'text');
  for (let d = 0; d < days; d++) {
    let free = gy;
    const cx = tW + 10 + d * cw + 6;
    let h = r.int(0, 2);
    while (h < 10) {
      const by = Math.max(free, gy + h * hourH);
      const dur = r.int(1, 3);
      const bh = Math.max(dur * hourH - 6, 52);
      if (by + 52 > p.H - 4) break;
      p.cell(`${String(8 + h).padStart(2, '0')}:00 ${r.pick([p.L('安裝', 'Install'), p.L('移機', 'Relocate'), p.L('拆舊', 'Remove'), p.L('勘查', 'Survey')])}`, cx, by, 11, cw - 14, 'text');
      p.cell(r.chance(0.5) ? custName(p) : honor(p), cx, by + 16, 12, cw - 14, 'pii_value');
      p.cell(`${product(p)}`, cx, by + 33, 11, cw - 14, 'text');
      if (bh >= 68) {
        if (r.chance(0.3)) p.cell(phone(r), cx, by + 49, 11, cw - 14, 'phone');
        else p.cell(r.pick(DISTRICTS), cx, by + 49, 11, cw - 14, 'text');
      }
      free = by + bh + 6;
      h += dur + r.int(0, 2);
    }
  }
  return p.scene('z14_install_calendar', false);
}

// ---------- 9. 零件申領 ----------
export function partsRequisition(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(DESKTOPS), pickLang(r, 0.45, 0.25));
  const y0 = desktopTop(p, `${r.pick(ORGS)}｜${p.L('零件申領', 'Parts requisition')}`, { search: p.L('料號／品名', 'Part no. / name') });
  const side = r.chance(0.5) ? 160 : 0;
  if (side) sidebar(p, [p.L('申領單', 'Requests'), p.L('庫存', 'Stock'), p.L('調撥', 'Transfers'), p.L('退料', 'Returns'), p.L('供應商', 'Vendors')], y0, side);
  const x0 = side + 24;
  p.put(p.L('待核准申領單', 'Pending requests'), x0, y0 + 10, 18, 'text');
  p.put(p.L(`本月領料 ${ntd(money(r, 20000, 260000, 100))}`, `This month ${ntd(money(r, 20000, 260000, 100))}`), x0 + 260, y0 + 14, 13, 'other_amount');
  const header = r.chance(0.7);
  const cols = [
    { h: p.L('申領單號', 'Request'), w: 130 }, { h: p.L('日期', 'Date'), w: 100 }, { h: p.L('料號', 'Part no.'), w: 140 },
    { h: p.L('品名', 'Description'), w: 160 }, { h: p.L('數量', 'Qty'), w: 56 }, { h: p.L('單價', 'Unit'), w: 96 },
    { h: p.L('儲位', 'Bin'), w: 90 }, { h: p.L('申請人', 'Requester'), w: 100 }, { h: p.L('員編', 'Emp ID'), w: 100 },
    { h: p.L('工單', 'Ticket'), w: 140 }, { h: p.L('狀態', 'Status'), w: 90 },
  ];
  const names = [p.L('風扇馬達', 'Fan motor'), p.L('主機板', 'Main PCB'), p.L('排水泵', 'Drain pump'), p.L('門封條', 'Door gasket'), p.L('溫度感測器', 'Temp sensor'), p.L('皮帶', 'Drive belt'), p.L('電容 35µF', 'Capacitor 35µF'), p.L('四通閥', '4-way valve'), p.L('遙控器', 'Remote'), p.L('濾網組', 'Filter kit')];
  const rows: Cell[][] = [];
  for (let i = 0; i < r.int(8, 22); i++) {
    rows.push([
      cl(`RQ${r.digits(7)}`, 'text'), cl(md(r), 'text'), cl(partNo(r), 'text'), cl(r.pick(names), 'text'), cl(String(r.int(1, 6)), 'text'),
      cl(ntd(money(r, 80, 9800), r.pick(['p', 'd', 'n'])), 'other_amount'),
      cl(`${r.pick(['A', 'B', 'C', 'R'])}-${String(r.int(1, 30)).padStart(2, '0')}-${r.int(1, 6)}`, 'text'),
      cl(staffName(p), 'pii_value'), cl(empId(r), 'account'), cl(ticketNo(r), 'text'), cl(r.pick([p.L('待核准', 'Pending'), p.L('已出庫', 'Issued'), p.L('缺貨', 'Backorder')]), 'text'),
    ]);
  }
  table(p, x0, y0 + 52, cols, rows, { f: 13, rowH: 32, header, maxY: p.H - 10 });
  return p.scene('z14_parts_requisition', false);
}

// ---------- 10. 技師車上庫存（手機） ----------
export function vanStock(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(PHONES), pickLang(r, 0.55, 0.2));
  const W = p.W;
  let y = phoneStatus(p);
  p.put(p.L('車上庫存', 'Van stock'), 18, y + 8, 18, 'text');
  y += 44;
  p.put(`VAN-${String(r.int(1, 40)).padStart(2, '0')}`, 18, y, 14, 'text');
  p.put(p.L('車牌', 'Plate'), 120, y, 13, 'label');
  p.put(plate(r), 170, y, 14, 'pii_value');
  y += 26;
  p.cell(`${staffName(p)}`, 18, y, 13, 140, 'pii_value');
  p.put(`${p.L('盤點', 'Counted')} ${md(r)} ${hm(r)}`, 170, y, 12, 'text');
  y += 34;
  const names = [p.L('冷媒 R32', 'R32 refrigerant'), p.L('銅管 2分3分', 'Copper pipe'), p.L('排水管', 'Drain hose'), p.L('電容', 'Capacitor'), p.L('保險絲', 'Fuse'), p.L('濾網', 'Filter'), p.L('壁掛架', 'Wall bracket'), p.L('進水閥', 'Inlet valve'), p.L('溫控器', 'Thermostat'), p.L('膨脹螺絲', 'Anchor bolts')];
  while (y + 46 < p.H - 70) {
    p.cell(r.pick(names), 18, y, 15, W - 110, 'text');
    p.putR(`× ${r.int(0, 24)}`, W - 18, y, 15, 'text');
    p.cell(partNo(r), 18, y + 22, 12, W - 140, 'text');
    if (r.chance(0.25)) p.putR(p.L('低於安全量', 'Low'), W - 18, y + 22, 11, 'text');
    y += 52;
  }
  const fy = p.H - 56;
  p.put(`PDA-${r.digits(4)}`, 18, fy, 11, 'text');
  if (r.chance(0.6)) {
    p.put('IMEI', 110, fy, 11, 'label');
    p.put(imei(r), 145, fy, 11, 'account');
  }
  p.put(p.L('申請補料', 'Request refill'), 18, fy + 24, 14, 'text');
  return p.scene('z14_van_stock', false);
}

// ---------- 11. 維修報價單（文件預覽） ----------
export function repairQuote(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.chance(0.7) ? r.pick(DESKTOPS) : r.pick(TABLETS), pickLang(r, 0.6, 0.2));
  const W = p.W;
  const mx = Math.max(30, Math.round((W - 820) / 2));
  const pw = W - mx * 2;
  p.put(p.L('預覽', 'Preview'), 20, 12, 13, 'text');
  p.putR(p.L('下載 PDF', 'Download PDF'), W - 20, 12, 13, 'text');
  let y = 52;
  const org = r.pick(ORGS);
  p.put(org, mx, y, 20, 'text');
  p.putR(p.L('維修報價單', 'Repair quotation'), mx + pw, y + 2, 18, 'text');
  y += 32;
  p.cell(`${r.pick(['新北市板橋區文化路一段', '桃園市中壢區中正路', '臺中市西屯區文心路三段', '高雄市三民區博愛一路'])}${r.int(10, 400)}號`, mx, y, 12, pw / 2, 'text');
  y += 20;
  p.put(fakeLandline(r), mx, y, 12, 'phone');
  p.put(`0800-${r.digits(3)}-${r.digits(3)}`, mx + 170, y, 12, 'text');
  if (r.chance(0.6)) p.put(roleEmail(r), mx + 300, y, 12, 'email', { optional: true });
  y += 34;
  const half = Math.floor(pw / 2);
  kvList(p, mx, y, 80, half - 90, [
    [p.L('客戶', 'Customer'), cl(custName(p), 'pii_value')],
    [p.L('電話', 'Phone'), cl(phone(r), 'phone')],
    [p.L('地址', 'Address'), cl(homeAddress(r), 'pii_value')],
  ], 13, 24);
  kvList(p, mx + half, y, 90, half - 90, [
    [p.L('報價單號', 'Quote no.'), cl(quoteNo(r), 'text')],
    [p.L('報價日期', 'Date'), cl(ymd(r), 'text')],
    [p.L('有效期限', 'Valid until'), cl(ymd(r), 'text')],
    [p.L('工單', 'Ticket'), cl(ticketNo(r), 'text')],
  ], 13, 24);
  y += 110;
  const items: (Cell | null)[][] = [];
  let sum = 0;
  const parts = [p.L('壓縮機', 'Compressor'), p.L('主機板', 'Main PCB'), p.L('風扇馬達', 'Fan motor'), p.L('排水泵', 'Drain pump'), p.L('冷媒補充', 'Refrigerant'), p.L('門封條', 'Door gasket'), p.L('高壓清洗', 'Deep clean')];
  for (let i = 0; i < r.int(2, 5); i++) {
    const q = r.int(1, 2);
    const u = money(r, 200, 9000, 50);
    sum += q * u;
    items.push([cl(r.pick(parts), 'text'), cl(partNo(r), 'text'), cl(String(q), 'text'), cl(withCommas(u), 'other_amount'), cl(withCommas(q * u), 'other_amount')]);
  }
  const labor = money(r, 600, 2400, 100);
  const visit = r.pick([0, 300, 500, 600]);
  items.push([cl(p.L('工資', 'Labor'), 'text'), null, null, null, cl(withCommas(labor), 'other_amount')]);
  items.push([cl(p.L('到府檢測費', 'Call-out fee'), 'text'), null, null, null, visit ? cl(withCommas(visit), 'other_amount') : cl(p.L('免收', 'Waived'), 'text')]);
  sum += labor + visit;
  const cw = [Math.round(pw * 0.32), Math.round(pw * 0.24), Math.round(pw * 0.1), Math.round(pw * 0.16), Math.round(pw * 0.18)];
  y = table(p, mx, y, [
    { h: p.L('項目', 'Item'), w: cw[0] ?? 100 }, { h: p.L('料號', 'Part no.'), w: cw[1] ?? 100 }, { h: p.L('數量', 'Qty'), w: cw[2] ?? 50 },
    { h: p.L('單價', 'Unit price'), w: cw[3] ?? 80 }, { h: p.L('小計', 'Amount'), w: cw[4] ?? 80 },
  ], items, { f: 13, rowH: 28, header: true });
  y += 10;
  const tax = Math.round(sum * 0.05);
  const rx = mx + pw;
  for (const [lab, v] of [[p.L('未稅合計', 'Subtotal'), sum], [p.L('營業稅 5%', 'Tax 5%'), tax], [p.L('總計', 'Total'), sum + tax]] as const) {
    p.putR(ntd(v), rx, y, 14, 'other_amount');
    p.putR(lab, rx - 150, y, 13, 'label');
    y += 26;
  }
  y += 10;
  p.put(p.L('備註', 'Notes'), mx, y, 13, 'label');
  y = para(p, p.L(`報價 ${r.int(7, 30)} 日內有效；更換零件保固 ${r.pick([3, 6, 12])} 個月。${r.pick(WORK_NOTES)}`, `Valid ${r.int(7, 30)} days. Parts warranty ${r.pick([3, 6, 12])} months.`), mx + 50, y, 12, pw - 60, 'text', {}, 18, 3);
  y += 16;
  if (y + 30 < p.H) {
    lv(p, p.L('技師', 'Technician'), cl(staffName(p), 'pii_value'), mx, y, 12, 10, 13);
    p.put(p.L('客戶同意簽名', 'Customer approval'), mx + half, y, 12, 'label');
  }
  return p.scene('z14_repair_quote', false);
}

// ---------- 12. 電子發票證明聯／收據（手機） ----------
export function invoiceReceipt(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(PHONES), pickLang(r, 0.7, 0.1));
  const W = p.W;
  let y = phoneStatus(p);
  p.put(p.L('收款完成', 'Payment received'), 18, y + 8, 18, 'text');
  y += 46;
  const cx = 30;
  p.put(r.pick(ORGS), cx, y, 15, 'text');
  y += 26;
  p.put(p.L('電子發票證明聯', 'e-Invoice'), cx, y, 16, 'text');
  y += 26;
  p.put(`${2026 - 1911}年${r.pick(['11-12', '09-10'])}月`, cx, y, 14, 'text');
  y += 24;
  p.put(invoiceNo(r).replace('INV-', 'QW-'), cx, y, 18, 'text');
  y += 30;
  p.put(`${ymd(r, '-')} ${hm(r)}:${String(r.int(0, 59)).padStart(2, '0')}`, cx, y, 12, 'text');
  y += 22;
  const rcEnd = lv(p, p.L('隨機碼', 'Random code'), cl(r.digits(4), 'password'), cx, y, 12, 8);
  const total = money(r, 350, 26000);
  lv(p, p.L('總計', 'Total'), cl(withCommas(total), 'other_amount'), rcEnd + 24, y, 12, 8);
  y += 22;
  p.put(`${p.L('賣方', 'Seller')} ${r.digits(8)}`, cx, y, 12, 'text');
  if (r.chance(0.3)) p.put(`${p.L('買方', 'Buyer')} ${r.digits(8)}`, cx + 140, y, 12, 'text');
  y += 30;
  if (r.chance(0.55)) {
    lv(p, p.L('載具', 'Carrier'), cl(`/${letters(r, 3)}${r.digits(1)}${letters(r, 1)}${r.digits(2)}`.slice(0, 8), 'account'), cx, y, 12, 10);
    y += 24;
  }
  y += 6;
  const lines = [p.L('維修工資', 'Labor'), p.L('零件', 'Parts'), p.L('到府費', 'Call-out'), p.L('清洗保養', 'Cleaning')];
  for (let i = 0; i < r.int(2, 4); i++) {
    p.put(lines[i] ?? 'Item', cx, y, 13, 'text');
    p.putR(ntd(money(r, 200, 8000), 'd'), W - 30, y, 13, 'other_amount');
    y += 22;
  }
  y += 12;
  const pm = r.int(0, 2);
  const pmv = pm === 0 ? cl(`${r.pick(['Visa', 'Master', 'JCB'])} ${fakeMaskedCard(r).replace('末四碼 ', '•••• ')}`, 'card') : pm === 1 ? cl(p.L('現金', 'Cash'), 'text') : cl(p.L('行動支付', 'Mobile pay'), 'text');
  lv(p, p.L('付款方式', 'Paid by'), pmv, cx, y, 13, 12);
  y += 22;
  if (pm === 0) {
    lv(p, p.L('授權碼', 'Auth code'), cl(r.digits(6), 'text'), cx, y, 13, 12);
    y += 22;
  }
  lv(p, p.L('收款技師', 'Collected by'), cl(staffName(p), 'pii_value'), cx, y, 13, 12);
  y += 36;
  if (y + 40 < p.H) {
    p.put(p.L('傳送簡訊收據', 'Send SMS receipt'), cx, y, 14, 'text');
    p.put(p.L('完成', 'Done'), W - 80, y, 14, 'text');
  }
  return p.scene('z14_invoice_receipt', false);
}

// ---------- 13. 技師收款紀錄（日結） ----------
export function paymentCollection(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.chance(0.6) ? r.pick(DESKTOPS) : r.pick([TABLETS[1], TABLETS[3]].filter((d): d is NonNullable<typeof d> => !!d)), pickLang(r, 0.55, 0.2));
  const y0 = desktopTop(p, `${r.pick(ORGS)}｜${p.L('收款日結', 'Daily collections')}`);
  const W = p.W;
  p.put(staffName(p), 24, y0 + 10, 18, 'pii_value');
  p.put(empId(r), 150, y0 + 14, 13, 'account');
  p.put(ymd(r), 260, y0 + 14, 13, 'text');
  let y = y0 + 50;
  // 摘要卡
  const cards: [string, Cell][] = [
    [p.L('現金收款', 'Cash collected'), cl(ntd(money(r, 1000, 30000)), 'other_amount')],
    [p.L('刷卡收款', 'Card'), cl(ntd(money(r, 0, 40000)), 'other_amount')],
    [p.L('待繳回現金', 'Cash to return'), cl(ntd(money(r, 1000, 30000)), 'other_amount')],
    [p.L('備用金餘額', 'Float balance'), cl(ntd(money(r, 500, 5000)), 'balance_labeled')],
  ];
  const cw = Math.floor((W - 48) / cards.length);
  cards.forEach(([lab, v], i) => {
    p.cell(lab, 24 + i * cw, y, 13, cw - 16, 'label');
    p.cellC(v, 24 + i * cw, y + 22, 20, cw - 16);
  });
  y += 70;
  const header = r.chance(0.75);
  const cols = [
    { h: p.L('時間', 'Time'), w: 70 }, { h: p.L('工單', 'Ticket'), w: 140 }, { h: p.L('客戶', 'Customer'), w: 110 }, { h: p.L('金額', 'Amount'), w: 110 },
    { h: p.L('方式', 'Method'), w: 190 }, { h: p.L('授權碼', 'Auth'), w: 90 }, { h: p.L('發票', 'Invoice'), w: 140 }, { h: p.L('備註', 'Note'), w: 200 },
  ];
  const rows: (Cell | null)[][] = [];
  for (let i = 0; i < r.int(5, 16); i++) {
    const m = r.int(0, 3);
    let method: Cell;
    let auth: Cell | null = null;
    if (m === 0) method = cl(p.L('現金', 'Cash'), 'text');
    else if (m === 1) {
      method = cl(`${r.pick(['Visa', 'MC', 'JCB'])} ${r.pick(['****', '•••• ', '末四碼 '])}${r.digits(4)}`, 'card');
      auth = cl(r.digits(6), 'text');
    } else if (m === 2) method = cl(p.L(`轉帳 末五碼 ${r.digits(5)}`, `Transfer …${r.digits(5)}`), 'account', { inline: true });
    else method = cl(r.pick(['LINE Pay', '街口支付', 'Apple Pay']), 'text');
    rows.push([
      cl(hm(r), 'text'), cl(ticketNo(r), 'text'), cl(r.chance(0.5) ? honor(p) : custName(p), 'pii_value'), cl(ntd(money(r, 300, 25000), 'd'), 'other_amount'),
      method, auth, cl(invoiceNo(r), 'text'), cl(r.pick([p.L('含舊機回收', 'Incl. haul-away'), p.L('客戶要統編', 'Tax ID invoice'), '—', p.L('保固內免費', 'Warranty'), '']), 'text'),
    ]);
  }
  for (const row of rows) {
    const c7 = row[7];
    if (c7 && !c7.t) row[7] = null;
  }
  table(p, 24, y, cols, rows, { f: 13, rowH: 32, header, maxY: p.H - 10 });
  return p.scene('z14_payment_collection', false);
}

// ---------- 14. 客戶檔案（清單＋右側抽屜） ----------
export function customerProfile(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(DESKTOPS), pickLang(r, 0.5, 0.25));
  const y0 = desktopTop(p, `${r.pick(ORGS)}｜${p.L('客戶管理', 'Customers')}`, { search: p.L('姓名、電話、序號…', 'Name, phone, S/N…') });
  const W = p.W;
  const dw = Math.min(560, Math.round(W * 0.42));
  const dx = W - dw;
  // 背景清單（被抽屜蓋住右半）
  const lw = dx - 40;
  let y = y0 + 16;
  const lc = [{ h: p.L('客戶', 'Customer'), w: 120 }, { h: p.L('電話', 'Phone'), w: 150 }, { h: p.L('區域', 'Area'), w: 90 }, { h: p.L('最近服務', 'Last visit'), w: 110 }, { h: p.L('等級', 'Tier'), w: 70 }];
  const lrows: Cell[][] = [];
  for (let i = 0; i < 16; i++) lrows.push([cl(custName(p), 'pii_value'), cl(phone(r), 'phone'), cl(r.pick(DISTRICTS), 'text'), cl(ymd(r), 'text'), cl(r.pick(['VIP', p.L('一般', 'Std'), p.L('合約', 'Contract')]), 'text')]);
  let acc = 0;
  const vis = lc.filter((c) => (acc += c.w) <= lw);
  table(p, 20, y, vis, lrows, { f: 13, rowH: 34, header: true });
  // 抽屜
  const x = dx + 20;
  const vw = dw - 40;
  y = y0 + 14;
  p.cell(custName(p), x, y, 20, vw - 70, 'pii_value');
  p.putR('✕', W - 18, y, 16, 'text');
  y += 32;
  p.put(customerNo(r), x, y, 12, 'account');
  p.put(r.pick(['VIP', p.L('合約客戶', 'Contract'), p.L('一般', 'Standard')]), x + 160, y, 12, 'text');
  y += 30;
  const items: (readonly [string, Cell | null])[] = [
    [p.L('手機', 'Mobile'), cl(fakeMobile(r), 'phone')],
    [p.L('市話', 'Home'), r.chance(0.5) ? cl(fakeLandline(r), 'phone') : cl('—', 'text')],
    ['Email', r.chance(0.7) ? cl(email(r), 'email') : cl(p.L('未提供', 'N/A'), 'text')],
    [p.L('地址', 'Address'), cl(homeAddress(r), 'pii_value')],
    [p.L('戶別', 'Unit'), r.chance(0.6) ? cl(unitNo(r), 'account') : cl('—', 'text')],
    [p.L('會員點數', 'Points'), cl(withCommas(r.int(0, 24000)), 'balance_labeled')],
    [p.L('購物金餘額', 'Store credit'), cl(ntd(money(r, 0, 3000)), 'balance_labeled')],
  ];
  y = kvList(p, x, y, 100, vw - 100, items, 13, 28);
  y += 6;
  p.put(p.L('到府須知', 'Access notes'), x, y, 13, 'label');
  y += 22;
  const nk = r.int(0, 2);
  if (nk === 0) y = para(p, p.L(`管理室登記後上樓，電梯密碼 ${doorCode(r)}`, `Sign in at lobby, lift code ${doorCode(r)}`), x, y, 13, vw, 'password', { inline: true }, 19, 2);
  else if (nk === 1) y = para(p, r.pick(HEALTH_NOTES), x, y, 13, vw, 'pii_value', {}, 19, 2);
  else y = para(p, r.pick(ACCESS_NOTES), x, y, 13, vw, 'text', {}, 19, 2);
  y += 14;
  p.put(p.L('登記家電', 'Registered appliances'), x, y, 14, 'text');
  y += 26;
  for (let i = 0; i < r.int(1, 4) && y + 40 < p.H; i++) {
    p.cell(`${r.pick(BRANDS)} ${product(p)} ${model(r)}`, x, y, 13, vw, 'text');
    y += 20;
    p.put(serial(r), x, y, 12, 'account');
    p.put(`${p.L('保固至', 'Warranty to')} ${ymd(r)}`, x + 170, y, 12, 'text');
    y += 28;
  }
  y += 6;
  if (y + 30 < p.H) {
    p.put(p.L('最近服務', 'Recent service'), x, y, 14, 'text');
    y += 26;
    while (y + 20 < p.H) {
      p.cell(`${ymd(r)}  ${ticketNo(r)}  ${fault(p)}`, x, y, 12, vw, 'text');
      y += 22;
    }
  }
  return p.scene('z14_customer_profile', false);
}

// ---------- 15. 修改到府地址（彈窗，個資填寫頁） ----------
export function addressEditModal(r: Rng, id: string): Scene {
  const phoneDev = r.chance(0.35);
  const p = new Page(r, id, phoneDev ? r.pick(PHONES) : r.pick([...DESKTOPS, ...TABLETS]), pickLang(r, 0.65, 0.15));
  const W = p.W;
  let mx: number;
  let my: number;
  let mw: number;
  if (phoneDev) {
    phoneStatus(p);
    p.put(ticketNo(r), 18, 52, 13, 'text');
    mx = 0;
    my = 110;
    mw = W;
  } else {
    desktopTop(p, `${r.pick(ORGS)}｜${p.L('工單', 'Ticket')} ${ticketNo(r)}`);
    p.put(p.L('工單內容', 'Ticket detail'), 24, 64, 16, 'text');
    p.put(status(p), 24, 92, 13, 'text');
    mw = Math.min(620, W - 80);
    mx = Math.round((W - mw) / 2);
    my = 130;
    // 背景左側（彈窗外）
    let by = 130;
    if (mx > 150) {
      for (const t of [fault(p), product(p), slot(r), r.pick(DISTRICTS)]) {
        p.cell(t, 24, by, 13, mx - 40, 'text');
        by += 30;
      }
    }
  }
  const x = mx + 24;
  const fw = mw - 48;
  let y = my + 16;
  p.put(p.L('修改到府資訊', 'Edit service address'), x, y, 18, 'text');
  if (!phoneDev) p.putR('✕', mx + mw - 20, y, 16, 'text');
  y += 40;
  const iv = (t: string): Cell => cl(t, 'input_value');
  const ff = (lab: string, v: Cell | null, ph: string): void => {
    if (y + 60 > p.H) return;
    y = formField(p, x, y, fw, lab, v, ph);
  };
  ff(p.L('聯絡人', 'Contact'), iv(r.chance(0.3) ? honor(p) : custName(p)), p.L('姓名', 'Name'));
  ff(p.L('聯絡電話', 'Phone'), r.chance(0.9) ? iv(fakeMobile(r)) : null, '09xx-xxx-xxx');
  ff(p.L('地址', 'Address'), iv(homeAddress(r)), p.L('請輸入完整地址', 'Full address'));
  ff(p.L('樓層／戶別', 'Unit'), r.chance(0.6) ? iv(unitNo(r)) : null, p.L('例：B棟7F-2', 'e.g. B-7F-2'));
  ff(p.L('停車資訊', 'Parking'), r.chance(0.5) ? iv(r.pick([p.L('可停社區訪客車位', 'Visitor parking'), `B${r.int(1, 3)}-${r.int(1, 200)}`, p.L('路邊停車', 'Street')])) : null, p.L('選填', 'Optional'));
  if (y + 80 < p.H) {
    p.put(p.L('到府須知', 'Access notes'), x, y, 13, 'label');
    y += 24;
    if (r.chance(0.7)) {
      const k = r.int(0, 2);
      const t = k === 0 ? p.L(`門禁 ${doorCode(r)}，${r.pick(ACCESS_NOTES)}`, `Door code ${doorCode(r)}`) : k === 1 ? r.pick(HEALTH_NOTES) : r.pick(ACCESS_NOTES);
      y = para(p, t, x + 10, y, 14, fw - 20, 'input_value', {}, 20, 3);
    } else {
      p.put(p.L('例：有養狗、需事先電話', 'e.g. call before arrival'), x + 10, y, 14, 'placeholder');
      y += 20;
    }
  }
  y += 20;
  if (y + 24 < p.H) {
    p.put(p.L('取消', 'Cancel'), mx + mw - 170, y, 15, 'text');
    p.put(p.L('儲存', 'Save'), mx + mw - 80, y, 15, 'text');
  }
  return p.scene('z14_address_edit_modal', true);
}

// ---------- 16. 保養合約清單 ----------
export function maintContracts(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(DESKTOPS), pickLang(r, 0.5, 0.25));
  const y0 = desktopTop(p, `${r.pick(ORGS)}｜${p.L('定期保養合約', 'Maintenance contracts')}`, { search: p.L('合約號、客戶…', 'Contract, customer…') });
  p.put(p.L('合約清單', 'Contracts'), 24, y0 + 10, 18, 'text');
  p.put(p.L(`有效 ${r.int(80, 900)}｜即將到期 ${r.int(3, 40)}`, `Active ${r.int(80, 900)} | Expiring ${r.int(3, 40)}`), 200, y0 + 14, 13, 'text');
  const header = r.chance(0.6);
  const cols = [
    { h: p.L('合約號', 'Contract'), w: 150 }, { h: p.L('客戶', 'Customer'), w: 110 }, { h: p.L('方案', 'Plan'), w: 150 }, { h: p.L('設備', 'Units'), w: 60 },
    { h: p.L('合約期間', 'Term'), w: 200 }, { h: p.L('年費', 'Annual fee'), w: 110 }, { h: p.L('剩餘次數', 'Visits left'), w: 90 },
    { h: p.L('下次保養', 'Next visit'), w: 110 }, { h: p.L('預付餘額', 'Prepaid bal.'), w: 120 }, { h: p.L('業務', 'Sales'), w: 100 },
  ];
  const rows: Cell[][] = [];
  for (let i = 0; i < r.int(10, 24); i++) {
    const y1 = r.int(2025, 2026);
    const vt = r.pick([2, 4, 6]);
    rows.push([
      cl(contractNo(r), 'account'), cl(r.chance(0.2) ? `${r.pick(['晴園管委會', '禾豐診所', '永和早餐店', '育英補習班'])}` : custName(p), 'pii_value'),
      cl(r.pick([p.L(`冷氣年保 ${vt} 次`, `AC care ×${vt}`), p.L('洗衣機深層清潔', 'Washer deep clean'), p.L('淨水器濾心', 'Filter plan'), p.L('全戶家電', 'Whole home')]), 'text'),
      cl(String(r.int(1, 8)), 'text'), cl(`${y1}/${String(r.int(1, 12)).padStart(2, '0')}/01–${y1 + 1}/${String(r.int(1, 12)).padStart(2, '0')}/01`, 'text'),
      cl(ntd(money(r, 1800, 36000, 100), 'd'), 'other_amount'), cl(`${r.int(0, vt)}/${vt}`, 'text'), cl(ymd(r), 'text'),
      cl(ntd(money(r, 0, 12000), 'd'), header ? 'balance_labeled' : 'balance_unlabeled'), cl(staffName(p), 'pii_value'),
    ]);
  }
  // 組織客戶（管委會、診所）名稱不是個人姓名 → text
  for (const row of rows) {
    const c1 = row[1];
    if (c1 && /管委會|診所|早餐店|補習班/.test(c1.t)) row[1] = cl(c1.t, 'text');
  }
  table(p, 24, y0 + 52, cols, rows, { f: 13, rowH: 32, header, maxY: p.H - 10 });
  return p.scene('z14_maint_contracts', false);
}

export const LAYOUTS_B: Record<string, (r: Rng, id: string) => Scene> = {
  z14_inspection_checklist: inspectionChecklist,
  z14_install_calendar: installCalendar,
  z14_parts_requisition: partsRequisition,
  z14_van_stock: vanStock,
  z14_repair_quote: repairQuote,
  z14_invoice_receipt: invoiceReceipt,
  z14_payment_collection: paymentCollection,
  z14_customer_profile: customerProfile,
  z14_address_edit_modal: addressEditModal,
  z14_maint_contracts: maintContracts,
};
