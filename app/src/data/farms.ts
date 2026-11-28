// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The farms on this device, each in its own database (ADR 0010), and the one open now. A vet or
 * an advisor can hold several farms and switch between them; the shared phone usually has one.
 */
import { uuidv7 } from '@farm-register/core';
import type { ModuleManifest } from '@farm-register/module-sdk';
import type { SecretStore } from './secrets.ts';
import { loadDevice, saveDevice, type Account, type DeviceRecord, type FarmEntry, type OnlineOffer } from './device.ts';
import { FarmStore } from './farm-store.ts';
import type { FileStore } from './files.ts';
import type { SqlDriver } from './sql.ts';

export interface FarmsSnapshot {
  status: 'loading' | 'ready' | 'error';
  error?: string;
  device: DeviceRecord;
  /** The farm open now. Its status is `needs_setup` while a new farm is being set up or joined. */
  store?: FarmStore;
  /** The farm that was open before "Add a farm", to go back to. */
  previousFarm?: string;
  /** Why a farm disappeared from this device (access removed on the server). */
  /**
   * Why a farm changed on this device: access removed on the server, or the farm removed from
   * the server by its owner (deleted here for a member, kept on this device only for an owner).
   */
  notice?: { kind: 'farm_removed' | 'farm_deleted_online' | 'farm_offline' | 'device_signed_out'; name: string };
  /** An invitation link the app was opened with: the join screen uses it. */
  invitation?: string;
}

export interface FarmsManagerOptions {
  openDb: (data?: Uint8Array) => Promise<SqlDriver>;
  files: FileStore;
  modules: readonly ModuleManifest[];
  now?: () => Date;
  /** Where account tokens are kept, if the device has a secure store (Android, ADR 0014). */
  secrets?: SecretStore;
}

const LEGACY_DB_KEY = 'db';

export class FarmsManager {
  private snapshot: FarmsSnapshot = { status: 'loading', device: { device_id: '', accounts: [], farms: [] } };
  private listeners = new Set<() => void>();
  private stores = new Map<string, FarmStore>();
  private unwatch?: () => void;

  constructor(private readonly options: FarmsManagerOptions) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): FarmsSnapshot => this.snapshot;

  private set(patch: Partial<FarmsSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const l of this.listeners) l();
  }

  get device(): DeviceRecord {
    return this.snapshot.device;
  }

  get current(): FarmStore | undefined {
    return this.snapshot.store;
  }

  /** Loads the device's farms. With an invitation (the app opened from a link), opens a new farm database to join it. */
  async init(invitation?: string): Promise<void> {
    try {
      const saved = await this.options.files.get('device');
      const device = await loadDevice(this.options.files, undefined, this.options.secrets);
      // A device set up before Phase 6 has one farm in the `db` key, with its own device id.
      if (!device.farms.length && (await this.options.files.get(LEGACY_DB_KEY)) instanceof Uint8Array) {
        const legacy = await this.openStore(LEGACY_DB_KEY, device.device_id);
        const farm = legacy.getSnapshot().farm;
        if (farm) {
          if (!saved) device.device_id = legacy.device;
          device.farms.push({ id: farm.id, name: farm.name, db_key: LEGACY_DB_KEY });
          device.current_farm = farm.id;
        }
      }
      this.set({ device });
      await this.writeDevice();
      const entry = device.farms.find((f) => f.id === device.current_farm) ?? device.farms[0];
      if (entry) await this.show(entry);
      if (!entry || invitation) await this.startNew();
      this.set({ status: 'ready', ...(invitation ? { invitation } : {}) });
    } catch (e) {
      this.set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    }
  }

  /**
   * For a sync while the app is closed (ADR 0011): reads the device record only. No farm is
   * shown and no new one is created; the farms synced are opened as the app opens them (the
   * hidden page runs the same code, so the same migrations).
   */
  async loadForBackground(): Promise<void> {
    this.set({ device: await loadDevice(this.options.files, undefined, this.options.secrets), status: 'ready' });
  }

  private async openStore(dbKey: string, deviceId: string): Promise<FarmStore> {
    let store = this.stores.get(dbKey);
    if (!store) {
      store = new FarmStore({ openDb: this.options.openDb, files: this.options.files, modules: this.options.modules, dbKey, deviceId, ...(this.options.now ? { now: this.options.now } : {}) });
      this.stores.set(dbKey, store);
      await store.init();
    }
    return store;
  }

  private async show(entry: FarmEntry): Promise<void> {
    const store = await this.openStore(entry.db_key, this.device.device_id);
    this.watch(store);
    this.set({ store, previousFarm: undefined });
    if (this.device.current_farm !== entry.id) await this.saveDevice({ ...this.device, current_farm: entry.id });
  }

  /** Keeps the farm list in step with the open farm (a farm just set up, a rename). */
  private watch(store: FarmStore): void {
    this.unwatch?.();
    const sync = () => {
      const farm = store.getSnapshot().farm;
      if (!farm) return;
      const known = this.device.farms.find((f) => f.id === farm.id);
      if (known && known.name === farm.name && this.device.current_farm === farm.id) return;
      const farms = known ? this.device.farms.map((f) => (f.id === farm.id ? { ...f, name: farm.name } : f)) : [...this.device.farms, { id: farm.id, name: farm.name, db_key: store.dbKey }];
      void this.saveDevice({ ...this.device, farms, current_farm: farm.id });
      if (!known) this.set({ previousFarm: undefined, invitation: undefined });
    };
    this.unwatch = store.subscribe(sync);
    sync();
  }

  async saveDevice(device: DeviceRecord): Promise<void> {
    this.set({ device });
    await this.writeDevice();
  }

  private writing: Promise<void> = Promise.resolve();

  /**
   * Writes the device record as it is now, one write at a time: with a secure store a write is
   * several steps, and an older write must never remove a token a newer one just added.
   */
  private writeDevice(): Promise<void> {
    const run = this.writing.catch(() => undefined).then(() => saveDevice(this.options.files, this.device, this.options.secrets));
    this.writing = run;
    return run;
  }

  /** The database of a farm of this device, opened if needed (without showing it). */
  async storeFor(farmId: string): Promise<FarmStore | undefined> {
    const entry = this.device.farms.find((f) => f.id === farmId);
    return entry ? this.openStore(entry.db_key, this.device.device_id) : undefined;
  }

  /** Opens another farm of this device. */
  async switchTo(farmId: string): Promise<void> {
    const entry = this.device.farms.find((f) => f.id === farmId);
    if (entry) await this.show(entry);
  }

  /** A new, empty database for setting up or joining another farm. */
  async startNew(): Promise<FarmStore> {
    const previous = this.snapshot.store?.getSnapshot().farm?.id;
    const store = await this.openStore(`db:${uuidv7()}`, this.device.device_id);
    this.watch(store);
    this.set({ store, ...(previous ? { previousFarm: previous } : {}) });
    return store;
  }

  /** Back to the farm that was open before "Add a farm". */
  async cancelNew(): Promise<void> {
    const previous = this.snapshot.previousFarm;
    if (previous) await this.switchTo(previous);
  }

  /** Deletes a farm from this device (its access was removed on the server). */
  async removeFarm(farmId: string, reason?: 'farm_removed' | 'farm_deleted_online' | 'device_signed_out'): Promise<void> {
    const entry = this.device.farms.find((f) => f.id === farmId);
    if (!entry) return;
    const store = await this.openStore(entry.db_key, this.device.device_id);
    await store.wipe();
    this.stores.delete(entry.db_key);
    const farms = this.device.farms.filter((f) => f.id !== farmId);
    const { current_farm: _current, ...rest } = this.device;
    await this.saveDevice({ ...rest, farms, ...(farms[0] ? { current_farm: farms[0].id } : {}) });
    if (reason) this.notify(reason, entry.name);
    if (this.snapshot.store === store) {
      if (farms[0]) await this.show(farms[0]);
      else await this.startNew();
    }
  }

  /** Shows a notice about a farm (see FarmsSnapshot.notice). */
  notify(kind: NonNullable<FarmsSnapshot['notice']>['kind'], name: string): void {
    // Several farms deleted for the same reason (a phone signed out): name them all.
    const shown = this.snapshot.notice;
    const names = shown?.kind === kind && !shown.name.split(', ').includes(name) ? `${shown.name}, ${name}` : name;
    this.set({ notice: { kind, name: names } });
  }

  dismissNotice(): void {
    this.set({ notice: undefined });
  }

  /** Records where the offer to save a farm online stands (ADR 0013). */
  async setOnlineOffer(farmId: string, offer: OnlineOffer): Promise<void> {
    if (!this.device.farms.some((f) => f.id === farmId)) return;
    await this.saveDevice({ ...this.device, farms: this.device.farms.map((f) => (f.id === farmId ? { ...f, online_offer: offer } : f)) });
  }

  async addAccount(account: Account): Promise<void> {
    const accounts = [...this.device.accounts.filter((a) => !(a.server === account.server && a.user_id === account.user_id)), account];
    await this.saveDevice({ ...this.device, accounts });
  }

  /** Notes that an account was signed out from another device: its farms are to be deleted. */
  async markSignedOut(server: string, userId: string): Promise<void> {
    const marks = (this.device.signed_out ?? []).filter((m) => !(m.server === server && m.user_id === userId));
    const accounts = this.device.accounts.filter((a) => !(a.server === server && a.user_id === userId));
    const unreadable = this.device.unreadable_accounts?.filter((a) => !(a.server === server && a.user_id === userId));
    await this.saveDevice({ ...this.device, accounts, ...(unreadable ? { unreadable_accounts: unreadable } : {}), signed_out: [...marks, { server, user_id: userId }] });
  }

  async clearSignedOut(server: string, userId: string): Promise<void> {
    const marks = (this.device.signed_out ?? []).filter((m) => !(m.server === server && m.user_id === userId));
    const { signed_out: _marks, ...rest } = this.device;
    await this.saveDevice({ ...rest, ...(marks.length ? { signed_out: marks } : {}) });
  }

  async removeAccount(server: string, userId: string): Promise<void> {
    const gone = (a: { server: string; user_id: string }) => a.server === server && a.user_id === userId;
    const unreadable = this.device.unreadable_accounts?.filter((a) => !gone(a));
    await this.saveDevice({ ...this.device, accounts: this.device.accounts.filter((a) => !gone(a)), ...(unreadable ? { unreadable_accounts: unreadable } : {}) });
  }
}
