// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Subjects of a kind a module adds (a stock product is an `item`): the core keeps no state for
 * them, so they are named and listed from the module's records, as its `subjectKinds` entry says.
 */
import { recordKey, type ModuleRecord, type ProjectionState } from '@farm-register/core';
import type { ModuleManifest, SubjectKindDefinition } from '@farm-register/module-sdk';

export const CORE_KINDS: ReadonlySet<string> = new Set(['animal', 'group', 'party']);

export interface ModuleKind {
  moduleId: string;
  def: SubjectKindDefinition;
}

/** The enabled module that declares this kind, if any. */
export function moduleKind(modules: readonly ModuleManifest[], kind: string): ModuleKind | undefined {
  for (const m of modules) {
    const def = m.subjectKinds?.find((k) => k.kind === kind);
    if (def) return { moduleId: m.id, def };
  }
  return undefined;
}

export interface ModuleSubject {
  id: string;
  label: string;
  archived: boolean;
  /** The unit its quantities are in (a product's), if the module says where. */
  unit?: string;
  /** Its category (feed, medicine...), if the module says where. */
  category?: string;
}

function labelRecord(projection: ProjectionState | undefined, k: ModuleKind, id: string): ModuleRecord | undefined {
  return k.def.label ? projection?.records.get(recordKey(k.moduleId, k.def.label.record, id)) : undefined;
}

export function moduleSubject(projection: ProjectionState | undefined, k: ModuleKind, id: string): ModuleSubject | undefined {
  const r = labelRecord(projection, k, id);
  if (!r || !k.def.label) return undefined;
  const { field, archived, unit, category } = k.def.label;
  const u = unit ? r.data[unit] : undefined;
  const c = category ? r.data[category] : undefined;
  return { id, label: typeof r.data[field] === 'string' ? (r.data[field] as string) : id, archived: archived ? r.data[archived] === true : false, ...(typeof u === 'string' ? { unit: u } : {}), ...(typeof c === 'string' ? { category: c } : {}) };
}

/** Every subject of the kind, by name; archived ones only when asked (or the one already picked). */
export function moduleSubjects(projection: ProjectionState | undefined, k: ModuleKind, options: { archived?: boolean; keep?: string; categories?: readonly string[] } = {}): ModuleSubject[] {
  if (!k.def.label) return [];
  const out: ModuleSubject[] = [];
  for (const r of projection?.records.values() ?? []) {
    if (r.module_id !== k.moduleId || r.kind !== k.def.label.record || !r.subject) continue;
    const s = moduleSubject(projection, k, r.subject);
    // Products without a category, or of one the module doesn't filter on, are always offered.
    const inCategory = !options.categories || !s?.category || options.categories.includes(s.category);
    if (s && (s.id === options.keep || ((!s.archived || options.archived) && inCategory))) out.push(s);
  }
  return out.toSorted((a, b) => a.label.localeCompare(b.label));
}

export interface Lot {
  /** Undefined for stock recorded without a lot number. */
  number?: string;
  quantity: number;
  expires?: string;
}

/** Every lot of a subject, soonest use-by first (those without one last). */
export function allLots(projection: ProjectionState | undefined, k: ModuleKind, id: string): Lot[] {
  const spec = k.def.lots;
  if (!spec) return [];
  const out: Lot[] = [];
  for (const r of projection?.records.values() ?? []) {
    if (r.module_id !== k.moduleId || r.kind !== spec.record || r.subject !== id) continue;
    const quantity = r.data[spec.quantity];
    const expires = spec.expires ? r.data[spec.expires] : undefined;
    const number = r.data[spec.number];
    out.push({ quantity: typeof quantity === 'number' ? quantity : 0, ...(typeof number === 'string' ? { number } : {}), ...(typeof expires === 'string' ? { expires } : {}) });
  }
  return out.toSorted((a, b) => (a.expires ?? '9999').localeCompare(b.expires ?? '9999') || (a.number ?? '').localeCompare(b.number ?? ''));
}

/**
 * A subject's lots with some left and not past their use-by date on `today` (YYYY-MM-DD),
 * soonest use-by first: the order to use them in.
 */
export function usableLots(projection: ProjectionState | undefined, k: ModuleKind, id: string, today: string): Lot[] {
  return allLots(projection, k, id).filter((l) => l.quantity > 0 && !(l.expires && l.expires < today));
}

/** Values of `field` in the module's records of `record` about the subject (its lot numbers). */
export function recordValues(projection: ProjectionState | undefined, moduleId: string, record: string, field: string, subject: string): string[] {
  const out = new Set<string>();
  for (const r of projection?.records.values() ?? []) {
    if (r.module_id !== moduleId || r.kind !== record || r.subject !== subject) continue;
    const v = r.data[field];
    if (typeof v === 'string' && v) out.add(v);
  }
  return [...out].toSorted();
}

/** The value of a column with `from`: the field of the subject's other record(s), summed if asked. */
export function fromValue(projection: ProjectionState | undefined, moduleId: string, from: { record: string; sum?: boolean }, field: string, subject: string | undefined): unknown {
  if (!subject) return undefined;
  if (!from.sum) return projection?.records.get(recordKey(moduleId, from.record, subject))?.data[field];
  let total: number | undefined;
  for (const r of projection?.records.values() ?? []) {
    if (r.module_id !== moduleId || r.kind !== from.record || r.subject !== subject) continue;
    const v = r.data[field];
    if (typeof v === 'number') total = Math.round(((total ?? 0) + v) * 1e9) / 1e9;
  }
  return total ?? 0;
}
