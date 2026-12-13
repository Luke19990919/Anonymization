// 擁有者：AI 科學家。政策單元測試：只用合成假資料。
import { describe, expect, it } from 'vitest';
import type { TextBox } from '../../types.js';
import { classify, explain, isUnresolved, luhnValid, twIdValid } from '../index.js';
import { resolveSourceRegion } from '../../geometry/planMasks.js';

const ctx = { frameWidth: 1920, frameHeight: 1080 };
let n = 0;
const box = (text: string, x: number, y: number, fontPx = 16): TextBox => ({
  id: `t${n++}`,
  text,
  rect: { x, y, w: Math.max(10, [...text].length * fontPx * 0.8), h: Math.round(fontPx * 1.2) },
  confidence: 0.95,
  fontPx,
});
const maskedIds = (boxes: TextBox[]): Set<string> => new Set(classify(boxes, ctx).map((c) => c.boxId));

describe('檢查碼', () => {
  it('台灣身分證檢查碼', () => {
    expect(twIdValid('A123456789')).toBe(true); // 教科書範例號碼
    expect(twIdValid('A123456788')).toBe(false);
  });
  it('Luhn', () => {
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
  });
});

describe('個資樣式', () => {
  it('遮身分證、手機、市話、email、卡號、帳號', () => {
    const bs = [
      box('A123456789', 100, 100),
      box('0912-345-678', 100, 150),
      box('(02)2345-6789', 100, 200),
      box('someone@example.com', 100, 250),
      box('4111 1111 1111 1111', 100, 300),
      box('012-34-567890-1', 100, 350),
    ];
    const cands = classify(bs, ctx);
    expect(cands.map((c) => c.category)).toEqual(['id_number', 'phone', 'phone', 'email', 'card', 'account']);
    expect(cands.every((c) => c.reason.length > 0)).toBe(true);
  });
  it('OCR 誤讀的身分證（檢查碼不符）仍保守遮蔽', () => {
    const c = classify([box('A12345678O', 100, 100)], ctx)[0];
    expect(c?.category).toBe('id_number');
  });
  it('0800 免付費客服專線與訂單編號不遮', () => {
    const bs = [box('客服專線 0800-123-456', 100, 100), box('訂單編號', 100, 200), box('20261213000123', 220, 200)];
    expect(maskedIds(bs).size).toBe(0);
  });
});

describe('標籤與表單', () => {
  it('密碼欄的值（圓點）與標籤旁的姓名', () => {
    const bs = [box('姓名', 100, 100), box('王小明', 200, 100), box('密碼', 100, 150), box('●●●●●●', 200, 150)];
    const ids = maskedIds(bs);
    expect(ids.has(bs[1]!.id)).toBe(true);
    expect(ids.has(bs[3]!.id)).toBe(true);
    expect(ids.has(bs[0]!.id)).toBe(false);
  });
  it('個資填寫頁：預遮所有輸入欄位的值，提示文字與按鈕不遮', () => {
    const bs = [
      box('* 姓名', 100, 100), box('林小華', 260, 100),
      box('* 手機號碼', 100, 150), box('0987-654-321', 260, 150),
      box('職業', 100, 200), box('服務業', 260, 200),
      box('推薦碼', 100, 250), box('請輸入推薦碼', 260, 250),
      box('下一步', 100, 320),
    ];
    const { decisions, page } = explain(bs, ctx);
    expect(page.isPiiForm).toBe(true);
    const masked = new Set(decisions.filter((d) => d.action === 'mask').map((d) => d.boxId));
    expect(masked.has(bs[5]!.id)).toBe(true); // 職業的值
    expect(masked.has(bs[7]!.id)).toBe(false); // placeholder
    expect(masked.has(bs[8]!.id)).toBe(false); // 按鈕
  });
});

describe('金額：只遮餘額', () => {
  it('有標籤的餘額遮、一般金額不遮（不會成為 Candidate）', () => {
    const bs = [
      box('可用餘額', 100, 100), box('NT$ 123,456', 200, 100),
      box('手續費', 100, 150), box('NT$ 20', 200, 150),
      box('委託價', 100, 200), box('612.00', 200, 200),
    ];
    const ids = maskedIds(bs);
    expect(ids.has(bs[1]!.id)).toBe(true);
    expect(ids.has(bs[3]!.id)).toBe(false);
    expect(ids.has(bs[5]!.id)).toBe(false);
  });
  it('無標籤餘額：帳戶卡片上下文', () => {
    const bs = [box('數位帳戶', 100, 100, 20), box('****1234', 100, 134), box('NT$ 1,234,567', 100, 180, 30)];
    const c = classify(bs, ctx).find((x) => x.boxId === bs[2]!.id);
    expect(c?.category).toBe('balance');
    expect(c?.reason).toBe('UNLABELED_ACCOUNT_CARD');
  });
  it('表格：餘額欄遮、金額欄不遮', () => {
    const bs = [
      box('日期', 100, 100), box('摘要', 300, 100), box('金額', 600, 100), box('餘額', 800, 100),
      box('2026/12/01', 100, 140), box('轉帳', 300, 140), box('-1,200', 600, 140), box('45,800', 800, 140),
      box('2026/12/02', 100, 180), box('利息', 300, 180), box('35', 600, 180), box('45,835', 800, 180),
    ];
    const ids = maskedIds(bs);
    expect(ids.has(bs[7]!.id)).toBe(true);
    expect(ids.has(bs[11]!.id)).toBe(true);
    expect(ids.has(bs[6]!.id)).toBe(false);
  });
  it('語意不明的金額預設遮蔽，並標成未決', () => {
    const c = classify([box('1,234,567', 900, 500)], ctx)[0];
    expect(c?.category).toBe('unknown_sensitive');
    expect(isUnresolved(c!.reason)).toBe(true);
  });
});

describe('通知', () => {
  it('遮寄件者與內文，App 名稱與時間不遮', () => {
    const x = 1560;
    const bs = [box('訊息', x + 56, 56, 13), box('現在', x + 290, 56, 12), box('陳大文', x + 56, 78, 15), box('晚上要不要一起吃飯？', x + 56, 102, 14)];
    const ids = maskedIds(bs);
    expect(ids.has(bs[2]!.id)).toBe(true);
    expect(ids.has(bs[3]!.id)).toBe(true);
    expect(ids.has(bs[0]!.id)).toBe(false);
    expect(ids.has(bs[1]!.id)).toBe(false);
  });
});

describe('contracts v0.5：personal_info 與 span', () => {
  it('姓名、地址用 personal_info', () => {
    const bs = [box('姓名', 100, 100), box('王小明', 200, 100), box('地址', 100, 150), box('臺北市中正區和平東路一段100號', 200, 150)];
    const cs = classify(bs, ctx);
    expect(cs.find((c) => c.boxId === bs[1]!.id)?.category).toBe('personal_info');
    expect(cs.find((c) => c.boxId === bs[3]!.id)?.category).toBe('personal_info');
  });
  it('同框「姓名：王小明」只給值的 span', () => {
    const b = box('姓名：王小明', 100, 100);
    const c = classify([b], ctx)[0];
    expect(c?.category).toBe('personal_info');
    expect(c?.span).toEqual({ start: 3, end: 6 });
    expect(b.text.slice(c!.span!.start, c!.span!.end)).toBe('王小明');
  });
  it('沒有冒號：「收款人 王小明」', () => {
    const b = box('收款人 王小明', 100, 100);
    const c = classify([b], ctx)[0];
    expect(b.text.slice(c!.span!.start, c!.span!.end)).toBe('王小明');
  });
  it('有 chars 時，planMasks 只遮值；沒有 chars 時遮整個框', () => {
    const b = box('姓名：王小明', 100, 100);
    const c = classify([b], ctx)[0]!;
    expect(resolveSourceRegion(b, c.span).mode).toBe('box');
    const withChars: TextBox = { ...b, chars: [...b.text].map((_, k) => ({ start: k, end: k + 1, rect: { x: 100 + k * 16, y: 100, w: 16, h: 19 } })) };
    const r = resolveSourceRegion(withChars, c.span);
    expect(r.mode).toBe('span');
    expect(r.rect.x).toBe(148);
  });
});

describe('ADR-006：可用額度視同餘額', () => {
  it('可用額度、Available credit → balance / AVAILABLE_CREDIT；信用額度不遮', () => {
    const bs = [
      box('可用額度', 100, 100), box('NT$ 85,000', 360, 100),
      box('Available credit', 100, 150), box('$4,210.00', 360, 150),
      box('信用額度', 100, 200), box('NT$ 120,000', 360, 200),
      box('可用信用額度 NT$ 35,000', 100, 250),
    ];
    const cs = classify(bs, ctx);
    const by = (i: number) => cs.find((c) => c.boxId === bs[i]!.id);
    expect(by(1)?.reason).toBe('AVAILABLE_CREDIT');
    expect(by(1)?.category).toBe('balance');
    expect(by(3)?.reason).toBe('AVAILABLE_CREDIT');
    expect(by(5)).toBeUndefined();
    expect(by(6)?.reason).toBe('AVAILABLE_CREDIT');
  });
  it('OCR 讀錯的餘額標籤（Balanee）仍遮', () => {
    const bs = [box('Balanee', 100, 100), box('$558,382.58', 260, 100)];
    expect(classify(bs, ctx).find((c) => c.boxId === bs[1]!.id)?.category).toBe('balance');
  });
});

describe('ADR-004：dpiScale 幾何正規化', () => {
  it('同一畫面以 2 倍像素擷取（dpiScale=2）時，判定與 1 倍相同', () => {
    const one = [
      box('Email', 100, 100), box('someone@example.com', 400, 100),
      box('可用餘額', 100, 150), box('NT$ 123,456', 400, 150),
      box('手續費', 100, 200), box('NT$ 20', 400, 200),
      box('姓名', 100, 250), box('王小明', 400, 250),
    ];
    const two = one.map((b) => ({ ...b, rect: { x: b.rect.x * 2, y: b.rect.y * 2, w: b.rect.w * 2, h: b.rect.h * 2 }, fontPx: b.fontPx * 2 }));
    const a = classify(one, ctx).map((c) => [c.boxId, c.category, c.reason]);
    const b = classify(two, { frameWidth: 3840, frameHeight: 2160, dpiScale: 2 }).map((c) => [c.boxId, c.category, c.reason]);
    expect(b).toEqual(a);
    expect(a.length).toBe(3);
  });
});
