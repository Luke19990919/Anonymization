/**
 * train-z3 lexicon: scene environment (rng + locale + noise knobs), label wording variants,
 * and value generators. Every personal value is synthetic (fake.ts helpers or random combos);
 * app / company names are invented.
 */
import {
  Rng, fakeName, fakeNameEn, fakeMobile, fakeLandline, fakeTwId, maskMiddle, fakeBankAccount,
  fakeMaskedAccount, fakeBrokerAccount, fakeCard, fakeMaskedCard, fakeAddress, fakeBirthday, fmtAmount,
} from '../fake.js';
import type { AmountStyle } from '../fake.js';
import type { TruthKind } from '../schema.js';

export type Lang = 'zh' | 'en';
export type LocMode = 'zh' | 'en' | 'mix';
type Pair = readonly [readonly string[], readonly string[]];

export function sample<T>(r: Rng, arr: readonly T[], n: number): T[] {
  const a = arr.slice();
  const out: T[] = [];
  while (out.length < n && a.length > 0) {
    const i = Math.floor(r.next() * a.length);
    out.push(a[i] as T);
    a.splice(i, 1);
  }
  return out;
}

export function fs(n: number): number {
  return Math.max(9, Math.min(48, Math.round(n)));
}

// ---------------------------------------------------------------------------
// Label wording: every key has >= 3 zh and >= 3 en variants.
// ---------------------------------------------------------------------------
export const WORDS = {
  name: [['姓名', '名字', '聯絡人姓名', '戶名'], ['Name', 'Full name', 'Contact name', 'Account holder']],
  idno: [['身分證字號', '身分證號', '統一證號', '證件號碼'], ['ID number', 'National ID', 'ID No.', 'Resident ID']],
  birthday: [['生日', '出生日期', '出生年月日'], ['Birthday', 'Date of birth', 'DOB']],
  phone: [['電話', '手機', '手機號碼', '聯絡電話'], ['Phone', 'Mobile', 'Tel', 'Contact number']],
  email: [['電子郵件', 'Email', '信箱', '電子信箱'], ['Email', 'E-mail', 'Email address']],
  address: [['地址', '通訊地址', '戶籍地址', '收件地址'], ['Address', 'Mailing address', 'Home address', 'Shipping address']],
  account: [['帳號', '銀行帳號', '轉入帳號', '存款帳號'], ['Account', 'Account no.', 'Bank account', 'Acct number']],
  broker: [['證券帳號', '交割帳號', '證券戶'], ['Brokerage acct', 'Trading account', 'Securities account']],
  card: [['卡號', '信用卡號', '金融卡號'], ['Card number', 'Card no.', 'Credit card']],
  password: [['密碼', '登入密碼', '交易密碼'], ['Password', 'PIN', 'Passcode']],
  otp: [['驗證碼', '簡訊驗證碼', '一次性密碼'], ['Verification code', 'OTP', 'One-time code']],
  username: [['使用者名稱', '帳戶名稱', '登入帳號'], ['Username', 'User ID', 'Login']],
  member: [['會員編號', '會員號', '會員卡號'], ['Member ID', 'Member no.', 'Membership number']],
  customer: [['客戶編號', '用戶編號', '客編'], ['Customer ID', 'Customer no.', 'Client ID']],
  student: [['學號', '學生證號', '學籍編號'], ['Student ID', 'Student no.', 'Matriculation no.']],
  employee: [['員工編號', '工號', '職員編號'], ['Employee ID', 'Staff no.', 'Badge ID']],
  mrn: [['病歷號', '病歷號碼', '病患編號'], ['MRN', 'Medical record no.', 'Patient ID']],
  household: [['戶號', '用戶號碼', '電號'], ['Household no.', 'Utility account', 'Service ID']],
  flyer: [['常客號', '哩程會員號', '飛行常客號碼'], ['Frequent flyer no.', 'Miles ID', 'Loyalty number']],
  barcode: [['手機條碼', '載具條碼', '雲端載具'], ['Mobile barcode', 'E-invoice carrier', 'Carrier ID']],
  passport: [['護照號碼', '護照號', '旅行證件號碼'], ['Passport no.', 'Passport number', 'Travel document no.']],
  ssn: [['社會安全碼', 'SSN', '美國稅號 ITIN'], ['SSN', 'Social Security No.', 'ITIN']],
  plate: [['車牌', '車牌號碼', '車號'], ['License plate', 'Plate no.', 'Vehicle plate']],
  diagnosis: [['診斷', '病名', '主診斷'], ['Diagnosis', 'Condition', 'Primary diagnosis']],
  symptom: [['症狀', '主訴', '病況描述'], ['Symptoms', 'Chief complaint', 'Presenting symptoms']],
  balance: [['餘額', '帳戶餘額', '可用餘額', '目前餘額'], ['Balance', 'Available balance', 'Current balance', 'Account balance']],
  availCredit: [['可用額度', '剩餘額度', '可動用額度', '可用信用額度'], ['Available credit', 'Remaining credit', 'Credit available']],
  transferLeft: [['今日剩餘轉帳額度', '今日可轉帳額度', '剩餘轉帳額度'], ['Transfer limit left today', 'Remaining daily transfer', 'Today\'s transfer remaining']],
  points: [['點數', '紅利點數', '剩餘點數', '可用點數'], ['Points', 'Reward points', 'Points balance']],
  storedValue: [['儲值金', '購物金', '錢包餘額'], ['Stored value', 'Store credit', 'Wallet balance']],
  marketValue: [['持有市值', '庫存市值', '參考市值'], ['Market value', 'Holdings value', 'Position value']],
  totalAssets: [['總資產', '資產總額', '資產合計'], ['Total assets', 'Net worth', 'Portfolio total']],
  deposit: [['存款', '定存金額', '活存'], ['Deposits', 'Savings', 'Time deposit']],
  creditLimit: [['信用額度', '總額度', '核卡額度'], ['Credit limit', 'Total limit', 'Approved limit']],
  amountDue: [['本期應繳', '應繳金額', '最低應繳'], ['Amount due', 'Minimum payment', 'Payment due']],
  fee: [['手續費', '運費', '服務費'], ['Fee', 'Shipping', 'Service fee']],
  price: [['價格', '單價', '售價'], ['Price', 'Unit price', 'Sale price']],
  total: [['合計', '總計', '小計', '訂單金額'], ['Total', 'Subtotal', 'Order total']],
  salary: [['薪資', '月薪', '本月薪資'], ['Salary', 'Monthly pay', 'Gross pay']],
  pnl: [['損益', '未實現損益', '今日損益'], ['P&L', 'Unrealized P/L', 'Day gain']],
  tax: [['稅額', '營業稅', '代扣稅款'], ['Tax', 'VAT', 'Withholding']],
  rate: [['匯率', '即期匯率', '現金匯率'], ['Rate', 'FX rate', 'Exchange rate']],
  orderNo: [['訂單編號', '訂單號碼', '訂單號'], ['Order #', 'Order no.', 'Order ID']],
  invoiceNo: [['發票號碼', '發票號', '電子發票'], ['Invoice no.', 'Invoice #', 'Receipt no.']],
  tracking: [['追蹤號碼', '貨運單號', '物流單號'], ['Tracking no.', 'Tracking #', 'Shipment ID']],
  ticketNo: [['工單號碼', '案件編號', '工單'], ['Ticket', 'Ticket no.', 'Case #']],
  occupation: [['職業', '職稱', '工作'], ['Occupation', 'Job title', 'Profession']],
  income: [['年收入', '月收入', '年所得'], ['Annual income', 'Monthly income', 'Income']],
  company: [['公司名稱', '服務單位', '任職公司'], ['Employer', 'Company', 'Organization']],
  applyAmount: [['申請金額', '貸款金額', '申請額度'], ['Requested amount', 'Loan amount', 'Amount requested']],
  gender: [['性別', '稱謂', '性別欄'], ['Gender', 'Title', 'Salutation']],
  nationality: [['國籍', '國家', '國家/地區'], ['Nationality', 'Country', 'Citizenship']],
  emergency: [['緊急聯絡人', '緊急聯絡人姓名', '聯絡人'], ['Emergency contact', 'Next of kin', 'Alt. contact']],
  date: [['日期', '交易日期', '建立日期'], ['Date', 'Created', 'Posted']],
  time: [['時間', '時段', '預約時間'], ['Time', 'Slot', 'Appointment']],
  status: [['狀態', '處理狀態', '進度'], ['Status', 'State', 'Progress']],
  note: [['備註', '說明', '附註'], ['Note', 'Memo', 'Remarks']],
  branch: [['分行', '開戶分行', '往來分行'], ['Branch', 'Home branch', 'Branch office']],
  dept: [['科別', '門診科別', '就診科別'], ['Department', 'Clinic', 'Specialty']],
  medicine: [['藥品', '藥名', '處方藥'], ['Medication', 'Drug', 'Prescription']],
  dose: [['劑量', '用法', '用量'], ['Dosage', 'Dose', 'Directions']],
  nextVisit: [['回診日', '下次回診', '預約回診'], ['Next visit', 'Follow-up', 'Return date']],
  meetingId: [['會議 ID', '會議號碼', '會議代碼'], ['Meeting ID', 'Meeting number', 'Room code']],
  meetingPw: [['會議密碼', '入場密碼', '密碼'], ['Passcode', 'Meeting password', 'Password']],
  location: [['地點', '位置', '所在地'], ['Location', 'Where', 'Based in']],
  assignee: [['負責人', '指派給', '承辦人'], ['Assignee', 'Owner', 'Assigned to']],
  due: [['到期日', '截止', '期限'], ['Due', 'Due date', 'Deadline']],
  qty: [['數量', '件數', '股數'], ['Qty', 'Quantity', 'Shares']],
  desc: [['摘要', '說明', '交易說明'], ['Description', 'Details', 'Memo']],
  tier: [['等級', '會員等級', '卡別'], ['Tier', 'Level', 'Plan']],
  product: [['商品', '品項', '方案'], ['Item', 'Product', 'Plan']],
  symbol: [['代號', '股票代號', '商品代號'], ['Symbol', 'Ticker', 'Code']],
  backup: [['備用碼', '備用驗證碼', '復原碼'], ['Backup codes', 'Recovery codes', 'Backup code']],
  payCode: [['付款碼', '條碼號碼', '支付條碼'], ['Payment code', 'Pay barcode', 'Barcode no.']],
  amount: [['金額', '交易金額', '轉帳金額'], ['Amount', 'Transaction amount', 'Transfer amount']],
  recipient: [['收款人', '受款人', '收件人'], ['Recipient', 'Payee', 'Beneficiary']],
  language: [['語言', '顯示語言', '介面語言'], ['Language', 'Display language', 'UI language']],
  theme: [['主題', '外觀', '佈景主題'], ['Theme', 'Appearance', 'Color mode']],
  timezone: [['時區', '所在時區', '時間區域'], ['Time zone', 'Timezone', 'Region time']],
  keyword: [['關鍵字', '搜尋', '搜尋內容'], ['Keyword', 'Search', 'Query']],
  category: [['類別', '分類', '類型'], ['Category', 'Type', 'Group']],
  minAmount: [['最低金額', '金額下限', '起始金額'], ['Min amount', 'Minimum', 'From amount']],
  notify: [['通知', '推播通知', '提醒'], ['Notifications', 'Push alerts', 'Reminders']],
  seat: [['座位', '座位號碼', '艙等座位'], ['Seat', 'Seat no.', 'Seat assignment']],
  bookingRef: [['訂位代號', '預訂編號', '確認碼'], ['Booking ref', 'Confirmation #', 'Reservation code']],
  bank: [['銀行', '收款銀行', '轉入銀行'], ['Bank', 'Payee bank', 'Receiving bank']],
} satisfies Record<string, Pair>;
export type WordKey = keyof typeof WORDS;

/** Short, abbreviation-style labels used when OCR glues label + value into one box. */
const GLUE: Partial<Record<WordKey, Pair>> = {
  phone: [['電話', '手機', 'Tel', 'TEL'], ['Tel', 'Ph', 'Mobile', 'TEL']],
  account: [['帳號', 'Acct', '帳戶'], ['Acct', 'A/C', 'Acct#']],
  email: [['Email:', '信箱', 'E-mail'], ['Email:', 'Mail', 'E-mail:']],
  name: [['姓名', '戶名', '名字'], ['Name', 'Name:', 'Holder']],
  idno: [['身分證', 'ID', '身分證號'], ['ID', 'IDNo', 'ID#']],
  card: [['卡號', 'Card', '信用卡'], ['Card', 'CardNo', 'Card#']],
  balance: [['餘額', '可用餘額', 'Bal'], ['Bal', 'Balance', 'Avail']],
  member: [['會員', '會員號', 'No.'], ['Member', 'Mbr#', 'ID']],
  birthday: [['生日', '出生', 'DOB'], ['DOB', 'Born', 'Birthday']],
  plate: [['車牌', '車號', 'Plate'], ['Plate', 'Reg', 'Lic#']],
  otp: [['驗證碼', '碼', 'OTP'], ['OTP', 'Code', 'Code:']],
};

// ---------------------------------------------------------------------------
// Pools of invented strings.
// ---------------------------------------------------------------------------
export const APPS: Pair = [
  ['栗光商城', '青嵐證券', '橘洲保險', '曉帆旅行', '苔原訊息', '霧港銀行', '藍杉雲端', '鹿鳴行事曆', '麥穗外送', '星砂支付', '松果健康', '竹影筆記', '潮汐叫車'],
  ['Pinecove Pay', 'Mossline Chat', 'Quillbank', 'Tidewisp Travel', 'Orbitly Calendar', 'Kiwiknot Health', 'Ferrowheel Ride', 'Bramblebox Notes', 'Driftmint Mail', 'Sablestone Securities', 'Larkspur Drive', 'Cobaltfern CRM', 'Hollowpeak Tasks'],
];
const COMPANIES: Pair = [
  ['栗光科技', '青嵐資訊', '曉帆國際', '禾苗設計', '霧港物流', '藍杉生技', '鹿鳴文創'],
  ['Fernquill Labs', 'Oakharbor Ltd.', 'Brightmoss Inc.', 'Tallwick Studio', 'Northloom Co.', 'Saltmarsh Systems', 'Glimmerdale Group'],
];
const JOBS: Pair = [
  ['資深工程師', '產品經理', '業務專員', '會計主任', '設計師', '客服組長', '實習生', '行銷企劃', '人資專員'],
  ['Senior Engineer', 'Product Manager', 'Sales Associate', 'Accountant', 'Designer', 'Support Lead', 'Intern', 'Marketing Lead', 'HR Partner'],
];
const CITY: Pair = [
  ['臺北市', '新北市', '桃園市', '臺中市', '臺南市', '高雄市', '新竹市', '花蓮縣', '宜蘭縣'],
  ['Larkfield', 'Briarhollow', 'Eastmere', 'Copperline', 'Willowmere', 'Fernvale', 'Ashcombe', 'Halverton'],
];
export const PRODUCTS: Pair = [
  ['無線耳機', '保溫杯 500ml', '有機燕麥片', '電動牙刷替換頭', '亞麻襯衫', '行動電源 10000mAh', '手沖咖啡豆 半磅', '瑜珈墊', '洗衣膠囊 30入', '桌上型檯燈'],
  ['Wireless earbuds', 'Insulated bottle 500ml', 'Oat granola', 'Linen shirt', 'Power bank 10000mAh', 'Coffee beans 250g', 'Yoga mat', 'USB-C cable 2m', 'Desk lamp', 'Laundry pods x30'],
];
const DIAG: Pair = [
  ['第二型糖尿病', '高血壓', '急性支氣管炎', '偏頭痛', '廣泛性焦慮症', '過敏性鼻炎', '胃食道逆流', '腰椎椎間盤突出', '憂鬱症', '氣喘'],
  ['Type 2 diabetes', 'Hypertension', 'Acute bronchitis', 'Migraine', 'Generalized anxiety disorder', 'Allergic rhinitis', 'GERD', 'Lumbar disc herniation', 'Major depressive disorder', 'Asthma'],
];
const SYMPT: Pair = [
  ['持續咳嗽三天', '發燒 38.5 度伴隨喉嚨痛', '夜間胸悶', '頭暈噁心', '騎機車跌倒造成左腕骨折', '右膝扭傷腫脹', '失眠兩週'],
  ['Persistent cough for 3 days', 'Fever and sore throat', 'Chest tightness at night', 'Dizziness and nausea', 'Fell off bike, fractured left wrist', 'Swollen right knee', 'Insomnia for two weeks'],
];
export const MEDS = ['Acetaminophen 500mg', 'Amoxicillin 250mg', 'Loratadine 10mg', 'Omeprazole 20mg', 'Metformin 500mg', 'Ibuprofen 400mg', 'Cetirizine 10mg'];
const DEPTS: Pair = [['家醫科', '內科', '皮膚科', '耳鼻喉科', '骨科', '身心科', '眼科'], ['Family Medicine', 'Internal Medicine', 'Dermatology', 'ENT', 'Orthopedics', 'Psychiatry', 'Ophthalmology']];
const EN_FIRST = ['Amy', 'Ken', 'Jason', 'Mei', 'Kevin', 'Iris', 'Tony', 'Grace', 'Olivia', 'Ethan', 'Chloe', 'Marcus', 'Nora', 'Felix', 'Hana', 'Leo', 'Priya', 'Diego', 'Sofia', 'Owen', 'Maya', 'Ryan', 'Elena', 'Theo'];
const EN_LAST = ['Chen', 'Lin', 'Huang', 'Wang', 'Tsai', 'Hsu', 'Carter', 'Moreno', 'Okafor', 'Lindqvist', 'Patel', 'Novak', 'Brennan', 'Kowalski', 'Reyes', 'Fischer', 'Tanaka', 'Duarte', 'Whitlock', 'Ashby'];
const EN_STREETS = ['Maple Ridge', 'Larkspur', 'Quillon', 'Harrow', 'Bellweather', 'Cedar Hollow', 'Foxglove', 'Juniper', 'Old Mill', 'Sparrow'];
const EMAIL_FIRST = ['amy', 'ken', 'yuchen', 'mei', 'jason', 'iris', 'tony', 'grace', 'olivia', 'hana', 'leo', 'chloe', 'pinyu', 'wei', 'hsinyi', 'tzuhan'];
const EMAIL_LAST = ['lin', 'chen', 'wang', 'hsu', 'tsai', 'huang', 'carter', 'novak', 'reyes', 'patel', 'liu', 'kuo'];
const B32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------
export class Env {
  /** scene contains a personal-data entry form (guide: input_value applies to every input on the page) */
  piiForm = false;
  /** probability that a label/value pair is glued into one box without a space (noise a) */
  glueP = 0;
  /** probability that a label/value pair is rendered as one "label：value" box (ordinary inline) */
  inlineP = 0.06;
  /** colon style after labels */
  colon = '';
  constructor(readonly r: Rng, readonly mode: LocMode) {}

  lang(): Lang {
    return this.mode === 'mix' ? (this.r.chance(0.5) ? 'zh' : 'en') : this.mode;
  }
  t(zh: readonly string[], en: readonly string[], lang?: Lang): string {
    return this.r.pick((lang ?? this.lang()) === 'zh' ? zh : en);
  }
  tp(p: Pair, lang?: Lang): string {
    return this.t(p[0], p[1], lang);
  }
  L(key: WordKey, lang?: Lang): string {
    return this.tp(WORDS[key], lang);
  }
  glueLabel(key: WordKey, lang: Lang): string {
    const g = GLUE[key];
    return g && this.r.chance(0.6) ? this.tp(g, lang) : this.L(key, lang);
  }
  name(lang?: Lang): string {
    const l = lang ?? this.lang();
    if (l === 'zh') return fakeName(this.r);
    return this.r.chance(0.3) ? fakeNameEn(this.r) : `${this.r.pick(EN_FIRST)} ${this.r.pick(EN_LAST)}`;
  }
  firstName(lang: Lang): string {
    return lang === 'zh' ? fakeName(this.r).slice(1) : this.r.pick(EN_FIRST);
  }
  app(lang?: Lang): string { return this.tp(APPS, lang); }
  company(lang?: Lang): string { return this.tp(COMPANIES, lang); }
  job(lang?: Lang): string { return this.tp(JOBS, lang); }
  city(lang?: Lang): string { return this.tp(CITY, lang); }
  product(lang?: Lang): string { return this.tp(PRODUCTS, lang); }
  dept(lang?: Lang): string { return this.tp(DEPTS, lang); }

  email(): string {
    const r = this.r;
    const u = r.pick([
      () => `${r.pick(EMAIL_FIRST)}.${r.pick(EMAIL_LAST)}`,
      () => `${r.pick(EMAIL_FIRST)}${r.pick(['', '_', '-'])}${r.pick(EMAIL_LAST)}${r.digits(r.int(0, 3))}`,
      () => `${r.pick(EMAIL_LAST)}${r.pick(EMAIL_FIRST)}${r.digits(r.int(2, 4))}`,
    ])();
    return `${u}@${r.pick(['example.com', 'example.org', 'example.net'])}`;
  }
  /** organization role / service mailbox (guide v3.1: email + optional) */
  roleEmail(): string {
    const r = this.r;
    return `${r.pick(['noreply', 'no-reply', 'support', 'service', 'info', 'help', 'billing', 'hr', 'team', 'hello', 'orders', 'cs'])}@${r.pick(['example.com', 'example.org', 'example.net'])}`;
  }
  /** street address of a business / public place (v3.1: text). Same shape as a personal one, minus the apartment. */
  bizAddress(lang: Lang): string {
    return this.address(lang).replace(/, Apt \d+[A-Z]/, '');
  }
  /** a business / public place name (store, branch, clinic, hotel, station …) */
  bizPlace(lang: Lang, kind?: 'store' | 'clinic' | 'hotel' | 'branch' | 'office'): string {
    const r = this.r;
    const k = kind ?? r.pick(['store', 'clinic', 'hotel', 'branch', 'office'] as const);
    if (lang === 'zh') {
      if (k === 'store') return `${r.pick(['麥穗超市', '栗光商城', '松果咖啡', '星砂便利店'])} ${r.pick(['民生', '中正', '光復', '文化', '成功'])}門市`;
      if (k === 'clinic') return `${r.pick(['禾安', '晴光', '青嵐', '松果'])}${r.pick(['診所', '聯合診所', '牙醫診所'])}`;
      if (k === 'hotel') return `${r.pick(['曉帆', '霧港', '鹿鳴', '藍杉'])}${r.pick(['大飯店', '商旅', '旅店'])}`;
      if (k === 'branch') return `${r.pick(['霧港銀行', '禾豐商銀', '青嵐銀行'])} ${r.pick(['城中', '松山', '板橋', '北屯'])}分行`;
      return `${this.company('zh')} ${r.pick(['總部', '台北辦公室', '研發中心'])}`;
    }
    if (k === 'store') return `${r.pick(['Mossline Grocer', 'Pinecove Market', 'Corner Store', 'Pinecone Café'])} #${r.int(100, 999)}`;
    if (k === 'clinic') return `${r.pick(['Fernvale', 'Ashcombe', 'Eastmere'])} ${r.pick(['Family Clinic', 'Dental', 'Urgent Care'])}`;
    if (k === 'hotel') return `${r.pick(['Halverton', 'Willowmere', 'Copperline'])} ${r.pick(['Inn', 'Grand Hotel', 'Suites'])}`;
    if (k === 'branch') return `${r.pick(['Quillbank', 'Harrowgate Savings', 'Ferncrest Bank'])} ${r.pick(CITY[1])} Branch`;
    return `${this.company('en')} ${r.pick(['HQ', 'Downtown Office', 'Studio'])}`;
  }
  phone(): string {
    const r = this.r;
    const p = r.chance(0.7) ? fakeMobile(r) : fakeLandline(r);
    if (r.chance(0.12)) {
      const d = '09' + r.digits(8);
      return r.pick([`${d.slice(0, 4)}-***-${d.slice(7)}`, `09**-***-${d.slice(7)}`, `${d.slice(0, 4)}***${d.slice(7)}`]);
    }
    return p;
  }
  address(lang: Lang): string {
    const r = this.r;
    if (lang === 'zh') return fakeAddress(r);
    const apt = r.chance(0.4) ? `, Apt ${r.int(1, 30)}${r.pick(['A', 'B', 'C', 'F'])}` : '';
    return `${r.int(10, 9899)} ${r.pick(EN_STREETS)} ${r.pick(['St', 'Ave', 'Rd', 'Ln', 'Blvd', 'Way'])}${apt}, ${r.pick(CITY[1])}${r.chance(0.5) ? ` ${r.pick(['NV', 'OR', 'WA', 'CO', 'ME', 'VT'])} ${r.digits(5)}` : ''}`;
  }
  birthday(lang: Lang): string {
    const r = this.r;
    if (lang === 'zh') return fakeBirthday(r);
    const y = r.int(1950, 2006);
    const m = r.int(1, 12);
    const d = r.int(1, 28);
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1] as string;
    return r.pick([`${mon} ${d}, ${y}`, `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}/${y}`, `${d} ${mon} ${y}`]);
  }
  plate(): string {
    const r = this.r;
    const L = () => r.pick('ABCDEFGHJKLMNPRSTUVWXYZ'.split(''));
    return r.pick([`${L()}${L()}${L()}-${r.digits(4)}`, `${r.digits(4)}-${L()}${L()}`, `${L()}${L()}-${r.digits(4)}`, `${L()}${L()}${L()}-${r.digits(3)}`]);
  }
  diagnosis(lang: Lang): string { return this.tp(DIAG, lang); }
  symptom(lang: Lang): string { return this.tp(SYMPT, lang); }
  idno(): string {
    const id = fakeTwId(this.r);
    return this.r.chance(0.25) ? maskMiddle(id, 3, 3) : id;
  }
  passport(): string {
    const r = this.r;
    const L = () => r.pick(B32.slice(0, 24).split(''));
    return r.pick([`3${r.digits(8)}`, `${L()}${L()}${r.digits(7)}`, `${L()}${L()}${r.digits(1)}***${r.digits(3)}`, `3${r.digits(2)}****${r.digits(3)}`]);
  }
  ssn(): string {
    const r = this.r;
    return r.pick([`9${r.digits(2)}-7${r.digits(1)}-${r.digits(4)}`, `•••-••-${r.digits(4)}`, `***-**-${r.digits(4)}`, `XXX-XX-${r.digits(4)}`]);
  }
  bankAccount(): string {
    const r = this.r;
    return r.pick([() => fakeBankAccount(r), () => fakeBankAccount(r), () => fakeMaskedAccount(r), () => `••••${r.digits(4)}`, () => `ending ${r.digits(4)}`])();
  }
  brokerAccount(): string { return fakeBrokerAccount(this.r); }
  card(): string {
    const r = this.r;
    return r.chance(0.55) ? fakeCard(r) : r.pick([() => fakeMaskedCard(r), () => `•••• ${r.digits(4)}`, () => `Card ending ${r.digits(4)}`])();
  }
  username(): string {
    const r = this.r;
    return r.pick([`${r.pick(EMAIL_FIRST)}${r.pick(['_', '.', ''])}${r.digits(r.int(2, 4))}`, `${r.pick(EMAIL_FIRST)}_${r.pick(EMAIL_LAST)}`, `u${r.digits(7)}`]);
  }
  handle(): string { return '@' + this.username(); }
  memberNo(): string {
    const r = this.r;
    return r.pick([`M${r.digits(9)}`, r.digits(10), `${r.pick(['VIP', 'GM', 'CX'])}-${r.digits(6)}`, this.mode === 'en' ? `ending ${r.digits(4)}` : `尾號 ${r.digits(4)}`]);
  }
  studentNo(): string { const r = this.r; return r.pick([`B${r.int(105, 114)}${r.digits(5)}`, `${r.int(108, 114)}${r.digits(6)}`, `S${r.digits(8)}`]); }
  employeeNo(): string { const r = this.r; return r.pick([`E${r.digits(5)}`, `EMP-${r.digits(4)}`, `${r.digits(6)}`]); }
  mrn(): string { const r = this.r; return r.pick([r.digits(8), `MRN-${r.digits(7)}`, `${r.digits(3)}-${r.digits(5)}`]); }
  household(): string { const r = this.r; return r.pick([`${r.digits(2)}-${r.digits(2)}-${r.digits(4)}-${r.digits(2)}-${r.digits(1)}`, r.digits(11), `H${r.digits(9)}`]); }
  flyer(): string { const r = this.r; return r.pick([r.digits(9), `${r.pick(['TW', 'KX', 'QZ'])}${r.digits(8)}`, `${r.digits(4)} ${r.digits(4)} ${r.digits(2)}`]); }
  mobileBarcode(): string {
    let s = '/';
    for (let i = 0; i < 7; i++) s += this.r.pick('0123456789ABCDEFGHJKLMNPQRSTUVWXYZ+-.'.split(''));
    return s;
  }
  password(): string {
    const r = this.r;
    return r.pick(['●', '•', '*', '●'])!.repeat(r.int(6, 12));
  }
  otp(): string { return this.r.digits(this.r.pick([4, 6, 6, 8])); }
  backupCode(): string {
    const r = this.r;
    let a = '';
    let b = '';
    for (let i = 0; i < 4; i++) { a += r.pick(B32.split('')).toLowerCase(); b += r.pick(B32.split('')).toLowerCase(); }
    return r.pick([`${r.digits(4)} ${r.digits(4)}`, `${a}-${b}`, `${r.digits(8)}`]);
  }
  payCode(): string { const r = this.r; return r.pick([`${r.digits(4)} ${r.digits(4)} ${r.digits(4)} ${r.digits(4)} ${r.digits(2)}`, r.digits(18), `${r.digits(6)}-${r.digits(6)}-${r.digits(6)}`]); }
  orderNo(): string { const r = this.r; return r.pick([`#${r.digits(8)}`, `${r.int(2024, 2026)}${r.digits(10)}`, `ORD-${r.digits(6)}`, `${B32[r.int(0, 23)]}${r.digits(9)}`]); }
  invoiceNo(): string { const r = this.r; const L = () => r.pick(B32.slice(0, 24).split('')); return r.pick([`${L()}${L()}-${r.digits(8)}`, `${L()}${L()}${r.digits(8)}`, `INV-${r.digits(6)}`]); }
  tracking(): string { const r = this.r; return r.pick([r.digits(12), `TW${r.digits(10)}`, `${r.digits(4)}-${r.digits(4)}-${r.digits(4)}`]); }
  ticketNo(): string { const r = this.r; return r.pick([`TCK-${r.digits(4)}`, `#${r.digits(5)}`, `${r.pick(['OPS', 'SUP', 'WEB'])}-${r.int(10, 9999)}`]); }

  amount(lo: number, hi: number, lang?: Lang, signed = false): string {
    const r = this.r;
    const l = lang ?? this.lang();
    let n = Math.round(lo * Math.pow(hi / lo, r.next()));
    if (signed && r.chance(0.45)) n = -n;
    const st: AmountStyle = l === 'en' ? r.pick<AmountStyle>(['dollar', 'dollar', 'usd', 'plain']) : r.pick<AmountStyle>(['ntd_prefix', 'ntd_suffix', 'twd', 'plain', 'dollar']);
    const s = fmtAmount(r, n, st, st === 'usd' ? 2 : r.chance(0.2) ? 2 : 0);
    return signed && n > 0 && r.chance(0.6) ? '+' + s : s;
  }
  time(lang: Lang): string {
    const r = this.r;
    const h = r.int(0, 23);
    const m = String(r.int(0, 59)).padStart(2, '0');
    if (lang === 'zh') return r.pick([`${String(h).padStart(2, '0')}:${m}`, `${h < 12 ? '上午' : '下午'} ${h % 12 || 12}:${m}`, `${r.int(1, 59)} 分鐘前`, '昨天', `${r.int(2, 6)} 小時前`, '剛剛']);
    return r.pick([`${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`, `${String(h).padStart(2, '0')}:${m}`, `${r.int(1, 59)}m ago`, 'Yesterday', `${r.int(2, 6)}h ago`, 'now']);
  }
  date(lang: Lang): string {
    const r = this.r;
    const y = r.int(2024, 2026);
    const m = r.int(1, 12);
    const d = r.int(1, 28);
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1] as string;
    if (lang === 'zh') return r.pick([`${y}/${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`, `${m}/${d}`, `${m}月${d}日`, `${y - 1911}/${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`]);
    return r.pick([`${mon} ${d}`, `${mon} ${d}, ${y}`, `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`, `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`]);
  }
}

/** Value + truth kind for a field key, as shown on a display page (not a form). */
export function V(e: Env, key: WordKey, lang: Lang): [string, TruthKind] {
  const r = e.r;
  switch (key) {
    case 'name': case 'emergency': case 'recipient': case 'assignee': return [e.name(lang), 'pii_value'];
    case 'idno': return [e.idno(), 'id_number'];
    case 'passport': return [e.passport(), 'id_number'];
    case 'ssn': return [e.ssn(), 'id_number'];
    case 'birthday': return [e.birthday(lang), 'pii_value'];
    case 'phone': return [e.phone(), 'phone'];
    case 'email': return [e.email(), 'email'];
    case 'address': return [e.address(lang), 'pii_value'];
    case 'plate': return [e.plate(), 'pii_value'];
    case 'diagnosis': return [e.diagnosis(lang), 'pii_value'];
    case 'symptom': return [e.symptom(lang), 'pii_value'];
    case 'account': return [e.bankAccount(), 'account'];
    case 'broker': return [e.brokerAccount(), 'account'];
    case 'username': return [r.chance(0.4) ? e.handle() : e.username(), 'account'];
    case 'member': return [e.memberNo(), 'account'];
    case 'customer': return [r.pick([`C${r.digits(8)}`, r.digits(9), `CUS-${r.digits(5)}`]), 'account'];
    case 'student': return [e.studentNo(), 'account'];
    case 'employee': return [e.employeeNo(), 'account'];
    case 'mrn': return [e.mrn(), 'account'];
    case 'household': return [e.household(), 'account'];
    case 'flyer': return [e.flyer(), 'account'];
    case 'barcode': return [e.mobileBarcode(), 'account'];
    case 'card': return [e.card(), 'card'];
    case 'password': case 'meetingPw': return [key === 'meetingPw' && r.chance(0.6) ? r.digits(6) : e.password(), 'password'];
    case 'otp': return [e.otp(), 'password'];
    case 'backup': return [e.backupCode(), 'password'];
    case 'payCode': return [e.payCode(), 'password'];
    case 'balance': case 'storedValue': case 'deposit': return [e.amount(100, 900000, lang), 'balance_labeled'];
    case 'availCredit': return [e.amount(2000, 300000, lang), 'balance_labeled'];
    case 'transferLeft': return [e.amount(10000, 2000000, lang), 'balance_labeled'];
    case 'marketValue': case 'totalAssets': return [e.amount(10000, 9000000, lang), 'balance_labeled'];
    case 'points': return [`${r.int(0, 98000).toLocaleString('en-US')}${r.chance(0.4) ? (lang === 'zh' ? ' 點' : ' pts') : ''}`, 'balance_labeled'];
    case 'creditLimit': return [e.amount(20000, 800000, lang), 'other_amount'];
    case 'amountDue': case 'total': case 'applyAmount': return [e.amount(100, 90000, lang), 'other_amount'];
    case 'fee': return [e.amount(10, 300, lang), 'other_amount'];
    case 'price': case 'amount': return [e.amount(20, 50000, lang), 'other_amount'];
    case 'salary': return [e.amount(28000, 180000, lang), 'other_amount'];
    case 'income': return [e.amount(300000, 3000000, lang), 'other_amount'];
    case 'pnl': return [e.amount(50, 300000, lang, true), 'other_amount'];
    case 'tax': return [e.amount(5, 9000, lang), 'other_amount'];
    case 'rate': return [`${(r.int(2800, 3400) / 100).toFixed(r.pick([2, 3, 4]))}`, 'other_amount'];
    case 'orderNo': return [e.orderNo(), 'text'];
    case 'invoiceNo': return [e.invoiceNo(), 'text'];
    case 'tracking': return [e.tracking(), 'text'];
    case 'ticketNo': return [e.ticketNo(), 'text'];
    case 'bookingRef': return [Array.from({ length: 6 }, () => r.pick(B32.split(''))).join(''), 'text'];
    case 'seat': return [`${r.int(1, 58)}${r.pick(['A', 'C', 'D', 'G', 'K'])}`, 'text'];
    case 'meetingId': return [`${r.digits(3)} ${r.digits(4)} ${r.digits(4)}`, 'text'];
    case 'occupation': return [e.job(lang), 'text'];
    case 'company': return [e.company(lang), 'text'];
    case 'location': return [e.city(lang), 'text'];
    case 'branch': return [lang === 'zh' ? `${r.pick(['城中', '松山', '板橋', '中壢', '北屯', '苓雅', '新竹科園'])}分行` : `${r.pick(CITY[1])} Branch`, 'text'];
    case 'dept': return [e.dept(lang), 'text'];
    case 'medicine': return [r.pick(MEDS), 'text'];
    case 'dose': return [lang === 'zh' ? r.pick(['每日三次 飯後', '每日一次 睡前', '需要時服用', '每 8 小時一次']) : r.pick(['3x daily after meals', 'Once at bedtime', 'As needed', 'Every 8 hours']), 'text'];
    case 'date': case 'nextVisit': case 'due': return [e.date(lang), 'text'];
    case 'time': return [e.time(lang), 'text'];
    case 'status': return [e.t(['處理中', '已完成', '待審核', '已出貨', '已取消'], ['Pending', 'Done', 'In review', 'Shipped', 'Cancelled'], lang), 'text'];
    case 'tier': return [e.t(['金卡', '白金會員', '一般會員', '鑽石卡'], ['Gold', 'Platinum', 'Basic', 'Premier'], lang), 'text'];
    case 'qty': return [String(r.int(1, 2000)), 'text'];
    case 'product': return [e.product(lang), 'text'];
    case 'symbol': return [r.pick([String(r.int(1101, 9958)), `${r.pick(B32.slice(0, 24).split(''))}${r.pick(B32.slice(0, 24).split(''))}${r.pick(B32.slice(0, 24).split(''))}`]), 'text'];
    case 'bank': return [lang === 'zh' ? `${r.pick(['霧港銀行', '禾豐商銀', '青嵐銀行', '鹿港信合社'])} (${r.digits(3)})` : `${r.pick(['Quillbank', 'Harrowgate Savings', 'Ferncrest Bank'])} (${r.digits(3)})`, 'text'];
    default: return [e.t(['一般', '預設', '標準'], ['Default', 'Standard', 'Normal'], lang), 'text'];
  }
}

/** Value + kind for a field of a personal-data entry form (guide: every input value there is masked). */
export function formValue(e: Env, key: WordKey, lang: Lang): [string, TruthKind] {
  const r = e.r;
  const [v, k] =
    key === 'gender' ? [e.t(['男', '女', '不透露'], ['Male', 'Female', 'Prefer not to say'], lang), 'text' as TruthKind]
      : key === 'nationality' ? [e.t(['中華民國', '日本', '馬來西亞'], ['Taiwan', 'Canada', 'Japan'], lang), 'text' as TruthKind]
        : key === 'occupation' && r.chance(0.3) ? [e.t(['軍公教', '服務業', '學生', '自由業'], ['Public sector', 'Retail', 'Student', 'Self-employed'], lang), 'text' as TruthKind]
          : V(e, key, lang);
  const sensitive = ['id_number', 'phone', 'email', 'account', 'card', 'password', 'pii_value'].includes(k);
  return [v, sensitive ? k : 'input_value'];
}
