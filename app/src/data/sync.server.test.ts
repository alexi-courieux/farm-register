// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// @vitest-environment node
/**
 * The sync engine against the real server (ADR 0010). Needs the end-to-end server
 * (server/cmd/farm-register-e2e): `pnpm test:sync` starts it and sets FARM_E2E_SERVER.
 * Skipped otherwise.
 */
import { describe, expect, it } from 'vitest';
import type { Account } from './device.ts';
import { FarmsManager } from './farms.ts';
import { MemoryFileStore } from './files.ts';
import { BUILT_IN_MODULES } from './modules.ts';
import { openSqlJs } from './sql.ts';
import { SyncEngine } from './sync.ts';

const SERVER = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env['FARM_E2E_SERVER'];
const AT = '2025-03-01T10:00:00+01:00';
const animal = (id: string) => ({ kind: 'animal', id });
const registerGoat = (id: string) => ({ type: 'core.subject_registered', occurred_at: AT, subjects: [animal(id)], payload: { species: 'goat', sex: 'female' } });
/** A registration dated now (after any access that just started). */
const registeredNow = () => ({ ...registerGoat(goatId()), occurred_at: new Date().toISOString() });
let n = 0;
const uniqueEmail = (who: string) => `${who}-${Date.now()}-${n++}@example.org`;
const hex = (len: number) => Array.from({ length: len }, () => Math.floor(Math.random() * 16).toString(16)).join('');
const goatId = () => `${hex(8)}-0000-7000-8000-${hex(12)}`;

/** A device: its storage, farms and sync engine. */
async function device() {
  const files = new MemoryFileStore();
  const farms = new FarmsManager({ openDb: (data) => openSqlJs(data), files, modules: BUILT_IN_MODULES });
  await farms.init();
  const sync = new SyncEngine(farms);
  return { files, farms, sync };
}

async function codeFor(email: string): Promise<{ code?: string; invitation?: string }> {
  for (let i = 0; i < 50; i++) {
    const res = await fetch(`${SERVER}/e2e/mail?to=${encodeURIComponent(email)}`);
    if (res.ok) return (await res.json()) as { code?: string; invitation?: string };
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`no email to ${email}`);
}

async function signIn(d: Awaited<ReturnType<typeof device>>, email: string, name?: string, invitation?: string): Promise<Account> {
  const pending = await d.sync.signInStart(SERVER as string, email, invitation ? { invitation } : {});
  const { code } = await codeFor(email);
  return d.sync.signInFinish(pending, code as string, name);
}

/** A goat farm on a device, owner Alex, then put on the server. */
async function ownerWithFarm() {
  const d = await device();
  const store = d.farms.current!;
  await store.setupFarm({ name: 'La Chèvrerie', holding_number: '12345678', country: 'fr', species: ['goat'], owner: { name: 'Alex' } });
  return { ...d, store };
}

describe.skipIf(!SERVER)('sync with the server', () => {
  it('puts a local farm on the server with its history, and a second device joins it', async () => {
    const owner = await ownerWithFarm();
    const doe = goatId();
    expect((await owner.store.appendEvents([registerGoat(doe)])).ok).toBe(true);
    const alexProfile = owner.store.getSnapshot().currentUser!;

    const account = await signIn(owner, uniqueEmail('alex'), 'Alex');
    await owner.sync.connectFarm(owner.store, account, alexProfile.id);
    let s = owner.store.getSnapshot();
    expect(s.syncServer).toBe(SERVER);
    expect(s.pending).toBe(0);
    expect(s.rejected).toEqual([]);
    expect(owner.sync.getStatus().state).toBe('idle');

    // From now on Alex records with the account's id.
    const second = goatId();
    await owner.store.appendEvents([registerGoat(second)]);
    expect(owner.store.getSnapshot().events.at(-1)?.author).toBe(account.user_id);
    await owner.sync.sync();
    expect(owner.store.getSnapshot().pending).toBe(0);

    // Alex's laptop joins: both goats, Alex's name on both entries.
    const laptop = await device();
    const sameAccount = await signIn(laptop, account.email);
    const farms = await laptop.sync.farmsToJoin(sameAccount);
    expect(farms.map((f) => f.farm.name)).toEqual(['La Chèvrerie']);
    await laptop.sync.joinFarm(sameAccount, farms[0]!);
    s = laptop.farms.current!.getSnapshot();
    expect(s.farm).toMatchObject({ name: 'La Chèvrerie', holding_number: '12345678', country: 'fr' });
    expect(s.enabledModules.toSorted()).toEqual(['fr', 'goat']);
    expect(s.projection?.subjects.has(doe)).toBe(true);
    expect(s.projection?.subjects.has(second)).toBe(true);
    expect(s.events.map((e) => s.authorNames[e.author])).toEqual(['Alex', 'Alex']);
  });

  it('sends an employee profile through the owner, then links it to her account', async () => {
    const owner = await ownerWithFarm();
    const marie = await owner.store.addUser({ name: 'Marie', role: 'employee' });
    const alex = owner.store.getSnapshot().currentUser!;
    const account = await signIn(owner, uniqueEmail('alex'), 'Alex');
    await owner.sync.connectFarm(owner.store, account, alex.id);

    // Marie records on the shared phone without an account: the owner's import sends it.
    await owner.store.switchUser(marie.id);
    const kid = goatId();
    await owner.store.appendEvents([registerGoat(kid)]);
    await owner.sync.sync();
    expect(owner.store.getSnapshot().pending).toBe(0);

    // Marie gets an account on the phone: her later entries carry it.
    const email = uniqueEmail('marie');
    const pending = await owner.sync.startProfileLink(owner.store, account, marie.id, email);
    const { code } = await codeFor(email);
    await owner.sync.finishProfileLink(owner.store, account, marie.id, pending, code as string);
    const linked = owner.store.getSnapshot().users.find((u) => u.id === marie.id)!;
    expect(linked.account_id).toBeTruthy();
    expect(linked.access?.role).toBe('employee');
    await owner.store.switchUser(marie.id);
    // Her account's access starts now: an entry dated before it would be refused.
    const now = { ...registerGoat(goatId()), occurred_at: new Date().toISOString() };
    expect((await owner.store.appendEvents([now])).ok).toBe(true);
    await owner.sync.sync();
    expect(owner.store.getSnapshot().pending).toBe(0);
    expect(owner.store.getSnapshot().events.at(-1)?.author).toBe(linked.account_id);

    // Another device sees both of Marie's entries under her name.
    const laptop = await device();
    const again = await signIn(laptop, account.email);
    await laptop.sync.joinFarm(again, (await laptop.sync.farmsToJoin(again))[0]!);
    const s = laptop.farms.current!.getSnapshot();
    const byMarie = s.events.filter((e) => s.authorNames[e.author] === 'Marie');
    expect(byMarie).toHaveLength(2);
  });

  it('keeps an event the server refuses out of the register, for review', async () => {
    const owner = await ownerWithFarm();
    const account = await signIn(owner, uniqueEmail('alex'), 'Alex');
    await owner.sync.connectFarm(owner.store, account, owner.store.getSnapshot().currentUser!.id);
    const doe = goatId();
    await owner.store.appendEvents([registerGoat(doe)]);
    await owner.sync.sync();

    // An employee's phone records a sale offline after the owner narrowed her access.
    const inv = await owner.sync.api(SERVER as string, account.token).invite(owner.store.getSnapshot().farm!.id, { role: 'owner' });
    const phone = await device();
    const emp = await signIn(phone, uniqueEmail('emp'), 'Sam', inv.token);
    await phone.sync.acceptInvitation(emp, inv.token);
    await phone.sync.joinFarm(emp, (await phone.sync.farmsToJoin(emp))[0]!);
    const phoneStore = phone.farms.current!;
    expect(phoneStore.getSnapshot().projection?.subjects.has(doe)).toBe(true);
    await owner.sync.api(SERVER as string, account.token).setMember(owner.store.getSnapshot().farm!.id, emp.user_id, { role: 'employee' });
    // The phone hasn't synced since: it still thinks Sam is an owner.
    const sale = await phoneStore.appendEvents([{ type: 'core.exit', occurred_at: new Date().toISOString(), subjects: [animal(doe)], payload: { cause: 'sale' } }]);
    expect(sale.ok).toBe(true);
    await phone.sync.sync();
    const s = phoneStore.getSnapshot();
    expect(s.rejected).toHaveLength(1);
    expect(s.rejected[0]).toMatchObject({ reason: 'missing_scope', scope: 'sales.write' });
    expect(s.events.some((e) => e.type === 'core.exit')).toBe(false);
    expect(s.projection?.subjects.get(doe)).toMatchObject({ status: 'present' });
    // The phone now knows Sam is an employee.
    expect(s.currentUser?.access?.role).toBe('employee');
    await phoneStore.dismissRejection(s.rejected[0]!.event.id);
    expect(phoneStore.getSnapshot().rejected).toEqual([]);
  });

  it('wipes the farm from a device whose access was removed', async () => {
    const owner = await ownerWithFarm();
    const account = await signIn(owner, uniqueEmail('alex'), 'Alex');
    await owner.sync.connectFarm(owner.store, account, owner.store.getSnapshot().currentUser!.id);
    const farmId = owner.store.getSnapshot().farm!.id;
    const inv = await owner.sync.api(SERVER as string, account.token).invite(farmId, { role: 'vet' });
    const vet = await device();
    const vetAccount = await signIn(vet, uniqueEmail('vet'), 'Dr Vet', inv.token);
    await vet.sync.acceptInvitation(vetAccount, inv.token);
    await vet.sync.joinFarm(vetAccount, (await vet.sync.farmsToJoin(vetAccount))[0]!);
    expect(vet.farms.device.farms.map((f) => f.id)).toEqual([farmId]);

    await owner.sync.api(SERVER as string, account.token).removeMember(farmId, vetAccount.user_id);
    await vet.sync.sync();
    expect(vet.farms.device.farms).toEqual([]);
    expect(vet.farms.getSnapshot().notice).toEqual({ kind: 'farm_removed', name: 'La Chèvrerie' });
    expect(vet.farms.current?.getSnapshot().status).toBe('needs_setup');
    expect([...vet.files.data.keys()].filter((k) => k.startsWith('db'))).toHaveLength(1);
  });

  it("doesn't let a removed employee's unsent entries block the shared phone", async () => {
    const owner = await ownerWithFarm();
    const alex = owner.store.getSnapshot().currentUser!;
    const marie = await owner.store.addUser({ name: 'Marie', role: 'employee' });
    const account = await signIn(owner, uniqueEmail('alex'), 'Alex');
    await owner.sync.connectFarm(owner.store, account, alex.id);
    const email = uniqueEmail('marie');
    const pending = await owner.sync.startProfileLink(owner.store, account, marie.id, email);
    await owner.sync.finishProfileLink(owner.store, account, marie.id, pending, (await codeFor(email)).code as string);
    const marieAccount = owner.store.getSnapshot().users.find((u) => u.id === marie.id)!.account_id!;

    // Marie records, then is removed before the phone syncs; Alex records after her.
    await owner.store.switchUser(marie.id);
    await owner.store.appendEvents([registeredNow()]);
    await owner.sync.api(SERVER as string, account.token).removeMember(owner.store.getSnapshot().farm!.id, marieAccount);
    await owner.store.switchUser(alex.id);
    await owner.store.appendEvents([registeredNow()]);
    await owner.sync.sync();

    const s = owner.store.getSnapshot();
    expect(s.pending).toBe(0);
    expect(s.rejected.map((r) => r.reason)).toEqual(['farm_access_revoked']);
    expect(owner.sync.getStatus().state).toBe('idle');
    expect(owner.farms.device.farms).toHaveLength(1);
  });

  it('deletes the farms of a phone signed out from another device, and keeps its local-only farm', async () => {
    const phone = await ownerWithFarm();
    const account = await signIn(phone, uniqueEmail('alex'), 'Alex');
    await phone.sync.connectFarm(phone.store, account, phone.store.getSnapshot().currentUser!.id);
    const farmId = phone.store.getSnapshot().farm!.id;
    // A second farm on the server through the same account, and one only on this phone.
    const second = await phone.farms.startNew();
    await second.setupFarm({ name: 'Le Pré', country: 'fr', species: ['goat'], owner: { name: 'Alex' } });
    await phone.sync.connectFarm(second, account, second.getSnapshot().currentUser!.id);
    const local = await phone.farms.startNew();
    await local.setupFarm({ name: 'Mes poules', country: 'fr', species: ['goat'], owner: { name: 'Alex' } });
    const localId = local.getSnapshot().farm!.id;
    await phone.farms.switchTo(farmId);
    await phone.farms.current!.appendEvents([registeredNow()]);

    // The phone is lost: Alex signs it out from the laptop, with a code sent to their email.
    const laptop = await device();
    const again = await signIn(laptop, account.email);
    const api = laptop.sync.api(SERVER as string, again.token);
    const lost = (await api.myDevices()).find((d) => d.client_device_id === phone.farms.device.device_id)!;
    await expect(api.signOutDevice(lost.id)).rejects.toMatchObject({ code: 'code_required' });
    const start = await api.emailStart({ email: account.email, purpose: 'sign_out_device' });
    const { code } = await codeFor(account.email);
    await api.signOutDevice(lost.id, { login_id: start.login_id, code: code as string });

    // The open farm's sync and the check of the others run at once: no deadlock, both go.
    (phone.sync as unknown as { lastOthersCheck: number }).lastOthersCheck = 0;
    await phone.sync.sync();
    expect(phone.farms.device.farms.map((f) => f.id)).toEqual([localId]);
    expect(phone.farms.device.accounts).toEqual([]);
    expect(phone.farms.device.signed_out).toBeUndefined();
    expect(phone.farms.getSnapshot().notice?.kind).toBe('device_signed_out');
    expect(phone.farms.getSnapshot().notice?.name.split(', ').toSorted()).toEqual(['La Chèvrerie', 'Le Pré']);
    expect(phone.farms.current?.getSnapshot().farm?.id).toBe(localId);
  });

  it("keeps a phone's data when it signs itself out", async () => {
    const phone = await ownerWithFarm();
    const account = await signIn(phone, uniqueEmail('alex'), 'Alex');
    await phone.sync.connectFarm(phone.store, account, phone.store.getSnapshot().currentUser!.id);
    // The logout reached the server, but the app stopped before forgetting the account.
    await phone.sync.api(SERVER as string, account.token).logout();
    await phone.sync.sync();
    expect(phone.farms.device.farms).toHaveLength(1);
    expect(phone.farms.device.accounts).toEqual([]);
  });

  it("keeps each farm's files apart on a device with several farms", async () => {
    const d = await ownerWithFarm();
    const a = d.store;
    const ref = await a.saveAttachment(new Blob(['photo A'], { type: 'image/jpeg' }));
    const b = await d.farms.startNew();
    await b.setupFarm({ name: 'B', country: 'fr', species: ['goat'], owner: { name: 'Bo' } });
    expect(await b.getAttachment(ref.id)).toBeUndefined();
    await b.wipe();
    expect(await (await a.getAttachment(ref.id))?.text()).toBe('photo A');
  });

  it('removes the online farm: the owner keeps it here, members lose it, and it can go online again', async () => {
    const owner = await ownerWithFarm();
    const account = await signIn(owner, uniqueEmail('alex'), 'Alex');
    await owner.sync.connectFarm(owner.store, account, owner.store.getSnapshot().currentUser!.id);
    await owner.store.appendEvents([registeredNow()]);
    await owner.sync.sync();
    const farmId = owner.store.getSnapshot().farm!.id;
    const entries = owner.store.getSnapshot().events.length;

    // The owner's laptop and an employee's phone hold the farm too.
    const laptop = await device();
    const again = await signIn(laptop, account.email);
    await laptop.sync.joinFarm(again, (await laptop.sync.farmsToJoin(again))[0]!);
    const inv = await owner.sync.api(SERVER as string, account.token).invite(farmId, { role: 'employee' });
    const phone = await device();
    const emp = await signIn(phone, uniqueEmail('emp'), 'Sam', inv.token);
    await phone.sync.joinFarm(emp, await phone.sync.acceptInvitation(emp, inv.token));

    // The wrong name is refused; the right one removes it, and this device keeps everything.
    await expect(owner.sync.removeOnline(owner.store, account, 'Wrong')).rejects.toMatchObject({ code: 'confirm_name_mismatch' });
    await owner.sync.removeOnline(owner.store, account, 'La Chèvrerie');
    expect(owner.store.getSnapshot()).toMatchObject({ syncServer: undefined, status: 'ready' });
    expect(owner.store.getSnapshot().events).toHaveLength(entries);
    await expect(owner.sync.api(SERVER as string, account.token).getFarm(farmId)).rejects.toMatchObject({ code: 'not_found' });

    await laptop.sync.sync();
    expect(laptop.farms.getSnapshot().notice).toEqual({ kind: 'farm_offline', name: 'La Chèvrerie' });
    expect(laptop.farms.current!.getSnapshot()).toMatchObject({ syncServer: undefined });
    expect(laptop.farms.current!.getSnapshot().events).toHaveLength(entries);

    await phone.sync.sync();
    expect(phone.farms.getSnapshot().notice).toEqual({ kind: 'farm_deleted_online', name: 'La Chèvrerie' });
    expect(phone.farms.device.farms).toEqual([]);

    // Online again: the whole register is sent.
    await owner.sync.connectFarm(owner.store, account, owner.store.getSnapshot().currentUser!.id);
    const pulled = await owner.sync.api(SERVER as string, account.token).pull(farmId, 0);
    expect(pulled.events).toHaveLength(entries);
  });
});
