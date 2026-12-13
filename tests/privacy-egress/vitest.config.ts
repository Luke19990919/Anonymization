import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // 規則測試全部是本機靜態分析，不需要網路
    testTimeout: 30_000,
  },
});
