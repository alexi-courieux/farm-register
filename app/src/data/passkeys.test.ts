// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { beforeEach, describe, expect, it, vi } from 'vitest';

const platform = { name: 'web' };
type Call = (options: { requestJson: string }) => Promise<{ responseJson: string }>;
const plugin = {
  isAvailable: vi.fn<() => Promise<{ available: boolean }>>(async () => ({ available: true })),
  create: vi.fn<Call>(async () => ({ responseJson: '{"id":"made"}' })),
  get: vi.fn<Call>(async () => ({ responseJson: '{"id":"used"}' })),
};
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => platform.name, isNativePlatform: () => platform.name !== 'web' },
  registerPlugin: () => plugin,
}));

const { createPasskey, getPasskey, isPasskeyCancelled, passkeysUsable, withoutNulls } = await import('./passkeys.ts');

const offered = { sign_in: ['email_code', 'passkey'], passkey_android: true };

describe('passkeys in the Android app (Credential Manager plugin)', () => {
  beforeEach(() => {
    platform.name = 'android';
    vi.clearAllMocks();
  });

  it('are offered only for an https server that links the app', async () => {
    expect(await passkeysUsable('https://farm.example.org', offered)).toBe(true);
    expect(await passkeysUsable('https://farm.example.org', { ...offered, passkey_android: false })).toBe(false);
    expect(await passkeysUsable('https://farm.example.org', { sign_in: ['email_code'], passkey_android: true })).toBe(false);
    expect(await passkeysUsable('http://192.168.1.10:8080', offered)).toBe(false);
  });

  it('send the inner options without nulls, and give back the parsed answer', async () => {
    const answer = await createPasskey({ publicKey: { challenge: 'abc', excludeCredentials: null, rp: { id: 'farm.example.org', name: 'Farm Register' } } });
    expect(answer).toEqual({ id: 'made' });
    expect(JSON.parse(plugin.create.mock.calls[0]![0].requestJson)).toEqual({ challenge: 'abc', rp: { id: 'farm.example.org', name: 'Farm Register' } });
    expect(await getPasskey({ publicKey: { challenge: 'xyz' } })).toEqual({ id: 'used' });
  });

  it('turn plugin errors into the DOMExceptions a browser throws', async () => {
    plugin.get.mockRejectedValueOnce(Object.assign(new Error('Cancelled'), { code: 'NotAllowedError' }));
    const cancelled = await getPasskey({ publicKey: {} }).catch((e: unknown) => e);
    expect(cancelled).toBeInstanceOf(DOMException);
    expect(isPasskeyCancelled(cancelled)).toBe(true);

    plugin.create.mockRejectedValueOnce(Object.assign(new Error('TYPE_INVALID_STATE_ERROR'), { code: 'InvalidStateError' }));
    const exists = (await createPasskey({ publicKey: {} }).catch((e: unknown) => e)) as DOMException;
    expect(exists.name).toBe('InvalidStateError');
    expect(isPasskeyCancelled(exists)).toBe(false);
  });
});

describe('passkeys in a browser', () => {
  it('need the page on the server’s own host', async () => {
    platform.name = 'web';
    // jsdom has no WebAuthn: never offered there, whatever the server says.
    expect(await passkeysUsable(`http://${location.hostname}`, offered)).toBe(false);
  });
});

describe('withoutNulls', () => {
  it('drops nulls at any depth and keeps the rest', () => {
    expect(withoutNulls({ a: null, b: [{ c: null, d: 1 }], e: { f: undefined, g: 'x' }, h: false })).toEqual({ b: [{ d: 1 }], e: { g: 'x' }, h: false });
  });
});
