/**
 * ADR-004 OCR 邊界實測（合成畫面、合成假資料）。
 *
 * 流程：在 CSS px 下排版文字 → 依 dpr 以實體像素算圖 → 依 ADR-004 的 s 縮小成分析影格
 *       → tesseract.js（chi_tra+eng，4.0.0_best_int，與 apps/web 相同）→ 比對目標字串。
 *
 * 用法（在本目錄）：npm install && node bench.mjs [--quick]
 * 輸出：out/results.json、stdout 表格。
 *
 * 限制：canvas 使用灰階反鋸齒，系統 UI 實際上可能有 ClearType／子像素算圖與字型 hinting；
 *       字型用 macOS 內建的 STHeiti（繁中）與 Helvetica（拉丁），不是 PingFang TC／微軟正黑體。
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
// 端到端：OCR 方框 → privacy-core classify（需以 tsx 執行：pnpm exec tsx bench.mjs）
const { classify } = await import('../../../packages/privacy-core/src/index.ts');
const { planMasks } = await import('../../../packages/privacy-core/src/geometry/index.ts');
// --adapter=web：另外用 apps/web 實際的 pageToBoxes（只適用 tesseract 引擎）量端到端，驗證前端修正
const WEB_ADAPTER = process.argv.includes('--adapter=web');
/** apps/web 的 pageToBoxes 簽章：(page, offsetX, offsetY, nextId)；舊版只有 (page)。 */
const webBoxes = (data) => {
  let n = 0;
  return webPageToBoxes.length >= 4 ? webPageToBoxes(data, 0, 0, () => `web${n++}`) : webPageToBoxes(data);
};
const webPageToBoxes = WEB_ADAPTER ? (await import('../../../apps/web/src/sender/ocr.ts')).pageToBoxes : null;

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const webRequire = createRequire(join(ROOT, 'apps', 'web', 'package.json'));
const { createWorker } = webRequire('tesseract.js');
const LANG_DIR = (l) => join(dirname(webRequire.resolve(`@tesseract.js-data/${l}/package.json`)), '4.0.0_best_int');

GlobalFonts.registerFromPath('/System/Library/Fonts/STHeiti Medium.ttc', 'BenchCJK');
GlobalFonts.registerFromPath('/System/Library/Fonts/Helvetica.ttc', 'BenchLatin');

const QUICK = process.argv.includes('--quick');
// --upscale=F：OCR 前把分析影格放大 F 倍（只用於辨識，遮罩座標再除以 F）。對照用。
const UPSCALE = Number((process.argv.find((a) => a.startsWith('--upscale=')) ?? '--upscale=1').split('=')[1]);
const ONLY = process.argv.includes('--boundary-only');

// ---------- 合成假資料（固定 seed）----------
let seed = 20261214;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const digits = (n) => Array.from({ length: n }, () => Math.floor(rnd() * 10)).join('');
const ID_CODE = { A: 10, B: 11, C: 12, D: 13, E: 14, F: 15, G: 16, H: 17, J: 18, K: 19, L: 20, M: 21, N: 22, P: 23, Q: 24, R: 25, S: 26, T: 27, U: 28, V: 29, X: 30, Y: 31, W: 32, Z: 33 };
function twId() {
  const L = pick(Object.keys(ID_CODE));
  const body = pick(['1', '2']) + digits(7);
  const c = ID_CODE[L];
  let s = Math.floor(c / 10) + (c % 10) * 9;
  [8, 7, 6, 5, 4, 3, 2, 1].forEach((w, i) => (s += Number(body[i]) * w));
  return L + body + String((10 - (s % 10)) % 10);
}
const SUR = '陳林黃張李王吳劉蔡楊許鄭謝郭洪曾邱廖賴周'.split('');
const GIV = '怡君志明雅婷家豪宗翰佳穎冠宇淑芬俊傑詩涵柏均'.split('');
const commas = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** 目標：label（CSS 排版用）＋ value（必須被 OCR 正確讀出的敏感值）＋ 類別 */
function makeItems(n) {
  const gens = [
    () => ['身分證字號', twId(), 'id'],
    () => ['手機', `09${digits(2)}-${digits(3)}-${digits(3)}`, 'phone'],
    () => ['Email', `${pick(['amy', 'ken', 'mei', 'user'])}${digits(3)}@example.com`, 'email'],
    () => ['可用餘額', `NT$ ${commas(Math.floor(rnd() * 9e6))}`, 'amount'],
    () => ['帳號', `${digits(3)}-${digits(2)}-${digits(6)}-${digits(1)}`, 'account'],
    () => ['姓名', pick(SUR) + pick(GIV) + pick(GIV), 'name'],
    () => ['地址', `${pick(['臺北市', '新北市', '臺中市', '高雄市'])}${pick(['中正區', '大安區', '板橋區', '西屯區'])}${pick(['中山路', '民生路', '和平東路'])}${1 + Math.floor(rnd() * 300)}號`, 'address'],
    () => ['Balance', `$${commas(Math.floor(rnd() * 9e5))}.${digits(2)}`, 'amount'],
  ];
  return Array.from({ length: n }, (_, i) => gens[i % gens.length]());
}

// ---------- 邊界條件（ADR-004：s = min(1, √(B/(W·H)))）----------
const B = 1920 * 1080;
const sOf = (W, H) => Math.min(1, Math.sqrt(B / (W * H)));
const CONDITIONS = [
  { name: '1080p 1x', W: 1920, H: 1080, dpr: 1 },
  { name: '2880×1800 2x', W: 2880, H: 1800, dpr: 2 },
  { name: '2880×1800 2x @ s=0.85（PM 原文數值）', W: 2880, H: 1800, dpr: 2, sOverride: 0.85 },
  { name: '4K 2x', W: 3840, H: 2160, dpr: 2 },
  // 低於門檻（ADR-004 會擋）的對照，用來看曲線與調整門檻
  { name: '對照 s×dpr=0.875', W: 1920, H: 1080, dpr: 1, sOverride: 0.875 },
  { name: '4K 1.5x（擋，0.75）', W: 3840, H: 2160, dpr: 1.5 },
  { name: '2560×1440 1x（擋，0.75）', W: 2560, H: 1440, dpr: 1 },
].map((c) => ({ ...c, s: c.sOverride ?? sOf(c.W, c.H) }));
const SIZES = process.env.BENCH_SIZES ? process.env.BENCH_SIZES.split(',').map(Number) : QUICK ? [12, 16] : [11, 12, 13, 14, 16]; // CSS px；12pt = 16px
const ALL_COLORS = [
  { name: '黑字白底', fg: '#000000', bg: '#ffffff' },
  { name: '灰字白底(#666)', fg: '#666666', bg: '#ffffff' },
  // 墨水門檻校準用（ADR-010）：深色模式、低對比、彩色卡片＋漸層＋雜訊
  { name: '深色模式', fg: '#e6e6e6', bg: '#1e1e1e' },
  { name: '低對比', fg: '#8a8a8a', bg: '#f2f2f2' },
  { name: '藍卡漸層雜訊', fg: '#ffffff', bg: '#2f6fde', bg2: '#1f4fa8', noise: 6 },
];
const COLORS = process.env.BENCH_COLORS === 'all' ? ALL_COLORS : ALL_COLORS.slice(0, 2);
const N_ITEMS = QUICK ? 24 : 96;

function render(items, cssPx, dpr, s, color) {
  const lineH = Math.ceil(cssPx * 1.9);
  const cssW = 760;
  const cssH = lineH * items.length + 20;
  const phys = createCanvas(Math.round(cssW * dpr), Math.round(cssH * dpr));
  const g = phys.getContext('2d');
  if (color.bg2) {
    const grad = g.createLinearGradient(0, 0, phys.width, phys.height);
    grad.addColorStop(0, color.bg);
    grad.addColorStop(1, color.bg2);
    g.fillStyle = grad;
  } else g.fillStyle = color.bg;
  g.fillRect(0, 0, phys.width, phys.height);
  if (color.noise) {
    const im = g.getImageData(0, 0, phys.width, phys.height);
    for (let p = 0; p < im.data.length; p += 4) {
      const n = Math.round((rnd() * 2 - 1) * color.noise);
      im.data[p] += n; im.data[p + 1] += n; im.data[p + 2] += n;
    }
    g.putImageData(im, 0, 0);
  }
  g.scale(dpr, dpr);
  g.fillStyle = color.fg;
  g.textBaseline = 'top';
  g.font = `${cssPx}px BenchLatin, BenchCJK`;
  const valueRects = [];
  // 像素外露指標（ADR-010）：另畫一張「只有敏感值」的墨水層（黑底白字，相同幾何與重取樣），
  // 算圖後每個像素的灰階 = 該處敏感字形的覆蓋率（反鋸齒 alpha）
  const inkPhys = createCanvas(phys.width, phys.height);
  const ig = inkPhys.getContext('2d');
  ig.fillStyle = '#000';
  ig.fillRect(0, 0, inkPhys.width, inkPhys.height);
  ig.scale(dpr, dpr);
  ig.fillStyle = '#fff';
  ig.textBaseline = 'top';
  ig.font = g.font;
  items.forEach(([label, value], i) => {
    const y = 10 + i * lineH;
    g.fillText(label, 16, y);
    g.fillText(value, 16 + 9 * cssPx, y);
    ig.fillText(value, 16 + 9 * cssPx, y);
    valueRects.push({ x: 16 + 9 * cssPx, y, w: g.measureText(value).width, h: cssPx });
  });
  // 分析影格：縮放 s（瀏覽器 drawImage 的高品質平滑）
  const aw = Math.round(phys.width * s);
  const ah = Math.round(phys.height * s);
  const ana = createCanvas(aw, ah);
  const ag = ana.getContext('2d');
  ag.imageSmoothingEnabled = true;
  ag.imageSmoothingQuality = 'high';
  ag.drawImage(phys, 0, 0, aw, ah);
  // 分析影格的灰階（給 planMasks 的墨水校正）與敏感墨水層（只做評分）
  const toGray = (cv) => {
    const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    const out = new Uint8Array(cv.width * cv.height);
    for (let p = 0, q = 0; q < out.length; p += 4, q++) out[q] = Math.round(0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]);
    return out;
  };
  const inkAna = createCanvas(aw, ah);
  const iag = inkAna.getContext('2d');
  iag.imageSmoothingEnabled = true;
  iag.imageSmoothingQuality = 'high';
  iag.drawImage(inkPhys, 0, 0, aw, ah);
  const pixels = { luma: toGray(ana), ink: toGray(inkAna), w: aw, h: ah };
  if (UPSCALE !== 1) {
    const up = createCanvas(Math.round(aw * UPSCALE), Math.round(ah * UPSCALE));
    const ug = up.getContext('2d');
    ug.imageSmoothingEnabled = true;
    ug.imageSmoothingQuality = 'high';
    ug.drawImage(ana, 0, 0, up.width, up.height);
    return { png: up.toBuffer('image/png'), w: up.width, h: up.height, valueRects, pixels };
  }
  return { png: ana.toBuffer('image/png'), w: aw, h: ah, valueRects, pixels };
}

const norm = (t) => t.normalize('NFKC').replace(/\s+/g, '');
function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
/** 目標值在 OCR 行文字中的最佳子字串距離 */
function bestDist(target, lineText) {
  const t = norm(target);
  const L = norm(lineText);
  if (L.includes(t)) return 0;
  let best = t.length;
  for (let len = Math.max(1, t.length - 2); len <= t.length + 2; len++)
    for (let i = 0; i + len <= L.length; i++) best = Math.min(best, lev(t, L.slice(i, i + len)));
  return best;
}

/** 與 apps/web/src/sender/ocr.ts pageToBoxes 相同：word 層級；merge=true 時同行相鄰詞（間距 < 1.0 行高）合併 */
function toBoxes(lines, merge) {
  const boxes = [];
  let n = 0;
  for (const line of lines) {
    const lh = line.bbox.y1 - line.bbox.y0;
    let cur = null;
    const flush = () => { if (cur) boxes.push(cur); cur = null; };
    for (const wd of line.words) {
      const text = wd.text.trim();
      if (!text) continue;
      const r = { x: wd.bbox.x0, y: wd.bbox.y0, w: wd.bbox.x1 - wd.bbox.x0, h: wd.bbox.y1 - wd.bbox.y0 };
      if (merge && cur && r.x - (cur.rect.x + cur.rect.w) < 1.0 * lh) {
        const x1 = Math.max(cur.rect.x + cur.rect.w, r.x + r.w);
        const y0 = Math.min(cur.rect.y, r.y);
        const y1 = Math.max(cur.rect.y + cur.rect.h, r.y + r.h);
        const ascii = /[A-Za-z0-9]$/.test(cur.text) && /^[A-Za-z0-9]/.test(text);
        cur = { ...cur, text: cur.text + (ascii ? ' ' : '') + text, rect: { x: cur.rect.x, y: y0, w: x1 - cur.rect.x, h: y1 - y0 }, confidence: Math.min(cur.confidence, wd.confidence / 100) };
        continue;
      }
      flush();
      cur = { id: `w${n++}`, text, rect: r, confidence: Math.max(0, Math.min(1, wd.confidence / 100)), fontPx: lh };
    }
    flush();
  }
  return boxes;
}
/** 值的矩形（分析影格座標）被遮罩方框水平覆蓋的比例 ≥ 0.95，才算遮住 */
const DEBUG = process.env.BENCH_DEBUG; // 例：BENCH_DEBUG=address:16
function e2eMasked(lines, merge, rects, scale, frameW, frameH, items, boxesOverride) {
  // ADR-004：classify 的 ctx.dpiScale = 分析影格中 1pt 的像素數（dpr × s，再乘上 OCR 放大倍率）
  const boxes = boxesOverride ?? toBoxes(lines, merge);
  const cands = classify(boxes, { frameWidth: frameW, frameHeight: frameH, dpiScale: scale });
  const masked = new Set(cands.map((c) => c.boxId));
  if (DEBUG && merge && items) {
    const [kind, px] = DEBUG.split(':');
    if (Math.round(rects[0].h) === Number(px)) {
      let shown = 0;
      items.forEach(([, value, k], i) => {
        if (k !== kind || shown >= 4) return;
        const r0 = { x: rects[i].x * scale, w: rects[i].w * scale };
        const yy = rects[i].y * scale;
        const rowB = boxes.filter((b) => Math.abs(b.rect.y + b.rect.h / 2 - (yy + rects[i].h * scale / 2)) < rects[i].h * scale);
        if (rowB.some((b) => masked.has(b.id) && b.rect.x <= r0.x + 2 && b.rect.x + b.rect.w >= r0.x + r0.w - 2)) return;
        shown++;
        const y = rects[i].y * scale;
        const row = boxes.filter((b) => Math.abs(b.rect.y + b.rect.h / 2 - (y + rects[i].h * scale / 2)) < rects[i].h * scale);
        console.error(`[debug] ${value}`);
        for (const b of row) console.error(`   ${masked.has(b.id) ? 'MASK' : 'keep'} ${JSON.stringify(b.text)} x=${b.rect.x} w=${b.rect.w} ${cands.find((c) => c.boxId === b.id)?.reason ?? ''}`);
      });
    }
  }
  const pad = scale; // 1pt 外擴 ≈ scale px（CSS→分析影格）
  return rects.map((cr) => {
    const r = { x: cr.x * scale, y: cr.y * scale, w: cr.w * scale, h: cr.h * scale };
    const segs = boxes
      .filter((b) => masked.has(b.id))
      .filter((b) => b.rect.y < r.y + r.h && b.rect.y + b.rect.h > r.y)
      .map((b) => [Math.max(r.x, b.rect.x - pad), Math.min(r.x + r.w, b.rect.x + b.rect.w + pad)])
      .filter(([a, c]) => c > a)
      .sort((a, b) => a[0] - b[0]);
    let cov = 0;
    let end = r.x;
    for (const [a, c] of segs) {
      if (c <= end) continue;
      cov += c - Math.max(a, end);
      end = c;
    }
    return cov / r.w >= 0.95;
  });
}

/**
 * 像素外露：OCR 方框 → classify → planMasks（可選墨水校正）→ 統計未被遮罩覆蓋的敏感墨水像素。
 * 只在分析影格（UPSCALE=1）上計算；回傳每個值的外露像素數（依反鋸齒門檻 aaT：墨水覆蓋率 ≥ aaT/255 才算）。
 */
const AA_TS = [1, 64, 128];
const INK_TS = [null, 16, 24, 32, 48];
function pixelLeak(lines, rects, scale, pixels, inkThreshold) {
  const boxes = toBoxes(lines, true);
  const frame = { width: pixels.w, height: pixels.h };
  const cands = classify(boxes, { frameWidth: frame.width, frameHeight: frame.height, dpiScale: scale });
  const masks = planMasks(boxes, cands, scale, frame, inkThreshold === null ? undefined : { luma: pixels.luma, threshold: inkThreshold });
  const covered = new Uint8Array(frame.width * frame.height);
  for (const m of masks) {
    const x0 = Math.max(0, Math.floor(m.rect.x)), y0 = Math.max(0, Math.floor(m.rect.y));
    const x1 = Math.min(frame.width, Math.ceil(m.rect.x + m.rect.w)), y1 = Math.min(frame.height, Math.ceil(m.rect.y + m.rect.h));
    for (let y = y0; y < y1; y++) covered.fill(1, y * frame.width + x0, y * frame.width + x1);
  }
  const maskArea = masks.reduce((t, m) => t + m.rect.w * m.rect.h, 0);
  const perValue = rects.map((cr) => {
    // 值的墨水範圍：CSS 矩形外擴半個字高（字形可能超出排版框）
    const pad = cr.h * 0.5;
    const x0 = Math.max(0, Math.floor((cr.x - pad) * scale)), y0 = Math.max(0, Math.floor((cr.y - pad) * scale));
    const x1 = Math.min(frame.width, Math.ceil((cr.x + cr.w + pad) * scale)), y1 = Math.min(frame.height, Math.ceil((cr.y + cr.h + pad) * scale));
    const leak = AA_TS.map(() => 0);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const q = y * frame.width + x;
      if (covered[q]) continue;
      const a = pixels.ink[q];
      AA_TS.forEach((t, k) => { if (a >= t) leak[k]++; });
    }
    return leak;
  });
  return { perValue, maskArea };
}

const cachePath = join(HERE, '.cache');
mkdirSync(cachePath, { recursive: true });
// 兩個語言包放到同一個暫存目錄（tesseract.js 的 langPath 只接受一個目錄）
const { copyFileSync } = await import('node:fs');
const langDir = join(cachePath, 'lang');
mkdirSync(langDir, { recursive: true });
for (const l of ['chi_tra', 'eng']) copyFileSync(join(LANG_DIR(l), `${l}.traineddata.gz`), join(langDir, `${l}.traineddata.gz`));
// --engine=ppocr：PP-OCRv5（官方 ONNX）經 ppocr.py 常駐子行程；預設 tesseract.js
const ENGINE = (process.argv.find((a) => a.startsWith('--engine=')) ?? '--engine=tesseract').split('=')[1];
const worker = ENGINE === 'tesseract' ? await createWorker(['chi_tra', 'eng'], 1, { langPath: langDir, cachePath, gzip: true, logger: () => {} }) : null;
let pp = null;
if (ENGINE === 'ppocr') {
  const { spawn } = await import('node:child_process');
  const { createInterface } = await import('node:readline');
  const proc = spawn(process.env.PPOCR_PYTHON ?? 'python3', [join(HERE, 'ppocr.py')], { stdio: ['pipe', 'pipe', 'inherit'] });
  const rl = createInterface({ input: proc.stdout });
  const queue = [];
  rl.on('line', (l) => queue.shift()?.(JSON.parse(l)));
  pp = { proc, run: (path) => new Promise((res) => { queue.push(res); proc.stdin.write(path + '\n'); }) };
}
/** PP-OCR 的偵測框 → tesseract 形狀的 lines（同一列的框歸成一行，每個框當一個 word） */
function ppToLines(ppLines) {
  const rows = [];
  for (const l of ppLines) {
    const cyy = (l.bbox.y0 + l.bbox.y1) / 2;
    const row = rows.find((r) => Math.abs(r.cy - cyy) < 0.5 * (l.bbox.y1 - l.bbox.y0));
    const word = { text: l.text, bbox: l.bbox, confidence: 100 * l.conf };
    if (row) row.words.push(word); else rows.push({ cy: cyy, words: [word] });
  }
  return rows.map((r) => {
    r.words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
    const bb = { x0: Math.min(...r.words.map((w) => w.bbox.x0)), y0: Math.min(...r.words.map((w) => w.bbox.y0)), x1: Math.max(...r.words.map((w) => w.bbox.x1)), y1: Math.max(...r.words.map((w) => w.bbox.y1)) };
    return { bbox: bb, text: r.words.map((w) => w.text).join(' '), words: r.words };
  });
}

const results = [];
for (const cond of ONLY ? CONDITIONS.filter((c) => ['1080p 1x', '4K 2x'].includes(c.name)) : CONDITIONS) {
  for (const size of SIZES) {
    for (const color of COLORS) {
      const items = makeItems(N_ITEMS);
      const { png, w, h, valueRects, pixels } = render(items, size, cond.dpr, cond.s, color);
      const t0 = performance.now();
      let data;
      let engineMs = null;
      if (pp) {
        const tmp = join(cachePath, 'pp.png');
        writeFileSync(tmp, png);
        const r = await pp.run(tmp);
        engineMs = r.ms;
        data = { blocks: [{ paragraphs: [{ lines: ppToLines(r.lines) }] }] };
      } else ({ data } = await worker.recognize(png, {}, { blocks: true, text: true }));
      const ms = engineMs ?? performance.now() - t0;
      const lines = [];
      for (const b of data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) lines.push(l);
      const lineHeights = lines.map((l) => l.bbox.y1 - l.bbox.y0).sort((a, b) => a - b);
      const medianLineH = lineHeights.length ? lineHeights[Math.floor(lineHeights.length / 2)] : 0;
      // 每個項目：找 y 最接近的 OCR 行
      const lineH = Math.ceil(size * 1.9) * cond.dpr * cond.s * UPSCALE;
      let exact = 0;
      let digitOk = 0;
      let digitAll = 0;
      const fails = [];
      let charOk = 0;
      let charAll = 0;
      const perKind = {};
      items.forEach(([, value, kind], i) => {
        const yc = (10 + i * Math.ceil(size * 1.9) + size / 2) * cond.dpr * cond.s * UPSCALE;
        const near = lines.filter((l) => Math.abs((l.bbox.y0 + l.bbox.y1) / 2 - yc) < lineH * 0.6).map((l) => l.text).join(' ');
        const d = bestDist(value, near);
        const len = norm(value).length;
        if (d === 0) exact++;
        const dg = value.replace(/\D/g, '');
        if (dg.length >= 4) {
          digitAll++;
          if (near.normalize('NFKC').replace(/\D/g, '').includes(dg)) digitOk++;
        }
        if (d > 0 && fails.length < 6) fails.push(`${value} → ${near.trim()}`);
        charOk += Math.max(0, len - d);
        charAll += len;
        perKind[kind] ??= { n: 0, exact: 0 };
        perKind[kind].n++;
        if (d === 0) perKind[kind].exact++;
      });
      const scl = cond.dpr * cond.s * UPSCALE;
      const e2eWord = e2eMasked(lines, false, valueRects, scl, w, h);
      const e2eMerged = e2eMasked(lines, true, valueRects, scl, w, h, items);
      const e2eWeb = webPageToBoxes && !pp ? e2eMasked(lines, true, valueRects, scl, w, h, undefined, webBoxes(data)) : null;
      const e2eKind = {};
      items.forEach(([, , kind], i) => {
        e2eKind[kind] ??= { n: 0, word: 0, merged: 0 };
        e2eKind[kind].n++;
        if (e2eWord[i]) e2eKind[kind].word++;
        if (e2eMerged[i]) e2eKind[kind].merged++;
      });
      const pixelLeakFree = {};
      if (UPSCALE === 1) {
        let baseArea = 0;
        for (const it of INK_TS) {
          const { perValue: per, maskArea } = pixelLeak(lines, valueRects, scl, pixels, it);
          if (it === null) baseArea = maskArea;
          pixelLeakFree[it === null ? 'noInk' : `ink${it}`] = {
            ...Object.fromEntries(AA_TS.map((t, k) => [`aa${t}`, per.filter((l) => l[k] === 0).length / per.length])),
            maskAreaRatio: baseArea ? maskArea / baseArea : 1,
          };
        }
      }
      const r = {
        pixelLeakFree,
        e2eWordRecall: e2eWord.filter(Boolean).length / items.length,
        e2eMergedRecall: e2eMerged.filter(Boolean).length / items.length,
        e2eWebAdapterRecall: e2eWeb ? e2eWeb.filter(Boolean).length / items.length : null,
        e2eKind,
        condition: cond.name,
        dpr: cond.dpr,
        s: Number(cond.s.toFixed(3)),
        sXdpr: Number((cond.s * cond.dpr).toFixed(3)),
        cssPx: size,
        color: color.name,
        analysisGlyphPx: Number((size * cond.dpr * cond.s).toFixed(2)),
        valueExactRecall: exact / items.length,
        charRecall: charOk / charAll,
        digitSeqRecall: digitAll ? digitOk / digitAll : null,
        failExamples: fails,
        perKind,
        medianLineH,
        ocrMs: Math.round(ms),
        img: `${w}x${h}`,
      };
      results.push(r);
      console.log(
        `${cond.name.padEnd(30)} css${String(size).padStart(3)}px ${color.name.padEnd(12)} glyph=${r.analysisGlyphPx.toFixed(1).padStart(5)}px  exact=${(100 * r.valueExactRecall).toFixed(1).padStart(5)}%  char=${(100 * r.charRecall).toFixed(1).padStart(5)}%  digits=${(100 * r.digitSeqRecall).toFixed(1).padStart(5)}%  e2e(word)=${(100 * r.e2eWordRecall).toFixed(1).padStart(5)}%  e2e(merged)=${(100 * r.e2eMergedRecall).toFixed(1).padStart(5)}%${r.pixelLeakFree.noInk ? `  px0(aa64 noInk/ink24)=${(100 * r.pixelLeakFree.noInk.aa64).toFixed(1)}/${(100 * r.pixelLeakFree.ink24.aa64).toFixed(1)}%` : ''}${r.e2eWebAdapterRecall === null ? '' : `  e2e(apps/web)=${(100 * r.e2eWebAdapterRecall).toFixed(1).padStart(5)}%`}  medLineH=${medianLineH}  ${r.ocrMs}ms`,
      );
    }
  }
}
if (worker) await worker.terminate();
if (pp) pp.proc.kill();
mkdirSync(join(HERE, 'out'), { recursive: true });
writeFileSync(join(HERE, 'out', `results${ENGINE === 'tesseract' ? '' : '.' + ENGINE + (process.env.PPOCR_REC ?? 'mobile')}${UPSCALE === 1 ? '' : '.upscale' + UPSCALE}.json`), JSON.stringify({ when: new Date().toISOString(), engine: ENGINE === 'tesseract' ? 'tesseract.js 7 chi_tra+eng 4.0.0_best_int' : `PP-OCRv5 mobile_det + ${process.env.PPOCR_REC ?? 'mobile'}_rec (ONNX, ORT CPU)`, upscale: UPSCALE, results }, null, 2));
