#!/usr/bin/env node
// 禁止提交：媒體、模型權重、截圖、秘密檔與常見 token。
// 零相依，Node 22 直接執行：node .github/scripts/check-forbidden-files.mjs
// 本機執行時也會掃「未追蹤但沒被 .gitignore 排除」的檔案，可當 pre-commit 用。
// 單行豁免：在該行加上 `privacy-scan:allow`（例如文件中的假範例），須在 PR 說明理由。

import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const MAX_FILE_BYTES = 5 * 1024 * 1024;

const MEDIA_EXT = new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v', '.flv', '.wmv']);
const WEIGHT_EXT = new Set([
  '.onnx', '.gguf', '.safetensors', '.pt', '.pth', '.ckpt', '.tflite', '.h5',
  '.mlmodel', '.mlpackage', '.traineddata', '.pb',
]);
const KEY_EXT = new Set(['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.p8']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.heic', '.tif', '.tiff']);
// 只有這些目錄可以放圖片（UI 素材、設計稿、合成資料）。真實截圖一律不得提交。
export const IMAGE_ALLOWED_PREFIXES = [
  'apps/web/public/',
  'apps/web/src/assets/',
  'apps/desktop/src/assets/',
  'apps/desktop/src-tauri/icons/',
  'docs/design/',
  'datasets/synthetic/',
];
const FORBIDDEN_DIRS = ['recordings/', 'models/weights/', 'crash-dumps/', 'screenshots/'];
const SECRET_BASENAMES = new Set(['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', '.netrc', 'credentials.json']);
const TEMPLATE_SUFFIXES = ['.example', '.sample', '.template'];

/** 依路徑判斷是否禁止；回傳原因或 null。 */
export function classifyPath(path) {
  const p = path.replaceAll('\\', '/');
  const name = basename(p);
  const ext = extname(name).toLowerCase();
  const isTemplate = TEMPLATE_SUFFIXES.some((s) => name.endsWith(s));

  for (const d of FORBIDDEN_DIRS) {
    if (p.startsWith(d) || p.includes(`/${d}`)) return `forbidden directory (${d})`;
  }
  if (MEDIA_EXT.has(ext)) return `media file (${ext})`;
  if (WEIGHT_EXT.has(ext)) return `model weights (${ext})`;
  if (KEY_EXT.has(ext)) return `key/certificate material (${ext})`;
  if (SECRET_BASENAMES.has(name)) return `secret file (${name})`;
  if ((name === '.env' || name.startsWith('.env.')) && !isTemplate) return 'environment secrets file (.env*)';
  if ((name === '.dev.vars' || name.startsWith('.dev.vars.')) && !isTemplate) return 'wrangler secrets file (.dev.vars)';
  if (IMAGE_EXT.has(ext) && !IMAGE_ALLOWED_PREFIXES.some((pre) => p.startsWith(pre))) {
    return `image outside allowed asset dirs (${ext}); real screenshots must never be committed`;
  }
  return null;
}

/** 常見 token／金鑰格式。只回報規則名稱與行號，不輸出命中內容。 */
export const TOKEN_PATTERNS = [
  ['private-key-block', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/],
  ['aws-access-key-id', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['github-token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ['github-fine-grained-pat', /\bgithub_pat_[A-Za-z0-9_]{60,}/],
  ['slack-token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['anthropic-api-key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['openai-api-key', /\bsk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{32,}/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['stripe-live-key', /\b[rs]k_live_[0-9a-zA-Z]{24,}/],
  ['npm-token', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['npmrc-auth-token', /_authToken\s*=\s*(?!\$\{)[^\s]+/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['cloudflare-token-assignment', /\b(?:CLOUDFLARE_API_TOKEN|CF_API_TOKEN|TURN_KEY_API_TOKEN|TURN_[A-Z_]*SECRET)\s*[:=]\s*["']?[A-Za-z0-9_-]{30,}/],
  ['generic-secret-assignment', /\b(?:api[_-]?key|secret|access[_-]?token|auth[_-]?token|password)\s*[:=]\s*["'][A-Za-z0-9_\-/+=]{24,}["']/i],
];
const ALLOW_MARK = 'privacy-scan:allow';

/** 掃描文字內容；回傳 [{ rule, line }]。 */
export function scanContent(text) {
  const hits = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    if (line.includes(ALLOW_MARK)) return;
    for (const [rule, re] of TOKEN_PATTERNS) {
      if (re.test(line)) hits.push({ rule, line: i + 1 });
    }
  });
  return hits;
}

function looksBinary(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

export function listRepoFiles(root) {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return [...new Set(out.split('\0').filter(Boolean))];
}

// 建置產物不掃描：Rust 的 target/、JS 的 node_modules/ 與 dist/（正常情況下 .gitignore 已排除，這裡再保險一次）
export const SKIP_PREFIXES = ['target/', 'node_modules/', 'dist/'];
export function isSkipped(path) {
  const p = path.replaceAll('\\', '/');
  return SKIP_PREFIXES.some((pre) => p.startsWith(pre) || p.includes(`/${pre}`));
}

export function scanRepo(root, files = listRepoFiles(root)) {
  const findings = [];
  for (const rel of files) {
    if (isSkipped(rel)) continue;
    const reason = classifyPath(rel);
    if (reason) findings.push({ file: rel, reason });
    let st;
    try {
      st = statSync(join(root, rel));
    } catch {
      continue; // 已刪除但尚未 stage
    }
    if (!st.isFile()) continue;
    if (st.size > MAX_FILE_BYTES) {
      findings.push({ file: rel, reason: `file larger than ${MAX_FILE_BYTES / 1024 / 1024} MiB` });
      continue;
    }
    const buf = readFileSync(join(root, rel));
    if (looksBinary(buf)) continue;
    for (const hit of scanContent(buf.toString('utf8'))) {
      findings.push({ file: `${rel}:${hit.line}`, reason: `possible secret (${hit.rule})` });
    }
  }
  return findings;
}

function main() {
  const root = process.argv[2] ?? process.cwd();
  const files = listRepoFiles(root);
  const findings = scanRepo(root, files);
  if (findings.length === 0) {
    console.log(`forbidden-files: OK (${files.length} files scanned)`);
    return;
  }
  console.error(`forbidden-files: ${findings.length} problem(s) found:`);
  for (const f of findings) {
    console.error(`  ${f.file}: ${f.reason}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::error file=${f.file.split(':')[0]}::${f.reason}`);
  }
  console.error('\nMedia, screenshots, model weights and secrets must never be committed (docs/architecture §10, §12).');
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
