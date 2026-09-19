import { expect, test } from '@playwright/test';
import { openTab, signIn, resetDatabase } from './helpers';

test.describe.configure({ mode: 'serial' });

// Spec files share a database and this one changes school-wide settings.
test.beforeAll(resetDatabase);

/** A Saturday, outside the 5-day weekly grid. */
const SATURDAY = '2026-10-10';

test('mark a period non-teaching and the solver leaves it empty', async ({ page }) => {
  await signIn(page);
  await openTab(page, 'Setup');

  // Period 5 becomes lunch.
  const teaching = page.getByRole('checkbox', { name: 'Period 5 is a teaching period' });
  await expect(teaching).toBeChecked();
  await teaching.uncheck();
  await page.getByRole('button', { name: 'Save grid shape' }).click();
  await expect(page.getByText('Grid shape saved.')).toBeVisible();
  await expect(page.getByText(/teaching periods per week per class group/)).toContainText('35');

  await openTab(page, 'Timetable');
  await page.getByRole('button', { name: /Generate draft|Regenerate draft/ }).click();
  await expect(page.getByRole('button', { name: 'Publish draft' })).toBeVisible({ timeout: 30_000 });

  // The break is one spanning row, and nothing is placed in it.
  const breakRow = page.getByRole('row').filter({ hasText: 'no teaching scheduled' });
  await expect(breakRow).toHaveCount(1);
  await expect(breakRow.getByRole('button')).toHaveCount(0);
});

test('create a special day, generate it and publish it', async ({ page }) => {
  await signIn(page);
  await openTab(page, 'Special days');

  await page.getByRole('button', { name: 'Add a day' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();

  await sheet.getByLabel('Date').fill(SATURDAY);
  await sheet.getByLabel('Label (optional)').fill('Exam revision Saturday');
  // Period 3 of 4 is a break.
  await sheet.getByRole('checkbox', { name: 'Period 3 is a teaching period' }).uncheck();
  await expect(sheet.getByRole('group', { name: /Periods \(/ })).toContainText('3 teaching');

  const classes = sheet.getByRole('group', { name: 'Class groups attending' });
  await classes.getByRole('checkbox', { name: 'Grade 9-A' }).check();
  await classes.getByRole('checkbox', { name: 'Grade 9-B' }).check();

  const staff = sheet.getByRole('group', { name: 'Teachers coming in' });
  await staff.getByRole('button', { name: 'Select all' }).click();

  await sheet.getByRole('button', { name: 'Add special day' }).click();
  await expect(page.getByText('Special day added.')).toBeVisible();

  // The plan is derived and shown before anything is generated.
  await expect(page.getByText('What will be taught')).toBeVisible();
  await expect(page.getByText(/short this week|fill the day/).first()).toBeVisible();

  await page.getByRole('button', { name: /^(Generate|Regenerate)$/ }).click();
  await expect(page.getByText('Draft generated for this day.')).toBeVisible({ timeout: 30_000 });

  // A dated column, its break row, and no weekday headings.
  await expect(page.getByRole('columnheader', { name: new RegExp(SATURDAY) })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'no teaching scheduled' })).toHaveCount(1);
  await expect(page.getByRole('columnheader', { name: 'Monday' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Special day published.')).toBeVisible();
  await expect(page.getByText('published').first()).toBeVisible();
});

test('the special day does not disturb the weekly timetable', async ({ page }) => {
  await signIn(page);
  await openTab(page, 'Timetable');

  // Still the weekly five-day grid, with its own published/draft state.
  await expect(page.getByRole('columnheader', { name: 'Monday' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Friday' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: new RegExp(SATURDAY) })).toHaveCount(0);
});
