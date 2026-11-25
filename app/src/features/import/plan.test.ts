// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// @vitest-environment node
import { createRegistry, type AnimalState, type GroupState } from '@farm-register/core';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_MODULES } from '@/data/modules';
import { draftsFor, guessMapping, hasErrors, parseDate, parseSex, planImport } from './plan';

const registry = createRegistry(BUILT_IN_MODULES.filter((m) => ['goat', 'cattle', 'fr'].includes(m.id)));
let n = 0;
const ctx = {
  registry,
  animals: [] as AnimalState[],
  groups: [],
  origin: 'initial_inventory' as const,
  occurredAt: '2026-11-25T10:00:00+01:00',
  today: '2026-11-25',
  newId: () => `00000000-0000-7000-8000-${String(++n).padStart(12, '0')}`,
};

describe('herd import', () => {
  it('guesses columns from French and English headers', () => {
    expect(guessMapping(['N° national', 'Nom', 'Sexe', 'Date de naissance', 'Race', 'N° mère', 'Lot'])).toEqual({ national_id: 0, name: 1, sex: 2, birth_date: 3, breed: 4, dam: 5, group: 6 });
    expect(guessMapping(['Ear tag', 'EID', 'Sex', 'DOB', 'Species'])).toEqual({ national_id: 0, eid: 1, sex: 2, birth_date: 3, species: 4 });
  });

  it('reads sexes and dates the way spreadsheets write them', () => {
    expect(['F', 'femelle', '2', 'Female'].map(parseSex)).toEqual(['female', 'female', 'female', 'female']);
    expect(['M', 'Mâle', '1', 'bouc'].map(parseSex)).toEqual(['male', 'male', 'male', 'male']);
    expect(parseSex('?')).toBeUndefined();
    expect(['2021-03-04', '04/03/2021', '4/3/21', '04.03.2021', '04-03-2021'].map(parseDate)).toEqual(Array(5).fill('2021-03-04'));
    expect(parseDate('31/02/2021')).toBeUndefined();
  });

  it('plans one registration per row, with IDs, breed and the dam found in the same file', () => {
    const rows = [
      ['FR 123456 00001', 'Blanchette', 'F', '01/03/2020', 'Alpine', ''],
      ['FR12345600002', 'Noisette', 'F', '2023-02-10', 'saanen', '00001'],
    ];
    const plan = planImport(rows, { national_id: 0, name: 1, sex: 2, birth_date: 3, breed: 4, dam: 5 }, { ...ctx, defaultSpecies: 'goat' }, undefined, (_s, b) => [b === 'alpine' ? 'Alpine' : b]);
    expect(plan.rows.map((r) => r.problems)).toEqual([[], []]);
    const [first, second] = plan.rows;
    expect(first?.drafts.map((d) => d.type)).toEqual(['core.subject_registered', 'core.identification']);
    expect(first?.drafts[0]?.payload).toEqual({ species: 'goat', sex: 'female', origin: 'initial_inventory', birth_date: '2020-03-01', breed: 'alpine', name: 'Blanchette' });
    expect(first?.drafts[1]?.payload).toMatchObject({ scheme: 'national_id', value: 'FR12345600001' });
    expect(second?.drafts[0]?.payload).toMatchObject({ breed: 'saanen', dam_id: first?.animalId });
  });

  it('reports bad rows with their line, and keeps going', () => {
    const existing = { kind: 'animal', id: 'x', species: 'goat', sex: 'female', identifiers: [{ scheme: 'national_id', value: 'FR12345600009', assigned_at: '' }] } as unknown as AnimalState;
    const rows = [
      ['FR12345600009', 'F', ''],
      ['FR12345600010', 'X', '2099-01-01'],
      ['FR12345600011', 'M', '31/02/2020'],
      ['FR12345600011', 'M', ''],
      ['', '', ''],
    ];
    const plan = planImport(rows, { national_id: 0, sex: 1, birth_date: 2 }, { ...ctx, animals: [existing], defaultSpecies: 'goat' });
    const codes = plan.rows.map((r) => [r.line, ...r.problems.filter((p) => p.severity === 'error').map((p) => p.code)]);
    expect(codes).toEqual([[2, 'already_registered'], [3, 'bad_sex', 'future_date'], [4, 'bad_date'], [5, 'duplicate_in_file'], [6, 'missing_sex', 'no_identifier']]);
  });

  it('records only the kept rows, drops links to skipped ones, and fills groups by name', () => {
    const rows = [
      ['FR12345600001', 'F', '', 'Traite'],
      ['FR12345600002', 'F', 'FR12345600001', 'traite'],
      ['FR12345600003', 'F', '', 'Taries'],
    ];
    const plan = planImport(rows, { national_id: 0, sex: 1, dam: 2, group: 3 }, { ...ctx, defaultSpecies: 'goat' });
    expect(plan.rows.some(hasErrors)).toBe(false);
    const groups: GroupState[] = [{ kind: 'group', id: 'g-taries', name: 'Taries', registered_at: '', member_ids: [], event_ids: [] }];
    const { drafts, rowOf } = draftsFor(plan, new Set([1, 2]), { ...ctx, groups });
    expect(drafts.find((d) => d.subjects[0]?.id === plan.rows[1]?.animalId && d.type === 'core.subject_registered')?.payload).not.toHaveProperty('dam_id');
    const types = drafts.map((d, i) => `${d.type}:${rowOf[i]}`);
    expect(types).toEqual(['core.subject_registered:1', 'core.identification:1', 'core.subject_registered:2', 'core.identification:2', 'core.subject_registered:-1', 'core.group_assigned:-1', 'core.group_assigned:-1']);
    const moves = drafts.filter((d) => d.type === 'core.group_assigned');
    expect(moves[1]?.subjects).toEqual([{ kind: 'animal', id: plan.rows[2]?.animalId }, { kind: 'group', id: 'g-taries' }]);
  });
});
