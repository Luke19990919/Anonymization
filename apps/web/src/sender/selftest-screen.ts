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
