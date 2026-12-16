/** z13 版型（第一批）：團體訂單、旅客名單、PNR 終端機、員工聊天、鎖定畫面、退費申請。 */
import type { Scene, TruthKind } from '../schema.js';
import { Rng, textWidth, withCommas } from '../fake.js';
import { Page, newPage, columns, table, c, type Cell, type Seg } from './kit.js';
import { deskChrome, phoneChrome } from './chrome.js';
import * as D from './data.js';

export type Builder = (r: Rng, id: string) => Scene;

// ---------------------------------------------------------------- 1. 團體訂單列表
function bookingModal(p: Page, a: { x: number; y: number; w: number; bottom: number }): void {
  const r = p.r;
  const f = p.font;
  const mw = Math.min(560, a.w - 40);
  const mx = a.x + (a.w - mw) / 2;
  const my = a.y + 40;
  const x = mx + 20;
  let y = my + 18;
  const bk = D.bookingNo(r);
  p.t(p.tr(`訂單 ${bk}`, `Booking ${bk}`), x, y, f + 2, 'text');
  p.icon(mx + mw - 34, y, 18);
  y += p.lh(f + 2) + 14;
  const total = D.price(r, 40000, 300000);
  const paid = Math.round((total * r.pick([0.2, 0.5, 1])) / 100) * 100;
  const items: Array<[string, string, TruthKind]> = [
    [p.tr('訂購人', 'Lead pax'), D.anyName(r, p.zh), 'pii_value'],
    [p.tr('手機', 'Mobile'), D.fakeMobile(r), 'phone'],
    ['Email', D.email(r), 'email'],
    [p.tr('團費總額', 'Total'), D.ntd(r, total), 'other_amount'],
    [p.tr('已收', 'Paid'), D.ntd(r, paid), 'other_amount'],
    [p.tr('尚欠', 'Balance due'), D.ntd(r, total - paid), 'balance_labeled'],
  ];
  for (const [l, v, k] of items) {
    p.t(l, x, y, f, 'label', { maxW: 110 });
    p.t(v, x + 120, y, f, k, { maxW: mw - 160 });
    y += p.lh() + 8;
  }
  y += 4;
  p.t(p.tr('旅客', 'Travellers'), x, y, f, 'label');
  y += p.lh() + 6;
  const n = r.int(2, 5);
  for (let i = 0; i < n; i++) {
    p.t(`${i + 1}. ${D.passName(r)}`, x + 10, y, f - 1, 'pii_value', { maxW: mw - 50 });
    y += p.lh(f - 1) + 4;
  }
  y += 10;
  p.t(p.tr('關閉', 'Close'), mx + mw - 80, y, f, 'text');
  p.t(p.tr('前往訂單', 'Open booking'), mx + mw - 220, y, f, 'text', { maxW: 120 });
  y += p.lh() + 16;
  p.blocked.push({ x: Math.round(mx), y: Math.round(my), w: Math.round(mw), h: Math.round(y - my) });
}

export const groupBookingList: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop', 'desktop', 'tablet'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('團體訂單', 'Group bookings'));
  // 30%：訂單快速檢視 modal（先畫 modal，再把它設成遮擋區；背景被擋住的框不放）
  if (r.chance(0.3)) bookingModal(p, a);
  let y = a.y;
  let fx = a.x;
  for (const s of [p.tr('出發日 12/01–12/31', 'Departure 01 Dec–31 Dec'), p.tr('狀態：全部', 'Status: All'), p.tr('業務：全部', 'Sales: All')]) {
    const b = p.t(s, fx, y, f, 'text', { maxW: a.w * 0.2 });
    fx = (b ? b.rect.x + b.rect.w : fx) + 24;
  }
  const sx = Math.max(fx + 10, a.x + a.w - 300);
  p.icon(sx, y + 1, 14);
  const q = r.int(0, 3);
  const qo = { maxW: a.x + a.w - sx - 24 };
  if (q === 0) p.t(p.tr('搜尋訂單編號、姓名、電話', 'Search booking no., name, phone'), sx + 22, y, f, 'placeholder', qo);
  else if (q === 1) p.t(D.fakeName(r), sx + 22, y, f, 'pii_value', qo);
  else if (q === 2) p.t(D.fakeMobile(r), sx + 22, y, f, 'phone', qo);
  else p.t(D.tourCode(r, r.pick(D.TOURS), 12, r.int(1, 28)), sx + 22, y, f, 'text', qo);
  y += p.lh() + 18;
  p.t(p.tr(`本月出團 ${r.int(8, 30)} 團・已成團 ${r.int(3, 8)} 團・候補 ${r.int(0, 40)} 人`, `${r.int(8, 30)} departures this month · ${r.int(3, 8)} confirmed · ${r.int(0, 40)} waitlisted`), a.x, y, f - 1, 'text', { maxW: a.w });
  y += p.lh() + 12;
  const cols = columns(a.x, a.w, [1.25, 1.35, 0.85, 1.0, 1.25, 0.55, 0.9, 1.0, 1.0, 1.0, 0.8]);
  const showHeader = r.chance(0.7);
  const header = p.zh
    ? ['訂單編號', '團號', '出發日', '訂購人', '聯絡電話', '人數', '業務', '團費總額', '已收', '尚欠', '狀態']
    : ['Booking', 'Tour code', 'Dep.', 'Lead pax', 'Phone', 'Pax', 'Sales', 'Total', 'Paid', 'Balance due', 'Status'];
  const rows: Cell[][] = [];
  const n = r.int(14, 30);
  for (let i = 0; i < n; i++) {
    const t = r.pick(D.TOURS);
    const [m, d] = D.md(r);
    const pax = r.int(1, 8);
    const total = D.price(r, 15900, 129000) * pax;
    const paid = r.pick([0, total, Math.min(total, 10000 * pax), Math.round((total * 0.3) / 100) * 100]);
    const owed = total - paid;
    const phone = r.chance(0.25) ? D.maskPhone(r, D.fakeMobile(r)) : r.chance(0.15) ? D.fakeLandline(r) : D.fakeMobile(r);
    const status = r.chance(0.1) ? p.tr('候補', 'Waitlist') : r.chance(0.06) ? p.tr('已取消', 'Cancelled') : owed === 0 ? p.tr('已付清', 'Paid') : paid === 0 ? p.tr('未付訂', 'No deposit') : p.tr('已付訂', 'Deposit');
    rows.push([
      c(D.bookingNo(r)),
      c(D.tourCode(r, t, m, d)),
      c(D.dateFmt(r, m, d, 1)),
      c(D.anyName(r, p.zh), 'pii_value'),
      c(phone, 'phone'),
      c(p.zh ? `${pax} 位` : `${pax}`),
      c(D.staffName(r, p.zh), 'pii_value'),
      c(withCommas(total), 'other_amount'),
      c(withCommas(paid), 'other_amount'),
      owed === 0 && r.chance(0.5) ? c('—') : showHeader ? c(withCommas(owed), 'balance_labeled') : c(withCommas(owed), 'balance_unlabeled', { optional: true }),
      c(status),
    ]);
  }
  const rowH = Math.round(f * 2.2);
  table(p, cols, y, showHeader ? header : null, rows, f, rowH, { bottom: a.bottom - p.lh() - 16 });
  p.t(p.tr(`共 ${r.int(40, 400)} 筆　第 ${r.int(1, 5)}/${r.int(6, 20)} 頁`, `${r.int(40, 400)} results · page ${r.int(1, 5)} of ${r.int(6, 20)}`), a.x, a.bottom - p.lh(), f - 1, 'text');
  return p.scene('z13_group_booking_list', false);
};

// ---------------------------------------------------------------- 2. 旅客名單（可水平捲動）
const NOTES: ReadonlyArray<readonly [string, string, TruthKind]> = [
  ['—', '—', 'text'], ['—', '—', 'text'], ['素食', 'Vegetarian', 'text'], ['靠走道', 'Aisle seat', 'text'], ['蜜月', 'Honeymoon', 'text'],
  ['輪椅協助', 'Wheelchair assist', 'pii_value'], ['糖尿病', 'Diabetic', 'pii_value'], ['花生過敏', 'Peanut allergy', 'pii_value'],
  ['嬰兒提籃', 'Bassinet', 'text'], ['孕婦 28 週', 'Pregnant 28 wks', 'pii_value'], ['同房 #3', 'Share w/ #3', 'text'], ['不吃牛', 'No beef', 'text'],
  ['氣喘，隨身吸入器', 'Asthma, inhaler', 'pii_value'], ['生日 12/27 慶生', 'Birthday cake 27 Dec', 'pii_value'],
];
export const paxManifest: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop', 'desktop', 'tablet'], ['zh', 'mix', 'en']);
  const f = p.font;
  const a = deskChrome(p, p.tr('旅客名單', 'Passenger manifest'), { nav: false });
  const t = r.pick(D.TOURS);
  const [m, d] = D.md(r);
  const al = r.pick(D.AIRLINES);
  let y = a.y;
  let x = a.x;
  for (const s of [D.tourCode(r, t, m, d), p.zh ? t.zh : t.en, `${p.tr('出發', 'Dep.')} ${D.dateFmt(r, m, d, 0)}`, `${al.code} ${r.int(100, 899)} ${p.tr('桃園', 'TPE')} ${D.hm(r)}`]) {
    const b = p.t(s, x, y, f + 1, 'text', { maxW: a.w * 0.3 });
    x = (b ? b.rect.x + b.rect.w : x) + 22;
  }
  y += p.lh(f + 1) + 10;
  x = a.x;
  const lb = p.t(p.tr('領隊', 'Tour leader'), x, y, f, 'label');
  x = (lb ? lb.rect.x + lb.rect.w : x) + 10;
  const nb = p.t(D.staffName(r, p.zh), x, y, f, 'pii_value');
  x = (nb ? nb.rect.x + nb.rect.w : x) + 12;
  p.t(D.fakeMobile(r), x, y, f, 'phone');
  let bx = a.x + a.w;
  for (const s of [p.tr('送航空公司', 'Send to airline'), p.tr('列印', 'Print'), p.tr('匯出 Excel', 'Export')]) {
    const b = p.rt(s, bx, y, f, 'text');
    bx = (b ? b.rect.x : bx) - 22;
  }
  y += p.lh() + 16;
  const hscroll = r.chance(0.4);
  const ratios = [0.35, 0.9, 1.6, 0.5, 1.0, 1.1, 1.0, 1.15, 0.6, 1.4];
  const totalW = hscroll ? a.w * 1.4 : a.w;
  const sx = hscroll ? r.int(40, Math.round(a.w * 0.3)) : 0;
  const cols = columns(a.x - sx, totalW, ratios);
  const header = p.zh
    ? ['#', '中文姓名', '英文姓名（護照）', '性別', '出生日期', '護照號碼', '護照效期', '身分證字號', '房型', '備註']
    : ['#', 'Name', 'Passport name', 'Sex', 'Date of birth', 'Passport no.', 'Expiry', 'National ID', 'Room', 'Notes'];
  const rows: Cell[][] = [];
  const n = r.int(16, 40);
  for (let i = 0; i < n; i++) {
    const foreign = r.chance(0.1);
    const pp = foreign ? D.foreignPassport(r) : D.twPassport(r);
    const note = r.pick(NOTES);
    const male = r.chance(0.5);
    const tid = D.fakeTwId(r);
    rows.push([
      c(String(i + 1)),
      c(D.fakeName(r), 'pii_value'),
      c(D.passName(r, r.chance(0.6)), 'pii_value'),
      c(p.zh ? (male ? '男' : '女') : male ? 'M' : 'F'),
      c(D.fakeBirthday(r), 'pii_value'),
      c(r.chance(0.2) ? D.maskPassport(r, pp) : pp, 'id_number'),
      c(D.expiry(r)),
      foreign ? c('—') : c(r.chance(0.3) ? D.maskTwId(r, tid) : tid, 'id_number'),
      c(r.pick(['TWN', 'DBL', 'SGL', 'TRP', 'TWN'])),
      c(p.zh ? note[0] : note[1], note[2]),
    ]);
  }
  const rowH = Math.round(f * 2.1);
  const startRow = hscroll || r.chance(0.3) ? r.int(0, 8) : 0;
  table(p, cols, y, startRow === 0 || r.chance(0.5) ? header : null, rows.slice(startRow), f, rowH, { viewL: a.x, viewR: a.x + a.w, bottom: a.bottom - p.lh() - 12 });
  p.t(p.tr(`共 ${n} 位旅客（成人 ${n - 2}、兒童 2）`, `${n} passengers (${n - 2} adults, 2 children)`), a.x, a.bottom - p.lh(), f - 1, 'text');
  return p.scene('z13_pax_manifest', false);
};

// ---------------------------------------------------------------- 3. GDS / PNR 終端機
export const pnrTerminal: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop'], ['en', 'en', 'mix']);
  const f = r.pick([13, 14]);
  p.t(p.tr('開票終端 — Orbis GDS', 'Orbis GDS — Terminal'), 16, 10, 13, 'text');
  p.t('Area A', 260, 10, 13, 'text');
  p.t('Area B', 330, 10, 13, 'text');
  p.icon(p.W - 30, 8, 18);
  const al = r.pick(D.AIRLINES);
  const loc = D.pnr(r);
  const office = `TPE1A0${r.digits(3)}`;
  const npax = r.int(1, 4);
  const names = Array.from({ length: npax }, () => D.passName(r));
  const [m, d] = D.md(r);
  const mon = D.monAbbr(m);
  const dd = String(d).padStart(2, '0');
  const lines: Array<[string, TruthKind]> = [];
  lines.push([`RP/${office}/${office}            ${D.dateFmt(r, 12, 16, 2)}26/${r.digits(4)}Z   ${loc}`, 'text']);
  for (let i = 0; i < npax; i += 2) {
    const a1 = `  ${i + 1}.${names[i] ?? ''}`;
    const a2 = names[i + 1] !== undefined ? `   ${i + 2}.${names[i + 1]}` : '';
    lines.push([a1 + a2, 'pii_value']);
  }
  let k = npax + 1;
  const dest = r.pick(D.TOURS).dest;
  const fn = r.int(100, 899);
  lines.push([`${String(k++).padStart(3)}  ${al.code} ${fn} Y ${dd}${mon} ${r.int(1, 7)} TPE${dest} HK${npax}  ${D.hm(r).replace(':', '')} ${D.hm(r).replace(':', '')}  ${dd}${mon}  E  ${al.code}/${loc}`, 'text']);
  lines.push([`${String(k++).padStart(3)}  ${al.code} ${fn + 1} Y ${String(Math.min(28, d + 5)).padStart(2, '0')}${mon} ${r.int(1, 7)} ${dest}TPE HK${npax}  ${D.hm(r).replace(':', '')} ${D.hm(r).replace(':', '')}  E  ${al.code}/${loc}`, 'text']);
  const pool: Array<() => [string, TruthKind]> = [
    () => [`AP TPE ${D.fakeLandline(r)} ${r.pick(D.AGENCIES_EN).toUpperCase()} - A`, 'phone'],
    () => [`APM ${D.fakeMobile(r).replace(/\D/g, '')}/P1`, 'phone'],
    () => [`APE ${D.email(r).toUpperCase()}/P${r.int(1, npax)}`, 'email'],
    () => [`TK OK${dd}${mon}/${office}`, 'text'],
    () => [`TK TL${dd}${mon}/1200`, 'text'],
    () => {
      const nm = names[r.int(0, npax - 1)] ?? 'CHEN/YICHUN MS';
      const [sur, giv] = nm.split(' ')[0]?.split('/') ?? ['CHEN', 'YICHUN'];
      return [`SSR DOCS ${al.code} HK1 P/TWN/${D.twPassport(r)}/TWN/${D.birthDdMonYy(r)}/${r.pick(['M', 'F'])}/${D.expDdMonYy(r)}/${sur}/${giv}/P${r.int(1, npax)}`, 'id_number'];
    },
    () => [`SSR FQTV ${al.code} HK1 ${D.ffNo(r, al.code).replace(' ', '')}/P${r.int(1, npax)}`, 'account'],
    () => [`SSR VGML ${al.code} HK1/S${npax + 1}/P${r.int(1, npax)}`, 'text'],
    () => [`SSR WCHR ${al.code} HK1/S${npax + 1}/P${r.int(1, npax)}`, 'pii_value'],
    () => [`SSR CTCM ${al.code} HK1 886${r.digits(9)}/P1`, 'phone'],
    () => [`SSR CTCE ${al.code} HK1 ${D.email(r).toUpperCase().replace('@', '//')}/P1`, 'email'],
    () => [`FA PAX ${al.prefix}-${r.digits(10)}/ET${al.code}/TWD${D.price(r, 8000, 46000)}/${dd}${mon}26/${office}/S${npax + 1}-${npax + 2}/P${r.int(1, npax)}`, 'text'],
    () => [`FB PAX ${al.prefix}${r.digits(10)} TTP/ET OK ETICKET/S${npax + 1}-${npax + 2}`, 'text'],
    () => [`FP CC${r.pick(['VI', 'CA', 'JC'])}${D.testCard16(r)}/${String(r.int(1, 12)).padStart(2, '0')}${r.int(27, 31)}*CV/A${r.digits(6)}`, 'card'],
    () => [`FP CC${r.pick(['VI', 'CA'])}XXXXXXXXXXXX${r.digits(4)}/${String(r.int(1, 12)).padStart(2, '0')}${r.int(27, 31)}`, 'card'],
    () => [`FP CASH`, 'text'],
    () => [`RM PAX REQUEST ${r.pick(['AISLE', 'WINDOW'])} SEAT`, 'text'],
    () => [`RM P${r.int(1, npax)} ${r.pick(['KNEE SURGERY NOV NEEDS ASSIST', 'RECENT STROKE - MEDA CLEARED', 'BROKEN ARM IN CAST'])}`, 'pii_value'],
    () => [`RM TL MOBILE ${D.fakeMobile(r).replace(/\D/g, '')} GRP ${r.pick(D.TOURS).dest}`, 'phone'],
    () => [`OSI ${al.code} TCP${npax} GRP ${r.pick(D.AGENCIES_EN).split(' ')[0]?.toUpperCase() ?? 'GRP'}`, 'text'],
    () => [`OPW-${dd}${mon}:1900/1C7/${al.code} REQUIRES TICKET ON OR BEFORE ${dd}${mon}:1900`, 'text'],
  ];
  const nextra = r.int(7, 13);
  for (let i = 0; i < nextra; i++) {
    const [s, kd] = r.pick(pool)();
    lines.push([`${String(k++).padStart(3)} ${s}`, kd]);
  }
  let y = 40;
  const lh = Math.round(f * 1.2) + 5;
  for (const [s, kd] of lines) {
    p.t(s, 16, y, f, kd, { inline: kd !== 'text', maxW: p.W - 32 });
    y += lh;
  }
  // 運價（Area B 內容貼在下方）
  if (r.chance(0.6)) {
    y += 8;
    const fare = D.price(r, 8000, 46000);
    const tax = D.price(r, 900, 4200, 10);
    p.t('>FXP', 16, y, f, 'text');
    y += lh;
    p.t(`FARE  TWD ${fare}`, 16, y, f, 'other_amount');
    y += lh;
    p.t(`TAX   TWD ${tax}${r.pick(['YQ', 'TW', 'XT'])}`, 16, y, f, 'other_amount');
    y += lh;
    p.t(`TOTAL TWD ${fare + tax}`, 16, y, f, 'other_amount');
    y += lh;
  }
  y += 6;
  const cmd = r.int(0, 3);
  const nm = D.passName(r);
  const cmdLine: [string, TruthKind] = cmd === 0 ? [`>RT${loc}`, 'text'] : cmd === 1 ? [`>NM1${nm}`, 'pii_value'] : cmd === 2 ? [`>SRDOCS ${al.code} HK1-P-TWN-${D.twPassport(r)}-TWN-${D.birthDdMonYy(r)}-F-${D.expDdMonYy(r)}-${nm.split(' ')[0]?.replace('/', '-') ?? ''}/P1`, 'id_number'] : ['>TTP/RT', 'text'];
  p.t(cmdLine[0], 16, Math.min(y, p.H - 70), f, cmdLine[1], { inline: cmdLine[1] !== 'text', maxW: p.W - 32 });
  // 狀態列
  const sy = p.H - 26;
  let x = 16;
  const l1 = p.t('Agent', x, sy, 12, 'label');
  x = (l1 ? l1.rect.x + l1.rect.w : x) + 8;
  const v1 = p.t(D.staffUser(r), x, sy, 12, 'account');
  x = (v1 ? v1.rect.x + v1.rect.w : x) + 24;
  const o1 = p.t(`Office ${office}`, x, sy, 12, 'text');
  x = (o1 ? o1.rect.x + o1.rect.w : x) + 24;
  const q1 = p.t(`Q${r.int(0, 9)}/${r.int(0, 30)} items`, x, sy, 12, 'text');
  x = (q1 ? q1.rect.x + q1.rect.w : x) + 24;
  p.t(`${dd}${mon} ${D.hm(r)}`, x, sy, 12, 'text');
  return p.scene('z13_pnr_terminal', false, 0.05);
};

// ---------------------------------------------------------------- 4. 員工聊天
function chatMsg(r: Rng, zh: boolean): Seg[] {
  const nm = D.fakeName(r);
  const tpl = zh ? r.int(0, 13) : r.int(14, 25);
  switch (tpl) {
    case 0: return [[nm, 'pii_value'], ' 的護照號碼是 ', [D.twPassport(r), 'id_number'], '，麻煩幫我確認效期'];
    case 1: return ['司機 ', [D.fakeName(r), 'pii_value'], ' 電話 ', [D.fakeMobile(r), 'phone'], '，明早 7:30 飯店大廳集合'];
    case 2: return ['房間表已更新，', [nm, 'pii_value'], ' 改住單人房，房差 ', [D.ntd(r, D.price(r, 3000, 12000)), 'other_amount']];
    case 3: return ['旅客 ', [nm, 'pii_value'], ' 有', [r.pick(['花生過敏', '心臟病', '癲癇病史', '高血壓']), 'pii_value'], '，餐廳和車上請再提醒'];
    case 4: return [D.bookingNo(r), ' 尾款還差 ', [D.ntd(r, D.price(r, 5000, 80000)), 'balance_labeled'], '，週五前要收齊'];
    case 5: return ['PNR ', D.pnr(r), ' 已開票，票號 ', `${r.pick(D.AIRLINES).prefix}-${r.digits(10)}`];
    case 6: return ['驗證碼 ', [D.otp(r), 'password'], ' 幫我登一下航空公司代理人後台'];
    case 7: return ['退款帳號 ', [D.fakeBankAccount(r), 'account'], ' 戶名 ', [nm, 'pii_value']];
    case 8: return ['明天 ', D.hm(r), ' 桃園機場第二航廈 ', String(r.int(1, 12)), ' 號櫃台集合，記得帶團旗'];
    case 9: return [r.pick(['收到，謝謝', '好的', 'OK 我來處理', '已更新到系統', '晚點回覆你'])];
    case 10: return ['會員 ', [D.memberNo(r), 'account'], ' 要用點數折抵，系統顯示剩 ', [withCommas(r.int(500, 30000)), 'balance_labeled'], ' 點'];
    case 11: return [[nm, 'pii_value'], ' 媽媽說小朋友', [r.pick(['發燒 38.5 度', '腸胃炎上吐下瀉', '手骨折打石膏']), 'pii_value'], '，可能要延後一天'];
    case 12: return [r.pick(D.AIRLINES).code, ` ${r.int(100, 899)} 改到 `, D.hm(r), ' 起飛，已通知全團'];
    case 13: return ['新地址：', [D.fakeAddress(r), 'pii_value'], '，護照寄回這裡'];
    case 14: return ['Pax ', [D.passName(r), 'pii_value'], ' changed mobile to ', [D.fakeMobile(r), 'phone']];
    case 15: return ['Visa for ', [D.westName(r), 'pii_value'], ' approved, visa no. ', [D.visaNo(r), 'account']];
    case 16: return ['Coach plate is ', [D.plate(r), 'pii_value'], ', driver will wait at gate ', String(r.int(1, 9))];
    case 17: return ['Rooming list sent to ', r.pick(['Harbor Breeze', 'Sakura Garden', 'Grand Maple']), ', ', String(r.int(10, 30)), ' rooms'];
    case 18: return ['FF no. for ', [D.westName(r), 'pii_value'], ' is ', [D.ffNo(r, r.pick(D.AIRLINES).code), 'account']];
    case 19: return ['Please send the invoice to ', [D.email(r), 'email'], ' before Friday'];
    case 20: return [r.pick(['Thanks!', 'Noted.', 'On it', 'Done, updated in system', 'Will check with the hotel'])];
    case 21: return ['Card on file ends ', [D.cardLast4(r), 'card'], ', please charge the balance'];
    case 22: return ['Login code ', [D.otp(r), 'password'], ' for the shared ticketing account'];
    case 23: return ['Deposit ', [D.ntd(r, D.price(r, 10000, 60000)), 'other_amount'], ' received for ', D.bookingNo(r)];
    case 24: return [[D.westName(r), 'pii_value'], ' twisted her ankle at the temple, ', ['needs X-ray', 'pii_value']];
    default: return ['ID ', [D.fakeTwId(r), 'id_number'], ' was typed wrong on the insurance list'];
  }
}

export const staffChat: Builder = (r, id) => {
  const p = newPage(r, id, ['phone', 'phone', 'desktop', 'tablet'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const t = r.pick(D.TOURS);
  const [m, d] = D.md(r);
  const group = `${D.tourCode(r, t, m, d)} ${p.tr('團控群組', 'ops')}`;
  let left = 16;
  let top: number;
  let bottom: number;
  if (p.device === 'phone') {
    const a = phoneChrome(p, group);
    top = a.y;
    bottom = p.H - 70;
    p.t(p.tr('輸入訊息…', 'Message…'), 54, p.H - 44, f, 'placeholder');
    p.icon(16, p.H - 46, 22);
    p.icon(p.W - 40, p.H - 46, 22);
  } else {
    const a = deskChrome(p, p.tr('內部訊息', 'Team chat'), { nav: false });
    // 頻道列表
    let cy = a.y;
    const lw = Math.min(280, p.W * 0.26);
    for (let i = 0; i < r.int(5, 10); i++) {
      const tt = r.pick(D.TOURS);
      const [mm, ddd] = D.md(r);
      const dm = i > 0 && r.chance(0.3);
      const nb = p.t(i === 0 ? group : dm ? D.staffName(r, p.zh) : `${D.tourCode(r, tt, mm, ddd)} ${p.tr('團控', 'ops')}`, 20, cy, f, dm ? 'pii_value' : 'text', { maxW: lw - 60 });
      if (nb && r.chance(0.4)) p.t(String(r.int(1, 30)), lw - 30, cy, f - 2, 'text');
      cy += p.lh() + 4;
      cy = p.para(chatMsg(r, p.zh && (p.lang === 'zh' || r.chance(0.5))), 20, cy, f - 2, lw - 40, { maxLines: 1 });
      cy += 10;
      if (cy > a.bottom - 60) break;
    }
    left = lw + 24;
    p.t(group, left, a.y, f + 1, 'text');
    p.t(p.tr(`${r.int(4, 18)} 位成員`, `${r.int(4, 18)} members`), left, a.y + p.lh(f + 1) + 4, f - 2, 'text');
    top = a.y + p.lh(f + 1) + p.lh(f - 2) + 20;
    bottom = p.H - 70;
    p.t(p.tr('輸入訊息，Enter 送出', 'Type a message'), left + 10, p.H - 44, f, 'placeholder');
  }
  const areaW = p.W - left - 16;
  const bubbleW = Math.round(areaW * (p.device === 'phone' ? 0.7 : 0.55));
  let y = top;
  p.t(p.tr(r.pick(['今天', '昨天', '12月15日']), r.pick(['Today', 'Yesterday', 'Dec 15'])), left + areaW / 2 - 20, y, f - 3, 'text');
  y += p.lh(f - 3) + 10;
  const members = Array.from({ length: 4 }, () => D.staffName(r, p.zh));
  while (y < bottom - 60) {
    const mine = r.chance(0.35);
    const segs = chatMsg(r, p.lang === 'zh' ? true : p.lang === 'en' ? false : r.chance(0.5));
    const time = D.hm(r);
    if (mine) {
      const bx = left + areaW - bubbleW;
      p.t(time, bx - 46, y + 2, f - 4, 'text');
      y = p.para(segs, bx + 10, y, f, bubbleW - 20) + 12;
    } else {
      p.icon(left, y, 28);
      const who = r.pick(members);
      p.t(who, left + 38, y, f - 2, 'pii_value');
      p.t(time, left + 38 + textWidth(who, f - 2) + 10, y, f - 3, 'text');
      y += p.lh(f - 2) + 4;
      y = p.para(segs, left + 48, y, f, bubbleW - 20) + 12;
    }
  }
  return p.scene('z13_staff_chat', false);
};

// ---------------------------------------------------------------- 5. 鎖定畫面通知
type Noti = { app: string; title: Seg[]; body: Seg[] };
function notiPool(r: Rng, zh: boolean): Noti {
  const al = r.pick(D.AIRLINES);
  const k = r.int(0, 11);
  const nm = zh ? D.fakeName(r) : D.westName(r);
  switch (k) {
    case 0: return { app: zh ? '訊息' : 'Messages', title: [[D.fakeMobile(r), 'phone']], body: zh ? [`【${al.zh}代理人平台】驗證碼 `, [D.otp(r), 'password'], '，5 分鐘內有效，請勿提供他人。'] : [`${al.en} agent portal code `, [D.otp(r), 'password'], '. Expires in 5 min.'] };
    case 1: return { app: 'TourDesk', title: [zh ? '新訂單' : 'New booking'], body: zh ? [`${D.bookingNo(r)}：`, [nm, 'pii_value'], ` 等 ${r.int(2, 6)} 位 / ${r.pick(D.TOURS).zh}`] : [`${D.bookingNo(r)}: `, [nm, 'pii_value'], ` +${r.int(1, 5)} / ${r.pick(D.TOURS).en}`] };
    case 2: return { app: 'WorkChat', title: [[D.staffName(r, zh), 'pii_value']], body: zh ? ['司機新號碼 ', [D.fakeMobile(r), 'phone'], '，請轉給全團'] : ['New driver number ', [D.fakeMobile(r), 'phone']] };
    case 3: return { app: 'Mail', title: [[D.roleEmail(r), 'email']], body: zh ? ['簽證進度通知：', [nm, 'pii_value'], ' 的申請已送件'] : ['Visa status: application for ', [nm, 'pii_value'], ' submitted'] };
    case 4: return { app: zh ? '行事曆' : 'Calendar', title: [zh ? `${r.pick(D.TOURS).zh} 行前說明會` : 'Pre-departure briefing'], body: [`${D.hm(r)} – ${D.hm(r)}　${zh ? '3F 會議室 B' : 'Room 3B'}`] };
    case 5: return { app: 'TourDesk', title: [zh ? '護照即將到期' : 'Passport expiring'], body: zh ? ['旅客 ', [nm, 'pii_value'], ` 護照將於 ${D.expiry(r)} 到期，請通知換發`] : ['Passport of ', [nm, 'pii_value'], ` expires ${D.expiry(r)}`] };
    case 6: return { app: al.zh, title: [zh ? '開票完成' : 'Ticket issued'], body: [[D.passName(r), 'pii_value'], ` ${al.prefix}-${r.digits(10)} ${zh ? '已開立' : 'issued'}`] };
    case 7: return { app: 'TourDesk', title: [zh ? '護照資料已上傳' : 'Passport uploaded'], body: zh ? ['護照號碼 ', [D.twPassport(r), 'id_number'], ' 已由業務上傳'] : ['Passport no. ', [D.twPassport(r), 'id_number'], ' uploaded by sales'] };
    case 8: return { app: 'WorkChat', title: [[D.staffName(r, zh), 'pii_value']], body: zh ? ['客人 ', [nm, 'pii_value'], ' 說', ['頭暈想吐', 'pii_value'], '，我先帶去診所'] : [[nm, 'pii_value'], ' is ', ['feeling dizzy and nauseous', 'pii_value'], ', taking her to a clinic'] };
    case 9: return { app: zh ? '銀行' : 'Bank', title: [zh ? '入帳通知' : 'Incoming transfer'], body: zh ? ['虛擬帳號 ', [D.virtualAcct(r), 'account'], ` 入帳 NT$${withCommas(D.price(r, 10000, 90000))}`] : ['Virtual acct ', [D.virtualAcct(r), 'account'], ` received NT$${withCommas(D.price(r, 10000, 90000))}`] };
    case 10: return { app: 'TourDesk', title: [zh ? '登入提醒' : 'Sign-in alert'], body: zh ? ['帳號 ', [D.staffUser(r), 'account'], ' 於新裝置登入'] : ['Account ', [D.staffUser(r), 'account'], ' signed in on a new device'] };
    default: return { app: zh ? '天氣' : 'Weather', title: [zh ? '札幌 大雪特報' : 'Sapporo heavy snow'], body: [zh ? `明日 ${r.int(-12, -1)}°C，航班可能延誤` : `Tomorrow ${r.int(-12, -1)}°C, flights may be delayed`] };
  }
}

export const lockScreen: Builder = (r, id) => {
  const p = newPage(r, id, ['phone'], ['zh', 'zh', 'en', 'mix']);
  p.t(r.pick(['中華電信', 'Carrier', '遠傳']), 24, 12, 13, 'text');
  p.t(`${r.int(12, 99)}%`, p.W - 48, 12, 13, 'text');
  p.icon(p.W - 92, 13, 16, 12);
  p.icon(p.W / 2 - 9, 44, 18);
  const h = `${r.int(6, 23)}:${String(r.int(0, 59)).padStart(2, '0')}`;
  p.t(h, p.W / 2 - textWidth(h, 76) / 2, 90, 76, 'text');
  const m = r.int(1, 12);
  const d = r.int(1, 28);
  const date = p.zh ? `${m}月${d}日 星期${r.pick(['一', '二', '三', '四', '五', '六', '日'])}` : `${r.pick(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'])}, ${D.monAbbr(m)} ${d}`;
  p.t(date, p.W / 2 - textWidth(date, 18) / 2, 62, 18, 'text');
  let y = 200;
  const n = r.int(3, 6);
  const f = 14;
  for (let i = 0; i < n && y < p.H - 170; i++) {
    const nt = notiPool(r, p.lang === 'zh' ? true : p.lang === 'en' ? false : r.chance(0.5));
    const y0 = y + 12;
    p.icon(26, y0, 30);
    p.t(nt.app, 66, y0, 12, 'notification_meta', { optional: true, maxW: p.W - 160 });
    const tm = r.pick(p.zh ? ['現在', '2 分鐘前', '15 分鐘前', '1 小時前', D.hm(r)] : ['now', '2m ago', '15m ago', '1h ago', D.hm(r)]);
    p.rt(tm, p.W - 26, y0, 12, 'notification_meta', { optional: true });
    let yy = y0 + 18;
    yy = p.para(nt.title, 66, yy, f + 1, p.W - 66 - 26, { base: 'notification_text', maxLines: 1, lineGap: 2 });
    yy = p.para(nt.body, 66, yy, f, p.W - 66 - 26, { base: 'notification_text', maxLines: r.int(2, 4), lineGap: 2 });
    y = yy + 14;
  }
  if (r.chance(0.5) && y < p.H - 150) {
    const more = p.tr(`還有 ${r.int(2, 9)} 則通知`, `${r.int(2, 9)} more notifications`);
    p.t(more, p.W / 2 - textWidth(more, 13) / 2, y, 13, 'text');
  }
  p.icon(46, p.H - 92, 44);
  p.icon(p.W - 90, p.H - 92, 44);
  const sw = p.tr('向上滑動以打開', 'Swipe up to open');
  p.t(sw, p.W / 2 - textWidth(sw, 13) / 2, p.H - 34, 13, 'text');
  return p.scene('z13_lockscreen', false);
};

// ---------------------------------------------------------------- 6. 退費申請（個資填寫頁）
export const refundForm: Builder = (r, id) => {
  const p = newPage(r, id, ['desktop', 'tablet', 'tablet'], ['zh', 'zh', 'en', 'mix']);
  const f = p.font;
  const a = deskChrome(p, p.tr('退費申請', 'Refund request'), { nav: false });
  const t = r.pick(D.TOURS);
  const [m, d] = D.md(r);
  const bk = D.bookingNo(r);
  let y = a.y;
  p.t(p.tr(`訂單 › ${bk} › 退費申請`, `Bookings › ${bk} › Refund`), a.x, y, f - 1, 'text');
  y += p.lh() + 14;
  // 唯讀摘要
  const fee = D.price(r, 18000, 98000);
  const paid = r.pick([fee, 10000, 20000]);
  const refundable = Math.round((paid * r.pick([0.5, 0.7, 0.8, 0.9])) / 10) * 10;
  const half = a.w / 2;
  const sum: Array<[string, string, TruthKind]> = [
    [p.tr('團號', 'Tour code'), D.tourCode(r, t, m, d), 'text'],
    [p.tr('出發日', 'Departure'), D.dateFmt(r, m, d, 0), 'text'],
    [p.tr('團費', 'Tour price'), D.ntd(r, fee), 'other_amount'],
    [p.tr('已收金額', 'Received'), D.ntd(r, paid), 'other_amount'],
    [p.tr('可退金額', 'Refundable'), D.ntd(r, refundable), 'other_amount'],
    [p.tr('取消手續費', 'Cancellation fee'), D.ntd(r, paid - refundable), 'other_amount'],
  ];
  sum.forEach((s, i) => {
    const cx = a.x + (i % 3) * (a.w / 3);
    const cy = y + Math.floor(i / 3) * (p.lh() + 10);
    p.lv(s[0], s[1], cx, cy, f, s[2], { maxW: a.w / 3 - 110, valueX: cx + 96 });
  });
  y += 2 * (p.lh() + 10) + 16;
  const fields: Array<[string, () => string, boolean]> = [
    [p.tr('申請人姓名', 'Applicant name'), () => D.anyName(r, p.zh), false],
    [p.tr('身分證字號', 'National ID'), () => D.fakeTwId(r), false],
    [p.tr('與旅客關係', 'Relationship'), () => p.tr(r.pick(['本人', '配偶', '子女', '父母']), r.pick(['Self', 'Spouse', 'Child', 'Parent'])), true],
    [p.tr('聯絡電話', 'Phone'), () => D.fakeMobile(r), false],
    ['Email', () => D.email(r), true],
    [p.tr('退費原因', 'Reason'), () => p.tr(r.pick(['個人因素', '身體不適', '航班異動', '家中有事']), r.pick(['Personal', 'Illness', 'Flight change', 'Family matter'])), false],
    [p.tr('退費金額', 'Refund amount'), () => withCommas(refundable), false],
    [p.tr('退款方式', 'Refund method'), () => p.tr(r.pick(['原卡刷退', '匯款']), r.pick(['Card reversal', 'Bank transfer'])), false],
    [p.tr('銀行／分行', 'Bank / branch'), () => `${r.digits(3)} ${r.pick(['雲海商銀', '曙光銀行', '青松銀行'])} ${r.pick(['中山', '板橋', '西屯', '苓雅'])}${p.zh ? '分行' : ' Br.'}`, true],
    [p.tr('帳號', 'Account no.'), () => D.fakeBankAccount(r), true],
    [p.tr('戶名', 'Account holder'), () => D.fakeName(r), true],
  ];
  const colW = a.w / 2 - 20;
  const fh = p.lh() * 2 + 20;
  fields.forEach((fd, i) => {
    const fx = a.x + (i % 2) * (a.w / 2);
    const fy = y + Math.floor(i / 2) * fh;
    if (fy + fh > a.bottom - 140) return;
    p.t(fd[0], fx, fy, f - 1, 'label');
    const empty = fd[2] && r.chance(0.25);
    if (empty) p.t(p.tr('請輸入', 'Enter') + (p.zh ? fd[0] : ' ' + fd[0].toLowerCase()), fx + 10, fy + p.lh(f - 1) + 8, f, 'placeholder', { maxW: colW - 20 });
    else p.t(fd[1](), fx + 10, fy + p.lh(f - 1) + 8, f, 'input_value', { maxW: colW - 20 });
  });
  y += Math.ceil(fields.length / 2) * fh;
  if (y < a.bottom - 130) {
    p.t(p.tr('說明', 'Details'), a.x, y, f - 1, 'label');
    y += p.lh(f - 1) + 8;
    const nm = D.fakeName(r);
    const txt = p.zh
      ? r.pick([`旅客${nm}於 ${m}/${d} 前 ${r.int(3, 14)} 日因急性盲腸炎住院開刀，附診斷證明書，申請取消。`, `因家人${nm}過世需辦理後事，無法出團，申請全額退費並保留訂金轉團。`, `航班異動，客人要求改搭隔日班機，差額由公司吸收。`])
      : r.pick([`Traveller ${D.westName(r)} was hospitalised for a fractured hip; medical certificate attached.`, `Customer cannot travel due to a family emergency, requests refund to original card.`, `Flight retimed by airline; customer prefers the next-day departure.`]);
    const lines = splitLines(txt, f, a.w - 20);
    lines.slice(0, 3).forEach((ln, i) => {
      p.t(ln, a.x + 10, y + i * (p.lh() + 4), f, 'input_value', { fragment: lines.length > 1, maxW: a.w - 16 });
    });
    y += Math.min(3, lines.length) * (p.lh() + 4) + 14;
  }
  if (y < a.bottom - 60) {
    p.icon(a.x, y + 2, 14);
    p.t(p.tr('我已向旅客說明定型化契約退費規定', 'I have explained the refund policy to the customer'), a.x + 22, y, f - 1, 'text');
    y += p.lh() + 18;
  }
  let bx = a.x + a.w;
  for (const s of [p.tr('送出申請', 'Submit'), p.tr('儲存草稿', 'Save draft'), p.tr('取消', 'Cancel')]) {
    const b = p.rt(s, bx, Math.min(y, a.bottom - p.lh()), f, 'text');
    bx = (b ? b.rect.x : bx) - 28;
  }
  return p.scene('z13_refund_form', true);
};

/** 依寬度把一段文字拆成多行（不分辨值，用於整段同一類別的情況）。 */
export function splitLines(s: string, font: number, maxW: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const ch of s) {
    if (textWidth(cur + ch, font) > maxW && cur) {
      out.push(cur);
      cur = ch === ' ' ? '' : ch;
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

void Page;
