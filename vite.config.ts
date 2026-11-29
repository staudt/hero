import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative base so the build works under https://staudt.github.io/hero/ (and any subpath)
  base: './',
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
  },
  worker: {
    format: 'es',
  },
  server: {
    port: 5173,
  },
});
