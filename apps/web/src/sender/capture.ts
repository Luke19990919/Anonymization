/**
 * 擷取模組：只負責 getDisplayMedia 與螢幕規格檢查。
 * 這個檔案不得使用 RTCPeerConnection（privacy-egress: capture-transport-separation）。
 * 原始串流只交給 SanitizedPipeline，不會離開本機。
 */
import { planDisplay, type DisplayPlan } from '../shared/display';
import { checkPageZoom, isChromium, readGuardInput, type DisplaySnapshot } from '../shared/zoom';

export type CaptureResult =
  | { ok: true; stream: MediaStream; plan: Extract<DisplayPlan, { ok: true }>; snapshot: DisplaySnapshot }
  | { ok: false; code: 'cancelled' | 'wrong_surface' | 'page_zoom' }
  | { ok: false; code: 'display_too_small' | 'multi_display'; width: number; height: number; dpr: number; scale: number };

function stopAll(s: MediaStream): void {
  for (const t of s.getTracks()) t.stop();
}

/**
 * ADR-004 補充 A：頁面縮放必須是 100%（±3%）。偵測只在 Chromium 實測過；其他瀏覽器、側邊欄、
 * 側邊 DevTools 等讓比例失真的情況都視為無法確認 → 擋下（fail closed）。
 */
export function pageZoomOk(): boolean {
  const uaData = (navigator as Navigator & { userAgentData?: { brands?: Array<{ brand: string }> } }).userAgentData;
  return isChromium(uaData) && checkPageZoom(readGuardInput()).ok;
}

export async function captureScreen(): Promise<CaptureResult> {
  // 檢查順序：pageZoom → multiDisplay → display。縮放不對就不開選擇視窗
  if (!pageZoomOk()) return { ok: false, code: 'page_zoom' };
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: 'monitor', frameRate: { ideal: 5, max: 15 } },
      audio: false,
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'exclude',
      monitorTypeSurfaces: 'include',
    } as DisplayMediaStreamOptions);
  } catch {
    return { ok: false, code: 'cancelled' };
  }
  const track = stream.getVideoTracks()[0];
  const settings = track?.getSettings();
  if (!track || !settings) {
    stopAll(stream);
    return { ok: false, code: 'cancelled' };
  }
  // 只支援整個螢幕：視窗或分頁立即停止（ui-spec S3）
  if (settings.displaySurface !== 'monitor') {
    stopAll(stream);
    return { ok: false, code: 'wrong_surface' };
  }
  // 選擇視窗開著時可能改了縮放：再確認一次
  if (!pageZoomOk()) {
    stopAll(stream);
    return { ok: false, code: 'page_zoom' };
  }
  const width = settings.width ?? 0;
  const height = settings.height ?? 0;
  const dpr = window.devicePixelRatio || 1;
  const plan = planDisplay({ width, height, dpr, screenWidth: window.screen.width });
  if (!plan.ok) {
    stopAll(stream);
    return {
      ok: false,
      code: plan.reason === 'too_small_text' ? 'display_too_small' : 'multi_display',
      width,
      height,
      dpr,
      scale: plan.scale ?? Math.min(1, Math.sqrt((1920 * 1080) / Math.max(1, width * height))),
    };
  }
  const g = readGuardInput();
  return { ok: true, stream, plan, snapshot: { dpr: g.dpr, screenWidth: g.screenWidth, screenHeight: g.screenHeight } };
}
