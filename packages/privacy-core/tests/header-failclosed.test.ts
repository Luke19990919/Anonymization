import { describe, expect, it } from 'vitest';
import { COL_HEADER_UNREADABLE, headerFailClosed, strongValueShape, type RecState, type TextBox } from '../src/index.js';

// 第八輪 header-failclosed（PM 2026-12-16；核心審查條件 H1'–H4）：欄頭讀不出來或沒跑 rec 時，那一欄形狀強的值照樣遮。
let n = 0;
const bx = (text: string, x: number, y: number, w = Math.max(30, text.length * 9), h = 20): TextBox => ({ id: `h${n++}`, text, rect: { x, y, w, h }, confidence: text ? 0.95 : 0, fontPx: h / 1.5 });
const run = (boxes: TextBox[], unread: TextBox[], minRow: 2 | 3 = 3, masked: string[] = [], state: RecState = 'skipped') => {
  const u = new Set(unread.map((b) => b.id));
  return headerFailClosed(boxes, (b) => (u.has(b.id) ? state : 'read'), new Set(masked), { minRow }).map((m) => boxes.find((b) => b.id === m.boxId)!.text);
};

describe('headerFailClosed：欄頭沒跑 rec 或讀不出來', () => {
  it('3 欄的表頭缺一格（沒跑 rec）：那一欄的帳號、VIN、電話照遮', () => {
    const h = bx('', 300, 80, 40);
    const vals = ['1HGCM82633A004352', 'JTDKB20U793512047', '0912-345-678'].map((t, j) => bx(t, 300, 110 + 30 * j, 170));
    const boxes = [bx('車主', 40, 80), h, bx('車型', 600, 80), ...vals, bx('王小明', 40, 110), bx('Civic', 600, 110)];
    expect(run(boxes, [h])).toEqual(['1HGCM82633A004352', 'JTDKB20U793512047', '0912-345-678']);
    expect(run(boxes, [h], 3, [], 'unreadable')).toHaveLength(3);
    expect(headerFailClosed(boxes, (b) => (b === h ? 'skipped' : 'read'), new Set(), {})[0]!.reason).toBe(COL_HEADER_UNREADABLE);
  });
  it('H3 遇到佔位格子（—、N/A、空白）跳過繼續；遇到不是強形狀的值才停（核心 2026-12-16）', () => {
    const h = bx('', 300, 80, 40);
    const col = (ts: string[]) => ts.map((t, j) => bx(t, 300, 110 + 30 * j, t.length > 3 ? 170 : 30));
    const page = (vals: TextBox[]) => [bx('車主', 40, 80), h, bx('車型', 600, 80), ...vals, bx('王小明', 40, 110), bx('Civic', 600, 110)];
    expect(run(page(col(['1HGCM82633A004352', '—', 'N/A', '', 'JTDKB20U793512047'])), [h])).toEqual(['1HGCM82633A004352', 'JTDKB20U793512047']);
    expect(run(page(col(['1HGCM82633A004352', '待確認', 'JTDKB20U793512047'])), [h])).toEqual(['1HGCM82633A004352']);
  });
  it('整列欄頭都沒跑 rec：沒跑的鄰居也算同一列', () => {
    const hs = [bx('', 40, 80), bx('', 300, 80, 40), bx('', 600, 80)];
    const boxes = [...hs, bx('A123456789', 40, 110, 100), bx('1HGCM82633A004352', 300, 110, 170), bx('F223456781', 40, 140, 100), bx('JTDKB20U793512047', 300, 140, 170)];
    expect(run(boxes, hs).sort()).toEqual(['1HGCM82633A004352', 'A123456789', 'F223456781', 'JTDKB20U793512047'].sort());
  });
  it('2 欄的表格：H1\'-3 不觸發，H1\'-2 觸發', () => {
    const h = bx('', 300, 80, 40);
    const boxes = [bx('姓名', 40, 80), h, bx('王小明', 40, 110), bx('M20481736', 300, 110, 100), bx('林美玉', 40, 140), bx('M20481737', 300, 140, 100)];
    expect(run(boxes, [h], 3)).toEqual([]);
    expect(run(boxes, [h], 2)).toEqual(['M20481736', 'M20481737']);
  });
  it('沒有讀不出來的框時不加遮', () => {
    const boxes = [bx('車主', 40, 80), bx('VIN', 300, 80, 40), bx('車型', 600, 80), bx('1HGCM82633A004352', 300, 110, 170), bx('JTDKB20U793512047', 300, 140, 170)];
    expect(headerFailClosed(boxes, () => 'read', new Set())).toEqual([]);
  });
  it('同一列有資料（≥ 3 個數字）就不是表頭列', () => {
    const h = bx('', 300, 80, 40);
    const boxes = [bx('王小明', 40, 80), h, bx('0912-345-678', 600, 80, 110), bx('1HGCM82633A004352', 300, 110, 170), bx('JTDKB20U793512047', 300, 140, 170)];
    expect(run(boxes, [h])).toEqual([]);
  });
  it('孤立的讀不出字的框（同一列沒有欄頭）不算', () => {
    const h = bx('', 300, 80, 40);
    expect(run([h, bx('1HGCM82633A004352', 300, 110, 170), bx('JTDKB20U793512047', 300, 140, 170)], [h], 2)).toEqual([]);
  });
  it('欄要同質：遇到第一格不是強形狀就停；金額、日期、數量不算', () => {
    const h = bx('', 300, 80, 40);
    const boxes = [bx('品項', 40, 80), h, bx('備註', 600, 80), bx('A123456789', 300, 110, 100), bx('NT$ 1,200', 300, 140, 100), bx('F223456781', 300, 170, 100)];
    expect(run(boxes, [h])).toEqual(['A123456789']);
    const amt = [bx('品項', 40, 80), h, bx('備註', 600, 80), bx('NT$ 1,200', 300, 110, 100), bx('2026/12/16', 300, 140, 100), bx('3 件', 300, 170, 60)];
    expect(run(amt, [h])).toEqual([]);
  });
  it('只加遮：已經遮的框不重複回傳，讀不出來的格子跳過但不中斷', () => {
    const h = bx('', 300, 80, 40);
    const v1 = bx('A123456789', 300, 110, 100); const v2 = bx('', 300, 140, 100); const v3 = bx('F223456781', 300, 170, 100);
    const boxes = [bx('品項', 40, 80), h, bx('備註', 600, 80), v1, v2, v3];
    expect(run(boxes, [h, v2], 3, [v1.id])).toEqual(['F223456781']);
  });
  it('鍵值清單（標籤沒跑 rec）不會誤認成表頭欄：下方是別的標籤就停', () => {
    const lab = bx('', 40, 80, 40);
    const boxes = [lab, bx('王小明', 200, 80), bx('電話', 40, 110), bx('0912-345-678', 200, 110, 110), bx('地址', 40, 140), bx('台北市信義區松仁路 100 號', 200, 140, 220)];
    expect(run(boxes, [lab], 2)).toEqual([]);
  });
});

describe('strongValueShape（H3）', () => {
  it.each(['0912-345-678', 'amy.lin@example.com', 'A123456789', '4111 1111 1111 1111', '1HGCM82633A004352', 'M20481736', 'AB-1234567', '1HGCM 82633A 004352'])('強形狀：%s', (t) => expect(strongValueShape(t)).toBe(true));
  it.each(['NT$ 1,200', '2026/12/16', '12:30', '35%', 'v2.1.0', '3 件', '王小明', 'Civic', '#537', '6918', ''])('不是強形狀：%s', (t) => expect(strongValueShape(t)).toBe(false));
});
