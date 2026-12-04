// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Generates the PWA and Android launcher icons from the logo (assets/logo.png, a rounded square with
 * transparent corners), rendered by Playwright's Chromium so no image library is needed.
 * The browser favicon is separate: public/favicon.svg. Run after changing the logo:
 *   node scripts/icons.mjs
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { chromium } from '@playwright/test';

// Light green of the logo's edge: background of the adaptive, maskable and Apple icons.
const LIGHT = '#c9e57f';
const root = join(import.meta.dirname, '..');
const logo = `data:image/png;base64,${(await readFile(join(root, 'assets/logo.png'))).toString('base64')}`;

/**
 * `scale` sizes the logo inside the square (1 = full). `bg` fills the square behind it
 * (maskable, adaptive and Apple icons are masked or opaque); `round` crops to a circle.
 */
function html({ size, scale = 1, bg = null, round = false }) {
  const radius = round ? '50%' : '0';
  const img = `width:${size * scale}px;height:${size * scale}px;image-rendering:auto`;
  return `<html><body style="margin:0;background:transparent"><div id="i" style="width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;overflow:hidden;border-radius:${radius};background:${bg ?? 'transparent'}"><img src="${logo}" style="${img}"></div></body></html>`;
}

const outputs = [
  // PWA (manifest) and Apple touch icon.
  ['public/icons/icon-192.png', { size: 192 }],
  ['public/icons/icon-512.png', { size: 512 }],
  ['public/icons/maskable-512.png', { size: 512, scale: 0.8, bg: LIGHT }],
  ['public/icons/apple-touch-icon.png', { size: 180, bg: LIGHT }],
];
const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(densities)) {
  const res = `android/app/src/main/res/mipmap-${d}`;
  outputs.push([`${res}/ic_launcher.png`, { size: 48 * k }]);
  // Round: the logo enlarged so its rounded corners fill the circle.
  outputs.push([`${res}/ic_launcher_round.png`, { size: 48 * k, scale: 1.12, round: true }]);
  // Adaptive foreground: 108 dp canvas, the logo filling the 72 dp visible area; LIGHT is the background colour.
  outputs.push([`${res}/ic_launcher_foreground.png`, { size: 108 * k, scale: 0.74, }]);
}

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [file, opts] of outputs) {
  await page.setViewportSize({ width: opts.size, height: opts.size });
  await page.setContent(html(opts));
  await page.waitForFunction(() => document.querySelector('img').complete);
  const png = await page.locator('#i').screenshot({ omitBackground: true });
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), png);
}
await browser.close();
await writeFile(
  join(root, 'android/app/src/main/res/values/ic_launcher_background.xml'),
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${LIGHT.toUpperCase()}</color>\n</resources>\n`,
);
process.stdout.write(`${outputs.length} icons written\n`);
