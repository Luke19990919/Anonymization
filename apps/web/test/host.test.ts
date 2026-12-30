// @vitest-environment happy-dom
/**
 * 主持人頁 v1（B2 步驟 3；ui-spec §4A.v1、§4A.8、§4，host-session-contract v2）。
 * 純邏輯（flow.ts）＋觀看區的 DOM（stage.ts）＋原始碼的靜態檢查（hostKey 只在記憶體、沒有 v1.1 的 key）。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RULES_FINGERPRINT } from '@anon/privacy-core';
import {
  EXPIRY_SLACK_MS,
  V1_DOMAIN,
  classifyHostClose,
  expiryNoticeAt,
  formatHHMM,
  guardsUnload,
  hostFingerprint,
  initialCreateState,
  leaveNoteKey,
  runCreate,
  type CreateApi,
} from '../src/host/flow';
import { computeFingerprint } from '../src/shared/fingerprint';
import type { Result, SessionApiError, SessionInfo } from '../src/shared/session-api';
import { attachStream, getView, showEnd, showError, showReplaced } from '../src/viewer/stage';

const ROOT = resolve(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const ID = '0123456789abcdef0123456789abcdef';
const KEY = 'fedcba9876543210fedcba9876543210';
/** 假的主持人通行碼（測試用，不是真的值）。 */
const PASS = 'test-passcode-not-real';

type Call = 'create' | 'checked' | 'get' | 'fp';
function fakeApi(plan: { create?: (Result<{ sessionId: string; hostKey: string; expiresAt: number }>)[]; checked?: Result<null>[]; get?: Result<SessionInfo>[] }) {
  const calls: Call[] = [];
  const err = <T>(e: SessionApiError): Result<T> => ({ ok: false, error: e });
  const api: CreateApi = {
    createSession: async (domain, passcode) => {
      calls.push('create');
      expect(domain).toBe(V1_DOMAIN);
      expect(passcode).toBe(PASS); // 12-30：通行碼原樣交給 createSession（只在建立時）
      return plan.create?.shift() ?? { ok: true, value: { sessionId: ID, hostKey: KEY, expiresAt: 1 } };
    },
    markChecked: async (id, key, fp) => {
      calls.push('checked');
      expect([id, key]).toEqual([ID, KEY]);
      expect(fp).toMatch(/^[0-9a-f]{64}$/);
      return plan.checked?.shift() ?? { ok: true, value: null };
    },
    getSession: async () => {
      calls.push('get');
      return plan.get?.shift() ?? err('network');
    },
    fingerprint: async () => {
      calls.push('fp');
      return 'a'.repeat(64);
    },
  };
  return { api, calls };
}
const info = (state: SessionInfo['state']): Result<SessionInfo> => ({ ok: true, value: { state, domain: V1_DOMAIN, fingerprint: null, expiresAt: null } });

describe('H1 create flow: POST /session → POST /checked, retry re-sends only the failed request (ui-spec §4A.8)', () => {
  it('happy path: one session, checked once, onCreated once', async () => {
    const { api, calls } = fakeApi({});
    const st = initialCreateState();
    let created = 0;
    const r = await runCreate(st, api, () => created++, PASS);
    expect(r).toEqual({ ok: true, session: { sessionId: ID, hostKey: KEY } });
    expect(calls).toEqual(['create', 'fp', 'checked']);
    expect(created).toBe(1);
  });
  it('POST /session fails → nothing created; retry creates', async () => {
    const { api, calls } = fakeApi({ create: [{ ok: false, error: 'network' }] });
    const st = initialCreateState();
    let created = 0;
    expect(await runCreate(st, api, () => created++, PASS)).toEqual({ ok: false, error: 'network', failedAt: 'create' });
    expect(st.session).toBeNull();
    expect((await runCreate(st, api, () => created++, PASS)).ok).toBe(true);
    expect(calls).toEqual(['create', 'create', 'fp', 'checked']);
    expect(created).toBe(1);
  });
  it('/checked fails (network, rate_limited) → retry re-sends only /checked, never a second session', async () => {
    const { api, calls } = fakeApi({ checked: [{ ok: false, error: 'network' }, { ok: false, error: 'rate_limited' }] });
    const st = initialCreateState();
    let created = 0;
    expect((await runCreate(st, api, () => created++, PASS)).ok).toBe(false);
    expect((await runCreate(st, api, () => created++, PASS)).ok).toBe(false);
    expect((await runCreate(st, api, () => created++, PASS)).ok).toBe(true);
    expect(calls.filter((c) => c === 'create')).toHaveLength(1);
    expect(calls.filter((c) => c === 'checked')).toHaveLength(3);
    expect(created).toBe(1);
  });
  it('/checked 409 after a lost response: GET says checked → success without re-posting', async () => {
    const { api, calls } = fakeApi({ checked: [{ ok: false, error: 'conflict' }], get: [info('checked')] });
    const st = initialCreateState();
    expect((await runCreate(st, api, () => undefined, PASS)).ok).toBe(true);
    expect(calls).toEqual(['create', 'fp', 'checked', 'get']);
    expect(st.checked).toBe(true);
  });
  it('/checked 409 and GET says something else → the session is dropped; the retry creates a new one', async () => {
    const { api, calls } = fakeApi({ checked: [{ ok: false, error: 'conflict' }], get: [info('joined')] });
    const st = initialCreateState();
    expect(await runCreate(st, api, () => undefined, PASS)).toEqual({ ok: false, error: 'conflict', failedAt: 'checked' });
    expect(st.session).toBeNull();
    expect((await runCreate(st, api, () => undefined, PASS)).ok).toBe(true);
    expect(calls.filter((c) => c === 'create')).toHaveLength(2);
  });
  it('/checked 409 and the GET itself fails on the network → keep the session, retry later', async () => {
    const { api } = fakeApi({ checked: [{ ok: false, error: 'conflict' }], get: [{ ok: false, error: 'network' }] });
    const st = initialCreateState();
    expect(await runCreate(st, api, () => undefined, PASS)).toEqual({ ok: false, error: 'network', failedAt: 'checked' });
    expect(st.session).not.toBeNull();
  });
  it('/checked 404 or 403 → the session is unusable: dropped', async () => {
    for (const error of ['not_found', 'forbidden'] as const) {
      const { api } = fakeApi({ checked: [{ ok: false, error }] });
      const st = initialCreateState();
      expect(await runCreate(st, api, () => undefined, PASS)).toEqual({ ok: false, error, failedAt: 'checked' });
      expect(st.session).toBeNull();
    }
  });
  it('host fingerprint: 64 hex from the real rules digest, model off (v1 does not compare it)', async () => {
    const fp = await hostFingerprint();
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    expect(fp).toBe(await computeFingerprint({ rulesDigest: RULES_FINGERPRINT.digest, modelSha256: null, threshold: null, uncertainPolicy: 'mask', buildId: 'v1' }));
  });
});

describe('host close classification (ui-spec §4 time limit, §4A.8)', () => {
  const exp = 10_000_000;
  it('4411 → timeLimit; 4000 → replaced; 4410 → ended', () => {
    expect(classifyHostClose(4411, 0, null)).toBe('timeLimit');
    expect(classifyHostClose(4000, exp, exp)).toBe('replaced');
    expect(classifyHostClose(4410, 0, exp)).toBe('ended');
  });
  it('any close within ±60 s of the sharing expiresAt counts as the time limit, outside it as lost', () => {
    expect(classifyHostClose(1006, exp - EXPIRY_SLACK_MS, exp)).toBe('timeLimit');
    expect(classifyHostClose(4404, exp + 30_000, exp)).toBe('timeLimit');
    expect(classifyHostClose(1006, exp - EXPIRY_SLACK_MS - 1, exp)).toBe('lost');
    expect(classifyHostClose(1006, exp + EXPIRY_SLACK_MS + 1, exp)).toBe('lost');
  });
  it('without a sharing expiresAt (never use the creation-time value) every other close is lost', () => {
    for (const code of [1000, 1006, 4403, 4404, 4412]) expect(classifyHostClose(code, exp, null)).toBe('lost');
  });
  it('expiry notice 10 min before; HH:MM local, zero-padded', () => {
    expect(expiryNoticeAt(exp)).toBe(exp - 600_000);
    const d = new Date(2026, 11, 18, 9, 5);
    expect(formatHHMM(d.getTime())).toBe('09:05');
  });
});

describe('leave note and beforeunload phases (ui-spec §4A.8)', () => {
  it('H1 none; H3 and waiting host.leaveNote; after the offer viewer.live.leaveNote; after the end none', () => {
    expect(leaveNoteKey('create')).toBeNull();
    expect(leaveNoteKey('invite')).toBe('host.leaveNote');
    expect(leaveNoteKey('waiting')).toBe('host.leaveNote');
    expect(leaveNoteKey('sharing')).toBe('viewer.live.leaveNote');
    expect(leaveNoteKey('ended')).toBeNull();
    expect(['create', 'invite', 'waiting', 'sharing', 'ended'].map((p) => guardsUnload(p as never))).toEqual([false, true, true, true, false]);
  });
  it('main.ts: beforeunload is added and removed; it is also on while a created session waits for /checked', () => {
    const m = read('src/host/main.ts');
    expect(m).toMatch(/window\.addEventListener\('beforeunload', onBeforeUnload\)/);
    expect(m).toMatch(/window\.removeEventListener\('beforeunload', onBeforeUnload\)/);
    expect(m).toMatch(/guardsUnload\(p\) \|\| \(p === 'create' && state\.session !== null\)/);
    expect(m).toMatch(/runCreate\(state, [^\n]*\(\) => setUnloadGuard\(true\), state\.session \? '' : passcodeInput\.value\)/);
  });
});

describe('viewer stage on /host (ui-spec §4)', () => {
  const html = read('host.html');
  const load = () => {
    document.body.innerHTML = html.slice(html.indexOf('<body'), html.lastIndexOf('</body>')).replace(/<body[^>]*>/, '').replace(/<script\b[\s\S]*?<\/script>/g, '');
    return getView(document);
  };
  const stream = () => {
    // happy-dom 的 MediaStream 沒有 getTracks，補上假的 track（同 viewer-stage.test.ts）
    const s = new MediaStream();
    (s as unknown as { getTracks: () => { stop(): void }[] }).getTracks = () => [{ stop() {} }];
    return s;
  };

  it('4000 → replaced: the video is removed first, polite status, no button', () => {
    const v = load();
    attachStream(v, stream());
    expect(v.stage.querySelector('video')).not.toBeNull();
    showReplaced(v);
    expect(v.stage.querySelector('video')).toBeNull();
    expect(v.stage.dataset.state).toBe('replaced');
    expect(v.overlay.getAttribute('role')).toBe('status');
    expect(v.overlayTitle.textContent).toContain('這個測試已在另一個分頁開啟');
    expect(v.result.querySelector('button')).toBeNull();
  });
  it('time limit → ended with the time-limit copy and the recording row', () => {
    const v = load();
    attachStream(v, stream());
    expect(showEnd(v, 'time_limit')).toBe('ended');
    expect(v.stage.querySelector('video')).toBeNull();
    expect(v.overlayTitle.textContent).toContain('已達 3 小時上限');
    expect(v.result.textContent).toContain('本次未啟用錄影');
  });
  it('ended, terminated and lost get "建立新的測試" (once), which calls back', () => {
    for (const kind of ['user_stop', 'privacy_failure', 'lost', 'time_limit'] as const) {
      const v = load();
      let n = 0;
      showEnd(v, kind, { newTest: () => n++ });
      const b = v.result.querySelector<HTMLButtonElement>('#btn-new-test')!;
      expect(b.textContent).toContain('建立新的測試');
      b.click();
      b.click();
      expect(n).toBe(1);
    }
  });
  it('network error (no reconnect in v1) offers "建立新的測試" once; browser error has no button; both are alerts with focus on the title', () => {
    const v = load();
    attachStream(v, stream());
    let n = 0;
    showError(v, 'network', { newTest: () => n++ });
    expect(v.stage.querySelector('video')).toBeNull();
    expect(v.overlayTitle.textContent).toContain('無法連線到服務');
    expect(v.overlay.getAttribute('role')).toBe('alert');
    expect(document.activeElement).toBe(v.overlayTitle);
    const b = v.result.querySelector<HTMLButtonElement>('#btn-new-test')!;
    expect(b.classList.contains('btn--secondary')).toBe(true);
    expect(b.textContent).toContain('建立新的測試');
    b.click();
    b.click();
    expect(n).toBe(1);
    const w = load();
    showError(w, 'browser', { newTest: () => n++ });
    expect(w.overlayTitle.textContent).toContain('這個瀏覽器無法觀看');
    expect(w.result.querySelector('button')).toBeNull();
    expect(w.overlay.getAttribute('role')).toBe('alert');
    expect(document.activeElement).toBe(w.overlayTitle);
    const x = load();
    showError(x, 'network');
    expect(x.result.querySelector('button')).toBeNull();
  });
});

describe('host page structure and v1 limits (static)', () => {
  const html = read('host.html');
  // 註解裡會提到 sessionStorage 等字（說明「不用」），比對前先拿掉註解
  const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const hostSrc = code('src/host/main.ts') + code('src/host/flow.ts') + code('src/viewer/session-view.ts');

  it('three screens (create, invite, view), two steps, the view screen is the .viewer', () => {
    const doc = new DOMParser().parseFromString(html.replace(/<link\b[^>]*>|<script\b[\s\S]*?<\/script>/g, ''), 'text/html');
    expect([...doc.querySelectorAll('section.screen')].map((s) => s.getAttribute('data-screen'))).toEqual(['create', 'invite', 'view']);
    expect([...doc.querySelectorAll('#steps .steps__item')].map((li) => li.getAttribute('data-copy'))).toEqual(['host.steps.1', 'host.steps.2']);
    expect(doc.querySelector('section[data-screen="view"]')!.classList.contains('viewer')).toBe(true);
    // 離開提醒：H3 一處、觀看一處，不在 H1，也不在影片區域內
    expect(doc.querySelector('section[data-screen="create"] [data-leave-note]')).toBeNull();
    expect(doc.querySelectorAll('[data-leave-note]')).toHaveLength(2);
    expect(doc.querySelector('#stage [data-leave-note], #stage .alert')).toBeNull();
    // 到期提示在 .viewer 最上方
    expect(doc.querySelector('section[data-screen="view"]')!.firstElementChild!.id).toBe('viewer-expiry');
    // H1 試跑說明的清單用 alert 的清單樣式（設計師 12-18：不吃瀏覽器預設的 40px 縮排）
    expect([...doc.querySelectorAll('section[data-screen="create"] .alert ol')].map((o) => o.className)).toEqual(['alert__list']);
  });
  it('hostKey and sessionId stay in memory: no Web Storage, no URL, no history writes; no location.search', () => {
    expect(hostSrc).not.toMatch(/sessionStorage|localStorage|indexedDB|document\.cookie/);
    expect(hostSrc).not.toMatch(/history\.(?:push|replace)State|location\.hash\s*=|location\.search/);
    // hostKey 只進 connectSession 的 join 和 fetchSessionIceServers 的 POST body（契約 §2.5）
    expect(hostSrc).not.toMatch(/`[^`]*\$\{[^}]*hostKey[^}]*\}[^`]*`/);
    expect(hostSrc).not.toMatch(/console\./);
  });
  it('v1 references no v1.1 keys (ui-spec §4A.v1)', () => {
    const v11 = /host\.domain\.|host\.check\.|host\.steps\.3|title\.host\.domain|title\.host\.check|viewer\.meta\.domain|host\.session\.restored|host\.session\.rebuilt|host\.session\.(?:inUse|openElsewhere|movedAway|endedByRefresh)|versionChanged/;
    expect(html).not.toMatch(v11);
    expect(hostSrc).not.toMatch(v11);
  });
  it('the old #room= viewer flow is gone (removed with B2 step 3)', () => {
    const src = readdirSync(join(ROOT, 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    for (const f of src) {
      const s = read(join('src', f));
      expect(s, f).not.toMatch(/parseRoomFromHash|connectSignaling\(|fetchIceServers\(|#room=/);
    }
    expect(src).not.toContain(join('viewer', 'main.ts'));
  });
  it('the build has a host entry and keeps view.html as the static legacy page', () => {
    const vc = read('vite.config.ts');
    expect(vc).toMatch(/host: resolve\(here, 'host\.html'\)/);
    expect(vc).toMatch(/legacy: resolve\(here, 'view\.html'\)/);
  });
});
