// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Checks the account tokens in the Android Keystore (ADR 0014), with a debug build, on a test
 * emulator (it edits the device record; --allow-device for a test phone), then removes what it added:
 *   1. the SecureTokens plugin keeps and returns a value, and removes it;
 *   2. a token saved in the device record before ADR 0014 moves to the store at the next start,
 *      and the record keeps the account without it;
 *   3. a background run with the app closed (the hidden page asks over its channel) keeps it;
 *   4. no token reaches the system log;
 *   5. the test account and its token are removed again, even when a check fails.
 *
 *   pnpm android:apk && adb install -r android/app/build/outputs/apk/debug/app-debug.apk
 *   ANDROID_SERIAL=emulator-5554 node e2e-android/secure-tokens.mjs
 */
import { execFileSync } from 'node:child_process';
import { chromium } from '@playwright/test';

const APP = 'com.alexicourieux.farmregister.app';
const PORT = 9335;
const ACCOUNT = { server: 'https://tokens.invalid', user_id: 'secure-tokens-check', email: 'check@example.invalid', display_name: 'Check', token: 'frt_secure_tokens_check' };
const KEY = `token:${ACCOUNT.server}|${ACCOUNT.user_id}`;
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
const pidOf = () => {
  try {
    return adb('shell', 'pidof', APP);
  } catch {
    return '';
  }
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, message) => {
  if (!ok) throw new Error(message);
  process.stdout.write(`ok  ${message}\n`);
};

async function launch() {
  try {
    adb('shell', 'pm', 'grant', APP, 'android.permission.POST_NOTIFICATIONS');
  } catch {
    // Android 12 and older.
  }
  adb('shell', 'am', 'start', '-n', `${APP}/.MainActivity`);
  let pid = '';
  for (let i = 0; i < 30 && !pid; i++) {
    await wait(500);
    pid = pidOf();
  }
  adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
  for (let i = 0; i < 60; i++) {
    try {
      const browser = await chromium.connectOverCDP(`http://localhost:${PORT}`);
      const page = browser.contexts()[0]?.pages()[0];
      if (page) {
        await page.waitForFunction(() => globalThis.Capacitor?.PluginHeaders?.some((p) => p.name === 'SecureTokens'), undefined, { timeout: 20_000 });
        return { browser, page };
      }
      await browser.close();
    } catch {
      // The WebView isn't up yet.
    }
    await wait(500);
  }
  throw new Error('The app WebView did not start');
}

async function stop(browser) {
  await browser.close();
  adb('shell', 'am', 'force-stop', APP);
  await wait(1000);
}

const tokens = (page, method, options) => page.evaluate(([m, o]) => globalThis.Capacitor.Plugins.SecureTokens[m](o), [method, options]);
/** The device record as saved in IndexedDB (FileStore key `device`). */
const readRecord = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('farm-register', 1);
        req.addEventListener('error', () => reject(req.error));
        req.addEventListener('success', () => {
          const get = req.result.transaction('files').objectStore('files').get('device');
          get.addEventListener('success', () => resolve(get.result ?? null));
          get.addEventListener('error', () => reject(get.error));
        });
      }),
  );
const writeRecord = (page, record) =>
  page.evaluate(
    (r) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('farm-register', 1);
        req.addEventListener('error', () => reject(req.error));
        req.addEventListener('success', () => {
          const tx = req.result.transaction('files', 'readwrite', { durability: 'strict' });
          tx.objectStore('files').put(r, 'device');
          tx.addEventListener('complete', () => resolve(true));
          tx.addEventListener('error', () => reject(tx.error));
        });
      }),
    record,
  );

// It edits the device record: an emulator only, unless asked for another device.
const serial = process.env.ANDROID_SERIAL ?? '';
if (!serial.startsWith('emulator-') && !process.argv.includes('--allow-device')) {
  process.stderr.write('Run it on an emulator (ANDROID_SERIAL=emulator-5554), or pass --allow-device for a test phone.\n');
  process.exit(1);
}

/** Removes the test account and entries from whatever the record is now (never an old copy of it). */
async function cleanUp() {
  const { browser, page } = await launch();
  try {
    await page.waitForFunction(() => document.querySelector('header, main, form'), undefined, { timeout: 20_000 });
    const now = await readRecord(page);
    if (now) await writeRecord(page, { ...now, accounts: (now.accounts ?? []).filter((a) => a.user_id !== ACCOUNT.user_id) });
    await tokens(page, 'remove', { key: KEY });
    await tokens(page, 'remove', { key: 'token:roundtrip' });
  } finally {
    await stop(browser);
  }
}

let { browser, page } = await launch();
try {

// 1. The plugin.
await tokens(page, 'set', { key: 'token:roundtrip', value: 'secret-1' });
check((await tokens(page, 'getAll')).values['token:roundtrip'] === 'secret-1', 'the plugin keeps a value and gives it back');
await tokens(page, 'remove', { key: 'token:roundtrip' });
check(!('token:roundtrip' in (await tokens(page, 'getAll')).values), 'the plugin removes it');

// 2. A token in the record, as saved before ADR 0014.
await page.waitForFunction(() => document.querySelector('header, main, form'), undefined, { timeout: 20_000 });
const original = await readRecord(page);
check(original && typeof original.device_id === 'string', 'the device record is there');
const legacy = { ...original, accounts: [...(original.accounts ?? []).filter((a) => a.user_id !== ACCOUNT.user_id), ACCOUNT] };
await stop(browser);
({ browser, page } = await launch());
// Written before the app reads it: stop the page's own writes by reloading right after.
await writeRecord(page, legacy);
await stop(browser);
({ browser, page } = await launch());
await page.waitForFunction(() => document.querySelector('header, main, form'), undefined, { timeout: 20_000 });
await wait(1500);
let record = await readRecord(page);
const saved = (record.accounts ?? []).find((a) => a.user_id === ACCOUNT.user_id);
check(saved && !('token' in saved), 'after a restart the record keeps the account without its token');
check(!JSON.stringify(record).includes(ACCOUNT.token), 'no token is left in the device record');
check((await tokens(page, 'getAll')).values[KEY] === ACCOUNT.token, 'the token is in the Keystore-backed store');

// 3. A background run with the app closed: the hidden page reads tokens over its channel.
await browser.close();
adb('shell', 'input', 'keyevent', 'KEYCODE_HOME');
await wait(1500);
adb('shell', 'am', 'kill', APP);
await wait(1500);
adb('logcat', '-c', '-b', 'main');
adb('shell', 'am', 'broadcast', '-n', `${APP}/.DebugBackgroundSyncReceiver`);
let log = '';
for (let i = 0; i < 150 && !/sync finished/.test(log); i++) {
  await wait(1000);
  log = adb('logcat', '-d', '-s', 'FarmBackgroundSync:*', 'FarmSecureTokens:*');
}
check(/hidden page started/.test(log) && /sync finished: done/.test(log), 'the hidden page ran and finished');
check(/secure store: secrets\.getAll$/m.test(log) && !/refused|FarmSecureTokens/.test(log), 'the hidden page read the tokens over its channel');
({ browser, page } = await launch());
await page.waitForFunction(() => document.querySelector('header, main, form'), undefined, { timeout: 20_000 });
record = await readRecord(page);
check((record.accounts ?? []).some((a) => a.user_id === ACCOUNT.user_id) && (await tokens(page, 'getAll')).values[KEY] === ACCOUNT.token, 'the account and its token are still there afterwards');

// 4. No token in the system log (Capacitor's bridge logs plugin calls unless turned off).
check(!adb('logcat', '-d').includes(ACCOUNT.token), 'no token in the system log');
} finally {
  await browser.close().catch(() => undefined);
  adb('shell', 'am', 'force-stop', APP);
  await wait(1000);
  await cleanUp();
}

// 5. Back as it was.
({ browser, page } = await launch());
await page.waitForFunction(() => document.querySelector('header, main, form'), undefined, { timeout: 20_000 });
const after = await readRecord(page);
check(!(after.accounts ?? []).some((a) => a.user_id === ACCOUNT.user_id) && !(KEY in (await tokens(page, 'getAll')).values), 'the test account is removed');
await browser.close();
adb('forward', '--remove', `tcp:${PORT}`);
