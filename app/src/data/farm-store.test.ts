// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MemoryFileStore } from './files.ts';
import { FarmStore } from './farm-store.ts';
import { BUILT_IN_MODULES } from './modules.ts';
import { openSqlJs } from './sql.ts';

const animal = (id: string) => ({ kind: 'animal', id });
const AT = '2025-03-01T10:00:00+01:00';

async function newStore(files = new MemoryFileStore()) {
  let t = Date.parse('2025-03-01T09:00:00Z');
  const store = new FarmStore({ openDb: (data) => openSqlJs(data), files, modules: BUILT_IN_MODULES, now: () => new Date((t += 1000)) });
  await store.init();
  return { store, files };
}

async function setUp() {
  const ctx = await newStore();
  await ctx.store.setupFarm({ name: 'La Ferme', holding_number: '12345678', country: 'fr', species: ['goat'], owner: { name: 'Alex' } });
  return ctx;
}

const registerGoat = (id: string, sex = 'female') => ({ type: 'core.subject_registered', occurred_at: AT, subjects: [animal(id)], payload: { species: 'goat', sex } });
const DOE = '00000000-0000-7000-8000-000000000001';

async function farmWithHistory() {
  const ctx = await setUp();
  const ref = await ctx.store.saveAttachment(new Blob(['photo'], { type: 'image/jpeg' }), 'prescription.jpg');
  await ctx.store.appendEvents([registerGoat(DOE)]);
  await ctx.store.appendEvents([{ type: 'core.treatment', occurred_at: AT, subjects: [animal(DOE)], payload: { product_name: 'X' }, attachments: [ref] }]);
  return { ...ctx, ref };
}

describe('FarmStore', () => {
  it('starts with setup, then has an owner profile and enabled modules', async () => {
    const { store } = await newStore();
    expect(store.getSnapshot().status).toBe('needs_setup');
    await store.setupFarm({ name: 'La Ferme', country: 'fr', species: ['goat', 'cattle'], owner: { name: 'Alex' } });
    const s = store.getSnapshot();
    expect(s.status).toBe('ready');
    expect(s.enabledModules.toSorted()).toEqual(['cattle', 'fr', 'goat']);
    expect(s.currentUser).toMatchObject({ name: 'Alex', role: 'owner' });
  });

  it('records events with the farm, author and device, and survives a reload', async () => {
    const { store, files } = await setUp();
    const result = await store.appendEvents([registerGoat(DOE)]);
    expect(result.ok).toBe(true);
    const event = store.getSnapshot().events[0];
    expect(event).toMatchObject({ farm_id: store.getSnapshot().farm?.id, author: store.getSnapshot().currentUser?.id, schema_version: 1 });

    const { store: reopened } = await newStore(files);
    expect(reopened.getSnapshot().events).toEqual(store.getSnapshot().events);
    expect(reopened.getSnapshot().projection?.subjects.get(DOE)).toMatchObject({ species: 'goat', sex: 'female' });
    expect(reopened.getSnapshot().currentUser?.name).toBe('Alex');
  });

  it('writes nothing when one event of a batch is invalid', async () => {
    const { store } = await setUp();
    const result = await store.appendEvents([registerGoat(DOE), { type: 'core.weighing', occurred_at: AT, subjects: [animal(DOE)], payload: { weight_kg: -3 } }]);
    expect(result).toMatchObject({ ok: false, reason: 'invalid' });
    expect(store.getSnapshot().events).toEqual([]);
  });

  it('validates national IDs against the species registered in the same batch', async () => {
    const { store } = await setUp();
    const tag = (value: string) => ({ type: 'core.identification', occurred_at: AT, subjects: [animal(DOE)], payload: { scheme: 'national_id', value } });
    expect((await store.appendEvents([registerGoat(DOE), tag('FR1234567890')])).ok).toBe(false);
    expect((await store.appendEvents([registerGoat(DOE), tag('FR12345612345')])).ok).toBe(true);
  });

  it('stops an employee from recording a sale, but not a death', async () => {
    const { store } = await setUp();
    await store.appendEvents([registerGoat(DOE)]);
    const employee = await store.addUser({ name: 'Sam', role: 'employee', pin: '1234' });
    expect(await store.switchUser(employee.id, '0000')).toBe(false);
    expect(await store.switchUser(employee.id, '1234')).toBe(true);
    const sale = await store.appendEvents([{ type: 'core.exit', occurred_at: AT, subjects: [animal(DOE)], payload: { cause: 'sale' } }]);
    expect(sale).toMatchObject({ ok: false, reason: 'forbidden' });
    const death = await store.appendEvents([{ type: 'core.exit', occurred_at: AT, subjects: [animal(DOE)], payload: { cause: 'death' } }]);
    expect(death.ok).toBe(true);
    expect(store.getSnapshot().events.at(-1)?.author).toBe(employee.id);
  });

  it('keeps events of a disabled module and projects them again when re-enabled', async () => {
    const { store } = await setUp();
    const KID = '00000000-0000-7000-8000-000000000002';
    await store.appendEvents([registerGoat(DOE), { type: 'core.birth', occurred_at: AT, subjects: [animal(DOE), animal(KID)], payload: { dam_id: DOE, offspring: [{ id: KID, sex: 'male' }] } }]);
    expect(store.getSnapshot().projection?.records.size).toBe(1);
    expect((await store.setModuleEnabled('goat', false)).ok).toBe(true);
    expect(store.getSnapshot().projection?.records.size).toBe(0);
    expect(store.getSnapshot().events).toHaveLength(2);
    await store.setModuleEnabled('goat', true);
    expect(store.getSnapshot().projection?.records.size).toBe(1);
  });

  it('voids and corrects through new events', async () => {
    const { store } = await setUp();
    await store.appendEvents([registerGoat(DOE), { type: 'core.weighing', occurred_at: AT, subjects: [animal(DOE)], payload: { weight_kg: 40 } }]);
    const weighing = store.getSnapshot().events[1];
    if (!weighing) throw new Error('missing');
    expect((await store.correctEvent(weighing, { payload: { weight_kg: 41 } }, 'Typo')).ok).toBe(true);
    const doe = () => store.getSnapshot().projection?.subjects.get(DOE);
    expect(doe()).toMatchObject({ weight: { kg: 41 } });
    expect((await store.voidEvent(weighing, 'Wrong goat')).ok).toBe(true);
    expect(doe()).not.toHaveProperty('weight.kg');
    expect(store.getSnapshot().events).toHaveLength(4);
  });

  it('stores attachments on the device', async () => {
    const { store } = await setUp();
    const ref = await store.saveAttachment(new Blob(['photo'], { type: 'image/jpeg' }), 'prescription.jpg');
    expect(ref).toMatchObject({ media_type: 'image/jpeg', name: 'prescription.jpg', size_bytes: 5 });
    expect(await (await store.getAttachment(ref.id))?.text()).toBe('photo');
  });

  describe('backups', () => {
    it('restores the whole farm on a new device: log, people, attachments', async () => {
      const { store, ref } = await farmWithHistory();
      const zip = await store.exportBackup();
      const { store: other } = await newStore();
      expect(await other.importBackup(zip)).toEqual({ added: 2, skipped: 0, attachments: 1 });
      const s = other.getSnapshot();
      expect(s.status).toBe('ready');
      expect(s.farm).toEqual(store.getSnapshot().farm);
      expect(s.events).toEqual(store.getSnapshot().events);
      expect(s.enabledModules.toSorted()).toEqual(['fr', 'goat']);
      expect(s.currentUser).toMatchObject({ name: 'Alex', role: 'owner', hasPin: false });
      expect(await (await other.getAttachment(ref.id))?.text()).toBe('photo');
      expect(s.projection?.subjects.get(DOE)).toMatchObject({ treatment_count: 1 });
    });

    it('merges into the same farm without duplicates, and refuses another farm', async () => {
      const { store } = await farmWithHistory();
      const zip = await store.exportBackup();
      expect(await store.importBackup(zip)).toEqual({ added: 0, skipped: 2, attachments: 0 });
      expect(store.getSnapshot().events).toHaveLength(2);

      const { store: elsewhere } = await setUp();
      await expect(elsewhere.importBackup(zip)).rejects.toThrow('other_farm');
      await expect(elsewhere.importBackup(new Uint8Array([1, 2, 3]))).rejects.toThrow('not_a_backup');
    });

    it('imports nothing if one event is broken', async () => {
      const { store } = await farmWithHistory();
      const { readArchive, writeArchive } = await import('./archive.ts');
      const archive = readArchive(await store.exportBackup());
      const [first, ...rest] = archive.events as Record<string, unknown>[];
      const broken = writeArchive(archive.manifest, [{ ...first, author: undefined }, ...rest] as never, archive.attachments);
      const { store: other } = await newStore();
      await expect(other.importBackup(broken)).rejects.toThrow('invalid_event');
      expect(other.getSnapshot().status).toBe('needs_setup');
    });
  });
});
