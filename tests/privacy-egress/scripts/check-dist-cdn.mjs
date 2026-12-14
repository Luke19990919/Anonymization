#!/usr/bin/env node
/**
 * W7 建置產物檢查：正式 dist 裡不可出現公開 CDN／模型託管網址（ADR-002 §2、ADR-013）。
 * 原始碼規則（src/web-egress.ts 的 ocr-self-hosted）擋得到我們自己寫的字串，
 * 這支檢查擋第三方套件打包進來的預設網址。逐檔掃 bytes（含 .wasm、.map），只報檔名、網域與次數。
 *
 *   node tests/privacy-egress/scripts/check-dist-cdn.mjs apps/web/dist
 *
 * 網域清單和 src/web-egress.ts 的 CDN_URL 一致（test/dist-cdn.test.ts 會確認兩邊同步）。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const CDN_HOSTS = [
  'jsdelivr.net', 'unpkg.com', 'cdnjs.cloudflare.com', 'esm.sh', 'skypack.dev', 'jspm.io', 'jspm.dev',
  'tessdata.projectnaptha.com', 'huggingface.co', 'hf.co', 'modelscope.cn', 'paddle-model-ecology.bj.bcebos.com',
];
const esc = (h) => h.replace(/[.]/g, '\\.');
const HOST_RE = new RegExp(`//(?:[a-z0-9-]+\\.)*(${CDN_HOSTS.map(esc).join('|')})\\b`, 'gi');

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* files(p);
    else yield p;
  }
}

/** 回傳 [{ file, host, count }]。 */
export function scanDist(dir) {
  const hits = [];
  for (const f of files(dir)) {
    const text = readFileSync(f).toString('latin1');
    const counts = new Map();
    for (const m of text.matchAll(HOST_RE)) {
      const host = m[1].toLowerCase();
      counts.set(host, (counts.get(host) ?? 0) + 1);
    }
    for (const [host, count] of counts) hits.push({ file: relative(dir, f), host, count });
  }
  return hits;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dirs = process.argv.slice(2);
  if (dirs.length === 0) {
    console.error('usage: check-dist-cdn.mjs <dist-dir> [...]');
    process.exit(2);
  }
  let bad = 0;
  let scanned = 0;
  for (const d of dirs) {
    if (!statSync(d, { throwIfNoEntry: false })?.isDirectory()) {
      console.error(`::error::${d} does not exist (build first)`);
      process.exit(2);
    }
    scanned += [...files(d)].length;
    for (const h of scanDist(d)) {
      bad++;
      console.error(`::error file=${join(d, h.file)}::CDN/model-hosting URL in build output: ${h.host} ×${h.count} (ADR-002 §2)`);
    }
  }
  if (bad) process.exit(1);
  console.log(`check-dist-cdn: OK (${scanned} files, no CDN/model-hosting URLs)`);
}
