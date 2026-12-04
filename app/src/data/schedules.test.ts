// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FarmStore } from './farm-store.ts';
import { MemoryFileStore } from './files.ts';
import { BUILT_IN_MODULES } from './modules.ts';
import { recordDueSchedules } from './schedules.ts';
import { openSqlJs } from './sql.ts';

const HAY = '00000000-0000-7000-8000-0000000000a1';
const MILKERS = '00000000-0000-7000-8000-0000000000b1';
const AT = '2025-03-10T10:00:00+01:00';
const item = { kind: 'item', id: HAY };
const group = { kind: 'group', id: MILKERS };

async function farmWithRation() {
  let t = Date.parse('2025-03-10T09:00:00Z');
  const store = new FarmStore({ openDb: (data) => openSqlJs(data), files: new MemoryFileStore(), modules: BUILT_IN_MODULES, now: () => new Date((t += 1000)) });
  await store.init();
  await store.setupFarm({ name: 'La Ferme', country: 'fr', species: ['goat'], owner: { name: 'Alex' } });
  await store.setModuleEnabled('stock', true);
  const first = await store.appendEvents([
    { type: 'stock.item_added', occurred_at: AT, subjects: [item], payload: { name: 'Hay', category: 'feed', unit: 'kg' } },
    { type: 'core.subject_registered', occurred_at: AT, subjects: [group], payload: { name: 'Milkers' } },
    { type: 'stock.received', occurred_at: AT, subjects: [item], payload: { quantity: 100 } },
    { type: 'stock.ration_set', occurred_at: AT, subjects: [item, group], payload: { quantity: 2 } },
  ]);
  expect(first.ok).toBe(true);
  return store;
}

const consumed = (store: FarmStore) => store.getSnapshot().events.filter((e) => e.type === 'stock.consumed');
const hayOnHand = (store: FarmStore) => [...(store.getSnapshot().projection?.records.values() ?? [])].filter((r) => r.kind === 'stock').reduce((n, r) => n + Number(r.data['on_hand']), 0);

describe('recording the entries a schedule says are due', () => {
  it('records each day of the ration once, by the person signed in, and takes it out of the stock', async () => {
    const store = await farmWithRation();
    expect(await recordDueSchedules(store, new Date('2025-03-12T12:00:00+01:00'))).toBe(3);
    expect(consumed(store).map((e) => [e.occurred_at.slice(0, 10), e.payload['quantity'], e.payload['automatic'], e.author])).toEqual([
      ['2025-03-10', 2, true, store.getSnapshot().currentUser?.id],
      ['2025-03-11', 2, true, store.getSnapshot().currentUser?.id],
      ['2025-03-12', 2, true, store.getSnapshot().currentUser?.id],
    ]);
    expect(hayOnHand(store)).toBe(94);
    // Again, and again on the next day: only what is new.
    expect(await recordDueSchedules(store, new Date('2025-03-12T18:00:00+01:00'))).toBe(0);
    expect(await recordDueSchedules(store, new Date('2025-03-13T07:00:00+01:00'))).toBe(1);
    expect(hayOnHand(store)).toBe(92);
  });

  it('keeps an entry with a fixed id out of the log a second time (another device sent it first)', async () => {
    const store = await farmWithRation();
    await recordDueSchedules(store, new Date('2025-03-11T12:00:00+01:00'));
    const before = consumed(store);
    const again = await store.appendEvents(before.map((e) => ({ id: e.id, type: e.type, occurred_at: e.occurred_at, subjects: e.subjects, payload: e.payload })));
    expect(again).toMatchObject({ ok: true, events: [] });
    expect(consumed(store).map((e) => e.id)).toEqual(before.map((e) => e.id));
  });

  it('records nothing for someone who may not record stock, and when no module has a schedule', async () => {
    const store = await farmWithRation();
    const vet = await store.addUser({ name: 'Vera', role: 'vet', pin: '1234' });
    expect(await store.switchUser(vet.id, '1234')).toBe(true);
    expect(await recordDueSchedules(store, new Date('2025-03-12T12:00:00+01:00'))).toBe(0);
    expect(consumed(store)).toEqual([]);

    const plain = await farmWithRation();
    await plain.setModuleEnabled('stock', false);
    expect(await recordDueSchedules(plain, new Date('2025-03-12T12:00:00+01:00'))).toBe(0);
  });
});
