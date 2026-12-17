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

// v821g（PM 12-17 19:2x）：v821f 在瀏覽器的第 7 頁沒過。下面是 QA 的真實 OCR 框（1920×1080；[x, y, w, h, 文字, 信心]，頁面文字都是合成的）。
// 原因：重試的時間欄檢查用 6 行，真實疊放卡片的標頭間距只有 3.2–4.4 行；圖示只框到一角的空白碎片「」7×3px 寬高比超過 2；
// 疊放卡片的最後一行超出上一張卡片的 4 行上限。
const P7: Array<[number, number, number, number, string, number]> = [
  [1471, 11, 88, 24, "LINE·剛剛", 0.99],
  [1444, 14, 16, 18, "E", 0.938],
  [1472, 41, 180, 20, "明天的會議改到下午三點", 1.0],
  [78, 77, 100, 20, "專案進度週報", 0.994],
  [1472, 89, 146, 20, "ExampleChat·剛剛", 0.995],
  [1446, 92, 13, 14, "E", 0.982],
  [78, 117, 260, 20, "本週完成：登入頁改版、通知設定頁", 0.998],
  [1473, 117, 191, 20, "你的包裹已經放在管理室了", 0.96],
  [80, 158, 258, 19, "下週預計：付款流程測試、 效能調整", 0.992],
  [1436, 164, 118, 23, "LINE·2 分鐘前", 0.942],
  [1438, 193, 148, 20, "晚上記得帶鑰匙回家", 0.971],
  [78, 197, 244, 20, "待確認：活動頁的文案與圖片授權", 0.998],
  [1437, 240, 177, 23, "ExampleChat·3 分鐘前", 0.972],
  [1437, 268, 134, 23, "週五前請回覆問卷", 0.981],
  [1485, 316, 126, 23, "LINE·下午 3:12", 0.962],
  [1457, 326, 7, 3, "", 0],
  [1486, 342, 39, 23, "志明", 1.0],
  [1487, 368, 147, 23, "我已經到餐廳門口了", 0.999],
  [1486, 418, 153, 23, "範例通訊·下午3:12", 0.949],
  [1454, 423, 13, 14, "K", 0.946],
  [1485, 442, 42, 26, "雅婷", 1.0],
  [1488, 471, 176, 20, "報告我放在共用資料夾了", 0.999],
  [1436, 519, 93, 24, "Slack·剛剛", 0.995],
  [1436, 546, 40, 23, "冠廷", 0.999],
  [1436, 572, 225, 23, "the contract is ready for review", 0.969],
  [1437, 621, 145, 23, "範例通訊.1 分鐘前", 0.937],
  [1436, 646, 41, 26, "佩珊", 1.0],
  [1437, 674, 103, 23, "晚餐要吃什麼", 0.973],
  [1441, 719, 31, 31, "訊", 0.999],
  [1478, 723, 101, 24, "Slack·10:32", 0.986],
  [1476, 752, 238, 26, "your meeting starts in 5 minutes", 0.983],
  [1478, 799, 121, 24, "Slack·5分鐘前", 0.988],
  [1478, 826, 94, 23, "Nina Castell", 0.949],
  [1480, 854, 216, 20, "please send the slides tonight", 0.984],
  [1440, 900, 41, 17, "CHAT", 0.994],
  [1486, 902, 121, 23, "Slack·8分鐘前", 0.979],
  [1490, 930, 132, 23, "下週二記得交週報", 0.995],
  [1439, 976, 42, 17, "CHAT", 0.989],
  [1486, 978, 178, 23, "ExampleChat·8 分鐘前", 0.97],
  [1488, 1005, 150, 23, "停車場今天下午整修", 1.0],
];
const P7_MUST = ["你的包裹已經放在管理室了", "晚上記得帶鑰匙回家", "週五前請回覆問卷", "志明", "我已經到餐廳門口了", "雅婷", "報告我放在共用資料夾了", "冠廷", "the contract is ready for review", "佩珊", "晚餐要吃什麼", "your meeting starts in 5 minutes", "Nina Castell", "please send the slides tonight", "下週二記得交週報", "停車場今天下午整修"];
const run1080 = (bs: TextBox[]) => new Map(explain(bs, { frameWidth: 1920, frameHeight: 1080, dpiScale: 1 }).decisions.map((d) => [d.boxId, d]));
const p7boxes = (): TextBox[] => P7.map(([x, y, w, h, t, c], i) => ({ id: `p7-${i}`, text: t, rect: { x, y, w, h }, confidence: c, fontPx: Math.round(h / 1.5) }));

describe('v821g：真實 OCR 的疊放通知卡片（QA 第 7 頁瀏覽器 dump）', () => {
  it('有圖示的疊放卡片、圖示碎片、超過 4 行的疊放卡片：內文都遮，圖示不遮', () => {
    const bs = p7boxes(), d = run1080(bs);
    for (const t of P7_MUST) { const b = bs.find((x) => x.text === t)!; expect(d.get(b.id)?.action, t).toBe('mask'); }
    for (const t of ['E', 'K', '訊', 'CHAT', '']) for (const b of bs.filter((x) => x.text === t)) expect(d.get(b.id)?.action, `icon ${JSON.stringify(t)}`).toBe('keep');
  });
  it('關掉 Ni 時這些內文不遮（v8.2 的行為），打開 Ni 只加遮', () => {
    const bs = p7boxes();
    const off = withNi(false, () => run1080(bs)), on = run1080(bs);
    const b = bs.find((x) => x.text === '你的包裹已經放在管理室了')!;
    expect(off.get(b.id)?.action).toBe('keep');
    for (const x of bs) if (off.get(x.id)?.action === 'mask') expect(on.get(x.id)?.action, x.text).toBe('mask');
  });
  it('疊放續接遇到下一張卡片（圖示＋標頭）就停；內文剛好是標頭形狀、在正常行距時不當新種子（核心審查 T1／T2）', () => {
    const b = (t: string, x: number, y: number, w: number, h = 23) => bx(t, x, y, w, h, 0.97);
    // T2
    const s2 = b('佩珊', 1436, 627, 41), m2 = b('晚餐要吃什麼', 1437, 655, 103), ic3 = b('訊', 1441, 700, 31, 31), h3 = b('Slack · 10:32', 1478, 704, 101, 24);
    const t2 = [b('專案進度週報', 78, 120, 100, 20), b('Slack · 剛剛', 1436, 500, 93), b('冠廷', 1436, 527, 40), b('合約已經準備好了', 1436, 553, 140), b('範例通訊 · 1 分鐘前', 1437, 602, 145), s2, m2, ic3, h3, b('your meeting starts in 5 minutes', 1476, 733, 238, 26)];
    const d2 = run1080(t2);
    expect(d2.get(m2.id)?.action).toBe('mask');
    expect(`${d2.get(ic3.id)?.action} ${d2.get(h3.id)?.action}`).toBe('keep keep');
    // T1
    const u4 = b('下週計畫', 1436, 635, 70);
    const t1 = [b('專案進度週報', 78, 120, 100, 20), b('Slack · 剛剛', 1436, 500, 93), b('會議 · 下午 3:00', 1436, 527, 120), b('專案進度', 1436, 554, 70), b('設計稿審查', 1436, 581, 90), b('本週任務', 1436, 608, 70), u4];
    expect(run1080(t1).get(u4.id)?.action).toBe('keep');
  });
});

// v821h（gate11g 12-17 20:3x）：表格不是通知卡片。框取自合成訓練資料（[x, y, w, h, 文字, 信心, 要保留=1]）。
// TOAST_TABLE：工作清單的日期／狀態欄（2560×1440）。原本規則就把上面幾列誤成立成卡片，只有時間的「Yesterday」在誤成立卡片的內文裡，
// v821g 的疊放續接把它當新種子，又往下多遮 4 列；新種子要是完整的標頭（App／未知 App ＋時間）。
const TOAST_TABLE: Array<[number, number, number, number, string, number, number]> = [
  [1183, 319, 81, 19, "Yesterday", 0.857, 0],
  [1439, 319, 99, 19, "In progress", 0.893, 0],
  [1183, 347, 81, 19, "Yesterday", 0.939, 0],
  [1439, 347, 99, 19, "In progress", 0.967, 0],
  [1183, 374, 54, 19, "1/3/26", 0.932, 0],
  [1439, 374, 36, 19, "Done", 0.872, 0],
  [1183, 403, 81, 19, "Yesterday", 0.982, 0],
  [1439, 403, 36, 19, "Done", 0.883, 0],
  [1183, 436, 81, 19, "Yesterday", 0.848, 0],
  [1439, 436, 45, 19, "To do", 0.908, 0],
  [1183, 467, 54, 19, "7/5/26", 0.893, 0],
  [1439, 467, 45, 19, "To do", 0.9, 0],
  [1183, 494, 27, 19, "Thu", 0.883, 1],
  [1439, 494, 45, 19, "To do", 0.866, 1],
  [1183, 524, 63, 19, "9/27/26", 0.949, 0],
  [1439, 524, 45, 19, "To do", 0.904, 0],
  [1183, 554, 72, 19, "11/21/26", 0.828, 1],
  [1439, 554, 99, 19, "In progress", 0.825, 0],
  [1183, 581, 27, 19, "Wed", 0.969, 0],
  [1439, 581, 36, 19, "Done", 0.932, 0],
  [1183, 610, 54, 19, "Jan 16", 0.975, 0],
  [1439, 610, 99, 19, "In progress", 0.939, 0],
  [1183, 641, 81, 19, "Yesterday", 0.883, 0],
  [1439, 641, 45, 19, "To do", 0.927, 0],
  [1183, 673, 81, 19, "Yesterday", 0.965, 0],
  [1439, 673, 99, 19, "In progress", 0.856, 0],
  [1072, 348, 71, 17, "Stackwise", 0.929, 0],
  [1488, 348, 24, 17, "10h", 0.972, 0],
  [1048, 370, 306, 22, "邱品婷 mentioned you in #design", 0.92, 0],
  [1048, 395, 292, 22, "Mr. Abernathy will join later", 0.85, 0],
  [1048, 424, 38, 20, "View", 0.976, 0],
];
// ORDERS_TABLE：課程訂單表（1280×800）。付款方式「LINE Pay」左邊是優惠碼和金額「4,000」；v821g 的重試把金額當成圖示，整個表格成立成卡片。金額形狀不當圖示。
const ORDERS_TABLE: Array<[number, number, number, number, string, number, number]> = [
  [783, 166, 116, 16, "IELTS 7.0 Sprint", 0.949, 0],
  [1004, 166, 36, 16, "1,100", 0.97, 0],
  [1053, 166, 44, 16, "NEWBIE", 0.914, 0],
  [1153, 166, 125, 16, "Visa •••• 1047", 0.988, 0],
  [783, 194, 116, 16, "GSAT Math Review", 0.848, 0],
  [1004, 194, 36, 16, "5,200", 0.87, 0],
  [1053, 194, 66, 16, "TEACHER10", 0.94, 0],
  [1153, 194, 58, 16, "JCB 4148", 0.982, 0],
  [783, 222, 124, 16, "UX Writing Basics", 0.832, 0],
  [1004, 222, 36, 16, "4,400", 0.849, 0],
  [1153, 222, 58, 16, "JCB 8585", 0.857, 0],
  [783, 250, 87, 16, "Data Viz 101", 0.946, 0],
  [1004, 250, 36, 16, "3,900", 0.979, 0],
  [1053, 250, 44, 16, "NEWBIE", 0.938, 0],
  [1153, 250, 87, 16, "ATM transfer", 0.719, 0],
  [783, 278, 124, 16, "UX Writing Basics", 0.9, 0],
  [1004, 278, 36, 16, "1,10O", 0.827, 0],
  [1153, 278, 58, 16, "JCB 2844", 0.877, 0],
  [783, 306, 124, 16, "UX Writing Basics", 0.928, 0],
  [1004, 306, 36, 16, "4,000", 0.936, 0],
  [1053, 306, 66, 16, "TEACHER10", 0.927, 1],
  [1153, 306, 58, 16, "LINE Pay", 0.882, 0],
  [783, 334, 87, 16, "Data Viz 101", 0.969, 0],
  [1004, 334, 36, 16, "2,700", 0.838, 0],
  [1053, 334, 44, 16, "NEWBIE", 0.843, 1],
  [1153, 334, 58, 16, "JCB 9954", 0.971, 0],
  [783, 362, 138, 16, "Python for Teachers", 0.938, 0],
  [1004, 362, 36, 16, "4,300", 0.714, 0],
  [1053, 362, 44, 16, "NEWBIE", 0.914, 1],
  [1153, 362, 109, 16, "Mastercard 9972", 0.839, 0],
  [783, 390, 124, 16, "UX Writing Basics", 0.92, 0],
  [1004, 390, 36, 16, "5,100", 0.877, 0],
  [1153, 390, 58, 16, "LINE Pay", 0.984, 0],
  [783, 418, 124, 16, "UX Writing Basics", 0.889, 0],
  [1004, 418, 36, 16, "1,500", 0.972, 0],
  [1053, 418, 58, 16, "WINTER25", 0.94, 0],
  [1153, 418, 58, 16, "LINE Pay", 0.918, 0],
];
const fixture = (rows: Array<[number, number, number, number, string, number, number]>, tag: string) => rows.map(([x, y, w, h, t, c, keep], i) => ({ box: { id: `${tag}-${i}`, text: t, rect: { x, y, w, h }, confidence: c, fontPx: Math.round(h * 0.9) } as TextBox, keep: keep === 1 }));

describe('v821h：表格欄不是疊放的通知卡片', () => {
  it('工作清單的日期／狀態欄：只有時間的框不當續接的種子', () => {
    const f = fixture(TOAST_TABLE, 'tt');
    const d = new Map(explain(f.map((x) => x.box), { frameWidth: 2560, frameHeight: 1440, dpiScale: 1 }).decisions.map((x) => [x.boxId, x]));
    for (const x of f.filter((x) => x.keep)) expect(d.get(x.box.id)?.action, x.box.text).toBe('keep');
  });
  it('訂單表：金額「4,000」不是「LINE Pay」的 App 圖示', () => {
    const f = fixture(ORDERS_TABLE, 'ot');
    const d = new Map(explain(f.map((x) => x.box), { frameWidth: 1280, frameHeight: 800, dpiScale: 1 }).decisions.map((x) => [x.boxId, x]));
    for (const x of f.filter((x) => x.keep)) expect(d.get(x.box.id)?.action, x.box.text).toBe('keep');
  });
});

// v8.2.1 Nit（核心簽名條件 1，PM 12-17）：畫面頂端 3% 帶（1080 高時 y < 32.4）裡的通知卡片。原本的路徑和 Nh 只在 y ≥ 0.03H 找種子，
// 全螢幕 App 的橫幅、分頁擷取的網頁 toast 貼著頂端時整張卡片不成立（QA 第 7 頁最上面那張）。種子要在右側（x ≥ 0.55W）、
// 同時有 App 名稱和時間，下面要有對齊的內文；選單列、分頁列、網頁狀態列不算。Nit='any' 不要求圖示，'icon' 要求標頭左邊有圖示框。值都是合成的。
const tb = (text: string, x: number, y: number, w: number, h = 22, c = 0.97): TextBox => ({ id: `nit-${n++}`, text, rect: { x, y, w, h }, confidence: c, fontPx: Math.round(h / 1.5) });
const pg1080 = (): TextBox[] => [tb('專案進度週報', 78, 120, 100, 20), tb('本週完成：登入頁改版', 78, 160, 200, 20)];
const sig1080 = (bs: TextBox[]) => { const d = run1080(bs); return bs.map((b) => `${d.get(b.id)?.action}:${d.get(b.id)?.reason}`).join(' '); };
const withNit = <T>(v: false | 'icon' | 'any', f: () => T): T => { const was = NO_LABEL_RULES.Nit; NO_LABEL_RULES.Nit = v; try { return f(); } finally { NO_LABEL_RULES.Nit = was; } };
// [名稱, 方框, 要遮的框, 有沒有圖示框]
const topPos = (): Array<[string, TextBox[], TextBox[], boolean]> => {
  const c1 = [tb('E', 1444, 14, 16, 18, 0.94), tb('LINE·剛剛', 1471, 11, 88, 24), tb('明天的會議改到下午三點', 1472, 41, 180, 20)];
  const c2 = [tb('Slack · 剛剛', 1500, 14, 110), tb('晚上記得帶鑰匙回家', 1500, 42, 150)];
  const c3 = [tb('', 1470, 10, 22, 22, 0), tb('LINE · 下午 3:12', 1500, 10, 130), tb('志明', 1500, 38, 40), tb('我已經到餐廳門口了', 1500, 64, 150)];
  return [
    ['有圖示的 toast，標頭 y=11（QA 第 7 頁第一張）', [...pg1080(), ...c1], [c1[2]!], true],
    ['分頁擷取的網頁 toast，標頭 y=14，沒有圖示', [...pg1080(), ...c2], [c2[1]!], false],
    ['全螢幕橫幅 y=10，空白圖示框，寄件人＋內文', [...pg1080(), ...c3], [c3[2]!, c3[3]!], true],
  ];
};
const topNeg = (): Array<[string, TextBox[]]> => [
  ['macOS 選單列：狀態圖示＋時鐘，下面是對齊的頁面欄', [...pg1080(), tb('', 1600, 4, 18, 18, 0), tb('', 1630, 4, 18, 18, 0), tb('週四 下午7:35', 1700, 4, 120, 20), tb('帳號設定', 1700, 40, 80), tb('個人資料', 1700, 70, 80)]],
  ['選單列只有時鐘＋圖示', [...pg1080(), tb('', 1650, 4, 18, 18, 0), tb('19:35', 1680, 4, 50, 20), tb('下載', 1680, 40, 40), tb('歷史紀錄', 1680, 70, 80)]],
  ['瀏覽器分頁列：favicon＋分頁標題，下面是資料夾清單', [...pg1080(), tb('', 1100, 8, 16, 16, 0), tb('Gmail · 3 封新郵件', 1124, 6, 150, 20), tb('收件匣', 1124, 40, 60), tb('寄件備份', 1124, 66, 70)]],
  ['網頁 App 的狀態列（沒有時間）＋頻道清單', [...pg1080(), tb('', 1460, 8, 20, 20, 0), tb('Slack · 已連線', 1490, 8, 110), tb('# general', 1490, 40, 90), tb('# random', 1490, 66, 90)]],
];

describe('v8.2.1 Nit：畫面頂端 3% 帶的通知卡片', () => {
  it('頂端的卡片內文遮成通知內文（預設 Nit=any），圖示本身不遮', () => {
    for (const [name, bs, want] of topPos()) {
      const d = run1080(bs);
      for (const b of want) expect(`${d.get(b.id)?.action}:${d.get(b.id)?.reason}`, `${name} / ${b.text}`).toBe('mask:NOTIF_TEXT');
      for (const b of bs.filter((x) => x.text === '' || x.text === 'E')) expect(d.get(b.id)?.action, `${name} / icon`).toBe('keep');
    }
  });
  it('關掉 Nit 時這些內文不遮（頂端帶在 v8.2 的行為）；打開只加遮', () => {
    for (const [name, bs, want] of topPos()) {
      const off = withNit(false, () => run1080(bs)), on = run1080(bs);
      for (const b of want) expect(off.get(b.id)?.action, `${name} / ${b.text}`).toBe('keep');
      for (const b of bs) if (off.get(b.id)?.action === 'mask') expect(on.get(b.id)?.action, `${name} / ${b.text}`).toBe('mask');
    }
  });
  it("Nit='icon' 只收有圖示框的卡片：沒有圖示的網頁 toast 不遮", () => {
    for (const [name, bs, want, hasIcon] of topPos()) {
      const d = withNit('icon', () => run1080(bs));
      for (const b of want) expect(d.get(b.id)?.action, `${name} / ${b.text}`).toBe(hasIcon ? 'mask' : 'keep');
    }
  });
  it('選單列、只有時鐘、分頁列、狀態列：打開 Nit 結果完全不變', () => {
    for (const [name, bs] of topNeg()) {
      expect(sig1080(bs), name).toBe(withNit(false, () => sig1080(bs)));
      const d = run1080(bs);
      for (const b of bs) if (b.rect.y < 32) expect(d.get(b.id)?.action, `${name} / ${b.text}`).toBe('keep');
    }
  });
});

// v8.2.2 Ncx（PM 12-18，只加遮，都在 Ni 後處理裡）：QA 第 7 頁新版面的兩個缺口。值都是合成的。
// (1) 上一張卡片在第一輪就由 Nh 成立、把下一張卡片的標頭吸進 4 行內文 → 疊放續接的種子也從 Nh／Nu 卡片裡找，標頭列緊貼的圖示「K」當 skip。
// (2) 並排的網頁 toast 和通知疊同高：toast 內文那一列吃到右邊那疊的圖示和標頭（> 2 框）→ 遠在右邊、是另一張卡片完整標頭或其圖示的框不算。
const withNcx = <T>(on: boolean, f: () => T): T => { const was = NO_LABEL_RULES.Ncx; NO_LABEL_RULES.Ncx = on; try { return f(); } finally { NO_LABEL_RULES.Ncx = was; } };
const sbsPos = (): Array<[string, TextBox[], TextBox[], TextBox[]]> => {
  const out: Array<[string, TextBox[], TextBox[], TextBox[]]> = [];
  for (const dy of [0, 7]) {
    const body = tb('樣品明早寄到公司', 1097, 52, 134, 24), ic = tb('E', 1444, 48 + dy, 19, 17, 0.83), sh = tb('LINE·剛剛', 1469, 45 + dy, 90, 24);
    out.push([`頂端 toast 和右側通知疊並排（Δy ${dy}）`, [...pg1080(), tb('Slack·剛剛', 1096, 24, 92, 24), body, ic, sh, tb('明天的會議改到下午三點', 1471, 74 + dy, 182, 23)], [body], [ic, sh]]);
  }
  const k = tb('K', 1454, 457, 13, 14, 0.95), last = tb('報告我放在共用資料夾了', 1487, 505, 177, 20);
  out.push(['Nh 卡片吸進下一張的標頭，下一張的最後一行', [...pg1080(), tb('LINE·下午 3:12', 1485, 350, 130, 23), tb('志明', 1485, 376, 40, 23), tb('我已經到餐廳門口了', 1487, 402, 147, 23), k, tb('範例通訊·下午3:12', 1485, 452, 154, 23), tb('雅婷', 1485, 476, 42, 26), last], [last], [k]]);
  return out;
};
const sbsNeg = (): Array<[string, TextBox[]]> => {
  const inbox: TextBox[] = [tb('收件匣', 1100, 300, 60), tb('', 1070, 300, 20, 20, 0), tb('Gmail · 剛剛', 1100, 330, 110)];
  ['王小明', '陳美玲', '林志豪', '張雅婷', '李建宏', '黃淑芬'].forEach((s, i) => inbox.push(tb(s, 1100, 370 + 32 * i, 60), tb('週會資料已更新，請查看', 1170, 370 + 32 * i, 170), tb(`${9 + i}:${10 + i}`, 1760, 370 + 32 * i, 40)));
  const sync: TextBox[] = [tb('Slack · 剛剛', 1100, 10, 100, 20)];
  ['設計稿', '會議紀錄', '合約草稿', '報價單'].forEach((s, i) => sync.push(tb(s, 1100, 40 + 30 * i, 60, 20), tb('12 MB', 1300, 40 + 30 * i, 50, 20), tb('', 1580, 40 + 30 * i, 18, 18, 0), tb('Dropbox · 剛剛', 1600, 40 + 30 * i, 120, 20)));
  const orders: TextBox[] = [tb('LINE · 剛剛', 1500, 300, 100)];
  ['訂單 1042', '訂單 1043', '訂單 1044', '訂單 1045'].forEach((s, i) => orders.push(tb(s, 1500, 330 + 30 * i, 80), tb('已出貨', 1590, 330 + 30 * i, 50), tb(`Slack · 10:3${i}`, 1800, 330 + 30 * i, 100)));
  return [['收件匣清單：寄件人｜主旨｜最右邊的時間欄', [...pg1080(), ...inbox]], ['頂端帶的同步表：名稱｜大小｜最右邊的圖示＋App·時間欄', [...pg1080(), ...sync]], ['訂單表：編號｜狀態｜最右邊的 App·時間欄', [...pg1080(), ...orders]]];
};

describe('v8.2.2 Ncx：並排的 toast、被 Nh 卡片吸進去的下一張卡片', () => {
  it('toast 內文、下一張卡片的最後一行都遮成通知內文；圖示和右側那疊的標頭不遮', () => {
    for (const [name, bs, want, keep] of sbsPos()) {
      const d = run1080(bs);
      for (const b of want) expect(`${d.get(b.id)?.action}:${d.get(b.id)?.reason}`, `${name} / ${b.text}`).toBe('mask:NOTIF_TEXT');
      for (const b of keep) expect(d.get(b.id)?.action, `${name} / ${b.text}`).toBe('keep');
    }
  });
  it('關掉 Ncx 就是 v8.2.1 的行為（這些框不遮）；打開只加遮', () => {
    for (const [name, bs, want] of sbsPos()) {
      const off = withNcx(false, () => run1080(bs)), on = run1080(bs);
      for (const b of want) expect(off.get(b.id)?.action, `${name} / ${b.text}`).toBe('keep');
      for (const b of bs) if (off.get(b.id)?.action === 'mask') expect(on.get(b.id)?.action, `${name} / ${b.text}`).toBe('mask');
    }
  });
  it('表格、清單的最右欄是時間或 App·時間時照樣中斷：打開 Ncx 結果完全不變', () => {
    for (const [name, bs] of sbsNeg()) expect(sig1080(bs), name).toBe(withNcx(false, () => sig1080(bs)));
  });
  // 核心 12-17 審查（U）：Ncx 放寬內文列以後卡片會多讀幾行，第 3 行是導覽詞或很寬的行時整張卡片被拒。
  // 後處理先跑一輪 Ncx 關（等於 v8.2.1）、再跑一輪 Ncx 開、取聯集，所以 v8.2.1 遮的第 1 行照樣遮（沒有聯集時這個案例會失敗）。
  it('Ncx 讓卡片多讀到導覽詞或很寬的行而整張被拒時，v8.2.1 原本遮的內文照樣遮（兩輪聯集）', () => {
    const line3: Array<[string, () => TextBox]> = [['導覽詞', () => tb('總覽', 1097, 108, 40, 24)], ['寬度 > 560', () => tb('請在週五前把報告和簡報檔案一起上傳到共用資料夾並通知所有相關同事確認內容', 1097, 108, 620, 24)]];
    for (const [name, l3] of line3) {
      const l1 = tb('樣品明早寄到公司', 1097, 52, 134, 24);
      const bs = [...pg1080(), tb('Slack·剛剛', 1096, 24, 92, 24), l1, tb('週五前請回覆', 1097, 80, 110, 24), tb('E', 1444, 83, 19, 17, 0.83), tb('LINE·剛剛', 1469, 80, 90, 24), l3()];
      expect(withNcx(false, () => run1080(bs)).get(l1.id)?.action, `${name}（Ncx 關）`).toBe('mask');
      expect(run1080(bs).get(l1.id)?.action, `${name}（Ncx 開）`).toBe('mask');
    }
  });
});

// v8.2.2 Ncx2（QA 12-18 第 10 頁 topstack）：通知疊沒有圖示時，toast 內文那一列只有 2 框（內文＋那疊的標頭），Ncx 的例外（> 2 框）跑不到。
// 第三輪才套：2 框的列，遠端標頭下面緊接它自己的內文（真的是另一張卡片）才不算。兩欄表格右欄是標頭形狀的照舊（核心／PM 12-18 的負例）。值都是合成的。
const withNcx2 = <T>(on: boolean, f: () => T): T => { const was = NO_LABEL_RULES.Ncx2; NO_LABEL_RULES.Ncx2 = on; try { return f(); } finally { NO_LABEL_RULES.Ncx2 = was; } };
const p10 = (dy: number): [TextBox[], TextBox] => {
  const body = tb('倉庫鑰匙在櫃台', 1097, 53, 118, 23);
  return [[...pg1080(), tb('Slack·剛剛', 1097, 24, 91, 24), body, tb('LINE·2分鐘前', 1436, 45 + dy, 117, 24), tb('晚點打電話給我', 1436, 74 + dy, 119, 23), tb('Slack·5 分鐘前', 1437, 134, 120, 23), tb('簡報檔已經上傳', 1437, 162, 118, 23)], body];
};
const kvTables = (): Array<[string, TextBox[]]> => {
  const T: Array<[string, Array<[string, string]>]> = [
    ['整合服務「Slack｜已連線 · 2 分鐘前」', [['Slack', '已連線 · 2 分鐘前'], ['Dropbox', '已連線 · 昨天'], ['LINE', '已連線 · 10:32'], ['Gmail', '未連線']]],
    ['活動紀錄「登入｜Chrome · 10:32」', [['登入', 'Chrome · 10:32'], ['登出', 'Safari · 昨天'], ['變更密碼', 'Chrome · 10:40'], ['登入', 'Edge · 剛剛']]],
    ['明細表，右欄是「App · 時間」', [['最後同步', 'Dropbox · 剛剛'], ['通知來源', 'LINE · 5 分鐘前'], ['建立者', 'Slack · 10:31'], ['上次備份', 'Google Drive · 昨天']]],
  ];
  const out: Array<[string, TextBox[]]> = [];
  for (const [name, rows] of T) for (const [where, x, y0, seed] of [['頂端帶', 1100, 6, 'Slack · 剛剛'], ['右側區', 1400, 300, 'Gmail · 剛剛']] as const) {
    const bs: TextBox[] = [...pg1080(), tb(seed, x, y0, 110)];
    rows.forEach(([k, v], i) => bs.push(tb(k, x, y0 + 26 * (i + 1), 60), tb(v, x + 200, y0 + 26 * (i + 1), 130)));
    out.push([`${name}／${where}`, bs]);
  }
  return out;
};

describe('v8.2.2 Ncx2：沒有圖示的通知疊旁邊的 toast（2 框的列）', () => {
  it('toast 內文遮成通知內文；關掉 Ncx2 就是 v822c 的行為（不遮）', () => {
    for (const dy of [0, 8]) {
      const [bs, body] = p10(dy);
      expect(`${run1080(bs).get(body.id)?.action}:${run1080(bs).get(body.id)?.reason}`, `Δ${dy}`).toBe('mask:NOTIF_TEXT');
      expect(withNcx2(false, () => run1080(bs)).get(body.id)?.action, `Δ${dy}（Ncx2 關）`).toBe('keep');
    }
  });
  it('只加遮：打開 Ncx2，v822c 遮的框照樣遮', () => {
    for (const dy of [0, 8]) {
      const [bs] = p10(dy);
      const off = withNcx2(false, () => run1080(bs)), on = run1080(bs);
      for (const b of bs) if (off.get(b.id)?.action === 'mask') expect(on.get(b.id)?.action, b.text).toBe('mask');
    }
  });
  it('兩欄表格（右欄是標頭形狀）不變成卡片：打開 Ncx2 結果完全不變', () => {
    for (const [name, bs] of kvTables()) expect(sig1080(bs), name).toBe(withNcx2(false, () => sig1080(bs)));
  });
  // 頂端帶的表格：v822c 完全不遮；沒有「下面緊接內文」的卡片檢查時，明細表的左欄會整欄被遮（naive 版本的反向控制）。
  // 右側區的表格在 v8.2 以來的原本通知路徑就已經當成卡片（活動紀錄整張遮），是既有的多遮，不在這裡檢查。
  // 核心 12-18（攻擊 v822e）：混合欄的設定頁，右欄只有第一格是「App · 時間」，下面是一般值（「狀態｜已連線」）。「已連線」緊接在那格下面，
  // 但同一列左邊還有「狀態」：是表格的一列，不是另一張卡片的內文（v822e 會把頂端帶整張表遮掉，這個案例在 v822e 上失敗）
  it('混合欄的兩欄表格（「最後同步｜Dropbox · 剛剛」下面是「狀態｜已連線」）不變成卡片', () => {
    const mixed: Array<[string, Array<[string, string]>]> = [
      ['同步設定', [['最後同步', 'Dropbox · 剛剛'], ['狀態', '已連線'], ['同步資料夾', '文件／專案'], ['容量', '12.3 GB']]],
      ['備份明細', [['上次備份', 'Google Drive · 昨天'], ['下次備份', '今晚 23:00'], ['保留版本', '30 天'], ['加密', '已啟用']]],
    ];
    for (const [name, rows] of mixed) {
      const bs: TextBox[] = [...pg1080(), tb('Slack · 剛剛', 1100, 6, 110)];
      rows.forEach(([k, v], i) => bs.push(tb(k, 1100, 6 + 26 * (i + 1), 60), tb(v, 1300, 6 + 26 * (i + 1), 130)));
      const d = run1080(bs);
      for (const b of bs) if (b.rect.x >= 1100) expect(d.get(b.id)?.action, `${name} / ${b.text}`).toBe('keep');
      expect(sig1080(bs), name).toBe(withNcx2(false, () => sig1080(bs)));
    }
  });
  it('頂端帶的兩欄表格，左欄（項目名稱）不遮', () => {
    for (const [name, bs] of kvTables().filter(([n]) => n.endsWith('頂端帶'))) {
      const d = run1080(bs);
      const keyX = Math.min(...bs.filter((b) => b.rect.x > 1000).map((b) => b.rect.x));
      for (const b of bs) if (b.rect.x === keyX && b.rect.y > Math.min(...bs.filter((o) => o.rect.x === keyX).map((o) => o.rect.y))) expect(d.get(b.id)?.action, `${name} / ${b.text}`).toBe('keep');
    }
  });
});

// v8.2.3（PM 12-18 範圍、核心 12-18 簽 NiLate）：NiLate。值都是合成的。
const withRule = <K extends 'NiLate', T>(k: K, v: boolean, f: () => T): T => { const was = NO_LABEL_RULES[k]; NO_LABEL_RULES[k] = v; try { return f(); } finally { NO_LABEL_RULES[k] = was; } };
const masked = (d: Map<string, { action: string }>) => new Set([...d].filter(([, x]) => x.action === 'mask').map(([id]) => id));

describe('v8.2.3 NiLate：Ni 後處理第一輪的加遮也延到最後才套', () => {
  it('只加遮：打開 NiLate，關掉時遮的框照樣遮（第 7 頁、第 10 頁的版面）', () => {
    for (const bs of [p10(0)[0], p10(8)[0], ...sbsPos().map((x) => x[1])]) {
      const off = masked(withRule('NiLate', false, () => run1080(bs))), on = masked(run1080(bs));
      for (const id of off) expect(on.has(id), id).toBe(true);
    }
  });
});
