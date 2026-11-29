// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { defineModule, MODULE_API_VERSION, type ModuleManifest } from '@farm-register/module-sdk';
import { describe, expect, it } from 'vitest';
import { project } from './projection/index.ts';
import { createRegistry, RegistryError } from './registry.ts';
import { animal, BUILT_IN, ev, uid } from './test/helpers.ts';
import { createValidator } from './validation.ts';

const base = { version: '0.0.1', apiVersion: MODULE_API_VERSION, name: 'name' } as const;
const mod = (m: Partial<ModuleManifest> & { id: string }): ModuleManifest => defineModule({ ...base, ...m });

function problems(manifests: ModuleManifest[]): readonly string[] {
  try {
    createRegistry(manifests);
  } catch (e) {
    if (e instanceof RegistryError) return e.problems;
    throw e;
  }
  return [];
}

/** A module whose event is about a 'pen', declaring the given kinds. */
const kinds = (subjectKinds: { kind: string; name: string }[] | undefined) =>
  defineModule({
    id: 'shed',
    version: '1.0.0',
    apiVersion: MODULE_API_VERSION,
    name: 'n',
    ...(subjectKinds ? { subjectKinds } : {}),
    events: { 'shed.cleaned': { schemaVersion: 1, scope: 'register.write', subjects: { kinds: { pen: { min: 1 } } }, schema: { type: 'object' } } },
  });

describe('module registry', () => {
  it('loads the built-in modules', () => {
    const registry = createRegistry(BUILT_IN);
    expect(registry.modules.map((m) => m.id)).toEqual(['goat', 'cattle', 'fr']);
    expect(registry.species.map((s) => s.id)).toEqual(['goat', 'cattle']);
    expect(registry.eventType('core.birth')).toMatchObject({ moduleId: 'core', schemaVersion: 1, scope: { scope: 'register.write' } });
    expect(registry.requirements('core.movement')).toHaveLength(1);
  });

  it('orders modules so dependencies come first', () => {
    const a = mod({ id: 'a', dependsOn: ['c'] });
    const b = mod({ id: 'b' });
    const c = mod({ id: 'c', dependsOn: ['b'] });
    expect(createRegistry([a, b, c]).modules.map((m) => m.id)).toEqual(['b', 'c', 'a']);
  });

  it('reports missing dependencies and cycles', () => {
    expect(problems([mod({ id: 'a', dependsOn: ['missing'] })])).toEqual(['a: depends on missing, which is not enabled']);
    expect(problems([mod({ id: 'a', dependsOn: ['b'] }), mod({ id: 'b', dependsOn: ['a'] })])).toEqual(['a: dependency cycle (a -> b -> a)']);
  });

  it('refuses unsupported apiVersions', () => {
    expect(problems([mod({ id: 'future', apiVersion: 99 })])).toEqual([`future: apiVersion 99 is not supported (supported: ${MODULE_API_VERSION})`]);
    expect(createRegistry([mod({ id: 'future', apiVersion: 99 })], { supportedApiVersions: [0, 99] }).modules).toHaveLength(1);
  });

  it('refuses bad ids, duplicates and the core namespace', () => {
    expect(problems([mod({ id: 'Bad-Id' }), mod({ id: 'core' }), mod({ id: 'x' }), mod({ id: 'x' })])).toEqual([
      'Bad-Id: invalid module id',
      'core: invalid module id',
      'x: enabled twice',
    ]);
  });

  it('keeps modules in their own namespace and scopes', () => {
    const rogue = mod({
      id: 'rogue',
      scopes: { 'core.everything': 'scope' },
      events: {
        'core.birth': { schemaVersion: 1, scope: 'register.write', subjects: { kinds: { animal: {} } }, schema: { type: 'object' } },
        'rogue.thing': { schemaVersion: 1, scope: 'rogue.secret', subjects: { kinds: { animal: {} } }, schema: { type: 'object' } },
      },
      projections: [{ id: 'p', on: ['core.treatment'], record: { kind: 'k', key: 'event' }, ops: [{ op: 'count', field: 'n' }] }],
    });
    expect(problems([rogue])).toEqual([
      'rogue: scope core.everything must start with "rogue."',
      'rogue: event type core.birth must be named "rogue.<event>"',
      'rogue: event type rogue.thing uses unknown scope rogue.secret',
      'rogue: projection p uses core.treatment, which is not in its namespace or "reads"',
    ]);
  });

  it('only lets a module read events from core and its dependencies', () => {
    const other = mod({ id: 'other', events: { 'other.secret': { schemaVersion: 1, scope: 'register.write', subjects: { kinds: { animal: {} } }, schema: { type: 'object' } } } });
    const nosy = mod({ id: 'nosy', reads: ['other.secret', 'core.nope'] });
    expect(problems([other, nosy])).toEqual(['nosy: reads other.secret, but other is not a dependency', 'nosy: reads unknown event type core.nope']);
    expect(problems([other, mod({ id: 'friend', dependsOn: ['other'], reads: ['other.secret'] })])).toEqual([]);
  });

  it('refuses two modules providing the same species', () => {
    const goat2 = mod({ id: 'goat2', species: [{ id: 'goat', name: 'goat', gestationDays: 150, breeds: [] }] });
    expect(problems([...BUILT_IN, goat2])).toEqual(['goat2: species goat is already provided by another module']);
  });
});

describe('a toy module, loaded only from its manifest', () => {
  const toy = defineModule({
    id: 'toy',
    version: '1.0.0',
    apiVersion: MODULE_API_VERSION,
    name: 'toy.name',
    scopes: { 'toy.write': 'toy.scope' },
    reads: ['core.weighing'],
    events: {
      'toy.brushed': {
        schemaVersion: 1,
        scope: 'toy.write',
        subjects: { kinds: { animal: { min: 1 } } },
        schema: { type: 'object', additionalProperties: false, required: ['minutes'], properties: { minutes: { type: 'integer', minimum: 1 } } },
      },
    },
    projections: [
      { id: 'grooming', on: ['toy.brushed'], record: { kind: 'grooming', key: 'subject', subjectKind: 'animal' }, ops: [{ op: 'sum', field: 'minutes', value: { path: 'payload.minutes' } }, { op: 'set', field: 'last', value: { path: 'occurred_at' } }] },
      { id: 'heaviest', on: ['core.weighing'], record: { kind: 'heaviest', key: 'subject' }, ops: [{ op: 'max', field: 'kg', value: { path: 'payload.weight_kg' } }] },
    ],
  });
  const registry = createRegistry([...BUILT_IN, toy]);
  const A = uid(1);
  const log = [
    ev('core.subject_registered', { at: '2025-01-01', subjects: [animal(A)], payload: { species: 'goat', sex: 'female' } }),
    ev('toy.brushed', { at: '2025-01-02', subjects: [animal(A)], payload: { minutes: 5 } }),
    ev('toy.brushed', { at: '2025-01-03', subjects: [animal(A)], payload: { minutes: 10 } }),
    ev('core.weighing', { at: '2025-01-04', subjects: [animal(A)], payload: { weight_kg: 52 } }),
    ev('core.weighing', { at: '2025-01-05', subjects: [animal(A)], payload: { weight_kg: 50 } }),
  ];

  it('validates its events and checks its scope', () => {
    const validator = createValidator(registry);
    expect(validator.validate(log[1]).ok).toBe(true);
    expect(validator.validate({ ...log[1], payload: { minutes: 0 } }).errors[0]?.code).toBe('invalid_payload');
    expect(registry.eventType('toy.brushed')?.scope).toEqual({ scope: 'toy.write' });
  });

  it('projects into module records', () => {
    const state = project(log, registry);
    expect(state.records.get(`toy/grooming/${A}`)?.data).toEqual({ minutes: 15, last: '2025-01-03T08:00:00Z' });
    expect(state.records.get(`toy/heaviest/${A}`)?.data).toEqual({ kg: 52 });
  });

  it('accepts subjects of a kind a module declares, and refuses one nobody declares', () => {
    expect(() => createRegistry([kinds([{ kind: 'pen', name: 'subject.pen' }])])).not.toThrow();
    expect(() => createRegistry([kinds(undefined)])).toThrow(/subject kind pen/);
    expect(() => createRegistry([kinds([{ kind: 'animal', name: 'x' }])])).toThrow(/core kind/);
    const second = defineModule({ id: 'barn', version: '1.0.0', apiVersion: MODULE_API_VERSION, name: 'n', subjectKinds: [{ kind: 'pen', name: 'subject.pen' }] });
    expect(() => createRegistry([kinds([{ kind: 'pen', name: 'subject.pen' }]), second])).toThrow(/already declared by shed/);
  });
});
