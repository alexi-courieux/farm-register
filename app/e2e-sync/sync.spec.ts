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

async function mailCode(page: Page, to: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const res = await page.request.get(`${SERVER}/e2e/mail?to=${encodeURIComponent(to)}`);
    if (res.ok()) {
      const body = (await res.json()) as { code?: string };
      if (body.code) return body.code;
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
  await page.getByRole('button', { name: 'Sync now' }).click();
  await expect(page.getByRole('button', { name: 'Sync now' })).toBeEnabled();
}

async function makeInvitation(owner: Page, role: string, until?: string): Promise<string> {
  await owner.goto('/members');
  await owner.getByLabel('Role', { exact: true }).last().selectOption({ label: role });
  if (until) await owner.getByLabel('Access until (optional)').fill(until);
  await owner.getByRole('button', { name: 'Make an invitation link' }).click();
  const link = await owner.locator('.font-mono').first().textContent();
  return new URLSearchParams(new URL(link ?? '').hash.slice(1)).get('token') ?? '';
}

async function join(browser: Browser, token: string, email: string, name: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`/join#token=${encodeURIComponent(token)}`);
  await expect(page.getByRole('radio', { name: /Join a farm/ })).toBeChecked();
  // The invitation from the link is accepted right after sign-in.
  await signIn(page, email, 'Sign in', name);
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
    sam = await join(browser, await makeInvitation(owner, 'Owner'), emails.sam, 'Sam');
    vet = await join(browser, await makeInvitation(owner, 'Vet', today), emails.vet, 'Dr Martin');
    for (const p of [sam, vet]) {
      await go(p, 'Animals');
      await expect(p.getByRole('link', { name: /Blanchette/ })).toBeVisible();
    }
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
    owner.once('dialog', (d) => void d.accept());
    await owner.getByRole('listitem').filter({ hasText: 'Sam' }).getByRole('button', { name: 'Remove' }).click();
    await expect(owner.getByText('Sam no longer has access to the farm.')).toBeVisible();
    // The sync deletes the farm from Sam's browser, settings page included.
    await go(sam, 'Settings');
    await sam.getByRole('button', { name: 'Sync now' }).click();
    await expect(sam.getByText('Your access to La Chèvrerie was removed.')).toBeVisible();
    await expect(sam.getByRole('radio', { name: /Start a farm on this device/ })).toBeVisible();
  });
});
