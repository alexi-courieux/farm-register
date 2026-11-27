// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * One page at a time on the device's storage (ADR 0011). Each page loads its farms' databases into
 * memory and writes whole files back, so two pages working at once (two browser tabs, or the app
 * and the Android background sync) would overwrite each other's writes and could lose an entry.
 *
 * The page that has the storage holds a Web Lock for as long as it is open.
 * - In the Android app there is only one app page: it waits for the lock (a background sync that
 *   holds it is stopped as the app opens).
 * - In a browser, a second tab doesn't wait: it says the register is open in another tab and
 *   offers to use it here. Then the first tab stops writing, hands the lock over and says so.
 *   A tab closed elsewhere hands it over by itself.
 */

export const STORAGE_LOCK = 'farm-register-storage';
const CHANNEL = 'farm-register-storage';
/** A tab that doesn't answer (frozen, crashed) loses the storage after this. */
const TAKE_OVER_TIMEOUT_MS = 5000;
const TAKE_OVER_KEY = 'farm-register.take-over';

/**
 * - `waiting`: asking for the storage.
 * - `held`: this page has it (also when the browser has no Web Locks: as before).
 * - `elsewhere`: another tab has it.
 * - `handed_over`: this tab gave it to another one and stopped.
 */
export type StorageLockState = 'waiting' | 'held' | 'elsewhere' | 'handed_over';

export interface StorageLockOptions {
  locks?: LockManager | undefined;
  /** The Android app waits for the lock instead of offering to take it over. */
  wait?: boolean;
  /** Stops every write before the lock goes to another tab. */
  onRelease: () => void | Promise<void>;
  channel?: () => BroadcastChannel | undefined;
  session?: Storage | undefined;
}

export class StorageLock {
  private state: StorageLockState = 'waiting';
  private listeners = new Set<() => void>();
  private release?: () => void;
  private heldWaiters: (() => void)[] = [];
  private channel?: BroadcastChannel;
  private readonly locks?: LockManager;

  constructor(private readonly options: StorageLockOptions) {
    this.locks = 'locks' in options ? options.locks : globalThis.navigator?.locks;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = (): StorageLockState => this.state;

  private set(state: StorageLockState): void {
    this.state = state;
    if (state === 'held') for (const w of this.heldWaiters.splice(0)) w();
    for (const l of this.listeners) l();
  }

  /** Resolves once this page has the storage. */
  whenHeld(): Promise<void> {
    return this.state === 'held' ? Promise.resolve() : new Promise((resolve) => this.heldWaiters.push(resolve));
  }

  async start(): Promise<void> {
    if (!this.locks) return this.set('held');
    if (this.options.wait) return void this.request({});
    this.channel = this.options.channel ? this.options.channel() : typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : undefined;
    this.channel?.addEventListener('message', (e: MessageEvent) => {
      if ((e.data as { type?: string } | null)?.type === 'take-over' && this.state === 'held') void this.handOver();
    });
    const session = 'session' in this.options ? this.options.session : globalThis.sessionStorage;
    let takeOver = false;
    try {
      takeOver = session?.getItem(TAKE_OVER_KEY) === '1';
      session?.removeItem(TAKE_OVER_KEY);
    } catch {
      // No session storage: no take-over asked from a reload.
    }
    const got = await this.request({ ifAvailable: true });
    if (got) return;
    this.set('elsewhere');
    // Queued: if the other tab closes, this one gets the storage by itself.
    void this.request({});
    if (takeOver) this.takeOver();
  }

  /** In a tab that doesn't have the storage: asks the tab that has it to hand it over. */
  takeOver(): void {
    if (this.state !== 'elsewhere') return;
    this.set('waiting');
    this.channel?.postMessage({ type: 'take-over' });
    setTimeout(() => {
      if (this.state === 'waiting') void this.request({ steal: true });
    }, TAKE_OVER_TIMEOUT_MS);
  }

  /** In a tab that handed the storage over: reloads to take it back. */
  takeBack(reload: () => void = () => globalThis.location.reload()): void {
    try {
      (this.options.session ?? globalThis.sessionStorage)?.setItem(TAKE_OVER_KEY, '1');
    } catch {
      // Without session storage the reloaded tab offers the button again.
    }
    reload();
  }

  /** Resolves true once held; false if `ifAvailable` and another page has it. */
  private request(options: LockOptions): Promise<boolean> {
    const locks = this.locks as LockManager;
    return new Promise<boolean>((resolve) => {
      locks
        .request(STORAGE_LOCK, options, (lock) => {
          if (!lock) {
            resolve(false);
            return undefined;
          }
          if (this.state === 'held' || this.state === 'handed_over') return undefined;
          resolve(true);
          this.set('held');
          return new Promise<void>((released) => {
            this.release = released;
          });
        })
        .catch(() => {
          // Stolen by another tab that got no answer: stop at once.
          if (this.state === 'held') void this.handOver();
          resolve(false);
        });
    });
  }

  private async handOver(): Promise<void> {
    try {
      await this.options.onRelease();
    } finally {
      this.set('handed_over');
      this.release?.();
      this.release = undefined;
      this.channel?.close();
    }
  }
}
