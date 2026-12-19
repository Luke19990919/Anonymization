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
import { connectSession, fetchSessionIceServers, type Signaling } from '../shared/signaling';
import { STALE_RULES, StaleTracker } from '../shared/stale';
import { formatElapsed } from '../shared/ui';
import { classifyHostClose, expiryNoticeAt, formatHHMM } from '../host/flow';
import { attachStream, endKindForSignal, getView, leavePaused, setStale, showEnd, showError, showPaused, showPreparing, showReplaced, showWaiting, type EndKind } from './stage';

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
    expiry.hidden = true;
    pc?.close();
    pc = null;
    sig?.close();
    sig = null;
    meta.hidden = true;
    ev.onEnd();
  }

  function finish(kind: EndKind): void {
    if (finished) return;
    showEnd(view, kind, { newTest: ev.onNewTest }); // 先移除畫面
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
    if (!sharing) {
      sharing = true;
      ev.onSharing();
    }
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
    conn.onicecandidate = (e) => sig?.send({ type: 'ice', candidate: candidateJson(e.candidate) });
    conn.onconnectionstatechange = () => {
      if (conn.connectionState === 'failed' || conn.connectionState === 'closed') finish('lost');
    };
    await conn.setRemoteDescription({ type: 'offer', sdp });
    const answer = await conn.createAnswer();
    await conn.setLocalDescription(answer);
    if (answer.sdp) sig?.send({ type: 'answer', sdp: answer.sdp });
  }

  async function onSignal(m: SignalMsg): Promise<void> {
    if (finished) return;
    const end = endKindForSignal(m);
    if (end) {
      finish(end);
      return;
    }
    switch (m.type) {
      case 'offer':
        await onOffer(m.sdp).catch(() => finish('lost'));
        return;
      case 'ice':
        if (pc && m.candidate) await pc.addIceCandidate(m.candidate).catch(() => undefined);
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
    else finish('lost'); // 信令斷線：控制通道與心跳都沒了，不能保證收得到 terminate → 立即移除畫面
  }

  if (typeof RTCPeerConnection === 'undefined') return fail('browser');
  showWaiting(view, true);
  const ice = await fetchSessionIceServers(sessionId, { role: 'viewer', hostKey });
  iceServers = ice.iceServers;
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
      finish('lost');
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
