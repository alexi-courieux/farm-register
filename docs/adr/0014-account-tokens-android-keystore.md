# 0014. Account tokens kept with an Android Keystore key

- Status: Accepted
- Date: 2026-11-29

## Context
A device token lets its holder read and write every farm its person belongs to, for as long as the device stays signed in. Until now the tokens were in the device record, in the WebView's IndexedDB (ADR 0010). Anyone who can read the app's files (a rooted phone, a forensic copy, a debug build's data) could copy them and use them from elsewhere. The store releases need better than that. The Android app has two pages that use the tokens: the app's own page (a Capacitor bridge), and the hidden page of the background sync (ADR 0011). The hidden page is a plain WebView with no Capacitor plugins, and it reports over a `WebMessageListener` channel that only accepts `https://localhost`.

## Decision
On Android, tokens are encrypted with an AES-256-GCM key kept in the Android Keystore. The key never leaves it.
- **Native side:** a small plugin of our own, `SecureTokens` (`app/android/.../SecureTokens.java`), with no new dependency. Each entry is stored as IV plus ciphertext in private `SharedPreferences`, with the entry's name as authenticated data.
- **App page:** reaches it through the `SecureTokens` Capacitor plugin.
- **Hidden page:** asks over its existing channel (`secrets.getAll`, `secrets.set`, `secrets.remove`). Only the main frame from the app's own origin is answered. The native side logs the request type, never a key or a value.

On the web side, `app/src/data/secrets.ts` defines a `SecretStore` used by `loadDevice`/`saveDevice` (`device.ts`):
- **Saving:** the record keeps the accounts without their tokens. Tokens are written to the store first, then the record, then tokens of accounts that are gone are removed. Writes happen one at a time (`FarmsManager.writeDevice`).
- **Upgrading:** a token found in an older record is used, and moves to the store at the next save (the app's start).
- **Missing token:** only a key that is gone for good (the Keystore alias missing, a key permanently invalidated, or a value that fails authentication) drops an account, for example after a restore onto another phone. Its person then signs in again. When the Keystore can't be used for a moment, `getAll` fails instead, after three tries. The accounts are then kept aside in the record (`unreadable_accounts`) and not used until a later start, and nothing is removed from the store.
- **Newest token wins:** a token in the record (an older record, or the fallback below) is newer than the store's, so it is the one used.
- **Hidden page:** each request carries an id, so a late answer is never taken for the next request's. Without its channel the hidden page doesn't sync.
- **Legacy bridge:** on the legacy Capacitor bridge (a very old system WebView), any frame could call plugins, sandboxed plugin frames included. The plugin refuses there, and tokens stay in the record.
- **Logging:** Capacitor's bridge logs every plugin call's data in debug builds. `android.loggingBehavior` is `none` (`app/capacitor.config.json`), and `pnpm android:tokens` checks that no token reaches logcat.
- **Keystore failure:** if the Keystore fails to save, the token stays in the record, as in a browser, rather than breaking sign-in.

In a browser there is no better place, so tokens stay in IndexedDB. iOS will use the Keychain behind the same `SecretStore` interface.

## Options considered
- **A community plugin** (`capacitor-secure-storage-plugin`, `@aparajita/capacitor-secure-storage`, both MIT). Not chosen: it's one more dependency for about 100 lines of code, and the hidden page would still need its own channel.
- **`EncryptedSharedPreferences`** (androidx.security-crypto). Not chosen: the library is deprecated.
- **Keys that need the user to unlock** (`setUserAuthenticationRequired`). Not chosen: the background sync runs while the phone is locked.
- **Leaving tokens in IndexedDB.** Not chosen: a copy of the app's files would be enough to act as the farmer.

## Consequences
- A copy of the app's files taken from now on no longer gives working tokens. Two limits remain:
  - A token moved from an older record keeps working, and its plaintext may linger in the WebView's storage files until they are compacted. Issuing a new token at the move would close this, if needed before the store releases.
  - The fallback keeps a token in plaintext when the Keystore fails to save it.
  Script running in the app's page can still read the tokens, as before, so the page's CSP and the plugin sandbox (ADR 0003) still matter.
- Capacitor's own logs are off in debug builds too. Debugging uses the WebView's DevTools.
- The hidden page has a request channel, limited to the app's origin and to three operations.
- After a restore onto a new phone, people sign in again. Their farms are on the device or on the server, so nothing else is lost.
- Tests: `app/src/data/secrets.test.ts` (move, removal, lost key, failing Keystore, channel protocol), and `app/e2e-android/secure-tokens.mjs` (`pnpm android:tokens`) on a test device or emulator: the plugin, the move at start, and the hidden page reading the tokens over its channel.
