# 0007. Native apps keep the web storage for v0.1.0

- Status: Accepted
- Date: 2026-11-25

## Context
Phase 4 wraps the web app in Capacitor for Android and iOS. The roadmap planned to swap sql.js (SQLite in WebAssembly, the file saved to IndexedDB) for the native `@capacitor-community/sqlite` plugin on phones. But the app's storage interface (`app/src/data/sql.ts`, `SqlDriver`) is **synchronous**: `FarmStore` validates, inserts and re-projects inside one synchronous transaction. The native plugin is **asynchronous** (every call crosses the JavaScript–native bridge), so it can't sit behind the same interface without rewriting the store around async transactions.

## Decision
1. For v0.1.0, the Android and iOS apps run **the same storage as the web app**: sql.js in the WebView, with the database file saved to the WebView's IndexedDB. In an installed app this storage belongs to the app and is not cleared by the browser's eviction rules.
2. The native SQLite plugin is postponed until a measured need: a slow start on a large herd (the projection is rebuilt in memory at start), the database file outgrowing what we save on each write, or storage being cleared in the field test. If it comes, `SqlDriver` becomes asynchronous first, in its own change, with the same tests.
3. Backups (Settings › Backup) are the safety net in the meantime: the whole log and its attachments in one file, restorable on any device.

## Options considered
- **Native SQLite now:** turns every write path into async code and adds a native dependency before the field test has shown it's needed.
- **Capacitor Preferences / Filesystem for the database file:** same synchronous-write problem for little gain over IndexedDB.

## Consequences
- One storage code path for web, Android and iOS, already covered by the unit and e2e tests.
- The whole database file is written on each save. Fine for a few thousand events; to measure in the Phase 4 field test (start-up time and save time on a 200-animal herd with a year of records).
- iOS WebKit has had storage limits and eviction in Safari, but not for data of an installed app. To check on a real iPhone before release.

## Measurements (2026-11-26)
`pnpm android:bench` (`app/e2e-android/bench.mjs`) restores a generated year on a goat farm (`herd.ts`: mating, scans, kidding, tags, sales, weighings, vaccinations, treatments, deaths) and times the debug build on a Galaxy S24+ (Android, Wi-Fi debugging). Medians; "store" is the `farm:*` User Timing marks in `FarmStore`.

| Herd | Events | Cold start: tap to farm screen | of which store (open, load, project) | Save: tap to animal shown | of which validate, persist, project |
|---|---|---|---|---|---|
| 200 does (545 animals over the year) | 2,590 | 1.04 s | 26 + 51 + 27 ms | 276 ms | 7 + 17 + 15 ms |
| 1,000 does (2,667 animals) | 12,244 | 1.34 s | 28 + 174 + 170 ms | 449 ms | 7 + 46 + 116 ms |

The database file (2.3 MiB of WebView storage at 200 does, 3.4 MiB at 1,000) is not the bottleneck: writing it on each save takes 17–46 ms. **No measured need for native SQLite**: the decision stands. What grows first is the full re-projection after each save (linear in the log); if a herd gets there, projecting only the subjects of the new events is the change to make, not the storage. The field test still has to confirm this on mid-range phones, which are slower than the S24+.
