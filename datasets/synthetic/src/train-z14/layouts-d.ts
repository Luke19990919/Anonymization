/**
 * z14 版型 D：系統存取日誌、完工回報、技師人員檔案、工單詳情與處理紀錄、安裝前勘查、紙本服務單照片。
 */
import { type Rng, fakeLandline, fakeMobile, withCommas } from '../fake.js';
import type { Scene, TruthKind } from '../schema.js';
import {
  BRANDS, type Cell, DESKTOPS, DISTRICTS, type Ex, HEALTH_NOTES, ORGS, PHONES, Page, TABLETS, WORK_NOTES, cl, contractNo, custName,
  customerNo, desktopTop, email, empId, fault, hm, homeAddress, honor, imei, ipv4, kvList, letters, lv, md, roleEmail, wrap, model,
  money, ntd, para, partNo, phone, phoneStatus, pickLang, plate, product, quoteNo, serial, slot, staffName, status, table, ticketNo,
  unitNo, ymd,
} from './kit.js';

type Line = { t: string; k: TruthKind; ex?: Ex };
const ln = (t: string, k: TruthKind = 'text', inline = false): Line => (inline ? { t, k, ex: { inline: true } } : { t, k });

function uname(r: Rng): string {
  return `${r.pick(['ops', 'cs', 'disp', 'tech', 'mgr', 'acct'])}${r.pick(['_', '.'])}${r.pick(['liu', 'chen', 'wang', 'lin', 'hsu', 'tsai', 'wu'])}${r.digits(r.int(0, 2))}`;
}
function mac(r: Rng): string {
  const h = (): string => r.int(0, 255).toString(16).padStart(2, '0');
  return [h(), h(), h(), h(), h(), h()].join(r.pick([':', '-']));
}

// ---------- 25. 系統存取日誌 ----------
export function auditLog(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(DESKTOPS), pickLang(r, 0.3, 0.5));
  const y0 = desktopTop(p, `${r.pick(ORGS)}｜${p.L('稽核日誌', 'Audit log')}`, { search: 'user= / ip= / action=' });
  const W = p.W;
  p.put(p.L('篩選：近 24 小時', 'Filter: last 24h'), 24, y0 + 10, 13, 'text');
  p.put(p.L('匯出', 'Export'), W - 90, y0 + 10, 13, 'text');
  let y = y0 + 44;
  const raw = r.chance(0.55);
  const ts = (): string => `2026-12-${String(r.int(10, 16)).padStart(2, '0')} ${hm(r, 0, 23)}:${String(r.int(0, 59)).padStart(2, '0')}`;
  if (raw) {
    while (y + 18 < p.H - 6) {
      const k = r.int(0, 9);
      const t = ts();
      const line: Line =
        k === 0 ? ln(`${t} INFO  user=${uname(r)} ip=${ipv4(r)} VIEW customer ${customerNo(r)}`, 'account', true)
        : k === 1 ? ln(`${t} INFO  user=${uname(r)} SEARCH phone=${fakeMobile(r).replace(/[^0-9+]/g, '')}`, 'account', true)
        : k === 2 ? ln(`${t} WARN  user=${uname(r)} EXPORT tickets_202612.csv rows=${r.int(50, 9000)}`, 'account', true)
        : k === 3 ? ln(`${t} INFO  job=sync-erp status=ok rows=${r.int(10, 5000)} took=${r.int(80, 9000)}ms`)
        : k === 4 ? ln(`${t} INFO  ticket ${ticketNo(r)} ${r.pick(['NEW -> ASSIGNED', 'ASSIGNED -> EN_ROUTE', 'ON_SITE -> DONE'])}`)
        : k === 5 ? ln(`${t} ERROR sms-gateway timeout (retry ${r.int(1, 3)}/3)`)
        : k === 6 ? ln(`${t} DEBUG webhook secret=whsec_${letters(r, 4).toLowerCase()}${r.digits(6)}${letters(r, 3)}`, 'password', true)
        : k === 7 ? ln(`${t} INFO  device ${mac(r)} heartbeat fw=v${r.int(1, 4)}.${r.int(0, 9)}.${r.int(0, 20)}`, 'account', true)
        : k === 8 ? ln(`${t} INFO  tech ${empId(r)} clock-in branch=${r.pick(['TPE-02', 'TYN-01', 'TXG-03', 'KHH-01'])}`, 'account', true)
        : ln(`${t} INFO  quote ${quoteNo(r)} approved amount=${money(r, 500, 30000)}`);
      p.put(line.t, 24, y, 12, line.k, line.ex ?? {});
      y += 19;
    }
  } else {
    const header = r.chance(0.7);
    const rows: (Cell | null)[][] = [];
    for (let i = 0; i < 26; i++) {
      const a = r.int(0, 4);
      rows.push([
        cl(ts(), 'text'),
        a === 4 ? cl('system', 'text') : cl(uname(r), 'account'),
        a === 4 ? cl('—', 'text') : cl(ipv4(r), 'account'),
        cl(['VIEW', 'EXPORT', 'UPDATE', 'SEARCH', 'SYNC'][a] ?? 'VIEW', 'text'),
        a === 0 ? cl(customerNo(r), 'account') : a === 3 ? cl(`phone=${fakeMobile(r)}`, 'phone', { inline: true }) : cl(ticketNo(r), 'text'),
        cl(r.pick(['OK', '200', 'denied', 'OK']), 'text'),
      ]);
    }
    table(p, 24, y, [{ h: p.L('時間', 'Time'), w: 170 }, { h: p.L('使用者', 'User'), w: 140 }, { h: 'IP', w: 140 }, { h: p.L('動作', 'Action'), w: 100 }, { h: p.L('對象', 'Target'), w: 200 }, { h: p.L('結果', 'Result'), w: 90 }], rows, { f: 13, rowH: 30, header, maxY: p.H - 6 });
  }
  return p.scene('z14_audit_log', false);
}

// ---------- 26. 完工回報（手機） ----------
export function jobCompletion(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(PHONES), pickLang(r, 0.6, 0.15));
  const W = p.W;
  let y = phoneStatus(p);
  p.put(p.L('完工回報', 'Complete job'), 18, y + 8, 18, 'text');
  p.putR(ticketNo(r), W - 18, y + 12, 12, 'text');
  y += 46;
  p.put(p.L('施工內容', 'Work done'), 18, y, 13, 'label');
  y += 22;
  for (let i = 0; i < r.int(1, 2); i++) y = para(p, r.pick(WORK_NOTES), 18, y, 14, W - 36, 'text', {}, 20, 2);
  y += 8;
  p.put(p.L('使用零件', 'Parts used'), 18, y, 13, 'label');
  y += 22;
  let total = 0;
  for (let i = 0; i < r.int(0, 3); i++) {
    const u = money(r, 120, 6000, 10);
    const q = r.int(1, 2);
    total += u * q;
    p.cell(`${partNo(r)} × ${q}`, 18, y, 13, W - 140, 'text');
    p.putR(ntd(u * q, 'd'), W - 18, y, 13, 'other_amount');
    y += 22;
  }
  const labor = money(r, 500, 2500, 100);
  total += labor;
  p.put(p.L('工資', 'Labor'), 18, y, 13, 'text');
  p.putR(ntd(labor, 'd'), W - 18, y, 13, 'other_amount');
  y += 30;
  p.put(p.L('應收金額', 'Amount due'), 18, y + 4, 14, 'label');
  p.putR(ntd(total), W - 18, y, 22, 'other_amount');
  y += 40;
  const methods = [p.L('現金', 'Cash'), p.L('刷卡', 'Card'), p.L('轉帳', 'Transfer'), p.L('保固免收', 'Warranty')];
  const mw = Math.floor((W - 36) / methods.length);
  methods.forEach((m, i) => p.put(m, 18 + i * mw + 6, y, 13, 'text'));
  y += 36;
  p.put(p.L('客戶確認碼', 'Customer code'), 18, y, 13, 'label');
  y += 24;
  const mode = r.int(0, 3);
  if (mode === 0) {
    const code = r.digits(6);
    for (let i = 0; i < 6; i++) p.put(code[i] ?? '0', 24 + i * 44, y, 20, 'password');
  } else if (mode === 1) p.put(`${r.digits(3)} ${r.digits(3)}`, 24, y, 20, 'password');
  else if (mode === 2) p.put('●●●●●●', 24, y, 18, 'password');
  else p.put(p.L('請客戶提供簡訊中的 6 位數', 'Ask customer for 6-digit SMS code'), 24, y, 14, 'placeholder');
  y += 44;
  p.put(p.L('客戶簽名', 'Signature'), 18, y, 13, 'label');
  y += 70;
  if (y + 50 < p.H) {
    p.put(p.L('滿意度', 'Rating'), 18, y, 13, 'label');
    p.put(r.pick(['★★★★★', '★★★★☆', '★★★☆☆']), 90, y, 15, 'text');
    p.put(p.L('送出完工', 'Submit'), W / 2 - 34, Math.min(y + 40, p.H - 28), 16, 'text');
  }
  return p.scene('z14_job_completion', false);
}

// ---------- 27. 技師人員檔案（檢視頁） ----------
export function techProfile(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(DESKTOPS), pickLang(r, 0.5, 0.25));
  const y0 = desktopTop(p, `${r.pick(ORGS)}｜${p.L('技師管理', 'Technicians')}`);
  const W = p.W;
  const name = staffName(p);
  p.icon(24, y0 + 12, 56, 56);
  p.put(name, 96, y0 + 14, 22, 'pii_value');
  p.put(empId(r), 96, y0 + 46, 13, 'account');
  p.put(r.pick([p.L('資深技師', 'Senior tech'), p.L('安裝組長', 'Install lead'), p.L('外包技師', 'Contract tech')]), 220, y0 + 46, 13, 'text');
  p.put(r.pick([p.L('在職', 'Active'), p.L('休假中', 'On leave')]), 360, y0 + 46, 13, 'text');
  const colW = Math.floor((W - 72) / 2);
  let y = y0 + 96;
  const contractor = r.chance(0.4);
  const left: (readonly [string, Cell | null])[] = [
    [p.L('手機', 'Mobile'), cl(fakeMobile(r), 'phone')],
    [p.L('分機', 'Ext.'), cl(r.pick([`分機 ${r.int(100, 899)}`, `ext. ${r.digits(4)}`, `#${r.int(200, 899)}`]), 'phone')],
    [p.L('公司信箱', 'Work email'), cl(email(r), 'email')],
    [p.L('到職日', 'Start date'), cl(ymd(r).replace(/^202[56]/, String(r.int(2012, 2024))), 'text')],
    [p.L('證照', 'License'), cl(r.pick([p.L('冷凍空調裝修 乙級', 'HVAC Class B'), p.L('室內配線 丙級', 'Wiring Class C'), p.L('瓦斯器具裝修', 'Gas appliance')]), 'text')],
    [p.L('證號', 'License no.'), cl(`${r.digits(3)}-${r.digits(6)}`, 'account')],
    [p.L('門禁卡號', 'Access card'), r.chance(0.6) ? cl(r.digits(10), 'account') : cl('—', 'text')],
    [p.L('服務區域', 'Areas'), cl(`${r.pick(DISTRICTS)}、${r.pick(DISTRICTS)}`, 'text')],
    contractor ? [p.L('所屬廠商', 'Contractor'), cl(r.pick(['安順冷氣工程行', '北辰安裝隊', '永泰水電行']), 'text')] : [p.L('所屬站點', 'Branch'), cl(r.pick(['板橋站', '中壢站', '台中站', '高雄站']), 'text')],
    contractor ? [p.L('統一編號', 'Tax ID'), cl(r.digits(8), 'text')] : [p.L('薪轉帳戶', 'Payroll acct'), cl(`${r.digits(3)}-****-${r.digits(4)}`, 'account')],
    [p.L('底薪', 'Base salary'), cl(ntd(money(r, 32000, 52000, 500)), 'other_amount')],
  ];
  kvList(p, 24, y, 120, colW - 130, left, 14, 30);
  const x2 = 48 + colW;
  const right: (readonly [string, Cell | null])[] = [
    [p.L('車隊編號', 'Fleet no.'), cl(`${r.pick(['SV', 'VAN', 'FX'])}-${r.digits(4)}`, 'text')],
    [p.L('車牌', 'Plate'), cl(plate(r), 'pii_value')],
    [p.L('車機 ID', 'Telematics ID'), cl(`TM${r.digits(9)}`, 'account')],
    [p.L('PDA 資產編號', 'PDA asset'), cl(`PDA-${r.digits(4)}`, 'text')],
    ['IMEI', cl(imei(r), 'account')],
    [p.L('緊急聯絡人', 'Emergency contact'), cl(`${custName(p)}（${r.pick([p.L('配偶', 'spouse'), p.L('母親', 'mother'), p.L('兄', 'brother')])}）`, 'pii_value')],
    [p.L('聯絡電話', 'Contact phone'), cl(phone(r), 'phone')],
  ];
  y = kvList(p, x2, y, 130, colW - 140, right, 14, 30);
  y = Math.max(y, y0 + 96 + left.length * 30) + 20;
  p.put(p.L('本月出勤', 'This month'), 24, y, 15, 'text');
  y += 30;
  const stats = [p.L(`完工 ${r.int(20, 120)} 件`, `${r.int(20, 120)} jobs`), p.L(`二次到府 ${r.int(0, 9)}`, `Revisits ${r.int(0, 9)}`), p.L(`客訴 ${r.int(0, 3)}`, `Complaints ${r.int(0, 3)}`), p.L(`平均評分 4.${r.int(1, 9)}`, `Avg 4.${r.int(1, 9)}`)];
  stats.forEach((s, i) => p.put(s, 24 + i * 180, y, 13, 'text'));
  return p.scene('z14_tech_profile', false);
}

// ---------- 28. 工單詳情與處理紀錄 ----------
export function ticketTimeline(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(DESKTOPS), pickLang(r, 0.55, 0.2));
  const tk = ticketNo(r);
  const y0 = desktopTop(p, `${r.pick(ORGS)}｜${p.L('工單', 'Ticket')} ${tk}`);
  const W = p.W;
  p.put(tk, 24, y0 + 10, 20, 'text');
  p.put(status(p), 220, y0 + 14, 13, 'text');
  p.put(r.pick([p.L('優先：高', 'Priority: High'), p.L('優先：一般', 'Priority: Normal')]), 320, y0 + 14, 13, 'text');
  const lw = 420;
  const tech = staffName(p);
  const items: (readonly [string, Cell | null])[] = [
    [p.L('客戶', 'Customer'), cl(custName(p), 'pii_value')],
    [p.L('電話', 'Phone'), cl(phone(r), 'phone')],
    [p.L('地址', 'Address'), cl(homeAddress(r), 'pii_value')],
    [p.L('戶別', 'Unit'), r.chance(0.5) ? cl(unitNo(r), 'account') : cl('—', 'text')],
    [p.L('合約', 'Contract'), r.chance(0.4) ? cl(contractNo(r), 'account') : cl(p.L('無', 'None'), 'text')],
    [p.L('產品', 'Product'), cl(`${r.pick(BRANDS)} ${product(p)}`, 'text')],
    [p.L('型號', 'Model'), cl(model(r), 'text')],
    [p.L('序號', 'S/N'), cl(serial(r), 'account')],
    [p.L('故障', 'Issue'), cl(fault(p), 'text')],
    [p.L('預約', 'Booked'), cl(`${md(r)} ${slot(r)}`, 'text')],
    [p.L('技師', 'Technician'), cl(tech, 'pii_value')],
  ];
  kvList(p, 24, y0 + 54, 90, lw - 110, items, 13, 28);
  const tx = lw + 20;
  const tw = W - tx - 24;
  let y = y0 + 54;
  p.put(p.L('處理紀錄', 'Activity'), tx, y, 15, 'text');
  y += 30;
  while (y + 64 < p.H - 50) {
    const who = staffName(p);
    p.put(`${md(r)} ${hm(r)}`, tx, y, 12, 'text');
    p.cell(who, tx + 100, y, 12, 120, 'pii_value');
    y += 20;
    const k = r.int(0, 6);
    const line: Line =
      k === 0 ? ln(p.L(`已派工給 ${tech}`, `Assigned to ${tech}`), 'pii_value', true)
      : k === 1 ? ln(p.L(`客戶來電改期至 ${md(r)} ${r.pick(['上午', '下午', '晚上'])}`, `Customer rescheduled to ${md(r)}`))
      : k === 2 ? ln(p.L(`致電 ${phone(r)} 無人接聽，已傳簡訊`, `Called ${phone(r)}, no answer, SMS sent`), 'phone', true)
      : k === 3 ? ln(p.L(`技師回報：${r.pick(WORK_NOTES)}`, `Tech: ${r.pick(WORK_NOTES)}`))
      : k === 4 ? ln(p.L(`報價 ${quoteNo(r)} ${ntd(money(r, 800, 12000, 100))}，客戶同意`, `Quote ${quoteNo(r)} approved`))
      : k === 5 ? ln(p.L(`客戶表示：${r.pick(HEALTH_NOTES)}`, `Note: ${r.pick(HEALTH_NOTES)}`), 'pii_value', true)
      : ln(p.L(`已發送完工確認碼 ${r.digits(6)}`, `Completion code ${r.digits(6)} sent`), 'password', true);
    p.cell(line.t, tx + 12, y, 13, tw - 12, line.k, line.ex ?? {});
    y += 34;
  }
  p.put(p.L('新增內部備註…', 'Add internal note…'), tx, p.H - 40, 14, 'placeholder');
  return p.scene('z14_ticket_timeline', false);
}

// ---------- 29. 安裝前勘查（平板） ----------
export function installSurvey(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.pick(TABLETS), pickLang(r, 0.6, 0.15));
  const W = p.W;
  p.put(hm(r), 20, 10, 13, 'text');
  p.put(p.L('安裝前勘查', 'Pre-install survey'), 30, 44, 22, 'text');
  p.putR(`BK-${r.digits(7)}`, W - 30, 50, 14, 'text');
  let y = 90;
  p.cell(r.chance(0.5) ? honor(p) : custName(p), 30, y, 15, 200, 'pii_value');
  p.cell(homeAddress(r), 250, y, 14, W - 290, 'pii_value');
  y += 40;
  const half = Math.floor((W - 60) / 2);
  const facts: (readonly [string, Cell | null])[] = [
    [p.L('機種', 'Unit'), cl(`${r.pick(BRANDS)} ${model(r)}`, 'text')],
    [p.L('牆面材質', 'Wall'), cl(r.pick([p.L('紅磚', 'Brick'), 'RC', p.L('輕隔間', 'Drywall')]), 'text')],
    [p.L('室內外機距離', 'Indoor–outdoor'), cl(`${r.int(2, 14)}.${r.int(0, 9)} m`, 'text')],
    [p.L('銅管長度', 'Pipe length'), cl(`${r.int(3, 15)} m`, 'text')],
    [p.L('排水', 'Drain'), cl(r.pick([p.L('自然排水', 'Gravity'), p.L('需排水泵', 'Pump needed')]), 'text')],
    [p.L('電源', 'Power'), cl(r.pick([p.L('220V 專用迴路', '220V dedicated'), p.L('需新拉線', 'New circuit')]), 'text')],
    [p.L('室外機位置', 'Outdoor unit'), cl(r.pick([p.L('陽台', 'Balcony'), p.L('屋頂', 'Roof'), p.L('外牆吊架', 'Wall bracket')]), 'text')],
    [p.L('高空作業', 'Work at height'), cl(r.pick([p.L('是', 'Yes'), p.L('否', 'No')]), 'text')],
    [p.L('預計工時', 'Est. hours'), cl(`${r.int(2, 6)} h`, 'text')],
    [p.L('預計施工日', 'Planned date'), cl(ymd(r), 'text')],
  ];
  kvList(p, 30, y, 130, half - 140, facts.slice(0, 5), 14, 30);
  kvList(p, 30 + half, y, 130, half - 140, facts.slice(5), 14, 30);
  y += 5 * 30 + 20;
  p.put(p.L('加價項目', 'Extras'), 30, y, 15, 'text');
  y += 30;
  const rows: Cell[][] = [];
  let sum = 0;
  const ex = [p.L('銅管加長（每米）', 'Extra pipe (per m)'), p.L('室外機吊架', 'Bracket'), p.L('排水泵', 'Drain pump'), p.L('高空作業費', 'Height fee'), p.L('舊機拆除', 'Old unit removal'), p.L('專用迴路', 'Dedicated circuit')];
  for (let i = 0; i < r.int(1, 5); i++) {
    const q = r.int(1, 4);
    const u = money(r, 300, 3500, 50);
    sum += q * u;
    rows.push([cl(ex[i] ?? 'Item', 'text'), cl(String(q), 'text'), cl(withCommas(u), 'other_amount'), cl(withCommas(q * u), 'other_amount')]);
  }
  y = table(p, 30, y, [{ h: p.L('項目', 'Item'), w: Math.round((W - 60) * 0.45) }, { h: p.L('數量', 'Qty'), w: 80 }, { h: p.L('單價', 'Unit'), w: 120 }, { h: p.L('小計', 'Amount'), w: 120 }], rows, { f: 14, rowH: 30, header: true });
  y += 6;
  lv(p, p.L('加價合計', 'Extras total'), cl(ntd(sum), 'other_amount'), 30, y, 14, 14, 16);
  y += 40;
  for (let i = 1; i <= 3 && y + 30 < p.H - 60; i++) {
    p.put(p.L(`照片 ${i}`, `Photo ${i}`), 30 + (i - 1) * 180, y, 13, 'text');
  }
  y += 40;
  if (y + 30 < p.H) {
    lv(p, p.L('勘查人員', 'Surveyor'), cl(staffName(p), 'pii_value'), 30, y, 13, 12, 14);
    p.put(p.L('客戶確認', 'Customer OK'), 30 + half, y, 13, 'label');
  }
  return p.scene('z14_install_survey', false);
}

// ---------- 30. 紙本服務單照片 ----------
export function paperWorksheet(r: Rng, id: string): Scene {
  const p = new Page(r, id, r.chance(0.5) ? r.pick(PHONES) : r.pick(TABLETS), pickLang(r, 0.85, 0.0));
  const W = p.W;
  const s = W < 500 ? 13 : 16;
  const lh = Math.round(s * 1.9);
  const mx = W < 500 ? 16 : 50;
  let y = W < 500 ? 70 : 60;
  const org = r.pick(ORGS);
  p.put(org, mx, y, s + 4, 'text');
  y += lh + 4;
  p.put(p.L('維修服務單', 'Service slip'), mx, y, s + 2, 'text');
  p.putR(`No. ${r.digits(6)}`, W - mx, y, s, 'text');
  y += lh;
  p.put(`${p.L('日期', 'Date')}：${ymd(r)}`, mx, y, s, 'text');
  y += lh;
  const mw = W - mx * 2;
  const rows: Line[] = [
    ln(`${p.L('客戶姓名', 'Name')}：${custName(p)}`, 'pii_value', true),
    ln(`${p.L('電話', 'Tel')}：${phone(r)}`, 'phone', true),
  ];
  for (const l of rows) {
    p.cell(l.t, mx, y, s, mw, l.k, l.ex ?? {});
    y += lh;
  }
  const addrLines = wrap(`${p.L('地址', 'Addr')}：${homeAddress(r)}`, s, mw).slice(0, 2);
  addrLines.forEach((t, i) => {
    const ex: Ex = addrLines.length > 1 ? (i === 0 ? { inline: true, fragment: true } : { fragment: true }) : { inline: true };
    p.put(t, mx, y, s, 'pii_value', ex);
    y += lh;
  });
  const more: Line[] = [
    ln(`${p.L('品牌／機型', 'Model')}：${r.pick(BRANDS)} ${model(r)}`),
    ln(`${p.L('序號', 'S/N')}：${serial(r)}`, 'account', true),
    ln(`${p.L('故障情形', 'Issue')}：${fault(p)}`),
    ln(`${p.L('處理情形', 'Work')}：${r.pick(WORK_NOTES)}`),
  ];
  for (const l of more) {
    p.cell(l.t, mx, y, s, mw, l.k, l.ex ?? {});
    y += lh;
  }
  p.put(`${p.L('收費', 'Charge')}：${ntd(money(r, 300, 9000))}`, mx, y, s, 'other_amount');
  y += lh;
  p.put(`${p.L('技師', 'Tech')}：${staffName(p)}`, mx, y, s, 'pii_value', { inline: true });
  y += lh;
  p.put(`${p.L('客戶簽名', 'Signature')}：`, mx, y, s, 'label');
  y += lh + 10;
  if (y + 3 * lh < p.H) {
    p.put(`${org.split(' ')[0] ?? org} ${p.L('服務專線', 'Hotline')} 0800-${r.digits(3)}-${r.digits(3)}`, mx, y, s - 2, 'text');
    y += lh;
    p.put(fakeLandline(r), mx, y, s - 2, 'phone');
    y += lh;
    if (r.chance(0.5)) p.put(roleEmail(r), mx, y, s - 2, 'email', { optional: true });
  }
  return p.scene('z14_paper_worksheet', false);
}

export const LAYOUTS_D: Record<string, (r: Rng, id: string) => Scene> = {
  z14_audit_log: auditLog,
  z14_job_completion: jobCompletion,
  z14_tech_profile: techProfile,
  z14_ticket_timeline: ticketTimeline,
  z14_install_survey: installSurvey,
  z14_paper_worksheet: paperWorksheet,
};
