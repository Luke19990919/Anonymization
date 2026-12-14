/**
 * dev 合成場景生成器（AI 科學家撰寫，用於開發與調參）。
 * 獨立標註者另外撰寫 holdout 生成器（../holdout/），作為較不受作者偏誤影響的評測集。
 */
import {
  Rng, SceneBuilder, fakeAddress, fakeBankAccount, fakeBirthday, fakeBrokerAccount, fakeCard, fakeEmail, fakeLandline,
  fakeMaskedAccount, fakeMaskedCard, fakeMobile, fakeName, fakeNameEn, fakeTwId, fakeUserId, fmtAmount, maskMiddle, ocrNoise, textWidth, withCommas,
} from '../fake.js';
import type { Rect, Scene } from '../schema.js';

const W = 1920;
const H = 1080;

type Layout = (r: Rng, b: SceneBuilder) => { isPiiForm: boolean };

function nav(r: Rng, b: SceneBuilder, items: string[]): void {
  let x = 40;
  for (const it of items) {
    const t = b.add(it, x, 24, 16, 'text');
    x += t.rect.w + r.int(28, 48);
  }
}

// ---------- 銀行總覽 ----------
const bankOverview: Layout = (r, b) => {
  nav(r, b, r.pick([['首頁', '帳戶總覽', '轉帳', '繳費', '理財', '設定'], ['Home', 'Accounts', 'Transfer', 'Pay bills', 'Settings']]));
  b.add(r.pick(['帳戶總覽', '我的帳戶', '存款總覽']), 60, 90, 28, 'text');
  const nCards = r.int(1, 3);
  for (let k = 0; k < nCards; k++) {
    const x = 60 + k * 560;
    const y = 160;
    b.add(r.pick(['台幣活存', '外幣帳戶', '數位帳戶', '薪轉帳戶', '台幣綜合存款']), x, y, 20, 'text');
    b.add(r.chance(0.5) ? fakeMaskedAccount(r) : fakeBankAccount(r), x, y + 34, 16, 'account');
    const amt = r.int(100, 9_000_000);
    const labelled = r.chance(0.5);
    if (labelled) {
      const lbl = r.pick(['可用餘額', '帳戶餘額', '餘額', '活存餘額', 'Available balance', 'Balance']);
      if (r.chance(0.5)) {
        b.add(lbl, x, y + 70, 14, 'label');
        b.add(fmtAmount(r, amt), x, y + 92, 30, 'balance_labeled');
      } else if (r.chance(0.5)) {
        b.labelValue(lbl, fmtAmount(r, amt), x, y + 74, 16, 'balance_labeled', { valueFont: 22 });
      } else {
        b.add(`${lbl} ${fmtAmount(r, amt)}`, x, y + 80, 20, 'balance_labeled');
      }
    } else {
      b.add(fmtAmount(r, amt), x, y + 80, r.pick([26, 30, 36]), 'balance_unlabeled');
    }
    b.add(r.pick(['轉帳', '明細', '查詢']), x, y + 150, 14, 'text');
    b.add(r.pick(['繳費', '更多', '設定']), x + 80, y + 150, 14, 'text');
  }
  // 交易明細表：金額欄是一般金額；餘額欄是餘額
  if (r.chance(0.8)) {
    const y0 = 420;
    const hasBal = r.chance(0.7);
    const cols = ['日期', '摘要', r.pick(['金額', '交易金額', '支出／存入']), ...(hasBal ? [r.pick(['餘額', '結餘'])] : [])];
    const xs = [60, 260, 620, 900];
    cols.forEach((c, i) => b.add(c, xs[i] as number, y0, 16, 'label'));
    let bal = r.int(10_000, 2_000_000);
    for (let row = 0; row < r.int(3, 7); row++) {
      const y = y0 + 40 + row * 36;
      b.add(`2026/${String(r.int(1, 12)).padStart(2, '0')}/${String(r.int(1, 28)).padStart(2, '0')}`, xs[0] as number, y, 15, 'text');
      b.add(r.pick(['轉帳', '跨行轉入', '薪資', '提款', '刷卡消費', '利息', '電費']), xs[1] as number, y, 15, 'text');
      const amt = r.int(10, 80_000) * (r.chance(0.5) ? -1 : 1);
      b.add(withCommas(amt), xs[2] as number, y, 15, 'other_amount');
      bal += amt;
      if (hasBal) b.add(withCommas(bal), xs[3] as number, y, 15, 'balance_labeled');
    }
  }
  return { isPiiForm: false };
};

// ---------- 證券下單 ----------
const brokerTrade: Layout = (r, b) => {
  nav(r, b, ['行情', '下單', '庫存', '帳務', '設定']);
  const stock = r.pick(['2330 台積電', '2317 鴻海', '0050 元大台灣50', '2454 聯發科', '2603 長榮']);
  b.add(stock, 60, 90, 26, 'text');
  const px = r.int(20, 1200) + r.int(0, 99) / 100;
  b.labelValue(r.pick(['成交價', '現價']), px.toFixed(2), 60, 140, 18, 'other_amount');
  b.labelValue('漲跌', (r.chance(0.5) ? '+' : '-') + (r.int(1, 3000) / 100).toFixed(2), 300, 140, 18, 'other_amount');
  b.labelValue('開盤', (px - 1).toFixed(2), 500, 140, 16, 'other_amount');
  b.labelValue('最高', (px + 2).toFixed(2), 700, 140, 16, 'other_amount');
  // 委託單
  b.add('委託下單', 60, 220, 20, 'text');
  b.labelValue('委託價', px.toFixed(2), 60, 260, 16, 'other_amount');
  b.labelValue('數量（張）', String(r.int(1, 20)), 60, 300, 16, 'text');
  b.labelValue(r.pick(['預估手續費', '手續費']), withCommas(r.int(20, 3000)), 60, 340, 16, 'other_amount');
  b.labelValue('預估金額', withCommas(r.int(1000, 2_000_000)), 60, 380, 16, 'other_amount');
  b.add('買進', 60, 430, 18, 'text');
  b.add('賣出', 160, 430, 18, 'text');
  // 帳務摘要
  const x = 1000;
  b.add(r.pick(['帳務摘要', '我的資產']), x, 90, 22, 'text');
  b.labelValue('證券帳號', fakeBrokerAccount(r), x, 130, 16, 'account');
  const sums: Array<[string, boolean]> = [
    [r.pick(['交割款', '可用交割款', '交割帳戶餘額']), true],
    [r.pick(['庫存市值', '總市值']), true],
    [r.pick(['未實現損益', '損益']), false], // 損益是一般金額（與獨立標註者的決定一致）
  ];
  sums.forEach(([lbl, isBal], i) => {
    b.labelValue(lbl, fmtAmount(r, r.int(-50_000, 9_000_000), r.pick(['plain', 'ntd_prefix'])), x, 170 + i * 40, 16, isBal ? 'balance_labeled' : 'other_amount');
  });
  // 庫存表
  const y0 = 340;
  const heads = ['股票', '股數', r.pick(['成本均價', '均價']), '現價', r.pick(['市值', '參考市值'])];
  const xs = [x, x + 180, x + 300, x + 440, x + 580];
  heads.forEach((h, i) => b.add(h, xs[i] as number, y0, 15, 'label'));
  for (let row = 0; row < r.int(2, 6); row++) {
    const y = y0 + 36 + row * 32;
    const p = r.int(20, 1000) + r.int(0, 99) / 100;
    const q = r.int(1, 30) * 1000;
    b.add(r.pick(['台積電', '鴻海', '聯發科', '中華電', '富邦金', '國泰金']), xs[0] as number, y, 15, 'text');
    b.add(withCommas(q), xs[1] as number, y, 15, 'text');
    b.add(p.toFixed(2), xs[2] as number, y, 15, 'other_amount');
    b.add((p * 1.05).toFixed(2), xs[3] as number, y, 15, 'other_amount');
    b.add(withCommas(Math.round(p * q)), xs[4] as number, y, 15, 'balance_labeled');
  }
  return { isPiiForm: false };
};

// ---------- 個資填寫頁 ----------
const piiForm: Layout = (r, b) => {
  nav(r, b, ['線上開戶', '步驟 2 / 4']);
  b.add(r.pick(['基本資料', '個人資料填寫', '申請人資料']), 60, 90, 26, 'text');
  const fields: Array<[string, () => string, 'pii_value' | 'id_number' | 'phone' | 'email' | 'input_value']> = [
    ['姓名', () => fakeName(r), 'pii_value'],
    ['身分證字號', () => fakeTwId(r), 'id_number'],
    ['出生日期', () => fakeBirthday(r), 'pii_value'],
    ['手機號碼', () => fakeMobile(r), 'phone'],
    ['電子郵件', () => fakeEmail(r), 'email'],
    ['通訊地址', () => fakeAddress(r), 'pii_value'],
    ['職業', () => r.pick(['軍公教', '金融業', '服務業', '學生', '自由業']), 'input_value'],
    ['年收入', () => r.pick(['50萬以下', '50–100萬', '100–200萬', '200萬以上']), 'input_value'],
    ['英文姓名', () => fakeNameEn(r), 'pii_value'],
    ['市話', () => fakeLandline(r), 'phone'],
  ];
  const chosen = fields.filter(() => r.chance(0.75));
  const above = r.chance(0.4);
  let y = 150;
  for (const [lbl, gen, kind] of chosen) {
    const label = (r.chance(0.3) ? '* ' : '') + lbl + (r.chance(0.4) ? '：' : '');
    if (r.chance(0.12)) {
      b.add(r.pick(['請輸入', '請選擇']) + lbl, above ? 60 : 260, above ? y + 30 : y, 16, 'placeholder');
      b.add(label, 60, y, 16, 'label');
    } else {
      b.labelValue(label, gen(), 60, y, 16, kind, above ? { below: true } : { gap: Math.max(16, 200 - textWidth(label, 16)) });
    }
    y += above ? 74 : 46;
  }
  b.add(r.pick(['下一步', '送出', '確認送出']), 60, y + 20, 18, 'text');
  b.add('上一步', 200, y + 20, 18, 'text');
  return { isPiiForm: true };
};

// ---------- 登入 ----------
const login: Layout = (r, b) => {
  b.add(r.pick(['網路銀行登入', '會員登入', '證券登入']), 760, 200, 28, 'text');
  b.labelValue(r.pick(['身分證字號', '使用者代號', '帳號']), fakeUserId(r), 760, 280, 16, 'account');
  b.labelValue(r.pick(['密碼', '網銀密碼', 'Password']), '●'.repeat(r.int(6, 12)), 760, 330, 16, 'password');
  b.add('登入', 760, 400, 18, 'text');
  b.add('忘記密碼？', 860, 400, 14, 'text');
  return { isPiiForm: false };
};

// ---------- 購物 ----------
const shopping: Layout = (r, b) => {
  nav(r, b, ['首頁', '分類', '購物車', '會員中心']);
  for (let k = 0; k < r.int(3, 6); k++) {
    const x = 60 + (k % 3) * 380;
    const y = 100 + Math.floor(k / 3) * 300;
    b.add(r.pick(['無線耳機', '保溫瓶', '機械鍵盤', '行動電源', '登山背包', '咖啡豆 1kg']), x, y + 180, 18, 'text');
    const price = r.int(99, 60_000);
    if (r.chance(0.5)) b.add(fmtAmount(r, price, r.pick(['ntd_prefix', 'dollar'])), x, y + 210, 22, 'other_amount');
    else b.labelValue('特價', fmtAmount(r, price, 'dollar'), x, y + 210, 16, 'other_amount');
    b.add('加入購物車', x, y + 250, 14, 'text');
  }
  // 結帳摘要
  const x = 1300;
  b.add('訂單摘要', x, 100, 22, 'text');
  b.labelValue('小計', fmtAmount(r, r.int(100, 90_000), 'dollar'), x, 150, 16, 'other_amount');
  b.labelValue('運費', fmtAmount(r, r.pick([0, 60, 80, 120]), 'dollar'), x, 190, 16, 'other_amount');
  b.labelValue('折扣', '-' + fmtAmount(r, r.int(10, 500), 'dollar'), x, 230, 16, 'other_amount');
  b.labelValue('總計', fmtAmount(r, r.int(100, 90_000), 'dollar'), x, 270, 20, 'other_amount');
  if (r.chance(0.4)) b.labelValue(r.pick(['購物金餘額', '錢包餘額']), fmtAmount(r, r.int(0, 20_000), 'dollar'), x, 320, 14, 'balance_labeled');
  if (r.chance(0.4)) b.labelValue('訂單編號', r.digits(14), x, 360, 14, 'text');
  return { isPiiForm: false };
};

// ---------- 會員資料（展示頁）----------
const profile: Layout = (r, b) => {
  nav(r, b, ['會員中心', '個人資料', '安全設定']);
  b.add('個人資料', 60, 90, 26, 'text');
  const rows: Array<[string, string, 'pii_value' | 'id_number' | 'phone' | 'email']> = [
    ['姓名', fakeName(r), 'pii_value'],
    ['身分證字號', r.chance(0.5) ? maskMiddle(fakeTwId(r), 3, 3) : fakeTwId(r), 'id_number'],
    ['手機', r.chance(0.5) ? maskMiddle(fakeMobile(r).replace(/\D/g, ''), 4, 3) : fakeMobile(r), 'phone'],
    ['Email', fakeEmail(r), 'email'],
    ['地址', fakeAddress(r), 'pii_value'],
  ];
  let y = 150;
  for (const [l, v, k] of rows) {
    if (r.chance(0.25)) b.add(`${l}：${v}`, 60, y, 16, k, { inline: true });
    else b.labelValue(l, v, 60, y, 16, k, { gap: 120 });
    b.add('修改', 900, y, 14, 'text');
    y += 46;
  }
  return { isPiiForm: false };
};

// ---------- 信用卡帳單 ----------
const cardBill: Layout = (r, b) => {
  nav(r, b, ['信用卡', '帳單', '分期', '紅利']);
  b.add('本期帳單', 60, 90, 26, 'text');
  b.labelValue('卡號', r.chance(0.6) ? fakeMaskedCard(r) : fakeCard(r), 60, 140, 16, 'card');
  b.labelValue('本期應繳金額', fmtAmount(r, r.int(100, 200_000)), 60, 180, 16, 'other_amount');
  b.labelValue('最低應繳金額', fmtAmount(r, r.int(100, 20_000)), 60, 220, 16, 'other_amount');
  // ADR-006：可用額度類視同餘額；信用額度（總額度）是一般金額
  b.labelValue(r.pick(['可用額度', '剩餘額度', '可動用額度', '可用信用額度', 'Available credit']), fmtAmount(r, r.int(1000, 500_000)), 60, 260, 16, 'balance_labeled');
  b.labelValue(r.pick(['信用額度', '總額度', 'Credit limit']), fmtAmount(r, r.int(30_000, 800_000)), 60, 296, 16, 'other_amount');
  const y0 = 350;
  ['交易日', '說明', '金額'].forEach((h, i) => b.add(h, 60 + i * 300, y0, 15, 'label'));
  for (let row = 0; row < r.int(3, 6); row++) {
    const y = y0 + 34 + row * 32;
    b.add(`12/${String(r.int(1, 28)).padStart(2, '0')}`, 60, y, 15, 'text');
    b.add(r.pick(['超商', '加油站', '線上訂閱', '餐廳', '百貨公司']), 360, y, 15, 'text');
    b.add(withCommas(r.int(30, 30_000)), 660, y, 15, 'other_amount');
  }
  return { isPiiForm: false };
};

// ---------- 聊天／信件（自由文字中的個資）----------
const chatText: Layout = (r, b) => {
  b.add(r.pick(['收件匣', '客服對話', '訊息']), 60, 40, 22, 'text');
  const lines: Array<[string, 'phone' | 'email' | 'id_number' | 'text' | 'account']> = [
    [`您好，請回撥 ${fakeMobile(r)} 聯絡專員`, 'phone'],
    [`請將文件寄到 ${fakeEmail(r)}，謝謝`, 'email'],
    [`申請人身分證 ${fakeTwId(r)} 已完成驗證`, 'id_number'],
    [`匯款帳號 ${fakeBankAccount(r)}`, 'account'],
    ['好的，我明天下午再確認一次', 'text'],
    ['會議改到星期三 3:00', 'text'],
  ];
  let y = 100;
  for (const [t, k] of lines) {
    if (!r.chance(0.7)) continue;
    b.add(t, 80, y, 16, k);
    y += 44;
  }
  return { isPiiForm: false };
};

const LAYOUTS: Array<[string, Layout]> = [
  ['bank_overview', bankOverview],
  ['broker_trade', brokerTrade],
  ['pii_form', piiForm],
  ['login', login],
  ['shopping', shopping],
  ['profile', profile],
  ['card_bill', cardBill],
  ['chat_text', chatText],
];

// ---------- 通知覆蓋 ----------
function overlayNotification(r: Rng, b: SceneBuilder): void {
  const mac = r.chance(0.5);
  const w = 360;
  const h = 96;
  const x = W - w - 16;
  const y = mac ? 44 : H - h - 60;
  // 被通知遮住的頁面方框移除（OCR 不會讀到被遮住的字）
  const card: Rect = { x, y, w, h };
  const occluded = b.boxes.filter((bx) => bx.rect.x < card.x + card.w && bx.rect.x + bx.rect.w > card.x && bx.rect.y < card.y + card.h && bx.rect.y + bx.rect.h > card.y);
  for (const o of occluded) {
    b.boxes.splice(b.boxes.indexOf(o), 1);
    delete b.truth[o.id];
  }
  b.icons.push({ x: x + 12, y: y + 12, w: 32, h: 32 });
  const app = r.pick(['LINE', 'Messenger', '訊息', 'Mail', 'Slack', 'Telegram', '郵件']);
  b.add(app, x + 56, y + 12, 13, 'notification_meta', { optional: true });
  b.add(r.pick(['現在', '剛剛', 'now', '2 分鐘前', '下午 3:12']), x + w - 70, y + 12, 12, 'notification_meta', { optional: true });
  b.add(r.chance(0.7) ? fakeName(r) : fakeNameEn(r), x + 56, y + 34, 15, 'notification_text');
  b.add(
    r.pick([
      '晚上要不要一起吃飯？',
      `我的新手機是 ${fakeMobile(r)}`,
      '你上次說的那件事處理好了嗎',
      `已轉帳 ${fmtAmount(r, r.int(100, 50_000))} 給你`,
      '驗證碼 ' + r.digits(6) + '，請勿告知他人',
      'Can you call me back?',
    ]),
    x + 56,
    y + 58,
    14,
    'notification_text',
  );
}

export function generateDev(seed: number, count: number): Scene[] {
  const scenes: Scene[] = [];
  for (let i = 0; i < count; i++) {
    const r = new Rng(seed * 7919 + i);
    const [layoutName, layout] = LAYOUTS[i % LAYOUTS.length] as [string, Layout];
    const id = `dev-${String(i).padStart(5, '0')}`;
    const b = new SceneBuilder(r, id);
    const { isPiiForm } = layout(r, b);
    if (r.chance(0.25)) overlayNotification(r, b);
    ocrNoise(r, b.boxes, 0.08);
    scenes.push({
      id,
      layout: layoutName,
      split: 'dev',
      width: W,
      height: H,
      ctx: { frameWidth: W, frameHeight: H },
      boxes: b.boxes,
      truth: b.truth,
      icons: b.icons,
      isPiiForm,
    });
  }
  return scenes;
}
