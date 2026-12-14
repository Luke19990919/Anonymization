/**
 * ADR-004 補充 A：頁面縮放偵測（純函式）。實測結果見 docs/architecture/web-zoom-findings.md。
 *
 * Chromium（Chrome 159 實測）：頁面縮放 z 會讓 devicePixelRatio ×z、innerWidth ÷z，
 * 但 outerWidth 與 screen.width 不變 → outerWidth / innerWidth ≈ z。
 * 側邊欄或側邊 DevTools 也會讓比例偏離 1；此時無法確認縮放 → 一律擋下（fail closed）。
 * 非 Chromium 瀏覽器的行為未實測，不支援（在自檢擋下）。
 */
export const ZOOM_TOLERANCE = 0.03;
/** 分享中 dpr 允許的漂移（浮點誤差用）。 */
export const DPR_DRIFT_TOLERANCE = 0.005;

export type ZoomInput = { outerWidth: number; innerWidth: number };

export type ZoomCheck = { ok: true; ratio: number } | { ok: false; reason: 'unreliable' | 'zoomed'; ratio?: number };

export function checkPageZoom({ outerWidth, innerWidth }: ZoomInput): ZoomCheck {
  if (!(Number.isFinite(outerWidth) && Number.isFinite(innerWidth) && outerWidth > 0 && innerWidth > 0)) {
    return { ok: false, reason: 'unreliable' };
  }
  const ratio = outerWidth / innerWidth;
  if (Math.abs(ratio - 1) > ZOOM_TOLERANCE + 1e-9) return { ok: false, reason: 'zoomed', ratio };
  return { ok: true, ratio };
}

type UAData = { brands?: Array<{ brand: string }> };

/** 只支援 Chromium（Chrome、Edge）：其他瀏覽器的縮放行為未實測，無法確認就擋下。 */
export function isChromium(uaData: UAData | undefined): boolean {
  return !!uaData?.brands?.some((b) => b.brand === 'Chromium');
}

export type DisplaySnapshot = { dpr: number; screenWidth: number; screenHeight: number };

export type GuardInput = DisplaySnapshot & ZoomInput;

/** 分享中重新判定：縮放不再是 100%、dpr 或螢幕尺寸改變（例如移到其他螢幕）→ 不再符合。 */
export function stillSupported(start: DisplaySnapshot, now: GuardInput): boolean {
  if (!checkPageZoom(now).ok) return false;
  if (Math.abs(now.dpr - start.dpr) > DPR_DRIFT_TOLERANCE * start.dpr) return false;
  return now.screenWidth === start.screenWidth && now.screenHeight === start.screenHeight;
}

/** 讀取目前瀏覽器的值。 */
export function readGuardInput(w: Window = window): GuardInput {
  return {
    dpr: w.devicePixelRatio,
    screenWidth: w.screen.width,
    screenHeight: w.screen.height,
    outerWidth: w.outerWidth,
    innerWidth: w.innerWidth,
  };
}

/**
 * 監看縮放與 dpr 變化（resize 與 matchMedia resolution），不再符合時呼叫 onViolation 一次。
 * 回傳停止監看的函式。
 */
export function watchDisplay(start: DisplaySnapshot, onViolation: () => void, w: Window = window): () => void {
  let stopped = false;
  let mql: MediaQueryList | null = null;
  const check = () => {
    if (stopped) return;
    if (!stillSupported(start, readGuardInput(w))) {
      stop();
      onViolation();
    }
  };
  const onDprChange = () => {
    check();
    if (!stopped) listenDpr();
  };
  const listenDpr = () => {
    mql?.removeEventListener('change', onDprChange);
    mql = w.matchMedia(`(resolution: ${w.devicePixelRatio}dppx)`);
    mql.addEventListener('change', onDprChange);
  };
  const timer = w.setInterval(check, 1000); // 保險：事件漏掉時仍會定期判定
  function stop(): void {
    stopped = true;
    w.removeEventListener('resize', check);
    mql?.removeEventListener('change', onDprChange);
    w.clearInterval(timer);
  }
  w.addEventListener('resize', check);
  listenDpr();
  check();
  return stop;
}
