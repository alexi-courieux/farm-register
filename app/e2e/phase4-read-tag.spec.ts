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

/**
 * A camera that films a goat tag (drawn on a canvas, slightly tilted, with a little noise from
 * frame to frame), in place of the real one: `getUserMedia` returns the canvas stream.
 */
async function fakeCamera(page: Page, marking: string, order: string) {
  await page.addInitScript(
    (tag) => {
      navigator.mediaDevices.getUserMedia = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 900;
        canvas.height = 900;
        const ctx = canvas.getContext('2d');
        const draw = () => {
          if (!ctx) return;
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.fillStyle = '#4a5a3a';
          ctx.fillRect(0, 0, 900, 900);
          ctx.translate(450 + (Math.random() - 0.5) * 8, 450 + (Math.random() - 0.5) * 8);
          ctx.rotate(-0.08);
          ctx.fillStyle = '#e8b915';
          ctx.fillRect(-200, -190, 400, 380);
          ctx.fillStyle = '#1a1a1a';
          ctx.textAlign = 'center';
          ctx.font = 'bold 44px Arial';
          ctx.fillText('FR', 0, -120);
          ctx.fillText(`${tag.marking.slice(0, 3)} ${tag.marking.slice(3)}`, 0, -60);
          ctx.font = 'bold 150px Arial';
          ctx.fillText(tag.order, 0, 110);
        };
        draw();
        setInterval(draw, 200);
        return canvas.captureStream(10);
      };
    },
    { marking, order },
  );
}

test('phase 4: scan a tag with the camera, then pick the animal; or take a photo', async ({ page }) => {
  test.setTimeout(120_000);
  await fakeCamera(page, '123456', '10123');
  await setUpGoatFarm(page);
  await page.getByRole('link', { name: 'Register an animal' }).click();
  await registerGoat(page, 'Blanchette', 'FR12345600123', 'Female', true);
  await registerGoat(page, 'Noisette', 'FR12345610123', 'Female', false);
  await go(page, 'Herd', 'La Chèvrerie');

  const ocrRequests: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/ocr/') || r.url().includes('cdn.jsdelivr')) ocrRequests.push(new URL(r.url()).host + new URL(r.url()).pathname);
  });
  await page.getByRole('button', { name: 'Scan the tag' }).click();
  await expect(page.getByRole('dialog', { name: 'Scan the ear tag' })).toBeVisible();

  const find = page.getByRole('searchbox', { name: 'Find an animal' });
  // The scan ends by itself once several frames agree.
  await expect(find).toHaveValue('FR12345610123', { timeout: 60_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Number read: FR12345610123. Check it before choosing the animal.' })).toBeVisible();
  // Nothing from a CDN: everything comes from the app.
  expect(ocrRequests.every((r) => r.startsWith('localhost'))).toBe(true);
  // The number only fills the search; Find opens the animal.
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Noisette' })).toBeVisible();

  await test.step('or a photo: a close-up, tilted one, large digits read at a smaller size, then levelled', async () => {
    await go(page, 'Herd', 'La Chèvrerie');
    await page.getByRole('button', { name: 'Scan the tag' }).click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Take a photo instead' }).click();
    await (await chooser).setFiles({ name: 'tag.jpg', mimeType: 'image/jpeg', buffer: await tagPhoto(page, '123456', '00123', true) });
    await expect(page.getByRole('searchbox', { name: 'Find an animal' })).toHaveValue('FR12345600123', { timeout: 60_000 });
  });
});
