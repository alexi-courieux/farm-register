// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it } from 'vitest';
import { groupTypes, readRecentTypes, rememberType } from './recent-types';

const ALL = ['core.birth', 'core.weighing', 'core.treatment', 'core.vaccination', 'core.exit', 'core.note', 'dairy.milk'];

describe('groupTypes', () => {
  it('offers the defaults first when nothing was recorded yet', () => {
    expect(groupTypes(ALL, [])).toEqual({ common: ['core.weighing', 'core.treatment', 'core.vaccination'], others: ['core.birth', 'core.exit', 'core.note', 'dairy.milk'] });
  });
  it('puts recent types before the defaults, skips what the person cannot record, and caps the list', () => {
    const { common, others } = groupTypes(ALL.filter((t) => t !== 'core.vaccination'), ['dairy.milk', 'core.gone', 'core.note', 'core.exit', 'core.birth']);
    expect(common).toEqual(['dairy.milk', 'core.note', 'core.exit', 'core.birth']);
    expect(others).toEqual(['core.weighing', 'core.treatment']);
  });
});

describe('recent types on the device', () => {
  beforeEach(() => localStorage.clear());
  it('keeps the latest first, once each, per farm, and ignores corrections', () => {
    rememberType('f1', 'core.weighing');
    rememberType('f1', 'core.note');
    rememberType('f1', 'core.weighing');
    rememberType('f1', 'core.correction');
    expect(readRecentTypes('f1')).toEqual(['core.weighing', 'core.note']);
    expect(readRecentTypes('f2')).toEqual([]);
  });
  it('survives garbage in storage', () => {
    localStorage.setItem('farm-register.recent-types.f1', '{oops');
    expect(readRecentTypes('f1')).toEqual([]);
  });
});
