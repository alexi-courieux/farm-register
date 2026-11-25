// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Helpers around the official identifier formats declared by country modules:
 * normalising what was typed or read, the work number farmers use day to day,
 * and electronic ID (RFID) ↔ national ID. Phase 3 search builds on these.
 */
import type { IdentifierFormat } from '@farm-register/module-sdk';

/** Upper-case, without spaces, dots or dashes: `fr 1234 567 890` → `FR1234567890`. */
export function normalizeIdentifier(value: string): string {
  return value.replace(/[\s.-]/g, '').toUpperCase();
}

/** The format a national ID matches, for an optional species. */
export function matchFormat(value: string, formats: readonly IdentifierFormat[], species?: string): IdentifierFormat | undefined {
  const v = normalizeIdentifier(value);
  return formats.find((f) => (!species || f.species.includes(species)) && new RegExp(f.pattern).test(v));
}

/** The work number (last N digits) of a national ID, if its format defines one. */
export function workNumber(value: string, format: IdentifierFormat): string | undefined {
  if (!format.workNumberDigits) return undefined;
  const digits = normalizeIdentifier(value).replace(/\D/g, '');
  return digits.length >= format.workNumberDigits ? digits.slice(-format.workNumberDigits) : undefined;
}

/** The 15-digit electronic ID encoding a national ID: country code + digits left-padded with zeros. */
export function eidFromNational(value: string, format: IdentifierFormat): string | undefined {
  if (!format.eid) return undefined;
  const digits = normalizeIdentifier(value).slice(format.prefix.length);
  if (!/^\d+$/.test(digits) || digits.length > format.eid.digits) return undefined;
  return format.eid.countryNumeric + digits.padStart(format.eid.digits, '0');
}

/**
 * Candidate national IDs for an electronic ID read by a stick reader: one per
 * format with the same country code. Usually a single match once the species is known.
 */
export function nationalFromEid(eid: string, formats: readonly IdentifierFormat[], species?: string): string[] {
  const v = normalizeIdentifier(eid);
  const results: string[] = [];
  for (const f of formats) {
    if (!f.eid || (species && !f.species.includes(species)) || !v.startsWith(f.eid.countryNumeric)) continue;
    const padded = v.slice(f.eid.countryNumeric.length);
    if (padded.length !== f.eid.digits || !/^\d+$/.test(padded)) continue;
    for (let strip = 0; strip <= padded.length; strip++) {
      if (strip > 0 && padded[strip - 1] !== '0') break;
      const candidate = f.prefix + padded.slice(strip);
      if (new RegExp(f.pattern).test(candidate) && !results.includes(candidate)) results.push(candidate);
    }
  }
  return results;
}
