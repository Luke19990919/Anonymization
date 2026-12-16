import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

// v8e hotfix Lv（QA 2026-12-16 22:4x；mislabel 第 4 頁「戶别9F-1」外露；核心審查 22:5x）：簡體標籤詞、OCR 異體字。
// 仍是 keep 的框，先換簡體詞、再換異體字，換字後才出現標籤或值形狀時單獨再判一次，會遮就整框遮。只加遮；值都是合成的。

let n = 0;
const bx = (text: string): TextBox => ({ id: `lv-${n++}`, text, rect: { x: 100, y: 100, w: 14 * text.length, h: 20 }, confidence: 0.96, fontPx: 14 });
const ctx = { frameWidth: 1920, frameHeight: 1080, dpiScale: 1 };
const one = (text: string) => { const b = bx(text); return explain([b], ctx).decisions.find((d) => d.boxId === b.id)!; };
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));

describe('Lv：簡體標籤詞、OCR 異體字', () => {
  it('異體字的標籤＋值 → 遮（換成繁體時會遮的）', () => {
    for (const t of ['戶别9F-1', '戶别 9F-1', '户別 9F-1', '戶别9F-1備註： 本月管理費已繳清', '收件人陈大文', '联络人 王小明', '姓名欧阳小明'])
      expect(one(t).action, t).toBe('mask');
  });
  it('簡體標籤詞（不能只靠逐字換：联系人／聯絡人）→ 遮', () => {
    for (const t of ['联系人王小明', '联系人 王小明', '姓名欧阳小明', '手机号 0912345678', '身份证号 A123456789']) expect(one(t).action, t).toBe('mask');
  });
  it('同一頁有多個要再判的框（一次送進 explain）→ 各自遮，id 對回原本的框', () => {
    const bs = ['戶别9F-1', '联系人王小明', '系统设置', '收件人陈大文'].map(bx);
    bs.forEach((b, k) => { b.rect = { ...b.rect, y: 100 + 60 * k }; });
    const ds = explain(bs, ctx).decisions;
    expect(ds.map((d) => d.boxId)).toEqual(bs.map((b) => b.id));
    expect(ds.map((d) => d.action)).toEqual(['mask', 'mask', 'keep', 'mask']);
  });
  it('不遮：換成繁體後也不會遮的介面文字', () => {
    for (const t of ['系统设置', '学习资料', '学习资料下载', '手机号码格式不正确', '请输入身份证号', '设定', '下一页', '发票号码说明', '号码格式错误', '电话费', '联络我们', '户别', '联系我们', '用户名格式错误', '手机号已绑定', '系统设定'])
      expect(one(t).action, t).toBe('keep');
  });
  it('關掉 Lv 時和 v8e 相同', () => {
    NO_LABEL_RULES.Lv = false;
    for (const t of ['戶别9F-1', '联系人王小明']) expect(one(t).action, t).toBe('keep');
  });
});
