// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Reminders engine (roadmap Phase 3): what is coming up or overdue, computed from the
 * current state and the log. The kernel's own reminders (withdrawal ends, vaccine boosters,
 * expected births) are code here; modules add theirs declaratively (`ReminderRule`), for
 * example weaning age or a country's notification deadlines. Nothing is stored: reminders
 * are recomputed whenever the state changes, like any projection.
 */
import type { ReminderRule } from '@farm-register/module-sdk';
import { dateOf, type FarmEvent } from './events.ts';
import { getPath } from './paths.ts';
import { effectiveEvents } from './projection/effective.ts';
import type { AnimalState, ProjectionState } from './projection/state.ts';
import type { Registry } from './registry.ts';

export interface Reminder {
  /** Stable for a given rule, subject and due date (to mark it done). */
  key: string;
  /** `core`, or the module whose rule it is (for its strings). */
  moduleId: string;
  rule: string;
  /** i18n key: in the app strings for core, in the module's strings otherwise. */
  title: string;
  /** Values for the title, besides `animal` and `date`. */
  params?: Record<string, string>;
  due: string;
  /** Before the due date, due today, or past it. */
  status: 'upcoming' | 'due' | 'overdue';
  animal_id?: string;
  event_id?: string;
  scope: string;
  source?: string;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function dateIn(value: unknown): string | undefined {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? dateOf(value) : undefined;
}

function inHerd(a: AnimalState): boolean {
  return a.status === 'present' || a.status === 'away';
}

function make(input: Omit<Reminder, 'key' | 'status'>, today: string, window: { before: number; after: number }): Reminder | undefined {
  if (today < addDays(input.due, -window.before) || today > addDays(input.due, window.after)) return undefined;
  const status = input.due > today ? 'upcoming' : input.due === today ? 'due' : 'overdue';
  const key = [input.moduleId, input.rule, input.animal_id ?? input.event_id ?? '', input.params?.['what'] ?? '', input.due].join('/');
  return { ...input, key, status };
}

/** The kernel's reminders for one animal in the herd. */
function coreReminders(a: AnimalState, today: string): Reminder[] {
  const out: (Reminder | undefined)[] = [];
  const base = { moduleId: 'core', animal_id: a.id };
  for (const kind of ['meat', 'milk'] as const) {
    const until = a.withdrawal[`${kind}_until`];
    if (until) out.push(make({ ...base, rule: `${kind}_withdrawal_ends`, title: `reminders.core.${kind}_withdrawal_ends`, due: until, scope: 'register.read' }, today, { before: 3, after: 0 }));
  }
  for (const [what, v] of Object.entries(a.vaccinations)) {
    if (v.next_due_on) out.push(make({ ...base, rule: 'booster', title: 'reminders.core.booster', params: { what }, due: v.next_due_on, scope: 'health.write' }, today, { before: 14, after: 30 }));
  }
  // Expected birth: from the latest pregnancy check if it is newer than the breeding, else the breeding.
  if (a.sex === 'female') {
    const checkIsNewer = a.pregnancy && (!a.breeding || a.pregnancy.at >= a.breeding.at);
    const due = checkIsNewer ? (a.pregnancy?.result === 'not_pregnant' ? undefined : a.pregnancy?.expected_due_date) : a.breeding?.expected_due_date;
    if (due) out.push(make({ ...base, rule: 'expected_birth', title: 'reminders.core.expected_birth', due, scope: 'register.read' }, today, { before: 14, after: 21 }));
  }
  return out.filter((r): r is Reminder => !!r);
}

function matchesAnimal(rule: ReminderRule, a: AnimalState): boolean {
  if (rule.species && !rule.species.includes(a.species)) return false;
  if (rule.sex && a.sex !== rule.sex) return false;
  for (const w of rule.where ?? []) {
    const v = getPath(a, w.path);
    if ('exists' in w ? (v !== undefined && v !== null) !== w.exists : !w.in.includes(v as never)) return false;
  }
  return true;
}

/** A module's declarative rule, evaluated over the herd, the log or its records. */
function moduleReminders(rule: ReminderRule & { moduleId: string }, state: ProjectionState, events: readonly FarmEvent[], today: string): Reminder[] {
  const out: (Reminder | undefined)[] = [];
  const base = { moduleId: rule.moduleId, rule: rule.id, title: rule.title, scope: rule.scope, ...(rule.source ? { source: rule.source } : {}) };
  const dueFrom = (value: unknown) => {
    const d = dateIn(value);
    return d ? addDays(d, rule.offsetDays ?? 0) : undefined;
  };
  const herd = () => [...state.subjects.values()].filter((s): s is AnimalState => s.kind === 'animal' && inHerd(s));

  if ('animal' in rule.from) {
    const path = rule.from.animal;
    for (const a of herd()) {
      const due = matchesAnimal(rule, a) ? dueFrom(getPath(a, path)) : undefined;
      if (due) out.push(make({ ...base, animal_id: a.id, due }, today, rule.window));
    }
  } else if ('event' in rule.from) {
    const { event: type, date = 'occurred_at', when } = rule.from;
    for (const e of events) {
      if (e.type !== type) continue;
      if (when && !when.in.includes(getPath(e.payload, when.field) as never)) continue;
      // About the first animal of the event that matches (for a birth: the mother). It may have
      // left since: an exit still has to be notified.
      const a = e.subjects.map((s) => state.subjects.get(s.id)).find((s): s is AnimalState => s?.kind === 'animal' && s.status !== 'stillborn' && matchesAnimal(rule, s));
      const due = a ? dueFrom(getPath(e, date)) : undefined;
      if (a && due) out.push(make({ ...base, animal_id: a.id, event_id: e.id, due }, today, rule.window));
    }
  } else {
    const { record: kind, field } = rule.from;
    for (const r of state.records.values()) {
      if (r.module_id !== rule.moduleId || r.kind !== kind || !r.subject) continue;
      const a = state.subjects.get(r.subject);
      if (a?.kind !== 'animal' || !inHerd(a) || !matchesAnimal(rule, a)) continue;
      const due = dueFrom(r.data[field]);
      if (due) out.push(make({ ...base, animal_id: a.id, due }, today, rule.window));
    }
  }
  return out.filter((r): r is Reminder => !!r);
}

/**
 * Reminders showing on `today` (YYYY-MM-DD, the farmer's calendar date), soonest first.
 * Filtering by the person's scopes and hiding the ones marked done is up to the caller.
 */
export function evaluateReminders(state: ProjectionState, log: readonly FarmEvent[], registry: Registry, today: string): Reminder[] {
  const events = effectiveEvents(log).events;
  const out: Reminder[] = [];
  for (const s of state.subjects.values()) if (s.kind === 'animal' && inHerd(s)) out.push(...coreReminders(s, today));
  for (const rule of registry.reminders) out.push(...moduleReminders(rule, state, events, today));
  return out.toSorted((a, b) => a.due.localeCompare(b.due) || a.key.localeCompare(b.key));
}
