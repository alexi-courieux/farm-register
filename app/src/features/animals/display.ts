// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** How animals are shown and found: by the work number farmers use, their tag, or their name. */
import { matchFormat, normalizeIdentifier, workNumber, type AnimalState, type Registry } from '@farm-register/core';

export function activeId(animal: AnimalState, scheme: string): string | undefined {
  return animal.identifiers.findLast((i) => i.scheme === scheme && !i.replaced_at)?.value;
}

export function workNumberOf(animal: AnimalState, registry: Registry | undefined): string | undefined {
  const national = activeId(animal, 'national_id');
  if (!national || !registry) return undefined;
  const format = matchFormat(national, registry.identifierFormats, animal.species);
  return format ? workNumber(national, format) : undefined;
}

/** Main label: name, else work number, else the official ID, else a short internal id. */
export function animalTitle(animal: AnimalState, registry: Registry | undefined): string {
  return animal.name ?? workNumberOf(animal, registry) ?? activeId(animal, 'national_id') ?? `#${animal.id.slice(-6)}`;
}

/** Age in whole months at `now`, if the birth date is known. */
export function ageInMonths(animal: AnimalState, now: Date = new Date()): number | undefined {
  if (!animal.birth_date) return undefined;
  const [y, m, d] = animal.birth_date.split('-').map(Number);
  if (!y || !m || !d) return undefined;
  let months = (now.getFullYear() - y) * 12 + (now.getMonth() + 1 - m);
  if (now.getDate() < d) months -= 1;
  return Math.max(0, months);
}

/** Whether an animal matches a search: work number, any identifier (also partly), or name. */
export function matchesSearch(animal: AnimalState, query: string, registry: Registry | undefined): boolean {
  const q = normalizeIdentifier(query);
  if (!q) return true;
  if (animal.name?.toUpperCase().includes(query.trim().toUpperCase())) return true;
  if (workNumberOf(animal, registry) === q) return true;
  return animal.identifiers.some((i) => normalizeIdentifier(i.value).includes(q));
}

export function isInHerd(animal: AnimalState): boolean {
  return animal.status === 'present' || animal.status === 'away';
}
