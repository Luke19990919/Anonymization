// v1.7a.1（PM 12-19 P0）：使用者在 staging 測遊戲平台的登入頁，帳號欄和密碼欄沒遮。版型照公開的遊戲平台登入頁（不是使用者的截圖），
// 品牌和文字都是虛構的（HALVANE，同 QA 第 27 頁）。原因：(1)「SIGN IN WITH ACCOUNT NAME」「使用帳戶名稱登入」不算標籤；(2) 同一列右邊的「OR SIGN IN WITH QR」被當成值；
// (3) 小字標籤下面是高的輸入框，框裡的字離標籤超過 2.5 個標籤高。
import { describe, expect, it } from 'vitest';
import { applyScopeV1, explain, regionOf, type TextBox } from '../src/index.js';

const CTX = { frameWidth: 1280, frameHeight: 800 };
const T = (id: string, text: string, x: number, y: number, w = 90, h = 20, confidence = 0.97): TextBox => ({ id, text, confidence, fontPx: h * 0.8, rect: { x, y, w, h } });
const U = (id: string, x: number, y: number, w: number, h: number): TextBox => ({ id, text: '', confidence: 0.1, fontPx: h * 0.8, rect: { x, y, w, h } });
const run = (boxes: TextBox[], ctx: { frameWidth: number; frameHeight: number } = CTX) => {
  const { decisions, page } = explain(boxes, ctx);
  return { decisions, scope: applyScopeV1(boxes, decisions, page, ctx) };
};
const masked = (s: ReturnType<typeof applyScopeV1>) => new Set(s.candidates.map((c) => c.boxId));
const fieldOf = (s: ReturnType<typeof applyScopeV1>, id: string) => {
  const v = s.fieldValues.find((f) => f.boxId === id);
  return v ? s.judgeRegions.find((r) => r.id === v.regionId)?.field?.type : undefined;
};

/** 遊戲平台登入頁（深色、標籤在輸入框上方、字小全大寫；右邊是 QR 碼登入）。pwGap = 密碼值的上緣離標籤下緣幾個標籤高。 */
function gameLogin(lang: 'en' | 'zh', o: { user?: string; pwGap?: number; extra?: TextBox[] } = {}): TextBox[] {
  const zh = lang === 'zh';
  const pwY = 273 + (o.pwGap ?? 1.2) * 11;
  return [
    T('nav1', zh ? '商店' : 'STORE', 300, 30, 60, 16), T('nav2', zh ? '社群' : 'COMMUNITY', 380, 30, 110, 16), T('nav3', zh ? '關於' : 'ABOUT', 510, 30, 60, 16), T('nav4', zh ? '客服' : 'SUPPORT', 590, 30, 80, 16),
    T('top_login', zh ? '登入' : 'login', 1100, 8, 40, 12), T('top_lang', zh ? '語言' : 'language', 1150, 8, 60, 12),
    T('title', zh ? '登入' : 'Sign in', 260, 130, 90, 28),
    T('lab_acct', zh ? '使用帳戶名稱登入' : 'SIGN IN WITH ACCOUNT NAME', 260, 190, zh ? 100 : 190, 11),
    T('val_acct', o.user ?? 'luke0919', 272, 214, 80, 14),
    T('lab_pw', zh ? '密碼' : 'PASSWORD', 260, 262, zh ? 26 : 70, 11),
    U('val_pw', 272, pwY, 90, 12),
    T('remember', zh ? '記住我' : 'Remember me', 290, pwY + 44, 90, 13),
    T('btn', zh ? '登入' : 'Sign in', 380, pwY + 90, 60, 16),
    T('help', zh ? '說明，我無法登入' : "Help, I can't sign in", 330, pwY + 140, 140, 13),
    T('qr_lab', zh ? '或使用 QR 碼登入' : 'OR SIGN IN WITH QR', 640, 190, 140, 11),
    U('qr', 640, 212, 180, 180),
    T('qr_hint', zh ? '使用 HALVANE 行動應用程式透過 QR 碼登入' : 'Use the HALVANE Mobile App to sign in via QR code', 600, 410, 300, 13),
    ...(o.extra ?? []),
  ];
}

describe('v1.7a.1 遊戲平台登入頁（PM 12-19 P0）', () => {
  for (const lang of ['en', 'zh'] as const) {
    it(`${lang}：是登入頁；英數混合的帳號（規則判不到）是帳號欄的值，照遮；讀不出字的密碼在區域內`, () => {
      const boxes = gameLogin(lang);
      const { decisions, scope } = run(boxes);
      expect(scope.loginPage).toBe(true);
      // 規則本身沒遮帳號（所以要靠 scope 的欄位）
      expect(decisions.find((d) => d.boxId === 'val_acct')?.action).not.toBe('mask');
      expect(masked(scope).has('val_acct')).toBe(true);
      expect(fieldOf(scope, 'val_acct')).toBe('account');
      expect(regionOf(boxes.find((b) => b.id === 'val_pw')!, scope.regions)).not.toBe(null);
    });

    // 右邊的「OR SIGN IN WITH QR」：規則（policy）把它判成「ACCOUNT NAME」旁的人名（LABEL_ADJ_NAME，anywhere 類），d0affb8 就照遮，
    // 是規則的多遮（v1.7b）。這裡只確認 scope 不把它當成帳號欄的值
    it(`${lang}：QR 碼登入字不是帳號欄的值；QR 碼、導覽、標題、標籤、按鈕、說明連結不遮`, () => {
      const boxes = gameLogin(lang);
      const { scope } = run(boxes);
      const m = masked(scope);
      for (const id of ['nav1', 'nav2', 'nav3', 'nav4', 'top_login', 'top_lang', 'title', 'lab_acct', 'lab_pw', 'btn', 'help', 'qr_hint']) expect(m.has(id), id).toBe(false);
      expect(fieldOf(scope, 'qr_lab')).toBe(undefined);
      expect(scope.candidates.some((c) => c.boxId === 'qr_lab' && c.reason === 'SCOPE_FIELD_VALUE')).toBe(false);
      expect(regionOf(boxes.find((b) => b.id === 'qr')!, scope.regions)).toBe(null);
    });

    it(`${lang}：高的輸入框（密碼圓點離標籤 3 個標籤高）→ 登入頁上照樣在區域內`, () => {
      const boxes = gameLogin(lang, { pwGap: 3 });
      const { scope } = run(boxes);
      expect(scope.loginPage).toBe(true);
      expect(regionOf(boxes.find((b) => b.id === 'val_pw')!, scope.regions)).not.toBe(null);
      expect(masked(scope).has('val_pw')).toBe(true);
    });
  }

  it('右邊同一列是別的字（沒有登入的詞：「SCAN QR CODE」）→ 右邊的框當值，正下方左緣對齊的帳號也算值', () => {
    const boxes = gameLogin('en').map((b) => (b.id === 'qr_lab' ? { ...b, text: 'SCAN QR CODE' } : b));
    const { scope } = run(boxes);
    expect(scope.loginPage).toBe(true);
    expect(fieldOf(scope, 'qr_lab')).toBe('account');
    expect(fieldOf(scope, 'val_acct')).toBe('account');
    expect(masked(scope).has('val_acct')).toBe(true);
  });

  it('標籤裡有品牌字（「SIGN IN WITH HALVANE ACCOUNT NAME」「使用 HALVANE 帳戶名稱登入」）→ 照樣是帳號標籤', () => {
    for (const [lang, label] of [['en', 'SIGN IN WITH HALVANE ACCOUNT NAME'], ['zh', '使用 HALVANE 帳戶名稱登入']] as const) {
      const boxes = gameLogin(lang).map((b) => (b.id === 'lab_acct' ? { ...b, text: label } : b));
      const { scope } = run(boxes);
      expect(scope.loginPage, label).toBe(true);
      expect(fieldOf(scope, 'val_acct'), label).toBe('account');
      expect(masked(scope).has('val_acct'), label).toBe(true);
    }
  });

  it('各種帳號形狀都遮（d0affb8 只遮得到規則判成人名或帳號形狀的）', () => {
    for (const user of ['luke0919', 'luke-0919', 'mylogin2024', 'gamerluke99', 'Luke_0919', 'player.one']) {
      const { scope } = run(gameLogin('en', { user }));
      expect(masked(scope).has('val_acct'), user).toBe(true);
    }
  });

  it('不是登入頁（有「Sign out」）：「用帳戶名稱登入」型的標籤照認，下方的帳號照遮，右邊的登入介面字不是值', () => {
    const boxes = gameLogin('en', { extra: [T('logout', 'Sign out', 1220, 8, 50, 12)] });
    const { scope } = run(boxes);
    expect(scope.loginPage).toBe(false);
    expect(masked(scope).has('val_acct')).toBe(true);
    expect(fieldOf(scope, 'val_acct')).toBe('account');
    expect(fieldOf(scope, 'qr_lab')).toBe(undefined);
  });

  // PM 12-19：中文登入頁的「建立帳號」連結被當成帳號標籤，右邊的說明文字被當成它的值遮掉（d0affb8 就這樣，QA 第 29 頁）
  const createLink = (extra: TextBox[] = []) => gameLogin('zh', {
    extra: [T('new1', '第一次使用 HALVANE？', 260, 600, 200, 22), T('create', '建立帳號', 300, 650, 60, 18), T('pitch', '免費又簡單。探索數千款遊戲，和數百萬位新朋友一起玩。', 420, 646, 320, 18), ...extra],
  });

  it('登入頁：整框是「建立帳號」的連結不是標籤，右邊的說明文字不遮', () => {
    const { scope } = run(createLink());
    expect(scope.loginPage).toBe(true);
    expect(fieldOf(scope, 'pitch')).toBe(undefined);
    expect(masked(scope).has('pitch')).toBe(false);
    expect(masked(scope).has('val_acct')).toBe(true);
  });

  it('反例：不是登入頁（有「登出」）→「建立帳號」照舊當標籤（只在登入頁放）', () => {
    const { scope } = run(createLink([T('logout', '登出', 1220, 8, 40, 12)]));
    expect(scope.loginPage).toBe(false);
    expect(fieldOf(scope, 'pitch')).toBe('account');
  });

  it('反例：「建立帳號 kx27abc」（後面接值）不是連結 → 值照遮', () => {
    const boxes = createLink().map((b) => (b.id === 'create' ? { ...b, text: '建立帳號 kx27abc', rect: { ...b.rect, w: 140 } } : b)).filter((b) => b.id !== 'pitch');
    const { scope } = run(boxes);
    expect(scope.loginPage).toBe(true);
    expect(masked(scope).has('create')).toBe(true);
  });

  // PM 12-19（QA 第 27 頁）：密碼圓點的偵測框只有一部分（右半邊），rec 是空字串 → 登入頁的密碼欄改成整條帶狀遮罩（notifCards 通道，login-pw#k）
  const band = (s: ReturnType<typeof applyScopeV1>) => s.notifCards.filter((k) => k.id.startsWith('login-pw#'));
  const covers = (r: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => r.x <= b.x && r.y <= b.y && r.x + r.w >= b.x + b.w && r.y + r.h >= b.y + b.h;

  it('密碼帶狀遮罩：標籤在上 → 從標籤左緣到值框右緣再加 1.5 個標籤高，蓋住值框（只偵測到右半邊的圓點時，左半邊也蓋到）', () => {
    const boxes = gameLogin('en').map((b) => (b.id === 'val_pw' ? { ...b, rect: { ...b.rect, x: 310, w: 40 } } : b));
    const { scope } = run(boxes);
    const bs = band(scope);
    expect(bs).toHaveLength(1);
    const lab = boxes.find((b) => b.id === 'lab_pw')!.rect, val = boxes.find((b) => b.id === 'val_pw')!.rect;
    expect(bs[0]!.rect.x).toBe(lab.x);
    expect(bs[0]!.rect.x + bs[0]!.rect.w).toBeCloseTo(val.x + val.w + 1.5 * lab.h, 6);
    expect(covers(bs[0]!.rect, { x: lab.x + 12, y: val.y, w: val.x + val.w - lab.x - 12, h: val.h })).toBe(true);
    // 帶狀遮罩不碰到標籤、下一行的「Remember me」和帳號
    for (const id of ['lab_pw', 'remember', 'val_acct']) {
      const r = boxes.find((b) => b.id === id)!.rect;
      expect(r.y + r.h <= bs[0]!.rect.y || r.y >= bs[0]!.rect.y + bs[0]!.rect.h, id).toBe(true);
    }
  });

  it('密碼帶狀遮罩：圓點被讀成「••••••」也一樣；中文版也一樣', () => {
    expect(band(run(gameLogin('en').map((b) => (b.id === 'val_pw' ? { ...b, text: '••••••', confidence: 0.9 } : b))).scope)).toHaveLength(1);
    expect(band(run(gameLogin('zh')).scope)).toHaveLength(1);
  });

  it('密碼帶狀遮罩：標籤在左的版型（銀行登入頁）→ 從標籤右緣開始，不遮標籤；驗證碼欄沒有', () => {
    const boxes = [
      T('lab_uc', '使用者代號', 800, 260, 100), T('val_uc', 'kx72mq9', 920, 260, 90),
      T('lab_pw', '密碼', 800, 320, 40), U('val_pw', 920, 320, 110, 20),
      T('lab_cap', '圖形驗證碼', 800, 380, 100), U('val_cap', 920, 380, 50, 20), U('cap_img', 1100, 372, 110, 36),
      T('btn', '登入', 940, 450, 60, 28),
    ];
    const { scope } = run(boxes);
    expect(scope.loginPage).toBe(true);
    const bs = band(scope);
    expect(bs).toHaveLength(1);
    expect(bs[0]!.rect.x).toBeGreaterThan(800 + 40);
    expect(covers(bs[0]!.rect, { x: 920, y: 320, w: 110, h: 20 })).toBe(true);
  });

  it('不是登入頁 → 沒有密碼帶狀遮罩；notifCards 的其他卡片照舊來自 notif 區域', () => {
    const { scope } = run(gameLogin('en', { extra: [T('logout', 'Sign out', 1220, 8, 50, 12)] }));
    expect(scope.loginPage).toBe(false);
    expect(band(scope)).toHaveLength(0);
    expect(scope.notifCards.map((k) => k.id)).toEqual(scope.regions.filter((r) => r.kind === 'notif').map((r) => r.id));
  });

  it('一般頁面的標籤在上版型不變：右邊有框時，下方左緣對齊的框不加成值（PM 12-19：銀行頁不多遮）', () => {
    // 個人頁：「手機」右邊是值，正下方左緣對齊的是詞庫沒有的「會員等級」（不是值）
    const boxes = [T('l_tel', '手機', 300, 200, 40, 20), T('v_tel', '0912-345-678', 420, 200, 130, 20), T('l_tier', '會員等級', 300, 240, 80, 20), T('v_tier', '金卡', 420, 240, 40, 20)];
    const { scope } = run(boxes);
    expect(scope.loginPage).toBe(false);
    expect(fieldOf(scope, 'l_tier')).toBe(undefined);
    expect(masked(scope).has('l_tier')).toBe(false);
  });

  it('單獨的「帳戶名稱」「Account name」不算登入的帳號標籤：儀表板上的小登入框 + 員工表照 v1.7a（「帳戶名稱」這頁不是登入頁，員工編號、PIN 照遮）', () => {
    for (const label of ['帳戶名稱：', 'Account name:']) {
      const boxes = [
        T('title', 'Salaries', 24, 261, 60, 16), T('emp1', 'EMP-9619', 24, 287, 70, 16), T('nm1', 'Ryan Carter', 107, 287, 90, 16), T('dept1', 'R&D', 237, 287, 30, 16),
        T('emp2', 'EMP-8087', 24, 310, 70, 16), T('nm2', 'Kevin Novak', 107, 310, 90, 16), T('dept2', 'Sales', 237, 310, 40, 16), T('emp3', 'EMP-2713', 24, 333, 70, 16),
        T('login', 'Log in', 24, 684, 50, 18), T('lab', label, 24, 712, 80, 14), T('user', 'pinyu_novak', 24, 727, 90, 16), T('pin', 'PIN•••••••••', 24, 749, 100, 16),
        T('stay', 'Stay signed in', 24, 771, 110, 16), T('forgot', 'Forgot password?', 250, 771, 130, 16), T('next', 'Next', 24, 793, 40, 16),
      ];
      const { scope } = run(boxes, { frameWidth: 400, frameHeight: 820 });
      expect(fieldOf(scope, 'user'), label).not.toBe('account');
      // 「Account name:」這頁在 v1.7a 就已經是登入頁（L5 不靠這個標籤），不是這版造成的；這裡只確認標籤沒變成帳號類型
      if (label !== '帳戶名稱：') continue;
      expect(scope.loginPage, label).toBe(false);
      for (const id of ['emp1', 'emp2', 'emp3', 'pin', 'user']) expect(masked(scope).has(id), `${label} ${id}`).toBe(true);
    }
  });
});
