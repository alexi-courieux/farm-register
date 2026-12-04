// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { UUID_PATTERN, uuidv5 } from './ids.ts';

const DNS = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';

describe('uuidv5', () => {
  it('matches the RFC 9562 reference values', () => {
    expect(uuidv5('www.example.com', DNS)).toBe('2ed6657d-e927-568b-95e1-2665a8aea6a2');
    expect(uuidv5('python.org', DNS)).toBe('886313e1-3b8a-5372-9b90-0c9aee199e5d');
  });

  it('gives the same id for the same name, a different one otherwise, and handles long and accented names', () => {
    expect(uuidv5('a/b/2026-12-04', DNS)).toBe(uuidv5('a/b/2026-12-04', DNS));
    expect(uuidv5('a/b/2026-12-04', DNS)).not.toBe(uuidv5('a/b/2026-12-05', DNS));
    const long = uuidv5('é'.repeat(200), DNS);
    expect(long).toMatch(UUID_PATTERN);
    expect(long[14]).toBe('5');
  });
});
