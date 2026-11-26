// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Roadmap Phase 4, reading a printed ear tag from a photo (ADR 0008): the OCR files load from
 * the app itself (ocr/), the number read fills the search, and the farmer picks the animal.
 * The "photo" is a drawn French goat tag: FR + marking code small, the work number large.
 */
import { expect, test, type Page } from '@playwright/test';
import { go, registerGoat, setUpGoatFarm } from './helpers';

/** `big`: a phone-sized photo (1600 × 1200) with the tag close up, the work number 200 px high. */
async function tagPhoto(page: Page, marking: string, order: string, big = false): Promise<Buffer> {
  const tag = await page.context().newPage();
  await tag.setViewportSize(big ? { width: 1600, height: 1200 } : { width: 900, height: 700 });
  const [width, small, large] = big ? [700, 64, 200] : [420, 40, 120];
  // Dark, uneven background, the tag tilted and half in shadow, like a photo in a barn.
  await tag.setContent(`
    <body style="margin:0;background:linear-gradient(120deg,#2b2418,#7a6a4a 60%,#3a3020);display:grid;place-items:center;height:100vh">
      <div style="position:relative;transform:rotate(-7deg);background:#e8b915;border-radius:40px;width:${width}px;padding:30px 24px;text-align:center;font-family:Arial,sans-serif;color:#1a1a1a">
        <div style="font-size:${small}px;font-weight:bold;letter-spacing:3px">FR ${marking}</div>
        <div style="font-size:${large}px;font-weight:bold;line-height:1.1">${order}</div>
        <div style="position:absolute;inset:0;border-radius:40px;background:linear-gradient(90deg,rgba(0,0,0,.45),rgba(0,0,0,0) 55%,rgba(255,255,255,.25))"></div>
      </div>
    </body>`);
  const png = await tag.screenshot({ type: 'jpeg', quality: 85 });
  await tag.close();
  return png;
}

test('phase 4: read the number on a tag photo, then pick the animal', async ({ page }) => {
  test.setTimeout(120_000);
  await setUpGoatFarm(page);
  await page.getByRole('link', { name: 'Register an animal' }).click();
  await registerGoat(page, 'Blanchette', 'FR12345600123', 'Female', true);
  await registerGoat(page, 'Noisette', 'FR12345610123', 'Female', false);
  await go(page, 'Herd', 'La Chèvrerie');

  const ocrRequests: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/ocr/') || r.url().includes('cdn.jsdelivr')) ocrRequests.push(new URL(r.url()).host + new URL(r.url()).pathname);
  });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Read the tag (photo)' }).click();
  await (await chooser).setFiles({ name: 'tag.jpg', mimeType: 'image/jpeg', buffer: await tagPhoto(page, '123456', '10123') });

  const find = page.getByRole('searchbox', { name: 'Find an animal' });
  await expect(find).toHaveValue('FR12345610123', { timeout: 60_000 });
  await expect(page.getByRole('status').filter({ hasText: 'Number read: FR12345610123. Check it before choosing the animal.' })).toBeVisible();
  // Nothing from a CDN: everything comes from the app.
  expect(ocrRequests.every((r) => r.startsWith('localhost'))).toBe(true);
  // The number only fills the search; Find opens the animal.
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Noisette' })).toBeVisible();

  await test.step('a close-up, tilted photo: large digits read at a smaller size, then levelled', async () => {
    await go(page, 'Herd', 'La Chèvrerie');
    const next = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Read the tag (photo)' }).click();
    await (await next).setFiles({ name: 'tag.jpg', mimeType: 'image/jpeg', buffer: await tagPhoto(page, '123456', '00123', true) });
    await expect(page.getByRole('searchbox', { name: 'Find an animal' })).toHaveValue('FR12345600123', { timeout: 60_000 });
  });
});
