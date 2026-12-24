import { fileURLToPath, URL } from 'node:url';

import { defineConfig } from 'vitest/config';

/** Разбор описаний идёт через DOMParser, поэтому среда — happy-dom. */
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'happy-dom',
  },
});
