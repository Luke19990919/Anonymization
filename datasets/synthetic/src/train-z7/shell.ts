/** 畫面外框：桌機側欄 + 頂列、手機狀態列 + 標題 + 底部分頁、平板頂列。 */
import type { Page } from './core.js';
import { T, V } from './core.js';
import { staffName, username, empId, hhmm, pad2 } from './data.js';

export type Area = { x: number; y: number; w: number; h: number };

export const MENU_COMMUNITY: [string, string][] = [
  ['總覽', 'Dashboard'], ['住戶管理', 'Residents'], ['管理費', 'Fees'], ['訪客登記', 'Visitors'], ['包裹收發', 'Parcels'],
  ['車位車輛', 'Parking'], ['公設預約', 'Amenities'], ['報修工單', 'Work orders'], ['門禁管理', 'Access'], ['公告', 'Notices'],
  ['客訴', 'Complaints'], ['交接班', 'Handover'], ['設定', 'Settings'],
];
export const MENU_HOTEL: [string, string][] = [
  ['櫃台總覽', 'Front desk'], ['訂房', 'Reservations'], ['入住', 'Check-in'], ['房況', 'Room rack'], ['房務', 'Housekeeping'],
  ['帳務', 'Folios'], ['旅客檔案', 'Guest profiles'], ['夜審', 'Night audit'], ['遺失物', 'Lost & found'], ['報表', 'Reports'], ['設定', 'Settings'],
];

/** 桌機外框。回傳內容區。 */
export function desktopShell(p: Page, brand: string, menu: [string, string][], active: number, title: string): Area {
  const r = p.r;
  const sw = r.int(188, 228);
  p.icon(16, 18, 26);
  p.put(brand, 50, 20, 16, 'text', { maxW: sw - 58 });
  let y = 74;
  const mf = r.pick([13, 14]);
  for (let i = 0; i < menu.length; i++) {
    if (y > p.H - 140) break;
    const m = menu[i] as [string, string];
    p.icon(18, y + 1, 16);
    p.put(p.t(m[0], m[1]) + (i === active && r.chance(0.3) ? ' ›' : ''), 44, y, mf, 'text', { maxW: sw - 52 });
    y += r.pick([34, 38, 40]);
  }
  // 側欄底部：登入的員工
  const sy = p.H - 70;
  p.icon(14, sy + 2, 24);
  const who = r.int(0, 3);
  if (who === 0) p.put(staffName(r, p.lang === 'en'), 46, sy, 13, 'pii_value', { maxW: sw - 52 });
  else if (who === 1) p.sent([V(staffName(r, p.lang === 'en'), 'pii_value'), T(p.tc('（櫃台）', ' · Desk'))], 46, sy, 13, sw - 52);
  else if (who === 2) p.put(username(r), 46, sy, 13, 'account', { maxW: sw - 52 });
  else p.put(p.t('值班帳號', 'Shift account'), 46, sy, 13, 'text', { maxW: sw - 52 });
  p.put(p.t(r.pick(['櫃台人員', '總幹事', '保全', '大夜班', '主任']), r.pick(['Front desk', 'Manager', 'Guard', 'Night shift', 'Supervisor'])), 46, sy + 22, 12, 'text', { maxW: sw - 52 });
  if (r.chance(0.4)) p.put(r.pick(['v4.12.0', 'v3.8.2', 'Build 2026.12', 'v2.0.31']), 16, p.H - 22, 11, 'text');

  // 頂列
  const x0 = sw + 24;
  p.put(title, x0, 22, r.pick([18, 20]), 'text', { maxW: Math.round((p.W - x0) * 0.5) });
  const rx = p.W - 24;
  let cur = rx;
  if (r.chance(0.7)) {
    const b = p.putR(`${pad2(12)}/${pad2(r.int(1, 28))} ${hhmm(r, 7, 23)}`, cur, 24, 12, 'text');
    if (b) cur = b.rect.x - 16;
  }
  if (r.chance(0.6)) {
    p.icon(cur - 20, 22, 18);
    cur -= 36;
  }
  if (r.chance(0.5) && cur - x0 > 600) {
    const hotel = menu === MENU_HOTEL;
    const ph = hotel
      ? p.t(r.pick(['搜尋旅客、房號、訂房編號…', '搜尋姓名、電話…', '快速搜尋']), r.pick(['Search guests, rooms…', 'Search…', 'Find booking #']))
      : p.t(r.pick(['搜尋住戶、戶號、車牌…', '搜尋姓名、電話…', '快速搜尋']), r.pick(['Search residents, units…', 'Search…', 'Find plate or unit']));
    p.putR(ph, cur - 12, 24, 13, 'placeholder');
  }
  return { x: x0, y: 70, w: p.W - x0 - 24, h: p.H - 70 - 12 };
}

/** 手機外框。回傳內容區。 */
export function phoneShell(p: Page, title: string, tabs: string[] | null): Area {
  const r = p.r;
  p.put(`${r.int(7, 23)}:${pad2(r.int(0, 59))}`, 24, 14, 14, 'text');
  p.putR(`${r.int(12, 99)}%`, p.W - 20, 14, 12, 'text');
  p.icon(p.W - 80, 15, 14);
  p.icon(16, 58, 20);
  p.put(title, 48, 56, 17, 'text', { maxW: p.W - 100 });
  if (r.chance(0.5)) p.icon(p.W - 40, 57, 22);
  let bottom = p.H - 24;
  if (tabs) {
    const n = tabs.length;
    const tw = p.W / n;
    const ty = p.H - 62;
    tabs.forEach((t, i) => {
      p.icon(i * tw + tw / 2 - 11, ty, 22);
      const w = Math.min(t.length * 10, tw - 4);
      p.put(t, i * tw + tw / 2 - w / 2, ty + 28, 10, 'text', { maxW: tw - 4 });
    });
    bottom = ty - 10;
  }
  return { x: 16, y: 96, w: p.W - 32, h: bottom - 96 };
}

/** 平板頂列。回傳內容區。 */
export function tabletBar(p: Page, brand: string, title: string): Area {
  const r = p.r;
  p.put(`${r.int(7, 23)}:${pad2(r.int(0, 59))}`, 20, 8, 12, 'text');
  p.putR(`${r.int(12, 99)}%`, p.W - 16, 8, 11, 'text');
  p.icon(20, 36, 28);
  p.put(brand, 58, 40, 15, 'text', { maxW: 260 });
  p.put(title, Math.round(p.W / 2 - 80), 40, 17, 'text', { maxW: 300 });
  if (r.chance(0.6)) {
    const who = r.int(0, 2);
    if (who === 0) p.putR(staffName(r, p.lang === 'en'), p.W - 20, 42, 13, 'pii_value');
    else if (who === 1) p.putR(empId(r), p.W - 20, 42, 13, 'account');
    else p.putR(p.t('櫃台 2 號機', 'Desk iPad 2'), p.W - 20, 42, 13, 'text');
  }
  return { x: 20, y: 84, w: p.W - 40, h: p.H - 84 - 16 };
}
