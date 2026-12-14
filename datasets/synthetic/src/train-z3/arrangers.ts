/**
 * train-z3 arrangers: procedural, non-grid placement of content blocks on a canvas with layers
 * (windows, modals, stickies, popovers, sheets occlude what is below them).
 */
import { textWidth } from '../fake.js';
import type { Rng } from '../fake.js';
import type { Rect, Truth, TruthKind } from '../schema.js';
import { BB, T, bubble, chatSegs, docSegs, fit, form, fragmentable, inKind, lab, makeBlock, nonPiiValue, pickName, placeholderFor, slotAt, sticky, toast } from './blocks.js';
import type { Block, Item, Seg } from './blocks.js';
import { Env, V, formValue, fs, sample } from './lexicon.js';
import type { Lang, WordKey } from './lexicon.js';

export type Placed = Item & { layer: number; clip: Rect };

export class Canvas {
  items: Placed[] = [];
  icons: Array<{ r: Rect; layer: number; clip: Rect }> = [];
  occ: Array<{ r: Rect; layer: number }> = [];
  types: string[] = [];
  piiPlaced = false;
  constructor(readonly W: number, readonly H: number) {}
  get frame(): Rect {
    return { x: 0, y: 0, w: this.W, h: this.H };
  }
  place(b: Block, x: number, y: number, layer = 0, clip?: Rect): void {
    const c = clip ?? this.frame;
    x = Math.round(x);
    y = Math.round(y);
    for (const it of b.items) this.items.push({ ...it, x: it.x + x, y: it.y + y, layer, clip: c });
    for (const ic of b.icons) this.icons.push({ r: { x: ic.x + x, y: ic.y + y, w: ic.w, h: ic.h }, layer, clip: c });
    this.types.push(b.type);
  }
  text(t: string, x: number, y: number, f: number, kind: TruthKind, layer = 0, o: { ex?: Partial<Truth>; alt?: TruthKind; src?: string; clip?: Rect; maxX?: number; glued?: boolean } = {}): number {
    const ft = o.maxX !== undefined ? fit(t, f, o.maxX - x) : t;
    if (ft === null) return -1;
    const it: Placed = { text: ft, x: Math.round(x), y: Math.round(y), f, kind, layer, clip: o.clip ?? this.frame };
    if (o.ex) it.extra = { ...o.ex };
    if (ft !== t && fragmentable(kind)) it.extra = { ...it.extra, fragment: true };
    if (o.alt) it.alt = o.alt;
    if (o.src) it.src = o.src;
    if (o.glued) it.glued = true;
    this.items.push(it);
    return textWidth(ft, f);
  }
  icon(x: number, y: number, s: number, layer = 0, clip?: Rect): void {
    this.icons.push({ r: { x: Math.round(x), y: Math.round(y), w: s, h: s }, layer, clip: clip ?? this.frame });
  }
  occlude(r: Rect, layer: number): void {
    this.occ.push({ r: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) }, layer });
  }
}

export type Dev = 'desk' | 'tab' | 'phone';
export type Ctx = { e: Env; r: Rng; W: number; H: number; cv: Canvas; f: number; budget: number; dev: Dev };
export type Arranger = { name: string; devs: Dev[]; weight: number; piiP: number; scroll?: boolean; run: (a: Ctx) => void };

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
function fv(a: Ctx, lo = 0.85, hi = 1.15): number {
  return fs(a.f * (lo + a.r.next() * (hi - lo)));
}
function left(a: Ctx): boolean {
  return a.cv.items.length < a.budget;
}
function nextBlock(a: Ctx, maxW: number, pool?: readonly string[], f?: number): Block {
  let name = pickName(a.r, pool);
  if (a.e.piiForm && !a.cv.piiPlaced) name = 'form';
  if (name === 'form' && a.e.piiForm) a.cv.piiPlaced = true;
  return makeBlock(a.e, name, maxW, f ?? fv(a));
}
function rectsHit(a: Rect, b: Rect, m = 0): boolean {
  return a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m;
}
const NAV: readonly [readonly string[], readonly string[]] = [
  ['首頁', '探索', '訊息', '通知', '報表', '設定', '說明', '方案'],
  ['Home', 'Explore', 'Messages', 'Alerts', 'Reports', 'Settings', 'Help', 'Pricing'],
];

function statusBar(a: Ctx, layer = 0): number {
  const f = fs(Math.min(a.f, 16) * 0.85);
  const h = Math.round(f * 2.2);
  const y = Math.round((h - f * 1.2) / 2);
  const t = `${a.r.int(6, 23)}:${String(a.r.int(0, 59)).padStart(2, '0')}`;
  a.cv.text(t, 16, y, f, 'text', layer);
  const bat = `${a.r.int(5, 100)}%`;
  a.cv.text(bat, a.W - 16 - textWidth(bat, f), y, f, 'text', layer);
  return h;
}

function header(a: Ctx, x: number, y: number, w: number, layer = 0, clip?: Rect): number {
  const e = a.e;
  const r = a.r;
  const l = e.lang();
  const f = fv(a);
  const b = new BB(e, 'header', w, f, Math.round(f * 0.6));
  const is = Math.round(f * 1.4);
  let x0 = b.pad;
  if (r.chance(0.6)) {
    b.icon(b.pad, b.pad, is);
    x0 += is + 8;
  }
  const segs: Seg[] = [{ t: e.app(l), k: 'text', f: fs(f * 1.15) }, ...sample(r, l === 'zh' ? NAV[0] : NAV[1], r.int(0, w > 700 ? 5 : 1)).map((t) => T(t))];
  const u = r.int(0, 3);
  if (u === 0) segs.push({ t: e.name(l), k: 'pii_value' });
  else if (u === 1) segs.push({ t: e.email(), k: 'email' });
  else if (u === 2) segs.push({ t: l === 'zh' ? `${e.firstName(l)}，您好` : `Hi, ${e.firstName(l)}`, k: 'pii_value', ex: { inline: true } });
  else segs.push(T(e.t(['登出', '說明', '登入'], ['Sign out', 'Help', 'Log in'], l)));
  b.row(segs, { x: x0, justify: true });
  const blk = b.done(w);
  a.cv.place(blk, x, y, layer, clip);
  return blk.h;
}

function stack(a: Ctx, x: number, y: number, w: number, yMax: number, layer: number, clip?: Rect, pool?: readonly string[], gap?: number): number {
  const g = gap ?? a.r.int(6, 24);
  while (y < yMax && left(a)) {
    const b = nextBlock(a, w, pool);
    const jx = a.r.chance(0.3) ? a.r.int(0, Math.max(0, w - b.w)) : 0;
    a.cv.place(b, x + jx, y, layer, clip);
    y += b.h + g;
  }
  return y;
}

function masonryIn(a: Ctx, rg: Rect, layer: number, clip?: Rect, pool?: readonly string[]): void {
  const r = a.r;
  const g = r.int(8, 28);
  const cw0 = Math.min(rg.w, r.int(190, 440));
  const n = Math.max(1, Math.floor((rg.w + g) / (cw0 + g)));
  const cw = Math.floor((rg.w - g * (n - 1)) / n);
  const ys = Array.from({ length: n }, () => rg.y + (r.chance(0.5) ? r.int(0, g * 2) : 0));
  while (left(a)) {
    let ci = 0;
    for (let i = 1; i < n; i++) if ((ys[i] as number) < (ys[ci] as number)) ci = i;
    const y = ys[ci] as number;
    if (y >= rg.y + rg.h) break;
    const b = nextBlock(a, cw, pool);
    a.cv.place(b, rg.x + ci * (cw + g), y, layer, clip);
    ys[ci] = y + b.h + g;
  }
}

function flow(a: Ctx, rg: Rect, layer: number, clip?: Rect, pool?: readonly string[]): void {
  const r = a.r;
  const g = r.int(8, 28);
  let x = rg.x;
  let y = rg.y;
  let rowH = 0;
  while (y < rg.y + rg.h && left(a)) {
    const mw = Math.max(120, Math.min(rg.w, Math.round(rg.w * (0.22 + r.next() * 0.45))));
    const b = nextBlock(a, mw, pool);
    if (x > rg.x && x + b.w > rg.x + rg.w) {
      x = rg.x;
      y += rowH + g;
      rowH = 0;
      if (y >= rg.y + rg.h) break;
    }
    const jy = r.chance(0.35) ? r.int(0, g * 2) : 0;
    a.cv.place(b, x, y + jy, layer, clip);
    x += b.w + g + (r.chance(0.3) ? r.int(0, 40) : 0);
    rowH = Math.max(rowH, b.h + jy);
  }
}

function fillRegion(a: Ctx, rg: Rect, layer: number, clip?: Rect, pool?: readonly string[]): void {
  if (rg.w < 80 || rg.h < 20) return;
  const m = a.r.int(0, 3);
  if (m === 0 || rg.w < 420) stack(a, rg.x, rg.y, rg.w, rg.y + rg.h, layer, clip, pool);
  else if (m === 1) masonryIn(a, rg, layer, clip, pool);
  else flow(a, rg, layer, clip, pool);
}

/** a free-standing panel (dialog / popover / sheet / window) with an occluder on its own layer. */
function panel(a: Ctx, rect: Rect, layer: number, title: string | null, body: Block | null, o: { close?: boolean; f?: number } = {}): number {
  const f = o.f ?? fv(a);
  a.cv.occlude(rect, layer);
  let y = rect.y + Math.round(f * 0.6);
  if (title !== null) {
    const tf = fs(f * 1.15);
    a.cv.text(title, rect.x + 14, y, tf, 'text', layer, { clip: rect, maxX: rect.x + rect.w - 14 - (o.close ? tf * 2 : 0) });
    if (o.close) a.cv.text('×', rect.x + rect.w - 14 - textWidth('×', tf), y, tf, 'text', layer, { clip: rect });
    y += Math.round(tf * 1.2) + Math.round(f * 0.5);
  }
  if (body) a.cv.place(body, rect.x + 2, y, layer, rect);
  return y + (body ? body.h : 0);
}

// ---------------------------------------------------------------------------
// arrangers
// ---------------------------------------------------------------------------
const masonry: Arranger = {
  name: 'masonry', devs: ['desk', 'tab', 'phone'], weight: 1.3, piiP: 0.06,
  run(a) {
    let y = a.dev === 'phone' ? statusBar(a) : 0;
    if (a.r.chance(0.6)) y += header(a, 0, y, a.W);
    const m = a.r.int(0, 24);
    masonryIn(a, { x: m, y: y + m, w: a.W - 2 * m, h: a.H - y - m }, 0);
  },
};

const misaligned: Arranger = {
  name: 'misaligned', devs: ['desk', 'tab'], weight: 1, piiP: 0.06,
  run(a) {
    const r = a.r;
    let y = r.chance(0.5) ? header(a, 0, 0, a.W) : 0;
    const n = r.int(2, a.W > 1600 ? 5 : 3);
    const ws = Array.from({ length: n }, () => 0.6 + r.next());
    const tot = ws.reduce((s, v) => s + v, 0);
    const g = r.int(10, 40);
    let x = r.int(0, 30);
    const avail = a.W - x - g * n;
    y += r.int(0, 20);
    for (let i = 0; i < n; i++) {
      const cw = Math.floor(((ws[i] as number) / tot) * avail);
      stack(a, x + r.int(0, 12), y + r.int(0, Math.round(a.H * 0.18)), cw - 12, a.H, 0, undefined, undefined, r.int(4, 48));
      x += cw + g;
    }
  },
};

const TL_POOL = ['timeline', 'timeline', 'timeline', 'timeline', 'comment', 'toast', 'receipt', 'para', 'slot'];
const timeline: Arranger = {
  name: 'timeline', devs: ['desk', 'tab', 'phone'], weight: 1, piiP: 0,
  run(a) {
    const r = a.r;
    const e = a.e;
    let y0 = a.dev === 'phone' ? statusBar(a) : 0;
    if (r.chance(0.5)) y0 += header(a, 0, y0, a.W);
    const two = a.W > 900 && r.chance(0.6);
    const axis = two ? Math.round(a.W * (0.4 + r.next() * 0.2)) : Math.round(a.W * (0.18 + r.next() * 0.12));
    const m = 12;
    let yL = y0 + 10;
    let yR = y0 + 10 + (two ? r.int(20, 90) : 0);
    while (left(a) && Math.min(two ? yL : yR, yR) < a.H) {
      const side = two ? (yL <= yR ? 'L' : 'R') : 'R';
      const maxW = side === 'L' ? axis - 20 - m : a.W - axis - 20 - m;
      const b = nextBlock(a, Math.min(maxW, r.int(240, 560)), TL_POOL);
      const y = side === 'L' ? yL : yR;
      const x = side === 'L' ? axis - 20 - b.w : axis + 20;
      a.cv.place(b, x, y, 0);
      if (!two) {
        const l = e.lang();
        a.cv.text(r.chance(0.5) ? e.date(l) : e.time(l), m, y + 8, fs(a.f * 0.8), 'text', 0, { maxX: axis - 12 });
      }
      const g = r.int(8, 40);
      if (side === 'L') yL += b.h + g;
      else yR += b.h + g;
    }
  },
};

function chatPane(a: Ctx, rg: Rect, layer: number): void {
  const r = a.r;
  const e = a.e;
  const l = e.lang();
  const f = fv(a, 0.9, 1.1);
  const group = r.chance(0.35);
  // conversation header
  const hb = new BB(e, 'chathead', rg.w, f);
  if (group) hb.row([{ t: e.t(['家族群組', '專案小組', '同學會', '週末登山'], ['Family', 'Project squad', 'Class of 2015', 'Hiking crew'], l), k: 'text', f: fs(f * 1.15) }, { t: l === 'zh' ? `${r.int(3, 40)} 位成員` : `${r.int(3, 40)} members`, k: 'text', f: fs(f * 0.8) }]);
  else hb.row([{ t: e.name(l), k: 'pii_value', f: fs(f * 1.15) }, { t: e.t(['上線中', '5 分鐘前上線', '輸入中…'], ['Active now', 'Active 5m ago', 'typing…'], l), k: 'text', f: fs(f * 0.8) }]);
  const head = hb.done(rg.w);
  a.cv.place(head, rg.x, rg.y, layer, rg);
  // composer
  const cf = fs(f * 0.95);
  const ch = Math.round(cf * 2.6);
  const cy = rg.y + rg.h - ch + Math.round((ch - cf * 1.2) / 2);
  if (r.chance(0.6)) a.cv.text(e.t(['輸入訊息…', '傳送訊息', 'Aa'], ['Message…', 'Type a message', 'Aa'], l), rg.x + 16, cy, cf, 'placeholder', layer, { clip: rg });
  else {
    const ik = inKind(e, 'text');
    const segs = chatSegs(e, l);
    const s = segs.find((x) => x.k !== 'text' && x.k !== 'other_amount');
    const text = segs.map((x) => x.t).join('');
    const o: { ex?: Partial<Truth>; alt?: TruthKind; clip: Rect; maxX: number } = { clip: rg, maxX: rg.x + rg.w - 16 };
    let k = ik.k;
    if (s) {
      k = s.k;
      if (text !== s.t) o.ex = { inline: true };
    } else if (ik.alt) o.alt = ik.alt;
    a.cv.text(text, rg.x + 16, cy, cf, k, layer, o);
  }
  // bubbles, bottom-anchored
  const top = rg.y + head.h;
  const bottom = rg.y + rg.h - ch - 6;
  const paneH = bottom - top;
  const bw = Math.round(rg.w * (0.55 + r.next() * 0.25));
  const list: Array<{ b: Block; out: boolean; sep: string | null }> = [];
  let tot = 0;
  let count = 0;
  const sendersZ = [e.name(l), e.name(l), e.name(l)];
  while (tot < paneH + r.int(0, Math.round(f * 6)) && count < a.budget - a.cv.items.length - 4) {
    const out = r.chance(0.45);
    const sender = group && !out ? r.pick(sendersZ) : null;
    const b = bubble(e, bw, f, e.mode === 'mix' ? e.lang() : l, sender, 'pii_value', out);
    const sep = r.chance(0.08) ? e.t(['今天', '昨天', '星期二'], ['Today', 'Yesterday', 'Tuesday'], l) : null;
    list.push({ b, out, sep });
    tot += b.h + r.int(4, 12) + (sep ? Math.round(f * 2) : 0);
    count += b.items.length + 1;
  }
  let y = bottom - tot;
  const clip: Rect = { x: rg.x, y: top, w: rg.w, h: bottom - top };
  const avatar = group ? Math.round(f * 2.2) : 0;
  for (const it of list) {
    if (it.sep) {
      const sf = fs(f * 0.75);
      a.cv.text(it.sep, rg.x + Math.round((rg.w - textWidth(it.sep, sf)) / 2), y, sf, 'text', layer, { clip });
      y += Math.round(f * 2);
    }
    const x = it.out ? rg.x + rg.w - 12 - it.b.w : rg.x + 12 + (it.out ? 0 : avatar);
    a.cv.place(it.b, x, y, layer, clip);
    y += it.b.h + r.int(4, 12);
  }
}

const chat: Arranger = {
  name: 'chat', devs: ['desk', 'tab', 'phone'], weight: 1.2, piiP: 0,
  run(a) {
    const r = a.r;
    const e = a.e;
    const top = a.dev === 'phone' ? statusBar(a) : 0;
    let x0 = 0;
    if (a.dev !== 'phone' && r.chance(0.75)) {
      const lw = Math.round(Math.max(220, Math.min(380, a.W * (0.22 + r.next() * 0.1))));
      const clip: Rect = { x: 0, y: top, w: lw, h: a.H - top };
      let y = top + 8;
      const f = fv(a, 0.8, 1);
      while (y < a.H && left(a)) {
        const l = e.lang();
        const b = new BB(e, 'chatlist', lw, f, 10);
        const grp = r.chance(0.2);
        b.row([grp ? T(e.t(['專案小組', '家族群組', '讀書會'], ['Project squad', 'Family', 'Book club'], l)) : { t: e.name(l), k: 'pii_value' }, { t: e.time(l), k: 'text', f: fs(f * 0.75) }], { justify: true });
        b.para(chatSegs(e, l), { f: fs(f * 0.85), maxLines: 1 });
        const blk = b.done(lw);
        a.cv.place(blk, 0, y, 0, clip);
        y += blk.h + 2;
      }
      x0 = lw + 1;
    }
    chatPane(a, { x: x0, y: top, w: a.W - x0, h: a.H - top }, 0);
  },
};

const MODAL_BODIES = ['transfer', 'twofa', 'profile', 'login', 'kv', 'paycode', 'receipt', 'form', 'contact', 'rx', 'para'];
const modal: Arranger = {
  name: 'modal', devs: ['desk', 'tab', 'phone'], weight: 1.2, piiP: 0.35,
  run(a) {
    const r = a.r;
    const e = a.e;
    const l = e.lang();
    const pii = e.piiForm;
    a.cv.piiPlaced = true; // the PII form (if any) goes into the dialog
    let y = a.dev === 'phone' ? statusBar(a) : 0;
    if (r.chance(0.6)) y += header(a, 0, y, a.W);
    fillRegion(a, { x: 12, y: y + 8, w: a.W - 24, h: a.H - y - 8 }, 0);
    const dw = Math.round(Math.max(Math.min(a.W - 20, 280), Math.min(a.W - 20, a.W * (0.3 + r.next() * 0.3))));
    const name = pii ? 'form' : r.pick(MODAL_BODIES);
    const f = fv(a);
    const body = name === 'form' ? form(e, dw - 4, f, pii) : makeBlock(e, name, dw - 4, f);
    const title = r.chance(0.5) ? e.t(['確認資料', '詳細資訊', '請完成以下步驟', '提示'], ['Confirm details', 'Details', 'One more step', 'Notice'], l) : null;
    const dh = Math.min(a.H - 8, body.h + (title ? Math.round(f * 2.6) : 0) + Math.round(f * 1.2));
    const dx = Math.round(Math.max(0, Math.min(a.W - dw, (a.W - dw) / 2 + r.int(-60, 60))));
    const dy = Math.round(Math.max(0, Math.min(a.H - dh, (a.H - dh) / 2 + r.int(-80, 40))));
    panel(a, { x: dx, y: dy, w: dw, h: dh }, 1, title, body, { close: true, f });
    if (r.chance(0.15)) {
      const cw = Math.min(a.W - 20, Math.round(f * 20));
      const cb = new BB(e, 'confirm', cw, f);
      cb.para([T(e.t(['確定要送出嗎？送出後無法修改。', '確定刪除此聯絡人？', '尚未儲存的變更將會遺失。'], ['Submit now? You cannot edit afterwards.', 'Delete this contact?', 'Unsaved changes will be lost.'], l))]);
      cb.row(sample(r, l === 'zh' ? ['確定', '取消'] : ['OK', 'Cancel'], 2).map((t) => T(t)));
      const blk = cb.done(cw);
      const cx = Math.round((a.W - cw) / 2);
      const cyy = Math.round(Math.max(0, (a.H - blk.h) / 2));
      panel(a, { x: cx, y: cyy, w: cw, h: blk.h + 4 }, 2, null, blk);
    }
  },
};

const WIN_POOLS: string[][] = [
  ['mailrow'], ['table', 'kv'], ['para', 'para', 'chart'], ['profile', 'kv', 'contact'], ['account', 'stat', 'chart', 'transfer'],
  ['kanban'], ['comment'], ['rx', 'kv', 'timeline'], ['receipt', 'paycode', 'account'],
];
const windows: Arranger = {
  name: 'windows', devs: ['desk'], weight: 1.3, piiP: 0.1,
  run(a) {
    const r = a.r;
    const e = a.e;
    const l = e.lang();
    const f = fs(Math.min(a.f, 18));
    // menubar
    const mf = fs(f * 0.85);
    const mh = Math.round(mf * 1.9);
    let x = 12;
    for (const t of [e.app(l), ...sample(r, l === 'zh' ? ['檔案', '編輯', '顯示', '視窗', '說明'] : ['File', 'Edit', 'View', 'Window', 'Help'], r.int(2, 5))]) x += a.cv.text(t, x, Math.round(mf * 0.35), mf, 'text', 0) + 18;
    const clock = l === 'zh' ? `${r.pick(['週一', '週二', '週三', '週四', '週五'])} ${r.pick(['上午', '下午'])}${r.int(1, 12)}:${String(r.int(0, 59)).padStart(2, '0')}` : `${r.pick(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])} ${r.int(1, 12)}:${String(r.int(0, 59)).padStart(2, '0')} ${r.pick(['AM', 'PM'])}`;
    a.cv.text(clock, a.W - 12 - textWidth(clock, mf), Math.round(mf * 0.35), mf, 'text', 0);
    // dock
    const ds = Math.round(Math.max(28, Math.min(64, a.H * 0.045)));
    const dn = r.int(5, 14);
    const dx0 = Math.round((a.W - dn * (ds + 10)) / 2);
    const dy = a.H - ds - 8;
    for (let i = 0; i < dn; i++) a.cv.icon(dx0 + i * (ds + 10), dy, ds, 0);
    // desktop files
    if (r.chance(0.5)) {
      for (let i = 0; i < r.int(1, 6); i++) {
        const fy = mh + 20 + i * Math.round(f * 5);
        a.cv.icon(a.W - 90, fy, Math.round(f * 2.2), 0);
        a.cv.text(e.t(['報價單.pdf', '會議紀錄.docx', '截圖 2026-12-01.png', '預算表.xlsx', '合約草稿.pdf'], ['quote.pdf', 'notes.docx', 'Screenshot 2026-12-01.png', 'budget.xlsx', 'draft-contract.pdf'], l), a.W - 200, fy + Math.round(f * 2.4), fs(f * 0.7), 'text', 0, { maxX: a.W - 4 });
      }
    }
    const n = r.int(2, 4);
    for (let i = 0; i < n; i++) {
      const ww = Math.round(a.W * (0.3 + r.next() * 0.4));
      const wh = Math.round((a.H - mh - ds - 16) * (0.4 + r.next() * 0.55));
      const wx = r.int(0, a.W - ww);
      const wy = r.int(mh, Math.max(mh, a.H - ds - 16 - wh));
      const layer = i + 1;
      const rect: Rect = { x: wx, y: wy, w: ww, h: wh };
      a.cv.occlude(rect, layer);
      const tf = fs(f * 0.85);
      const th = Math.round(tf * 2);
      const is = Math.round(tf * 1.2);
      a.cv.icon(wx + 70, wy + Math.round((th - is) / 2), is, layer, rect);
      const title = `${e.app(l)} — ${e.t(['收件匣', '帳戶總覽', '客戶資料', '未命名文件', '報表', '對話'], ['Inbox', 'Accounts', 'Customer record', 'Untitled', 'Report', 'Chat'], l)}`;
      a.cv.text(title, wx + 70 + is + 8, wy + Math.round((th - tf * 1.2) / 2), tf, 'text', layer, { clip: rect, maxX: wx + ww - 10 });
      const content: Rect = { x: wx + 1, y: wy + th, w: ww - 2, h: wh - th - 1 };
      if (r.chance(0.2) && ww > 320) chatPane(a, content, layer);
      else fillRegion(a, { x: content.x + 8, y: content.y + 6, w: content.w - 16, h: content.h - 6 }, layer, content, r.chance(0.7) ? r.pick(WIN_POOLS) : undefined);
    }
  },
};

const LIST_POOLS: string[][] = [['mailrow'], ['contact'], ['kanban'], ['toast'], ['comment'], ['timeline']];
const DETAIL_POOL = ['profile', 'kv', 'table', 'para', 'transfer', 'rx', 'receipt', 'form', 'account', 'chart'];
const split: Arranger = {
  name: 'split', devs: ['desk', 'tab'], weight: 1, piiP: 0.1,
  run(a) {
    const r = a.r;
    const y0 = r.chance(0.5) ? header(a, 0, 0, a.W) : 0;
    const n = a.W > 1200 && r.chance(0.35) ? 3 : 2;
    const ws = n === 2 ? [0.25 + r.next() * 0.35] : [0.15 + r.next() * 0.1, 0.25 + r.next() * 0.15];
    let x = 0;
    for (let i = 0; i < n; i++) {
      const w = i < n - 1 ? Math.round(a.W * (ws[i] as number)) : a.W - x;
      const pane: Rect = { x, y: y0, w: w - 1, h: a.H - y0 };
      if (i < n - 1) {
        const off = r.chance(0.4) ? -r.int(4, Math.round(a.f * 3)) : 6;
        stack(a, x + 6, y0 + off, w - 13, a.H, 0, pane, i === 0 && n === 3 ? ['nav'] : r.pick(LIST_POOLS), r.int(2, 10));
      } else stack(a, x + 14, y0 + 10, w - 28, a.H, 0, pane, DETAIL_POOL);
      x += w;
    }
  },
};

const sidebar: Arranger = {
  name: 'sidebar', devs: ['desk', 'tab'], weight: 1.1, piiP: 0.12,
  run(a) {
    const r = a.r;
    const e = a.e;
    const sw = Math.round(Math.max(150, Math.min(320, a.W * (0.13 + r.next() * 0.1))));
    const sb: Rect = { x: 0, y: 0, w: sw, h: a.H };
    let y = 10;
    const app = a.cv.text(e.app(), 14, y, fs(a.f * 1.1), 'text', 0, { maxX: sw - 8, clip: sb });
    if (app > 0) y += Math.round(a.f * 2.2);
    const nav = makeBlock(e, 'nav', sw - 4, fv(a, 0.85, 1));
    a.cv.place(nav, 2, y, 0, sb);
    const cb = makeBlock(e, 'contact', sw - 4, fs(a.f * 0.85));
    if (y + nav.h + cb.h < a.H) a.cv.place(cb, 2, a.H - cb.h - 6, 0, sb);
    const cx = sw + 16;
    let cy = 8;
    if (r.chance(0.6)) {
      const bc = makeBlock(e, 'breadcrumb', a.W - cx - 16, fv(a, 0.8, 0.95));
      a.cv.place(bc, cx, cy, 0);
      cy += bc.h + 4;
    }
    if (r.chance(0.5)) {
      const tb = makeBlock(e, 'toolbar', a.W - cx - 16, fv(a, 0.85, 1));
      a.cv.place(tb, cx, cy, 0);
      cy += tb.h + 8;
    }
    fillRegion(a, { x: cx, y: cy, w: a.W - cx - 16, h: a.H - cy }, 0);
  },
};

const stickies: Arranger = {
  name: 'stickies', devs: ['desk', 'tab', 'phone'], weight: 0.9, piiP: 0,
  run(a) {
    const r = a.r;
    const e = a.e;
    const l = e.lang();
    let y = a.dev === 'phone' ? statusBar(a) : 0;
    const tf = fs(a.f * 1.3);
    a.cv.text(e.t(['我的便利貼', '待辦白板', '靈感牆', '本週事項'], ['My stickies', 'Todo board', 'Idea wall', 'This week'], l), 16, y + 8, tf, 'text', 0);
    y += Math.round(tf * 2);
    const n = Math.min(60, r.int(3, Math.max(4, Math.round(a.budget / 5))));
    for (let i = 0; i < n && left(a); i++) {
      const mw = r.int(130, Math.max(140, Math.min(320, a.W - 20)));
      const f = fv(a, 0.85, 1.2);
      const b = r.chance(0.8) ? sticky(e, mw, f) : makeBlock(e, r.pick(['kanban', 'contact', 'slot']), mw, f);
      const w = Math.max(b.w, Math.round(mw * 0.8));
      const h = b.h + r.int(0, 30);
      const x = r.int(0, Math.max(0, a.W - w));
      const yy = r.int(y, Math.max(y, a.H - Math.round(h * 0.6)));
      const rect: Rect = { x, y: yy, w, h };
      a.cv.occlude(rect, i + 1);
      a.cv.place(b, x, yy, i + 1, rect);
    }
  },
};

const scrolled: Arranger = {
  name: 'scrolled', devs: ['desk', 'tab', 'phone'], weight: 1, piiP: 0, scroll: true,
  run(a) {
    const r = a.r;
    const e = a.e;
    let top = a.dev === 'phone' ? statusBar(a) : 0;
    const sticky = r.chance(0.5);
    if (sticky) top += header(a, 0, top, a.W);
    const clip: Rect = { x: 0, y: top, w: a.W, h: a.H - top };
    const colW = a.dev === 'desk' && r.chance(0.6) ? Math.round(Math.min(a.W - 40, 900)) : a.W - 24;
    const x0 = Math.round((a.W - colW) / 2);
    const f = fv(a);
    let y = (sticky ? top : 0) - r.int(Math.round(f * 0.4), Math.round(f * 2));
    const mode = r.int(0, 2);
    if (mode === 0) {
      // ledger rows built directly: date | memo | amount | running balance
      const l = e.lang();
      const lh = Math.round(f * 1.2);
      const step = lh + r.int(Math.round(f * 0.5), Math.round(f * 1.4));
      const cols = [0, 0.18, 0.62, 0.82].map((p) => x0 + Math.round(colW * p));
      while (y < a.H + step && left(a)) {
        const amt = e.amount(20, 60000, l, true);
        const bal = e.amount(100, 400000, l);
        a.cv.text(e.date(l), cols[0] as number, y, f, 'text', 0, { clip, maxX: (cols[1] as number) - 8 });
        a.cv.text(r.pick(l === 'zh' ? ['麥穗外送', '跨行轉帳', '薪資入帳', 'ATM 提款', '電費代繳', '利息'] : ['Payroll', 'ATM withdrawal', 'Interbank transfer', 'Grocer', 'Utility autopay', 'Interest']), cols[1] as number, y, f, 'text', 0, { clip, maxX: (cols[2] as number) - 8 });
        a.cv.text(amt, cols[2] as number, y, f, 'other_amount', 0, { clip, maxX: (cols[3] as number) - 8 });
        // header row scrolled away: running-balance column has no visible label but is clearly a balance
        a.cv.text(bal, cols[3] as number, y, f, 'balance_unlabeled', 0, { clip, maxX: x0 + colW });
        y += step;
      }
    } else {
      const pool = r.pick(LIST_POOLS.concat([['comment', 'para', 'ad'], ['kv', 'profile']]));
      stack(a, x0, y, colW, a.H + 10, 0, clip, pool, r.int(2, 16));
    }
  },
};

const toasts: Arranger = {
  name: 'toasts', devs: ['desk', 'tab', 'phone'], weight: 1, piiP: 0.05,
  run(a) {
    const r = a.r;
    let y = a.dev === 'phone' ? statusBar(a) : 0;
    if (r.chance(0.5)) y += header(a, 0, y, a.W);
    fillRegion(a, { x: 12, y: y + 8, w: a.W - 24, h: a.H - y - 8 }, 0);
    const n = r.int(1, 5);
    const f = fv(a, 0.85, 1.05);
    const tw = Math.min(a.W - 16, Math.round(f * r.int(20, 28)));
    const pos = a.dev === 'phone' ? 'top' : r.pick(['tr', 'br', 'tr', 'top']);
    const xs = pos === 'top' ? Math.round((a.W - tw) / 2) : a.W - tw - 12;
    const blocks: Block[] = [];
    for (let i = 0; i < n; i++) blocks.push(toast(a.e, tw, f));
    let ty = pos === 'br' ? a.H - 12 - blocks.reduce((s, b) => s + b.h + 8, 0) : y + 8;
    for (const b of blocks) {
      const rect: Rect = { x: xs, y: Math.max(0, ty), w: tw, h: b.h };
      a.cv.occlude(rect, 1);
      a.cv.place(b, xs, Math.max(0, ty), 1, rect);
      ty += b.h + 8;
    }
  },
};

const BENTO_POOL = ['account', 'account', 'stat', 'stat', 'chart', 'table', 'kv', 'toast', 'transfer', 'profile', 'slot', 'paycode', 'ad'];
const bento: Arranger = {
  name: 'bento', devs: ['desk', 'tab'], weight: 1.1, piiP: 0.05,
  run(a) {
    const r = a.r;
    const y0 = r.chance(0.6) ? header(a, 0, 0, a.W) : 0;
    const rects: Rect[] = [{ x: 0, y: y0, w: a.W, h: a.H - y0 }];
    const target = r.int(4, Math.max(5, Math.min(18, Math.round(a.budget / 8))));
    let guard = 0;
    while (rects.length < target && guard++ < 200) {
      rects.sort((p, q) => q.w * q.h - p.w * p.h);
      const big = rects.shift() as Rect;
      const vert = big.w / big.h > 1.2 ? true : big.h / big.w > 1.2 ? false : r.chance(0.5);
      const t = 0.3 + r.next() * 0.4;
      if (vert && big.w > 360) {
        const w1 = Math.round(big.w * t);
        rects.push({ x: big.x, y: big.y, w: w1, h: big.h }, { x: big.x + w1, y: big.y, w: big.w - w1, h: big.h });
      } else if (big.h > 200) {
        const h1 = Math.round(big.h * t);
        rects.push({ x: big.x, y: big.y, w: big.w, h: h1 }, { x: big.x, y: big.y + h1, w: big.w, h: big.h - h1 });
      } else {
        rects.push(big);
        break;
      }
    }
    const g = r.int(6, 16);
    for (const rc of rects) {
      if (!left(a)) break;
      const inner: Rect = { x: rc.x + g, y: rc.y + g, w: rc.w - 2 * g, h: rc.h - 2 * g };
      if (inner.w < 80 || inner.h < 30) continue;
      if (r.chance(0.25)) stack(a, inner.x, inner.y, inner.w, inner.y + inner.h, 0, inner, BENTO_POOL);
      else a.cv.place(nextBlock(a, inner.w, BENTO_POOL), inner.x, inner.y, 0, inner);
    }
  },
};

const FEED_POOL = ['comment', 'comment', 'comment', 'ad', 'para', 'profile', 'toast', 'receipt', 'account', 'contact', 'timeline'];
const feed: Arranger = {
  name: 'feed', devs: ['desk', 'tab', 'phone'], weight: 1, piiP: 0.04,
  run(a) {
    const r = a.r;
    let y = a.dev === 'phone' ? statusBar(a) : 0;
    if (r.chance(0.7)) y += header(a, 0, y, a.W);
    if (a.dev === 'phone') {
      stack(a, 8, y + 6, a.W - 16, a.H, 0, undefined, FEED_POOL, r.int(4, 16));
      return;
    }
    const cw = Math.round(Math.min(720, a.W * (0.4 + r.next() * 0.15)));
    const cx = Math.round(a.W * (0.15 + r.next() * 0.1));
    stack(a, cx, y + 10, cw, a.H, 0, undefined, FEED_POOL, r.int(6, 20));
    const rx = cx + cw + 24;
    if (a.W - rx > 220) stack(a, rx, y + 10 + r.int(0, 60), Math.min(360, a.W - rx - 16), a.H, 0, undefined, ['ad', 'contact', 'stat', 'slot', 'profile'], r.int(10, 24));
    if (cx > 200) stack(a, 12, y + 10, cx - 30, a.H, 0, undefined, ['nav', 'contact'], 12);
  },
};

const kanban: Arranger = {
  name: 'kanban', devs: ['desk', 'tab'], weight: 1, piiP: 0,
  run(a) {
    const r = a.r;
    const e = a.e;
    const l = e.lang();
    const y0 = r.chance(0.7) ? header(a, 0, 0, a.W) : 0;
    const cw = r.int(200, 330);
    const g = r.int(10, 24);
    const n = r.int(3, 7);
    const titles = l === 'zh' ? ['待處理', '進行中', '審核中', '已完成', '封存', '阻塞', '下個版本'] : ['Backlog', 'In progress', 'Review', 'Done', 'Archived', 'Blocked', 'Next'];
    for (let i = 0; i < n && left(a); i++) {
      const x = 12 + i * (cw + g);
      if (x >= a.W - 20) break;
      const hf = fv(a, 0.9, 1.1);
      a.cv.text(`${titles[i] as string} ${r.int(0, 24)}`, x + 6, y0 + 8, hf, 'text', 0);
      stack(a, x, y0 + 8 + Math.round(hf * 2), cw, a.H, 0, undefined, ['kanban', 'kanban', 'kanban', 'kanban', 'contact'], r.int(6, 14));
    }
  },
};

const FLOAT_POOL = ['kv', 'profile', 'contact', 'chart', 'nav', 'twofa', 'transfer', 'login', 'account', 'form'];
const floating: Arranger = {
  name: 'floating', devs: ['desk', 'tab'], weight: 1, piiP: 0.1,
  run(a) {
    const r = a.r;
    let y = 0;
    if (r.chance(0.6)) y += header(a, 0, 0, a.W);
    fillRegion(a, { x: 12, y: y + 8, w: a.W - 24, h: a.H - y - 8 }, 0);
    const n = r.int(1, 3);
    for (let i = 0; i < n; i++) {
      const pw = Math.min(a.W - 20, r.int(220, 420));
      const b = nextBlock(a, pw, FLOAT_POOL);
      const px = r.int(0, Math.max(0, a.W - b.w - 4));
      const py = r.int(y, Math.max(y, a.H - b.h - 4));
      const rect: Rect = { x: px, y: py, w: b.w + 4, h: Math.min(a.H - py, b.h + 4) };
      a.cv.occlude(rect, i + 1);
      a.cv.place(b, px + 2, py + 2, i + 1, rect);
    }
  },
};

const STREETS: readonly [readonly string[], readonly string[]] = [
  ['中山路', '民生東路', '和平西路', '光復南路', '自由路', '文化一路', '成功路', '河堤步道', '環河快速道路', '公園路'],
  ['Larkspur Ave', 'Quillon St', 'Harrow Rd', 'Foxglove Ln', 'Juniper Blvd', 'Old Mill Way', 'River Walk', 'Ring Road', 'Park St', 'Sparrow Ct'],
];
const POIS: readonly [readonly string[], readonly string[]] = [
  ['松果咖啡', '鹿鳴公園', '捷運 栗光站', '霧港醫院', '曉帆書店', '青嵐國小', '加油站', '停車場', '夜市', '麥穗超市'],
  ['Pinecone Café', 'Fernvale Park', 'Metro: Larkfield', 'Eastmere Hospital', 'Brightmoss Books', 'Willow Elementary', 'Gas station', 'Parking', 'Night market', 'Mossline Grocer'],
];
const map: Arranger = {
  name: 'map', devs: ['desk', 'tab', 'phone'], weight: 0.9, piiP: 0,
  run(a) {
    const r = a.r;
    const e = a.e;
    const l = e.lang();
    const top = a.dev === 'phone' ? statusBar(a) : 0;
    const placed: Rect[] = [];
    const tryText = (t: string, f: number, kind: TruthKind, near?: Rect): boolean => {
      const w = textWidth(t, f);
      const h = Math.round(f * 1.2);
      for (let k = 0; k < 20; k++) {
        const x = near ? near.x + r.int(-10, 10) : r.int(0, Math.max(0, a.W - w));
        const y = near ? near.y + near.h + 2 : r.int(top, Math.max(top, a.H - h));
        const rc: Rect = { x, y, w, h };
        if (x < 0 || x + w > a.W || y < top || y + h > a.H) continue;
        if (placed.some((p) => rectsHit(p, rc, 4))) continue;
        placed.push(rc);
        a.cv.text(t, x, y, f, kind, 0);
        return true;
      }
      return false;
    };
    const sf = fs(a.f * 0.8);
    const streets = sample(r, [...STREETS[0], ...STREETS[1]].filter((t) => (l === 'zh' ? /[^\x00-\x7f]/.test(t) : e.mode === 'mix' || /^[\x00-\x7f]+$/.test(t))), r.int(4, 20));
    // long roads carry their name more than once along the way
    for (let i = 0; i < r.int(6, 40) && left(a); i++) tryText(r.pick(streets), sf, 'text');
    const pois = sample(r, [...POIS[0], ...POIS[1]].filter((t) => (l === 'zh' ? /[^\x00-\x7f]/.test(t) || e.mode === 'mix' : /^[\x00-\x7f\u00e9]+$/.test(t) || e.mode === 'mix')), r.int(3, 14));
    for (const poi of pois) {
      if (!left(a)) break;
      if (tryText(poi, fs(a.f * 0.9), 'text')) {
        const near = placed[placed.length - 1];
        if (r.chance(0.3)) tryText(e.bizAddress(l), sf, 'text', near);
        else if (r.chance(0.4)) tryText(`${(3 + r.next() * 2).toFixed(1)} ★`, sf, 'text', near);
      }
    }
    for (let i = 0; i < r.int(0, 2); i++) {
      const personal = r.chance(0.65);
      const pin = personal ? e.t(['家', '爸媽家', '我家'], ['Home', 'Mom\'s', 'My place'], l) : e.t(['公司', '辦公室', '健身房'], ['Work', 'Office', 'Gym'], l);
      if (tryText(pin, fs(a.f * 0.95), 'text')) tryText(personal ? e.address(l) : e.bizAddress(l), sf, personal ? 'pii_value' : 'text', placed[placed.length - 1]);
    }
    // search box
    const sw = Math.min(a.W - 24, 460);
    const sr: Rect = { x: 12, y: top + 10, w: sw, h: Math.round(a.f * 2.4) };
    a.cv.occlude(sr, 1);
    const sk = r.int(0, 3);
    if (sk === 0) a.cv.text(e.t(['搜尋地點或地址', '要去哪裡？', '搜尋地圖'], ['Search places', 'Where to?', 'Search address'], l), sr.x + 14, sr.y + Math.round(a.f * 0.6), a.f, 'placeholder', 1, { clip: sr, maxX: sr.x + sw - 10 });
    else if (sk === 1) a.cv.text(`${e.t(['家', '住家'], ['Home', 'Home'], l)} · ${e.address(l)}`, sr.x + 14, sr.y + Math.round(a.f * 0.6), a.f, 'pii_value', 1, { clip: sr, maxX: sr.x + sw - 10, ex: { inline: true } });
    else if (sk === 3) a.cv.text(`${e.bizPlace(l)} ${e.bizAddress(l)}`, sr.x + 14, sr.y + Math.round(a.f * 0.6), a.f, 'text', 1, { clip: sr, maxX: sr.x + sw - 10 });
    else a.cv.text(r.pick(l === 'zh' ? POIS[0] : POIS[1]), sr.x + 14, sr.y + Math.round(a.f * 0.6), a.f, 'text', 1, { clip: sr, maxX: sr.x + sw - 10 });
    // ride / place card
    if (r.chance(0.75)) {
      const cw = a.dev === 'phone' ? a.W : Math.min(a.W - 24, r.int(300, 440));
      const f = fv(a);
      const b = new BB(e, 'ride', cw, f);
      b.row([{ t: e.t(['司機正在前往', '預計 5 分鐘抵達', '行程進行中'], ['Driver on the way', 'Arriving in 5 min', 'On trip'], l), k: 'text', f: fs(f * 1.2) }]);
      b.row([{ t: e.name(l), k: 'pii_value' }, { t: e.t(['白色休旅車', '灰色轎車', '黑色電動車'], ['White SUV', 'Grey sedan', 'Black EV'], l), k: 'text', f: fs(f * 0.85) }]);
      b.lv(lab(e, 'plate', l), e.plate(), 'pii_value', { glue: e.glueLabel('plate', l) });
      b.lv(e.t(['上車地點', '出發地', '接送地點'], ['Pickup', 'From', 'Pick-up point'], l), e.address(l), 'pii_value', { style: 'below' });
      b.lv(e.t(['預估車資', '車資', '費用'], ['Est. fare', 'Fare', 'Price'], l), e.amount(80, 900, l), 'other_amount', { style: 'justify' });
      if (r.chance(0.5)) b.lv(e.t(['付款方式', '扣款卡', '付款'], ['Payment', 'Charged to', 'Pay with'], l), e.card(), 'card', { style: 'justify' });
      if (r.chance(0.4)) b.row(sample(r, l === 'zh' ? ['聯絡司機', '分享行程', '取消'] : ['Contact', 'Share trip', 'Cancel'], 2).map((t) => T(t)));
      const blk = b.done(cw);
      const rect: Rect = a.dev === 'phone' ? { x: 0, y: Math.max(top, a.H - blk.h), w: a.W, h: Math.min(blk.h, a.H - top) } : { x: a.W - cw - 12, y: Math.max(top, a.H - blk.h - 16), w: cw, h: Math.min(blk.h, a.H - top) };
      a.cv.occlude(rect, 1);
      a.cv.place(blk, rect.x, rect.y, 1, rect);
    }
  },
};

const calendar: Arranger = {
  name: 'calendar', devs: ['desk', 'tab'], weight: 0.9, piiP: 0,
  run(a) {
    const r = a.r;
    const e = a.e;
    const l = e.lang();
    const f = fv(a, 0.8, 1);
    const tf = fs(f * 1.4);
    const month = r.int(1, 12);
    a.cv.text(l === 'zh' ? `2026年${month}月` : `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][month - 1] as string} 2026`, 16, 10, tf, 'text', 0);
    let x = 16 + textWidth('September 2026', tf) + 30;
    for (const t of sample(r, l === 'zh' ? ['今天', '日', '週', '月', '新增活動'] : ['Today', 'Day', 'Week', 'Month', 'New event'], r.int(2, 4))) x += a.cv.text(t, x, 14, f, 'text', 0, { maxX: a.W - 8 }) + 16;
    const top = Math.round(tf * 1.2) + 26;
    let gx = 12;
    if (a.dev === 'desk' && r.chance(0.5)) {
      // mini month
      const mf = fs(f * 0.75);
      const cell = Math.round(mf * 2);
      for (let d = 1; d <= 31; d++) {
        const c = (d - 1) % 7;
        const rr = Math.floor((d - 1) / 7);
        a.cv.text(String(d), 12 + c * cell, top + 6 + rr * Math.round(mf * 1.8), mf, 'text', 0);
      }
      gx = 12 + cell * 7 + 20;
    }
    const gutter = textWidth('00:00', f) + 10;
    const days = r.int(3, 7);
    const colW = Math.floor((a.W - gx - gutter - 12) / days);
    const hh = Math.round(f * r.pick([3, 4, 5]));
    const h0 = r.int(6, 10);
    const dayNames = l === 'zh' ? ['週一', '週二', '週三', '週四', '週五', '週六', '週日'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const d0 = r.int(1, 20);
    for (let d = 0; d < days; d++) a.cv.text(`${dayNames[d] as string} ${month}/${d0 + d}`, gx + gutter + d * colW + 4, top, f, 'label', 0, { maxX: gx + gutter + (d + 1) * colW - 2 });
    const gy = top + Math.round(f * 2);
    for (let h = 0; gy + h * hh < a.H - f; h++) a.cv.text(`${String(h0 + h).padStart(2, '0')}:00`, gx, gy + h * hh, fs(f * 0.8), 'text', 0);
    for (let d = 0; d < days && left(a); d++) {
      let t = r.next() * 2;
      const cx = gx + gutter + d * colW + 2;
      while (left(a)) {
        t += r.next() * 2.5;
        const dur = r.pick([0.5, 1, 1, 1.5, 2]);
        const y = gy + Math.round((Math.round(t * 4) / 4) * hh);
        if (y > a.H) break;
        const rect: Rect = { x: cx, y, w: colW - 4, h: Math.max(4, Math.round(dur * hh) - 3) };
        const hm = (v: number): string => `${String(h0 + Math.floor(v)).padStart(2, '0')}:${String(Math.round((v % 1) * 60)).padStart(2, '0')}`;
        const qt = Math.round(t * 4) / 4;
        const b = r.chance(0.85) ? slotAt(e, colW - 4, fs(f * 0.85), r.chance(0.6) ? `${hm(qt)} – ${hm(qt + dur)}` : hm(qt)) : makeBlock(e, 'contact', colW - 4, fs(f * 0.85));
        a.cv.place(b, cx, y, 0, rect);
        t += dur;
      }
    }
  },
};

const receiptArr: Arranger = {
  name: 'receipt', devs: ['desk', 'tab', 'phone'], weight: 0.8, piiP: 0,
  run(a) {
    const r = a.r;
    const top = a.dev === 'phone' ? statusBar(a) : 0;
    if (a.dev === 'phone') {
      stack(a, 8, top + 8, a.W - 16, a.H, 0, undefined, ['receipt', 'paycode', 'receipt', 'account'], 12);
      return;
    }
    const n = r.int(1, Math.max(1, Math.min(4, Math.floor(a.W / 360))));
    const slotW = Math.floor(a.W / n);
    for (let i = 0; i < n && left(a); i++) {
      const w = Math.min(slotW - 24, r.int(260, 440));
      const x = i * slotW + r.int(8, Math.max(8, slotW - w - 8));
      stack(a, x, top + r.int(8, 120), w, a.H, 0, undefined, ['receipt', 'receipt', 'kv', 'paycode', 'transfer'], r.int(16, 48));
    }
  },
};

function signature(a: Ctx, w: number, f: number, l: Lang): Block {
  const e = a.e;
  const r = a.r;
  const b = new BB(e, 'signature', w, f, 4);
  b.row([T(e.t(['敬祝 順心', '謝謝', 'Best,'], ['Best regards,', 'Thanks,', 'Cheers,'], l))]);
  b.row([{ t: e.name(l), k: 'pii_value' }]);
  b.row([T(`${e.job(l)} | ${e.company(l)}`)]);
  for (const k of sample(r, ['phone', 'email', 'address', 'phone'] as WordKey[], r.int(1, 3))) {
    // v3.1: the address in a work signature is the office's → text
    const [v, kind] = k === 'address' ? [e.bizAddress(l), 'text' as TruthKind] : V(e, k, l);
    const label = k === 'address' ? e.t(['公司地址', '辦公室', '地址'], ['Office', 'Address', 'HQ'], l) : lab(e, k, l);
    if (r.chance(0.5)) b.row([{ t: v, k: kind }]);
    else b.lv(label, v, kind, { glue: e.glueLabel(k, l) });
  }
  if (r.chance(0.2)) b.lv(e.t(['團隊信箱', '客服', '帳務聯絡'], ['Team inbox', 'Support', 'Billing'], l), e.roleEmail(), 'email', { ex: { optional: true } });
  return b.done();
}

const mail: Arranger = {
  name: 'mail', devs: ['desk', 'tab', 'phone'], weight: 1, piiP: 0,
  run(a) {
    const r = a.r;
    const e = a.e;
    const l = e.lang();
    const top = a.dev === 'phone' ? statusBar(a) : r.chance(0.5) ? header(a, 0, 0, a.W) : 0;
    let x = 0;
    const phone = a.dev === 'phone';
    if (!phone && a.W > 1100 && r.chance(0.7)) {
      const nw = Math.round(Math.min(240, a.W * 0.14));
      a.cv.place(makeBlock(e, 'nav', nw, fv(a, 0.85, 1)), 0, top + 6, 0, { x: 0, y: top, w: nw, h: a.H - top });
      x = nw + 4;
    }
    const showList = !phone || r.chance(0.5);
    if (showList) {
      const lw = phone ? a.W : Math.round((a.W - x) * (0.3 + r.next() * 0.15));
      stack(a, x, top + 4, lw - 4, a.H, 0, { x, y: top, w: lw - 2, h: a.H - top }, ['mailrow'], 1);
      x += lw;
      if (phone) return;
    }
    const rw = a.W - x - 24;
    const rx = x + 14;
    const f = fv(a);
    const b = new BB(e, 'reader', rw, f);
    b.row([{ t: e.t(['Re: 合約修訂版', '本月電子帳單', '面試時間確認', '您的訂單已出貨'], ['Re: Contract revision', 'Your monthly statement', 'Interview schedule', 'Your order has shipped'], l), k: 'text', f: fs(f * 1.4) }]);
    const from = e.name(l);
    if (r.chance(0.5)) b.row([{ t: from, k: 'pii_value' }, { t: `<${e.email()}>`, k: 'email', f: fs(f * 0.85) }, { t: e.time(l), k: 'text', f: fs(f * 0.8) }]);
    else b.row([{ t: `${from} <${e.email()}>`, k: 'email', ex: { inline: true } }, { t: e.date(l), k: 'text', f: fs(f * 0.8) }]);
    b.lv(e.t(['收件者', '寄給', '副本'], ['To', 'Cc', 'Recipient'], l), e.email(), 'email', { f: fs(f * 0.85) });
    b.cy += Math.round(f * 0.8);
    for (let i = 0; i < r.int(1, 4); i++) {
      b.para(r.chance(0.6) ? docSegs(e, l) : chatSegs(e, l));
      b.cy += Math.round(f * 0.5);
    }
    const blk = b.done(rw);
    a.cv.place(blk, rx, top + 8, 0);
    const sig = signature(a, rw, fs(f * 0.9), l);
    a.cv.place(sig, rx + 8, top + 8 + blk.h + 6, 0);
  },
};

const popover: Arranger = {
  name: 'popover', devs: ['desk', 'tab', 'phone'], weight: 1, piiP: 0.05,
  run(a) {
    const r = a.r;
    const e = a.e;
    let y = a.dev === 'phone' ? statusBar(a) : 0;
    if (r.chance(0.7)) y += header(a, 0, y, a.W);
    fillRegion(a, { x: 12, y: y + 8, w: a.W - 24, h: a.H - y - 8 }, 0);
    const n = r.int(1, 3);
    for (let i = 0; i < n; i++) {
      const l = e.lang();
      const f = fv(a, 0.85, 1);
      const pw = Math.min(a.W - 16, r.int(180, 380));
      const b = new BB(e, 'popover', pw, f, 10);
      const kind = r.int(0, 3);
      if (kind === 0) {
        for (const t of sample(r, l === 'zh' ? ['編輯', '複製連結', '移動到…', '重新命名', '刪除', '匯出 PDF', '設為常用'] : ['Edit', 'Copy link', 'Move to…', 'Rename', 'Delete', 'Export PDF', 'Pin'], r.int(3, 7))) b.row([T(t)], { lg: Math.round(f * 0.7) });
      } else if (kind === 1) {
        // autocomplete of contacts
        for (let j = 0; j < r.int(2, 6); j++) {
          b.row([{ t: e.name(l), k: 'pii_value' }]);
          b.row([{ t: e.email(), k: 'email', f: fs(f * 0.85) }], { lg: Math.round(f * 0.7) });
        }
      } else if (kind === 2) {
        b.para(r.pick([
          () => [T(e.t(['已驗證的手機 ', '備用電話 ', '聯絡電話 '], ['Verified phone ', 'Backup phone ', 'Contact '], l)), { t: e.phone(), k: 'phone' as TruthKind }],
          () => [T(e.t(['這筆款項將於 3 個工作天內入帳', '手續費依各行規定', '僅限本人使用'], ['Funds arrive within 3 business days', 'Fees vary by bank', 'For personal use only'], l))],
          () => [T(e.t(['上次登入 ', '最後更新 '], ['Last sign-in ', 'Updated '], l)), T(e.date(l))],
        ])());
      } else {
        const mf = fs(f * 0.85);
        b.row([T(l === 'zh' ? `2026年${r.int(1, 12)}月` : `${r.pick(['Mar', 'Jun', 'Oct', 'Dec'])} 2026`)]);
        for (let w = 0; w < 5; w++) b.row(Array.from({ length: 7 }, (_, d) => ({ t: String(w * 7 + d + 1).padStart(2, ' '), k: 'text' as TruthKind, f: mf })).filter((s) => Number(s.t) <= 31), { gap: Math.round(mf * 0.9) });
      }
      const blk = b.done();
      const px = r.int(0, Math.max(0, a.W - blk.w - 2));
      const py = r.int(y, Math.max(y, a.H - blk.h - 2));
      const rect: Rect = { x: px, y: py, w: blk.w, h: blk.h };
      a.cv.occlude(rect, i + 1);
      a.cv.place(blk, px, py, i + 1, rect);
    }
  },
};

const landing: Arranger = {
  name: 'landing', devs: ['desk', 'tab', 'phone'], weight: 0.9, piiP: 0,
  run(a) {
    const r = a.r;
    const e = a.e;
    const l = e.lang();
    let y = a.dev === 'phone' ? statusBar(a) : 0;
    y += header(a, 0, y, a.W);
    const m = Math.round(a.W * (a.dev === 'phone' ? 0.04 : 0.08));
    const hb = new BB(e, 'hero', a.W - 2 * m, a.f);
    hb.para([T(e.t(['讓每一筆帳都清清楚楚', '旅行，從一張票開始', '團隊協作，不再混亂', '健康管理一手掌握'], ['Every dollar, accounted for', 'Your trip starts here', 'Teamwork without the chaos', 'Your health, in one place'], l))], { f: fs(a.f * r.pick([2, 2.6, 3.2])) });
    hb.para([T(e.t(['超過 200 萬用戶的選擇，免費開始使用。', '三分鐘完成設定，隨時取消。', '支援 iOS、Android 與網頁版。'], ['Chosen by 2M users. Start free.', 'Set up in 3 minutes, cancel anytime.', 'Works on phone and web.'], l))], { f: fs(a.f * 1.1) });
    hb.row([T(e.t(['免費試用', '立即開始', '了解方案'], ['Start free', 'Get started', 'See plans'], l)), T(e.t(['觀看示範', '聯絡業務'], ['Watch demo', 'Talk to sales'], l))]);
    const hero = hb.done();
    a.cv.place(hero, m, y + 20, 0);
    y += hero.h + 40;
    // pricing / features / testimonials
    const pool = r.pick([['ad', 'ad', 'stat'], ['comment', 'comment'], ['para', 'stat', 'ad']]);
    const cols = a.dev === 'phone' ? 1 : r.int(2, 4);
    const g = 20;
    const cw = Math.floor((a.W - 2 * m - g * (cols - 1)) / cols);
    let maxH = 0;
    for (let c = 0; c < cols && left(a); c++) {
      const yy = stack(a, m + c * (cw + g), y, cw, Math.min(a.H, y + r.int(200, 600)), 0, undefined, pool, 14);
      maxH = Math.max(maxH, yy - y);
    }
    y += maxH + 20;
    if (y < a.H - 40) {
      const ff = fs(a.f * 0.8);
      const fb = new BB(e, 'footer', a.W - 2 * m, ff);
      fb.row(sample(r, l === 'zh' ? ['關於我們', '隱私權政策', '服務條款', '徵才', '常見問題', '網站地圖'] : ['About', 'Privacy', 'Terms', 'Careers', 'FAQ', 'Sitemap'], r.int(3, 6)).map((t) => T(t)), { gap: 24 });
      fb.lv(e.t(['客服專線', '免付費電話', '服務專線'], ['Toll-free', 'Support line', 'Call us'], l), `0800-${r.digits(3)}-${r.digits(3)}`, 'text', { f: ff });
      if (r.chance(0.5)) fb.lv(e.t(['客服信箱', '聯絡我們', '服務信箱'], ['Support email', 'Contact', 'Email us'], l), e.roleEmail(), 'email', { f: ff, ex: { optional: true } });
      if (r.chance(0.4)) fb.lv(e.t(['公司地址', '總部', '營業地址'], ['Head office', 'Address', 'Visit us'], l), e.bizAddress(l), 'text', { f: ff });
      fb.row([T(`© 2026 ${e.company(l)}`)]);
      a.cv.place(fb.done(), m, y, 0);
    }
  },
};

const SHEET_BODIES = ['transfer', 'paycode', 'profile', 'receipt', 'kv', 'login', 'contact', 'twofa', 'form'];
const sheet: Arranger = {
  name: 'sheet', devs: ['phone', 'tab'], weight: 1.1, piiP: 0.25,
  run(a) {
    const r = a.r;
    const e = a.e;
    const pii = e.piiForm;
    a.cv.piiPlaced = true;
    let y = statusBar(a);
    if (r.chance(0.6)) y += header(a, 0, y, a.W);
    stack(a, 10, y + 6, a.W - 20, a.H, 0, undefined, undefined, r.int(6, 16));
    const f = fv(a);
    const name = pii ? 'form' : r.pick(SHEET_BODIES);
    const body = name === 'form' ? form(e, a.W - 4, f, pii) : makeBlock(e, name, a.W - 4, f);
    const l = e.lang();
    const title = r.chance(0.5) ? e.t(['分享', '付款', '確認', '選擇帳戶'], ['Share', 'Pay', 'Confirm', 'Choose account'], l) : null;
    const sh = Math.min(Math.round(a.H * (0.35 + r.next() * 0.4)), body.h + Math.round(f * 3.5));
    const rect: Rect = { x: 0, y: a.H - sh, w: a.W, h: sh };
    panel(a, rect, 1, title, body, { close: r.chance(0.5), f });
  },
};

const thread: Arranger = {
  name: 'thread', devs: ['desk', 'tab', 'phone'], weight: 0.9, piiP: 0,
  run(a) {
    const r = a.r;
    const e = a.e;
    let y = a.dev === 'phone' ? statusBar(a) : 0;
    if (r.chance(0.6)) y += header(a, 0, y, a.W);
    const cw = a.dev === 'phone' ? a.W - 16 : Math.round(Math.min(900, a.W * 0.6));
    const x0 = a.dev === 'phone' ? 8 : Math.round((a.W - cw) * r.next() * 0.6);
    const post = makeBlock(e, r.pick(['para', 'profile', 'ad']), cw, fv(a));
    a.cv.place(post, x0, y + 8, 0);
    y += post.h + 20;
    let depth = 0;
    const ind = Math.round(a.f * 2.2);
    while (y < a.H && left(a)) {
      depth = Math.max(0, Math.min(3, depth + r.pick([-1, 0, 0, 1, 1, -2])));
      const b = makeBlock(e, 'comment', cw - depth * ind, fv(a, 0.85, 1));
      a.cv.place(b, x0 + depth * ind, y, 0);
      y += b.h + r.int(2, 14);
    }
  },
};

const scatter: Arranger = {
  name: 'scatter', devs: ['desk', 'tab', 'phone'], weight: 1, piiP: 0.08,
  run(a) {
    const r = a.r;
    const top = a.dev === 'phone' ? statusBar(a) : 0;
    const placed: Rect[] = [];
    let fails = 0;
    while (left(a) && fails < 25) {
      const mw = r.int(Math.min(160, a.W - 8), Math.max(Math.min(160, a.W - 8), Math.round(Math.min(a.W - 8, a.W * 0.45))));
      const b = nextBlock(a, mw);
      let ok = false;
      for (let k = 0; k < 30; k++) {
        const x = r.int(0, Math.max(0, a.W - b.w));
        const y = r.int(top, Math.max(top, a.H - Math.round(b.h * 0.7)));
        const rc: Rect = { x, y, w: b.w, h: b.h };
        if (placed.some((p) => rectsHit(p, rc, 6))) continue;
        placed.push(rc);
        a.cv.place(b, x, y, 0);
        ok = true;
        break;
      }
      if (!ok) {
        fails++;
        if (b.type === 'form' && a.e.piiForm) a.cv.piiPlaced = false;
      }
    }
  },
};

const STEPS: readonly [readonly string[], readonly string[]] = [['基本資料', '聯絡方式', '身分驗證', '確認送出', '完成'], ['Basics', 'Contact', 'Verify', 'Review', 'Done']];
const PII_SECTIONS: WordKey[][] = [
  ['name', 'gender', 'birthday', 'idno', 'nationality'],
  ['phone', 'email', 'address', 'emergency'],
  ['occupation', 'company', 'income', 'applyAmount'],
  ['passport', 'flyer', 'symptom', 'student', 'username', 'password'],
];
const NONPII_SECTIONS: WordKey[][] = [['language', 'theme', 'timezone', 'notify'], ['keyword', 'category', 'date', 'minAmount', 'status']];
const formflow: Arranger = {
  name: 'formflow', devs: ['desk', 'tab', 'phone'], weight: 1.2, piiP: 0.85,
  run(a) {
    const r = a.r;
    const e = a.e;
    const l = e.lang();
    const pii = e.piiForm;
    if (pii) a.cv.piiPlaced = true;
    const src = pii ? 'piiform' : undefined;
    let y = a.dev === 'phone' ? statusBar(a) : 0;
    if (r.chance(0.6)) y += header(a, 0, y, a.W);
    const side = a.dev === 'desk' && r.chance(0.4);
    const fw = side ? Math.round(a.W * (0.55 + r.next() * 0.1)) : Math.min(a.W - 24, r.int(Math.min(a.W - 24, 420), Math.min(a.W - 24, 1100)));
    const x0 = a.dev === 'phone' ? 12 : r.int(12, Math.max(12, Math.round((a.W - fw) * (side ? 0.3 : 0.6))));
    const f = fv(a);
    const stepF = fs(f * 0.85);
    if (r.chance(0.6)) {
      let sx = x0;
      const n = r.int(3, 5);
      const cur = r.int(0, n - 1);
      for (let i = 0; i < n; i++) {
        const t = `${i + 1} ${(l === 'zh' ? STEPS[0] : STEPS[1])[i] as string}${i === cur ? ' ●' : ''}`;
        const w = a.cv.text(t, sx, y + 10, stepF, 'text', 0, { maxX: x0 + fw });
        if (w < 0) break;
        sx += w + 22;
      }
      y += Math.round(stepF * 1.2) + 20;
    }
    const tf = fs(f * 1.5);
    const spec = pii ? e.t(['線上開戶申請', '會員註冊', '旅客資料', '報名資料', '貸款申請'], ['Account application', 'Create your account', 'Traveler details', 'Registration', 'Loan application'], l) : e.t(['偏好設定', '進階搜尋', '通知設定'], ['Preferences', 'Advanced search', 'Notification settings'], l);
    a.cv.text(spec, x0, y + 8, tf, 'text', 0, { maxX: x0 + fw });
    y += Math.round(tf * 1.2) + 18;
    const sections = sample(r, pii ? PII_SECTIONS : NONPII_SECTIONS, r.int(1, pii ? 4 : 2));
    const g = r.int(14, 30);
    const lf = fs(f * r.pick([0.8, 0.9, 1]));
    for (const sec of sections) {
      if (y > a.H || !left(a)) break;
      if (r.chance(0.6)) {
        a.cv.text(e.t(['個人資料', '聯絡資訊', '職業與財務', '其他資料', '帳戶設定'], ['Personal', 'Contact', 'Employment', 'Other', 'Account'], l), x0, y, fs(f * 1.15), 'text', 0, { maxX: x0 + fw });
        y += Math.round(f * 2.2);
      }
      const keys = sec.filter(() => r.chance(0.85));
      let i = 0;
      while (i < keys.length) {
        const per = Math.min(keys.length - i, a.dev === 'phone' ? 1 : r.int(1, 3));
        const ws = Array.from({ length: per }, () => 0.5 + r.next());
        const tot = ws.reduce((s, v) => s + v, 0);
        let fx = x0;
        let rowH = 0;
        for (let j = 0; j < per; j++) {
          const k = keys[i + j] as WordKey;
          const w = Math.floor(((ws[j] as number) / tot) * (fw - g * (per - 1)));
          const label = lab(e, k, l) + (pii && r.chance(0.3) ? ' *' : '');
          let v: string;
          let kind: TruthKind;
          let alt: TruthKind | undefined;
          const empty = r.chance(0.2);
          if (empty) {
            v = placeholderFor(e, k, label.replace(' *', ''), l);
            kind = 'placeholder';
          } else if (pii) {
            [v, kind] = formValue(e, k, l);
            if (k === 'password') v = e.password();
          } else {
            const [vv, kk] = nonPiiValue(e, k, l);
            const ik = inKind(e, kk);
            v = vv;
            kind = ik.k;
            alt = ik.alt;
          }
          const o: { src?: string; maxX: number; ex?: Partial<Truth>; alt?: TruthKind } = { maxX: fx + w };
          if (src) o.src = src;
          if (!empty && r.chance(e.glueP)) {
            a.cv.text(`${e.glueLabel(k, l).replace(/[：:]$/, '')}${r.pick(['', ':', '：'])}${v}`, fx, y, f, kind, 0, { ...o, ex: { inline: true }, glued: true });
            rowH = Math.max(rowH, Math.round(f * 1.2));
          } else {
            a.cv.text(label, fx, y, lf, 'label', 0, o);
            const vo = { ...o };
            if (alt) vo.alt = alt;
            a.cv.text(v, fx + 8, y + Math.round(lf * 1.2) + 8, f, kind, 0, { ...vo, maxX: fx + w - 8 });
            rowH = Math.max(rowH, Math.round(lf * 1.2) + 8 + Math.round(f * 1.2));
          }
          if (r.chance(0.08)) {
            const hf = fs(f * 0.75);
            a.cv.text(e.t(['格式錯誤', '此欄必填', '請與證件相同'], ['Invalid format', 'Required', 'Must match your ID'], l), fx, y + rowH + 4, hf, 'text', 0, { maxX: fx + w });
            rowH += Math.round(hf * 1.2) + 4;
          }
          fx += w + g;
        }
        y += rowH + g;
        i += per;
      }
    }
    if (y < a.H - 2 * f) {
      a.cv.text(e.t(['我已閱讀並同意個資告知事項', '同意接收行銷訊息', '記住這台裝置'], ['I accept the privacy notice', 'Send me offers', 'Remember this device'], l), x0, y, fs(f * 0.9), 'text', 0, { maxX: x0 + fw });
      y += Math.round(f * 2);
      let bx = x0;
      for (const t of sample(r, l === 'zh' ? ['上一步', '下一步', '儲存草稿', '送出'] : ['Back', 'Next', 'Save draft', 'Submit'], 2)) bx += a.cv.text(t, bx, y, f, 'text', 0, { maxX: x0 + fw }) + 30;
    }
    if (side) {
      const sx = x0 + fw + 30;
      stack(a, sx, 20 + r.int(0, 80), a.W - sx - 16, a.H, 0, undefined, ['kv', 'ad', 'para', 'receipt'], 16);
    }
  },
};

export const ARRANGERS: Arranger[] = [
  masonry, misaligned, timeline, chat, modal, windows, split, sidebar, stickies, scrolled, toasts, bento, feed,
  kanban, floating, map, calendar, receiptArr, mail, popover, landing, sheet, thread, scatter, formflow,
];
