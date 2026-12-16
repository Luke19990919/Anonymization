/** 共用外框：桌面版頂列與側欄、手機狀態列與標題列。 */
import { textWidth } from '../fake.js';
import { Page } from './kit.js';
import { AGENCIES, AGENCIES_EN, BRANCHES, BRANCHES_EN, staffName, staffUser, empNo, hm } from './data.js';

export type Area = { x: number; y: number; w: number; bottom: number };

/** 桌面／平板頂列；回傳內容區。nav=true 時加左側選單。 */
export function deskChrome(p: Page, title: string, opts: { nav?: boolean; navItems?: string[] } = {}): Area {
  const r = p.r;
  const f = p.font;
  const y = 12;
  p.icon(14, y - 1, 22);
  const agency = p.zh ? r.pick(AGENCIES) : r.pick(AGENCIES_EN);
  const ab = p.t(agency, 44, y, f + 1, 'text', { maxW: p.W * 0.22 });
  const tx = (ab ? ab.rect.x + ab.rect.w : 44) + 20;
  p.t(title, tx, y, f + 1, 'text', { maxW: p.W * 0.5 - tx });
  // 右側：分公司、登入者姓名、帳號或員工編號
  let rx = p.W - 14;
  if (p.icon(rx - 24, y - 2, 24)) rx -= 34;
  const who = r.int(0, 2);
  if (who !== 2) {
    const id = who === 0 ? staffUser(r) : empNo(r);
    const b = p.rt(id, rx, y + 1, f - 1, 'account');
    if (b) rx = b.rect.x - 10;
  }
  const nb = p.rt(staffName(r, p.zh), rx, y, f, 'pii_value');
  if (nb) rx = nb.rect.x - 14;
  if (rx - textWidth('台中分公司', f) > p.W * 0.52) {
    const bb = p.rt(p.zh ? r.pick(BRANCHES) : r.pick(BRANCHES_EN), rx, y, f - 1, 'text');
    if (bb) rx = bb.rect.x - 12;
  }
  if (rx - 30 > p.W * 0.52) p.icon(rx - 22, y - 1, 20);
  let x = 16;
  const top = y + Math.round(f * 1.2) + 22;
  const navOn = opts.nav ?? (p.W >= 1200 && r.chance(0.6));
  if (navOn) {
    const items = opts.navItems ?? (p.zh
      ? ['首頁', '團控', '訂單', '旅客', '開票', '簽證', '財務', '供應商', '報表', '設定']
      : ['Home', 'Tours', 'Bookings', 'Travellers', 'Ticketing', 'Visa', 'Finance', 'Suppliers', 'Reports', 'Settings']);
    let ny = top + 6;
    for (const it of items) {
      p.icon(16, ny + 1, 16);
      p.t(it, 40, ny, f, 'text', { maxW: 150 });
      ny += Math.round(f * 1.2) + 16;
    }
    x = 200;
  }
  return { x, y: top, w: p.W - x - 16, bottom: p.H - 8 };
}

/** 手機狀態列＋標題列；回傳內容區。 */
export function phoneChrome(p: Page, title: string, opts: { back?: boolean } = {}): Area {
  const r = p.r;
  p.t(`${r.int(7, 22)}:${String(r.int(0, 59)).padStart(2, '0')}`, 26, 12, 14, 'text');
  p.icon(p.W - 92, 13, 16, 12);
  p.t(r.pick(['5G', '4G', 'LTE']), p.W - 72, 12, 12, 'text');
  p.t(`${r.int(12, 99)}%`, p.W - 46, 12, 12, 'text');
  const y = 50;
  let x = 16;
  if (opts.back ?? true) {
    p.icon(14, y, 20);
    x = 44;
  }
  p.t(title, x, y, p.font + 2, 'text', { maxW: p.W - x - 56 });
  p.icon(p.W - 40, y, 22);
  return { x: 16, y: y + 44, w: p.W - 32, bottom: p.H - 8 };
}

/** 手機底部分頁列；回傳新的 bottom。 */
export function phoneTabs(p: Page, items: string[]): number {
  const n = items.length;
  const cw = p.W / n;
  const y = p.H - 30;
  items.forEach((it, i) => {
    const cx = cw * i + cw / 2;
    p.icon(cx - 11, y - 28, 22);
    p.t(it, cx - textWidth(it, 11) / 2, y, 11, 'text', { maxW: cw - 4 });
  });
  return y - 36;
}

export function clock(p: Page): string {
  return hm(p.r);
}
