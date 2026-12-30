/**
 * 建立連線階段的重試（PM 12-30）：第一次連上之前，ICE 失敗或逾時可以用新的憑證重建一次連線；分享開始後斷線照樣立即結束。
 * 順序：先馬上試一次（同網路可直連，不必等）→ 失敗時，如果憑證還沒生效（turnReadyInMs），等到生效 → 重建一次。
 * 這裡只放純邏輯（時間由呼叫端傳入），方便測試；計時器和連線物件在 sender/main.ts、viewer/session-view.ts。
 */

/** 每一次嘗試的上限（不是總時間）。瀏覽器自己的 ICE 失敗判定通常在這之前。 */
export const CONNECT_ATTEMPT_MS = 30_000;
/** 受測者端的總上限：嘗試 30 秒 + 等待生效最多 120 秒 + 再嘗試 30 秒，加上拿憑證的重試。 */
export const SENDER_CONNECT_TOTAL_MS = 190_000;
/** 管理者端的總上限：要比受測者端長，讓受測者端先判定、先送出結束（從收到第一個 offer 起算）。 */
export const VIEWER_CONNECT_TOTAL_MS = 220_000;
/** 第一次連上之前最多幾次嘗試（第一次＋重建一次）。 */
export const CONNECT_MAX_ATTEMPTS = 2;

/** 只在本機顯示的觸發代碼（不送出、不記錄）。固定的英文列舉，加上 WebSocket 關閉碼的數字；不含 IP、網址或 ID。 */
export type LostBase = 'ice_failed' | 'ice_timeout' | 'answer_failed' | 'offer_failed' | 'start_failed' | 'connect_failed' | 'hb_timeout' | `sig_close_${number}`;

export function lostCode(base: LostBase, relay: boolean): string {
  return relay ? base : `${base}+no_relay`;
}

export function sigCloseCode(code: number): LostBase {
  return `sig_close_${Number.isInteger(code) && code >= 0 && code <= 9999 ? code : 0}`;
}

/**
 * 第 attempt 次嘗試失敗後的下一步。readyAt 是本機時鐘（performance.now()）上憑證生效的時間；startedAt 是第一次嘗試開始的時間。
 * 回傳 null = 不重試（已經重試過，或等完以後已經沒有時間再試一次）。
 */
export function retryPlan(attempt: number, readyAt: number, startedAt: number, now: number, totalMs = SENDER_CONNECT_TOTAL_MS): { waitMs: number } | null {
  if (attempt >= CONNECT_MAX_ATTEMPTS) return null;
  const waitMs = Math.max(0, Math.ceil(readyAt - now));
  if (now - startedAt + waitMs >= totalMs) return null;
  return { waitMs };
}

/**
 * 舊連線的訊息不能套到新連線（PM 12-30 第 2 點）。不改信令格式，靠兩個事實擋：
 * 1. 信令是同一條 WebSocket，經 DO 依序轉送；管理者端依序處理 offer，每個 offer 回一個 answer。
 *    所以第 n 個收到的 answer 一定是第 n 個 offer 的 answer：不是目前這一代的 answer 一律丟掉。
 * 2. 管理者端在回新的 answer 之前就關掉了舊的 PC，舊 PC 的候選都排在新 answer 之前送出。
 *    所以目前這一代的 answer 套用以前收到的 ICE 候選一律丟掉（另外瀏覽器也會拒絕 usernameFragment 不符的候選）。
 */
export class OfferGenerations {
  private gen = 0;
  private answers = 0;
  private remoteGen = 0;

  /** 建立新的連線（送出新的 offer）之前呼叫；回傳這一代的編號。 */
  next(): number {
    return ++this.gen;
  }

  get current(): number {
    return this.gen;
  }

  /** 收到一個 answer。true = 是目前這一代的 answer，要套用。 */
  takeAnswer(): boolean {
    this.answers += 1;
    if (this.answers !== this.gen) return false;
    this.remoteGen = this.gen;
    return true;
  }

  /** 收到 ICE 候選時：目前這一代的 answer 已經開始套用才收。 */
  acceptIce(): boolean {
    return this.gen > 0 && this.remoteGen === this.gen;
  }
}
