// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Roadmap Phase 3, finding animals with the tags the farmer already has: work number,
 * ear tag, or a stick reader in Bluetooth keyboard mode (it types the 15-digit electronic
 * ID and Enter). Plus the field UX items: search-first picker, "Save and next", the
 * last product prefilled, withdrawal in days and one-tap reasons.
 */
import { expect, test } from '@playwright/test';
import { go, openAnimal, registerGoat, setUpGoatFarm } from './helpers';

test('phase 3: find animals and record a run of them', async ({ page }) => {
  test.setTimeout(90_000);
  await setUpGoatFarm(page);
  await page.getByRole('link', { name: 'Register an animal' }).click();
  // Work numbers (last 5 digits): 00123, 10123, 00456.
  await registerGoat(page, 'Blanchette', 'FR12345600123', 'Female', true);
  await registerGoat(page, 'Noisette', 'FR12345610123', 'Female', true);
  await registerGoat(page, 'Bella', 'FR12345600456', 'Female', false);
  await expect(page.getByRole('heading', { level: 1, name: 'Bella' })).toBeVisible();

  await test.step('a stick reader in keyboard mode opens the animal', async () => {
    await go(page, 'Herd', 'La Chèvrerie');
    const find = page.getByRole('searchbox', { name: 'Find an animal' });
    // Readers type fast, then Enter. 250 + the 11 national digits padded to 12.
    await find.pressSequentially('250012345610123', { delay: 5 });
    await find.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Noisette' })).toBeVisible();
  });

  await test.step('a work number shared by several animals lists them, best match first', async () => {
    await go(page, 'Herd', 'La Chèvrerie');
    await page.getByRole('searchbox', { name: 'Find an animal' }).fill('123');
    await page.getByRole('searchbox', { name: 'Find an animal' }).press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Animals' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Blanchette/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Noisette/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Bella/ })).toHaveCount(0);

    const search = page.getByRole('searchbox', { name: 'Search' });
    await search.fill('00123');
    await search.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Blanchette' })).toBeVisible();
  });

  await test.step('a number that matches nothing offers to register it', async () => {
    await go(page, 'Animals');
    await page.getByRole('searchbox', { name: 'Search' }).fill('FR 123456 00999');
    await page.getByRole('link', { name: 'Register animal no. FR12345600999' }).click();
    await expect(page.getByLabel('Official ID (ear tag)')).toHaveValue('FR12345600999');
  });

  await test.step('weigh a run of animals with "Save and next"', async () => {
    await page.goto('/record?type=core.weighing');
    const animalSearch = page.getByRole('searchbox', { name: 'Animal', exact: true });
    await animalSearch.fill('00123');
    await animalSearch.press('Enter');
    await expect(page.getByTestId('picked-animal')).toContainText('Blanchette');
    await page.getByLabel('Weight (kg)').fill('52,5');
    await page.getByRole('button', { name: 'Save and next animal' }).click();
    await expect(page.getByText(/Weighing saved for Blanchette/)).toBeVisible();
    await expect(page.getByLabel('Weight (kg)')).toHaveValue('');

    // The search is focused again: the next reading goes straight in.
    await expect(page.getByRole('searchbox', { name: 'Animal', exact: true })).toBeFocused();
    await page.keyboard.type('250012345600456');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('picked-animal')).toContainText('Bella');
    await page.getByLabel('Weight (kg)').fill('48');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Bella' })).toBeVisible();
    await expect(page.getByText(/48 kg/).first()).toBeVisible();
  });

  await test.step('a reading session says what happened to each reading', async () => {
    await page.goto('/record?type=core.vaccination');
    const search = page.getByRole('searchbox', { name: 'Search' });
    await search.fill('250012345600456');
    await search.press('Enter');
    await expect(page.getByText('Added: Bella (1 animal)')).toBeVisible();
    await search.fill('250012345600456');
    await search.press('Enter');
    await expect(page.getByText('Already in the list: Bella')).toBeVisible();
    await search.fill('99999');
    await search.press('Enter');
    await expect(page.getByText('No animal with this number: 99999')).toBeVisible();
    await expect(search).toHaveValue('99999');
  });

  await test.step('the next treatment starts from the last product used', async () => {
    await openAnimal(page, 'Blanchette');
    await page.getByRole('link', { name: 'Treatment' }).click();
    await page.getByLabel('Product').fill('Oxytetracycline');
    await page.getByLabel('Milk withdrawal (days)').fill('7');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(/No milk to the tank until/).first()).toBeVisible();

    await openAnimal(page, 'Noisette');
    await page.getByRole('link', { name: 'Treatment' }).click();
    await expect(page.getByLabel('Product')).toHaveValue('Oxytetracycline');
    await expect(page.getByLabel('Milk withdrawal (days)')).toHaveValue('7');
  });

  await test.step('a vaccine booster coming up shows under "To do" until marked done', async () => {
    await openAnimal(page, 'Bella');
    await page.getByRole('link', { name: 'Vaccination' }).click();
    await page.getByLabel('Product').fill('Coglavax');
    await page.getByLabel('Disease').fill('enterotoxaemia');
    const inFiveDays = new Date(Date.now() + 5 * 86_400_000).toLocaleDateString('sv');
    await page.getByLabel('Next dose due').fill(inFiveDays);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Bella' })).toBeVisible();

    await go(page, 'Herd', 'La Chèvrerie');
    const todo = page.getByRole('link', { name: 'Booster for Bella (enterotoxaemia)', exact: true });
    await expect(todo).toBeVisible();
    // The booster can be recorded from here; or taken off everyone's list without recording anything.
    await expect(page.getByRole('link', { name: 'Record: Booster for Bella (enterotoxaemia)' })).toHaveAttribute('href', /type=core\.vaccination&animal=.+&disease=enterotoxaemia&product=Coglavax/);
    await page.getByRole('button', { name: 'Remove from the list: Booster for Bella (enterotoxaemia)' }).click();
    await expect(todo).toHaveCount(0);
  });

  await test.step('boosters of several animals in the same week are one row, done at once and undone', async () => {
    await page.goto('/record?type=core.vaccination');
    const search = page.getByRole('searchbox', { name: 'Search' });
    for (const name of ['Blanchette', 'Noisette']) {
      await search.fill(name);
      await search.press('Enter');
    }
    await page.getByLabel('Product').fill('Coglavax');
    await page.getByLabel('Disease').fill('enterotoxaemia');
    await page.getByLabel('Next dose due').fill(new Date(Date.now() + 4 * 86_400_000).toLocaleDateString('sv'));
    await page.getByRole('button', { name: 'Save', exact: true }).click();

    await go(page, 'Herd', 'La Chèvrerie');
    const row = page.getByText('Booster for 2 animals (enterotoxaemia)', { exact: true });
    await expect(row).toBeVisible();
    // Bella's booster was marked done for the farm: it doesn't come back in the group.
    await expect(page.getByRole('link', { name: 'Booster for Bella (enterotoxaemia)', exact: true })).toHaveCount(0);
    await page.getByText('See the 2 animals').click();
    await expect(page.getByRole('listitem').filter({ hasText: 'Booster for 2 animals' }).getByRole('link', { name: 'Blanchette', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Record: Booster for 2 animals (enterotoxaemia)' })).toHaveAttribute('href', /type=core\.vaccination&animals=.+%2C.+&disease=enterotoxaemia&product=Coglavax/);

    // Removing several at once asks first: it is for everyone on the farm.
    await page.getByRole('button', { name: 'Remove all 2 from the list: Booster for 2 animals (enterotoxaemia)' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove from list' }).click();
    await expect(row).toHaveCount(0);
    await expect(page.getByText("Removed from everyone's To do: Booster for 2 animals (enterotoxaemia)")).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(row).toBeVisible();

    // "Record for all" opens the vaccination for both, with the vaccine filled in.
    await page.getByRole('link', { name: 'Record: Booster for 2 animals (enterotoxaemia)' }).click();
    await expect(page.getByLabel('Product')).toHaveValue('Coglavax');
    await expect(page.getByText('2 animals', { exact: false }).first()).toBeVisible();
  });

  await test.step('one tap gives the reason for a strike-out', async () => {
    await openAnimal(page, 'Blanchette');
    await page.getByRole('button', { name: /^Change / }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Strike out' }).click();
    await page.getByRole('button', { name: 'Typing error' }).click();
    await expect(page.getByLabel('Why strike it out?')).toHaveValue('Typing error');
  });
});
