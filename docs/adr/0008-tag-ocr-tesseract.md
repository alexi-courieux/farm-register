# 0008. Read printed ear tags on the device with Tesseract

- Status: Accepted
- Date: 2026-11-26

## Context
Farmers without an RFID reader find an animal by its printed tag. Phase 4 planned camera OCR of tag numbers. It must work offline (invariant 3), keep the farm's photos on the phone, and use only OSI-approved, AGPL-compatible dependencies (invariant 6), so self-hosted and store builds are the same. Google ML Kit, the usual choice on Android, is closed source and needs Google Play services.

## Decision
Use **Tesseract** through `tesseract.js` 7.0.0 (Apache-2.0), its WebAssembly core `tesseract.js-core` 7.0.0 (Apache-2.0) and the English LSTM data from `@tesseract.js-data/eng` 1.0.0 (MIT packaging; the `tessdata_best` int model is Apache-2.0). It runs in a web worker in the app, on the web and in the Android/iOS WebView alike.

- **Shipped with the app, never fetched from a CDN:** a Vite plugin (`app/vite.config.ts`) serves and emits `ocr/worker.min.js`, one core (`tesseract-core-simd-lstm.wasm.js`, wasm inlined) and `ocr/eng.traineddata` (stored uncompressed, since a static server may label a `.gz` as gzip-encoded). Loaded on first use only, and stopped after a minute idle. The PWA caches `ocr/` on first use, not in the precache (7 MB most web visitors never need).
- **Pipeline** (`app/src/features/animals/read-tag.ts`): scale to 1600 px, blur 1 px, adaptive threshold (`binarize.ts`, Bradley and Roth), remove shapes too big or too small to be characters (tag edges, shadows, specks), Tesseract in automatic page mode with only `F`, `R`, digits and space allowed and no dictionaries; if nothing is found, try the photo turned a quarter each way. Tesseract's own global threshold failed on yellow tags on a darker background, and the tag's dark edge hid the text lines from its layout analysis.
- **Parsing** (`tag-text.ts`): national IDs (FR + digits joined across lines, checked against the modules' identifier formats), then 4–5-digit numbers, tallest first (work numbers). The candidate matching an animal comes first.
- **Safety:** the number read only **fills the search field**. It never picks or opens an animal by itself: a misread digit must not silently record an event on the wrong animal.

## Options considered
- **Google ML Kit text recognition:** more accurate and smaller, but closed source, needs Play services (no de-Googled phones or F-Droid), and breaks the "OSI-approved only" rule. Not for now; it would need its own ADR and a separate store-only build.
- **No OCR (typing and keyboard-mode readers only):** stays an option if the field test shows OCR isn't used.
- **Tesseract native (Android tess-two and the like):** a native plugin per platform for the same engine; the WebAssembly build covers web, Android and iOS with one code path.

## Consequences
- The APK grows from 8.7 to 10.1 MB (the 7 MB of OCR files compress well in the APK). The app's start is unchanged: OCR loads on first use.
- The single SIMD core needs WebAssembly SIMD (Chrome / Android WebView 91+, Safari 16.4+). On older WebViews, reading a tag fails with a message; typing still works.
- **Accuracy on real tags is not measured yet**, only on drawn tags (tilted, shaded, dark background) in the e2e test `app/e2e/phase4-read-tag.spec.ts`. The field test must try real tags (dirty, curved, in a barn) and their timing on mid-range phones.
- Only Latin digits and `FR` are read. Another country's tags need its prefix added to the allowed characters (from its module's identifier formats).
