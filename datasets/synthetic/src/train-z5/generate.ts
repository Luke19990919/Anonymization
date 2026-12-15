/**
 * 盲測寫手 z5：物流營運後台（物流／快遞／貨運公司的內部營運主控台），holdout 評測集。
 *
 * 全部是合成假資料：姓名、電話、地址、車牌、帳號等由 fake.ts 或本檔的隨機組合產生；
 * 公司、品牌、銀行、門市、保險公司名稱都是虛構的；email 只用 example.com／example.org／example.net。
 * 標註依 ANNOTATION-GUIDE v3.2（含第 9 條 MAC 位址）；本檔自行決定的判斷寫在同目錄 README.md。
 *
 * 可重現：每個場景的亂數只由 (seed, 場景序號) 決定，版型順序以每 N 個場景為一組洗牌，
 * 也只由 (seed, 組序號) 決定，因此 count 較小的輸出一定是較大輸出的前綴。
 */
import type { Rect, Scene, TextBox, Truth, TruthKind } from '../schema.js';
import type { AmountStyle } from '../fake.js';
import {
  Rng, SceneBuilder, SENSITIVE_KINDS, fakeAddress, fakeBankAccount, fakeBirthday, fakeCard, fakeLandline, fakeMobile,
  fakeName, fakeNameEn, fakeTwId, fmtAmount, luhnCheckDigit, maskMiddle, ocrNoise, textWidth, withCommas,
} from '../fake.js';

// ======================================================================
// 型別與基本工具
// ======================================================================
type Extra = Partial<Truth>;
type Dev = 'phone' | 'tablet' | 'desktop';
type Lang = 'zh' | 'en';
type Seg = [string, TruthKind, Extra?];
type KV = [string, string, TruthKind, Extra?];
type KvStyle = 'side' | 'inline' | 'below';
type Cell = string | { t: string; k: TruthKind; e?: Extra } | null;
type Col = { h: string; w: number };
type Area = { x0: number; y0: number; x1: number; y1: number };
type PutOpts = { maxW?: number | undefined; valueAt?: number | undefined; soft?: boolean | undefined };

/** 被截斷時要標 fragment 的類別（值類）。 */
const FRAG_KINDS = new Set<TruthKind>([...SENSITIVE_KINDS, 'other_amount']);

const pad2 = (n: number): string => String(n).padStart(2, '0');

function hit(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** 取最長前綴，加上 tail 後寬度不超過 maxW。 */
function fitPrefix(text: string, maxW: number, font: number, tail: string): string {
  if (maxW <= 0) return '';
  let out = '';
  for (const ch of Array.from(text)) {
    const cand = out + ch;
    if (textWidth(cand.replace(/\s+$/, '') + tail, font) > maxW) break;
    out = cand;
  }
  out = out.replace(/\s+$/, '');
  return out ? out + tail : '';
}

/** 取最長後綴（水平捲動時左側被切掉）。 */
function fitSuffix(text: string, maxW: number, font: number): string {
  const chars = Array.from(text);
  let out = '';
  for (let i = chars.length - 1; i >= 0; i--) {
    const cand = (chars[i] ?? '') + out;
    if (textWidth(cand, font) > maxW) break;
    out = cand;
  }
  return out.replace(/^\s+/, '');
}

/** 依寬度換行；英文盡量在空白處斷行。 */
function wrapLines(text: string, maxW: number, font: number): string[] {
  const out: string[] = [];
  let rest = Array.from(text);
  while (rest.length) {
    let line = '';
    let i = 0;
    for (; i < rest.length; i++) {
      if (textWidth(line + (rest[i] ?? ''), font) > maxW) break;
      line += rest[i] ?? '';
    }
    if (i === 0) break;
    if (i < rest.length) {
      const sp = line.lastIndexOf(' ');
      if (sp > line.length * 0.5) {
        line = line.slice(0, sp);
        i = Array.from(line).length + 1;
      }
    }
    const t = line.trim();
    if (t) out.push(t);
    rest = rest.slice(i);
  }
  return out;
}

function V(t: string, k: TruthKind, e?: Extra): Cell {
  return e ? { t, k, e } : { t, k };
}

// ======================================================================
// 畫面尺寸
// ======================================================================
const FRAMES: Record<Dev, ReadonlyArray<readonly [number, number]>> = {
  phone: [[390, 844], [360, 800], [412, 915], [375, 812]],
  tablet: [[820, 1180], [1180, 820], [768, 1024], [1024, 768]],
  desktop: [[1440, 900], [1920, 1080], [1366, 768], [1536, 864], [1280, 800]],
};
const FONTS: Record<Dev, readonly number[]> = { phone: [14, 15, 16], tablet: [13, 14, 15], desktop: [12, 13, 14] };

// ======================================================================
// 虛構名稱與詞彙
// ======================================================================
const BRANDS = [
  { con: '迅鷹物流｜鷹眼營運平台', conEn: 'SwiftHawk · HawkEye Ops', zh: '迅鷹物流', en: 'SwiftHawk Logistics' },
  { con: '北辰快遞 調度中心', conEn: 'Polaris Express Dispatch', zh: '北辰快遞', en: 'Polaris Express' },
  { con: '藍鯨貨運 TMS', conEn: 'BlueWhale Freight TMS', zh: '藍鯨貨運', en: 'BlueWhale Freight' },
  { con: '長風通運 關務平台', conEn: 'LongWind ClearDesk', zh: '長風國際通運', en: 'LongWind Forwarding' },
  { con: '豐禾宅配 營運後台', conEn: 'Fenghe Delivery Admin', zh: '豐禾宅配', en: 'Fenghe Home Delivery' },
  { con: '雀羽速遞 OpsCenter', conEn: 'Kestrel Courier OpsCenter', zh: '雀羽速遞', en: 'Kestrel Courier' },
] as const;
type Brand = (typeof BRANDS)[number];

const NAV_ZH = ['總覽', '派車看板', '路線規劃', '司機管理', '車隊追蹤', '倉儲作業', '異常件', '退貨／RMA', '關務', '代收對帳', '客服中心', '理賠', '月結帳務', '報表', '系統設定'];
const NAV_EN = ['Overview', 'Dispatch', 'Routes', 'Drivers', 'Fleet', 'Warehouse', 'Exceptions', 'Returns', 'Customs', 'COD', 'Customer care', 'Claims', 'Billing', 'Reports', 'Settings'];
const DEPOTS = ['北投轉運站', '五股集貨中心', '桃園大園物流中心', '新竹竹北營業所', '台中烏日轉運站', '彰化和美站', '台南永康轉運站', '高雄前鎮集貨站', '宜蘭五結站', '花蓮吉安站', '基隆七堵站', '嘉義民雄站'];
const DEPOTS_EN = ['Beitou Hub', 'Wugu DC', 'Dayuan Gateway', 'Zhubei Station', 'Wuri Hub', 'Hemei Station', 'Yongkang Hub', 'Qianzhen DC', 'Wujie Station', "Ji'an Station", 'Qidu Station', 'Minxiong Station'];
const ROLES = ['調度員', '調度主管', '客服專員', '倉儲組長', '關務專員', '財務專員', '系統管理員', '站長'];
const ROLES_EN = ['Dispatcher', 'Dispatch lead', 'CS agent', 'Warehouse lead', 'Customs officer', 'Finance', 'Admin', 'Station manager'];
const VEH = ['3.5 噸廂型車', '1.75 噸貨車', '機車', '冷藏車 3.5T', '8.5 噸大貨車', '電動廂型車'];
const VEH_EN = ['3.5t box van', '1.75t truck', 'Scooter', 'Reefer 3.5t', '8.5t truck', 'E-van'];
const CONTRACT = ['正職', '承攬', '外包', '臨時'];
const CONTRACT_EN = ['Staff', 'Contractor', 'Outsourced', 'Temp'];
const DRV_STATUS = ['出車中', '待命', '休假', '已下班', '訓練中'];
const DRV_STATUS_EN = ['On route', 'Standby', 'Off', 'Signed out', 'Training'];
const SHIP_STATUS = ['待取件', '已取件', '轉運中', '配送中', '已送達', '配送失敗', '退回中', '暫存營業所'];
const SHIP_STATUS_EN = ['Awaiting pickup', 'Picked up', 'In transit', 'Out for delivery', 'Delivered', 'Failed', 'Returning', 'Held at station'];
const FAIL = ['收件人不在', '地址不完整', '拒收', '公司休息', '電話無人接聽', '門禁無法進入', '包裹破損暫扣', '天候延誤'];
const FAIL_EN = ['Recipient not home', 'Incomplete address', 'Refused', 'Business closed', 'No answer', 'No building access', 'Damaged, held', 'Weather delay'];
const NOTES = ['大樓管理室代收', '請放門口紙箱', '下午 2 點後再送', '有狗，請先按電鈴', '走後門卸貨區', '週末公司不收貨', '請勿放置信箱', '電梯維修，需走樓梯'];
const NOTES_EN = ['Leave with building lobby', 'Leave in box by door', 'After 2 pm only', 'Dog on site, ring first', 'Use rear loading bay', 'Closed on weekends', 'Do not use mailbox', 'Lift out of service'];
const HEALTH = ['收件人住院中，請改下週再送', '客戶剛開完刀，請送上樓', '收件人骨折在家休養，請耐心等候', '家中長輩失智，請勿交給長輩簽收', '收件人洗腎，週二四六下午不在', '收件人懷孕待產，請先電話聯絡'];
const HEALTH_EN = ['Recipient in hospital, retry next week', 'Customer just had surgery, bring upstairs', 'Recipient has a broken leg, wait at door', 'Elderly parent has dementia, do not hand over', 'Recipient on dialysis Tue/Thu/Sat pm', 'Recipient due to give birth, call first'];
const WINDOWS = ['09-12', '12-15', '15-18', '18-21', '不指定'];
const WINDOWS_EN = ['09-12', '12-15', '15-18', '18-21', 'Any'];
const TAGS = ['代收', '冷藏', '易碎', '急件', '大件', '指定時段'];
const TAGS_EN = ['COD', 'Chilled', 'Fragile', 'Urgent', 'Bulky', 'Timed'];
const PRODUCTS = ['有機蘋果禮盒', '手沖咖啡豆 1kg', '藍牙耳機', '貓砂 10L ×3', '登山背包 40L', '保溫瓶 500ml', '益生菌 60 入', '行動電源 10000mAh', '冷凍水餃 50 入', '空氣清淨機濾網', '兒童雨衣', '桌上型檯燈'];
const PRODUCTS_EN = ['Organic apple box', 'Coffee beans 1kg', 'BT earbuds', 'Cat litter 10L x3', 'Hiking pack 40L', 'Bottle 500ml', 'Probiotics 60ct', 'Power bank 10000mAh', 'Frozen dumplings 50', 'Air purifier filter', 'Kids raincoat', 'Desk lamp'];
const MERCHANTS = ['森果生鮮', '拾光選物', '北歐巢家居', '小島咖啡豆', '禪科技 3C', '好日寵物', '綠野農產', '都會良品', '暖暖烘焙坊', '山嵐戶外用品', '青禾保健', '曜石電子'];
const MERCHANTS_EN = ['Forest Fruit Co.', 'Glimmer Select', 'Nordic Nest Home', 'Islet Coffee', 'ZenTech 3C', 'Goodday Pets', 'Greenfield Farm', 'MetroGoods', 'Cozy Bakery', 'Ridge Outdoor', 'Aurora Health', 'Obsidian Electronics'];
const BANKS = ['星河商業銀行', '和光銀行', '東岸信用合作社', '台禾銀行', '曉峰銀行'];
const BANKS_EN = ['Galaxy Commercial Bank', 'Heguang Bank', 'East Coast Credit Union', 'Taihe Bank', 'Dawnridge Bank'];
const STORE_CHAINS = ['好鄰超商', '全日便利', '晨光便利店'];
const STORE_BRANCHES = ['民生門市', '光復門市', '中正門市', '文化門市', '和平門市', '建國門市'];
const RELATION = ['配偶', '父親', '母親', '兄弟', '姊妹', '朋友'];
const RELATION_EN = ['Spouse', 'Father', 'Mother', 'Brother', 'Sister', 'Friend'];
const LICENSE = ['職業小型車', '職業大貨車', '職業聯結車', '普通重型機車', '職業大客車'];
const LICENSE_EN = ['Pro. light vehicle', 'Pro. heavy truck', 'Pro. tractor-trailer', 'Motorcycle', 'Pro. bus'];
const SIGNER = ['本人', '家人', '大樓管理員', '同事', '鄰居代收'];
const SIGNER_EN = ['Recipient', 'Family member', 'Building staff', 'Colleague', 'Neighbour'];
const LOCS = ['國道1號 新營段 南下', '台61線 觀音段 北上', '五股交流道', '中清路二段', '烏日轉運站 月台區', '國道3號 竹林段 北上', '市民大道三段', '台中港路口', '前鎮集貨站 停車場'];
const LOCS_EN = ["Nat'l Fwy 1, Xinying S/B", 'Prov. Hwy 61, Guanyin N/B', 'Wugu interchange', 'Zhongqing Rd. Sec. 2', 'Wuri Hub, dock area', "Nat'l Fwy 3, Zhulin N/B", 'Civic Blvd. Sec. 3', 'Taichung Port Rd.', 'Qianzhen DC car park'];
const ROADS_MAP = ['台74線', '國道1號', '中清路', '文心路', '環中路', '中山路', '民權路', '建國高架', '市民大道', '台61線', '河堤公園', '捷運站'];
const ROADS_MAP_EN = ['Hwy 74', "Nat'l Fwy 1", 'Zhongqing Rd.', 'Wenxin Rd.', 'Huanzhong Rd.', 'Civic Blvd.', 'Hwy 61', 'Minquan Rd.', 'Riverside Park', 'MRT station'];
const ALERTS = ['超速 86 km/h', '偏離路線', '急煞', '冷藏溫度異常 9.1°C', '車門開啟（非停靠點）', 'GPS 訊號中斷', '怠速超過 15 分鐘'];
const ALERTS_EN = ['Speeding 86 km/h', 'Off route', 'Harsh braking', 'Reefer temp 9.1°C', 'Door open off-stop', 'GPS lost', 'Idle > 15 min'];
const LEAVE = ['事假', '病假', '特休', '公假', '喪假', '產假', '陪產假', '家庭照顧假'];
const LEAVE_EN = ['Personal', 'Sick', 'Annual', 'Official', 'Bereavement', 'Maternity', 'Paternity', 'Family care'];
const LEAVE_WHY = ['腸胃炎看診', '小孩發燒需照顧', '膝蓋手術後複診', '住院開刀', '產檢', '拔智齒', '偏頭痛發作', '父親住院陪病'];
const LEAVE_WHY_EN = ['Stomach flu, clinic visit', 'Child has a fever', 'Knee surgery follow-up', 'Hospital surgery', 'Prenatal check-up', 'Wisdom tooth removal', 'Migraine attack', 'Father in hospital'];
const RMA_WHY = ['尺寸不合', '商品瑕疵：外殼裂痕', '與描述不符', '到貨時外箱破損', '七日鑑賞期退貨', '寄錯顏色', '缺件'];
const RMA_WHY_EN = ['Wrong size', 'Defect: cracked case', 'Not as described', 'Box damaged on arrival', '7-day return', 'Wrong colour sent', 'Missing parts'];
const RMA_STATUS = ['待取件', '運送中', '待驗收', '驗收完成', '已退款', '駁回'];
const RMA_STATUS_EN = ['Pickup pending', 'In transit', 'To inspect', 'Inspected', 'Refunded', 'Rejected'];
const CUSTOMS_ITEMS = ['藍牙耳機', '保健食品（膠囊）', '運動鞋', '手機殼', '咖啡豆', '兒童玩具', '化妝水', '筆電包', '行動電源（鋰電池）', '乾燥花材'];
const CUSTOMS_ITEMS_EN = ['BT earbuds', 'Supplements (capsules)', 'Sneakers', 'Phone case', 'Coffee beans', 'Toy', 'Toner', 'Laptop bag', 'Power bank (Li-ion)', 'Dried flowers'];
const HOLD = ['實名認證未完成', '超過免稅額', '限制輸入：鋰電池', '發票金額不符', '需補輸入許可文件', '抽中查驗'];
const HOLD_EN = ['Real-name check pending', 'Over de minimis', 'Restricted: lithium battery', 'Invoice mismatch', 'Import permit required', 'Selected for inspection'];
const BROKERS = ['青嶼報關行', '和遠報關', '鯨港通關', 'Harborline Brokerage'];
const INSURERS = ['和安產險', '遠帆產物保險', 'Harbor Mutual 產險'];
const GARAGES = ['順達汽車保養廠', '鴻運修車廠', '大園車業', '前鎮商用車服務中心'];
const MAINT = ['定期保養 4 萬公里', '更換煞車來令片', '冷凍機冷媒補充', '更換左後輪胎', '電瓶更換', '尾門升降機維修'];
const MAINT_EN = ['40k km service', 'Brake pads replaced', 'Reefer refrigerant top-up', 'Rear-left tyre replaced', 'Battery replaced', 'Tail-lift repair'];
const DMG = ['外箱右側壓扁，內容物玻璃杯 3 只破裂', '冷凍品退冰，包裝滲水', '外箱有穿刺孔，螢幕面板破裂', '包裹遺失，軌跡停留於轉運站', '商品受潮發霉', '木箱角落碎裂，機台外殼刮傷'];
const DMG_EN = ['Box crushed, 3 glasses broken', 'Frozen goods thawed, leaking', 'Box punctured, screen cracked', 'Parcel lost, last scan at hub', 'Goods damp and mouldy', 'Crate corner split, casing scratched'];
const INJURY = ['收件人開箱時被碎玻璃割傷手指，已就醫縫 3 針', '包裹掉落砸傷收件人腳背，診斷為骨裂', '收件人接觸外洩液體後皮膚過敏起疹'];
const INJURY_EN = ['Recipient cut a finger on broken glass, 3 stitches', 'Parcel fell on recipient’s foot, hairline fracture', 'Recipient had a skin rash from leaked liquid'];
const DRIVER_NOTES = ['偏好北區路線', '可支援夜間冷鏈', '2026/10 完成防禦駕駛訓練', '已簽署 COD 現金保管切結', '可駕駛尾門車'];
const DRIVER_NOTES_EN = ['Prefers north routes', 'Can cover night reefer runs', 'Defensive-driving course 2026/10', 'Signed COD cash custody form', 'Tail-lift certified'];
const DRIVER_HEALTH = ['2026/11 腰椎間盤突出，暫停重物路線', '氣喘，車上備有吸入劑', '糖尿病，需固定用餐時間', '右膝韌帶術後復健中'];
const DRIVER_HEALTH_EN = ['Herniated disc (2026/11), no heavy routes', 'Asthma, keeps an inhaler in the cab', 'Diabetic, needs fixed meal breaks', 'Recovering from knee ligament surgery'];
const EMAIL_A = ['amy', 'ken', 'yuchen', 'mei', 'jason', 'iris', 'tony', 'grace', 'kevin', 'yating', 'chiahao', 'peiyu'];
const EMAIL_B = ['chen', 'lin', 'wang', 'hsu', 'tsai', 'huang', 'wu', 'liu', 'yang', 'cheng'];
const EMAIL_DOMAINS = ['example.com', 'example.org', 'example.net'];
const ROLE_BOXES = ['dispatch', 'ops', 'noreply', 'cs', 'customs', 'claims', 'support', 'service', 'billing', 'it-helpdesk'];
const APPS = ['營運通報', 'Dispatch', '企業通訊', '郵件', '訊息'];

// ======================================================================
// 假資料產生器（本檔自行組合）
// ======================================================================
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
function letters(r: Rng, n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += UPPER.charAt(r.int(0, UPPER.length - 1));
  return s;
}
function fromSet(r: Rng, n: number, set: string): string {
  let s = '';
  for (let i = 0; i < n; i++) s += set.charAt(r.int(0, set.length - 1));
  return s;
}
const hex = (r: Rng, n: number): string => fromSet(r, n, '0123456789abcdef');
const alnum = (r: Rng, n: number): string => fromSet(r, n, 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789');

/** 過去日期：2026/11/01 ～ 2026/12/15（場景的「今天」是 2026/12/15）。 */
function day(r: Rng, en: boolean): string {
  const k = r.int(0, 44);
  const m = k < 30 ? 11 : 12;
  const d = k < 30 ? k + 1 : k - 29;
  return en ? `2026-${pad2(m)}-${pad2(d)}` : `2026/${pad2(m)}/${pad2(d)}`;
}
/** 近期未來日期：2026/12/16 ～ 12/31（改約、指定配送日）。 */
function soonDay(r: Rng, en: boolean): string {
  const d = r.int(16, 31);
  return en ? `2026-12-${pad2(d)}` : `2026/12/${pad2(d)}`;
}
/** 以 2026/12/01 00:00 起算的分鐘數轉成時間戳（可為負，落在 11 月）。 */
function stamp(mins: number, en: boolean): string {
  const d = Math.floor(mins / 1440);
  const rem = mins - d * 1440;
  let month = 12;
  let dd = d + 1;
  if (dd < 1) {
    month = 11;
    dd += 30;
  }
  const date = en ? `2026-${pad2(month)}-${pad2(dd)}` : `2026/${pad2(month)}/${pad2(dd)}`;
  return `${date} ${pad2(Math.floor(rem / 60))}:${pad2(rem % 60)}`;
}
function futureDate(r: Rng, en: boolean): string {
  const y = r.int(2027, 2031);
  const m = pad2(r.int(1, 12));
  const d = pad2(r.int(1, 28));
  return en ? `${y}-${m}-${d}` : `${y}/${m}/${d}`;
}
function pastDate(r: Rng, en: boolean): string {
  const y = r.int(2014, 2026);
  const m = pad2(r.int(1, 12));
  const d = pad2(r.int(1, 28));
  return en ? `${y}-${m}-${d}` : `${y}/${m}/${d}`;
}
const hm = (r: Rng, h0 = 7, h1 = 21): string => `${pad2(r.int(h0, h1))}:${pad2(r.int(0, 59))}`;
const hms = (r: Rng): string => `${hm(r)}:${pad2(r.int(0, 59))}`;

function trackNo(r: Rng): string {
  return r.pick([
    () => `SH${r.digits(10)}TW`,
    () => `${r.digits(4)} ${r.digits(4)} ${r.digits(4)}`,
    () => `PX${r.digits(9)}`,
    () => r.digits(12),
    () => `KC-${r.digits(3)}-${r.digits(6)}`,
  ])();
}
const orderNo = (r: Rng): string => r.pick([() => `SO${r.digits(8)}`, () => `#${r.digits(7)}`, () => `EC2026${r.digits(6)}`])();
const rmaNo = (r: Rng): string => r.pick([() => `RMA${r.digits(8)}`, () => `R-2026-${r.digits(5)}`])();
const claimNo = (r: Rng): string => r.pick([() => `CLM-2026-${r.digits(5)}`, () => `CL${r.digits(9)}`])();
const woNo = (r: Rng): string => r.pick([() => `WO-${r.digits(6)}`, () => `T${r.digits(7)}`])();
const reqNo = (r: Rng): string => r.pick([() => `AC${r.digits(8)}`, () => `CHG-${r.digits(6)}`])();
const asnNo = (r: Rng): string => r.pick([() => `ASN-${r.digits(8)}`, () => `IB${r.digits(9)}`])();
const declNo = (r: Rng): string => `${letters(r, 2)} ${r.digits(2)} ${r.digits(3)} ${r.digits(5)}`;
const mawb = (r: Rng): string => `${r.pick(['297', '695', '618', '160', '932'])}-${r.digits(8)}`;
const hawb = (r: Rng): string => `${letters(r, 3)}${r.digits(8)}`;
const invoiceNo = (r: Rng): string => `${letters(r, 2)}-${r.digits(8)}`;
const sku = (r: Rng): string => r.pick([() => `${letters(r, 2)}-${r.digits(5)}`, () => `SKU${r.digits(7)}`])();
const binLoc = (r: Rng): string => `${r.pick(['A', 'B', 'C', 'D', 'R'])}${pad2(r.int(1, 24))}-${r.int(1, 9)}-${r.int(1, 5)}`;
const fleetNo = (r: Rng): string => `${r.pick(['TRK', 'VAN', 'MC', 'RF'])}-${r.digits(4)}`;
const pdaNo = (r: Rng): string => `PDA-${r.digits(4)}`;
const driverId = (r: Rng): string => r.pick([() => `D${r.digits(5)}`, () => `DRV-${r.digits(4)}`, () => `${r.pick(['TP', 'TY', 'TC', 'KH'])}${r.digits(4)}`])();
const empId = (r: Rng): string => r.pick([() => `E${r.digits(6)}`, () => r.digits(6), () => `SH-${r.digits(5)}`])();
const memberId = (r: Rng): string => r.pick([() => `M${r.digits(9)}`, () => `VIP-${r.digits(6)}`, () => `C${r.digits(8)}`])();
const monthlyCode = (r: Rng): string => r.pick([() => `MA${r.digits(6)}`, () => `CU-${r.digits(7)}`])();
const badgeNo = (r: Rng): string => r.pick([() => `ID-${r.digits(6)}`, () => `B${r.digits(5)}`])();
const accessCard = (r: Rng): string => r.pick([() => r.digits(10), () => `AC-${r.digits(4)}-${r.digits(4)}`])();
const parkingPass = (r: Rng): string => `P-${r.digits(4)}`;
const policyNo = (r: Rng): string => `${r.pick(['CA', 'MV', 'TR'])}${r.digits(2)}-${r.digits(8)}`;
const taxId = (r: Rng): string => r.digits(8);
const hsCode = (r: Rng): string => `${r.digits(4)}.${r.digits(2)}.${r.digits(2)}.${r.digits(2)}-${r.digits(1)}`;
const telematics = (r: Rng): string => `GT${hex(r, 8).toUpperCase()}`;

function plate(r: Rng): string {
  return r.pick([
    () => `${letters(r, 3)}-${r.digits(4)}`,
    () => `K${letters(r, 2)}-${r.digits(4)}`,
    () => `${letters(r, 2)}-${r.digits(4)}`,
    () => `${r.digits(3)}-${letters(r, 2)}`,
    () => `${letters(r, 3)}-${r.digits(3)}`,
    () => `${r.digits(4)}-${letters(r, 2)}`,
  ])();
}
const vin = (r: Rng): string => fromSet(r, 17, 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789');
function imei(r: Rng): string {
  const body = '35' + r.digits(12);
  return body + String(luhnCheckDigit(body));
}
function mac(r: Rng): string {
  const parts: string[] = [];
  for (let i = 0; i < 6; i++) parts.push(hex(r, 2));
  const s = r.pick([':', '-']);
  const out = parts.join(s);
  return r.chance(0.4) ? out.toUpperCase() : out;
}
function ipv4(r: Rng): string {
  return r.pick([
    () => `10.${r.int(0, 255)}.${r.int(0, 255)}.${r.int(1, 254)}`,
    () => `192.168.${r.int(0, 255)}.${r.int(1, 254)}`,
    () => `172.${r.int(16, 31)}.${r.int(0, 255)}.${r.int(1, 254)}`,
    () => `203.0.113.${r.int(1, 254)}`,
    () => `198.51.100.${r.int(1, 254)}`,
  ])();
}
const ipv6 = (r: Rng): string => `2001:db8:${hex(r, 4)}:${hex(r, 4)}::${hex(r, r.int(1, 4))}`;
function gps(r: Rng): string {
  const lat = (22.0 + r.next() * 3.2).toFixed(5);
  const lng = (120.1 + r.next() * 1.8).toFixed(5);
  return r.pick([`${lat}, ${lng}`, `${lat}N ${lng}E`]);
}
function personalEmail(r: Rng): string {
  const a = r.pick(EMAIL_A);
  const b = r.pick(EMAIL_B);
  const local = r.pick([`${a}.${b}`, `${a}${b}${r.digits(r.int(1, 3))}`, `${b}_${a}`, `${a}${r.int(70, 99)}`]);
  return `${local}@${r.pick(EMAIL_DOMAINS)}`;
}
const roleEmail = (r: Rng): string => `${r.pick(ROLE_BOXES)}@${r.pick(EMAIL_DOMAINS)}`;
function username(r: Rng): string {
  const a = r.pick(EMAIL_B);
  const b = r.pick(['yh', 'wt', 'cm', 'jh', 'pc', 'yt', 'sh', 'ml']);
  return r.pick([`${a}.${b}`, `${a}_${b}${r.int(1, 9)}`, `${b}${a}`, `ops_${a}${r.digits(2)}`]);
}
function maskName(r: Rng, n: string): string {
  if (/^[A-Za-z]/.test(n)) {
    const parts = n.split(' ');
    return `${(parts[0] ?? '').charAt(0)}*** ${parts[1] ?? ''}`.trim();
  }
  const cs = Array.from(n);
  const m = r.pick(['*', '○', 'Ｏ']);
  if (cs.length <= 2) return `${cs[0] ?? ''}${m}`;
  return `${cs[0] ?? ''}${m.repeat(cs.length - 2)}${cs[cs.length - 1] ?? ''}`;
}
function maskPhone(r: Rng): string {
  const d = '09' + r.digits(8);
  return r.pick([`${d.slice(0, 4)}-***-${d.slice(7)}`, `${d.slice(0, 4)}***${d.slice(7)}`, `09**-***-${d.slice(7)}`, `****-***-${d.slice(7)}`]);
}
function addrEn(r: Rng): string {
  const floor = r.chance(0.5) ? `${r.int(2, 20)}F., ` : '';
  const lane = r.chance(0.35) ? `Ln. ${r.int(1, 300)}, ` : '';
  const sec = r.chance(0.4) ? `Sec. ${r.int(1, 3)}, ` : '';
  const road = r.pick(['Zhongshan Rd.', 'Minsheng Rd.', 'Heping E. Rd.', 'Fuxing S. Rd.', 'Guangfu Rd.', 'Ziyou Rd.', 'Jianguo Rd.', 'Wenhua Rd.', 'Chenggong Rd.']);
  const dist = r.pick(["Da'an Dist.", 'Banqiao Dist.', 'Zhongli Dist.', 'Xitun Dist.', 'East Dist.', 'Qianzhen Dist.', 'Sanmin Dist.', 'Xinyi Dist.']);
  const city = r.pick(['Taipei City', 'New Taipei City', 'Taoyuan City', 'Taichung City', 'Tainan City', 'Kaohsiung City', 'Hsinchu City']);
  return `${floor}No. ${r.int(1, 500)}, ${lane}${sec}${road}, ${dist}, ${city}`;
}

// ======================================================================
// 場景畫布
// ======================================================================
let droppedTotal = 0;
/** 上一次 generateTrainZ5 中，因重疊或超出畫面而沒有放上去的文字框數（診斷用，不影響輸出）。 */
export function z5DroppedBoxes(): number {
  return droppedTotal;
}

class P {
  readonly sb: SceneBuilder;
  readonly occ: Rect[] = [];
  readonly icons: Rect[] = [];
  readonly W: number;
  readonly H: number;
  readonly dev: Dev;
  readonly f: number;
  readonly lang: Lang;
  readonly brand: Brand;
  readonly amtStyle: AmountStyle;
  /** true：重疊時靜默丟棄（例如被通知橫幅或抽屜蓋住的背景文字）。 */
  soft = false;
  skipped = 0;

  constructor(readonly r: Rng, readonly id: string, devs: readonly Dev[], langs: readonly Lang[]) {
    this.sb = new SceneBuilder(r, id);
    this.dev = r.pick(devs);
    const fr = r.pick(FRAMES[this.dev]);
    this.W = fr[0];
    this.H = fr[1];
    this.f = r.pick(FONTS[this.dev]);
    this.lang = r.pick(langs);
    this.brand = r.pick(BRANDS);
    this.amtStyle = r.pick<AmountStyle>(['ntd_prefix', 'dollar', 'plain', 'ntd_suffix', 'twd']);
  }

  get en(): boolean {
    return this.lang === 'en';
  }
  get sep(): string {
    return this.en ? ': ' : '：';
  }
  readonly T = (zh: string, en: string): string => (this.lang === 'en' ? en : zh);
  pk(zh: readonly string[], en: readonly string[]): string {
    return this.r.pick(this.en ? en : zh);
  }
  name(): string {
    return this.en && this.r.chance(0.6) ? fakeNameEn(this.r) : fakeName(this.r);
  }
  addr(): string {
    return this.en && this.r.chance(0.7) ? addrEn(this.r) : fakeAddress(this.r);
  }
  phone(): string {
    return this.r.chance(0.85) ? fakeMobile(this.r) : fakeLandline(this.r);
  }
  depot(): string {
    return this.pk(DEPOTS, DEPOTS_EN);
  }
  role(): string {
    return this.pk(ROLES, ROLES_EN);
  }
  money(n: number, dec = 0): string {
    return fmtAmount(this.r, n, this.amtStyle, dec);
  }
  ext(): string {
    const r = this.r;
    return r.pick([this.T(`分機 ${r.digits(4)}`, `ext. ${r.digits(4)}`), `#${r.digits(3)}`, `ext. ${r.digits(4)}`]);
  }
  store(): string {
    return `${this.r.pick(STORE_CHAINS)} ${this.r.pick(STORE_BRANCHES)}`;
  }

  /**
   * 放一個文字框。超出欄寬 → 以「…」截斷；超出畫面右緣 → 直接切斷；值類被截斷時標 fragment。
   * 與既有文字框或圖示重疊、或超出畫面上下緣時不放（回傳 null）。
   */
  put(text: string, x: number, y: number, font: number, kind: TruthKind, extra: Extra = {}, o: PutOpts = {}): TextBox | null {
    if (!text) return null;
    const rx = Math.round(x);
    const ry = Math.round(y);
    const h = Math.round(font * 1.2);
    if (rx < 0 || ry < 0 || ry + h > this.H || rx >= this.W) return null;
    const edge = this.W - rx;
    const cap = o.maxW ?? Infinity;
    let t = text;
    let cut = false;
    if (textWidth(text, font) > Math.min(edge, cap)) {
      t = cap < edge ? fitPrefix(text, cap, font, '…') : fitPrefix(text, edge, font, '');
      cut = true;
      if (!t) return null;
      if (o.valueAt !== undefined && Array.from(t.replace(/…$/, '')).length < o.valueAt + 2) return null;
    }
    const rect: Rect = { x: rx, y: ry, w: textWidth(t, font), h };
    if (rect.w <= 0) return null;
    for (const q of this.occ) {
      if (hit(rect, q)) {
        if (!o.soft && !this.soft) this.skipped++;
        return null;
      }
    }
    const ex: Extra = { ...extra };
    if (cut && FRAG_KINDS.has(kind)) ex.fragment = true;
    const b = this.sb.add(t, rx, ry, font, kind, ex);
    this.occ.push(b.rect);
    return b;
  }
  /** 右對齊。 */
  putR(text: string, right: number, y: number, font: number, kind: TruthKind, extra: Extra = {}, o: PutOpts = {}): TextBox | null {
    return this.put(text, right - textWidth(text, font), y, font, kind, extra, o);
  }
  /** 同一行由左到右放多個框。 */
  seq(x: number, y: number, font: number, gap: number, items: readonly Seg[], maxX?: number): number {
    let cx = x;
    for (const it of items) {
      const b = this.put(it[0], cx, y, font, it[1], it[2] ?? {}, { maxW: maxX !== undefined ? maxX - cx : undefined });
      if (b) cx = b.rect.x + b.rect.w + gap;
    }
    return cx;
  }
  icon(x: number, y: number, w: number, h: number): void {
    const rect: Rect = { x: Math.round(x), y: Math.round(y), w, h };
    if (rect.x < 0 || rect.y < 0 || rect.x + w > this.W || rect.y + h > this.H) return;
    if (this.occ.some((q) => hit(rect, q))) return;
    this.icons.push(rect);
    this.occ.push(rect);
  }
  /** 佔住一塊區域（彈窗、抽屜、通知橫幅），之後放在下面的文字框會被丟棄。 */
  block(rect: Rect): void {
    this.occ.push(rect);
  }
  scene(layout: string, isPiiForm: boolean): Scene {
    if (this.r.chance(0.3)) ocrNoise(this.r, this.sb.boxes, this.r.pick([0.03, 0.05, 0.08]));
    droppedTotal += this.skipped;
    return {
      id: this.id,
      layout,
      split: 'holdout',
      width: this.W,
      height: this.H,
      ctx: { frameWidth: this.W, frameHeight: this.H, locale: this.en ? 'en-US' : 'zh-TW' },
      boxes: this.sb.boxes,
      truth: this.sb.truth,
      icons: this.icons,
      isPiiForm,
    };
  }
}

// ======================================================================
// 共用版面元件
// ======================================================================
function shell(p: P, title: string, o: { tabs?: readonly string[]; nav?: boolean } = {}): Area {
  const { r, W, H, f, T } = p;
  if (p.dev === 'phone') {
    p.put(`${r.int(7, 22)}:${pad2(r.int(0, 59))}`, 22, 10, 14, 'text');
    p.putR(`${r.int(9, 99)}%`, W - 18, 10, 13, 'text');
    const ty = 50;
    p.put('‹', 12, ty - 2, f + 6, 'text');
    p.put(title, 40, ty, f + 3, 'text', {}, { maxW: W - 110 });
    if (r.chance(0.5)) p.putR(T('更多', 'More'), W - 14, ty + 2, f - 1, 'text');
    let y0 = ty + Math.round((f + 3) * 1.2) + 18;
    if (o.tabs) {
      p.seq(16, y0, f - 1, 18, o.tabs.map((t): Seg => [t, 'text']), W - 16);
      y0 += Math.round(f * 2.2);
    }
    return { x0: 16, y0, x1: W - 16, y1: H - 16 };
  }
  p.icon(16, 12, 28, 28);
  p.put(p.en ? p.brand.conEn : p.brand.con, 52, 26 - Math.round((f + 2) * 0.6), f + 2, 'text');
  let right = W - 20;
  const uy = 26 - Math.round(f * 0.6);
  const v = r.int(0, 3);
  if (v === 0) {
    const u = p.putR(p.name(), right, uy, f, 'pii_value');
    if (u) right = u.rect.x - 12;
    p.putR(p.role(), right, uy, f - 1, 'text');
  } else if (v === 1) {
    p.putR(username(r), right, uy, f, 'account');
  } else if (v === 2) {
    const u = username(r);
    const lab = T('登入者：', 'Signed in: ');
    p.putR(`${lab}${u}`, right, uy, f, 'account', { inline: true });
  } else {
    const u = p.putR(username(r), right, uy, f - 1, 'account');
    if (u) right = u.rect.x - 12;
    p.putR(p.depot(), right, uy, f - 1, 'text');
  }
  if (p.dev === 'desktop' && r.chance(0.5)) {
    p.put(T('搜尋託運單號／電話／姓名', 'Search waybill / phone / name'), Math.round(W * 0.36), uy, f, 'placeholder');
  }
  let x0 = 24;
  if (p.dev === 'desktop' && o.nav !== false) {
    const nav = p.en ? NAV_EN : NAV_ZH;
    let ny = 76;
    for (const item of nav) {
      if (ny + f * 1.2 > H - 10) break;
      p.put(item, 22, ny, f, 'text', {}, { maxW: 160 });
      ny += Math.round(f * 2.5);
    }
    x0 = 210;
  }
  let y0 = 64;
  if (p.dev === 'tablet') {
    p.put('☰', 24, 58, f + 2, 'text');
    y0 = 92;
  }
  if (o.tabs) {
    p.seq(x0, y0, f, 26, o.tabs.map((t): Seg => [t, 'text']), W - 24);
    y0 += Math.round(f * 2.3);
  }
  p.put(title, x0, y0, f + 5, 'text', {}, { maxW: W - x0 - 24 });
  y0 += Math.round((f + 5) * 1.2) + 14;
  return { x0, y0, x1: W - 24, y1: H - 16 };
}

/** 標籤與值在同一個框（「姓名：王小明」）。值為敏感類時加 inline。 */
function kvInline(p: P, x: number, y: number, label: string, value: string, kind: TruthKind, font: number, maxW: number, extra: Extra = {}): TextBox | null {
  const sep = p.sep;
  const sens = SENSITIVE_KINDS.has(kind);
  return p.put(label + sep + value, x, y, font, kind, sens ? { ...extra, inline: true } : extra, { maxW, valueAt: Array.from(label + sep).length });
}

function kvBlock(p: P, x: number, y: number, w: number, items: readonly KV[], o: { cols?: number; style?: KvStyle; font?: number; maxY?: number } = {}): number {
  const font = o.font ?? p.f;
  const cols = Math.max(1, o.cols ?? 1);
  const style = o.style ?? 'side';
  const maxY = o.maxY ?? p.H;
  const cw = Math.floor(w / cols);
  const lw = Math.min(Math.round(cw * 0.42), Math.round(font * (p.en ? 8.6 : 6.6)));
  const step = style === 'below' ? Math.round(font * 2.4 + 18) : Math.round(font * 2.1);
  const need = style === 'below' ? Math.round(font * 2.4 + 6) : Math.round(font * 1.2);
  let rows = 0;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it) continue;
    const [label, value, kind] = it;
    const extra = it[3] ?? {};
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cx = x + col * cw;
    const cy = y + row * step;
    if (cy + need > maxY) break;
    rows = row + 1;
    if (!label) {
      p.put(value, style === 'side' ? cx + lw : cx, cy, font, kind, extra, { maxW: style === 'side' ? cw - lw - 12 : cw - 12 });
      continue;
    }
    if (style === 'side') {
      p.put(label, cx, cy, font, 'label', {}, { maxW: lw - 8 });
      p.put(value, cx + lw, cy, font, kind, extra, { maxW: cw - lw - 12 });
    } else if (style === 'inline') {
      kvInline(p, cx, cy, label, value, kind, font, cw - 12, extra);
    } else {
      p.put(label, cx, cy, font - 1, 'label', {}, { maxW: cw - 12 });
      p.put(value, cx, cy + Math.round((font - 1) * 1.2) + 4, font, kind, extra, { maxW: cw - 12 });
    }
  }
  return y + rows * step;
}

/** 換行放置一段文字；超過 maxLines 行的最後一行以「…」收尾。多行時值類每行都標 fragment。 */
function wrapPut(p: P, x: number, y: number, w: number, text: string, kind: TruthKind, font: number, maxLines: number, step: number, extra: Extra = {}): number {
  const lines = wrapLines(text, w, font);
  const n = Math.min(lines.length, maxLines);
  const multi = lines.length > 1;
  for (let i = 0; i < n; i++) {
    let t = lines[i] ?? '';
    if (i === n - 1 && lines.length > n) t = fitPrefix(t, w, font, '…');
    const ex: Extra = { ...extra };
    if (i > 0) delete ex.inline;
    if (multi && FRAG_KINDS.has(kind)) ex.fragment = true;
    p.put(t, x, y + i * step, font, kind, ex, { maxW: w });
  }
  return n;
}

type TableOpts = { font: number; rowH: number; maxY: number; header?: boolean; scrollX?: number; soft?: boolean };

function cellPut(p: P, t: string, k: TruthKind, e: Extra, cx: number, cy: number, w: number, left: number, o: TableOpts): void {
  const inner = w - 10;
  if (cx >= left) {
    p.put(t, cx, cy, o.font, k, e, { maxW: inner, soft: o.soft });
    return;
  }
  // 水平捲動：欄位左側被切掉，只看得到後半段
  const shown = textWidth(t, o.font) > inner ? fitPrefix(t, inner, o.font, '…') : t;
  const visible = cx + textWidth(shown, o.font) - left;
  if (visible < o.font) return;
  const s = fitSuffix(shown, visible, o.font);
  if (!s) return;
  const ex: Extra = { ...e };
  if (FRAG_KINDS.has(k)) ex.fragment = true;
  delete ex.inline;
  p.put(s, left, cy, o.font, k, ex, { soft: o.soft });
}

function table(p: P, x: number, y: number, cols: readonly Col[], rows: readonly (readonly Cell[])[], o: TableOpts): number {
  const sx = o.scrollX ?? 0;
  let cy = y;
  if (o.header !== false) {
    let cx = x - sx;
    for (const c of cols) {
      cellPut(p, c.h, 'label', {}, cx, cy, c.w, x, o);
      cx += c.w;
    }
    cy += o.rowH;
  }
  for (const row of rows) {
    if (cy + Math.round(o.font * 1.2) > o.maxY) break;
    let cx = x - sx;
    for (let j = 0; j < cols.length; j++) {
      const c = cols[j];
      if (!c) continue;
      const cell = row[j];
      if (cell) {
        if (typeof cell === 'string') cellPut(p, cell, 'text', {}, cx, cy, c.w, x, o);
        else cellPut(p, cell.t, cell.k, cell.e ?? {}, cx, cy, c.w, x, o);
      }
      cx += c.w;
    }
    cy += o.rowH;
  }
  return cy;
}

/** 可放進表格的行數（扣掉表頭）。 */
function rowsFit(y: number, maxY: number, rowH: number, header: boolean): number {
  return Math.max(0, Math.floor((maxY - y) / rowH) - (header ? 1 : 0));
}

function noteSeg(p: P, healthP = 0.18): Seg | null {
  const x = p.r.next();
  if (x < healthP) return [p.pk(HEALTH, HEALTH_EN), 'pii_value'];
  if (x < 0.7) return [p.pk(NOTES, NOTES_EN), 'text'];
  return null;
}
const segCell = (s: Seg | null): Cell => (s ? V(s[0], s[1], s[2]) : null);

/**
 * 物流軌跡（新到舊）：state 0 已簽收、1 配送失敗、2 轉運中。時間遞減，不晚於 12/14。
 * 簽收人、配送員姓名和事件文字在同一框 → pii_value + inline。
 */
function trackingEvents(p: P, state: number): Array<[string, Seg]> {
  const { r, T } = p;
  const evs: Seg[] = [];
  if (state === 0) evs.push([`${T('由', 'Signed by')} ${p.name()}${T(' 簽收', '')}`, 'pii_value', { inline: true }]);
  if (state === 1) evs.push([p.pk(FAIL, FAIL_EN), 'text']);
  if (state !== 2) evs.push([`${T('配送員', 'Courier')} ${p.name()} ${T('配送中', 'out for delivery')}`, 'pii_value', { inline: true }]);
  const d1 = p.depot();
  const d2 = p.depot();
  evs.push([`${T('抵達', 'Arrived at')} ${d1}`, 'text']);
  evs.push([`${T('自', 'Left')} ${d2}${T(' 發出', '')}`, 'text']);
  evs.push([`${T('抵達', 'Arrived at')} ${d2}`, 'text']);
  evs.push([`${T('已取件', 'Picked up')} · ${p.pk(MERCHANTS, MERCHANTS_EN)}`, 'text']);
  evs.push([T('已建立託運單', 'Shipment created'), 'text']);
  let t = r.int(4, 13) * 1440 + r.int(8 * 60, 21 * 60);
  return evs.map((e): [string, Seg] => {
    const s = stamp(t, p.en);
    t -= r.int(25, 900);
    return [s, e];
  });
}

/** 卡號末四碼的各種呈現。 */
function cardTail(p: P, withBrand: boolean): string {
  const r = p.r;
  const d = r.digits(4);
  const b = r.pick(['Visa', 'Mastercard', 'JCB', 'AMEX']);
  const opts = [`•••• ${d}`, `**** **** **** ${d}`, p.T(`末四碼 ${d}`, `ending ${d}`)];
  if (withBrand) opts.push(`${b} ${d}`, `${b} •••• ${d}`, d);
  return r.pick(opts);
}
function maskedAcct(p: P): string {
  const r = p.r;
  return r.pick([`****${r.digits(4)}`, `${r.digits(3)}-***-***${r.digits(3)}`, p.T(`尾號 ${r.digits(4)}`, `ending ${r.digits(4)}`), `••••${r.digits(4)}`]);
}
function maskedId(r: Rng): string {
  const id = fakeTwId(r);
  return r.pick([maskMiddle(id, 3, 3), maskMiddle(id, 4, 2), maskMiddle(id, 1, 4, '•')]);
}

/** 系統通知橫幅（手機／平板）：App 名稱與時間是 notification_meta（optional），標題與內文是 notification_text。 */
function banner(p: P, x: number, y: number, w: number): void {
  const { r, T } = p;
  const f = p.f - 1;
  p.icon(x + 12, y + 12, 22, 22);
  p.put(r.pick(APPS), x + 42, y + 14, f - 1, 'notification_meta', { optional: true }, { maxW: w - 150 });
  const when = r.pick([T('現在', 'now'), T(`${r.int(1, 59)} 分鐘前`, `${r.int(1, 59)}m ago`), hm(r)]);
  p.putR(when, x + w - 12, y + 14, f - 1, 'notification_meta', { optional: true });
  const k = r.int(0, 4);
  let title: string;
  let body: string;
  if (k === 0) {
    title = T(`改址申請 ${reqNo(r)}`, `Address change ${reqNo(r)}`);
    body = T(`${p.name()} 申請改送 ${p.addr()}`, `${p.name()} asked to redirect to ${p.addr()}`);
  } else if (k === 1) {
    title = T('異常件通報', 'Delivery exception');
    body = `${trackNo(r)} ${p.pk(FAIL, FAIL_EN)}`;
  } else if (k === 2) {
    title = T(`新訊息：${p.name()}`, `New message: ${p.name()}`);
    body = T('我在樓下了，請問司機到哪了？', "I'm downstairs, where is the driver?");
  } else if (k === 3) {
    title = T('COD 差額提醒', 'COD variance');
    body = T(`${driverId(r)} 今日差額 ${p.money(r.int(50, 3000))}`, `${driverId(r)} variance today ${p.money(r.int(50, 3000))}`);
  } else {
    title = T('溫控警示', 'Reefer alert');
    body = T(`${plate(r)} 冷藏 9.4°C 超過門檻`, `${plate(r)} at 9.4°C, above limit`);
  }
  p.put(title, x + 12, y + 42, f, 'notification_text', {}, { maxW: w - 24 });
  p.put(body, x + 12, y + 42 + Math.round(f * 1.45), f, 'notification_text', {}, { maxW: w - 24 });
  const h = 42 + Math.round(f * 1.45) + Math.round(f * 1.2) + 12;
  p.block({ x, y, w, h });
}

/** 表單欄位：標籤在上，輸入框內是值或提示文字。回傳下一列 y。 */
function field(p: P, x: number, y: number, w: number, label: string, value: string | null, ph: string, font: number, kind: TruthKind = 'input_value', lines = 1): number {
  p.put(label, x, y, font - 1, 'label', {}, { maxW: w });
  const iy = y + Math.round((font - 1) * 1.2) + 8;
  const step = Math.round(font * 1.4);
  if (value) {
    if (lines > 1) wrapPut(p, x + 10, iy + 8, w - 20, value, kind, font, lines, step);
    else p.put(value, x + 10, iy + 8, font, kind, {}, { maxW: w - 20 });
  } else {
    p.put(ph, x + 10, iy + 8, font, 'placeholder', {}, { maxW: w - 20 });
  }
  return iy + 8 + step * (lines - 1) + Math.round(font * 1.2) + 8 + 16;
}
function fieldH(font: number, lines = 1): number {
  return Math.round((font - 1) * 1.2) + 8 + 8 + Math.round(font * 1.4) * (lines - 1) + Math.round(font * 1.2) + 8 + 16;
}

type FieldDef = [string, () => string, string, number?];
/** 個資表單：多欄排列；值存在時是 input_value，否則顯示 placeholder。 */
function formGrid(p: P, a: Area, y: number, fields: readonly FieldDef[], fillP: number, maxY: number): number {
  const { r, f } = p;
  const w = a.x1 - a.x0;
  const cols = w >= 900 ? 3 : w >= 560 ? 2 : 1;
  const gap = 24;
  const gw = Math.floor((w - (cols - 1) * gap) / cols);
  let rowY = y;
  let ci = 0;
  let rowH = 0;
  for (const fd of fields) {
    const lines = fd[3] ?? 1;
    const need = fieldH(f, lines);
    if (rowY + need > maxY) break;
    const x = a.x0 + ci * (gw + gap);
    const filled = r.chance(fillP);
    field(p, x, rowY, gw, fd[0], filled ? fd[1]() : null, fd[2], f, 'input_value', lines);
    rowH = Math.max(rowH, need);
    ci++;
    if (ci === cols) {
      ci = 0;
      rowY += rowH;
      rowH = 0;
    }
  }
  return rowY + rowH;
}

/** 地圖區：道路名稱與站點編號（公共地名 → text）。 */
function mapLabels(p: P, x: number, y: number, w: number, h: number, pins: number): void {
  const { r, f } = p;
  const nRoads = r.int(5, 10);
  for (let k = 0; k < nRoads; k++) {
    p.put(p.pk(ROADS_MAP, ROADS_MAP_EN), x + r.int(0, Math.max(0, w - 120)), y + r.int(0, Math.max(0, h - 24)), f - 2, 'text', {}, { soft: true });
  }
  for (let k = 1; k <= pins; k++) {
    p.put(String(k), x + r.int(10, Math.max(10, w - 30)), y + r.int(10, Math.max(10, h - 30)), f - 1, 'text', {}, { soft: true });
  }
}

// ======================================================================
// 版型
// ======================================================================

// ---------- 派車看板 ----------
function bDispatch(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('派車看板', 'Dispatch Board'));
  let y = a.y0;
  p.seq(a.x0, y, f, 22, [
    [day(r, p.en), 'text'],
    [`${T('站點', 'Depot')}${p.sep}${p.depot()}`, 'text'],
    [T(`待派 ${r.int(3, 60)}`, `Unassigned ${r.int(3, 60)}`), 'text'],
    [T(`配送中 ${r.int(40, 300)}`, `Out for delivery ${r.int(40, 300)}`), 'text'],
    [T('自動派車', 'Auto-assign'), 'text'],
  ], a.x1);
  y += Math.round(f * 2.6);
  const gap = 14;
  const laneW = r.int(210, 260);
  const nLanes = Math.max(2, Math.floor((a.x1 - a.x0 + gap) / (laneW + gap)));
  const ls = Math.round(f * 1.5);
  for (let li = 0; li < nLanes; li++) {
    const lx = a.x0 + li * (laneW + gap);
    let ly = y;
    if (li === 0 && r.chance(0.6)) {
      p.put(T(`未指派（${r.int(3, 40)}）`, `Unassigned (${r.int(3, 40)})`), lx, ly, f + 1, 'text');
      ly += Math.round((f + 1) * 1.2) + 6;
      p.put(T('拖曳卡片以指派', 'Drag a card to assign'), lx, ly, f - 1, 'text', {}, { maxW: laneW });
    } else {
      p.put(p.name(), lx, ly, f + 1, 'pii_value', {}, { maxW: Math.round(laneW * 0.55) });
      p.putR(driverId(r), lx + laneW - 4, ly + 1, f - 1, 'account');
      ly += Math.round((f + 1) * 1.2) + 6;
      p.seq(lx, ly, f - 1, 10, [[plate(r), 'pii_value'], [p.pk(VEH, VEH_EN), 'text'], [`${r.int(4, 38)}/${r.int(38, 60)}`, 'text']], lx + laneW);
    }
    ly += Math.round(f * 1.2) + 14;
    const cardH = ls * 4 + 12;
    while (ly + cardH <= a.y1) {
      const cx = lx + 8;
      const cw = laneW - 16;
      p.put(trackNo(r), cx, ly + 6, f - 1, 'text', {}, { maxW: Math.round(cw * 0.62) });
      p.putR(p.pk(WINDOWS, WINDOWS_EN), cx + cw, ly + 6, f - 1, 'text');
      const nm = r.chance(0.3) ? maskName(r, p.name()) : p.name();
      p.put(nm, cx, ly + 6 + ls, f, 'pii_value', {}, { maxW: Math.round(cw * 0.55) });
      if (r.chance(0.5)) p.putR(p.pk(TAGS, TAGS_EN), cx + cw, ly + 6 + ls, f - 2, 'text');
      p.put(p.addr(), cx, ly + 6 + ls * 2, f - 1, 'pii_value', {}, { maxW: cw });
      if (r.chance(0.4)) p.put(`${T('代收', 'COD')} ${p.money(r.int(1, 120) * 50)}`, cx, ly + 6 + ls * 3, f - 1, 'other_amount', {}, { maxW: cw });
      else p.put(`${r.int(1, 5)} ${T('件', 'pcs')} · ${(r.int(5, 300) / 10).toFixed(1)} kg`, cx, ly + 6 + ls * 3, f - 1, 'text');
      ly += cardH + 10;
    }
  }
}

// ---------- 路線規劃 ----------
function bRoute(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('路線規劃', 'Route Planning'));
  const n = r.int(12, 34);
  const panelW = Math.min(300, Math.round((a.x1 - a.x0) * 0.3));
  const items: KV[] = [
    [T('路線', 'Route'), `R-${letters(r, 2)}-${pad2(r.int(1, 40))}`, 'text'],
    [T('車牌', 'Plate'), plate(r), 'pii_value'],
    [T('司機', 'Driver'), p.name(), 'pii_value'],
    [T('司機手機', 'Mobile'), fakeMobile(r), 'phone'],
    [T('出車站點', 'Depot'), p.depot(), 'text'],
    [T('停靠點', 'Stops'), String(n), 'text'],
    [T('總里程', 'Distance'), `${(r.int(250, 1600) / 10).toFixed(1)} km`, 'text'],
    [T('預估時間', 'Est. time'), `${r.int(3, 9)}h ${pad2(r.int(0, 59))}m`, 'text'],
    [T('載重', 'Load'), `${r.int(120, 900)} / ${r.pick([900, 1750, 3500])} kg`, 'text'],
  ];
  if (r.chance(0.4)) items.push([T('車機序號', 'Telematics ID'), telematics(r), 'account']);
  const ly = kvBlock(p, a.x0, a.y0, panelW, items, { style: r.pick<KvStyle>(['side', 'below', 'inline']), maxY: a.y1 - f * 3 });
  p.seq(a.x0, ly + 8, f, 18, [[T('重新最佳化', 'Re-optimise'), 'text'], [T('發佈路線', 'Publish'), 'text']], a.x0 + panelW);
  const mx = a.x0 + panelW + 24;
  const mw = a.x1 - mx;
  const my = a.y0;
  const mh = Math.round((a.y1 - a.y0) * r.pick([0.38, 0.45, 0.5]));
  mapLabels(p, mx, my, mw, mh, Math.min(n, 14));
  const ty = my + mh + 16;
  const cols: Col[] = [
    { h: '#', w: 36 }, { h: 'ETA', w: 64 }, { h: T('收件人', 'Recipient'), w: 104 }, { h: T('地址', 'Address'), w: r.int(220, 320) },
    { h: T('電話', 'Phone'), w: 130 }, { h: T('件數', 'Pcs'), w: 52 }, { h: T('時段', 'Window'), w: 84 }, { h: T('備註', 'Note'), w: 260 },
  ];
  const rowH = Math.round(f * 2);
  const header = r.chance(0.85);
  const rows: Cell[][] = [];
  const nRows = Math.min(n, rowsFit(ty, a.y1, rowH, header));
  for (let k = 0; k < nRows; k++) {
    rows.push([String(k + 1), hm(r, 8, 20), V(p.name(), 'pii_value'), V(p.addr(), 'pii_value'), V(r.chance(0.4) ? maskPhone(r) : p.phone(), 'phone'), String(r.int(1, 4)), p.pk(WINDOWS, WINDOWS_EN), segCell(noteSeg(p))]);
  }
  table(p, mx, ty, cols, rows, { font: f - 1, rowH, maxY: a.y1, header });
}

// ---------- 司機名冊 ----------
function bRoster(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('司機名冊', 'Driver Roster'));
  const header = r.chance(0.7);
  let y = a.y0;
  if (header) {
    p.seq(a.x0, y, f, 20, [[T('站點：全部', 'Depot: All'), 'text'], [T('狀態：在職', 'Status: Active'), 'text'], [T('搜尋姓名／司機編號／車牌', 'Search name / driver ID / plate'), 'placeholder'], [T('匯出 CSV', 'Export CSV'), 'text']], a.x1);
    y += Math.round(f * 2.6);
  }
  const cols: Col[] = [
    { h: T('司機編號', 'Driver ID'), w: 100 }, { h: T('姓名', 'Name'), w: 100 }, { h: T('手機', 'Mobile'), w: 132 }, { h: T('車牌', 'Plate'), w: 96 },
    { h: T('車型', 'Vehicle'), w: 120 }, { h: T('所屬站點', 'Depot'), w: 140 }, { h: T('合約', 'Contract'), w: 84 }, { h: T('今日件數', 'Today'), w: 72 },
    { h: T('狀態', 'Status'), w: 90 }, { h: T('駕照到期', 'License exp.'), w: 104 }, { h: T('識別證號', 'Badge'), w: 100 },
  ];
  const rowH = Math.round(f * r.pick([1.9, 2.1, 2.4]));
  const scrollX = r.chance(0.25) ? r.int(40, 160) : 0;
  const maxY = a.y1 - f * 2;
  const n = rowsFit(y, maxY, rowH, header);
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    rows.push([
      V(driverId(r), 'account'), V(r.chance(0.15) ? maskName(r, p.name()) : p.name(), 'pii_value'), V(r.chance(0.25) ? maskPhone(r) : fakeMobile(r), 'phone'),
      V(plate(r), 'pii_value'), p.pk(VEH, VEH_EN), p.depot(), p.pk(CONTRACT, CONTRACT_EN), String(r.int(0, 80)), p.pk(DRV_STATUS, DRV_STATUS_EN),
      futureDate(r, p.en), V(badgeNo(r), 'account'),
    ]);
  }
  const end = table(p, a.x0, y, cols, rows, { font: f, rowH, maxY, header, scrollX });
  p.put(T(`第 ${r.int(1, 9)} / ${r.int(10, 30)} 頁`, `Page ${r.int(1, 9)} of ${r.int(10, 30)}`), a.x0, Math.min(end + 6, a.y1 - Math.round(f * 1.2)), f - 1, 'text');
}

// ---------- 司機資料 ----------
function bDriverDetail(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('司機資料', 'Driver Profile'));
  let y = a.y0;
  p.put(p.name(), a.x0, y, f + 6, 'pii_value', {}, { maxW: a.x1 - a.x0 });
  y += Math.round((f + 6) * 1.2) + 8;
  p.seq(a.x0, y, f, 16, [
    [`${T('司機編號', 'Driver ID')} ${driverId(r)}`, 'account', { inline: true }],
    [p.depot(), 'text'],
    [p.pk(CONTRACT, CONTRACT_EN), 'text'],
    [p.pk(DRV_STATUS, DRV_STATUS_EN), 'text'],
  ], a.x1);
  y += Math.round(f * 2.6);
  const two = a.x1 - a.x0 > 820;
  const colW = two ? Math.floor((a.x1 - a.x0 - 40) / 2) : a.x1 - a.x0;
  const style = r.pick<KvStyle>(['side', 'side', 'inline', 'below']);
  const masked = r.chance(0.5);
  const s1: KV[] = [
    [T('身分證字號', 'National ID'), masked ? maskedId(r) : fakeTwId(r), 'id_number'],
    [T('出生日期', 'Date of birth'), fakeBirthday(r), 'pii_value'],
    [T('手機', 'Mobile'), fakeMobile(r), 'phone'],
    ['Email', personalEmail(r), 'email'],
    [T('通訊地址', 'Address'), p.addr(), 'pii_value'],
    [T('緊急聯絡人', 'Emergency contact'), p.name(), 'pii_value'],
    [T('關係', 'Relation'), p.pk(RELATION, RELATION_EN), 'text'],
    [T('緊急聯絡電話', 'Emergency phone'), p.phone(), 'phone'],
  ];
  const s2: KV[] = [
    [T('駕照號碼', 'License no.'), masked ? maskedId(r) : fakeTwId(r), 'id_number'],
    [T('駕照類別', 'License class'), p.pk(LICENSE, LICENSE_EN), 'text'],
    [T('駕照到期', 'License expiry'), futureDate(r, p.en), 'text'],
    [T('車牌', 'Plate'), plate(r), 'pii_value'],
    [T('車輛編號', 'Fleet no.'), fleetNo(r), 'text'],
    [T('識別證號', 'Badge no.'), badgeNo(r), 'account'],
    [T('門禁卡號', 'Access card'), accessCard(r), 'account'],
    [T('到職日', 'Start date'), pastDate(r, p.en), 'text'],
  ];
  const s3: KV[] = [
    [T('撥款銀行', 'Payout bank'), p.pk(BANKS, BANKS_EN), 'text'],
    [T('撥款帳號', 'Payout account'), r.chance(0.4) ? maskedAcct(p) : fakeBankAccount(r), 'account'],
    [T('押金餘額', 'Deposit balance'), p.money(r.int(0, 30) * 1000), 'balance_labeled'],
    [T('本月結算', 'Payout this month'), p.money(r.int(18000, 72000)), 'other_amount'],
    [T('每件計酬', 'Per-parcel rate'), p.money(r.int(25, 60)), 'other_amount'],
    [T('準時率', 'On-time rate'), `${(r.int(880, 999) / 10).toFixed(1)}%`, 'text'],
    [T('客訴', 'Complaints'), String(r.int(0, 6)), 'text'],
  ];
  const sect = (title: string, items: KV[], x: number, y0: number, w: number): number => {
    p.put(title, x, y0, f + 1, 'text');
    return kvBlock(p, x, y0 + Math.round((f + 1) * 1.2) + 10, w, items, { style, maxY: a.y1 }) + 14;
  };
  const notes = (x: number, y0: number, w: number): void => {
    p.put(T('備註', 'Notes'), x, y0, f + 1, 'text');
    let ny = y0 + Math.round((f + 1) * 1.2) + 10;
    const k = r.int(1, 3);
    for (let i = 0; i < k; i++) {
      const health = r.chance(0.35);
      const t = health ? p.pk(DRIVER_HEALTH, DRIVER_HEALTH_EN) : p.pk(DRIVER_NOTES, DRIVER_NOTES_EN);
      const used = wrapPut(p, x, ny, w, t, health ? 'pii_value' : 'text', f, 2, Math.round(f * 1.45));
      ny += used * Math.round(f * 1.45) + 6;
    }
  };
  if (two) {
    let yl = sect(T('基本資料', 'Personal'), s1, a.x0, y, colW);
    yl = sect(T('證照與車輛', 'License & vehicle'), s2, a.x0, yl, colW);
    const xr = a.x0 + colW + 40;
    const yr = sect(T('撥款與績效', 'Payout & KPIs'), s3, xr, y, colW);
    notes(xr, yr, colW);
  } else {
    let yy = sect(T('基本資料', 'Personal'), s1, a.x0, y, colW);
    yy = sect(T('證照與車輛', 'License & vehicle'), s2, a.x0, yy, colW);
    yy = sect(T('撥款與績效', 'Payout & KPIs'), s3, a.x0, yy, colW);
    notes(a.x0, yy, colW);
  }
}

// ---------- 新進司機到職表（HR 個資表單） ----------
function bOnboard(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('新進司機到職資料', 'Driver Onboarding'));
  let y = a.y0;
  p.seq(a.x0, y, f - 1, 18, [
    [`${T('申請編號', 'Application')} OB-2026-${r.digits(5)}`, 'text'],
    [`${T('建立者', 'Created by')} ${username(r)}`, 'account', { inline: true }],
    [T('步驟 1／3 基本資料', 'Step 1 of 3 · Personal'), 'text'],
  ], a.x1);
  y += Math.round(f * 2.4);
  const fields: FieldDef[] = [
    [T('姓名 *', 'Full name *'), () => p.name(), T('請輸入姓名', 'Enter full name')],
    [T('身分證字號 *', 'National ID *'), () => fakeTwId(r), T('例：A123456789', 'e.g. A123456789')],
    [T('出生日期 *', 'Date of birth *'), () => fakeBirthday(r), 'YYYY/MM/DD'],
    [T('手機 *', 'Mobile *'), () => fakeMobile(r), T('例：0912-345-678', 'e.g. 0912-345-678')],
    ['Email', () => personalEmail(r), 'name@example.com'],
    [T('戶籍地址', 'Registered address'), () => p.addr(), T('請輸入戶籍地址', 'Enter address')],
    [T('通訊地址', 'Mailing address'), () => p.addr(), T('同戶籍地址可免填', 'Leave blank if same')],
    [T('緊急聯絡人', 'Emergency contact'), () => p.name(), T('姓名', 'Name')],
    [T('緊急聯絡人電話', 'Emergency phone'), () => p.phone(), T('電話', 'Phone')],
    [T('駕照類別', 'License class'), () => p.pk(LICENSE, LICENSE_EN), T('請選擇', 'Select')],
    [T('駕照有效期限', 'License expiry'), () => futureDate(r, p.en), 'YYYY/MM/DD'],
    [T('自備車牌號碼', 'Own vehicle plate'), () => plate(r), T('例：ABC-1234', 'e.g. ABC-1234')],
    [T('合作類型', 'Contract type'), () => p.pk(CONTRACT, CONTRACT_EN), T('請選擇', 'Select')],
    [T('撥款銀行', 'Payout bank'), () => p.pk(BANKS, BANKS_EN), T('請選擇', 'Select')],
    [T('撥款帳號', 'Account number'), () => fakeBankAccount(r), T('請輸入帳號', 'Enter account no.')],
    [T('預計到職日', 'Start date'), () => soonDay(r, p.en), 'YYYY/MM/DD'],
    [T('期望月薪', 'Expected monthly pay'), () => p.money(r.int(32, 60) * 1000), T('例：40,000', 'e.g. 40,000')],
    [T('健康狀況聲明', 'Health declaration'), () => p.pk(['無', '高血壓，服藥控制中', '無重大疾病', '曾有腰椎手術'], ['None', 'Hypertension, on medication', 'No major illness', 'Past lumbar surgery']), T('如無請填「無」', 'Type "None" if none')],
  ];
  formGrid(p, a, y, fields, 0.82, a.y1 - f * 3);
  p.seq(a.x0, a.y1 - Math.round(f * 1.6), f, 24, [[T('儲存草稿', 'Save draft'), 'text'], [T('下一步', 'Next'), 'text']], a.x1);
}

// ---------- 車隊即時追蹤 ----------
function bFleet(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('車隊即時追蹤', 'Live Fleet Tracking'));
  let y = a.y0;
  const nv = r.int(20, 80);
  p.seq(a.x0, y, f, 20, [
    [T(`車輛 ${nv} 台`, `${nv} vehicles`), 'text'],
    [T(`行駛中 ${r.int(5, nv)}`, `Moving ${r.int(5, nv)}`), 'text'],
    [T(`怠速 ${r.int(0, 9)}`, `Idle ${r.int(0, 9)}`), 'text'],
    [T(`離線 ${r.int(0, 5)}`, `Offline ${r.int(0, 5)}`), 'text'],
  ], a.x1);
  y += Math.round(f * 2.4);
  const listW = Math.min(340, Math.round((a.x1 - a.x0) * 0.36));
  const ls = Math.round(f * 1.45);
  const cardH = ls * 4 + 14;
  let ly = y;
  while (ly + cardH <= a.y1) {
    p.put(fleetNo(r), a.x0, ly, f, 'text');
    p.putR(plate(r), a.x0 + listW - 8, ly, f, 'pii_value');
    p.put(p.name(), a.x0, ly + ls, f - 1, 'pii_value', {}, { maxW: Math.round(listW * 0.5) });
    const spd = r.int(0, 98);
    p.putR(spd > 3 ? `${spd} km/h` : T('怠速', 'Idle'), a.x0 + listW - 8, ly + ls, f - 1, 'text');
    p.put(p.pk(LOCS, LOCS_EN), a.x0, ly + ls * 2, f - 1, 'text', {}, { maxW: listW - 8 });
    const temp = r.chance(0.4) ? ` · ${T('冷藏', 'Reefer')} ${(r.int(-200, 80) / 10).toFixed(1)}°C` : '';
    p.put(`${T('更新', 'Ping')} ${hms(r)}${temp}`, a.x0, ly + ls * 3, f - 2, 'text', {}, { maxW: listW - 8 });
    ly += cardH + 6;
  }
  const mx = a.x0 + listW + 20;
  const mw = a.x1 - mx;
  const alertsH = r.chance(0.7) ? Math.round((a.y1 - y) * 0.32) : 0;
  const mh = a.y1 - y - alertsH - (alertsH ? 16 : 0);
  mapLabels(p, mx, y, mw, mh, 0);
  const tags = r.int(4, 10);
  for (let k = 0; k < tags; k++) {
    p.put(plate(r), mx + r.int(10, Math.max(10, mw - 90)), y + r.int(10, Math.max(10, mh - 30)), f - 2, 'pii_value', {}, { soft: true });
  }
  if (alertsH) {
    let ay = y + mh + 16;
    p.put(T('即時警示', 'Alerts'), mx, ay, f + 1, 'text');
    ay += Math.round((f + 1) * 1.2) + 8;
    while (ay + f * 1.2 <= a.y1) {
      if (r.chance(0.25)) {
        const lab = T('疲勞駕駛提醒：', 'Fatigue alert: ');
        const nm = p.name();
        p.seq(mx, ay, f - 1, 14, [[hm(r), 'text'], [`${lab}${nm} ${T('已連續駕駛', 'driving for')} ${r.int(4, 5)}h${pad2(r.int(0, 59))}m`, 'pii_value', { inline: true }]], a.x1);
      } else {
        p.seq(mx, ay, f - 1, 14, [[hm(r), 'text'], [p.pk(ALERTS, ALERTS_EN), 'text'], [plate(r), 'pii_value'], [fleetNo(r), 'text']], a.x1);
      }
      ay += Math.round(f * 1.9);
    }
  }
}

// ---------- 車輛資料 ----------
function bVehicle(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('車輛資料', 'Vehicle Detail'));
  let y = a.y0;
  p.put(plate(r), a.x0, y, f + 8, 'pii_value');
  y += Math.round((f + 8) * 1.2) + 6;
  p.seq(a.x0, y, f, 16, [[fleetNo(r), 'text'], [p.pk(VEH, VEH_EN), 'text'], [p.depot(), 'text'], [p.pk(['營運中', '保養中', '停駛'], ['In service', 'In maintenance', 'Parked']), 'text']], a.x1);
  y += Math.round(f * 2.4);
  const fuel = r.chance(0.2) ? fakeCard(r) : cardTail(p, false);
  const items: KV[] = [
    [T('車身號碼', 'VIN'), vin(r), 'pii_value'],
    [T('出廠年月', 'Built'), `${r.int(2015, 2025)}/${pad2(r.int(1, 12))}`, 'text'],
    [T('牌照類別', 'Plate type'), T('營業貨運', 'Commercial freight'), 'text'],
    [T('保險公司', 'Insurer'), r.pick(INSURERS), 'text'],
    [T('保單號碼', 'Policy no.'), policyNo(r), 'account'],
    [T('保險到期', 'Policy expiry'), futureDate(r, p.en), 'text'],
    [T('驗車到期', 'Inspection due'), futureDate(r, p.en), 'text'],
    [T('加油卡', 'Fuel card'), fuel, 'card'],
    [T('車機序號', 'Telematics ID'), telematics(r), 'account'],
    [T('目前司機', 'Current driver'), p.name(), 'pii_value'],
    [T('司機手機', 'Driver mobile'), fakeMobile(r), 'phone'],
    [T('里程', 'Odometer'), `${withCommas(r.int(12000, 480000))} km`, 'text'],
  ];
  const wide = a.x1 - a.x0 >= 700;
  y = kvBlock(p, a.x0, y, a.x1 - a.x0, items, { cols: wide ? 2 : 1, style: r.pick<KvStyle>(['side', 'below', 'inline']), maxY: a.y1 }) + 10;
  if (y + f * 6 > a.y1) return;
  p.put(T('保養紀錄', 'Maintenance log'), a.x0, y, f + 1, 'text');
  y += Math.round((f + 1) * 1.2) + 10;
  const cols: Col[] = [{ h: T('日期', 'Date'), w: 100 }, { h: T('項目', 'Item'), w: 190 }, { h: T('里程', 'Odometer'), w: 100 }, { h: T('費用', 'Cost'), w: 100 }, { h: T('保養廠', 'Garage'), w: 170 }, { h: T('經辦', 'Handled by'), w: 90 }];
  const rowH = Math.round(f * 2);
  const accident = r.chance(0.4);
  const maxY = a.y1 - (accident ? f * 5 : 0);
  const n = Math.min(r.int(3, 8), rowsFit(y, maxY, rowH, true));
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) rows.push([pastDate(r, p.en), p.pk(MAINT, MAINT_EN), `${withCommas(r.int(10000, 400000))} km`, V(p.money(r.int(800, 38000)), 'other_amount'), r.pick(GARAGES), V(p.name(), 'pii_value')]);
  y = table(p, a.x0, y, cols, rows, { font: f - 1, rowH, maxY }) + 10;
  if (accident && y + f * 4 <= a.y1) {
    p.put(T('事故紀錄', 'Incidents'), a.x0, y, f + 1, 'text');
    y += Math.round((f + 1) * 1.2) + 8;
    const injury = r.chance(0.5);
    const t = injury
      ? p.pk(['追撞事故，司機頸部挫傷送醫', '倒車時夾傷隨車人員左手', '急煞導致司機肋骨挫傷'], ['Rear-end collision, driver treated for whiplash', 'Helper’s left hand crushed while reversing', 'Hard braking, driver bruised ribs'])
      : p.pk(['倒車擦撞護欄，左後保險桿凹陷', '停車場被刮傷右側車門', '擋風玻璃飛石裂痕'], ['Scraped barrier reversing, rear bumper dented', 'Right door scratched in car park', 'Windscreen chipped by stone']);
    p.seq(a.x0, y, f, 16, [[pastDate(r, p.en), 'text'], [t, injury ? 'pii_value' : 'text']], a.x1);
  }
}

// ---------- 入庫驗收 ----------
function bReceiving(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('入庫驗收', 'Inbound Receiving'));
  let y = a.y0;
  const items: KV[] = [
    [T('ASN 編號', 'ASN'), asnNo(r), 'text'],
    [T('供應商', 'Supplier'), `${p.pk(MERCHANTS, MERCHANTS_EN)}${T(' 股份有限公司', ' Ltd.')}`, 'text'],
    [T('月台', 'Dock'), `D-${pad2(r.int(1, 24))}`, 'text'],
    [T('預計到貨', 'ETA'), `${day(r, p.en)} ${hm(r)}`, 'text'],
    [T('到貨車牌', 'Truck plate'), plate(r), 'pii_value'],
    [T('送貨司機', 'Driver'), p.name(), 'pii_value'],
    [T('司機電話', 'Driver phone'), fakeMobile(r), 'phone'],
    [T('驗收人員', 'Received by'), p.name(), 'pii_value'],
    [T('員工編號', 'Employee ID'), empId(r), 'account'],
    [T('溫層', 'Temp zone'), p.pk(['常溫', '冷藏', '冷凍'], ['Ambient', 'Chilled', 'Frozen']), 'text'],
  ];
  const w = a.x1 - a.x0;
  y = kvBlock(p, a.x0, y, w, items, { cols: w >= 1000 ? 3 : 2, style: r.pick<KvStyle>(['side', 'below']), maxY: a.y1 }) + 8;
  const cols: Col[] = [
    { h: T('項次', '#'), w: 44 }, { h: 'SKU', w: 110 }, { h: T('品名', 'Item'), w: 180 }, { h: T('預收', 'Expected'), w: 76 }, { h: T('實收', 'Received'), w: 76 },
    { h: T('差異', 'Diff'), w: 56 }, { h: T('儲位', 'Bin'), w: 90 }, { h: T('批號', 'Lot'), w: 100 }, { h: T('效期', 'Expiry'), w: 104 },
  ];
  const rowH = Math.round(f * 2);
  const maxY = a.y1 - f * 2;
  const n = rowsFit(y, maxY, rowH, true);
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    const exp = r.int(1, 200);
    const got = r.chance(0.8) ? exp : exp - r.int(1, Math.max(1, Math.min(5, exp)));
    rows.push([String(i + 1), sku(r), p.pk(PRODUCTS, PRODUCTS_EN), String(exp), String(got), String(got - exp), binLoc(r), `L${r.digits(6)}`, futureDate(r, p.en)]);
  }
  table(p, a.x0, y, cols, rows, { font: f - 1, rowH, maxY });
  p.seq(a.x0, a.y1 - Math.round(f * 1.2), f - 1, 20, [[`${T('掃描槍', 'Scanner')} ${pdaNo(r)} ${T('已連線', 'connected')}`, 'text'], [`${T('溫度紀錄', 'Temp log')} ${(r.int(-180, 60) / 10).toFixed(1)}°C`, 'text'], [T('完成驗收', 'Complete receipt'), 'text']], a.x1);
}

// ---------- 揀貨與包裝 ----------
function bPickPack(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('揀貨與包裝', 'Pick & Pack'));
  let y = a.y0;
  const lab = T('揀貨員', 'Picker');
  p.seq(a.x0, y, f, 18, [
    [`${T('波次', 'Wave')} W-${r.int(1100, 1299)}-${pad2(r.int(1, 12))}`, 'text'],
    [`${lab}${p.sep}${p.name()}`, 'pii_value', { inline: true }],
    [empId(r), 'account'],
    [`${T('進度', 'Progress')} ${r.int(1, 40)}/${r.int(40, 80)}`, 'text'],
  ], a.x1);
  y += Math.round(f * 2.6);
  const wide = a.x1 - a.x0 >= 980;
  const tw = wide ? Math.round((a.x1 - a.x0) * 0.58) : a.x1 - a.x0;
  const cols: Col[] = [{ h: T('儲位', 'Bin'), w: 86 }, { h: 'SKU', w: 100 }, { h: T('品名', 'Item'), w: Math.max(140, tw - 86 - 100 - 56 - 130 - 80) }, { h: T('數量', 'Qty'), w: 56 }, { h: T('訂單號', 'Order'), w: 130 }, { h: T('狀態', 'Status'), w: 80 }];
  const rowH = Math.round(f * 2);
  const slipH = wide ? 0 : Math.round((a.y1 - y) * 0.45);
  const maxY = a.y1 - slipH - (slipH ? 16 : 0);
  const n = rowsFit(y, maxY, rowH, true);
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) rows.push([binLoc(r), sku(r), p.pk(PRODUCTS, PRODUCTS_EN), String(r.int(1, 12)), orderNo(r), p.pk(['待揀', '已揀', '缺貨', '已覆核'], ['To pick', 'Picked', 'Short', 'Checked'])]);
  table(p, a.x0, y, cols, rows, { font: f - 1, rowH, maxY });
  const sx = wide ? a.x0 + tw + 24 : a.x0;
  const sy = wide ? y : maxY + 16;
  const sw = wide ? a.x1 - sx : a.x1 - a.x0;
  p.put(T('出貨單預覽', 'Packing slip preview'), sx, sy, f + 1, 'text');
  const items: KV[] = [
    [T('出貨單號', 'Shipment no.'), trackNo(r), 'text'],
    [T('訂單號', 'Order'), orderNo(r), 'text'],
    [T('收件人', 'Ship to'), p.name(), 'pii_value'],
    [T('電話', 'Phone'), r.chance(0.5) ? maskPhone(r) : fakeMobile(r), 'phone'],
    [T('地址', 'Address'), p.addr(), 'pii_value'],
    [T('箱型', 'Carton'), r.pick(['S 30×20×15', 'M 45×35×25', 'L 60×40×40']), 'text'],
    [T('重量', 'Weight'), `${(r.int(2, 250) / 10).toFixed(1)} kg`, 'text'],
    [T('包裝員', 'Packer'), p.name(), 'pii_value'],
  ];
  const ey = kvBlock(p, sx, sy + Math.round((f + 1) * 1.2) + 10, sw, items, { cols: wide || sw < 600 ? 1 : 2, maxY: a.y1 - f * 2 });
  p.seq(sx, Math.min(ey + 6, a.y1 - Math.round(f * 1.2)), f, 20, [[T('列印標籤', 'Print label'), 'text'], [T('完成裝箱', 'Close carton'), 'text']], a.x1);
}

// ---------- 簽收紀錄（POD） ----------
function bPod(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('簽收紀錄', 'Proof of Delivery'));
  let y = a.y0;
  const items: KV[] = [
    [T('託運單號', 'Waybill'), trackNo(r), 'text'],
    [T('配送時間', 'Delivered at'), `${day(r, p.en)} ${hm(r)}`, 'text'],
    [T('簽收人', 'Signed by'), p.name(), 'pii_value'],
    [T('簽收身分', 'Signer'), p.pk(SIGNER, SIGNER_EN), 'text'],
    [T('簽收驗證碼', 'Delivery PIN'), r.digits(r.pick([4, 6])), 'password'],
    [T('收件地址', 'Delivery address'), p.addr(), 'pii_value'],
    [T('GPS 座標', 'GPS'), gps(r), 'pii_value'],
    [T('與地址距離', 'Distance to address'), `${r.int(3, 180)} m`, 'text'],
    [T('司機', 'Driver'), p.name(), 'pii_value'],
    [T('司機編號', 'Driver ID'), driverId(r), 'account'],
    [T('車牌', 'Plate'), plate(r), 'pii_value'],
    [T('照片', 'Photos'), String(r.int(1, 3)), 'text'],
  ];
  const w = a.x1 - a.x0;
  y = kvBlock(p, a.x0, y, w, items, { cols: w >= 700 ? 2 : 1, style: r.pick<KvStyle>(['side', 'below', 'inline']), maxY: a.y1 }) + 8;
  if (y + f * 4 > a.y1) return;
  p.put(T('簽名', 'Signature'), a.x0, y, f, 'label');
  y += Math.round(f * 1.2) + 70;
  if (y + f * 3 > a.y1) return;
  p.put(T('配送軌跡', 'Tracking history'), a.x0, y, f + 1, 'text');
  y += Math.round((f + 1) * 1.2) + 8;
  for (const [ts, ev] of trackingEvents(p, 0)) {
    if (y + f * 1.2 > a.y1) break;
    p.seq(a.x0, y, f - 1, 16, [[ts, 'text'], ev], a.x1);
    y += Math.round(f * 1.9);
  }
}

// ---------- 配送失敗佇列 ----------
function bFailed(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('配送異常', 'Delivery Exceptions'), { tabs: [T(`未投遞 (${r.int(5, 90)})`, `Failed (${r.int(5, 90)})`), T(`待改約 (${r.int(0, 30)})`, `To reschedule (${r.int(0, 30)})`), T(`退回寄件人 (${r.int(0, 12)})`, `Return to sender (${r.int(0, 12)})`)] });
  let y = a.y0;
  p.seq(a.x0, y, f - 1, 18, [[T(`已選 ${r.int(0, 6)} 筆`, `${r.int(0, 6)} selected`), 'text'], [T('批次改約', 'Bulk reschedule'), 'text'], [T('退回寄件人', 'Return to sender'), 'text'], [T('匯出', 'Export'), 'text']], a.x1);
  y += Math.round(f * 2.4);
  const cols: Col[] = [
    { h: T('託運單號', 'Waybill'), w: 132 }, { h: T('收件人', 'Recipient'), w: 96 }, { h: T('電話', 'Phone'), w: 128 }, { h: T('次數', 'Tries'), w: 48 },
    { h: T('失敗原因', 'Reason'), w: 140 }, { h: T('下次配送', 'Next attempt'), w: 140 }, { h: T('司機', 'Driver'), w: 90 }, { h: T('備註', 'Note'), w: 280 },
  ];
  const rowH = Math.round(f * r.pick([2.0, 2.3]));
  const header = r.chance(0.85);
  const n = rowsFit(y, a.y1, rowH, header);
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    rows.push([
      trackNo(r), V(r.chance(0.35) ? maskName(r, p.name()) : p.name(), 'pii_value'), V(r.chance(0.4) ? maskPhone(r) : p.phone(), 'phone'), String(r.int(1, 3)),
      p.pk(FAIL, FAIL_EN), `${soonDay(r, p.en).slice(5)} ${p.pk(WINDOWS, WINDOWS_EN)}`, V(p.name(), 'pii_value'), segCell(noteSeg(p, 0.22)),
    ]);
  }
  table(p, a.x0, y, cols, rows, { font: f - 1, rowH, maxY: a.y1, header });
}

// ---------- 再配送彈窗 ----------
function bRedelivery(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('配送異常', 'Delivery Exceptions'));
  const mw = Math.min(580, a.x1 - a.x0 - 40);
  const mx = Math.round((p.W - mw) / 2);
  const my = a.y0 + r.int(0, 40);
  let y = my + 20;
  p.put(`${T('安排再配送', 'Reschedule')} · ${trackNo(r)}`, mx + 20, y, f + 2, 'text', {}, { maxW: mw - 70 });
  p.putR('✕', mx + mw - 16, y, f + 2, 'text');
  y += Math.round((f + 2) * 1.2) + 16;
  const method = r.int(0, 2);
  const items: KV[] = [
    [T('收件人', 'Recipient'), p.name(), 'pii_value'],
    [T('聯絡電話', 'Phone'), p.phone(), 'phone'],
    [T('原配送地址', 'Address'), p.addr(), 'pii_value'],
    [T('失敗原因', 'Reason'), p.pk(FAIL, FAIL_EN), 'text'],
    [T('改約日期', 'New date'), soonDay(r, p.en), 'text'],
    [T('時段', 'Window'), p.pk(WINDOWS, WINDOWS_EN), 'text'],
    [T('配送方式', 'Method'), [T('原地址再配送', 'Redeliver to address'), T('改至取件門市', 'Pickup store'), T('改至智慧櫃', 'Parcel locker')][method] ?? '', 'text'],
  ];
  if (method === 1) {
    items.push([T('取件門市', 'Pickup store'), p.store(), 'text']);
    items.push([T('門市地址', 'Store address'), fakeAddress(r), 'text']);
  } else if (method === 2) {
    items.push([T('智慧櫃站點', 'Locker site'), `${p.store()} ${T('智慧櫃', 'locker')}`, 'text']);
  }
  const nt = noteSeg(p, 0.3);
  if (nt) items.push([T('給司機的備註', 'Note to driver'), nt[0], nt[1]]);
  y = kvBlock(p, mx + 20, y, mw - 40, items, { style: r.pick<KvStyle>(['side', 'below']), maxY: p.H - 60 }) + 8;
  p.putR(T('確認改約', 'Confirm'), mx + mw - 20, y, f, 'text');
  p.putR(T('取消', 'Cancel'), mx + mw - 20 - textWidth(T('確認改約', 'Confirm'), f) - 24, y, f, 'text');
  y += Math.round(f * 1.2) + 20;
  p.block({ x: mx, y: my, w: mw, h: y - my });
  const cols: Col[] = [{ h: T('託運單號', 'Waybill'), w: 140 }, { h: T('收件人', 'Recipient'), w: 100 }, { h: T('電話', 'Phone'), w: 130 }, { h: T('失敗原因', 'Reason'), w: 150 }, { h: T('司機', 'Driver'), w: 96 }, { h: T('狀態', 'Status'), w: 100 }];
  const rowH = Math.round(f * 2.1);
  const n = rowsFit(a.y0, a.y1, rowH, true);
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) rows.push([trackNo(r), V(p.name(), 'pii_value'), V(r.chance(0.5) ? maskPhone(r) : p.phone(), 'phone'), p.pk(FAIL, FAIL_EN), V(p.name(), 'pii_value'), p.pk(SHIP_STATUS, SHIP_STATUS_EN)]);
  table(p, a.x0, a.y0, cols, rows, { font: f - 1, rowH, maxY: a.y1, soft: true });
}

// ---------- 退貨／RMA ----------
function bReturns(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('退貨／RMA 處理', 'Returns / RMA'));
  let y = a.y0;
  p.seq(a.x0, y, f, 18, [[T(`待驗收 ${r.int(1, 40)}`, `To inspect ${r.int(1, 40)}`), 'text'], [T(`待退款 ${r.int(0, 20)}`, `To refund ${r.int(0, 20)}`), 'text'], [T('搜尋 RMA／訂單／客戶', 'Search RMA / order / customer'), 'placeholder']], a.x1);
  y += Math.round(f * 2.6);
  const wide = a.x1 - a.x0 >= 1000;
  const lw = wide ? Math.round((a.x1 - a.x0) * 0.52) : a.x1 - a.x0;
  const cols: Col[] = [{ h: 'RMA', w: 120 }, { h: T('原訂單', 'Order'), w: 120 }, { h: T('客戶', 'Customer'), w: 90 }, { h: T('申請日', 'Opened'), w: 96 }, { h: T('原因', 'Reason'), w: Math.max(110, lw - 120 - 120 - 90 - 96 - 84) }, { h: T('狀態', 'Status'), w: 84 }];
  const rowH = Math.round(f * 2.1);
  const n = rowsFit(y, a.y1, rowH, true);
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) rows.push([rmaNo(r), orderNo(r), V(r.chance(0.3) ? maskName(r, p.name()) : p.name(), 'pii_value'), day(r, p.en), p.pk(RMA_WHY, RMA_WHY_EN), p.pk(RMA_STATUS, RMA_STATUS_EN)]);
  table(p, a.x0, y, cols, rows, { font: f - 1, rowH, maxY: a.y1 });
  if (!wide) return;
  const dx = a.x0 + lw + 28;
  const dw = a.x1 - dx;
  let dy = y;
  p.put(`RMA ${rmaNo(r)}`, dx, dy, f + 3, 'text');
  dy += Math.round((f + 3) * 1.2) + 12;
  const items: KV[] = [
    [T('客戶', 'Customer'), p.name(), 'pii_value'],
    [T('會員編號', 'Member ID'), memberId(r), 'account'],
    [T('手機', 'Mobile'), fakeMobile(r), 'phone'],
    ['Email', personalEmail(r), 'email'],
    [T('取件地址', 'Pickup address'), p.addr(), 'pii_value'],
    [T('原訂單', 'Order'), orderNo(r), 'text'],
    [T('商品', 'Item'), `${p.pk(PRODUCTS, PRODUCTS_EN)} ×${r.int(1, 3)}`, 'text'],
    [T('退貨原因', 'Reason'), p.pk(RMA_WHY, RMA_WHY_EN), 'text'],
    [T('驗收結果', 'Inspection'), p.pk(['外觀良好，可再販售', '包裝缺損，降級出清', '功能異常，退回供應商'], ['Resellable', 'Packaging damaged, B-grade', 'Faulty, return to vendor']), 'text'],
    [T('退款金額', 'Refund'), p.money(r.int(150, 12000)), 'other_amount'],
  ];
  const m = r.int(0, 2);
  if (m === 0) items.push([T('退款方式', 'Refund to'), cardTail(p, true), 'card']);
  else if (m === 1) {
    items.push([T('退款方式', 'Refund to'), T('購物金', 'Store credit'), 'text']);
    items.push([T('購物金餘額', 'Store credit balance'), p.money(r.int(0, 8000)), 'balance_labeled']);
  } else items.push([T('退款帳戶', 'Refund account'), fakeBankAccount(r), 'account']);
  kvBlock(p, dx, dy, dw, items, { style: r.pick<KvStyle>(['side', 'side', 'below']), maxY: a.y1 });
}

// ---------- 進口報單明細 ----------
function bCustomsDecl(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('進口報單明細', 'Import Declaration'));
  let y = a.y0;
  const personal = r.chance(0.7);
  const items: KV[] = [
    [T('報單號碼', 'Declaration no.'), declNo(r), 'text'],
    [T('主提單號', 'MAWB'), mawb(r), 'text'],
    [T('分提單號', 'HAWB'), hawb(r), 'text'],
    [T('航班', 'Flight'), `${r.pick(['LW', 'KX', 'HZ'])} ${r.int(100, 999)}`, 'text'],
    [T('進口日期', 'Arrival'), day(r, p.en), 'text'],
    [T('報關行', 'Broker'), r.pick(BROKERS), 'text'],
  ];
  if (personal) {
    items.push([T('納稅義務人', 'Importer'), p.name(), 'pii_value']);
    items.push([T('身分證／居留證號', 'ID / ARC no.'), r.chance(0.4) ? maskedId(r) : fakeTwId(r), 'id_number']);
    items.push([T('聯絡電話', 'Phone'), fakeMobile(r), 'phone']);
    items.push([T('收件地址', 'Delivery address'), p.addr(), 'pii_value']);
  } else {
    items.push([T('納稅義務人', 'Importer'), `${p.pk(MERCHANTS, MERCHANTS_EN)}${T('有限公司', ' Co., Ltd.')}`, 'text']);
    items.push([T('統一編號', 'Tax ID'), taxId(r), 'text']);
    items.push([T('聯絡人', 'Contact'), p.name(), 'pii_value']);
    items.push([T('公司電話', 'Company phone'), fakeLandline(r), 'phone']);
    items.push([T('公司地址', 'Company address'), fakeAddress(r), 'text']);
  }
  items.push([T('實名認證', 'Real-name check'), p.pk(['已完成', '待認證', '認證失敗'], ['Done', 'Pending', 'Failed']), 'text']);
  items.push([T('通關方式', 'Clearance'), p.pk(['C1 免審免驗', 'C2 文件審核', 'C3 貨物查驗'], ['C1 no check', 'C2 document check', 'C3 physical inspection']), 'text']);
  const w = a.x1 - a.x0;
  y = kvBlock(p, a.x0, y, w, items, { cols: w >= 1000 ? 3 : 2, style: r.pick<KvStyle>(['side', 'below']), maxY: a.y1 }) + 8;
  const cols: Col[] = [
    { h: T('項次', '#'), w: 44 }, { h: T('稅則號別', 'HS code'), w: 140 }, { h: T('貨物名稱', 'Description'), w: 180 }, { h: T('數量', 'Qty'), w: 56 },
    { h: T('單位', 'Unit'), w: 56 }, { h: T('單價 (USD)', 'Unit (USD)'), w: 100 }, { h: T('完稅價格', 'Dutiable value'), w: 120 }, { h: T('稅率', 'Rate'), w: 70 },
  ];
  const rowH = Math.round(f * 2);
  const maxY = a.y1 - f * 6;
  const n = Math.min(r.int(2, 9), rowsFit(y, maxY, rowH, true));
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    rows.push([String(i + 1), hsCode(r), p.pk(CUSTOMS_ITEMS, CUSTOMS_ITEMS_EN), String(r.int(1, 20)), p.pk(['PCE', 'KGM', 'SET'], ['PCE', 'KGM', 'SET']), V(`USD ${withCommas(r.int(200, 30000) / 100, 2)}`, 'other_amount'), V(p.money(r.int(100, 40000)), 'other_amount'), `${r.pick([0, 5, 10, 15, 20])}%`]);
  }
  y = table(p, a.x0, y, cols, rows, { font: f - 1, rowH, maxY }) + 10;
  const tot: KV[] = [
    [T('進口稅', 'Import duty'), p.money(r.int(0, 3000)), 'other_amount'],
    [T('營業稅', 'VAT'), p.money(r.int(0, 2000)), 'other_amount'],
    [T('推廣貿易服務費', 'Trade fee'), p.money(r.int(0, 30)), 'other_amount'],
    [T('應納稅費合計', 'Total payable'), p.money(r.int(100, 5000)), 'other_amount'],
  ];
  kvBlock(p, a.x0, y, w, tot, { cols: w >= 900 ? 4 : 2, maxY: a.y1 });
}

// ---------- 通關佇列 ----------
function bCustomsQueue(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('通關佇列 — 桃園航空貨運站', 'Clearance Queue — TPE Air Cargo'));
  let y = a.y0;
  p.seq(a.x0, y, f, 20, [[T('狀態：待處理', 'Status: Open'), 'text'], [T('報關行：全部', 'Broker: All'), 'text'], [T('搜尋分提單號／收件人', 'Search HAWB / consignee'), 'placeholder']], a.x1);
  y += Math.round(f * 2.6);
  const cols: Col[] = [
    { h: 'HAWB', w: 124 }, { h: T('收件人', 'Consignee'), w: 120 }, { h: T('身分證／護照', 'ID / Passport'), w: 128 }, { h: T('電話', 'Phone'), w: 128 },
    { h: T('申報價值', 'Declared'), w: 104 }, { h: T('類別', 'Category'), w: 120 }, { h: T('暫扣原因', 'Hold reason'), w: 210 }, { h: T('報關行', 'Broker'), w: 150 }, { h: T('停留', 'Age'), w: 56 },
  ];
  const rowH = Math.round(f * 2.1);
  const header = r.chance(0.8);
  const n = rowsFit(y, a.y1, rowH, header);
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    const company = r.chance(0.15);
    let idc: Cell;
    if (company) idc = `${T('統編', 'Tax ID')} ${taxId(r)}`;
    else {
      const k = r.int(0, 3);
      idc = V(k === 0 ? fakeTwId(r) : k === 1 ? maskedId(r) : k === 2 ? `3${r.digits(8)}` : `${letters(r, r.int(1, 2))}${r.digits(7)}`, 'id_number');
    }
    rows.push([
      hawb(r), company ? `${p.pk(MERCHANTS, MERCHANTS_EN)}` : V(p.name(), 'pii_value'), idc, V(company ? fakeLandline(r) : r.chance(0.3) ? maskPhone(r) : fakeMobile(r), 'phone'),
      V(`USD ${withCommas(r.int(500, 200000) / 100, 2)}`, 'other_amount'), p.pk(CUSTOMS_ITEMS, CUSTOMS_ITEMS_EN), p.pk(HOLD, HOLD_EN), r.pick(BROKERS), `${r.int(1, 96)}h`,
    ]);
  }
  table(p, a.x0, y, cols, rows, { font: f - 1, rowH, maxY: a.y1, header });
}

// ---------- 個人進口實名資料補登（個資表單） ----------
function bRealnameForm(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('個人進口實名資料補登', 'Consignee Real-name Update'));
  let y = a.y0;
  const items: KV[] = [
    ['HAWB', hawb(r), 'text'],
    [T('航班', 'Flight'), `${r.pick(['LW', 'KX', 'HZ'])} ${r.int(100, 999)}`, 'text'],
    [T('補登原因', 'Reason'), p.pk(['實名認證失敗', '收件人姓名不符', '缺少證號'], ['Verification failed', 'Name mismatch', 'Missing ID number']), 'text'],
  ];
  const w = a.x1 - a.x0;
  y = kvBlock(p, a.x0, y, w, items, { cols: w >= 700 ? 3 : 1, maxY: a.y1 }) + 10;
  const fields: FieldDef[] = [
    [T('收件人姓名 *', 'Consignee name *'), () => p.name(), T('與證件相同', 'As on ID')],
    [T('身分證字號／居留證號 *', 'National ID / ARC *'), () => fakeTwId(r), T('例：A123456789', 'e.g. A123456789')],
    [T('出生日期', 'Date of birth'), () => fakeBirthday(r), 'YYYY/MM/DD'],
    [T('手機號碼 *', 'Mobile *'), () => fakeMobile(r), T('09 開頭 10 碼', '10 digits starting 09')],
    [T('電子郵件', 'Email'), () => personalEmail(r), 'name@example.com'],
    [T('收件地址 *', 'Delivery address *'), () => p.addr(), T('請填寫完整地址', 'Full address'), w < 560 ? 2 : 1],
    [T('貨物用途', 'Purpose'), () => p.pk(['自用', '贈品', '樣品'], ['Personal use', 'Gift', 'Sample']), T('請選擇', 'Select')],
    [T('申報價值（TWD）', 'Declared value (TWD)'), () => withCommas(r.int(300, 20000)), '0'],
    [T('本年度進口次數', 'Imports this year'), () => String(r.int(0, 6)), '0'],
  ];
  y = formGrid(p, a, y, fields, 0.85, a.y1 - f * 4);
  if (y + f * 3 <= a.y1) p.put(T('送出後將以簡訊通知收件人重新認證', 'The consignee will get an SMS to re-verify'), a.x0, y + 4, f - 1, 'text', {}, { maxW: w });
  p.seq(a.x0, a.y1 - Math.round(f * 1.4), f, 24, [[T('取消', 'Cancel'), 'text'], [T('送出', 'Submit'), 'text']], a.x1);
}

// ---------- 代收貨款對帳 ----------
function bCod(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('代收貨款對帳', 'COD Reconciliation'));
  let y = a.y0;
  p.put(`${day(r, p.en)} ~ ${day(r, p.en)} · ${p.depot()}`, a.x0, y, f, 'text');
  y += Math.round(f * 2.2);
  const cards: [string, string, TruthKind][] = [
    [T('應收代收款', 'COD expected'), p.money(r.int(80000, 900000)), 'other_amount'],
    [T('已繳回', 'Remitted'), p.money(r.int(60000, 800000)), 'other_amount'],
    [T('差額', 'Variance'), p.money(r.int(-20000, 20000)), 'other_amount'],
    [T('刷卡筆數', 'Card payments'), String(r.int(10, 400)), 'text'],
  ];
  const cw = Math.floor((a.x1 - a.x0) / 4);
  cards.forEach((c, i) => {
    p.put(c[0], a.x0 + i * cw, y, f - 1, 'label', {}, { maxW: cw - 16 });
    p.put(c[1], a.x0 + i * cw, y + Math.round(f * 1.6), f + 6, c[2], {}, { maxW: cw - 16 });
  });
  y += Math.round(f * 1.6 + (f + 6) * 1.2) + 18;
  const drawer = a.x1 - a.x0 >= 1000 && r.chance(0.5);
  if (drawer) {
    const dw = Math.min(420, Math.round((a.x1 - a.x0) * 0.38));
    const dx = a.x1 - dw;
    let dy = y;
    p.put(p.name(), dx + 16, dy, f + 3, 'pii_value', {}, { maxW: dw - 32 });
    dy += Math.round((f + 3) * 1.2) + 10;
    const items: KV[] = [
      [T('司機編號', 'Driver ID'), driverId(r), 'account'],
      [T('手機', 'Mobile'), fakeMobile(r), 'phone'],
      [T('繳回帳戶', 'Remit to'), `${p.pk(BANKS, BANKS_EN)} ${fakeBankAccount(r)}`, 'account'],
      [T('押金餘額', 'Deposit balance'), p.money(r.int(0, 30) * 1000), 'balance_labeled'],
      [T('待繳回現金', 'Cash to remit'), p.money(r.int(0, 60000)), 'other_amount'],
    ];
    dy = kvBlock(p, dx + 16, dy, dw - 32, items, { maxY: a.y1 }) + 6;
    p.put(T('刷卡明細', 'Card transactions'), dx + 16, dy, f, 'text');
    dy += Math.round(f * 1.2) + 8;
    const tcols: Col[] = [{ h: T('託運單號', 'Waybill'), w: 128 }, { h: T('卡號', 'Card'), w: 118 }, { h: T('金額', 'Amount'), w: 90 }, { h: T('授權碼', 'Auth'), w: 70 }];
    const trows: Cell[][] = [];
    const rowH = Math.round(f * 1.9);
    const tn = rowsFit(dy, a.y1, rowH, true);
    for (let i = 0; i < tn; i++) trows.push([trackNo(r), V(cardTail(p, true), 'card'), V(p.money(r.int(100, 9000)), 'other_amount'), r.digits(6)]);
    table(p, dx + 16, dy, tcols, trows, { font: f - 1, rowH, maxY: a.y1 });
    p.block({ x: dx, y: a.y0, w: dw, h: a.y1 - a.y0 });
  }
  const cols: Col[] = [
    { h: T('司機編號', 'Driver ID'), w: 96 }, { h: T('司機', 'Driver'), w: 90 }, { h: T('日期', 'Date'), w: 96 }, { h: T('件數', 'Parcels'), w: 56 },
    { h: T('應收', 'Expected'), w: 100 }, { h: T('現金', 'Cash'), w: 96 }, { h: T('刷卡', 'Card'), w: 96 }, { h: T('已繳回', 'Remitted'), w: 100 },
    { h: T('差額', 'Variance'), w: 86 }, { h: T('狀態', 'Status'), w: 84 },
  ];
  const rowH = Math.round(f * 2);
  const scrollX = !drawer && r.chance(0.2) ? r.int(30, 120) : 0;
  const n = rowsFit(y, a.y1, rowH, true);
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    const exp = r.int(0, 80) * 100;
    rows.push([V(driverId(r), 'account'), V(p.name(), 'pii_value'), day(r, p.en), String(r.int(0, 90)), V(p.money(exp), 'other_amount'), V(p.money(r.int(0, exp)), 'other_amount'), V(p.money(r.int(0, exp)), 'other_amount'), V(p.money(r.int(0, exp)), 'other_amount'), V(p.money(r.int(-500, 500)), 'other_amount'), p.pk(['已結清', '短繳', '待繳回', '溢繳'], ['Settled', 'Short', 'Pending', 'Over'])]);
  }
  table(p, a.x0, y, cols, rows, { font: f - 1, rowH, maxY: a.y1, scrollX, soft: drawer });
}

// ---------- 客服查件 ----------
function bCsLookup(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('客服查件', 'Shipment Lookup'));
  let y = a.y0;
  const by = r.int(0, 2);
  const q: Seg = by === 0 ? [trackNo(r), 'text'] : by === 1 ? [fakeMobile(r), 'phone'] : [p.name(), 'pii_value'];
  p.seq(a.x0, y, f, 14, [[T('查詢', 'Search'), 'label'], q, [T('搜尋', 'Go'), 'text'], [T(`共 ${r.int(1, 6)} 筆`, `${r.int(1, 6)} results`), 'text']], a.x1);
  y += Math.round(f * 2.6);
  const wide = a.x1 - a.x0 >= 1000;
  const sideW = wide ? Math.min(320, Math.round((a.x1 - a.x0) * 0.28)) : 0;
  const mx1 = wide ? a.x1 - sideW - 28 : a.x1;
  const mw = mx1 - a.x0;
  p.seq(a.x0, y, f + 3, 16, [[trackNo(r), 'text'], [p.pk(SHIP_STATUS, SHIP_STATUS_EN), 'text'], [p.pk(['常溫宅配', '冷藏宅配', '隔日到', '超商取貨'], ['Standard', 'Chilled', 'Next day', 'Store pickup']), 'text']], mx1);
  y += Math.round((f + 3) * 1.2) + 14;
  const half = Math.floor((mw - 24) / 2);
  const merchant = r.chance(0.6);
  const snd: KV[] = merchant
    ? [
      [T('寄件人', 'Sender'), `${p.pk(MERCHANTS, MERCHANTS_EN)}`, 'text'],
      [T('電話', 'Phone'), r.chance(0.3) ? `0800-${r.digits(3)}-${r.digits(3)}` : fakeLandline(r), 'phone'],
      [T('倉庫地址', 'Warehouse'), fakeAddress(r), 'text'],
    ]
    : [
      [T('寄件人', 'Sender'), p.name(), 'pii_value'],
      [T('電話', 'Phone'), p.phone(), 'phone'],
      [T('地址', 'Address'), p.addr(), 'pii_value'],
    ];
  const rcv: KV[] = [
    [T('收件人', 'Recipient'), p.name(), 'pii_value'],
    [T('電話', 'Phone'), r.chance(0.3) ? maskPhone(r) : p.phone(), 'phone'],
    [T('地址', 'Address'), p.addr(), 'pii_value'],
  ];
  // 0800 免付費專線不算 phone
  const fixed: KV[] = snd.map((kv): KV => (kv[2] === 'phone' && kv[1].startsWith('0800') ? [kv[0], kv[1], 'text'] : kv));
  const style = r.pick<KvStyle>(['side', 'below']);
  const y1 = kvBlock(p, a.x0, y, half, fixed, { style, maxY: a.y1 });
  const y2 = kvBlock(p, a.x0 + half + 24, y, half, rcv, { style, maxY: a.y1 });
  y = Math.max(y1, y2) + 10;
  p.put(T('物流軌跡', 'Tracking history'), a.x0, y, f + 1, 'text');
  y += Math.round((f + 1) * 1.2) + 8;
  for (const [ts, ev] of trackingEvents(p, r.int(0, 2))) {
    if (y + f * 1.2 > a.y1) break;
    p.seq(a.x0, y, f - 1, 16, [[ts, 'text'], ev], mx1);
    y += Math.round(f * 1.9);
  }
  if (!wide) return;
  const sx = a.x1 - sideW;
  let sy = a.y0 + Math.round(f * 2.6);
  p.put(T('客戶資料', 'Customer'), sx, sy, f + 1, 'text');
  sy += Math.round((f + 1) * 1.2) + 10;
  const items: KV[] = [
    [T('姓名', 'Name'), p.name(), 'pii_value'],
    [T('會員編號', 'Member ID'), memberId(r), 'account'],
    [T('會員等級', 'Tier'), p.pk(['一般', '銀卡', '金卡', '企業'], ['Basic', 'Silver', 'Gold', 'Business']), 'text'],
    [T('註冊手機', 'Mobile'), fakeMobile(r), 'phone'],
    ['Email', personalEmail(r), 'email'],
    [T('點數', 'Points'), withCommas(r.int(0, 30000)), 'balance_labeled'],
  ];
  sy = kvBlock(p, sx, sy, sideW, items, { style: r.pick<KvStyle>(['side', 'below']), maxY: a.y1 }) + 8;
  if (sy + f * 5 > a.y1) return;
  if (r.chance(0.5)) {
    p.put(T('寄件錢包', 'Shipping wallet'), sx, sy, f, 'text');
    p.put(p.money(r.int(0, 20000)), sx, sy + Math.round(f * 1.6), f + 8, 'balance_unlabeled');
  } else {
    p.put(T('錢包餘額', 'Wallet balance'), sx, sy, f, 'label');
    p.put(p.money(r.int(0, 20000)), sx, sy + Math.round(f * 1.6), f + 8, 'balance_labeled');
  }
  sy += Math.round(f * 1.6 + (f + 8) * 1.2) + 14;
  if (sy + f * 3 > a.y1) return;
  p.put(T('近期工單', 'Recent tickets'), sx, sy, f, 'text');
  sy += Math.round(f * 1.2) + 6;
  for (let i = 0; i < 3 && sy + f * 1.2 <= a.y1; i++) {
    p.seq(sx, sy, f - 1, 12, [[woNo(r), 'text'], [p.pk(['改址', '催件', '破損', '退件'], ['Redirect', 'Chase', 'Damage', 'Return']), 'text']], a.x1);
    sy += Math.round(f * 1.8);
  }
}

// ---------- 客服對話 ----------
function bCsChat(p: P): void {
  const { r, f, T } = p;
  if (p.dev === 'phone' && r.chance(0.35)) {
    banner(p, 8, 36, p.W - 16);
    p.soft = true;
  }
  const a = shell(p, T('客服對話', 'Customer Chat'));
  const w = a.x1 - a.x0;
  const listW = w >= 1000 ? 250 : 0;
  const profW = w >= 1250 ? 260 : 0;
  const cx0 = a.x0 + (listW ? listW + 24 : 0);
  const cx1 = a.x1 - (profW ? profW + 24 : 0);
  if (listW) {
    let ly = a.y0;
    const ls = Math.round(f * 1.45);
    while (ly + ls * 2 + 12 <= a.y1) {
      const nm = r.chance(0.3) ? maskName(r, p.name()) : p.name();
      p.put(nm, a.x0, ly, f, 'pii_value', {}, { maxW: listW - 70 });
      p.putR(hm(r), a.x0 + listW, ly, f - 2, 'text');
      const prev = r.int(0, 3);
      if (prev === 0) p.put(T(`我電話 ${fakeMobile(r)}`, `My number is ${fakeMobile(r)}`), a.x0, ly + ls, f - 1, 'phone', { inline: true }, { maxW: listW });
      else p.put(p.pk(['請問包裹到哪了？', '好的謝謝', '可以改明天送嗎', '[圖片]', '已為您建立工單'], ['Where is my parcel?', 'OK thanks', 'Can it come tomorrow?', '[Image]', 'Ticket created']), a.x0, ly + ls, f - 1, 'text', {}, { maxW: listW });
      ly += ls * 2 + 14;
    }
  }
  let y = a.y0;
  const cust = p.name();
  p.seq(cx0, y, f + 1, 14, [[cust, 'pii_value'], [`${T('會員', 'Member')} ${memberId(r)}`, 'account', { inline: true }], [p.pk(['官方帳號', 'Web 客服', 'App'], ['Official account', 'Web chat', 'App']), 'text']], cx1);
  y += Math.round((f + 1) * 1.2) + 16;
  const bw = Math.min(440, Math.round((cx1 - cx0) * 0.78));
  const agent = r.pick(['Ivy', 'Leo', 'Nina', 'Ray', '小安', '阿哲']);
  const trk = trackNo(r);
  const custMsgs: Array<() => Seg[]> = [
    () => [[T(`你好，我的包裹 ${trk} 還沒收到`, `Hi, my parcel ${trk} hasn't arrived`), 'text']],
    () => [[T(`我是收件人${cust}`, `This is ${cust}, the recipient`), 'pii_value', { inline: true }]],
    () => [[T(`我電話 ${fakeMobile(r)}`, `My number: ${fakeMobile(r)}`), 'phone', { inline: true }]],
    () => [[T('可以改送到這裡嗎：', 'Can you deliver to:'), 'text'], [p.addr(), 'pii_value']],
    () => [[T('這週我住院開刀不在家', "I'm in hospital for surgery this week"), 'pii_value']],
    () => [[T(`email 是 ${personalEmail(r)}`, `email: ${personalEmail(r)}`), 'email', { inline: true }]],
    () => [[T(`簡訊驗證碼是 ${r.digits(6)}`, `The SMS code is ${r.digits(6)}`), 'password', { inline: true }]],
    () => [[T('腳骨折了，可以請司機送上樓嗎', 'I broke my leg, can it come upstairs?'), 'pii_value']],
    () => [[T('好的，謝謝', 'OK, thanks'), 'text']],
    () => [[T('大概幾點會到？', 'Roughly what time?'), 'text']],
  ];
  const agentMsgs: Array<() => Seg[]> = [
    () => [[T(`您好，這裡是${p.brand.zh}客服，很高興為您服務`, `Hi, this is ${p.brand.en} support`), 'text']],
    () => [[T('幫您查詢中，請稍候', 'Let me check that for you'), 'text']],
    () => [[T('請提供收件人姓名與手機末三碼', 'Please confirm the name and last 3 digits of the phone'), 'text']],
    () => [[T('跟您確認新地址：', 'Confirming the new address:'), 'text'], [p.addr(), 'pii_value']],
    () => [[T(`已為您改約至 ${soonDay(r, false).slice(5)} ${p.pk(WINDOWS, WINDOWS_EN)}`, `Rescheduled to ${soonDay(r, true).slice(5)} ${p.pk(WINDOWS, WINDOWS_EN)}`), 'text']],
    () => [[T(`已建立工單 ${woNo(r)}，會有專人回電`, `Ticket ${woNo(r)} created, we'll call back`), 'text']],
    () => [[T(`司機${p.name()}今天會先撥電話給您`, `Driver ${p.name()} will call first`), 'pii_value', { inline: true }]],
    () => [[T('包裹目前在轉運站，預計明天配送', 'It is at the hub, due tomorrow'), 'text']],
  ];
  const ls = Math.round(f * 1.45);
  let turn = r.chance(0.7) ? 0 : 1;
  while (y + ls * 3 <= a.y1) {
    const isAgent = turn % 2 === 1;
    const segs = isAgent ? r.pick(agentMsgs)() : r.pick(custMsgs)();
    const bx = isAgent ? cx1 - bw : cx0;
    if (isAgent) p.put(`${T('客服', 'Agent')} ${agent}`, bx, y, f - 2, 'pii_value', { inline: true });
    else p.put(cust, bx, y, f - 2, 'pii_value');
    p.putR(hm(r, 9, 21), isAgent ? bx - 10 : bx + bw, y, f - 2, 'text');
    y += Math.round((f - 2) * 1.2) + 6;
    for (const s of segs) {
      if (y + ls > a.y1) break;
      if (s[2]?.inline) {
        p.put(s[0], bx + 12, y, f, s[1], s[2], { maxW: bw - 24 });
        y += ls;
      } else {
        const used = wrapPut(p, bx + 12, y, bw - 24, s[0], s[1], f, 3, ls, s[2] ?? {});
        y += used * ls;
      }
    }
    y += 14;
    turn++;
  }
  if (profW) {
    const sx = a.x1 - profW;
    let sy = a.y0;
    p.put(T('客戶資料', 'Customer'), sx, sy, f + 1, 'text');
    sy += Math.round((f + 1) * 1.2) + 10;
    const items: KV[] = [
      [T('姓名', 'Name'), cust, 'pii_value'],
      [T('手機', 'Mobile'), r.chance(0.5) ? maskPhone(r) : fakeMobile(r), 'phone'],
      [T('最近寄件', 'Last shipment'), trk, 'text'],
      [T('寄件次數', 'Shipments'), String(r.int(1, 90)), 'text'],
    ];
    kvBlock(p, sx, sy, profW, items, { style: 'below', maxY: a.y1 });
  }
}

// ---------- 改址申請（個資表單） ----------
function bAddrFixForm(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('改址申請', 'Address Change Request'));
  let y = a.y0;
  const w = a.x1 - a.x0;
  const ro: KV[] = [
    [T('託運單號', 'Waybill'), trackNo(r), 'text'],
    [T('目前狀態', 'Status'), p.pk(SHIP_STATUS, SHIP_STATUS_EN), 'text'],
    [T('原收件人', 'Original recipient'), p.name(), 'pii_value'],
    [T('原收件地址', 'Original address'), p.addr(), 'pii_value'],
  ];
  y = kvBlock(p, a.x0, y, w, ro, { cols: w >= 800 ? 2 : 1, maxY: a.y1 }) + 6;
  p.put(T('新收件資訊', 'New delivery details'), a.x0, y, f + 1, 'text');
  y += Math.round((f + 1) * 1.2) + 12;
  const fields: FieldDef[] = [
    [T('收件人姓名 *', 'Recipient name *'), () => p.name(), T('請輸入姓名', 'Name')],
    [T('聯絡手機 *', 'Mobile *'), () => fakeMobile(r), T('例：0912-345-678', 'e.g. 0912-345-678')],
    [T('新收件地址 *', 'New address *'), () => p.addr(), T('縣市／區／路段／門牌', 'Full address'), w < 900 ? 2 : 1],
    [T('申請原因', 'Reason'), () => p.pk(['搬家', '公司地址變更', '暫住親友家', '改送公司'], ['Moved', 'Office moved', 'Staying elsewhere', 'Send to office']), T('請選擇', 'Select')],
    [T('與收件人關係', 'Relationship'), () => p.pk(['本人', '家人', '同事'], ['Self', 'Family', 'Colleague']), T('請選擇', 'Select')],
    [T('希望配送日', 'Preferred date'), () => soonDay(r, p.en), 'YYYY/MM/DD'],
    [T('時段', 'Window'), () => p.pk(WINDOWS, WINDOWS_EN), T('不指定', 'Any')],
    [T('備註', 'Notes'), () => p.pk(['請先來電', '放管理室', '下班後再送'], ['Call first', 'Leave at lobby', 'After work hours']), T('選填', 'Optional')],
  ];
  y = formGrid(p, a, y, fields, 0.8, a.y1 - f * 4);
  if (y + f * 3 <= a.y1) {
    p.seq(a.x0, y, f - 1, 16, [[`${T('改址手續費', 'Change fee')} ${p.money(r.pick([0, 30, 50, 80]))}`, 'other_amount'], [T('送出後將以簡訊通知原寄件人', 'The sender will be notified by SMS'), 'text']], a.x1);
  }
  p.seq(a.x0, a.y1 - Math.round(f * 1.4), f, 24, [[T('取消', 'Cancel'), 'text'], [T('送出申請', 'Submit'), 'text']], a.x1);
}

// ---------- 貨損理賠 ----------
function bClaim(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('貨損理賠', 'Damage Claim'));
  let y = a.y0;
  p.seq(a.x0, y, f + 2, 16, [[claimNo(r), 'text'], [p.pk(['審核中', '待補件', '已核定', '已撥款', '駁回'], ['Under review', 'Docs needed', 'Approved', 'Paid', 'Rejected']), 'text'], [`${T('建立', 'Opened')} ${day(r, p.en)}`, 'text']], a.x1);
  y += Math.round((f + 2) * 1.2) + 16;
  const w = a.x1 - a.x0;
  const two = w >= 860;
  const cw = two ? Math.floor((w - 32) / 2) : w;
  const style = r.pick<KvStyle>(['side', 'below']);
  const holder = p.name();
  const left: KV[] = [
    [T('申請人', 'Claimant'), holder, 'pii_value'],
    [T('手機', 'Mobile'), fakeMobile(r), 'phone'],
    ['Email', personalEmail(r), 'email'],
    [T('通訊地址', 'Address'), p.addr(), 'pii_value'],
    [T('理賠帳戶', 'Payout account'), r.chance(0.3) ? maskedAcct(p) : fakeBankAccount(r), 'account'],
    [T('戶名', 'Account holder'), holder, 'pii_value'],
    [T('銀行', 'Bank'), p.pk(BANKS, BANKS_EN), 'text'],
  ];
  const right: KV[] = [
    [T('託運單號', 'Waybill'), trackNo(r), 'text'],
    [T('寄件商家', 'Merchant'), p.pk(MERCHANTS, MERCHANTS_EN), 'text'],
    [T('品項', 'Item'), p.pk(PRODUCTS, PRODUCTS_EN), 'text'],
    [T('申報價值', 'Declared value'), p.money(r.int(300, 30000)), 'other_amount'],
    [T('求償金額', 'Amount claimed'), p.money(r.int(300, 30000)), 'other_amount'],
    [T('核定金額', 'Approved'), p.money(r.int(0, 20000)), 'other_amount'],
    [T('責任歸屬', 'Liability'), p.pk(['本公司', '寄件人包裝不當', '不可抗力'], ['Carrier', 'Poor packaging', 'Force majeure']), 'text'],
  ];
  let yl: number;
  if (two) {
    yl = Math.max(kvBlock(p, a.x0, y, cw, left, { style, maxY: a.y1 }), kvBlock(p, a.x0 + cw + 32, y, cw, right, { style, maxY: a.y1 }));
  } else {
    yl = kvBlock(p, a.x0, y, cw, left, { style, maxY: a.y1 });
    yl = kvBlock(p, a.x0, yl, cw, right, { style, maxY: a.y1 });
  }
  y = yl + 8;
  if (y + f * 4 > a.y1) return;
  p.put(T('損壞說明', 'Damage description'), a.x0, y, f + 1, 'text');
  y += Math.round((f + 1) * 1.2) + 8;
  const ls = Math.round(f * 1.45);
  y += wrapPut(p, a.x0, y, w, p.pk(DMG, DMG_EN), 'text', f, 2, ls) * ls + 4;
  if (r.chance(0.3)) y += wrapPut(p, a.x0, y, w, p.pk(INJURY, INJURY_EN), 'pii_value', f, 2, ls) * ls + 4;
  p.seq(a.x0, y, f - 1, 16, [[T('附件', 'Attachments'), 'label'], [`IMG_${r.digits(4)}.jpg`, 'text'], [`IMG_${r.digits(4)}.jpg`, 'text'], [T('開箱影片.mp4', 'unboxing.mp4'), 'text']], a.x1);
  y += Math.round(f * 2.2);
  if (y + f * 3 > a.y1) return;
  const lab = T('承辦', 'Adjuster');
  p.seq(a.x0, y, f - 1, 16, [[`${lab}${p.sep}${p.name()}`, 'pii_value', { inline: true }], [empId(r), 'account'], [p.ext(), 'phone']], a.x1);
  y += Math.round(f * 2.2);
  while (y + f * 1.2 <= a.y1) {
    p.seq(a.x0, y, f - 1, 16, [[`${day(r, p.en)} ${hm(r)}`, 'text'], [`${p.name()} ${p.pk(['新增備註', '上傳附件', '變更狀態', '通知補件'], ['added a note', 'uploaded a file', 'changed status', 'requested documents'])}`, 'pii_value', { inline: true }]], a.x1);
    y += Math.round(f * 1.8);
  }
}

// ---------- 交接班紀錄 ----------
function bHandover(p: P): void {
  const { r, f, T } = p;
  if (p.dev === 'phone' && r.chance(0.3)) {
    banner(p, 8, 36, p.W - 16);
    p.soft = true;
  }
  const a = shell(p, T('交接班紀錄', 'Shift Handover'));
  let y = a.y0;
  p.seq(a.x0, y, f, 16, [[`${p.depot()} ${T('夜班 → 早班', 'Night → Day')}`, 'text'], [`${day(r, p.en)} 07:00`, 'text']], a.x1);
  y += Math.round(f * 2.2);
  const w = a.x1 - a.x0;
  const items: KV[] = [
    [T('交班人', 'Handed over by'), p.name(), 'pii_value'],
    [T('員編', 'Emp. ID'), empId(r), 'account'],
    [T('接班人', 'Taken over by'), p.name(), 'pii_value'],
    [T('員編', 'Emp. ID'), empId(r), 'account'],
  ];
  y = kvBlock(p, a.x0, y, w, items, { cols: w >= 700 ? 2 : 1, maxY: a.y1 }) + 6;
  p.put(T('出勤狀況', 'Attendance'), a.x0, y, f + 1, 'text');
  y += Math.round((f + 1) * 1.2) + 8;
  const cols: Col[] = [{ h: T('員編', 'Emp. ID'), w: 90 }, { h: T('姓名', 'Name'), w: 86 }, { h: T('職務', 'Role'), w: 90 }, { h: T('出勤', 'Status'), w: 66 }, { h: T('假別', 'Leave'), w: 80 }, { h: T('請假原因', 'Reason'), w: 160 }, { h: T('門禁卡號', 'Access card'), w: 130 }];
  const rowH = Math.round(f * 1.9);
  const notesH = Math.round((a.y1 - y) * 0.42);
  const maxY = a.y1 - notesH;
  const n = Math.min(r.int(5, 14), rowsFit(y, maxY, rowH, true));
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    const leave = r.chance(0.3);
    rows.push([
      V(empId(r), 'account'), V(p.name(), 'pii_value'), p.pk(['理貨員', '堆高機手', '組長', '司機', '客服'], ['Sorter', 'Forklift', 'Lead', 'Driver', 'CS']),
      leave ? T('請假', 'Leave') : T('到班', 'Present'), leave ? p.pk(LEAVE, LEAVE_EN) : '—', leave ? V(p.pk(LEAVE_WHY, LEAVE_WHY_EN), 'pii_value') : null, V(accessCard(r), 'account'),
    ]);
  }
  y = table(p, a.x0, y, cols, rows, { font: f - 1, rowH, maxY }) + 10;
  if (y + f * 3 > a.y1) return;
  p.put(T('交接事項', 'Handover notes'), a.x0, y, f + 1, 'text');
  y += Math.round((f + 1) * 1.2) + 8;
  const ls = Math.round(f * 1.45);
  const order = shuffled(7, r);
  const total = r.int(4, 10);
  for (let k = 1; k <= total && y + ls <= a.y1; k++) {
    const t = order[(k - 1) % order.length] ?? 6;
    let s: Seg;
    if (t === 0) s = [T(`${r.int(1, 9)} 號月台鐵捲門故障，已報修（${woNo(r)}）`, `Dock ${r.int(1, 9)} shutter broken, ticket ${woNo(r)}`), 'text'];
    else if (t === 1) s = [T(`冷藏庫 02:10 一度升至 ${r.int(7, 11)}°C，已恢復`, `Cold room hit ${r.int(7, 11)}°C at 02:10, recovered`), 'text'];
    else if (t === 2) s = [T(`${p.name()} 搬貨時扭傷手腕，已送醫`, `${p.name()} sprained a wrist lifting, sent to clinic`), 'pii_value', { inline: true }];
    else if (t === 3) s = [T(`${plate(r)} 左後燈不亮，請勿派長途`, `${plate(r)} rear light out, no long runs`), 'pii_value', { inline: true }];
    else if (t === 4) s = [T(`停車證 ${parkingPass(r)} 遺失，已申請補發`, `Parking pass ${parkingPass(r)} lost, reissue requested`), 'account', { inline: true }];
    else if (t === 5) s = [T(`退貨批次有問題請找倉管 ${p.ext()}`, `Return batch issue: call stock control ${p.ext()}`), 'phone', { inline: true }];
    else s = [T(`夜班滯留件 ${r.int(5, 80)} 件，已移至 C 區`, `${r.int(5, 80)} parcels held overnight, moved to zone C`), 'text'];
    p.put(`${k}.`, a.x0, y, f, 'text');
    if (s[2]?.inline) p.put(s[0], a.x0 + 24, y, f, s[1], s[2], { maxW: w - 24 });
    else y += (wrapPut(p, a.x0 + 24, y, w - 24, s[0], s[1], f, 2, ls) - 1) * ls;
    y += ls + 4;
  }
}

// ---------- 使用者與權限 ----------
function bAdminUsers(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('使用者與權限', 'Users & Roles'));
  let y = a.y0;
  p.seq(a.x0, y, f, 18, [[T('搜尋帳號／姓名', 'Search user / name'), 'placeholder'], [T('角色：全部', 'Role: All'), 'text'], [T('新增使用者', 'Add user'), 'text']], a.x1);
  y += Math.round(f * 2.6);
  const drawer = a.x1 - a.x0 >= 1000 && r.chance(0.45);
  if (drawer) {
    const dw = Math.min(400, Math.round((a.x1 - a.x0) * 0.36));
    const dx = a.x1 - dw;
    let dy = a.y0;
    p.put(T('使用者詳細資料', 'User details'), dx + 16, dy, f + 2, 'text');
    dy += Math.round((f + 2) * 1.2) + 12;
    const items: KV[] = [
      [T('帳號', 'Username'), username(r), 'account'],
      [T('姓名', 'Name'), p.name(), 'pii_value'],
      ['Email', personalEmail(r), 'email'],
      [T('分機', 'Extension'), r.digits(4), 'phone'],
      [T('員工編號', 'Employee ID'), empId(r), 'account'],
      [T('角色', 'Role'), p.role(), 'text'],
      [T('臨時密碼', 'Temp password'), r.chance(0.5) ? alnum(r, 10) : '●●●●●●●●', 'password'],
    ];
    dy = kvBlock(p, dx + 16, dy, dw - 32, items, { maxY: a.y1 }) + 6;
    p.put(T('兩步驟驗證備用碼', '2FA backup codes'), dx + 16, dy, f, 'label');
    dy += Math.round(f * 1.2) + 8;
    for (let i = 0; i < 4 && dy + f * 1.2 <= a.y1; i++) {
      p.put(`${r.digits(4)}-${r.digits(4)}`, dx + 16, dy, f, 'password');
      p.put(`${r.digits(4)}-${r.digits(4)}`, dx + 16 + Math.round((dw - 32) / 2), dy, f, 'password');
      dy += Math.round(f * 1.8);
    }
    p.block({ x: dx, y: a.y0, w: dw, h: a.y1 - a.y0 });
  }
  const cols: Col[] = [
    { h: T('帳號', 'Username'), w: 120 }, { h: T('姓名', 'Name'), w: 96 }, { h: 'Email', w: 210 }, { h: T('角色', 'Role'), w: 110 }, { h: T('站點', 'Depot'), w: 140 },
    { h: T('兩步驟驗證', '2FA'), w: 86 }, { h: T('最後登入', 'Last login'), w: 140 }, { h: T('登入 IP', 'Login IP'), w: 160 }, { h: T('狀態', 'Status'), w: 70 },
  ];
  const rowH = Math.round(f * 2.1);
  const n = rowsFit(y, a.y1, rowH, true);
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    rows.push([
      V(username(r), 'account'), V(p.name(), 'pii_value'), r.chance(0.1) ? V(roleEmail(r), 'email', { optional: true }) : V(personalEmail(r), 'email'), p.role(), p.depot(),
      p.pk(['已啟用', '未啟用'], ['On', 'Off']), `${day(r, p.en)} ${hm(r)}`, V(r.chance(0.15) ? ipv6(r) : ipv4(r), 'account'), p.pk(['啟用', '停用', '鎖定'], ['Active', 'Disabled', 'Locked']),
    ]);
  }
  table(p, a.x0, y, cols, rows, { font: f - 1, rowH, maxY: a.y1, soft: drawer });
}

// ---------- 稽核日誌 ----------
function bAuditLog(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('稽核日誌', 'Audit Log'));
  let y = a.y0;
  p.seq(a.x0, y, f, 18, [[`${day(r, true)} 00:00 – 23:59`, 'text'], [T('層級：全部', 'Level: All'), 'text'], [T('關鍵字', 'Keyword'), 'placeholder'], [T('下載', 'Download'), 'text']], a.x1);
  y += Math.round(f * 2.6);
  const grid = r.chance(0.45);
  const font = f - 1;
  const ts = (): string => `${day(r, true)} ${hms(r)}`;
  if (grid) {
    const cols: Col[] = [{ h: T('時間', 'Time'), w: 160 }, { h: T('使用者', 'User'), w: 130 }, { h: 'IP', w: 150 }, { h: T('動作', 'Action'), w: 150 }, { h: T('對象', 'Target'), w: 220 }, { h: T('結果', 'Result'), w: 70 }];
    const rowH = Math.round(f * 1.9);
    const n = rowsFit(y, a.y1, rowH, true);
    const rows: Cell[][] = [];
    for (let i = 0; i < n; i++) {
      const act = r.int(0, 4);
      const target: Cell = act === 0 ? `${T('託運單', 'Waybill')} ${trackNo(r)}` : act === 1 ? V(username(r), 'account') : act === 2 ? `${T('匯出', 'Export')} ${r.int(10, 5000)} ${T('筆', 'rows')}` : act === 3 ? V(driverId(r), 'account') : `${T('報表', 'Report')} COD-${r.digits(4)}`;
      rows.push([ts(), V(username(r), 'account'), V(r.chance(0.15) ? ipv6(r) : ipv4(r), 'account'), p.pk(['LOGIN', 'UPDATE', 'EXPORT', 'DELETE', 'VIEW_PII'], ['LOGIN', 'UPDATE', 'EXPORT', 'DELETE', 'VIEW_PII']), target, r.pick(['OK', 'OK', 'OK', 'DENY'])]);
    }
    table(p, a.x0, y, cols, rows, { font, rowH, maxY: a.y1 });
    return;
  }
  const ls = Math.round(font * 1.55);
  while (y + font * 1.2 <= a.y1) {
    const k = r.int(0, 7);
    const t = ts();
    let s: string;
    let kind: TruthKind = 'account';
    const extra: Extra = { inline: true };
    let at = 0;
    if (k === 0) {
      const head = `${t} INFO  user=`;
      s = `${head}${username(r)} ip=${ipv4(r)} action=LOGIN result=OK`;
      at = head.length;
    } else if (k === 1) {
      const head = `${t} INFO  user=`;
      s = `${head}${username(r)} EXPORT shipments rows=${r.int(10, 9000)}`;
      at = head.length;
    } else if (k === 2) {
      const head = `${t} WARN  login failed for `;
      s = `${head}${username(r)} from ${r.chance(0.2) ? ipv6(r) : ipv4(r)}`;
      at = head.length;
    } else if (k === 3) {
      s = `${t} INFO  scheduler job=cod-settle finished in ${(r.int(5, 90) / 10).toFixed(1)}s`;
      kind = 'text';
    } else if (k === 4) {
      const head = `${t} INFO  sms sent to `;
      s = `${head}${maskPhone(r)} template=OTP_ADDR_CHANGE`;
      kind = 'phone';
      at = head.length;
    } else if (k === 5) {
      const head = `${t} INFO  mail queued to `;
      s = `${head}${roleEmail(r)} subject="COD daily report"`;
      kind = 'email';
      extra.optional = true;
      at = head.length;
    } else if (k === 6) {
      const head = `${t} INFO  waybill ${trackNo(r)} status=DELIVERED driver=`;
      s = `${head}${driverId(r)}`;
      at = head.length;
    } else {
      s = `${t} INFO  webhook POST /v1/shipments 200 ${r.int(20, 900)}ms`;
      kind = 'text';
    }
    if (kind === 'text') p.put(s, a.x0, y, font, 'text');
    else p.put(s, a.x0, y, font, kind, extra, { valueAt: at });
    y += ls;
  }
}

// ---------- 系統整合設定 ----------
function bIntegrations(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('系統整合設定', 'Integrations'));
  const w = a.x1 - a.x0;
  const cols = w >= 900 ? 2 : 1;
  const cw = Math.floor((w - (cols - 1) * 32) / cols);
  const slug = r.pick(['swifthawk', 'polaris', 'bluewhale', 'kestrel']);
  const cards: Array<[string, KV[]]> = [
    [T('電商平台 API', 'Marketplace API'), [
      ['API Key', r.chance(0.5) ? `hk_live_${alnum(r, 24)}` : `hk_live_••••••••${alnum(r, 4)}`, 'password'],
      ['Webhook URL', `https://hooks.example.net/${slug}/${alnum(r, 10)}`, 'text'],
      [T('簽章密鑰', 'Signing secret'), '●●●●●●●●●●●●', 'password'],
      [T('狀態', 'Status'), T('已啟用', 'Enabled'), 'text'],
    ]],
    [T('SFTP 對帳檔', 'SFTP settlement files'), [
      [T('主機', 'Host'), ipv4(r), 'account'],
      [T('連接埠', 'Port'), '22', 'text'],
      [T('使用者名稱', 'Username'), `sftp_${username(r)}`, 'account'],
      [T('密碼', 'Password'), '●●●●●●●●●●', 'password'],
      [T('路徑', 'Path'), '/cod/outbound/', 'text'],
      [T('排程', 'Schedule'), T('每日 02:30', 'Daily 02:30'), 'text'],
    ]],
    [T('通知信箱', 'Notification mail'), [
      [T('寄件者', 'Sender'), roleEmail(r), 'email', { optional: true }],
      [T('異常通報收件人', 'Alert recipients'), personalEmail(r), 'email'],
      ['', roleEmail(r), 'email', { optional: true }],
      [T('SMTP 主機', 'SMTP host'), 'smtp.example.com:587', 'text'],
    ]],
    [T('簡訊閘道', 'SMS gateway'), [
      [T('發送門號', 'Sender number'), fakeMobile(r), 'phone'],
      [T('用戶編號', 'Account ID'), `SMS${r.digits(8)}`, 'account'],
      [T('每日上限', 'Daily cap'), withCommas(r.int(1, 20) * 1000), 'text'],
    ]],
    [T('IP 白名單', 'IP allowlist'), [
      ['', `${ipv4(r)}/32`, 'account'],
      ['', ipv4(r), 'account'],
      ['', `203.0.113.0/${r.pick([24, 28])}`, 'account'],
      ['', ipv6(r), 'account'],
    ]],
  ];
  const ys = new Array<number>(cols).fill(a.y0);
  cards.forEach((c, i) => {
    const col = cols === 1 ? 0 : i % cols;
    const x = a.x0 + col * (cw + 32);
    let y = ys[col] ?? a.y0;
    if (y + f * 4 > a.y1) return;
    p.put(c[0], x, y, f + 1, 'text');
    y += Math.round((f + 1) * 1.2) + 10;
    y = kvBlock(p, x, y, cw, c[1], { maxY: a.y1 }) + 18;
    ys[col] = y;
  });
}

// ---------- 手持裝置管理（含 MAC 位址） ----------
function bDevices(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('手持裝置管理', 'Handheld Devices'));
  let y = a.y0;
  p.seq(a.x0, y, f, 18, [[T(`裝置 ${r.int(40, 400)} 台`, `${r.int(40, 400)} devices`), 'text'], [T('搜尋資產編號／MAC／司機', 'Search asset / MAC / driver'), 'placeholder'], [T('綁定新裝置', 'Enroll device'), 'text']], a.x1);
  y += Math.round(f * 2.6);
  const cols: Col[] = [
    { h: T('資產編號', 'Asset tag'), w: 96 }, { h: T('型號', 'Model'), w: 110 }, { h: 'MAC', w: 150 }, { h: 'IMEI', w: 150 }, { h: T('綁定司機', 'Assigned to'), w: 96 },
    { h: T('司機編號', 'Driver ID'), w: 96 }, { h: 'IP', w: 130 }, { h: T('App 版本', 'App ver.'), w: 76 }, { h: T('最後同步', 'Last sync'), w: 130 }, { h: T('電量', 'Battery'), w: 60 },
  ];
  const rowH = Math.round(f * 2);
  const header = r.chance(0.85);
  const scrollX = r.chance(0.2) ? r.int(40, 140) : 0;
  const n = rowsFit(y, a.y1, rowH, header);
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    const shared = r.chance(0.15);
    rows.push([
      pdaNo(r), r.pick(['HT-730', 'ScanPro 5', 'RuggedX 8', 'TC-21']), V(mac(r), 'account'), r.chance(0.6) ? V(imei(r), 'account') : '—',
      shared ? T('共用', 'Shared') : V(p.name(), 'pii_value'), shared ? '—' : V(driverId(r), 'account'), V(ipv4(r), 'account'), `${r.int(3, 5)}.${r.int(0, 12)}.${r.int(0, 9)}`, `${day(r, p.en).slice(5)} ${hm(r)}`, `${r.int(5, 100)}%`,
    ]);
  }
  table(p, a.x0, y, cols, rows, { font: f - 1, rowH, maxY: a.y1, header, scrollX });
}

// ---------- 手機：配送任務詳情 ----------
function bMobileStop(p: P): void {
  const { r, f, T, W } = p;
  if (r.chance(0.5)) {
    banner(p, 8, 36, W - 16);
    p.soft = true;
  }
  const a = shell(p, T(`配送任務 ${r.int(1, 30)}／${r.int(30, 45)}`, `Stop ${r.int(1, 30)} of ${r.int(30, 45)}`));
  let y = a.y0;
  const w = a.x1 - a.x0;
  p.put(trackNo(r), a.x0, y, f - 1, 'text');
  p.putR(p.pk(SHIP_STATUS, SHIP_STATUS_EN), a.x1, y, f - 1, 'text');
  y += Math.round(f * 1.9);
  p.put(p.name(), a.x0, y, f + 3, 'pii_value', {}, { maxW: w - 80 });
  p.putR(T('撥打', 'Call'), a.x1, y + 2, f, 'text');
  y += Math.round((f + 3) * 1.2) + 8;
  p.put(r.chance(0.5) ? fakeMobile(r) : maskPhone(r), a.x0, y, f, 'phone');
  y += Math.round(f * 1.9);
  const ls = Math.round(f * 1.4);
  y += wrapPut(p, a.x0, y, w, p.addr(), 'pii_value', f, 2, ls) * ls + 10;
  const items: KV[] = [
    [T('時段', 'Window'), p.pk(WINDOWS, WINDOWS_EN), 'text'],
    [T('件數／重量', 'Pcs / weight'), `${r.int(1, 5)} / ${(r.int(5, 300) / 10).toFixed(1)} kg`, 'text'],
  ];
  if (r.chance(0.5)) items.push([T('代收金額', 'COD'), p.money(r.int(1, 120) * 50), 'other_amount']);
  if (r.chance(0.3)) items.push([T('付款卡', 'Paid by card'), cardTail(p, true), 'card']);
  if (r.chance(0.3)) items.push([T('智慧櫃取件碼', 'Locker code'), r.digits(6), 'password']);
  const nt = noteSeg(p, 0.3);
  if (nt) items.push([T('備註', 'Note'), nt[0], nt[1]]);
  y = kvBlock(p, a.x0, y, w, items, { style: r.pick<KvStyle>(['side', 'below']), maxY: p.H - 120 }) + 8;
  const by = Math.max(y, p.H - 110);
  p.seq(a.x0, by, f, 20, [[T('導航', 'Navigate'), 'text'], [T('回報異常', 'Report issue'), 'text'], [T('完成簽收', 'Complete'), 'text']], a.x1);
  const tabs = p.en ? ['Tasks', 'Map', 'Inbox', 'Me'] : ['任務', '地圖', '訊息', '我的'];
  const tw = Math.floor(W / tabs.length);
  tabs.forEach((t, i) => p.put(t, i * tw + Math.round((tw - textWidth(t, f - 2)) / 2), p.H - 40, f - 2, 'text'));
}

// ---------- 智慧櫃管理 ----------
function bLocker(p: P): void {
  const { r, f, T } = p;
  if (p.dev !== 'desktop' && r.chance(0.3)) {
    banner(p, 8, 36, Math.min(p.W - 16, 480));
    p.soft = true;
  }
  const a = shell(p, T('智慧櫃管理', 'Parcel Lockers'));
  let y = a.y0;
  const w = a.x1 - a.x0;
  p.put(`${p.store()} ${T('智慧櫃', 'locker')}`, a.x0, y, f + 2, 'text', {}, { maxW: w });
  y += Math.round((f + 2) * 1.2) + 6;
  p.put(fakeAddress(r), a.x0, y, f - 1, 'text', {}, { maxW: w });
  y += Math.round(f * 1.9);
  p.seq(a.x0, y, f - 1, 16, [[T(`格口 ${r.int(30, 120)}`, `${r.int(30, 120)} doors`), 'text'], [T(`使用中 ${r.int(5, 60)}`, `In use ${r.int(5, 60)}`), 'text'], [T(`逾期 ${r.int(0, 9)}`, `Overdue ${r.int(0, 9)}`), 'text'], [T('遠端開櫃', 'Remote open'), 'text']], a.x1);
  y += Math.round(f * 2.4);
  const phone = p.dev === 'phone';
  const cols: Col[] = phone
    ? [{ h: T('格口', 'Door'), w: 52 }, { h: T('收件人手機', 'Mobile'), w: 120 }, { h: T('取件碼', 'Code'), w: 80 }, { h: T('狀態', 'Status'), w: 80 }]
    : [{ h: T('格口', 'Door'), w: 60 }, { h: T('尺寸', 'Size'), w: 56 }, { h: T('託運單號', 'Waybill'), w: 150 }, { h: T('收件人手機', 'Mobile'), w: 130 }, { h: T('取件碼', 'Pickup code'), w: 100 }, { h: T('投遞時間', 'Dropped'), w: 120 }, { h: T('狀態', 'Status'), w: 90 }];
  const rowH = Math.round(f * 2);
  const adminH = Math.round(f * 3.2);
  const maxY = a.y1 - adminH;
  const n = rowsFit(y, maxY, rowH, true);
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    const code: Cell = V(r.chance(0.3) ? '●●●●●●' : r.digits(6), 'password');
    const door = `${r.pick(['A', 'B', 'C'])}${pad2(r.int(1, 40))}`;
    const status = p.pk(['待取件', '已取件', '逾期', '空櫃'], ['Waiting', 'Collected', 'Overdue', 'Empty']);
    const mob = V(maskPhone(r), 'phone');
    if (phone) rows.push([door, mob, code, status]);
    else rows.push([door, r.pick(['S', 'M', 'L', 'XL']), trackNo(r), mob, code, `${day(r, p.en).slice(5)} ${hm(r)}`, status]);
  }
  table(p, a.x0, y, cols, rows, { font: f - 1, rowH, maxY });
  p.seq(a.x0, maxY + 10, f - 1, 14, [[T('管理員開櫃密碼', 'Admin unlock PIN'), 'label'], [r.chance(0.5) ? '●●●●' : r.digits(4), 'password'], [`${T('客服專線', 'Hotline')} 0800-${r.digits(3)}-${r.digits(3)}`, 'text']], a.x1);
}

// ---------- 月結客戶帳務 ----------
function bBilling(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('月結客戶帳務', 'Account Billing'));
  let y = a.y0;
  const w = a.x1 - a.x0;
  const billingRole = r.chance(0.5);
  const items: KV[] = [
    [T('客戶編號', 'Customer ID'), monthlyCode(r), 'account'],
    [T('公司名稱', 'Company'), `${p.pk(MERCHANTS, MERCHANTS_EN)}${T('有限公司', ' Co., Ltd.')}`, 'text'],
    [T('統一編號', 'Tax ID'), taxId(r), 'text'],
    [T('聯絡人', 'Contact'), p.name(), 'pii_value'],
    [T('聯絡電話', 'Phone'), r.chance(0.5) ? fakeLandline(r) : fakeMobile(r), 'phone'],
    [T('分機', 'Ext.'), r.digits(r.int(3, 4)), 'phone'],
    [T('帳務信箱', 'Billing email'), billingRole ? roleEmail(r) : personalEmail(r), 'email', billingRole ? { optional: true } : {}],
    [T('公司帳單地址', 'Office billing address'), fakeAddress(r), 'text'],
    [T('付款方式', 'Payment'), T('自動扣款', 'Auto debit'), 'text'],
    [T('扣款帳號', 'Debit account'), r.chance(0.5) ? maskedAcct(p) : fakeBankAccount(r), 'account'],
  ];
  y = kvBlock(p, a.x0, y, w, items, { cols: w >= 1000 ? 2 : 1, style: r.pick<KvStyle>(['side', 'inline']), maxY: a.y1 }) + 10;
  const cw = Math.floor(w / 3);
  const cards: Array<[string, string, TruthKind, Extra]> = [
    [T('月結信用額度', 'Credit limit'), p.money(r.int(5, 200) * 10000), 'other_amount', {}],
    [T('剩餘可用額度', 'Available credit'), p.money(r.int(0, 200) * 1000), 'balance_labeled', {}],
  ];
  const v = r.int(0, 2);
  if (v === 0) cards.push([T('預付金餘額', 'Prepaid balance'), p.money(r.int(0, 90000)), 'balance_labeled', {}]);
  else if (v === 1) cards.push([T('預付帳戶', 'Prepaid account'), p.money(r.int(0, 90000)), 'balance_unlabeled', {}]);
  else cards.push([T('企業帳戶', 'Business account'), p.money(r.int(0, 90000)), 'balance_unlabeled', { optional: true }]);
  cards.forEach((c, i) => {
    const isLabel = c[2] === 'balance_labeled' || c[2] === 'other_amount';
    p.put(c[0], a.x0 + i * cw, y, f - 1, isLabel ? 'label' : 'text', {}, { maxW: cw - 16 });
    p.put(c[1], a.x0 + i * cw, y + Math.round(f * 1.6), f + 6, c[2], c[3], { maxW: cw - 16 });
    if (c[3].optional) p.put(T(`截至 ${day(r, false).slice(5)}`, `as of ${day(r, true).slice(5)}`), a.x0 + i * cw, y + Math.round(f * 1.6 + (f + 6) * 1.2) + 4, f - 2, 'text');
  });
  y += Math.round(f * 1.6 + (f + 6) * 1.2) + f * 2 + 6;
  const cols: Col[] = [
    { h: T('帳單月份', 'Period'), w: 90 }, { h: T('發票號碼', 'Invoice'), w: 120 }, { h: T('件數', 'Parcels'), w: 70 }, { h: T('運費', 'Freight'), w: 110 }, { h: T('附加費', 'Surcharge'), w: 100 },
    { h: T('稅額', 'Tax'), w: 90 }, { h: T('應繳金額', 'Amount due'), w: 120 }, { h: T('繳款狀態', 'Status'), w: 90 }, { h: T('到期日', 'Due'), w: 100 },
  ];
  const rowH = Math.round(f * 2);
  const n = Math.min(12, rowsFit(y, a.y1, rowH, true));
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    const m = 12 - i;
    const mm = m > 0 ? `2026/${pad2(m)}` : `2025/${pad2(m + 12)}`;
    rows.push([mm, invoiceNo(r), String(r.int(50, 4000)), V(p.money(r.int(5000, 400000)), 'other_amount'), V(p.money(r.int(0, 20000)), 'other_amount'), V(p.money(r.int(250, 20000)), 'other_amount'), V(p.money(r.int(5000, 420000)), 'other_amount'), p.pk(['已繳', '未繳', '逾期'], ['Paid', 'Open', 'Overdue']), futureDate(r, p.en)]);
  }
  table(p, a.x0, y, cols, rows, { font: f - 1, rowH, maxY: a.y1 });
}

// ---------- 建立託運單（客服代建，個資表單） ----------
function bWaybillForm(p: P): void {
  const { r, f, T } = p;
  const a = shell(p, T('建立託運單', 'New Shipment'));
  let y = a.y0;
  p.seq(a.x0, y, f - 1, 16, [[T('託運單號：儲存後產生', 'Waybill no.: assigned on save'), 'text'], [`${T('建單人員', 'Created by')} ${username(r)}`, 'account', { inline: true }]], a.x1);
  y += Math.round(f * 2.2);
  const narrow = a.x1 - a.x0 < 560;
  const sect = (title: string, fields: FieldDef[], yy: number): number => {
    if (yy + f * 4 > a.y1) return yy;
    p.put(title, a.x0, yy, f + 1, 'text');
    return formGrid(p, a, yy + Math.round((f + 1) * 1.2) + 10, fields, 0.85, a.y1 - f * 3) + 4;
  };
  y = sect(T('寄件人', 'Sender'), [
    [T('姓名 *', 'Name *'), () => p.name(), T('寄件人姓名', 'Sender name')],
    [T('手機 *', 'Mobile *'), () => fakeMobile(r), '09xx-xxx-xxx'],
    [T('取件地址 *', 'Pickup address *'), () => p.addr(), T('請輸入地址', 'Address'), narrow ? 2 : 1],
  ], y);
  y = sect(T('收件人', 'Recipient'), [
    [T('姓名 *', 'Name *'), () => p.name(), T('收件人姓名', 'Recipient name')],
    [T('手機 *', 'Mobile *'), () => fakeMobile(r), '09xx-xxx-xxx'],
    [T('市話', 'Landline'), () => fakeLandline(r), T('選填', 'Optional')],
    [T('收件地址 *', 'Delivery address *'), () => p.addr(), T('請輸入地址', 'Address'), narrow ? 2 : 1],
    ['Email', () => personalEmail(r), T('選填，用於到貨通知', 'Optional, for notifications')],
  ], y);
  y = sect(T('貨件資訊', 'Parcel'), [
    [T('件數', 'Pieces'), () => String(r.int(1, 5)), '1'],
    [T('重量 (kg)', 'Weight (kg)'), () => (r.int(5, 300) / 10).toFixed(1), '0.0'],
    [T('材積 (cm)', 'Size (cm)'), () => `${r.int(10, 60)}×${r.int(10, 50)}×${r.int(5, 40)}`, 'L×W×H'],
    [T('品名', 'Contents'), () => p.pk(PRODUCTS, PRODUCTS_EN), T('例：衣物', 'e.g. clothes')],
    [T('申報價值', 'Declared value'), () => withCommas(r.int(100, 20000)), '0'],
    [T('代收金額', 'COD amount'), () => withCommas(r.int(0, 60) * 50), '0'],
    [T('指定配送日', 'Delivery date'), () => soonDay(r, p.en), 'YYYY/MM/DD'],
    [T('時段', 'Window'), () => p.pk(WINDOWS, WINDOWS_EN), T('不指定', 'Any')],
  ], y);
  if (y + f * 3 <= a.y1) p.put(`${T('預估運費', 'Estimated fee')} ${p.money(r.int(60, 400))}`, a.x0, y, f, 'other_amount');
  p.seq(a.x0, a.y1 - Math.round(f * 1.4), f, 24, [[T('取消', 'Cancel'), 'text'], [T('建立並列印', 'Create & print'), 'text']], a.x1);
}

// ======================================================================
// 版型登錄與產生器
// ======================================================================
type LayoutDef = { name: string; devs: readonly Dev[]; langs: readonly Lang[]; pii: boolean; build: (p: P) => void };

export const Z5_LAYOUTS: readonly LayoutDef[] = [
  { name: 'z5_dispatch_board', devs: ['desktop', 'desktop', 'tablet'], langs: ['zh', 'zh', 'en'], pii: false, build: bDispatch },
  { name: 'z5_route_plan', devs: ['desktop', 'tablet'], langs: ['zh', 'en'], pii: false, build: bRoute },
  { name: 'z5_driver_roster', devs: ['desktop', 'desktop', 'tablet'], langs: ['zh', 'zh', 'en'], pii: false, build: bRoster },
  { name: 'z5_driver_detail', devs: ['desktop', 'tablet', 'phone'], langs: ['zh', 'en'], pii: false, build: bDriverDetail },
  { name: 'z5_driver_onboard_form', devs: ['desktop', 'tablet'], langs: ['zh', 'zh', 'en'], pii: true, build: bOnboard },
  { name: 'z5_fleet_tracking', devs: ['desktop', 'desktop', 'tablet'], langs: ['zh', 'en', 'en'], pii: false, build: bFleet },
  { name: 'z5_vehicle_detail', devs: ['desktop', 'tablet', 'phone'], langs: ['zh', 'en'], pii: false, build: bVehicle },
  { name: 'z5_wh_receiving', devs: ['desktop', 'tablet'], langs: ['zh', 'zh', 'en'], pii: false, build: bReceiving },
  { name: 'z5_pick_pack', devs: ['tablet', 'desktop'], langs: ['zh', 'en'], pii: false, build: bPickPack },
  { name: 'z5_pod_record', devs: ['desktop', 'tablet', 'phone'], langs: ['zh', 'zh', 'en'], pii: false, build: bPod },
  { name: 'z5_failed_queue', devs: ['desktop'], langs: ['zh', 'zh', 'en'], pii: false, build: bFailed },
  { name: 'z5_redelivery_modal', devs: ['desktop', 'tablet'], langs: ['zh', 'en'], pii: false, build: bRedelivery },
  { name: 'z5_returns_rma', devs: ['desktop'], langs: ['zh', 'en'], pii: false, build: bReturns },
  { name: 'z5_customs_declaration', devs: ['desktop'], langs: ['zh', 'zh', 'en'], pii: false, build: bCustomsDecl },
  { name: 'z5_customs_queue', devs: ['desktop'], langs: ['en', 'en', 'zh'], pii: false, build: bCustomsQueue },
  { name: 'z5_customs_realname_form', devs: ['desktop', 'tablet', 'phone'], langs: ['zh', 'zh', 'en'], pii: true, build: bRealnameForm },
  { name: 'z5_cod_recon', devs: ['desktop'], langs: ['zh', 'en'], pii: false, build: bCod },
  { name: 'z5_cs_lookup', devs: ['desktop', 'desktop', 'tablet'], langs: ['zh', 'zh', 'en'], pii: false, build: bCsLookup },
  { name: 'z5_cs_chat', devs: ['desktop', 'tablet', 'phone'], langs: ['zh', 'zh', 'en'], pii: false, build: bCsChat },
  { name: 'z5_address_fix_form', devs: ['desktop', 'tablet', 'phone'], langs: ['zh', 'en'], pii: true, build: bAddrFixForm },
  { name: 'z5_damage_claim', devs: ['desktop', 'tablet'], langs: ['zh', 'en'], pii: false, build: bClaim },
  { name: 'z5_shift_handover', devs: ['tablet', 'desktop', 'phone'], langs: ['zh', 'zh', 'en'], pii: false, build: bHandover },
  { name: 'z5_admin_users', devs: ['desktop'], langs: ['zh', 'en'], pii: false, build: bAdminUsers },
  { name: 'z5_admin_audit_log', devs: ['desktop'], langs: ['en', 'zh'], pii: false, build: bAuditLog },
  { name: 'z5_admin_integrations', devs: ['desktop', 'tablet'], langs: ['zh', 'en'], pii: false, build: bIntegrations },
  { name: 'z5_admin_devices', devs: ['desktop'], langs: ['zh', 'en'], pii: false, build: bDevices },
  { name: 'z5_mobile_stop_detail', devs: ['phone'], langs: ['zh', 'zh', 'en'], pii: false, build: bMobileStop },
  { name: 'z5_locker_admin', devs: ['tablet', 'phone', 'desktop'], langs: ['zh', 'en'], pii: false, build: bLocker },
  { name: 'z5_monthly_billing', devs: ['desktop'], langs: ['zh', 'zh', 'en'], pii: false, build: bBilling },
  { name: 'z5_waybill_create_form', devs: ['desktop', 'phone', 'tablet'], langs: ['zh', 'zh', 'en'], pii: true, build: bWaybillForm },
];

function fmix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
function subSeed(seed: number, i: number, salt: number): number {
  return fmix32(fmix32((seed >>> 0) ^ salt) ^ Math.imul(i + 1, 0x9e3779b1)) || 1;
}
function shuffled(n: number, r: Rng): number[] {
  const a = Array.from({ length: n }, (_v, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = r.int(0, i);
    const t = a[i] as number;
    a[i] = a[j] as number;
    a[j] = t;
  }
  return a;
}

/** 產生 count 個場景。同一 (seed, count) 輸出完全相同；較小 count 是較大 count 的前綴。 */
export function generateTrainZ5(seed: number, count: number): Scene[] {
  droppedTotal = 0;
  const out: Scene[] = [];
  const n = Z5_LAYOUTS.length;
  let perm: number[] = [];
  let permBlock = -1;
  for (let i = 0; i < count; i++) {
    const block = Math.floor(i / n);
    if (block !== permBlock) {
      perm = shuffled(n, new Rng(subSeed(seed, block, 0x5eed)));
      permBlock = block;
    }
    const def = Z5_LAYOUTS[perm[i % n] as number] as LayoutDef;
    const r = new Rng(subSeed(seed, i, 0x7a35));
    const p = new P(r, `z5-${seed}-${i}-${def.name}`, def.devs, def.langs);
    def.build(p);
    out.push(p.scene(def.name, def.pii));
  }
  return out;
}
