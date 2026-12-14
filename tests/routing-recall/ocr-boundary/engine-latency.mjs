/**
 * ADR-005 (d)：OCR 引擎延遲比較（合成假資料）。1080p 密集畫面（約 400 字，12–16px，多欄）。
 *
 * 引擎：
 *  - tesseract.js 7（chi_tra+eng，best_int，與 apps/web 相同），單 worker
 *  - PP-OCRv5 mobile_det + mobile_rec / server_rec（官方 ONNX，Apache-2.0），onnxruntime-web **WASM**（在 Node 執行，
 *    近似瀏覽器的 WASM 路徑；WebGPU 必須在瀏覽器量，見報告）
 *
 * 也是 PP-OCR 前後處理的 JS 參考實作（偵測：DB 門檻 0.3 + 連通元件 + 外擴；辨識：高 48、CTC 貪婪解碼）。
 * 用法：PPOCR_DIR=<權重目錄> node engine-latency.mjs [--runs 5] [--threads 1,4]
 */
import { createRequire } from 'node:module';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import * as ort from 'onnxruntime-web';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const webRequire = createRequire(join(ROOT, 'apps', 'web', 'package.json'));
const { createWorker } = webRequire('tesseract.js');
GlobalFonts.registerFromPath('/System/Library/Fonts/STHeiti Medium.ttc', 'BenchCJK');
GlobalFonts.registerFromPath('/System/Library/Fonts/Helvetica.ttc', 'BenchLatin');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const RUNS = Number(arg('--runs', '5'));
const THREADS = arg('--threads', '1,4').split(',').map(Number);
const PP = process.env.PPOCR_DIR;

// ---------- 1080p 密集合成畫面（約 400 字）----------
let seed = 4242;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const LABELS = ['可用餘額', '帳號', '手續費', '訂單編號', '交易日期', '姓名', '手機', '地址', 'Balance', 'Amount', '轉帳', '本期應繳'];
function page() {
  const c = createCanvas(1920, 1080);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 1920, 1080);
  g.fillStyle = '#111';
  g.textBaseline = 'top';
  let chars = 0;
  const truth = [];
  for (let col = 0; col < 3; col++) {
    for (let row = 0; row < 10; row++) {
      const px = pick([12, 13, 14, 16]);
      g.font = `${px}px BenchLatin, BenchCJK`;
      const label = pick(LABELS);
      const value = pick([`NT$ ${Math.floor(rnd() * 9e6).toLocaleString('en-US')}`, `09${Math.floor(rnd() * 1e8).toString().padStart(8, '0')}`, `${Math.floor(rnd() * 1e3)}-${Math.floor(rnd() * 1e6)}`]);
      const x = 40 + col * 620;
      const y = 40 + row * 98;
      g.fillText(label, x, y);
      g.fillText(value, x + 160, y);
      chars += [...label].length + value.length;
      truth.push(value.replace(/\s/g, ''));
    }
  }
  return { canvas: c, chars, truth };
}

// ---------- PP-OCR（onnxruntime-web WASM）----------
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
function rgbOf(canvas) {
  return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
}
async function ppocrSession(rec, threads) {
  ort.env.wasm.numThreads = threads;
  const det = await ort.InferenceSession.create(readFileSync(join(PP, 'PP-OCRv5_mobile_det_onnx', 'inference.onnx')), { executionProviders: ['wasm'] });
  const recS = await ort.InferenceSession.create(readFileSync(join(PP, `PP-OCRv5_${rec}_rec_onnx`, 'inference.onnx')), { executionProviders: ['wasm'] });
  // 字典：由 inference.yml 的 PostProcess.character_dict 轉出的 dict.json（python yaml 轉換，見報告）
  const dict = JSON.parse(readFileSync(join(PP, `PP-OCRv5_${rec}_rec_onnx`, 'dict.json'), 'utf8'));
  return { det, rec: recS, chars: ['<blank>', ...dict, ' '] };
}
function detect(s, canvas, out) {
  return (async () => {
    const W = Math.ceil(canvas.width / 32) * 32;
    const H = Math.ceil(canvas.height / 32) * 32;
    const d = rgbOf(canvas);
    const x = new Float32Array(3 * W * H).fill(0);
    for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) {
      const inside = y < canvas.height && xx < canvas.width;
      const p = (y * canvas.width + xx) * 4;
      for (let k = 0; k < 3; k++) {
        const v = inside ? d[p + 2 - k] / 255 : 1; // BGR
        x[k * W * H + y * W + xx] = (v - MEAN[k]) / STD[k];
      }
    }
    const t0 = performance.now();
    const r = await s.det.run({ [s.det.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, H, W]) });
    out.detInfer = performance.now() - t0;
    const prob = r[s.det.outputNames[0]].data;
    // 連通元件（4 鄰接）＋外擴
    const seen = new Uint8Array(W * H);
    const boxes = [];
    const stack = [];
    for (let i = 0; i < W * H; i++) {
      if (seen[i] || prob[i] <= 0.3) continue;
      let x0 = W, y0 = H, x1 = 0, y1 = 0, n = 0, sum = 0;
      stack.push(i);
      seen[i] = 1;
      while (stack.length) {
        const q = stack.pop();
        const qx = q % W, qy = (q - qx) / W;
        n++; sum += prob[q];
        if (qx < x0) x0 = qx; if (qx > x1) x1 = qx; if (qy < y0) y0 = qy; if (qy > y1) y1 = qy;
        for (const nb of [q - 1, q + 1, q - W, q + W]) {
          if (nb < 0 || nb >= W * H || seen[nb] || prob[nb] <= 0.3) continue;
          if ((nb === q - 1 && qx === 0) || (nb === q + 1 && qx === W - 1)) continue;
          seen[nb] = 1;
          stack.push(nb);
        }
      }
      if (n < 4 || sum / n < 0.6) continue;
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      const off = (bw * bh * 1.5) / (2 * (bw + bh));
      boxes.push({ x0: Math.max(0, Math.floor(x0 - off)), y0: Math.max(0, Math.floor(y0 - off)), x1: Math.min(canvas.width, Math.ceil(x1 + 1 + off)), y1: Math.min(canvas.height, Math.ceil(y1 + 1 + off)) });
    }
    return boxes;
  })();
}
async function recognize(s, canvas, boxes, out) {
  // 依寬度分批（同批 pad 到最寬），每批最多 16 個
  const items = boxes.map((b) => ({ b, w: Math.max(8, Math.ceil((48 * (b.x1 - b.x0)) / (b.y1 - b.y0))) })).sort((a, b) => a.w - b.w);
  const texts = [];
  let infer = 0;
  for (let i = 0; i < items.length; i += 16) {
    const batch = items.slice(i, i + 16);
    const maxW = batch[batch.length - 1].w;
    const x = new Float32Array(batch.length * 3 * 48 * maxW).fill(0);
    batch.forEach((it, bi) => {
      const c = createCanvas(it.w, 48);
      c.getContext('2d').drawImage(canvas, it.b.x0, it.b.y0, it.b.x1 - it.b.x0, it.b.y1 - it.b.y0, 0, 0, it.w, 48);
      const d = rgbOf(c);
      for (let y = 0; y < 48; y++) for (let xx = 0; xx < it.w; xx++) for (let k = 0; k < 3; k++) {
        x[bi * 3 * 48 * maxW + k * 48 * maxW + y * maxW + xx] = (d[(y * it.w + xx) * 4 + 2 - k] / 255 - 0.5) / 0.5;
      }
    });
    const t0 = performance.now();
    const r = await s.rec.run({ [s.rec.inputNames[0]]: new ort.Tensor('float32', x, [batch.length, 3, 48, maxW]) });
    infer += performance.now() - t0;
    const o = r[s.rec.outputNames[0]];
    const [, T, C] = o.dims;
    batch.forEach((it, bi) => {
      let prev = 0, t = '';
      for (let k = 0; k < T; k++) {
        let best = 0, bv = -Infinity;
        for (let c = 0; c < C; c++) { const v = o.data[bi * T * C + k * C + c]; if (v > bv) { bv = v; best = c; } }
        if (best !== 0 && best !== prev) t += s.chars[best] ?? '';
        prev = best;
      }
      texts.push(t);
    });
  }
  out.recInfer = infer;
  return texts;
}

// ---------- 執行 ----------
const results = [];
const pg = page();
console.log(`畫面 1920×1080，${pg.chars} 字，${pg.truth.length} 個值`);
const hit = (text) => pg.truth.filter((v) => text.replace(/\s/g, '').includes(v)).length / pg.truth.length;
const stat = (a) => { const s = [...a].sort((x, y) => x - y); return { p50: Math.round(s[Math.floor(s.length / 2)]), max: Math.round(s[s.length - 1]) }; };

{
  const cachePath = join(HERE, '.cache');
  const langDir = join(cachePath, 'lang');
  mkdirSync(langDir, { recursive: true });
  for (const l of ['chi_tra', 'eng']) copyFileSync(join(dirname(webRequire.resolve(`@tesseract.js-data/${l}/package.json`)), '4.0.0_best_int', `${l}.traineddata.gz`), join(langDir, `${l}.traineddata.gz`));
  const w = await createWorker(['chi_tra', 'eng'], 1, { langPath: langDir, cachePath, gzip: true, logger: () => {} });
  const png = pg.canvas.toBuffer('image/png');
  await w.recognize(png);
  const ts = [];
  let text = '';
  for (let r = 0; r < RUNS; r++) { const t0 = performance.now(); text = (await w.recognize(png)).data.text; ts.push(performance.now() - t0); }
  await w.terminate();
  const res = { engine: 'tesseract.js 7 chi_tra+eng (1 worker, WASM)', ms: stat(ts), valueRecall: hit(text) };
  results.push(res); console.log(res);
}
if (PP) {
  for (const rec of ['mobile', 'server']) {
    for (const th of THREADS) {
      const s = await ppocrSession(rec, th);
      const ts = [], parts = [];
      let text = '';
      for (let r = 0; r <= RUNS; r++) {
        const o = {};
        const t0 = performance.now();
        const boxes = await detect(s, pg.canvas, o);
        const texts = await recognize(s, pg.canvas, boxes, o);
        const dt = performance.now() - t0;
        if (r > 0) { ts.push(dt); parts.push(o); }
        text = texts.join(' ');
      }
      const res = { engine: `PP-OCRv5 mobile_det + ${rec}_rec (onnxruntime-web WASM, ${th} 執行緒)`, ms: stat(ts), detInferMs: stat(parts.map((p) => p.detInfer)), recInferMs: stat(parts.map((p) => p.recInfer)), valueRecall: hit(text) };
      results.push(res); console.log(res);
    }
  }
}
mkdirSync(join(HERE, 'out'), { recursive: true });
writeFileSync(join(HERE, 'out', 'engine-latency.json'), JSON.stringify({ when: new Date().toISOString(), chars: pg.chars, results }, null, 2));
