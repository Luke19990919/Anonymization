import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

// 第七輪回歸測試（指引 v3.4，ADR-014 §12，§N；PM 2026-12-15）：只斷言遮或不遮，不限定理由。
// 值都是合成的，只模仿類別，不照抄資料集的字串。
// 1. 必須遮：社區戶別（R、Rn）、取件碼家族（Y）、學籍／考試／員編（S、Sn）、Account／Login 欄頭（Ac）、整欄 OCR 亂碼（Wc）、
//    帳號和其他字同框（Um）、付款碼（Pc）、門禁卡 UID 欄（Cu）、訪客證（Vb）、句中的「密碼重設為」（Sr）。
//    QA 第七輪 mislabel 頁（tests/privacy-egress/e2e/mislabel-layout.mjs 第 1 頁）的形式都放進來：同框、左邊分開的框、冒號黏字、合成一框、欄頭。
// 2. 不可以遮（調規則時在 tune 集看到的誤遮，以及 PM 指定要量的 Account balance／type）：單獨的 4 碼數字、單獨的弱戶別形狀、
//    Unit price、Account balance、Account type、動作欄的 LOGIN／VIEW_PII、OCR 錯字 5ecurity、程式碼、課程代碼、只有標點的格子。
// 3. 每一條都可以單獨關掉：關掉後代表性的例子不再遮。

let n = 0;
const bx = (text: string, x: number, y: number, fontPx = 14): TextBox => ({
  id: `r7-${n++}`,
  text,
  rect: { x, y, w: Math.max(12, [...text].reduce((a, c) => a + (c.charCodeAt(0) > 255 ? fontPx : fontPx * 0.58), 0)), h: Math.round(fontPx * 1.3) },
  confidence: 0.9,
  fontPx,
});
const ctx = { frameWidth: 1440, frameHeight: 900, dpiScale: 1 };
const actionOf = (boxes: TextBox[], text: string): string => {
  const t = boxes.find((b) => b.text === text);
  if (!t) throw new Error(`no box ${text}`);
  return explain(boxes, ctx).decisions.find((d) => d.boxId === t.id)?.action ?? 'none';
};
/** 一張表：欄頭列＋每列的格子（欄 x 位置固定），列高 28。 */
const table = (headers: string[], rows: string[][], xs: number[], y0 = 80, dy = 28): TextBox[] => [
  ...headers.map((h, k) => bx(h, xs[k] as number, y0)),
  ...rows.flatMap((r, j) => r.map((v, k) => bx(v, xs[k] as number, y0 + dy * (j + 1)))),
];
const page = (...boxes: TextBox[]): TextBox[] => [bx('住戶管理系統', 40, 20, 18), ...boxes];

describe('第七輪 R、Rn：社區住戶的棟樓戶別（v3.4 第 1 條）', () => {
  it.each(['戶號 B-12F-3', '戶別:A棟12F-3', '戶別A棟12F-3已繳', '棟別樓層 D棟7F-1', '住戶 C-03F-12', '戶號：B-12F-3 管理費', 'Unit 12F-3'])('同框：%s', (t) => {
    expect(actionOf(page(bx(t, 40, 80)), t)).toBe('mask');
  });
  it('左邊分開的標籤', () => {
    const p = page(bx('戶別', 40, 80), bx('A棟12F-3', 120, 80));
    expect(actionOf(p, 'A棟12F-3')).toBe('mask');
  });
  it('欄頭「戶別」下的一欄（含 OCR 的「楝」與弱形狀）', () => {
    const p = page(...table(['姓名', '戶別', '狀態'], [['王小明', 'B-12F-3', '已繳'], ['陳美玲', 'A楝12F-3', '未繳'], ['林志豪', '12F-3', '已繳'], ['張家豪', 'C1105', '已繳']], [40, 200, 360]));
    for (const v of ['B-12F-3', 'A楝12F-3', '12F-3', 'C1105']) expect(actionOf(p, v)).toBe('mask');
    expect(actionOf(p, '已繳')).toBe('keep');
  });
  it.each(['B-11F-3', 'E棟12F-1', 'C-06F-6 燈管閃爍', '通知 D-04F-6 住戶：明日停水'])('明確的戶別形狀：%s', (t) => {
    expect(actionOf(page(bx(t, 40, 80)), t)).toBe('mask');
  });
  it.each(['19F-1 蔡小姐', 'B2-2 謝伯伯', 'A1105 許涵均'])('弱形狀＋人名同框：%s', (t) => {
    expect(actionOf(page(bx(t, 40, 80)), t)).toBe('mask');
  });
  it('同一欄已經有遮住的戶別：弱形狀也遮', () => {
    const p = page(...table(['健身房'], [['E-10F-1 許佳品'], ['A4-2'], ['B-03F-2'], ['12F-4']], [40]));
    for (const v of ['A4-2', '12F-4']) expect(actionOf(p, v)).toBe('mask');
  });
  it.each(['A4-2', '12F-3', 'C1105'])('單獨的弱形狀（座位、教室、樓層）不遮：%s', (t) => {
    expect(actionOf([bx('座位表', 40, 20, 18), bx(t, 40, 80)], t)).toBe('keep');
  });
  it('Unit price、Units 欄頭不是戶別標籤', () => {
    const p = [bx('Order items', 40, 20, 18), ...table(['Item', 'Unit price', 'Units'], [['Cable A4-2', '120', '3'], ['Hub B2-1', '450', '1']], [40, 240, 400])];
    for (const v of ['Cable A4-2', 'Hub B2-1', '120', '3']) expect(actionOf(p, v)).toBe('keep');
  });
});

describe('第七輪 Y：取件碼家族（v3.4 第 3 條）', () => {
  it.each(['接送碼 4821', '接送碼:0397', '接送碼4821 已核對', '已核對，接送碼 6075', '取書碼 7731', 'Pickup code: 5521'])('同框或句中：%s', (t) => {
    expect(actionOf([bx('今日接送', 40, 20, 18), bx(t, 40, 80)], t)).toBe('mask');
  });
  it('左邊分開的標籤', () => {
    const p = [bx('今日接送', 40, 20, 18), bx('接送碼', 40, 80), bx('7150', 120, 80)];
    expect(actionOf(p, '7150')).toBe('mask');
  });
  it('欄頭「接送碼」下的一欄：右鄰是另一個欄頭、有空格「—」、有 OCR 的 O397', () => {
    const p = [bx('今日接送', 40, 20, 18), ...table(['學生', '接送碼', '狀態'], [['王小明', '4821', '已接送'], ['陳美玲', '—', '等待中'], ['林志豪', 'O397', '已接送'], ['張家豪', '2604', '等待中']], [40, 200, 320])];
    for (const v of ['4821', 'O397', '2604']) expect(actionOf(p, v)).toBe('mask');
    for (const v of ['—', '已接送', '等待中']) expect(actionOf(p, v)).toBe('keep');
  });
  it('沒有標籤的單獨 4 碼數字不遮（PM 裁定）', () => {
    const p = [bx('今日接送', 40, 20, 18), bx('4821', 40, 80), bx('共 12 位', 40, 120)];
    expect(actionOf(p, '4821')).toBe('keep');
  });
  it('句子結尾的「取件碼」不是標籤：句中的人名照樣遮（第六輪就遮）', () => {
    const t = '李家柏 您好，您的包裹已放置於管理室，取件碼';
    expect(actionOf([bx('包裹通知', 40, 20, 18), bx(t, 40, 80), bx('736749。', 40, 104)], t)).toBe('mask');
  });
});

describe('第七輪 S、Sn：學籍、考試、員工編號', () => {
  it.each(['准考證 115023418', '准考證:115023418', '考生編號 A1123456', 'Staff # S07034'])('同框：%s', (t) => {
    expect(actionOf([bx('考場名單', 40, 20, 18), bx(t, 40, 80)], t)).toBe('mask');
  });
  it.each([['115A44578'], ['4115E5983'], ['B1O901234'], ['s7194987']])('學號形狀＋同列人名：%s', (v) => {
    const p = [bx('座位表', 40, 20, 18), bx(v, 40, 80), bx('王小明', 200, 80)];
    expect(actionOf(p, v)).toBe('mask');
  });
  it.each(['09:39:02  s1428750 switched tab (4)', '12:24:58  交卷 s7685127 score pending'])('時間開頭的事件紀錄裡的學生帳號：%s', (t) => {
    expect(actionOf([bx('Event log', 40, 20, 18), bx(t, 40, 80)], t)).toBe('mask');
  });
  it('對象欄：學號遮，課程代碼和第六輪一樣（被學號隔開時不遮）', () => {
    // 列距 40：避免 3d 的「換行拆開的號碼」把相鄰兩列接起來（那是第六輪就有的行為，不是這裡要測的）
    const p = [bx('Audit log', 40, 20, 18), ...table(['時間', '對象'], [['12/01 09:00', '4114E9560'], ['12/01 09:05', 'MA1102'], ['12/01 09:10', '4113C0340']], [40, 220], 80, 40)];
    expect(actionOf(p, '4114E9560')).toBe('mask');
    expect(actionOf(p, '4113C0340')).toBe('mask');
    expect(actionOf(p, 'MA1102')).toBe('keep');
  });
});

describe('第七輪 Ac、Wc、Um：英文帳號欄頭、整欄 OCR 亂碼、帳號和其他字同框（第六輪已知缺口第 1–3 項）', () => {
  it('Account 欄頭下的帳號（含點讀成逗號、網域帳號）', () => {
    const p = [bx('Users', 40, 20, 18), ...table(['Name', 'Account', 'Role'], [['Hank Lee', 'hank.lee', 'Admin'], ['Amy Lin', 's,liu88', 'Viewer'], ['Kevin Lee', 'CORP\\lee.k', 'Editor']], [40, 240, 440])];
    for (const v of ['hank.lee', 's,liu88', 'CORP\\lee.k']) expect(actionOf(p, v)).toBe('mask');
    for (const v of ['Admin', 'Viewer']) expect(actionOf(p, v)).toBe('keep');
  });
  it.each(['Account wang_yt Admin', 'Accountwang_ytAdmin'])('合成一框：%s', (t) => {
    expect(actionOf([bx('Users', 40, 20, 18), bx(t, 40, 80)], t)).toBe('mask');
  });
  it('整欄的帳號都被 OCR 讀錯（點讀成空白）', () => {
    const p = [bx('Users', 40, 20, 18), ...table(['Username', 'Dept'], [['tsai jh', 'Sales'], ['wang yt', 'IT'], ['lee k', 'R&D'], ['chen mx', 'Finance']], [40, 240])];
    for (const v of ['tsai jh', 'wang yt', 'lee k', 'chen mx']) expect(actionOf(p, v)).toBe('mask');
  });
  it('帳號欄右邊有數字欄（資料列被誤判成表頭列）：下面幾列的 OCR 錯帳號照樣遮', () => {
    const rows = ['hank,lee', 'lin_amy', 'chen,mx', 's,liu88', 'tsai,jh', 'yu_chen', 'j,huang02'].map((a, j) => [a, ['Sales', 'IT', 'R&D'][j % 3] as string, `41091234${j}`, `${4821 + j}`]);
    const p = [bx('Users', 40, 20, 18), ...table(['Account', 'Dept', '學號', '接送碼'], rows, [40, 300, 520, 760])];
    for (const v of ['s,liu88', 'j,huang02']) expect(actionOf(p, v)).toBe('mask');
  });
  it.each(['wang_yt 交換器', '備註 tsai.jh'])('帳號和其他字同框（非金額框）：%s', (t) => {
    expect(actionOf([bx('Notes', 40, 20, 18), bx(t, 40, 80)], t)).toBe('mask');
  });
  it('Account balance、Account type 不是帳號欄頭（PM 指定要量）', () => {
    const p = [bx('My accounts', 40, 20, 18), ...table(['Account type', 'Account balance', 'Status'], [['Savings', 'Available', 'Active'], ['Checking', 'Pending', 'Frozen']], [40, 260, 500])];
    for (const v of ['Savings', 'Checking', 'Available', 'Pending', 'Active']) expect(actionOf(p, v)).toBe('keep');
  });
  it('Account 欄頭下的一般英文字、設定頁的 Account 選單不遮', () => {
    const p = [bx('Settings', 40, 20, 18), bx('Account', 40, 80), bx('Security', 40, 108), bx('Notifications', 40, 136), bx('Account 5ecurity', 300, 80)];
    for (const v of ['Security', 'Notifications', 'Account 5ecurity']) expect(actionOf(p, v)).toBe('keep');
  });
  it('動作欄的 LOGIN 不是欄頭：底下的 VIEW_PII 不遮', () => {
    const p = [bx('Admin audit', 40, 20, 18), ...table(['時間', '動作'], [['14:11', 'LOGIN'], ['14:12', 'VIEW_PII'], ['14:13', 'EXPORT']], [40, 220])];
    expect(actionOf(p, 'VIEW_PII')).toBe('keep');
  });
  it.each(['await queue.fIush();', 'Labor inspection已於 8 小時內通報', 'Separation certificate已開立'])('程式碼、黏字的英文句子不是帳號：%s', (t) => {
    expect(actionOf([bx('Notes', 40, 20, 18), bx(t, 40, 80)], t)).toBe('keep');
  });
});

describe('第七輪 Pc、Cu、Vb、Sr', () => {
  it.each(['付款碼 2840 1234 5678', '銷帳編號 12345678901234'])('付款碼、銷帳編號（Pc）：%s', (t) => {
    expect(actionOf([bx('繳費', 40, 20, 18), bx(t, 40, 80)], t)).toBe('mask');
  });
  it('門禁卡 UID 欄（Cu）：只寫 Card 的欄頭', () => {
    const p = [bx('Access cards', 40, 20, 18), ...table(['Card', 'Type', 'Status'], [['3D:D0:6B:06', 'Resident', 'Active'], ['0498529AA8031E', 'Resident', 'Active'], ['V-5350', 'Visitor', 'Lost']], [40, 260, 420])];
    for (const v of ['3D:D0:6B:06', '0498529AA8031E', 'V-5350']) expect(actionOf(p, v)).toBe('mask');
    for (const v of ['Resident', 'Visitor', 'Active']) expect(actionOf(p, v)).toBe('keep');
  });
  it('Card 欄裡的卡別名稱不遮', () => {
    const p = [bx('Cards', 40, 20, 18), ...table(['Card', 'Fee'], [['Gold', 'Free'], ['Platinum', 'Waived']], [40, 260])];
    for (const v of ['Gold', 'Platinum']) expect(actionOf(p, v)).toBe('keep');
  });
  it('訪客證欄的 3 碼代號（Vb）', () => {
    const p = [bx('訪客登記', 40, 20, 18), ...table(['訪客證', '拜訪事由'], [['V-005', '送貨'], ['V-012', '看房'], ['V-031', '維修']], [40, 220])];
    for (const v of ['V-005', 'V-012', 'V-031']) expect(actionOf(p, v)).toBe('mask');
  });
  it.each(['交接：保險箱密碼重設 0150 (房 1404)', 'Handover: safe code reset to 7071 (Rm 20', 'PIN changed to 4821'])('句中的「密碼重設為」（Sr）：%s', (t) => {
    expect(actionOf([bx('交接事項', 40, 20, 18), bx(t, 40, 80)], t)).toBe('mask');
  });
  it('「密碼重設完成」沒有值，不遮', () => {
    expect(actionOf([bx('交接事項', 40, 20, 18), bx('密碼重設完成', 40, 80)], '密碼重設完成')).toBe('keep');
  });
});

describe('第七輪的每一條規則都可以單獨關掉', () => {
  const keys = ['R', 'Rn', 'Y', 'S', 'Sn', 'Ac', 'Wc', 'Um', 'Pc', 'Cu', 'Vb', 'Sr'] as const;
  const saved = Object.fromEntries(keys.map((k) => [k, NO_LABEL_RULES[k]]));
  afterEach(() => { for (const k of keys) NO_LABEL_RULES[k] = saved[k] as boolean; });
  const cases: Array<[typeof keys[number], () => TextBox[], string]> = [
    ['R', () => page(bx('B-11F-3', 40, 80)), 'B-11F-3'],
    ['Rn', () => page(...table(['健身房'], [['E-10F-1 許佳品'], ['A4-2'], ['B-03F-2']], [40], 80, 40)), 'A4-2'],
    ['Y', () => [bx('今日接送', 40, 20, 18), bx('接送碼 4821', 40, 80)], '接送碼 4821'],
    ['S', () => [bx('考場名單', 40, 20, 18), bx('准考證 115023418', 40, 80)], '准考證 115023418'],
    ['Sn', () => [bx('座位表', 40, 20, 18), bx('115A44578', 40, 80), bx('王小明', 200, 80)], '115A44578'],
    ['Ac', () => [bx('Users', 40, 20, 18), ...table(['Name', 'Account'], [['Hank Lee', 'hank.lee'], ['Sam Liu', 's,liu88'], ['Amy Lin', 'k,wu77']], [40, 240])], 'k,wu77'], // 第八輪 Qi 單獨就會遮 s,liu88，所以改看 k,wu77
    ['Wc', () => [bx('Users', 40, 20, 18), ...table(['Username', 'Dept'], [['tsai jh', 'Sales'], ['wang yt', 'IT'], ['lee k', 'R&D']], [40, 240])], 'wang yt'],
    ['Um', () => [bx('Notes', 40, 20, 18), bx('wang_yt 交換器', 40, 80)], 'wang_yt 交換器'],
    ['Pc', () => [bx('繳費', 40, 20, 18), bx('支付碼 7730 2291', 40, 80)], '支付碼 7730 2291'],
    ['Cu', () => [bx('Access cards', 40, 20, 18), ...table(['Card', 'Type'], [['3D:D0:6B:06', 'Resident'], ['4F:08:48:0E', 'Resident']], [40, 260])], '3D:D0:6B:06'],
    ['Vb', () => [bx('訪客登記', 40, 20, 18), ...table(['訪客證', '拜訪事由'], [['V-005', '送貨'], ['V-012', '看房']], [40, 220])], 'V-012'],
    ['Sr', () => [bx('交接事項', 40, 20, 18), bx('交接：保險箱密碼重設 0150 (房 1404)', 40, 80)], '交接：保險箱密碼重設 0150 (房 1404)'],
  ];
  it.each(cases)('%s：開著遮、關掉不遮', (k, mk, t) => {
    expect(actionOf(mk(), t)).toBe('mask');
    NO_LABEL_RULES[k] = false;
    expect(actionOf(mk(), t)).toBe('keep');
  });
});
