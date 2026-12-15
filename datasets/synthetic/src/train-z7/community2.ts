/** 社區物業管理（二）：住戶帳務（手機）、包裹領取、車位車輛、車牌辨識、公設預約、報修 */
import type { LayoutDef } from './generate.js';
import type { TruthKind } from '../schema.js';
import { Page, T, V, c, table, rowsFit, field, kv, type Cell, type Col, type Seg } from './core.js';
import { desktopShell, phoneShell, tabletBar, MENU_COMMUNITY } from './shell.js';
import {
  COMMUNITIES, COMMUNITIES_EN, SYS_COMMUNITY, CARRIERS, VENDORS, pad2, enName, email, maskedPhone,
  unitCode, plate, ip, pickupCode, tracking, date, hhmm, money, staffName, honorific,
  fakeName, fakeMobile, fakeLandline,
} from './data.js';
import { withCommas } from '../fake.js';

function commName(p: Page): string {
  return p.zh ? p.r.pick(COMMUNITIES) : p.r.pick(COMMUNITIES_EN);
}

// ---------------------------------------------------------------- 住戶帳務（手機）
function feeHousehold(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const a = phoneShell(p, p.t('住戶帳務', 'Household billing'), p.zh ? ['首頁', '住戶', '帳務', '更多'] : ['Home', 'Units', 'Billing', 'More']);
  let y = a.y;
  p.put(unitCode(r, uf), a.x, y, 20, 'account');
  y += 30;
  p.sent([T(p.tc('屋主 ', 'Owner ')), V(fakeName(r), 'pii_value'), T(p.tc(` · ${r.int(18, 70)}.${r.int(10, 99)} 坪`, ` · ${r.int(60, 230)} m²`))], a.x, y, 13, a.w);
  y += 34;
  const v = r.int(0, 2);
  const bal = r.int(0, 60) * 100 + r.pick([0, 50]);
  if (v === 0) {
    p.put(p.t('預繳餘額', 'Prepaid balance'), a.x + 12, y, 13, 'label');
    p.put(money(p, bal), a.x + 12, y + 22, 26, 'balance_labeled', { maxW: a.w - 24 });
  } else {
    p.put(v === 1 ? p.t('預繳帳戶', 'Prepaid account') : p.t('管理費帳戶', 'Fee account'), a.x + 12, y, 13, 'text');
    p.put(money(p, bal), a.x + 12, y + 22, 26, 'balance_unlabeled', { maxW: a.w - 24 });
  }
  if (r.chance(0.5)) p.putR(p.t(`可抵 ${r.int(0, 6)} 期`, `Covers ${r.int(0, 6)} mo.`), a.x + a.w - 12, y + 32, 12, 'text');
  y += 74;
  const due = r.int(18, 80) * 40;
  y = kv(p, a.x, y, 110, a.w - 110, p.t('本期應繳', 'Amount due'), money(p, due), 'other_amount', 14, 28);
  y = kv(p, a.x, y, 110, a.w - 110, p.t('繳費期限', 'Due date'), date(r, 0, 12, 31), 'text', 14, 28);
  const pm = r.int(0, 2);
  p.put(p.t('扣款方式', 'Pay by'), a.x, y, 13, 'label');
  if (pm === 0) p.sent([T(p.tc('信用卡 ', 'Card ')), V(`•••• ${r.digits(4)}`, 'card')], a.x + 110, y, 14, a.w - 110);
  else if (pm === 1) p.sent([T(p.tc('銀行代扣 ', 'Bank debit ')), V(`${p.t('尾號', 'ending')} ${r.digits(4)}`, 'account')], a.x + 110, y, 14, a.w - 110);
  else p.put(p.t('超商條碼', 'Store barcode'), a.x + 110, y, 14, 'text');
  y += 40;
  p.put(p.t('繳費紀錄', 'History'), a.x, y, 14, 'text');
  y += 28;
  for (let m = 12; m >= 1 && y < a.y + a.h - 50; m--) {
    p.put(`2026/${pad2(m)} ${p.t('管理費', 'Fee')}`, a.x, y, 13, 'text');
    p.putR(withCommas(due), a.x + a.w - 70, y, 13, 'other_amount');
    p.putR(r.chance(0.85) ? p.t('已繳', 'Paid') : p.t('未繳', 'Due'), a.x + a.w, y, 12, 'text');
    y += 30;
  }
  if (y < a.y + a.h - 24) {
    p.put(p.t('催繳通知', 'Send reminder'), a.x, a.y + a.h - 24, 14, 'text');
    p.putR(p.t('開立收據', 'Issue receipt'), a.x + a.w, a.y + a.h - 24, 14, 'text');
  }
}

// ---------------------------------------------------------------- 包裹領取（手機）
function parcelPickup(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const a = phoneShell(p, p.t('包裹領取', 'Parcel pickup'), null);
  let y = a.y;
  p.put(p.t('收件戶', 'Unit'), a.x, y, 12, 'label');
  p.put(p.t('收件人', 'Recipient'), a.x + 140, y, 12, 'label');
  y += 20;
  p.put(unitCode(r, uf), a.x, y, 18, 'account', { maxW: 130 });
  p.put(r.chance(0.8) ? fakeName(r) : enName(r, 0), a.x + 140, y, 18, 'pii_value', { maxW: a.w - 140 });
  y += 36;
  const nParcel = r.int(1, 4);
  p.put(p.t(`待領 ${nParcel} 件`, `${nParcel} waiting`), a.x, y, 14, 'text');
  y += 28;
  for (let i = 0; i < nParcel; i++) {
    p.put(r.pick(CARRIERS), a.x + 4, y, 13, 'text', { maxW: 120 });
    p.putR(`${String.fromCharCode(65 + r.int(0, 5))}-${r.int(1, 12)}`, a.x + a.w, y, 12, 'text');
    p.put(tracking(r), a.x + 4, y + 20, 12, 'text', { maxW: a.w - 80 });
    p.putR(`${date(r, 1, 12)} ${hhmm(r, 8, 21)}`, a.x + a.w, y + 20, 11, 'text');
    y += 50;
  }
  y += 6;
  const ver = r.int(0, 2);
  if (ver === 0) {
    p.put(p.t('取件碼', 'Pickup code'), a.x, y, 13, 'label');
    p.put(r.chance(0.3) ? '● ● ● ● ● ●' : pickupCode(r), a.x + 10, y + 24, 20, 'password');
    y += 64;
  } else if (ver === 1) {
    p.put(p.t('核對手機末三碼', 'Last 3 digits of phone'), a.x, y, 13, 'label');
    p.put(r.digits(3), a.x + 10, y + 24, 20, 'phone');
    y += 64;
  } else {
    p.sent([T(p.tc('簡訊已傳至 ', 'SMS sent to ')), V(maskedPhone(r), 'phone')], a.x, y, 13, a.w);
    y += 30;
  }
  if (r.chance(0.35)) {
    p.sent([T(p.tc('代領：', 'Proxy: ')), V(fakeName(r), 'pii_value'), T(p.tc('（家人）', ' (family)'))], a.x, y, 13, a.w);
    y += 30;
  }
  p.put(p.t('簽名', 'Signature'), a.x, y, 12, 'label');
  y += 90;
  p.put(p.t('確認領取', 'Confirm pickup'), a.x + a.w / 2 - 36, y, 16, 'text');
  y += 44;
  p.put(p.t('今日已領取', 'Picked up today'), a.x, y, 13, 'label');
  y += 26;
  while (y < a.y + a.h - 20) {
    p.sent([T(`${hhmm(r, 8, 21)} `), V(r.chance(0.8) ? fakeName(r) : honorific(r), 'pii_value'), T(p.tc(` 領取 ${r.int(1, 3)} 件`, ` took ${r.int(1, 3)}`))], a.x, y, 13, a.w);
    y += 26;
  }
}

// ---------------------------------------------------------------- 車位車輛
function parkingRegistry(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const a = desktopShell(p, r.pick(SYS_COMMUNITY), MENU_COMMUNITY, 5, p.t('車位與車輛', 'Parking & vehicles'));
  let y = a.y;
  const header = r.chance(0.7);
  if (header) {
    p.put(p.t(`汽車位 ${r.int(80, 400)} · 機車位 ${r.int(100, 600)} · 空位 ${r.int(0, 40)} · 臨停 ${r.int(0, 12)}`, `Car ${r.int(80, 400)} · Scooter ${r.int(100, 600)} · Free ${r.int(0, 40)} · Temp ${r.int(0, 12)}`), a.x, y, 13, 'text');
    p.putR(p.t('搜尋車牌、戶號', 'Search plate, unit'), a.x + a.w, y, 13, 'placeholder');
    y += 40;
  }
  const cols: Col[] = [
    { h: p.t('車位', 'Space'), w: 84 },
    { h: p.t('車牌', 'Plate'), w: 104 },
    { h: p.t('車種', 'Type'), w: 78 },
    { h: p.t('廠牌 / 顏色', 'Make / colour'), w: 140 },
    { h: p.t('戶號', 'Unit'), w: 96 },
    { h: p.t('車主', 'Owner'), w: 100 },
    { h: p.t('停車證', 'Permit'), w: 96 },
    { h: 'eTag', w: 170 },
    { h: p.t('月租', 'Monthly'), w: 84, r: true },
    { h: p.t('到期', 'Expires'), w: 100 },
  ];
  const rowH = r.pick([32, 36]);
  const n = rowsFit(y, a.y + a.h - 10, rowH, header);
  const makes = p.zh ? ['豐田 白', '本田 灰', '日產 黑', '特斯拉 紅', '三陽 藍', '光陽 白', 'Gogoro 灰'] : ['Toyota white', 'Honda grey', 'Nissan black', 'Tesla red', 'SYM blue', 'Kymco white', 'Gogoro grey'];
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    const moto = r.chance(0.3);
    const empty = r.chance(0.1);
    if (empty) {
      rows.push([`${moto ? 'M' : 'B'}${r.int(1, 3)}-${String(r.int(1, 260)).padStart(3, '0')}`, '—', '', '', '', '', '', '', c(withCommas(r.pick([0, 500, 1200, 2500, 3000])), 'other_amount'), p.t('空位', 'Vacant')]);
      continue;
    }
    rows.push([
      `${moto ? 'M' : 'B'}${r.int(1, 3)}-${String(r.int(1, 260)).padStart(3, '0')}`,
      c(plate(r), 'pii_value'),
      moto ? p.t('機車', 'Scooter') : p.t(r.pick(['轎車', '休旅', '電動車']), r.pick(['Sedan', 'SUV', 'EV'])),
      r.pick(makes),
      c(unitCode(r, uf), 'account'),
      c(fakeName(r), 'pii_value'),
      c(`${moto ? 'MP' : 'CP'}-${r.digits(4)}`, 'account'),
      r.chance(0.7) ? c(`E${r.digits(3)}-${r.digits(4)}-${r.digits(5)}`, 'account') : '—',
      c(withCommas(r.pick([0, 500, 1200, 2500, 3000])), 'other_amount'),
      date(r, 0),
    ]);
  }
  table(p, a.x, y, cols, rows, { font: 13, rowH, header, hFont: 12 });
}

// ---------------------------------------------------------------- 車牌辨識閘門
function lprGate(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const a = p.device === 'desktop' ? desktopShell(p, r.pick(SYS_COMMUNITY), MENU_COMMUNITY, 5, p.t('車道監控', 'Gate monitor')) : tabletBar(p, commName(p), p.t('車道監控', 'Gate monitor'));
  let y = a.y;
  const camW = Math.floor((a.w - 20) / 2);
  const camH = Math.min(230, Math.floor(a.h * 0.36));
  for (let k = 0; k < 2; k++) {
    const x = a.x + k * (camW + 20);
    p.put(`CAM-0${k + 1} ${p.t(k === 0 ? '車道入口' : '車道出口', k === 0 ? 'Ramp in' : 'Ramp out')}`, x + 10, y + 8, 12, 'text');
    p.putR(`2026-12-${pad2(r.int(1, 28))} ${hhmm(r)}:${pad2(r.int(0, 59))}`, x + camW - 10, y + 8, 12, 'text');
    if (r.chance(0.8)) {
      p.put(plate(r), x + camW / 2 - 50, y + camH - 70, 22, 'pii_value');
      p.put(`${r.int(82, 99)}.${r.int(0, 9)}%`, x + camW / 2 - 20, y + camH - 36, 12, 'text');
    } else {
      p.put(p.t('無車輛', 'No vehicle'), x + camW / 2 - 30, y + camH / 2, 14, 'text');
    }
  }
  y += camH + 20;
  const gw = r.int(1, 3);
  p.sent([T(p.tc(`閘道器 GW-0${gw} `, `Gateway GW-0${gw} `)), V(ip(r), 'account'), T(p.tc(' 連線中', ' online'))], a.x, y, 12, a.w / 2);
  p.putR(p.t('手動開閘', 'Open gate'), a.x + a.w, y, 14, 'text');
  y += 34;
  p.put(p.t('進出紀錄', 'Events'), a.x, y, 14, 'label');
  y += 28;
  const f = 13;
  while (y < a.y + a.h - f * 1.6) {
    const t = `${hhmm(r, 6, 23)}:${pad2(r.int(0, 59))}`;
    const dir = r.pick(['IN ', 'OUT']);
    const ev = r.int(0, 9);
    let segs: Seg[];
    if (ev < 5) segs = [T(`${t}  ${dir}  `), V(plate(r), 'pii_value'), T(p.tc('  住戶 ', '  resident ')), V(unitCode(r, uf), 'account'), T(p.tc('  ✓ 開閘', '  ✓ opened'))];
    else if (ev < 7) segs = [T(`${t}  ${dir}  `), V(plate(r), 'pii_value'), T(p.tc('  訪客 臨停 ', '  visitor temp ')), T(`${r.int(10, 120)} min`)];
    else if (ev < 8) segs = [T(`${t}  ${dir}  `), T(p.tc('未辨識  人工開閘 ', 'unread  manual open by ')), V(staffName(r, p.lang === 'en'), 'pii_value')];
    else if (ev < 9) segs = [T(`${t}  ${dir}  `), V(plate(r), 'pii_value'), T(p.tc('  黑名單 ✗ 拒絕', '  blocked ✗ denied'))];
    else segs = [T(`${t}  `), T(p.tc(`GW-0${gw} 心跳逾時，已重連`, `GW-0${gw} heartbeat timeout, reconnected`))];
    y = p.sent(segs, a.x, y, f, a.w, { lineH: Math.round(f * 1.6) });
  }
}

// ---------------------------------------------------------------- 公設預約
function amenityBooking(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const a = p.device === 'desktop' ? desktopShell(p, r.pick(SYS_COMMUNITY), MENU_COMMUNITY, 6, p.t('公設預約', 'Amenity bookings')) : tabletBar(p, commName(p), p.t('公設預約', 'Amenity bookings'));
  const fac = p.zh ? ['健身房', 'KTV 室', '烤肉區', '游泳池', '會議室', '桌球室', '交誼廳'] : ['Gym', 'Karaoke', 'BBQ', 'Pool', 'Meeting rm', 'Ping-pong', 'Lounge'];
  const panel = a.w > 1000 && r.chance(0.7);
  const pw = panel ? 300 : 0;
  const gw = a.w - pw - (panel ? 20 : 0);
  let y = a.y;
  const day = r.int(1, 28);
  p.put(p.t(`2026/12/${pad2(day)}（${r.pick(['一', '二', '三', '四', '五', '六', '日'])}）`, `Dec ${day}, 2026`), a.x, y, 15, 'text');
  y += 34;
  const tcw = 64;
  const nf = Math.min(fac.length, Math.floor((gw - tcw) / 130));
  const cw = Math.floor((gw - tcw) / nf);
  for (let j = 0; j < nf; j++) p.put(fac[j] as string, a.x + tcw + j * cw + 6, y, 13, 'label', { maxW: cw - 12 });
  y += 30;
  const rowH = 44;
  for (let h = r.int(6, 9); y + rowH <= a.y + a.h; h++) {
    p.put(`${pad2(h % 24)}:00`, a.x, y + 4, 12, 'text');
    for (let j = 0; j < nf; j++) {
      const x = a.x + tcw + j * cw + 6;
      const k = r.int(0, 9);
      if (k < 3) p.sent([V(unitCode(r, uf), 'account'), T(' '), V(r.chance(0.6) ? honorific(r) : fakeName(r), 'pii_value')], x, y + 4, 12, cw - 12);
      else if (k < 5) p.put(unitCode(r, uf), x, y + 4, 12, 'account', { maxW: cw - 12 });
      else if (k < 6) p.put(p.t('維護中', 'Closed'), x, y + 4, 12, 'text');
      else if (k < 7) p.put(p.t(`已滿 ${r.int(4, 12)}/${r.int(12, 12)}`, `Full`), x, y + 4, 12, 'text');
    }
    y += rowH;
  }
  if (panel) {
    const x = a.x + a.w - pw;
    let py = a.y;
    const lw = p.zh ? 72 : 90;
    p.put(p.t('預約明細', 'Booking'), x, py, 15, 'text');
    py += 34;
    const rows: [string, string, TruthKind][] = [
      [p.t('預約編號', 'Booking #'), `AB${r.digits(6)}`, 'text'],
      [p.t('設施', 'Facility'), r.pick(fac), 'text'],
      [p.t('時段', 'Time'), ((h) => `${pad2(h)}:00–${pad2(h + r.int(1, 3))}:00`)(r.int(8, 19)), 'text'],
      [p.t('戶號', 'Unit'), unitCode(r, uf), 'account'],
      [p.t('預約人', 'Booked by'), fakeName(r), 'pii_value'],
      [p.t('電話', 'Phone'), fakeMobile(r), 'phone'],
      [p.t('人數', 'Guests'), String(r.int(1, 12)), 'text'],
      [p.t('費用', 'Fee'), money(p, r.pick([0, 100, 200, 300, 500])), 'other_amount'],
      [p.t('押金', 'Deposit'), money(p, r.pick([500, 1000, 2000])), 'other_amount'],
    ];
    for (const [l, v, k] of rows) py = kv(p, x, py, lw, pw - lw, l, v, k, 13, 28);
    if (r.chance(0.6)) {
      const used = r.int(1, 4);
      py = p.sent([T(p.tc(`扣點 ${used}，剩餘 `, `Used ${used} pts, `)), V(String(r.int(0, 40)), 'balance_labeled'), T(p.tc(' 點', ' pts left'))], x, py + 4, 13, pw);
    }
    p.put(p.t('取消預約', 'Cancel'), x, Math.min(py + 20, p.H - 40), 14, 'text');
  }
}

// ---------------------------------------------------------------- 報修工單看板
function workOrderBoard(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const a = desktopShell(p, r.pick(SYS_COMMUNITY), MENU_COMMUNITY, 7, p.t('報修工單', 'Work orders'));
  const cols = p.zh ? ['待派工', '處理中', '待驗收', '已結案'] : ['New', 'In progress', 'Review', 'Closed'];
  const cw = Math.floor((a.w - 3 * 16) / 4);
  const issuesZh = ['浴室漏水', '冷氣不冷', '門禁讀卡失靈', '燈管閃爍', '排水孔堵塞', '對講機無聲', '牆面壁癌'];
  const issuesEn = ['Bathroom leak', 'A/C not cooling', 'Card reader fault', 'Flickering light', 'Drain blocked', 'Intercom silent', 'Wall mould'];
  const areasZh = ['B1 排水溝', '1F 大廳自動門', '頂樓水塔', '2F 健身房跑步機', 'B2 車道鐵捲門', '中庭景觀燈', '電梯 2 號'];
  const areasEn = ['B1 drain', 'Lobby door', 'Roof tank', 'Gym treadmill', 'B2 ramp door', 'Garden lights', 'Lift 2'];
  cols.forEach((title, j) => {
    const x = a.x + j * (cw + 16);
    let y = a.y;
    p.put(`${title} (${r.int(1, 24)})`, x, y, 14, 'text');
    y += 32;
    while (y + 140 < a.y + a.h) {
      p.put(`WO-2026-${r.digits(4)}`, x + 10, y, 12, 'text');
      p.putR(p.t(r.pick(['一般', '急件', '低']), r.pick(['Normal', 'Urgent', 'Low'])), x + cw - 10, y, 11, 'text');
      y += 22;
      const inUnit = r.chance(0.55);
      if (inUnit) y = p.para([V(unitCode(r, uf), 'account'), T(' ' + (p.zh ? r.pick(issuesZh) : r.pick(issuesEn)))], x + 10, y, 13, cw - 20, { maxLines: 2, lineH: 19 });
      else y = p.para([T(p.zh ? r.pick(areasZh) + ' ' + r.pick(issuesZh) : r.pick(areasEn) + ' – ' + r.pick(issuesEn))], x + 10, y, 13, cw - 20, { maxLines: 2, lineH: 19 });
      if (inUnit) y = p.kvi(p.t('報修', 'By'), r.chance(0.7) ? fakeName(r) : honorific(r), 'pii_value', x + 10, y + 2, 12, cw - 20);
      if (r.chance(0.6)) y = p.kvi(p.t('師傅', 'Tech'), staffName(r, p.lang === 'en'), 'pii_value', x + 10, y, 12, cw - 20);
      else y = p.sent([T(r.pick(VENDORS))], x + 10, y, 12, cw - 20);
      const cost = r.chance(0.5);
      p.put(date(r, 1, 12), x + 10, y, 11, 'text');
      if (cost) p.putR(money(p, r.int(3, 120) * 100), x + cw - 10, y, 12, 'other_amount');
      y += 34;
    }
  });
}

// ---------------------------------------------------------------- 報修單（個資填寫頁）
function repairForm(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  p.isPiiForm = true;
  const a = p.device === 'phone' ? phoneShell(p, p.t('新增報修', 'New repair request'), null) : tabletBar(p, commName(p), p.t('新增報修', 'New repair request'));
  const f = p.device === 'phone' ? 14 : 15;
  const fill = r.next();
  const val = (v: string): string | null => (r.next() < 0.3 + fill * 0.7 ? v : null);
  const twoCol = a.w > 700;
  const colW = twoCol ? Math.floor((a.w - 40) / 2) : a.w;
  const fields: [string, string | null, string][] = [
    [p.t('報修人', 'Reported by'), val(fakeName(r)), p.t('姓名', 'Name')],
    [p.t('聯絡電話', 'Phone'), val(r.chance(0.8) ? fakeMobile(r) : fakeLandline(r)), '09xx-xxx-xxx'],
    [p.t('戶號', 'Unit'), val(unitCode(r, uf)), p.t('例：A12-3', 'e.g. A12-3')],
    [p.t('類別', 'Category'), val(p.t(r.pick(['水電', '門禁', '空調', '電梯', '其他']), r.pick(['Plumbing', 'Access', 'A/C', 'Lift', 'Other']))), p.t('請選擇', 'Select')],
    [p.t('方便時段', 'Preferred time'), val(p.t(r.pick(['平日晚上', '週末上午', '隨時']), r.pick(['Weekday evening', 'Weekend morning', 'Any time']))), p.t('請選擇', 'Select')],
    [p.t('需入戶', 'Entry needed'), val(p.t(r.pick(['是', '否']), r.pick(['Yes', 'No']))), p.t('請選擇', 'Select')],
    ['Email', val(email(r)), p.t('選填，用於通知進度', 'Optional, for updates')],
    [p.t('期望完成日', 'Needed by'), val(date(r, 0, 12)), 'YYYY/MM/DD'],
  ];
  let y = a.y + 4;
  let yL = y;
  let yR = y;
  let col = 0;
  for (const [lab, v, ph] of fields) {
    const right = twoCol && col === 1;
    const cy = right ? yR : yL;
    if (cy > a.y + a.h - 200) break;
    const ny = field(p, right ? a.x + colW + 40 : a.x, cy, colW, lab, v, 'input_value', { font: f, ph, req: r.chance(0.3) });
    if (right) yR = ny;
    else yL = ny;
    if (twoCol) col = 1 - col;
  }
  y = Math.max(yL, yR);
  if (y < a.y + a.h - 160) {
    const desc = p.zh
      ? r.pick(['主臥浴室天花板滴水，樓上住戶說最近沒用水', '廚房水龍頭關不緊，一直滴水', '冷氣開機後一直閃紅燈，室內機有異音', '門口讀卡機刷卡沒反應，已換卡仍無效'])
      : r.pick(['Ceiling dripping in master bathroom, neighbour upstairs says no water use', 'Kitchen tap will not shut fully', 'A/C blinking red with odd noise', 'Door reader not responding even with new card']);
    y = field(p, a.x, y, a.w, p.t('問題描述', 'Description'), val(desc), 'input_value', { font: f, ph: p.t('請描述狀況', 'Describe the issue'), lines: 3 });
  }
  if (y < a.y + a.h - 80) {
    p.put(p.t(`照片 已上傳 ${r.int(0, 4)} 張`, `Photos: ${r.int(0, 4)} uploaded`), a.x, y, 13, 'text');
    y += 30;
  }
  const by = a.y + a.h - 30;
  p.put(p.t('取消', 'Cancel'), a.x, by, 15, 'text');
  p.putR(p.t('送出報修', 'Submit'), a.x + a.w, by, 15, 'text');
}

export const COMMUNITY2_LAYOUTS: LayoutDef[] = [
  { name: 'z7_fee_household_phone', devices: ['phone'], build: feeHousehold },
  { name: 'z7_parcel_pickup_phone', devices: ['phone'], build: parcelPickup },
  { name: 'z7_parking_registry', devices: ['desktop'], build: parkingRegistry },
  { name: 'z7_lpr_gate_monitor', devices: ['desktop', 'tablet'], build: lprGate },
  { name: 'z7_amenity_booking', devices: ['desktop', 'tablet'], build: amenityBooking },
  { name: 'z7_work_order_board', devices: ['desktop'], build: workOrderBoard },
  { name: 'z7_repair_request_form', devices: ['tablet', 'phone'], build: repairForm },
];

