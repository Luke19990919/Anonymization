import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES, looksLikeName } from '../src/policy/text.js';

// v8e hotfix Sf（PM 12-17，keep 方向）：常用詞表只列繁體，簡體寫法（rec 把「溫」讀成「温」、簡中介面）的「温度」「周边」查不到，
// 被當成人名（QA usability 第 8 頁規格表「温度：規格值42」被 Cp 遮）。查表前先把簡體字換成繁體；只用在查表，不改框的文字和人名形狀的判斷。
// 文字都是虛構的。

let n = 0;
const bx = (t: string, x: number, y: number, f = 12): TextBox => ({ id: `sf-${n++}`, text: t, rect: { x, y, w: Math.round(f * 0.95 * [...t].length + 8), h: Math.round(f * 1.4) }, confidence: 0.95, fontPx: f });
const run = (bs: TextBox[]) => explain(bs, { frameWidth: 1920, frameHeight: 1080, dpiScale: 1 }).decisions.map((d) => `${d.action}/${d.reason}`);
const onOff = (bs: TextBox[]) => { const on = run(bs); NO_LABEL_RULES.Sf = false; const off = run(bs); NO_LABEL_RULES.Sf = true; return [on, off] as const; };
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));

describe('hotfix Sf：簡體寫法的常用詞不當人名', () => {
  it('QA 第 8 頁的規格表（「温度：規格值NN」等 13 種標籤 × 4 欄 × 30 列）：0 遮；旗標關掉時温度、周边被遮（基準）', () => {
    const LAB = ['高度', '方向', '颜色', '温度', '江南', '金色', '白色', '方案', '黄金', '林地', '陈列', '张贴', '周边'];
    const bs: TextBox[] = [];
    for (let c = 0; c < 4; c++) for (let r = 0; r < 30; r++) { const k = c * 30 + r; bs.push(bx(`${LAB[k % LAB.length]}：規格值${10 + ((k * 37) % 90)}`, 40 + c * 235, 20 + r * 16)); }
    const [on, off] = onOff(bs);
    expect(on.filter((d) => d.startsWith('mask')).length).toBe(0);
    const offMasked = bs.filter((_, k) => off[k]!.startsWith('mask')).map((b) => b.text.split('：')[0]);
    expect(new Set(offMasked)).toEqual(new Set(['温度', '周边']));
  });
  it('單獨一框、冒號後是值的簡體常用詞都不遮，和繁體寫法一樣', () => {
    for (const [simp, trad] of [['温度', '溫度'], ['温度：42度', '溫度：42度'], ['周边：充電座', '周邊：充電座'], ['张数：3', '張數：3']] as const) {
      expect(run([bx(simp, 40, 40)]), simp).toEqual(run([bx(trad, 40, 40)]));
      expect(run([bx(simp, 40, 40)])[0], simp).toBe('keep/NO_RULE');
    }
    expect(looksLikeName('温度')).toBe(false);
  });
  it('簡體寫法的真人名照遮（換字後不是常用詞）：繁體上下文的聊天預覽（Ls 換回姓氏）、温姓、單獨一框', () => {
    for (const t of ['刘佩君：收到，請確認這個問題', '黄雅怡：明天見，記得帶資料', '温雅婷：會議改到三點']) expect(run([bx(t, 40, 40)])[0]!.startsWith('mask/'), t).toBe(true);
    for (const t of ['刘佩君', '黄雅怡', '温雅婷']) expect(run([bx(t, 40, 40)])[0], t).toBe('mask/NAME_PATTERN');
  });
  it('只改查表：框的文字不變，旗標關掉時和原本一樣', () => {
    const b = bx('温度：規格值42', 40, 40); const before = b.text;
    run([b]); expect(b.text).toBe(before);
    NO_LABEL_RULES.Sf = false; expect(looksLikeName('温度')).toBe(true);
  });
});
