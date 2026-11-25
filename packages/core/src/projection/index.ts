// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Projection engine: replays the event log into subjects and module_records.
 *
 * Deterministic: the same log gives the same state whatever order events were
 * received in, because replay is ordered by (occurred_at, id) after corrections
 * and voids are applied. Phase 2 stores the result in SQLite and can rebuild it
 * at any time.
 */
import type { FarmEvent } from '../events.ts';
import type { Registry } from '../registry.ts';
import { appendToTimelines, applyCoreEvent, trackSubjects, type ReducerContext } from './core-reducers.ts';
import { effectiveEvents } from './effective.ts';
import { applyModuleProjections } from './module-reducers.ts';
import type { ProjectionState } from './state.ts';

export * from './state.ts';
export { effectiveEvents } from './effective.ts';

export function project(log: readonly FarmEvent[], registry: Registry): ProjectionState {
  const { events, issues, correctedBy } = effectiveEvents(log);
  const state: ProjectionState = { subjects: new Map(), records: new Map(), issues, ignored_event_ids: [], corrected_by: correctedBy };
  const ctx: ReducerContext = {
    gestationDays: (species) => registry.species.find((s) => s.id === species)?.gestationDays,
  };

  for (const event of events) {
    const info = registry.eventType(event.type);
    if (!info) {
      state.ignored_event_ids.push(event.id);
      continue;
    }
    trackSubjects(state, event);
    if (info.moduleId === 'core') applyCoreEvent(state, event, ctx);
    applyModuleProjections(state, event, registry.projections);
    appendToTimelines(state, event);
  }
  return state;
}
