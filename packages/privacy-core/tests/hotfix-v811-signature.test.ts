import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

// v8.1.1（PM 12-17，只加遮）：v8.1 Ns（只有標點的框不能當通知種子）之後，v8e 靠 NOTIF_TEXT 碰巧遮到的人名和電話片段沒有規則了。
// 這裡的規則只把 keep 改成 mask（整框、不給 span），已遮的框、理由和 span 都不變：
//   Sig 簽名區塊人名（NAME_SIGNATURE、SIGNATURE_PHONE）、Bc 麵包屑人名（NAME_BREADCRUMB）、Nsp 一字一框的電話鏈（PHONE_CHAR_CHAIN）、
//   Ln 行首人名＋只有人會發生的事（NAME_LINE_START，窄版）、Ic 角色或證件詞＋個人短編號（ROLE_ID_CODE）、Csx／Dlx／Ax 金額。
// 簽名的 3 個版型照 AI 科學家的匯出頁（signature-examples，幾何原樣）；其餘是核心的對抗頁。值都是合成的。

let n = 0;
const W = 1920, H = 1080;
const bx = (t: string, x: number, y: number, f = 14, w?: number, h?: number): TextBox => ({
  id: `v811-${n++}`, text: t, rect: { x, y, w: w ?? Math.round(f * 0.62 * [...t].length + 8), h: h ?? Math.round(f * 1.4) }, confidence: 0.96, fontPx: f,
});
/** 匯出頁的原樣幾何：x、y、w、h、fontPx、文字。 */
const raw = (rows: [number, number, number, number, number, string][]): TextBox[] => rows.map(([x, y, w, h, f, t]) => bx(t, x, y, f, w, h));
const ctx = (w = W, h = H) => ({ frameWidth: w, frameHeight: h, dpiScale: 1 });
const run = (bs: TextBox[], c = ctx()) => explain(bs, c).decisions;
const dec = (bs: TextBox[], t: string, c = ctx()) => {
  const b = bs.find((x) => x.text === t);
  if (!b) throw new Error(`no box ${t}`);
  return run(bs, c).find((d) => d.boxId === b.id)!;
};
const col = (texts: string[], x = 200, y0 = 100, lh = 26, f = 14) => texts.map((t, k) => bx(t, x, y0 + k * lh, f));
const scale2 = (bs: TextBox[]): TextBox[] => bs.map((b) => ({ ...b, id: `${b.id}@2`, rect: { x: b.rect.x * 2, y: b.rect.y * 2, w: b.rect.w * 2, h: b.rect.h * 2 }, fontPx: b.fontPx * 2 }));
const V811 = ['Sig', 'SigBare', 'Bc', 'Nsp', 'Csx', 'Dlx', 'Ax', 'Ln', 'Ic', 'Lnj'] as const;
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));
/**
 * 只加遮的檢查：v8.1.1 旗標全關時遮的框，全開時照樣遮，理由和 span 都相同。回傳新增遮罩的框（文字＋理由），新增的一律沒有 span。
 */
const added = (bs: TextBox[], c = ctx()): string[] => {
  // v1 Lfn（整框英文全名，PM 12-18）不論簽名區塊都會遮「Mei Murphy」這類名字；這裡只量 v8.1.1 旗標自己新增的，所以兩邊都關掉 Lfn
  NO_LABEL_RULES.Lfn = false;
  const on = run(bs, c);
  for (const k of V811) NO_LABEL_RULES[k] = false;
  const off = run(bs, c);
  Object.assign(NO_LABEL_RULES, saved);
  const out: string[] = [];
  on.forEach((d, k) => {
    const o = off[k]!;
    if (o.action === 'mask') expect({ t: bs[k]!.text, a: d.action, r: d.reason, s: d.span }).toEqual({ t: bs[k]!.text, a: 'mask', r: o.reason, s: o.span });
    else if (d.action === 'mask') { expect(d.span).toBeUndefined(); out.push(`${bs[k]!.text}=${d.reason}`); }
  });
  return out;
};

const body = ['您好，附件是本週的報價單，請參考。', '如有任何問題歡迎隨時與我聯繫。'];

describe('v8.1.1 Sig：簽名區塊的人名', () => {
  it('匯出頁 y-1449（email_open，1366×768）：「Best regards,」「--」下面的 Mei Murphy 遮，只多遮這一框', () => {
    const bs = raw([
      [230, 406, 227, 18, 15, 'Invoice INV-804445 attached'], [230, 432, 302, 18, 15, 'Your available balance is $17,640.00'],
      [230, 464, 109, 18, 15, 'Best regards,'], [230, 494, 17, 18, 15, '--'], [230, 517, 90, 19, 16, 'Mei Murphy'],
      [230, 540, 314, 17, 14, 'Marketing Specialist | Brightvale Studio'], [230, 563, 118, 17, 14, '+1 734 555 0114'],
      [230, 586, 196, 17, 14, 'E: kentsai904@example.org'], [230, 609, 118, 17, 14, 'www.example.net'],
    ]);
    expect(added(bs, ctx(1366, 768))).toEqual(['Mei Murphy=NAME_SIGNATURE']);
  });
  it('匯出頁 z1-1859（email_compose）：「Cheers,」「--」下面的 Kevin Patel 遮', () => {
    const bs = raw([
      [1197, 180, 277, 16, 13, 'Let me know if you have any questions.'], [1197, 208, 357, 16, 13, 'Thanks for your patience, this has been resolved.'],
      [1197, 236, 47, 14, 12, 'Cheers,'], [1197, 260, 13, 14, 12, '--'], [1197, 276, 99, 19, 16, 'Kevin Patel'],
      [1197, 297, 134, 14, 12, 'T: +1 (206) 555-0177'], [1197, 315, 128, 14, 12, 'Direct  07-893-6470'], [1197, 333, 141, 14, 12, 'E: kevinp@example.org'],
      [1197, 351, 74, 14, 12, 'example.org'], [1197, 387, 29, 16, 13, 'Send'],
    ]);
    expect(added(bs)).toEqual(['Kevin Patel=NAME_SIGNATURE']);
  });
  it('匯出頁 z1-4394（email_compose，中文信）：「敬祝 商祺」「--」下面的 Yuki Brennan 遮', () => {
    const bs = raw([
      [1105, 155, 52, 16, 13, '各位好：'], [1105, 181, 221, 16, 13, '感謝您的耐心等候，我們已處理完成。'], [1105, 209, 55, 14, 12, '敬祝 商祺'],
      [1105, 233, 13, 14, 12, '--'], [1105, 249, 94, 17, 14, 'Yuki Brennan'], [1105, 269, 48, 14, 12, '人資專員'],
      [1105, 285, 168, 14, 12, 'Email: yuki44@example.net'], [1105, 303, 133, 14, 12, 'Office：(049)92-5006'], [1105, 321, 13, 14, 12, 'T:'],
      [1123, 321, 81, 14, 12, '0926-105-187'], [1105, 359, 26, 16, 13, '傳送'],
    ]);
    expect(added(bs)).toEqual(['Yuki Brennan=NAME_SIGNATURE']);
  });
  it('旗標關掉時三個名字都不遮（基準）', () => {
    NO_LABEL_RULES.Sig = false;
    NO_LABEL_RULES.Lfn = false; // v1 Lfn 會另外把整框英文全名遮起來；基準只看 Sig 關掉時的行為
    const bs = col([...body, 'Best regards,', '--', 'Kevin Patel', 'Sales Manager', 'M: 0912-345-678']);
    expect(dec(bs, 'Kevin Patel').action).toBe('keep');
  });
  it('錨點 × 名字（v8.1 單獨出現時不遮的名字），1× 和 2× 都遮，整框、沒有 span', () => {
    const anchors = ['--', '—', '- -', '一一', 'Best regards,', 'Thanks,', 'Sincerely,', '敬祝 商祺', '謝謝'];
    const names = ['佩君', 'Kevin', 'J. Chen', 'Chen, Jason', '王 小明', '張雅婷 Tina', '王小明｜業務經理', '司馬光'];
    const tails = [['業務經理', 'M: 0912-345-678'], ['Sales Manager', 'kevin.wang@example.com'], ['範例科技股份有限公司', 'Tel: 02-2345-6789 ext. 123'], ['資深工程師', '週一至週五 9:00–18:00']];
    let k = 0;
    for (const a of anchors) for (const nm of names) {
      const bs = col([...body, a, nm, ...tails[k++ % tails.length]!]);
      for (const page of [bs, scale2(bs)]) {
        const d = run(page).find((x) => x.boxId === page[3]!.id)!;
        expect({ a, nm, act: d.action, span: d.span }).toEqual({ a, nm, act: 'mask', span: undefined });
      }
    }
  });
  it('上班時間不觸發排除：「|」「·」分隔、單一時刻、逗號後接星期幾、a.m./p.m.、全形和波浪號都照遮（PM 12-17）', () => {
    const hours = ['週一至週五 | 09:00–18:00', 'Mon-Fri | 9:00-18:00', '週一至週五 09:00-18:00，週六 10:00', 'Office hours · 10:00', 'Open daily from 10:00',
      'Sat 10:00–14:00', '9:00 a.m. – 6:00 p.m.', '上午9:00至下午6:00', 'Hours: 9:00 to 18:00', '營業時間 10:00 起', 'Mon–Fri 9am–6pm', '週一～週五 09：00～18：00',
      '服務時間 09:00〜18:00', '週一至週五 9:00–18:00（午休 12:00）', '服務時間 09:00~12:00 / 13:30~18:00'];
    // 同一個簽名裡有職稱和電話（接受條件已成立），上班時間放在最後或中間：只剩排除條件會擋
    for (const h of hours) for (const rest of [['業務經理', 'M: 0912-345-678', h], ['業務經理', h, 'M: 0912-345-678']]) {
      expect({ h, act: dec(col([...body, 'Best regards,', '佩君', ...rest]), '佩君').action }).toEqual({ h, act: 'mask' });
    }
  });
  it('信件串：同一欄 3 封回信各有簽名，3 個名字都遮（核心審查：原型的「同欄 ≥ 3 個就排除」會整串不遮）', () => {
    const bs: TextBox[] = [];
    let y = 60;
    for (const nm of ['佩君', 'Kevin', '志明']) for (const t of [...body, '--', nm, 'Sales Manager', 'M: 0912-345-678', '', '', '']) { if (t) bs.push(bx(t, 200, y)); y += 26; }
    expect(added(bs).sort()).toEqual(['Kevin=NAME_SIGNATURE', '佩君=NAME_SIGNATURE', '志明=NAME_SIGNATURE']);
  });
  it('簽名區塊裡電話規則沒認出的電話行（OCR 雜訊）也遮；日期不是電話', () => {
    expect(dec(col([...body, '--', 'Ken Parker', 'Sales Manager', '(049)16~2093']), '(049)16~2093').reason).toBe('SIGNATURE_PHONE');
    expect(dec(col([...body, '--', 'Ken Parker', 'Sales Manager', 'M: 0912-345-678', '2026/12/17']), '2026/12/17').action).toBe('keep');
  });
});

describe('v8.1.1：不是簽名、麵包屑、電話鏈、行首人名或個人編號的版型，不新增任何遮罩', () => {
  const pages: [string, TextBox[]][] = [];
  {
    const b: TextBox[] = [];
    const ppl = ['阿明', 'Kevin', '小美', '王經理', 'Amy', '陳主任'];
    for (let i = 0; i < 12; i++) { b.push(bx(`${ppl[i % 6]} · ${9 + (i % 9)}:${String((10 + i * 7) % 60).padStart(2, '0')}`, 20, 80 + i * 44)); b.push(bx(['好的', '收到', '明天見', '已處理'][i % 4]!, 20, 102 + i * 44)); }
    pages.push(['左側聊天清單（名字 · 時間）', b]);
  }
  {
    const b: TextBox[] = [];
    for (let i = 0; i < 4; i++) { const y = 80 + i * 130; b.push(...col(['Kevin Wang', '業務經理', '範例科技股份有限公司', 'M: 0912-345-678'], 600, y)); }
    pages.push(['連續 4 張聯絡人卡片（沒有錨點）', b]);
  }
  pages.push(['內文裡的「價格 -- 待定」', col(['價格 -- 待定', '規格 -- 見附件', '--', '交期：兩週', '備註 -- 無', '感謝您的耐心等候'])]);
  pages.push(['團隊署名，沒有人名', col([...body, 'Best regards,', 'Acme 客服團隊', 'support@acme.example', '服務時間 09:00-18:00'])]);
  pages.push(['電子報頁尾', col(['--', 'Unsubscribe', 'Example Inc.', 'www.example.com', 'support@example.com'])]);
  pages.push(['會議紀錄：「--」下面是出席名單', col(['會議紀錄', '--', '出席：王小明、陳怡君', '時間：週一 9:00–10:00', '地點：3F 會議室'])]);
  {
    const b: TextBox[] = [];
    for (let i = 0; i < 3; i++) b.push(...col([['ExampleChat · 剛剛', 'Slack · 10:32', '行事曆 · 下午 3:12'][i]!, ['明天的會議改到下午', '有人傳了一張照片', '週會提醒'][i]!], 1500, 80 + i * 70, 24));
    pages.push(['右側通知堆疊', b]);
  }
  for (const t of ['Home > Users > Access Control', 'Home > Accounts > Payment Methods', 'Home > Members > Gold Plan', 'Dashboard / Customers / Add New', 'Home > Orders > Return Requests',
    'Home > Patients > Lab Results', 'Settings > Users > Single Sign', 'Home > Clients > Acme Corp', '首頁 > 客戶管理 > 新增客戶', '首頁 > 會員 > 黃金會員', '首頁 > 員工 > 林口廠區'])
    pages.push([`麵包屑子頁標題：${t}`, [bx(t, 40, 60), ...col(['名稱', '狀態', '建立時間'], 40, 120)]]);
  for (const [c, nm] of [['Users', 'Access Control'], ['Members', 'Gold Plan'], ['Accounts', 'Payment Methods'], ['客戶', '台北分店']] as const)
    pages.push([`分開框的麵包屑：${c} > ${nm}`, [bx('Home', 40, 60), bx('>', 90, 60), bx(c, 110, 60), bx('>', 110 + 12 * c.length + 14, 60), bx(nm, 110 + 12 * c.length + 34, 60), ...col(['名稱', '狀態'], 40, 120)]]);
  {
    const b: TextBox[] = [];
    ['Members', 'Customers', 'Users', 'Access Control'].forEach((t, k) => { b.push(bx(t, 20, 80 + k * 44)); b.push(bx('›', 350, 80 + k * 44)); });
    pages.push(['設定清單（每列右邊有「›」）', b]);
  }
  pages.push(['一字一框的算式', ['(', '1', '+', '2', ')', '×', '3', '4'].map((t, k) => bx(t, 300 + k * 14, 200, 14, 10))]);
  for (const t of ['批次 #257', 'Issue #257', '訂單 #1234', 'PR #18', '停車證 2024 年版', '員工證 補發 300 元', '識別證 套 100 入', '停車證 申請費 500', '識別證 夾 #12 款',
    '倉管 2025 年度盤點', '停車證 每月 1500 元', '門禁卡 型號 EM-125', '施工號誌 請注意', '分機設定 說明'])
    pages.push([`編號負例：${t}`, col(['今日交接事項', t, '請大家留意。'])]);
  for (const t of ['陳宇宗 值班表已更新', '林志明 請假系統操作說明', '黃建華 加班費試算結果', '張家豪 出差申請單已送出', '王小明 報到流程請見附件',
    '陳宇宗 值班室電話請見下方', '高雄站 值班人員請注意', '林口店 請假人數統計'])
    pages.push([`Ln 事件詞的名詞用法：${t}`, col(['公告', t])]);
  for (const [name, bs] of pages) it(name, () => { expect(added(bs)).toEqual([]); expect(added(scale2(bs))).toEqual([]); });
});

describe('v8.1.1 Ln：行首人名（窄版），常用詞開頭的行首句不遮', () => {
  // 核心審查的語料節錄（真實畫面的行首句型，姓氏字開頭的 3 字常用詞；原型 v4 的完整版 Ln 在這些句子上 47/108 句誤遮）
  const neg = ['周年慶，全館商品八折起', '高品質，限時特價中', '石墨烯 散熱效果更好', '古早味 手工現做紅茶', '曾購買 此商品的顧客也買了', '游泳池 每日開放至晚上',
    '史詩級，全新冒險即將展開', '魏蜀吳 三國陣營任你選', '連線中，請稍候', '高雄市 今日發布豪雨特報', '周一起，全台氣溫回升', '連假首日，國道湧現車潮', '江蘇省 宣布新措施',
    '連日來 豪雨造成災情', '高中生 參加科學競賽獲獎', '康復者 可望重返工作', '高對比 模式已開啟', '方便您 快速找到需要的設定', '高流量，請稍後再試', '高樓層、遠離電梯',
    '戴口罩 進入賣場請配合', '陳列區 請勿觸碰商品', '程度上 仍有討論空間', '盧森堡 經濟成長率居冠', '白宮今 宣布新關稅'];
  for (const layout of ['單獨一行', '• 清單', '「3.」編號'] as const) it(layout, () => {
    for (const [k, t] of neg.entries()) {
      const bs = layout === '單獨一行' ? [bx('最新消息', 200, 60), bx(t, 200, 100)] : layout === '• 清單' ? [bx('•', 180, 100), bx(t, 200, 100), bx('其他公告內容在此', 200, 130)] : [bx(`${(k % 9) + 1}.`, 180, 100), bx(t, 200, 100)];
      expect({ t, add: added(bs) }).toEqual({ t, add: [] });
    }
  });
  it('交接頁「陳宇宗 搬貨時扭傷手腕，已送醫」遮（z5 交接事項；main 4299ae0 有遮）', () => {
    const bs = col(['今日交接事項', '陳宇宗 搬貨時扭傷手腕，已送醫', '下午 3 點盤點']);
    expect(dec(bs, '陳宇宗 搬貨時扭傷手腕，已送醫')).toMatchObject({ action: 'mask', reason: 'NAME_LINE_START' });
    NO_LABEL_RULES.Ln = false;
    expect(dec(bs, '陳宇宗 搬貨時扭傷手腕，已送醫').action).toBe('keep');
  });
});

describe('v8.1.1 Ic、Bc、Nsp：個人編號、麵包屑人名、一字一框的電話', () => {
  it('Ic：「停車證 P-0342」「找倉管 #257」整框遮（main 4299ae0 的交接頁有遮，不能退步）', () => {
    for (const t of ['停車證 P-0342 遺失，已申請補發', '退貨批次有問題請找倉管 #257'])
      expect(dec(col(['今日交接事項', t, '請大家留意。']), t)).toMatchObject({ action: 'mask', reason: 'ROLE_ID_CODE' });
  });
  it('Bc：「Customers > Ryan Novak」的人名遮，同一框時整框遮', () => {
    expect(dec([bx('Home > Customers > Ryan Novak > Billing', 40, 60), ...col(['名稱', '狀態'], 40, 120)], 'Home > Customers > Ryan Novak > Billing'))
      .toMatchObject({ action: 'mask', reason: 'NAME_BREADCRUMB' });
    const sep = [bx('Home', 40, 60), bx('>', 90, 60), bx('Customers', 110, 60), bx('>', 232, 60), bx('Ryan Novak', 252, 60), ...col(['名稱', '狀態'], 40, 120)];
    expect(dec(sep, 'Ryan Novak')).toMatchObject({ action: 'mask', reason: 'NAME_BREADCRUMB' });
  });
  it('Nsp：表格電話欄被讀成一字一框（「(」往下 14 框），整條遮', () => {
    const chain = ['(', '+', '0', '*', '0', '0', '0', '+', '*', '+', '+', '0', '+', '+'].map((t, k) => bx(t, 754, 300 + 28 * k, 12, 10, 16));
    const bs = [bx('電話', 740, 260), ...chain];
    const ds = run(bs);
    for (const c of chain) expect(ds.find((d) => d.boxId === c.id)!.action).toBe('mask');
  });
});

describe('v8.1.2 Lnj：OCR 吞掉名字後面空白的黏字版', () => {
  // QA 12-17：PP-OCRv5 不保留半形空白，usability 第 10 頁右欄的人名列整列黏成一框。名字的第 2、3 字都要是常見名字用字，事件詞在前 4 字內。
  const pos = ['林俊豪上午值班時扭傷腳踝，已送醫', '王志明請假兩天（家中有事）', '陳宇宗搬貨時扭傷手腕，已送醫', '黃美玲今天遲到 20 分鐘', '張家豪下週一到職',
    '吳佩珊昨天請病假', '劉建宏早上遲到', '王麗華下午請假', '林秀英值班時跌倒，已就醫', '鄭承恩值班時受傷', '許子晴請假三天', '洪俊宏送醫觀察中'];
  it('黏字的人名列整框遮（理由同 Ln）', () => {
    for (const t of pos) {
      const d = dec(col(['今日交接事項', t]), t);
      expect({ t, d }).toMatchObject({ t, d: { action: 'mask', reason: 'NAME_LINE_START' } });
      expect(d.span, t).toBeUndefined();
    }
  });
  it('黏字時事件詞要在敘述的前 4 字內；第 2、3 字是常用詞或非名字用字時不算人名', () => {
    // 「昨天下午」之後才出現事件詞：空白分隔的 Ln 會遮（前 6 字內），黏字版不遮
    expect(dec(col(['今日交接事項', '王志明昨天下午請假']), '王志明昨天下午請假').action).toBe('keep');
    expect(dec(col(['今日交接事項', '王志明 昨天下午請假']), '王志明 昨天下午請假').reason).toBe('NAME_LINE_START');
    for (const t of ['王小明請假', '高英文請假', '王國家值班', '江清晨值班']) expect({ t, a: dec(col(['今日交接事項', t]), t).action }).toEqual({ t, a: 'keep' });
  });
  it('休假類事件詞（輪休、補休、特休、調休、公假）：名字形狀嚴格時遮，有空白和黏字都一樣', () => {
    for (const t of ['陳美玲明天輪休', '陳美玲 明天輪休', '李博文調休', '李博文 調休一天', '吳振宇明天輪休', '黃雅萍明天特休', '劉辰宇公假', '陳潔如補休', '林柔安請假']) {
      const d = dec(col(['今日交接事項', t]), t);
      expect({ t, d }).toMatchObject({ t, d: { action: 'mask', reason: 'NAME_LINE_START' } });
      expect(d.span, t).toBeUndefined();
    }
  });
  it('休假類事件詞出現在公告、或名字形狀不嚴格時不新增遮罩（振興券、辰時、柔軟、潔淨、博物館）', () => {
    const neg = ['高峰期 暫停輪休', '高峰期暫停輪休', '游泳池 輪休公告', '游泳池 補休公告', '游泳池特休公告', '周末輪休表已公布', '連假期 調休公告', '黃金週 輪休安排見附件', '黃金週輪休安排見附件',
      '振興券輪休也能用', '振興券 輪休也能用', '辰時值班', '辰時輪休交接', '高辰時值班', '高辰光值班', '柔軟度輪休', '柔軟操 補休', '潔淨區值班', '潔淨室輪休', '高潔淨度請假',
      '博物館輪休公告', '博物館 輪休', '江博物館輪休', '林博物館特休', '溫馨提醒：補休請於月底前申請', '方便調休的時段', '全公司輪休中'];
    for (const t of neg) expect({ t, add: added(col(['公告', t])) }).toEqual({ t, add: [] });
  });
  it('旗標關掉時黏字列不遮（基準）', () => {
    NO_LABEL_RULES.Lnj = false;
    expect(dec(col(['今日交接事項', pos[0]!]), pos[0]!).action).toBe('keep');
  });
  // usability 第 10 頁左欄 20 句（QA 3bcb976），原樣和拿掉空白、標點的黏字版都不新增遮罩；加上姓氏字開頭、第 2、3 字是名字用字的常用詞
  const p10 = ['何時請假需主管核准？見規章', '周末值班表已更新，請各組確認', '安全講習：扭傷急救示範', '張貼請假規定於一樓公布欄', '方案調整：請假一律線上申請', '林道受傷通報流程已更新',
    '江邊步道受傷事件演練 週五', '游泳池值班救生員至少兩名', '溫度過高時請假可彈性處理', '白天值班人員請到櫃台簽到', '石材區受傷防護手套已補齊', '程序更新：送醫前先通報主管',
    '許多同仁請假，請提早排班', '金庫值班需雙人在場', '陳列區值班改為兩人一組', '陸續值班調整中，以公告為準', '顧客受傷請立即通報值班主管', '馬上請假須於三日內補件',
    '高樓層值班請攜帶對講機', '黃金週值班安排見附件'];
  const extra = ['古早味請假也要吃', '高華麗請假也要美', '高光澤受傷防護', '程清潔值班表', '高峰期加班費加倍', '連假期間值班表已公布', '黃金週請假需提前申請'];
  it('第 10 頁左欄（原樣和黏字版）與常用詞開頭的黏字句不新增遮罩', () => {
    for (const t of [...p10, ...p10.map((x) => x.replace(/[\s：:，,]/g, '')), ...extra]) expect({ t, add: added(col(['公告', t])) }).toEqual({ t, add: [] });
  });
});
