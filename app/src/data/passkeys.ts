// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Passkeys (ADR 0015). A passkey belongs to its server's domain.
 * - In a browser, the web app can use one only when it runs on that server's address.
 * - In the Android app (its page is https://localhost), Android Credential Manager makes and uses
 *   them through our `Passkeys` plugin, for a server whose assetlinks.json names the app
 *   (/v1/info says `passkey_android`).
 * - The iOS app keeps the emailed code for now.
 * Both paths take the server's WebAuthn options and give back the JSON answer it reads.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

/** The JSON forms of WebAuthn's options and answers (WebAuthn Level 3), as the server sends and reads them. */
type JSONObject = Record<string, unknown>;

interface PasskeysPlugin {
  isAvailable(): Promise<{ available: boolean }>;
  create(options: { requestJson: string }): Promise<{ responseJson: string }>;
  get(options: { requestJson: string }): Promise<{ responseJson: string }>;
}

const NativePasskeys = registerPlugin<PasskeysPlugin>('Passkeys');

const onAndroid = (): boolean => Capacitor.getPlatform() === 'android';

/** Whether this browser has passkeys with their JSON helpers (older browsers don't). */
function hasWebAuthn(): boolean {
  return (
    typeof PublicKeyCredential !== 'undefined' &&
    typeof PublicKeyCredential.parseCreationOptionsFromJSON === 'function' &&
    typeof PublicKeyCredential.parseRequestOptionsFromJSON === 'function' &&
    !!globalThis.navigator?.credentials
  );
}

let nativeAvailable: Promise<boolean> | undefined;

/**
 * Whether this page can use passkeys of `server`, given what the server's /v1/info says. In the
 * Android app: Android 9 or later, and a server that links the app (https, assetlinks.json).
 */
export async function passkeysUsable(server: string, info: { sign_in?: readonly string[]; passkey_android?: boolean }): Promise<boolean> {
  if (!info.sign_in?.includes('passkey')) return false;
  let url: URL;
  try {
    url = new URL(server);
  } catch {
    return false;
  }
  if (onAndroid()) {
    if (url.protocol !== 'https:' || !info.passkey_android) return false;
    nativeAvailable ??= NativePasskeys.isAvailable()
      .then((r) => r.available)
      .catch(() => false);
    return nativeAvailable;
  }
  if (Capacitor.isNativePlatform() || !hasWebAuthn()) return false;
  return url.hostname === globalThis.location?.hostname;
}

/** The person cancelled the system prompt, it timed out, or no passkey was there: nothing to show as an error. */
export function isPasskeyCancelled(err: unknown): boolean {
  return err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError');
}

const publicKeyOf = (options: JSONObject): JSONObject => (options['publicKey'] as JSONObject | undefined) ?? options;

/** Credential Manager's JSON parser refuses nulls where a field is optional: they are left out. */
export function withoutNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNulls);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== null && v !== undefined)
        .map(([k, v]) => [k, withoutNulls(v)]),
    );
  }
  return value;
}

/** Calls the native plugin, with its errors turned into the DOMExceptions a browser would throw. */
async function native(kind: 'create' | 'get', options: JSONObject): Promise<JSONObject> {
  const requestJson = JSON.stringify(withoutNulls(publicKeyOf(options)));
  try {
    const { responseJson } = kind === 'create' ? await NativePasskeys.create({ requestJson }) : await NativePasskeys.get({ requestJson });
    return JSON.parse(responseJson) as JSONObject;
  } catch (err) {
    const { code, message } = (err ?? {}) as { code?: string; message?: string };
    throw new DOMException(message ?? 'Passkey failed', code ?? 'UnknownError');
  }
}

const toJSON = (credential: Credential | null): JSONObject => {
  if (!(credential instanceof PublicKeyCredential)) throw new DOMException('No passkey given', 'NotAllowedError');
  return credential.toJSON() as unknown as JSONObject;
};

/** Asks for a passkey answering a sign-in or check challenge. */
export async function getPasskey(options: JSONObject): Promise<JSONObject> {
  if (onAndroid()) return native('get', options);
  if (!hasWebAuthn()) throw new DOMException('Passkeys are not available here', 'NotSupportedError');
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(publicKeyOf(options) as unknown as PublicKeyCredentialRequestOptionsJSON);
  return toJSON(await navigator.credentials.get({ publicKey }));
}

/** Asks to make a passkey for this account. */
export async function createPasskey(options: JSONObject): Promise<JSONObject> {
  if (onAndroid()) return native('create', options);
  if (!hasWebAuthn()) throw new DOMException('Passkeys are not available here', 'NotSupportedError');
  const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(publicKeyOf(options) as unknown as PublicKeyCredentialCreationOptionsJSON);
  return toJSON(await navigator.credentials.create({ publicKey }));
}
