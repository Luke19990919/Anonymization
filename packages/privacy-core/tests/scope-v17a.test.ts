// v1.7a「基本遮蔽」（使用者 12-18：「圖片不用遮，不用那麼苛刻，先把基本該遮的遮好」；登入頁只遮 4 個輸入欄位）。
// 設計：core/v17/V17-DESIGN.md、core/login/LOGIN-DESIGN.md。所有文字都是虛構的。
import { describe, expect, it } from 'vitest';
import { applyScopeV1, explain, regionOf, scopeFilterCandidates, type Candidate, type Category, type Region, type TextBox } from '../src/index.js';

const CTX = { frameWidth: 1280, frameHeight: 800 };
const T = (id: string, text: string, x: number, y: number, w = 90, h = 20, confidence = 0.97): TextBox => ({ id, text, confidence, fontPx: h * 0.8, rect: { x, y, w, h } });
/** 讀不出字的框（前端的定義：空字串或信心 < 0.6）。 */
const U = (id: string, x: number, y: number, w: number, h: number): TextBox => ({ id, text: '', confidence: 0.1, fontPx: h * 0.8, rect: { x, y, w, h } });
const run = (boxes: TextBox[]) => {
  const { decisions, page } = explain(boxes, CTX);
  return { decisions, scope: applyScopeV1(boxes, decisions, page, CTX) };
};
const masked = (s: ReturnType<typeof applyScopeV1>) => new Set(s.candidates.map((c) => c.boxId));

/** 虛構銀行的登入頁：導覽、橫幅（活存、定存的行銷字）、圖片、logo、右側登入表單、頁尾（個人電話和 email 當安全網）。 */
const nav = [T('nav1', '信用卡', 120, 20, 60), T('nav2', '存款', 200, 20, 40), T('nav3', '轉帳', 260, 20, 40), T('nav4', '繳費', 320, 20, 40), T('nav5', '紅利點數', 380, 20, 80)];
const promo = [T('promo1', '活存最高 5%', 100, 120, 160, 28), T('promo2', '外幣定存 美元 6 個月', 100, 180, 220, 24)];
const images = [U('logo', 20, 14, 80, 36), U('banner', 100, 240, 520, 260), U('icon1', 120, 540, 48, 48)];
const form = [
  T('lab_id', '身分證字號', 800, 200, 100), T('val_id', 'A123456789', 920, 200, 130),
  T('lab_uc', '使用者代號', 800, 260, 100), T('val_uc', 'kx72mq9', 920, 260, 90),
  T('lab_pw', '密碼', 800, 320, 40), U('val_pw', 920, 320, 110, 20),
  T('lab_cap', '圖形驗證碼', 800, 380, 100), T('val_cap', '4821', 920, 380, 50), U('cap_img', 1100, 372, 110, 36),
  T('btn', '登入', 940, 450, 60, 28),
];
const footer = [T('ft_phone', '0935-271-846', 100, 720, 140), T('ft_mail', 'wu.chenghan@example.com', 300, 720, 240)];
const LOGIN = [...nav, ...promo, ...images, ...form, ...footer];

describe('v1.7a 登入頁', () => {
  it('判定成登入頁；行銷字的活存、定存不影響（QA 12-18）', () => {
    expect(run(LOGIN).scope.loginPage).toBe(true);
  });

  it('區域只有欄位：沒有整頁的 page、finance（判斷用的也沒有），也不加自己的錢', () => {
    const { scope } = run(LOGIN);
    expect(scope.regions.every((r) => r.kind === 'field' || r.kind === 'notif')).toBe(true);
    expect(scope.judgeRegions.some((r) => r.kind === 'page' || r.kind === 'finance')).toBe(false);
    expect(scope.candidates.some((c) => c.reason === 'SCOPE_OWN_MONEY')).toBe(false);
  });

  it('讀不出字的框：密碼點點在區域內；logo、橫幅圖片、圖示、驗證碼圖片都在區域外（D-L1）', () => {
    const { scope } = run(LOGIN);
    const by = new Map(LOGIN.map((b) => [b.id, b]));
    expect(regionOf(by.get('val_pw')!, scope.regions)).not.toBe(null);
    for (const id of ['logo', 'banner', 'icon1', 'cap_img']) expect(regionOf(by.get(id)!, scope.regions), id).toBe(null);
  });

  it('4 個輸入欄位的值都遮；頁尾的個人電話和 email 照遮（安全網）', () => {
    const { scope } = run(LOGIN);
    const m = masked(scope);
    for (const id of ['val_id', 'val_uc', 'val_cap', 'ft_phone', 'ft_mail']) expect(m.has(id), id).toBe(true);
  });

  it('導覽、橫幅文字、標籤、按鈕不遮', () => {
    const { scope } = run(LOGIN);
    const m = masked(scope);
    for (const id of ['nav1', 'nav2', 'nav3', 'nav4', 'nav5', 'promo1', 'promo2', 'lab_id', 'lab_uc', 'lab_pw', 'lab_cap', 'btn']) expect(m.has(id), id).toBe(false);
  });

  it('OUT 區域是表單外的帶狀區域，表單的框都不在裡面', () => {
    const { scope } = run(LOGIN);
    expect(scope.outRegions.length).toBeGreaterThan(0);
    expect(scope.outRegions.every((o) => o.kind === 'login')).toBe(true);
    const inOut = (b: TextBox) => scope.outRegions.some((o) => {
      const cx = b.rect.x + b.rect.w / 2, cy = b.rect.y + b.rect.h / 2;
      return cx >= o.rect.x && cx <= o.rect.x + o.rect.w && cy >= o.rect.y && cy <= o.rect.y + o.rect.h;
    });
    for (const b of form.filter((b) => b.id.startsWith('val_'))) expect(inOut(b), b.id).toBe(false);
    expect(inOut(promo[0]!)).toBe(true);
  });

  it('表單外的 finance 類放行（宣傳的金額）；region 類照遮（表單外 S 清單：上次登入 IP、人名、帳號）；anywhere 類照遮', () => {
    const { scope } = run(LOGIN);
    const cands: Candidate[] = [
      { boxId: 'promo1', category: 'unknown_sensitive', reason: 'UNKNOWN_AMOUNT_DEFAULT_MASK', confidence: 0.5 },
      { boxId: 'promo2', category: 'personal_info', reason: 'NAME_PATTERN', confidence: 0.6 },
      { boxId: 'ft_phone', category: 'phone', reason: 'PHONE_MOBILE', confidence: 0.9 },
      { boxId: 'val_uc', category: 'account', reason: 'ACCOUNT_SHAPE', confidence: 0.6 },
    ];
    const r = scopeFilterCandidates(cands, LOGIN, scope);
    // v1.8a（使用者 12-19：人名不遮）：表單外的人名（promo2）沒有個資形狀 → no_shape 放行
    expect(r.released.map((x) => x.boxId).sort()).toEqual(['promo1', 'promo2']);
    expect(r.released.find((x) => x.boxId === 'promo2')?.why).toBe('no_shape');
    expect(r.kept.map((x) => x.boxId).sort()).toEqual(['ft_phone', 'val_uc']);
  });

  const notLogin: [string, TextBox[]][] = [
    ['有「帳戶總覽」（已登入的頁面）', [...LOGIN, T('acct', '帳戶總覽', 120, 80, 100)]],
    ['有「登出」', [...LOGIN.filter((b) => b.id !== 'btn'), T('out', '登出', 1180, 20, 40)]],
    ['改密碼頁（新密碼、確認密碼）', [...LOGIN, T('npw', '新密碼', 800, 500, 60), T('cpw', '確認密碼', 800, 560, 80)]],
    ['註冊頁（有姓名欄）', [...LOGIN, T('nm', '姓名', 800, 140, 40)]],
    ['只有「上次登入時間」，沒有登入按鈕', [...LOGIN.filter((b) => b.id !== 'btn'), T('last', '上次登入時間', 800, 450, 120)]],
    // 驗證碼的值被規則判成 PASSWORD_LABEL_ADJ 也算 L1（OTP 登入頁），所以兩個都拿掉
    ['沒有密碼欄，也沒有驗證碼欄', LOGIN.filter((b) => !['lab_pw', 'val_pw', 'lab_cap', 'val_cap', 'cap_img'].includes(b.id))],
  ];
  for (const [name, boxes] of notLogin) {
    it(`反例：${name} → 不是登入頁（照 v1.6.1，fail-closed）`, () => {
      expect(run(boxes).scope.loginPage).toBe(false);
    });
  }
});

describe('v1.7a 登入頁：QA 第 25 頁的兩種誤判（PM 12-18）', () => {
  // 驗證碼圖片被 OCR 讀成「0000」；公告列表的「定存利率牌告」「客服專線維護時段」和日期被規則判成 BALANCE_LABEL_INLINE。
  // 規則的誤判在這裡用假的 decision 模擬（規則層不在 v1.7a 的範圍）
  const P25 = [
    ...LOGIN.filter((b) => b.id !== 'cap_img'),
    T('cap_img0', '0000', 1100, 372, 80, 36, 0.7),
    T('ann1', '定存利率牌告', 100, 600, 130), T('ann1d', '2026/12/18', 400, 600, 100),
    T('ann2', '客服專線維護時段', 100, 640, 160), T('ann2d', '2026/12/20 01:00~05:00', 400, 640, 200),
  ];
  type Dec = ReturnType<typeof explain>['decisions'][number];
  const fake = (id: string, reason: string, category: Category = 'account'): Dec => ({ boxId: id, action: 'mask', reason, category, confidence: 0.7, boxRole: 'content' });
  const runFake = (boxes: TextBox[], extra: Dec[]) => {
    const { decisions, page } = explain(boxes, CTX);
    const ids = new Set(extra.map((d) => d.boxId));
    const ds = [...decisions.filter((d) => !ids.has(d.boxId)), ...extra];
    return applyScopeV1(boxes, ds, page, CTX);
  };
  const misfires = [fake('cap_img0', 'LABEL_ADJ_ACCOUNT'), fake('ann1', 'BALANCE_LABEL_INLINE', 'balance'), fake('ann1d', 'BALANCE_LABEL_INLINE', 'balance'), fake('ann2', 'BALANCE_LABEL_INLINE', 'balance'), fake('ann2d', 'BALANCE_LABEL_INLINE', 'balance')];

  it('公告上的本人的錢的誤判不影響登入頁的判定（L3）', () => {
    expect(runFake(P25, misfires).loginPage).toBe(true);
  });
  it('驗證碼圖片和公告的誤判放行（outClass login）；4 個輸入欄位和頁尾的個人電話、email 照遮', () => {
    const s = runFake(P25, misfires);
    const m = masked(s);
    for (const id of ['cap_img0', 'ann1', 'ann1d', 'ann2', 'ann2d']) expect(m.has(id), id).toBe(false);
    expect(s.loginReleaseIds).toEqual(['ann1', 'ann1d', 'ann2', 'ann2d', 'cap_img0']);
    for (const r of s.released.filter((x) => s.loginReleaseIds.includes(x.boxId))) expect(r.outClass).toBe('login');
    for (const id of ['val_id', 'val_uc', 'val_cap', 'ft_phone', 'ft_mail']) expect(m.has(id), id).toBe(true);
    expect(regionOf(P25.find((b) => b.id === 'cap_img0')!, s.regions)).toBe(null);
  });
  it('驗證碼的輸入框還沒填：右邊第一個框就是被讀成「0000」的高圖片 → 不算值、放行；區域截在它左緣', () => {
    const boxes = P25.filter((b) => b.id !== 'val_cap');
    const s = runFake(boxes, misfires);
    expect(s.loginPage).toBe(true);
    expect(masked(s).has('cap_img0')).toBe(false);
    expect(s.loginReleaseIds.includes('cap_img0')).toBe(true);
    expect(regionOf(boxes.find((b) => b.id === 'cap_img0')!, s.regions)).toBe(null);
    for (const id of ['val_id', 'val_uc', 'ft_phone', 'ft_mail']) expect(masked(s).has(id), id).toBe(true);
  });
  it('和標籤一樣高的「0000」分不出是圖片還是打進去的值 → 照舊當成值遮（多遮，不漏）', () => {
    const boxes = [...P25.filter((b) => b.id !== 'val_cap' && b.id !== 'cap_img0'), T('cap_flat', '0000', 920, 380, 50, 20, 0.7)];
    const s = runFake(boxes, [...misfires.filter((d) => d.boxId !== 'cap_img0'), fake('cap_flat', 'LABEL_ADJ_ACCOUNT')]);
    expect(s.loginReleaseIds.includes('cap_flat')).toBe(false);
    expect(masked(s).has('cap_flat')).toBe(true);
  });
  it('真的本人的錢（帳戶餘額旁的金額，沒有公告或行銷字）→ 不是登入頁，照 v1.6.1', () => {
    const boxes = [...P25, T('bal', '可用餘額 NT$ 52,310', 100, 680, 200)];
    expect(runFake(boxes, [...misfires, fake('bal', 'BALANCE_LABEL_INLINE', 'balance')]).loginPage).toBe(false);
  });
  it('公告裡有「您的」「帳戶」「餘額」→ 不算誤判：不是登入頁，照 v1.6.1', () => {
    const boxes = [...P25, T('bal2', '通知：您的帳戶餘額 NT$ 52,310', 100, 680, 260)];
    expect(runFake(boxes, [...misfires, fake('bal2', 'BALANCE_LABEL_INLINE', 'balance')]).loginPage).toBe(false);
  });
  it('驗證碼欄以外的英數字框不會被當成驗證碼圖片（身分證字號欄右邊的框照遮）', () => {
    const boxes = [...P25, T('id_tail', 'B987654321', 1100, 200, 120)];
    const s = runFake(boxes, [...misfires, fake('id_tail', 'LABEL_ADJ_ID', 'id_number')]);
    expect(s.loginReleaseIds.includes('id_tail')).toBe(false);
    expect(masked(s).has('id_tail')).toBe(true);
  });
  it('scopeFilterCandidates（行片段）也放行同一批框', () => {
    const s = runFake(P25, misfires);
    const r = scopeFilterCandidates([{ boxId: 'cap_img0', category: 'account', reason: 'LABEL_ADJ_ACCOUNT', confidence: 0.7 }, { boxId: 'ft_phone', category: 'phone', reason: 'PHONE_MOBILE', confidence: 0.9 }], P25, s);
    expect(r.released.map((x) => x.boxId)).toEqual(['cap_img0']);
    expect(r.kept.map((x) => x.boxId)).toEqual(['ft_phone']);
  });
});

describe('v1.7a 登入頁：QA 第 22–25 頁 loginPage 全部 false 的修正（12-18 19:xx）', () => {
  // 第 22 頁：導覽的「信用卡優惠」（other）和說明連結「忘記使用者代號/密碼？」被算成標籤 → 7 個 > 5（L5）。
  // 第 25 頁：橫幅「再送 500 點」被切成「500點」判成 UNLABELED_HERO_AMOUNT（L3）。連結和選項字判成 PASSWORD_LABEL_ADJ 被遮
  type Dec = ReturnType<typeof explain>['decisions'][number];
  const fake = (id: string, reason: string, category: Category = 'account'): Dec => ({ boxId: id, action: 'mask', reason, category, confidence: 0.7, boxRole: 'content' });
  const runFake = (boxes: TextBox[], extra: Dec[]) => {
    const { decisions, page } = explain(boxes, CTX);
    const ids = new Set(extra.map((d) => d.boxId));
    return applyScopeV1(boxes, [...decisions.filter((d) => !ids.has(d.boxId)), ...extra], page, CTX);
  };
  const P22 = [
    ...LOGIN,
    T('nav6', '信用卡優惠', 480, 20, 90),
    T('help', '忘記使用者代號/密碼？', 800, 500, 170), T('first', '首次登入設定', 990, 500, 100),
    T('opt1', '快速交易（選填）', 800, 540, 130), T('opt2', '台幣轉帳', 800, 580, 70),
    T('pts', '500點', 300, 640, 70, 40),
  ];
  const mis = [fake('pts', 'UNLABELED_HERO_AMOUNT', 'balance'), fake('opt1', 'PASSWORD_LABEL_ADJ', 'password_field'), fake('opt2', 'PASSWORD_LABEL_ADJ', 'password_field'), fake('first', 'PASSWORD_LABEL_ADJ', 'password_field')];

  it('導覽標籤和說明連結不算進 L5 的標籤數；點數不算本人的錢 → 是登入頁', () => {
    expect(runFake(P22, mis).loginPage).toBe(true);
  });
  it('說明連結右邊的框不是欄位的值；點數框放行；4 個輸入欄位照遮', () => {
    const s = runFake(P22, mis);
    const m = masked(s);
    for (const id of ['pts', 'help', 'nav6']) expect(m.has(id), id).toBe(false);
    expect(s.fieldValues.some((v) => v.boxId === 'first')).toBe(false);
    expect(s.loginReleaseIds.includes('pts')).toBe(true);
    for (const id of ['val_id', 'val_uc', 'val_cap', 'ft_phone', 'ft_mail']) expect(m.has(id), id).toBe(true);
  });
  it('連結、選項字上的「欄位旁」遮罩（PASSWORD_LABEL_ADJ）不在 loginReleaseIds；PM 12-19 ~12:2x 放行白名單：PASSWORD_LABEL_ADJ 不在已接受的放行類別裡 → 照 v1.7a.1 遮（代價，AI 科學家 12-19 第 22 頁的成因又回來）', () => {
    const s = runFake(P22, mis);
    for (const id of ['first', 'opt1', 'opt2']) {
      expect(s.loginReleaseIds.includes(id), id).toBe(false);
      expect(masked(s).has(id), id).toBe(true);
      expect(s.released.some((r) => r.boxId === id), id).toBe(false);
    }
  });
  it('欄位外有英數字或遮蔽點的框（可能是值）→ PASSWORD_LABEL_ADJ 照遮；讀不出字的也照遮', () => {
    const boxes = [...P22, T('v1', 'Ab12x', 800, 620, 60), T('v2', '••••••', 900, 620, 60), U('v3', 1000, 620, 60, 20)];
    const s = runFake(boxes, [...mis, fake('v1', 'PASSWORD_LABEL_ADJ', 'password_field'), fake('v2', 'PASSWORD_LABEL_ADJ', 'password_field'), fake('v3', 'PASSWORD_LABEL_ADJ', 'password_field')]);
    expect(s.loginPage).toBe(true);
    for (const id of ['v1', 'v2', 'v3']) {
      expect(s.loginReleaseIds.includes(id), id).toBe(false);
      expect(masked(s).has(id), id).toBe(true);
    }
  });
  it('反例：有類型的欄位標籤 6 個（加上手機、email）→ 不是登入頁', () => {
    const boxes = [...P22, T('lab_ph', '手機號碼', 800, 620, 80), T('lab_em', '電子郵件', 800, 660, 80)];
    expect(runFake(boxes, mis).loginPage).toBe(false);
  });
  it('反例：「您的紅利點數 12,345點」（有本人的詞）→ 不算誤判，不是登入頁', () => {
    const boxes = [...P22, T('own_pts', '您的紅利點數 12,345點', 300, 700, 200)];
    expect(runFake(boxes, [...mis, fake('own_pts', 'BALANCE_LABEL_INLINE', 'balance')]).loginPage).toBe(false);
  });
  it('反例（gate35 z3_modal）：「Log in」+「Password:」+ 冒號結尾的 other 標籤（車牌 ×2、會議號碼）→ 標籤 > 5，不是登入頁，車牌照遮', () => {
    const boxes = [
      T('m_login', 'Log in', 100, 40, 60), T('m_staff', 'Staff no.:', 100, 120, 90), T('m_staff_v', 'EMP-9142', 220, 120, 90),
      T('m_plate1', 'License plate:', 100, 160, 110), T('m_plate1_v', '9O71-JS', 230, 160, 80),
      T('m_mail', 'Email:', 100, 200, 60), T('m_mail_v', 'amy_novak870@example.com', 220, 200, 220),
      T('m_meet', 'Meeting number:', 100, 240, 130), T('m_meet_v', '089 4442 5994', 250, 240, 120),
      T('m_pw', 'Password:', 100, 280, 90), T('m_pw_v', '091896', 220, 280, 70),
      T('m_plate2', 'License plate:', 100, 320, 110), T('m_plate2_v', 'BXU-8805', 230, 320, 90),
      T('m_phone', 'Phone:', 100, 360, 60), T('m_phone_v', '0975 540 272', 220, 360, 120),
    ];
    const s = run(boxes).scope;
    expect(s.loginPage).toBe(false);
    for (const id of ['m_plate1_v', 'm_plate2_v', 'm_mail_v', 'm_phone_v', 'm_pw_v']) expect(masked(s).has(id), id).toBe(true);
    expect(s.released.some((r) => r.outClass === 'login')).toBe(false);
  });
});

describe('v1.7a 登入頁：web 行片段投影到標籤框（前端 12-18 診斷）', () => {
  // web 的 lineCandidates 把「身分證字號」「A123456789」串成一行判成 ID_TW_CHECKSUM（沒有 span），投影到行片段裡的每一個框
  const proj = (ids: string[], reason: string, category: Category): Candidate[] => ids.map((id) => ({ boxId: id, category, reason, confidence: 0.9 }));
  const lineCands = [...proj(['lab_id', 'val_id'], 'ID_TW_CHECKSUM', 'id_number'), ...proj(['lab_cap', 'val_cap'], 'FREE_TEXT_SECRET', 'unknown_sensitive')];
  it('登入頁：標籤框放行，值照遮', () => {
    const { decisions, page } = explain(LOGIN, CTX);
    const s = applyScopeV1(LOGIN, decisions, page, CTX);
    for (const id of ['lab_id', 'lab_uc', 'lab_pw', 'lab_cap']) expect(s.loginLabelIds.includes(id), id).toBe(true);
    for (const id of ['val_id', 'val_uc', 'val_cap', 'btn', 'ft_phone']) expect(s.loginLabelIds.includes(id), id).toBe(false);
    const r = scopeFilterCandidates(lineCands, LOGIN, s);
    expect(r.released.map((x) => x.boxId).sort()).toEqual(['lab_cap', 'lab_id']);
    expect(r.kept.map((x) => x.boxId).sort()).toEqual(['val_cap', 'val_id']);
  });
  it('不是登入頁（有「登出」）：照 v1.6.1，標籤框的候選照留', () => {
    const boxes = [...LOGIN.filter((b) => b.id !== 'btn'), T('out', '登出', 1180, 20, 40)];
    const { decisions, page } = explain(boxes, CTX);
    const s = applyScopeV1(boxes, decisions, page, CTX);
    expect(s.loginPage).toBe(false);
    expect(s.loginLabelIds).toEqual([]);
    const r = scopeFilterCandidates(lineCands, boxes, s);
    const kept = r.kept.map((x) => x.boxId);
    // v1.8a：值（有身分證形狀）照遮；標籤框沒有形狀，但 PM 12-19 ~12:2x 放行白名單：身分證類的理由不在已接受的放行類別裡 → 照留（代價）
    expect(kept.includes('val_id')).toBe(true);
    expect(kept.includes('lab_id')).toBe(true);
  });
});

describe('v1.7a 讀不出字的框只在欄位和通知卡片裡遮（A）', () => {
  it('只有導覽的金融頁：圖片不在任何區域；整頁的 finance 只留在 judgeRegions；不加自己的錢（弱證據）', () => {
    const boxes = [...nav, ...promo, ...images, T('amt', 'NT$ 500', 300, 600, 90)];
    const { scope } = run(boxes);
    expect(scope.loginPage).toBe(false);
    expect(scope.regions.some((r) => r.kind === 'page' || r.kind === 'finance')).toBe(false);
    for (const b of images) expect(regionOf(b, scope.regions), b.id).toBe(null);
    expect(scope.candidates.some((c) => c.reason === 'SCOPE_OWN_MONEY')).toBe(false);
  });

  it('有強證據（帳戶總覽）的金融頁：自己的錢照 v1.6.1 加；圖片仍然不在區域裡', () => {
    const boxes = [...nav, T('acct', '帳戶總覽', 120, 80, 100), T('bal_lab', '活期存款', 120, 300, 90), T('amt', 'NT$ 52,310', 300, 300, 120), ...images.slice(0, 1)];
    const v17 = run(boxes).scope;
    expect(regionOf(images[0]!, v17.regions)).toBe(null);
    expect(v17.judgeRegions.some((r) => r.kind === 'finance')).toBe(true);
  });
});

describe('v1.7a D-A1：chat、conversation、profile 只遮字大小的讀不出字框', () => {
  const R: Region = { id: 'conversation#0', kind: 'conversation', rect: { x: 600, y: 0, w: 680, h: 800 }, seedBoxIds: [], maxUnreadableH: 32 };
  it('字大小 → 在區域內；貼圖、照片、頭像大小 → 不算', () => {
    expect(regionOf(U('name_fancy', 700, 100, 160, 22), [R])).toBe('conversation#0');
    expect(regionOf(U('sticker', 700, 200, 120, 120), [R])).toBe(null);
    expect(regionOf(U('avatar', 620, 300, 40, 40), [R])).toBe(null);
  });
  it('個資填寫頁的 page 區域（PM 12-18）：同樣只收字大小的', () => {
    const P: Region = { id: 'page#0', kind: 'page', rect: { x: 0, y: 0, w: 1280, h: 800 }, seedBoxIds: [], maxUnreadableH: 32 };
    expect(regionOf(U('tiny_id', 300, 300, 120, 9), [P])).toBe('page#0');
    expect(regionOf(U('photo', 900, 100, 300, 300), [P])).toBe(null);
  });
  it('沒有 maxUnreadableH 的區域（欄位、通知）不受影響', () => {
    const F: Region = { id: 'notif#0', kind: 'notif', rect: { x: 900, y: 0, w: 380, h: 120 }, seedBoxIds: [] };
    expect(regionOf(U('notif_icon', 910, 10, 60, 60), [F])).toBe('notif#0');
  });
});
