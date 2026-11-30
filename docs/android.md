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

`pnpm android:background` checks the background sync ([ADR 0011](adr/0011-background-sync-android.md)): the Settings switch schedules and cancels the job, a run syncs in the app's page while the app is in memory and in the hidden page once its process is gone, and the app opens afterwards. It uses the debug-only `DebugBackgroundSyncReceiver` to start a run at once (`adb shell am broadcast -n com.alexicourieux.farmregister.app/.DebugBackgroundSyncReceiver`; the log tag is `FarmBackgroundSync`). The phone must be unlocked for the DevTools steps.

`pnpm android:tokens` checks the account tokens kept with a Keystore key ([ADR 0014](adr/0014-account-tokens-android-keystore.md)): the `SecureTokens` plugin, a token in an older device record moved out of it at the next start, and the hidden page reading the tokens over its channel. It edits the device record and puts it back afterwards, so run it on a test device or an emulator (`ANDROID_SERIAL=emulator-5554 pnpm android:tokens` when a phone is connected too).

`pnpm android:passkeys` checks the `Passkeys` plugin ([ADR 0015](adr/0015-passkeys-and-oidc-sign-in.md)): Credential Manager is there, a request for a server that doesn't link the app comes back to the page as a cancellation (it presses Back if Google's sheet opens), the app keeps running, and the request (it holds the person's email) isn't in the system log. The full sign-in needs a server on a public https address: Android checks with Google that the server's `/.well-known/assetlinks.json` names the app's signing key, so a server on this computer can't be used.

### Passkeys against a server
The Android app offers passkeys only for a server whose `/v1/info` says `passkey_android`, which needs `FARM_PUBLIC_URL` on https and `FARM_ANDROID_CERT_SHA256` set to the signing key's fingerprint:
- **Release builds:** the fingerprint of the **app signing key** (Play Console → Test and release → App integrity), not the upload key, once the app is on Play. For a sideloaded release APK, the upload key's: `keytool -list -v -keystore farm-register-upload.jks -alias upload`.
- **Debug builds** (test servers only, never production): `keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android`, or `node scripts/gradlew.mjs signingReport` in `app/`.

Several fingerprints can be given, separated by commas.

`pnpm android:bench` measures start-up and save times on a generated year of a goat farm (`e2e-android/herd.ts`, 200 does by default, `--does 1000` for a bigger one), restored from a backup. **It clears the app's data first.** Results so far are in [ADR 0007](adr/0007-native-app-storage.md#measurements-2026-11-26). `node e2e-android/bench.mjs --out herd.zip` only writes the backup, to restore it by hand (on the phone or in the browser).

Language: the WebView writes `localStorage` lazily, so a setting changed just before the app is killed (`am force-stop`) can be lost. The tests set the language again after each restart.

## Release builds
The version comes from `app/package.json` (`version`): `versionName` is that string, `versionCode` is `major × 1,000,000 + minor × 1,000 + patch` (0.1.0 → 1000). Bump it before each store upload; the stores refuse a `versionCode` they already have.

Release builds are signed with the **upload key**, which never goes into git (`keystore.properties`, `*.jks` and `*.keystore` are ignored in `app/android/`). Create it once, with the JDK's `keytool`, and keep a copy of the file and its passwords somewhere safe (a password manager): with Play App Signing, Google holds the app signing key and a lost upload key can be reset, but only through Play Console support.
```sh
keytool -genkeypair -keystore farm-register-upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
```
Then either write `app/android/keystore.properties` (the `storeFile` path is relative to `app/android/`):
```properties
storeFile=../../../keys/farm-register-upload.jks
storePassword=...
keyAlias=upload
keyPassword=...
```
or set `FARM_REGISTER_KEYSTORE`, `FARM_REGISTER_KEYSTORE_PASSWORD`, `FARM_REGISTER_KEY_ALIAS` and `FARM_REGISTER_KEY_PASSWORD` (for a CI job; the variables win over the file). Then:
```sh
cd app
pnpm android:release   # vite build, cap sync, then the signed AAB (Play Console) and APK (sideloading)
```
The files land in `android/app/build/outputs/bundle/release/app-release.aab` and `android/app/build/outputs/apk/release/app-release.apk`. Without a key, the build stops at once and says so, rather than producing an unsigned file the stores would refuse. A release build has WebView debugging off, so `android:smoke` and `android:bench` need the debug build.
## Notes
- The app id is `com.alexicourieux.farmregister.app` (`app/capacitor.config.json`, `android/app/build.gradle`, `MainActivity`'s package). It is final: changing it makes a new app on the phone and in the store, and moving data across needs a backup and restore (PINs are not in backups). The placeholder `org.farmregister.app` was used before 2026-11-26.
- The page doesn't use `viewport-fit=cover`: Capacitor then keeps the WebView clear of the status and gesture bars (Android 15+ draws apps edge to edge).
- Backups and exports open the share sheet instead of downloading: the WebView ignores browser downloads (`app/src/lib/download.ts`). The file is written to the app cache first, which the FileProvider (`res/xml/file_paths.xml`) exposes.
- **No service worker in the app** (`app/src/main.tsx`): the PWA's service worker kept serving the previously cached build after an APK update, so the app ran an old version until it refreshed in the background. The app now registers it on the web only, and removes one left by an earlier build (with its caches) at start. If an installed build ever looks stale, check `document.scripts` over CDP against `android/app/src/main/assets/public/assets/`.
- Reminders become phone notifications at 8:00 on their due day (`@capacitor/local-notifications`), scheduled on the phone only.
- iOS (`npx cap add ios`) needs a Mac with Xcode; not set up yet.
