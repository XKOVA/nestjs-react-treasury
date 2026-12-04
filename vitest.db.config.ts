import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: [
      'tests/integration/webhooks-retention.test.ts',
      'tests/integration/database.test.ts',
      'tests/integration/workforce-runtime.test.ts',
      'tests/integration/workforce-pool.test.ts',
    ],
    testTimeout: 20_000,
    hookTimeout: 20_000,
    fileParallelism: false,
  },
});
