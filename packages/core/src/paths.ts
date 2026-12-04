// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Reads a dot path (`payload.offspring.length`, `occurred_at`) from a value. Missing parts give
 * undefined. On a list of subjects, `@group` picks the first one of that kind (`subjects.@group.id`),
 * whatever the order of the list.
 */
export function getPath(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const part of path.split('.')) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current) && part === 'length') {
      current = current.length;
      continue;
    }
    if (Array.isArray(current) && part.startsWith('@')) {
      current = current.find((x) => typeof x === 'object' && x !== null && (x as { kind?: unknown }).kind === part.slice(1));
      continue;
    }
    if (typeof current !== 'object') return undefined;
    current = Object.hasOwn(current, part) ? (current as Record<string, unknown>)[part] : undefined;
  }
  return current;
}

/** True if a payload value counts as present for a requirement (not missing, not empty). */
export function isPresent(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  return true;
}
