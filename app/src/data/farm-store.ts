// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The farm's local data: event log, settings, local profiles and attachments, in
 * SQLite; current state projected from the log in memory. Everything recorded goes
 * through appendEvents(): permission check, validation, insert and re-projection,
 * with no network involved.
 */
import {
  authorizeEvent,
  createRegistry,
  createValidator,
  project,
  reminderDoneScope,
  uuidv7,
  type AttachmentRef,
  type EventValidator,
  type FarmEvent,
  type Membership,
  type ProjectionState,
  type Registry,
  type SubjectRef,
  type ValidationIssue,
} from '@farm-register/core';
import type { ModuleManifest } from '@farm-register/module-sdk';
import { ARCHIVE_FORMAT, ARCHIVE_VERSION, ArchiveError, readArchive, writeArchive, type ArchiveAttachment } from './archive.ts';
import type { FileStore } from './files.ts';
import { migrate } from './migrations.ts';
import type { SqlDriver } from './sql.ts';
import { toLocalIso } from './time.ts';

/**
 * Times a step with the User Timing API (`farm:<name>` entries): visible in the browser's
 * performance panel, and read by the device benchmark (`pnpm android:bench`).
 */
function measure<T>(name: string, fn: () => T): T {
  const start = performance.now();
  const done = () => void performance.measure(`farm:${name}`, { start });
  const result = fn();
  if (result instanceof Promise) return result.finally(done) as T;
  done();
  return result;
}

export interface Farm {
  id: string;
  name: string;
  country: string;
  holding_number?: string;
  /** Farm address and the holder's name and address, for the register's cover page (FR arrêté of 5 June 2000, art. 4). */
  address?: string;
  holder?: string;
}

export interface LocalUser {
  id: string;
  name: string;
  role: string;
  hasPin: boolean;
  disabled_at?: string;
  /** The server account this profile is linked to (ADR 0010): its events carry this id as author. */
  account_id?: string;
  /** The account's access to the farm, as the server last gave it (role, custom scopes, validity). */
  access?: Membership;
}

/** The author id a profile records with: its account's id once linked, else its own id. */
export const authorIdOf = (u: LocalUser): string => u.account_id ?? u.id;

/** The membership the app checks a profile's actions against (the server's, once linked). */
export const membershipOf = (u: LocalUser): Membership => u.access ?? { role: u.role };

/** An event the server refused: kept on the device, out of the register, until reviewed. */
export interface RejectedEvent {
  event: FarmEvent;
  reason: string;
  scope?: string;
  issues?: { code: string; message: string; path?: string }[];
  rejected_at: string;
}

/** A result of a push or an import, as the server gives it. */
export interface SyncResult {
  id?: string;
  status: 'accepted' | 'duplicate' | 'rejected';
  reason?: string;
  scope?: string;
  issues?: { code: string; message: string; path?: string }[];
}

export interface FarmSnapshot {
  status: 'loading' | 'needs_setup' | 'ready' | 'error';
  error?: string;
  farm?: Farm;
  enabledModules: readonly string[];
  /** Enabled modules' manifests, dependencies first. */
  modules: readonly ModuleManifest[];
  registry?: Registry;
  projection?: ProjectionState;
  /** The whole log, in recording order. */
  events: readonly FarmEvent[];
  users: readonly LocalUser[];
  currentUser?: LocalUser;
  /** Reminders marked done on this device (keys from evaluateReminders). */
  doneReminders: readonly string[];
  /** Herd imports done on this device, newest first. */
  imports: readonly ImportBatch[];
  /** When each export (`<module>/<id>`) was last produced on this device. */
  lastExports: Readonly<Record<string, string>>;
  /** Names of everyone who recorded something: local profiles, accounts and the server's author directory. */
  authorNames: Readonly<Record<string, string>>;
  /** Events the server refused that nobody has reviewed yet (ADR 0010). */
  rejected: readonly RejectedEvent[];
  /** The server this farm syncs with, once it was put on one or joined from one. */
  syncServer?: string | undefined;
  /** Events recorded here that the server doesn't have yet. */
  pending: number;
}

export interface ImportBatch {
  id: string;
  at: string;
  file: string;
  author: string;
  animals: number;
  event_ids: string[];
  undone_at?: string;
}

export interface EventDraft {
  /**
   * A fixed id, for entries the app generates itself (a daily ration), so two devices produce the
   * same event. Already in the log: skipped. Otherwise a new UUIDv7 is made.
   */
  id?: string;
  type: string;
  occurred_at: string;
  subjects: SubjectRef[];
  payload: Record<string, unknown>;
  attachments?: AttachmentRef[];
}

/** A validation issue with the index of the draft it is about (for imports, one row per animal). */
export type DraftIssue = ValidationIssue & { index?: number };

export type AppendResult =
  | { ok: true; events: FarmEvent[]; warnings: DraftIssue[] }
  | { ok: false; reason: 'no_user' | 'forbidden' | 'invalid'; errors: DraftIssue[] };

export interface SetupInput {
  name: string;
  holding_number?: string;
  country: string;
  species: readonly string[];
  owner: { name: string; pin?: string };
}

interface EventRow extends Record<string, string | number | null> {
  id: string;
  farm_id: string;
  type: string;
  schema_version: number;
  occurred_at: string;
  recorded_at: string;
  device_id: string;
  author: string;
  subjects: string;
  payload: string;
  attachments: string | null;
}

/** Where a farm's file is kept on the device: under its farm, so farms on one device never share files. */
export const attachmentKey = (farmId: string, id: string) => `attachment:${farmId}:${id}`;
/** Before Phase 6 files were kept by id alone (one farm per device). */
const legacyAttachmentKey = (id: string) => `attachment:${id}`;

async function hashPin(pin: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${pin}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The animals of a group that are on the farm now (for module state checks on a group's entry). */
export function groupMembers(projection: ProjectionState | undefined, groupId: string): string[] {
  const out: string[] = [];
  for (const s of projection?.subjects.values() ?? []) if (s.kind === 'animal' && s.status === 'present' && s.group_ids.includes(groupId)) out.push(s.id);
  return out;
}

function rowToEvent(r: EventRow): FarmEvent {
  return {
    id: r.id,
    farm_id: r.farm_id,
    type: r.type,
    schema_version: r.schema_version,
    occurred_at: r.occurred_at,
    recorded_at: r.recorded_at,
    device_id: r.device_id,
    author: r.author,
    subjects: JSON.parse(r.subjects) as SubjectRef[],
    payload: JSON.parse(r.payload) as Record<string, unknown>,
    ...(r.attachments ? { attachments: JSON.parse(r.attachments) as AttachmentRef[] } : {}),
  };
}

export interface FarmStoreOptions {
  openDb: (data?: Uint8Array) => Promise<SqlDriver>;
  files: FileStore;
  modules: readonly ModuleManifest[];
  now?: () => Date;
  /** Where the database file is kept in `files`: one per farm (ADR 0010). The first farm of a device uses `db`. */
  dbKey?: string;
  /** The device's id, for a database that doesn't have one yet. */
  deviceId?: string;
}

export class FarmStore {
  private db?: SqlDriver;
  private validator?: EventValidator;
  private snapshot: FarmSnapshot = { status: 'loading', enabledModules: [], modules: [], events: [], users: [], doneReminders: [], imports: [], lastExports: {}, authorNames: {}, rejected: [], pending: 0 };
  /** Fetches an attachment this device doesn't have from the server (set by the sync engine). */
  remoteAttachment?: (id: string) => Promise<Blob | undefined>;
  private listeners = new Set<() => void>();
  private deviceId = '';
  private readonly now: () => Date;

  constructor(private readonly options: FarmStoreOptions) {
    this.now = options.now ?? (() => new Date());
  }

  get dbKey(): string {
    return this.options.dbKey ?? 'db';
  }

  /** The id this device puts on the events it records. */
  get device(): string {
    return this.deviceId;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): FarmSnapshot => this.snapshot;

  private set(patch: Partial<FarmSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const l of this.listeners) l();
  }

  private get sql(): SqlDriver {
    if (!this.db) throw new Error('FarmStore is not initialised');
    return this.db;
  }

  private nowIso(): string {
    return toLocalIso(this.now());
  }

  // --- Lifecycle ----------------------------------------------------------------

  async init(): Promise<void> {
    try {
      const saved = await this.options.files.get(this.dbKey);
      this.db = await measure('open', () => this.options.openDb(saved instanceof Uint8Array ? saved : undefined));
      const applied = migrate(this.sql, () => this.nowIso());
      this.deviceId = this.setting('device_id') ?? this.options.deviceId ?? uuidv7(this.now().getTime());
      if (!this.setting('device_id')) this.setSetting('device_id', this.deviceId);
      if (applied.length) await this.persist();
      this.reload();
      await this.moveLegacyFiles();
    } catch (e) {
      this.set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Moves files kept under the pre-Phase 6 keys to their farm's keys (once). */
  private async moveLegacyFiles(): Promise<void> {
    const farm = this.snapshot.farm;
    if (!farm || this.setting('file_keys') === '2') return;
    for (const a of this.sql.all<{ id: string }>('SELECT id FROM attachments WHERE farm_id = ?', [farm.id])) {
      const blob = await this.options.files.get(legacyAttachmentKey(a.id));
      if (blob === undefined) continue;
      await this.options.files.put(attachmentKey(farm.id, a.id), blob);
      await this.options.files.delete(legacyAttachmentKey(a.id));
    }
    this.setSetting('file_keys', '2');
    await this.persist();
  }

  private setting(key: string): string | undefined {
    return this.sql.all<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key])[0]?.value;
  }

  private setSetting(key: string, value: string): void {
    this.sql.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, value]);
  }

  private async persist(): Promise<void> {
    await measure('persist', () => this.options.files.put(this.dbKey, this.sql.export()));
  }

  /** Reloads everything from SQLite and rebuilds the projection. */
  private reload(keepUser = true): void {
    const farmJson = this.setting('farm');
    if (!farmJson) {
      this.set({ status: 'needs_setup' });
      return;
    }
    const farm = JSON.parse(farmJson) as Farm;
    const enabledModules = this.sql.all<{ module_id: string }>('SELECT module_id FROM modules_enabled WHERE farm_id = ? ORDER BY enabled_at, module_id', [farm.id]).map((r) => r.module_id);
    const manifests = this.options.modules.filter((m) => enabledModules.includes(m.id));
    const registry = createRegistry(manifests);
    this.validator = createValidator(registry);
    // Events the server refused stay on the device but out of the register (ADR 0010).
    const events = measure('load_events', () => this.sql.all<EventRow>("SELECT * FROM events WHERE farm_id = ? AND sync_status != 'rejected' ORDER BY seq", [farm.id]).map(rowToEvent));
    const users = this.sql
      .all<{ id: string; name: string; role: string; pin_hash: string | null; disabled_at: string | null; account_id: string | null; access: string | null }>('SELECT * FROM local_users WHERE farm_id = ? ORDER BY created_at', [farm.id])
      .map((u): LocalUser => ({
        id: u.id,
        name: u.name,
        role: u.role,
        hasPin: !!u.pin_hash,
        ...(u.disabled_at ? { disabled_at: u.disabled_at } : {}),
        ...(u.account_id ? { account_id: u.account_id } : {}),
        ...(u.access ? { access: JSON.parse(u.access) as Membership } : {}),
      }));

    let currentUser = keepUser ? users.find((u) => u.id === this.snapshot.currentUser?.id && !u.disabled_at) : undefined;
    if (!currentUser) {
      const last = users.find((u) => u.id === this.setting('last_user_id') && !u.disabled_at);
      const active = users.filter((u) => !u.disabled_at);
      currentUser = last && !last.hasPin ? last : active.length === 1 && !active[0]?.hasPin ? active[0] : undefined;
    }
    const doneReminders = JSON.parse(this.setting('reminders_done') ?? '[]') as string[];
    const imports = JSON.parse(this.setting('imports') ?? '[]') as ImportBatch[];
    const lastExports = JSON.parse(this.setting('last_exports') ?? '{}') as Record<string, string>;
    this.set({
      status: 'ready',
      farm,
      doneReminders,
      imports,
      lastExports,
      enabledModules,
      modules: registry.modules,
      registry,
      events,
      users,
      currentUser,
      projection: measure('project', () => project(events, registry)),
      ...this.syncInfo(farm.id, users),
    });
  }

  /** Sync bookkeeping of the snapshot: names, rejections, the server and what's waiting. */
  private syncInfo(farmId: string, users: readonly LocalUser[]): Pick<FarmSnapshot, 'authorNames' | 'rejected' | 'syncServer' | 'pending'> {
    const authorNames: Record<string, string> = {};
    for (const a of this.sql.all<{ id: string; name: string; user_id: string | null }>('SELECT id, name, user_id FROM known_authors WHERE farm_id = ?', [farmId])) authorNames[a.id] = a.name;
    for (const u of users) {
      authorNames[u.id] = u.name;
      if (u.account_id) authorNames[u.account_id] = u.name;
    }
    const rejected = this.sql
      .all<EventRow & { reason: string; scope: string | null; issues: string | null; rejected_at: string }>(
        "SELECT e.*, r.reason, r.scope, r.issues, r.rejected_at FROM events e JOIN sync_rejections r ON r.event_id = e.id WHERE e.farm_id = ? AND e.sync_status = 'rejected' AND r.dismissed_at IS NULL ORDER BY e.seq",
        [farmId],
      )
      .map((r): RejectedEvent => ({ event: rowToEvent(r), reason: r.reason, rejected_at: r.rejected_at, ...(r.scope ? { scope: r.scope } : {}), ...(r.issues ? { issues: JSON.parse(r.issues) as RejectedEvent['issues'] } : {}) }));
    const syncServer = this.syncValue('server');
    const pending = syncServer ? (this.sql.all<{ n: number }>("SELECT count(*) AS n FROM events WHERE farm_id = ? AND sync_status = 'local'", [farmId])[0]?.n ?? 0) : 0;
    // Always set, also to undefined: snapshots are merged, and a farm can leave its server.
    return { authorNames, rejected, pending, syncServer };
  }

  /** Rebuilds the projection from the log (the "rebuild" action in settings). */
  rebuildProjections(): void {
    this.reload();
  }

  // --- Setup, modules, users -------------------------------------------------------

  async setupFarm(input: SetupInput): Promise<void> {
    const farm: Farm = { id: uuidv7(this.now().getTime()), name: input.name.trim(), country: input.country, ...(input.holding_number?.trim() ? { holding_number: input.holding_number.trim() } : {}) };
    const at = this.nowIso();
    const ownerId = uuidv7(this.now().getTime());
    const pinHash = input.owner.pin ? await hashPin(input.owner.pin, ownerId) : null;
    this.sql.transaction(() => {
      this.setSetting('farm', JSON.stringify(farm));
      for (const id of [...input.species, input.country]) {
        this.sql.run('INSERT INTO modules_enabled (farm_id, module_id, enabled_at) VALUES (?, ?, ?)', [farm.id, id, at]);
      }
      this.sql.run('INSERT INTO local_users (id, farm_id, name, role, pin_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)', [ownerId, farm.id, input.owner.name.trim(), 'owner', pinHash, at]);
      this.setSetting('last_user_id', ownerId);
    });
    await this.persist();
    this.reload(false);
    const owner = this.snapshot.users.find((u) => u.id === ownerId);
    if (owner) this.set({ currentUser: owner });
  }

  async updateFarm(patch: Partial<Pick<Farm, 'name' | 'holding_number' | 'address' | 'holder'>>): Promise<void> {
    const farm = this.requireFarm();
    this.setSetting('farm', JSON.stringify({ ...farm, ...patch }));
    if (this.snapshot.syncServer) this.setSyncValue('settings_dirty', '1');
    await this.persist();
    this.reload();
  }

  async setModuleEnabled(moduleId: string, enabled: boolean): Promise<{ ok: boolean; error?: string }> {
    const farm = this.requireFarm();
    const next = enabled ? [...new Set([...this.snapshot.enabledModules, moduleId])] : this.snapshot.enabledModules.filter((id) => id !== moduleId);
    try {
      createRegistry(this.options.modules.filter((m) => next.includes(m.id)));
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    if (enabled) this.sql.run('INSERT OR IGNORE INTO modules_enabled (farm_id, module_id, enabled_at) VALUES (?, ?, ?)', [farm.id, moduleId, this.nowIso()]);
    else this.sql.run('DELETE FROM modules_enabled WHERE farm_id = ? AND module_id = ?', [farm.id, moduleId]);
    if (this.snapshot.syncServer) this.setSyncValue('settings_dirty', '1');
    await this.persist();
    this.reload();
    return { ok: true };
  }

  async addUser(input: { name: string; role: string; pin?: string }): Promise<LocalUser> {
    const farm = this.requireFarm();
    const id = uuidv7(this.now().getTime());
    const pinHash = input.pin ? await hashPin(input.pin, id) : null;
    this.sql.run('INSERT INTO local_users (id, farm_id, name, role, pin_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id, farm.id, input.name.trim(), input.role, pinHash, this.nowIso()]);
    await this.persist();
    this.reload();
    return this.snapshot.users.find((u) => u.id === id) as LocalUser;
  }

  async updateUser(id: string, patch: { name?: string; role?: string; pin?: string | null; disabled?: boolean }): Promise<void> {
    if (patch.name !== undefined) this.sql.run('UPDATE local_users SET name = ? WHERE id = ?', [patch.name.trim(), id]);
    if (patch.role !== undefined) this.sql.run('UPDATE local_users SET role = ? WHERE id = ?', [patch.role, id]);
    if (patch.pin !== undefined) this.sql.run('UPDATE local_users SET pin_hash = ? WHERE id = ?', [patch.pin ? await hashPin(patch.pin, id) : null, id]);
    if (patch.disabled !== undefined) this.sql.run('UPDATE local_users SET disabled_at = ? WHERE id = ?', [patch.disabled ? this.nowIso() : null, id]);
    await this.persist();
    this.reload();
  }

  /** "Who's recording?": switches the current profile, checking its PIN if it has one. */
  async switchUser(id: string, pin?: string): Promise<boolean> {
    const row = this.sql.all<{ pin_hash: string | null; disabled_at: string | null }>('SELECT pin_hash, disabled_at FROM local_users WHERE id = ?', [id])[0];
    if (!row || row.disabled_at) return false;
    if (row.pin_hash && (!pin || (await hashPin(pin, id)) !== row.pin_hash)) return false;
    this.setSetting('last_user_id', id);
    await this.persist();
    this.set({ currentUser: this.snapshot.users.find((u) => u.id === id) });
    return true;
  }

  /**
   * Marks reminders done for everyone on the farm (ADR 0012): one `core.reminder_done` per
   * permission they need, about their animals. Undone by striking the entry out (`voidEvent`).
   */
  async markRemindersDone(reminders: readonly { key: string; due: string; scope: string; animal_id?: string }[]): Promise<AppendResult> {
    const byScope = new Map<string, (typeof reminders)[number][]>();
    for (const r of reminders) {
      const scope = reminderDoneScope(r.scope);
      byScope.set(scope, [...(byScope.get(scope) ?? []), r]);
    }
    const occurred_at = this.nowIso();
    const drafts: EventDraft[] = [];
    for (const [scope, list] of byScope) {
      for (let i = 0; i < list.length; i += 500) {
        const chunk = list.slice(i, i + 500);
        const animals = [...new Set(chunk.flatMap((r) => (r.animal_id ? [r.animal_id] : [])))];
        drafts.push({ type: 'core.reminder_done', occurred_at, subjects: animals.map((id) => ({ kind: 'animal', id })), payload: { reminders: chunk.map((r) => ({ key: r.key, due: r.due })), scope } });
      }
    }
    return this.appendEvents(drafts);
  }

  /**
   * Records a herd import in one go and remembers it as a batch, so it can be undone. The
   * events are recorded by the person running the import, like anything else they record.
   */
  async importHerd(drafts: readonly EventDraft[], file: string, animals: number): Promise<AppendResult> {
    const result = await this.appendEvents(drafts);
    if (!result.ok) return result;
    const batch: ImportBatch = { id: uuidv7(this.now().getTime()), at: this.nowIso(), file: file.slice(0, 200), author: this.snapshot.currentUser?.id ?? '', animals, event_ids: result.events.map((e) => e.id) };
    await this.saveImports([batch, ...this.snapshot.imports]);
    return result;
  }

  /** Undoes an import: every one of its entries is struck out (core.void), never deleted. */
  async undoImport(id: string, reason: string): Promise<AppendResult> {
    const batch = this.snapshot.imports.find((b) => b.id === id);
    if (!batch || batch.undone_at) return { ok: false, reason: 'invalid', errors: [] };
    const voided = new Set(this.snapshot.events.filter((e) => e.type === 'core.void').map((e) => e.payload['target_event_id']));
    const byId = new Map(this.snapshot.events.map((e) => [e.id, e]));
    const targets = batch.event_ids.map((x) => byId.get(x)).filter((e): e is FarmEvent => !!e && !voided.has(e.id)).toReversed();
    const at = this.nowIso();
    const result = await this.appendEvents(targets.map((e) => ({ type: 'core.void', occurred_at: at, subjects: e.subjects, payload: { target_event_id: e.id, reason } })));
    if (result.ok) await this.saveImports(this.snapshot.imports.map((b) => (b.id === id ? { ...b, undone_at: at } : b)));
    return result;
  }

  private async saveImports(imports: ImportBatch[]): Promise<void> {
    const list = imports.slice(0, 50);
    this.setSetting('imports', JSON.stringify(list));
    await this.persist();
    this.set({ imports: list });
  }

  /** Remembers that an export was produced (for "print the register again" reminders). */
  async markExported(key: string): Promise<void> {
    const lastExports = { ...this.snapshot.lastExports, [key]: this.nowIso() };
    this.setSetting('last_exports', JSON.stringify(lastExports));
    await this.persist();
    this.set({ lastExports });
  }

  signOut(): void {
    this.set({ currentUser: undefined });
  }

  private requireFarm(): Farm {
    if (!this.snapshot.farm) throw new Error('No farm set up');
    return this.snapshot.farm;
  }

  // --- Recording ------------------------------------------------------------------------

  /**
   * Records events atomically: all are written, or none. With `dryRun`, runs every check
   * (permissions, schemas, country rules) and writes nothing: the import preview uses it.
   */
  async appendEvents(drafts: readonly EventDraft[], options: { dryRun?: boolean } = {}): Promise<AppendResult> {
    const farm = this.requireFarm();
    const { registry, currentUser, events: log, projection } = this.snapshot;
    if (!registry || !this.validator) throw new Error('FarmStore is not ready');
    if (!currentUser) return { ok: false, reason: 'no_user', errors: [] };

    // An entry with a fixed id that is already in the log is already recorded.
    const logged = new Set(log.map((e) => e.id));
    drafts = drafts.filter((d) => !d.id || !logged.has(d.id));
    if (!drafts.length) return { ok: true, events: [], warnings: [] };

    const recordedAt = this.nowIso();
    const baseTime = this.now().getTime();
    const events: FarmEvent[] = drafts.map((d, i) => ({
      id: d.id ?? uuidv7(baseTime + i),
      farm_id: farm.id,
      type: d.type,
      schema_version: registry.eventType(d.type)?.schemaVersion ?? 1,
      occurred_at: d.occurred_at,
      recorded_at: recordedAt,
      device_id: this.deviceId,
      author: authorIdOf(currentUser),
      subjects: d.subjects,
      payload: d.payload,
      ...(d.attachments?.length ? { attachments: d.attachments } : {}),
    }));

    const byId = new Map([...log, ...events].map((e) => [e.id, e]));
    const getEvent = (id: string) => byId.get(id);
    const batchSpecies = new Map<string, string>();
    const getAnimalSpecies = (id: string): string | undefined => {
      const s = projection?.subjects.get(id);
      return s?.kind === 'animal' ? s.species : batchSpecies.get(id);
    };

    const errors: DraftIssue[] = [];
    const warnings: DraftIssue[] = [];
    const validateStart = performance.now();
    for (const [i, e] of events.entries()) {
      const auth = authorizeEvent(e, membershipOf(currentUser), registry, { getEvent });
      if (!auth.ok) return { ok: false, reason: 'forbidden', errors: [{ code: auth.reason, message: `Not allowed (${auth.scope ?? auth.reason})` }] };
      const result = this.validator.validate(e, { getEvent, getAnimalSpecies, getAnimal: (id) => projection?.subjects.get(id), getGroupMembers: (id) => groupMembers(projection, id) });
      errors.push(...result.errors.map((x) => ({ ...x, message: `#${i} ${x.message}`, index: i })));
      warnings.push(...result.warnings.map((x) => ({ ...x, index: i })));
      if (e.type === 'core.subject_registered' && typeof e.payload['species'] === 'string') {
        batchSpecies.set(e.subjects[0]?.id ?? '', e.payload['species']);
      }
      // Newborns take their mother's species, including those added to a birth by a correction.
      const corrected = e.type === 'core.correction' ? getEvent(e.payload['target_event_id'] as string) : undefined;
      const birth = e.type === 'core.birth' ? e.payload : corrected?.type === 'core.birth' ? (e.payload['changes'] as { payload?: Record<string, unknown> }).payload : undefined;
      if (birth && Array.isArray(birth['offspring'])) {
        const dam = getAnimalSpecies(birth['dam_id'] as string);
        for (const o of birth['offspring'] as { id: string }[]) if (dam) batchSpecies.set(o.id, dam);
      }
    }
    performance.measure('farm:validate', { start: validateStart });
    if (errors.length) return { ok: false, reason: 'invalid', errors };
    if (options.dryRun) return { ok: true, events, warnings };

    this.sql.transaction(() => {
      for (const e of events) {
        this.sql.run(
          'INSERT INTO events (id, farm_id, type, schema_version, occurred_at, recorded_at, device_id, author, subjects, payload, attachments) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [e.id, e.farm_id, e.type, e.schema_version, e.occurred_at, e.recorded_at, e.device_id, e.author, JSON.stringify(e.subjects), JSON.stringify(e.payload), e.attachments ? JSON.stringify(e.attachments) : null],
        );
      }
    });
    await this.persist();
    const all = [...log, ...events];
    this.set({ events: all, projection: measure('project', () => project(all, registry)), pending: this.snapshot.syncServer ? this.snapshot.pending + events.length : 0 });
    for (const l of this.recordListeners) l();
    return { ok: true, events, warnings };
  }

  voidEvent(target: FarmEvent, reason: string): Promise<AppendResult> {
    return this.appendEvents([{ type: 'core.void', occurred_at: this.nowIso(), subjects: target.subjects, payload: { target_event_id: target.id, reason } }]);
  }

  correctEvent(target: FarmEvent, changes: { payload?: Record<string, unknown>; occurred_at?: string; subjects?: SubjectRef[] }, reason: string): Promise<AppendResult> {
    return this.appendEvents([{ type: 'core.correction', occurred_at: this.nowIso(), subjects: changes.subjects ?? target.subjects, payload: { target_event_id: target.id, reason, changes } }]);
  }

  // --- Backup (full event log, for portability) -------------------------------------------

  /** The whole farm as a zip: event log (NDJSON), attachments, farm and people (without PINs). */
  async exportBackup(): Promise<Uint8Array> {
    const farm = this.requireFarm();
    const users = this.sql
      .all<{ id: string; name: string; role: string; disabled_at: string | null }>('SELECT id, name, role, disabled_at FROM local_users WHERE farm_id = ? ORDER BY created_at', [farm.id])
      .map((u) => ({ id: u.id, name: u.name, role: u.role, ...(u.disabled_at ? { disabled_at: u.disabled_at } : {}) }));
    const rows = this.sql.all<{ id: string; media_type: string; name: string | null; size_bytes: number | null; created_at: string }>('SELECT * FROM attachments WHERE farm_id = ? ORDER BY created_at', [farm.id]);
    const attachments: { meta: ArchiveAttachment; data: Uint8Array }[] = [];
    for (const r of rows) {
      const blob = await this.getAttachment(r.id);
      if (!blob) continue;
      const meta: ArchiveAttachment = { id: r.id, media_type: r.media_type, created_at: r.created_at, ...(r.name ? { name: r.name } : {}), ...(r.size_bytes !== null ? { size_bytes: r.size_bytes } : {}) };
      attachments.push({ meta, data: new Uint8Array(await blob.arrayBuffer()) });
    }
    return writeArchive(
      { format: ARCHIVE_FORMAT, version: ARCHIVE_VERSION, exported_at: this.nowIso(), farm, enabled_modules: [...this.snapshot.enabledModules], users },
      this.snapshot.events,
      attachments,
    );
  }

  /**
   * Restores a backup on a new device, or merges one into the same farm (events already here
   * are skipped, so importing twice changes nothing). All or nothing: one invalid event and
   * nothing is imported. Events are never changed on the way.
   */
  async importBackup(zip: Uint8Array): Promise<{ added: number; skipped: number; attachments: number }> {
    const archive = readArchive(zip);
    const { manifest } = archive;
    const current = this.snapshot.farm;
    if (current && current.id !== manifest.farm.id) throw new ArchiveError('other_farm');

    const envelope = createValidator(createRegistry([]));
    for (const e of archive.events) {
      const issues = envelope.validateEnvelope(e);
      if (issues.length || (e as FarmEvent).farm_id !== manifest.farm.id) throw new ArchiveError('invalid_event', (e as { id?: string }).id);
    }
    const events = archive.events as FarmEvent[];
    const known = new Set(this.sql.all<{ id: string }>('SELECT id FROM events').map((r) => r.id));
    const knownFiles = new Set(this.sql.all<{ id: string }>('SELECT id FROM attachments').map((r) => r.id));
    const fresh = events.filter((e) => !known.has(e.id));
    const newFiles = archive.attachments.filter((a) => !knownFiles.has(a.meta.id));

    for (const a of newFiles) await this.options.files.put(attachmentKey(manifest.farm.id, a.meta.id), new Blob([a.data as BlobPart], { type: a.meta.media_type }));
    if (!current) this.setSetting('file_keys', '2');
    const at = this.nowIso();
    this.sql.transaction(() => {
      if (!current) {
        const { id } = manifest.farm;
        this.setSetting('farm', JSON.stringify(manifest.farm));
        const available = new Set(this.options.modules.map((m) => m.id));
        for (const m of manifest.enabled_modules) if (available.has(m)) this.sql.run('INSERT OR IGNORE INTO modules_enabled (farm_id, module_id, enabled_at) VALUES (?, ?, ?)', [id, m, at]);
        const owner = manifest.users.find((u) => u.role === 'owner' && !u.disabled_at);
        if (owner) this.setSetting('last_user_id', owner.id);
      }
      // People, so authors keep their names. PINs are not in backups: set them again in settings.
      for (const u of manifest.users) {
        this.sql.run('INSERT OR IGNORE INTO local_users (id, farm_id, name, role, pin_hash, created_at, disabled_at) VALUES (?, ?, ?, ?, NULL, ?, ?)', [u.id, manifest.farm.id, u.name, u.role, at, u.disabled_at ?? null]);
      }
      for (const e of fresh) {
        this.sql.run(
          'INSERT INTO events (id, farm_id, type, schema_version, occurred_at, recorded_at, device_id, author, subjects, payload, attachments) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [e.id, e.farm_id, e.type, e.schema_version, e.occurred_at, e.recorded_at, e.device_id, e.author, JSON.stringify(e.subjects), JSON.stringify(e.payload), e.attachments ? JSON.stringify(e.attachments) : null],
        );
      }
      for (const a of newFiles) {
        this.sql.run('INSERT INTO attachments (id, farm_id, media_type, name, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)', [a.meta.id, manifest.farm.id, a.meta.media_type, a.meta.name ?? null, a.meta.size_bytes ?? a.data.byteLength, a.meta.created_at]);
      }
    });
    await this.persist();
    this.reload(!!current);
    return { added: fresh.length, skipped: events.length - fresh.length, attachments: newFiles.length };
  }

  // --- Attachments ------------------------------------------------------------------------

  /** Stores a photo or file on the device and returns the reference to put on an event. */
  async saveAttachment(file: Blob, name?: string): Promise<AttachmentRef> {
    const farm = this.requireFarm();
    const id = uuidv7(this.now().getTime());
    const mediaType = /^[a-z]+\/[a-z0-9.+-]+$/.test(file.type) ? file.type : 'application/octet-stream';
    await this.options.files.put(attachmentKey(farm.id, id), file);
    this.sql.run('INSERT INTO attachments (id, farm_id, media_type, name, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id, farm.id, mediaType, name ?? null, file.size, this.nowIso()]);
    await this.persist();
    return { id, media_type: mediaType, ...(name ? { name: name.slice(0, 200) } : {}), size_bytes: file.size };
  }

  async getAttachment(id: string): Promise<Blob | undefined> {
    const farm = this.snapshot.farm;
    if (!farm) return undefined;
    const blob = await this.options.files.get(attachmentKey(farm.id, id));
    if (blob instanceof Blob) return blob;
    // Recorded on another device: fetch it from the server once, then keep it here.
    const fetchRemote = this.remoteAttachment;
    const remote = await fetchRemote?.(id).catch(() => undefined);
    // Wiped or switched while it downloaded: don't leave a file behind.
    if (!remote || !this.db || this.snapshot.farm?.id !== farm.id) return undefined;
    await this.options.files.put(attachmentKey(farm.id, id), remote);
    this.sql.run("INSERT OR IGNORE INTO attachments (id, farm_id, media_type, size_bytes, created_at, upload_status) VALUES (?, ?, ?, ?, ?, 'uploaded')", [id, this.snapshot.farm.id, remote.type || 'application/octet-stream', remote.size, this.nowIso()]);
    await this.persist();
    return remote;
  }

  // --- Sync (ADR 0010) ----------------------------------------------------------------------

  private recordListeners = new Set<() => void>();

  /** Called after something is recorded (the sync engine sends it a few seconds later). */
  onRecord(listener: () => void): () => void {
    this.recordListeners.add(listener);
    return () => this.recordListeners.delete(listener);
  }

  syncValue(key: string): string | undefined {
    return this.sql.all<{ value: string }>('SELECT value FROM sync_state WHERE key = ?', [key])[0]?.value;
  }

  setSyncValue(key: string, value: string | undefined): void {
    if (value === undefined) this.sql.run('DELETE FROM sync_state WHERE key = ?', [key]);
    else this.sql.run('INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, value]);
  }

  /** Saves sync bookkeeping set with setSyncValue, and refreshes the snapshot's sync info. */
  async saveSync(): Promise<void> {
    await this.persist();
    const farm = this.snapshot.farm;
    if (farm) this.set(this.syncInfo(farm.id, this.snapshot.users));
  }

  /** Events recorded here that the server doesn't have yet, in recording order. */
  pendingEvents(): FarmEvent[] {
    const farm = this.requireFarm();
    return this.sql.all<EventRow>("SELECT * FROM events WHERE farm_id = ? AND sync_status = 'local' ORDER BY seq", [farm.id]).map(rowToEvent);
  }

  /** Records the server's answer for pushed events: accepted and duplicates are synced, the rest rejected. */
  async applyResults(results: readonly SyncResult[]): Promise<{ rejected: number }> {
    const farm = this.requireFarm();
    const at = this.nowIso();
    let rejected = 0;
    this.sql.transaction(() => {
      for (const r of results) {
        if (!r.id) continue;
        if (r.status === 'rejected') {
          rejected++;
          this.sql.run("UPDATE events SET sync_status = 'rejected' WHERE id = ? AND farm_id = ?", [r.id, farm.id]);
          this.sql.run('INSERT OR REPLACE INTO sync_rejections (event_id, farm_id, reason, scope, issues, rejected_at) VALUES (?, ?, ?, ?, ?, ?)', [r.id, farm.id, r.reason ?? 'rejected', r.scope ?? null, r.issues?.length ? JSON.stringify(r.issues) : null, at]);
        } else {
          this.sql.run("UPDATE events SET sync_status = 'synced' WHERE id = ? AND farm_id = ?", [r.id, farm.id]);
        }
      }
    });
    await this.persist();
    if (rejected) this.reload();
    else this.set(this.syncInfo(farm.id, this.snapshot.users));
    return { rejected };
  }

  /** Adds events pulled from the server (recorded on other devices). Returns how many were new. */
  async addPulled(pulled: readonly FarmEvent[], cursor: number): Promise<number> {
    const farm = this.requireFarm();
    let added = 0;
    this.sql.transaction(() => {
      for (const e of pulled) {
        if (e.farm_id !== farm.id) continue;
        const known = this.sql.all<{ sync_status: string }>('SELECT sync_status FROM events WHERE id = ?', [e.id])[0];
        if (known) {
          // Ours, accepted in an earlier push whose answer never arrived.
          if (known.sync_status === 'local') this.sql.run("UPDATE events SET sync_status = 'synced' WHERE id = ?", [e.id]);
          continue;
        }
        this.sql.run(
          "INSERT INTO events (id, farm_id, type, schema_version, occurred_at, recorded_at, device_id, author, subjects, payload, attachments, sync_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced')",
          [e.id, e.farm_id, e.type, e.schema_version, e.occurred_at, e.recorded_at, e.device_id, e.author, JSON.stringify(e.subjects), JSON.stringify(e.payload), e.attachments ? JSON.stringify(e.attachments) : null],
        );
        added++;
      }
      this.setSyncValue('cursor', String(cursor));
    });
    await this.persist();
    if (added) this.reload();
    return added;
  }

  /** Names from the server: members' display names and the author directory. */
  async setKnownAuthors(authors: readonly { id: string; name: string; user_id?: string }[]): Promise<void> {
    const farm = this.requireFarm();
    const before = JSON.stringify(this.snapshot.authorNames);
    this.sql.transaction(() => {
      this.sql.run('DELETE FROM known_authors WHERE farm_id = ?', [farm.id]);
      for (const a of authors) this.sql.run('INSERT OR REPLACE INTO known_authors (id, farm_id, name, user_id) VALUES (?, ?, ?, ?)', [a.id, farm.id, a.name, a.user_id ?? null]);
    });
    const info = this.syncInfo(farm.id, this.snapshot.users);
    if (JSON.stringify(info.authorNames) === before) return;
    await this.persist();
    this.set(info);
  }

  /** Marks a refused event as reviewed: it stays on the device, out of the register and of the list. */
  async dismissRejection(eventId: string): Promise<void> {
    this.sql.run('UPDATE sync_rejections SET dismissed_at = ? WHERE event_id = ?', [this.nowIso(), eventId]);
    await this.saveSync();
  }

  /** Links a profile to a server account: from now on its events carry the account's id. */
  async linkProfile(profileId: string, accountId: string, access: Membership): Promise<void> {
    this.sql.run('UPDATE local_users SET account_id = ?, access = ?, role = ? WHERE id = ?', [accountId, JSON.stringify(access), access.role, profileId]);
    await this.persist();
    this.reload();
  }

  /** The profile of an account on this device, made when someone signs in on it (a joined farm, a second person). */
  async addAccountProfile(account: { id: string; name: string }, access: Membership): Promise<LocalUser> {
    const farm = this.requireFarm();
    const existing = this.snapshot.users.find((u) => u.account_id === account.id);
    if (existing) {
      await this.setAccess(account.id, access);
      return this.snapshot.users.find((u) => u.id === existing.id) as LocalUser;
    }
    this.sql.run('INSERT INTO local_users (id, farm_id, name, role, pin_hash, created_at, account_id, access) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)', [account.id, farm.id, account.name.trim() || '?', access.role, this.nowIso(), account.id, JSON.stringify(access)]);
    await this.persist();
    this.reload();
    return this.snapshot.users.find((u) => u.id === account.id) as LocalUser;
  }

  /** Updates an account's access as the server gives it (a role change, an expiry, a removal). */
  async setAccess(accountId: string, access: Membership): Promise<void> {
    const user = this.snapshot.users.find((u) => u.account_id === accountId);
    if (!user || JSON.stringify(user.access) === JSON.stringify(access)) return;
    this.sql.run('UPDATE local_users SET access = ?, role = ? WHERE account_id = ?', [JSON.stringify(access), access.role, accountId]);
    await this.persist();
    this.reload();
  }

  /** Starts a farm on this device from the server's copy (joining a farm). */
  async setupFromServer(input: { farm: Farm; modules: readonly string[]; account: { id: string; name: string }; access: Membership; server: string }): Promise<void> {
    if (this.snapshot.farm) throw new Error('This device already has a farm in this database');
    const at = this.nowIso();
    const available = new Set(this.options.modules.map((m) => m.id));
    this.sql.transaction(() => {
      this.setSetting('farm', JSON.stringify(input.farm));
      for (const id of input.modules) if (available.has(id)) this.sql.run('INSERT OR IGNORE INTO modules_enabled (farm_id, module_id, enabled_at) VALUES (?, ?, ?)', [input.farm.id, id, at]);
      this.sql.run('INSERT INTO local_users (id, farm_id, name, role, pin_hash, created_at, account_id, access) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)', [input.account.id, input.farm.id, input.account.name.trim() || '?', input.access.role, at, input.account.id, JSON.stringify(input.access)]);
      this.setSetting('last_user_id', input.account.id);
      this.setSyncValue('server', input.server);
    });
    await this.persist();
    this.reload(false);
  }

  /** Farm details and modules from the server (another device changed them). */
  async applyRemoteFarm(farm: Partial<Farm>, modules?: readonly string[]): Promise<void> {
    const current = this.requireFarm();
    const next: Farm = { ...current, ...farm, id: current.id };
    const sameFarm = JSON.stringify(next) === JSON.stringify(current);
    const available = new Set(this.options.modules.map((m) => m.id));
    const wanted = modules?.filter((m) => available.has(m));
    const sameModules = !wanted || JSON.stringify(wanted.toSorted()) === JSON.stringify([...this.snapshot.enabledModules].toSorted());
    if (sameFarm && sameModules) return;
    if (wanted && !sameModules) {
      try {
        createRegistry(this.options.modules.filter((m) => wanted.includes(m.id)));
      } catch {
        return;
      }
    }
    this.sql.transaction(() => {
      this.setSetting('farm', JSON.stringify(next));
      if (wanted && !sameModules) {
        this.sql.run('DELETE FROM modules_enabled WHERE farm_id = ?', [current.id]);
        for (const id of wanted) this.sql.run('INSERT INTO modules_enabled (farm_id, module_id, enabled_at) VALUES (?, ?, ?)', [current.id, id, this.nowIso()]);
      }
    });
    await this.persist();
    this.reload();
  }

  /** Files recorded here that the server doesn't have yet, with the events that refer to them. */
  attachmentsToUpload(): { id: string; media_type: string; author: string }[] {
    const farm = this.requireFarm();
    const waiting = this.sql.all<{ id: string; media_type: string }>("SELECT id, media_type FROM attachments WHERE farm_id = ? AND upload_status = 'local'", [farm.id]);
    if (!waiting.length) return [];
    const authorOf = new Map<string, string>();
    for (const e of this.sql.all<{ author: string; attachments: string }>("SELECT author, attachments FROM events WHERE farm_id = ? AND sync_status = 'synced' AND attachments IS NOT NULL", [farm.id])) {
      for (const a of JSON.parse(e.attachments) as AttachmentRef[]) if (!authorOf.has(a.id)) authorOf.set(a.id, e.author);
    }
    return waiting.filter((a) => authorOf.has(a.id)).map((a) => ({ ...a, author: authorOf.get(a.id) as string }));
  }

  async markUploaded(id: string): Promise<void> {
    this.sql.run("UPDATE attachments SET upload_status = 'uploaded' WHERE id = ?", [id]);
    await this.persist();
  }

  /**
   * What only this device holds, so would be lost if its copy were deleted now: on a farm that
   * isn't on a server, everything; otherwise the records and files not sent yet, and the
   * records the server refused (kept here for review).
   */
  unsentData(): { online: boolean; events: number; files: number; rejected: number } {
    const farm = this.requireFarm();
    const online = Boolean(this.snapshot.syncServer);
    const files = this.sql.all<{ n: number }>("SELECT count(*) AS n FROM attachments WHERE farm_id = ? AND upload_status = 'local'", [farm.id])[0]?.n ?? 0;
    return { online, events: online ? this.snapshot.pending : this.snapshot.events.length, files, rejected: this.snapshot.rejected.length };
  }

  /**
   * The farm is no longer online (its owner removed it from the server): it becomes a farm on
   * this device only, with everything it holds. Every entry and file is marked unsent, so putting
   * it online again sends the whole register.
   */
  async detachFromServer(): Promise<void> {
    const farm = this.requireFarm();
    this.sql.transaction(() => {
      for (const key of ['server', 'cursor', 'authors_sent', 'settings_dirty']) this.setSyncValue(key, undefined);
      this.sql.run("UPDATE events SET sync_status = 'local' WHERE farm_id = ? AND sync_status = 'synced'", [farm.id]);
      this.sql.run("UPDATE attachments SET upload_status = 'local' WHERE farm_id = ?", [farm.id]);
      this.sql.run('DELETE FROM known_authors WHERE farm_id = ?', [farm.id]);
    });
    this.remoteAttachment = undefined;
    await this.persist();
    this.reload();
  }

  /** Deletes this farm's database and files from the device (access removed, or the user asked: ADR 0010). */
  async wipe(): Promise<void> {
    const farmId = this.snapshot.farm?.id;
    this.remoteAttachment = undefined;
    if (this.db) {
      for (const a of this.sql.all<{ id: string }>('SELECT id FROM attachments')) await this.options.files.delete(legacyAttachmentKey(a.id));
    }
    if (farmId) for (const key of await this.options.files.keys(`attachment:${farmId}:`)) await this.options.files.delete(key);
    await this.options.files.delete(this.dbKey);
    this.db = undefined;
    this.set({ status: 'needs_setup', farm: undefined, events: [], users: [], currentUser: undefined, projection: undefined, rejected: [], pending: 0, authorNames: {} });
  }
}
