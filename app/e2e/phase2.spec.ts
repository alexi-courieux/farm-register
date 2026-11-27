// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Roadmap Phase 2 "done when": offline in a browser, enable goat + fr, register a herd,
 * record triplets, a group move, a treatment with a photographed prescription and a
 * sale to a registered buyer, reload and find everything. An employee can't record a
 * sale. Disabling a module hides its UI but keeps its events.
 */
import { expect, test } from '@playwright/test';
import { go, openAnimal, registerGoat } from './helpers';

test('phase 2: a goat herd recorded offline', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto('/');

  await test.step('set up the farm with goats in France', async () => {
    await page.getByLabel('Farm name').fill('La Chèvrerie');
    await page.getByLabel('Holding number (EDE)').fill('12345678');
    await page.getByRole('checkbox', { name: 'Goat' }).check();
    await page.getByLabel('Your name').fill('Alex');
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByRole('heading', { name: 'La Chèvrerie' })).toBeVisible();
  });

  // The service worker is installed on first load; from here on, everything runs offline.
  await page.waitForFunction(() => navigator.serviceWorker?.controller !== null || navigator.serviceWorker === undefined, undefined, { timeout: 10_000 }).catch(() => undefined);
  await context.setOffline(true);

  await test.step('register a herd', async () => {
    await page.getByRole('link', { name: 'Register an animal' }).click();
    await registerGoat(page, 'Blanchette', 'FR 123456 00001', 'Female', true);
    await registerGoat(page, 'Noisette', 'FR12345600002', 'Female', true);
    await registerGoat(page, 'Max', 'FR12345600003', 'Male', false);
    await expect(page.getByRole('heading', { level: 1, name: 'Max' })).toBeVisible();
  });

  await test.step('add the official ID after registration', async () => {
    await go(page, 'Animals');
    await page.getByRole('link', { name: 'Register an animal' }).click();
    await page.getByRole('radio', { name: 'Female', exact: true }).check();
    await page.getByLabel('Name').fill('Clochette');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Clochette' })).toBeVisible();
    await page.getByRole('link', { name: 'Add the official ID' }).click();
    await page.getByRole('textbox', { name: 'Number', exact: true }).fill('FR 123456 00009');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('FR12345600009', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Add the official ID' })).toHaveCount(0);

    // A typo in the name is corrected with a new entry; the original stays in the history.
    await page.getByRole('link', { name: 'Correct the details' }).click();
    await page.getByLabel('Name').fill('Clochette II');
    await page.getByLabel('What was wrong?').fill('Typo in the name');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Clochette II' })).toBeVisible();
    await expect(page.getByText('corrected', { exact: true })).toBeVisible();
  });

  await test.step('a wrong ear tag number is refused', async () => {
    await go(page, 'Animals');
    await page.getByRole('link', { name: 'Register an animal' }).click();
    await registerGoat(page, 'Bad', 'FR123', 'Female', false);
    await expect(page.getByText('This number does not match the official format.')).toBeVisible();
  });

  await test.step('add a buyer and two groups', async () => {
    await go(page, 'Contacts');
    await page.getByLabel('Name').fill('Martin');
    await page.getByRole('checkbox', { name: 'Buyer' }).check();
    await page.getByLabel('Holding number').fill('87654321');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Martin added to contacts' })).toBeVisible();

    await go(page, 'Groups');
    for (const name of ['Milking', 'Dry']) {
      await page.getByLabel('Group name').fill(name);
      await page.getByRole('button', { name: 'Create a group' }).click();
      await expect(page.getByRole('status').filter({ hasText: `Group "${name}" created` })).toBeVisible();
      await expect(page.getByText(name, { exact: true })).toBeVisible();
    }
  });

  await test.step('move animals into a group, then one to another group', async () => {
    await page.getByRole('link', { name: 'Move animals' }).click();
    await page.getByRole('checkbox', { name: /Blanchette/ }).check();
    await page.getByRole('checkbox', { name: /Noisette/ }).check();
    await page.getByRole('combobox', { name: 'Group', exact: true }).selectOption({ label: 'Milking' });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Group move saved on this phone for 2 animals.')).toBeVisible();

    await page.goto('/record?type=core.group_assigned');
    await page.getByRole('checkbox', { name: /Blanchette/ }).check();
    await page.getByRole('combobox', { name: 'Group', exact: true }).selectOption({ label: 'Dry' });
    await page.getByLabel('From group', { exact: true }).selectOption({ label: 'Milking' });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Blanchette' })).toBeVisible();

    await go(page, 'Herd', 'La Chèvrerie');
    await expect(page.getByRole('link', { name: /1\s*Milking/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /1\s*Dry/ })).toBeVisible();
  });

  await test.step('record triplets, one stillborn', async () => {
    await openAnimal(page, 'Blanchette');
    await page.getByRole('link', { name: 'Birth' }).click();
    // Search-first picker: type, then tap the animal.
    await page.getByLabel('Father').fill('Max');
    await page.getByRole('button', { name: /^Max/ }).click();
    await page.getByRole('button', { name: 'Add a newborn' }).click();
    await page.getByRole('button', { name: 'Add a newborn' }).click();
    await page.getByRole('group', { name: 'Kid 1' }).getByRole('radio', { name: 'Female', exact: true }).check();
    await page.getByRole('group', { name: 'Kid 2' }).getByRole('radio', { name: 'Male', exact: true }).check();
    await page.getByRole('group', { name: 'Kid 3' }).getByRole('radio', { name: 'Female', exact: true }).check();
    await page.locator('#kid-0-weight').fill('3,2');
    await page.getByRole('group', { name: 'Kid 3' }).getByRole('checkbox', { name: 'Stillborn' }).check();
    await page.getByRole('button', { name: 'Save', exact: true }).click();

    await expect(page.getByRole('heading', { name: 'Kidding' })).toBeVisible();
    await expect(page.getByText('Kids born')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Family' })).toBeVisible();
    await expect(page.locator('section', { hasText: 'Family' }).getByRole('link')).toHaveCount(3);

    // A fourth kid comes out after the birth was recorded: add it to the same birth.
    await page.getByRole('button', { name: /^Change Birth/ }).click();
    await page.getByRole('dialog').getByRole('link', { name: 'Add a newborn' }).click();
    await expect(page.getByLabel('What was wrong?')).toHaveValue('A newborn arrived later');
    const rows = page.getByRole('group', { name: 'Newborns' });
    await rows.getByLabel('Sex').last().selectOption({ label: 'Male' });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('section', { hasText: 'Family' }).getByRole('link')).toHaveCount(4);
    await expect(page.locator('section', { hasText: 'Kidding' })).toContainText('4');
  });

  await test.step('record a treatment with a photographed prescription', async () => {
    await page.getByRole('link', { name: 'Treatment' }).click();
    await page.getByLabel('Product').fill('Oxytetracycline');
    // Withdrawal in days, as vets prescribe it; the end date is computed and stored.
    await page.getByLabel('Milk withdrawal (days)').fill('30');
    await expect(page.getByText(/^Until /)).toBeVisible();
    await page.getByLabel('Photos and documents').setInputFiles({ name: 'prescription.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('fake jpeg') });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(/No milk to the tank until/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open prescription.jpg' })).toBeVisible();
  });

  await test.step('sell a doe to the registered buyer', async () => {
    await openAnimal(page, 'Noisette');
    await page.getByRole('link', { name: 'Exit (sale, death…)' }).click();
    await page.getByLabel('Cause').selectOption({ label: 'Sale' });
    await page.getByLabel('Contact', { exact: true }).selectOption({ label: 'Martin · 87654321' });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Mark 1 animal as "Sale"');
    await page.getByRole('button', { name: 'Confirm the exit' }).click();
    await expect(page.getByText('Exit (sale, death…) saved on this phone.')).toBeVisible();
    await expect(page.getByText('Left', { exact: true })).toBeVisible();
    await expect(page.getByText(/Contact: Martin/)).toBeVisible();
  });

  await test.step('reload and find everything', async () => {
    await page.reload();
    await go(page, 'Animals');
    await expect(page.getByRole('link', { name: /Blanchette/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Noisette/ })).toHaveCount(0);
    // Her tag read while she is filtered out: she is pointed to, not offered as a new animal.
    await page.getByLabel('Search').fill('FR12345600002');
    await expect(page.getByRole('link', { name: /^Noisette: Sale on / })).toBeVisible();
    await expect(page.getByRole('link', { name: /FR12345600002/ })).toHaveCount(0);
    await page.getByLabel('Search').fill('');
    await page.getByRole('button', { name: /^Filters/ }).click();
    await page.getByLabel('Where').selectOption({ label: 'All, including those that left' });
    await expect(page.getByRole('link', { name: /Noisette/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove the filter All, including those that left' })).toBeVisible();
    await openAnimal(page, 'Blanchette');
    await expect(page.getByRole('link', { name: 'Open prescription.jpg' })).toBeVisible();
    await expect(page.getByText('Kids born')).toBeVisible();
  });

  await test.step("the farm history, with filters, and an animal's full history", async () => {
    // The animal page shows only the latest entries, then links to all of them.
    await page.getByRole('link', { name: /See the full history/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'History of Blanchette' })).toBeVisible();
    const entries = page.getByRole('main').getByRole('listitem');
    await expect(entries).toHaveCount(6);
    await expect(page.getByText(/^Newborns: 4/)).toBeVisible();

    await go(page, 'History');
    await page.getByRole('button', { name: /^Filters/ }).click();
    await page.getByLabel('What happened').selectOption({ label: 'Treatment' });
    await expect(entries).toHaveCount(1);
    await expect(entries.getByRole('link', { name: 'Blanchette' })).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await page.getByLabel('Search').fill('Noisette');
    await expect(entries.filter({ hasText: 'Exit (sale, death…)' })).toHaveCount(1);
  });

  await test.step('a sold animal is bought back: same animal, sale kept in its history', async () => {
    // Registering her ear tag again points to the animal that left instead of making a duplicate.
    await go(page, 'Animals');
    await page.getByRole('link', { name: 'Register an animal' }).click();
    await page.getByLabel('Official ID (ear tag)').fill('FR12345600002');
    await page.getByRole('link', { name: 'Bring Noisette back' }).click();
    await expect(page.getByRole('radio', { name: 'Arrival' })).toBeChecked();
    await expect(page.getByLabel('Reason')).toHaveValue('purchase');
    // Noisette is out, so the list starts with animals that are out shown; untick to see only those on the farm.
    const showOut = page.getByRole('checkbox', { name: /Show animals that are out/ });
    await expect(showOut).toBeChecked();
    await expect(page.getByRole('checkbox', { name: /Noisette/ })).toBeChecked();
    await showOut.uncheck();
    await expect(page.getByRole('checkbox', { name: /Noisette/ })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: /Clochette/ })).toBeVisible();
    await page.getByLabel('Contact', { exact: true }).selectOption({ label: 'Martin · 87654321' });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Noisette' })).toBeVisible();
    await expect(page.getByText('Left', { exact: true })).toHaveCount(0);
    await expect(page.getByText(/Sale on .*, back on /)).toBeVisible();
  });

  await test.step('movements list only animals on the farm unless asked', async () => {
    await page.goto('/record?type=core.movement');
    await expect(page.getByRole('checkbox', { name: /Show animals that are out/ })).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: /Blanchette/ })).toBeVisible();
    await page.getByRole('radio', { name: 'Departure' }).check();
    await page.getByLabel('Reason').selectOption('quarantine');
    await page.getByRole('checkbox', { name: /Blanchette/ }).check();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Blanchette' })).toBeVisible();

    await page.goto('/record?type=core.movement');
    await expect(page.getByRole('checkbox', { name: /Blanchette/ })).toHaveCount(0);
    await page.getByRole('checkbox', { name: /Show animals that are out/ }).check();
    await expect(page.getByRole('checkbox', { name: /Blanchette/ })).toBeVisible();
    await page.goto('/');
  });

  await test.step('an employee cannot record a sale', async () => {
    await go(page, 'Settings');
    // Saving the farm answers next to the button, and forgets it once the form is edited again.
    await page.getByLabel('Holder').fill('GAEC des Chèvres');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const saved = page.getByRole('status').filter({ hasText: 'Saved.' });
    await expect(saved).toBeVisible();
    await page.getByLabel('Holder').fill('GAEC des Chèvres et Cie');
    await expect(saved).toHaveCount(0);
    await page.getByLabel('Name', { exact: true }).fill('Sam');
    await page.getByLabel('Role').selectOption({ label: 'Employee' });
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Sam added' })).toBeVisible();
    await page.getByRole('button', { name: 'Alex – switch person' }).click();
    await page.getByRole('button', { name: /Sam/ }).click();
    await expect(page.getByRole('banner').getByText('Recording: Sam')).toBeVisible();

    await openAnimal(page, 'Max');
    await page.getByRole('link', { name: 'Exit (sale, death…)' }).click();
    await expect(page.getByLabel('Cause')).toBeVisible();
    const causes = await page.getByLabel('Cause').locator('option').allTextContents();
    expect(causes).toContain('Death');
    expect(causes).not.toContain('Sale');
  });

  await test.step('disabling a module hides its UI but keeps its events', async () => {
    await page.getByRole('button', { name: 'Sam – switch person' }).click();
    await page.getByRole('button', { name: /Alex/ }).click();
    await expect(page.getByRole('banner').getByText('Recording: Alex')).toBeVisible();
    await go(page, 'Settings');
    // The checkbox follows the saved state, so it changes once the module change is stored.
    await page.getByRole('checkbox', { name: 'Goats' }).click();
    await expect(page.getByRole('checkbox', { name: 'Goats' })).not.toBeChecked();
    await openAnimal(page, 'Blanchette');
    await expect(page.getByRole('heading', { name: 'Kidding' })).toHaveCount(0);
    await expect(page.getByText('Oxytetracycline')).toBeVisible();

    await go(page, 'Settings');
    await page.getByRole('checkbox', { name: 'Goats' }).click();
    await expect(page.getByRole('checkbox', { name: 'Goats' })).toBeChecked();
    await openAnimal(page, 'Blanchette');
    await expect(page.getByRole('heading', { name: 'Kidding' })).toBeVisible();
  });
});
