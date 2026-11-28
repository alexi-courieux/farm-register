// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * ADR 0013: after setting up a farm, the app offers to save it online when a server that takes
 * new accounts is known, and keeping it on the phone is one tap. Without such a server, setup
 * goes straight to the farm (every other test).
 */
import { expect, test, type Page } from '@playwright/test';
import { go, setUpGoatFarm } from './helpers';

/** The app's own origin answers as a farm server (as the self-hosted image does). */
async function fakeServer(page: Page, signup: 'open' | 'invite'): Promise<() => number> {
  let asked = 0;
  await page.route('**/v1/info', (route) => {
    asked++;
    return route.fulfill({ json: { version: 'test', signup, sign_in: ['email_code'], removed_farm_days: 30 } });
  });
  return () => asked;
}

async function setUp(page: Page, asked: () => number) {
  await page.goto('/');
  await page.getByLabel('Farm name').fill('La Chèvrerie');
  await page.getByRole('checkbox', { name: 'Goat' }).check();
  await page.getByLabel('Your name').fill('Alex');
  // Found the server, then asked it about new accounts, while the form was filled in.
  await expect.poll(asked).toBeGreaterThanOrEqual(2);
  await page.getByRole('button', { name: 'Start' }).click();
}

test('offers to save a new farm online, and keeping it on the phone opens the farm', async ({ page }) => {
  await setUp(page, await fakeServer(page, 'open'));
  await expect(page.getByRole('heading', { name: 'Save your register online' })).toBeVisible();
  await expect(page.getByLabel('Email address')).toBeVisible();
  await expect(page.getByLabel('Your name')).toHaveValue('Alex');
  await page.getByRole('button', { name: 'Keep it on this phone only' }).click();
  await expect(page.getByRole('heading', { name: 'La Chèvrerie' })).toBeVisible();
  // Still offered in the settings.
  await go(page, 'Settings');
  await expect(page.getByRole('button', { name: 'Put the farm online' })).toBeVisible();
  // Answered once: not asked again when the app opens again.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Save your register online' })).toBeHidden();
});

test('a server that only takes invited people offers nothing', async ({ page }) => {
  await setUp(page, await fakeServer(page, 'invite'));
  await expect(page.getByRole('heading', { name: 'La Chèvrerie' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Save your register online' })).toBeHidden();
});

test('a farm added from the settings opens on its home page', async ({ page }) => {
  await setUpGoatFarm(page, 'Premier');
  await go(page, 'Settings');
  await page.getByRole('button', { name: 'Add a farm' }).click();
  await expect(page.getByRole('button', { name: 'Back to my farm' })).toBeVisible();
  await page.getByLabel('Farm name').fill('Second');
  await page.getByRole('checkbox', { name: 'Goat' }).check();
  await page.getByLabel('Your name').fill('Alex');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Second' })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});
