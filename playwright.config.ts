import { defineConfig, devices } from '@playwright/test';
import { E2E_DATABASE_URL, E2E_PORT } from './e2e/db';

/**
 * TDD 11 -- E2E covers the happy paths end to end in a browser, plus the
 * keyboard-only cell move, which is in the suite rather than on a manual
 * checklist (TDD 13, drag-and-drop accessibility risk).
 *
 * Runs against its own SQLite file (e2e/db.ts), created and seeded by
 * e2e/global-setup.ts, so it never touches the development database.
 */
export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  timeout: 60_000,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? `http://localhost:${E2E_PORT}`,
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
  },
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `npx next dev -p ${E2E_PORT}`,
        url: `http://localhost:${E2E_PORT}/login`,
        // Never adopt a server someone else started: it may point at real data.
        reuseExistingServer: false,
        env: { DATABASE_URL: E2E_DATABASE_URL },
        timeout: 120_000,
      },
});
