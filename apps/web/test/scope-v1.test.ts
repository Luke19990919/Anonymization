import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  SCOPE_REASONS,
  applyScopeV1,
  explain,
  planMasks,
  rectCoveredByMasks,
  scopeFilterCandidates,
  type Candidate,
  type MaskRect,
  type NotifCard,
  type OutRegion,
  type TextBox,
} from '@anon/privacy-core';
import { FAIL_CLOSED_AMOUNTS, NEIGHBOR_EXCLUDE_NON_PII, digitNeighborScan, type AmountContext, lineCandidates, nonPiiNumber, percentNumber, unreadableNeighborCandidates } from '../src/sender/lines';
import { isUnreadable, unreadableCandidates } from '../src/sender/unreadable';
import { stripSpans } from '../src/sender/span-off';
import { CARD_ID_PREFIX, NOTIF_CARD_REASON, SCOPE_V1, amountContext, cardBoxes, cardMasks, scopeProbe, scopeUnreadable, withCardMasks, withCardOrigins } from '../src/sender/scope-v1';

// 核心的共用向量（privacy-core/test-vectors/scope/v1-regions.json；合成假資料）
const V = JSON.parse(readFileSync(new URL('../../../packages/privacy-core/test-vectors/scope/v1-regions.json', import.meta.url), 'utf8')) as {
  regions: {
    name: string;
    boxes: TextBox[];
    ctx: Parameters<typeof explain>[1];
    unreadable: string[];
    must: { mask: string[]; keep: string[]; unreadableInRegion: string[]; unreadableOutside: string[] };
    knownGap?: string;
  }[];
  digitNeighbor: { cases: { id: string; boxes: TextBox[]; outRegions: OutRegion[]; expect: { unreadableKept: string[]; neighborMasked: string[] } }[] };
};

const FRAME = { width: 1280, height: 800 };
const sorted = (xs: Iterable<string>) => [...new Set(xs)].sort();

/** worker（analysis.worker.ts）v1 路徑的同一串步驟，不含 ink、模型。 */
function webPlan(boxes: TextBox[], ctx: Parameters<typeof explain>[1]): { masks: MaskRect[]; cards: NotifCard[] } {
  const { decisions, page } = explain(boxes, ctx);
  const scope = applyScopeV1(boxes, decisions, page, ctx);
  const scan = digitNeighborScan(boxes, amountContext(scope.outRegions));
  const unreadable = scopeUnreadable(unreadableCandidates(boxes), boxes, scope.regions, scan.keptUnreadable).kept;
  const line = stripSpans(scopeFilterCandidates(lineCandidates(boxes, ctx), boxes, scope).kept);
  const cands: Candidate[] = stripSpans([...scope.candidates, ...line, ...unreadable, ...scan.cands]);
  // 用 fixture 的影格大小（和 worker 一樣用真實影格），不用固定的 FRAME：1920×1080 的幀會被截到 1280 寬
  const frame = { width: ctx.frameWidth, height: ctx.frameHeight };
  const main = planMasks(boxes, cands, 1, frame);
  return { masks: withCardMasks(main, cardMasks(scope.notifCards, 1, frame)), cards: scope.notifCards };
}

describe('v1 scope: digit-run neighbour exception (core vectors digitNeighbor, 28 cases, v1.4)', () => {
  // 每個案例都帶 outRegions：金額只在正面 OUT 區域裡排除（PM 12-18 (iii)）；用 worker 同一個 amountContext
  const ctxOf = (c: { outRegions: OutRegion[] }) => amountContext(c.outRegions);
  it('has all 28 cases', () => expect(V.digitNeighbor.cases).toHaveLength(28));
  for (const c of V.digitNeighbor.cases) {
    it(`${c.id}: unreadable kept outside regions`, () => {
      expect(sorted(digitNeighborScan(c.boxes, ctxOf(c)).keptUnreadable)).toEqual(sorted(c.expect.unreadableKept));
    });
    it(`${c.id}: neighbour digit runs`, () => {
      expect(sorted(digitNeighborScan(c.boxes, ctxOf(c)).cands.map((x) => x.boxId))).toEqual(sorted(c.expect.neighborMasked));
    });
  }
  it('every currency case inside a product card has a -fc copy without OUT regions that masks at least as much', () => {
    const byId = new Map(V.digitNeighbor.cases.map((c) => [c.id, c]));
    const withOut = V.digitNeighbor.cases.filter((c) => c.outRegions.length > 0);
    expect(withOut.map((c) => c.id).sort()).toEqual(['N1-price-pre', 'N2-price-suf', 'N4-yen-sep', 'N5-usd']);
    for (const c of withOut) {
      const fc = byId.get(`${c.id}-fc`);
      expect(fc, c.id).toBeDefined();
      expect(fc!.outRegions).toEqual([]);
      expect(fc!.boxes.map((x) => [x.text, x.rect])).toEqual(c.boxes.map((x) => [x.text, x.rect]));
      expect(c.expect.neighborMasked, c.id).toEqual([]);
      expect(fc!.expect.neighborMasked.length, fc!.id).toBeGreaterThan(0);
      expect(fc!.expect.unreadableKept.length, fc!.id).toBeGreaterThan(0);
    }
  });
  it('PM ruling 1 (12-17): neighbour candidates use the same exclusions', () => expect(NEIGHBOR_EXCLUDE_NON_PII).toBe(true));
  it('unreadableNeighborCandidates keeps the v8.2 interface (same candidates as the scan)', () => {
    for (const c of V.digitNeighbor.cases) expect(unreadableNeighborCandidates(c.boxes)).toEqual(digitNeighborScan(c.boxes).cands);
    // 預設值就是 fail-closed：沒有 OUT 區域的 -fc 案例，預設和向量的期望相同
    for (const c of V.digitNeighbor.cases.filter((x) => x.id.endsWith('-fc'))) expect(sorted(digitNeighborScan(c.boxes).cands.map((x) => x.boxId))).toEqual(sorted(c.expect.neighborMasked));
  });
  it('nonPiiNumber: amounts / clock times / dates only; hyphen MM-DD, dot MM.DD and bare numbers are not excluded', () => {
    for (const t of ['NT$ 247', '¥1,200', 'US$ 5', '下午 3:12', '2026/12/17', '2026-12-17']) expect(nonPiiNumber(t, 'tail')).toBe(true);
    for (const t of ['247元', '-75%', '10:32', '9:05 PM', '12/17']) expect(nonPiiNumber(t, 'head')).toBe(true);
    for (const t of ['電話 0912-', '0912-34', '02-2345', '25:99', '12.17', '247', '3:12 0912-']) expect(nonPiiNumber(t, 'tail')).toBe(false);
    for (const t of ['345-678', '12-17', '247']) expect(nonPiiNumber(t, 'head')).toBe(false);
  });
});

describe('v1 scope: web pipeline on every core region fixture (synthetic pages)', () => {
  it('scope is on by default (VITE_SCOPE_OFF unset)', () => expect(SCOPE_V1).toBe(true));
  for (const c of V.regions) {
    it(`${c.name}: fixture unreadable list matches isUnreadable`, () => {
      expect(sorted(c.boxes.filter(isUnreadable).map((b) => b.id))).toEqual(sorted(c.unreadable));
    });
    // 核心標了 knownGap 的頁（v8.2 規則缺口，等 v8.2.1）：it.fails — 缺口修好時這裡會轉紅，提醒拿掉
    (c.knownGap ? it.fails : it)(`${c.name}: must.mask / unreadableInRegion covered; must.keep / unreadableOutside not covered${c.knownGap ? ` (known gap: ${c.knownGap})` : ''}`, () => {
      const { masks } = webPlan(c.boxes, c.ctx);
      const byId = new Map(c.boxes.map((b) => [b.id, b]));
      const covered = (id: string) => rectCoveredByMasks(byId.get(id)!.rect, masks);
      const errs: string[] = [];
      for (const id of [...c.must.mask, ...c.must.unreadableInRegion]) if (!covered(id)) errs.push(`not masked: ${id}`);
      for (const id of [...c.must.keep, ...c.must.unreadableOutside]) if (covered(id)) errs.push(`masked: ${id}`);
      expect(errs).toEqual([]);
    });
  }
});

describe('v1 scope: notification card pass', () => {
  const box = (id: string, x: number, y: number, w = 120, h = 20, text = 'hello'): TextBox => ({ id, text, rect: { x, y, w, h }, confidence: 0.95, fontPx: 16 });
  const card: NotifCard = { id: 'notif#0', rect: { x: 900, y: 40, w: 340, h: 90 } };

  it('withCardOrigins tags only masks that include a card box', () => {
    const m = withCardMasks(planMasks([box('a', 10, 10)], [{ boxId: 'a', category: 'phone', reason: 'PHONE_MOBILE', confidence: 1 }], 1, FRAME), cardMasks([card], 1, FRAME));
    const o = withCardOrigins(m.map(() => ['rule'] as const).map((x) => [...x]), m);
    expect(o.map((x, i) => [m[i]!.sourceBoxId.startsWith(CARD_ID_PREFIX), x])).toEqual(m.map((k) => (k.sourceBoxId.startsWith(CARD_ID_PREFIX) ? [true, ['notif', 'rule']] : [false, ['rule']])));
  });
  it('card candidates use core SCOPE_REASONS.NOTIF_CARD; cards come only from notif regions', () => {
    expect(NOTIF_CARD_REASON).toBe(SCOPE_REASONS.NOTIF_CARD);
    for (const c of V.regions) {
      const { decisions, page } = explain(c.boxes, c.ctx);
      const scope = applyScopeV1(c.boxes, decisions, page, c.ctx);
      // v1.7a.1（PM 12-19，暫時借用）：登入頁的密碼帶狀遮罩（login-pw#k）也走 notifCards；v1.7b 改成獨立欄位
      expect(scope.notifCards.filter((k) => !k.id.startsWith('login-pw#')).map((k) => k.id)).toEqual(scope.regions.filter((r) => r.kind === 'notif').map((r) => r.id));
    }
  });
  it('card boxes use the scope: prefix and inkStatus OK', () => {
    const [b] = cardBoxes([card]);
    expect(b!.id).toBe(`${CARD_ID_PREFIX}notif#0`);
    expect(b!.inkStatus).toBe('OK');
  });
  it('card mask covers the whole card rect', () => {
    expect(rectCoveredByMasks(card.rect, cardMasks([card], 1, FRAME))).toBe(true);
  });
  it('no cards → main masks unchanged (same array contents)', () => {
    const m = planMasks([box('a', 10, 10)], [{ boxId: 'a', category: 'phone', reason: 'PHONE_MOBILE', confidence: 1 }], 1, FRAME);
    expect(withCardMasks(m, cardMasks([], 1, FRAME))).toEqual(m);
  });
  it('the main planMasks result does not depend on cards (separate pass); merged list keeps (y, x, id) order', () => {
    const boxes = [box('a', 900, 10), box('b', 900, 150), box('c', 10, 300)];
    const cands: Candidate[] = boxes.map((b) => ({ boxId: b.id, category: 'phone', reason: 'PHONE_MOBILE', confidence: 1 }));
    const main = planMasks(boxes, cands, 1, FRAME);
    const merged = withCardMasks(main, cardMasks([card], 1, FRAME));
    expect(merged.filter((m) => !m.sourceBoxId.startsWith(CARD_ID_PREFIX))).toEqual(main);
    expect(merged).toHaveLength(main.length + 1);
    for (let i = 1; i < merged.length; i++) {
      const p = merged[i - 1]!.rect;
      const q = merged[i]!.rect;
      expect(p.y < q.y || (p.y === q.y && p.x <= q.x)).toBe(true);
    }
  });
});

describe('v1 scope: unreadable filter', () => {
  const u = (id: string, x: number, y: number): TextBox => ({ id, text: '', rect: { x, y, w: 40, h: 20 }, confidence: 0, fontPx: 16 });
  const region = { id: 'field#0', kind: 'field' as const, rect: { x: 0, y: 0, w: 200, h: 100 }, seedBoxIds: [], field: { type: 'email' as const, masked: true } };
  it('keeps in-region and digit-adjacent boxes, drops the rest; unknown box ids are kept (fail-closed)', () => {
    const boxes = [u('in', 10, 10), u('out', 600, 600), u('dig', 600, 300)];
    const cands = [...unreadableCandidates(boxes), { boxId: 'ghost', category: 'unknown_sensitive' as const, reason: 'UNKNOWN_REC_UNREADABLE', confidence: 1 }];
    const r = scopeUnreadable(cands, boxes, [region], new Set(['dig']));
    expect(sorted(r.kept.map((c) => c.boxId))).toEqual(['dig', 'ghost', 'in']);
    expect(r.dropped.map((c) => c.boxId)).toEqual(['out']);
  });
  it('a masked:false field is not a region (nationality-type field drops its unreadable box)', () => {
    const r = scopeUnreadable(unreadableCandidates([u('in', 10, 10)]), [u('in', 10, 10)], [{ ...region, field: { type: 'other', masked: false } }], new Set());
    expect(r.kept).toEqual([]);
  });
});

describe('v1 scope: probe-only guarantees (QA 12-17)', () => {
  it('every probeScope statement in the worker is behind the VITE_PERF_PROBE constant (removed from production builds)', () => {
    const src = readFileSync(new URL('../src/sender/analysis.worker.ts', import.meta.url), 'utf8');
    const blockStart = src.indexOf("if (import.meta.env.VITE_PERF_PROBE === '1') {\n      const tp = performance.now();");
    const blockEnd = src.indexOf('probeMs = performance.now() - tp;');
    expect(blockStart).toBeGreaterThan(0);
    const bad: string[] = [];
    let i = src.indexOf('probeScope');
    while (i >= 0) {
      const lineStart = src.lastIndexOf('\n', i) + 1;
      const line = src.slice(lineStart, src.indexOf('\n', i));
      const ok = /^let probeScope: ScopeProbe \| undefined;$/.test(line) || line.includes("import.meta.env.VITE_PERF_PROBE === '1'") || (i > blockStart && i < blockEnd);
      if (!ok) bad.push(line.trim());
      i = src.indexOf('probeScope', i + 1);
    }
    expect(bad).toEqual([]);
  });
  it('probeScope is a check:dist marker', async () => {
    const { PROBE_MARKERS } = await import('../scripts/check-dist-probe.mjs');
    expect(PROBE_MARKERS).toContain('probeScope');
  });
  it('ScopeProbe carries counts only (no text, no coordinates)', () => {
    const { decisions, page } = explain(V.regions[0]!.boxes, V.regions[0]!.ctx);
    const scope = applyScopeV1(V.regions[0]!.boxes, decisions, page, V.regions[0]!.ctx);
    const p = scopeProbe(scope, [], { kept: [], dropped: [] }, new Set(), scope.regions, V.regions[0]!.boxes);
    const leaves: unknown[] = [];
    const walk = (x: unknown) => (x !== null && typeof x === 'object' ? Object.values(x).forEach(walk) : leaves.push(x));
    // v1.7a：loginPage 是唯一的真假值欄位（登入頁與否，不是文字）；其餘葉子照舊只有數字和 profile 代碼
    const { loginPage, ...rest } = p;
    expect(typeof loginPage).toBe('boolean');
    walk(rest);
    expect(leaves.every((x) => (typeof x === 'number' && Number.isFinite(x)) || x === scope.profile)).toBe(true);
    expect(Object.keys(p).sort()).toEqual(['cards', 'lineReleased', 'loginPage', 'outClass', 'outRegions', 'profile', 'regions', 'released', 'unreadableDigitKept', 'unreadableDropped', 'unreadableKept']);
    expect(Object.keys(p.regions).sort()).toEqual(['chat', 'conversation', 'field', 'finance', 'input', 'notif', 'page', 'profile']);
    expect(Object.keys(p.released).sort()).toEqual(['button_or_placeholder', 'no_shape', 'out_of_scope', 'outside_region', 'public_contact', 'unmasked_field']);
    expect(Object.keys(p.outRegions).sort()).toEqual(['admin', 'login', 'people', 'product_card', 'product_page', 'quote']);
    expect(Object.keys(p.outClass).sort()).toEqual(['admin', 'login', 'people', 'plate', 'product', 'quote']);
  });
  it('v1.8a no_shape releases are counted (a missing key would count NaN, which JSON writes as null)', () => {
    const { decisions, page } = explain(V.regions[0]!.boxes, V.regions[0]!.ctx);
    const scope = applyScopeV1(V.regions[0]!.boxes, decisions, page, V.regions[0]!.ctx);
    const released = [...scope.released, { boxId: 'synthetic-a', reason: 'X', why: 'no_shape' as const }, { boxId: 'synthetic-b', reason: 'X', why: 'no_shape' as const }];
    const before = scope.released.filter((r) => r.why === 'no_shape').length;
    const p = scopeProbe({ ...scope, released }, [], { kept: [], dropped: [] }, new Set(), scope.regions, V.regions[0]!.boxes);
    expect(p.released.no_shape).toBe(before + 2);
    expect(JSON.parse(JSON.stringify(p.released)).no_shape).toBe(before + 2);
  });
});

describe('neighbour amounts are fail-closed (PM 12-18 ruling (iii))', () => {
  // 測試用的判定（正式版：positiveOut = 核心的正面 OUT 區域／頁面；isLabel = 核心的 isOwnMoneyLabel）；這裡只測組合和幾何
  const isLabel = (t: string) => /餘額|小計|balance/i.test(t);
  const ctx = (out: (b: TextBox) => boolean): AmountContext => ({ positiveOut: out, isLabel });
  const b = (id: string, text: string, x: number, y: number, w = 96): TextBox => ({ id, text, rect: { x, y, w, h: 20 }, confidence: text ? 0.95 : 0, fontPx: 16 });
  const kept = (boxes: TextBox[], o: AmountContext = FAIL_CLOSED_AMOUNTS) => sorted(digitNeighborScan(boxes, o).keptUnreadable);
  const masked = (boxes: TextBox[], o: AmountContext = FAIL_CLOSED_AMOUNTS) => sorted(digitNeighborScan(boxes, o).cands.map((c) => c.boxId));
  const pair = () => [b('amt', 'NT$ 1,290', 40, 100), b('u', '', 144, 100)];

  it('default = no positive OUT verdict: the amount and its unreadable neighbour are masked (the old stopgap)', () => {
    expect(kept(pair())).toEqual(['u']);
    expect(masked(pair())).toEqual(['amt']);
  });
  it('amount box positively OUT (e.g. a product card) → excluded', () => {
    const o = ctx((x) => x.id === 'amt');
    expect(kept(pair(), o)).toEqual([]);
    expect(masked(pair(), o)).toEqual([]);
  });
  it('only the amount box decides: a positive OUT verdict on the unreadable box alone does not exclude', () => {
    expect(kept(pair(), ctx((x) => x.id === 'u'))).toEqual(['u']);
  });
  it('own-money label vetoes OUT: in the amount box, on the same line, or directly above (x-overlap, gap ≤ 1.5·h)', () => {
    const o = ctx(() => true);
    expect(kept([b('amt', '餘額 NT$ 12', 40, 100), b('u', '', 144, 100)], o)).toEqual(['u']);
    expect(kept([b('lab', '帳戶餘額', 0, 100, 30), b('amt', 'NT$ 12', 40, 100), b('u', '', 144, 100)], o)).toEqual(['u']);
    expect(kept([b('lab', 'Balance', 40, 60), b('amt', 'NT$ 12', 40, 100), b('u', '', 144, 100)], o)).toEqual(['u']);
    expect(kept([b('lab', '小計', 150, 60), b('amt', 'NT$ 12', 40, 100), b('u', '', 144, 100)], o)).toEqual(['u']);
    // 標籤太遠或水平錯開：OUT 成立
    expect(kept([b('lab', 'Balance', 600, 60), b('amt', 'NT$ 12', 40, 100), b('u', '', 144, 100)], o)).toEqual([]);
    expect(kept([b('lab', 'Balance', 40, 20), b('amt', 'NT$ 12', 40, 100), b('u', '', 144, 100)], o)).toEqual([]);
  });
  it('times, dates and percentages stay excluded with or without an OUT verdict (PM 12-18 ruling 2; core vector N3)', () => {
    for (const o of [FAIL_CLOSED_AMOUNTS, ctx(() => true)]) {
      expect(kept([b('u', '', 40, 100), b('p', '-75%', 104, 100)], o)).toEqual([]);
      expect(kept([b('t', '下午 3:12', 40, 100), b('u', '', 144, 100)], o)).toEqual([]);
      expect(kept([b('d', '2026/12/17', 40, 100), b('u', '', 144, 100)], o)).toEqual([]);
    }
  });
  it('the worker builds the context from core v1.4 outRegions; without a scope result it is fail-closed', () => {
    const src = readFileSync(new URL('../src/sender/analysis.worker.ts', import.meta.url), 'utf8');
    expect(src).toContain('digitNeighborScan(boxes, scope ? amountContext(scope.outRegions) : FAIL_CLOSED_AMOUNTS)');
  });
  describe('amountContext (core outRegions + isOwnMoneyLabel)', () => {
    const out = (kind: OutRegion['kind'], x: number, y: number, w: number, h: number): OutRegion => ({ kind, rect: { x, y, w, h } });
    it('no OUT regions (including every isPiiForm page) → the fail-closed context itself', () => expect(amountContext([])).toBe(FAIL_CLOSED_AMOUNTS));
    it('product card covering the amount → excluded; a card elsewhere → masked', () => {
      expect(kept(pair(), amountContext([out('product_card', 0, 80, 400, 60)]))).toEqual([]);
      expect(kept(pair(), amountContext([out('product_card', 0, 600, 400, 60)]))).toEqual(['u']);
    });
    it('page-level OUT (whole frame: admin, quote, product page) and people rows → excluded', () => {
      for (const k of ['admin', 'quote', 'product_page', 'people'] as const) expect(kept(pair(), amountContext([out(k, 0, 0, 1920, 1080)])), k).toEqual([]);
    });
    it("core's own-money label vetoes OUT (可用餘額 above → masked; 單價 above → excluded)", () => {
      const page = amountContext([out('product_page', 0, 0, 1920, 1080)]);
      expect(kept([b('lab', '可用餘額', 40, 60), ...pair()], page)).toEqual(['u']);
      expect(kept([b('lab', '單價', 40, 60), ...pair()], page)).toEqual([]);
    });
  });
});

describe('fail-closed (PM 12-18): the time/date exclusion never unmasks what the rules mask', () => {
  // 數字片段例外只決定「前端額外加的鄰接候選」要不要加（時間、日期是使用者定案的 OUT）；
  // 規則遮的日期（生日欄位值、PII 填寫頁的 FORM_PAGE_INPUT）照遮：worker 的 cands = ruleCands ∪ extra，ruleCands 不經過這個排除。
  const ctx = { frameWidth: 1920, frameHeight: 1080, dpiScale: 1, locale: 'zh-TW' };
  const b = (id: string, text: string, x: number, y: number, w: number): TextBox => ({ id, text, rect: { x, y, w, h: 20 }, confidence: text ? 0.96 : 0, fontPx: 16 });
  // 合成的 PII 填寫頁（必填星號、送出按鈕）：兩個日期值都緊貼一個讀不出字的框
  const fillIn = (): TextBox[] => [
    b('t', '申請表', 40, 40, 60),
    b('l1', '*姓名', 40, 100, 50), b('v1', '林美華', 160, 100, 60),
    b('l2', '*出生日期', 40, 140, 80), b('dob', '1990/01/02', 160, 140, 96), b('u', '', 260, 140, 60),
    b('l3', '*到職日期', 40, 180, 80), b('hire', '2020/05/01', 160, 180, 96), b('u2', '', 260, 180, 60),
    b('l4', '*手機', 40, 220, 50), b('v4', '0912-345-678', 160, 220, 110),
    b('btn', '送出', 40, 280, 50),
  ];
  const DATES = ['dob', 'hire'];

  it('rule-masked dates (LABEL_ADJ_BIRTHDAY; FORM_PAGE_INPUT on a PII fill-in form) stay masked beside an unreadable box', () => {
    // 前提：兩個值都是數字片段例外會排除的日期（不然這個測試鎖不住什麼）
    for (const t of ['1990/01/02', '2020/05/01']) expect(nonPiiNumber(t, 'tail'), t).toBe(true);
    const boxes = fillIn();
    const { decisions, page } = explain(boxes, ctx);
    expect(page.isPiiForm).toBe(true);
    const dec = (id: string) => decisions.find((d) => d.boxId === id);
    expect(dec('dob')).toMatchObject({ action: 'mask', reason: 'LABEL_ADJ_BIRTHDAY' });
    expect(dec('hire')).toMatchObject({ action: 'mask', reason: 'FORM_PAGE_INPUT' });
    const scope = applyScopeV1(boxes, decisions, page, ctx);
    expect(scope.candidates.filter((c) => DATES.includes(c.boxId)).map((c) => c.boxId).sort()).toEqual(DATES);
    // 核心 v1.4：isPiiForm 頁一律沒有 OUT 區域
    expect(scope.outRegions).toEqual([]);
    for (const own of [FAIL_CLOSED_AMOUNTS, amountContext(scope.outRegions)]) {
      const scan = digitNeighborScan(boxes, own);
      // 前端的排除照常：日期不會變成額外的鄰接候選
      expect(scan.cands.map((c) => c.boxId).filter((id) => DATES.includes(id))).toEqual([]);
      // worker 的組合（規則候選 ∪ 鄰接候選，送 planMasks 前 stripSpans）：兩個日期框都被遮住
      const masks = planMasks(boxes, stripSpans([...scope.candidates, ...scan.cands]), 1, FRAME);
      for (const id of DATES) expect(rectCoveredByMasks(boxes.find((x) => x.id === id)!.rect, masks), id).toBe(true);
    }
  });
  it('the worker never filters rule candidates by the digit-neighbour scan', () => {
    const src = readFileSync(new URL('../src/sender/analysis.worker.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/cands = stripSpans\(\[\.\.\.ruleCands, \.\.\.extra, \.\.\.semanticCands\]\)/);
    // scan 只用在鄰接候選和讀不出字框的保留
    expect([...new Set([...src.matchAll(/\bscan\.(\w+)/g)].map((m) => m[1]))].sort()).toEqual(['cands', 'keptUnreadable']);
  });
});

describe('PM 12-18 staging feedback: unreadable boxes outside regions put no mask (and no ink) on the page', () => {
  // 使用者回報（合成重現，不含真實素材）：書籤 favicon 的遮罩蓋到書籤名稱前一兩個字、擴充圖示、頭像、滑鼠游標被遮。
  // 這些都是區域外讀不出字的框；v1（使用者 12-17：讀不出字只在區域內遮）整框放掉，所以也沒有墨色擴張可以蓋到旁邊的字。
  const W = 1280, H = 800;
  const frame = { width: W, height: H };
  const ctx = { frameWidth: W, frameHeight: H, dpiScale: 1, locale: 'zh-TW' };
  const bx = (id: string, text: string, x: number, y: number, w: number, h = 16): TextBox => ({ id, text, rect: { x, y, w, h }, confidence: text ? 0.95 : 0, fontPx: 14 });
  const page = (): TextBox[] => [
    // 書籤列：favicon 緊貼書籤名稱（1 px 間隔）
    bx('fav1', '', 12, 52, 16), bx('bm1', 'Factory', 29, 52, 52),
    bx('fav2', '', 96, 52, 16), bx('bm2', 'GitHub', 113, 52, 48),
    // 擴充圖示、頭像
    bx('ext1', '', 1180, 12, 18, 18), bx('ext2', '', 1204, 12, 18, 18), bx('avatar', '', 1232, 8, 28, 28),
    // 內文，滑鼠游標壓在段落上
    bx('h', '歡迎回來', 40, 120, 80, 22), bx('p', '今天的天氣很好，適合出門走走。', 40, 160, 260, 22),
    bx('cur', '', 210, 158, 14, 26),
  ];
  const ICONS = ['avatar', 'cur', 'ext1', 'ext2', 'fav1', 'fav2'];
  const READABLE = ['bm1', 'bm2', 'h', 'p'];
  /** 每個框內畫墨色（棋盤狀，接近文字和圖示的筆畫），其餘是淺色背景。 */
  const lumaOf = (boxes: TextBox[]): Uint8Array => {
    const l = new Uint8Array(W * H).fill(250);
    for (const b of boxes) for (let y = b.rect.y + 2; y < b.rect.y + b.rect.h - 2; y++) for (let x = b.rect.x + 1; x < b.rect.x + b.rect.w - 1; x++) if ((x + y) % 3 !== 0) l[y * W + x] = 20;
    return l;
  };
  const overlap = (m: MaskRect, b: TextBox) => Math.max(0, Math.min(m.rect.x + m.rect.w, b.rect.x + b.rect.w) - Math.max(m.rect.x, b.rect.x)) * Math.max(0, Math.min(m.rect.y + m.rect.h, b.rect.y + b.rect.h) - Math.max(m.rect.y, b.rect.y));
  /** worker 的 v1 路徑（帶 ink，和 analysis.worker.ts 同一串步驟）。 */
  const v1Plan = (boxes: TextBox[]) => {
    const { decisions, page: p } = explain(boxes, ctx);
    const scope = applyScopeV1(boxes, decisions, p, ctx);
    const scan = digitNeighborScan(boxes, amountContext(scope.outRegions));
    const un = scopeUnreadable(unreadableCandidates(boxes), boxes, scope.regions, scan.keptUnreadable);
    const line = stripSpans(scopeFilterCandidates(lineCandidates(boxes, ctx), boxes, scope).kept);
    const cands = stripSpans([...scope.candidates, ...line, ...un.kept, ...scan.cands]);
    return { scope, un, masks: planMasks(boxes, cands, 1, frame, { luma: lumaOf(boxes) }) };
  };

  it('(1) favicons, extension icons, the avatar and the cursor are released: no region, no mask at all', () => {
    const boxes = page();
    expect(sorted(boxes.filter(isUnreadable).map((b) => b.id))).toEqual(ICONS);
    const { scope, un, masks } = v1Plan(boxes);
    expect(scope.regions).toEqual([]);
    expect(un.kept).toEqual([]);
    expect(sorted(un.dropped.map((c) => c.boxId))).toEqual(ICONS);
    expect(masks).toEqual([]);
  });

  it('(2) so nothing reaches the bookmark names or the paragraph under the cursor (the v8.2 path did, through ink refinement)', () => {
    const boxes = page();
    const readable = boxes.filter((b) => READABLE.includes(b.id));
    // v8.2（讀不出字一律整框遮）：同一張圖、同一個 ink → 圖示的遮罩長進旁邊的字（重現回報的「x Factory」「itHub」、游標吃掉段落）
    const old = planMasks(boxes, unreadableCandidates(boxes), 1, frame, { luma: lumaOf(boxes) });
    const hit = (ms: MaskRect[]) => sorted(readable.filter((b) => ms.some((m) => overlap(m, b) > 0)).map((b) => b.id));
    expect(hit(old)).toEqual(['bm1', 'bm2', 'p']);
    // v1：沒有遮罩，所以沒有墨色擴張
    expect(hit(v1Plan(boxes).masks)).toEqual([]);
  });

  it('known residual (fail-closed digit rule, PM 12-17): a bookmark name that starts with digits still masks with its favicon', () => {
    const boxes = [bx('fav', '', 12, 52, 16), bx('bm', '104 Jobs', 29, 52, 60)];
    const { un, masks } = v1Plan(boxes);
    expect(un.kept.map((c) => c.boxId)).toEqual(['fav']);
    expect(masks.some((m) => overlap(m, boxes[1]!) > 0)).toBe(true);
  });
});

describe('fail-closed (PM 12-18 ruling ②): the percentage exclusion only applies to neighbour candidates', () => {
  // 百分比（折扣 -75%）和時間、日期一樣，在數字片段鄰接候選這條路徑一律排除（核心向量 N3）；
  // 但 scope 本身遮的百分比（自己帳戶的報酬率，finance 區域裡的自己的錢）照遮：worker 的 cands = scope.candidates ∪ extra。
  const ctx = { frameWidth: 1920, frameHeight: 1080, dpiScale: 1, locale: 'zh-TW' };
  const b = (id: string, text: string, x: number, y: number, w: number): TextBox => ({ id, text, rect: { x, y, w, h: 20 }, confidence: text ? 0.96 : 0, fontPx: 16 });
  // 合成的自己的投資帳戶：報酬率的值左邊緊貼一個讀不出字的框（百分比在開頭那一側，排除會生效的位置）
  const invest = (): TextBox[] => [
    b('t', '我的投資帳戶', 40, 40, 120),
    b('l1', '未實現損益', 40, 100, 90), b('v1', '+12,480', 160, 100, 80),
    b('l2', '報酬率', 40, 140, 60), b('u', '', 104, 140, 40), b('pct', '+12.35%', 148, 140, 70),
    b('l3', '總市值', 40, 180, 60), b('v3', 'NT$ 113,500', 160, 180, 110),
  ];

  it('a scope-masked rate of return beside an unreadable box stays masked', () => {
    expect(percentNumber('+12.35%', 'head')).toBe(true);
    const boxes = invest();
    const { decisions, page } = explain(boxes, ctx);
    const scope = applyScopeV1(boxes, decisions, page, ctx);
    expect(scope.candidates.some((c) => c.boxId === 'pct')).toBe(true);
    for (const amounts of [FAIL_CLOSED_AMOUNTS, amountContext(scope.outRegions)]) {
      const scan = digitNeighborScan(boxes, amounts);
      // 鄰接路徑排除了這個百分比……
      expect(scan.cands.map((c) => c.boxId)).not.toContain('pct');
      // ……但最後送進 planMasks 的候選仍然遮住它（和 worker 同一串）
      const masks = planMasks(boxes, stripSpans([...scope.candidates, ...scan.cands]), 1, FRAME);
      expect(rectCoveredByMasks(boxes.find((x) => x.id === 'pct')!.rect, masks), String(amounts === FAIL_CLOSED_AMOUNTS)).toBe(true);
    }
    expect(webPlan(boxes, ctx).masks.length).toBeGreaterThan(0);
    expect(rectCoveredByMasks(boxes.find((x) => x.id === 'pct')!.rect, webPlan(boxes, ctx).masks)).toBe(true);
  });

  it('a bare discount percentage beside an unreadable box is not a neighbour candidate (core vector N3)', () => {
    const boxes = [b('u', '', 40, 300, 40), b('d', '-75%', 84, 300, 50)];
    expect(digitNeighborScan(boxes).cands).toEqual([]);
    expect([...digitNeighborScan(boxes).keptUnreadable]).toEqual([]);
  });
});
