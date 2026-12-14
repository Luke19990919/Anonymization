// 把 OCR 的 worker、WASM core 與語言模型從 node_modules 複製到 public/ocr/（同源自架，ADR-002 §2）。
// 產物不提交（見 apps/web/.gitignore），每次 dev/build 前執行。
import { createRequire } from 'node:module';
import { copyFileSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'ocr');

const pkgDir = (name) => dirname(require.resolve(`${name}/package.json`));

const files = [
  [join(pkgDir('tesseract.js'), 'dist', 'worker.min.js'), 'worker.min.js'],
  // oem=1（LSTM only）只會用到 *-lstm 版本；這些 .wasm.js 已內嵌 WASM
  ...['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm'].map((n) => [
    join(pkgDir('tesseract.js-core'), `${n}.wasm.js`),
    `core/${n}.wasm.js`,
  ]),
  ...['chi_tra', 'eng'].map((l) => [
    join(pkgDir(`@tesseract.js-data/${l}`), '4.0.0_best_int', `${l}.traineddata.gz`),
    `lang/${l}.traineddata.gz`,
  ]),
];

rmSync(out, { recursive: true, force: true });
let total = 0;
for (const [src, rel] of files) {
  const dst = join(out, rel);
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  const size = statSync(dst).size;
  if (size > 25 * 1024 * 1024) throw new Error(`${rel} exceeds the Cloudflare Pages 25 MiB per-file limit`);
  total += size;
}
console.log(`[copy-ocr-assets] ${files.length} files, ${(total / 1024 / 1024).toFixed(1)} MiB → public/ocr/`);
