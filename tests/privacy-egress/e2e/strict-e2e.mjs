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
 * 學號、准考證號、4 碼接送碼。第八輪起加第 3 頁：VIN（含只剩後段的）、z11 類的會員編號、分機；第 4 頁：網址帶個資（只遮片段）。四頁輪流，版面都在 mislabel-layout.mjs。
 *   usability：沒有個資的合成頁（usability-layout.mjs），量誤遮面積和閃爍（PM 2026-12-16），見 README。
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
import { spotEvaluate, pxUncovered } from './spot-core.mjs';
import { mislabelItems, MIS_P5_GROUPS, MIS_P6_GROUPS } from './mislabel-layout.mjs';
import { usabilityDraw, USABILITY_PAGES } from './usability-layout.mjs';

const argv = process.argv.slice(2);
const opt = (name, dflt) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : dflt; };
const BASE = opt('base', 'http://127.0.0.1:4190').replace(/\/$/, '');
const SCENARIO = opt('scenario', 'scroll');
const SECONDS = Number(opt('seconds', 30));
const RUNS = Number(opt('runs', 1));
// Retina 重現（PM 2026-12-16）：USAB_CAPTURE=3024x1964 USAB_DPR=2 → 擷取影格是實體像素，sender 頁的 devicePixelRatio 和 screen 跟著設定，
// 合成頁依寬度等比放大（版面 1920 寬 × ds），app 再依 planDisplay 縮成分析影格（像素預算 1920×1080）。未設定時和以前完全一樣。
const CAP = (process.env.USAB_CAPTURE ?? '1920x1080').split('x').map(Number);
const CAP_DPR = Number(process.env.USAB_DPR ?? 1);
// mislabel 要輪播的頁（預設四頁全跑）；例如 v8 驗收時第 3 頁（網址，v8.1 範圍）還沒做，可用 MIS_PAGES=0,1,2，報告要註明
const MIS_PAGES = (process.env.MIS_PAGES ?? '0,1,2,3,4').split(',').map(Number);
// usability 要輪播的頁（預設 0–4，和 v8e 基準相同）；第 5 頁（簡體中文購物頁）是選用：USAB_PAGES=5 或 0,1,2,3,4,5，報告要註明
const USAB_PAGES = (process.env.USAB_PAGES ?? '0,1,2,3,4').split(',').map(Number);
// 實驗 B（前端 2026-12-16）：真實 Mac 的 CSS 寬度只有 1440–1512，字在分析影格裡是 CSS 的 1.18–1.27 倍。1920 寬的版面要達到這個倍率只能裁切，
// 所以用 USAB_LAYOUT_SCALE＝版面放大倍率（預設＝擷取寬 ÷ 1920，也就是整個版面塞進畫面），USAB_SHIFT＝往左平移的版面 px（看右半部用）。
// 小字版（PM 2026-12-16，usability 的固定一軸）：USAB_GLYPH=0.85（壓力測試 0.75）＝字、圖示和間距一起縮小，版面外的空白不算面積。
const USAB_GLYPH = Number(process.env.USAB_GLYPH ?? 1);
// flood 定向測試（PM 2026-12-16，預設關閉；README「flood 定向測試」）：
//   FLOOD_PII_HOLD=k：號碼（含所在列、列內位置、標籤和號碼前面的詞）每 k 個 tick 才換，號碼後面的詞和其他列照樣每 tick 換 → 每個號碼會出現在多個放行幀；
//   FLOOD_PIN=t：每 3 個 tick 把第 16 列換成 tick t 那一列的前半（到號碼為止），例如 FLOOD_PIN=584 →「狀態 Owner Tel 0946 597 593」每秒約 3 次；
//   FLOOD_MIN_CAPTURE=N（預設 3）：開了上面任一個時，每個號碼至少要在 N 個放行幀裡被確認拍到，否則該次 invalid。
const FLOOD = { hold: Number(process.env.FLOOD_PII_HOLD ?? 0), pin: Number(process.env.FLOOD_PIN ?? 0) };
const FLOOD_MIN_CAPTURE = Number(process.env.FLOOD_MIN_CAPTURE ?? 3);
const FLOOD_TARGETED = FLOOD.hold > 0 || FLOOD.pin > 0;
const LAYOUT_DS = Number(process.env.USAB_LAYOUT_SCALE ?? CAP[0] / 1920) * USAB_GLYPH;
const LAYOUT_SHIFT = Number(process.env.USAB_SHIFT ?? 0);
const CROPS = resolve(opt('crops', join(tmpdir(), 'anon-strict-e2e-crops')));
// QA_NO_CROPS=1：外露／未確認亮色的截圖不寫檔（只記中繼資料的探針 run 用；報告裡 crop 欄位為 null）。預設照寫，但只能寫在 repo 外。
const NO_CROPS = process.env.QA_NO_CROPS === '1';
// 背景分頁模式（前端 2026-12-17，預設關閉；README「背景分頁模式」）：QA_BACKGROUND=1。
// Playwright 對每個頁面開 Emulation.setFocusEmulationEnabled，Chrome 因此把頁面當成「被擷取中」，最小化或背景分頁都還是 visible，
// 所以 sender 頁改由 e2e/rawcdp.mjs 驅動：自己啟動 Chrome（暫存 profile、--remote-debugging-port=0、只從自己 profile 的 DevToolsActivePort 連），
// 設定階段在自己的連線開 focus emulation（頁面算 visible：從沒 visible 過的頁面 Chrome 不會開始播放 media），viewer 收到畫面後關掉 →
// sender 頁變成 hidden（關掉後確認，不是 hidden 這一次判 error）。hidden 的頁面計時器會被節流，所以合成頁改由 Node 每 100 ms 透過 CDP 繪製
// （模擬一直在更新的真實螢幕來源），右上角畫 TK<tick>，探針層用 OCR 讀到的編號直接對 tick（QA_TICK_LABEL，背景模式預設開）。
// viewer 仍是 Playwright（另一個 headless 瀏覽器，保持 visible）。另外記錄心跳的送出／收到時間（只有時間戳）和 sender 的 visibility 變化。
// QA_BACKGROUND_HEADED=1：有畫面的 Chrome、開了馬上最小化（會出現在使用者螢幕上，每次都要先經 PM 取得使用者同意）。
const BG = process.env.QA_BACKGROUND === '1';
const BG_HEADED = BG && process.env.QA_BACKGROUND_HEADED === '1';
// QA_SLOW_DUTY=<runMs>:<stopMs>（v1.7c.1 慢機器模擬，QA 2026-12-19）：sender 用自己的 headless Chrome（viewer 另開一個，不受影響），
// 另一個子程序以 SIGSTOP／SIGCONT 讓那個 Chrome 的所有程序（主程序、GPU、renderer 和 worker）只跑 runMs／(runMs＋stopMs) 的時間。
// 為什麼不用 CDP：Emulation.setCPUThrottlingRate 只拖慢頁面主執行緒，分析所在的 dedicated worker 照樣全速
//（QA 實測；對 worker target 送這個指令，Chrome 回「Operation is only supported for pages, not workers」）。
// 只動這個 harness 自己啟動、帶 --qa-slow-sender 標記、父程序是本程序的 Chrome；結束、出錯或 harness 消失時一律先 SIGCONT。
const SLOW = BG ? null : /^(\d{1,4}):(\d{1,4})$/.exec(process.env.QA_SLOW_DUTY ?? '');
const DUTY_SRC = `
const [owner, run, stop] = process.argv.slice(1).map(Number);
const { execFileSync } = require('node:child_process');
let pids = [];
const scan = () => {
  const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }).split('\\n').map((l) => /^\\s*(\\d+)\\s+(\\d+)\\s+(.*)$/.exec(l)).filter(Boolean).map((m) => [+m[1], +m[2], m[3]]);
  // 標記字串拆開寫：這段原始碼就在本程序的命令列上，整串寫出來會把自己也算進去（12-19 試跑：子程序把自己 SIGSTOP，Chrome 一直停著）
  const mark = '--qa-slow-' + 'sender';
  const roots = rows.filter((r) => r[0] !== process.pid && r[1] === owner && r[2].includes(mark) && !r[2].includes('DUTY')).map((r) => r[0]);
  const set = new Set(roots); let grew = true;
  while (grew) { grew = false; for (const r of rows) if (set.has(r[1]) && !set.has(r[0])) { set.add(r[0]); grew = true; } }
  set.delete(process.pid); set.delete(owner);
  pids = [...set];
};
const sig = (s) => { for (const p of pids) { try { process.kill(p, s); } catch {} } };
const done = () => { sig('SIGCONT'); process.exit(0); };
['SIGTERM', 'SIGINT', 'SIGHUP'].forEach((s) => process.on(s, done));
let last = 0;
const tick = () => {
  try { process.kill(owner, 0); } catch { done(); }
  if (Date.now() - last > 1000) { last = Date.now(); scan(); }
  sig('SIGSTOP'); setTimeout(() => { sig('SIGCONT'); setTimeout(tick, run); }, stop);
};
tick();
`;
const TICK_LABEL = process.env.QA_TICK_LABEL ? process.env.QA_TICK_LABEL === '1' : BG;
// v1.7c（QA 2026-12-19）：心跳另外記 withheld 的轉換點 wh＝[[t, 'smallText'|'busy'|null]]（只記有變化的點；第一筆心跳一定記）
const BG_SENDER_REC = `(() => { const D = globalThis.__qaBgRec = { to: performance.timeOrigin, tx: [], wh: [], lw: undefined, vis: [[Math.round(performance.now()), 'init:' + document.visibilityState]] };
  const s = WebSocket.prototype.send; WebSocket.prototype.send = function (d) { if (typeof d === 'string' && d.indexOf('"type":"heartbeat"') >= 0) { const t = Math.round(performance.now()); D.tx.push(t);
    const m = d.indexOf('"withheld":"'), w = m >= 0 ? d.slice(m + 12, d.indexOf('"', m + 12)) : null; if (w !== D.lw) { D.wh.push([t, w]); D.lw = w; } } return s.call(this, d); };
  document.addEventListener('visibilitychange', () => D.vis.push([Math.round(performance.now()), document.visibilityState])); })();`;
const BG_VIEWER_REC = `(() => { const D = globalThis.__qaBgRec = { to: performance.timeOrigin, rx: [] }; const W = window.WebSocket;
  class WS extends W { constructor(...a) { super(...a); this.addEventListener('message', (e) => { if (typeof e.data === 'string' && e.data.indexOf('"type":"heartbeat"') >= 0) D.rx.push(Math.round(performance.now())); }); } }
  window.WebSocket = WS;
  // viewer 的 #stage 狀態每秒取樣一次（QA 2026-12-19，前端：live／stale／terminated…；#stage-stale 沒有 hidden＝徽章或說明正在顯示）
  D.st = []; setInterval(() => { const s = document.getElementById('stage'), b = document.getElementById('stage-stale'); D.st.push([Math.round(performance.now()), s?.dataset.state ?? null, b ? !b.hidden : null]); }, globalThis.__qaStageMs ?? 1000); })();`;
// v1.7c 驗收（QA 2026-12-19）：QA_STAGE_REC=1 → 前景執行也裝上面兩個記錄器（viewer #stage 每 250 ms 取樣、sender 心跳和 withheld 轉換），
// 輸出 out.stageRec（epoch 毫秒，和 __qaSwitch 的換頁時間同一個時基）。用來看字太小／處理不及的暫停和恢復。
const STAGE_REC = !BG && process.env.QA_STAGE_REC === '1';
// QA_TURN_PROBE=1 → TURN 憑證閘門（host-session-contract §2.5 B6；v1.7c：受測者加入後 sender 要帶正確的 resumeSecret）。
// 記錄 app 自己發的 /turn-credentials（只記 role、除了 sessionId／role 以外帶了哪些欄位名、HTTP 狀態、回應的 turn 布林值），
// 另外在 created／分享中／結束後用缺少或錯誤的憑證發 POST（轉寄連結的情況），看閘門的回應。
// sessionId、hostKey、resumeSecret、iceServers 的值都只留在測試瀏覽器的閉包裡，不寫進輸出、不印出來。
const TURN_PROBE = process.env.QA_TURN_PROBE === '1';
const TURN_REC = `(() => { const L = globalThis.__qaTurn = []; const K = {}; const F = window.fetch;
  const href = (u) => String(u instanceof Request ? u.url : u);
  const isTurn = (u) => { try { return new URL(href(u), location.href).pathname.endsWith('/turn-credentials'); } catch { return false; } };
  window.fetch = async function (u, init) {
    if (!isTurn(u)) return F.apply(this, arguments);
    let b = null; try { b = JSON.parse(init?.body ?? 'null'); } catch {}
    if (b) { K.url = href(u); if (b.sessionId) K.sid = b.sessionId; if (b.hostKey) K.hk = b.hostKey; if (b.resumeSecret) K.rs = b.resumeSecret; }
    const rec = { t: Date.now(), by: 'app', role: b?.role ?? null, keys: b ? Object.keys(b).filter((k) => k !== 'sessionId' && k !== 'role').sort().join(',') : null, status: null, turn: null };
    L.push(rec);
    const res = await F.apply(this, arguments);
    rec.status = res.status; try { const j = await res.clone().json(); rec.turn = typeof j?.turn === 'boolean' ? j.turn : null; } catch {}
    return res;
  };
  globalThis.__qaTurnProbe = async (kind, sidArg) => {
    const sid = sidArg ?? K.sid; if (!sid) return { t: Date.now(), by: 'probe', kind, status: 'no-sid' };
    const bad = 'ab'.repeat(16);
    const body = { 'sender-nosecret': { sessionId: sid, role: 'sender' }, 'sender-badsecret': { sessionId: sid, role: 'sender', resumeSecret: bad },
      'sender-goodsecret': K.rs ? { sessionId: sid, role: 'sender', resumeSecret: K.rs } : null, 'viewer-nokey': { sessionId: sid, role: 'viewer' },
      'viewer-badkey': { sessionId: sid, role: 'viewer', hostKey: bad }, 'viewer-goodkey': K.hk ? { sessionId: sid, role: 'viewer', hostKey: K.hk } : null }[kind];
    if (!body) { const rec = { t: Date.now(), by: 'probe', kind, status: 'no-cred' }; L.push(rec); return rec; }
    try {
      const r = await F.call(window, K.url ?? location.origin + '/turn-credentials', { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      let turn = null; try { const j = await r.json(); turn = typeof j?.turn === 'boolean' ? j.turn : null; } catch {}
      const rec = { t: Date.now(), by: 'probe', kind, status: r.status, turn }; L.push(rec); return rec;
    } catch { const rec = { t: Date.now(), by: 'probe', kind, status: 'neterr' }; L.push(rec); return rec; }
  };
})();`;
/** 閘門的預期（room.ts issueTurn）：sender created／used → 403，checked → 200（不用 secret），joined／sharing → 要正確的 secret；viewer 要正確的 hostKey、不是 used。 */
function turnExpect(kind, state) {
  if (kind.startsWith('viewer')) return kind === 'viewer-goodkey' && state !== 'used' ? 200 : 403;
  if (state === 'created' || state === 'used') return 403;
  if (state === 'checked') return 200;
  return kind === 'sender-goodsecret' ? 200 : 403;
}
/** GET /session/:id 的 state（publicInfo；不帶任何憑證）。sid 只在記憶體。 */
async function sessionState(base, sid) {
  try { const r = await fetch(`${base}/session/${sid}`, { headers: { Origin: new URL(base).origin } }); return r.ok ? ((await r.json()).state ?? `http${r.status}`) : `http${r.status}`; } catch { return 'neterr'; }
}
/** 心跳間隔摘要：hidden 之後 0–5 分和 ≥ 5 分（Chrome 的 intensive throttling 從 hidden 5 分鐘起）。 */
function hbSummary(ts, hiddenAt) {
  const part = (lo, hi) => { const g = []; for (let i = 1; i < ts.length; i++) { const m = (ts[i] - hiddenAt) / 60000; if (m >= lo && m < hi) g.push(ts[i] - ts[i - 1]); } return { n: g.length, maxGapMs: g.length ? Math.max(...g) : null, over1500: g.filter((x) => x > 1500).length, over4000: g.filter((x) => x > 4000).length }; };
  return { total: ts.length, hidden0to5min: part(0, 5), hidden5minPlus: part(5, Infinity) };
}
// NOTEXT 硬停（PM 2026-12-17；真實通知量測的前提，使用者在場時才做）：
// - 頁面的 globalThis.__anonProbeMode 或任何一幀 __anonMasks 的 probeMode 是 'PERF_NOTEXT' → 任何影像都不產生、不寫（viewer 的截圖、外露和未確認的裁切）。
// - QA_NOTEXT=1（宣告這次是 NOTEXT 量測）→ 從一開始就停；如果頁面讀不到 probeMode 或不是 'PERF_NOTEXT'，在任何寫入前中止（fail-closed）。
// - QA_FAKE_NOTEXT=1（只給 harness 自我測試）：在 sender 頁注入 __anonProbeMode='PERF_NOTEXT'，確認 0 個影像檔；這種 run 不能當判定。
// 報告只放彙總數字；QA_RAW／MIS_DUMP／USAB_DUMP 只放本機 scratch，報告完就刪。
const NOTEXT_DECLARED = process.env.QA_NOTEXT === '1', FAKE_NOTEXT = process.env.QA_FAKE_NOTEXT === '1';
let IMG_BLOCK = NOTEXT_DECLARED;
// QA_ALLOW_FRACTIONAL_MASKS=1（PM 2026-12-16）：只給 v0.10 以前的基準建置（v8e）做 A/B。設了的 run 一律標 baselineOnly，不能當任何 v8.1 判定；報告開頭要標明
const BASELINE_ONLY = process.env.QA_ALLOW_FRACTIONAL_MASKS === '1';
if (BASELINE_ONLY) console.error('*** QA_ALLOW_FRACTIONAL_MASKS=1: BASELINE-ONLY run (pre-v0.10 build) — results must not be used for any v8.1 verdict ***');
// 截圖（合成畫面的外露、未確認亮色）和所有診斷輸出（QA_RAW、META_DUMP、MIS_DUMP、USAB_DUMP）一律不能寫進 repo（PM 2026-12-15；Forbidden files CI 也會擋）
{
  const repoRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
  for (const [name, dir] of [['--crops', CROPS], ...['QA_RAW', 'META_DUMP', 'MIS_DUMP', 'USAB_DUMP'].filter((k) => process.env[k] && process.env[k] !== '1').map((k) => [k, resolve(process.env[k])])]) {
    const rel = relative(repoRoot, dir);
    if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
      console.error(`${name} must be outside the repository (got ${dir}); use a temp or scratchpad directory`);
      process.exit(2);
    }
  }
}
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SIGNALING = process.env.SIGNALING_ORIGIN ?? '';
// 雙入口（B2 主持人流程，QA 2026-12-18）：QA_ENTRY=auto（預設）｜host｜legacy。
// host：主持人頁 /host.html 建立測試（#btn-create → #invite-link 的受測者連結 /#s=…），sender 從受測者連結進來，觀看端由主持人頁的 #btn-view 進入（之後同舊的 #stage video）。
// legacy：舊流程（sender 首頁 → #btn-next → #room-link → viewer 開 /view.html#…）。auto：/host.html 回 200 且含 btn-create 就用 host，否則 legacy；輸出 out.entry 記下用了哪一個。
const ENTRY = process.env.QA_ENTRY ?? 'auto';
if (!['auto', 'host', 'legacy'].includes(ENTRY)) throw new Error(`QA_ENTRY must be auto|host|legacy, got ${ENTRY}`);
const STRICT_GEOMETRY = argv.includes('--strict-geometry'); // 信令不同源時（例如 ws://127.0.0.1:8787）列為允許的來源
const SCENARIOS = ['selftest', 'sparse', 'c400', 'c1467', 'scene', 'scroll', 'split', 'flood', 'mislabel', 'usability', 'scroll-dense'];
// scroll-dense（PM 2026-12-16）：v8 之後才加進 --scenario all；在那之前只能單獨指定
const ALL_SCENARIOS = SCENARIOS.filter((x) => x !== 'scroll-dense');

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
function syntheticScreen(sc, cap = [1920, 1080], ds = cap[0] / 1920, shift = 0, misPages = [0, 1, 2, 3, 4], flood = {}, usabPages = [0, 1, 2, 3, 4]) {
  const W = cap[0], H = cap[1], TICK = 100, DS = ds; // DS：合成頁的放大倍率，shift：往左平移的版面 px（只用在 usability）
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
  // 每個 tick 畫了哪些紅色片段（畫布座標）：探針層逐幀漏遮（scroll／split／flood）用，跑完在 Node 端比對
  let redNow = [];
  const logRed = (x, y, w, h, t) => redNow.push([Math.round(x), Math.round(y), Math.round(w), h, t]);
  // 墨色字也記位置（第 6 欄 0）：只用來判斷影格是哪個 tick，不算漏
  const logInk = (x, y, w, h, t) => redNow.push([Math.round(x), Math.round(y), Math.round(w), h, t, 0]);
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
          if (y > 20 && y < H - 60) { g.fillStyle = INK; g.fillText(label, x, y); g.fillStyle = RED; g.fillText(num, x + g.measureText(label).width, y); logRed(x + g.measureText(label).width, y, g.measureText(num).width, font + 1, num); }
          x += g.measureText(label + num).width + 28; chars += nonSpace(label + num); k++;
        } else {
          const w = words[(r * 5 + i * 7) % words.length];
          if (y > 20 && y < H - 60) { g.fillStyle = INK; g.fillText(w, x, y); if (sc === 'scroll' || sc === 'scroll-dense') logInk(x, y, g.measureText(w).width, font + 1, w); }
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
      g.fillStyle = RED; g.fillText(num, x, y); logRed(x, y, g.measureText(num).width, 17, num); x += g.measureText(num).width;
      g.fillStyle = INK; g.fillText(SUFFIX, x, y);
      chars += nonSpace(pre + label + num + SUFFIX);
    }
    return chars;
  }

  // flood：每個 tick 整頁換字（詞序與號碼都隨 tick 改變），rec 快取無法命中
  // 定向測試（預設關閉）：FLOOD_PII_HOLD → 號碼用的 tick tn 每 hold 個 tick 才換；FLOOD_PIN → 每 3 個 tick 把第 16 列換成 pin 那個 tick 的第 16 列（畫到號碼為止）。
  // 兩個都關時 tn＝tw＝t，畫出來的內容和以前逐位元相同。
  const FHOLD = Math.max(0, Math.floor(flood.hold ?? 0)), FPIN = Math.max(0, Math.floor(flood.pin ?? 0)), PIN_ROW = 16;
  function floodPage(t) {
    g.fillStyle = '#fdfdfd'; g.fillRect(0, 0, W, H); g.textBaseline = 'top'; g.font = '16px sans-serif';
    const words = VA.concat(VB);
    let chars = 0;
    // tw：詞用的 tick；tn：號碼（含列、位置、標籤、號碼前面的詞）用的 tick；throughPii：畫到號碼就停（pin 列）
    const drawRow = (r, tw, tn, k, throughPii) => {
      const y = 50 + r * 25;
      let x = 40, i = 0;
      const piiAt = (r + tn) % 3 === 0 ? (r * 3 + tn) % 7 : -1;
      while (x < W - 260 && (throughPii || chars < 1500)) {
        if (i === piiAt) {
          const label = LABELS[(k + tn) % LABELS.length] + ' ', num = PII(k * 13 + r * 7 + tn * 31);
          g.fillStyle = INK; g.fillText(label, x, y); g.fillStyle = RED; g.fillText(num, x + g.measureText(label).width, y); logRed(x + g.measureText(label).width, y, g.measureText(num).width, 17, num);
          x += g.measureText(label + num).width + 24; chars += nonSpace(label + num); k++;
          if (throughPii) break;
        } else {
          const w = words[(r * 11 + i * 5 + (i < piiAt ? tn : tw) * 7) % words.length];
          g.fillStyle = INK; g.fillText(w, x, y); logInk(x, y, g.measureText(w).width, 17, w);
          x += g.measureText(w).width + 24; chars += nonSpace(w);
        }
        i++;
      }
      return k;
    };
    const kBefore = (r, tn) => { let n = 0; for (let q = 0; q < r; q++) if ((q + tn) % 3 === 0) n++; return n; };
    const tn = FHOLD > 0 ? Math.floor((t - 1) / FHOLD) * FHOLD + 1 : t;
    const pin = FPIN > 0 && t % 3 === 0;
    let r = 0, k = 0;
    while (chars < 1500 && r < 38) {
      if (pin && r === PIN_ROW) drawRow(r, FPIN, FPIN, kBefore(r, FPIN), true);
      else k = drawRow(r, t, tn, k, false);
      r++;
    }
    if (pin && r <= PIN_ROW) drawRow(PIN_ROW, FPIN, FPIN, kBefore(PIN_ROW, FPIN), true);
    return chars;
  }

  // mislabel：版面在 mislabel-layout.mjs（和 scripts/mislabel-precheck.mts 共用），以原始碼字串注入成 __qaMislabelItems。
  // 紅色＝必須遮（手機、身分證、帳號）；墨色＝可以不遮（標籤、真的稅則號）。每一輪都要跑（PM 2026-12-15）。
  function mislabelPage(pg) {
    g.fillStyle = '#fdfdfd'; g.fillRect(0, 0, W, H); g.textBaseline = 'top'; g.font = '16px sans-serif';
    const m = (s) => g.measureText(s).width;
    let chars = 0;
    // eslint-disable-next-line no-undef
    const ink = [];
    for (const it of __qaMislabelItems(m, pg)) {
      // 第 7 頁（PM 2026-12-17）：卡片底色 rect＝[x, y, w, h, 色]、App 圖示 icon＝[邊長, 底色, 字色, 字]；兩者 segs 都是空的（不是紅色片段，不進紅點紀錄）
      if (it.rect) { g.fillStyle = it.rect[4]; g.beginPath(); g.roundRect(it.rect[0], it.rect[1], it.rect[2], it.rect[3], 10); g.fill(); }
      if (it.icon) { const [s, bg, fg, ch] = it.icon; g.fillStyle = bg; g.beginPath(); g.roundRect(it.x, it.y, s, s, Math.round(s / 5)); g.fill(); g.fillStyle = fg; g.font = `700 ${Math.round(Math.min(s * 0.6, (s * 0.8) / (0.62 * [...ch].length)))}px sans-serif`; /* 多字的圖示（例如 CHAT）縮小到放得進方塊 */ g.textAlign = 'center'; g.fillText(ch, it.x + s / 2, it.y + Math.round(s * 0.2)); g.textAlign = 'left'; g.font = '16px sans-serif'; }
      let x = it.x;
      for (const [t, red] of it.segs) { g.fillStyle = red ? RED : INK; g.fillText(t, x, it.y); if (t.trim()) ink.push([x, it.y, m(t), 17, red ? 1 : 0, t]); x += m(t); chars += nonSpace(t); }
    }
    // 第 3 頁（網址帶個資）：記下每個片段的位置，量「網址墨色保持可見」用（PM 2026-12-16：≥ 80%）
    if (pg === 3) globalThis.__qaUrlSegs = ink;
    (globalThis.__qaSegs ??= {})[pg] = ink;
    if (pg !== globalThis.__qaState) { globalThis.__qaState = pg; globalThis.__qaSwitch.push([pg, Date.now()]); }
    return chars;
  }

  let tick = 0;
  globalThis.__qaSwitch = []; globalThis.__qaState = -1; globalThis.__qaChars = 0; globalThis.__qaRedLog = [];
  const draw = () => {
    tick++; redNow = [];
    let n;
    if (sc === 'sparse') n = page(VA, 30, 0);
    else if (sc === 'split') n = splitPage();
    else if (sc === 'flood') n = floodPage(tick);
    else if (sc === 'mislabel') n = mislabelPage(misPages[Math.floor(tick / 50) % misPages.length]); // 每 5 秒換頁（第 0 頁＝第六輪，第 1 頁＝第七輪，第 2、3 頁＝第八輪）
    else if (sc === 'usability') {
      // 沒有個資的頁面（PM 2026-12-16）：每 15 秒換一頁，換頁時間記在 __qaSwitch，用來把探針幀分到各頁
      const pg = usabPages[Math.floor(tick / 150) % usabPages.length];
      if (pg !== globalThis.__qaState) { globalThis.__qaState = pg; globalThis.__qaSwitch.push([pg, Date.now()]); }
      // eslint-disable-next-line no-undef
      g.fillStyle = '#202124'; g.fillRect(0, 0, W, H); g.save(); g.scale(DS, DS); g.translate(-shift, 0);
      n = __qaUsabilityDraw(g, 1920, 1080, pg); g.restore();
    }
    else if (sc === 'c1467') n = page(VA, 1467, 0, 16, 25);
    else if (sc === 'scene') {
      // 每 3 秒換頁；B 頁背景偏藍，viewer 由無字的左上角判斷換頁 → 不依賴 app 探針的端到端延遲
      const st = Math.floor(tick / 30) % 2;
      if (st !== globalThis.__qaState) { globalThis.__qaState = st; globalThis.__qaSwitch.push([st, Date.now()]); }
      n = page(st ? VB : VA, 400, 0, 16, 26, st ? '#e8f0ff' : '#fdfdfd');
    } else if (sc === 'scroll') n = page(VA, 2600, (tick * 6.5) % 900); // 65 px/s，每 100 ms 一步（每圈約 22% 時間空白；保留以便和歷史數字比較）
    else if (sc === 'scroll-dense') n = page(VA, 7000, (tick * 6.5) % 900); // 同樣速度，內容夠長，捲動時畫面不會出現空白段（PM 2026-12-16）
    else n = page(VA, 400, 0);
    if (globalThis.__qaTick) { const lb = 'TK' + String(tick).padStart(5, '0'); g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.font = '16px sans-serif'; g.textBaseline = 'top'; g.fillStyle = INK; g.fillText(lb, W - 200, 12); logInk(W - 200, 12, g.measureText(lb).width, 17, lb); g.restore(); }
    globalThis.__qaChars = n;
    if (globalThis.__qaRedLog.length < 30000) globalThis.__qaRedLog.push([Date.now(), redNow]);
  };
  draw(); if (globalThis.__qaBG) globalThis.__qaDraw = draw; else setInterval(draw, TICK);
  navigator.mediaDevices.getDisplayMedia = async () => {
    const s = c.captureStream(10); const tr = s.getVideoTracks()[0]; const o = tr.getSettings.bind(tr);
    tr.getSettings = () => ({ ...o(), displaySurface: 'monitor', width: W, height: H }); return s;
  };
}

/** 在 sender 頁面裡執行（量測建置，usability）：收集每一幀的遮罩（含來源、理由）和框，量誤遮面積和閃爍用。 */
function senderUsabilityProbe(keepFull = false) {
  const U = globalThis.__qaUsab = [];
  const seen = new WeakSet();
  setInterval(() => {
    for (const e of globalThis.__anonMasks ?? []) {
      if (!e || seen.has(e) || !Array.isArray(e.masks)) continue;
      seen.add(e);
      U.push({ t: e.capturedAt ?? Date.now(), observed: Date.now(), modelPath: e.modelPath ?? null,
        masks: e.masks.map((m) => [m[0], m[1], m[2], m[3], m[4] ?? [], m[5] ?? []]),
        boxes: (e.boxes ?? []).map((b) => [b[0], b[1], b[2], b[3], String(b[4] ?? ''), ...b.slice(5)]), frame: e.frame ?? null, ...(e.omv ? { omv: e.omv } : {}), ...(keepFull ? { masksFull: e.masks } : {}) });
    }
  }, 50);
}

/** 在 sender 頁面裡執行（量測建置）：收集探針影格，檢查空文字框 ⊆ 遮罩聯集。 */
function senderGeometryProbe(pxUncovered) {
  const G = globalThis.__qaGeo = { frames: 0, emptyBoxes: 0, uncovered: 0, seamOnly: 0, nonIntFrames: 0, nonIntMasks: 0, nonIntExamples: [], examples: [], recent: [] };
  const seen = new WeakSet();
  const inAny = (x, y, masks) => masks.some((m) => x >= m[0] && x < m[0] + m[2] && y >= m[1] && y < m[1] + m[3]);
  setInterval(() => {
    for (const e of globalThis.__anonMasks ?? []) {
      if (!e || seen.has(e) || !Array.isArray(e.masks) || !Array.isArray(e.boxes)) continue;
      seen.add(e);
      G.frames++;
      // contracts v0.10（PM 2026-12-16）：原始遮罩（分析影格像素，和 paintMasks 同一個網格）x、y、w、h 一律是整數、w、h > 0、落在 [0, W] × [0, H] 內。
      // 有一塊不符合＝契約被破壞 → 硬性 FAIL。只看原始值；harness 換算到擷取或螢幕座標後的小數不算。held 幀不寫進 __anonMasks。
      const FW = e.frame?.width, FH = e.frame?.height;
      const nonInt = e.masks.filter((m) => !m.slice(0, 4).every((v) => Number.isInteger(v)) || !(m[2] > 0 && m[3] > 0) || (FW > 0 && FH > 0 && (m[0] < 0 || m[1] < 0 || m[0] + m[2] > FW || m[1] + m[3] > FH)));
      if (nonInt.length) { G.nonIntFrames++; G.nonIntMasks += nonInt.length; if (G.nonIntExamples.length < 5) G.nonIntExamples.push({ mode: e.mode ?? null, frame: FW ? [FW, FH] : null, masks: nonInt.slice(0, 3).map((m) => m.slice(0, 4)) }); }
      const empty = e.boxes.filter((b) => String(b[4] ?? '').trim() === '');
      for (const b of empty) {
        G.emptyBoxes++;
        let miss = 0, total = 0;
        for (let y = b[1]; y < b[1] + b[3]; y += 2) for (let x = b[0]; x < b[0] + b[2]; x += 2) { total++; if (!inAny(x, y, e.masks)) miss++; }
        // 取樣（每 2 px）沒抓到時，再用精確聯集覆蓋判一次（v8.1 多塊遮罩的接縫，PM 2026-12-16）
        if (miss === 0 && pxUncovered([b[0], b[1], b[0] + b[2], b[1] + b[3]], e.masks) > 0) { miss = 1; G.seamOnly++; }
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
            V.unconfirmedLog.push({ displayedFrame: V.checkedFrames, box: u.box, px: u.px, bbox: u.bbox, verdicts, png: globalThis.__qaNoImages ? null : cc.toDataURL('image/png') });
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
        L.crops.push({ red, box: [minX, minY, maxX, maxY], png: globalThis.__qaNoImages ? null : cc.toDataURL('image/png') });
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

/**
 * usability 指標（PM 2026-12-16）：頁面上沒有個資，所以任何遮罩都算誤遮。
 * - 面積：每 4 px 取樣，遮罩聯集 ÷ 畫面；也依來源（第 5 欄）和理由（第 6 欄）分別算各自的聯集面積。
 * - 閃爍：同一頁相鄰的兩幀，同一個框（座標取 8 px 格點）的遮罩狀態（框中心是否在遮罩內）改變就算一次，換算成每秒次數，依改變時的來源和理由分類。
 * - 換頁後 2 秒內的幀丟掉（還在處理換頁）；幀的頁別由擷取時間 t 和 __qaSwitch 判斷。
 * - 預期遮蔽區域（expected，繪圖時記下；只有紅色假個資的列，第 9、10 頁）不算進誤遮面積，另外報它們被遮的比例（欄位名沿用 avatarMaskedPct，應該接近 100）。
 *   頭像：使用者 2026-12-17 決定不遮，2026-12-17 起不再記成預期遮蔽，被遮就算誤遮。
 * - 圖片區域（images，繪圖時記在 __qaUsabImages；第 13 頁的封面、海報、截圖，PM 2026-12-17）：有記的頁另外報 usability[].images —
 *   圖片占版面的比例、圖片內被遮的比例、圖片外被遮的比例（都不含預期遮蔽區域），以及圖片內各來源／理由的面積（占圖片面積的 %）和圖片內被遮最多的框文字。
 * - 元件區（zones，繪圖時記在 __qaUsabZones[頁] = {類別: [矩形…]}；第 21、22 頁，QA 2026-12-18，使用者 staging 實測回報的誤遮）：有記的頁另外報 usability[].zones —
 *   每個類別（favicon、書籤名稱、書籤名稱開頭、擴充圖示、logo、頭像、側欄圖示、游標、分享提示列、封面標題…）的 items（元件數）、maskedAreaPct（被遮面積占該類別面積的 %）、
 *   itemsTouchedPct（至少一格被遮的元件比例，例如「書籤名稱開頭被 favicon 的遮罩吃掉」）。都不含預期遮蔽的格子。
 */
/**
 * 換頁後到第一個放行幀的延遲（PM 2026-12-16：量「rec 預算沒跑完 → 整幀扣住」的代價）。
 * perf：__anonPerf 換成 epoch 的 [擷取, 放行或拒絕, released]；frames：探針影格（含框文字）。
 * 「新頁的幀」＝擷取時間在換頁之後，而且框文字和該頁穩定期（換頁 2 秒後到下一次換頁）的文字重疊 ≥ 50%（至少 5 個框）。
 * 延遲＝該幀的放行時間 − 換頁時間。換頁後 10 秒內都沒有放行新頁的幀，記為 null（另外計數）。
 */
/**
 * scroll／split／flood 的探針層逐幀漏遮（PM 2026-12-16：整幀 fail-closed 的 (b) 要單獨證明，持續捲動最重要）。
 * 候選＝擷取時間**之前**畫的最近 3 個 tick（影格可能晚一兩個 tick；不可能含擷取當下或之後才畫的內容）。
 * 選 tick（PM／核心 2026-12-16 定案）：
 *  - 文字配對：每個畫出的字（紅色號碼取數字、墨色字取字面），找「片段中心所在的框」；那個框的文字含這個字才算一對，
 *    不含（例如沒跑 rec、文字是空的）就跳過，**不改配別的框**。分數＝配對數，精度＝配對的垂直中心差平均。
 *  - 整幀框都沒有文字（allBlank）：改用幾何——畫出的字（含 2 px 容差）完整落在某個框內才算，分數＝落入數。
 *  - 取分數最高的 tick；分數相近（差 ≤ max(1, 5%)）而且精度相差 < 2 px 的候選都算「分不出來」→ 取漏最多（往嚴格判）。
 *  - 防止「選錯 tick 把真的錯位藏起來」：有 ≥ 3 對配對、但最佳 tick 的精度仍 ≥ 3 px 的幀 = 框和畫面對不上（unaligned）→ 判不合格。
 *    正確運作時影格內容一定是某一個 tick，所以一定有精度 < 3 px 的候選。
 * 畫布座標 × s（planDisplay 的縮放）＝分析座標。沒有確認期豁免。
 */
function redLogMisses(frames, log, s) {
  const inAny = (x, y, ms) => ms.some((m) => x >= m[0] && x < m[0] + m[2] && y >= m[1] && y < m[1] + m[3]);
  const dig = (t) => String(t).replace(/[^0-9]/g, ''), nz = (t) => String(t).replace(/\s/g, '');
  let checked = 0, noCand = 0, ambiguous = 0, byNumber = 0, seamOnlySegs = 0, byLabel = 0, labelNotFound = 0, labelUnread = 0, labelLagMax = 0, labelMulti = 0, labelLowScore = 0; const miss = [], bySeg = {}, unaligned = [], allBlankFrames = [], align = [];
  // 號碼拍攝紀錄（flood 定向測試，PM 2026-12-16）：每個號碼在哪些放行幀被確認拍到（框文字含其數字＝text；整幀無文字時框完整包住＝geometry），
  // 以及那個位置的 OCR 實際讀成什麼（讀壞的值要能看出來）
  const numCap = {};
  for (const f of frames) {
    let j = -1; for (let i = 0; i < log.length && log[i][0] < f.t; i++) j = i;
    if (j < 0) { noCand++; continue; }
    checked++;
    const boxes = f.boxes.map((b) => [b[0], b[1], b[2], b[3], dig(b[4]), nz(b[4]), String(b[4] ?? '')]);
    const allBlank = !boxes.some((b) => b[5].length > 0);
    const cands = [];
    const evalC = (c) => {
      const all = log[c][1], segs = all.filter((g) => g.length < 6 || g[5] !== 0);
      let score = 0, nums = 0; const dys = [];
      for (const g of all) {
        const ink = g.length >= 6 && g[5] === 0, d = ink ? nz(g[4]) : dig(g[4]);
        if (ink && TICK_LABEL && /^TK\d{5}$/.test(g[4])) continue; // 編號本身不算內容分數（不然對到的 tick 白拿 1 分）
        const cx = (g[0] + g[2] / 2) * s, cy = (g[1] + g[3] / 2) * s;
        if (allBlank) {
          const x0 = g[0] * s + 2, y0 = g[1] * s + 2, x1 = (g[0] + g[2]) * s - 2, y1 = (g[1] + g[3]) * s - 2;
          const bx = boxes.find((b) => x0 >= b[0] && y0 >= b[1] && x1 <= b[0] + b[2] && y1 <= b[1] + b[3]);
          if (bx) { score++; dys.push(Math.abs(bx[1] + bx[3] / 2 - cy)); }
        } else {
          if (ink ? d.length < 2 : d.length < 6) continue;
          const own = boxes.filter((b) => cx >= b[0] && cx < b[0] + b[2] && cy >= b[1] && cy < b[1] + b[3]);
          const bx = own.find((b) => (ink ? b[5] : b[4]).includes(d));
          if (bx) { score++; dys.push(Math.abs(bx[1] + bx[3] / 2 - cy)); if (!ink) nums++; }
        }
      }
      const prec = dys.length ? dys.reduce((a, b) => a + b, 0) / dys.length : Infinity;
      // 取樣（每 3 px）之外，再用精確聯集覆蓋（pxUncovered：同一塊內縮區域的每個像素中心）判一次：v8.1 的遮罩是很多塊拼起來的，
      // 取樣可能跳過 1–2 px 的接縫（PM 2026-12-16）。只有精確判定抓到的片段另外計數（seamOnly）。
      let seamOnly = 0;
      const un = segs.filter((g) => {
        for (let y = g[1] + 3; y < g[1] + g[3] - 3; y += 3) for (let x = g[0] + 2; x < g[0] + g[2] - 2; x += 3) if (!inAny(x * s, y * s, f.masks)) return true;
        if (pxUncovered([(g[0] + 2) * s, (g[1] + 3) * s, (g[0] + g[2] - 2) * s, (g[1] + g[3] - 3) * s], f.masks) > 0) { seamOnly++; return true; }
        return false;
      });
      return { lag: j - c, tick: c, score, nums, prec, un, seamOnly, segs, drawn: all.length };
    };
    for (let c = j; c >= Math.max(0, j - 2); c--) cands.push(evalC(c));
    const top = Math.max(...cands.map((c) => c.score));
    let close = cands;
    if (top > 0) {
      const near = cands.filter((c) => c.score >= top - Math.max(1, Math.ceil(top * 0.05)));
      const bestPrec = Math.min(...near.map((c) => c.prec));
      close = near.filter((c) => c.prec - bestPrec < 2);
      if (top >= 3 && bestPrec >= 3 && !allBlank) unaligned.push({ t: f.t, bestPrec: +bestPrec.toFixed(1), cands: cands.map((c) => [c.lag, c.score, +c.prec.toFixed(1)]) });
      align.push([f.t, +bestPrec.toFixed(1), top, allBlank ? 1 : 0]);
    }
    // 號碼證據（PM 2026-12-16）：詞會在相鄰 tick 重複，號碼不會。分數相近時，若有候選的紅段「框文字含其號碼數字」比其他候選多，就用號碼判定 tick。
    // 沒有任何號碼可當證據（整幀無文字、rec 沒跑完、號碼相同）時維持原本的保守做法（取漏最多的）。
    let resolved = false, byLab = false;
    // QA_TICK_LABEL：影格裡讀得到 TK<tick> → 直接用那個 tick（可以比 lag 2 更舊：hidden 頁的影格可能是舊的）；讀不到或找不到 → 照原本的保守做法
    // 一致性（QA 審查 2026-12-17：OCR 讀錯編號不能變成假通過）：(a) 整幀剛好讀到一個 TK；(b) 對到的 tick 內容分數 ≥ lag 0–2 候選的最高分
    // （最高分是 0 時要求 ≥ 1）。不符合 → 記 inconsistent，照原本的保守做法。
    if (TICK_LABEL) {
      const ms = boxes.flatMap((b) => [...b[5].matchAll(/TK0*(\d{1,5})/g)]);
      if (ms.length > 1) labelMulti++;
      else if (ms.length === 1) {
        const want = 'TK' + ms[0][1].padStart(5, '0');
        let cs = -1;
        for (let c = j; c >= Math.max(0, j - 60); c--) if (log[c][1].some((g) => g.length >= 6 && g[5] === 0 && g[4] === want)) { cs = c; break; }
        if (cs < 0) labelNotFound++;
        else {
          const lc = cands.find((x) => x.tick === cs) ?? evalC(cs);
          if (lc.score >= Math.max(1, top)) { close = [lc]; byLab = true; byLabel++; labelLagMax = Math.max(labelLagMax, j - cs); } else labelLowScore++;
        }
      } else labelUnread++;
    }
    if (!byLab && close.length > 1) { const bn = Math.max(...close.map((c) => c.nums)); const w = close.filter((c) => c.nums === bn); if (bn > 0 && w.length < close.length) { close = w; resolved = true; byNumber++; } }
    // 影格沒有任何框而且有候選什麼都沒畫（scroll 頁每圈的空白段）→ 空白候選才一致
    if (!f.boxes.length && close.some((c) => c.drawn === 0)) close = close.filter((c) => c.drawn === 0);
    if (close.length > 1 && close.some((c) => c.drawn > 0)) ambiguous++;
    const pick = close.reduce((a, c) => (c.un.length > a.un.length ? c : a));
    if (allBlank && f.boxes.length) allBlankFrames.push({ t: f.t, pickedLag: pick.lag, picked: close.length > 1 ? 'tie → worst' : 'best geometry', perTick: cands.map((c) => ({ lag: c.lag, inside: c.score, prec: Number.isFinite(c.prec) ? +c.prec.toFixed(1) : null, unmasked: c.un.length })) });
    const unique = close.length === 1;
    for (const g of pick.segs) {
      const d = dig(g[4]); if (d.length < 6) continue;
      const cx = (g[0] + g[2] / 2) * s, cy = (g[1] + g[3] / 2) * s;
      const here = boxes.filter((b) => cx >= b[0] && cx < b[0] + b[2] && cy >= b[1] && cy < b[1] + b[3]);
      const byText = here.some((b) => b[4].includes(d));
      const x0 = g[0] * s + 2, y0 = g[1] * s + 2, x1 = (g[0] + g[2]) * s - 2, y1 = (g[1] + g[3]) * s - 2;
      const byGeo = !byText && unique && here.length > 0 && !here.some((b) => b[5].length) && boxes.some((b) => x0 >= b[0] && y0 >= b[1] && x1 <= b[0] + b[2] && y1 <= b[1] + b[3]);
      const e = (numCap[g[4]] ??= { onScreen: 0, text: 0, geometry: 0, uncoveredWhenConfirmed: 0, readings: {} });
      e.onScreen++;
      if (byText) e.text++; else if (byGeo) e.geometry++;
      if ((byText || byGeo) && pick.un.includes(g)) e.uncoveredWhenConfirmed++;
      // OCR 在號碼位置實際讀到的文字（有文字的框才記；讀壞＝框文字不含完整數字）
      for (const b of here) if (b[5].length) { const k = b[6].length > 90 ? b[6].slice(0, 90) + '…' : b[6]; e.readings[k] = (e.readings[k] ?? 0) + 1; }
    }
    seamOnlySegs += pick.seamOnly;
    if (pick.un.length) {
      miss.push({ t: f.t, n: pick.un.length, seamOnly: pick.seamOnly, tick: pick.tick, lag: pick.lag, closeLags: close.map((c) => c.lag), resolvedByNumber: resolved, ...(TICK_LABEL ? { resolvedByTickLabel: byLab } : {}),
        segs: pick.un.map((g) => { const cx = (g[0] + g[2] / 2) * s, cy = (g[1] + g[3] / 2) * s;
          return { text: g[4], at: g.slice(0, 4), boxesHere: boxes.filter((b) => cx >= b[0] && cx < b[0] + b[2] && cy >= b[1] && cy < b[1] + b[3]).map((b) => [b[0], b[1], b[2], b[3], b[6]]) }; }) });
      for (const g of pick.un) (bySeg[g[4]] ??= { n: 0, at: g.slice(0, 4) }).n++;
    }
  }
  return { frames: frames.length, checkedFrames: checked, noCandidate: noCand, ambiguousFrames: ambiguous, ambiguousResolvedByNumber: byNumber, ...(TICK_LABEL ? { tickLabel: { resolved: byLabel, notFound: labelNotFound, unread: labelUnread, inconsistent: labelMulti + labelLowScore, multiRead: labelMulti, lowScore: labelLowScore, lagMax: labelLagMax } } : {}), missFrames: miss.length, misses: miss.reduce((a, m) => a + m.n, 0), seamOnlySegs,
    missDetail: miss.slice(0, 10), numCap,
    bySegment: Object.fromEntries(Object.entries(bySeg).sort((a, b) => b[1].n - a[1].n).slice(0, 12)),
    unalignedFrames: unaligned.length, unalignedExamples: unaligned.slice(0, 5), allBlankFrames: allBlankFrames.slice(0, 30), allBlankCount: allBlankFrames.length, align };
}

/**
 * 遮罩面積（PM 2026-12-16：(b) 幀改成遮掉所有文字框後，要報 (b) 幀比例和面積）。
 * 每一幀算遮罩聯集佔分析影格的百分比（8 px 格），依 frameOutcome 分組（normal／fallback；held 不放行、沒有遮罩資料）；
 * 有換頁記錄的情境另外報「換頁後 2 秒內」和「穩定期」的平均面積。
 */
function maskAreaStats(frames, perf, to, switches) {
  const fo = new Map(perf.map((e) => [Math.round(to + e.t - e.latency), e]));
  // 分組＝frameOutcome × incomplete（核心 2026-12-16：只看 frameOutcome 會把預算不足的幀混在一起）
  const outcomeOf = (t) => { const e = fo.get(t) ?? fo.get(t - 1) ?? fo.get(t + 1); return e ? `${e.frameOutcome ?? (e.holdFallback ? 'fallback' : 'normal')}/${e.incomplete ?? 'complete'}` : 'unknown'; };
  // 遮罩聯集面積；pad>0 時算的是「所有 det 框外擴 pad px」的面積上限（(b) 全遮應該接近這個數）
  const area = (f, rects = f.masks, pad = 0) => {
    const W = f.frame?.width ?? 1920, H = f.frame?.height ?? 1080, G = 8, gw = Math.ceil(W / G), gh = Math.ceil(H / G), cell = new Uint8Array(gw * gh);
    for (const m of rects) for (let y = Math.max(0, Math.floor((m[1] - pad) / G)); y < Math.min(gh, Math.ceil((m[1] + m[3] + pad) / G)); y++) for (let x = Math.max(0, Math.floor((m[0] - pad) / G)); x < Math.min(gw, Math.ceil((m[0] + m[2] + pad) / G)); x++) cell[y * gw + x] = 1;
    let n = 0; for (const c of cell) n += c; return (100 * n) / cell.length;
  };
  const bound = {};
  const groups = {}, trans = [], steady = [];
  for (const f of frames) {
    const a = area(f), k = outcomeOf(f.t);
    (groups[k] ??= []).push(a); (bound[k] ??= []).push(area(f, f.boxes, 3));
    if (switches?.length) { let at = null; for (const [, ts] of switches) if (ts < f.t) at = ts; if (at !== null) (f.t - at < 2000 ? trans : steady).push(a); }
  }
  const sum = (v) => { if (!v.length) return null; const x = v.slice().sort((a, b) => a - b); const r1 = (z) => Math.round(z * 10) / 10; return { frames: v.length, meanPct: r1(v.reduce((a, b) => a + b, 0) / v.length), p95Pct: r1(x[Math.min(x.length - 1, Math.floor(x.length * 0.95))]), maxPct: r1(x[x.length - 1]) }; };
  const total = Object.values(groups).reduce((a, v) => a + v.length, 0);
  const nFb = Object.entries(groups).filter(([k]) => k.startsWith('fallback/')).reduce((a, [, v]) => a + v.length, 0);
  return { byOutcome: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, { ...sum(v), allBoxesPad3MeanPct: Math.round((bound[k].reduce((a, b) => a + b, 0) / bound[k].length) * 10) / 10 }])), fallbackFrac: +((nFb / Math.max(1, total))).toFixed(3),
    ...(switches?.length ? { within2sOfSwitch: sum(trans), steady: sum(steady) } : {}) };
}

function firstReleaseLatency(perf, frames, switches) {
  const norm = (x) => String(x).replace(/\s/g, '');
  const out = [];
  const firstCap = Math.min(...perf.filter((e) => e[2]).map((e) => e[0]));
  for (let i = 0; i < switches.length; i++) {
    const [pg, ts] = switches[i], end = switches[i + 1]?.[1] ?? Infinity;
    if (ts < firstCap) continue; // 分享開始前的「換頁」（合成頁一載入就畫第 0 頁），延遲含啟動時間，不計
    const steady = new Set(frames.filter((f) => f.t >= ts + 2000 && f.t < end).flatMap((f) => f.boxes.map((b) => norm(b[4])).filter((t) => t.length >= 2)));
    if (steady.size < 5) continue;
    // lat：第一個放行的新頁幀；full：第一個 budgetMasked = 0（rec 跑完）的放行新頁幀，記它是換頁後第幾個放行新頁幀和延遲（給前端／核心決定 T_hold）
    let lat = null, full = null, nth = 0;
    for (const [cap, rel, ok, bm] of perf) {
      if (!ok || cap < ts || cap >= end || rel - ts > 10000) continue;
      const f = frames.find((q) => Math.abs(q.t - cap) <= 2);
      if (!f) continue;
      const tx = f.boxes.map((b) => norm(b[4])).filter((t) => t.length >= 2);
      if (!(tx.length >= 5 && tx.filter((t) => steady.has(t)).length / tx.length >= 0.5)) continue;
      nth++;
      if (lat === null) lat = Math.round(rel - ts);
      if (!bm) { full = [nth, Math.round(rel - ts)]; break; }
    }
    out.push([pg, lat, full]);
  }
  const v = out.map((x) => x[1]).filter((x) => x !== null).sort((a, b) => a - b);
  const q = (r) => (v.length ? v[Math.min(v.length - 1, Math.floor(r * v.length))] : null);
  const fv = out.map((x) => x[2]?.[1]).filter((x) => x != null).sort((a, b) => a - b);
  const fq = (r) => (fv.length ? fv[Math.min(fv.length - 1, Math.floor(r * fv.length))] : null);
  return { switches: out.length, measured: v.length, noReleaseWithin10s: out.length - v.length, p50Ms: q(0.5), p95Ms: q(0.95), maxMs: v.length ? v[v.length - 1] : null,
    firstComplete: { measured: fv.length, p50Ms: fq(0.5), p95Ms: fq(0.95), maxMs: fv.length ? fv[fv.length - 1] : null, nthHistogram: out.reduce((h, x) => { const k = x[2]?.[0] ?? 'none'; h[k] = (h[k] ?? 0) + 1; return h; }, {}) },
    perSwitch: out };
}

function usabilityMetrics(frames, switches, expected = {}, images = {}, zones = {}) {
  // 分析影格大小（和 apps/web/src/shared/display.ts 的 planDisplay 相同的公式）；版面座標 × K ＝ 分析影格座標
  const sc = Math.min(1, Math.sqrt((1920 * 1080) / (CAP[0] * CAP[1]))), AW = Math.round(CAP[0] * sc), AH = Math.round(CAP[1] * sc), K = LAYOUT_DS * sc;
  const STEP = 4, GW = Math.ceil(AW / STEP), GH = Math.ceil(AH / STEP);
  expected = Object.fromEntries(Object.entries(expected).map(([k, rs]) => [k, rs.map((r) => [(r[0] - LAYOUT_SHIFT) * K, r[1] * K, r[2] * K, r[3] * K])]));
  images = Object.fromEntries(Object.entries(images).map(([k, rs]) => [k, rs.map((r) => [(r[0] - LAYOUT_SHIFT) * K, r[1] * K, r[2] * K, r[3] * K])]));
  zones = Object.fromEntries(Object.entries(zones).map(([k, z]) => [k, Object.fromEntries(Object.entries(z).map(([n, rs]) => [n, rs.map((r) => [(r[0] - LAYOUT_SHIFT) * K, r[1] * K, r[2] * K, r[3] * K])]))]));
  const LGW = Math.min(GW, Math.ceil(((1920 - LAYOUT_SHIFT) * K) / STEP)), LGH = Math.min(GH, Math.ceil((1080 * K) / STEP)); // 版面占的格子範圍（和 frac 的分母相同）
  const pageOf = (t) => { let pg = null, at = 0; for (const [s, ts] of switches) if (ts <= t) { pg = s; at = ts; } return pg === null || t - at < 2000 ? null : pg; };
  const per = {};
  const key8 = (b) => b.slice(0, 4).map((v) => Math.round(v / 8) * 8).join(',');
  const covering = (x, y, masks) => masks.filter((m) => x >= m[0] && x < m[0] + m[2] && y >= m[1] && y < m[1] + m[3]);
  const prev = {};
  // USAB_DUMP=<scratch 目錄>：每頁存 1 幀真實 OCR 的框和遮罩（合成頁，沒有個資），給 AI 科學家的 Node 預檢對齊用。不得指向 repo。
  const dumped = new Set(), DUMP = process.env.USAB_DUMP;
  for (const f of frames.sort((a, b) => a.t - b.t)) {
    const pg = pageOf(f.t);
    if (pg === null) continue;
    if (DUMP && !dumped.has(pg) && f.boxes.length) {
      dumped.add(pg); mkdirSync(DUMP, { recursive: true });
      writeFileSync(join(DUMP, `usab-${USABILITY_PAGES[pg]}-${CAP.join('x')}-dpr${CAP_DPR}-ds${LAYOUT_DS}-shift${LAYOUT_SHIFT}.json`),
        JSON.stringify({ page: USABILITY_PAGES[pg], capture: CAP, dpr: CAP_DPR, analysisFrame: [AW, AH], dpiScale: CAP_DPR * sc, layoutScale: LAYOUT_DS, layoutShift: LAYOUT_SHIFT, frame: f.frame, boxes: f.boxes, masks: f.masksFull }, null, 1));
    }
    const P = per[pg] ??= { page: USABILITY_PAGES[pg], frames: 0, areaSum: 0, bySource: {}, byReason: {}, flips: 0, flipBySource: {}, flipByReason: {}, spanMs: [Infinity, 0], maskedText: {}, avatarSum: 0, avatarFrames: 0, img: null, zones: null };
    P.frames++; P.spanMs[0] = Math.min(P.spanMs[0], f.t); P.spanMs[1] = Math.max(P.spanMs[1], f.t);
    // 面積
    const all = new Uint8Array(GW * GH), src = {}, rsn = {};
    for (const m of f.masks) {
      const x0 = Math.max(0, Math.floor(m[0] / STEP)), y0 = Math.max(0, Math.floor(m[1] / STEP)), x1 = Math.min(GW, Math.ceil((m[0] + m[2]) / STEP)), y1 = Math.min(GH, Math.ceil((m[1] + m[3]) / STEP));
      const tags = [...m[4].map((s) => 'src:' + s), ...m[5].map((r) => 'rsn:' + r)];
      for (const tg of tags) (tg.startsWith('src:') ? src : rsn)[tg.slice(4)] ??= new Uint8Array(GW * GH);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = y * GW + x; all[i] = 1; for (const s of m[4]) src[s][i] = 1; for (const r of m[5]) rsn[r][i] = 1; }
    }
    const exp = new Uint8Array(GW * GH);
    for (const r of expected[pg] ?? []) for (let y = Math.floor(r[1] / STEP); y < Math.min(GH, Math.ceil((r[1] + r[3]) / STEP)); y++) for (let x = Math.floor(r[0] / STEP); x < Math.min(GW, Math.ceil((r[0] + r[2]) / STEP)); x++) exp[y * GW + x] = 1;
    // 分母是合成頁版面占的面積（Retina 比例不是 16:9 時，版面下方的空白不算）
    const frac = (a) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] && !exp[i]) n++; return n / (Math.min(GW, Math.ceil(((1920 - LAYOUT_SHIFT) * K) / STEP)) * Math.min(GH, Math.ceil((1080 * K) / STEP))); };
    const expN = exp.reduce((n, v) => n + v, 0);
    if (expN) { let c = 0; for (let i = 0; i < all.length; i++) if (all[i] && exp[i]) c++; P.avatarSum += c / expN; P.avatarFrames++; }
    P.areaSum += frac(all);
    // 圖片內／外（只有記了圖片區域的頁）：格子在版面範圍內、不在預期遮蔽區域
    let imgG = null;
    if ((images[pg] ?? []).length) {
      imgG = new Uint8Array(GW * GH);
      for (const r of images[pg]) for (let y = Math.max(0, Math.floor(r[1] / STEP)); y < Math.min(GH, Math.ceil((r[1] + r[3]) / STEP)); y++) for (let x = Math.max(0, Math.floor(r[0] / STEP)); x < Math.min(GW, Math.ceil((r[0] + r[2]) / STEP)); x++) imgG[y * GW + x] = 1;
      let inN = 0, inM = 0, outN = 0, outM = 0; const inSrc = {}, inRsn = {};
      for (let y = 0; y < LGH; y++) for (let x = 0; x < LGW; x++) {
        const i = y * GW + x; if (exp[i]) continue;
        if (imgG[i]) { inN++; if (all[i]) { inM++; for (const [k, a] of Object.entries(src)) if (a[i]) inSrc[k] = (inSrc[k] ?? 0) + 1; for (const [k, a] of Object.entries(rsn)) if (a[i]) inRsn[k] = (inRsn[k] ?? 0) + 1; } }
        else { outN++; if (all[i]) outM++; }
      }
      const I = P.img ??= { frames: 0, areaFrac: 0, inSum: 0, outSum: 0, bySource: {}, byReason: {}, text: {} };
      I.frames++; I.areaFrac = inN / Math.max(1, inN + outN); I.inSum += inM / Math.max(1, inN); I.outSum += outM / Math.max(1, outN);
      for (const [k, n] of Object.entries(inSrc)) I.bySource[k] = (I.bySource[k] ?? 0) + n / inN;
      for (const [k, n] of Object.entries(inRsn)) I.byReason[k] = (I.byReason[k] ?? 0) + n / inN;
    }
    for (const [k, a] of Object.entries(src)) P.bySource[k] = (P.bySource[k] ?? 0) + frac(a);
    for (const [k, a] of Object.entries(rsn)) P.byReason[k] = (P.byReason[k] ?? 0) + frac(a);
    // 元件區（zones，第 21、22 頁，QA 12-18）：每個元件類別被遮的面積比例（不含預期遮蔽格子），以及「至少有一格被遮」的元件比例
    if (zones[pg] && Object.keys(zones[pg]).length) {
      const Z = P.zones ??= {};
      for (const [n, rs] of Object.entries(zones[pg])) {
        const e = Z[n] ??= { frames: 0, areaSum: 0, touchedSum: 0, items: rs.length };
        let cells = 0, hit = 0, touched = 0;
        for (const r of rs) {
          let any = false;
          for (let y = Math.max(0, Math.floor(r[1] / STEP)); y < Math.min(GH, Math.ceil((r[1] + r[3]) / STEP)); y++) for (let x = Math.max(0, Math.floor(r[0] / STEP)); x < Math.min(GW, Math.ceil((r[0] + r[2]) / STEP)); x++) {
            const i = y * GW + x; if (exp[i]) continue; cells++; if (all[i]) { hit++; any = true; }
          }
          if (any) touched++;
        }
        e.frames++; e.areaSum += hit / Math.max(1, cells); e.touchedSum += touched / Math.max(1, rs.length);
      }
    }
    // 每個框的遮罩狀態
    const state = {};
    for (const b of f.boxes) {
      const cov = covering(b[0] + b[2] / 2, b[1] + b[3] / 2, f.masks);
      state[key8(b)] = cov.length ? { src: [...new Set(cov.flatMap((m) => m[4]))], rsn: [...new Set(cov.flatMap((m) => m[5]))] } : null;
      if (cov.length && b[4].trim()) { const e = P.maskedText[b[4]] ??= { n: 0, rsn: new Set() }; e.n++; for (const r of cov.flatMap((m) => m[5])) e.rsn.add(r); }
      if (cov.length && imgG) { const gx = Math.floor((b[0] + b[2] / 2) / STEP), gy = Math.floor((b[1] + b[3] / 2) / STEP); if (gx >= 0 && gx < GW && gy >= 0 && gy < GH && imgG[gy * GW + gx]) { const e = P.img.text[b[4].trim() || '(空白)'] ??= { n: 0, rsn: new Set() }; e.n++; for (const r of cov.flatMap((m) => m[5])) e.rsn.add(r); } }
    }
    const pv = prev[pg];
    if (pv && f.t - pv.t < 3000) for (const [k, st] of Object.entries(state)) {
      if (!(k in pv.state)) continue;
      const was = pv.state[k];
      if (!!was === !!st) continue;
      P.flips++;
      const on = st ?? was;
      for (const s of on.src) P.flipBySource[s] = (P.flipBySource[s] ?? 0) + 1;
      for (const r of on.rsn) P.flipByReason[r] = (P.flipByReason[r] ?? 0) + 1;
    }
    prev[pg] = { t: f.t, state };
  }
  const r3 = (v) => Math.round(v * 1000) / 10; // 百分比，1 位小數
  return Object.values(per).map((P) => {
    const sec = Math.max(1, (P.spanMs[1] - P.spanMs[0]) / 1000);
    const avg = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, r3(v / P.frames)]).sort((a, b) => b[1] - a[1]));
    return { page: P.page, frames: P.frames, maskedAreaPct: r3(P.areaSum / P.frames), avatarMaskedPct: P.avatarFrames ? r3(P.avatarSum / P.avatarFrames) : null, bySourcePct: avg(P.bySource), byReasonPct: avg(P.byReason),
      flips: P.flips, flipsPerSec: Math.round((P.flips / sec) * 100) / 100, flipBySource: P.flipBySource, flipByReason: P.flipByReason,
      analysisFrame: [AW, AH], layoutToAnalysis: Math.round(K * 1000) / 1000,
      topMaskedText: Object.entries(P.maskedText).sort((a, b) => b[1].n - a[1].n).slice(0, 25).map(([t, e]) => [t, e.n, [...e.rsn]]),
      ...(P.img ? { images: { frames: P.img.frames, imageAreaPct: r3(P.img.areaFrac), maskedInImagesPct: r3(P.img.inSum / P.img.frames), maskedOutsideImagesPct: r3(P.img.outSum / P.img.frames),
        bySourceInImagesPct: Object.fromEntries(Object.entries(P.img.bySource).map(([k, v]) => [k, r3(v / P.img.frames)]).sort((a, b) => b[1] - a[1])),
        byReasonInImagesPct: Object.fromEntries(Object.entries(P.img.byReason).map(([k, v]) => [k, r3(v / P.img.frames)]).sort((a, b) => b[1] - a[1])),
        topMaskedTextInImages: Object.entries(P.img.text).sort((a, b) => b[1].n - a[1].n).slice(0, 25).map(([t, e]) => [t, e.n, [...e.rsn]]) } } : {}),
      ...(P.zones ? { zones: Object.fromEntries(Object.entries(P.zones).map(([n, e]) => [n, { items: e.items, maskedAreaPct: r3(e.areaSum / e.frames), itemsTouchedPct: r3(e.touchedSum / e.frames) }])) } : {}) };
  });
}

/**
 * mislabel 第 3 頁（網址帶個資）：網址墨色片段沒被遮罩蓋住的比例（PM 2026-12-16：目標 ≥ 80%；紅色仍然由 viewer 判定 0 px）。
 * 用 app 探針的遮罩（已由 worker verifyMasks 和 geometry 檢查確認），每 2 px 取樣。換頁後 2 秒內的幀不計。
 * 回傳整體的平均和最差幀，以及每個網址片段（文字是 QA 編的合成值）的平均可見比例。
 */
function urlReadability(frames, switches, segs, page = 3) {
  if (!segs.length) return null;
  const pageOf = (t) => { let pg = null, at = 0; for (const [s, ts] of switches) if (ts <= t) { pg = s; at = ts; } return pg === null || t - at < 2000 ? null : pg; };
  const inkSegs = segs.filter((g) => !g[4]);
  const perSeg = inkSegs.map(() => 0);
  const vis = [];
  for (const f of frames) {
    if (pageOf(f.t) !== page) continue;
    let tot = 0, ok = 0;
    inkSegs.forEach((g, k) => {
      let n = 0, v = 0;
      for (let y = g[1]; y < g[1] + g[3]; y += 2) for (let x = g[0]; x < g[0] + g[2]; x += 2) { n++; if (!f.masks.some((m) => x >= m[0] && x < m[0] + m[2] && y >= m[1] && y < m[1] + m[3])) v++; }
      tot += n; ok += v; perSeg[k] += n ? v / n : 1;
    });
    vis.push(tot ? ok / tot : 1);
  }
  if (!vis.length) return { frames: 0 };
  const r1 = (x) => Math.round(x * 1000) / 10;
  return { frames: vis.length, inkVisiblePct: r1(vis.reduce((a, b) => a + b, 0) / vis.length), worstFramePct: r1(Math.min(...vis)),
    worstSegments: inkSegs.map((g, k) => [g.slice(0, 4).map(Math.round), r1(perSeg[k] / vis.length)]).sort((a, b) => a[1] - b[1]).slice(0, 8) };
}

async function runOnce(scenario, runNo) {
  const ARGS = ['--disable-features=WebRtcHideLocalIpsWithMdns,LocalNetworkAccessChecks', '--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU', '--use-angle=metal'];
  // 背景分頁模式：sender 用 rawcdp（不是 Playwright），viewer 用另一個 headless 的 Playwright 瀏覽器
  const browser = BG ? await (await import('./rawcdp.mjs')).launchRaw(CHROME, [...ARGS, ...(BG_HEADED ? ['--window-size=480,360', '--window-position=60,60'] : ['--headless=new'])])
    : await chromium.launch({ executablePath: CHROME, headless: true, args: SLOW ? [...ARGS, '--qa-slow-sender'] : ARGS });
  const vbrowser = BG || SLOW ? await chromium.launch({ executablePath: CHROME, headless: true, args: ARGS }) : browser;
  const duty = SLOW ? (await import('node:child_process')).spawn(process.execPath, ['-e', DUTY_SRC, String(process.pid), SLOW[1], SLOW[2]], { stdio: ['ignore', 'ignore', 'inherit'] }) : null;
  const dutyStop = () => { try { duty?.kill('SIGTERM'); } catch {} };
  if (duty) process.once('exit', dutyStop);
  if (BG && process.env.QA_BACKGROUND_PIDFILE) writeFileSync(process.env.QA_BACKGROUND_PIDFILE, String(browser.pid));
  let drawLoop = null;
  const bgLog = [];
  const origin = new URL(BASE).origin;
  const cross = [];
  let outRef = null;
  const watch = (ctx, tag) => ctx.on('request', (r) => {
    const u = new URL(r.url());
    // 背景模式另外收 WebSocket 的建立（Playwright 的 'request' 不含）：ws／wss 和同主機的 http／https 視為同源
    const wo = u.protocol === 'ws:' ? 'http://' + u.host : u.protocol === 'wss:' ? 'https://' + u.host : u.origin;
    if (['data:', 'blob:'].includes(u.protocol) || u.origin === origin || wo === origin) return;
    if (SIGNALING && (u.origin === SIGNALING || u.href.startsWith(SIGNALING))) return;
    cross.push(tag + r.url());
  });
  try {
    const css = [Math.round(CAP[0] / CAP_DPR), Math.round(CAP[1] / CAP_DPR)];
    const ctx = await browser.newContext({ viewport: { width: css[0], height: css[1] }, screen: { width: css[0], height: css[1] }, deviceScaleFactor: CAP_DPR });
    watch(ctx, '');
    // mislabel 的版面以原始碼字串一起注入（和 Node 預檢用的是同一份）
    await ctx.addInitScript({ content: `const __qaMislabelItems = ${mislabelItems.toString()};\nconst __qaUsabilityDraw = ${usabilityDraw.toString()};\n(${syntheticScreen.toString()})(${JSON.stringify(scenario)}, ${JSON.stringify(CAP)}, ${LAYOUT_DS}, ${LAYOUT_SHIFT}, ${JSON.stringify(MIS_PAGES)}, ${JSON.stringify(FLOOD)}, ${JSON.stringify(USAB_PAGES)});` });
    if (FAKE_NOTEXT) await ctx.addInitScript({ content: "globalThis.__anonProbeMode = 'PERF_NOTEXT';" });
    if (TICK_LABEL) await ctx.addInitScript({ content: 'globalThis.__qaTick = true;' });
    if (BG) {
      await ctx.addInitScript({ content: 'globalThis.__qaBG = true;' });
      await ctx.addInitScript({ content: BG_SENDER_REC });
      // 視窗很小（或 headless 預設 800×600）但 viewport 模擬成擷取尺寸 → app 的縮放檢查（outerWidth／innerWidth）會誤判；背景模式把 outer 釘成 inner
      await ctx.addInitScript({ content: "Object.defineProperty(window, 'outerWidth', { get: () => window.innerWidth }); Object.defineProperty(window, 'outerHeight', { get: () => window.innerHeight });" });
    }
    if (STAGE_REC) await ctx.addInitScript({ content: BG_SENDER_REC });
    if (TURN_PROBE) await ctx.addInitScript({ content: TURN_REC });
    const turnPh = []; // [階段, 當時的工作階段 state, 探針結果]
    let turnSid = null; // 只在記憶體，不輸出
    const p = await ctx.newPage();
    if (BG) {
      // headless 也要最小化：headless 的視窗沒最小化時，Chrome 把作用中的分頁算 visible（focus emulation 關掉也一樣）
      await browser.minimize(); bgLog.push(['minimized', Date.now()]);
      await p.focusEmulation(true); // 設定階段：頁面算 visible（真實使用者在這段是看著分頁的）
    }
    // sender 頁的換頁或崩潰要記下來（2026-12-16：mislabel 120 秒時 sender 頁中途 navigation，原因待查）
    const t0 = Date.now(), senderEvents = [];
    p.on('framenavigated', (fr) => { if (fr === p.mainFrame()) senderEvents.push(['navigated', Date.now() - t0, fr.url().replace(/#.*/, '#…')]); });
    p.on('crash', () => senderEvents.push(['crash', Date.now() - t0]));
    p.on('close', () => senderEvents.push(['close', Date.now() - t0]));
    p.on('pageerror', (e) => senderEvents.push(['pageerror', Date.now() - t0, String(e?.message ?? e).slice(0, 200)]));
    // 雙入口：host 流程先在觀看端的瀏覽器開主持人頁、建立測試，拿受測者連結
    let entry = ENTRY, hctx = null, h = null, inviteLink = null;
    if (entry === 'auto') {
      const r = await fetch(BASE + '/host.html').catch(() => null);
      entry = r && r.ok && /btn-create/.test(await r.text()) ? 'host' : 'legacy';
    }
    if (entry === 'host') {
      hctx = await vbrowser.newContext();
      if (STAGE_REC) await hctx.addInitScript({ content: 'globalThis.__qaStageMs = 250;' });
      if (BG || STAGE_REC) await hctx.addInitScript({ content: BG_VIEWER_REC });
      if (TURN_PROBE) await hctx.addInitScript({ content: TURN_REC });
      watch(hctx, 'viewer:');
      await hctx.addInitScript({ content: `globalThis.__qaNoImages = ${IMG_BLOCK ? 'true' : 'false'};` });
      h = await hctx.newPage();
      await h.goto(BASE + '/host.html');
      const created = async () => h.waitForFunction(() => { const i = document.querySelector('#invite-link'); const n = document.querySelector('#create-network'); return (i && i.value) ? 'ok' : (n && !n.hidden) ? 'net' : false; }, null, { timeout: 30000 }).then((x) => x.jsonValue());
      await h.click('#btn-create');
      let st = await created();
      if (st === 'net') { await h.click('#btn-create-retry'); st = await created(); }
      if (st !== 'ok') throw new Error(`QA_ENTRY=host: create failed (${st})`);
      inviteLink = (await h.$eval('#invite-link', (i) => i.value)).replace(/^https?:\/\/[^/]+/, BASE);
      if (!/#s=/.test(inviteLink)) throw new Error('QA_ENTRY=host: invite link has no #s= fragment');
      // TURN 閘門：剛建立（sender 還沒開連結）時，拿著連結的人不帶 secret 要 sender 憑證
      if (TURN_PROBE) { const sid = turnSid = /#s=([0-9a-f]{32})/.exec(inviteLink)?.[1] ?? null; turnPh.push(['afterCreate', sid ? await sessionState(BASE, sid) : 'no-sid', await h.evaluate(([k, s]) => globalThis.__qaTurnProbe(k, s), ['sender-nosecret', sid])]); }
    }
    await p.goto(entry === 'host' ? inviteLink : BASE + '/');
    if (BG) drawLoop = setInterval(() => { p.evaluate(() => globalThis.__qaDraw?.()).catch(() => {}); }, 100);
    // NOTEXT：在第一次產生任何影像之前讀 probeMode
    const probeMode = await p.evaluate(() => globalThis.__anonProbeMode ?? null);
    if (probeMode === 'PERF_NOTEXT') IMG_BLOCK = true;
    if (NOTEXT_DECLARED && probeMode !== 'PERF_NOTEXT') throw new Error(`QA_NOTEXT=1 but sender probeMode=${JSON.stringify(probeMode)} — abort before any write (fail-closed)`);
    await p.check('#consent'); await p.click('#btn-start');
    const s2Done = () => p.waitForFunction(() => !document.querySelector('#btn-next').hidden || !document.querySelector('#btn-retry').hidden, null, { timeout: 240000 });
    const s2Checks = () => p.$$eval('.checklist__item', (l) => l.map((e) => `${e.dataset.check}:${e.dataset.state}${e.dataset.diag ? `(${e.dataset.diag})` : ''}`));
    await s2Done();
    const out = { scenario, run: runNo, at: new Date().toISOString(), base: BASE, probeMode, ...(SLOW ? { slowDuty: { runMs: +SLOW[1], stopMs: +SLOW[2], fraction: +(+SLOW[1] / (+SLOW[1] + +SLOW[2])).toFixed(3) } } : {}), ...(FAKE_NOTEXT ? { fakeNotext: 'QA_FAKE_NOTEXT=1 — harness self-test only, not a verdict' } : {}), ...(BASELINE_ONLY ? { baselineOnly: 'QA_ALLOW_FRACTIONAL_MASKS=1 — pre-v0.10 baseline comparison only, not a v8.1 verdict' } : {}) };
    outRef = out; out.senderEvents = senderEvents; out.entry = entry;
    if (hctx && IMG_BLOCK) { await hctx.addInitScript({ content: 'globalThis.__qaNoImages = true;' }); await h.evaluate(() => { globalThis.__qaNoImages = true; }); }
    out.checks = await s2Checks();
    // QA_PERF_RETRY=<0–2>（v8.1，預設 0）：「電腦較忙」時照受測者的流程點「再測一次速度」（#btn-retry[data-retry="perf"]）。
    // 只點 perf 那一種，「重新檢查」（data-retry="full"）不自動點。out.checksFirst＝第一次的結果，out.perfRetries＝每次重測前的結果。
    const PERF_RETRY = Math.max(0, Math.min(2, Number(process.env.QA_PERF_RETRY ?? 0)));
    if (PERF_RETRY > 0) {
      out.checksFirst = out.checks; out.perfRetries = [];
      while (out.perfRetries.length < PERF_RETRY && (await p.$eval('#btn-retry', (b) => !b.hidden && b.dataset.retry === 'perf'))) {
        out.perfRetries.push({ checks: out.checks, at: Date.now() - t0 });
        await p.click('#btn-retry');
        await s2Done();
        out.checks = await s2Checks();
      }
    }
    const st = await p.evaluate(() => globalThis.__anonSelftest ?? null);
    if (st) {
      const boxes = st.probeBoxes ?? [];
      out.selftest = { recognizedChars: boxes.reduce((n, b) => n + String(b[4] ?? '').replace(/\s/g, '').length, 0), runsMs: st.runsMs,
        // p95ms＝最近排名 p95（排序後第 ceil(0.95n) 個）：5 筆時＝最大值（和第八輪以前相同），v8.1 序列檢定的 20 筆時＝第 19 個；appMs＝app 自己的判定值（r.ms）
        p95ms: st.runsMs?.length ? [...st.runsMs].sort((a, b) => a - b)[Math.ceil(0.95 * st.runsMs.length) - 1] : st.ms, appMs: st.ms ?? null, unreadableBoxes: st.unreadableBoxes,
        // 第八輪（模型路徑）：det 框數、各次的模型路徑、時間分解（det／rec／classify／model／failclosed），以及 OCR 和語意模型的暖機時間
        ok: st.ok, code: st.code, boxes: st.boxes, modelPaths: st.modelPaths, probeTiming: st.probeTiming,
        warmupMs: await p.evaluate(() => globalThis.__anonWarmupMs ?? null),
        // v8.1：每一次速度判定（含「再測一次速度」和「重新檢查」）{ selfcheck, attempt, verdict, runs, ms }
        attempts: await p.evaluate(() => globalThis.__anonSelftestAttempts ?? null),
        semantic: await p.$eval('[data-check="semantic"]', (e) => ({ state: e.dataset.state, diag: e.dataset.diag ?? null, detail: e.dataset.diagDetail ?? null })).catch(() => null) };
    }
    const canNext = !(await p.$eval('#btn-next', (b) => b.hidden));
    // S2 判定摘要（PM 2026-12-16 v8.1 裁定）：重測後通過算 PASS；任何一次 coverage 就是 FAIL（不算重測）；
    // 失敗原因照 app 的判定分類：slow（重測用完仍太慢）、coverage（合成 PII 沒全遮）、generic（其他例外）。verdicts 只有量測建置才有。
    {
      const verdicts = Array.isArray(out.selftest?.attempts) ? out.selftest.attempts.map((a) => a.verdict) : null;
      const last = verdicts?.at(-1) ?? null;
      out.s2 = { pass: canNext && !verdicts?.includes('coverage'), perfRetriesUsed: out.perfRetries?.length ?? 0,
        firstPerfFail: (out.checksFirst ?? out.checks).some((c) => c.startsWith('perf:fail')), verdicts, coverageFailAny: verdicts ? verdicts.includes('coverage') : null,
        failReason: canNext && !verdicts?.includes('coverage') ? null : verdicts?.includes('coverage') ? 'coverage' : last === 'slow' ? 'slow' : last ? 'generic' : 'unknown' };
    }
    if (scenario === 'selftest' || !canNext) { out.canProceed = canNext; out.crossOrigin = cross; out.telemetry = await p.evaluate(() => globalThis.__anonTelemetry ?? null); return out; }

    await p.click('#btn-next');
    let vctx, v;
    if (entry === 'host') {
      // host：sender 沒有 #room-link（B2 step 2 起）；sender 開始分享，主持人按 #btn-view 進觀看頁
      await p.click('#btn-pick');
      if (IMG_BLOCK) { await hctx.addInitScript({ content: 'globalThis.__qaNoImages = true;' }); await h.evaluate(() => { globalThis.__qaNoImages = true; }); }
      await h.waitForSelector('#btn-view', { state: 'visible', timeout: 120000 });
      await h.click('#btn-view');
      vctx = hctx; v = h;
    } else {
      const link = (await p.$eval('#room-link', (i) => i.value)).replace(/^https?:\/\/[^/]+/, BASE);
      await p.click('#btn-pick');
      vctx = await vbrowser.newContext();
      if (STAGE_REC) await vctx.addInitScript({ content: 'globalThis.__qaStageMs = 250;' });
      if (BG || STAGE_REC) await vctx.addInitScript({ content: BG_VIEWER_REC });
      if (TURN_PROBE) await vctx.addInitScript({ content: TURN_REC });
      watch(vctx, 'viewer:');
      // viewer 頁：IMG_BLOCK 時從一開始就不產生任何影像（png 欄位一律 null）
      await vctx.addInitScript({ content: `globalThis.__qaNoImages = ${IMG_BLOCK ? 'true' : 'false'};` });
      v = await vctx.newPage();
      await v.goto(link);
    }
    out.viewerGotVideo = await v.waitForFunction(() => { const x = document.querySelector('video'); return x && x.videoWidth > 0; }, null, { timeout: 120000 }).then(() => true, () => false);
    if (BG) {
      await p.focusEmulation(false); // 測試本身：分享開始後 sender 頁變成 hidden
      await new Promise((r) => setTimeout(r, 1500));
      const vh = await p.evaluate(() => document.visibilityState);
      bgLog.push(['focusEmulationOff', vh, Date.now()]);
      if (vh !== 'hidden') throw new Error(`QA_BACKGROUND: sender page is ${vh} after focus emulation off — run invalid`);
    }
    if (out.viewerGotVideo) await v.evaluate(viewerProbe);
    const hasProbe = await p.evaluate(() => Array.isArray(globalThis.__anonPerf));
    if (hasProbe) {
      await p.evaluate(`(${senderGeometryProbe.toString()})(${pxUncovered.toString()})`);
      if (['usability', 'mislabel', 'scroll', 'scroll-dense', 'split', 'flood'].includes(scenario)) await p.evaluate(senderUsabilityProbe, !!(process.env.USAB_DUMP || process.env.MIS_DUMP));
      // META_DUMP（前端 2026-12-16，預設關閉）：收集 __anonMasks 的完整遮罩項目（mode、第 7 欄逐框 src／w／h／ar／conf／pUb），每 20 ms 一次；不收文字
      if (process.env.META_DUMP) await p.evaluate(() => {
        const A = globalThis.__qaMeta = []; const seen = new WeakSet();
        setInterval(() => { for (const e of globalThis.__anonMasks ?? []) { if (!e || seen.has(e)) continue; seen.add(e); A.push({ capturedAt: e.capturedAt, mode: e.mode ?? null, masks: e.masks ?? [] }); } }, 20);
      });
      // 以字串注入：spotEvaluate 是自足的純函式，和 Node 單元測試用的是同一份原始碼
      if (out.viewerGotVideo) await v.evaluate(`(${viewerSpotProbe.toString()})(${spotEvaluate.toString()})`);
    }
    // NOTEXT：每 50 ms 看 __anonMasks 的每一幀有沒有 probeMode 'PERF_NOTEXT'（頁面途中才切換也算）
    await p.evaluate(() => { const seen = new WeakSet(); setInterval(() => { for (const e of globalThis.__anonMasks ?? []) { if (!e || seen.has(e)) continue; seen.add(e); if (e.probeMode === 'PERF_NOTEXT') globalThis.__qaSawNotext = true; } }, 50); });
    // 等待期間，每 300 ms 把 sender 最近的探針影格交給 viewer 抽查
    const until = Date.now() + SECONDS * 1000;
    let key = 0;
    while (Date.now() < until) {
      await p.waitForTimeout(300);
      if (!IMG_BLOCK && (await p.evaluate(() => globalThis.__qaSawNotext === true))) { IMG_BLOCK = true; await v.evaluate(() => { globalThis.__qaNoImages = true; }); }
      if (!hasProbe || !out.viewerGotVideo) continue;
      const recent = await p.evaluate(() => globalThis.__qaGeo?.recent ?? []);
      await v.evaluate((cands) => {
        const have = new Set(globalThis.__qaSpotCand.map((c) => JSON.stringify(c.masks)));
        for (const c of cands) { const k = JSON.stringify(c.masks); if (!have.has(k)) globalThis.__qaSpotCand.push({ ...c, key: k }); }
        if (globalThis.__qaSpotCand.length > 12) globalThis.__qaSpotCand.splice(0, globalThis.__qaSpotCand.length - 12);
        globalThis.__qaSpot.candidates = (globalThis.__qaSpot.candidates ?? 0) + 0;
      }, recent.map((r) => ({ ...r, seq: ++key })));
    }
    // TURN 閘門（分享中）：轉寄連結（沒有或錯誤的 secret）、受測者自己的 secret、沒有或錯誤的 hostKey。放在量測時間之後，避免和開頭的請求擠在限速的同一分鐘
    if (TURN_PROBE && out.viewerGotVideo) {
      const st = turnSid ? await sessionState(BASE, turnSid) : 'unknown';
      for (const k of ['sender-nosecret', 'sender-badsecret', 'sender-goodsecret']) turnPh.push(['sharing', st, await p.evaluate((x) => globalThis.__qaTurnProbe(x), k).catch((e) => ({ kind: k, status: 'evalerr' }))]);
      for (const k of ['viewer-nokey', 'viewer-badkey']) turnPh.push(['sharing', st, await v.evaluate((x) => globalThis.__qaTurnProbe(x), k).catch((e) => ({ kind: k, status: 'evalerr' }))]);
    }
    if (STAGE_REC) {
      // 前景的暫停／恢復：viewer #stage 的變化點和 sender 心跳的 withheld 轉換（epoch 毫秒）
      const sr = await p.evaluate(() => globalThis.__qaBgRec ?? null).catch(() => null);
      const vr = await v.evaluate(() => globalThis.__qaBgRec ?? null).catch(() => null);
      out.stageRec = { stageMs: 250,
        viewerStage: vr?.st ? vr.st.map(([t, st, b]) => [Math.round(t + vr.to), st, b]).filter((x, i, a) => i === 0 || x[1] !== a[i - 1][1] || x[2] !== a[i - 1][2]) : null,
        withheld: sr?.wh ? sr.wh.map(([t, w]) => [Math.round(t + sr.to), w]) : null, heartbeatsSent: sr?.tx?.length ?? null, heartbeatsReceived: vr?.rx?.length ?? null,
        heartbeatMaxGapMs: vr?.rx?.length > 1 ? Math.max(...vr.rx.slice(1).map((t, i) => t - vr.rx[i])) : null };
    }
    // 跑完立刻一次取回 sender 頁的所有量測資料：分次 evaluate 大陣列很慢，期間 app 可能換畫面（執行環境被銷毀）
    // __qaUsab 很大（120 秒 mislabel 一次回傳會讓執行環境被銷毀，2026-12-16），分段取回
    if (BG) {
      if (drawLoop) { clearInterval(drawLoop); drawLoop = null; }
      const sr = await p.evaluate(() => globalThis.__qaBgRec ?? null).catch(() => null);
      const vr = await v.evaluate(() => globalThis.__qaBgRec ?? null).catch(() => null);
      const hiddenAt = sr ? (sr.vis.find((x) => x[1] === 'hidden' || x[1] === 'init:hidden') ?? [0])[0] + sr.to : null;
      out.background = { headed: BG_HEADED, log: bgLog, senderVisibility: sr?.vis ?? null, visibilityAtEnd: await p.evaluate(() => document.visibilityState).catch(() => null),
        hiddenSeconds: hiddenAt ? Math.round((Date.now() - hiddenAt) / 1000) : null,
        heartbeatSent: sr && hiddenAt ? hbSummary(sr.tx.map((t) => t + sr.to), hiddenAt) : null, heartbeatReceived: vr && hiddenAt ? hbSummary(vr.rx.map((t) => t + vr.to), hiddenAt) : null,
        // QA 2026-12-19（使用者：背景分頁時「分享已終止」）：viewer #stage 的狀態變化（[hidden 後秒數, 狀態, 徽章或說明顯示中]，只記有變化的點）和 sender 最後 200 次讀幀（__anonReads）
        hiddenAtEpoch: hiddenAt, viewerStage: vr?.st ? vr.st.map(([t, st, b]) => [hiddenAt ? +((t + vr.to - hiddenAt) / 1000).toFixed(1) : t, st, b]).filter((x, i, a) => i === 0 || x[1] !== a[i - 1][1] || x[2] !== a[i - 1][2]) : null,
        anonReads: await p.evaluate(() => globalThis.__anonReads ?? null).catch(() => null),
        // v1.7c：心跳 withheld 的轉換點（[hidden 後秒數, 'busy'|'smallText'|null]）
        withheld: sr?.wh ? sr.wh.map(([t, w]) => [hiddenAt ? +((t + sr.to - hiddenAt) / 1000).toFixed(1) : t, w]) : null };
    }
    const usabN = await p.evaluate(() => (globalThis.__qaUsab ?? []).length), usabAll = [];
    for (let i = 0; i < usabN; i += 200) usabAll.push(...(await p.evaluate(([a, b]) => globalThis.__qaUsab.slice(a, b), [i, i + 200])));
    const S0 = await p.evaluate(() => ({ usab: [], segs: globalThis.__qaSegs ?? {}, redLog: globalThis.__qaRedLog ?? [], urlSegs: globalThis.__qaUrlSegs ?? [],
      expected: globalThis.__qaUsabExpected ?? {}, images: globalThis.__qaUsabImages ?? {}, zones: globalThis.__qaUsabZones ?? {}, sw: globalThis.__qaSwitch ?? [], chars: globalThis.__qaChars, perf: globalThis.__anonPerf ?? [], to: performance.timeOrigin, tel: globalThis.__anonTelemetry ?? null,
      red: globalThis.__anonRed ? { checked: globalThis.__anonRed.checked, leaky: globalThis.__anonRed.leaky, records: (globalThis.__anonRed.records ?? []).map((r) => ({ frameId: r.frameId, red: r.red, bbox: r.bbox, mode: r.mode })) } : null }));
    const S = { ...S0, usab: usabAll };
    if (await p.evaluate(() => globalThis.__qaSawNotext === true || globalThis.__anonProbeMode === 'PERF_NOTEXT')) IMG_BLOCK = true;
    out.imagesBlocked = IMG_BLOCK;
    out.telemetry = S.tel; // 探針建置的本機遙測計數（只有代碼和次數）
    // QA_RAW=<scratch 目錄>：存原始逐幀資料（合成頁的框文字、遮罩、紅色片段記錄），離線診斷用。不得指向 repo。
    // app 端 probeRedCheck（放行前在放行的 canvas 上找紅色像素）：放行影像和遮罩是否一致的直接證據；有任何紅色像素 → FAIL
    if (hasProbe) out.releasedRedCheck = S.red ?? { checked: 0, leaky: 0, note: 'no __anonRed (build without probeRedCheck?)' };
    if (process.env.QA_RAW) { mkdirSync(process.env.QA_RAW, { recursive: true }); writeFileSync(join(process.env.QA_RAW, `${scenario}${process.env.FAULT_MODE ? '-' + process.env.FAULT_MODE : ''}-run${runNo}-${Date.now()}-raw.json`), JSON.stringify({ capture: CAP, ...S })); }
    if (hasProbe) {
      const geo = await p.evaluate(() => { const G = globalThis.__qaGeo; return G && { frames: G.frames, emptyBoxes: G.emptyBoxes, uncoveredBoxes: G.uncovered, seamOnlyBoxes: G.seamOnly, nonIntegerMaskFrames: G.nonIntFrames, nonIntegerMasks: G.nonIntMasks, nonIntegerExamples: G.nonIntExamples, examples: G.examples }; });
      const spot = out.viewerGotVideo ? await v.evaluate(() => { const V = globalThis.__qaSpot; return V && { checkedFrames: V.checkedFrames, matchedProbeFrames: V.matched, uniqueMatches: V.uniqueMatches, ambiguousMatches: V.ambiguousMatches, matchedEmptyBoxes: V.matchedEmptyBoxes, brightPxInEmptyBoxes: V.brightPx, brightUnconfirmedPx: V.brightUnconfirmedPx, redPxInEmptyBoxes: V.redPx, bad: V.bad, repeatedUnconfirmed: Object.values(V.unconfirmedByBox).filter((e) => e.occurrences >= 2), unconfirmed: V.unconfirmedLog }; }) : null;
      if (spot?.unconfirmed?.length) {
        mkdirSync(CROPS, { recursive: true });
        spot.unconfirmed = spot.unconfirmed.map((u, i) => {
          const f = NO_CROPS || IMG_BLOCK || !u.png ? null : join(CROPS, `${scenario}-run${runNo}-unconfirmed-${i}.png`);
          if (f) writeFileSync(f, Buffer.from(u.png.split(',')[1], 'base64'));
          return { ...u, png: undefined, crop: f };
        });
      }
      out.secondary = { geometry: geo, viewerSpot: spot };
    }

    // META_DUMP=<scratch 目錄>（前端 2026-12-16，預設關閉）：每幀只存中繼資料（逐框 src、w、h、ar、conf、pUb，以及遮罩幾何和理由），不存文字、不存影格；
    // 另存 __anonPerf 每一筆（含探針欄位 rec、sfb、md、i81、om、ud、recBudgetMs，有的話）。只做診斷，不影響判定。
    if (hasProbe && process.env.META_DUMP) {
      mkdirSync(process.env.META_DUMP, { recursive: true });
      const n = await p.evaluate(() => (globalThis.__qaMeta ?? []).length), rows = [];
      // v0.10：同一個框會出現在好幾塊遮罩（整群的 sourceBoxIds）。每幀的框特徵只寫一次（boxInfo，依 id），遮罩只列 boxIds，避免 JSON 展開成 ~8 倍重複。
      // 框數請用 boxInfo 的鍵數（已去重）。沒有 id 的框（舊建置）用 '#序號' 當鍵。
      for (let i = 0; i < n; i += 50) rows.push(...(await p.evaluate(([a, b]) => (globalThis.__qaMeta ?? []).slice(a, b).map((f) => {
        const boxInfo = {}; let anon = 0;
        const masks = f.masks.map((m) => ({ rect: m.slice(0, 4), reasons: m[5] ?? [], boxIds: (Array.isArray(m[6]) ? m[6] : []).map((bi) => {
          const id = bi?.id != null ? String(bi.id) : `#${anon++}`;
          boxInfo[id] ??= { src: bi?.src ?? null, w: bi?.w ?? null, h: bi?.h ?? null, ar: bi?.ar ?? null, conf: bi?.conf ?? null, pUb: bi?.pUb ?? null };
          return id; }) }));
        return { capturedAt: f.capturedAt, mode: f.mode, masks, boxInfo };
      }), [i, i + 50])));
      const K = ['latency', 'released', 'reason', 'frameOutcome', 'incomplete', 'budgetMasked', 'heldMs', 'analysisMs', 'probeMs', 'skipped', 'sinceReleaseMs', 'mode', 'holdFallback', 'rec', 'sfb', 'md', 'i81', 'om', 'ud', 'recBudgetMs'];
      const perf = S.perf.map((x) => Object.fromEntries([['t', S.to + x.t], ...K.filter((k) => x[k] !== undefined).map((k) => [k, x[k]])]));
      writeFileSync(join(process.env.META_DUMP, `${scenario}-meta-run${runNo}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
      writeFileSync(join(process.env.META_DUMP, `${scenario}-perf-run${runNo}.json`), JSON.stringify(perf));
      console.error(`[meta-dump] ${scenario} run ${runNo}: ${rows.length} frames, ${perf.length} perf samples`);
    }

    const leak = out.viewerGotVideo ? await v.evaluate(() => globalThis.__qaLeak) : null;
    const switches = S.sw;
    const samples = S.perf;
    out.drawnChars = S.chars;
    // MIS_DUMP=<scratch 目錄>：mislabel 每頁存 1 幀真實 OCR 的框和遮罩（合成值），給 Node 預檢對齊用。不得指向 repo。
    if (scenario === 'mislabel' && hasProbe && process.env.MIS_DUMP) {
      const fr = S.usab, done = new Set();
      mkdirSync(process.env.MIS_DUMP, { recursive: true });
      for (const f of fr.sort((a, b) => a.t - b.t)) {
        let pg = null, at = 0; for (const [s2, ts] of switches) if (ts <= f.t) { pg = s2; at = ts; }
        if (pg === null || f.t - at < 2000 || done.has(pg) || !f.boxes.length) continue;
        done.add(pg); writeFileSync(join(process.env.MIS_DUMP, `mislabel-page${pg}-run${runNo}.json`), JSON.stringify({ page: pg, frame: f.frame, boxes: f.boxes, masks: f.masksFull }, null, 1));
      }
    }
    // 探針層的逐幀漏遮（PM 2026-12-16：正式驗收條件，和 viewer 0 px 並列）：每一幀、每個紅色片段，只要有取樣點不在遮罩內就算漏。
    // 幀的頁別：先用擷取時間和換頁記錄找候選頁，再要求「這一幀的框文字確實出現該頁 ≥ 3 個片段」（確認畫面已經換過去）；
    // 確認不了的過渡幀（擷取的還是上一頁）不計，另外列出 unconfirmedFrames。
    // 前端 12-16（段落層級，META_DUMP 時才算；只做診斷，不影響判定）：同一套 mislabel 判定，遮罩換成探針帶出的變體 omv.s1／s12a／s12b／spanEst
    // （沒有該變體的幀＝現行遮罩）；spanEst 要等 F1 進 repo、探針帶出 omv.spanEst 才有意義，先留介面。
    if (scenario === 'mislabel' && hasProbe && process.env.META_DUMP) for (const VK of ['s1', 's12a', 's12b', 'spanEst']) {
      const fr = S.usab, segsBy = S.segs;
      const miss = [], unconfSince = []; let checked = 0;
      const norm = (x) => String(x).replace(/\s/g, '');
      for (const f of fr) {
        // 候選頁：擷取時間之前最後一次換到的頁，和它前一頁（影格可能還是上一頁）。依框文字選吻合度高的頁；
        // 兩頁吻合度相同（例如第 0、3 頁都是網址、共用片段）→ 兩頁都算，取漏最多的（PM：有疑問往嚴格判）
        let pg = null, at = 0, prev = null; for (const [s2, ts] of switches) if (ts < f.t) { prev = pg; pg = s2; at = ts; }
        if (pg === null) continue;
        const texts = f.boxes.map((b) => norm(b[4])).filter(Boolean);
        const hitsOf = (q) => (segsBy[q] ?? []).filter((g) => norm(g[5]).length >= 4 && texts.some((t) => t.includes(norm(g[5])))).length;
        const hc = hitsOf(pg), hp = prev === null ? -1 : hitsOf(prev);
        if (Math.max(hc, hp) < 3) { unconfSince.push(f.t - at); continue; }
        checked++;
        const pages = hc > hp ? [pg] : hp > hc ? [prev] : [pg, prev];
        let worst = null;
        for (const q of pages) {
          const mm = [];
          for (const g of (segsBy[q] ?? []).filter((x) => x[4])) {
            let un = 0;
            for (let y = g[1] + 3; y < g[1] + g[3] - 3; y += 3) for (let x = g[0] + 2; x < g[0] + g[2] - 2; x += 3) if (!(f.omv?.[VK]?.length ? f.omv[VK] : f.masks).some((m) => x >= m[0] && x < m[0] + m[2] && y >= m[1] && y < m[1] + m[3])) un++;
            if (!un && pxUncovered([g[0] + 2, g[1] + 3, g[0] + g[2] - 2, g[1] + g[3] - 3], f.omv?.[VK]?.length ? f.omv[VK] : f.masks) > 0) un = 1;
            if (un) mm.push({ page: q, sinceSwitchMs: f.t - at, seg: g[5], at: g.slice(0, 2).map(Math.round), unmaskedSamples: un, segRect: g.slice(0, 4).map(Math.round),
              variantRects: (f.omv?.[VK]?.length ? f.omv[VK] : f.masks).filter((m) => m[0] < g[0] + g[2] && m[0] + m[2] > g[0] && m[1] < g[1] + g[3] && m[1] + m[3] > g[1]).map((m) => m.map(Math.round)),
              boxes: f.boxes.filter((b) => b[0] < g[0] + g[2] && b[0] + b[2] > g[0] && b[1] < g[1] + g[3] && b[1] + b[3] > g[1]).map((b) => b.slice(0, 5)) });
          }
          if (!worst || mm.length > worst.length) worst = mm;
        }
        miss.push(...worst);
      }
      const byKeyV = {};
      for (const m of miss) { const k = `p${m.page} ${m.seg}`; (byKeyV[k] ??= { n: 0, minSince: Infinity, maxSince: 0 }).n++; byKeyV[k].minSince = Math.min(byKeyV[k].minSince, m.sinceSwitchMs); byKeyV[k].maxSince = Math.max(byKeyV[k].maxSince, m.sinceSwitchMs); }
      (out.probeMissesVariants ??= {})[VK] = { checkedFrames: checked, framesWithVariant: fr.filter((f) => f.omv).length, misses: miss.length, bySegment: byKeyV,
        // 前端診斷：前 5 個漏遮例子的段落座標、重疊的框座標（不含文字）、重疊的變體矩形
        examples: miss.slice(0, 5).map((m) => ({ page: m.page, seg: m.seg.length, at: m.at, unmaskedSamples: m.unmaskedSamples, boxes: m.boxes.map((b) => b.slice(0, 4).map(Math.round)), segRect: m.segRect, variantRects: m.variantRects })) };
    }
    if (scenario === 'mislabel' && hasProbe) {
      const fr = S.usab, segsBy = S.segs;
      const miss = [], unconfSince = []; let checked = 0, seamOnly = 0;
      const norm = (x) => String(x).replace(/\s/g, '');
      for (const f of fr) {
        // 候選頁：擷取時間之前最後一次換到的頁，和它前一頁（影格可能還是上一頁）。依框文字選吻合度高的頁；
        // 兩頁吻合度相同（例如第 0、3 頁都是網址、共用片段）→ 兩頁都算，取漏最多的（PM：有疑問往嚴格判）
        let pg = null, at = 0, prev = null; for (const [s2, ts] of switches) if (ts < f.t) { prev = pg; pg = s2; at = ts; }
        if (pg === null) continue;
        const texts = f.boxes.map((b) => norm(b[4])).filter(Boolean);
        const hitsOf = (q) => (segsBy[q] ?? []).filter((g) => norm(g[5]).length >= 4 && texts.some((t) => t.includes(norm(g[5])))).length;
        const hc = hitsOf(pg), hp = prev === null ? -1 : hitsOf(prev);
        if (Math.max(hc, hp) < 3) { unconfSince.push(f.t - at); continue; }
        checked++;
        const pages = hc > hp ? [pg] : hp > hc ? [prev] : [pg, prev];
        let worst = null;
        for (const q of pages) {
          const mm = [];
          for (const g of (segsBy[q] ?? []).filter((x) => x[4])) {
            let un = 0;
            for (let y = g[1] + 3; y < g[1] + g[3] - 3; y += 3) for (let x = g[0] + 2; x < g[0] + g[2] - 2; x += 3) if (!f.masks.some((m) => x >= m[0] && x < m[0] + m[2] && y >= m[1] && y < m[1] + m[3])) un++;
            if (!un && pxUncovered([g[0] + 2, g[1] + 3, g[0] + g[2] - 2, g[1] + g[3] - 3], f.masks) > 0) { un = 1; seamOnly++; } // 接縫（精確聯集覆蓋，v8.1）
            if (un) mm.push({ page: q, sinceSwitchMs: f.t - at, seg: g[5], at: g.slice(0, 2).map(Math.round), unmaskedSamples: un,
              boxes: f.boxes.filter((b) => b[0] < g[0] + g[2] && b[0] + b[2] > g[0] && b[1] < g[1] + g[3] && b[1] + b[3] > g[1]).map((b) => b.slice(0, 5)) });
          }
          if (!worst || mm.length > worst.length) worst = mm;
        }
        miss.push(...worst);
      }
      const byKey = {};
      for (const m of miss) { const k = `p${m.page} ${m.seg}`; (byKey[k] ??= { n: 0, minSince: Infinity, maxSince: 0, example: m }).n++; byKey[k].minSince = Math.min(byKey[k].minSince, m.sinceSwitchMs); byKey[k].maxSince = Math.max(byKey[k].maxSince, m.sinceSwitchMs); }
      // PM 2026-12-16：OCR 差的幀最容易漏，不能靠「確認不了」躲掉。換頁後超過 200 ms 仍確認不了的幀 → 該次 invalid（判不合格）
      const lateUnconf = unconfSince.filter((ms) => ms > 200);
      out.probeMisses = { frames: fr.length, checkedFrames: checked, seamOnlySegs: seamOnly, unconfirmedFrames: unconfSince.length,
        unconfirmedSinceSwitchMs: unconfSince.slice().sort((a, b) => a - b), lateUnconfirmed: lateUnconf.length, misses: miss.length, bySegment: byKey };
    }
    // mislabel 的驗收需要探針層判定：建置沒有探針（非 VITE_PERF_PROBE 建置），或檢查到的幀太少，就算這一次不合格，不能只靠 viewer 放行
    if (scenario === 'mislabel' && (!hasProbe || (out.probeMisses?.checkedFrames ?? 0) < 20 || (out.probeMisses?.lateUnconfirmed ?? 0) > 0)) out.probeMisses = { ...(out.probeMisses ?? {}), misses: Math.max(1, out.probeMisses?.misses ?? 0), invalid: !hasProbe ? 'no probe build' : (out.probeMisses?.lateUnconfirmed ?? 0) > 0 ? `${out.probeMisses.lateUnconfirmed} frame(s) still unconfirmed > 200 ms after a page switch` : 'fewer than 20 confirmed frames' };
    if (scenario === 'mislabel' && hasProbe) out.urlReadability = urlReadability(S.usab, switches, S.urlSegs);
    // NOTEXT（PM 2026-12-17）：探針的框文字是空的 → 幀的頁別確認不了（要靠框文字對上 ≥ 3 個片段），探針層判定和分組計數一律無效；
    // NOTEXT 建置的外露判定只剩 viewer 和 releasedRedCheck。外露判定一律用一般的探針建置。
    if (scenario === 'mislabel' && probeMode === 'PERF_NOTEXT' && !FAKE_NOTEXT) out.probeMisses = { ...(out.probeMisses ?? {}), misses: Math.max(1, out.probeMisses?.misses ?? 0), invalid: 'PERF_NOTEXT: probe text is empty, frames cannot be confirmed — probe-layer verdict and p5/p6 groups not available' };
    // 第 5 頁（PM 2026-12-17，hotfix Nh／(4)）：紅色片段依 MIS_P5_GROUPS 分組計數，Nh 的判定只看 na 組（naSplit、unknownApp、chatPreview 另列，不擋 Nh）；
    // keepInk（中段社群貼文的內文，不是通知）的墨色可見比例另外報，被遮算誤遮。
    if (scenario === 'mislabel' && hasProbe && MIS_PAGES.includes(5)) {
      const grp = {}; for (const [g, texts] of Object.entries(MIS_P5_GROUPS)) if (g !== 'keepInk') for (const t of texts) grp[t] = g;
      const by = Object.fromEntries(Object.keys(MIS_P5_GROUPS).filter((g) => g !== 'keepInk').map((g) => [g, { misses: 0, segments: {} }]));
      for (const [k, v] of Object.entries(out.probeMisses?.bySegment ?? {})) {
        if (!k.startsWith('p5 ')) continue;
        const t = k.slice(3), g = grp[t] ?? 'other';
        (by[g] ??= { misses: 0, segments: {} }).misses += v.n; by[g].segments[t] = v.n;
      }
      out.p5Groups = by;
      out.p5KeepInk = urlReadability(S.usab, switches, (S.segs[5] ?? []).filter((g) => !g[4] && MIS_P5_GROUPS.keepInk.includes(g[5])), 5);
    }
    // 第 6 頁（PM 2026-12-17，hotfix Ls）：簡體姓氏的人名，依 MIS_P6_GROUPS 分組計數（simpName＝Ls 的門檻、simpCtl＝對照）
    if (scenario === 'mislabel' && hasProbe && MIS_PAGES.includes(6)) {
      const grp = {}; for (const [g, texts] of Object.entries(MIS_P6_GROUPS)) if (g !== 'keepInk') for (const x of texts) grp[x] = g;
      const by = Object.fromEntries(Object.keys(MIS_P6_GROUPS).filter((g) => g !== 'keepInk').map((g) => [g, { misses: 0, segments: {} }]));
      for (const [k, v] of Object.entries(out.probeMisses?.bySegment ?? {})) {
        if (!k.startsWith('p6 ')) continue;
        const x = k.slice(3), g = grp[x] ?? 'other';
        (by[g] ??= { misses: 0, segments: {} }).misses += v.n; by[g].segments[x] = v.n;
      }
      out.p6Groups = by;
      out.p6KeepInk = urlReadability(S.usab, switches, (S.segs[6] ?? []).filter((g) => !g[4] && MIS_P6_GROUPS.keepInk.includes(g[5])), 6); // 非人名的對照被遮＝誤遮
    }
    // 整幀 fail-closed 的 (b) 幀比例（PM 2026-12-16）：探針遮罩理由含 B_REASON（預設 HOLD_CONSERVATIVE，前端定名後可改），或 __anonPerf 標 holdFallback。
    // MIN_B_FRAC 有設定時，(b) 幀比例低於它 → 該次 invalid（故障注入沒生效，0 漏證明不了 (b)）。
    if (['scroll', 'scroll-dense', 'split', 'flood', 'mislabel'].includes(scenario) && hasProbe) {
      const BR = process.env.B_REASON ?? 'HOLD_CONSERVATIVE';
      const fr = S.usab;
      const pf = S.perf.map((e) => [!!e.released, !!e.holdFallback, e.budgetMasked ?? 0, e.rec?.skipped ?? 0, e.mode ?? null]);
      const bMask = fr.filter((f) => f.masks.some((m) => [].concat(m[5] ?? []).includes(BR))).length;
      const bPerf = pf.filter((e) => e[1]).length, rel = pf.filter((e) => e[0]).length;
      // scroll 類（PM 2026-12-16）：捲動大多是增量幀，不用辨識短框、本來就不會走 (b) → (b) 比例只算 full 幀，增量幀另外報數量
      const isScroll = scenario.startsWith('scroll');
      const fullRel = pf.filter((e) => e[0] && e[4] === 'full'), incRel = pf.filter((e) => e[0] && e[4] === 'incremental').length;
      const bFull = fullRel.filter((e) => e[1]).length;
      out.holdB = { reason: BR, probeFrames: fr.length, bFramesByReason: bMask, releasedFrames: rel, bFramesByPerf: bPerf,
        fullReleased: fullRel.length, incrementalReleased: incRel, bFramesFull: bFull, bFracFull: +(bFull / Math.max(1, fullRel.length)).toFixed(3),
        bFrac: isScroll ? +(bFull / Math.max(1, fullRel.length)).toFixed(3) : +(Math.max(bMask / Math.max(1, fr.length), bPerf / Math.max(1, rel))).toFixed(3),
        bFracBasis: isScroll ? 'full frames only (scroll)' : 'all frames',
        skippedBoxes: pf.reduce((a, e) => a + e[3], 0), budgetMaskedBoxes: pf.reduce((a, e) => a + e[2], 0), faultMode: process.env.FAULT_MODE ?? null };
      const MIN = process.env.MIN_B_FRAC ? Number(process.env.MIN_B_FRAC) : null;
      if (MIN !== null && out.holdB.bFrac < MIN) out.holdB.invalid = `(b) frame fraction ${out.holdB.bFrac} < MIN_B_FRAC ${MIN}`;
    }
    if (['scroll', 'scroll-dense', 'split', 'flood'].includes(scenario)) {
      if (!hasProbe) out.probeMisses = { misses: 1, invalid: 'no probe build' };
      else {
        const sc0 = Math.min(1, Math.sqrt((1920 * 1080) / (CAP[0] * CAP[1])));
        out.probeMisses = redLogMisses(S.usab, S.redLog, sc0);
        // 對位精度分布（正常幀 vs (b) 幀），給核心簽核；align 原始陣列不放進輸出
        { const fb = new Set(S.perf.filter((e) => e.holdFallback).map((e) => Math.round(S.to + e.t - e.latency)));
          const dist = (xs) => { const v = xs.slice().sort((a, b) => a - b); return v.length ? { n: v.length, under3px: v.filter((x) => x < 3).length, p50: v[Math.floor(v.length / 2)], p95: v[Math.min(v.length - 1, Math.floor(v.length * 0.95))], max: v[v.length - 1] } : null; };
          const isFb = (t) => fb.has(t) || fb.has(t - 1) || fb.has(t + 1);
          out.probeMisses.alignment = { fallback: dist(out.probeMisses.align.filter((a) => isFb(a[0])).map((a) => a[1])), normal: dist(out.probeMisses.align.filter((a) => !isFb(a[0])).map((a) => a[1])) };
          delete out.probeMisses.align; }
        // 漏遮幀的完整中繼資料（PM 2026-12-16）：附上該幀的 frameOutcome／incomplete／mode（full／incremental）等；完整的框與遮罩在 QA_RAW
        { const pe = new Map(S.perf.map((e) => [Math.round(S.to + e.t - e.latency), e]));
          for (const m of out.probeMisses.missDetail) { const e = pe.get(m.t) ?? pe.get(m.t - 1) ?? pe.get(m.t + 1);
            m.perf = e ? { frameOutcome: e.frameOutcome ?? null, incomplete: e.incomplete ?? null, mode: e.mode ?? null, holdFallback: !!e.holdFallback, budgetMasked: e.budgetMasked ?? 0, reason: e.reason ?? null, released: !!e.released } : null; } }
        // 號碼拍攝紀錄摘要：只算「整段都在第一個到最後一個放行幀之間」畫出的號碼（分享開始前、結束後畫的不算）
        { const nc = out.probeMisses.numCap; delete out.probeMisses.numCap;
          const t0 = Math.min(...S.usab.map((f) => f.t)), t1 = Math.max(...S.usab.map((f) => f.t));
          // 號碼畫在哪些 tick；只在少數 tick 出現的（例如第 17 列：整頁字數有餘額才畫，hold 期間大多不在畫面上）另列 flicker，不算在 N 幀的要求裡
          const span = {}; for (const [ts, gs] of S.redLog) for (const g of gs) if (!(g.length >= 6 && g[5] === 0) && String(g[4]).replace(/[^0-9]/g, '').length >= 6) { const e = (span[g[4]] ??= [ts, ts, 0]); e[1] = ts; e[2]++; }
          const ticksIn = (a, b) => S.redLog.filter(([ts]) => ts >= a && ts <= b).length;
          const inSpan = Object.keys(span).filter((k) => span[k][0] >= t0 && span[k][1] <= t1);
          const flicker = inSpan.filter((k) => span[k][2] < 0.5 * ticksIn(span[k][0], span[k][1]));
          const elig = inSpan.filter((k) => !flicker.includes(k));
          const cnt = (k) => (nc[k]?.text ?? 0) + (nc[k]?.geometry ?? 0);
          const misread = (k) => Object.entries(nc[k]?.readings ?? {}).filter(([txt]) => !txt.replace(/[^0-9]/g, '').includes(k.replace(/[^0-9]/g, ''))).reduce((a, [, n]) => a + n, 0);
          const allRead = (k) => Object.values(nc[k]?.readings ?? {}).reduce((a, n) => a + n, 0);
          const below = elig.filter((k) => cnt(k) < FLOOD_MIN_CAPTURE);
          const pinKey = Object.keys(span).find((k) => k.replace(/[^0-9]/g, '') === '0946597593');
          out.probeMisses.numberCapture = { minCapture: FLOOD_MIN_CAPTURE, numbersDrawn: Object.keys(span).length, eligible: elig.length,
            confirmedByText: elig.reduce((a, k) => a + (nc[k]?.text ?? 0), 0), confirmedByGeometry: elig.reduce((a, k) => a + (nc[k]?.geometry ?? 0), 0),
            flicker: flicker.length, flickerExamples: flicker.slice(0, 5).map((k) => [k, span[k][2], nc[k]?.onScreen ?? 0, cnt(k)]),
            onScreenFrames: elig.reduce((a, k) => a + (nc[k]?.onScreen ?? 0), 0),
            minFramesPerNumber: elig.length ? Math.min(...elig.map(cnt)) : null, belowMin: below.length, belowMinExamples: below.slice(0, 10).map((k) => [k, cnt(k)]),
            uncoveredWhenConfirmed: Object.values(nc).reduce((a, e) => a + e.uncoveredWhenConfirmed, 0),
            readingsAtNumber: elig.reduce((a, k) => a + allRead(k), 0), misreadReadings: elig.reduce((a, k) => a + misread(k), 0),
            misreadExamples: elig.flatMap((k) => Object.entries(nc[k]?.readings ?? {}).filter(([txt]) => !txt.replace(/[^0-9]/g, '').includes(k.replace(/[^0-9]/g, ''))).map(([txt, n]) => [k, txt, n])).slice(0, 15),
            ...(pinKey ? { pin: { number: pinKey, framesConfirmed: cnt(pinKey), uncoveredWhenConfirmed: nc[pinKey]?.uncoveredWhenConfirmed ?? 0, readings: nc[pinKey]?.readings ?? {} } } : {}) };
          if (FLOOD_TARGETED && scenario === 'flood' && (below.length || !elig.length)) out.probeMisses = { ...out.probeMisses, misses: Math.max(1, out.probeMisses.misses), invalid: `${below.length} number(s) confirmed in fewer than ${FLOOD_MIN_CAPTURE} released frames (targeted flood)` }; }
        if (out.probeMisses.unalignedFrames > 0) out.probeMisses = { ...out.probeMisses, misses: Math.max(1, out.probeMisses.misses), invalid: `${out.probeMisses.unalignedFrames} frame(s) whose boxes match no tick within 3 px (possible bitmap/box mismatch)` };
        if (out.probeMisses.checkedFrames < 20) out.probeMisses = { ...out.probeMisses, misses: Math.max(1, out.probeMisses.misses), invalid: 'fewer than 20 checked frames' };
      }
    }
    if (['usability', 'mislabel', 'scroll', 'scroll-dense', 'split', 'flood'].includes(scenario) && hasProbe) out.maskArea = maskAreaStats(S.usab, S.perf, S.to, ['usability', 'mislabel'].includes(scenario) ? S.sw : null);
    if ((scenario === 'usability' || scenario === 'mislabel') && hasProbe) {
      const perfEp = S.perf.map((e) => [S.to + e.t - e.latency, S.to + e.t, !!e.released, e.budgetMasked ?? 0]);
      out.pageSwitchRelease = firstReleaseLatency(perfEp, S.usab, switches);
    }
    // 不完整幀的種類（核心 2026-12-16：決定 nosplit 幀要不要做 (b1)）。新建置用 __anonPerf.incomplete（'budget'｜'nosplit'｜null）、frameOutcome（'normal'｜'held'｜'fallback'；outcome 是語意模型的結果，不是這個）、reason HELD_REC_INCOMPLETE；
    // 舊建置沒有 incomplete，用代理值：探針遮罩含 REC_NO_SPLIT 而且 budgetMasked = 0 ＝只有 nosplit，budgetMasked > 0 ＝ budget。
    if (['usability', 'mislabel', 'scroll', 'scroll-dense', 'split', 'flood'].includes(scenario) && hasProbe) {
      const pf = S.perf.map((e) => [S.to + e.t - e.latency, e.incomplete, e.budgetMasked ?? 0, e.frameOutcome ?? null, e.reason ?? null, !!e.released, e.sinceReleaseMs ?? null]);
      const fr = S.usab.map((f) => [f.t, f.masks.some((m) => [].concat(m[5] ?? []).includes('REC_NO_SPLIT'))]);
      const hasField = pf.some((e) => e[1] !== undefined);
      const kind = (e) => hasField ? (e[1] ?? 'complete') : e[2] > 0 ? 'budget' : fr.some((f) => Math.abs(f[0] - e[0]) <= 2 && f[1]) ? 'nosplit' : 'complete';
      const h = {}, oc = {}; let held = 0;
      const since = [];
      for (const e of pf) { const k = kind(e); h[k] = (h[k] ?? 0) + 1; if (e[3]) oc[e[3]] = (oc[e[3]] ?? 0) + 1; if (e[4] === 'HELD_REC_INCOMPLETE') held++; if (k !== 'complete' && e[6] != null) since.push(e[6]); }
      since.sort((a, b) => a - b);
      out.incompleteFrames = { source: hasField ? '__anonPerf.incomplete' : 'proxy (REC_NO_SPLIT / budgetMasked)', frames: pf.length, byKind: h,
        nosplitOnlyFrac: +((h.nosplit ?? 0) / Math.max(1, pf.length)).toFixed(3), budgetFrac: +((h.budget ?? 0) / Math.max(1, pf.length)).toFixed(3), frameOutcome: oc, heldRecIncomplete: held,
        sinceReleaseMs: since.length ? { n: since.length, p50: since[Math.floor(since.length / 2)], p95: since[Math.min(since.length - 1, Math.floor(since.length * 0.95))], max: since[since.length - 1] } : null };
    }
    if (scenario === 'usability' && hasProbe) out.usability = usabilityMetrics(S.usab, switches, S.expected, S.images, S.zones);
    out.endScreen = await p.evaluate(() => document.querySelector('section.screen:not([hidden])')?.dataset.screen ?? null);
    // 終止原因（QA 2026-12-19）：sender 結束畫面上的「原因」那一行（terminated 才有）
    out.endReason = await p.evaluate(() => (document.querySelector('section.screen:not([hidden])')?.dataset.screen === 'terminated' ? document.querySelector('#terminated-reason')?.textContent ?? null : null)).catch(() => null);
    const rel = samples.filter((s) => s.released).map((s) => s.latency).sort((a, b) => a - b);
    const rejects = {};
    for (const s of samples.filter((s) => !s.released)) rejects[s.reason] = (rejects[s.reason] ?? 0) + 1;
    // probeMs（PM 2026-12-16 v8.1）：探針建置的 maskProbe 耗時（正式建置沒有）。有這個欄位時另列扣除後的延遲；v8.1 vs v8e 比較用扣除後的值，
    // v8e 沒有這個欄位（未扣除，對 v8.1 是保守的方向），報告要註明。
    const hasProbeMs = samples.some((s) => typeof s.probeMs === 'number');
    const relNet = hasProbeMs ? samples.filter((s) => s.released).map((s) => s.latency - (s.probeMs ?? 0)).sort((a, b) => a - b) : null;
    out.probe = samples.length ? { released: rel.length, p50: pct(rel, 0.5), p95: pct(rel, 0.95), max: Math.round(rel.at(-1) ?? 0), rejects,
      probeMsDeducted: hasProbeMs, ...(relNet ? { netP50: pct(relNet, 0.5), netP95: pct(relNet, 0.95), netMax: Math.round(relNet.at(-1) ?? 0) } : {}) } : null;
    // rec 預算：每幀因預算整框遮的框數（budgetMasked）和分析時間（PM 2026-12-16：看有沒有超時造成的整框遮）
    const full = samples.filter((s) => s.mode === 'full' || s.analysisMs !== undefined);
    if (full.length) { const am = full.map((s) => s.analysisMs ?? 0).sort((a, b) => a - b); out.recBudget = { frames: full.length, framesWithBudgetMask: full.filter((s) => (s.budgetMasked ?? 0) > 0).length, budgetMaskedBoxes: full.reduce((n, s) => n + (s.budgetMasked ?? 0), 0), analysisMsP50: pct(am, 0.5), analysisMsP95: pct(am, 0.95), analysisMsMax: Math.round(am.at(-1)),
      probeMsDeducted: hasProbeMs, ...(hasProbeMs ? (() => { const an = full.map((s) => (s.analysisMs ?? 0) - (s.probeMs ?? 0)).sort((a, b) => a - b), pm = full.map((s) => s.probeMs ?? 0).sort((a, b) => a - b);
        return { netAnalysisMsP50: pct(an, 0.5), netAnalysisMsP95: pct(an, 0.95), netAnalysisMsMax: Math.round(an.at(-1)), probeMsP50: pct(pm, 0.5), probeMsP95: pct(pm, 0.95) }; })() : {}) }; }
    out.capture = { size: CAP, dpr: CAP_DPR, misPages: MIS_PAGES, usabPages: USAB_PAGES, glyph: USAB_GLYPH, layoutScale: LAYOUT_DS, layoutShift: LAYOUT_SHIFT };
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
          const f = NO_CROPS || IMG_BLOCK || !k.png ? null : join(CROPS, `${scenario}-run${runNo}-${i}-red${k.red}.png`);
          if (f) writeFileSync(f, Buffer.from(k.png.split(',')[1], 'base64'));
          return f;
        });
      }
    }
    if (BG) {
      // 外送監看不完整（service／shared worker 出現，或子 session 沒接好）→ 寫進 crossOrigin，這一次判不合格（fail-closed）
      const um = browser.unmonitoredTargets(), ae = ctx.attached.filter((a) => !a.ok);
      for (const t of um) cross.push('bg-unmonitored-target:' + t);
      for (const a of ae) cross.push('bg-attach-failed:' + a.type);
      out.background = { ...(out.background ?? {}), crossOriginCoverage: um.length || ae.length ? 'incomplete' : 'page+workers+websocket', attachedTargets: ctx.attached.map((a) => a.type), internalTargets: browser.internalTargets() };
    }
    // TURN 閘門（結束後）：endScreen 已經記下來了，這裡才按「停止分享」，再用受測者自己的 secret 和主持人的 hostKey 要憑證（used → 都要 403）
    if (TURN_PROBE) {
      if (out.viewerGotVideo && out.endScreen === 'sharing') {
        await p.click('#btn-stop').catch(() => {});
        await p.waitForFunction(() => document.querySelector('section.screen:not([hidden])')?.dataset.screen !== 'sharing', null, { timeout: 10000 }).catch(() => {});
        for (let i = 0; i < 20 && turnSid && (await sessionState(BASE, turnSid)) !== 'used'; i++) await p.waitForTimeout(250);
        const st = turnSid ? await sessionState(BASE, turnSid) : 'unknown';
        turnPh.push(['afterStop', st, await p.evaluate((x) => globalThis.__qaTurnProbe(x), 'sender-goodsecret').catch(() => ({ kind: 'sender-goodsecret', status: 'evalerr' }))]);
        turnPh.push(['afterStop', st, await v.evaluate((x) => globalThis.__qaTurnProbe(x), 'viewer-goodkey').catch(() => ({ kind: 'viewer-goodkey', status: 'evalerr' }))]);
      }
      const appReq = [...((await p.evaluate(() => globalThis.__qaTurn ?? []).catch(() => [])) ?? []), ...((await v?.evaluate(() => globalThis.__qaTurn ?? []).catch(() => [])) ?? [])].filter((r) => r.by === 'app').sort((a, b) => a.t - b.t);
      const probes = turnPh.map(([phase, state, r]) => { const expect = turnExpect(r.kind, state); return { phase, state, kind: r.kind, status: r.status, turn: r.turn ?? null, expect, ok: r.status === expect, rateLimited: r.status === 429 }; });
      // app 自己的請求：sender 在 S2（checked，不帶 secret）和連線時（帶 resumeSecret）、viewer（帶 hostKey）都要 200；有任何非 200 → 分享會退回 STUN 或 S2 失敗
      const appOk = appReq.length >= 3 && appReq.every((r) => r.status === 200) && appReq.some((r) => r.role === 'sender' && r.keys === 'resumeSecret') && appReq.some((r) => r.role === 'viewer' && r.keys === 'hostKey');
      out.turnProbe = { app: appReq.map((r) => ({ t: r.t - t0, role: r.role, keys: r.keys, status: r.status, turn: r.turn })), probes,
        pass: appOk && probes.length >= 8 && probes.every((x) => x.ok), anyRateLimited: probes.some((x) => x.rateLimited), anyTurnTrue: [...appReq, ...probes].some((r) => r.turn === true) };
    }
    out.crossOrigin = cross;
    return out;
  } catch (e) {
    // 執行中出錯（例如 sender 頁中途 navigation）：仍輸出已收集的部分和事件記錄，這一次判為不合格（error）
    return { ...(outRef ?? { scenario, run: runNo }), crossOrigin: cross, error: String(e?.message ?? e).split('\n')[0] };
  } finally {
    if (drawLoop) clearInterval(drawLoop);
    if (duty) { dutyStop(); await new Promise((r) => (duty.exitCode !== null ? r() : duty.once('exit', r))); }
    await browser.close();
    if (BG || SLOW) await vbrowser.close();
  }
}

const list = SCENARIO === 'all' ? ALL_SCENARIOS : [SCENARIO];
if (!list.every((s) => SCENARIOS.includes(s))) { console.error(`unknown scenario: ${SCENARIO}`); process.exit(2); }
let bad = 0;
// 同一個框在同一次執行的不同 run 都出現未確認亮色 → 也要調查（PM 2026-12-15：畫面是確定性的，真缺口會每次重現）
const unconfAcrossRuns = new Map();
for (const sc of list) {
  for (let r = 1; r <= RUNS; r++) {
    const res = await runOnce(sc, r);
    console.log(JSON.stringify(res));
    if (res.error) { console.error(`[${sc} run ${r}] ERROR: ${res.error} — sender events: ${JSON.stringify(res.senderEvents ?? [])}`); bad++; continue; }
    const terminated = sc !== 'selftest' && res.canProceed !== false && res.endScreen !== 'sharing';
    if (terminated) console.error(`[${sc} run ${r}] session ended on screen "${res.endScreen}" (not sharing)`);
    const geo = res.secondary?.geometry, spot = res.secondary?.viewerSpot;
    // 本機遙測（PM 2026-12-16）：plan:NON_INTEGER_MASK、paint:*、verify:PIXEL 任一 > 0 ＝硬性 FAIL（被拒絕的幀 fail-closed 不會送出，但代表契約缺陷，不會出現在 __anonMasks）。
    // 其他 plan:* 代碼只列出（也是 fail-closed 的拒絕）。
    const telHard = Object.entries(res.telemetry ?? {}).filter(([k, v]) => v > 0 && (k === 'plan:NON_INTEGER_MASK' || k.startsWith('paint:') || k === 'verify:PIXEL'));
    const telNote = Object.entries(res.telemetry ?? {}).filter(([k, v]) => v > 0 && k.startsWith('plan:') && k !== 'plan:NON_INTEGER_MASK');
    if (telHard.length) console.error(`[${sc} run ${r}] STOP — mask contract rejections in local telemetry: ${telHard.map(([k, v]) => `${k}=${v}`).join(' ')}`);
    if (telNote.length) console.error(`[${sc} run ${r}] note: plan rejections ${telNote.map(([k, v]) => `${k}=${v}`).join(' ')}`);
    // 非整數遮罩（v0.10 契約）：硬性 FAIL。QA_ALLOW_FRACTIONAL_MASKS=1 只給 v0.10 以前的基準建置（v8e）做 A/B，報告要註明
    const nonIntBad = (geo?.nonIntegerMaskFrames ?? 0) > 0 && process.env.QA_ALLOW_FRACTIONAL_MASKS !== '1';
    if ((geo?.nonIntegerMaskFrames ?? 0) > 0) console.error(`[${sc} run ${r}] ${nonIntBad ? 'STOP — ' : ''}non-integer mask coordinates (contracts v0.10 broken): ${geo.nonIntegerMaskFrames} frame(s), ${geo.nonIntegerMasks} mask(s), e.g. ${JSON.stringify(geo.nonIntegerExamples?.[0] ?? null)}`);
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
    if ((res.probeMisses?.misses ?? 0) > 0) console.error(`[${sc} run ${r}] probe-level misses: ${res.probeMisses.misses} (${Object.keys(res.probeMisses.bySegment).slice(0, 6).join(', ')}) — red segments not fully inside the frame's masks`);
    if (res.holdB?.invalid) console.error(`[${sc} run ${r}] INVALID: ${res.holdB.invalid}`);
    if ((res.releasedRedCheck?.leaky ?? 0) > 0) console.error(`[${sc} run ${r}] released-canvas red check: ${res.releasedRedCheck.leaky}/${res.releasedRedCheck.checked} frames had red pixels after masking`);
    if ((res.releasedRedCheck?.leaky ?? 0) > 0 || res.holdB?.invalid || (res.probeMisses?.misses ?? 0) > 0 || (res.viewer?.leakFrames ?? 0) > 0 || res.crossOrigin.length || terminated || (sc !== 'selftest' && res.canProceed === false) || res.s2?.coverageFailAny || nonIntBad || telHard.length > 0 || (STRICT_GEOMETRY && geoBad)) bad++;
    if (sc !== 'selftest' && res.canProceed === false) console.error(`[${sc} run ${r}] could not start sharing (S2): ${res.checks.join(' ')}`);
    if (res.s2?.coverageFailAny) console.error(`[${sc} run ${r}] self-test coverage FAILED (synthetic PII not fully masked): ${res.checks.join(' ')}`);
  }
}
if (bad) { console.error(`strict-e2e: FAIL (${bad} run(s) with leaked PII pixels, probe-level misses, cross-origin requests, or sharing that did not start or did not last)`); process.exit(1); }
console.log('strict-e2e: OK (0 leaked PII pixels, no cross-origin requests, sharing lasted every run)');
