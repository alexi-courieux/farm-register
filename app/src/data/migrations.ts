// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Local SQLite schema: core tables only, forward-only, numbered. Modules never
 * add tables (docs/adr/0002). Never edit a migration that has shipped: add one.
 */
import type { SqlDriver } from './sql.ts';

export const MIGRATIONS: readonly { version: number; name: string; sql: string }[] = [
  {
    version: 1,
    name: 'initial',
    sql: `
      CREATE TABLE events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        farm_id TEXT NOT NULL,
        type TEXT NOT NULL,
        schema_version INTEGER NOT NULL,
        occurred_at TEXT NOT NULL,
        recorded_at TEXT NOT NULL,
        device_id TEXT NOT NULL,
        author TEXT NOT NULL,
        subjects TEXT NOT NULL,
        payload TEXT NOT NULL,
        attachments TEXT,
        sync_status TEXT NOT NULL DEFAULT 'local'
      );
      CREATE INDEX events_type ON events (type);

      -- The event log is a legal register: rows are never changed or deleted.
      -- Only sync_status may change (Phase 6).
      CREATE TRIGGER events_append_only_update
        BEFORE UPDATE OF id, farm_id, type, schema_version, occurred_at, recorded_at, device_id, author, subjects, payload, attachments ON events
        BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
      CREATE TRIGGER events_append_only_delete
        BEFORE DELETE ON events
        BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;

      CREATE TABLE modules_enabled (
        farm_id TEXT NOT NULL,
        module_id TEXT NOT NULL,
        enabled_at TEXT NOT NULL,
        PRIMARY KEY (farm_id, module_id)
      );

      CREATE TABLE attachments (
        id TEXT PRIMARY KEY,
        farm_id TEXT NOT NULL,
        media_type TEXT NOT NULL,
        name TEXT,
        size_bytes INTEGER,
        created_at TEXT NOT NULL,
        upload_status TEXT NOT NULL DEFAULT 'local'
      );

      CREATE TABLE local_users (
        id TEXT PRIMARY KEY,
        farm_id TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        pin_hash TEXT,
        created_at TEXT NOT NULL,
        disabled_at TEXT
      );

      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE sync_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `,
  },
  {
    version: 2,
    name: 'sync',
    // Client sync (ADR 0010): profiles linked to accounts, rejected events, the author directory.
    sql: `
      ALTER TABLE local_users ADD COLUMN account_id TEXT;
      ALTER TABLE local_users ADD COLUMN access TEXT;

      CREATE INDEX events_sync_status ON events (sync_status);

      CREATE TABLE sync_rejections (
        event_id TEXT PRIMARY KEY,
        farm_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        scope TEXT,
        issues TEXT,
        rejected_at TEXT NOT NULL,
        dismissed_at TEXT
      );

      CREATE TABLE known_authors (
        id TEXT PRIMARY KEY,
        farm_id TEXT NOT NULL,
        name TEXT NOT NULL,
        user_id TEXT
      );
    `,
  },
];

/** Applies pending migrations in one transaction each. Returns the versions applied. */
export function migrate(db: SqlDriver, now: () => string = () => new Date().toISOString()): number[] {
  db.run('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
  const done = new Set(db.all<{ version: number }>('SELECT version FROM schema_migrations').map((r) => r.version));
  const applied: number[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    db.transaction(() => {
      for (const statement of splitStatements(m.sql)) db.run(statement);
      db.run('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', [m.version, m.name, now()]);
    });
    applied.push(m.version);
  }
  return applied;
}

/** Splits on semicolons at the end of a statement, keeping trigger bodies (BEGIN ... END;) whole. */
function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let current = '';
  for (const line of sql.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('--')) continue;
    current += `${line}\n`;
    const inTrigger = /CREATE TRIGGER/i.test(current);
    if (trimmed.endsWith(';') && (!inTrigger || /END;$/i.test(trimmed))) {
      out.push(current.trim());
      current = '';
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}
