/**
 * 受測者頁流程（ui-spec §3：S1–S8）。
 * 擷取在 capture.ts、遮蔽在 pipeline.ts、傳輸在 transport.ts；本檔只負責流程與 UI。
 */
import { CONFIG, SEMANTIC_MODEL_BUILD } from '../shared/config';
import { requiredScalePercent } from '../shared/display';
import { applyCopy, setCopy, setTitle, t, tEn } from '../shared/i18n';
import type { JoinCreds, SignalMsg, TerminateReason, WithholdReason } from '../shared/protocol';
import type { ReleaseStatus } from '../shared/release-status';
import { getSession } from '../shared/session-api';
import { parseSenderLink } from '../shared/session-link';
import { CONNECT_ATTEMPT_MS, OfferGenerations, SENDER_CONNECT_TOTAL_MS, lostCode, retryPlan, sigCloseCode, type LostBase } from '../shared/connect-retry';
import { checkSignalingHealth, connectSession, fetchSessionIceServers, type IceFetch, type Signaling } from '../shared/signaling';
import { $, el, formatElapsed, setStep, showScreen, type Tone } from '../shared/ui';
import { captureScreen, type CaptureResult } from './capture';
import { entryVerdict, senderCloseOutcome, type EntryError } from './entry';
import { startAfterHeartbeat } from './offer-gate';
import { SanitizedPipeline, runSelftest, startAnalysisWorker, startSemantic, type FatalReason, type PipelineStats } from './pipeline';
import type { StopDiag } from './stop-diag';
import { gpuLabel, type GpuInfo } from './gpu-info';
import { perfUi, sequentialSelftest, type SelftestOutcome } from './selftest-gate';
import { newResumeSecret, resumeHash } from './resume';
import { SenderTransport } from './transport';
import { checksAllowNext, networkCheckState, renderCheck, type CheckState } from './checklist';
import { isChromium, watchDisplay } from '../shared/zoom';

const uaData = () => (navigator as Navigator & { userAgentData?: { brands?: Array<{ brand: string }> } }).userAgentData;

type EndKind =
  | { kind: 'user' }
  | { kind: 'browser' }
  | { kind: 'peerLeft' }
  | { kind: 'privacy'; reason: FatalReason }
  /** code：只在本機顯示的觸發代碼（PM 12-30；不送出、不記錄） */
  | { kind: 'lost'; code: LostBase }
  /** B2：DO 在 sharing 到期時以 4411 關閉 → S6，導言是時間上限版本 */
  | { kind: 'timeLimit' }
  /** B2：S4 加入被拒（4404／4410／4412）→ E0 的錯誤畫面 */
  | { kind: 'entry'; error: EntryError };


/** E0 通過的工作階段（連結的 s=）。B2：不再自己產生房間 */
let sessionId = '';
/**
 * S2 產生的 resumeSecret（128 bit，只在記憶體）和 resumeHash = sha256(secret)。join 帶 resumeHash；
 * v1 不自動重連（PM 12-17 裁定 1），所以 resumeSecret 不會送出。S6／S7／S8、E0 錯誤和 pagehide 時清掉。
 */
let resumeSecret: string | null = null;
let resumeHashHex = '';
let worker: Worker | null = null;
let pipeline: SanitizedPipeline | null = null;
let transport: SenderTransport | null = null;
let sig: Signaling | null = null;
let active = false; // S4／S5 期間
let firstReleased = false;
let viewerJoined = false;
let sharingSince = 0;
let hbSeq = 0;
/** 最近一次送出的心跳帶的暫停原因（null = 沒帶）。暫停原因一變就立刻補送一次（PM 12-19：重新進入暫停前不先閃 stale） */
let hbWithheld: WithholdReason | null = null;
let hbTimer: number | undefined;
let uiTimer: number | undefined;
let viewerHintTimer: number | undefined;
let releaseStatus: ReleaseStatus | 'paused' | null = null;
/** S5 目前顯示的暫停原因（字太小／處理不及；PM 12-19 P0）：原因換了，提示和分頁標題跟著換 */
let shownPauseReason: WithholdReason | null = null;
/** 分享中監看頁面縮放、dpr、螢幕尺寸（ADR-004 補充 A） */
let stopDisplayWatch: (() => void) | null = null;
/**
 * 建立連線（PM 12-30）：第幾代連線、answer 和 ICE 候選的世代檢查（connect-retry.ts）、這次有沒有拿到中繼、
 * 憑證生效時間（本機 performance.now()）、第一次嘗試開始的時間、計時器（每次嘗試的逾時、等待生效、總上限）。
 * stopAll 全部清掉；分享開始（connected）後清掉計時器，之後斷線照樣立即結束。
 */
let offerGens = new OfferGenerations();
/** 上一代拿到的設定：已經有中繼就沿用（同一張憑證，核心 12-30），不再多送一次 /turn-credentials */
let connectIce: IceFetch | null = null;
let connectReadyAt = 0;
let connectStartedAt = 0;
let connectAttemptTimer: number | undefined;
let connectWaitTimer: number | undefined;
let connectTotalTimer: number | undefined;
/** S2 第 4 項「再測一次速度」已經用了幾次（v8.1 P2，上限 CONFIG.selftestBusyRetries）；重新檢查（goSelfcheck）歸零 */
let perfRetriesUsed = 0;
/** 顯示卡診斷（gpu-info.ts）：worker 暖機後拿到；只給 S2 第 4 項速度不夠時的那一行小字用（renderPerfGpu），不送出、不記錄 */
let perfGpu: GpuInfo | null = null;
/**
 * 第幾輪完整自檢（goSelfcheck 每次 +1）。兼作 run token（核心審查 12-16）：每個 await 之後比對，舊一輪的結果不能改新一輪的畫面；
 * 量測建置也拿它讓 QA 分開計數「重新檢查」和「再測一次速度」（P3）。
 */
let selfcheckNo = 0;
/** 全部檢查都通過的那一輪；goSelect 只接受目前這一輪（不靠「下一步」按鈕有沒有顯示把關） */
let selfcheckPassedRun = 0;

// ───────────── 初始化 ─────────────
applyCopy();
setTitle('title.sender.idle');
setStep(1);

const consent = $<HTMLInputElement>('#consent');
consent.addEventListener('change', () => {
  $<HTMLButtonElement>('#btn-start').disabled = !consent.checked;
});
$('#btn-start').addEventListener('click', () => void goSelfcheck());
// #btn-retry 兩用（ui-spec S2 第 4 項：「重新檢查」和「再測一次速度」不會同時出現）
$('#btn-retry').addEventListener('click', () => void ($('#btn-retry').dataset.retry === 'perf' ? retryPerf() : goSelfcheck()));
$('#btn-next').addEventListener('click', goSelect);
$('#btn-entry-retry').addEventListener('click', () => void runEntry());
$('#btn-pick').addEventListener('click', () => void pickScreen());
$('#btn-cancel').addEventListener('click', () => void cancelPreparing());
$('#btn-stop').addEventListener('click', () => endSession({ kind: 'user' }));
// 「關閉這個分頁」（S6、S7、S8）：window.close() 只能關腳本開的分頁；關不掉時，顯示同一個畫面裡的說明
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-action="close"]')) {
  b.addEventListener('click', () => {
    window.close();
    const fallback = b.closest('section')?.querySelector<HTMLElement>('[data-close-fallback]');
    window.setTimeout(() => {
      if (fallback) fallback.hidden = false;
    }, 300);
  });
}
// 結束畫面（S6、S7、S8）沒有「再分享一次」（PM 12-18 A）：host 流程的連結只能用一次，重跑 E0 一定是「連結已失效」。
// 改由 sender.newLink.text 說明：請管理者建立新的測試，再傳新的連結
window.addEventListener('pagehide', () => {
  if (active) endSession({ kind: 'user' });
  clearResume();
  dropWorker(); // S2／S3 時 worker 還沒交給 pipeline：分頁關閉也要結束（PM 12-16：所有結束路徑都 terminate）
});

/**
 * 結束還沒交給 pipeline 的 worker（S2 自檢失敗、重試、擋下、分頁關閉）。
 * 交給 pipeline 之後由 pipeline.stop() 結束（fatal、privacy_failure、使用者停止、來源結束都會走到 stop）。
 */
function dropWorker(): void {
  worker?.terminate();
  worker = null;
}

// ───────────── S2 環境自檢 ─────────────
function setCheck(id: string, state: CheckState, detail = ''): void {
  renderCheck($(`[data-check="${id}"]`), state, detail);
}

/**
 * #btn-retry 的兩種用途：full ＝「重新檢查」（重跑全部檢查，次要按鈕）；
 * perf ＝「再測一次速度」（只重跑第 4 項，主要按鈕；ui-spec S2「第 4 項的三種結果」）。
 */
function setRetryMode(mode: 'full' | 'perf'): void {
  const b = $<HTMLButtonElement>('#btn-retry');
  b.dataset.retry = mode;
  b.classList.toggle('btn--primary', mode === 'perf');
  b.classList.toggle('btn--secondary', mode === 'full');
  setCopy(b, mode === 'perf' ? 'sender.selfcheck.perf.busy.retry' : 'sender.selfcheck.retry', undefined, 'inline');
  // 提示和焦點同時出現時，有些報讀器不念新的 role="status"：按鈕直接帶上原因和剩餘次數（ui-spec S2，設計師 12-16）
  if (mode === 'perf') b.setAttribute('aria-describedby', 'perf-busy-title perf-busy-remaining');
  else b.removeAttribute('aria-describedby');
}

/** S2 的檢查失敗：結束 worker，該項 fail，顯示「重新檢查」。 */
function selfcheckFail(id: string, key: string): void {
  dropWorker();
  setCheck(id, 'fail', t(key));
  setRetryMode('full');
  const retry = $<HTMLButtonElement>('#btn-retry');
  retry.hidden = false;
  retry.focus();
}

function missingApis(): boolean {
  return (
    !navigator.mediaDevices?.getDisplayMedia ||
    typeof OffscreenCanvas === 'undefined' ||
    typeof Worker === 'undefined' ||
    typeof RTCPeerConnection === 'undefined' ||
    typeof createImageBitmap === 'undefined' ||
    typeof HTMLCanvasElement.prototype.captureStream !== 'function'
  );
}

// ───────────── E0 連結檢查（B2） ─────────────
void runEntry();

/** 打開頁面時：E0 通過才顯示 S1。 */
async function runEntry(): Promise<void> {
  if (await checkEntry()) showScreen('disclosure');
}

/**
 * ui-spec §4A.8：放行只看伺服器狀態（GET /session/:id），連結上的 d／c 不影響結果。
 * v1 不比對指紋（ownFingerprint = null）：主持人頁建立後自動 checked，沒有內建的檢查可以失效（PM 12-17）。
 */
async function checkEntry(): Promise<boolean> {
  const btn = $<HTMLButtonElement>('#btn-entry-retry');
  btn.disabled = true;
  const link = parseSenderLink(location.hash);
  const v = entryVerdict(link, link ? await getSession(link.sessionId) : null, null);
  btn.disabled = false;
  if (!v.ok) {
    showEntryError(v.error);
    return false;
  }
  sessionId = v.sessionId;
  return true;
}

function showEntryError(error: EntryError): void {
  clearResume();
  setCopy($('#e0-title'), `sender.entry.error.${error}.title`, undefined, 'none');
  setCopy($('#e0-body'), `sender.entry.error.${error}.body`);
  $('#btn-entry-retry').hidden = error !== 'network';
  setStep(0);
  showScreen('entry');
}

function senderCreds(): Extract<JoinCreds, { role: 'sender' }> {
  return { role: 'sender', resumeHash: resumeHashHex };
}

async function newResume(): Promise<void> {
  resumeSecret = newResumeSecret();
  resumeHashHex = await resumeHash(resumeSecret);
}

function clearResume(): void {
  resumeSecret = null;
  resumeHashHex = '';
}

async function goSelfcheck(): Promise<void> {
  stopAll(null);
  showScreen('selfcheck');
  setStep(2);
  setTitle('title.sender.idle');
  const next = $<HTMLButtonElement>('#btn-next');
  const retry = $<HTMLButtonElement>('#btn-retry');
  next.hidden = true;
  next.removeAttribute('aria-describedby'); // 上一輪沒有備用連線路線時加的（showNoRelay）
  retry.hidden = true;
  setRetryMode('full');
  perfRetriesUsed = 0; // 重新檢查：受測者可能剛關掉其他程式或重新啟動瀏覽器（ui-spec S2）
  selfcheckNo++;
  // 語意模型那一列只在旗標開啟時出現（ADR-013 補充 E；ui-spec S2 第 3b 項）
  $('[data-check="semantic"]').hidden = !SEMANTIC_MODEL_BUILD;
  for (const id of ['browser', 'compute', 'model', ...(SEMANTIC_MODEL_BUILD ? ['semantic'] : []), 'perf', 'network']) {
    setCheck(id, 'pending', t('sender.selfcheck.status.pending'));
  }
  // 重試：先結束上一次自檢留下的 worker，不要讓兩個 worker 同時存在
  dropWorker();
  const fail = selfcheckFail;

  $('#selfcheck-alert-slot').replaceChildren();
  for (const id of ['compute', 'model', 'semantic']) {
    delete $(`[data-check="${id}"]`).dataset.diag;
    delete $(`[data-check="${id}"]`).dataset.diagDetail;
  }
  setCheck('browser', 'running', t('sender.selfcheck.status.running'));
  if (missingApis()) return fail('browser', 'sender.selfcheck.browser.fail');
  // ADR-004 補充 A／ADR-011 §5：縮放與螢幕檢查只在 Chromium 驗證過；其他瀏覽器在這裡就擋下。
  // 重試結果不會改變，所以不顯示重試按鈕（ui-spec S2：browser_unverified）
  if (!isChromium(uaData())) {
    setCheck('browser', 'fail', t('sender.selfcheck.browser.fail.unverified'));
    return; // worker 還沒建立
  }
  setCheck('browser', 'pass', t('sender.selfcheck.browser.pass'));

  // ADR-013 §2：PP-OCRv5 只走 WebGPU。沒有 WebGPU → 擋下且不可重試；啟動失敗 → 可重試
  setCheck('compute', 'running', t('sender.selfcheck.status.running'));
  if (typeof WebAssembly === 'undefined') return fail('compute', 'sender.selfcheck.compute.fail');
  if (!(await hasWebGpu())) return blockNoGpu();
  setCheck('compute', 'pass', t('sender.selfcheck.compute.pass.gpu'));

  // 載入模型並暖機（det 自檢尺寸＋所有 rec 分桶）；暖機時間算在 S2 自檢裡
  setCheck('model', 'running', t('sender.selfcheck.model.running'));
  try {
    const started = await startAnalysisWorker(SELFTEST_W, SELFTEST_H);
    worker = started.worker;
    perfGpu = started.gpu;
    if (import.meta.env.VITE_PERF_PROBE === '1') (globalThis as { __anonWarmupMs?: number }).__anonWarmupMs = started.warmupMs;
  } catch (e) {
    const code = e instanceof Error ? e.message : '';
    // 診斷代碼記在檢查項目上（data-diag，供 QA／支援查看）；不顯示原始錯誤訊息
    const diag = (e as { diag?: string }).diag ?? 'UNKNOWN';
    $('[data-check="model"]').dataset.diag = diag;
    $('[data-check="compute"]').dataset.diag = diag;
    if (code === 'no_webgpu') return blockNoGpu();
    setCheck('compute', 'fail', t('sender.selfcheck.compute.fail'));
    return fail('model', 'sender.selfcheck.model.fail');
  }
  setCheck('model', 'pass', t('sender.selfcheck.model.pass'));

  if (SEMANTIC_MODEL_BUILD && !(await checkSemantic(fail))) return;

  if (await checkPerf()) await checkNetwork();
}

/**
 * S2 第 4 項（ADR-005 §5：1080p 約 400 字的合成畫面，p95 < CONFIG.selftestP95MaxMs，12-19 起 1300 ms，補充 D；v8.1 序列檢定，selftest-gate.ts）。回傳 true ＝ 通過。
 * ui-spec S2「第 4 項的三種結果」：覆蓋失敗 → .perf.fail.coverage（不重試）；速度不夠 → 電腦較忙＋「再測一次速度」
 * （最多 CONFIG.selftestBusyRetries 次）→ .perf.fail.slow；其他例外 → 通用的 .perf.fail。
 */
async function checkPerf(): Promise<boolean> {
  const run = selfcheckNo;
  const w0 = worker;
  if (!w0) {
    selfcheckFail('perf', 'sender.selfcheck.perf.fail');
    return false;
  }
  setCheck('perf', 'running', t('sender.selfcheck.perf.running'));
  let outcome: SelftestOutcome | null = null;
  try {
    outcome = await sequentialSelftest((runs) => runSelftest(w0, 1, runs));
  } catch {
    outcome = null;
  }
  if (worker !== w0 || run !== selfcheckNo) return false; // 自檢途中重新開始或離開：舊的結果不再改畫面
  if (!outcome) {
    selfcheckFail('perf', 'sender.selfcheck.perf.fail');
    return false;
  }
  const { verdict, result: r } = outcome;
  if (import.meta.env.VITE_PERF_PROBE === '1') {
    const g = globalThis as { __anonSelftest?: unknown; __anonSelftestAttempts?: unknown[] };
    g.__anonSelftest = r;
    // 每一次速度判定都留下逐次時間和分解（__anonSelftest 只留最後一次；QA 12-16：第一次判 slow 要分得出原因）
    (g.__anonSelftestAttempts ??= []).push({ selfcheck: selfcheckNo, attempt: perfRetriesUsed + 1, verdict, runs: r.runsMs?.length ?? 0, ms: r.ms, runsMs: r.runsMs ?? [], perRun: r.probePerRun ?? [] });
  }
  // 量測建置（VITE_PERF_PROBE=1 且 VITE_PERF_SKIP_GATE=1）才可略過速度門檻，以量測分享中的延遲；正式建置不可能略過。覆蓋失敗永遠不略過。
  const skipGate = import.meta.env.VITE_PERF_PROBE === '1' && import.meta.env.VITE_PERF_SKIP_GATE === '1';
  const ui = perfUi(skipGate && verdict === 'slow' ? 'pass' : verdict, perfRetriesUsed);
  const seconds = (r.ms / 1000).toFixed(1);
  if (ui.state === 'pass') {
    setCheck('perf', 'pass', t(ui.detailKey, { seconds }));
    return true;
  }
  if (ui.action === 'perf-retry') showPerfBusy(ui.remaining, seconds);
  else selfcheckFail('perf', ui.detailKey);
  // 速度不夠的兩種結果（perf.busy、perf.fail.slow）才加顯示卡那一行；覆蓋失敗、其他例外不加
  if (verdict === 'slow') renderPerfGpu(seconds);
  return false;
}

/**
 * S2 第 4 項下面的顯示卡和速度（sender.selfcheck.perf.gpu，gpu-diag-design §3）。中英並列、.fine-print，不在 alert／status 裡（不主動朗讀）。
 * 拿不到顯示卡資訊就整行不顯示。只寫進本機畫面：不送出、不記錄、不寫 console。
 */
function renderPerfGpu(seconds: string): void {
  const line = $('#perf-gpu');
  if (!perfGpu) {
    line.hidden = true;
    return;
  }
  setCopy(line, 'sender.selfcheck.perf.gpu', { gpu: gpuLabel(perfGpu), seconds });
  line.hidden = false;
}

/** 電腦較忙（覆蓋通過、速度不夠）：第 4 項 fail＋info 提示（role="status"，版面同「沒有 WebGPU」）＋「再測一次速度」。 */
function showPerfBusy(remaining: number, seconds: string): void {
  setCheck('perf', 'fail', t('sender.selfcheck.perf.busy', { seconds }));
  $('[data-check="perf"]').dataset.tone = 'warning'; // 設計師 12-16（ui-spec §10：JS 只切 data-tone）：琥珀色圖示；data-state 維持 fail（QA 判定、報讀器的「未通過」都不變）
  const base = 'sender.selfcheck.perf.busy';
  const box = el('div', { class: 'alert', 'data-tone': 'info', role: 'status' });
  const title = el('p', { class: 'alert__title', id: 'perf-busy-title' });
  setCopy(title, `${base}.title`);
  const body = el('div', { class: 'alert__body stack' });
  const fix = el('p');
  fix.append(el('strong', {}, t(`${base}.fix`)));
  const ol = el('ol');
  ol.append(el('li', {}, t(`${base}.fix.1`)), el('li', {}, t(`${base}.fix.2`)), el('li', {}, t(`${base}.fix.3`)));
  const left = el('p', { class: 'fine-print', id: 'perf-busy-remaining' }, t(`${base}.remaining`, { count: remaining }));
  body.append(el('p', {}, t(`${base}.body`)), fix, ol, left);
  box.append(title, body);
  $('#selfcheck-alert-slot').replaceChildren(box);
  setRetryMode('perf'); // 先放好提示（id 存在）再讓按鈕指過去
  const retry = $<HTMLButtonElement>('#btn-retry');
  retry.hidden = false;
  retry.focus();
}

/** 「再測一次速度」：保留已載入的 worker（不 dropWorker），第 1–3 項維持 pass、第 5 項維持 pending，只重跑第 4 項。 */
async function retryPerf(): Promise<void> {
  if (!worker || perfRetriesUsed >= CONFIG.selftestBusyRetries) return goSelfcheck();
  perfRetriesUsed++;
  const retry = $<HTMLButtonElement>('#btn-retry');
  retry.hidden = true;
  setRetryMode('full');
  $('#selfcheck-alert-slot').replaceChildren();
  setCheck('perf', 'running', t('sender.selfcheck.perf.running'));
  $('[data-check="perf"]').focus(); // index.html 的第 4 項有 tabindex="-1"：讓螢幕報讀器知道正在重測
  if (await checkPerf()) await checkNetwork();
}

/** S2 第 5 項：信令健康檢查與 TURN 憑證；通過才顯示「下一步」。 */
async function checkNetwork(): Promise<void> {
  const run = selfcheckNo;
  setCheck('network', 'running', t('sender.selfcheck.network.running'));
  await newResume(); // B2 S2：resumeSecret 只在記憶體
  if (run !== selfcheckNo) return;
  // 拿憑證遇到暫時錯誤會重試（signaling.ts）：第 5 項 running 超過 2 秒時把說明換成等待提示一次（設計師 12-30）
  const t0 = performance.now();
  const onRetry = () => {
    window.setTimeout(() => {
      const li = $('[data-check="network"]');
      if (run === selfcheckNo && li.dataset.state === 'running') setCheck('network', 'running', t('sender.selfcheck.network.relayWait'));
    }, Math.max(0, 2_000 - (performance.now() - t0)));
  };
  const [healthy, ice] = await Promise.all([checkSignalingHealth(), fetchSessionIceServers(sessionId, senderCreds(), fetch, { onRetry })]);
  if (run !== selfcheckNo) return; // 第 5 項途中重新開始：舊的結果不能打開新一輪的「下一步」
  // 12-30：伺服器回 200 但沒有中繼（turn:false 或沒有 turn: URL）→ warn，不是通過；同網路仍可能直連，所以可以繼續
  const net = networkCheckState(healthy, ice);
  if (net.state === 'fail') return selfcheckFail('network', net.key);
  setCheck('network', net.state, t(net.key));
  if (!selfcheckAllPass()) return selfcheckFail('network', 'sender.selfcheck.network.fail');
  selfcheckPassedRun = run;
  const next = $<HTMLButtonElement>('#btn-next');
  next.hidden = false;
  if (!ice.relay) showNoRelay(next);
  next.focus();
}

/**
 * S2 第 5 項 warn（沒有備用連線路線，設計師 12-30）：checklist 下方的 warning 提示（role="status"），
 * 「下一步」可以按、焦點在「下一步」、aria-describedby 指向提示；旁邊同時顯示「重新檢查」。
 */
function showNoRelay(next: HTMLButtonElement): void {
  const base = 'sender.selfcheck.network.noRelay';
  const box = el('div', { class: 'alert', 'data-tone': 'warning', role: 'status' });
  const title = el('p', { class: 'alert__title', id: 'no-relay-title' });
  setCopy(title, `${base}.title`);
  const body = el('div', { class: 'alert__body stack', id: 'no-relay-body' });
  body.append(el('p', {}, t(`${base}.body`)));
  box.append(title, body);
  $('#selfcheck-alert-slot').replaceChildren(box);
  next.setAttribute('aria-describedby', 'no-relay-title no-relay-body');
  setRetryMode('full');
  $<HTMLButtonElement>('#btn-retry').hidden = false;
}

const SELFTEST_W = 1920;
const SELFTEST_H = 1080;

async function hasWebGpu(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter()) != null;
  } catch {
    return false;
  }
}

/** ui-spec S2 gpu_unavailable：compute 列失敗＋說明，不顯示重試（重試結果不會改變）。 */
function blockNoGpu(): void {
  setCheck('compute', 'fail', t('sender.selfcheck.gpu.fail'));
  const base = 'sender.selfcheck.gpu.fail';
  const box = el('div', { class: 'alert', 'data-tone': 'warning', role: 'alert' });
  const title = el('p', { class: 'alert__title' });
  setCopy(title, `${base}.title`);
  const body = el('div', { class: 'alert__body stack' });
  const fix = el('p');
  fix.append(el('strong', {}, t(`${base}.fix`)));
  const ol = el('ol');
  ol.append(el('li', {}, t(`${base}.fix.1`)), el('li', {}, t(`${base}.fix.2`)), el('li', {}, t(`${base}.fix.3`)));
  body.append(el('p', {}, t(`${base}.body`)), fix, ol, el('p', { class: 'fine-print' }, t(`${base}.note`)));
  box.append(title, body);
  $('#selfcheck-alert-slot').replaceChildren(box);
}

/**
 * S2 第 3b 項：語意模型（ADR-013 補充 E、ADR-015 暫定）。回傳 false = 擋下（不進 perf／network）。
 * 診斷代碼記在 data-diag（SEMANTIC_*），核心驗證器的細項記在 data-diag-detail；不顯示原始錯誤。
 */
async function checkSemantic(fail: (id: string, key: string) => void): Promise<boolean> {
  setCheck('semantic', 'running', t('sender.selfcheck.semantic.running'));
  const s = await startSemantic(worker!);
  if (s.ok) {
    setCheck('semantic', 'pass', t('sender.selfcheck.semantic.pass'));
    // 量測建置的 UNBOUND（PM 12-16）：標示出來，QA 只能拿時間數字
    if (import.meta.env.VITE_PERF_PROBE === '1' && s.unbound) $('[data-check="semantic"]').dataset.diagDetail = 'UNBOUND_PROBE';
    return true;
  }
  const li = $('[data-check="semantic"]');
  li.dataset.diag = s.diag;
  li.dataset.diagDetail = s.detail;
  if (import.meta.env.VITE_PERF_PROBE === '1') (globalThis as { __anonSemanticDiag?: string }).__anonSemanticDiag = s.diag;
  if (!s.blocked) {
    // ADR-015 若改成「工作階段失敗也只做 fail-closed」：照常分享，每一幀 fail-closed
    setCheck('semantic', 'pass', t('sender.selfcheck.semantic.degraded'));
    return true;
  }
  if (s.diag === 'SEMANTIC_VERSION_MISMATCH') {
    dropWorker();
    blockSemanticMismatch();
    return false;
  }
  fail('semantic', 'sender.selfcheck.semantic.fail.load');
  return false;
}

/** ui-spec S2 第 3b 項：版本不一致 → 擋下、不顯示重試（版面同 gpu_unavailable）。 */
function blockSemanticMismatch(): void {
  const base = 'sender.selfcheck.semantic.fail.mismatch';
  setCheck('semantic', 'fail', t(base));
  const box = el('div', { class: 'alert', 'data-tone': 'warning', role: 'alert' });
  const title = el('p', { class: 'alert__title' });
  setCopy(title, `${base}.title`);
  const body = el('div', { class: 'alert__body stack' });
  const fix = el('p');
  fix.append(el('strong', {}, t(`${base}.fix`)));
  body.append(el('p', {}, t(`${base}.body`)), fix, el('p', { class: 'fine-print' }, t(`${base}.note`)));
  box.append(title, body);
  $('#selfcheck-alert-slot').replaceChildren(box);
}

/** 這一輪 S2 顯示中的每一項都是 pass（語意模型那一列沒開旗標時是 hidden，不算） */
function selfcheckAllPass(): boolean {
  const items = [...document.querySelectorAll<HTMLElement>('[data-screen="selfcheck"] [data-check]')].filter((li) => !li.hidden);
  return checksAllowNext(items); // 只有第 5 項（連線服務）可以是 warn（PM 12-30）
}

// ───────────── S3 選擇螢幕 ─────────────
function goSelect(): void {
  // 只有目前這一輪自檢全部通過才能進 S3（核心審查 12-16）；否則重新檢查
  if (selfcheckPassedRun !== selfcheckNo || !selfcheckAllPass()) return void goSelfcheck();
  $('#select-alert-slot').replaceChildren();
  showScreen('select');
  setStep(3);
}

function detectOs(): 'windows' | 'mac' | null {
  const ua = navigator.userAgent;
  if (/Windows/i.test(ua)) return 'windows';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'mac';
  return null;
}

/** 螢幕規格錯誤的版面（ui-spec S3）：title、body、粗體 fix、<ol> fix.1/2、howto、detail。 */
function renderSelectError(r: Exclude<CaptureResult, { ok: true }>): HTMLElement {
  if (r.code === 'page_zoom') {
    const base = 'sender.select.error.pageZoom';
    const box = el('div', { class: 'alert', 'data-tone': 'warning', role: 'alert' });
    const title = el('p', { class: 'alert__title' });
    setCopy(title, `${base}.title`);
    const body = el('div', { class: 'alert__body stack' });
    const fix = el('p');
    fix.append(el('strong', {}, t(`${base}.fix`)));
    const ol = el('ol');
    ol.append(el('li', {}, t(`${base}.fix.1`)), el('li', {}, t(`${base}.fix.2`)));
    body.append(el('p', {}, t(`${base}.body`)), fix, ol, el('p', { class: 'fine-print' }, t(`${base}.note`)));
    box.append(title, body);
    return box;
  }
  if (r.code === 'cancelled' || r.code === 'wrong_surface') {
    const tone = r.code === 'cancelled' ? 'info' : 'warning';
    const box = el('div', { class: 'alert', 'data-tone': tone, role: tone === 'info' ? 'status' : 'alert' });
    const body = el('p', { class: 'alert__body' });
    setCopy(body, r.code === 'cancelled' ? 'sender.select.error.cancelled' : 'sender.select.error.wrongSurface');
    box.append(body);
    return box;
  }
  const d = r as Extract<CaptureResult, { scale: number }>;
  const base = d.code === 'display_too_small' ? 'sender.select.error.display' : 'sender.select.error.multiDisplay';
  const box = el('div', { class: 'alert', 'data-tone': 'warning', role: 'alert' });
  const title = el('p', { class: 'alert__title' });
  setCopy(title, `${base}.title`);
  const body = el('div', { class: 'alert__body stack' });
  const fix = el('p');
  fix.append(el('strong', {}, t(`${base}.fix`)));
  const ol = el('ol');
  ol.append(el('li', {}, t(`${base}.fix.1`, { requiredScale: requiredScalePercent(d.scale) })), el('li', {}, t(`${base}.fix.2`)));
  body.append(el('p', {}, t(`${base}.body`)), fix, ol);
  if (d.code === 'display_too_small') {
    const os = detectOs();
    for (const o of os ? [os] : (['windows', 'mac'] as const)) body.append(el('p', { class: 'muted' }, t(`${base}.howto.${o}`)));
    body.append(
      el('p', { class: 'fine-print' }, t(`${base}.detail`, { width: d.width, height: d.height, scale: Math.round(d.dpr * 100) })),
    );
  }
  box.append(title, body);
  return box;
}

async function pickScreen(): Promise<void> {
  if (!worker) return;
  const slot = $('#select-alert-slot');
  slot.replaceChildren();
  const r = await captureScreen();
  if (!r.ok) {
    slot.replaceChildren(renderSelectError(r));
    return;
  }
  await startPreparing(r);
}

// ───────────── S4 本機準備 ─────────────
async function startPreparing(r: Extract<CaptureResult, { ok: true }>): Promise<void> {
  if (!worker) return;
  active = true;
  showScreen('preparing');
  setStep(4);
  setCheck('warmup', 'running', t('sender.preparing.warmup.running'));
  setCheck('viewer', 'running', '');
  setCheck('connect', 'pending', '');
  $('#viewer-timeout').hidden = true;

  pipeline = new SanitizedPipeline(r.stream, worker, r.plan, {
    onStats: renderStats,
    onFirstRelease: () => {
      firstReleased = true;
      setCheck('warmup', 'pass', t('sender.preparing.warmup.pass'));
      void maybeConnect();
    },
    onFatal: (reason) => endSession({ kind: 'privacy', reason }),
    onSourceEnded: () => endSession({ kind: 'browser' }),
  });
  worker = null; // 由 pipeline 負責結束
  // 分享中縮放或螢幕改變 → 依 release gate 終止（terminate privacy_failure → S7 displayChanged）
  stopDisplayWatch = watchDisplay(r.snapshot, () => endSession({ kind: 'privacy', reason: 'displayChanged' }));
  try {
    await pipeline.start();
  } catch {
    endSession({ kind: 'privacy', reason: 'capture' });
    return;
  }

  try {
    sig = await connectSession(sessionId, senderCreds(), {
      onMessage: (m) => void onSignal(m),
      onClose: (code) => {
        if (!active) return;
        const o = senderCloseOutcome(code); // 加入被拒 → E0；4411 → S6 時間上限；其他 → S8
        endSession(o.kind === 'lost' ? { kind: 'lost', code: sigCloseCode(code) } : o);
      },
    });
  } catch {
    endSession({ kind: 'lost', code: 'connect_failed' });
    return;
  }
  hbTimer = window.setInterval(() => {
    if (pipeline?.isRunning && viewerJoined) sig?.send(heartbeatMsg(pipeline));
  }, CONFIG.heartbeatIntervalMs);
  viewerHintTimer = window.setTimeout(() => {
    if (active && !viewerJoined) $('#viewer-timeout').hidden = false;
  }, CONFIG.viewerJoinHintMs);
}

/**
 * 心跳（host-session-contract §2.4）：lastReleaseAgeMs 的語意不變；暫停中多帶 withheld: 'smallText'（字太小，ADR-013 §7）
 * 或 'busy'（處理不及，PM 12-19 P0），帶到恢復後第一張放行影格為止。只有列舉，不帶框高、延遲或任何畫面資訊。
 */
function heartbeatMsg(p: SanitizedPipeline): Extract<SignalMsg, { type: 'heartbeat' }> {
  const withheld = p.withheld();
  hbWithheld = withheld;
  return { type: 'heartbeat', seq: ++hbSeq, lastReleaseAgeMs: p.lastReleaseAgeMs(), ...(withheld ? { withheld } : {}) };
}

async function onSignal(m: SignalMsg): Promise<void> {
  if (!active) return;
  switch (m.type) {
    case 'join':
      if (m.role !== 'viewer' || viewerJoined) return;
      viewerJoined = true;
      $('#viewer-timeout').hidden = true;
      setCheck('viewer', 'pass', t('sender.preparing.viewer.pass'));
      await maybeConnect();
      return;
    case 'answer': {
      // 第 n 個 answer 對應第 n 個 offer；舊連線遲到的 answer 丟掉（connect-retry.ts OfferGenerations）
      if (!offerGens.takeAnswer()) return;
      const tr = transport;
      await tr?.answer(m.sdp).catch(() => {
        if (transport === tr) endSession({ kind: 'lost', code: 'answer_failed' });
      });
      return;
    }
    case 'ice':
      if (!offerGens.acceptIce()) return; // 目前這一代的 answer 之前到的候選屬於舊連線
      await transport?.ice(m.candidate);
      return;
    case 'terminate':
    case 'peer-left':
      // ADR-003 §3：管理者離開 → 立即結束，不等待、不自動重連
      if (viewerJoined) endSession({ kind: 'peerLeft' });
      return;
    case 'offer':
    case 'heartbeat':
      return;
  }
}

/** 第一個影格放行且管理者已加入後才建立 WebRTC 連線（準備完成前不送任何畫面）。 */
async function maybeConnect(): Promise<void> {
  if (!active || !firstReleased || !viewerJoined || offerGens.current > 0 || !pipeline) return;
  connectStartedAt = performance.now();
  // 總上限（PM 12-30，約 3 分鐘）：涵蓋兩次嘗試和等待憑證生效；到了還沒連上就結束
  connectTotalTimer = window.setTimeout(() => {
    if (active && !sharingSince) endSession({ kind: 'lost', code: 'ice_timeout' });
  }, SENDER_CONNECT_TOTAL_MS);
  await connectAttempt();
}

/**
 * 建立一代連線：拿憑證 → 新的 SenderTransport（只會送 maskedCanvas，和第一次相同）→ heartbeat → offer。
 * 舊的連線在 connectFailed 已經關掉；這裡再確認一次。等待中和重建時都不碰 pipeline，所以不會送出任何未放行的影格。
 */
async function connectAttempt(): Promise<void> {
  const p = pipeline;
  if (!active || !p || sharingSince) return;
  const gen = offerGens.next();
  setCheck('connect', 'running', gen > 1 ? t('sender.preparing.connect.retrying') : '');
  // 12-18：受測者加入以後（joined）signaling 只對帶正確 resumeSecret 的 sender 發 TURN（轉寄連結不能拿）
  const ice = connectIce?.relay ? connectIce : await fetchSessionIceServers(sessionId, resumeSecret ? { ...senderCreds(), resumeSecret } : senderCreds());
  if (!active || pipeline !== p || gen !== offerGens.current) return;
  connectIce = ice; // 拿不到中繼照樣用 STUN 試（同網路可直連），但記在觸發代碼裡（+no_relay），不默默退回
  connectReadyAt = performance.now() + ice.readyInMs;
  transport?.close();
  const tr = new SenderTransport(p.maskedCanvas, ice.iceServers, {
    send: (msg) => {
      if (transport === tr) sig?.send(msg); // 舊連線的候選不送出
    },
    onState: (s) => {
      if (!active || transport !== tr) return;
      if (s === 'connected' && !sharingSince) {
        clearConnectTimers();
        setCheck('connect', 'pass', t('sender.preparing.connect.pass'));
        enterSharing();
      } else if (s === 'failed') {
        if (sharingSince) endSession({ kind: 'lost', code: 'ice_failed' }); // 分享開始後：立即結束，不重試
        else connectFailed(tr, 'ice_failed');
      }
    },
  });
  transport = tr;
  window.clearTimeout(connectAttemptTimer);
  connectAttemptTimer = window.setTimeout(() => connectFailed(tr, 'ice_timeout'), CONNECT_ATTEMPT_MS);
  // 契約 §2.4：offer 之前同步送一次 heartbeat（帶 lastReleaseAgeMs）
  await startAfterHeartbeat(
    () => sig?.send(heartbeatMsg(p)),
    () => tr.start(),
  ).catch(() => {
    if (transport === tr) endSession({ kind: 'lost', code: 'start_failed' });
  });
}

/** 第一次連上之前的失敗：還能重試就關掉這一代、等憑證生效（最多 2 分鐘）再重建一次；不能就結束。 */
function connectFailed(tr: SenderTransport, code: 'ice_failed' | 'ice_timeout'): void {
  if (!active || transport !== tr || sharingSince) return;
  window.clearTimeout(connectAttemptTimer);
  const plan = retryPlan(offerGens.current, connectReadyAt, connectStartedAt, performance.now());
  if (!plan) {
    endSession({ kind: 'lost', code });
    return;
  }
  tr.close();
  transport = null;
  setCheck('connect', 'running', t(plan.waitMs > 0 ? 'sender.preparing.connect.relayWait' : 'sender.preparing.connect.retrying'));
  connectWaitTimer = window.setTimeout(() => void connectAttempt(), plan.waitMs);
}

/** S8 的觸發代碼（設計師 12-30）：說明一行、代碼一行（<code>），只在本機顯示，不送出、不記錄。要在 showScreen 之前填好。 */
function renderLostCode(code: string): void {
  const box = $('#lost-code'); // 說明那一行是 index.html 的 data-copy（applyCopy）
  $('#lost-code-value').textContent = code;
  box.hidden = false;
}

function clearConnectTimers(): void {
  window.clearTimeout(connectAttemptTimer);
  window.clearTimeout(connectWaitTimer);
  window.clearTimeout(connectTotalTimer);
  connectAttemptTimer = connectWaitTimer = connectTotalTimer = undefined;
}

async function cancelPreparing(): Promise<void> {
  // 停止擷取，回到 S3。B2：同一個連結重新加入（joined 斷線後 DO 回到 checked），換新的 resumeSecret
  stopAll(viewerJoined ? 'user_stop' : null);
  const btn = $<HTMLButtonElement>('#btn-pick');
  btn.setAttribute('aria-busy', 'true');
  btn.disabled = true;
  await newResume();
  goSelect();
  try {
    worker = (await startAnalysisWorker(SELFTEST_W, SELFTEST_H)).worker;
  } catch {
    void goSelfcheck();
  } finally {
    btn.removeAttribute('aria-busy');
    btn.disabled = false;
  }
}

// ───────────── S5 分享中 ─────────────
function enterSharing(): void {
  // S4 的暫停提示交給 S5：還在暫停的話，pipeline 下一次 stats（≤ 500 ms）會打開 S5 的提示並換標題
  $('#prep-smalltext').hidden = true;
  sharingSince = performance.now();
  showScreen('sharing');
  setStep(4);
  setCopy($('#share-status-text'), 'sender.sharing.title', undefined, 'none');
  setTitle('title.sender.sharing');
  $('#hud-elapsed').textContent = formatElapsed(0);
  uiTimer = window.setInterval(() => {
    $('#hud-elapsed').textContent = formatElapsed(performance.now() - sharingSince);
  }, 1000);
}

/** S5 的放行狀態：pipeline 的 ReleaseStatus，加上暫停（字太小、處理不及共用 ui-spec S5 的 releaseShort.paused、warning）。 */
type ShownRelease = ReleaseStatus | 'paused';
const RELEASE_TONE: Record<ShownRelease, Tone> = { normal: 'success', slow: 'warning', critical: 'danger', paused: 'warning' };

/**
 * S4 的字太小暫停（設計師 12-18）：S4 沒有自己的分頁標題（沿用 title.sender.idle），暫停時換成 title.sender.paused，恢復時換回。
 * 只在狀態改變時更新，避免每 500 ms 的 stats 重設 role="status" 的內容或標題。
 */
function renderPrepPause(on: boolean): void {
  const el = $('#prep-smalltext');
  if (el.hidden === !on) return;
  el.hidden = !on;
  setTitle(on ? 'title.sender.paused' : 'title.sender.idle');
}

function renderStats(s: PipelineStats): void {
  // 暫停原因變了（進入、換原因、離開）：不等下一次每秒的心跳，立刻補送一次，管理者端馬上換成暫停或回到即時。
  // 否則 withheld 最多晚 1 秒才到，這段時間 lastReleaseAgeMs 已經超過 1.5 秒，管理者端會先看到 stale（PM 12-19，QA 第 41 → 30 頁）。
  // 條件和每秒的心跳相同；週期心跳照舊（host-session-contract §2.4）。signaling 的限流是每 10 秒 200 則，多這幾則沒有影響。
  if (pipeline?.isRunning && viewerJoined && pipeline.withheld() !== hbWithheld) sig?.send(heartbeatMsg(pipeline));
  if (!sharingSince) {
    // S4 只會有字太小暫停：處理不及只在放行過以後才會進入（pipeline.ts onRejected）
    if (active) renderPrepPause(s.withheldReason === 'smallText');
    return;
  }
  const shown: ShownRelease = s.withheld ? 'paused' : s.status;
  const reason: WithholdReason | null = s.withheld ? (s.withheldReason ?? 'smallText') : null;
  const tone = RELEASE_TONE[shown];
  const meter = $('#hud-meter');
  if (s.withheld) {
    // 暫停中沒有送出任何畫面：送出延遲顯示「—」（ui-spec S5）
    $('#hud-latency').textContent = '—';
    meter.style.setProperty('--value', '0');
    meter.setAttribute('aria-valuenow', '0');
    meter.setAttribute('aria-valuetext', '—');
  } else if (s.lastLatencyMs !== null) {
    const sec = s.lastLatencyMs / 1000;
    const text = t('sender.sharing.hud.latency.value', { seconds: sec.toFixed(1) });
    $('#hud-latency').textContent = text;
    meter.style.setProperty('--value', Math.min(1, sec / 2).toFixed(2));
    meter.setAttribute('aria-valuenow', sec.toFixed(1));
    meter.setAttribute('aria-valuetext', text);
  }
  meter.dataset.tone = tone;
  if (shown !== releaseStatus || reason !== shownPauseReason) {
    releaseStatus = shown;
    shownPauseReason = reason;
    $('#hud-release').dataset.tone = tone;
    $('#hud-release-short').textContent = t(`sender.sharing.releaseShort.${shown}`);
    // 暫停時長說明由上方的提示負責（sender.sharing.smallText.*／sender.sharing.busy.*），這裡留空
    $('#hud-release-long').textContent = shown === 'paused' ? '' : t(`sender.sharing.release.${shown}`);
    $('#share-status').dataset.tone = tone;
    $('#share-smalltext').hidden = reason !== 'smallText';
    $('#share-busy').hidden = reason !== 'busy';
    setTitle(reason === 'busy' ? 'title.sender.busy' : reason === 'smallText' ? 'title.sender.paused' : shown === 'normal' ? 'title.sender.sharing' : 'title.sender.slow');
  }
}

// ───────────── 結束（S6／S7／S8） ─────────────
/**
 * 停止順序：關 gate、停原始擷取（pipeline.stop）→ 通知對方 → 停止送出的 track 並關閉連線 → 清除遮蔽畫布。
 * 清除畫布要在送出 track 停止之後，避免把清除動作當成一張新影格送出。
 */
function stopAll(reason: TerminateReason | null): StopDiag | null {
  stopDisplayWatch?.();
  stopDisplayWatch = null;
  active = false;
  pipeline?.stop();
  const diag = pipeline?.stopDiag() ?? null;
  if (reason) sig?.send({ type: 'terminate', reason });
  transport?.close();
  pipeline?.wipe();
  window.clearInterval(hbTimer);
  window.clearInterval(uiTimer);
  window.clearTimeout(viewerHintTimer);
  clearConnectTimers();
  offerGens = new OfferGenerations();
  connectIce = null;
  const s = sig;
  window.setTimeout(() => s?.close(), 200); // 讓 terminate 先送出
  worker?.terminate();
  pipeline = null;
  transport = null;
  sig = null;
  worker = null;
  firstReleased = false;
  viewerJoined = false;
  sharingSince = 0;
  releaseStatus = null;
  shownPauseReason = null;
  hbWithheld = null;
  $('#share-smalltext').hidden = true;
  $('#prep-smalltext').hidden = true;
  return diag;
}

/**
 * 停止畫面的診斷行（stop-diag.ts；ui-spec S7、S8，sender.diag.*）。沒有數字時說明句和診斷行整組不顯示。
 * 要在 showScreen 之前填好：顯示之後才更新內容會被報讀器再唸一次。{page} 用和所在那一行相同的語言。
 */
function renderDiag(screen: 'terminated' | 'lost', d: StopDiag | null): void {
  const box = $(`#${screen}-diag`);
  box.hidden = d === null;
  if (!d) return;
  setCopy($(`#${screen}-diag-label`), 'sender.diag.label');
  const nums = { captureMs: d.captureMs, analysisMs: d.analysisMs, waitMs: d.waitMs };
  const page = d.background ? 'sender.diag.page.back' : 'sender.diag.page.front';
  const line = $(`#${screen}-diag-line`);
  line.textContent = t('sender.diag.line', { ...nums, page: t(page) });
  const en = document.createElement('span');
  en.className = 'en';
  en.lang = 'en';
  en.textContent = tEn('sender.diag.line', { ...nums, page: tEn(page) ?? '' }) ?? '';
  line.append(en);
}

function endSession(e: EndKind): void {
  if (!active) return;
  // stopAll 會清掉 connectIce：先記下這次有沒有中繼。還沒拿過憑證（建立連線之前就斷）→ 不加 +no_relay
  const relayForCode = connectIce ? connectIce.relay : true;
  // contracts v0.9：還沒送出任何畫面就因速度不足結束 → performance_insufficient；送出過任何一幀 → privacy_failure
  const diag = stopAll(
    e.kind === 'privacy'
      ? e.reason === 'firstFrameTimeout'
        ? 'performance_insufficient'
        : 'privacy_failure'
      : e.kind === 'lost' || e.kind === 'timeLimit' || e.kind === 'entry'
        ? null // 連線已經被 DO 關閉，不送 terminate
        : 'user_stop',
  );
  setStep(0);
  clearResume();
  for (const p of document.querySelectorAll<HTMLElement>('[data-close-fallback]')) p.hidden = true;
  switch (e.kind) {
    case 'entry':
      showEntryError(e.error);
      return;
    case 'user':
    case 'browser':
    case 'peerLeft':
    case 'timeLimit': {
      const lead = {
        user: 'sender.stopped.lead.user',
        browser: 'sender.stopped.lead.browser',
        peerLeft: 'sender.stopped.lead.peerLeft',
        timeLimit: 'sender.stopped.lead.timeLimit',
      }[e.kind];
      setCopy($('#stopped-lead'), lead);
      showScreen('stopped');
      setTitle('title.sender.stopped');
      return;
    }
    case 'privacy':
      {
        // 有專屬 lead／tip 的原因（ui-spec S7）；其他用預設
        const r = e.reason;
        // 字太小（ADR-013 §7）從 12-18 起不終止，改成在 S5 暫停，所以這裡沒有 smallText
        const ownLead = r === 'displayChanged' || r === 'firstFrameTimeout';
        const ownTip = r === 'displayChanged';
        setCopy($('#terminated-lead'), ownLead ? `sender.terminated.lead.${r}` : 'sender.terminated.lead');
        setCopy($('#terminated-tip'), ownTip ? `sender.terminated.tip.${r}` : 'sender.terminated.tip');
      }
      $('#terminated-reason').textContent = `${t('sender.terminated.reason.label')}：${t(`sender.terminated.reason.${e.reason}`)}`;
      renderDiag('terminated', diag);
      showScreen('terminated');
      setTitle('title.sender.terminated');
      return;
    case 'lost':
      renderLostCode(lostCode(e.code, relayForCode));
      renderDiag('lost', diag);
      showScreen('lost');
      setTitle('title.sender.stopped');
      return;
  }
}
