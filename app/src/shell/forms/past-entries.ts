// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** What earlier entries offer a form: the prescriptions that apply, and values typed before. */
import type { FarmEvent } from '@farm-register/core';

/**
 * The prescriptions that fit a treatment: for one of its animals (or for no animal in
 * particular), issued by its date and still valid then, newest first. The one already
 * picked always stays (a correction of an old treatment).
 */
export function applicablePrescriptions(effective: readonly FarmEvent[], animalIds: readonly string[], date: string | undefined, keepId?: string): FarmEvent[] {
  return effective
    .filter((e) => e.type === 'core.prescription')
    .filter((p) => {
      if (p.id === keepId) return true;
      const animals = p.subjects.filter((s) => s.kind === 'animal').map((s) => s.id);
      if (animalIds.length && animals.length && !animals.some((id) => animalIds.includes(id))) return false;
      const issued = typeof p.payload['issued_on'] === 'string' ? p.payload['issued_on'] : undefined;
      const until = typeof p.payload['valid_until'] === 'string' ? p.payload['valid_until'] : undefined;
      if (date && issued && issued > date) return false;
      if (date && until && until < date) return false;
      return true;
    })
    .toSorted((a, b) => String(b.payload['issued_on'] ?? '').localeCompare(String(a.payload['issued_on'] ?? '')));
}

/** The medicines of a prescription, for its label in a list. */
export function prescriptionMedicines(p: FarmEvent): string[] {
  const items = Array.isArray(p.payload['items']) ? (p.payload['items'] as Record<string, unknown>[]) : [];
  return items.map((i) => i['product_name']).filter((n): n is string => typeof n === 'string' && !!n.trim());
}

/**
 * Values typed before in a text field of this name, in any entry and in its lines (a
 * prescription's medicines), most recent first, each once (whatever the case).
 */
export function pastValues(effective: readonly FarmEvent[], field: string, max = 30): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (v: unknown) => {
    if (typeof v !== 'string' || !v.trim()) return;
    const key = v.trim().toLocaleLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(v.trim());
  };
  const byRecent = effective.toSorted((a, b) => b.occurred_at.localeCompare(a.occurred_at));
  for (const e of byRecent) {
    add(e.payload[field]);
    for (const v of Object.values(e.payload)) {
      if (Array.isArray(v)) for (const row of v) if (row && typeof row === 'object') add((row as Record<string, unknown>)[field]);
    }
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}

/**
 * Names offered for a field about a person: those first, in order, then what was typed before,
 * then the other people of the farm and its vets, each name once (compared without case).
 */
export function mergeNames(...lists: readonly (readonly string[])[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const raw of list) {
      const name = raw.trim();
      const key = name.toLocaleLowerCase();
      if (!name || seen.has(key)) continue;
      seen.add(key);
      out.push(name);
    }
  }
  return out;
}
