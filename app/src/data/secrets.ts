// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Where the device tokens of the accounts signed in on this device are kept (ADR 0014). On
 * Android: encrypted with a key held in the Android Keystore, which never leaves it. The app's
 * page reaches it through the SecureTokens plugin; the hidden background-sync page through its
 * message channel. In a browser there is no such store: tokens stay in the device record
 * (IndexedDB), as before.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

export interface SecretStore {
  getAll(): Promise<Record<string, string>>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

interface SecureTokensPlugin {
  getAll(): Promise<{ values: Record<string, string> }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
}

const SecureTokens = registerPlugin<SecureTokensPlugin>('SecureTokens');

/** The Keystore-backed store of the Android app's page. */
const pluginStore: SecretStore = {
  getAll: async () => (await SecureTokens.getAll()).values ?? {},
  set: (key, value) => SecureTokens.set({ key, value }),
  remove: (key) => SecureTokens.remove({ key }),
};

type Channel = { postMessage(message: string): void; addEventListener(type: 'message', listener: (e: { data: unknown }) => void): void };

/**
 * The same store, from the hidden background-sync page: asked over the message channel the job
 * opened for the app's own origin (BackgroundSync.java). One request at a time.
 */
export function channelStore(channel: Channel): SecretStore {
  let queue: Promise<unknown> = Promise.resolve();
  let next = 0;
  /** The request waiting for its answer: an answer with another id (a late one) is ignored. */
  let pending: { id: string; resolve: (data: Record<string, unknown>) => void } | undefined;
  channel.addEventListener('message', (e) => {
    if (typeof e.data !== 'string' || !pending) return;
    let answer: Record<string, unknown>;
    try {
      answer = JSON.parse(e.data) as Record<string, unknown>;
    } catch {
      return;
    }
    if (answer['id'] !== pending.id) return;
    const { resolve } = pending;
    pending = undefined;
    resolve(answer);
  });
  const ask = (request: Record<string, string>): Promise<Record<string, unknown>> => {
    const run = queue.then(
      () =>
        new Promise<Record<string, unknown>>((resolve, reject) => {
          const id = String(++next);
          const timer = setTimeout(() => {
            if (pending?.id === id) pending = undefined;
            reject(new Error('secure store did not answer'));
          }, 10_000);
          pending = {
            id,
            resolve: (answer) => {
              clearTimeout(timer);
              if (answer['ok'] === true) resolve(answer);
              else reject(new Error('secure store refused'));
            },
          };
          // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a WebMessageListener channel, not a window: no target origin.
          channel.postMessage(JSON.stringify({ ...request, id }));
        }),
    );
    queue = run.catch(() => undefined);
    return run;
  };
  return {
    getAll: async () => ((await ask({ type: 'secrets.getAll' }))['values'] as Record<string, string> | undefined) ?? {},
    set: async (key, value) => void (await ask({ type: 'secrets.set', key, value })),
    remove: async (key) => void (await ask({ type: 'secrets.remove', key })),
  };
}

/** The store of this page: the Android app's, the hidden page's, or none in a browser. */
export function deviceSecrets(backgroundPage: boolean): SecretStore | undefined {
  // The hidden page is a plain web view (no Capacitor bridge): only its channel reaches the store.
  const channel = (globalThis as { FarmRegisterBackground?: Channel }).FarmRegisterBackground;
  if (backgroundPage) return channel ? channelStore(channel) : undefined;
  if (Capacitor.getPlatform() === 'android') return pluginStore;
  return undefined;
}

/** An in-memory store, for tests. */
export class MemorySecretStore implements SecretStore {
  readonly values = new Map<string, string>();
  async getAll(): Promise<Record<string, string>> {
    return Object.fromEntries(this.values);
  }
  async set(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }
  async remove(key: string): Promise<void> {
    this.values.delete(key);
  }
}
