/**
 * 產生 holdout-C：node_modules/.bin/tsx datasets/synthetic/src/holdout-c/cli.ts [seed] [count]
 * 輸出 datasets/synthetic/out/holdout-c.json。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Dataset } from '../schema.js';
import { generateHoldoutC } from './generate.js';

const seed = Number(process.argv[2] ?? 880123);
const count = Number(process.argv[3] ?? 600);
if (!Number.isInteger(seed) || !Number.isInteger(count) || count <= 0) {
  console.error('usage: cli.ts [seed:int] [count:int>0]');
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const outPath = resolve(here, '../../out/holdout-c.json');

const ds: Dataset = {
  schemaVersion: 1,
  generator: 'holdout-c',
  split: 'holdout',
  seed,
  createdNote:
    'holdout-C: written by an independent annotator who did not read the masking policy, tests, or other splits; labeled per ANNOTATION-GUIDE v2 (ADR-006). FROZEN: do not inspect, tune against, or regenerate until the semantic model is done.',
  scenes: generateHoldoutC(seed, count),
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(ds, null, 1) + '\n');
console.log(`wrote ${ds.scenes.length} scenes -> ${outPath}`);
