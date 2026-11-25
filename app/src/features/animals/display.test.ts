// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// @vitest-environment node
import { createRegistry, type AnimalState } from '@farm-register/core';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_MODULES } from '@/data/modules';
import { looksLikeNumber, registerParamFor, searchAnimals, uniqueMatch } from './display';

const registry = createRegistry(BUILT_IN_MODULES.filter((m) => ['goat', 'fr'].includes(m.id)));

function goat(n: number, national: string, name?: string, extra: Partial<AnimalState> = {}): AnimalState {
  return {
    kind: 'animal',
    id: `a${n}`,
    species: 'goat',
    sex: 'female',
    registered_at: '2025-01-01',
    status: 'present',
    past_exits: [],
    identifiers: [{ scheme: 'national_id', value: national, assigned_at: '2025-01-01' }],
    group_ids: [],
    offspring_ids: [],
    parturitions: 0,
    treatment_count: 0,
    withdrawal: {},
    vaccinations: {},
    attributes: {},
    event_ids: [],
    ...(name ? { name } : {}),
    ...extra,
  };
}

// Work numbers (last 5 digits): 00123, 10123, 01230, 12345.
const herd = [goat(1, 'FR12345600123', 'Blanchette'), goat(2, 'FR12345610123', 'Noisette'), goat(3, 'FR12345601230'), goat(4, 'FR65432112345', 'Bella')];
const titles = (q: string) => searchAnimals(herd, q, registry).map((a) => a.name ?? a.id);

describe('animal search', () => {
  it('puts the exact work number first, then work numbers ending with the query', () => {
    expect(titles('00123')).toEqual(['Blanchette']);
    expect(titles('123')).toEqual(['Blanchette', 'Noisette']);
    expect(titles('0123')).toEqual(['Blanchette', 'Noisette']);
  });

  it('only matches inside an ID from 6 characters, so short numbers stay precise', () => {
    expect(titles('230')).toEqual(['a3']);
    expect(titles('23')).toEqual(['Blanchette', 'Noisette']);
    expect(titles('456001')).toEqual(['Blanchette']);
  });

  it('finds a full ear tag typed with spaces, and names', () => {
    expect(titles('fr 123456 01230')).toEqual(['a3']);
    expect(titles('bel')).toEqual(['Bella']);
    expect(titles('ette')).toEqual(['Blanchette', 'Noisette']);
  });

  it('finds an animal from the 15-digit electronic ID a stick reader types', () => {
    // Goats: 250 + the 11 national digits padded to 12.
    expect(titles('250012345610123')).toEqual(['Noisette']);
    expect(uniqueMatch(herd, '250 012345610123', registry)?.name).toBe('Noisette');
  });

  it('Enter picks the only match, or the only exact one', () => {
    expect(uniqueMatch(herd, '00123', registry)?.name).toBe('Blanchette');
    expect(uniqueMatch(herd, '123', registry)).toBeUndefined();
    // Only partial matches: never picked by Enter.
    expect(uniqueMatch(herd, '0456', registry)).toBeUndefined();
    expect(uniqueMatch(herd, 'bel', registry)).toBeUndefined();
    expect(uniqueMatch(herd, 'bella', registry)?.name).toBe('Bella');
    expect(uniqueMatch(herd, '', registry)).toBeUndefined();
  });

  it('offers to register only a full official ID or an electronic ID', () => {
    expect(registerParamFor('FR 123456 00999', registry)).toBe('national=FR12345600999');
    expect(registerParamFor('250 012345600999', registry)).toBe('eid=250012345600999');
    expect(registerParamFor('00999', registry)).toBeUndefined();
  });

  it('knows a number from a name', () => {
    expect(looksLikeNumber('FR 123456 00999')).toBe(true);
    expect(looksLikeNumber('00999')).toBe(true);
    expect(looksLikeNumber('Bella')).toBe(false);
  });
});
