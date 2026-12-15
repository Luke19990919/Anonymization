/**
 * z7 領域假資料：社區、旅宿、住戶戶號、房號、車牌、證件、門禁卡、裝置識別碼……
 * 全部隨機組合；名稱皆為虛構。email 只用 example.com / example.org / example.net。
 */
import { Rng, fakeTwId, maskMiddle, fakeMobile, fakeLandline, fakeName, fakeCard, withCommas } from '../fake.js';
import type { Page } from './core.js';

export const pad2 = (n: number): string => String(n).padStart(2, '0');

export const COMMUNITIES = ['晴川苑', '雲棲苑', '青禾居', '沐光邸', '橡木灣', '星澄苑', '拾光大廈', '鷺岸華廈', '栖霞苑', '松間集', '綠蔭里', '澄湖大第'];
export const COMMUNITIES_EN = ['Clearbrook Residences', 'Cloudrest Court', 'Greenstalk House', 'Oakbay Towers', 'Starlit Gardens', 'Heron Bank', 'Pinegrove Place'];
export const PM_COMPANIES = ['安居物業管理', '恆寧物業', '晨禾公寓大廈管理', '澄心保全物業', '禾豐物業顧問'];
export const SYS_COMMUNITY = ['社區管家 Pro', 'DomusDesk', '安居通 後台', '樓管雲', 'ResiOps'];
export const HOTELS: [string, string][] = [
  ['Lumen Harbor Hotel', '澄港酒店'],
  ['Maple Lantern Inn', '楓燈旅店'],
  ['Driftwood Hostel', '漂木青旅'],
  ['Sora Stay', '空宿'],
  ['Cloudpine Suites', '雲松商旅'],
  ['Tidewell Hotel', '潮井飯店'],
  ['Pebble & Pine', '石松小旅'],
  ['Saltlight Resort', '鹽光度假村'],
];
export const SYS_HOTEL = ['FrontLine PMS', 'KeyNest', 'HostDesk', 'Roomwise', 'InnSight'];
export const CARRIERS = ['鴿遞宅配', '綠鷺物流', '順途快遞', 'Parcelia', '嘉運通', '雲雀郵遞', '速送超商取件'];
export const VENDORS = ['永固水電行', '明亮機電', '安心消防設備', '青峰清潔', '大成電梯', '捷修工程', '晴天防水'];
export const OTAS = ['TripNest', 'StayFinder', 'Direct', 'Walk-in', 'Corporate', 'Phone', 'RoamBook'];

export const EN_FIRST = ['Emily', 'Daniel', 'Sofia', 'Lucas', 'Hannah', 'Ethan', 'Chloe', 'Noah', 'Olivia', 'Mateo', 'Aiko', 'Haruto', 'Minji', 'Jisoo', 'Priya', 'Arjun', 'Lena', 'Felix', 'Nora', 'Oscar', 'Yuki', 'Thanh', 'Marta', 'Ivan'];
export const EN_LAST = ['Carter', 'Novak', 'Moreau', 'Fischer', 'Sato', 'Tanaka', 'Kim', 'Park', 'Nguyen', 'Silva', 'Okafor', 'Lindqvist', 'Rossi', 'Patel', 'Kowalski', 'Brennan', 'Yamada', 'Choi', 'Haddad', 'Larsen', 'Tran', 'Ortega'];

/** 外籍旅客姓名，多種 PMS 格式 */
export function enName(r: Rng, fmt = r.int(0, 3)): string {
  const f = r.pick(EN_FIRST);
  const l = r.pick(EN_LAST);
  switch (fmt) {
    case 0:
      return `${f} ${l}`;
    case 1:
      return `${l.toUpperCase()}/${f.toUpperCase()}`;
    case 2:
      return `${l}, ${f}`;
    default:
      return `${l.toUpperCase()} ${f}`;
  }
}

/** 旅客姓名：本國或外籍 */
export function guestName(r: Rng, fmt?: number): string {
  return r.chance(0.55) ? fakeName(r) : enName(r, fmt);
}

/** 員工稱呼：全名或「姓 + 職稱」 */
export function staffName(r: Rng, en = false): string {
  if (en) return r.chance(0.6) ? `${r.pick(EN_FIRST)} ${r.pick(EN_LAST)[0]}.` : `${r.pick(EN_FIRST)} ${r.pick(EN_LAST)}`;
  return fakeName(r);
}

export function honorific(r: Rng): string {
  return fakeName(r).slice(0, 1) + r.pick(['先生', '小姐', '太太', '媽媽', '伯伯']);
}

const EMAIL_LOCAL = ['amy', 'ken', 'yuchen', 'mei', 'jason', 'lin', 'chen', 'wang', 'hsu', 'tsai', 'sato', 'kim', 'emily', 'noah', 'priya', 'lena', 'felix', 'huang'];
export function email(r: Rng): string {
  const u = r.pick(EMAIL_LOCAL) + r.pick(['', '.', '_']) + r.pick(EMAIL_LOCAL) + r.digits(r.int(0, 3));
  return `${u}@${r.pick(['example.com', 'example.org', 'example.net'])}`;
}
export function roleEmail(r: Rng): string {
  return `${r.pick(['frontdesk', 'service', 'info', 'noreply', 'reservations', 'mgmt'])}@${r.pick(['example.com', 'example.org', 'example.net'])}`;
}

export function phone(r: Rng): string {
  return r.chance(0.8) ? fakeMobile(r) : fakeLandline(r);
}
export function intlPhone(r: Rng): string {
  return r.pick([
    `+81 90-${r.digits(4)}-${r.digits(4)}`,
    `+82 10-${r.digits(4)}-${r.digits(4)}`,
    `+1 (415) 555-01${r.digits(2)}`,
    `+44 7700 900${r.digits(3)}`,
    `+65 9${r.digits(3)} ${r.digits(4)}`,
    `+852 9${r.digits(3)} ${r.digits(4)}`,
  ]);
}
export function maskedPhone(r: Rng): string {
  const m = '09' + r.digits(8);
  return r.pick([`${m.slice(0, 4)}-***-${m.slice(7)}`, `${m.slice(0, 4)}***${m.slice(7)}`, `09**-***-${m.slice(7)}`, `•••• ${m.slice(7)}`]);
}

export function twIdMasked(r: Rng): string {
  const id = fakeTwId(r);
  return r.pick([maskMiddle(id, 3, 3), maskMiddle(id, 4, 2), maskMiddle(id, 1, 4, '•')]);
}
export function passport(r: Rng): string {
  return r.pick([`${r.pick(['TK', 'TR', 'MZ', 'XN', 'TZ'])}${r.digits(7)}`, `M${r.digits(8)}`, r.digits(9), `${r.pick(['C', 'E', 'P'])}${r.digits(8)}`]);
}
export function passportMasked(r: Rng): string {
  const p = passport(r);
  return maskMiddle(p, 2, 3);
}

/** 社區戶號（每個畫面固定一種格式） */
export function unitCode(r: Rng, fmt: number): string {
  const b = r.pick(['A', 'B', 'C', 'D', 'E']);
  const f = r.int(2, 21);
  const n = r.int(1, 6);
  switch (fmt % 5) {
    case 0:
      return `${b}${f}-${n}`;
    case 1:
      return `${b}-${pad2(f)}F-${n}`;
    case 2:
      return `${b}棟${f}F-${n}`;
    case 3:
      return `${b}${pad2(f)}0${n}`;
    default:
      return `${f}F-${n}`;
  }
}

/** 旅館房號 */
export function roomNo(r: Rng): string {
  return `${r.int(2, 18)}${pad2(r.int(1, 32))}`;
}
export const ROOM_TYPES = ['DLX-K', 'DLX-T', 'SUP-Q', 'STD-T', 'FAM-4', 'STE-K', 'DORM-6', 'TWN'];
export const ROOM_TYPES_ZH = ['豪華雙人房', '豪華雙床房', '高級客房', '標準雙床房', '家庭四人房', '套房', '六人床位', '雙床房'];

export function plate(r: Rng): string {
  const L = () => String.fromCharCode(65 + r.int(0, 25)).replace(/[IO]/, 'K');
  switch (r.int(0, 4)) {
    case 0:
      return `${L()}${L()}${L()}-${r.digits(4)}`;
    case 1:
      return `${r.digits(4)}-${L()}${L()}`;
    case 2:
      return `${L()}${L()}${L()}-${r.digits(3)}`;
    case 3:
      return `E${L()}${L()}-${r.digits(4)}`;
    default:
      return `${L()}${L()}-${r.digits(4)}`;
  }
}

export function cardUid(r: Rng): string {
  const hex = () => r.int(0, 255).toString(16).toUpperCase().padStart(2, '0');
  return r.pick([
    () => `04${hex()}${hex()}${hex()}${hex()}${hex()}${hex()}`,
    () => r.digits(10),
    () => `${hex()}:${hex()}:${hex()}:${hex()}`,
    () => `${r.digits(3)}-${r.digits(5)}`,
  ])();
}

export function ip(r: Rng): string {
  return r.pick([
    () => `192.168.${r.int(0, 60)}.${r.int(2, 254)}`,
    () => `10.${r.int(0, 30)}.${r.int(0, 255)}.${r.int(2, 254)}`,
    () => `172.${r.int(16, 31)}.${r.int(0, 255)}.${r.int(2, 254)}`,
  ])();
}
export function mac(r: Rng): string {
  const hex = () => r.int(0, 255).toString(16).padStart(2, '0');
  const parts = [hex(), hex(), hex(), hex(), hex(), hex()];
  return r.chance(0.6) ? parts.join(':') : parts.join('-').toUpperCase();
}
export function serialNo(r: Rng): string {
  const L = () => String.fromCharCode(65 + r.int(0, 25));
  return r.pick([`SN${r.digits(10)}`, `${L()}${L()}${r.digits(2)}${L()}${r.digits(6)}`, `${r.digits(4)}-${r.digits(4)}-${L()}${r.digits(3)}`]);
}

export function empId(r: Rng): string {
  return r.pick([`EMP-${r.digits(4)}`, `S${r.digits(5)}`, `G-${r.digits(3)}`, `HK${r.digits(3)}`, `FD-${r.digits(4)}`]);
}
export function username(r: Rng): string {
  return `${r.pick(['fd', 'guard', 'hk', 'mgr', 'ops', 'night'])}_${r.pick(['chen', 'lin', 'wang', 'hsu', 'tsai', 'liu', 'kao', 'yeh'])}${r.digits(2)}`;
}
export function loyaltyNo(r: Rng): string {
  return r.pick([`LH${r.digits(8)}`, `${r.digits(4)} ${r.digits(4)} ${r.digits(2)}`, `M-${r.digits(7)}`]);
}
export function virtualAcct(r: Rng): string {
  return r.pick([`${r.digits(4)}-${r.digits(4)}-${r.digits(4)}-${r.digits(2)}`, r.digits(14), `95${r.digits(12)}`]);
}
export function confNo(r: Rng): string {
  return r.pick([`RSV${r.digits(7)}`, `${r.pick(['TN', 'SF', 'RB'])}-${r.digits(8)}`, `${r.digits(6)}${String.fromCharCode(65 + r.int(0, 25))}`]);
}
export function pickupCode(r: Rng): string {
  return r.pick([r.digits(6), `${r.digits(3)} ${r.digits(3)}`, r.digits(4), r.digits(8)]);
}
export function tracking(r: Rng): string {
  return r.pick([r.digits(12), `${r.digits(4)}-${r.digits(4)}-${r.digits(4)}`, `TW${r.digits(10)}`, `${r.digits(10)}`]);
}
export function cardMasked(r: Rng): string {
  const t = r.digits(4);
  return r.pick([`Visa ••••${t}`, `MC •••• ${t}`, `JCB ****${t}`, `**** **** **** ${t}`, `末四碼 ${t}`, `VI ••••${t}`]);
}
export function cardFull(r: Rng): string {
  return fakeCard(r);
}
export function cardExpiry(r: Rng): string {
  return `${pad2(r.int(1, 12))}/${r.int(27, 31)}`;
}
export function wifiPass(r: Rng): string {
  return `${r.pick(['lumen', 'maple', 'harbor', 'stay', 'pine', 'tide', 'sora'])}${r.pick(['', '-', '_'])}${r.digits(4)}${r.pick(['', '!', '#'])}`;
}
export function doorPin(r: Rng): string {
  return r.pick([`${r.digits(4)}#`, r.digits(6), `*${r.digits(5)}`, `${r.digits(4)}`]);
}

/** 日期 */
export function date(r: Rng, fmt: number, month?: number, day?: number): string {
  const m = month ?? r.int(1, 12);
  const d = day ?? r.int(1, 28);
  const y = 2026;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  switch (fmt % 5) {
    case 0:
      return `${y}/${pad2(m)}/${pad2(d)}`;
    case 1:
      return `${pad2(m)}/${pad2(d)}`;
    case 2:
      return `${y}-${pad2(m)}-${pad2(d)}`;
    case 3:
      return `${MON[m - 1]} ${d}`;
    default:
      return `${d} ${MON[m - 1]} ${y}`;
  }
}
export function hhmm(r: Rng, h0 = 0, h1 = 23): string {
  return `${pad2(r.int(h0, h1))}:${pad2(r.int(0, 59))}`;
}

/** 金額 */
export function ntd(r: Rng, n: number, style = r.int(0, 3)): string {
  const v = withCommas(n);
  return [`NT$ ${v}`, `$${v}`, `${v} 元`, `NT$${v}`, v][style % 5] as string;
}
export function money(p: Page, n: number, dec = 0): string {
  const v = withCommas(n, dec);
  return p.lang === 'en' ? p.r.pick([`NT$ ${v}`, `TWD ${v}`, `$${v}`]) : p.r.pick([`NT$ ${v}`, `$${v}`, `${v} 元`, `NT$${v}`]);
}

export function sizeTag(r: Rng, zh: boolean): string {
  return zh ? r.pick(['小', '中', '大', '特大', '冷藏', '信件']) : r.pick(['S', 'M', 'L', 'XL', 'Chilled', 'Letter']);
}

/** 健康相關備註（特種個資 → pii_value） */
export const HEALTH_NOTES_ZH = ['對花生過敏', '行動不便需輪椅', '氣喘，需無菸樓層', '糖尿病，冰箱放胰島素', '孕婦，避免香氛', '剛開完刀，需協助搬行李', '聽障，請以簡訊聯繫', '對羽絨過敏'];
export const HEALTH_NOTES_EN = ['Peanut allergy', 'Wheelchair user', 'Asthma – non-smoking floor', 'Diabetic, insulin in fridge', 'Pregnant, no fragrance', 'Hearing impaired – text only', 'Allergic to feathers', 'Post-surgery, needs help with bags'];
/** 一般偏好（不是個資 → text） */
export const PREF_ZH = ['高樓層', '遠離電梯', '加床', '嬰兒床', '素食早餐', '安靜房', '雙床', '晚退房'];
export const PREF_EN = ['High floor', 'Away from lift', 'Extra bed', 'Baby cot', 'Vegetarian breakfast', 'Quiet room', 'Twin beds', 'Late check-out'];

export { fakeTwId, fakeName, fakeMobile, fakeLandline, maskMiddle };
