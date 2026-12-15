/** 旅宿櫃台（二）：夜審報表、日租房東訊息、遺失物、櫃台總覽、迷你吧入帳、員工班表 */
import type { LayoutDef } from './generate.js';
import type { TruthKind } from '../schema.js';
import { Page, T, V, c, table, rowsFit, field, kv, type Cell, type Col, type Seg } from './core.js';
import { desktopShell, phoneShell, tabletBar, MENU_HOTEL } from './shell.js';
import {
  HOTELS, SYS_HOTEL, pad2, enName, guestName, intlPhone, maskedPhone, twIdMasked, passportMasked,
  roomNo, username, empId, cardMasked, wifiPass, doorPin, date, hhmm, money, staffName, fakeName, fakeMobile,
  EN_LAST, honorific,
} from './data.js';
import { withCommas } from '../fake.js';

function hotelName(p: Page): string {
  const h = p.r.pick(HOTELS);
  return p.lang === 'en' ? h[0] : p.lang === 'zh' ? h[1] : `${h[0]} ${h[1]}`;
}

// ---------------------------------------------------------------- 夜審報表
function nightAudit(p: Page): void {
  const r = p.r;
  const day = r.int(1, 28);
  const a = desktopShell(p, r.pick(SYS_HOTEL), MENU_HOTEL, 7, p.t(`夜審報表 · 2026/12/${pad2(day)}`, `Night audit · Dec ${day}, 2026`));
  let y = a.y;
  p.sent([T(p.tc('稽核人員：', 'Auditor: ')), V(staffName(r, p.lang === 'en'), 'pii_value'), T(`  ·  ${p.tc('完成於', 'closed at')} 0${r.int(2, 5)}:${pad2(r.int(0, 59))}`)], a.x, y, 13, a.w);
  y += 32;
  const rooms = r.int(80, 320);
  const occ = r.int(50, 99);
  const adr = r.int(22, 68) * 100 + r.int(0, 99);
  const kpi: [string, string, TruthKind][] = [
    [p.t('住房率', 'Occupancy'), `${occ}.${r.int(0, 9)}%`, 'text'],
    ['ADR', money(p, adr), 'other_amount'],
    ['RevPAR', money(p, Math.round((adr * occ) / 100)), 'other_amount'],
    [p.t('客房收入', 'Room revenue'), money(p, Math.round((adr * rooms * occ) / 100)), 'other_amount'],
  ];
  const kw = Math.floor(a.w / 4);
  kpi.forEach(([l, v, k], i) => {
    p.put(l, a.x + i * kw, y, 12, 'label');
    p.put(v, a.x + i * kw, y + 20, 20, k, { maxW: kw - 16 });
  });
  y += 64;
  const half = Math.floor((a.w - 30) / 2);
  // 收入科目
  const revCols: Col[] = [
    { h: p.t('科目', 'Account'), w: half - 3 * 110 },
    { h: p.t('今日', 'Today'), w: 110, r: true },
    { h: p.t('本月', 'MTD'), w: 110, r: true },
    { h: p.t('去年同期', 'Last year'), w: 110, r: true },
  ];
  const accts = p.zh ? ['客房', '餐飲', '迷你吧', '洗衣', '停車', '服務費', '營業稅', '其他'] : ['Rooms', 'F&B', 'Minibar', 'Laundry', 'Parking', 'Service charge', 'VAT', 'Other'];
  const revRows: Cell[][] = accts.map((ac) => {
    const v = r.int(1, 900) * 100;
    return [ac, c(withCommas(v), 'other_amount'), c(withCommas(v * r.int(8, 20)), 'other_amount'), c(withCommas(Math.round(v * (0.7 + r.next() * 0.6))), 'other_amount')];
  });
  const yRev = table(p, a.x, y, revCols, revRows, { font: 13, rowH: 28, hFont: 12, maxY: a.y + a.h - 150 });
  // 付款方式
  const px = a.x + half + 30;
  const payCols: Col[] = [{ h: p.t('付款方式', 'Payment'), w: half - 140 }, { h: p.t('金額', 'Amount'), w: 140, r: true }];
  const pays = p.zh ? ['現金', 'Visa', 'Mastercard', 'JCB', '行動支付', '轉帳', '企業月結'] : ['Cash', 'Visa', 'Mastercard', 'JCB', 'Mobile pay', 'Bank transfer', 'City ledger'];
  const payRows: Cell[][] = pays.map((m) => [m, c(withCommas(r.int(0, 600) * 100), 'other_amount')]);
  let yp = table(p, px, y, payCols, payRows, { font: 13, rowH: 28, hFont: 12 });
  yp += 8;
  yp = kv(p, px, yp, 150, half - 150, p.t('零用金餘額', 'Petty cash balance'), money(p, r.int(5, 120) * 100), 'balance_labeled', 13, 28);
  if (r.chance(0.6)) {
    const lim = r.int(5, 40) * 10000;
    p.sent([T(p.tc('企業月結 星禾科技 · 信用額度 ', 'City ledger Northwind · limit ')), V(withCommas(lim), 'other_amount'), T(p.tc(' · 可用額度 ', ' · available ')), V(withCommas(Math.round(lim * r.next())), 'balance_labeled')], px, yp, 12, half);
    yp += 26;
  }
  y = Math.max(yRev, yp) + 14;
  // 收銀員
  const cashCols: Col[] = [
    { h: p.t('收銀員', 'Cashier'), w: 120 },
    { h: p.t('班別', 'Shift'), w: 80 },
    { h: p.t('備用金', 'Float'), w: 100, r: true },
    { h: p.t('現金收入', 'Cash in'), w: 110, r: true },
    { h: p.t('待繳回現金', 'Cash to remit'), w: 130, r: true },
    { h: p.t('短溢', 'Over/short'), w: 100, r: true },
  ];
  const cashRows: Cell[][] = [];
  for (let i = 0, n = r.int(2, 4); i < n; i++) {
    const inc = r.int(10, 300) * 100;
    cashRows.push([c(staffName(r, p.lang === 'en'), 'pii_value'), p.t(r.pick(['早班', '中班', '大夜']), r.pick(['AM', 'PM', 'Night'])), c(withCommas(5000), 'other_amount'), c(withCommas(inc), 'other_amount'), c(withCommas(inc), 'other_amount'), c(r.chance(0.7) ? '0' : `-${r.int(1, 9) * 100}`, 'other_amount')]);
  }
  y = table(p, a.x, y, cashCols, cashRows, { font: 13, rowH: 28, hFont: 12, maxY: a.y + a.h - 40 }) + 10;
  // 例外事項
  const ex: (() => Seg[])[] = [
    () => [T(`${roomNo(r)} ${p.tc('房價手動調整', 'rate override')} ${withCommas(r.int(20, 60) * 100)} → ${withCommas(r.int(10, 40) * 100)}，${p.tc('操作', 'by')} `), V(username(r), 'account')],
    () => [T(`${roomNo(r)} No-show，${p.tc('保證卡', 'card')} `), V(cardMasked(r), 'card'), T(p.tc(' 已收取一晚房費', ' charged one night'))],
    () => [T(`${roomNo(r)} ${p.tc('延退至 15:00，經理 ', 'late c/o 15:00 approved by ')}`), V(staffName(r, p.lang === 'en'), 'pii_value'), T(p.tc(' 核准', ''))],
    () => [T(p.tc(`房間 ${roomNo(r)} 換房至 ${roomNo(r)}（冷氣故障）`, `Room move ${roomNo(r)} → ${roomNo(r)} (A/C fault)`))],
  ];
  while (y < a.y + a.h - 20) {
    p.put('•', a.x, y, 13, 'text');
    y = p.sent(r.pick(ex)(), a.x + 16, y, 13, a.w - 20, { lineH: 24 });
  }
}

// ---------------------------------------------------------------- 日租房東訊息中心
function strInbox(p: Page): void {
  const r = p.r;
  const brand = r.pick(['Sora Stay', 'Nestwise Host', '空宿 管家台', 'Driftwood Homes']);
  const a = p.device === 'desktop' ? desktopShell(p, brand, [['收件匣', 'Inbox'], ['訂單', 'Bookings'], ['房源', 'Listings'], ['清潔排程', 'Cleaning'], ['門鎖', 'Smart locks'], ['報表', 'Reports']], 0, p.t('訊息', 'Messages')) : tabletBar(p, brand, p.t('訊息', 'Messages'));
  const listings = p.zh ? ['中山捷運套房 3F', '大稻埕老宅 2F', '信義景觀 12F', '西門町雙人房 5F', '安平海景小屋'] : ['Zhongshan Studio 3F', 'Dadaocheng Loft 2F', 'Xinyi View 12F', 'Ximen Double 5F', 'Anping Cottage'];
  const lw = Math.min(300, Math.floor(a.w * 0.27));
  const rw = a.w > 1100 ? 280 : 0;
  const mx = a.x + lw + 20;
  const mw = a.w - lw - 20 - (rw ? rw + 20 : 0);
  // 左側對話列表
  let y = a.y;
  p.put(p.t('搜尋旅客或房源', 'Search guests or listings'), a.x, y, 13, 'placeholder', { maxW: lw });
  y += 36;
  const guest = guestName(r, 0);
  const listing = r.pick(listings);
  while (y < a.y + a.h - 70) {
    const first = y < a.y + 40;
    p.put(first ? guest : guestName(r, 0), a.x, y, 14, 'pii_value', { maxW: lw - 70 });
    p.putR(r.pick([hhmm(r, 8, 23), p.t('昨天', 'Yesterday'), date(r, 1, 12)]), a.x + lw, y + 2, 11, 'text');
    p.put(first ? listing : r.pick(listings), a.x, y + 22, 12, 'text', { maxW: lw });
    const snip: Seg[] = r.pick([
      [T(p.tc('請問可以寄放行李嗎？', 'Can we drop bags early?'))],
      [T(p.tc('大門密碼 ', 'Door code ')), V(doorPin(r), 'password'), T(p.tc(' 已更新', ' updated'))],
      [T(p.tc('我們大概 11 點到', 'Arriving around 11pm'))],
      [T(p.tc('謝謝，房間很乾淨！', 'Thanks, the place was spotless!'))],
      [T(p.tc('我的電話是 ', 'My number is ')), V(intlPhone(r), 'phone')],
    ]);
    p.sent(snip, a.x, y + 42, 12, lw);
    y += 74;
  }
  // 中間對話
  y = a.y;
  p.put(guest, mx, y, 16, 'pii_value', { maxW: mw - 150 });
  p.putR(listing, mx + mw, y + 2, 12, 'text', { maxW: 150 });
  y += 40;
  const pin = doorPin(r);
  const msgs: [boolean, Seg[]][] = [
    [false, [T(p.tc('您好，我們預計 ', "Hi, we'll land on ")), T(`CI-${r.digits(3)} `), T(p.tc('班機落地，晚上 11 點左右入住，可以嗎？', 'and check in around 11pm, is that ok?'))]],
    [true, [T(p.tc('沒問題！自助入住：大門密碼 ', 'No problem! Self check-in: front door code ')), V(pin, 'password'), T(p.tc('，入住當天 15:00 後生效。', ', active from 3pm on arrival day.'))]],
    [true, [T('Wi-Fi: '), T(`${listing.split(' ')[0]}_5G `), T(p.tc('密碼 ', 'password ')), V(wifiPass(r), 'password')]],
    [false, [T(p.tc('同行的還有 ', "I'm travelling with ")), V(r.chance(0.5) ? fakeName(r) : enName(r, 0), 'pii_value'), T(p.tc('，入住登記需要她的護照嗎？', ', do you need her passport for registration?'))]],
    [true, [T(p.tc('需要的，請上傳兩位的證件照片，我們依法需登記。', 'Yes, please upload both IDs — we are required to register all guests.'))]],
    [false, [T(p.tc('如果找不到路可以打給我 ', 'If you cannot find us call me at ')), V(intlPhone(r), 'phone')]],
    [true, [T(p.tc(`地址：${r.pick(['臺北市中山區南京西路', '臺北市大同區迪化街一段', '臺南市安平區安平路'])}${r.int(10, 300)}號 ${r.int(2, 12)} 樓（一樓是咖啡店）`, `Address: No. ${r.int(10, 300)}, ${r.pick(['Nanjing W. Rd', 'Dihua St Sec. 1', 'Anping Rd'])}, ${r.int(2, 12)}F (above the café)`))]],
    [false, [T(p.tc('退房後可以放行李到下午嗎？', 'Can we leave bags after check-out?'))]],
  ];
  let k = r.int(0, 2);
  while (y < a.y + a.h - 80 && k < msgs.length) {
    const [host, segs] = msgs[k] as [boolean, Seg[]];
    k++;
    const bw = Math.floor(mw * 0.72);
    const bx = host ? mx + mw - bw : mx;
    y = p.para(segs, bx + 12, y, 14, bw - 24, { lineH: 21 }) + 2;
    p.put(`${hhmm(r, 8, 23)}${host ? p.t(' · 已讀', ' · Read') : ''}`, bx + 12, y, 11, 'text');
    y += 26;
  }
  p.put(p.t('輸入訊息…', 'Write a message…'), mx, a.y + a.h - 30, 14, 'placeholder');
  // 右側訂單
  if (rw) {
    const x = a.x + a.w - rw;
    let yy = a.y;
    const lw2 = p.zh ? 72 : 90;
    p.put(p.t('訂單', 'Reservation'), x, yy, 15, 'text');
    yy += 34;
    const d0 = r.int(1, 24);
    const rows: [string, string, TruthKind][] = [
      [p.t('訂單號', 'Code'), `HM${r.digits(8)}`, 'text'],
      [p.t('入住', 'Check-in'), date(r, 3, 12, d0), 'text'],
      [p.t('退房', 'Check-out'), date(r, 3, 12, d0 + r.int(1, 4)), 'text'],
      [p.t('人數', 'Guests'), String(r.int(1, 4)), 'text'],
      [p.t('電話', 'Phone'), r.chance(0.5) ? maskedPhone(r) : intlPhone(r), 'phone'],
      [p.t('實收', 'Payout'), money(p, r.int(20, 120) * 100), 'other_amount'],
      [p.t('門鎖', 'Lock'), r.pick(['Lockly-3F', 'Yale-12F', 'Igloo-2F']), 'text'],
    ];
    for (const [l, v, kk] of rows) yy = kv(p, x, yy, lw2, rw - lw2, l, v, kk, 13, 28);
    yy = p.sent([T(p.tc('本次門鎖密碼 ', 'Stay PIN ')), V(pin, 'password')], x, yy + 6, 13, rw) + 6;
    p.put(p.t('證件已驗證 ✓', 'ID verified ✓'), x, yy, 12, 'text');
  }
}

// ---------------------------------------------------------------- 遺失物
function lostFound(p: Page): void {
  const r = p.r;
  const a = p.device === 'desktop' ? desktopShell(p, r.pick(SYS_HOTEL), MENU_HOTEL, 8, p.t('遺失物登記', 'Lost & found')) : tabletBar(p, hotelName(p), p.t('遺失物登記', 'Lost & found'));
  const drawer = a.w > 1000 && r.chance(0.6);
  const dw = drawer ? 340 : 0;
  const edge = drawer ? a.x + a.w - dw - 16 : p.W;
  const items: [string, string][] = [['黑色長夾', 'Black wallet'], ['iPhone 充電線', 'Phone charger'], ['兒童外套', "Kid's jacket"], ['藍色雨傘', 'Blue umbrella'], ['AirPods 盒', 'Earbuds case'], ['金色手鍊', 'Gold bracelet'], ['筆電', 'Laptop'], ['眼鏡', 'Glasses'], ['護照夾', 'Passport holder']];
  const places: [string, string][] = [['客房', 'Room'], ['大廳沙發', 'Lobby sofa'], ['早餐廳', 'Breakfast room'], ['健身房', 'Gym'], ['B1 停車場', 'B1 car park']];
  const cols: Col[] = [
    { h: p.t('編號', 'No.'), w: 96 },
    { h: p.t('拾獲日', 'Found'), w: 96 },
    { h: p.t('地點', 'Location'), w: 130 },
    { h: p.t('物品', 'Item'), w: 150 },
    { h: p.t('拾獲人', 'Found by'), w: 100 },
    { h: p.t('保管', 'Storage'), w: 80 },
    { h: p.t('狀態', 'Status'), w: 90 },
    { h: p.t('領回人', 'Claimed by'), w: 100 },
  ];
  const rows: Cell[][] = [];
  const rowH = 34;
  for (let i = 0, n = rowsFit(a.y, a.y + a.h, rowH); i < n; i++) {
    const it = r.pick(items);
    const pl = r.pick(places);
    const claimed = r.chance(0.35);
    rows.push([
      `LF-${r.digits(5)}`,
      date(r, 1, 12),
      pl[0] === '客房' ? `${p.t('客房', 'Room')} ${roomNo(r)}` : p.t(pl[0], pl[1]),
      p.t(it[0], it[1]),
      c(staffName(r, p.lang === 'en'), 'pii_value'),
      `S-${r.int(1, 30)}`,
      claimed ? p.t('已領回', 'Returned') : p.t(r.pick(['保管中', '保管中', '已聯繫', '待銷毀']), r.pick(['Held', 'Held', 'Contacted', 'To dispose'])),
      claimed ? c(guestName(r, 0), 'pii_value') : '—',
    ]);
  }
  table(p, a.x, a.y, cols, rows, { font: 13, rowH, hFont: 12, edge });
  if (drawer) {
    const x = a.x + a.w - dw;
    let y = a.y;
    const lw = p.zh ? 76 : 96;
    p.put(`LF-${r.digits(5)}`, x, y, 16, 'text');
    y += 36;
    const it = r.pick(items);
    y = kv(p, x, y, lw, dw - lw, p.t('物品', 'Item'), p.t(it[0], it[1]), 'text', 13, 28);
    p.put(p.t('描述', 'Details'), x, y, 12, 'label');
    const desc: Seg[] = r.pick([
      [T(p.tc('內有身分證，姓名 ', 'Contains ID card, name ')), V(fakeName(r), 'pii_value'), T(p.tc('，現金約 2,000 元', ', ~NT$2,000 cash'))],
      [T(p.tc('內有健保卡與信用卡 ', 'NHI card and credit card ')), V(cardMasked(r), 'card')],
      [T(p.tc('貼紙寫著 ', 'Label reads ')), V(fakeMobile(r), 'phone'), T(p.tc('，請聯繫失主', ', please call owner'))],
      [T(p.tc('黑色，無明顯標記', 'Black, no markings'))],
    ]);
    y = p.para(desc, x + lw, y, 13, dw - lw, { lineH: 20, maxLines: 3 }) + 8;
    y = kv(p, x, y, lw, dw - lw, p.t('房號', 'Room'), roomNo(r), 'text', 13, 28);
    y = kv(p, x, y, lw, dw - lw, p.t('前住客', 'Last guest'), guestName(r, 0), 'pii_value', 13, 28);
    y = kv(p, x, y, lw, dw - lw, p.t('聯絡', 'Contact'), r.chance(0.5) ? fakeMobile(r) : intlPhone(r), 'phone', 13, 28);
    y += 10;
    p.put(p.t('領回登記', 'Claim'), x, y, 13, 'label');
    y += 26;
    y = kv(p, x, y, lw, dw - lw, p.t('領回人', 'Claimant'), fakeName(r), 'pii_value', 13, 28);
    y = kv(p, x, y, lw, dw - lw, p.t('證件', 'ID'), r.chance(0.6) ? twIdMasked(r) : passportMasked(r), 'id_number', 13, 28);
    y = kv(p, x, y, lw, dw - lw, p.t('經辦', 'Handled by'), empId(r), 'account', 13, 28);
    p.put(p.t('標記為已領回', 'Mark as returned'), x, Math.min(y + 10, p.H - 30), 14, 'text');
  }
}

// ---------------------------------------------------------------- 櫃台總覽
function frontDeskDashboard(p: Page): void {
  const r = p.r;
  const a = desktopShell(p, r.pick(SYS_HOTEL), MENU_HOTEL, 0, p.t('櫃台總覽', 'Front desk'));
  let y = a.y;
  const tiles: [string, string][] = [[p.t('今日抵達', 'Arrivals'), `${r.int(5, 40)} / ${r.int(40, 90)}`], [p.t('今日退房', 'Departures'), `${r.int(5, 40)} / ${r.int(40, 90)}`], [p.t('住店', 'In-house'), String(r.int(40, 300))], [p.t('可售房', 'Available'), String(r.int(0, 40))], [p.t('住房率', 'Occupancy'), `${r.int(50, 99)}%`]];
  const tw = Math.floor(a.w / tiles.length);
  tiles.forEach(([l, v], i) => {
    p.put(l, a.x + i * tw, y, 12, 'label');
    p.put(v, a.x + i * tw, y + 20, 22, 'text');
  });
  y += 70;
  const half = Math.floor((a.w - 30) / 2);
  p.put(p.t('VIP 與特別注意', 'VIPs & alerts'), a.x, y, 14, 'text');
  p.put(p.t('待辦與交辦', 'Traces & tasks'), a.x + half + 30, y, 14, 'text');
  y += 30;
  let yl = y;
  while (yl < a.y + a.h - 50) {
    p.put(guestName(r, 1), a.x, yl, 14, 'pii_value', { maxW: half - 160 });
    p.putR(`${p.t('房', 'Rm')} ${roomNo(r)} · ${r.pick(['VIP', 'Gold', p.t('回頭客', 'Repeat')])}`, a.x + half, yl, 12, 'text');
    const note: Seg[] = r.pick([
      [T(p.zh ? '高樓層、遠離電梯' : 'High floor, away from lift')],
      [V(p.zh ? '對花生過敏，早餐請通知廚房' : 'Peanut allergy – inform kitchen', 'pii_value')],
      [T(p.tc('生日 ', 'Birthday ')), V(date(r, 1, 12), 'pii_value'), T(p.tc('，房內放蛋糕', ' – cake in room'))],
      [T(p.tc('公司協議價 CORP-A', 'Corporate rate CORP-A'))],
    ]);
    yl = p.sent(note, a.x + 10, yl + 22, 12, half - 10) + 14;
  }
  let yr = y;
  const tx = a.x + half + 30;
  const tasks: (() => Seg[])[] = [
    () => [T(`06:30 ${p.tc('晨喚', 'Wake-up call')} ${p.tc('房', 'Rm')} ${roomNo(r)}`)],
    () => [T(`${hhmm(r, 9, 20)} `), V(r.chance(0.5) ? `${r.pick(['Mr.', 'Ms.'])} ${r.pick(EN_LAST)}` : honorific(r), 'pii_value'), T(p.tc(' 預約機場接送', ' airport transfer booked'))],
    () => [T(`${p.tc('房', 'Rm')} ${roomNo(r)} ${p.tc('加床已確認', 'extra bed confirmed')}`)],
    () => [T(p.tc('代收快遞 2 件，交給 ', 'Two parcels held for ')), V(guestName(r, 0), 'pii_value')],
    () => [T(`${p.tc('房', 'Rm')} ${roomNo(r)} ${p.tc('冷氣報修 → 工務', 'A/C ticket → engineering')}`)],
    () => [T(p.tc('交接：保險箱密碼重設 ', 'Handover: safe code reset to ')), V(r.digits(4), 'password'), T(` (${p.tc('房', 'Rm')} ${roomNo(r)})`)],
  ];
  while (yr < a.y + a.h - 30) {
    p.put('☐', tx, yr, 13, 'text');
    yr = p.sent(r.pick(tasks)(), tx + 22, yr, 13, half - 22, { lineH: 30 });
  }
}

// ---------------------------------------------------------------- 迷你吧入帳（作業單，不是個資填寫頁）
function minibarPosting(p: Page): void {
  const r = p.r;
  const a = p.device === 'phone' ? phoneShell(p, p.t('迷你吧入帳', 'Minibar posting'), null) : tabletBar(p, hotelName(p), p.t('迷你吧入帳', 'Minibar posting'));
  const f = p.device === 'phone' ? 14 : 15;
  let y = a.y;
  y = field(p, a.x, y, Math.min(260, a.w), p.t('房號', 'Room'), roomNo(r), 'text', { font: f });
  if (r.chance(0.6)) {
    p.sent([T(p.tc('住客：', 'Guest: ')), V(guestName(r, 1), 'pii_value')], a.x, y, 13, a.w);
    y += 30;
  }
  const items: [string, string, number][] = [['礦泉水', 'Water', 60], ['可樂', 'Cola', 80], ['啤酒', 'Beer', 150], ['洋芋片', 'Crisps', 120], ['巧克力', 'Chocolate', 180], ['堅果', 'Nuts', 200], ['紅酒小瓶', 'Wine mini', 450], ['泡麵', 'Cup noodles', 90]];
  const cols: Col[] = p.device === 'phone'
    ? [{ h: p.t('品項', 'Item'), w: 120 }, { h: p.t('數量', 'Qty'), w: 60, r: true }, { h: p.t('金額', 'Amt'), w: a.w - 180, r: true }]
    : [{ h: p.t('品項', 'Item'), w: 220 }, { h: p.t('單價', 'Price'), w: 110, r: true }, { h: p.t('數量', 'Qty'), w: 80, r: true }, { h: p.t('金額', 'Amount'), w: 130, r: true }];
  const rows: Cell[][] = [];
  let total = 0;
  for (const it of items) {
    if (!r.chance(0.6)) continue;
    const q = r.int(1, 3);
    total += q * it[2];
    rows.push(p.device === 'phone' ? [p.t(it[0], it[1]), String(q), c(withCommas(q * it[2]), 'other_amount')] : [p.t(it[0], it[1]), c(withCommas(it[2]), 'other_amount'), String(q), c(withCommas(q * it[2]), 'other_amount')]);
  }
  y = table(p, a.x, y, cols, rows, { font: f - 1, rowH: 32, hFont: 12, maxY: a.y + a.h - 120 }) + 8;
  y = kv(p, a.x, y, 120, 200, p.t('合計', 'Total'), money(p, total), 'other_amount', f, 34);
  y = field(p, a.x, y, a.w, p.t('備註', 'Note'), r.chance(0.5) ? p.t('補貨 2 瓶水', 'Restocked 2 waters') : null, 'text', { font: f, ph: p.t('選填', 'Optional') });
  const byId = r.chance(0.5);
  p.sent([T(p.tc('盤點人 ', 'Checked by ')), byId ? V(empId(r), 'account') : V(staffName(r, p.lang === 'en'), 'pii_value')], a.x, Math.min(y, a.y + a.h - 70), 13, a.w);
  p.putR(p.t('入帳至房帳', 'Post to folio'), a.x + a.w, a.y + a.h - 30, 15, 'text');
}

// ---------------------------------------------------------------- 員工班表
function staffSchedule(p: Page): void {
  const r = p.r;
  const a = desktopShell(p, r.pick(SYS_HOTEL), MENU_HOTEL, 9, p.t('排班表 · 2026 年 12 月第 3 週', 'Rota · Week 51, 2026'));
  let y = a.y;
  const days = p.zh ? ['一', '二', '三', '四', '五', '六', '日'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const d0 = r.int(1, 21);
  const cols: Col[] = [
    { h: p.t('姓名', 'Name'), w: 100 },
    { h: p.t('員編', 'Staff #'), w: 90 },
    { h: p.t('分機', 'Ext.'), w: 70 },
    ...days.map((d, i) => ({ h: `${d} ${d0 + i}`, w: Math.max(96, Math.floor((a.w - 260) / 7)) })),
  ];
  const shifts = ['A 07-15', 'B 15-23', 'C 23-07', 'A 07-15', 'B 15-23', p.t('休', 'Off'), p.t('休', 'Off')];
  const leaves = p.zh ? ['特休', '病假', '事假', '婚假', '產假', '補休'] : ['Annual', 'Sick', 'Personal', 'Wedding', 'Maternity', 'Comp'];
  const reasons = p.zh ? ['住院開刀', '產檢', '腸胃炎', '小孩發燒', '回診'] : ['Surgery', 'Prenatal check', 'Stomach flu', 'Child sick', 'Follow-up visit'];
  const rows: Cell[][] = [];
  const rowH = r.pick([34, 40]);
  for (let i = 0, n = rowsFit(y, a.y + a.h - 70, rowH); i < n; i++) {
    const row: Cell[] = [c(staffName(r, p.lang === 'en'), 'pii_value'), c(empId(r), 'account'), c(`#${r.int(200, 299)}`, 'phone')];
    for (let d = 0; d < 7; d++) {
      const k = r.int(0, 19);
      if (k === 0) row.push(c(r.pick(reasons), 'pii_value'));
      else if (k < 3) row.push(r.pick(leaves));
      else row.push(r.pick(shifts));
    }
    rows.push(row);
  }
  y = table(p, a.x, y, cols, rows, { font: 12, rowH, hFont: 12 }) + 10;
  if (y < a.y + a.h - 30) {
    p.sent([T(p.tc('請假單待核：', 'Leave pending: ')), V(staffName(r, p.lang === 'en'), 'pii_value'), T(p.tc(` ${r.pick(leaves)} 12/${pad2(r.int(1, 28))}，原因：`, ` ${r.pick(leaves)} Dec ${r.int(1, 28)}, reason: `)), V(r.pick(reasons), 'pii_value')], a.x, y, 13, a.w);
  }
}

export const HOTEL2_LAYOUTS: LayoutDef[] = [
  { name: 'z7_night_audit', devices: ['desktop'], build: nightAudit },
  { name: 'z7_str_host_inbox', devices: ['desktop', 'tablet'], build: strInbox },
  { name: 'z7_lost_found', devices: ['desktop', 'tablet'], build: lostFound },
  { name: 'z7_frontdesk_dashboard', devices: ['desktop'], build: frontDeskDashboard },
  { name: 'z7_minibar_posting', devices: ['tablet', 'phone'], build: minibarPosting },
  { name: 'z7_staff_schedule', devices: ['desktop'], build: staffSchedule },
];

