/**
 * ADR-013：PP-OCRv5 mobile 權重與 onnxruntime-web 執行檔 → public/ocr/（自架、同源，CSP 不放寬）。
 * - 權重只從 PaddlePaddle 官方 Hugging Face repo 的固定 commit 下載（docs/architecture/ppocr-v5-web-reference.md §1），
 *   逐檔驗證位元組數與 SHA-256，不符就中止建置（exit 1）。
 * - 下載結果快取在 .cache/ocr-models/（不提交）；public/ocr/ 也不提交（.gitignore）。
 * - 字典由 rec 的 inference.yml 以 FAILSAFE_SCHEMA 讀取（所有值都是字串），長度必須是 18383。
 * - Cloudflare 靜態檔單檔上限 25 MiB：任何輸出檔超過就中止。
 * 授權：模型 Apache-2.0（PaddlePaddle）、onnxruntime-web MIT（ADR-008 §6）。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';
import { fuseArgmax } from './fuse-argmax.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const CACHE = join(ROOT, '.cache', 'ocr-models');
const OUT = join(ROOT, 'public', 'ocr');
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const DICT_LENGTH = 18383;

const HF = 'https://huggingface.co/PaddlePaddle';
export const MODEL_FILES = [
  {
    name: 'det.onnx',
    url: `${HF}/PP-OCRv5_mobile_det_onnx/resolve/e6f4fa85f00e168c862bc462aebca69eef9b3d3d/inference.onnx`,
    bytes: 4826518,
    sha256: 'a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d',
    publish: 'ppocr/det.onnx',
  },
  {
    name: 'rec.onnx',
    url: `${HF}/PP-OCRv5_mobile_rec_onnx/resolve/ed152b8b495f84de93cda5709d768548a9127622/inference.onnx`,
    bytes: 16534782,
    sha256: 'da72dc72ca4dc220df0dfde68c1dedc31c58d3e76a25871122e5056227d50092',
    publish: 'ppocr/rec.onnx',
    // 驗證過的原檔 → 在圖的輸出接上 ArgMax／ReduceMax（只讀回 [N, T]），見 fuse-argmax.mjs
    transform: (buf) => Buffer.from(fuseArgmax(buf).bytes),
  },
  {
    name: 'rec.yml',
    url: `${HF}/PP-OCRv5_mobile_rec_onnx/resolve/ed152b8b495f84de93cda5709d768548a9127622/inference.yml`,
    bytes: 148345,
    sha256: '5dfeb2777f6d0db8177d8128a8acfcf6e6276dc4ac73ea3bf0dc06d6a5e85d8e',
    publish: null, // 只用來產生 dict.json
  },
];

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function fail(msg) {
  console.error(`[fetch-ocr-models] ${msg}`);
  process.exit(1);
}

function verify(f, buf) {
  if (buf.length !== f.bytes) return `size ${buf.length} ≠ ${f.bytes}`;
  const h = sha256(buf);
  if (h !== f.sha256) return `sha256 ${h} ≠ ${f.sha256}`;
  return null;
}

async function obtain(f) {
  const cached = join(CACHE, f.name);
  if (existsSync(cached)) {
    const buf = readFileSync(cached);
    if (!verify(f, buf)) return buf;
    console.warn(`[fetch-ocr-models] cached ${f.name} failed verification, re-downloading`);
  }
  console.log(`[fetch-ocr-models] downloading ${f.name}`);
  let res;
  try {
    res = await fetch(f.url, { redirect: 'follow' });
  } catch (e) {
    fail(`download failed for ${f.name}: ${e.message}`);
  }
  if (!res.ok) fail(`download failed for ${f.name}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const err = verify(f, buf);
  if (err) fail(`integrity check failed for ${f.name}: ${err}`);
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(cached, buf);
  return buf;
}

/** rec inference.yml → 字典陣列（FAILSAFE：所有值都是字串，避免 yes/on/null 被轉型）。 */
export function dictFromYaml(src) {
  const doc = yaml.load(src, { schema: yaml.FAILSAFE_SCHEMA });
  const dict = doc?.PostProcess?.character_dict;
  if (!Array.isArray(dict)) throw new Error('PostProcess.character_dict missing');
  if (!dict.every((c) => typeof c === 'string')) throw new Error('character_dict must contain only strings');
  return dict;
}

mkdirSync(join(OUT, 'ppocr'), { recursive: true });
for (const f of MODEL_FILES) {
  const buf = await obtain(f);
  if (f.publish) writeFileSync(join(OUT, f.publish), f.transform ? f.transform(buf) : buf);
  if (f.name === 'rec.yml') {
    let dict;
    try {
      dict = dictFromYaml(buf.toString('utf8'));
    } catch (e) {
      fail(`dict: ${e.message}`);
    }
    if (dict.length !== DICT_LENGTH) fail(`dict length ${dict.length} ≠ ${DICT_LENGTH}`);
    writeFileSync(join(OUT, 'ppocr', 'dict.json'), JSON.stringify(dict));
  }
}

// Cloudflare 單檔 25 MiB 上限
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}
for (const p of walk(OUT)) {
  const n = statSync(p).size;
  if (n > MAX_FILE_BYTES) fail(`${p} is ${(n / 1048576).toFixed(2)} MiB > 25 MiB (Cloudflare static asset limit)`);
}
console.log('[fetch-ocr-models] ok');
