// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * A contact, group, prescription or animal that doesn't exist yet is created from the
 * event form, over it: what was already filled in stays, and the new one is picked.
 */
import { expect, test } from '@playwright/test';
import { go, openAnimal, registerGoat, setUpGoatFarm } from './helpers';

test('create a missing contact, group, prescription or animal from the event form', async ({ page }) => {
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

  await test.step('a vet and a transporter in the contacts', async () => {
    await go(page, 'Contacts');
    // Folded once there is a contact (Martin).
    await page.getByText('Add a contact', { exact: true }).click();
    for (const [name, role] of [['Dr Roux', 'Vet'], ['Bidou', 'Transporter']] as const) {
      await page.getByLabel('Name').fill(name);
      await page.getByRole('checkbox', { name: role }).check();
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.getByRole('status').filter({ hasText: `${name} added to contacts` })).toBeVisible();
    }
  });

  await test.step("a new prescription starts with the treatment's animal and date", async () => {
    await openAnimal(page, 'Blanchette');
    await page.getByRole('link', { name: 'Treatment' }).click();
    const day = new Date(Date.now() - 2 * 86_400_000).toLocaleDateString('sv');
    await page.getByRole('textbox', { name: 'Date', exact: true }).fill(day);
    await page.getByLabel('Product').fill('Oxytetracycline');
    await page.getByRole('button', { name: 'New prescription' }).click();
    const dialog = page.getByRole('dialog', { name: 'New prescription' });
    await expect(dialog.getByRole('checkbox', { name: /Blanchette/ })).toBeChecked();
    await expect(dialog.getByRole('textbox', { name: 'Date', exact: true })).toHaveValue(day);
    // Only vets are offered; picking one fills in the vet's name.
    const vet = dialog.getByLabel('Vet', { exact: true });
    await expect(vet.locator('option')).toHaveText(['Choose…', 'Dr Roux']);
    await vet.selectOption({ label: 'Dr Roux' });
    await expect(dialog.getByLabel("Vet's name")).toHaveValue('Dr Roux');
    // Another vet, created over the prescription: picked, and its name follows.
    await dialog.getByRole('button', { name: 'New contact for: Vet' }).click();
    const contact = page.getByRole('dialog', { name: 'Add a contact' });
    await expect(contact.getByRole('checkbox', { name: 'Vet' })).toBeChecked();
    await contact.getByLabel('Name').fill('Dr Blanc');
    await contact.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(contact).toBeHidden();
    await expect(dialog).toBeVisible();
    await expect(vet.locator('option:checked')).toHaveText('Dr Blanc');
    await expect(dialog.getByLabel("Vet's name")).toHaveValue('Dr Blanc');
    await dialog.getByLabel('Product').fill('Oxytetracycline');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByLabel('Product')).toHaveValue('Oxytetracycline');
    await expect(page.getByLabel('Prescription', { exact: true }).locator('option:checked')).toContainText('Dr Blanc · Oxytetracycline');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Blanchette' })).toBeVisible();
  });

  await test.step('a medicine typed before is offered', async () => {
    await page.goto('/record?type=core.vaccination');
    const product = page.getByRole('combobox', { name: 'Product' });
    await product.focus();
    // Drawn under the field (not the browser's own list), and a tap fills it.
    await expect(page.getByRole('listbox').getByRole('option')).toHaveText(['Oxytetracycline']);
    await page.getByRole('listbox').getByRole('option', { name: 'Oxytetracycline' }).click();
    await expect(product).toHaveValue('Oxytetracycline');
    await expect(page.getByRole('listbox')).toHaveCount(0);
  });

  await test.step('"Given by" offers the person recording', async () => {
    await page.goto('/record?type=core.treatment');
    await page.getByRole('combobox', { name: 'Given by' }).focus();
    await expect(page.getByRole('listbox').getByRole('option', { name: 'Alex' })).toBeVisible();
    await page.getByRole('listbox').getByRole('option', { name: 'Alex' }).click();
    await expect(page.getByRole('combobox', { name: 'Given by' })).toHaveValue('Alex');
    // The treatment's length says what it is, and its last day.
    await page.getByLabel('Treatment length (days)').fill('3');
    await expect(page.getByText(/not the withdrawal period/)).toBeVisible();
    await expect(page.getByText(/Last day:/)).toBeVisible();
  });

  await test.step('an animal not found is registered from the picker, then picked', async () => {
    await page.goto('/record?type=core.weighing');
    await page.getByLabel('Weight (kg)').fill('30');
    await page.getByRole('searchbox', { name: 'Animal', exact: true }).fill('FR 123456 00777');
    await page.getByRole('button', { name: 'Register animal no. FR12345600777' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Official ID (ear tag)')).toHaveValue('FR12345600777');
    await dialog.getByRole('radio', { name: 'Female', exact: true }).check();
    await dialog.getByLabel('Name').fill('Perle');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('picked-animal')).toContainText('Perle');
    await expect(page.getByLabel('Weight (kg)')).toHaveValue('30');
  });

  await test.step('the same in a list of animals: read, not found, registered, added', async () => {
    await page.goto('/record?type=core.group_assigned');
    const search = page.getByRole('searchbox', { name: 'Search' });
    await search.fill('FR 123456 00888');
    await search.press('Enter');
    await page.getByRole('button', { name: 'Register animal no. FR12345600888' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: 'Female', exact: true }).check();
    await dialog.getByLabel('Name').fill('Prune');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('checkbox', { name: /Prune/ })).toBeChecked();
  });

  await test.step('the last transporter is offered again', async () => {
    await page.goto('/record?type=core.movement');
    await page.getByRole('radio', { name: 'Departure' }).check();
    await page.getByLabel('Reason').selectOption('quarantine');
    await page.getByRole('checkbox', { name: /Perle/ }).check();
    // Only transporters are offered for the transporter.
    await expect(page.getByLabel('Transporter', { exact: true }).locator('option')).toHaveText(['Choose…', 'Bidou']);
    await page.getByLabel('Transporter', { exact: true }).selectOption({ label: 'Bidou' });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Perle' })).toBeVisible();
    await page.goto('/record?type=core.movement');
    await expect(page.getByLabel('Transporter', { exact: true }).locator('option:checked')).toHaveText('Bidou');
  });
});
