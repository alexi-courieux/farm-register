---
name: db-migration
description: Change the app's local SQLite schema (app/src/data/migrations.ts) — add a table, column or index — safely for devices that upgrade on their own. Use whenever a local table must be added or changed. Server (PostgreSQL) migrations arrive in Phase 5 and will get their own section.
---

# Local database migration (SQLite)

The device database holds the **event log** (the legal register) plus settings, local profiles and attachment metadata. Current state is **not** stored in tables: it's projected in memory from the log at startup (`FarmStore.reload()` → `project()`). Read `app/src/data/migrations.ts` and `app/src/data/farm-store.ts` first.

## Rules
1. **Forward-only, never edit a shipped migration.** Append a new entry to `MIGRATIONS` with the next `version` and a short `name`. Phones upgrade on their own; there is no down migration.
2. **Never change event rows.** `events` is protected by triggers (`events_append_only_update` / `_delete`): only `sync_status` may change. You may add nullable columns or indexes to it, nothing else. Never drop or rewrite the triggers.
3. **Core tables only.** Modules never get tables (ADR 0002); module data goes in events and projections.
4. **Every farm-data table has `farm_id`**, and queries filter on it.
5. **Additive and safe:** new columns are nullable or have a default. Renames happen in two releases (add new, backfill, stop using old).
6. **Derived data can be rebuilt.** If you add a cache of projected state, it must be droppable and rebuildable from the log ("Rebuild from the history" in settings calls `rebuildProjections()`).
7. Each migration runs in one transaction (`migrate()` does it). Trigger bodies (`BEGIN … END;`) are kept whole by `splitStatements`; keep one statement per `;` otherwise.
8. SQL must work in sql.js (web, tests) and `@capacitor-community/sqlite` (Android/iOS, Phase 4): plain SQLite, no extensions.

## Steps
1. Add the migration to `MIGRATIONS`.
2. Use the new table/column in `FarmStore` (or a new repository function), always scoped by `farm_id`.
3. Test in `app/src/data/farm-store.test.ts` (Node environment, real sql.js):
   - a fresh database migrates and works;
   - **an existing database from the previous version** upgrades: build it with the earlier migrations, add data, reopen it through `FarmStore.init()` with the same `MemoryFileStore`, and check the data is still there;
   - for `events` changes, check that an UPDATE of a protected column or a DELETE still fails.
4. `pnpm check`, then `pnpm e2e` (the e2e test reloads the page, which re-runs `migrate()` on saved data).
