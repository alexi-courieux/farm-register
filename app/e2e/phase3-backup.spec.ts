// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Roadmap Phase 3: the full event log and its attachments leave the device in one file, and come back. */
import { expect, test } from '@playwright/test';
import { go, openAnimal, registerGoat, setUpGoatFarm } from './helpers';

test('phase 3: back up the register and restore it on another device', async ({ page, browser }) => {
  test.setTimeout(60_000);
  await setUpGoatFarm(page);
  await page.getByRole('link', { name: 'Register an animal' }).click();
  await registerGoat(page, 'Blanchette', 'FR12345600123', 'Female', false);
  await page.getByRole('link', { name: 'Treatment' }).click();
  await page.getByLabel('Product').fill('Oxytetracycline');
  await page.getByLabel('Photos and documents').setInputFiles({ name: 'prescription.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('fake jpeg') });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Open prescription.jpg' })).toBeVisible();

  await go(page, 'Settings');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download a full backup' }).click();
  const file = await (await download).path();
  expect((await download).suggestedFilename()).toMatch(/^la-chevrerie-backup-\d{4}-\d{2}-\d{2}\.zip$/);

  // Another phone: a fresh browser profile, restored from the file.
  const other = await (await browser.newContext()).newPage();
  await other.goto('/');
  await other.getByLabel('Choose a backup file (.zip)').setInputFiles(file);
  await expect(other.getByRole('heading', { level: 1, name: 'La Chèvrerie' })).toBeVisible();
  await openAnimal(other, 'Blanchette');
  await expect(other.getByText('Oxytetracycline')).toBeVisible();
  await expect(other.getByRole('link', { name: 'Open prescription.jpg' })).toBeVisible();

  // Importing it again on the first phone adds nothing.
  await page.getByLabel('Choose a backup file (.zip)').setInputFiles(file);
  await expect(page.getByText('Backup imported: 0 new entries, 3 already here, 0 files.')).toBeVisible();
});
