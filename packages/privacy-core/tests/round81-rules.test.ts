import { afterEach, describe, expect, it } from 'vitest';
import { classify, explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

// v8.1 回歸測試（PM 2026-12-16：usability 誤遮與「後四碼」缺口）。值都是合成的。
// 誤遮的例子取自 QA 的真實 OCR 幀（usab-dump2，合成頁）的形狀：Steam 類遊戲庫、商店卡、瀏覽器分頁列、設定頁。

let n = 0;
const bx = (text: string, x: number, y: number, h = 20, w?: number, conf = 0.95): TextBox => ({
  id: `v81-${n++}`, text, rect: { x, y, w: w ?? Math.max(12, [...text].reduce((a, c) => a + (c.charCodeAt(0) > 255 ? h * 0.67 : h * 0.4), 0)), h }, confidence: conf, fontPx: h / 1.5,
});
const ctx = { frameWidth: 1920, frameHeight: 1080, dpiScale: 1 };
const action = (boxes: TextBox[], b: TextBox) => explain(boxes, ctx).decisions.find((d) => d.boxId === b.id)!.action;
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));

describe('v8.1 Nf：4 個中文字、單姓的樣式只在人名情境才遮', () => {
  it('遊戲庫的標題（古城謎案）不遮；複姓、3 個字照舊', () => {
    const t = bx('古城謎案', 340, 300, 24);
    expect(action([bx('遊戲庫', 40, 40, 30), t, bx('開始遊戲', 337, 536, 24)], t)).toBe('keep');
    const c = bx('歐陽娜娜', 340, 300, 24);
    expect(action([bx('遊戲庫', 40, 40, 30), c], c)).toBe('mask');
    const three = bx('王大明', 340, 300, 24);
    expect(action([bx('遊戲庫', 40, 40, 30), three], three)).toBe('mask');
  });
  it('人名情境照遮：標籤相鄰、人名欄、招呼語、對話發言者', () => {
    const v1 = bx('陳林美玉', 160, 100);
    expect(action([bx('收件人', 40, 100), v1], v1)).toBe('mask');
    const v2 = bx('陳林美玉', 40, 130);
    expect(action([bx('姓名', 40, 100), bx('電話', 300, 100), v2, bx('0912-345-678', 300, 130)], v2)).toBe('mask');
    const v3 = bx('陳林美玉', 40, 100);
    expect(action([v3, bx('您好：', 40 + 4 * 13.4 + 4, 100)], v3)).toBe('mask');
    const v4 = bx('陳林美玉', 40, 100, 18);
    expect(action([v4, bx('明天下午三點的會議改到線上，連結晚點傳給你', 40, 122, 18)], v4)).toBe('mask');
  });
});

describe('v8.1 卡號末幾碼的同義詞（前端回報：「後四碼 5678」不遮）', () => {
  it.each(['後四碼', '後4碼', '卡號後四碼', '末四碼', '尾號', '尾碼', 'Last 4', 'Last four', 'Ending in'])('%s：同框、分框（間距 0、6 px）都遮', (l) => {
    const same = bx(`${l} 5678`, 40, 100);
    expect(action([same], same)).toBe('mask');
    for (const gap of [0, 6]) {
      const lab = bx(l, 40, 100);
      const v = bx('5678', 40 + lab.rect.w + gap, 100);
      expect(action([lab, v], v), `${l} gap ${gap}`).toBe('mask');
    }
  });
  it.each(['後三碼', '末三碼'])('%s 567（安全碼類）遮', (l) => {
    const lab = bx(l, 40, 100);
    const v = bx('567', 40 + lab.rect.w + 6, 100);
    expect(action([lab, v], v)).toBe('mask');
  });
});

describe('v8.1 Ns、Tl、Du、Pd：usability 誤遮', () => {
  it('Ns：下拉選單的「<」「v」不是通知的種子（設定頁的 110%、靠右顯示不遮）', () => {
    const v1 = bx('110%', 1353, 451, 30); const v2 = bx('靠右顯示', 1354, 522, 28);
    const boxes = [bx('頁面縮放', 378, 451, 31), v1, bx('<', 1518, 462, 16, 22, 0.21), bx('側邊面板位置', 379, 523, 27), v2, bx('v', 1518, 532, 16, 21, 0.14)];
    expect(action(boxes, v1)).toBe('keep');
    expect(action(boxes, v2)).toBe('keep');
  });
  it('Tl：畫面左上角剛好 3 個圓點（視窗按鈕）不遮；其他位置、8 個圓點照遮', () => {
    const tl = bx('•••', 9, 10, 17, 40);
    expect(action([tl, bx('新分頁', 80, 4, 28)], tl)).toBe('keep');
    const mid = bx('•••', 600, 400, 17, 40);
    expect(action([mid], mid)).toBe('mask');
    const pw = bx('••••••••', 9, 10, 17, 80);
    expect(action([pw], pw)).toBe('mask');
  });
  it('Du：小數接時間、容量單位不是金額；有幣別照舊判斷', () => {
    const d = bx('32.5小時', 590, 544);
    expect(action([bx('遊玩時間', 592, 526, 18), d, bx('最后遊玩', 728, 526, 17)], d)).toBe('keep');
    const g = bx('1.5 GB', 590, 544);
    expect(action([bx('下載大小', 592, 520, 18), g], g)).toBe('keep');
  });
  it('Pd：商品卡的折扣徽章是價格線索（分框、同一個 line 片段的兩種串法）', () => {
    const p = bx('NT$ 448', 700, 400);
    expect(action([bx('-35%', 620, 400), p], p)).toBe('keep');
    for (const t of ['-35% NT$ 448', '-35%NT$ 448']) expect(classify([bx(t, 620, 400)], ctx), t).toEqual([]);
  });
  it('Pd：帳戶線索比徽章近時照遮', () => {
    const p = bx('NT$ 48,210', 700, 400);
    expect(action([bx('帳戶餘額', 700, 370), p, bx('-35%', 1100, 520)], p)).toBe('mask');
  });
});

describe('v8.1 開關：每一條都可以單獨關掉', () => {
  it('關掉 Nf：古城謎案又被當人名遮', () => {
    const t = bx('古城謎案', 340, 300, 24);
    NO_LABEL_RULES.Nf = false;
    expect(action([bx('遊戲庫', 40, 40, 30), t], t)).toBe('mask');
  });
  it('關掉 Tl：左上角的 3 個圓點又被當密碼遮', () => {
    const tl = bx('•••', 9, 10, 17, 40);
    NO_LABEL_RULES.Tl = false;
    expect(action([tl, bx('新分頁', 80, 4, 28)], tl)).toBe('mask');
  });
  it('關掉 Du：32.5小時又被當未知金額遮', () => {
    const d = bx('32.5小時', 590, 544);
    NO_LABEL_RULES.Du = false;
    expect(action([bx('遊玩時間', 592, 526, 18), d, bx('最后遊玩', 728, 526, 17)], d)).toBe('mask');
  });
});
