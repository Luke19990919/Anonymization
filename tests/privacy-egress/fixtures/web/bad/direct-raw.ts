// BAD: raw screen capture sent straight to the peer connection (W1 + W3)
export async function share(): Promise<void> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true }); // expect: capture-transport-separation
  const pc = new RTCPeerConnection();
  pc.addTrack(stream.getVideoTracks()[0]!, stream); // expect: no-raw-capture-egress
}
