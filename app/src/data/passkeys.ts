// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Passkeys in the browser (ADR 0015). A passkey belongs to its server's domain, so the web app
 * can use one only when it runs on that server's address. The Android app will go through
 * Credential Manager instead (its page is https://localhost); until then it keeps the emailed code.
 */
import { Capacitor } from '@capacitor/core';

/** The JSON forms of WebAuthn's options and answers (WebAuthn Level 3), as the server sends and reads them. */
type JSONObject = Record<string, unknown>;

/** Whether this browser has passkeys with their JSON helpers (older browsers don't). */
function hasWebAuthn(): boolean {
  return (
    typeof PublicKeyCredential !== 'undefined' &&
    typeof PublicKeyCredential.parseCreationOptionsFromJSON === 'function' &&
    typeof PublicKeyCredential.parseRequestOptionsFromJSON === 'function' &&
    !!globalThis.navigator?.credentials
  );
}

/** Whether this page can use passkeys of `server`: a browser that has them, on the server's own host. */
export function passkeysUsableFor(server: string): boolean {
  if (Capacitor.isNativePlatform() || !hasWebAuthn()) return false;
  try {
    return new URL(server).hostname === globalThis.location?.hostname;
  } catch {
    return false;
  }
}

/** The person cancelled the system prompt, or it timed out: nothing to show as an error. */
export function isPasskeyCancelled(err: unknown): boolean {
  return err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError');
}

const publicKeyOf = (options: JSONObject): JSONObject => (options['publicKey'] as JSONObject | undefined) ?? options;

const toJSON = (credential: Credential | null): JSONObject => {
  if (!(credential instanceof PublicKeyCredential)) throw new DOMException('No passkey given', 'NotAllowedError');
  return credential.toJSON() as unknown as JSONObject;
};

/** Asks the browser for a passkey answering a sign-in or check challenge. */
export async function getPasskey(options: JSONObject): Promise<JSONObject> {
  if (!hasWebAuthn()) throw new DOMException('Passkeys are not available here', 'NotSupportedError');
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(publicKeyOf(options) as unknown as PublicKeyCredentialRequestOptionsJSON);
  return toJSON(await navigator.credentials.get({ publicKey }));
}

/** Asks the browser to make a passkey for this account. */
export async function createPasskey(options: JSONObject): Promise<JSONObject> {
  if (!hasWebAuthn()) throw new DOMException('Passkeys are not available here', 'NotSupportedError');
  const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(publicKeyOf(options) as unknown as PublicKeyCredentialCreationOptionsJSON);
  return toJSON(await navigator.credentials.create({ publicKey }));
}
