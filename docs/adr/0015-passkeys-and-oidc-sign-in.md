# 0015. Passkeys and OIDC sign-in

- Status: Accepted
- Date: 2026-11-30

## Context
Today people sign in only with an emailed code (ADR 0009). It works everywhere, but it means waiting for an email and typing digits each time. Some people will want two other options:
- **Passkeys**, so signing in is one fingerprint.
- **Single sign-on (OIDC)** with an account they already have, such as a co-op's or a self-hoster's identity provider.

Constraints:
- **Every sign-in ends the same way:** one device token per person per device. Sync, revocation and device sign-out (ADR 0010) must not change.
- **Many servers:** the app talks to the SaaS and to any self-hosted server, each on its own domain.
- **The Android app's page is `https://localhost`**, not the server's origin.
- **iOS** declares the domains it trusts in the build.
- **Self-host is never crippled** (invariant 5), and no account may be created without `maySignUp`.

## Decision
Passkeys and OIDC are added next to the emailed code, which stays as the fallback and the recovery path. All three issue the same `frt_` device token, through one shared function.

### Passkeys
- **Library:** `go-webauthn/webauthn` (BSD-3).
- **Relying party:** the RP ID is the host of `FARM_PUBLIC_URL`, so every server is its own relying party.
- **Discoverable credentials with user verification:** "Sign in with a passkey" needs no email typed.
- **Adding a passkey:** only a signed-in person can add one, in Settings → account, where they can also list and remove them. A passkey never creates an account.
- **A device token alone never adds a passkey** (found in the security review): a stolen phone could otherwise leave itself a way back into the account that survives signing it out. Adding one needs a step-up, either a fresh code emailed for `add_passkey` or one of the person's passkeys.
  - The person is emailed whenever a passkey is added or removed.
  - Signing a device out remotely also removes the passkeys added from it.
  - Removing a passkey needs no step-up: the emailed code always still signs in, and the notice tells the person.
- **Step-up:** a fresh passkey check also counts as the step-up for signing out a device, in place of the emailed code.
- **Cloned keys:** a passkey whose signature counter goes backwards is refused. Synced passkeys report 0 and are never caught by this.
- **Web:** the web app served by the server (same origin) uses `navigator.credentials`. On any other origin, passkeys aren't offered.
- **Android:** WebAuthn inside the WebView can't work, because the page's origin (`https://localhost`) isn't the RP ID's domain.
  - The app calls Android **Credential Manager** (`androidx.credentials` and its Play services provider, Apache-2.0) through a small plugin of our own, `Passkeys`, like `SecureTokens` (ADR 0014). It refuses on the legacy bridge, logs nothing, and turns Credential Manager's errors into the DOMException names a browser gives, so the page handles both alike ("no passkey here" and "closed" are both a cancellation, which offers the emailed code).
  - `/v1/info` says `passkey_android` when `assetlinks.json` names the app, and the app offers passkeys only then, so it never shows a button Android would refuse.
  - The server accepts the origin `android:apk-key-hash:<hash>` for the signing-key fingerprints in `FARM_ANDROID_CERT_SHA256`. Once the official release key exists, its fingerprint becomes the default.
  - The server serves `/.well-known/assetlinks.json` (`get_login_creds` for `com.alexicourieux.farmregister.app`), so every self-hosted server works with the official app with no extra setup.
- **iOS:** Associated Domains are fixed at build time, so the iOS app gets passkeys for the SaaS domain only. On self-hosted servers it keeps the emailed code. Built with the iOS app.

### OIDC
- **Off by default.** One provider per server, through `FARM_OIDC_ISSUER`, `FARM_OIDC_CLIENT_ID`, `FARM_OIDC_CLIENT_SECRET` and `FARM_OIDC_NAME` (the button label).
- **Libraries:** `coreos/go-oidc` (Apache-2.0) and `golang.org/x/oauth2` (BSD-3).
- **Flow:** the server is a confidential client using the authorization code flow with PKCE, `state` and `nonce`.
- **Native apps: system browser plus a code, no deep link.**
  1. The app asks `POST /v1/auth/oidc/start` for a sign-in id and a URL, then opens the URL in the system browser.
  2. After the provider's callback, the server's page shows a short code: "type it in the app on your own phone".
  3. The person types it into the app, which calls `POST /v1/auth/oidc/verify` with the id, the code and its device. This reuses the login-code rules: hashed, 15 minutes, 5 tries, rate-limited.
- **Web:** when the web app is on the server's origin, the callback redirects back with the code in the URL fragment, so nothing is typed.
- **Accounts:**
  - A new `user_identities (issuer, subject, user_id)` table links a person to their provider account.
  - First sign-in with an unknown identity:
    1. If an account has that email and the provider marks the email as verified, the identity is linked to it, and the link is audited.
    2. Otherwise a new account is created only if `maySignUp` allows it (first account, invitation, or `FARM_SIGNUP=open`).
  - Without a verified email, sign-in is refused.
  - Email stays the account key, because invitations go by email.

## Options considered
- **WebAuthn in the Android WebView** (`androidx.webkit` WebAuthn support): the origin is `https://localhost`, which can't match a server's RP ID.
- **A community Capacitor passkey plugin:** one more dependency for little code, the same reasoning as ADR 0014.
- **OIDC redirect back to the app through a deep link:**
  - Custom schemes can be claimed by another app.
  - App links need each domain declared in the app (iOS at build time), which leaves out self-hosted servers.
- **The app polls for the result instead of a typed code:** anyone could start a sign-in, send the link to a victim and receive the victim's token (login CSRF). The typed code makes the victim hand it over on purpose, the same risk as the emailed code.
- **Several providers, or Google/Apple social login on the SaaS:** not needed now. On iOS, third-party login brings App Store rules (guideline 4.8), to check before offering any.
- **Passwords:** never. Nothing to leak, reset or brute-force.

## Consequences
- **Server:**
  - New tables: `webauthn_credentials` (credential id, public key, sign count, name, dates), short-lived WebAuthn challenges, and `user_identities`.
  - New endpoints under `/v1/auth/passkey/*`, `/v1/auth/oidc/*` and `/v1/me/passkeys`, specified in OpenAPI first.
  - The `assetlinks.json` route.
- **Android:**
  - Until the official app's release key fingerprint (the Play App Signing key, once the Play Console exists) is the server's default, every server sets `FARM_ANDROID_CERT_SHA256`.
  - Self-hosters who build their own app set `FARM_ANDROID_CERT_SHA256`.
  - A debug build needs its key added to work against a server.
- **iOS self-hosted servers have no passkeys.** The emailed code always works.
- **Email stays required** for every account, and recovery is always the emailed code.
- **New dependencies,** all compatible with the AGPL: `go-webauthn`, `go-oidc`, `x/oauth2` and `androidx.credentials`.
- **Security review:** needed on the flows before merging. It covers account linking through verified emails, replayed challenges, the typed OIDC code, and removing the last passkey.
- **Tests:**
  - Go tests with a fake authenticator and a mock OIDC provider.
  - Playwright with Chrome's virtual authenticator.
  - An Android check of Credential Manager on the emulator.
