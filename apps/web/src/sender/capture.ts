/**
 * 擷取模組：只負責 getDisplayMedia 與螢幕規格檢查。
 * 這個檔案不得使用 RTCPeerConnection（privacy-egress: capture-transport-separation）。
 * 原始串流只交給 SanitizedPipeline，不會離開本機。
 */
import { planDisplay, type DisplayPlan } from '../shared/display';

export type CaptureResult =
  | { ok: true; stream: MediaStream; plan: Extract<DisplayPlan, { ok: true }> }
  | { ok: false; code: 'cancelled' | 'wrong_surface' }
  | { ok: false; code: 'display_too_small' | 'multi_display'; width: number; height: number; dpr: number; scale: number };

function stopAll(s: MediaStream): void {
  for (const t of s.getTracks()) t.stop();
}

export async function captureScreen(): Promise<CaptureResult> {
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
  return { ok: true, stream, plan };
}
