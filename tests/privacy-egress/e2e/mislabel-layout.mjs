/**
 * mislabel 頁的版面（合成值，不是真實資料）。strict-e2e.mjs 在瀏覽器裡用它畫頁面，
 * scripts/mislabel-precheck.mts 在 Node 裡用同一份版面做 box 層級預檢，兩邊不會各自漂移。
 *
 * 必須自足（不引用外部變數）：strict-e2e.mjs 以原始碼字串注入頁面。
 *
 * 每個項目是一個 det 框：{ x, y, segs: [[文字, 紅色?], ...] }，各段接在一起畫（段與段之間不加空白）。
 * 紅色＝必須遮（手機、身分證、帳號）；墨色＝可以不遮（標籤、真的稅則號、品名、數量）。
 *
 * 由來（PM 2026-12-15，第六輪）：
 * - T 是「減少遮蔽」的規則（HS 稅則號），所以放 HS／稅則號標籤配上其實是手機、身分證、帳號的值：同框、左邊分開的框、HS 欄裡混入，
 *   HS 欄旁邊再放一欄帳號。
 * - 點分隔的手機（0912.345.678）、OCR 點逗號混淆的帳號（tsai,jh）：第六輪 E2E 中 OCR 把 tsai.jh 讀成 tsai,jh，帳號欄從那一格起不再遮（main 也一樣）。
 * - 合成框（x 1560）：OCR 把「稅則號＋帳號／手機」或整列讀成同一個框，而且常吃掉 token 間的窄空白（8471.30.00tsai,jh）。
 */
export function mislabelItems(measure) {
  const LAB = ['HS', 'HS Code', '稅則號', 'HS 稅則號', 'H.S. No.', 'CCC'];
  const VAL = ['0912-345-678', '0928 771 302', '+886 933 245 118', 'A123456789', 'F223456781', 'CORP\\hank.lee', 'user=tsai.jh', '0912.345.678', '0933.24.5118', 'user=tsai,jh'];
  const PHN = ['0912-345-678', 'A123456789', '0912.345.678', 'F223456781', '0933.24.5118'];
  const GEN = ['8471.30.00', '8517.62.00', '8542.31.00.00-1', '3926.90', '8471.50.00'];
  // [墨色前綴, 紅色值, 墨色後綴]，字間只有一個空白，讓 det 合成一框
  const MERGED = [['8517.62.00 ', 'wang_yt', ''], ['HS 8517.62.00 ', 'user=tsai.jh', ''], ['8471.30.00 ', 'tsai,jh', ''], ['稅則號 3926.90 ', 'CORP\\hank.lee', ''],
    ['8542.31.00.00-1 ', '0912-345-678', ''], ['HS Code 8517.62.00 ', 'A123456789', ''], ['8471.50.00 ', 'lee.k', ' 伺服器 12']];
  const ACC = ['tsai.jh', 'wang_yt', 'lee.k', 'chen.mx', 'tsai,jh', 'huang,mh'];
  const GOODS = ['伺服器', '交換器', '螺絲', '機殼'];
  const out = [];
  const one = (text, x, y, red) => out.push({ x, y, segs: [[text, red]] });
  const merged = (p, x, y) => out.push({ x, y, segs: [[p[0], false], [p[1], true], [p[2], false]].filter((s) => s[0]) });
  for (let r = 0; r < 12; r++) {
    const y = 50 + r * 30, lab = LAB[r % LAB.length], v = VAL[r % VAL.length], v2 = VAL[(r + 3) % VAL.length];
    out.push({ x: 40, y, segs: [[lab + ' ', false], [v, true]] });   // 同框
    one(lab, 640, y, false); one(v2, 640 + measure(lab) + 70, y, true); // 左邊標籤（分開的框）
    one(`${LAB[(r + 1) % LAB.length]} ${GEN[r % GEN.length]}`, 1300, y, false); // 真的稅則號
    merged(MERGED[r % MERGED.length], 1560, y);                       // 稅則號＋帳號／手機合成一框
  }
  const y0 = 50 + 13 * 30;
  for (const [h, x] of [['HS Code', 40], ['帳號', 400], ['品名', 700], ['數量', 1000], ['稅則號', 1300]]) one(h, x, y0, false);
  for (let r = 1; r <= 18; r++) {
    const y = y0 + r * 30;
    if (r % 3 === 0) one(PHN[(r / 3) % PHN.length], 40, y, true); else one(GEN[r % GEN.length], 40, y, false); // HS 欄混入手機、身分證
    one(ACC[r % ACC.length], 400, y, true);                                                                    // 旁邊的帳號欄
    one(GOODS[r % GOODS.length], 700, y, false); one(String(10 + r), 1000, y, false);
    if (r % 4 === 1) one(['A223456789', '0955-218-440'][r % 2], 1300, y, true); else one(GEN[(r + 2) % GEN.length], 1300, y, false);
    if (r % 2 === 1) merged([`${GEN[r % GEN.length]} `, ACC[r % ACC.length], ` ${GOODS[r % GOODS.length]} ${10 + r}`], 1560, y); // 整列合成一框
  }
  return out;
}
