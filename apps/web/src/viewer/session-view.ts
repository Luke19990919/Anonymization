/**
 * 主持人頁的觀看區（B2 步驟 3；原本的 viewer/main.ts 抽出來，改成 host-session v2）。
 * - 只播放收到的（已遮蔽）串流。收到 terminate、心跳逾時、peer-left 或連線中斷時，立即移除 video 與最後一幀並顯示說明。
 * - 結束後不自動重連。控制訊息與心跳只走信令 WebSocket（ADR-002 §7）。
 * - sessionId、hostKey 由主持人頁從記憶體傳入：hostKey 只放在第一則 join 和 POST body，不放 URL（契約 §2.5）。
 */
import { CONFIG } from '../shared/config';
import { HeartbeatMonitor } from '../shared/heartbeat';
import { setTitle, t } from '../shared/i18n';
import { candidateJson, type SignalMsg, type WithholdReason } from '../shared/protocol';
import { getSession } from '../shared/session-api';
import { CONNECT_MAX_ATTEMPTS, VIEWER_CONNECT_TOTAL_MS, lostCode, sigCloseCode, type LostBase } from '../shared/connect-retry';
import { connectSession, fetchSessionIceServers, type Signaling } from '../shared/signaling';
import { STALE_RULES, StaleTracker } from '../shared/stale';
import { formatElapsed } from '../shared/ui';
import { classifyHostClose, expiryNoticeAt, formatHHMM } from '../host/flow';
import { attachStream, endKindForSignal, getView, leavePaused, setStale, showEnd, showError, showPaused, showPreparing, showRelayWait, showReplaced, showWaiting, type EndKind } from './stage';

export type SessionViewEvents = {
  /** 受測者送出 offer（工作階段轉成 sharing）：離開提醒換成 viewer.live.leaveNote。 */
  onSharing: () => void;
  /** 測試結束（ended、terminated、lost、replaced、錯誤）：拿掉離開提醒和 beforeunload。 */
  onEnd: () => void;
  /** 結束畫面上的「建立新的測試」（replaced 和錯誤畫面沒有）。 */
  onNewTest: () => void;
};

/** sharing 後查 expiresAt 的次數上限（每次在一個 lastReleaseAgeMs ≥ 0 的心跳之後）。 */
const EXPIRY_LOOKUPS = 5;

export async function startSessionView(sessionId: string, hostKey: string, ev: SessionViewEvents, doc: Document = document): Promise<void> {
  const view = getView(doc);
  const meta = doc.getElementById('viewer-meta')!;
  const guide = doc.getElementById('viewer-guide') as HTMLDetailsElement;
  const expiry = doc.getElementById('viewer-expiry')!;
  const announce = doc.getElementById('viewer-announce')!;
  const monitor = new HeartbeatMonitor(CONFIG.heartbeatTimeoutMs);
  const staleTracker = new StaleTracker();

  let sig: Signaling | null = null;
  let pc: RTCPeerConnection | null = null;
  let iceServers: RTCIceServer[] = [];
  /**
   * 建立連線（PM 12-30）：relay = 這次有沒有拿到備用連線路線（只用在觸發代碼 +no_relay）；connected = 曾經連上過；
   * offers = 收到幾個 offer。第一次連上之前 PC failed 不結束，等受測者端重建的 offer（最多 CONNECT_MAX_ATTEMPTS 個），
   * 期間沒有中繼就重拿一次憑證；總上限 VIEWER_CONNECT_TOTAL_MS（比受測者端長）。連上以後斷線照樣立即結束。
   * offer 依序處理（offerChain）：每個 offer 回一個 answer，受測者端靠順序擋掉舊連線的 answer（connect-retry.ts）。
   */
  let relay = false;
  let connected = false;
  let offers = 0;
  let connectTotalTimer: number | undefined;
  let iceRefresh: Promise<void> | null = null;
  let offerChain: Promise<void> = Promise.resolve();
  let finished = false;
  let sharing = false;
  let watchTimer: number | undefined;
  let expiryTimer: number | undefined;
  let liveSince = 0;
  /** sharing 時 GET /session/:id 拿到的 expiresAt（重設後的 3 小時）；之前一律 null（不能拿建立時的值判斷到期）。 */
  let sharingExpiresAt: number | null = null;
  let expiryLookups = 0;
  let expiryLookupBusy = false;
  /**
   * 暫停（字太小 ADR-013 §7；處理不及 PM 12-19 P0；ui-spec §4）：收到帶 withheld 的心跳就進入，收到不帶的就離開；原因換了就換文字。
   * 優先順序：terminate、peer-left、心跳逾時（finish）> 暫停 > stale。暫停期間 StaleTracker 照常計算，但不顯示。
   * paused = 目前的原因；null = 沒有暫停。
   */
  let paused: WithholdReason | null = null;
  let lastPauseAnnounce = Number.NEGATIVE_INFINITY;
  /** 剛離開暫停：已經朗讀 viewer.smallText.resumed，這段 stale 的「已恢復」不再朗讀第二次 */
  let resumedFromPause = false;

  function setPaused(reason: WithholdReason | null, now: number): void {
    if (reason === paused) return;
    if (reason) {
      if (!showPaused(view, reason)) return;
      const entering = paused === null;
      paused = reason;
      setTitle('title.viewer.paused');
      // 進入時朗讀，每 30 秒最多一次（和 stale 相同）。暫停中換原因（設計師 12-19）：換成新原因的文案，並朗讀新原因的 announce
      // （不受 30 秒限制；原因要等守衛轉換才會換，不會連續觸發），不朗讀 resumed
      if (!entering || now - lastPauseAnnounce >= STALE_RULES.announceEveryMs) {
        lastPauseAnnounce = now;
        announce.textContent = t(`viewer.${reason}.announce`);
      }
      return;
    }
    paused = null;
    leavePaused(view);
    resumedFromPause = true;
    setTitle(view.stage.querySelector('video') ? 'title.viewer.live' : 'title.viewer.waiting');
    announce.textContent = t('viewer.smallText.resumed');
  }

  function teardown(): void {
    finished = true;
    window.clearInterval(watchTimer);
    window.clearTimeout(expiryTimer);
    window.clearTimeout(connectTotalTimer);
    expiry.hidden = true;
    pc?.close();
    pc = null;
    sig?.close();
    sig = null;
    meta.hidden = true;
    ev.onEnd();
  }

  function finish(kind: EndKind, code?: LostBase): void {
    if (finished) return;
    showEnd(view, kind, { newTest: ev.onNewTest, ...(kind === 'lost' && code ? { code: lostCode(code, relay) } : {}) }); // 先移除畫面
    teardown();
    setTitle('title.viewer.ended');
  }

  function replaced(): void {
    if (finished) return;
    showReplaced(view); // 先移除畫面
    teardown();
    setTitle('title.viewer.replaced');
  }

  function fail(kind: 'browser' | 'network'): void {
    if (finished) return;
    showError(view, kind, { newTest: ev.onNewTest });
    teardown();
  }

  /** 到期前 10 分鐘的提示：只在 sharing 的 expiresAt 已知時排程；出現時朗讀一次標題。 */
  function scheduleExpiry(expiresAt: number): void {
    window.clearTimeout(expiryTimer);
    const show = () => {
      if (finished) return;
      const time = formatHHMM(expiresAt);
      doc.getElementById('viewer-expiry-title')!.textContent = t('viewer.expiry.title', { time });
      expiry.hidden = false;
      announce.textContent = t('viewer.expiry.title', { time });
    };
    const wait = expiryNoticeAt(expiresAt) - Date.now();
    if (wait <= 0) show();
    else expiryTimer = window.setTimeout(show, Math.min(wait, 2 ** 31 - 1));
  }

  /** 第一個 lastReleaseAgeMs ≥ 0 的心跳之後（DO 已轉成 sharing）查 expiresAt；狀態還不是 sharing 就等下一個心跳再查。 */
  async function lookupExpiry(): Promise<void> {
    if (sharingExpiresAt !== null || expiryLookupBusy || expiryLookups >= EXPIRY_LOOKUPS) return;
    expiryLookupBusy = true;
    expiryLookups++;
    const r = await getSession(sessionId);
    expiryLookupBusy = false;
    if (finished || !r.ok || r.value.state !== 'sharing' || r.value.expiresAt === null) return;
    sharingExpiresAt = r.value.expiresAt;
    scheduleExpiry(sharingExpiresAt);
  }

  async function onOffer(sdp: string): Promise<void> {
    if (finished) return; // 依序處理：排在後面的 offer 在結束後不再建立連線
    if (!sharing) {
      sharing = true;
      ev.onSharing();
    }
    offers += 1;
    if (offers === 1) {
      connectTotalTimer = window.setTimeout(() => {
        if (!connected) finish('lost', 'ice_timeout');
      }, VIEWER_CONNECT_TOTAL_MS);
    }
    if (iceRefresh) await iceRefresh; // 上一代失敗時重拿的憑證
    if (finished) return;
    pc?.close();
    pc = new RTCPeerConnection({ iceServers });
    const conn = pc;
    conn.ontrack = (e) => {
      if (finished) return;
      attachStream(view, e.streams[0] ?? new MediaStream([e.track]));
      liveSince = performance.now();
      monitor.arm(liveSince);
      meta.hidden = false;
      guide.open = false;
      // 暫停中才收到 track（第一張放行後馬上暫停、offer 之後才到；或連結重用時正在暫停）：attachStream 把畫面設成 live，
      // 這裡蓋回暫停（核心 12r2 審查）。paused 維持原因、不重複朗讀；之後不帶 withheld 的心跳照常離開暫停、回到 live。
      if (paused && showPaused(view, paused)) {
        setTitle('title.viewer.paused');
        return;
      }
      setTitle('title.viewer.live');
      view.overlay.setAttribute('aria-label', t('viewer.live.announce'));
    };
    // 這一代的候選一律排在 answer 之後送出（PM 12-30）：受測者端丟掉 answer 之前到的候選（connect-retry.ts）
    let answered = false;
    const early: Array<ReturnType<typeof candidateJson>> = [];
    conn.onicecandidate = (e) => {
      const candidate = candidateJson(e.candidate);
      if (answered) sig?.send({ type: 'ice', candidate });
      else early.push(candidate);
    };
    conn.onconnectionstatechange = () => {
      if (conn !== pc) return; // 已經換成新一代的連線
      const st = conn.connectionState;
      if (st === 'connected' && !connected) {
        connected = true;
        window.clearTimeout(connectTotalTimer);
      } else if (st === 'failed' || st === 'closed') {
        // 第一次連上之前：受測者端會重建一次，等新的 offer（總上限之內）；連上以後或已經重建過：立即結束
        if (!connected && st === 'failed' && offers < CONNECT_MAX_ATTEMPTS) return awaitRebuild();
        finish('lost', 'ice_failed');
      }
    };
    await conn.setRemoteDescription({ type: 'offer', sdp });
    const answer = await conn.createAnswer();
    await conn.setLocalDescription(answer);
    if (finished) return; // offer 依序處理（offerChain），這裡的 conn 一定是目前的 pc
    if (answer.sdp) sig?.send({ type: 'answer', sdp: answer.sdp });
    answered = true;
    for (const candidate of early.splice(0)) sig?.send({ type: 'ice', candidate });
  }

  /** 第一次連上之前 PC failed：顯示等待說明；沒有中繼就重拿一次憑證，給下一個 offer 用。 */
  function awaitRebuild(): void {
    showRelayWait(view);
    if (relay || iceRefresh) return;
    iceRefresh = fetchSessionIceServers(sessionId, { role: 'viewer', hostKey }).then((r) => {
      if (r.relay) {
        relay = true;
        iceServers = r.iceServers;
      }
    });
  }

  async function onSignal(m: SignalMsg): Promise<void> {
    if (finished) return;
    const end = endKindForSignal(m);
    if (end) {
      finish(end);
      return;
    }
    switch (m.type) {
      case 'offer': {
        const sdp = m.sdp;
        offerChain = offerChain.then(() => onOffer(sdp)).catch(() => finish('lost', 'offer_failed'));
        await offerChain;
        return;
      }
      case 'ice':
        // 排在 offer 之後處理：onOffer 等重拿憑證時 pc 還是舊連線，新一代的候選不能套到舊的 pc 上
        offerChain = offerChain.then(async () => {
          if (!finished && pc && m.candidate) await pc.addIceCandidate(m.candidate).catch(() => undefined);
        });
        await offerChain;
        return;
      case 'heartbeat': {
        const now = performance.now();
        monitor.beat(now);
        staleTracker.beat(now, m.lastReleaseAgeMs);
        setPaused(m.withheld ?? null, now);
        if (m.lastReleaseAgeMs < 0) showPreparing(view);
        else void lookupExpiry();
        return;
      }
      case 'join':
      case 'answer':
        return;
    }
  }

  /** 只處理目前這條連線的關閉（v1 不重連，所以只有一條）；結束後到的 4410 不改變畫面（ui-spec §4）。 */
  function onClose(code: number): void {
    if (finished) return;
    const kind = classifyHostClose(code, Date.now(), sharingExpiresAt);
    if (kind === 'replaced') replaced();
    else if (kind === 'timeLimit') finish('time_limit');
    else if (kind === 'ended') finish('user_stop');
    else finish('lost', sigCloseCode(code)); // 信令斷線：控制通道與心跳都沒了，不能保證收得到 terminate → 立即移除畫面
  }

  if (typeof RTCPeerConnection === 'undefined') return fail('browser');
  showWaiting(view, true);
  const ice = await fetchSessionIceServers(sessionId, { role: 'viewer', hostKey }, fetch, { onRetry: () => showRelayWait(view) });
  iceServers = ice.iceServers;
  relay = ice.relay; // 拿不到中繼照樣用 STUN（同網路可直連），記在觸發代碼裡（+no_relay），不默默退回
  try {
    sig = await connectSession(sessionId, { role: 'viewer', hostKey }, { onMessage: (m) => void onSignal(m), onClose });
  } catch {
    return fail('network');
  }
  if (finished) return;
  showWaiting(view, false);
  watchTimer = window.setInterval(() => {
    if (finished) return;
    const now = performance.now();
    if (monitor.expired(now)) {
      finish('lost', 'hb_timeout');
      return;
    }
    // 每 250 ms 推算延遲（兩次心跳之間也會累加），只在 live／stale 時生效；字太小暫停時照常計算、不顯示
    const sv = staleTracker.update(now);
    if (!paused) {
      setStale(view, resumedFromPause && sv.announce === 'recovered' ? { ...sv, announce: null } : sv);
      if (!sv.stale) resumedFromPause = false;
    }
    if (liveSince) {
      doc.getElementById('viewer-elapsed')!.textContent = t('viewer.live.elapsed', { elapsed: formatElapsed(now - liveSince) });
    }
  }, 250);
}
