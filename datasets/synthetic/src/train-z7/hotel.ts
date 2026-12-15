/** 旅宿櫃台（一）：PMS 訂房列表、入住登記、房卡製作、帳務 folio、房務看板、旅客檔案 */
import type { LayoutDef } from './generate.js';
import type { TruthKind } from '../schema.js';
import { Page, T, V, c, table, rowsFit, field, kv, type Cell, type Col } from './core.js';
import { desktopShell, tabletBar, MENU_HOTEL } from './shell.js';
import {
  HOTELS, SYS_HOTEL, OTAS, ROOM_TYPES, ROOM_TYPES_ZH, PREF_ZH, PREF_EN, HEALTH_NOTES_ZH, HEALTH_NOTES_EN,
  pad2, enName, guestName, email, intlPhone, passport, passportMasked, twIdMasked, roomNo, plate,
  cardUid, ip, username, empId, loyaltyNo, confNo, cardMasked, wifiPass, date, hhmm, money,
  staffName, fakeName, fakeTwId, fakeMobile,
} from './data.js';
import { fakeAddress, fakeBirthday, withCommas } from '../fake.js';

function hotel(p: Page): string {
  const h = p.r.pick(HOTELS);
  return p.lang === 'en' ? h[0] : p.lang === 'zh' ? h[1] : `${h[0]} ${h[1]}`;
}

const NAT_ZH = ['中華民國', '日本', '韓國', '美國', '新加坡', '馬來西亞', '德國', '越南', '香港'];
const NAT_EN = ['Taiwan', 'Japan', 'Korea', 'USA', 'Singapore', 'Malaysia', 'Germany', 'Vietnam', 'Hong Kong'];

// ---------------------------------------------------------------- PMS 抵達列表
function pmsReservations(p: Page): void {
  const r = p.r;
  const day = r.int(1, 28);
  const a = desktopShell(p, r.pick(SYS_HOTEL), MENU_HOTEL, 1, p.t(`今日抵達 · 12/${pad2(day)}`, `Arrivals · Dec ${day}`));
  let y = a.y;
  const header = r.chance(0.72);
  if (header) {
    p.put(
      p.t(`抵達 ${r.int(8, 90)} · 住店 ${r.int(30, 260)} · 退房 ${r.int(8, 90)} · 住房率 ${r.int(55, 99)}.${r.int(0, 9)}%`, `Arrivals ${r.int(8, 90)} · In-house ${r.int(30, 260)} · Departures ${r.int(8, 90)} · Occ. ${r.int(55, 99)}.${r.int(0, 9)}%`),
      a.x, y, 13, 'text', { maxW: a.w - 260 },
    );
    p.putR(p.t('搜尋姓名 / 訂房編號', 'Search name / conf #'), a.x + a.w - 4, y, 13, 'placeholder');
    y += 40;
  }
  const cols: Col[] = [
    { h: p.t('訂房編號', 'Conf #'), w: 116 },
    { h: p.t('旅客', 'Guest'), w: 160 },
    { h: p.t('房號', 'Room'), w: 62 },
    { h: p.t('房型', 'Type'), w: 74 },
    { h: p.t('抵達', 'Arr'), w: 66 },
    { h: p.t('離開', 'Dep'), w: 66 },
    { h: p.t('晚', 'N'), w: 36, r: true },
    { h: p.t('人數', 'Pax'), w: 52 },
    { h: p.t('房價', 'Rate'), w: 92, r: true },
    { h: p.t('來源', 'Source'), w: 96 },
    { h: p.t('會員', 'Loyalty'), w: 124 },
    { h: p.t('電話', 'Phone'), w: 160 },
    { h: p.t('擔保', 'Guarantee'), w: 140 },
    { h: p.t('狀態', 'Status'), w: 90 },
  ];
  const rowH = r.pick([30, 34, 38]);
  const n = rowsFit(y, a.y + a.h - 30, rowH, header);
  const rows: Cell[][] = [];
  const st = p.zh ? ['預計抵達', '已入住', '保證', 'VIP', '未付訂金'] : ['Due in', 'Checked in', 'Guaranteed', 'VIP', 'No deposit'];
  for (let i = 0; i < n; i++) {
    const nights = r.int(1, 6);
    const src = r.pick(OTAS);
    rows.push([
      confNo(r),
      c(guestName(r, r.chance(0.6) ? 1 : 0), 'pii_value'),
      r.chance(0.8) ? roomNo(r) : '—',
      r.pick(ROOM_TYPES),
      date(r, 1, 12, day),
      date(r, 1, 12, Math.min(28, day + nights)),
      String(nights),
      `${r.int(1, 3)}/${r.int(0, 2)}`,
      c(withCommas(r.int(18, 98) * 100), 'other_amount'),
      src,
      r.chance(0.4) ? c(loyaltyNo(r), 'account') : '',
      c(r.chance(0.6) ? fakeMobile(r) : intlPhone(r), 'phone'),
      r.chance(0.7) ? c(cardMasked(r), 'card') : p.t('訂金', 'Deposit'),
      r.pick(st),
    ]);
  }
  table(p, a.x, y, cols, rows, { font: 13, rowH, header, hFont: 12 });
}

// ---------------------------------------------------------------- 入住登記（個資填寫頁）
function checkinRegistration(p: Page): void {
  const r = p.r;
  p.isPiiForm = true;
  const a = tabletBar(p, hotel(p), p.t('旅客登記卡', 'Registration card'));
  let y = a.y;
  // 唯讀訂房摘要
  const day = r.int(1, 26);
  const nights = r.int(1, 4);
  const sum: [string, string, TruthKind][] = [
    [p.t('訂房編號', 'Conf #'), confNo(r), 'text'],
    [p.t('房號', 'Room'), roomNo(r), 'text'],
    [p.t('房型', 'Room type'), p.zh ? r.pick(ROOM_TYPES_ZH) : r.pick(ROOM_TYPES), 'text'],
    [p.t('住宿期間', 'Stay'), `${date(r, 1, 12, day)} – ${date(r, 1, 12, day + nights)}`, 'text'],
    [p.t('房價 / 晚', 'Rate / night'), money(p, r.int(20, 90) * 100), 'other_amount'],
  ];
  const sw = Math.floor(a.w / sum.length);
  sum.forEach(([l, v, k], i) => {
    p.put(l, a.x + i * sw, y, 12, 'label', { maxW: sw - 10 });
    p.put(v, a.x + i * sw, y + 20, 15, k, { maxW: sw - 10 });
  });
  y += 62;
  const foreign = r.chance(0.45);
  const fill = r.next();
  const val = (v: string): string | null => (r.next() < 0.3 + fill * 0.7 ? v : null);
  const ni = r.int(0, NAT_ZH.length - 1);
  const nm = foreign ? enName(r, 0) : fakeName(r);
  const fields: [string, string | null, string, number?][] = [
    [p.t('姓名', 'Full name'), val(nm), p.t('與證件相同', 'As on ID')],
    [p.t('國籍', 'Nationality'), val(foreign ? (p.zh ? NAT_ZH[ni] as string : NAT_EN[ni] as string) : p.t('中華民國', 'Taiwan')), p.t('請選擇', 'Select')],
    [p.t('性別', 'Gender'), val(p.t(r.pick(['男', '女']), r.pick(['Male', 'Female']))), p.t('請選擇', 'Select')],
    [p.t('出生日期', 'Date of birth'), val(fakeBirthday(r)), 'YYYY/MM/DD'],
    [p.t('證件號碼', foreign ? 'Passport no.' : 'ID no.'), val(foreign ? passport(r) : fakeTwId(r)), p.t('護照或身分證', 'Passport or ID')],
    [p.t('手機', 'Mobile'), val(foreign ? intlPhone(r) : fakeMobile(r)), '+886'],
    ['Email', val(email(r)), 'name@example.com'],
    [p.t('地址', 'Home address'), val(foreign ? `${r.int(1, 99)}-${r.int(1, 30)} ${r.pick(['Maple St', 'Harbor Rd', 'Sakura-dori', 'Elm Ave'])}, ${r.pick(['Osaka', 'Busan', 'Portland', 'Leipzig'])}` : fakeAddress(r)), p.t('通訊地址', 'Street, city')],
    [p.t('公司名稱', 'Company'), val(r.pick(['星禾科技股份有限公司', '晨曦設計', 'Northwind Trading', '藍鯨物流'])), p.t('選填', 'Optional')],
    [p.t('統一編號', 'Tax ID'), val(r.digits(8)), p.t('開立公司發票用', 'For company invoice')],
    [p.t('車牌', 'Car plate'), val(plate(r)), p.t('停車用', 'For parking')],
    [p.t('預計抵達時間', 'ETA'), val(hhmm(r, 13, 23)), 'HH:MM'],
  ];
  const twoCol = a.w > 760;
  const colW = twoCol ? Math.floor((a.w - 40) / 2) : a.w;
  let yL = y;
  let yR = y;
  let col = 0;
  for (const [lab, v, ph] of fields) {
    const right = twoCol && col === 1;
    const cy = right ? yR : yL;
    if (cy > a.y + a.h - 160) break;
    const ny = field(p, right ? a.x + colW + 40 : a.x, cy, colW, lab, v, 'input_value', { font: 15, ph, req: r.chance(0.25) });
    if (right) yR = ny;
    else yL = ny;
    if (twoCol) col = 1 - col;
  }
  y = Math.max(yL, yR);
  if (y < a.y + a.h - 150) {
    const sp = r.chance(0.4) ? (p.zh ? r.pick(HEALTH_NOTES_ZH) : r.pick(HEALTH_NOTES_EN)) : p.zh ? r.pick(PREF_ZH) : r.pick(PREF_EN);
    y = field(p, a.x, y, a.w, p.t('特殊需求', 'Special requests'), val(sp), 'input_value', { font: 15, ph: p.t('例：高樓層、嬰兒床', 'e.g. high floor, baby cot'), lines: 2 });
  }
  if (y < a.y + a.h - 110 && r.chance(0.6)) {
    p.sent([T(p.tc('房內 Wi-Fi：', 'Room Wi-Fi: ')), T(`${hotel(p).split(' ')[0]}-Guest  `), T(p.tc('密碼 ', 'password ')), V(wifiPass(r), 'password')], a.x, y, 13, a.w);
    y += 28;
  }
  if (y < a.y + a.h - 90) {
    y = p.para([T(p.tc('本人同意貴飯店依個人資料保護法蒐集、處理及利用上述資料，僅用於住宿登記與法令要求之通報。', 'I agree that the hotel collects and uses the above data for registration and legally required reporting only.'))], a.x, y, 12, a.w, { lineH: 18, maxLines: 3 });
  }
  const by = a.y + a.h - 34;
  p.put(p.t('旅客簽名', 'Guest signature'), a.x, by, 14, 'label');
  p.putR(p.t('完成入住', 'Complete check-in'), a.x + a.w - 6, by, 15, 'text');
}

// ---------------------------------------------------------------- 房卡製作（對話框蓋在房況表上）
function keyEncoder(p: Page): void {
  const r = p.r;
  const a = desktopShell(p, r.pick(SYS_HOTEL), MENU_HOTEL, 3, p.t('房況', 'Room rack'));
  const mw = Math.min(560, a.w - 80);
  const mh = Math.min(520, a.h - 40);
  const mx = Math.round(a.x + (a.w - mw) / 2);
  const my = Math.round(a.y + (a.h - mh) / 2);
  p.occlude(mx - 4, my - 4, mw + 8, mh + 8);
  // 背景房況格
  const tw = 112;
  const th = 64;
  const st = ['VC', 'VD', 'OC', 'OD', 'OOO', 'DND'];
  for (let yy = a.y; yy + th < a.y + a.h; yy += th + 8) {
    const fl = r.int(2, 18);
    for (let xx = a.x, k = 1; xx + tw < a.x + a.w; xx += tw + 8, k++) {
      p.put(`${fl}${pad2(k)}`, xx + 8, yy + 6, 15, 'text');
      p.put(r.pick(st), xx + 8, yy + 30, 12, 'text');
      if (r.chance(0.3)) p.put(r.chance(0.5) ? fakeName(r) : enName(r, 1), xx + 44, yy + 30, 11, 'pii_value', { maxW: tw - 50 });
    }
  }
  // 對話框
  const blocks = p.blocks.splice(0);
  let y = my + 18;
  const x = mx + 24;
  const lw = p.zh ? 96 : 120;
  const vw = mw - lw - 56;
  p.put(p.t('製作房卡', 'Encode room key'), x, y, 18, 'text');
  p.icon(mx + mw - 40, y, 18);
  y += 44;
  const room = roomNo(r);
  y = kv(p, x, y, lw, vw, p.t('房號', 'Room'), room, 'text', 15, 32);
  y = kv(p, x, y, lw, vw, p.t('旅客', 'Guest'), guestName(r, 1), 'pii_value', 15, 32);
  const day = r.int(1, 26);
  y = kv(p, x, y, lw, vw, p.t('退房', 'Check-out'), `${date(r, 0, 12, day)} 11:00`, 'text', 15, 32);
  y = kv(p, x, y, lw, vw, p.t('張數', 'Keys'), String(r.int(1, 3)), 'text', 15, 32);
  y = kv(p, x, y, lw, vw, p.t('權限', 'Access'), p.t(`電梯 ${room.slice(0, -2)}F、健身房、泳池`, `Lift L${room.slice(0, -2)}, Gym, Pool`), 'text', 15, 32);
  y = p.sent([T(p.tc('製卡機 ', 'Encoder ')), T(`ENC-0${r.int(1, 4)} `), T('('), V(ip(r), 'account'), T(')')], x, y, 13, mw - 48) + 4;
  for (let k = 1, m = r.int(1, 3); k <= m; k++) {
    const ok = r.chance(0.8);
    y = p.sent([T(p.tc(`第 ${k} 張  UID `, `Key ${k}  UID `)), V(cardUid(r), 'account'), T(ok ? p.t('  ✓ 完成', '  ✓ Encoded') : p.t('  請放卡…', '  Place card…'))], x, y, 13, mw - 48) + 2;
  }
  y += 10;
  p.sent([T(p.tc('操作人員 ', 'Operator ')), V(r.chance(0.5) ? username(r) : empId(r), 'account')], x, y, 12, mw - 48);
  p.put(p.t('取消', 'Cancel'), x, my + mh - 40, 14, 'text');
  p.putR(p.t('複製一張', 'Duplicate'), mx + mw - 150, my + mh - 40, 14, 'text');
  p.putR(p.t('製卡', 'Encode'), mx + mw - 24, my + mh - 40, 14, 'text');
  p.blocks.push(...blocks);
}

// ---------------------------------------------------------------- 帳務 folio
function folio(p: Page): void {
  const r = p.r;
  const a = desktopShell(p, r.pick(SYS_HOTEL), MENU_HOTEL, 5, p.t('帳務明細', 'Guest folio'));
  let y = a.y;
  const day = r.int(1, 24);
  const nights = r.int(1, 4);
  const lw = p.zh ? 80 : 96;
  const colW = Math.floor(a.w / 3);
  const left: [string, string, TruthKind][] = [
    [p.t('旅客', 'Guest'), guestName(r, 1), 'pii_value'],
    [p.t('房號', 'Room'), roomNo(r), 'text'],
    [p.t('帳單號', 'Folio #'), `F${r.digits(6)}`, 'text'],
  ];
  const mid: [string, string, TruthKind][] = [
    [p.t('抵達', 'Arrival'), date(r, 0, 12, day), 'text'],
    [p.t('離開', 'Departure'), date(r, 0, 12, day + nights), 'text'],
    [p.t('會員號', 'Loyalty #'), loyaltyNo(r), 'account'],
  ];
  const right: [string, string, TruthKind][] = [
    [p.t('公司', 'Company'), r.pick(['星禾科技', 'Northwind Trading', '晨曦設計', '—']), 'text'],
    [p.t('統編', 'Tax ID'), r.digits(8), 'text'],
    [p.t('載具', 'e-Invoice'), `/${String.fromCharCode(65 + r.int(0, 25))}${r.digits(2)}${String.fromCharCode(65 + r.int(0, 25))}${r.int(0, 9)}${String.fromCharCode(65 + r.int(0, 25))}${r.int(0, 9)}`, 'account'],
  ];
  [left, mid, right].forEach((grp, gi) => {
    let yy = y;
    for (const [l, v, k] of grp) yy = kv(p, a.x + gi * colW, yy, lw, colW - lw - 16, l, v, k, 14, 28);
  });
  y += 3 * 28 + 8;
  if (r.chance(0.5)) {
    const al = p.put(p.t('帳單地址', 'Bill to'), a.x, y, 13, 'label');
    const ax = a.x + Math.max(lw, (al?.rect.w ?? 60) + 16);
    p.para([V(fakeAddress(r), 'pii_value')], ax, y, 14, a.w - (ax - a.x) - 20, { as: 'pii_value', maxLines: 1 });
    y += 30;
  }
  const cols: Col[] = [
    { h: p.t('日期', 'Date'), w: 90 },
    { h: p.t('代碼', 'Code'), w: 64 },
    { h: p.t('項目', 'Description'), w: Math.max(220, a.w - 90 - 64 - 120 - 130 - 40) },
    { h: p.t('單據', 'Ref'), w: 120 },
    { h: p.t('金額', 'Amount'), w: 130, r: true },
  ];
  const items: [string, string, string][] = [
    ['RM', '客房費', 'Room charge'], ['TX', '服務費 10%', 'Service charge 10%'], ['MB', '迷你吧', 'Minibar'], ['LD', '洗衣', 'Laundry'],
    ['FB', '早餐加購', 'Breakfast'], ['PK', '停車費', 'Parking'], ['RS', '客房餐飲', 'Room service'], ['SP', '加床', 'Extra bed'],
  ];
  const rows: Cell[][] = [];
  let total = 0;
  const maxRows = Math.max(3, rowsFit(y, a.y + a.h - 170, 30, true));
  for (let i = 0; i < maxRows; i++) {
    const it = r.pick(items);
    const amt = it[0] === 'RM' ? r.int(20, 90) * 100 : r.int(2, 60) * 10 * (it[0] === 'TX' ? 10 : 1);
    total += amt;
    rows.push([date(r, 1, 12, Math.min(28, day + Math.floor(i / 3))), it[0], p.t(it[1], it[2]), r.chance(0.5) ? `#${r.digits(5)}` : '', c(withCommas(amt), 'other_amount')]);
  }
  const payRows: Cell[][] = [];
  const paid = Math.round(total * r.pick([0, 0.3, 0.5, 1]));
  if (paid > 0) {
    payRows.push([date(r, 1, 12, day), 'PY', { segs: [T(p.tc('信用卡 ', 'Card ')), V(cardMasked(r), 'card')] }, `AUTH ${r.digits(6)}`, c(`-${withCommas(paid)}`, 'other_amount')]);
  }
  if (r.chance(0.4)) payRows.push([date(r, 1, 12, day), 'DP', p.t('訂金（已收）', 'Deposit received'), '', c(`-${withCommas(r.int(5, 30) * 100)}`, 'other_amount')]);
  y = table(p, a.x, y, cols, [...rows, ...payRows], { font: 13, rowH: 30, hFont: 12, maxY: a.y + a.h - 110 });
  y += 10;
  const tx = a.x + a.w - 360;
  const tot: [string, string][] = [
    [p.t('消費合計', 'Total charges'), withCommas(total)],
    [p.t('已付', 'Payments'), withCommas(paid)],
    [p.t('尚欠金額', 'Balance due'), money(p, Math.max(0, total - paid))],
  ];
  for (const [l, v] of tot) {
    if (y > p.H - 40) break;
    p.put(l, tx, y, 14, 'label');
    p.putR(v, a.x + a.w - 8, y, 15, 'other_amount');
    y += 28;
  }
  p.put(p.t('列印帳單', 'Print folio'), a.x, Math.min(y, p.H - 40), 14, 'text');
  p.put(p.t('結帳', 'Settle'), a.x + 120, Math.min(y, p.H - 40), 14, 'text');
}

// ---------------------------------------------------------------- 房務看板
function housekeepingBoard(p: Page): void {
  const r = p.r;
  const a = tabletBar(p, hotel(p), p.t('房務看板', 'Housekeeping'));
  let y = a.y;
  p.put(p.t(`待清 ${r.int(5, 60)} · 清潔中 ${r.int(1, 20)} · 待檢 ${r.int(0, 15)} · 故障 ${r.int(0, 4)}`, `Dirty ${r.int(5, 60)} · In progress ${r.int(1, 20)} · Inspect ${r.int(0, 15)} · OOO ${r.int(0, 4)}`), a.x, y, 13, 'text', { maxW: a.w });
  y += 32;
  const side = a.w > 900;
  const sw = side ? 220 : 0;
  const gx = a.x + sw;
  if (side) {
    p.put(p.t('房務員', 'Attendants'), a.x, y, 13, 'label');
    let sy = y + 28;
    for (let i = 0, m = r.int(4, 8); i < m && sy < a.y + a.h - 50; i++) {
      p.put(staffName(r, p.lang === 'en'), a.x, sy, 13, 'pii_value', { maxW: 110 });
      p.put(empId(r), a.x + 116, sy, 11, 'account', { maxW: 90 });
      p.put(p.t(`${r.int(4, 16)} 間`, `${r.int(4, 16)} rooms`), a.x + 4, sy + 20, 11, 'text');
      sy += 48;
    }
  }
  const tw = r.pick([150, 168, 180]);
  const th = 96;
  const st = ['VC', 'VD', 'OC', 'OD', 'OOO', 'VI'];
  const fl = r.int(2, 15);
  let k = 1;
  for (let yy = y; yy + th <= a.y + a.h; yy += th + 10) {
    for (let xx = gx; xx + tw <= a.x + a.w; xx += tw + 10) {
      const room = `${fl + Math.floor(k / 30)}${pad2((k % 30) + 1)}`;
      k++;
      p.put(room, xx + 10, yy + 6, 18, 'text');
      p.putR(r.pick(st), xx + tw - 10, yy + 9, 12, 'text');
      const w = r.int(0, 9);
      if (w < 4) p.put(staffName(r, p.lang === 'en'), xx + 10, yy + 34, 12, 'pii_value', { maxW: tw - 20 });
      else if (w < 6) p.put(p.t(`預退 ${hhmm(r, 10, 12)}`, `Due out ${hhmm(r, 10, 12)}`), xx + 10, yy + 34, 12, 'text', { maxW: tw - 20 });
      else p.put(r.pick(['DND', p.t('請勿打擾', 'Do not disturb'), p.t('續住', 'Stay-over'), p.t('已檢查', 'Inspected')]), xx + 10, yy + 34, 12, 'text', { maxW: tw - 20 });
      const nt = r.int(0, 9);
      if (nt === 0) p.para([V(p.zh ? r.pick(HEALTH_NOTES_ZH) : r.pick(HEALTH_NOTES_EN), 'pii_value')], xx + 10, yy + 58, 11, tw - 20, { maxLines: 2, lineH: 15 });
      else if (nt < 3) p.put(p.zh ? r.pick(PREF_ZH) : r.pick(PREF_EN), xx + 10, yy + 58, 11, 'text', { maxW: tw - 20 });
      else if (nt < 4) p.put(p.t(`備品：毛巾 ×${r.int(1, 4)}`, `Towels ×${r.int(1, 4)}`), xx + 10, yy + 58, 11, 'text', { maxW: tw - 20 });
    }
  }
}

// ---------------------------------------------------------------- 旅客檔案
function guestProfile(p: Page): void {
  const r = p.r;
  const a = desktopShell(p, r.pick(SYS_HOTEL), MENU_HOTEL, 6, p.t('旅客檔案', 'Guest profile'));
  let y = a.y;
  const foreign = r.chance(0.5);
  p.icon(a.x, y, 56);
  p.put(foreign ? enName(r, 0) : fakeName(r), a.x + 70, y + 2, 22, 'pii_value', { maxW: 360 });
  const tier = r.pick(['Gold', 'Platinum', 'Silver', 'Blue']);
  p.sent([T(`${tier} · `), V(loyaltyNo(r), 'account')], a.x + 70, y + 34, 13, 400);
  const pts = r.int(200, 80000);
  const bx = a.x + a.w - 220;
  p.put(p.t('可用點數', 'Points balance'), bx, y + 2, 12, 'label');
  p.put(withCommas(pts), bx, y + 22, 22, 'balance_labeled');
  y += 80;
  const colW = Math.floor((a.w - 30) / 2);
  const lw = p.zh ? 84 : 110;
  const ni = r.int(0, NAT_ZH.length - 1);
  const leftF: [string, string, TruthKind][] = [
    [p.t('生日', 'Birthday'), fakeBirthday(r), 'pii_value'],
    [p.t('國籍', 'Nationality'), foreign ? (p.zh ? NAT_ZH[ni] as string : NAT_EN[ni] as string) : p.t('中華民國', 'Taiwan'), 'pii_value'],
    [p.t('證件', 'Document'), foreign ? passportMasked(r) : twIdMasked(r), 'id_number'],
    [p.t('手機', 'Mobile'), foreign ? intlPhone(r) : fakeMobile(r), 'phone'],
    ['Email', email(r), 'email'],
  ];
  let yl = y;
  for (const [l, v, k] of leftF) yl = kv(p, a.x, yl, lw, colW - lw - 10, l, v, k, 14, 30);
  p.put(p.t('地址', 'Address'), a.x, yl, 13, 'label');
  yl = p.para([V(fakeAddress(r), 'pii_value')], a.x + lw, yl, 14, colW - lw - 10, { as: 'pii_value', lineH: 20, maxLines: 2 }) + 8;
  let yr = y;
  const rx = a.x + colW + 30;
  p.put(p.t('偏好', 'Preferences'), rx, yr, 13, 'label');
  yr += 24;
  for (let i = 0, m = r.int(1, 3); i < m; i++) {
    p.put('· ' + (p.zh ? r.pick(PREF_ZH) : r.pick(PREF_EN)), rx, yr, 13, 'text');
    yr += 24;
  }
  if (r.chance(0.55)) {
    p.put(p.t('注意事項', 'Alerts'), rx, yr + 4, 13, 'label');
    yr += 28;
    yr = p.para([V(p.zh ? r.pick(HEALTH_NOTES_ZH) : r.pick(HEALTH_NOTES_EN), 'pii_value')], rx, yr, 13, colW - 20, { lineH: 20, maxLines: 2 });
  }
  p.put(p.t('行銷同意：Email ✓ 簡訊 ✗', 'Marketing: Email ✓ SMS ✗'), rx, yr + 6, 12, 'text');
  y = Math.max(yl, yr + 30) + 10;
  p.put(p.t('住宿紀錄', 'Stay history'), a.x, y, 14, 'text');
  y += 28;
  const cols: Col[] = [
    { h: p.t('入住', 'Arrival'), w: 120 },
    { h: p.t('晚數', 'Nights'), w: 70, r: true },
    { h: p.t('房號', 'Room'), w: 80 },
    { h: p.t('房型', 'Type'), w: 90 },
    { h: p.t('訂房編號', 'Conf #'), w: 130 },
    { h: p.t('消費', 'Revenue'), w: 120, r: true },
    { h: p.t('來源', 'Source'), w: 110 },
  ];
  const rows: Cell[][] = [];
  for (let i = 0, m = rowsFit(y, a.y + a.h, 30); i < m; i++) {
    rows.push([`${2020 + r.int(0, 6)}/${pad2(r.int(1, 12))}/${pad2(r.int(1, 28))}`, String(r.int(1, 7)), roomNo(r), r.pick(ROOM_TYPES), confNo(r), c(withCommas(r.int(30, 400) * 100), 'other_amount'), r.pick(OTAS)]);
  }
  table(p, a.x, y, cols, rows, { font: 13, rowH: 30, hFont: 12 });
}

export const HOTEL_LAYOUTS: LayoutDef[] = [
  { name: 'z7_pms_arrivals', devices: ['desktop'], build: pmsReservations },
  { name: 'z7_checkin_registration', devices: ['tablet'], build: checkinRegistration },
  { name: 'z7_key_encoder', devices: ['desktop'], build: keyEncoder },
  { name: 'z7_folio', devices: ['desktop'], build: folio },
  { name: 'z7_housekeeping_board', devices: ['tablet'], build: housekeepingBoard },
  { name: 'z7_guest_profile', devices: ['desktop'], build: guestProfile },
];
