// v1 範圍遮蔽（src/scope/，核心 12-17；設計見 docs 的 v1 範圍附註）。規則本身不變：explain() 之後只放行或補遮。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CLASSIFIED_REASONS_V1,
  CURRENCY_PATTERN,
  REASON_CODES,
  SCOPE_REASONS,
  applyScopeV1,
  explain,
  outRegionOf,
  reasonClassV1,
  piiShape,
  regionOf,
  scopeFilterCandidates,
  strictNameShape,
  type Candidate,
  type OutRegion,
  type Region,
  type TextBox,
} from '../src/index.js';
import { loadVector } from './helpers.js';

type Ctx = { frameWidth: number; frameHeight: number };
type RegionCase = {
  name: string;
  knownGap?: string;
  ctx: Ctx;
  boxes: TextBox[];
  unreadable: string[];
  must: { mask: string[]; keep: string[]; unreadableInRegion: string[]; unreadableOutside: string[]; outClass?: Record<string, string>; unreadableInOut?: Record<string, string>; noOutRegions?: boolean };
  expect: ReturnType<typeof applyScopeV1>;
};
const V = loadVector<{ regions: RegionCase[]; digitNeighbor: { cases: unknown[] } }>('scope/v1-regions.json');

const run = (c: Pick<RegionCase, 'boxes' | 'ctx'>) => {
  const { decisions, page } = explain(c.boxes, c.ctx);
  return { decisions, scope: applyScopeV1(c.boxes, decisions, page, c.ctx) };
};

describe('v1 理由分類表', () => {
  it('每個 REASON_CODES 都有分類（新理由要先決定 v1 怎麼處理）', () => {
    const missing = Object.values(REASON_CODES).filter((r) => !CLASSIFIED_REASONS_V1.has(r));
    expect(missing).toEqual([]);
  });

  it('分類表裡沒有拼錯或已刪除的理由', () => {
    const known = new Set<string>(Object.values(REASON_CODES));
    expect([...CLASSIFIED_REASONS_V1].filter((r) => !known.has(r))).toEqual([]);
  });

  it('PM 裁定 1：卡號、密碼、驗證碼在哪裡都遮；v1.2 起本人的錢：標籤旁的餘額到處遮，其他金額只在金融區域；車牌在 v1 範圍外', () => {
    for (const r of ['CARD_LUHN', 'CARD_FORMAT', 'PASSWORD_DOTS', 'CODE_CELLS', 'FREE_TEXT_SECRET', 'EMAIL_PATTERN', 'PHONE_MOBILE', 'NOTIF_TEXT']) expect(reasonClassV1(r), r).toBe('anywhere');
    for (const r of ['BALANCE_LABEL_INLINE', 'BALANCE_LABEL_ADJ', 'AVAILABLE_CREDIT']) expect(reasonClassV1(r), r).toBe('anywhere');
    for (const r of ['UNKNOWN_AMOUNT_DEFAULT_MASK', 'BALANCE_COLUMN_HEADER', 'UNLABELED_HERO_AMOUNT']) expect(reasonClassV1(r), r).toBe('finance');
    expect(reasonClassV1('PLATE_PATTERN')).toBe('never');
    expect(reasonClassV1('NAME_PATTERN')).toBe('region');
    expect(reasonClassV1('FORM_PAGE_INPUT')).toBe('input');
  });

  it('PM 12-17（gate 第 1 輪）：分機、遮了一部分的號碼在哪裡都遮', () => {
    expect(reasonClassV1('PHONE_EXTENSION')).toBe('anywhere');
    expect(reasonClassV1('ACCOUNT_MASKED')).toBe('anywhere');
    expect(SCOPE_REASONS.NOTIF_CARD).toBe('SCOPE_NOTIF_CARD');
  });

  it('句中的格式型個資（FREE_TEXT_PII）：電話、email、身分證、卡號在哪裡都遮，帳號照 region 類', () => {
    for (const c of ['phone', 'email', 'id_number', 'card']) expect(reasonClassV1('FREE_TEXT_PII', '請回電 0912-345-678', c), c).toBe('anywhere');
    expect(reasonClassV1('FREE_TEXT_PII', '帳號 wei.lin 已啟用', 'account')).toBe('region');
    expect(reasonClassV1('FREE_TEXT_PII')).toBe('region');
  });

  it('不認得的理由當 anywhere（fail-closed）；網址形狀的框上的 PASSWORD_LABEL_ADJ 是 region 類', () => {
    expect(reasonClassV1('SOME_FUTURE_REASON')).toBe('anywhere');
    expect(reasonClassV1('PASSWORD_LABEL_ADJ', '密碼：hunter2')).toBe('anywhere');
    expect(reasonClassV1('PASSWORD_LABEL_ADJ', 'https://www.example.com/search?q=%E5%AF%86%E7%A2%BC')).toBe('region');
  });

  it('CURRENCY_PATTERN 和 policy/text.ts 的 CUR 一字不差（前端的數字片段例外用它）', () => {
    const src = readFileSync(fileURLToPath(new URL('../src/policy/text.ts', import.meta.url)), 'utf8');
    const m = /^const CUR = '((?:[^'\\]|\\.)*)';$/m.exec(src);
    expect(m === null, 'text.ts 找不到 const CUR').toBe(false);
    expect(CURRENCY_PATTERN).toBe((m as RegExpExecArray)[1]?.replace(/\\\\/g, '\\'));
  });
});

describe('regionOf', () => {
  const R = (id: string, x: number, y: number, w: number, h: number, field?: Region['field']): Region => ({ id, kind: field ? 'field' : 'chat', rect: { x, y, w, h }, seedBoxIds: [], ...(field ? { field } : {}) });
  const box = (x: number, y: number, w: number, h: number) => ({ rect: { x, y, w, h } });

  it('中心在區域內，或重疊 ≥ 框面積的一半；邊界算在內', () => {
    const rs = [R('a', 100, 100, 100, 40)];
    expect(regionOf(box(150, 110, 10, 10), rs)).toBe('a');
    expect(regionOf(box(190, 100, 20, 20), rs)).toBe('a'); // 中心 x = 200，在右緣上
    expect(regionOf(box(170, 90, 60, 40), rs)).toBe('a'); // 中心 (200,110) 在右緣上 → 算在內
    expect(regionOf(box(205, 90, 60, 40), rs)).toBe(null); // 中心在外、沒有重疊
  });

  it('重疊剛好一半算在內，少一點不算', () => {
    const rs = [R('a', 0, 0, 100, 100)];
    expect(regionOf(box(90, 0, 20, 10), rs)).toBe('a'); // 中心 x = 100，在邊上
    expect(regionOf(box(91, 120, 20, 10), rs)).toBe(null);
  });

  it('masked: false 的欄位不算；依 regions 的順序回傳第一個', () => {
    const rs = [R('nat', 0, 0, 100, 100, { type: 'other', masked: false }), R('b', 0, 0, 100, 100), R('c', 0, 0, 100, 100)];
    expect(regionOf(box(10, 10, 10, 10), rs)).toBe('b');
  });
});

describe('strictNameShape（PM 裁定 2）', () => {
  it('中文 3 字人名、複姓 4 字、英文名姓；暱稱和一般詞不算', () => {
    expect(strictNameShape('王小明')).toBe(true);
    expect(strictNameShape('歐陽小明')).toBe(true);
    expect(strictNameShape('Wei Lin')).toBe(true);
    expect(strictNameShape('小明不吃辣')).toBe(false);
    expect(strictNameShape('王者榮耀')).toBe(false);
    expect(strictNameShape('個人資料')).toBe(false);
  });
});

describe('v1 區域向量（test-vectors/scope/v1-regions.json）', () => {
  it('至少 14 個區域案例、24 個數字片段案例（數字片段由 apps/web 測）', () => {
    expect(V.regions.length).toBeGreaterThanOrEqual(14);
    expect(V.digitNeighbor.cases.length).toBeGreaterThanOrEqual(24);
  });

  for (const c of V.regions) {
    it(`${c.name}：結果和向量相同`, () => {
      const { scope } = run(c);
      expect(scope).toEqual(c.expect);
    });

    it(`${c.name}：手寫的語意檢查${c.knownGap ? `（已知缺口：${c.knownGap}）` : ''}`, () => {
      const { scope } = run(c);
      const byId = new Map(c.boxes.map((b) => [b.id, b]));
      const masked = new Set(scope.candidates.map((q) => q.boxId));
      const unreadMasked = new Set(c.unreadable.filter((id) => regionOf(byId.get(id) as TextBox, scope.regions) !== null));
      const inCard = (id: string) => {
        const r = (byId.get(id) as TextBox).rect;
        const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
        return scope.notifCards.some((k) => cx >= k.rect.x && cx <= k.rect.x + k.rect.w && cy >= k.rect.y && cy <= k.rect.y + k.rect.h);
      };
      const errs: string[] = [];
      for (const id of c.must.mask) if (!masked.has(id) && !unreadMasked.has(id)) errs.push(`mask ${id}`);
      for (const id of c.must.keep) if (masked.has(id) || inCard(id)) errs.push(`keep ${id}`);
      for (const id of c.must.unreadableInRegion) if (!unreadMasked.has(id)) errs.push(`unreadableInRegion ${id}`);
      for (const id of c.must.unreadableOutside) if (unreadMasked.has(id)) errs.push(`unreadableOutside ${id}`);
      // v1.4：正面判定 OUT 的類別、讀不出字框所在的 OUT 區域、個資填寫頁沒有 OUT 區域
      const oc = new Map(scope.released.map((r) => [r.boxId, r.outClass]));
      for (const [id, k] of Object.entries(c.must.outClass ?? {})) if (oc.get(id) !== k) errs.push(`outClass ${id}=${String(oc.get(id))}`);
      for (const [id, k] of Object.entries(c.must.unreadableInOut ?? {})) {
        const got = outRegionOf(byId.get(id) as TextBox, scope.outRegions);
        if (got !== k) errs.push(`unreadableInOut ${id}=${String(got)}`);
      }
      if (c.must.noOutRegions && scope.outRegions.length) errs.push(`outRegions ${scope.outRegions.map((o) => o.kind).join(',')}`);
      if (c.knownGap) expect(errs.length, '已知缺口修好了：把 knownGap 拿掉').toBeGreaterThan(0);
      else expect(errs).toEqual([]);
    });
  }
});

describe('PM 12-17 裁定（gate 第 1 輪）', () => {
  const R = (id: string, kind: Region['kind'], rect: Region['rect'], field?: Region['field']): Region => ({ id, kind, rect, seedBoxIds: [], ...(field ? { field } : {}) });
  const tb = (id: string, text: string, x: number, y: number): TextBox => ({ id, text, confidence: 0.97, fontPx: 16, rect: { x, y, w: 80, h: 20 } });

  it('v1.4 never／finance 類的行片段：沒有金融頁判斷、沒有車牌欄 → 全部保留（fail-closed）', () => {
    const boxes = [tb('plate_in_convo', 'ABC-1234', 700, 300), tb('plate_out', 'ABC-1235', 100, 300), tb('plate_field', 'ABC-1236', 300, 600), tb('bal_field', 'NT$1,200', 300, 650)];
    const regions = [R('field#0', 'field', { x: 200, y: 590, w: 300, h: 100 }, { type: 'other', masked: true }), R('conversation#0', 'conversation', { x: 600, y: 0, w: 680, h: 800 })];
    const fieldValues = [{ boxId: 'plate_field', regionId: 'field#0' }, { boxId: 'bal_field', regionId: 'field#0' }];
    const cands: Candidate[] = [
      { boxId: 'plate_in_convo', category: 'personal_info', reason: 'PLATE_PATTERN', confidence: 0.9 },
      { boxId: 'plate_out', category: 'personal_info', reason: 'PLATE_PATTERN', confidence: 0.9 },
      { boxId: 'plate_field', category: 'personal_info', reason: 'PLATE_PATTERN', confidence: 0.9 },
      { boxId: 'bal_field', category: 'balance', reason: 'UNKNOWN_AMOUNT_DEFAULT_MASK', confidence: 0.9 },
    ];
    const r = scopeFilterCandidates(cands, boxes, { regions, fieldValues });
    expect(r.kept.map((c) => c.boxId).sort()).toEqual(['bal_field', 'plate_field', 'plate_in_convo', 'plate_out']);
    expect(r.released).toEqual([]);
  });

  it('region 類：對話窗格、isPiiForm 整頁都算區域', () => {
    const name = tb('n', '林志豪', 700, 300);
    expect(regionOf(name, [R('conversation#0', 'conversation', { x: 600, y: 0, w: 680, h: 800 })])).toBe('conversation#0');
    expect(regionOf(name, [R('page#0', 'page', { x: 0, y: 0, w: 1280, h: 800 })])).toBe('page#0');
  });

  it('國籍欄不算區域（使用者只豁免國籍）；性別等 other 欄位算', () => {
    const v = tb('v', '日本', 400, 200);
    expect(regionOf(v, [R('field#0', 'field', { x: 290, y: 190, w: 400, h: 40 }, { type: 'nationality', masked: false })])).toBe(null);
    expect(regionOf(v, [R('field#0', 'field', { x: 290, y: 190, w: 400, h: 40 }, { type: 'other', masked: true })])).toBe('field#0');
  });
});

describe('不變式（設計 §4）', () => {
  it('只放行或補 v1 新候選：結果遮的框 ⊆ explain 遮的框 ∪ SCOPE_* 候選；anywhere 類只有公司聯絡方式（public_contact）放行', () => {
    const scopeReasons = new Set<string>(Object.values(SCOPE_REASONS));
    for (const c of V.regions) {
      const { decisions, scope } = run(c);
      const explainMasked = new Set(decisions.filter((d) => d.action === 'mask').map((d) => d.boxId));
      for (const q of scope.candidates) expect(explainMasked.has(q.boxId) || scopeReasons.has(q.reason), `${c.name} ${q.boxId}`).toBe(true);
      const cat = new Map(decisions.map((d) => [d.boxId, d.category]));
      for (const r of scope.released) {
        const cls = reasonClassV1(r.reason, c.boxes.find((b) => b.id === r.boxId)?.text, cat.get(r.boxId));
        // 使用者 12-17：公司或店家的聯絡方式在區域外放行（電話、email 類，contact.ts）；其他 anywhere 類只會因 v1.8a 形狀原則放行
        // （使用者 12-19「人名也不用遮」：沒有個資形狀、不在輸入框或通知卡片裡 → no_shape）
        if (cls === 'anywhere') expect(['public_contact', 'no_shape'], `${c.name} ${r.boxId}`).toContain(r.why);
        else expect(r.why, `${c.name} ${r.boxId}`).not.toBe('public_contact');
        if (r.why === 'no_shape') expect(piiShape(c.boxes.find((b) => b.id === r.boxId)?.text ?? ''), `${c.name} ${r.boxId} no_shape 但有形狀`).toBe(false);
      }
      // v1.4 fail-closed：out_of_scope 的放行一定帶正面 OUT 的類別
      for (const r of scope.released) if (r.why === 'out_of_scope') expect(r.outClass, `${c.name} ${r.boxId}`).toBeDefined();
      // explain 遮的每個框不是保留就是放行，不會不見
      const accounted = new Set([...scope.candidates.map((q) => q.boxId), ...scope.released.map((r) => r.boxId)]);
      for (const id of explainMasked) expect(accounted.has(id), `${c.name} ${id}`).toBe(true);
    }
  });

  it('和框的順序無關', () => {
    for (const c of V.regions) {
      const a = run(c).scope;
      const b = run({ ...c, boxes: c.boxes.slice().reverse() }).scope;
      expect(b, c.name).toEqual(a);
    }
  });

  it('scopeFilterCandidates 用同一張表：v1.4 fail-closed，行片段候選在區域外也保留（沒有正面判定 OUT）；v1.8a 沒有形狀的放行（no_shape）', () => {
    const c = V.regions.find((q) => q.name === 'store_image_area_failclosed') as RegionCase;
    const { scope } = run(c);
    const cands: Candidate[] = [
      { boxId: 'title', category: 'personal_info', reason: 'NAME_PATTERN', confidence: 0.9 },
      { boxId: 'genre', category: 'phone', reason: 'PHONE_MOBILE', confidence: 0.9 },
    ];
    const r = scopeFilterCandidates(cands, c.boxes, scope);
    const shaped = (id: string) => piiShape(c.boxes.find((b) => b.id === id)?.text ?? '');
    // 區域外沒有正面 OUT 的放行；只剩形狀原則：有形狀的照留，沒有的 no_shape。
    // PM 12-19 ~12:2x 放行白名單：沒有形狀的 PHONE_MOBILE（genre）不在已接受的放行類別裡 → 照留；人名（title）沒有形狀才放
    expect(r.kept.map((q) => q.boxId)).toEqual(['title', 'genre'].filter((id) => shaped(id) || id === 'genre'));
    for (const q of r.released) expect(q.why, q.boxId).toBe('no_shape');
  });
});

describe('outRegionOf（v1.4）', () => {
  const O = (kind: OutRegion['kind'], x: number, y: number, w: number, h: number): OutRegion => ({ kind, rect: { x, y, w, h } });
  const box = (x: number, y: number, w: number, h: number) => ({ rect: { x, y, w, h } });
  it('和 regionOf 同一個判斷：中心在裡面，或重疊 ≥ 框面積的一半；依順序回傳第一個', () => {
    const out = [O('product_card', 100, 100, 100, 100), O('product_page', 0, 0, 1280, 800)];
    expect(outRegionOf(box(150, 150, 10, 10), out)).toBe('product_card');
    expect(outRegionOf(box(500, 500, 10, 10), out)).toBe('product_page');
    expect(outRegionOf(box(500, 500, 10, 10), out.slice(0, 1))).toBe(null);
    expect(outRegionOf(box(190, 150, 20, 10), out.slice(0, 1))).toBe('product_card'); // 中心 x = 200，在右緣上
  });
  it('沒有 OUT 區域 → null（前端照讀不出字框的一般規則）', () => {
    expect(outRegionOf(box(0, 0, 10, 10), [])).toBe(null);
  });
});
