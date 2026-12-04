// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The event types recorded most recently on this device, so "Record" can offer them first.
 * A per-device convenience (localStorage), never part of the register.
 */

const MAX_KEPT = 6;
/** What a farmer records most often, offered first until their own habits fill the list. */
const DEFAULTS = ['core.weighing', 'core.treatment', 'core.vaccination'];
/** How many types the "common" group shows. */
export const COMMON_SIZE = 4;

const key = (farmId: string | undefined) => `farm-register.recent-types.${farmId ?? ''}`;

export function readRecentTypes(farmId: string | undefined): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(key(farmId)) ?? '[]');
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberType(farmId: string | undefined, type: string): void {
  if (!type || type === 'core.correction') return;
  try {
    localStorage.setItem(key(farmId), JSON.stringify([type, ...readRecentTypes(farmId).filter((x) => x !== type)].slice(0, MAX_KEPT)));
  } catch {
    // Private mode or blocked storage: the order is a convenience only.
  }
}

/** Splits the recordable types into the common ones (recent first, then the defaults) and the rest, in their own order. */
export function groupTypes(types: readonly string[], recent: readonly string[]): { common: string[]; others: string[] } {
  const wanted = [...new Set([...recent, ...DEFAULTS])].filter((t) => types.includes(t)).slice(0, COMMON_SIZE);
  return { common: wanted, others: types.filter((t) => !wanted.includes(t)) };
}
