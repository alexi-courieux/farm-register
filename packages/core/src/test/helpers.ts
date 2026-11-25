// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Test helpers: readable event builders. Not exported from the package. */
import { cattleModule } from '@farm-register/module-cattle';
import { frModule } from '@farm-register/module-fr';
import { goatModule } from '@farm-register/module-goat';
import type { ModuleManifest } from '@farm-register/module-sdk';
import { expect } from 'vitest';
import type { FarmEvent, SubjectRef } from '../events.ts';
import { createRegistry, type Registry } from '../registry.ts';
import { createValidator } from '../validation.ts';

export const FARM = '0190f000-0000-7000-8000-00000000f000';

/** Deterministic, readable UUIDs: uid(1) → 00000000-0000-7000-8000-000000000001. */
export function uid(n: number): string {
  return `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
}

export const animal = (id: string): SubjectRef => ({ kind: 'animal', id });
export const group = (id: string): SubjectRef => ({ kind: 'group', id });
export const party = (id: string): SubjectRef => ({ kind: 'party', id });

let counter = 1000;

export interface EventInput {
  id?: string;
  at: string;
  subjects: SubjectRef[];
  payload?: Record<string, unknown>;
  recorded_at?: string;
  author?: string;
}

/** Builds an event. `at` may be a date (YYYY-MM-DD) or a date-time. */
export function ev(type: string, input: EventInput): FarmEvent {
  const at = input.at.length === 10 ? `${input.at}T08:00:00Z` : input.at;
  return {
    id: input.id ?? uid(++counter),
    farm_id: FARM,
    type,
    schema_version: 1,
    occurred_at: at,
    recorded_at: input.recorded_at ?? at,
    device_id: 'test-device',
    author: input.author ?? 'owner-1',
    subjects: input.subjects,
    payload: input.payload ?? {},
  };
}

export const BUILT_IN: readonly ModuleManifest[] = [goatModule, cattleModule, frModule];

export function builtInRegistry(extra: readonly ModuleManifest[] = []): Registry {
  return createRegistry([...BUILT_IN, ...extra]);
}

/** Asserts every event is valid (fixtures must stay realistic), with the log as context. */
export function expectValid(registry: Registry, log: readonly FarmEvent[]): void {
  const validator = createValidator(registry);
  const byId = new Map(log.map((e) => [e.id, e]));
  for (const e of log) {
    const result = validator.validate(e, { getEvent: (id) => byId.get(id) });
    expect(result.errors, `${e.type} ${e.id}`).toEqual([]);
  }
}

/** Fisher–Yates shuffle with a fixed seed, to test that arrival order doesn't matter. */
export function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}
