// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { expect, test } from '@playwright/test';

test('the app shell loads and switches language', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Your herd' })).toBeVisible();

  await page.getByRole('button', { name: 'Français' }).click();
  await expect(page.getByRole('heading', { name: 'Votre troupeau' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Votre troupeau' })).toBeVisible();
});
