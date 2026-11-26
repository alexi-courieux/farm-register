# Building and testing the Android app

The Android app (`app/android/`, Capacitor 8) wraps the same web build as the PWA. Storage is the same as on the web (sql.js in the WebView, see [ADR 0007](adr/0007-native-app-storage.md)).

## Needs
- The Android SDK (`ANDROID_HOME`), with platform 36 (Gradle downloads it if the licences are accepted).
- **JDK 21** for Gradle. If you only have another JDK, `settings.gradle` lets Gradle download a JDK 21 toolchain into `~/.gradle/jdks`; point `JAVA_HOME` at it (or at any JDK 21) when building:
  `JAVA_HOME=~/.gradle/jdks/eclipse_adoptium-21-amd64-windows.2 pnpm --filter @farm-register/app android:apk`

## Build, install, check
```sh
cd app
pnpm android:apk                  # vite build, cap sync android, gradlew assembleDebug (via scripts/gradlew.mjs)
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
pnpm android:smoke                # drives the app on the device/emulator over CDP
```
`android:smoke` sets up a farm if needed, registers a goat, kills and restarts the app, checks the goat is still there, and checks that a backup opens the share sheet. It needs a debug build (WebView debugging on) and one device or emulator in `adb devices`.

`pnpm android:bench` measures start-up and save times on a generated year of a goat farm (`e2e-android/herd.ts`, 200 does by default, `--does 1000` for a bigger one), restored from a backup. **It clears the app's data first.** Results so far are in [ADR 0007](adr/0007-native-app-storage.md#measurements-2026-11-26). `node e2e-android/bench.mjs --out herd.zip` only writes the backup, to restore it by hand (on the phone or in the browser).

Language: the WebView writes `localStorage` lazily, so a setting changed just before the app is killed (`am force-stop`) can be lost. The tests set the language again after each restart.

## Notes
- The app id is `com.alexicourieux.farmregister.app` (`app/capacitor.config.json`, `android/app/build.gradle`, `MainActivity`'s package). It is final: changing it makes a new app on the phone and in the store, and moving data across needs a backup and restore (PINs are not in backups). The placeholder `org.farmregister.app` was used before 2026-11-26.
- The page doesn't use `viewport-fit=cover`: Capacitor then keeps the WebView clear of the status and gesture bars (Android 15+ draws apps edge to edge).
- Backups and exports open the share sheet instead of downloading: the WebView ignores browser downloads (`app/src/lib/download.ts`). The file is written to the app cache first, which the FileProvider (`res/xml/file_paths.xml`) exposes.
- **No service worker in the app** (`app/src/main.tsx`): the PWA's service worker kept serving the previously cached build after an APK update, so the app ran an old version until it refreshed in the background. The app now registers it on the web only, and removes one left by an earlier build (with its caches) at start. If an installed build ever looks stale, check `document.scripts` over CDP against `android/app/src/main/assets/public/assets/`.
- Reminders become phone notifications at 8:00 on their due day (`@capacitor/local-notifications`), scheduled on the phone only.
- iOS (`npx cap add ios`) needs a Mac with Xcode; not set up yet.
