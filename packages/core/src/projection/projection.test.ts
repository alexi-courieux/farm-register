// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { defineModule, MODULE_API_VERSION } from '@farm-register/module-sdk';
import { describe, expect, it } from 'vitest';
import type { FarmEvent } from '../events.ts';
import { createRegistry } from '../registry.ts';
import { animal, BUILT_IN, builtInRegistry, ev, expectValid, group, party, shuffled, uid } from '../test/helpers.ts';
import { project, recordKey, type AnimalState, type GroupState, type ProjectionState } from './index.ts';

const registry = builtInRegistry();

const DOE = uid(1);
const BUCK = uid(2);
const KID_A = uid(3);
const KID_B = uid(4);
const KID_C = uid(5);
const COW = uid(6);
const CALF = uid(7);
const MILKING = uid(10);
const DRY = uid(11);
const BUYER = uid(20);

const registerGoat = (id: string, sex: 'female' | 'male', at = '2025-01-10') =>
  ev('core.subject_registered', { at, subjects: [animal(id)], payload: { species: 'goat', sex, origin: 'initial_inventory', breed: 'alpine' } });
const registerGroup = (id: string, name: string) => ev('core.subject_registered', { at: '2025-01-01', subjects: [group(id)], payload: { name } });

function goatHerd(): FarmEvent[] {
  return [
    registerGroup(MILKING, 'Milking'),
    registerGroup(DRY, 'Dry'),
    registerGoat(DOE, 'female'),
    registerGoat(BUCK, 'male'),
    ev('core.party_registered', { at: '2025-01-02', subjects: [party(BUYER)], payload: { name: 'Martin', roles: ['buyer'], holding_number: '12345678' } }),
  ];
}

function triplets(at = '2025-03-01'): FarmEvent {
  return ev('core.birth', {
    at,
    subjects: [animal(DOE), animal(KID_A), animal(KID_B), animal(KID_C)],
    payload: {
      dam_id: DOE,
      sire_id: BUCK,
      ease: 'assisted',
      offspring: [
        { id: KID_A, sex: 'female', weight_kg: 3.2 },
        { id: KID_B, sex: 'male', weight_kg: 3.5 },
        { id: KID_C, sex: 'female', stillborn: true },
      ],
    },
  });
}

function run(log: FarmEvent[]): ProjectionState {
  expectValid(registry, log);
  return project(log, registry);
}

const animalOf = (state: ProjectionState, id: string) => state.subjects.get(id) as AnimalState;
const groupOf = (state: ProjectionState, id: string) => state.subjects.get(id) as GroupState;

const sorted = <T>(m: Map<string, T>) => [...m.entries()].toSorted(([a], [b]) => (a < b ? -1 : 1));

/** Comparable form of a state: Maps become sorted entries. */
function snapshot(state: ProjectionState): unknown {
  return { subjects: sorted(state.subjects), records: sorted(state.records), issues: state.issues, ignored: state.ignored_event_ids };
}

describe('births', () => {
  it('records triplets with a stillborn kid', () => {
    const state = run([...goatHerd(), triplets()]);
    const doe = animalOf(state, DOE);
    expect(doe.parturitions).toBe(1);
    expect(doe.offspring_ids).toEqual([KID_A, KID_B, KID_C]);
    expect(doe.last_parturition_at).toBe('2025-03-01T08:00:00Z');

    const kidA = animalOf(state, KID_A);
    expect(kidA).toMatchObject({ species: 'goat', sex: 'female', birth_date: '2025-03-01', dam_id: DOE, sire_id: BUCK, origin: 'born_on_farm', status: 'present', birth_weight_kg: 3.2 });
    expect(kidA.weight).toEqual({ kg: 3.2, at: '2025-03-01T08:00:00Z' });
    expect(animalOf(state, KID_C).status).toBe('stillborn');
    expect(state.issues).toEqual([]);
  });

  it('keeps a per-doe kidding summary from the goat module, and none for cattle', () => {
    const second = ev('core.birth', { at: '2026-02-15', subjects: [animal(DOE), animal(uid(8))], payload: { dam_id: DOE, offspring: [{ id: uid(8), sex: 'male' }] } });
    const cow = ev('core.subject_registered', { at: '2025-01-10', subjects: [animal(COW)], payload: { species: 'cattle', sex: 'female', breed: 'normande' } });
    const calving = ev('core.birth', { at: '2025-04-01', subjects: [animal(COW), animal(CALF)], payload: { dam_id: COW, offspring: [{ id: CALF, sex: 'female', weight_kg: 41 }] } });
    const state = run([...goatHerd(), triplets(), second, cow, calving]);

    expect(state.records.get(recordKey('goat', 'kidding_summary', DOE))?.data).toEqual({ kiddings: 2, kids_born: 4, largest_litter: 3, last_kidding_at: '2026-02-15T08:00:00Z' });
    expect(state.records.get(recordKey('cattle', 'calving_summary', COW))?.data).toEqual({ calvings: 1, calves_born: 1, last_calving_at: '2025-04-01T08:00:00Z' });
    expect(state.records.has(recordKey('goat', 'kidding_summary', COW))).toBe(false);
    expect(state.records.has(recordKey('cattle', 'calving_summary', DOE))).toBe(false);
    expect(animalOf(state, CALF).species).toBe('cattle');
  });

  it('adds a newborn that came later by correcting the birth: still one kidding', () => {
    const birth = triplets();
    const LATE = uid(9);
    const late = ev('core.correction', {
      at: '2025-03-01T20:00:00Z',
      subjects: [...birth.subjects, animal(LATE)],
      payload: {
        target_event_id: birth.id,
        reason: 'A newborn arrived later',
        changes: { payload: { ...birth.payload, offspring: [...(birth.payload['offspring'] as object[]), { id: LATE, sex: 'male' }] }, subjects: [...birth.subjects, animal(LATE)] },
      },
    });
    const state = run([...goatHerd(), birth, late]);
    const doe = animalOf(state, DOE);
    expect(doe.parturitions).toBe(1);
    expect(doe.offspring_ids).toEqual([KID_A, KID_B, KID_C, LATE]);
    expect(animalOf(state, LATE)).toMatchObject({ dam_id: DOE, birth_date: '2025-03-01', status: 'present' });
    expect(state.records.get(recordKey('goat', 'kidding_summary', DOE))?.data).toMatchObject({ kiddings: 1, kids_born: 4, largest_litter: 4 });
  });

  it('flags a birth recorded on a male', () => {
    const wrong = ev('core.birth', { at: '2025-03-01', subjects: [animal(BUCK), animal(KID_A)], payload: { dam_id: BUCK, offspring: [{ id: KID_A, sex: 'female' }] } });
    const state = run([...goatHerd(), wrong]);
    expect(state.issues).toEqual([{ event_id: wrong.id, code: 'dam_not_female', subject_id: BUCK }]);
    expect(animalOf(state, KID_A).dam_id).toBe(BUCK);
  });

  it('computes the expected due date from the species gestation', () => {
    const mating = ev('core.breeding', { at: '2025-09-01', subjects: [animal(DOE)], payload: { method: 'natural', sire_id: BUCK } });
    const scan = ev('core.pregnancy_check', { at: '2025-10-15', subjects: [animal(DOE)], payload: { result: 'pregnant', foetus_count: 2, method: 'ultrasound' } });
    const state = run([...goatHerd(), mating, scan]);
    expect(animalOf(state, DOE).breeding?.expected_due_date).toBe('2026-01-29');
    expect(animalOf(state, DOE).pregnancy).toMatchObject({ result: 'pregnant', foetus_count: 2, expected_due_date: '2026-01-29' });
  });
});

describe('groups', () => {
  it('moves animals between groups and out of them', () => {
    const join = ev('core.group_assigned', { at: '2025-02-01', subjects: [animal(DOE), animal(BUCK), group(MILKING)] });
    const move = ev('core.group_assigned', { at: '2025-06-01', subjects: [animal(DOE), group(DRY)], payload: { from_group_id: MILKING } });
    const leave = ev('core.group_left', { at: '2025-07-01', subjects: [animal(BUCK), group(MILKING)] });

    let state = run([...goatHerd(), join]);
    expect(groupOf(state, MILKING).member_ids).toEqual([DOE, BUCK]);

    state = run([...goatHerd(), join, move]);
    expect(groupOf(state, MILKING).member_ids).toEqual([BUCK]);
    expect(groupOf(state, DRY).member_ids).toEqual([DOE]);
    expect(animalOf(state, DOE).group_ids).toEqual([DRY]);

    state = run([...goatHerd(), join, move, leave]);
    expect(groupOf(state, MILKING).member_ids).toEqual([]);
    expect(animalOf(state, BUCK).group_ids).toEqual([]);
  });

  it('removes exited animals from their groups', () => {
    const join = ev('core.group_assigned', { at: '2025-02-01', subjects: [animal(DOE), group(MILKING)] });
    const sale = ev('core.exit', { at: '2025-08-01', subjects: [animal(DOE)], payload: { cause: 'sale', party_id: BUYER } });
    const state = run([...goatHerd(), join, sale]);
    expect(animalOf(state, DOE)).toMatchObject({ status: 'exited', exit: { cause: 'sale', at: '2025-08-01T08:00:00Z', party_id: BUYER }, group_ids: [] });
    expect(groupOf(state, MILKING).member_ids).toEqual([]);
  });
});

describe('animals that leave and come back', () => {
  it('a temporary departure (quarantine elsewhere) makes the animal away, then present', () => {
    const out = ev('core.movement', { at: '2025-04-01', subjects: [animal(DOE)], payload: { direction: 'out', reason: 'quarantine', holding_number: '99999999' } });
    const back = ev('core.movement', { at: '2025-04-21', subjects: [animal(DOE)], payload: { direction: 'in', reason: 'return' } });
    expect(animalOf(run([...goatHerd(), out]), DOE).status).toBe('away');
    const state = run([...goatHerd(), out, back]);
    expect(animalOf(state, DOE).status).toBe('present');
    expect(state.issues).toEqual([]);
  });

  it('sold and bought back: the same animal, with its sale kept in its history', () => {
    const sale = ev('core.exit', { at: '2025-06-01', subjects: [animal(DOE)], payload: { cause: 'sale', party_id: BUYER } });
    const buyBack = ev('core.movement', { at: '2025-09-01', subjects: [animal(DOE)], payload: { direction: 'in', reason: 'purchase', party_id: BUYER } });
    const state = run([...goatHerd(), sale, buyBack]);
    const doe = animalOf(state, DOE);
    expect(doe.status).toBe('present');
    expect(doe.exit).toBeUndefined();
    expect(doe.past_exits).toEqual([{ cause: 'sale', at: '2025-06-01T08:00:00Z', party_id: BUYER, returned_at: '2025-09-01T08:00:00Z' }]);
    expect(doe.event_ids).toEqual(expect.arrayContaining([sale.id, buyBack.id]));
    expect(state.issues).toEqual([]);
  });

  it('lost and found, then sold again', () => {
    const lost = ev('core.exit', { at: '2025-05-01', subjects: [animal(DOE)], payload: { cause: 'lost' } });
    const found = ev('core.movement', { at: '2025-05-03', subjects: [animal(DOE)], payload: { direction: 'in', reason: 'found' } });
    const sale = ev('core.exit', { at: '2025-10-01', subjects: [animal(DOE)], payload: { cause: 'sale', party_id: BUYER } });
    const doe = animalOf(run([...goatHerd(), lost, found, sale]), DOE);
    expect(doe).toMatchObject({ status: 'exited', exit: { cause: 'sale' }, past_exits: [{ cause: 'lost', returned_at: '2025-05-03T08:00:00Z' }] });
  });

  it('still flags other entries about an animal that left, including a departure', () => {
    const sale = ev('core.exit', { at: '2025-06-01', subjects: [animal(DOE)], payload: { cause: 'sale', party_id: BUYER } });
    const out = ev('core.movement', { at: '2025-07-01', subjects: [animal(DOE)], payload: { direction: 'out', reason: 'pasture' } });
    const state = run([...goatHerd(), sale, out]);
    expect(state.issues.map((i) => i.code)).toEqual(['event_after_exit']);
    expect(animalOf(state, DOE).status).toBe('exited');
  });
});

describe('corrections and voids', () => {
  const weighing = ev('core.weighing', { id: uid(100), at: '2025-05-01', subjects: [animal(DOE)], payload: { weight_kg: 40 } });
  const fix1 = ev('core.correction', { id: uid(101), at: '2025-05-02', recorded_at: '2025-05-02T09:00:00Z', subjects: [animal(DOE)], payload: { target_event_id: uid(100), reason: 'Typo', changes: { payload: { weight_kg: 42 } } } });
  const fix2 = ev('core.correction', { id: uid(102), at: '2025-05-03', recorded_at: '2025-05-03T09:00:00Z', subjects: [animal(DOE)], payload: { target_event_id: uid(100), reason: 'Scale was off', changes: { payload: { weight_kg: 43 } } } });

  it('uses the corrected values, and the latest correction wins', () => {
    expect(animalOf(run([...goatHerd(), weighing, fix1]), DOE).weight?.kg).toBe(42);
    expect(animalOf(run([...goatHerd(), weighing, fix2, fix1]), DOE).weight?.kg).toBe(43);
  });

  it('voiding a correction restores the previous values; voiding the event removes it', () => {
    const voidFix2 = ev('core.void', { at: '2025-05-04', subjects: [animal(DOE)], payload: { target_event_id: uid(102), reason: 'Wrong correction' } });
    expect(animalOf(run([...goatHerd(), weighing, fix1, fix2, voidFix2]), DOE).weight?.kg).toBe(42);

    const voidWeighing = ev('core.void', { at: '2025-05-04', subjects: [animal(DOE)], payload: { target_event_id: uid(100), reason: 'Wrong animal' } });
    const state = run([...goatHerd(), weighing, fix1, voidWeighing]);
    expect(animalOf(state, DOE).weight).toBeUndefined();
    expect(animalOf(state, DOE).event_ids).not.toContain(uid(100));
  });

  it('un-voids an event when its void is voided', () => {
    const v1 = ev('core.void', { id: uid(110), at: '2025-05-04', subjects: [animal(DOE)], payload: { target_event_id: uid(100), reason: 'Mistake' } });
    const v2 = ev('core.void', { at: '2025-05-05', subjects: [animal(DOE)], payload: { target_event_id: uid(110), reason: 'The void was the mistake' } });
    expect(animalOf(run([...goatHerd(), weighing, v1, v2]), DOE).weight?.kg).toBe(40);
  });

  it('re-orders an event whose date is corrected', () => {
    const exit = ev('core.exit', { id: uid(120), at: '2025-04-01', subjects: [animal(DOE)], payload: { cause: 'death' } });
    const treatment = ev('core.treatment', { at: '2025-04-10', subjects: [animal(DOE)], payload: { product_name: 'Product A' } });
    const before = run([...goatHerd(), exit, treatment]);
    expect(before.issues.map((i) => i.code)).toEqual(['event_after_exit']);

    const fixDate = ev('core.correction', { at: '2025-04-20', subjects: [animal(DOE)], payload: { target_event_id: uid(120), reason: 'Died on the 15th', changes: { occurred_at: '2025-04-15T08:00:00Z' } } });
    const after = run([...goatHerd(), exit, treatment, fixDate]);
    expect(after.issues).toEqual([]);
    expect(animalOf(after, DOE).exit?.at).toBe('2025-04-15T08:00:00Z');
    expect(after.corrected_by.get(uid(120))).toBe(fixDate.id);
  });

  it('voiding a sale puts the animal back in the herd and in its group', () => {
    const join = ev('core.group_assigned', { at: '2025-02-01', subjects: [animal(DOE), group(MILKING)] });
    const sale = ev('core.exit', { id: uid(130), at: '2025-08-01', subjects: [animal(DOE)], payload: { cause: 'sale', party_id: BUYER } });
    const undo = ev('core.void', { at: '2025-08-02', subjects: [animal(DOE)], payload: { target_event_id: uid(130), reason: 'Sale fell through' } });
    const state = run([...goatHerd(), join, sale, undo]);
    expect(animalOf(state, DOE).status).toBe('present');
    expect(groupOf(state, MILKING).member_ids).toEqual([DOE]);
  });
});

describe('replay order', () => {
  it('gives the same state whatever order events arrive in', () => {
    const log = [
      ...goatHerd(),
      ev('core.group_assigned', { at: '2025-02-01', subjects: [animal(DOE), animal(BUCK), group(MILKING)] }),
      triplets(),
      ev('core.identification', { at: '2025-03-02', subjects: [animal(KID_A)], payload: { scheme: 'national_id', value: 'FR12345600123', carrier: 'ear_tag', reason: 'initial' } }),
      ev('core.treatment', { id: uid(140), at: '2025-04-01', subjects: [animal(DOE)], payload: { product_name: 'Product A', meat_withdrawal_until: '2025-05-01', milk_withdrawal_until: '2025-04-10' } }),
      ev('core.group_assigned', { at: '2025-06-01', subjects: [animal(DOE), group(DRY)], payload: { from_group_id: MILKING } }),
      ev('core.correction', { at: '2025-06-02', subjects: [animal(DOE)], payload: { target_event_id: uid(140), reason: 'Dose', changes: { payload: { product_name: 'Product A', meat_withdrawal_until: '2025-05-05' } } } }),
      ev('core.exit', { at: '2025-09-01', subjects: [animal(KID_B)], payload: { cause: 'sale', party_id: BUYER } }),
    ];
    const reference = snapshot(run(log));
    for (const seed of [1, 2, 3, 42, 1234]) {
      expect(snapshot(project(shuffled(log, seed), registry))).toEqual(reference);
    }
  });

  it('orders events at the same time by id', () => {
    const at = '2025-05-01T08:00:00Z';
    const a = ev('core.weighing', { id: uid(201), at, subjects: [animal(DOE)], payload: { weight_kg: 50 } });
    const b = ev('core.weighing', { id: uid(200), at, subjects: [animal(DOE)], payload: { weight_kg: 51 } });
    expect(animalOf(run([...goatHerd(), a, b]), DOE).weight?.kg).toBe(50);
  });
});

describe('health', () => {
  it('keeps the latest withdrawal end dates, ignoring voided treatments', () => {
    const t1 = ev('core.treatment', { at: '2025-04-01', subjects: [animal(DOE)], payload: { product_name: 'A', meat_withdrawal_until: '2025-05-01', milk_withdrawal_until: '2025-04-20' } });
    const t2 = ev('core.treatment', { id: uid(150), at: '2025-04-05', subjects: [animal(DOE)], payload: { product_name: 'B', meat_withdrawal_until: '2025-04-15', milk_withdrawal_until: '2025-06-01' } });
    let state = run([...goatHerd(), t1, t2]);
    expect(animalOf(state, DOE).withdrawal).toEqual({ meat_until: '2025-05-01', milk_until: '2025-06-01' });
    expect(animalOf(state, DOE).treatment_count).toBe(2);

    const undo = ev('core.void', { at: '2025-04-06', subjects: [animal(DOE)], payload: { target_event_id: uid(150), reason: 'Wrong animal' } });
    state = run([...goatHerd(), t1, t2, undo]);
    expect(animalOf(state, DOE).withdrawal).toEqual({ meat_until: '2025-05-01', milk_until: '2025-04-20' });
  });

  it('applies batch treatments to every animal', () => {
    const batch = ev('core.vaccination', { at: '2025-04-01', subjects: [animal(DOE), animal(BUCK)], payload: { product_name: 'Vaccine X', disease: 'Enterotoxaemia', next_due_on: '2025-10-01' } });
    const state = run([...goatHerd(), batch]);
    for (const id of [DOE, BUCK]) expect(animalOf(state, id).vaccinations['Enterotoxaemia']).toMatchObject({ next_due_on: '2025-10-01' });
  });
});

describe('identification and issues', () => {
  it('marks a lost tag as replaced', () => {
    const tag = ev('core.identification', { at: '2025-01-11', subjects: [animal(DOE)], payload: { scheme: 'national_id', value: 'FR12345612345', reason: 'initial' } });
    const eid = ev('core.identification', { at: '2025-01-11', subjects: [animal(DOE)], payload: { scheme: 'eid', value: '250012345612345', carrier: 'ear_tag', reason: 'initial' } });
    const replacement = ev('core.identification', { at: '2025-06-01', subjects: [animal(DOE)], payload: { scheme: 'eid', value: '250012345612345', carrier: 'bolus', replaces: '250012345612345', reason: 'replacement' } });
    const ids = animalOf(run([...goatHerd(), tag, eid, replacement]), DOE).identifiers;
    expect(ids.map((i) => [i.scheme, i.carrier, i.replaced_at])).toEqual([
      ['national_id', undefined, undefined],
      ['eid', 'ear_tag', '2025-06-01T08:00:00Z'],
      ['eid', 'bolus', undefined],
    ]);
  });

  it('applies history dated before a registration: a 2024 kidding of a doe registered today', () => {
    const doe = uid(500);
    const kids = [uid(501), uid(502)];
    const registered = ev('core.subject_registered', { at: '2026-11-27', subjects: [animal(doe)], payload: { species: 'goat', sex: 'female', birth_date: '2020-01-12', origin: 'initial_inventory' } });
    const birth = ev('core.birth', { at: '2024-05-06', subjects: [animal(doe), ...kids.map(animal)], payload: { dam_id: doe, offspring: kids.map((id) => ({ id, sex: 'female' })) } });
    // Recorded in that order (registration first), dated the other way round.
    const state = project([registered, birth], registry);
    expect(animalOf(state, doe)).toMatchObject({ parturitions: 1, offspring_ids: kids, registered_at: '2026-11-27T08:00:00Z', last_parturition_at: '2024-05-06T08:00:00Z' });
    expect(animalOf(state, doe).event_ids).toEqual([birth.id, registered.id]);
    expect(animalOf(state, kids[0]!)).toMatchObject({ dam_id: doe, species: 'goat', birth_date: '2024-05-06' });
    expect(state.issues).toEqual([]);
  });

  it('flags events about unknown animals and duplicate tags, without dropping them', () => {
    const ghost = ev('core.weighing', { at: '2025-05-01', subjects: [animal(uid(999))], payload: { weight_kg: 30 } });
    const tagDoe = ev('core.identification', { at: '2025-02-01', subjects: [animal(DOE)], payload: { scheme: 'national_id', value: 'FR12345612345' } });
    const tagBuck = ev('core.identification', { at: '2025-02-02', subjects: [animal(BUCK)], payload: { scheme: 'national_id', value: 'FR12345612345' } });
    const state = project([...goatHerd(), ghost, tagDoe, tagBuck], registry);
    expect(state.issues.map((i) => i.code).toSorted()).toEqual(['duplicate_identifier', 'unknown_subject']);
  });
});

describe('modules', () => {
  it('keeps events of a disabled module in the log without projecting them', () => {
    const dairy = defineModule({
      id: 'dairy',
      version: '0.0.1',
      apiVersion: MODULE_API_VERSION,
      name: 'dairy',
      events: { 'dairy.milk_recorded': { schemaVersion: 1, scope: 'production.write', subjects: { kinds: { animal: { min: 1 } } }, schema: { type: 'object', required: ['volume_l'], properties: { volume_l: { type: 'number' } } } } },
      projections: [{ id: 'totals', on: ['dairy.milk_recorded'], record: { kind: 'milk_total', key: 'subject', subjectKind: 'animal' }, ops: [{ op: 'sum', field: 'litres', value: { path: 'payload.volume_l' } }, { op: 'count', field: 'milkings' }] }],
    });
    const milk = [
      ev('dairy.milk_recorded', { at: '2025-03-10T06:00:00Z', subjects: [animal(DOE)], payload: { volume_l: 2.5 } }),
      ev('dairy.milk_recorded', { at: '2025-03-10T18:00:00Z', subjects: [animal(DOE)], payload: { volume_l: 2 } }),
    ];
    const log = [...goatHerd(), ...milk];

    const enabled = project(log, createRegistry([...BUILT_IN, dairy]));
    expect(enabled.records.get(recordKey('dairy', 'milk_total', DOE))?.data).toEqual({ litres: 4.5, milkings: 2 });
    expect(animalOf(enabled, DOE).event_ids).toEqual(expect.arrayContaining(milk.map((e) => e.id)));

    const disabled = project(log, registry);
    expect(disabled.ignored_event_ids).toEqual(milk.map((e) => e.id));
    expect(disabled.records.size).toBe(0);
  });
});

describe('vaccinations', () => {
  it('count a vaccine withdrawal period like a treatment one, and drop it when struck out', () => {
    const reg = ev('core.subject_registered', { at: '2025-01-01', subjects: [animal(DOE)], payload: { species: 'goat', sex: 'female' } });
    const vaccine = ev('core.vaccination', { at: '2025-03-01', subjects: [animal(DOE)], payload: { product_name: 'V', route: 'injection_sc', milk_withdrawal_until: '2025-03-15' } });
    const log = [reg, vaccine];
    expectValid(registry, log);
    expect((project(log, registry).subjects.get(DOE) as AnimalState).withdrawal).toEqual({ milk_until: '2025-03-15' });
    const voided = [...log, ev('core.void', { at: '2025-03-02', subjects: [animal(DOE)], payload: { target_event_id: vaccine.id, reason: 'typo' } })];
    expect((project(voided, registry).subjects.get(DOE) as AnimalState).withdrawal).toEqual({});
  });
});
