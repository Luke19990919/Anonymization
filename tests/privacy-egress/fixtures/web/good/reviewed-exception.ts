// GOOD: unproven origin explicitly signed off for review
export function attachSanitized(pc: RTCPeerConnection, sanitizedTrack: MediaStreamTrack): void {
  // privacy-egress-allow: track comes from Publisher.sanitized() (canvas captureStream), see transport.ts
  pc.addTrack(sanitizedTrack);
}
