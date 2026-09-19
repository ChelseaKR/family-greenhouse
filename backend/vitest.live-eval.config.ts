import { defineConfig } from 'vitest/config';
import { resolve } from 'path';

// The live eval's runner config. It is deliberately NOT the default config:
//
//   - `include` matches only tests/eval-live/**/*.live.ts, which the default
//     config's `tests/**/*.{test,spec}.ts` never matches, so `npm test`, the
//     coverage run and CI cannot start a live run by accident.
//   - `retry: 0`. The default config retries a failed test once to absorb
//     flake; here a retry would be a second spend the cap did not count.
//   - one file, one worker, no parallelism across files.
process.env.TZ ??= 'UTC';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/eval-live/**/*.live.ts'],
    pool: 'threads',
    fileParallelism: false,
    retry: 0,
    testTimeout: 3 * 60 * 60 * 1000,
    hookTimeout: 60_000,
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, './src'),
    },
  },
});
