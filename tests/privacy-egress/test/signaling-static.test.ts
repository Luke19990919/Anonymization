import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { analyzeSignalingDir } from '../src/signaling-static.ts';
import { REPO_ROOT, report } from './helpers.ts';

const SIG_SRC = join(REPO_ROOT, 'services/signaling/src');
const { files, violations } = analyzeSignalingDir(SIG_SRC, REPO_ROOT);

describe('services/signaling static rules', () => {
  it.skipIf(files.length === 0)(`no verbatim relay, SDP logging or persistence (${files.length} files)`, () => {
    expect(violations, `\n${report(violations)}\n`).toEqual([]);
  });
});
