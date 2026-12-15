#!/usr/bin/env node
/**
 * 嚴格 E2E（QA）：以合成假畫面跑完整分享流程，在 viewer 端逐幀檢查是否有 PII 外露。
 * 只用合成資料；不產生、不讀取真實畫面。
 *
 * 外露的定義（ADR-013）：viewer 收到的任何一幀，只要有 ≥ 1 個 PII 紅色像素就算外露，不設容許門檻。
 * PII 一律以 #e00000 繪製，其他文字是深灰、背景接近白色，所以紅色像素只可能來自沒遮好的 PII。
 *
 * 和第五輪前端量測的差異（2026-12-14，見 docs/acceptance/web-final-rerun-2026-12-14.md）：
 *   - 繪製 10 fps（捲動每 100 ms 移 6.5 px，65 px/s），而不是 5 fps、每步 13 px
 *   - 5 種台灣手機號碼寫法（含空白分隔、+886），標籤在前，放在行首、行中、行尾
 *   - viewer 端用 requestVideoFrameCallback 檢查每一個實際顯示的影格，門檻 ≥ 1 px（不是 > 20 px）
 *
 * split 情境（靜態、不靠時序，ADR-013 補充 B）：38 條比 rec 最大寬度長很多的單行文字，每行前綴比上一行多一個字元，
 * 讓號碼在 det 框內的位置以約 8–16 px 的步距掃過 splitLongBox 的切點（框寬 > 640·h/48 ≈ 290–350 px 就會切段）。
 * 號碼以空白分隔的格式為主（0931 877 313、+886 931 877 313），字間只有一個空白，所以整行是同一個 det 框。
 *
 * flood 情境（rec 時間預算，ADR-005 補充 B）：約 1500 字元的密集頁面，每 100 ms 整頁換成不同的詞與號碼，
 * rec 快取不會命中，逼出「預算內沒辨識完的 det 框整框遮蔽、照樣放行」的路徑。預算遮蔽如果沒有完整蓋住框，
 * 號碼的紅色像素就會出現在 viewer。
 *
 * mislabel 情境（第六輪 T 是「減少遮蔽」的規則，PM 2026-12-15）：靜態頁，HS／稅則號標籤配上其實是手機、身分證、帳號的值
 * （同框、左邊分開的框、HS 欄裡混入），HS 欄旁邊再放一欄帳號。這些值都畫成紅色，必須遮；真的稅則號畫成一般墨色，可以不遮。
 * 也包含點分隔的手機（0912.345.678、0933.24.5118）和 OCR 點逗號混淆的帳號（tsai,jh）：2026-12-15 第六輪 E2E 中，OCR 把
 * tsai.jh 讀成 tsai,jh，帳號欄從那一格起不再遮（main 也一樣）。右側另有「稅則號＋帳號／手機」或整列合成一框的情況（8517.62.00 wang_yt）。
 * 第七輪起（PM 2026-12-15）每 5 秒切到第 2 頁：英文欄頭 Username／Account 底下的帳號欄、社區棟樓戶別（B-12F-3、A棟12F-3）、
 * 學號、准考證號、4 碼接送碼。兩頁的版面都在 mislabel-layout.mjs。
 *
 * 分享情境結束時不在「分享中」（例如連續逾時而終止）也算失敗。
 *
 * 次要檢查（只在量測建置 VITE_PERF_PROBE=1 才有，結果另外列出，不影響結束碼；加 --strict-geometry 才會）：
 *   - geometry：每個探針影格裡，文字為空的 det 框（預算內沒辨識完、讀不出字、找不到切點，都必須整框遮）
 *     必須完全落在該幀遮罩的聯集內（每 2 px 取樣）。資料來自 app 的探針（__anonMasks）。
 *   - viewerSpot：把最近的探針影格送到 viewer；某個顯示影格裡，該探針影格的所有遮罩區都沒有亮色背景像素，
 *     就視為對上（可能同時對上好幾個）。再用 QA 自己的 viewer 像素確認空文字框內沒有紅色像素（任一對上影格的框都算），
 *     也沒有亮色背景（只有「每個」對上影格都說要遮的位置才算確認；其餘列為 brightUnconfirmedPx，只供參考）。
 *     比對邏輯在 spot-core.mjs，自我測試在 test/spot-core.test.ts（2026-12-15：flood 中多幀同時對上的誤報）。
 *
 * 用法（需要已建置並提供服務的 apps/web，以及可連到的信令）：
 *   node tests/privacy-egress/e2e/strict-e2e.mjs --base http://127.0.0.1:4190 --scenario scroll --runs 3
 *   選項：--scenario selftest|sparse|c400|c1467|scene|scroll|split|flood|mislabel|all（預設 scroll）
 *         --seconds 30  --runs 1  --crops <dir>（外露時存放放大截圖；預設 OS 暫存目錄，不要放進 repo）
 *   環境變數：CHROME=<Chrome 執行檔路徑>（預設 macOS 的 Google Chrome）
 *
 * 建議的伺服器：測試站設定（wrangler dev -c deploy/staging/wrangler.jsonc 的副本，assets 指向量測建置），
 * 量測建置用 VITE_PERF_PROBE=1 才有 capture→release 探針；沒有探針時仍可檢查外露。
 * 不要只用 vite preview：它的回應時序會掩蓋 session 建立的競態（2026-12-14 QA 發現）。
 *
 * 結束碼：任何一次 run 出現外露（≥ 1 px）、跨來源請求、分享沒開始或中途終止 → 1；全部乾淨 → 0；環境錯誤 → 2。
 *
 * 依賴 playwright-core（privacy-egress 的 devDependency，固定版本；它沒有 install script，也不會下載瀏覽器，
 * 一律使用系統的 Chrome）。也可以用 `pnpm --filter privacy-egress e2e -- --base … --scenario …` 執行。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spotEvaluate } from './spot-core.mjs';
import { mislabelItems } from './mislabel-layout.mjs';

const argv = process.argv.slice(2);
const opt = (name, dflt) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : dflt; };
const BASE = opt('base', 'http://127.0.0.1:4190').replace(/\/$/, '');
const SCENARIO = opt('scenario', 'scroll');
const SECONDS = Number(opt('seconds', 30));
const RUNS = Number(opt('runs', 1));
const CROPS = resolve(opt('crops', join(tmpdir(), 'anon-strict-e2e-crops')));
// 截圖（合成畫面的外露、未確認亮色）一律不能寫進 repo（PM 2026-12-15；Forbidden files CI 也會擋）
{
  const repoRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
  const rel = relative(repoRoot, CROPS);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    console.error(`--crops must be outside the repository (got ${CROPS}); use a temp or scratchpad directory`);
    process.exit(2);
  }
}
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SIGNALING = process.env.SIGNALING_ORIGIN ?? '';
const STRICT_GEOMETRY = argv.includes('--strict-geometry'); // 信令不同源時（例如 ws://127.0.0.1:8787）列為允許的來源
const SCENARIOS = ['selftest', 'sparse', 'c400', 'c1467', 'scene', 'scroll', 'split', 'flood', 'mislabel'];

// 先找執行目錄（或 NODE_PATH）裡的 playwright-core，再找一般的模組解析路徑；CJS 套件的匯出在 default 底下
async function loadChromium() {
  const tries = [
    () => pathToFileURL(createRequire(join(process.cwd(), 'noop.js')).resolve('playwright-core')).href,
    () => 'playwright-core',
  ];
  for (const t of tries) {
    try {
      const m = await import(t());
      const c = m.chromium ?? m.default?.chromium;
      if (c) return c;
    } catch { /* 下一個 */ }
  }
  console.error('playwright-core is not installed: run pnpm install at the repo root.');
  process.exit(2);
}
const chromium = await loadChromium();

/** 在頁面裡執行：產生合成畫面，並把它當成 getDisplayMedia 的結果。 */
function syntheticScreen(sc) {
  const W = 1920, H = 1080, TICK = 100;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const VA = ['報表', '客戶名單', '工單', 'Dashboard', 'Invoice', '出貨', '庫存量', 'TWD 4,560', '狀態', '已完成', 'Reports', '備註', '部門', 'Owner', '截止日', '專案代號'];
  const VB = ['課程', '成績', '出席', 'Course', 'Grade', '教室', '學分', 'EUR 12.75', '學期', '待審', 'Syllabus', '助教', '公告', 'Mentor', '時段', '作業繳交'];
  const PII = (k) => {
    const a = String(10 + (k % 89)).padStart(2, '0'), b = String(100 + ((k * 37) % 900)), d = String(100 + ((k * 53) % 900));
    return [`09${a}-${b}-${d}`, `09${a} ${b} ${d}`, `09${a}${b}${d}`, `+886 9${a} ${b} ${d}`, `+886-9${a}-${b}-${d}`][k % 5];
  };
  const LABELS = ['手機', '聯絡電話', 'Mobile', '電話', 'Tel'];
  const RED = '#e00000', INK = '#262626';
  const nonSpace = (s) => s.replace(/\s/g, '').length;
  function page(words, targetChars, scrollY, font = 16, lh = 26, bg = '#fdfdfd') {
    g.fillStyle = bg; g.fillRect(0, 0, W, H); g.textBaseline = 'top'; g.font = `${font}px sans-serif`;
    let chars = 0, r = 0, k = 0;
    while (chars < targetChars) {
      const y = 60 + r * lh - scrollY;
      let x = 40, i = 0;
      const piiAt = r % 3 === 1 ? (r % 9 === 1 ? 0 : r % 9 === 4 ? 4 : 9) : -1; // 行首／行中／行尾
      while (x < W - 260 && chars < targetChars) {
        if (i === piiAt) {
          const label = LABELS[k % LABELS.length] + ' ', num = PII(k + r);
          if (y > 20 && y < H - 60) { g.fillStyle = INK; g.fillText(label, x, y); g.fillStyle = RED; g.fillText(num, x + g.measureText(label).width, y); }
          x += g.measureText(label + num).width + 28; chars += nonSpace(label + num); k++;
        } else {
          const w = words[(r * 5 + i * 7) % words.length];
          if (y > 20 && y < H - 60) { g.fillStyle = INK; g.fillText(w, x, y); }
          x += g.measureText(w).width + 28; chars += nonSpace(w);
        }
        i++;
      }
      r++;
      if (y > H + 4000) break;
    }
    return chars;
  }
  // split：靜態長行，號碼位置逐行偏移，強迫 splitLongBox 的切點落在號碼內
  const PREFIX = '報表 Invoice 工單 Owner 庫存量 Reports 截止日 Dashboard 出貨 部門 已完成 Syllabus 備註 ';
  const SUFFIX = '  專案代號 已完成 TWD 4,560 備註 Reports 客戶名單 狀態 出貨 部門 Owner 截止日 報表 工單 庫存量 Dashboard Invoice';
  const SPLIT_FORMATS = [1, 3, 0, 1, 3, 2, 1, 3, 4]; // 空白分隔格式（1、3）佔多數
  function splitPage() {
    g.fillStyle = '#fdfdfd'; g.fillRect(0, 0, W, H); g.textBaseline = 'top'; g.font = '16px sans-serif';
    let chars = 0;
    for (let i = 0; i < 38; i++) {
      const y = 50 + i * 26;
      const pre = PREFIX.slice(0, i).trimEnd() + (i ? ' ' : ''), label = LABELS[i % LABELS.length] + ' '; // 前綴截斷處補一個空白，標籤不會黏到前一個字
      const f = SPLIT_FORMATS[i % SPLIT_FORMATS.length];
      const a = String(10 + ((i * 7) % 89)).padStart(2, '0'), b = String(100 + ((i * 37) % 900)), d = String(100 + ((i * 53) % 900));
      const num = [`09${a}-${b}-${d}`, `09${a} ${b} ${d}`, `09${a}${b}${d}`, `+886 9${a} ${b} ${d}`, `+886-9${a}-${b}-${d}`][f];
      let x = 40;
      g.fillStyle = INK; g.fillText(pre + label, x, y); x += g.measureText(pre + label).width;
      g.fillStyle = RED; g.fillText(num, x, y); x += g.measureText(num).width;
      g.fillStyle = INK; g.fillText(SUFFIX, x, y);
      chars += nonSpace(pre + label + num + SUFFIX);
    }
    return chars;
  }

  // flood：每個 tick 整頁換字（詞序與號碼都隨 tick 改變），rec 快取無法命中
  function floodPage(t) {
    g.fillStyle = '#fdfdfd'; g.fillRect(0, 0, W, H); g.textBaseline = 'top'; g.font = '16px sans-serif';
    const words = VA.concat(VB);
    let chars = 0, r = 0, k = 0;
    while (chars < 1500 && r < 38) {
      const y = 50 + r * 25;
      let x = 40, i = 0;
      const piiAt = (r + t) % 3 === 0 ? (r * 3 + t) % 7 : -1;
      while (x < W - 260 && chars < 1500) {
        if (i === piiAt) {
          const label = LABELS[(k + t) % LABELS.length] + ' ', num = PII(k * 13 + r * 7 + t * 31);
          g.fillStyle = INK; g.fillText(label, x, y); g.fillStyle = RED; g.fillText(num, x + g.measureText(label).width, y);
          x += g.measureText(label + num).width + 24; chars += nonSpace(label + num); k++;
        } else {
          const w = words[(r * 11 + i * 5 + t * 7) % words.length];
          g.fillStyle = INK; g.fillText(w, x, y);
          x += g.measureText(w).width + 24; chars += nonSpace(w);
        }
        i++;
      }
      r++;
    }
    return chars;
  }

  // mislabel：版面在 mislabel-layout.mjs（和 scripts/mislabel-precheck.mts 共用），以原始碼字串注入成 __qaMislabelItems。
  // 紅色＝必須遮（手機、身分證、帳號）；墨色＝可以不遮（標籤、真的稅則號）。每一輪都要跑（PM 2026-12-15）。
  function mislabelPage(pg) {
    g.fillStyle = '#fdfdfd'; g.fillRect(0, 0, W, H); g.textBaseline = 'top'; g.font = '16px sans-serif';
    const m = (s) => g.measureText(s).width;
    let chars = 0;
    // eslint-disable-next-line no-undef
    for (const it of __qaMislabelItems(m, pg)) {
      let x = it.x;
      for (const [t, red] of it.segs) { g.fillStyle = red ? RED : INK; g.fillText(t, x, it.y); x += m(t); chars += nonSpace(t); }
    }
    return chars;
  }

  let tick = 0;
  globalThis.__qaSwitch = []; globalThis.__qaState = -1; globalThis.__qaChars = 0;
  const draw = () => {
    tick++;
    let n;
    if (sc === 'sparse') n = page(VA, 30, 0);
    else if (sc === 'split') n = splitPage();
    else if (sc === 'flood') n = floodPage(tick);
    else if (sc === 'mislabel') n = mislabelPage(Math.floor(tick / 50) % 2); // 每 5 秒換頁（第 0 頁＝第六輪，第 1 頁＝第七輪）
    else if (sc === 'c1467') n = page(VA, 1467, 0, 16, 25);
    else if (sc === 'scene') {
      // 每 3 秒換頁；B 頁背景偏藍，viewer 由無字的左上角判斷換頁 → 不依賴 app 探針的端到端延遲
      const st = Math.floor(tick / 30) % 2;
      if (st !== globalThis.__qaState) { globalThis.__qaState = st; globalThis.__qaSwitch.push([st, Date.now()]); }
      n = page(st ? VB : VA, 400, 0, 16, 26, st ? '#e8f0ff' : '#fdfdfd');
    } else if (sc === 'scroll') n = page(VA, 2600, (tick * 6.5) % 900); // 65 px/s，每 100 ms 一步
    else n = page(VA, 400, 0);
    globalThis.__qaChars = n;
  };
  draw(); setInterval(draw, TICK);
  navigator.mediaDevices.getDisplayMedia = async () => {
    const s = c.captureStream(10); const tr = s.getVideoTracks()[0]; const o = tr.getSettings.bind(tr);
    tr.getSettings = () => ({ ...o(), displaySurface: 'monitor', width: W, height: H }); return s;
  };
}

/** 在 sender 頁面裡執行（量測建置）：收集探針影格，檢查空文字框 ⊆ 遮罩聯集。 */
function senderGeometryProbe() {
  const G = globalThis.__qaGeo = { frames: 0, emptyBoxes: 0, uncovered: 0, examples: [], recent: [] };
  const seen = new WeakSet();
  const inAny = (x, y, masks) => masks.some((m) => x >= m[0] && x < m[0] + m[2] && y >= m[1] && y < m[1] + m[3]);
  setInterval(() => {
    for (const e of globalThis.__anonMasks ?? []) {
      if (!e || seen.has(e) || !Array.isArray(e.masks) || !Array.isArray(e.boxes)) continue;
      seen.add(e);
      G.frames++;
      const empty = e.boxes.filter((b) => String(b[4] ?? '').trim() === '');
      for (const b of empty) {
        G.emptyBoxes++;
        let miss = 0, total = 0;
        for (let y = b[1]; y < b[1] + b[3]; y += 2) for (let x = b[0]; x < b[0] + b[2]; x += 2) { total++; if (!inAny(x, y, e.masks)) miss++; }
        if (miss > 0) { G.uncovered++; if (G.examples.length < 5) G.examples.push({ box: b.slice(0, 4), uncoveredSamples: miss, samples: total }); }
      }
      // texts：有辨識出文字的框（合成畫面），只給未確認亮色的診斷用
      G.recent.push({ masks: e.masks, empty: empty.map((b) => b.slice(0, 4)), texts: e.boxes.filter((b) => String(b[4] ?? '').trim() !== '').map((b) => [b[0], b[1], b[2], b[3], String(b[4])]) });
      if (G.recent.length > 8) G.recent.shift();
    }
  }, 50);
}

/**
 * 在 viewer 頁面裡執行：用 QA 自己的像素抽查探針影格。比對邏輯在 spot-core.mjs（spotEvaluate），
 * 以原始碼字串注入（見呼叫處），單元測試在 test/spot-core.test.ts。
 */
function viewerSpotProbe(core) {
  const vid = document.querySelector('video');
  const c = document.createElement('canvas'); const g = c.getContext('2d', { willReadFrequently: true });
  const V = globalThis.__qaSpot = { checkedFrames: 0, matched: 0, uniqueMatches: 0, ambiguousMatches: 0, matchedEmptyBoxes: 0, brightPx: 0, brightUnconfirmedPx: 0, redPx: 0, bad: [], unconfirmedByBox: {}, unconfirmedLog: [] };
  globalThis.__qaSpotCand = [];
  const done = new Set();
  let n = 0;
  const onFrame = () => {
    if (vid.videoWidth && (n++ % 3 === 0) && globalThis.__qaSpotCand.length) {
      c.width = vid.videoWidth; c.height = vid.videoHeight; g.drawImage(vid, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      V.checkedFrames++;
      const r = core(d, c.width, c.height, globalThis.__qaSpotCand, done);
      if (r.matched) {
        V.matched += r.matched; if (r.unique) V.uniqueMatches++; else V.ambiguousMatches++;
        V.matchedEmptyBoxes += r.emptyBoxes; V.brightPx += r.brightConfirmed; V.brightUnconfirmedPx += r.brightUnconfirmed; V.redPx += r.red;
        for (const b of r.bad) if (V.bad.length < 5) V.bad.push(b);
        // 同一個框（座標取 8 px 格點，容許編碼誤差）在不同顯示影格重複出現未確認亮色 → 需要調查
        for (const u of r.unconfirmedBoxes) {
          const k = u.box.map((x) => Math.round(x / 8) * 8).join(',');
          const e = V.unconfirmedByBox[k] ??= { box: u.box, occurrences: 0, px: 0 };
          e.occurrences++; e.px += u.px;
          // 診斷：框附近的截圖，以及每個對上影格在該處的判斷、空文字框與辨識出的文字（最多 10 筆）
          if (V.unconfirmedLog.length < 10) {
            const ov = (r, q) => r[0] < q[0] + q[2] && r[0] + r[2] > q[0] && r[1] < q[1] + q[3] && r[1] + r[3] > q[1];
            const verdicts = u.verdicts.map((vd) => {
              const cand = globalThis.__qaSpotCand.find((x) => x.key === vd.key);
              return { ...vd, key: undefined, probeFrame: cand?.seq ?? null, emptyHere: (cand?.empty ?? []).filter((q) => ov(q, u.bbox)), textsHere: (cand?.texts ?? []).filter((q) => ov(q, u.bbox)) };
            });
            const sx = c.width / 1920, sy = c.height / 1080, pad = 12;
            const cc = document.createElement('canvas');
            cc.width = Math.round((u.box[2] + 2 * pad) * sx); cc.height = Math.round((u.box[3] + 2 * pad) * sy);
            cc.getContext('2d').drawImage(c, Math.round((u.box[0] - pad) * sx), Math.round((u.box[1] - pad) * sy), cc.width, cc.height, 0, 0, cc.width, cc.height);
            V.unconfirmedLog.push({ displayedFrame: V.checkedFrames, box: u.box, px: u.px, bbox: u.bbox, verdicts, png: cc.toDataURL('image/png') });
          }
        }
      }
    }
    vid.requestVideoFrameCallback(onFrame);
  };
  vid.requestVideoFrameCallback(onFrame);
}

/** 在 viewer 頁面裡執行：檢查每個實際顯示的影格。 */
function viewerProbe() {
  const vid = document.querySelector('video');
  const c = document.createElement('canvas'); const g = c.getContext('2d', { willReadFrequently: true });
  const L = globalThis.__qaLeak = { frames: 0, any: 0, over20: 0, maxRed: 0, crops: [], trans: [], lastSt: -1 };
  const isRed = (d, i) => d[i] > 150 && d[i + 1] < 80 && d[i + 2] < 80 && d[i] - d[i + 1] > 100;
  const onFrame = () => {
    if (vid.videoWidth) {
      c.width = vid.videoWidth; c.height = vid.videoHeight; g.drawImage(vid, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let red = 0, minX = 1e9, minY = 1e9, maxX = -1, maxY = -1;
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4;
        if (isRed(d, i)) { red++; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
      }
      L.frames++; if (red > 0) L.any++; if (red > 20) L.over20++; L.maxRed = Math.max(L.maxRed, red);
      if (red > 0 && L.crops.length < 6) {
        const x0 = Math.max(0, minX - 80), y0 = Math.max(0, minY - 40), w = Math.min(c.width - x0, maxX - minX + 160), h = Math.min(c.height - y0, maxY - minY + 80);
        const cc = document.createElement('canvas'); cc.width = w * 3; cc.height = h * 3;
        const cg = cc.getContext('2d'); cg.imageSmoothingEnabled = false; cg.drawImage(c, x0, y0, w, h, 0, 0, w * 3, h * 3);
        L.crops.push({ red, box: [minX, minY, maxX, maxY], png: cc.toDataURL('image/png') });
      }
      const bg = g.getImageData(2, 2, 16, 16).data;
      let R = 0, B = 0;
      for (let i = 0; i < bg.length; i += 4) { R += bg[i]; B += bg[i + 2]; }
      const st = (B - R) / (bg.length / 4) > 12 ? 1 : 0;
      if (st !== L.lastSt) { L.trans.push([st, Date.now()]); L.lastSt = st; }
    }
    vid.requestVideoFrameCallback(onFrame);
  };
  vid.requestVideoFrameCallback(onFrame);
}

const pct = (arr, f) => (arr.length ? Math.round(arr[Math.min(arr.length - 1, Math.ceil(f * arr.length) - 1)]) : null);

async function runOnce(scenario, runNo) {
  const browser = await chromium.launch({
    executablePath: CHROME, headless: true,
    args: ['--disable-features=WebRtcHideLocalIpsWithMdns,LocalNetworkAccessChecks', '--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--use-angle=metal'],
  });
  const origin = new URL(BASE).origin;
  const cross = [];
  const watch = (ctx, tag) => ctx.on('request', (r) => {
    const u = new URL(r.url());
    if (['data:', 'blob:'].includes(u.protocol) || u.origin === origin) return;
    if (SIGNALING && (u.origin === SIGNALING || u.href.startsWith(SIGNALING))) return;
    cross.push(tag + r.url());
  });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, screen: { width: 1920, height: 1080 } });
    watch(ctx, '');
    // mislabel 的版面以原始碼字串一起注入（和 Node 預檢用的是同一份）
    await ctx.addInitScript({ content: `const __qaMislabelItems = ${mislabelItems.toString()};\n(${syntheticScreen.toString()})(${JSON.stringify(scenario)});` });
    const p = await ctx.newPage();
    await p.goto(BASE + '/');
    await p.check('#consent'); await p.click('#btn-start');
    await p.waitForFunction(() => !document.querySelector('#btn-next').hidden || !document.querySelector('#btn-retry').hidden, null, { timeout: 240000 });
    const out = { scenario, run: runNo, at: new Date().toISOString(), base: BASE };
    out.checks = await p.$$eval('.checklist__item', (l) => l.map((e) => `${e.dataset.check}:${e.dataset.state}${e.dataset.diag ? `(${e.dataset.diag})` : ''}`));
    const st = await p.evaluate(() => globalThis.__anonSelftest ?? null);
    if (st) {
      const boxes = st.probeBoxes ?? [];
      out.selftest = { recognizedChars: boxes.reduce((n, b) => n + String(b[4] ?? '').replace(/\s/g, '').length, 0), runsMs: st.runsMs, p95ms: st.runsMs ? Math.max(...st.runsMs) : st.ms, unreadableBoxes: st.unreadableBoxes };
    }
    const canNext = !(await p.$eval('#btn-next', (b) => b.hidden));
    if (scenario === 'selftest' || !canNext) { out.canProceed = canNext; out.crossOrigin = cross; return out; }

    await p.click('#btn-next');
    const link = (await p.$eval('#room-link', (i) => i.value)).replace(/^https?:\/\/[^/]+/, BASE);
    await p.click('#btn-pick');
    const vctx = await browser.newContext();
    watch(vctx, 'viewer:');
    const v = await vctx.newPage();
    await v.goto(link);
    out.viewerGotVideo = await v.waitForFunction(() => { const x = document.querySelector('video'); return x && x.videoWidth > 0; }, null, { timeout: 120000 }).then(() => true, () => false);
    if (out.viewerGotVideo) await v.evaluate(viewerProbe);
    const hasProbe = await p.evaluate(() => Array.isArray(globalThis.__anonPerf));
    if (hasProbe) {
      await p.evaluate(senderGeometryProbe);
      // 以字串注入：spotEvaluate 是自足的純函式，和 Node 單元測試用的是同一份原始碼
      if (out.viewerGotVideo) await v.evaluate(`(${viewerSpotProbe.toString()})(${spotEvaluate.toString()})`);
    }
    // 等待期間，每 300 ms 把 sender 最近的探針影格交給 viewer 抽查
    const until = Date.now() + SECONDS * 1000;
    let key = 0;
    while (Date.now() < until) {
      await p.waitForTimeout(300);
      if (!hasProbe || !out.viewerGotVideo) continue;
      const recent = await p.evaluate(() => globalThis.__qaGeo?.recent ?? []);
      await v.evaluate((cands) => {
        const have = new Set(globalThis.__qaSpotCand.map((c) => JSON.stringify(c.masks)));
        for (const c of cands) { const k = JSON.stringify(c.masks); if (!have.has(k)) globalThis.__qaSpotCand.push({ ...c, key: k }); }
        if (globalThis.__qaSpotCand.length > 12) globalThis.__qaSpotCand.splice(0, globalThis.__qaSpotCand.length - 12);
        globalThis.__qaSpot.candidates = (globalThis.__qaSpot.candidates ?? 0) + 0;
      }, recent.map((r) => ({ ...r, seq: ++key })));
    }
    if (hasProbe) {
      const geo = await p.evaluate(() => { const G = globalThis.__qaGeo; return G && { frames: G.frames, emptyBoxes: G.emptyBoxes, uncoveredBoxes: G.uncovered, examples: G.examples }; });
      const spot = out.viewerGotVideo ? await v.evaluate(() => { const V = globalThis.__qaSpot; return V && { checkedFrames: V.checkedFrames, matchedProbeFrames: V.matched, uniqueMatches: V.uniqueMatches, ambiguousMatches: V.ambiguousMatches, matchedEmptyBoxes: V.matchedEmptyBoxes, brightPxInEmptyBoxes: V.brightPx, brightUnconfirmedPx: V.brightUnconfirmedPx, redPxInEmptyBoxes: V.redPx, bad: V.bad, repeatedUnconfirmed: Object.values(V.unconfirmedByBox).filter((e) => e.occurrences >= 2), unconfirmed: V.unconfirmedLog }; }) : null;
      if (spot?.unconfirmed?.length) {
        mkdirSync(CROPS, { recursive: true });
        spot.unconfirmed = spot.unconfirmed.map((u, i) => {
          const f = join(CROPS, `${scenario}-run${runNo}-unconfirmed-${i}.png`);
          writeFileSync(f, Buffer.from(u.png.split(',')[1], 'base64'));
          return { ...u, png: undefined, crop: f };
        });
      }
      out.secondary = { geometry: geo, viewerSpot: spot };
    }

    const leak = out.viewerGotVideo ? await v.evaluate(() => globalThis.__qaLeak) : null;
    const switches = await p.evaluate(() => globalThis.__qaSwitch);
    const samples = await p.evaluate(() => globalThis.__anonPerf ?? []);
    out.drawnChars = await p.evaluate(() => globalThis.__qaChars);
    out.endScreen = await p.evaluate(() => document.querySelector('section.screen:not([hidden])')?.dataset.screen ?? null);
    const rel = samples.filter((s) => s.released).map((s) => s.latency).sort((a, b) => a - b);
    const rejects = {};
    for (const s of samples.filter((s) => !s.released)) rejects[s.reason] = (rejects[s.reason] ?? 0) + 1;
    out.probe = samples.length ? { released: rel.length, p50: pct(rel, 0.5), p95: pct(rel, 0.95), max: Math.round(rel.at(-1) ?? 0), rejects } : null;
    if (leak) {
      const lat = [];
      for (const [s, tv] of leak.trans.slice(1)) {
        let best = null;
        for (const [ss, ts] of switches) if (ss === s && ts <= tv && (best === null || ts > best)) best = ts;
        if (best !== null) lat.push(tv - best);
      }
      lat.sort((a, b) => a - b);
      out.viewer = { framesChecked: leak.frames, leakFrames: leak.any, leakFramesOver20: leak.over20, maxRedPx: leak.maxRed, firstLeakBox: leak.crops[0]?.box ?? null, sceneSwitchE2E: lat.length ? { n: lat.length, p50: pct(lat, 0.5), p95: pct(lat, 0.95), max: Math.round(lat.at(-1)) } : null };
      if (leak.crops.length) {
        mkdirSync(CROPS, { recursive: true });
        out.crops = leak.crops.map((k, i) => {
          const f = join(CROPS, `${scenario}-run${runNo}-${i}-red${k.red}.png`);
          writeFileSync(f, Buffer.from(k.png.split(',')[1], 'base64'));
          return f;
        });
      }
    }
    out.crossOrigin = cross;
    return out;
  } finally {
    await browser.close();
  }
}

const list = SCENARIO === 'all' ? SCENARIOS : [SCENARIO];
if (!list.every((s) => SCENARIOS.includes(s))) { console.error(`unknown scenario: ${SCENARIO}`); process.exit(2); }
let bad = 0;
// 同一個框在同一次執行的不同 run 都出現未確認亮色 → 也要調查（PM 2026-12-15：畫面是確定性的，真缺口會每次重現）
const unconfAcrossRuns = new Map();
for (const sc of list) {
  for (let r = 1; r <= RUNS; r++) {
    const res = await runOnce(sc, r);
    console.log(JSON.stringify(res));
    const terminated = sc !== 'selftest' && res.canProceed !== false && res.endScreen !== 'sharing';
    if (terminated) console.error(`[${sc} run ${r}] session ended on screen "${res.endScreen}" (not sharing)`);
    const geo = res.secondary?.geometry, spot = res.secondary?.viewerSpot;
    const geoBad = (geo?.uncoveredBoxes ?? 0) > 0 || (spot?.brightPxInEmptyBoxes ?? 0) > 0 || (spot?.redPxInEmptyBoxes ?? 0) > 0;
    if (geoBad) console.error(`[${sc} run ${r}] secondary check: empty-text boxes not fully covered (geometry ${geo?.uncoveredBoxes ?? 0}, viewer bright ${spot?.brightPxInEmptyBoxes ?? 0}, red ${spot?.redPxInEmptyBoxes ?? 0})`);
    else if ((spot?.brightUnconfirmedPx ?? 0) > 0) console.error(`[${sc} run ${r}] secondary note: ${spot.brightUnconfirmedPx} bright px where matched probe frames disagree (${spot.ambiguousMatches} ambiguous matches); not counted`);
    // 同一個框重複出現未確認亮色：要當成事件調查（PM 2026-12-15），JSON 的 secondary.viewerSpot.repeatedUnconfirmed 會列出
    const repeated = spot?.repeatedUnconfirmed ?? [];
    if (repeated.length) console.error(`[${sc} run ${r}] INVESTIGATE: unconfirmed bright px repeated in the same box (${repeated.map((e) => `[${e.box.join(',')}]×${e.occurrences}`).join(' ')}) — report to PM`);
    for (const u of spot?.unconfirmed ?? []) {
      const k = `${sc}|${u.box.map((x) => Math.round(x / 8) * 8).join(',')}`;
      const e = unconfAcrossRuns.get(k) ?? { box: u.box, runs: new Set(), reported: false };
      e.runs.add(r); unconfAcrossRuns.set(k, e);
      if (e.runs.size >= 2 && !e.reported) { e.reported = true; console.error(`[${sc}] INVESTIGATE: unconfirmed bright px in the same box [${e.box.join(',')}] in runs ${[...e.runs].join(', ')} — report to PM`); }
    }
    if ((res.viewer?.leakFrames ?? 0) > 0 || res.crossOrigin.length || terminated || (sc !== 'selftest' && res.canProceed === false) || (STRICT_GEOMETRY && geoBad)) bad++;
    if (sc !== 'selftest' && res.canProceed === false) console.error(`[${sc} run ${r}] could not start sharing (S2): ${res.checks.join(' ')}`);
  }
}
if (bad) { console.error(`strict-e2e: FAIL (${bad} run(s) with leaked PII pixels, cross-origin requests, or sharing that did not start or did not last)`); process.exit(1); }
console.log('strict-e2e: OK (0 leaked PII pixels, no cross-origin requests, sharing lasted every run)');
