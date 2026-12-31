// v1.8a.1 inputRects 介面（前端設計 §5.1、PM 12-19 D1：新增遮罩要放在開關後面）。applyScopeV1 的 opts.inputRects／inputRectMode。
// 帳號、人名都是虛構的合成值。
import { describe, expect, it } from 'vitest';
import { applyScopeV1, explain, regionOf, SCOPE_REASONS, type Rect, type TextBox } from '../src/index.js';
import { loadVector } from './helpers.js';

type Ctx = { frameWidth: number; frameHeight: number };
type RegionCase = { name: string; ctx: Ctx; boxes: TextBox[] };
const V = loadVector<{ regions: RegionCase[] }>('scope/v1-regions.json');

const CTX = { frameWidth: 1786, frameHeight: 1161 };
const H = 18;
const cw = (t: string): number => Math.max(H, Math.round([...t].reduce((s, c) => s + (/[\u0000-\u00ff]/.test(c) ? 0.55 * H : H), 0)));
const T = (id: string, text: string, x: number, y: number, h = H, confidence = 0.97): TextBox => ({ id, text, confidence, fontPx: h, rect: { x, y, w: cw(text) * (h / H), h } });
const U = (id: string, x: number, y: number, w = H, h = H): TextBox => ({ id, text: '', confidence: 0, fontPx: h, rect: { x, y, w, h } });
/** 包住一個框的輸入框外框（左右各多 12 px、上下各多 8 px）。 */
const around = (b: TextBox, w?: number): Rect => ({ x: b.rect.x - 12, y: b.rect.y - 8, w: w ?? b.rect.w + 24, h: b.rect.h + 16 });
const run = (boxes: TextBox[], ctx: Ctx, opts?: Parameters<typeof applyScopeV1>[4]) => {
  const { decisions, page } = explain(boxes, ctx);
  return { decisions, scope: opts ? applyScopeV1(boxes, decisions, page, ctx, opts) : applyScopeV1(boxes, decisions, page, ctx) };
};
const reasons = (s: ReturnType<typeof applyScopeV1>) => new Map(s.candidates.map((c) => [c.boxId, c.reason]));

describe('v1.8a.1 inputRects：開關關閉時和 v1.8a 位元相同', () => {
  it('不傳、空陣列、只給模式、全是無效的框：每個向量頁的結果都和不傳 opts 一樣', () => {
    const bad: Rect[] = [{ x: Number.NaN, y: 0, w: 10, h: 10 }, { x: 0, y: 0, w: -5, h: 10 }, { x: 0, y: 0, w: 10, h: 0 }, { x: 5000, y: 5000, w: 10, h: 10 }];
    for (const c of V.regions) {
      const { decisions, page } = explain(c.boxes, c.ctx);
      const off = JSON.stringify(applyScopeV1(c.boxes, decisions, page, c.ctx));
      for (const opts of [{}, { inputRects: [] }, { inputRectMode: 'add' as const }, { inputRects: [], inputRectMode: 'recall' as const }, { inputRects: bad }])
        expect(JSON.stringify(applyScopeV1(c.boxes, decisions, page, c.ctx, opts)), `${c.name} ${JSON.stringify(opts)}`).toBe(off);
    }
  });
  it('沒有 inputRects 時不會出現 SCOPE_INPUT_RECT，也不會有 input 區域', () => {
    for (const c of V.regions) {
      const { scope } = run(c.boxes, c.ctx);
      expect(scope.candidates.some((q) => q.reason === SCOPE_REASONS.INPUT_RECT), c.name).toBe(false);
      expect(scope.regions.some((r) => r.kind === 'input'), c.name).toBe(false);
    }
  });
});

describe('v1.8a.1 inputRects：add（PM 12-19 D1）和 recall', () => {
  // 設定頁（不是填寫頁、不是登入頁）：v1.8a 認不出輸入框，框裡沒有形狀的值會放掉
  const page = () => {
    const title = T('title', '帳戶設定', 60, 40, 24);
    const lUser = T('l_user', '顯示代號', 60, 140), vUser = T('v_user', 'Tidewater', 260, 140);
    // 標籤不是姓名類（v1.8a P0 起「姓名」旁的人名不用框也照遮）：「暱稱」旁的人名 v1.8a 放掉、框收回
    const lName = T('l_name', '暱稱', 60, 200), vName = T('v_name', '林雅婷', 260, 200);
    const ph = T('ph', '請輸入暱稱', 260, 260);
    const btn = T('btn', '儲存', 260, 330);
    const dots = U('dots', 262, 400, 160, H);
    const note = T('note', '變更後需要重新登入', 60, 470);
    return { boxes: [title, lUser, vUser, lName, vName, ph, btn, dots, note], vUser, vName, ph, btn, dots };
  };

  it('add：框裡沒遮的值補 SCOPE_INPUT_RECT；v1.7a.1 遮、v1.8a 放掉的人名收回；placeholder、按鈕不遮；讀不出字的框由 input 區域遮', () => {
    const p = page();
    const rects = [around(p.vUser, 300), around(p.vName, 300), around(p.ph, 300), around(p.btn), around(p.dots)];
    const off = run(p.boxes, CTX).scope, add = run(p.boxes, CTX, { inputRects: rects, inputRectMode: 'add' }).scope;
    const r0 = reasons(off), r1 = reasons(add);
    expect(r0.has('v_user')).toBe(false);
    expect(r1.get('v_user')).toBe(SCOPE_REASONS.INPUT_RECT);
    // 人名：v1.7a.1 有遮（NAME_PATTERN），v1.8a 沒有形狀放掉；在輸入框裡 → 用原本的理由收回
    expect(r0.has('v_name')).toBe(false);
    expect(off.released.some((r) => r.boxId === 'v_name' && r.why === 'no_shape')).toBe(true);
    expect(r1.get('v_name')).toBe('NAME_PATTERN');
    expect(add.released.some((r) => r.boxId === 'v_name')).toBe(false);
    for (const id of ['ph', 'btn', 'title', 'note', 'l_user', 'l_name']) expect(r1.has(id), id).toBe(false);
    for (const id of ['v_user', 'v_name', 'dots']) expect(add.inputBoxIds?.includes(id), id).toBe(true);
    expect(add.inputBoxIds).not.toContain('ph');
    expect(regionOf(p.dots, off.regions)).toBe(null);
    expect(regionOf(p.dots, add.regions)).toBe('input:4');
    expect(add.regions.find((r) => r.id === 'input:0')).toEqual({ id: 'input:0', kind: 'input', rect: rects[0], seedBoxIds: ['v_user'] });
    // judgeRegions 不變（input 不是 field，不牽動欄位歸屬和類型）
    expect(add.judgeRegions).toEqual(off.judgeRegions);
    expect(add.fieldValues).toEqual(off.fieldValues);
  });

  it('recall：只收回 v1.7a.1 遮的（人名），不補 SCOPE_INPUT_RECT，讀不出字的框不加新區域', () => {
    const p = page();
    const rects = [around(p.vUser, 300), around(p.vName, 300), around(p.dots)];
    const off = run(p.boxes, CTX).scope, rec = run(p.boxes, CTX, { inputRects: rects, inputRectMode: 'recall' }).scope;
    const r1 = reasons(rec);
    expect(r1.get('v_name')).toBe('NAME_PATTERN');
    expect(r1.has('v_user')).toBe(false);
    expect(rec.candidates.some((c) => c.reason === SCOPE_REASONS.INPUT_RECT)).toBe(false);
    expect(rec.regions.some((r) => r.kind === 'input')).toBe(false);
    expect(regionOf(p.dots, rec.regions)).toBe(regionOf(p.dots, off.regions));
  });

  it('歸屬：交集 ≥ 0.6 而且垂直中心在框裡；跨兩個框取交集大的', () => {
    const a = T('a', 'Saltmarsh', 300, 200), b = T('b', 'Brightfern', 300, 300), c = T('c', 'Coppervale', 300, 400), d = T('d', 'Lindenhall', 600, 500);
    const boxes = [T('title', '偏好設定', 60, 40, 24), a, b, c, d];
    const half: Rect = { x: a.rect.x + a.rect.w / 2, y: a.rect.y - 8, w: 400, h: a.rect.h + 16 }; // 只蓋住 a 的一半
    const low: Rect = { x: b.rect.x - 12, y: b.rect.y + b.rect.h * 0.6, w: 300, h: 60 }; // 蓋住 b 的下面 40%，中心不在框裡
    const tall: Rect = { x: c.rect.x - 12, y: c.rect.y - 8, w: 300, h: c.rect.h + 16 };
    const big: Rect = { x: d.rect.x - 12, y: d.rect.y - 8, w: d.rect.w * 0.7 + 12, h: d.rect.h + 16 }, rest: Rect = { x: d.rect.x + d.rect.w * 0.2, y: d.rect.y - 8, w: 400, h: d.rect.h + 16 };
    const { scope } = run(boxes, CTX, { inputRects: [half, low, tall, big, rest], inputRectMode: 'add' });
    const r = reasons(scope);
    expect(r.has('a'), 'a').toBe(false);
    expect(r.has('b'), 'b').toBe(false);
    expect(r.get('c'), 'c').toBe(SCOPE_REASONS.INPUT_RECT);
    expect(r.get('d'), 'd').toBe(SCOPE_REASONS.INPUT_RECT);
    expect(scope.regions.find((q) => q.id === 'input:4')?.seedBoxIds).toEqual(['d']);
    expect(scope.regions.find((q) => q.id === 'input:3')?.seedBoxIds).toEqual([]);
  });

  it('add：v1.7a.1 放行的值（公司 email，public_contact）在輸入框裡也遮，放行紀錄拿掉；recall 照放', () => {
    const mail = T('mail', 'service@harborlane.example', 260, 200);
    const boxes = [T('title', '聯絡我們', 60, 40, 24), T('l_mail', '客服信箱', 60, 200), mail, T('btn', '送出', 260, 300)];
    const off = run(boxes, CTX).scope;
    expect(off.released.find((r) => r.boxId === 'mail')?.why).toBe('public_contact');
    const add = run(boxes, CTX, { inputRects: [around(mail)], inputRectMode: 'add' }).scope;
    expect(reasons(add).get('mail')).toBe(SCOPE_REASONS.INPUT_RECT);
    expect(add.released.some((r) => r.boxId === 'mail')).toBe(false);
    const rec = run(boxes, CTX, { inputRects: [around(mail)], inputRectMode: 'recall' }).scope;
    expect(reasons(rec).has('mail')).toBe(false);
    expect(rec.released.find((r) => r.boxId === 'mail')?.why).toBe('public_contact');
  });

  it('框超出影格：夾在影格內', () => {
    const v = T('v', 'Tidewater', 1700, 1130);
    const { scope } = run([T('title', '設定', 60, 40, 24), v], CTX, { inputRects: [{ x: 1690, y: 1120, w: 400, h: 100 }], inputRectMode: 'add' });
    expect(scope.regions.find((q) => q.id === 'input:0')?.rect).toEqual({ x: 1690, y: 1120, w: 96, h: 41 });
    expect(reasons(scope).get('v')).toBe(SCOPE_REASONS.INPUT_RECT);
  });
});

describe('v1.8a.1 inputRects：不變量（每個向量頁，每個框都當成輸入框的壓力測試）', () => {
  it('add 多出來的遮罩只有 SCOPE_INPUT_RECT 和收回的 v1.7a.1 遮罩；recall 只收回；placeholder、按鈕、欄位標籤不會變成 SCOPE_INPUT_RECT', () => {
    for (const c of V.regions) {
      const { decisions, page } = explain(c.boxes, c.ctx);
      const explainMasked = new Set(decisions.filter((d) => d.action === 'mask').map((d) => d.boxId));
      const off = applyScopeV1(c.boxes, decisions, page, c.ctx);
      const offIds = new Set(off.candidates.map((q) => q.boxId));
      const scopeReasons = new Set<string>(Object.values(SCOPE_REASONS));
      const rects = c.boxes.map((b) => around(b));
      const add = applyScopeV1(c.boxes, decisions, page, c.ctx, { inputRects: rects, inputRectMode: 'add' });
      const rec = applyScopeV1(c.boxes, decisions, page, c.ctx, { inputRects: rects, inputRectMode: 'recall' });
      const labels = new Set([...(off.loginLabelIds ?? []), ...off.judgeRegions.filter((r) => r.kind === 'field').flatMap((r) => r.seedBoxIds)]);
      for (const q of add.candidates) {
        if (offIds.has(q.boxId)) continue;
        expect(q.reason === SCOPE_REASONS.INPUT_RECT || explainMasked.has(q.boxId) || scopeReasons.has(q.reason), `${c.name} add ${q.boxId} ${q.reason}`).toBe(true);
        if (q.reason === SCOPE_REASONS.INPUT_RECT) expect(labels.has(q.boxId), `${c.name} label ${q.boxId}`).toBe(false);
      }
      for (const q of rec.candidates) {
        expect(q.reason, `${c.name} recall ${q.boxId}`).not.toBe(SCOPE_REASONS.INPUT_RECT);
        if (!offIds.has(q.boxId)) expect(explainMasked.has(q.boxId) || scopeReasons.has(q.reason), `${c.name} recall ${q.boxId}`).toBe(true);
      }
      // recall 的讀不出字區域 ⊆ v1.7a.1 的區域（只多出和框的交集，種類照原區域）
      expect(rec.regions.some((r) => r.kind === 'input'), c.name).toBe(false);
      // off 的遮罩 add、recall 都還在（inputRects 只會加遮）
      for (const id of offIds) {
        expect(add.candidates.some((q) => q.boxId === id), `${c.name} add lost ${id}`).toBe(true);
        expect(rec.candidates.some((q) => q.boxId === id), `${c.name} recall lost ${id}`).toBe(true);
      }
      for (const r of off.regions) {
        expect(add.regions.some((q) => q.id === r.id), `${c.name} add lost region ${r.id}`).toBe(true);
        expect(rec.regions.some((q) => q.id === r.id), `${c.name} recall lost region ${r.id}`).toBe(true);
      }
    }
  });
});
