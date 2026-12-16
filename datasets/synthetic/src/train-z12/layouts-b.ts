/**
 * z12 版型（第二批）：估價單、發票與收款、客戶車輛履歷、召回清單、輪胎寄放、交還車檢查、駕照核驗、押金預授權、車損案件、車隊看板。
 */
import type { LayoutDef } from './generate.js';
import type { Seg } from './lib.js';
import { fakeName, fakeMobile, fakeLandline, fakeTwId, fakeAddress, fakeBirthday, maskMiddle } from '../fake.js';
import {
  Page, plate, rentalPlate, vin, email, roleEmail, person, honorific, empId, custNo, woNo, invNo, resNo, agreementNo, partNo,
  km, money, moneyN, hhmm, dateStr, MODELS, SERVICES, PARTS, SHOPS, RENTALS, BRANCHES, RENT_CLASS, foreignLicense, passport,
  maskedCard, maskedId, policyNo, fleetNo, letters, withCommas, nameEn, staffShort, shopAddress, fuel,
} from './lib.js';
import { header, sidebar, shopNav, rentNav } from './layouts-a.js';

function svc(p: Page): string {
  const s = p.r.pick(SERVICES);
  return p.L(s[0], s[1]);
}

// ---------------- 9. 估價單 ----------------
function estimate(p: Page): void {
  const { r, pad } = p;
  let y = header(p, r.pick(SHOPS), p.L('估價單', 'Estimate'));
  const f = p.f;
  p.put(`${p.L('估價單號', 'Estimate #')} EST-${r.digits(6)}`, pad, y, f + 2, 'text');
  p.put(`${p.L('有效至', 'Valid until')} ${dateStr(r)}`, p.W / 2, y + 2, f, 'text');
  y += 34;
  const inl = r.chance(0.5);
  const x2 = p.W / 2;
  const vx = pad + 90;
  p.lv(p.L('客戶', 'Customer'), r.chance(0.3) ? honorific(r) : person(r, p.lang), pad, y, f, 'pii_value', { inline: inl, vx: inl ? undefined : vx, maxW: x2 - pad - 10 });
  p.lv(p.L('車牌', 'Plate'), plate(r), x2, y, f, 'pii_value', { inline: inl, vx: inl ? undefined : x2 + 90 });
  y += 26;
  p.lv(p.L('電話', 'Phone'), r.chance(0.7) ? fakeMobile(r) : fakeLandline(r), pad, y, f, 'phone', { inline: inl, vx: inl ? undefined : vx, maxW: x2 - pad - 10 });
  p.lv(p.L('車型', 'Vehicle'), r.pick(MODELS), x2, y, f, 'text', { vx: x2 + 90 });
  y += 26;
  p.lv(p.L('里程', 'Mileage'), km(r), pad, y, f, 'text', { vx, maxW: x2 - pad - 10 });
  p.lv(p.L('工單', 'RO'), woNo(r), x2, y, f, 'text', { vx: x2 + 90 });
  y += 36;
  const W = p.W - pad * 2;
  const cols = [pad, pad + W * 0.45, pad + W * 0.6, pad + W * 0.7, pad + W * 0.84];
  p.row(y, f, cols, [[p.L('項目', 'Item'), 'label'], [p.L('類別', 'Type'), 'label'], [p.L('數量', 'Qty'), 'label'], [p.L('單價', 'Unit'), 'label'], [p.L('金額', 'Amount'), 'label']]);
  y += 26;
  let parts = 0;
  let labor = 0;
  const n = r.int(3, 9);
  for (let i = 0; i < n && p.fitsY(y + 170, f); i++) {
    const isPart = r.chance(0.55);
    const q = isPart ? r.int(1, 4) : 1;
    const u = Math.round(r.int(isPart ? 90 : 300, isPart ? 7000 : 4000) / 10) * 10;
    if (isPart) parts += q * u;
    else labor += q * u;
    const pn = r.pick(PARTS);
    p.row(y, f, cols, [
      [isPart ? `${p.L(pn[0], pn[1])} ${partNo(r)}` : svc(p), 'text'],
      [isPart ? p.L('零件', 'Part') : p.L('工資', 'Labor'), 'text'],
      [String(q), 'text'],
      [withCommas(u), 'other_amount'],
      [withCommas(q * u), 'other_amount'],
    ]);
    y += 24;
  }
  y += 8;
  const disc = r.chance(0.5) ? Math.round(r.int(100, 800) / 10) * 10 : 0;
  const tot = parts + labor - disc;
  const sums: [string, string][] = [[p.L('零件小計', 'Parts'), withCommas(parts)], [p.L('工資小計', 'Labor'), withCommas(labor)]];
  if (disc) sums.push([p.L('會員折扣', 'Member discount'), `-${withCommas(disc)}`]);
  sums.push([p.L('總計（含稅）', 'Total incl. tax'), moneyN(r, Math.round(tot * 1.05), 'ntd_prefix')]);
  for (const [l, v] of sums) {
    p.put(l, pad + W * 0.62, y, f, 'label', {}, W * 0.2);
    p.put(v, pad + W * 0.84, y, f, 'other_amount');
    y += 24;
  }
  y += 6;
  const opt = r.int(0, 2);
  const segs: Seg[] =
    opt === 0
      ? [p.L('客戶於 ', 'Approved by phone '), hhmm(r), p.L(' 電話同意，來電號碼 ', ' from '), [fakeMobile(r), 'phone']]
      : opt === 1
        ? [p.L('服務顧問 ', 'Advisor '), [fakeName(r), 'pii_value'], p.L(' 分機 ', ' ext. '), [r.digits(3), 'phone']]
        : [p.L('煞車碟盤厚度已低於標準，建議一併更換；未更換需簽切結', 'Rotor below min thickness; recommend replacing or sign waiver')];
  p.note(segs, pad, y, f, W, 'text', 3);
}

// ---------------- 10. 發票與收款 ----------------
function invoicePayment(p: Page): void {
  const { r, pad } = p;
  let y = header(p, r.pick(SHOPS), p.L('結帳', 'Checkout'));
  const left = p.dev === 'desktop' ? sidebar(p, y, shopNav(p)) : pad;
  const W = p.W - pad - left;
  const f = p.f;
  p.put(`${p.L('帳單', 'Invoice')} ${invNo(r)}`, left, y, f + 3, 'text');
  p.put(`${p.L('工單', 'RO')} ${woNo(r)}`, left + W * 0.45, y + 3, f, 'text');
  y += 36;
  const x2 = left + W / 2;
  const company = r.chance(0.4);
  y = (() => {
    let yy = y;
    if (company) {
      yy = p.lv(p.L('買受人', 'Buyer'), r.pick(['駿達物流有限公司', '宏岳營造股份有限公司', 'Northwind Trading Co.']), left, yy, f, 'text', { vx: left + 100, maxW: x2 - left - 10 });
      yy = p.lv(p.L('統一編號', 'Tax ID'), r.digits(8), left, yy, f, 'text', { vx: left + 100, maxW: x2 - left - 10 });
    } else {
      yy = p.lv(p.L('客戶', 'Customer'), person(r, p.lang), left, yy, f, 'pii_value', { vx: left + 100, maxW: x2 - left - 10 });
      yy = p.lv(p.L('載具', 'e-Carrier'), `/${letters(r, 3)}${r.pick(['.', '+', '-'])}${r.digits(3)}`, left, yy, f, 'account', { vx: left + 100, maxW: x2 - left - 10 });
    }
    yy = p.lv(p.L('車牌', 'Plate'), plate(r), left, yy, f, 'pii_value', { vx: left + 100, maxW: x2 - left - 10 });
    return yy;
  })();
  let yr = y - 3 * 24;
  yr = p.lv(p.L('統一發票', 'GUI no.'), `${letters(r, 2)}-${r.digits(8)}`, x2, yr, f, 'text', { vx: x2 + 100 });
  yr = p.lv(p.L('開立日期', 'Issued'), dateStr(r), x2, yr, f, 'text', { vx: x2 + 100 });
  yr = p.lv(p.L('收銀', 'Cashier'), fakeName(r), x2, yr, f, 'pii_value', { vx: x2 + 100 });
  y = Math.max(y, yr) + 10;
  const cols = [left, left + W * 0.55, left + W * 0.7, left + W * 0.85];
  p.row(y, f, cols, [[p.L('品項', 'Line'), 'label'], [p.L('數量', 'Qty'), 'label'], [p.L('單價', 'Unit'), 'label'], [p.L('金額', 'Amount'), 'label']]);
  y += 24;
  let total = 0;
  const n = r.int(2, 6);
  for (let i = 0; i < n; i++) {
    const q = r.int(1, 4);
    const u = Math.round(r.int(150, 5000) / 10) * 10;
    total += q * u;
    p.row(y, f, cols, [[r.chance(0.5) ? svc(p) : p.L(r.pick(PARTS)[0], r.pick(PARTS)[1]), 'text'], [String(q), 'text'], [withCommas(u), 'other_amount'], [withCommas(q * u), 'other_amount']]);
    y += 24;
  }
  const deposit = r.chance(0.5) ? Math.round(r.int(500, 3000) / 100) * 100 : 0;
  const paid = r.chance(0.5) ? total - deposit : Math.round((total - deposit) * r.int(3, 8) / 10);
  const owe = total - deposit - paid;
  y += 8;
  const rows: [string, string, 'other_amount' | 'balance_labeled'][] = [[p.L('本期合計', 'Total due'), moneyN(r, total, 'ntd_prefix'), 'other_amount']];
  if (deposit) rows.push([p.L('已付訂金', 'Deposit paid'), withCommas(deposit), 'other_amount']);
  rows.push([p.L('本次收款', 'Paid now'), withCommas(paid), 'other_amount']);
  if (owe > 0) rows.push([p.L('尚欠', 'Balance owing'), moneyN(r, owe, 'ntd_prefix'), 'balance_labeled']);
  for (const [l, v, k] of rows) {
    p.put(l, left + W * 0.55, y, f, 'label', {}, W * 0.28);
    p.put(v, left + W * 0.85, y, f, k);
    y += 24;
  }
  y += 10;
  if (!p.fitsY(y + 60, f)) return;
  p.put(p.L('付款紀錄', 'Payments'), left, y, f + 1, 'text');
  y += 28;
  const pc = [left, left + W * 0.2, left + W * 0.48, left + W * 0.64, left + W * 0.82];
  while (p.fitsY(y, f)) {
    const m = r.int(0, 3);
    const method: readonly [string, 'card' | 'text' | 'account'] =
      m === 0 ? [maskedCard(r), 'card'] : m === 1 ? [p.L('現金', 'Cash'), 'text'] : m === 2 ? [`${p.L('轉帳 末五碼', 'Transfer last5')} ${r.digits(5)}`, 'account'] : [`${p.L('車隊卡', 'Fleet card')} ${r.digits(4)}`, 'card'];
    p.row(y, f, pc, [[`${dateStr(r)} ${hhmm(r)}`, 'text'], method, [m === 0 || m === 3 ? `${p.L('授權碼', 'Auth')} ${r.digits(6)}` : '—', 'text'], [withCommas(Math.round(r.int(300, 9000) / 10) * 10), 'other_amount'], [fakeName(r), 'pii_value']]);
    y += 26;
  }
}

// ---------------- 11. 客戶車輛履歷 ----------------
function serviceHistory(p: Page): void {
  const { r, pad } = p;
  let y = header(p, r.pick(SHOPS), p.L('客戶履歷', 'Customer History'));
  const f = p.f;
  const cardW = p.dev === 'phone' ? p.W - pad * 2 : 380;
  const x = pad;
  p.put(person(r, p.lang), x, y, f + 6, 'pii_value', {}, cardW);
  y += 36;
  const inl = r.chance(0.5);
  const items: [string, string, Parameters<Page['lv']>[5]][] = [
    [p.L('會員編號', 'Member no.'), custNo(r), 'account'],
    [p.L('手機', 'Mobile'), fakeMobile(r), 'phone'],
    ['Email', email(r), 'email'],
    [p.L('地址', 'Address'), fakeAddress(r), 'pii_value'],
  ];
  if (r.chance(0.5)) items.push([p.L('生日', 'Birthday'), fakeBirthday(r), 'pii_value']);
  items.push([p.L('等級', 'Tier'), r.pick(['Gold', 'Silver', p.L('一般', 'Regular')]), 'text']);
  items.push([p.L('點數', 'Points'), withCommas(r.int(0, 9000)), 'balance_labeled']);
  if (r.chance(0.6)) items.push([p.L('保養套餐剩餘', 'Service plan left'), `${r.int(1, 6)} ${p.L('次', 'visits')}`, 'balance_labeled']);
  if (r.chance(0.5)) items.push([p.L('儲值金', 'Stored value'), moneyN(r, Math.round(r.int(0, 12000) / 10) * 10, 'ntd_prefix'), 'balance_labeled']);
  for (const [l, v, k] of items) {
    if (!p.fitsY(y, f)) break;
    y = p.lv(l, v, x, y, f, k, { inline: inl, vx: inl ? undefined : x + 120, maxW: cardW });
  }
  if (r.chance(0.4) && p.fitsY(y + 50, f)) {
    p.put(p.L('Velta 預付保養帳戶', 'Velta Prepaid Care'), x, y + 6, f, 'text', {}, cardW);
    p.put(moneyN(r, Math.round(r.int(800, 25000) / 10) * 10, 'ntd_prefix'), x, y + 28, f + 10, 'balance_unlabeled', {}, cardW);
    y += 70;
  }
  // 車輛與履歷
  let hx = p.dev === 'phone' ? pad : pad + cardW + 40;
  let hy = p.dev === 'phone' ? y + 10 : 56;
  const HW = p.W - pad - hx;
  const nVeh = r.int(1, 3);
  let vx = hx;
  for (let i = 0; i < nVeh; i++) {
    const b = p.put(plate(r), vx, hy, f + 1, 'pii_value', {}, 140);
    vx += (b ? b.rect.w : 0) + 30;
  }
  hy += 30;
  if (p.dev !== 'phone') {
    p.lv('VIN', vin(r), hx, hy, f, 'account', { vx: hx + 60 });
    p.lv(p.L('車型', 'Model'), r.pick(MODELS), hx + HW / 2, hy, f, 'text', { vx: hx + HW / 2 + 60 });
    hy += 32;
  }
  const cols = p.dev === 'phone' ? [hx, hx + HW * 0.35, hx + HW * 0.7] : [hx, hx + HW * 0.14, hx + HW * 0.28, hx + HW * 0.44, hx + HW * 0.74, hx + HW * 0.88];
  const nC = cols.length;
  while (p.fitsY(hy + 22, f)) {
    const cells: (readonly [string, 'text' | 'other_amount' | 'pii_value'])[] = [
      [dateStr(r), 'text'],
      [km(r), 'text'],
      [woNo(r), 'text'],
      [svc(p), 'text'],
      [withCommas(Math.round(r.int(400, 18000) / 10) * 10), 'other_amount'],
      [fakeName(r), 'pii_value'],
    ];
    p.row(hy, f, cols, nC === 3 ? [cells[0] ?? null, cells[3] ?? null, cells[4] ?? null] : cells);
    hy += 26;
    hx = hx + 0;
  }
}

// ---------------- 12. 召回清單 ----------------
function recallList(p: Page): void {
  const { r, pad } = p;
  let y = header(p, r.pick(SHOPS), p.L('召回活動', 'Recall Campaigns'));
  const left = p.dev === 'desktop' ? sidebar(p, y, shopNav(p)) : pad;
  const W = p.W - pad - left;
  const f = p.f;
  const code = `RC-${r.int(24, 26)}${letters(r, 1)}${r.digits(2)}`;
  p.put(`${code} ${r.pick(MODELS).split(' ')[0] ?? ''} ${p.L(r.pick(['燃油泵更換', '安全氣囊充氣器檢查', '後懸吊螺栓鎖固', '電子駐車軟體更新']), r.pick(['Fuel pump replacement', 'Airbag inflator check', 'Rear suspension bolt', 'EPB software update']))}`, left, y, f + 2, 'text', {}, W);
  y += 30;
  p.put(`${p.L('通知完成率', 'Notified')} ${r.int(20, 95)}% · ${p.L('已完修', 'Completed')} ${r.int(10, 400)}/${r.int(400, 900)}`, left, y, f, 'text', {}, W);
  y += 32;
  const cols = [left, left + W * 0.2, left + W * 0.31, left + W * 0.45, left + W * 0.59, left + W * 0.72, left + W * 0.86];
  const scrolled = r.chance(0.35);
  if (r.chance(0.65)) {
    p.row(y, f, cols, [['VIN', 'label'], [p.L('車牌', 'Plate'), 'label'], [p.L('車主', 'Owner'), 'label'], [p.L('電話', 'Phone'), 'label'], [p.L('最後聯絡', 'Last contact'), 'label'], [p.L('狀態', 'Status'), 'label'], [p.L('服務廠', 'Dealer'), 'label']]);
    y += 26;
  }
  while (p.fitsY(y, f)) {
    const v = vin(r);
    // 表格被水平捲動時，VIN 欄只看到後段（片段，≥5 字元仍要遮）
    const vinCell = scrolled ? ([v.slice(r.int(6, 9)), 'account', { fragment: true }] as const) : ([v, 'account'] as const);
    p.row(y, f, cols, [
      vinCell,
      [plate(r), 'pii_value'],
      // 車主為公司時是組織名稱 → text；個人車主 → pii_value
      r.chance(0.2) ? [r.pick(['駿達物流有限公司', '宏岳營造']), 'text'] : [person(r, p.lang), 'pii_value'],
      // 第八輪修正（§N.8.3）：空白格「—」原本也標成 phone；改成和 layouts-a.ts 一樣標 text。亂數的消耗順序不變
      r.chance(0.85) ? [fakeMobile(r), 'phone'] : ['—', 'text'],
      [dateStr(r), 'text'],
      [r.pick([p.L('已通知', 'Notified'), p.L('已預約', 'Booked'), p.L('已完修', 'Done'), p.L('聯絡不上', 'No answer'), p.L('車輛已過戶', 'Sold')]), 'text'],
      [r.pick(SHOPS), 'text'],
    ]);
    y += 26;
  }
}

// ---------------- 13. 輪胎寄放 ----------------
function tireStorage(p: Page): void {
  const { r, pad } = p;
  let y = header(p, p.L('輪胎寄放', 'Tire Hotel'), r.pick(SHOPS));
  const f = p.f;
  p.put(p.L('輸入車牌或寄放單號', 'Plate or storage no.'), pad, y, f, 'placeholder', {}, 260);
  y += 34;
  const W = p.W - pad * 2;
  const half = p.dev === 'phone' ? W : W * 0.48;
  const cx = pad;
  p.put(`${p.L('寄放單', 'Storage')} TS-${r.digits(6)}`, cx, y, f + 2, 'text', {}, half);
  y += 30;
  const rows: [string, string, Parameters<Page['lv']>[5]][] = [
    [p.L('客戶', 'Customer'), person(r, p.lang), 'pii_value'],
    [p.L('電話', 'Phone'), fakeMobile(r), 'phone'],
    [p.L('車牌', 'Plate'), plate(r), 'pii_value'],
    [p.L('會員卡號', 'Member card'), `${r.digits(4)} ${r.digits(4)} ${r.digits(2)}`, 'account'],
    [p.L('規格', 'Size'), r.pick(['205/55R16', '225/45R18', '235/60R18', '195/65R15']), 'text'],
    ['DOT', `${r.int(10, 52)}${r.int(21, 26)}`, 'text'],
    [p.L('胎紋', 'Tread'), `${(r.int(20, 75) / 10).toFixed(1)} / ${(r.int(20, 75) / 10).toFixed(1)} mm`, 'text'],
    [p.L('含鋁圈', 'With rims'), r.pick([p.L('是', 'Yes'), p.L('否', 'No')]), 'text'],
    [p.L('庫位', 'Rack'), `${letters(r, 1)} ${p.L('區', 'zone')} ${String(r.int(1, 30)).padStart(2, '0')}-${r.int(1, 4)}`, 'text'],
    [p.L('寄放期間', 'Period'), `${dateStr(r)} ~ ${dateStr(r, 2027)}`, 'text'],
    [p.L('寄放費', 'Fee'), money(r, 800, 3600, 'ntd_prefix'), 'other_amount'],
  ];
  for (const [l, v, k] of rows) {
    if (!p.fitsY(y, f)) break;
    y = p.lv(l, v, cx, y, f, k, { vx: cx + 110, maxW: half });
  }
  if (p.dev === 'phone') return;
  // 右側：庫位格
  const gx = pad + W * 0.52;
  let gy = 56 + 34;
  p.put(p.L('A 區庫位', 'Zone A racks'), gx, gy, f + 1, 'text');
  gy += 30;
  const cw = (p.W - pad - gx) / 3;
  for (let i = 0; p.fitsY(gy, f); i++) {
    const c = i % 3;
    const slot = `A-${String(i + 1).padStart(2, '0')}`;
    const x = gx + c * cw;
    const st = r.int(0, 3);
    if (st === 0) p.put(`${slot} ${p.L('空', 'empty')}`, x, gy, f - 1, 'text', {}, cw - 10);
    else if (st === 1) p.put(`${slot} ${plate(r)}`, x, gy, f - 1, 'pii_value', { inline: true }, cw - 10);
    else {
      const sb = p.put(slot, x, gy, f - 1, 'text', {}, 50);
      p.put(r.chance(0.5) ? plate(r) : honorific(r), x + (sb ? sb.rect.w : 40) + 8, gy, f - 1, 'pii_value', {}, cw - 70);
    }
    if (c === 2) gy += 28;
  }
}

// ---------------- 14. 交還車檢查 ----------------
function handoverChecklist(p: Page): void {
  const { r, pad } = p;
  const ret = r.chance(0.5);
  let y = header(p, ret ? p.L('還車檢查', 'Return Inspection') : p.L('出車檢查', 'Handover Check'), r.pick(RENTALS));
  const f = p.f;
  const W = p.W - pad * 2;
  p.put(rentalPlate(r), pad, y, f + 10, 'pii_value');
  p.put(`${p.L('租約', 'RA')} ${agreementNo(r)}`, pad + 200, y + 8, f, 'text', {}, W - 200);
  y += 44;
  p.put(person(r, p.lang), pad, y, f + 1, 'pii_value', {}, W * 0.45);
  p.put(r.pick(MODELS), pad + W * 0.5, y, f, 'text', {}, W * 0.5);
  y += 30;
  const two = p.dev !== 'phone';
  const cw = two ? W / 2 : W;
  const items: [string, string][] = [
    [p.L('出車里程', 'Odometer out'), km(r, 2000, 90000)],
    [p.L('還車里程', 'Odometer in'), ret ? km(r, 2000, 90000) : '—'],
    [p.L('出車油量', 'Fuel out'), fuel(r, p.lang)],
    [p.L('還車油量', 'Fuel in'), ret ? fuel(r, p.lang) : '—'],
    [p.L('出車時間', 'Out'), `${dateStr(r)} ${hhmm(r)}`],
    [p.L('還車時間', 'In'), ret ? `${dateStr(r)} ${hhmm(r)}` : '—'],
    [p.L('停車格', 'Bay'), `P${r.int(1, 3)}-${String(r.int(1, 120)).padStart(3, '0')}`],
    [p.L('備胎／千斤頂', 'Spare/jack'), p.L('齊全', 'OK')],
    [p.L('行照', 'Registration'), p.L('在車上', 'In glovebox')],
    ['ETC', p.L('正常', 'OK')],
  ];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it) continue;
    const c = two ? i % 2 : 0;
    const row = two ? Math.floor(i / 2) : i;
    const yy = y + row * 26;
    if (!p.fitsY(yy, f)) break;
    p.put(it[0], pad + c * cw, yy, f, 'label', {}, 130);
    p.put(it[1], pad + c * cw + 140, yy, f, 'text', {}, cw - 150);
  }
  y += (two ? Math.ceil(items.length / 2) : items.length) * 26 + 10;
  if (p.fitsY(y, f)) {
    p.put(p.L('車損紀錄', 'Damage notes'), pad, y, f + 1, 'text');
    y += 26;
  }
  const dmg = [
    p.L('左後保桿 刮傷 5cm（出車已存在）', 'Rear bumper LH scratch 5cm (pre-existing)'),
    p.L('右前輪框 擦傷', 'RF rim curb rash'),
    p.L('擋風玻璃 飛石點 1 處', 'Windshield chip ×1'),
    p.L('右後門 凹痕 新增', 'RR door dent — NEW'),
    p.L('車內 有煙味，需清潔', 'Smoke odour, cleaning needed'),
  ];
  const nd = r.int(1, 3);
  for (let i = 0; i < nd && p.fitsY(y, f); i++) {
    p.put(r.pick(dmg), pad, y, f, 'text', {}, W * 0.6);
    p.put(`IMG_${r.digits(4)}.jpg`, pad + W * 0.65, y, f - 1, 'text', {}, W * 0.35);
    y += 24;
  }
  y += 8;
  if (ret && p.fitsY(y, f)) {
    p.put(p.L('補收油資', 'Refuel charge'), pad, y, f, 'label');
    p.put(money(r, 200, 1500, 'ntd_prefix'), pad + 140, y, f, 'other_amount');
    y += 24;
    if (p.fitsY(y, f)) {
      p.put(p.L('逾時費', 'Late fee'), pad, y, f, 'label');
      p.put(money(r, 0, 1200, 'ntd_prefix'), pad + 140, y, f, 'other_amount');
      y += 24;
    }
    if (p.fitsY(y, f)) {
      p.note([p.L('押金退還至 ', 'Deposit released to '), [maskedCard(r), 'card']], pad, y, f, W, 'text', 2);
      y += 26;
    }
  }
  if (p.fitsY(y + 30, f)) {
    p.put(p.L('承租人簽名', 'Renter signature'), pad, y + 6, f, 'label', {}, 140);
    p.put(fakeName(r), pad + 150, y, f + 6, 'pii_value', {}, cw - 160);
    if (two) {
      p.put(p.L('驗車人員', 'Inspector'), pad + cw, y + 6, f, 'label', {}, 90);
      p.put(fakeName(r), pad + cw + 100, y + 6, f, 'pii_value', {}, 80);
      p.put(empId(r), pad + cw + 190, y + 6, f, 'account', {}, cw - 200);
    }
  }
}

// ---------------- 15. 駕照核驗（個資填寫頁） ----------------
function licenseVerify(p: Page): void {
  const { r, pad } = p;
  p.isPiiForm = true;
  let y = header(p, p.L('駕照核驗', 'Licence Verification'), r.pick(RENTALS));
  const f = p.f;
  const foreign = r.chance(0.4);
  const W = p.W - pad * 2;
  const two = p.dev !== 'phone';
  const colW = two ? W * 0.58 : W;
  p.put(p.L('辨識結果（可修改）', 'OCR result (editable)'), pad, y, f + 1, 'text', {}, colW);
  y += 30;
  const fields: [string, string][] = foreign
    ? [
        [p.L('姓名（英文）', 'Name (as on passport)'), nameEn(r).toUpperCase()],
        [p.L('護照號碼', 'Passport no.'), passport(r)],
        [p.L('國籍', 'Nationality'), r.pick(['JPN', 'USA', 'KOR', 'FRA', 'MYS', 'GBR'])],
        [p.L('出生日期', 'Date of birth'), fakeBirthday(r)],
        [p.L('本國駕照號碼', 'Home licence no.'), foreignLicense(r)],
        [p.L('國際駕照號碼', 'IDP no.'), `${letters(r, 2)}${r.digits(6)}`],
        [p.L('國際駕照效期', 'IDP valid until'), dateStr(r, 2027)],
        [p.L('入境日期', 'Entry date'), dateStr(r)],
      ]
    : [
        [p.L('姓名', 'Name'), fakeName(r)],
        [p.L('身分證字號', 'National ID'), fakeTwId(r)],
        [p.L('出生日期', 'Date of birth'), fakeBirthday(r)],
        [p.L('駕照類別', 'Class'), p.L('普通小型車', 'Light vehicle')],
        [p.L('發照日期', 'Issued'), dateStr(r, r.int(2010, 2024))],
        [p.L('有效期限', 'Expires'), p.L('無限期', 'No expiry')],
        [p.L('管轄監理所', 'Issuing office'), r.pick(['臺北市區監理所', '新竹區監理所', '臺中區監理所', '高雄市區監理處'])],
        [p.L('戶籍地址', 'Registered address'), fakeAddress(r)],
      ];
  for (const [l, v] of fields) {
    if (!p.fitsY(y + 26, f)) break;
    p.put(l, pad, y, f - 1, 'label', {}, colW);
    if (r.chance(0.1)) p.put(p.L('請輸入', 'Enter value'), pad + 8, y + 20, f, 'placeholder', {}, colW - 16);
    else p.put(v, pad + 8, y + 20, f, 'input_value', {}, colW - 16);
    y += 50;
  }
  if (p.fitsY(y, f)) {
    p.put(p.L('重新拍攝', 'Retake'), pad, y + 6, f, 'text');
    p.put(p.L('確認無誤', 'Confirm'), pad + 120, y + 6, f, 'text');
  }
  if (!two) return;
  const rx = pad + colW + 30;
  let ry = 56;
  p.put(p.L('核驗狀態', 'Checks'), rx, ry, f + 1, 'text');
  ry += 30;
  const checks = [
    [p.L('影像清晰度', 'Image quality'), p.L('通過', 'Pass')],
    [p.L('證件效期', 'Validity'), p.L('有效', 'Valid')],
    [p.L('黑名單', 'Blocklist'), p.L('無紀錄', 'No match')],
    [p.L('人臉比對', 'Face match'), `${r.int(82, 99)}%`],
    [p.L('駕齡', 'Years licensed'), `${r.int(1, 30)} ${p.L('年', 'yrs')}`],
  ] as const;
  for (const [l, v] of checks) {
    p.put(l, rx, ry, f, 'label', {}, 140);
    p.put(v, rx + 150, ry, f, 'text');
    ry += 26;
  }
  ry += 10;
  p.put(`${p.L('預約', 'Booking')} ${resNo(r)}`, rx, ry, f, 'text');
  ry += 26;
  p.put(`${p.L('核驗人員', 'Verified by')} ${staffShort(r)}`, rx, ry, f, 'pii_value', { inline: true });
}

// ---------------- 16. 押金與預授權 ----------------
function depositPreauth(p: Page): void {
  const { r, pad } = p;
  const br = r.pick(BRANCHES);
  let y = header(p, r.pick(RENTALS), p.L(`押金管理 · ${br[0]}`, `Deposits · ${br[1]}`));
  const f = p.f;
  const drawer = p.dev === 'desktop' && r.chance(0.6);
  const right = drawer ? p.W - 440 : p.W - pad;
  const W = right - pad;
  const cols = [pad, pad + W * 0.18, pad + W * 0.36, pad + W * 0.56, pad + W * 0.7, pad + W * 0.84];
  if (r.chance(0.7)) {
    p.row(y, f, cols, [[p.L('租約', 'Agreement'), 'label'], [p.L('承租人', 'Renter'), 'label'], [p.L('卡號', 'Card'), 'label'], [p.L('授權碼', 'Auth code'), 'label'], [p.L('預授權', 'Hold'), 'label'], [p.L('狀態', 'Status'), 'label']], right);
    y += 26;
  }
  while (p.fitsY(y, f)) {
    p.row(y, f, cols, [
      [agreementNo(r), 'text'],
      [person(r, p.lang), 'pii_value'],
      [maskedCard(r), 'card'],
      [r.digits(6), 'text'],
      [withCommas(r.pick([3000, 5000, 10000, 15000, 20000])), 'other_amount'],
      [r.pick([p.L('已預授權', 'Held'), p.L('已請款', 'Captured'), p.L('已釋放', 'Released')]), 'text'],
    ], right);
    y += 26;
  }
  if (!drawer) return;
  const dx = p.W - 420;
  let dy = 70;
  const dw = 400;
  p.put(p.L('押金明細', 'Deposit detail'), dx, dy, f + 2, 'text');
  p.put('✕', p.W - pad - 14, dy, f + 2, 'text');
  dy += 34;
  const corp = r.chance(0.5);
  const rows: [string, string, Parameters<Page['lv']>[5]][] = [
    [p.L('承租人', 'Renter'), person(r, p.lang), 'pii_value'],
    [p.L('持卡人', 'Cardholder'), nameEn(r).toUpperCase(), 'pii_value'],
    [p.L('卡號', 'Card'), r.chance(0.5) ? maskedCard(r) : maskMiddle(r.pick(['4000', '5555', '3566']) + r.digits(12), 4, 4, '*'), 'card'],
    [p.L('效期', 'Expiry'), `${String(r.int(1, 12)).padStart(2, '0')}/${r.int(27, 31)}`, 'text'],
    [p.L('授權碼', 'Auth code'), r.digits(6), 'text'],
    [p.L('預授權金額', 'Hold amount'), moneyN(r, r.pick([5000, 10000, 20000]), 'ntd_prefix'), 'other_amount'],
    [p.L('已請款', 'Captured'), moneyN(r, Math.round(r.int(0, 4000) / 10) * 10, 'ntd_prefix'), 'other_amount'],
    [p.L('預計釋放', 'Release by'), dateStr(r), 'text'],
  ];
  if (corp) {
    rows.push([p.L('企業月結', 'Corporate account'), r.pick(['駿達物流', 'Northwind Trading', '宏岳營造']), 'text']);
    rows.push([p.L('押金餘額', 'Deposit balance'), moneyN(r, Math.round(r.int(5000, 80000) / 100) * 100, 'ntd_prefix'), 'balance_labeled']);
    rows.push([p.L('信用額度', 'Credit limit'), moneyN(r, r.pick([100000, 200000, 500000]), 'ntd_prefix'), 'other_amount']);
  }
  for (const [l, v, k] of rows) {
    if (!p.fitsY(dy, f)) break;
    dy = p.lv(l, v, dx, dy, f, k, { vx: dx + 120, maxW: dw - 10 });
  }
}

// ---------------- 17. 車損案件 ----------------
function damageClaim(p: Page): void {
  const { r, pad } = p;
  let y = header(p, r.pick(RENTALS), p.L('車損案件', 'Damage Claim'));
  const left = p.dev === 'desktop' ? sidebar(p, y, rentNav(p)) : pad;
  const W = p.W - pad - left;
  const f = p.f;
  p.put(`CLM-${r.int(25, 26)}-${r.digits(5)}`, left, y, f + 4, 'text');
  p.put(r.pick([p.L('審核中', 'Under review'), p.L('待報價', 'Awaiting quote'), p.L('已結案', 'Closed')]), left + 220, y + 4, f, 'text');
  y += 38;
  const x2 = left + W / 2;
  const L1: [string, string, Parameters<Page['lv']>[5]][] = [
    [p.L('車牌', 'Plate'), rentalPlate(r), 'pii_value'],
    [p.L('租約', 'Agreement'), agreementNo(r), 'text'],
    [p.L('承租人', 'Renter'), person(r, p.lang), 'pii_value'],
    [p.L('電話', 'Phone'), fakeMobile(r), 'phone'],
    [p.L('證號', 'ID no.'), maskedId(r, fakeTwId(r)), 'id_number'],
  ];
  const L2: [string, string, Parameters<Page['lv']>[5]][] = [
    [p.L('保險公司', 'Insurer'), r.pick(['海峽產險', '中環產物保險', 'Harbor Mutual']), 'text'],
    [p.L('保單號碼', 'Policy no.'), policyNo(r), 'account'],
    [p.L('出險日期', 'Date of loss'), dateStr(r), 'text'],
    [p.L('自負額', 'Deductible'), moneyN(r, r.pick([3000, 5000, 10000]), 'ntd_prefix'), 'other_amount'],
    [p.L('估修金額', 'Repair estimate'), money(r, 4000, 90000, 'ntd_prefix'), 'other_amount'],
  ];
  let y1 = y;
  for (const [l, v, k] of L1) y1 = p.lv(l, v, left, y1, f, k, { vx: left + 100, maxW: x2 - left - 10 });
  let y2 = y;
  for (const [l, v, k] of L2) y2 = p.lv(l, v, x2, y2, f, k, { vx: x2 + 110 });
  y = Math.max(y1, y2) + 10;
  p.put(p.L('事故經過', 'Incident description'), left, y, f + 1, 'text');
  y += 26;
  const injury = r.chance(0.5);
  const zh = p.lang === 'zh' || (p.lang === 'mix' && r.chance(0.6));
  const where = zh ? r.pick(['台 61 線北上 42K', '國道 1 號 南下 85K', '台中市西屯區市政路口', '花蓮縣台 9 線']) : r.pick(['Prov. Hwy 61 N 42K', 'Fwy 1 S 85K', 'Shizheng Rd junction', 'Hwy 9 Hualien']);
  const story = zh ? `${dateStr(r)} 於${where}追撞前車，前保桿與水箱護罩受損` : `On ${dateStr(r)} rear-ended a car at ${where}; front bumper and grille damaged`;
  const inj = zh ? r.pick(['，承租人頸部扭傷送醫', '，副駕駛右手骨折住院', '，駕駛頭部撞擊輕微腦震盪']) : r.pick(['; renter treated for whiplash', '; passenger fractured right wrist', '; driver mild concussion']);
  const segs: Seg[] = injury ? [[story + inj, 'pii_value']] : [story];
  y = p.note(segs, left, y, f, W, 'text', 4);
  y += 6;
  if (p.fitsY(y, f)) {
    p.put(p.L('對方資料', 'Third party'), left, y, f + 1, 'text');
    y += 26;
  }
  if (p.fitsY(y, f)) {
    p.row(y, f, [left, left + W * 0.25, left + W * 0.5, left + W * 0.75], [[fakeName(r), 'pii_value'], [fakeMobile(r), 'phone'], [plate(r), 'pii_value'], [r.pick(['海峽產險', 'Harbor Mutual']), 'text']]);
    y += 34;
  }
  if (p.fitsY(y, f)) {
    p.lv(p.L('指定修理廠', 'Repair shop'), `${r.pick(SHOPS)}（${shopAddress(r)}）`, left, y, f, 'text', { vx: left + 110 });
    y += 30;
  }
  for (let i = 0; i < 4 && p.fitsY(y, f); i++) {
    p.put(`IMG_${r.digits(4)}.jpg`, left + i * 150, y, f - 1, 'text', {}, 140);
  }
}

// ---------------- 18. 車隊看板 ----------------
function fleetBoard(p: Page): void {
  const { r, pad } = p;
  const br = r.pick(BRANCHES);
  let y = header(p, r.pick(RENTALS), p.L(`車輛狀態 · ${br[0]}`, `Fleet · ${br[1]}`));
  const f = p.f;
  const stats = [[p.L('可出租', 'Available'), r.int(3, 40)], [p.L('出租中', 'On rent'), r.int(10, 90)], [p.L('保養中', 'In service'), r.int(0, 9)], [p.L('清潔中', 'Cleaning'), r.int(0, 9)]] as const;
  let sx = pad;
  for (const [l, v] of stats) {
    const b = p.put(`${l} ${v}`, sx, y, f + 1, 'text', {}, 200);
    sx += (b ? b.rect.w : 0) + 40;
  }
  y += 34;
  const W = p.W - pad * 2;
  const phone = p.dev === 'phone';
  const cols = phone ? [pad, pad + W * 0.32, pad + W * 0.66] : [pad, pad + W * 0.08, pad + W * 0.18, pad + W * 0.33, pad + W * 0.43, pad + W * 0.54, pad + W * 0.63, pad + W * 0.72, pad + W * 0.82];
  if (!phone && r.chance(0.7)) {
    p.row(y, f, cols, [p.L('車號', 'Fleet no.'), p.L('車牌', 'Plate'), p.L('車型', 'Model'), p.L('車種', 'Class'), p.L('狀態', 'Status'), p.L('車位', 'Spot'), p.L('里程', 'Odo'), p.L('下次保養', 'Next svc'), p.L('目前承租人', 'Current renter')].map((h) => [h, 'label'] as const));
    y += 26;
  }
  while (p.fitsY(y, f)) {
    const st = r.int(0, 3);
    const status = [p.L('可出租', 'Available'), p.L('出租中', 'On rent'), p.L('保養中', 'In service'), p.L('清潔中', 'Cleaning')][st] ?? '';
    if (phone) {
      p.row(y, f, cols, [[fleetNo(r), 'text'], [rentalPlate(r), 'pii_value'], [status, 'text']]);
      y += 24;
      if (st === 1 && p.fitsY(y, f)) {
        p.lv(p.L('承租人', 'Renter'), person(r, p.lang), pad + 10, y, f - 1, 'pii_value', { inline: true });
        y += 22;
      }
      y += 6;
      continue;
    }
    p.row(y, f, cols, [
      [fleetNo(r), 'text'],
      [rentalPlate(r), 'pii_value'],
      [r.pick(MODELS), 'text'],
      [r.pick(RENT_CLASS), 'text'],
      [status, 'text'],
      [st === 1 ? '—' : `P${r.int(1, 3)}-${String(r.int(1, 150)).padStart(3, '0')}`, 'text'],
      [km(r, 1000, 120000), 'text'],
      [dateStr(r), 'text'],
      st === 1 ? [person(r, p.lang), 'pii_value'] : null,
    ]);
    y += 26;
  }
}

export const LAYOUTS_B: readonly LayoutDef[] = [
  { name: 'z12_estimate', devs: ['desktop', 'tablet'], langs: ['zh', 'en', 'mix'], fn: estimate },
  { name: 'z12_invoice_payment', devs: ['desktop', 'tablet'], langs: ['zh', 'zh', 'en'], fn: invoicePayment },
  { name: 'z12_service_history', devs: ['desktop', 'tablet', 'phone'], langs: ['zh', 'en', 'mix'], fn: serviceHistory },
  { name: 'z12_recall_list', devs: ['desktop', 'tablet'], langs: ['zh', 'en', 'mix'], fn: recallList },
  { name: 'z12_tire_storage', devs: ['tablet', 'phone'], langs: ['zh', 'zh', 'en'], fn: tireStorage, noise: 0.08 },
  { name: 'z12_handover_checklist', devs: ['tablet', 'phone'], langs: ['zh', 'en', 'mix'], fn: handoverChecklist, noise: 0.06 },
  { name: 'z12_license_verify', devs: ['tablet', 'desktop', 'phone'], langs: ['zh', 'en', 'mix'], fn: licenseVerify, noise: 0.1 },
  { name: 'z12_deposit_preauth', devs: ['desktop', 'tablet'], langs: ['zh', 'en', 'mix'], fn: depositPreauth },
  { name: 'z12_damage_claim', devs: ['desktop', 'tablet'], langs: ['zh', 'en', 'mix'], fn: damageClaim },
  { name: 'z12_fleet_board', devs: ['desktop', 'phone'], langs: ['zh', 'en', 'mix'], fn: fleetBoard },
];

export { fakeLandline, roleEmail, invNo, honorific };
