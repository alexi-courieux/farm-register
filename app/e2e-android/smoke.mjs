// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Smoke test of the Android app on a device or emulator: drives its WebView with Playwright
 * over the Chrome DevTools protocol (debug builds allow it). It sets up a farm if needed,
 * registers a goat, restarts the app and checks the goat is still there, then that a backup
 * opens the share sheet (the WebView ignores browser downloads). The app follows the phone's
 * language, so the test switches it to English and puts the previous choice back at the end.
 *
 *   pnpm android:apk && adb install -r android/app/build/outputs/apk/debug/app-debug.apk
 *   node e2e-android/smoke.mjs
 */
import { execFileSync } from 'node:child_process';
import { chromium } from '@playwright/test';

const APP = 'com.alexicourieux.farmregister.app';
const PORT = 9333;
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8' }).trim();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
  adb('shell', 'am', 'force-stop', APP);
  // On a fresh install the app asks for notifications at start; the dialog pauses the WebView.
  try {
    adb('shell', 'pm', 'grant', APP, 'android.permission.POST_NOTIFICATIONS');
  } catch {
    // Android 12 and older have no such permission.
  }
  adb('shell', 'am', 'start', '-n', `${APP}/.MainActivity`);
  let pid = '';
  for (let i = 0; i < 30 && !pid; i++) {
    await wait(500);
    pid = adb('shell', 'pidof', APP);
  }
  adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
  for (let i = 0; i < 60; i++) {
    try {
      const browser = await chromium.connectOverCDP(`http://localhost:${PORT}`);
      const page = browser.contexts()[0]?.pages()[0];
      if (page) return { browser, page };
      await browser.close();
    } catch {
      // The WebView isn't up yet.
    }
    await wait(500);
  }
  throw new Error('The app WebView did not start');
}

const step = async (name, fn) => {
  const t = Date.now();
  await fn();
  process.stdout.write(`ok  ${name} (${Date.now() - t} ms)\n`);
};

const LANGUAGE_KEY = 'farm-register.language';
let { browser, page } = await launch();
await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 60_000 });
const savedLanguage = await page.evaluate((key) => localStorage.getItem(key), LANGUAGE_KEY);
const restoreLanguage = (p) =>
  p.evaluate(([key, value]) => {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  }, [LANGUAGE_KEY, savedLanguage]);
// Called after each launch: the WebView writes localStorage lazily, so a force-stop can lose it.
async function useEnglish(p) {
  await p.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 60_000 });
  if ((await p.evaluate((key) => localStorage.getItem(key), LANGUAGE_KEY)) === 'en') return;
  await p.evaluate((key) => localStorage.setItem(key, 'en'), LANGUAGE_KEY);
  await p.reload();
  await p.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 60_000 });
}
await useEnglish(page);
try {
  if (await page.getByLabel('Farm name').count()) {
    await step('set up the farm', async () => {
      await page.getByLabel('Farm name').fill('La Chèvrerie');
      await page.getByRole('checkbox', { name: 'Goat' }).check();
      await page.getByLabel('Your name').fill('Alex');
      await page.getByRole('button', { name: 'Start' }).click();
      await page.getByRole('heading', { name: 'La Chèvrerie' }).waitFor();
    });
  }
  const id = `FR123456${String(Date.now() % 100000).padStart(5, '0')}`;
  await step(`register a goat (${id})`, async () => {
    await page.goto(new URL('/animals/new', page.url()).href);
    await page.getByLabel('Official ID (ear tag)').fill(id);
    await page.getByRole('radio', { name: 'Female', exact: true }).check();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByText(id, { exact: true }).waitFor();
  });
  await browser.close();

  ({ browser, page } = await launch());
  await useEnglish(page);
  await step('still there after the app was killed and restarted', async () => {
    const find = page.getByRole('searchbox', { name: 'Find an animal' });
    await find.fill(id, { timeout: 60_000 });
    await find.press('Enter');
    await page.getByText(id, { exact: true }).waitFor();
  });
  await step('a backup opens the share sheet', async () => {
    adb('shell', 'run-as', APP, 'find', 'cache', '-name', "'*.zip'", '-delete');
    await page.goto(new URL('/settings', page.url()).href);
    await page.getByRole('button', { name: 'Download a full backup' }).click();
    const shareSheetOpen = () => /topResumedActivity=.*Chooser/.test(adb('shell', 'dumpsys', 'activity', 'activities'));
    for (let i = 0; i < 20 && !shareSheetOpen(); i++) await wait(500);
    if (!/\.zip/.test(adb('shell', 'run-as', APP, 'ls', 'cache'))) throw new Error('No backup file written');
    if (!shareSheetOpen()) throw new Error('The share sheet did not open');
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
  });
} finally {
  // Put the language back even when a step failed.
  await restoreLanguage(page).catch(() => {});
  await browser.close().catch(() => {});
}
