import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

// v8e hotfix Ns2（PM 12-17 核准，只加遮）：結構上確定是人的清單或通知時，2–3 字姓氏開頭的人名形狀不套常用詞表
// （剛好是常用詞的真名：田野、沈默、楊梅、溫柔、鍾情）。
//   S1：Nu 卡片的標頭「X · 時間」；
//   S2：聊天清單「X：訊息」≥ 2 行左緣對齊，而且 (b) 這一行和另一行同列右邊有時間（只有 (a) 的不算：規格表會整欄被遮）；
//   S3：動態標頭「X · 時間」≥ 2 個左緣對齊、下面接內文，而且 (a) 另一個 X 是明確的人名，或 (c) 下面接的內文是文字。
// 規格表、單獨一行、最近瀏覽的清單不遮。值都是合成的。

let n = 0;
const W = 1920, H = 1080;
const bx = (t: string, x: number, y: number, f = 15): TextBox => ({ id: `ns2-${n++}`, text: t, rect: { x, y, w: Math.round(f * 0.62 * [...t].length + 8), h: Math.round(f * 1.3) }, confidence: 0.96, fontPx: f });
const run = (bs: TextBox[], w = W) => explain(bs, { frameWidth: w, frameHeight: H, dpiScale: 1 }).decisions;
const dec = (bs: TextBox[], w = W) => run(bs, w).map((d) => `${d.action}/${d.reason}`);
/** Ns2 開和關的結果。 */
const onOff = (bs: TextBox[], w = W) => { const on = dec(bs, w); NO_LABEL_RULES.Ns2 = false; const off = dec(bs, w); NO_LABEL_RULES.Ns2 = true; return [on, off] as const; };
const rows = (ts: string[], x: number, y: number, gap = 56): TextBox[] => ts.map((t, k) => bx(t, x, y + gap * k));
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));

describe('hotfix Ns2：結構上確定是人的位置，常用詞形狀的人名也遮', () => {
  it('S2 (b)：這一行和另一行同列右邊有時間', () => {
    const bs = [bx('田野：明天見', 320, 200), bx('10:32', 900, 200), bx('沈默：記得帶傘', 320, 256), bx('昨天', 900, 256)];
    const [on, off] = onOff(bs);
    expect([off[0], off[2]]).toEqual(['keep/NO_RULE', 'keep/NO_RULE']);
    expect([on[0], on[2]]).toEqual(['mask/NAME_PATTERN', 'mask/NAME_PATTERN']);
  });
  it('S3 (c)：動態標頭下面接文字內文', () => {
    const bs = [bx('楊梅 · 2小時前', 320, 200), bx('今天去爬山，天氣很好', 320, 226), bx('沈默 · 昨天', 320, 420), bx('新開的咖啡店推薦給大家', 320, 446)];
    const [on, off] = onOff(bs);
    expect([off[0], off[2]]).toEqual(['keep/NO_RULE', 'keep/NO_RULE']);
    expect([on[0], on[2]]).toEqual(['mask/NAME_PATTERN', 'mask/NAME_PATTERN']);
  });
  it('S1：未知 App 通知卡片的標頭', () => {
    const bs = [bx('楊梅·剛剛', 1477, 486), bx('明天早上九點開會', 1477, 512)];
    const [on, off] = onOff(bs);
    expect(off[0]).toBe('keep/NO_RULE');
    expect(on[0]).toBe('mask/NAME_PATTERN');
  });
});

describe('hotfix Ns2：不是人的清單不新增任何遮罩', () => {
  it('規格表：一欄裡有一個沒被排除的詞（OCR 讀成簡體的「温度」）也不會整欄被遮（QA usability 第 8 頁）', () => {
    const labels = ['高度', '方向', '颜色', '温度', '江南', '林地', '陳列', '周邊', '金色', '張貼'];
    const bs: TextBox[] = [];
    for (let c = 0; c < 4; c++) for (let r = 0; r < 30; r++) bs.push(bx(`${labels[(r + c) % labels.length]}：規格值${10 + ((r * 7 + c * 3) % 90)}`, 40 + 240 * c, 40 + 33 * r, 14));
    const [on, off] = onOff(bs);
    expect(on).toEqual(off);
  });
  it('只有 (a)（清單裡另一行是明確的人名、沒有時間欄）的不遮', () => {
    const [on, off] = onOff(rows(['田野：明天見', '王小明：好的收到', '溫柔：晚點回你'], 320, 200));
    expect([on[0], on[2]]).toEqual([off[0], off[2]]);
  });
  it('規格表（沒有 (a)(b)）', () => {
    for (const ts of [['高度：120cm', '寬度：80cm'], ['材質：不鏽鋼', '高度：適中']]) {
      const [on, off] = onOff(rows(ts, 320, 200, 30));
      expect(on, ts[0]).toEqual(off);
    }
  });
  it('單獨一行（清單不到 2 行）', () => {
    for (const bs of [[bx('方向：往北走', 320, 200)], [bx('楊柳 · 昨天', 320, 200), bx('今天去爬山，天氣很好', 320, 226)]]) {
      const [on, off] = onOff(bs);
      expect(on, bs[0]!.text).toEqual(off);
    }
  });
  it('最近瀏覽的清單：下一行是另一個「X · 時間」，不是內文', () => {
    const [on, off] = onOff(rows(['馬克杯 · 2分鐘前', '高跟鞋 · 昨天', '黃金葛 · 3天前'], 320, 200, 27));
    expect(on).toEqual(off);
  });
  it('動態標頭下面是數字（不是文字內文）', () => {
    const bs = [bx('楊梅 · 2小時前', 320, 200), bx('32.1%', 320, 226), bx('沈默 · 昨天', 320, 420), bx('120 cm', 320, 446)];
    const [on, off] = onOff(bs);
    expect(on).toEqual(off);
  });
  it('星期、欄位標籤當標頭不算人名', () => {
    const bs = [bx('週三 · 10:32', 320, 200), bx('今天去爬山，天氣很好', 320, 226), bx('週五 · 昨天', 320, 420), bx('新開的咖啡店推薦給大家', 320, 446)];
    const [on, off] = onOff(bs);
    expect(on).toEqual(off);
  });
});
