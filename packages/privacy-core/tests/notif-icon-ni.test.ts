import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

// v8.2.1 hotfix Ni（PM 12-17，只加遮）：通知標頭列最左邊的 App 圖示被 det 框起來（文字空白、只有符號、或 ≤ 2 字而且信心 < 0.5）時，
// 卡片左緣被圖示拉走，內文對不齊，整張卡片不成立，內文不是人名就完全不遮（QA 在 staging 第 7 頁用真實 OCR 重現）。
// 原本找不到卡片時，才把標頭列最左邊、緊貼標頭文字的框（≤ 6 字，不看信心：真實 OCR 把圖示裡的字形「E」「K」「訊」讀得很有把握，
// 文字型圖示「LINE」也算）當成圖示去掉再找一次；原本成立的卡片不動，圖示本身不遮。值都是合成的。

let n = 0;
const W = 1440, H = 900;
const bx = (text: string, x: number, y: number, w: number, h = 14, confidence = 0.95): TextBox => ({ id: `ni-${n++}`, text, rect: { x, y, w, h }, confidence, fontPx: Math.round(h * 0.9) });
const icon = (text: string, confidence: number, x: number, y = 40, s = 32): TextBox => bx(text, x, y, s, s, confidence);
// 左邊一般頁面內容（看板），通知卡片在右上角
const page = (extra: TextBox[]): TextBox[] => [bx('專案進度看板', 40, 20, 160, 18), bx('本週任務', 40, 80, 90), bx('設計稿審查', 40, 110, 100), ...extra];
const run = (bs: TextBox[]) => new Map(explain(bs, { frameWidth: W, frameHeight: H, dpiScale: 1 }).decisions.map((d) => [d.boxId, d]));
const withNi = <T>(on: boolean, f: () => T): T => { const was = NO_LABEL_RULES.Ni; NO_LABEL_RULES.Ni = on; try { return f(); } finally { NO_LABEL_RULES.Ni = was; } };
const sig = (bs: TextBox[]) => { const d = run(bs); return bs.map((b) => `${d.get(b.id)?.action}:${d.get(b.id)?.reason}`).join(' '); };
const ICONS: Array<[string, number]> = [['', 0], ['@', 0.3], ['L', 0.31], ['E', 0.99], ['K', 0.97], ['訊', 1], ['M', 1], ['f', 0.98]];
// [標頭, 標頭左緣]：原本的路徑（App · 剛剛）、Nh(3) 合併標頭（App · 時間）、Nu(4) 不認識的 App（只在畫面右側 30% 內找）
const HEADERS: Array<[string, number]> = [['LINE · 剛剛', 980], ['LINE · 下午 3:12', 980], ['LINE · 2 分鐘前', 980], ['範例通訊·剛剛', 1040]];
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));

describe('hotfix Ni：通知標頭列有 App 圖示框', () => {
  it('一般句子的內文遮成通知內文，圖示本身不遮', () => {
    for (const [h, x] of HEADERS) for (const [t, c] of ICONS) {
      const ic = icon(t, c, x - 50), body = bx('今晚七點在老地方見', x, 66, 150);
      const d = run(page([ic, bx(h, x, 44, 110), body]));
      expect(`${d.get(body.id)?.action}:${d.get(body.id)?.reason}`, `${h} / ${JSON.stringify(t)}`).toBe('mask:NOTIF_TEXT');
      expect(d.get(ic.id)?.action, `${h} / ${JSON.stringify(t)}`).toBe('keep');
    }
  });
  it('寄件人＋訊息兩行都遮（原本只遮到人名）', () => {
    for (const [h, x] of HEADERS) for (const [t, c] of ICONS) {
      const sender = bx('王小明', x, 64, 50), msg = bx('好啊，那就老地方見', x, 84, 140);
      const d = run(page([icon(t, c, x - 50), bx(h, x, 44, 110), sender, msg]));
      expect(`${d.get(sender.id)?.action} ${d.get(msg.id)?.action}`, `${h} / ${JSON.stringify(t)}`).toBe('mask mask');
    }
  });
  it('QA 第 7 頁的圖示框大小（標頭高 24）和文字型圖示「LINE」、只框到圖示一部分的字形', () => {
    for (const [t, w, h] of [['E', 20, 17], ['K', 13, 15], ['訊', 28, 27]] as const) {
      const body = bx('今晚七點在老地方見', 1040, 70, 170, 22);
      const d = run(page([bx(t, 1040 - 14 - w, 40 + Math.round((24 - h) / 2), w, h, 0.99), bx('LINE · 剛剛', 1040, 40, 130, 24), body]));
      expect(d.get(body.id)?.action, t).toBe('mask');
    }
    for (const hd of ['剛剛', '下午 3:12', '範例通訊·剛剛']) {
      const body = bx('今晚七點在老地方見', 1056, 72, 170, 22);
      const d = run(page([bx('LINE', 1000, 44, 44, 15, 0.99), bx(hd, 1056, 44, 110, 22), body]));
      expect(d.get(body.id)?.action, hd).toBe('mask');
    }
    const body = bx('明天的會議改到下午兩點', 1040, 74, 190, 22);
    expect(run(page([bx('M', 1040 - 26 - 12, 50, 12, 12, 0.99), bx('Gmail · 剛剛', 1040, 44, 120, 24), body])).get(body.id)?.action).toBe('mask');
  });
  it('40px 圖示對 12px 高的標頭框（3.3 倍）照樣遮（第一步：讀不出字的圖示，v821c 的規則，核心審查 R2）', () => {
    const body = bx('今晚七點在老地方見', 1040, 60, 150, 12);
    expect(run(page([icon('', 0, 1040 - 12 - 40, 36, 40), bx('LINE · 剛剛', 1040, 44, 100, 12), body])).get(body.id)?.action).toBe('mask');
  });
  it('關掉 Ni 就回到 v8.2 的行為（內文不遮）', () => {
    const body = bx('今晚七點在老地方見', 980, 66, 150);
    const d = withNi(false, () => run(page([icon('', 0, 930), bx('LINE · 剛剛', 980, 44, 110), body])));
    expect(d.get(body.id)?.action).toBe('keep');
  });
  it('只加遮：關掉 Ni 時遮的框，打開 Ni 仍然遮（帳號、網域形狀的標頭不會變成 NOTIF_META 放行，核心審查 F1）', () => {
    for (const h of ['chen.mx · 剛剛', 'wei.447 · now', 'tsai_jh · 剛剛']) {
      const bs = page([icon('', 0, 930), bx(h, 980, 44, 110), bx('今晚七點在老地方見', 980, 66, 150)]);
      const off = withNi(false, () => run(bs)), on = run(bs);
      for (const b of bs) if (off.get(b.id)?.action === 'mask') expect(on.get(b.id)?.action, `${h} / ${b.text}`).toBe('mask');
      // 「tsai_jh · 剛剛」沒有圖示時內文也不遮（v8.2 本來的缺口，不屬於 Ni），這裡只驗只加遮
      if (h !== 'tsai_jh · 剛剛') expect(on.get(bs[bs.length - 1]!.id)?.action, `${h} body`).toBe('mask');
    }
  });
});

describe('hotfix Ni：不該變的情況', () => {
  it('沒有圖示的卡片，開關 Ni 結果一樣', () => {
    for (const [h, x] of HEADERS) {
      const bs = page([bx(h, x, 44, 110), bx('今晚七點在老地方見', x, 66, 150)]);
      const bs2 = page([bx(h, x, 44, 110), bx('王小明', x, 64, 50), bx('好啊，那就老地方見', x, 84, 140)]);
      expect(sig(bs), h).toBe(withNi(false, () => sig(bs)));
      expect(sig(bs2), h).toBe(withNi(false, () => sig(bs2)));
    }
  });
  it('表格裡空值的「—」離標頭文字很遠：不是圖示，不成立卡片（gate11b 名冊）', () => {
    const roster = page([bx('—', 660, 244, 13, 16), bx('—', 660, 286, 13, 16), bx('Email', 905, 244, 34), bx('chen.demo@example.org', 989, 244, 160, 16),
      bx('Mailing addr.', 905, 272, 87), bx('同住成員', 905, 300, 52, 16), bx('林君宗', 913, 324, 39, 16), bx('Spouse', 1015, 324, 40),
      bx('邱傑均', 913, 348, 39, 16), bx('室友', 1015, 348, 24)]);
    const dates = page([bx('—', 690, 274, 13, 16), bx('04/01', 920, 274, 36, 16), bx('Email', 971, 272, 34), bx('huang.demo@example.com', 1055, 272, 182, 16),
      bx('10/23', 920, 308, 36, 16), bx('Mailing addr.', 971, 300, 87), bx('06/21', 920, 342, 36, 16)]);
    for (const bs of [roster, dates]) {
      expect(sig(bs)).toBe(withNi(false, () => sig(bs)));
      expect([...run(bs).values()].some((d) => d.reason === 'NOTIF_TEXT')).toBe(false);
    }
  });
  it('表格的「標籤｜時間」列不是通知（最左邊的標籤不當圖示）', () => {
    const bs = page([bx('建立時間', 900, 300, 56, 16), bx('10:32', 966, 300, 40, 16), bx('負責人', 900, 330, 42, 16), bx('王小明', 966, 330, 48, 16),
      bx('狀態', 900, 360, 28, 16), bx('已完成', 966, 360, 42, 16), bx('備註', 900, 390, 28, 16), bx('請於週五前回覆', 966, 390, 100, 16)]);
    expect(sig(bs)).toBe(withNi(false, () => sig(bs)));
  });
  it('圖示要緊貼標頭：24px 圖示間隔 30 遮，間隔 60 不成立（和 v8.2 一樣）', () => {
    const near = bx('今晚七點在老地方見', 980, 66, 150);
    expect(run(page([icon('', 0, 980 - 24 - 30, 44, 24), bx('LINE · 剛剛', 980, 44, 110), near])).get(near.id)?.action).toBe('mask');
    const far = page([icon('', 0, 980 - 24 - 60, 44, 24), bx('LINE · 剛剛', 980, 44, 110), bx('今晚七點在老地方見', 980, 66, 150)]);
    expect(sig(far)).toBe(withNi(false, () => sig(far)));
  });
});
