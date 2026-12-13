/**
 * ADR-004：網頁版支援的螢幕規格（純函式）。
 * 守住的是小字辨識能力：分析影格中的字形不得小於基準（1920×1080、縮放 100%）。
 */
export const ANALYSIS_PIXEL_BUDGET = 1920 * 1080;
/** screen.width×dpr 與擷取寬度允許的相對誤差。 */
export const DPR_CONSISTENCY_TOLERANCE = 0.02;

export type DisplayInput = {
  /** 擷取影格實體像素（track.getSettings()） */
  width: number;
  height: number;
  /** window.devicePixelRatio */
  dpr: number;
  /** window.screen.width（CSS px） */
  screenWidth: number;
};

export type DisplayPlan =
  | {
      ok: true;
      /** 縮放係數 s */
      scale: number;
      analysisWidth: number;
      analysisHeight: number;
      /** planMasks 的 dpiScale = dpr × s */
      dpiScale: number;
    }
  | { ok: false; reason: 'invalid' | 'too_small_text' | 'dpr_mismatch'; scale?: number };

const EPS = 1e-9;

export function planDisplay({ width, height, dpr, screenWidth }: DisplayInput): DisplayPlan {
  if (![width, height, dpr, screenWidth].every((v) => Number.isFinite(v) && v > 0)) return { ok: false, reason: 'invalid' };
  // 一致性：無法確認 dpr（例如分享另一個螢幕、多螢幕）就擋
  const expected = Math.round(screenWidth * dpr);
  if (Math.abs(expected - width) / width > DPR_CONSISTENCY_TOLERANCE) return { ok: false, reason: 'dpr_mismatch' };
  const scale = Math.min(1, Math.sqrt(ANALYSIS_PIXEL_BUDGET / (width * height)));
  if (scale * dpr < 1 - EPS) return { ok: false, reason: 'too_small_text', scale };
  return {
    ok: true,
    scale,
    analysisWidth: Math.round(width * scale),
    analysisHeight: Math.round(height * scale),
    dpiScale: dpr * scale,
  };
}

/** 顯示縮放的建議級距（%）。 */
export const SCALE_STEPS = [125, 150, 175, 200, 225, 250, 300] as const;

/**
 * 文字太小時建議的系統縮放：1/s 換成百分比，往上取到 SCALE_STEPS 其中一級。
 * 調整系統縮放不改變實體像素，所以 s 不變；需要 dpr ≥ 1/s。
 */
export function requiredScalePercent(scale: number): number {
  const need = 100 / scale - 1e-6;
  return SCALE_STEPS.find((v) => v >= need) ?? 300;
}
