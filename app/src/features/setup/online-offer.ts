// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * When the app offers to save a new farm online (ADR 0013): right after setup, then at most one
 * reminder once the register is worth losing. Pure rules, so every case is tested.
 */

import type { OnlineOffer } from '@/data/device';

export type { OnlineOffer };

/** What `/v1/info` says about creating accounts; `unknown` when it could not be asked. */
export type Signup = 'open' | 'invite' | 'unknown';

/** The animals, or days since setup, that make the register worth saving: then the reminder. */
export const REMINDER_ANIMALS = 10;
export const REMINDER_DAYS = 14;

/**
 * Whether this person could put a farm on the default server now: one is known, the device is
 * online, and the server takes new accounts (or they already have one there).
 */
export function canGoOnline(input: { server: string; signup: Signup | undefined; online: boolean; hasAccount: boolean }): boolean {
  if (!input.server || !input.online) return false;
  return input.signup === 'open' || (input.signup === 'invite' && input.hasAccount);
}

/** The setup step: a pending offer, a farm not on a server yet, and someone who may put it there. */
export function showOnlineStep(input: { offer: OnlineOffer | undefined; syncServer: string | undefined; owner: boolean }): boolean {
  return input.offer?.state === 'pending' && !input.syncServer && input.owner;
}

/** The reminder on the home page, once, after a skip at setup. */
export function showOnlineReminder(input: { offer: OnlineOffer | undefined; syncServer: string | undefined; owner: boolean; canGoOnline: boolean; animals: number; today: string }): boolean {
  const { offer } = input;
  if (offer?.state !== 'skipped' || input.syncServer || !input.owner || !input.canGoOnline) return false;
  return input.animals >= REMINDER_ANIMALS || daysBetween(offer.since, input.today) >= REMINDER_DAYS;
}

/** The answer to "keep it on this phone only": a first no waits for the reminder, a second is final. */
export function skipped(offer: OnlineOffer): OnlineOffer {
  return { ...offer, state: offer.reminded ? 'dismissed' : 'skipped' };
}

function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Number.isNaN(a) || Number.isNaN(b) ? 0 : Math.round((b - a) / 86_400_000);
}
