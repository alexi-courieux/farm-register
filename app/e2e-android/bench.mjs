// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Measures the Android app on a real herd size (ADR 0007): restores a generated year on a
 * 200-doe goat farm (`herd.ts`), then times cold starts and saves on the device, over the
 * Chrome DevTools protocol like the smoke test (debug build, one device in `adb devices`).
 *
 *   node e2e-android/bench.mjs                  # on the device; CLEARS THE APP'S DATA first
 *   node e2e-android/bench.mjs --out herd.zip   # only write the backup (restore it anywhere)
 *   options: --does 200  --runs 5
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const { values: args } = parseArgs({ options: { out: { type: 'string' }, does: { type: 'string', default: '200' }, runs: { type: 'string', default: '5' } } });
const APP = 'com.alexicourieux.farmregister.app';
const PORT = 9333;
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8' }).trim();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (xs) => xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)];
const log = (line = '') => process.stdout.write(`${line}\n`);
const ms = (x) => (x === undefined ? '-' : `${Math.round(x)} ms`);

// 1. Generate the herd with the app's own store (loaded through Vite for the TS sources).
const vite = await createServer({ root: join(dirname(fileURLToPath(import.meta.url)), '..'), server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
let herd;
try {
  const { buildHerdBackup } = await vite.ssrLoadModule('/e2e-android/herd.ts');
  const t = performance.now();
  herd = await buildHerdBackup({ does: Number(args.does) });
  log(`herd: ${herd.animals} animals, ${herd.events} events, backup ${(herd.zip.length / 1024).toFixed(0)} KiB (generated in ${ms(performance.now() - t)})`);
} finally {
  await vite.close();
}
if (args.out) {
  writeFileSync(args.out, herd.zip);
  log(`written to ${args.out}`);
  process.exit(0);
}

// 2. On the device.
async function launch() {
  adb('shell', 'am', 'force-stop', APP);
  // On a fresh install the app asks for notifications at start; the dialog pauses the WebView.
  try {
    adb('shell', 'pm', 'grant', APP, 'android.permission.POST_NOTIFICATIONS');
  } catch {
    // Android 12 and older have no such permission.
  }
  const started = adb('shell', 'am', 'start', '-W', '-n', `${APP}/.MainActivity`);
  const totalTime = Number(/TotalTime: (\d+)/.exec(started)?.[1]);
  let pid = '';
  for (let i = 0; i < 30 && !pid; i++) {
    pid = adb('shell', 'pidof', APP);
    if (!pid) await wait(200);
  }
  adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
  for (let i = 0; i < 100; i++) {
    try {
      const browser = await chromium.connectOverCDP(`http://localhost:${PORT}`);
      const page = browser.contexts()[0]?.pages()[0];
      if (page) return { browser, page, totalTime };
      await browser.close();
    } catch {
      // The WebView isn't up yet.
    }
    await wait(200);
  }
  throw new Error('The app WebView did not start');
}

/** The farm:* timings recorded by FarmStore, and when the last projection ended (= store ready). */
const timings = (page) =>
  page.evaluate(() => {
    const entries = performance.getEntriesByType('measure').filter((e) => e.name.startsWith('farm:'));
    const last = (name) => entries.findLast((e) => e.name === `farm:${name}`);
    const project = last('project');
    return {
      open: last('open')?.duration,
      load_events: last('load_events')?.duration,
      project: project?.duration,
      ready: project ? project.startTime + project.duration : undefined,
      validate: last('validate')?.duration,
      persist: last('persist')?.duration,
    };
  });

const forceEnglish = (page) => page.evaluate(() => localStorage.setItem('farm-register.language', 'en'));

adb('shell', 'pm', 'clear', APP);
let { browser, page } = await launch();
await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 60_000 });
await forceEnglish(page);
await page.reload();
await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 60_000 });

// Restore the backup through the setup screen's file input, as a farmer would.
const restoreStart = performance.now();
await page.locator('input[type=file][accept*=zip]').evaluate((input, b64) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const transfer = new DataTransfer();
  transfer.items.add(new File([bytes], 'herd.zip', { type: 'application/zip' }));
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}, Buffer.from(herd.zip).toString('base64'));
await page.getByRole('heading', { name: herd.farmName }).first().waitFor({ timeout: 300_000 });
const restore = performance.now() - restoreStart;
const dbBytes = await page.evaluate(async () => (await navigator.storage.estimate()).usage);
log(`restore: ${ms(restore)}, WebView storage used ${((dbBytes ?? 0) / 1024 / 1024).toFixed(1)} MiB`);
await browser.close();

const runs = Number(args.runs);
const starts = [];
for (let r = 0; r < runs; r++) {
  const t = performance.now();
  ({ browser, page } = await launch());
  await page.getByRole('heading', { name: herd.farmName }).first().waitFor({ timeout: 60_000 });
  const wall = performance.now() - t;
  starts.push({ ...(await timings(page)), wall });
  await browser.close();
}

({ browser, page } = await launch());
await page.getByRole('heading', { name: herd.farmName }).first().waitFor({ timeout: 60_000 });
// Again: the WebView writes localStorage lazily, so a force-stop can lose the earlier setting.
await forceEnglish(page);
await page.reload();
await page.getByRole('heading', { name: herd.farmName }).first().waitFor({ timeout: 60_000 });
const saves = [];
for (let r = 0; r < runs; r++) {
  const id = `FR654321${String(90000 + r).padStart(5, '0')}`;
  await page.goto(new URL('/animals/new', page.url()).href);
  await page.getByLabel('Official ID (ear tag)').fill(id);
  await page.getByRole('radio', { name: 'Female', exact: true }).check();
  const t = performance.now();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText(id, { exact: true }).waitFor();
  saves.push({ ...(await timings(page)), wall: performance.now() - t });
}
await browser.close();

const row = (label, xs, key) => `  ${label.padEnd(34)} ${ms(median(xs.map((x) => x[key]).filter((x) => x !== undefined))).padStart(8)}   (${xs.map((x) => ms(x[key])).join(', ')})`;
log(`\ncold start, median of ${runs}:`);
log(row('launch to farm screen (wall)', starts, 'wall'));
log(row('page load to store ready', starts, 'ready'));
log(row('  open the database', starts, 'open'));
log(row('  load the events', starts, 'load_events'));
log(row('  project (animal states)', starts, 'project'));
log(`\nsave (register an animal: 2 events), median of ${runs}:`);
log(row('tap Save to animal shown (wall)', saves, 'wall'));
log(row('  validate', saves, 'validate'));
log(row('  persist (write the database file)', saves, 'persist'));
log(row('  project', saves, 'project'));
log('\nThe app was left in English with the generated herd; `adb shell pm clear com.alexicourieux.farmregister.app` resets it.');
