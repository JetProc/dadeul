import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    root: './',
    // Unit specs live next to the code; e2e specs boot the whole app (no database needed yet).
    include: ['src/**/*.spec.ts', 'test/**/*.e2e-spec.ts'],
  },
});
