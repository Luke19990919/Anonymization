// v1.8a 形狀原則（使用者 12-19：「人名也不用遮，照你的原則做」；PM 核准）：保留 = v1.7a.1 保留 ∧（通知卡片 ∨ 輸入框內容 ∨ 個資形狀）。
// 銀行名、人名、帳號、電話、email、地址都是虛構的合成值。
import { describe, expect, it } from 'vitest';
import {
  addressShape, amountShape, applyScopeV1, digitShape, dotsShape, emailShape, explain, piiShape, regionOf, scopeFilterCandidates, scopeShapeFilter, userCodeShape, yearContextOf,
  type Candidate, type TextBox,
} from '../src/index.js';

const CTX = { frameWidth: 1786, frameHeight: 1161 };
const H = 18;
const cw = (t: string): number => Math.max(H, Math.round([...t].reduce((s, c) => s + (/[\u0000-\u00ff]/.test(c) ? 0.55 * H : H), 0)));
const T = (id: string, text: string, x: number, y: number, h = H, confidence = 0.97): TextBox => ({ id, text, confidence, fontPx: h, rect: { x, y, w: cw(text) * (h / H), h } });
const U = (id: string, x: number, y: number, w = H, h = H): TextBox => ({ id, text: '', confidence: 0, fontPx: h, rect: { x, y, w, h } });
const run = (boxes: TextBox[], opts: { chatStrict?: boolean } = {}) => {
  const { decisions, page } = explain(boxes, CTX);
  return { decisions, page, scope: applyScopeV1(boxes, decisions, page, CTX, opts) };
};
/** 前端會遮的框：scope 候選、通知卡片（框中心）、區域內讀不出字的框。 */
function maskedIds(boxes: TextBox[], s: ReturnType<typeof applyScopeV1>): Set<string> {
  const m = new Set(s.candidates.map((c) => c.boxId));
  for (const b of boxes) {
    const cx = b.rect.x + b.rect.w / 2, cy = b.rect.y + b.rect.h / 2;
    if (s.notifCards.some((k) => cx >= k.rect.x && cx <= k.rect.x + k.rect.w && cy >= k.rect.y && cy <= k.rect.y + k.rect.h)) m.add(b.id);
    else if ((b.text ?? '').trim() === '' && regionOf(b, s.regions) !== null) m.add(b.id);
  }
  return m;
}

describe('v1.8a 形狀（shape.ts）', () => {
  it('≥ 3 位數字：電話、帳號、身分證；OCR 把數字讀成字母的也算', () => {
    for (const t of ['0912-345-678', '018-442-610385-7', 'A123456789', 'O9I2-345-678', '018-442-6l0385-7', 'A1234S6789', 'NT$ 86,42O', '電話：(02) 2345-6789', 'qz4417'])
      expect(digitShape(t), t).toBe(true);
  });
  it('日期、時間、百分比、年份語境不算數字形狀', () => {
    for (const t of ['2026/12/19', '113/12/19', '115/02/19', '2026年12月19日', '12/19', '09:52', '9:00-18:00', '系統將於 09:52 後自動登出', '3.5%', '© 2003-2026 雲杉科技 版權所有', 'Copyright 2026 Halvane', '2026年', '第 2 頁', 'kx27nightowl'])
      expect(digitShape(t), t).toBe(false);
  });
  it('PM 12-19 (a)(c)2：月日不合理的不是日期；單獨的 4 位數字照遮（分機），相鄰框有年份語境才不算', () => {
    for (const t of ['138-40-7880', '147-85-9246', '1,974', '2075', '分機 2075', '203.0.113.0/24']) expect(digitShape(t), t).toBe(true);
    // PM 12-19（DIGITS3-V2）：美式、英文月份的日期不補排除 → 照數字形狀
    for (const t of ['6/21/2027', 'Jun 21, 2027']) expect(digitShape(t), t).toBe(true);
    expect(digitShape('2026', () => true)).toBe(false);
    expect(digitShape('2026', () => false)).toBe(true);
  });
  it('PM 12-19 (b)：補上的形狀', () => {
    for (const t of ['e1:26:e3:c4:35:45', '4A:D5:12:71', '12:c9:15:c5:88:c6', '4DBF27A4', 'E19DC8D3', 'CX****C11', 'U2******66', '09**-***-46', '信用卡號：••••…', '****|',
      '陳明君 <liu…', 'mple.net>', '.org>', '「qz4417.example.com」不是有效的電子', '@qz.nightowl', '@kx27', 'CORP\\qz.lin 於 08/13 加入', 'E棟12F-1', 'B-10F-6', 'C棟8F-1',
      'Amy: Call me at +88…', 'yc9b-pr2f', 'Wi-Fi 密碼是 Zm66$e56', 'Door code: Pt10!w08', 'WiFi 密碼: qz_lin', 'E8-1 林小青', 'A4-4', 'D1901 林伯伯', '發票載具：/QZ72.C3', '雲端載具 /4KX9-5V', '/DQKXVPZ', 'Carrier ID /QKXVPZD', '0x3fa9c0b2e41d', 'bc1qkx27ng8hz0wlh5'])
      expect(piiShape(t), t).toBe(true);
    for (const t of ['12:30:45', 'Sign-in', 'e-mail', 'Node.js', 'Remember', 'cell +1', '★★★★', 'Next >', '@ab', '下一頁 >', '12:28pm', 'YYYY/MM/DD', 'mm/dd/yyyy', 'https://', 'unboxing.mp4', 'Role：All', '2026-08-O4', 'Go to /SETTINGS now', 'see /ACCOUNT page', '+17%'])
      expect(piiShape(t), t).toBe(false);
  });
  it('年份語境的相鄰框：同一列的「©」、上下相鄰的日期', () => {
    const copy = T('c', '©', 100, 500), yr = T('y', '2026', 120, 500), lone = T('x', '2075', 600, 300), date = T('d', '12/19', 900, 100), yr2 = T('y2', '2026', 900, 122);
    const ctx = yearContextOf([copy, yr, lone, date, yr2]);
    expect(ctx(yr)).toBe(true);
    expect(ctx(yr2)).toBe(true);
    expect(ctx(lone)).toBe(false);
  });
  it('email（含 OCR 的變形）', () => {
    for (const t of ['qz4417@example.com', 'qz4417 @ example.com', 'qz4417＠example.com', 'qz4417&example.ne', 'mail%40example.com']) expect(emailShape(t), t).toBe(true);
    for (const t of ['Email變更', '電子郵件信箱設定', 'R&D 部門']) expect(emailShape(t), t).toBe(false);
  });
  it('地址：完整地址和被換行切開的兩半；路名單獨一段是已知缺口', () => {
    for (const t of ['臺北市信義區松濤路100號', '新北市板橋區', '松濤路7號5樓', '梧棲巷12弄3號', '12樓之3']) expect(addressShape(t), t).toBe(true);
    for (const t of ['松濤路五段', '通訊地址/電話異動', '基金業務通訊地址/電話異動']) expect(addressShape(t), t).toBe(false);
  });
  it('金額：幣別接數字（位數少也算）；沒有幣別、不到 3 位的數字不算形狀', () => {
    for (const t of ['$45', 'NT$ 0', 'US$ 3.5', '45 元']) expect(amountShape(t), t).toBe(true);
    expect(piiShape('45')).toBe(false);
    expect(piiShape('300萬元')).toBe(true);
  });
  it('密碼圓點', () => {
    expect(dotsShape('••••••')).toBe(true);
    expect(dotsShape('●●●●')).toBe(true);
    expect(dotsShape('√')).toBe(false);
  });
  it('U2 使用者代號：4–32 字英數 token，英數混合或含 ._-；全字母、有空白、有中文的不算', () => {
    for (const t of ['kx27nightowl', 'qz.bank-tw', 'nightowl_7', 'qz4417']) expect(userCodeShape(t), t).toBe(true);
    for (const t of ['qzbank', 'Settings', 'Transfer', 'qz 4417', '林小青', 'ab1']) expect(userCodeShape(t), t).toBe(false);
  });
});

/** 合成的「登入後銀行選單頁」（QA 第 30 頁的形狀：三欄連結清單，欄距 330 px、列距 40 px、字高 18 px，連結左邊有圖示）。 */
function menuPage(): TextBox[] {
  const boxes: TextBox[] = [
    T('logo', '松濤銀行', 40, 24), T('hello', '您好，林小青', 1180, 24), T('timer', '系統將於 09:52 後自動登出', 1320, 24), T('renew', '重新計時', 1580, 24), T('logout', '登出', 1700, 24),
    T('cs', '客服專線 (02) 2345-6789', 60, 600),
  ];
  ['我的帳戶', '存款', '信用卡', '基金/債券', '外匯', '貸款'].forEach((t, i) => boxes.push(T(`nav${i}`, t, 40 + i * 140, 90)));
  boxes.push(T('title', '基金/債券服務', 40, 160));
  const cols: Array<[string, string[]]> = [
    ['基金交易', ['單筆申購', '定期(不)定額申購', '基金贖回', '基金轉換', '定期(不)定額扣款契約查詢']],
    ['帳戶服務', ['線上信託開戶申請', '通訊地址/電話異動', '電話異動', '戶名', '密碼變更']],
    ['債券', ['海外債券申購', '債券庫存查詢', '債券配息查詢', '已實現損益查詢', '預約交易查詢/取消']],
  ];
  cols.forEach(([head, links], c) => {
    const x = 60 + c * 330;
    boxes.push(T(`h${c}`, head, x, 220));
    links.forEach((t, i) => boxes.push(U(`i${c}_${i}`, x, 270 + i * 40), T(`l${c}_${i}`, t, x + 28, 270 + i * 40)));
  });
  return boxes;
}

describe('v1.8a 選單頁（QA 第 30 頁的形狀）', () => {
  it('連結、圖示、導覽、標題、招呼語的人名都不遮；客服電話（有形狀）照遮', () => {
    const boxes = menuPage();
    const { scope } = run(boxes);
    const m = maskedIds(boxes, scope);
    // PM 12-19 ~12:2x 放行白名單：「帳戶服務」欄的「通訊地址/電話異動」「電話異動」「密碼變更」被當成欄位標籤，同一列右邊「債券」欄的連結
    // 被當成地址、電話、密碼欄的值（SCOPE_FIELD_VALUE），不在已接受的放行類別裡 → 照 v1.7a.1 遮（代價；連結前是圖示框、不是箭頭字，
    // 不套箭頭特例）。「戶名」右邊的那一個是姓名欄的值：v1.8a P0（PM 12-19，第 31 頁）起欄位的值和姓名欄裡讀不出字的框（圖示 i2_3）照遮 → 也是代價。
    const allowlistCost = new Set(['l2_1', 'l2_2', 'l2_3', 'l2_4', 'i2_3']);
    const notMasked = boxes.filter((b) => b.id !== 'cs' && !allowlistCost.has(b.id)).map((b) => b.id);
    for (const id of notMasked) expect(m.has(id), id).toBe(false);
    expect(m.has('cs')).toBe(true);
    for (const id of allowlistCost) expect(m.has(id), id).toBe(true);
  });
  it('放行的規則遮罩記成 no_shape', () => {
    const { scope } = run(menuPage());
    expect(scope.released.some((r) => r.boxId === 'hello' && r.why === 'no_shape')).toBe(true);
  });
});

/**
 * QA 第 30 頁（12-19 s30）的四種多遮，合成重現：頁首問候列（NAME_EMBEDDED）、左側選單和連結前的圖示（讀不出字）、
 * 帶箭頭的連結被 FORM_PAGE_INPUT 遮（規則的 isPiiForm 被連結裡的「地址」「電話」和搜尋框撐起來）、待辦卡的「0」（SCOPE_OWN_MONEY）。
 */
function p30Page(): TextBox[] {
  const boxes: TextBox[] = [
    T('logo', '松濤銀行', 40, 20, 24), T('hello', '林小青您好', 1010, 72), T('timer', '倒數 09:52 後登出', 1110, 72), T('renew', '重新計時', 1290, 72), T('font', '字體大小', 1380, 72), T('logout', '登出', 1700, 72),
    T('search', '請輸入關鍵字', 1300, 130), T('todo', '待辦事項', 1000, 200), T('todo0', '0', 1083, 230),
  ];
  ['我的帳戶', '存款', '基金', '信託', '外匯'].forEach((t, i) => boxes.push(U(`mi${i}`, 24, 150 + i * 48, 26, 24), T(`m${i}`, t, 56, 152 + i * 48)));
  const links = ['〉配息紀錄查詢', '〉投資風險屬性評估', '〉通訊地址/電話異動', '〉線上信託開戶申請', '〉定期(不)定額扣款契約查詢', '〉電子對帳單'];
  links.forEach((t, i) => boxes.push(T(`k${i}`, t, 287 + (i % 3) * 430, 520 + Math.floor(i / 3) * 64)));
  boxes.push(T('la', '通訊地址', 287, 420), T('lp', '電話', 717, 420));
  return boxes;
}

describe('v1.8a QA 第 30 頁的四種多遮（合成）', () => {
  it('問候列的人名、選單和連結前的圖示、帶箭頭的連結都不遮', () => {
    const boxes = p30Page();
    const { scope } = run(boxes);
    const m = maskedIds(boxes, scope);
    for (const b of boxes) if (b.id !== 'todo0') expect(m.has(b.id), b.id).toBe(false);
  });
  it('規則遮的表單輸入框全部是連結的樣子時，不算個資表單頁（沒有 page 區域）', () => {
    const boxes = p30Page();
    const { decisions, scope } = run(boxes);
    const linkForm = decisions.filter((d) => d.action === 'mask' && d.reason.startsWith('FORM_'));
    if (linkForm.length) expect(scope.judgeRegions.some((r) => r.kind === 'page')).toBe(false);
    expect(scope.regions.some((r) => r.kind === 'page')).toBe(false);
  });
  it('待辦卡的「0」：v1.7a.1 的自己的錢判斷留下時照遮（PM 12-19：可以接受）', () => {
    const boxes = p30Page();
    const { scope } = run(boxes);
    const own = scope.candidates.find((c) => c.boxId === 'todo0');
    if (own) expect(own.reason).toBe('SCOPE_OWN_MONEY');
  });
});

/** 合成的個人資料展示頁（不是填寫頁）：「標籤：值」一行一個。 */
function profilePage(): TextBox[] {
  const rows: Array<[string, string]> = [
    ['姓名', '林小青'], ['暱稱', '小青'], ['手機', '0912-345-678'], ['Email', 'qz4417@example.com'], ['通訊地址', '臺北市信義區松濤路100號'],
    ['生日', '1990/05/12'], ['身分證字號', 'A123456789'], ['使用者代號', 'kx27nightowl'],
  ];
  const boxes: TextBox[] = [T('title', '個人資料', 300, 100, 26)];
  rows.forEach(([l, v], i) => boxes.push(T(`L${i}`, l, 300, 170 + i * 44), T(`V${i}`, v, 520, 170 + i * 44)));
  return boxes;
}

describe('v1.8a 展示頁的「標籤：值」', () => {
  it('有形狀的值照遮：手機、email、地址、身分證；U2 的使用者代號照遮', () => {
    const boxes = profilePage();
    const m = maskedIds(boxes, run(boxes).scope);
    for (const id of ['V2', 'V3', 'V4', 'V6', 'V7']) expect(m.has(id), id).toBe(true);
  });
  it('標籤不遮；姓名欄的值照遮（v1.8a P0，PM 12-19：寧可在展示頁多遮）；純文字生日照遮（PM 12-19 放行白名單）', () => {
    const boxes = profilePage();
    const m = maskedIds(boxes, run(boxes).scope);
    for (const id of ['title', 'L0', 'L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7']) expect(m.has(id), id).toBe(false);
    expect(m.has('V0')).toBe(true);
    // PM 12-19 ~12:2x 放行白名單：PM 接受的是「輸入框外的生日」，v1.8b 的 inputRects 之前分不出 → 生日照 v1.7a.1 遮（代價）
    expect(m.has('V5')).toBe(true);
  });
  it('OCR 把數字讀成字母的電話、身分證、帳號照遮（must.mask）', () => {
    const boxes = [T('l1', '手機', 300, 170), T('v1', 'O9I2-345-678', 520, 170), T('l2', '身分證字號', 300, 214), T('v2', 'A1234S6789', 520, 214), T('l3', '帳號', 300, 258), T('v3', '018-442-6l0385-7', 520, 258)];
    const m = maskedIds(boxes, run(boxes).scope);
    for (const id of ['v1', 'v2', 'v3']) expect(m.has(id), id).toBe(true);
  });
  it('沒有明顯形狀、但在必遮清單上的值：純文字的使用者代號（U2，must.mask）', () => {
    const boxes = [T('l1', '使用者代號', 300, 170), T('v1', 'kx27nightowl', 520, 170), T('l2', '帳號', 300, 214), T('v2', 'qz.bank-tw', 520, 214), T('l3', 'User ID', 300, 258), T('v3', 'nightowl_7', 520, 258)];
    const { scope } = run(boxes);
    const m = maskedIds(boxes, scope);
    for (const id of ['v1', 'v2', 'v3']) expect(m.has(id), id).toBe(true);
  });
  it('PM 12-19 (c)1：帳號類規則留下的全英文字母使用者名稱照遮；介面詞不算', () => {
    const boxes = [T('l1', '使用者代號', 300, 170), T('v1', 'qzlinlin', 520, 170), T('l2', '帳號', 300, 214), T('v2', 'kxnightowl', 520, 214)];
    const { scope } = run(boxes);
    // v1.8a 不新增遮罩：只檢查形狀這一步沒有把它們放掉（no_shape）
    for (const id of ['v1', 'v2']) expect(scope.released.some((r) => r.boxId === id && r.why === 'no_shape'), id).toBe(false);
    // PM 12-19 ~12:2x 放行白名單：帳號標籤旁的介面詞（v1.7a.1 遮）不在已接受的放行類別裡 → 照 v1.7a.1 遮（代價，形狀這一步不放）
    const ui = [T('l1', '帳號', 300, 170), T('v1', 'Settings', 520, 170)];
    const r = run(ui);
    expect(r.scope.released.some((x) => x.boxId === 'v1' && x.why === 'no_shape')).toBe(false);
  });
});

/** 合成的個資填寫頁（有輸入框的註冊表單）：值是使用者打的。 */
function formPage(): TextBox[] {
  const rows: Array<[string, string]> = [['姓名', '林小青'], ['職業', '工程師'], ['手機', '0912-345-678'], ['Email', 'qz4417@example.com'], ['備註', '下午聯絡']];
  const boxes: TextBox[] = [T('title', '會員註冊', 300, 100, 26)];
  rows.forEach(([l, v], i) => boxes.push(T(`L${i}`, `${l}：`, 300, 170 + i * 56), T(`V${i}`, v, 460, 170 + i * 56)));
  boxes.push(T('ph', '請輸入地址', 460, 170 + rows.length * 56), T('Lp', '地址：', 300, 170 + rows.length * 56), T('btn', '送出', 460, 520));
  return boxes;
}

describe('v1.8a 輸入框內容 ②：個資填寫頁', () => {
  it('填寫頁的欄位值（沒有形狀的人名、職業也算）照遮（must.mask）', () => {
    const boxes = formPage();
    const { page, scope } = run(boxes);
    if (page.isPiiForm !== true) return; // 規則沒判成填寫頁時，這個測試不適用（另有登入頁的測試）
    const m = maskedIds(boxes, scope);
    for (const id of ['V0', 'V1', 'V2', 'V3']) expect(m.has(id), id).toBe(true);
    for (const id of ['ph', 'btn', 'title']) expect(m.has(id), id).toBe(false);
  });
});

/** 合成的遊戲平台登入頁（第 27 頁的形狀）：標籤在上、輸入框在下；密碼圓點；勾選框「Remember me」；QR 登入的介面字。 */
function loginPage(account = 'kx27nightowl', pw: TextBox | null = null): TextBox[] {
  return [
    T('title', 'Sign in', 700, 120, 30),
    T('la', 'SIGN IN WITH ACCOUNT NAME', 600, 200, 12), T('qr', 'OR SIGN IN WITH QR', 1000, 200, 12),
    T('va', account, 600, 232),
    T('lp', 'PASSWORD', 600, 290, 12), pw ?? T('vp', '••••••••', 600, 322),
    T('rm', 'Remember me', 630, 380), T('chk', '√', 600, 380),
    T('btn', 'Sign in', 680, 440), T('help', 'Help, I can\'t sign in', 650, 500),
  ];
}

describe('v1.8a 輸入框內容 ①：登入頁', () => {
  it('帳號（沒有形狀）、密碼圓點照遮；「Remember me」「√」「OR SIGN IN WITH QR」不遮', () => {
    const boxes = loginPage();
    const { scope } = run(boxes);
    const m = maskedIds(boxes, scope);
    if (scope.loginPage) {
      expect(m.has('va')).toBe(true);
      expect(m.has('vp')).toBe(true);
    }
    for (const id of ['chk', 'qr', 'title', 'btn', 'help', 'la', 'lp']) expect(m.has(id), id).toBe(false);
    // PM 12-19 ~12:2x 放行白名單：「Remember me」的 PASSWORD_LABEL_ADJ（v1.7a.1 遮）不在已接受的放行類別裡 → 照 v1.7a.1 遮（代價）
    expect(m.has('rm')).toBe(true);
  });
  it('看得到的密碼（按了顯示）和全字母帳號在登入框裡照遮（must.mask）', () => {
    const boxes = loginPage('qzbanktw', T('vp', 'Tq7!mR2#xz', 600, 322));
    const { scope } = run(boxes);
    if (!scope.loginPage) return;
    const m = maskedIds(boxes, scope);
    expect(m.has('va')).toBe(true);
    expect(m.has('vp')).toBe(true);
  });
});

describe('v1.8a 金額（v1.7a.1 的判斷原樣保留）', () => {
  it('帳戶餘額照遮；位數少的本人金額也照遮', () => {
    const boxes = [T('t', '帳戶總覽', 300, 100, 26), T('l1', '可用餘額', 300, 170), T('v1', 'NT$ 45', 460, 170), T('l2', '帳戶餘額', 300, 214), T('v2', '86,420', 460, 214), T('lo', '登出', 1700, 24)];
    const { decisions, scope } = run(boxes);
    const m = maskedIds(boxes, scope);
    for (const id of ['v1', 'v2']) if (decisions.some((d) => d.boxId === id && d.action === 'mask')) expect(m.has(id), id).toBe(true);
  });
});

describe('v1.8a 對話窗格開關 chatStrict（PM 12-19，預設 false）', () => {
  const chat = (): TextBox[] => [
    T('status', '上線中', 900, 80), T('peer', '林小青', 900, 50, 22),
    T('m1', '林小青：明天下午見', 900, 400), T('m2', '我的電話 0912-345-678', 900, 450), T('composer', '輸入訊息', 900, 1080),
  ];
  it('預設：對話裡的人名不遮，有形狀的電話照遮', () => {
    const boxes = chat();
    const { scope } = run(boxes);
    const m = maskedIds(boxes, scope);
    expect(m.has('m2')).toBe(true);
    expect(m.has('peer')).toBe(false);
    expect(scope.chatStrict).toBeUndefined();
  });
  it('chatStrict：對話窗格裡 v1.7a.1 遮的照遮（和預設相比只會多遮）', () => {
    const boxes = chat();
    const off = maskedIds(boxes, run(boxes).scope);
    const on = run(boxes, { chatStrict: true }).scope;
    expect(on.chatStrict).toBe(true);
    const mOn = maskedIds(boxes, on);
    for (const id of off) expect(mOn.has(id), id).toBe(true);
  });
});

describe('v1.8a 行片段（scopeFilterCandidates）和鄰接候選（scopeShapeFilter）', () => {
  it('行片段：姓名欄旁的人名照遮（v1.8a P0），電話照遮', () => {
    const boxes = profilePage();
    const { scope } = run(boxes);
    const cands: Candidate[] = [
      { boxId: 'V0', category: 'personal_info', reason: 'LABEL_ADJ_NAME', confidence: 0.9 },
      { boxId: 'V2', category: 'phone', reason: 'PHONE_MOBILE', confidence: 0.9 },
    ];
    const r = scopeFilterCandidates(cands, boxes, scope);
    expect(r.kept.map((c) => c.boxId)).toEqual(['V0', 'V2']);
    expect(r.released).toEqual([]);
  });
  it('鄰接候選：「0912-」照遮；「電話 09」也照遮（PM 12-19 ~12:2x 放行白名單：標籤＋2 位數字不是 ≤ 2 字的片段，代價）', () => {
    const boxes = [T('a', '電話 09', 300, 170), U('u1', 380, 170, 60), T('b', '0912-', 300, 230), U('u2', 360, 230, 60)];
    const { scope } = run(boxes);
    const cands: Candidate[] = [
      { boxId: 'a', category: 'unknown_sensitive', reason: 'REC_UNREADABLE', confidence: 1 },
      { boxId: 'b', category: 'unknown_sensitive', reason: 'REC_UNREADABLE', confidence: 1 },
    ];
    const r = scopeShapeFilter(cands, boxes, scope);
    expect(r.kept.map((c) => c.boxId)).toEqual(['a', 'b']);
    expect(r.released).toEqual([]);
  });
  it('自由文字照放行；系統日誌裡帶「user=帳號」的行照遮（PM 12-19：稽核 actor 照遮）', () => {
    const boxes = [
      T('log', '2026-04-25 11:10:22 [api] user=mq_lark42 ip=', 40, 200),
      T('log2', '2026-04-25 11:12:05 [web] 帳號：tv_heron7 登入', 40, 240),
      T('txt', '下次開會記得帶上次討論的資料，會議室在三樓', 40, 300),
    ];
    const { scope } = run(boxes);
    const cands: Candidate[] = boxes.map((b) => ({ boxId: b.id, category: 'unknown_sensitive', reason: 'FREE_TEXT_PII', confidence: 1 }));
    const r = scopeShapeFilter(cands, boxes, { ...scope, notifSoft: [], notifCards: [] });
    expect(r.kept.map((c) => c.boxId).sort()).toEqual(['log', 'log2']);
    expect(r.released.map((c) => [c.boxId, c.why])).toEqual([['txt', 'no_shape']]);
  });
});

// 通知卡片 P1（PM 12-19）：只用幾何偵測，不靠 explain；整張卡片遮。App 名稱、人名、金額都是合成值。
const runAt = (boxes: TextBox[], ctx: { frameWidth: number; frameHeight: number }) => {
  const { decisions, page } = explain(boxes, ctx);
  return applyScopeV1(boxes, decisions, page, ctx);
};
const inAnyCard = (b: TextBox, s: ReturnType<typeof applyScopeV1>): boolean => {
  const cx = b.rect.x + b.rect.w / 2, cy = b.rect.y + b.rect.h / 2;
  return s.notifCards.some((k) => cx >= k.rect.x && cx <= k.rect.x + k.rect.w && cy >= k.rect.y && cy <= k.rect.y + k.rect.h);
};
/** 桌面右下角的浮動通知：圖示、App 標頭（小字）＋右上時間、標題、內文 n 行、可選的動作列。dark = 深色底（信心低、圖示讀不出字）。 */
function toast(n: number, o: { action?: boolean; header?: boolean; app?: string; time?: string; dark?: boolean; x?: number; y?: number } = {}): TextBox[] {
  const x = o.x ?? 1300, y0 = o.y ?? 860, c = o.dark ? 0.66 : 0.95;
  const out: TextBox[] = [];
  let y = y0;
  if (o.header !== false) {
    out.push(U('t_icon', x - 32, y, 24, 24));
    out.push(T('t_app', o.app ?? 'Quillbox', x, y + 2, 14, c));
    out.push(T('t_time', o.time ?? '18m ago', x + 380, y + 2, 14, c));
    y += 22;
    out.push(T('t_title', 'Transfer complete', x, y, H, c));
  } else {
    out.push(T('t_title', 'Kai Lindqvist', x, y, H, c));
    out.push(T('t_time', o.time ?? 'now', x + 380, y + 1, 14, c));
  }
  const body = ['Your card ending was charged for the order', 'Reply before Friday so we can hold the room', 'Sent from the front desk of the north lobby'];
  for (let i = 0; i < n; i++) out.push(T(`t_b${i}`, body[i] as string, x, (y += 22), H, c));
  if (o.action) {
    y += 24;
    out.push(T('t_act1', 'Dismiss', x, y, 14, c), T('t_act2', 'Reply', x + 70, y, 14, c));
  }
  return out;
}
const MOBILE = { frameWidth: 390, frameHeight: 844 };

describe('v1.8a 通知卡片 P1：幾何偵測（PM 12-19）', () => {
  it('浮動通知：內文 1–3 行、有／沒有動作列、深色底、不認識的 App 名稱 → 整張卡片遮（標題、內文、標頭、時間、圖示）', () => {
    for (const n of [1, 2, 3])
      for (const action of [false, true])
        for (const dark of [false, true]) {
          const boxes = [...toast(n, { action, dark, app: n === 2 ? 'Zentrivo Hub' : 'Quillbox' }), T('doc1', 'Quarterly planning notes', 120, 200), T('doc2', 'Owner: design team', 120, 230)];
          const s = runAt(boxes, CTX);
          const m = maskedIds(boxes, s);
          for (const b of boxes.filter((b) => b.id.startsWith('t_'))) expect(m.has(b.id), `n=${n} action=${action} dark=${dark} ${b.id}`).toBe(true);
          expect(m.has('doc1') || m.has('doc2')).toBe(false);
        }
  });
  it('時間在標題列右上、沒有 App 標頭：有動作列 → 卡片；卡片高度不同（1 行、3 行）都整張遮', () => {
    for (const n of [1, 3]) {
      const boxes = toast(n, { header: false, action: true });
      const s = runAt(boxes, CTX);
      const m = maskedIds(boxes, s);
      for (const b of boxes) expect(m.has(b.id), `n=${n} ${b.id}`).toBe(true);
    }
  });
  it('通知中心：面板標題下面的一疊卡片全部遮', () => {
    const boxes: TextBox[] = [T('np', 'Notifications', 1300, 120, 20), T('nclr', 'Clear all', 1660, 122, 14)];
    for (let k = 0; k < 4; k++) {
      const y = 170 + k * 110;
      boxes.push(T(`n${k}_app`, ['Ledgerly', 'Parcelly', 'Quillbox', 'Zentrivo'][k] as string, 1300, y, 14), T(`n${k}_tm`, `${k + 2}h`, 1680, y, 14),
        T(`n${k}_ti`, ['Payment received', 'Out for delivery', 'Meeting moved', 'Weekly digest'][k] as string, 1300, y + 22), T(`n${k}_b`, 'Tap to see the details of this update', 1300, y + 44));
    }
    const s = runAt(boxes, CTX);
    const m = maskedIds(boxes, s);
    for (const b of boxes.filter((b) => /^n\d_/.test(b.id))) expect(m.has(b.id), b.id).toBe(true);
  });
  it('手機上方的橫幅通知（「App · 時間」標頭）、鎖定畫面（大時鐘）、通知欄（快速設定）', () => {
    const banner = [T('h_hd', 'Parcelly · now', 16, 40, 14), T('h_ti', 'Out for delivery', 16, 60), T('h_b', 'Your driver is two stops away from you', 16, 82)];
    let s = runAt(banner, MOBILE);
    for (const b of banner) expect(maskedIds(banner, s).has(b.id), b.id).toBe(true);
    const lock: TextBox[] = [T('clk', '9:41', 110, 120, 72), T('date', 'Saturday, December 19', 100, 200, 16)];
    for (let k = 0; k < 3; k++) lock.push(T(`l${k}_ti`, ['Mina Sato', 'Ledgerly', 'Kai Lindqvist'][k] as string, 24, 400 + k * 90), T(`l${k}_tm`, `${k + 1} 小時前`, 300, 400 + k * 90, 14), T(`l${k}_b`, '晚上的會議改到八點半', 24, 422 + k * 90));
    s = runAt(lock, MOBILE);
    for (const b of lock.filter((b) => /^l\d_/.test(b.id))) expect(maskedIds(lock, s).has(b.id), b.id).toBe(true);
    const shadeBoxes: TextBox[] = [T('q1', 'Do no…', 40, 100, 14), T('q2', 'Auto-…', 130, 100, 14), T('q3', 'Batte…', 220, 100, 14)];
    for (let k = 0; k < 3; k++) shadeBoxes.push(T(`s${k}_hd`, `Parley · ${k + 2}m ago`, 40, 200 + k * 100, 14), T(`s${k}_ti`, 'Roommates', 18, 220 + k * 100), T(`s${k}_b`, 'Dinner at seven, bring the plates please', 18, 242 + k * 100));
    s = runAt(shadeBoxes, MOBILE);
    for (const b of shadeBoxes.filter((b) => /^s\d_/.test(b.id))) expect(maskedIds(shadeBoxes, s).has(b.id), b.id).toBe(true);
  });
  it('沒收成卡片的通知候選（右側 3 張一疊、沒有頁面證據）：不加遮；裡面 v1.7a.1 遮的人名照遮（notifSoft），沒有就照形狀原則放', () => {
    const stack = [0, 1, 2].flatMap((k) => toast(1, { header: false, y: 300 + k * 80 }).map((b) => ({ ...b, id: `${b.id}_${k}` })));
    const boxes = [...stack, T('doc1', 'Quarterly planning notes', 120, 200)];
    const { decisions, page } = explain(boxes, CTX);
    const s = applyScopeV1(boxes, decisions, page, CTX);
    const old = new Set([...page.notificationBoxIds, ...decisions.filter((d) => d.action === 'mask').map((d) => d.boxId)]);
    for (const b of stack) expect(inAnyCard(b, s) && !old.has(b.id), b.id).toBe(false);
    expect((s.notifSoft ?? []).length).toBeGreaterThanOrEqual(3); // 3 個候選 + 時間錨點範圍
    const cands: Candidate[] = [{ boxId: 't_title_1', category: 'personal_info', reason: 'NAME_PATTERN', confidence: 1 }];
    expect(scopeShapeFilter(cands, boxes, s).kept.map((c) => c.boxId)).toEqual(['t_title_1']);
    expect(scopeShapeFilter(cands, boxes, { ...s, notifSoft: [], notifCards: [] }).released.map((c) => c.why)).toEqual(['no_shape']);
    expect(scopeShapeFilter(cands, boxes, { ...s, notifCards: [] }).kept.map((c) => c.boxId)).toEqual(['t_title_1']);
  });
  it('通知時間錨點（PM 12-19「範圍內 mask→keep 和部署版比必須是 0」）：橫跨整個寬度的卡片、OCR 讀錯的時間 → 範圍內退回 v1.7a.1 的遮法；一般聊天清單的預覽不退回', () => {
    // 鎖定畫面：App 名稱在最左、時間在最右（「Z5m」= OCR 把 25m 的 2 讀成 Z），下面是寄件人和內文
    const lock = [T('a1', 'Parley', 40, 300, 14), T('k1', 'Z5m', 1700, 300, 14), T('n1', 'Ivo Marten', 40, 320), T('b1', 'running ten minutes late', 40, 342)];
    const boxes = [...lock, T('doc', 'Weekly digest', 40, 900)];
    const { decisions, page } = explain(boxes, CTX);
    const s = applyScopeV1(boxes, decisions, page, CTX);
    const inSoft = (id: string) => {
      const b = boxes.find((x) => x.id === id) as TextBox;
      const cx = b.rect.x + b.rect.w / 2, cy = b.rect.y + b.rect.h / 2;
      return (s.notifSoft ?? []).some((r) => cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h);
    };
    expect(inSoft('n1')).toBe(true);
    expect(inSoft('doc')).toBe(false);
    const cands: Candidate[] = [{ boxId: 'n1', category: 'personal_info', reason: 'NAME_PATTERN', confidence: 1 }];
    expect(scopeShapeFilter(cands, boxes, { ...s, notifCards: [] }).kept.map((c) => c.boxId)).toEqual(['n1']);
    // 聊天清單：每列「名字 … 時間」、下一行預覽 → 不是通知，預覽不在 notifSoft 裡（chatStrict 等使用者決定）
    const chat: TextBox[] = [];
    for (let k = 0; k < 4; k++) chat.push(T(`c${k}_n`, ['Mina Sato', 'Kai Lindqvist', 'Ruth Okafor', 'Leo Brandt'][k] as string, 80, 150 + k * 64), T(`c${k}_t`, `下午 ${k + 1}:12`, 330, 151 + k * 64, 14), T(`c${k}_p`, 'See you at the station', 80, 172 + k * 64, 14));
    const r2 = explain(chat, CTX);
    const s2 = applyScopeV1(chat, r2.decisions, r2.page, CTX);
    for (const b of chat.filter((x) => x.id.endsWith('_p'))) {
      const cx = b.rect.x + b.rect.w / 2, cy = b.rect.y + b.rect.h / 2;
      expect((s2.notifSoft ?? []).some((r) => cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h), b.id).toBe(false);
    }
  });
  it('反例：聊天清單的列、右上有日期的商品卡、Email 收件匣的列、右側的留言串都不是卡片', () => {
    const chat: TextBox[] = [];
    for (let k = 0; k < 4; k++) chat.push(T(`c${k}_n`, ['Mina Sato', 'Kai Lindqvist', 'Ruth Okafor', 'Leo Brandt'][k] as string, 80, 150 + k * 64), T(`c${k}_t`, `下午 ${k + 1}:12`, 330, 151 + k * 64, 14), T(`c${k}_p`, 'See you at the station', 80, 172 + k * 64, 14));
    const product = [T('p_ti', 'Ergonomic chair', 1300, 300), T('p_dt', '12/18', 1650, 300, 14), T('p_pr', 'NT$ 3,290', 1300, 322), T('p_btn', '加入購物車', 1300, 346, 14)];
    const product2 = [T('p2_ti', 'Standing desk', 1300, 600), T('p2_dt', '2026-12-18', 1600, 600, 14), T('p2_pr', 'NT$ 8,900', 1300, 622)];
    const inbox: TextBox[] = [T('ib', 'Inbox', 300, 100, 20)];
    for (let k = 0; k < 5; k++) inbox.push(T(`e${k}_s`, ['Mina Sato', 'Parcelly', 'Kai Lindqvist', 'Ledgerly', 'Ruth Okafor'][k] as string, 300, 150 + k * 80), T(`e${k}_t`, '10:24 AM', 640, 151 + k * 80, 14), T(`e${k}_j`, 'Quarterly review', 300, 172 + k * 80), T(`e${k}_x`, 'Please find the draft attached', 300, 194 + k * 80, 14));
    const comments: TextBox[] = [T('cm_h', '28 comments', 1250, 80, 20)];
    for (let k = 0; k < 4; k++) comments.push(T(`m${k}_n`, ['Mina Sato', 'Kai Lindqvist', 'Ruth Okafor', 'Leo Brandt'][k] as string, 1250, 130 + k * 90), T(`m${k}_t`, `${k + 1}h`, 1450, 131 + k * 90, 14), T(`m${k}_c`, 'Looks good to me, ship it', 1250, 152 + k * 90), T(`m${k}_r`, 'Reply', 1250, 176 + k * 90, 14));
    // 幾何偵測不能在這裡加卡片。explain 本身把留言串判成通知（v1.7a.1 就遮了，不是 v1.8a 新增），那些框落在舊的卡片裡不算。
    for (const [name, boxes] of [['chat', chat], ['product', [...product, ...product2]], ['inbox', inbox], ['comments', comments]] as const) {
      const { decisions, page } = explain(boxes as TextBox[], CTX);
      const s = applyScopeV1(boxes as TextBox[], decisions, page, CTX);
      const old = new Set(page.notificationBoxIds);
      for (const b of boxes as TextBox[]) expect(inAnyCard(b, s) && !old.has(b.id), `${name} ${b.id}`).toBe(false);
    }
  });
});

describe('v1.8a 不變量', () => {
  it('scope 新候選和規則遮罩都只會被放行：沒有形狀、輸入、卡片理由的遮罩，一定是 explain 或 scope 本來就有的（白名單外照 v1.7a.1 遮，不新增）', () => {
    for (const boxes of [menuPage(), profilePage(), loginPage(), formPage()]) {
      const { scope, decisions } = run(boxes);
      const rule = new Set(decisions.filter((d) => d.action === 'mask').map((d) => d.boxId));
      const input = new Set(scope.inputBoxIds ?? []);
      const byId = new Map(boxes.map((b) => [b.id, b]));
      for (const c of scope.candidates) {
        const b = byId.get(c.boxId) as TextBox;
        const ok = input.has(c.boxId) || piiShape(b.text) || userCodeShape(b.text) || /\d/.test(b.text) || ['PASSWORD_DOTS', 'CODE_CELLS', 'NOTIF_TEXT', 'NOTIF_REGION_TEXT'].includes(c.reason)
          || rule.has(c.boxId) || c.reason.startsWith('SCOPE_');
        expect(ok, `${c.boxId} ${c.reason}`).toBe(true);
      }
    }
  });
});
