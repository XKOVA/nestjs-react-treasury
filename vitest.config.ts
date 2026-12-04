import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    server: { deps: { inline: ['@xkova/browser'] } },
    include: ['tests/unit/**/*.test.ts', 'tests/integration/api.test.ts'],
    testTimeout: 10_000,
  },
});
