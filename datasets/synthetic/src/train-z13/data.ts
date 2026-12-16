/**
 * z13 旅遊業假資料。全部是隨機組合或虛構名稱，不對應任何真實個人或公司。
 * email 只用 example.com／example.org／example.net（不用子網域）。
 */
import { Rng, fakeName, fakeNameEn, fakeTwId, fakeMobile, fakeLandline, fakeBirthday, fakeAddress, fakeCard, fakeBankAccount, withCommas, maskMiddle, luhnCheckDigit } from '../fake.js';

export { fakeName, fakeNameEn, fakeTwId, fakeMobile, fakeLandline, fakeBirthday, fakeAddress, fakeCard, fakeBankAccount, withCommas, maskMiddle };

const SUR_EN = ['CHEN', 'LIN', 'HUANG', 'CHANG', 'LEE', 'WANG', 'WU', 'LIU', 'TSAI', 'YANG', 'HSU', 'CHENG', 'HSIEH', 'KUO', 'HUNG', 'TSENG', 'CHIU', 'LIAO', 'LAI', 'CHOU', 'SU', 'YEH', 'CHUANG', 'LU', 'KAO'];
const SYL = ['YI', 'CHUN', 'MING', 'HAO', 'TING', 'WEI', 'JIA', 'YU', 'HSIN', 'PEI', 'CHIEH', 'KUAN', 'SHU', 'FEN', 'PO', 'LING', 'HUI', 'TZU', 'HAN', 'AN', 'CHI', 'JUNG', 'YEN', 'HSUAN', 'TSUNG', 'WEN'];
const FIRST_EN = ['Amy', 'Ken', 'Jason', 'Mei', 'Kevin', 'Iris', 'Tony', 'Grace', 'Vivian', 'Eric', 'Joyce', 'Leo', 'Ivy', 'Sean', 'Wendy', 'Alan', 'Cindy', 'Ray'];
const LAST_EN = ['Chen', 'Lin', 'Huang', 'Wang', 'Tsai', 'Hsu', 'Chang', 'Liu', 'Yang', 'Kuo', 'Lai', 'Chou'];

export function givenEn(r: Rng): string {
  const a = r.pick(SYL);
  const b = r.pick(SYL);
  return r.chance(0.4) ? `${a}-${b}` : `${a}${b}`;
}
export function surEn(r: Rng): string {
  return r.pick(SUR_EN);
}
/** 護照格式英文名：CHEN/YICHUN MS */
export function passName(r: Rng, title = true): string {
  const t = r.pick(['MR', 'MS', 'MRS', 'MISS', 'MSTR', 'MR', 'MS']);
  return `${surEn(r)}/${givenEn(r)}${title ? ' ' + t : ''}`;
}
/** 一般寫法英文名：Yi-Chun Chen */
export function westName(r: Rng): string {
  const g = givenEn(r).toLowerCase().replace(/(^|-)([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase());
  const s = surEn(r);
  return `${g} ${s[0]}${s.slice(1).toLowerCase()}`;
}
/** 員工的英文暱稱＋姓（Amy Lin）。 */
export function staffEn(r: Rng): string {
  return `${r.pick(FIRST_EN)} ${r.pick(LAST_EN)}`;
}
export function staffName(r: Rng, zh: boolean): string {
  return zh && r.chance(0.7) ? fakeName(r) : staffEn(r);
}
export function anyName(r: Rng, zh: boolean): string {
  return zh ? (r.chance(0.8) ? fakeName(r) : westName(r)) : r.chance(0.6) ? westName(r) : fakeNameEn(r);
}

// ---------- 證件 ----------
/** 中華民國護照號碼：9 碼數字。 */
export function twPassport(r: Rng): string {
  return r.pick(['3', '3', '3', '2']) + r.digits(8);
}
export function foreignPassport(r: Rng): string {
  return r.pick(['E', 'K', 'P', 'C', 'G', 'N']) + r.digits(r.pick([7, 8]));
}
export function passport(r: Rng): string {
  return r.chance(0.8) ? twPassport(r) : foreignPassport(r);
}
export function maskPassport(r: Rng, p: string): string {
  return r.pick([maskMiddle(p, 2, 3), maskMiddle(p, 0, 4), maskMiddle(p, 3, 2, '•')]);
}
export function maskTwId(r: Rng, id: string): string {
  return r.pick([maskMiddle(id, 3, 3), maskMiddle(id, 1, 4), maskMiddle(id, 4, 2, '•')]);
}
/** 簽證號碼（發給特定個人的證件號碼 → account，見 README）。 */
export function visaNo(r: Rng): string {
  return r.pick([`V${r.digits(8)}`, `${r.pick(['A', 'B', 'K', 'M'])}${r.digits(7)}`, `${r.digits(2)}${r.pick(['TW', 'AB'])}${r.digits(6)}`]);
}
/** 簽證申請收件編號（指向一份申請，text）。 */
export function visaAppRef(r: Rng): string {
  return r.pick([`VA${r.digits(2)}-${r.digits(6)}`, `APP${r.digits(9)}`, `ETA-${r.digits(4)}-${r.digits(4)}`]);
}

// ---------- 編號 ----------
const PNR_CH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function pnr(r: Rng): string {
  let s = '';
  for (let i = 0; i < 6; i++) s += PNR_CH[r.int(0, PNR_CH.length - 1)] as string;
  return s;
}
export function ticketNo(r: Rng, prefix: string): string {
  return r.pick([`${prefix}-${r.digits(10)}`, `${prefix}${r.digits(10)}`, `${prefix} ${r.digits(10)}`]);
}
export function ffNo(r: Rng, code: string): string {
  return r.pick([`${code}${r.digits(9)}`, `${code} ${r.digits(8)}`, r.digits(10)]);
}
export function memberNo(r: Rng): string {
  return r.pick([`M${r.digits(9)}`, `VIP${r.digits(7)}`, `TC-${r.digits(8)}`, r.digits(10)]);
}
export function custNo(r: Rng): string {
  return r.pick([`C${r.digits(8)}`, `CU-${r.digits(6)}`, `K${r.digits(7)}`]);
}
export function staffUser(r: Rng): string {
  return `${r.pick(['tc', 'ops', 'agt', 'tk', 'visa', 'acc'])}${r.pick(['_', '.', ''])}${r.pick(['lin', 'chen', 'wang', 'amy', 'ken', 'iris', 'leo', 'hsu', 'tsai'])}${r.digits(r.int(1, 3))}`;
}
export function empNo(r: Rng): string {
  return r.pick([`E${r.digits(5)}`, `TS-${r.digits(4)}`, `${r.digits(6)}`, `EMP${r.digits(4)}`]);
}
export function leaderLicense(r: Rng): string {
  return r.pick([`領華字第${r.digits(6)}號`, `華領 ${r.digits(6)}`, `TL-${r.digits(6)}`, `外領 ${r.digits(6)}`]);
}
export function bookingNo(r: Rng): string {
  return r.pick([`BK${r.digits(4)}-${r.digits(4)}`, `OR${r.digits(8)}`, `${r.digits(2)}12${r.digits(5)}`, `R-${r.digits(7)}`]);
}
export function invoiceNo(r: Rng): string {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  return `${L[r.int(0, 23)]}${L[r.int(0, 23)]}-${r.digits(8)}`;
}
export function receiptNo(r: Rng): string {
  return r.pick([`RC${r.digits(8)}`, `收${r.digits(7)}`, `RCPT-${r.digits(6)}`]);
}
export function supplierInv(r: Rng): string {
  return r.pick([`INV-${r.digits(2)}${r.digits(4)}`, `HB${r.digits(6)}`, `SI/${r.digits(4)}/${r.digits(3)}`, `${r.digits(8)}`]);
}
export function virtualAcct(r: Rng): string {
  const d = r.digits(14);
  return r.pick([d, `${d.slice(0, 4)}-${d.slice(4, 8)}-${d.slice(8)}`, `${d.slice(0, 5)} ${d.slice(5)}`]);
}
export function policyNo(r: Rng): string {
  return r.pick([`TP${r.digits(10)}`, `${r.digits(4)}-${r.digits(7)}`, `TA${r.digits(2)}${r.pick(['A', 'B'])}${r.digits(7)}`]);
}
export function bagTag(r: Rng, code: string): string {
  return `${code}${r.digits(6)}`;
}
export function hotelConf(r: Rng): string {
  return r.pick([`HC${r.digits(7)}`, `${r.digits(9)}`, `CNF-${r.digits(5)}`]);
}
export function plate(r: Rng): string {
  return r.pick([
    `${r.pick(['KKA', 'KKB', 'AAB', 'KAA', 'EAL', 'KAB', 'AFA'])}-${r.digits(4)}`,
    `${r.digits(3)}-${r.pick(['AA', 'AB', 'FX', 'KC'])}`,
    `${r.pick(['品川', '札幌', '大阪', '那覇'])} ${r.digits(3)} ${r.pick(['あ', 'か', 'さ'])} ${r.digits(2)}-${r.digits(2)}`,
  ]);
}
export function fleetNo(r: Rng): string {
  return r.pick([`#${r.pick(['A', 'B', 'C'])}-${r.int(1, 40)}`, `F-${String(r.int(1, 99)).padStart(2, '0')}`, `Unit ${r.int(10, 88)}`]);
}
export function cardLast4(r: Rng): string {
  return r.digits(4);
}
export function maskedCardTravel(r: Rng): string {
  const t = r.digits(4);
  return r.pick([`•••• ${t}`, `**** **** **** ${t}`, `VISA ****${t}`, `MC xxxx${t}`, `JCB •••• ${t}`, `XXXXXXXXXXXX${t}`]);
}
export function testCard16(r: Rng): string {
  const prefix = r.pick(['411111', '400000', '555555', '356600']);
  const body = prefix + r.digits(15 - prefix.length);
  return body + String(luhnCheckDigit(body));
}
export function maskPhone(r: Rng, m: string): string {
  let d = m.replace(/\D/g, '');
  if (d.startsWith('886')) d = '0' + d.slice(3);
  const tail = d.slice(-3);
  return r.pick([`09**-***-${tail}`, `${d.slice(0, 4)}-***-${tail}`, `•••• ••• ${tail}`]);
}
export function ext(r: Rng): string {
  return r.pick([`#${r.int(100, 899)}`, `分機 ${r.int(100, 8999)}`, `ext. ${r.int(100, 8999)}`]);
}
export function otp(r: Rng): string {
  return r.digits(6);
}
export function ip(r: Rng): string {
  return r.pick([`10.${r.int(0, 40)}.${r.int(0, 255)}.${r.int(2, 254)}`, `192.168.${r.int(0, 20)}.${r.int(2, 254)}`, `172.${r.int(16, 31)}.${r.int(0, 255)}.${r.int(2, 254)}`]);
}

// ---------- email（只用 example.com／.org／.net）----------
const MAIL_USERS = ['amy', 'ken', 'yichun', 'mei', 'jason', 'lin', 'chen', 'wang', 'hsu', 'tsai', 'iris', 'leo', 'peiyu', 'kuan', 'tingting', 'hao'];
export const MAIL_DOMAINS = ['example.com', 'example.org', 'example.net'] as const;
export function email(r: Rng): string {
  const u = r.pick(MAIL_USERS) + r.pick(['', '.', '_']) + r.pick(MAIL_USERS) + r.digits(r.int(0, 3));
  return `${u}@${r.pick(MAIL_DOMAINS)}`;
}
export function roleEmail(r: Rng): string {
  return `${r.pick(['service', 'ticketing', 'visa', 'groups', 'booking', 'accounting', 'noreply', 'info', 'ops'])}@${r.pick(MAIL_DOMAINS)}`;
}

// ---------- 組織與產品（虛構）----------
export const AGENCIES = ['雲帆旅行社', '晨星國際旅行社', '青嵐旅遊', '海鷗假期', '金穗旅行社', '遠颺旅遊', '映月旅行社', '橘子洲旅遊'];
export const AGENCIES_EN = ['Bluewake Travel', 'Pinecrest Tours', 'Lumen Holidays', 'Northgale Journeys', 'Saffron Road Travel', 'Kitecloud Tours'];
export const BRANCHES = ['台北總公司', '新竹分公司', '台中分公司', '高雄分公司', '桃園營業所', '板橋營業所', '台南分公司'];
export const BRANCHES_EN = ['Taipei HQ', 'Hsinchu Branch', 'Taichung Branch', 'Kaohsiung Branch', 'Taoyuan Office', 'Tainan Branch'];
export type Airline = { zh: string; en: string; code: string; prefix: string };
export const AIRLINES: readonly Airline[] = [
  { zh: '華翔航空', en: 'Formosa Wings', code: 'FW', prefix: '781' },
  { zh: '碧海航空', en: 'Jadesea Air', code: 'JZ', prefix: '612' },
  { zh: '北辰航空', en: 'Polaris Airways', code: 'PX', prefix: '905' },
  { zh: '晴空航空', en: 'Clearsky Airlines', code: 'CY', prefix: '577' },
  { zh: '櫻嶺航空', en: 'Sakura Ridge Air', code: 'SR', prefix: '643' },
];
export type Hotel = { zh: string; en: string; city: string; addr: string; tel: string };
export function hotel(r: Rng): Hotel {
  return r.pick<Hotel>([
    { zh: '晴海飯店', en: 'Harbor Breeze Hotel', city: '札幌', addr: '北5条西2-11 札幌市中央区', tel: '+81-11-' + r.digits(3) + '-' + r.digits(4) },
    { zh: '櫻苑旅館', en: 'Sakura Garden Inn', city: '京都', addr: '下京区烏丸通七条下ル 4-18', tel: '+81-75-' + r.digits(3) + '-' + r.digits(4) },
    { zh: '河岸光影酒店', en: 'Hotel Lumière Riverside', city: 'Prague', addr: 'Na Florenci 1418/22, Praha 1', tel: '+420 2' + r.digits(2) + ' ' + r.digits(3) + ' ' + r.digits(3) },
    { zh: '楓林大飯店', en: 'Grand Maple Tokyo', city: '東京', addr: '新宿区西新宿 6-9-31', tel: '+81-3-' + r.digits(4) + '-' + r.digits(4) },
    { zh: '月見溫泉旅館', en: 'Tsukimi Onsen Ryokan', city: '定山溪', addr: '定山渓温泉東 3-228', tel: '+81-11-' + r.digits(3) + '-' + r.digits(4) },
    { zh: '蔚藍灣度假村', en: 'Azure Bay Resort', city: '峴港', addr: '182 Vo Nguyen Giap, Da Nang', tel: '+84 236 ' + r.digits(3) + ' ' + r.digits(4) },
    { zh: '老城廣場飯店', en: 'Old Town Plaza Hotel', city: 'Vienna', addr: 'Rotenturmstraße 31, 1010 Wien', tel: '+43 1 ' + r.digits(3) + ' ' + r.digits(4) },
    { zh: '首爾星河飯店', en: 'Galaxy Stay Myeongdong', city: '首爾', addr: '中區明洞 8 街 27', tel: '+82-2-' + r.digits(4) + '-' + r.digits(4) },
  ]);
}
export type Tour = { zh: string; en: string; dest: string; days: number };
export const TOURS: readonly Tour[] = [
  { zh: '北海道雪祭溫泉5日', en: 'Hokkaido Snow Festival 5D', dest: 'CTS', days: 5 },
  { zh: '京阪神賞楓6日', en: 'Kansai Autumn Leaves 6D', dest: 'KIX', days: 6 },
  { zh: '首爾滑雪親子5日', en: 'Seoul Ski Family 5D', dest: 'ICN', days: 5 },
  { zh: '峴港會安巴拿山5日', en: 'Da Nang & Hoi An 5D', dest: 'DAD', days: 5 },
  { zh: '捷奧匈深度10日', en: 'Czech-Austria-Hungary 10D', dest: 'PRG', days: 10 },
  { zh: '沖繩親子自在4日', en: 'Okinawa Family 4D', dest: 'OKA', days: 4 },
  { zh: '東京迪士尼5日', en: 'Tokyo Theme Parks 5D', dest: 'NRT', days: 5 },
  { zh: '曼谷芭達雅5日', en: 'Bangkok & Pattaya 5D', dest: 'BKK', days: 5 },
  { zh: '紐西蘭南北島12日', en: 'New Zealand N&S 12D', dest: 'AKL', days: 12 },
  { zh: '九州溫泉美食6日', en: 'Kyushu Onsen Gourmet 6D', dest: 'FUK', days: 6 },
];
export function tourCode(r: Rng, t: Tour, mm: number, dd: number): string {
  const m = String(mm).padStart(2, '0');
  const d = String(dd).padStart(2, '0');
  return r.pick([`${t.dest}${t.days}-${m}${d}${r.pick(['A', 'B', 'C'])}`, `${t.dest}-26${m}${d}-${r.int(1, 3)}`, `G${t.dest}${m}${d}${r.pick(['FW', 'JZ', 'PX'])}`]);
}

// ---------- 日期／時間／金額 ----------
/** 加天數（每月以 28 天近似，只用於合成資料）。 */
export function addDays(m: number, d: number, n: number): [number, number] {
  let dd = d + n;
  let mm = m;
  while (dd > 28) {
    dd -= 28;
    mm = (mm % 12) + 1;
  }
  return [mm, dd];
}
export function md(r: Rng): [number, number] {
  return [r.pick([12, 12, 1, 2, 3]), r.int(1, 28)];
}
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
export function monAbbr(m: number): string {
  return MON[(m - 1 + 12) % 12] as string;
}
export function dateFmt(r: Rng, m: number, d: number, style?: number): string {
  const y = m >= 6 ? 2026 : 2027;
  const mm = String(m).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  const st = style ?? r.int(0, 3);
  return [`${y}/${mm}/${dd}`, `${mm}/${dd}`, `${dd}${monAbbr(m)}`, `${y}-${mm}-${dd}`][st] as string;
}
export function hm(r: Rng): string {
  return `${String(r.int(0, 23)).padStart(2, '0')}:${String(r.pick([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55])).padStart(2, '0')}`;
}
export function ntd(r: Rng, n: number): string {
  return r.pick([`NT$${withCommas(n)}`, `${withCommas(n)}`, `$${withCommas(n)}`, `TWD ${withCommas(n)}`]);
}
export function price(r: Rng, min: number, max: number, step = 100): number {
  return Math.round(r.int(min, max) / step) * step;
}
/** 生日（外國格式 12MAY85 也會出現在 PNR）。 */
export function birthDdMonYy(r: Rng): string {
  return `${String(r.int(1, 28)).padStart(2, '0')}${monAbbr(r.int(1, 12))}${String(r.int(50, 99)).padStart(2, '0')}`;
}
export function expDdMonYy(r: Rng): string {
  return `${String(r.int(1, 28)).padStart(2, '0')}${monAbbr(r.int(1, 12))}${r.int(27, 36)}`;
}
export function expiry(r: Rng): string {
  return `${r.int(2027, 2036)}/${String(r.int(1, 12)).padStart(2, '0')}/${String(r.int(1, 28)).padStart(2, '0')}`;
}
export const AIRPORTS = ['TPE', 'TSA', 'KHH', 'RMQ'];
