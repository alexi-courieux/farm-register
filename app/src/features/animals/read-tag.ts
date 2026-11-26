// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Reads the printed numbers on a photo of an ear tag, on the device (Tesseract in a web worker,
 * see ADR 0008). Nothing is sent anywhere: the worker, the WebAssembly core and the English
 * data ship with the app under `ocr/` (vite.config.ts). Tesseract is loaded on first use only,
 * and stopped after a minute without use to give its memory back.
 */
import type { IdentifierFormat } from '@farm-register/module-sdk';
import type { Worker } from 'tesseract.js';
import { binarize, removeBlobs, skewAngle } from './binarize';
import { tagNumbersFromWords, tagWords, type OcrWord } from './tag-text';

/**
 * Long sides of the images given to OCR. Tesseract reads text a few dozen pixels high best: the
 * small "FR 123456" line reads well large, the big work number often only when scaled down.
 */
const SIDES = [1600, 800];

/** National IDs start with the country letters; work numbers are digits only. */
const isNationalId = (n: string) => /^[A-Z]/.test(n);
const IDLE_MS = 60_000;

let worker: Promise<Worker> | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;

function asset(path: string): string {
  return new URL(path, document.baseURI).href;
}

async function getWorker(): Promise<Worker> {
  worker ??= (async () => {
    const { createWorker, OEM, PSM } = await import('tesseract.js');
    const w = await createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: asset('ocr/worker.min.js'),
      corePath: asset('ocr/tesseract-core-simd-lstm.wasm.js'),
      langPath: asset('ocr'),
      gzip: false,
      // The data is already on the device: don't keep a second copy in IndexedDB.
      cacheMethod: 'none',
    }, { load_system_dawg: '0', load_freq_dawg: '0' });
    await w.setParameters({ tessedit_char_whitelist: 'FR0123456789 ', tessedit_pageseg_mode: PSM.AUTO });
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

/**
 * The photo, scaled down, turned by `quarterTurns` × 90°, blurred a little (specks, JPEG noise)
 * and made black and white with a local threshold (Tesseract's global one fails on yellow tags),
 * without the shapes too big or too small to be characters (they hide the text lines from Tesseract),
 * then levelled when the tag was held at an angle (tilted digits are misread).
 */
async function prepare(photo: Blob, quarterTurns: number, maxSide: number): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(photo, { imageOrientation: 'from-image' });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const sideways = quarterTurns % 2 === 1;
  const canvas = document.createElement('canvas');
  canvas.width = sideways ? h : w;
  canvas.height = sideways ? w : h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No 2D canvas');
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((quarterTurns * Math.PI) / 2);
  ctx.filter = 'blur(1px)';
  ctx.drawImage(bitmap, -w / 2, -h / 2, w, h);
  bitmap.close();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  binarize(pixels);
  removeBlobs(pixels);
  ctx.putImageData(pixels, 0, 0);
  const skew = skewAngle(pixels);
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
 * Numbers read on the tag, most likely first (see `tagNumbersFromWords`). Reads the photo at two
 * sizes, as taken and turned a quarter each way (a tag held sideways), and stops as soon as a
 * full national ID is read. Otherwise the words of all passes are put together: one pass often
 * reads the small "FR 123456" line and another the big number. Empty if nothing was read. Each
 * pass takes about 0.1–0.3 s on a recent phone.
 * Each step is timed (`ocr:*` User Timing entries; the words read are in `ocr:recognize`'s
 * detail, never logged), for checking speed and misses on a phone.
 */
export async function readTagNumbers(photo: Blob, formats: readonly IdentifierFormat[]): Promise<string[]> {
  clearTimeout(idle);
  try {
    let start = performance.now();
    const w = await getWorker();
    performance.measure('ocr:load', { start });
    const all: OcrWord[] = [];
    for (const turns of [0, 1, 3]) {
      // Word heights as a share of the image (per mille), so passes at both sizes compare.
      const words: OcrWord[] = [];
      for (const side of SIDES) {
        start = performance.now();
        const image = await prepare(photo, turns, side);
        performance.measure('ocr:prepare', { start, detail: { turns, width: image.width, height: image.height } });
        start = performance.now();
        const { data } = await w.recognize(image, {}, { blocks: true });
        const read: OcrWord[] = (data.blocks ?? []).flatMap((b) =>
          b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words.map((x) => ({ text: x.text, height: ((x.bbox.y1 - x.bbox.y0) * 1000) / image.height, confidence: x.confidence })))),
        );
        performance.measure('ocr:recognize', { start, detail: { turns, side, words: read } });
        words.push(...tagWords(read, 1000));
      }
      const found = tagNumbersFromWords(words, formats);
      if (found.some(isNationalId)) return found;
      all.push(...words);
    }
    return tagNumbersFromWords(all, formats);
  } finally {
    stopWhenIdle();
  }
}
