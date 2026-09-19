import { expect, test } from '@playwright/test';
import { generateDraft, openTab, signIn, resetDatabase } from './helpers';

test.describe.configure({ mode: 'serial' });

// Spec files share a database and this one changes school-wide settings.
test.beforeAll(resetDatabase);

/** A Monday, so it falls inside a 5-day grid. */
const MONDAY = '2026-09-21';

test('record an absence and assign cover', async ({ page }) => {
  await signIn(page);

  // Cover applies to the published timetable, so make sure one exists.
  await openTab(page, 'Timetable');
  if (!(await page.getByRole('button', { name: 'Publish draft' }).isVisible())) {
    await generateDraft(page);
  }
  await page.getByRole('button', { name: 'Publish draft' }).click();
  await expect(page.getByText('Draft published. It is now the live timetable.')).toBeVisible();

  await openTab(page, 'Substitutes');
  await expect(page.getByRole('heading', { name: 'Record an absence' })).toBeVisible();
  // Exact, because the timetable tab also has an "Effective date" field.
  await page.getByLabel('Date', { exact: true }).fill(MONDAY);

  // Not every teacher is scheduled on a given day -- part-timers have whole
  // days off. Record absences until one of them actually needs cover, which
  // is also the app's own "nothing to cover" path exercised along the way.
  const teacher = page.getByLabel('Teacher');
  const options = await teacher.locator('option').all();
  const firstAssign = page.getByRole('button', { name: 'Assign' }).first();

  for (const option of options.slice(0, 6)) {
    await teacher.selectOption((await option.getAttribute('value'))!);
    await page.getByRole('button', { name: 'Record absence' }).click();
    await expect(page.getByText('Absence recorded.')).toBeVisible();
    if (await firstAssign.isVisible()) break;
  }

  // Each affected period expands into ranked candidates.
  await expect(firstAssign).toBeVisible();
  await firstAssign.click();
  await expect(page.getByText(/assigned to cover/)).toBeVisible();
  await expect(page.getByText(/Covered by /).first()).toBeVisible();

  // FR-27 -- the cover shows on the timetable for that date, as an overlay.
  await openTab(page, 'Timetable');
  await expect(page.getByLabel('Effective date')).toBeVisible();
  await page.getByLabel('Effective date').fill(MONDAY);
  await expect(page.getByText(/Showing the effective timetable for/)).toBeVisible();
});

test('first-run guidance appears only while master data is missing', async ({ page }) => {
  await signIn(page);
  await openTab(page, 'Setup');
  // The seeded school is complete, so the guided sequence must be absent.
  await expect(page.getByText('First run')).toHaveCount(0);
  await expect(page.getByRole('table').first()).toBeVisible();
});
