/** z13 版型（第三批）：供應商帳單、派車、飯店配房看板、電子機票收據、系統日誌、機場集合、遊覽車座位表、護照保管、行程編輯、分公司儀表板、新增旅客表單、異動申請、員工登入、名單匯入預覽。 */
import type { TruthKind } from '../schema.js';
import { Rng, textWidth, withCommas } from '../fake.js';
import { newPage, columns, table, c, type Cell, type Seg } from './kit.js';
import { deskChrome, phoneChrome } from './chrome.js';
import type { Builder } from './layouts-a.js';
import { kvRows, type KV } from './layouts-b.js';
import * as D from './data.js';

function right(b: { rect: { x: number; w: number } } | null, fallback: number): number {
  return b ? b.rect.x + b.rect.w : fallback;
}

const SUPPLIERS = ['札幌白樺巴士', 'Harbor Breeze Hotel', 'Golden Lotus Restaurant', '雪國地接社', 'Danube Coach s.r.o.', 'Hoi An Lantern DMC', '京都嵐山料亭', 'Alpine Rail Tours GmbH', '首爾韓光觀光', 'Tasman Coachlines'];
const BANKS = ['北洋第一銀行', '雲海商業銀行', 'Bohemia Credit Bank', 'Mekong Trade Bank', 'Alpen Volksbank'];

// ---------------------------------------------------------------- 17. 供應商帳單
export const supplierInvoices: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop'], ['zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('供應商帳單', 'Supplier invoices'));
  let y = a.y;
  let x = a.x;
  for (const s of [p.tr('待付款 23', 'Unpaid 23'), p.tr('本週到期 6', 'Due this week 6'), p.tr('已付款', 'Paid')]) {
    const b = p.t(s, x, y, f, 'text');
    x = right(b, x) + 26;
  }
  y += p.lh() + 16;
  const drawer = r.chance(0.5);
  const tw = drawer ? a.w * 0.58 : a.w;
  const ratios = drawer ? [1.5, 1.1, 1.0, 0.5, 1.0, 0.8] : [1.5, 1.1, 1.1, 0.5, 1.0, 0.9, 0.8, 1.6];
  const cols = columns(a.x, tw, ratios);
  const header = (p.zh ? ['供應商', '發票號碼', '團號', '幣別', '金額', '到期日', '狀態', '匯款帳號'] : ['Supplier', 'Invoice', 'Tour', 'Cur.', 'Amount', 'Due', 'Status', 'Remit to']).slice(0, ratios.length);
  const rows: Cell[][] = [];
  for (let i = 0; i < r.int(12, 28); i++) {
    const cur = r.pick(['JPY', 'EUR', 'USD', 'VND', 'KRW', 'TWD']);
    const amt = cur === 'JPY' || cur === 'KRW' ? D.price(r, 80000, 4800000, 1000) : cur === 'VND' ? D.price(r, 5000000, 90000000, 10000) : D.price(r, 300, 48000, 10);
    const [m, d] = D.md(r);
    const acct = r.pick([`${r.pick(BANKS)} ${r.digits(7)}`, `CZ${r.digits(2)} ${r.digits(4)} ${r.digits(4)} ${r.digits(4)} ${r.digits(4)}`, `****${r.digits(4)}`]);
    const row: Cell[] = [
      c(r.pick(SUPPLIERS)), c(D.supplierInv(r)), c(D.tourCode(r, r.pick(D.TOURS), m, d)), c(cur), c(withCommas(amt), 'other_amount'),
      c(D.dateFmt(r, m, d, 1)), c(r.pick(p.zh ? ['待審核', '待付款', '已付款', '已退回'] : ['Review', 'Unpaid', 'Paid', 'Rejected'])),
      c(acct, 'account'),
    ];
    rows.push(row.slice(0, ratios.length));
  }
  table(p, cols, y, header, rows, f, Math.round(f * 2.2), { bottom: a.bottom });
  if (drawer) {
    const dx = a.x + tw + 24;
    const dw = a.w - tw - 24;
    let yy = y;
    const sup = r.pick(SUPPLIERS);
    p.t(sup, dx, yy, f + 2, 'text', { maxW: dw });
    yy += p.lh(f + 2) + 4;
    p.t(`${p.tr('發票', 'Invoice')} ${D.supplierInv(r)}　${p.tr('統編／稅號', 'Tax ID')} ${r.digits(8)}`, dx, yy, f - 1, 'text', { maxW: dw });
    yy += p.lh(f - 1) + 14;
    yy = kvRows(p, [
      [p.tr('聯絡人', 'Contact'), r.chance(0.5) ? D.westName(r) : D.fakeName(r), 'pii_value'],
      [p.tr('電話', 'Phone'), D.fakeLandline(r), 'phone'],
      ['Email', D.email(r), 'email'],
    ], dx, yy, 96, dw - 100, f, 8);
    // 帳務信箱是組織的角色信箱 → email + optional（v3.1 第 3 條）
    p.t(p.tr('帳務信箱', 'Billing'), dx, yy, f, 'label', { maxW: 88 });
    p.t(D.roleEmail(r), dx + 96, yy, f, 'email', { optional: true, maxW: dw - 100 });
    yy += p.lh() + 8;
    yy += 8;
    const cur = r.pick(['JPY', 'EUR', 'USD']);
    const lines = r.int(2, 5);
    let tot = 0;
    for (let i = 0; i < lines; i++) {
      const q = r.int(1, 30);
      const u = cur === 'JPY' ? D.price(r, 2000, 180000, 100) : D.price(r, 10, 900, 1);
      tot += q * u;
      p.t(r.pick(p.zh ? ['45 人座巴士 × 日', '午餐 團體桌', '雙人房 × 晚', '導遊費', '門票'] : ['45-seat coach × day', 'Group lunch', 'Twin room × night', 'Guide fee', 'Admission']), dx, yy, f - 1, 'text', { maxW: dw * 0.45 });
      p.t(`${q} × ${withCommas(u)}`, dx + dw * 0.48, yy, f - 1, 'other_amount', { maxW: dw * 0.26 });
      p.rt(withCommas(q * u), dx + dw, yy, f - 1, 'other_amount');
      yy += p.lh(f - 1) + 6;
    }
    yy += 6;
    p.t(p.tr('合計', 'Total'), dx, yy, f, 'label');
    p.rt(`${cur} ${withCommas(tot)}`, dx + dw, yy, f + 1, 'other_amount');
    yy += p.lh(f + 1) + 6;
    p.t(p.tr('匯率', 'FX rate'), dx, yy, f - 1, 'label');
    p.rt(r.pick(['0.2135', '34.52', '31.87', '0.00128']), dx + dw, yy, f - 1, 'other_amount');
    yy += p.lh(f - 1) + 10;
    p.t(p.tr('受款帳號', 'Beneficiary account'), dx, yy, f - 1, 'label');
    yy += p.lh(f - 1) + 4;
    p.t(`${r.pick(BANKS)} ${r.pick(['普通', 'Current'])} ${r.digits(7)}`, dx, yy, f, 'account', { maxW: dw });
    yy += p.lh() + 14;
    p.t(p.tr('核准付款', 'Approve'), dx, yy, f, 'text');
    p.t(p.tr('退回', 'Reject'), dx + 110, yy, f, 'text');
  }
  return p.scene('z13_supplier_invoices', false);
};

// ---------------------------------------------------------------- 18. 派車
export const coachAllocation: Builder = (r, id) => {
  const p = newPage(r, id, ['tablet', 'desktop'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('派車表', 'Coach allocation'), { nav: false });
  const t = r.pick(D.TOURS);
  const [m, d] = D.md(r);
  let y = a.y;
  p.t(`${D.tourCode(r, t, m, d)}　${p.zh ? t.zh : t.en}　${D.dateFmt(r, m, d, 0)}`, a.x, y, f + 1, 'text', { maxW: a.w });
  y += p.lh(f + 1) + 14;
  const ncol = a.w > 1000 ? 3 : 2;
  const cw = a.w / ncol;
  const ch = p.lh() * 10 + 44;
  const comp = r.pick(['白樺觀光巴士', 'Danube Coach', '韓光觀光', 'Tasman Coachlines', '大和交通']);
  for (let i = 0; i < r.int(2, 6); i++) {
    const cx = a.x + (i % ncol) * cw;
    const cy = y + Math.floor(i / ncol) * (ch + 14);
    if (cy + ch > a.bottom) break;
    let yy = cy + 8;
    const seats = r.pick([20, 28, 35, 45]);
    const hb = p.t(p.tr(`${i + 1} 號車`, `Coach ${i + 1}`), cx + 10, yy, f + 2, 'text');
    p.t(`${seats} ${p.tr('座', 'seats')}`, right(hb, cx + 60) + 12, yy + 2, f, 'text');
    yy += p.lh(f + 2) + 8;
    yy = kvRows(p, [
      [p.tr('車行', 'Operator'), comp, 'text'],
      [p.tr('車隊編號', 'Fleet no.'), D.fleetNo(r), 'text'],
      [p.tr('車牌', 'Plate'), D.plate(r), 'pii_value'],
      [p.tr('司機', 'Driver'), r.chance(0.5) ? D.fakeName(r) : D.westName(r), 'pii_value'],
      [p.tr('司機編號', 'Driver ID'), `DR-${r.digits(5)}`, 'account'],
      [p.tr('司機電話', 'Driver phone'), r.chance(0.3) ? D.fakeMobile(r) : `+81 90-${r.digits(4)}-${r.digits(4)}`, 'phone'],
      [p.tr('上車地點', 'Pickup'), `${D.hm(r)} ${r.pick(p.zh ? ['飯店大廳', '新千歲機場 3 號出口', '京都駅八条口', '明洞站 6 號出口'] : ['Hotel lobby', 'Airport exit 3', 'Station south gate'])}`, 'text'],
      [p.tr('乘客', 'Pax'), `${r.int(10, seats)}/${seats}`, 'text'],
    ], cx + 10, yy, 96, cw - 120, f - 1, 5);
  }
  return p.scene('z13_coach_allocation', false);
};

// ---------------------------------------------------------------- 19. 飯店配房看板
export const hotelAllocation: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop'], ['zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('飯店配房看板', 'Hotel allotment board'));
  const panel = r.chance(0.55);
  const bw = panel ? a.w - 330 : a.w;
  const nights = r.int(4, 8);
  const [m, d] = D.md(r);
  const lw = 150;
  const cw = (bw - lw) / nights;
  let y = a.y;
  for (let i = 0; i < nights; i++) {
    const [mm, dd] = D.addDays(m, d, i);
    p.t(D.dateFmt(r, mm, dd, 1), a.x + lw + i * cw + 6, y, f - 1, 'label', { maxW: cw - 10 });
  }
  y += p.lh(f - 1) + 10;
  const rowH = p.lh(f - 2) * 3 + 16;
  const hotels = Array.from({ length: 4 }, () => D.hotel(r));
  while (y + rowH < a.bottom) {
    const t = r.pick(D.TOURS);
    p.t(D.tourCode(r, t, m, d), a.x, y + 4, f - 1, 'text', { maxW: lw - 10 });
    p.t(`${r.int(16, 40)} ${p.tr('人', 'pax')}`, a.x, y + 4 + p.lh(f - 1) + 2, f - 2, 'text');
    const start = r.int(0, 2);
    for (let i = start; i < nights; i++) {
      if (r.chance(0.15)) continue;
      const h = r.pick(hotels);
      const cx = a.x + lw + i * cw + 6;
      p.t(p.zh ? h.zh : h.en, cx, y + 4, f - 2, 'text', { maxW: cw - 12 });
      p.t(`TWN ${r.int(4, 18)} / SGL ${r.int(0, 3)}`, cx, y + 4 + p.lh(f - 2) + 1, f - 2, 'text', { maxW: cw - 12 });
      p.t(r.pick(['OK', 'OK', 'RQ', 'WL', 'OK']), cx, y + 4 + 2 * (p.lh(f - 2) + 1), f - 2, 'text');
    }
    y += rowH;
  }
  if (panel) {
    const px = a.x + bw + 20;
    const pw = 310;
    const h = r.pick(hotels);
    let yy = a.y;
    p.t(p.zh ? h.zh : h.en, px, yy, f + 2, 'text', { maxW: pw });
    yy += p.lh(f + 2) + 4;
    p.t(h.addr, px, yy, f - 1, 'text', { maxW: pw });
    yy += p.lh(f - 1) + 12;
    const items: KV[] = [
      [p.tr('訂房窗口', 'Reservations'), r.chance(0.5) ? D.westName(r) : D.fakeName(r), 'pii_value'],
      [p.tr('電話', 'Tel'), h.tel, 'phone'],
      ['Email', D.email(r), 'email'],
      [p.tr('保留房', 'Allotment'), p.tr(`${r.int(10, 40)} 間`, `${r.int(10, 40)} rooms`), 'text'],
      [p.tr('釋出期限', 'Release'), D.dateFmt(r, m, Math.max(1, d - 14), 1), 'text'],
      [p.tr('團體價', 'Group rate'), `JPY ${withCommas(D.price(r, 9000, 42000, 500))}`, 'other_amount'],
      [p.tr('取消規定', 'Cancellation'), p.tr('入住前 14 日 30%', '30% within 14 days'), 'text'],
    ];
    kvRows(p, items, px, yy, 96, pw - 100, f, 8);
  }
  return p.scene('z13_hotel_allocation', false);
};

// ---------------------------------------------------------------- 20. 電子機票收據
export const eticketReceipt: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop', 'tablet'], ['en', 'en', 'mix']);
  const f = p.font;
  // PDF 檢視器
  p.t(`eticket_${D.pnr(r)}.pdf`, 16, 12, 13, 'text');
  p.t(`${r.int(1, 2)} / 2`, p.W / 2 - 20, 12, 13, 'text');
  p.t(`${r.pick([90, 100, 125])}%`, p.W - 80, 12, 13, 'text');
  const al = r.pick(D.AIRLINES);
  const x0 = Math.max(24, (p.W - 900) / 2);
  const w = Math.min(900, p.W - 48);
  let y = 56;
  p.t(al.en.toUpperCase(), x0, y, f + 6, 'text');
  y += p.lh(f + 6) + 6;
  p.t('ELECTRONIC TICKET ITINERARY / RECEIPT', x0, y, f + 1, 'text', { maxW: w });
  y += p.lh(f + 1) + 18;
  const inline = r.chance(0.5);
  const fields: KV[] = [
    ['Passenger name', D.passName(r), 'pii_value'],
    ['Ticket number', D.ticketNo(r, al.prefix), 'text'],
    ['Booking reference', D.pnr(r), 'text'],
    ['Frequent flyer', D.ffNo(r, al.code), 'account'],
    ['Issuing agent', r.pick(D.AGENCIES_EN), 'text'],
    ['IATA', `${r.digits(2)}-${r.digits(1)} ${r.digits(4)} ${r.digits(1)}`, 'text'],
    ['Date of issue', D.dateFmt(r, 12, r.int(1, 16), 2) + '26', 'text'],
  ];
  if (inline) {
    fields.forEach(([l, v, k], i) => {
      const fx = x0 + (i % 2) * (w / 2);
      const fy = y + Math.floor(i / 2) * (p.lh() + 8);
      p.t(`${l}: ${v}`, fx, fy, f, k, { inline: k !== 'text', maxW: w / 2 - 12 });
    });
    y += Math.ceil(fields.length / 2) * (p.lh() + 8) + 14;
  } else {
    y = kvRows(p, fields, x0, y, 170, w - 180, f, 6) + 12;
  }
  const cols = columns(x0, w, [0.9, 0.8, 1.2, 1.2, 0.6, 0.6, 0.5, 0.6, 0.7]);
  const header = ['Date', 'Flight', 'From', 'To', 'Dep', 'Arr', 'Class', 'Bag', 'Status'];
  const t = r.pick(D.TOURS);
  const [m, d] = D.md(r);
  const fn = r.int(100, 899);
  const rows: Cell[][] = [
    [c(D.dateFmt(r, m, d, 2)), c(`${al.code} ${fn}`), c(`TAIPEI TPE T${r.int(1, 2)}`), c(t.dest), c(D.hm(r)), c(D.hm(r)), c('Y'), c('23K'), c('OK')],
    [c(D.dateFmt(r, ...D.addDays(m, d, t.days - 1), 2)), c(`${al.code} ${fn + 1}`), c(t.dest), c('TAIPEI TPE'), c(D.hm(r)), c(D.hm(r)), c('Y'), c('23K'), c('OK')],
  ];
  y = table(p, cols, y, header, rows, f - 1, Math.round(f * 2)) + 16;
  const fare = D.price(r, 8000, 42000);
  const tax = D.price(r, 900, 4200, 10);
  // 付款方式：卡號（含遮蔽後只剩末四碼）→ card；CASH／INVOICE 不是卡號 → text
  const fopKind = r.int(0, 3);
  const fop: readonly [string, TruthKind] = fopKind === 0
    ? [`CC VI XXXXXXXXXXXX${r.digits(4)}`, 'card']
    : fopKind === 1
      ? [`CC CA ${r.digits(4)}`, 'card']
      : fopKind === 2
        ? ['CASH', 'text']
        : [`INVOICE ${r.pick(D.AGENCIES_EN).split(' ')[0]?.toUpperCase() ?? ''}`, 'text'];
  y = kvRows(p, [
    ['Fare', `TWD ${withCommas(fare)}`, 'other_amount'],
    ['Taxes / fees', `TWD ${withCommas(tax)}`, 'other_amount'],
    ['Total', `TWD ${withCommas(fare + tax)}`, 'other_amount'],
    ['Form of payment', fop[0], fop[1]],
    ['Endorsements', r.pick(['NON-END/NON-REF', 'VALID ON FW ONLY/CHNG FEE APPLY', 'GRP FARE NON-REF']), 'text'],
    ['Tour code', `IT26${al.code}${r.digits(3)}`, 'text'],
  ], x0, y, 170, w - 180, f - 1, 6);
  y += 10;
  p.para([`Notice: carriage and other services provided by the carrier are subject to conditions of contract. Baggage allowance ${r.pick(['23 kg', '2PC', '30 kg'])} per passenger.`], x0, y, f - 2, w);
  return p.scene('z13_eticket_receipt', false);
};

// ---------------------------------------------------------------- 21. 系統日誌
export const auditLog: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop'], ['en', 'mix']);
  const f = r.pick([12, 13]);
  const a = deskChrome(p, p.tr('系統日誌', 'Audit log'), { nav: false });
  let y = a.y;
  let x = a.x;
  for (const s of ['Level: ALL', 'Module: *', 'Last 24h']) {
    const b = p.t(s, x, y, p.font, 'text');
    x = right(b, x) + 24;
  }
  p.t(p.tr('搜尋 user、ip、單號…', 'Filter by user, ip, ref…'), x + 20, y, p.font, 'placeholder', { maxW: a.x + a.w - x - 30 });
  y += p.lh(p.font) + 16;
  const lh = Math.round(f * 1.2) + 5;
  let sec = r.int(0, 3000);
  const day = r.int(10, 16);
  while (y + lh < a.bottom) {
    sec += r.int(1, 90);
    const ts = `2026-12-${String(day)} ${String(8 + Math.floor(sec / 3600) % 14).padStart(2, '0')}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}.${r.digits(3)}`;
    const k = r.int(0, 13);
    const u = D.staffUser(r);
    let s: string;
    let kd: TruthKind;
    switch (k) {
      case 0: s = `INFO  [auth] login ok user=${u} ip=${D.ip(r)}`; kd = 'account'; break;
      case 1: s = `WARN  [auth] login failed user=${u} ip=${D.ip(r)} reason=bad_password`; kd = 'account'; break;
      case 2: s = `INFO  [export] manifest ${D.tourCode(r, r.pick(D.TOURS), 12, r.int(1, 28))} exported by ${u} (${r.int(10, 40)} rows)`; kd = 'account'; break;
      case 3: s = `INFO  [booking] ${D.bookingNo(r)} status DEPOSIT->PAID amount=${D.price(r, 10000, 200000)}`; kd = 'text'; break;
      case 4: { const pp = D.twPassport(r); s = `INFO  [pax] passport updated old=${pp.slice(0, 2)}****${pp.slice(6)} new=${D.twPassport(r)}`; kd = 'id_number'; break; }
      case 5: s = `INFO  [sms] sent to ${D.maskPhone(r, D.fakeMobile(r))} template=DEPARTURE_REMINDER`; kd = 'phone'; break;
      case 6: s = `INFO  [payment] card ****${r.digits(4)} approval A${r.digits(5)} ok`; kd = 'card'; break;
      case 7: s = `INFO  [job] nightly BSP reconciliation done in ${r.int(5, 90)}.${r.int(0, 9)} s`; kd = 'text'; break;
      case 8: s = `INFO  [mail] to ${D.email(r)} subject=departure_notice`; kd = 'email'; break;
      case 9: s = `DEBUG [api] GET /v1/tours?dep=2026-12 200 ${r.int(8, 400)}ms`; kd = 'text'; break;
      case 10: s = `WARN  [webhook] secret rotated new=whsec_${r.digits(4)}${D.pnr(r).toLowerCase()}${r.digits(4)}`; kd = 'password'; break;
      case 11: s = `INFO  [ticket] ${r.pick(D.AIRLINES).prefix}-${r.digits(10)} issued PNR ${D.pnr(r)}`; kd = 'text'; break;
      case 12: s = `INFO  [crm] customer ${D.custNo(r)} merged into ${D.custNo(r)} by ${u}`; kd = 'account'; break;
      default: s = `ERROR [gds] timeout after 30000ms session=${r.digits(6)} retry=${r.int(1, 3)}`; kd = 'text'; break;
    }
    p.t(`${ts}  ${s}`, a.x, y, f, kd, { inline: kd !== 'text', maxW: a.w });
    y += lh;
  }
  return p.scene('z13_audit_log', false, 0.04);
};

// ---------------------------------------------------------------- 22. 機場集合（領隊手機）
export const airportCheckin: Builder = (r, id) => {
  const p = newPage(r, id, ['phone'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = phoneChrome(p, p.tr(`機場集合 TPE T${r.int(1, 2)}`, `Airport meet TPE T${r.int(1, 2)}`));
  const total = r.int(16, 36);
  const done = r.int(Math.floor(total / 2), total);
  let y = a.y;
  p.t(p.tr(`已報到 ${done}/${total}`, `Checked in ${done}/${total}`), a.x, y, f + 2, 'text');
  p.rt(p.tr(`集合 ${D.hm(r)}　櫃台 ${r.int(1, 12)}`, `Meet ${D.hm(r)} · Ctr ${r.int(1, 12)}`), a.x + a.w, y + 2, f - 1, 'text');
  y += p.lh(f + 2) + 16;
  const al = r.pick(D.AIRLINES);
  while (y < a.bottom - p.lh() * 3) {
    const ok = r.chance(done / total);
    p.icon(a.x, y + 2, 18);
    const nb = p.t(r.chance(0.5) ? D.fakeName(r) : D.passName(r, false), a.x + 26, y, f, 'pii_value', { maxW: a.w * 0.55 });
    p.rt(ok ? p.tr('已報到', 'In') : p.tr('未到', 'Missing'), a.x + a.w, y, f - 1, 'text');
    void nb;
    y += p.lh() + 4;
    if (ok) {
      const sb = p.t(`${p.tr('座位', 'Seat')} ${r.int(20, 60)}${r.pick(['A', 'C', 'D', 'G', 'H', 'K'])}`, a.x + 26, y, f - 2, 'text');
      const bb = p.t(p.tr(`行李 ${r.int(0, 2)} 件`, `${r.int(0, 2)} bag(s)`), right(sb, a.x + 90) + 12, y, f - 2, 'text');
      p.t(D.bagTag(r, al.code), right(bb, a.x + 170) + 12, y, f - 2, 'text');
    } else {
      p.t(D.fakeMobile(r), a.x + 26, y, f - 1, 'phone');
      p.icon(a.x + a.w - 22, y, 20);
    }
    y += p.lh(f - 1) + 14;
  }
  p.t(p.tr('全部報到後通知公司', 'Notify office when all checked in'), a.x, a.bottom - p.lh(), f - 1, 'text');
  return p.scene('z13_airport_checkin', false);
};

// ---------------------------------------------------------------- 23. 遊覽車座位表
export const coachSeating: Builder = (r, id) => {
  const p = newPage(r, id, ['tablet', 'tablet', 'desktop'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('座位表', 'Seating plan'), { nav: false });
  let y = a.y;
  const hb = p.t(p.tr(`${r.int(1, 3)} 號車`, `Coach ${r.int(1, 3)}`), a.x, y, f + 2, 'text');
  const pb = p.t(D.plate(r), right(hb, a.x + 60) + 16, y + 2, f, 'pii_value');
  p.t(p.tr('45 座', '45 seats'), right(pb, a.x + 180) + 16, y + 2, f, 'text');
  y += p.lh(f + 2) + 14;
  p.t(p.tr('司機', 'Driver'), a.x, y, f - 1, 'label');
  const dn = p.t(D.fakeName(r), a.x + 50, y, f - 1, 'pii_value');
  p.t(p.tr('領隊', 'TL'), right(dn, a.x + 120) + 30, y, f - 1, 'label');
  p.t(D.staffName(r, p.zh), right(dn, a.x + 120) + 70, y, f - 1, 'pii_value');
  y += p.lh(f - 1) + 16;
  const rows = 11;
  const gridW = Math.min(a.w, 760);
  const seatW = gridW / 5;
  const seatH = Math.min(Math.floor((a.bottom - y - 30) / rows), p.lh(f - 1) * 2 + 14);
  const sf = f - 1;
  for (let row = 0; row < rows; row++) {
    const cy = y + row * seatH;
    if (cy + seatH > a.bottom - 24) break;
    ['A', 'B', '', 'C', 'D'].forEach((L, ci) => {
      if (!L) return;
      const cx = a.x + ci * seatW;
      p.t(`${row + 1}${L}`, cx + 4, cy + 2, sf - 2, 'text');
      if (r.chance(0.85)) p.t(r.chance(0.6) ? D.fakeName(r) : D.passName(r, false), cx + 4, cy + 2 + p.lh(sf - 2) + 2, sf, 'pii_value', { maxW: seatW - 10 });
    });
  }
  p.t(p.tr('空位：未指定　拖曳姓名可換位', 'Blank = unassigned · drag a name to swap'), a.x, a.bottom - p.lh(f - 1), f - 1, 'text');
  return p.scene('z13_coach_seating', false);
};

// ---------------------------------------------------------------- 24. 護照保管登記
export const passportCustody: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop', 'tablet'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('護照收件登記', 'Passport custody log'));
  let y = a.y;
  const kb = p.t(p.tr(`保管中 ${r.int(10, 80)} 本`, `${r.int(10, 80)} in custody`), a.x, y, f + 1, 'text');
  p.t(p.tr(`今日歸還 ${r.int(0, 20)} 本`, `${r.int(0, 20)} returned today`), right(kb, a.x) + 30, y + 1, f, 'text');
  y += p.lh(f + 1) + 16;
  const cols = columns(a.x, a.w, [0.9, 1.0, 1.1, 1.3, 0.9, 1.0, 0.9, 0.9]);
  const header = p.zh ? ['收件日', '團號', '旅客', '護照號碼', '收件人', '保管位置', '歸還日', '簽收'] : ['Received', 'Tour', 'Traveller', 'Passport no.', 'Received by', 'Location', 'Returned', 'Signed'];
  const rows: Cell[][] = [];
  for (let i = 0; i < r.int(12, 30); i++) {
    const [m, d] = D.md(r);
    const pp = D.passport(r);
    const ret = r.chance(0.4);
    rows.push([
      c(D.dateFmt(r, m, d, 1)), c(D.tourCode(r, r.pick(D.TOURS), m, d)), c(D.anyName(r, p.zh), 'pii_value'),
      c(r.chance(0.35) ? D.maskPassport(r, pp) : pp, 'id_number'), c(D.staffName(r, p.zh), 'pii_value'),
      c(`${p.tr('保險櫃', 'Safe')} ${r.pick(['A', 'B', 'C'])}-${String(r.int(1, 24)).padStart(2, '0')}`),
      ret ? c(D.dateFmt(r, m, Math.min(28, d + 3), 1)) : c('—'),
      ret ? (r.chance(0.5) ? c(p.tr('本人', 'Self')) : c(D.fakeName(r), 'pii_value')) : c('—'),
    ]);
  }
  table(p, cols, y, r.chance(0.75) ? header : null, rows, f, Math.round(f * 2.2), { bottom: a.bottom });
  return p.scene('z13_passport_custody', false);
};

// ---------------------------------------------------------------- 25. 行程編輯
export const itineraryEditor: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop', 'tablet'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('行程編輯', 'Itinerary editor'));
  const t = r.pick(D.TOURS);
  const panel = a.w > 1000;
  const mw = panel ? a.w - 320 : a.w;
  let y = a.y;
  p.t(p.zh ? t.zh : t.en, a.x, y, f + 3, 'text', { maxW: mw });
  y += p.lh(f + 3) + 14;
  const al = r.pick(D.AIRLINES);
  const [m, d] = D.md(r);
  const acts = p.zh
    ? ['二條市場', '小樽運河', '白色戀人公園', '清水寺', '嵐山竹林', '伏見稻荷大社', '會安古城', '巴拿山', '布拉格城堡', '查理大橋', '美泉宮', '景福宮', '自由活動']
    : ['Nijo Market', 'Otaru Canal', 'Kiyomizu-dera', 'Arashiyama', 'Fushimi Inari', 'Hoi An old town', 'Ba Na Hills', 'Prague Castle', 'Charles Bridge', 'Schönbrunn', 'Gyeongbokgung', 'Free time'];
  for (let day = 1; day <= t.days; day++) {
    if (y > a.bottom - p.lh() * 4) break;
    const [mm, dd] = D.addDays(m, d, day - 1);
    p.t(`Day ${day}　${D.dateFmt(r, mm, dd, 1)}`, a.x, y, f + 1, 'text');
    y += p.lh(f + 1) + 4;
    if (day === 1) p.t(`${p.tr('桃園', 'TPE')} → ${t.dest}　${al.code} ${r.int(100, 899)}　${D.hm(r)}–${D.hm(r)}`, a.x + 16, y, f, 'text', { maxW: mw - 20 });
    else p.t([r.pick(acts), r.pick(acts), r.pick(acts)].join(' — '), a.x + 16, y, f, 'text', { maxW: mw - 20 });
    y += p.lh() + 4;
    p.t(p.tr(`早：${r.pick(['飯店內', '敬請自理'])}　午：${r.pick(['日式定食', '機上', '烤鴨風味餐'])}　晚：${r.pick(['飯店自助餐', '螃蟹吃到飽', '敬請自理'])}`, `B: ${r.pick(['hotel', 'own'])} · L: ${r.pick(['set lunch', 'on board'])} · D: ${r.pick(['buffet', 'own'])}`), a.x + 16, y, f - 1, 'text', { maxW: mw - 20 });
    y += p.lh(f - 1) + 4;
    const h = D.hotel(r);
    const hb = p.t(`${p.tr('住宿', 'Hotel')}：${p.zh ? h.zh : h.en}`, a.x + 16, y, f - 1, 'text', { maxW: mw * 0.45 });
    const ab = p.t(h.addr, right(hb, a.x + 200) + 14, y, f - 2, 'text', { maxW: mw * 0.32 });
    if (r.chance(0.4)) p.t(h.tel, right(ab, a.x + 400) + 12, y, f - 2, 'phone', { maxW: a.x + mw - right(ab, a.x + 400) - 12 });
    y += p.lh(f - 1) + 14;
  }
  if (panel) {
    const px = a.x + mw + 24;
    const pw = 296;
    let yy = a.y;
    p.t(p.tr('產品資訊', 'Product'), px, yy, f + 1, 'text');
    yy += p.lh(f + 1) + 10;
    yy = kvRows(p, [
      [p.tr('產品代碼', 'Product code'), `${t.dest}${t.days}-${r.pick(['STD', 'LUX', 'FAM'])}`, 'text'],
      [p.tr('建議售價', 'List price'), D.ntd(r, D.price(r, 19900, 159000)), 'other_amount'],
      [p.tr('訂金', 'Deposit'), D.ntd(r, r.pick([5000, 10000, 20000])), 'other_amount'],
      [p.tr('小費', 'Tips'), `${p.tr('每人每日', 'per pax/day')} ${r.pick(['JPY 1,000', 'USD 10', 'EUR 8'])}`, 'other_amount'],
      [p.tr('版本', 'Version'), `v${r.int(1, 9)}.${r.int(0, 20)}`, 'text'],
      [p.tr('產品經理', 'Product manager'), D.staffName(r, p.zh), 'pii_value'],
      [p.tr('分機', 'Ext.'), D.ext(r), 'phone'],
    ], px, yy, 100, pw - 104, f, 8);
    yy += 10;
    p.para([p.tr('最後修改：', 'Last edited by '), [D.staffName(r, p.zh), 'pii_value'], ` ${D.dateFmt(r, 12, r.int(1, 16), 0)} ${D.hm(r)}`], px, yy, f - 2, pw);
  }
  return p.scene('z13_itinerary_editor', false);
};

// ---------------------------------------------------------------- 26. 分公司儀表板
export const branchDashboard: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop', 'tablet'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('營運儀表板', 'Branch dashboard'));
  let y = a.y;
  p.t(p.zh ? `${r.pick(D.BRANCHES)}　2026 年 ${r.int(9, 12)} 月` : `${r.pick(D.BRANCHES_EN)} · ${r.pick(['Sep', 'Oct', 'Nov', 'Dec'])} 2026`, a.x, y, f + 2, 'text');
  y += p.lh(f + 2) + 14;
  const tiles: KV[] = [
    [p.tr('本月營收', 'Revenue'), D.ntd(r, D.price(r, 2000000, 48000000, 1000)), 'other_amount'],
    [p.tr('訂單數', 'Bookings'), String(r.int(40, 900)), 'text'],
    [p.tr('成團率', 'Go rate'), `${r.int(55, 98)}%`, 'text'],
    [p.tr('客單價', 'Avg. per pax'), D.ntd(r, D.price(r, 18000, 90000)), 'other_amount'],
    [p.tr('零用金餘額', 'Petty cash balance'), D.ntd(r, D.price(r, 2000, 50000)), 'balance_labeled'],
  ];
  const tw = a.w / tiles.length;
  tiles.forEach(([l, v, k], i) => {
    p.t(l, a.x + i * tw, y, f - 1, 'label', { maxW: tw - 14 });
    p.t(v, a.x + i * tw, y + p.lh(f - 1) + 6, f + 6, k, { maxW: tw - 14 });
  });
  y += p.lh(f - 1) + p.lh(f + 6) + 26;
  // 長條圖（只有軸標籤是文字）
  const chartW = a.w * 0.5;
  const months = p.zh ? ['7月', '8月', '9月', '10月', '11月', '12月'] : ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  p.t(p.tr('近 6 個月營收（百萬）', 'Revenue, last 6 months (M)'), a.x, y, f, 'text');
  const chartTop = y + p.lh() + 10;
  const chartH = 160;
  [40, 30, 20, 10, 0].forEach((v, i) => p.t(String(v), a.x, chartTop + (i * chartH) / 4 - 6, f - 2, 'text'));
  months.forEach((mo, i) => p.t(mo, a.x + 40 + i * ((chartW - 40) / 6), chartTop + chartH + 10, f - 2, 'text'));
  // 業績排行
  const rx = a.x + chartW + 30;
  const rw = a.w - chartW - 30;
  p.t(p.tr('業務排行', 'Top sales'), rx, y, f, 'text');
  const cols = columns(rx, rw, [0.3, 1.1, 0.9, 1.1, 0.6, 0.6]);
  const header = p.zh ? ['#', '姓名', '員工編號', '業績', '訂單', '達成'] : ['#', 'Name', 'Emp. no.', 'Sales', 'Orders', 'Target'];
  const rows: Cell[][] = [];
  for (let i = 0; i < 8; i++) {
    rows.push([c(String(i + 1)), c(D.staffName(r, p.zh), 'pii_value'), c(D.empNo(r), 'account'), c(withCommas(D.price(r, 200000, 6000000, 1000)), 'other_amount'), c(String(r.int(5, 120))), c(`${r.int(40, 160)}%`)]);
  }
  table(p, cols, y + p.lh() + 8, header, rows, f - 1, Math.round(f * 2), { bottom: a.bottom });
  let by = chartTop + chartH + 40;
  if (by < a.bottom - 80) {
    p.t(p.tr('熱門路線', 'Top routes'), a.x, by, f, 'text');
    by += p.lh() + 8;
    for (const t of [r.pick(D.TOURS), r.pick(D.TOURS), r.pick(D.TOURS)]) {
      if (by > a.bottom - p.lh()) break;
      p.t(p.zh ? t.zh : t.en, a.x, by, f - 1, 'text', { maxW: chartW * 0.6 });
      p.t(`${r.int(20, 400)} ${p.tr('人', 'pax')}`, a.x + chartW * 0.65, by, f - 1, 'text');
      by += p.lh(f - 1) + 8;
    }
  }
  return p.scene('z13_branch_dashboard', false);
};

// ---------------------------------------------------------------- 27. 新增旅客（個資填寫頁）
export const bookingEntryForm: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop', 'tablet', 'tablet'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('新增旅客', 'Add traveller'), { nav: false });
  const t = r.pick(D.TOURS);
  const [m, d] = D.md(r);
  let y = a.y;
  p.t(`${D.bookingNo(r)}　${D.tourCode(r, t, m, d)}　${p.zh ? t.zh : t.en}`, a.x, y, f, 'text', { maxW: a.w });
  y += p.lh() + 6;
  p.t(p.tr(`旅客 ${r.int(2, 6)} / ${r.int(6, 8)}`, `Traveller ${r.int(2, 6)} of ${r.int(6, 8)}`), a.x, y, f - 1, 'text');
  y += p.lh(f - 1) + 16;
  const fields: Array<[string, () => string, string]> = [
    [p.tr('中文姓名', 'Name (local)'), () => D.fakeName(r), p.tr('請輸入中文姓名', 'Enter name')],
    [p.tr('英文姓名（同護照）', 'Name as in passport'), () => D.passName(r, false), p.tr('例：CHEN/YICHUN', 'e.g. CHEN/YICHUN')],
    [p.tr('性別', 'Sex'), () => p.tr(r.pick(['男', '女']), r.pick(['Male', 'Female'])), p.tr('請選擇', 'Select')],
    [p.tr('出生日期', 'Date of birth'), () => D.fakeBirthday(r), 'YYYY/MM/DD'],
    [p.tr('身分證字號', 'National ID'), () => D.fakeTwId(r), p.tr('例：A123456789', 'e.g. A123456789')],
    [p.tr('護照號碼', 'Passport no.'), () => D.twPassport(r), p.tr('9 碼數字', '9 digits')],
    [p.tr('護照效期', 'Passport expiry'), () => D.expiry(r), 'YYYY/MM/DD'],
    [p.tr('國籍', 'Nationality'), () => p.tr('中華民國', 'TWN'), p.tr('請選擇', 'Select')],
    [p.tr('手機', 'Mobile'), () => D.fakeMobile(r), '09xx-xxx-xxx'],
    ['Email', () => D.email(r), 'name@example.com'],
    [p.tr('通訊地址', 'Address'), () => D.fakeAddress(r), p.tr('請輸入地址', 'Enter address')],
    [p.tr('餐食需求', 'Meal request'), () => p.tr(r.pick(['一般', '素食', '不吃牛', '兒童餐']), r.pick(['Regular', 'Vegetarian', 'No beef', 'Child meal'])), p.tr('請選擇', 'Select')],
    [p.tr('緊急聯絡人', 'Emergency contact'), () => D.fakeName(r), p.tr('姓名', 'Name')],
    [p.tr('緊急聯絡電話', 'Emergency phone'), () => D.fakeMobile(r), '09xx-xxx-xxx'],
    [p.tr('健康狀況／特殊需求', 'Health / special needs'), () => p.tr(r.pick(['無', '氣喘，隨身攜帶藥物', '行動不便需輪椅', '對海鮮過敏']), r.pick(['None', 'Asthma', 'Needs wheelchair', 'Seafood allergy'])), p.tr('選填', 'Optional')],
    [p.tr('護照影本', 'Passport copy'), () => `passport_${r.digits(4)}.jpg`, p.tr('上傳檔案', 'Upload file')],
  ];
  const ncol = a.w > 900 ? 3 : 2;
  const cw = a.w / ncol;
  const fh = p.lh(f - 1) + p.lh() + 26;
  fields.forEach(([l, v, ph], i) => {
    const fx = a.x + (i % ncol) * cw;
    const fy = y + Math.floor(i / ncol) * fh;
    if (fy + fh > a.bottom - 50) return;
    p.t(l, fx, fy, f - 1, 'label', { maxW: cw - 20 });
    const vy = fy + p.lh(f - 1) + 8;
    if (r.chance(0.2)) p.t(ph, fx + 10, vy, f, 'placeholder', { maxW: cw - 30 });
    else {
      const val = v();
      // v3.5 第 2 條：「無」／None 是空白格佔位符號 → text（即使在個資填寫頁）
      p.t(val, fx + 10, vy, f, val === '無' || val === 'None' ? 'text' : 'input_value', { maxW: cw - 30 });
    }
  });
  let bx = a.x + a.w;
  for (const s of [p.tr('儲存並新增下一位', 'Save & next'), p.tr('儲存', 'Save'), p.tr('取消', 'Cancel')]) {
    const b = p.rt(s, bx, a.bottom - p.lh(), f, 'text');
    bx = (b ? b.rect.x : bx) - 26;
  }
  return p.scene('z13_booking_entry_form', true);
};

// ---------------------------------------------------------------- 28. 異動／退團申請列表（檢視）
export const changeRequests: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('異動申請', 'Change requests'));
  let y = a.y;
  let x = a.x;
  for (const s of [p.tr('全部', 'All'), p.tr('待處理', 'Open'), p.tr('已完成', 'Done'), p.tr('退團', 'Cancellation'), p.tr('改名', 'Name change')]) {
    const b = p.t(s, x, y, f, 'text');
    x = right(b, x) + 24;
  }
  y += p.lh() + 16;
  const cols = columns(a.x, a.w, [1.0, 1.0, 1.0, 0.7, 2.2, 0.9, 0.8, 0.9]);
  const header = p.zh ? ['申請單號', '訂單編號', '旅客', '類型', '原因', '退款金額', '狀態', '承辦'] : ['Request', 'Booking', 'Traveller', 'Type', 'Reason', 'Refund', 'Status', 'Owner'];
  const rows: Cell[][] = [];
  for (let i = 0; i < r.int(12, 28); i++) {
    const tp = r.int(0, 3);
    let reason: Cell;
    if (tp === 1) reason = c(p.tr('改名為 ', 'Rename to ') + D.anyName(r, p.zh), 'pii_value', { inline: true });
    else {
      const rs: ReadonlyArray<readonly [string, string, TruthKind]> = [
        // 旅客個人情況的自由文字（健康、家庭、工作）→ pii_value（比照 v3.2 第 7 條請假原因）；作業性原因 → text
        ['工作調動無法出發', 'Cannot travel due to job transfer', 'pii_value'], ['航班取消', 'Flight cancelled', 'text'], ['改期至下一梯次', 'Move to next departure', 'text'],
        ['骨折住院', 'Hospitalised, fracture', 'pii_value'], ['確診流感', 'Tested positive for flu', 'pii_value'], ['懷孕安胎', 'Pregnancy bed rest', 'pii_value'],
        ['家中長輩過世', 'Death in the family', 'pii_value'], ['加購單人房', 'Add single room', 'text'], ['—', '—', 'text'],
      ];
      const pick = r.pick(rs);
      reason = c(p.zh ? pick[0] : pick[1], pick[2]);
    }
    const refund = tp === 0 ? D.price(r, 2000, 90000) : 0;
    rows.push([
      c(`CR${r.digits(7)}`), c(D.bookingNo(r)), c(D.anyName(r, p.zh), 'pii_value'),
      c((p.zh ? ['退團', '改名', '改期', '加購'] : ['Cancel', 'Rename', 'Re-date', 'Add-on'])[tp] as string), reason,
      refund ? c(withCommas(refund), 'other_amount') : c('—'),
      c(r.pick(p.zh ? ['待處理', '處理中', '已完成', '已駁回'] : ['Open', 'In progress', 'Done', 'Rejected'])), c(D.staffName(r, p.zh), 'pii_value'),
    ]);
  }
  table(p, cols, y, r.chance(0.8) ? header : null, rows, f, Math.round(f * 2.2), { bottom: a.bottom });
  return p.scene('z13_change_requests', false);
};

// ---------------------------------------------------------------- 29. 員工登入／兩步驟驗證
export const staffLogin: Builder = (r, id) => {
  const p = newPage(r, id, ['phone', 'desktop', 'tablet'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const cw = Math.min(400, p.W - 40);
  const x0 = (p.W - cw) / 2;
  let y = p.device === 'phone' ? 120 : Math.max(80, p.H / 2 - 240);
  if (p.device === 'phone') {
    p.t(`${r.int(7, 22)}:${String(r.int(0, 59)).padStart(2, '0')}`, 26, 12, 14, 'text');
    p.t(`${r.int(12, 99)}%`, p.W - 46, 12, 12, 'text');
  }
  p.icon(x0 + cw / 2 - 24, y - 64, 48);
  const agency = p.zh ? r.pick(D.AGENCIES) : r.pick(D.AGENCIES_EN);
  p.t(agency, x0 + cw / 2 - textWidth(agency, f + 4) / 2, y, f + 4, 'text');
  y += p.lh(f + 4) + 8;
  const sub = p.tr('員工後台登入', 'Staff back office sign-in');
  p.t(sub, x0 + cw / 2 - textWidth(sub, f) / 2, y, f, 'text');
  y += p.lh() + 30;
  const step2 = r.chance(0.5);
  if (!step2) {
    p.t(p.tr('帳號', 'Username'), x0, y, f - 1, 'label');
    y += p.lh(f - 1) + 8;
    if (r.chance(0.8)) p.t(D.staffUser(r), x0 + 10, y, f, 'account');
    else p.t(p.tr('請輸入員工帳號', 'Enter username'), x0 + 10, y, f, 'placeholder');
    y += p.lh() + 22;
    p.t(p.tr('密碼', 'Password'), x0, y, f - 1, 'label');
    y += p.lh(f - 1) + 8;
    p.t('●'.repeat(r.int(8, 14)), x0 + 10, y, f, 'password');
    p.icon(x0 + cw - 26, y, 18);
    y += p.lh() + 22;
    p.icon(x0, y + 2, 14);
    p.t(p.tr('記住我', 'Remember me'), x0 + 22, y, f - 1, 'text');
    p.rt(p.tr('忘記密碼？', 'Forgot password?'), x0 + cw, y, f - 1, 'text');
    y += p.lh() + 26;
    const bt = p.tr('登入', 'Sign in');
    p.t(bt, x0 + cw / 2 - textWidth(bt, f + 1) / 2, y, f + 1, 'text');
  } else {
    const mob = D.fakeMobile(r);
    p.para([p.tr('驗證碼已傳送至 ', 'We sent a code to '), [D.maskPhone(r, mob), 'phone'], p.tr('，請於 5 分鐘內輸入', '. It expires in 5 minutes.')], x0, y, f, cw);
    y += (p.lh() + 4) * 2 + 18;
    const code = D.otp(r);
    const filled = r.int(0, 6);
    const bw = cw / 6;
    for (let i = 0; i < 6; i++) {
      const ch = code[i] ?? '0';
      if (i < filled) p.t(ch, x0 + i * bw + bw / 2 - 6, y, f + 8, 'password');
    }
    y += p.lh(f + 8) + 26;
    p.t(p.tr(`重新傳送（${r.int(5, 59)} 秒）`, `Resend in ${r.int(5, 59)}s`), x0, y, f - 1, 'text');
    y += p.lh() + 16;
    p.t(p.tr('改用備用碼', 'Use a backup code'), x0, y, f - 1, 'text');
    if (r.chance(0.4)) {
      y += p.lh() + 12;
      p.t(`${r.digits(4)}-${r.digits(4)}`, x0 + 10, y, f, 'password');
    }
  }
  const foot = p.tr('僅限授權員工使用，所有操作均會記錄', 'Authorised staff only. All activity is logged.');
  p.t(foot, Math.max(8, p.W / 2 - textWidth(foot, 11) / 2), p.H - 30, 11, 'text', { maxW: p.W - 16 });
  return p.scene('z13_staff_login', false);
};

// ---------------------------------------------------------------- 30. 名單匯入預覽（試算表）
export const importPreview: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop'], ['zh', 'en', 'mix']);
  const f = r.pick([12, 13]);
  const a = deskChrome(p, p.tr('匯入旅客名單', 'Import travellers'), { nav: false });
  let y = a.y;
  p.t(`${p.tr('檔案', 'File')}: ${p.tr('旅客名單', 'pax_list')}_${D.tourCode(r, r.pick(D.TOURS), 12, r.int(1, 28))}.xlsx`, a.x, y, p.font, 'text', { maxW: a.w * 0.6 });
  y += p.lh(p.font) + 12;
  const rnW = 40;
  const sx = r.chance(0.5) ? r.int(30, 220) : 0;
  const viewL = a.x + rnW;
  const ratios = [1.0, 1.5, 0.5, 1.0, 1.1, 1.2, 1.6, 0.6, 1.3];
  const totalW = (a.w - rnW) * 1.25;
  const cols = columns(viewL - sx, totalW, ratios);
  const letters = 'ABCDEFGHI';
  const rowH = Math.round(f * 1.9);
  cols.forEach((col, i) => {
    const cx = col.x + col.w / 2 - 4;
    if (cx >= viewL && cx < a.x + a.w - 10) p.t(letters[i] ?? '', cx, y, f - 1, 'text');
  });
  y += rowH;
  const startRow = r.chance(0.5) ? 1 : r.int(5, 30);
  const header = p.zh ? ['姓名', '英文姓名', '性別', '生日', '護照號碼', '手機', 'Email', '房型', '備註'] : ['Name', 'Passport name', 'Sex', 'DOB', 'Passport', 'Mobile', 'Email', 'Room', 'Notes'];
  const rows: Cell[][] = [];
  if (startRow === 1) rows.push(header.map((h) => c(h, 'label')));
  const n = r.int(18, 32);
  for (let i = 0; i < n; i++) {
    const note = r.pick<readonly [string, TruthKind]>([['', 'text'], ['', 'text'], [p.tr('素食', 'veg'), 'text'], [p.tr('高血壓', 'hypertension'), 'pii_value'], [p.tr('同房 ' + D.fakeName(r), 'share w/ ' + D.westName(r)), 'pii_value'], [p.tr('VIP 客人', 'VIP'), 'text']]);
    rows.push([
      c(D.fakeName(r), 'pii_value'), c(D.passName(r, false), 'pii_value'), c(r.pick(['M', 'F'])), c(D.fakeBirthday(r), 'pii_value'),
      c(D.passport(r), 'id_number'), c(D.fakeMobile(r), 'phone'), r.chance(0.7) ? c(D.email(r), 'email') : null,
      c(r.pick(['TWN', 'DBL', 'SGL'])), note[0] ? c(note[0], note[1], note[1] === 'pii_value' && note[0].includes(' ') ? { inline: true } : {}) : null,
    ]);
  }
  const bottom = a.bottom - (p.lh(p.font) + 8) * 3;
  let ry = y;
  let rn = startRow;
  for (const row of rows) {
    if (ry + rowH > bottom) break;
    p.t(String(rn), a.x + 4, ry + (rowH - p.lh(f)) / 2, f - 1, 'text');
    table(p, cols, ry, null, [row], f, rowH, { viewL, viewR: a.x + a.w });
    ry += rowH;
    rn++;
  }
  // 驗證訊息
  let vy = bottom + 8;
  const msgs: Seg[][] = [
    [p.tr(`第 ${r.int(2, 30)} 列：護照號碼格式錯誤`, `Row ${r.int(2, 30)}: invalid passport number`)],
    [p.tr(`第 ${r.int(2, 30)} 列：身分證字號 `, `Row ${r.int(2, 30)}: national ID `), [D.fakeTwId(r), 'id_number'], p.tr(' 與第 3 列重複', ' duplicates row 3')],
    [p.tr(`第 ${r.int(2, 30)} 列：手機 `, `Row ${r.int(2, 30)}: mobile `), [D.fakeMobile(r), 'phone'], p.tr(' 少一碼', ' is missing a digit')],
    [p.tr(`共 ${n} 列，可匯入 ${n - 2} 列`, `${n} rows, ${n - 2} ready to import`)],
  ];
  for (const ms of msgs.slice(r.int(0, 2))) {
    if (vy + p.lh(p.font) > a.bottom) break;
    vy = p.para(ms, a.x, vy, p.font, a.w) + 2;
  }
  return p.scene('z13_import_preview', false);
};

export const LAYOUTS_C: ReadonlyArray<readonly [string, Builder]> = [
  ['z13_supplier_invoices', supplierInvoices],
  ['z13_coach_allocation', coachAllocation],
  ['z13_hotel_allocation', hotelAllocation],
  ['z13_eticket_receipt', eticketReceipt],
  ['z13_audit_log', auditLog],
  ['z13_airport_checkin', airportCheckin],
  ['z13_coach_seating', coachSeating],
  ['z13_passport_custody', passportCustody],
  ['z13_itinerary_editor', itineraryEditor],
  ['z13_branch_dashboard', branchDashboard],
  ['z13_booking_entry_form', bookingEntryForm],
  ['z13_change_requests', changeRequests],
  ['z13_staff_login', staffLogin],
  ['z13_import_preview', importPreview],
];

void Rng;
