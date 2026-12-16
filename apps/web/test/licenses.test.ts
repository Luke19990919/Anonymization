/** 第三方授權文字（PM 12-16；docs/THIRD-PARTY-NOTICES.md）：正式建置一律附上，缺任何一個就讓建置失敗。 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { collectLicenses, missingLicenses, REQUIRED_LICENSE_FILES, SEMANTIC_LICENSE_FILES, viteCoreLicense } from '../scripts/collect-licenses.mjs';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'anon-lic-'));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

// check-dist-cdn 的網域清單（不放寬檢查，改我們自己的文字）
const CDN = /\/\/(?:[a-z0-9-]+\.)*(?:jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|esm\.sh|skypack\.dev|jspm\.io|jspm\.dev|tessdata\.projectnaptha\.com|huggingface\.co|hf\.co|modelscope\.cn|paddle-model-ecology\.bj\.bcebos\.com)\b/i;

describe('collect-licenses', () => {
  it('放好所有必要的授權檔，內容正確，而且沒有會被 check-dist-cdn 擋下的網址', () => {
    const pub = tmp();
    collectLicenses(pub);
    expect(missingLicenses(pub)).toEqual([]);
    const read = (f: string) => readFileSync(join(pub, f), 'utf8');
    expect(read('ocr/LICENSE-Apache-2.0.txt')).toMatch(/Apache License/);
    expect(read('ocr/NOTICE.txt')).toMatch(/PaddleOCR[\s\S]*MODIFIED[\s\S]*ArgMax/);
    expect(read('licenses/onnxruntime-LICENSE.txt')).toMatch(/MIT License[\s\S]*Microsoft Corporation/);
    expect(read('licenses/onnxruntime-ThirdPartyNotices.txt').length).toBeGreaterThan(10_000);
    expect(read('licenses/vite-LICENSE.txt')).toMatch(/MIT License[\s\S]*Vite contributors/);
    expect(read('licenses/vite-LICENSE.txt')).not.toMatch(/bundled dependencies/);
    for (const f of REQUIRED_LICENSE_FILES) expect(CDN.test(read(f)), f).toBe(false);
    const semNotice = readFileSync(new URL('../licenses/semantic/NOTICE.txt', import.meta.url), 'utf8');
    expect(CDN.test(semNotice)).toBe(false);
  });

  it('dist 缺檔就列出來；有 semantic/ 時也要有語意模型的授權檔', () => {
    const d = tmp();
    expect(missingLicenses(d)).toEqual(REQUIRED_LICENSE_FILES);
    collectLicenses(d);
    mkdirSync(join(d, 'semantic'));
    expect(missingLicenses(d)).toEqual(SEMANTIC_LICENSE_FILES);
    for (const f of SEMANTIC_LICENSE_FILES) writeFileSync(join(d, f), 'x');
    expect(missingLicenses(d)).toEqual([]);
  });

  it('Vite 的 LICENSE.md 只取核心那一段', () => {
    expect(viteCoreLicense('# Vite core license\nMIT\n# Licenses of bundled dependencies\nfoo')).toBe('# Vite core license\nMIT\n');
  });
});
