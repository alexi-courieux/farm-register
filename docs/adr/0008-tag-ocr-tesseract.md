# 0008. Read printed ear tags on the device with Tesseract

- Status: Accepted
- Date: 2026-11-26

## Context
Farmers without an RFID reader find an animal by its printed tag. Phase 4 planned camera OCR of tag numbers. It must work offline (invariant 3), keep the farm's photos on the phone, and use only OSI-approved, AGPL-compatible dependencies (invariant 6), so self-hosted and store builds are the same. Google ML Kit, the usual choice on Android, is closed source and needs Google Play services.

## Decision
Use **Tesseract** through `tesseract.js` 7.0.0 (Apache-2.0), its WebAssembly core `tesseract.js-core` 7.0.0 (Apache-2.0) and the English LSTM data from `@tesseract.js-data/eng` 1.0.0 (MIT packaging; the `tessdata_best` int model is Apache-2.0). It runs in a web worker in the app, on the web and in the Android/iOS WebView alike.

- **Shipped with the app, never fetched from a CDN:** a Vite plugin (`app/vite.config.ts`) serves and emits `ocr/worker.min.js`, one core (`tesseract-core-simd-lstm.wasm.js`, wasm inlined) and `ocr/eng.traineddata` (stored uncompressed, since a static server may label a `.gz` as gzip-encoded). Loaded on first use only, and stopped after a minute idle. The PWA caches `ocr/` on first use, not in the precache (7 MB most web visitors never need).
- **Pipeline** (`app/src/features/animals/read-tag.ts`, `binarize.ts`): blur 1 px, adaptive threshold (Bradley and Roth), remove shapes too big or too small to be characters (tag edges, shadows, specks), level the image (projection-profile skew, ±15°), then Tesseract in automatic page mode with only `F`, `R`, digits and space allowed and no dictionaries. Each photo is read at two sizes (1600 and 800 px: the small "FR 123456" line reads best large, the big work number small), as taken and turned a quarter each way; it stops at the first full national ID, otherwise the words of all passes are combined. What went wrong without each step, on drawn tags: Tesseract's global threshold lost dark print on yellow; the tag's dark edge hid the text lines from its layout analysis; a 7° tilt turned a "1" into a "4"; 200 px digits were misread at full size.
- **Parsing** (`tag-text.ts`): words Tesseract is unsure of (< 50) or too small (< 2 % of the image) are dropped; national IDs (FR + digits joined across lines, checked against the modules' identifier formats), then 4–5-digit numbers, tallest first (work numbers). The candidate matching an animal comes first.
- **Safety:** the number read only **fills the search field**. It never picks or opens an animal by itself: a misread digit must not silently record an event on the wrong animal.

## Options considered
- **Google ML Kit text recognition:** more accurate and smaller, but closed source, needs Play services (no de-Googled phones or F-Droid), and breaks the "OSI-approved only" rule. Not for now; it would need its own ADR and a separate store-only build.
- **No OCR (typing and keyboard-mode readers only):** stays an option if the field test shows OCR isn't used.
- **Tesseract native (Android tess-two and the like):** a native plugin per platform for the same engine; the WebAssembly build covers web, Android and iOS with one code path.

## Consequences
- The APK grows from 8.7 to 10.1 MB (the 7 MB of OCR files compress well in the APK). The app's start is unchanged: OCR loads on first use (0.2 s on a Galaxy S24+), then each pass takes 0.05–0.4 s; a close-up, tilted, shaded drawn tag read right in about 1 s.
- The single SIMD core needs WebAssembly SIMD (Chrome / Android WebView 91+, Safari 16.4+). On older WebViews, reading a tag fails with a message; typing still works.
- **Accuracy on real tags is not measured yet**, only on drawn tags (tilted, shaded, dark background) in the e2e test `app/e2e/phase4-read-tag.spec.ts`. The field test must try real tags (dirty, curved, in a barn) and their timing on mid-range phones.
- Only Latin digits and `FR` are read. Another country's tags need its prefix added to the allowed characters (from its module's identifier formats).
