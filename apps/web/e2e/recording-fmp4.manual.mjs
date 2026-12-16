/**
 * 錄影 fragment patcher 的手動整合檢查（r9 草案；ADR-016 §5 的補洞）：本機 Chrome、手動執行，不在 CI 裡跑。
 * 真的 MediaRecorder（video/mp4、關鍵幀 2 s、timeslice 1 s）錄合成色塊 canvas：畫 2 s → 停住 3 s → 畫 1.5 s → 停住 1 s（尾端）。
 * 每次 dataavailable 的切塊原樣交給 src/recording/fmp4-patch.ts 的 FragmentPatcher，再把 init 和各 fragment 逐一 append 進 MSE，比較三種：
 *   1. 沒補：buffered 應該有洞（記錄，不判定）；
 *   2. 補了、finish() 不給停止時間：buffered 一段連續、播得到結尾；
 *   3. 補了、finish(停止時間)：一段連續、播得到結尾，影片長度和實際錄影時間相差不到 0.1 s。
 * 另外確認：三種的總位元組數相同（只改 trun 的樣本時長）。
 * 停止時間的原點用「rec.start() 之後第一次畫 canvas」的時間（fmp4-patch.ts 檔頭的 T0 規則）。
 * 不連網、不需要伺服器：頁面是 about:blank，模組由 vite 在記憶體中打包（write: false）後注入；畫面是合成色塊，影格只在記憶體裡，不寫任何檔案、不截圖。
 * 用法：node apps/web/e2e/recording-fmp4.manual.mjs
 * 結束碼：全部通過 0；任何一項失敗 1；環境錯誤 2。
 */
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = resolve(HERE, '..');
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MIME = 'video/mp4;codecs=avc1.42E01E';

async function importFrom(pkg, bases) {
  for (const b of bases) {
    try {
      return await import(pathToFileURL(createRequire(join(b, 'noop.js')).resolve(pkg)).href);
    } catch {
      /* 下一個 */
    }
  }
  return null;
}

async function loadChromium() {
  const m = await importFrom('playwright-core', [process.cwd(), join(HERE, '../../../tests/privacy-egress')]);
  const c = m?.chromium ?? m?.default?.chromium;
  if (c) return c;
  console.error('playwright-core is not installed: run pnpm install at the repo root.');
  process.exit(2);
}

/** 把 fmp4-patch.ts 打包成一段 IIFE（全域 __P），和之後接線用同一份原始碼 */
async function bundle() {
  const vite = await importFrom('vite', [WEB, process.cwd()]);
  if (!vite) {
    console.error('vite is not installed: run pnpm install at the repo root.');
    process.exit(2);
  }
  const out = await vite.build({
    configFile: false,
    logLevel: 'silent',
    root: WEB,
    build: { write: false, minify: false, target: 'es2022', lib: { entry: join(WEB, 'src/recording/fmp4-patch.ts'), formats: ['iife'], name: '__P', fileName: () => 'fmp4-patch.js' } },
  });
  const o = (Array.isArray(out) ? out[0] : out).output.find((c) => c.type === 'chunk');
  if (!o) throw new Error('bundle: no chunk');
  return o.code;
}

/** 頁內：錄影 → 三種處理 → MSE 播放 */
async function pageRun(mime) {
  const P = globalThis.__P;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (!MediaRecorder.isTypeSupported(mime) || !MediaSource.isTypeSupported(mime)) return { env: `unsupported ${mime}` };

  // 1) 錄影
  const c = document.createElement('canvas');
  c.width = 320;
  c.height = 180;
  const ctx = c.getContext('2d', { alpha: false });
  const stream = c.captureStream(15);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 500_000, videoKeyFrameIntervalDuration: 2000 });
  const blobs = [];
  rec.ondataavailable = (e) => e.data.size && blobs.push(e.data);
  let n = 0;
  let t0 = null;
  const draw = () => {
    n++;
    ctx.fillStyle = `hsl(${(n * 37) % 360} 60% 50%)`;
    ctx.fillRect(0, 0, 320, 180);
    t0 ??= performance.now(); // T0：rec.start() 之後第一次畫
  };
  const live = async (ms) => {
    const end = performance.now() + ms;
    while (performance.now() < end) draw(), await sleep(66);
  };
  rec.start(1000);
  await live(2000);
  await sleep(3000);
  await live(1500);
  await sleep(1000);
  const tStop = performance.now();
  await new Promise((r) => ((rec.onstop = r), rec.stop()));
  stream.getTracks().forEach((t) => t.stop());
  const chunks = await Promise.all(blobs.map(async (b) => new Uint8Array(await b.arrayBuffer())));
  const wallS = (tStop - t0) / 1000;
  const rawBytes = chunks.reduce((a, x) => a + x.length, 0);

  // 2) 三種處理
  const patched = (withStop) => {
    const p = new P.FragmentPatcher();
    const pieces = chunks.flatMap((ch) => p.push(ch));
    const first = pieces.find((x) => x.kind === 'fragment');
    const ts = p.timescale;
    pieces.push(...p.finish(withStop ? (first ? first.tfdt : 0) + P.secondsToTicks(wallS, ts) : undefined));
    return { pieces, ts };
  };
  const variants = [
    { name: 'unpatched', bufs: chunks },
    { name: 'patched', ...(({ pieces, ts }) => ({ bufs: pieces.map((x) => x.bytes), pieces, ts }))(patched(false)) },
    { name: 'patched+stop', ...(({ pieces, ts }) => ({ bufs: pieces.map((x) => x.bytes), pieces, ts }))(patched(true)) },
  ];

  // 3) MSE 播放
  const out = [];
  for (const v of variants) {
    const vid = document.createElement('video');
    vid.muted = true;
    document.body.appendChild(vid);
    const ms = new MediaSource();
    vid.src = URL.createObjectURL(ms);
    await new Promise((r) => ms.addEventListener('sourceopen', r, { once: true }));
    const sb = ms.addSourceBuffer(mime);
    for (const b of v.bufs) {
      sb.appendBuffer(b);
      await new Promise((r, j) => ((sb.onupdateend = r), (sb.onerror = j)));
    }
    ms.endOfStream();
    const ranges = [];
    for (let i = 0; i < sb.buffered.length; i++) ranges.push([+sb.buffered.start(i).toFixed(3), +sb.buffered.end(i).toFixed(3)]);
    let ended = false;
    vid.addEventListener('ended', () => (ended = true));
    vid.currentTime = ranges[0]?.[0] ?? 0;
    vid.playbackRate = 4;
    await vid.play().catch(() => {});
    const t = performance.now();
    while (performance.now() - t < 5000 && !ended) await sleep(250);
    const row = { variant: v.name, ranges, duration: +vid.duration.toFixed(3), ended, last: +vid.currentTime.toFixed(2), bytes: v.bufs.reduce((a, x) => a + x.length, 0) };
    if (v.pieces) {
      const fr = v.pieces.filter((x) => x.kind === 'fragment');
      Object.assign(row, {
        fragments: fr.length,
        allKey: fr.every((x) => x.firstIsKey),
        patches: fr.map((x) => `${x.index}:${x.patch.status}${x.patch.addedTicks ? '+' + (x.patch.addedTicks / v.ts).toFixed(2) + 's' : ''}`).join(' '),
      });
    }
    vid.remove();
    out.push(row);
  }
  for (const ch of chunks) ch.fill(0);
  return { wallS: +wallS.toFixed(3), deliveries: chunks.length, rawBytes, rows: out };
}

const chromium = await loadChromium();
let code;
try {
  code = await bundle();
} catch (e) {
  console.error('bundle failed:', e?.message ?? e);
  process.exit(2);
}
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
let res;
try {
  const p = await browser.newPage();
  await p.addScriptTag({ content: code });
  res = await p.evaluate(pageRun, MIME);
  res.chrome = browser.version();
} finally {
  await browser.close();
}
if (res.env) {
  console.error(res.env);
  process.exit(2);
}
const [raw, pat, stop] = res.rows;
const fails = [];
if (pat.ranges.length !== 1 || !pat.ended) fails.push('patched: buffered must be one range and play to the end');
if (stop.ranges.length !== 1 || !stop.ended) fails.push('patched+stop: buffered must be one range and play to the end');
if (Math.abs(stop.duration - res.wallS) >= 0.1) fails.push(`patched+stop: duration ${stop.duration} s vs wall ${res.wallS} s`);
if (pat.bytes !== res.rawBytes || stop.bytes !== res.rawBytes) fails.push('byte totals differ (only trun durations may change)');
if (!stop.allKey) fails.push('a fragment does not start with a keyframe');
console.log(JSON.stringify({ ...res, unpatchedHasHole: raw.ranges.length > 1 }, null, 1));
if (fails.length) {
  for (const f of fails) console.error('FAIL', f);
  process.exit(1);
}
console.log('recording-fmp4: OK (patched recording plays through the stale gap; duration = wall time)');
