import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

// v8e hotfix Ls（PM 12-17）：rec 把繁體姓氏讀成簡體（黃→黄、吳→吴、鍾→钟）。繁體上下文裡，判定前先把姓氏換回繁體，
// 判定和 OCR 讀對（繁體原文）時一樣；每頁只跑一次 explain，不重判。簡中頁不換。
// 情境照 QA mislabel 第 6 頁（simpName／simpCtl）。名字都是虛構的。

let n = 0;
const bx = (t: string, x: number, y: number, f = 15): TextBox => ({ id: `ls-${n++}`, text: t, rect: { x, y, w: Math.round(f * 0.95 * [...t].length + 8), h: Math.round(f * 1.4) }, confidence: 0.95, fontPx: f });
const run = (bs: TextBox[]) => explain(bs, { frameWidth: 1920, frameHeight: 1080, dpiScale: 1 }).decisions;
const dec = (bs: TextBox[]) => run(bs).map((d) => `${d.action}/${d.reason}`);
const onOff = (bs: TextBox[]) => { const on = dec(bs); NO_LABEL_RULES.Ls = false; const off = dec(bs); NO_LABEL_RULES.Ls = true; return [on, off] as const; };
const page = (ts: string[]) => ts.map((t, k) => bx(t, 58, 120 + 56 * k));
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));

const SIMP_NAME = ['钟佳蓉：明天見，記得帶資料', '叶建宏·2小時前', '預約：與许雅婷看診(下午 2:30)', '谢宗翰已讀', '吴俊賢先生您好， 您的包裹已送達管理室。', '陈冠廷10:32'];

describe('hotfix Ls：繁體頁上被讀成簡體姓氏的人名', () => {
  it('QA 第 6 頁的情境（聊天預覽、人名＋時間、句中人名、黏著時間）全部遮；旗標關掉時都漏', () => {
    const bs = page([...SIMP_NAME, '訂單已出貨，預計明天送達']);
    const [on, off] = onOff(bs);
    for (let k = 0; k < SIMP_NAME.length; k++) {
      expect(off[k], SIMP_NAME[k]).toBe('keep/NO_RULE');
      expect(on[k]!.startsWith('mask/'), SIMP_NAME[k]).toBe(true);
    }
    expect(on[SIMP_NAME.length]).toBe('keep/NO_RULE');
  });
  it('換回繁體後的判定和繁體原文一樣（reason 相同）', () => {
    const trad = run(page(['鍾佳蓉：明天見，記得帶資料', '葉建宏·2小時前', '預約：與許雅婷看診(下午 2:30)', '謝宗翰已讀', '吳俊賢先生您好， 您的包裹已送達管理室。', '陳冠廷10:32', '訂單已出貨，預計明天送達']));
    const simp = run(page([...SIMP_NAME, '訂單已出貨，預計明天送達']));
    expect(simp.map((d) => `${d.action}/${d.reason}`)).toEqual(trad.map((d) => `${d.action}/${d.reason}`));
  });
  it('單獨一框的簡體姓氏人名（對照組）照舊遮', () => {
    const [on, off] = onOff(page(['黄怡君', '罗美玲', '訂單已出貨，預計明天送達']));
    expect(on.slice(0, 2)).toEqual(['mask/NAME_PATTERN', 'mask/NAME_PATTERN']);
    expect(on).toEqual(off);
  });
  it('和 Lb 一起：簡體姓氏的「已轉帳給刘佩君，…」也遮（換回繁體後由 Lb 判）', () => {
    expect(dec(page(['已轉帳給刘佩君，請確認是否收到', '訂單已出貨，預計明天送達']))[0]).toBe('mask/NAME_EMBEDDED');
  });
  it('簡中頁不觸發（整頁都是簡體）', () => {
    const [on, off] = onOff(page(['钟佳蓉：明天见，记得带资料', '叶建宏·2小时前', '预约：与许雅婷看诊(下午 2:30)', '谢宗翰已读', '订单已出货，预计明天送达', '请确认这个问题']));
    expect(on).toEqual(off);
  });
  it('繁體頁上簡體姓氏字開頭的常用詞不新增遮罩', () => {
    const [on, off] = onOff(page(['黄金葛到貨了', '龙眼乾 · 特價中', '钟錶行營業時間 10:00', '马克杯 · 2分鐘前', '訂單已出貨，預計明天送達']));
    expect(on).toEqual(off);
  });
  it('整頁和繁體原文逐框相同：簡體姓氏的框旁邊的框也照繁體原文判（同列、同一張卡片、名單欄）', () => {
    const tradPage = ['聯絡人', '鍾佳蓉 · 10:32', '晚點見', '葉建宏 · 昨天', '收到，謝謝', '姓名：', '許雅婷', '訂單已出貨，預計明天送達'];
    const simpPage = ['聯絡人', '钟佳蓉 · 10:32', '晚點見', '叶建宏 · 昨天', '收到，謝謝', '姓名：', '许雅婷', '訂單已出貨，預計明天送達'];
    const tb = page(tradPage), sb = page(simpPage).map((b, k) => ({ ...b, id: tb[k]!.id }));
    expect(run(sb)).toEqual(run(tb));
  });
  it('換回繁體後和繁體原文的判定一致（繁體原文本來就遮的，簡體也遮；不多也不少）', () => {
    for (const [simp, trad] of [['黄金葛已到貨，請盡快取件', '黃金葛已到貨，請盡快取件'], ['马克杯 · 2分鐘前', '馬克杯 · 2分鐘前']] as const) {
      const a = dec(page([simp, '訂單已出貨，預計明天送達']));
      const b = dec(page([trad, '訂單已出貨，預計明天送達']));
      expect(a[0], simp).toBe(b[0]);
    }
  });
});
