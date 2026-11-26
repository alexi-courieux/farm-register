// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Reads the printed numbers on a photo of an ear tag, on the device (Tesseract in a web worker,
 * see ADR 0008). Nothing is sent anywhere: the worker, the WebAssembly core and the English
 * data ship with the app under `ocr/` (vite.config.ts). Tesseract is loaded on first use only,
 * and stopped after a minute without use to give its memory back.
 */
import type { IdentifierFormat } from '@farm-register/module-sdk';
import type { PSM, Worker } from 'tesseract.js';
import { binarize, removeBlobs, skewAngle } from './binarize';
import { isNationalId, rankCandidates, tagNumbersFromWords, tagWords, type OcrWord } from './tag-text';

/**
 * Long sides of the images given to OCR. Tesseract reads text a few dozen pixels high best: the
 * small "FR 123456" line reads well large, the big work number often only when scaled down; and
 * misreads change from one size to the next, so several sizes outvote them.
 */
const SIDES = [1600, 1000, 800, 600, 400];

/**
 * Tesseract page modes tried on each image: automatic layout, then sparse text (with orientation
 * detection requested; its data isn't shipped, Tesseract goes on without it). On real tags,
 * sparse text read the small marking code that automatic layout skipped next to big digits.
 */
const MODES = ['3', '12'] as const;

/**
 * How much darker than its surroundings a pixel must be to count as ink (`binarize`). Faint, worn
 * print needs a low value; a low value also lets shadows and grime in. Each misreads different
 * digits, so a photo is read with both and the readings vote; the live scan alternates per frame.
 */
export const INK_LEVELS = [0.15, 0.08] as const;

const IDLE_MS = 60_000;

let worker: Promise<Worker> | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;

function asset(path: string): string {
  return new URL(path, document.baseURI).href;
}

async function getWorker(): Promise<Worker> {
  worker ??= (async () => {
    const { createWorker, OEM } = await import('tesseract.js');
    const w = await createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: asset('ocr/worker.min.js'),
      corePath: asset('ocr/tesseract-core-simd-lstm.wasm.js'),
      langPath: asset('ocr'),
      gzip: false,
      // The data is already on the device: don't keep a second copy in IndexedDB.
      cacheMethod: 'none',
    }, { load_system_dawg: '0', load_freq_dawg: '0' });
    await w.setParameters({ tessedit_char_whitelist: 'FR0123456789 ' });
    return w;
  })();
  worker.catch(() => {
    worker = undefined;
  });
  return worker;
}

function stopWhenIdle() {
  clearTimeout(idle);
  idle = setTimeout(() => {
    const w = worker;
    worker = undefined;
    void w?.then((x) => x.terminate());
  }, IDLE_MS);
}

/** An image to read: a decoded photo, or a camera frame drawn on a canvas. */
export type TagImage = ImageBitmap | HTMLCanvasElement;

/**
 * The black and white image as a grey-level PGM file, for Tesseract. Given a canvas, tesseract.js
 * encodes it with `toBlob`, which Chrome runs in idle time: with the camera video playing there
 * is none, and each frame waited about 4 s on a phone (Galaxy S24+). A PGM is just the pixels.
 */
function toPgm(canvas: HTMLCanvasElement): Blob {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No 2D canvas');
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const header = new TextEncoder().encode(`P5\n${width} ${height}\n255\n`);
  const bytes = new Uint8Array(header.length + width * height);
  bytes.set(header);
  for (let i = 0; i < width * height; i++) bytes[header.length + i] = data[i * 4] ?? 255;
  return new Blob([bytes], { type: 'image/x-portable-graymap' });
}

/**
 * The image, scaled to `maxSide`, turned by `quarterTurns` × 90°, blurred a little (specks, JPEG
 * noise) and made black and white with a local threshold (Tesseract's global one fails on yellow
 * tags), without the shapes too big or too small to be characters (they hide the text lines from
 * Tesseract), then levelled when the tag was held at an angle (tilted digits are misread).
 */
/** Small images (a picture sent by message, a crop) are enlarged too: up to 4 times. */
const scaleFor = (source: TagImage, maxSide: number) => Math.min(4, maxSide / Math.max(source.width, source.height));

function prepare(source: TagImage, quarterTurns: number, maxSide: number, ink: number): HTMLCanvasElement {
  const scale = scaleFor(source, maxSide);
  const w = Math.round(source.width * scale);
  const h = Math.round(source.height * scale);
  const sideways = quarterTurns % 2 === 1;
  const canvas = document.createElement('canvas');
  canvas.width = sideways ? h : w;
  canvas.height = sideways ? w : h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No 2D canvas');
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((quarterTurns * Math.PI) / 2);
  ctx.filter = 'blur(1px)';
  ctx.drawImage(source, -w / 2, -h / 2, w, h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  binarize(pixels, undefined, ink);
  removeBlobs(pixels);
  ctx.putImageData(pixels, 0, 0);
  // Tags hang from the ear at all angles.
  const skew = skewAngle(pixels, 30);
  if (Math.abs(skew) < 1) return canvas;
  const level = document.createElement('canvas');
  level.width = canvas.width;
  level.height = canvas.height;
  const lctx = level.getContext('2d');
  if (!lctx) return canvas;
  lctx.fillStyle = '#fff';
  lctx.fillRect(0, 0, level.width, level.height);
  lctx.translate(level.width / 2, level.height / 2);
  lctx.rotate((-skew * Math.PI) / 180);
  lctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return level;
}

/**
 * Reads one image held `quarterTurns` × 90° from upright, at each size, ink level and page mode
 * (sizes the image can't be enlarged to are skipped: they'd only repeat a reading). Returns the
 * numbers each reading proposes (`tagNumbersFromWords`), plus one list from all of them together,
 * for `rankCandidates`; and the words kept, for putting several turns together. Each step is
 * timed (`ocr:*` User Timing entries; the words read are in `ocr:recognize`'s detail, never
 * logged), for checking speed and misses on a phone.
 */
export async function readTagImage(
  source: TagImage,
  formats: readonly IdentifierFormat[],
  { quarterTurns = 0, sides = SIDES, inks = INK_LEVELS }: { quarterTurns?: number; sides?: readonly number[]; inks?: readonly number[] } = {},
): Promise<{ readings: string[][]; words: OcrWord[] }> {
  clearTimeout(idle);
  try {
    let start = performance.now();
    const w = await getWorker();
    performance.measure('ocr:load', { start });
    const readings: string[][] = [];
    // Word heights as a share of the image (per mille), so readings at all sizes compare.
    const words: OcrWord[] = [];
    const scales = new Set<number>();
    for (const side of sides) {
      const scale = scaleFor(source, side);
      if (scales.has(scale)) continue;
      scales.add(scale);
      for (const ink of inks) {
        start = performance.now();
        const image = prepare(source, quarterTurns, side, ink);
        const pgm = toPgm(image);
        performance.measure('ocr:prepare', { start, detail: { turns: quarterTurns, ink, width: image.width, height: image.height } });
        for (const mode of MODES) {
          start = performance.now();
          await w.setParameters({ tessedit_pageseg_mode: mode as PSM });
          const { data } = await w.recognize(pgm, {}, { blocks: true });
          const read: OcrWord[] = (data.blocks ?? []).flatMap((b) =>
            b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words.map((x) => ({ text: x.text, height: ((x.bbox.y1 - x.bbox.y0) * 1000) / image.height, confidence: x.confidence })))),
          );
          performance.measure('ocr:recognize', { start, detail: { turns: quarterTurns, side, ink, mode, words: read } });
          const kept = tagWords(read, 1000);
          readings.push(tagNumbersFromWords(kept, formats));
          words.push(...kept);
        }
      }
    }
    readings.push(tagNumbersFromWords(words, formats));
    return { readings, words };
  } finally {
    stopWhenIdle();
  }
}

/**
 * Numbers read on a photo of a tag, most likely first. Reads it as taken, then turned a quarter
 * each way (a tag held sideways); readings are ranked by how many agree (`rankCandidates`). Stops
 * after the first turn that gives a national ID. Otherwise all turns are put together, plus IDs
 * led by a printed "FR" across turns. Empty if nothing was read.
 */
export async function readTagNumbers(photo: Blob, formats: readonly IdentifierFormat[]): Promise<string[]> {
  const bitmap = await createImageBitmap(photo, { imageOrientation: 'from-image' });
  try {
    const readings: string[][] = [];
    const all: OcrWord[] = [];
    for (const quarterTurns of [0, 1, 3]) {
      const turn = await readTagImage(bitmap, formats, { quarterTurns });
      readings.push(...turn.readings);
      if (readings.some((r) => r.some(isNationalId))) return rankCandidates(readings);
      all.push(...turn.words);
    }
    readings.push(tagNumbersFromWords(all, formats, { samePass: false }));
    return rankCandidates(readings);
  } finally {
    bitmap.close();
  }
}
