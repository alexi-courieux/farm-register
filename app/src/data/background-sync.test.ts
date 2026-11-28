// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runBackgroundPage } from './background-sync.ts';
import { FarmsManager } from './farms.ts';
import { MemoryFileStore } from './files.ts';
import { BUILT_IN_MODULES } from './modules.ts';
import { openSqlJs } from './sql.ts';
import { STORAGE_LOCK } from './storage-lock.ts';
import { SyncEngine } from './sync.ts';

const SERVER = 'https://farm.example';
const AT = '2025-03-01T10:00:00+01:00';
const goat = (n: number) => ({ type: 'core.subject_registered', occurred_at: AT, subjects: [{ kind: 'animal', id: `00000000-0000-7000-8000-00000000000${n}` }], payload: { species: 'goat', sex: 'female' } });
const unreachable = () => Promise.reject(new TypeError('Failed to fetch'));

/** A device with an online farm (Alex signed in) and a farm only on the device, each with an entry. */
async function device() {
  const files = new MemoryFileStore();
  const farms = new FarmsManager({ openDb: (data) => openSqlJs(data), files, modules: BUILT_IN_MODULES });
  await farms.init();
  const online = farms.current!;
  await online.setupFarm({ name: 'Online', country: 'fr', species: ['goat'], owner: { name: 'Alex' } });
  const alex = online.getSnapshot().currentUser!;
  await farms.addAccount({ server: SERVER, user_id: 'acc-alex', email: 'alex@example.org', display_name: 'Alex', token: 'secret' });
  await online.linkProfile(alex.id, 'acc-alex', { role: 'owner' });
  online.setSyncValue('server', SERVER);
  await online.saveSync();
  await online.appendEvents([goat(1)]);
  const local = await farms.startNew();
  await local.setupFarm({ name: 'Local', country: 'fr', species: ['goat'], owner: { name: 'Alex' } });
  await local.appendEvents([goat(2)]);
  return { files, online, farmId: online.getSnapshot().farm!.id };
}

/** A second app instance on the same storage, as the hidden page is. */
function hiddenPage(files: MemoryFileStore) {
  const farms = new FarmsManager({ openDb: (data) => openSqlJs(data), files, modules: BUILT_IN_MODULES });
  return { farms, sync: new SyncEngine(farms, unreachable) };
}

/** A lock manager with one lock, enough for `ifAvailable`. */
function locks(held = false): LockManager {
  return {
    request: async (_name: string, _options: LockOptions, fn: (lock: Lock | null) => unknown) => fn(held ? null : ({ name: STORAGE_LOCK, mode: 'exclusive' } as Lock)),
  } as unknown as LockManager;
}

/** The report channel the job opens for the hidden page (BackgroundSync.java). */
const g = globalThis as { FarmRegisterBackground?: { postMessage(message: string): void } };

describe('background sync (ADR 0011)', () => {
  beforeEach(() => {
    g.FarmRegisterBackground = { postMessage: () => undefined };
  });
  afterEach(() => {
    delete g.FarmRegisterBackground;
  });

  it('does nothing without its channel: it could neither reach the tokens nor report', async () => {
    const { files } = await device();
    delete g.FarmRegisterBackground;
    const page = hiddenPage(files);
    expect(await runBackgroundPage(page.farms, page.sync, locks())).toEqual({ status: 'busy' });
    expect(page.farms.getSnapshot().status).toBe('loading');
  });

  it('counts only farms on a server, and keeps unsent entries when the server is out of reach', async () => {
    const { files, farmId } = await device();
    const page = hiddenPage(files);
    const result = await runBackgroundPage(page.farms, page.sync, locks());
    expect(result).toEqual({ status: 'done', farms: 1, synced: 0, offline: 1, failed: 0 });
    const store = await page.farms.storeFor(farmId);
    expect(store?.pendingEvents().length).toBeGreaterThan(0);
  });

  it('does nothing while the app holds the storage', async () => {
    const { files } = await device();
    const page = hiddenPage(files);
    expect(await runBackgroundPage(page.farms, page.sync, locks(true))).toEqual({ status: 'busy' });
    expect(page.farms.getSnapshot().status).toBe('loading');
  });

  it('never shows or creates a farm: a device without farms stays empty', async () => {
    const files = new MemoryFileStore();
    const page = hiddenPage(files);
    expect(await runBackgroundPage(page.farms, page.sync, locks())).toEqual({ status: 'done', farms: 0, synced: 0, offline: 0, failed: 0 });
    expect(page.farms.current).toBeUndefined();
    expect(await files.keys('db')).toEqual([]);
  });

  it('syncs the open farm through the usual path when the app runs it', async () => {
    const { files, online } = await device();
    const farms = new FarmsManager({ openDb: (data) => openSqlJs(data), files, modules: BUILT_IN_MODULES });
    await farms.init();
    await farms.switchTo(online.getSnapshot().farm!.id);
    const sync = new SyncEngine(farms, unreachable);
    expect(await sync.syncAllFarms()).toEqual({ farms: 1, synced: 0, offline: 1, failed: 0 });
    expect(sync.getStatus().state).toBe('offline');
  });
});
