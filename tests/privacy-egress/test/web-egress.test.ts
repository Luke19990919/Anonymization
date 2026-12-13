// 對 apps/web 實際程式碼跑出口規則。目錄還沒有程式碼時標成 skipped（不是通過）。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeWebDir } from '../src/web-egress.ts';
import { REPO_ROOT, report } from './helpers.ts';

const WEB_SRC = join(REPO_ROOT, 'apps/web/src');
const { files, violations } = analyzeWebDir(WEB_SRC, REPO_ROOT);

describe('apps/web privacy egress', () => {
  it.skipIf(files.length === 0)(`only masked canvas captureStream() reaches RTCPeerConnection (${files.length} files)`, () => {
    expect(violations, `\n${report(violations)}\n`).toEqual([]);
  });

  it.skipIf(files.length === 0)('apps/web actually captures the screen somewhere (sanity check that the scan saw real code)', () => {
    const src = files.map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(src).toMatch(/getDisplayMedia/);
  });
});
