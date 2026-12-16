/**
 * 第三方授權文字（PM 12-16；docs/THIRD-PARTY-NOTICES.md）。正式建置一律執行，不受模型旗標控制。
 * 我們自己散布出去的第三方檔案，都要在 dist 裡附上對應的授權文字：
 *   /ocr/LICENSE-Apache-2.0.txt、/ocr/NOTICE.txt  ← PP-OCRv5 det／rec／dict（Apache-2.0，有修改）
 *   /licenses/onnxruntime-LICENSE.txt、/licenses/onnxruntime-ThirdPartyNotices.txt  ← onnxruntime-web 的 JS 與 wasm（MIT＋wasm 內的第三方程式碼）
 *   /licenses/vite-LICENSE.txt  ← Vite 注入的 modulepreload polyfill（MIT）
 *   /licenses/THIRD-PARTY-NOTICES.txt  ← 總表
 * 語意模型的授權檔由 fetch-semantic-model.mjs 和模型一起放（旗標開啟時才有）。
 * 授權全文都取自套件本身或 repo 內的 licenses/，不連網下載。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const LIC = join(ROOT, 'licenses');

/** dist 一定要有的授權檔（相對 dist）。check-dist-licenses.mjs 也用這份清單。 */
export const REQUIRED_LICENSE_FILES = [
  'ocr/LICENSE-Apache-2.0.txt',
  'ocr/NOTICE.txt',
  'licenses/onnxruntime-LICENSE.txt',
  'licenses/onnxruntime-ThirdPartyNotices.txt',
  'licenses/vite-LICENSE.txt',
  'licenses/THIRD-PARTY-NOTICES.txt',
];
/** 有 semantic/ 時一定要有的授權檔 */
export const SEMANTIC_LICENSE_FILES = ['semantic/LICENSE-Apache-2.0.txt', 'semantic/NOTICE.txt'];

/** Vite 的 LICENSE.md 只取 Vite 本身那一段（後面是 Vite 建置工具自己打包的相依，不在我們的 dist 裡）。 */
export function viteCoreLicense(md) {
  const i = md.indexOf('# Licenses of bundled dependencies');
  return (i > 0 ? md.slice(0, i) : md).trim() + '\n';
}

const SUMMARY = `Third-party notices for this site
=================================

This site distributes the following third-party files. The full license texts are
next to them; see also docs/THIRD-PARTY-NOTICES.md in the source repository.

1. ONNX Runtime Web 1.31.1 (Microsoft Corporation), MIT License
   Files: the analysis worker script (bundled) and ort-wasm-simd-threaded.jspi.wasm
   License: /licenses/onnxruntime-LICENSE.txt
   Third-party code inside the wasm: /licenses/onnxruntime-ThirdPartyNotices.txt

2. Vite (VoidZero Inc. and Vite contributors), MIT License
   Files: the modulepreload polyfill injected into the page scripts
   License: /licenses/vite-LICENSE.txt

3. PaddleOCR PP-OCRv5 mobile det/rec models (PaddlePaddle), Apache License 2.0, MODIFIED
   Files: /ocr/ppocr/det.onnx, /ocr/ppocr/rec.onnx, /ocr/ppocr/dict.json
   License and modifications: /ocr/LICENSE-Apache-2.0.txt, /ocr/NOTICE.txt

4. (only when the semantic model is enabled) hfl/rbt3 (Chinese-BERT-wwm), Apache License 2.0, MODIFIED
   Files: /semantic/page.fp16.onnx, /semantic/vocab.txt
   License and modifications: /semantic/LICENSE-Apache-2.0.txt, /semantic/NOTICE.txt
`;

export function collectLicenses(publicDir = join(ROOT, 'public')) {
  const require = createRequire(join(ROOT, 'package.json'));
  const viteMd = readFileSync(join(dirname(require.resolve('vite/package.json')), 'LICENSE.md'), 'utf8');
  const ocr = join(publicDir, 'ocr');
  const out = join(publicDir, 'licenses');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  mkdirSync(ocr, { recursive: true });
  copyFileSync(join(LIC, 'Apache-2.0.txt'), join(ocr, 'LICENSE-Apache-2.0.txt'));
  copyFileSync(join(LIC, 'ocr', 'NOTICE.txt'), join(ocr, 'NOTICE.txt'));
  copyFileSync(join(LIC, 'onnxruntime', 'LICENSE.txt'), join(out, 'onnxruntime-LICENSE.txt'));
  copyFileSync(join(LIC, 'onnxruntime', 'ThirdPartyNotices.txt'), join(out, 'onnxruntime-ThirdPartyNotices.txt'));
  writeFileSync(join(out, 'vite-LICENSE.txt'), viteCoreLicense(viteMd));
  writeFileSync(join(out, 'THIRD-PARTY-NOTICES.txt'), SUMMARY);
}

/** dist 裡缺少的授權檔（相對路徑）。 */
export function missingLicenses(dist) {
  const need = [...REQUIRED_LICENSE_FILES, ...(existsSync(join(dist, 'semantic')) ? SEMANTIC_LICENSE_FILES : [])];
  return need.filter((f) => !existsSync(join(dist, f)));
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  if (process.argv[2] === '--check') {
    const miss = missingLicenses(process.argv[3] ?? 'dist');
    if (miss.length) {
      for (const f of miss) console.error(`[licenses] missing in dist: ${f}`);
      process.exit(1);
    }
    console.log('[licenses] dist ok');
  } else {
    collectLicenses();
    console.log('[licenses] ok');
  }
}
