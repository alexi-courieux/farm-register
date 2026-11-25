// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { CoreEventPayloads, CoreEventType, EventEnvelope, SubjectRef } from './generated/core-events.ts';

export type { AttachmentRef, CoreEventPayloads, CoreEventType, EventEnvelope, SubjectRef } from './generated/core-events.ts';
export { CORE_EVENT_TYPES, CORE_EVENT_VERSIONS } from './generated/core-events.ts';

/** Any event, core or module, as stored in the log. */
export type FarmEvent = EventEnvelope;

/** A core event with its typed payload. */
export type CoreEvent<T extends CoreEventType = CoreEventType> = {
  [K in T]: Omit<EventEnvelope, 'type' | 'payload'> & { type: K; payload: CoreEventPayloads[K] };
}[T];

export function isCoreEvent<E extends { type: string }, T extends CoreEventType>(event: E, type: T): event is E & CoreEvent<T> {
  return event.type === type;
}

/** The namespace (module id, or `core`) of an event type. */
export function namespaceOf(type: string): string {
  const dot = type.indexOf('.');
  return dot === -1 ? '' : type.slice(0, dot);
}

export function subjectsOfKind(event: Pick<FarmEvent, 'subjects'>, kind: string): SubjectRef[] {
  return event.subjects.filter((s) => s.kind === kind);
}

/** Orders events the way projections replay them: by occurred_at, then id. */
export function compareEvents(a: Pick<FarmEvent, 'occurred_at' | 'id'>, b: Pick<FarmEvent, 'occurred_at' | 'id'>): number {
  const ta = Date.parse(a.occurred_at);
  const tb = Date.parse(b.occurred_at);
  if (ta !== tb) return ta - tb;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Calendar date (YYYY-MM-DD) of an ISO date-time, in its own offset. */
export function dateOf(dateTime: string): string {
  return dateTime.slice(0, 10);
}
