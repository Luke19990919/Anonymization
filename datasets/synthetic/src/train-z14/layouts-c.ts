/**
 * z14 版型 C：退換貨案件、退貨申請（個資填寫頁）、通話紀錄、簡訊範本、內部聊天、產品登錄（個資填寫頁）、
 * 技師當日路線、站長儀表板。
 */
import { type Rng, fakeLandline, fakeMobile, fakeMaskedCard } from '../fake.js';
import type { Scene, TruthKind } from '../schema.js';
import {
  ACCESS_NOTES, BRANDS, type Cell, DESKTOPS, DISTRICTS, type Ex, ORGS, PHONES, Page, STORES, TABLETS, WORK_NOTES, cl, custName,
  desktopTop, doorCode, email, empId, fault, formField, hm, homeAddress, honor, invoiceNo, kvList, md, model, money, ntd, orderNo,
  para, phone, phoneStatus, pickLang, plate, product, rmaNo, serial, sidebar, slot, staffName, status, table, ticketNo, unitNo, ymd,
} from './kit.js';

type Line = { t: string; k: TruthKind; ex?: Ex };
const ln = (t: string, k: TruthKind = 'text', inline = false): Line => (inline ? { t, k, ex: { inline: true } } : { t, k });

function putLines(p: Page, lines: readonly Line[], x: number, y: number, f: number, maxW: number, lh: number): number {
  for (const l of lines) {
    p.cell(l.t, x, y, f, maxW, l.k, l.ex ?? {});
    y += lh;
  }
  return y;
}

// ---------- 17. 退換貨案件 ----------
export function returnCase(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(DESKTOPS), pickLang(r, 0.5, 0.25));
  const y0 = desktopTop(p, `${r.pick(ORGS)}｜${p.L('退換貨', 'Returns')}`);
  const W = p.W;
  const rma = rmaNo(r);
  p.put(`${p.L('案件', 'Case')} ${rma}`, 24, y0 + 10, 20, 'text');
  p.put(r.pick([p.L('待取件', 'Awaiting pickup'), p.L('檢測中', 'Inspecting'), p.L('已退款', 'Refunded'), p.L('換貨出貨', 'Exchange shipped')]), 24, y0 + 44, 13, 'text');
  const lw = Math.round(W * 0.52);
  const refundByCard = r.chance(0.5);
  const items: (readonly [string, Cell | null])[] = [
    [p.L('訂單編號', 'Order no.'), cl(orderNo(r), 'text')],
    [p.L('發票號碼', 'Invoice'), cl(invoiceNo(r), 'text')],
    [p.L('商品', 'Item'), cl(`${r.pick(BRANDS)} ${product(p)} ${model(r)}`, 'text')],
    [p.L('序號', 'S/N'), cl(serial(r), 'account')],
    [p.L('原因', 'Reason'), cl(r.pick([p.L('初期不良（7 日內）', 'DOA within 7 days'), p.L('外觀破損', 'Damaged on arrival'), p.L('尺寸不合', 'Wrong size'), p.L('安裝後異音', 'Noise after install')]), 'text')],
    [p.L('處理方式', 'Resolution'), cl(r.pick([p.L('換新機', 'Replace'), p.L('退款', 'Refund'), p.L('維修', 'Repair')]), 'text')],
    [p.L('退款金額', 'Refund'), cl(ntd(money(r, 1990, 59900, 100)), 'other_amount')],
    [p.L('退款方式', 'Refund to'), refundByCard ? cl(`${p.L('原卡', 'Card')} ${fakeMaskedCard(r)}`, 'card') : cl(p.L('購物金', 'Store credit'), 'text')],
    [p.L('客戶', 'Customer'), cl(custName(p), 'pii_value')],
    [p.L('電話', 'Phone'), cl(phone(r), 'phone')],
    [p.L('取件地址', 'Pickup address'), cl(homeAddress(r), 'pii_value')],
    [p.L('取件時段', 'Pickup slot'), cl(`${md(r)} ${slot(r)}`, 'text')],
    [p.L('物流單號', 'Tracking'), cl(`${r.pick(['TW', 'HC', 'BL'])}${r.digits(10)}`, 'text')],
  ];
  kvList(p, 24, y0 + 80, 130, lw - 160, items, 14, 30);
  const tx = lw + 20;
  const tw = W - tx - 24;
  let y = y0 + 80;
  p.put(p.L('處理紀錄', 'Activity'), tx, y - 4, 15, 'text');
  y += 28;
  while (y + 40 < p.H) {
    p.put(`${md(r)} ${hm(r)}`, tx, y, 12, 'text');
    const k = r.int(0, 4);
    const who = staffName(p);
    const line: Line =
      k === 0 ? ln(p.L(`${who} 已聯絡客戶確認取件`, `${who} confirmed pickup with customer`), 'pii_value', true)
      : k === 1 ? ln(p.L(`致電 ${fakeMobile(r)} 未接，已留言`, `Called ${fakeMobile(r)}, no answer`), 'phone', true)
      : k === 2 ? ln(p.L(`狀態：${status(p)} → ${status(p)}`, `Status: ${status(p)} → ${status(p)}`))
      : k === 3 ? ln(p.L(`檢測結果：${fault(p)}，符合退換`, `Inspection: ${fault(p)}, eligible`))
      : ln(p.L(`物流已取件，單號 ${r.pick(['TW', 'HC'])}${r.digits(10)}`, `Picked up by courier`));
    p.cell(line.t, tx + 110, y, 13, tw - 110, line.k, line.ex ?? {});
    y += 30;
  }
  return p.scene('z14_return_case', false);
}

// ---------- 18. 退貨申請（個資填寫頁） ----------
export function returnForm(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.chance(0.5) ? r.pick(DESKTOPS) : r.pick(TABLETS), pickLang(r, 0.6, 0.15));
  const y0 = desktopTop(p, `${r.pick(ORGS)}｜${p.L('新增退貨申請', 'New return request')}`);
  const W = p.W;
  const cw = Math.floor((W - 90) / 2);
  const iv = (t: string): Cell => cl(t, 'input_value');
  const f = (pr: number): boolean => r.chance(pr);
  const fields: [string, Cell | null, string][] = [
    [p.L('申請人姓名', 'Applicant'), f(0.95) ? iv(custName(p)) : null, p.L('請輸入姓名', 'Name')],
    [p.L('手機', 'Mobile'), f(0.9) ? iv(fakeMobile(r)) : null, '09xx-xxx-xxx'],
    ['Email', f(0.6) ? iv(email(r)) : null, p.L('收退款通知用', 'For refund notice')],
    [p.L('取件地址', 'Pickup address'), f(0.9) ? iv(homeAddress(r)) : null, p.L('請輸入地址', 'Address')],
    [p.L('訂單編號', 'Order no.'), f(0.9) ? iv(orderNo(r)) : null, p.L('例：OD2612…', 'e.g. OD2612…')],
    [p.L('商品型號', 'Model'), f(0.8) ? iv(model(r)) : null, p.L('請輸入型號', 'Model')],
    [p.L('機身序號', 'Serial'), f(0.6) ? iv(serial(r)) : null, p.L('選填', 'Optional')],
    [p.L('退貨原因', 'Reason'), f(0.85) ? iv(r.pick([p.L('初期不良', 'Defective'), p.L('外觀破損', 'Damaged'), p.L('不符需求', 'Not as expected')])) : null, p.L('請選擇', 'Select')],
    [p.L('希望取件日', 'Pickup date'), f(0.7) ? iv(`${ymd(r)} ${r.pick([p.L('上午', 'AM'), p.L('下午', 'PM')])}`) : null, 'YYYY/MM/DD'],
    [p.L('退款方式', 'Refund method'), f(0.7) ? iv(r.pick([p.L('退回原付款方式', 'Original payment'), p.L('購物金', 'Store credit')])) : null, p.L('請選擇', 'Select')],
  ];
  let ya = y0 + 20;
  let yb = y0 + 20;
  fields.forEach((fd, i) => {
    if (i % 2 === 0) ya = formField(p, 30, ya, cw, fd[0], fd[1], fd[2]);
    else yb = formField(p, 60 + cw, yb, cw, fd[0], fd[1], fd[2]);
  });
  let y = Math.max(ya, yb);
  p.put(p.L('補充說明', 'Notes'), 30, y, 13, 'label');
  y += 24;
  if (f(0.6)) y = para(p, p.L(`客戶表示${fault(p)}，外箱還在，${r.pick(ACCESS_NOTES)}`, `Customer says ${fault(p)}; original box kept`), 40, y, 14, W - 100, 'input_value', {}, 20, 3);
  else {
    p.put(p.L('請描述商品狀況', 'Describe the item condition'), 40, y, 14, 'placeholder');
    y += 20;
  }
  y += 16;
  p.put(p.L('☑ 已向客戶說明個資蒐集告知事項', '☑ Privacy notice explained to customer'), 30, y, 13, 'text');
  y += 40;
  p.put(p.L('送出申請', 'Submit'), W - 130, Math.min(y, p.H - 30), 15, 'text');
  return p.scene('z14_return_form', true);
}

// ---------- 19. 客服通話紀錄 ----------
export function callLog(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(DESKTOPS), pickLang(r, 0.5, 0.25));
  const y0 = desktopTop(p, `${r.pick(ORGS)}｜${p.L('通話紀錄', 'Call log')}`, { search: p.L('電話號碼…', 'Phone number…') });
  p.put(p.L('今日通話', "Today's calls"), 24, y0 + 10, 18, 'text');
  p.put(p.L(`來電 ${r.int(40, 400)}｜未接 ${r.int(0, 30)}｜平均等候 ${r.int(5, 90)} 秒`, `In ${r.int(40, 400)} | Missed ${r.int(0, 30)} | Avg wait ${r.int(5, 90)}s`), 200, y0 + 14, 13, 'text');
  const header = r.chance(0.6);
  const cols = [
    { h: p.L('時間', 'Time'), w: 80 }, { h: p.L('方向', 'Dir'), w: 70 }, { h: p.L('號碼', 'Number'), w: 160 }, { h: p.L('比對客戶', 'Matched'), w: 120 },
    { h: p.L('坐席', 'Agent'), w: 100 }, { h: p.L('分機', 'Ext'), w: 70 }, { h: p.L('時長', 'Duration'), w: 80 }, { h: p.L('分類', 'Type'), w: 90 },
    { h: p.L('工單', 'Ticket'), w: 140 }, { h: p.L('摘要', 'Summary'), w: 260 },
  ];
  const rows: (Cell | null)[][] = [];
  for (let i = 0; i < r.int(10, 24); i++) {
    const dir = r.int(0, 2);
    const vendor = dir === 1 && r.chance(0.25);
    rows.push([
      cl(`${hm(r)}:${String(r.int(0, 59)).padStart(2, '0')}`, 'text'),
      cl(dir === 0 ? p.L('來電', 'In') : dir === 1 ? p.L('去電', 'Out') : p.L('未接', 'Missed'), 'text'),
      vendor ? cl(`0800-${r.digits(3)}-${r.digits(3)}`, 'text') : cl(r.chance(0.8) ? fakeMobile(r) : fakeLandline(r), 'phone'),
      vendor ? cl(p.L('原廠客服', 'OEM hotline'), 'text') : r.chance(0.75) ? cl(r.chance(0.3) ? honor(p) : custName(p), 'pii_value') : cl(p.L('未比對', 'Unknown'), 'text'),
      cl(staffName(p), 'pii_value'), cl(`#${r.int(200, 899)}`, 'phone'),
      cl(dir === 2 ? '—' : `${String(r.int(0, 12)).padStart(2, '0')}:${String(r.int(0, 59)).padStart(2, '0')}`, 'text'),
      cl(r.pick([p.L('報修', 'Repair'), p.L('催單', 'Chase'), p.L('客訴', 'Complaint'), p.L('詢價', 'Quote'), p.L('改期', 'Reschedule')]), 'text'),
      r.chance(0.7) ? cl(ticketNo(r), 'text') : null,
      cl(r.pick([p.L(`${product(p)}${fault(p)}`, `${product(p)} ${fault(p)}`), p.L('詢問到府時間', 'Asked ETA'), p.L('要求改到週末', 'Wants weekend'), p.L('報價過高', 'Quote too high')]), 'text'),
    ]);
  }
  // 有時表格被水平捲動：最左欄被切掉一部分（片段）
  const scrolled = r.chance(0.35) ? r.int(60, 230) : 0;
  table(p, 24 - scrolled, y0 + 50, cols, rows, { f: 13, rowH: 32, header, maxY: p.H - 10, clipLeftAt: scrolled ? 24 : undefined });
  return p.scene('z14_call_log', false);
}

// ---------- 20. 簡訊範本與發送紀錄 ----------
export function smsTemplates(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(DESKTOPS), pickLang(r, 0.7, 0.1));
  const y0 = desktopTop(p, `${r.pick(ORGS)}｜${p.L('簡訊通知', 'SMS notices')}`);
  const W = p.W;
  const lw = 200;
  const names = [p.L('到府時間確認', 'Visit confirmation'), p.L('技師出發通知', 'Technician en route'), p.L('完工確認碼', 'Completion code'), p.L('報價待確認', 'Quote pending'), p.L('保養到期提醒', 'Service due'), p.L('滿意度調查', 'Survey')];
  let y = y0 + 14;
  for (const n of names) {
    p.cell(n, 20, y, 14, lw - 30, 'text');
    y += 34;
  }
  const ex = lw + 20;
  const ew = Math.round((W - ex - 40) * 0.5);
  y = y0 + 14;
  p.put(p.L('範本內容', 'Template'), ex, y, 14, 'label');
  y += 28;
  const brand = r.pick(BRANDS);
  const tmpl = p.lang === 'en'
    ? 'Hi {name}, technician {tech} will visit on {date} {slot}. Reply 1 to confirm, 2 to reschedule. Ticket {ticket}'
    : '【{品牌}】{客戶姓名} 您好，技師 {技師} 將於 {日期} {時段} 到府服務，確認請回 1，改期請回 2。工單 {工單號}';
  y = para(p, tmpl, ex, y, 14, ew - 10, 'text', {}, 22, 5);
  y += 10;
  p.put(p.L('字數 62／70', 'Chars 98/160'), ex, y, 12, 'text');
  y += 30;
  p.put(p.L('可用變數', 'Variables'), ex, y, 13, 'label');
  y += 24;
  y = para(p, p.lang === 'en' ? '{name} {tech} {date} {slot} {ticket} {code}' : '{客戶姓名} {技師} {日期} {時段} {工單號} {確認碼}', ex, y, 13, ew - 10, 'text', {}, 20, 2);
  // 預覽（已代入範例資料）
  const px = ex + ew + 20;
  const pw = W - px - 20;
  let py = y0 + 14;
  p.put(p.L('預覽（第 1 位收件人）', 'Preview (recipient 1)'), px, py, 14, 'label');
  py += 28;
  const nm = custName(p);
  const tech = staffName(p);
  const lines: Line[] = p.lang === 'en'
    ? [ln(`Hi ${nm}, technician`, 'pii_value', true), ln(`${tech} will visit on ${md(r)}`, 'pii_value', true), ln(`${slot(r)}. Reply 1 to confirm,`), ln(`2 to reschedule. Ticket ${ticketNo(r)}`)]
    : [ln(`【${brand}】${nm} 您好，`, 'pii_value', true), ln(`技師 ${tech} 將於 ${md(r)} ${slot(r)}`, 'pii_value', true), ln('到府服務，確認請回 1，改期請回 2。'), ln(`工單 ${ticketNo(r)}`)];
  if (r.chance(0.5)) {
    const code = r.digits(6);
    lines.push(ln(p.L(`完工確認碼 ${code}，請於完工時告知技師`, `Completion code ${code}`), 'password', true));
  }
  if (r.chance(0.4)) lines.push(ln(p.L(`客服 ${fakeLandline(r)}`, `Call ${fakeLandline(r)}`), 'phone', true));
  py = putLines(p, lines, px, py, 14, pw, 22);
  py += 20;
  p.put(p.L('發送紀錄', 'Send log'), px, py, 14, 'label');
  py += 28;
  const rows: Cell[][] = [];
  for (let i = 0; i < 14; i++) rows.push([cl(hm(r), 'text'), cl(fakeMobile(r), 'phone'), cl(r.pick(names), 'text'), cl(r.pick([p.L('已送達', 'Delivered'), p.L('失敗', 'Failed'), p.L('已回覆 1', 'Replied 1')]), 'text')]);
  const c3 = Math.max(60, pw - 60 - 150 - 140);
  table(p, px, py, [{ h: '', w: 60 }, { h: '', w: 150 }, { h: '', w: 140 }, { h: '', w: c3 }], rows, { f: 12, rowH: 26, header: false, maxY: p.H - 8 });
  return p.scene('z14_sms_templates', false);
}

// ---------- 21. 內部聊天（派工群組） ----------
export function staffChat(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(PHONES), pickLang(r, 0.65, 0.1));
  const W = p.W;
  let y = phoneStatus(p);
  p.cell(r.pick([p.L('北區派工群組', 'North dispatch'), p.L('安裝 A 組', 'Install crew A'), p.L('冷氣技師群', 'AC techs'), p.L('外包協力群組', 'Contractors')]), 56, y + 8, 17, W - 120, 'text');
  p.icon(16, y + 6, 26, 26);
  p.putR(`${r.int(4, 38)}`, W - 18, y + 10, 13, 'text');
  y += 50;
  p.put(`${p.L('今天', 'Today')} ${hm(r)}`, W / 2 - 40, y, 12, 'text');
  y += 28;
  const bw = W - 110;
  const msgs = (): Line[] => {
    const k = r.int(0, 9);
    if (k === 0) return [ln(p.L(`客戶電話 ${fakeMobile(r)}`, `Customer phone ${fakeMobile(r)}`), 'phone', true), ln(p.L('麻煩先打再過去', 'call first please'))];
    if (k === 1) return [ln(p.L(`地址改成 ${homeAddress(r)}`, `New address ${homeAddress(r)}`), 'pii_value', true)];
    if (k === 2) return [ln(p.L(`大門密碼 ${doorCode(r)}`, `Gate code ${doorCode(r)}`), 'password', true), ln(p.L(`${unitNo(r)} 按電鈴`, `ring at ${unitNo(r)}`), 'account', true)];
    if (k === 3) return [ln(p.L(`${ticketNo(r)} 待料，改明天`, `${ticketNo(r)} waiting parts, tmrw`))];
    if (k === 4) return [ln(p.L(`${honor(p)} 那單我接`, `I'll take ${honor(p)}`), 'pii_value', true)];
    if (k === 5) return [ln(p.L(`序號 ${serial(r)} 查不到保固`, `S/N ${serial(r)} not in warranty db`), 'account', true)];
    if (k === 6) return [ln(p.L(`公司車 ${plate(r)} 停在 B2`, `Van ${plate(r)} parked B2`), 'pii_value', true)];
    if (k === 7) return [ln(p.L('[照片]', '[Photo]'))];
    if (k === 8) return [ln(r.pick(WORK_NOTES))];
    return [ln(r.pick([p.L('收到', 'OK'), p.L('好', 'Sure'), p.L('塞車，晚 20 分', 'Traffic, 20 min late'), p.L('客戶不在家', 'Nobody home')]))];
  };
  while (y + 60 < p.H - 60) {
    const mine = r.chance(0.3);
    const lines = msgs();
    if (!mine) {
      p.icon(14, y, 30, 30);
      p.cell(staffName(p), 54, y, 12, bw, 'pii_value');
      y += 20;
      y = putLines(p, lines, 64, y, 14, bw - 10, 21);
    } else {
      for (const l of lines) {
        p.cell(l.t, Math.max(70, W - 24 - Math.min(bw, textWidthOf(l.t, 14))), y, 14, bw, l.k, l.ex ?? {});
        y += 21;
      }
    }
    p.put(hm(r), mine ? W - 60 : 64, y, 10, 'text');
    y += 26;
  }
  p.put(p.L('輸入訊息…', 'Message…'), 54, p.H - 44, 15, 'placeholder');
  p.icon(14, p.H - 48, 26, 26);
  p.icon(W - 42, p.H - 48, 26, 26);
  return p.scene('z14_staff_chat', false);
}

function textWidthOf(s: string, f: number): number {
  let w = 0;
  for (const ch of s) w += /[\u0000-ÿ]/.test(ch) ? f * 0.56 : f;
  return Math.round(w);
}

// ---------- 22. 產品保固登錄（手機，個資填寫頁） ----------
export function productRegistration(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(PHONES), pickLang(r, 0.65, 0.15));
  const W = p.W;
  let y = phoneStatus(p);
  p.put(p.L('代客登錄保固', 'Register warranty'), 18, y + 8, 18, 'text');
  y += 46;
  p.cell(p.L(`安裝完成後協助客戶登錄，保固延長至 ${r.pick([2, 3, 5])} 年`, `Register after install to extend warranty`), 18, y, 12, W - 36, 'text');
  y += 30;
  const iv = (t: string): Cell => cl(t, 'input_value');
  const f = (pr: number): boolean => r.chance(pr);
  const fields: [string, Cell | null, string][] = [
    [p.L('機身序號', 'Serial no.'), f(0.9) ? iv(serial(r)) : null, p.L('掃描或輸入', 'Scan or type')],
    [p.L('型號', 'Model'), f(0.9) ? iv(model(r)) : null, p.L('自動帶入', 'Auto-filled')],
    [p.L('姓名', 'Name'), f(0.9) ? iv(custName(p)) : null, p.L('請輸入姓名', 'Name')],
    [p.L('手機', 'Mobile'), f(0.9) ? iv(fakeMobile(r)) : null, '09xx-xxx-xxx'],
    ['Email', f(0.5) ? iv(email(r)) : null, p.L('選填', 'Optional')],
    [p.L('生日', 'Birthday'), f(0.4) ? iv(ymd(r).replace(/^202[56]/, String(r.int(1955, 2002)))) : null, 'YYYY/MM/DD'],
    [p.L('安裝地址', 'Install address'), f(0.85) ? iv(homeAddress(r)) : null, p.L('請輸入地址', 'Address')],
    [p.L('購買通路', 'Retailer'), f(0.8) ? iv(`${r.pick(BRANDS)} ${r.pick(STORES)}`) : null, p.L('請選擇', 'Select')],
    [p.L('安裝日期', 'Install date'), f(0.9) ? iv(ymd(r)) : null, 'YYYY/MM/DD'],
  ];
  for (const fd of fields) {
    if (y + 60 > p.H - 70) break;
    y = formField(p, 18, y, W - 36, fd[0], fd[1], fd[2]);
  }
  if (y + 60 < p.H) {
    p.put(p.L('☐ 同意接收保養通知', '☐ Send me service reminders'), 18, y, 13, 'text');
    p.put(p.L('送出登錄', 'Submit'), W / 2 - 30, Math.min(y + 34, p.H - 28), 16, 'text');
  }
  return p.scene('z14_product_registration', true);
}

// ---------- 23. 技師當日路線（手機） ----------
export function techRoute(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(PHONES), pickLang(r, 0.6, 0.15));
  const W = p.W;
  let y = phoneStatus(p);
  p.put(p.L('今日路線', "Today's route"), 18, y + 8, 18, 'text');
  p.putR(`${r.int(3, 9)} ${p.L('站', 'stops')}`, W - 18, y + 12, 13, 'text');
  y += 44;
  p.put(p.L(`總里程 ${r.int(18, 140)}.${r.int(0, 9)} km`, `Total ${r.int(18, 140)}.${r.int(0, 9)} km`), 18, y, 12, 'text');
  y += 30;
  let i = 1;
  while (y + 92 < p.H - 60) {
    p.put(String(i), 22, y + 2, 15, 'text');
    p.put(slot(r), 50, y, 13, 'text');
    p.putR(status(p), W - 18, y, 12, 'text');
    p.cell(r.chance(0.5) ? honor(p) : custName(p), 50, y + 20, 15, W - 140, 'pii_value');
    p.putR(`${r.int(1, 25)}.${r.int(0, 9)} km`, W - 18, y + 22, 12, 'text');
    p.cell(homeAddress(r), 50, y + 42, 13, W - 70, 'pii_value');
    p.cell(`${product(p)}・${fault(p)}`, 50, y + 62, 12, W - 70, 'text');
    y += 96;
    i++;
  }
  const tb = p.H - 34;
  const tw = Math.floor(W / 4);
  [p.L('路線', 'Route'), p.L('任務', 'Jobs'), p.L('庫存', 'Stock'), p.L('我的', 'Me')].forEach((t, k) => p.put(t, k * tw + tw / 2 - 14, tb, 12, 'text'));
  return p.scene('z14_tech_route', false);
}

// ---------- 24. 站長儀表板 ----------
export function managerDashboard(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(DESKTOPS), pickLang(r, 0.5, 0.25));
  const y0 = desktopTop(p, `${r.pick(ORGS)}｜${p.L('營運總覽', 'Operations')}`);
  const W = p.W;
  const side = 160;
  sidebar(p, [p.L('總覽', 'Overview'), p.L('工單', 'Tickets'), p.L('技師', 'Technicians'), p.L('營收', 'Revenue'), p.L('客訴', 'Complaints')], y0, side);
  const x0 = side + 24;
  const tiles: [string, Cell][] = [
    [p.L('今日工單', 'Jobs today'), cl(String(r.int(30, 260)), 'text')],
    [p.L('完工率', 'Completion'), cl(`${r.int(70, 99)}%`, 'text')],
    [p.L('平均到府', 'Avg response'), cl(`${r.int(1, 6)}.${r.int(0, 9)} h`, 'text')],
    [p.L('本月營收', 'Revenue MTD'), cl(ntd(money(r, 300000, 4800000, 100)), 'other_amount')],
    [p.L('待料件數', 'Waiting parts'), cl(String(r.int(2, 40)), 'text')],
  ];
  const tw = Math.floor((W - x0 - 24) / tiles.length);
  tiles.forEach(([lab, v], i) => {
    p.cell(lab, x0 + i * tw, y0 + 16, 13, tw - 16, 'label');
    p.cellC(v, x0 + i * tw, y0 + 40, 22, tw - 16);
  });
  let y = y0 + 100;
  p.put(p.L('技師績效（本月）', 'Technician performance (MTD)'), x0, y, 15, 'text');
  y += 30;
  const rows: Cell[][] = [];
  for (let i = 0; i < r.int(5, 10); i++) rows.push([cl(String(i + 1), 'text'), cl(staffName(p), 'pii_value'), cl(empId(r), 'account'), cl(String(r.int(20, 140)), 'text'), cl(`${r.int(80, 100)}%`, 'text'), cl(ntd(money(r, 30000, 400000, 100), 'd'), 'other_amount'), cl(ntd(money(r, 2000, 30000, 100), 'd'), 'other_amount')]);
  const lw = Math.round((W - x0) * 0.58);
  y = table(p, x0, y, [
    { h: '#', w: 30 }, { h: p.L('技師', 'Technician'), w: 110 }, { h: p.L('員編', 'ID'), w: 100 }, { h: p.L('完工', 'Done'), w: 60 },
    { h: p.L('好評率', 'CSAT'), w: 70 }, { h: p.L('營收', 'Revenue'), w: 120 }, { h: p.L('獎金', 'Bonus'), w: 100 },
  ].filter((_, i, a) => a.slice(0, i + 1).reduce((s, c) => s + c.w, 0) <= lw), rows, { f: 13, rowH: 30, header: true });
  // 右側：逾時工單
  const rx = x0 + lw + 20;
  let ry = y0 + 100;
  p.put(p.L('逾時未到府', 'SLA breaches'), rx, ry, 15, 'text');
  ry += 30;
  while (ry + 44 < p.H) {
    p.cell(`${ticketNo(r)}  ${p.L(`逾 ${r.int(1, 9)} 小時`, `${r.int(1, 9)}h over`)}`, rx, ry, 12, W - rx - 20, 'text');
    p.cell(`${honor(p)}・${r.pick(DISTRICTS)}`, rx, ry + 18, 12, W - rx - 20, 'pii_value');
    ry += 46;
  }
  y += 20;
  if (y + 60 < p.H) {
    p.put(p.L('故障類型分布', 'Top issues'), x0, y, 15, 'text');
    y += 28;
    while (y + 20 < p.H) {
      p.cell(`${fault(p)}  ${r.int(2, 30)}%`, x0, y, 13, lw - 10, 'text');
      y += 24;
    }
  }
  return p.scene('z14_manager_dashboard', false);
}

export const LAYOUTS_C: Record<string, (r: Rng, id: string) => Scene> = {
  z14_return_case: returnCase,
  z14_return_form: returnForm,
  z14_call_log: callLog,
  z14_sms_templates: smsTemplates,
  z14_staff_chat: staffChat,
  z14_product_registration: productRegistration,
  z14_tech_route: techRoute,
  z14_manager_dashboard: managerDashboard,
};
