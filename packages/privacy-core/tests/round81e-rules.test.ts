import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { nfkcAligned } from '../src/policy/classify.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

// v8.1 第二批（R-d、R-a、R-c、Ec、Nc、Nj、Nm、Na、Lw、Rp、Rv、Rg；R-d0 候選 Hv 第 2 版預設關）。核心審查 2026-12-16 的回歸案例都在這裡。
// 只斷言遮或不遮（R-d 另外斷言 span 蓋住值、不含前段）。值都是合成的。

let n = 0;
const bx = (text: string, x: number, y: number, h = 20, f = 14): TextBox => ({
  id: `v81e-${n++}`, text, rect: { x, y, w: Math.max(14, [...text].reduce((a, c) => a + (c.charCodeAt(0) > 255 ? f : f * 0.6), 0)), h }, confidence: 0.96, fontPx: f,
});
const ctx = { frameWidth: 1920, frameHeight: 1080, dpiScale: 1 };
const decide = (boxes: TextBox[], b: TextBox) => explain(boxes, ctx).decisions.find((d) => d.boxId === b.id)!;
/** 和核心的 R-d 規格相同的版面：左邊有一個「狀態」框，受測的是右邊那一框。 */
const inBox = (text: string) => { const v = bx(text, 100, 100); return decide([bx('狀態', 40, 100), v], v); };
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));

const PREFIXES = ['狀態 Owner ', '客戶 王小明 ', '#12 ', '']; // 空字串：框裡只有「標籤 值」（核心審查第 2 點）

describe('v8.1 R-d：框中間的標籤（等價原則：拆成兩框會遮的，合成一框也要遮）', () => {
  it('電話、手機、聯絡方式 × 號碼寫法 × 4 種前綴', () => {
    for (const p of PREFIXES) for (const l of ['Tel', 'Tel:', 'TEL', 'Te1', 'TeI', 'Tel.', '電話', '手機', '聯絡方式', 'Phone No.', 'Mobile'])
      for (const v of ['0946  597 593', '946 597 593', '0946_597_593', '(0946) 597 593', '0946 597 59', '0946 597', '0946 597 593'])
        expect(inBox(`${p}${l} ${v}`).action, `${p}${l} ${v}`).toBe('mask');
  });
  it('以「號」結尾的標籤（帳號、學號、卡號、會員編號、身分證字號），原樣、冒號、全形冒號、連接詞', () => {
    const hao: Array<[string, string[]]> = [['帳號', ['12-3456', '0123-4567-89', '12345678']], ['學號', ['B10901234']], ['卡號', ['4111 1111 1111 1111']], ['會員編號', ['M12345678', '20231234']], ['身分證字號', ['A123456789', 'A12****789']]];
    for (const p of PREFIXES) for (const [l, vs] of hao) for (const lf of [l, `${l}:`, `${l}：`, `${l}為`]) for (const v of vs)
      expect(inBox(`${p}${lf} ${v}`).action, `${p}${lf} ${v}`).toBe('mask');
  });
  it('公司統一編號照指引不遮（框中間也一樣）', () => {
    // 統編本身不遮；前綴「客戶 王小明」的人名由 Rp 遮。Sw（span 白名單）：span 外有統編這種非白名單的字 → 整框遮（不給 span）
    for (const p of PREFIXES) for (const t of ['統一編號 12345675', '統一編號: 12345675', '統編 12345675', '公司統編 12345675']) {
      const text = `${p}${t}`, d = inBox(text);
      if (d.action === 'keep' || !d.span) continue;
      expect(!text.slice(d.span.start, d.span.end).includes('12345675'), text).toBe(true);
    }
  });
  it('span 從標籤後面起算，前段不併進值（Rp 之後：「客戶」本身是角色詞，王小明 也遮；span 不含「客戶」）', () => {
    const t = '客戶 王小明電話 946 597 593';
    const d = inBox(t);
    expect(d.action).toBe('mask');
    const sp = t.slice(d.span!.start, d.span!.end);
    expect(sp.endsWith('946 597 593') && !sp.includes('客戶'), sp).toBe(true);
    const t2 = '狀態 Owner 電話 946 597 593', d2 = inBox(t2);
    expect(t2.slice(d2.span!.start, d2.span!.end)).toBe('946 597 593');
  });
  it('連接詞（請撥、是、為）後面的值照遮', () => {
    for (const t of ['狀態 Owner 電話請撥 (02) 2345-678', '客戶 王小明電話是 946 597 593', '#12 帳號為 12-3456']) expect(inBox(t).action, t).toBe('mask');
  });
  it('不遮：標籤後面不是值、免付費客服、UI 文字', () => {
    for (const t of ['Tel 2 位', '電話 3 筆', '狀態 Owner Tel 1 支', 'Telegram 群組 5 個', '手機殼 2 個', 'Hotel 1234567', '姓名 電話 身分證 狀態', 'Tel 狀態',
      '客服 Tel 0800 123 456', '聯絡方式 請洽客服', '登入 帳號 設定', '#12 帳號 管理', '狀態 帳號 已停用', '我的 帳號 與 安全性'])
      expect(inBox(t).action, t).toBe('keep');
    // 前綴的「客戶 王小明」由 Rp 遮人名；「卡號 末四碼」不是值，不能在 span 裡
    // Sw：span 外有「末四碼」（不在白名單）時整框遮，也可以
    const t = '客戶 王小明 卡號 末四碼', d = inBox(t);
    expect(d.action === 'keep' || !d.span || !t.slice(d.span.start, d.span.end).includes('末四碼'), t).toBe(true);
  });
});

describe('v8.1 Rp、Rv、Rg：R-d 等價性質（在原頁合併「標籤框＋值框」，12-16）與 golden 誤遮', () => {
  // 拆成兩框時值框單獨就被遮（NAME_PATTERN、PASSWORD_DOTS）→ 合成一框也要遮，span 只到值
  const tail: Array<[string, string]> = [['收貨人 王明傑', '王明傑'], ['司機 鄭先生', '鄭先生'], ['召集人 賴明詩', '賴明詩'], ['Created by 曾雅', '曾雅'], ['通報人 劉怡', '劉怡'],
    ['目擊者 曾涵冠', '曾涵冠'], ['Booked by 周柏婷', '周柏婷'], ['配送員 謝小姐', '謝小姐'], ['Witness 謝冠', '謝冠'], ['To 郭君翰', '郭君翰'], ['密碼鎖 ●●●●', '●●●●']];
  it('框尾的值（4 種前綴）', () => {
    for (const p of PREFIXES) for (const [t, v] of tail) {
      const text = `${p}${t}`, d = inBox(text);
      expect(d.action, text).toBe('mask');
      if (d.span) expect(text.slice(d.span.start, d.span.end).includes(v), `${text} span`).toBe(true);
    }
  });
  it('Rg：標籤後面不是值（golden 的誤遮）', () => {
    for (const t of ['Recipient not home', 'Return to sender (3)', '目前密碼 Current password', '臨時密碼 Temporary password', '身分證字號 National ID', '車牌（如有） *',
      'Passport expiry', 'Password changed', '搜尋姓名 / 訂房編號', 'Search name, unit, phone', 'Name (as on passport)', '首頁 林口', 'Sign In'])
      expect(inBox(t).action, t).toBe('keep');
  });
  it('Rg 不放掉真的值', () => {
    for (const t of ['收件人：王小姐', '電話 0912345678', '密碼 hunter2', '客戶 王小明 電話 0912345678']) expect(inBox(t).action, t).toBe('mask');
  });
  it('Nc 要 ≥ 2 個清楚的人名；Nm 的兩個姓要不同', () => {
    const contacts = [bx('王小明', 80, 120), bx('藍鯨顧問', 80, 176)];
    expect(decide(contacts, contacts[1]!).action, '藍鯨顧問').toBe('keep');
    const v = bx('謝謝光臨', 300, 300);
    expect(decide([v], v).action, '謝謝光臨').toBe('keep');
  });
});

describe('v8.1 R-a、R-c、Ec', () => {
  it('R-a：括號、點、底線分隔的手機號碼', () => {
    for (const t of ['(0912) 345 678', '0912.345.678', '0912_345_678', '+886 912 345 678', '+886-912-345-678']) expect(inBox(t).action, t).toBe('mask');
    expect(inBox('(09) 帳號').action).toBe('keep');
  });
  it('R-c：「聯絡方式」當電話標籤（兩框）', () => {
    const v = bx('946 597 593', 140, 100);
    expect(decide([bx('聯絡方式', 40, 100), v], v).action).toBe('mask');
  });
  it('Ec：分機＋連接詞＋號碼（關掉 Ec 時不遮，證明是 Ec 補的）', () => {
    for (const t of ['分機請撥 1234', '分機是 5678', '分機為 #321', '狀態 分機請撥 1234']) expect(inBox(t).action, t).toBe('mask');
    NO_LABEL_RULES.Ec = false;
    expect(inBox('分機是 5678').action).toBe('keep');
  });
});

describe('v8.1 R-d0 候選 Hv 第 2 版（預設關）', () => {
  const over = ['手機 128GB 黑色', '電話費 350 元', '手機殼 2 個 NT$ 390', '手機 6.7 吋 256GB', '電話費: 1,280', '手機：128GB',
    '行動電話 · 09:41', 'Phone · 1O:l7am', '與地址距離：12 m', '密碼強度：弱', '你的密碼已於 2026/12/04 變更'];
  const pii = ['電話號碼0912345678', '手機:0912 345 678', '電話 0912 345 678', '行動電話 0912345678', '聯絡電話（必填）: 0912345678', 'Tel 946 597 593', '電話 (02) 2345-6789',
    '帳號 12345678', '帳號: 1234-5678', '身分證字號: A12****789', '卡號 4111 1111 1111 1111', '手機 09xx-xxx-678',
    // 核心審查：標籤＋連接詞＋值（市話、分機、帳號），Hv 開也必須照遮
    '電話請撥 02-2345-6789', '電話是 (02)2345-6789', '電話為 02 2345 6789', '聯絡電話請洽 07-123-4567', '手機請打 0912 345 678', '分機請撥 1234', '分機是 5678', '分機為 #321',
    '帳號是 12345678', '帳號為 0123-4567-89', '帳號請填 9876543210',
    // 第 1 版 Hb、Hv 在 golden 放掉的句型（同一形狀，數字是新造的）
    '手機改為 0957 123 456', 'DMS 驗證碼傳到我手機了：402913', '員工編號已存在：201', '身分證字號重複：Y21', '手機號碼位數不足：0988-987-99', '密碼 2026/12/04',
    '電話 12:30 後撥 0912345678', 'Tel 02:2345 6789'];
  it('預設關', () => { expect(NO_LABEL_RULES.Hv).toBe(false); });
  it('開啟時：誤遮變成不遮，真的個資照遮', () => {
    NO_LABEL_RULES.Hv = true;
    try {
      for (const t of over) expect(inBox(t).action, t).toBe('keep');
      for (const t of pii) expect(inBox(t).action, t).toBe('mask');
    } finally { NO_LABEL_RULES.Hv = false; }
  });
});

describe('v8.1 Nc、Nj、Nm：Nf 開時，名單、日文人名、冠夫姓照遮（核心審查第 1 點）', () => {
  const col = (names: string[], x: number, y0: number, dy: number) => names.map((t, k) => bx(t, x, y0 + dy * k));
  const masked = (boxes: TextBox[], texts: string[]) => { const d = new Map(explain(boxes, ctx).decisions.map((x) => [x.boxId, x.action])); for (const b of boxes) if (texts.includes(b.text)) expect(d.get(b.id), b.text).toBe('mask'); };
  const kept = (boxes: TextBox[], texts: string[]) => { const d = new Map(explain(boxes, ctx).decisions.map((x) => [x.boxId, x.action])); for (const b of boxes) if (texts.includes(b.text)) expect(d.get(b.id), b.text).toBe('keep'); };
  it('好友列表（沒有欄頭）', () => { const names = ['王小明', '施詹美惠', '林志豪', '陳林美玉']; masked([...col(names, 80, 120, 56), bx('好友', 40, 60)], names); });
  it('群組成員（側欄，含日文人名）', () => { const names = ['田中太郎', '佐藤花子', '林美玲', '蔡詹秀蘭', '鈴木一郎']; masked([...col(names, 1500, 200, 40), bx('成員 5', 1500, 160)], names); });
  it('會議參與者（視訊格下方，同一列）', () => { const names = ['王大明', '蔡游美華', '鈴木一郎', 'Kevin Chen']; masked([...names.map((t, k) => bx(t, 60 + 370 * k, 600)), bx('靜音', 60, 1000)], names); });
  it('單獨出現的冠夫姓、日文人名', () => { masked([bx('陳林美玉', 300, 300), bx('高橋健太', 300, 500)], ['陳林美玉', '高橋健太']); });
  it('不遮：一排遊戲名（4 字單姓樣式）、日系店名', () => {
    const games = ['古城謎案', '林中小屋', '王國之淚', '石器時代', '高塔守衛'];
    kept([...games.map((t, k) => bx(t, 60 + 300 * k, 400)), ...games.map((_, k) => bx(`NT$ ${290 + 30 * k}`, 60 + 300 * k, 430))], games);
    const shops = ['小林製藥', '山田電器', '田中商店', '佐藤製薬'];
    kept(shops.map((t, k) => bx(t, 100, 150 + 50 * k)), shops);
  });
  it('關掉 Nc、Nj、Nm 時，名單裡 4 字單姓樣式的人名回到 Nf 的不遮（證明是這三條補的）', () => {
    NO_LABEL_RULES.Nc = false; NO_LABEL_RULES.Nj = false; NO_LABEL_RULES.Nm = false;
    kept([...col(['王小明', '施詹美惠'], 80, 120, 56)], ['施詹美惠']);
  });
});

describe('v8.1 Lw：Lx 的英文標籤要整框（Steam 這類商店頁，核心審查第 4 點）', () => {
  it('遊戲名、商店 UI 不遮', () => {
    const games = ['Street Fighter 6', 'Octopath Traveler II', 'Supermarket Cashier Simulator', 'The Renter', 'Little Street Traveler', 'Cashier Life'];
    const boxes = [...['Top Sellers', 'Free To Play', 'Early Access', 'Deluxe Edition'].map((t, k) => bx(t, 40 + 180 * k, 90)), ...games.map((t, k) => bx(t, 300, 200 + 70 * k))];
    const d = new Map(explain(boxes, ctx).decisions.map((x) => [x.boxId, x.action]));
    for (const b of boxes) expect(d.get(b.id), b.text).toBe('keep');
  });
  it('整框的英文標籤照舊配值', () => {
    for (const [l, v] of [['Cashier', 'Kevin Chen'], ['Cashier:', 'Kevin Chen'], ['Traveler', 'Amy Wang'], ['Deliver to', '12 Park Street']]) {
      const vb = bx(v!, 120 + 9 * l!.length, 100);
      expect(decide([bx(l!, 100, 100), vb], vb).action, `${l} | ${v}`).toBe('mask');
    }
  });
});

describe('v8.1 Na：NFKC 後字的位置錯開時不給 span（核心審查第 3 點）', () => {
  it('nfkcAligned', () => {
    expect(nfkcAligned('電話: 946 597 593')).toBe(true);
    expect(nfkcAligned('Å 電話: 946 597 593 ﬁ')).toBe(false); // 前面 2 合 1、後面 1 展開成 2，總長度不變
  });
  it('錯開時整框遮；沒錯開時只遮值', () => {
    for (const t of ['Å 電話: 946 597 593 ﬁ', 'Å 狀態 Owner Tel 946 597 593 ﬁ', 'é 帳號: 12-3456 ﬁx']) {
      const d = inBox(t); expect(d.action, t).toBe('mask'); expect(d.span, t).toBeUndefined();
    }
    const d = inBox('電話: 946 597 593'); expect(d.span).toEqual({ start: 4, end: 15 });
  });
});

describe('v8.1 Tl：dpr 2 和 dpr 1 的判斷相同（核心審查第 7 點）', () => {
  it('左上角 3 個點、密碼點', () => {
    const run = (k: number) => {
      const b = (id: string, text: string, x: number, y: number, w: number, h: number): TextBox => ({ id, text, rect: { x: x * k, y: y * k, w: w * k, h: h * k }, confidence: 0.95, fontPx: 13 * k });
      return explain([b('dots', '•••', 12, 10, 40, 14), b('t', 'Inbox', 300, 10, 50, 16), b('pw', '密碼', 400, 300, 40, 18), b('pv', '•••', 450, 300, 30, 18)], { frameWidth: 1440 * k, frameHeight: 900 * k, dpiScale: k }).decisions.map((d) => `${d.boxId}:${d.action}`);
    };
    expect(run(2)).toEqual(run(1));
    expect(run(1)).toEqual(['dots:keep', 't:keep', 'pw:keep', 'pv:mask']);
  });
});
