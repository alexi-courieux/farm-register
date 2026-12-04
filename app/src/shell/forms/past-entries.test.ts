// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// @vitest-environment node
import { effectiveEvents, type FarmEvent, type SubjectRef } from '@farm-register/core';
import { describe, expect, it } from 'vitest';
import { applicablePrescriptions, mergeNames, pastValues, prescriptionMedicines } from './past-entries';

const uid = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const animal = (id: string): SubjectRef => ({ kind: 'animal', id });
let counter = 100;
function ev(type: string, at: string, subjects: SubjectRef[], payload: Record<string, unknown> = {}): FarmEvent {
  const when = `${at}T08:00:00Z`;
  return { id: uid(++counter), farm_id: uid(999), type, schema_version: 1, occurred_at: when, recorded_at: when, device_id: 'd', author: 'owner', subjects, payload };
}

const DOE = uid(1);
const BUCK = uid(2);
const prescription = (at: string, subjects: SubjectRef[], extra: Record<string, unknown> = {}) =>
  ev('core.prescription', at, subjects, { prescriber_name: 'Dr Roux', issued_on: at, items: [{ product_name: 'Oxytetracycline' }], ...extra });

const ids = (list: FarmEvent[]) => list.map((e) => e.id);

describe('applicablePrescriptions', () => {
  const forDoe = prescription('2026-03-01', [animal(DOE)], { valid_until: '2026-04-01' });
  const forBuck = prescription('2026-03-05', [animal(BUCK)]);
  const forHerd = prescription('2026-02-01', []);
  const later = prescription('2026-05-01', [animal(DOE)]);
  const all = [forDoe, forBuck, forHerd, later];

  it("keeps the treated animals' prescriptions and those for no animal in particular, newest first", () => {
    expect(ids(applicablePrescriptions(all, [DOE], '2026-03-10'))).toEqual([forDoe.id, forHerd.id]);
  });

  it('drops one expired or not yet issued on the date', () => {
    expect(ids(applicablePrescriptions(all, [DOE], '2026-04-15'))).toEqual([forHerd.id]);
    expect(ids(applicablePrescriptions(all, [DOE], '2026-05-02'))).toEqual([later.id, forHerd.id]);
  });

  it('offers them all, newest first, before an animal is picked', () => {
    expect(ids(applicablePrescriptions(all, [], undefined))).toEqual([later.id, forBuck.id, forDoe.id, forHerd.id]);
  });

  it('keeps the one already picked, even if it no longer fits', () => {
    expect(ids(applicablePrescriptions(all, [DOE], '2026-04-15', forBuck.id))).toEqual([forBuck.id, forHerd.id]);
  });

  it('leaves a voided prescription out', () => {
    const voided = ev('core.void', '2026-03-02', [animal(DOE)], { target_event_id: forDoe.id, reason: 'duplicate' });
    expect(ids(applicablePrescriptions(effectiveEvents([...all, voided]).events, [DOE], '2026-03-10'))).toEqual([forHerd.id]);
  });

  it('lists its medicines', () => {
    expect(prescriptionMedicines(prescription('2026-01-01', [], { items: [{ product_name: 'A' }, { product_name: ' ' }, { product_name: 'B' }] }))).toEqual(['A', 'B']);
  });
});

describe('pastValues', () => {
  it('offers values typed before, in entries and their lines, most recent first, each once', () => {
    const events = [
      ev('core.treatment', '2026-01-01', [animal(DOE)], { product_name: 'Oxytetracycline' }),
      ev('core.vaccination', '2026-02-01', [animal(DOE)], { product_name: 'Covexin' }),
      prescription('2026-03-01', [animal(DOE)], { items: [{ product_name: 'Metacam' }, { product_name: 'covexin' }] }),
      ev('core.treatment', '2026-01-15', [animal(DOE)], { product_name: '  ' }),
    ];
    expect(pastValues(events, 'product_name')).toEqual(['Metacam', 'covexin', 'Oxytetracycline']);
  });

  it('stops at the maximum', () => {
    const events = Array.from({ length: 5 }, (_, i) => ev('core.treatment', `2026-01-0${i + 1}`, [animal(DOE)], { product_name: `P${i}` }));
    expect(pastValues(events, 'product_name', 2)).toEqual(['P4', 'P3']);
  });
});

describe('mergeNames', () => {
  it('keeps the order of the lists, each name once whatever its case, and drops blanks', () => {
    expect(mergeNames(['Camille'], ['camille', 'Sam', '  '], ['Vera', 'SAM', ' Marc '])).toEqual(['Camille', 'Sam', 'Vera', 'Marc']);
    expect(mergeNames([], [])).toEqual([]);
  });
});
