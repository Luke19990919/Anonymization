import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

/**
 * v8.2 Rl（NAME_ROLE_LABEL）：「角色｜名字」「角色：名字」同一框（AI 科學家 12-17：z11 頁首「櫃台｜名字」1001 個、冒號類 5,828 個敏感框，v8.1.2 規則全部不遮）。
 * 只加遮、整框、不給 span。名字形狀：中文 3 字（v8.1.2 的名字用字表）或複姓 4 字、英文「名 姓」；「By」只收中文名；2 字中文名不收。
 */
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));
let nid = 0;
const bx = (t: string, x: number, y: number, w: number, h: number, f = Math.round(h * 0.8), c = 0.95): TextBox => ({ id: `b${nid++}`, text: t, rect: { x, y, w, h }, confidence: c, fontPx: f });
const est = (t: string, f: number) => Math.min(600, Math.round(f * 0.62 * [...t].length * ([...t].some((ch) => ch > '\u2e80') ? 1.6 : 1)) + 8);
const ctx = (w = 1440, h = 900, k = 1) => ({ frameWidth: w * k, frameHeight: h * k, dpiScale: k });
const scale = (bs: TextBox[], k: number): TextBox[] => bs.map((b) => ({ ...b, id: `${b.id}@${k}`, rect: { x: b.rect.x * k, y: b.rect.y * k, w: b.rect.w * k, h: b.rect.h * k }, fontPx: (b.fontPx ?? 13) * k }));
const header = (t: string, k = 1) => scale([bx('岩究所 Crux Climb', 52, 19, 163, 18, 15), bx('分館: Xinyi ▾', 330, 21, 97, 16, 13), bx(t, 1250, 21, est(t, 13), 16, 13)], k);
const card = (t: string, k = 1) => scale([bx('今日排班', 200, 100, 80, 22, 16), bx(t, 200, 130, est(t, 14), 20, 14), bx('09:00–18:00', 200, 156, 90, 20, 14)], k);
const decOf = (bs: TextBox[], t: string, c = ctx()) => {
  const b = bs.find((x) => x.text === t)!;
  return explain(bs, c).decisions.find((d) => d.boxId === b.id)!;
};
/** 只加遮：Rl 關掉時遮的框，打開後理由和 span 都不變；回傳新遮的框文字。 */
const added = (bs: TextBox[], c = ctx()): string[] => {
  NO_LABEL_RULES.Rl = false;
  const off = explain(bs, c).decisions;
  NO_LABEL_RULES.Rl = true;
  const on = explain(bs, c).decisions;
  const out: string[] = [];
  for (const d of on) {
    const o = off.find((x) => x.boxId === d.boxId)!;
    if (o.action === 'mask') expect({ id: d.boxId, a: d.action, r: d.reason, s: d.span }).toEqual({ id: d.boxId, a: 'mask', r: o.reason, s: o.span });
    else if (d.action === 'mask') {
      expect(d.span, d.boxId).toBeUndefined();
      out.push(bs.find((b) => b.id === d.boxId)!.text);
    }
  }
  return out;
};

// AI 科學家的樣本（訓練集，生成器的假名；幾何原樣、同列的框一起；v8.1.2 全部 keep NO_RULE）
const SAMPLES: { w: number; h: number; t: string; r: number[]; f: number; c: number; row: [string, number, number, number, number][] }[] = [
  {"w": 1024, "h": 768, "t": "櫃台｜許宗品", "r": [834, 21, 78, 16], "f": 13, "c": 0.885, "row": [["岩究所 Crux Climbing", 52, 19, 163, 18], ["分館: Neihu ▾", 330, 21, 97, 16]]}, {"w": 1194, "h": 834, "t": "櫃台｜李冠均", "r": [1004, 21, 78, 16], "f": 13, "c": 0.844, "row": [["岩究所 Crux Climbing", 52, 19, 163, 18], ["分館: Xinyi ▾", 330, 21, 97, 16]]}, {"w": 834, "h": 1194, "t": "Desk｜張俊君", "r": [644, 21, 81, 16], "f": 13, "c": 0.925, "row": [["Kinetic Lab 動能實驗室", 52, 19, 176, 18], ["Branch: 新店館 ▾", 330, 21, 118, 16]]}, {"w": 1366, "h": 768, "t": "Desk｜周宇柏", "r": [1176, 21, 81, 16], "f": 13, "c": 0.944, "row": [["Pulse Fit 脈動健身", 52, 19, 144, 18], ["分館: 左營館 ▾", 330, 21, 100, 16]]}, {"w": 1440, "h": 900, "t": "師傅：蔡志明", "r": [241, 143, 72, 14], "f": 12, "c": 0.852, "row": [["Fees", 44, 146, 29, 16], ["By: 洪妤", 541, 145, 51, 14], ["By: 曾先生", 841, 145, 63, 14], ["安心消防設備", 1141, 143, 72, 14]]}, {"w": 1440, "h": 900, "t": "師傅：陳翰俊", "r": [241, 575, 72, 14], "f": 12, "c": 0.853, "row": [["12/09", 541, 573, 31, 13], ["4,300 元", 753, 573, 52, 14], ["大成電梯", 841, 575, 48, 14], ["12/05", 1141, 573, 31, 13], ["NT$7,300", 1351, 573, 54, 14]]}, {"w": 1440, "h": 900, "t": "師傅：劉家芬", "r": [241, 668, 72, 14], "f": 12, "c": 0.895, "row": [["12/12", 541, 666, 31, 13], ["師傅：鄭明俊", 841, 668, 72, 14], ["師傅：吳豪", 1141, 668, 60, 14]]}, {"w": 1920, "h": 1080, "t": "面試：楊豪佳", "r": [356, 781, 72, 14], "f": 12, "c": 0.931, "row": [["15:00", 14, 777, 31, 13]]}, {"w": 1920, "h": 1080, "t": "Interview: Zoe Ellis", "r": [472, 408, 157, 17], "f": 14, "c": 0.892, "row": [["Henry Ward", 282, 410, 78, 17], ["Nov 10", 946, 411, 40, 14], ["www.example.net", 1026, 417, 101, 14]]}, {"w": 390, "h": 844, "t": "承租人：周翰翰", "r": [26, 144, 91, 16], "f": 13, "c": 0.931, "row": []}, {"w": 390, "h": 844, "t": "承租人：許詩宗", "r": [26, 548, 91, 16], "f": 13, "c": 0.946, "row": []}, {"w": 820, "h": 1180, "t": "承辦：鄭明柏", "r": [24, 1042, 84, 17], "f": 14, "c": 0.925, "row": [["E604443", 124, 1042, 55, 17], ["ext. 9703", 195, 1042, 71, 17]]}, {"w": 390, "h": 844, "t": "新訊息：鄭妤怡", "r": [20, 78, 105, 18], "f": 15, "c": 0.838, "row": []}
];

describe('v8.2 Rl：角色｜名字、角色：名字', () => {
  it('樣本：z11 頁首、z7 派工、面試、承租人、承辦，整框遮（NAME_ROLE_LABEL），只加遮', () => {
    for (const s of SAMPLES) {
      const bs = [...s.row.map(([t, x, y, w, h]) => bx(t, x, y, w, h)), bx(s.t, s.r[0]!, s.r[1]!, s.r[2]!, s.r[3]!, s.f, s.c)];
      const c = ctx(s.w, s.h);
      // 同列的其他「角色：名字」框（z7 派工看板的另一位師傅）也會一起遮
      const add = added(bs, c);
      expect(add, s.t).toContain(s.t);
      for (const a of add) expect(decOf(bs, a, c).reason, a).toBe('NAME_ROLE_LABEL');
      expect(decOf(bs, s.t, c).reason, s.t).toBe('NAME_ROLE_LABEL');
    }
  });
  it('旗標關掉時樣本不遮（基準）', () => {
    NO_LABEL_RULES.Rl = false;
    const s = SAMPLES[0]!;
    const bs = [...s.row.map(([t, x, y, w, h]) => bx(t, x, y, w, h)), bx(s.t, s.r[0]!, s.r[1]!, s.r[2]!, s.r[3]!, s.f, s.c)];
    expect(decOf(bs, s.t, ctx(s.w, s.h)).action).toBe('keep');
  });
  const seps = ['｜', '|', ' | ', ' ｜ ', '丨', '：', ': ', ':'];
  const pos = ['櫃台#林俊豪', 'Desk#黃雅萍', '師傅#周妤翰', '報修#陳美玲', '面試#李博文', 'Interview#Kevin Lin', 'Tech#Amy Chen', '承租人#許淑芬', '理賠專員#蔡宗翰', '指派給#吳振宇', 'Ship to#Oscar Lai', '櫃台#歐陽雅婷', '師傅#諸葛文翰', 'Renter#端木美玲', '承辦#皇甫志明'];
  it('分隔符號全形半形、有沒有空白都遮（頁首和卡片，1× 和 2×）', () => {
    for (const p of pos) for (const s of seps) for (const k of [1, 2]) for (const lay of [header, card]) {
      const t = p.replace('#', s);
      const bs = lay(t, k);
      const d = decOf(bs, t, ctx(1440, 900, k));
      expect({ t, k, a: d.action }).toEqual({ t, k, a: 'mask' });
      expect(d.span, t).toBeUndefined();
    }
  });
  it('By：只收中文名；英文名不由 Rl 遮（由既有的 NAME_EMBEDDED 處理）', () => {
    // 「By: 洪妤翰」既有的 LABEL_ADJ_NAME 已經遮（帶 span），Rl 不改它；全形冒號、沒有空白的才是新遮
    expect(decOf(header('By: 洪妤翰'), 'By: 洪妤翰').reason).toBe('LABEL_ADJ_NAME');
    for (const t of ['By：周妤翰', 'By:林俊豪']) expect({ t, add: added(header(t)) }).toEqual({ t, add: [t] });
    for (const t of ['By: Amy Chen', 'By: Grace Church', 'By: Victoria Park']) expect({ t, r: decOf(header(t), t).reason }).not.toEqual({ t, r: 'NAME_ROLE_LABEL' });
  });
  // PM 指定（狀態、位置、By 類）、AI 科學家建議（指派、空白、公司產品、資料裡的「文字｜文字」）、核心補的（2 字常用詞、地名、角色名單、麵包屑）
  const neg = [
    'Desk | Closed', 'Desk | Help', 'Desk | Open', 'Desk | Away', 'Desk | 1F', 'Front Desk | 2F', 'Front Desk | Lobby', 'Desk | Main Hall', 'Cashier | Shift A', 'Coach | Classes', 'Staff | Settings',
    'By: 2026-12-17', 'By:2026/12/17', 'By: system', 'By: Admin', 'By: Customer Service', 'Sort by: Name', 'Powered by: Stripe', 'Created by: 系統', 'Reported by: System',
    '師傅：待指派', '師傅：未派工', 'Tech: TBD', 'Tech: Unassigned', 'Tech: Help Desk', '承辦：系統', '承辦：自動', '揀貨員：待分配', '指派給：未指派', '核准人：自動核准', '交接人：待定',
    '承租人：（空白）', '報修：冷氣不冷', '報修：漏水', '報修：高樓層漏水', '面試：已完成', '面試：線上', '面試：週三下午', 'Interview: Round 2', 'Interview: Onsite', 'Signed: Yes', 'Signed by: Admin',
    'Company: MetroGoods Co., Ltd.', '會員：VIP', '會員：金卡', '會員：白金', '會員：一般會員', '教練：未指定', '教練：飛輪 RPM', '缺席：0', '缺席：3 人', 'Cc: 全體同仁', 'Cc: All Staff', 'Member: Gold', 'Ship to: Home',
    '編輯｜停用', 'Edit | Disable', 'Assessment｜PT 區', 'B 教室｜9/12', 'Room 305｜9/12', '系統｜昨天', '行動電話｜9:99', '迅鷹物流｜鷹眼營運平台',
    '櫃台｜早班', '櫃台｜暫停服務', '櫃台｜二樓', '櫃台｜關閉中', '櫃台｜林口店', '櫃台｜信義館', '櫃台｜高雄', '櫃台｜游泳池', '櫃台｜陳列區', '店長｜副店長', '首頁｜會員中心', '分館｜Xinyi', '分館｜信義',
    '櫃台｜王國', '櫃台｜丁香', '師傅：唐揚', '師傅：洪峰', '教練：魏晉', '會員：黃梅', '櫃台｜王明', '使用者｜方便性', '值班｜高峰期', '老師｜王牌級',
  ];
  it('負例（頁首和卡片，1× 和 2×）不新增遮罩', () => {
    for (const t of neg) for (const k of [1, 2]) for (const lay of [header, card]) expect({ t, k, add: added(lay(t, k), ctx(1440, 900, k)) }).toEqual({ t, k, add: [] });
  });
});

/**
 * v8.2 Rl v2（QA 12-17 第 11 頁，v8.1.2 staging 的真實 OCR；repo harness 81a8a61，兩次相同）：框不會被切開，但分隔符號會被改掉。
 * 全形直線讀成 ASCII「|」或整個不見（「櫃台鄭美玲」「值班夜班」），「櫃」讀成簡體「柜」；冒號都保留。下面是 rec 的原文和框的幾何（假資料）。
 */
const P11: [number, number, number, number, string, number, number][] = [
  [18, 8, 134, 34, '維修工單看板', 22.7, 1.0], [1454, 13, 83, 28, '值班夜班', 18.7, 0.999], [1674, 13, 96, 28, '值班|吳家豪', 18.7, 0.921], [633, 14, 97, 27, 'Sort by: Name', 18, 0.988],
  [853, 14, 78, 28, 'By;: system', 18.7, 0.908], [32, 86, 122, 31, '#1042冷氣不冷', 20.7, 0.945], [412, 86, 106, 31, '師傅：林建宏', 20.7, 0.997], [754, 88, 103, 28, '狀態：處理中', 18.7, 0.954],
  [1094, 88, 116, 27, 'Front Desk I 2F', 18, 0.93], [413, 142, 106, 31, '師傅：待指派', 20.7, 0.991], [753, 142, 90, 31, '類別網路', 20.7, 1.0], [32, 143, 122, 30, '#1043 網路斷線', 20, 0.966],
  [1094, 143, 133, 30, '負責單位：資訊組', 20, 0.972], [753, 198, 105, 31, '面試：已完成', 20.7, 0.988], [34, 200, 148, 27, '#1044新進人員面試', 18, 0.978], [414, 200, 103, 28, '面試：張雅婷', 18.7, 0.981],
  [1093, 199, 116, 30, '柜台3號窗口', 20, 0.895], [412, 255, 122, 30, '承租人：陳冠宇', 20, 0.979], [753, 255, 103, 31, 'Status: Open', 20.7, 0.958], [34, 258, 147, 24, '#1045套房租约到期', 16, 0.969],
  [752, 310, 107, 31, '櫃台鄭美玲', 20.7, 0.988], [32, 311, 137, 30, '#1046門禁卡補發', 20, 0.982], [413, 311, 120, 30, '負責人：王淑芬', 20, 0.961], [753, 366, 105, 31, '狀態：待簽核', 20.7, 0.986],
  [32, 367, 122, 30, '#1047公文會簽', 20, 0.98], [413, 367, 119, 30, '承辦人：黃志明', 20, 0.973], [754, 424, 83, 28, 'Tech: TBD', 18.7, 0.936], [35, 425, 182, 27, 'Ticket #1048 Printer jam', 18, 0.993],
  [414, 425, 115, 27, 'Tech: Kevin Lin', 18, 0.937], [754, 480, 111, 28, 'Status: Closed', 18.7, 0.981], [34, 481, 190, 27, 'Ticket #1049 VPN access', 18, 0.973], [414, 481, 152, 27, 'Assignee: Amy Chen', 18, 0.979],
];
const P11_POS = ['值班|吳家豪', '師傅：林建宏', '面試：張雅婷', '承租人：陳冠宇', '櫃台鄭美玲', '負責人：王淑芬', '承辦人：黃志明', 'Tech: Kevin Lin', 'Assignee: Amy Chen'];
const P11_NEG = ['值班夜班', 'Sort by: Name', 'By;: system', 'Front Desk I 2F', '師傅：待指派', '類別網路', '負責單位：資訊組', '面試：已完成', '柜台3號窗口', 'Status: Open', '狀態：待簽核', '狀態：處理中', 'Tech: TBD', 'Status: Closed'];

describe('v8.2 Rl v2：真實 OCR 改掉的分隔符號（ASCII 直線、直線不見、簡體「柜」）', () => {
  it('第 11 頁真實 OCR：9 個正例全遮，14 個負例都不遮；Rl 新遮的就是 v8.1.2 外露的 5 個（1× 和 2×）', () => {
    for (const k of [1, 2]) {
      const bs = scale(P11.map(([x, y, w, h, t, f, c]) => bx(t, x, y, w, h, f, c)), k);
      const c = ctx(1920, 1080, k);
      const dec = explain(bs, c).decisions;
      const act = (t: string) => dec.find((d) => d.boxId === bs.find((b) => b.text === t)!.id)!.action;
      for (const t of P11_POS) expect({ k, t, a: act(t) }).toEqual({ k, t, a: 'mask' });
      for (const t of P11_NEG) expect({ k, t, a: act(t) }).toEqual({ k, t, a: 'keep' });
      expect(added(bs, c).sort()).toEqual(['值班|吳家豪', '師傅：林建宏', '面試：張雅婷', '承租人：陳冠宇', '櫃台鄭美玲'].sort());
      expect(dec.filter((d) => d.action === 'mask').length, `k=${k}`).toBe(9);
    }
  });
  const posV2 = ['值班|吳家豪', '值班 | 吳家豪', '櫃台|林俊豪', '柜台｜林俊豪', '柜台|林俊豪', '柜台：周妤翰', '柜檯｜黃雅萍', '櫃台鄭美玲', '值班吳家豪', '櫃檯林俊豪', '值班 周妤翰', '柜台陳美玲', '櫃台歐陽雅婷', '值班諸葛文翰', '櫃台鄭美玲 ▾',
    // 無分隔放寬到全部中文角色詞（PM 12-17 裁定）：角色詞由長到短比對（收銀員、值班人員、副店長）
    '客服林俊豪', '主管周妤翰', '業務陳美玲', '店長黃雅萍', '會員諸葛文翰', '師傅林建宏', '新訊息許淑芬', '收銀員王志明', '值班人員吳家豪', '副店長蔡宗翰', '承租人陳冠宇', '面試張雅婷', '理賠專員蔡宗翰', '客服 林俊豪', '柜台黄雅怡',
    // v2b（QA 12-17 第 12 頁）：「主任」加進角色詞，「遠」加進名字用字
    '客服｜周雅琪', '主管｜蔡明哲', '業務｜許家瑋', '店長｜江美惠', '組長｜高志遠', '主任｜歐陽志明', '主任|歐陽志明', '組長|高志遠', '主任歐陽志明', '組長高志遠', '客服周雅琪', 'Desk｜林佩珊',
    // v2b：常見職稱（PM 裁定）
    '課長林俊豪', '處長：陳美玲', '副理｜黃雅萍', '襄理 周妤翰', '院長許淑芬', '校長：蔡宗翰', '導師｜吳振宇', '站長李博文', '廠長｜王志明', '秘書：林雅婷', '院長諸葛文翰'];
  it('ASCII 直線、簡體角色詞、沒有分隔（全部中文角色詞）都遮（頁首和卡片，1× 和 2×）', () => {
    for (const t of posV2) for (const k of [1, 2]) for (const lay of [header, card]) {
      const bs = lay(t, k);
      // 「值班 | 吳家豪」（直線前後有空白）既有的 NAME_PATTERN 已經遮，Rl 不改它；其餘都是 Rl 新遮
      const add = added(bs, ctx(1440, 900, k));
      const d = decOf(bs, t, ctx(1440, 900, k));
      expect({ t, k, a: d.action }).toEqual({ t, k, a: 'mask' });
      if (add.length > 0) expect({ t, k, add, r: d.reason }).toEqual({ t, k, add: [t], r: 'NAME_ROLE_LABEL' });
      else expect({ t, k, r: d.reason }).toEqual({ t, k, r: 'NAME_PATTERN' });
    }
  });
  // PM 12-17 指定的無分隔負例＋真實 OCR 第 11 頁的負例＋核心補的（2 字值、角色詞後面的常見 3 字詞、地名、店名）
  const negV2 = [
    '值班夜班', '櫃台服務', '師傅推薦', '面試通知', '值班主管', '承租人資料', '柜台3號窗口', '類別網路', '值班高峰期', '櫃台服務處', '值班護理師', '值班表', '值班人員', '值班醫師', '值班時間',
    '值班電話', '值班藥局', '值班負責人', '值班聯絡人', '值班管理員', '值班工程師', '值班查詢', '值班日誌', '櫃台人員', '櫃台結帳', '櫃台繳費', '櫃台取貨', '櫃台付款', '櫃台叫號', '櫃台營業時間',
    '櫃台號碼牌', '櫃台林口店', '櫃台信義店', '櫃台高雄站', '櫃台王牌級', '櫃台方便性', '櫃檯服務', '櫃檯結帳', '柜台服务', '柜台结帐', '櫃台 3 號窗口', '值班 夜班', '值班｜夜班', '櫃台｜3 號窗口', '值班｜主管',
    '店長推薦', '會員中心', '客服專線', '會員方案', '教練課程表',
    // 放寬到全部中文角色詞以後：PM 12-17 指定的負例，以及角色詞後面的常見詞、地名、店名、介面詞（3 字值的姓氏或名字用字對不上，或是地名結尾）
    '業務林口店', '主管會議室', '店長推薦款', '客服中心', '經理室', '承辦單位', '會員專區', '客服信箱', '業務部門', '業務專員', '主管核准', '主管簽核', '店員招募',
    '老師好', '講師介紹', '會計科目表', '會計師事務所', '司機大哥', '出納組長', '助理教授', '新郵件通知', '缺席人數', '家人群組', '簽名欄位', '使用者名稱', '使用者設定',
    '管理員權限', '服務人員招募', '收銀台', '收銀機', '理專推薦', '申請人資料', '負責人資訊', '通報人電話', '核准人簽章', '指派給我', '交接人員', '職務代理人設定', '經理推薦款',
    '護理師站', '藥師諮詢', '醫師門診表', '技師證照', '設計師作品集', '美容師推薦', '面試邀約信', '承辦人員', '經辦人員', '簽收人簽章', '揀貨員招募', '會員高雄店', '業務信義區',
    '店長林口站', '主管王牌級', '客服方便性', '會員黃金卡', '會員白金卡', '業務高峰期', '客服周年慶', '教練周課表', '店長許願池', '主管陳列區', '會員方案表', '客服林口區',
    '業務曾經是', '會員史上最', '師傅施工中', '經理向下滑', '會員紅色款', '主管關於此', '店長宋體字', '收銀員招募', '值班人員表', '副店長室', '會員中心頁', '業務員招募', '老師林森路', '店員温度計',
    // v2b：QA 第 12 頁的負例（三種寫法），以及「主任」開頭的介面詞
    '業務｜林口店', '主管｜會議室', '店長｜推薦款', '客服｜線上服務', '組長｜待定', '主任｜出差中', 'Desk｜Open', '業務｜高雄區', '業務|林口店', '主任|出差中', '業務林口店', '主任出差中', '組長待定', '客服線上服務', '業務高雄區',
    '主任委員', '主任辦公室', '主任秘書', '主任醫師', '主任林口店', '主任信箱', '主任室', '客服遠端協助', '業務遠東區', '店長永遠推薦',
    // v2b：常見職稱開頭的介面詞
    '課長室', '處長室', '院長室', '校長室', '站長室', '廠長室', '秘書處', '秘書長', '校長的話', '校長信箱', '院長介紹', '站長推薦', '廠長簽核', '導師時間', '導師輔導紀錄',
    '院長林口院', '站長高鐵站', '校長高中部', '處長辦公室', '課長代理人', '副理級以上', '襄理職缺', '秘書室公告', '導師班級表', '廠長高雄廠', '站長信義站', '校長：待聘', '院長｜出國中', '秘書｜代理中',
  ];
  it('負例：沒有分隔的 2 字值、常見詞、地名、店名、介面詞不新增遮罩（頁首和卡片，1× 和 2×）', () => {
    for (const t of negV2) for (const k of [1, 2]) for (const lay of [header, card]) expect({ t, k, add: added(lay(t, k), ctx(1440, 900, k)) }).toEqual({ t, k, add: [] });
  });
  it('Rln 關掉時沒有分隔的「櫃台鄭美玲」不遮，有分隔的照遮', () => {
    NO_LABEL_RULES.Rln = false;
    expect(added(header('櫃台鄭美玲'))).toEqual([]);
    expect(added(header('值班|吳家豪'))).toEqual(['值班|吳家豪']);
    expect(added(header('柜台｜林俊豪'))).toEqual(['柜台｜林俊豪']);
  });
});
