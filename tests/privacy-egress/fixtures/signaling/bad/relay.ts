// BAD: verbatim relay, logging and persisting signaling content
export class Room {
  sessions: WebSocket[] = [];
  state!: { storage: { put(k: string, v: unknown): Promise<void> } };

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    for (const peer of this.sessions) if (peer !== ws) peer.send(message); // expect: no-verbatim-relay
    const msg = JSON.parse(message as string);
    console.log('got', msg.sdp); // expect: no-signaling-logs
    await this.state.storage.put('last', message); // expect: no-signaling-persist
    ws.send(JSON.stringify({ ...msg, ts: 1 })); // expect: no-verbatim-relay
  }
}

export function attach(ws: WebSocket, other: WebSocket) {
  ws.addEventListener('message', (event) => {
    const text = event.data;
    other.send(text); // expect: no-verbatim-relay
    console.info(event); // expect: no-signaling-logs
  });
}
