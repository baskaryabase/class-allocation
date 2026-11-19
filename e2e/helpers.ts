import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, type Page } from '@playwright/test';
import { E2E_DATABASE_URL } from './db';

const run = promisify(execFile);

/**
 * Reseeds the database. Spec files share one database and several of them
 * change school-wide settings -- the grid shape, a teacher's qualifications --
 * so without this the order files happen to run in decides whether they pass.
 */
export async function resetDatabase() {
  await run('npm', ['run', 'seed'], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL },
  });
}

export const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'admin@school.test';
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'allocate';

export async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(ADMIN_EMAIL);
  await page.getByLabel('Password').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();
}

export async function openTab(page: Page, name: 'Setup' | 'Timetable' | 'Substitutes') {
  const button = page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name });
  await button.click();
  // Tab state lives in the URL, so the switch is a router.replace: wait for it
  // to land before interacting, or the next locator races the old tab.
  await expect(button).toHaveAttribute('aria-current', 'page');
}

/**
 * Generates a draft and waits for its assignments to reach the client.
 *
 * Regeneration replaces every assignment id, so waiting only for the Publish
 * button is not enough when a draft already existed -- the button is already
 * on screen, and any id read before the swap lands is stale. The grid
 * publishes its version id for exactly this.
 */
export async function generateDraft(page: Page) {
  const grid = page.locator('[data-version-id]');
  const previous = (await grid.count()) > 0 ? await grid.getAttribute('data-version-id') : null;

  await page.getByRole('button', { name: /Generate draft|Regenerate draft/ }).click();
  await expect(page.getByRole('button', { name: 'Publish draft' })).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(async () => grid.getAttribute('data-version-id'), { timeout: 30_000 })
    .not.toBe(previous);
}
