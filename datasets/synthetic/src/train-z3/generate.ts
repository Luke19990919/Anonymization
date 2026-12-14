/**
 * train-z3 — free, non-grid screen layouts by procedural composition.
 *
 * A scene = one arranger (masonry, timeline, chat, modal over page, multi-window desktop, stickies,
 * bottom sheet, map, calendar, …) filling a frame with a random mix of content blocks
 * (profile, kv list, table fragment, toast, form, receipt, account tile, …).
 * Layers model windows / modals / popovers: boxes under an upper layer's rectangle are dropped.
 * Labels follow datasets/synthetic/ANNOTATION-GUIDE.md (v3). All personal data is synthetic.
 *
 * OCR noise (random subset of scenes; truth meaning unchanged):
 *   a. label+value glued into one box without a space  → value kind + inline (Env.glueP)
 *   b. I/l/1, O/0, S/5, B/8 confusion in labels and values (confuse())
 *   c. scroll half-boxes: boxes cut by the frame (or a scrolled pane) edge keep part of the text
 *      and a clipped rect (clipItem())
 *   d. fake.ts ocrNoise()
 */
import { Rng, SceneBuilder, ocrNoise, textWidth } from '../fake.js';
import type { Rect, Scene, TextBox } from '../schema.js';
import { ARRANGERS, Canvas } from './arrangers.js';
import type { Arranger, Dev, Placed } from './arrangers.js';
import { Env } from './lexicon.js';
import type { LocMode } from './lexicon.js';

const FRAMES: Record<Dev, Array<[number, number]>> = {
  desk: [[1920, 1080], [1440, 900], [2560, 1440], [1280, 800], [1366, 768], [1536, 864], [1680, 1050], [2560, 1600], [1920, 1200]],
  tab: [[820, 1180], [1180, 820], [768, 1024], [1024, 768], [1024, 1366], [1366, 1024]],
  phone: [[430, 932], [390, 844], [360, 800], [412, 915], [375, 667]],
};

/** debug counters (not part of the data) */
export const z3Stats = { fragments: 0, overlapDropped: 0, occluded: 0, halfBoxes: 0, hTruncated: 0, inline: 0, glued: 0, confused: 0 };

function mix(seed: number, i: number): number {
  let h = (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(i + 0x632be5ab, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  return h >>> 0 || 1;
}

const cw = (ch: string, f: number): number => (/[\u0000-ÿ]/.test(ch) ? f * 0.56 : f);
const sumW = (chars: string[], f: number): number => chars.reduce((s, ch) => s + cw(ch, f), 0);

function inter(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  if (x2 <= x || y2 <= y) return null;
  return { x, y, w: x2 - x, h: y2 - y };
}
const hit = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** clip one placed item against its clip rect ∩ frame; returns null when it must be dropped. */
function clipItem(it: Placed, r: Rng, frame: Rect, scroll: boolean): { text: string; rect: Rect; cut: boolean } | null {
  const f = it.f;
  const h = Math.round(f * 1.2);
  const c = inter(it.clip, frame);
  if (!c) return null;
  let x = it.x;
  const y = it.y;
  let chars = [...it.text];
  const w0 = textWidth(it.text, f);
  if (x + w0 <= c.x || x >= c.x + c.w || y + h <= c.y || y >= c.y + c.h) return null;
  const n0 = chars.length;
  if (x < c.x) {
    let acc = 0;
    let k = 0;
    while (k < chars.length && x + acc < c.x) {
      acc += cw(chars[k] as string, f);
      k++;
    }
    chars = chars.slice(k);
    x = Math.ceil(x + acc);
  }
  while (chars.length && x + textWidth(chars.join(''), f) > c.x + c.w) chars.pop();
  if (chars.length < n0) {
    if (chars.length < Math.max(2, Math.ceil(n0 * 0.4))) return null;
    z3Stats.hTruncated++;
  }
  let ry = y;
  let rh = h;
  if (y < c.y || y + h > c.y + c.h) {
    if (!scroll) return null;
    const top = Math.max(y, c.y);
    const bot = Math.min(y + h, c.y + c.h);
    const vis = (bot - top) / h;
    if (vis < 0.3 || bot - top < 3) return null;
    const n = chars.length;
    const keep = Math.min(n, Math.max(2, Math.ceil(n * (0.3 + 0.7 * vis))));
    if (keep < n) {
      if (r.chance(0.5)) chars = chars.slice(0, keep);
      else {
        x = x + Math.round(sumW(chars.slice(0, n - keep), f));
        chars = chars.slice(n - keep);
      }
    }
    ry = top;
    rh = bot - top;
    z3Stats.halfBoxes++;
  }
  while (chars.length && /\s/.test(chars[0] as string)) {
    x += Math.round(cw(' ', f));
    chars.shift();
  }
  while (chars.length && /\s/.test(chars[chars.length - 1] as string)) chars.pop();
  let text = chars.join('');
  // a cut must not leave a partial TLD that reads as a different real domain (example.co)
  const dm = text.match(/@([^\s<>]*)$/);
  if (dm && chars.length < n0 && !/^(mail\.)?example\.(com|org|net)$/.test(dm[1] as string) && (dm[1] as string).includes('.')) {
    text = text.slice(0, text.length - (dm[1] as string).length + (dm[1] as string).lastIndexOf('.'));
  }
  if (!text) return null;
  const w = textWidth(text, f);
  x = Math.round(x);
  if (x + w > c.x + c.w) x = c.x + c.w - w;
  if (x < c.x || w <= 0) return null;
  const cut = text !== it.text || ry !== y || rh !== h;
  return { text, rect: { x, y: Math.round(ry), w, h: Math.round(rh) }, cut };
}

const CONF: Record<string, string[]> = {
  I: ['l', '1'], l: ['I', '1'], '1': ['l', 'I'], O: ['0'], o: ['0'], '0': ['O', 'o'], S: ['5'], s: ['5'], '5': ['S'], B: ['8'], '8': ['B'],
};
/** OCR character confusion (noise b). */
export function confuse(r: Rng, s: string): string {
  const chars = [...s];
  // never touch an e-mail domain: it must stay a reserved example.* domain
  const at = chars.indexOf('@');
  const idx = chars.map((ch, i) => (CONF[ch] && (at < 0 || i < at) ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return s;
  let changed = 0;
  for (const i of idx) {
    if (r.chance(0.3)) {
      chars[i] = r.pick(CONF[chars[i] as string] as string[]);
      changed++;
    }
  }
  if (!changed) {
    const i = r.pick(idx);
    chars[i] = r.pick(CONF[chars[i] as string] as string[]);
  }
  return chars.join('');
}

type Noise = { scroll: boolean; confuseP: number; ocrP: number };

function finalize(cv: Canvas, e: Env, r: Rng, sceneId: string, noise: Noise): { boxes: TextBox[]; truth: Scene['truth']; icons: Rect[]; isPiiForm: boolean } {
  const frame = cv.frame;
  type Cand = { it: Placed; idx: number; text: string; rect: Rect; cut: boolean };
  const cands: Cand[] = [];
  cv.items.forEach((it, idx) => {
    if (!it.text) return;
    const full: Rect = { x: it.x, y: it.y, w: textWidth(it.text, it.f), h: Math.round(it.f * 1.2) };
    for (const o of cv.occ) {
      if (o.layer > it.layer && hit(o.r, full)) {
        z3Stats.occluded++;
        return;
      }
    }
    const c = clipItem(it, r, frame, noise.scroll);
    if (!c) return;
    const rc = c.rect;
    if (rc.x < 0 || rc.y < 0 || rc.x + rc.w > frame.w || rc.y + rc.h > frame.h || rc.w <= 0 || rc.h <= 0) return;
    cands.push({ it, idx, text: c.text, rect: rc, cut: c.cut });
  });
  // safety: no two surviving boxes may overlap (upper layers win, then earlier placement)
  const order = cands.slice().sort((p, q) => q.it.layer - p.it.layer || p.idx - q.idx);
  const G = 64;
  const grid = new Map<number, Rect[]>();
  const kept: Cand[] = [];
  for (const c of order) {
    const gx0 = Math.floor(c.rect.x / G);
    const gx1 = Math.floor((c.rect.x + c.rect.w - 1) / G);
    const gy0 = Math.floor(c.rect.y / G);
    const gy1 = Math.floor((c.rect.y + c.rect.h - 1) / G);
    let bad = false;
    for (let gx = gx0; gx <= gx1 && !bad; gx++) {
      for (let gy = gy0; gy <= gy1 && !bad; gy++) {
        const cell = grid.get(gx * 10007 + gy);
        if (cell && cell.some((q) => hit(q, c.rect))) bad = true;
      }
    }
    if (bad) {
      z3Stats.overlapDropped++;
      continue;
    }
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gy = gy0; gy <= gy1; gy++) {
        const k = gx * 10007 + gy;
        const cell = grid.get(k);
        if (cell) cell.push(c.rect);
        else grid.set(k, [c.rect]);
      }
    }
    kept.push(c);
  }
  kept.sort((p, q) => p.idx - q.idx);
  const piiVisible = kept.filter((c) => c.it.src === 'piiform').length;
  const isPiiForm = e.piiForm && piiVisible >= 2;

  const sb = new SceneBuilder(r, sceneId);
  for (const c of kept) {
    const kind = !isPiiForm && c.it.alt ? c.it.alt : c.it.kind;
    const extra = c.it.extra ? { ...c.it.extra } : {};
    // a box cut by a frame / pane / window / tile edge is only part of its value
    if (c.cut && kind !== 'label' && kind !== 'placeholder') extra.fragment = true;
    if (extra.fragment) z3Stats.fragments++;
    if (extra.inline) z3Stats.inline++;
    if (c.it.glued) z3Stats.glued++;
    const box = sb.add(c.text, c.rect.x, c.rect.y, c.it.f, kind, extra);
    box.rect = { ...c.rect };
  }
  // icons: inside frame and clip, not under an upper layer, never under a text box
  const icons: Rect[] = [];
  for (const ic of cv.icons) {
    const ri = ic.r;
    if (ri.x < 0 || ri.y < 0 || ri.x + ri.w > frame.w || ri.y + ri.h > frame.h) continue;
    const ci = inter(ic.clip, frame);
    if (!ci || ri.x < ci.x || ri.y < ci.y || ri.x + ri.w > ci.x + ci.w || ri.y + ri.h > ci.y + ci.h) continue;
    if (cv.occ.some((o) => o.layer > ic.layer && hit(o.r, ri))) continue;
    if (sb.boxes.some((b) => hit(b.rect, ri))) continue;
    icons.push({ ...ri });
  }
  // noise b / d
  if (noise.confuseP > 0) {
    for (const b of sb.boxes) {
      if (!r.chance(noise.confuseP)) continue;
      const t = confuse(r, b.text);
      if (t !== b.text) {
        b.text = t;
        b.confidence = Math.max(0.5, Math.round((b.confidence - 0.1) * 1000) / 1000);
        z3Stats.confused++;
      }
    }
  }
  if (noise.ocrP > 0) ocrNoise(r, sb.boxes, noise.ocrP);
  return { boxes: sb.boxes, truth: sb.truth, icons, isPiiForm };
}

function pickArranger(r: Rng, dev: Dev): Arranger {
  const ok = ARRANGERS.filter((a) => a.devs.includes(dev));
  let tot = 0;
  for (const a of ok) tot += a.weight;
  let x = r.next() * tot;
  for (const a of ok) {
    x -= a.weight;
    if (x <= 0) return a;
  }
  return ok[ok.length - 1] as Arranger;
}

function makeScene(seed: number, i: number, attempt: number): Scene {
  const r = new Rng(mix(seed, i * 31 + attempt));
  const dr = r.next();
  const dev: Dev = dr < 0.55 ? 'desk' : dr < 0.72 ? 'tab' : 'phone';
  const arr = pickArranger(r, dev);
  const [W, H] = r.pick(FRAMES[dev]);
  const mode: LocMode = r.pick<LocMode>(['zh', 'zh', 'zh', 'en', 'en', 'mix', 'mix']);
  const e = new Env(r, mode);
  e.colon = r.chance(0.45) ? ':' : '';
  e.glueP = r.chance(0.3) ? 0.12 + r.next() * 0.35 : 0;
  e.inlineP = r.pick([0.02, 0.05, 0.1]);
  e.piiForm = r.chance(arr.piiP);
  const d = r.next();
  let budget: number;
  let f: number;
  if (d < 0.2) {
    budget = r.int(8, 40);
    f = r.int(16, 28);
  } else if (d < 0.6) {
    budget = r.int(40, 150);
    f = r.int(13, 20);
  } else if (d < 0.88) {
    budget = r.int(150, 350);
    f = r.int(11, 15);
  } else {
    budget = r.int(350, 560);
    f = r.int(11, 13);
  }
  if (dev === 'phone') f = Math.max(12, Math.min(20, f));
  if (dev === 'tab') f = Math.max(11, Math.min(24, f));
  const cv = new Canvas(W, H);
  arr.run({ e, r, W, H, cv, f, budget, dev });
  const noise: Noise = {
    scroll: !!arr.scroll || r.chance(0.5),
    confuseP: r.chance(0.3) ? 0.04 + r.next() * 0.2 : 0,
    ocrP: r.chance(0.25) ? 0.03 + r.next() * 0.08 : 0,
  };
  const id = `z3-${seed}-${i}-${arr.name}`;
  const fin = finalize(cv, e, r, id, noise);
  return {
    id,
    layout: `z3_${arr.name}`,
    split: 'dev',
    width: W,
    height: H,
    ctx: { frameWidth: W, frameHeight: H, locale: mode === 'zh' ? 'zh-TW' : mode === 'en' ? 'en-US' : r.pick(['zh-TW', 'en-US']) },
    boxes: fin.boxes,
    truth: fin.truth,
    icons: fin.icons,
    isPiiForm: fin.isPiiForm,
  };
}

export function generateTrainZ3(seed: number, count: number): Scene[] {
  const out: Scene[] = [];
  for (let i = 0; i < count; i++) {
    let s = makeScene(seed, i, 0);
    for (let attempt = 1; s.boxes.length < 3 && attempt < 6; attempt++) s = makeScene(seed, i, attempt);
    out.push(s);
  }
  return out;
}
