/**
 * z12 版型（第三批）：鑰匙箱紀錄、道路救援、員工聊天、新增預約表單、員工登入、技師績效、稽核日誌、
 * 罰單與通行費轉嫁、客戶抽屜、快修排隊收銀、採購單、車機設備。
 */
import type { LayoutDef } from './generate.js';
import type { Extra, Seg } from './lib.js';
import type { TruthKind } from '../schema.js';
import { fakeName, fakeMobile, fakeLandline, fakeTwId, fakeAddress, fakeBankAccount } from '../fake.js';
import {
  Page, plate, rentalPlate, vin, email, roleEmail, person, honorific, empId, custNo, woNo, resNo, agreementNo, partNo,
  km, money, moneyN, hhmm, dateStr, MODELS, SERVICES, PARTS, SHOPS, RENTALS, BRANCHES, RENT_CLASS,
  maskedCard, maskedId, fleetNo, letters, withCommas, staffShort, shopAddress, telematicsId, imei, etag, hex,
} from './lib.js';
import { header, sidebar, shopNav, rentNav } from './layouts-a.js';

function svc(p: Page): string {
  const s = p.r.pick(SERVICES);
  return p.L(s[0], s[1]);
}
function ip(r: Page['r']): string {
  return r.pick([`10.${r.int(0, 30)}.${r.int(0, 255)}.${r.int(1, 254)}`, `192.168.${r.int(0, 20)}.${r.int(2, 254)}`, `172.${r.int(16, 31)}.${r.int(0, 255)}.${r.int(1, 254)}`]);
}
function username(r: Page['r']): string {
  return `${r.pick(['sa', 'tech', 'ctr', 'mgr', 'parts'])}_${r.pick(['lin', 'chen', 'wang', 'hsu', 'tsai', 'amy', 'ken'])}${r.digits(2)}`;
}

// ---------------- 19. 鑰匙箱紀錄 ----------------
function keyboxLog(p: Page): void {
  const { r, pad } = p;
  let y = header(p, p.L('鑰匙管理', 'Key Cabinet'), r.chance(0.5) ? r.pick(SHOPS) : r.pick(RENTALS));
  const f = p.f;
  const W = p.W - pad * 2;
  const phone = p.dev === 'phone';
  const gridW = phone ? W : W * 0.42;
  const nc = phone ? 3 : 4;
  const cw = gridW / nc;
  const rows = phone ? 4 : 8;
  for (let i = 0; i < rows * nc; i++) {
    const c = i % nc;
    const rr = Math.floor(i / nc);
    const x = pad + c * cw;
    const yy = y + rr * 44;
    if (!p.fitsY(yy + 20, f - 1)) break;
    p.put(`K-${String(i + 1).padStart(2, '0')}`, x, yy, f - 2, 'text', {}, cw - 8);
    if (r.chance(0.65)) p.put(r.chance(0.5) ? rentalPlate(r) : plate(r), x, yy + 18, f - 1, 'pii_value', {}, cw - 8);
    else p.put(p.L('空', 'Empty'), x, yy + 18, f - 1, 'text', {}, cw - 8);
  }
  let ly = phone ? y + rows * 44 + 10 : y;
  const lx = phone ? pad : pad + W * 0.46;
  const LW = p.W - pad - lx;
  if (p.fitsY(ly, f)) {
    p.put(`${p.L('夜間還鑰匙箱密碼', 'After-hours drop box code')}：${r.digits(4)}`, lx, ly, f, 'password', { inline: true }, LW);
    ly += 30;
  }
  const cols = phone ? [lx, lx + LW * 0.2, lx + LW * 0.45, lx + LW * 0.7] : [lx, lx + LW * 0.13, lx + LW * 0.25, lx + LW * 0.42, lx + LW * 0.55, lx + LW * 0.75];
  if (!phone && r.chance(0.7)) {
    p.row(ly, f, cols, [[p.L('時間', 'Time'), 'label'], [p.L('格位', 'Slot'), 'label'], [p.L('車牌', 'Plate'), 'label'], [p.L('動作', 'Action'), 'label'], [p.L('人員', 'Staff'), 'label'], [p.L('門禁卡', 'Badge'), 'label']]);
    ly += 26;
  }
  while (p.fitsY(ly, f)) {
    const act = r.pick([p.L('取出', 'Out'), p.L('歸還', 'In'), p.L('交客戶', 'To customer'), p.L('試車', 'Road test')]);
    const cells = [
      [hhmm(r, 7, 21), 'text'],
      [`K-${String(r.int(1, 32)).padStart(2, '0')}`, 'text'],
      [plate(r), 'pii_value'],
      [act, 'text'],
      [r.chance(0.8) ? fakeName(r) : staffShort(r), 'pii_value'],
      [r.chance(0.5) ? r.digits(10) : `${r.digits(3)}-${r.digits(5)}`, 'account'],
    ] as const;
    p.row(ly, f, cols, phone ? [cells[0], cells[2], cells[3], cells[4]] : cells);
    ly += 26;
  }
}

// ---------------- 20. 道路救援 ----------------
function roadsideLog(p: Page): void {
  const { r, pad } = p;
  let y = header(p, r.pick(RENTALS), p.L('道路救援派遣', 'Roadside Dispatch'));
  const f = p.f;
  const left = p.dev === 'desktop' && r.chance(0.5) ? sidebar(p, y, rentNav(p)) : pad;
  const W = p.W - pad - left;
  const cols = [left, left + W * 0.07, left + W * 0.17, left + W * 0.27, left + W * 0.4, left + W * 0.5, left + W * 0.72, left + W * 0.88];
  if (r.chance(0.7)) {
    p.row(y, f, cols, [p.L('時間', 'Time'), p.L('案號', 'Case'), p.L('來電者', 'Caller'), p.L('回撥', 'Callback'), p.L('車牌', 'Plate'), p.L('地點', 'Location'), p.L('狀況', 'Issue'), p.L('拖車', 'Tow')].map((h) => [h, 'label'] as const));
    y += 26;
  }
  const n = r.int(6, 14);
  for (let i = 0; i < n && p.fitsY(y + 150, f); i++) {
    const home = r.chance(0.25);
    const loc: readonly [string, TruthKind, Extra?] = home
      ? [`${p.L('住家', 'Home')} ${fakeAddress(r)}`, 'pii_value', { inline: true }]
      : [p.L(r.pick(['國道 1 號 北上 152K', '台 2 線 金山段', '桃園機場二航 P4', '台中港路 Costco 停車場', '花蓮車站前']), r.pick(['Fwy 1 N 152K', 'Hwy 2 Jinshan', 'TPE T2 P4 car park', 'Taichung Port Rd car park', 'Hualien Stn front'])), 'text'];
    const inj = r.chance(0.15);
    const issue: readonly [string, TruthKind] = inj
      ? [p.L(r.pick(['擦撞，駕駛手臂擦傷', '追撞，乘客胸悶送醫']), r.pick(['Collision, driver arm abrasion', 'Rear-end, passenger chest pain to ER'])), 'pii_value']
      : [p.L(r.pick(['電瓶沒電', '爆胎', '鑰匙鎖車內', '沒油', '引擎過熱', '無法發動']), r.pick(['Dead battery', 'Flat tire', 'Locked out', 'Out of fuel', 'Overheating', 'No start'])), 'text'];
    p.row(y, f, cols, [
      [hhmm(r, 0, 23), 'text'],
      [`RSA-${r.digits(5)}`, 'text'],
      [person(r, p.lang), 'pii_value'],
      [fakeMobile(r), 'phone'],
      [rentalPlate(r), 'pii_value'],
      loc,
      issue,
      [r.pick(['全興拖吊', '北區救援 A3', 'QuickTow 12', '—']), 'text'],
    ]);
    y += 26;
  }
  y += 10;
  if (!p.fitsY(y + 60, f)) return;
  p.put(p.L('派遣備註', 'Dispatch notes'), left, y, f + 1, 'text');
  y += 26;
  const drv = r.chance(0.5) ? fakeName(r) : nameEnLocal(p);
  const notes: Seg[][] = [
    [p.L('拖車司機 ', 'Tow driver '), [drv, 'pii_value'], p.L('（司機編號 ', ' (driver ID '), [`DRV-${r.digits(4)}`, 'account'], p.L('）預計 40 分鐘到', ') ETA 40 min')],
    [p.L('客戶要求拖回 ', 'Tow to '), r.pick(SHOPS), p.L('，地址 ', ', address '), shopAddress(r)],
    [p.L('已傳送定位連結給客戶 ', 'Location link sent to '), [fakeMobile(r), 'phone']],
    [p.L('代步車 ', 'Replacement car '), [rentalPlate(r), 'pii_value'], p.L(' 由 ', ' from '), p.L(r.pick(BRANCHES)[0], r.pick(BRANCHES)[1]), p.L(' 出發', ' dispatched')],
  ];
  for (const sg of notes) {
    if (!p.fitsY(y, f)) break;
    if (r.chance(0.7)) y = p.note(sg, left, y, f, W, 'text', 2);
  }
}
function nameEnLocal(p: Page): string {
  return person(p.r, 'en');
}

// ---------------- 21. 員工聊天 ----------------
function staffChat(p: Page): void {
  const { r, pad } = p;
  const phone = p.dev === 'phone';
  let y = 16;
  let left = pad;
  if (phone) {
    p.put('‹', pad, y, 18, 'text');
    p.put(r.pick([p.L('前台＆技師群組', 'Front desk & techs'), p.L('租車櫃台 夜班', 'Counter night shift'), p.L('零件採購', 'Parts buying')]), pad + 30, y, 16, 'text', {}, p.W - pad * 2 - 60);
    y = 56;
  } else {
    y = header(p, 'ShopTalk', r.pick(SHOPS));
    const chans = ['# front-desk', '# techs', '# parts', '# rental-counter', p.L('# 公告', '# notices')];
    let cy = y + 10;
    for (const c of chans) {
      p.put(c, pad, cy, p.f, 'text', {}, 180);
      cy += 30;
    }
    for (let i = 0; i < 3; i++) {
      p.put(fakeName(r), pad, cy + 20, p.f, 'pii_value', {}, 180);
      cy += 30;
    }
    left = pad + 220;
  }
  const f = p.f;
  const maxW = (p.W - pad - left) * (phone ? 0.78 : 0.7);
  const pool = (): Seg[] => {
    const k = r.int(0, 13);
    switch (k) {
      case 0: return [[plate(r), 'pii_value'], p.L(' 的煞車片到了嗎？', ' brake pads arrived?')];
      case 1: return [p.L('3 號工位舉升機怪怪的，先別用', 'Lift in bay 3 acting up, do not use')];
      case 2: return [p.L('客戶 ', 'Customer '), [fakeName(r), 'pii_value'], p.L(' 打來問進度，回撥 ', ' called about status, call back '), [fakeMobile(r), 'phone']];
      case 3: return [p.L('代步車 ', 'Loaner '), [rentalPlate(r), 'pii_value'], p.L(' 鑰匙在 K-', ' key in K-'), String(r.int(1, 32))];
      case 4: return [p.L('DMS 驗證碼傳到我手機了：', 'DMS code came to my phone: '), [r.digits(6), 'password']];
      case 5: return [p.L('幫我查 VIN ', 'Check VIN '), [vin(r), 'account'], p.L(' 有沒有召回', ' for open recalls')];
      case 6: return [p.L('今天 4 點盤點，大家記得', 'Stock count at 4pm today')];
      case 7: return [[honorific(r), 'pii_value'], p.L(' 要送車到 ', ' wants delivery to '), [fakeAddress(r), 'pii_value']];
      case 8: return [p.L('估價單寄到 ', 'Send estimate to '), [email(r), 'email']];
      case 9: return [p.L('倉庫 Wi-Fi 密碼改成 ', 'Warehouse Wi-Fi password is now '), [`${r.pick(['Garage', 'shop', 'Velta'])}${r.digits(4)}!`, 'password']];
      case 10: return [woNo(r), p.L(' 完工，品檢 OK，可以通知取車', ' done, QC OK, notify for pick-up')];
      case 11: return [p.L('明天早班我跟 ', 'Swapping shift with '), [staffShort(r), 'pii_value'], p.L(' 換班', ' tomorrow')];
      case 12: return [p.L('客人說他胃痛先去看醫生，車晚點來牽', 'Customer has stomach pain, went to clinic, will pick up later')];
      default: return [p.L('機油 5W-30 剩 3 桶，要叫貨', 'Only 3 jugs of 5W-30 left, reorder')];
    }
  };
  while (y < p.H - 150) {
    const mine = r.chance(0.3);
    let segs = pool();
    // 「胃痛先去看醫生」屬於症狀／傷病經過 → 整句 pii_value
    const s0 = segs[0];
    if (segs.length === 1 && typeof s0 === 'string' && /胃痛|stomach/.test(s0)) segs = [[s0, 'pii_value']];
    const x = mine ? p.W - pad - maxW : left;
    if (!mine) {
      p.put(r.chance(0.8) ? fakeName(r) : staffShort(r), x, y, f - 2, 'pii_value', {}, 160);
      p.put(hhmm(r), x + 170, y, f - 2, 'text', {}, 80);
      y += 20;
    }
    y = p.note(segs, x + 10, y, f, maxW - 20, 'text', 4);
    y += 6;
  }
  if (p.fitsY(p.H - 40, f)) p.put(p.L('輸入訊息…', 'Message…'), left + 10, p.H - 40, f, 'placeholder', {}, 300);
}

// ---------------- 22. 新增預約表單（個資填寫頁） ----------------
function apptNewForm(p: Page): void {
  const { r, pad } = p;
  p.isPiiForm = true;
  let y = header(p, p.L('新增預約', 'New Appointment'), r.pick(SHOPS));
  const f = p.f;
  const W = p.W - pad * 2;
  const two = p.dev !== 'phone';
  const cw = two ? (W - pad) / 2 : W;
  const fields: [string, string, string][] = [
    [p.L('客戶姓名', 'Customer name'), person(r, p.lang), p.L('請輸入姓名', 'Name')],
    [p.L('手機', 'Mobile'), fakeMobile(r), p.L('例：0912-345-678', 'e.g. 0912-345-678')],
    ['Email', email(r), p.L('選填', 'Optional')],
    [p.L('車牌', 'Plate'), plate(r), p.L('例：ABC-1234', 'e.g. ABC-1234')],
    [p.L('車型', 'Model'), r.pick(MODELS), p.L('請選擇', 'Select')],
    [p.L('目前里程', 'Mileage'), km(r), p.L('約略即可', 'Approx.')],
    [p.L('預約日期', 'Date'), dateStr(r), 'YYYY/MM/DD'],
    [p.L('時段', 'Time slot'), `${hhmm(r, 8, 16)}`, p.L('請選擇', 'Select')],
    [p.L('服務項目', 'Service'), svc(p), p.L('請選擇', 'Select')],
    [p.L('服務顧問', 'Advisor'), fakeName(r), p.L('不指定', 'Any')],
    [p.L('代步車', 'Loaner'), r.pick([p.L('需要', 'Yes'), p.L('不需要', 'No')]), p.L('請選擇', 'Select')],
    [p.L('備註', 'Notes'), r.pick([p.L('上次換的雨刷會異音', 'New wipers squeak'), p.L('請先報價再施工', 'Quote before work'), p.L('公司車，需開統編', 'Company car, needs tax ID')]), p.L('選填', 'Optional')],
  ];
  const rowH = p.lh(f) * 2 + 20;
  for (let i = 0; i < fields.length; i++) {
    const fd = fields[i];
    if (!fd) continue;
    const c = two ? i % 2 : 0;
    const row = two ? Math.floor(i / 2) : i;
    const x = pad + c * (cw + pad);
    const yy = y + row * rowH;
    if (!p.fitsY(yy + p.lh(f) + 6, f)) break;
    p.put(fd[0], x, yy, f - 1, 'label', {}, cw);
    if (r.chance(0.2)) p.put(fd[2], x + 8, yy + p.lh(f) + 6, f, 'placeholder', {}, cw - 16);
    else p.put(fd[1], x + 8, yy + p.lh(f) + 6, f, 'input_value', {}, cw - 16);
  }
  y += (two ? Math.ceil(fields.length / 2) : fields.length) * rowH + 6;
  if (p.fitsY(y, f)) {
    p.put(p.L('取消', 'Cancel'), pad, y, f, 'text');
    p.put(p.L('儲存預約', 'Save'), pad + 100, y, f, 'text');
  }
}

// ---------------- 23. 員工登入 ----------------
function staffLogin(p: Page): void {
  const { r, pad } = p;
  const step = r.int(0, 2);
  const cw = Math.min(420, p.W - pad * 2);
  const x = (p.W - cw) / 2;
  let y = p.dev === 'phone' ? 100 : Math.max(80, p.H / 2 - 260);
  p.icon(x, y, 40, 40);
  p.put(r.pick(['Velta DMS', '順輪 Garage Pro', 'Roadway Counter', '安行租車 後台']), x + 52, y + 8, 18, 'text', {}, cw - 60);
  y += 64;
  const f = 15;
  if (step === 0) {
    p.put(p.L('員工帳號', 'Staff ID'), x, y, f - 1, 'label');
    y += 22;
    p.put(r.chance(0.5) ? username(r) : empId(r), x + 10, y, f, 'account', {}, cw - 20);
    y += 40;
    p.put(p.L('密碼', 'Password'), x, y, f - 1, 'label');
    y += 22;
    p.put('●'.repeat(r.int(8, 12)), x + 10, y, f, 'password', {}, cw - 20);
    y += 40;
    p.put(p.L('記住此裝置', 'Remember this device'), x, y, f - 1, 'text');
    y += 34;
    p.put(p.L('登入', 'Sign in'), x + cw / 2 - 20, y, f, 'text');
    y += 40;
  } else if (step === 1) {
    p.put(p.L('兩步驟驗證', 'Two-step verification'), x, y, f + 2, 'text');
    y += 30;
    p.note([p.L('驗證碼已傳送到 ', 'Code sent to '), [r.chance(0.5) ? `09**-***-${r.digits(3)}` : `****${r.digits(3)}`, 'phone']], x, y, f - 1, cw, 'text', 2);
    y += 34;
    const code = r.digits(6);
    const filled = r.int(0, 6);
    for (let i = 0; i < 6; i++) {
      if (i < filled) p.put(code.charAt(i), x + i * 48 + 16, y + 10, 22, 'password', {}, 30);
    }
    y += 64;
    p.put(p.L('使用備用碼', 'Use a backup code'), x, y, f - 1, 'text');
    y += 34;
  } else {
    p.put(p.L('備用驗證碼', 'Backup codes'), x, y, f + 2, 'text');
    y += 30;
    p.put(p.L('每組只能使用一次，請妥善保存', 'Each code works once. Keep them safe.'), x, y, f - 2, 'text', {}, cw);
    y += 30;
    for (let i = 0; i < 8; i++) {
      const c = i % 2;
      const rr = Math.floor(i / 2);
      p.put(`${r.digits(4)}-${r.digits(4)}`, x + c * (cw / 2) + 10, y + rr * 30, f + 1, 'password', {}, cw / 2 - 20);
    }
    y += 4 * 30 + 16;
    p.put(p.L('下載', 'Download'), x, y, f - 1, 'text');
    p.put(p.L('列印', 'Print'), x + 100, y, f - 1, 'text');
    y += 36;
  }
  if (p.fitsY(y + 60, 12)) {
    p.note([p.L('上次登入 ', 'Last sign-in '), `${dateStr(r)} ${hhmm(r)}`, p.L(' 來自 ', ' from '), [ip(r), 'account']], x, y, 12, cw, 'text', 2);
    y += 36;
    p.note([p.L('IT 支援 分機 ', 'IT help desk ext. '), [r.digits(4), 'phone']], x, y, 12, cw, 'text', 1);
    y += 24;
    p.put(`${p.L('原廠客服', 'Brand hotline')} 0800-${r.digits(3)}-${r.digits(3)}`, x, y, 12, 'text', {}, cw);
  }
}

// ---------------- 24. 技師績效 ----------------
function techEfficiency(p: Page): void {
  const { r, pad } = p;
  let y = header(p, p.L('技師績效月報', 'Technician Efficiency'), r.pick(SHOPS));
  const left = p.dev === 'desktop' ? sidebar(p, y, shopNav(p)) : pad;
  const W = p.W - pad - left;
  const f = p.f;
  p.put(`2026/${String(r.int(1, 12)).padStart(2, '0')}`, left, y, f + 2, 'text');
  p.put(p.L('匯出 Excel', 'Export'), p.W - pad - 90, y, f, 'text');
  y += 34;
  const cols = [left, left + W * 0.14, left + W * 0.26, left + W * 0.36, left + W * 0.47, left + W * 0.58, left + W * 0.68, left + W * 0.82];
  p.row(y, f, cols, [p.L('技師', 'Technician'), p.L('員工編號', 'Emp. no.'), p.L('工單數', 'ROs'), p.L('實際工時', 'Clocked'), p.L('標準工時', 'Flagged'), p.L('效率', 'Eff.'), p.L('獎金', 'Bonus'), p.L('本月薪資', 'Pay')].map((h) => [h, 'label'] as const));
  y += 26;
  const n = r.int(5, 16);
  for (let i = 0; i < n && p.fitsY(y + 40, f); i++) {
    const clk = r.int(80, 190);
    const flg = r.int(60, 220);
    p.row(y, f, cols, [
      [fakeName(r), 'pii_value'],
      [empId(r), 'account'],
      [String(r.int(20, 140)), 'text'],
      [`${clk}.${r.int(0, 9)} h`, 'text'],
      [`${flg}.${r.int(0, 9)} h`, 'text'],
      [`${Math.round((flg / clk) * 100)}%`, 'text'],
      [withCommas(Math.round(r.int(0, 15000) / 100) * 100), 'other_amount'],
      [withCommas(Math.round(r.int(32000, 68000) / 100) * 100), 'other_amount'],
    ]);
    y += 26;
  }
  y += 10;
  if (p.fitsY(y, f)) p.note([p.L('本月效率最高：', 'Top this month: '), [fakeName(r), 'pii_value'], ` ${r.int(110, 160)}%`], left, y, f, W, 'text', 1);
}

// ---------------- 25. 稽核日誌 ----------------
function auditLog(p: Page): void {
  const { r, pad } = p;
  let y = header(p, p.L('系統稽核日誌', 'Audit Log'), r.chance(0.5) ? r.pick(SHOPS) : r.pick(RENTALS));
  const f = p.dev === 'phone' ? 11 : 12;
  p.put(p.L('篩選：使用者、動作、IP', 'Filter: user, action, IP'), pad, y, p.f, 'placeholder', {}, 320);
  y += 34;
  const W = p.W - pad * 2;
  while (p.fitsY(y, f)) {
    const ts = `2026-12-${String(r.int(1, 15)).padStart(2, '0')} ${hhmm(r, 0, 23)}:${String(r.int(0, 59)).padStart(2, '0')}`;
    const k = r.int(0, 6);
    let segs: Seg[];
    if (k === 0) segs = [`${ts} user=`, [username(r), 'account'], ' ip=', [ip(r), 'account'], ` EXPORT customers_${r.digits(4)}.csv`];
    else if (k === 1) segs = [`${ts} LOGIN_FAIL user=`, [username(r), 'account'], ' from ', [ip(r), 'account']];
    else if (k === 2) segs = [`${ts} job=nightly-backup status=OK size=${r.int(100, 900)}MB`];
    else if (k === 3) segs = [`${ts} user=`, [empId(r), 'account'], ` VIEW RO ${woNo(r)}`];
    else if (k === 4) segs = [`${ts} PRINT invoice ${letters(r, 2)}-${r.digits(8)} by `, [fakeName(r), 'pii_value']];
    else if (k === 5) segs = [`${ts} UPDATE customer `, [custNo(r), 'account'], ' field=phone'];
    else segs = [`${ts} device=`, [`${hex(r, 2)}:${hex(r, 2)}:${hex(r, 2)}:${hex(r, 2)}:${hex(r, 2)}:${hex(r, 2)}`.toLowerCase(), 'account'], ' DHCP lease renewed'];
    y = p.note(segs, pad, y, f, W, 'text', 2) - 4;
  }
}

// ---------------- 26. 罰單與通行費 ----------------
function violationTolls(p: Page): void {
  const { r, pad } = p;
  let y = header(p, r.pick(RENTALS), p.L('罰單與通行費轉嫁', 'Fines & Tolls'));
  const left = p.dev === 'desktop' ? sidebar(p, y, rentNav(p)) : pad;
  const W = p.W - pad - left;
  const f = p.f;
  const cols = [left, left + W * 0.12, left + W * 0.24, left + W * 0.34, left + W * 0.5, left + W * 0.6, left + W * 0.72, left + W * 0.88];
  p.put(p.L('交通違規', 'Traffic violations'), left, y, f + 1, 'text');
  y += 28;
  if (r.chance(0.7)) {
    p.row(y, f, cols, [p.L('單號', 'Notice no.'), p.L('違規時間', 'When'), p.L('車牌', 'Plate'), p.L('地點', 'Where'), p.L('項目', 'Offence'), p.L('罰鍰', 'Fine'), p.L('承租人', 'Renter'), p.L('證號', 'ID')].map((h) => [h, 'label'] as const));
    y += 26;
  }
  const n = r.int(4, 10);
  for (let i = 0; i < n && p.fitsY(y + 120, f); i++) {
    const tw = r.chance(0.7);
    const idv = tw ? fakeTwId(r) : r.digits(9);
    p.row(y, f, cols, [
      [`${letters(r, 1)}${r.digits(8)}`, 'text'],
      [`${dateStr(r)} ${hhmm(r)}`, 'text'],
      [rentalPlate(r), 'pii_value'],
      [p.L(r.pick(['國道 1 號 南下 87K', '市民大道高架', '台 9 線 蘇花段']), r.pick(['Fwy 1 S 87K', 'Civic Blvd viaduct', 'Hwy 9 Su-Hua'])), 'text'],
      [p.L(r.pick(['超速 20 公里內', '闖紅燈', '違規停車']), r.pick(['Speeding <20', 'Red light', 'Illegal parking'])), 'text'],
      [withCommas(r.pick([600, 1200, 1800, 2700, 3000])), 'other_amount'],
      [person(r, p.lang), 'pii_value'],
      [r.chance(0.5) ? maskedId(r, idv) : idv, 'id_number'],
    ]);
    y += 26;
  }
  y += 14;
  if (!p.fitsY(y + 60, f)) return;
  p.put(p.L('eTag 通行費', 'eTag tolls'), left, y, f + 1, 'text');
  y += 28;
  const c2 = [left, left + W * 0.18, left + W * 0.36, left + W * 0.5, left + W * 0.64, left + W * 0.8];
  while (p.fitsY(y, f)) {
    p.row(y, f, c2, [
      [rentalPlate(r), 'pii_value'],
      [etag(r), 'account'],
      [agreementNo(r), 'text'],
      [`${r.int(1, 14)} ${p.L('趟', 'trips')}`, 'text'],
      [moneyN(r, r.int(20, 900), 'ntd_prefix'), 'other_amount'],
      [r.pick([p.L('已併入結帳', 'Billed'), p.L('待轉嫁', 'Pending')]), 'text'],
    ]);
    y += 26;
  }
}

// ---------------- 27. 客戶列表＋抽屜 ----------------
function customerDrawer(p: Page): void {
  const { r, pad } = p;
  let y = header(p, r.pick(SHOPS), p.L('客戶', 'Customers'));
  const f = p.f;
  const dw = p.dev === 'desktop' ? 440 : 400;
  const right = p.W - dw - 20;
  const W = right - pad;
  p.put(p.L('搜尋姓名／電話／車牌', 'Search name / phone / plate'), pad, y, f, 'placeholder', {}, 300);
  y += 34;
  const cols = [pad, pad + W * 0.28, pad + W * 0.6, pad + W * 0.82];
  if (r.chance(0.6)) {
    p.row(y, f, cols, [[p.L('姓名', 'Name'), 'label'], [p.L('電話', 'Phone'), 'label'], [p.L('會員號', 'Member'), 'label'], [p.L('車輛', 'Cars'), 'label']], right);
    y += 26;
  }
  while (p.fitsY(y, f)) {
    p.row(y, f, cols, [[person(r, p.lang), 'pii_value'], [fakeMobile(r), 'phone'], [custNo(r), 'account'], [String(r.int(1, 3)), 'text']], right);
    y += 26;
  }
  const dx = p.W - dw;
  let dy = 60;
  const mw = dw - pad;
  p.put(person(r, p.lang), dx, dy, f + 6, 'pii_value', {}, mw - 30);
  p.put('✕', p.W - pad - 12, dy, f, 'text');
  dy += 38;
  const inl = r.chance(0.4);
  const rows: [string, string, TruthKind][] = [
    [p.L('會員號', 'Member no.'), custNo(r), 'account'],
    [p.L('手機', 'Mobile'), fakeMobile(r), 'phone'],
    [p.L('市話', 'Landline'), fakeLandline(r), 'phone'],
    ['Email', email(r), 'email'],
    ['LINE ID', `${r.pick(['amy', 'ken', 'mei', 'jason', 'kuo'])}_${r.digits(3)}`, 'account'],
    [p.L('地址', 'Address'), fakeAddress(r), 'pii_value'],
    [p.L('點數', 'Points'), withCommas(r.int(0, 8000)), 'balance_labeled'],
    [p.L('行銷同意', 'Marketing'), r.pick([p.L('同意簡訊', 'SMS ok'), p.L('不同意', 'Opted out')]), 'text'],
  ];
  for (const [l, v, k] of rows) {
    if (!p.fitsY(dy, f)) break;
    dy = p.lv(l, v, dx, dy, f, k, { inline: inl, vx: inl ? undefined : dx + 100, maxW: mw });
  }
  dy += 8;
  if (p.fitsY(dy, f)) {
    p.put(p.L('備註', 'Notes'), dx, dy, f, 'label');
    dy += 24;
    const nt = r.int(0, 2);
    const segs: Seg[] =
      nt === 0
        ? [[p.L('客戶對花生過敏，招待點心注意', 'Peanut allergy — check snacks offered'), 'pii_value']]
        : nt === 1
          ? [p.L('偏好週六早上，聯絡太太 ', 'Prefers Sat AM, contact wife '), [fakeMobile(r), 'phone']]
          : [p.L('公司車隊，月結，發票寄 ', 'Fleet account, monthly billing, invoices to '), [roleEmail(r), 'email']];
    // 組織角色信箱 → email + optional（v3.1 第 3 條）；只在整框就是該信箱時才能 optional，這裡句中夾帶仍要遮。
    dy = p.note(segs, dx, dy, f, mw, 'text', 3);
  }
  if (p.fitsY(dy + 10, f)) {
    p.put(p.L('車輛', 'Vehicles'), dx, dy + 6, f, 'label');
    dy += 30;
    while (p.fitsY(dy, f) && dy < p.H - 60) {
      p.put(plate(r), dx, dy, f, 'pii_value', {}, 110);
      p.put(r.pick(MODELS), dx + 120, dy, f, 'text', {}, mw - 120);
      dy += 26;
    }
  }
}

// ---------------- 28. 快修排隊與收銀 ----------------
function quickLaneQueue(p: Page): void {
  const { r, pad } = p;
  let y = header(p, r.pick(['快胎王 Quick Tire', '佳駿輪胎館', 'AutoPlus 快保']), p.L('現場排隊', 'Walk-in Queue'));
  const f = p.f;
  const phone = p.dev === 'phone';
  const W = p.W - pad * 2;
  const qW = phone ? W : W * 0.5;
  const cols = [pad, pad + qW * 0.16, pad + qW * 0.42, pad + qW * 0.8];
  const nq = phone ? r.int(3, 6) : r.int(6, 14);
  for (let i = 0; i < nq && p.fitsY(y, f); i++) {
    p.row(y, f, cols, [
      [`A${String(r.int(1, 99)).padStart(3, '0')}`, 'text'],
      [plate(r), 'pii_value'],
      [svc(p), 'text'],
      [r.pick([`${r.int(1, 50)} ${p.L('分', 'min')}`, p.L('施工中', 'In bay'), p.L('等待', 'Waiting')]), 'text'],
    ], pad + qW);
    y += 28;
  }
  const cx = phone ? pad : pad + W * 0.55;
  let cy = phone ? y + 16 : 56;
  const cw = p.W - pad - cx;
  if (!p.fitsY(cy + 100, f)) return;
  p.put(p.L('結帳', 'Checkout'), cx, cy, f + 2, 'text');
  cy += 30;
  let total = 0;
  const n = r.int(2, 4);
  for (let i = 0; i < n; i++) {
    const s = r.pick(SERVICES);
    const v = s[2];
    total += v;
    p.put(p.L(s[0], s[1]), cx, cy, f, 'text', {}, cw * 0.62);
    p.put(withCommas(v), cx + cw * 0.7, cy, f, 'other_amount', {}, cw * 0.3);
    cy += 24;
  }
  p.put(p.L('應收', 'Amount due'), cx, cy + 4, f + 1, 'label');
  p.put(moneyN(r, total, 'ntd_prefix'), cx + cw * 0.7, cy + 4, f + 1, 'other_amount', {}, cw * 0.3);
  cy += 36;
  const pm = r.int(0, 3);
  if (pm === 0) {
    p.put(p.L('已掃描付款碼', 'Payment code scanned'), cx, cy, f, 'label');
    p.put(`${r.digits(4)} ${r.digits(4)} ${r.digits(4)} ${r.digits(4)} ${r.digits(2)}`, cx, cy + 24, f, 'password', {}, cw);
    cy += 56;
  } else if (pm === 1) {
    p.put(p.L('刷卡', 'Card'), cx, cy, f, 'label');
    p.put(maskedCard(r), cx + 80, cy, f, 'card', {}, cw - 80);
    cy += 28;
  } else {
    p.put(p.L('現金', 'Cash'), cx, cy, f, 'text');
    cy += 28;
  }
  if (p.fitsY(cy, f)) {
    p.lv(p.L('載具', 'e-Carrier'), `/${letters(r, 2)}${r.digits(1)}${r.pick(['.', '+'])}${letters(r, 3)}`, cx, cy, f, 'account', { vx: cx + 80 });
    cy += 28;
  }
  if (p.fitsY(cy, f)) {
    if (r.chance(0.5)) p.lv(p.L('會員', 'Member'), `${p.L('手機', 'Mobile')} ${r.chance(0.5) ? fakeMobile(r) : `****${r.digits(3)}`}`, cx, cy, f, 'phone', { vx: cx + 80, extra: { inline: true } });
    else p.lv(p.L('會員', 'Member'), honorific(r), cx, cy, f, 'pii_value', { vx: cx + 80 });
  }
}

// ---------------- 29. 採購單 ----------------
function poDetail(p: Page): void {
  const { r, pad } = p;
  let y = header(p, r.pick(SHOPS), p.L('採購單', 'Purchase Order'));
  const left = p.dev === 'desktop' ? sidebar(p, y, shopNav(p)) : pad;
  const W = p.W - pad - left;
  const f = p.f;
  p.put(`PO-2612-${r.digits(3)}`, left, y, f + 4, 'text');
  p.put(r.pick([p.L('已送出', 'Sent'), p.L('部分到貨', 'Partially received'), p.L('草稿', 'Draft')]), left + 200, y + 4, f, 'text');
  y += 38;
  const x2 = left + W / 2;
  let y1 = y;
  const sup = r.pick(['冠宇汽材股份有限公司', '大通零件行', 'NorthParts Ltd.', '鈞昌輪胎']);
  y1 = p.lv(p.L('供應商', 'Supplier'), sup, left, y1, f, 'text', { vx: left + 100, maxW: x2 - left - 10 });
  y1 = p.lv(p.L('地址', 'Address'), shopAddress(r), left, y1, f, 'text', { vx: left + 100, maxW: x2 - left - 10 });
  y1 = p.lv(p.L('業務', 'Sales rep'), fakeName(r), left, y1, f, 'pii_value', { vx: left + 100, maxW: x2 - left - 10 });
  y1 = p.lv(p.L('業務手機', 'Rep mobile'), fakeMobile(r), left, y1, f, 'phone', { vx: left + 100, maxW: x2 - left - 10 });
  const roleBox = r.chance(0.5);
  y1 = p.lv(p.L('訂單信箱', 'Orders email'), roleBox ? roleEmail(r) : email(r), left, y1, f, 'email', { vx: left + 100, maxW: x2 - left - 10, extra: roleBox ? { optional: true } : {} });
  let y2 = y;
  y2 = p.lv(p.L('下單人', 'Buyer'), fakeName(r), x2, y2, f, 'pii_value', { vx: x2 + 100 });
  y2 = p.lv(p.L('交貨日', 'Delivery'), dateStr(r), x2, y2, f, 'text', { vx: x2 + 100 });
  y2 = p.lv(p.L('送貨至', 'Ship to'), p.L(`倉庫 ${letters(r, 1)} 區`, `Warehouse ${letters(r, 1)}`), x2, y2, f, 'text', { vx: x2 + 100 });
  y2 = p.lv(p.L('付款條件', 'Terms'), p.L('月結 60 天', 'Net 60'), x2, y2, f, 'text', { vx: x2 + 100 });
  y2 = p.lv(p.L('匯款帳號', 'Remit to'), fakeBankAccount(r), x2, y2, f, 'account', { vx: x2 + 100 });
  y = Math.max(y1, y2) + 12;
  const cols = [left, left + W * 0.2, left + W * 0.55, left + W * 0.66, left + W * 0.8];
  if (r.chance(0.75)) {
    p.row(y, f, cols, [[p.L('料號', 'Part no.'), 'label'], [p.L('品名', 'Description'), 'label'], [p.L('數量', 'Qty'), 'label'], [p.L('單價', 'Unit'), 'label'], [p.L('金額', 'Amount'), 'label']]);
    y += 26;
  }
  let tot = 0;
  while (p.fitsY(y + 40, f)) {
    const q = r.int(1, 40);
    const u = Math.round(r.int(50, 4000) / 10) * 10;
    tot += q * u;
    const pt = r.pick(PARTS);
    p.row(y, f, cols, [[partNo(r), 'text'], [p.L(pt[0], pt[1]), 'text'], [String(q), 'text'], [withCommas(u), 'other_amount'], [withCommas(q * u), 'other_amount']]);
    y += 26;
  }
  p.put(p.L('合計', 'Total'), left + W * 0.66, y + 6, f + 1, 'label');
  p.put(moneyN(r, tot, 'ntd_prefix'), left + W * 0.8, y + 6, f + 1, 'other_amount');
}

// ---------------- 30. 車機設備 ----------------
function telematics(p: Page): void {
  const { r, pad } = p;
  let y = header(p, r.pick(RENTALS), p.L('車機與 GPS 設備', 'Telematics Units'));
  const f = p.f;
  const W = p.W - pad * 2;
  const phone = p.dev === 'phone';
  if (phone) {
    while (p.fitsY(y + 90, f)) {
      p.put(rentalPlate(r), pad, y, f + 2, 'pii_value', {}, W * 0.5);
      p.put(fleetNo(r), pad + W * 0.6, y + 2, f, 'text', {}, W * 0.4);
      p.lv('ID', telematicsId(r), pad, y + 26, f - 1, 'account', { vx: pad + 60 });
      p.lv('IMEI', imei(r), pad, y + 48, f - 1, 'account', { vx: pad + 60 });
      p.put(`${p.L('最後回報', 'Last ping')} ${hhmm(r)} · ${p.L(r.pick(['桃園機場 P4', '台北站前店 B2', '國道 3 號']), r.pick(['TPE P4', 'Taipei B2', 'Fwy 3']))}`, pad, y + 70, f - 1, 'text', {}, W);
      y += 100;
    }
    return;
  }
  const cols = [pad, pad + W * 0.07, pad + W * 0.16, pad + W * 0.3, pad + W * 0.44, pad + W * 0.6, pad + W * 0.68, pad + W * 0.78, pad + W * 0.9];
  if (r.chance(0.7)) {
    p.row(y, f, cols, [p.L('車號', 'Fleet no.'), p.L('車牌', 'Plate'), 'Telematics ID', 'IMEI', 'ICCID', p.L('韌體', 'FW'), p.L('電壓', 'Volt'), p.L('位置', 'Location'), p.L('最後回報', 'Last ping')].map((h) => [h, 'label'] as const));
    y += 26;
  }
  while (p.fitsY(y, f)) {
    p.row(y, f, cols, [
      [fleetNo(r), 'text'],
      [rentalPlate(r), 'pii_value'],
      [telematicsId(r), 'account'],
      [imei(r), 'account'],
      [`8988${r.digits(15)}`, 'account'],
      [`v${r.int(2, 4)}.${r.int(0, 9)}.${r.int(0, 20)}`, 'text'],
      [`${(r.int(118, 142) / 10).toFixed(1)}V`, 'text'],
      [p.L(r.pick(BRANCHES)[0], r.pick(BRANCHES)[1]), 'text'],
      [hhmm(r), 'text'],
    ]);
    y += 26;
  }
}

export const LAYOUTS_C: readonly LayoutDef[] = [
  { name: 'z12_keybox_log', devs: ['desktop', 'tablet', 'phone'], langs: ['zh', 'en', 'mix'], fn: keyboxLog },
  { name: 'z12_roadside_log', devs: ['desktop'], langs: ['zh', 'en', 'mix'], fn: roadsideLog },
  { name: 'z12_staff_chat', devs: ['phone', 'phone', 'desktop'], langs: ['zh', 'zh', 'en', 'mix'], fn: staffChat },
  { name: 'z12_appt_new_form', devs: ['phone', 'tablet'], langs: ['zh', 'en', 'mix'], fn: apptNewForm },
  { name: 'z12_staff_login', devs: ['desktop', 'phone', 'tablet'], langs: ['zh', 'en', 'mix'], fn: staffLogin },
  { name: 'z12_tech_efficiency', devs: ['desktop', 'tablet'], langs: ['zh', 'en', 'mix'], fn: techEfficiency },
  { name: 'z12_audit_log', devs: ['desktop', 'tablet'], langs: ['en', 'mix'], fn: auditLog },
  { name: 'z12_violation_tolls', devs: ['desktop', 'tablet'], langs: ['zh', 'en', 'mix'], fn: violationTolls },
  { name: 'z12_customer_drawer', devs: ['desktop', 'tablet'], langs: ['zh', 'en', 'mix'], fn: customerDrawer },
  { name: 'z12_quick_lane_queue', devs: ['tablet', 'phone'], langs: ['zh', 'zh', 'en'], fn: quickLaneQueue },
  { name: 'z12_po_detail', devs: ['desktop', 'tablet'], langs: ['zh', 'en', 'mix'], fn: poDetail },
  { name: 'z12_telematics', devs: ['desktop', 'phone'], langs: ['zh', 'en', 'mix'], fn: telematics },
];

export { woNo, resNo, km, money, RENT_CLASS, maskedCard, vin };
