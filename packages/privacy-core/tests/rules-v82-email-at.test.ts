import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

/**
 * v8.2 Ea：email 標籤後面是「(us|me) @ 一般詞」的句子（「Email us @ support」「Email @ 客服」）時不當 email 值（policy.test R2 的 v8.1 已知誤遮）。
 * 這條會減遮，所以只認 @ 後面是客服、說明這類一般詞（白名單）；OCR 斷開的真 email（「ken @ hotmail」「amy lin @ gmail com」）照遮。
 * AI 科學家的原型（沒有 email 形狀就不遮）會放掉這種斷開的 email，核心 12-17 審查改成白名單。
 * 已知誤遮（PM 12-17 接受）：「Email: @ support」（冒號緊接 @）走的不是 R-d 的 email 欄位判斷，照樣遮。
 */
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));
let nid = 0;
const one = (t: string, k = 1) => {
  const b: TextBox = { id: `e${nid++}`, text: t, rect: { x: 100 * k, y: 100 * k, w: Math.max(10, [...t].length * 16 * 0.8) * k, h: 19 * k }, confidence: 0.95, fontPx: 16 * k };
  return explain([b], { frameWidth: 1920 * k, frameHeight: 1080 * k, dpiScale: k }).decisions[0]!;
};
const pos = ['Email amy.lin@example.com', 'Email: amy.lin@example.com', 'Email amy.lin @example.com', 'Email amy.lin@ example.com', 'Email amy.lin @ example.com', 'Email amy.lin @ gmail', 'Email amylin@gmail', 'Email amy lin @ gmail com',
  'Email a***@example.com', 'Email ••••@gmail.com', '信箱 tsai.jh5@mail.example.tw', 'Email amy.lin＠example.com', 'E-mail: amy_lin @ yahoo', 'Email ken @ hotmail', 'Email jason.wu @ outlook', 'Email: jason.wu @ company',
  'Email us at amy@example.com', '電子郵件 amy.lin @ gmail', '信箱：tsai @ ms7.hinet', 'Email @ken.wu', 'Email: @amylin88', 'Email us @ support@example.com', 'Email us @ support.example.com',
  'Email me @ kenwu88', 'Email me @ kenwu', 'Email us @ amy_lin', 'Email @ jason.wu', 'Email us @ supportteam88', 'Email us @ support_amy', 'Email @ help.example.tw', 'Email: amy @ support.tw'];
const neg = ['Email us @ support', 'Email us @ the front desk', 'Email @ support', 'Email me @ work', 'Email us @ support or call', 'Email us @ Support Team', '電子郵件 @ 客服中心', 'Email @ 客服'];
describe('v8.2 Ea：Email-@', () => {
  it('真的 email（含 OCR 斷開、遮蔽殘留、全形 ＠）照遮，1× 和 2×', () => {
    for (const t of pos) for (const k of [1, 2]) expect({ t, k, a: one(t, k).action }).toEqual({ t, k, a: 'mask' });
  });
  it('「(us|me) @ 客服、說明一般詞」的句子不遮，1× 和 2×', () => {
    for (const t of neg) for (const k of [1, 2]) expect({ t, k, a: one(t, k).action }).toEqual({ t, k, a: 'keep' });
  });
  it('已知誤遮：「Email: @ support」照樣遮（PM 12-17 接受）', () => {
    expect(one('Email: @ support').action).toBe('mask');
  });
  it('旗標關掉時回到 v8.1 的行為（LABEL_ADJ_EMAIL 遮）', () => {
    NO_LABEL_RULES.Ea = false;
    for (const t of neg) expect({ t, r: one(t).reason }).toEqual({ t, r: 'LABEL_ADJ_EMAIL' });
  });
});
