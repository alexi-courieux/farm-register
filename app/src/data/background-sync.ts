// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Sync while the app is closed (ADR 0011). On Android a periodic job (WorkManager) either asks
 * the app's own page to sync, if the app is still in memory, or loads this page in a hidden web
 * view with `?background-sync`, which syncs every farm on a server and reports back.
 *
 * Both pages use the same databases (IndexedDB) and each holds its farms in memory, so they must
 * never run at the same time: the app holds a lock for as long as it is open, and the hidden page
 * only syncs if it gets that lock at once. When the app is opened, Android stops the hidden page
 * first (its last write either happened or didn't: pushes are idempotent, ADR 0009).
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { FarmsManager } from './farms.ts';
import type { AllFarmsResult, SyncEngine } from './sync.ts';

export const STORAGE_LOCK = 'farm-register-storage';
export const BACKGROUND_PARAM = 'background-sync';

export type BackgroundResult = ({ status: 'done' } & AllFarmsResult) | { status: 'busy' } | { status: 'error' };

interface BackgroundSyncPlugin {
  isEnabled(): Promise<{ enabled: boolean }>;
  setEnabled(options: { enabled: boolean }): Promise<void>;
  done(options: { result: string }): Promise<void>;
}

/** The Android side: the job's on/off switch, and where the app's page reports a sync. */
export const BackgroundSync = registerPlugin<BackgroundSyncPlugin>('BackgroundSync');

/** Whether this device can sync while the app is closed (Android only for now). */
export const backgroundSyncAvailable = (): boolean => Capacitor.getPlatform() === 'android';

export const isBackgroundPage = (): boolean => new URLSearchParams(globalThis.location?.search ?? '').has(BACKGROUND_PARAM);

/** Counts and a status only, with the job's run id: never anything from the farm's records. */
const summary = (run: string, r: BackgroundResult): string => JSON.stringify({ run, ...r });

/**
 * The app, on Android: holds the storage lock for as long as it is open. Resolves once it has it,
 * so a sync running in the hidden page finishes (or is stopped) before the farms are loaded.
 */
export function holdStorageLock(locks: LockManager | undefined = globalThis.navigator?.locks): Promise<void> {
  if (!locks || !Capacitor.isNativePlatform()) return Promise.resolve();
  return new Promise((acquired) => {
    void locks.request(STORAGE_LOCK, () => {
      acquired();
      return new Promise<never>(() => {});
    });
  });
}

/** The app, on Android: lets the background job ask the open app to sync every farm. */
export function answerBackgroundJob(sync: SyncEngine): void {
  if (!backgroundSyncAvailable()) return;
  (globalThis as { farmRegisterBackgroundSync?: (run: string) => Promise<void> }).farmRegisterBackgroundSync = async (run) => {
    let result: BackgroundResult;
    try {
      result = { status: 'done', ...(await sync.syncAllFarms()) };
    } catch {
      result = { status: 'error' };
    }
    await BackgroundSync.done({ result: summary(run, result) });
  };
}

/** The hidden page: syncs every farm if the app isn't using the storage, then reports to the job. */
export async function runBackgroundPage(farms: FarmsManager, sync: SyncEngine, locks: LockManager | undefined = globalThis.navigator?.locks): Promise<BackgroundResult> {
  const work = async (): Promise<BackgroundResult> => {
    await farms.loadForBackground();
    return { status: 'done', ...(await sync.syncAllFarms()) };
  };
  let result: BackgroundResult;
  try {
    // Without Web Locks (a very old system WebView) it can't know the app is away: it doesn't sync.
    result = locks ? await locks.request(STORAGE_LOCK, { ifAvailable: true }, (lock) => (lock ? work() : { status: 'busy' as const })) : { status: 'busy' };
  } catch {
    result = { status: 'error' };
  }
  // A message channel the job opened for https://localhost only (WebViewCompat.addWebMessageListener).
  const run = new URLSearchParams(globalThis.location?.search ?? '').get(BACKGROUND_PARAM) ?? '';
  (globalThis as { FarmRegisterBackground?: { postMessage(message: string): void } }).FarmRegisterBackground?.postMessage(summary(run, result));
  return result;
}
