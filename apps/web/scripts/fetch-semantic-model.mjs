/**
 * 語意模型的建置交付（ADR-013 補充 E；§M.10 第 4 項；和核心工程師定案）。
 *
 * - 模型檔不進 repo。repo 只有鎖檔 semantic-model.lock.json（模型、斷詞器、manifest 的 sha256，以及規則指紋）。
 * - 只有 VITE_SEMANTIC_MODEL=1 才會執行交付：從 ANON_SEMANTIC_MODEL_DIR（本機資料夾：manifest.json＋模型＋vocab）
 *   讀入，逐項驗證，全部通過才複製到 public/semantic/。任何不符 → exit 1（建置失敗）。
 *   1. manifest、模型、vocab 的 sha256 和位元組數與鎖檔一致；
 *   2. manifest 宣告的檔案 sha256／位元組數和實際檔案一致；
 *   3. manifest.rules 與鎖檔都和目前原始碼算出的規則指紋一致（packages/privacy-core/scripts/gen-rules-fingerprint.mjs）；
 *   4. 結構：format 1、model.dtype 'fp16'、features 'fr=glyph-v1'、threshold 在 (0, 1)、1 ≤ maxBoxes ≤ 768、untrainedReasons 是陣列；
 *   5. 每個檔案 ≤ 25 MiB（Cloudflare 靜態檔上限；不得切檔或分片）。
 *   執行時 worker 會再用 privacy-core 的 verifyModelBinding 完整驗一次（含 reasonVocab 涵蓋範圍）。
 * - 旗標關閉時：刪除 public/semantic/，建置產物裡不會有模型檔（check-asset-sizes.mjs 也會檢查 dist）。
 *
 * 量測建置專用的 VITE_PERF_SEMANTIC_UNBOUND=1（PM 12-16）：跳過規則指紋的比對，只為了在 v8 之前量時間。
 *   必須同時有 VITE_PERF_PROBE=1，否則建置失敗；鎖檔改由 ANON_SEMANTIC_LOCK 指定（不進 repo）。
 *
 * 用法：VITE_SEMANTIC_MODEL=1 ANON_SEMANTIC_MODEL_DIR=/path/to/model pnpm --filter web build
 * 測試可以用 --lock <path> 與 --out <dir> 覆寫鎖檔與輸出位置。
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeFingerprint } from '../../../packages/privacy-core/scripts/gen-rules-fingerprint.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const FEATURES_ID = 'fr=glyph-v1';
export const MAX_BOXES_LIMIT = 768;

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

/** 驗證本機模型資料夾；回傳 { ok, errors, files }。不寫任何檔案（測試直接呼叫）。 */
export function verifyModelDir(dir, lock, rules = computeFingerprint(), opts = {}) {
  const errors = [];
  const files = [];
  const read = (name) => {
    const p = join(dir, name);
    if (!/^[\w.-]+$/.test(name) || !existsSync(p)) {
      errors.push(`missing file: ${name}`);
      return null;
    }
    const buf = readFileSync(p);
    if (buf.length > MAX_FILE_BYTES) errors.push(`${name} is ${(buf.length / 1048576).toFixed(2)} MiB > 25 MiB`);
    files.push(p);
    return buf;
  };
  const check = (label, buf, want) => {
    if (!buf || !want) return;
    if (buf.length !== want.bytes) errors.push(`${label} size ${buf.length} != lock ${want.bytes}`);
    if (sha256(buf) !== want.sha256) errors.push(`${label} sha256 ${sha256(buf)} != lock ${want.sha256}`);
  };

  const mbuf = read('manifest.json');
  if (!mbuf) return { ok: false, errors, files };
  check('manifest.json', mbuf, lock.manifest);
  let m;
  try {
    m = JSON.parse(mbuf.toString('utf8'));
  } catch {
    errors.push('manifest.json is not JSON');
    return { ok: false, errors, files };
  }
  if (m.format !== 1) errors.push(`manifest.format ${m.format} != 1`);
  if (m.model?.dtype !== 'fp16') errors.push(`manifest.model.dtype ${m.model?.dtype} != fp16`);
  if (m.features !== FEATURES_ID) errors.push(`manifest.features ${m.features} != ${FEATURES_ID}`);
  if (!(m.threshold > 0 && m.threshold < 1)) errors.push(`manifest.threshold ${m.threshold} not in (0, 1)`);
  if (!(Number.isInteger(m.maxBoxes) && m.maxBoxes >= 1 && m.maxBoxes <= MAX_BOXES_LIMIT)) errors.push(`manifest.maxBoxes ${m.maxBoxes} not in [1, ${MAX_BOXES_LIMIT}]`);
  if (!Array.isArray(m.untrainedReasons)) errors.push('manifest.untrainedReasons must be an array');
  if (!opts.unbound && m.rules?.algorithm !== rules.algorithm) errors.push(`manifest.rules.algorithm ${m.rules?.algorithm} != ${rules.algorithm}`);
  if (!opts.unbound && m.rules?.digest !== rules.digest) errors.push(`manifest.rules.digest ${m.rules?.digest} != source ${rules.digest}`);
  if (!opts.unbound && m.rules?.reasonsSha256 !== rules.reasonsSha256) errors.push(`manifest.rules.reasonsSha256 ${m.rules?.reasonsSha256} != source ${rules.reasonsSha256}`);
  if (!opts.unbound && lock.rules?.digest !== rules.digest) errors.push(`lock.rules.digest ${lock.rules?.digest} != source ${rules.digest} (rules changed: update the lock and the model)`);
  if (!opts.unbound && lock.rules?.reasonsSha256 !== rules.reasonsSha256) errors.push(`lock.rules.reasonsSha256 ${lock.rules?.reasonsSha256} != source ${rules.reasonsSha256}`);

  for (const [key, label] of [
    ['model', 'model'],
    ['tokenizer', 'tokenizer'],
  ]) {
    const decl = m[key];
    if (!decl || typeof decl.file !== 'string') {
      errors.push(`manifest.${key}.file missing`);
      continue;
    }
    const buf = read(decl.file);
    if (!buf) continue;
    if (buf.length !== decl.bytes) errors.push(`${label} size ${buf.length} != manifest ${decl.bytes}`);
    if (sha256(buf) !== decl.sha256) errors.push(`${label} sha256 != manifest ${decl.sha256}`);
    check(label, buf, lock[key]);
  }
  return { ok: errors.length === 0, errors, files };
}

/** 和模型一起放進 /semantic/ 的授權檔（來源：apps/web/licenses/Apache-2.0.txt、licenses/semantic/NOTICE.txt） */
export const LICENSE_FILES = ['LICENSE-Apache-2.0.txt', 'NOTICE.txt'];

function main() {
  const out = arg('--out') ?? join(ROOT, 'public', 'semantic');
  const unbound = process.env.VITE_PERF_SEMANTIC_UNBOUND === '1';
  if (unbound && process.env.VITE_PERF_PROBE !== '1') {
    console.error('[fetch-semantic-model] VITE_PERF_SEMANTIC_UNBOUND=1 is only allowed together with VITE_PERF_PROBE=1 (PM 12-16)');
    process.exit(1);
  }
  if (process.env.VITE_SEMANTIC_MODEL !== '1') {
    rmSync(out, { recursive: true, force: true });
    console.log('[fetch-semantic-model] flag off: no semantic model in this build');
    return;
  }
  const dir = process.env.ANON_SEMANTIC_MODEL_DIR;
  if (!dir || !existsSync(dir) || !statSync(dir).isDirectory()) {
    console.error('[fetch-semantic-model] VITE_SEMANTIC_MODEL=1 needs ANON_SEMANTIC_MODEL_DIR (local folder with manifest.json, model, vocab)');
    process.exit(1);
  }
  const lockPath = arg('--lock') ?? (unbound ? process.env.ANON_SEMANTIC_LOCK : undefined) ?? join(ROOT, 'semantic-model.lock.json');
  if (!existsSync(lockPath)) {
    console.error(`[fetch-semantic-model] lock file missing: ${lockPath}`);
    process.exit(1);
  }
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  const r = verifyModelDir(dir, lock, computeFingerprint(), { unbound });
  if (unbound) console.warn('[fetch-semantic-model] UNBOUND probe build: rules fingerprint NOT checked; timing numbers only');
  if (!r.ok) {
    for (const e of r.errors) console.error(`[fetch-semantic-model] ${e}`);
    process.exit(1);
  }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const p of r.files) copyFileSync(p, join(out, basename(p)));
  // Apache-2.0 §4（PM 12-16）：散布衍生模型時附授權全文和修改說明（docs/THIRD-PARTY-NOTICES.md）
  copyFileSync(join(ROOT, 'licenses', 'Apache-2.0.txt'), join(out, 'LICENSE-Apache-2.0.txt'));
  copyFileSync(join(ROOT, 'licenses', 'semantic', 'NOTICE.txt'), join(out, 'NOTICE.txt'));
  console.log(`[fetch-semantic-model] ok: ${[...r.files.map((p) => basename(p)), ...LICENSE_FILES].join(', ')}`);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) main();
