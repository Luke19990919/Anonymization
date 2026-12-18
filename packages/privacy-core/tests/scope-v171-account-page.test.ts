// v1.7a.1 D-B1（使用者 12-19：餘額查詢頁只遮帳號和那幾個餘額金額，logo、選單、功能、注意事項都不遮）。版型照 QA 第 28 頁（銀行帳戶總覽）的形狀，
// 銀行名、帳號、金額、文字都是虛構的。
import { describe, expect, it } from 'vitest';
import { applyScopeV1, explain, regionOf, scopeFilterCandidates, type TextBox } from '../src/index.js';

const CTX = { frameWidth: 1786, frameHeight: 1161 };
const T = (id: string, text: string, x: number, y: number, w = 70, h = 24, confidence = 0.98): TextBox => ({ id, text, confidence, fontPx: h * 0.8, rect: { x, y, w, h } });
const U = (id: string, x: number, y: number, w: number, h: number, text = ''): TextBox => ({ id, text, confidence: 0.2, fontPx: h * 0.8, rect: { x, y, w, h } });
const run = (boxes: TextBox[]) => {
  const { decisions, page } = explain(boxes, CTX);
  return { decisions, page, scope: applyScopeV1(boxes, decisions, page, CTX) };
};
const masked = (s: ReturnType<typeof applyScopeV1>) => new Set(s.candidates.map((c) => c.boxId));

/** 虛構銀行的帳戶總覽：上方導覽、左側選單（圖示 + 字）、帳戶表（帳戶類別、帳號、幣別、帳戶餘額、可用餘額、操作）、合計、注意事項。 */
function overview(extra: TextBox[] = [], drop: string[] = []): TextBox[] {
  const rows = [
    ['活期儲蓄存款', '018-442-610385-7', 'TWD', '86,420', '86,420'],
    ['綜合存款', '018-442-610386-4', 'TWD', '152,300', '150,000'],
    ['數位帳戶', '018-905-221476-1', 'TWD', '23,815', '23,815'],
    ['外幣活期存款', '018-442-733019-6', 'USD', '3,250.75', '3,250.75'],
  ];
  const boxes: TextBox[] = [
    T('logo', '松濤銀行', 70, 6, 98, 32), T('hello', '您好，歡迎回來', 1093, 8, 101, 24), T('logout', '登出', 1602, 18, 39, 27),
    T('nav_home', '首頁', 264, 74, 41, 27), T('nav_acct', '帳戶', 339, 73, 40, 27), T('nav_xfer', '轉帳', 413, 74, 42, 26), T('nav_pay', '繳費', 487, 74, 41, 26),
    T('nav_card', '信用卡', 562, 74, 55, 26), T('nav_fx', '外匯', 650, 74, 42, 26), T('nav_inv', '投資理財', 726, 75, 69, 24), T('nav_loan', '貸款', 830, 74, 42, 27), T('nav_set', '設定', 904, 74, 41, 26),
    T('my', '我的帳戶', 17, 123, 66, 25), T('crumb', '餘額查詢', 274, 144, 106, 34),
    T('menu1', '帳戶總覽', 50, 157, 72, 25), U('icon1', 24, 160, 27, 25, '品'), T('menu2', '交易明細', 50, 255, 72, 24),
    T('menu3', '繳費/繳稅', 51, 447, 86, 27), U('icon3', 28, 456, 19, 15), T('menu4', '定期存款', 52, 496, 70, 25), U('icon4', 25, 547, 25, 26, '口'),
    T('h_type', '帳戶類別', 297, 274, 66, 24), T('h_acct', '帳號', 553, 273, 39, 26), T('h_cur', '幣別', 850, 273, 40, 26), T('h_bal', '帳戶餘額', 1149, 274, 66, 24), T('h_avail', '可用餘額', 1446, 274, 67, 24), T('h_op', '操作', 1575, 272, 41, 27),
    T('total_l', '臺幣資產合計（含外幣折合）', 298, 530, 191, 23), T('total_v', 'NT$ 357,220', 1405, 530, 107, 23),
    T('notes', '注意事項', 296, 592, 78, 28),
    T('n1', '1.本頁顯示之帳戶餘額為查詢當時之資料，如有交易尚在處理中，實際可用餘額以交易完成後為準。', 296, 630, 1138, 20),
    T('n4', '4.非約定帳戶轉帳每筆上限新臺幣5萬元、每日累計上限10萬元、每月累計上限20萬元。', 297, 704, 1024, 19),
    T('n5', '5.網路銀行每日23:50至翌日00:10為系統日切時間，期間部分交易暫停服務。', 297, 728, 1011, 19),
    T('n7', '7.本行不會以電話、簡訊或電子郵件要求您提供網路銀行密碼、OTP驗證碼或操作轉帳。', 297, 776, 926, 19),
  ];
  rows.forEach(([type, acct, cur, bal, avail], i) => {
    const y = 316 + 43 * i;
    boxes.push(T(`r${i}_type`, type as string, 297, y, 98, 24), T(`r${i}_acct`, acct as string, 554, y + 2, 131, 20), T(`r${i}_cur`, cur as string, 850, y, 46, 25),
      T(`r${i}_bal`, bal as string, 1150, y, 64, 24), T(`r${i}_avail`, avail as string, 1448, y, 64, 24), T(`r${i}_op`, '明細', 1576, y, 40, 26));
  });
  return [...boxes.filter((b) => !drop.includes(b.id)), ...extra];
}
const ACCTS = ['r0_acct', 'r1_acct', 'r2_acct', 'r3_acct'];
const MONEY = ['r0_bal', 'r0_avail', 'r1_bal', 'r1_avail', 'r2_bal', 'r2_avail', 'r3_bal', 'r3_avail', 'total_v'];

describe('v1.7a.1 D-B1 本人帳戶頁（銀行帳戶總覽）', () => {
  it('判定成本人帳戶頁；帳號和餘額金額照遮', () => {
    const { scope } = run(overview());
    expect(scope.accountPage).toBe(true);
    const m = masked(scope);
    for (const id of [...ACCTS, ...MONEY]) expect(m.has(id), id).toBe(true);
  });

  it('導覽、選單、帳戶類別、表頭、注意事項不遮', () => {
    const { scope } = run(overview());
    const m = masked(scope);
    for (const id of ['logo', 'hello', 'nav_home', 'nav_acct', 'nav_xfer', 'nav_pay', 'nav_card', 'nav_fx', 'nav_inv', 'nav_loan', 'nav_set', 'my', 'crumb', 'menu1', 'menu2', 'menu3', 'menu4',
      'h_type', 'h_acct', 'h_cur', 'h_bal', 'h_avail', 'r0_type', 'r1_type', 'r2_type', 'r3_type', 'notes', 'n1', 'n4', 'n5', 'n7']) expect(m.has(id), id).toBe(false);
  });

  it('讀不出字的圖示不在區域裡；帳號、餘額那一列裡讀不出字的格子在區域裡', () => {
    const cell = U('r1_unread', 980, 359, 60, 22);
    const boxes = overview([cell]);
    const { scope } = run(boxes);
    const by = new Map(boxes.map((b) => [b.id, b]));
    for (const id of ['icon1', 'icon3', 'icon4']) expect(regionOf(by.get(id)!, scope.regions), id).toBe(null);
    expect(regionOf(cell, scope.regions)).not.toBe(null);
  });

  it('格式型個資照遮：注意事項裡的個人手機、email', () => {
    const { scope } = run(overview([T('n9', '9.如有疑問請聯絡專員 0912-345-678 或 wu.chenghan@example.com', 297, 850, 900, 19)]));
    expect(scope.accountPage).toBe(true);
    expect(masked(scope).has('n9')).toBe(true);
  });

  it('句子裡的本人餘額照遮（≥ 3 位數字的長句不放行）：「Your current balance is $1,531…」「您的可用餘額為 NT$ 899…」', () => {
    for (const text of ['Your current balance is $1,531. Contact support with any questions.', '提醒您：您的帳戶可用餘額為 NT$ 899，如有疑問請洽客服專線。']) {
      const { scope, decisions } = run(overview([T('s1', text, 297, 850, 900, 19)]));
      expect(scope.accountPage).toBe(true);
      expect(decisions.find((d) => d.boxId === 's1')?.reason, text).toBe('BALANCE_LABEL_INLINE');
      expect(masked(scope).has('s1'), text).toBe(true);
    }
  });

  it('通知卡片照遮', () => {
    const { scope } = run(overview([T('nt_h', '松濤銀行 · 剛剛', 1480, 900, 200, 20), T('nt_b', '您的帳戶 018-442-610385-7 轉入 NT$ 2,000', 1480, 924, 280, 20)]));
    expect(masked(scope).has('nt_b')).toBe(true);
  });

  it('行片段（web）也走同一套放行：注意事項的長句不遮，帳號照遮', () => {
    const boxes = overview();
    const { scope } = run(boxes);
    const r = scopeFilterCandidates([
      { boxId: 'n4', category: 'balance', reason: 'BALANCE_LABEL_INLINE', confidence: 1 },
      { boxId: 'menu3', category: 'input_field', reason: 'FORM_PAGE_INPUT', confidence: 1 },
      { boxId: 'r0_acct', category: 'account', reason: 'ACCOUNT_PATTERN', confidence: 1 },
    ], boxes, scope);
    expect(r.kept.map((c) => c.boxId)).toEqual(['r0_acct']);
  });

  it('反例：沒有帳號格式 → 不是本人帳戶頁（照 v1.7a）', () => {
    const { scope } = run(overview([], ACCTS));
    expect(scope.accountPage).toBe(undefined);
  });

  it('反例：餘額欄的金額只有 1 個 → 不是本人帳戶頁', () => {
    const { scope } = run(overview([], ['r0_avail', 'r1_bal', 'r1_avail', 'r2_bal', 'r2_avail', 'r3_bal', 'r3_avail']));
    expect(scope.accountPage).toBe(undefined);
  });

  it('反例：沒有帳戶檢視的詞（帳戶總覽、帳戶餘額、可用餘額）→ 不是本人帳戶頁', () => {
    const boxes = overview([], ['menu1', 'h_bal', 'h_avail']).map((b) => (b.id === 'n1' ? { ...b, text: '1.本頁資料為查詢當時之資料。' } : b));
    const { scope } = run(boxes);
    expect(scope.accountPage).toBe(undefined);
  });

  it('反例：有人名（第三方的名冊）→ 不是本人帳戶頁', () => {
    const { scope } = run(overview([T('nm1', '戶名：王小明', 1700, 316, 80, 24), T('nm2', '戶名：陳美玲', 1700, 359, 80, 24)]));
    expect(scope.accountPage).toBe(undefined);
  });

  it('反例：登入頁不受影響（v1.7a 的登入頁判定優先）', () => {
    const boxes = [T('lab_uc', '使用者代號', 800, 260, 100), T('val_uc', 'kx72mq9', 920, 260, 90), T('lab_pw', '密碼', 800, 320, 40), U('val_pw', 920, 320, 110, 20), T('btn', '登入', 940, 450, 60, 28)];
    const { scope } = run(boxes);
    expect(scope.loginPage).toBe(true);
    expect(scope.accountPage).toBe(undefined);
  });
});
