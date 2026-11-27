// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Roadmap Phase 3: the French register (registre d'élevage) as a PDF to print, and its tables as spreadsheets. */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { go, openAnimal, registerGoat, setUpGoatFarm } from './helpers';

test('phase 3: print the register and download its tables', async ({ page }) => {
  test.setTimeout(90_000);
  await setUpGoatFarm(page);
  await go(page, 'Contacts');
  await page.getByLabel('Name').fill('Martin');
  await page.getByRole('checkbox', { name: 'Buyer' }).check();
  await page.getByLabel('Holding number').fill('87654321');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Martin', { exact: true })).toBeVisible();

  await go(page, 'Animals');
  await page.getByRole('link', { name: 'Register an animal' }).click();
  await registerGoat(page, 'Blanchette', 'FR12345600001', 'Female', true);
  await registerGoat(page, 'Noisette', 'FR12345600002', 'Female', false);
  await page.getByRole('link', { name: 'Treatment' }).click();
  await page.getByLabel('Product').fill('Oxytetracycline');
  await page.getByLabel('Milk withdrawal (days)').fill('7');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await openAnimal(page, 'Blanchette');
  await page.getByRole('link', { name: 'Exit (sale, death…)' }).click();
  await page.getByLabel('Cause').selectOption({ label: 'Sale' });
  await page.getByLabel('Contact', { exact: true }).selectOption({ label: 'Martin · 87654321' });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm the exit' }).click();
  await expect(page.getByText('Exit (sale, death…) saved on this phone.')).toBeVisible();

  // Never printed: the home page asks for it.
  await go(page, 'Herd', 'La Chèvrerie');
  const reprint = page.getByRole('link', { name: /Print and file: Farm register/ });
  await expect(reprint).toBeVisible();
  await reprint.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Register and exports' })).toBeVisible();

  const csv = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Spreadsheet: Entries and exits' }).click();
  const text = await readFile(await (await csv).path(), 'utf8');
  const lines = text.replace(/^﻿/, '').trim().split('\r\n');
  expect(lines[0]).toContain('Date;In/out;Cause;National ID');
  expect(lines).toHaveLength(4);
  expect(lines[3]).toMatch(/;Out;Sale;FR12345600001;Goat;Female;Martin;;87654321;/);

  const pdf = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download the PDF to print' }).click();
  const file = await pdf;
  expect(file.suggestedFilename()).toMatch(/^la-chevrerie-registre-\d{4}-\d{2}-\d{2}\.pdf$/);
  expect((await readFile(await file.path())).subarray(0, 5).toString()).toBe('%PDF-');
  // To look at the printout: PDF_OUT=/some/dir pnpm e2e
  if (process.env['PDF_OUT']) await file.saveAs(`${process.env['PDF_OUT']}/register-${test.info().project.name}.pdf`);
  // Downloading is not printing: the farmer says when it is printed and filed.
  await expect(page.getByText('Never printed on this device.')).toBeVisible();
  await page.getByRole('button', { name: 'Printed and filed' }).click();
  await expect(page.getByText(/Last printed on this device/)).toBeVisible();

  await go(page, 'Herd', 'La Chèvrerie');
  await expect(page.getByRole('link', { name: /Print and file/ })).toHaveCount(0);
});
