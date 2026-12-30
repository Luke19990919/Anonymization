/**
 * 建置後檢查（PM 12-16）：正式建置（VITE_PERF_PROBE 沒開）的 dist 不得含任何量測程式或字串。
 * 特別是 VITE_PERF_SEMANTIC_UNBOUND（跳過規則指紋比對）的程式路徑：在正式建置裡出現就讓建置失敗。
 * 部署前也要跑：`node scripts/check-dist-probe.mjs dist`（量測建置不得部署到 staging）。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 量測建置才有的標記：探針全域、故障注入、UNBOUND。 */
// REC_FAULT／rec_fault／halfbudget／random30：rec 跳過的故障注入（PM 12-16，量測建置限定）
// probeScope：v1 範圍的探針計數（QA 12-17：正式建置不得出現；worker 裡的每一處都包在 VITE_PERF_PROBE 常數裡）
// probeStages、probeClock、PERF_LIGHT：逐幀的階段耗時與 F1、worker 的時間點、輕量探針模式（QA 12-18；同樣只在量測建置）
// probeSkipped、skippedRects：rec 沒跑過的框的幾何（QA 12-18 量 nosplit 鄰框範圍；只在量測建置）。__anonPerf 的 scope 欄位字太常見不能當標記，它的值 result.probeScope 已由 probeScope 標記擋住
// probeInputRects：v1.8b 輸入框外框的幾何和排除計數（只在量測建置；__anonMasks 的 inputRects 欄位的值 result.probeInputRects 帶這個標記）
export const PROBE_MARKERS = ['UNBOUND', 'VITE_PERF', '__anon', 'probe_fault', 'PROBE_FAULT', 'semantic-missing', 'REC_FAULT', 'rec_fault', 'halfbudget', 'random30', 'REC_SWEEP', 'PERF_NOTEXT', 'probeScope', 'probeStages', 'probeClock', 'PERF_LIGHT', 'probeSkipped', 'skippedRects', 'probeInputRects'];

const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));

/** 回傳 [{ file, marker }]；只看文字資產（js、mjs、html、css、json）。 */
export function findProbeMarkers(dir) {
  const hits = [];
  for (const p of walk(dir)) {
    if (!/\.(m?js|html|css|json)$/.test(p)) continue;
    const s = readFileSync(p, 'utf8');
    for (const m of PROBE_MARKERS) if (s.includes(m)) hits.push({ file: p, marker: m });
  }
  return hits;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const dir = process.argv[2] ?? 'dist';
  if (process.env.VITE_PERF_PROBE === '1') {
    console.log('[check-dist-probe] probe build: skipped (probe builds must never be deployed)');
  } else {
    const hits = findProbeMarkers(dir);
    if (hits.length) {
      for (const h of hits) console.error(`[check-dist-probe] production build contains probe marker "${h.marker}": ${h.file}`);
      process.exit(1);
    }
    console.log('[check-dist-probe] ok');
  }
}
