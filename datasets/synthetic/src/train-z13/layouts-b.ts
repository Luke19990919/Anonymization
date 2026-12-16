/** z13 版型（第二批）：出團月曆、分房表、簽證檢核、開票佇列、收款紀錄、客戶資料、旅平險加保、領隊交接、緊急聯絡、會員查詢。 */
import type { TruthKind } from '../schema.js';
import { Rng, textWidth, withCommas } from '../fake.js';
import { Page, newPage, columns, table, c, type Cell, type Seg } from './kit.js';
import { deskChrome, phoneChrome, phoneTabs } from './chrome.js';
import type { Builder } from './layouts-a.js';
import * as D from './data.js';

export type KV = readonly [string, string, TruthKind];

/** 標籤欄＋值欄的多列資料；回傳下一列的 y。 */
export function kvRows(p: Page, items: readonly KV[], x: number, y: number, labelW: number, valueW: number, font: number, gap = 10, bottom = p.H): number {
  let yy = y;
  for (const [l, v, k] of items) {
    if (yy + p.lh(font) > bottom) break;
    p.t(l, x, yy, font, 'label', { maxW: labelW - 8 });
    // v3.5 第 2 條：空白格佔位符號一律 text
    p.t(v, x + labelW, yy, font, /^(—|-|–|N\/A|無|未填)$/.test(v) ? 'text' : k, { maxW: valueW });
    yy += p.lh(font) + gap;
  }
  return yy;
}

function right(b: { rect: { x: number; w: number } } | null, fallback: number): number {
  return b ? b.rect.x + b.rect.w : fallback;
}

// ---------------------------------------------------------------- 7. 出團月曆
export const departureCalendar: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop', 'desktop', 'tablet'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('出團月曆', 'Departure calendar'));
  const month = r.pick([12, 1, 2, 3]);
  const year = month === 12 ? 2026 : 2027;
  p.icon(a.x, a.y, 18);
  const mt = p.zh ? `${year} 年 ${month} 月` : `${D.monAbbr(month)} ${year}`;
  const mb = p.t(mt, a.x + 28, a.y, f + 3, 'text');
  p.icon(right(mb, a.x + 120) + 10, a.y, 18);
  let fx = a.x + a.w;
  for (const s of [p.tr('日本線', 'Japan'), p.tr('歐洲線', 'Europe'), p.tr('全部路線', 'All routes')]) {
    const b = p.rt(s, fx, a.y + 2, f, 'text');
    fx = (b ? b.rect.x : fx) - 20;
  }
  const panel = p.W >= 1366 && r.chance(0.75);
  const gw = panel ? a.w - 360 : a.w;
  const y0 = a.y + p.lh(f + 3) + 18;
  const cw = gw / 7;
  const wd = p.zh ? ['日', '一', '二', '三', '四', '五', '六'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  wd.forEach((w, i) => p.t(w, a.x + i * cw + 8, y0, f - 1, 'label'));
  const gy = y0 + p.lh(f - 1) + 8;
  const ch = Math.floor((a.bottom - gy) / 5);
  const first = r.int(0, 6);
  const ef = f - 2;
  const codes: string[] = [];
  for (let cell = 0; cell < 35; cell++) {
    const day = cell - first + 1;
    if (day < 1 || day > 31) continue;
    const cx = a.x + (cell % 7) * cw;
    const cy = gy + Math.floor(cell / 7) * ch;
    p.t(String(day), cx + 6, cy + 4, f - 1, 'text');
    let ey = cy + 4 + p.lh(f - 1) + 4;
    const ne = r.pick([0, 1, 1, 2, 2, 3]);
    for (let e = 0; e < ne; e++) {
      if (ey + p.lh(ef) * 2 > cy + ch - 2) break;
      const t = r.pick(D.TOURS);
      const code = D.tourCode(r, t, month, Math.min(28, day));
      codes.push(code);
      p.t(code, cx + 6, ey, ef, 'text', { maxW: cw - 12 });
      ey += p.lh(ef) + 1;
      const tot = r.pick([16, 24, 32, 40]);
      const sold = r.int(0, tot);
      const st = sold >= tot ? p.tr('滿團', 'Full') : sold >= 16 ? p.tr('成團', 'Go') : p.tr('收客中', 'Open');
      p.t(`${sold}/${tot} ${st}`, cx + 6, ey, ef, 'text', { maxW: cw - 12 });
      ey += p.lh(ef) + 5;
    }
  }
  if (panel) {
    const px = a.x + gw + 24;
    const pw = 336;
    const t = r.pick(D.TOURS);
    let y = a.y + p.lh(f + 3) + 18;
    p.t(p.zh ? t.zh : t.en, px, y, f + 2, 'text', { maxW: pw });
    y += p.lh(f + 2) + 6;
    p.t(codes.length ? r.pick(codes) : D.tourCode(r, t, month, 10), px, y, f, 'text');
    y += p.lh() + 14;
    const per = D.price(r, 19900, 159000);
    const tot = r.pick([16, 24, 32]);
    const sold = r.int(4, tot);
    const items: KV[] = [
      [p.tr('團費', 'Price'), D.ntd(r, per), 'other_amount'],
      [p.tr('單人房差', 'Single supp.'), D.ntd(r, D.price(r, 4000, 18000)), 'other_amount'],
      [p.tr('訂金', 'Deposit'), `${D.ntd(r, r.pick([5000, 10000, 20000]))} / ${p.tr('人', 'pax')}`, 'other_amount'],
      [p.tr('機位', 'Seats'), `${sold} / ${tot}`, 'text'],
      [p.tr('保留', 'On hold'), String(r.int(0, 6)), 'text'],
      [p.tr('去程', 'Outbound'), `${r.pick(D.AIRLINES).code} ${r.int(100, 899)} ${D.hm(r)}`, 'text'],
      [p.tr('住宿', 'Hotel'), r.pick([D.hotel(r).zh, D.hotel(r).en]), 'text'],
    ];
    y = kvRows(p, items, px, y, 96, pw - 100, f, 10);
    y += 6;
    const assigned = r.chance(0.7);
    p.t(p.tr('領隊', 'Tour leader'), px, y, f, 'label');
    if (assigned) {
      const nb = p.t(D.staffName(r, p.zh), px + 96, y, f, 'pii_value');
      y += p.lh() + 6;
      p.t(D.fakeMobile(r), px + 96, y, f, 'phone');
      void nb;
    } else p.t(p.tr('未指派', 'Unassigned'), px + 96, y, f, 'text');
    y += p.lh() + 12;
    p.t(p.tr('業務窗口', 'Sales contact'), px, y, f, 'label');
    const sb = p.t(D.staffName(r, p.zh), px + 96, y, f, 'pii_value');
    p.t(D.ext(r), right(sb, px + 160) + 10, y, f, 'phone');
    y += p.lh() + 20;
    for (const s of [p.tr('開放報名', 'Open sales'), p.tr('名單', 'Manifest'), p.tr('複製團', 'Duplicate')]) {
      p.t(s, px, y, f, 'text');
      y += p.lh() + 8;
    }
  }
  return p.scene('z13_departure_calendar', false);
};

// ---------------------------------------------------------------- 8. 分房表
const ROOM_NOTES: ReadonlyArray<readonly [string, string, TruthKind]> = [
  ['', '', 'text'], ['', '', 'text'], ['', '', 'text'], ['加床', 'Extra bed', 'text'], ['蜜月佈置', 'Honeymoon setup', 'text'], ['禁菸', 'Non-smoking', 'text'],
  ['嬰兒床', 'Baby cot', 'text'], ['連通房', 'Connecting', 'text'], ['無障礙房（輪椅）', 'Accessible room (wheelchair)', 'pii_value'],
  ['低樓層（膝蓋術後）', 'Low floor (knee surgery)', 'pii_value'], ['遠離電梯', 'Away from lift', 'text'], ['孕婦，需床欄', 'Pregnant, bed rail', 'pii_value'],
];
export const roomingList: Builder = (r, id) => {
  const p = newPage(r, id, ['tablet', 'desktop', 'desktop'], ['zh', 'en', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('分房表', 'Rooming list'), { nav: false });
  const h = D.hotel(r);
  let y = a.y;
  const hb = p.t(p.zh ? `${h.zh} ${h.en}` : h.en, a.x, y, f + 3, 'text', { maxW: a.w * 0.6 });
  void hb;
  y += p.lh(f + 3) + 6;
  const ab = p.t(h.addr, a.x, y, f - 1, 'text', { maxW: a.w * 0.55 });
  p.t(h.tel, right(ab, a.x) + 18, y, f - 1, 'phone');
  y += p.lh(f - 1) + 10;
  const [m, d] = D.md(r);
  const nights = r.int(1, 3);
  let x = a.x;
  for (const kv of [
    [p.tr('入住', 'Check-in'), D.dateFmt(r, m, d, 0)],
    [p.tr('退房', 'Check-out'), D.dateFmt(r, m, Math.min(28, d + nights), 0)],
    [p.tr('確認號碼', 'Conf. no.'), D.hotelConf(r)],
    [p.tr('團號', 'Group'), D.tourCode(r, r.pick(D.TOURS), m, d)],
  ] as const) {
    const lb = p.t(kv[0], x, y, f, 'label');
    const vb = p.t(kv[1], right(lb, x) + 8, y, f, 'text');
    x = right(vb, x) + 26;
  }
  y += p.lh() + 8;
  const nrooms = r.int(10, 24);
  p.t(p.tr(`房間數 ${nrooms} 間（TWN ${nrooms - 6} / DBL 4 / SGL 2）`, `${nrooms} rooms (TWN ${nrooms - 6} / DBL 4 / SGL 2)`), a.x, y, f, 'text');
  y += p.lh() + 14;
  const cols = columns(a.x, a.w, [0.7, 0.7, 1.6, 1.6, 1.5]);
  const header = p.zh ? ['房號', '房型', '旅客 1', '旅客 2', '備註'] : ['Room', 'Type', 'Guest 1', 'Guest 2', 'Remarks'];
  const en = p.lang === 'en' || r.chance(0.5);
  const nm = () => (en ? D.passName(r, r.chance(0.7)) : D.fakeName(r));
  const rows: Cell[][] = [];
  const assigned = r.chance(0.6);
  let room = r.int(3, 12) * 100 + r.int(1, 10);
  for (let i = 0; i < nrooms; i++) {
    const type = r.pick(['TWN', 'TWN', 'DBL', 'SGL', 'TRP']);
    const note = r.pick(ROOM_NOTES);
    room += r.int(1, 3);
    rows.push([
      c(assigned ? String(room) : p.tr('待分配', 'TBA')),
      c(type),
      c(nm(), 'pii_value'),
      type === 'SGL' ? c('—') : c(nm(), 'pii_value'),
      note[0] ? c(p.zh ? note[0] : note[1], note[2]) : null,
    ]);
  }
  rows.push([c(assigned ? String(room + 5) : 'TBA'), c('SGL'), c(`TL ${nm()}`, 'pii_value', { inline: true }), c('—'), c(p.tr('領隊', 'Tour leader'))]);
  const rowH = Math.round(f * 2.1);
  y = table(p, cols, y, header, rows, f, rowH, { bottom: a.bottom - p.lh() * 2 - 12 });
  p.t(p.tr(`Morning call ${D.hm(r)}　早餐 06:30–09:30　司機房另訂`, `Morning call ${D.hm(r)} · Breakfast 06:30–09:30 · Driver room booked separately`), a.x, Math.min(y + 8, a.bottom - p.lh()), f - 1, 'text');
  return p.scene('z13_rooming_list', false);
};

// ---------------------------------------------------------------- 9. 簽證／證件檢核
export const visaChecklist: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop', 'tablet', 'desktop'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('簽證／證件檢核', 'Visa & documents'));
  const t = r.pick(D.TOURS);
  const [m, d] = D.md(r);
  let y = a.y;
  const hb = p.t(`${D.tourCode(r, t, m, d)}　${p.zh ? t.zh : t.en}`, a.x, y, f + 1, 'text', { maxW: a.w * 0.6 });
  p.t(p.tr(`送件截止 ${D.dateFmt(r, m, Math.max(1, d - 20), 1)}`, `Submit by ${D.dateFmt(r, m, Math.max(1, d - 20), 2)}`), right(hb, a.x) + 24, y + 1, f, 'text');
  y += p.lh(f + 1) + 14;
  const ncol = a.w >= 1100 ? 3 : 2;
  const cw = a.w / ncol;
  const cardH = p.lh() * 9 + 40;
  const items = p.zh ? ['護照正本', '2 吋白底照片', '在職證明', '財力證明', '戶籍謄本', '訂位紀錄'] : ['Passport', 'Photo 35x45', 'Employment letter', 'Bank statement', 'Household record', 'Flight booking'];
  const vt = r.pick(p.zh ? ['申根免簽', 'ETA 電子簽', '觀光簽證', '落地簽'] : ['Schengen visa-free', 'eTA', 'Tourist visa', 'Visa on arrival']);
  for (let i = 0; i < 9; i++) {
    const cx = a.x + (i % ncol) * cw;
    const cy = y + Math.floor(i / ncol) * (cardH + 14);
    if (cy + cardH > a.bottom) break;
    let yy = cy + 10;
    const nb = p.t(D.fakeName(r), cx + 12, yy, f + 1, 'pii_value');
    p.t(D.passName(r, false), right(nb, cx + 60) + 10, yy + 1, f - 1, 'pii_value', { maxW: cw - 150 });
    yy += p.lh(f + 1) + 6;
    const pp = D.passport(r);
    const lb = p.t(p.tr('護照', 'Passport'), cx + 12, yy, f, 'label');
    const pb = p.t(r.chance(0.3) ? D.maskPassport(r, pp) : pp, right(lb, cx + 50) + 8, yy, f, 'id_number');
    p.t(`${p.tr('效期', 'exp.')} ${D.expiry(r)}`, right(pb, cx + 150) + 14, yy, f - 1, 'text', { maxW: cx + cw - 20 - (right(pb, cx + 150) + 14) });
    yy += p.lh() + 6;
    p.t(vt, cx + 12, yy, f, 'text', { maxW: cw - 24 });
    yy += p.lh() + 6;
    const nDone = r.int(2, items.length);
    for (let k = 0; k < items.length; k += 2) {
      for (let j = 0; j < 2; j++) {
        const it = items[k + j];
        if (!it) continue;
        const ix = cx + 12 + j * (cw / 2 - 10);
        p.icon(ix, yy + 2, 12);
        p.t(it + (k + j < nDone ? ' ✓' : ''), ix + 18, yy, f - 1, 'text', { maxW: cw / 2 - 40 });
      }
      yy += p.lh(f - 1) + 4;
    }
    yy += 4;
    const st = r.int(0, 3);
    if (st === 0) {
      const l2 = p.t(p.tr('簽證號碼', 'Visa no.'), cx + 12, yy, f, 'label');
      p.t(D.visaNo(r), right(l2, cx + 60) + 8, yy, f, 'account');
      yy += p.lh() + 4;
      p.t(p.tr('已核發', 'Issued'), cx + 12, yy, f - 1, 'text');
    } else if (st === 1) {
      const l2 = p.t(p.tr('收件編號', 'App. ref'), cx + 12, yy, f, 'label');
      p.t(D.visaAppRef(r), right(l2, cx + 60) + 8, yy, f, 'text');
      yy += p.lh() + 4;
      p.t(p.tr('已送件，審核中', 'Submitted, in review'), cx + 12, yy, f - 1, 'text');
    } else if (st === 2) {
      yy += p.lh() + 4;
      p.t(p.tr('補件中：照片背景不符規格', 'Missing: photo background rejected'), cx + 12, yy, f - 1, 'text', { maxW: cw - 24 });
    } else {
      yy += p.lh() + 4;
      p.t(p.tr('護照效期不足 6 個月，需換發', 'Passport valid < 6 months, renew'), cx + 12, yy, f - 1, 'text', { maxW: cw - 24 });
    }
  }
  return p.scene('z13_visa_checklist', false);
};

// ---------------------------------------------------------------- 10. 開票佇列
export const ticketQueue: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop'], ['zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('開票作業', 'Ticketing queue'));
  let y = a.y;
  // KPI 卡
  const kpis: Array<[string, string, TruthKind]> = [
    [p.tr('待開票', 'To issue'), String(r.int(3, 40)), 'text'],
    [p.tr('今日已開', 'Issued today'), String(r.int(0, 80)), 'text'],
    [p.tr('BSP 預付餘額', 'BSP prepaid balance'), D.ntd(r, D.price(r, 200000, 4800000, 1000)), 'balance_labeled'],
    [p.tr('本期 BSP 應繳', 'BSP amount due'), D.ntd(r, D.price(r, 300000, 9000000, 1000)), 'other_amount'],
  ];
  const kw = a.w / 4;
  kpis.forEach(([l, v, k], i) => {
    p.t(l, a.x + i * kw, y, f - 1, 'label', { maxW: kw - 16 });
    p.t(v, a.x + i * kw, y + p.lh(f - 1) + 4, f + 6, k, { maxW: kw - 16 });
  });
  y += p.lh(f - 1) + p.lh(f + 6) + 22;
  const drawer = r.chance(0.45);
  const tw = drawer ? a.w * 0.6 : a.w;
  const cols = columns(a.x, tw, drawer ? [0.9, 0.6, 1.8, 1.0, 1.1, 0.9] : [0.9, 0.6, 1.8, 1.1, 1.1, 0.9, 0.8, 1.0, 0.9]);
  const header = p.zh ? ['PNR', '航空', '旅客', '行程', '開票期限', '票價', '稅金', '經辦', '狀態'] : ['PNR', 'Airline', 'Passenger', 'Routing', 'Ticketing TL', 'Fare', 'Tax', 'Agent', 'Status'];
  const rows: Cell[][] = [];
  const n = r.int(14, 32);
  for (let i = 0; i < n; i++) {
    const al = r.pick(D.AIRLINES);
    const t = r.pick(D.TOURS);
    const [m, d] = D.md(r);
    const extra = r.chance(0.5) ? ` +${r.int(1, 30)}` : '';
    rows.push([
      c(D.pnr(r)), c(al.code), c(D.passName(r) + extra, 'pii_value'), c(`TPE-${t.dest}-TPE`), c(`${D.dateFmt(r, m, d, 2)} ${D.hm(r)}`),
      c(withCommas(D.price(r, 6800, 52000)), 'other_amount'), c(withCommas(D.price(r, 800, 4800, 10)), 'other_amount'),
      r.chance(0.5) ? c(D.staffUser(r), 'account') : c(D.staffName(r, p.zh), 'pii_value'),
      c(r.pick(p.zh ? ['待開票', '已開票', 'TL 逾時', '待確認', '待開票'] : ['Pending', 'Issued', 'TL expired', 'On hold', 'Pending'])),
    ]);
  }
  const rowH = Math.round(f * 2.2);
  table(p, cols, y, r.chance(0.8) ? header.slice(0, cols.length) : null, rows.map((rw) => rw.slice(0, cols.length)), f, rowH, { bottom: a.bottom });
  if (drawer) {
    const dx = a.x + tw + 24;
    const dw = a.w - tw - 24;
    const al = r.pick(D.AIRLINES);
    let yy = y;
    p.t(`PNR ${D.pnr(r)}　${al.zh}`, dx, yy, f + 2, 'text', { maxW: dw });
    yy += p.lh(f + 2) + 12;
    const npax = r.int(2, 5);
    for (let i = 0; i < npax; i++) {
      p.t(`${i + 1}. ${D.passName(r)}`, dx, yy, f, 'pii_value', { maxW: dw * 0.55, inline: false });
      p.t(D.ticketNo(r, al.prefix), dx + dw * 0.58, yy, f, 'text', { maxW: dw * 0.42 });
      yy += p.lh() + 4;
      if (r.chance(0.5)) {
        const lb = p.t(p.tr('常客號', 'FF no.'), dx + 18, yy, f - 1, 'label');
        p.t(D.ffNo(r, al.code), right(lb, dx + 60) + 8, yy, f - 1, 'account');
        yy += p.lh(f - 1) + 4;
      }
      yy += 6;
    }
    yy += 8;
    yy = kvRows(p, [
      [p.tr('付款方式', 'Form of payment'), D.maskedCardTravel(r), 'card'],
      [p.tr('授權碼', 'Approval code'), `A${r.digits(5)}`, 'text'],
      [p.tr('總額', 'Total'), D.ntd(r, D.price(r, 20000, 180000)), 'other_amount'],
      [p.tr('佣金', 'Commission'), D.ntd(r, D.price(r, 0, 9000, 10)), 'other_amount'],
    ], dx, yy, 110, dw - 114, f, 8);
    yy += 10;
    for (const s of [p.tr('開票', 'Issue'), p.tr('作廢', 'Void'), p.tr('列印電子票', 'Print e-ticket')]) {
      p.t(s, dx, yy, f, 'text');
      yy += p.lh() + 8;
    }
  }
  return p.scene('z13_ticket_queue', false);
};

// ---------------------------------------------------------------- 11. 收款紀錄（訂金／尾款）
export const paymentRecords: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop', 'tablet', 'desktop'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('收款紀錄', 'Payments'));
  const t = r.pick(D.TOURS);
  const [m, d] = D.md(r);
  let y = a.y;
  const bb = p.t(D.bookingNo(r), a.x, y, f + 2, 'text');
  const nb = p.t(D.anyName(r, p.zh), right(bb, a.x) + 20, y, f + 2, 'pii_value');
  p.t(D.fakeMobile(r), right(nb, a.x + 200) + 16, y + 2, f, 'phone');
  y += p.lh(f + 2) + 6;
  p.t(`${D.tourCode(r, t, m, d)}　${p.zh ? t.zh : t.en}　${D.dateFmt(r, m, d, 0)}　${p.tr(`${r.int(2, 6)} 位`, `${r.int(2, 6)} pax`)}`, a.x, y, f, 'text', { maxW: a.w });
  y += p.lh() + 16;
  const total = D.price(r, 40000, 380000);
  const paid = Math.round((total * r.pick([0.2, 0.3, 0.5, 1])) / 100) * 100;
  const sums: Array<[string, string, TruthKind]> = [
    [p.tr('團費合計', 'Total'), D.ntd(r, total), 'other_amount'],
    [p.tr('已收', 'Received'), D.ntd(r, paid), 'other_amount'],
    [p.tr('尚欠', 'Balance due'), D.ntd(r, total - paid), 'balance_labeled'],
    [p.tr('尾款期限', 'Due date'), D.dateFmt(r, m, Math.max(1, d - 21), 0), 'text'],
  ];
  const sw = a.w / 4;
  sums.forEach(([l, v, k], i) => {
    p.t(l, a.x + i * sw, y, f - 1, 'label');
    p.t(v, a.x + i * sw, y + p.lh(f - 1) + 4, f + 4, k, { maxW: sw - 12 });
  });
  y += p.lh(f - 1) + p.lh(f + 4) + 22;
  const cols = columns(a.x, a.w, [1.0, 0.9, 1.0, 1.6, 1.0, 1.1, 0.9]);
  const header = p.zh ? ['日期', '款項', '付款方式', '帳號／卡號', '金額', '收據號碼', '經手人'] : ['Date', 'Item', 'Method', 'Account / card', 'Amount', 'Receipt', 'Handled by'];
  const rows: Cell[][] = [];
  const n = r.int(3, 12);
  for (let i = 0; i < n; i++) {
    const meth = r.int(0, 4);
    const item = r.pick(p.zh ? ['訂金', '尾款', '簽證費', '單人房差', '退款', '自費行程'] : ['Deposit', 'Final payment', 'Visa fee', 'Single supp.', 'Refund', 'Optional tour']);
    const refund = item === '退款' || item === 'Refund';
    const amt = D.price(r, 1500, 120000);
    let acct: Cell;
    if (meth === 0) acct = c(D.maskedCardTravel(r), 'card');
    else if (meth === 1) acct = c(D.virtualAcct(r), 'account');
    else if (meth === 2) acct = c(p.tr(`末五碼 ${r.digits(5)}`, `ending ${r.digits(5)}`), 'account');
    else acct = c('—');
    rows.push([
      c(D.dateFmt(r, r.pick([9, 10, 11, 12]), r.int(1, 28), 0)),
      c(item),
      c(p.zh ? ['信用卡', 'ATM 轉帳', '匯款', '現金', '現金'][meth] as string : ['Card', 'ATM', 'Wire', 'Cash', 'Cash'][meth] as string),
      acct,
      c((refund ? '-' : '') + withCommas(amt), 'other_amount'),
      c(D.receiptNo(r)),
      c(D.staffName(r, p.zh), 'pii_value'),
    ]);
  }
  const rowH = Math.round(f * 2.2);
  y = table(p, cols, y, header, rows, f, rowH, { bottom: a.bottom - 120 });
  y += 18;
  if (y < a.bottom - 100) {
    p.t(p.tr('匯款資訊', 'Transfer details'), a.x, y, f, 'label');
    y += p.lh() + 6;
    const bank = r.pick(['雲海商業銀行', '曙光銀行', '青松銀行']);
    y = kvRows(p, [
      [p.tr('銀行', 'Bank'), `${bank}（${r.digits(3)}）`, 'text'],
      [p.tr('專屬帳號', 'Virtual account'), D.virtualAcct(r), 'account'],
      [p.tr('戶名', 'Payee'), p.zh ? `${r.pick(D.AGENCIES)}股份有限公司` : `${r.pick(D.AGENCIES_EN)} Ltd.`, 'text'],
    ], a.x, y, 120, a.w / 2, f, 6, a.bottom);
  }
  return p.scene('z13_payment_records', false);
};

// ---------------------------------------------------------------- 12. 客戶資料頁（檢視）
export const customerProfile: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop', 'desktop', 'tablet'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('客戶資料', 'Customer profile'));
  const lw = Math.min(300, a.w * 0.3);
  let y = a.y;
  p.icon(a.x, y, 56);
  const name = D.fakeName(r);
  p.t(name, a.x + 68, y + 4, f + 4, 'pii_value');
  p.t(D.westName(r), a.x + 68, y + 4 + p.lh(f + 4) + 4, f, 'pii_value', { maxW: lw - 72 });
  y += 72;
  p.t(r.pick(p.zh ? ['金卡會員', '白金會員', '一般會員', '鑽石會員'] : ['Gold member', 'Platinum', 'Member', 'Diamond']), a.x, y, f, 'text');
  y += p.lh() + 10;
  y = kvRows(p, [
    [p.tr('會員編號', 'Member no.'), D.memberNo(r), 'account'],
    [p.tr('客戶編號', 'Customer no.'), D.custNo(r), 'account'],
    [p.tr('旅遊金餘額', 'Travel credit'), D.ntd(r, D.price(r, 0, 20000)), 'balance_labeled'],
    [p.tr('紅利點數', 'Points'), withCommas(r.int(0, 90000)), 'balance_labeled'],
    [p.tr('累計出團', 'Trips'), p.tr(`${r.int(1, 30)} 次`, `${r.int(1, 30)}`), 'text'],
    [p.tr('累計消費', 'Lifetime spend'), D.ntd(r, D.price(r, 20000, 2000000, 100)), 'other_amount'],
    [p.tr('負責業務', 'Account manager'), D.staffName(r, p.zh), 'pii_value'],
  ], a.x, y, 104, lw - 110, f, 8);
  // 右側：分頁＋欄位
  const rx = a.x + lw + 30;
  const rw = a.w - lw - 30;
  let tx = rx;
  const tabs = p.zh ? ['基本資料', '訂單紀錄', '往來紀錄', '文件'] : ['Profile', 'Bookings', 'Activity', 'Documents'];
  for (const tb of tabs) {
    const b = p.t(tb, tx, a.y, f + 1, 'text');
    tx = right(b, tx) + 28;
  }
  let yy = a.y + p.lh(f + 1) + 18;
  const health = r.chance(0.5) ? r.pick(p.zh ? ['高血壓，需低鹽餐', '心律不整，帶藥', '對盤尼西林過敏', '膝關節置換術後'] : ['Hypertension, low-salt meals', 'Arrhythmia, carries meds', 'Penicillin allergy', 'Knee replacement']) : null;
  const fields: KV[] = [
    [p.tr('身分證字號', 'National ID'), r.chance(0.3) ? D.maskTwId(r, D.fakeTwId(r)) : D.fakeTwId(r), 'id_number'],
    [p.tr('生日', 'Birthday'), D.fakeBirthday(r), 'pii_value'],
    [p.tr('手機', 'Mobile'), D.fakeMobile(r), 'phone'],
    [p.tr('市話', 'Home phone'), r.chance(0.3) ? '—' : D.fakeLandline(r), 'phone'],
    ['Email', D.email(r), 'email'],
    [p.tr('通訊地址', 'Mailing address'), D.fakeAddress(r), 'pii_value'],
    [p.tr('護照號碼', 'Passport no.'), D.twPassport(r), 'id_number'],
    [p.tr('護照效期', 'Passport expiry'), D.expiry(r), 'text'],
    [p.tr('常客號', 'Frequent flyer'), `${r.pick(D.AIRLINES).code} ${D.ffNo(r, '')}`, 'account'],
    [p.tr('座位偏好', 'Seat preference'), p.tr(r.pick(['靠走道', '靠窗', '無']), r.pick(['Aisle', 'Window', 'None'])), 'text'],
    [p.tr('餐食', 'Meal'), p.tr(r.pick(['一般', '素食（蛋奶素）', '不吃牛']), r.pick(['Regular', 'Vegetarian', 'No beef'])), 'text'],
    [p.tr('健康備註', 'Health notes'), health ?? '—', health ? 'pii_value' : 'text'],
    [p.tr('緊急聯絡人', 'Emergency contact'), `${D.fakeName(r)}（${p.tr(r.pick(['配偶', '女兒', '兒子']), r.pick(['spouse', 'daughter', 'son']))}）`, 'pii_value'],
    [p.tr('緊急聯絡電話', 'Emergency phone'), D.fakeMobile(r), 'phone'],
  ];
  const half = rw / 2;
  fields.forEach(([l, v, k], i) => {
    const fx = rx + (i % 2) * half;
    const fy = yy + Math.floor(i / 2) * (p.lh() * 2 + 18);
    p.t(l, fx, fy, f - 1, 'label', { maxW: half - 20 });
    const vk: TruthKind = v === '—' ? 'text' : k;
    p.t(v, fx, fy + p.lh(f - 1) + 4, f, vk, { maxW: half - 24 });
  });
  yy += Math.ceil(fields.length / 2) * (p.lh() * 2 + 18) + 10;
  if (yy < a.bottom - 80) {
    p.t(p.tr('備註', 'Notes'), rx, yy, f - 1, 'label');
    yy += p.lh(f - 1) + 6;
    const segs: Seg[] = p.zh
      ? r.pick<Seg[]>([
        ['偏好小團，去年', [r.pick(D.TOURS).zh, 'text'], '對飯店早餐有抱怨。'],
        ['與先生 ', [D.fakeName(r), 'pii_value'], ' 同行，結婚紀念日在 12 月，可安排驚喜。'],
        ['報名時請改聯絡 ', [D.fakeMobile(r), 'phone'], '，原號碼已停用。'],
      ])
      : r.pick<Seg[]>([
        ['Prefers small groups; complained about hotel breakfast last year.'],
        ['Travels with husband ', [D.westName(r), 'pii_value'], '; anniversary in December.'],
        ['Please call ', [D.fakeMobile(r), 'phone'], ' instead, old number disconnected.'],
      ]);
    p.para(segs, rx, yy, f, rw - 10, { maxLines: 3 });
  }
  return p.scene('z13_customer_profile', false);
};

// ---------------------------------------------------------------- 13. 旅平險加保名單
export const insuranceOptin: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop', 'tablet'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('旅平險加保名單', 'Travel insurance opt-in'), { nav: false });
  const t = r.pick(D.TOURS);
  const [m, d] = D.md(r);
  let y = a.y;
  p.t(`${D.tourCode(r, t, m, d)}　${p.zh ? t.zh : t.en}　${D.dateFmt(r, m, d, 0)}–${D.dateFmt(r, ...D.addDays(m, d, t.days - 1), 1)}`, a.x, y, f + 1, 'text', { maxW: a.w });
  y += p.lh(f + 1) + 6;
  p.t(p.tr('本團已投保旅行業責任保險；以下為旅客自費加保旅行平安險名單（合作：曙光產物保險）', 'Liability insurance is included. Below: travellers who opted into personal travel insurance (partner: Dawnlight Insurance).'), a.x, y, f - 1, 'text', { maxW: a.w });
  y += p.lh(f - 1) + 14;
  const cols = columns(a.x, a.w, [0.35, 0.9, 1.1, 1.0, 0.55, 0.7, 0.8, 1.25, 1.0]);
  const header = p.zh ? ['#', '姓名', '身分證字號', '出生日期', '加保', '保額', '保費', '保單號碼', '受益人'] : ['#', 'Name', 'ID no.', 'DOB', 'Opt-in', 'Sum', 'Premium', 'Policy no.', 'Beneficiary'];
  const rows: Cell[][] = [];
  const n = r.int(12, 34);
  let inCount = 0;
  let premSum = 0;
  for (let i = 0; i < n; i++) {
    const yes = r.chance(0.7);
    const sumIns = r.pick([300, 500, 800, 1000]);
    const prem = yes ? Math.round((sumIns * t.days * r.pick([0.45, 0.5, 0.62])) / 10) * 10 : 0;
    if (yes) {
      inCount++;
      premSum += prem;
    }
    const tid = D.fakeTwId(r);
    rows.push([
      c(String(i + 1)),
      c(D.fakeName(r), 'pii_value'),
      c(r.chance(0.25) ? D.maskTwId(r, tid) : tid, 'id_number'),
      c(D.fakeBirthday(r), 'pii_value'),
      c(yes ? p.tr('是', 'Yes') : p.tr('否', 'No')),
      yes ? c(p.zh ? `${sumIns} 萬` : `${sumIns / 100}M`, 'other_amount') : c('—'),
      yes ? c(withCommas(prem), 'other_amount') : c('—'),
      yes ? c(D.policyNo(r), 'account') : c('—'),
      yes ? (r.chance(0.7) ? c(p.tr('法定繼承人', 'Legal heirs')) : c(D.fakeName(r), 'pii_value')) : c('—'),
    ]);
  }
  const rowH = Math.round(f * 2.1);
  const startRow = r.chance(0.3) ? r.int(3, 10) : 0;
  y = table(p, cols, y, startRow ? null : header, rows.slice(startRow), f, rowH, { bottom: a.bottom - p.lh() - 16 });
  const fy = a.bottom - p.lh();
  const sb = p.t(p.tr(`加保 ${inCount} 人／未加保 ${n - inCount} 人　保費合計 NT$${withCommas(premSum)}`, `${inCount} opted in / ${n - inCount} declined · premium total NT$${withCommas(premSum)}`), a.x, fy, f, 'text');
  p.rt(p.tr('送出名單至保險公司', 'Send list to insurer'), a.x + a.w, fy, f, 'text');
  void sb;
  return p.scene('z13_insurance_optin', false);
};

// ---------------------------------------------------------------- 14. 領隊交接單
function handoverItem(r: Rng, zh: boolean): Seg[] {
  const nm = zh ? D.fakeName(r) : D.westName(r);
  const k = r.int(0, 10);
  switch (k) {
    case 0: return zh ? [[nm, 'pii_value'], '（', [D.passName(r, false), 'pii_value'], '）', [r.pick(['有糖尿病，需定時進食', '心臟裝支架，避免爬坡', '懷孕 5 個月']), 'pii_value'], '，請多留意'] : [[nm, 'pii_value'], ' ', [r.pick(['is diabetic, needs regular meals', 'had a stent, avoid steep walks', 'is 5 months pregnant']), 'pii_value']];
    case 1: return zh ? ['司機 ', [D.fakeName(r), 'pii_value'], ' ', [D.fakeMobile(r), 'phone'], '，車牌 ', [D.plate(r), 'pii_value'], '，車隊編號 ', D.fleetNo(r)] : ['Driver ', [D.westName(r), 'pii_value'], ' ', [D.fakeMobile(r), 'phone'], ', plate ', [D.plate(r), 'pii_value'], ', fleet ', D.fleetNo(r)];
    case 2: return zh ? ['當地導遊 ', [D.fakeName(r), 'pii_value'], '，通訊軟體 ID ', [D.staffUser(r), 'account']] : ['Local guide ', [D.westName(r), 'pii_value'], ', messenger ID ', [D.staffUser(r), 'account']];
    case 3: return zh ? ['零用金剩餘 ', [D.ntd(r, D.price(r, 1000, 30000)), 'balance_labeled'], '，收據 ', String(r.int(3, 30)), ' 張已交財務'] : ['Petty cash remaining ', [D.ntd(r, D.price(r, 1000, 30000)), 'balance_labeled'], ', ', String(r.int(3, 30)), ' receipts handed to finance'];
    case 4: return [zh ? `第 ${r.int(2, 5)} 晚房間表有變動，見附件` : `Rooming list changed for night ${r.int(2, 5)}, see attachment`];
    case 5: return zh ? ['旅客 ', [nm, 'pii_value'], ' 護照由領隊保管，號碼 ', [D.twPassport(r), 'id_number']] : ['Passport of ', [nm, 'pii_value'], ' kept by TL, no. ', [D.twPassport(r), 'id_number']];
    case 6: return zh ? [`自費行程共 ${r.int(4, 30)} 人，收款 `, [D.ntd(r, D.price(r, 3000, 90000)), 'other_amount'], '，已繳回公司'] : [`Optional tour: ${r.int(4, 30)} pax, collected `, [D.ntd(r, D.price(r, 3000, 90000)), 'other_amount']];
    case 7: { const h = D.hotel(r); return zh ? ['飯店 ', h.zh, ' 櫃台 ', [h.tel, 'phone'], '，早餐 6:30 開始'] : ['Hotel ', h.en, ' front desk ', [h.tel, 'phone']]; }
    case 8: return zh ? ['旅客 ', [nm, 'pii_value'], ' 的女兒 ', [D.fakeName(r), 'pii_value'], ' 會到機場接機，電話 ', [D.fakeMobile(r), 'phone']] : [[nm, 'pii_value'], "'s daughter will pick her up at the airport, ", [D.fakeMobile(r), 'phone']];
    case 9: return zh ? ['團員 ', [nm, 'pii_value'], ' 第 3 天', [r.pick(['扭傷腳踝，已就醫', '腸胃炎，已看診拿藥', '發燒，已在飯店休息']), 'pii_value']] : [[nm, 'pii_value'], ' ', [r.pick(['sprained an ankle on day 3, seen by doctor', 'had food poisoning, took meds']), 'pii_value']];
    default: return [zh ? `回程 ${r.pick(D.AIRLINES).code} ${r.int(100, 899)} 已預辦登機，行李每人 23 公斤` : `Return flight ${r.pick(D.AIRLINES).code} ${r.int(100, 899)} pre-checked, 23 kg per pax`];
  }
}
export const leaderHandover: Builder = (r, id) => {
  const p = newPage(r, id, ['tablet', 'phone', 'tablet'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = p.device === 'phone' ? phoneChrome(p, p.tr('領隊交接單', 'TL handover')) : deskChrome(p, p.tr('領隊交接單', 'Tour leader handover'), { nav: false });
  const t = r.pick(D.TOURS);
  const [m, d] = D.md(r);
  let y = a.y;
  p.t(`${D.tourCode(r, t, m, d)}　${D.dateFmt(r, m, d, 1)}–${D.dateFmt(r, ...D.addDays(m, d, t.days - 1), 1)}`, a.x, y, f, 'text', { maxW: a.w });
  y += p.lh() + 8;
  const l1 = p.t(p.tr('交接人', 'From'), a.x, y, f, 'label');
  const n1 = p.t(D.staffName(r, p.zh), right(l1, a.x) + 8, y, f, 'pii_value');
  const l2 = p.t(p.tr('接收人', 'To'), right(n1, a.x + 100) + 24, y, f, 'label');
  p.t(D.staffName(r, p.zh), right(l2, a.x + 160) + 8, y, f, 'pii_value');
  y += p.lh() + 16;
  const secs = p.zh ? ['旅客注意事項', '供應商與當地聯絡', '財務', '其他'] : ['Travellers', 'Suppliers & local contacts', 'Finance', 'Other'];
  for (const s of secs) {
    if (y > a.bottom - 60) break;
    p.t(s, a.x, y, f + 1, 'text');
    y += p.lh(f + 1) + 8;
    const k = r.int(1, 3);
    for (let i = 0; i < k && y < a.bottom - 40; i++) {
      p.t('•', a.x + 4, y, f, 'text');
      y = p.para(handoverItem(r, p.lang === 'zh' ? true : p.lang === 'en' ? false : r.chance(0.5)), a.x + 20, y, f, a.w - 24) + 6;
    }
    y += 8;
  }
  if (y < a.bottom - p.lh()) p.t(p.tr(`交接時間 ${D.dateFmt(r, m, d, 0)} ${D.hm(r)}`, `Handed over ${D.dateFmt(r, m, d, 3)} ${D.hm(r)}`), a.x, y, f - 1, 'text');
  return p.scene('z13_leader_handover', false);
};

// ---------------------------------------------------------------- 15. 緊急聯絡資訊
export const emergencyContacts: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop', 'phone', 'tablet'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const phone = p.device === 'phone';
  const a = phone ? phoneChrome(p, p.tr('緊急聯絡', 'Emergency contacts')) : deskChrome(p, p.tr('緊急聯絡資訊', 'Emergency contacts'), { nav: false });
  let y = a.y;
  const top: KV[] = [
    [p.tr('24 小時急難專線', '24h emergency line'), `0800-0${r.digits(2)}-${r.digits(3)}`, 'text'],
    [p.tr('公司電話', 'Office'), D.fakeLandline(r), 'phone'],
    [p.tr('領隊手機', 'Tour leader'), D.fakeMobile(r), 'phone'],
    [p.tr('當地報案／救護', 'Local police / ambulance'), r.pick(['110 / 119', '112', '113 / 115', '999']), 'text'],
  ];
  if (phone) {
    y = kvRows(p, top, a.x, y, 150, a.w - 154, f, 8);
  } else {
    const w4 = a.w / 4;
    top.forEach(([l, v, k], i) => {
      p.t(l, a.x + i * w4, y, f - 1, 'label', { maxW: w4 - 12 });
      p.t(v, a.x + i * w4, y + p.lh(f - 1) + 4, f + 2, k, { maxW: w4 - 12 });
    });
    y += p.lh(f - 1) + p.lh(f + 2) + 20;
  }
  y += 10;
  const rel = () => p.tr(r.pick(['配偶', '父親', '母親', '兒子', '女兒', '朋友', '兄弟']), r.pick(['Spouse', 'Father', 'Mother', 'Son', 'Daughter', 'Friend', 'Sibling']));
  if (phone) {
    while (y < a.bottom - p.lh() * 4) {
      p.t(D.fakeName(r), a.x, y, f + 1, 'pii_value');
      y += p.lh(f + 1) + 4;
      const en = D.fakeName(r);
      const lb = p.t(p.tr('聯絡人', 'Contact'), a.x, y, f - 1, 'label');
      const nb = p.t(en, right(lb, a.x) + 8, y, f - 1, 'pii_value');
      p.t(rel(), right(nb, a.x + 80) + 8, y, f - 1, 'text');
      y += p.lh(f - 1) + 4;
      p.t(D.fakeMobile(r), a.x, y, f, 'phone');
      y += p.lh() + 16;
    }
  } else {
    const cols = columns(a.x, a.w, [0.4, 1.0, 1.0, 0.6, 1.2, 1.4]);
    const header = p.zh ? ['#', '旅客', '緊急聯絡人', '關係', '電話', '備用電話／Email'] : ['#', 'Traveller', 'Contact', 'Relation', 'Phone', 'Alt. phone / email'];
    const rows: Cell[][] = [];
    for (let i = 0; i < r.int(12, 36); i++) {
      const alt = r.int(0, 2);
      rows.push([
        c(String(i + 1)), c(D.fakeName(r), 'pii_value'), c(D.anyName(r, p.zh), 'pii_value'), c(rel()), c(D.fakeMobile(r), 'phone'),
        alt === 0 ? c(D.fakeLandline(r), 'phone') : alt === 1 ? c(D.email(r), 'email') : c('—'),
      ]);
    }
    table(p, cols, y, r.chance(0.8) ? header : null, rows, f, Math.round(f * 2.1), { bottom: a.bottom });
  }
  return p.scene('z13_emergency_contacts', false);
};

// ---------------------------------------------------------------- 16. 會員查詢
export const loyaltyLookup: Builder = (r, id) => {
  const p = newPage(r, id, ['phone', 'tablet', 'phone'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = phoneChrome(p, p.tr('會員查詢', 'Member lookup'), { back: false });
  const bottom = p.device === 'phone' ? phoneTabs(p, p.zh ? ['首頁', '查詢', '訂單', '我的'] : ['Home', 'Search', 'Orders', 'Me']) : a.bottom;
  let y = a.y;
  p.icon(a.x + 8, y + 2, 16);
  const q = r.int(0, 3);
  const qx = a.x + 32;
  const mob = D.fakeMobile(r);
  if (q === 0) p.t(p.tr('輸入手機、會員編號或身分證字號', 'Phone, member no. or ID'), qx, y, f, 'placeholder', { maxW: a.w - 40 });
  else if (q === 1) p.t(mob, qx, y, f, 'phone');
  else if (q === 2) p.t(D.memberNo(r), qx, y, f, 'account');
  else p.t(D.fakeTwId(r), qx, y, f, 'id_number');
  y += p.lh() + 22;
  p.t(p.tr(`找到 ${q === 0 ? 0 : 1} 筆`, `${q === 0 ? 0 : 1} result(s)`), a.x, y, f - 2, 'text');
  y += p.lh(f - 2) + 12;
  if (q === 0) {
    p.t(p.tr('最近查詢', 'Recent'), a.x, y, f - 1, 'label');
    y += p.lh(f - 1) + 8;
    for (let i = 0; i < 4; i++) {
      if (r.chance(0.5)) p.t(D.maskPhone(r, D.fakeMobile(r)), a.x, y, f, 'phone');
      else p.t(D.memberNo(r), a.x, y, f, 'account');
      y += p.lh() + 10;
    }
    return p.scene('z13_loyalty_lookup', false);
  }
  const nb = p.t(D.fakeName(r), a.x, y, f + 4, 'pii_value');
  p.t(r.pick(p.zh ? ['金卡', '白金卡', '鑽石卡'] : ['Gold', 'Platinum', 'Diamond']), right(nb, a.x + 60) + 10, y + 4, f - 1, 'text');
  y += p.lh(f + 4) + 12;
  y = kvRows(p, [
    [p.tr('會員編號', 'Member no.'), D.memberNo(r), 'account'],
    [p.tr('手機', 'Mobile'), D.maskPhone(r, mob), 'phone'],
    [p.tr('等級效期', 'Tier valid to'), D.expiry(r), 'text'],
  ], a.x, y, 110, a.w - 114, f, 10, bottom);
  y += 8;
  const pts = r.int(800, 90000);
  p.t(p.tr('可用點數', 'Available points'), a.x, y, f - 1, 'label');
  p.t(p.tr('旅遊金', 'Travel credit'), a.x + a.w / 2, y, f - 1, 'label');
  y += p.lh(f - 1) + 4;
  p.t(withCommas(pts), a.x, y, f + 8, 'balance_labeled');
  p.t(D.ntd(r, D.price(r, 0, 10000)), a.x + a.w / 2, y, f + 8, 'balance_labeled', { maxW: a.w / 2 });
  y += p.lh(f + 8) + 6;
  p.t(p.tr(`即將到期 ${withCommas(r.int(100, Math.min(pts, 5000)))} 點（${D.expiry(r)}）`, `${withCommas(r.int(100, Math.min(pts, 5000)))} pts expiring ${D.expiry(r)}`), a.x, y, f - 1, 'balance_labeled', { inline: true, maxW: a.w });
  y += p.lh(f - 1) + 18;
  p.t(p.tr('點數紀錄', 'Points history'), a.x, y, f, 'label');
  y += p.lh() + 8;
  while (y < bottom - p.lh() * 2 - 10) {
    const t = r.pick(D.TOURS);
    const earn = r.chance(0.7);
    p.t(`${D.dateFmt(r, r.int(1, 12), r.int(1, 28), 1)} ${p.zh ? t.zh : t.en}`, a.x, y, f - 1, 'text', { maxW: a.w * 0.68 });
    p.rt(`${earn ? '+' : '-'}${withCommas(r.int(100, 6000))}`, a.x + a.w, y, f - 1, 'other_amount');
    y += p.lh(f - 1) + 12;
  }
  return p.scene('z13_loyalty_lookup', false);
};

export const LAYOUTS_B: ReadonlyArray<readonly [string, Builder]> = [
  ['z13_departure_calendar', departureCalendar],
  ['z13_rooming_list', roomingList],
  ['z13_visa_checklist', visaChecklist],
  ['z13_ticket_queue', ticketQueue],
  ['z13_payment_records', paymentRecords],
  ['z13_customer_profile', customerProfile],
  ['z13_insurance_optin', insuranceOptin],
  ['z13_leader_handover', leaderHandover],
  ['z13_emergency_contacts', emergencyContacts],
  ['z13_loyalty_lookup', loyaltyLookup],
];

void textWidth;
