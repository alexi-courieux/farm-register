// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Generates the PWA and Android launcher icons from one mark (the "F" of public/favicon.svg),
 * rendered by Playwright's Chromium so no image library is needed. Run after changing the mark:
 *   node scripts/icons.mjs
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { chromium } from '@playwright/test';

const GREEN = '#3f6212';
const MARK = '<path d="M9 23V9h10v3h-6.5v3H18v3h-5.5v5z" fill="#fff"/>';
const root = join(import.meta.dirname, '..');

/** The mark on green. `inset` shrinks it inside the square (maskable and adaptive icons crop the edges). */
function svg({ size, round = false, rounded = true, inset = 0, background = true }) {
  const s = 32 - 2 * inset;
  const bg = background ? (round ? `<circle cx="16" cy="16" r="16" fill="${GREEN}"/>` : `<rect width="32" height="32" rx="${rounded ? 7 : 0}" fill="${GREEN}"/>`) : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32">${bg}<g transform="translate(${inset} ${inset}) scale(${s / 32})">${MARK}</g></svg>`;
}

const outputs = [
  // PWA (manifest) and Apple touch icon.
  ['public/icons/icon-192.png', { size: 192 }],
  ['public/icons/icon-512.png', { size: 512 }],
  ['public/icons/maskable-512.png', { size: 512, rounded: false, inset: 5 }],
  ['public/icons/apple-touch-icon.png', { size: 180, rounded: false }],
];
const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(densities)) {
  const res = `android/app/src/main/res/mipmap-${d}`;
  outputs.push([`${res}/ic_launcher.png`, { size: 48 * k }]);
  outputs.push([`${res}/ic_launcher_round.png`, { size: 48 * k, round: true }]);
  // Adaptive icon foreground: 108 dp, with the mark inside the 66 dp safe zone; the green is the background colour.
  outputs.push([`${res}/ic_launcher_foreground.png`, { size: 108 * k, background: false, inset: 9 }]);
}

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [file, opts] of outputs) {
  await page.setViewportSize({ width: opts.size, height: opts.size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(opts)}</body></html>`);
  const png = await page.locator('svg').screenshot({ omitBackground: true });
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), png);
}
await browser.close();
await writeFile(
  join(root, 'android/app/src/main/res/values/ic_launcher_background.xml'),
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${GREEN.toUpperCase()}</color>\n</resources>\n`,
);
process.stdout.write(`${outputs.length} icons written\n`);
