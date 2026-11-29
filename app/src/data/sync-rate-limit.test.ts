// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError } from './api.ts';
import { FarmsManager } from './farms.ts';
import { MemoryFileStore } from './files.ts';
import { BUILT_IN_MODULES } from './modules.ts';
import { openSqlJs } from './sql.ts';
import { SyncEngine } from './sync.ts';

const SERVER = 'https://farm.example';

/** What a server answers when a client sends too many requests. */
const limited = (retryAfter?: string) => () =>
  Promise.resolve(
    new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'Too many requests; try again later' } }), {
      status: 429,
      headers: { 'Content-Type': 'application/json', ...(retryAfter ? { 'Retry-After': retryAfter } : {}) },
    }),
  );

describe('rate limits', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reads Retry-After into the error', async () => {
    const err = await new ApiClient(SERVER, 'tok', limited('120')).me().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 429, code: 'rate_limited', retryAfterMs: 120_000 });
    const noHeader = await new ApiClient(SERVER, 'tok', limited()).me().catch((e: unknown) => e);
    expect((noHeader as ApiError).retryAfterMs).toBeUndefined();
  });

  it('holds automatic syncs back as long as the server asks', async () => {
    const farms = new FarmsManager({ openDb: (data) => openSqlJs(data), files: new MemoryFileStore(), modules: BUILT_IN_MODULES });
    await farms.init();
    const store = farms.current!;
    await store.setupFarm({ name: 'Online', country: 'fr', species: ['goat'], owner: { name: 'Alex' } });
    const alex = store.getSnapshot().currentUser!;
    await farms.addAccount({ server: SERVER, user_id: 'acc-alex', email: 'alex@example.org', display_name: 'Alex', token: 'secret' });
    await store.linkProfile(alex.id, 'acc-alex', { role: 'owner' });
    store.setSyncValue('server', SERVER);
    await store.saveSync();

    let now = Date.parse('2026-11-29T10:00:00Z');
    const sync = new SyncEngine(farms, limited('120'), () => new Date(now));
    const delays: number[] = [];
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((_fn: () => void, ms?: number) => {
      delays.push(ms ?? 0);
      return 0;
    }) as typeof setTimeout);

    await sync.sync();
    expect(sync.getStatus()).toMatchObject({ state: 'error', error: 'rate_limited' });
    expect(delays.at(-1)).toBe(120_000);

    // Recording something soon after doesn't send it before the wait is over.
    now += 20_000;
    sync.schedule(3000);
    expect(delays.at(-1)).toBe(100_000);
    // Past it, the usual delay.
    now += 200_000;
    sync.schedule(3000);
    expect(delays.at(-1)).toBe(3000);
  });
});
