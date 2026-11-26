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
    await page.getByRole('main').getByRole('link', { name: 'Milk', exact: true }).click();
    await page.getByRole('radio', { name: 'Morning' }).check();
    await page.getByLabel('Milk (litres)').fill('2.5');
    await page.getByRole('radio', { name: 'Tank (sold or processed)' }).check();
    // Warned before saving, as soon as the tank is chosen.
    await expect(page.getByText(/keep this milk out of the tank/)).toBeVisible();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(/Milk withdrawal until .*must not go to the tank/)).toBeVisible();
    await expect(page.getByText('Last milking (L)')).toBeVisible();
  });

  await test.step('the lactation curve tab runs the module code in its sandbox', async () => {
    await openAnimal(page, 'Blanchette');
    await go(page, 'Lactation curve');
    const frame = page.frameLocator('iframe[title="Lactation curve"]');
    await expect(frame.getByRole('img', { name: /Milk per day, Whole herd/ })).toBeVisible();
    await expect(frame.getByText(/Last day: 2.5 L/)).toBeVisible();
    await frame.getByLabel('Show').selectOption({ label: 'Blanchette' });
    await expect(frame.getByRole('img', { name: /Milk per day, Blanchette/ })).toBeVisible();
    // The sandbox has an opaque origin: it can't reach the app's storage.
    expect(await page.locator('iframe[title="Lactation curve"]').getAttribute('sandbox')).toBe('allow-scripts');
  });

  await test.step("plugin code can't send data away: no request, no navigation, no leaving its frame", async () => {
    // Requests blocked by the frame's policy may still be reported; what matters is that none reaches the server.
    const leaks: string[] = [];
    page.on('response', (r) => {
      if (r.url().includes('leak')) leaks.push(r.url());
    });
    const sandbox = page.frames().find((f) => f.url().startsWith('about:srcdoc'));
    expect(sandbox).toBeTruthy();
    await sandbox!.evaluate(() => {
      void fetch('http://localhost:4173/leak-fetch').catch(() => undefined);
      const img = new Image();
      img.src = 'http://localhost:4173/leak-img';
      window.location.href = 'http://localhost:4173/leak-navigate';
    }).catch(() => undefined);
    await page.waitForTimeout(1000);
    expect(leaks).toEqual([]);
    // The blocked navigation leaves the frame on an error page, never on the other site.
    expect(page.frames().some((f) => f.url().includes('leak'))).toBe(false);
  });
});
