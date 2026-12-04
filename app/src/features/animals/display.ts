// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** How animals are shown and found: by the work number farmers use, their tag, or their name. */
import i18n from 'i18next';
import { matchFormat, nationalFromEid, normalizeIdentifier, workNumber, type AnimalState, type Registry } from '@farm-register/core';

export function activeId(animal: AnimalState, scheme: string): string | undefined {
  return animal.identifiers.findLast((i) => i.scheme === scheme && !i.replaced_at)?.value;
}

export function workNumberOf(animal: AnimalState, registry: Registry | undefined): string | undefined {
  const national = activeId(animal, 'national_id');
  if (!national || !registry) return undefined;
  const format = matchFormat(national, registry.identifierFormats, animal.species);
  return format ? workNumber(national, format) : undefined;
}

/**
 * Main label: name, else work number, else the official ID. An animal with none of them (a newborn
 * not tagged yet) is "Female · 12 Mar 2026 (#a1b2c3)": what a farmer can recognise it by, with the short
 * internal id to tell twins apart.
 */
export function animalTitle(animal: AnimalState, registry: Registry | undefined): string {
  const known = animal.name ?? workNumberOf(animal, registry) ?? activeId(animal, 'national_id');
  if (known) return known;
  const short = `#${animal.id.slice(-6)}`;
  const parts: string[] = [];
  if (animal.sex && animal.sex !== 'unknown') parts.push(i18n.t(`enum.sex.${animal.sex}`, { defaultValue: '' }));
  if (animal.birth_date) {
    const d = new Date(`${animal.birth_date}T12:00:00`);
    if (!Number.isNaN(d.getTime())) parts.push(new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium' }).format(d));
  }
  const described = parts.filter(Boolean).join(' · ');
  return described ? `${described} (${short})` : short;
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

/**
 * How well an animal matches a search, lower is better; undefined when it doesn't.
 *   0: exact work number, exact ID (also an electronic ID read by a stick reader), exact name
 *   1: work number ending with the query
 *   2: an ID ending with the query, a name starting with it
 *   3: a name containing it
 *   4: an ID containing it (only for 6+ characters, so "12" doesn't match half the herd)
 */
export function searchRank(animal: AnimalState, query: string, registry: Registry | undefined, eidCandidates: readonly string[] = []): number | undefined {
  const q = normalizeIdentifier(query);
  if (!q) return 0;
  const name = animal.name?.trim().toUpperCase();
  const typed = query.trim().toUpperCase();
  const work = workNumberOf(animal, registry);
  const ids = animal.identifiers.filter((i) => !i.replaced_at).map((i) => normalizeIdentifier(i.value));
  const oldIds = animal.identifiers.filter((i) => i.replaced_at).map((i) => normalizeIdentifier(i.value));
  if (work === q || ids.includes(q) || name === typed || eidCandidates.some((c) => ids.includes(c))) return 0;
  if (work?.endsWith(q)) return 1;
  if (ids.some((v) => v.endsWith(q)) || name?.startsWith(typed)) return 2;
  if (name?.includes(typed)) return 3;
  if (q.length >= 6 && [...ids, ...oldIds].some((v) => v.includes(q))) return 4;
  return undefined;
}

/** National IDs an electronic ID number (15 digits from a stick reader) stands for. */
export function eidCandidatesFor(query: string, registry: Registry | undefined): string[] {
  const q = normalizeIdentifier(query);
  return registry && /^\d{15}$/.test(q) ? nationalFromEid(q, registry.identifierFormats) : [];
}

/** Animals matching a search, best matches first, then by title. An empty query returns them all, by title. */
export function searchAnimals(animals: readonly AnimalState[], query: string, registry: Registry | undefined): AnimalState[] {
  const eids = eidCandidatesFor(query, registry);
  return animals
    .map((a) => ({ a, rank: searchRank(a, query, registry, eids) }))
    .filter((x): x is { a: AnimalState; rank: number } => x.rank !== undefined)
    .toSorted((x, y) => x.rank - y.rank || animalTitle(x.a, registry).localeCompare(animalTitle(y.a, registry), undefined, { numeric: true }))
    .map((x) => x.a);
}

/**
 * The animal to open or pick when Enter is pressed: only an exact match (work number, ear tag,
 * electronic ID or name), and only if it is the only one. A partial number never picks an
 * animal by itself: "123" must not quietly become 04123 when 00123 was meant.
 */
export function uniqueMatch(animals: readonly AnimalState[], query: string, registry: Registry | undefined): AnimalState | undefined {
  if (!normalizeIdentifier(query)) return undefined;
  const eids = eidCandidatesFor(query, registry);
  const exact = animals.filter((a) => searchRank(a, query, registry, eids) === 0).map((a) => ({ a }));
  return exact.length === 1 ? exact[0]?.a : undefined;
}

/** Whether an animal matches a search: work number, any identifier, or name. */
export function matchesSearch(animal: AnimalState, query: string, registry: Registry | undefined): boolean {
  return searchRank(animal, query, registry, eidCandidatesFor(query, registry)) !== undefined;
}

/** Whether a search looks like an ear tag or work number. */
export function looksLikeNumber(query: string): boolean {
  return /^[A-Z]{0,2}\d{3,}$/.test(normalizeIdentifier(query));
}

/**
 * What to prefill when registering a number nobody has: a full official ID (`national`), or a
 * 15-digit electronic ID read by a stick reader (`eid`). A work number or part of a number is
 * not enough to register an animal.
 */
export function registerParamFor(query: string, registry: Registry | undefined): string | undefined {
  const q = normalizeIdentifier(query);
  if (/^\d{15}$/.test(q)) return `eid=${q}`;
  if (registry && matchFormat(q, registry.identifierFormats)) return `national=${q}`;
  return undefined;
}

export function isInHerd(animal: AnimalState): boolean {
  return animal.status === 'present' || animal.status === 'away';
}
