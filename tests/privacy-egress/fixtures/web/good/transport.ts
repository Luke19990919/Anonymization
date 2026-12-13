// GOOD: transport module. The only outgoing media is the masked canvas captureStream().
export function publish(canvas: HTMLCanvasElement, pc: RTCPeerConnection): MediaStream {
  const out = canvas.captureStream(15);
  const [track] = out.getVideoTracks();
  pc.addTrack(track!, out);
  pc.addTransceiver('video', { direction: 'recvonly' });
  return out;
}

export class Publisher {
  private canvas = document.createElement('canvas');
  private pc = new RTCPeerConnection();
  private masked = this.canvas.captureStream(15);

  sanitized() {
    return this.masked.getVideoTracks()[0]!;
  }

  async swap(): Promise<void> {
    const sender = this.pc.getSenders()[0]!;
    await sender.replaceTrack(null);
    const t = this.sanitized();
    await sender.replaceTrack(t);
    const composed = new MediaStream();
    composed.addTrack(this.masked.getVideoTracks()[0]!);
    this.pc.addTrack(composed.getVideoTracks()[0]!, composed);
  }
}

export function newRoomId(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
