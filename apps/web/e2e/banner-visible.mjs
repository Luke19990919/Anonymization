#!/usr/bin/env node
/**
 * 試用版橫幅可見性（PM 12-16：使用者回報 staging 的橫幅被頁首蓋住一半；ui-spec §2.1 .masthead）。
 *
 * 每個頁面 × 視窗大小 × 狀態，在橫幅文字區取 3 × 3 個點，用 elementFromPoint 檢查最上層的元素是不是在橫幅裡：
 * - 大視窗（.masthead 是 sticky：寬 ≥ 48rem 且高 ≥ 40rem）：任何捲動狀態都要 9/9 點在橫幅上。
 * - 小視窗（不 sticky）：進畫面時（載入、S1 → S2）要 9/9；捲動後只能是「完整可見」或「完全離開視窗」，
 *   不可以只被蓋住一部分。
 * - 大視窗另外用 Tab 走一遍（WCAG 2.4.11）：焦點元素不能有任何部分落在 .masthead 底下。
 *
 * 用法（先建置並提供 apps/web 的 dist，例如 npx vite preview --host 127.0.0.1 --port 4198）：
 *   node apps/web/e2e/banner-visible.mjs --base http://127.0.0.1:4198
 * 需要 playwright-core（tests/privacy-egress 的 devDependency，不下載瀏覽器）與本機 Chrome（CHROME=<路徑> 可覆寫）。
 * 結束碼：全部通過 0；任何一項失敗 1；環境錯誤 2。
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
const arg = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const BASE = arg('--base');
if (!BASE) {
  console.error('usage: banner-visible.mjs --base http://127.0.0.1:4198');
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
  [768, 800], // 剛好進入 sticky（≥ 48rem 寬、≥ 40rem 高），橫幅最容易換行
  [390, 844],
];
const PAGES = ['/', '/host.html']; // view.html 是沒有橫幅的靜態舊連結頁（B2 步驟 3）

/** 在頁面內量：橫幅文字 9 點、masthead 位置、是否 sticky */
const measure = (p) =>
  p.evaluate(() => {
    const mast = document.querySelector('.masthead');
    const ban = document.querySelector('.banner');
    const txt = ban?.querySelector('p');
    if (!ban || !txt) return { error: 'no .banner p' };
    const r = txt.getBoundingClientRect();
    const pts = [];
    for (const fy of [0.15, 0.5, 0.85]) for (const fx of [0.05, 0.5, 0.95]) pts.push([r.left + fx * r.width, r.top + fy * r.height]);
    const inView = pts.filter(([, y]) => y >= 0 && y < innerHeight).length;
    const onBanner = pts.filter(([x, y]) => {
      if (y < 0 || y >= innerHeight) return false;
      const e = document.elementFromPoint(x, y);
      return !!e && ban.contains(e);
    }).length;
    const m = mast?.getBoundingClientRect();
    return {
      hasMasthead: !!mast,
      sticky: !!mast && getComputedStyle(mast).position === 'sticky',
      mastH: m ? Math.round(m.height) : null,
      scrollY: Math.round(scrollY),
      onBanner,
      inView,
      textBottom: Math.round(r.bottom),
    };
  });

const fails = [];
const rows = [];
const check = (ok, what) => {
  if (!ok) fails.push(what);
};

const chromium = await loadChromium();
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
try {
  for (const path of PAGES) {
    for (const [w, h] of VIEWPORTS) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      const p = await ctx.newPage();
      const res = await p.goto(BASE + path);
      if (!res?.ok()) {
        fails.push(`${path} ${w}x${h}: HTTP ${res?.status()}`);
        await ctx.close();
        continue;
      }
      await p.waitForTimeout(200);
      const tag = `${path} ${w}x${h}`;
      const at = async (state, full) => {
        const m = await measure(p);
        rows.push({ page: path, vp: `${w}x${h}`, state, ...m });
        if (m.error) return check(false, `${tag} ${state}: ${m.error}`);
        check(m.hasMasthead, `${tag}: .masthead missing`);
        if (full || m.sticky) check(m.onBanner === 9, `${tag} ${state}: banner text ${m.onBanner}/9 visible (sticky=${m.sticky})`);
        // 不 sticky 時捲動是正常的：橫幅可以部分捲出視窗，但「還在視窗內的每一個取樣點」都必須打到橫幅（沒有被別的元素蓋住）
        else check(m.onBanner === m.inView, `${tag} ${state}: banner partly covered (${m.onBanner}/9 on banner, ${m.inView}/9 in view)`);
      };
      await at('load', true);
      if (path === '/' && (await p.$('#consent'))) {
        await p.check('#consent');
        await p.click('#btn-start');
        await p.waitForTimeout(600);
        await at('after-start', true);
      }
      for (const f of [0.25, 0.5, 1]) {
        await p.evaluate((f) => window.scrollTo(0, f * (document.documentElement.scrollHeight - innerHeight)), f);
        await p.waitForTimeout(50);
        await at(`scroll-${f}`, false);
      }
      // Tab 走一遍（只在 sticky 時有意義）：焦點元素不能有任何部分在 masthead 底下
      const sticky = (await measure(p)).sticky;
      if (sticky) {
        await p.evaluate(() => window.scrollTo(0, 0));
        await p.goto(BASE + path);
        await p.waitForTimeout(200);
        for (let i = 0; i < 40; i++) {
          await p.keyboard.press('Tab');
          const f = await p.evaluate(() => {
            const a = document.activeElement;
            const mast = document.querySelector('.masthead');
            if (!a || a === document.body || !mast) return null;
            if (mast.contains(a)) return { inside: true };
            const r = a.getBoundingClientRect();
            const m = mast.getBoundingClientRect();
            return { inside: false, id: a.id || a.tagName.toLowerCase(), top: Math.round(r.top), mastBottom: Math.round(m.bottom), hidden: r.width === 0 && r.height === 0 };
          });
          if (!f || f.inside || f.hidden) continue;
          check(f.top >= f.mastBottom - 1, `${tag} tab#${i + 1}: focused ${f.id} top ${f.top} < masthead bottom ${f.mastBottom}`);
        }
      }
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}

const heights = [...new Set(rows.filter((r) => r.sticky).map((r) => `${r.page} ${r.vp}: ${r.mastH}px`))];
console.log(JSON.stringify({ checked: rows.length, stickyMastheadHeights: heights, fails }, null, 1));
process.exit(fails.length ? 1 : 0);
