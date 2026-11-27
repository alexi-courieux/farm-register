# 0011. Background sync on Android runs the app's own sync in a hidden web view

- Status: Accepted
- Date: 2026-11-27

## Context
The app syncs while it is open (ADR 0010): at start, after recording, on return to the app and every 5 minutes. A farmer often records in a barn without signal and closes the app. Their entries then wait until the app is opened again with a connection, and the others' entries don't reach them either, even when the phone sits on home Wi-Fi all evening. Sending is what matters most (the register on the server and the other devices stays incomplete otherwise), but fetching matters too for people who use the app mostly offline.

Constraints:
- **Storage.** The databases live in the web view: sql.js, one database file per farm in IndexedDB (ADR 0007). Native code and Capacitor's background runner (a separate JavaScript engine) can't reach them.
- **One sync implementation.** The sync carries the permission and conflict rules (push order, imports, rejections, access checks). A second implementation in Kotlin or Swift would have to stay identical to it.
- **Never two copies.** Each page loads a farm's database into memory and writes the whole file back. Two pages on the same databases at once would overwrite each other's writes and could lose a recorded entry.

## Decision
A periodic Android **WorkManager** job (every 30 minutes, network required, not on low battery; Android stretches it to save battery) runs **the app's own sync for every farm on a server**: what was recorded here is sent first, then what others recorded is fetched.
- If the app is still in memory, the job asks the app's page to sync (`window.farmRegisterBackgroundSync`), and the page reports through the `BackgroundSync` plugin.
- Otherwise the job loads the app's files in a **hidden web view** from the same origin (`https://localhost/?background-sync=<run>`, served from `assets/public` by `WebViewAssetLoader`). The page sees the same IndexedDB and syncs without rendering anything (`runBackgroundPage`).
  - It reports through a message listener open to `https://localhost` only (`WebViewCompat.addWebMessageListener`). It can't navigate anywhere else, and its console stays out of the system log.
  - Without that feature, or without Web Locks (a very old system WebView), it doesn't run.
  - It stops after 2 minutes at most. Each run has an id, so a late report can't end the next run.
- **One sync per farm database at a time.** In the app's page the job syncs farms that aren't open while the app may sync, check or remove them too: `SyncEngine.exclusive` runs these one after another per farm.
- **Exclusive storage.** The app holds a Web Lock (`farm-register-storage`) for as long as it is open, and loads its farms only once it has it. The hidden page syncs only if it gets that lock at once. Opening the app stops a hidden page first. A stopped sync is safe: IndexedDB writes are atomic and a resent push is accepted as a duplicate (ADR 0009).
- **On by default.** People expect their entries to reach the others without opening the app. A switch in Settings → Sync turns it off for the phone. The setting is kept natively (SharedPreferences), because the job must read it without the web view.
- Reports and logs carry counts only (farms, synced, offline, failed), never anything from the records.
- **No Android auto-backup** (`allowBackup="false"`). The web view's storage holds the device tokens (ADR 0010: "never in backups"), and a backup restored on another phone would carry a working session. Tokens stay in IndexedDB because the hidden page has no Capacitor bridge. Moving them to the Keystore will need a native handoff to the hidden page. The app's own backup (Settings › Backup) is unchanged.
- **iOS later.** Background refresh there runs when the system decides, and never after the app is swiped away. It would reuse the same page, with `BGAppRefreshTask`.
- **New dependencies.** `androidx.work:work-runtime` (Apache-2.0) is new. `androidx.webkit` (Apache-2.0) was already pulled in by Capacitor and is now declared by the app.

## Options considered
- **Native SQLite (`@capacitor-community/sqlite`) so native code can sync:** turns every storage call asynchronous and rewrites `FarmStore` (ADR 0007), and the sync would still need a second, native implementation. Capacitor's background runner can't call other plugins, so it can't use the database either.
- **Background runner checking the server and notifying ("3 new entries"):** sends nothing and downloads nothing. Entries recorded offline stay on the phone until it is opened.
- **Foreground service syncing continuously:** a permanent notification and battery use, for data that is fine 30 minutes late.

## Consequences
- Closed-app sync on Android with no second sync implementation. The background run follows the same rules and tests as the app.
- Every page that opens the databases on Android must hold the storage lock first (`holdStorageLock`). New entry points must keep to this.
- `DebugBackgroundSyncReceiver` (debug builds only, guarded by the `DUMP` permission that only the adb shell holds) starts a run on demand. `node e2e-android/background.mjs` checks the switch, a run with the app in memory, a run with the app closed, and that the app opens afterwards.
- Each run loads the app's code in a web view: a few seconds of CPU every 30 minutes or more, only with a network and enough battery.
- **Browser tabs use the same lock** (`app/src/data/storage-lock.ts`, added the same day). A second tab doesn't wait: it says the register is open in another tab and offers "Use it here".
  - On "Use it here", the first tab is asked over a BroadcastChannel. It stops every write (`IndexedDbFileStore.freeze`), hands the lock over and says so.
  - A tab that doesn't answer within 5 s has the lock stolen, and stops as soon as it learns of it.
  - Closing the tab that has the register hands it to the waiting one.
  - Before this, two tabs could overwrite each other's saves.
- **Testing a run on demand.** `DebugBackgroundSyncReceiver` queues an *expedited* job, so it goes through JobScheduler like the periodic job. Work run only inside the app's process can be frozen by Android 14+ while the app is cached.
