// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Passkeys (ADR 0015) in the web app, against the real server, with Chrome's virtual
 * authenticator standing in for a fingerprint: the owner adds one (confirmed by an emailed code),
 * signs in with it on a new device without any email, uses it to sign out a lost device, then
 * removes it.
 */
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { go, setUpGoatFarm } from '../e2e/helpers';

const SERVER = process.env['FARM_E2E_SERVER'] ?? '';
test.skip(!SERVER, 'needs the end-to-end server: pnpm test:sync');
// A passkey belongs to the server's host name; the app runs on localhost too.
const PK_SERVER = SERVER.replace('127.0.0.1', 'localhost');
const email = `pk-${Date.now()}@example.org`;

/** A platform authenticator that always answers "fingerprint OK". */
async function addAuthenticator(page: Page): Promise<{ cdp: CDPSession; id: string }> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return { cdp, id: authenticatorId };
}

interface Mail {
  subject?: string;
  code?: string;
  count: number;
}

async function lastMail(page: Page): Promise<Mail> {
  const res = await page.request.get(`${SERVER}/e2e/mail?to=${encodeURIComponent(email)}`);
  return res.ok() ? ((await res.json()) as Mail) : { count: 0 };
}

/** Waits for a newer email than `after` whose subject matches (emails go out in the background). */
async function nextMail(page: Page, after: number, subject: RegExp): Promise<Mail> {
  for (let i = 0; i < 50; i++) {
    const m = await lastMail(page);
    if (m.count > after && subject.test(m.subject ?? '')) return m;
    await page.waitForTimeout(100);
  }
  throw new Error(`no email matching ${subject} to ${email}`);
}

const syncSection = (page: Page) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Online sharing and copy' }) });

async function openSignIn(page: Page) {
  await page.goto('/');
  await page.getByRole('radio', { name: /Join a farm/ }).check();
  await page.getByLabel('Invitation code or link').fill(email);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Server address').fill(PK_SERVER);
}

test('passkeys: add one, sign in with it on a new device, sign out a lost one, remove it', async ({ page: owner, browser }) => {
  test.setTimeout(120_000);
  const ownerKey = await addAuthenticator(owner);

  await test.step('the owner puts a farm online with an emailed code', async () => {
    await setUpGoatFarm(owner);
    await go(owner, 'Settings');
    await owner.getByRole('button', { name: 'Put the farm online' }).click();
    await owner.getByLabel('Server address').fill(PK_SERVER);
    await owner.getByLabel('Email address').fill(email);
    await owner.getByRole('button', { name: 'Email me a code' }).click();
    await owner.getByLabel('Code from the email').fill((await nextMail(owner, 0, /sign-in code|code/i)).code ?? '');
    await owner.getByRole('button', { name: 'Put the farm online' }).click();
    await expect(owner.getByText('Up to date with the server.')).toBeVisible();
  });

  await test.step('adding a passkey takes an emailed code too (the device alone is not enough)', async () => {
    const section = syncSection(owner);
    await section.getByRole('button', { name: 'Passkeys of this account' }).click();
    await expect(section.getByText('No passkey yet.')).toBeVisible();
    const before = (await lastMail(owner)).count;
    await section.getByRole('button', { name: 'Add a passkey on this device' }).click();
    const codeMail = await nextMail(owner, before, /add a passkey/i);
    await section.getByLabel('Code from the email').fill(codeMail.code ?? '');
    await section.getByRole('button', { name: 'Add a passkey on this device' }).click();
    await expect(section.getByText('Passkey added.', { exact: false })).toBeVisible();
    await nextMail(owner, codeMail.count, /passkey was added/i);
    const { credentials } = await ownerKey.cdp.send('WebAuthn.getCredentials', { authenticatorId: ownerKey.id });
    expect(credentials).toHaveLength(1);
  });

  // The same passkey, synced to another browser (as a phone's passkey manager does).
  const laptop = await (await browser.newContext()).newPage();
  const laptopKey = await addAuthenticator(laptop);
  const { credentials } = await ownerKey.cdp.send('WebAuthn.getCredentials', { authenticatorId: ownerKey.id });
  await laptopKey.cdp.send('WebAuthn.addCredential', { authenticatorId: laptopKey.id, credential: credentials[0]! });

  await test.step('on a new device, "Sign in with a passkey": no email needed', async () => {
    const before = (await lastMail(laptop)).count;
    await openSignIn(laptop);
    await laptop.getByRole('button', { name: 'Sign in with a passkey' }).click();
    await laptop.getByRole('button', { name: /La Chèvrerie/ }).click();
    await expect(laptop.getByRole('heading', { name: 'La Chèvrerie' })).toBeVisible();
    expect((await lastMail(laptop)).count).toBe(before);
  });

  await test.step('the owner signs the laptop out with the passkey, not a code', async () => {
    // The copy kept counting on the laptop; a copy whose counter lags looks cloned and is refused.
    // Synced passkeys report 0 and never lag; here the owner's copy moves ahead instead.
    const [mine] = (await ownerKey.cdp.send('WebAuthn.getCredentials', { authenticatorId: ownerKey.id })).credentials;
    await ownerKey.cdp.send('WebAuthn.removeCredential', { authenticatorId: ownerKey.id, credentialId: mine!.credentialId });
    await ownerKey.cdp.send('WebAuthn.addCredential', { authenticatorId: ownerKey.id, credential: { ...mine!, signCount: 1000 } });
    const before = (await lastMail(owner)).count;
    await owner.reload();
    const section = syncSection(owner);
    await section.getByRole('button', { name: 'Devices signed in to this account' }).click();
    // One other device: one "Sign out" (the account's own row holds the list of its devices).
    await expect(section.getByRole('button', { name: 'Sign out', exact: true })).toHaveCount(1);
    await section.getByRole('button', { name: 'Sign out', exact: true }).click();
    await owner.getByRole('button', { name: 'Confirm with a passkey' }).click();
    await expect(section.getByText(/is signed out\./)).toBeVisible();
    // Only the notice: no code was asked.
    const notice = await nextMail(owner, before, /device was signed out/i);
    expect(notice.count).toBe(before + 1);
  });

  await test.step('removed, the passkey no longer signs in', async () => {
    const section = syncSection(owner);
    await section.getByRole('button', { name: 'Passkeys of this account' }).click();
    await section.getByRole('button', { name: 'Remove', exact: true }).click();
    await owner.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await expect(section.getByText('No passkey yet.')).toBeVisible();

    await openSignIn(laptop);
    await laptop.getByRole('button', { name: 'Sign in with a passkey' }).click();
    await expect(laptop.getByText('This passkey didn’t work.', { exact: false })).toBeVisible();
  });
});
