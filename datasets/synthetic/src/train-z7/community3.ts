/** 社區物業管理（三）：門禁事件、門禁卡補發、客訴單、公告管理、設備清冊、保全手機通知 */
import type { LayoutDef } from './generate.js';
import type { TruthKind } from '../schema.js';
import { Page, T, V, c, table, rowsFit, kv, type Cell, type Col, type Seg } from './core.js';
import { desktopShell, MENU_COMMUNITY } from './shell.js';
import {
  COMMUNITIES, COMMUNITIES_EN, SYS_COMMUNITY, CARRIERS, pad2, enName, unitCode, plate, cardUid, ip, mac, serialNo,
  pickupCode, date, hhmm, money, staffName, honorific, fakeName, fakeMobile, empId, roleEmail,
} from './data.js';

function commName(p: Page): string {
  return p.zh ? p.r.pick(COMMUNITIES) : p.r.pick(COMMUNITIES_EN);
}

const DOORS_ZH = ['大廳主門', 'B1 電梯廳', 'B2 車道側門', '健身房', '頂樓門', '後門', '垃圾間', 'A 棟梯廳'];
const DOORS_EN = ['Lobby main', 'B1 lift hall', 'B2 side door', 'Gym', 'Roof door', 'Back gate', 'Bin room', 'Tower A lobby'];

// ---------------------------------------------------------------- 門禁事件
function accessEvents(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const a = desktopShell(p, r.pick(SYS_COMMUNITY), MENU_COMMUNITY, 8, p.t('門禁事件', 'Access events'));
  let y = a.y;
  const header = r.chance(0.7);
  if (header) {
    p.put(p.t(`今日刷卡 ${r.int(200, 3000)} 次 · 拒絕 ${r.int(0, 40)} · 強行開門 ${r.int(0, 3)}`, `${r.int(200, 3000)} swipes today · ${r.int(0, 40)} denied · ${r.int(0, 3)} forced`), a.x, y, 13, 'text');
    p.putR(p.t('全部門禁點 ▾', 'All doors ▾'), a.x + a.w, y, 13, 'text');
    y += 40;
  }
  const cols: Col[] = [
    { h: p.t('時間', 'Time'), w: 84 },
    { h: p.t('門禁點', 'Door'), w: 130 },
    { h: p.t('方式', 'Method'), w: 70 },
    { h: p.t('卡號', 'Card no.'), w: 130 },
    { h: p.t('持卡人', 'Holder'), w: 110 },
    { h: p.t('戶號', 'Unit'), w: 96 },
    { h: p.t('結果', 'Result'), w: 80 },
    { h: p.t('控制器', 'Controller'), w: 140 },
  ];
  const rowH = r.pick([30, 34]);
  const n = rowsFit(y, a.y + a.h - 6, rowH, header);
  const ctl = [ip(r), ip(r), ip(r)];
  const rows: Cell[][] = [];
  for (let i = 0; i < n; i++) {
    const m = r.int(0, 9);
    const di = r.int(0, DOORS_ZH.length - 1);
    const known = r.chance(0.85);
    const method = m < 6 ? p.t('卡片', 'Card') : m < 8 ? p.t('人臉', 'Face') : m < 9 ? 'QR' : p.t('密碼', 'PIN');
    rows.push([
      `${hhmm(r)}:${pad2(r.int(0, 59))}`,
      p.t(DOORS_ZH[di] as string, DOORS_EN[di] as string),
      method,
      m < 6 ? c(cardUid(r), 'account') : m < 8 ? '—' : m < 9 ? p.t('訪客 QR', 'Guest QR') : c('●●●●', 'password'),
      known ? c(r.chance(0.9) ? fakeName(r) : enName(r, 0), 'pii_value') : p.t('未登錄', 'Unknown'),
      known ? c(unitCode(r, uf), 'account') : '—',
      r.chance(0.88) ? p.t('通過', 'Granted') : p.t(r.pick(['拒絕', '逾期卡', '時段外']), r.pick(['Denied', 'Expired', 'Out of hours'])),
      c(r.pick(ctl), 'account'),
    ]);
  }
  table(p, a.x, y, cols, rows, { font: 13, rowH, header, hFont: 12 });
}

// ---------------------------------------------------------------- 門禁卡補發（對話框）
function accessCardModal(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const a = desktopShell(p, r.pick(SYS_COMMUNITY), MENU_COMMUNITY, 8, p.t('門禁卡管理', 'Access cards'));
  const mw = Math.min(520, a.w - 120);
  const mh = Math.min(500, a.h - 60);
  const mx = Math.round(a.x + (a.w - mw) / 2);
  const my = Math.round(a.y + (a.h - mh) / 2);
  p.occlude(mx - 4, my - 4, mw + 8, mh + 8);
  const cols: Col[] = [
    { h: p.t('卡號', 'Card'), w: 140 },
    { h: p.t('持卡人', 'Holder'), w: 120 },
    { h: p.t('戶號', 'Unit'), w: 100 },
    { h: p.t('類型', 'Type'), w: 90 },
    { h: p.t('有效期限', 'Valid until'), w: 120 },
    { h: p.t('狀態', 'Status'), w: 90 },
    { h: p.t('發卡', 'Issued'), w: 110 },
  ];
  const rows: Cell[][] = [];
  for (let i = 0, n = rowsFit(a.y, a.y + a.h, 34); i < n; i++) {
    rows.push([
      c(cardUid(r), 'account'),
      c(fakeName(r), 'pii_value'),
      c(unitCode(r, uf), 'account'),
      p.t(r.pick(['住戶卡', '磁扣', '臨時卡', '廠商卡']), r.pick(['Resident', 'Fob', 'Temp', 'Vendor'])),
      date(r, 0),
      p.t(r.pick(['啟用', '啟用', '掛失', '停用']), r.pick(['Active', 'Active', 'Lost', 'Disabled'])),
      date(r, 0),
    ]);
  }
  table(p, a.x, a.y, cols, rows, { font: 13, rowH: 34, hFont: 12 });
  const saved = p.blocks.splice(0);
  const x = mx + 24;
  let y = my + 20;
  const disable = r.chance(0.35);
  p.put(disable ? p.t('停用門禁卡', 'Disable card') : p.t('補發門禁卡', 'Replace card'), x, y, 18, 'text');
  p.icon(mx + mw - 40, y, 18);
  y += 46;
  const lw = p.zh ? 96 : 120;
  const vw = mw - lw - 56;
  const rowsM: [string, string, TruthKind][] = [
    [p.t('持卡人', 'Holder'), fakeName(r), 'pii_value'],
    [p.t('戶號', 'Unit'), unitCode(r, uf), 'account'],
    [p.t('原卡號', 'Old card'), cardUid(r), 'account'],
  ];
  for (const [l, v, k] of rowsM) y = kv(p, x, y, lw, vw, l, v, k, 14, 34);
  if (!disable) {
    p.put(p.t('新卡號', 'New card'), x, y, 13, 'label');
    if (r.chance(0.7)) p.put(cardUid(r), x + lw + 10, y, 14, 'account');
    else p.put(p.t('請將新卡放上讀卡機', 'Tap new card on reader'), x + lw + 10, y, 14, 'placeholder');
    y += 34;
    y = kv(p, x, y, lw, vw, p.t('工本費', 'Card fee'), money(p, r.pick([100, 150, 200, 300])), 'other_amount', 14, 34);
  }
  y = kv(p, x, y, lw, vw, p.t('原因', 'Reason'), p.t(r.pick(['遺失', '損壞', '遷出', '租約到期']), r.pick(['Lost', 'Damaged', 'Moved out', 'Lease ended'])), 'text', 14, 34);
  y = kv(p, x, y, lw, vw, p.t('可通行', 'Doors'), p.t(`大廳、B1–B3、${r.int(2, 20)}F`, `Lobby, B1–B3, ${r.int(2, 20)}F`), 'text', 14, 34);
  if (y < my + mh - 80) p.para([T(p.tc('停用後舊卡立即失效，已同步至所有門禁控制器。', 'The old card stops working immediately on all controllers.'))], x, y, 12, mw - 48, { lineH: 18, maxLines: 2 });
  p.put(p.t('取消', 'Cancel'), x, my + mh - 42, 14, 'text');
  p.putR(disable ? p.t('確認停用', 'Disable') : p.t('確認補發', 'Issue card'), mx + mw - 24, my + mh - 42, 14, 'text');
  p.blocks.push(...saved);
}

// ---------------------------------------------------------------- 客訴單
function complaintTicket(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const a = desktopShell(p, r.pick(SYS_COMMUNITY), MENU_COMMUNITY, 10, p.t(`客訴單 CS${r.digits(6)}`, `Ticket CS${r.digits(6)}`));
  const sideW = 300;
  const mw = a.w - sideW - 30;
  const sx = a.x + mw + 30;
  // 右側摘要
  let sy = a.y;
  const lw = p.zh ? 76 : 96;
  const meta: [string, string, TruthKind][] = [
    [p.t('類別', 'Category'), p.t(r.pick(['噪音', '停車', '寵物', '垃圾', '漏水', '公設']), r.pick(['Noise', 'Parking', 'Pets', 'Rubbish', 'Leak', 'Amenity'])), 'text'],
    [p.t('狀態', 'Status'), p.t(r.pick(['處理中', '待回覆', '已結案']), r.pick(['Open', 'Waiting', 'Closed'])), 'text'],
    [p.t('優先', 'Priority'), p.t(r.pick(['一般', '高']), r.pick(['Normal', 'High'])), 'text'],
    [p.t('反映戶', 'Unit'), unitCode(r, uf), 'account'],
    [p.t('反映人', 'Resident'), fakeName(r), 'pii_value'],
    [p.t('電話', 'Phone'), fakeMobile(r), 'phone'],
    [p.t('建立', 'Created'), `${date(r, 1, 12)} ${hhmm(r, 7, 22)}`, 'text'],
    [p.t('承辦', 'Owner'), staffName(r, p.lang === 'en'), 'pii_value'],
  ];
  for (const [l, v, k] of meta) sy = kv(p, sx, sy, lw, sideW - lw, l, v, k, 13, 30);
  // 主欄：原始描述 + 對話
  let y = a.y;
  p.put(p.t('反映內容', 'Description'), a.x, y, 13, 'label');
  y += 26;
  const descs: Seg[][] = [
    [T(p.tc('樓上 ', 'Unit above ')), V(unitCode(r, uf), 'account'), T(p.tc(' 每天半夜拖椅子、跳繩，已經持續兩週，請管理室協助處理。', ' drags chairs and skips rope after midnight for two weeks. Please help.'))],
    [T(p.tc('B2 我的車位被一台白色休旅車占用，車牌 ', 'A white SUV is parked in my B2 space, plate ')), V(plate(r), 'pii_value'), T(p.tc('，已經停了三天。', ', for three days now.'))],
    [T(p.tc('中庭有住戶遛狗沒有牽繩，小孩被嚇到。', 'Someone walks a dog off-leash in the courtyard and scared the kids.'))],
    [T(p.tc('垃圾間門口常常堆放大型家具，影響通行，請公告提醒。', 'Bulky furniture keeps getting dumped at the bin room door. Please post a notice.'))],
  ];
  y = p.para(r.pick(descs), a.x, y, 14, mw, { lineH: 22, maxLines: 3 }) + 14;
  p.put(p.t('處理紀錄', 'Activity'), a.x, y, 13, 'label');
  y += 28;
  const msgs: (() => Seg[])[] = [
    () => [T(p.tc('已致電樓上住戶 ', 'Called ')), V(honorific(r), 'pii_value'), T(p.tc('，對方表示會改善，將持續觀察一週。', ', who promised to keep it down. Will monitor for a week.'))],
    () => [T(p.tc('已張貼公告並於群組提醒。', 'Posted a notice and reminded residents in the group chat.'))],
    () => [T(p.tc('調閱 B2 監視器，車主為 ', 'CCTV shows the car belongs to ')), V(unitCode(r, uf), 'account'), T(p.tc(' 的訪客，已請其移車。', "'s visitor; asked them to move it."))],
    () => [T(p.tc('住戶要求回電，手機 ', 'Resident asked for a call back on ')), V(fakeMobile(r), 'phone')],
    () => [T(p.tc('會同主委 ', 'Site visit with chair ')), V(fakeName(r), 'pii_value'), T(p.tc(' 現場勘查，下次區權會討論。', '; to be discussed at the next owners meeting.'))],
    () => [T(p.tc('已轉寄 ', 'Forwarded to ')), V(roleEmail(r), 'email', true), T(p.tc(' 由物業公司處理。', ' for the property company.'))],
  ];
  while (y < a.y + a.h - 70) {
    const who = r.int(0, 2);
    const headSeg: Seg[] = who === 0
      ? [V(staffName(r, p.lang === 'en'), 'pii_value'), T(` · ${date(r, 1, 12)} ${hhmm(r, 7, 22)}`)]
      : who === 1
        ? [T(p.tc('系統', 'System')), T(` · ${date(r, 1, 12)} ${hhmm(r, 7, 22)}`)]
        : [V(empId(r), 'account'), T(` · ${date(r, 1, 12)} ${hhmm(r, 7, 22)}`)];
    y = p.sent(headSeg, a.x, y, 12, mw) + 2;
    y = p.para(r.pick(msgs)(), a.x + 12, y, 14, mw - 12, { lineH: 21, maxLines: 2 }) + 12;
  }
  p.put(p.t('新增處理紀錄…', 'Add a note…'), a.x, a.y + a.h - 30, 14, 'placeholder');
}

// ---------------------------------------------------------------- 公告管理
function announcementAdmin(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const comm = commName(p);
  const a = desktopShell(p, r.pick(SYS_COMMUNITY), MENU_COMMUNITY, 9, p.t('公告管理', 'Notices'));
  const lw = Math.floor(a.w * 0.55);
  const titles = p.zh
    ? ['B2 停車場地坪清洗', '12 月份區權會議通知', '電梯年度保養', '颱風防颱措施', '消防安全檢查', '自來水停水公告', '中庭聖誕裝飾點燈', '社區大掃除志工招募', '管理費調整說明']
    : ['B2 car park floor cleaning', 'December owners meeting', 'Annual lift maintenance', 'Typhoon preparations', 'Fire safety inspection', 'Water outage notice', 'Courtyard lights ceremony', 'Cleanup volunteers wanted', 'Fee adjustment notice'];
  const cols: Col[] = [
    { h: p.t('標題', 'Title'), w: Math.max(180, lw - 300) },
    { h: p.t('發布', 'Published'), w: 100 },
    { h: p.t('已讀', 'Read'), w: 90 },
    { h: p.t('發布人', 'Author'), w: 100 },
  ];
  const rows: Cell[][] = [];
  const total = r.int(120, 900);
  for (let i = 0, n = rowsFit(a.y, a.y + a.h, 36); i < n; i++) {
    rows.push([r.pick(titles), date(r, 1, 12), `${r.int(10, total)}/${total}`, c(staffName(r, p.lang === 'en'), 'pii_value')]);
  }
  table(p, a.x, a.y, cols, rows, { font: 13, rowH: 36, hFont: 12 });
  const px = a.x + lw + 24;
  const pw = a.w - lw - 24;
  let y = a.y;
  const ti = r.pick(titles);
  p.para([T(ti)], px, y, 18, pw, { lineH: 26, maxLines: 2 });
  y += 34;
  p.put(`${date(r, 0, 12)} · ${comm}${p.t('管理委員會', ' Committee')}`, px, y, 12, 'text', { maxW: pw });
  y += 30;
  const body = p.zh
    ? `本社區訂於 12/${pad2(r.int(1, 28))}（六）09:00–12:00 進行 ${ti}，作業期間 B2 車道暫停進出，請住戶於前一日 22:00 前將車輛移至 B1 臨時車位（共 ${r.int(20, 60)} 格）。如有疑問請洽管理中心分機 ${r.int(100, 109)}，或來電 0800-${r.digits(3)}-${r.digits(3)}。`
    : `${ti} is scheduled for Sat Dec ${r.int(1, 28)}, 09:00–12:00. The B2 ramp will be closed; please move vehicles to the ${r.int(20, 60)} temporary B1 spaces by 22:00 the day before. Questions: management office ext. ${r.int(100, 109)} or 0800-${r.digits(3)}-${r.digits(3)}.`;
  // 分機 → phone（v3.2 第 1 條）；0800 免付費 → text
  const segs: Seg[] = [];
  const re = /(分機 \d+|ext\. \d+)/;
  const parts = body.split(re);
  for (const s of parts) if (s) segs.push(re.test(s) ? V(s, 'phone') : T(s));
  y = p.para(segs, px, y, 14, pw, { lineH: 22 }) + 16;
  if (y < a.y + a.h - 120) {
    p.put(p.t('未讀住戶', 'Not yet read'), px, y, 13, 'label');
    y += 26;
    let xx = px;
    let left = r.int(6, 28);
    while (y < a.y + a.h - 24 && left-- > 0) {
      const u = unitCode(r, uf);
      const b = p.put(u, xx, y, 13, 'account');
      xx += (b?.rect.w ?? 60) + 18;
      if (xx > px + pw - 90) {
        xx = px;
        y += 26;
      }
    }
  }
}

// ---------------------------------------------------------------- 設備清冊（攝影機、門禁控制器）
function deviceInventory(p: Page): void {
  const r = p.r;
  const a = desktopShell(p, r.pick(SYS_COMMUNITY), MENU_COMMUNITY, 12, p.t('設備清冊', 'Devices'));
  let y = a.y;
  const header = r.chance(0.75);
  if (header) {
    p.put(p.t(`攝影機 ${r.int(20, 120)} · 門禁控制器 ${r.int(4, 30)} · 離線 ${r.int(0, 5)}`, `Cameras ${r.int(20, 120)} · Controllers ${r.int(4, 30)} · Offline ${r.int(0, 5)}`), a.x, y, 13, 'text');
    y += 38;
  }
  const cols: Col[] = [
    { h: p.t('名稱', 'Name'), w: 150 },
    { h: p.t('類型', 'Type'), w: 90 },
    { h: p.t('型號', 'Model'), w: 120 },
    { h: p.t('資產編號', 'Asset tag'), w: 110 },
    { h: 'IP', w: 130 },
    { h: 'MAC', w: 160 },
    { h: 'S/N', w: 150 },
    { h: p.t('韌體', 'Firmware'), w: 90 },
    { h: p.t('狀態', 'Status'), w: 70 },
    { h: p.t('最後連線', 'Last seen'), w: 110 },
  ];
  const types = p.zh ? ['攝影機', '門禁控制器', 'NVR', '讀卡機', '車牌辨識'] : ['Camera', 'Controller', 'NVR', 'Reader', 'LPR'];
  const models = ['IPC-4K22', 'AC-800R', 'NVR-32X', 'RD-15M', 'LPR-Pro 3', 'DomeCam S2'];
  const rows: Cell[][] = [];
  const rowH = r.pick([30, 34]);
  for (let i = 0, n = rowsFit(y, a.y + a.h, rowH, header); i < n; i++) {
    const di = r.int(0, DOORS_ZH.length - 1);
    rows.push([
      `${p.t(DOORS_ZH[di] as string, DOORS_EN[di] as string)} ${r.int(1, 4)}`,
      r.pick(types),
      r.pick(models),
      `AST-${r.digits(5)}`,
      c(ip(r), 'account'),
      c(mac(r), 'account'),
      c(serialNo(r), 'account'),
      `v${r.int(1, 5)}.${r.int(0, 20)}.${r.int(0, 99)}`,
      r.chance(0.9) ? p.t('在線', 'Online') : p.t('離線', 'Offline'),
      `${date(r, 1, 12)} ${hhmm(r)}`,
    ]);
  }
  table(p, a.x, y, cols, rows, { font: 13, rowH, header, hFont: 12 });
}

// ---------------------------------------------------------------- 保全手機鎖定畫面通知
function guardPhoneNotifs(p: Page): void {
  const r = p.r;
  const uf = r.int(0, 4);
  const W = p.W;
  p.put(`${r.int(7, 23)}:${pad2(r.int(0, 59))}`, 24, 14, 14, 'text');
  p.putR(`${r.int(12, 99)}%`, W - 20, 14, 12, 'text');
  p.put(p.t(`12月${r.int(1, 28)}日 星期${r.pick(['一', '二', '三', '四', '五', '六', '日'])}`, `Tuesday, December ${r.int(1, 28)}`), W / 2 - 80, 80, 16, 'text');
  p.put(`${r.int(0, 23)}:${pad2(r.int(0, 59))}`, W / 2 - 80, 108, 64, 'text');
  let y = 220;
  const apps = p.zh ? ['社區管家', '安居通', '包裹通知', '門禁警報', '工單派遣'] : ['ResiOps', 'DomusDesk', 'Parcels', 'Access alert', 'Dispatch'];
  const make = (): [string, Seg[]] => {
    const k = r.int(0, 6);
    switch (k) {
      case 0:
        return [p.tc('包裹到件', 'Parcel arrived'), [T(`${unitCode(r, uf)} ${fakeName(r)} ${r.pick(CARRIERS)} 1 ${p.tc('件', 'pc')}`)]];
      case 1:
        return [p.t('訪客通知', 'Visitor'), [T(p.tc(`${fakeName(r)} 拜訪 ${unitCode(r, uf)}，已發訪客證`, `${enName(r, 0)} visiting ${unitCode(r, uf)}, badge issued`))]];
      case 2:
        return [p.t('門禁異常', 'Door alarm'), [T(p.tc(`${r.pick(DOORS_ZH)} 門未關超過 3 分鐘`, `${r.pick(DOORS_EN)} held open > 3 min`))]];
      case 3:
        return [p.tc('新工單指派', 'New work order'), [T(`WO-2026-${r.digits(4)} ${p.tc('漏水 請至', 'leak at')} ${unitCode(r, uf)}`)]];
      case 4:
        return [p.t('取件碼', 'Pickup code'), [T(p.tc(`${unitCode(r, uf)} 取件碼 ${pickupCode(r)}，請於 7 日內領取`, `${unitCode(r, uf)} pickup code ${pickupCode(r)}, collect within 7 days`))]];
      case 5:
        return [p.t('車道警示', 'Ramp alert'), [T(p.tc(`黑名單車輛 ${plate(r)} 嘗試進入`, `Blocked vehicle ${plate(r)} at ramp`))]];
      default:
        return [p.t('交接提醒', 'Handover'), [T(p.tc('交接班表尚未簽核', 'Shift handover not signed'))]];
    }
  };
  while (y < p.H - 150) {
    const [title, body] = make();
    const x = 24;
    const w = W - 48;
    p.icon(x + 10, y + 10, 20);
    p.put(r.pick(apps), x + 38, y + 12, 12, 'notification_meta', { optional: true, maxW: w - 120 });
    p.putR(p.t(r.pick(['現在', `${r.int(1, 59)} 分鐘前`]), r.pick(['now', `${r.int(1, 59)}m ago`])), x + w - 10, y + 12, 12, 'notification_meta', { optional: true });
    p.put(title, x + 12, y + 38, 14, 'notification_text', { maxW: w - 24 });
    const ny = p.para(body, x + 12, y + 60, 13, w - 24, { as: 'notification_text', lineH: 19, maxLines: 2 });
    y = ny + 22;
  }
  p.icon(40, p.H - 90, 44);
  p.icon(W - 84, p.H - 90, 44);
}

export const COMMUNITY3_LAYOUTS: LayoutDef[] = [
  { name: 'z7_access_events', devices: ['desktop'], build: accessEvents },
  { name: 'z7_access_card_modal', devices: ['desktop'], build: accessCardModal },
  { name: 'z7_complaint_ticket', devices: ['desktop'], build: complaintTicket },
  { name: 'z7_announcement_admin', devices: ['desktop'], build: announcementAdmin },
  { name: 'z7_device_inventory', devices: ['desktop'], build: deviceInventory },
  { name: 'z7_guard_phone_notifs', devices: ['phone'], build: guardPhoneNotifs },
];
