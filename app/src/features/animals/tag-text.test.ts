// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createRegistry } from '@farm-register/core';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_MODULES } from '@/data/modules';
import { rankCandidates, tagNumbersFromWords, tagWords, type OcrWord } from './tag-text';

const formats = createRegistry(BUILT_IN_MODULES.filter((m) => ['goat', 'cattle', 'fr'].includes(m.id))).identifierFormats;
const words = (...xs: [string, number, number?][]): OcrWord[] => xs.map(([text, height, confidence]) => ({ text, height, confidence }));

describe('tagNumbersFromWords', () => {
  it('reads a goat tag printed on two lines: national ID first, then the large work number', () => {
    expect(tagNumbersFromWords(words(['FR', 20], ['123456', 20], ['12345', 60]), formats)).toEqual(['FR12345612345', '12345']);
  });

  it('reads a national ID printed in one piece', () => {
    expect(tagNumbersFromWords(words(['FR12345612345', 20]), formats)).toEqual(['FR12345612345']);
  });

  it('builds the national ID from a small marking code and the large work number when the "FR" was missed', () => {
    expect(tagNumbersFromWords(words(['123456', 20], ['12345', 50]), formats)).toEqual(['FR12345612345', '12345']);
    expect(tagNumbersFromWords(words(['999', 30], ['999', 30], ['12361', 120]), formats)).toEqual(['FR99999912361', '12361']);
  });

  it('does not read "FR" then two work numbers as one ID (two tags side by side)', () => {
    expect(tagNumbersFromWords(words(['FR', 40], ['12344', 150], ['12361', 160]), formats)).toEqual(['12361', '12344']);
  });

  it('does not join digit groups of the same size without "FR" (not a marking code over a work number)', () => {
    expect(tagNumbersFromWords(words(['123456', 50], ['12345', 50]), formats)).toEqual(['12345']);
  });

  it('across passes (heights not comparable), needs the "FR" and stops after three groups', () => {
    expect(tagNumbersFromWords(words(['123456', 20], ['12345', 50]), formats, { samePass: false })).toEqual(['12345']);
    // An upside-down pass read "999 999" as "666 666".
    expect(tagNumbersFromWords(words(['FR', 30], ['999', 30], ['999', 30], ['666', 30], ['666', 30]), formats, { samePass: false })).toEqual([]);
  });

  it('reads a marking code printed in two groups ("FR / 999 999 / 12361")', () => {
    expect(tagNumbersFromWords(words(['FR', 30], ['999', 30], ['999', 30], ['12361', 120]), formats)).toEqual(['FR99999912361', '12361']);
  });

  it('never joins two work numbers into a national ID (two tags side by side)', () => {
    expect(tagNumbersFromWords(words(['12304', 150], ['12361', 180]), formats)).toEqual(['12361', '12304']);
  });

  it('reads a cattle number (FR + 10 digits) with its 4-digit work number', () => {
    expect(tagNumbersFromWords(words(['FR', 20], ['35', 20], ['1234', 20], ['5678', 20], ['5678', 70]), formats)).toEqual(['FR3512345678', '5678', '1234']);
  });

  it('corrects letters that look like digits', () => {
    expect(tagNumbersFromWords(words(['FR', 20], ['12345O', 20], ['1234S', 50]), formats)).toEqual(['FR12345012345', '12345']);
  });

  it('puts the tallest 4-5 digit number first among work numbers', () => {
    expect(tagNumbersFromWords(words(['0042', 10], ['00123', 80]), formats)).toEqual(['00123', '0042']);
  });

  it('returns nothing for text with no tag number', () => {
    expect(tagNumbersFromWords(words(['FR', 20], ['12', 20]), formats)).toEqual([]);
  });

  it('puts together two passes: the small line read large, the big number read small', () => {
    // Pass at 1600 px: the big number misread and dropped; pass at 800 px: only the big number.
    expect(tagNumbersFromWords(words(['FR', 45], ['123456', 59], ['11511', 180]), formats)).toEqual(['FR12345611511', '11511']);
    expect(tagNumbersFromWords(words(['FR', 45], ['123456', 59], ['FR', 45], ['123456', 59], ['11511', 180]), formats)).toEqual(['FR12345611511', '11511']);
  });

  it('does not join a number read twice (two passes) into a national ID', () => {
    // "10123 10123" would look like FR + 10 digits, a cattle number.
    expect(tagNumbersFromWords(words(['FR', 60], ['10123', 351], ['10123', 351]), formats)).toEqual(['10123']);
    expect(tagNumbersFromWords(words(['FR', 44], ['123456', 43], ['FR', 43], ['123456', 43], ['10123', 351], ['10123', 351]), formats)).toEqual(['FR12345610123', '10123']);
  });

  it('ignores a run of digits that matches no national format', () => {
    expect(tagNumbersFromWords(words(['99999999999999999', 20]), formats)).toEqual([]);
  });
});

describe('tagWords', () => {
  it('drops specks and unsure words, keeps the tag print in reading order', () => {
    const read = words(['5', 8, 90], ['FR', 40, 90], ['2', 6, 40], ['123456', 40, 88], ['7', 30, 20], ['12345', 120, 95]);
    expect(tagWords(read, 1000).map((w) => w.text)).toEqual(['FR', '123456', '12345']);
  });

  it('then the speck-free words give the national ID and the work number', () => {
    const read = words(['5', 8, 90], ['FR', 40, 90], ['2', 6, 40], ['123456', 40, 88], ['7', 30, 20], ['12345', 120, 95]);
    expect(tagNumbersFromWords(tagWords(read, 1000), formats)).toEqual(['FR12345612345', '12345']);
  });
});

describe('rankCandidates', () => {
  it('puts national IDs first, then work numbers, each by how many readings found them', () => {
    const readings = [['FR79999912561', '12561'], ['12361'], ['FR99999912361', '12361'], ['FR99999912361', '12361'], ['12361', '2361']];
    expect(rankCandidates(readings)).toEqual(['FR99999912361', 'FR79999912561', '12361', '12561', '2361']);
  });

  it('counts a number once per reading', () => {
    expect(rankCandidates([['12361', '12361'], ['12561']])).toEqual(['12361', '12561']);
  });
});
