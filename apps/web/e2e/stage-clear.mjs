/**
 * 觀看頁：影片區域內不放任何 UI（PM 2026-12-16，ui-spec §2.3）。
 * 起因：使用者 staging 截圖裡「已遮蔽畫面」徽章疊在影片左上角，蓋住受測者的分頁列。
 *
 * 在 /host 的 view 畫面（B2 步驟 3），照 src/viewer/stage.ts attachStream 的方式在 #stage 放一個 video（來源是頁內 canvas 的合成畫面，沒有網路、沒有真實畫面），
 * 切到 live、stale（含 stale 說明卡），在影片矩形（與視窗的交集）內取 9 點（四角、四邊中點、中心），
 * elementFromPoint 必須都是 video。.stage::after 的 scrim 是偽元素且 pointer-events: none，命中測試不會回傳它。
 * 另外檢查 live、stale 時 .stage-bar 可見、徽章在影片上方不重疊。
 *
 * 用法：node apps/web/e2e/stage-clear.mjs --base http://127.0.0.1:4198
 * 結束碼：全部通過 0；任何一項失敗 1；環境錯誤 2。
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
const arg = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const BASE = arg('--base');
if (!BASE) {
  console.error('usage: stage-clear.mjs --base http://127.0.0.1:4198');
  process.exit(2);
}
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HERE = dirname(fileURLToPath(import.meta.url));

async function loadChromium() {
  const tries = [
    () => pathToFileURL(createRequire(join(process.cwd(), 'noop.js')).resolve('playwright-core')).href,
    () => pathToFileURL(createRequire(join(HERE, '../../../tests/privacy-egress/noop.js')).resolve('playwright-core')).href,
    () => 'playwright-core',
  ];
  for (const t of tries) {
    try {
      const m = await import(t());
      const c = m.chromium ?? m.default?.chromium;
      if (c) return c;
    } catch {
      /* 下一個 */
    }
  }
  console.error('playwright-core is not installed: run pnpm install at the repo root.');
  process.exit(2);
}

const VIEWPORTS = [
  [1920, 1080],
  [1366, 768],
  [1280, 720],
  [1024, 640],
  [390, 844],
];

/** 頁內：照 attachStream 放 video，切狀態，量 9 點 */
const probe = (p, state) =>
  p.evaluate(async (state) => {
    const stage = document.getElementById('stage');
    if (!stage) return { error: '#stage missing' };
    let v = stage.querySelector('video');
    if (!v) {
      const c = document.createElement('canvas');
      c.width = 1920;
      c.height = 1080;
      const g = c.getContext('2d');
      g.fillStyle = '#2a4d6e';
      g.fillRect(0, 0, 1920, 1080);
      g.fillStyle = '#e8eef4';
      g.fillRect(0, 0, 1920, 44); // 受測者的分頁列位置：徽章以前就蓋在這裡
      v = document.createElement('video');
      v.className = 'stage__video';
      v.muted = true;
      v.playsInline = true;
      v.srcObject = c.captureStream(5);
      stage.prepend(v);
      await v.play().catch(() => undefined);
      await new Promise((r) => (v.videoWidth ? r() : v.addEventListener('loadedmetadata', r, { once: true })));
    }
    stage.dataset.state = state;
    const stale = document.getElementById('stage-stale');
    if (stale) stale.hidden = state !== 'stale';
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    v.scrollIntoView({ block: 'nearest' });
    await new Promise((r) => requestAnimationFrame(r));
    const r = v.getBoundingClientRect();
    const x0 = Math.max(0, r.left) + 2;
    const x1 = Math.min(innerWidth, r.right) - 2;
    const y0 = Math.max(0, r.top) + 2;
    const y1 = Math.min(innerHeight, r.bottom) - 2;
    if (!(x1 > x0 && y1 > y0)) return { error: `video not in view (${Math.round(r.top)}..${Math.round(r.bottom)})` };
    const xs = [x0, (x0 + x1) / 2, x1];
    const ys = [y0, (y0 + y1) / 2, y1];
    const hits = [];
    for (const y of ys) for (const x of xs) {
      const e = document.elementFromPoint(x, y);
      if (e !== v) hits.push(`${Math.round(x)},${Math.round(y)} → ${e ? e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : '') : 'null'}`);
    }
    const bar = document.querySelector('.stage-bar');
    const br = bar?.getBoundingClientRect();
    const barVisible = !!bar && getComputedStyle(bar).display !== 'none' && br.height > 0;
    // 分享的畫面必須整張看得到：video 的框不能超出 .stage（.stage 是 overflow: hidden，超出的部分使用者看不到）
    const sr = stage.getBoundingClientRect();
    const b = parseFloat(getComputedStyle(stage).borderTopWidth) || 0;
    const cut = Math.max(0, r.bottom - (sr.bottom - b)) + Math.max(0, sr.top + b - r.top); // > 1 px 才算（次像素捨入）
    return { hits, barVisible, barAboveVideo: !!br && br.bottom <= r.top + 0.5, videoH: Math.round(r.height), stageH: Math.round(sr.height), cutPx: Math.round(cut), clipped: r.bottom > innerHeight + 0.5 };
  }, state);

const chromium = await loadChromium();
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const fails = [];
const rows = [];
try {
  for (const [w, h] of VIEWPORTS) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    const p = await ctx.newPage();
    p.on('request', (q) => {
      if (!q.url().startsWith(BASE)) fails.push(`${w}x${h}: unexpected request ${new URL(q.url()).origin}`);
    });
    // B2 步驟 3：觀看區在 /host 的 view 畫面裡（舊的 view.html 改成靜態舊連結頁）。只切畫面，不建立工作階段、不連信令
    await p.goto(`${BASE}/host.html`);
    await p.evaluate(() => {
      for (const s of document.querySelectorAll('section.screen')) s.hidden = s.dataset.screen !== 'view';
      document.getElementById('steps').hidden = true;
    });
    for (const state of ['live', 'stale']) {
      const m = await probe(p, state);
      rows.push({ vp: `${w}x${h}`, state, ...m });
      const tag = `${w}x${h} ${state}`;
      if (m.error) {
        fails.push(`${tag}: ${m.error}`);
        continue;
      }
      if (m.hits.length) fails.push(`${tag}: ${m.hits.length}/9 points not on video: ${m.hits.join('; ')}`);
      if (!m.barVisible) fails.push(`${tag}: .stage-bar not visible`);
      if (!m.barAboveVideo) fails.push(`${tag}: .stage-bar overlaps the video`);
      if (m.cutPx > 1) fails.push(`${tag}: video ${m.videoH}px tall but .stage ${m.stageH}px: ${m.cutPx}px of the shared screen is cut off`);
    }
    await ctx.close();
  }
} catch (e) {
  console.error(e);
  await browser.close();
  process.exit(2);
}
await browser.close();
console.log(JSON.stringify({ checked: rows.length, rows: rows.map((r) => `${r.vp} ${r.state}: hits=${r.hits?.length ?? '-'} bar=${r.barVisible} videoH=${r.videoH} stageH=${r.stageH} cut=${r.cutPx}${r.clipped ? ' (clipped by viewport)' : ''}`), fails }, null, 1));
process.exit(fails.length ? 1 : 0);
