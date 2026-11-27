// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Removing a farm that is only on this device: a clear warning, the farm name to confirm, then a fresh start. */
import { expect, test } from '@playwright/test';
import { go, registerGoat, setUpGoatFarm } from './helpers';

test('remove a local-only farm from the device', async ({ page }) => {
  await setUpGoatFarm(page);
  await page.getByRole('link', { name: 'Register an animal' }).click();
  await registerGoat(page, 'Blanchette', 'FR12345600123', 'Female', false);

  await go(page, 'Settings');
  await page.getByRole('button', { name: 'Remove La Chèvrerie from this device' }).click();
  await expect(page.getByText('This farm is only on this device. Everything will be lost.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download a full backup' }).last()).toBeVisible();

  const remove = page.getByRole('button', { name: 'Delete everything for good' });
  await expect(remove).toBeDisabled();
  await page.getByLabel('To confirm, type the farm name: La Chèvrerie').fill('La Chèvre');
  await expect(remove).toBeDisabled();
  await page.getByLabel('To confirm, type the farm name: La Chèvrerie').fill('  la chevrerie ');
  await remove.click();

  // Back to the first screen, and the farm doesn't come back after a reload.
  await expect(page.getByRole('heading', { level: 1, name: 'Set up your farm' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Set up your farm' })).toBeVisible();
});
