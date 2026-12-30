/**
 * 傳輸模組：只能從「遮蔽後 canvas」取得要送出的 track（ADR-002 §6）。
 * 這個檔案不得呼叫 getDisplayMedia，也不得建立 RTCDataChannel（ADR-002 §7）。
 */
import { candidateJson, type IceCandidateJson, type SignalMsg } from '../shared/protocol';

export type TransportEvents = {
  send: (m: SignalMsg) => void;
  onState: (s: RTCPeerConnectionState) => void;
};

export class SenderTransport {
  private pc: RTCPeerConnection | null = null;
  private out: MediaStream | null = null;

  constructor(
    /** SanitizedPipeline.maskedCanvas：只會被畫上 release gate 放行的遮蔽後影格 */
    private readonly maskedCanvas: HTMLCanvasElement,
    private readonly iceServers: RTCIceServer[],
    private readonly ev: TransportEvents,
  ) {}

  async start(): Promise<void> {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    this.pc = pc;
    // 有新放行影格（canvas 被重畫）時才產生新影格，最多 15fps
    const out = this.maskedCanvas.captureStream(15);
    this.out = out;
    const track = out.getVideoTracks()[0]!;
    track.contentHint = 'detail';
    // privacy-egress-allow: out = SanitizedPipeline.maskedCanvas.captureStream()；該畫布只會被畫上 releaseGate 放行的遮蔽後影格（pipeline.ts），本檔不接觸 getDisplayMedia
    const sender = pc.addTrack(out.getVideoTracks()[0]!, out);
    try {
      const params = sender.getParameters();
      params.degradationPreference = 'maintain-resolution';
      await sender.setParameters(params);
    } catch {
      /* 不支援時忽略 */
    }
    // 候選一律排在 offer 之後送出（PM 12-30）：管理者端收到 offer 之前的候選沒有連線可以套用
    let offered = false;
    const early: Array<IceCandidateJson | null> = [];
    pc.onicecandidate = (e) => {
      const candidate = candidateJson(e.candidate);
      if (offered) this.ev.send({ type: 'ice', candidate });
      else early.push(candidate);
    };
    pc.onconnectionstatechange = () => this.ev.onState(pc.connectionState);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (offer.sdp) this.ev.send({ type: 'offer', sdp: offer.sdp });
    offered = true;
    for (const candidate of early.splice(0)) this.ev.send({ type: 'ice', candidate });
  }

  async answer(sdp: string): Promise<void> {
    await this.pc?.setRemoteDescription({ type: 'answer', sdp });
  }

  async ice(c: IceCandidateJson | null): Promise<void> {
    if (this.pc && c) await this.pc.addIceCandidate(c).catch(() => undefined);
  }

  /** 停止送出的 track 並關閉連線。可重複呼叫。 */
  close(): void {
    for (const t of this.out?.getTracks() ?? []) t.stop();
    this.out = null;
    this.pc?.close();
    this.pc = null;
  }
}
