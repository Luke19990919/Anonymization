import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES, vinStandalone } from '../src/policy/text.js';

// 第八輪回歸測試（指引 v3.5，ADR-014 §15，§O；PM 2026-12-16）：只斷言遮或不遮，不限定理由。
// 值都是合成的，只模仿類別，不照抄資料集的字串。QA mislabel 第 2 頁、帳號密集頁的形式都放進來：
// 同框、左邊分開的框、冒號黏字、OCR 吃掉空白（黏字）、合成一框、欄頭。
// 框高和字級照網頁的情況：det 框高 h（20／24／28），fontPx = h ÷ k（k = 1 是 v7 網頁，k = 1.5 約是校準後的值）。

let n = 0;
const charW = (c: string, f: number) => (c.charCodeAt(0) > 255 ? f : f * 0.58);
/** h：det 框高；k：fontPx = h ÷ k。 */
const bx = (text: string, x: number, y: number, h = 20, k = 1.5): TextBox => {
  const f = h / k;
  return { id: `r8-${n++}`, text, rect: { x, y, w: Math.max(12, [...text].reduce((a, c) => a + charW(c, f), 0)), h }, confidence: 0.9, fontPx: f };
};
const ctx = { frameWidth: 1920, frameHeight: 1080, dpiScale: 1 };
const decisionOf = (boxes: TextBox[], text: string) => {
  const t = boxes.find((b) => b.text === text);
  if (!t) throw new Error(`no box ${text}`);
  const d = explain(boxes, ctx).decisions.find((x) => x.boxId === t.id);
  if (!d) throw new Error(`no decision ${text}`);
  return d;
};
const actionOf = (boxes: TextBox[], text: string): string => decisionOf(boxes, text).action;
/** 一張表：欄頭列＋每列的格子，列距 dy。 */
const table = (headers: string[], rows: string[][], xs: number[], y0 = 80, dy = 30, h = 20, k = 1.5): TextBox[] => [
  ...headers.map((t, c) => bx(t, xs[c] as number, y0, h, k)),
  ...rows.flatMap((r, j) => r.map((v, c) => bx(v, xs[c] as number, y0 + dy * (j + 1), h, k))),
];
const page = (...boxes: TextBox[]): TextBox[] => [bx('車主服務後台', 40, 20, 26), ...boxes];
const GEOM: Array<[number, number]> = [20, 24, 28].flatMap((h) => [1, 1.5].map((k) => [h, k] as [number, number]));

describe('第八輪 Vn：車輛識別碼、車身／車架號碼、引擎號碼（v3.5 第 1 條）', () => {
  it.each(GEOM)('同框、冒號黏字、黏字、合成一框（h %i，k %s）', (h, k) => {
    for (const t of ['VIN 1HGCM82633A004352', 'VIN:1HGCM82633A004352', 'VIN1HGCM82633A004352', 'VIN No. 5YJ3E1EA7KF317562', 'VIN No.:5YJ3E1EA7KF317562',
      'VINNo.:5YJ3E1EA7KF317562', '車身號碼 JTDKB20U793512047', '車身號碼JTDKB20U793512047', '車身號碼：M82633A004352', '車架號碼:WVWZZZ1KZ6W041785',
      'VIN JTDKB20U793512047 召回', 'VINJTDKB20U793512047召回', '引擎號碼 K24A2-7319044', 'VIN 1HGCM82633AOO4352']) {
      expect(actionOf(page(bx(t, 40, 80, h, k)), t), `${t} h${h} k${k}`).toBe('mask');
    }
  });
  it.each(GEOM)('左邊分開的標籤（h %i，k %s）', (h, k) => {
    for (const [lab, v] of [['VIN', '1HGCM82633A004352'], ['車身號碼', 'JTDKB20U793512047'], ['車架號碼', 'WVWZZZ1KZ6W041785'], ['VIN No.', '5YJ3E1EA7KF317562']]) {
      const p = page(bx(lab as string, 40, 80, h, k), bx(v as string, 160, 80, h, k));
      expect(actionOf(p, v as string), `${lab} ${v} h${h} k${k}`).toBe('mask');
    }
  });
  it.each(GEOM)('欄頭 VIN／車身號碼：完整 17 碼、OCR 讀錯、水平捲動後的後段（h %i，k %s）', (h, k) => {
    const full = ['1HGCM82633A004352', 'WVWZZZ1KZ6W041785', '1HGCM82633AOO4352', 'KMHD84LF5JU613382', 'ZFA31200000594716'];
    const tail = ['…793512047', 'Z1KZ6W041785', '…KF317562', 'D84LF5JU613382', '…4M000001'];
    const p = table(['會員', '課程', 'VIN', '車身號碼', '狀態'], full.map((v, j) => ['王小明', '飛輪', v, tail[j] as string, '已報到']), [40, 260, 420, 700, 980], 80, 30, h, k);
    for (const v of [...full, ...tail]) expect(actionOf(p, v), `${v} h${h} k${k}`).toBe('mask');
  });
  it('不遮：只有線索詞、Vinyl、太短的值', () => {
    for (const t of ['VIN', 'VIN 查詢', 'Vinyl 12', 'VIN CHECK', '車身號碼 ABC', 'VIN 2026-11-13']) expect(actionOf(page(bx(t, 40, 80)), t), t).toBe('keep');
  });
});

describe('第八輪 Mb：只寫「會員／Member」的標籤（z11 類的會員編號）', () => {
  it.each(GEOM)('同框、冒號黏字、黏字、合成一框、句中（h %i，k %s）', (h, k) => {
    for (const t of ['會員 SB-318-2056 取消 19:30', '會員SB-318-2056取消19:30', '會員:LF2304718', '會員LF2304718', '會員 LF2304718', 'Host member BB204871 Guest pass',
      'Host member BB204871Guest pass', 'HostmemberBB204871Guestpass', 'Member: DR07-51842', '主會員 KL3390125']) {
      expect(actionOf(page(bx(t, 40, 80, h, k)), t), `${t} h${h} k${k}`).toBe('mask');
    }
  });
  it.each(GEOM)('左邊分開的標籤、欄頭（h %i，k %s）', (h, k) => {
    const p = page(bx('會員', 40, 80, h, k), bx('LF2304718', 160, 80, h, k));
    expect(actionOf(p, 'LF2304718')).toBe('mask');
    const vals = ['SB-561-0382', 'IP39204817', 'DR11-84025', 'PF-115983', 'S8-318-2056'];
    const tb = table(['Member', '課程', '狀態'], vals.map((v) => [v, '飛輪', '已報到']), [40, 260, 420], 80, 30, h, k);
    for (const v of vals) expect(actionOf(tb, v), `${v} h${h} k${k}`).toBe('mask');
  });
  it('不遮：人數、會員中心、加入會員、Member since、Membership 方案', () => {
    for (const t of ['會員 3 人', '會員中心', '加入會員', 'Member since 2019', 'Membership Gold', '會員專區', '會員 VIP']) expect(actionOf(page(bx(t, 40, 80)), t), t).toBe('keep');
  });
  it('第七輪已遮的不退步：會員編號／Member No. 的 7 種格式、CHECKIN member=', () => {
    const vals = ['IP20481736', 'PF-482913', 'LF2304718', 'SB-318-2056', 'BB204871', 'DR07-51842', 'KL3390125', 'S8-318-2056'];
    for (const head of ['會員編號', 'Member No.']) {
      const tb = table([head, '課程', '狀態'], vals.map((v) => [v, '飛輪', '已報到']), [40, 260, 420]);
      for (const v of vals) expect(actionOf(tb, v), `${head} ${v}`).toBe('mask');
    }
    const t = '2026-06-25 16:45:42 [desk-01] CHECKIN member=IP20481736 gate=1';
    expect(actionOf(page(bx(t, 40, 80)), t)).toBe('mask');
  });
});

describe('第八輪 Xg：同框分機的寬鬆版', () => {
  it.each(GEOM)('Ext:#675、Ext.2231Front desk（h %i，k %s）', (h, k) => {
    for (const t of ['Ext:#675', 'Ext.2231Front desk', 'Ext.2231Frontdesk', 'EXT: #1043', 'Ext. 2231 Front desk']) expect(actionOf(page(bx(t, 40, 80, h, k)), t), t).toBe('mask');
  });
  it('不遮：數量、型號', () => {
    for (const t of ['x30', 'Ext. Warranty', 'Ext.2231F']) expect(actionOf(page(bx(t, 40, 80)), t), t).toBe('keep');
  });
  it('第七輪已遮的不退步：分機欄（#537、6918、ext. 2231、x204、69l8）', () => {
    const vals = ['#537', '6918', 'ext. 2231', 'x204', '69l8'];
    const tb = table(['姓名', '分機', '狀態'], vals.map((v) => ['王小明', v, '在線']), [40, 260, 420]);
    for (const v of vals) expect(actionOf(tb, v), v).toBe('mask');
  });
});

describe('第八輪 Ug：user= 黏在大寫字串後面（QA：HSuser=tsai.jh 在框高 24、28 漏遮）', () => {
  // 原因（§O）：不是框高、HS 標籤、MAX_LABEL_FONT 或 r.h/1.2。user= 的線索要求 \buser，黏在 HS 後面就不成立；
  // 框高 20 時「有遮」是碰巧被通知偵測判成通知卡片（NOTIF_TEXT）。這裡每一種框高 × k 都要因為帳號本身而遮。
  it.each(GEOM)('HSuser=tsai.jh（h %i，k %s）', (h, k) => {
    for (const t of ['HSuser=tsai.jh', 'HS user=tsai.jh', 'HSuser=tsai,jh', 'CCCuser=wang_yt']) {
      const d = decisionOf(page(bx(t, 40, 80, h, k)), t);
      expect(d.action, `${t} h${h} k${k}`).toBe('mask');
      expect(d.reason, `${t} h${h} k${k}`).not.toBe('NOTIF_TEXT');
    }
  });
  it('不遮：SuperUser=admin（系統角色）、只有線索', () => {
    for (const t of ['SuperUser=admin', 'HSuser=']) expect(actionOf(page(bx(t, 40, 80)), t), t).toBe('keep');
  });
});

describe('第八輪 Qi、Ka：帳號密集頁（QA，框高 12、列距 44）', () => {
  it.each([1, 1.5])('s,liu88、s.liu88 單獨一格；Account 欄中間夾著已遮的 user=lin_amy（k %s）', (k) => {
    const rows = [['tsai.jh', 'Gold'], ['user=lin_amy', 'Gold'], ['DR07-51842', 'Basic'], ['s,liu88', 'Basic'], ['s.liu88', 'Gold'], ['DR19-30471', 'Basic']];
    const tb = table(['Account', 'Plan', 'Since'], rows.map((r) => [...r, '2022']), [40, 200, 360], 80, 44, 12, k);
    for (const v of ['DR07-51842', 's,liu88', 's.liu88', 'DR19-30471', 'user=lin_amy', 'tsai.jh']) expect(actionOf(tb, v), `${v} k${k}`).toBe('mask');
  });
  it('不遮：常見詞與程式碼片段', () => {
    // （v.test12、p.data12 這類點分小寫＋數字的字串，第六輪的帳號樣式本來就會遮，不在第八輪的範圍內）
    for (const t of ['s,the1', 'a,bcd']) expect(actionOf(page(bx(t, 40, 80)), t), t).toBe('keep');
  });
});

describe('第八輪 Ul、Cd、Lf、Pn：z11／z12 tune 集的缺口', () => {
  it.each([
    '2026-12-12 11:50:02 user=E86678 VIEW RO #823538',
    '2026-12-10 09:30:23 user=EMP233689 VIEW RO W69-70909',
    '2026-12-11 11:30:10 user=SA7888 VIEW RO WO-2612-6368',
    '2026-12-14 11:40:32 UPDATE customer CU-9701273 field=phone',
    '車隊卡 6657', 'Fleet card 2565', '加油卡末四碼 8419',
    '陳涵詩 (ST14-756)', 'Ryan Lin (EMP-0826)', '林淑怡 (ST81…',
  ])('同框：%s', (t) => {
    expect(actionOf(page(bx(t, 40, 80)), t)).toBe('mask');
  });
  it('不遮：沒有人名的料號、車隊卡年度、user= 系統角色、括號裡的型號', () => {
    const tb = table(['料號', '品名', '數量'], [['CV-184-9302', '濾芯', '2'], ['AB-221-0045', '墊片', '5']], [40, 260, 420]);
    for (const v of ['CV-184-9302', 'AB-221-0045']) expect(actionOf(tb, v), v).toBe('keep');
    for (const t of ['車隊卡 2026 年度方案', 'user=admin VIEW RO #1', '冷氣機 (共 3 台)', '濾網 (A-12)']) expect(actionOf(page(bx(t, 40, 80)), t), t).toBe('keep');
  });
});

describe('PM 裁定：度量單位與格式型個資同框時照樣遮（fail-closed）', () => {
  it.each(['卡號 4111 1111 1111 1111 12 h', '帳號 0123456789012 3.5 kg', '4111111111111111 12,500 km', '0912-345-678 30 min'])('%s', (t) => {
    expect(actionOf(page(bx(t, 40, 80)), t)).toBe('mask');
  });
});

describe('第八輪 boxRole（ADR-015 B：fail-closed 時只留 label 和 header）', () => {
  it('標籤、欄頭、內容', () => {
    const tb = table(['姓名', '課程', '狀態'], [['王小明', '3', '2'], ['陳美玲', '1', '5']], [40, 260, 420]); // 表頭偵測要下方有數字
    const p = [...tb, bx('手機號碼', 40, 300), bx('0912-345-678', 160, 300), bx('帳號：wang_yt', 40, 400), bx('Email:', 40, 500), bx('tsai.jh', 160, 500), bx('2024 Q1', 600, 80)];
    const role = (t: string) => decisionOf(p, t).boxRole;
    expect(role('手機號碼')).toBe('label');
    expect(role('Email:')).toBe('label');
    expect(role('姓名')).toBe('header');
    expect(role('狀態')).toBe('header');
    for (const t of ['王小明', '陳美玲', '0912-345-678', '帳號：wang_yt', 'tsai.jh', '2024 Q1']) expect(role(t), t).toBe('content');
  });
  it('只認整框就是標籤詞；值、句子、通知標題、截斷的字都是 content（tune 集 z1–z4 量到的外露）', () => {
    const p = page(
      bx('電話聯繫', 40, 80), bx('賴詩家 生日', 40, 160), bx('性別女', 40, 240), bx('Missed call · mobile', 40, 320),
      bx('關係', 40, 400), bx('配偶', 140, 400), bx('ID type:', 40, 480), bx('Passport', 340, 480),
      bx('簡訊驗證碼', 600, 80), bx('MRN…', 600, 160), bx('Email', 600, 240), bx('常客', 600, 320),
    );
    for (const t of ['電話聯繫', '賴詩家 生日', '性別女', 'Missed call · mobile', '配偶', 'Passport', '簡訊驗證碼', 'MRN…', 'Email', '常客'])
      expect(decisionOf(p, t).boxRole, t).toBe('content');
    expect(decisionOf(p, '關係').boxRole).toBe('label');
    expect(decisionOf(p, 'ID type:').boxRole).toBe('content'); // 'id type' 不是已知的標籤詞：寧可多遮
  });
  it('名單列、只有一格是欄頭詞的列、也常當值的詞，都不算欄頭', () => {
    const tb = table(['Marcus Patel', 'Jonah Larsen', 'Zoe Patel'], [['3', '5', '8']], [40, 260, 420]);
    for (const t of ['Marcus Patel', 'Jonah Larsen', 'Zoe Patel']) expect(decisionOf(tb, t).boxRole, t).toBe('content');
    const one = table(['H3', 'fx', '狀態'], [['12', '30', '7']], [40, 260, 420]);
    expect(decisionOf(one, '狀態').boxRole).toBe('content');
    const kv = table(['關係', '配偶', '狀態'], [['1', '2', '3']], [40, 260, 420]);
    expect(decisionOf(kv, '配偶').boxRole).toBe('content');
    expect(decisionOf(kv, '關係').boxRole).toBe('header');
  });
  it('帳號與憑證類的欄頭不算 header（PM 裁定，ADR-015）', () => {
    const tb = table(['狀態', '登入帳號', 'Username', '密碼', '驗證碼', '日期'], [['1', '2', '3', '4', '5', '6']], [40, 160, 280, 400, 520, 640]);
    for (const t of ['登入帳號', 'Username', '密碼', '驗證碼']) expect(decisionOf(tb, t).boxRole, t).toBe('content');
    for (const t of ['狀態', '日期']) expect(decisionOf(tb, t).boxRole, t).toBe('header');
  });
  it('每個判定都有 boxRole；被遮的框一律是 content', () => {
    const p = page(bx('VIN 1HGCM82633A004352', 40, 80), bx('會員', 40, 120), bx('LF2304718', 160, 120));
    for (const d of explain(p, ctx).decisions) {
      expect(['label', 'header', 'content']).toContain(d.boxRole);
      if (d.action === 'mask') expect(d.boxRole).toBe('content');
    }
  });
});

describe('第八輪 Ur：網址列只遮敏感片段（PM 2026-12-16）', () => {
  const bar = (u: string): TextBox[] => [bx(u, 120, 8, 22), bx('我的帳戶', 40, 80, 30)];
  const masked = (u: string): string | undefined => {
    const d = explain(bar(u), ctx).decisions[0]!;
    if (d.action !== 'mask') return undefined;
    return d.span ? u.slice(d.span.start, d.span.end) : '<whole box>';
  };
  it.each([
    ['https://shop.example.com/account?email=amy.lin@example.com&tab=orders', 'amy.lin@example.com'],
    ['https://shop.example.com/account?email=amy.lin%40example.com', 'amy.lin%40example.com'],
    ['https://app.example.com/user/12345678/profile', '12345678'],
    ['example.com/u/wang_yt/settings', 'wang_yt'],
    ['https://app.example.com/reset?token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.Xy7k&lang=zh-TW', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.Xy7k'],
    ['https://example.com/member?mid=M20481736&ref=home', 'M20481736'],
    ['https://example.com/callback?phone=0912345678', '0912345678'],
    ['https://pay.example.com/checkout?card=4111111111111111&amount=1200', '4111111111111111'],
    ['https://gov.example.tw/apply?idno=A123456789', 'A123456789'],
    ['https://bank.example.com/transfer?account=0123456789012&step=2', '0123456789012'],
    ['https://example.com/s?sessionid=8f14e45fceea167a5a36dedd4bea2543', '8f14e45fceea167a5a36dedd4bea2543'],
    ['https://shop.example.com/account?email=amy.lin@exa…', 'amy.lin@exa…'],
  ])('遮片段：%s', (u, frag) => {
    const m = masked(u);
    expect(m).toBeDefined();
    expect(m).not.toBe('<whole box>');
    expect(m).toContain(frag);
    expect(m!.length).toBeLessThan(u.length);
  });
  it.each([
    ['重設連結 ?token=Qx7Lp2mVr9TzK4wB', 'Qx7Lp2mVr9TzK4wB'],
    ['重設連結?token=Qx7Lp2mVr9TzK4wB', 'Qx7Lp2mVr9TzK4wB'],
    ['個人頁面 /user/48213907', '48213907'],
    ['個人頁面/user/48213907', '48213907'],
    ['https://hr.example.com/staff?id=B10901234&tab=leave', 'B10901234'],
    ['https://club.example.com/member/SB-318-2056/points', 'SB-318-2056'],
    ['請到 https://forum.example.com/user/48213907 查看', '48213907'],
  ])('網址以外的片段、句子裡的網址也只遮片段：%s', (u, frag) => {
    expect(masked(u)).toBe(frag);
  });
  it('片段以外還有個資：遮整框', () => {
    expect(masked('amy.lin@example.com 開了 https://forum.example.com/user/48213907')).toBe('<whole box>');
  });
  it.each(['https://example.com/search?id=12345678', 'https://example.com/app/482910/review?filter=recent'])('一般的 id 參數、路徑數字不算：%s', (u) =>
    expect(masked(u)).toBeUndefined());
  it('兩個敏感片段：遮第一個到最後一個之間，網域不遮', () => {
    const u = 'https://example.com/profile?email=amy@example.com&ref=x&phone=0912345678';
    const m = masked(u)!;
    expect(m.startsWith('amy@example.com')).toBe(true);
    expect(m.endsWith('0912345678')).toBe(true);
  });
  it.each([
    'https://www.example.com/search?q=running+shoes&page=2&utm_source=newsletter',
    'https://example.com/orders/ORD-2026-558812', // 指引 v3.5 第 4 條：訂單編號是一次性的交易
    'https://docs.example.com/guide/v4.4.7/install#step-3',
    'https://example.com/products/12345678',
    'shop.example.com/account/orders?em…',
    'https://example.com/account/orders',
  ])('不遮：%s', (u) => expect(masked(u)).toBeUndefined());
  it.each([
    'https://shop.example.com/order/2026121600123456',
    'https://example.com/tickets/TK-2026-004512',
  ])('Uo：一次性物件的編號不遮：%s', (u) => expect(masked(u)).toBeUndefined());
  it('Uo：同一框另有敏感片段，照 Ur 遮那一段', () => {
    expect(masked('https://example.com/orders/ORD-2026-558812?email=amy@example.com')).toBe('amy@example.com');
  });
  it('Uo 只放過帳號樣式：路徑裡的手機號碼照遮', () => {
    expect(masked('https://example.com/orders/0912345678')).toBeDefined();
    expect(masked('https://example.com/orders/0912345678?email=amy@example.com')).toBe('<whole box>');
  });
  it('關掉 Uo：訂單網址照原本的規則遮整框', () => {
    const u = 'https://example.com/orders/ORD-2026-558812';
    NO_LABEL_RULES.Uo = false;
    try { expect(masked(u)).toBe('<whole box>'); } finally { NO_LABEL_RULES.Uo = true; }
  });
  it('關掉 Ur：網址裡的 email 照原本的規則遮整框', () => {
    const u = 'https://shop.example.com/account?email=amy.lin@example.com';
    NO_LABEL_RULES.Ur = false;
    try { expect(masked(u)).toBe('<whole box>'); } finally { NO_LABEL_RULES.Ur = true; }
  });
});

describe('第八輪開關：每一條都可以單獨關掉', () => {
  const saved = { ...NO_LABEL_RULES };
  afterEach(() => Object.assign(NO_LABEL_RULES, saved));
  it.each([
    ['Vn', 'VIN1HGCM82633A004352'],
    ['Mb', '會員LF2304718'],
    ['Xg', 'Ext:#675'],
    ['Ug', 'HSuser=tsai.jh'],
    ['Qi', 's,liu88'],
    ['Lf', '車隊卡 6657'],
    ['Pn', '陳涵詩 (ST14-756)'],
    ['Cd', 'UPDATE customer CU-9701273 field=phone'],
  ] as const)('%s 關掉後不再遮：%s', (flag, t) => {
    expect(actionOf(page(bx(t, 40, 80, 24)), t)).toBe('mask');
    NO_LABEL_RULES[flag] = false;
    // v1 的 Fa／Cx／Lfn（PM 12-18，explain 最後只加遮）可能從別的路徑遮同一個值（例如 Cx 的 VIN 規則也會遮「VIN1HGCM82633A004352」）；這裡只測第八輪開關本身
    NO_LABEL_RULES.Fa = false; NO_LABEL_RULES.Cx = false; NO_LABEL_RULES.Lfn = false;
    expect(actionOf(page(bx(t, 40, 80, 24)), t)).toBe('keep');
  });
});

describe('第八輪 v8 修正 Vs、Vh：VIN 不靠標籤（QA mislabel 第 2 頁：換頁後第一幀 rec 預算沒跑到欄頭「VIN」，整欄外露）', () => {
  const VINS = ['1HGCM82633A004352', 'JTDKB20U793512047', 'WVWZZZ1KZ6W041785', '5YJ3E1EA7KF317562', '1HGCM82633AOO4352', 'KMHD84LF5JU613382',
    '3VWFE21C04M000001', 'JN1AZ4EH7DM382015', 'WBA3A5C51CF256987', '2T1BURHE0JC034518', 'SALGS2SE1LA581204'];
  it.each(GEOM)('Vs：單獨的 17 碼 VIN（含讀錯的 O）照遮（h %i，k %s）', (h, k) => {
    for (const t of VINS) expect(actionOf(page(bx(t, 40, 80, h, k)), t), `${t} h${h} k${k}`).toBe('mask');
  });
  it('真實第一幀的幾何：欄頭與列標籤沒跑 rec（空字串、信心 0），值照樣全遮', () => {
    const boxes: TextBox[] = [
      { id: 'hdr', text: '', rect: { x: 994, y: 434, w: 35, h: 22 }, confidence: 0, fontPx: 14.7 },
      { id: 'lab', text: '', rect: { x: 634, y: 254, w: 36, h: 24 }, confidence: 0, fontPx: 16 },
      { id: 'v0', text: '1HGCM82633A004352', rect: { x: 735, y: 257, w: 171, h: 19 }, confidence: 1, fontPx: 12.7 },
      ...VINS.map((t, j) => ({ id: `c${j}`, text: t, rect: { x: 998, y: 468 + 30 * j, w: 170, h: 20 }, confidence: 1, fontPx: 13.3 })),
    ];
    const masked = new Set(explain(boxes, ctx).decisions.filter((d) => d.action === 'mask').map((d) => d.boxId));
    expect(['v0', ...VINS.map((_, j) => `c${j}`)].filter((id) => !masked.has(id))).toEqual([]);
  });
  it('Vh：欄頭讀錯（VlN、V1N、V|N）時，被 OCR 切開或小寫的值照遮', () => {
    for (const hd of ['VIN', 'VlN', 'V1N', 'V|N']) {
      const boxes = table([hd, '車主'], [['1HGCm82633A0o4352', '王小明'], ['1HGCM 82633A 004352', '林美玉'], ['KF317562', '陳志明']], [40, 300]);
      for (const v of ['1HGCm82633A0o4352', '1HGCM 82633A 004352', 'KF317562']) expect(actionOf(boxes, v), `${hd}: ${v}`).toBe('mask');
    }
  });
  it.each(['VIN 1HGCm82633A0o4352', 'VIN 1HGCM 82633A 004352', 'VIN 1HGCM…', 'VlN 1HGCM82633A004352', 'V1N:JTDKB20U793512047', '車身號碼 JTDKB20u793512o47'])('Vh：同框的 OCR 讀錯照遮：%s', (t) => {
    expect(actionOf(page(bx(t, 40, 80, 24)), t)).toBe('mask');
  });
  it.each(['VIN 查詢 2024 款', 'VIN lookup 12345 times', 'Vinyl 2024', 'a3f9c2e81b7d4f6a0', 'B0C7X9K2MZ', 'HDR10PLUS2160P60F'])('不遮：%s', (t) => {
    expect(actionOf(page(bx(t, 40, 80, 24)), t)).toBe('keep');
  });
  it('Vs 的排除：交易編號裡有 yyyymmdd 日期、第 1 碼是 O、第 4–11 碼沒有字母', () => {
    expect(vinStandalone('TXN20261216000123')).toBe(false);
    expect(vinStandalone('OHGCM82633A004352')).toBe(false);
    expect(vinStandalone('AB312000000594716')).toBe(false);
    expect(vinStandalone('1HGCM82633AOO4352')).toBe(true);
  });
  it('Vs（核心 2026-12-16）：第 1 碼的 I／l 當成 1；值中間最多 2 處單一空白、接回剛好 17 碼才判斷', () => {
    for (const t of ['IHGCM82633A004352', 'lHGCM82633A004352', '1HGCM 82633A004352', '1HGCM 82633A 004352', 'IHGCM 82633A 004352']) expect(vinStandalone(t), t).toBe(true);
    // 日期（IMG + yyyymmdd）、後 5 碼不是數字、兩個空白、3 處空白、接回來 18 碼
    for (const t of ['IMG20261216123456', 'HDR10 PLUS 2160P60F', '1HGCM  82633A004352', '1HGCM 8 2633A 004352', '1HGCM 82633A 0043521']) expect(vinStandalone(t), t).toBe(false);
    for (const t of ['IHGCM82633A004352', '1HGCM 82633A 004352']) expect(actionOf(page(bx(t, 40, 80, 24)), t)).toBe('mask');
  });
});

describe('第八輪 v8 修正 Uf：網址的人名路徑段容許 1 個字元的 OCR 差異（QA mislabel 第 3 頁）', () => {
  const span = (u: string): string | undefined => {
    const d = explain([bx(u, 120, 8, 22), bx('我的帳戶', 40, 80, 30)], ctx).decisions[0]!;
    if (d.action !== 'mask') return undefined;
    return d.span ? u.slice(d.span.start, d.span.end) : '<whole box>';
  };
  it.each([
    ['https://www.example.com/profil/tsai.jh/settngs/privacy', 'tsai.jh'],
    ['https://www.example.com/acount/wang_yt/', 'wang_yt'],
    ['https://club.example.com/membr/SB-318-2056/points', 'SB-318-2056'],
  ])('%s → 只遮 %s', (u, v) => expect(span(u)).toBe(v));
  it.each(['https://shop.example.com/profit/2026', 'https://www.example.com/products/tsai.jh', 'https://www.example.com/persona/settings'])('不遮：%s', (u) => {
    expect(span(u)).toBeUndefined();
  });
});

describe('第八輪 v8 修正的開關', () => {
  const saved = { ...NO_LABEL_RULES };
  afterEach(() => Object.assign(NO_LABEL_RULES, saved));
  it('關掉 Vs：單獨的 VIN 不再遮', () => {
    const t = '1HGCM82633A004352';
    expect(actionOf(page(bx(t, 40, 80, 24)), t)).toBe('mask');
    NO_LABEL_RULES.Vs = false;
    expect(actionOf(page(bx(t, 40, 80, 24)), t)).toBe('keep');
  });
  it('關掉 Vh：欄頭讀成 VlN 時整欄不遮（關掉 Vs 才看得到）', () => {
    NO_LABEL_RULES.Vs = false;
    const boxes = () => table(['VlN', '車主'], [['1HGCM82633A004352', '王小明'], ['JTDKB20U793512047', '林美玉']], [40, 300]);
    expect(actionOf(boxes(), '1HGCM82633A004352')).toBe('mask');
    NO_LABEL_RULES.Vh = false;
    expect(actionOf(boxes(), '1HGCM82633A004352')).toBe('keep');
  });
  it('關掉 Uf：profil/ 的帳號不再遮', () => {
    const u = 'https://www.example.com/profil/tsai.jh/settngs/privacy';
    const d = () => explain([bx(u, 120, 8, 22)], ctx).decisions[0]!.action;
    expect(d()).toBe('mask');
    NO_LABEL_RULES.Uf = false;
    expect(d()).toBe('keep');
  });
});
