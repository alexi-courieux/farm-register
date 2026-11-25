// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { registerRows } from './register.ts';
import { animal, builtInRegistry, ev, party, uid } from './test/helpers.ts';

const DOE = uid(1);
const BUCK = uid(2);
const KID1 = uid(3);
const KID2 = uid(4);
const COW = uid(5);
const BUYER = uid(9);

const registry = builtInRegistry();
const tag = (id: string, value: string, at = '2025-01-01') => ev('core.identification', { at, subjects: [animal(id)], payload: { scheme: 'national_id', value, carrier: 'ear_tag', reason: 'initial' } });

const sale = ev('core.exit', { at: '2025-06-01', subjects: [animal(KID1)], payload: { cause: 'sale', party_id: BUYER } });
const wrongTreatment = ev('core.treatment', { at: '2025-04-02', subjects: [animal(DOE)], payload: { product_name: 'Wrong' } });
const treatment = ev('core.treatment', { at: '2025-04-01', subjects: [animal(DOE), animal(KID1)], payload: { product_name: 'Oxytetracycline', dose: 2, dose_unit: 'ml', duration_days: 3, milk_withdrawal_until: '2025-04-10' } });
const log = [
  ev('core.party_registered', { at: '2025-01-01', subjects: [party(BUYER)], payload: { name: 'Martin', roles: ['buyer'], holding_number: '87654321', address: { line1: '1 rue des Prés', postal_code: '12000', city: 'Rodez' } } }),
  ev('core.subject_registered', { at: '2025-01-01', subjects: [animal(DOE)], payload: { species: 'goat', sex: 'female', origin: 'initial_inventory', birth_date: '2021-03-01', breed: 'alpine' } }),
  tag(DOE, 'FR12345600001'),
  ev('core.subject_registered', { at: '2025-02-01', subjects: [animal(BUCK)], payload: { species: 'goat', sex: 'male', origin: 'purchased' } }),
  ev('core.subject_registered', { at: '2025-01-01', subjects: [animal(COW)], payload: { species: 'cattle', sex: 'female', origin: 'initial_inventory' } }),
  ev('core.birth', { at: '2025-03-10', subjects: [animal(DOE), animal(KID1), animal(KID2)], payload: { dam_id: DOE, offspring: [{ id: KID1, sex: 'female' }, { id: KID2, sex: 'male', stillborn: true }] } }),
  tag(KID1, 'FR12345600002', '2025-03-20'),
  treatment,
  wrongTreatment,
  ev('core.void', { at: '2025-04-03', subjects: [animal(DOE)], payload: { target_event_id: wrongTreatment.id, reason: 'Wrong animal' } }),
  sale,
  ev('core.correction', { at: '2025-06-02', subjects: [animal(KID1)], payload: { target_event_id: sale.id, reason: 'Typo in date', changes: { occurred_at: '2025-05-30T08:00:00Z' } } }),
];

describe('register rows', () => {
  it('journals every entry and exit in date order, one row per animal', () => {
    const { movements } = registerRows(log, registry, { to: '2025-12-31', species: ['goat'] });
    expect(movements.map((r) => [r['date'], r['id_label'], r['direction'], r['cause']])).toEqual([
      ['2025-01-01', 'FR12345600001', 'in', 'initial_inventory'],
      ['2025-02-01', `#${BUCK.slice(-6)}`, 'in', 'purchase'],
      ['2025-03-10', 'FR12345600002', 'in', 'birth'],
      ['2025-03-10', `#${KID2.slice(-6)}`, 'in', 'stillbirth'],
      ['2025-05-30', 'FR12345600002', 'out', 'sale'],
    ]);
    expect(movements.at(-1)).toMatchObject({ party_name: 'Martin', party_holding: '87654321', party_address: '1 rue des Prés, 12000 Rodez', note: 'Typo in date', work_number: '00002', dam_national_id: 'FR12345600001' });
  });

  it('lists treatments with their withdrawal, and keeps struck-out ones, marked', () => {
    const { treatments } = registerRows(log, registry, { to: '2025-12-31' });
    expect(treatments).toMatchObject([
      { date: '2025-04-01', end_date: '2025-04-03', product: 'Oxytetracycline', dose: '2 ml', milk_until: '2025-04-10', animals: 'FR12345600001, FR12345600002', animal_count: 2 },
      { date: '2025-04-02', product: 'Wrong', voided: 'yes', note: 'Wrong animal' },
    ]);
  });

  it('takes the inventory on the last day of the period, and filters by period', () => {
    const before = registerRows(log, registry, { to: '2025-05-01', species: ['goat'] });
    expect(before.inventory.map((r) => r['id_label'])).toEqual(['FR12345600001', 'FR12345600002', `#${BUCK.slice(-6)}`]);
    expect(before.inventory[0]).toMatchObject({ entry_cause: 'initial_inventory', breed: 'alpine', birth_date: '2021-03-01', tag_date: '2025-01-01' });
    const after = registerRows(log, registry, { to: '2025-12-31', species: ['goat'] });
    expect(after.inventory.map((r) => r['id_label'])).not.toContain('FR12345600002');

    const spring = registerRows(log, registry, { from: '2025-03-01', to: '2025-04-30' });
    expect(spring.movements.map((r) => r['cause'])).toEqual(['birth', 'stillbirth']);
  });
});
