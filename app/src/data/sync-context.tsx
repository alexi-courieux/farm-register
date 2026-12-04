// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { FarmProvider } from './farm-context.tsx';
import type { FarmsManager, FarmsSnapshot } from './farms.ts';
import { ScheduleRunner } from './schedules.ts';
import type { SyncEngine, SyncStatus } from './sync.ts';

const Ctx = createContext<{ farms: FarmsManager; sync: SyncEngine } | null>(null);

/** The device's farms and the sync engine; provides the open farm's store to the rest of the app. */
export function DeviceProvider({ farms, sync, children, loading }: { farms: FarmsManager; sync: SyncEngine; children: ReactNode; loading: ReactNode }) {
  const snap = useSyncExternalStore(farms.subscribe, farms.getSnapshot);
  useEffect(() => sync.start(), [sync]);
  // Daily entries a module's schedule says are due (a feed ration), recorded while the app is open.
  useEffect(() => new ScheduleRunner(farms).start(), [farms]);
  return <Ctx.Provider value={{ farms, sync }}>{snap.store ? <FarmProvider store={snap.store}>{children}</FarmProvider> : snap.status === 'error' ? <p role="alert" className="p-8 text-center text-destructive">{snap.error}</p> : loading}</Ctx.Provider>;
}

function useDevice() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('Needs a DeviceProvider');
  return ctx;
}

export const useFarmsManager = (): FarmsManager => useDevice().farms;
export const useSyncEngine = (): SyncEngine => useDevice().sync;

export function useFarms(): FarmsSnapshot {
  const farms = useFarmsManager();
  return useSyncExternalStore(farms.subscribe, farms.getSnapshot);
}

export function useSyncStatus(): SyncStatus {
  const sync = useSyncEngine();
  return useSyncExternalStore(sync.subscribe, sync.getStatus);
}
