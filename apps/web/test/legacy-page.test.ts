/**
 * 舊連結頁 view.html（B2；ui-spec §4A.8「舊連結頁」、§5.15）：純靜態，不載入 JS、不讀網址、不發對外請求；
 * 文字和 src/copy 的 legacy.*、title.legacy 一致（copy-export 改了文案時，這個測試會提醒同步 view.html）。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '..');
const html = readFileSync(resolve(ROOT, 'view.html'), 'utf8');
const copy = (lang: string) => JSON.parse(readFileSync(resolve(ROOT, `src/copy/${lang}.json`), 'utf8')) as Record<string, string>;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

describe('legacy page view.html', () => {
  it('is static: no script, no inline handlers, no data-copy (nothing fills it), no absolute URLs', () => {
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/data-copy/);
    expect(html).not.toMatch(/(?:https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}/i);
    expect(html).not.toMatch(/<(?:iframe|img|form|object|embed)\b/i);
  });
  it('has the Chinese and English legacy copy, Chinese first, English in lang="en"', () => {
    const zh = copy('zh-TW');
    const en = copy('en');
    expect(html).toContain(`<title>${esc(zh['title.legacy']!)}</title>`);
    const keys = ['legacy.title', 'legacy.body', 'legacy.action', 'legacy.safe', 'legacy.host', 'legacy.host.link'];
    const enBlock = html.indexOf('lang="en"');
    expect(enBlock).toBeGreaterThan(0);
    for (const k of keys) {
      const z = html.indexOf(esc(zh[k]!));
      const e = html.indexOf(esc(en[k]!), enBlock);
      expect(z, `zh ${k}`).toBeGreaterThan(0);
      expect(z, `zh ${k} before en`).toBeLessThan(enBlock);
      expect(e, `en ${k}`).toBeGreaterThan(enBlock);
    }
  });
  it('one h1 (the Chinese title); the English title is an h2 in the lang="en" block; same masthead shield as E0', () => {
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    const enBlock = html.indexOf('lang="en"');
    expect(html.indexOf('<h1')).toBeLessThan(enBlock);
    expect(html.indexOf('<h2 class="screen__title">')).toBeGreaterThan(enBlock);
    expect(html).toMatch(/<symbol id="i-shield"/);
    expect(html).toMatch(/class="topbar__brand">\s*<svg class="icon" aria-hidden="true"><use href="#i-shield" \/><\/svg>/);
  });
  it('links the facilitator to /host (same origin), twice (zh + en)', () => {
    expect([...html.matchAll(/<a\b[^>]*href="([^"]*)"/g)].map((m) => m[1])).toEqual(['/host', '/host']);
  });
});
