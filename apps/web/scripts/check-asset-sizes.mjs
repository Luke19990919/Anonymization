/**
 * 建置後檢查：dist 內任何檔案超過 Cloudflare Workers／Pages 靜態檔單檔上限 25 MiB 就讓建置失敗。
 * （onnxruntime-web 的 asyncify／jsep wasm 約 27–28 MiB，放不上去；我們用 JSPI 版本，約 17 MiB。）
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MAX = 25 * 1024 * 1024;
const dir = process.argv[2] ?? 'dist';
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const over = walk(dir).filter((p) => statSync(p).size > MAX);
if (over.length) {
  for (const p of over) console.error(`[check-asset-sizes] ${p} is ${(statSync(p).size / 1048576).toFixed(2)} MiB > 25 MiB`);
  process.exit(1);
}
console.log('[check-asset-sizes] ok');
