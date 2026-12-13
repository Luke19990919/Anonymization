/**
 * 墨水校正測試用的合成灰階場景（TS 與 Rust 共用格式）。
 * 場景 = 背景值 + 依序填色的整數矩形 [x, y, w, h, value]（超出影格的部分忽略，後畫的蓋過先畫的）。
 */
import type { Candidate, CharBox, FrameSize, Rect, TextBox } from '../src/index.js';
import { defaultMinGapPx } from '../src/index.js';
import { rng } from './helpers.js';

export type Fill = [number, number, number, number, number];
export type Scene = { background: number; fills: Fill[] };

export function renderScene(scene: Scene, frame: FrameSize): Uint8Array {
  const out = new Uint8Array(frame.width * frame.height).fill(scene.background);
  for (const [x, y, w, h, v] of scene.fills) {
    const x0 = Math.max(0, x);
    const y0 = Math.max(0, y);
    const x1 = Math.min(frame.width, x + w);
    const y1 = Math.min(frame.height, y + h);
    for (let yy = y0; yy < y1; yy++) out.fill(v, yy * frame.width + x0, yy * frame.width + Math.max(x0, x1));
  }
  return out;
}

const mix = (bg: number, ink: number, t: number): number => Math.round(bg + (ink - bg) * t);

type Word = { x0: number; x1: number; glyphs: [number, number][] };

/** 一行字：每個字是實心矩形，可選左右各一欄反鋸齒。回傳每個詞的範圍與每個字的 [x0, x1)。 */
function layWords(
  r: () => number,
  fills: Fill[],
  startX: number,
  y: number,
  gh: number,
  bg: number,
  ink: number,
  words: number,
  intraGap: () => number,
  interGap: () => number,
  aa: boolean,
): Word[] {
  const out: Word[] = [];
  let x = startX;
  for (let w = 0; w < words; w++) {
    const n = 2 + Math.floor(r() * 4);
    const glyphs: [number, number][] = [];
    for (let g = 0; g < n; g++) {
      if (g > 0) x += intraGap();
      const gw = Math.max(3, Math.round(gh * (0.4 + 0.5 * r())));
      if (aa) {
        fills.push([x, y, 1, gh, mix(bg, ink, 0.5)]);
        x += 1;
      }
      fills.push([x, y, gw, gh, ink]);
      x += gw;
      if (aa) {
        fills.push([x, y, 1, gh, mix(bg, ink, 0.5)]);
        x += 1;
      }
      glyphs.push([x - gw - (aa ? 2 : 0), x]);
    }
    out.push({ x0: glyphs[0]![0], x1: x, glyphs });
    x += interGap();
  }
  return out;
}

function theme(r: () => number): { bg: number; ink: number } {
  const dark = r() < 0.5;
  const low = r() < 0.25;
  const bg = dark ? Math.floor(r() * 50) : 205 + Math.floor(r() * 51);
  const contrast = low ? 40 + Math.floor(r() * 40) : 120 + Math.floor(r() * 80);
  return { bg, ink: dark ? Math.min(255, bg + contrast) : Math.max(0, bg - contrast) };
}

export type RefineCase = {
  seed: number;
  frame: FrameSize;
  scene: Scene;
  rect: Rect;
  opts: { threshold?: number };
  /** 目標詞的墨水外接框（地面真值），以及它與其他墨水之間是否至少隔 G+1 px（含 OCR 框沒有碰到其他詞）。 */
  target: Rect;
  clear: boolean;
};

/** 隨機 refine 案例：一行字，OCR 框為目標詞外接框加上偏移與尺寸抖動；可能有表格線或上下鄰行。 */
export function randomRefineCase(seed: number): RefineCase {
  const r = rng(seed * 7919 + 17);
  const frame = { width: 160 + Math.floor(r() * 160), height: 70 + Math.floor(r() * 60) };
  const minWidth = (end: number): void => {
    // 排完字才定寬：內容一定在影格內（右側留 0–2 倍字高，偶爾讓字貼齊右緣）
    frame.width = Math.max(frame.width, end + Math.floor(r() * 2 * gh));
  };
  const { bg, ink } = theme(r);
  const gh = 8 + Math.floor(r() * 17);
  const boxH = Math.max(4, gh + Math.round((r() - 0.5) * 4));
  const G = defaultMinGapPx(boxH);
  const y = gh + Math.floor(r() * Math.max(1, frame.height - 3 * gh));
  const fills: Fill[] = [];
  const aa = r() < 0.5;
  const words = layWords(
    r,
    fills,
    4 + Math.floor(r() * 20),
    y,
    gh,
    bg,
    ink,
    1 + Math.floor(r() * 3),
    () => 1 + Math.floor(r() * Math.max(1, G - 1)),
    () => G + 2 + Math.floor(r() * gh),
    aa,
  );
  minWidth(words.at(-1)!.x1);
  const ti = Math.floor(r() * words.length);
  const tw = words[ti]!;
  const target: Rect = { x: tw.x0, y, w: tw.x1 - tw.x0, h: gh };
  let clear = true;

  const extra = r();
  let lineY: number | undefined;
  let neighborBottom: number | undefined;
  if (extra < 0.2) {
    // 表格線：距字底 d px（d 可能 < G → 預期 UNRESOLVED 或合併）
    const d = Math.floor(r() * (G + 3));
    lineY = y + gh + d;
    fills.push([0, lineY, frame.width, 1, ink]);
    if (d <= G) clear = false;
  } else if (extra < 0.35) {
    // 上方鄰行
    const d = 1 + Math.floor(r() * (G + 4));
    neighborBottom = y - d;
    fills.push([tw.x0, y - d - gh, tw.x1 - tw.x0, gh, ink]);
    if (d <= G) clear = false;
  }

  const dx = Math.round((r() - 0.5) * 2 * gh);
  const dy = Math.round((r() - 0.5) * (gh / 1.5));
  const rect: Rect = {
    x: target.x + dx + (r() < 0.3 ? r() : 0),
    y: target.y + dy,
    w: Math.max(1, target.w + Math.round((r() - 0.5) * 6)),
    h: boxH,
  };
  // OCR 框偏移後離表格線或鄰行 ≤ G → 擴張會合法地吃進去，不算「乾淨」
  if (lineY !== undefined && lineY <= Math.ceil(rect.y + rect.h) + G) clear = false;
  if (neighborBottom !== undefined && neighborBottom + G >= Math.floor(rect.y)) clear = false;
  // OCR 框碰到其他詞 → 不算「乾淨」（擴張會合法地吃進鄰詞）
  for (const [k, w] of words.entries()) {
    if (k === ti) continue;
    const gapL = w.x0 - (rect.x + rect.w);
    const gapR = rect.x - w.x1;
    if (Math.max(gapL, gapR) <= G) clear = false;
  }
  const opts = r() < 0.2 ? { threshold: [12, 40][Math.floor(r() * 2)]! } : {};
  return { seed, frame, scene: { background: bg, fills }, rect, opts, target, clear };
}

export type SpanPlanCase = {
  seed: number;
  dpiScale: number;
  frame: FrameSize;
  scene: Scene;
  boxes: TextBox[];
  cands: Candidate[];
  /** 值的墨水範圍（地面真值）。 */
  value: Rect;
  /** 文字（L=標籤、V=值、U=單位）。 */
  text: string;
  labelValueGap: number;
};

/** 隨機「標籤 + 值（+ 單位）」一行，OCR 框與字元框整體偏移；候選只遮值。 */
export function randomSpanPlanCase(seed: number): SpanPlanCase {
  const r = rng(seed * 104729 + 3);
  const frame = { width: 260 + Math.floor(r() * 120), height: 60 + Math.floor(r() * 40) };
  const { bg, ink } = theme(r);
  const gh = 10 + Math.floor(r() * 15);
  const G = defaultMinGapPx(gh);
  const y = 10 + Math.floor(r() * (frame.height - gh - 20));
  const fills: Fill[] = [];
  const aa = r() < 0.4;
  const intra = (): number => 1 + Math.floor(r() * Math.max(1, G - 1));
  // 標籤與值之間的縫隙：有時故意小於 G（預期退回整框）
  const labelValueGap = r() < 0.2 ? 1 + Math.floor(r() * G) : G + 1 + Math.floor(r() * gh);
  const label = layWords(r, fills, 6 + Math.floor(r() * 20), y, gh, bg, ink, 1, intra, () => labelValueGap, aa)[0]!;
  const value = layWords(r, fills, label.x1 + labelValueGap, y, gh, bg, ink, 1, intra, () => G + 2 + Math.floor(r() * gh), aa)[0]!;
  const hasUnit = r() < 0.4;
  const unit = hasUnit
    ? layWords(r, fills, value.x1 + G + 1 + Math.floor(r() * gh), y, gh, bg, ink, 1, intra, () => 0, aa)[0]!
    : undefined;
  frame.width = Math.max(frame.width, (unit ?? value).x1 + gh * 2);

  const dx = Math.round((r() - 0.5) * gh);
  const glyphs = [...label.glyphs, ...value.glyphs, ...(unit?.glyphs ?? [])];
  const chars: CharBox[] = glyphs.map(([a, b], i) => ({ start: i, end: i + 1, rect: { x: a + dx, y, w: b - a, h: gh } }));
  const x0 = glyphs[0]![0] + dx;
  const x1 = glyphs.at(-1)![1] + dx;
  const text = 'L'.repeat(label.glyphs.length) + 'V'.repeat(value.glyphs.length) + 'U'.repeat(unit?.glyphs.length ?? 0);
  const box: TextBox = { id: 'b', text, rect: { x: x0, y, w: x1 - x0, h: gh }, confidence: 1, fontPx: gh, chars };
  const start = label.glyphs.length;
  const cand: Candidate = {
    boxId: 'b',
    category: 'personal_info',
    reason: 'TEST',
    confidence: 1,
    span: { start, end: start + value.glyphs.length },
  };
  return {
    seed,
    dpiScale: [1, 1.5, 2][Math.floor(r() * 3)]!,
    frame,
    scene: { background: bg, fills },
    boxes: [box],
    cands: [cand],
    value: { x: value.x0, y, w: value.x1 - value.x0, h: gh },
    text,
    labelValueGap,
  };
}
