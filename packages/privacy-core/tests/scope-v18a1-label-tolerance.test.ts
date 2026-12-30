// v1.8a.1 標籤容錯（PM 12-19 P0，QA 第 29 頁 DPR 1：「使用帳戶名稱登入」被 OCR 讀成「使用帳戶名登入」，帳號欄沒認出來，帳號放掉）。
// 登入／帳號標籤和標準寫法的編輯距離 ≤ 1（≥ 4 個字）也算。品牌（HALVANE）和帳號都是虛構的合成值。
import { describe, expect, it } from 'vitest';
import { applyScopeV1, explain, type TextBox } from '../src/index.js';
import { loginAccountLabel, signinAccountLabel } from '../src/scope/regions.js';
import { compact } from '../src/policy/text.js';

const CTX = { frameWidth: 1280, frameHeight: 800 };
const T = (id: string, text: string, x: number, y: number, w = 90, h = 20, confidence = 0.97): TextBox => ({ id, text, confidence, fontPx: h * 0.8, rect: { x, y, w, h } });
const U = (id: string, x: number, y: number, w: number, h: number): TextBox => ({ id, text: '', confidence: 0.1, fontPx: h * 0.8, rect: { x, y, w, h } });
const run = (boxes: TextBox[]) => {
  const { decisions, page } = explain(boxes, CTX);
  return { decisions, scope: applyScopeV1(boxes, decisions, page, CTX) };
};
const masked = (s: ReturnType<typeof applyScopeV1>) => new Set(s.candidates.map((c) => c.boxId));
const fieldOf = (s: ReturnType<typeof applyScopeV1>, id: string) => {
  const v = s.fieldValues.find((f) => f.boxId === id);
  return v ? s.judgeRegions.find((r) => r.id === v.regionId)?.field?.type : undefined;
};

/** 遊戲平台登入頁（同 scope-v171 的版型；QA 第 29 頁的中文版）。 */
function gameLogin(label: string, user = 'kx27nightowl'): TextBox[] {
  const zh = /\p{Script=Han}/u.test(label);
  const pwY = 273 + 1.2 * 11;
  return [
    T('nav1', zh ? '商店' : 'STORE', 300, 30, 60, 16), T('nav2', zh ? '社群' : 'COMMUNITY', 380, 30, 110, 16), T('nav3', zh ? '關於' : 'ABOUT', 510, 30, 60, 16), T('nav4', zh ? '客服' : 'SUPPORT', 590, 30, 80, 16),
    T('top_login', zh ? '登入' : 'login', 1100, 8, 40, 12), T('top_lang', zh ? '語言' : 'language', 1150, 8, 60, 12),
    T('title', zh ? '登入' : 'Sign in', 260, 130, 90, 28),
    T('lab_acct', label, 260, 190, zh ? 100 : 190, 11),
    T('val_acct', user, 272, 214, 80, 14),
    T('lab_pw', zh ? '密碼' : 'PASSWORD', 260, 262, zh ? 26 : 70, 11),
    U('val_pw', 272, pwY, 90, 12),
    T('remember', zh ? '記住我' : 'Remember me', 290, pwY + 44, 90, 13),
    T('btn', zh ? '登入' : 'Sign in', 380, pwY + 90, 60, 16),
    T('help', zh ? '說明，我無法登入' : "Help, I can't sign in", 330, pwY + 140, 140, 13),
    T('qr_lab', zh ? '或使用 QR 碼登入' : 'OR SIGN IN WITH QR', 640, 190, 140, 11),
    U('qr', 640, 212, 180, 180),
  ];
}

describe('v1.8a.1 標籤容錯：判斷', () => {
  it('「用帳戶名稱登入」型：OCR 讀錯一個字（少字、多字、錯字）還是帳號標籤；品牌字先拿掉', () => {
    for (const t of ['使用帳戶名登入', '使用帳戶名稱登人', '使用帳戶名稱登八', '使用帳戸名稱登入', '用戶名稱登入', '使用 HALVANE 帳戶名登入', 'SIGN IN WITH ACCOUNT NAM', 'SIGN IN WlTH ACCOUNT NAME', 'SIGN IN WITH HALVANE ACCOUNT NAM'])
      expect(signinAccountLabel(compact(t)), t).toBe(true);
  });
  it('不算：登出、沒有登入動詞、只差在別的地方超過一個字、太短', () => {
    for (const t of ['使用帳號登出', '帳號登記', '帳戶名稱', '帳戶名稱查詢', '建立帳號', '我的帳戶', '帳號', '登入', '或使用 QR 碼登入', '使用 QR 碼登入', 'ACCOUNT NAME', 'SIGN IN', 'SIGN OUT WITH ACCOUNT', 'Sign in with QR'])
      expect(signinAccountLabel(compact(t)), t).toBe(false);
  });
  it('登入頁專用的帳號標籤：讀錯一個字也算；太短或差兩個字不算', () => {
    for (const t of ['使用者代號', '使用者代虢', '會員代碼', '使用者名構', 'loginld', 'usernane', 'user code']) expect(loginAccountLabel(compact(t)), t).toBe(true);
    for (const t of ['代號', '密碼', '使用者', 'usernarne', '會員專區', 'login']) expect(loginAccountLabel(compact(t)), t).toBe(false);
  });
});

describe('v1.8a.1 標籤容錯：第 29 頁（DPR 1 的 OCR 讀法）', () => {
  it('「使用帳戶名登入」：是登入頁；下方英數混合的帳號是帳號欄的值，照遮', () => {
    // qz4417：規則不遮（NO_RULE），只靠帳號欄遮。kx27nightowl：中文標籤含「名」，規則以 LABEL_ADJ_NAME 遮；照樣要是帳號欄
    for (const label of ['使用帳戶名登入', '使用帳戶名稱登人', 'SIGN IN WITH ACCOUNT NAM']) for (const user of ['qz4417', 'kx27nightowl']) {
      const { decisions, scope } = run(gameLogin(label, user));
      if (user === 'qz4417') expect(decisions.find((d) => d.boxId === 'val_acct')?.action, label).not.toBe('mask');
      expect(scope.loginPage, label).toBe(true);
      expect(fieldOf(scope, 'val_acct'), label).toBe('account');
      expect(masked(scope).has('val_acct'), label).toBe(true);
      // 標籤、按鈕、QR 碼登入字：規則不遮的，容錯也不會遮（qz4417 時規則以 LABEL_ADJ_NAME 遮「或使用 QR 碼登入」，那是規則層的判斷，r2 照遮）
      const ruleMasked = new Set(decisions.filter((d) => d.action === 'mask').map((d) => d.boxId));
      for (const id of ['lab_acct', 'btn', 'qr_lab', 'title']) if (!ruleMasked.has(id)) expect(masked(scope).has(id), `${label} ${id}`).toBe(false);
      for (const id of ['lab_acct', 'btn', 'title']) expect(ruleMasked.has(id), `${label} ${id}`).toBe(false);
    }
  });
  it('展示頁上的「帳號登記」（不是登入）：容錯不會把它當成登入頁（帳號欄本來就有：一般的「帳號」標籤，規則照遮）', () => {
    const boxes = [T('title', '會員資料', 60, 40, 120, 28), T('l', '帳號登記', 60, 140, 80, 20), T('v', 'Lindenhall', 200, 140, 100, 20), T('note', '資料更新時間', 60, 200, 120, 20)];
    const { scope } = run(boxes);
    expect(scope.loginPage).toBe(false);
    expect(masked(scope).has('v')).toBe(true);
  });
});
