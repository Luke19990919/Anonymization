import { afterEach, describe, expect, it } from 'vitest';
import { explain, type TextBox } from '../src/index.js';
import { NO_LABEL_RULES } from '../src/policy/text.js';

// v1 規則批次（PM 12-18，AI 科學家）：修正 2（截斷 email 的 '<'）、Mz（MRZ 姓名行）、Fa（表單頁一般欄位的值：A1 標籤擴充＋A2 編輯型表單）、
// Cx（單框內容：問候語＋名字、Signed in as、同框卡片效期／CVV、遮過的金鑰、改密碼的句子、句中的個人編號、VIN）、
// Lfn（v1 B 項：整框英文全名，有動作按鈕的商店／媒體頁不套）。Fa、Cx、Lfn 都在 explain 最後才套，只把 keep 改成 mask。值都是合成的。

let n = 0;
const W = 1920, H = 1080;
const bx = (text: string, x: number, y: number, w?: number, h = 23): TextBox => ({
  id: `v1-${n++}`, text, rect: { x, y, w: w ?? Math.max(14, [...text].reduce((s, c) => s + (/[\u0000-ÿ]/.test(c) ? 8 : 15), 0)), h }, confidence: 0.97, fontPx: Math.round(h / 1.5),
});
const run = (bs: TextBox[]) => new Map(explain(bs, { frameWidth: W, frameHeight: H, dpiScale: 1 }).decisions.map((d) => [d.boxId, d]));
const sig = (bs: TextBox[], b: TextBox) => { const d = run(bs).get(b.id); return `${d?.action}:${d?.reason}`; };
const one = (t: string) => { const v = bx(t, 400, 300); return { v, bs: [v, bx('首頁', 100, 40)] }; };
type Flag = 'Mz' | 'Fa' | 'Cx' | 'Lfn';
const withOff = <T>(flags: Flag[], f: () => T): T => {
  const was = flags.map((k) => NO_LABEL_RULES[k]);
  for (const k of flags) NO_LABEL_RULES[k] = false;
  try { return f(); } finally { flags.forEach((k, i) => { NO_LABEL_RULES[k] = was[i] as boolean; }); }
};
/** 只加遮：關掉旗標時遮的框，打開後一定還是遮。 */
const addOnly = (flags: Flag[], bs: TextBox[]) => {
  const off = withOff(flags, () => run(bs)), on = run(bs);
  for (const b of bs) if (off.get(b.id)?.action === 'mask') expect(on.get(b.id)?.action, `${flags.join('+')} / ${b.text}`).toBe('mask');
};
const saved = { ...NO_LABEL_RULES };
afterEach(() => Object.assign(NO_LABEL_RULES, saved));

describe('修正 2：截斷 email 的 \'<\'', () => {
  it('速度、重量這類「<數字」不當成 email', () => {
    for (const t of ['Speeding <20', '<5kg', 'Limit <60km']) { const { v, bs } = one(t); expect(sig(bs, v), t).not.toBe('mask:EMAIL_PATTERN'); }
  });
  it('真的截斷 email 照遮', () => {
    for (const t of ['<jason.tsai@exam…', 'Grace Reyes <greyes@exa…', '<pwang80…']) { const { v, bs } = one(t); expect(sig(bs, v), t).toBe('mask:EMAIL_PATTERN'); }
  });
});

describe('Mz：MRZ 姓名行（ID_FOREIGN_FORMAT）', () => {
  const POS = ['P<TWNCHEN<<MEI<LING<<<<<<<<<<<<<<<<<<<<<<<<<', 'IDTWNA1234567<8<<<<<<<<<<<<<<<'];
  it('護照、TD1 的 MRZ 行遮成 ID_FOREIGN_FORMAT', () => {
    for (const t of POS) { const { v, bs } = one(t); expect(sig(bs, v), t).toBe('mask:ID_FOREIGN_FORMAT'); }
  });
  it('OCR 把 < 讀成「く」的 MRZ 行也遮（既有規則可能先遮，reason 不限）', () => {
    const { v, bs } = one('P<TWNWANGくくXIAOくMINGくくくくくくくくくくくく');
    expect(run(bs).get(v.id)?.action).toBe('mask');
  });
  it('麵包屑、程式碼、載入字樣不算 MRZ', () => {
    for (const t of ['HOME<<SETTINGS<<PROFILE', 'COUT<<NAME<<ENDL', 'LOADING<<<', 'SALE<<<<']) { const { v, bs } = one(t); expect(sig(bs, v), t).not.toBe('mask:ID_FOREIGN_FORMAT'); }
  });
  it('只加遮', () => { for (const t of POS) addOnly(['Mz'], one(t).bs); });
});

describe('Fa：表單頁一般欄位的值（FORM_PAGE_INPUT）', () => {
  const form = () => [bx('姓名', 100, 100, 32), bx('王小明', 240, 100, 48), bx('手機', 100, 150, 32), bx('0912-345-678', 240, 150, 100), bx('送出', 240, 700, 32)];
  const edit = () => [bx('姓名', 100, 100, 32), bx('王小明', 240, 100, 48), bx('手機', 100, 150, 32), bx('0912-345-678', 240, 150, 100), bx('取消', 240, 700, 32), bx('儲存', 300, 700, 32)];
  const pair = (label: string, value: string, y = 300) => [bx(label, 100, y), bx(value, 240, y)] as const;
  it('A1：PII 表單頁上，一般欄位標籤旁的值遮起來', () => {
    for (const [l, val] of [['預約日期', '2026/12/20'], ['申請金額', 'NT$ 300,000'], ['車型', 'Toyota Altis'], ['原就讀學校', '市立大安國中']] as const) {
      const [lb, vb] = pair(l, val); expect(sig([...form(), lb, vb], vb), l).toBe('mask:FORM_PAGE_INPUT');
    }
  });
  it('A1：剪掉的一般詞（方案、金額、Plan、Amount）旁的值不加遮（已知限制）', () => {
    for (const [l, val] of [['方案', '月繳方案'], ['金額', 'NT$ 3,000'], ['Plan', 'Premium monthly'], ['Amount', '$300.00']] as const) {
      const [lb, vb] = pair(l, val); const bs = [...form(), lb, vb];
      expect(run(bs).get(vb.id)?.reason, l).not.toBe('FORM_PAGE_INPUT');
    }
  });
  it('選項組、提示字、不是表單頁的都不加遮', () => {
    const sex = [bx('Sex', 100, 300), bx('男', 240, 300), bx('女', 300, 300)];
    const d1 = run([...form(), ...sex]);
    for (const b of sex.slice(1)) expect(d1.get(b.id)?.reason, b.text).not.toBe('FORM_PAGE_INPUT');
    const [hl, hv] = pair('預約日期', 'yyyy/mm/dd');
    expect(run([...form(), hl, hv]).get(hv.id)?.reason).not.toBe('FORM_PAGE_INPUT');
    const [pl, pv] = pair('預約日期', '2026/12/20');
    expect(run([bx('商品介紹', 100, 60, 120, 30), pl, pv, bx('加入購物車', 240, 420)]).get(pv.id)?.reason).not.toBe('FORM_PAGE_INPUT');
  });
  it('A2：有「取消」「儲存」、沒有搜尋框的編輯型表單才算', () => {
    const [ol, ov] = pair('職業', '軟體工程師');
    expect(sig([...edit(), ol, ov], ov)).toBe('mask:FORM_PAGE_INPUT');
    expect(run([...edit(), bx('搜尋帳號、姓名、Email', 100, 40), ol, ov]).get(ov.id)?.reason, '有搜尋框').not.toBe('FORM_PAGE_INPUT');
    const onlySave = [bx('姓名', 100, 100, 32), bx('王小明', 240, 100, 48), bx('手機', 100, 150, 32), bx('0912-345-678', 240, 150, 100), bx('儲存', 300, 700, 32)];
    const [bl, bv] = pair('分行', '信義分行');
    expect(run([...onlySave, bl, bv]).get(bv.id)?.reason, '只有儲存').not.toBe('FORM_PAGE_INPUT');
  });
  it('只加遮', () => {
    const [ol, ov] = pair('職業', '軟體工程師'), [al, av] = pair('預約日期', '2026/12/20', 350);
    addOnly(['Fa'], [...form(), al, av]);
    addOnly(['Fa'], [...edit(), ol, ov]);
  });
});

describe('Cx：單框內容規則', () => {
  const POS: Array<[string, string]> = [
    ['Hi, Jonah', 'NAME_EMBEDDED'], ['嗨，詩佳', 'NAME_EMBEDDED'], ['歡迎回來，品妤', 'NAME_EMBEDDED'], ['Signed in as Grace Nguyen', 'NAME_EMBEDDED'],
    ['有效期限09 / 29', 'LABEL_ADJ_CARD'], ['CVV/CVC808', 'PASSWORD_LABEL_ADJ'], ['key_••••••WB08', 'FREE_TEXT_SECRET'], ['Wi-Fi 密碼改成 Garage3588!', 'FREE_TEXT_SECRET'],
    ['your ID is m199971', 'ACCOUNT_PERSON_ISSUED'], ['您的會籍 Z-91299749 已完成續約', 'ACCOUNT_PERSON_ISSUED'], ['EmpIDE361708', 'ACCOUNT_PERSON_ISSUED'],
  ];
  const NEG = ['Welcome back', '歡迎回來', '嗨，大家好', 'Signed in as guest', 'Valid until 10/18', 'Your password is now updated', '密碼更改成功',
    'Your membership 2026 plan', 'VIN: ABCDEFGHJKLMNPRST', 'API key settings'];
  it('正例遮起來（沿用既有 reason）', () => { for (const [t, r] of POS) { const { v, bs } = one(t); expect(sig(bs, v), t).toBe(`mask:${r}`); } });
  it('反例不加遮', () => { for (const t of NEG) { const { v, bs } = one(t); expect(withOff(['Cx'], () => sig(bs, v)), t).toBe(sig(bs, v)); } });
  it('只加遮', () => { for (const [t] of POS) addOnly(['Cx'], one(t).bs); });
});

describe('Lfn：整框英文全名（NAME_PATTERN）', () => {
  const nav = () => [bx('STORE', 200, 20), bx('LIBRARY', 300, 20), bx('COMMUNITY', 420, 20), bx('PROFILE', 560, 20)];
  it('整框英文全名遮起來（既有名表和 v1 擴充名表）', () => {
    for (const t of ['Grace Nguyen', 'Iris Keller', 'Mateo Rossi', 'Priya Larsen', 'Kofi Mensah']) { const { v, bs } = one(t); expect(sig(bs, v), t).toBe('mask:NAME_PATTERN'); }
  });
  it('地名、機構詞、介面詞不算人名', () => {
    for (const t of ['Grace Hopper Building', 'Owen Kim Clinic', 'Riverside Park', 'Long Beach', 'Last Price', 'Limit Price', 'Jin Air', 'Scarlett Solo', 'Athena Health', 'Star Wars']) {
      const { v, bs } = one(t); expect(withOff(['Lfn'], () => sig(bs, v)), t).toBe(sig(bs, v));
    }
  });
  it('有動作按鈕的商店、遊戲庫、串流頁不套；只有導覽字的個人檔案、聊天頁照遮', () => {
    const t1 = bx('Alan Wake', 300, 120, undefined, 34);
    expect(run([...nav(), t1, bx('NT$ 990', 300, 400), bx('Add to Cart', 420, 400)]).get(t1.id)?.action, '商店頁').toBe('keep');
    const t2 = bx('Arthur Morgan', 100, 260);
    expect(run([...nav(), t2, bx('Play', 400, 260)]).get(t2.id)?.action, '遊戲庫（Play＋導覽字）').toBe('keep');
    const t3 = bx('Jack Reacher', 300, 120, undefined, 34);
    expect(run([t3, bx('第 1 季', 300, 170), bx('立即觀看', 300, 400)]).get(t3.id)?.action, '串流頁').toBe('keep');
    const p = bx('Grace Nguyen', 300, 140, undefined, 30);
    expect(sig([...nav(), p, bx('Level 12', 300, 190), bx('Recently played', 300, 220), bx('Playing', 300, 260), bx('Play time', 300, 300)], p), '個人檔案頁').toBe('mask:NAME_PATTERN');
    const c = bx('Daniel Brennan', 100, 160);
    expect(sig([bx('Voicemail', 100, 60, undefined, 30), c, bx('0:42', 300, 160), bx('Play', 400, 160)], c), '語音信箱（Play 沒有導覽字）').toBe('mask:NAME_PATTERN');
  });
  it('只加遮', () => {
    for (const t of ['Grace Nguyen', 'Mateo Rossi']) addOnly(['Lfn'], one(t).bs);
    addOnly(['Lfn'], [...nav(), bx('Grace Nguyen', 300, 140), bx('Recent Activity', 300, 260)]);
  });
});

describe('Fa＋Cx＋Lfn 一起關掉時，和 v8.2.3a 的遮罩相同（只多不少）', () => {
  it('混合頁面', () => {
    const page = [bx('姓名', 100, 100, 32), bx('王小明', 240, 100, 48), bx('手機', 100, 150, 32), bx('0912-345-678', 240, 150, 100), bx('預約日期', 100, 200),
      bx('2026/12/20', 240, 200), bx('Hi, Jonah', 600, 100), bx('Grace Nguyen', 600, 150), bx('your ID is m199971', 600, 200), bx('送出', 240, 700, 32)];
    addOnly(['Fa', 'Cx', 'Lfn'], page);
  });
});
