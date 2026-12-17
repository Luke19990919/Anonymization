import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      // Workers runtime 的模組在 Node 裡不存在：Room 的測試用假的 DO 環境（test/fakes/do.ts），不加 vitest-pool-workers（PM 12-17）
      'cloudflare:workers': here('./test/fakes/cloudflare-workers.ts'),
      // 和 wrangler.toml 的 [alias] 相同：直接用原始碼
      '@anon/privacy-core/session': here('../../packages/privacy-core/src/session/index.ts'),
    },
  },
});
