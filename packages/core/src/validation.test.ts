// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { animal, builtInRegistry, ev, group, party, uid } from './test/helpers.ts';
import type { FarmEvent } from './events.ts';
import { createValidator } from './validation.ts';

const registry = builtInRegistry();
const validator = createValidator(registry);
const A = uid(1);
const B = uid(2);
const codes = (r: { errors: { code: string }[] }) => r.errors.map((e) => e.code);

describe('envelope and payload', () => {
  const ok = ev('core.weighing', { at: '2025-05-01', subjects: [animal(A)], payload: { weight_kg: 50 } });

  it('accepts a valid event', () => {
    expect(validator.validate(ok)).toEqual({ ok: true, errors: [], warnings: [] });
  });

  it('rejects a broken envelope', () => {
    const { author: _a, ...noAuthor } = ok;
    expect(codes(validator.validate(noAuthor))).toEqual(['invalid_envelope']);
    expect(codes(validator.validate({ ...ok, id: 'not-a-uuid' }))).toEqual(['invalid_envelope']);
    expect(codes(validator.validate({ ...ok, occurred_at: '2025-05-01' }))).toEqual(['invalid_envelope']);
    expect(codes(validator.validate({ ...ok, type: 'Weighing' }))).toEqual(['invalid_envelope']);
  });

  it('rejects unknown types, newer schema versions and bad payloads', () => {
    expect(codes(validator.validate({ ...ok, type: 'dairy.milk_recorded' }))).toEqual(['unknown_event_type']);
    expect(codes(validator.validate({ ...ok, schema_version: 2 }))).toEqual(['newer_schema_version']);
    expect(codes(validator.validate({ ...ok, payload: { weight_kg: -1 } }))).toEqual(['invalid_payload']);
    expect(codes(validator.validate({ ...ok, payload: { weight_kg: 50, colour: 'brown' } }))).toEqual(['invalid_payload']);
  });

  it('points a missing field at the field itself, also inside a list row, so a form can highlight it', () => {
    const prescription = ev('core.prescription', { at: '2025-05-01', subjects: [animal(A)], payload: { prescriber_name: 'Dr Vet', items: [{ dose: 2 }] } });
    expect(validator.validate(prescription).errors.map((e) => e.path).toSorted()).toEqual(['/payload/issued_on', '/payload/items/0/product_name']);
  });
});

describe('subjects', () => {
  it('checks kinds and counts', () => {
    const weighTwo = ev('core.weighing', { at: '2025-05-01', subjects: [animal(A), animal(B)], payload: { weight_kg: 50 } });
    expect(codes(validator.validate(weighTwo))).toEqual(['too_many_subjects']);
    const noGroup = ev('core.group_assigned', { at: '2025-05-01', subjects: [animal(A)] });
    expect(codes(validator.validate(noGroup))).toEqual(['too_few_subjects']);
    const wrongKind = ev('core.treatment', { at: '2025-05-01', subjects: [party(A)], payload: { product_name: 'X' } });
    expect(codes(validator.validate(wrongKind))).toEqual(['subject_kind_not_allowed', 'too_few_subjects']);
    const twice = ev('core.vaccination', { at: '2025-05-01', subjects: [animal(A), animal(A)], payload: { product_name: 'X' } });
    expect(codes(validator.validate(twice))).toEqual(['duplicate_subject']);
  });

  it('requires species and sex for animals, and a name for groups', () => {
    expect(codes(validator.validate(ev('core.subject_registered', { at: '2025-01-01', subjects: [animal(A)], payload: { sex: 'female' } })))).toEqual(['missing_field']);
    expect(codes(validator.validate(ev('core.subject_registered', { at: '2025-01-01', subjects: [group(A)], payload: {} })))).toEqual(['missing_field']);
    expect(codes(validator.validate(ev('core.subject_registered', { at: '2025-01-01', subjects: [animal(A)], payload: { species: 'llama', sex: 'female' } })))).toEqual(['unknown_species']);
  });

  it('requires a birth to list the dam and every offspring', () => {
    const missingKid = ev('core.birth', { at: '2025-03-01', subjects: [animal(A), animal(B)], payload: { dam_id: A, offspring: [{ id: B, sex: 'male' }, { id: uid(3), sex: 'male' }] } });
    expect(codes(validator.validate(missingKid))).toEqual(['birth_subjects_mismatch']);
  });
});

const tag = (value: string) => ev('core.identification', { at: '2025-01-01', subjects: [animal(A)], payload: { scheme: 'national_id', value } });
const goat = () => 'goat';
const cattle = () => 'cattle';

describe('fr module rules', () => {
  it('checks French national IDs against the official format', () => {
    expect(validator.validate(tag('FR12345612345'), { getAnimalSpecies: goat }).ok).toBe(true);
    expect(validator.validate(tag('FR1234567890123'.slice(0, 15)), { getAnimalSpecies: goat }).ok).toBe(true);
    expect(codes(validator.validate(tag('FR1234'), { getAnimalSpecies: goat }))).toEqual(['invalid_identifier']);
    expect(validator.validate(tag('FR1234567890'), { getAnimalSpecies: cattle }).ok).toBe(true);
    expect(codes(validator.validate(tag('FR12345612345'), { getAnimalSpecies: cattle }))).toEqual(['invalid_identifier']);
    // Animals bought from abroad keep their own country's ID.
    expect(validator.validate(tag('ES123456789012'), { getAnimalSpecies: goat }).ok).toBe(true);
  });

  it('warns when a sale or movement has no party', () => {
    const sale = ev('core.exit', { at: '2025-01-01', subjects: [animal(A)], payload: { cause: 'sale' } });
    expect(validator.validate(sale)).toMatchObject({ ok: true, warnings: [{ code: 'requirement.exit_party', path: '/payload/party_id' }] });
    // A death needs no buyer, but the register keeps the rendering voucher number.
    const death = ev('core.exit', { at: '2025-01-01', subjects: [animal(A)], payload: { cause: 'death' } });
    expect(validator.validate(death).warnings).toMatchObject([{ code: 'requirement.exit_voucher', path: '/payload/document_number' }]);
    const withVoucher = ev('core.exit', { at: '2025-01-01', subjects: [animal(A)], payload: { cause: 'death', document_number: 'BE-2025-0042' } });
    expect(validator.validate(withVoucher).warnings).toEqual([]);
  });
});

describe('corrections', () => {
  const weighing = ev('core.weighing', { id: uid(100), at: '2025-05-01', subjects: [animal(A)], payload: { weight_kg: 40 } });
  const getEvent = (id: string) => (id === weighing.id ? weighing : undefined);
  const fix = (changes: Record<string, unknown>, target = weighing.id) =>
    ev('core.correction', { at: '2025-05-02', subjects: [animal(A)], payload: { target_event_id: target, reason: 'Typo', changes } });

  it('validates the corrected payload against the target type', () => {
    expect(validator.validate(fix({ payload: { weight_kg: 42 } }), { getEvent }).ok).toBe(true);
    expect(codes(validator.validate(fix({ payload: { weight_kg: 'heavy' } }), { getEvent }))).toEqual(['invalid_payload']);
    expect(validator.validate(fix({ payload: { weight_kg: 'heavy' } }), { getEvent }).errors[0]?.path).toBe('/payload/changes/payload/weight_kg');
  });

  it('accepts the subjects of the target whatever their kind (a stock item, a ration entry)', () => {
    const item = { kind: 'item', id: uid(7) };
    const entry = ev('stock.used', { id: uid(101), at: '2025-05-01', subjects: [item], payload: { quantity: 5 } });
    const getEntry = (id: string) => (id === entry.id ? entry : undefined);
    const fixEntry = ev('core.correction', { at: '2025-05-02', subjects: [item], payload: { target_event_id: entry.id, reason: 'Weighed', changes: { payload: { quantity: 6 } } } });
    expect(codes(validator.validate(fixEntry, { getEvent: getEntry }))).not.toContain('subject_kind_not_allowed');
    const strike = ev('core.void', { at: '2025-05-02', subjects: [item], payload: { target_event_id: entry.id, reason: 'Not fed' } });
    expect(codes(validator.validate(strike, { getEvent: getEntry }))).not.toContain('subject_kind_not_allowed');
  });

  it('needs the target in the log, and refuses correcting a correction', () => {
    expect(codes(validator.validate(fix({ payload: { weight_kg: 42 } }, uid(999)), { getEvent }))).toEqual(['target_not_found']);
    const first = fix({ payload: { weight_kg: 42 } });
    const again = fix({ payload: {} }, first.id);
    expect(codes(validator.validate(again, { getEvent: (id) => (id === first.id ? first : getEvent(id)) }))).toEqual(['cannot_correct_correction']);
  });

  it('requires a corrected birth to still list the dam and every newborn', () => {
    const KID = uid(2);
    const LATE = uid(3);
    const birth = ev('core.birth', { id: uid(200), at: '2025-03-01', subjects: [animal(A), animal(KID)], payload: { dam_id: A, offspring: [{ id: KID, sex: 'female' }] } });
    const withLate = { dam_id: A, offspring: [{ id: KID, sex: 'female' }, { id: LATE, sex: 'male' }] };
    const correct = (changes: Record<string, unknown>) => ev('core.correction', { at: '2025-03-02', subjects: [animal(A)], payload: { target_event_id: birth.id, reason: 'Late kid', changes } });
    const ctx = { getEvent: (id: string) => (id === birth.id ? birth : undefined) };
    expect(codes(validator.validate(correct({ payload: withLate }), ctx))).toEqual(['birth_subjects_mismatch']);
    expect(validator.validate(correct({ payload: withLate, subjects: [animal(A), animal(KID), animal(LATE)] }), ctx).ok).toBe(true);
  });

  it('needs at least one change', () => {
    expect(codes(validator.validate(fix({}), { getEvent }))).toEqual(['invalid_payload']);
  });
});

describe('duplicate births', () => {
  it('warns about a second birth of the same mother within 30 days, not a year later', async () => {
    const { duplicateBirthWarnings } = await import('./validation.ts');
    const first = { id: 'b1', type: 'core.birth', occurred_at: '2024-05-06T12:00:00+02:00', payload: { dam_id: 'doe' } } as unknown as FarmEvent;
    const ctx = { getAnimal: () => ({ event_ids: ['b1'] }), getEvent: (id: string) => (id === 'b1' ? first : undefined) };
    const again = { id: 'b2', type: 'core.birth', occurred_at: '2024-05-06T12:00:00+02:00', payload: { dam_id: 'doe' } };
    expect(duplicateBirthWarnings(again, ctx)).toMatchObject([{ code: 'birth_already_recorded', params: { date: '2024-05-06' } }]);
    expect(duplicateBirthWarnings({ ...again, occurred_at: '2025-05-01T12:00:00+02:00' }, ctx)).toEqual([]);
    expect(duplicateBirthWarnings({ ...again, id: 'b1' }, ctx)).toEqual([]);
  });
});

const mark = (payload: Record<string, unknown>, subjects = [animal(uid(1))]) => ev('core.reminder_done', { at: '2025-06-01T10:00:00Z', subjects, payload });

describe('core.reminder_done', () => {
  const item = { key: 'core/booster/a/x/2025-06-01', due: '2025-06-01' };

  it('accepts reminders with their scope, about animals or about nothing (a reprint)', () => {
    expect(validator.validate(mark({ reminders: [item], scope: 'health.write' })).ok).toBe(true);
    expect(validator.validate(mark({ reminders: [item], scope: 'register.write' }, [])).ok).toBe(true);
  });

  it('refuses no reminder, a read scope, extra fields and other subjects', () => {
    expect(validator.validate(mark({ reminders: [], scope: 'health.write' })).ok).toBe(false);
    expect(validator.validate(mark({ reminders: [item], scope: 'register.read' })).ok).toBe(false);
    expect(validator.validate(mark({ reminders: [item], scope: 'exports.run' })).ok).toBe(false);
    expect(validator.validate(mark({ reminders: [{ ...item, due: '2025-13-40' }], scope: 'health.write' })).ok).toBe(false);
    expect(validator.validate(mark({ reminders: [{ ...item, note: 'x' }], scope: 'health.write' })).ok).toBe(false);
    expect(validator.validate(mark({ reminders: [item], scope: 'health.write' }, [group(uid(2))])).ok).toBe(false);
  });
});
