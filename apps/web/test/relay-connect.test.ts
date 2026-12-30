// @vitest-environment happy-dom
/**
 * 連線修復（PM 12-30）：拿不到備用連線路線（TURN）時不默默退回 STUN、S2 第 5 項的 warn、第一次連上之前重建一次、
 * 舊連線的訊息不混進新連線、只在本機顯示的觸發代碼。測試只用假的回應，不連任何服務。
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../src/copy/en.json';
import zh from '../src/copy/zh-TW.json';
import { applyCopy, t } from '../src/shared/i18n';
import {
  CONNECT_ATTEMPT_MS,
  CONNECT_MAX_ATTEMPTS,
  OfferGenerations,
  SENDER_CONNECT_TOTAL_MS,
  VIEWER_CONNECT_TOTAL_MS,
  lostCode,
  retryPlan,
  sigCloseCode,
} from '../src/shared/connect-retry';
import { ICE_BUDGET, ICE_RETRY_DELAYS_MS, TURN_READY_MAX_MS, fetchSessionIceServers, hasRelayUrl, resetIceBudget } from '../src/shared/signaling';
import { checksAllowNext, networkCheckState, renderCheck } from '../src/sender/checklist';
import { SenderTransport } from '../src/sender/transport';
import { getView, showEnd, showRelayWait, showWaiting } from '../src/viewer/stage';

const ROOT = resolve(import.meta.dirname, '..');
const src = (p: string) => readFileSync(join(ROOT, 'src', p), 'utf8');
const ID = '0123456789abcdef0123456789abcdef';
const KEY = 'fedcba9876543210fedcba9876543210';
const SENDER = { role: 'sender' as const, resumeHash: 'c'.repeat(64) };
const VIEWER = { role: 'viewer' as const, hostKey: KEY };
const zhMap = zh as Record<string, string>;
const enMap = en as Record<string, string>;

/** 假的 TURN 回應（只用來測格式，不是真的憑證）。 */
const TURN_OK = { iceServers: [{ urls: 'stun:stun.example:3478' }, { urls: ['turn:turn.example:3478?transport=udp'], username: 'u', credential: 'c' }], turn: true };
const STUN_ONLY = { iceServers: [{ urls: ['stun:stun.example:3478'] }], turn: false };

function fakeFetch(...responses: Array<{ status: number; body?: unknown } | 'throw'>) {
  const calls: string[] = [];
  let i = 0;
  const f = (async (url: string) => {
    calls.push(url);
    const r = responses[Math.min(i++, responses.length - 1)]!;
    if (r === 'throw') throw new TypeError('network');
    return new Response(r.body === undefined ? '' : JSON.stringify(r.body), { status: r.status });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const noSleep = () => {
  const waits: number[] = [];
  return { waits, sleep: async (ms: number) => void waits.push(ms) };
};

const load = (page: string): Document => {
  const html = readFileSync(join(ROOT, page), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body'), html.lastIndexOf('</body>')).replace(/<body[^>]*>/, '').replace(/<script\b[\s\S]*?<\/script>/g, '');
  applyCopy(document);
  return document;
};

const PASS_WORDS = /通過|正常|全部|pass|passed|\bok\b|all set/i;

beforeEach(() => resetIceBudget());

describe('fetchSessionIceServers: relay is only true with turn:true and a turn:/turns: URL', () => {
  it('a TURN response → ok, relay, readyInMs 0', async () => {
    const { f } = fakeFetch({ status: 200, body: TURN_OK });
    const r = await fetchSessionIceServers(ID, SENDER, f);
    expect(r).toMatchObject({ ok: true, relay: true, readyInMs: 0 });
    expect(r.iceServers).toEqual(TURN_OK.iceServers);
  });

  it('server fell back to STUN (no secret, upstream error or timeout → 200 + turn:false) → ok but no relay', async () => {
    const { f } = fakeFetch({ status: 200, body: STUN_ONLY });
    expect(await fetchSessionIceServers(ID, SENDER, f)).toMatchObject({ ok: true, relay: false, readyInMs: 0 });
  });

  it('turn:true without any turn: URL, or an empty list → no relay', async () => {
    expect((await fetchSessionIceServers(ID, SENDER, fakeFetch({ status: 200, body: { iceServers: [{ urls: 'stun:x' }], turn: true } }).f)).relay).toBe(false);
    const empty = await fetchSessionIceServers(ID, SENDER, fakeFetch({ status: 200, body: { iceServers: [], turn: true } }).f);
    expect(empty).toMatchObject({ ok: true, relay: false });
    expect(hasRelayUrl(empty.iceServers)).toBe(false); // 用前端自己的 STUN 備援
  });

  it('a turn: URL without turn:true → no relay; turns: counts', async () => {
    expect((await fetchSessionIceServers(ID, SENDER, fakeFetch({ status: 200, body: { iceServers: TURN_OK.iceServers } }).f)).relay).toBe(false);
    expect(hasRelayUrl([{ urls: ['stun:a', 'turns:b:443?transport=tcp'] }])).toBe(true);
    expect(hasRelayUrl([{ urls: 'TURN:b' }])).toBe(true);
    expect(hasRelayUrl([{ urls: 'stun:turn.example' }])).toBe(false); // 只看 scheme
  });

  it('turnReadyInMs is a relative wait, clamped to 0–120000; ignored without relay', async () => {
    const ready = async (v: unknown, body: object = TURN_OK) => (await fetchSessionIceServers(ID, SENDER, fakeFetch({ status: 200, body: { ...body, turnReadyInMs: v } }).f)).readyInMs;
    expect(await ready(45_000.4)).toBe(45_000);
    expect(await ready(999_999)).toBe(TURN_READY_MAX_MS);
    expect(await ready(-5)).toBe(0);
    expect(await ready('60000')).toBe(0);
    expect(await ready(Number.NaN)).toBe(0);
    expect(await ready(30_000, STUN_ONLY)).toBe(0);
  });

  it('403, 404 and 429 capped are not retried', async () => {
    for (const [status, body, error] of [
      [403, { error: 'forbidden' }, 'forbidden'],
      [404, { error: 'not_found' }, 'not_found'],
      [429, { error: 'capped' }, 'capped'],
    ] as const) {
      resetIceBudget();
      const { f, calls } = fakeFetch({ status, body });
      const s = noSleep();
      const r = await fetchSessionIceServers(ID, SENDER, f, { sleep: s.sleep });
      expect(r, String(status)).toMatchObject({ ok: false, relay: false, error });
      expect(calls).toHaveLength(1);
      expect(s.waits).toEqual([]);
    }
  });

  it('network errors, 5xx (incl. 503 unavailable) and 429 rate_limited are retried at most twice (2 s, 5 s), onRetry once', async () => {
    for (const r of ['throw', { status: 500 }, { status: 503, body: { error: 'unavailable' } }, { status: 429, body: { error: 'rate_limited' } }] as const) {
      resetIceBudget();
      const { f, calls } = fakeFetch(r);
      const s = noSleep();
      const onRetry = vi.fn();
      const out = await fetchSessionIceServers(ID, SENDER, f, { sleep: s.sleep, onRetry });
      expect(out.ok).toBe(false);
      expect(out.relay).toBe(false);
      expect(calls).toHaveLength(1 + ICE_RETRY_DELAYS_MS.length);
      expect(s.waits).toEqual([...ICE_RETRY_DELAYS_MS]);
      expect(onRetry).toHaveBeenCalledTimes(1);
    }
    expect(ICE_RETRY_DELAYS_MS).toEqual([2_000, 5_000]);
  });

  it('a retry that succeeds returns the TURN result', async () => {
    const { f, calls } = fakeFetch({ status: 503, body: { error: 'unavailable' } }, { status: 200, body: { ...TURN_OK, turnReadyInMs: 90_000 } });
    const r = await fetchSessionIceServers(ID, VIEWER, f, { sleep: noSleep().sleep });
    expect(r).toMatchObject({ ok: true, relay: true, readyInMs: 90_000 });
    expect(calls).toHaveLength(2);
  });

  it('per-page budget: sender 6, viewer 4 per 60 s (both pages behind one NAT stay within the IP limit of 10)', async () => {
    expect(ICE_BUDGET.sender + ICE_BUDGET.viewer).toBeLessThanOrEqual(10);
    expect(ICE_BUDGET.windowMs).toBe(60_000);
    let now = 0;
    const { f, calls } = fakeFetch('throw');
    const opts = { sleep: async () => void (now += 1), now: () => now };
    await fetchSessionIceServers(ID, SENDER, f, opts); // 3
    await fetchSessionIceServers(ID, SENDER, f, opts); // 3 → 6
    const r = await fetchSessionIceServers(ID, SENDER, f, opts); // 預算用完：不送
    expect(calls).toHaveLength(6);
    expect(r).toMatchObject({ ok: false, relay: false, error: 'rate_limited' });
    now += 60_000;
    await fetchSessionIceServers(ID, SENDER, fakeFetch({ status: 200, body: TURN_OK }).f, opts);
    resetIceBudget();
    const v = fakeFetch('throw');
    await fetchSessionIceServers(ID, VIEWER, v.f, opts);
    await fetchSessionIceServers(ID, VIEWER, v.f, opts);
    expect(v.calls).toHaveLength(4);
  });
});

describe('S2 item 5 never shows a pass without relay (QA 12-30)', () => {
  const cases: Array<[string, boolean, { ok: boolean; relay: boolean }]> = [
    ['no secret / upstream error / timeout / turn:false / empty list (200, no relay)', true, { ok: true, relay: false }],
    ['403 / 404 / capped / 429 / 5xx / network (not ok)', true, { ok: false, relay: false }],
    ['signaling unhealthy', false, { ok: true, relay: true }],
  ];
  for (const [name, healthy, ice] of cases) {
    it(`${name} → warn or fail`, () => {
      expect(['warn', 'fail']).toContain(networkCheckState(healthy, ice).state);
    });
  }

  it('relay → pass; 200 without relay → warn with noRelay; not ok → fail', () => {
    expect(networkCheckState(true, { ok: true, relay: true })).toEqual({ state: 'pass', key: 'sender.selfcheck.network.pass' });
    expect(networkCheckState(true, { ok: true, relay: false })).toEqual({ state: 'warn', key: 'sender.selfcheck.network.noRelay' });
    expect(networkCheckState(true, { ok: false, relay: false }).state).toBe('fail');
  });

  it('DOM: warn row has its own state, reads "attention" (not pass), and no pass wording anywhere in the row', () => {
    const d = load('index.html');
    const li = d.querySelector<HTMLElement>('[data-check="network"]')!;
    renderCheck(li, 'warn', t('sender.selfcheck.network.noRelay'));
    expect(li.dataset.state).toBe('warn');
    expect(li.dataset.state).not.toBe('pass');
    const status = li.querySelector('.checklist__status')!;
    expect(status.textContent).toBe(t('a11y.checkWarn', { label: li.querySelector('.checklist__label')!.textContent ?? '' }));
    expect(status.textContent).not.toBe(t('a11y.checkPass', { label: li.querySelector('.checklist__label')!.textContent ?? '' }));
    expect(li.querySelector('.checklist__label')!.getAttribute('aria-hidden')).toBe('true');
    expect(li.textContent).not.toMatch(PASS_WORDS);
    expect(li.textContent).not.toContain('✓');
    // pass 會換回「通過」，warn → running 清掉狀態文字
    renderCheck(li, 'running', '');
    expect(li.querySelector('.checklist__status')!.textContent).toBe('');
  });

  it('new copy has no pass wording; both languages exist', () => {
    for (const k of [
      'sender.selfcheck.network.noRelay',
      'sender.selfcheck.network.noRelay.title',
      'sender.selfcheck.network.noRelay.body',
      'sender.selfcheck.network.relayWait',
      'a11y.checkWarn',
    ]) {
      expect(zhMap[k], k).toBeTruthy();
      expect(enMap[k], k).toBeTruthy();
      expect(zhMap[k], k).not.toMatch(/通過|正常/);
      expect(enMap[k], k).not.toMatch(/\bpass(ed)?\b|\bnormal\b|all set/i);
    }
  });

  it('CSS: warn uses the warning colour, never the success tick', () => {
    const css = readFileSync(join(ROOT, 'src/styles/base.css'), 'utf8');
    const rules = [...css.matchAll(/([^{}]*data-state="warn"[^{}]*)\{([^}]*)\}/g)];
    expect(rules.length).toBeGreaterThan(0);
    for (const [, , body] of rules) {
      expect(body).not.toMatch(/success|✓|\\2713/);
    }
    expect(rules.some(([, , body]) => /--color-warning/.test(body!))).toBe(true);
  });

  it('"Next" is allowed with warn only on the network row', () => {
    const row = (check: string, state: string) => {
      const li = document.createElement('li');
      li.dataset.check = check;
      li.dataset.state = state;
      return li;
    };
    expect(checksAllowNext([row('browser', 'pass'), row('network', 'warn')])).toBe(true);
    expect(checksAllowNext([row('perf', 'warn'), row('network', 'pass')])).toBe(false);
    expect(checksAllowNext([row('browser', 'pass'), row('network', 'fail')])).toBe(false);
    expect(checksAllowNext([row('browser', 'pass'), row('network', 'running')])).toBe(false);
    expect(checksAllowNext([])).toBe(false);
  });

  it('sender page: warn shows the alert (status) and both buttons, Next is described by it; a new check removes that', () => {
    const main = src('sender/main.ts');
    const fn = main.slice(main.indexOf('function showNoRelay'), main.indexOf('\n}\n', main.indexOf('function showNoRelay')));
    expect(fn).toContain("'data-tone': 'warning', role: 'status'");
    expect(fn).toContain("next.setAttribute('aria-describedby', 'no-relay-title no-relay-body')");
    expect(fn).toContain("$<HTMLButtonElement>('#btn-retry').hidden = false");
    const go = main.slice(main.indexOf('async function goSelfcheck'), main.indexOf('\n}\n', main.indexOf('async function goSelfcheck')));
    expect(go).toContain("next.removeAttribute('aria-describedby')");
    const net = main.slice(main.indexOf('async function checkNetwork'), main.indexOf('\n}\n', main.indexOf('async function checkNetwork')));
    expect(net).toContain('networkCheckState(healthy, ice)');
    expect(net).toContain('if (!ice.relay) showNoRelay(next)');
  });
});

describe('first connection: one rebuild before the first connect, bounded in time', () => {
  it('limits: 2 attempts, 30 s per attempt, sender total covers attempt + 120 s wait + attempt, viewer total is longer', () => {
    expect(CONNECT_MAX_ATTEMPTS).toBe(2);
    expect(CONNECT_ATTEMPT_MS).toBe(30_000);
    expect(SENDER_CONNECT_TOTAL_MS).toBeGreaterThanOrEqual(2 * CONNECT_ATTEMPT_MS + TURN_READY_MAX_MS);
    expect(SENDER_CONNECT_TOTAL_MS).toBeLessThanOrEqual(200_000); // 約 3 分鐘
    expect(VIEWER_CONNECT_TOTAL_MS).toBeGreaterThan(SENDER_CONNECT_TOTAL_MS);
  });

  it('retryPlan: retry right away when credentials are ready; wait until ready otherwise; never a third attempt', () => {
    expect(retryPlan(1, 0, 0, 10_000)).toEqual({ waitMs: 0 });
    expect(retryPlan(1, 100_000, 0, 10_000)).toEqual({ waitMs: 90_000 });
    expect(retryPlan(2, 0, 0, 10_000)).toBeNull();
    expect(retryPlan(3, 0, 0, 10_000)).toBeNull();
    // 等完以後已經超過總上限 → 不重試
    expect(retryPlan(1, 200_000, 0, 10_000)).toBeNull();
    expect(retryPlan(1, 0, 0, SENDER_CONNECT_TOTAL_MS)).toBeNull();
  });

  it('sender: failed after sharing started ends immediately (no retry); before that goes through connectFailed', () => {
    const main = src('sender/main.ts');
    const fn = main.slice(main.indexOf('async function connectAttempt'), main.indexOf('\n}\n', main.indexOf('async function connectAttempt')));
    expect(fn).toMatch(/if \(sharingSince\) endSession\(\{ kind: 'lost', code: 'ice_failed' \}\);[^\n]*\n\s*else connectFailed\(tr, 'ice_failed'\);/);
    const cf = main.slice(main.indexOf('function connectFailed'), main.indexOf('\n}\n', main.indexOf('function connectFailed')));
    expect(cf).toContain('if (!active || transport !== tr || sharingSince) return;');
    expect(cf).toContain('retryPlan(offerGens.current, connectReadyAt, connectStartedAt, performance.now())');
    // 只在 maybeConnect 開始一次；之後只由 connectFailed 重建
    const mc = main.slice(main.indexOf('async function maybeConnect'), main.indexOf('\n}\n', main.indexOf('async function maybeConnect')));
    expect(mc).toContain('offerGens.current > 0');
    expect(mc).toContain('SENDER_CONNECT_TOTAL_MS');
    expect(main.match(/void connectAttempt\(\)/g)).toHaveLength(1);
  });

  it('sender: stopAll (cancel, peer left, capture failure, any end) clears every connect timer and generation', () => {
    const main = src('sender/main.ts');
    const fn = main.slice(main.indexOf('function stopAll'), main.indexOf('\n}\n', main.indexOf('function stopAll')));
    expect(fn).toContain('clearConnectTimers();');
    expect(fn).toContain('offerGens = new OfferGenerations();');
    expect(fn).toContain('connectIce = null;');
    const clr = main.slice(main.indexOf('function clearConnectTimers'), main.indexOf('\n}\n', main.indexOf('function clearConnectTimers')));
    for (const v of ['connectAttemptTimer', 'connectWaitTimer', 'connectTotalTimer']) expect(clr).toContain(`window.clearTimeout(${v})`);
  });

  it('sender: the rebuild only uses the masked canvas (no new capture), and the relay result is never ignored', () => {
    const main = src('sender/main.ts');
    const fn = main.slice(main.indexOf('async function connectAttempt'), main.indexOf('\n}\n', main.indexOf('async function connectAttempt')));
    expect(fn).toContain('new SenderTransport(p.maskedCanvas, ice.iceServers');
    expect(fn).not.toMatch(/getDisplayMedia|captureScreen/);
    expect(fn).toContain('connectIce = ice;');
    expect(main).not.toMatch(/const \{ iceServers \} = await fetchSessionIceServers/);
  });

  it('viewer: a failure before the first connect waits for the rebuilt offer; after connecting (or a second failure) it ends', () => {
    const sv = src('viewer/session-view.ts');
    expect(sv).toContain("if (!connected && st === 'failed' && offers < CONNECT_MAX_ATTEMPTS) return awaitRebuild();");
    expect(sv).toContain("finish('lost', 'ice_failed');");
    expect(sv).toContain('VIEWER_CONNECT_TOTAL_MS');
    expect(sv).toContain('window.clearTimeout(connectTotalTimer);');
    // 第 1 個 offer 處理失敗 → 管理者端直接結束（不會留下沒有 answer 的 offer 讓世代錯位）
    expect(sv).toContain(".catch(() => finish('lost', 'offer_failed'))");
    expect(sv).toMatch(/async function onOffer\(sdp: string\): Promise<void> \{\n\s*if \(finished\) return;/);
  });
});

describe('old connection messages never reach the new one (PM 12-30 point 2)', () => {
  it('the n-th answer belongs to the n-th offer; a late answer from the old offer is dropped', () => {
    const g = new OfferGenerations();
    expect(g.acceptIce()).toBe(false);
    g.next(); // 第 1 代
    g.next(); // 第 1 代失敗，重建第 2 代（第 1 代的 answer 還沒到）
    expect(g.acceptIce()).toBe(false);
    expect(g.takeAnswer()).toBe(false); // 遲到的第 1 代 answer
    expect(g.acceptIce()).toBe(false); // 第 1 代的候選
    expect(g.takeAnswer()).toBe(true); // 第 2 代
    expect(g.acceptIce()).toBe(true);
    expect(g.takeAnswer()).toBe(false); // 多出來的 answer
  });

  it('answer already applied for gen 1 → candidates of gen 1 are taken until the rebuild', () => {
    const g = new OfferGenerations();
    g.next();
    expect(g.takeAnswer()).toBe(true);
    expect(g.acceptIce()).toBe(true);
    g.next();
    expect(g.acceptIce()).toBe(false);
    expect(g.takeAnswer()).toBe(true);
    expect(g.acceptIce()).toBe(true);
  });

  it('sender page uses the generations for answer and ice; old transport callbacks are ignored', () => {
    const main = src('sender/main.ts');
    expect(main).toContain('if (!offerGens.takeAnswer()) return;');
    expect(main).toContain('if (!offerGens.acceptIce()) return;');
    expect(main).toContain('if (transport === tr) sig?.send(msg);');
    expect(main).toContain('if (!active || transport !== tr) return;');
  });

  it('sender transport: candidates gathered before the offer is sent go out after the offer', async () => {
    const sent: string[] = [];
    class FakePc {
      onicecandidate: ((e: { candidate: unknown }) => void) | null = null;
      onconnectionstatechange: (() => void) | null = null;
      connectionState = 'new';
      addTrack() {
        return { getParameters: () => ({}), setParameters: async () => undefined };
      }
      async createOffer() {
        return { type: 'offer', sdp: 'v=0' };
      }
      async setLocalDescription() {
        this.onicecandidate?.({ candidate: { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'a' } });
      }
      close() {}
    }
    vi.stubGlobal('RTCPeerConnection', FakePc);
    const track = { contentHint: '', stop: () => undefined };
    const canvas = { captureStream: () => ({ getVideoTracks: () => [track], getTracks: () => [track] }) } as unknown as HTMLCanvasElement;
    const tr = new SenderTransport(canvas, [], { send: (m) => void sent.push(m.type), onState: () => undefined });
    await tr.start();
    expect(sent).toEqual(['offer', 'ice']);
    vi.unstubAllGlobals();
  });

  it('viewer: candidates of a generation are sent only after its answer', () => {
    const sv = src('viewer/session-view.ts');
    const fn = sv.slice(sv.indexOf('async function onOffer'), sv.indexOf('\n  }\n', sv.indexOf('async function onOffer')));
    expect(fn).toMatch(/if \(answered\) sig\?\.send\(\{ type: 'ice', candidate \}\);\n\s*else early\.push\(candidate\);/);
    expect(fn).toMatch(/let answered = false;/); // 每一代從「還沒送 answer」開始
    expect(fn.match(/answered = true;/g)).toHaveLength(1);
    expect(fn.indexOf('answered = true;')).toBeGreaterThan(fn.indexOf("sig?.send({ type: 'answer'"));
    const a = fn.indexOf("sig?.send({ type: 'answer'");
    const b = fn.indexOf('for (const candidate of early.splice(0))');
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    // offer 依序處理
    expect(sv).toContain('offerChain = offerChain.then(() => onOffer(sdp))');
  });
});

describe('local-only lost codes', () => {
  it('fixed enum + close code number, +no_relay suffix; nothing else', () => {
    expect(lostCode('ice_failed', true)).toBe('ice_failed');
    expect(lostCode('ice_failed', false)).toBe('ice_failed+no_relay');
    expect(sigCloseCode(1006)).toBe('sig_close_1006');
    expect(sigCloseCode(-1)).toBe('sig_close_0');
    expect(sigCloseCode(1.5)).toBe('sig_close_0');
    expect(sigCloseCode(100_000)).toBe('sig_close_0');
  });

  it('S8: #lost-code is hidden by default, label bound to sender.lost.code.label, value in <code>', () => {
    const d = load('index.html');
    const box = d.getElementById('lost-code')!;
    expect(box.closest('section[data-screen="lost"]')).not.toBeNull();
    expect(box.hidden).toBe(true);
    expect(box.querySelector('[data-copy="sender.lost.code.label"]')!.textContent!.startsWith(zhMap['sender.lost.code.label']!)).toBe(true);
    expect(box.querySelector('code#lost-code-value')).not.toBeNull();
    const diag = d.getElementById('lost-diag')!;
    expect(diag.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('sender: every lost path carries a code, the code is rendered before the screen is shown, and is never sent', () => {
    const main = src('sender/main.ts');
    expect(main).not.toMatch(/kind: 'lost' \}\)/);
    const lost = main.slice(main.indexOf("    case 'lost':\n      renderLostCode("));
    expect(lost.indexOf('renderLostCode(')).toBeLessThan(lost.indexOf("showScreen('lost')"));
    const fn = main.slice(main.indexOf('function renderLostCode'), main.indexOf('\n}\n', main.indexOf('function renderLostCode')));
    expect(fn).not.toMatch(/send|fetch|console|localStorage|sessionStorage/);
  });

  it('viewer: lost with a code shows label + <code>; other end states and lost without code do not', () => {
    const d = load('host.html');
    const view = getView(d);
    showEnd(view, 'lost', { code: 'ice_failed+no_relay' });
    expect(view.result.querySelector('code')!.textContent).toBe('ice_failed+no_relay');
    expect(view.result.textContent).toContain(zhMap['viewer.lost.code.label']!);
    showEnd(view, 'lost');
    expect(view.result.querySelector('code')).toBeNull();
    showEnd(view, 'user_stop', { code: 'ice_failed' });
    expect(view.result.querySelector('code')).toBeNull();
  });

  it('viewer: relay wait replaces the waiting body only (title unchanged), never on a live stage', () => {
    const d = load('host.html');
    const view = getView(d);
    showWaiting(view, true);
    const title = view.overlayTitle.textContent;
    showRelayWait(view);
    expect(view.result.textContent).toBe(t('viewer.relayWait'));
    expect(view.overlayTitle.textContent).toBe(title);
    view.stage.dataset.state = 'live';
    view.result.replaceChildren();
    showRelayWait(view);
    expect(view.result.textContent).toBe('');
  });

  it('viewer: candidates queue behind the offer, so none reach the previous connection while credentials are refetched', () => {
    const sv = src('viewer/session-view.ts');
    const ice = sv.slice(sv.indexOf("case 'ice':"), sv.indexOf("case 'heartbeat':"));
    expect(ice).toMatch(/offerChain = offerChain\.then\([\s\S]*!finished && pc && m\.candidate[\s\S]*addIceCandidate/);
    expect(ice).toContain('await offerChain;');
  });
});

afterEach(() => vi.unstubAllGlobals());
