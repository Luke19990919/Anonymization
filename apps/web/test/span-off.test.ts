/**
 * span 止血的回歸測試（PM 12-16 隱私裁定，核心方案 A；見 src/sender/span-off.ts）。
 * 「標籤 值 第二個標籤: 內容」的長框被 rec 切成兩段時，政策的 span 只落在後段；span 保留的話，值所在的前段不會被遮。
 * 止血後，送進 planMasks 的候選都沒有 span，整個框都要被遮罩覆蓋。合成假資料、合成灰階。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { clampRect, classify, coverageBounds, planMasks, rectCoveredByMasks, type Candidate, type Rect, type TextBox } from '@anon/privacy-core';
import type { DetBox, RecResult, Split } from '../src/sender/ppocr';
import { mergeSegments } from '../src/sender/segments';
import { lineCandidates, unreadableNeighborCandidates } from '../src/sender/lines';
import { unreadableCandidates } from '../src/sender/unreadable';
import { analysisContext } from '../src/sender/sanitize';
import { spanBoxIds, spanOffOutcome, stripSpans } from '../src/sender/span-off';

const W = 1200;
const H = 200;
const FRAME = { width: W, height: H };

/** 合成灰階：背景 250，每段裡每 16 px 畫一塊 12 px 寬的深色字形（亮度 30），段與段之間留背景欄。 */
function lumaOf(segs: readonly DetBox[]): Uint8Array {
  const l = new Uint8Array(W * H).fill(250);
  for (const s of segs) for (let x = s.x0 + 4; x < s.x1 - 4; x++) if ((x - s.x0 - 4) % 16 < 12) for (let y = s.y0 + 4; y < s.y1 - 4; y++) l[y * W + x] = 30;
  return l;
}

/** 兩段框：第一段到第一個冒號（半形或全形，含），第二段是冒號後面的內容；和 splitLongBox 一樣只在背景欄切開。 */
function twoSegmentBox(text: string): { box: TextBox; segs: DetBox[] } {
  const cut = text.search(/[:：]/) + 1;
  if (cut <= 0) throw new Error(`no colon: ${text}`);
  const head = text.slice(0, cut);
  const tail = text.slice(cut).trimStart();
  const seg1: DetBox = { x0: 100, y0: 80, x1: 100 + head.length * 16 + 8, y1: 104 };
  const seg2: DetBox = { x0: seg1.x1 + 24, y0: 80, x1: seg1.x1 + 24 + tail.length * 16 + 8, y1: 104 };
  const det: DetBox = { x0: seg1.x0, y0: seg1.y0, x1: seg2.x1, y1: seg2.y1 };
  const split: Split = { segs: [seg1, seg2], joins: ['space'] };
  const rec = (t: string): RecResult => ({ text: t, confidence: 0.97 });
  const box = mergeSegments('b', det, split, [rec(head), rec(tail)]);
  return { box, segs: [seg1, seg2] };
}

/** 與 analysis.worker.ts 相同的候選來源（逐框、行片段、讀不出字、鄰接）。 */
function candidatesOf(boxes: readonly TextBox[]): Candidate[] {
  const ctx = analysisContext(W, H, 1);
  return [...classify(boxes, ctx), ...lineCandidates(boxes, ctx), ...unreadableCandidates(boxes), ...unreadableNeighborCandidates(boxes)];
}

const required = (r: Rect): Rect => clampRect(coverageBounds(r, 1).required, FRAME) ?? r;
const rectOf = (d: DetBox): Rect => ({ x: d.x0, y: d.y0, w: d.x1 - d.x0, h: d.y1 - d.y0 });

const TWO_LABEL = [
  '姓名 王小明 備註: 無',
  '戶別 5F-3 備註: 已繳',
  '地址 台北市信義區松仁路100號 備註: 管理室',
  // QA 外露 1 的原句形狀（12-16，v8e 重現）：標籤和人名黏在一起、全形冒號
  '收件人陳大文地址： 台北市信義區松仁路100號',
  '收件人陳大文地址：台北市信義區松仁路100號',
];

describe('stripSpans（送進 planMasks 前的安全保證）', () => {
  it('每個候選都沒有 span，其他欄位不變，也不改動輸入', () => {
    const input: Candidate[] = [
      { boxId: 'a', category: 'personal_info', reason: 'NAME_PATTERN', confidence: 0.6, span: { start: 3, end: 6 } },
      { boxId: 'b', category: 'account', reason: 'PHONE_MOBILE', confidence: 0.9 },
      { boxId: 'c', category: 'unknown_sensitive', reason: 'REC_UNREADABLE', confidence: 1, span: { start: 0, end: 4 } },
    ];
    const out = stripSpans(input);
    expect(out.every((c) => c.span === undefined && !('span' in c))).toBe(true);
    expect(out).toEqual([
      { boxId: 'a', category: 'personal_info', reason: 'NAME_PATTERN', confidence: 0.6 },
      { boxId: 'b', category: 'account', reason: 'PHONE_MOBILE', confidence: 0.9 },
      { boxId: 'c', category: 'unknown_sensitive', reason: 'REC_UNREADABLE', confidence: 1 },
    ]);
    expect(input[0]!.span).toEqual({ start: 3, end: 6 });
    expect(spanBoxIds(input)).toEqual(new Set(['a', 'c']));
    expect(spanOffOutcome(spanBoxIds(input))).toEqual(new Map([['a', ['SPAN_OFF']], ['c', ['SPAN_OFF']]]));
    expect(spanOffOutcome(undefined).size).toBe(0);
  });

  it('worker：唯一的 planMasks 呼叫拿到的是 stripSpans 之後的 cands；whole 集合和探針看的也是拿掉 span 的清單', () => {
    const w = readFileSync(new URL('../src/sender/analysis.worker.ts', import.meta.url), 'utf8');
    expect(w.match(/planMasks\(/g)).toHaveLength(1);
    const cut = w.indexOf('const cands = stripSpans([...ruleCands, ...extra, ...semanticCands]);');
    expect(cut).toBeGreaterThan(0);
    expect(w.indexOf('masks = planMasks(boxes, cands, dpiScale')).toBeGreaterThan(cut);
    // 中間沒有重新指定 cands
    expect(w.slice(cut + 10, w.indexOf('masks = planMasks(boxes, cands, dpiScale'))).not.toMatch(/\bcands\s*=/);
    const strip = w.indexOf('ruleCands = stripSpans(ruleCands);');
    for (const s of ['semanticCands = stripSpans(semanticCands);', 'const lineCands = stripSpans(lineCandsRaw);', 'const neighborCands = stripSpans(neighborCandsRaw);']) expect(w.indexOf(s)).toBeGreaterThan(strip - 1);
    expect(strip).toBeGreaterThan(0);
    expect(w.indexOf('const whole = new Set(')).toBeGreaterThan(w.indexOf('const neighborCands = stripSpans(neighborCandsRaw);'));
    // 探針：止血期間 spanOutcome 只會是 SPAN_OFF
    expect(w).not.toMatch(/=\s*spanOutcomes\(/);
    expect(w).not.toMatch(/import \{[^}]*\bspanOutcomes\b[^}]*\} from '\.\/mask-probe'/);
    // 未拿掉 span 的清單（…Raw）只能出現在宣告、stripSpans(…Raw) 和量測建置的 spanBoxIds(…) 裡（註解不算）
    const code = w.split('\n').filter((l) => !l.trimStart().startsWith('//'));
    const rawLines = code.filter((l) => /\b(?:lineCandsRaw|neighborCandsRaw)\b/.test(l));
    expect(rawLines.length).toBeGreaterThan(0);
    for (const l of rawLines) {
      const rest = l
        .replace(/^\s*const lineCandsRaw = lineScope\.kept;\s*$/, '')
        .replace(/^\s*const neighborCandsRaw = scope \? scopeShapeFilter\(scan\.cands, boxes, scope\)\.kept : scan\.cands;\s*$/, '')
        .replace(/stripSpans\((?:lineCandsRaw|neighborCandsRaw)\)/g, '')
        .replace(/spanBoxIds\(\[[^\]]*\]\)/, '');
      expect(rest, l.trim()).not.toMatch(/\b(?:lineCandsRaw|neighborCandsRaw)\b/);
    }
    // v1 scope（PM 12-18）：…Raw 的來源只能在那兩行精確的宣告裡出現，不能繞過 stripSpans 直接拿來用
    const only = (re: RegExp, decl: RegExp) => {
      const hits = code.filter((l) => re.test(l));
      expect(hits.length, String(re)).toBe(1);
      expect(hits[0], String(re)).toMatch(decl);
    };
    only(/\blineScope\.kept\b/, /^\s*const lineCandsRaw = lineScope\.kept;\s*$/);
    // v1.8a（核心 12-19 形狀原則）：鄰接候選先過 scopeShapeFilter（只會拿掉候選），取 .kept；沒有 scope 時照舊是 scan.cands
    only(/\bscan\.cands\b/, /^\s*const neighborCandsRaw = scope \? scopeShapeFilter\(scan\.cands, boxes, scope\)\.kept : scan\.cands;\s*$/);
    only(/\bscopeShapeFilter\(/, /^\s*const neighborCandsRaw = scope \? scopeShapeFilter\(scan\.cands, boxes, scope\)\.kept : scan\.cands;\s*$/);
    // 還沒過 scope 的行片段候選（帶 span）只能在宣告和 scopeFilterCandidates 那一行出現
    const scoped = code.filter((l) => /\blineCandsScoped\b/.test(l));
    expect(scoped).toHaveLength(2);
    expect(scoped[0]).toMatch(/^\s*const lineCandsScoped = lineCandidates\(boxes, pageCtx\);\s*$/);
    expect(scoped[1]).toMatch(/^\s*const lineScope = scope \? scopeFilterCandidates\(lineCandsScoped, boxes, scope\) : \{ kept: lineCandsScoped, released: \[\] \};\s*$/);
    // lineScope、scan 本身不能整個拿去當候選（只能取 .kept／.released／.cands／.keptUnreadable）
    for (const l of code.filter((x) => /\b(?:lineScope|scan)\b/.test(x))) {
      expect(l.replace(/\b(?:lineScope|scan)\.(?:kept|released|cands|keptUnreadable)\b/g, '').replace(/const (?:lineScope|scan) = /, ''), l.trim()).not.toMatch(/\b(?:lineScope|scan)\b/);
    }
  });
});

describe('雙標籤長框（rec 切成兩段）：整個框都要遮住', () => {
  for (const text of TWO_LABEL) {
    it(`「${text}」`, () => {
      const { box, segs } = twoSegmentBox(text);
      expect(box.chars).toHaveLength(2); // 多段框才有逐段 chars，span 才會生效
      const luma = lumaOf(segs);
      const cands = candidatesOf([box]);
      expect(cands.some((c) => c.boxId === 'b')).toBe(true);

      // 反向對照：span 保留時（止血前的行為），值所在的第一段沒被遮 → 這個測試抓得到外露。
      // v8.1 規則（PM 12-17 凍結）對這些框直接整框遮、不給 span：那時沒有可對照的外露，改成直接要求整框被覆蓋。
      const before = planMasks([box], cands, 1, FRAME, { luma });
      if (cands.some((c) => c.span !== undefined)) expect(rectCoveredByMasks(rectOf(segs[0]!), before)).toBe(false);
      else for (const s of segs) expect(rectCoveredByMasks(rectOf(s), before)).toBe(true);

      // 止血：送進 planMasks 的候選都沒有 span → 整個 det 框（外擴、夾邊）都被覆蓋
      const stripped = stripSpans(cands);
      expect(stripped.every((c) => c.span === undefined)).toBe(true);
      const after = planMasks([box], stripped, 1, FRAME, { luma });
      expect(rectCoveredByMasks(required(box.rect), after)).toBe(true);
      for (const s of segs) expect(rectCoveredByMasks(rectOf(s), after)).toBe(true);
    });
  }
});

// 不依賴規則的反向對照（核心 v8.2 第 3 項）：v8.1 以後規則對這些框不給 span，上面那個 if 分支的反向對照不會執行。
// 這裡自己造一個只落在第二段的 span 候選：span 保留時（止血前）值所在的第一段沒被遮，stripSpans 以後整個框都被遮。
// 這樣不管規則以後給不給 span，都能證明 stripSpans＋planMasks 這條路徑擋得住外露。
describe('span 止血的反向對照（不依賴規則：自造只落在第二段的 span）', () => {
  for (const text of TWO_LABEL) {
    it(`「${text}」`, () => {
      const { box, segs } = twoSegmentBox(text);
      expect(box.chars).toHaveLength(2);
      const tail = text.slice(text.search(/[:：]/) + 1).trimStart();
      expect(box.text.endsWith(tail)).toBe(true);
      const start = box.text.length - tail.length;
      const forced: Candidate[] = [{ boxId: 'b', category: 'personal_info', reason: 'NAME_PATTERN', confidence: 0.9, span: { start, end: box.text.length } }];
      const luma = lumaOf(segs);
      // span 保留：遮罩只落在第二段（貼字形內收，所以只檢查有交集），第一段（標籤＋值）完全沒被碰到 → 反向對照抓得到外露
      const before = planMasks([box], forced, 1, FRAME, { luma });
      const hits = (r: Rect) => before.some((m) => m.rect.x < r.x + r.w && r.x < m.rect.x + m.rect.w && m.rect.y < r.y + r.h && r.y < m.rect.y + m.rect.h);
      expect(hits(rectOf(segs[1]!))).toBe(true);
      expect(hits(rectOf(segs[0]!))).toBe(false);
      expect(rectCoveredByMasks(rectOf(segs[0]!), before)).toBe(false);
      // 止血：拿掉 span 以後整個框都被遮
      const after = planMasks([box], stripSpans(forced), 1, FRAME, { luma });
      expect(rectCoveredByMasks(required(box.rect), after)).toBe(true);
      for (const s of segs) expect(rectCoveredByMasks(rectOf(s), after)).toBe(true);
    });
  }
});

// det 把雙標籤列拆成四個框（不是 rec 切段）時沒有 chars，值的框靠逐框規則整框遮；行片段的 span 只決定哪些框「多」一個候選
describe('det 拆成四個框的雙標籤列：值的框一定有候選', () => {
  it.each([
    ['姓名', '王小明', '備註:', '無'],
    ['戶別', '5F-3', '備註:', '已繳'],
    ['收件人', '陳大文', '備註:', '放管理室'],
    ['地址', '台北市信義區松仁路100號', '備註:', '管理室'],
  ])('%s %s %s %s', (...parts: string[]) => {
    let x = 100;
    const boxes: TextBox[] = parts.map((t, i) => {
      const w = Math.max(24, t.length * 16);
      const b: TextBox = { id: `p${i}`, text: t, rect: { x, y: 80, w, h: 24 }, confidence: 0.98, fontPx: 16 };
      x += w + 14;
      return b;
    });
    const cands = stripSpans(candidatesOf(boxes));
    expect(cands.some((c) => c.boxId === 'p1')).toBe(true);
  });
});
