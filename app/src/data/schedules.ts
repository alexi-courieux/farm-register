// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Records the entries a module's schedule says are due (a daily feed ration), whenever the app is
 * open: at start, on return to the app, when something is recorded or synced, and when the day
 * changes. The core works out what is due (`dueScheduleEntries`); this only records it. Entries
 * have fixed ids, so running it twice, or on two devices, records each one once. Nothing waits on
 * the network, and nobody is asked: it records as the person signed in, and does nothing if they
 * may not record that kind of entry (a vet).
 */
import { dueScheduleEntries } from '@farm-register/core';
import type { FarmsManager } from './farms.ts';
import type { FarmStore } from './farm-store.ts';
import { today } from './time.ts';

const CHECK_MS = 10 * 60 * 1000;

/** Records what is due on this store. Returns how many entries were recorded. */
export async function recordDueSchedules(store: FarmStore, now: Date = new Date()): Promise<number> {
  const { registry, projection, events, farm, currentUser, status } = store.getSnapshot();
  if (status !== 'ready' || !registry || !projection || !farm || !currentUser || !registry.schedules.length) return 0;
  const due = dueScheduleEntries(registry, projection, events, farm.id, today(now));
  if (!due.length) return 0;
  const result = await store.appendEvents(due.map(({ id, type, occurred_at, subjects, payload }) => ({ id, type, occurred_at, subjects, payload })));
  return result.ok ? result.events.length : 0;
}

export class ScheduleRunner {
  private lastKey = '';
  private running = false;
  private again = false;

  constructor(
    private readonly farms: FarmsManager,
    private readonly now: () => Date = () => new Date(),
  ) {}

  start(): () => void {
    let stopStore: (() => void) | undefined;
    let watched: FarmStore | undefined;
    const watch = () => {
      const store = this.farms.current;
      if (store === watched) return;
      stopStore?.();
      watched = store;
      stopStore = store?.subscribe(() => void this.check());
      void this.check();
    };
    const unsubscribeFarms = this.farms.subscribe(watch);
    const onVisible = () => {
      if (globalThis.document?.visibilityState === 'visible') void this.check();
    };
    globalThis.document?.addEventListener('visibilitychange', onVisible);
    const interval = setInterval(() => void this.check(), CHECK_MS);
    watch();
    return () => {
      unsubscribeFarms();
      stopStore?.();
      globalThis.document?.removeEventListener('visibilitychange', onVisible);
      clearInterval(interval);
    };
  }

  /** Records what is due, once per farm, person, day and state of the log (recording changes it, and then nothing more is due). */
  async check(): Promise<void> {
    const store = this.farms.current;
    if (!store) return;
    if (this.running) {
      this.again = true;
      return;
    }
    const s = store.getSnapshot();
    const key = `${s.farm?.id}|${s.currentUser?.id}|${today(this.now())}|${s.events.length}|${s.enabledModules.join(',')}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.running = true;
    try {
      await recordDueSchedules(store, this.now());
    } catch (error) {
      // Only the kind of error, never data from the register.
      console.error('Scheduled entries failed', error instanceof Error ? error.name : 'unknown');
    } finally {
      this.running = false;
    }
    if (this.again) {
      this.again = false;
      void this.check();
    }
  }
}
