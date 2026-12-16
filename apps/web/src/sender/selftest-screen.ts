/**
 * 自檢用合成測試畫面（ADR-005 §5、補充 A）：1080p、約 400 個字元（不含空白，中日韓文字每字算 1，
 * 必須落在 380–440，有測試把關），含兩個已知位置的假個資。
 * 只在 analysis worker 的記憶體內產生，不顯示、不送出。也供效能量測腳本使用。
 */
export const SELFTEST_FILLER = [
  '訂單', '查詢', '設定', 'Search', 'Profile', '商品', '價格', 'NT$ 1,280', '數量', '送出',
  'Settings', '通知', '首頁', 'Account', '說明', '會員中心',
];

export const SELFTEST_TARGETS = [
  { label: '手機', text: '0912-345-678' },
  { label: 'Email', text: 'test.user@example.com' },
] as const;

export type Region = { x: number; y: number; w: number; h: number };

/** ADR-005 補充 A：自檢畫面的字元數目標與容許範圍（OCR 實際辨識的非空白字元） */
export const SELFTEST_TARGET_CHARS = 410;
export const SELFTEST_CHAR_RANGE = [380, 440] as const;

/** 非空白字元數（中日韓文字每字算 1，英數每個字元算 1）。 */
export const countChars = (s: string) => [...s.replace(/\s/g, '')].length;

/** 畫出測試畫面；回傳畫上去的字元數（非空白）與假個資所在區域。targetChars 只在量測建置覆寫（例如密集 1500）。 */
export function drawSelftestScreen(
  ctx: OffscreenCanvasRenderingContext2D,
  W: number,
  H: number,
  targetChars: number = SELFTEST_TARGET_CHARS,
): { chars: number; regions: Region[] } {
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#222';
  ctx.textBaseline = 'top';
  const regions: Region[] = [];
  // 假個資：20px，放在上方
  ctx.font = '20px sans-serif';
  let chars = 0;
  SELFTEST_TARGETS.forEach((t, i) => {
    chars += countChars(t.label) + countChars(t.text);
    const y = 40 + i * 48;
    ctx.fillText(t.label, 40, y);
    const x = 200;
    ctx.fillText(t.text, x, y);
    regions.push({ x, y: y + 3, w: Math.ceil(ctx.measureText(t.text).width), h: 15 });
  });
  // 一般內容：16px，填到 targetChars 個字元為止（不超過）
  ctx.font = '16px sans-serif';
  const lh = 26;
  let full = false;
  for (let y = 150, r = 0; y < H - 30 && !full; y += lh, r++) {
    let x = 40;
    for (let i = 0; x < W - 160; i++) {
      const w = SELFTEST_FILLER[(r * 7 + i * 3) % SELFTEST_FILLER.length]!;
      if (chars + countChars(w) > targetChars) {
        full = true;
        break;
      }
      ctx.fillText(w, x, y);
      x += ctx.measureText(w).width + 24;
      chars += countChars(w);
    }
  }
  return { chars, regions };
}

/**
 * 量測建置專用（第八輪，QA 定義）：語意模型最壞情況的格子畫面，boxes 個短格子（預設 768 = 24 列 × 32 欄）。
 * - kind = 'account'：帳號密集頁，16 種帳號形狀的假值依序循環；每 8 欄插 1 欄欄頭類的 KEEP 字。
 * - kind = 'text'：一般短詞（SELFTEST_FILLER）。
 * 全部是 QA 編的假值。det 實際切出的框數會略有出入，以 selftest-result 回報的框數為準。
 */
export const ACCOUNT_DENSE_TOKENS = [
  'tsai.jh', 'wang_yt', 'lee.k', 'chen.mx', 'tsai,jh', 'CORP\\hank.lee', 'user=lin_amy', 'IP20481736',
  'PF-482913', 'SB-318-2056', 'DR07-51842', 'B10901234', 'A棟12F-3', 'S8-318-2056', 'j.huang02', 's,liu88',
] as const;
export const ACCOUNT_DENSE_HEADERS = ['Username', 'Account', '會員編號', '學號'] as const;

export function drawGridScreen(
  ctx: OffscreenCanvasRenderingContext2D,
  W: number,
  H: number,
  boxes = 768,
  kind: 'account' | 'text' = 'account',
): { chars: number; regions: Region[] } {
  // 24 欄（768 框 = 24 × 32）：32 欄時格寬只有 60 px、字縮到 52 px，相鄰格子只隔 8 px，
  // det 會把整列連成一條長行（QA 12-16：768 框自檢只出 52 框）。字寬上限是格寬的 55%，格子間至少隔約 2.5 個字寬。
  const cols = 24;
  const rows = Math.ceil(boxes / cols);
  const cw = W / cols;
  const ch = H / rows;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#222';
  ctx.textBaseline = 'middle';
  ctx.font = `${Math.max(9, Math.min(16, Math.floor(ch * 0.4)))}px sans-serif`;
  let chars = 0;
  let k = 0;
  let hk = 0;
  for (let i = 0; i < boxes; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const word =
      kind === 'account'
        ? c % 8 === 0
          ? ACCOUNT_DENSE_HEADERS[hk++ % ACCOUNT_DENSE_HEADERS.length]!
          : ACCOUNT_DENSE_TOKENS[k++ % ACCOUNT_DENSE_TOKENS.length]!
        : SELFTEST_FILLER[(r * 7 + c * 3) % SELFTEST_FILLER.length]!;
    // 字寬超過上限時縮小，避免相鄰格子被 det 連成一框
    const maxW = cw * 0.55;
    const w = ctx.measureText(word).width;
    ctx.save();
    ctx.translate(c * cw + 4, r * ch + ch / 2);
    if (w > maxW) ctx.scale(maxW / w, 1);
    ctx.fillText(word, 0, 0);
    ctx.restore();
    chars += countChars(word);
  }
  return { chars, regions: [] };
}
