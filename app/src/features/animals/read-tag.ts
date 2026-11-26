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
import { binarize, removeBlobs } from './binarize';
import { tagNumbersFromWords, tagWords, type OcrWord } from './tag-text';

/** Long side of the image given to OCR: enough for a tag filling part of the photo, and fast. */
const MAX_SIDE = 1600;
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
 * without the shapes too big or too small to be characters (they hide the text lines from Tesseract).
 */
async function prepare(photo: Blob, quarterTurns: number): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(photo, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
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
  return canvas;
}

/**
 * Numbers read on the tag, most likely first (see `tagNumbersFromText`). Tries the photo as
 * taken, then turned a quarter each way (a tag held sideways). Empty if nothing was read.
 */
export async function readTagNumbers(photo: Blob, formats: readonly IdentifierFormat[]): Promise<string[]> {
  clearTimeout(idle);
  try {
    const w = await getWorker();
    for (const turns of [0, 1, 3]) {
      const image = await prepare(photo, turns);
      const { data } = await w.recognize(image, {}, { blocks: true });
      const words: OcrWord[] = (data.blocks ?? []).flatMap((b) =>
        b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words.map((x) => ({ text: x.text, height: x.bbox.y1 - x.bbox.y0, confidence: x.confidence })))),
      );
      const found = tagNumbersFromWords(tagWords(words, image.height), formats);
      if (found.length) return found;
    }
    return [];
  } finally {
    stopWhenIdle();
  }
}
