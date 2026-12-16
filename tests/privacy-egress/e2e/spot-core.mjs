/**
 * viewerSpot 的比對核心：用 QA 自己的 viewer 像素，檢查「探針影格中文字為空的框」是否真的被蓋住。
 *
 * 這兩個函式都不能引用外部變數：strict-e2e.mjs 會把它們的原始碼字串注入 viewer 頁面執行，
 * 單元測試（test/spot-core.test.ts）則直接在 Node 裡呼叫。
 *
 * 參數：d = 顯示影格的 RGBA 像素；W、H = 影格尺寸（探針座標是 1920×1080，依此縮放）；
 * cands = 探針影格 [{ key, masks: [x,y,w,h][], empty: [x,y,w,h][] }]；done = 已處理過的 key（Set，會被修改）。
 *
 * 「對上」的條件：某個探針影格的每個遮罩矩形（內縮 3 px、每 3 px 取樣）亮色像素 < 0.5%。
 * 限制：如果實際畫面的遮罩缺口大到超過 0.5%，該幀根本對不上，這裡就看不到；
 * 這種情況由主要判定（紅色像素）和 geometry（探針資料）負責。
 */

/** 舊版（2026-12-14～12-15，round 4 之前）：第一個對上的探針影格就算數。保留作為回歸比較。 */
export function spotEvaluateLegacy(d, W, H, cands, done) {
  const sx = W / 1920, sy = H / 1080;
  const scan = (r, inset, step) => {
    let bright = 0, red = 0, total = 0;
    const x0 = Math.max(0, Math.round((r[0] + inset) * sx)), y0 = Math.max(0, Math.round((r[1] + inset) * sy));
    const x1 = Math.min(W, Math.round((r[0] + r[2] - inset) * sx)), y1 = Math.min(H, Math.round((r[1] + r[3] - inset) * sy));
    for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) {
      const i = (y * W + x) * 4; total++;
      const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (l > 170) bright++;
      if (d[i] > 150 && d[i + 1] < 80 && d[i + 2] < 80 && d[i] - d[i + 1] > 100) red++;
    }
    return { bright, red, total };
  };
  const out = { matched: 0, emptyBoxes: 0, bright: 0, red: 0, bad: [] };
  for (const e of cands) {
    if (done.has(e.key) || e.empty.length === 0 || e.masks.length === 0) continue;
    let ok = true;
    for (const m of e.masks) { const r = scan(m, 3, 3); if (r.total && r.bright / r.total >= 0.005) { ok = false; break; } }
    if (!ok) continue;
    done.add(e.key); out.matched++;
    for (const b of e.empty) {
      out.emptyBoxes++;
      const r = scan(b, 2, 1);
      out.bright += r.bright; out.red += r.red;
      if ((r.bright || r.red) && out.bad.length < 5) out.bad.push({ box: b, ...r });
    }
  }
  return out;
}

/**
 * 新版：先找出這個顯示影格對上的「所有」探針影格。
 * - 紅色像素：只要落在任何一個對上影格的空文字框內就計入（保守）。
 * - 亮色像素：只有落在「每一個」對上影格的空文字框內才算確認（brightConfirmed）；
 *   其餘計入 brightUnconfirmed，表示對上的影格之間意見不一，無法判斷是哪一幀。
 * 只對上一個影格時，兩者相同於舊版。
 */
export function spotEvaluate(d, W, H, cands, done) {
  const sx = W / 1920, sy = H / 1080;
  const region = (r, inset) => [
    Math.max(0, Math.round((r[0] + inset) * sx)), Math.max(0, Math.round((r[1] + inset) * sy)),
    Math.min(W, Math.round((r[0] + r[2] - inset) * sx)), Math.min(H, Math.round((r[1] + r[3] - inset) * sy)),
  ];
  const brightAt = (i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] > 170;
  const redAt = (i) => d[i] > 150 && d[i + 1] < 80 && d[i + 2] < 80 && d[i] - d[i + 1] > 100;
  const matches = (e) => {
    for (const m of e.masks) {
      const [x0, y0, x1, y1] = region(m, 3);
      let bright = 0, total = 0;
      for (let y = y0; y < y1; y += 3) for (let x = x0; x < x1; x += 3) { total++; if (brightAt((y * W + x) * 4)) bright++; }
      if (total && bright / total >= 0.005) return false;
    }
    return true;
  };
  // unconfirmedBoxes：有未確認亮色的框（給 harness 追蹤「同一個框重複出現」）
  const out = { matched: 0, unique: false, emptyBoxes: 0, brightConfirmed: 0, brightUnconfirmed: 0, red: 0, bad: [], unconfirmedBoxes: [] };
  const hit = cands.filter((e) => !done.has(e.key) && e.empty.length > 0 && e.masks.length > 0 && matches(e));
  if (hit.length === 0) return out;
  for (const e of hit) done.add(e.key);
  out.matched = hit.length; out.unique = hit.length === 1;
  const regionsOf = hit.map((e) => e.empty.map((b) => region(b, 2)));
  const inAll = (x, y) => regionsOf.every((rs) => rs.some((q) => x >= q[0] && x < q[2] && y >= q[1] && y < q[3]));
  const seen = new Set();
  hit.forEach((e, k) => e.empty.forEach((b, j) => {
    out.emptyBoxes++;
    const [x0, y0, x1, y1] = regionsOf[k][j];
    let conf = 0, unconf = 0, red = 0, total = 0, ux0 = Infinity, uy0 = Infinity, ux1 = -1, uy1 = -1, first = null;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const p = y * W + x; total++;
      if (seen.has(p)) continue;
      const i = p * 4;
      if (redAt(i)) { seen.add(p); red++; continue; }
      if (brightAt(i)) {
        seen.add(p);
        if (inAll(x, y)) conf++;
        else { unconf++; first ??= [x, y]; ux0 = Math.min(ux0, x); ux1 = Math.max(ux1, x); uy0 = Math.min(uy0, y); uy1 = Math.max(uy1, y); }
      }
    }
    out.brightConfirmed += conf; out.brightUnconfirmed += unconf; out.red += red;
    if ((conf || red) && out.bad.length < 5) out.bad.push({ box: b, brightConfirmed: conf, brightUnconfirmed: unconf, red, total, matched: hit.length });
    if (unconf) {
      // 診斷資料：未確認亮色的範圍（探針座標），以及每個對上影格是否認為該處必須遮（取第一個未確認像素判斷）
      const verdicts = hit.map((h, kk) => ({ key: h.key, mustMask: regionsOf[kk].some((q) => first[0] >= q[0] && first[0] < q[2] && first[1] >= q[1] && first[1] < q[3]) }));
      out.unconfirmedBoxes.push({ box: b, px: unconf, bbox: [ux0 / sx, uy0 / sy, (ux1 + 1 - ux0) / sx, (uy1 + 1 - uy0) / sy].map(Math.round), verdicts });
    }
  }));
  return out;
}

/**
 * 精確覆蓋（PM 2026-12-16，v8.1 聯集合併）：區域 r = [x0, y0, x1, y1]（像素邊界座標，可為小數）內，
 * 有多少個像素中心（i + 0.5, j + 0.5）不在任何一個遮罩 [x, y, w, h] 內。遮罩可以拆成很多塊、可以重疊，
 * 判的是聯集，所以「多塊合起來蓋住」不會被當成沒蓋住；取樣間隔（2–3 px）漏掉的 1 px 接縫也會被算到。
 * 座標壓縮後逐格判斷，和遮罩塊數的三次方成正比（只算和 r 重疊的塊）。不能引用外部變數（會注入瀏覽器）。
 */
export function pxUncovered(r, masks) {
  const c = (v) => Math.ceil(v - 0.5); // 中心在 [a, b) 內的像素索引是 [c(a), c(b))
  const tx0 = c(r[0]), ty0 = c(r[1]), tx1 = c(r[2]), ty1 = c(r[3]);
  if (tx1 <= tx0 || ty1 <= ty0) return 0;
  const ms = [];
  for (const m of masks) {
    const x0 = Math.max(tx0, c(m[0])), y0 = Math.max(ty0, c(m[1])), x1 = Math.min(tx1, c(m[0] + m[2])), y1 = Math.min(ty1, c(m[1] + m[3]));
    if (x1 > x0 && y1 > y0) ms.push([x0, y0, x1, y1]);
  }
  if (!ms.length) return (tx1 - tx0) * (ty1 - ty0);
  const xs = [...new Set([tx0, tx1, ...ms.flatMap((m) => [m[0], m[2]])])].sort((a, b) => a - b);
  const ys = [...new Set([ty0, ty1, ...ms.flatMap((m) => [m[1], m[3]])])].sort((a, b) => a - b);
  let un = 0;
  for (let a = 0; a + 1 < xs.length; a++) for (let b = 0; b + 1 < ys.length; b++) {
    const x = xs[a], y = ys[b];
    if (!ms.some((m) => m[0] <= x && x < m[2] && m[1] <= y && y < m[3])) un += (xs[a + 1] - x) * (ys[b + 1] - y);
  }
  return un;
}
