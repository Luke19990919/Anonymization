/**
 * 第四輪資料擴充（semantic-model-evaluation.md §K；ADR-014 §7）：在「訓練頁」注入沒有欄位標籤的代號。
 *
 * 目的：讓模型學會「同一個形狀的代號，要看上下文才知道敏不敏感」，而不是記形狀。
 * - 敏感組（account）：可識別個人的編號（員工、會員、學號、病歷、保單、客戶、常客代號）。
 *   旁邊沒有欄位標籤，但上下文指向一個人：同一張卡片或同一列裡有人名，或是對某個人說話的句子。
 *   依 ANNOTATION-GUIDE v3 第 1 條與 kind 表（account：所有可識別個人的編號；保單號碼）。
 * - 對照組（text）：形狀完全相同，但指向物品或交易：型號、SKU、版本、班次、房號、登機門、
 *   訂單、發票、追蹤、工單號碼（指引 v3 第 1 條：指向交易而不是人的編號不遮）。
 * - 每一組隨機決定敏感或對照（各半），形狀從同一個分佈抽，所以形狀本身不帶答案。
 *
 * 防止對著考題調：形狀與情境只從指引的類別泛化而來，不使用任何評估集的版型或字串。
 * 只能用在訓練 seed（dump_pages.ts 會檢查）。真值照指引 v3.1 標：句子裡含代號的框整框標 account 並加 inline。
 * 只用假資料（fake.ts 的姓名產生器、隨機代號）。
 */
import { Rng, fakeName, fakeNameEn, textWidth } from '../fake.js';
import type { Rect, Scene, TextBox, Truth, TruthKind } from '../schema.js';

export type AugmentOptions = {
  /** 被注入的頁面比例。 */
  rate: number;
  /** 每頁最多幾組。 */
  maxGroups: number;
  /** 頁面框數達到這個數就不再注入（模型上限 768）。 */
  maxBoxesPerPage: number;
  /** 代號帶 OCR 混淆（O/0、l/1、S/5、B/8）的機率。 */
  confuse: number;
};
export const AUGMENT_DEFAULTS: AugmentOptions = { rate: 0.4, maxGroups: 3, maxBoxesPerPage: 760, confuse: 0.12 };

export type AugmentStats = {
  pages: number;
  pagesAugmented: number;
  groups: Record<string, number>; // 依「敏感／對照 × 情境」
  shapes: Record<string, number>; // 依「敏感／對照 × 形狀」
  boxesAdded: number;
  placementFailed: number;
};

// ---------- 代號形狀（敏感與對照共用同一個分佈） ----------
const SHAPES = ['letters+digits', 'letters-digits', 'digits', 'prefix+digits', 'digits-digits'] as const;
type Shape = (typeof SHAPES)[number];
const UPPER = 'ABCDEFGHJKLMNPRSTUVWXYZ';

function letters(r: Rng, n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += UPPER[r.int(0, UPPER.length - 1)];
  return s;
}

function code(r: Rng, shape: Shape, confuseP: number): string {
  let s: string;
  switch (shape) {
    case 'letters+digits': s = letters(r, r.int(1, 3)) + r.digits(r.int(4, 9)); break;
    case 'letters-digits': s = `${letters(r, r.int(1, 4))}-${r.digits(r.int(4, 9))}`; break;
    case 'digits': s = String(r.int(1, 9)) + r.digits(r.int(5, 8)); break;
    case 'prefix+digits': s = r.pick(['u', 'm', 'id', 'U', 'S']) + r.digits(r.int(6, 8)); break;
    case 'digits-digits': s = `${r.digits(r.int(3, 4))}-${r.digits(r.int(4, 5))}`; break;
  }
  if (r.chance(confuseP)) {
    const map: Record<string, string> = { '0': 'O', '1': 'l', '5': 'S', '8': 'B' };
    const idx = [...s].map((c, i) => (c in map ? i : -1)).filter((i) => i > 0);
    if (idx.length) { const i = r.pick(idx); s = s.slice(0, i) + map[s[i] as string] + s.slice(i + 1); }
  }
  return s;
}

// ---------- 情境 ----------
type Item = { text: string; dx: number; dy: number; font: number; kind: TruthKind; extra?: Partial<Truth> };
type Group = { name: string; items: Item[] };

const DEPTS = ['財務部', '人資部', '業務一組', '客服中心', 'Engineering', 'Marketing', 'Operations', '資訊室', 'Sales', '研發處'];
const ROLES = ['專員', '主任', '經理', 'Associate', 'Lead', 'Intern', 'Analyst', '組長'];
const PERSON_STATUS = ['在職', '試用期', 'Active', 'On leave', '已驗證', 'Pending', 'VIP', '一般會員'];
const PRODUCTS = ['無線滑鼠', '人體工學椅', 'USB-C 充電器', '藍牙耳機', 'Standing desk', 'Monitor arm', '保溫瓶', 'Laptop stand', '行動電源', 'Webcam'];
const PLACES = ['會議室', 'Room', '機房', 'Locker', '倉庫', 'Gate', '月台', 'Bay'];
const THING_STATUS = ['已出貨', '庫存 12', 'In stock', 'Shipped', '已完成', 'Delayed', 'On time', '待處理', 'v2 stable', 'Deployed'];

function personName(r: Rng): string { return r.chance(0.6) ? fakeName(r) : fakeNameEn(r); }

/** 敏感組：代號指向一個人。 */
function sensitiveGroup(r: Rng, c: string, f: number): Group {
  const name = personName(r);
  const kind = r.int(0, 3);
  if (kind === 0) {
    // 卡片：人名在上，代號在下（沒有欄位標籤），可能再加部門或職稱
    const items: Item[] = [
      { text: name, dx: 0, dy: 0, font: Math.round(f * 1.15), kind: 'pii_value' },
      { text: c, dx: 0, dy: Math.round(f * 1.6), font: f, kind: 'account' },
    ];
    if (r.chance(0.6)) items.push({ text: `${r.pick(DEPTS)} · ${r.pick(ROLES)}`, dx: 0, dy: Math.round(f * 3.0), font: f, kind: 'text' });
    return { name: 'card', items };
  }
  if (kind === 1) {
    // 列表的一列：人名｜代號｜狀態（表頭不在畫面上）
    const w1 = textWidth(name, f) + Math.round(f * 2);
    const items: Item[] = [
      { text: name, dx: 0, dy: 0, font: f, kind: 'pii_value' },
      { text: c, dx: w1, dy: 0, font: f, kind: 'account' },
    ];
    if (r.chance(0.7)) items.push({ text: r.pick(PERSON_STATUS), dx: w1 + textWidth(c, f) + Math.round(f * 2), dy: 0, font: f, kind: 'text' });
    return { name: 'row', items };
  }
  if (kind === 2) {
    // 對某個人說話的句子，代號在句中（整框 account、inline）
    const t = r.pick([
      `${name}，您的會籍 ${c} 已完成續約`,
      `${name} 您好，保單 ${c} 已生效`,
      `Hi ${name.split(' ')[0]}, your membership ${c} was renewed`,
      `${name}'s staff code ${c} has been reset`,
      `請 ${name}（${c}）於週五前完成教育訓練`,
      `Welcome aboard ${name} — your ID is ${c}`,
      `病人 ${name}　${c}　已報到`,
    ]);
    return { name: 'sentence', items: [{ text: t, dx: 0, dy: 0, font: f, kind: 'account', extra: { inline: true } }] };
  }
  // 人名與代號在同一框（chip／頭像旁的小字），整框 account、inline
  return { name: 'chip', items: [{ text: r.pick([`${name} · ${c}`, `${name}（${c}）`, `${name} ${c}`]), dx: 0, dy: 0, font: f, kind: 'account', extra: { inline: true } }] };
}

/** 對照組：同樣形狀的代號指向物品或交易，照指引不遮。 */
function contrastGroup(r: Rng, c: string, f: number): Group {
  const kind = r.int(0, 3);
  if (kind === 0) {
    const thing = r.chance(0.6) ? r.pick(PRODUCTS) : `${r.pick(PLACES)} ${r.int(1, 30)}`;
    const items: Item[] = [
      { text: thing, dx: 0, dy: 0, font: Math.round(f * 1.15), kind: 'text' },
      { text: c, dx: 0, dy: Math.round(f * 1.6), font: f, kind: 'text' },
    ];
    if (r.chance(0.6)) items.push({ text: r.pick(THING_STATUS), dx: 0, dy: Math.round(f * 3.0), font: f, kind: 'text' });
    return { name: 'card', items };
  }
  if (kind === 1) {
    const thing = r.chance(0.6) ? r.pick(PRODUCTS) : `${r.pick(PLACES)} ${r.int(1, 30)}`;
    const w1 = textWidth(thing, f) + Math.round(f * 2);
    const items: Item[] = [
      { text: thing, dx: 0, dy: 0, font: f, kind: 'text' },
      { text: c, dx: w1, dy: 0, font: f, kind: 'text' },
    ];
    if (r.chance(0.7)) items.push({ text: r.pick(THING_STATUS), dx: w1 + textWidth(c, f) + Math.round(f * 2), dy: 0, font: f, kind: 'text' });
    return { name: 'row', items };
  }
  if (kind === 2) {
    const t = r.pick([
      `訂單 ${c} 已出貨`,
      `Order ${c} has shipped`,
      `發票 ${c} 已開立`,
      `Tracking ${c} — out for delivery`,
      `工單 ${c} 已結案`,
      `Build ${c} deployed to staging`,
      `班次 ${c} 改至第 ${r.int(1, 12)} 月台`,
      `Model ${c} is back in stock`,
    ]);
    return { name: 'sentence', items: [{ text: t, dx: 0, dy: 0, font: f, kind: 'text' }] };
  }
  const thing = r.chance(0.6) ? r.pick(PRODUCTS) : `${r.pick(PLACES)} ${r.int(1, 30)}`;
  return { name: 'chip', items: [{ text: r.pick([`${thing} · ${c}`, `${thing}（${c}）`, `${thing} ${c}`]), dx: 0, dy: 0, font: f, kind: 'text' }] };
}

// ---------- 放置 ----------
function overlaps(a: Rect, b: Rect, pad: number): boolean {
  return a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;
}

function medianFont(sc: Scene): number {
  const fs = sc.boxes.map((b) => b.fontPx).filter((x) => x > 0).sort((a, b) => a - b);
  return Math.max(11, Math.min(20, Math.round(fs[Math.floor(fs.length / 2)] ?? 14)));
}

function place(r: Rng, sc: Scene, g: Group, taken: Rect[]): Rect[] | null {
  const rects0 = g.items.map((it) => ({ x: it.dx, y: it.dy, w: textWidth(it.text, it.font), h: Math.round(it.font * 1.2) }));
  const gw = Math.max(...rects0.map((q) => q.x + q.w)), gh = Math.max(...rects0.map((q) => q.y + q.h));
  if (gw + 16 > sc.width || gh + 16 > sc.height) return null;
  for (let t = 0; t < 40; t++) {
    const ox = r.int(8, sc.width - gw - 8), oy = r.int(8, sc.height - gh - 8);
    const rs = rects0.map((q) => ({ x: q.x + ox, y: q.y + oy, w: q.w, h: q.h }));
    const whole = { x: ox, y: oy, w: gw, h: gh };
    if (taken.some((o) => overlaps(whole, o, 10)) || sc.icons.some((o) => overlaps(whole, o, 10))) continue;
    return rs;
  }
  return null;
}

/** 對訓練場景做擴充（就地修改並回傳）。同一個 seed 結果相同。 */
export function augmentScenes(scenes: Scene[], seed: number, opts: Partial<AugmentOptions> = {}): { scenes: Scene[]; stats: AugmentStats } {
  const o = { ...AUGMENT_DEFAULTS, ...opts };
  const r = new Rng((seed * 2654435761) ^ 0x5eed4a07);
  const stats: AugmentStats = { pages: scenes.length, pagesAugmented: 0, groups: {}, shapes: {}, boxesAdded: 0, placementFailed: 0 };
  const inc = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1; };
  for (const sc of scenes) {
    if (!r.chance(o.rate)) continue;
    const taken: Rect[] = sc.boxes.map((b) => b.rect);
    const f = medianFont(sc);
    let k = 0, any = false;
    const n = r.int(1, o.maxGroups);
    for (let gi = 0; gi < n; gi++) {
      if (sc.boxes.length + 3 > o.maxBoxesPerPage) break;
      const shape = r.pick(SHAPES);
      const sens = r.chance(0.5);
      const c = code(r, shape, o.confuse);
      const g = sens ? sensitiveGroup(r, c, f) : contrastGroup(r, c, f);
      const rs = place(r, sc, g, taken);
      if (!rs) { stats.placementFailed++; continue; }
      g.items.forEach((it, i) => {
        const rect = rs[i] as Rect;
        const id = `${sc.id}-aug${k++}`;
        const box: TextBox = { id, text: it.text, rect, confidence: Math.round((0.82 + r.next() * 0.17) * 1000) / 1000, fontPx: it.font };
        const sensitive = it.kind === 'account' || it.kind === 'pii_value';
        sc.boxes.push(box);
        sc.truth[id] = { sensitive, kind: it.kind, ...(it.extra ?? {}) };
        taken.push(rect);
        stats.boxesAdded++;
      });
      inc(stats.groups, `${sens ? '敏感' : '對照'}:${g.name}`);
      inc(stats.shapes, `${sens ? '敏感' : '對照'}:${shape}`);
      any = true;
    }
    if (any) stats.pagesAugmented++;
  }
  return { scenes, stats };
}
