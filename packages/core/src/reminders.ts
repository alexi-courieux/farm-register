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
import { CORE_PAYLOAD_SCHEMAS } from './generated/schemas.ts';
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
  // Stored in core.reminder_done entries (ADR 0012): this format must not change, or old marks stop matching.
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

/** Scopes a `core.reminder_done` can name: the enum of its schema. */
export const REMINDER_DONE_SCOPES: readonly string[] = (CORE_PAYLOAD_SCHEMAS['core.reminder_done'] as { properties: { scope: { enum: string[] } } }).properties.scope.enum;
const DONE_SCOPES = new Set(REMINDER_DONE_SCOPES);
/** Longest key an entry can carry (the schema's maxLength): a longer one can't be marked done. */
export const REMINDER_KEY_MAX = 300;

/**
 * The permission needed to mark a reminder done for the whole farm (ADR 0012): its own scope when
 * that is a write scope (a vet marks a booster), else register.write (seeing or printing isn't
 * enough to hide it from everyone, and read-only roles never write to the log).
 */
export function reminderDoneScope(reminderScope: string): string {
  return DONE_SCOPES.has(reminderScope) ? reminderScope : 'register.write';
}

/**
 * Whether a reminder was marked done for the farm: by a mark that declared the scope this reminder
 * needs. A mark claiming another scope (a vet's mark on a birth reminder) is ignored.
 */
export function isReminderDone(done: ReadonlyMap<string, string>, reminder: Pick<Reminder, 'key' | 'scope'>): boolean {
  return done.get(reminder.key) === reminderDoneScope(reminder.scope);
}

/** Whether a reminder can be marked done at all (its key fits in an entry). */
export const canMarkReminder = (reminder: Pick<Reminder, 'key'>): boolean => reminder.key.length <= REMINDER_KEY_MAX;

export interface ReminderGroup {
  /** Stable while the same reminders are in it. */
  key: string;
  /** What the group is about, the same while its animals are ticked one by one; undefined for a reminder on its own. */
  kind?: string;
  /** Soonest first; one reminder when there is nothing to group it with. */
  reminders: Reminder[];
  /** The earliest and the latest due date. */
  due: string;
  last_due: string;
  /** The most urgent status in the group. */
  status: Reminder['status'];
}

const URGENCY = { overdue: 2, due: 1, upcoming: 0 } as const;

/**
 * Reminders that read the same for several animals and can be grouped. Not withdrawal ends: their
 * date is the point (a grouped "ends on" date would be wrong for some animals), nor module rules,
 * whose titles may carry a deadline.
 */
const GROUPABLE = new Set(['core/booster', 'core/expected_birth']);

/**
 * Groups the reminders that are the same thing for several animals within the same few days
 * (the boosters of a whole group, the births of a batch), so a long list stays readable and can
 * be acted on at once. Same rule, `what` (case and spaces aside) and scope; a group spans
 * `spanDays` from its earliest due date. Other reminders stay on their own.
 */
export function groupReminders(reminders: readonly Reminder[], spanDays = 7): ReminderGroup[] {
  const groups: ReminderGroup[] = [];
  const open = new Map<string, ReminderGroup>();
  for (const r of reminders.toSorted((a, b) => a.due.localeCompare(b.due) || a.key.localeCompare(b.key))) {
    const groupable = !!r.animal_id && GROUPABLE.has(`${r.moduleId}/${r.rule}`);
    const kind = groupable ? [r.moduleId, r.rule, (r.params?.['what'] ?? '').trim().toLowerCase().replace(/\s+/g, ' '), r.scope].join('/') : undefined;
    const current = kind ? open.get(kind) : undefined;
    if (current && r.due <= addDays(current.due, spanDays - 1)) {
      current.reminders.push(r);
      current.last_due = r.due;
      if (URGENCY[r.status] > URGENCY[current.status]) current.status = r.status;
      continue;
    }
    const group: ReminderGroup = { key: kind ? `${kind}/${r.due}` : r.key, ...(kind ? { kind } : {}), reminders: [r], due: r.due, last_due: r.due, status: r.status };
    groups.push(group);
    if (kind) open.set(kind, group);
  }
  return groups.toSorted((a, b) => a.due.localeCompare(b.due) || a.key.localeCompare(b.key));
}
