// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it, vi } from 'vitest';
import { loadDevice, saveDevice, secretKey, type Account, type DeviceRecord } from './device.ts';
import { MemoryFileStore } from './files.ts';
import { channelStore, MemorySecretStore, type SecretStore } from './secrets.ts';

const alex: Account = { server: 'https://farm.example', user_id: 'u1', email: 'alex@example.org', display_name: 'Alex', token: 'frt_alex' };
const sam: Account = { server: 'https://farm.example', user_id: 'u2', email: 'sam@example.org', display_name: 'Sam', token: 'frt_sam' };
const record = (accounts: Account[]): DeviceRecord => ({ device_id: 'd1', accounts, farms: [] });

describe('account tokens in a secure store (ADR 0014)', () => {
  it('keeps tokens out of the saved record, and gives them back on load', async () => {
    const files = new MemoryFileStore();
    const secrets = new MemorySecretStore();
    await saveDevice(files, record([alex, sam]), secrets);
    expect(JSON.stringify(await files.get('device'))).not.toContain('frt_');
    expect(secrets.values.get(secretKey(alex))).toBe('frt_alex');
    expect((await loadDevice(files, undefined, secrets)).accounts).toEqual([alex, sam]);
  });

  it('moves a token saved in the record before, at the next save', async () => {
    const files = new MemoryFileStore();
    await saveDevice(files, record([alex]));
    const secrets = new MemorySecretStore();
    const device = await loadDevice(files, undefined, secrets);
    expect(device.accounts).toEqual([alex]);
    await saveDevice(files, device, secrets);
    expect(JSON.stringify(await files.get('device'))).not.toContain('frt_');
    expect(secrets.values.get(secretKey(alex))).toBe('frt_alex');
  });

  it('removes the token of an account no longer on the device', async () => {
    const files = new MemoryFileStore();
    const secrets = new MemorySecretStore();
    await saveDevice(files, record([alex, sam]), secrets);
    await saveDevice(files, record([alex]), secrets);
    expect([...secrets.values.keys()]).toEqual([secretKey(alex)]);
  });

  it('drops an account whose token the store lost (a restore on another phone): sign in again', async () => {
    const files = new MemoryFileStore();
    const secrets = new MemorySecretStore();
    await saveDevice(files, record([alex, sam]), secrets);
    secrets.values.delete(secretKey(sam));
    expect((await loadDevice(files, undefined, secrets)).accounts).toEqual([alex]);
  });

  it("keeps every account when the store can't be read for a moment, and removes nothing", async () => {
    const files = new MemoryFileStore();
    const secrets = new MemorySecretStore();
    await saveDevice(files, record([alex, sam]), secrets);
    const failing: SecretStore = { getAll: () => Promise.reject(new Error('keystore busy')), set: (k, v) => secrets.set(k, v), remove: (k) => secrets.remove(k) };
    const device = await loadDevice(files, undefined, failing);
    expect(device.accounts).toEqual([]);
    expect(device.unreadable_accounts?.map((a) => a.user_id)).toEqual(['u1', 'u2']);
    // A save meanwhile (the app's start writes the record) keeps them, and every token.
    await saveDevice(files, device, secrets);
    expect(secrets.values.size).toBe(2);
    expect((await loadDevice(files, undefined, secrets)).accounts).toEqual([alex, sam]);
  });

  it("uses the token in the record over the store's: it is the newer one", async () => {
    const files = new MemoryFileStore();
    const secrets = new MemorySecretStore();
    await secrets.set(secretKey(alex), 'frt_old');
    await saveDevice(files, record([alex]));
    expect((await loadDevice(files, undefined, secrets)).accounts[0]?.token).toBe('frt_alex');
  });

  it('keeps a token in the record when the store fails to save it', async () => {
    const files = new MemoryFileStore();
    const broken: SecretStore = { getAll: async () => ({}), set: () => Promise.reject(new Error('keystore')), remove: async () => undefined };
    await saveDevice(files, record([alex]), broken);
    expect((await loadDevice(files, undefined, broken)).accounts).toEqual([alex]);
  });
});

/** A fake of the channel BackgroundSync.java opens: answers each request in turn. */
function fakeChannel(store: MemorySecretStore) {
  const listeners: ((e: { data: unknown }) => void)[] = [];
  const sent: string[] = [];
  return {
    sent,
    addEventListener: (_type: 'message', l: (e: { data: unknown }) => void) => void listeners.push(l),
    postMessage(message: string) {
      sent.push(message);
      const r = JSON.parse(message) as { type: string; id: string; key?: string; value?: string };
      const answer = async () => {
        if (r.type === 'secrets.getAll') return { ok: true, values: await store.getAll() };
        if (r.type === 'secrets.set') await store.set(r.key!, r.value!);
        else if (r.type === 'secrets.remove') await store.remove(r.key!);
        else return { ok: false };
        return { ok: true };
      };
      void answer().then((a) => setTimeout(() => listeners.forEach((l) => l({ data: JSON.stringify({ ...a, id: r.id }) })), 1));
    },
  };
}

describe('the hidden page asks the store over its channel', () => {
  it('reads, writes and removes, one request at a time', async () => {
    const store = new MemorySecretStore();
    const channel = fakeChannel(store);
    const secrets = channelStore(channel);
    await Promise.all([secrets.set('token:a', '1'), secrets.set('token:b', '2')]);
    expect(await secrets.getAll()).toEqual({ 'token:a': '1', 'token:b': '2' });
    await secrets.remove('token:a');
    expect(await secrets.getAll()).toEqual({ 'token:b': '2' });
  });

  it('fails when the store refuses', async () => {
    let listener: ((e: { data: unknown }) => void) | undefined;
    const secrets = channelStore({
      addEventListener: (_t, l) => void (listener = l),
      postMessage: (m) => void setTimeout(() => listener?.({ data: JSON.stringify({ ok: false, id: (JSON.parse(m) as { id: string }).id }) }), 1),
    });
    await expect(secrets.set('token:a', '1')).rejects.toThrow('refused');
  });

  it('ignores a late answer to an earlier request', async () => {
    vi.useFakeTimers();
    try {
      let listener: ((e: { data: unknown }) => void) | undefined;
      const sent: { type: string; id: string }[] = [];
      const secrets = channelStore({ addEventListener: (_t, l) => void (listener = l), postMessage: (m) => void sent.push(JSON.parse(m) as { type: string; id: string }) });
      const slow = secrets.set('token:a', '1');
      const failed = slow.then(() => 'answered', (e: Error) => e.message);
      await vi.advanceTimersByTimeAsync(10_001);
      expect(await failed).toBe('secure store did not answer');
      const read = secrets.getAll();
      await vi.advanceTimersByTimeAsync(0);
      // The set's answer arrives now: it must not be taken for the read's.
      listener?.({ data: JSON.stringify({ ok: true, id: sent[0]!.id }) });
      listener?.({ data: JSON.stringify({ ok: true, id: sent[1]!.id, values: { 'token:a': '1' } }) });
      expect(await read).toEqual({ 'token:a': '1' });
    } finally {
      vi.useRealTimers();
    }
  });
});
