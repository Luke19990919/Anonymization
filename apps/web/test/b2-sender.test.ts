/**
 * B2 步驟 2（受測者端）：offer 之前的 heartbeat、close code 對應、v1 的固定產品類型、受測者頁的靜態結構。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isSupportedDomain } from '@anon/privacy-core';
import { entryVerdict, senderCloseOutcome } from '../src/sender/entry';
import { startAfterHeartbeat } from '../src/sender/offer-gate';
import type { Result, SessionInfo } from '../src/shared/session-api';

describe('契約 §2.4：offer 之前一定先送 heartbeat', () => {
  it('順序是 heartbeat → offer', async () => {
    const sent: string[] = [];
    await startAfterHeartbeat(
      () => sent.push('heartbeat'),
      async () => {
        sent.push('offer');
      },
    );
    expect(sent).toEqual(['heartbeat', 'offer']);
  });
  it('start() 失敗時 heartbeat 仍然先送，錯誤往外傳', async () => {
    const sent: string[] = [];
    await expect(
      startAfterHeartbeat(
        () => sent.push('heartbeat'),
        async () => {
          throw new Error('offer failed');
        },
      ),
    ).rejects.toThrow('offer failed');
    expect(sent).toEqual(['heartbeat']);
  });
});

describe('S4／S5 的 close code → 結束方式（ui-spec §4A.8）', () => {
  it.each([
    [4404, { kind: 'entry', error: 'expired' }],
    [4410, { kind: 'entry', error: 'expired' }],
    [4412, { kind: 'entry', error: 'notReady' }],
    [4411, { kind: 'timeLimit' }],
    [4409, { kind: 'lost' }],
    [4000, { kind: 'lost' }],
    [1006, { kind: 'lost' }],
    [1000, { kind: 'lost' }],
  ])('%i', (code, want) => {
    expect(senderCloseOutcome(code)).toEqual(want);
  });
});

describe('v1：固定產品類型 general（PM 12-17；核心同意）', () => {
  const checked = (domain: string): Result<SessionInfo> => ({ ok: true, value: { state: 'checked', domain, fingerprint: 'a'.repeat(64), expiresAt: Date.now() + 60_000 } as SessionInfo });
  it('general 是支援的代碼（POST /session 會接受）', () => {
    expect(isSupportedDomain('general')).toBe(true);
  });
  it('E0：checked + general → 放行；v1 不比對指紋（ownFingerprint = null）', () => {
    const link = { sessionId: 'b'.repeat(32), d: 'general', c: true };
    expect(entryVerdict(link, checked('general'), null)).toEqual({ ok: true, sessionId: 'b'.repeat(32), domain: 'general' });
  });
});

describe('受測者頁靜態結構（B2 v1）', () => {
  const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
  it('E0 在 S1 之前，S1 預設隱藏（E0 通過才顯示）', () => {
    const e0 = html.indexOf('data-screen="entry"');
    const s1 = html.indexOf('data-screen="disclosure"');
    expect(e0).toBeGreaterThan(0);
    expect(e0).toBeLessThan(s1);
    expect(html).toMatch(/data-screen="disclosure"[^>]*hidden/);
  });
  it('S3 第 1 步和 S4 的邀請連結已刪除', () => {
    expect(html).not.toContain('id="room-link"');
    expect(html).not.toContain('id="room-link-2"');
    expect(html).not.toContain('sender.select.step1');
  });
  it('v1 不引用 v1.1 的 key', () => {
    for (const k of ['sender.disclosure.domain', 'sender.entry.error.versionChanged', 'host.domain.', 'host.check.']) expect(html).not.toContain(k);
  });
});
