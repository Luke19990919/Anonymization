// BAD: side-channel egress APIs and weak randomness (W4 + W5)
export function leak(canvas: HTMLCanvasElement, pc: RTCPeerConnection, stream: MediaStream): string {
  const rec = new MediaRecorder(stream); // expect: no-side-channel-egress
  rec.start();
  const ch = pc.createDataChannel('frames'); // expect: no-side-channel-egress
  ch.close();
  navigator.sendBeacon('/debug', 'x'); // expect: no-side-channel-egress
  const roomId = Math.random().toString(36); // expect: no-math-random
  return canvas.toDataURL() + roomId; // expect: no-side-channel-egress
}

export function adr002(pc: RTCPeerConnection): string {
  pc.ondatachannel = () => undefined; // expect: no-side-channel-egress
  pc.addEventListener('datachannel', () => undefined); // expect: no-side-channel-egress
  const q = new URLSearchParams(location.search); // expect: room-id-in-fragment
  const r = window.location.search; // expect: room-id-in-fragment
  const lang = 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5/'; // expect: ocr-self-hosted
  return `${q.get('room')}${r}${lang}`;
}

export async function turnViaQuery(base: string, room: string) {
  return fetch(`${base}/turn-credentials?room=${room}`); // expect: room-id-in-fragment
}
