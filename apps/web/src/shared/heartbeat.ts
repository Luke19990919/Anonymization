/** 觀看端心跳監控（純邏輯，可測）。 */
export class HeartbeatMonitor {
  private last: number | null = null;
  constructor(private readonly timeoutMs: number) {}
  /** 開始計時（例如收到 track 或 DataChannel 開啟時）。 */
  arm(now: number): void {
    if (this.last === null) this.last = now;
  }
  beat(now: number): void {
    this.last = now;
  }
  expired(now: number): boolean {
    return this.last !== null && now - this.last > this.timeoutMs;
  }
}
