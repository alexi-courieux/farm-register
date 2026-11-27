// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Which entries the farm's History page shows, newest first. Kept apart from the screen so it can be tested. */
import type { AnimalState, FarmEvent, Registry, SubjectState } from '@farm-register/core';
import { matchesSearch } from '@/features/animals/display';

export interface HistoryFilters {
  /** Animals found by work number, ID or name; also matches the entry type's name. */
  query?: string;
  /** One animal (or group, or contact): its own timeline. */
  subject?: string;
  /** Entries about animals of this group, or about the group itself. */
  group?: string;
  type?: string;
  author?: string;
  /** Calendar dates (YYYY-MM-DD), both included. */
  from?: string;
  to?: string;
}

export interface HistoryContext {
  subjects: ReadonlyMap<string, SubjectState>;
  registry: Registry | undefined;
  typeLabel?: (type: string) => string;
}

/** Newest first: by when it happened, then by when it was written down. */
export function newestFirst(a: FarmEvent, b: FarmEvent): number {
  return Date.parse(b.occurred_at) - Date.parse(a.occurred_at) || Date.parse(b.recorded_at) - Date.parse(a.recorded_at) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

const idsOf = (s: SubjectState | undefined): readonly string[] => s?.event_ids ?? [];

/**
 * `events` are the effective ones (corrections applied, cancelled entries gone). Whom an entry
 * is about comes from each subject's timeline, so a birth shows up under its newborns too.
 */
export function filterHistory(events: readonly FarmEvent[], f: HistoryFilters, ctx: HistoryContext): FarmEvent[] {
  const sets: Set<string>[] = [];
  if (f.subject) sets.push(new Set(idsOf(ctx.subjects.get(f.subject))));
  if (f.group) {
    const g = ctx.subjects.get(f.group);
    const members = g?.kind === 'group' ? g.member_ids : [];
    sets.push(new Set([...idsOf(g), ...members.flatMap((m) => idsOf(ctx.subjects.get(m)))]));
  }
  const typed = f.query?.trim() ?? '';
  const query = typed.toLowerCase();
  let found: Set<string> | undefined;
  if (query) {
    const animals = [...ctx.subjects.values()].filter((s): s is AnimalState => s.kind === 'animal' && matchesSearch(s, typed, ctx.registry));
    found = new Set(animals.flatMap((a) => a.event_ids));
  }
  return events
    .filter(
      (e) =>
        sets.every((s) => s.has(e.id)) &&
        (!query || found?.has(e.id) || !!ctx.typeLabel?.(e.type).toLowerCase().includes(query)) &&
        (!f.type || e.type === f.type) &&
        (!f.author || e.author === f.author) &&
        (!f.from || e.occurred_at.slice(0, 10) >= f.from) &&
        (!f.to || e.occurred_at.slice(0, 10) <= f.to),
    )
    .toSorted(newestFirst);
}
