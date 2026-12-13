/**
 * 產生 dev 合成資料集：datasets/synthetic/out/dev.json
 * 用法：npx -y tsx datasets/synthetic/src/cli.ts [seed] [count]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateDev } from './dev/generate.js';
import type { Dataset } from './schema.js';

const seed = Number(process.argv[2] ?? 20261213);
const count = Number(process.argv[3] ?? 1600);
const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'out');
mkdirSync(outDir, { recursive: true });

const ds: Dataset = {
  schemaVersion: 1,
  generator: 'datasets/synthetic/src/dev/generate.ts',
  split: 'dev',
  seed,
  createdNote: '全部為隨機合成假資料，不含真實個資。email 只用 RFC 2606 保留網域。',
  scenes: generateDev(seed, count),
};
const path = join(outDir, 'dev.json');
writeFileSync(path, JSON.stringify(ds));

const counts: Record<string, number> = {};
for (const s of ds.scenes) for (const t of Object.values(s.truth)) counts[t.kind] = (counts[t.kind] ?? 0) + 1;
console.log(`wrote ${path}: ${ds.scenes.length} scenes`);
console.log(counts);
