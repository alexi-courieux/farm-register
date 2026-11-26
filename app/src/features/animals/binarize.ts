// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Black and white for OCR, with an adaptive threshold (Bradley and Roth, "Adaptive thresholding
 * using the integral image", 2007): a pixel is ink when it is clearly darker than the mean of the
 * square around it. Tesseract's own global threshold loses dark print on a yellow tag in front
 * of a darker background; a local one also copes with shadows and uneven barn light. Large dark
 * areas (background, a hand) are not darker than their surroundings, so they turn white.
 */
export interface Pixels {
  /** RGBA, 4 bytes per pixel (ImageData). Changed in place. */
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * @param window side of the square, as a share of the image width (1/8 by default)
 * @param darker how much darker than the local mean a pixel must be to count as ink (15 %)
 */
export function binarize(image: Pixels, window = 1 / 8, darker = 0.15): void {
  const { data, width, height } = image;
  const grey = new Float64Array(width * height);
  for (let i = 0; i < grey.length; i++) grey[i] = 0.299 * (data[i * 4] ?? 0) + 0.587 * (data[i * 4 + 1] ?? 0) + 0.114 * (data[i * 4 + 2] ?? 0);

  // Integral image, one row and column larger: sum[y][x] = sum of grey above and left of (x, y).
  const w1 = width + 1;
  const sum = new Float64Array(w1 * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += grey[y * width + x] ?? 0;
      sum[(y + 1) * w1 + x + 1] = (sum[y * w1 + x + 1] ?? 0) + row;
    }
  }

  const half = Math.max(1, Math.floor((width * window) / 2));
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - half);
    const y1 = Math.min(height, y + half + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - half);
      const x1 = Math.min(width, x + half + 1);
      const area = (x1 - x0) * (y1 - y0);
      const total = (sum[y1 * w1 + x1] ?? 0) - (sum[y0 * w1 + x1] ?? 0) - (sum[y1 * w1 + x0] ?? 0) + (sum[y0 * w1 + x0] ?? 0);
      const i = y * width + x;
      const v = (grey[i] ?? 0) * area < total * (1 - darker) ? 0 : 255;
      data[i * 4] = v;
      data[i * 4 + 1] = v;
      data[i * 4 + 2] = v;
      data[i * 4 + 3] = 255;
    }
  }
}

/**
 * Removes black shapes that can't be printed characters: bigger than `maxWidth` × `maxHeight`
 * of the image (tag edges, shadows, a hand, the background's darkest parts) or smaller than
 * `minPixels` (specks). Tesseract's layout analysis misses the text lines when such shapes
 * surround them. Expects the output of `binarize` (black = ink). Changed in place.
 */
export function removeBlobs(image: Pixels, maxWidth = 0.25, maxHeight = 0.7, minPixels = 12): void {
  const { data, width, height } = image;
  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  const shape: number[] = [];
  const isInk = (i: number) => data[i * 4] === 0;
  for (let start = 0; start < width * height; start++) {
    if (seen[start] || !isInk(start)) continue;
    // Flood fill one shape (8-connected), noting its box.
    let x0 = width;
    let x1 = 0;
    let y0 = height;
    let y1 = 0;
    shape.length = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop() ?? 0;
      shape.push(i);
      const x = i % width;
      const y = (i - x) / width;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const n = ny * width + nx;
          if (!seen[n] && isInk(n)) {
            seen[n] = 1;
            stack.push(n);
          }
        }
      }
    }
    if (x1 - x0 + 1 > width * maxWidth || y1 - y0 + 1 > height * maxHeight || shape.length < minPixels) {
      for (const i of shape) {
        data[i * 4] = 255;
        data[i * 4 + 1] = 255;
        data[i * 4 + 2] = 255;
      }
    }
  }
}

/**
 * The angle, in degrees, by which the text in a black and white image is turned clockwise (the
 * canvas `rotate` direction), between -`maxDegrees` and +`maxDegrees`. Found by projection
 * profile: at the right angle, the ink falls into sharp horizontal rows. Turning the image by
 * minus this angle levels it; Tesseract misreads tilted digits (a "1" read as a "4" at 7°).
 */
export function skewAngle(image: Pixels, maxDegrees = 15, step = 0.5): number {
  const { data, width, height } = image;
  // A sample of ink pixels is enough, and keeps this fast on large photos.
  const xs: number[] = [];
  const ys: number[] = [];
  const every = Math.max(1, Math.floor((width * height) / 400_000));
  for (let i = 0; i < width * height; i += every) {
    if (data[i * 4] === 0) {
      xs.push((i % width) - width / 2);
      ys.push(Math.floor(i / width) - height / 2);
    }
  }
  if (xs.length < 50) return 0;
  const diagonal = Math.ceil(Math.hypot(width, height));
  const rows = new Float64Array(diagonal + 1);
  let best = 0;
  let bestScore = -1;
  for (let deg = -maxDegrees; deg <= maxDegrees + 1e-9; deg += step) {
    const a = (deg * Math.PI) / 180;
    const sin = Math.sin(a);
    const cos = Math.cos(a);
    rows.fill(0);
    for (let k = 0; k < xs.length; k++) {
      const row = Math.round(-(xs[k] ?? 0) * sin + (ys[k] ?? 0) * cos + diagonal / 2);
      rows[row] = (rows[row] ?? 0) + 1;
    }
    let score = 0;
    for (const n of rows) score += n * n;
    // Ties (no clear rows) keep the angle closest to level.
    if (score > bestScore * 1.0001 || (score >= bestScore && Math.abs(deg) < Math.abs(best))) {
      bestScore = score;
      best = deg;
    }
  }
  return Math.round(best * 10) / 10;
}
