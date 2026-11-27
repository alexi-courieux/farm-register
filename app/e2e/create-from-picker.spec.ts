// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * A contact or a group that doesn't exist yet is created from the event form ("New"
 * beside the picker): what was already filled in stays, and the new one is picked.
 */
import { expect, test } from '@playwright/test';
import { go, openAnimal, registerGoat, setUpGoatFarm } from './helpers';

test('create a missing contact and group from the event form', async ({ page }) => {
  await setUpGoatFarm(page);
  await go(page, 'Animals');
  await page.getByRole('link', { name: 'Register an animal' }).click();
  await registerGoat(page, 'Noisette', 'FR 123456 00001', 'Female', false);
  await expect(page.getByRole('heading', { level: 1, name: 'Noisette' })).toBeVisible();

  await test.step('a new buyer, picked in the sale', async () => {
    await openAnimal(page, 'Noisette');
    await page.getByRole('link', { name: 'Exit (sale, death…)' }).click();
    await page.getByLabel('Cause').selectOption({ label: 'Sale' });
    await page.getByRole('button', { name: 'New contact for: Contact' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Add a contact' })).toBeVisible();
    await dialog.getByLabel('Name').fill('Martin');
    // The buyer role is ticked already: the field expects a buyer.
    await expect(dialog.getByRole('checkbox', { name: 'Buyer' })).toBeChecked();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    // Back in the sale: the cause is kept and Martin is picked.
    await expect(page.getByLabel('Cause')).toHaveValue('sale');
    await expect(page.getByText('Martin added and picked.')).toBeVisible();
    await expect(page.getByLabel('Contact', { exact: true }).locator('option:checked')).toHaveText('Martin');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('button', { name: 'Confirm the exit' }).click();
    await expect(page.getByText(/Contact: Martin/)).toBeVisible();
  });

  await test.step('a new group, picked in a group move', async () => {
    await go(page, 'Animals');
    await page.getByRole('link', { name: 'Register an animal' }).click();
    await registerGoat(page, 'Blanchette', 'FR 123456 00002', 'Female', false);
    await expect(page.getByRole('heading', { level: 1, name: 'Blanchette' })).toBeVisible();
    await page.goto('/record?type=core.group_assigned');
    await page.getByRole('checkbox', { name: /Blanchette/ }).check();
    await page.getByRole('button', { name: 'New group for: Group' }).click();
    await page.getByRole('dialog').getByLabel('Group name').fill('Milking');
    // A stray Escape (or tap beside the dialog) asks before throwing the name away.
    await page.keyboard.press('Escape');
    await expect(page.getByRole('heading', { name: 'Leave without saving? What you typed here will be lost.' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByRole('dialog').getByLabel('Group name')).toHaveValue('Milking');
    await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByRole('checkbox', { name: /Blanchette/ })).toBeChecked();
    await expect(page.getByRole('combobox', { name: 'Group', exact: true }).locator('option:checked')).toHaveText('Milking');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    // One animal: back on its page, now in the new group.
    await expect(page.getByRole('heading', { level: 1, name: 'Blanchette' })).toBeVisible();
    await expect(page.getByRole('main').getByText('Milking')).toBeVisible();
  });
});
