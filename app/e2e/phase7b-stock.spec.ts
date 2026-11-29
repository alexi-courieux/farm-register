// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Roadmap Phase 7b: the stock module. A product is added and received, a treatment takes it out
 * of stock from its lot, and the low-stock reminder shows.
 */
import { expect, test } from '@playwright/test';
import { go, registerGoat, setUpGoatFarm } from './helpers';

test('phase 7b: receive a product, use it in a treatment, see it running low', async ({ page }) => {
  await setUpGoatFarm(page);
  await go(page, 'Settings');
  await page.getByRole('checkbox', { name: 'Stock' }).click();
  await expect(page.getByRole('checkbox', { name: 'Stock' })).toBeChecked();

  await test.step('a new product, then a delivery of one lot', async () => {
    await go(page, 'Stock');
    await page.getByRole('link', { name: 'New product' }).click();
    await page.getByRole('textbox', { name: 'Product' }).fill('Wormer');
    await page.getByRole('combobox', { name: 'Type' }).selectOption({ label: 'Medicine' });
    await page.getByRole('radio', { name: 'mL' }).check();
    await page.getByLabel('Warn me when down to').fill('50');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Wormer' })).toBeVisible();

    await page.getByRole('link', { name: 'Received' }).click();
    await page.getByLabel('Quantity (mL)').fill('100');
    await page.getByLabel('Lot / batch no.').fill('A1');
    await page.getByLabel('Use by').fill('2099-06-30');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Wormer' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'A1' })).toBeVisible();
    await expect(page.getByRole('cell', { name: '100' }).first()).toBeVisible();
  });

  await test.step('a treatment that uses it, from its lot', async () => {
    await go(page, 'Animals');
    await page.getByRole('link', { name: 'Register an animal' }).click();
    await registerGoat(page, 'Blanchette', 'FR12345600001', 'Female', false);
    await page.getByRole('link', { name: 'Treatment' }).click();
    await page.getByLabel('Product in stock').selectOption({ label: 'Wormer' });
    // The medicine's name follows, and the lot in stock is offered first.
    await expect(page.getByRole('textbox', { name: 'Product' })).toHaveValue('Wormer');
    await expect(page.getByLabel('Lot', { exact: true })).toHaveValue('A1');
    await page.getByLabel('Quantity used (mL)').fill('60');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(/Treatment saved/)).toBeVisible();
  });

  await test.step('40 mL left: below the threshold, reminded, and shown in the stock list', async () => {
    await go(page, 'Herd', 'La Chèvrerie');
    await expect(page.getByText('Wormer is running low (40 left)')).toBeVisible();
    await go(page, 'Stock');
    const row = page.getByRole('row', { name: /Wormer/ });
    await expect(row.getByRole('cell', { name: '40' })).toBeVisible();
    await row.getByRole('link', { name: 'Wormer' }).click();
    await expect(page.getByText(/From stock: 60 mL, lot A1/)).toBeVisible();
  });
});
