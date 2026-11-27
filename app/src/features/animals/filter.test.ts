// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// @vitest-environment node
import type { AnimalState } from '@farm-register/core';
import { describe, expect, it } from 'vitest';
import { filterAnimals, type AnimalFilters } from './filter';

function goat(id: string, extra: Partial<AnimalState> = {}): AnimalState {
  return {
    kind: 'animal',
    id,
    species: 'goat',
    sex: 'female',
    registered_at: '2025-01-01',
    status: 'present',
    past_exits: [],
    identifiers: [],
    group_ids: [],
    offspring_ids: [],
    parturitions: 0,
    treatment_count: 0,
    withdrawal: {},
    vaccinations: {},
    attributes: {},
    event_ids: [],
    ...extra,
  };
}

const TODAY = '2025-06-10';
const herd = [
  goat('doe'),
  goat('buck', { sex: 'male', group_ids: ['pen'] }),
  goat('cow', { species: 'cattle' }),
  goat('away', { status: 'away' }),
  goat('sold', { status: 'exited' }),
  goat('dead-born', { status: 'stillborn' }),
  goat('milk-today', { withdrawal: { milk_until: TODAY } }),
  goat('meat-over', { withdrawal: { meat_until: '2025-06-09' } }),
  goat('pregnant', { breeding: { at: '2025-03-01', method: 'natural' }, pregnancy: { at: '2025-04-15', result: 'pregnant' } }),
  goat('bred', { breeding: { at: '2025-05-01', method: 'natural' } }),
  goat('rebred', { breeding: { at: '2025-05-20', method: 'ai' }, pregnancy: { at: '2025-04-15', result: 'not_pregnant' } }),
];
const run = (f: AnimalFilters) => filterAnimals(herd, f, TODAY).map((a) => a.id);

describe('filterAnimals', () => {
  it('shows animals on the farm or away by default', () => {
    expect(run({})).not.toContain('sold');
    expect(run({})).not.toContain('dead-born');
    expect(run({})).toContain('away');
  });

  it('filters by where the animal is', () => {
    expect(run({ status: 'away' })).toEqual(['away']);
    expect(run({ status: 'exited' })).toEqual(['sold']);
    expect(run({ status: 'present' })).not.toContain('away');
    expect(run({ status: 'all' })).toContain('sold');
    expect(run({ status: 'all' })).not.toContain('dead-born');
  });

  it('filters by species, sex and group', () => {
    expect(run({ species: 'cattle' })).toEqual(['cow']);
    expect(run({ sex: 'male' })).toEqual(['buck']);
    expect(run({ group: 'pen' })).toEqual(['buck']);
  });

  it('keeps animals whose withdrawal ends today or later', () => {
    expect(run({ withdrawal: true })).toEqual(['milk-today']);
  });

  it('tells pregnant animals from those bred and not checked since', () => {
    expect(run({ repro: 'pregnant' })).toEqual(['pregnant']);
    expect(run({ repro: 'bred' })).toEqual(['bred', 'rebred']);
  });

  it('combines filters', () => {
    expect(run({ sex: 'female', status: 'all', species: 'goat', repro: 'bred' })).toEqual(['bred', 'rebred']);
  });
});
