// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vitest';
import { canGoOnline, showOnlineReminder, showOnlineStep, skipped, type OnlineOffer } from './online-offer';

const SERVER = 'https://farm.example.org';

describe('canGoOnline', () => {
  const base = { server: SERVER, signup: 'open' as const, online: true, hasAccount: false };
  it('offers it when the server takes new accounts and the device is online', () => {
    expect(canGoOnline(base)).toBe(true);
  });
  it('never without a known server (a build with no default server)', () => {
    expect(canGoOnline({ ...base, server: '' })).toBe(false);
  });
  it('never offline, so setup never waits on the network', () => {
    expect(canGoOnline({ ...base, online: false })).toBe(false);
  });
  it('not on an invite-only server, unless the person already has an account there', () => {
    expect(canGoOnline({ ...base, signup: 'invite' })).toBe(false);
    expect(canGoOnline({ ...base, signup: 'invite', hasAccount: true })).toBe(true);
  });
  it('not while the server has not answered, nor when it could not be reached', () => {
    expect(canGoOnline({ ...base, signup: undefined })).toBe(false);
    expect(canGoOnline({ ...base, signup: 'unknown' })).toBe(false);
    expect(canGoOnline({ ...base, signup: 'unknown', hasAccount: true })).toBe(false);
  });
});

describe('showOnlineStep', () => {
  const pending: OnlineOffer = { state: 'pending', since: '2026-11-01' };
  it('shows for the owner of a new farm that is not online', () => {
    expect(showOnlineStep({ offer: pending, syncServer: undefined, owner: true })).toBe(true);
  });
  it('not for a farm without an offer (joined, restored from a backup, set up before)', () => {
    expect(showOnlineStep({ offer: undefined, syncServer: undefined, owner: true })).toBe(false);
  });
  it('not once the farm is on a server, nor for someone who is not the owner', () => {
    expect(showOnlineStep({ offer: pending, syncServer: SERVER, owner: true })).toBe(false);
    expect(showOnlineStep({ offer: pending, syncServer: undefined, owner: false })).toBe(false);
  });
  it('not after an answer', () => {
    for (const state of ['skipped', 'dismissed', 'done'] as const) expect(showOnlineStep({ offer: { ...pending, state }, syncServer: undefined, owner: true })).toBe(false);
  });
});

describe('showOnlineReminder', () => {
  const offer: OnlineOffer = { state: 'skipped', since: '2026-11-01' };
  const base = { offer, syncServer: undefined, owner: true, canGoOnline: true, animals: 0, today: '2026-11-02' };
  it('waits until the register is worth losing: 10 animals or 14 days', () => {
    expect(showOnlineReminder(base)).toBe(false);
    expect(showOnlineReminder({ ...base, animals: 9 })).toBe(false);
    expect(showOnlineReminder({ ...base, animals: 10 })).toBe(true);
    expect(showOnlineReminder({ ...base, today: '2026-11-14' })).toBe(false);
    expect(showOnlineReminder({ ...base, today: '2026-11-15' })).toBe(true);
  });
  it('only after a skip at setup, never after a second no or once online', () => {
    const ready = { ...base, animals: 50 };
    expect(showOnlineReminder(ready)).toBe(true);
    for (const state of ['pending', 'dismissed', 'done'] as const) expect(showOnlineReminder({ ...ready, offer: { ...offer, state } })).toBe(false);
    expect(showOnlineReminder({ ...ready, offer: undefined })).toBe(false);
    expect(showOnlineReminder({ ...ready, syncServer: SERVER })).toBe(false);
  });
  it('not for someone who is not the owner, nor when going online is not possible now', () => {
    const ready = { ...base, animals: 50 };
    expect(showOnlineReminder({ ...ready, owner: false })).toBe(false);
    expect(showOnlineReminder({ ...ready, canGoOnline: false })).toBe(false);
  });
});

describe('skipped', () => {
  it('a first no waits for the reminder, a no after the reminder is final', () => {
    expect(skipped({ state: 'pending', since: '2026-11-01' }).state).toBe('skipped');
    expect(skipped({ state: 'pending', since: '2026-11-01', reminded: true }).state).toBe('dismissed');
  });
});
