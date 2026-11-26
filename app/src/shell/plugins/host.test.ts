// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// @vitest-environment node
/** Roadmap Phase 7 verification: plugin code can't call what it has no permission for, and a viewer can't record milk. */
import { dairyModule } from '@farm-register/module-dairy';
import { describe, expect, it } from 'vitest';
import { MemoryFileStore } from '@/data/files';
import { FarmStore } from '@/data/farm-store';
import { BUILT_IN_MODULES } from '@/data/modules';
import { openSqlJs } from '@/data/sql';
import { handleRpc, type HostContext } from './host';

const DOE = '00000000-0000-7000-8000-000000000001';
const AT = '2025-04-01T08:00:00+02:00';

async function farm() {
  const store = new FarmStore({ openDb: (data) => openSqlJs(data), files: new MemoryFileStore(), modules: BUILT_IN_MODULES });
  await store.init();
  await store.setupFarm({ name: 'F', country: 'fr', species: ['goat', 'dairy'], owner: { name: 'Alex' } });
  await store.appendEvents([{ type: 'core.subject_registered', occurred_at: AT, subjects: [{ kind: 'animal', id: DOE }], payload: { species: 'goat', sex: 'female', name: 'Blanchette' } }]);
  await store.appendEvents([{ type: 'dairy.milk_recorded', occurred_at: AT, subjects: [{ kind: 'animal', id: DOE }], payload: { milking: 'morning', volume_l: 2.5, destination: 'tank' } }]);
  const toasts: string[] = [];
  const ctx = (): HostContext => ({ manifest: dairyModule, snapshot: store.getSnapshot(), append: (d) => store.appendEvents(d), toast: (m) => toasts.push(m), navigate: () => undefined, animalTitle: () => 'Blanchette', can: () => true, warningText: (w) => w.code });
  let id = 0;
  const call = async (method: string, params: unknown) => handleRpc({ id: ++id, method: method as never, params }, ctx());
  return { store, call, toasts };
}

describe('plugin RPC host', () => {
  it('answers the dairy code with its own events, without authors or devices', async () => {
    const { call } = await farm();
    const res = await call('events.list', { types: ['dairy.milk_recorded'] });
    expect(res).toMatchObject({ result: [{ type: 'dairy.milk_recorded', payload: { volume_l: 2.5 } }] });
    expect(JSON.stringify(res)).not.toMatch(/author|device_id/);
    expect(await call('subjects.list', { kind: 'animal' })).toMatchObject({ result: [{ id: DOE, data: { title: 'Blanchette' } }] });
    expect(await call('records.query', { kind: 'milk' })).toMatchObject({ result: [{ subject: DOE, data: { total_l: 2.5 } }] });
  });

  it('refuses what the manifest did not ask for', async () => {
    const { call } = await farm();
    expect(await call('net.fetch', { url: 'https://example.org' })).toMatchObject({ error: { code: 'not_permitted' } });
    expect(await call('events.append', { events: [] })).toMatchObject({ error: { code: 'not_permitted' } });
    expect(await call('events.list', { types: ['core.treatment'] })).toMatchObject({ error: { code: 'not_permitted' } });
    expect(await call('subjects.list', { kind: 'party' })).toMatchObject({ error: { code: 'not_permitted' } });
    expect(await call('ui.navigate', { to: 'https://evil.example' })).toMatchObject({ error: { code: 'invalid' } });
    expect(await call('no.such', {})).toMatchObject({ error: { code: 'unknown_method' } });
    expect(await call('__proto__', {})).toMatchObject({ error: { code: 'unknown_method' } });
    expect(await call('ui.navigate', { to: '/record?type=core.exit' })).toMatchObject({ error: { code: 'invalid' } });
  });

  it('never gives contacts, prescribers, notes or health history, whatever the manifest reads', async () => {
    const { store } = await farm();
    const greedy = { ...dairyModule, reads: ['core.party_registered', 'core.prescription', 'core.note', 'core.treatment'] };
    const ctx = (): HostContext => ({ manifest: greedy, snapshot: store.getSnapshot(), append: (d) => store.appendEvents(d), toast: () => undefined, navigate: () => undefined, animalTitle: () => undefined, can: () => true, warningText: (w) => w.code });
    for (const type of ['core.party_registered', 'core.prescription', 'core.note']) {
      expect(await handleRpc({ id: 1, method: 'events.list', params: { types: [type] } }, ctx())).toMatchObject({ error: { code: 'not_permitted' } });
    }
    const animals = await handleRpc({ id: 2, method: 'subjects.list', params: { kind: 'animal' } }, ctx());
    const data = (animals as { result: { data: Record<string, unknown> }[] }).result[0]?.data ?? {};
    for (const hidden of ['withdrawal', 'vaccinations', 'treatment_count', 'exit', 'past_exits', 'event_ids']) expect(data).not.toHaveProperty(hidden);
    expect(data).toMatchObject({ species: 'goat', sex: 'female' });
  });

  it('reads nothing for a person without register.read', async () => {
    const { store } = await farm();
    const ctx: HostContext = { manifest: dairyModule, snapshot: store.getSnapshot(), append: (d) => store.appendEvents(d), toast: () => undefined, navigate: () => undefined, animalTitle: () => undefined, can: () => false, warningText: (w) => w.code };
    expect(await handleRpc({ id: 1, method: 'records.query', params: { kind: 'milk' } }, ctx)).toMatchObject({ error: { code: 'forbidden' } });
  });

  it('appends only in its own namespace, and only what the person may record', async () => {
    const { store } = await farm();
    const writer = { ...dairyModule, permissions: [...(dairyModule.permissions ?? []), 'events.append' as const] };
    const ctx = (): HostContext => ({ manifest: writer, snapshot: store.getSnapshot(), append: (d) => store.appendEvents(d), toast: () => undefined, navigate: () => undefined, animalTitle: () => undefined, can: () => true, warningText: (w) => w.code });
    const milk = { type: 'dairy.milk_recorded', occurred_at: AT, subjects: [{ kind: 'animal', id: DOE }], payload: { milking: 'evening', volume_l: 2, destination: 'tank' } };
    expect(await handleRpc({ id: 1, method: 'events.append', params: { events: [{ ...milk, type: 'core.note', payload: { text: 'x' } }] } }, ctx())).toMatchObject({ error: { code: 'not_permitted' } });
    expect(await handleRpc({ id: 2, method: 'events.append', params: { events: [milk] } }, ctx())).toMatchObject({ result: { accepted: [expect.any(String)] } });

    // A viewer can't record milk, through the plugin or otherwise.
    const viewer = await store.addUser({ name: 'Insp', role: 'viewer' });
    await store.switchUser(viewer.id);
    expect(await handleRpc({ id: 3, method: 'events.append', params: { events: [milk] } }, ctx())).toMatchObject({ result: { accepted: [], rejected: [{ reason: 'forbidden' }] } });
  });
});
