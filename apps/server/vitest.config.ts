import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    root: './',
    // Unit specs live next to the code; e2e specs boot the whole app. Database-backed e2e specs
    // run only when DATABASE_URL is set (CI's database job, or locally with docker compose).
    include: ['src/**/*.spec.ts', 'test/**/*.e2e-spec.ts'],
  },
});
