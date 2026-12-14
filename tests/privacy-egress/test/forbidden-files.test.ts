// .github/scripts/check-forbidden-files.mjs 的單元測試。假 token 在執行時才組出來，避免 repo 裡出現像真的秘密字串。
import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { REPO_ROOT } from './helpers.ts';

const mod = (await import(join(REPO_ROOT, '.github/scripts/check-forbidden-files.mjs'))) as {
  classifyPath(p: string): string | null;
  scanContent(t: string): Array<{ rule: string; line: number }>;
  isSkipped(p: string): boolean;
};

describe('isSkipped (build output is never scanned)', () => {
  it.each(['target/debug/x.json', 'crates/a/target/release/lib.rlib', 'node_modules/x/y.js', 'apps/web/dist/a.png'])(
    'skips %s', (p) => expect(mod.isSkipped(p)).toBe(true));
  it.each(['packages/privacy-core/test-vectors/geometry/plan-masks-random.json', 'crates/release-gate/src/lib.rs', 'docs/targets.md'])(
    'scans %s', (p) => expect(mod.isSkipped(p)).toBe(false));
});

describe('classifyPath', () => {
  it.each([
    'datasets/synthetic/run1.mp4', 'a/b/screen.webm', 'x.mov',
    'models/ocr/det.onnx', 'llm.gguf', 'w.safetensors', 'apps/web/public/eng.traineddata',
    '.env', 'services/signaling/.env.production', 'services/signaling/.dev.vars',
    'certs/server.pem', 'k.p12', 'id_ed25519',
    'recordings/session.json', 'models/weights/readme.txt',
    'tests/privacy-egress/screenshot.png', 'docs/brief-capture.jpg',
  ])('rejects %s', (p) => expect(mod.classifyPath(p)).not.toBeNull());

  it.each([
    'apps/web/src/main.ts', '.env.example', 'services/signaling/.dev.vars.example',
    'apps/web/public/favicon.png', 'docs/design/viewer.png', 'datasets/synthetic/fake-bank.png',
    'README.md', 'pnpm-lock.yaml',
  ])('allows %s', (p) => expect(mod.classifyPath(p)).toBeNull());
});

describe('scanContent', () => {
  const tok: Record<string, string> = {
    'aws-access-key-id': 'AKIA' + 'Q'.repeat(16),
    'github-token': 'ghp' + '_' + 'a1'.repeat(18),
    'anthropic-api-key': 'sk-' + 'ant-' + 'x'.repeat(30),
    'openai-api-key': 'sk-' + 'proj-' + 'y'.repeat(40),
    'google-api-key': 'AI' + 'za' + 'z'.repeat(35),
    'slack-token': 'xo' + 'xb-' + '1234567890-abc',
    'private-key-block': '-----BEGIN ' + 'PRIVATE KEY-----',
    'cloudflare-token-assignment': 'CLOUDFLARE_API_TOKEN' + '=' + 'c'.repeat(40),
    'npmrc-auth-token': '//registry.npmjs.org/:_auth' + 'Token=' + 'n'.repeat(20),
  };
  for (const [rule, value] of Object.entries(tok)) {
    it(`detects ${rule}`, () => expect(mod.scanContent(`const x = "${value}";`).map((h) => h.rule)).toContain(rule));
  }
  it('respects the privacy-scan:allow marker', () => {
    expect(mod.scanContent(`AKIA${'Q'.repeat(16)} // privacy-scan:allow docs example`)).toEqual([]);
  });
  it('does not flag env-var placeholders or ordinary code', () => {
    expect(mod.scanContent('//registry.npmjs.org/:_authToken=${NPM_TOKEN}\nconst sdp = offer.sdp;\nconst roomId = crypto.randomUUID();')).toEqual([]);
  });
});
