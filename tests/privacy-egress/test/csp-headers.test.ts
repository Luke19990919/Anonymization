/**
 * Cloudflare Pages 回應標頭檢查（apps/web/public/_headers）。建議值見 docs/security/threat-model.md §6。
 * 檔案還不存在時標成 skipped。
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './helpers.ts';

const HEADERS = join(REPO_ROOT, 'apps/web/public/_headers');

/** 解析 _headers，回傳 `/*` 區塊的標頭（小寫 key）。 */
export function parseHeaders(text: string, route = '/*'): Map<string, string> {
  const out = new Map<string, string>();
  let inRoute = false;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (!/^\s/.test(raw)) { inRoute = raw.trim() === route; continue; }
    if (!inRoute) continue;
    const i = raw.indexOf(':');
    if (i > 0) out.set(raw.slice(0, i).trim().toLowerCase(), raw.slice(i + 1).trim());
  }
  return out;
}

export function parseCsp(csp: string): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const part of csp.split(';')) {
    const [name, ...vals] = part.trim().split(/\s+/);
    if (name) m.set(name.toLowerCase(), vals);
  }
  return m;
}

const present = existsSync(HEADERS);
const headers = present ? parseHeaders(readFileSync(HEADERS, 'utf8')) : new Map<string, string>();
const csp = parseCsp(headers.get('content-security-policy') ?? '');
const src = (d: string) => csp.get(d) ?? csp.get('default-src') ?? [];

describe.skipIf(!present)('apps/web/public/_headers', () => {
  it('has a Content-Security-Policy for /*', () => expect(headers.has('content-security-policy')).toBe(true));
  it("default-src is 'self' or 'none'", () => expect(["'self'", "'none'"]).toContain(csp.get('default-src')?.[0]));
  it('script-src allows no inline / eval / wildcard / data: scripts', () => {
    const s = src('script-src');
    for (const bad of ["'unsafe-inline'", "'unsafe-eval'", '*', 'data:', 'blob:', 'http:', 'https:']) expect(s).not.toContain(bad);
  });
  it("script-src is exactly 'self' (+ 'wasm-unsafe-eval'): no CDN or other external script source (ADR-002 §2)", () => {
    expect(src('script-src').filter((v) => !["'self'", "'wasm-unsafe-eval'"].includes(v))).toEqual([]);
  });
  it("worker-src allows only 'self' and blob: (OCR workers are self-hosted)", () => {
    expect(src('worker-src').filter((v) => !["'self'", 'blob:'].includes(v))).toEqual([]);
  });
  it('connect-src has no wildcard host such as *.workers.dev (ADR-002 §5)', () => {
    expect(src('connect-src').filter((v) => v.includes('*'))).toEqual([]);
  });
  it("object-src 'none'", () => expect(csp.get('object-src')).toEqual(["'none'"]));
  it("base-uri 'none' or 'self'", () => expect(["'none'", "'self'"]).toContain(csp.get('base-uri')?.[0]));
  it("frame-ancestors 'none' (no clickjacking of the share button)", () => expect(csp.get('frame-ancestors')).toEqual(["'none'"]));
  it('connect-src has no wildcard and no plaintext http/ws', () => {
    const c = src('connect-src');
    for (const bad of ['*', 'http:', 'ws:', 'https:', 'wss:']) expect(c).not.toContain(bad);
  });
  it('Referrer-Policy: no-referrer (room links must not leak via Referer)', () => expect(headers.get('referrer-policy')).toBe('no-referrer'));
  it('X-Content-Type-Options: nosniff', () => expect(headers.get('x-content-type-options')).toBe('nosniff'));
  it('Cross-Origin-Opener-Policy: same-origin', () => expect(headers.get('cross-origin-opener-policy')).toBe('same-origin'));
  it('Permissions-Policy limits display-capture to self and disables mic/camera', () => {
    const pp = headers.get('permissions-policy') ?? '';
    expect(pp).toMatch(/display-capture=\(self\)/);
    expect(pp).toMatch(/microphone=\(\)/);
    expect(pp).toMatch(/camera=\(\)/);
  });
});

const WEB = join(REPO_ROOT, 'apps/web');
const htmlFiles = existsSync(WEB)
  ? readdirSync(WEB, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.html') && !/(?:^|\/)(?:node_modules|dist)\//.test(f))
  : [];

describe.skipIf(htmlFiles.length === 0)('apps/web HTML entry points', () => {
  it.each(htmlFiles)('%s loads no external scripts or stylesheets', (f) => {
    const html = readFileSync(join(WEB, f), 'utf8');
    const external = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*["']?((?:https?:)?\/\/[^"'\s>]+)/gi)].map((m) => m[1]);
    expect(external).toEqual([]);
  });
});
