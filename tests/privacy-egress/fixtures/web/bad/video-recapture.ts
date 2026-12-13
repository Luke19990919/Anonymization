// BAD: <video>.captureStream() re-emits whatever the video is playing (raw) (W1)
export function relay(pc: RTCPeerConnection, incoming: MediaStream): void {
  const video = document.createElement('video');
  video.srcObject = incoming;
  const out = video.captureStream();
  pc.addTrack(out.getVideoTracks()[0]!, out); // expect: no-raw-capture-egress
}
