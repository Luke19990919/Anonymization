import { describe, expect, it } from 'vitest';
import { parseSignalMsg } from '../src/shared/protocol';

describe('client signaling parsing', () => {
  it('parses known messages including heartbeat', () => {
    expect(parseSignalMsg('{"type":"peer-left"}')).toEqual({ type: 'peer-left' });
    expect(parseSignalMsg('{"type":"offer","sdp":"v=0"}')).toEqual({ type: 'offer', sdp: 'v=0' });
    expect(parseSignalMsg('{"type":"heartbeat","seq":2,"lastReleaseAgeMs":300}')).toEqual({
      type: 'heartbeat',
      seq: 2,
      lastReleaseAgeMs: 300,
    });
    expect(parseSignalMsg('{"type":"terminate","reason":"privacy_failure"}')).toEqual({
      type: 'terminate',
      reason: 'privacy_failure',
    });
  });
  it("heartbeat withheld: only the enum values ('smallText', 'busy') are kept; other values are dropped (the heartbeat itself still counts)", () => {
    expect(parseSignalMsg('{"type":"heartbeat","seq":5,"lastReleaseAgeMs":4200,"withheld":"busy"}')).toEqual({
      type: 'heartbeat',
      seq: 5,
      lastReleaseAgeMs: 4200,
      withheld: 'busy',
    });
    expect(parseSignalMsg('{"type":"heartbeat","seq":3,"lastReleaseAgeMs":2400,"withheld":"smallText"}')).toEqual({
      type: 'heartbeat',
      seq: 3,
      lastReleaseAgeMs: 2400,
      withheld: 'smallText',
    });
    for (const v of ['"other"', 'null', 'true', '1', '["smallText"]'])
      expect(parseSignalMsg(`{"type":"heartbeat","seq":4,"lastReleaseAgeMs":10,"withheld":${v}}`), v).toEqual({ type: 'heartbeat', seq: 4, lastReleaseAgeMs: 10 });
  });
  it('accepts performance_insufficient (contracts v0.9)', () => {
    expect(parseSignalMsg('{"type":"terminate","reason":"performance_insufficient"}')).toEqual({
      type: 'terminate',
      reason: 'performance_insufficient',
    });
  });
  it('rejects unknown or malformed messages', () => {
    expect(parseSignalMsg('{"type":"frame"}')).toBeNull();
    expect(parseSignalMsg('{"type":"terminate","reason":"x"}')).toBeNull();
    expect(parseSignalMsg('[1]')).toBeNull();
    expect(parseSignalMsg('nope')).toBeNull();
    expect(parseSignalMsg(new ArrayBuffer(2))).toBeNull();
  });
});
