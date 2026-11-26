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
  uuidv7,
  type AttachmentRef,
  type EventValidator,
  type FarmEvent,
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

const DB_KEY = 'db';
const attachmentKey = (id: string) => `attachment:${id}`;

async function hashPin(pin: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${pin}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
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
}

export class FarmStore {
  private db?: SqlDriver;
  private validator?: EventValidator;
  private snapshot: FarmSnapshot = { status: 'loading', enabledModules: [], modules: [], events: [], users: [], doneReminders: [], imports: [], lastExports: {} };
  private listeners = new Set<() => void>();
  private deviceId = '';
  private readonly now: () => Date;

  constructor(private readonly options: FarmStoreOptions) {
    this.now = options.now ?? (() => new Date());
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
      const saved = await this.options.files.get(DB_KEY);
      this.db = await measure('open', () => this.options.openDb(saved instanceof Uint8Array ? saved : undefined));
      const applied = migrate(this.sql, () => this.nowIso());
      this.deviceId = this.setting('device_id') ?? uuidv7(this.now().getTime());
      if (!this.setting('device_id')) this.setSetting('device_id', this.deviceId);
      if (applied.length) await this.persist();
      this.reload();
    } catch (e) {
      this.set({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    }
  }

  private setting(key: string): string | undefined {
    return this.sql.all<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key])[0]?.value;
  }

  private setSetting(key: string, value: string): void {
    this.sql.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, value]);
  }

  private async persist(): Promise<void> {
    await measure('persist', () => this.options.files.put(DB_KEY, this.sql.export()));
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
    const events = measure('load_events', () => this.sql.all<EventRow>('SELECT * FROM events WHERE farm_id = ? ORDER BY seq', [farm.id]).map(rowToEvent));
    const users = this.sql
      .all<{ id: string; name: string; role: string; pin_hash: string | null; disabled_at: string | null }>('SELECT * FROM local_users WHERE farm_id = ? ORDER BY created_at', [farm.id])
      .map((u) => ({ id: u.id, name: u.name, role: u.role, hasPin: !!u.pin_hash, ...(u.disabled_at ? { disabled_at: u.disabled_at } : {}) }));

    let currentUser = keepUser ? users.find((u) => u.id === this.snapshot.currentUser?.id && !u.disabled_at) : undefined;
    if (!currentUser) {
      const last = users.find((u) => u.id === this.setting('last_user_id') && !u.disabled_at);
      const active = users.filter((u) => !u.disabled_at);
      currentUser = last && !last.hasPin ? last : active.length === 1 && !active[0]?.hasPin ? active[0] : undefined;
    }
    const doneReminders = JSON.parse(this.setting('reminders_done') ?? '[]') as string[];
    const imports = JSON.parse(this.setting('imports') ?? '[]') as ImportBatch[];
    const lastExports = JSON.parse(this.setting('last_exports') ?? '{}') as Record<string, string>;
    this.set({ status: 'ready', farm, doneReminders, imports, lastExports, enabledModules, modules: registry.modules, registry, events, users, currentUser, projection: measure('project', () => project(events, registry)) });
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
   * Marks a reminder done (or not) on this device. A reminder is not a register fact, so this
   * is a local setting, not an event; it will sync with the farm's settings in Phase 6.
   */
  async setReminderDone(key: string, done = true): Promise<void> {
    const keys = new Set(this.snapshot.doneReminders);
    if (done) keys.add(key);
    else keys.delete(key);
    const list = [...keys].slice(-2000);
    this.setSetting('reminders_done', JSON.stringify(list));
    await this.persist();
    this.set({ doneReminders: list });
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

    const recordedAt = this.nowIso();
    const baseTime = this.now().getTime();
    const events: FarmEvent[] = drafts.map((d, i) => ({
      id: uuidv7(baseTime + i),
      farm_id: farm.id,
      type: d.type,
      schema_version: registry.eventType(d.type)?.schemaVersion ?? 1,
      occurred_at: d.occurred_at,
      recorded_at: recordedAt,
      device_id: this.deviceId,
      author: currentUser.id,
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
      const auth = authorizeEvent(e, { role: currentUser.role }, registry, { getEvent });
      if (!auth.ok) return { ok: false, reason: 'forbidden', errors: [{ code: auth.reason, message: `Not allowed (${auth.scope ?? auth.reason})` }] };
      const result = this.validator.validate(e, { getEvent, getAnimalSpecies });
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
    this.set({ events: all, projection: measure('project', () => project(all, registry)) });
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

    for (const a of newFiles) await this.options.files.put(attachmentKey(a.meta.id), new Blob([a.data as BlobPart], { type: a.meta.media_type }));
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
    await this.options.files.put(attachmentKey(id), file);
    this.sql.run('INSERT INTO attachments (id, farm_id, media_type, name, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id, farm.id, mediaType, name ?? null, file.size, this.nowIso()]);
    await this.persist();
    return { id, media_type: mediaType, ...(name ? { name: name.slice(0, 200) } : {}), size_bytes: file.size };
  }

  async getAttachment(id: string): Promise<Blob | undefined> {
    const blob = await this.options.files.get(attachmentKey(id));
    return blob instanceof Blob ? blob : undefined;
  }
}
