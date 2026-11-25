// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { migrate, MIGRATIONS } from './migrations.ts';
import { openSqlJs } from './sql.ts';

describe('local migrations', () => {
  it('applies every migration once', async () => {
    const db = await openSqlJs();
    expect(migrate(db)).toEqual(MIGRATIONS.map((m) => m.version));
    expect(migrate(db)).toEqual([]);
  });

  it('keeps the event log append-only', async () => {
    const db = await openSqlJs();
    migrate(db);
    db.run(
      "INSERT INTO events (id, farm_id, type, schema_version, occurred_at, recorded_at, device_id, author, subjects, payload) VALUES ('e1', 'f1', 'core.note', 1, '2025-01-01T00:00:00Z', '2025-01-01T00:00:00Z', 'd', 'u', '[]', '{}')",
    );
    expect(() => db.run("UPDATE events SET payload = '{\"text\":\"changed\"}' WHERE id = 'e1'")).toThrow(/append-only/);
    expect(() => db.run("DELETE FROM events WHERE id = 'e1'")).toThrow(/append-only/);
    db.run("UPDATE events SET sync_status = 'synced' WHERE id = 'e1'");
    expect(db.all("SELECT sync_status FROM events WHERE id = 'e1'")).toEqual([{ sync_status: 'synced' }]);
  });
});
