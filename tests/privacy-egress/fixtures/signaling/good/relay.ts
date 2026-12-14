// GOOD: whitelist + rebuild from whitelisted fields; logs carry type only
const ALLOWED = new Set(['join', 'offer', 'answer', 'ice', 'terminate']);

function parse(data: string | ArrayBuffer): { type: string; sdp?: string } | null {
  if (typeof data !== 'string' || data.length > 65536) return null;
  const m = JSON.parse(data);
  if (!ALLOWED.has(m.type)) return null;
  return { type: m.type, sdp: typeof m.sdp === 'string' ? m.sdp : undefined };
}

export class Room {
  sessions: WebSocket[] = [];
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const msg = parse(message);
    if (!msg) return ws.close(1008, 'unsupported message');
    console.log('relay', msg.type);
    for (const peer of this.sessions) if (peer !== ws) peer.send(JSON.stringify(msg));
  }
}
