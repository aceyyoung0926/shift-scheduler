import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Scheduling tests run the real solver (some twice, through the API at default effort);
    // a loaded CI runner can be many times slower than a dev machine, so allow generous headroom (no test asserts wall-clock time; the solver stops on iteration/patience, the time limit is only a production guard).
    testTimeout: 120_000,
  },
});
