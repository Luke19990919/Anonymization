/**
 * host-session-contract v2 §2.4：sender 送出 offer 之前，要先同步送一次 heartbeat（帶 lastReleaseAgeMs）。
 * 抽成純函式，單元測試證明順序：heartbeat 一定在 transport.start() 送出的 offer 之前。
 * 遮蔽流程（pipeline／worker）不 import 這個模組（C3）。
 */
export async function startAfterHeartbeat(sendHeartbeat: () => void, start: () => Promise<void>): Promise<void> {
  sendHeartbeat();
  await start();
}
