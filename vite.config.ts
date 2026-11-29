import { defineConfig } from 'vitest/config';

export default defineConfig({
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
