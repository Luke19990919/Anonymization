// v1.8a P0（PM 12-19，QA 盲測第 31 頁：報稅表單「申報人姓名」「配偶姓名」輸入框裡的中文名字，v1.7c.1 由 NAME_PATTERN 遮，v1.8a 放掉）。
// 使用者：輸入框的內容一律遮。inputRects 能分辨以前，欄位的值、填寫頁上的人名、姓名類標籤旁的人名照 v1.7a.1 遮（fail-closed）；框外的人名照舊放行。
// 依 PM 描述的版型自己做的合成頁（沒有讀盲測頁）；名字、身分證號都是虛構的。
import { describe, expect, it } from 'vitest';
import { applyScopeV1, explain, regionOf, scopeFilterCandidates, type Candidate, type TextBox } from '../src/index.js';

const CTX = { frameWidth: 1786, frameHeight: 1161 };
const H = 18;
const cw = (t: string): number => Math.max(H, Math.round([...t].reduce((s, c) => s + (/[\u0000-\u00ff]/.test(c) ? 0.55 * H : H), 0)));
const T = (id: string, text: string, x: number, y: number, h = H, confidence = 0.97): TextBox => ({ id, text, confidence, fontPx: h, rect: { x, y, w: cw(text) * (h / H), h } });
const U = (id: string, x: number, y: number, w = H, h = H): TextBox => ({ id, text: '', confidence: 0, fontPx: h, rect: { x, y, w, h } });
const run = (boxes: TextBox[]) => {
  const { decisions, page } = explain(boxes, CTX);
  return { decisions, page, scope: applyScopeV1(boxes, decisions, page, CTX) };
};
const masked = (s: ReturnType<typeof applyScopeV1>) => new Set(s.candidates.map((c) => c.boxId));

/** 報稅表單（標籤在左、值在右的輸入框；另一版標籤在上）。 */
function taxForm(stacked = false): TextBox[] {
  const row = (i: number) => 200 + i * 56;
  const lab = (id: string, t: string, i: number) => T(id, t, 80, row(i));
  const val = (id: string, t: string, i: number) => (stacked ? T(id, t, 92, row(i) + 26) : T(id, t, 300, row(i)));
  return [
    T('title', '綜合所得稅結算申報書', 80, 80, 28),
    T('sub', '請確認以下申報資料', 80, 130),
    lab('l_self', '申報人姓名', 0), val('v_self', '周子晴', 0),
    lab('l_id', '身分證統一編號', 1), val('v_id', 'A123456789', 1),
    lab('l_sp', '配偶姓名', 2), val('v_sp', '陳柏宇', 2),
    lab('l_sp_id', '配偶身分證統一編號', 3), val('v_sp_id', 'B234567890', 3),
    lab('l_phone', '聯絡電話', 4), val('v_phone', '0912-345-678', 4),
    lab('l_addr', '戶籍地址', 5), val('v_addr', '臺北市中正區公園路 21 號 5 樓', 5),
    T('btn_prev', '上一步', 300, row(7)), T('btn_next', '下一步', 420, row(7)),
  ];
}

describe('v1.8a P0：輸入框裡的人名照 v1.7a.1 遮', () => {
  for (const stacked of [false, true]) {
    it(`報稅表單（標籤${stacked ? '在上' : '在左'}）：「申報人姓名」「配偶姓名」的值照遮，身分證、電話、地址照遮，標籤和按鈕不遮`, () => {
      const boxes = taxForm(stacked);
      const { scope } = run(boxes);
      const m = masked(scope);
      for (const id of ['v_self', 'v_sp', 'v_id', 'v_sp_id', 'v_phone']) expect(m.has(id), id).toBe(true);
      for (const id of ['l_self', 'l_sp', 'l_id', 'btn_prev', 'btn_next', 'title']) expect(m.has(id), id).toBe(false);
      expect(scope.released.some((r) => r.boxId === 'v_self' || r.boxId === 'v_sp')).toBe(false);
    });
  }

  it('填寫頁上職稱標籤旁的人名照遮（v1.8a.1，PM 12-19 r2：填寫頁整頁是輸入區域）；同樣的列在展示頁放行', () => {
    // 報稅表單多一列「負責人」（例如扣繳單位的負責人欄）：規則遮了值的話，填寫頁上照遮
    const form = [...taxForm(), T('l_boss', '負責人', 80, 200 + 6 * 56), T('v_boss', '黃志明', 300, 200 + 6 * 56)];
    const f = run(form);
    expect(f.scope.piiFormPage).toBe(true);
    const ruleMasked = f.decisions.find((d) => d.boxId === 'v_boss')?.action === 'mask';
    expect(ruleMasked).toBe(true);
    expect(masked(f.scope).has('v_boss')).toBe(true);
    // 同樣的「負責人 黃志明」在門市資訊的展示頁：放行（第 11 頁型）
    const shop = [T('title', '門市資訊', 80, 80, 28), T('l_boss', '負責人', 80, 200), T('v_boss', '黃志明', 300, 200), T('l_hours', '營業時間', 80, 256), T('v_hours', '週一至週五', 300, 256)];
    const s = run(shop);
    expect(s.scope.piiFormPage).toBeUndefined();
    if (s.decisions.find((d) => d.boxId === 'v_boss')?.action === 'mask') expect(masked(s.scope).has('v_boss')).toBe(false);
  });

  it('姓名欄裡讀不出字的框照遮（姓名欄的區域留在 regions 裡）', () => {
    const u = U('u_self', 300, 200, 90, H);
    const boxes = taxForm().map((b) => (b.id === 'v_self' ? u : b));
    const { scope } = run(boxes);
    expect(regionOf(u, scope.regions)).not.toBe(null);
  });

  it('展示頁的「姓名：王小明」型（欄位的值）照遮（PM：寧可在個人資料展示頁多遮）', () => {
    const boxes = [T('title', '個人資料', 80, 80, 28), T('l_n', '姓名', 80, 200), T('v_n', '王小明', 240, 200), T('l_m', '會員等級', 80, 256), T('v_m', '金卡', 240, 256)];
    const { scope } = run(boxes);
    expect(masked(scope).has('v_n')).toBe(true);
  });

  it('框外的人名照舊放行：問候語（NAME_EMBEDDED，填寫頁上也一樣）、沒有標籤的清單人名', () => {
    const greet = T('greet', '王小明您好', 1200, 40);
    const { scope } = run([...taxForm(), greet]);
    expect(masked(scope).has('greet')).toBe(false);
    const list = [T('title', '最近聯絡', 80, 80, 28), T('n1', '周子晴', 80, 200), T('n2', '陳柏宇', 80, 256), T('n3', '林雅婷', 80, 312)];
    const r = run(list).scope;
    for (const id of ['n1', 'n2', 'n3']) expect(masked(r).has(id), id).toBe(false);
  });

  it('姓名類標籤旁（偵測不到欄位的版型）：左邊同一列或正上方緊鄰「申報人」「持卡人」「收件人」的人名照遮；離得遠的不算', () => {
    const boxes = [T('title', '寄件資料', 80, 80, 28), T('l_to', '收件人', 80, 200), T('v_to', '周子晴', 200, 200), T('l_card', '持卡人', 600, 300), T('v_card', '陳柏宇', 600, 326), T('far', '林雅婷', 1400, 700)];
    const { decisions, scope } = run(boxes);
    const m = masked(scope);
    for (const id of ['v_to', 'v_card']) if (decisions.find((d) => d.boxId === id)?.action === 'mask') expect(m.has(id), id).toBe(true);
    expect(m.has('far')).toBe(false);
  });

  it('web 行片段（scopeFilterCandidates）：填寫頁上整框的人名照遮；非填寫頁、框外的照放', () => {
    const boxes = taxForm();
    const { scope } = run(boxes);
    const extra = T('x', '林雅婷', 900, 700);
    const all = [...boxes, extra];
    const cands: Candidate[] = [{ boxId: 'x', category: 'personal_info', reason: 'NAME_PATTERN', confidence: 1 }];
    expect(scopeFilterCandidates(cands, all, scope).kept.map((c) => c.boxId)).toEqual(scope.piiFormPage ? ['x'] : []);
    const { piiFormPage: _form, ...notForm } = scope;
    expect(scopeFilterCandidates(cands, all, notForm).kept.map((c) => c.boxId)).toEqual([]);
  });
});

describe('v1.8a r2（PM 12-19，QA s2）：名字的判準', () => {
  /** v1.7a.1 有遮的框，r2 也要遮（mask→keep = 0）；放行的回傳 false。 */
  const check = (boxes: TextBox[], ids: string[]) => {
    const { decisions, scope } = run(boxes);
    const m = masked(scope);
    return ids.map((id) => ({ id, rule: decisions.find((d) => d.boxId === id)?.action === 'mask', masked: m.has(id) }));
  };

  it('第 4 頁（mislabel）型：標籤和名字黏在同一框（中文、英文）照遮', () => {
    const cells = ['姓名 王小明', '姓名林美華', '收件人陳大文', '聯絡人王小明', 'Name John Smith', 'Name Mary Lee', '姓名陈冠宇', '收件人：陳家豪'];
    const boxes = [T('title', '名單整理', 80, 80, 28), ...cells.map((t, i) => T(`c${i}`, t, 80 + (i % 2) * 500, 200 + Math.floor(i / 2) * 60))];
    const r = check(boxes, cells.map((_, i) => `c${i}`));
    expect(r.filter((x) => x.rule).length).toBeGreaterThanOrEqual(6);
    for (const x of r) if (x.rule) expect(x.masked, x.id).toBe(true);
  });

  it('英文欄位標籤（分開的框）：Full name、Recipient、Cardholder、Account name、Contact 旁的名字照遮', () => {
    const rows: Array<[string, string]> = [['Full name', 'Mary Lee'], ['Recipient', 'John Smith'], ['Cardholder', '陳大文'], ['Account name', '林美華'], ['Contact', '王小明']];
    const boxes = [T('title', 'Order details', 80, 80, 28), ...rows.flatMap(([l, v], i) => [T(`l${i}`, l, 80, 200 + i * 56), T(`v${i}`, v, 320, 200 + i * 56)])];
    const r = check(boxes, rows.map((_, i) => `v${i}`));
    for (const x of r) if (x.rule) expect(x.masked, x.id).toBe(true);
  });

  it('職稱或角色標籤（第 11 頁型）：「負責人：王淑芬」「承辦人 黃志明」「師傅」「主管」是展示，放行', () => {
    const boxes = [T('title', '門市資訊', 80, 80, 28), T('g1', '負責人：王淑芬', 80, 200), T('l2', '承辦人', 80, 260), T('v2', '黃志明', 200, 260), T('l3', '師傅', 80, 320), T('v3', '陳柏宇', 200, 320), T('l4', '主管', 80, 380), T('v4', '林雅婷', 200, 380)];
    const r = check(boxes, ['g1', 'v2', 'v3', 'v4']);
    for (const x of r) expect(x.masked, x.id).toBe(false);
  });

  it('紀錄、稽核欄位的行為者（審核人、核准人、建立者、修改者）照遮（PM 12-19 r2）', () => {
    const boxes = [T('title', '簽核紀錄', 80, 80, 28), T('l1', '審核人', 80, 200), T('v1', '黃志明', 200, 200), T('g2', '核准人：王淑芬', 80, 260), T('l3', '建立者', 80, 320), T('v3', '陳柏宇', 200, 320)];
    const r = check(boxes, ['v1', 'g2', 'v3']);
    expect(r.some((x) => x.rule)).toBe(true);
    for (const x of r) if (x.rule) expect(x.masked, x.id).toBe(true);
  });

  it('契約當事人欄（承租人、出租人、立約人、借款人、保證人、買方、賣方、要保人、被保險人、受益人）照遮；同頁的職稱照舊放行（v1.8a.1，PM 12-19）', () => {
    const parties = ['承租人', '出租人', '立約人', '借款人', '保證人', '買方', '賣方', '要保人', '被保險人', '受益人'];
    const pool = ['陳冠宇', '林雅婷', '黃志明', '周子晴', '王淑芬', '陳柏宇', '張嘉玲', '吳承翰', '劉怡君', '蔡宗翰'];
    // 黏字（「承租人：陳冠宇」，第 11 頁型）和分開的框各一版
    const glued = [T('title', '租賃契約摘要', 80, 60, 28), ...parties.map((p, i) => T(`g${i}`, `${p}：${pool[i]}`, 80 + (i % 2) * 520, 140 + Math.floor(i / 2) * 56)), T('role', '承辦人：吳奕辰', 80, 460)];
    const g = check(glued, [...parties.map((_, i) => `g${i}`), 'role']);
    // 黏字版要不要遮由規則（src/policy）決定：12-30 的規則只遮承租人、要保人、被保險人、受益人四個（出租人、立約人、借款人、
    // 保證人、買方、賣方的黏字沒有命中，已回報 PM／AI 科學家）。範圍層只保證「規則遮的不放行」
    expect(g.filter((x) => x.rule && x.id !== 'role').length).toBeGreaterThanOrEqual(1);
    for (const x of g) if (x.rule && x.id !== 'role') expect(x.masked, x.id).toBe(true);
    const role = g.find((x) => x.id === 'role');
    if (role?.rule) expect(role.masked).toBe(false);
    const split = [T('title', '借款契約摘要', 80, 60, 28), ...parties.flatMap((p, i) => [T(`l${i}`, p, 80, 140 + i * 50), T(`v${i}`, pool[i] as string, 260, 140 + i * 50)])];
    const s = check(split, parties.map((_, i) => `v${i}`));
    expect(s.filter((x) => x.rule).length).toBeGreaterThanOrEqual(5);
    for (const x of s) if (x.rule) expect(x.masked, x.id).toBe(true);
  });

  /** Windows 通知（第 45 頁 stack、第 46 頁 reply 的版型）：app 標頭、「…」、關閉鈕 X，下面寄件人、標題、內文。 */
  const toast = (y: number, app: string, sender: string, lines: string[], id: string): TextBox[] => [
    T(`${id}_app`, app, 1581, y, 17), T(`${id}_menu`, '…', 1850, y + 3, 10), T(`${id}_x`, 'X', 1874, y - 5, 18),
    T(`${id}_from`, sender, 1616, y + 26, 22), ...lines.map((t, i) => T(`${id}_l${i}`, t, 1616, y + 50 + i * 22, 20)),
  ];
  it('Windows 通知區塊裡的寄件人名字照遮（第 45、46 頁：v1.7c.1 有遮）；不新增遮罩', () => {
    const boxes = [
      ...toast(587, 'FabrikamMail', '陳柏翰', ['週末聚餐地點確認', '晚上七點見，記得帶發票'], 'a'),
      ...toast(645, 'ContosoChat', '王怡婷', ['行銷企劃群組', '下午三點前回覆就好'], 'b').map((b) => ({ ...b, rect: { ...b.rect, y: b.rect.y + 300 } })),
    ];
    const { decisions, scope } = run(boxes);
    const ruleMasked = new Set(decisions.filter((d) => d.action === 'mask').map((d) => d.boxId));
    for (const id of ['a_from', 'b_from']) if (ruleMasked.has(id)) expect(masked(scope).has(id), id).toBe(true);
    for (const c of scope.candidates) expect(ruleMasked.has(c.boxId) || c.reason.startsWith('SCOPE_'), c.boxId).toBe(true);
  });
  it('沒有關閉鈕的清單（不是通知）：名字照舊放行', () => {
    const boxes = [T('title', '成員', 80, 80, 28), T('app', 'FabrikamMail', 1581, 587, 17), T('from', '陳柏翰', 1616, 613, 22), T('l0', '週末聚餐地點確認', 1616, 637, 20)];
    const { decisions, scope } = run(boxes);
    if (decisions.find((d) => d.boxId === 'from')?.action === 'mask') expect(masked(scope).has('from')).toBe(false);
  });
});

describe('v1.8a r2（QA 第 16 頁）：帳號設定頁不能變成通知卡片', () => {
  /** 合成的帳號設定頁：左側選單（含「通知」）、中間的表單、右側的「最近登入」清單。 */
  const settingsPage = (): TextBox[] => {
    const side = ['個人資料', '隱私權', '通知', '付款方式', '登入紀錄', '已連結的服務'];
    const form: Array<[string, string]> = [['顯示名稱', 'Brightfern'], ['國籍', '中華民國（臺灣）'], ['會員等級', '金卡會員'], ['註冊日期', '2021年3月4日'], ['介面語言', '繁體中文']];
    const logins: Array<[string, string]> = [['MacBook · Chrome', '台北市·今天14:32'], ['iPhone · App', '新北市·昨天22:10'], ['Windows · Edge', '台中市·12月14日'], ['iPad · Safari', '高雄市·12月9日']];
    return [
      T('title', '帳戶設定', 20, 20, 34),
      ...side.map((t, i) => T(`s${i}`, t, 26, 80 + i * 44, 28)),
      ...form.flatMap(([l, v], i) => [T(`l${i}`, l, 334, 220 + i * 60, 28), T(`v${i}`, v, 512, 220 + i * 60, 28)]),
      T('save', '儲存變更', 355, 540, 28),
      T('recent', '最近登入', 1314, 82, 28),
      ...logins.flatMap(([a, b], i) => [T(`d${i}`, a, 1330, 136 + i * 64, 26), T(`t${i}`, b, 1331, 160 + i * 64, 26)]),
    ];
  };
  it('左側選單的「通知」不是面板標題、登入紀錄清單不是卡片：沒有通知卡片，不新增遮罩', () => {
    const boxes = settingsPage();
    const { decisions, scope } = run(boxes);
    expect(scope.notifCards.filter((k) => !k.id.startsWith('login-pw'))).toEqual([]);
    const ruleMasked = new Set(decisions.filter((d) => d.action === 'mask').map((d) => d.boxId));
    for (const c of scope.candidates) expect(ruleMasked.has(c.boxId) || c.reason.startsWith('SCOPE_'), c.boxId).toBe(true);
  });
  it('真的通知面板（標題在欄位最上面）照樣成立', () => {
    const boxes = [
      T('p', '通知', 1547, 22, 23), T('clr', '全部清除', 1836, 24, 21),
      T('a', 'Fabrikam Mail', 1573, 65, 17), T('ax', 'X', 1874, 62, 18), T('n', '陳柏翰', 1558, 99, 25), T('tm', '上午9:47', 1825, 100, 24),
      T('s', '週末聚餐地點確認', 1559, 122, 23), T('b', '晚上七點見，記得帶發票', 1561, 146, 20),
    ];
    const { scope } = run(boxes);
    expect(scope.notifCards.filter((k) => !k.id.startsWith('login-pw')).length).toBeGreaterThan(0);
  });
});
