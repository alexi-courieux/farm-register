// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Sync with the server (ADR 0010): sign-in, putting a farm on a server or joining one, then
 * push, pull, names and files for the open farm. Recording never waits for any of this
 * (invariant 3): it runs in the background and only ever reads and marks the local log.
 */
import type { FarmEvent, Membership } from '@farm-register/core';
import { ApiClient, ApiError, NetworkError, normalizeServerUrl, type FarmAccess, type Fetch } from './api.ts';
import { accountsOn, type Account } from './device.ts';
import type { FarmsManager } from './farms.ts';
import type { Farm, FarmStore, LocalUser } from './farm-store.ts';
import { getPasskey } from './passkeys.ts';

export interface SyncStatus {
  state: 'off' | 'idle' | 'syncing' | 'offline' | 'error';
  last_sync_at?: string;
  /** An error code (ApiError code or a sync code such as `no_account`). */
  error?: string;
  /** Authors whose entries are waiting for someone to sign in on this device. */
  waiting: readonly string[];
}

/** A sign-in started: the code was emailed. */
export interface PendingSignIn {
  server: string;
  login_id: string;
  email: string;
  invitation?: string;
}

/** What a sync of every farm on the device did (counts only: it is reported to the Android job). */
export interface AllFarmsResult {
  /** Farms on a server. */
  farms: number;
  synced: number;
  offline: number;
  failed: number;
}

const PUSH_BATCH = 500;
const IMPORT_BATCH = 2000;
const PERIODIC_MS = 5 * 60_000;

export const toMembership = (a: Pick<FarmAccess, 'role' | 'scopes' | 'valid_from' | 'valid_until'>): Membership => ({
  role: a.role,
  scopes: a.scopes,
  ...(a.valid_from ? { valid_from: a.valid_from } : {}),
  ...(a.valid_until ? { valid_until: a.valid_until } : {}),
});

/** The farm details every device needs, as sent to the server (ADR 0010). */
export function farmSettings(farm: Farm): Record<string, unknown> {
  return {
    country: farm.country,
    ...(farm.holding_number ? { holding_number: farm.holding_number } : {}),
    ...(farm.address ? { address: farm.address } : {}),
    ...(farm.holder ? { holder: farm.holder } : {}),
  };
}

function farmFromServer(access: FarmAccess): Farm {
  const s = (access.farm.settings ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof s[k] === 'string' && s[k] ? { [k]: s[k] as string } : {});
  return { id: access.farm.id, name: access.farm.name, country: typeof s['country'] === 'string' ? s['country'] : 'fr', ...str('holding_number'), ...str('address'), ...str('holder') };
}

function devicePlatform(): string {
  const cap = (globalThis as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  return cap?.getPlatform?.() ?? 'web';
}

export function deviceName(): string {
  const platform = devicePlatform();
  if (platform === 'android') return 'Android';
  if (platform === 'ios') return 'iPhone/iPad';
  const ua = globalThis.navigator?.userAgent ?? '';
  const browser = /Firefox\//.test(ua) ? 'Firefox' : /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} (${os})` : browser;
}

export class SyncEngine {
  private status: SyncStatus = { state: 'off', waiting: [] };
  private listeners = new Set<() => void>();
  private running?: Promise<void>;
  private again = false;
  private timer?: ReturnType<typeof setTimeout>;
  /** The server said it gets too many requests (429): no automatic sync before this time (ms). */
  private holdUntil = 0;
  private stopRecordWatch?: () => void;

  constructor(
    private readonly farms: FarmsManager,
    private readonly fetchImpl?: Fetch,
    private readonly now: () => Date = () => new Date(),
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getStatus = (): SyncStatus => this.status;

  private setStatus(patch: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const l of this.listeners) l();
  }

  api(server: string, token?: string): ApiClient {
    const c = new ApiClient(server, undefined, this.fetchImpl);
    return token ? c.withToken(token) : c;
  }

  // --- Triggers ---------------------------------------------------------------------------

  /** Syncs at start, when the connection comes back, on return to the app, after recording, and every few minutes. */
  start(): () => void {
    const soon = () => this.schedule(500);
    const onVisible = () => {
      if (globalThis.document?.visibilityState === 'visible') soon();
    };
    globalThis.addEventListener?.('online', soon);
    globalThis.document?.addEventListener('visibilitychange', onVisible);
    const interval = setInterval(() => {
      if (globalThis.document?.visibilityState !== 'hidden') this.schedule(0);
    }, PERIODIC_MS);
    const unsubscribe = this.farms.subscribe(() => this.watchStore());
    this.watchStore();
    soon();
    return () => {
      globalThis.removeEventListener?.('online', soon);
      globalThis.document?.removeEventListener('visibilitychange', onVisible);
      clearInterval(interval);
      unsubscribe();
      this.stopRecordWatch?.();
    };
  }

  private watched?: FarmStore;
  private watchStore(): void {
    const store = this.farms.current;
    if (store === this.watched) return;
    this.stopRecordWatch?.();
    this.watched = store;
    this.stopRecordWatch = store?.onRecord(() => this.schedule(3000));
    this.setStatus({ state: 'off', waiting: [], error: undefined });
    this.schedule(200);
  }

  schedule(delayMs = 3000): void {
    if (this.timer) clearTimeout(this.timer);
    delayMs = Math.max(delayMs, this.holdUntil - this.now().getTime());
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.sync();
    }, delayMs);
  }

  /** Syncs the open farm now. Calls made while a sync runs make it run once more after. */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.syncOnce();
      } while (this.again);
    })().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  /**
   * Syncs every farm of this device that is on a server: what was recorded is sent, then what
   * others recorded is fetched. Run by the Android background job (ADR 0011), with the app open
   * in the background or not started. The open farm goes through `sync()`, so it never runs twice
   * at once.
   */
  async syncAllFarms(): Promise<AllFarmsResult> {
    const result: AllFarmsResult = { farms: 0, synced: 0, offline: 0, failed: 0 };
    // The server asked this engine to wait (429): the next run will do.
    if (this.now().getTime() < this.holdUntil) return result;
    const current = this.farms.current;
    const currentId = current?.getSnapshot().farm?.id;
    // A farm removed during the loop replaces the device record: this list stays as it was.
    for (const entry of this.farms.device.farms) {
      const store = entry.id === currentId ? current : await this.farms.storeFor(entry.id);
      const snap = store?.getSnapshot();
      if (!store || snap?.status !== 'ready' || !snap.syncServer) continue;
      result.farms++;
      if (store === current) {
        await this.sync();
        const state = this.status.state;
        if (state === 'offline') result.offline++;
        else if (state === 'error') result.failed++;
        else result.synced++;
        continue;
      }
      try {
        // Checked again inside: the farm may have been removed meanwhile.
        const done = await this.exclusive(store, async () => (store.getSnapshot().syncServer ? (await this.syncStore(store), true) : false));
        if (done) result.synced++;
      } catch (e) {
        if (e instanceof NetworkError) result.offline++;
        else result.failed++;
      }
    }
    if (this.farms.device.signed_out?.length) await this.applySignOuts().catch(() => undefined);
    return result;
  }

  private lastOthersCheck = 0;
  private storeRuns = new Map<FarmStore, Promise<unknown>>();

  /**
   * Runs `fn` alone on this farm's database: a sync, the check of a farm that isn't open, or its
   * removal never interleave (the background job syncs farms the app may be syncing too).
   */
  private exclusive<T>(store: FarmStore, fn: () => Promise<T>): Promise<T> {
    const previous = this.storeRuns.get(store) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(fn);
    const settled = run.catch(() => undefined);
    this.storeRuns.set(store, settled);
    void settled.then(() => {
      if (this.storeRuns.get(store) === settled) this.storeRuns.delete(store);
    });
    return run;
  }

  /**
   * Farms on this device that aren't open: a member removed from one (a vet's former client)
   * must lose its copy without opening it. Checked at most every 30 minutes.
   */
  private async checkOtherFarms(): Promise<void> {
    const now = this.now().getTime();
    if (now - this.lastOthersCheck < 30 * 60_000) return;
    this.lastOthersCheck = now;
    const current = this.farms.current?.getSnapshot().farm?.id;
    for (const entry of this.farms.device.farms) {
      if (entry.id === current) continue;
      const store = await this.farms.storeFor(entry.id);
      if (!store) continue;
      const reached = await this.exclusive(store, () => this.checkFarm(entry, store));
      if (!reached) return;
    }
  }

  /**
   * An account's token answered `device_signed_out` during the run of `holding` (whose lock the
   * caller holds): its owner signed this device out for good (a lost phone). The account is
   * forgotten and marked; `holding` is decided now, the other farms by `applySignOuts` once no
   * farm's lock is held (taking another farm's lock here could deadlock). True when `holding` was
   * deleted.
   */
  private async deviceSignedOut(server: string, userId: string, holding: FarmStore): Promise<boolean> {
    await this.farms.markSignedOut(server, userId);
    const id = holding.getSnapshot().farm?.id;
    const removed = id ? (await this.decideSignedOut(id, holding, server, userId)) === 'removed' : false;
    queueMicrotask(() => void this.applySignOuts().catch(() => undefined));
    return removed;
  }

  /**
   * One farm, for an account signed out from another device: deleted when that account linked it
   * and no other account on this device reaches it. Run under the farm's lock.
   */
  private async decideSignedOut(farmId: string, store: FarmStore, server: string, userId: string): Promise<'removed' | 'kept' | 'not_ready'> {
    const snap = store.getSnapshot();
    if (snap.status === 'loading' || snap.status === 'error') return 'not_ready';
    if (snap.status !== 'ready' || snap.syncServer !== server || !snap.users.some((u) => u.account_id === userId)) return 'kept';
    const others = accountsOn(this.farms.device, server).filter((a) => a.user_id !== userId);
    if (others.some((a) => snap.users.some((u) => u.account_id === a.user_id))) return 'kept';
    await this.farms.removeFarm(farmId, 'device_signed_out');
    return 'removed';
  }

  private signOutRun: Promise<void> | undefined;

  /**
   * Deletes the farms of accounts marked signed out (see `deviceSignedOut`), one farm's lock at a
   * time and never inside another. A mark stays until every farm was decided, so a farm that
   * couldn't be opened is tried again at the next sync, after a restart too.
   */
  private applySignOuts(): Promise<void> {
    this.signOutRun ??= (async () => {
      for (const mark of this.farms.device.signed_out ?? []) {
        let done = true;
        for (const entry of this.farms.device.farms) {
          const store = await this.farms.storeFor(entry.id);
          if (!store) continue;
          const outcome = await this.exclusive(store, () =>
            this.farms.device.farms.some((f) => f.id === entry.id) ? this.decideSignedOut(entry.id, store, mark.server, mark.user_id) : Promise.resolve('kept' as const),
          );
          if (outcome === 'not_ready') done = false;
        }
        if (done) await this.farms.clearSignedOut(mark.server, mark.user_id);
      }
    })().finally(() => {
      this.signOutRun = undefined;
    });
    return this.signOutRun;
  }

  /** One farm that isn't open: removed from it, or the farm removed from the server? False when offline. */
  private async checkFarm(entry: { id: string; name: string }, store: FarmStore): Promise<boolean> {
    const snap = store.getSnapshot();
    if (snap.status !== 'ready' || !snap.syncServer) return true;
    const accounts = accountsOn(this.farms.device, snap.syncServer).filter((a) => snap.users.some((u) => u.account_id === a.user_id));
    if (!accounts.length) return true;
    let revoked = 0;
    let gone = 0;
    for (const a of accounts) {
      try {
        await this.api(snap.syncServer, a.token).getFarm(entry.id);
      } catch (e) {
        if (e instanceof ApiError && e.code === 'device_signed_out') {
          if (await this.deviceSignedOut(snap.syncServer, a.user_id, store)) return true;
        } else if (e instanceof ApiError && e.code === 'farm_access_revoked') revoked++;
        else if (e instanceof ApiError && e.code === 'not_found') gone++;
        else if (!(e instanceof ApiError)) return false;
      }
    }
    if (revoked === accounts.length) await this.farms.removeFarm(entry.id, 'farm_removed');
    else if (gone === accounts.length) {
      // Removed from the server by its owner: an owner keeps it here, a member's copy goes.
      if (snap.users.some((u) => u.account_id && u.access?.role === 'owner')) {
        await store.detachFromServer();
        this.farms.notify('farm_offline', entry.name);
      } else await this.farms.removeFarm(entry.id, 'farm_deleted_online');
    }
    return true;
  }

  private async syncOnce(): Promise<void> {
    if (this.farms.device.signed_out?.length) await this.applySignOuts().catch(() => undefined);
    void this.checkOtherFarms().catch(() => undefined);
    const store = this.farms.current;
    const snap = store?.getSnapshot();
    if (!store || snap?.status !== 'ready' || !snap.syncServer) {
      this.setStatus({ state: 'off', waiting: [], error: undefined });
      return;
    }
    this.setStatus({ state: 'syncing' });
    try {
      const waiting = await this.exclusive(store, () => this.syncStore(store));
      this.setStatus({ state: store.getSnapshot().syncServer ? 'idle' : 'off', error: undefined, waiting, last_sync_at: this.now().toISOString() });
    } catch (e) {
      if (e instanceof NetworkError) this.setStatus({ state: 'offline', error: undefined });
      else this.setStatus({ state: 'error', error: e instanceof ApiError ? e.code : 'sync_failed' });
      if (e instanceof ApiError && e.status === 429) {
        // Wait as long as the server asks (a minute if it doesn't say), then try again on our own.
        const waitMs = Math.min(e.retryAfterMs ?? 60_000, 60 * 60_000);
        this.holdUntil = this.now().getTime() + waitMs;
        this.schedule(waitMs);
      }
    }
    // Started inside the farm's run if its account was signed out: finished here, lock released.
    if (this.farms.device.signed_out?.length) await this.applySignOuts().catch(() => undefined);
  }

  // --- One sync of one farm ------------------------------------------------------------------

  /** Returns the authors whose entries wait for someone to sign in on this device. */
  private async syncStore(store: FarmStore): Promise<string[]> {
    const snap = store.getSnapshot();
    const farm = snap.farm as Farm;
    const server = snap.syncServer as string;
    const accounts = accountsOn(this.farms.device, server);
    const tokenOf = (userId: string) => accounts.find((a) => a.user_id === userId);

    // 1. Each signed-in person's access, as the server sees it now.
    const reachable: { account: Account; access: FarmAccess; user: LocalUser }[] = [];
    let revoked = 0;
    let expired = 0;
    let gone = 0;
    for (const user of snap.users) {
      const account = user.account_id ? tokenOf(user.account_id) : undefined;
      if (!account) continue;
      try {
        const access = await this.api(server, account.token).getFarm(farm.id);
        await store.setAccess(account.user_id, toMembership(access));
        reachable.push({ account, access, user });
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        if (e.code === 'device_signed_out') {
          if (await this.deviceSignedOut(server, account.user_id, store)) return [];
        } else if (e.code === 'unauthenticated') await this.farms.removeAccount(server, account.user_id);
        else if (e.code === 'not_found') gone++;
        else if (e.code === 'farm_access_revoked') {
          revoked++;
          await store.setAccess(account.user_id, { ...(user.access ?? { role: user.role }), revoked_at: this.now().toISOString() });
        } else if (e.code === 'farm_access_expired') {
          expired++;
          // The server is the authority on time: end the access here now, even if this device's clock disagrees.
          const nowIso = this.now().toISOString();
          const until = user.access?.valid_until;
          if (!until || Date.parse(until) > Date.parse(nowIso)) await store.setAccess(account.user_id, { ...(user.access ?? { role: user.role }), valid_until: nowIso });
        } else throw e;
      }
    }
    if (gone && !reachable.length && !revoked && !expired) {
      // The owner removed the farm from the server. An owner's device keeps the register as a
      // farm on this device only; a member's device deletes its copy, as for a removed member.
      const owner = snap.users.some((u) => u.account_id && u.access?.role === 'owner' && !u.access.revoked_at);
      if (owner) {
        await store.detachFromServer();
        this.farms.notify('farm_offline', farm.name);
      } else await this.farms.removeFarm(farm.id, 'farm_deleted_online');
      return [];
    }
    if (revoked && !reachable.length && !expired) {
      // Removed from the farm, or this device was blocked: its copy goes (ADR 0010).
      await this.farms.removeFarm(farm.id, 'farm_removed');
      return [];
    }
    const main = reachable.find((r) => r.access.scopes.includes('register.read')) ?? reachable[0];
    if (main) store.remoteAttachment = (id) => this.api(server, main.account.token).getAttachment(farm.id, id);

    // 2. Farm details and modules: ours if changed here, else the server's.
    await this.syncSettings(store, reachable);

    // 3. Push what was recorded here, in recording order.
    const waiting = await this.push(store, reachable);

    // 4. Pull what others recorded, then their names.
    if (main && main.access.scopes.includes('register.read')) {
      const api = this.api(server, main.account.token);
      let since = Number(store.syncValue('cursor') ?? 0);
      for (;;) {
        const page = await api.pull(farm.id, since);
        await store.addPulled(page.events.map((p) => p.event as unknown as FarmEvent), page.last_seq);
        since = page.last_seq;
        if (!page.more) break;
      }
      const [members, authors] = await Promise.all([api.members(farm.id), api.authors(farm.id)]);
      const names = new Map<string, { id: string; name: string; user_id?: string }>();
      for (const m of members) names.set(m.user_id, { id: m.user_id, name: m.display_name || m.email || '?', user_id: m.user_id });
      for (const a of authors) names.set(a.author_id, { id: a.author_id, name: a.name, ...(a.user_id ? { user_id: a.user_id } : {}) });
      await store.setKnownAuthors([...names.values()]);
    }

    // 5. Files of accepted events.
    for (const file of store.attachmentsToUpload()) {
      const by = tokenOf(file.author) ?? this.ownerOf(reachable)?.account;
      if (!by) continue;
      const blob = await store.getAttachment(file.id);
      if (!blob) continue;
      try {
        await this.api(server, by.token).putAttachment(farm.id, file.id, blob, file.media_type);
        await store.markUploaded(file.id);
      } catch (e) {
        if (e instanceof NetworkError) throw e;
        // A conflict (other bytes under this id) or a refusal: leave it, the event is safe.
      }
    }
    return waiting;
  }

  private ownerOf<T extends { access: FarmAccess }>(reachable: readonly T[]): T | undefined {
    return reachable.find((r) => r.access.role === 'owner' && r.access.scopes.includes('farm.settings') && r.access.scopes.includes('members.manage'));
  }

  private async syncSettings(store: FarmStore, reachable: readonly { account: Account; access: FarmAccess }[]): Promise<void> {
    const snap = store.getSnapshot();
    const farm = snap.farm as Farm;
    const server = snap.syncServer as string;
    const manager = reachable.find((r) => r.access.scopes.includes('farm.settings'));
    if (store.syncValue('settings_dirty') && manager) {
      const api = this.api(server, manager.account.token);
      await api.updateFarm(farm.id, { name: farm.name, settings: farmSettings(farm) });
      await this.putModules(api, store);
      store.setSyncValue('settings_dirty', undefined);
      await store.saveSync();
      return;
    }
    if (store.syncValue('settings_dirty')) return;
    const any = reachable[0];
    if (!any) return;
    const modules = await this.api(server, any.account.token).modules(farm.id);
    const remote = farmFromServer(any.access);
    await store.applyRemoteFarm(
      { name: remote.name, ...(any.access.farm.settings ? { country: remote.country, holding_number: remote.holding_number, address: remote.address, holder: remote.holder } : {}) },
      modules.length ? modules.filter((m) => m.enabled).map((m) => m.module_id) : undefined,
    );
  }

  private async putModules(api: ApiClient, store: FarmStore): Promise<void> {
    const snap = store.getSnapshot();
    const farmId = (snap.farm as Farm).id;
    const enabled = new Set(snap.enabledModules);
    const remote = await api.modules(farmId);
    for (const m of snap.modules) await api.putModule(farmId, m.id, { version: m.version, enabled: true, manifest: JSON.parse(JSON.stringify(m)) as unknown });
    for (const r of remote) {
      if (r.enabled && !enabled.has(r.module_id)) await api.putModule(farmId, r.module_id, { version: r.version, enabled: false, manifest: r.manifest });
    }
  }

  /**
   * Sends unsent events in recording order, in runs that one token can send: a person's own
   * events with their token, events authored by a profile without an account with an owner's
   * import. Stops at the first event nobody signed in here can send.
   */
  private async push(store: FarmStore, reachable: readonly { account: Account; access: FarmAccess }[]): Promise<string[]> {
    const snap = store.getSnapshot();
    const farm = snap.farm as Farm;
    const server = snap.syncServer as string;
    const accounts = accountsOn(this.farms.device, server);
    const owner = this.ownerOf(reachable)?.account;
    const pending = store.pendingEvents();
    type Run = { mode: 'push' | 'import'; account: Account; events: FarmEvent[] };
    const runs: Run[] = [];
    let blockedBy: string | undefined;
    for (const e of pending) {
      const own = accounts.find((a) => a.user_id === e.author);
      // A device profile's own id (not an account's): sent by an owner's import (ADR 0010).
      const isProfile = !own && snap.users.some((u) => u.id === e.author && u.id !== u.account_id);
      const cred: Omit<Run, 'events'> | undefined = own ? { mode: 'push', account: own } : isProfile && owner ? { mode: 'import', account: owner } : undefined;
      if (!cred) {
        blockedBy = e.author;
        break;
      }
      const last = runs.at(-1);
      const limit = cred.mode === 'push' ? PUSH_BATCH : IMPORT_BATCH;
      if (last && last.mode === cred.mode && last.account === cred.account && last.events.length < limit) last.events.push(e);
      else runs.push({ ...cred, events: [e] });
    }

    const named = new Set(JSON.parse(store.syncValue('authors_sent') ?? '[]') as string[]);
    for (const run of runs) {
      const api = this.api(server, run.account.token);
      if (run.mode === 'import') {
        // Name the profiles first, so every device shows who recorded these.
        for (const author of new Set(run.events.map((e) => e.author))) {
          if (named.has(author)) continue;
          const profile = snap.users.find((u) => u.id === author);
          if (!profile) continue;
          await api.putAuthor(farm.id, author, { name: profile.name, ...(profile.account_id ? { user_id: profile.account_id } : {}) });
          named.add(author);
          store.setSyncValue('authors_sent', JSON.stringify([...named]));
        }
      }
      try {
        const res = run.mode === 'push' ? await api.push(farm.id, run.events) : await api.importEvents(farm.id, run.events);
        await store.applyResults(res.results);
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 403) throw e;
        if (e.code === 'farm_access_revoked' || e.code === 'farm_access_expired') {
          // This person can never send these any more: they go to the review list, and the
          // rest of the farm keeps syncing (a removed employee mustn't block everyone).
          await store.applyResults(run.events.map((ev) => ({ id: ev.id, status: 'rejected' as const, reason: e.code })));
          continue;
        }
        // An owner with custom access can't import: wait for a full owner, keeping the order.
        return [run.events[0]?.author ?? ''];
      }
    }
    return blockedBy ? [blockedBy] : [];
  }

  // --- Accounts ----------------------------------------------------------------------------

  async signInStart(serverInput: string, email: string, options: { language?: 'en' | 'fr'; invitation?: string } = {}): Promise<PendingSignIn> {
    const server = normalizeServerUrl(serverInput);
    if (!server) throw new ApiError(0, 'invalid_server', 'Not a server address');
    const res = await this.api(server).emailStart({ email: email.trim(), ...(options.language ? { language: options.language } : {}), ...(options.invitation ? { invitation: options.invitation } : {}) });
    return { server, login_id: res.login_id, email: email.trim(), ...(options.invitation ? { invitation: options.invitation } : {}) };
  }

  async signInFinish(pending: PendingSignIn, code: string, displayName?: string): Promise<Account> {
    const session = await this.api(pending.server).emailVerify({
      login_id: pending.login_id,
      code: code.replace(/\s+/g, ''),
      device: { id: this.farms.device.device_id, name: deviceName(), platform: devicePlatform() },
      ...(displayName?.trim() ? { display_name: displayName.trim() } : {}),
      ...(pending.invitation ? { invitation: pending.invitation } : {}),
    });
    const account: Account = { server: pending.server, user_id: session.user.id, email: session.user.email, display_name: session.user.display_name, token: session.token };
    await this.farms.addAccount(account);
    return account;
  }

  /** Signs in with a passkey of this server (ADR 0015). It never creates an account. */
  async signInWithPasskey(serverInput: string): Promise<Account> {
    const server = normalizeServerUrl(serverInput);
    if (!server) throw new ApiError(0, 'invalid_server', 'Not a server address');
    const api = this.api(server);
    const challenge = await api.passkeyStart();
    const credential = await getPasskey(challenge.options);
    const session = await api.passkeyVerify({ challenge_id: challenge.challenge_id, credential, device: { id: this.farms.device.device_id, name: deviceName(), platform: devicePlatform() } });
    const account: Account = { server, user_id: session.user.id, email: session.user.email, display_name: session.user.display_name, token: session.token };
    await this.farms.addAccount(account);
    return account;
  }

  async signOut(account: Account): Promise<void> {
    try {
      await this.api(account.server, account.token).logout();
    } catch {
      // Offline or already signed out: forget the token here anyway.
    }
    await this.farms.removeAccount(account.server, account.user_id);
  }

  // --- Putting a farm on a server, joining one -------------------------------------------------

  /**
   * Puts the open farm on the server, owned by `account`, linked to the profile `profileId`
   * (the owner who signed in). Everything recorded so far is then sent by the first sync.
   */
  async connectFarm(store: FarmStore, account: Account, profileId: string): Promise<void> {
    const snap = store.getSnapshot();
    const farm = snap.farm as Farm;
    const api = this.api(account.server, account.token);
    let access: FarmAccess;
    try {
      access = await api.createFarm({ id: farm.id, name: farm.name, settings: farmSettings(farm) });
    } catch (e) {
      // Already there (a second try after a failure): fine if this account can open it.
      if (!(e instanceof ApiError) || e.code !== 'farm_exists') throw e;
      access = await api.getFarm(farm.id);
    }
    await this.putModules(api, store);
    const profile = snap.users.find((u) => u.id === profileId);
    if (profile && profile.id !== account.user_id) await api.putAuthor(farm.id, profile.id, { name: profile.name, user_id: account.user_id });
    await store.linkProfile(profileId, account.user_id, toMembership(access));
    store.setSyncValue('server', account.server);
    store.setSyncValue('authors_sent', JSON.stringify(profile ? [profile.id] : []));
    await store.saveSync();
    await this.sync();
  }

  /**
   * Removes the farm from the server for everyone (a full owner, who typed its name). Everything
   * is fetched first, so this device keeps the whole register, as a farm on this device only.
   */
  async removeOnline(store: FarmStore, account: Account, confirmName: string): Promise<void> {
    const farm = store.getSnapshot().farm as Farm;
    await this.sync();
    if (this.status.state !== 'idle') throw new NetworkError(this.status.error ?? 'sync_failed');
    await this.api(account.server, account.token).deleteFarm(farm.id, confirmName);
    await store.detachFromServer();
    this.setStatus({ state: 'off', waiting: [], error: undefined });
  }

  /** The farms an account can open that aren't on this device yet. */
  async farmsToJoin(account: Account): Promise<FarmAccess[]> {
    const me = await this.api(account.server, account.token).me();
    const here = new Set(this.farms.device.farms.map((f) => f.id));
    return me.farms.filter((f) => !here.has(f.farm.id));
  }

  /** Accepts an invitation (a token or a link holding one) with a signed-in account. */
  async acceptInvitation(account: Account, tokenOrLink: string): Promise<FarmAccess> {
    const m = /[?&#](?:token|invitation)=([^&#\s]+)/.exec(tokenOrLink);
    const token = m?.[1] ? decodeURIComponent(m[1]) : tokenOrLink.trim();
    return this.api(account.server, account.token).acceptInvitation(token);
  }

  /** Downloads a farm the account belongs to into a new database of this device, and opens it. */
  async joinFarm(account: Account, access: FarmAccess): Promise<void> {
    const api = this.api(account.server, account.token);
    const full = await api.getFarm(access.farm.id);
    const modules = (await api.modules(access.farm.id)).filter((m) => m.enabled).map((m) => m.module_id);
    const store = this.farms.current?.getSnapshot().status === 'needs_setup' ? (this.farms.current as FarmStore) : await this.farms.startNew();
    await store.setupFromServer({ farm: farmFromServer(full), modules, account: { id: account.user_id, name: account.display_name || account.email }, access: toMembership(full), server: account.server });
    await this.sync();
  }

  /**
   * Shared phone: someone signs in on this device for a farm they already belong to. They get a
   * profile here (or their existing one is linked), and record with their own account.
   */
  async addPerson(store: FarmStore, account: Account): Promise<LocalUser> {
    const farm = store.getSnapshot().farm as Farm;
    const access = await this.api(account.server, account.token).getFarm(farm.id);
    const user = await store.addAccountProfile({ id: account.user_id, name: account.display_name || account.email }, toMembership(access));
    this.schedule(0);
    return user;
  }

  /**
   * Gives a device profile an account (Marie on the shared phone): an owner invites the
   * address with the profile's role, and the server emails Marie a sign-in code.
   */
  async startProfileLink(store: FarmStore, manager: Account, profileId: string, email: string, language?: 'en' | 'fr'): Promise<PendingSignIn> {
    const snap = store.getSnapshot();
    const farm = snap.farm as Farm;
    const profile = snap.users.find((u) => u.id === profileId);
    if (!profile) throw new ApiError(0, 'not_found', 'No such profile');
    const invitation = await this.api(manager.server, manager.token).invite(farm.id, { email: email.trim(), role: profile.role, ...(language ? { language } : {}) });
    return this.signInStart(manager.server, email, { ...(language ? { language } : {}), invitation: invitation.token });
  }

  /** Finishes the link with the code Marie received: her account joins the farm and takes over the profile. */
  async finishProfileLink(store: FarmStore, manager: Account, profileId: string, pending: PendingSignIn, code: string): Promise<void> {
    const snap = store.getSnapshot();
    const farm = snap.farm as Farm;
    const profile = snap.users.find((u) => u.id === profileId);
    const account = await this.signInFinish(pending, code, profile?.name);
    const api = this.api(account.server, account.token);
    let access: FarmAccess;
    try {
      access = await api.acceptInvitation(pending.invitation ?? '');
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'already_member') throw e;
      access = await api.getFarm(farm.id);
    }
    if (profile && profile.id !== account.user_id) await this.api(manager.server, manager.token).putAuthor(farm.id, profile.id, { name: profile.name, user_id: account.user_id });
    await store.linkProfile(profileId, account.user_id, toMembership(access));
    this.schedule(0);
  }
}
