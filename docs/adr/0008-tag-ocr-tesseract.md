# 0008. Read printed ear tags on the device with Tesseract

- Status: Withdrawn (2026-11-26, see the end)
- Date: 2026-11-26

## Context
Farmers without an RFID reader find an animal by its printed tag. Phase 4 planned camera OCR of tag numbers. It must work offline (invariant 3), keep the farm's photos on the phone, and use only OSI-approved, AGPL-compatible dependencies (invariant 6), so self-hosted and store builds are the same. Google ML Kit, the usual choice on Android, is closed source and needs Google Play services.

## Decision
Use **Tesseract** through `tesseract.js` 7.0.0 (Apache-2.0), its WebAssembly core `tesseract.js-core` 7.0.0 (Apache-2.0) and the English LSTM data from `@tesseract.js-data/eng` 1.0.0 (MIT packaging; the `tessdata_best` int model is Apache-2.0). It runs in a web worker in the app, on the web and in the Android/iOS WebView alike.

- **Shipped with the app, never fetched from a CDN:** a Vite plugin (`app/vite.config.ts`) serves and emits `ocr/worker.min.js`, one core (`tesseract-core-simd-lstm.wasm.js`, wasm inlined) and `ocr/eng.traineddata` (stored uncompressed, since a static server may label a `.gz` as gzip-encoded). Loaded on first use only, and stopped after a minute idle. The PWA caches `ocr/` on first use, not in the precache (7 MB most web visitors never need).
- **Live scan first** (`TagScanner.tsx`): the camera (`getUserMedia`) shows a square frame; only what is inside it is read, frame after frame (three sizes, two page modes), and the readings add up. The scan ends when one national ID was read in 3 frames with no rival in half as many, or after 20 s with the best guess. A lamp button when the camera has a torch. A photo is the fallback (no camera access, or "Take a photo instead").
- **Pipeline** (`app/src/features/animals/read-tag.ts`, `binarize.ts`): blur 1 px, adaptive threshold (Bradley and Roth) at two ink levels (0.15 and 0.08: worn print only reads at the lower one, which also lets grime in; a photo uses both, the live scan alternates per frame), remove shapes too big or too small to be characters (tag edges, shadows, specks), level the image (projection-profile skew, ±30°: tags hang at all angles), then Tesseract (given a PGM: a canvas makes tesseract.js call `toBlob`, which Chrome runs in idle time, and with the camera video playing each read waited about 4 s) with only `F`, `R`, digits and space allowed and no dictionaries, in automatic layout and in sparse-text mode. A photo is read at five sizes (1600 to 400 px, skipping sizes a small image can't be enlarged to: the small "FR 123456" line reads best large, the big work number small), as taken and turned a quarter each way. Every reading proposes numbers, ranked by how many readings agree (`rankCandidates`): misreads change from one size, mode or frame to the next, the real number comes back. What went wrong without each step, on drawn tags: Tesseract's global threshold lost dark print on yellow; the tag's dark edge hid the text lines from its layout analysis; a 7° tilt turned a "1" into a "4"; 200 px digits were misread at full size.
- **Parsing** (`tag-text.ts`): words Tesseract is unsure of (< 50) or too small (< 2 % of the image) are dropped. A national ID comes from a printed "FR" and up to three digit groups after it (the first one small print), or, within one reading, a small 6-digit marking code (one group or "999 999") over a work number at least a third taller: Tesseract often misses a lone "FR". Digit groups are never joined otherwise (two work numbers side by side looked like a cattle number). IDs must match a format of a species the farm keeps. The candidate matching an animal comes first.
- **Safety:** the number read only **fills the search field**. It never picks or opens an animal by itself: a misread digit must not silently record an event on the wrong animal.

## Options considered
- **Google ML Kit text recognition:** more accurate and smaller, but closed source, needs Play services (no de-Googled phones or F-Droid), and breaks the "OSI-approved only" rule. Not for now; it would need its own ADR and a separate store-only build.
- **No OCR (typing and keyboard-mode readers only):** stays an option if the field test shows OCR isn't used.
- **Tesseract native (Android tess-two and the like):** a native plugin per platform for the same engine; the WebAssembly build covers web, Android and iOS with one code path.

## Consequences
- The APK grows from 8.7 to 10.1 MB (the 7 MB of OCR files compress well in the APK). The app's start is unchanged: OCR loads on first use (0.2 s on a Galaxy S24+), then each pass takes 0.05–0.4 s; a close-up, tilted, shaded drawn tag read right in about 1 s.
- The single SIMD core needs WebAssembly SIMD (Chrome / Android WebView 91+, Safari 16.4+). On older WebViews, reading a tag fails with a message; typing still works.
- **Accuracy on real tags is barely measured:** three photos of French goat tags: the photo path ranks the right ID first on a three-tag picture ("FR / 999 999 / 12361") and on a small, worn, 17°-tilted tag ("FR / 655 191 / 12007"), but second on a close-up of one tag (a 9 read as 7 wins one vote), which is why the live scan collects many frames. The e2e test `app/e2e/phase4-read-tag.spec.ts` scans a drawn tag through a fake camera and reads a tilted close-up photo. The field test must try real tags (dirty, curved, in a barn) and their timing on mid-range phones.
- Only Latin digits and `FR` are read. Another country's tags need its prefix added to the allowed characters (from its module's identifier formats).

## Withdrawn (2026-11-26)
Built (commits `5fcb2d7` to `102259d` on `mvp`), tried on a Galaxy S24+ with real tags, then **removed from the app**: it was not reliable enough on simple cases. On three real photos, a clean close-up of one tag still ranked a misread first, and every fix for one tag (thresholds, sizes, levelling) made another read worse. The live scan worked technically but could not make up for single-frame misreads. A wrong number that looks right is worse than no number, so finding an animal stays typing and stick readers. The code is in Git history if this comes back.

What was learned, for a next attempt:
- Tesseract is a document reader: it reads the big, thick work number poorly at full size, misses a lone "FR", and needs heavy preprocessing (adaptive threshold, removing the tag's edges, levelling) before it reads anything on a yellow tag.
- tesseract.js encodes a canvas with `toBlob`, which Chrome runs in idle time: with camera video playing, each read waited about 4 s. Give it raw pixels (a PGM).
- A next attempt would need an engine trained for scene text or digits (an OSI-licensed model, or a store-only ML Kit build with its own ADR), and a set of real tag photos to measure against before building UI.
