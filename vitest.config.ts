import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Scheduling tests run the real solver (some twice, through the API at default effort);
    // a loaded CI runner can be many times slower than a dev machine, so allow generous headroom.
    testTimeout: 30_000,
  },
});
