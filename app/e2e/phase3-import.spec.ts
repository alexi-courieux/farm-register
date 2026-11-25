// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Roadmap Phase 3 "done when": a 200-animal spreadsheet imports in under a minute, with clear errors. */
import { expect, test } from '@playwright/test';
import { go, setUpGoatFarm } from './helpers';

/** A French spreadsheet saved as CSV: ";" separators, day-first dates, a BOM. 200 good rows and 3 bad ones. */
function herdCsv(): string {
  const lines = ['N° national;Nom;Sexe;Date de naissance;Race;N° mère;Lot'];
  for (let i = 1; i <= 200; i++) {
    const id = `FR123456${String(i).padStart(5, '0')}`;
    const dam = i > 100 && i % 2 === 0 ? `${String(i - 100).padStart(5, '0')}` : '';
    lines.push(`${id};${i % 50 === 0 ? `Chèvre ${i}` : ''};${i % 10 === 0 ? 'M' : 'F'};${String((i % 28) + 1).padStart(2, '0')}/03/2022;Alpine;${dam};${i % 2 ? 'Traite' : 'Taries'}`);
  }
  lines.push('FR12345600001;Doublon;F;;;;', 'FR12345600999;;X;;;;', 'FR12345600998;;F;32/13/2022;;;');
  return '﻿' + lines.join('\r\n');
}

test('phase 3: import a 200-animal herd from a spreadsheet, then undo it', async ({ page }) => {
  test.setTimeout(120_000);
  await setUpGoatFarm(page);
  await page.getByRole('link', { name: 'Import from a spreadsheet' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Import a herd' })).toBeVisible();

  const started = Date.now();
  await page.getByLabel('Choose the CSV file').setInputFiles({ name: 'troupeau.csv', mimeType: 'text/csv', buffer: Buffer.from(herdCsv()) });
  await expect(page.getByText('troupeau.csv: 203 rows. Which column is which?')).toBeVisible();
  // Columns are recognised from the French headers.
  await expect(page.getByLabel('Official ID (ear tag)')).toHaveValue('0');
  await expect(page.getByLabel("Mother's ID")).toHaveValue('5');
  await expect(page.getByLabel('Group')).toHaveValue('6');

  await page.getByRole('button', { name: 'Check the rows' }).click();
  await expect(page.getByText('200 animals ready to import.')).toBeVisible();
  await expect(page.getByText('3 rows have errors and will be left out.')).toBeVisible();
  await expect(page.getByText('Same number as line 2.')).toBeVisible();
  await expect(page.getByText('Sex not understood: X (use F or M).')).toBeVisible();
  await expect(page.getByText('Date not understood: 32/13/2022 (use DD/MM/YYYY).')).toBeVisible();

  const report = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download the list of problems' }).click();
  expect((await report).suggestedFilename()).toMatch(/^import-report-.*\.csv$/);

  await page.getByRole('button', { name: 'Import 200 animals' }).click();
  await expect(page.getByText('200 animals imported.')).toBeVisible();
  expect(Date.now() - started).toBeLessThan(60_000);

  await go(page, 'Herd', 'La Chèvrerie');
  await expect(page.getByRole('link', { name: /200\s*On the farm/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /100\s*Traite/ })).toBeVisible();
  // A kid found its mother from the work number in the file.
  await page.getByRole('searchbox', { name: 'Find an animal' }).fill('00102');
  await page.getByRole('searchbox', { name: 'Find an animal' }).press('Enter');
  await expect(page.locator('section', { hasText: 'Family' })).toContainText('00002');

  await test.step('undo the import: the animals are struck out, the history stays', async () => {
    await page.goto('/import');
    await page.getByRole('button', { name: 'Undo this import' }).click();
    await page.getByRole('button', { name: 'Strike out 200 animals' }).click();
    await expect(page.getByText('Import undone: 200 animals struck out.')).toBeVisible();
    await go(page, 'Herd', 'La Chèvrerie');
    await expect(page.getByText('No animals registered yet.')).toBeVisible();
  });
});
