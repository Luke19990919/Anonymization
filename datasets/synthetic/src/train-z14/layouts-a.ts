/**
 * z14 版型 A：客服工單、派工看板、技師手機任務卡、保固查詢、鎖定畫面通知、建立工單（個資填寫頁）。
 */
import { type Rng, fakeLandline, fakeMobile } from '../fake.js';
import type { Scene, TruthKind } from '../schema.js';
import {
  ACCESS_NOTES, BRANDS, type Cell, DESKTOPS, DISTRICTS, type Ex, HEALTH_NOTES, ORGS, PHONES, Page, STORES, TABLETS, cl, contractNo,
  custName, customerNo, desktopTop, doorCode, email, empId, fault, formField, hm, homeAddress, honor, invoiceNo, kvList, maskedName,
  maskedPhone, md, model, money, ntd, para, phone, phoneStatus, pickLang, product, serial, sidebar, slot, staffName, status, table,
  ticketNo, unitNo, ymd,
} from './kit.js';

// ---------- 1. 客服工單佇列（桌面表格） ----------
export function ticketQueue(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(DESKTOPS), pickLang(r));
  const org = r.pick(ORGS);
  const y = desktopTop(p, `${org}｜${p.L('工單管理', 'Tickets')}`, { search: p.L('搜尋工單號、電話、序號…', 'Search ticket, phone, S/N…') });
  const side = r.chance(0.7) ? 170 : 0;
  if (side) sidebar(p, [p.L('工單佇列', 'Queue'), p.L('派工看板', 'Dispatch'), p.L('客戶', 'Customers'), p.L('保固查詢', 'Warranty'), p.L('零件', 'Parts'), p.L('報表', 'Reports')], y, side);
  const x0 = side + 24;
  p.put(p.L('待處理工單', 'Open tickets'), x0, y + 12, 20, 'text');
  const total = r.int(28, 412);
  p.put(`${p.L('共', 'Total')} ${total}`, x0 + 210, y + 17, 13, 'text');
  let fx = x0;
  const fy = y + 52;
  for (const f of [p.L('狀態：全部', 'Status: All'), p.L(`區域：${r.pick(DISTRICTS)}`, 'Area: North'), p.L('優先：高', 'Priority: High'), p.L('建立：近 7 天', 'Created: 7d')]) {
    const b = p.put(f, fx, fy, 13, 'text');
    fx += (b ? b.rect.w : 80) + 26;
  }
  const header = r.chance(0.65);
  const cols = [
    { h: p.L('工單號', 'Ticket'), w: 140 },
    { h: p.L('建立時間', 'Created'), w: 118 },
    { h: p.L('客戶', 'Customer'), w: 110 },
    { h: p.L('電話', 'Phone'), w: 156 },
    { h: p.L('產品', 'Product'), w: 128 },
    { h: p.L('型號', 'Model'), w: 118 },
    { h: p.L('問題描述', 'Issue'), w: 160 },
    { h: p.L('狀態', 'Status'), w: 92 },
    { h: p.L('技師', 'Tech'), w: 96 },
    { h: p.L('序號', 'S/N'), w: 160 },
  ];
  const rows: Cell[][] = [];
  const n = r.int(10, 24);
  for (let i = 0; i < n; i++) {
    rows.push([
      cl(ticketNo(r), 'text'),
      cl(`${md(r)} ${hm(r)}`, 'text'),
      cl(r.chance(0.3) ? honor(p) : r.chance(0.15) ? maskedName(r) : custName(p), 'pii_value'),
      cl(r.chance(0.2) ? maskedPhone(r) : phone(r), 'phone'),
      cl(product(p), 'text'),
      cl(model(r), 'text'),
      cl(fault(p), 'text'),
      cl(status(p), 'text'),
      r.chance(0.7) ? cl(staffName(p), 'pii_value') : cl(r.pick(['—', '-', '未指派']), 'text'),
      r.chance(0.85) ? cl(serial(r), 'account') : cl('N/A', 'text'),
    ]);
  }
  const scrolled = r.chance(0.25) ? r.int(80, 300) : 0;
  table(p, x0 - scrolled, fy + (header ? 38 : 32), cols, rows, { f: 13, rowH: r.pick([30, 34, 38]), header, maxY: p.H - 48, clipLeftAt: scrolled ? x0 : undefined });
  p.put(`${p.L('第', 'Page')} 1 / ${Math.ceil(total / 20)}`, x0, p.H - 34, 12, 'text');
  return p.scene('z14_ticket_queue', false);
}

// ---------- 2. 派工看板（技師 × 時段） ----------
export function dispatchBoard(r: Rng, id: string): Scene {
  const dev = r.chance(0.65) ? r.pick(DESKTOPS) : r.pick([TABLETS[1], TABLETS[3]].filter((d): d is NonNullable<typeof d> => !!d));
  const p = new Page(r, id, dev, pickLang(r, 0.55, 0.15));
  const y0 = desktopTop(p, `${r.pick(ORGS)}｜${p.L('派工看板', 'Dispatch board')}`, { search: p.L('搜尋技師…', 'Find technician…') });
  p.put(`${ymd(r)} (${r.pick(['一', '二', '三', '四', '五', '六'])})`, 24, y0 + 10, 16, 'text');
  p.put(p.L(`已派 ${r.int(20, 80)}｜待派 ${r.int(0, 15)}`, `Assigned ${r.int(20, 80)} | Open ${r.int(0, 15)}`), 260, y0 + 12, 13, 'text');
  const rightW = r.chance(0.5) && p.W >= 1280 ? 250 : 0;
  const leftW = 170;
  const slots = r.chance(0.5) ? ['08–10', '10–12', '13–15', '15–17', '17–19'] : ['09:00', '11:00', '13:00', '15:00'];
  const gridW = p.W - leftW - rightW - 40;
  const sw = Math.floor(gridW / slots.length);
  let y = y0 + 50;
  slots.forEach((s, i) => p.put(s, 24 + leftW + i * sw + 6, y, 13, 'label'));
  p.put(p.L('技師', 'Technician'), 24, y, 13, 'label');
  y += 30;
  const rowH = 76;
  const nTech = r.int(5, 11);
  for (let t = 0; t < nTech && y + rowH <= p.H - 10; t++) {
    p.cell(staffName(p), 24, y + 4, 14, leftW - 14, 'pii_value');
    if (r.chance(0.75)) p.put(empId(r), 24, y + 26, 11, 'account');
    p.cell(r.pick([p.L('冷氣／熱泵', 'AC / heat pump'), p.L('洗衣機・烘衣', 'Laundry'), p.L('冰箱・廚電', 'Fridge / kitchen'), p.L('安裝組', 'Install crew'), p.L('外包：安順工程', 'Contractor')]), 24, y + 44, 11, leftW - 14, 'text');
    for (let s = 0; s < slots.length; s++) {
      if (!r.chance(0.62)) continue;
      const cx = 24 + leftW + s * sw + 6;
      const cw = sw - 14;
      p.cell(ticketNo(r), cx, y + 4, 11, cw, 'text');
      const who = r.chance(0.6) ? honor(p) : custName(p);
      p.cell(who, cx, y + 21, 12, cw, 'pii_value');
      p.cell(`${r.pick(DISTRICTS)} ${product(p)}`, cx, y + 40, 11, cw, 'text');
      if (r.chance(0.25)) p.cell(r.pick([p.L('逾時', 'Late'), p.L('待料', 'Parts'), p.L('VIP', 'VIP'), p.L('二次到府', 'Revisit')]), cx, y + 56, 10, cw, 'text');
    }
    y += rowH;
  }
  if (rightW) {
    const rx = p.W - rightW - 4;
    let ry = y0 + 50;
    p.put(p.L('未派工', 'Unassigned'), rx, ry, 14, 'text');
    ry += 30;
    while (ry + 60 < p.H) {
      p.cell(`${ticketNo(r)}  ${slot(r)}`, rx, ry, 11, rightW - 10, 'text');
      p.cell(r.chance(0.5) ? custName(p) : honor(p), rx, ry + 17, 12, rightW - 10, 'pii_value');
      if (r.chance(0.5)) p.cell(phone(r), rx, ry + 35, 11, rightW - 10, 'phone');
      else p.cell(`${r.pick(DISTRICTS)}・${fault(p)}`, rx, ry + 35, 11, rightW - 10, 'text');
      ry += 62;
    }
  }
  return p.scene('z14_dispatch_board', false);
}

// ---------- 3. 技師手機任務卡 ----------
export function techJobCard(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(PHONES), pickLang(r, 0.6, 0.15));
  const W = p.W;
  let y = phoneStatus(p);
  p.put(p.L('任務詳情', 'Job detail'), 56, y + 8, 17, 'text');
  p.icon(16, y + 6, 24, 24);
  p.putR(`${r.int(1, 6)}/${r.int(6, 9)}`, W - 18, y + 10, 13, 'text');
  y += 46;
  p.put(`${ticketNo(r)}`, 18, y, 13, 'text');
  p.putR(status(p), W - 18, y, 13, 'text');
  y += 26;
  p.put(slot(r), 18, y, 20, 'text');
  y += 38;
  // 客戶姓名（無標籤）、電話在致電圖示旁
  p.cell(r.chance(0.3) ? honor(p) : custName(p), 18, y, 18, W - 36, 'pii_value');
  y += 30;
  p.icon(18, y, 18, 18);
  p.put(phone(r), 44, y, 15, 'phone');
  y += 28;
  if (r.chance(0.35)) {
    p.icon(18, y, 18, 18);
    p.put(r.chance(0.5) ? fakeMobile(r) : fakeLandline(r), 44, y, 14, 'phone');
    p.putR(p.L('備用', 'Alt'), W - 18, y, 12, 'text');
    y += 26;
  }
  p.icon(18, y, 18, 18);
  y = para(p, homeAddress(r), 44, y, 14, W - 62, 'pii_value', {}, 20, 3) + 4;
  if (r.chance(0.6)) {
    p.put(unitNo(r), 44, y, 14, 'account');
    y += 26;
  }
  y += 6;
  p.put(p.L('到府須知', 'Access notes'), 18, y, 13, 'label');
  y += 22;
  const noteKind = r.int(0, 3);
  if (noteKind === 0) {
    const code = doorCode(r);
    y = para(p, p.L(`大門密碼 ${code}，按完請等 3 秒`, `Gate code ${code}, wait 3 sec`), 18, y, 14, W - 36, 'password', { inline: true }, 20, 2);
  } else if (noteKind === 1) {
    y = para(p, r.pick(HEALTH_NOTES), 18, y, 14, W - 36, 'pii_value', {}, 20, 3);
  } else {
    y = para(p, r.pick(ACCESS_NOTES), 18, y, 14, W - 36, 'text', {}, 20, 2);
    if (r.chance(0.5)) {
      p.put(`${p.L('車位', 'Parking')} B${r.int(1, 4)}-${r.int(1, 220)}`, 18, y, 13, 'text');
      y += 22;
    }
  }
  y += 12;
  p.put(p.L('產品', 'Appliance'), 18, y, 13, 'label');
  y += 22;
  p.cell(`${r.pick(BRANDS)} ${product(p)}`, 18, y, 15, W - 36, 'text');
  y += 24;
  p.cell(model(r), 18, y, 13, W / 2 - 24, 'text');
  if (r.chance(0.8)) p.cell(serial(r), Math.round(W / 2), y, 13, W / 2 - 18, 'account');
  y += 26;
  p.put(p.L('故障', 'Issue'), 18, y, 13, 'label');
  p.cell(fault(p), 70, y, 14, W - 88, 'text');
  y += 34;
  const btnY = Math.min(y + 10, p.H - 60);
  if (btnY > y - 2) {
    const bw = Math.floor((W - 36) / 3);
    [p.L('導航', 'Navigate'), p.L('致電', 'Call'), p.L('開始施工', 'Start')].forEach((b, i) => p.put(b, 18 + i * bw + 14, btnY, 15, 'text'));
  }
  return p.scene('z14_tech_jobcard', false);
}

// ---------- 4. 產品保固查詢（以序號） ----------
export function warrantyLookup(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(DESKTOPS), pickLang(r, 0.45, 0.3));
  const y0 = desktopTop(p, `${r.pick(BRANDS)} ${p.L('保固與登錄查詢', 'Warranty lookup')}`);
  const sn = serial(r);
  p.put(p.L('產品序號', 'Serial number'), 40, y0 + 18, 13, 'label');
  p.put(sn, 40, y0 + 42, 16, 'account');
  p.put(p.L('查詢', 'Search'), 360, y0 + 42, 15, 'text');
  p.put(p.L('支援掃描機身條碼', 'Barcode scan supported'), 440, y0 + 44, 12, 'text');
  let y = y0 + 90;
  p.put(p.L('查詢結果', 'Result'), 40, y, 18, 'text');
  y += 36;
  const masked = r.chance(0.4);
  const reg = r.chance(0.85);
  const items: (readonly [string, Cell | null])[] = [
    [p.L('序號', 'S/N'), cl(sn, 'account')],
    [p.L('品牌／型號', 'Brand / model'), cl(`${r.pick(BRANDS)} ${model(r)}`, 'text')],
    [p.L('品名', 'Product'), cl(product(p), 'text')],
    [p.L('出廠日期', 'Mfg date'), cl(ymd(r), 'text')],
    [p.L('購買日期', 'Purchased'), cl(ymd(r), 'text')],
    [p.L('購買通路', 'Retailer'), cl(`${r.pick(BRANDS)} ${r.pick(STORES)}`, 'text')],
    [p.L('發票號碼', 'Invoice no.'), cl(invoiceNo(r), 'text')],
    [p.L('保固期限', 'Warranty until'), cl(ymd(r), 'text')],
    [p.L('保固狀態', 'Status'), cl(r.pick([p.L('保固內', 'In warranty'), p.L('已過保', 'Expired'), p.L('延長保固中', 'Extended')]), 'text')],
  ];
  if (r.chance(0.5)) items.push([p.L('延長保固合約', 'Ext. warranty no.'), cl(contractNo(r), 'account')]);
  const colW = Math.min(560, Math.floor((p.W - 120) / 2));
  const yEnd = kvList(p, 40, y, 150, colW - 160, items, 14, 30);
  const x2 = 60 + colW;
  p.put(p.L('登錄人資料', 'Registered owner'), x2, y - 36, 16, 'text');
  const owner: (readonly [string, Cell | null])[] = reg
    ? [
        [p.L('客戶編號', 'Customer no.'), cl(customerNo(r), 'account')],
        [p.L('姓名', 'Name'), cl(masked ? maskedName(r) : custName(p), 'pii_value')],
        [p.L('手機', 'Mobile'), cl(masked ? maskedPhone(r) : fakeMobile(r), 'phone')],
        [p.L('Email', 'Email'), r.chance(0.8) ? cl(email(r), 'email') : cl('—', 'text')],
        [p.L('地址', 'Address'), cl(homeAddress(r), 'pii_value')],
        [p.L('登錄日期', 'Registered'), cl(ymd(r), 'text')],
      ]
    : [[p.L('姓名', 'Name'), cl(p.L('未登錄', 'Not registered'), 'text')]];
  kvList(p, x2, y, 120, colW - 130, owner, 14, 30);
  y = Math.max(yEnd, y + owner.length * 30) + 24;
  p.put(p.L('維修紀錄', 'Service history'), 40, y, 16, 'text');
  y += 32;
  const rows: Cell[][] = [];
  for (let i = 0; i < r.int(1, 6); i++) {
    rows.push([cl(ymd(r), 'text'), cl(ticketNo(r), 'text'), cl(fault(p), 'text'), cl(staffName(p), 'pii_value'), cl(r.chance(0.4) ? p.L('保固免費', 'Covered') : ntd(money(r, 300, 6800)), r.chance(0.4) ? 'text' : 'other_amount')]);
  }
  for (const row of rows) {
    const c4 = row[4];
    if (c4 && /保固免費|Covered/.test(c4.t)) row[4] = cl(c4.t, 'text');
    else if (c4) row[4] = cl(c4.t, 'other_amount');
  }
  table(p, 40, y, [
    { h: p.L('日期', 'Date'), w: 130 }, { h: p.L('工單', 'Ticket'), w: 160 }, { h: p.L('內容', 'Work'), w: 200 }, { h: p.L('技師', 'Tech'), w: 120 }, { h: p.L('費用', 'Charge'), w: 140 },
  ], rows, { f: 13, rowH: 30, header: true, maxY: p.H - 8 });
  return p.scene('z14_warranty_lookup', false);
}

// ---------- 5. 鎖定畫面通知 ----------
export function lockScreen(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(PHONES), pickLang(r, 0.6, 0.15));
  const W = p.W;
  p.putR(`${r.int(12, 100)}%`, W - 18, 12, 13, 'text');
  p.put(r.pick(['中華電信', '台灣大哥大', '遠傳電信', 'Carrier']), 22, 12, 12, 'text');
  p.put(`${r.int(6, 23)}:${String(r.int(0, 59)).padStart(2, '0')}`, W / 2 - 70, 90, 56, 'text');
  p.put(p.L(`12月${r.int(1, 28)}日 星期${r.pick(['一', '二', '三', '四', '五'])}`, `Wed, Dec ${r.int(1, 28)}`), W / 2 - 70, 170, 16, 'text');
  let y = 230;
  const n = r.int(3, 6);
  for (let i = 0; i < n && y < p.H - 140; i++) {
    const kind = r.int(0, 6);
    const app = r.pick(['派工通', 'FixGo', '晴川技師', 'Service Desk', '簡訊', 'Messages', '團隊聊天', 'TeamChat']);
    p.icon(26, y + 10, 28, 28);
    p.put(app, 64, y + 10, 12, 'notification_meta', { optional: true });
    p.putR(r.pick([p.L('現在', 'now'), p.L(`${r.int(2, 50)} 分鐘前`, `${r.int(2, 50)}m ago`), hm(r)]), W - 28, y + 10, 12, 'notification_meta', { optional: true });
    let title = '';
    let body = '';
    let special: { s: string; k: TruthKind } | null = null;
    if (kind === 0) {
      title = p.L(`新派工 ${ticketNo(r)}`, `New job ${ticketNo(r)}`);
      body = p.L(`${slot(r)} ${r.pick(DISTRICTS)} ${product(p)}，客戶 ${honor(p)}`, `${slot(r)} ${product(p)} for ${honor(p)}`);
    } else if (kind === 1) {
      const code = r.digits(r.pick([4, 6]));
      title = p.L('完工確認碼', 'Completion code');
      body = p.L(`客戶確認碼 ${code}，請於完工時輸入`, `Customer code ${code}, enter at sign-off`);
      special = { s: code, k: 'password' };
    } else if (kind === 2) {
      const ph = fakeMobile(r).replace(/ /g, '-');
      title = p.L('未接來電', 'Missed call');
      body = p.L(`${ph} 來電 2 次`, `${ph} called twice`);
      special = { s: ph, k: 'phone' };
    } else if (kind === 3) {
      title = staffName(p);
      body = r.pick([p.L('下午那單客戶改到 4 點，麻煩確認', 'Afternoon job moved to 4pm'), p.L('零件到了，回站領', 'Parts arrived, pick up at branch'), p.L('收到，我先過去', 'OK, heading there')]);
    } else if (kind === 4) {
      const sn = serial(r);
      title = p.L('保固登錄成功', 'Registered');
      body = p.L(`序號 ${sn} 已完成登錄`, `S/N ${sn} registered`);
      special = { s: sn, k: 'account' };
    } else if (kind === 5) {
      title = p.L('今日收款提醒', 'Cash reminder');
      body = p.L(`待繳回現金 ${ntd(money(r, 800, 18000))}，請於 19:00 前回站`, `Return cash ${ntd(money(r, 800, 18000))} by 19:00`);
    } else {
      title = p.L('客戶評價', 'New rating');
      body = p.L(`${custName(p)} 給了 5 顆星：師傅很專業`, `${custName(p)} rated 5 stars`);
    }
    p.cell(title, 64, y + 32, 15, W - 100, 'notification_text');
    const lines = wrapLines(body, 14, W - 100);
    let ly = y + 54;
    lines.slice(0, 2).forEach((ln, li) => {
      const sp = special && ln.includes(special.s) ? special : null;
      const ex: Ex = {};
      if (sp) ex.inline = true;
      if (lines.length > 1) ex.fragment = true;
      // 通知最多顯示兩行，超過時第二行以省略號結尾
      const t = li === 1 && lines.length > 2 ? `${ln}…` : ln;
      p.put(t, 64, ly, 14, sp ? sp.k : 'notification_text', ex);
      ly += 20;
    });
    y = ly + 22;
  }
  p.icon(36, p.H - 80, 40, 40);
  p.icon(W - 76, p.H - 80, 40, 40);
  p.put(p.L('向上滑動以解鎖', 'Swipe up to unlock'), W / 2 - 60, p.H - 30, 12, 'text');
  return p.scene('z14_lockscreen', false);
}

function wrapLines(text: string, f: number, maxW: number): string[] {
  const out: string[] = [];
  let cur = '';
  const tokens = text.match(/[A-Za-z0-9@._\-+#:/$,]+|\s+|./gu) ?? [];
  for (const tk of tokens) {
    const nxt = cur + tk;
    if (textW(nxt, f) > maxW && cur.trim()) {
      out.push(cur.trimEnd());
      cur = tk.trimStart();
    } else cur = nxt;
  }
  if (cur.trim()) out.push(cur.trimEnd());
  return out;
}
function textW(s: string, f: number): number {
  let w = 0;
  for (const ch of s) w += /[\u0000-ÿ]/.test(ch) ? f * 0.56 : f;
  return Math.round(w);
}

// ---------- 6. 建立維修工單（個資填寫頁） ----------
export function newTicketForm(r: Rng, id: string): Scene {
  const tablet = r.chance(0.35);
  const p = new Page(r, id, tablet ? r.pick(TABLETS) : r.pick(DESKTOPS), pickLang(r, 0.6, 0.15));
  const y0 = desktopTop(p, `${r.pick(ORGS)}｜${p.L('建立工單', 'New ticket')}`);
  const W = p.W;
  // 來電面板（唯讀，不是輸入欄）
  const panelW = !tablet && r.chance(0.6) ? 260 : 0;
  if (panelW) {
    const px = W - panelW - 10;
    p.put(p.L('來電顯示', 'Caller ID'), px, y0 + 16, 13, 'label');
    p.put(fakeMobile(r), px, y0 + 40, 18, 'phone');
    p.put(p.L(`比對到 ${r.int(0, 3)} 位客戶`, `${r.int(0, 3)} matches`), px, y0 + 72, 12, 'text');
    p.put(p.L(`通話 0${r.int(0, 9)}:${String(r.int(0, 59)).padStart(2, '0')}`, `On call 0${r.int(0, 9)}:${String(r.int(10, 59))}`), px, y0 + 94, 12, 'text');
  }
  const fw = W - panelW - 60;
  const colW = Math.floor((fw - 30) / 2);
  const x1 = 30;
  const x2 = 30 + colW + 30;
  let y = y0 + 12;
  p.put(p.L('客戶資料', 'Customer'), x1, y, 16, 'text');
  y += 34;
  const fill = (pr: number) => r.chance(pr);
  const iv = (t: string): Cell => cl(t, 'input_value');
  const fields: [string, Cell | null, string][] = [
    [p.L('客戶姓名 *', 'Name *'), fill(0.95) ? iv(custName(p)) : null, p.L('請輸入姓名', 'Full name')],
    [p.L('手機 *', 'Mobile *'), fill(0.9) ? iv(fakeMobile(r)) : null, p.L('09xx-xxx-xxx', '09xx-xxx-xxx')],
    [p.L('市話', 'Landline'), fill(0.4) ? iv(fakeLandline(r)) : null, p.L('選填', 'Optional')],
    [p.L('Email', 'Email'), fill(0.5) ? iv(email(r)) : null, p.L('例：name@example.com', 'e.g. name@example.com')],
    [p.L('到府地址 *', 'Service address *'), fill(0.9) ? iv(homeAddress(r)) : null, p.L('縣市／區／路段／門牌', 'Street address')],
    [p.L('樓層／戶別', 'Unit'), fill(0.5) ? iv(unitNo(r)) : null, p.L('例：A棟12F-3', 'e.g. A-12F-3')],
  ];
  let ya = y;
  let yb = y;
  fields.forEach((f, i) => {
    if (i % 2 === 0) ya = formField(p, x1, ya, colW, f[0], f[1], f[2]);
    else yb = formField(p, x2, yb, colW, f[0], f[1], f[2]);
  });
  y = Math.max(ya, yb) + 6;
  p.put(p.L('產品與問題', 'Appliance & issue'), x1, y, 16, 'text');
  y += 34;
  const f2: [string, Cell | null, string][] = [
    [p.L('產品類別', 'Category'), fill(0.9) ? iv(product(p)) : null, p.L('請選擇', 'Select')],
    [p.L('品牌', 'Brand'), fill(0.85) ? iv(r.pick(BRANDS)) : null, p.L('請選擇', 'Select')],
    [p.L('型號', 'Model'), fill(0.6) ? iv(model(r)) : null, p.L('機身貼紙上的型號', 'From rating label')],
    [p.L('機身序號', 'Serial no.'), fill(0.5) ? iv(serial(r)) : null, p.L('可掃描條碼', 'Scan barcode')],
    [p.L('購買日期', 'Purchase date'), fill(0.5) ? iv(ymd(r)) : null, 'YYYY/MM/DD'],
    [p.L('希望時段', 'Preferred slot'), fill(0.7) ? iv(`${md(r)} ${slot(r)}`) : null, p.L('請選擇', 'Select')],
  ];
  ya = y;
  yb = y;
  f2.forEach((f, i) => {
    if (i % 2 === 0) ya = formField(p, x1, ya, colW, f[0], f[1], f[2]);
    else yb = formField(p, x2, yb, colW, f[0], f[1], f[2]);
  });
  y = Math.max(ya, yb);
  p.put(p.L('問題描述', 'Description'), x1, y, 13, 'label');
  y += 24;
  if (fill(0.8)) {
    const desc = r.pick([
      p.L(`${fault(p)}，已重開機仍一樣，客戶下午在家`, `${fault(p)}, power-cycled, still same`),
      p.L(`${fault(p)}約一週，${r.pick(['室外機', '底部', '門邊'])}有聲音`, `${fault(p)} for a week`),
      p.L(`客戶說${fault(p)}，家裡有${r.pick(['小孩', '長輩'])}，希望盡快`, `Customer reports ${fault(p)}, urgent`),
    ]);
    y = para(p, desc, x1 + 10, y, 14, fw - 40, 'input_value', {}, 20, 3);
  } else {
    p.put(p.L('請描述故障情形、錯誤碼…', 'Describe the issue, error code…'), x1 + 10, y, 14, 'placeholder');
    y += 20;
  }
  y += 20;
  if (y + 40 < p.H) {
    p.put(p.L('取消', 'Cancel'), W - panelW - 220, y, 15, 'text');
    p.put(p.L('建立並派工', 'Create & assign'), W - panelW - 140, y, 15, 'text');
  }
  return p.scene('z14_new_ticket_form', true);
}

export const LAYOUTS_A: Record<string, (r: Rng, id: string) => Scene> = {
  z14_ticket_queue: ticketQueue,
  z14_dispatch_board: dispatchBoard,
  z14_tech_jobcard: techJobCard,
  z14_warranty_lookup: warrantyLookup,
  z14_lockscreen: lockScreen,
  z14_new_ticket_form: newTicketForm,
};

