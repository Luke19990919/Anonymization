// @vitest-environment happy-dom
/**
 * 主持人通行碼（核心 12-30、ui-spec §4A.v1、PM 12-30）：POST /session 的 body 帶 passcode；401、503 not_configured、429 各自的畫面；
 * 通行碼只在 POST body，不進 URL、localStorage、sessionStorage、cookie、console。全部是假資料，不連任何服務。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../src/copy/en.json';
import zh from '../src/copy/zh-TW.json';
import { applyCopy, t } from '../src/shared/i18n';
import { createSession } from '../src/shared/session-api';
import { PASSCODE_MAX, V1_DOMAIN, createErrorAction, passcodeReady } from '../src/host/flow';

const ROOT = resolve(import.meta.dirname, '..');
const ID = '0123456789abcdef0123456789abcdef';
const KEY = 'fedcba9876543210fedcba9876543210';
/** 假的通行碼（不是任何真的值）。 */
const PASS = 'test-passcode-not-real';
const zhMap = zh as Record<string, string>;
const enMap = en as Record<string, string>;
const KEYS = [
  'host.create.passcode.label',
  'host.create.passcode.hint',
  'host.create.passcode.empty',
  'host.create.passcode.wrong',
  'host.create.notConfigured.title',
  'host.create.notConfigured.body',
  'host.create.rateLimited.title',
  'host.create.rateLimited.body',
] as const;

function fake(status: number, body?: unknown) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const f = async (url: string, init?: RequestInit) => {
    calls.push({ url, init: init ?? {} });
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  };
  return Object.assign(f, { calls });
}

function loadHost(): void {
  const html = readFileSync(join(ROOT, 'host.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body'), html.lastIndexOf('</body>')).replace(/<body[^>]*>/, '').replace(/<script\b[\s\S]*?<\/script>/g, '');
  applyCopy(document);
}

describe('session-api: createSession carries the passcode in the POST body only', () => {
  it('body {domain, passcode}; nothing in the URL', async () => {
    const f = fake(201, { sessionId: ID, hostKey: KEY, expiresAt: 1 });
    expect((await createSession('eduAdmin', PASS, f)).ok).toBe(true);
    expect(JSON.parse(String(f.calls[0]!.init.body))).toEqual({ domain: 'eduAdmin', passcode: PASS });
    expect(f.calls[0]!.init.method).toBe('POST');
    expect(f.calls[0]!.url).not.toContain(PASS);
    expect(f.calls[0]!.url).toMatch(/\/session$/);
  });

  it('401 → unauthorized; 503 not_configured → not_configured; other 503 → bad_response; 429 → rate_limited', async () => {
    expect(await createSession('eduAdmin', PASS, fake(401, { error: 'unauthorized' }))).toEqual({ ok: false, error: 'unauthorized' });
    expect(await createSession('eduAdmin', PASS, fake(401))).toEqual({ ok: false, error: 'unauthorized' });
    expect(await createSession('eduAdmin', PASS, fake(503, { error: 'not_configured' }))).toEqual({ ok: false, error: 'not_configured' });
    expect(await createSession('eduAdmin', PASS, fake(503, { error: 'unavailable' }))).toEqual({ ok: false, error: 'bad_response' });
    expect(await createSession('eduAdmin', PASS, fake(503))).toEqual({ ok: false, error: 'bad_response' });
    expect(await createSession('eduAdmin', PASS, fake(429, { error: 'rate_limited' }))).toEqual({ ok: false, error: 'rate_limited' });
  });
});

describe('host flow helpers', () => {
  it('createErrorAction: only the create step maps 401 / not_configured / 429 to their own screens', () => {
    expect(createErrorAction({ ok: false, error: 'unauthorized', failedAt: 'create' })).toBe('passcode');
    expect(createErrorAction({ ok: false, error: 'not_configured', failedAt: 'create' })).toBe('notConfigured');
    expect(createErrorAction({ ok: false, error: 'rate_limited', failedAt: 'create' })).toBe('rateLimited');
    expect(createErrorAction({ ok: false, error: 'network', failedAt: 'create' })).toBe('retry');
    expect(createErrorAction({ ok: false, error: 'bad_request', failedAt: 'create' })).toBe('retry');
    expect(createErrorAction({ ok: false, error: 'rate_limited', failedAt: 'checked' })).toBe('retry');
    expect(createErrorAction({ ok: false, error: 'forbidden', failedAt: 'checked' })).toBe('retry');
  });

  it('passcodeReady: blank or over 128 characters is not sent', () => {
    expect(passcodeReady('')).toBe(false);
    expect(passcodeReady('   ')).toBe(false);
    expect(passcodeReady('\t\n')).toBe(false);
    expect(passcodeReady(' x ')).toBe(true);
    expect(passcodeReady('a'.repeat(PASSCODE_MAX))).toBe(true);
    expect(passcodeReady('a'.repeat(PASSCODE_MAX + 1))).toBe(false);
  });
});

describe('H1 markup (ui-spec §4A.v1)', () => {
  it('all 8 keys exist in both languages and each has an element or is set from code', () => {
    for (const k of KEYS) {
      expect(zhMap[k], k).toBeTruthy();
      expect(enMap[k], k).toBeTruthy();
    }
    const html = readFileSync(join(ROOT, 'host.html'), 'utf8');
    const main = readFileSync(join(ROOT, 'src/host/main.ts'), 'utf8');
    for (const k of KEYS) expect(html.includes(`data-copy="${k}"`) || main.includes(`'${k}'`), k).toBe(true);
  });

  it('a form the password manager recognises; it cannot navigate or put the passcode in a URL', () => {
    loadHost();
    const form = document.getElementById('create-form') as HTMLFormElement;
    expect(form.closest('section[data-screen="create"]')).not.toBeNull();
    expect(form.getAttribute('method')).toBe('dialog');
    expect(form.hasAttribute('action')).toBe(false);
    const pw = form.querySelector<HTMLInputElement>('#passcode')!;
    expect(pw.type).toBe('password');
    expect(pw.getAttribute('autocomplete')).toBe('current-password');
    expect(pw.getAttribute('aria-describedby')).toBe('passcode-hint');
    const user = form.querySelector<HTMLInputElement>('input[autocomplete="username"]')!;
    expect(user.value).toBe('主持人');
    expect(user.classList.contains('visually-hidden')).toBe(true);
    expect(user.tabIndex).toBe(-1);
    const btn = form.querySelector<HTMLButtonElement>('#btn-create')!;
    expect(btn.type).toBe('submit');
    expect(btn.disabled).toBe(false); // 一律可以按（ui-spec 12-30）
    expect(document.querySelector('label[for="passcode"]')!.textContent!.startsWith(zhMap['host.create.passcode.label']!)).toBe(true);
    expect(document.getElementById('passcode-hint')!.classList.contains('field__hint')).toBe(true);
    const err = document.getElementById('passcode-error')!;
    expect(err.classList.contains('field__error')).toBe(true);
    expect(err.hidden).toBe(true);
  });

  it('the two new alerts sit with #create-network, warning + role=alert, hidden, without a retry button', () => {
    loadHost();
    const net = document.getElementById('create-network')!;
    for (const id of ['create-not-configured', 'create-rate-limited']) {
      const a = document.getElementById(id)!;
      expect(a.parentElement).toBe(net.parentElement);
      expect(a.matches('.alert[data-tone="warning"][role="alert"]')).toBe(true);
      expect(a.hidden).toBe(true);
      expect(a.querySelector('button')).toBeNull();
    }
  });
});

describe('the passcode never leaves the POST body (PM 12-30)', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? files(p) : /\.(ts|html)$/.test(n) ? [p] : [];
    });

  it('no storage, cookie, console or URL use in host code and session-api; no VITE_*PASSCODE anywhere in src', () => {
    for (const f of [...files(join(ROOT, 'src/host')), join(ROOT, 'src/shared/session-api.ts'), join(ROOT, 'host.html')]) {
      const s = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(s, f).not.toMatch(/localStorage|sessionStorage|document\.cookie|indexedDB/);
      if (/passcode/i.test(s)) expect(s, f).not.toMatch(/console\.|URLSearchParams|location\.(hash|search|href)\s*=|history\.(push|replace)State/);
    }
    for (const f of files(join(ROOT, 'src'))) expect(readFileSync(f, 'utf8'), f).not.toMatch(/VITE_[A-Z_]*PASSCODE/);
  });

  it('main.ts reads the field only when submitting and keeps no copy of it', () => {
    const m = readFileSync(join(ROOT, 'src/host/main.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(m.match(/passcodeInput\.value(?!\s*=)/g)).toHaveLength(2); // 檢查一次、交給 runCreate 一次
    expect(m).toContain("state.session ? '' : passcodeInput.value)");
    expect(m).not.toMatch(/(let|const|var)\s+\w*[pP]asscode\w*\s*=\s*passcodeInput\.value/);
  });
});

describe('H1 behaviour: real host main.ts with a fake session API', () => {
  const createMock = vi.fn();
  const checkedMock = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    createMock.mockReset();
    checkedMock.mockReset();
    checkedMock.mockResolvedValue({ ok: true, value: null });
    vi.doMock('../src/shared/session-api', async (orig) => ({
      ...(await orig<typeof import('../src/shared/session-api')>()),
      createSession: createMock,
      markChecked: checkedMock,
      getSession: vi.fn(async () => ({ ok: false, error: 'network' })),
    }));
    vi.doMock('../src/viewer/session-view', () => ({ startSessionView: vi.fn(async () => undefined) }));
    loadHost();
  });

  afterEach(() => {
    vi.doUnmock('../src/shared/session-api');
    vi.doUnmock('../src/viewer/session-view');
  });

  async function boot() {
    await import('../src/host/main');
    const pw = document.getElementById('passcode') as HTMLInputElement;
    const form = document.getElementById('create-form') as HTMLFormElement;
    const submit = async (value: string) => {
      pw.value = value;
      form.dispatchEvent(new Event('submit', { cancelable: true }));
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    };
    return { pw, submit, err: document.getElementById('passcode-error')! };
  }
  const visibleAlerts = () => ['create-network', 'create-not-configured', 'create-rate-limited'].filter((id) => !document.getElementById(id)!.hidden);

  it('blank → passcode.empty on the field, no request', async () => {
    const { pw, submit, err } = await boot();
    await submit('   ');
    expect(createMock).not.toHaveBeenCalled();
    expect(err.hidden).toBe(false);
    expect(err.textContent!.startsWith(t('host.create.passcode.empty'))).toBe(true);
    expect(pw.getAttribute('aria-invalid')).toBe('true');
    expect(pw.getAttribute('aria-describedby')).toBe('passcode-hint passcode-error');
    expect(document.activeElement).toBe(pw);
    pw.dispatchEvent(new Event('input'));
    expect(err.hidden).toBe(true);
    expect(pw.hasAttribute('aria-invalid')).toBe(false);
    expect(pw.getAttribute('aria-describedby')).toBe('passcode-hint');
  });

  it('401 → field cleared, focus back, passcode.wrong; no retry, no alert', async () => {
    createMock.mockResolvedValue({ ok: false, error: 'unauthorized' });
    const { pw, submit, err } = await boot();
    await submit(PASS);
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0]!.slice(0, 2)).toEqual([V1_DOMAIN, PASS]);
    expect(pw.value).toBe('');
    expect(document.activeElement).toBe(pw);
    expect(err.textContent!.startsWith(t('host.create.passcode.wrong'))).toBe(true);
    expect(visibleAlerts()).toEqual([]);
    await new Promise((r) => setTimeout(r, 50));
    expect(createMock).toHaveBeenCalledTimes(1); // 不自動重試
  });

  it('503 not_configured and 429 → their own alert (only one at a time), field kept', async () => {
    createMock.mockResolvedValueOnce({ ok: false, error: 'not_configured' }).mockResolvedValueOnce({ ok: false, error: 'rate_limited' });
    const { pw, submit } = await boot();
    await submit(PASS);
    expect(visibleAlerts()).toEqual(['create-not-configured']);
    expect(pw.value).toBe(PASS);
    await submit(PASS);
    expect(visibleAlerts()).toEqual(['create-rate-limited']);
    expect(pw.value).toBe(PASS);
  });

  it('a network error keeps the old retry; success clears the field and goes to H3; nothing stored', async () => {
    createMock.mockResolvedValueOnce({ ok: false, error: 'network' }).mockResolvedValueOnce({ ok: true, value: { sessionId: ID, hostKey: KEY, expiresAt: 1 } });
    const { pw, submit } = await boot();
    await submit(PASS);
    expect(visibleAlerts()).toEqual(['create-network']);
    await submit(PASS);
    expect(createMock).toHaveBeenCalledTimes(2);
    expect(checkedMock).toHaveBeenCalledTimes(1);
    expect(visibleAlerts()).toEqual([]);
    expect(pw.value).toBe('');
    expect(document.querySelector<HTMLElement>('section[data-screen="invite"]')!.hidden).toBe(false);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).toBe('');
    expect(location.href).not.toContain(PASS);
  });

  it('a failed /checked retries without the passcode (the session already exists)', async () => {
    createMock.mockResolvedValue({ ok: true, value: { sessionId: ID, hostKey: KEY, expiresAt: 1 } });
    checkedMock.mockReset();
    checkedMock.mockResolvedValueOnce({ ok: false, error: 'network' }).mockResolvedValueOnce({ ok: true, value: null });
    const { submit } = await boot();
    await submit(PASS);
    expect(visibleAlerts()).toEqual(['create-network']);
    (document.getElementById('btn-create-retry') as HTMLButtonElement).click();
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(checkedMock).toHaveBeenCalledTimes(2);
  });
});
