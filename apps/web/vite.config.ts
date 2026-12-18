import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const here = import.meta.dirname;

/** 依 VITE_SIGNALING_URL 把固定的信令網域加進 dist/_headers 的 connect-src（ADR-002 §5）。 */
export function signalingOrigins(url: string | undefined): string[] {
  if (!url) return [];
  const u = new URL(url);
  if (u.hostname.includes('*')) throw new Error('VITE_SIGNALING_URL must not contain a wildcard');
  // 本機測試建置允許明文 ws://（僅限 loopback）；正式建置必須是 wss://
  const loopback = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
  if (u.protocol === 'ws:' && loopback) return [`http://${u.host}`, `ws://${u.host}`];
  if (u.protocol !== 'wss:') throw new Error(`VITE_SIGNALING_URL must use wss:// in production builds, got ${u.protocol}`);
  return [`https://${u.host}`, `wss://${u.host}`];
}

function cspConnectSrc(signalingUrl: string | undefined): Plugin {
  let outDir = 'dist';
  return {
    name: 'csp-connect-src',
    apply: 'build',
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    closeBundle() {
      const origins = signalingOrigins(signalingUrl);
      if (origins.length === 0) {
        this.warn('VITE_SIGNALING_URL is not set: CSP connect-src stays same-origin only; signaling will not work unless it is served from the same origin.');
        return;
      }
      const file = resolve(outDir, '_headers');
      const text = readFileSync(file, 'utf8');
      const next = text.replace(/connect-src 'self'/, `connect-src 'self' ${origins.join(' ')}`);
      if (next === text) throw new Error("_headers: could not find \"connect-src 'self'\"");
      writeFileSync(file, next);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, here, 'VITE_');
  return {
    resolve: {
      alias: { '@anon/privacy-core': resolve(here, '../../packages/privacy-core/src/index.ts') },
    },
    plugins: [cspConnectSrc(env.VITE_SIGNALING_URL)],
    build: {
      outDir: 'dist',
      target: 'es2022',
      sourcemap: false,
      rollupOptions: {
        input: {
          sender: resolve(here, 'index.html'),
          host: resolve(here, 'host.html'),
          // 舊連結頁（靜態，不載入 JS；ui-spec §4A.8）
          legacy: resolve(here, 'view.html'),
        },
      },
    },
    worker: { format: 'es' },
    test: { environment: 'node', include: ['test/**/*.test.ts'] },
  };
});
