// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Roadmap Phase 6 "E2E tests": an owner, an employee and a vet on three browsers against the
 * real server. A farm started offline goes on the server; the others join by invitation link;
 * an employee's offline sale is refused on sync and shown for review; the vet's treatment is
 * accepted; everyone converges; an expired vet loses access; a removed member's copy is wiped.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { go, openAnimal, registerGoat, setUpGoatFarm } from '../e2e/helpers';

const SERVER = process.env['FARM_E2E_SERVER'] ?? '';
test.skip(!SERVER, 'needs the end-to-end server: pnpm test:sync');

const stamp = Date.now();
const emails = { owner: `alex-${stamp}@example.org`, sam: `sam-${stamp}@example.org`, vet: `vet-${stamp}@example.org` };

/** How many emails each address had when its last code was read: the next code must come in a newer one. */
const mailsSeen = new Map<string, number>();

/** The code from the next email to this address (emails go out in the background, so it waits). */
async function mailCode(page: Page, to: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const res = await page.request.get(`${SERVER}/e2e/mail?to=${encodeURIComponent(to)}`);
    if (res.ok()) {
      const body = (await res.json()) as { code?: string; count: number };
      if (body.code && body.count > (mailsSeen.get(to) ?? 0)) {
        mailsSeen.set(to, body.count);
        return body.code;
      }
    }
    await page.waitForTimeout(100);
  }
  throw new Error(`no code for ${to}`);
}

/** Fills the sign-in form (server, email, optional name), then the emailed code. */
async function signIn(page: Page, email: string, submit: string, name?: string) {
  await page.getByLabel('Server address').fill(SERVER);
  await page.getByLabel('Email address').fill(email);
  if (name) await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.getByLabel('Code from the email').fill(await mailCode(page, email));
  await page.getByRole('button', { name: submit }).click();
}

async function syncNow(page: Page) {
  await go(page, 'Settings');
  const section = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Online sharing and copy' }) });
  await section.getByRole('button', { name: 'Sync now' }).click();
  await expect(section.getByRole('button', { name: 'Sync now' })).toBeEnabled();
}

async function makeInvitation(owner: Page, role: string, until?: string): Promise<string> {
  await owner.goto('/members');
  await owner.getByLabel('Role', { exact: true }).last().selectOption({ label: role });
  if (until) await owner.getByLabel('Access until (optional)').fill(until);
  await owner.getByRole('button', { name: 'Make an invitation link' }).click();
  return (await owner.locator('.font-mono').first().textContent()) ?? '';
}

/**
 * Joins with an invitation: pasted as the whole link in "Join a farm" (the link says which
 * server, so the server field stays hidden), or opened as a link to the app (/join#token=…).
 */
async function join(browser: Browser, link: string, email: string, name: string, how: 'paste' | 'open'): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  if (how === 'paste') {
    await page.goto('/');
    await page.getByRole('radio', { name: /Join a farm/ }).check();
    await page.getByLabel('Invitation code or link').fill(link);
    await expect(page.getByText(/Advanced: server \(127.0.0.1:8099\)/)).toBeVisible();
    await expect(page.getByLabel('Server address')).toBeHidden();
  } else {
    await page.goto(`/join${new URL(link).hash}`);
    await expect(page.getByRole('radio', { name: /Join a farm/ })).toBeChecked();
    await expect(page.getByLabel('Invitation code or link')).not.toHaveValue('');
    // No server known on this device yet: the field is open to type it.
    await page.getByLabel('Server address').fill(SERVER);
  }
  await page.getByRole('button', { name: 'Continue' }).click();
  // The invitation comes first; then the email, a code, and the farm opens.
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.getByLabel('Code from the email').fill(await mailCode(page, email));
  await page.getByRole('button', { name: 'Join the farm' }).click();
  await expect(page.getByRole('heading', { name: 'La Chèvrerie' })).toBeVisible();
  return page;
}

/** Blanchette's history as one device shows it: each entry's date and author. */
const historyOn = async (page: Page) => {
  await openAnimal(page, 'Blanchette');
  return page.getByText(/ · by /).allTextContents();
};

test('phase 6: owner, employee and vet on three devices', async ({ page: owner, browser }) => {
  test.setTimeout(180_000);
  const today = new Date().toLocaleDateString('sv');

  await test.step('the owner starts offline-first, then puts the farm on the server', async () => {
    await setUpGoatFarm(owner);
    await owner.getByRole('link', { name: 'Register an animal' }).click();
    await registerGoat(owner, 'Blanchette', 'FR12345600001', 'Female', false);
    await go(owner, 'Settings');
    await expect(owner.getByText('This farm is only on this device.', { exact: false }).first()).toBeVisible();
    await owner.getByRole('button', { name: 'Put the farm online' }).click();
    await signIn(owner, emails.owner, 'Put the farm online');
    await expect(owner.getByText('Up to date with the server.')).toBeVisible();
    await expect(owner.getByRole('link', { name: 'Synced' })).toBeVisible();
  });

  let sam: Page;
  let vet: Page;
  await test.step('Sam and the vet join with invitation links', async () => {
    sam = await join(browser, await makeInvitation(owner, 'Owner'), emails.sam, 'Sam', 'paste');
    vet = await join(browser, await makeInvitation(owner, 'Vet', today), emails.vet, 'Dr Martin', 'open');
    for (const p of [sam, vet]) {
      await go(p, 'Animals');
      await expect(p.getByRole('link', { name: /Blanchette/ })).toBeVisible();
    }
  });

  await test.step('the owner, on a new device, types their email where the code goes: signed in, farm listed', async () => {
    const page = await (await browser.newContext()).newPage();
    await page.goto('/');
    await page.getByRole('radio', { name: /Join a farm/ }).check();
    await page.getByLabel('Invitation code or link').fill(emails.owner);
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByLabel('Email address')).toHaveValue(emails.owner);
    await page.getByLabel('Server address').fill(SERVER);
    await page.getByRole('button', { name: 'Email me a code' }).click();
    await page.getByLabel('Code from the email').fill(await mailCode(page, emails.owner));
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('button', { name: /La Chèvrerie/ }).click();
    await expect(page.getByRole('heading', { name: 'La Chèvrerie' })).toBeVisible();
    await page.context().close();
  });

  await test.step("Sam's offline sale is refused once the owner made Sam an employee", async () => {
    await sam.context().setOffline(true);
    await owner.goto('/members');
    const row = owner.getByRole('listitem').filter({ hasText: 'Sam' });
    await row.getByLabel('Role').selectOption({ label: 'Employee' });
    await row.getByRole('button', { name: 'Save' }).click();
    await expect(owner.getByText('Saved.')).toBeVisible();

    // Sam's phone hasn't heard of it: Sam can still record a sale, offline.
    await openAnimal(sam, 'Blanchette');
    await sam.getByRole('link', { name: 'Exit (sale, death…)' }).click();
    await sam.getByLabel('Cause').selectOption({ label: 'Sale' });
    await sam.getByRole('button', { name: 'Save', exact: true }).click();
    await sam.getByRole('button', { name: 'Confirm the exit' }).click();
    await expect(sam.getByText('Left', { exact: true })).toBeVisible();
    await expect(sam.getByRole('link', { name: /Offline/ })).toBeVisible();
    await expect(sam.getByRole('link', { name: /Offline/ })).toContainText('1 waiting');

    await sam.context().setOffline(false);
    await syncNow(sam);
    await sam.getByRole('link', { name: '1 to review' }).click();
    await expect(sam.getByText("wasn't allowed")).toBeVisible();
    // Out of the register: Blanchette is back on the farm on Sam's phone, and Sam can't sell any more.
    await openAnimal(sam, 'Blanchette');
    await expect(sam.getByText('Left', { exact: true })).toHaveCount(0);
  });

  await test.step("the vet's treatment is accepted and everyone converges", async () => {
    await openAnimal(vet, 'Blanchette');
    await vet.getByRole('link', { name: 'Treatment' }).click();
    await vet.getByLabel('Product').fill('Oxytetracycline');
    await vet.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(vet.getByText('Oxytetracycline').first()).toBeVisible();
    await syncNow(vet);
    await expect(vet.getByText('Up to date with the server.')).toBeVisible();

    for (const p of [owner, sam]) {
      await syncNow(p);
      await openAnimal(p, 'Blanchette');
      await expect(p.getByText('Oxytetracycline').first()).toBeVisible();
      await expect(p.getByText('by Dr Martin').first()).toBeVisible();
    }
    const ownerHistory = await historyOn(owner);
    expect(ownerHistory.filter((h) => h.endsWith('by Dr Martin'))).toHaveLength(1);
    expect(await historyOn(sam)).toEqual(ownerHistory);
    expect(await historyOn(vet)).toEqual(ownerHistory);
  });

  await test.step('the vet loses access when the visit is over', async () => {
    await owner.request.post(`${SERVER}/e2e/clock?advance=72h`);
    await syncNow(vet);
    await expect(vet.getByRole('link', { name: 'Record', exact: true })).toHaveCount(0);
    await owner.request.post(`${SERVER}/e2e/clock?advance=-72h`);
  });

  await test.step("a removed member's copy is deleted at the next connection", async () => {
    await owner.goto('/members');
    await owner.getByRole('listitem').filter({ hasText: 'Sam' }).getByRole('button', { name: 'Remove' }).click();
    await owner.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(owner.getByText('Sam no longer has access to the farm.')).toBeVisible();
    // The sync deletes the farm from Sam's browser, settings page included.
    await go(sam, 'Settings');
    await sam.locator('section').filter({ has: sam.getByRole('heading', { name: 'Online sharing and copy' }) }).getByRole('button', { name: 'Sync now' }).click();
    await expect(sam.getByText('Your access to La Chèvrerie was removed.')).toBeVisible();
    await expect(sam.getByRole('radio', { name: /Start a farm on this device/ })).toBeVisible();
  });
});
