/**
 * host-session v2（B2 步驟 1）：連結、工作階段 API、信令客戶端、指紋、E0 對應與文案、關閉碼分類（主持人恢復是 v1.1，不在 v1），
 * 以及 C3「遮蔽流程不讀連結上的工作階段資料」的 import 圖檢查。
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DOMAINS, findDomain, isSupportedDomain } from '@anon/privacy-core';
import { buildSenderLink, parseSenderLink } from '../src/shared/session-link';
import { createSession, getSession, markChecked, type SessionInfo } from '../src/shared/session-api';
import { computeFingerprint, fingerprintPayload } from '../src/shared/fingerprint';
import { closeKind, parseSignalMsg } from '../src/shared/protocol';
import { connectSession, fetchSessionIceServers } from '../src/shared/signaling';
import { ENTRY_ERRORS, entryVerdict, joinRejectToEntry } from '../src/sender/entry';
import { ERROR_KINDS, errorKey } from '../src/viewer/stage';
import { newResumeSecret, resumeHash } from '../src/sender/resume';

const ID = '0123456789abcdef0123456789abcdef';
const KEY = 'fedcba9876543210fedcba9876543210';
const FP = 'b'.repeat(64);
const ok = (v: SessionInfo) => ({ ok: true as const, value: v });
const info = (state: SessionInfo['state'], extra: Partial<SessionInfo> = {}): SessionInfo => ({ state, domain: 'eduAdmin', fingerprint: null, expiresAt: null, ...extra });

describe('session link (contract §2.6)', () => {
  it('builds and parses the fragment-only link', () => {
    const l = buildSenderLink('https://app.example', ID, 'eduAdmin');
    expect(l).toBe(`https://app.example/#s=${ID}&d=eduAdmin&c=1`);
    expect(parseSenderLink(new URL(l).hash)).toEqual({ sessionId: ID, d: 'eduAdmin', c: true });
  });
  it('rejects bad ids and ignores malformed d', () => {
    expect(parseSenderLink('')).toBeNull();
    expect(parseSenderLink('#room=' + ID)).toBeNull(); // 舊流程的連結
    expect(parseSenderLink('#s=' + ID.toUpperCase())).toBeNull();
    expect(parseSenderLink('#s=' + ID.slice(1))).toBeNull();
    expect(parseSenderLink(`#s=${ID}&d=<script>`)).toEqual({ sessionId: ID, d: null, c: false });
    expect(() => buildSenderLink('https://x', 'nope', 'eduAdmin')).toThrow('bad_session_id');
    expect(() => buildSenderLink('https://x', ID, 'a b')).toThrow('bad_domain');
  });
});

describe('domains (privacy-core single source, PM 12-17)', () => {
  it('supported codes: general (v1 fixed value, PM 12-17) and eduAdmin; signaling accepts only supported codes', () => {
    expect(DOMAINS.filter((d) => d.supported).map((d) => d.code)).toEqual(['general', 'eduAdmin']);
    expect(isSupportedDomain('eduAdmin')).toBe(true);
    expect(isSupportedDomain('fitness')).toBe(false);
    expect(isSupportedDomain('nope')).toBe(false);
    expect(isSupportedDomain(1)).toBe(false);
    expect(findDomain('other')).toEqual({ code: 'other', supported: false });
    expect(Object.isFrozen(DOMAINS) && Object.isFrozen(DOMAINS[0])).toBe(true);
  });
});

describe('session API (contract §2.2)', () => {
  type Call = { url: string; init: RequestInit };
  const fake = (status: number, body?: unknown, calls: Call[] = []) =>
    Object.assign(
      async (url: string, init?: RequestInit) => {
        calls.push({ url, init: init ?? {} });
        return new Response(body === undefined ? null : JSON.stringify(body), { status });
      },
      { calls },
    );

  it('createSession: 201 with a valid body', async () => {
    const f = fake(201, { sessionId: ID, hostKey: KEY, expiresAt: 123 });
    expect(await createSession('eduAdmin', 'test-passcode-not-real', f)).toEqual({ ok: true, value: { sessionId: ID, hostKey: KEY, expiresAt: 123 } });
    expect(f.calls[0]!.url).toMatch(/\/session$/);
    expect(JSON.parse(String(f.calls[0]!.init.body))).toEqual({ domain: 'eduAdmin', passcode: 'test-passcode-not-real' });
    expect(f.calls[0]!.url).not.toContain('test-passcode-not-real');
    expect(f.calls[0]!.init.credentials).toBe('same-origin');
  });
  it('createSession: 429, malformed body, network error', async () => {
    expect(await createSession('eduAdmin', 'p', fake(429))).toEqual({ ok: false, error: 'rate_limited' });
    expect(await createSession('fitness', 'p', fake(400))).toEqual({ ok: false, error: 'bad_request' });
    expect(await createSession('eduAdmin', 'p', fake(201, { sessionId: 'x', hostKey: KEY, expiresAt: 1 }))).toEqual({ ok: false, error: 'bad_response' });
    expect(await createSession('eduAdmin', 'p', fake(201, { sessionId: ID, hostKey: KEY }))).toEqual({ ok: false, error: 'bad_response' });
    expect(await createSession('eduAdmin', 'p', async () => Promise.reject(new TypeError('cors')))).toEqual({ ok: false, error: 'network' });
  });
  it('markChecked: hostKey only in the body, status codes mapped', async () => {
    const f = fake(204);
    expect(await markChecked(ID, KEY, FP, f)).toEqual({ ok: true, value: null });
    expect(f.calls[0]!.url).toMatch(new RegExp(`/session/${ID}/checked$`));
    expect(f.calls[0]!.url).not.toContain(KEY);
    expect(JSON.parse(String(f.calls[0]!.init.body))).toEqual({ hostKey: KEY, fingerprint: FP });
    expect(await markChecked(ID, KEY, FP, fake(403))).toEqual({ ok: false, error: 'forbidden' });
    expect(await markChecked(ID, KEY, FP, fake(409))).toEqual({ ok: false, error: 'conflict' });
    expect(await markChecked(ID, KEY, FP, fake(404))).toEqual({ ok: false, error: 'not_found' });
    // 不合法的輸入不送出請求
    const g = fake(204);
    expect(await markChecked(ID, 'short', FP, g)).toEqual({ ok: false, error: 'bad_response' });
    expect(g.calls).toHaveLength(0);
  });
  it('getSession: validates state, fingerprint and expiresAt', async () => {
    expect(await getSession(ID, fake(200, { state: 'checked', domain: 'eduAdmin', fingerprint: FP }))).toEqual(ok(info('checked', { fingerprint: FP })));
    expect(await getSession(ID, fake(200, { state: 'sharing', domain: 'eduAdmin', expiresAt: 99 }))).toEqual(ok(info('sharing', { expiresAt: 99 })));
    expect(await getSession(ID, fake(404))).toEqual({ ok: false, error: 'not_found' });
    expect(await getSession(ID, fake(200, { state: 'weird', domain: 'eduAdmin' }))).toEqual({ ok: false, error: 'bad_response' });
    expect(await getSession(ID, fake(200, { state: 'checked', domain: 'eduAdmin', fingerprint: 'zz' }))).toEqual({ ok: false, error: 'bad_response' });
    expect(await getSession(ID, fake(200, 'not an object'))).toEqual({ ok: false, error: 'bad_response' });
    const g = fake(200, {});
    expect(await getSession('../admin', g)).toEqual({ ok: false, error: 'not_found' });
    expect(g.calls).toHaveLength(0);
  });
});

describe('fingerprint (contract §2.7) — vectors computed independently with node:crypto', () => {
  const R = 'e87684a24f6d99c3bdce48de44eab6731a0e1944d7096c3776786bcc711088d3';
  const M = 'a'.repeat(64);
  it('flag off / flag on / threshold only differs', async () => {
    expect(await computeFingerprint({ rulesDigest: R, modelSha256: null, threshold: null, uncertainPolicy: 'keep', buildId: 'build-1' })).toBe(
      '2ffe965e40bde5895befcc40814dce2a5c798cd8b58072988094083788510afc',
    );
    expect(await computeFingerprint({ rulesDigest: R, modelSha256: M, threshold: 0.5, uncertainPolicy: 'keep', buildId: 'build-1' })).toBe(
      '0c2e81a2abd58f69bb495e4590394a8ddfccabdb51efb1ba6ce1669278e80d33',
    );
    expect(await computeFingerprint({ rulesDigest: R, modelSha256: M, threshold: 0.55, uncertainPolicy: 'keep', buildId: 'build-1' })).toBe(
      'bf403ad79d575b2551a43f854fef8607104991467cd89e4c8683a434adbe5785',
    );
  });
  it('fixed 6-decimal threshold and input validation', () => {
    expect(fingerprintPayload({ rulesDigest: R, modelSha256: M, threshold: 0.1 + 0.2, uncertainPolicy: 'mask', buildId: 'b' })).toContain('"0.300000"');
    expect(() => fingerprintPayload({ rulesDigest: 'x', modelSha256: null, threshold: null, uncertainPolicy: 'keep', buildId: 'b' })).toThrow();
    expect(() => fingerprintPayload({ rulesDigest: R, modelSha256: 'X'.repeat(64), threshold: null, uncertainPolicy: 'keep', buildId: 'b' })).toThrow();
    expect(() => fingerprintPayload({ rulesDigest: R, modelSha256: null, threshold: NaN, uncertainPolicy: 'keep', buildId: 'b' })).toThrow();
  });
});

describe('resume secret (contract §2.5)', () => {
  it('128-bit secret, sha256 hash (vector from node:crypto)', async () => {
    const s = newResumeSecret();
    expect(s).toMatch(/^[0-9a-f]{32}$/);
    expect(newResumeSecret()).not.toBe(s);
    expect(await resumeHash('0123456789abcdef0123456789abcdef')).toBe('3eb1bd439947eb762998e566ccc2e099c791118b2f40579cc4f7da2b5061b7f9');
    await expect(resumeHash('short')).rejects.toThrow('bad_resume_secret');
  });
});

describe('E0 entry verdict (ui-spec 4A.8)', () => {
  const link = parseSenderLink(`#s=${ID}&d=eduAdmin&c=1`)!;
  it('maps every server state', () => {
    expect(entryVerdict(null, null)).toEqual({ ok: false, error: 'noSession' });
    expect(entryVerdict(link, null)).toEqual({ ok: false, error: 'network' });
    expect(entryVerdict(link, { ok: false, error: 'not_found' })).toEqual({ ok: false, error: 'expired' });
    expect(entryVerdict(link, { ok: false, error: 'bad_response' })).toEqual({ ok: false, error: 'network' });
    expect(entryVerdict(link, ok(info('created')))).toEqual({ ok: false, error: 'notReady' });
    expect(entryVerdict(link, ok(info('checked')))).toEqual({ ok: true, sessionId: ID, domain: 'eduAdmin' });
    expect(entryVerdict(link, ok(info('joined')))).toEqual({ ok: true, sessionId: ID, domain: 'eduAdmin' }); // DO 在 S4 決定
    expect(entryVerdict(link, ok(info('sharing')))).toEqual({ ok: false, error: 'expired' });
    expect(entryVerdict(link, ok(info('used')))).toEqual({ ok: false, error: 'expired' });
    expect(entryVerdict(link, ok(info('checked', { domain: 'fitness' })))).toEqual({ ok: false, error: 'notReady' });
    expect(entryVerdict(link, ok(info('checked', { domain: 'unknown' })))).toEqual({ ok: false, error: 'notReady' });
  });
  it('C3: tampering d / c changes nothing — the server domain is used', () => {
    for (const h of [`#s=${ID}&d=fitness&c=0`, `#s=${ID}`, `#s=${ID}&d=other&c=1&x=1`]) {
      expect(entryVerdict(parseSenderLink(h), ok(info('checked')))).toEqual({ ok: true, sessionId: ID, domain: 'eduAdmin' });
      expect(entryVerdict(parseSenderLink(h), ok(info('created')))).toEqual({ ok: false, error: 'notReady' });
    }
  });
  it('C4 (B4): fingerprint mismatch → versionChanged; null = not wired yet', () => {
    expect(entryVerdict(link, ok(info('checked', { fingerprint: FP })), 'c'.repeat(64))).toEqual({ ok: false, error: 'versionChanged' });
    expect(entryVerdict(link, ok(info('checked', { fingerprint: FP })), FP).ok).toBe(true);
    expect(entryVerdict(link, ok(info('checked', { fingerprint: null })), FP)).toEqual({ ok: false, error: 'versionChanged' });
  });
  it('E0 copy: every entry error has title + body in both copy files (dynamic keys; copy.test only sees literals)', () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    for (const lang of ['zh-TW', 'en']) {
      const copy = JSON.parse(readFileSync(join(root, 'src/copy', `${lang}.json`), 'utf8')) as Record<string, string>;
      for (const e of ENTRY_ERRORS) for (const part of ['title', 'body']) expect(copy, lang).toHaveProperty([`sender.entry.error.${e}.${part}`]);
    }
  });
  it('S4 join rejections map to E0 screens', () => {
    expect(joinRejectToEntry('not_found')).toBe('expired');
    expect(joinRejectToEntry('used')).toBe('expired');
    expect(joinRejectToEntry('not_checked')).toBe('notReady');
    expect(joinRejectToEntry('role_taken')).toBeNull();
    expect(joinRejectToEntry('time_limit')).toBeNull();
  });
});

describe('close code classification (contract §6)', () => {
  it('closeKind covers every v2 code', () => {
    expect([4000, 4403, 4404, 4409, 4410, 4411, 4412, 1000, 1008].map(closeKind)).toEqual(['replaced', 'bad_key', 'not_found', 'role_taken', 'used', 'time_limit', 'not_checked', 'other', 'other']);
  });
});

describe('signaling client v2 (contract §2.5)', () => {
  class FakeWs {
    static last: FakeWs | null = null;
    sent: string[] = [];
    readyState = 0;
    onopen: (() => void) | null = null;
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onclose: ((e: { code: number }) => void) | null = null;
    constructor(readonly url: string) {
      FakeWs.last = this;
    }
    send(s: string) {
      this.sent.push(s);
    }
    close() {}
    open() {
      this.readyState = 1;
      this.onopen?.();
    }
  }
  const Ws = FakeWs as unknown as typeof WebSocket;

  it('first message is the join with credentials; credentials never in the URL', async () => {
    const p = connectSession(ID, { role: 'viewer', hostKey: KEY }, { onMessage: () => {}, onClose: () => {} }, Ws);
    const ws = FakeWs.last!;
    expect(ws.url).toMatch(new RegExp(`/room/${ID}\\?role=viewer$`));
    expect(ws.url).not.toContain(KEY);
    ws.open();
    await p;
    expect(ws.sent.map((s) => JSON.parse(s))).toEqual([{ type: 'join', role: 'viewer', hostKey: KEY }]);
  });
  it('sender join carries resumeHash only (no secret on first join)', async () => {
    const h = 'c'.repeat(64);
    const p = connectSession(ID, { role: 'sender', resumeHash: h }, { onMessage: () => {}, onClose: () => {} }, Ws);
    FakeWs.last!.open();
    await p;
    expect(JSON.parse(FakeWs.last!.sent[0]!)).toEqual({ type: 'join', role: 'sender', resumeHash: h });
  });
  it('a rejection after open arrives through onClose with its code', async () => {
    const codes: number[] = [];
    const p = connectSession(ID, { role: 'viewer', hostKey: KEY }, { onMessage: () => {}, onClose: (c) => codes.push(c) }, Ws);
    const ws = FakeWs.last!;
    ws.open();
    await p;
    ws.onclose!({ code: 4403 });
    expect(codes).toEqual([4403]);
    expect(closeKind(codes[0]!)).toBe('bad_key');
  });
  it('a failure before open rejects; a bad session id never connects', async () => {
    const p = connectSession(ID, { role: 'viewer', hostKey: KEY }, { onMessage: () => {}, onClose: () => {} }, Ws);
    FakeWs.last!.onclose!({ code: 1006 });
    await expect(p).rejects.toThrow('connect_failed');
    FakeWs.last = null;
    await expect(connectSession('bad', { role: 'viewer', hostKey: KEY }, { onMessage: () => {}, onClose: () => {} }, Ws)).rejects.toThrow('connect_failed');
    expect(FakeWs.last).toBeNull();
  });
  it('received join is parsed without credentials', () => {
    expect(parseSignalMsg(JSON.stringify({ type: 'join', role: 'viewer', hostKey: KEY }))).toEqual({ type: 'join', role: 'viewer' });
  });
  it('TURN request: POST body with sessionId/role and the right credential', async () => {
    const bodies: unknown[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      bodies.push({ url, body: JSON.parse(String(init?.body)), credentials: init?.credentials });
      return new Response(JSON.stringify({ iceServers: [{ urls: 'turn:x' }] }), { status: 200 });
    }) as typeof fetch;
    await fetchSessionIceServers(ID, { role: 'viewer', hostKey: KEY }, f);
    await fetchSessionIceServers(ID, { role: 'sender', resumeHash: 'c'.repeat(64) }, f);
    expect(bodies).toEqual([
      { url: expect.stringMatching(/\/turn-credentials$/), body: { sessionId: ID, role: 'viewer', hostKey: KEY }, credentials: 'same-origin' },
      { url: expect.stringMatching(/\/turn-credentials$/), body: { sessionId: ID, role: 'sender' }, credentials: 'same-origin' },
    ]);
  });
  it('TURN request (12-18): a sender resumeSecret goes in the POST body only, never in the URL', async () => {
    const seen: { url: string; body: unknown }[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      seen.push({ url, body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ iceServers: [{ urls: 'turn:x' }] }), { status: 200 });
    }) as typeof fetch;
    const secret = 'e'.repeat(32);
    await fetchSessionIceServers(ID, { role: 'sender', resumeHash: 'c'.repeat(64), resumeSecret: secret }, f);
    expect(seen[0]!.body).toEqual({ sessionId: ID, role: 'sender', resumeSecret: secret });
    expect(seen[0]!.url).not.toContain(secret);
  });
  it('sender page (12-18): the TURN request after the viewer joins carries resumeSecret (signaling refuses it otherwise once joined)', () => {
    const main = readFileSync(new URL('../src/sender/main.ts', import.meta.url), 'utf8');
    const i = main.indexOf('async function connectAttempt'); // 12-30：maybeConnect 開始、connectAttempt 拿憑證（含重建）
    expect(i).toBeGreaterThan(0);
    const body = main.slice(i, main.indexOf('\n}\n', i));
    expect(body).toContain('fetchSessionIceServers(sessionId, resumeSecret ? { ...senderCreds(), resumeSecret } : senderCreds())');
    // S2 第 5 項（checked，加入前）照舊不帶 secret
    const j = main.indexOf('async function checkNetwork');
    expect(main.slice(j, main.indexOf('\n}\n', j))).toContain('fetchSessionIceServers(sessionId, senderCreds(), fetch, { onRetry })');
  });
});

describe('C3: the masking pipeline cannot read session link data', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const src = resolve(here, '../src');
  const FORBIDDEN = ['shared/session-link.ts', 'shared/session-api.ts', 'sender/entry.ts', 'sender/resume.ts'];
  function reach(entry: string, seen = new Set<string>()): Set<string> {
    if (seen.has(entry)) return seen;
    seen.add(entry);
    const text = readFileSync(entry, 'utf8');
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*'(\.{1,2}\/[^']+)'/g)) {
      const base = resolve(dirname(entry), m[1]!.replace(/\?.*$/, ''));
      for (const cand of [base, base + '.ts', join(base, 'index.ts')]) {
        if (cand.endsWith('.ts') && existsSync(cand)) {
          reach(cand, seen);
          break;
        }
      }
    }
    return seen;
  }
  it('analysis worker and pipeline do not import session modules or host/*', () => {
    for (const entry of ['sender/analysis.worker.ts', 'sender/pipeline.ts']) {
      const files = [...reach(join(src, entry))].map((f) => f.slice(src.length + 1));
      expect(files.length).toBeGreaterThan(5); // 確認真的走訪到了
      for (const f of files) {
        expect(FORBIDDEN).not.toContain(f);
        expect(f.startsWith('host/')).toBe(false);
      }
    }
  });
});

describe('old viewer error copy (copy ef9c864d removed viewer.error.invalidLink/occupied)', () => {
  it('every ErrorKind resolves to a key in both copy files', () => {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    for (const lang of ['zh-TW', 'en']) {
      const copy = JSON.parse(readFileSync(join(root, 'src/copy', `${lang}.json`), 'utf8')) as Record<string, string>;
      for (const k of ERROR_KINDS) expect(copy, `${lang} ${k}`).toHaveProperty([errorKey(k)]);
    }
  });
});
