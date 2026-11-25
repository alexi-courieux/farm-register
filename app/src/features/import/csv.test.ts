// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseCsv, toCsv } from './csv';

describe('csv', () => {
  it('reads French spreadsheets (";", BOM, quotes, CRLF)', () => {
    const text = '﻿Numéro;Nom;Notes\r\nFR12345600123;"Blanchette";"dit ""Blanche""; douce"\r\n\r\nFR12345600124;Noisette;\r\n';
    expect(parseCsv(text)).toEqual([
      ['Numéro', 'Nom', 'Notes'],
      ['FR12345600123', 'Blanchette', 'dit "Blanche"; douce'],
      ['FR12345600124', 'Noisette', ''],
    ]);
  });

  it('reads commas and tabs, and writes what it reads', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsv('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']]);
    const rows = [['ID', 'Note'], ['FR1', 'a;b "c"']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
});
