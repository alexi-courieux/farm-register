// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { can as canScope, type FarmEvent } from '@farm-register/core';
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
