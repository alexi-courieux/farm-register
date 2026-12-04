// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Shared steps for the end-to-end tests. */
import { expect, type Page } from '@playwright/test';

/** Client-side navigation, waiting for the new page so fields of the old one can't be filled by mistake. */
export async function go(page: Page, link: string, heading = link, leaveStartedForm = true) {
  // Phones show Herd, Animals and Record in the bottom bar; the rest is under More.
  // After a reload the app is still loading: wait for its navigation before looking in it.
  await expect(page.getByRole('navigation').filter({ visible: true }).first()).toBeVisible();
  const direct = page.getByRole('navigation').getByRole('link', { name: link, exact: true }).filter({ visible: true });
  if (await direct.count()) await direct.first().click();
  else {
    await page.getByRole('navigation').getByRole('link', { name: 'More', exact: true }).click();
    const item = page.getByRole('main').getByRole('link', { name: link, exact: true });
    const leaveMore = page.getByRole('button', { name: 'Leave without saving' });
    if (leaveStartedForm) {
      await Promise.race([item.waitFor(), leaveMore.waitFor()]);
      if (await leaveMore.isVisible()) await leaveMore.click();
    }
    await item.click();
  }
  const title = page.getByRole('heading', { level: 1, name: heading });
  const leave = page.getByRole('button', { name: 'Leave without saving' });
  // A form that was started asks first: these tests move on, a test of the guard itself passes `false`.
  if (leaveStartedForm) await Promise.race([title.waitFor(), leave.waitFor()]);
  if (leaveStartedForm && (await leave.isVisible())) await leave.click();
  await expect(title).toBeVisible();
}

export async function registerGoat(page: Page, name: string, id: string, sex: 'Female' | 'Male', another: boolean) {
  await page.getByLabel('Official ID (ear tag)').fill(id);
  await page.getByRole('radio', { name: sex, exact: true }).check();
  await page.getByLabel('Name').fill(name);
  await page.getByRole('button', { name: another ? 'Save and register another' : 'Save', exact: true }).click();
  if (another) await expect(page.getByText(`${name} saved.`)).toBeVisible();
}

export async function openAnimal(page: Page, name: string) {
  await go(page, 'Animals');
  await page.getByRole('link', { name: new RegExp(name) }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

/** A new goat farm in France, owner Alex, on the home page. */
export async function setUpGoatFarm(page: Page, name = 'La Chèvrerie') {
  await page.goto('/');
  await page.getByLabel('Farm name').fill(name);
  await page.getByLabel('Holding number (EDE)').fill('12345678');
  await page.getByRole('checkbox', { name: 'Goat' }).check();
  await page.getByLabel('Your name').fill('Alex');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}
