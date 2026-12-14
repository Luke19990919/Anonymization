// BAD: track comes from a parameter; its origin cannot be proven in this file (W2)
export function attach(pc: RTCPeerConnection, track: MediaStreamTrack): void {
  pc.addTrack(track); // expect: egress-origin-proven
}
