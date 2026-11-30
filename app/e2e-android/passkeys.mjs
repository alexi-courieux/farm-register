// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Checks the Passkeys plugin (ADR 0015) in a debug build, on an emulator or test phone:
 *   1. the plugin is there, and Credential Manager is available (Android 9 or later);
 *   2. making or using a passkey for a server that doesn't link the app (no assetlinks.json naming
 *      it) is refused with a WebAuthn error name the page understands, and the app keeps running;
 *   3. the request (it holds the person's email) doesn't reach the system log.
 * A full sign-in needs a server on a public https address whose assetlinks.json names this
 * build's signing key (FARM_ANDROID_CERT_SHA256): Android checks the link with Google.
 *
 *   pnpm android:apk && adb install -r android/app/build/outputs/apk/debug/app-debug.apk
 *   node e2e-android/passkeys.mjs
 */
import { execFileSync } from 'node:child_process';
import { chromium } from '@playwright/test';

const APP = 'com.alexicourieux.farmregister.app';
const PORT = 9336;
const EMAIL = 'passkey-check@example.invalid';
const RP = 'farm.invalid';
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, message) => {
  if (!ok) throw new Error(message);
  process.stdout.write(`ok  ${message}\n`);
};
const pidOf = () => {
  try {
    return adb('shell', 'pidof', APP);
  } catch {
    return '';
  }
};

adb('shell', 'am', 'force-stop', APP);
adb('logcat', '-c');
adb('shell', 'am', 'start', '-n', `${APP}/.MainActivity`);
let pid = '';
for (let i = 0; i < 30 && !pid; i++) {
  await wait(500);
  pid = pidOf();
}
adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
let browser;
let page;
for (let i = 0; i < 60 && !page; i++) {
  try {
    browser = await chromium.connectOverCDP(`http://localhost:${PORT}`);
    page = browser.contexts()[0]?.pages()[0];
    if (!page) await browser.close();
  } catch {
    // The WebView isn't up yet.
  }
  if (!page) await wait(500);
}
if (!page) throw new Error('The app WebView did not start');

try {
  await page.waitForFunction(() => globalThis.Capacitor?.PluginHeaders?.some((p) => p.name === 'Passkeys'), undefined, { timeout: 20_000 });
  check(true, 'the Passkeys plugin is registered');
  const { available } = await page.evaluate(() => globalThis.Capacitor.Plugins.Passkeys.isAvailable());
  check(available === true, 'Credential Manager is available');

  const challenge = 'Y2hhbGxlbmdlLWZvci10aGUtY2hlY2stMDEyMzQ1Njc4OQ';
  const creation = {
    challenge,
    rp: { id: RP, name: 'Farm Register' },
    user: { id: 'dXNlci1oYW5kbGUtY2hlY2s', name: EMAIL, displayName: 'Check' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    timeout: 30000,
    authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
    attestation: 'none',
  };
  const request = { challenge, rpId: RP, timeout: 30000, userVerification: 'required' };
  // Google's sheet may open (no Google account, or nothing to offer) and wait for a person:
  // Back closes it, which the page sees as a cancellation.
  const call = async (method, options) => {
    const answer = page.evaluate(
      async ([m, o]) => {
        try {
          await globalThis.Capacitor.Plugins.Passkeys[m]({ requestJson: JSON.stringify(o) });
          return { ok: true };
        } catch (e) {
          return { ok: false, code: e.code, message: e.message };
        }
      },
      [method, options],
    );
    for (let i = 0; i < 3; i++) {
      const done = await Promise.race([answer.then(() => true), wait(4000).then(() => false)]);
      if (done) break;
      adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
    }
    return answer;
  };
  const names = ['SecurityError', 'NotAllowedError', 'NotSupportedError', 'UnknownError', 'AbortError'];
  const made = await call('create', creation);
  check(!made.ok && names.includes(made.code), `making a passkey for a server that doesn't link the app is refused (${made.code}: ${made.message})`);
  const used = await call('get', request);
  check(!used.ok && names.includes(used.code), `using one is refused too (${used.code}: ${used.message})`);
  check(pidOf() === pid, 'the app is still running');
  check(!adb('logcat', '-d').includes(EMAIL), "the request (the person's email) isn't in the system log");
} finally {
  await browser?.close().catch(() => undefined);
  adb('forward', '--remove', `tcp:${PORT}`);
}
