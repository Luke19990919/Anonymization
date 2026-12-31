// v1.8b 逐框 add（前端 12-31 介面協議）：InputRect.add、SCOPE_INPUT_RECT_LOCKED、inputRectMode 預設 'recall'。
// 帳號、人名都是虛構的合成值。
import { describe, expect, it } from 'vitest';
import { applyScopeV1, explain, regionOf, SCOPE_REASONS, type InputRect, type Rect, type TextBox } from '../src/index.js';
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
const lock = (r: Rect, add = true): InputRect => ({ ...r, add });
const run = (boxes: TextBox[], ctx: Ctx, opts?: Parameters<typeof applyScopeV1>[4]) => {
  const { decisions, page } = explain(boxes, ctx);
  return opts ? applyScopeV1(boxes, decisions, page, ctx, opts) : applyScopeV1(boxes, decisions, page, ctx);
};
const reasons = (s: ReturnType<typeof applyScopeV1>) => new Map(s.candidates.map((c) => [c.boxId, c.reason]));
const S = (v: unknown): string => JSON.stringify(v);

// 設定頁（不是填寫頁、不是登入頁）：提示字、按鈕字在 v1.8a.1 add 都排除
const page = () => {
  const title = T('title', '帳戶設定', 60, 40, 24);
  const lUser = T('l_user', '顯示代號', 60, 140), vUser = T('v_user', 'Tidewater', 260, 140);
  const ph = T('ph', '請輸入暱稱', 260, 260);
  const btn = T('btn', '儲存', 260, 330);
  const dots = U('dots', 262, 400, 160, H);
  const note = T('note', '變更後需要重新登入', 60, 470);
  return { boxes: [title, lUser, vUser, ph, btn, dots, note], lUser, vUser, ph, btn, dots, note };
};

describe('v1.8b：inputRectMode 預設改成 recall', () => {
  it('不指定模式 = 明寫 recall（每個向量頁，每個框都當成輸入框）；不會出現 SCOPE_INPUT_RECT 或 _LOCKED', () => {
    for (const c of V.regions) {
      const { decisions, page: pg } = explain(c.boxes, c.ctx);
      const rects = c.boxes.map((b) => around(b));
      const def = applyScopeV1(c.boxes, decisions, pg, c.ctx, { inputRects: rects });
      expect(S(def), c.name).toBe(S(applyScopeV1(c.boxes, decisions, pg, c.ctx, { inputRects: rects, inputRectMode: 'recall' })));
      for (const q of def.candidates) {
        expect(q.reason, `${c.name} ${q.boxId}`).not.toBe(SCOPE_REASONS.INPUT_RECT);
        expect(q.reason, `${c.name} ${q.boxId}`).not.toBe(SCOPE_REASONS.INPUT_RECT_LOCKED);
      }
      expect(def.regions.some((r) => r.kind === 'input'), c.name).toBe(false);
    }
  });
});

describe('v1.8b：沒有 add 的框和 v1.8a.1 位元相同', () => {
  it('add 欄位不存在、或明寫 undefined：add、recall 兩種全域模式都和純 Rect 相同', () => {
    for (const c of V.regions) {
      const { decisions, page: pg } = explain(c.boxes, c.ctx);
      const rects = c.boxes.map((b) => around(b));
      // exactOptionalPropertyTypes 不允許明寫 undefined；從 JS 或結構複製來的物件還是可能帶著，執行期要和沒有欄位相同
      const undef = rects.map((r) => ({ ...r, add: undefined })) as unknown as InputRect[];
      for (const mode of ['add', 'recall'] as const)
        expect(S(applyScopeV1(c.boxes, decisions, pg, c.ctx, { inputRects: undef, inputRectMode: mode })), `${c.name} ${mode}`).toBe(S(applyScopeV1(c.boxes, decisions, pg, c.ctx, { inputRects: rects, inputRectMode: mode })));
    }
  });
  it('add: false 的框照 recall：全域 add 下每框都 add:false = 全域 recall', () => {
    for (const c of V.regions) {
      const { decisions, page: pg } = explain(c.boxes, c.ctx);
      const rects = c.boxes.map((b) => around(b));
      const off = applyScopeV1(c.boxes, decisions, pg, c.ctx, { inputRects: rects.map((r) => lock(r, false)), inputRectMode: 'add' });
      expect(S(off), c.name).toBe(S(applyScopeV1(c.boxes, decisions, pg, c.ctx, { inputRects: rects, inputRectMode: 'recall' })));
    }
  });
});

describe('v1.8b：驗收 — 全部上鎖 ⊇ v1.8a.1 add', () => {
  it('每個向量頁：add 的遮罩和區域，全部上鎖時都還在；多出來的只有 SCOPE_INPUT_RECT_LOCKED', () => {
    let extra = 0;
    for (const c of V.regions) {
      const { decisions, page: pg } = explain(c.boxes, c.ctx);
      const rects = c.boxes.map((b) => around(b));
      const add = applyScopeV1(c.boxes, decisions, pg, c.ctx, { inputRects: rects, inputRectMode: 'add' });
      const locked = applyScopeV1(c.boxes, decisions, pg, c.ctx, { inputRects: rects.map((r) => lock(r)) });
      // 一個框可能有好幾個候選（不同理由），用「框|理由」比對
      const lr = reasons(locked);
      const lp = new Set(locked.candidates.map((q) => `${q.boxId}|${q.reason}`));
      const ap = new Set(add.candidates.map((q) => `${q.boxId}|${q.reason === SCOPE_REASONS.INPUT_RECT ? SCOPE_REASONS.INPUT_RECT_LOCKED : q.reason}`));
      // add 的 SCOPE_INPUT_RECT 在上鎖時換成 _LOCKED；其他理由不變
      for (const p of ap) expect(lp.has(p), `${c.name} locked lost ${p}`).toBe(true);
      // 多出來的：_LOCKED，或規則本來就遮的（上鎖的框裡的字算輸入框內容，形狀原則保留 v1.7a.1 的遮罩）
      const ruleMasked = new Set(decisions.filter((d) => d.action === 'mask').map((d) => `${d.boxId}|${d.reason}`));
      for (const p of lp) {
        if (ap.has(p)) continue;
        expect(p.endsWith(`|${SCOPE_REASONS.INPUT_RECT_LOCKED}`) || ruleMasked.has(p), `${c.name} extra ${p}`).toBe(true);
        extra++;
      }
      expect(S(locked.regions), c.name).toBe(S(add.regions.map((r) => (r.kind === 'input' ? { ...r, seedBoxIds: locked.regions.find((q) => q.id === r.id)?.seedBoxIds } : r))));
      for (const r of add.regions.filter((q) => q.kind === 'input')) {
        const l = locked.regions.find((q) => q.id === r.id)!;
        for (const id of r.seedBoxIds) expect(l.seedBoxIds, `${c.name} ${r.id}`).toContain(id);
      }
      // 上鎖時 inputBoxIds 也是超集合（scopeFilterCandidates 只會多保留）
      for (const id of add.inputBoxIds ?? []) expect(locked.inputBoxIds, `${c.name} inputBoxIds ${id}`).toContain(id);
      // 放行紀錄裡不會有被上鎖遮回來的框
      for (const r of locked.released) expect(lr.has(r.boxId), `${c.name} released+kept ${r.boxId}`).toBe(false);
    }
    // 壓力測試要真的有提示字、按鈕字或標籤被上鎖遮到（不然這條測不到排除被拿掉）
    expect(extra).toBeGreaterThan(0);
  });
});

describe('v1.8b：上鎖的框裡一律遮，沒上鎖的框照 recall', () => {
  it('提示字、按鈕字在上鎖的框裡遮成 SCOPE_INPUT_RECT_LOCKED；v1.8a.1 add 不遮；沒上鎖的同一種字不遮', () => {
    const p = page();
    const add = run(p.boxes, CTX, { inputRects: [around(p.ph, 300), around(p.btn)], inputRectMode: 'add' });
    expect(reasons(add).has('ph')).toBe(false);
    expect(reasons(add).has('btn')).toBe(false);
    const mixed = run(p.boxes, CTX, { inputRects: [lock(around(p.ph, 300)), around(p.btn)] });
    const r = reasons(mixed);
    expect(r.get('ph')).toBe(SCOPE_REASONS.INPUT_RECT_LOCKED);
    expect(r.has('btn')).toBe(false);
    expect(mixed.inputBoxIds).toContain('ph');
    expect(mixed.inputBoxIds ?? []).not.toContain('btn');
    expect(mixed.regions.find((q) => q.id === 'input:0')).toEqual({ id: 'input:0', kind: 'input', rect: around(p.ph, 300), seedBoxIds: ['ph'] });
    expect(mixed.regions.some((q) => q.id === 'input:1')).toBe(false);
    expect(mixed.released.some((q) => q.boxId === 'ph')).toBe(false);
  });

  it('框外面的標籤：幾何歸屬照舊（垂直中心不在框裡、交集 < 0.6 都不算）', () => {
    const p = page();
    // 框只蓋住值，標籤在左邊框外
    const s = run(p.boxes, CTX, { inputRects: [lock(around(p.vUser, 300))] });
    const r = reasons(s);
    expect(r.get('v_user')).toBe(SCOPE_REASONS.INPUT_RECT_LOCKED);
    expect(r.has('l_user')).toBe(false);
    // 框蓋住標籤的下面 40%（中心不在框裡）
    const low: InputRect = { x: p.note.rect.x - 12, y: p.note.rect.y + p.note.rect.h * 0.6, w: 400, h: 60, add: true };
    expect(reasons(run(p.boxes, CTX, { inputRects: [low] })).has('note')).toBe(false);
    // 框只蓋住一半寬
    const half: InputRect = { x: p.note.rect.x + p.note.rect.w / 2, y: p.note.rect.y - 8, w: 600, h: p.note.rect.h + 16, add: true };
    expect(reasons(run(p.boxes, CTX, { inputRects: [half] })).has('note')).toBe(false);
  });

  it('上鎖的框蓋住標籤（浮動標籤）：標籤也遮', () => {
    const p = page();
    const s = run(p.boxes, CTX, { inputRects: [lock({ x: p.lUser.rect.x - 12, y: p.lUser.rect.y - 8, w: 500, h: p.lUser.rect.h + 16 })] });
    const r = reasons(s);
    expect(r.get('l_user')).toBe(SCOPE_REASONS.INPUT_RECT_LOCKED);
    expect(r.get('v_user')).toBe(SCOPE_REASONS.INPUT_RECT_LOCKED);
  });

  it('讀不出字的框：上鎖 → input 區域遮；沒上鎖（recall）→ 不加 input 區域', () => {
    const p = page();
    expect(regionOf(p.dots, run(p.boxes, CTX, { inputRects: [lock(around(p.dots))] }).regions)).toBe('input:0');
    expect(regionOf(p.dots, run(p.boxes, CTX, { inputRects: [around(p.dots)] }).regions)).toBe(null);
  });

  it('規則已經遮的框在上鎖的框裡：保留原本的理由', () => {
    const mail = T('mail', 'kx27.harbor@mailbox.example', 260, 200);
    const boxes = [T('title', '個人設定', 60, 40, 24), T('l_mail', '備用信箱', 60, 200), mail];
    const off = reasons(run(boxes, CTX));
    expect(off.has('mail')).toBe(true);
    expect(reasons(run(boxes, CTX, { inputRects: [lock(around(mail))] })).get('mail')).toBe(off.get('mail'));
  });

  it('清理掉的無效框不會讓 add 錯位：add 跟著原本的框走', () => {
    const p = page();
    const bad: InputRect = { x: Number.NaN, y: 0, w: 10, h: 10, add: true };
    const s = run(p.boxes, CTX, { inputRects: [bad, around(p.btn), lock(around(p.ph, 300))] });
    const r = reasons(s);
    expect(r.get('ph')).toBe(SCOPE_REASONS.INPUT_RECT_LOCKED);
    expect(r.has('btn')).toBe(false);
    // 清理後的索引：btn 的框是 0、ph 的框是 1
    expect(s.regions.find((q) => q.kind === 'input')?.id).toBe('input:1');
  });

  it('文字框跨兩個框：取交集大的；被排除的字（提示字）只會歸到上鎖的框', () => {
    const p = page();
    // 兩個框都蓋住 ph：左邊上鎖、交集小；右邊沒上鎖、交集大
    const left: InputRect = { x: p.ph.rect.x - 12, y: p.ph.rect.y - 8, w: 12 + p.ph.rect.w * 0.7, h: p.ph.rect.h + 16, add: true };
    const right: Rect = { x: p.ph.rect.x - 12, y: p.ph.rect.y - 8, w: p.ph.rect.w + 24, h: p.ph.rect.h + 16 };
    const s = run(p.boxes, CTX, { inputRects: [left, right] });
    // 提示字不能歸到沒上鎖的框，所以歸到左邊上鎖的框（交集 0.7 ≥ 0.6）
    expect(reasons(s).get('ph')).toBe(SCOPE_REASONS.INPUT_RECT_LOCKED);
    expect(s.regions.find((q) => q.id === 'input:0')?.seedBoxIds).toEqual(['ph']);
  });
});

describe('v1.8b：recall 的交集區域只給沒上鎖的框', () => {
  it('每個向量頁，單數框上鎖：「<區域>~inputN」只出現在沒上鎖的 N，而且和全部 recall 時那些 N 的交集相同；上鎖的框是 input:N', () => {
    let seen = 0;
    const re = /~input(\d+)$/;
    for (const c of V.regions) {
      const { decisions, page: pg } = explain(c.boxes, c.ctx);
      const rects = c.boxes.map((b) => around(b));
      const rec = applyScopeV1(c.boxes, decisions, pg, c.ctx, { inputRects: rects });
      const mixed = applyScopeV1(c.boxes, decisions, pg, c.ctx, { inputRects: rects.map((r, i) => (i % 2 ? lock(r) : r)) });
      const recX = rec.regions.filter((r) => re.test(r.id));
      seen += recX.length;
      const mixX = mixed.regions.filter((r) => re.test(r.id));
      for (const r of mixX) expect(Number(re.exec(r.id)![1]) % 2, `${c.name} ${r.id} 上鎖的框不該有 recall 交集`).toBe(0);
      expect(S(mixX), c.name).toBe(S(recX.filter((r) => Number(re.exec(r.id)![1]) % 2 === 0)));
      for (const r of mixed.regions.filter((q) => q.kind === 'input')) expect(Number(r.id.slice('input:'.length)) % 2, `${c.name} ${r.id}`).toBe(1);
    }
    // 向量頁要真的有 recall 交集（不然這條測不到）
    expect(seen).toBeGreaterThan(0);
  });

  it('全域 add（沒有 add 旗標）：不產生 recall 交集區域', () => {
    for (const c of V.regions) {
      const { decisions, page: pg } = explain(c.boxes, c.ctx);
      const add = applyScopeV1(c.boxes, decisions, pg, c.ctx, { inputRects: c.boxes.map((b) => around(b)), inputRectMode: 'add' });
      expect(add.regions.filter((r) => /~input\d+$/.test(r.id)).map((r) => r.id), c.name).toEqual([]);
    }
  });
});

describe('v1.8b：全域 add 和 add:false 混用', () => {
  it('雙數框 add:false（recall）、單數框照全域 add：「~inputN」只出現在雙數 N，和全部 recall 時那些 N 相同', () => {
    const re = /~input(\d+)$/;
    let seen = 0;
    for (const c of V.regions) {
      const { decisions, page: pg } = explain(c.boxes, c.ctx);
      const rects = c.boxes.map((b) => around(b));
      const rec = applyScopeV1(c.boxes, decisions, pg, c.ctx, { inputRects: rects });
      const mixed = applyScopeV1(c.boxes, decisions, pg, c.ctx, { inputRects: rects.map((r, i) => (i % 2 ? r : lock(r, false))), inputRectMode: 'add' });
      const want = rec.regions.filter((r) => re.test(r.id) && Number(re.exec(r.id)![1]) % 2 === 0);
      seen += rec.regions.filter((r) => re.test(r.id) && Number(re.exec(r.id)![1]) % 2 === 1).length;
      expect(S(mixed.regions.filter((r) => re.test(r.id))), c.name).toBe(S(want));
      for (const r of mixed.regions.filter((q) => q.kind === 'input')) expect(Number(r.id.slice('input:'.length)) % 2, `${c.name} ${r.id}`).toBe(1);
      // 單數框是舊的 add：SCOPE_INPUT_RECT，不是 _LOCKED
      expect(mixed.candidates.some((q) => q.reason === SCOPE_REASONS.INPUT_RECT_LOCKED), c.name).toBe(false);
    }
    // 單數框在全部 recall 時要真的有交集，突變（add 框也做交集）才測得到
    expect(seen).toBeGreaterThan(0);
  });
});
