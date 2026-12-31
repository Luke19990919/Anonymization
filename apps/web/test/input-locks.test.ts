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

/**
 * 頁面上輸入框以外的 det 框（標題、標籤、說明）：每幀都在原位 → 整頁沒有大幅改變。
 * 換頁用 PAGE_B（位置、寬度都不同），捲動用 shifted(CHROME, dy)。
 */
const CHROME: Rect[] = [
  { x: 120, y: 96, w: 160, h: 30 }, { x: 120, y: 180, w: 84, h: 20 }, { x: 640, y: 180, w: 112, h: 20 }, { x: 120, y: 280, w: 98, h: 20 },
  { x: 120, y: 380, w: 70, h: 20 }, { x: 640, y: 380, w: 140, h: 20 }, { x: 120, y: 480, w: 56, h: 20 }, { x: 900, y: 600, w: 220, h: 22 },
];
const PAGE_B: Rect[] = [
  { x: 120, y: 96, w: 128, h: 30 }, { x: 120, y: 180, w: 112, h: 20 }, { x: 640, y: 180, w: 168, h: 20 }, { x: 120, y: 280, w: 84, h: 20 },
  { x: 120, y: 380, w: 140, h: 20 }, { x: 640, y: 380, w: 112, h: 20 }, { x: 300, y: 720, w: 260, h: 22 }, { x: 980, y: 640, w: 90, h: 22 },
];
const shifted = (bs: Rect[], dy: number, dx = 0): Rect[] => bs.map((b) => ({ ...b, x: b.x + dx, y: b.y + dy }));
/** 測試用：update 預設帶 CHROME（頁面沒變） */
class Locks extends InputLocks {
  up(now: number, obs: readonly LockObs[], boxes: readonly Rect[] = CHROME) {
    return this.update(now, obs, boxes);
  }
}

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
const frames = (seq: LockObs[][], locks = new Locks(), dt = 500, t0 = 0) => seq.map((obs, k) => locks.up(t0 + k * dt, obs).locked);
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
    const locks = new Locks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    // 整頁一起往上 120 px（其他 det 框同尺寸、同位移）→ 捲動
    const moved = { ...c1(14), y: C1.y - 120 };
    expect(locks.up(1500, [moved], shifted(CHROME, -120)).locked).toEqual([true]);
  });

  it('清空欄位：框裡沒字連續 2 秒 → 解除；之後出現提示字（從空白增長）會再上鎖（PM 接受：提示字被遮 2 秒以上）', () => {
    const locks = new Locks();
    const r = frames([[c1(0)], [c1(0)], [c1(14)], [c1(0)], [c1(0)], [c1(0)], [c1(0)], [c1(0)]], locks);
    expect(r.map((x) => x[0])).toEqual([true, true, true, true, true, true, true, false].map((v, i) => (i < 2 ? false : v)));
  });

  it('休眠超過 30 秒（看不見）→ 記錄丟掉；再出現時沒有證據', () => {
    const locks = new Locks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    let s = locks.up(1500, []).stats;
    for (let k = 4; k <= 64; k++) s = locks.up(k * 500, []).stats; // 最後看到 1000 ms，到 32000 ms
    expect(s.records).toBe(0);
    expect(locks.up(65 * 500, [c1(14)]).locked).toEqual([false]);
  });

  it('休眠：彈窗蓋住 5 秒後再出現（同位置同尺寸）→ 第一幀就繼承上鎖；休眠期間不輸出', () => {
    const locks = new Locks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    let s = locks.up(1500, []).stats;
    for (let k = 4; k <= 12; k++) s = locks.up(k * 500, []).stats; // 6000 ms：已經休眠
    expect(s).toMatchObject({ locked: 0, dormant: 1 });
    expect(locks.up(13 * 500, [c1(14)]).locked).toEqual([true]);
  });

  it('休眠接近 30 秒（29 秒）再出現 → 仍然繼承', () => {
    const locks = new Locks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    for (let k = 3; k <= 60; k++) locks.up(k * 500, []); // 最後看到 1000 ms，到 30000 ms → 29 秒
    expect(locks.up(60 * 500 + 1, [c1(14)]).locked).toEqual([true]);
  });

  it('框還在但已清空 → 2 秒後真正解除（不休眠）；之後看不見再出現，不繼承', () => {
    const locks = new Locks();
    frames([[c1(0)], [c1(0)], [c1(14)], [c1(0)], [c1(0)], [c1(0)], [c1(0)], [c1(0)]], locks); // 第 7 幀解除
    for (let k = 8; k <= 14; k++) locks.up(k * 500, []);
    expect(locks.up(15 * 500, [c1(30)]).locked).toEqual([false]);
  });

  it('清空中（還不到 2 秒）就看不見：沒字的框不休眠，再出現不繼承', () => {
    const locks = new Locks();
    frames([[c1(0)], [c1(0)], [c1(14)], [c1(0)]], locks);
    for (let k = 4; k <= 10; k++) locks.up(k * 500, []);
    expect(locks.up(11 * 500, [c1(30)]).locked).toEqual([false]);
  });

  it('休眠：同位置但尺寸不同（IoU < 0.9）→ 不繼承', () => {
    const locks = new Locks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    for (let k = 3; k <= 10; k++) locks.up(k * 500, []);
    const narrower = { ...c1(14), w: 240 }; // IoU = 240 / 298 ≈ 0.81
    expect(locks.up(11 * 500, [narrower]).locked).toEqual([false]);
  });

  it('休眠：同尺寸但位置不同（捲動後才露出）→ 不繼承（已知限制 11）', () => {
    const locks = new Locks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    for (let k = 3; k <= 10; k++) locks.up(k * 500, []);
    expect(locks.up(11 * 500, [{ ...c1(14), y: C1.y - 200 }]).locked).toEqual([false]);
  });

  it('上限：滿了先丟休眠的記錄，使用中的鎖不會被擠掉', () => {
    const many = (n: number, y0: number) => Array.from({ length: n }, (_, i) => ({ ...c1(10), x: 10 + (i % 8) * 230, y: y0 + Math.floor(i / 8) * 40, w: 200 + i, h: 30 }));
    // (1) 休眠的先丟
    const a = new Locks();
    frames([[c1(0)], [c1(0)], [c1(14)]], a);
    for (let k = 3; k <= 8; k++) a.up(k * 500, []); // 休眠
    const s = a.up(9 * 500, many(64, 0)).stats;
    expect(s).toMatchObject({ records: 64, dormant: 0 });
    expect(a.up(10 * 500, [c1(14)]).locked).toEqual([false]);
    // (2) 使用中的鎖留下：c1 這一幀沒被看到（還不到 2 秒，不是休眠），而且是表裡最久沒看到的，仍然不會被 70 個新框擠掉
    const b = new Locks();
    frames([[c1(0)], [c1(0)], [c1(14)]], b);
    b.up(1500, many(70, 0));
    expect(b.up(2000, [c1(14)]).locked).toEqual([true]);
  });

  it('換頁（PM 12-31 裁定 (a)，沒有 locks-reset）：換到沒有那個框的頁面，2 秒後解除，表裡沒有記錄', () => {
    const locks = new Locks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    const other = { ...btn(40) }; // 新頁面只有別的框
    const s1 = locks.up(1500, [other]).stats;
    expect(s1.locked).toBe(1); // 還不到 2 秒
    let s = s1;
    for (let k = 4; k <= 8; k++) s = locks.up(k * 500, [other]).stats;
    // c1 進入休眠（上鎖、有字、看不見）：不輸出遮罩，只等同位置同尺寸的框
    expect(s).toMatchObject({ locked: 0, dormant: 1, records: 2 });
  });

  it('同頁短暫彈窗蓋住（少於 2 秒）再出現：仍然上鎖', () => {
    const locks = new Locks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    for (let k = 3; k <= 5; k++) locks.up(k * 500, []); // 1.5 秒看不到
    expect(locks.up(6 * 500, [c1(14)]).locked).toEqual([true]);
  });

  it('暫停期間不計時：兩幀之間隔 30 秒（busy、hold），最多只算 maxDtMs → 不會因暫停解除', () => {
    const locks = new Locks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    expect(locks.up(31_000, [c1(14)]).locked).toEqual([true]);
    expect(LOCK_RULES.maxDtMs).toBeLessThan(LOCK_RULES.releaseMs);
  });

  it('reset（換頁凍結、分享結束）清空全部', () => {
    const locks = new Locks();
    frames([[c1(0)], [c1(0)], [c1(14)]], locks);
    locks.reset();
    expect(locks.up(5000, [c1(14)]).locked).toEqual([false]);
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
    const locks = new Locks();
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
    expect(new Locks().up(0, [c1(0, { caret: true })]).locked).toEqual([false]);
    expect(frames([[c1(150)], [c1(150)], [c1(60)], [c1(60)]]).flat()).not.toContain(true);
  });

  it('時間窗：空白的框看到游標，下一幀出現第一個字（空白只有一幀，不算貼上）→ 原位變化在游標 2 幀內 → 上鎖', () => {
    expect(frames([[c1(0, { caret: true })], [c1(14)]]).map((x) => x[0])).toEqual([false, true]);
  });

  it('時間窗不會讓解除之後立刻再上鎖', () => {
    const locks = new Locks();
    const r = frames([[c1(150)], [c1(150, { caret: true })], [c1(0)], [c1(0)], [c1(0)], [c1(0)], [c1(0)], [c1(0)], [c1(0)]], locks);
    // 第 2 幀（1000 ms）清空 → 3000 ms（第 6 幀）解除，之後不再上鎖
    expect(r.map((x) => x[0])).toEqual([false, true, true, true, true, true, false, false, false]);
  });
});

describe('位置對應', () => {
  // 395b249 誤鎖（QA r11 49–53 輪流）：第 50、51 頁的欄位位置和尺寸完全一樣，換頁在兩個連續分析幀之間發生
  const X0 = 320;
  const fld = (y: number, w: number, o?: Parameters<typeof ob>[3], x = X0) => ob({ x, y, w: 460, h: 44 }, { x: x + 14, h: 22 }, w, o);
  // QA 實際幾何（DPR 1）：第 50/51 頁同一格 320,404,460×44；第 52 頁三格 320,254、820,254、320,354（都是 460×44）；第 53 頁 1216,780,488×32
  const p53 = (w: number) => ob({ x: 1216, y: 780, w: 488, h: 32 }, { x: 1228, h: 20 }, w);
  const PAGE_C: Rect[] = PAGE_B.map((b, i) => ({ x: b.x + 37, y: b.y + 11 + i * 3, w: b.w + 9, h: b.h }));
  const PAGE_D: Rect[] = CHROME.map((b) => ({ ...b, x: b.x + 500, w: b.w + 30 }));

  it('第 49–53 頁輪流（QA 的實際幾何）：第 50 頁會員帳號因游標上鎖 → 第 51 頁統一編號（只有提示字）、第 52 頁三格都不繼承；第 53 頁打字仍鎖；回到第 50 頁仍鎖', () => {
    const locks = new Locks();
    let t = 0;
    const step = (obs: LockObs[], boxes: Rect[]) => locks.up((t += 500), obs, boxes).locked;
    // 第 50 頁：會員帳號有值、看得到游標
    expect(step([fld(404, 132, { caret: true })], CHROME)).toEqual([true]);
    expect(step([fld(404, 132, { caret: true })], CHROME)).toEqual([true]);
    // 下一個分析幀就是第 51 頁：同一格，只有提示字「8位數字」
    const r51 = locks.up((t += 500), [fld(404, 58)], PAGE_B);
    expect(r51.locked).toEqual([false]);
    expect(r51.stats.probe.frame[1]).toBe(1); // 整頁大幅改變
    expect(step([fld(404, 58)], PAGE_B)).toEqual([false]);
    // 第 52 頁：三格 460×44（倒數框、剩餘 mm:ss、藍色焦點倒數）
    const p52 = [fld(254, 70), fld(254, 90, {}, 820), fld(354, 96)];
    expect(step(p52, PAGE_C)).toEqual([false, false, false]);
    expect(step(p52, PAGE_C)).toEqual([false, false, false]);
    // 第 53 頁：打字 → 上鎖
    expect([100, 114, 128].map((w) => step([p53(w)], PAGE_D)[0])).toEqual([false, false, true]);
    // 回到第 50 頁（休眠的鎖，同位置、同字）→ 仍鎖；再到第 51 頁 → 不繼承
    expect(step([fld(404, 132)], CHROME)).toEqual([true]);
    expect(step([fld(404, 58)], PAGE_B)).toEqual([false]);
  });

  it('換頁到同位置同尺寸、右緣一樣但左緣不同的字（例如靠右對齊的金額）→ 不繼承', () => {
    const locks = new Locks();
    frames([[fld(404, 104)], [fld(404, 118)], [fld(404, 132)]], locks);
    const o = fld(404, 132);
    expect(locks.up(1500, [{ ...o, textL: o.textL! + 60 }], PAGE_B).locked).toEqual([false]);
  });

  it('換頁時舊位置還有框（字不同）、另一個同尺寸同字寬的框在純垂直位移處 → 後備不接上（舊位置沒空出來）', () => {
    const locks = new Locks();
    frames([[fld(404, 104)], [fld(404, 118)], [fld(404, 132)]], locks);
    expect(locks.up(1500, [fld(404, 58), fld(504, 132)], PAGE_B).locked).toEqual([false, false]);
  });

  it('換頁到同位置、同尺寸、字寬也一樣的欄位 → 繼承（已知限制 10，多遮）', () => {
    const locks = new Locks();
    frames([[fld(204, 104)], [fld(204, 118)], [fld(204, 132)]], locks);
    expect(locks.up(1500, [fld(204, 132)], PAGE_B).locked).toEqual([true]);
  });


  it('即時搜尋：每打一個字，下面的結果整片更新（整頁大幅改變）→ 搜尋框照樣接上、照樣上鎖；一次多打 3 個字（4 個 det 框高以內）也接上', () => {
    const locks = new Locks();
    const results = (k: number): Rect[] => Array.from({ length: 8 }, (_, i) => ({ x: 120 + ((k * 37) % 90), y: 300 + i * 52 + ((k * 13) % 30), w: 300 + ((k * 53 + i * 17) % 200), h: 22 }));
    const seq = [30, 44, 58, 100, 142].map((w) => [fld(120, w)]);
    const r = seq.map((obs, k) => locks.up(k * 500, obs, results(k)));
    expect(r.map((x) => x.locked[0])).toEqual([false, false, true, true, true]);
    expect(r.slice(1).every((x) => x.stats.probe.frame[1] === 1)).toBe(true);
  });

  it('相鄰同尺寸的欄位：上鎖的那個暫時看不見，旁邊沒上鎖的不會繼承；同尺寸的新框出現在別處也不會；上鎖的回來仍鎖', () => {
    const locks = new Locks();
    frames([[fld(204, 104), fld(304, 60)], [fld(204, 118), fld(304, 60)], [fld(204, 132), fld(304, 60)]], locks);
    expect(locks.up(1500, [fld(304, 60)]).locked).toEqual([false]); // det 漏讀上面那格
    expect(locks.up(2000, [fld(304, 60), fld(504, 132)]).locked).toEqual([false, false]); // 同尺寸、同字寬，但位置不同、整頁沒捲動
    expect(locks.up(2500, [fld(204, 132), fld(304, 60)]).locked).toEqual([true, false]);
  });

  it('捲動：整頁一致位移時跟著移；捲動同時多打一個字（1.5 個 det 框高以內）仍鎖', () => {
    const locks = new Locks();
    frames([[c1(100)], [c1(114)], [c1(128)]], locks);
    expect(locks.up(1500, [{ ...c1(128), y: C1.y - 80 }], shifted(CHROME, -80)).locked).toEqual([true]);
    expect(locks.up(2000, [{ ...c1(142), y: C1.y - 160 }], shifted(CHROME, -160)).locked).toEqual([true]);
  });

  it('捲動時，同尺寸同字的框出現在「舊位置＋位移」以外的地方 → 不接上', () => {
    const locks = new Locks();
    frames([[c1(100)], [c1(114)], [c1(128)]], locks);
    expect(locks.up(1500, [{ ...c1(128), y: C1.y - 300 }], shifted(CHROME, -80)).locked).toEqual([false]);
  });

  it('捲動的位移有 ±1 px 的水平抖動（次像素取整）仍算同一個位移；捲動同時多打一字仍鎖', () => {
    const P5: Rect[] = [{ x: 100, y: 200, w: 150, h: 20 }, { x: 100, y: 260, w: 90, h: 20 }, { x: 100, y: 320, w: 210, h: 20 }, { x: 100, y: 380, w: 60, h: 20 }, { x: 100, y: 440, w: 120, h: 20 }];
    const locks = new Locks();
    [100, 114, 128].forEach((w, k) => locks.up(k * 500, [c1(w)], P5));
    const cur = [...P5.slice(0, 4).map((b, i) => ({ ...b, x: b.x + [-1, 0, 1, 1][i]!, y: b.y - 80 })), P5[4]!];
    const r = locks.up(1500, [{ ...c1(142), y: C1.y - 80 }], cur);
    expect(r.stats.probe.frame.slice(1, 4)).toEqual([1, 0, -80]);
    expect(r.locked).toEqual([true]);
  });

  it('同位移的框只有 2 個（< scrollMinBoxes 3），其餘整批換掉：不算捲動；字也變了 → 不接上', () => {
    const locks = new Locks();
    frames([[c1(100)], [c1(114)], [c1(128)]], locks);
    const cur = [...shifted(CHROME.slice(0, 2), -80), PAGE_B[0]!, PAGE_B[6]!, PAGE_B[7]!];
    const r = locks.up(1500, [{ ...c1(142), y: C1.y - 80 }], cur);
    expect(r.stats.probe.frame.slice(1, 4)).toEqual([1, 0, 0]);
    expect(r.locked).toEqual([false]);
  });

  // 只有一小塊在捲：2 個框跟著輸入框位移 −80（少於 scrollMinBoxes 3，估不出捲動），其餘 6 個留在原位（整頁沒有大幅改變）→ 後備條件
  const pane = CHROME.map((b, i) => ({ ...b, y: b.y + (i < 2 ? -80 : 0) }));

  it('只有一小塊在捲（2 個框同位移）、文字完全相同 → 後備條件接上，仍鎖', () => {
    const locks = new Locks();
    frames([[c1(100)], [c1(114)], [c1(128)]], locks);
    const r = locks.up(1500, [{ ...c1(128), y: C1.y - 80 }], pane);
    expect(r.locked).toEqual([true]);
    expect(r.stats.probe.rows[0]![5]).toBe(4); // 對應方式 4 = 後備
  });

  it('只有一小塊在捲、文字不同（多一個字，後備不給增長容差）→ 不繼承', () => {
    const locks = new Locks();
    frames([[c1(100)], [c1(114)], [c1(128)]], locks);
    expect(locks.up(1500, [{ ...c1(142), y: C1.y - 80 }], pane).locked).toEqual([false]);
  });

  it('後備：舊位置這一幀還有框（不是移走）、或候選不唯一 → 不接上', () => {
    const a = new Locks();
    frames([[c1(100)], [c1(114)], [c1(128)]], a);
    expect(a.up(1500, [{ ...c1(128), y: C1.y - 80 }, c1(128)], pane).locked).toEqual([false, true]); // 移走的那個不接上；留在原位的照常
    const b = new Locks();
    frames([[c1(100)], [c1(114)], [c1(128)]], b);
    expect(b.up(1500, [{ ...c1(128), y: C1.y - 80 }, { ...c1(128), y: C1.y + 80 }], pane).locked).toEqual([false, false]);
  });

  it('只有 2 個框的頁面（框數 < 5，估不出捲動）捲動 → 後備接上，仍鎖', () => {
    const two: Rect[] = [{ x: 200, y: 300, w: 180, h: 22 }, { x: 200, y: 900, w: 90, h: 22 }];
    const locks = new Locks();
    const seq = [100, 114, 128].map((w) => [c1(w)]);
    seq.forEach((obs, k) => locks.up(k * 500, obs, two));
    expect(locks.up(1500, [{ ...c1(128), y: C1.y - 60 }], shifted(two, -60)).locked).toEqual([true]);
  });


  it('框夠多的頁面大幅捲動：只剩輸入框和 1 個框同位移，其餘整批換掉（估不出捲動）→ 後備接上，已打的字仍鎖', () => {
    const locks = new Locks();
    frames([[c1(100)], [c1(114)], [c1(128)]], locks);
    const redrawn = [{ ...CHROME[0]!, y: CHROME[0]!.y - 300 }, ...PAGE_B.slice(1)];
    const r = locks.up(1500, [{ ...c1(128), y: C1.y - 300 }], redrawn);
    expect(r.stats.probe.frame.slice(1, 4)).toEqual([1, 0, 0]); // 大幅改變、沒有捲動位移
    expect(r.locked).toEqual([true]);
  });

  it('探針（量測建置才送出）：每個框 [x, y, w, h, 上鎖, 對應方式, 上鎖原因, 上鎖的幀, 游標, 記錄建立的幀]；frame = [幀序號, 大幅改變, dx, dy, 原位比例]', () => {
    const locks = new Locks();
    frames([[c1(100)], [c1(114)], [c1(128)]], locks); // 第 1–3 幀，第 3 幀增長第二次 → 上鎖
    const r = locks.up(1500, [c1(128), btn(40, { caret: true })]);
    expect(r.stats.probe.rows).toEqual([
      [C1.x, C1.y, C1.w, C1.h, 1, 1, 1, 3, 0, 1],
      [P30.x, P30.y, P30.w, P30.h, 1, 0, 3, 4, 1, 4], // 新記錄、當幀游標上鎖
    ]);
    expect(r.stats.probe.frame).toEqual([4, 0, 0, 0, 100]);
    const s = locks.up(2000, [{ ...c1(128), y: C1.y - 80 }], shifted(CHROME, -80));
    expect(s.stats.probe.rows).toEqual([[C1.x, C1.y - 80, C1.w, C1.h, 1, 3, 1, 3, 0, 1]]);
    expect(s.stats.probe.frame).toEqual([5, 1, 0, -80, 0]);
  });

  it('記錄最多 maxRecords 筆', () => {
    const locks = new Locks();
    const obs = Array.from({ length: 80 }, (_, i) => ({ ...c1(10), x: i * 7, w: 100 + i * 5 }));
    expect(locks.up(0, obs).stats.records).toBe(LOCK_RULES.maxRecords);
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
    const locks = new Locks();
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
