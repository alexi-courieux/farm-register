// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Minimal SQL driver interface. The web build uses sql.js (SQLite in WebAssembly),
 * saved to IndexedDB by the store. Android/iOS plug in @capacitor-community/sqlite
 * behind the same interface in Phase 4. Tests use sql.js in Node.
 */
import initSqlJs, { type Database, type SqlValue } from 'sql.js';

export type Row = Record<string, SqlValue>;

export interface SqlDriver {
  run(sql: string, params?: SqlValue[]): void;
  all<T extends Row = Row>(sql: string, params?: SqlValue[]): T[];
  /** Runs `fn` in a transaction; rolls back if it throws. */
  transaction<T>(fn: () => T): T;
  /** The whole database file, for persistence. */
  export(): Uint8Array;
}

class SqlJsDriver implements SqlDriver {
  private depth = 0;
  constructor(private readonly db: Database) {
    db.run('PRAGMA foreign_keys = ON');
  }

  run(sql: string, params: SqlValue[] = []): void {
    this.db.run(sql, params);
  }

  all<T extends Row = Row>(sql: string, params: SqlValue[] = []): T[] {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      const rows: T[] = [];
      while (stmt.step()) rows.push(stmt.getAsObject() as T);
      return rows;
    } finally {
      stmt.free();
    }
  }

  transaction<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.db.run('BEGIN');
    this.depth++;
    try {
      const result = fn();
      this.db.run('COMMIT');
      return result;
    } catch (e) {
      this.db.run('ROLLBACK');
      throw e;
    } finally {
      this.depth--;
    }
  }

  export(): Uint8Array {
    return this.db.export();
  }
}

/** Opens a sql.js database, from saved bytes or empty. `wasmUrl` is needed in the browser only. */
export async function openSqlJs(data?: Uint8Array, wasmUrl?: string): Promise<SqlDriver> {
  const SQL = await initSqlJs(wasmUrl ? { locateFile: () => wasmUrl } : undefined);
  return new SqlJsDriver(data ? new SQL.Database(data) : new SQL.Database());
}
