// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** A form that was started asks before it is left; one that was saved, or never touched, does not. */
import { expect, test } from '@playwright/test';
import { go, registerGoat, setUpGoatFarm } from './helpers';

test('leaving a started form asks first', async ({ page }) => {
  await setUpGoatFarm(page);
  await page.getByRole('link', { name: 'Register an animal' }).click();

  // Nothing typed yet: leaving is free.
  await go(page, 'Animals');
  await page.getByRole('link', { name: 'Register an animal' }).click();

  // Started: a tap on a tab asks.
  await page.getByLabel('Name').fill('Blanchette');
  await go(page, 'Herd', 'La Chèvrerie', false).catch(() => undefined);
  const dialog = page.getByRole('dialog', { name: 'Leave without saving?' });
  await expect(dialog).toBeVisible();

  // Cancel stays, with what was typed.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel('Name')).toHaveValue('Blanchette');

  // Leaving goes on.
  await page.getByRole('navigation').getByRole('link', { name: 'Animals', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('dialog', { name: 'Leave without saving?' }).getByRole('button', { name: 'Leave without saving' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Animals' })).toBeVisible();
});

test('saving a form leaves without asking', async ({ page }) => {
  await setUpGoatFarm(page);
  await page.getByRole('link', { name: 'Register an animal' }).click();
  await registerGoat(page, 'Blanchette', 'FR12345600123', 'Female', false);
  await expect(page.getByRole('heading', { level: 1, name: 'Blanchette' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
