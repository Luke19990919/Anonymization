import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

// v8.1 對 v8e 的敏感回退修正（PM 12-17 00:4x 裁定：全部 v8.1 旗標 off → on，敏感 mask→keep = 0、敏感 span 縮小 = 0）。
// golden（tune／val z1–z7、z11、z12）逐框歸因：Du 156、Ns 25、Nf 5（＋Nf/Nw 2）、Pd 4 框 mask→keep，Rd 19 框 span 縮小。
// 每一段鎖住修正後的行為，並對照「旗標關掉」（v8e）的結果。值都是合成的。

let n = 0;
const at = (text: string, x: number, y: number, f = 14, w?: number): TextBox => ({
  id: `p-${n++}`, text, rect: { x, y, w: w ?? Math.round(f * 0.9 * [...text].length) + 6, h: Math.round(f * 1.3) }, confidence: 0.96, fontPx: f,
});
const ctx = { frameWidth: 1024, frameHeight: 768, dpiScale: 1 };
const dec = (boxes: TextBox[], b: TextBox) => explain(boxes, ctx).decisions.find((d) => d.boxId === b.id)!;
const one = (text: string) => { const b = at(text, 300, 300); return dec([b], b); };
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));

describe('Du：體溫、體重、里程表欄位照 v8e 遮；時間、容量、距離、包裹重量不當金額', () => {
  it('體溫、體重（健康與身體資料，GUIDE v3.6）', () => {
    for (const t of ['發燒 39.2°C', '37.1°C', '36.8 °C', '體溫 38.5 度']) expect(one(t).action, t).toBe('mask');
    // 和 v8e（Du 關掉）完全一樣，包括 v8e 本來就不當金額的整數（72 公斤）
    for (const t of ['發燒 39.2°C', '37.1°C', '36.8 °C', '體溫 38.5 度', '體重 68.5 kg', '體重 72 公斤', '1.72 公尺']) {
      NO_LABEL_RULES.Du = false; const v8e = one(t); NO_LABEL_RULES.Du = true;
      const d = one(t);
      expect(`${d.action} ${d.reason}`, t).toBe(`${v8e.action} ${v8e.reason}`);
    }
  });
  it('里程表、體重的欄位值（標籤在上方或左邊）照遮；其他地方的距離、包裹重量、時間、容量不遮', () => {
    for (const [l, v] of [['目前里程', '239,283km'], ['Mileage', '78,498 km'], ['里程', '124,499 公里'], ['體重', '68.5 kg'], ['Weight', '72 kg']] as const) {
      const lb = at(l, 16, 326, 12), vb = at(v, 24, 349, 13);
      expect(dec([lb, vb], vb).action, `${l}｜${v}`).toBe('mask');
    }
    for (const t of ['175,706km', '3.2 km', '850 公尺', '3 件 · 16.3 kg', '16.3 kg', '32.5 小時', '1.5 GB', '2.4 GHz', '45 分鐘']) expect(one(t).action, t).toBe('keep');
  });
});

describe('Ns：只有標點的框不當通知種子，星號遮罩的值照 v8e', () => {
  it('登入表單（核心 12-17）：帳號「wei.447」不會變成通知，「************」維持 password_field', () => {
    const p = [at('歡迎回來', 22, 395, 14), at('登入帳號：', 22, 418, 9), at('wei.447', 22, 431, 10, 43), at('密碼：', 22, 449, 9),
      at('************', 22, 462, 10, 74), at('記住我', 22, 480, 10), at('登入', 22, 498, 10)];
    const ex = explain(p, ctx);
    const d = (t: string) => ex.decisions.find((x) => x.boxId === p.find((b) => b.text === t)!.id)!;
    expect(`${d('wei.447').action} ${d('wei.447').reason}`).toBe('mask ACCOUNT_PATTERN');
    expect(`${d('************').action} ${d('************').category}`).toBe('mask password_field');
    expect(ex.page.notificationBoxIds).toEqual([]);
  });
  it('標籤和值中間隔著「:」框（上下排列）→ 跳過標點框找標籤，值照遮', () => {
    const v = at('tzuhan_…', 247, 572, 22, 118);
    const p = [at('WiFi 密碼', 247, 498, 22, 115), at(':', 247, 535, 22, 13), v, at('TCK-8933', 246, 674, 13)];
    expect(dec(p, v).action).toBe('mask');
    NO_LABEL_RULES.Ns = false; expect(dec(p, v).action, 'v8e').toBe('mask'); NO_LABEL_RULES.Ns = true;
  });
});

describe('Nf／Nw：欄位的值照 v8e 當人名', () => {
  it('上方或左邊是欄位標籤（服務單位、國籍、品名）', () => {
    const cases: Array<[TextBox, TextBox]> = [
      [at('服務單位', 618, 86, 14), at('藍杉生技', 626, 112, 15)],
      [at('國籍', 228, 180, 13), at('馬來西亞', 312, 180, 13)],
      [at('品名', 24, 558, 13), at('藍牙耳機', 34, 591, 14)],
    ];
    for (const [l, v] of cases) expect(dec([l, v], v).action, `${l.text}｜${v.text}`).toBe('mask');
  });
  it('通知卡片的寄件者（正下方是較長的內文）照遮；單獨的常用詞和 4 字標題照舊不遮', () => {
    const v = at('藍鯨顧問', 1530 - 600, 544, 15);
    const p = [at('Postbox', 1494 - 600, 516, 10), v, at('【公告】辦公室搬遷', 930, 566, 14), at('明佳 你好， 請協助確認附件中的數字是否正確。', 930, 587, 14)];
    expect(dec(p, v).action).toBe('mask');
    for (const t of ['藍牙耳機', '古城謎案', '連接設備']) expect(one(t).action, t).toBe('keep');
  });
});

describe('Pd：大字主金額旁的「-22%」是漲跌幅，不是折扣', () => {
  it('概況下的大字金額照遮；商品卡（一般字級）的折扣價照舊不遮', () => {
    const v = at('$218', 397, 389, 32, 76);
    expect(dec([at('Summary', 397, 366, 13), v, at('-22%', 397, 436, 10), at('Weekend flash deal', 397, 490, 10), at('Use code SAVE13', 397, 536, 12)], v).action).toBe('mask');
    const price = at('NT$ 448', 400, 300, 14);
    expect(dec([at('無線滑鼠', 400, 270, 14), price, at('-35%', 470, 300, 11), at('加入購物車', 400, 330, 13), at('商品', 400, 200, 13)], price).action).toBe('keep');
  });
});

describe('Rd：Lg 會整框遮的黏字標籤不給 span（span 不比 main 小）', () => {
  it('「Birthday1987-04-04」「收貨人:蔡俊詩」整框遮', () => {
    for (const t of ['Birthday1987-04-04', '收貨人:蔡俊詩', '申請人：蔡君明']) {
      const d = one(t);
      expect(d.action, t).toBe('mask');
      expect(d.span, t).toBeUndefined();
    }
  });
});

describe('Dl：網域形狀的 token 至少要有一個英文字母（PM 12-17；QA mislabel 第 0 頁稅則表）', () => {
  it('稅則號「8542.31.00.00-1」不是網域：右側的稅則表不再被當成通知卡片', () => {
    const W = { frameWidth: 1920, frameHeight: 1080, dpiScale: 1 };
    const bs = [at('8542.31.00.00-1', 1200, 120), at('積體電路', 1200, 146), at('8471.50.00', 1200, 172)];
    const d = explain(bs, W);
    expect(d.page.notificationBoxIds).toEqual([]);
    NO_LABEL_RULES.Dl = false;
    expect(explain(bs, W).page.notificationBoxIds.length).toBeGreaterThan(0); // v8e：當成「網域」種子
  });
  it('有英文字母的帳號標頭照舊當網域形狀（「wei.447 · now」的通知卡片照遮，Nh 靠它）', () => {
    const W = { frameWidth: 1920, frameHeight: 1080, dpiScale: 1 };
    const bs = [at('wei.447 · now', 1500, 60, 12), at('你好，明天的會議改到下午', 1500, 84), at('請確認一下時間', 1500, 106)];
    expect(explain(bs, W).decisions.map((x) => x.action).join(' ')).toBe('mask mask mask');
  });
  it('補償：v8e 碰巧當通知遮掉的金額欄，欄裡沒有幣別的純數字（「289」）照遮', () => {
    const W = { frameWidth: 1440, frameHeight: 900, dpiScale: 1 };
    const col = ['NT$ 80,311', 'NT$ 137,804', '$8,580', '289', 'SI,497.0O 元'].map((t, k) => at(t, 971, 117 + 22 * k, 12));
    const left = ['-52.00', '-75 元', 'TWD 1,718.00', 'TWD -59,547', '-111 元'].map((t, k) => at(t, 791, 117 + 22 * k, 12));
    const bs = [...left, ...col];
    const d = explain(bs, W).decisions;
    expect(d.find((x) => x.boxId === col[3]!.id)!.action).toBe('mask');
    // 單獨的純數字（沒有金額欄）照舊不遮
    expect(one('289').action).toBe('keep');
  });
  it('補償只用在 Dl 拿掉 v8e 通知的框：沒有「-52.00」這類 token 的費用欄，純數字和 v8e 完全一樣（golden 非敏感不再新增 2353 框）', () => {
    const W = { frameWidth: 1440, frameHeight: 900, dpiScale: 1 };
    const col = ['NT$ 500', 'NT$ 1,200', '300', 'NT$ 80'].map((t, k) => at(t, 971, 117 + 22 * k, 12));
    const on = explain(col, W).decisions.map((x) => `${x.action}/${x.reason}`);
    NO_LABEL_RULES.Dl = false;
    expect(on).toEqual(explain(col, W).decisions.map((x) => `${x.action}/${x.reason}`));
  });
  it('多段號碼（稅則號「8471.50.00」）不是金額，旁邊是帳號卡號形狀的遮罩也不算', () => {
    const W = { frameWidth: 1920, frameHeight: 1080, dpiScale: 1 };
    const bs = ['8542.31.00.00-1', '8471.50.00', '8471.30.00', '8517.62.00'].map((t, k) => at(t, 1200, 120 + 26 * k));
    const d = explain(bs, W).decisions;
    for (const k of [1, 2, 3]) expect(d[k]!.reason, bs[k]!.text).not.toBe('UNKNOWN_AMOUNT_DEFAULT_MASK');
  });
});
