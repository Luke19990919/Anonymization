import { describe, expect, it } from 'vitest';
import {
  MAX_MESSAGE_BYTES,
  RateLimiter,
  isOriginAllowed,
  isValidRoomId,
  validateClientMessage,
} from '../src/protocol';

const j = (o: unknown) => JSON.stringify(o);

describe('validateClientMessage', () => {
  it('accepts join only with matching role', () => {
    expect(validateClientMessage(j({ type: 'join', role: 'sender' }), 'sender')).toEqual({
      ok: true,
      msg: { type: 'join', role: 'sender' },
    });
    expect(validateClientMessage(j({ type: 'join', role: 'viewer' }), 'sender')).toMatchObject({
      ok: false,
      error: 'role_mismatch',
    });
  });

  it('restricts offer to sender and answer to viewer', () => {
    expect(validateClientMessage(j({ type: 'offer', sdp: 'v=0' }), 'sender').ok).toBe(true);
    expect(validateClientMessage(j({ type: 'offer', sdp: 'v=0' }), 'viewer')).toMatchObject({
      ok: false,
      error: 'type_not_allowed',
    });
    expect(validateClientMessage(j({ type: 'answer', sdp: 'v=0' }), 'viewer').ok).toBe(true);
    expect(validateClientMessage(j({ type: 'answer', sdp: 'v=0' }), 'sender').ok).toBe(false);
  });

  it('rejects unknown and server-only types', () => {
    for (const type of ['peer-left', 'frame', 'image', 'chat', '']) {
      expect(validateClientMessage(j({ type }), 'sender')).toMatchObject({ ok: false });
    }
  });

  it('strips unknown fields when forwarding', () => {
    const r = validateClientMessage(j({ type: 'offer', sdp: 'v=0', image: 'data:...' }), 'sender');
    expect(r).toEqual({ ok: true, msg: { type: 'offer', sdp: 'v=0' } });
  });

  it('rejects empty or non-string sdp', () => {
    expect(validateClientMessage(j({ type: 'offer', sdp: '' }), 'sender').ok).toBe(false);
    expect(validateClientMessage(j({ type: 'offer', sdp: 1 }), 'sender').ok).toBe(false);
  });

  it('validates ice candidates', () => {
    const c = { candidate: 'candidate:1 1 udp 1 1.2.3.4 5 typ host', sdpMid: '0', sdpMLineIndex: 0 };
    expect(validateClientMessage(j({ type: 'ice', candidate: c }), 'viewer')).toEqual({
      ok: true,
      msg: { type: 'ice', candidate: c },
    });
    expect(validateClientMessage(j({ type: 'ice', candidate: null }), 'sender').ok).toBe(true);
    expect(validateClientMessage(j({ type: 'ice', candidate: 'x' }), 'sender').ok).toBe(false);
    expect(
      validateClientMessage(j({ type: 'ice', candidate: { ...c, sdpMLineIndex: -1 } }), 'sender').ok,
    ).toBe(false);
    expect(
      validateClientMessage(j({ type: 'ice', candidate: { candidate: 'a'.repeat(2000) } }), 'sender').ok,
    ).toBe(false);
  });

  it('only sender may claim privacy_failure', () => {
    expect(validateClientMessage(j({ type: 'terminate', reason: 'privacy_failure' }), 'sender').ok).toBe(true);
    expect(validateClientMessage(j({ type: 'terminate', reason: 'user_stop' }), 'viewer').ok).toBe(true);
    expect(validateClientMessage(j({ type: 'terminate', reason: 'privacy_failure' }), 'viewer')).toMatchObject({
      ok: false,
      error: 'reason_not_allowed',
    });
    expect(validateClientMessage(j({ type: 'terminate', reason: 'other' }), 'sender').ok).toBe(false);
  });

  it('contracts v0.9: performance_insufficient only from sender; other values still rejected', () => {
    expect(validateClientMessage(j({ type: 'terminate', reason: 'performance_insufficient' }), 'sender')).toEqual({
      ok: true,
      msg: { type: 'terminate', reason: 'performance_insufficient' },
    });
    expect(validateClientMessage(j({ type: 'terminate', reason: 'performance_insufficient' }), 'viewer')).toMatchObject({
      ok: false,
      error: 'reason_not_allowed',
    });
    for (const reason of ['performance', 'PERFORMANCE_INSUFFICIENT', 'performance_insufficient ', '', null, 1]) {
      expect(validateClientMessage(j({ type: 'terminate', reason }), 'sender')).toMatchObject({ ok: false, error: 'invalid_reason' });
    }
  });

  it('enforces size limit, JSON, object shape, and text frames', () => {
    const big = j({ type: 'offer', sdp: 'a'.repeat(MAX_MESSAGE_BYTES) });
    expect(validateClientMessage(big, 'sender')).toMatchObject({ ok: false, error: 'too_large' });
    // 多位元組字元以 bytes 計算
    const cjk = j({ type: 'offer', sdp: '中'.repeat(Math.ceil(MAX_MESSAGE_BYTES / 3) + 10) });
    expect(validateClientMessage(cjk, 'sender')).toMatchObject({ ok: false, error: 'too_large' });
    expect(validateClientMessage('{nope', 'sender')).toMatchObject({ ok: false, error: 'invalid_json' });
    expect(validateClientMessage('[1,2]', 'sender')).toMatchObject({ ok: false, error: 'not_object' });
    expect(validateClientMessage(new ArrayBuffer(4), 'sender')).toMatchObject({
      ok: false,
      error: 'binary_not_allowed',
    });
  });

  it('never echoes message content in errors', () => {
    const secret = 'SECRET_SDP_CONTENT';
    const r = validateClientMessage(j({ type: 'answer', sdp: secret }), 'sender');
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(secret);
  });
});

describe('heartbeat', () => {
  it('only sender may send heartbeat; fields are validated and re-serialized', () => {
    expect(validateClientMessage(j({ type: 'heartbeat', seq: 3, lastReleaseAgeMs: 120.4, x: 1 }), 'sender')).toEqual({
      ok: true,
      msg: { type: 'heartbeat', seq: 3, lastReleaseAgeMs: 120 },
    });
    expect(validateClientMessage(j({ type: 'heartbeat', seq: 1, lastReleaseAgeMs: -1 }), 'sender').ok).toBe(true);
    expect(validateClientMessage(j({ type: 'heartbeat', seq: 1, lastReleaseAgeMs: 0 }), 'viewer').ok).toBe(false);
    expect(validateClientMessage(j({ type: 'heartbeat', seq: -1, lastReleaseAgeMs: 0 }), 'sender').ok).toBe(false);
    expect(validateClientMessage(j({ type: 'heartbeat', seq: 1, lastReleaseAgeMs: 'x' }), 'sender').ok).toBe(false);
    expect(validateClientMessage(j({ type: 'heartbeat', seq: 1 }), 'sender').ok).toBe(false);
  });
});

describe('isValidRoomId', () => {
  it('requires 128-bit lowercase hex', () => {
    expect(isValidRoomId('0123456789abcdef0123456789abcdef')).toBe(true);
    expect(isValidRoomId('0123456789ABCDEF0123456789abcdef')).toBe(false);
    expect(isValidRoomId('abc')).toBe(false);
    expect(isValidRoomId('../0123456789abcdef0123456789abc')).toBe(false);
  });
});

describe('RateLimiter', () => {
  it('limits per window', () => {
    const rl = new RateLimiter(2, 1000);
    expect([rl.allow(0), rl.allow(1), rl.allow(2)]).toEqual([true, true, false]);
    expect(rl.allow(1000)).toBe(true);
  });
});

describe('isOriginAllowed', () => {
  it('allows all when unset, otherwise exact match', () => {
    expect(isOriginAllowed(null, '')).toBe(true);
    expect(isOriginAllowed('https://a.dev', 'https://a.dev, http://localhost:5173')).toBe(true);
    expect(isOriginAllowed('https://evil.dev', 'https://a.dev')).toBe(false);
    expect(isOriginAllowed(null, 'https://a.dev')).toBe(false);
  });
});
