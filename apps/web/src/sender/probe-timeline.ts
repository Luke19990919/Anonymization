/**
 * 量測建置限定（PM／QA 12-18 逾時調查）：一幀從擷取到放行的時間點，全部換成「擷取後幾 ms」。
 * QA 量到 latency − analysisMs 偶爾有 0.5–1.0 秒的尖峰（worker 外），這裡把那段拆成：
 *   bmp    createImageBitmap 完成（縮成分析影格）
 *   post   主執行緒 postMessage 給 worker
 *   wIn    worker 開始處理這一幀（onFrame 的 t0；之前是訊息排隊／worker 還在忙）
 *   wDone  worker 算完（wIn + analysisMs）
 *   wBuilt worker 組好回傳訊息（量測建置的 probeBoxes／probeMasks 在這段；正式建置沒有）
 *   msg    主執行緒收到結果（之前是結構化複製、傳輸、主執行緒忙）
 *   gate   releaseGate 判定時（latency 就是這個值）
 *   drawn  畫到 maskedCanvas 之後（只有放行的幀）
 *   lag    等待 worker 期間主執行緒的最大事件迴圈延遲（StallGuard 的 33 ms 計時器實際間隔 − 33）
 *   hidden 記錄時分享頁是不是在背景（document.hidden；背景分頁的計時器和繪製會被瀏覽器節流）
 * worker 的時鐘和主執行緒不同：worker 送 performance.timeOrigin + now（epoch ms），這裡換回主執行緒的相對時間。
 * 正式建置不呼叫這個模組（每個呼叫點都在 VITE_PERF_PROBE 常數判斷裡）；check:dist 的 'probeClock' 標記擋住殘留。
 */

/** worker 回傳的時間點（epoch ms）。 */
export type ProbeClock = { in: number; built: number };

/** 主執行緒在等待 worker 期間記下的時間點（performance.now()）。 */
export type ProbeWait = { post: number; msg: number; lag: number };

export type ProbeTimeline = { bmp: number; post: number; wIn?: number; wDone?: number; wBuilt?: number; msg: number; gate?: number; drawn?: number; lag: number; hidden?: boolean };

const r1 = (v: number): number => Math.round(v * 10) / 10;

/**
 * capturedAt、bmpAt、gateAt、drawnAt：主執行緒的 performance.now()；timeOrigin：主執行緒的 performance.timeOrigin。
 * worker 的時間點缺（舊 worker、拒絕前就失敗）就不填 wIn／wDone／wBuilt。
 */
export function probeTimeline(
  capturedAt: number,
  timeOrigin: number,
  bmpAt: number,
  wait: ProbeWait,
  clock: ProbeClock | undefined,
  analysisMs: number | undefined,
  gateAt?: number,
  drawnAt?: number,
  hidden?: boolean,
): ProbeTimeline {
  const capEpoch = timeOrigin + capturedAt;
  const tl: ProbeTimeline = { bmp: r1(bmpAt - capturedAt), post: r1(wait.post - capturedAt), msg: r1(wait.msg - capturedAt), lag: r1(Math.max(0, wait.lag)) };
  if (clock && Number.isFinite(clock.in) && Number.isFinite(clock.built)) {
    tl.wIn = r1(clock.in - capEpoch);
    if (analysisMs !== undefined && Number.isFinite(analysisMs)) tl.wDone = r1(clock.in - capEpoch + analysisMs);
    tl.wBuilt = r1(clock.built - capEpoch);
  }
  if (gateAt !== undefined) tl.gate = r1(gateAt - capturedAt);
  if (drawnAt !== undefined) tl.drawn = r1(drawnAt - capturedAt);
  if (hidden !== undefined) tl.hidden = hidden;
  return tl;
}
