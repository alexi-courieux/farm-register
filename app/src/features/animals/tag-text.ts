// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Turns what OCR read on a photo of an ear tag into numbers to search for. A French tag prints
 * "FR" and the national number, often split over two lines (marking code, then order number),
 * and the work number large. OCR makes mistakes, so these are only search candidates: the
 * farmer still picks the animal (never picked automatically from a photo).
 */
import { matchFormat } from '@farm-register/core';
import type { IdentifierFormat } from '@farm-register/module-sdk';

export interface OcrWord {
  text: string;
  /** Height of the word's box in pixels: the work number is printed largest. */
  height: number;
  /** Tesseract's confidence, 0–100. */
  confidence?: number;
}

/**
 * The words that can be print on a tag: confident enough, and not specks (a tag filling part
 * of the photo has text at least `minShare` of the photo's height). Keeps the reading order.
 */
export function tagWords(words: readonly OcrWord[], imageHeight: number, minShare = 0.02, minConfidence = 50): OcrWord[] {
  return words.filter((w) => w.height >= imageHeight * minShare && (w.confidence ?? 100) >= minConfidence);
}

/** Characters OCR often reads instead of digits on a tag. */
const DIGIT_LOOKALIKES: Record<string, string> = { O: '0', Q: '0', D: '0', I: '1', L: '1', '|': '1', Z: '2', S: '5', B: '8', G: '6' };

function digitsOf(token: string): string | undefined {
  const mapped = [...token].map((c) => DIGIT_LOOKALIKES[c] ?? c).join('');
  return /^\d+$/.test(mapped) ? mapped : undefined;
}

interface Token {
  text: string;
  digits: string | undefined;
  height: number;
}

function tokensOf(words: readonly OcrWord[]): Token[] {
  const tokens: Token[] = [];
  for (const w of words) {
    for (const text of w.text.toUpperCase().replaceAll(/[^A-Z0-9|]+/g, ' ').split(' ').filter(Boolean)) {
      // Passes at several sizes repeat what they read: "10123 10123" is one number, not two
      // parts. Short groups may repeat on the tag itself (marking code "999 999").
      const last = tokens.at(-1);
      if (text.length >= 4 && last?.text === text) {
        last.height = Math.max(last.height, w.height);
        continue;
      }
      tokens.push({ text, digits: digitsOf(text), height: w.height });
    }
  }
  return tokens;
}

const isWorkNumber = (t: Token) => !!t.digits && t.digits.length >= 4 && t.digits.length <= 5;

/**
 * Candidates, most likely first: national IDs that match a known format, then 4- or 5-digit
 * numbers, tallest first (work numbers). `words` in reading order, already filtered (`tagWords`).
 *
 * A national ID comes from:
 * - a printed "FR" and the digit groups after it, across lines (at most three groups:
 *   "FR 999 999 12361", "FR 35 1234 5678", "FR 123456 10123"), the first one being small print;
 * - with `samePass` (words of one reading, so heights compare): a small 6-digit marking code
 *   (one group, or "999 999") before a work number printed at least a third taller. OCR often
 *   misses a lone "FR". Two work numbers side by side are both large, so they never combine.
 * Digit groups alone are never joined otherwise: "12304 12361" would look like a cattle number.
 */
export function tagNumbersFromWords(words: readonly OcrWord[], formats: readonly IdentifierFormat[], { samePass = true }: { samePass?: boolean } = {}): string[] {
  const tokens = tokensOf(words);
  const nationals: string[] = [];
  const add = (id: string) => {
    if (!nationals.includes(id) && matchFormat(id, formats)) nationals.push(id);
  };

  // In one reading, the group right after "FR" is small print (marking code, département), never
  // a work number as tall as the largest one: "FR 12344 12361" is two tags, not one number.
  const tallest = Math.max(0, ...tokens.filter(isWorkNumber).map((t) => t.height));
  const bigWorkNumber = (t: Token | undefined) => samePass && !!t && isWorkNumber(t) && t.height * 1.33 > tallest;
  for (const [i, token] of tokens.entries()) {
    if (!token.text.startsWith('FR')) continue;
    if (token.text === 'FR' && bigWorkNumber(tokens[i + 1])) continue;
    let digits = token.text === 'FR' ? '' : digitsOf(token.text.slice(2));
    if (digits === undefined) continue;
    for (let j = i + 1; j <= i + 4 && digits.length <= 13; j++) {
      if (digits.length >= 10) add(`FR${digits}`);
      const next = tokens[j]?.digits;
      if (next === undefined) break;
      digits += next;
    }
  }

  if (samePass) {
    for (const [k, work] of tokens.entries()) {
      if (!isWorkNumber(work)) continue;
      const small = (t: Token | undefined, length: number) => !!t?.digits && t.digits.length === length && t.height * 1.33 <= work.height;
      for (let i = k - 1; i >= 0; i--) {
        const a = tokens[i];
        const b = tokens[i + 1];
        if (small(a, 6)) add(`FR${a?.digits}${work.digits}`);
        if (i + 1 < k && small(a, 3) && small(b, 3)) add(`FR${a?.digits}${b?.digits}${work.digits}`);
      }
    }
  }

  const workNumbers = tokens
    .filter(isWorkNumber)
    .toSorted((a, b) => b.height - a.height)
    .map((t) => t.digits ?? '');

  return [...new Set([...nationals, ...workNumbers])];
}

/** National IDs start with the country letters; work numbers are digits only. */
export const isNationalId = (n: string) => /^[A-Z]/.test(n);

/**
 * Puts together the candidates of several readings (each a list from `tagNumbersFromWords`):
 * national IDs first, then work numbers, each by how many readings found them. OCR misreads
 * differ from one reading to the next, while the real number comes back again and again.
 */
export function rankCandidates(lists: readonly (readonly string[])[]): string[] {
  const votes = new Map<string, number>();
  for (const list of lists) for (const n of new Set(list)) votes.set(n, (votes.get(n) ?? 0) + 1);
  return [...votes.keys()].toSorted((a, b) => Number(isNationalId(b)) - Number(isNationalId(a)) || (votes.get(b) ?? 0) - (votes.get(a) ?? 0));
}
