/**
 * 管理者觀看頁：只播放收到的（已遮蔽）串流。
 * 收到 terminate、心跳逾時、peer-left 或連線中斷時，立即移除 video 與最後一幀並顯示說明。
 * 結束後不自動重連。控制訊息與心跳只走信令 WebSocket（ADR-002 §7）。
 */
import { CONFIG } from '../shared/config';
import { HeartbeatMonitor } from '../shared/heartbeat';
import { applyCopy, setTitle, t } from '../shared/i18n';
import { candidateJson, type SignalMsg } from '../shared/protocol';
import { parseRoomFromHash } from '../shared/room';
import { SignalingError, connectSignaling, fetchIceServers, type Signaling } from '../shared/signaling';
import { StaleTracker } from '../shared/stale';
import { formatElapsed } from '../shared/ui';
import {
  attachStream,
  endKindForSignal,
  getView,
  setStale,
  showPreparing,
  showEnd,
  showError,
  showWaiting,
  type EndKind,
  type ErrorKind,
} from './stage';

applyCopy();
setTitle('title.viewer.waiting');
const view = getView();
const meta = document.getElementById('viewer-meta')!;
const guide = document.getElementById('viewer-guide') as HTMLDetailsElement;
const monitor = new HeartbeatMonitor(CONFIG.heartbeatTimeoutMs);
const staleTracker = new StaleTracker();

let sig: Signaling | null = null;
let pc: RTCPeerConnection | null = null;
let iceServers: RTCIceServer[] = [];
let finished = false;
let watchTimer: number | undefined;
let liveSince = 0;

function teardown(): void {
  finished = true;
  window.clearInterval(watchTimer);
  pc?.close();
  pc = null;
  sig?.close();
  sig = null;
  meta.hidden = true;
}

function finish(kind: EndKind): void {
  if (finished) return;
  showEnd(view, kind); // 先移除畫面
  teardown();
  setTitle('title.viewer.ended');
}

function fail(kind: ErrorKind): void {
  if (finished) return;
  showError(view, kind);
  teardown();
}

async function onOffer(sdp: string): Promise<void> {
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
      if (m.lastReleaseAgeMs < 0) showPreparing(view);
      return;
    }
    case 'join':
    case 'answer':
      return;
  }
}

async function main(): Promise<void> {
  const room = parseRoomFromHash(location.hash);
  if (!room) return fail('invalidLink');
  if (typeof RTCPeerConnection === 'undefined') return fail('browser');
  showWaiting(view, true);
  iceServers = (await fetchIceServers(room)).iceServers;
  try {
    sig = await connectSignaling(room, 'viewer', {
      onMessage: (m) => void onSignal(m),
      onClose: () => {
        // 信令斷線：控制通道與心跳都沒了，不能保證收得到 terminate → 立即移除畫面
        finish('lost');
      },
    });
  } catch (e) {
    return fail(e instanceof SignalingError && e.code === 'role_taken' ? 'occupied' : 'network');
  }
  showWaiting(view, false);
  watchTimer = window.setInterval(() => {
    if (finished) return;
    const now = performance.now();
    if (monitor.expired(now)) {
      finish('lost');
      return;
    }
    // 每 250 ms 推算延遲（兩次心跳之間也會累加），只在 live／stale 時生效
    setStale(view, staleTracker.update(now));
    if (liveSince) {
      document.getElementById('viewer-elapsed')!.textContent = t('viewer.live.elapsed', {
        elapsed: formatElapsed(now - liveSince),
      });
    }
  }, 250);
}

void main();
