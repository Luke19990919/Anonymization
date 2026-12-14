// W7 建置產物檢查的單元測試（scripts/check-dist-cdn.mjs）。實際 dist 由 CI build 之後執行。
import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// @ts-expect-error -- 純 JS 腳本，沒有型別宣告
import { CDN_HOSTS, scanDist } from '../scripts/check-dist-cdn.mjs';
import { CDN_URL } from '../src/web-egress.ts';

function fakeDist(files: Record<string, string | Buffer>): string {
  const d = mkdtempSync(join(tmpdir(), 'dist-cdn-'));
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(d, name, '..'), { recursive: true });
    writeFileSync(join(d, name), body);
  }
  return d;
}

describe('check-dist-cdn', () => {
  it('flags CDN and model-hosting URLs in js, map and wasm files', () => {
    const d = fakeDist({
      'assets/ort.js': 'const p="https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";',
      'assets/x.js.map': '{"sources":["//unpkg.com/x"]}',
      'assets/ort.wasm': Buffer.concat([Buffer.from([0, 97, 115, 109]), Buffer.from('https://huggingface.co/m')]),
    });
    const hits = (scanDist(d) as { file: string; host: string }[]).map((h) => `${h.file}:${h.host}`).sort();
    expect(hits).toEqual(['assets/ort.js:jsdelivr.net', 'assets/ort.wasm:huggingface.co', 'assets/x.js.map:unpkg.com']);
  });

  it('accepts same-origin paths and unrelated hosts', () => {
    const d = fakeDist({ 'index.html': '<script src="/assets/a.js"></script>', 'assets/a.js': 'fetch("/ocr/ppocr/det.onnx"); "https://example.com/"' });
    expect(scanDist(d)).toEqual([]);
  });

  it('host list matches the source rule (W7 CDN_URL)', () => {
    for (const h of CDN_HOSTS as string[]) expect(CDN_URL.test(`https://${h}/x`), h).toBe(true);
  });
});
