import { describe, expect, it } from 'vitest';
import { newRoomId, parseRoomFromHash, viewerLink } from '../src/shared/room';

describe('room', () => {
  it('generates 128-bit hex ids', () => {
    const id = newRoomId();
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(newRoomId()).not.toBe(id);
    expect(newRoomId((a) => a.fill(255))).toBe('f'.repeat(32));
  });
  it('builds and parses viewer links via fragment', () => {
    const id = '0123456789abcdef0123456789abcdef';
    const link = viewerLink('https://x.pages.dev', id);
    expect(link).toBe(`https://x.pages.dev/view.html#room=${id}`);
    expect(parseRoomFromHash(new URL(link).hash)).toBe(id);
    expect(parseRoomFromHash('#room=xyz')).toBeNull();
    expect(parseRoomFromHash('')).toBeNull();
  });
});
