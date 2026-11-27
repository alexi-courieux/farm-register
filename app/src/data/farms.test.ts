// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FarmsManager } from './farms.ts';
import { MemoryFileStore } from './files.ts';
import { BUILT_IN_MODULES } from './modules.ts';
import { openSqlJs } from './sql.ts';

const AT = '2025-03-01T10:00:00+01:00';
const DOE = '00000000-0000-7000-8000-000000000001';
const registerGoat = { type: 'core.subject_registered', occurred_at: AT, subjects: [{ kind: 'animal', id: DOE }], payload: { species: 'goat', sex: 'female' } };

async function deviceWithFarm(name = 'La Ferme') {
  const files = new MemoryFileStore();
  const farms = new FarmsManager({ openDb: (data) => openSqlJs(data), files, modules: BUILT_IN_MODULES });
  await farms.init();
  await farms.current!.setupFarm({ name, country: 'fr', species: ['goat'], owner: { name: 'Alex' } });
  return { files, farms };
}

describe('removing a farm from the device', () => {
  it('counts everything as at risk on a farm that is only on this device', async () => {
    const { farms } = await deviceWithFarm();
    const store = farms.current!;
    const ref = await store.saveAttachment(new Blob(['photo'], { type: 'image/jpeg' }), 'p.jpg');
    await store.appendEvents([{ ...registerGoat, attachments: [ref] }]);
    expect(store.unsentData()).toEqual({ online: false, events: store.getSnapshot().events.length, files: 1, rejected: 0 });
  });

  it('counts only what was not sent on a farm on a server', async () => {
    const { farms } = await deviceWithFarm();
    const store = farms.current!;
    await store.appendEvents([registerGoat]);
    store.setSyncValue('server', 'https://farm.example');
    await store.saveSync();
    const before = store.unsentData();
    expect(before).toMatchObject({ online: true, rejected: 0, files: 0 });
    expect(before.events).toBe(store.pendingEvents().length);
    await store.applyResults(store.pendingEvents().map((e) => ({ id: e.id, status: 'accepted' as const })));
    expect(store.unsentData()).toEqual({ online: true, events: 0, files: 0, rejected: 0 });
  });

  it('deletes the database and files, then shows another farm or a new one', async () => {
    const { farms, files } = await deviceWithFarm('First');
    const first = farms.current!;
    const firstId = first.getSnapshot().farm!.id;
    await first.saveAttachment(new Blob(['photo'], { type: 'image/jpeg' }), 'p.jpg');
    await farms.startNew();
    await farms.current!.setupFarm({ name: 'Second', country: 'fr', species: ['goat'], owner: { name: 'Alex' } });
    await farms.switchTo(firstId);

    await farms.removeFarm(firstId);
    expect(farms.device.farms.map((f) => f.name)).toEqual(['Second']);
    expect(farms.current?.getSnapshot().farm?.name).toBe('Second');
    expect(await files.keys(`attachment:${firstId}:`)).toEqual([]);
    expect(farms.getSnapshot().notice).toBeUndefined();

    const secondId = farms.current!.getSnapshot().farm!.id;
    await farms.removeFarm(secondId);
    expect(farms.device.farms).toEqual([]);
    expect(farms.current?.getSnapshot().status).toBe('needs_setup');
  });
});
