// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { eidFromNational, matchFormat, nationalFromEid, normalizeIdentifier, workNumber } from './identifiers.ts';
import { uuidv7, UUID_PATTERN } from './ids.ts';
import { builtInRegistry } from './test/helpers.ts';

const formats = builtInRegistry().identifierFormats;

describe('French identifiers (fr module)', () => {
  it('normalises what was typed', () => {
    expect(normalizeIdentifier(' fr 123 456-12.345 ')).toBe('FR12345612345');
  });

  it('gives the work number farmers use', () => {
    const goat = matchFormat('FR12345612345', formats, 'goat');
    expect(goat && workNumber('FR12345612345', goat)).toBe('12345');
    const cow = matchFormat('FR4412345678', formats, 'cattle');
    expect(cow && workNumber('FR4412345678', cow)).toBe('5678');
  });

  it('converts between national IDs and electronic IDs', () => {
    const goat = matchFormat('FR12345698765', formats, 'goat');
    expect(goat && eidFromNational('FR12345698765', goat)).toBe('250012345698765');
    const cow = matchFormat('FR4412345678', formats, 'cattle');
    expect(cow && eidFromNational('FR4412345678', cow)).toBe('250004412345678');

    expect(nationalFromEid('250012345698765', formats, 'goat')).toEqual(['FR12345698765']);
    expect(nationalFromEid('250004412345678', formats, 'cattle')).toEqual(['FR4412345678']);
    expect(nationalFromEid('724012345698765', formats)).toEqual([]);
  });
});

describe('uuidv7', () => {
  it('makes valid, time-ordered ids', () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    expect(a).toMatch(UUID_PATTERN);
    expect(a[14]).toBe('7');
    expect(['8', '9', 'a', 'b']).toContain(a[19]);
    expect(a < b).toBe(true);
    expect(a.slice(0, 13)).toBe('018bcfe5-6800');
  });
});
