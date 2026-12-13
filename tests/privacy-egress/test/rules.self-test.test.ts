// 規則自我驗證：確認每條規則會抓到 bad fixture、不誤報 good fixture。
import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { listSourceFiles } from '../src/common.ts';
import { analyzeWebFiles } from '../src/web-egress.ts';
import { analyzeSignalingFiles } from '../src/signaling-static.ts';
import { HERE, expectedFrom, keys } from './helpers.ts';

const FX = join(HERE, 'fixtures');

describe('web egress rules (self-test)', () => {
  it('flags every expected violation in bad fixtures, and nothing else', () => {
    const files = listSourceFiles(join(FX, 'web/bad'));
    expect(files.length).toBeGreaterThan(0);
    expect(keys(analyzeWebFiles(files, HERE))).toEqual(expectedFrom(files, HERE));
  });

  it('accepts the canonical capture / transport split', () => {
    const files = listSourceFiles(join(FX, 'web/good'));
    expect(analyzeWebFiles(files, HERE)).toEqual([]);
  });
});

describe('signaling static rules (self-test)', () => {
  it('flags verbatim relay, logging and persistence', () => {
    const files = listSourceFiles(join(FX, 'signaling/bad'));
    expect(keys(analyzeSignalingFiles(files, HERE))).toEqual(expectedFrom(files, HERE));
  });

  it('accepts whitelist + rebuild relay', () => {
    const files = listSourceFiles(join(FX, 'signaling/good'));
    expect(analyzeSignalingFiles(files, HERE)).toEqual([]);
  });
});
