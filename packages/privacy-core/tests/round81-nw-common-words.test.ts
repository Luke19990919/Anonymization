import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

// v8.1 Nw（QA 12-17 00:0x 簡中 usability 第 5 頁，Lv 之後 NAME_PATTERN 誤遮 8 框）：姓氏字開頭的常用詞不當人名；
// 簡體姓氏表（核心審查 12-16 23:5x：繁體「蕭美華」會遮、簡體「萧美华」不遮）。值都是合成的。

let n = 0;
const bx = (text: string): TextBox => ({ id: `nw-${n++}`, text, rect: { x: 100, y: 100, w: 14 * text.length, h: 20 }, confidence: 0.96, fontPx: 14 });
const ctx = { frameWidth: 1920, frameHeight: 1080, dpiScale: 1 };
const one = (text: string) => { const b = bx(text); return explain([b], ctx).decisions.find((d) => d.boxId === b.id)!; };
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));

describe('Nw：姓氏字開頭的常用詞', () => {
  it('QA usability 簡中頁的 8 框（分類列、熱門搜尋、商品標籤）和繁體字形 → 不遮', () => {
    for (const t of ['钟表眼镜', '叶子', '钟表', '许愿瓶', '罗盘', '杨梅', '谢谢惠顾', '张贴同款', '汤圆', '葉子', '鐘錶', '許願瓶', '羅盤', '楊梅', '湯圓', '簡單', '连接设备', '藍牙耳機', '蓝牙耳机'])
      expect(one(t).action, t).toBe('keep');
  });
  it('人名照舊遮：常用詞只擋整框相同，「楊梅花」「葉子豪」這類 3 字人名不擋', () => {
    for (const t of ['杨梅花', '叶子豪', '葉子豪', '楊梅花', '陈大文', '陳大文', '马克']) expect(one(t).action, t).toBe('mask');
  });
  it('人名情境照遮：標籤、兩框標籤、表格姓名欄、聊天寄件者（字級比訊息大）、通知卡片寄件者', () => {
    const at = (t: string, x: number, y: number, f = 14): TextBox => ({ id: `nw-${n++}`, text: t, rect: { x, y, w: Math.round(f * 1.05 * [...t].length) + 6, h: Math.round(f * 1.4) }, confidence: 0.96, fontPx: f });
    for (const w of ['楊梅', '葉子', '方向', '溫馨']) {
      for (const t of [`姓名 ${w}`, `姓名：${w}`, `姓名${w}`, `收件人 ${w}`, `寄件人：${w}`, `Name: ${w}`, `${w} 小姐`]) expect(one(t).action, t).toBe('mask');
      const pages: TextBox[][] = [
        [at(w, 480, 300), at('姓名', 400, 300)],
        [at(w, 400, 330), at('姓名', 400, 300), at('電話', 600, 300), at('0912-345-678', 600, 330)],
        [at(w, 400, 300, 15), at('明天下午三點在公司門口見面喔', 400, 324, 13), at('下午 3:20', 760, 300, 12)],
        [at(w, 440, 330, 15), at('LINE', 440, 304, 12), at('你好，請確認明天的會議時間是否可以', 440, 354, 13)],
      ];
      for (const p of pages) expect(explain(p, ctx).decisions[0]!.action, `${w} ${p.map((b) => b.text).join('|')}`).toBe('mask');
    }
  });
  it('只比整框相同：前綴、斷字、全形空白、疊字照原本的判法', () => {
    for (const t of ['楊梅花', '葉子豪', '方向明', '高明遠', '林立群']) expect(one(t).action, t).toBe('mask');
    for (const t of ['楊 梅', '楊　梅', '楊梅楊梅']) { NO_LABEL_RULES.Nw = false; const a = one(t).action; NO_LABEL_RULES.Nw = true; expect(one(t).action, t).toBe(a); }
  });
  it('簡體姓氏表：萧、赖 和繁體一致', () => {
    for (const t of ['萧美华', '收件人萧美华', '赖美玲', '蕭美華', '賴美玲']) expect(one(t).action, t).toBe('mask');
  });
  it('關掉 Nw 時繁體常用詞照 v8e（當人名遮）', () => {
    NO_LABEL_RULES.Nw = false;
    for (const t of ['葉子', '羅盤', '楊梅']) expect(one(t).action, t).toBe('mask');
  });
});

describe('Ce：句中人名的人名部分是常用詞，而且是「A與B」連接詞或「X已＋狀態變化」時不算（PM 12-17，QA usability 第 6 頁「帳單與方案」；核心第二次審查後的窄版）', () => {
  it('常用詞 → 不遮', () => {
    for (const t of ['帳單與方案', '付款與方式', '高度已調整', '方向已變更', '連線已中斷']) expect(one(t).action, t).toBe('keep');
  });
  it('常用詞也可能是真實人名（鍾情、田野、沈默、楊梅、溫柔…）：說、邀請、傳送、已讀、已付款、「和 X」照遮（核心第二次審查的 28 框探針）', () => {
    for (const w of ['鍾情', '田野', '沈默', '楊梅', '溫柔', '溫和', '溫暖', '莊嚴', '鍾愛', '高中', '白銀', '林蔭', '葉片', '石頭'])
      for (const t of [`${w} 說：明天見`, `${w} 邀請你加入群組`]) expect(one(t).action, t).toBe('mask');
    for (const t of ['鍾情 傳送了一張照片', '和 鍾情 討論', '鍾情已付款', '鍾情已讀', '鍾情說好']) expect(one(t).action, t).toBe('mask');
  });
  it('真的人名照遮（稱謂「楊梅 小姐」一定是人；「曾經理您好」只比整個人名部分，不比前 2 字）', () => {
    for (const t of ['轉帳給 李淑婷', '與陳小明看診', '王小明 回覆了你', '王小明已讀', '寄件人 林美華', '楊梅 小姐', '曾經理您好 如有任何問題，歡迎隨時與我聯繫。']) {
      const d = one(t);
      expect(`${d.action} ${d.reason}`, t).toBe('mask NAME_EMBEDDED');
    }
  });
  it('關掉 Ce 時照 v8e（「帳單與方案」當句中人名遮）', () => {
    NO_LABEL_RULES.Ce = false;
    for (const t of ['帳單與方案', '付款與方式', '高度已調整']) expect(one(t).action, t).toBe('mask');
  });
});
