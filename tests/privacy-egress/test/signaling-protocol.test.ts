/**
 * 信令白名單一致性測試（黑箱）。
 *
 * 依 contracts §3，Worker 只轉送 join／offer／answer／ice／terminate（peer-left 只能由伺服器產生）。
 * 測的是 services/signaling/src/protocol.ts 的驗證函式（前端／雲端工程師的實作）：
 *
 *   validateClientMessage(raw: string | ArrayBuffer, role): { ok: true; msg } | { ok: false; error }
 *
 * 規則：不合法就 ok:false；合法就回傳「只含白名單欄位的新物件」，Worker 一律轉送這個新物件。
 * 檔案或匯出不存在時整組標成 skipped。
 */
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './helpers.ts';

type Role = 'sender' | 'viewer';
type Parse = (data: string | ArrayBuffer, role: Role) => Record<string, unknown> | null;
type Validate = (data: string | ArrayBuffer, role: Role) => { ok: true; msg: Record<string, unknown> } | { ok: false; error: string };

const PROTOCOL = join(REPO_ROOT, 'services/signaling/src/protocol.ts');
let parse: Parse | undefined;
let MAX_MESSAGE_BYTES = 64 * 1024;
if (existsSync(PROTOCOL)) {
  const mod = (await import(PROTOCOL)) as { validateClientMessage?: Validate; MAX_MESSAGE_BYTES?: number };
  if (mod.validateClientMessage) {
    const v = mod.validateClientMessage;
    parse = (d, r) => { const res = v(d, r); return res.ok ? res.msg : null; };
  }
  if (typeof mod.MAX_MESSAGE_BYTES === 'number') MAX_MESSAGE_BYTES = mod.MAX_MESSAGE_BYTES;
}

const ALLOWED_KEYS: Record<string, string[]> = {
  join: ['type', 'role'],
  offer: ['type', 'sdp'],
  answer: ['type', 'sdp'],
  ice: ['type', 'candidate'],
  terminate: ['type', 'reason'],
  // 心跳（ADR-002 §7）：withheld 只能是列舉值（ADR-013 §7 字太小暫停），不帶任何影像資訊或數值
  heartbeat: ['type', 'seq', 'lastReleaseAgeMs', 'withheld'],
};
const ICE_KEYS = ['candidate', 'sdpMid', 'sdpMLineIndex', 'usernameFragment'];
const j = (o: unknown) => JSON.stringify(o);
const SDP = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n';

describe.skipIf(!parse)('signaling whitelist (services/signaling/src/protocol.ts → validateClientMessage)', () => {
  const p = parse!;

  describe('accepts every contract message and returns only whitelisted fields', () => {
    const cases: Array<[string, unknown, Role]> = [
      ['join sender', { type: 'join', role: 'sender' }, 'sender'],
      ['join viewer', { type: 'join', role: 'viewer' }, 'viewer'],
      ['offer', { type: 'offer', sdp: SDP }, 'sender'],
      ['answer', { type: 'answer', sdp: SDP }, 'viewer'],
      ['ice', { type: 'ice', candidate: { candidate: 'candidate:1 1 udp 1 192.0.2.1 5000 typ host', sdpMid: '0', sdpMLineIndex: 0 } }, 'sender'],
      ['terminate privacy_failure', { type: 'terminate', reason: 'privacy_failure' }, 'sender'],
      ['terminate user_stop', { type: 'terminate', reason: 'user_stop' }, 'viewer'],
      ['ice end-of-candidates (null)', { type: 'ice', candidate: null }, 'viewer'],
      ['heartbeat', { type: 'heartbeat', seq: 1, lastReleaseAgeMs: 120 }, 'sender'],
      ['heartbeat withheld (small text)', { type: 'heartbeat', seq: 2, lastReleaseAgeMs: -1, withheld: 'smallText' }, 'sender'],
      ['heartbeat withheld (busy, PM 12-19)', { type: 'heartbeat', seq: 3, lastReleaseAgeMs: 4200, withheld: 'busy' }, 'sender'],
    ];
    for (const [name, msg, role] of cases) {
      it(name, () => {
        const out = p(j(msg), role);
        expect(out).not.toBeNull();
        const type = (msg as { type: string }).type;
        expect(Object.keys(out!).every((k) => ALLOWED_KEYS[type]!.includes(k))).toBe(true);
        expect(out!.type).toBe(type);
      });
    }
  });

  it('strips smuggled fields (frame bytes, images, debug data) instead of relaying them', () => {
    const out = p(j({ type: 'offer', sdp: SDP, frame: 'AAAA', image: 'data:image/png;base64,AAAA', debug: { ocr: 'x' } }), 'sender');
    expect(out).toEqual({ type: 'offer', sdp: SDP });
  });

  it('strips smuggled fields inside the ICE candidate', () => {
    const out = p(j({ type: 'ice', candidate: { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0, frame: 'AAAA' } }), 'viewer');
    const cand = (out?.candidate ?? {}) as Record<string, unknown>;
    expect(Object.keys(cand).every((k) => ICE_KEYS.includes(k))).toBe(true);
  });

  it('heartbeat: strips smuggled fields, and keeps withheld only as the enum value (never free text or data)', () => {
    expect(p(j({ type: 'heartbeat', seq: 3, lastReleaseAgeMs: 50, frame: 'AAAA', medianPx: 12, debug: { ocr: 'x' } }), 'sender')).toEqual({ type: 'heartbeat', seq: 3, lastReleaseAgeMs: 50 });
    for (const withheld of ['data:image/png;base64,AAAA', 'smallText ', { reason: 'smallText' }, ['smallText'], 12, 'busy ', 'busy:4200', { reason: 'busy' }, ['busy']])
      expect(p(j({ type: 'heartbeat', seq: 4, lastReleaseAgeMs: 50, withheld }), 'sender'), JSON.stringify(withheld)).toEqual({ type: 'heartbeat', seq: 4, lastReleaseAgeMs: 50 });
  });

  it('does not carry prototype-pollution keys', () => {
    const out = p('{"type":"offer","sdp":"v=0","__proto__":{"polluted":1},"constructor":{"prototype":{"x":1}}}', 'sender');
    expect(out === null || Object.keys(out).sort().join() === 'sdp,type').toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  describe('rejects (returns null)', () => {
    const bad: Array<[string, string | ArrayBuffer, Role]> = [
      ['invalid JSON', '{type:', 'sender'],
      ['JSON array', j([{ type: 'offer', sdp: SDP }]), 'sender'],
      ['JSON string', j('offer'), 'sender'],
      ['JSON null', 'null', 'sender'],
      ['unknown type: frame', j({ type: 'frame', data: 'AAAA' }), 'sender'],
      ['unknown type: video-chunk', j({ type: 'video-chunk', data: 'AAAA' }), 'sender'],
      ['peer-left is server-only', j({ type: 'peer-left' }), 'viewer'],
      ['type is not a string', j({ type: ['offer'], sdp: SDP }), 'sender'],
      ['offer without sdp', j({ type: 'offer' }), 'sender'],
      ['offer with non-string sdp', j({ type: 'offer', sdp: { blob: 'AAAA' } }), 'sender'],
      ['ice without candidate', j({ type: 'ice' }), 'sender'],
      ['terminate with unknown reason', j({ type: 'terminate', reason: 'because' }), 'sender'],
      ['join with invalid role', j({ type: 'join', role: 'admin' }), 'sender'],
      ['join role differs from connection role', j({ type: 'join', role: 'sender' }), 'viewer'],
      ['binary frame', new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer, 'sender'],
      [`oversized (> ${MAX_MESSAGE_BYTES} bytes)`, j({ type: 'offer', sdp: 'a'.repeat(MAX_MESSAGE_BYTES + 1) }), 'sender'],
      ['offer from viewer (wrong direction)', j({ type: 'offer', sdp: SDP }), 'viewer'],
      ['answer from sender (wrong direction)', j({ type: 'answer', sdp: SDP }), 'sender'],
      ['privacy_failure from viewer (only the sender runs the privacy pipeline)', j({ type: 'terminate', reason: 'privacy_failure' }), 'viewer'],
      ['heartbeat from viewer (only the sender reports releases)', j({ type: 'heartbeat', seq: 1, lastReleaseAgeMs: 0, withheld: 'smallText' }), 'viewer'],
    ];
    for (const [name, data, role] of bad) {
      it(name, () => expect(p(data, role)).toBeNull());
    }
  });
});
