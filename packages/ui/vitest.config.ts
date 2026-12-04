import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: import.meta.dirname,
  // The browser tests start Vite servers that rewrite node_modules/.vite; a shared cache then
  // breaks the jest-dom matchers in the next vitest run.
  cacheDir: 'node_modules/.vitest-cache',
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
