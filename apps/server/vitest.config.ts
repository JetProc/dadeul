import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    root: './',
    // Unit specs live next to the code; e2e specs boot the whole app. Database-backed e2e specs
    // run only when DATABASE_URL is set (CI's database job, or locally with docker compose).
    include: ['src/**/*.spec.ts', 'test/**/*.e2e-spec.ts'],
    // E2E files share one database and some use fake clocks/purges; run files one at a time so
    // one spec's time travel or cleanup cannot expire another spec's rows.
    fileParallelism: false,
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});
