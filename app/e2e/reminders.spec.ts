// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** A crowded "To do": a kidding season's weanings as one row, and old ones folded away (ADR 0012). */
import { expect, test } from '@playwright/test';
import { go, setUpGoatFarm } from './helpers';

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toLocaleDateString('sv');

test("a kidding season's weanings are one row, recorded at once; old ones are folded", async ({ page }) => {
  await setUpGoatFarm(page);
  await go(page, 'Animals');
  await page.getByRole('link', { name: 'Register an animal' }).click();
  // Three kids 8 weeks old this week, one long overdue for weaning.
  const kids: [string, string, number][] = [
    ['Kid A', 'FR12345600011', 55],
    ['Kid B', 'FR12345600012', 56],
    ['Kid C', 'FR12345600013', 58],
    ['Old kid', 'FR12345600014', 80],
  ];
  for (const [i, [name, id, age]] of kids.entries()) {
    await page.getByLabel('Official ID (ear tag)').fill(id);
    await page.getByRole('radio', { name: 'Female', exact: true }).check();
    await page.getByLabel('Name').fill(name);
    await page.getByLabel('Date of birth').fill(daysAgo(age));
    const last = i === kids.length - 1;
    await page.getByRole('button', { name: last ? 'Save' : 'Save and register another', exact: true }).click();
    if (!last) await expect(page.getByText(`${name} saved.`)).toBeVisible();
  }

  await go(page, 'Herd', 'La Chèvrerie');
  const row = page.getByText('Wean 3 kids', { exact: true });
  await expect(row).toBeVisible();
  // The earliest is two days late: the row says so.
  await expect(page.getByText(/^Overdue since /).first()).toBeVisible();
  // Overdue by more than two weeks: folded at the bottom.
  const older = page.getByText('Older than 2 weeks (1)');
  await expect(older).toBeVisible();
  await expect(page.getByRole('link', { name: /^Wean Old kid/ })).toBeHidden();
  await older.click();
  await expect(page.getByRole('link', { name: /^Wean Old kid/ })).toBeVisible();

  // "Record for all" opens one weaning for the three; once saved, the row is gone.
  await page.getByRole('link', { name: 'Record: Wean 3 kids' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Weaning');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await go(page, 'Herd', 'La Chèvrerie');
  await expect(page.getByText('Older than 2 weeks (1)')).toBeVisible();
  await expect(row).toHaveCount(0);
});
