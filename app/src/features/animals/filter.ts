// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Which animals the list shows: the filters of the Animals page, kept apart from the screen so they can be tested. */
import type { AnimalState } from '@farm-register/core';
import { isInHerd } from './display';

/** `herd`: on the farm or away for a while (the default); `all` leaves out only stillborn ones. */
export const STATUS_FILTERS = ['herd', 'present', 'away', 'exited', 'all'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];
export const REPRO_FILTERS = ['pregnant', 'bred'] as const;
export type ReproFilter = (typeof REPRO_FILTERS)[number];

export interface AnimalFilters {
  species?: string;
  group?: string;
  sex?: string;
  status?: StatusFilter;
  /** Meat or milk withdrawal still running on `today`. */
  withdrawal?: boolean;
  /** `pregnant`: last check positive; `bred`: bred since the last check, not yet checked. */
  repro?: ReproFilter;
}

export function statusMatches(a: AnimalState, status: StatusFilter = 'herd'): boolean {
  switch (status) {
    case 'herd':
      return isInHerd(a);
    case 'all':
      return a.status !== 'stillborn';
    default:
      return a.status === status;
  }
}

export function underWithdrawal(a: AnimalState, today: string): boolean {
  return (!!a.withdrawal.meat_until && a.withdrawal.meat_until >= today) || (!!a.withdrawal.milk_until && a.withdrawal.milk_until >= today);
}

export function reproMatches(a: AnimalState, repro: ReproFilter): boolean {
  if (repro === 'pregnant') return a.pregnancy?.result === 'pregnant';
  return !!a.breeding && (!a.pregnancy || a.pregnancy.at < a.breeding.at);
}

export function filterAnimals(animals: readonly AnimalState[], f: AnimalFilters, today: string): AnimalState[] {
  return animals.filter(
    (a) =>
      statusMatches(a, f.status) &&
      (!f.species || a.species === f.species) &&
      (!f.group || a.group_ids.includes(f.group)) &&
      (!f.sex || a.sex === f.sex) &&
      (!f.withdrawal || underWithdrawal(a, today)) &&
      (!f.repro || reproMatches(a, f.repro)),
  );
}
