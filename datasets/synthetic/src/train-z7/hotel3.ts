/** 旅宿櫃台（三）：證件掃描結果（含 MRZ）、退房結帳（押金、退款、企業帳戶） */
import type { LayoutDef } from './generate.js';
import type { TruthKind } from '../schema.js';
import { Page, T, V, kv } from './core.js';
import { desktopShell, tabletBar, MENU_HOTEL } from './shell.js';
import { HOTELS, SYS_HOTEL, EN_FIRST, EN_LAST, pad2, roomNo, guestName, cardMasked, email, date, money, fakeName, fakeTwId } from './data.js';
import { fakeAddress, withCommas } from '../fake.js';

function hotelName(p: Page): string {
  const h = p.r.pick(HOTELS);
  return p.lang === 'en' ? h[0] : p.lang === 'zh' ? h[1] : `${h[0]} ${h[1]}`;
}

/** MRZ 檢查碼（7-3-1 權重） */
function mrzCheck(s: string): string {
  const w = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i] as string;
    const v = ch === '<' ? 0 : /[0-9]/.test(ch) ? Number(ch) : ch.charCodeAt(0) - 55;
    sum += v * (w[i % 3] as number);
  }
  return String(sum % 10);
}

const MRZ_COUNTRIES: [string, string, string][] = [['JPN', '日本', 'Japan'], ['KOR', '韓國', 'Korea'], ['USA', '美國', 'USA'], ['DEU', '德國', 'Germany'], ['SGP', '新加坡', 'Singapore'], ['VNM', '越南', 'Vietnam']];

// ---------------------------------------------------------------- 證件掃描結果
function idScan(p: Page): void {
  const r = p.r;
  const a = p.device === 'desktop' ? desktopShell(p, r.pick(SYS_HOTEL), MENU_HOTEL, 2, p.t('入住 · 證件掃描', 'Check-in · ID scan')) : tabletBar(p, hotelName(p), p.t('證件掃描', 'ID scan'));
  const imgW = Math.min(460, Math.floor(a.w * 0.42));
  let y = a.y;
  p.put(p.t('掃描影像', 'Scanned image'), a.x, y, 13, 'label');
  p.put(p.t(`辨識信心 ${r.int(86, 99)}.${r.int(0, 9)}%`, `Confidence ${r.int(86, 99)}.${r.int(0, 9)}%`), a.x, y + Math.round(imgW * 0.7) + 30, 12, 'text');
  const x = a.x + imgW + 40;
  const w = a.w - imgW - 40;
  const lw = p.zh ? 96 : 130;
  const passportMode = r.chance(0.65);
  p.put(passportMode ? p.t('護照資料', 'Passport data') : p.t('國民身分證', 'National ID card'), x, y, 16, 'text');
  y += 38;
  if (passportMode) {
    const [code, czh, cen] = r.pick(MRZ_COUNTRIES);
    const sur = r.pick(EN_LAST).toUpperCase();
    const given = r.pick(EN_FIRST).toUpperCase();
    const yy = r.int(55, 99);
    const dob = `${yy}${pad2(r.int(1, 12))}${pad2(r.int(1, 28))}`;
    const sex = r.pick(['F', 'M']);
    const exp = `${r.int(27, 35)}${pad2(r.int(1, 12))}${pad2(r.int(1, 28))}`;
    const num = `${r.pick(['TK', 'TR', 'M', 'X', 'C'])}${r.digits(7)}`.slice(0, 9);
    const rows: [string, string, TruthKind][] = [
      [p.t('類型', 'Type'), 'P', 'text'],
      [p.t('簽發國', 'Issuing state'), code, 'pii_value'],
      [p.t('姓', 'Surname'), sur, 'pii_value'],
      [p.t('名', 'Given names'), given, 'pii_value'],
      [p.t('國籍', 'Nationality'), p.zh ? czh : cen, 'pii_value'],
      [p.t('出生日期', 'Date of birth'), `19${dob.slice(0, 2)}-${dob.slice(2, 4)}-${dob.slice(4)}`, 'pii_value'],
      [p.t('性別', 'Sex'), sex, 'pii_value'],
      [p.t('護照號碼', 'Passport no.'), num, 'id_number'],
      [p.t('效期', 'Expiry'), `20${exp.slice(0, 2)}-${exp.slice(2, 4)}-${exp.slice(4)}`, 'text'],
    ];
    for (const [l, v, k] of rows) y = kv(p, x, y, lw, w - lw, l, v, k, 14, 30);
    y += 12;
    p.put('MRZ', x, y, 12, 'label');
    y += 22;
    const l1 = `P<${code}${sur}<<${given}`.padEnd(44, '<');
    const n9 = num.padEnd(9, '<');
    const body = `${n9}${mrzCheck(n9)}${code}${dob}${mrzCheck(dob)}${sex}${exp}${mrzCheck(exp)}${'<'.repeat(14)}0`;
    const l2 = body + mrzCheck(body.slice(0, 10) + body.slice(13, 20) + body.slice(21, 43));
    // MRZ 第一行只有姓名 → pii_value；第二行含護照號碼 → id_number（格式型優先）
    p.put(l1, x, y, 13, 'pii_value', { maxW: w });
    p.put(l2, x, y + 24, 13, 'id_number', { maxW: w });
    y += 64;
  } else {
    const rows: [string, string, TruthKind][] = [
      [p.t('姓名', 'Name'), fakeName(r), 'pii_value'],
      [p.t('出生', 'Born'), `民國${r.int(45, 94)}年${r.int(1, 12)}月${r.int(1, 28)}日`, 'pii_value'],
      [p.t('性別', 'Sex'), p.t(r.pick(['男', '女']), r.pick(['M', 'F'])), 'pii_value'],
      [p.t('統一編號', 'ID no.'), fakeTwId(r), 'id_number'],
      [p.t('發證日期', 'Issued'), `民國${r.int(100, 114)}年${r.int(1, 12)}月${r.int(1, 28)}日`, 'text'],
      [p.t('父', 'Father'), fakeName(r), 'pii_value'],
      [p.t('母', 'Mother'), fakeName(r), 'pii_value'],
      [p.t('出生地', 'Birthplace'), r.pick(['臺北市', '臺中市', '高雄市', '花蓮縣', '澎湖縣']), 'pii_value'],
    ];
    for (const [l, v, k] of rows) y = kv(p, x, y, lw, w - lw, l, v, k, 14, 30);
    p.put(p.t('住址', 'Address'), x, y, 13, 'label');
    y = p.para([V(fakeAddress(r), 'pii_value')], x + lw, y, 14, Math.min(260, w - lw), { as: 'pii_value', lineH: 20 }) + 10;
  }
  if (r.chance(0.5)) {
    y = p.sent([T(p.tc('與訂房姓名比對：', 'Matches booking name: ')), V(guestName(r, 1), 'pii_value'), T(' ✓')], x, y, 13, w) + 6;
  }
  const by = Math.min(Math.max(y + 20, a.y + a.h - 60), a.y + a.h - 24);
  p.put(p.t('重新掃描', 'Rescan'), x, by, 14, 'text');
  p.putR(p.t('套用到登記卡', 'Apply to registration'), x + w, by, 14, 'text');
}

// ---------------------------------------------------------------- 退房結帳
function checkoutSettlement(p: Page): void {
  const r = p.r;
  const a = p.device === 'desktop' ? desktopShell(p, r.pick(SYS_HOTEL), MENU_HOTEL, 5, p.t('退房結帳', 'Check-out')) : tabletBar(p, hotelName(p), p.t('退房結帳', 'Check-out'));
  const w = Math.min(a.w, 760);
  const x = a.x;
  let y = a.y;
  const room = roomNo(r);
  p.put(`${p.t('房', 'Room')} ${room}`, x, y, 20, 'text');
  p.put(guestName(r, 0), x + 140, y + 2, 18, 'pii_value', { maxW: w - 160 });
  y += 36;
  const d0 = r.int(1, 24);
  const n = r.int(1, 4);
  p.put(`${date(r, 0, 12, d0)} – ${date(r, 0, 12, d0 + n)} · ${p.t(`${n} 晚`, `${n} night${n > 1 ? 's' : ''}`)}`, x, y, 13, 'text');
  y += 40;
  const lw = 220;
  const vx = x + w - 20;
  const line = (label: string, v: string, k: TruthKind, big = false): void => {
    p.put(label, x, y, 14, 'label', { maxW: lw });
    p.putR(v, vx, y - (big ? 4 : 0), big ? 22 : 15, k);
    y += big ? 44 : 32;
  };
  const charges = r.int(30, 200) * 100;
  const deposit = r.pick([2000, 3000, 5000]);
  const used = Math.min(deposit, r.int(0, 30) * 100);
  const corp = r.chance(0.35);
  line(p.t('消費合計', 'Total charges'), withCommas(charges), 'other_amount');
  const paid = r.chance(0.3) ? Math.round(charges * r.pick([0.5, 1])) : 0;
  line(p.t('已付', 'Paid'), withCommas(paid), 'other_amount');
  line(p.t('押金（預授權）', 'Deposit (pre-auth)'), withCommas(deposit), 'other_amount');
  line(p.t('押金扣抵', 'Deposit applied'), withCommas(used), 'other_amount');
  line(p.t('押金餘額', 'Deposit balance'), money(p, deposit - used), 'balance_labeled');
  line(p.t('退還押金', 'Deposit refund'), money(p, deposit - used), 'other_amount');
  y += 6;
  line(p.t('應收金額', 'Amount due'), money(p, Math.max(0, charges - paid - used)), 'other_amount', true);
  y += 4;
  if (corp) {
    const co = r.pick(['星禾科技', 'Northwind Trading', '晨曦設計', '藍鯨物流']);
    if (r.chance(0.5)) {
      p.put(`${p.t('企業帳戶', 'Business account')} · ${co}`, x, y, 14, 'text');
      p.putR(money(p, r.int(10, 400) * 1000), vx, y - 4, 22, 'balance_unlabeled');
    } else {
      p.put(`${p.t('企業預付餘額', 'Prepaid balance')} · ${co}`, x, y, 14, 'label');
      p.putR(money(p, r.int(10, 400) * 1000), vx, y - 4, 22, 'balance_labeled');
    }
    y += 48;
  }
  p.put(p.t('付款方式', 'Pay with'), x, y, 13, 'label');
  y += 26;
  const pm = r.int(0, 2);
  if (pm === 0) {
    y = p.sent([T(p.tc('信用卡 ', 'Card ')), V(cardMasked(r), 'card'), T(p.tc(`  授權碼 ${r.digits(6)}`, `  auth ${r.digits(6)}`))], x + 10, y, 14, w) + 6;
  } else if (pm === 1) {
    p.put(p.t('現金', 'Cash'), x + 10, y, 14, 'text');
    y += 30;
  } else {
    p.put(p.t('掛帳至企業月結', 'Charge to city ledger'), x + 10, y, 14, 'text');
    y += 30;
  }
  y += 8;
  p.put(p.t('電子發票', 'e-Invoice'), x, y, 13, 'label');
  y += 26;
  const inv = r.int(0, 2);
  if (inv === 0) y = p.sent([T(p.tc('寄送至 ', 'Send to ')), V(email(r), 'email')], x + 10, y, 14, w) + 6;
  else if (inv === 1) y = p.sent([T(p.tc('手機條碼 ', 'Mobile barcode ')), V(`/${String.fromCharCode(65 + r.int(0, 25))}${r.digits(3)}${String.fromCharCode(65 + r.int(0, 25))}${r.int(0, 9)}${String.fromCharCode(65 + r.int(0, 25))}`, 'account')], x + 10, y, 14, w) + 6;
  else y = p.sent([T(p.tc(`統一編號 ${r.digits(8)}`, `Tax ID ${r.digits(8)}`))], x + 10, y, 14, w) + 6;
  const by = Math.min(a.y + a.h - 30, y + 30);
  p.put(p.t('列印收據', 'Print receipt'), x, by, 15, 'text');
  p.putR(p.t('完成退房', 'Complete check-out'), vx, by, 15, 'text');
}

export const HOTEL3_LAYOUTS: LayoutDef[] = [
  { name: 'z7_id_scan_result', devices: ['desktop', 'tablet'], build: idScan },
  { name: 'z7_checkout_settlement', devices: ['desktop', 'tablet'], build: checkoutSettlement },
];
