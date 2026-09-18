import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// Integration tests need DATABASE_URL; loading .env here means `npm test`
// picks up a local cluster without every contributor exporting it by hand.
// They skip themselves when it is absent (see tests/integration/helpers.ts).
const env = loadEnv('test', process.cwd(), '');

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(__dirname, '.') },
  },
  test: {
    environment: 'node',
    env: {
      DATABASE_URL: env.TEST_DATABASE_URL ?? env.DATABASE_URL ?? '',
      TEST_DATABASE_URL: env.TEST_DATABASE_URL ?? '',
    },
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    environmentMatchGlobs: [['tests/components/**', 'jsdom']],
    setupFiles: ['tests/setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['lib/domain/**'],
      // A pure re-export barrel; nothing to cover.
      exclude: ['lib/domain/index.ts'],
      thresholds: { lines: 95, branches: 90 },
    },
  },
});
