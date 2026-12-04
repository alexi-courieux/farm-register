// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** The `fr` module's warnings for an animal leaving the farm while under meat withdrawal. */
import { describe, expect, it } from 'vitest';
import { project } from './projection/index.ts';
import { animal, builtInRegistry, ev, uid } from './test/helpers.ts';
import { createValidator } from './validation.ts';

const registry = builtInRegistry();
const validator = createValidator(registry);
const DOE = uid(1);
const BUYER = uid(9);
const register = ev('core.subject_registered', { at: '2025-03-01', subjects: [animal(DOE)], payload: { species: 'goat', sex: 'female' } });
const treated = (until: string) => ev('core.treatment', { at: '2025-04-01', subjects: [animal(DOE)], payload: { product_name: 'X', meat_withdrawal_until: until } });
const exit = (at: string, cause: string) => ev('core.exit', { at, subjects: [animal(DOE)], payload: { cause, party_id: BUYER, ...(cause === 'death' ? { document_number: 'N1' } : {}) } });
const ctxFor = (...log: ReturnType<typeof ev>[]) => {
  const state = project(log, registry);
  return { getAnimal: (id: string) => state.subjects.get(id) };
};

describe('fr: meat withdrawal on exit', () => {
  const ctx = ctxFor(register, treated('2025-04-20'));

  it('warns, without blocking, on a slaughter during withdrawal', () => {
    const r = validator.validate(exit('2025-04-10', 'slaughter'), ctx);
    expect(r.ok).toBe(true);
    expect(r.warnings).toMatchObject([{ code: 'warning.slaughter_withdrawal', params: { date: '2025-04-20', moduleId: 'fr' } }]);
  });

  it('warns more softly on a sale, and also on the end date itself', () => {
    expect(validator.validate(exit('2025-04-20', 'sale'), ctx).warnings).toMatchObject([{ code: 'warning.sale_withdrawal' }]);
  });

  it('stays quiet after the end date, for other causes, and without a treatment', () => {
    expect(validator.validate(exit('2025-04-21', 'slaughter'), ctx).warnings).toEqual([]);
    expect(validator.validate(exit('2025-04-10', 'death'), ctx).warnings).toEqual([]);
    expect(validator.validate(exit('2025-04-10', 'slaughter'), ctxFor(register)).warnings).toEqual([]);
  });

  it('uses the later end date when treatments overlap, and ignores a voided treatment', () => {
    const second = ev('core.treatment', { at: '2025-04-05', subjects: [animal(DOE)], payload: { product_name: 'Y', meat_withdrawal_until: '2025-05-01' } });
    expect(validator.validate(exit('2025-04-25', 'slaughter'), ctxFor(register, treated('2025-04-20'), second)).warnings).toMatchObject([{ params: { date: '2025-05-01' } }]);
    const t = treated('2025-04-20');
    const voided = ev('core.void', { at: '2025-04-02', subjects: [animal(DOE)], payload: { target_event_id: t.id, reason: 'Wrong animal' } });
    expect(validator.validate(exit('2025-04-10', 'slaughter'), ctxFor(register, t, voided)).warnings).toEqual([]);
  });

  it('also warns after a vaccine with a meat withdrawal, and keeps the later date over a treatment', () => {
    const vaccine = (until: string) => ev('core.vaccination', { at: '2025-04-02', subjects: [animal(DOE)], payload: { product_name: 'V', meat_withdrawal_until: until } });
    expect(validator.validate(exit('2025-04-10', 'slaughter'), ctxFor(register, vaccine('2025-04-15'))).warnings).toMatchObject([{ code: 'warning.slaughter_withdrawal', params: { date: '2025-04-15' } }]);
    expect(validator.validate(exit('2025-04-10', 'sale'), ctxFor(register, treated('2025-04-20'), vaccine('2025-04-15'))).warnings).toMatchObject([{ params: { date: '2025-04-20' } }]);
    // A milk-only withdrawal doesn't hold back a slaughter.
    const milkOnly = ev('core.vaccination', { at: '2025-04-02', subjects: [animal(DOE)], payload: { product_name: 'V', milk_withdrawal_until: '2025-04-15' } });
    expect(validator.validate(exit('2025-04-10', 'slaughter'), ctxFor(register, milkOnly)).warnings).toEqual([]);
  });
});
