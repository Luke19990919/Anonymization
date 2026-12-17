import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

// v8e hotfix 第二項 Lg（PM 2026-12-16 22:4x；QA mislabel 第 4 頁外露）：OCR 吃掉標籤和值之間的空白（「姓名 林美華」讀成「姓名林美華」），
// 原本沒有任何候選。Lg 只作用在所有規則判完以後仍是 keep 的框，整框遮、不給 span。值都是合成的。

let n = 0;
const bx = (text: string, x = 100, y = 100, h = 20, f = 14): TextBox => ({
  id: `lg-${n++}`, text, rect: { x, y, w: Math.max(14, [...text].reduce((a, c) => a + (c.charCodeAt(0) > 255 ? f : f * 0.6), 0)), h }, confidence: 0.96, fontPx: f,
});
const ctx = { frameWidth: 1920, frameHeight: 1080, dpiScale: 1 };
const one = (text: string) => { const b = bx(text); return explain([b], ctx).decisions.find((d) => d.boxId === b.id)!; };
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));

describe('Lg：開頭的標籤和值黏在一起', () => {
  it('中文人名標籤緊接人名（含稱謂、後面還有字、OCR 混淆的標籤、複姓、冠夫姓、星號）→ 整框遮', () => {
    for (const t of ['姓名林美華', '姓名王小明', '收件人陳大文', '聯絡人王小明', '寄件人張志明', '持卡人李大同', '申請人黃美玲', '負責人吳俊傑',
      '姓名林美華先生', '姓名林美華（本人）', '姓 名林美華', '性名林美華', '名字林美華', '姓名歐陽小明', '姓名王林美華', '*姓名林美華', '姓名王明', '姓名王明電話']) {
      const d = one(t);
      expect(d.action, t).toBe('mask');
      // v8.1：R-d 也能認出的（「Full name Chidi Okonkwo」）會有 span；Sw 保證 span 外只有標籤詞
      if (d.span) expect(t.slice(d.span.end).trim() === '' || /^[\s:A-Za-z]*$/.test(t.slice(d.span.end)), t).toBe(true);
    }
  });
  it('英文人名標籤後面接 2–3 個首字大寫的字（看形狀，不靠名單；CamelCase 黏字；後面接第二個標籤）→ 整框遮', () => {
    for (const t of ['Name Iris Okafor Note: none', 'NameMaryLee', 'NameJohnSmith', 'NameMary Lee', 'Full name Chidi Okonkwo', 'FullNameChidiOkonkwo',
      'Recipient Iris Okafor', 'CardholderMaryLee', 'Contact John Smith Phone', '姓名Iris Okafor']) {
      const d = one(t);
      expect(d.action, t).toBe('mask');
      // v8.1：R-d 也能認出的（「Full name Chidi Okonkwo」）會有 span；Sw 保證 span 外只有標籤詞
      if (d.span) expect(t.slice(d.span.end).trim() === '' || /^[\s:A-Za-z]*$/.test(t.slice(d.span.end)), t).toBe(true);
    }
  });
  it('地址、生日標籤黏著值（類別掃描找到的缺口）→ 整框遮', () => {
    for (const t of ['地址台北市信義區松仁路', '住址新北市板橋區文化路一段', 'DOB1990-03-28', 'Birthday03/28/1990']) expect(one(t).action, t).toBe('mask');
  });
  it('不遮：介面文字（核心與 PM 列的反例）', () => {
    for (const t of ['姓名欄位必填', '姓名格式錯誤', '姓名不得空白', '姓名電話', '姓名排序', '姓名顯示方式', '姓名', '收件人資料', '聯絡人資訊', '申請人簽名',
      '負責人姓名', '姓名長度不足', '收件人地址', '客戶管理', '地址變更', '地址欄位必填', '住址同戶籍', 'DOB', 'Birthday party', 'DOB format: YYYY-MM-DD',
      'Name is required', 'Name format invalid', 'Name Format Invalid', 'Sort by name', 'Display Name', 'Names', 'Namespace', 'Contact Us', 'Contact Support Team',
      'Recipient Address Line', 'Full Name Field', 'Name Change Request', 'Contact Information'])
      expect(one(t).action, t).toBe('keep');
  });
  it('已經遮的框不動（reason、span 不變）', () => {
    for (const t of ['姓名：林美華', '姓名 林美華', 'Name: Iris Okafor Status: open', '戶別7F-2']) {
      NO_LABEL_RULES.Lg = false;
      const a = one(t);
      NO_LABEL_RULES.Lg = true;
      const b = one(t);
      expect([b.action, b.reason, b.span?.start, b.span?.end], t).toEqual([a.action, a.reason, a.span?.start, a.span?.end]);
    }
  });
  it('關掉 Lg 時和 v8e 相同（沒有候選）', () => {
    NO_LABEL_RULES.Lg = false;
    // v8.1：「Name Iris Okafor Note: none」關掉 Lg 時由 R-d（Rk）遮，所以這裡只列 R-d 也遮不到的黏字
    for (const t of ['姓名林美華', 'NameMaryLee']) expect(one(t).action, t).toBe('keep');
  });
});
