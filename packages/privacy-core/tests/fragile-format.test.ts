import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';
import { loadVector } from './helpers.js';

// 第六輪回歸測試（§M.4；PM 2026-12-15）：只斷言「必須遮」，不限定理由。
// 1. 「碰巧被遮住」的格式型框（§M.4 的 C 層）：只靠金額分支才遮住的 OCR 雜訊 IP、帶逗號的卡號、點分電話片段。
//    改金額規則時最容易被放掉，所以鎖起來。值都是合成的，只模仿類別，不照抄資料集的字串。
// 2. QA 第六輪嚴格 E2E 的 mislabel 頁：實際 OCR 框（tsai,jh 讀成逗號）、第五輪漏遮的 CORP\hank.lee、user=tsai.jh（同框、左框）、點分隔手機。

let n = 0;
const bx = (text: string, x: number, y: number, fontPx = 14): TextBox => ({
  id: `f${n++}`,
  text,
  rect: { x, y, w: Math.max(12, [...text].reduce((a, c) => a + (c.charCodeAt(0) > 255 ? fontPx : fontPx * 0.58), 0)), h: Math.round(fontPx * 1.3) },
  confidence: 0.9,
  fontPx,
});
const ctx = { frameWidth: 1280, frameHeight: 800, dpiScale: 1 };
const actionOf = (boxes: TextBox[], text: string, c: Parameters<typeof explain>[1] = ctx): string => {
  const t = boxes.find((b) => b.text === text);
  if (!t) throw new Error(`no box ${text}`);
  return explain(boxes, c).decisions.find((d) => d.boxId === t.id)?.action ?? 'none';
};

describe('第六輪：只靠金額分支遮住的格式型框（必須遮）', () => {
  const ipPage = (noisy: string) => [
    bx('登入紀錄', 40, 40, 18), bx('時間', 40, 80), bx('IP 位址', 220, 80), bx('裝置', 420, 80),
    ...[['03/02 09:14', '172.18.40.21', 'Chrome / macOS'], ['03/01 22:05', '10.4.233.9', 'Safari / iOS'], ['02/27 18:28', noisy, 'Edge / Windows'], ['02/25 07:51', '203.71.18.64', 'Chrome / Android']]
      .flatMap((r, j) => r.map((v, k) => bx(v, [40, 220, 420][k] as number, 110 + j * 28))),
  ];
  it.each(['172.2Z.81.140', '10.O4.233.19', '203.7S.18.64'])('IP 欄裡 OCR 讀錯的 IP：%s', (v) => {
    expect(actionOf(ipPage(v), v)).toBe('mask');
  });
  it('沒有表頭的登入 IP 清單裡 OCR 讀錯的 IP', () => {
    const page = [bx('最近登入', 40, 40, 18), ...[['03/02 09:14', '172.18.40.21'], ['03/01 22:05', '10.4.233.9'], ['02/27 18:28', '172.2Z.81.140']].flatMap((r, j) => r.map((v, k) => bx(v, [40, 220][k] as number, 80 + j * 28)))];
    expect(actionOf(page, '172.2Z.81.140')).toBe('mask');
  });
  const cardPage = (v: string) => [
    bx('門禁卡明細', 40, 40, 18),
    ...[['使用中', '03/02 08:01', '482,61937'], ['使用中', '03/01 17:45', '177,40213'], ['停用', '02/28 12:10', v]].flatMap((r, j) => r.map((x, k) => bx(x, [40, 160, 320][k] as number, 80 + j * 28))),
  ];
  it.each(['305,88412', '3O5,88412'])('卡片清單裡「設施碼,卡號」形狀的卡號：%s', (v) => {
    expect(actionOf(cardPage(v), v)).toBe('mask');
  });
  it('只有一列的卡片清單', () => {
    const page = [bx('門禁卡明細', 40, 40, 18), bx('使用中', 40, 80), bx('03/02 08:01', 160, 80), bx('482,61937', 320, 80)];
    expect(actionOf(page, '482,61937')).toBe('mask');
  });
  it('表格裡被截斷的點分電話片段', () => {
    const page = [bx('客戶資料', 40, 40, 18), bx('姓名', 40, 80), bx('電話', 220, 80), bx('Lin', 40, 110), bx('.555.0142', 220, 110), bx(' Moreno', 40, 138), bx('3', 160, 138), bx('.555.0187', 220, 138)];
    expect(actionOf(page, '.555.0142')).toBe('mask');
    expect(actionOf(page, '.555.0187')).toBe('mask');
  });
  it('單獨的點分電話片段', () => {
    expect(actionOf([bx('.555.0142', 100, 100)], '.555.0142')).toBe('mask');
  });
  it('緊急聯絡人電話被截斷（412.5|）', () => {
    const page = [bx('Emergency contact number', 40, 80), bx('Noah Pierce', 40, 108), bx('412.5|', 40, 136)];
    expect(actionOf(page, '412.5|')).toBe('mask');
  });
});

describe('第六輪：QA mislabel 頁（嚴格 E2E）', () => {
  type V = { frame: { width: number; height: number }; boxes: Array<{ x: number; y: number; w: number; h: number; text: string }> };
  const v = loadVector<V>('policy/mislabel-r6-ocr-frame.json');
  const boxes: TextBox[] = v.boxes.map((b, i) => ({ id: `q${i}`, text: b.text, rect: { x: b.x, y: b.y, w: b.w, h: b.h }, confidence: 0.95, fontPx: Math.round(b.h / 1.5) }));
  const frameCtx = { frameWidth: v.frame.width, frameHeight: v.frame.height };

  it('實際 OCR 框：帳號欄（「帳號」欄頭下）每一格都遮，包括 OCR 把點讀成逗號的 tsai,jh', () => {
    const d = new Map(explain(boxes, frameCtx).decisions.map((x) => [x.boxId, x.action]));
    const col = boxes.filter((b) => b.rect.x >= 380 && b.rect.x <= 460 && b.rect.y > 440);
    expect(col.length).toBe(18);
    expect(col.map((b) => b.text).filter((t) => t === 'tsai,jh').length).toBe(4);
    for (const b of col) expect([b.text, d.get(b.id)]).toEqual([b.text, 'mask']);
  });
  it('實際 OCR 框：手機、身分證、網域帳號、user= 帳號，掛在 HS／稅則號標籤上也要遮', () => {
    const d = new Map(explain(boxes, frameCtx).decisions.map((x) => [x.boxId, x.action]));
    const red = /09\d{2}[-\s.]?\d{2,3}[-\s.]?\d{3,4}|\+886|[A-Z][12]\d{8}|CORP\\|user=/;
    const hits = boxes.filter((b) => red.test(b.text));
    expect(hits.length).toBeGreaterThan(10);
    for (const b of hits) expect([b.text, d.get(b.id)]).toEqual([b.text, 'mask']);
  });

  const kvFar = (label: string, value: string) => [bx(label, 100, 100, 16), bx(value, 400, 100, 16)];
  it.each([
    ['同框', [bx('HS CORP\\hank.lee', 100, 100, 16)], 'HS CORP\\hank.lee'],
    ['同框', [bx('HS user=tsai.jh', 100, 100, 16)], 'HS user=tsai.jh'],
    ['同框', [bx('CCC CORP\\hank.lee', 100, 100, 16)], 'CCC CORP\\hank.lee'],
    ['左框', kvFar('HS Code', 'CORP\\hank.lee'), 'CORP\\hank.lee'],
    ['左框', kvFar('稅則號', 'user=tsai.jh'), 'user=tsai.jh'],
    ['左框', kvFar('H.S. No.', 'user=tsai.jh'), 'user=tsai.jh'],
  ] as Array<[string, TextBox[], string]>)('第五輪漏遮的帳號（%s）：%s', (_k, page, target) => {
    expect(actionOf(page, target)).toBe('mask');
  });

  it.each(['0912.345.678', '0912.34.5678', '0933.24.5118', '+886.912.345.678', '0912.***.678'])('點分隔手機：單獨 %s', (p) => {
    expect(actionOf([bx(p, 100, 100, 16)], p)).toBe('mask');
  });
  it.each(['HS Code', '稅則號', '備註'])('點分隔手機：接在「%s」後面（左框、同框）', (label) => {
    expect(actionOf(kvFar(label, '0912.345.678'), '0912.345.678')).toBe('mask');
    expect(actionOf([bx(`${label} 0912.34.5678`, 100, 100, 16)], `${label} 0912.34.5678`)).toBe('mask');
  });
  it.each(['tsai,jh', 'chen，mx', 'lee。k'])('帳號的分隔點被讀成逗號或句號：%s', (t) => {
    expect(actionOf([bx(t, 100, 100, 16)], t)).toBe('mask');
  });
});

describe('第六輪 O：金額分支判「不遮」的框裡另有帳號、證號、電話、email', () => {
  // OCR 把相鄰的欄合成一框（QA mislabel 頁 v2 的合成框；v4 時不遮）
  it.each([
    '8517.62.00 wang_yt', '8471.30.00 tsai,jh', '8471.50.00 lee.k 伺服器 12', '8517.62.00 wang_yt 交換器 11',
    '3926.90 chen.mx 機殼 13', '8471.30.00 huang,mh 交換器 15', '8471.50.00 chen.mx 交換器 19',
    'HS 8517.62.00 user=tsai.jh', '稅則號 3926.90 CORP\\hank.lee', '8542.31.00.00-1 0912-345-678', 'HS Code 8517.62.00 A123456789',
    'NT$1,200 0912345678', 'NT$1,200 amy@example.com',
  ])('合成框要遮：%s', (t) => {
    expect(actionOf([bx(t, 100, 100, 16)], t)).toBe('mask');
  });
  const shop = (t: string) => [bx('購物車', 100, 40, 16), bx('結帳', 400, 40, 16), bx(t, 100, 100, 16), bx('運費 NT$60', 100, 140, 16)];
  it.each(['小計 NT$1,200', 'NT$ 1,200 運費', '$12.50 per item', 'Total: $99.99', 'iPhone15 NT$29,900', 'node.js 課程 NT$1,980', '訂單 #A1234 NT$300', 'www.shop.com NT$300'])('一般的金額句子不遮：%s', (t) => {
    expect(actionOf(shop(t), t)).toBe('keep');
  });
});

describe('第六輪 J：OCR 吃掉 token 之間的窄空白（黏在一起的 token）', () => {
  const reasonOf = (boxes: TextBox[], text: string): string => {
    const t = boxes.find((b) => b.text === text)!;
    const d = explain(boxes, ctx).decisions.find((q) => q.boxId === t.id)!;
    return `${d.action}/${d.reason}`;
  };
  // QA 第二次嚴格 E2E 的實際 OCR 文字：v5 漏的 3 框，和只靠 NOTIF_TEXT 碰巧遮住的 9 框（單框版面不會觸發 NOTIF_TEXT，要由規則遮）
  it.each([
    '8471.30.00tsai,jh', '8471.30.00 huang,mh交換器 15', '8471.50.00chen.mx交換器19',
    'HS Code 8517.62.00 A123456789', '8471.50.00lee.k伺服器12', '8517.62.00 wang_yt', 'HS 8517.62.00 user=tsai.jh', '8517.62.00 wang_yt交換器 11',
    '3926.90chen.mx機殼13', '8517.62.00 huang,mh機殼 21', '3926.90wang_yt交換器23', '8471.30.00chen.mx機殼25', '8542.31.00.00-1 huang,mh 交換器 27',
  ])('實際 OCR 框要遮（不靠 NOTIF_TEXT）：%s', (t) => {
    const r = reasonOf([bx(t, 100, 100, 16)], t);
    expect(r.startsWith('mask/')).toBe(true);
    expect(r).not.toBe('mask/NOTIF_TEXT');
  });
  // 變形：去掉 token 之間的空白、帳號直接黏中文、帳號後面直接接數字
  it.each([
    '8517.62.00wang_yt', 'HS8517.62.00user=tsai.jh', '稅則號3926.90CORP\\hank.lee', 'HSCode8517.62.00A123456789',
    'wang_yt交換器', 'tsai,jh交換器15', 'chen.mx19', 'lee.k伺服器12', '交換器wang_yt', '備註tsai.jh',
    'NT$1,200tsai.jh', 'NT$1,2000912345678', 'NT$1,200amy@example.com', '共3件NT$1,200 tsai.jh',
  ])('黏在一起的變形要遮：%s', (t) => {
    expect(actionOf([bx(t, 100, 100, 16)], t)).toBe('mask');
    const table = [bx('品名', 40, 80, 16), bx('規格', 400, 80, 16), bx(t, 40, 112, 16), bx('數量 2', 400, 112, 16)];
    expect(actionOf(table, t)).toBe('mask');
  });
  // 誤遮探針：型號、黏在一起的英文和中文品名、單位、OCR 把字母讀成數字的程式碼、檔名。J 開關前後判定都不變
  const saved = { J: NO_LABEL_RULES.J };
  afterEach(() => { NO_LABEL_RULES.J = saved.J; });
  it.each([
    'iPhone15', 'A1234B', 'RTX4090', 'USB線', 'Wi-Fi分享器', '12kg', '5pcs', 'RTX4090顯示卡 NT$52,900', 'Wi-Fi分享器 NT$1,290', '12kg NT$300',
    'month4.5', 'price86.94', 'node.js課程 NT$1,980', 'Type-C充電線', 'iOS17更新', 'e.g.範例', 'www.shop.com網站', 'report.pdf下載',
    'await queue.flu5h();', "con50le.l0g('done');", 'new_hires_2o2608.csv',
  ])('不因 J 而改變：%s', (t) => {
    const shop = [bx('購物車', 100, 40, 16), bx('結帳', 400, 40, 16), bx(t, 100, 100, 16), bx('運費 NT$60', 100, 140, 16)];
    for (const boxes of [[bx(t, 100, 100, 16)], shop]) {
      NO_LABEL_RULES.J = false; const off = actionOf(boxes, t);
      NO_LABEL_RULES.J = true; const on = actionOf(boxes, t);
      expect(on).toBe(off);
    }
  });
});

describe('第六輪 W：H 的格式型欄 fail-closed', () => {
  const saved = { U: NO_LABEL_RULES.U, Q: NO_LABEL_RULES.Q };
  afterEach(() => { NO_LABEL_RULES.U = saved.U; NO_LABEL_RULES.Q = saved.Q; });
  const accTable = (cells: string[]) => {
    const hs = ['帳號', '品名', '數量'].map((h, k) => bx(h, 60 + k * 190, 80, 16));
    return [...hs, ...cells.flatMap((c, j) => [bx(c, 60, 112 + j * 30, 16), bx(['伺服器', '交換器', '螺絲', '機殼'][j % 4] as string, 250, 112 + j * 30, 16), bx(String(10 + j), 440, 112 + j * 30, 16)])];
  };
  it.each(['tsai,jh', 'tsai jh', 'Tsai,Jh'])('帳號欄裡讀錯的帳號 %s：只靠 W（U、Q 關掉）也要遮', (bad) => {
    NO_LABEL_RULES.U = false; NO_LABEL_RULES.Q = false;
    const page = accTable(['wang_yt', bad, 'lee.k', 'chen.mx']);
    expect(actionOf(page, bad)).toBe('mask');
    expect(actionOf(page, 'lee.k')).toBe('mask'); // 讀錯的格子不會中斷欄位
  });
  it.each(['N/A', '—', '已停用', '共 4 筆'])('明確不是值的格子 %s 不遮', (nv) => {
    expect(actionOf(accTable(['wang_yt', 'tsai.jh', 'lee.k', nv]), nv)).toBe('keep');
  });
  it('鍵值清單的左欄（Email｜值，下一列是其他標籤）不是欄位', () => {
    const page = [bx('Email', 100, 100, 16), bx('someone@example.com', 400, 100, 16), bx('可用餘額', 100, 150, 16), bx('NT$ 123,456', 400, 150, 16), bx('手續費', 100, 200, 16), bx('NT$ 20', 400, 200, 16)];
    expect(actionOf(page, '可用餘額')).toBe('keep');
    expect(actionOf(page, '手續費')).toBe('keep');
  });
});
