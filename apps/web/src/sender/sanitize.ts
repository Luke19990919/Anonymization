import type { MaskRect, PageContext } from '@anon/privacy-core';

/**
 * classify 的頁面上下文。dpiScale 必須和 planMasks 用同一個值：分析影格中 1pt 的像素數 = dpr × s（ADR-004、contracts v0.7）。
 */
export function analysisContext(frameWidth: number, frameHeight: number, dpiScale: number): PageContext {
  return { frameWidth, frameHeight, dpiScale, locale: 'zh-TW' };
}

type Ctx = OffscreenCanvasRenderingContext2D;

/** 在 ctx 上以不透明純色填滿每個遮罩。 */
export function paintMasks(ctx: Ctx, masks: readonly MaskRect[], rgb: readonly [number, number, number]): void {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
  for (const m of masks) ctx.fillRect(m.rect.x, m.rect.y, m.rect.w, m.rect.h);
  ctx.restore();
}

/** 抽樣驗證：每個遮罩的四角與中心像素都必須是不透明遮蔽色。 */
export function verifyMasks(ctx: Ctx, masks: readonly MaskRect[], rgb: readonly [number, number, number]): boolean {
  for (const m of masks) {
    const { x, y, w, h } = m.rect;
    const pts: Array<[number, number]> = [
      [x, y],
      [x + w - 1, y],
      [x, y + h - 1],
      [x + w - 1, y + h - 1],
      [x + Math.floor(w / 2), y + Math.floor(h / 2)],
    ];
    for (const [px, py] of pts) {
      const d = ctx.getImageData(px, py, 1, 1).data;
      if (d[0] !== rgb[0] || d[1] !== rgb[1] || d[2] !== rgb[2] || d[3] !== 255) return false;
    }
  }
  return true;
}
