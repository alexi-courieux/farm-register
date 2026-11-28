// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * What belongs to the device rather than to one farm (ADR 0010): its id, the accounts signed in
 * on it (one per person on a shared phone, on any number of servers) and the farms it holds,
 * each in its own database. Kept as one small record in the device storage, never in backups.
 */
import { uuidv7 } from '@farm-register/core';
import type { FileStore } from './files.ts';

export interface Account {
  server: string;
  user_id: string;
  email: string;
  display_name: string;
  /** The device token (a secret: never logged, never in backups). */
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
}

const KEY = 'device';

export async function loadDevice(files: FileStore, makeId: () => string = () => uuidv7()): Promise<DeviceRecord> {
  const saved = await files.get(KEY);
  if (saved && typeof saved === 'object' && typeof (saved as DeviceRecord).device_id === 'string') {
    const d = saved as DeviceRecord;
    return { device_id: d.device_id, accounts: d.accounts ?? [], farms: d.farms ?? [], ...(d.current_farm ? { current_farm: d.current_farm } : {}), ...(d.signed_out?.length ? { signed_out: d.signed_out } : {}) };
  }
  return { device_id: makeId(), accounts: [], farms: [] };
}

export async function saveDevice(files: FileStore, device: DeviceRecord): Promise<void> {
  await files.put(KEY, structuredClone(device));
}

export const accountsOn = (device: DeviceRecord, server: string): Account[] => device.accounts.filter((a) => a.server === server);
