import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Violation } from '../src/common.ts';

export const HERE = resolve(import.meta.dirname, '..');
export const REPO_ROOT = resolve(HERE, '../..');

/** 從 fixture 的 `// expect: <rule>` 註解取出預期違規：`<file>:<line>:<rule>`。 */
export function expectedFrom(files: string[], root: string): string[] {
  const out: string[] = [];
  for (const f of files) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      const m = /\/\/ expect: ([a-z-]+)/.exec(line);
      if (m) out.push(`${f.slice(root.length + 1)}:${i + 1}:${m[1]}`);
    });
  }
  return out.sort();
}

export function keys(vs: Violation[]): string[] {
  return vs.map((v) => `${v.file}:${v.line}:${v.rule}`).sort();
}

export function report(vs: Violation[]): string {
  return vs.map((v) => `  ${v.file}:${v.line} [${v.rule}] ${v.message}`).join('\n');
}
