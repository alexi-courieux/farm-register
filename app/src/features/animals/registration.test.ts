// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// @vitest-environment node
import type { AnimalState } from '@farm-register/core';
import { describe, expect, it } from 'vitest';
import { MemoryFileStore } from '@/data/files';
import { FarmStore } from '@/data/farm-store';
import { BUILT_IN_MODULES } from '@/data/modules';
import { openSqlJs } from '@/data/sql';
import { registrationDrafts, suggestedBreed, type RegistrationForm } from './registration';

const DOE = '00000000-0000-7000-8000-000000000001';
const BUCK = '00000000-0000-7000-8000-000000000002';
const OTHER_BUCK = '00000000-0000-7000-8000-000000000003';
const KID_A = '00000000-0000-7000-8000-000000000010';
const KID_B = '00000000-0000-7000-8000-000000000011';
const KID_C = '00000000-0000-7000-8000-000000000012';
const AT = '2025-06-01T10:00:00+02:00';
const BORN = '2025-03-10T12:00:00+01:00';

const form = (patch: Partial<RegistrationForm> = {}): RegistrationForm => ({ species: 'goat', sex: 'female', birth_date: '2025-03-10', breed: '', name: '', origin: 'born_on_farm', dam: DOE, sire: '', ...patch });

const reg = (id: string, sex: string) => ({ type: 'core.subject_registered', occurred_at: '2024-01-01T12:00:00+01:00', subjects: [{ kind: 'animal', id }], payload: { species: 'goat', sex, origin: 'initial_inventory' } });

async function farm() {
  let t = Date.parse('2025-06-01T08:00:00Z');
  const store = new FarmStore({ openDb: (data) => openSqlJs(data), files: new MemoryFileStore(), modules: BUILT_IN_MODULES, now: () => new Date((t += 1000)) });
  await store.init();
  await store.setupFarm({ name: 'La Ferme', holding_number: '12345678', country: 'fr', species: ['goat'], owner: { name: 'Alex' } });
  await store.appendEvents([reg(DOE, 'female'), reg(BUCK, 'male'), reg(OTHER_BUCK, 'male')]);
  const register = async (id: string, f: RegistrationForm, national?: string) => {
    const plan = registrationDrafts(f, id, store.getSnapshot().events, AT, `${f.birth_date}T12:00:00+01:00`, 'Added at registration');
    if (!plan.ok) return plan;
    const tag = national ? [{ type: 'core.identification', occurred_at: AT, subjects: [{ kind: 'animal', id }], payload: { scheme: 'national_id', value: national, reason: 'initial' } }] : [];
    return store.appendEvents([...plan.drafts, ...tag]);
  };
  const animal = (id: string) => store.getSnapshot().projection?.subjects.get(id) as AnimalState | undefined;
  return { store, register, animal };
}

describe('suggested breed', () => {
  const breeds = [{ id: 'alpine' }, { id: 'saanen' }, { id: 'cross', crossbred: true }];
  it("takes the mother's breed when the father's is the same or unknown", () => {
    expect(suggestedBreed('alpine', undefined, breeds)).toBe('alpine');
    expect(suggestedBreed('alpine', 'alpine', breeds)).toBe('alpine');
  });
  it('suggests crossbred when the father is of another breed', () => {
    expect(suggestedBreed('alpine', 'saanen', breeds)).toBe('cross');
    expect(suggestedBreed('cross', 'alpine', breeds)).toBe('cross');
  });
  it('suggests nothing without a crossbred breed or a mother of known breed', () => {
    expect(suggestedBreed('alpine', 'saanen', breeds.slice(0, 2))).toBeUndefined();
    expect(suggestedBreed(undefined, 'saanen', breeds)).toBeUndefined();
  });
});

describe('registering an animal', () => {
  it('records a birth of its mother when it was born on the farm', async () => {
    const { store, register, animal } = await farm();
    expect(await register(KID_A, form({ sire: BUCK, name: 'Noisette' }), 'FR12345612345')).toMatchObject({ ok: true });
    expect(store.getSnapshot().events.map((e) => e.type).slice(-2)).toEqual(['core.birth', 'core.identification']);
    expect(animal(KID_A)).toMatchObject({ species: 'goat', sex: 'female', name: 'Noisette', birth_date: '2025-03-10', origin: 'born_on_farm', dam_id: DOE, sire_id: BUCK });
    expect(animal(DOE)).toMatchObject({ parturitions: 1, offspring_ids: [KID_A] });
  });

  it('adds it to the birth its mother already had that day', async () => {
    const { store, register, animal } = await farm();
    await register(KID_A, form({ sire: BUCK }));
    expect(await register(KID_B, form({ sex: 'male' }), 'FR12345612346')).toMatchObject({ ok: true });
    expect(store.getSnapshot().events.at(-2)).toMatchObject({ type: 'core.correction', payload: { reason: 'Added at registration' } });
    expect(animal(DOE)).toMatchObject({ parturitions: 1, offspring_ids: [KID_A, KID_B] });
    // A newborn takes the birth's father.
    expect(animal(KID_B)).toMatchObject({ sex: 'male', sire_id: BUCK, birth_date: '2025-03-10' });

    // A third one keeps the two before it (corrections replace, they don't stack).
    await register(KID_C, form());
    expect(animal(DOE)).toMatchObject({ parturitions: 1, offspring_ids: [KID_A, KID_B, KID_C] });
  });

  it('gives the birth a father when it had none', async () => {
    const { register, animal } = await farm();
    await register(KID_A, form());
    await register(KID_B, form({ sire: BUCK }));
    expect(animal(KID_A)?.sire_id).toBe(BUCK);
  });

  it('refuses another father for the same birth', async () => {
    const { register } = await farm();
    await register(KID_A, form({ sire: BUCK }));
    expect(await register(KID_B, form({ sire: OTHER_BUCK }))).toMatchObject({ ok: false, code: 'sire_mismatch' });
  });

  it('records a separate birth on another day', async () => {
    const { register, animal } = await farm();
    await register(KID_A, form());
    await register(KID_B, form({ birth_date: '2026-03-01' }));
    expect(animal(DOE)?.parturitions).toBe(2);
  });

  it('records the birth whatever the origin picked', () => {
    for (const origin of ['purchased', 'initial_inventory', 'other']) {
      expect(registrationDrafts(form({ origin }), KID_A, [], AT, BORN, '-')).toMatchObject({ ok: true, drafts: [{ type: 'core.birth' }] });
    }
  });

  it('keeps a plain registration without a mother or a birth date', () => {
    for (const f of [form({ dam: '' }), form({ birth_date: '' })]) {
      expect(registrationDrafts(f, KID_A, [], AT, BORN, '-')).toMatchObject({ ok: true, drafts: [{ type: 'core.subject_registered' }] });
    }
  });
});
