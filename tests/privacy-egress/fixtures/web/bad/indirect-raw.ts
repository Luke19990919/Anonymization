// BAD: raw track laundered through a helper, destructuring, a class field and a new MediaStream (W1 + W3)
async function grab() {
  return navigator.mediaDevices.getDisplayMedia({ video: true }); // expect: capture-transport-separation
}
class Sender {
  private pc = new RTCPeerConnection();
  private src: MediaStream | null = null;
  async start() {
    this.src = await grab();
    const [track] = this.src.getVideoTracks();
    const bundle = new MediaStream([track!]);
    const t2 = bundle.getTracks()[0];
    this.pc.addTransceiver(t2!, { direction: 'sendonly' }); // expect: no-raw-capture-egress
    const sender = this.pc.getSenders()[0]!;
    await sender.replaceTrack(track ?? null); // expect: no-raw-capture-egress
  }
}
export { Sender };
