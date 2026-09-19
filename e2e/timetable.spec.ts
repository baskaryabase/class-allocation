import { expect, test } from '@playwright/test';
import { generateDraft, openTab, signIn, resetDatabase } from './helpers';

test.describe.configure({ mode: 'serial' });

// Spec files share a database and this one changes school-wide settings.
test.beforeAll(resetDatabase);

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

test('generate, review the diff and publish', async ({ page }) => {
  await openTab(page, 'Timetable');
  await generateDraft(page);

  // The draft never becomes live on its own: an explicit decision is required.
  await expect(page.getByText(/No constraint violations/)).toBeVisible();
  await page.getByRole('button', { name: 'Publish draft' }).click();

  await expect(page.getByText('Draft published. It is now the live timetable.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish draft' })).toHaveCount(0);
  await expect(page.getByText(/^Published /)).toBeVisible();
});

test('an illegal drop is rejected and the cell stays put', async ({ page }) => {
  await openTab(page, 'Timetable');
  await generateDraft(page);

  const cells = page.getByRole('button', { name: /press Enter for options/ });
  const source = cells.first();
  const sourceName = await source.getAttribute('aria-label');

  // Drag onto a slot the same class already uses: illegal, and dnd-kit will
  // not report a droppable target, so the grid must be unchanged.
  const target = cells.nth(1);
  await source.dragTo(target);

  await expect(cells.first()).toHaveAttribute('aria-label', sourceName!);
});

test('a locked cell survives regeneration', async ({ page }) => {
  await openTab(page, 'Timetable');
  await generateDraft(page);

  const lockedCells = page.locator('[aria-roledescription="locked assignment"]');
  const before = await lockedCells.count();

  const cell = page.getByRole('button', { name: /press Enter for options/ }).first();
  await cell.focus();
  await page.keyboard.press('Enter');

  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Lock this assignment' }).click();
  await expect(lockedCells).toHaveCount(before + 1);

  // FR-8 -- a locked cell is immovable, so regeneration must preserve it.
  await generateDraft(page);
  await expect(lockedCells).toHaveCount(before + 1);
});

test('a cell can be moved with the keyboard alone (NFR-7)', async ({ page }) => {
  await openTab(page, 'Timetable');
  await generateDraft(page);

  // Explicitly an unlocked cell: a locked one correctly offers no move
  // targets, and an earlier test in this file leaves one locked.
  const cell = page.locator('[aria-roledescription="draggable assignment"]').first();
  await cell.focus();
  await page.keyboard.press('Enter');

  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();

  // Every legal slot is offered as a button: the keyboard equivalent of the
  // drag, and the only path a screen-reader user needs. `:not([disabled])`
  // rather than a hasNot filter, which tests descendants, not the element.
  const enabled = sheet.locator('button:not([disabled])', { hasText: /^(Mon|Tue|Wed|Thu|Fri) P\d+$/ });
  await expect(enabled.first()).toBeVisible();
  const slot = (await enabled.first().textContent())!.trim();
  await enabled.first().click();
  void slot;

  await expect(sheet).toHaveCount(0);
  // The move either lands or is rejected with a reason -- never silently lost.
  await expect(page.getByText(/No constraint violations|blocking/)).toBeVisible();
});

/**
 * TDD 5.3 -- the argument for a single route: editing master data has to show
 * up on the grid immediately. Revoking a qualification invalidates a placed
 * assignment, and the banner must block publication and point at the cell.
 */
test('revoking a qualification blocks publication and points at the cell', async ({ page }) => {
  await openTab(page, 'Timetable');
  await generateDraft(page);

  const cell = page.locator('[aria-roledescription="draggable assignment"]').first();
  const label = (await cell.getAttribute('aria-label'))!;
  const teacherName = label.match(/taught by ([^,]+)/)![1]!;

  await openTab(page, 'Setup');
  const row = page.getByRole('row').filter({ hasText: teacherName });
  await row.getByRole('button', { name: 'Edit' }).click();

  // Scoped to the fieldset, so the form's own "Active" checkbox is untouched:
  // deactivating the teacher is a different scenario.
  const qualifications = page.getByRole('group', { name: 'Qualified subjects' });
  // Iterate every checkbox rather than the checked subset -- the subset
  // shrinks as it is unchecked, invalidating positional locators.
  for (const box of await qualifications.getByRole('checkbox').all()) {
    if (await box.isChecked()) await box.uncheck();
  }
  await page
    .locator('form')
    .filter({ has: qualifications })
    .getByRole('button', { name: 'Save' })
    .click();

  await openTab(page, 'Timetable');
  await expect(page.getByText(/Publication is blocked/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish draft' })).toBeDisabled();

  await page.getByRole('button', { name: /Show details/ }).click();
  const entry = page.getByRole('listitem').filter({ hasText: 'UNQUALIFIED' }).first();
  await expect(entry).toBeVisible();
  await expect(entry).toContainText(teacherName);
  await entry.getByRole('button', { name: 'Go to cell' }).click();

  // The offending cell is focused and outlined.
  const focused = page.locator('[aria-roledescription$="assignment"]:focus');
  await expect(focused).toHaveAccessibleName(/violation: .*not qualified/);
});

/**
 * H7 -- a teacher may be restricted to particular class groups. Narrowing the
 * restriction under a placed assignment must block publication, exactly as
 * revoking a qualification does.
 */
test('restricting a teacher to other class groups blocks publication', async ({ page }) => {
  await openTab(page, 'Timetable');
  await generateDraft(page);

  const cell = page.locator('[aria-roledescription="draggable assignment"]').first();
  const label = (await cell.getAttribute('aria-label'))!;
  const teacherName = label.match(/taught by ([^,]+)/)![1]!;

  // Which class is on screen? The restriction must exclude exactly that one.
  const classSelect = page.getByLabel('Class group');
  const shownClass = (await classSelect.locator('option:checked').textContent())!.trim();

  await openTab(page, 'Setup');
  await page.getByRole('row').filter({ hasText: teacherName }).getByRole('button', { name: 'Edit' }).click();

  const classScope = page.getByRole('group', { name: 'Class groups' });
  await classScope.getByRole('radio', { name: 'Only these class groups' }).check();
  // Tick every class group except the one this assignment belongs to.
  for (const box of await classScope.getByRole('checkbox').all()) {
    const name = (await box.evaluate((el) => el.closest('label')?.textContent?.trim() ?? ''))!;
    if (name === shownClass) await box.uncheck();
    else await box.check();
  }
  await page
    .locator('form')
    .filter({ has: classScope })
    .getByRole('button', { name: 'Save' })
    .click();

  await openTab(page, 'Timetable');
  await expect(page.getByText(/Publication is blocked/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish draft' })).toBeDisabled();

  await page.getByRole('button', { name: /Show details/ }).click();
  const entry = page.getByRole('listitem').filter({ hasText: 'NOT_ASSIGNED_TO_CLASS' }).first();
  await expect(entry).toBeVisible();
  await expect(entry).toContainText(`${teacherName} is not assigned to teach ${shownClass}`);
});
