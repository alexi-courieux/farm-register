// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** One tab at a time on the register (storage-lock.ts, ADR 0011): two tabs never both write. */
import { expect, test } from '@playwright/test';
import { go, openAnimal, registerGoat, setUpGoatFarm } from './helpers';

test('a second tab takes the register over, and the first one stops', async ({ page, context }) => {
  await setUpGoatFarm(page);
  await go(page, 'Animals');
  await page.getByRole('link', { name: 'Register an animal' }).click();
  await registerGoat(page, 'Blanchette', 'FR12345600001', 'Female', false);

  const second = await context.newPage();
  await second.goto('/');
  await expect(second.getByRole('heading', { name: 'Farm Register is open in another tab' })).toBeVisible();
  await second.getByRole('button', { name: 'Use it here' }).click();

  // The first tab stops; the second loads the register with what the first recorded.
  await expect(page.getByRole('heading', { name: 'Farm Register is now open in another tab' })).toBeVisible();
  await expect(second.getByRole('heading', { level: 1, name: 'La Chèvrerie' })).toBeVisible();
  await openAnimal(second, 'Blanchette');

  // Recorded in the second tab, then taken back by the first: nothing is lost either way.
  await go(second, 'Animals');
  await second.getByRole('link', { name: 'Register an animal' }).click();
  await registerGoat(second, 'Noisette', 'FR12345600002', 'Female', false);
  await page.getByRole('button', { name: 'Use it here' }).click();
  await expect(second.getByRole('heading', { name: 'Farm Register is now open in another tab' })).toBeVisible();
  await expect(page.getByRole('banner')).toBeVisible();
  await openAnimal(page, 'Noisette');
  await openAnimal(page, 'Blanchette');
});

test('closing the tab that has the register hands it to the other one', async ({ page, context }) => {
  await setUpGoatFarm(page);
  const second = await context.newPage();
  await second.goto('/');
  await expect(second.getByRole('heading', { name: 'Farm Register is open in another tab' })).toBeVisible();
  await page.close();
  await expect(second.getByRole('heading', { level: 1, name: 'La Chèvrerie' })).toBeVisible();
});
