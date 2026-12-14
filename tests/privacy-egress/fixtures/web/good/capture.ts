// GOOD: capture module. Holds the raw stream, draws masked frames to a canvas, never touches WebRTC.
export async function startCapture(canvas: HTMLCanvasElement): Promise<() => void> {
  const raw = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  const video = document.createElement('video');
  video.srcObject = raw; // local only: feeds the OCR / mask pipeline
  const ctx = canvas.getContext('2d')!;
  ctx.fillRect(0, 0, 1, 1);
  return () => raw.getTracks().forEach((t) => t.stop());
}
