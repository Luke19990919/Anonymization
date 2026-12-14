// ADR-002 §4：/turn-credentials 發的 TURN 憑證 TTL 不得超過 600 秒。
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './helpers.ts';

const TURN = join(REPO_ROOT, 'services/signaling/src/turn.ts');
const MAX_TTL_SECONDS = 600;
type GetIceServers = (env: Record<string, string>, fetchImpl: typeof fetch) => Promise<unknown>;
const mod = existsSync(TURN)
  ? ((await import(TURN)) as { TURN_TTL_SECONDS?: number; getIceServers?: GetIceServers })
  : undefined;

describe.skipIf(!mod)('services/signaling TURN credentials (ADR-002 §4)', () => {
  it.skipIf(mod?.TURN_TTL_SECONDS === undefined)(`TURN_TTL_SECONDS <= ${MAX_TTL_SECONDS}`, () => {
    expect(mod!.TURN_TTL_SECONDS).toBeLessThanOrEqual(MAX_TTL_SECONDS);
  });

  it.skipIf(!mod?.getIceServers)(`requests credentials from Cloudflare with ttl <= ${MAX_TTL_SECONDS}`, async () => {
    let ttl: number | undefined;
    const fakeFetch = (async (_url: unknown, init?: RequestInit) => {
      ttl = (JSON.parse(String(init?.body ?? '{}')) as { ttl?: number }).ttl;
      return new Response(JSON.stringify({ iceServers: [{ urls: ['turn:turn.example.test:3478'], username: 'u', credential: 'c' }] }));
    }) as typeof fetch;
    await mod!.getIceServers!({ TURN_KEY_ID: 'test-key-id', TURN_KEY_API_TOKEN: 'test-token' }, fakeFetch);
    expect(ttl).toBeDefined();
    expect(ttl!).toBeLessThanOrEqual(MAX_TTL_SECONDS);
  });
});
