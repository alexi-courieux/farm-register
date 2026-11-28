// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { dateOf, type CoreEvent, type FarmEvent } from '../events.ts';
import type { AnimalState, GroupState, PartyState, ProjectionState } from './state.ts';

export interface ReducerContext {
  /** Typical gestation in days for a species, from the species modules. */
  gestationDays(species: string): number | undefined;
}

type Reducer<T extends CoreEvent['type']> = (state: ProjectionState, event: CoreEvent<T>, ctx: ReducerContext) => void;

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function laterDate(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

function animal(state: ProjectionState, id: string): AnimalState | undefined {
  const s = state.subjects.get(id);
  return s?.kind === 'animal' ? s : undefined;
}

function group(state: ProjectionState, id: string): GroupState | undefined {
  const s = state.subjects.get(id);
  return s?.kind === 'group' ? s : undefined;
}

function removeFrom(list: string[], id: string): void {
  const i = list.indexOf(id);
  if (i !== -1) list.splice(i, 1);
}

function addTo(list: string[], id: string): void {
  if (!list.includes(id)) list.push(id);
}

/** Animals among the event's subjects, reporting unknown ones. */
function animals(state: ProjectionState, event: Pick<FarmEvent, 'subjects'>): AnimalState[] {
  const result: AnimalState[] = [];
  for (const s of event.subjects) {
    if (s.kind !== 'animal') continue;
    const a = animal(state, s.id);
    if (a) result.push(a);
  }
  return result;
}

function newAnimal(fields: Omit<AnimalState, 'kind' | 'past_exits' | 'identifiers' | 'group_ids' | 'offspring_ids' | 'parturitions' | 'treatment_count' | 'withdrawal' | 'vaccinations' | 'attributes' | 'event_ids'> & Partial<Pick<AnimalState, 'attributes'>>): AnimalState {
  return {
    kind: 'animal',
    past_exits: [],
    identifiers: [],
    group_ids: [],
    offspring_ids: [],
    parturitions: 0,
    treatment_count: 0,
    withdrawal: {},
    vaccinations: {},
    attributes: {},
    event_ids: [],
    ...fields,
  };
}

const reducers: { [K in CoreEvent['type']]?: Reducer<K> } = {
  'core.subject_registered': (state, e) => {
    const ref = e.subjects[0];
    if (!ref) return;
    if (state.subjects.has(ref.id)) {
      state.issues.push({ event_id: e.id, code: 'already_registered', subject_id: ref.id });
      return;
    }
    const p = e.payload;
    if (ref.kind === 'animal') {
      state.subjects.set(ref.id, newAnimal({
        id: ref.id,
        species: p.species ?? 'unknown',
        sex: p.sex ?? 'unknown',
        birth_date: p.birth_date,
        breed: p.breed,
        name: p.name,
        dam_id: p.dam_id,
        sire_id: p.sire_id,
        origin: p.origin,
        registered_at: e.occurred_at,
        status: 'present',
        attributes: { ...p.attributes },
      }));
    } else if (ref.kind === 'group') {
      state.subjects.set(ref.id, { kind: 'group', id: ref.id, name: p.name ?? '', registered_at: e.occurred_at, member_ids: [], event_ids: [] });
    }
  },

  'core.identification': (state, e, _ctx) => {
    for (const a of animals(state, e)) {
      const p = e.payload;
      for (const other of state.subjects.values()) {
        if (other.kind === 'animal' && other.id !== a.id && other.identifiers.some((i) => !i.replaced_at && i.scheme === p.scheme && i.value === p.value)) {
          state.issues.push({ event_id: e.id, code: 'duplicate_identifier', subject_id: a.id });
        }
      }
      for (const i of a.identifiers) {
        const replaced = p.replaces ? i.value === p.replaces : p.reason === 'replacement' && i.scheme === p.scheme;
        if (replaced && !i.replaced_at) i.replaced_at = e.occurred_at;
      }
      a.identifiers.push({ scheme: p.scheme, value: p.value, carrier: p.carrier, assigned_at: e.occurred_at });
    }
  },

  'core.group_assigned': (state, e) => {
    const g = group(state, e.subjects.find((s) => s.kind === 'group')?.id ?? '');
    if (!g) return;
    const from = e.payload.from_group_id ? group(state, e.payload.from_group_id) : undefined;
    for (const a of animals(state, e)) {
      if (from) {
        removeFrom(from.member_ids, a.id);
        removeFrom(a.group_ids, from.id);
      }
      addTo(g.member_ids, a.id);
      addTo(a.group_ids, g.id);
    }
  },

  'core.group_left': (state, e) => {
    const g = group(state, e.subjects.find((s) => s.kind === 'group')?.id ?? '');
    if (!g) return;
    for (const a of animals(state, e)) {
      removeFrom(g.member_ids, a.id);
      removeFrom(a.group_ids, g.id);
    }
  },

  'core.birth': (state, e) => {
    const p = e.payload;
    const dam = animal(state, p.dam_id);
    if (dam && dam.sex !== 'female') state.issues.push({ event_id: e.id, code: 'dam_not_female', subject_id: dam.id });
    for (const o of p.offspring) {
      if (state.subjects.has(o.id)) {
        state.issues.push({ event_id: e.id, code: 'already_registered', subject_id: o.id });
        continue;
      }
      const kid = newAnimal({
        id: o.id,
        species: dam?.species ?? 'unknown',
        sex: o.sex,
        birth_date: dateOf(e.occurred_at),
        breed: o.breed,
        name: o.name,
        dam_id: p.dam_id,
        sire_id: p.sire_id,
        origin: 'born_on_farm',
        registered_at: e.occurred_at,
        status: o.stillborn ? 'stillborn' : 'present',
        birth_weight_kg: o.weight_kg,
      });
      if (o.weight_kg !== undefined) kid.weight = { kg: o.weight_kg, at: e.occurred_at };
      state.subjects.set(o.id, kid);
      dam?.offspring_ids.push(o.id);
    }
    if (dam) {
      dam.parturitions += 1;
      dam.last_parturition_at = e.occurred_at;
      dam.pregnancy = undefined;
      dam.breeding = undefined;
      dam.dried_off_at = undefined;
    }
  },

  'core.breeding': (state, e, ctx) => {
    for (const a of animals(state, e)) {
      const gestation = ctx.gestationDays(a.species);
      a.breeding = {
        at: e.occurred_at,
        method: e.payload.method,
        sire_id: e.payload.sire_id,
        sire_ref: e.payload.sire_ref,
        expected_due_date: e.payload.expected_due_date ?? (gestation ? addDays(dateOf(e.occurred_at), gestation) : undefined),
      };
    }
  },

  'core.pregnancy_check': (state, e) => {
    for (const a of animals(state, e)) {
      const p = e.payload;
      a.pregnancy = {
        at: e.occurred_at,
        result: p.result,
        foetus_count: p.foetus_count,
        expected_due_date: p.expected_due_date ?? (p.result === 'pregnant' ? a.breeding?.expected_due_date : undefined),
      };
    }
  },

  'core.weaning': (state, e) => {
    for (const a of animals(state, e)) {
      a.weaned_at = e.occurred_at;
      if (e.payload.weight_kg !== undefined) a.weight = { kg: e.payload.weight_kg, at: e.occurred_at };
    }
  },

  'core.drying_off': (state, e) => {
    for (const a of animals(state, e)) a.dried_off_at = e.occurred_at;
  },

  'core.weighing': (state, e) => {
    for (const a of animals(state, e)) a.weight = { kg: e.payload.weight_kg, at: e.occurred_at };
  },

  'core.treatment': (state, e) => {
    for (const a of animals(state, e)) {
      a.treatment_count += 1;
      a.withdrawal.meat_until = laterDate(a.withdrawal.meat_until, e.payload.meat_withdrawal_until);
      a.withdrawal.milk_until = laterDate(a.withdrawal.milk_until, e.payload.milk_withdrawal_until);
    }
  },

  'core.vaccination': (state, e) => {
    const p = e.payload;
    for (const a of animals(state, e)) {
      a.vaccinations[p.disease ?? p.product_name] = { at: e.occurred_at, product_name: p.product_name, next_due_on: p.next_due_on };
      // Some vaccines have withdrawal periods too.
      a.withdrawal.meat_until = laterDate(a.withdrawal.meat_until, p.meat_withdrawal_until);
      a.withdrawal.milk_until = laterDate(a.withdrawal.milk_until, p.milk_withdrawal_until);
    }
  },

  'core.movement': (state, e) => {
    for (const a of animals(state, e)) {
      if (a.status === 'stillborn') continue;
      if (a.status === 'exited') {
        // Back on the farm after leaving for good (bought back, found): same animal, its exit kept in history.
        if (e.payload.direction !== 'in') continue;
        if (a.exit) a.past_exits.push({ ...a.exit, returned_at: e.occurred_at });
        a.exit = undefined;
      }
      a.status = e.payload.direction === 'in' ? 'present' : 'away';
    }
  },

  'core.exit': (state, e) => {
    for (const a of animals(state, e)) {
      a.status = 'exited';
      a.exit = { cause: e.payload.cause, at: e.occurred_at, party_id: e.payload.party_id };
      for (const gid of a.group_ids) {
        const g = group(state, gid);
        if (g) removeFrom(g.member_ids, a.id);
      }
      a.group_ids = [];
    }
  },

  // Not a register fact: it only hides reminders, for everyone on the farm (ADR 0012).
  'core.reminder_done': (state, e) => {
    for (const r of e.payload.reminders) state.reminders_done.set(r.key, e.payload.scope);
  },
  'core.party_registered': (state, e) => {
    const ref = e.subjects[0];
    if (!ref) return;
    if (state.subjects.has(ref.id)) {
      state.issues.push({ event_id: e.id, code: 'already_registered', subject_id: ref.id });
      return;
    }
    const { name, roles, ...rest } = e.payload;
    state.subjects.set(ref.id, { kind: 'party', id: ref.id, name, roles: [...roles], ...(rest as Partial<PartyState>), event_ids: [] });
  },

  'core.party_updated': (state, e) => {
    const s = state.subjects.get(e.subjects[0]?.id ?? '');
    if (s?.kind !== 'party') return;
    const { roles, ...rest } = e.payload;
    Object.assign(s, rest);
    if (roles) s.roles = [...roles];
  },
};

/** Events that create their subjects, so those subjects aren't "unknown" before them. */
const CREATES_SUBJECTS = new Set(['core.subject_registered', 'core.party_registered', 'core.birth']);
// A reminder can be about an animal that left: an exit still has to be notified.
const ALLOWED_AFTER_EXIT = new Set(['core.note', 'core.identification', 'core.reminder_done']);

/** Kinds of subject the core keeps. Others (a stock item) are a module's, kept in its records. */
const CORE_KINDS = new Set(['animal', 'group', 'party']);

/** Bookkeeping shared by every event: timelines, unknown subjects, events after an exit. */
export function trackSubjects(state: ProjectionState, event: FarmEvent): void {
  for (const ref of event.subjects) {
    const s = state.subjects.get(ref.id);
    if (!s) {
      if (CORE_KINDS.has(ref.kind) && !CREATES_SUBJECTS.has(event.type)) state.issues.push({ event_id: event.id, code: 'unknown_subject', subject_id: ref.id });
      continue;
    }
    const comesBack = event.type === 'core.movement' && event.payload['direction'] === 'in' && s.kind === 'animal' && s.status === 'exited';
    if (s.kind === 'animal' && (s.status === 'exited' || s.status === 'stillborn') && !comesBack && !ALLOWED_AFTER_EXIT.has(event.type) && !CREATES_SUBJECTS.has(event.type)) {
      state.issues.push({ event_id: event.id, code: 'event_after_exit', subject_id: ref.id });
    }
  }
}

/** Adds the event to the timeline of each subject it's about (after the reducer ran). */
export function appendToTimelines(state: ProjectionState, event: FarmEvent): void {
  for (const ref of event.subjects) {
    const s = state.subjects.get(ref.id);
    if (s && !s.event_ids.includes(event.id)) s.event_ids.push(event.id);
  }
}

export function applyCoreEvent(state: ProjectionState, event: FarmEvent, ctx: ReducerContext): void {
  const reducer = reducers[event.type as CoreEvent['type']] as Reducer<CoreEvent['type']> | undefined;
  reducer?.(state, event as CoreEvent, ctx);
}
