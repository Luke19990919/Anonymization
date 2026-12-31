// v1.8.2 修正 B：上鎖的證據（E1 原地變長、E2 游標）、位置對應、解除，以及交給核心的 add。
// 幾何取自 QA raw 的實際 det 框和偵測到的外框（第 46 頁 c1、第 30 頁 DPR 2「重新計時」），字都是合成假資料。
import { describe, expect, it } from 'vitest';
import { applyScopeV1, explain, SCOPE_REASONS, type Rect, type TextBox } from '@anon/privacy-core';
import { InputLocks, LOCK_RULES, caretIn, scopeInputRects, textIn, type LockObs } from '../src/sender/input-locks';

// 第 46 頁 c1：墨跡那一輪找到的外框（QA PNG 實測）和 det 框的左緣、上緣、高
const C1: Rect = { x: 1554, y: 784, w: 298, h: 31 };
const C1_DET = { x: 1558, y: 785, h: 26 };
// 第 30 頁 DPR 2「重新計時」：v1.8.2 驗收時偵測到的外框和 det 框
const P30: Rect = { x: 1247, y: 72, w: 79, h: 25 };
const P30_DET = { x: 1249, y: 71, w: 63, h: 24 };

/** 一個框、框裡一段字（寬 textW，0 = 沒字） */
const ob = (r: Rect, det: { x: number; h: number }, textW: number, opts: { nDet?: number; caret?: boolean; dx?: number } = {}): LockObs => ({
  ...r,
  textL: textW ? det.x : null,
  textR: textW ? det.x + textW : null,
  nDet: textW ? (opts.nDet ?? 1) : 0,
  minH: textW ? det.h : 0,
  caret: opts.caret ?? false,
});
/** 每 0.5 秒分析一幀（和實際的分析間隔接近） */
const frames = (seq: LockObs[][], locks = new InputLocks(), dt = 500, t0 = 0) => seq.map((obs, k) => locks.update(t0 + k * dt, obs).locked);
const c1 = (w: number, o?: Parameters<typeof ob>[3]) => ob(C1, C1_DET, w, o);
const btn = (w: number, o?: Parameters<typeof ob>[3]) => ob(P30, P30_DET, w, o);

describe('正例：第 46 頁 c1', () => {
  it('從空白開始打字：空白兩幀後出現字 → 當幀上鎖（貼上或第一個字）', () => {
    const r = frames([[c1(0)], [c1(0)], [c1(14)]]);
    expect(r.map((x) => x[0])).toEqual([false, false, true]);
  });

  it('在已經有字的框裡繼續打：右緣往右增長兩次 → 第二次增長的那一幀上鎖', () => {
    const r = frames([[c1(100)], [c1(114)], [c1(128)]]);
    expect(r.map((x) => x[0])).toEqual([false, false, true]);
  });

  it('英文一次只多一個字（每幀 +7 px，小於門檻 13）：跟上一次明顯變化比，兩幀累積一次增長 → 128 px 那一幀上鎖', () => {
    const r = frames([[c1(100)], [c1(107)], [c1(114)], [c1(121)], [c1(128)]]);
    expect(r.map((x) => x[0])).toEqual([false, false, false, false, true]);
  });

  it('上鎖後失焦（沒有游標、字不再變）：10 秒後仍然上鎖', () => {
    const seq = [[c1(0)], [c1(0)], [c1(14)], [c1(28)], ...Array.from({ length: 20 }, () => [c1(28)])];
    expect(frames(seq).at(-1)).toEqual([true]);
  });

  it('上鎖後捲動（同尺寸，位置往上 120 px）：跟著移，仍然上鎖', () => {
    const locks = new InputLocks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    const moved = { ...c1(14), y: C1.y - 120 };
    expect(locks.update(2000, [moved]).locked).toEqual([true]);
  });

  it('清空欄位：框裡沒字連續 2 秒 → 解除；之後出現提示字（從空白增長）會再上鎖（PM 接受：提示字被遮 2 秒以上）', () => {
    const locks = new InputLocks();
    const r = frames([[c1(0)], [c1(0)], [c1(14)], [c1(0)], [c1(0)], [c1(0)], [c1(0)], [c1(0)]], locks);
    expect(r.map((x) => x[0])).toEqual([true, true, true, true, true, true, true, false].map((v, i) => (i < 2 ? false : v)));
  });

  it('休眠超過 30 秒（看不見）→ 記錄丟掉；再出現時沒有證據', () => {
    const locks = new InputLocks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    let s = locks.update(1500, []).stats;
    for (let k = 4; k <= 64; k++) s = locks.update(k * 500, []).stats; // 最後看到 1000 ms，到 32000 ms
    expect(s.records).toBe(0);
    expect(locks.update(65 * 500, [c1(14)]).locked).toEqual([false]);
  });

  it('休眠：彈窗蓋住 5 秒後再出現（同位置同尺寸）→ 第一幀就繼承上鎖；休眠期間不輸出', () => {
    const locks = new InputLocks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    let s = locks.update(1500, []).stats;
    for (let k = 4; k <= 12; k++) s = locks.update(k * 500, []).stats; // 6000 ms：已經休眠
    expect(s).toMatchObject({ locked: 0, dormant: 1 });
    expect(locks.update(13 * 500, [c1(14)]).locked).toEqual([true]);
  });

  it('休眠接近 30 秒（29 秒）再出現 → 仍然繼承', () => {
    const locks = new InputLocks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    for (let k = 3; k <= 60; k++) locks.update(k * 500, []); // 最後看到 1000 ms，到 30000 ms → 29 秒
    expect(locks.update(60 * 500 + 1, [c1(14)]).locked).toEqual([true]);
  });

  it('框還在但已清空 → 2 秒後真正解除（不休眠）；之後看不見再出現，不繼承', () => {
    const locks = new InputLocks();
    frames([[c1(0)], [c1(0)], [c1(14)], [c1(0)], [c1(0)], [c1(0)], [c1(0)], [c1(0)]], locks); // 第 7 幀解除
    for (let k = 8; k <= 14; k++) locks.update(k * 500, []);
    expect(locks.update(15 * 500, [c1(30)]).locked).toEqual([false]);
  });

  it('清空中（還不到 2 秒）就看不見：沒字的框不休眠，再出現不繼承', () => {
    const locks = new InputLocks();
    frames([[c1(0)], [c1(0)], [c1(14)], [c1(0)]], locks);
    for (let k = 4; k <= 10; k++) locks.update(k * 500, []);
    expect(locks.update(11 * 500, [c1(30)]).locked).toEqual([false]);
  });

  it('休眠：同位置但尺寸不同（IoU < 0.9）→ 不繼承', () => {
    const locks = new InputLocks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    for (let k = 3; k <= 10; k++) locks.update(k * 500, []);
    const narrower = { ...c1(14), w: 240 }; // IoU = 240 / 298 ≈ 0.81
    expect(locks.update(11 * 500, [narrower]).locked).toEqual([false]);
  });

  it('休眠：同尺寸但位置不同（捲動後才露出）→ 不繼承（已知限制 11）', () => {
    const locks = new InputLocks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    for (let k = 3; k <= 10; k++) locks.update(k * 500, []);
    expect(locks.update(11 * 500, [{ ...c1(14), y: C1.y - 200 }]).locked).toEqual([false]);
  });

  it('上限：滿了先丟休眠的記錄，使用中的鎖不會被擠掉', () => {
    const many = (n: number, y0: number) => Array.from({ length: n }, (_, i) => ({ ...c1(10), x: 10 + (i % 8) * 230, y: y0 + Math.floor(i / 8) * 40, w: 200 + i, h: 30 }));
    // (1) 休眠的先丟
    const a = new InputLocks();
    frames([[c1(0)], [c1(0)], [c1(14)]], a);
    for (let k = 3; k <= 8; k++) a.update(k * 500, []); // 休眠
    const s = a.update(9 * 500, many(64, 0)).stats;
    expect(s).toMatchObject({ records: 64, dormant: 0 });
    expect(a.update(10 * 500, [c1(14)]).locked).toEqual([false]);
    // (2) 使用中的鎖留下：c1 這一幀沒被看到（還不到 2 秒，不是休眠），而且是表裡最久沒看到的，仍然不會被 70 個新框擠掉
    const b = new InputLocks();
    frames([[c1(0)], [c1(0)], [c1(14)]], b);
    b.update(1500, many(70, 0));
    expect(b.update(2000, [c1(14)]).locked).toEqual([true]);
  });

  it('換頁（PM 12-31 裁定 (a)，沒有 locks-reset）：換到沒有那個框的頁面，2 秒後解除，表裡沒有記錄', () => {
    const locks = new InputLocks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    const other = { ...btn(40) }; // 新頁面只有別的框
    const s1 = locks.update(1500, [other]).stats;
    expect(s1.locked).toBe(1); // 還不到 2 秒
    let s = s1;
    for (let k = 4; k <= 8; k++) s = locks.update(k * 500, [other]).stats;
    // c1 進入休眠（上鎖、有字、看不見）：不輸出遮罩，只等同位置同尺寸的框
    expect(s).toMatchObject({ locked: 0, dormant: 1, records: 2 });
  });

  it('同頁短暫彈窗蓋住（少於 2 秒）再出現：仍然上鎖', () => {
    const locks = new InputLocks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    for (let k = 3; k <= 5; k++) locks.update(k * 500, []); // 1.5 秒看不到
    expect(locks.update(6 * 500, [c1(14)]).locked).toEqual([true]);
  });

  it('暫停期間不計時：兩幀之間隔 30 秒（busy、hold），最多只算 maxDtMs → 不會因暫停解除', () => {
    const locks = new InputLocks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    expect(locks.update(31_000, [c1(14)]).locked).toEqual([true]);
    expect(LOCK_RULES.maxDtMs).toBeLessThan(LOCK_RULES.releaseMs);
  });

  it('reset（換頁凍結、分享結束）清空全部', () => {
    const locks = new InputLocks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    locks.reset();
    expect(locks.update(5000, [c1(14)]).locked).toEqual([false]);
  });
});

describe('反例：不得上鎖', () => {
  it('第 30 頁「重新計時」按鈕：字不變，30 幀都不上鎖', () => {
    expect(frames(Array.from({ length: 30 }, () => [btn(P30_DET.w)])).flat()).not.toContain(true);
  });

  it('會自己倒數的高亮框（寬度不變或縮短、det 框數不變）：不上鎖', () => {
    const ws = [63, 63, 63, 55, 55, 55, 47, 47, 63, 63, 55]; // 例如 59→10 同寬、10→9 變短、到 0 後重設
    expect(frames(ws.map((w) => [btn(w)])).flat()).not.toContain(true);
  });

  it('往上數的計時器：增長之間隔很久（9→10、99→100，超過 growWindowMs）→ 不上鎖', () => {
    const locks = new InputLocks();
    // 多一位數約多 0.55 字高（> 門檻 12）：第一次增長在第 20 幀，第二次在 90 秒後
    const seq: number[] = [...Array(20).fill(40), ...Array(180).fill(53), ...Array(10).fill(66)];
    expect(frames(seq.map((w) => [btn(w)]), locks).flat()).not.toContain(true);
  });

  it('切換按鈕（展開 ↔ 收合更多）每幀來回：變長一次又縮短，增長次數歸零 → 不上鎖', () => {
    const ws = [40, 64, 40, 64, 40, 64, 40, 64];
    expect(frames(ws.map((w) => [btn(w)])).flat()).not.toContain(true);
  });

  it('同寬換字（編輯 ↔ 儲存、det 框數變）：不是增長 → 不上鎖', () => {
    const seq = [[btn(40)], [btn(40, { nDet: 2 })], [btn(40)], [btn(40, { nDet: 2 })]];
    expect(frames(seq).flat()).not.toContain(true);
  });

  it('搜尋框的提示字（不動），中間有一幀 det 沒讀到字（抖動）：不上鎖', () => {
    const seq = [[c1(120)], [c1(120)], [c1(0)], [c1(120)], [c1(120)]];
    expect(frames(seq).flat()).not.toContain(true);
  });

  it('選單按鈕（下拉箭頭的字不變、滑鼠移過去只變顏色）：不上鎖', () => {
    expect(frames(Array.from({ length: 12 }, () => [btn(50)])).flat()).not.toContain(true);
  });

  it('左緣在動的變長（置中的按鈕字變長，兩邊一起長）：不是輸入 → 不上鎖', () => {
    const o = (w: number, dx: number) => ({ ...btn(w), textL: P30_DET.x - dx, textR: P30_DET.x - dx + w });
    // 右緣每幀也往右 15 px（≥ 門檻 12），只是左緣同時往左 → 不算增長
    expect(frames([[o(40, 0)], [o(70, 15)], [o(100, 30)]]).flat()).not.toContain(true);
  });

  it('det 框寬度抖動 ±2 px（小於 max(3, 0.5 × det 高)）：不算增長', () => {
    const ws = [60, 62, 60, 62, 61, 62];
    expect(frames(ws.map((w) => [btn(w)])).flat()).not.toContain(true);
  });
});

describe('E2 游標（偵測另外做；這裡只驗規則）', () => {
  it('一幀內在有字的框裡看到游標 → 上鎖', () => {
    expect(frames([[c1(100)], [c1(100, { caret: true })]]).map((x) => x[0])).toEqual([false, true]);
  });

  it('游標在空白的框裡（沒字、也沒提示字）不單獨成立；縮短（整段選取後貼上較短的內容）而沒看到游標 → 不上鎖', () => {
    expect(new InputLocks().update(0, [c1(0, { caret: true })]).locked).toEqual([false]);
    expect(frames([[c1(150)], [c1(150)], [c1(60)], [c1(60)]]).flat()).not.toContain(true);
  });

  it('時間窗：空白的框看到游標，下一幀出現第一個字（空白只有一幀，不算貼上）→ 原位變化在游標 2 幀內 → 上鎖', () => {
    expect(frames([[c1(0, { caret: true })], [c1(14)]]).map((x) => x[0])).toEqual([false, true]);
  });

  it('時間窗不會讓解除之後立刻再上鎖', () => {
    const locks = new InputLocks();
    const r = frames([[c1(150)], [c1(150, { caret: true })], [c1(0)], [c1(0)], [c1(0)], [c1(0)], [c1(0)], [c1(0)], [c1(0)]], locks);
    // 第 2 幀（1000 ms）清空 → 3000 ms（第 6 幀）解除，之後不再上鎖
    expect(r.map((x) => x[0])).toEqual([false, true, true, true, true, true, false, false, false]);
  });
});

describe('位置對應', () => {
  it('同尺寸的候選不唯一（一欄同尺寸的輸入框）：有一個上鎖，新出現的同尺寸框繼承上鎖（偏向遮）', () => {
    const locks = new InputLocks();
    const a = (y: number, w: number) => ({ ...c1(w), y });
    frames([[a(300, 0), a(400, 50)], [a(300, 0), a(400, 50)], [a(300, 14), a(400, 50)]], locks);
    // 兩個框都往下捲到看不見，換成第三個同尺寸、位置不同的框 → IoU 對不上，同尺寸候選有兩個，其中一個上鎖
    expect(locks.update(1500, [a(700, 30)]).locked).toEqual([true]);
  });

  it('只有一個同尺寸的候選 → 直接對應，證據延續', () => {
    const locks = new InputLocks();
    frames([[c1(100)], [{ ...c1(114), y: 600 }], [{ ...c1(128), y: 500 }]], locks);
    expect(locks.update(1500, [{ ...c1(128), y: 450 }]).locked).toEqual([true]);
  });

  it('記錄最多 maxRecords 筆', () => {
    const locks = new InputLocks();
    const obs = Array.from({ length: 80 }, (_, i) => ({ ...c1(10), x: i * 7, w: 100 + i * 5 }));
    expect(locks.update(0, obs).stats.records).toBe(LOCK_RULES.maxRecords);
  });
});

describe('textIn：框裡的字（det 框的中心在框裡）', () => {
  it('外接左右緣、數量、最矮的高度；中心在框外的不算', () => {
    const b = (x: number, y: number, w: number, h: number): TextBox => ({ id: `${x}`, text: 'x', confidence: 0.9, fontPx: h, rect: { x, y, w, h } });
    expect(textIn(C1, [b(1558, 785, 80, 26), b(1640, 787, 40, 22), b(1558, 700, 80, 26)])).toEqual({ textL: 1558, textR: 1680, nDet: 2, minH: 22 });
    expect(textIn(C1, [])).toEqual({ textL: null, textR: null, nDet: 0, minH: 0 });
  });
});

describe('交給核心（端到端：上鎖才產生遮罩）', () => {
  const CTX = { frameWidth: 1920, frameHeight: 1080 };
  // 第 46 頁通知卡的回覆框：框裡是一段不符合任何 PII 樣式的自由文字（合成）
  const reply: TextBox = { id: 'reply', text: '收到，我下午三點前回覆', confidence: 0.97, fontPx: 26, rect: { x: C1_DET.x, y: C1_DET.y, w: 166, h: 26 } };
  const title: TextBox = { id: 'title', text: '新訊息', confidence: 0.97, fontPx: 20, rect: { x: 1572, y: 700, w: 84, h: 20 } };
  const boxes = [title, reply];
  const run = (rects: ReturnType<typeof scopeInputRects>) => {
    const { decisions, page } = explain(boxes, CTX);
    return applyScopeV1(boxes, decisions, page, CTX, { inputRects: rects });
  };
  const reasonOf = (s: ReturnType<typeof run>, id: string) => s.candidates.find((c) => c.boxId === id)?.reason;

  it('inkOnly 而且沒上鎖：不交給核心 → 和沒有輸入框時位元相同（v1.8.1 recall）', () => {
    expect(scopeInputRects([], [C1], [], [false])).toEqual([]);
    const { decisions, page } = explain(boxes, CTX);
    expect(JSON.stringify(run([]))).toBe(JSON.stringify(applyScopeV1(boxes, decisions, page, CTX)));
    expect(reasonOf(run([]), 'reply')).not.toBe(SCOPE_REASONS.INPUT_RECT_LOCKED);
  });

  it('c1 打字後上鎖 → add: true 交給核心，回覆框的字以 SCOPE_INPUT_RECT_LOCKED 遮；失焦後（字不變）同樣遮', () => {
    const locks = new InputLocks();
    const seq = [[c1(0)], [c1(0)], [c1(166)], [c1(166)], [c1(166)]];
    const r = frames(seq, locks);
    for (const k of [2, 3, 4]) {
      const rects = scopeInputRects([], [C1], [], r[k]!);
      expect(rects).toEqual([{ ...C1, add: true }]);
      expect(reasonOf(run(rects), 'reply'), `frame ${k}`).toBe(SCOPE_REASONS.INPUT_RECT_LOCKED);
    }
    // 上鎖之前（空白的兩幀）不交
    expect(scopeInputRects([], [C1], [], r[0]!)).toEqual([]);
  });

  it('v181 的框：沒上鎖時省略 add（不是 add: undefined），上鎖時 add: true', () => {
    const out = scopeInputRects([P30, C1], [], [false, true], []);
    expect(out).toEqual([{ ...P30 }, { ...C1, add: true }]);
    expect('add' in out[0]!).toBe(false);
  });
});

describe('caretIn：E2 游標偵測（亮度照第 46 頁 c1 的實測：底色 249、框內 255、字 26、框線 100）', () => {
  const W = 1920, H = 1080;
  /** c1 的框；字是每 3 px 一條 2 px 的直筆畫（inkTop..inkBot），文字範圍 1560..textEnd */
  const scene = (o: { caret?: { x: number; top: number; bot: number; w?: number }; inkTop?: number; inkBot?: number; textEnd?: number; extra?: (L: Uint8Array) => void } = {}) => {
    const L = new Uint8Array(W * H).fill(249);
    const set = (x: number, y: number, v: number) => { L[y * W + x] = v; };
    for (let y = C1.y; y < C1.y + C1.h; y++) for (let x = C1.x; x < C1.x + C1.w; x++) set(x, y, 255);
    for (let x = C1.x; x < C1.x + C1.w; x++) { set(x, 783, 137); set(x, 784, 139); set(x, 814, 100); set(x, 815, 100); set(x, 816, 137); }
    for (let y = 786; y <= 812; y++) { set(1553, y, 100); set(1851, y, 139); set(1852, y, 137); }
    const t0 = o.inkTop ?? 793, t1 = o.inkBot ?? 805, end = o.textEnd ?? 1714;
    for (let x = 1560; x + 1 <= end; x += 3) for (let y = t0; y <= t1; y++) { set(x, y, 26); set(x + 1, y, 26); }
    if (o.caret) for (let k = 0; k < (o.caret.w ?? 2); k++) for (let y = o.caret.top; y <= o.caret.bot; y++) set(o.caret.x + k, y, 26);
    o.extra?.(L);
    return L;
  };
  const has = (L: Uint8Array, textR = 1724) => caretIn(L, W, H, C1, 1558, textR, 26);

  it('字後面 18 列高的游標（QA：墨跡 18 = 字 13 + 游標）→ 有', () => {
    expect(has(scene({ caret: { x: 1718, top: 791, bot: 808 } }))).toBe(true);
    expect(has(scene({ caret: { x: 1718, top: 791, bot: 808, w: 1 } }))).toBe(true);
  });

  it('沒有游標 → 沒有', () => {
    expect(has(scene())).toBe(false);
  });

  it('最後一個字的豎畫（和字一樣高）不是游標', () => {
    expect(has(scene({ caret: { x: 1718, top: 793, bot: 805 } }))).toBe(false);
  });

  it('和字差不多高的游標（< 1.15 倍墨跡高）偵測不到（寧可嚴：少一個證據）', () => {
    expect(has(scene({ caret: { x: 1718, top: 793, bot: 806 } }))).toBe(false); // 14 列 < 1.15 × 13
  });

  it('接到框上下邊的直線（框裡的分隔線、右邊框）不是游標', () => {
    expect(has(scene({ caret: { x: 1718, top: 786, bot: 812 } }))).toBe(false);
  });

  it('粗的直線（3 px 以上，例如圖示）不是游標', () => {
    expect(has(scene({ caret: { x: 1718, top: 791, bot: 808, w: 4 } }))).toBe(false);
  });

  it('框裡沒有字（線左邊沒有墨跡，例如提示字前的 | 或第一個字 l）→ 沒有', () => {
    expect(caretIn(scene({ textEnd: 1500, caret: { x: 1562, top: 791, bot: 808 } }), W, H, C1, 1560, 1566, 26)).toBe(false);
  });

  it('離文字右緣超過 0.5 個 det 框高 → 沒有', () => {
    expect(has(scene({ caret: { x: 1760, top: 791, bot: 808 } }))).toBe(false);
  });
});
