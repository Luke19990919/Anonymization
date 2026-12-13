/**
 * 自檢用合成測試畫面（ADR-005 §5）：1080p、約 400 字，含兩個已知位置的假個資。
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

/** 畫出測試畫面；回傳大約字數與假個資所在區域。 */
export function drawSelftestScreen(
  ctx: OffscreenCanvasRenderingContext2D,
  W: number,
  H: number,
  targetWords = 400,
): { words: number; regions: Region[] } {
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#222';
  ctx.textBaseline = 'top';
  const regions: Region[] = [];
  // 假個資：20px，放在上方
  ctx.font = '20px sans-serif';
  SELFTEST_TARGETS.forEach((t, i) => {
    const y = 40 + i * 48;
    ctx.fillText(t.label, 40, y);
    const x = 200;
    ctx.fillText(t.text, x, y);
    regions.push({ x, y: y + 3, w: Math.ceil(ctx.measureText(t.text).width), h: 15 });
  });
  // 一般內容：16px，填到約 targetWords 個字
  ctx.font = '16px sans-serif';
  let words = SELFTEST_TARGETS.length * 2;
  const lh = 26;
  for (let y = 150, r = 0; y < H - 30 && words < targetWords; y += lh, r++) {
    let x = 40;
    for (let i = 0; x < W - 160 && words < targetWords; i++) {
      const w = SELFTEST_FILLER[(r * 7 + i * 3) % SELFTEST_FILLER.length]!;
      ctx.fillText(w, x, y);
      x += ctx.measureText(w).width + 24;
      words++;
    }
  }
  return { words, regions };
}
