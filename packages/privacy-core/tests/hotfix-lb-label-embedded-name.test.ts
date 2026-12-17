import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

// v8e hotfix Lb（PM 12-17，只加遮）：框裡有人名標籤（2b 的句中人名會跳過標籤框），人名黏在標籤後面又接著句子
//（「已轉帳給劉佩君，請確認是否收到」）時照句中人名（NAME_EMBEDDED）整框遮。名字都是虛構的。

let n = 0;
const bx = (t: string, x: number, y: number, f = 15): TextBox => ({ id: `lb-${n++}`, text: t, rect: { x, y, w: Math.round(f * 0.95 * [...t].length + 8), h: Math.round(f * 1.4) }, confidence: 0.95, fontPx: f });
const run = (bs: TextBox[]) => explain(bs, { frameWidth: 1920, frameHeight: 1080, dpiScale: 1 }).decisions;
const dec = (bs: TextBox[]) => run(bs).map((d) => `${d.action}/${d.reason}`);
const onOff = (bs: TextBox[]) => { const on = dec(bs); NO_LABEL_RULES.Lb = false; const off = dec(bs); NO_LABEL_RULES.Lb = true; return [on, off] as const; };
const page = (ts: string[]) => ts.map((t, k) => bx(t, 58, 120 + 56 * k));
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));

describe('hotfix Lb：標籤後面黏著人名的句子', () => {
  it('「已轉帳給劉佩君，請確認是否收到」整框遮；旗標關掉時漏', () => {
    const [on, off] = onOff(page(['已轉帳給劉佩君，請確認是否收到', '訂單已出貨，預計明天送達']));
    expect(off[0]).toBe('keep/NO_RULE');
    expect(on[0]).toBe('mask/NAME_EMBEDDED');
  });
  it('標籤後面不是人名的句子不遮', () => {
    for (const t of ['轉帳給朋友，請確認是否收到', '已轉帳給家人', '收件人資料請填寫完整', '轉帳給', '付款人：請選擇']) {
      const [on, off] = onOff(page([t, '訂單已出貨，預計明天送達']));
      expect(on, t).toEqual(off);
    }
  });
});
