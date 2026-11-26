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

/**
 * Candidates, most likely first: full national IDs that match a known format (FR + digits,
 * joined across lines and spaces, in reading order), then 4- or 5-digit numbers, tallest first
 * (work numbers). `words` in reading order, already filtered (`tagWords`).
 */
export function tagNumbersFromWords(words: readonly OcrWord[], formats: readonly IdentifierFormat[]): string[] {
  const tokens = words
    .map((w) => w.text)
    .join(' ')
    .toUpperCase()
    .replaceAll(/[^A-Z0-9|]+/g, ' ')
    .split(' ')
    // Passes at several sizes repeat what they read: "10123 10123" is one number, not two parts.
    .filter((t, i, all) => t && t !== all[i - 1]);
  const nationals: string[] = [];
  const add = (id: string) => {
    if (!nationals.includes(id) && matchFormat(id, formats)) nationals.push(id);
  };

  // When OCR read an "FR", numbers start there; otherwise (the "FR" missed) at any digit group.
  const sawFr = tokens.some((t) => t.startsWith('FR'));
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] ?? '';
    if (sawFr && !token.startsWith('FR')) continue;
    // "FR123456" or "FR 123456 12345": join the next digit groups, across spaces and lines.
    const start = token.startsWith('FR') ? token.slice(2) : token;
    let digits = start === '' ? '' : digitsOf(start);
    if (digits === undefined) continue;
    for (let j = i + 1; j <= tokens.length && digits.length <= 13; j++) {
      if (digits.length >= 10) add(`FR${digits}`);
      const next = digitsOf(tokens[j] ?? '');
      if (next === undefined) break;
      digits += next;
    }
  }

  const workNumbers = words
    .map((w) => ({ digits: digitsOf(w.text.toUpperCase().trim()), height: w.height }))
    .filter((w): w is { digits: string; height: number } => !!w.digits && w.digits.length >= 4 && w.digits.length <= 5)
    .toSorted((a, b) => b.height - a.height)
    .map((w) => w.digits);

  return [...new Set([...nationals, ...workNumbers])];
}
