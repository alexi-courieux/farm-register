// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { binarize, removeBlobs, skewAngle, type Pixels } from './binarize';

/** A grey image; `paint(x, y)` gives the grey level of a pixel. */
function image(width: number, height: number, paint: (x: number, y: number) => number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = paint(x, y);
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}
const blackWhere = (inside: (x: number, y: number) => boolean) => image(100, 100, (x, y) => (inside(x, y) ? 0 : 255));
const ink = (img: Pixels, x: number, y: number) => img.data[(y * img.width + x) * 4] === 0;

describe('binarize', () => {
  it('keeps dark print on a light tag as ink, and the tag as paper', () => {
    const img = image(80, 40, (x, y) => (x >= 30 && x < 34 && y >= 10 && y < 30 ? 20 : 220));
    binarize(img);
    expect(ink(img, 31, 20)).toBe(true);
    expect(ink(img, 10, 20)).toBe(false);
  });

  it('copes with a shadow: print in the dark half is still found, the shaded tag is not ink', () => {
    // Left half in shadow (tag 110, print 10), right half in light (tag 230, print 60).
    const img = image(160, 40, (x, y) => {
      const print = (x >= 30 && x < 34) || (x >= 120 && x < 124);
      if (x < 80) return print && y > 10 && y < 30 ? 10 : 110;
      return print && y > 10 && y < 30 ? 60 : 230;
    });
    binarize(img);
    expect(ink(img, 31, 20)).toBe(true);
    expect(ink(img, 121, 20)).toBe(true);
    expect(ink(img, 15, 20)).toBe(false);
    expect(ink(img, 140, 20)).toBe(false);
  });

  it('turns a large evenly dark area white: it is not darker than its surroundings', () => {
    const img = image(80, 40, () => 30);
    binarize(img);
    expect(ink(img, 40, 20)).toBe(false);
  });
});

describe('removeBlobs', () => {
  it('keeps character-sized shapes', () => {
    const img = blackWhere((x, y) => x >= 40 && x < 50 && y >= 40 && y < 60);
    removeBlobs(img);
    expect(ink(img, 45, 50)).toBe(true);
  });

  it('removes shapes too wide or too tall to be a character (tag edges, shadows)', () => {
    const img = blackWhere((x, y) => (y === 10 && x >= 5 && x < 95) || (x === 90 && y >= 5 && y < 95));
    removeBlobs(img);
    expect(ink(img, 50, 10)).toBe(false);
    expect(ink(img, 90, 50)).toBe(false);
  });

  it('removes specks', () => {
    const img = blackWhere((x, y) => x >= 20 && x < 22 && y >= 20 && y < 22);
    removeBlobs(img);
    expect(ink(img, 20, 20)).toBe(false);
  });
});

/** Three rows of "print" (dashes), turned clockwise by `deg` around the centre. */
function tilted(deg: number): Pixels {
  const a = (deg * Math.PI) / 180;
  return blackWhere((x, y) => {
    // Undo the rotation to find where this pixel was on the level page.
    const dx = x - 50;
    const dy = y - 50;
    const lx = dx * Math.cos(a) + dy * Math.sin(a);
    const ly = -dx * Math.sin(a) + dy * Math.cos(a);
    return Math.abs(lx) < 35 && [-20, 0, 20].some((r) => Math.abs(ly - r) < 3) && Math.floor((lx + 35) / 7) % 2 === 0;
  });
}

describe('skewAngle', () => {
  it('finds how much the print is turned, either way, within a degree (Tesseract copes with that)', () => {
    expect(Math.abs(skewAngle(tilted(7)) - 7)).toBeLessThanOrEqual(1);
    expect(Math.abs(skewAngle(tilted(-5)) + 5)).toBeLessThanOrEqual(1);
  });

  it('says level for level print, and for an empty image', () => {
    expect(skewAngle(tilted(0))).toBe(0);
    expect(skewAngle(blackWhere(() => false))).toBe(0);
  });
});
