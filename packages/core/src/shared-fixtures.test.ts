// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Runs the cases in schema/testdata/, which the Go server runs too (ADR 0009):
 * if a rule changes on one side only, one of the two suites fails.
 */
import { describe, expect, it } from 'vitest';
import type { FarmEvent } from './events.ts';
import { authorizeEvent, type Membership } from './permissions.ts';
import { builtInRegistry } from './test/helpers.ts';
import { createValidator } from './validation.ts';
import permissionCases from '../../../schema/testdata/permissions.json' with { type: 'json' };
import validationCases from '../../../schema/testdata/validation.json' with { type: 'json' };

const registry = builtInRegistry();

type Partial = Pick<FarmEvent, 'type' | 'payload' | 'occurred_at'>;

describe('shared permission cases', () => {
  const data = permissionCases as unknown as {
    examples: Record<string, Partial>;
    matrix: Record<string, Record<string, boolean>>;
    log: Record<string, Pick<FarmEvent, 'type' | 'payload'>>;
    cases: { name: string; member: Membership | null; event: Partial; expect: { ok: boolean; reason?: string; scope?: string } }[];
  };
  const getEvent = (id: string) => data.log[id];

  for (const [role, row] of Object.entries(data.matrix)) {
    for (const [name, allowed] of Object.entries(row)) {
      it(`${role} ${allowed ? 'can' : 'cannot'} record ${name}`, () => {
        expect(authorizeEvent(data.examples[name] as Partial, { role }, registry, { getEvent }).ok).toBe(allowed);
      });
    }
  }
  it.each(data.cases)('$name', (c) => {
    expect(authorizeEvent(c.event, c.member ?? undefined, registry, { getEvent })).toEqual(c.expect);
  });
});

describe('shared validation cases', () => {
  const data = validationCases as unknown as {
    base: FarmEvent;
    log: FarmEvent[];
    cases: { name: string; event: Record<string, unknown>; expect: { ok: boolean; codes: string[]; paths?: string[] } }[];
  };
  const validator = createValidator(registry);
  const byId = new Map(data.log.map((e) => [e.id, e]));

  it.each(data.cases)('$name', (c) => {
    const result = validator.validate({ ...data.base, ...c.event }, { getEvent: (id) => byId.get(id) });
    const codes = [...new Set(result.errors.map((e) => e.code))].toSorted();
    const paths = result.errors.map((e) => e.path ?? '').toSorted();
    expect({ ok: result.ok, codes, ...(c.expect.paths ? { paths } : {}) }).toEqual(c.expect);
  });
});
