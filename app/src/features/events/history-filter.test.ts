// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// @vitest-environment node
import { createRegistry, effectiveEvents, project, type FarmEvent, type SubjectRef } from '@farm-register/core';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_MODULES } from '@/data/modules';
import { filterHistory, type HistoryFilters } from './history-filter';

const registry = createRegistry(BUILT_IN_MODULES.filter((m) => ['goat', 'fr'].includes(m.id)));
const uid = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const animal = (id: string): SubjectRef => ({ kind: 'animal', id });

let counter = 100;
function ev(type: string, at: string, subjects: SubjectRef[], payload: Record<string, unknown> = {}, extra: Partial<FarmEvent> = {}): FarmEvent {
  const when = at.length === 10 ? `${at}T08:00:00Z` : at;
  return { id: uid(++counter), farm_id: uid(999), type, schema_version: 1, occurred_at: when, recorded_at: when, device_id: 'd', author: 'owner', subjects, payload, ...extra };
}

const DOE = uid(1);
const BUCK = uid(2);
const KID = uid(3);
const PEN = uid(10);
const register = (id: string, sex: string, name: string) => ev('core.subject_registered', '2025-01-10', [animal(id)], { species: 'goat', sex, origin: 'initial_inventory', name });

const regDoe = register(DOE, 'female', 'Blanchette');
const regBuck = register(BUCK, 'male', 'Max');
const tagBuck = ev('core.identification', '2025-01-11', [animal(BUCK)], { scheme: 'national_id', value: 'FR1234500002' });
const regPen = ev('core.subject_registered', '2025-01-01', [{ kind: 'group', id: PEN }], { name: 'Pen' });
const joinPen = ev('core.group_assigned', '2025-02-01', [animal(BUCK), { kind: 'group', id: PEN }]);
const weighDoe = ev('core.weighing', '2025-02-10', [animal(DOE)], { weight_kg: 60 }, { author: 'vet' });
const birth = ev('core.birth', '2025-03-01', [animal(DOE), animal(KID)], { dam_id: DOE, offspring: [{ id: KID, sex: 'female' }] });
const noteBuck = ev('core.note', '2025-03-05', [animal(BUCK)], { text: 'limping' });
const voided = ev('core.note', '2025-03-06', [animal(DOE)], { text: 'typo' });
const voidIt = ev('core.void', '2025-03-06T09:00:00Z', [animal(DOE)], { target_event_id: voided.id, reason: 'mistake' });
const correctWeight = ev('core.correction', '2025-03-07', [animal(DOE)], { target_event_id: weighDoe.id, changes: { occurred_at: '2025-03-20T08:00:00Z' }, reason: 'wrong day' });

const log = [regPen, regDoe, regBuck, tagBuck, joinPen, weighDoe, birth, noteBuck, voided, voidIt, correctWeight];
const state = project(log, registry);
const effective = effectiveEvents(log).events;
const run = (f: HistoryFilters) => filterHistory(effective, f, { subjects: state.subjects, registry, typeLabel: (t) => (t === 'core.weighing' ? 'Weighing' : t) }).map((e) => e.id);

describe('filterHistory', () => {
  it('lists every effective entry, newest first: corrections applied, voids gone', () => {
    const ids = run({});
    expect(ids).not.toContain(voided.id);
    expect(ids).not.toContain(voidIt.id);
    expect(ids).not.toContain(correctWeight.id);
    // The weighing was moved to 20 March by its correction, so it comes first.
    expect(ids[0]).toBe(weighDoe.id);
    expect(ids).toHaveLength(8);
  });

  it("filters to one animal's timeline, including a birth seen from the newborn", () => {
    expect(run({ subject: DOE })).toEqual([weighDoe.id, birth.id, regDoe.id]);
    expect(run({ subject: KID })).toEqual([birth.id]);
  });

  it('searches animals by name or tag, and entry kinds by name', () => {
    const buck = [noteBuck.id, joinPen.id, tagBuck.id, regBuck.id];
    expect(run({ query: 'Max' })).toEqual(buck);
    expect(run({ query: 'FR1234500002' })).toEqual(buck);
    expect(run({ query: 'weigh' })).toEqual([weighDoe.id]);
  });

  it('filters by group members, kind, author and dates (both ends included)', () => {
    expect(run({ group: PEN })).toEqual([noteBuck.id, joinPen.id, tagBuck.id, regBuck.id, regPen.id]);
    expect(run({ type: 'core.note' })).toEqual([noteBuck.id]);
    expect(run({ author: 'vet' })).toEqual([weighDoe.id]);
    expect(run({ from: '2025-03-01', to: '2025-03-05' })).toEqual([noteBuck.id, birth.id]);
  });

  it('combines filters', () => {
    expect(run({ subject: DOE, type: 'core.birth' })).toEqual([birth.id]);
    expect(run({ query: 'Max', from: '2025-03-01' })).toEqual([noteBuck.id]);
  });
});
