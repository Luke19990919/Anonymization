/** rec 沒跑完的幀的整幀 fail-closed（v8 阻擋項，設計 v3）：(b) 保守遮蔽的範圍、(a) 扣住的判定。 */
import { readFileSync as readSrc } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { clampRect, coverageBounds, planMasks, rectCoveredByMasks, type Candidate, type TextBox } from '@anon/privacy-core';
import { b2Relation, conservativeCandidates, HOLD_CONSERVATIVE, isB2Neighbor, NOSPLIT_BIG_RATIO, NOSPLIT_MAX_RELATION, noSplitAllBig, noSplitCandidates, ReleaseClock, shouldHold } from '../src/sender/incomplete-failclosed';
import { STALE_RULES, StaleTracker } from '../src/shared/stale';

let n = 0;
const rd = (text: string, x: number, y: number, w: number, h = 24): TextBox => ({ id: `r${++n}`, text, rect: { x, y, w, h }, confidence: 0.97, fontPx: h / 1.5 });
const sk = (x: number, y: number, w: number, h = 24): TextBox => ({ id: `s${++n}`, text: '', rect: { x, y, w, h }, confidence: 0, fontPx: h / 1.5 });
// (b2) 幾何（UN／段落 S2 用）：skipped 框 → 有關係的可讀框
const masked = (boxes: TextBox[], skipped: TextBox[]) => new Set(boxes.filter((r) => !skipped.includes(r) && skipped.some((b) => isB2Neighbor(b, r))).map((r) => r.id));
const FRAME = { width: 1920, height: 1080 };
const covered = (masks: readonly { rect: { x: number; y: number; w: number; h: number } }[], b: TextBox) => {
  // v0.10：聯集判定；先夾進畫面，避免「沒蓋住」只是因為 required 超出畫面（:50 的 false 才有意義，核心 12-16）
  return rectCoveredByMasks(clampRect(coverageBounds(b.rect, 1).required, FRAME) ?? b.rect, masks);
};

describe('(b)：rec 沒跑完的幀遮掉所有 det 文字框（PM 12-16 裁定，取代 (b1)／(b2)）', () => {
  // 一頁混合：可讀的值與標籤、讀不出的框、沒跑 rec 的框
  const page = () => {
    const s1 = sk(100, 100, 40);
    const u1: TextBox = { id: `u${++n}`, text: '', rect: { x: 700, y: 400, w: 30, h: 24 }, confidence: 0, fontPx: 16 };
    const readable = ['設定', 'Kevin Lin', '王小明', '已完成', 'TWD 4,560', '說明文字很長的一行'].map((t, i) => rd(t, 300 + (i % 3) * 400, 200 + Math.floor(i / 3) * 300, 80 + t.length * 6));
    return { boxes: [s1, u1, ...readable], s1, u1, readable };
  };
  it('每一個 det 框（可讀、讀不出、沒跑的）都有一個整框候選，不帶 span', () => {
    const { boxes, s1 } = page();
    const c = conservativeCandidates(boxes, new Set([s1.id]));
    expect(c.map((x) => x.boxId).sort()).toEqual(boxes.map((b) => b.id).sort());
    for (const x of c) expect(x).toEqual({ boxId: x.boxId, category: 'unknown_sensitive', reason: HOLD_CONSERVATIVE, confidence: 1 });
  });
  it('planMasks 之後：遮罩覆蓋每一個 det 框的 coverageBounds（框數相同、每框整框）', () => {
    const { boxes, s1 } = page();
    const cands = conservativeCandidates(boxes, new Set([s1.id]));
    const masks = planMasks(boxes, cands, 1, FRAME);
    for (const b of boxes) expect(covered(masks, b), b.text || b.id).toBe(true);
    expect(new Set(cands.map((c) => c.boxId)).size).toBe(boxes.length);
  });
  it('原本只有 span 候選的框，在 (b) 幀變成整框', () => {
    const v = rd('電話 0912345678', 300, 300, 200);
    v.chars = [
      { start: 0, end: 2, rect: { x: 300, y: 300, w: 40, h: 24 } },
      { start: 3, end: 13, rect: { x: 350, y: 300, w: 150, h: 24 } },
    ];
    const s = sk(100, 600, 40);
    const spanOnly: Candidate[] = [{ boxId: v.id, category: 'phone', reason: 'PHONE', confidence: 1, span: { start: 3, end: 13 } }];
    // 合成的亮度圖：白底，兩段字形墨水，中間留 10 px 背景空隙（span 只遮值需要墨水證據與切點）
    const luma = new Uint8Array(FRAME.width * FRAME.height).fill(255);
    for (const [x0, x1] of [[302, 338], [352, 498]] as const) for (let y = 304; y < 320; y++) for (let x = x0; x < x1; x += 3) luma[y * FRAME.width + x] = 0;
    const before = planMasks([v, s], spanOnly, 1, FRAME, { luma });
    expect(covered(before, v)).toBe(false); // 前提：只有 span 時只遮值，不是整框
    const after = planMasks([v, s], [...spanOnly, ...conservativeCandidates([v, s], new Set([s.id]))], 1, FRAME, { luma });
    expect(covered(after, v)).toBe(true);
  });
  it('incomplete = null（沒有 skipped）的幀不受影響：不產生任何候選', () => {
    const { boxes } = page();
    expect(conservativeCandidates(boxes, new Set())).toEqual([]);
  });
  it('conservativeCandidates 本身不分原因都遮全部（worker 從 PM 12-18 起只在 budget 幀呼叫它；nosplit 見下一組）', () => {
    const { boxes, s1 } = page();
    // budget：預算內沒送的框；nosplit：找不到切點的框——在 worker 裡兩者都進 notRecognized
    for (const skipped of [new Set([s1.id]), new Set([boxes[2]!.id])]) expect(conservativeCandidates(boxes, skipped)).toHaveLength(boxes.length);
  });
  it('正式的 (b) 路徑不呼叫 (b2) 幾何（conservativeCandidates 的原始碼不含 isB2Neighbor／b2Relation）', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/sender/incomplete-failclosed.ts', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('export function conservativeCandidates'), src.indexOf('export function shouldHold'));
    expect(body).not.toMatch(/isB2Neighbor|b2Relation/);
  });
});

describe("'nosplit' 幀的 (b)（PM 12-18）：只遮切不開的框和它們的 (b2) 鄰框層級 1–3", () => {
  // 切不開的寬框 s 是橫幅大字（h 40 ≥ 1.5 × 中位數 24，big-only 成立）：右緣 220、下緣 140
  // 其他框都是 h 24；fillers 補到 9 框（≥ 8 才有中位數），離 s 很遠、和 s 沒有關係
  const fillers = () => [rd('說明', 1500, 800, 40), rd('條款', 1500, 850, 40), rd('客服', 1500, 900, 40)];
  const layout = () => {
    const s = sk(100, 100, 120, 40);
    const right = rd('Kevin Lin', 240, 100, 90); // 層級 1 同列右
    const left = rd('王小明', 20, 100, 60); // 層級 2 同列左
    const below = rd('0912 345 678', 100, 150, 120); // 層級 3 正下方
    const column = rd('台北市信義路', 100, 400, 120); // 只有層級 4 整欄
    const other = rd('設定', 900, 600, 40);
    return { s, right, left, below, column, other, boxes: [s, right, left, below, column, other, ...fillers()] };
  };
  it('層級上限是 3（不含整欄）', () => expect(NOSPLIT_MAX_RELATION).toBe(3));
  it('前提：四個鄰框的層級依序是 1、2、3、4', () => {
    const { s, right, left, below, column, other } = layout();
    expect([right, left, below, column, other].map((r) => b2Relation(s, r))).toEqual([1, 2, 3, 4, null]);
  });
  it('遮切不開的框，加上層級 1–3；整欄更下面和不相干的框不遮；每一個都是整框、不帶 span', () => {
    const { s, right, left, below, boxes } = layout();
    const c = noSplitCandidates(boxes, new Set([s.id]));
    expect(c.map((x) => x.boxId).sort()).toEqual([s.id, right.id, left.id, below.id].sort());
    for (const x of c) expect(x).toEqual({ boxId: x.boxId, category: 'unknown_sensitive', reason: HOLD_CONSERVATIVE, confidence: 1 });
  });
  it('沒有切不開的框 → 沒有候選；有好幾個（都是大字）時取聯集', () => {
    const { boxes, s, right, left, below, column, other } = layout();
    expect(noSplitCandidates(boxes, new Set())).toEqual([]);
    const s2 = sk(840, 600, 30, 40); // other（設定）在它右邊同列
    const c = noSplitCandidates([...boxes, s2], new Set([s.id, s2.id]));
    expect(c.map((x) => x.boxId).sort()).toEqual([s.id, right.id, left.id, below.id, s2.id, other.id].sort());
    expect(c.map((x) => x.boxId)).not.toContain(column.id);
  });
  describe('big-only（PM 12-18 18:4x）：只有切不開的框全部是大字時才收窄，否則整幀全遮', () => {
    const all = (boxes: TextBox[]) => boxes.map((b) => b.id).sort();
    const ids = (c: Candidate[]) => c.map((x) => x.boxId).sort();
    const h24 = (k: number) => Array.from({ length: k }, (_, i) => rd(`項目${i}`, 1500, 600 + 40 * i, 60));
    it('比例是 1.5', () => expect(NOSPLIT_BIG_RATIO).toBe(1.5));
    it('切不開的框不是大字（一般字高的長行）→ 整幀全遮，和 budget 的 conservativeCandidates 相同', () => {
      const s = sk(100, 100, 600); // h 24 = 中位數，不是大字
      const boxes = [s, rd('Kevin Lin', 720, 100, 90), ...h24(8)];
      expect(noSplitAllBig(boxes, new Set([s.id]))).toBe(false);
      const c = noSplitCandidates(boxes, new Set([s.id]));
      expect(ids(c)).toEqual(all(boxes));
      expect(c).toEqual(conservativeCandidates(boxes, new Set([s.id])));
    });
    it('邊界：h = 1.5 × 中位數（含等號）就收窄；差一點就整幀全遮', () => {
      const big = sk(100, 100, 120, 36); // 中位數 24 → 門檻 36
      const boxesBig = [big, ...h24(8)];
      expect(noSplitAllBig(boxesBig, new Set([big.id]))).toBe(true);
      expect(ids(noSplitCandidates(boxesBig, new Set([big.id])))).not.toEqual(all(boxesBig));
      const almost = sk(100, 100, 120, 35.9);
      const boxesAlmost = [almost, ...h24(8)];
      expect(noSplitAllBig(boxesAlmost, new Set([almost.id]))).toBe(false);
      expect(ids(noSplitCandidates(boxesAlmost, new Set([almost.id])))).toEqual(all(boxesAlmost));
    });
    it('好幾個切不開的框：只要有一個不是大字 → 整幀全遮（每一個都要是大字）', () => {
      const big = sk(100, 100, 120, 40);
      const small = sk(100, 500, 600);
      const boxes = [big, small, ...h24(8)];
      expect(noSplitAllBig(boxes, new Set([big.id, small.id]))).toBe(false);
      expect(ids(noSplitCandidates(boxes, new Set([big.id, small.id])))).toEqual(all(boxes));
      expect(noSplitAllBig(boxes, new Set([big.id]))).toBe(true);
    });
    it('中位數算全部 det 框，包含切不開的框本身（不含的話這裡會收窄）', () => {
      // 其他 8 框：4 個 h 20、4 個 h 40 → 不含切不開的框時中位數 30、門檻 45；含的時候 [20×4, 40×4, 45, 45] → 中位數 40、門檻 60
      const others = [...[0, 1, 2, 3].map((i) => rd(`甲${i}`, 1500, 600 + 40 * i, 60, 20)), ...[0, 1, 2, 3].map((i) => rd(`乙${i}`, 1700, 600 + 50 * i, 60, 40))];
      const s1 = sk(100, 100, 200, 45);
      const s2 = sk(100, 300, 200, 45);
      const boxes = [s1, s2, ...others];
      expect(noSplitAllBig(boxes, new Set([s1.id, s2.id]))).toBe(false);
      expect(ids(noSplitCandidates(boxes, new Set([s1.id, s2.id])))).toEqual(all(boxes));
    });
    it('det 框 < 8 個（沒有中位數）→ 整幀全遮', () => {
      const s = sk(100, 100, 120, 80);
      const boxes = [s, ...h24(6)]; // 7 框
      expect(noSplitAllBig(boxes, new Set([s.id]))).toBe(false);
      expect(ids(noSplitCandidates(boxes, new Set([s.id])))).toEqual(all(boxes));
      const boxes8 = [s, ...h24(7)]; // 8 框 → 有中位數，80 ≥ 36 → 收窄
      expect(noSplitAllBig(boxes8, new Set([s.id]))).toBe(true);
    });
    it('沒有切不開的框 → 不是 big-only，也沒有候選', () => {
      const boxes = h24(9);
      expect(noSplitAllBig(boxes, new Set())).toBe(false);
      expect(noSplitCandidates(boxes, new Set())).toEqual([]);
    });
  });
  it('worker：budget 幀全遮、nosplit 幀用 noSplitCandidates、完整的幀不加 (b)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/sender/analysis.worker.ts', import.meta.url), 'utf8');
    expect(src).toContain("conservative = incomplete === 'budget' ? conservativeCandidates(boxes, notRecognized) : incomplete === 'nosplit' ? noSplitCandidates(boxes, notRecognized) : [];");
    expect(src.match(/conservativeCandidates\(/g)).toHaveLength(1);
  });
});

describe('(b2) 幾何（保留給 UN 與段落層級 S2；正式 (b) 已改成全遮）', () => {
  it('同列右邊：「姓名」(skipped)｜Kevin Lin', () => {
    const s = sk(100, 100, 40);
    const v = rd('Kevin Lin', 150, 100, 90);
    expect(masked([s, v], [s]).has(v.id)).toBe(true);
  });
  it('同列左邊（右對齊的值）：王小明｜「姓名」(skipped)', () => {
    const v = rd('王小明', 100, 100, 60);
    const s = sk(170, 100, 40);
    expect(masked([s, v], [s]).has(v.id)).toBe(true);
  });
  it('正下方（上下排列的表單）：「姓名」(skipped) 下一行「王小明」', () => {
    const s = sk(100, 100, 40);
    const v = rd('王小明', 100, 132, 60);
    expect(masked([s, v], [s]).has(v.id)).toBe(true);
  });
  it('整欄：欄頭「VIN」(skipped) 底下 11 列，含右對齊、中間有 — 和 N/A 的格子', () => {
    const s = sk(994, 434, 39, 26);
    const vals = Array.from({ length: 11 }, (_, i) => rd(i === 3 ? '—' : i === 6 ? 'N/A' : `Kevin${'abcdefghijk'[i]}`, 998, 468 + i * 30, 170, 20));
    const right = rd('Lin', 1000, 820, 33, 20); // 右緣和欄頭對齊（靠右的值）
    const m = masked([s, ...vals, right], [s]);
    for (const v of vals) expect(m.has(v.id), v.text).toBe(true);
    expect(m.has(right.id)).toBe(true);
  });
  it('距離太遠、不同欄不同列的框不遮', () => {
    const s = sk(100, 100, 40);
    const farRight = rd('設定', 100 + 40 + 9 * 16 + 20, 100, 40); // > 8 × fontPx
    const otherCol = rd('說明', 600, 300, 40);
    const above = rd('標題', 100, 40, 40);
    const m = masked([s, farRight, otherCol, above], [s]);
    expect([...m]).toEqual([]);
  });
  it('skipped 框的 fontPx 用框高 / WEB_FONT_K 推算（和 segments.ts 一致）', () => {
    const s = sk(100, 100, 40, 30); // fontPx 20 → 同列右邊 160 px
    const at = rd('Kevin', 100 + 40 + 159, 100, 40, 30);
    const past = rd('Lin', 100 + 40 + 162, 100, 40, 30);
    const m = masked([s, at, past], [s]);
    expect(m.has(at.id)).toBe(true);
    expect(m.has(past.id)).toBe(false);
  });
});

describe('(a) 扣住（凍結）的判定（PM 12-19：從上一次完整放行起算；budget 和 nosplit）', () => {
  it('budget、距離上一次完整放行 < T_hold → 扣住；≥ T_hold → 放行（帶 (b)）', () => {
    expect(shouldHold('budget', 1100, 0, 0, 1200)).toBe(true);
    expect(shouldHold('budget', 1199, 0, 0, 1200)).toBe(true);
    expect(shouldHold('budget', 1200, 0, 0, 1200)).toBe(false);
  });
  it('選項 N：nosplit 也在上限內扣住（輪播頁不閃整幀全遮）；超過上限照常放行 (b)', () => {
    expect(shouldHold('nosplit', 100, 0, 0, 1200)).toBe(true);
    expect(shouldHold('nosplit', 1199, 0, 0, 1200)).toBe(true);
    expect(shouldHold('nosplit', 1200, 0, 0, 1200)).toBe(false);
  });
  it('完整的幀不扣住', () => {
    expect(shouldHold(null, 100, 0, 0, 1200)).toBe(false);
  });
  it('T_hold = 0（量測開關）一律不扣住，單獨證明 (b)', () => {
    expect(shouldHold('budget', 1, 0, 0, 0)).toBe(false);
    expect(shouldHold('nosplit', 1, 0, 0, 0)).toBe(false);
  });
  it('從未完整放行過：從第一幀的擷取時間起算，不會無限扣住', () => {
    expect(shouldHold('budget', 1000, null, 0, 1200)).toBe(true);
    expect(shouldHold('budget', 1300, null, 0, 1200)).toBe(false);
    expect(shouldHold('nosplit', 1300, null, 0, 1200)).toBe(false);
  });
});

describe('ReleaseClock（凍結，PM 12-19）', () => {
  it('帶 (b) 的放行不重設完整放行：超過上限以後每個沒跑完的幀都照常放行，不會「凍結 → 全遮 → 再凍結」', () => {
    const c = new ReleaseClock();
    c.released(0, true); // 完整幀
    expect(c.hold('budget', 700, 0, 1200)).toBe(true); // 換頁後第 1 個沒跑完的幀：凍結
    expect(c.hold('budget', 1300, 0, 1200)).toBe(false); // 超過上限 → 放行 (b)
    c.released(1300, false);
    // 以前從「任何放行」起算，這一幀（距上一次放行 700 ms）會再扣住；現在照常放行，畫面會動
    expect(c.hold('budget', 2000, 0, 1200)).toBe(false);
    expect(shouldHold('budget', 2000, 1300, 0, 1200)).toBe(true); // 對照：舊的起算點
    c.released(2000, false);
    expect(c.lastCompleteReleaseAt).toBe(0);
    expect(c.lastReleaseAt).toBe(2000);
    // 出現完整幀 → 回到正常：之後沒跑完的幀又會在上限內凍結
    c.released(2600, true);
    expect(c.hold('nosplit', 3000, 0, 1200)).toBe(true);
  });
  it('ageMs（心跳的 lastReleaseAgeMs）：只有真正放行才歸零；帶 (b) 的放行是新內容，也歸零；從未放行 = -1', () => {
    const c = new ReleaseClock();
    expect(c.ageMs(500)).toBe(-1);
    c.released(1000, true);
    expect(c.ageMs(1400)).toBe(400);
    c.released(2000, false);
    expect(c.ageMs(2250)).toBe(250);
  });
  it('PM 硬性條件：凍結 > 1.5 秒時，心跳的 lastReleaseAgeMs 持續增加，管理者端進入 stale（顯示徽章）', () => {
    const c = new ReleaseClock();
    const viewer = new StaleTracker();
    const hold = 3000; // 換頁的上限候選（第 30 頁的資料定案）
    c.released(0, true);
    // 凍結開始時管理者端是 live（v1.7c：先有一次心跳，否則「還沒收到心跳」本身就是 stale，這個測試會白白通過）
    viewer.beat(0, c.ageMs(0));
    expect(viewer.update(0).stale).toBe(false);
    const ages: number[] = [];
    let stale = false;
    let staleAt = -1;
    // 每 350 ms 回來一個沒跑完的幀（扣住，不呼叫 released）；每 1000 ms 一次心跳
    for (let t = 350; t < hold; t += 350) {
      expect(c.hold('budget', t, 0, hold)).toBe(true);
      if (t % 1000 < 350) {
        const age = c.ageMs(t);
        ages.push(age);
        viewer.beat(t, age);
      }
      if (!stale && viewer.update(t).stale) staleAt = t;
      stale ||= staleAt >= 0;
    }
    // 凍結 > 1.5 秒以後的第一次心跳（回報 2100）才進入；之前（回報 1050）不會（v1.7c stale 公式：只算心跳晚到的部分）
    expect(staleAt).toBe(2100);
    expect(ages.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < ages.length; i++) expect(ages[i]).toBeGreaterThan(ages[i - 1]!);
    expect(c.ageMs(2800)).toBe(2800);
    expect(stale).toBe(true);
    expect(viewer.update(2800).ageMs).toBeGreaterThan(STALE_RULES.enterAfterMs);
  });
});

describe('pipeline 的接線（凍結，PM 12-19）', () => {
  const pl = readSrc(new URL('../src/sender/pipeline.ts', import.meta.url), 'utf8');
  it('lastReleaseAgeMs 用 ReleaseClock.ageMs；沒有另一個放行時間', () => {
    expect(pl).toContain('return this.clock.ageMs(performance.now());');
    expect(pl).not.toContain('this.lastReleaseAt');
  });
  it('扣住的分支不畫、不放行、不重送：只關掉點陣圖、記遙測、continue', () => {
    const start = pl.indexOf('if (this.clock.hold(result.incomplete, holdNow, this.firstCaptureAt ?? capturedAt, HOLD_MS)) {');
    expect(start).toBeGreaterThan(0);
    const branch = pl.slice(start, pl.indexOf('continue;', start));
    expect(branch).toContain('result.bitmap.close();');
    expect(branch).not.toContain('drawImage');
    expect(branch).not.toContain('onReleased');
    expect(branch).not.toContain('clock.released');
  });
  it('放行時告訴時鐘這一幀是否完整（帶 (b) 的版本不算完整）', () => {
    expect(pl).toContain('this.onReleased(now, now - capturedAt, result.incomplete === null,');
    expect(pl).toContain('this.clock.released(now, complete);');
  });
});

describe('b2Relation：(b2) 關係的層級（核心 UN 分層 T1–T4）', () => {
  // 錨點 40×24 → fontPx 16；同列伸展 8 × 16 = 128 px
  const b = sk(200, 200, 40);
  it('同列右 = 1、同列左 = 2、正下方 = 3、整欄 = 4、無關 = null', () => {
    expect(b2Relation(b, rd('王小明', 250, 200, 60))).toBe(1);
    expect(b2Relation(b, rd('王小明', 100, 200, 60))).toBe(2);
    expect(b2Relation(b, rd('王小明', 200, 240, 60))).toBe(3);
    expect(b2Relation(b, rd('王小明', 205, 600, 60))).toBe(4);
    expect(b2Relation(b, rd('王小明', 900, 600, 60))).toBeNull();
    expect(b2Relation(b, rd('王小明', 200, 100, 60))).toBeNull(); // 上方不算
  });
  it('同列伸展的邊界：右側 128 px 內 = 1，超過且不在下方 = null', () => {
    expect(b2Relation(b, rd('x', 240 + 128, 200, 30))).toBe(1);
    expect(b2Relation(b, rd('x', 240 + 129, 200, 30))).toBeNull();
  });
  it('isB2Neighbor 與 b2Relation !== null 一致', () => {
    for (const r of [rd('a', 250, 200, 60), rd('a', 100, 200, 60), rd('a', 200, 240, 60), rd('a', 205, 600, 60), rd('a', 900, 600, 60)])
      expect(isB2Neighbor(b, r)).toBe(b2Relation(b, r) !== null);
  });
});

describe('重構前後等價：isB2Neighbor（b2Relation 之前的版本逐字保留在此當參考）', () => {
  // 重構前的實作（2026-12-16 14:19 寫進 repo 的版本），只把 import 的常數換成字面值
  const vOv = (a: TextBox, b: TextBox) => Math.min(a.rect.y + a.rect.h, b.rect.y + b.rect.h) - Math.max(a.rect.y, b.rect.y);
  const xOv = (a: TextBox, b: TextBox) => Math.min(a.rect.x + a.rect.w, b.rect.x + b.rect.w) - Math.max(a.rect.x, b.rect.x);
  function oldIsB2Neighbor(b: TextBox, r: TextBox): boolean {
    const f = b.rect.h / 1.5;
    const bR = b.rect.x + b.rect.w;
    const bB = b.rect.y + b.rect.h;
    const sameRow = vOv(b, r) >= 0.5 * Math.min(b.rect.h, r.rect.h);
    if (sameRow) {
      const right = r.rect.x - bR;
      if (right >= -1 && right <= 8 * f) return true;
      const left = b.rect.x - (r.rect.x + r.rect.w);
      if (left >= -1 && left <= 8 * f) return true;
    }
    const below = r.rect.y - bB;
    if (below >= -1) {
      if (below <= 2 * b.rect.h && (xOv(b, r) > 0 || Math.abs(r.rect.x - b.rect.x) < 0.5 * b.rect.h)) return true;
      const tol = 2 * f;
      const rR = r.rect.x + r.rect.w;
      if (xOv(b, r) > 0 || Math.abs(r.rect.x - b.rect.x) < tol || Math.abs(rR - bR) < tol || Math.abs(r.rect.x + r.rect.w / 2 - (b.rect.x + b.rect.w / 2)) < tol) return true;
    }
    return false;
  }
  it('fontPx 換算與舊版相同（WEB_FONT_K = 1.5）', async () => {
    const { WEB_FONT_K } = await import('../src/sender/segments');
    expect(WEB_FONT_K).toBe(1.5);
  });
  it('錨點 × 可讀框的網格（位置、大小、邊界 ±1 px）結果完全相同', () => {
    let cases = 0;
    for (const [bw, bh] of [[40, 24], [18, 12], [120, 36]] as const) {
      const b = sk(300, 300, bw, bh);
      const rs: TextBox[] = [];
      for (let x = 0; x <= 900; x += 9) for (let y = 150; y <= 900; y += 11) for (const [w, h] of [[30, 12], [60, 24], [200, 36]] as const) rs.push(rd('王小明', x, y, w, h));
      for (const r of rs) {
        expect(isB2Neighbor(b, r), `${JSON.stringify(b.rect)} ${JSON.stringify(r.rect)}`).toBe(oldIsB2Neighbor(b, r));
        cases++;
      }
    }
    expect(cases).toBeGreaterThan(30000);
  }, 30_000);
});
