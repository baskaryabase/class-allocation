import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// Integration tests run against their own SQLite file (never the one you
// develop against: they empty every table). globalSetup creates its schema.
const env = loadEnv('test', process.cwd(), '');
// connection_limit=1 matches the desktop app. It is what turns "a transaction
// that reads through another client" into a failing test instead of a hang.
const testDatabaseUrl =
  env.TEST_DATABASE_URL || `file:${path.resolve(__dirname, 'prisma/test.db')}?connection_limit=1`;

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(__dirname, '.') },
  },
  test: {
    environment: 'node',
    env: {
      DATABASE_URL: testDatabaseUrl,
      TEST_DATABASE_URL: testDatabaseUrl,
    },
    globalSetup: ['tests/globalSetup.ts'],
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
