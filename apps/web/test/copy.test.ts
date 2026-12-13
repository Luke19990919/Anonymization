import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '../src/copy/en.json';
import zh from '../src/copy/zh-TW.json';

const root = resolve(import.meta.dirname, '..');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe('copy (src/copy/*.json)', () => {
  it('zh-TW and en have identical key sets', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
  });

  it('every data-copy / data-copy-aria key used in HTML exists', () => {
    for (const f of ['index.html', 'view.html']) {
      const html = readFileSync(join(root, f), 'utf8');
      const keys = [...html.matchAll(/data-copy(?:-aria)?="([^"]+)"/g)].map((m) => m[1]!);
      expect(keys.length).toBeGreaterThan(0);
      for (const k of keys) expect(zh, `${f}: ${k}`).toHaveProperty([k]);
    }
  });

  it('every literal copy key used in TS exists', () => {
    const files = walk(join(root, 'src')).filter((f) => f.endsWith('.ts'));
    const re = /\b(?:t|tEn|setCopy\([^,]+,|setTitle)\(\s*'([a-z0-9]+(?:\.[A-Za-z0-9]+)+)'/g;
    const re2 = /setCopy\([^,]+,\s*'([a-z0-9]+(?:\.[A-Za-z0-9]+)+)'/g;
    let n = 0;
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      for (const m of [...src.matchAll(re), ...src.matchAll(re2)]) {
        n++;
        expect(zh, `${f}: ${m[1]}`).toHaveProperty([m[1]!]);
      }
    }
    expect(n).toBeGreaterThan(20);
  });
});
