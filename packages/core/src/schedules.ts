// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Entries a module's schedule rules say are due today (a daily feed ration): pure, so the app
 * only has to record what this returns. See `ScheduleRule` in `packages/module-sdk` for the
 * rules of the game. Ids are UUIDv5, so two devices generate the same entry and sync keeps one.
 */
import { dateOf, type FarmEvent, type SubjectRef } from './events.ts';
import { uuidv5 } from './ids.ts';
import type { ProjectionState } from './projection/state.ts';
import type { Registry } from './registry.ts';

/** Fixed, so every device of every farm derives the same ids from the same names. */
export const SCHEDULE_NAMESPACE = 'b0a7f3de-5a1c-5b8e-9d27-6f1c34a7d0e2';

export interface ScheduledEntry {
  id: string;
  type: string;
  occurred_at: string;
  subjects: SubjectRef[];
  payload: Record<string, unknown>;
}

const DEFAULT_CATCH_UP_DAYS = 14;

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function dueScheduleEntries(registry: Registry, state: ProjectionState, log: readonly FarmEvent[], farmId: string, today: string): ScheduledEntry[] {
  if (!registry.schedules.length) return [];
  const known = new Set(log.map((e) => e.id));
  const out: ScheduledEntry[] = [];
  for (const rule of registry.schedules) {
    for (const record of state.records.values()) {
      if (record.module_id !== rule.moduleId || record.kind !== rule.record || !record.subject) continue;
      const dates = record.data[rule.dates];
      const amounts = record.data[rule.amounts];
      if (!Array.isArray(dates) || !Array.isArray(amounts) || !dates.length) continue;
      const changes = dates.flatMap((d, i) => (typeof d === 'string' && typeof amounts[i] === 'number' ? [{ from: dateOf(d), amount: amounts[i] as number }] : []));
      if (!changes.length) continue;
      const other = rule.subjects.other ? record.data[rule.subjects.other.field] : undefined;
      if (rule.subjects.other && typeof other !== 'string') continue;
      const subjects: SubjectRef[] = [{ kind: rule.subjects.kind, id: record.subject }, ...(rule.subjects.other && typeof other === 'string' ? [{ kind: rule.subjects.other.kind, id: other }] : [])];

      const first = changes.reduce((min, c) => (c.from < min ? c.from : min), changes[0]?.from ?? today);
      const earliest = addDays(today, -(rule.catchUpDays ?? DEFAULT_CATCH_UP_DAYS));
      for (let day = first > earliest ? first : earliest; day <= today; day = addDays(day, 1)) {
        // The amount of a day is the latest change on or before it (the changes are in date order).
        const amount = changes.findLast((c) => c.from <= day)?.amount ?? 0;
        if (amount <= 0) continue;
        const id = uuidv5(`${farmId}/${rule.moduleId}/${rule.id}/${record.id}/${day}`, SCHEDULE_NAMESPACE);
        if (known.has(id)) continue;
        out.push({ id, type: rule.event, occurred_at: `${day}T12:00:00Z`, subjects, payload: { ...rule.payload, [rule.amountField]: amount } });
      }
    }
  }
  return out.toSorted((a, b) => a.occurred_at.localeCompare(b.occurred_at) || a.id.localeCompare(b.id));
}
