// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * What belongs to the device rather than to one farm (ADR 0010): its id, the accounts signed in
 * on it (one per person on a shared phone, on any number of servers) and the farms it holds,
 * each in its own database. Kept as one small record in the device storage, never in backups.
 */
import { uuidv7 } from '@farm-register/core';
import type { FileStore } from './files.ts';
import type { SecretStore } from './secrets.ts';

export interface Account {
  server: string;
  user_id: string;
  email: string;
  display_name: string;
  /**
   * The device token (a secret: never logged, never in backups). With a secure store (Android,
   * ADR 0014) it is kept there, not in the saved device record.
   */
  token: string;
}

/**
 * Where the offer to save a farm online stands on this device (ADR 0013; the rules are in
 * features/setup/online-offer.ts). A preference, not a fact about the farm: never in the register.
 * - `pending`: the step is shown (just set up, or asked again from the reminder);
 * - `skipped`: kept on this phone at setup; the reminder may come once;
 * - `dismissed`: said no twice; only Settings offers it now;
 * - `done`: the farm went online.
 */
export interface OnlineOffer {
  state: 'pending' | 'skipped' | 'dismissed' | 'done';
  /** The day the farm was set up (YYYY-MM-DD). */
  since: string;
  /** The step was opened again from the reminder: a second "no" is final. */
  reminded?: boolean;
}

export interface FarmEntry {
  id: string;
  name: string;
  /** The key of the farm's database in the device storage. */
  db_key: string;
  /** The offer to save this farm online, for a farm set up on this device (ADR 0013). */
  online_offer?: OnlineOffer;
}

export interface DeviceRecord {
  device_id: string;
  accounts: Account[];
  farms: FarmEntry[];
  current_farm?: string;
  /**
   * Accounts signed out from another device (`device_signed_out`) whose farms on this device are
   * still to be deleted. Kept until every farm was decided, so a crash or a farm that couldn't be
   * opened doesn't leave a copy behind (ADR 0010).
   */
  signed_out?: { server: string; user_id: string }[];
  /**
   * Accounts whose token the secure store couldn't give this time (the Keystore failing for a
   * moment): kept in the saved record, not used until a later start reads them (ADR 0014).
   */
  unreadable_accounts?: Omit<Account, 'token'>[];
}

const KEY = 'device';

/** The key of an account's token in the secure store. */
export const secretKey = (a: Pick<Account, 'server' | 'user_id'>): string => `token:${a.server}|${a.user_id}`;

const sameAccount = (a: Pick<Account, 'server' | 'user_id'>, b: Pick<Account, 'server' | 'user_id'>): boolean => a.server === b.server && a.user_id === b.user_id;

/** The store's tokens, or undefined when it can't be read right now (tried three times). */
async function readSecrets(secrets: SecretStore): Promise<Record<string, string> | undefined> {
  for (let i = 0; i < 3; i++) {
    try {
      return await secrets.getAll();
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  return undefined;
}

/**
 * Reads the device record. With a secure store, accounts get their tokens from it.
 * - A token still in the record (saved before ADR 0014, or kept there when the store failed to
 *   save it) is the newest: it is used, and moved to the store by the next save.
 * - An account whose token the store doesn't have (its key is gone: a restore on another phone)
 *   is dropped, and its person signs in again.
 * - When the store can't be read right now, accounts without a token in the record are kept
 *   aside (`unreadable_accounts`), never dropped for a passing failure.
 */
export async function loadDevice(files: FileStore, makeId: () => string = () => uuidv7(), secrets?: SecretStore): Promise<DeviceRecord> {
  const saved = await files.get(KEY);
  if (saved && typeof saved === 'object' && typeof (saved as DeviceRecord).device_id === 'string') {
    const d = saved as DeviceRecord;
    let accounts = [...(d.accounts ?? []), ...((d.unreadable_accounts ?? []) as Account[])];
    let unreadable: Omit<Account, 'token'>[] = [];
    if (secrets && accounts.length) {
      const tokens = accounts.some((a) => !a.token) ? await readSecrets(secrets) : {};
      if (tokens) {
        accounts = accounts.flatMap((a) => {
          const token = a.token || tokens[secretKey(a)];
          return token ? [{ ...a, token }] : [];
        });
      } else {
        unreadable = accounts.filter((a) => !a.token).map(({ token: _token, ...rest }) => rest);
        accounts = accounts.filter((a) => a.token);
      }
    }
    return {
      device_id: d.device_id,
      accounts,
      farms: d.farms ?? [],
      ...(d.current_farm ? { current_farm: d.current_farm } : {}),
      ...(d.signed_out?.length ? { signed_out: d.signed_out } : {}),
      ...(unreadable.length ? { unreadable_accounts: unreadable } : {}),
    };
  }
  return { device_id: makeId(), accounts: [], farms: [] };
}

/**
 * Saves the device record. With a secure store, tokens go there first and the record keeps the
 * accounts without them; tokens of accounts no longer on the device are then removed, but only
 * when the store could be read and no account is waiting for it (`unreadable_accounts`).
 */
export async function saveDevice(files: FileStore, device: DeviceRecord, secrets?: SecretStore): Promise<void> {
  if (!secrets) {
    await files.put(KEY, structuredClone(device));
    return;
  }
  const stored = await secrets.getAll().catch(() => undefined);
  const failed = new Set<string>();
  for (const a of device.accounts) {
    if (stored?.[secretKey(a)] === a.token) continue;
    // A Keystore that fails (it happens on some phones): the token stays in the record, as in a browser.
    await secrets.set(secretKey(a), a.token).catch(() => failed.add(secretKey(a)));
  }
  const unreadable = (device.unreadable_accounts ?? []).filter((u) => !device.accounts.some((a) => sameAccount(a, u)));
  const { unreadable_accounts: _u, ...rest } = device;
  await files.put(
    KEY,
    structuredClone({
      ...rest,
      accounts: device.accounts.map(({ token, ...other }) => (failed.has(secretKey(other)) ? { ...other, token } : other)),
      ...(unreadable.length ? { unreadable_accounts: unreadable } : {}),
    }),
  );
  if (!stored || unreadable.length) return;
  const keep = new Set(device.accounts.map(secretKey));
  for (const key of Object.keys(stored)) if (key.startsWith('token:') && !keep.has(key)) await secrets.remove(key).catch(() => undefined);
}

export const accountsOn = (device: DeviceRecord, server: string): Account[] => device.accounts.filter((a) => a.server === server);
