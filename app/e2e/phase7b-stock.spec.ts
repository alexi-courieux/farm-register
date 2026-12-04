// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Roadmap Phase 7b: the stock module. A product is added and received, a treatment takes it out
 * of stock from its lot, and the low-stock reminder shows.
 */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { go, openAnimal, registerGoat, setUpGoatFarm } from './helpers';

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

    // Feed too, to see that the treatment form leaves it out.
    await go(page, 'Stock');
    await page.getByRole('link', { name: 'New product' }).click();
    await page.getByRole('textbox', { name: 'Product' }).fill('Hay');
    await page.getByRole('combobox', { name: 'Type' }).selectOption({ label: 'Feed' });
    await page.getByRole('radio', { name: 'kg' }).check();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Hay' })).toBeVisible();

    // A delivery of two products: the first, then "Save and next product" for the second.
    await page.getByRole('link', { name: 'Received' }).click();
    await page.getByLabel('Quantity (kg)').fill('20');
    // A use-by date without a lot number (an old unlabelled sack) is saved, with a warning.
    await page.getByLabel('Use by').fill('2099-01-31');
    await page.getByRole('button', { name: 'Save and next product' }).click();
    await expect(page.getByText(/No lot number: this use-by date replaces/)).toBeVisible();
    await expect(page.getByText('Received saved: Hay. Next product (1 saved so far).')).toBeVisible();
    await page.getByRole('combobox', { name: 'Product' }).selectOption({ label: 'Wormer' });
    await page.getByLabel('Quantity (mL)').fill('100');
    await page.getByLabel('Use by').fill('2099-06-30');
    await page.getByLabel('Lot / batch no.').fill('A1');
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
    // Feed isn't offered for a treatment.
    await expect(page.getByLabel('Product in stock').getByRole('option', { name: 'Hay' })).toHaveCount(0);
    await page.getByLabel('Product in stock').selectOption({ label: 'Wormer' });
    // The medicine's name follows, and the lot in stock is offered first.
    await expect(page.getByRole('textbox', { name: 'Product' })).toHaveValue('Wormer');
    await expect(page.getByLabel('Lot', { exact: true })).toHaveValue('A1');
    // The quantity and its unit come from stock: no dose to type again.
    await expect(page.getByLabel('Dose', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Dose unit')).toHaveCount(0);
    await page.getByLabel('Quantity used (mL)').fill('60');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(/Treatment saved/)).toBeVisible();
    // ...but the register still has it: 60 mL for the one animal.
    await openAnimal(page, 'Blanchette');
    await expect(page.getByText(/Dose: 60 · Unit: ml/)).toBeVisible();
  });

  await test.step('40 mL left: below the threshold, reminded, and shown in the stock list', async () => {
    await go(page, 'Herd', 'La Chèvrerie');
    await expect(page.getByText('Wormer is running low (40 left)')).toBeVisible();
    await go(page, 'Stock');
    const row = page.getByRole('row', { name: /Wormer/ });
    await expect(row.getByRole('cell', { name: '40 mL' })).toBeVisible();
    await expect(row.getByText('Low')).toBeVisible();
    // Hay has no threshold: no marker.
    await expect(page.getByRole('row', { name: /Hay/ }).getByText('Low')).toHaveCount(0);
    await row.getByRole('link', { name: 'Wormer' }).click();
    await expect(page.getByText(/From stock: 60 mL, lot A1/)).toBeVisible();
  });

  await test.step('a treatment that needs two lots: 40 mL left in the first, the rest from a new one', async () => {
    await go(page, 'Stock');
    await page.getByRole('row', { name: /Wormer/ }).getByRole('link', { name: 'Wormer' }).click();
    await page.getByRole('link', { name: 'Received' }).click();
    await page.getByLabel('Quantity (mL)').fill('20');
    await page.getByLabel('Lot / batch no.').fill('B2');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('cell', { name: 'B2' })).toBeVisible();

    await openAnimal(page, 'Blanchette');
    await page.getByRole('link', { name: 'Treatment' }).click();
    await page.getByLabel('Product in stock').selectOption({ label: 'Wormer' });
    await expect(page.getByLabel('Lot', { exact: true })).toHaveValue('A1');
    await page.getByLabel('Quantity used (mL)').fill('50');
    await expect(page.getByText(/Only 40 mL left in lot A1/)).toBeVisible();
    await page.getByRole('button', { name: 'Take the rest from another lot' }).click();
    // 40 from the first lot, 10 from the other.
    await expect(page.getByLabel('Quantity from this lot (mL)').first()).toHaveValue('40');
    await expect(page.getByLabel('Another lot')).toHaveValue('B2');
    await expect(page.getByLabel('Quantity from this lot (mL)').nth(1)).toHaveValue('10');
    await expect(page.getByText('Total used: 50 mL')).toBeVisible();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(/Treatment saved/)).toBeVisible();

    // 100 + 20 - 60 - 50 = 10 mL left, all in lot B2.
    await go(page, 'Stock');
    await expect(page.getByRole('row', { name: /Wormer/ }).getByRole('cell', { name: '10 mL' })).toBeVisible();
    await page.getByRole('row', { name: /Wormer/ }).getByRole('link', { name: 'Wormer' }).click();
    await expect(page.getByText(/From stock: 50 mL \(A1: 40 \+ B2: 10\)/)).toBeVisible();
  });

  await test.step('the medicine log: what came in and what was given, with the lot', async () => {
    await go(page, 'Register and exports');
    const received = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Spreadsheet: Medicines and vaccines received' }).click();
    const lines = (await readFile(await (await received).path(), 'utf8')).replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toContain('Date;Product;Quantity;Unit;Lot no.;Use by');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(/;Wormer;100;mL;A1;/);
    expect(lines[2]).toMatch(/;Wormer;20;mL;B2;/);

    const given = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Spreadsheet: Treatments and vaccinations given' }).click();
    const given_lines = (await readFile(await (await given).path(), 'utf8')).replace(/^﻿/, '').trim().split('\r\n');
    expect(given_lines).toHaveLength(3);
    expect(given_lines[1]).toMatch(/;FR12345600001;Wormer;60 ml;A1;/);
    // From two lots: the total, then each lot with its share.
    expect(given_lines[2]).toMatch(/;FR12345600001;Wormer;50 ml;"A1 \(40 ml\), B2 \(10 ml\)";/);

    // Levels: lot A1 used up, 10 mL left in B2.
    const levels = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Spreadsheet: Stock levels' }).click();
    const level_lines = (await readFile(await (await levels).path(), 'utf8')).replace(/^﻿/, '').trim().split('\r\n');
    expect(level_lines[1]).toMatch(/^Hay;Feed;;20;kg;/);
    expect(level_lines[2]).toMatch(/^Wormer;Medicine;A1;0;mL;/);
    expect(level_lines[3]).toMatch(/^Wormer;Medicine;B2;10;mL;/);
  });
});
