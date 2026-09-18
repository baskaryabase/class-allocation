import { defineConfig, devices } from '@playwright/test';

/**
 * TDD 11 -- E2E covers the happy paths end to end in a browser, plus the
 * keyboard-only cell move, which is in the suite rather than on a manual
 * checklist (TDD 13, drag-and-drop accessibility risk).
 *
 * Expects a database and `npm run seed` to have been run; see README.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  timeout: 60_000,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
  },
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: 'npm run dev',
        url: 'http://localhost:3000/login',
        reuseExistingServer: true,
        timeout: 120_000,
      },
});
