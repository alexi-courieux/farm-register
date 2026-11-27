// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Checks the background sync on a device (ADR 0011), with a debug build:
 *   1. the Settings switch reaches Android (off cancels the job, on schedules it);
 *   2. a run while the app is in memory syncs in the app's own page;
 *   3. a run while the app's process is gone syncs in the hidden page;
 *   4. the app opens normally afterwards (the storage lock is free).
 * Each run reports counts only; with no farm online on the device, `farms` is 0.
 *
 *   pnpm android:apk && adb install -r android/app/build/outputs/apk/debug/app-debug.apk
 *   node e2e-android/background.mjs
 */
import { execFileSync } from 'node:child_process';
import { chromium } from '@playwright/test';

const APP = 'com.alexicourieux.farmregister.app';
const PORT = 9334;
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
/** The app's process id, or '' (pidof fails when there is none). */
const pidOf = () => {
  try {
    return adb('shell', 'pidof', APP);
  } catch {
    return '';
  }
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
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
    pid = pidOf();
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

const plugin = (page, method, options) => page.evaluate(([m, o]) => globalThis.Capacitor.registerPlugin('BackgroundSync')[m](o), [method, options]);
/** A job registered now (not one in the history lines of the dump). */
const jobScheduled = () => /^\s+JOB \S+: \S+ #BackgroundSyncWorker#@androidx\.work\.systemjobscheduler@com\.alexicourieux\.farmregister\.app\//m.test(adb('shell', 'dumpsys', 'jobscheduler', APP));

/** Starts one run of the job now and returns what it logged (a run stops after 2 minutes at most). */
async function runJob() {
  adb('logcat', '-c');
  adb('shell', 'am', 'broadcast', '-n', `${APP}/.DebugBackgroundSyncReceiver`);
  for (let i = 0; i < 150; i++) {
    await wait(1000);
    const log = adb('logcat', '-d', '-s', 'FarmBackgroundSync:*');
    const finished = log.match(/sync finished: (\w+) farms=(\d+) synced=(\d+) offline=(\d+) failed=(\d+)/);
    if (finished) {
      const [status, farms, synced, offline, failed] = [finished[1], ...finished.slice(2).map(Number)];
      return { log, result: { status, farms, synced, offline, failed } };
    }
  }
  throw new Error(`The background sync did not finish:\n${adb('logcat', '-d', '-s', 'FarmBackgroundSync:*')}`);
}

const check = (ok, message) => {
  if (!ok) throw new Error(message);
  process.stdout.write(`ok  ${message}\n`);
};

let { browser, page } = await launch();
await page.waitForFunction(() => globalThis.Capacitor?.PluginHeaders?.some((p) => p.name === 'BackgroundSync'));

// On by default (BackgroundSync.isEnabled); an interrupted run of this script may have left it off.
await plugin(page, 'setEnabled', { enabled: false });
await wait(1000);
check(!jobScheduled() && (await plugin(page, 'isEnabled')).enabled === false, 'switching it off cancels the job');
await plugin(page, 'setEnabled', { enabled: true });
await wait(1000);
check(jobScheduled(), 'switching it on schedules the job');

const inApp = await runJob();
check(inApp.result.status === 'done' && !inApp.log.includes('hidden page started'), `with the app in memory, its page syncs: ${JSON.stringify(inApp.result)}`);

// Close the app as Android does when it needs the memory: the process goes, the job stays.
await browser.close();
adb('shell', 'input', 'keyevent', 'KEYCODE_HOME');
await wait(1500);
adb('shell', 'am', 'kill', APP);
await wait(1500);
check(!pidOf(), 'the app process is gone');

const hidden = await runJob();
check(hidden.result.status === 'done' && hidden.log.includes('hidden page started'), `with the app closed, the hidden page syncs: ${JSON.stringify(hidden.result)}`);

({ browser, page } = await launch());
await page.waitForFunction(() => document.querySelector('header, main, form'), undefined, { timeout: 20_000 });
check(true, 'the app opens afterwards');
await browser.close();
