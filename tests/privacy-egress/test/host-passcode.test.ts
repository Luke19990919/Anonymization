// 主持人通行碼（ADR-002 補充 C，PM 12-30）的靜態檢查：
//   1. 開放建立的旗標（ALLOW_OPEN_SESSIONS）只能在本機（.dev.vars，不提交）和測試裡，任何 wrangler 設定檔都不能有；
//   2. 有 SESSION_RATE_LIMITER 的部署設定也要有 PASSCODE_RATE_LIMITER（namespace 1003，每 60 秒 ≤ 5 次）；
//   3. 信令的 console.* 不碰通行碼；前端原始碼不出現 HOST_PASSCODE 或 VITE_*PASSCODE（通行碼不進 dist）。
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { REPO_ROOT } from './helpers.ts';

const OPEN_FLAG = 'ALLOW_OPEN_SESSIONS';

function walk(dir: string, keep: (f: string) => boolean, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, keep, out);
    else if (keep(p)) out.push(p);
  }
  return out;
}

const isWranglerConfig = (p: string) => /(^|\/)wrangler\.(toml|json|jsonc)$/.test(p);
const configs = [...walk(join(REPO_ROOT, 'deploy'), isWranglerConfig), ...walk(join(REPO_ROOT, 'services'), isWranglerConfig)];
const rel = (p: string) => relative(REPO_ROOT, p);

describe('host passcode (ADR-002 addendum C)', () => {
  it('there are wrangler configs to check (deploy/staging and services/signaling)', () => {
    expect(configs.map(rel)).toEqual(expect.arrayContaining(['deploy/staging/wrangler.jsonc', 'services/signaling/wrangler.toml']));
  });

  it(`no wrangler config mentions ${OPEN_FLAG} (local .dev.vars and tests only)`, () => {
    expect(configs.filter((p) => readFileSync(p, 'utf8').includes(OPEN_FLAG)).map(rel)).toEqual([]);
  });

  it('every config with SESSION_RATE_LIMITER also limits passcode attempts (namespace 1003, ≤ 5 per 60 s)', () => {
    const bad: string[] = [];
    for (const p of configs) {
      const src = readFileSync(p, 'utf8');
      if (!src.includes('SESSION_RATE_LIMITER')) continue;
      const toml = /\[\[ratelimits\]\]\s*name\s*=\s*"PASSCODE_RATE_LIMITER"\s*namespace_id\s*=\s*"1003"\s*simple\s*=\s*\{\s*limit\s*=\s*(\d+)\s*,\s*period\s*=\s*(\d+)\s*\}/.exec(src);
      const json = /\{\s*"name"\s*:\s*"PASSCODE_RATE_LIMITER"\s*,\s*"namespace_id"\s*:\s*"1003"\s*,\s*"simple"\s*:\s*\{\s*"limit"\s*:\s*(\d+)\s*,\s*"period"\s*:\s*(\d+)\s*\}\s*\}/.exec(src);
      const m = toml ?? json;
      if (!m || Number(m[1]) > 5 || Number(m[2]) < 60) bad.push(rel(p));
    }
    expect(bad).toEqual([]);
  });

  it('signaling never logs the passcode (no console.* line mentions passcode)', () => {
    const files = walk(join(REPO_ROOT, 'services/signaling/src'), (p) => p.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);
    const hits: string[] = [];
    for (const f of files) {
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/console\.\w+\s*\(/.test(line) && /passcode/i.test(line)) hits.push(`${rel(f)}:${i + 1}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it('the web app never reads the passcode secret or a VITE_*PASSCODE build variable (it cannot end up in dist)', () => {
    const files = walk(join(REPO_ROOT, 'apps/web/src'), (p) => /\.(ts|tsx|js|mjs|html)$/.test(p));
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((f) => /HOST_PASSCODE|VITE_\w*PASSCODE/.test(readFileSync(f, 'utf8'))).map(rel)).toEqual([]);
  });
});
