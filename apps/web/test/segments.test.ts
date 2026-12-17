/**
 * QA 捲動外露的回歸測試：號碼被 rec 切段（或被 det 拆成兩框）時，整串號碼的每個字都必須被遮罩覆蓋。
 * 合成的「字形」：每個字元是一塊深色矩形（亮度 30），背景 250；字與字之間 1 px，號碼內空白 5 px，詞與詞之間 28 px。
 * rec 以模擬方式產生：段內的字依序輸出，相鄰字距 ≥ 4 px 時插入空白（與真實 OCR 一樣）。
 */
import { describe, expect, it } from 'vitest';
import { classify, planMasks, rectCoveredByMasks, type Rect, type TextBox } from '@anon/privacy-core';
import { blankColumnFn, splitLongBox, type DetBox, type RecResult } from '../src/sender/ppocr';
import { INK_DELTA } from '../src/sender/rec-cache';
import { mergeSegments } from '../src/sender/segments';
import { lineCandidates, unreadableNeighborCandidates } from '../src/sender/lines';
import { unreadableCandidates } from '../src/sender/unreadable';
import { analysisContext } from '../src/sender/sanitize';

const W = 1920;
const H = 40;
const Y0 = 12; // 字形上緣
const GH = 12; // 字形高（det 框高 20，與 QA 畫面相同 → 字間空白門檻 5 px）
type Glyph = { ch: string; x0: number; x1: number; pii: boolean };

function charW(ch: string): number {
  if (/[　-鿿]/.test(ch)) return 16;
  if (ch === '-' || ch === '+') return 6;
  return 9;
}

/** 依序排版 tokens；token 內空白 = 5 px，token 之間 = 28 px。回傳字形與亮度圖。 */
function layout(tokens: { text: string; pii?: boolean }[], startX: number): { glyphs: Glyph[]; luma: Uint8Array } {
  const glyphs: Glyph[] = [];
  let x = startX;
  for (const t of tokens) {
    for (const ch of t.text) {
      if (ch === ' ') {
        x += 5;
        continue;
      }
      const w = charW(ch);
      glyphs.push({ ch, x0: x, x1: x + w, pii: !!t.pii });
      x += w + 1;
    }
    x += 28;
  }
  const luma = new Uint8Array(W * H).fill(250);
  for (const g of glyphs) for (let y = Y0; y < Y0 + GH; y++) luma.fill(30, y * W + g.x0, y * W + g.x1);
  return { glyphs, luma };
}

/** 模擬 rec：段內字形依序輸出，相鄰字距 ≥ 4 px 插入空白。 */
function fakeRec(glyphs: Glyph[], seg: DetBox): RecResult {
  const inside = glyphs.filter((g) => g.x0 >= seg.x0 && g.x1 <= seg.x1);
  let text = '';
  inside.forEach((g, i) => {
    if (i > 0 && g.x0 - inside[i - 1]!.x1 >= 4) text += ' ';
    text += g.ch;
  });
  // 跨切點的字形（不該發生：切點只在背景欄）→ 讀不出來
  const cut = glyphs.some((g) => g.x0 < seg.x0 && g.x1 > seg.x0);
  return { text: cut ? '' : text, confidence: cut ? 0 : 0.97 };
}

const covered = (g: Glyph, masks: { rect: Rect }[]) => rectCoveredByMasks({ x: g.x0, y: Y0, w: g.x1 - g.x0, h: GH }, masks); // v0.10：聯集判定

/** det 框：字形外接框外擴 pad（pad 決定框高 → 決定每段最大寬度 → 決定切點位置）。 */
function detBoxOf(glyphs: Glyph[], pad = 4, from = 0, to = glyphs.length): DetBox {
  const gs = glyphs.slice(from, to);
  return { x0: Math.max(0, gs[0]!.x0 - pad), y0: Math.max(0, Y0 - pad), x1: Math.min(W, gs.at(-1)!.x1 + pad), y1: Math.min(H, Y0 + GH + pad) };
}

function pipeline(dets: DetBox[], glyphs: Glyph[], luma: Uint8Array): { boxes: TextBox[]; masks: { rect: Rect }[]; splits: number } {
  let id = 0;
  let splits = 0;
  const boxes = dets.map((b) => {
    const split = splitLongBox(b, blankColumnFn(luma, W, b), blankColumnFn(luma, W, b, INK_DELTA));
    splits += split ? split.segs.length - 1 : 0;
    const results = split ? split.segs.map((s) => fakeRec(glyphs, s)) : [];
    return mergeSegments(`b${++id}`, b, split, results);
  });
  // 與 analysis.worker.ts 相同：逐框 ＋ 行片段 ＋ 讀不出字
  const ctx = analysisContext(W, H, 1);
  const cands = [...classify(boxes, ctx), ...lineCandidates(boxes, ctx), ...unreadableCandidates(boxes), ...unreadableNeighborCandidates(boxes)];
  const masks = planMasks(boxes, cands, 1, { width: W, height: H }, { luma });
  return { boxes, masks, splits };
}

const FORMATS = ['0912 345 678', '0912-345-678', '+886 912 345 678', '+886-912-345-678', '0912345678'];
const LABELS = ['手機', '電話', 'Mobile'];
const FILLER = ['報表', '客戶名單', 'Dashboard', 'TWD 4,560', '已完成', '截止日', 'Owner', '專案代號'];

describe('split rec segments are merged before classify (QA scroll leak)', () => {
  for (const fmt of FORMATS) {
    for (const where of ['start', 'middle', 'end'] as const) {
      it(`every glyph of "${fmt}" is masked at the ${where} of a long line, for every split position`, () => {
        let sawSplitInside = false;
        let sawLabelApart = false;
        // 掃過「框高」（每段最大寬度）與「號碼前的字數」，讓切點落在號碼內、標籤與號碼之間等各種相對位置
        let cases = 0;
        for (let pad = 2; pad <= 9; pad++) for (let extra = 0; extra <= (where === 'start' ? 0 : 24); extra += 3) {
          const label = LABELS[(pad + extra) % LABELS.length]!;
          const pre = where === 'start' ? 0 : where === 'middle' ? 4 : 9;
          const tokens = [
            ...Array.from({ length: pre }, (_, i) => ({ text: FILLER[i % FILLER.length]! })),
            ...(extra ? [{ text: 'x'.repeat(extra) }] : []),
            { text: label },
            { text: fmt, pii: true },
            ...Array.from({ length: where === 'end' ? 0 : 5 }, (_, i) => ({ text: FILLER[(i + 3) % FILLER.length]! })),
          ];
          const { glyphs, luma } = layout(tokens, 40);
          const det = detBoxOf(glyphs, pad);
          const { masks, splits, boxes } = pipeline([det], glyphs, luma);
          if (splits === 0) continue;
          cases++;
          const pii = glyphs.filter((g) => g.pii);
          const uncovered = pii.filter((g) => !covered(g, masks)).map((g) => g.ch).join('');
          expect(uncovered, `pad ${pad} extra ${extra}: unmasked "${uncovered}" in "${boxes[0]!.text}"`).toBe('');
          const split = splitLongBox(det, blankColumnFn(luma, W, det), blankColumnFn(luma, W, det, INK_DELTA))!;
          const cuts = split.segs.slice(1).map((s) => s.x0);
          if (cuts.some((c) => c > pii[0]!.x0 && c < pii.at(-1)!.x1)) sawSplitInside = true;
          const labelEnd = glyphs[glyphs.indexOf(pii[0]!) - 1]!.x1;
          if (cuts.some((c) => c >= labelEnd && c <= pii[0]!.x0)) sawLabelApart = true;
        }
        expect(cases).toBeGreaterThan(5);
        // 帶空白的格式一定要測到「切在號碼裡」；其餘至少測到其中一種切法
        if (fmt.includes(' ') && where !== 'start') expect(sawSplitInside).toBe(true);
        expect(sawSplitInside || sawLabelApart || where === 'start').toBe(true);
      });
    }
  }

  for (const fmt of FORMATS) {
    it(`"${fmt}" split by det into two boxes at every possible gap: every glyph masked (PM 補充 5)`, () => {
      const tokens = [{ text: '報表' }, { text: '截止日' }, { text: '手機' }, { text: fmt, pii: true }, { text: 'Owner' }, { text: '已完成' }];
      const { glyphs, luma } = layout(tokens, 40);
      const pii = glyphs.filter((g) => g.pii);
      const first = glyphs.indexOf(pii[0]!);
      const last = glyphs.indexOf(pii.at(-1)!);
      // 切在標籤與號碼之間、號碼內每一個字之間（含號碼內空白）
      let cases = 0;
      for (let k = first; k <= last; k++) {
        const dets = [detBoxOf(glyphs, 4, 0, k), detBoxOf(glyphs, 4, k)];
        const mid = Math.ceil((glyphs[k - 1]!.x1 + glyphs[k]!.x0) / 2); // 兩框不重疊、不切到字形
        dets[0]!.x1 = Math.min(dets[0]!.x1, mid);
        dets[1]!.x0 = Math.max(dets[1]!.x0, mid);
        const { masks, boxes } = pipeline(dets, glyphs, luma);
        const uncovered = pii.filter((g) => !covered(g, masks)).map((g) => g.ch).join('');
        expect(uncovered, `cut before #${k}: unmasked "${uncovered}" in ${JSON.stringify(boxes.map((b) => b.text))}`).toBe('');
        cases++;
      }
      expect(cases).toBe(last - first + 1);
    });
  }

  it('a number fragment next to an unreadable box on the same line is masked (head and tail side)', () => {
    const { glyphs, luma } = layout([{ text: '報表' }, { text: '手機' }, { text: '0912 345 678', pii: true }, { text: 'Owner' }], 40);
    const pii = glyphs.filter((g) => g.pii);
    const k = glyphs.indexOf(pii[0]!) + 3; // 「091」｜「2 345 678 Owner」
    const mid = Math.ceil((glyphs[k - 1]!.x1 + glyphs[k]!.x0) / 2);
    const left = { ...detBoxOf(glyphs, 4, 0, k), x1: mid };
    const right = { ...detBoxOf(glyphs, 4, k), x0: mid };
    for (const bad of ['left', 'right'] as const) {
      const boxes: TextBox[] = [left, right].map((d, i) => {
        const r = fakeRec(glyphs, d);
        const unreadable = (bad === 'left') === (i === 0);
        return { id: `b${i}`, text: unreadable ? '' : r.text, rect: { x: d.x0, y: d.y0, w: d.x1 - d.x0, h: d.y1 - d.y0 }, confidence: unreadable ? 0 : 0.97, fontPx: 20 };
      });
      const ctx = analysisContext(W, H, 1);
      const cands = [...classify(boxes, ctx), ...lineCandidates(boxes, ctx), ...unreadableCandidates(boxes), ...unreadableNeighborCandidates(boxes)];
      const masks = planMasks(boxes, cands, 1, { width: W, height: H }, { luma });
      const uncovered = pii.filter((g) => !covered(g, masks)).map((g) => g.ch).join('');
      expect(uncovered, `${bad} unreadable`).toBe('');
    }
  });

  it('without any background column to cut at, the whole det box is masked (fail-closed)', () => {
    const glyphs: Glyph[] = [{ ch: '■', x0: 40, x1: 1500, pii: false }];
    const luma = new Uint8Array(W * H).fill(250);
    for (let y = Y0; y < Y0 + GH; y++) luma.fill(30, y * W + 40, y * W + 1500);
    const det = detBoxOf(glyphs);
    expect(splitLongBox(det, blankColumnFn(luma, W, det), blankColumnFn(luma, W, det, INK_DELTA))).toBeNull();
    const { boxes, masks } = pipeline([det], glyphs, luma);
    expect(boxes[0]!.confidence).toBe(0);
    expect(rectCoveredByMasks({ x: det.x0, y: Y0, w: det.x1 - det.x0, h: GH }, masks)).toBe(true); // 讀不出來 → 整框（字形那幾列）都遮
  });

  it('segments are contiguous and never overlap; joins mark word gaps', () => {
    const { glyphs, luma } = layout(Array.from({ length: 20 }, (_, i) => ({ text: FILLER[i % FILLER.length]! })), 40);
    const det = detBoxOf(glyphs);
    const split = splitLongBox(det, blankColumnFn(luma, W, det), blankColumnFn(luma, W, det, INK_DELTA))!;
    expect(split.segs.length).toBeGreaterThan(1);
    expect(split.joins).toHaveLength(split.segs.length - 1);
    for (let i = 1; i < split.segs.length; i++) expect(split.segs[i]!.x0).toBe(split.segs[i - 1]!.x1);
    expect(split.segs[0]!.x0).toBe(det.x0);
    expect(split.segs.at(-1)!.x1).toBe(det.x1);
  });

  it('an empty segment makes the whole det box unreadable (masked whole)', () => {
    const det = { x0: 0, y0: 0, x1: 600, y1: 20 };
    const split = { segs: [{ ...det, x1: 300 }, { ...det, x0: 300 }], joins: ['space' as const] };
    const b = mergeSegments('x', det, split, [{ text: '手機 0912', confidence: 0.95 }, { text: '', confidence: 0.9 }]);
    expect(b.confidence).toBe(0);
    expect(unreadableCandidates([b])).toHaveLength(1);
  });
});
