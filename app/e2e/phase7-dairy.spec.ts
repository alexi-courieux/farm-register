// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Roadmap Phase 7: the dairy module. Milk is recorded from an animal, milk under withdrawal is
 * flagged, and the lactation curve, drawn by the module's own code in a sandboxed iframe, shows it.
 */
import { expect, test } from '@playwright/test';
import { go, openAnimal, registerGoat, setUpGoatFarm } from './helpers';

test('phase 7: record milk and see the lactation curve drawn by sandboxed plugin code', async ({ page }) => {
  await setUpGoatFarm(page);
  await go(page, 'Settings');
  // Saved before the box shows it ticked.
  await page.getByRole('checkbox', { name: 'Dairy' }).click();
  await expect(page.getByRole('checkbox', { name: 'Dairy' })).toBeChecked();
  await go(page, 'Animals');
  await page.getByRole('link', { name: 'Register an animal' }).click();
  await registerGoat(page, 'Blanchette', 'FR12345600001', 'Female', false);

  await test.step('a treatment with a milk withdrawal, then milk sent to the tank: flagged', async () => {
    await page.getByRole('link', { name: 'Treatment' }).click();
    await page.getByLabel('Product').fill('Oxytetracycline');
    await page.getByLabel('Milk withdrawal (days)').fill('5');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('link', { name: 'Milk recording' }).click();
    await page.getByLabel('Milking').selectOption({ label: 'Morning' });
    await page.getByLabel('Milk (litres)').fill('2.5');
    await page.getByLabel('Milk goes to').selectOption({ label: 'Tank (sold or processed)' });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(/Milk withdrawal until .*must not go to the tank/)).toBeVisible();
    await expect(page.getByText('Last milking (L)')).toBeVisible();
  });

  await test.step('the lactation curve tab runs the module code in its sandbox', async () => {
    await openAnimal(page, 'Blanchette');
    await go(page, 'Lactation curve');
    const frame = page.frameLocator('iframe[title="Lactation curve"]');
    await expect(frame.getByRole('heading', { name: 'Lactation curve' })).toBeVisible();
    await expect(frame.getByRole('img', { name: /Milk per day, Whole herd/ })).toBeVisible();
    await expect(frame.getByText('1 days recorded')).toBeVisible();
    await frame.getByLabel('Show').selectOption({ label: 'Blanchette' });
    await expect(frame.getByRole('img', { name: /Milk per day, Blanchette/ })).toBeVisible();
    // The sandbox has an opaque origin: it can't reach the app's storage.
    expect(await page.locator('iframe[title="Lactation curve"]').getAttribute('sandbox')).toBe('allow-scripts');
  });
});
