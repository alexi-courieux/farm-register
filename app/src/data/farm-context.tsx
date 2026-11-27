// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { can as canScope, effectiveEvents, type FarmEvent } from '@farm-register/core';
import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { membershipOf, type FarmSnapshot, type FarmStore } from './farm-store.ts';

const FarmContext = createContext<FarmStore | null>(null);

export function FarmProvider({ store, children }: { store: FarmStore; children: ReactNode }) {
  return <FarmContext.Provider value={store}>{children}</FarmContext.Provider>;
}

export function useFarmStore(): FarmStore {
  const store = useContext(FarmContext);
  if (!store) throw new Error('useFarmStore needs a FarmProvider');
  return store;
}

export function useFarm(): FarmSnapshot {
  const store = useFarmStore();
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

const effectiveCache = new WeakMap<readonly FarmEvent[], FarmEvent[]>();

/** The log with corrections applied and voided entries left out, worked out once per log for every field that needs it. */
export function useEffectiveEvents(): FarmEvent[] {
  const { events } = useFarm();
  let effective = effectiveCache.get(events);
  if (!effective) {
    effective = effectiveEvents(events).events;
    effectiveCache.set(events, effective);
  }
  return effective;
}

/** Whether the current profile has a scope now (to hide actions it can't take). */
export function useCan(): (scope: string) => boolean {
  const { currentUser } = useFarm();
  return useMemo(() => (scope: string) => !!currentUser && canScope(membershipOf(currentUser), scope, new Date().toISOString()), [currentUser]);
}

/** Events by id, for timelines and corrections. */
export function useEventsById(): Map<string, FarmEvent> {
  const { events } = useFarm();
  return useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);
}
