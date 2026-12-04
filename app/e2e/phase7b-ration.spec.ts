// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Roadmap Phase 7b: the daily feed ration. A ration set from three days ago is recorded by the app
 * for each day, takes the feed out of the stock, and survives a reload without being recorded twice.
 */
import { expect, test } from '@playwright/test';
import { go, setUpGoatFarm } from './helpers';

const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test('phase 7b: a daily ration is recorded by the app each day and taken out of the stock', async ({ page }) => {
  await setUpGoatFarm(page);
  await go(page, 'Settings');
  await page.getByRole('checkbox', { name: 'Stock' }).click();
  await expect(page.getByRole('checkbox', { name: 'Stock' })).toBeChecked();

  await go(page, 'Groups');
  await page.getByLabel('Group name').fill('Milkers');
  await page.getByRole('button', { name: 'Create a group' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Group "Milkers" created' })).toBeVisible();

  await test.step('a product, with 100 kg received', async () => {
    await go(page, 'Stock');
    await page.getByRole('link', { name: 'New product' }).click();
    await page.getByRole('textbox', { name: 'Product' }).fill('Hay');
    await page.getByRole('combobox', { name: 'Type' }).selectOption({ label: 'Feed' });
    await page.getByRole('radio', { name: 'kg' }).check();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('link', { name: 'Received' }).click();
    await page.getByLabel('Quantity (kg)').fill('100');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Hay' })).toBeVisible();
  });

  await test.step('a ration of 2 kg a day for the milkers, from three days ago', async () => {
    await go(page, 'Rations');
    await page.getByRole('link', { name: 'Daily ration' }).click();
    await page.getByLabel('Date').fill(daysAgo(2));
    await page.getByRole('combobox', { name: 'Product' }).selectOption({ label: 'Hay' });
    await page.getByRole('combobox', { name: 'Group', exact: true }).selectOption({ label: 'Milkers' });
    await page.getByLabel('Quantity (kg)').fill('2');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Rations' })).toBeVisible();
    const row = page.getByRole('row', { name: /Hay/ });
    await expect(row.getByRole('cell', { name: 'Milkers' })).toBeVisible();
    await expect(row.getByRole('cell', { name: '2', exact: true })).toBeVisible();
  });

  await test.step('three days recorded: 100 - 3 x 2 = 94 kg left, once even after a reload', async () => {
    await go(page, 'Stock');
    await expect(page.getByRole('row', { name: /Hay/ }).getByRole('cell', { name: '94 kg' })).toBeVisible();
    await page.reload();
    await go(page, 'Stock');
    await expect(page.getByRole('row', { name: /Hay/ }).getByRole('cell', { name: '94 kg' })).toBeVisible();
    await page.getByRole('row', { name: /Hay/ }).getByRole('link', { name: 'Hay' }).click();
    await expect(page.getByText('Recorded automatically').first()).toBeVisible();
  });

  await test.step('stopping the ration stops the entries', async () => {
    await go(page, 'Rations');
    await page.getByRole('link', { name: 'Stop a ration' }).click();
    await page.getByRole('combobox', { name: 'Product' }).selectOption({ label: 'Hay' });
    await page.getByRole('combobox', { name: 'Group', exact: true }).selectOption({ label: 'Milkers' });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Hay' })).toBeVisible();
    await go(page, 'Rations');
    await expect(page.getByText('Nothing recorded yet.')).toBeVisible();
    // Nothing more is taken out: still 94 kg.
    await go(page, 'Stock');
    await expect(page.getByRole('row', { name: /Hay/ }).getByRole('cell', { name: '94 kg' })).toBeVisible();
  });
});
