import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

// v8e hotfix Cp（PM 12-17，只加遮）：聊天預覽「人名：訊息」（聊天清單、視訊通話的聊天欄、通知內文）。值都是合成的。
//  冒號前面是人名形狀、最後仍是 keep 的框 → 整框遮（NAME_PATTERN），不給 span；已遮的框不動。
//  冒號前面是標籤詞（說明、注意、備註、狀態、時間…）、常用詞（陳列、方向、周末…）、星期的不算。

let n = 0;
const W = 1920, H = 1080;
const bx = (t: string, x = 400, y = 300, f = 14): TextBox => ({ id: `cp-${n++}`, text: t, rect: { x, y, w: Math.round(f * 0.62 * [...t].length + 8), h: Math.round(f * 1.3) }, confidence: 0.96, fontPx: f });
const run = (bs: TextBox[]) => explain(bs, { frameWidth: W, frameHeight: H, dpiScale: 1 }).decisions;
const one = (t: string) => run([bx(t)])[0]!;
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));

describe('hotfix Cp：聊天預覽「人名：訊息」', () => {
  it('冒號前面是人名 → 整框遮（全形、半形冒號，冒號前後有空白，2–3 字、複姓開頭的 3–4 字；人名判斷和 Nh 相同）', () => {
    for (const t of ['洪淑詩:今天會下雨,記得帶傘', '林志豪：報告我已經上傳到雲端了', '周冠: 報告我已經上傳到雲端了', '王淑: Got it, thanks',
      '林美華 : 收到', '歐陽小明：明天見', '陳先生：您好', '廖婷品：請問明天校外教學需要帶健保卡嗎？']) {
      const d = one(t);
      expect(`${d.action} ${d.reason}`, t).toBe('mask NAME_PATTERN');
      expect(d.span, t).toBeUndefined();
    }
  });
  it('聊天清單：每一列的預覽都遮，時間欄和標題不動', () => {
    const bs = [bx('聊天', 40, 20, 18), bx('洪淑詩:今天會下雨,記得帶傘', 80, 100), bx('10:32', 600, 100, 12), bx('張俊傑:記得帶筆電', 80, 160), bx('昨天', 600, 160, 12)];
    expect(run(bs).map((d) => d.action).join(' ')).toBe('keep mask keep mask keep');
  });
  it('冒號前面是標籤詞、常用詞、星期、地名，或冒號後面沒有訊息 → 照舊不遮', () => {
    for (const t of ['說明：請在週五前回覆', '注意：不可退貨', '備註：無', '狀態：已完成', '時間：週一', '金額：300', '高度：12 cm', '溫度：25 度',
      '方法：先登入', '方向：北', '簡介：本店創立於', '連線：正常', '藍牙：已開啟', '周一：休息', '週一：休息', '周末：休館', '林口：晴', '高雄：晴 28°C',
      '楊柳：隨風搖曳', '馬克杯：陶瓷 350ml', '白雲：多雲時晴',
      '温馨提示：请保管好财物', '溫馨提示：請保管好財物', '游戏：已下载', '周報：已寄出', '江南：小雨', '葉面：施肥', '康復：良好', '林場：開放', '吳郭魚：特價',
      'Re: 會議紀錄', 'Q: 如何退款', 'Note: bring laptop', 'Status: done', '王小明：', '10:32 會議']) expect(one(t).action, t).toBe('keep');
  });
  it('只加遮：已遮的框不改 reason', () => {
    for (const t of ['王小明: 0912-345-678', '地址：台北市', 'Kevin Wu: On my way', 'Product Name: Kettle']) {
      NO_LABEL_RULES.Cp = false; const off = one(t); NO_LABEL_RULES.Cp = true; const on = one(t);
      expect(off.action, t).toBe('mask');
      expect(`${on.action} ${on.reason}`, t).toBe(`mask ${off.reason}`);
    }
  });
  it('旗標關掉 = 原本的行為', () => {
    NO_LABEL_RULES.Cp = false;
    for (const t of ['洪淑詩:今天會下雨,記得帶傘', '周冠: 報告我已經上傳到雲端了', '歐陽小明：明天見']) expect(one(t).action, t).toBe('keep');
  });
});
