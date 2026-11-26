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

## Notes
- The app id `org.farmregister.app` is a placeholder until a Play Console account exists (`app/capacitor.config.json`). Changing it later means a new app in the store.
- The page doesn't use `viewport-fit=cover`: Capacitor then keeps the WebView clear of the status and gesture bars (Android 15+ draws apps edge to edge).
- Backups and exports open the share sheet instead of downloading: the WebView ignores browser downloads (`app/src/lib/download.ts`). The file is written to the app cache first, which the FileProvider (`res/xml/file_paths.xml`) exposes.
- Reminders become phone notifications at 8:00 on their due day (`@capacitor/local-notifications`), scheduled on the phone only.
- iOS (`npx cap add ios`) needs a Mac with Xcode; not set up yet.
