// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { authorizeEvent, can, DEFAULT_ROLES, requiredScope, ROLES, type Membership } from './permissions.ts';
import { animal, builtInRegistry, ev, uid } from './test/helpers.ts';

const registry = builtInRegistry();
const AT = '2025-06-01T10:00:00Z';
const A = uid(1);

const examples = {
  register: ev('core.subject_registered', { at: AT, subjects: [animal(A)], payload: { species: 'goat', sex: 'female' } }),
  birth: ev('core.birth', { at: AT, subjects: [animal(A), animal(uid(2))], payload: { dam_id: A, offspring: [{ id: uid(2), sex: 'male' }] } }),
  weighing: ev('core.weighing', { at: AT, subjects: [animal(A)], payload: { weight_kg: 50 } }),
  treatment: ev('core.treatment', { id: uid(50), at: AT, subjects: [animal(A)], payload: { product_name: 'X' } }),
  prescription: ev('core.prescription', { at: AT, subjects: [animal(A)], payload: { prescriber_name: 'Dr Vet', issued_on: '2025-06-01', items: [{ product_name: 'X' }] } }),
  movement: ev('core.movement', { at: AT, subjects: [animal(A)], payload: { direction: 'out', reason: 'pasture' } }),
  death: ev('core.exit', { at: AT, subjects: [animal(A)], payload: { cause: 'death' } }),
  sale: ev('core.exit', { id: uid(51), at: AT, subjects: [animal(A)], payload: { cause: 'sale' } }),
  reminderBooster: ev('core.reminder_done', { at: AT, subjects: [animal(A)], payload: { reminders: [{ key: 'core/booster/a/x/2025-06-01', due: '2025-06-01' }], scope: 'health.write' } }),
  reminderBirth: ev('core.reminder_done', { at: AT, subjects: [animal(A)], payload: { reminders: [{ key: 'core/expected_birth/a//2025-06-01', due: '2025-06-01' }], scope: 'register.write' } }),
};
type Example = keyof typeof examples;

/** Expected outcome per role: the permission matrix from ADR 0005. */
const MATRIX: Record<string, Record<Example, boolean>> = {
  owner: { register: true, birth: true, weighing: true, treatment: true, prescription: true, movement: true, death: true, sale: true, reminderBooster: true, reminderBirth: true },
  employee: { register: true, birth: true, weighing: true, treatment: true, prescription: true, movement: true, death: true, sale: false, reminderBooster: true, reminderBirth: true },
  vet: { register: false, birth: false, weighing: false, treatment: true, prescription: true, movement: false, death: false, sale: false, reminderBooster: true, reminderBirth: false },
  viewer: { register: false, birth: false, weighing: false, treatment: false, prescription: false, movement: false, death: false, sale: false, reminderBooster: false, reminderBirth: false },
};

describe('default roles', () => {
  it('covers every role in schema/permissions.json', () => {
    expect(Object.keys(MATRIX).toSorted()).toEqual(ROLES.toSorted());
  });

  for (const role of ROLES) {
    for (const [name, event] of Object.entries(examples)) {
      const allowed = MATRIX[role]?.[name as Example];
      it(`${role} ${allowed ? 'can' : 'cannot'} record ${name}`, () => {
        expect(authorizeEvent(event, { role }, registry).ok).toBe(allowed);
      });
    }
  }

  it('lets everyone read, but only the owner manage members and settings', () => {
    for (const role of ROLES) expect(can({ role }, 'register.read', AT)).toBe(true);
    expect(ROLES.filter((role) => can({ role }, 'members.manage', AT))).toEqual(['owner']);
    expect(ROLES.filter((role) => can({ role }, 'farm.settings', AT))).toEqual(['owner']);
    expect(ROLES.filter((role) => can({ role }, 'exports.run', AT)).toSorted()).toEqual(['employee', 'owner', 'viewer']);
  });
});

describe('membership validity', () => {
  const visit: Membership = { role: 'vet', valid_from: '2025-06-01T00:00:00Z', valid_until: '2025-06-08T00:00:00Z' };

  it('checks the scope at the time the event happened', () => {
    expect(can(visit, 'health.write', '2025-06-01T00:00:00Z')).toBe(true);
    expect(can(visit, 'health.write', '2025-06-07T23:59:59Z')).toBe(true);
    expect(can(visit, 'health.write', '2025-06-08T00:00:00Z')).toBe(false);
    expect(can(visit, 'health.write', '2025-05-31T23:59:59Z')).toBe(false);
  });

  it('rejects an expired vet even when the event syncs later', () => {
    const late = { ...examples.treatment, occurred_at: '2025-06-10T09:00:00Z' };
    expect(authorizeEvent(late, visit, registry)).toEqual({ ok: false, reason: 'inactive_membership', scope: 'health.write' });
    expect(authorizeEvent(examples.treatment, visit, registry)).toEqual({ ok: true, scope: 'health.write' });
  });

  it('stops access from the moment it is revoked', () => {
    const revoked: Membership = { role: 'employee', revoked_at: '2025-06-01T12:00:00Z' };
    expect(can(revoked, 'register.write', '2025-06-01T11:59:59Z')).toBe(true);
    expect(can(revoked, 'register.write', '2025-06-01T12:00:00Z')).toBe(false);
  });

  it('rejects unknown authors and invalid dates', () => {
    expect(authorizeEvent(examples.weighing, undefined, registry)).toMatchObject({ ok: false, reason: 'not_a_member' });
    expect(can({ role: 'owner' }, 'register.write', 'not a date')).toBe(false);
  });
});

describe('custom access', () => {
  it('uses custom scopes instead of the role', () => {
    const milker: Membership = { role: 'employee', scopes: ['register.read', 'production.write'] };
    expect(can(milker, 'production.write', AT)).toBe(true);
    expect(can(milker, 'register.write', AT)).toBe(false);
  });

  it('uses farm-adjusted roles when given', () => {
    const roles = { ...DEFAULT_ROLES, employee: [...(DEFAULT_ROLES['employee'] ?? []), 'sales.write'] };
    expect(authorizeEvent(examples.sale, { role: 'employee' }, registry, { roles }).ok).toBe(true);
  });
});

describe('corrections and voids', () => {
  const log = new Map([examples.treatment, examples.sale].map((e) => [e.id, e]));
  const getEvent = (id: string) => log.get(id);
  const fixTreatment = ev('core.correction', { at: AT, subjects: [animal(A)], payload: { target_event_id: uid(50), reason: 'Dose', changes: { payload: { product_name: 'Y' } } } });
  const voidSale = ev('core.void', { at: AT, subjects: [animal(A)], payload: { target_event_id: uid(51), reason: 'Mistake' } });

  it('need the scope of the event they target', () => {
    expect(requiredScope(fixTreatment, registry, getEvent)).toEqual({ ok: true, scope: 'health.write' });
    expect(requiredScope(voidSale, registry, getEvent)).toEqual({ ok: true, scope: 'sales.write' });
  });

  it('let a vet correct a treatment but not undo a sale', () => {
    expect(authorizeEvent(fixTreatment, { role: 'vet' }, registry, { getEvent }).ok).toBe(true);
    expect(authorizeEvent(voidSale, { role: 'vet' }, registry, { getEvent })).toMatchObject({ ok: false, reason: 'missing_scope' });
  });

  it('cannot be authorized without their target', () => {
    expect(requiredScope(voidSale, registry)).toEqual({ ok: false, reason: 'target_not_found' });
  });
});
